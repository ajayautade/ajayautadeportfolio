"use client";

import Link from "next/link";
import { useMemo, useRef, useState } from "react";
import CodeBlock from "@/components/site/CodeBlock";
import CopyButton from "@/components/site/CopyButton";
import { POD_EXAMPLES } from "@/lib/pod-examples";
import { SEVERITY_LABEL, shareText, toMarkdown, toSummary, troubleshoot, type PodFinding, type PodReport, type Severity } from "@/lib/pod-troubleshoot";
import { fromBase64Url, toBase64Url } from "@/lib/share";
import { trackEvent } from "@/lib/track";
import { FieldLabel, inputClass, InputActions } from "./fields";
import ResultActions, { useSharedHash } from "./ResultActions";

const SHARE_KEYS = ["pod"];

const PILL: Record<Severity, string> = {
  high: "bg-text-primary text-bg",
  medium: "",
  low: "bg-transparent border border-border-strong",
};

const KIND_LABEL = { init: "init container", main: "container", ephemeral: "debug container" } as const;

/** `titled` is false for the finding whose title is already the headline above the list. */
function Finding({ finding: f, titled }: { finding: PodFinding; titled: boolean }) {
  return (
    <li className="border-b border-border py-5">
      <div className="flex flex-wrap items-center gap-2">
        <span className={`tech-pill ${PILL[f.severity]}`}>{SEVERITY_LABEL[f.severity]}</span>
        {f.line && <span className="font-mono text-xs text-text-tertiary">line {f.line}</span>}
        {f.container && <span className="min-w-0 break-all font-mono text-xs text-text-tertiary">{f.container}</span>}
      </div>
      {titled && <h4 className="mt-2 break-words type-card-title text-text-primary">{f.title}</h4>}
      {f.evidence && <p className="mt-2 border-l-2 border-border-strong pl-3 font-mono text-[13px] leading-[1.6] text-text-tertiary [overflow-wrap:anywhere]">{f.evidence}</p>}
      <p className="mt-2 text-sm text-text-secondary [overflow-wrap:anywhere]">{f.detail}</p>
      {f.nodes && f.nodes.length > 0 && (
        <ul className="mt-3 space-y-2 text-sm text-text-secondary">
          {f.nodes.map((n) => (
            <li key={n.reason} className="[overflow-wrap:anywhere]">
              <span className="font-mono text-[13px] text-text-primary">
                {n.nodes === undefined ? "" : `${n.nodes} × `}
                {n.reason}
              </span>
              <span className="block">{n.meaning}</span>
            </li>
          ))}
        </ul>
      )}
      <p className="mt-3 text-sm text-text-primary [overflow-wrap:anywhere]">
        <span className="font-semibold">What to do:</span> {f.fix}
      </p>
      {f.yaml && <CodeBlock lang="yaml" code={f.yaml} />}
      {f.commands && <CodeBlock lang="bash" title="Run next" code={f.commands} />}
      {f.guide && (
        <p className="mt-3 text-sm">
          <Link href={`/blog/${f.guide}`} className="underline decoration-primary decoration-2 underline-offset-4">
            Read the full guide
          </Link>
        </p>
      )}
    </li>
  );
}

function Report({ report: r, first, only }: { report: PodReport; first: boolean; only: boolean }) {
  return (
    <div className={first ? "mt-6" : "mt-12"}>
      {(r.name || r.status) && (
        <h3 className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          {r.name && <span className="break-all font-mono text-sm text-text-primary">{r.kind === "Pod" ? r.name : `${r.kind}/${r.name}`}</span>}
          {r.status && <span className="font-mono text-sm text-text-tertiary">{r.status}</span>}
        </h3>
      )}
      {r.containers.length > 0 && (
        <ul className="mt-2 space-y-1 text-sm text-text-tertiary">
          {r.containers.map((c) => (
            <li key={`${c.kind}-${c.name}`} className="[overflow-wrap:anywhere]">
              {KIND_LABEL[c.kind]} <span className="font-mono text-text-secondary">{c.name}</span>: {c.state}
              {c.restarts > 0 ? `, ${c.restarts} ${c.restarts === 1 ? "restart" : "restarts"}` : ""}
            </li>
          ))}
        </ul>
      )}
      {r.findings.length > 0 ? (
        <ol className="mt-4 border-t border-text-primary">
          {r.findings.map((f, i) => (
            <Finding key={`${f.id}-${f.container ?? ""}-${i}`} finding={f} titled={!(only && i === 0)} />
          ))}
        </ol>
      ) : (
        <p className="mt-4 border-t border-text-primary pt-4 text-sm text-text-secondary">
          Nothing in this output points to a problem. If the app still misbehaves, look at its log and at the Service in front of it.
        </p>
      )}
      {r.notes.map((note) => (
        <p key={note} className="mt-3 text-sm text-text-tertiary">
          {note}
        </p>
      ))}
    </div>
  );
}

/** The headline: the cause for one pod, a count for several. */
function headline(reports: PodReport[]): string {
  const failing = reports.filter((r) => r.findings.length > 0);
  if (failing.length === 0) return "Nothing wrong found.";
  if (reports.length === 1) return failing[0].findings[0].title;
  return `${failing.length} of ${reports.length} need a look`;
}

export default function PodTroubleshooter() {
  const [input, setInput] = useState(POD_EXAMPLES[0].text);
  const used = useRef(false);
  const result = useMemo(() => troubleshoot(input), [input]);

  function change(value: string) {
    setInput(value);
    if (!used.current) {
      used.current = true;
      trackEvent("tool_used", { tool: "pod-troubleshooter" });
    }
  }

  useSharedHash(SHARE_KEYS, (params) => {
    const encoded = params.get("pod");
    const text = encoded === null ? null : fromBase64Url(encoded);
    if (text !== null && text.trim() !== "" && text.length <= 20_000) setInput(text);
  });

  const failed = "error" in result;

  return (
    <div className="grid gap-x-14 gap-y-12 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
      <div className="min-w-0">
        <FieldLabel htmlFor="pod-input">Output of kubectl describe pod</FieldLabel>
        <textarea
          id="pod-input"
          value={input}
          onChange={(event) => change(event.target.value)}
          spellCheck={false}
          autoComplete="off"
          rows={24}
          aria-invalid={failed}
          aria-describedby={failed ? "pod-error pod-hint" : "pod-hint"}
          wrap="off"
          className={`${inputClass} resize-y sm:text-[13px] leading-[1.6]`}
        />
        <InputActions
          examples={POD_EXAMPLES.map((example) => ({ label: example.label, onPick: () => change(example.text) }))}
          onPick={change}
          onClear={() => change("")}
          accept=".txt,.log,.yaml,.yml,.json"
          canClear={input.length > 0}
        />
        <p id="pod-hint" className="mt-4 text-sm text-text-tertiary">
          Also reads <code className="font-mono text-[13px]">kubectl get pod -o yaml</code>, the tables of{" "}
          <code className="font-mono text-[13px]">kubectl get pods</code> and <code className="font-mono text-[13px]">kubectl get events</code>, or a single
          error message.
        </p>
      </div>

      <section aria-labelledby="pod-result" aria-live="polite" className="min-w-0 self-start">
        <h2 id="pod-result" className="type-eyebrow text-text-tertiary">
          Result
        </h2>
        {failed ? (
          <p id="pod-error" role="alert" className="mt-4 text-primary">
            {result.error}
          </p>
        ) : (
          <>
            <p className="mt-3 break-words type-display-md text-text-primary">{headline(result.reports)}</p>
            {result.reports.map((report, i) => (
              <Report key={`${report.kind}-${report.namespace}-${report.name}-${i}`} report={report} first={i === 0} only={result.reports.length === 1} />
            ))}
            {result.reports.some((r) => r.findings.length > 0) && (
              <p className="mt-4">
                <CopyButton text={toMarkdown(result.reports)} label="Copy as Markdown" />
              </p>
            )}
            <ResultActions
              tool="pod-troubleshooter"
              title="Kubernetes pod check"
              params={() => ({ pod: toBase64Url(shareText(result.input)) })}
              topic="Docker & Kubernetes"
              summary={toSummary(result.reports)}
            />
            <p className="mt-4 text-sm text-text-tertiary">
              The share link carries pod, image and node names and the error messages. Environment variables, commands, labels and annotations are left out, and
              passwords and tokens in messages are masked.
            </p>
          </>
        )}
      </section>
    </div>
  );
}
