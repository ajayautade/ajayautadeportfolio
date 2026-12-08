"use client";

import { useMemo, useRef, useState } from "react";
import { Download } from "lucide-react";
import CodeBlock from "@/components/site/CodeBlock";
import { saveFile } from "@/components/site/DownloadButton";
import { createTar, downloadName } from "@/lib/download";
import { convertToHelm, MAX_INPUT } from "@/lib/k8s-helm";
import { cleanText, fromBase64Url, toBase64Url } from "@/lib/share";
import { trackEvent } from "@/lib/track";
import { FieldLabel, inputClass } from "./fields";
import ResultActions, { useSharedHash } from "./ResultActions";

/** Packs the chart as chartname-version.tgz, the layout helm package writes and helm install reads. */
async function downloadChart(chartName: string, files: { path: string; content: string }[]) {
  const chartYaml = files.find((f) => f.path === "Chart.yaml")?.content ?? "";
  const version = /^version:\s*"?([\w.+-]+)"?\s*$/m.exec(chartYaml)?.[1];
  const tar = createTar(files.map((f) => ({ path: `${chartName}/${f.path}`, content: f.content })));
  const base = version ? `${chartName}-${version}` : chartName;
  if (typeof CompressionStream === "undefined") {
    saveFile(`${base}.tar`, tar, "application/x-tar");
  } else {
    const gzipped = await new Response(new Blob([tar]).stream().pipeThrough(new CompressionStream("gzip"))).arrayBuffer();
    saveFile(`${base}.tgz`, gzipped, "application/gzip");
  }
  trackEvent("code_downloaded", { tool: "k8s-helm" });
}

const EXAMPLES: { label: string; text: string }[] = [
  {
    label: "Web app",
    text: `apiVersion: apps/v1
kind: Deployment
metadata:
  name: shop-web
  namespace: shop
  labels:
    app: shop-web
spec:
  replicas: 3
  selector:
    matchLabels:
      app: shop-web
  template:
    metadata:
      labels:
        app: shop-web
    spec:
      containers:
        - name: web
          image: ghcr.io/acme/shop-web:2.3.1
          ports:
            - containerPort: 8080
          env:
            - name: LOG_LEVEL
              value: info
          envFrom:
            - configMapRef:
                name: shop-config
          resources:
            requests:
              cpu: 200m
              memory: 256Mi
            limits:
              memory: 512Mi
---
apiVersion: v1
kind: Service
metadata:
  name: shop-web
  namespace: shop
spec:
  selector:
    app: shop-web
  ports:
    - port: 80
      targetPort: 8080
---
apiVersion: networking.k8s.io/v1
kind: Ingress
metadata:
  name: shop-web
  namespace: shop
spec:
  ingressClassName: nginx
  rules:
    - host: shop.example.com
      http:
        paths:
          - path: /
            pathType: Prefix
            backend:
              service:
                name: shop-web
                port:
                  number: 80
---
apiVersion: v1
kind: ConfigMap
metadata:
  name: shop-config
  namespace: shop
data:
  CURRENCY: USD
  CACHE_TTL: "300"`,
  },
  {
    label: "Worker with a Secret",
    text: `apiVersion: apps/v1
kind: Deployment
metadata:
  name: queue-worker
spec:
  replicas: 1
  selector:
    matchLabels:
      app: queue-worker
  template:
    metadata:
      labels:
        app: queue-worker
    spec:
      containers:
        - name: worker
          image: acme/worker:latest
          env:
            - name: QUEUE_URL
              value: redis://redis:6379
            - name: DB_PASSWORD
              valueFrom:
                secretKeyRef:
                  name: worker-secrets
                  key: db-password
          resources:
            requests:
              cpu: 500m
              memory: 1Gi
        - name: metrics
          image: prom/statsd-exporter:v0.27.1
---
apiVersion: v1
kind: Secret
metadata:
  name: worker-secrets
type: Opaque
stringData:
  db-password: change-me`,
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
              image: amazon/aws-cli:2.17.0
              args: ["s3", "sync", "/data", "s3://backups/nightly"]
              env:
                - name: AWS_REGION
                  value: ap-south-1`,
  },
];

const SHARE_KEYS = ["manifest", "chart"];

export default function HelmConverter() {
  const [input, setInput] = useState(EXAMPLES[0].text);
  const [chartName, setChartName] = useState("");
  const [selected, setSelected] = useState("values.yaml");
  const used = useRef(false);
  const result = useMemo(() => convertToHelm(input, { chartName }), [input, chartName]);

  function touch() {
    if (!used.current) {
      used.current = true;
      trackEvent("tool_used", { tool: "k8s-helm" });
    }
  }

  useSharedHash(SHARE_KEYS, (params) => {
    const encoded = params.get("manifest");
    const text = encoded === null ? null : fromBase64Url(encoded);
    if (text !== null && text.trim() !== "" && text.length <= MAX_INPUT) setInput(text);
    const chart = cleanText(params.get("chart"), 50);
    if (chart !== null) setChartName(chart);
  });

  const files = "error" in result ? [] : result.files;
  const active = files.find((f) => f.path === selected) ?? files[1];

  const summary =
    "error" in result
      ? ""
      : [
          `Helm chart "${result.chartName}" from ${result.objects.length} Kubernetes object${result.objects.length === 1 ? "" : "s"}.`,
          ...result.templated.map((t) => `- ${t}`),
          ...(result.warnings.length ? ["To check:", ...result.warnings.map((w) => `- ${w}`)] : []),
        ].join("\n");

  return (
    <div className="grid gap-x-14 gap-y-12 lg:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)]">
      <div className="min-w-0 space-y-6">
        <div>
          <FieldLabel htmlFor="helm-input" hint="one or more, separated by ---">
            Kubernetes YAML
          </FieldLabel>
          <textarea
            id="helm-input"
            value={input}
            onChange={(event) => {
              touch();
              setInput(event.target.value);
            }}
            spellCheck={false}
            autoComplete="off"
            rows={24}
            aria-invalid={"error" in result}
            aria-describedby={"error" in result ? "helm-error" : undefined}
            wrap="off"
            className={`${inputClass} resize-y sm:text-[13px] leading-[1.6]`}
          />
          <div className="mt-3 flex flex-wrap items-center gap-1.5">
            <span className="mr-1 text-sm text-text-tertiary">Try:</span>
            {EXAMPLES.map((example) => (
              <button
                key={example.label}
                type="button"
                onClick={() => {
                  touch();
                  setInput(example.text);
                }}
                className="tech-pill min-h-8 hover:text-text-primary transition-colors"
              >
                {example.label}
              </button>
            ))}
          </div>
        </div>
        <div>
          <FieldLabel htmlFor="helm-chart" hint="optional">
            Chart name
          </FieldLabel>
          <input
            id="helm-chart"
            value={chartName}
            placeholder={"error" in result ? "my-chart" : result.chartName}
            onChange={(event) => {
              touch();
              setChartName(event.target.value);
            }}
            spellCheck={false}
            autoComplete="off"
            maxLength={50}
            className={inputClass}
          />
        </div>
      </div>

      <section aria-labelledby="helm-result" aria-live="polite" className="min-w-0 self-start">
        <h2 id="helm-result" className="type-eyebrow text-text-tertiary">
          Result
        </h2>
        {"error" in result ? (
          <p id="helm-error" role="alert" className="mt-4 text-primary">
            {result.error}
          </p>
        ) : (
          <>
            <p className="mt-3 type-display-md text-text-primary break-words">{result.chartName}/</p>
            <p className="mt-2 font-mono text-sm text-text-tertiary">
              {result.files.length} files · {result.objects.filter((o) => o.file).length} templates
            </p>
            <button
              type="button"
              onClick={() => downloadChart(result.chartName, result.files)}
              className="btn-outline mt-5"
            >
              <Download className="h-4 w-4" aria-hidden="true" />
              Download chart (.tgz)
            </button>

            <div role="tablist" aria-label="Chart files" className="mt-6 flex flex-wrap gap-1.5">
              {result.files.map((f) => (
                <button
                  key={f.path}
                  type="button"
                  role="tab"
                  id={`helm-tab-${f.path}`}
                  aria-selected={active?.path === f.path}
                  aria-controls="helm-file"
                  onClick={() => setSelected(f.path)}
                  className={`flex min-h-10 max-w-full items-center [overflow-wrap:anywhere] rounded-sm border px-3 text-left font-mono text-[13px] transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-text-primary ${
                    active?.path === f.path
                      ? "border-text-primary bg-text-primary text-bg"
                      : "border-border-strong text-text-primary hover:border-text-primary"
                  }`}
                >
                  {f.path.replace(/^templates\//, "templates/​")}
                </button>
              ))}
            </div>
            {active && (
              <div id="helm-file" role="tabpanel" aria-labelledby={`helm-tab-${active.path}`}>
                <CodeBlock
                  key={active.path}
                  code={active.content}
                  lang={active.lang}
                  title={`${result.chartName}/${active.path}`}
                  download={downloadName(active.path)}
                />
              </div>
            )}

            {(result.devChanges.length > 0 || result.prodChanges.length > 0) && (
              <div className="mt-8 grid gap-6 sm:grid-cols-2">
                <div>
                  <h3 className="type-eyebrow text-text-tertiary">values-dev.yaml changes</h3>
                  <ul className="mt-3 space-y-1.5 text-sm text-text-secondary">
                    {result.devChanges.length ? result.devChanges.map((c) => <li key={c}>{c}</li>) : <li>Nothing.</li>}
                  </ul>
                </div>
                <div>
                  <h3 className="type-eyebrow text-text-tertiary">values-prod.yaml changes</h3>
                  <ul className="mt-3 space-y-1.5 text-sm text-text-secondary">
                    {result.prodChanges.length ? result.prodChanges.map((c) => <li key={c}>{c}</li>) : <li>Nothing; the defaults already fit.</li>}
                  </ul>
                </div>
              </div>
            )}

            {result.warnings.length > 0 && (
              <>
                <h3 className="mt-8 type-eyebrow text-text-tertiary">Check before installing</h3>
                <ul className="mt-3 space-y-2 border-l-2 border-primary pl-4 text-sm text-text-secondary">
                  {result.warnings.map((w) => (
                    <li key={w}>{w}</li>
                  ))}
                </ul>
              </>
            )}

            <h3 className="mt-8 type-eyebrow text-text-tertiary">Moved into values</h3>
            <ul className="mt-3 space-y-1.5 text-sm text-text-secondary">
              {result.templated.map((t) => (
                <li key={t} className="break-words">
                  {t}
                </li>
              ))}
            </ul>

            <p className="mt-8 text-sm text-text-tertiary">
              Save the files in a folder named <code className="font-mono text-text-secondary">{result.chartName}</code>, then run{" "}
              <code className="[overflow-wrap:anywhere] font-mono text-text-secondary">helm lint {result.chartName}</code> and{" "}
              <code className="[overflow-wrap:anywhere] font-mono text-text-secondary">helm template {result.chartName}</code> to check them before
              installing.
            </p>

            <ResultActions
              tool="k8s-helm"
              title="Kubernetes YAML to Helm chart"
              params={() => ({ manifest: toBase64Url(input), ...(chartName ? { chart: chartName } : {}) })}
              topic="Docker & Kubernetes"
              summary={summary}
            />
          </>
        )}
      </section>
    </div>
  );
}
