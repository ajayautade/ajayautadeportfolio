/**
 * A small static checker for GitHub Actions workflow files. It reads the YAML line by line and
 * flags common security and reliability problems. It does not parse YAML fully, evaluate
 * expressions, or follow reusable workflows and composite actions.
 */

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
const bare = (text: string) => text.replace(/^-\s+/, "");
const keyOf = (text: string) => bare(text).match(/^(["']?)([\w.-]+)\1\s*:(?:\s|$)/)?.[2];
const valueOf = (text: string) => bare(text).replace(/^(["']?)[\w.-]+\1\s*:\s*/, "");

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
const jobKeys = (lines: Line[], job: Job) =>
  lines.slice(job.start, job.end).filter((l) => l.text !== "" && l.indent === job.childIndent && !l.text.startsWith("-"));

/** The run: and script: blocks: each entry is the key line plus its block lines. */
function scriptBlocks(lines: Line[]): { key: "run" | "script"; lines: Line[] }[] {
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

/** Event fields that whoever opens the issue, PR, comment or commit can set to any text. */
const UNTRUSTED_RE =
  /github\.head_ref|github\.event\.[\w.*\[\]'"-]*?(?:\.title|\.body|\.message|head\.ref|head\.label|head_branch|head\.repo\.default_branch|page_name|author\.name|author\.email|committer\.name|committer\.email)\b/;
const EXPR_RE = /\$\{\{([^}]*)\}\}/g;

const envNameFor = (expr: string) => {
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
    if (SHA_RE.test(version)) continue;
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

  const order: Record<Severity, number> = { high: 0, medium: 1, low: 2 };
  findings.sort((a, b) => order[a.severity] - order[b.severity] || (a.line ?? 0) - (b.line ?? 0));
  return { jobs: jobs.length, actions, findings, passed };
}
