/**
 * Edits that correct what the GitHub Actions workflow checker finds. They change single lines or add
 * short blocks, so comments and layout stay. Pinning actions to commits needs GitHub (see
 * action-pins.ts); everything here works on the text alone.
 */
import { applyFixes, editLines, withLines, type Fix, type FindingIds, type LineEdit } from "./fixes";
import {
  ACTION_VERSIONS,
  bare,
  checkWorkflow,
  envNameFor,
  findJobs,
  jobKeys,
  keyOf,
  parseLines,
  scriptBlocks,
  UNTRUSTED_RE,
  valueOf,
  type Line,
} from "./gha-workflow";
import { RETIRED_RUNNERS } from "./gha-rejects";

export const workflowFindingIds: FindingIds = (text) => {
  const result = checkWorkflow(text);
  return "error" in result ? null : result.findings.map((f) => f.id);
};

const spaces = (n: number) => " ".repeat(n);

/** Bash is not the shell everywhere: Windows runners start PowerShell, and shell: can name Python and others. */
const otherShell = (text: string) => /\bshell:\s*["']?(?!bash|sh\b)\w/.test(text) || /\bwindows-|\bwindows\b.*latest/i.test(text);

/* ------------------------------------------------------------------ */
/* Steps                                                               */
/* ------------------------------------------------------------------ */

interface Step {
  /** Lines the step covers, [start, end), counted from 0. */
  start: number;
  end: number;
  /** Column of the step's keys. */
  col: number;
}

/** Column where the key on this line starts, past a leading "- ". */
const keyCol = (l: Line) => l.indent + l.text.length - bare(l.text).length;

function stepAt(lines: Line[], index: number): Step | null {
  const col = keyCol(lines[index]);
  let start = index;
  while (start >= 0 && !(lines[start].text.startsWith("- ") && keyCol(lines[start]) === col)) {
    if (lines[start].text !== "" && lines[start].indent < col) return null;
    start--;
  }
  if (start < 0) return null;
  let end = start + 1;
  while (end < lines.length && (lines[end].text === "" || lines[end].indent >= col)) end++;
  while (end > start + 1 && lines[end - 1].text === "") end--;
  return { start, end, col };
}

/* ------------------------------------------------------------------ */
/* Event text in scripts                                               */
/* ------------------------------------------------------------------ */

/** Where a position in a shell script is: plain, inside double quotes, or somewhere this file does not touch. */
function quoteStates(script: string): ("plain" | "double" | "single" | "comment")[] {
  const out: ("plain" | "double" | "single" | "comment")[] = [];
  let state: "plain" | "double" | "single" | "comment" = "plain";
  for (let i = 0; i < script.length; i++) {
    const c = script[i];
    // ${{ }} is filled in by GitHub before the shell runs, so quotes inside it are not the shell's
    if (script.startsWith("${{", i)) {
      const close = script.indexOf("}}", i);
      const stop = close === -1 ? script.length : close + 2;
      for (; i < stop; i++) out.push(state);
      i--;
      continue;
    }
    if (state === "comment") {
      if (c === "\n") state = "plain";
      out.push(state);
      continue;
    }
    if (c === "\\" && state !== "single") {
      out.push(state);
      if (i + 1 < script.length) out.push(state);
      i++;
      continue;
    }
    if (state === "plain" && c === "#" && (i === 0 || /\s/.test(script[i - 1]))) state = "comment";
    else if (c === '"' && state !== "single") state = state === "double" ? "plain" : "double";
    else if (c === "'" && state !== "double") state = state === "single" ? "plain" : "single";
    out.push(state);
  }
  return out;
}

/** Commands that read their arguments as code, where a variable is as open to injection as the expression was. */
const RUNS_ARGUMENTS = /\b(?:eval|ssh|xargs|source)\b|\b(?:ba|z|da)?sh\b.*\s-\w*c\b|\b(?:python3?|perl|ruby|psql|mysql|osascript)\b.*\s-\w*[ce]\b|\bnode\b.*\s-(?:e|p)\b|\bactions\/github-script\b/;

function moveEventTextToEnv(text: string): string {
  if (otherShell(text)) return text;
  return withLines(text, (raw) => {
    const lines = parseLines(raw.join("\n"));
    const edits: LineEdit[] = [];
    const changed = new Map<number, string>();
    const envByStep = new Map<number, { step: Step; run: number; vars: Map<string, string> }>();

    for (const block of scriptBlocks(lines)) {
      if (block.key !== "run") continue;
      const first = block.lines[0].n - 1;
      const step = stepAt(lines, first);
      if (!step) continue;
      const inline = block.lines.length === 1 && !/^[|>]/.test(valueOf(lines[first].text));
      const last = block.lines[block.lines.length - 1].n - 1;
      // A run value in YAML quotes has two layers of quoting: leave it
      if (inline && /^["']/.test(valueOf(lines[first].text))) continue;
      const from = inline ? first : first + 1;
      const body = raw.slice(from, last + 1);
      if (inline) body[0] = spaces(raw[first].indexOf("run:") + 4) + raw[first].slice(raw[first].indexOf("run:") + 4);
      const script = body.join("\n");
      if (/<</.test(script)) continue;
      const states = quoteStates(script);

      const own = [...raw.slice(step.start, step.end)];
      const taken = new Map<string, string>();
      for (const line of own) {
        const m = line.match(/^\s*(?:-\s+)?([A-Za-z_]\w*):\s*(.*?)\s*$/);
        if (m && !taken.has(m[1])) taken.set(m[1], m[2]);
      }
      const vars = new Map<string, string>();
      let offset = 0;
      body.forEach((line, k) => {
        const base = offset;
        offset += line.length + 1;
        if (RUNS_ARGUMENTS.test(line)) return;
        let next = line;
        let shift = 0;
        for (const m of line.matchAll(/\$\{\{([^}]*)\}\}/g)) {
          const expr = m[1].trim();
          const state = states[base + m.index];
          if (!UNTRUSTED_RE.test(expr) || (state !== "plain" && state !== "double")) continue;
          let name = envNameFor(expr);
          if (/^\d/.test(name)) name = `VALUE_${name}`;
          const value = `\${{ ${expr} }}`;
          for (let n = 2; taken.has(name) && taken.get(name) !== value; n++) name = `${name.replace(/_\d+$/, "")}_${n}`;
          if (!taken.has(name)) {
            taken.set(name, value);
            vars.set(name, value);
          }
          const use = state === "double" ? `\${${name}}` : `"\${${name}}"`;
          next = next.slice(0, m.index + shift) + use + next.slice(m.index + shift + m[0].length);
          shift += use.length - m[0].length;
        }
        if (next !== line) {
          const at = from + k;
          changed.set(at, inline ? raw[first].slice(0, raw[first].indexOf("run:") + 4) + next.slice(raw[first].indexOf("run:") + 4) : next);
        }
      });
      if (vars.size > 0) envByStep.set(step.start, { step, run: first, vars });
    }

    for (const [at, line] of changed) edits.push({ at, remove: 1, insert: [line] });
    for (const { step, run, vars } of envByStep.values()) {
      const envAt = lines.findIndex((l, i) => i >= step.start && i < step.end && keyOf(l.text) === "env" && keyCol(l) === step.col);
      const pairs = [...vars].map(([name, value]) => `${name}: ${value}`);
      if (envAt !== -1) {
        // env: {A: b} on one line cannot take another line
        if (valueOf(lines[envAt].text) !== "") return null;
        const child = lines.slice(envAt + 1, step.end).find((l) => l.text !== "");
        const col = child && child.indent > step.col ? child.indent : step.col + 2;
        edits.push({ at: envAt + 1, insert: pairs.map((p) => spaces(col) + p) });
      } else {
        const block = [`${spaces(step.col)}env:`, ...pairs.map((p) => spaces(step.col + 2) + p)];
        // "- run:" keeps its dash, so the env block goes below the script
        edits.push({ at: run === step.start ? step.end : run, insert: block });
      }
    }
    return edits.length ? editLines(raw, edits) : null;
  });
}

/* ------------------------------------------------------------------ */
/* The other fixes                                                     */
/* ------------------------------------------------------------------ */

const COMMAND_FILES: Record<string, string> = { "set-output": "GITHUB_OUTPUT", "save-state": "GITHUB_STATE", "set-env": "GITHUB_ENV", "add-path": "GITHUB_PATH" };

function replaceOldCommands(text: string): string {
  if (otherShell(text)) return text;
  return withLines(text, (raw) => {
    let hit = false;
    const out = raw.map((line) => {
      const m = line.match(/^(\s*(?:-\s+)?(?:run:\s+)?)echo\s+(["']?)::(set-output|save-state|set-env|add-path)(?:\s+name=([\w.-]+))?::(.*?)\2\s*$/);
      // %0A and %25 were how a value carried a line break; the new files need another form for that
      if (!m || /%0[AD]|%25/i.test(m[5]) || (m[2] === "" && /[;&|>]/.test(m[5]))) return line;
      if ((m[3] === "add-path") === (m[4] !== undefined)) return line;
      if (m[2] !== "" && m[5].replace(/\\./g, "").replace(/\$\([^()]*\)/g, "").includes(m[2])) return line;
      hit = true;
      return `${m[1]}echo ${m[2]}${m[4] ? `${m[4]}=` : ""}${m[5]}${m[2]} >> "$${COMMAND_FILES[m[3]]}"`;
    });
    return hit ? out : null;
  });
}

/** Actions and commands that need more than a read-only token. */
const WRITES =
  /\bgit\s+push\b|\bgh\s+(?:pr|issue|release|label|workflow|api|run)\b|action-gh-release|create-release|release-action|create-pull-request|git-auto-commit|github-push-action|deploy-pages|actions-gh-pages|github-pages|ghcr\.io|actions\/(?:github-script|labeler|stale|attest)|codeql-action|upload-sarif|semantic-release|release-please|changesets\/action|configure-aws-credentials[\s\S]*role-to-assume|azure\/login|google-github-actions\/auth|id-token|GITHUB_TOKEN|github\.token/i;

/** Adds a block above jobs:, with an empty line after it. */
function aboveJobs(text: string, block: string[]): string {
  return withLines(text, (raw) => {
    const lines = parseLines(raw.join("\n"));
    let at = lines.findIndex((l) => l.indent === 0 && keyOf(l.text) === "jobs");
    if (at === -1) return null;
    while (at > 0 && raw[at - 1].trim().startsWith("#")) at--;
    const gap = at > 0 && raw[at - 1].trim() !== "" ? [""] : [];
    return editLines(raw, [{ at, insert: [...gap, ...block, ""] }]);
  });
}

function addTimeouts(text: string): string {
  return withLines(text, (raw) => {
    const lines = parseLines(raw.join("\n"));
    const edits = (findJobs(lines) ?? []).flatMap((job): LineEdit[] => {
      const keys = jobKeys(lines, job);
      const runsOn = keys.find((l) => keyOf(l.text) === "runs-on");
      if (!runsOn || keys.some((l) => ["uses", "timeout-minutes"].includes(keyOf(l.text) ?? ""))) return [];
      const own = `${spaces(runsOn.indent)}timeout-minutes: 30`;
      // runs-on can be a list or a group on the lines below it
      return [{ at: valueOf(runsOn.text) === "" ? runsOn.n - 1 : runsOn.n, insert: [own] }];
    });
    return edits.length ? editLines(raw, edits) : null;
  });
}

const USES_RE = /^(\s*(?:-\s+)?uses:\s*)(["']?)([^\s"'#@]+)@([^\s"'#]+)\2(\s+#.*)?\s*$/;

function bumpActions(text: string): string {
  return withLines(text, (raw) => {
    let hit = false;
    const out = raw.map((line) => {
      const m = line.match(USES_RE);
      if (!m) return line;
      const info = ACTION_VERSIONS[m[3].split("/").slice(0, 2).join("/").toLowerCase()];
      const major = m[4].match(/^v?(\d+)(?:\.\d+){0,2}$/)?.[1];
      if (!info || !major || Number(major) >= info.current) return line;
      hit = true;
      return `${m[1]}${m[2]}${m[3]}@v${info.current}${m[2]}${m[5] ?? ""}`;
    });
    return hit ? out : null;
  });
}

/** Edits the lines a finding points at, the part before a comment only. */
const onLines = (id: string, change: (line: string) => string) => (text: string) => {
  const result = checkWorkflow(text);
  if ("error" in result) return text;
  const at = new Set(result.findings.filter((f) => f.id === id).map((f) => f.line));
  return withLines(text, (raw) =>
    raw.map((line, i) => {
      if (!at.has(i + 1)) return line;
      const comment = line.match(/\s#.*$/)?.[0] ?? "";
      return change(line.slice(0, line.length - comment.length)) + comment;
    }),
  );
};

const moveRunner = (line: string) => line.replace(/(?<![\w.-])(?:ubuntu|windows|macos)-[\w.-]+/g, (label) => (Object.hasOwn(RETIRED_RUNNERS, label) ? RETIRED_RUNNERS[label] : label));
const quoteVersions = (line: string) => line.replace(/(?<![\w."'-])\d+\.\d*[1-9]0(?![\w."'-])/g, (version) => `"${version}"`);
const fullRef = (line: string) =>
  line
    .replace(/(\bgithub\.ref\s*[=!]=\s*')(?!refs\/)([^']+')/g, "$1refs/heads/$2")
    .replace(/(\bgithub\.(?:ref_name|base_ref|head_ref)\s*[=!]=\s*')refs\/(?:heads|tags)\//g, "$1");
const oneExpression = (line: string) => line.replace(/^(\s*(?:-\s+)?if:\s*)(["']?)(.*)\2$/, (_, key: string, quote: string, value: string) => `${key}${quote}\${{ ${value.replace(/\$\{\{\s*|\s*\}\}/g, "").trim()} }}${quote}`);

export const WORKFLOW_FIXES: Fix[] = [
  {
    id: "version-number",
    title: "Put quotes around versions such as 3.10",
    targets: ["version-number"],
    apply: onLines("version-number", quoteVersions),
  },
  {
    id: "ref-compare",
    title: "Compare branches in the form GitHub uses",
    check: "The step or job never ran before, and now it will on that branch. For a tag, write refs/tags/ in place of refs/heads/.",
    targets: ["ref-compare"],
    apply: onLines("ref-compare", fullRef),
  },
  {
    id: "if-always",
    title: "Put the whole if: inside one ${{ }}",
    check: "The condition was always true until now, so steps that used to run can be skipped.",
    targets: ["if-always"],
    reveals: ["ref-compare"],
    apply: onLines("if-always", oneExpression),
  },
  {
    id: "runner",
    title: "Move to a runner image that GitHub still has",
    check: "The new image has newer versions of most tools. Run the workflow on a branch first.",
    targets: ["runner"],
    apply: onLines("runner", moveRunner),
  },
  {
    id: "injection",
    title: "Move event text out of the script and into env",
    targets: ["injection"],
    apply: moveEventTextToEnv,
  },
  {
    id: "old-command",
    title: "Write to the GitHub output, state, env and path files",
    targets: ["old-command"],
    apply: replaceOldCommands,
  },
  {
    id: "permissions",
    title: "Give GITHUB_TOKEN read access only",
    check: "A job that pushes commits, comments or publishes needs its own permissions block. Nothing in this file shows that, but a script or an action can do it out of sight.",
    targets: ["permissions"],
    apply: (text) => (WRITES.test(text) ? text : aboveJobs(text, ["permissions:", "  contents: read"])),
  },
  {
    id: "timeout",
    title: "Stop jobs that hang after 30 minutes",
    check: "Raise the number for any job that normally runs longer than about 20 minutes.",
    targets: ["timeout"],
    apply: addTimeouts,
  },
  {
    id: "concurrency",
    title: "Run one deploy at a time",
    check: "A new run waits for the one in progress. If several are waiting, GitHub keeps the newest and cancels the others.",
    targets: ["concurrency"],
    apply: (text) => aboveJobs(text, ["concurrency:", "  group: ${{ github.workflow }}-${{ github.ref }}", "  cancel-in-progress: false"]),
  },
  {
    id: "outdated-action",
    title: "Move outdated actions to their current major version",
    check: "A new major version can rename or drop inputs. Read the release notes of each one, then run the workflow on a branch.",
    targets: ["outdated-action"],
    apply: bumpActions,
  },
];

/* ------------------------------------------------------------------ */
/* Pinning to commits                                                  */
/* ------------------------------------------------------------------ */

export interface ActionRef {
  /** owner/repository */
  repo: string;
  ref: string;
}

const refKey = ({ repo, ref }: ActionRef) => `${repo.toLowerCase()}@${ref}`;
const SHA = /^[0-9a-f]{40}$/i;

function refOf(line: string): { m: RegExpMatchArray; ref: ActionRef } | null {
  const m = line.match(USES_RE);
  if (!m || SHA.test(m[4]) || m[3].startsWith(".") || m[3].startsWith("docker:")) return null;
  const [owner, name] = m[3].split("/");
  if (!owner || !name || !/^[\w.-]+$/.test(owner) || !/^[\w.-]+$/.test(name) || !/^[\w./+-]+$/.test(m[4])) return null;
  return { m, ref: { repo: `${owner}/${name}`, ref: m[4] } };
}

/** The actions and reusable workflows that use a tag or branch, each once. */
export function unpinnedRefs(text: string): ActionRef[] {
  const found = new Map<string, ActionRef>();
  for (const line of text.replace(/\r\n/g, "\n").split("\n")) {
    const hit = refOf(line);
    if (hit) found.set(refKey(hit.ref), hit.ref);
  }
  return [...found.values()];
}

/** Commits by "owner/name@ref", as the lookup returns them. */
export type Pins = Readonly<Record<string, string>>;

export const pinKey = refKey;

/** Writes the commit in place of the tag, and keeps the tag in a comment where Dependabot reads it. */
export function pinActions(text: string, pins: Pins): string {
  return withLines(text, (raw) =>
    raw.map((line) => {
      const hit = refOf(line);
      const sha = hit && pins[refKey(hit.ref)];
      if (!hit || !sha || !SHA.test(sha)) return line;
      const [, lead, quote, name, ref, comment] = hit.m;
      const note = comment?.replace(/^\s+#\s*/, "");
      return `${lead}${quote}${name}@${sha}${quote} # ${ref}${note ? ` ${note}` : ""}`;
    }),
  );
}

/** The corrected workflow: the chosen fixes, then the pins that were looked up. */
export function correctWorkflow(text: string, chosen: ReadonlySet<string>, pins: Pins): string {
  return pinActions(applyFixes(text, WORKFLOW_FIXES, workflowFindingIds, chosen), pins);
}
