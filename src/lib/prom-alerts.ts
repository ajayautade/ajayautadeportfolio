/**
 * Prometheus alerting rules: a builder for common alerts and a checker for rule files.
 *
 * The builder writes a rule file (or a PrometheusRule resource for the Prometheus Operator) from
 * a few templates. The checker reads a rule file and points out what makes alerts noisy, silent
 * or hard to act on. Both work on text only: nothing here talks to a Prometheus server, so the
 * checks are about the rule as written, not about which series exist.
 */
import { parseYamlDocuments, toYaml, type Plain, type PlainMap, type YNode } from "./yaml";

export type Severity = "high" | "medium" | "low";

/* ------------------------------------------------------------------ */
/* Durations                                                           */
/* ------------------------------------------------------------------ */

const DURATION_RE = /^(?:(\d+)y)?(?:(\d+)w)?(?:(\d+)d)?(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?(?:(\d+)ms)?$/;
const UNIT_MS = [365 * 86_400_000, 7 * 86_400_000, 86_400_000, 3_600_000, 60_000, 1000, 1];

/** A Prometheus duration ("5m", "1h30m", "0") in milliseconds, or null if it is not one. */
export function parseDuration(value: string): number | null {
  const s = value.trim();
  if (s === "0") return 0;
  const m = DURATION_RE.exec(s);
  if (!s || !m || m.slice(1).every((part) => part === undefined)) return null;
  return m.slice(1).reduce((sum, part, i) => sum + (part ? Number(part) * UNIT_MS[i] : 0), 0);
}

/* ------------------------------------------------------------------ */
/* Builder                                                             */
/* ------------------------------------------------------------------ */

export type TemplateId =
  | "error-rate"
  | "latency"
  | "target-down"
  | "disk-filling"
  | "disk-free"
  | "memory"
  | "pod-restarts"
  | "cert-expiry"
  | "slo-burn"
  | "crash-looping"
  | "oom-killed"
  | "pod-not-ready"
  | "deployment-replicas"
  | "hpa-maxed"
  | "job-failed"
  | "container-memory"
  | "cpu-throttling"
  | "node-not-ready"
  | "node-pressure"
  | "pv-free"
  | "pv-filling"
  | "watchdog";

export type TemplateGroup = "services" | "hosts" | "kubernetes-workloads" | "kubernetes-nodes" | "monitoring";

/** The headings the builder lists templates under, in order. */
export const TEMPLATE_GROUPS: { id: TemplateGroup; label: string }[] = [
  { id: "services", label: "Services" },
  { id: "kubernetes-workloads", label: "Kubernetes workloads" },
  { id: "kubernetes-nodes", label: "Kubernetes nodes and volumes" },
  { id: "hosts", label: "Servers (node exporter)" },
  { id: "monitoring", label: "Monitoring itself" },
];

export type FieldKind = "text" | "metric" | "number" | "duration" | "select";

export interface FieldDef {
  key: string;
  label: string;
  kind: FieldKind;
  default: string;
  hint?: string;
  options?: string[];
  /** Empty is allowed (for label filters that can be left out). */
  optional?: boolean;
}

export interface TemplateDef {
  id: TemplateId;
  group: TemplateGroup;
  label: string;
  /** One line on what the alert catches. */
  summary: string;
  /** Default alert name, for/severity. Ignored for templates that write their own pair of rules. */
  alertName: string;
  defaultFor: string;
  defaultSeverity: string;
  /** True when the template writes several rules with their own names and severities. */
  fixedRules?: boolean;
  fields: FieldDef[];
}

export const SEVERITIES = ["critical", "warning", "info"] as const;

const job = (def: string): FieldDef => ({ key: "job", label: "job label", kind: "text", default: def, hint: "leave empty for all", optional: true });
const namespace: FieldDef = { key: "namespace", label: "namespace", kind: "text", default: "", hint: "leave empty for all", optional: true };

export const TEMPLATES: TemplateDef[] = [
  {
    id: "error-rate",
    group: "services",
    label: "High HTTP error rate",
    summary: "The share of requests answered with a 5xx status is above a percentage.",
    alertName: "HighErrorRate",
    defaultFor: "10m",
    defaultSeverity: "critical",
    fields: [
      job("api"),
      { key: "metric", label: "Request counter", kind: "metric", default: "http_requests_total" },
      { key: "status", label: "Status code label", kind: "metric", default: "status", hint: "often status or code" },
      { key: "threshold", label: "Error rate above", kind: "number", default: "5", hint: "%" },
      { key: "window", label: "Rate window", kind: "duration", default: "5m" },
    ],
  },
  {
    id: "latency",
    group: "services",
    label: "High latency (percentile)",
    summary: "A latency percentile from a histogram is above a number of seconds.",
    alertName: "HighLatency",
    defaultFor: "10m",
    defaultSeverity: "warning",
    fields: [
      job("api"),
      { key: "metric", label: "Histogram name", kind: "metric", default: "http_request_duration_seconds", hint: "without _bucket" },
      { key: "quantile", label: "Percentile", kind: "select", default: "0.95", options: ["0.5", "0.9", "0.95", "0.99"] },
      { key: "threshold", label: "Above", kind: "number", default: "0.5", hint: "seconds" },
      { key: "window", label: "Rate window", kind: "duration", default: "5m" },
    ],
  },
  {
    id: "target-down",
    group: "monitoring",
    label: "Target down",
    summary: "Prometheus cannot scrape a target (the up metric is 0).",
    alertName: "TargetDown",
    defaultFor: "5m",
    defaultSeverity: "critical",
    fields: [job("api")],
  },
  {
    id: "disk-filling",
    group: "hosts",
    label: "Disk filling up",
    summary: "At the current rate, a filesystem will run out of space within a number of hours.",
    alertName: "DiskFillingUp",
    defaultFor: "1h",
    defaultSeverity: "warning",
    fields: [
      job("node"),
      { key: "lookback", label: "Trend over", kind: "duration", default: "6h" },
      { key: "hours", label: "Full within", kind: "number", default: "24", hint: "hours" },
    ],
  },
  {
    id: "disk-free",
    group: "hosts",
    label: "Low free disk space",
    summary: "A filesystem has less than a percentage of its space free.",
    alertName: "DiskSpaceLow",
    defaultFor: "15m",
    defaultSeverity: "warning",
    fields: [job("node"), { key: "threshold", label: "Free space below", kind: "number", default: "10", hint: "%" }],
  },
  {
    id: "memory",
    group: "hosts",
    label: "High memory use",
    summary: "A node is using more than a percentage of its memory.",
    alertName: "HighMemoryUsage",
    defaultFor: "15m",
    defaultSeverity: "warning",
    fields: [job("node"), { key: "threshold", label: "Memory used above", kind: "number", default: "90", hint: "%" }],
  },
  {
    id: "pod-restarts",
    group: "kubernetes-workloads",
    label: "Container restarting",
    summary: "A Kubernetes container restarted more than a number of times in a window.",
    alertName: "ContainerRestarting",
    defaultFor: "5m",
    defaultSeverity: "warning",
    fields: [
      { key: "namespace", label: "namespace", kind: "text", default: "", hint: "leave empty for all", optional: true },
      { key: "threshold", label: "More restarts than", kind: "number", default: "3" },
      { key: "window", label: "In", kind: "duration", default: "15m" },
    ],
  },
  {
    id: "cert-expiry",
    group: "services",
    label: "TLS certificate expiring",
    summary: "A certificate checked by the blackbox exporter expires within a number of days.",
    alertName: "CertificateExpiringSoon",
    defaultFor: "1h",
    defaultSeverity: "warning",
    fields: [job("blackbox"), { key: "days", label: "Expires within", kind: "number", default: "14", hint: "days" }],
  },
  {
    id: "slo-burn",
    group: "services",
    label: "SLO error budget burn",
    summary: "The three burn-rate alerts the Google SRE Workbook recommends for an availability SLO: two that page and one that opens a ticket, each checked over a long and a short window.",
    alertName: "ErrorBudgetBurn",
    defaultFor: "",
    defaultSeverity: "",
    fixedRules: true,
    fields: [
      job("api"),
      { key: "metric", label: "Request counter", kind: "metric", default: "http_requests_total" },
      { key: "status", label: "Status code label", kind: "metric", default: "status" },
      { key: "slo", label: "SLO target", kind: "number", default: "99.9", hint: "%" },
    ],
  },
  // Kubernetes: the rules from /blog/kubernetes-prometheus-alert-rules. With the default values the output
  // matches the article. Metrics come from kube-state-metrics, the kubelet and cAdvisor.
  {
    id: "crash-looping",
    group: "kubernetes-workloads",
    label: "Pod crash looping",
    summary: "A container is in CrashLoopBackOff, smoothed over 5 minutes so the alert does not flap between restarts.",
    alertName: "KubePodCrashLooping",
    defaultFor: "15m",
    defaultSeverity: "warning",
    fields: [namespace],
  },
  {
    id: "oom-killed",
    group: "kubernetes-workloads",
    label: "Container OOMKilled",
    summary: "A container was killed for using more memory than its limit and restarted recently. No for: on purpose: the kill has already happened.",
    alertName: "KubeContainerOOMKilled",
    defaultFor: "",
    defaultSeverity: "warning",
    fields: [namespace, { key: "window", label: "Restarted within", kind: "duration", default: "10m" }],
  },
  {
    id: "pod-not-ready",
    group: "kubernetes-workloads",
    label: "Pod stuck in Pending",
    summary: "A pod is in the Pending or Unknown phase, usually because nothing can schedule it or its image cannot be pulled.",
    alertName: "KubePodNotReady",
    defaultFor: "15m",
    defaultSeverity: "warning",
    fields: [namespace],
  },
  {
    id: "deployment-replicas",
    group: "kubernetes-workloads",
    label: "Deployment missing replicas",
    summary: "Fewer replicas are available than the Deployment asks for: a rollout that never finishes, or pods that cannot start.",
    alertName: "KubeDeploymentReplicasMismatch",
    defaultFor: "15m",
    defaultSeverity: "warning",
    fields: [namespace],
  },
  {
    id: "hpa-maxed",
    group: "kubernetes-workloads",
    label: "Autoscaler at its maximum",
    summary: "A HorizontalPodAutoscaler is at its maximum replicas and cannot add pods. Autoscalers whose minimum equals their maximum are skipped.",
    alertName: "KubeHpaMaxedOut",
    defaultFor: "15m",
    defaultSeverity: "warning",
    fields: [namespace],
  },
  {
    id: "job-failed",
    group: "kubernetes-workloads",
    label: "Job failed",
    summary: "A Kubernetes Job has failed. The alert keeps firing until the Job is deleted.",
    alertName: "KubeJobFailed",
    defaultFor: "15m",
    defaultSeverity: "warning",
    fields: [namespace],
  },
  {
    id: "container-memory",
    group: "kubernetes-workloads",
    label: "Container near its memory limit",
    summary: "A container's working set is above a percentage of its memory limit, before it is OOMKilled. Containers without a limit are skipped.",
    alertName: "KubeContainerMemoryNearLimit",
    defaultFor: "15m",
    defaultSeverity: "warning",
    fields: [namespace, { key: "threshold", label: "Memory used above", kind: "number", default: "90", hint: "% of limit" }],
  },
  {
    id: "cpu-throttling",
    group: "kubernetes-workloads",
    label: "CPU throttling",
    summary: "A container is throttled by its CPU limit in more than a percentage of scheduling periods, which shows up as latency.",
    alertName: "KubeCPUThrottlingHigh",
    defaultFor: "15m",
    defaultSeverity: "info",
    fields: [
      namespace,
      { key: "threshold", label: "Throttled above", kind: "number", default: "25", hint: "% of periods" },
      { key: "window", label: "Rate window", kind: "duration", default: "5m" },
    ],
  },
  {
    id: "node-not-ready",
    group: "kubernetes-nodes",
    label: "Node not ready",
    summary: "A Kubernetes node is not reporting the Ready condition.",
    alertName: "KubeNodeNotReady",
    defaultFor: "15m",
    defaultSeverity: "critical",
    fields: [],
  },
  {
    id: "node-pressure",
    group: "kubernetes-nodes",
    label: "Node under pressure",
    summary: "A node reports MemoryPressure, DiskPressure or PIDPressure, which comes before the kubelet evicts pods.",
    alertName: "KubeNodePressure",
    defaultFor: "5m",
    defaultSeverity: "warning",
    fields: [],
  },
  {
    id: "pv-free",
    group: "kubernetes-nodes",
    label: "Persistent volume almost full",
    summary: "A persistent volume has less than a percentage of its space free.",
    alertName: "KubePersistentVolumeFillingUp",
    defaultFor: "1m",
    defaultSeverity: "critical",
    fields: [namespace, { key: "threshold", label: "Free space below", kind: "number", default: "3", hint: "%" }],
  },
  {
    id: "pv-filling",
    group: "kubernetes-nodes",
    label: "Persistent volume filling up",
    summary: "A persistent volume is below a percentage free and, at the recent trend, runs out within a number of days.",
    alertName: "KubePersistentVolumeFillingUpSoon",
    defaultFor: "1h",
    defaultSeverity: "warning",
    fields: [
      namespace,
      { key: "threshold", label: "Free space below", kind: "number", default: "15", hint: "%" },
      { key: "lookback", label: "Trend over", kind: "duration", default: "6h" },
      { key: "days", label: "Full within", kind: "number", default: "4", hint: "days" },
    ],
  },
  {
    id: "watchdog",
    group: "monitoring",
    label: "Watchdog (always firing)",
    summary: "An alert that always fires, for a dead man's switch service: if it stops arriving, Prometheus or Alertmanager is down.",
    alertName: "Watchdog",
    defaultFor: "",
    defaultSeverity: "none",
    fields: [],
  },
];

export const getTemplate = (id: string) => TEMPLATES.find((t) => t.id === id);

export interface AlertChoice {
  template: TemplateId;
  /** Field values by key; missing keys take the template default. */
  values?: Record<string, string>;
  alertName?: string;
  forDuration?: string;
  severity?: string;
}

export interface BuildInput {
  groupName: string;
  /** Optional. Each alert links to <base>/<AlertName>. */
  runbookBase?: string;
  format: "file" | "crd";
  alerts: AlertChoice[];
  /** PrometheusRule only: metadata.name (derived from the group name when empty). */
  crdName?: string;
  /** PrometheusRule only: metadata.namespace (left out when empty). */
  crdNamespace?: string;
  /** PrometheusRule only: metadata.labels as key=value pairs, separated by commas or new lines. */
  crdLabels?: string;
}

const DNS_LABEL_RE = /^[a-z0-9](?:[-a-z0-9]*[a-z0-9])?$/;
const LABEL_NAME_RE = /^[A-Za-z0-9](?:[-A-Za-z0-9_.]*[A-Za-z0-9])?$/;

/** A DNS subdomain as Kubernetes uses it: dot-separated DNS labels, 253 characters at most. */
export function isDnsSubdomain(value: string): boolean {
  return value.length > 0 && value.length <= 253 && value.split(".").every((part) => part.length <= 63 && DNS_LABEL_RE.test(part));
}

/** A Kubernetes namespace name: one DNS label, 63 characters at most. */
export const isNamespaceName = (value: string) => value.length <= 63 && DNS_LABEL_RE.test(value);

/** A Kubernetes label key: an optional DNS subdomain prefix and a slash, then a name of 63 characters at most. */
export function isLabelKey(key: string): boolean {
  const slash = key.lastIndexOf("/");
  const prefix = slash === -1 ? null : key.slice(0, slash);
  const name = slash === -1 ? key : key.slice(slash + 1);
  if (prefix !== null && !isDnsSubdomain(prefix)) return false;
  return name.length <= 63 && LABEL_NAME_RE.test(name);
}

/** A Kubernetes label value: empty, or 63 characters at most starting and ending with a letter or digit. */
export const isLabelValue = (value: string) => value === "" || (value.length <= 63 && LABEL_NAME_RE.test(value));

/** Reads "release=kube-prometheus-stack, team: platform" into labels, with an error per bad entry. */
export function parseLabelList(text: string): { labels: Record<string, string>; errors: string[] } {
  const labels: Record<string, string> = {};
  const errors: string[] = [];
  for (const raw of text.split(/[,\n]/)) {
    const entry = raw.trim();
    if (!entry) continue;
    const m = /^([^=:\s]+)\s*[=:]\s*(.*)$/.exec(entry);
    if (!m) {
      errors.push(`Label "${entry}" should be written as key=value.`);
      continue;
    }
    const key = m[1];
    const value = m[2].trim().replace(/^(["'])(.*)\1$/, "$2");
    if (!isLabelKey(key)) errors.push(`"${key}" is not a valid Kubernetes label key.`);
    else if (!isLabelValue(value)) errors.push(`"${value}" is not a valid value for label ${key}: up to 63 letters, digits, dashes, underscores or dots, starting and ending with a letter or digit.`);
    else if (key in labels) errors.push(`Label ${key} is given twice.`);
    else labels[key] = value;
  }
  return { labels, errors };
}

export interface BuiltRule {
  alert: string;
  expr: string;
  for: string;
  severity: string;
  summary: string;
  description: string;
}

export type BuildResult = { errors: string[] } | { yaml: string; rules: BuiltRule[]; fileName: string; command: string };

const METRIC_RE = /^[a-zA-Z_:][a-zA-Z0-9_:]*$/;
const NUMBER_RE = /^\d+(?:\.\d+)?$/;
const ALERT_NAME_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;

const escapeLabel = (v: string) => v.replace(/\\/g, "\\\\").replace(/"/g, '\\"');

/** `{job="api", status=~"5.."}` from pairs; empty values are left out, and so are the braces if nothing is left. */
function selector(...pairs: [string, string, string][]): string {
  const parts = pairs.filter(([, , v]) => v !== "").map(([k, op, v]) => `${k}${op}"${escapeLabel(v)}"`);
  return parts.length ? `{${parts.join(", ")}}` : "";
}

/** `{namespace="prod", reason="X"}`: an optional namespace filter in front of fixed matchers. */
function nsSelector(ns: string, ...matchers: string[]): string {
  const parts = [...(ns ? [`namespace="${escapeLabel(ns)}"`] : []), ...matchers];
  return parts.length ? `{${parts.join(", ")}}` : "";
}

/** A percentage as a fraction, without float noise: 90 → "0.9", 3 → "0.03". */
export function percentToFraction(percent: string): string {
  return String(Number((Number(percent) / 100).toPrecision(6)));
}

const UNIT_WORDS: Record<string, string> = { s: "second", m: "minute", h: "hour", d: "day", w: "week", y: "year" };

/** "15m" → "15 minutes", "1h" → "1 hour"; a duration with more than one unit is returned as written. */
export function durationWords(duration: string): string {
  const m = /^(\d+)([smhdwy])$/.exec(duration.trim());
  if (!m) return duration.trim();
  const n = Number(m[1]);
  return `${n} ${UNIT_WORDS[m[2]]}${n === 1 ? "" : "s"}`;
}

/** Error budget as a fraction, without float noise: 99.9 → "0.001". */
export function errorBudget(sloPercent: number): string {
  return String(Number(((100 - sloPercent) / 100).toPrecision(6)));
}

function rulesFor(t: TemplateDef, v: Record<string, string>, name: string, forDuration: string, severity: string): BuiltRule[] {
  const base = { alert: name, for: forDuration, severity };
  const fsFilter: [string, string, string] = ["fstype", "!~", "tmpfs|overlay"];
  // " for 15 minutes", or nothing when the rule has no for:
  const forWords = forDuration ? ` for ${durationWords(forDuration)}` : "";
  const ns = v.namespace ?? "";
  const who = "{{ $labels.namespace }}/{{ $labels.pod }} ({{ $labels.container }})";
  switch (t.id) {
    case "error-rate": {
      const all = selector(["job", "=", v.job]);
      const errors = selector(["job", "=", v.job], [v.status, "=~", "5.."]);
      return [
        {
          ...base,
          expr: [
            "(",
            `  sum by (job) (rate(${v.metric}${errors}[${v.window}]))`,
            "/",
            `  sum by (job) (rate(${v.metric}${all}[${v.window}]))`,
            `) * 100 > ${v.threshold}`,
          ].join("\n"),
          summary: "High error rate on {{ $labels.job }}",
          description: `{{ $value | humanize }}% of requests to {{ $labels.job }} returned a 5xx status over the last ${v.window} (threshold ${v.threshold}%).`,
        },
      ];
    }
    case "latency": {
      const metric = v.metric.replace(/_bucket$/, "");
      const pct = `p${Math.round(Number(v.quantile) * 100)}`;
      return [
        {
          ...base,
          expr: `histogram_quantile(${v.quantile}, sum by (job, le) (rate(${metric}_bucket${selector(["job", "=", v.job])}[${v.window}]))) > ${v.threshold}`,
          summary: `High ${pct} latency on {{ $labels.job }}`,
          description: `${pct} latency for {{ $labels.job }} is {{ $value | humanizeDuration }} (threshold ${v.threshold}s).`,
        },
      ];
    }
    case "target-down":
      return [
        {
          ...base,
          expr: `up${selector(["job", "=", v.job])} == 0`,
          summary: "{{ $labels.job }} target {{ $labels.instance }} is down",
          description: `Prometheus could not scrape {{ $labels.instance }} (job {{ $labels.job }}) for ${forDuration || "the last scrape"}.`,
        },
      ];
    case "disk-filling": {
      const sel = selector(["job", "=", v.job], fsFilter);
      return [
        {
          ...base,
          expr: [`predict_linear(node_filesystem_avail_bytes${sel}[${v.lookback}], ${v.hours} * 3600) < 0`, "and", `node_filesystem_readonly${sel} == 0`].join("\n"),
          summary: "Disk on {{ $labels.instance }} is filling up",
          description: `{{ $labels.mountpoint }} on {{ $labels.instance }} will run out of space within ${v.hours} hours at the rate of the last ${v.lookback}.`,
        },
      ];
    }
    case "disk-free": {
      const sel = selector(["job", "=", v.job], fsFilter);
      return [
        {
          ...base,
          expr: `node_filesystem_avail_bytes${sel} / node_filesystem_size_bytes${sel} * 100 < ${v.threshold}`,
          summary: "Low disk space on {{ $labels.instance }}",
          description: `{{ $labels.mountpoint }} on {{ $labels.instance }} has {{ $value | humanize }}% free (threshold ${v.threshold}%).`,
        },
      ];
    }
    case "memory": {
      const sel = selector(["job", "=", v.job]);
      return [
        {
          ...base,
          expr: `(1 - node_memory_MemAvailable_bytes${sel} / node_memory_MemTotal_bytes${sel}) * 100 > ${v.threshold}`,
          summary: "High memory use on {{ $labels.instance }}",
          description: `{{ $labels.instance }} is using {{ $value | humanize }}% of its memory (threshold ${v.threshold}%).`,
        },
      ];
    }
    case "pod-restarts":
      return [
        {
          ...base,
          expr: `increase(kube_pod_container_status_restarts_total${selector(["namespace", "=", v.namespace])}[${v.window}]) > ${v.threshold}`,
          summary: "{{ $labels.namespace }}/{{ $labels.pod }} keeps restarting",
          description: `Container {{ $labels.container }} in {{ $labels.namespace }}/{{ $labels.pod }} restarted {{ $value | humanize }} times in ${v.window}.`,
        },
      ];
    case "cert-expiry":
      return [
        {
          ...base,
          expr: `(probe_ssl_earliest_cert_expiry${selector(["job", "=", v.job])} - time()) / 86400 < ${v.days}`,
          summary: "Certificate for {{ $labels.instance }} expires soon",
          description: "The certificate for {{ $labels.instance }} expires in {{ $value | humanize }} days.",
        },
      ];
    case "slo-burn": {
      const budget = errorBudget(Number(v.slo));
      const all = selector(["job", "=", v.job]);
      const errors = selector(["job", "=", v.job], [v.status, "=~", "5.."]);
      const ratio = (w: string) => `sum(rate(${v.metric}${errors}[${w}])) / sum(rate(${v.metric}${all}[${w}]))`;
      const burn = (rate: string, long: string, short: string) =>
        [`(${ratio(long)}) > (${rate} * ${budget})`, "and", `(${ratio(short)}) > (${rate} * ${budget})`].join("\n");
      const service = v.job || "The service";
      return [
        {
          alert: "ErrorBudgetBurnFast",
          for: "2m",
          severity: "critical",
          expr: burn("14.4", "1h", "5m"),
          summary: `${service} is burning its error budget fast`,
          description: `Errors over the last hour are using the ${v.slo}% SLO's error budget 14.4 times faster than allowed: at this rate 2% of a 30-day budget is gone in an hour.`,
        },
        {
          alert: "ErrorBudgetBurnSlow",
          for: "15m",
          severity: "critical",
          expr: burn("6", "6h", "30m"),
          summary: `${service} is burning its error budget`,
          description: `Errors over the last 6 hours are using the ${v.slo}% SLO's error budget 6 times faster than allowed: at this rate 5% of a 30-day budget is gone in 6 hours.`,
        },
        {
          alert: "ErrorBudgetBurnGradual",
          for: "1h",
          severity: "warning",
          expr: burn("1", "3d", "6h"),
          summary: `${service} is using its error budget faster than it lasts`,
          description: `Errors over the last 3 days are using the ${v.slo}% SLO's error budget faster than allowed: at this rate 10% of a 30-day budget is gone in 3 days, and the budget will not last the month. Open a ticket rather than paging.`,
        },
      ];
    }
    case "crash-looping":
      return [
        {
          ...base,
          expr: `max_over_time(kube_pod_container_status_waiting_reason${nsSelector(ns, 'reason="CrashLoopBackOff"')}[5m]) >= 1`,
          summary: `${who} is crash looping`,
          description: `The container has been restarting in a loop${forWords}. Check kubectl logs --previous.`,
        },
      ];
    case "oom-killed":
      return [
        {
          ...base,
          expr: [
            `(kube_pod_container_status_last_terminated_reason${nsSelector(ns, 'reason="OOMKilled"')} == 1)`,
            "and on (namespace, pod, container)",
            `(increase(kube_pod_container_status_restarts_total${nsSelector(ns)}[${v.window}]) > 0)`,
          ].join("\n"),
          summary: `${who} was OOMKilled`,
          description: `The container used more memory than its limit and was killed in the last ${durationWords(v.window)}.`,
        },
      ];
    case "pod-not-ready":
      return [
        {
          ...base,
          expr: `sum by (namespace, pod) (kube_pod_status_phase${nsSelector(ns, 'phase=~"Pending|Unknown"')}) > 0`,
          summary: `{{ $labels.namespace }}/{{ $labels.pod }} has not been ready${forWords}`,
          description: "The pod is stuck in Pending or Unknown. kubectl describe pod shows why.",
        },
      ];
    case "deployment-replicas":
      return [
        {
          ...base,
          expr: `kube_deployment_spec_replicas${nsSelector(ns)} > kube_deployment_status_replicas_available${nsSelector(ns)}`,
          summary: "{{ $labels.namespace }}/{{ $labels.deployment }} is missing replicas",
          description: `Fewer replicas are available than the Deployment asks for${forWords ? `,${forWords}` : ""}.`,
        },
      ];
    case "hpa-maxed": {
      const sel = nsSelector(ns);
      return [
        {
          ...base,
          expr: [
            `(kube_horizontalpodautoscaler_status_current_replicas${sel} == kube_horizontalpodautoscaler_spec_max_replicas${sel})`,
            "and on (namespace, horizontalpodautoscaler)",
            `(kube_horizontalpodautoscaler_spec_max_replicas${sel} != kube_horizontalpodautoscaler_spec_min_replicas${sel})`,
          ].join("\n"),
          summary: "{{ $labels.namespace }}/{{ $labels.horizontalpodautoscaler }} is at its maximum replicas",
          description: `The autoscaler has been at its maximum${forWords} and cannot add more pods.`,
        },
      ];
    }
    case "job-failed":
      return [
        {
          ...base,
          expr: `kube_job_failed${nsSelector(ns, 'condition="true"')} > 0`,
          summary: "Job {{ $labels.namespace }}/{{ $labels.job_name }} failed",
          description: "Delete the Job once you have read its logs, or the alert keeps firing.",
        },
      ];
    case "container-memory":
      return [
        {
          ...base,
          expr: [
            `max by (namespace, pod, container) (container_memory_working_set_bytes${nsSelector(ns, 'container!=""', 'image!=""')})`,
            "/ on (namespace, pod, container)",
            `max by (namespace, pod, container) (kube_pod_container_resource_limits${nsSelector(ns, 'resource="memory"')})`,
            `> ${percentToFraction(v.threshold)}`,
          ].join("\n"),
          summary: `${who} is above ${v.threshold}% of its memory limit`,
          description: "At the limit the container is OOMKilled. Raise the limit or find out why memory keeps growing.",
        },
      ];
    case "cpu-throttling": {
      const sel = nsSelector(ns, 'container!=""');
      return [
        {
          ...base,
          expr: [
            `sum by (namespace, pod, container) (increase(container_cpu_cfs_throttled_periods_total${sel}[${v.window}]))`,
            "/ on (namespace, pod, container)",
            `sum by (namespace, pod, container) (increase(container_cpu_cfs_periods_total${sel}[${v.window}]))`,
            `> ${percentToFraction(v.threshold)}`,
          ].join("\n"),
          summary: `${who} is throttled in over ${v.threshold}% of CPU periods`,
          description: "The container keeps hitting its CPU limit, which shows up as slow responses rather than errors.",
        },
      ];
    }
    case "node-not-ready":
      return [
        {
          ...base,
          expr: 'kube_node_status_condition{condition="Ready", status="true"} == 0',
          summary: "Node {{ $labels.node }} is not ready",
          description: `The node has not reported Ready${forWords}.`,
        },
      ];
    case "node-pressure":
      return [
        {
          ...base,
          expr: 'kube_node_status_condition{condition=~"MemoryPressure|DiskPressure|PIDPressure", status="true"} == 1',
          summary: "Node {{ $labels.node }} reports {{ $labels.condition }}",
          description: "The kubelet starts evicting pods from this node if the pressure continues.",
        },
      ];
    case "pv-free": {
      const sel = nsSelector(ns);
      return [
        {
          ...base,
          expr: `kubelet_volume_stats_available_bytes${sel} / kubelet_volume_stats_capacity_bytes${sel} < ${percentToFraction(v.threshold)}`,
          summary: `Volume {{ $labels.namespace }}/{{ $labels.persistentvolumeclaim }} has less than ${v.threshold}% free`,
          description: "The application on this volume will start failing writes very soon.",
        },
      ];
    }
    case "pv-filling": {
      const sel = nsSelector(ns);
      const days = `${v.days} ${v.days === "1" ? "day" : "days"}`;
      return [
        {
          ...base,
          expr: [
            `(kubelet_volume_stats_available_bytes${sel} / kubelet_volume_stats_capacity_bytes${sel} < ${percentToFraction(v.threshold)})`,
            `and predict_linear(kubelet_volume_stats_available_bytes${sel}[${v.lookback}], ${v.days} * 24 * 3600) < 0`,
          ].join("\n"),
          summary: `Volume {{ $labels.namespace }}/{{ $labels.persistentvolumeclaim }} will be full within ${days}`,
          description: `Less than ${v.threshold}% is free and the trend over the last ${durationWords(v.lookback)} runs out within ${days}.`,
        },
      ];
    }
    case "watchdog":
      return [
        {
          ...base,
          expr: "vector(1)",
          summary: "Always firing, to prove the alerting pipeline works",
          description: "Route this to a dead man's switch. If it stops arriving, Prometheus or Alertmanager is down.",
        },
      ];
  }
}

/** Build a rule file from the chosen templates. Every input is validated first. */
export function buildRules(input: BuildInput): BuildResult {
  const errors: string[] = [];
  const groupName = input.groupName.trim();
  if (!groupName) errors.push("Give the rule group a name.");
  if (input.alerts.length === 0) errors.push("Pick at least one alert.");
  const runbookBase = (input.runbookBase ?? "").trim().replace(/\/+$/, "");
  if (runbookBase && !/^https?:\/\/\S+$/.test(runbookBase)) errors.push("The runbook URL should start with http:// or https://.");

  const rules: BuiltRule[] = [];
  for (const choice of input.alerts) {
    const t = getTemplate(choice.template);
    if (!t) {
      errors.push(`Unknown alert template: ${choice.template}.`);
      continue;
    }
    const v: Record<string, string> = {};
    for (const f of t.fields) {
      const value = (choice.values?.[f.key] ?? f.default).trim();
      v[f.key] = value;
      const where = `${t.label}: ${f.label}`;
      if (value === "") {
        if (!f.optional) errors.push(`${where} is empty.`);
        continue;
      }
      if (f.kind === "metric" && !METRIC_RE.test(value)) errors.push(`${where} is not a valid metric or label name.`);
      if (f.kind === "number" && !NUMBER_RE.test(value)) errors.push(`${where} should be a number.`);
      if (f.kind === "duration" && !parseDuration(value)) errors.push(`${where} should be a duration such as 5m or 1h.`);
      if (f.kind === "select" && f.options && !f.options.includes(value)) errors.push(`${where} should be one of ${f.options.join(", ")}.`);
      if (f.kind === "text" && /[\u0000-\u001f]/.test(value)) errors.push(`${where} contains a control character.`);
    }
    if (t.id === "slo-burn" && NUMBER_RE.test(v.slo) && !(Number(v.slo) > 0 && Number(v.slo) < 100))
      errors.push("SLO error budget burn: the SLO target should be between 0 and 100, for example 99.9.");

    if (t.fixedRules) {
      rules.push(...rulesFor(t, v, t.alertName, "", ""));
      continue;
    }
    const name = (choice.alertName ?? t.alertName).trim();
    const forDuration = (choice.forDuration ?? t.defaultFor).trim();
    const severity = (choice.severity ?? t.defaultSeverity).trim();
    if (!ALERT_NAME_RE.test(name)) errors.push(`${t.label}: the alert name should use letters, digits and underscores only.`);
    if (forDuration !== "" && parseDuration(forDuration) === null) errors.push(`${t.label}: "for" should be a duration such as 5m.`);
    if (!/^[A-Za-z][A-Za-z0-9_-]*$/.test(severity)) errors.push(`${t.label}: the severity should be a single word such as warning.`);
    rules.push(...rulesFor(t, v, name, forDuration, severity));
  }

  const seen = new Set<string>();
  for (const r of rules) {
    if (seen.has(r.alert)) errors.push(`Two alerts are called ${r.alert}. Give each one its own name.`);
    seen.add(r.alert);
  }
  if (errors.length) return { errors: [...new Set(errors)] };

  const ruleObjects: PlainMap[] = rules.map((r) => {
    const out: PlainMap = { alert: r.alert, expr: r.expr };
    if (r.for) out.for = r.for;
    out.labels = { severity: r.severity };
    const annotations: PlainMap = { summary: r.summary, description: r.description };
    if (runbookBase) annotations.runbook_url = `${runbookBase}/${r.alert}`;
    out.annotations = annotations;
    return out;
  });
  const groups: Plain = [{ name: groupName, rules: ruleObjects }];

  if (input.format === "crd") {
    const name = (input.crdName ?? "").trim() || groupName.toLowerCase().replace(/[^a-z0-9.-]+/g, "-").replace(/^[-.]+|[-.]+$/g, "") || "alerts";
    const ns = (input.crdNamespace ?? "").trim();
    const { labels, errors: labelErrors } = parseLabelList(input.crdLabels ?? "");
    const crdErrors = [...labelErrors];
    if (!isDnsSubdomain(name)) crdErrors.push("The resource name should use lowercase letters, digits, dashes and dots, starting and ending with a letter or digit.");
    if (ns && !isNamespaceName(ns)) crdErrors.push("The namespace should use lowercase letters, digits and dashes, starting and ending with a letter or digit, 63 characters at most.");
    if (crdErrors.length) return { errors: crdErrors };
    const metadata: PlainMap = { name };
    if (ns) metadata.namespace = ns;
    if (Object.keys(labels).length) metadata.labels = labels;
    return {
      rules,
      fileName: `${name}.yaml`,
      command: `kubectl apply -f ${name}.yaml`,
      yaml: toYaml({ apiVersion: "monitoring.coreos.com/v1", kind: "PrometheusRule", metadata, spec: { groups } }),
    };
  }
  return { rules, fileName: "alerts.yml", command: "promtool check rules alerts.yml", yaml: toYaml({ groups }) };
}

/* ------------------------------------------------------------------ */
/* Expression analysis                                                 */
/* ------------------------------------------------------------------ */

export interface ExprIssue {
  id: string;
  severity: Severity;
  title: string;
  detail: string;
  fix?: string;
}

/** Strings become "" and comments go, so label values and comments are never read as PromQL. */
export function stripPromql(expr: string): string {
  return expr
    .replace(/"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'|`[^`]*`/g, '""')
    .replace(/#.*$/gm, "");
}

/** True for an expression that is exactly vector(1): an always-firing heartbeat such as Watchdog. */
export function isHeartbeat(expr: string): boolean {
  return /^\s*vector\s*\(\s*1\s*\)\s*$/.test(stripPromql(expr));
}

/** Every call to one of `names`, with its argument text (balanced parentheses). */
function calls(expr: string, names: string[]): { name: string; args: string }[] {
  const out: { name: string; args: string }[] = [];
  const re = new RegExp(`\\b(${names.join("|")})\\s*\\(`, "g");
  let m: RegExpExecArray | null;
  while ((m = re.exec(expr))) {
    let depth = 1;
    let i = re.lastIndex;
    for (; i < expr.length && depth > 0; i++) {
      if (expr[i] === "(") depth++;
      else if (expr[i] === ")") depth--;
    }
    out.push({ name: m[1], args: expr.slice(re.lastIndex, depth === 0 ? i - 1 : i) });
  }
  return out;
}

/** Split at top-level commas. */
function splitArgs(args: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < args.length; i++) {
    const c = args[i];
    if (c === "(" || c === "[" || c === "{") depth++;
    else if (c === ")" || c === "]" || c === "}") depth--;
    else if (c === "," && depth === 0) {
      parts.push(args.slice(start, i));
      start = i + 1;
    }
  }
  parts.push(args.slice(start));
  return parts.map((p) => p.trim());
}

const COUNTER_SUFFIX = /_(total|count|sum|bucket)$/;
const GAUGE_SUFFIX = /(_bytes|_ratio|_percent|_percentage|_celsius|_temperature|_info|_size|_ready|_available|_capacity|_limit)$/;

/** Checks on one PromQL expression. `scrapeMs` is the scrape interval the ranges are compared with. */
export function analyzeExpr(expr: string, kind: "alert" | "record", scrapeMs: number, scrapeLabel: string): ExprIssue[] {
  const issues: ExprIssue[] = [];
  const clean = stripPromql(expr);

  let depth = 0;
  let unbalanced = false;
  for (const c of clean) {
    if (c === "(") depth++;
    else if (c === ")" && --depth < 0) unbalanced = true;
  }
  if (unbalanced || depth !== 0) {
    issues.push({
      id: "parens",
      severity: "high",
      title: "Parentheses do not balance",
      detail: "Prometheus will refuse to load this rule. Count the opening and closing brackets in the expression.",
    });
    return issues;
  }

  // rate(), irate() and increase(): range length and counter-looking input
  const rateMetrics: string[] = [];
  for (const call of calls(clean, ["rate", "irate", "increase"])) {
    const ranges = [...call.args.matchAll(/\[([^\]:]+)(?::[^\]]*)?\]/g)];
    const range = ranges.at(-1)?.[1]?.trim();
    const ms = range ? parseDuration(range) : null;
    if (range && ms === null) {
      issues.push({ id: "bad-range", severity: "high", title: `[${range}] is not a valid duration`, detail: "Use a duration such as 5m or 1h." });
    } else if (ms !== null) {
      if (ms < 2 * scrapeMs) {
        issues.push({
          id: "short-range",
          severity: "high",
          title: `${call.name}() over [${range}] can return nothing`,
          detail: `${call.name}() needs at least two samples inside its range. With a ${scrapeLabel} scrape interval, a [${range}] range often holds one sample or none, so the result has gaps and the alert can miss. A common rule of thumb is at least four times the scrape interval.`,
          fix: `${call.name}(...[${formatMs(4 * scrapeMs)}])`,
        });
      } else if (ms < 4 * scrapeMs) {
        issues.push({
          id: "tight-range",
          severity: "low",
          title: `${call.name}() over [${range}] is tight for a ${scrapeLabel} scrape interval`,
          detail: `A common rule of thumb is a range of at least four times the scrape interval, so one missed scrape does not leave the rate with too few samples.`,
          fix: `${call.name}(...[${formatMs(4 * scrapeMs)}])`,
        });
      }
    }
    const metric = /^([a-zA-Z_:][a-zA-Z0-9_:]*)\s*(?:\{|\[)/.exec(call.args.trim())?.[1];
    if (metric) {
      rateMetrics.push(metric);
      if (!COUNTER_SUFFIX.test(metric) && (GAUGE_SUFFIX.test(metric) || metric === "up")) {
        issues.push({
          id: "rate-on-gauge",
          severity: "low",
          title: `${metric} looks like a gauge, not a counter`,
          detail: `${call.name}() is meant for counters, which only go up (their names usually end in _total). Applied to a gauge it treats every drop as a reset and gives misleading numbers. If ${metric} is a gauge, use delta(), deriv() or the value itself.`,
        });
      }
    }
    if (call.name === "irate" && kind === "alert") {
      issues.push({
        id: "irate",
        severity: "medium",
        title: "irate() in an alert",
        detail: "irate() looks only at the last two samples in the range, so it jumps around and alerts on it flap. rate() averages over the whole range, which is what an alert needs.",
        fix: "rate(...)",
      });
    }
  }

  // histogram_quantile(): the le label must survive aggregation
  for (const call of calls(clean, ["histogram_quantile"])) {
    const [q, inner = ""] = splitArgs(call.args);
    if (q && NUMBER_RE.test(q) && Number(q) > 1) {
      issues.push({
        id: "bad-quantile",
        severity: "high",
        title: `histogram_quantile(${q}, ...) asks for a quantile above 1`,
        detail: "The first argument is a fraction between 0 and 1: 0.95 for the 95th percentile.",
      });
    }
    if (/^(sum|avg|max|min|count)\b/.test(inner)) {
      const grouping = /\b(by|without)\s*\(([^)]*)\)/.exec(inner);
      const labels = grouping ? grouping[2].split(",").map((l) => l.trim()) : [];
      const dropsLe = !grouping || (grouping[1] === "by" && !labels.includes("le")) || (grouping[1] === "without" && labels.includes("le"));
      if (dropsLe) {
        issues.push({
          id: "quantile-no-le",
          severity: "high",
          title: "histogram_quantile() loses the le label",
          detail: "The aggregation inside histogram_quantile() removes the le (bucket boundary) label, so there are no buckets left to compute a percentile from and the expression returns nothing. The alert can never fire.",
          fix: "histogram_quantile(0.95, sum by (le) (rate(..._bucket[5m])))",
        });
      }
    }
  }

  if (kind === "alert") {
    const flat = clean.replace(/\{[^{}]*\}/g, "").replace(/\[[^\]]*\]/g, "");
    const hasComparison = /(==|!=|>=|<=|>|<)/.test(flat);
    const usesAbsent = /\babsent(_over_time)?\s*\(/.test(flat);
    if (!hasComparison && !usesAbsent && !isHeartbeat(expr)) {
      issues.push({
        id: "no-comparison",
        severity: "medium",
        title: "No comparison in the expression",
        detail: "An alert fires for every series its expression returns. Without a comparison such as > 0.05 this one fires whenever the metric exists, which is all the time.",
        fix: "<expression> > <threshold>",
      });
    }
    if (/(==|!=|>=|<=|>|<)\s*bool\b/.test(flat)) {
      issues.push({
        id: "bool",
        severity: "medium",
        title: "Comparison with bool always returns a value",
        detail: "A comparison with the bool modifier returns 0 or 1 for every series instead of filtering, so the alert fires all the time. Remove bool in alert expressions.",
      });
    }
    // A ratio of the same counter is between 0 and 1; comparing it with > 5 likely means a missing * 100.
    const sameMetricTwice = rateMetrics.some((m, i) => rateMetrics.indexOf(m) !== i);
    const tail = /(>=|>)\s*\(?\s*(\d+(?:\.\d+)?)\s*\)?\s*$/.exec(flat.trim());
    if (sameMetricTwice && flat.includes("/") && !/\*\s*100\b|\b100\s*\*/.test(flat) && tail && Number(tail[2]) > 1) {
      issues.push({
        id: "ratio-over-one",
        severity: "medium",
        title: `Likely never fires: a 0–1 ratio compared with > ${tail[2]}`,
        detail: `This divides one rate of the same metric by another, which gives a fraction between 0 and 1. It can never be above ${tail[2]}. Multiply by 100 to compare with a percentage, or compare with ${Number(tail[2]) / 100}.`,
        fix: `(<ratio>) * 100 > ${tail[2]}`,
      });
    }
  }
  // The same problem twice in one expression (both sides of a ratio) is reported once.
  return issues.filter((issue, i) => issues.findIndex((other) => other.id === issue.id && other.title === issue.title) === i);
}

function formatMs(ms: number): string {
  const units: [number, string][] = [[86_400_000, "d"], [3_600_000, "h"], [60_000, "m"], [1000, "s"]];
  for (const [size, unit] of units) if (ms % size === 0) return `${ms / size}${unit}`;
  return `${ms}ms`;
}

/* ------------------------------------------------------------------ */
/* Rule file checker                                                   */
/* ------------------------------------------------------------------ */

export interface Finding extends ExprIssue {
  /** Alert or record name, or the group name for group-level findings. */
  rule: string;
  group: string;
  line?: number;
}

export interface CheckResult {
  groups: number;
  alerts: number;
  records: number;
  findings: Finding[];
  passed: string[];
}

function entryOf(n: YNode | undefined, key: string) {
  return n?.kind === "map" ? n.entries.find((e) => e.key === key) : undefined;
}
function get(n: YNode | undefined, ...keys: string[]): YNode | undefined {
  let cur = n;
  for (const k of keys) cur = entryOf(cur, k)?.value;
  return cur;
}
function str(n: YNode | undefined): string | undefined {
  return n?.kind === "scalar" && n.value !== null ? n.value : undefined;
}
function items(n: YNode | undefined): YNode[] {
  return n?.kind === "seq" ? n.items : [];
}

const ORDER: Record<Severity, number> = { high: 0, medium: 1, low: 2 };

/** Check a Prometheus rule file, or one or more PrometheusRule resources. */
export function checkRules(text: string, scrapeInterval = "1m"): { error: string } | CheckResult {
  if (!text.trim()) return { error: "Paste a rule file to check." };
  const scrapeMs = parseDuration(scrapeInterval);
  if (!scrapeMs) return { error: "The scrape interval should be a duration such as 15s, 30s or 1m." };

  let parsed: ReturnType<typeof parseYamlDocuments>;
  try {
    parsed = parseYamlDocuments(text);
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Could not read the YAML." };
  }
  if (parsed.tabLine !== undefined) return { error: `Line ${parsed.tabLine} is indented with a tab. YAML only allows spaces.` };

  // A plain rule file has groups at the top; a PrometheusRule has them under spec.
  const groupLists: { groups: YNode[]; line: number }[] = [];
  for (const doc of parsed.docs) {
    const top = get(doc.node, "groups");
    const spec = get(doc.node, "spec", "groups");
    if (top) groupLists.push({ groups: items(top), line: top.line });
    else if (spec) groupLists.push({ groups: items(spec), line: spec.line });
  }
  if (groupLists.length === 0) {
    return { error: "No rule groups found. Paste a Prometheus rule file that starts with groups:, or a PrometheusRule resource." };
  }

  const findings: Finding[] = [];
  let groupCount = 0;
  let alertCount = 0;
  let recordCount = 0;
  const tally = { noFor: 0, noSeverity: 0, noAnnotations: 0, shortRange: 0 };
  const heartbeats: string[] = [];

  for (const list of groupLists) {
    const seenGroups = new Set<string>();
    for (const g of list.groups) {
      groupCount++;
      const gName = str(get(g, "name")) ?? "";
      const gLine = g.line;
      const add = (f: Omit<Finding, "group">) => findings.push({ ...f, group: gName || "(unnamed group)" });

      if (!gName) add({ id: "group-name", severity: "high", rule: "(group)", line: gLine, title: "Group has no name", detail: "Every rule group needs a name. Prometheus will not load the file without one." });
      else if (seenGroups.has(gName))
        add({ id: "group-dup", severity: "high", rule: gName, line: gLine, title: `Two groups are called ${gName}`, detail: "Group names must be unique within a file. Prometheus will refuse to load it." });
      seenGroups.add(gName);

      const interval = str(get(g, "interval"));
      if (interval !== undefined && parseDuration(interval) === null)
        add({ id: "bad-duration", severity: "high", rule: gName, line: get(g, "interval")?.line, title: `interval: ${interval} is not a valid duration`, detail: "Use a duration such as 30s or 1m." });

      const rules = items(get(g, "rules"));
      if (rules.length === 0) add({ id: "empty-group", severity: "low", rule: gName || "(group)", line: gLine, title: "Group has no rules", detail: "An empty group does nothing. Remove it or add rules." });

      const seenAlerts = new Map<string, string>();
      for (const r of rules) {
        const alert = str(get(r, "alert"));
        const record = str(get(r, "record"));
        const expr = str(get(r, "expr"));
        const name = alert ?? record ?? "(unnamed rule)";
        const line = r.line;
        const ruleAdd = (f: Omit<Finding, "group" | "rule">) => add({ ...f, rule: name });

        if (alert !== undefined && record !== undefined) {
          ruleAdd({ id: "both", severity: "high", line, title: "Rule has both alert and record", detail: "A rule is either an alerting rule (alert:) or a recording rule (record:), not both." });
          continue;
        }
        if (alert === undefined && record === undefined) {
          ruleAdd({ id: "neither", severity: "high", line, title: "Rule has neither alert nor record", detail: "Each rule needs alert: (to fire an alert) or record: (to save the result as a new series)." });
          continue;
        }
        if (!expr) {
          ruleAdd({ id: "no-expr", severity: "high", line, title: "Rule has no expr", detail: "Every rule needs a PromQL expression in expr:." });
          continue;
        }

        const labels = get(r, "labels");
        const annotations = get(r, "annotations");
        const forNode = get(r, "for");
        const forValue = str(forNode);

        // Templates in labels and annotations
        for (const [where, node] of [["labels", labels], ["annotations", annotations]] as const) {
          if (node?.kind !== "map") continue;
          for (const e of node.entries) {
            const value = str(e.value) ?? "";
            const opens = (value.match(/\{\{/g) ?? []).length;
            const closes = (value.match(/\}\}/g) ?? []).length;
            if (opens !== closes) {
              ruleAdd({ id: "template", severity: "high", line: e.line, title: `Unbalanced {{ }} in ${where}.${e.key}`, detail: "Each {{ needs a matching }}. promtool check rules fails on template errors, and so does Prometheus when it loads the file." });
            }
            if (where === "labels" && /\$value/.test(value)) {
              ruleAdd({
                id: "value-in-label",
                severity: "medium",
                line: e.line,
                title: `labels.${e.key} uses $value`,
                detail: "Labels identify an alert. When a label changes with the value, every evaluation creates a new alert and the old one resolves, so notifications repeat. Put $value in an annotation instead.",
              });
            }
          }
        }

        const scrapeLabel = scrapeInterval.trim();
        for (const issue of analyzeExpr(expr, alert !== undefined ? "alert" : "record", scrapeMs, scrapeLabel)) {
          if (issue.id === "short-range" || issue.id === "tight-range") tally.shortRange++;
          ruleAdd({ ...issue, line: get(r, "expr")?.line ?? line });
        }

        const keepFiring = str(get(r, "keep_firing_for"));
        if (keepFiring !== undefined && parseDuration(keepFiring) === null)
          ruleAdd({ id: "bad-duration", severity: "high", line: get(r, "keep_firing_for")?.line, title: `keep_firing_for: ${keepFiring} is not a valid duration`, detail: "Use a duration such as 5m." });

        if (record !== undefined) {
          recordCount++;
          if (!/^[a-zA-Z_:][a-zA-Z0-9_:]*$/.test(record))
            ruleAdd({ id: "record-name", severity: "high", line, title: `${record} is not a valid metric name`, detail: "Recording rule names become metric names: letters, digits, underscores and colons, not starting with a digit. The convention is level:metric:operations, for example job:http_requests:rate5m." });
          if (forNode) ruleAdd({ id: "record-for", severity: "high", line: forNode.line, title: "Recording rule has for:", detail: "for: only applies to alerting rules. Prometheus refuses to load a recording rule that has it." });
          if (annotations) ruleAdd({ id: "record-annotations", severity: "high", line: annotations.line, title: "Recording rule has annotations", detail: "Annotations only apply to alerting rules. Prometheus refuses to load a recording rule that has them." });
          continue;
        }

        alertCount++;
        const severity = str(get(labels, "severity"));
        const labelKey = JSON.stringify(labels?.kind === "map" ? labels.entries.map((e) => [e.key, str(e.value)]) : []);
        if (seenAlerts.get(name) === labelKey)
          ruleAdd({ id: "alert-dup", severity: "low", line, title: `${name} appears twice with the same labels`, detail: "Two rules with the same name and labels produce alerts that cannot be told apart. Reusing a name is fine when the severity differs (a warning and a critical version); otherwise rename one." });
        seenAlerts.set(name, labelKey);

        const heartbeat = isHeartbeat(expr);
        if (heartbeat) heartbeats.push(name);
        if (forValue !== undefined && parseDuration(forValue) === null) {
          ruleAdd({ id: "bad-duration", severity: "high", line: forNode?.line, title: `for: ${forValue} is not a valid duration`, detail: "Use a duration such as 5m. Prometheus will refuse to load the file." });
        } else if (!heartbeat && (forValue === undefined || parseDuration(forValue) === 0)) {
          tally.noFor++;
          ruleAdd({
            id: "no-for",
            severity: "medium",
            line: forNode?.line ?? line,
            title: forValue === undefined ? "No for: duration" : `for: ${forValue} fires at once`,
            detail: "Without a for: duration, the alert fires the first time the expression is true, so one slow scrape or a short spike pages someone. Most alerts should hold for a few minutes first. Leave it out only for alerts that must fire immediately.",
            fix: "for: 5m",
          });
        }

        if (!severity) {
          tally.noSeverity++;
          ruleAdd({ id: "no-severity", severity: "medium", line: labels?.line ?? line, title: "No severity label", detail: "Alertmanager routes alerts by their labels. Without severity it cannot tell a page from a ticket, so every alert goes the same way.", fix: "labels:\n  severity: warning" });
        }

        const summary = str(get(annotations, "summary"));
        const description = str(get(annotations, "description"));
        if (!summary && !description) {
          tally.noAnnotations++;
          ruleAdd({
            id: "no-annotations",
            severity: "medium",
            line: annotations?.line ?? line,
            title: "No summary or description",
            detail: "The person who gets this alert sees only its name and labels. A summary and a description with the affected instance and the current value tell them what is wrong without opening Prometheus.",
            fix: 'annotations:\n  summary: "<what is wrong> on {{ $labels.instance }}"\n  description: "Current value: {{ $value }}"',
          });
        } else if (!summary || !description) {
          tally.noAnnotations++;
          ruleAdd({ id: "partial-annotations", severity: "low", line: annotations?.line ?? line, title: `No ${summary ? "description" : "summary"} annotation`, detail: "Most notification templates show both: a one-line summary and a description with the detail." });
        }
        if (!str(get(annotations, "runbook_url")))
          ruleAdd({ id: "no-runbook", severity: "low", line: annotations?.line ?? line, title: "No runbook_url", detail: "A link to what to do when this fires saves the on-call person time, especially at night.", fix: "annotations:\n  runbook_url: https://runbooks.example.com/" + name });
      }
    }
  }

  findings.sort((a, b) => ORDER[a.severity] - ORDER[b.severity] || (a.line ?? 0) - (b.line ?? 0));

  const passed: string[] = [];
  if (alertCount > 0) {
    if (tally.noFor === 0) passed.push("Every alert waits for a for: duration before firing.");
    if (tally.noSeverity === 0) passed.push("Every alert has a severity label.");
    if (tally.noAnnotations === 0) passed.push("Every alert has a summary and a description.");
  }
  if (alertCount + recordCount > 0 && tally.shortRange === 0 && /\b(rate|irate|increase)\s*\(/.test(text))
    passed.push(`Every rate() and increase() range is at least four times the ${scrapeInterval.trim()} scrape interval.`);
  for (const name of [...new Set(heartbeats)])
    passed.push(`${name} is vector(1), so it is always firing on purpose. Route it to a dead man's switch service, not to people.`);

  return { groups: groupCount, alerts: alertCount, records: recordCount, findings, passed };
}
