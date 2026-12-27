"use client";

import { useCallback, useMemo, useRef, useState } from "react";
import { checkDockerfile, type Severity } from "@/lib/dockerfile";
import { applyFixes, planFixes } from "@/lib/fixes";
import { DOCKERFILE_FIXES, dockerfileFindingIds } from "@/lib/dockerfile-fix";
import { fromBase64Url, toBase64Url } from "@/lib/share";
import { trackEvent } from "@/lib/track";
import CopyButton from "@/components/site/CopyButton";
import CorrectedFile, { CorrectedFileLink } from "./CorrectedFile";
import InputProblem from "./InputProblem";
import PasteBox, { LineLink, replaceInBox, thingsToLookAt, useHandOff } from "./PasteBox";
import ResultActions, { useSharedHash } from "./ResultActions";

const EXAMPLES: { label: string; text: string }[] = [
  {
    label: "Needs work",
    text: `FROM python:latest
RUN apt-get update
RUN apt-get install -y gcc
COPY . .
RUN pip install -r requirements.txt
ENV API_KEY=changeme
EXPOSE 8000
CMD python app.py`,
  },
  {
    label: "Multi-stage Python",
    text: `FROM python:3.12-slim AS build
WORKDIR /app
RUN python -m venv /opt/venv
ENV PATH="/opt/venv/bin:$PATH"
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

FROM python:3.12-slim
RUN useradd --create-home app
WORKDIR /app
COPY --from=build /opt/venv /opt/venv
ENV PATH="/opt/venv/bin:$PATH"
COPY --chown=app:app . .
USER app
EXPOSE 8000
CMD ["uvicorn", "main:app", "--host", "0.0.0.0", "--port", "8000"]`,
  },
  {
    label: "Node",
    text: `FROM node:20
WORKDIR /usr/src/app
COPY . .
RUN npm install
RUN chown -R node:node /usr/src/app
EXPOSE 3000
CMD npm start`,
  },
];

const SHARE_KEYS = ["dockerfile"];

const SEVERITY: Record<Severity, { label: string; className: string }> = {
  high: { label: "Fix", className: "bg-text-primary text-bg" },
  medium: { label: "Should fix", className: "" },
  low: { label: "Consider", className: "bg-transparent border border-border-strong" },
};

const countFindings = (text: string) => dockerfileFindingIds(text)?.length ?? 0;

export default function DockerfileChecker() {
  const [input, setInput] = useState(EXAMPLES[0].text);
  const used = useRef(false);
  const result = useMemo(() => checkDockerfile(input), [input]);
  const options = useMemo(() => planFixes(input, DOCKERFILE_FIXES, dockerfileFindingIds), [input]);
  const correct = useCallback((chosen: ReadonlySet<string>) => applyFixes(input, DOCKERFILE_FIXES, dockerfileFindingIds, chosen), [input]);

  function change(value: string) {
    setInput(value);
    if (!used.current) {
      used.current = true;
      trackEvent("tool_used", { tool: "dockerfile" });
    }
  }

  useHandOff("dockerfile-checker", "dockerfile-input", change);

  useSharedHash(SHARE_KEYS, (params) => {
    const encoded = params.get("dockerfile");
    const text = encoded === null ? null : fromBase64Url(encoded);
    if (text !== null && text.trim() !== "" && text.length <= 20_000) setInput(text);
  });

  const counts = "error" in result ? null : {
    high: result.findings.filter((f) => f.severity === "high").length,
    medium: result.findings.filter((f) => f.severity === "medium").length,
    low: result.findings.filter((f) => f.severity === "low").length,
  };

  const summary =
    "error" in result || !counts
      ? ""
      : [
          `Dockerfile check: ${result.findings.length === 0 ? "nothing to flag" : `${result.findings.length} to look at (${counts.high} fix, ${counts.medium} should fix, ${counts.low} consider)`}; ${result.instructions.length} instructions, ${result.stages} ${result.stages === 1 ? "stage" : "stages"}.`,
          ...result.findings.map((f) => `- ${SEVERITY[f.severity].label}: ${f.title}${f.line ? ` (line ${f.line})` : ""}`),
        ].join("\n");

  return (
    <>
      <div className="grid gap-x-14 gap-y-12 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <div className="min-w-0">
          <PasteBox
            id="dockerfile-input"
            tool="dockerfile-checker"
            label="Dockerfile"
            placeholder="Paste your Dockerfile here"
            value={input}
            onChange={change}
            examples={EXAMPLES}
            accept="Dockerfile,.dockerfile,.txt"
            rows={20}
            error={"error" in result ? result.error : undefined}
            resultId="dockerfile-result"
            resultText={counts && !("error" in result) ? thingsToLookAt(result.findings.length) : undefined}
          />
        </div>

        <section aria-labelledby="dockerfile-result" aria-live="polite" className="min-w-0 self-start">
          <h2 id="dockerfile-result" className="type-eyebrow text-text-tertiary">
            Result
          </h2>
          {"error" in result || !counts ? (
            <InputProblem id="dockerfile-input-error" tool="dockerfile-checker" text={input} error={"error" in result ? result.error : ""} className="max-lg:hidden" />
          ) : (
            <>
              <p className="mt-3 type-display-md text-text-primary">
                {result.findings.length === 0
                  ? "Nothing to flag."
                  : `${result.findings.length} ${result.findings.length === 1 ? "thing" : "things"} to look at`}
              </p>
              <p className="mt-2 font-mono text-sm text-text-tertiary">
                {counts.high} fix · {counts.medium} should fix · {counts.low} consider · {result.instructions.length} instructions ·{" "}
                {result.stages} {result.stages === 1 ? "stage" : "stages"}
              </p>
              <CorrectedFileLink options={options} />

              {result.findings.length > 0 && (
                <ol className="mt-6 border-t border-text-primary">
                  {result.findings.map((f, i) => (
                    <li key={`${f.id}-${f.line ?? i}`} className="border-b border-border py-4">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className={`tech-pill ${SEVERITY[f.severity].className}`}>{SEVERITY[f.severity].label}</span>
                        {f.line && <LineLink inputId="dockerfile-input" line={f.line} />}
                      </div>
                      <p className="mt-2 type-card-title text-text-primary">{f.title}</p>
                      <p className="mt-1 text-sm text-text-secondary">{f.detail}</p>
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
                tool="dockerfile"
                title="Dockerfile check"
                params={() => ({ dockerfile: toBase64Url(input) })}
                topic="Docker & Kubernetes"
                summary={summary}
                shareWarning={result.findings.some((f) => f.id === "secret") ? "The link holds the whole Dockerfile, with the possible secret in it." : undefined}
              />
            </>
          )}
        </section>
      </div>

      {options.length > 0 && (
        <CorrectedFile
          tool="dockerfile"
          input={input}
          options={options}
          correct={correct}
          countFindings={countFindings}
          lang="dockerfile"
          fileName="Dockerfile"
          onUse={(text) => replaceInBox("dockerfile-input", text)}
        />
      )}
    </>
  );
}
