"use client";

import { useMemo, useRef, useState } from "react";
import Link from "next/link";
import CodeBlock from "@/components/site/CodeBlock";
import {
  buildRules,
  checkRules,
  SEVERITIES,
  TEMPLATE_GROUPS,
  TEMPLATES,
  type AlertChoice,
  type Severity,
  type TemplateDef,
  type TemplateId,
} from "@/lib/prom-alerts";
import { cleanText, fromBase64Url, toBase64Url } from "@/lib/share";
import { trackEvent } from "@/lib/track";
import { FieldLabel, inputClass, InputActions } from "./fields";
import ResultActions, { useSharedHash } from "./ResultActions";

type Mode = "build" | "check";
type Overrides = { alertName: string; forDuration: string; severity: string };

const TOOL = "prom-alerts";
const SHARE_KEYS = ["mode", "t", "g", "rb", "fmt", "cfg", "rules", "scrape", "mn", "mns", "ml"];
const DEFAULT_NAMESPACE = "monitoring";
/** Templates in the order the builder lists them, which is also the order of the rules it writes. */
const ORDERED = TEMPLATE_GROUPS.flatMap((g) => TEMPLATES.filter((t) => t.group === g.id));
const DEFAULT_SELECTED: TemplateId[] = ["error-rate", "latency", "target-down", "disk-filling"];

const SEVERITY: Record<Severity, { label: string; className: string }> = {
  high: { label: "Fix", className: "bg-text-primary text-bg" },
  medium: { label: "Should fix", className: "" },
  low: { label: "Consider", className: "bg-transparent border border-border-strong" },
};

const EXAMPLES: { label: string; text: string }[] = [
  {
    label: "Needs work",
    text: `groups:
  - name: api
    rules:
      - alert: HighErrorRate
        expr: sum(rate(http_requests_total{status=~"5.."}[1m])) / sum(rate(http_requests_total[1m])) > 5
        labels:
          severity: page
      - alert: SlowRequests
        expr: histogram_quantile(0.95, sum by (job) (rate(http_request_duration_seconds_bucket[5m]))) > 0.5
        for: 10m
        labels:
          severity: warning
          current: "{{ $value }}"
        annotations:
          summary: "Slow requests on {{ $labels.job }"
      - alert: MemoryGrowing
        expr: irate(node_memory_Active_bytes[5m])
        for: 5m
`,
  },
  {
    label: "Clean",
    text: `groups:
  - name: api
    rules:
      - alert: HighErrorRate
        expr: |
          sum(rate(http_requests_total{status=~"5.."}[5m]))
            / sum(rate(http_requests_total[5m])) * 100 > 5
        for: 10m
        labels:
          severity: critical
        annotations:
          summary: "High error rate on {{ $labels.job }}"
          description: "{{ $value | humanize }}% of requests failed over 5m."
          runbook_url: https://runbooks.example.com/HighErrorRate
      - record: job:http_requests:rate5m
        expr: sum by (job) (rate(http_requests_total[5m]))
`,
  },
  {
    label: "PrometheusRule",
    text: `apiVersion: monitoring.coreos.com/v1
kind: PrometheusRule
metadata:
  name: node-alerts
spec:
  groups:
    - name: node
      rules:
        - alert: DiskSpaceLow
          expr: node_filesystem_avail_bytes / node_filesystem_size_bytes * 100 < 10
          for: 0s
          labels:
            severity: warning
          annotations:
            summary: "Low disk space on {{ $labels.instance }}"
`,
  },
];

const tabClass = (active: boolean) =>
  `flex min-h-11 items-center rounded-sm border px-3.5 text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-text-primary ${
    active ? "border-text-primary bg-text-primary text-bg" : "border-border-strong text-text-primary hover:border-text-primary"
  }`;

const defaultValues = (t: TemplateDef) => Object.fromEntries(t.fields.map((f) => [f.key, f.default]));
const defaultOverrides = (t: TemplateDef): Overrides => ({ alertName: t.alertName, forDuration: t.defaultFor, severity: t.defaultSeverity });

const initialValues = () => Object.fromEntries(TEMPLATES.map((t) => [t.id, defaultValues(t)])) as Record<TemplateId, Record<string, string>>;
const initialOverrides = () => Object.fromEntries(TEMPLATES.map((t) => [t.id, defaultOverrides(t)])) as Record<TemplateId, Overrides>;

export default function PromAlertBuilder() {
  const [mode, setMode] = useState<Mode>("build");
  const used = useRef(false);
  const touch = () => {
    if (!used.current) {
      used.current = true;
      trackEvent("tool_used", { tool: TOOL });
    }
  };

  // Build mode
  const [selected, setSelected] = useState<TemplateId[]>(DEFAULT_SELECTED);
  const [values, setValues] = useState(initialValues);
  const [overrides, setOverrides] = useState(initialOverrides);
  const [groupName, setGroupName] = useState("service-alerts");
  const [runbookBase, setRunbookBase] = useState("");
  const [format, setFormat] = useState<"file" | "crd">("file");
  const [crdName, setCrdName] = useState("");
  const [crdNamespace, setCrdNamespace] = useState(DEFAULT_NAMESPACE);
  const [crdLabels, setCrdLabels] = useState("");

  // Check mode
  const [rulesText, setRulesText] = useState(EXAMPLES[0].text);
  const [scrape, setScrape] = useState("1m");

  const alerts: AlertChoice[] = useMemo(
    () =>
      ORDERED.filter((t) => selected.includes(t.id)).map((t) => ({
        template: t.id,
        values: values[t.id],
        ...(t.fixedRules ? {} : overrides[t.id]),
      })),
    [selected, values, overrides],
  );
  const built = useMemo(
    () => buildRules({ groupName, runbookBase, format, alerts, crdName, crdNamespace, crdLabels }),
    [groupName, runbookBase, format, alerts, crdName, crdNamespace, crdLabels],
  );
  const checked = useMemo(() => checkRules(rulesText, scrape), [rulesText, scrape]);

  useSharedHash(SHARE_KEYS, (params) => {
    if (params.get("mode") === "check") {
      setMode("check");
      const encoded = params.get("rules");
      const text = encoded === null ? null : fromBase64Url(encoded);
      if (text !== null && text.trim() !== "" && text.length <= 20_000) setRulesText(text);
      const s = cleanText(params.get("scrape"), 10);
      if (s !== null) setScrape(s);
      return;
    }
    const ids = params.getAll("t").filter((id): id is TemplateId => TEMPLATES.some((t) => t.id === id));
    if (ids.length > 0) setSelected([...new Set(ids)]);
    const g = cleanText(params.get("g"), 100);
    if (g !== null) setGroupName(g);
    const rb = cleanText(params.get("rb"), 300);
    if (rb !== null) setRunbookBase(rb);
    const fmt = params.get("fmt");
    if (fmt === "file" || fmt === "crd") setFormat(fmt);
    const mn = cleanText(params.get("mn"), 253);
    if (mn !== null) setCrdName(mn);
    const mns = cleanText(params.get("mns"), 63);
    if (mns !== null) setCrdNamespace(mns);
    const ml = params.get("ml");
    const labelText = ml === null ? null : fromBase64Url(ml);
    if (labelText !== null && labelText.length <= 2000) setCrdLabels(labelText);
    const cfg = params.get("cfg");
    const json = cfg === null ? null : fromBase64Url(cfg);
    if (json === null) return;
    // { [templateId]: { v: {field: value}, o: {alertName, forDuration, severity} } }; anything unexpected is dropped.
    const data = JSON.parse(json) as Record<string, { v?: Record<string, unknown>; o?: Record<string, unknown> }>;
    const nextValues = initialValues();
    const nextOverrides = initialOverrides();
    for (const t of TEMPLATES) {
      const entry = data?.[t.id];
      if (!entry || typeof entry !== "object") continue;
      for (const f of t.fields) {
        const value = entry.v?.[f.key];
        if (typeof value === "string" && cleanText(value, 200) !== null) nextValues[t.id][f.key] = value;
      }
      for (const key of ["alertName", "forDuration", "severity"] as const) {
        const value = entry.o?.[key];
        if (typeof value === "string" && cleanText(value, 100) !== null) nextOverrides[t.id][key] = value;
      }
    }
    setValues(nextValues);
    setOverrides(nextOverrides);
  });

  const toggle = (id: TemplateId) => {
    touch();
    setSelected((list) => (list.includes(id) ? list.filter((x) => x !== id) : [...list, id]));
  };
  const setGroupSelected = (ids: TemplateId[], on: boolean) => {
    touch();
    setSelected((list) => (on ? [...new Set([...list, ...ids])] : list.filter((x) => !ids.includes(x))));
  };
  const setValue = (id: TemplateId, key: string, value: string) => {
    touch();
    setValues((all) => ({ ...all, [id]: { ...all[id], [key]: value } }));
  };
  const setOverride = (id: TemplateId, key: keyof Overrides, value: string) => {
    touch();
    setOverrides((all) => ({ ...all, [id]: { ...all[id], [key]: value } }));
  };

  const shareBuild = () => {
    const cfg: Record<string, { v: Record<string, string>; o: Overrides }> = {};
    for (const id of selected) cfg[id] = { v: values[id], o: overrides[id] };
    const crd = format === "crd" ? { mn: crdName, mns: crdNamespace, ...(crdLabels.trim() ? { ml: toBase64Url(crdLabels) } : {}) } : {};
    return { mode: "build", t: selected, g: groupName, rb: runbookBase, fmt: format, cfg: toBase64Url(JSON.stringify(cfg)), ...crd };
  };

  return (
    <div>
      <div role="tablist" aria-label="What to do" className="flex flex-wrap gap-2">
        {(
          [
            ["build", "Build alerts"],
            ["check", "Check a rule file"],
          ] as const
        ).map(([id, label]) => (
          <button key={id} type="button" role="tab" aria-selected={mode === id} onClick={() => setMode(id)} className={tabClass(mode === id)}>
            {label}
          </button>
        ))}
      </div>

      {mode === "build" ? (
        <div className="mt-10 grid gap-x-14 gap-y-12 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
          <div className="min-w-0 space-y-10">
            <fieldset>
              <legend className="type-headline text-text-primary">Rule group</legend>
              <div className="mt-5 grid gap-5 sm:grid-cols-2">
                <div>
                  <FieldLabel htmlFor="prom-group">Group name</FieldLabel>
                  <input
                    id="prom-group"
                    value={groupName}
                    onChange={(e) => {
                      touch();
                      setGroupName(e.target.value);
                    }}
                    spellCheck={false}
                    autoComplete="off"
                    className={inputClass}
                  />
                </div>
                <div>
                  <FieldLabel htmlFor="prom-format">Output</FieldLabel>
                  <select
                    id="prom-format"
                    value={format}
                    onChange={(e) => {
                      touch();
                      setFormat(e.target.value === "crd" ? "crd" : "file");
                    }}
                    className={`${inputClass} font-sans`}
                  >
                    <option value="file">Prometheus rule file</option>
                    <option value="crd">PrometheusRule (Operator)</option>
                  </select>
                </div>
                <div className="sm:col-span-2">
                  <FieldLabel htmlFor="prom-runbook" hint="optional; each alert links to base/AlertName">
                    Runbook base URL
                  </FieldLabel>
                  <input
                    id="prom-runbook"
                    value={runbookBase}
                    placeholder="https://runbooks.example.com"
                    onChange={(e) => {
                      touch();
                      setRunbookBase(e.target.value);
                    }}
                    spellCheck={false}
                    autoComplete="off"
                    className={inputClass}
                  />
                </div>
              </div>
              {format === "crd" && (
                <div className="mt-5 grid gap-5 sm:grid-cols-2">
                  <div className="min-w-0">
                    <FieldLabel htmlFor="prom-crd-name" hint="metadata.name">
                      Resource name
                    </FieldLabel>
                    <input
                      id="prom-crd-name"
                      value={crdName}
                      placeholder={"yaml" in built ? built.fileName.replace(/\.yaml$/, "") : "alerts"}
                      onChange={(e) => {
                        touch();
                        setCrdName(e.target.value);
                      }}
                      spellCheck={false}
                      autoComplete="off"
                      className={inputClass}
                    />
                  </div>
                  <div className="min-w-0">
                    <FieldLabel htmlFor="prom-crd-ns" hint="metadata.namespace">
                      Namespace
                    </FieldLabel>
                    <input
                      id="prom-crd-ns"
                      value={crdNamespace}
                      onChange={(e) => {
                        touch();
                        setCrdNamespace(e.target.value);
                      }}
                      spellCheck={false}
                      autoComplete="off"
                      className={inputClass}
                    />
                  </div>
                  <div className="min-w-0 sm:col-span-2">
                    <FieldLabel htmlFor="prom-crd-labels" hint="key=value, one per line">
                      Labels
                    </FieldLabel>
                    <textarea
                      id="prom-crd-labels"
                      value={crdLabels}
                      rows={2}
                      placeholder="release=kube-prometheus-stack"
                      onChange={(e) => {
                        touch();
                        setCrdLabels(e.target.value);
                      }}
                      aria-describedby="prom-crd-note"
                      spellCheck={false}
                      autoComplete="off"
                      className={`${inputClass} resize-y`}
                    />
                    <p id="prom-crd-note" className="mt-2 text-sm text-text-tertiary">
                      The Prometheus Operator only loads PrometheusRules whose labels match its{" "}
                      <code className="font-mono text-text-secondary">ruleSelector</code>, and by default only from its own
                      namespace. With kube-prometheus-stack that is usually{" "}
                      <code className="font-mono text-text-secondary">release=&lt;your Helm release&gt;</code>. Check yours:
                    </p>
                    <pre tabIndex={0} className="panel mt-2 overflow-x-auto px-3 py-2 font-mono text-[13px] leading-[1.6] text-text-primary">
                      <code>{"kubectl get prometheus -A -o jsonpath='{.items[*].spec.ruleSelector}'"}</code>
                    </pre>
                  </div>
                </div>
              )}
            </fieldset>

            <fieldset>
              <legend className="type-headline text-text-primary">Alerts</legend>
              {TEMPLATE_GROUPS.map((group) => {
                const inGroup = TEMPLATES.filter((t) => t.group === group.id);
                const groupIds = inGroup.map((t) => t.id);
                const count = groupIds.filter((id) => selected.includes(id)).length;
                return (
                  <div key={group.id} className="mt-8 first-of-type:mt-5">
                    <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                      <h3 className="type-eyebrow text-text-secondary">
                        {group.label}{" "}
                        <span className="font-mono font-normal normal-case tracking-normal text-text-tertiary">
                          {count}/{inGroup.length}
                        </span>
                      </h3>
                      <button
                        type="button"
                        onClick={() => setGroupSelected(groupIds, count < inGroup.length)}
                        className="tap text-sm text-text-secondary underline underline-offset-4 hover:text-text-primary"
                      >
                        {count < inGroup.length ? "Select all" : "Clear"}
                        <span className="sr-only"> in {group.label}</span>
                      </button>
                    </div>
                    {group.id === "kubernetes-workloads" && (
                      <p className="mt-1 text-sm text-text-tertiary">
                        The Kubernetes rules, and why each threshold, are explained in{" "}
                        <Link href="/blog/kubernetes-prometheus-alert-rules" className="underline decoration-primary decoration-2 underline-offset-4">
                          Prometheus alert rules every Kubernetes cluster needs
                        </Link>
                        .
                      </p>
                    )}
                    <ul className="mt-3 border-t border-text-primary">
                      {inGroup.map((t) => {
                        const on = selected.includes(t.id);
                        return (
                          <li key={t.id} className="border-b border-border py-4">
                            <label className="flex cursor-pointer gap-3">
                              <input
                                type="checkbox"
                                checked={on}
                                onChange={() => toggle(t.id)}
                                className="mt-1 h-5 w-5 shrink-0 accent-text-primary"
                              />
                              <span className="min-w-0">
                                <span className="block font-medium text-text-primary">{t.label}</span>
                                <span className="block text-sm text-text-secondary">{t.summary}</span>
                              </span>
                            </label>
                            {on && (
                              <div className="mt-4 grid gap-4 sm:grid-cols-2 sm:pl-8">
                                {t.fields.map((f) => {
                                  const id = `prom-${t.id}-${f.key}`;
                                  return (
                                    <div key={f.key} className="min-w-0">
                                      <FieldLabel htmlFor={id} hint={f.hint}>
                                        {f.label}
                                      </FieldLabel>
                                      {f.kind === "select" ? (
                                        <select
                                          id={id}
                                          value={values[t.id][f.key]}
                                          onChange={(e) => setValue(t.id, f.key, e.target.value)}
                                          className={inputClass}
                                        >
                                          {f.options?.map((o) => (
                                            <option key={o} value={o}>
                                              {o}
                                            </option>
                                          ))}
                                        </select>
                                      ) : (
                                        <input
                                          id={id}
                                          value={values[t.id][f.key]}
                                          inputMode={f.kind === "number" ? "decimal" : undefined}
                                          onChange={(e) => setValue(t.id, f.key, e.target.value)}
                                          spellCheck={false}
                                          autoComplete="off"
                                          className={inputClass}
                                        />
                                      )}
                                    </div>
                                  );
                                })}
                                {t.fixedRules ? (
                                  <p className="text-sm text-text-tertiary sm:col-span-2">
                                    Writes three alerts, as in the Google SRE Workbook: ErrorBudgetBurnFast (critical, 14.4× over 1h and 5m),
                                    ErrorBudgetBurnSlow (critical, 6× over 6h and 30m) and ErrorBudgetBurnGradual (warning, 1× over 3d
                                    and 6h, for a ticket).
                                  </p>
                                ) : (
                                  <>
                                    <div className="min-w-0">
                                      <FieldLabel htmlFor={`prom-${t.id}-name`}>Alert name</FieldLabel>
                                      <input
                                        id={`prom-${t.id}-name`}
                                        value={overrides[t.id].alertName}
                                        onChange={(e) => setOverride(t.id, "alertName", e.target.value)}
                                        spellCheck={false}
                                        autoComplete="off"
                                        className={inputClass}
                                      />
                                    </div>
                                    <div className="grid min-w-0 grid-cols-2 gap-4">
                                      <div className="min-w-0">
                                        <FieldLabel htmlFor={`prom-${t.id}-for`}>for</FieldLabel>
                                        <input
                                          id={`prom-${t.id}-for`}
                                          value={overrides[t.id].forDuration}
                                          onChange={(e) => setOverride(t.id, "forDuration", e.target.value)}
                                          spellCheck={false}
                                          autoComplete="off"
                                          className={inputClass}
                                        />
                                      </div>
                                      <div className="min-w-0">
                                        <FieldLabel htmlFor={`prom-${t.id}-sev`}>Severity</FieldLabel>
                                        <select
                                          id={`prom-${t.id}-sev`}
                                          value={overrides[t.id].severity}
                                          onChange={(e) => setOverride(t.id, "severity", e.target.value)}
                                          className={inputClass}
                                        >
                                          {[...new Set([...SEVERITIES, t.defaultSeverity])].map((s) => (
                                            <option key={s} value={s}>
                                              {s}
                                            </option>
                                          ))}
                                        </select>
                                      </div>
                                    </div>
                                  </>
                                )}
                              </div>
                            )}
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                );
              })}
            </fieldset>
          </div>

          <section aria-labelledby="prom-build-result" aria-live="polite" className="min-w-0 self-start">
            <h2 id="prom-build-result" className="type-eyebrow text-text-tertiary">
              Result
            </h2>
            {"errors" in built ? (
              <ul role="alert" className="mt-4 space-y-1.5 text-primary">
                {built.errors.map((e) => (
                  <li key={e}>{e}</li>
                ))}
              </ul>
            ) : (
              <>
                <p className="mt-3 type-display-md text-text-primary">
                  {built.rules.length} {built.rules.length === 1 ? "alert" : "alerts"}
                </p>
                <CodeBlock code={built.yaml} lang="yaml" title={built.fileName} download={built.fileName} />
                <p className="text-sm text-text-tertiary">
                  {format === "file" ? (
                    <>
                      Check it before loading: <code className="font-mono text-text-secondary">{built.command}</code>. Then list the
                      file under <code className="font-mono text-text-secondary">rule_files</code> in prometheus.yml and reload.
                    </>
                  ) : (
                    <>
                      Apply it with <code className="font-mono text-text-secondary">{built.command}</code>. If the rules do
                      not show up in Prometheus, compare the labels above with your Prometheus resource&apos;s{" "}
                      <code className="font-mono text-text-secondary">ruleSelector</code>.
                    </>
                  )}
                </p>
                <ResultActions
                  tool={TOOL}
                  title="Prometheus alert rules"
                  params={shareBuild}
                  topic="Monitoring & observability"
                  summary={[
                    `Prometheus alert rules (${built.rules.length}):`,
                    ...built.rules.map((r) => `- ${r.alert} (${r.severity}${r.for ? `, for ${r.for}` : ""})`),
                  ].join("\n")}
                />
              </>
            )}
          </section>
        </div>
      ) : (
        <div className="mt-10 grid gap-x-14 gap-y-12 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
          <div className="min-w-0">
            <FieldLabel htmlFor="prom-rules">Rule file or PrometheusRule</FieldLabel>
            <textarea
              id="prom-rules"
              value={rulesText}
              onChange={(e) => {
                touch();
                setRulesText(e.target.value);
              }}
              spellCheck={false}
              autoComplete="off"
              rows={24}
              aria-invalid={"error" in checked}
              aria-describedby={"error" in checked ? "prom-check-error" : undefined}
              wrap="off"
              className={`${inputClass} resize-y sm:text-[13px] leading-[1.6]`}
            />
            <InputActions
          examples={EXAMPLES.map((example) => ({ label: example.label, onPick: () => { touch(); setRulesText(example.text); } }))}
          onPick={(text) => { touch(); setRulesText(text); }}
          onClear={() => { touch(); setRulesText(""); }}
          accept=".yaml,.yml"
          canClear={rulesText.length > 0}
        />
            <div className="mt-6 max-w-[12rem]">
              <FieldLabel htmlFor="prom-scrape" hint="from prometheus.yml">
                Scrape interval
              </FieldLabel>
              <input
                id="prom-scrape"
                value={scrape}
                onChange={(e) => setScrape(e.target.value)}
                spellCheck={false}
                autoComplete="off"
                className={inputClass}
              />
            </div>
          </div>

          <section aria-labelledby="prom-check-result" aria-live="polite" className="min-w-0 self-start">
            <h2 id="prom-check-result" className="type-eyebrow text-text-tertiary">
              Result
            </h2>
            {"error" in checked ? (
              <p id="prom-check-error" role="alert" className="mt-4 text-primary">
                {checked.error}
              </p>
            ) : (
              <CheckOutput result={checked} rulesText={rulesText} scrape={scrape} />
            )}
          </section>
        </div>
      )}
    </div>
  );
}

function CheckOutput({ result, rulesText, scrape }: { result: Exclude<ReturnType<typeof checkRules>, { error: string }>; rulesText: string; scrape: string }) {
  const count = (s: Severity) => result.findings.filter((f) => f.severity === s).length;
  const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
  const totals = `${plural(result.groups, "group", "groups")} · ${plural(result.alerts, "alert", "alerts")} · ${plural(result.records, "recording rule", "recording rules")}`;
  const summary = [
    `Prometheus rule check: ${result.findings.length === 0 ? "nothing to flag" : `${result.findings.length} to look at (${count("high")} fix, ${count("medium")} should fix, ${count("low")} consider)`}; ${totals.replace(/ · /g, ", ")}.`,
    ...result.findings.map((f) => `- ${SEVERITY[f.severity].label}: ${f.title} [${f.rule}]${f.line ? ` (line ${f.line})` : ""}`),
  ].join("\n");

  return (
    <>
      <p className="mt-3 type-display-md text-text-primary">
        {result.findings.length === 0 ? "Nothing to flag." : `${result.findings.length} ${result.findings.length === 1 ? "thing" : "things"} to look at`}
      </p>
      <p className="mt-2 font-mono text-sm text-text-tertiary">
        {count("high")} fix · {count("medium")} should fix · {count("low")} consider · {totals}
      </p>

      {result.findings.length > 0 && (
        <ol className="mt-6 border-t border-text-primary">
          {result.findings.map((f, i) => (
            <li key={`${f.id}-${f.line ?? ""}-${i}`} className="border-b border-border py-4">
              <div className="flex flex-wrap items-center gap-2">
                <span className={`tech-pill ${SEVERITY[f.severity].className}`}>{SEVERITY[f.severity].label}</span>
                {f.line && <span className="font-mono text-xs text-text-tertiary">line {f.line}</span>}
                <span className="[overflow-wrap:anywhere] font-mono text-xs text-text-tertiary">
                  {f.group} · {f.rule}
                </span>
              </div>
              <p className="mt-2 type-card-title text-text-primary">{f.title}</p>
              <p className="mt-1 text-sm text-text-secondary">{f.detail}</p>
              {f.fix && (
                <pre tabIndex={0} className="panel mt-3 overflow-x-auto px-3 py-2 font-mono text-[13px] leading-[1.6] text-text-primary">
                  <code>{f.fix}</code>
                </pre>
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

      <p className="mt-8 text-sm text-text-tertiary">
        This reads the rules as text. It does not know which series exist in your Prometheus, so also run{" "}
        <code className="font-mono text-text-secondary">promtool check rules</code> and look at each expression in the
        Prometheus UI. Picking SLO targets? The{" "}
        <Link href="/tools/uptime-error-budget-calculator" className="underline decoration-primary decoration-2 underline-offset-4">uptime and error budget calculator</Link>{" "}
        shows what each one allows.
      </p>

      <ResultActions
        tool={TOOL}
        title="Prometheus rule check"
        params={() => ({ mode: "check", rules: toBase64Url(rulesText), scrape })}
        topic="Monitoring & observability"
        summary={summary}
      />
    </>
  );
}
