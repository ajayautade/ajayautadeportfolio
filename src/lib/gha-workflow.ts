/**
 * A small static checker for GitHub Actions workflow files. It reads the YAML line by line and
 * flags common security and reliability problems. Mistakes in the workflow's structure and expressions are
 * in gha-rejects.ts. It does not follow reusable workflows and composite actions.
 */

import { checkWorkflowRejects } from "./gha-rejects";

export type Severity = "high" | "medium" | "low";

export interface Finding {
  id: string;
  severity: Severity;
  line?: number;
  title: string;
  /** Why it matters, in one sentence. */
  detail: string;
  /** How to fix it. */
  fix: string;
  /** A short YAML example of the fix. */
  snippet?: string;
  links?: { href: string; label: string }[];
}

export interface Line {
  /** 1-based line number. */
  n: number;
  indent: number;
  /** The line without its comment, trimmed. */
  text: string;
}

export interface Job {
  id: string;
  line: number;
  /** Index range into the lines array: [start, end). */
  start: number;
  end: number;
  childIndent: number;
}

export interface CheckResult {
  jobs: number;
  actions: number;
  findings: Finding[];
  passed: string[];
}

/** Drops a trailing comment: a # at the start or after whitespace, outside quotes. */
function stripComment(raw: string): string {
  let quote: string | null = null;
  for (let i = 0; i < raw.length; i++) {
    const c = raw[i];
    if (quote) {
      if (c === quote) quote = null;
    } else if (c === '"' || c === "'") {
      quote = c;
    } else if (c === "#" && (i === 0 || /\s/.test(raw[i - 1]))) {
      return raw.slice(0, i);
    }
  }
  return raw;
}

export function parseLines(text: string): Line[] {
  return text
    .replace(/\r\n/g, "\n")
    .split("\n")
    .map((raw, i) => ({ n: i + 1, indent: raw.length - raw.trimStart().length, text: stripComment(raw).trim() }));
}

/** Strips a leading "- " so list items read like plain keys. */
export const bare = (text: string) => text.replace(/^-\s+/, "");
export const keyOf = (text: string) => bare(text).match(/^(["']?)([\w.-]+)\1\s*:(?:\s|$)/)?.[2];
export const valueOf = (text: string) => bare(text).replace(/^(["']?)[\w.-]+\1\s*:\s*/, "");

export function findJobs(lines: Line[]): Job[] | null {
  const jobsAt = lines.findIndex((l) => l.indent === 0 && keyOf(l.text) === "jobs");
  if (jobsAt === -1) return null;
  let end = lines.length;
  for (let i = jobsAt + 1; i < lines.length; i++) {
    if (lines[i].text !== "" && lines[i].indent === 0) {
      end = i;
      break;
    }
  }
  const body = lines.slice(jobsAt + 1, end).filter((l) => l.text !== "");
  if (body.length === 0) return [];
  const jobIndent = body[0].indent;
  const jobs: Job[] = [];
  for (let i = jobsAt + 1; i < end; i++) {
    const l = lines[i];
    if (l.text === "" || l.indent !== jobIndent) continue;
    const id = keyOf(l.text);
    if (!id) continue;
    if (jobs.length) jobs[jobs.length - 1].end = i;
    jobs.push({ id, line: l.n, start: i + 1, end, childIndent: -1 });
  }
  for (const job of jobs) {
    const first = lines.slice(job.start, job.end).find((l) => l.text !== "");
    job.childIndent = first ? first.indent : jobIndent + 2;
  }
  return jobs;
}

/** Lines of a job that are its own keys (runs-on, permissions, steps...). */
export const jobKeys = (lines: Line[], job: Job) =>
  lines.slice(job.start, job.end).filter((l) => l.text !== "" && l.indent === job.childIndent && !l.text.startsWith("-"));

/** The run: and script: blocks: each entry is the key line plus its block lines. */
export function scriptBlocks(lines: Line[]): { key: "run" | "script"; lines: Line[] }[] {
  const out: { key: "run" | "script"; lines: Line[] }[] = [];
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    const key = keyOf(l.text);
    if (key !== "run" && key !== "script") continue;
    const keyCol = l.indent + (l.text.startsWith("-") ? l.text.length - bare(l.text).length : 0);
    const block = [l];
    if (/^[|>][-+0-9]*$/.test(valueOf(l.text))) {
      for (let j = i + 1; j < lines.length; j++) {
        if (lines[j].text === "") continue;
        if (lines[j].indent <= keyCol) break;
        block.push(lines[j]);
      }
    }
    out.push({ key, lines: block });
  }
  return out;
}

const SHA_RE = /^[0-9a-f]{40}$/i;

type Runtime = "node12" | "node16" | "node20" | "node24" | "other" | "retired";

interface ActionVersions {
  /** The newest major version. */
  current: number;
  /** What each major runs on, from runs.using in action.yml at the major tag, or "retired" where it no longer works. */
  majors: Record<number, Runtime>;
  /** Exact releases in a working major that stopped working: [major, minor, patch] of the first one that still works. */
  minWorking?: Record<number, [number, number, number]>;
}

const NODE_12_16_20_24 = (v12: number[], v16: number[], v20: number[], v24: number[]): Record<number, Runtime> => ({
  ...Object.fromEntries(v12.map((v) => [v, "node12"])),
  ...Object.fromEntries(v16.map((v) => [v, "node16"])),
  ...Object.fromEntries(v20.map((v) => [v, "node20"])),
  ...Object.fromEntries(v24.map((v) => [v, "node24"])),
});

/**
 * Widely used actions: the latest major from each repository's latest GitHub release, and the runtime each major
 * declares in its action.yml. Checked 2026-12-09. Artifact v1-v3 stopped working on 2025-01-30, cache v1-v2 (and
 * releases before v3.4.0 / v4.2.0) from 2025-02-01, per the actions/cache README; Node 20 left GitHub-hosted runners on 2026-09-23.
 */
export const ACTION_VERSIONS: Record<string, ActionVersions> = {
  "actions/checkout": { current: 7, majors: { 1: "other", ...NODE_12_16_20_24([2], [3], [4], [5, 6, 7]) } },
  "actions/setup-node": { current: 7, majors: NODE_12_16_20_24([1, 2], [3], [4], [5, 6, 7]) },
  "actions/setup-python": { current: 7, majors: NODE_12_16_20_24([1, 2], [3, 4], [5], [6, 7]) },
  "actions/setup-go": { current: 7, majors: NODE_12_16_20_24([1, 2], [3, 4], [5], [6, 7]) },
  "actions/setup-java": { current: 6, majors: NODE_12_16_20_24([1, 2], [3], [4], [5, 6]) },
  "actions/cache": {
    current: 6,
    majors: { 1: "retired", 2: "retired", ...NODE_12_16_20_24([], [3], [4], [5, 6]) },
    minWorking: { 3: [3, 4, 0], 4: [4, 2, 0] },
  },
  "actions/upload-artifact": { current: 7, majors: { 1: "retired", 2: "retired", 3: "retired", ...NODE_12_16_20_24([], [], [4, 5], [6, 7]) } },
  "actions/download-artifact": { current: 8, majors: { 1: "retired", 2: "retired", 3: "retired", ...NODE_12_16_20_24([], [], [4, 5, 6], [7, 8]) } },
  "aws-actions/configure-aws-credentials": { current: 6, majors: NODE_12_16_20_24([1], [2, 3], [4, 5], [6]) },
  "docker/build-push-action": { current: 7, majors: { 1: "other", ...NODE_12_16_20_24([2], [3, 4], [5, 6], [7]) } },
  "docker/login-action": { current: 4, majors: NODE_12_16_20_24([1], [2], [3], [4]) },
  "docker/setup-buildx-action": { current: 4, majors: NODE_12_16_20_24([1], [2], [3], [4]) },
  "docker/setup-qemu-action": { current: 4, majors: NODE_12_16_20_24([1], [2], [3], [4]) },
  "docker/metadata-action": { current: 6, majors: NODE_12_16_20_24([1, 2, 3], [4], [5], [6]) },
  "github/codeql-action": { current: 4, majors: NODE_12_16_20_24([1], [2], [3], [4]) },
};

/** A finding for an action version that no longer works, runs on a retired Node version, or is behind the current major. */
function outdatedAction(name: string, version: string, line: number, pinnedSha = false): Finding | undefined {
  // github/codeql-action/init and similar: the versions belong to the repository
  const repo = name.split("/").slice(0, 2).join("/").toLowerCase();
  const info = ACTION_VERSIONS[repo];
  const m = version.match(/^v?(\d+)(?:\.(\d+))?(?:\.(\d+))?$/);
  if (!info || !m) return undefined;
  const [major, minor, patch] = [Number(m[1]), m[2] === undefined ? undefined : Number(m[2]), m[3] === undefined ? undefined : Number(m[3])];
  const runtime = info.majors[major];
  if (!runtime) return undefined; // a major newer than the table knows about
  const label = pinnedSha ? `${name} pinned to ${version}` : `${name}@${version}`;
  const latest = `${name}@v${info.current}`;
  const snippet = pinnedSha ? `uses: ${name}@<v${info.current} commit SHA> # v${info.current}` : `uses: ${latest}`;
  const min = info.minWorking?.[major];
  const tooOld =
    min && minor !== undefined && (minor < min[1] || (minor === min[1] && patch !== undefined && patch < min[2]));
  if (runtime === "retired" || tooOld)
    return {
      id: "outdated-action",
      severity: "high",
      line,
      title: `${label} no longer works`,
      detail: `GitHub retired ${tooOld ? `releases of ${repo} before v${min.join(".")}` : `${repo} v${major}`}, so this step fails on github.com.`,
      fix: repo.endsWith("-artifact")
        ? `Move to v${info.current}. Since v4 artifacts are immutable, so jobs can no longer upload to the same artifact name: give each one its own.`
        : `Move to v${info.current}.`,
      snippet,
    };
  if (runtime === "node12" || runtime === "node16" || runtime === "node20")
    return {
      id: "outdated-action",
      severity: "medium",
      line,
      title: `${label} is built for ${runtime.replace("node", "Node ")}`,
      detail: `GitHub-hosted runners no longer ship ${runtime.replace("node", "Node ")} and run JavaScript actions on Node 24, a runtime this version was not built or tested for. Newer majors also get the fixes this one does not.`,
      fix: `Move to v${info.current} and read the release notes for breaking changes between v${major} and v${info.current}.`,
      snippet,
    };
  if (major < info.current)
    return {
      id: "outdated-action",
      severity: "low",
      line,
      title: `${label} is behind the current v${info.current}`,
      detail: "It still runs, but fixes and new features land in the newest major only.",
      fix: `Move to v${info.current} when you next touch this workflow. Dependabot can open these updates for you.`,
      snippet,
    };
  return undefined;
}

/** Workflow commands that GitHub replaced with environment files. */
const OLD_COMMANDS: Record<string, { file: string; disabled: boolean; example: (name: string, value: string) => string }> = {
  "set-output": { file: "GITHUB_OUTPUT", disabled: false, example: (n, v) => `echo "${n}=${v}" >> "$GITHUB_OUTPUT"` },
  "save-state": { file: "GITHUB_STATE", disabled: false, example: (n, v) => `echo "${n}=${v}" >> "$GITHUB_STATE"` },
  "set-env": { file: "GITHUB_ENV", disabled: true, example: (n, v) => `echo "${n}=${v}" >> "$GITHUB_ENV"` },
  "add-path": { file: "GITHUB_PATH", disabled: true, example: (_n, v) => `echo "${v}" >> "$GITHUB_PATH"` },
};

/** Event fields that whoever opens the issue, PR, comment or commit can set to any text. */
export const UNTRUSTED_RE =
  /github\.head_ref|github\.event\.[\w.*\[\]'"-]*?(?:\.title|\.body|\.message|head\.ref|head\.label|head_branch|head\.repo\.default_branch|page_name|author\.name|author\.email|committer\.name|committer\.email)\b/;
const EXPR_RE = /\$\{\{([^}]*)\}\}/g;

export const envNameFor = (expr: string) => {
  const last = expr.trim().split(/[.\s]/).filter(Boolean).pop() ?? "VALUE";
  return last.replace(/[^\w]/g, "_").toUpperCase();
};

const OIDC_LINKS = [
  { href: "/tools/github-oidc-trust-policy", label: "OIDC trust policy generator" },
  { href: "/blog/github-actions-aws-oidc-terraform", label: "GitHub Actions to AWS with OIDC" },
];

export function checkWorkflow(text: string): { error: string } | CheckResult {
  if (text.trim() === "") return { error: "Paste a workflow file." };
  const lines = parseLines(text);
  const rawLines = text.replace(/\r\n/g, "\n").split("\n");
  const jobs = findJobs(lines);
  if (jobs === null)
    return { error: "No jobs: key found. A workflow file has a top-level jobs: block, usually in .github/workflows/*.yml." };
  if (jobs.length === 0) return { error: "The jobs: block is empty. Add at least one job." };

  const findings: Finding[] = [];
  const passed: string[] = [];
  const add = (f: Finding) => findings.push(f);
  const top = (key: string) => lines.find((l) => l.indent === 0 && keyOf(l.text) === key);

  // 1. Actions pinned to a tag or branch.
  let actions = 0;
  for (const l of lines) {
    if (keyOf(l.text) !== "uses") continue;
    const ref = valueOf(l.text).replace(/^["']|["']$/g, "").trim();
    if (ref === "" || ref.startsWith("./") || ref.startsWith("docker://")) continue;
    actions++;
    const at = ref.lastIndexOf("@");
    if (at === -1) continue;
    const name = ref.slice(0, at);
    const version = ref.slice(at + 1);
    if (SHA_RE.test(version)) {
      // A SHA pin usually carries its version in a comment, "@<sha> # v4.2.2": check that version.
      const commented = rawLines[l.n - 1]?.match(/#\s*(v?\d+(?:\.\d+){0,2})\b/)?.[1];
      const outdated = commented ? outdatedAction(name, commented, l.n, true) : undefined;
      if (outdated) add(outdated);
      continue;
    }
    const outdated = outdatedAction(name, version, l.n);
    if (outdated) add(outdated);
    const firstParty = /^(actions|github)\//i.test(name);
    add({
      id: "unpinned",
      severity: firstParty ? "low" : "high",
      line: l.n,
      title: `${name}@${version} is not pinned to a commit`,
      detail: firstParty
        ? "GitHub maintains this action, so the risk is lower, but a tag can still be moved to different code."
        : "Whoever controls this repository can move the tag or branch to new code, and your workflow will run it with your token and secrets.",
      fix: "Pin the full 40-character commit SHA and keep the version in a comment. Dependabot can keep pinned SHAs up to date.",
      snippet: `uses: ${name}@<40-character commit SHA> # ${version}`,
    });
  }
  if (actions > 0 && !findings.some((f) => f.id === "unpinned")) passed.push("Every action is pinned to a commit SHA");

  // 2. Permissions.
  const permLines = lines.filter((l) => keyOf(l.text) === "permissions");
  for (const l of permLines) {
    if (/^["']?write-all["']?$/.test(valueOf(l.text)))
      add({
        id: "write-all",
        severity: "high",
        line: l.n,
        title: "permissions: write-all",
        detail: "The GITHUB_TOKEN can write to every scope, including code, packages and releases, so any step that goes wrong can too.",
        fix: "List only the scopes the job needs.",
        snippet: "permissions:\n  contents: read\n  pull-requests: write",
      });
  }
  const topPerms = top("permissions");
  if (!topPerms) {
    const missing = jobs.filter((j) => !jobKeys(lines, j).some((l) => keyOf(l.text) === "permissions"));
    const detail =
      "Without it the GITHUB_TOKEN gets the repository default, which is read and write on many older repositories and organisations.";
    const fix = "Set a read-only default at the top of the file and grant more per job only where needed.";
    const snippet = "permissions:\n  contents: read";
    if (missing.length === jobs.length)
      add({ id: "permissions", severity: "medium", title: "No permissions block", detail, fix, snippet });
    else
      for (const j of missing)
        add({ id: "permissions", severity: "medium", line: j.line, title: `Job "${j.id}" has no permissions block`, detail, fix, snippet });
  }
  if (!findings.some((f) => f.id === "permissions" || f.id === "write-all")) passed.push("GITHUB_TOKEN permissions are set explicitly");

  // 3. Script injection from event data.
  for (const block of scriptBlocks(lines)) {
    for (const l of block.lines) {
      for (const m of l.text.matchAll(EXPR_RE)) {
        const expr = m[1].trim();
        if (!UNTRUSTED_RE.test(expr)) continue;
        const env = envNameFor(expr);
        const isScript = block.key === "script";
        add({
          id: "injection",
          severity: "high",
          line: l.n,
          title: `\${{ ${expr} }} inside a ${block.key} block`,
          detail:
            "Whoever opens the issue, pull request, comment or commit controls this text, and it is pasted into the script before it runs, so it can run commands with the job's token.",
          fix: isScript
            ? "Pass it through env and read it from process.env, so it is data, not code."
            : "Pass it through env and use the quoted shell variable, so it is data, not code.",
          snippet: isScript
            ? `env:\n  ${env}: \${{ ${expr} }}\nwith:\n  script: |\n    const value = process.env.${env}`
            : `env:\n  ${env}: \${{ ${expr} }}\nrun: echo "$${env}"`,
        });
      }
    }
  }
  if (!findings.some((f) => f.id === "injection")) passed.push("No untrusted event data pasted into run scripts");

  // 3b. Workflow commands replaced by environment files.
  for (const block of scriptBlocks(lines)) {
    if (block.key !== "run") continue;
    for (const l of block.lines) {
      for (const m of l.text.matchAll(/::(set-output|save-state|set-env|add-path)\b(?:\s+name=([^:\s]+))?(?:::(\S*))?/g)) {
        const command = OLD_COMMANDS[m[1]];
        const name = m[2] ?? (m[1] === "set-env" ? "NAME" : "name");
        const value = (m[3] ?? "").replace(/["']+$/, "") || "value";
        add({
          id: "old-command",
          severity: command.disabled ? "high" : "medium",
          line: l.n,
          title: `::${m[1]} is ${command.disabled ? "disabled" : "deprecated"}`,
          detail: command.disabled
            ? "GitHub disabled this command in November 2020 because any log line could use it to change the job's environment. The runner rejects it, so the step fails."
            : "GitHub deprecated it in October 2022 because any log line could set it. It still works for now, with a warning on every run, and GitHub has said it will be removed.",
          fix: `Append to the file in $${command.file} instead.`,
          snippet: `run: ${command.example(name, value)}`,
        });
      }
    }
  }
  if (!findings.some((f) => f.id === "old-command")) passed.push("No deprecated workflow commands");

  // 4. pull_request_target with a checkout of the PR's code ("pwn request").
  const onLine = lines.find((l) => l.indent === 0 && /^(["']?)(on|true)\1\s*:/.test(l.text));
  let prTargetLine: Line | undefined;
  if (onLine) {
    const i = lines.indexOf(onLine);
    let end = lines.length;
    for (let j = i + 1; j < lines.length; j++)
      if (lines[j].text !== "" && lines[j].indent === 0) {
        end = j;
        break;
      }
    prTargetLine = lines.slice(i, end).find((l) => /\bpull_request_target\b/.test(l.text));
  }
  if (prTargetLine) {
    // The PR head, the merge ref or merge commit, or the fork itself: all of them are code the PR's author wrote
    const prCode =
      /github\.event\.pull_request\.(head\.(sha|ref|repo\.full_name)|merge_commit_sha)|github\.head_ref|refs\/pull\/|\bpull\/\$\{\{|'refs\/pull\//;
    const fetchesPr = /\bgh\s+pr\s+checkout\b|\bgit\s+(fetch|checkout|pull)\b.*\bpull\//;
    // Steps that, after the checkout, run what is in the workspace: scripts, local actions, build and test actions
    const inertUses = /^(actions\/(checkout|upload-artifact|download-artifact|cache|setup-[\w-]+)|docker:\/\/)/;
    const runsCode = (l: Line) =>
      keyOf(l.text) === "run" ||
      keyOf(l.text) === "script" ||
      (keyOf(l.text) === "uses" && !inertUses.test(valueOf(l.text).replace(/^["']/, "")));
    const runBlocks = scriptBlocks(lines).filter((b) => b.key === "run");
    const checkouts = lines.filter(
      (l) =>
        ((keyOf(l.text) === "ref" || keyOf(l.text) === "repository") && prCode.test(valueOf(l.text))) ||
        runBlocks.some((b) => b.lines.includes(l) && fetchesPr.test(l.text)),
    );
    for (const l of checkouts) {
      const i = lines.indexOf(l);
      const job = jobs.find((j) => i >= j.start && i < j.end);
      const later = job ? lines.slice(i + 1, job.end) : [];
      // a run line that fetches the PR also runs whatever follows it in the same script
      const sameScript = runBlocks.find((b) => b.lines.includes(l));
      const runsAfter = later.some(runsCode) || (!!sameScript && sameScript.lines.some((s) => s.n > l.n));
      add({
        id: "prt-checkout",
        severity: runsAfter ? "high" : "medium",
        line: l.n,
        title: runsAfter
          ? "pull_request_target checks out and runs the pull request's code"
          : "pull_request_target checks out the pull request's code",
        detail: runsAfter
          ? "pull_request_target runs with your secrets and a write token, even for pull requests from forks, so building or testing the fork's code hands both to its author (a \"pwn request\")."
          : "pull_request_target runs with your secrets and a write token, even for pull requests from forks. Nothing runs the checked-out code yet, but any build or test step added later hands both to the PR's author.",
        fix: "Use the pull_request trigger for anything that builds or tests the PR's code. If you need secrets or a write token, split it: build under pull_request, then act on the result in a separate workflow_run workflow. Or keep pull_request_target for labelling and commenting, and don't check out the PR's code.",
        snippet: "on:\n  pull_request:\n    branches: [main]",
      });
    }
    if (checkouts.length === 0)
      add({
        id: "prt-trigger",
        severity: "low",
        line: prTargetLine.n,
        title: "pull_request_target runs with secrets and a write token",
        detail: "This workflow does not check out the pull request's code, which is what keeps it safe. A checkout of the PR head or merge ref added later would run a fork's code with your secrets.",
        fix: "Keep it to labelling and commenting. Use pull_request for anything that builds or tests the PR.",
      });
  }

  // 5. Long-lived cloud keys.
  const keyRe = /^(aws-access-key-id|AWS_ACCESS_KEY_ID)$/;
  const secretRe = /^(aws-secret-access-key|AWS_SECRET_ACCESS_KEY)$/;
  const fromSecret = (l: Line) => /\$\{\{\s*secrets\./.test(valueOf(l.text));
  const keyLines = lines.filter((l) => keyRe.test(keyOf(l.text) ?? "") && fromSecret(l));
  const secretLines = lines.filter((l) => secretRe.test(keyOf(l.text) ?? "") && fromSecret(l));
  const awsLines = [...keyLines, ...secretLines.filter((s) => !keyLines.some((k) => Math.abs(k.n - s.n) <= 3))];
  for (const l of awsLines)
    add({
      id: "aws-keys",
      severity: "medium",
      line: l.n,
      title: "Long-lived AWS access keys from secrets",
      detail: "An access key works until someone rotates it, and any step or log that can read it can leak it.",
      fix: "Use OIDC: GitHub issues a short-lived token for each run and AWS exchanges it for a role session, so there is no key to store.",
      snippet:
        "permissions:\n  id-token: write\n  contents: read\nsteps:\n  - uses: aws-actions/configure-aws-credentials@<commit SHA> # v4\n    with:\n      role-to-assume: arn:aws:iam::123456789012:role/github-deploy\n      aws-region: eu-west-1",
      links: OIDC_LINKS,
    });
  if (awsLines.length === 0) passed.push("No long-lived AWS keys from secrets");

  // 6. Jobs with no timeout.
  for (const j of jobs) {
    const keys = jobKeys(lines, j);
    if (keys.some((l) => keyOf(l.text) === "uses")) continue; // reusable workflow calls cannot set a timeout
    if (keys.some((l) => keyOf(l.text) === "timeout-minutes")) continue;
    add({
      id: "timeout",
      severity: "low",
      line: j.line,
      title: `Job "${j.id}" has no timeout-minutes`,
      detail: "A hung step holds the runner until the 360-minute default, and on private repositories every minute counts against your Actions quota.",
      fix: "Set a timeout a little above the job's normal run time.",
      snippet: `${j.id}:\n  timeout-minutes: 15`,
    });
  }
  if (!findings.some((f) => f.id === "timeout")) passed.push("Every job has a timeout");

  // 7. Steps that hide failures.
  for (const l of lines) {
    if (keyOf(l.text) === "continue-on-error" && /^["']?true["']?$/.test(valueOf(l.text)))
      add({
        id: "continue-on-error",
        severity: "medium",
        line: l.n,
        title: "continue-on-error: true",
        detail: "The step can fail and the job still shows green, so a broken test or scan goes unnoticed.",
        fix: "Remove it. If a failure really is fine, give the step an id and check steps.<id>.outcome in a later step.",
      });
  }
  for (const block of scriptBlocks(lines)) {
    if (block.key !== "run") continue;
    for (const l of block.lines)
      if (/\|\|\s*true\s*$/.test(l.text))
        add({
          id: "or-true",
          severity: "low",
          line: l.n,
          title: "|| true hides a failing command",
          detail: "The command's exit code is thrown away, so the step passes even when it fails.",
          fix: "Remove it, or handle the specific exit code you expect.",
          snippet: 'run: |\n  grep -q pattern file || [ $? -eq 1 ]',
        });
  }

  // 8. Deploy workflows with no concurrency.
  const deployWord = /deploy|release|production/i;
  const hasConcurrency =
    !!top("concurrency") || jobs.some((j) => jobKeys(lines, j).some((l) => keyOf(l.text) === "concurrency"));
  if (!hasConcurrency) {
    const nameLine = top("name");
    let marker: Line | undefined;
    if (nameLine && deployWord.test(valueOf(nameLine.text))) marker = nameLine;
    for (const j of jobs) {
      if (marker) break;
      const keys = jobKeys(lines, j);
      const env = keys.find((l) => keyOf(l.text) === "environment");
      const name = keys.find((l) => keyOf(l.text) === "name");
      if (deployWord.test(j.id)) marker = lines.find((l) => l.n === j.line);
      else if (name && deployWord.test(valueOf(name.text))) marker = name;
      else if (env) marker = env;
    }
    if (marker)
      add({
        id: "concurrency",
        severity: "medium",
        line: marker.n,
        title: "Deploy workflow with no concurrency group",
        detail: "Two pushes close together start two deploys that can overlap and finish out of order, so an older commit may end up live.",
        fix: "Add a concurrency group so deploys queue one at a time.",
        snippet: "concurrency:\n  group: deploy-production\n  cancel-in-progress: false",
      });
  }

  if (hasConcurrency) passed.push("Runs are grouped with concurrency");

  // 9. What GitHub refuses, or runs differently from how it reads.
  const before = findings.length;
  checkWorkflowRejects(text, add);
  if (findings.length === before) passed.push("Jobs, steps, conditions and outputs refer to things that exist");

  const order: Record<Severity, number> = { high: 0, medium: 1, low: 2 };
  findings.sort((a, b) => order[a.severity] - order[b.severity] || (a.line ?? 0) - (b.line ?? 0));
  return { jobs: jobs.length, actions, findings, passed };
}
