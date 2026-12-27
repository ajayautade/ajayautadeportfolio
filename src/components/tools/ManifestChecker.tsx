"use client";

import { useCallback, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { checkManifest, type Severity } from "@/lib/k8s-manifest";
import { applyFixes, planFixes } from "@/lib/fixes";
import { MANIFEST_FIXES, manifestFindingIds } from "@/lib/k8s-fix";
import { fromBase64Url, toBase64Url } from "@/lib/share";
import { trackEvent } from "@/lib/track";
import CopyButton from "@/components/site/CopyButton";
import CorrectedFile, { CorrectedFileLink } from "./CorrectedFile";
import InputProblem, { OtherTool } from "./InputProblem";
import PasteBox, { LineLink, replaceInBox, thingsToLookAt, useHandOff } from "./PasteBox";
import ResultActions, { useSharedHash } from "./ResultActions";

const EXAMPLES: { label: string; text: string }[] = [
  {
    label: "Needs work",
    text: `apiVersion: apps/v1
kind: Deployment
metadata:
  name: api
spec:
  replicas: 1
  selector:
    matchLabels:
      app: api
  template:
    metadata:
      labels:
        app: api
    spec:
      hostNetwork: true
      containers:
        - name: api
          image: myorg/api:latest
          ports:
            - containerPort: 8080
          env:
            - name: DB_PASSWORD
              value: "hunter2"
          securityContext:
            privileged: true
          volumeMounts:
            - name: docker
              mountPath: /var/run/docker.sock
        - name: log-shipper
          image: fluent/fluent-bit
          resources:
            limits:
              cpu: 200m
      volumes:
        - name: docker
          hostPath:
            path: /var/run/docker.sock
---
apiVersion: v1
kind: Service
metadata:
  name: api
spec:
  selector:
    app: api
  ports:
    - port: 80
      targetPort: 8080`,
  },
  {
    label: "Clean Deployment",
    text: `apiVersion: apps/v1
kind: Deployment
metadata:
  name: web
spec:
  replicas: 3
  selector:
    matchLabels:
      app: web
  template:
    metadata:
      labels:
        app: web
    spec:
      securityContext:
        runAsNonRoot: true
        runAsUser: 10001
      containers:
        - name: web
          image: ghcr.io/myorg/web:1.4.2
          imagePullPolicy: Always
          ports:
            - containerPort: 8080
          env:
            - name: LOG_LEVEL
              value: info
            - name: API_TOKEN
              valueFrom:
                secretKeyRef:
                  name: web-secrets
                  key: api-token
          resources:
            requests:
              cpu: 100m
              memory: 256Mi
            limits:
              memory: 256Mi
          readinessProbe:
            httpGet:
              path: /ready
              port: 8080
          livenessProbe:
            httpGet:
              path: /healthz
              port: 8080
          securityContext:
            allowPrivilegeEscalation: false
            readOnlyRootFilesystem: true
            capabilities:
              drop: ["ALL"]`,
  },
  {
    label: "CronJob",
    text: `apiVersion: batch/v1
kind: CronJob
metadata:
  name: nightly-backup
spec:
  schedule: "0 2 * * *"
  jobTemplate:
    spec:
      template:
        spec:
          restartPolicy: OnFailure
          containers:
            - name: backup
              image: amazon/aws-cli
              args: ["s3", "sync", "/data", "s3://backups/nightly"]
              env:
                - name: AWS_SECRET_ACCESS_KEY
                  value: changeme`,
  },
];

const SHARE_KEYS = ["manifest"];

const SEVERITY: Record<Severity, { label: string; className: string }> = {
  high: { label: "Fix", className: "bg-text-primary text-bg" },
  medium: { label: "Should fix", className: "" },
  low: { label: "Consider", className: "bg-transparent border border-border-strong" },
};

const countFindings = (text: string) => manifestFindingIds(text)?.length ?? 0;

export default function ManifestChecker() {
  const [input, setInput] = useState(EXAMPLES[0].text);
  const used = useRef(false);
  const result = useMemo(() => checkManifest(input), [input]);
  const options = useMemo(() => planFixes(input, MANIFEST_FIXES, manifestFindingIds), [input]);
  const correct = useCallback((chosen: ReadonlySet<string>) => applyFixes(input, MANIFEST_FIXES, manifestFindingIds, chosen), [input]);

  function change(value: string) {
    setInput(value);
    if (!used.current) {
      used.current = true;
      trackEvent("tool_used", { tool: "k8s-manifest" });
    }
  }

  useHandOff("kubernetes-manifest-checker", "manifest-input", change);

  useSharedHash(SHARE_KEYS, (params) => {
    const encoded = params.get("manifest");
    const text = encoded === null ? null : fromBase64Url(encoded);
    if (text !== null && text.trim() !== "" && text.length <= 20_000) setInput(text);
  });

  const counts = "error" in result ? null : {
    high: result.findings.filter((f) => f.severity === "high").length,
    medium: result.findings.filter((f) => f.severity === "medium").length,
    low: result.findings.filter((f) => f.severity === "low").length,
  };

  const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

  const summary =
    "error" in result || !counts
      ? ""
      : [
          `Kubernetes manifest check: ${result.findings.length === 0 ? "nothing to flag" : `${result.findings.length} to look at (${counts.high} fix, ${counts.medium} should fix, ${counts.low} consider)`}; ${plural(result.workloads.length, "workload", "workloads")}, ${plural(result.containers, "container", "containers")}.`,
          ...result.findings.map(
            (f) => `- ${SEVERITY[f.severity].label}: ${f.title} [${f.resource}${f.container ? `, ${f.container}` : ""}]${f.line ? ` (line ${f.line})` : ""}`,
          ),
        ].join("\n");

  return (
    <>
      <div className="grid gap-x-14 gap-y-12 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <div className="min-w-0">
          <PasteBox
            id="manifest-input"
            tool="kubernetes-manifest-checker"
            label="Kubernetes YAML"
            placeholder="Paste your Kubernetes YAML here"
            value={input}
            onChange={change}
            examples={EXAMPLES}
            accept=".yaml,.yml,.json"
            rows={24}
            error={"error" in result ? result.error : undefined}
            resultId="manifest-result"
            resultText={"error" in result || result.workloads.length === 0 ? undefined : thingsToLookAt(result.findings.length)}
          />
        </div>

        <section aria-labelledby="manifest-result" aria-live="polite" className="min-w-0 self-start">
          <h2 id="manifest-result" className="type-eyebrow text-text-tertiary">
            Result
          </h2>
          {"error" in result || !counts ? (
            <InputProblem id="manifest-input-error" tool="kubernetes-manifest-checker" text={input} error={"error" in result ? result.error : ""} className="max-lg:hidden" />
          ) : (
            <>
              <p className="mt-3 type-display-md text-text-primary">
                {result.workloads.length === 0
                  ? "No workloads to check."
                  : result.findings.length === 0
                    ? "Nothing to flag."
                    : `${result.findings.length} ${result.findings.length === 1 ? "thing" : "things"} to look at`}
              </p>
              <p className="mt-2 font-mono text-sm text-text-tertiary">
                {counts.high} fix · {counts.medium} should fix · {counts.low} consider ·{" "}
                {plural(result.workloads.length, "workload", "workloads")} · {plural(result.containers, "container", "containers")}
              </p>
              <CorrectedFileLink options={options} />
              {result.workloads.length === 0 && <OtherTool tool="kubernetes-manifest-checker" text={input} />}

              {result.warnings.length > 0 && (
                <ul className="mt-4 space-y-1 text-sm text-primary">
                  {result.warnings.map((warning) => (
                    <li key={warning}>{warning}</li>
                  ))}
                </ul>
              )}

              {result.findings.length > 0 && (
                <ol className="mt-6 border-t border-text-primary">
                  {result.findings.map((f, i) => (
                    <li key={`${f.id}-${f.line ?? ""}-${i}`} className="border-b border-border py-4">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className={`tech-pill ${SEVERITY[f.severity].className}`}>{SEVERITY[f.severity].label}</span>
                        {f.line && <LineLink inputId="manifest-input" line={f.line} />}
                        <span className="font-mono text-xs text-text-tertiary">
                          {f.resource}
                          {f.container ? ` · ${f.container}` : ""}
                        </span>
                      </div>
                      <p className="mt-2 type-card-title text-text-primary">{f.title}</p>
                      <p className="mt-1 text-sm text-text-secondary">
                        {f.detail}
                        {(f.id === "no-resources" || f.id === "no-requests" || f.id === "no-memory-limit") && (
                          <>
                            {" "}
                            <Link href="/tools/kubernetes-resource-calculator">Work out the numbers</Link>.
                          </>
                        )}
                      </p>
                      {f.fix && (
                        <pre tabIndex={0} className="panel mt-3 overflow-x-auto px-3 py-2 font-mono text-[13px] leading-[1.6] text-text-primary">
                          <code>{f.fix}</code>
                        </pre>
                      )}
                    </li>
                  ))}
                </ol>
              )}

              {result.skipped.length > 0 && (
                <>
                  <h3 className="mt-8 type-eyebrow text-text-tertiary">Other objects: API version checked</h3>
                  <ul className="mt-3 space-y-1.5 text-sm text-text-secondary">
                    {result.skipped.map((s) => (
                      <li key={`${s.kind}-${s.name}-${s.line}`}>
                        <span className="font-mono text-text-primary">
                          {s.kind}/{s.name}
                        </span>{" "}
                        <span className="text-text-tertiary">(line {s.line}): {s.kind === "Service" ? "also compared with the workloads here" : "not a workload"}</span>
                      </li>
                    ))}
                  </ul>
                </>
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
                tool="k8s-manifest"
                title="Kubernetes manifest check"
                params={() => ({ manifest: toBase64Url(input) })}
                topic="Docker & Kubernetes"
                summary={summary}
                shareWarning={result.findings.some((f) => f.id === "plain-secret") ? "The link holds the whole file, with the plain-text secret in it." : undefined}
              />
            </>
          )}
        </section>
      </div>

      {options.length > 0 && (
        <CorrectedFile
          tool="k8s-manifest"
          input={input}
          options={options}
          correct={correct}
          countFindings={countFindings}
          lang="yaml"
          fileName="manifest.yaml"
          onUse={(text) => replaceInBox("manifest-input", text)}
        />
      )}
    </>
  );
}
