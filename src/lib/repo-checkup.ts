/**
 * The repository checkup: takes a public GitHub repository, picks out its Dockerfiles, GitHub
 * Actions workflows and Kubernetes manifests, runs the site's three checkers over them and adds
 * the results up into one report.
 *
 * The checks themselves live in dockerfile.ts, gha-workflow.ts and k8s-manifest.ts. This file only
 * decides which files to read, how to score them and how to write the report. It makes no network
 * request itself (see github-repo.ts), so all of it can be tested without one.
 */
import { checkDockerfile } from "./dockerfile";
import { checkWorkflow } from "./gha-workflow";
import { checkManifest, parseYamlDocuments, type YNode } from "./k8s-manifest";
import { encodeHash, toBase64Url } from "./share";

export type Severity = "high" | "medium" | "low";
export type AreaId = "docker" | "workflows" | "kubernetes";

export const AREAS: { id: AreaId; title: string; one: string; many: string }[] = [
  { id: "docker", title: "Dockerfiles", one: "Dockerfile", many: "Dockerfiles" },
  { id: "workflows", title: "GitHub Actions workflows", one: "workflow", many: "workflows" },
  { id: "kubernetes", title: "Kubernetes manifests", one: "manifest", many: "manifests" },
];

/** Most files of each kind that one checkup reads, so a very large repository cannot flood GitHub or the page. */
export const MAX_FILES: Record<AreaId, number> = { docker: 20, workflows: 20, kubernetes: 40 };
/** Files past this size are left out: hand-written ones are far smaller. */
export const MAX_FILE_BYTES = 256 * 1024;
/** Points a file loses for each kind of problem, however many times the problem appears in it. */
export const POINTS: Record<Severity, number> = { high: 20, medium: 8, low: 2 };

/* ------------------------------------------------------------------ */
/* Reading the link                                                    */
/* ------------------------------------------------------------------ */

export interface RepoRef {
  owner: string;
  name: string;
  /** Branch, tag or commit from the link. Without one the default branch is read. */
  ref?: string;
}

const OWNER = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;
const NAME = /^(?!\.{1,2}$)[A-Za-z0-9._-]{1,100}$/;
const REF = /^(?![./-])(?!.*(?:\.\.|\/\/|@\{))[A-Za-z0-9._/@+#=-]{1,200}$/;

export const isRef = (value: string) => REF.test(value);

/** Reads `owner/name` or any github.com link to a repository, one of its branches or one of its files. */
export function parseRepo(input: string): RepoRef | { error: string } {
  const text = input.trim();
  if (text === "") return { error: "Paste a link to a public GitHub repository, such as https://github.com/owner/name." };
  const bad = { error: "That is not a GitHub repository link. It should look like https://github.com/owner/name." };

  let rest = text.replace(/^git@github\.com:/i, "").replace(/^(?:https?|ssh|git):\/\/(?:git@)?/i, "");
  const hadScheme = rest !== text;
  if (/^(?:www\.)?github\.com(?:\/|$)/i.test(rest)) rest = rest.replace(/^(?:www\.)?github\.com\/?/i, "");
  else if (hadScheme && !/^git@github\.com:/i.test(text)) return { error: "Only repositories on github.com can be read." };

  const parts = rest.replace(/[?#].*$/, "").split("/").filter(Boolean);
  if (parts.length < 2) return bad;
  const owner = parts[0];
  const name = parts[1].replace(/\.git$/i, "");
  if (!OWNER.test(owner) || !NAME.test(name)) return bad;

  // github.com/o/n/tree/<ref>/path and /blob/<ref>/path. A branch name with a slash cannot be told
  // apart from the path after it, so only the first part is taken.
  const kind = parts[2];
  if ((kind === "tree" || kind === "blob" || kind === "commit") && parts[3]) {
    let ref = parts[3];
    try {
      ref = decodeURIComponent(ref);
    } catch {
      return bad;
    }
    if (!isRef(ref)) return bad;
    return { owner, name, ref };
  }
  return { owner, name };
}

/* ------------------------------------------------------------------ */
/* Picking the files                                                   */
/* ------------------------------------------------------------------ */

/** One file in the repository's file list. */
export interface TreeFile {
  path: string;
  size: number;
}

export interface PickedFile extends TreeFile {
  area: AreaId;
}

export interface Skipped {
  /** Why these files were left out, as a full sentence. */
  reason: string;
  paths: string[];
}

export interface Picked {
  files: PickedFile[];
  /** Dockerfiles that a .dockerignore in the repository covers. */
  ignoreFor: ReadonlySet<string>;
  skipped: Skipped[];
}

/** Copied-in code and test inputs: problems there are not this repository's to fix. */
const NOT_OURS = /(?:^|\/)(?:node_modules|vendor|third[_-]party|testdata|fixtures|__fixtures__)\//i;
/** YAML that other tools own. None of it is a Kubernetes object. */
const OTHER_YAML =
  /(?:^|\/)(?:\.[^/]+|(?:docker-)?compose[^/]*|values[^/]*|chart|mkdocs|action|pnpm-lock|pnpm-workspace|openapi[^/]*|swagger[^/]*|buildspec[^/]*|cloudbuild[^/]*|appspec|codecov|pubspec|environment|dependabot)\.ya?ml$/i;
const K8S_HINT = /(?:^|[/_.-])(?:k8s|kube|kubernetes|kustomize|manifests?|deploy(?:ment)?s?|base|overlays?|argocd|gitops|cluster|infra)(?:[/_.-]|$)/i;

function areaOf(path: string): AreaId | null {
  const base = path.slice(path.lastIndexOf("/") + 1);
  if (/^\.github\/workflows\/[^/]+\.ya?ml$/i.test(path)) return "workflows";
  if (/^(?:dockerfile|containerfile)(?:[._-][\w.-]+)?$/i.test(base) || /\.(?:dockerfile|containerfile)$/i.test(base)) {
    // Dockerfile.dockerignore is not a Dockerfile, and templates are not one yet.
    return /\.(?:dockerignore|md|txt|j2|jinja2?|tmpl|tpl|template|erb|sh|py|js|ts|go|json|ya?ml)$/i.test(base) ? null : "docker";
  }
  if (/\.ya?ml$/i.test(base) && !/(?:^|\/)\.[^/]+\//.test(path) && !OTHER_YAML.test(path)) return "kubernetes";
  return null;
}

/** Chooses the files worth reading from the repository's file list, nearest the top of the repository first. */
export function pickFiles(tree: TreeFile[]): Picked {
  const chartDirs = tree.flatMap((f) => (/(?:^|\/)Chart\.ya?ml$/.test(f.path) ? [f.path.slice(0, f.path.lastIndexOf("/") + 1)] : []));
  const inChart = (path: string) => chartDirs.some((dir) => path.startsWith(`${dir}templates/`));
  const depth = (path: string) => path.split("/").length;

  const helm: string[] = [];
  const large: string[] = [];
  const found: Record<AreaId, TreeFile[]> = { docker: [], workflows: [], kubernetes: [] };
  for (const file of tree) {
    const area = NOT_OURS.test(file.path) ? null : areaOf(file.path);
    if (!area) continue;
    if (area === "kubernetes" && inChart(file.path)) helm.push(file.path);
    else if (file.size > MAX_FILE_BYTES) large.push(file.path);
    else found[area].push(file);
  }

  const files: PickedFile[] = [];
  const skipped: Skipped[] = [];
  for (const { id } of AREAS) {
    const hint = (f: TreeFile) => (id === "kubernetes" && !K8S_HINT.test(f.path) ? 1 : 0);
    const sorted = found[id].sort((a, b) => hint(a) - hint(b) || depth(a.path) - depth(b.path) || (a.path < b.path ? -1 : 1));
    files.push(...sorted.slice(0, MAX_FILES[id]).map((f) => ({ ...f, area: id })));
    const over = sorted.slice(MAX_FILES[id]).map((f) => f.path);
    if (over.length > 0) {
      const what = { docker: "Dockerfiles", workflows: "workflows", kubernetes: "YAML files that may be Kubernetes manifests" }[id];
      skipped.push({ reason: `Not read: one checkup reads up to ${MAX_FILES[id]} ${what}.`, paths: over });
    }
  }
  if (helm.length > 0)
    skipped.push({ reason: "Helm templates: run helm template and paste the output into the manifest checker.", paths: helm });
  if (large.length > 0) skipped.push({ reason: "Larger than 256 KB.", paths: large });

  // A checker that sees one file can only say "make sure there is a .dockerignore". Here the file list
  // answers it: one next to the Dockerfile, or in a folder above it, where the build context may start.
  const ignores = new Set(tree.map((f) => f.path).filter((path) => /(?:^|\/|\.)\.?dockerignore$/i.test(path)));
  const covered = (path: string) => {
    if (ignores.has(`${path}.dockerignore`)) return true;
    const dirs = path.split("/").slice(0, -1);
    return Array.from({ length: dirs.length + 1 }, (_, i) => [...dirs.slice(0, i), ".dockerignore"].join("/")).some((p) => ignores.has(p));
  };
  return { files, skipped, ignoreFor: new Set(files.filter((f) => f.area === "docker" && covered(f.path)).map((f) => f.path)) };
}

/* ------------------------------------------------------------------ */
/* Checking one file                                                   */
/* ------------------------------------------------------------------ */

export interface ReportFinding {
  id: string;
  severity: Severity;
  /** Every line it was found on: the same finding on several lines is listed once. */
  lines: number[];
  title: string;
  detail: string;
  /** What to do about it, when the checker says so apart from the detail. */
  fix?: string;
  snippet?: string;
  /** The object and container it is about, for manifests. */
  where?: string;
  /** Pages on this site that help with the fix. */
  links?: { href: string; label: string }[];
}

export interface FileReport {
  path: string;
  area: AreaId;
  score: number;
  findings: ReportFinding[];
  /** The file itself, for opening it in its own checker. Set by buildReport. */
  text?: string;
}

/** A checker's own finding, which has at most one line. */
type RawFinding = Omit<ReportFinding, "lines"> & { line?: number };

export type FileOutcome = { report: FileReport } | { skip: string } | { ignore: true };

const RANK: Record<Severity, number> = { high: 0, medium: 1, low: 2 };

/** 100 minus the points for each kind of problem in the file, never below 0. */
export function fileScore(findings: Pick<ReportFinding, "id" | "severity">[]): number {
  const worst = new Map<string, Severity>();
  for (const f of findings) {
    const seen = worst.get(f.id);
    if (!seen || RANK[f.severity] < RANK[seen]) worst.set(f.id, f.severity);
  }
  return Math.max(0, 100 - [...worst.values()].reduce((sum, severity) => sum + POINTS[severity], 0));
}

const child = (node: YNode | undefined, key: string) =>
  node?.kind === "map" ? node.entries.find((e) => e.key === key)?.value : undefined;
const scalar = (node: YNode | undefined) => (node?.kind === "scalar" ? node.value : undefined);

/**
 * True when the file holds part of a workload, for Kustomize to lay over the full one. Judged on its
 * own it would seem to lack an image, probes and limits that are set in the base. An apps/v1 workload
 * must have a selector, so one without it is a patch.
 */
export function isPatch(path: string, text: string): boolean {
  if (/(?:^|[/_.-])patch(?:es)?(?:[/_.-])/i.test(path)) return true;
  return parseYamlDocuments(text).docs.some(({ node }) => {
    const kind = scalar(child(node, "kind"));
    return (
      scalar(child(node, "apiVersion")) === "apps/v1" &&
      (kind === "Deployment" || kind === "StatefulSet" || kind === "DaemonSet") &&
      child(child(node, "spec"), "selector") === undefined
    );
  });
}

function report(file: { path: string; area: AreaId }, findings: RawFinding[]): FileOutcome {
  const merged = new Map<string, ReportFinding>();
  for (const { line, ...f } of findings) {
    const key = JSON.stringify([f.id, f.severity, f.title, f.where]);
    const entry = merged.get(key) ?? { ...f, lines: [] };
    if (line !== undefined && !entry.lines.includes(line)) entry.lines.push(line);
    merged.set(key, entry);
  }
  const sorted = [...merged.values()].sort((a, b) => RANK[a.severity] - RANK[b.severity] || (a.lines[0] ?? 0) - (b.lines[0] ?? 0));
  return { report: { path: file.path, area: file.area, score: fileScore(sorted), findings: sorted } };
}

/** Runs the matching checker. "ignore" means the file turned out not to be a Kubernetes manifest. */
export function checkFile(file: { path: string; area: AreaId }, text: string, hasDockerignore = false): FileOutcome {
  if (file.area === "docker") {
    if (text.trim() === "") return { skip: "Empty file." };
    const result = checkDockerfile(text);
    if ("error" in result) return { skip: result.error };
    return report(
      file,
      result.findings.flatMap(({ id, severity, line, title, detail }) => {
        if (id !== "dockerignore") return [{ id, severity, line, title, detail }];
        return hasDockerignore ? [] : [{ id, severity, line, title: "No .dockerignore for COPY . .", detail }];
      }),
    );
  }

  if (file.area === "workflows") {
    if (text.trim() === "") return { skip: "Empty file." };
    const result = checkWorkflow(text);
    if ("error" in result) return { skip: result.error };
    return report(
      file,
      result.findings.map(({ id, severity, line, title, detail, fix, snippet, links }) => ({
        id,
        severity,
        line,
        title,
        detail,
        fix,
        snippet,
        links,
      })),
    );
  }

  if (!/^[ \t-]*["']?apiVersion["']?\s*:/m.test(text) || !/^[ \t-]*["']?kind["']?\s*:/m.test(text)) return { ignore: true };
  if (/\{\{.*\}\}/.test(text)) return { skip: "Template syntax ({{ }}): the values are not known until it is rendered." };
  if (isPatch(file.path, text)) return { skip: "Kustomize patches: only part of an object, so they cannot be judged on their own." };
  const result = checkManifest(text);
  if ("error" in result) return /^No Kubernetes object/.test(result.error) ? { ignore: true } : { skip: result.error };
  // Services, ConfigMaps and the like only have their API version checked. Counting each as a
  // perfect file would lift the score without saying anything about the workloads.
  if (result.workloads.length === 0 && result.findings.length === 0)
    return { skip: "No workloads inside, and no removed API versions. There is nothing else to check." };
  return report(
    file,
    result.findings.map(({ id, severity, line, title, detail, fix, resource, container }) => ({
      id,
      severity,
      line,
      title,
      detail,
      snippet: fix,
      where: container ? `${resource} · ${container}` : resource,
    })),
  );
}

/* ------------------------------------------------------------------ */
/* The report                                                          */
/* ------------------------------------------------------------------ */

export interface RepoReport {
  repo: RepoRef;
  /** The commit that was read. */
  commit: string;
  /** Checked files, lowest score first. */
  files: FileReport[];
  /** The average of the files' scores, rounded down so that 100 means nothing was found. Null when no file was checked. */
  score: number | null;
  areas: { id: AreaId; files: number; score: number }[];
  counts: Record<Severity, number>;
  skipped: Skipped[];
  /** Files GitHub did not return. The score leaves them out, so it may change on another run. */
  unread: string[];
  /** GitHub cut its file list short because the repository is very large. */
  truncated: boolean;
}

const average = (files: FileReport[]) => Math.floor(files.reduce((sum, f) => sum + f.score, 0) / files.length);

/** Adds paths under their reason, so each reason is listed once. */
function groupSkipped(list: Skipped[]): Skipped[] {
  const byReason = new Map<string, string[]>();
  for (const { reason, paths } of list) byReason.set(reason, [...(byReason.get(reason) ?? []), ...paths]);
  return [...byReason].map(([reason, paths]) => ({ reason, paths }));
}

export function buildReport(input: {
  repo: RepoRef;
  commit: string;
  picked: Picked;
  /** File text by path; null for a file that could not be read. */
  texts: ReadonlyMap<string, string | null>;
  truncated?: boolean;
}): RepoReport {
  const files: FileReport[] = [];
  const skipped = [...input.picked.skipped];
  const unread: string[] = [];
  for (const file of input.picked.files) {
    const text = input.texts.get(file.path) ?? null;
    if (text === null) {
      unread.push(file.path);
      continue;
    }
    const outcome = checkFile(file, text, input.picked.ignoreFor.has(file.path));
    if ("report" in outcome) files.push({ ...outcome.report, text });
    else if ("skip" in outcome) skipped.push({ reason: outcome.skip, paths: [file.path] });
  }
  files.sort((a, b) => a.score - b.score || (a.path < b.path ? -1 : 1));

  const all = files.flatMap((f) => f.findings);
  const count = (severity: Severity) => all.filter((f) => f.severity === severity).length;
  return {
    repo: input.repo,
    commit: input.commit,
    files,
    score: files.length > 0 ? average(files) : null,
    areas: AREAS.flatMap(({ id }) => {
      const own = files.filter((f) => f.area === id);
      return own.length > 0 ? [{ id, files: own.length, score: average(own) }] : [];
    }),
    counts: { high: count("high"), medium: count("medium"), low: count("low") },
    skipped: groupSkipped(skipped),
    unread,
    truncated: input.truncated ?? false,
  };
}

/* ------------------------------------------------------------------ */
/* Links, Markdown and the badge                                       */
/* ------------------------------------------------------------------ */

export const encodePath = (path: string) => path.split("/").map(encodeURIComponent).join("/");

export const repoName = (repo: RepoRef) => `${repo.owner}/${repo.name}`;
export const repoUrl = (repo: RepoRef) => `https://github.com/${repoName(repo)}`;

/** The file on GitHub at the commit that was read, so line numbers keep matching after later pushes. */
export const fileUrl = (repo: RepoRef, commit: string, path: string, line?: number) =>
  `${repoUrl(repo)}/blob/${commit}/${encodePath(path)}${line ? `#L${line}` : ""}`;

/** Each area's own checker, the hash key it reads a file from, and what it is called. */
const CHECKERS: Record<AreaId, { path: string; key: string }> = {
  docker: { path: "/tools/dockerfile-checker", key: "dockerfile" },
  workflows: { path: "/tools/github-actions-workflow-checker", key: "workflow" },
  kubernetes: { path: "/tools/kubernetes-manifest-checker", key: "manifest" },
};
/** The longest file the checkers take from a link. */
const MAX_LINKED_FILE = 20_000;

/** Opens the file in its checker, which gives back a corrected one. The text is in the hash, which is not sent anywhere. */
export function checkerHref(file: FileReport): string | null {
  if (file.text === undefined || file.text.length > MAX_LINKED_FILE) return null;
  const { path, key } = CHECKERS[file.area];
  return `${path}${encodeHash({ [key]: toBase64Url(file.text) })}`;
}

/** The link's hash params: a shared link holds only the repository's name and runs the checkup again. */
export function shareParams(repo: RepoRef): Record<string, string> {
  return repo.ref ? { repo: repoName(repo), ref: repo.ref } : { repo: repoName(repo) };
}

/** Reads the params written by shareParams, or null if they do not name a repository. */
export function fromShareParams(params: URLSearchParams): RepoRef | null {
  const text = params.get("repo") ?? "";
  if (!/^[^/\s]+\/[^/\s]+$/.test(text)) return null;
  const repo = parseRepo(text);
  if ("error" in repo) return null;
  const ref = params.get("ref");
  return ref !== null && isRef(ref) ? { ...repo, ref } : repo;
}

/**
 * Text from a repository, made safe to paste into a Markdown page: no formatting, links or HTML of
 * its own, and no @name that would notify someone when it is pasted into a GitHub issue.
 */
export function mdText(text: string): string {
  return text
    .replace(/\s+/g, " ")
    .replace(/[\\`*_[\]<>|~#]/g, "\\$&")
    .replace(/(^|[^A-Za-z0-9])@(?=[A-Za-z0-9])/g, "$1@\u200b");
}

export const SEVERITY_LABEL: Record<Severity, string> = { high: "Fix", medium: "Should fix", low: "Consider" };

/** Findings listed in the Markdown report; the page itself shows them all. */
const MAX_MD_FINDINGS = 150;

export function toMarkdown(r: RepoReport, link: string): string {
  const lines = [
    `# Repository checkup: ${mdText(repoName(r.repo))}`,
    "",
    r.score === null ? "No files to score." : `**${r.score} / 100** at commit [${r.commit.slice(0, 7)}](${repoUrl(r.repo)}/tree/${r.commit})`,
    "",
    ...r.areas.map((a) => `- ${areaLabel(a.id, a.files)}: ${a.score} / 100`),
    `- ${r.counts.high} fix, ${r.counts.medium} should fix, ${r.counts.low} consider`,
  ];
  let left = MAX_MD_FINDINGS;
  for (const file of r.files) {
    if (file.findings.length === 0 || left <= 0) continue;
    lines.push("", `## [${mdText(file.path)}](${fileUrl(r.repo, r.commit, file.path)}): ${file.score} / 100`, "");
    for (const f of file.findings.slice(0, left)) {
      const links = f.lines.map((line) => `[${line}](${fileUrl(r.repo, r.commit, file.path, line)})`);
      const at = links.length > 0 ? ` (${links.length === 1 ? "line" : "lines"} ${links.join(", ")})` : "";
      lines.push(`- **${SEVERITY_LABEL[f.severity]}:** ${mdText(f.title)}${f.where ? `, ${mdText(f.where)}` : ""}${at}`);
    }
    left -= file.findings.length;
  }
  if (left < 0) lines.push("", `${-left} more in the full report.`);
  const clean = r.files.filter((f) => f.findings.length === 0);
  if (clean.length > 0) lines.push("", "## Nothing to flag", "", ...clean.map((f) => `- ${mdText(f.path)}`));
  const notRead = r.unread.length + r.skipped.reduce((n, s) => n + s.paths.length, 0);
  if (notRead > 0) lines.push("", `${notRead} ${notRead === 1 ? "file was" : "files were"} left out; the full report says why.`);
  lines.push("", `Run it again: ${link}`);
  return `${lines.join("\n")}\n`;
}

/** "3 Dockerfiles", "1 workflow" */
export function areaLabel(id: AreaId, n: number): string {
  const area = AREAS.find((a) => a.id === id)!;
  return `${n} ${n === 1 ? area.one : area.many}`;
}

export const badgePath = (score: number) => `/badge/repository-checkup/${score}.svg`;

/** README badge that shows the score and links to a fresh checkup of the same repository. */
export function badgeMarkdown(origin: string, score: number, link: string): string {
  return `[![Repository checkup: ${score}/100](${origin}${badgePath(score)})](${link})`;
}

/** The badge image. Colours are the site's black, white and mauve; the score is in the text, not only the colour. */
export function badgeSvg(score: number): string {
  const label = "repository checkup";
  const value = `${score}/100`;
  const left = 122;
  const right = value.length * 7 + 12;
  const width = left + right;
  const text = (x: number, content: string, length: number) =>
    `<text x="${x}" y="14" textLength="${length}" lengthAdjust="spacingAndGlyphs">${content}</text>`;
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="20" role="img" aria-label="${label}: ${value}">` +
    `<title>${label}: ${value}</title>` +
    `<clipPath id="r"><rect width="${width}" height="20" rx="4"/></clipPath>` +
    `<g clip-path="url(#r)"><rect width="${left}" height="20" fill="#1b1b1b"/><rect x="${left}" width="${right}" height="20" fill="#663f4c"/></g>` +
    `<g fill="#fff" text-anchor="middle" font-family="Verdana,Geneva,DejaVu Sans,sans-serif" font-size="11">` +
    `${text(left / 2, label, left - 14)}${text(left + right / 2, value, right - 12)}</g></svg>`
  );
}
