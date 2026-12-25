"use client";

import { useEffect, useRef, useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { Check, Copy } from "lucide-react";
import CopyButton from "@/components/site/CopyButton";
import { checkRepository, CheckupError } from "@/lib/github-repo";
import {
  areaLabel,
  AREAS,
  badgeMarkdown,
  badgePath,
  checkerHref,
  fileUrl,
  fromShareParams,
  parseRepo,
  repoName,
  repoUrl,
  SEVERITY_LABEL,
  shareParams,
  toMarkdown,
  type FileReport,
  type RepoRef,
  type RepoReport,
  type Severity,
} from "@/lib/repo-checkup";
import { buildShareUrl } from "@/lib/share";
import { site } from "@/lib/site";
import { trackEvent } from "@/lib/track";
import { FieldLabel, inputClass } from "./fields";
import ResultActions, { useSharedHash } from "./ResultActions";

const EXAMPLES = ["docker/awesome-compose", "argoproj/argocd-example-apps", "GoogleCloudPlatform/microservices-demo"];

const SHARE_KEYS = ["repo"];
const TOOL_PATH = "/tools/github-repository-checkup";

const PILL: Record<Severity, string> = {
  high: "bg-text-primary text-bg",
  medium: "",
  low: "bg-transparent border border-border-strong",
};

type State =
  | { status: "idle" }
  | { status: "loading"; repo: RepoRef; read: number; total: number | null }
  | { status: "error"; message: string }
  | { status: "done"; report: RepoReport };

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export default function RepoCheckup() {
  const [input, setInput] = useState("");
  const [state, setState] = useState<State>({ status: "idle" });
  const running = useRef<AbortController | null>(null);
  const used = useRef(false);

  useEffect(() => () => running.current?.abort(), []);

  async function run(repo: RepoRef) {
    running.current?.abort();
    const controller = new AbortController();
    running.current = controller;
    if (!used.current) {
      used.current = true;
      trackEvent("tool_used", { tool: "repo-checkup" });
    }
    setState({ status: "loading", repo, read: 0, total: null });
    try {
      const report = await checkRepository(repo, {
        signal: controller.signal,
        onProgress: (read, total) => {
          if (!controller.signal.aborted) setState({ status: "loading", repo, read, total });
        },
      });
      if (!controller.signal.aborted) setState({ status: "done", report });
    } catch (error) {
      if (controller.signal.aborted) return;
      setState({
        status: "error",
        message: error instanceof CheckupError ? error.message : "Something went wrong while checking this repository. Try again.",
      });
    }
  }

  function start(text: string) {
    const repo = parseRepo(text);
    if ("error" in repo) {
      running.current?.abort();
      setState({ status: "error", message: repo.error });
      return;
    }
    void run(repo);
  }

  useSharedHash(SHARE_KEYS, (params) => {
    const repo = fromShareParams(params);
    if (!repo) return;
    setInput(repo.ref ? `${repoUrl(repo)}/tree/${encodeURIComponent(repo.ref)}` : repoUrl(repo));
    void run(repo);
  });

  return (
    <div>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          start(input);
        }}
      >
        <FieldLabel htmlFor="repo-input">Public GitHub repository</FieldLabel>
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
          <input
            id="repo-input"
            type="text"
            inputMode="url"
            value={input}
            onChange={(event) => setInput(event.target.value)}
            placeholder="https://github.com/owner/name"
            spellCheck={false}
            autoComplete="off"
            autoCapitalize="none"
            aria-invalid={state.status === "error"}
            aria-describedby={state.status === "error" ? "repo-error" : undefined}
            className={inputClass}
          />
          <button type="submit" className="btn-primary shrink-0 sm:min-h-[3.125rem]!">
            Check repository
          </button>
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-1.5">
          <span className="mr-1 text-sm text-text-tertiary">Try:</span>
          {EXAMPLES.map((example) => (
            <button
              key={example}
              type="button"
              onClick={() => {
                setInput(`https://github.com/${example}`);
                start(example);
              }}
              className="tech-pill min-h-8 normal-case! tracking-normal! transition-colors hover:text-text-primary"
            >
              {example.split("/")[1]}
            </button>
          ))}
        </div>
      </form>

      <div role="status">
        {state.status === "loading" && (
          <p className="mt-10 text-text-secondary">
            {state.total === null
              ? `Asking GitHub for the files in ${repoName(state.repo)}…`
              : `Read ${state.read} of ${plural(state.total, "file", "files")}…`}
          </p>
        )}
        {state.status === "done" && (
          <span className="sr-only">
            Checkup finished. {state.report.score === null ? "Nothing to score." : `Score ${state.report.score} out of 100.`}
          </span>
        )}
      </div>
      {state.status === "error" && (
        <p id="repo-error" role="alert" className="mt-8 max-w-2xl break-words text-primary">
          {state.message}
        </p>
      )}
      {state.status === "done" && <Report key={`${repoName(state.report.repo)}@${state.report.commit}`} report={state.report} />}
    </div>
  );
}

function Report({ report }: { report: RepoReport }) {
  const { repo, commit, score, counts, files, areas, skipped, unread } = report;
  const link = buildShareUrl(site.url, TOOL_PATH, shareParams(repo));
  const flagged = files.filter((f) => f.findings.length > 0);
  const clean = files.filter((f) => f.findings.length === 0);
  const complete = unread.length === 0 && !report.truncated;
  const weakest = [...areas].sort((a, b) => a.score - b.score)[0]?.id;

  const summary =
    score === null
      ? `Repository checkup of ${repoName(repo)}: no Dockerfiles, workflows or Kubernetes manifests to check.`
      : [
          `Repository checkup of ${repoName(repo)}: ${score} / 100 (${counts.high} fix, ${counts.medium} should fix, ${counts.low} consider).`,
          ...areas.map((a) => `- ${areaLabel(a.id, a.files)}: ${a.score} / 100`),
          ...flagged.slice(0, 8).map((f) => `- ${f.path}: ${f.score} / 100`),
        ].join("\n");

  return (
    <section aria-labelledby="repo-result" className="mt-12 min-w-0">
      <h2 id="repo-result" className="type-eyebrow text-text-tertiary">
        Report
      </h2>
      <p className="mt-3 break-words text-text-secondary">
        <a href={repoUrl(repo)} target="_blank" rel="noopener noreferrer" className="font-mono text-text-primary underline underline-offset-4">
          {repoName(repo)}
        </a>{" "}
        {repo.ref && <>on {repo.ref}, </>}at commit <span className="font-mono">{commit.slice(0, 7)}</span>
      </p>

      {score === null ? (
        <>
          <p className="mt-4 type-display-md text-text-primary">Nothing to score here.</p>
          <p className="mt-3 max-w-2xl text-text-secondary">
            {skipped.length > 0 || unread.length > 0
              ? "The files that were found could not be judged. The reasons are below."
              : "No Dockerfiles, GitHub Actions workflows or Kubernetes manifests were found in this repository."}
          </p>
        </>
      ) : (
        <>
          <p className="mt-4 type-display-lg text-text-primary">
            <span className="font-mono">{score}</span>
            <span className="text-text-tertiary"> / 100</span>
          </p>
          <p className="mt-2 font-mono text-sm text-text-tertiary">
            {counts.high} fix · {counts.medium} should fix · {counts.low} consider · {plural(files.length, "file", "files")} checked
          </p>
          <ul className="mt-6 border-t border-text-primary">
            {areas.map((area) => (
              <li key={area.id} className="flex items-center gap-4 border-b border-border py-3">
                <span className="min-w-0 flex-1 font-medium text-text-primary">
                  {AREAS.find((a) => a.id === area.id)?.title}
                  <span className="ml-2 font-mono text-sm font-normal text-text-tertiary">{plural(area.files, "file", "files")}</span>
                </span>
                <span className="h-1 w-16 shrink-0 bg-surface-elevated sm:w-32" aria-hidden="true">
                  <span className="block h-full bg-text-primary" style={{ width: `${area.score}%` }} />
                </span>
                <span className="w-8 shrink-0 text-right font-mono text-sm text-text-secondary">
                  {area.score}
                  <span className="sr-only"> out of 100</span>
                </span>
              </li>
            ))}
          </ul>
        </>
      )}

      {unread.length > 0 && (
        <p className="mt-5 max-w-2xl text-sm text-primary">
          GitHub did not return {plural(unread.length, "file", "files")}, so this report is incomplete. Run it again in a few
          minutes for the full result.
        </p>
      )}
      {report.truncated && (
        <p className="mt-5 max-w-2xl text-sm text-primary">
          This repository is so large that GitHub cut its file list short. Some files may be missing from this report.
        </p>
      )}

      {flagged.length > 0 && (
        <>
          <h3 className="mt-12 type-display-md text-text-primary">What to fix, lowest score first</h3>
          <div className="mt-5 border-t border-text-primary">
            {flagged.map((file, i) => (
              <FileFindings key={file.path} file={file} report={report} open={i === 0} />
            ))}
          </div>
        </>
      )}

      {clean.length > 0 && (
        <FileList title={`Nothing to flag in ${plural(clean.length, "file", "files")}`} report={report} groups={[{ paths: clean.map((f) => f.path) }]} />
      )}
      {(skipped.length > 0 || unread.length > 0) && (
        <FileList
          title={`Not scored: ${plural(skipped.reduce((n, s) => n + s.paths.length, unread.length), "file", "files")}`}
          report={report}
          groups={[...(unread.length > 0 ? [{ reason: "GitHub did not return these.", paths: unread }] : []), ...skipped]}
        />
      )}

      <div className="mt-10">
        {score !== null && (
          <div className="grid gap-8 border-t border-border pt-6 sm:grid-cols-2">
            <div>
              <h3 className="type-card-title text-text-primary">Take the report with you</h3>
              <p className="mt-1 mb-4 text-sm text-text-secondary">Today&apos;s result as Markdown, for an issue, a pull request or your notes.</p>
              <CopyReport text={() => toMarkdown(report, link)} />
            </div>
            {complete && (
              <div className="min-w-0">
                <h3 className="type-card-title text-text-primary">Badge for your README</h3>
                <p className="mt-1 text-sm text-text-secondary">It keeps today&apos;s score. A click runs a fresh checkup.</p>
                <div className="mt-4 flex flex-wrap items-center gap-3">
                  <Image src={badgePath(score)} alt={`Repository checkup: ${score}/100`} width={176} height={20} unoptimized className="h-5 w-auto" />
                  <CopyButton text={badgeMarkdown(site.url, score, link)} label="Copy badge" />
                </div>
              </div>
            )}
          </div>
        )}
        <ResultActions
          tool="repo-checkup"
          title={`Repository checkup: ${repoName(repo)}`}
          params={() => shareParams(repo)}
          topic={weakest === "workflows" ? "CI/CD automation" : "Docker & Kubernetes"}
          summary={summary}
        />
      </div>
    </section>
  );
}

function FileFindings({ file, report, open }: { file: FileReport; report: RepoReport; open: boolean }) {
  const { repo, commit } = report;
  const checker = checkerHref(file);
  return (
    <details open={open} className="group border-b border-border">
      <summary className="flex min-h-11 cursor-pointer items-baseline gap-4 py-4 marker:text-text-tertiary [&::-webkit-details-marker]:hidden">
        <span className="w-8 shrink-0 text-right font-mono text-text-primary">
          {file.score}
          <span className="sr-only"> out of 100</span>
        </span>
        <span className="min-w-0 flex-1 [overflow-wrap:anywhere] font-mono text-sm text-text-primary">{file.path}</span>
        <span className="shrink-0 text-sm text-text-tertiary">
          <span className="hidden sm:inline">{plural(file.findings.length, "finding", "findings")}</span>
          <span aria-hidden="true" className="ml-3 inline-block transition-transform group-open:rotate-90">
            ›
          </span>
        </span>
      </summary>
      {checker && (
        <p className="border-t border-border py-4 sm:pl-12">
          <a href={checker} target="_blank" rel="noopener noreferrer" className="btn-outline">
            Open it in the checker for a corrected file
            <span className="sr-only"> (opens in a new tab)</span>
          </a>
        </p>
      )}
      <ol className="border-t border-border pb-2 sm:pl-12">
        {file.findings.map((f, i) => (
          <li key={`${f.id}-${i}`} className="border-b border-border py-4 last:border-b-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className={`tech-pill ${PILL[f.severity]}`}>{SEVERITY_LABEL[f.severity]}</span>
              {f.lines.length > 0 && (
                <span className="font-mono text-xs text-text-tertiary">
                  {f.lines.length === 1 ? "line" : "lines"}{" "}
                  {f.lines.map((line, n) => (
                    <span key={line}>
                      {n > 0 && ", "}
                      <a
                        href={fileUrl(repo, commit, file.path, line)}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="hit underline underline-offset-2 hover:text-text-primary"
                      >
                        {line}
                      </a>
                    </span>
                  ))}
                </span>
              )}
              {f.where && <span className="min-w-0 break-words font-mono text-xs text-text-tertiary">{f.where}</span>}
            </div>
            <p className="mt-2 break-words type-card-title text-text-primary">{f.title}</p>
            <p className="mt-1 max-w-3xl break-words text-sm text-text-secondary">{f.detail}</p>
            {f.fix && (
              <p className="mt-2 max-w-3xl break-words text-sm text-text-primary">
                <span className="font-medium">Fix:</span> {f.fix}
              </p>
            )}
            {f.snippet && (
              <pre tabIndex={0} className="panel mt-3 overflow-x-auto px-3 py-2 font-mono text-[13px] leading-[1.6] text-text-primary">
                <code>{f.snippet}</code>
              </pre>
            )}
            {f.links && f.links.length > 0 && (
              <p className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-sm">
                {f.links.map((l) => (
                  <Link key={l.href} href={l.href} className="tap text-primary underline underline-offset-2">
                    {l.label}
                  </Link>
                ))}
              </p>
            )}
          </li>
        ))}
      </ol>
    </details>
  );
}

function FileList({ title, groups, report }: { title: string; groups: { reason?: string; paths: string[] }[]; report: RepoReport }) {
  return (
    <details className="group border-b border-border">
      <summary className="flex min-h-11 cursor-pointer items-center justify-between gap-4 py-4 type-card-title text-text-primary [&::-webkit-details-marker]:hidden">
        {title}
        <span aria-hidden="true" className="inline-block text-text-tertiary transition-transform group-open:rotate-90">
          ›
        </span>
      </summary>
      <div className="space-y-5 pb-5">
        {groups.map((group) => (
          <div key={group.reason ?? "all"}>
            {group.reason && <p className="text-sm text-text-secondary">{group.reason}</p>}
            <ul className="mt-1 space-y-1">
              {group.paths.map((path) => (
                <li key={path} className="[overflow-wrap:anywhere] font-mono text-xs text-text-tertiary">
                  <a
                    href={fileUrl(report.repo, report.commit, path)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="hover:text-text-primary hover:underline"
                  >
                    {path}
                  </a>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
    </details>
  );
}

function CopyReport({ text }: { text: () => string }) {
  const [status, setStatus] = useState<"idle" | "copied" | "failed">("idle");

  async function copy() {
    try {
      await navigator.clipboard.writeText(text());
      setStatus("copied");
    } catch {
      setStatus("failed");
    }
    setTimeout(() => setStatus("idle"), 2500);
  }

  return (
    <button type="button" onClick={copy} className="btn-outline" aria-live="polite">
      {status === "copied" ? <Check className="h-4 w-4" aria-hidden="true" /> : <Copy className="h-4 w-4" aria-hidden="true" />}
      {{ idle: "Copy as Markdown", copied: "Report copied", failed: "Could not copy the report" }[status]}
    </button>
  );
}
