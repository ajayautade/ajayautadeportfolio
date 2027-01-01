/**
 * Workflow mistakes that GitHub refuses, or accepts and then runs differently from how they read: a needs:
 * that names no job, secrets in an if:, an if: that is always true, python-version: 3.10 read as 3.1, a
 * runner image that is gone. Works on the parsed YAML, so block and flow style are read alike.
 *
 * Contexts per key: https://docs.github.com/actions/reference/workflows-and-actions/contexts#context-availability
 * Runner images: https://github.com/actions/runner-images#available-images (both checked 2026-12-28).
 */
import type { Finding } from "./gha-workflow";
import { entry, get, items, parseYamlDocuments, str, type YEntry, type YNode } from "./yaml-reader";

/** Labels GitHub used to offer that are no longer in its list of images, and the closest one that is. */
export const RETIRED_RUNNERS: Record<string, string> = {
  "ubuntu-16.04": "ubuntu-24.04",
  "ubuntu-18.04": "ubuntu-24.04",
  "ubuntu-20.04": "ubuntu-24.04",
  "windows-2016": "windows-2022",
  "windows-2019": "windows-2022",
  "macos-10.15": "macos-15",
  "macos-11": "macos-15",
  "macos-12": "macos-15",
  "macos-12-large": "macos-15-large",
  "macos-12-xl": "macos-15-large",
  "macos-13": "macos-15-intel",
  "macos-13-large": "macos-15-large",
  "macos-13-xlarge": "macos-15-xlarge",
  "macos-14": "macos-15",
  "macos-14-large": "macos-15-large",
  "macos-14-xlarge": "macos-15-xlarge",
};

/** Keys that describe a step without saying what it does. Any other key may be a newer kind of step. */
const STEP_KEYS = new Set(["name", "id", "if", "with", "env", "shell", "working-directory", "continue-on-error", "timeout-minutes"]);

const entries = (n: YNode | undefined): YEntry[] => (n?.kind === "map" ? n.entries : []);
/** A value written alone or as a list: needs: build, needs: [a, b]. */
const oneOrMore = (n: YNode | undefined): YNode[] => (n?.kind === "seq" ? n.items : n ? [n] : []);

/** The nearest name, for "did you mean". */
function closest(name: string, all: string[]): string | undefined {
  const plain = (s: string) => s.toLowerCase().replace(/[-_]|s$/g, "");
  return all.find((a) => plain(a) === plain(name)) ?? all.find((a) => a.length > 2 && name.length > 2 && (a.includes(name) || name.includes(a)));
}

/** The expressions in a value, without the text in their quotes. An if: is an expression with or without ${{ }}. */
function expressions(text: string, whole = false): string[] {
  const inside = [...text.matchAll(/\$\{\{([\s\S]*?)\}\}/g)].map((m) => m[1]);
  return (inside.length > 0 || !whole ? inside : [text]).map((e) => e.replace(/'(?:[^']|'')*'/g, "''"));
}

const CONTEXTS = /(?<![\w.'-])(github|env|vars|job|jobs|steps|runner|secrets|strategy|matrix|needs|inputs)\s*(?=\.|\[)/g;
const list = (text: string) => text.split(" ");
const ALLOWED: Record<string, { where: string; contexts: string[] }> = {
  "job-if": { where: "a job's if:", contexts: list("github needs vars inputs") },
  "step-if": { where: "a step's if:", contexts: list("github needs strategy matrix job runner env vars steps inputs") },
  "runs-on": { where: "runs-on:", contexts: list("github needs strategy matrix vars inputs") },
  strategy: { where: "strategy:", contexts: list("github needs vars inputs") },
  "job-env": { where: "a job's env:", contexts: list("github needs strategy matrix vars secrets inputs") },
  env: { where: "the workflow's env:", contexts: list("github secrets inputs vars") },
  "job-with": { where: "with: on a reusable workflow", contexts: list("github needs strategy matrix inputs vars") },
};

const INSTEAD: Record<string, string> = {
  "step-if": "Give the job an env: with the secret, and test that env variable in the if:.",
  "job-if": "Move the condition to the steps, use a repository variable (vars), or work it out in an earlier job and read its output through needs.",
  "job-with": "Write the value out, use a repository variable (vars), or pass it from an earlier job's outputs.",
};

/** Every text value under a node, with its line. */
function texts(n: YNode | undefined): { text: string; line: number }[] {
  if (!n) return [];
  if (n.kind === "scalar") return n.value === null ? [] : [{ text: n.value, line: n.line }];
  return n.kind === "seq" ? n.items.flatMap(texts) : n.entries.flatMap((e) => texts(e.value));
}

export function checkWorkflowRejects(source: string, add: (f: Finding) => void) {
  let root: YNode | undefined;
  try {
    root = parseYamlDocuments(source).docs[0]?.node;
  } catch {
    return;
  }
  const jobsNode = get(root, "jobs");
  if (root?.kind !== "map" || jobsNode?.kind !== "map") return;

  duplicates(root, add);
  if (!root.entries.some((e) => e.key === "on" || e.key === "true"))
    add({ id: "structure", severity: "high", title: "No on: block", detail: "on: says what starts the workflow. Without it GitHub refuses the file.", fix: "Say which events start it.", snippet: "on:\n  push:\n    branches: [main]\n  pull_request:" });

  const contexts = (place: keyof typeof ALLOWED, node: YNode | undefined, whole = false) => {
    const { where, contexts: ok } = ALLOWED[place];
    const seen = new Set<string>();
    for (const { text, line } of texts(node))
      for (const e of expressions(text, whole))
        for (const [, name] of e.matchAll(CONTEXTS)) {
          if (ok.includes(name) || seen.has(name)) continue;
          seen.add(name);
          add({
            id: "context",
            severity: "high",
            line,
            title: `${name} is not available in ${where}`,
            detail: `GitHub only offers some contexts at each place, and refuses the whole workflow with "Unrecognized named-value: '${name}'".`,
            fix: INSTEAD[place] ?? `Only ${ok.join(", ")} can be used here.`,
            ...(name === "secrets" && place === "step-if" ? { snippet: "env:\n  TOKEN: ${{ secrets.TOKEN }}\nsteps:\n  - if: env.TOKEN != ''\n    run: ./publish.sh" } : {}),
          });
        }
  };

  const condition = (e: YEntry | undefined, place: "job-if" | "step-if") => {
    const text = str(e?.value);
    if (!e || text === undefined) return;
    contexts(place, e.value, true);
    const outside = text.replace(/\$\{\{[\s\S]*?\}\}/g, "").trim();
    if (text.includes("${{") && outside !== "")
      add({
        id: "if-always",
        severity: "high",
        line: e.line,
        title: "This if: is always true",
        detail: `GitHub fills in the \${{ }} and is left with a piece of text that also holds "${outside.slice(0, 40)}". Any text that is not empty counts as true, so the condition never stops anything.`,
        fix: "Put the whole condition inside one ${{ }}, or leave the braces out.",
        snippet: `if: ${text.replace(/\$\{\{\s*|\s*\}\}/g, "").trim()}`,
      });
    refCompare(text, e.line, add);
  };

  contexts("env", get(root, "env"));
  const jobIds = jobsNode.entries.map((e) => e.key);
  const topPermissions = get(root, "permissions");

  for (const { key: id, value: job, line } of jobsNode.entries) {
    if (job.kind !== "map") continue;
    const steps = items(get(job, "steps"));
    const reusable = entry(job, "uses");
    const needs = oneOrMore(get(job, "needs"));

    if (!reusable && !entry(job, "runs-on"))
      add({ id: "structure", severity: "high", line, title: `Job "${id}" has no runs-on`, detail: "Every job needs a runner, or a reusable workflow to call. GitHub refuses the file without one.", fix: "Name the runner.", snippet: `${id}:\n  runs-on: ubuntu-latest` });
    if (reusable && (entry(job, "steps") || entry(job, "runs-on")))
      add({ id: "structure", severity: "high", line: reusable.line, title: `Job "${id}" both calls a workflow and has ${entry(job, "steps") ? "steps" : "runs-on"}`, detail: "A job that uses: a reusable workflow runs that workflow's own jobs, so it cannot have a runner or steps. GitHub refuses the file.", fix: "Move the steps into a job of their own." });

    for (const need of needs) {
      const name = str(need);
      if (!name || jobIds.includes(name)) continue;
      const close = closest(name, jobIds);
      add({ id: "needs", severity: "high", line: need.line, title: `needs: ${name} is not a job in this file`, detail: `GitHub refuses the workflow: "Job '${id}' depends on unknown job '${name}'".${close ? ` Did you mean ${close}?` : ""}`, fix: close ? `Write needs: ${close}.` : `The jobs here are ${jobIds.join(", ")}.` });
    }

    runners(job, add);
    versions(job, add);
    condition(entry(job, "if"), "job-if");
    contexts("runs-on", get(job, "runs-on"));
    contexts("strategy", get(job, "strategy"));
    contexts("job-env", get(job, "env"));
    if (reusable) contexts("job-with", get(job, "with"));

    // Outputs of steps and jobs that nothing sets read as empty text, without an error.
    const stepIds = steps.map((s) => str(get(s, "id"))).filter((s): s is string => s !== undefined);
    const needed = needs.map((n) => str(n));
    const reported = new Set<string>();
    for (const e of entries(job))
      for (const { text, line: at } of texts(e.key === "steps" || e.key === "if" ? undefined : e.value)) outputs(text, at);
    for (const s of [job, ...steps]) if (entry(s, "if")) outputs(str(get(s, "if")) ?? "", entry(s, "if")!.line, true);
    for (const s of steps) for (const e of entries(s)) if (e.key !== "if") for (const { text, line: at } of texts(e.value)) outputs(text, at);

    function outputs(text: string, at: number, whole = false) {
      for (const e of expressions(text, whole)) {
        for (const [, name] of e.matchAll(/(?<![\w.-])steps\.([\w-]+)/g)) {
          if (stepIds.includes(name) || reported.has(`s ${name}`)) continue;
          reported.add(`s ${name}`);
          const close = closest(name, stepIds);
          add({ id: "output-missing", severity: "high", line: at, title: `No step in "${id}" has the id ${name}`, detail: `steps.${name} is empty here, and GitHub gives no error. ids belong to one job, so a step in another job does not count.${close ? ` Did you mean ${close}?` : ""}`, fix: close ? `Write steps.${close}.` : `Add id: ${name} to the step that sets the value. From another job, use needs.<job>.outputs.` });
        }
        for (const [, name, output] of e.matchAll(/(?<![\w.-])needs\.([\w-]+)(?:\.outputs\.([\w-]+))?/g)) {
          if (reported.has(`n ${name} ${output}`)) continue;
          reported.add(`n ${name} ${output}`);
          const source = get(jobsNode, name);
          if (!needed.includes(name)) {
            if (jobIds.includes(name)) add({ id: "output-missing", severity: "high", line: at, title: `needs.${name} is empty: "${id}" does not list it under needs`, detail: `A job sees only the jobs in its own needs:, not the ones those jobs waited for.`, fix: `Add ${name} to needs.`, snippet: `${id}:\n  needs: [${[...needed.filter(Boolean), name].join(", ")}]` });
          } else if (output && source && !entry(source, "uses") && !entry(get(source, "outputs"), output))
            add({
              id: "output-missing",
              severity: "high",
              line: at,
              title: `Job "${name}" has no output called ${output}`,
              detail: "Writing to $GITHUB_OUTPUT makes a step output. Another job sees it only when the job lists it under its own outputs:. Until then the value is empty, with no error.",
              fix: `Add it to the outputs of ${name}.`,
              snippet: `${name}:\n  outputs:\n    ${output}: \${{ steps.<step id>.outputs.${output} }}`,
            });
        }
      }
    }

    const seenIds = new Set<string>();
    const matrix = get(job, "strategy", "matrix");
    for (const step of steps) {
      if (step.kind !== "map") continue;
      const [uses, run] = [entry(step, "uses"), entry(step, "run")];
      if (uses && run) add({ id: "structure", severity: "high", line: Math.max(uses.line, run.line), title: "A step cannot have both uses and run", detail: "A step runs an action or a script, never both. GitHub refuses the file.", fix: "Split it into two steps." });
      else if (!uses && !run && step.entries.every((e) => STEP_KEYS.has(e.key))) add({ id: "structure", severity: "high", line: step.line, title: "This step has no uses and no run", detail: "A step needs one of the two. GitHub refuses the file. A dash too many, which splits one step in two, is the usual cause.", fix: "Add uses or run, or remove the extra dash." });
      const stepId = str(get(step, "id"));
      if (stepId && seenIds.has(stepId)) add({ id: "structure", severity: "high", line: entry(step, "id")!.line, title: `Two steps have the id ${stepId}`, detail: "Step ids have to be different within a job. GitHub refuses the file.", fix: "Rename one of them." });
      if (stepId) seenIds.add(stepId);
      condition(entry(step, "if"), "step-if");

      const action = str(uses?.value) ?? "";
      const withNode = get(step, "with");
      if (/^actions\/upload-artifact@(?!v[123]\b)/i.test(action) && matrix) {
        const name = str(get(withNode, "name"));
        const own = /\$\{\{[^}]*\b(matrix|strategy|runner|github\.job|env|steps|hashFiles)\b/.test(name ?? "");
        if (!own && !/^true$/i.test(str(get(withNode, "overwrite")) ?? ""))
          add({
            id: "artifact-name",
            severity: "high",
            line: entry(withNode, "name")?.line ?? uses!.line,
            title: "Every matrix job uploads an artifact with the same name",
            detail: `Since version 4 an artifact cannot be added to, so the first job creates ${name ? `"${name}"` : 'the default name "artifact"'} and the others fail with "an artifact with this name already exists".`,
            fix: "Put a matrix value in the name, and download them together with pattern and merge-multiple.",
            snippet: `with:\n  name: ${name ?? "build"}-\${{ strategy.job-index }}`,
          });
      }
      oidc(action, withNode, uses?.line, get(job, "permissions") ?? topPermissions, add);
    }
  }

  for (const s of items(get(root, "on", "schedule"))) {
    const cron = entry(s, "cron");
    const text = str(cron?.value)?.trim();
    if (!cron || !text || text.startsWith("$")) continue; // $cron-daily in a starter template
    const fields = text.split(/\s+/);
    if (fields.length !== 5)
      add({ id: "cron", severity: "high", line: cron.line, title: `The schedule has ${fields.length} ${fields.length === 1 ? "field" : "fields"} instead of 5`, detail: "GitHub reads minute, hour, day of month, month and day of week. It has no seconds, no years and no words such as @daily.", fix: "Write five fields.", snippet: 'cron: "17 3 * * *"' });
    else if (/^(\*|\*\/[1-4])$/.test(fields[0]))
      add({ id: "cron", severity: "medium", line: cron.line, title: "GitHub runs a schedule every 5 minutes at most", detail: `"${fields[0]}" in the minute field asks for more than that, so runs are skipped. Schedules also start late when GitHub is busy.`, fix: "Use */5 or slower, or a webhook or repository_dispatch for something that cannot wait." });
  }
}

/* ------------------------------------------------------------------ */

function duplicates(n: YNode, add: (f: Finding) => void) {
  if (n.kind === "seq") n.items.forEach((i) => duplicates(i, add));
  if (n.kind !== "map") return;
  const seen = new Map<string, number>();
  for (const e of n.entries) {
    const first = seen.get(e.key);
    if (first !== undefined && first !== e.line && e.key !== "<<")
      add({ id: "structure", severity: "high", line: e.line, title: `${e.key} is written twice in the same block`, detail: `It is already on line ${first}. GitHub refuses the file with "'${e.key}' is already defined".`, fix: `Join the two into one ${e.key}.` });
    seen.set(e.key, first ?? e.line);
    duplicates(e.value, add);
  }
}

function runners(job: YNode, add: (f: Finding) => void) {
  const runsOn = get(job, "runs-on");
  const labels = [...oneOrMore(runsOn?.kind === "map" ? get(runsOn, "labels") : runsOn)];
  if (labels.some((l) => str(l) === "self-hosted")) return;
  const fromMatrix = labels.some((l) => /matrix\./.test(str(l) ?? ""));
  const all = [...labels.flatMap(texts), ...(fromMatrix ? texts(get(job, "strategy", "matrix")) : [])];
  for (const { text, line } of all) {
    const next = Object.hasOwn(RETIRED_RUNNERS, text) ? RETIRED_RUNNERS[text] : undefined;
    if (next)
      add({
        id: "runner",
        severity: "high",
        line,
        title: `GitHub no longer has a ${text} runner`,
        detail: "The label is not in GitHub's list of runner images any more, so no hosted runner picks the job up and it never starts.",
        fix: `Move to ${next}, and check the tools the job expects to find there.`,
        snippet: `runs-on: ${next}`,
      });
  }
}

/** An unquoted 3.10 is a number, and a number has no zero at the end. */
const LOSES_ZERO = /^\d+\.\d*[1-9]0$/;

function versions(job: YNode, add: (f: Finding) => void) {
  const report = (n: YNode, key: string) => {
    if (n.kind !== "scalar" || !n.plain || !LOSES_ZERO.test(n.value ?? "")) return;
    const read = String(Number(n.value));
    add({
      id: "version-number",
      severity: "high",
      line: n.line,
      title: `${key}: ${n.value} means ${read}`,
      detail: `Without quotes YAML reads ${n.value} as a number, and the zero at the end goes. The step asks for version ${read}, which is an old release or does not exist.`,
      fix: "Put it in quotes.",
      snippet: `${key}: "${n.value}"`,
    });
  };
  const walk = (n: YNode | undefined, versionKey?: string) => {
    if (n?.kind === "seq") n.items.forEach((i) => (i.kind === "scalar" ? versionKey && report(i, versionKey) : walk(i, versionKey)));
    if (n?.kind !== "map") return;
    for (const e of n.entries) {
      const key = /version|^(?:python|go|golang|ruby|php|java|node|terraform)$/i.test(e.key) ? e.key : undefined;
      if (e.value.kind === "scalar") {
        if (key) report(e.value, key);
      } else walk(e.value, key);
    }
  };
  walk(get(job, "strategy", "matrix"));
  for (const s of items(get(job, "steps"))) walk(get(s, "with"));
}

const REF_COMPARE = /\bgithub\.(ref|ref_name|base_ref|head_ref)\s*[=!]=\s*'([^']*)'/g;

function refCompare(text: string, line: number, add: (f: Finding) => void) {
  for (const [, field, value] of text.matchAll(REF_COMPARE)) {
    const full = value.startsWith("refs/");
    if (value === "" || (field === "ref") === full) continue;
    const right = field === "ref" ? `github.ref == 'refs/heads/${value}'` : `github.${field} == '${value.replace(/^refs\/(?:heads|tags)\//, "")}'`;
    add({
      id: "ref-compare",
      severity: "high",
      line,
      title: `github.${field} is never '${value}'`,
      detail: field === "ref" ? `github.ref holds the full name, such as refs/heads/${value} for a branch or refs/tags/v1 for a tag, so this comparison never matches.` : `github.${field} holds the short name, without refs/heads/, so this comparison never matches.`,
      fix: `Compare with ${right.split("== ")[1]}${field === "ref" ? ", or use github.ref_name for the short name" : ""}.`,
      snippet: `if: ${right}`,
    });
  }
}

function oidc(action: string, withNode: YNode | undefined, line: number | undefined, permissions: YNode | undefined, add: (f: Finding) => void) {
  const has = (key: string) => str(get(withNode, key)) !== undefined;
  const cloud =
    /^aws-actions\/configure-aws-credentials@/i.test(action) && has("role-to-assume") && !has("aws-access-key-id") && !has("web-identity-token-file") && !has("role-chaining")
      ? "AWS"
      : /^google-github-actions\/auth@/i.test(action) && has("workload_identity_provider")
        ? "Google Cloud"
        : /^azure\/login@/i.test(action) && has("client-id") && !has("creds") && !/^identity$/i.test(str(get(withNode, "auth-type")) ?? "")
          ? "Azure"
          : undefined;
  if (!cloud) return;
  const granted = str(permissions) === "write-all" || str(get(permissions, "id-token")) === "write";
  if (!granted)
    add({
      id: "id-token",
      severity: "high",
      line,
      title: `Signing in to ${cloud} needs id-token: write`,
      detail: `This step asks GitHub for a short-lived token, and GitHub only gives one to a job with that permission. ${permissions ? "The permissions block that applies here does not have it" : "It is never on by default"}, so the step fails before it reaches ${cloud}.`,
      fix: "Add it to the job, with contents: read for the checkout, because a permissions block switches off everything it does not list.",
      snippet: "permissions:\n  id-token: write\n  contents: read",
      ...(cloud === "AWS" ? { links: [{ href: "/tools/github-oidc-trust-policy", label: "OIDC trust policy generator" }] } : {}),
    });
}
