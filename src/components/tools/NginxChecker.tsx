"use client";

import { useCallback, useMemo, useRef, useState } from "react";
import { checkNginx, type Severity } from "@/lib/nginx";
import { NGINX_FIXES, nginxFindingIds } from "@/lib/nginx-fix";
import { NGINX_EXAMPLES } from "@/lib/nginx-examples";
import { suggestPaths, traceRequest } from "@/lib/nginx-route";
import { applyFixes, planFixes } from "@/lib/fixes";
import { cleanText, fromBase64Url, toBase64Url } from "@/lib/share";
import { trackEvent } from "@/lib/track";
import CopyButton from "@/components/site/CopyButton";
import CorrectedFile, { CorrectedFileLink } from "./CorrectedFile";
import { Examples, FieldLabel, inputClass } from "./fields";
import InputProblem from "./InputProblem";
import PasteBox, { LineLink, replaceInBox, thingsToLookAt, useHandOff } from "./PasteBox";
import ResultActions, { useSharedHash } from "./ResultActions";

const SHARE_KEYS = ["nginx"];
const INPUT = "nginx-input";

const SEVERITY: Record<Severity, { label: string; className: string }> = {
  high: { label: "Fix", className: "bg-text-primary text-bg" },
  medium: { label: "Should fix", className: "" },
  low: { label: "Consider", className: "bg-transparent border border-border-strong" },
};

const countFindings = (text: string) => nginxFindingIds(text)?.length ?? 0;

export default function NginxChecker() {
  const [input, setInput] = useState(NGINX_EXAMPLES[0].text);
  const [url, setUrl] = useState("/api/users");
  const used = useRef(false);
  const result = useMemo(() => checkNginx(input), [input]);
  const options = useMemo(() => planFixes(input, NGINX_FIXES, nginxFindingIds), [input]);
  const correct = useCallback((chosen: ReadonlySet<string>) => applyFixes(input, NGINX_FIXES, nginxFindingIds, chosen), [input]);

  function markUsed() {
    if (used.current) return;
    used.current = true;
    trackEvent("tool_used", { tool: "nginx" });
  }

  function change(value: string) {
    setInput(value);
    markUsed();
  }

  useHandOff("nginx-config-checker", INPUT, change);

  useSharedHash(SHARE_KEYS, (params) => {
    const encoded = params.get("nginx");
    const text = encoded === null ? null : fromBase64Url(encoded);
    if (text !== null && text.trim() !== "" && text.length <= 20_000) setInput(text);
    const shared = cleanText(params.get("url"));
    if (shared) setUrl(shared);
  });

  const failed = "error" in result;
  const count = (severity: Severity) => (failed ? 0 : result.findings.filter((f) => f.severity === severity).length);
  const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

  const summary = failed
    ? ""
    : [
        `nginx check: ${result.findings.length === 0 ? "nothing to flag" : `${result.findings.length} to look at (${count("high")} fix, ${count("medium")} should fix, ${count("low")} consider)`}; ${plural(result.servers, "server")}, ${plural(result.locations, "location")}.`,
        ...result.findings.map((f) => `- ${SEVERITY[f.severity].label}: ${f.title}${f.line ? ` (line ${f.line})` : ""}`),
      ].join("\n");

  return (
    <>
      <div className="grid gap-x-14 gap-y-12 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <div className="min-w-0">
          <PasteBox
            id={INPUT}
            tool="nginx-config-checker"
            label="nginx configuration"
            placeholder="Paste nginx.conf, a server block, or the output of nginx -T"
            value={input}
            onChange={change}
            examples={NGINX_EXAMPLES}
            accept=".conf,.txt,.nginx,.vhost"
            rows={26}
            error={failed ? result.error : undefined}
            resultId="nginx-result"
            resultText={failed ? undefined : thingsToLookAt(result.findings.length)}
          />
        </div>

        <section aria-labelledby="nginx-result" aria-live="polite" className="min-w-0 self-start">
          <h2 id="nginx-result" className="type-eyebrow text-text-tertiary">
            Result
          </h2>
          {failed ? (
            <div className="max-lg:hidden">
              <InputProblem id={`${INPUT}-error`} tool="nginx-config-checker" text={input} error={result.error} />
              {result.line && (
                <p className="mt-3">
                  <LineLink inputId={INPUT} line={result.line}>
                    Show line {result.line}
                  </LineLink>
                </p>
              )}
            </div>
          ) : (
            <>
              <p className="mt-3 type-display-md text-text-primary">
                {result.findings.length === 0 ? "Nothing to flag." : thingsToLookAt(result.findings.length)}
              </p>
              <p className="mt-2 font-mono text-sm text-text-tertiary">
                {count("high")} fix · {count("medium")} should fix · {count("low")} consider · {plural(result.servers, "server")} · {plural(result.locations, "location")}
              </p>
              <CorrectedFileLink options={options} />
              <p className="mt-3">
                <a href="#request-title" className="btn-outline">
                  Test where a request goes
                </a>
              </p>

              {result.findings.length > 0 && (
                <ol className="mt-6 border-t border-text-primary">
                  {result.findings.map((f, i) => (
                    <li key={`${f.id}-${f.line ?? ""}-${i}`} className="border-b border-border py-4">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className={`tech-pill ${SEVERITY[f.severity].className}`}>{SEVERITY[f.severity].label}</span>
                        {f.line && <LineLink inputId={INPUT} line={f.line} />}
                      </div>
                      <p className="mt-2 type-card-title text-text-primary [overflow-wrap:anywhere]">{f.title}</p>
                      <p className="mt-1 text-sm text-text-secondary [overflow-wrap:anywhere]">{f.detail}</p>
                    </li>
                  ))}
                </ol>
              )}

              {result.passed.length > 0 && (
                <>
                  <h3 className="mt-8 type-eyebrow text-text-tertiary">Looks right</h3>
                  <ul className="mt-3 space-y-1.5 text-sm text-text-secondary">
                    {result.passed.map((p) => (
                      <li key={p} className="flex gap-2">
                        <span aria-hidden="true" className="text-text-primary">
                          ✓
                        </span>
                        {p}
                      </li>
                    ))}
                  </ul>
                </>
              )}

              {result.findings.length > 0 && (
                <p className="mt-6">
                  <CopyButton text={summary} label="Copy the findings" />
                </p>
              )}

              <ResultActions
                tool="nginx"
                title="nginx configuration check"
                params={() => ({ nginx: toBase64Url(input), url })}
                topic="Something else"
                summary={summary}
                shareWarning={result.findings.some((f) => f.id === "secret") ? "The link holds the whole file, with the credential in it." : undefined}
              />
            </>
          )}
        </section>
      </div>

      {!failed && (
        <RequestTester
          text={input}
          url={url}
          onUrl={(value) => {
            setUrl(value);
            markUsed();
          }}
        />
      )}

      {options.length > 0 && (
        <CorrectedFile
          tool="nginx"
          input={input}
          options={options}
          correct={correct}
          countFindings={countFindings}
          lang="nginx"
          fileName="nginx.conf"
          onUse={(text) => replaceInBox(INPUT, text)}
        />
      )}
    </>
  );
}

/** One request followed through the file: which server, which location, and where it ends up. */
function RequestTester({ text, url, onUrl }: { text: string; url: string; onUrl: (value: string) => void }) {
  const route = useMemo(() => traceRequest(text, url), [text, url]);
  const paths = useMemo(() => suggestPaths(text), [text]);

  return (
    <section aria-labelledby="request-title" className="mt-16 border-t border-text-primary pt-8 sm:mt-20">
      <h2 id="request-title" className="scroll-mt-24 type-display-md text-text-primary">
        Where does a request go?
      </h2>
      <p className="mt-2 max-w-2xl text-text-secondary">Type a path or a full address to see which block answers it, why that one, and the exact address or file it leads to.</p>

      <div className="mt-8 grid grid-cols-[minmax(0,1fr)] gap-x-14 gap-y-8 lg:grid-cols-[minmax(0,0.8fr)_minmax(0,1.2fr)]">
        <div className="min-w-0">
          <FieldLabel htmlFor="nginx-url">Request</FieldLabel>
          <input
            id="nginx-url"
            type="text"
            inputMode="url"
            value={url}
            onChange={(event) => onUrl(event.target.value)}
            maxLength={500}
            spellCheck={false}
            autoCapitalize="none"
            autoComplete="off"
            autoCorrect="off"
            className={inputClass}
          />
          {paths.length > 0 && <Examples items={paths} onPick={onUrl} />}
        </div>

        <div aria-live="polite" className="min-w-0">
          {"error" in route ? (
            <p className="text-text-secondary">{route.error}</p>
          ) : (
            <>
              <p className="break-all font-mono text-sm text-text-tertiary">{route.request}</p>
              <p className="mt-2 type-card-title text-text-primary [overflow-wrap:anywhere]">
                {route.outcome.text} {route.outcome.line && <LineLink inputId={INPUT} line={route.outcome.line} />}
              </p>
              {route.steps.length > 0 && (
                <ol className="mt-5 border-t border-border">
                  {route.steps.map((step, i) => (
                    <li key={i} className="border-b border-border py-3">
                      <p className="font-mono text-sm text-text-primary [overflow-wrap:anywhere]">
                        {step.title} {step.line && <LineLink inputId={INPUT} line={step.line} />}
                      </p>
                      {step.detail && <p className="mt-1 text-sm text-text-secondary [overflow-wrap:anywhere]">{step.detail}</p>}
                    </li>
                  ))}
                </ol>
              )}
              {route.notes.map((note) => (
                <p key={note} className="mt-3 text-sm text-text-secondary [overflow-wrap:anywhere]">
                  {note}
                </p>
              ))}
            </>
          )}
        </div>
      </div>
    </section>
  );
}
