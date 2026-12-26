"use client";

import { useCallback, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { checkWorkflow, type Severity } from "@/lib/gha-workflow";
import { planFixes } from "@/lib/fixes";
import { correctWorkflow, type Pins, WORKFLOW_FIXES, workflowFindingIds } from "@/lib/gha-fix";
import { fromBase64Url, toBase64Url } from "@/lib/share";
import { trackEvent } from "@/lib/track";
import CopyButton from "@/components/site/CopyButton";
import CorrectedFile, { CorrectedFileLink } from "./CorrectedFile";
import InputProblem from "./InputProblem";
import PasteBox, { LineLink, replaceInBox, thingsToLookAt, useHandOff } from "./PasteBox";
import PinActions from "./PinActions";
import ResultActions, { useSharedHash } from "./ResultActions";

const EXAMPLES: { label: string; text: string }[] = [
  {
    label: "Needs work",
    text: `name: Deploy

on:
  push:
    branches: [main]

jobs:
  deploy:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: some-org/setup-tool@main
      - uses: aws-actions/configure-aws-credentials@v4
        with:
          aws-access-key-id: \${{ secrets.AWS_ACCESS_KEY_ID }}
          aws-secret-access-key: \${{ secrets.AWS_SECRET_ACCESS_KEY }}
          aws-region: eu-west-1
      - name: Lint
        run: npm run lint || true
      - name: Test
        run: npm test
        continue-on-error: true
      - name: Deploy
        run: |
          echo "Deploying \${{ github.event.head_commit.message }}"
          ./scripts/deploy.sh`,
  },
  {
    label: "Hardened deploy",
    text: `name: Deploy

on:
  push:
    branches: [main]

permissions:
  contents: read

concurrency:
  group: deploy-production
  cancel-in-progress: false

jobs:
  deploy:
    runs-on: ubuntu-latest
    timeout-minutes: 15
    environment: production
    permissions:
      contents: read
      id-token: write
    steps:
      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
      - uses: aws-actions/configure-aws-credentials@dc15517bef6b1d2dbba9c6871a971c61ecfbc08e # v6.3.2
        with:
          role-to-assume: arn:aws:iam::123456789012:role/github-deploy
          aws-region: eu-west-1
      - name: Deploy
        env:
          MESSAGE: \${{ github.event.head_commit.message }}
        run: |
          echo "Deploying: $MESSAGE"
          ./scripts/deploy.sh`,
  },
  {
    label: "PR bot",
    text: `name: Preview

on:
  pull_request_target:
    types: [opened, synchronize]

permissions: write-all

jobs:
  preview:
    runs-on: ubuntu-latest
    timeout-minutes: 10
    steps:
      - uses: actions/checkout@v4
        with:
          ref: \${{ github.event.pull_request.head.sha }}
      - run: npm ci && npm run build
      - name: Comment
        run: |
          echo "Built \${{ github.event.pull_request.title }}" > comment.txt
          gh pr comment \${{ github.event.number }} --body-file comment.txt`,
  },
];

const SHARE_KEYS = ["workflow"];

const SEVERITY: Record<Severity, { label: string; className: string }> = {
  high: { label: "Fix", className: "bg-text-primary text-bg" },
  medium: { label: "Should fix", className: "" },
  low: { label: "Consider", className: "bg-transparent border border-border-strong" },
};

const countFindings = (text: string) => workflowFindingIds(text)?.length ?? 0;

export default function WorkflowChecker() {
  const [input, setInput] = useState(EXAMPLES[0].text);
  const used = useRef(false);
  const result = useMemo(() => checkWorkflow(input), [input]);
  const options = useMemo(() => planFixes(input, WORKFLOW_FIXES, workflowFindingIds), [input]);
  const [pins, setPins] = useState<Pins>({});
  const correct = useCallback((chosen: ReadonlySet<string>) => correctWorkflow(input, chosen, pins), [input, pins]);

  // Actions on a tag or branch can be pinned even when nothing else needs correcting
  const unpinned = !("error" in result) && result.findings.some((f) => f.id === "unpinned");

  function change(value: string) {
    setInput(value);
    if (!used.current) {
      used.current = true;
      trackEvent("tool_used", { tool: "gha-workflow" });
    }
  }

  useHandOff("github-actions-workflow-checker", "workflow-input", change);

  useSharedHash(SHARE_KEYS, (params) => {
    const encoded = params.get("workflow");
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
          `Workflow check: ${result.findings.length === 0 ? "nothing to flag" : `${result.findings.length} to look at (${counts.high} fix, ${counts.medium} should fix, ${counts.low} consider)`}; ${result.jobs} ${result.jobs === 1 ? "job" : "jobs"}, ${result.actions} ${result.actions === 1 ? "action" : "actions"}.`,
          ...result.findings.map((f) => `- ${SEVERITY[f.severity].label}: ${f.title}${f.line ? ` (line ${f.line})` : ""}`),
        ].join("\n");

  return (
    <>
      <div className="grid gap-x-14 gap-y-12 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <div className="min-w-0">
          <PasteBox
            id="workflow-input"
            tool="github-actions-workflow-checker"
            label="Workflow file"
            placeholder="Paste a file from .github/workflows here"
            value={input}
            onChange={change}
            examples={EXAMPLES}
            accept=".yaml,.yml"
            rows={20}
            error={"error" in result ? result.error : undefined}
            resultId="workflow-result"
            resultText={"error" in result ? undefined : thingsToLookAt(result.findings.length)}
          />
        </div>

        <section aria-labelledby="workflow-result" aria-live="polite" className="min-w-0 self-start">
          <h2 id="workflow-result" className="type-eyebrow text-text-tertiary">
            Result
          </h2>
          {"error" in result || !counts ? (
            <InputProblem id="workflow-input-error" tool="github-actions-workflow-checker" text={input} error={"error" in result ? result.error : ""} className="max-lg:hidden" />
          ) : (
            <>
              <p className="mt-3 type-display-md text-text-primary">
                {result.findings.length === 0
                  ? "Nothing to flag."
                  : `${result.findings.length} ${result.findings.length === 1 ? "thing" : "things"} to look at`}
              </p>
              <p className="mt-2 font-mono text-sm text-text-tertiary">
                {counts.high} fix · {counts.medium} should fix · {counts.low} consider · {result.jobs}{" "}
                {result.jobs === 1 ? "job" : "jobs"} · {result.actions} {result.actions === 1 ? "action" : "actions"}
              </p>
              <CorrectedFileLink options={options} />

              {result.findings.length > 0 && (
                <ol className="mt-6 border-t border-text-primary">
                  {result.findings.map((f, i) => (
                    <li key={`${f.id}-${f.line ?? "x"}-${i}`} className="border-b border-border py-4">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className={`tech-pill ${SEVERITY[f.severity].className}`}>{SEVERITY[f.severity].label}</span>
                        {f.line && <LineLink inputId="workflow-input" line={f.line} />}
                      </div>
                      <p className="mt-2 type-card-title text-text-primary break-words">{f.title}</p>
                      <p className="mt-1 text-sm text-text-secondary">{f.detail}</p>
                      <p className="mt-2 text-sm text-text-primary">
                        <span className="font-medium">Fix:</span> {f.fix}
                      </p>
                      {f.snippet && (
                        <pre className="panel mt-3 overflow-x-auto px-3 py-2 font-mono text-xs leading-[1.6] text-text-primary">
                          <code>{f.snippet}</code>
                        </pre>
                      )}
                      {f.links && f.links.length > 0 && (
                        <p className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-sm">
                          {f.links.map((link) => (
                            <Link key={link.href} href={link.href} className="text-primary underline underline-offset-2">
                              {link.label}
                            </Link>
                          ))}
                        </p>
                      )}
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
                tool="gha-workflow"
                title="GitHub Actions workflow check"
                params={() => ({ workflow: toBase64Url(input) })}
                topic="CI/CD automation"
                summary={summary}
              />
            </>
          )}
        </section>
      </div>

      {(options.length > 0 || unpinned) && (
        <CorrectedFile
          tool="gha-workflow"
          input={input}
          options={options}
          correct={correct}
          countFindings={countFindings}
          lang="yaml"
          fileName="workflow.yml"
          onUse={(text) => replaceInBox("workflow-input", text)}
        >
          {(corrected) => <PinActions workflow={corrected} onPins={(found) => setPins((now) => ({ ...now, ...found }))} />}
        </CorrectedFile>
      )}
    </>
  );
}
