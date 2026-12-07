import { describe, expect, it } from "vitest";
import {
  analyzeExpr,
  buildRules,
  checkRules,
  errorBudget,
  parseDuration,
  stripPromql,
  TEMPLATES,
  type BuildInput,
  type CheckResult,
  type TemplateId,
} from "./prom-alerts";
import { parsePlainDocuments, isMap } from "./yaml";

const MIN = 60_000;
const ids = (r: CheckResult) => r.findings.map((f) => f.id);
const ok = (text: string, scrape?: string): CheckResult => {
  const r = checkRules(text, scrape);
  if ("error" in r) throw new Error(r.error);
  return r;
};
const exprIds = (expr: string, kind: "alert" | "record" = "alert", scrape = MIN) => analyzeExpr(expr, kind, scrape, "1m").map((i) => i.id);

const allTemplates: TemplateId[] = TEMPLATES.map((t) => t.id);
const buildAll = (extra: Partial<BuildInput> = {}) =>
  buildRules({ groupName: "service-alerts", runbookBase: "https://runbooks.example.com", format: "file", alerts: allTemplates.map((template) => ({ template })), ...extra });

describe("parseDuration", () => {
  it("reads Prometheus durations", () => {
    expect(parseDuration("5m")).toBe(5 * MIN);
    expect(parseDuration("1h30m")).toBe(90 * MIN);
    expect(parseDuration("30s")).toBe(30_000);
    expect(parseDuration("500ms")).toBe(500);
    expect(parseDuration("1d")).toBe(1440 * MIN);
    expect(parseDuration("2w")).toBe(14 * 1440 * MIN);
    expect(parseDuration("0")).toBe(0);
    expect(parseDuration("0s")).toBe(0);
  });

  it("rejects anything else", () => {
    for (const s of ["", "5", "5 m", "m", "1.5h", "5min", "h1", "1m1h", "-5m"]) expect(parseDuration(s), s).toBeNull();
  });
});

describe("errorBudget", () => {
  it("avoids float noise", () => {
    expect(errorBudget(99.9)).toBe("0.001");
    expect(errorBudget(99.95)).toBe("0.0005");
    expect(errorBudget(99)).toBe("0.01");
    expect(errorBudget(99.99)).toBe("0.0001");
  });
});

describe("buildRules", () => {
  it("builds every template into a rule file that reads back", () => {
    const r = buildAll();
    if ("errors" in r) throw new Error(r.errors.join("; "));
    const parsed = parsePlainDocuments(r.yaml);
    if ("error" in parsed) throw new Error(parsed.error);
    const doc = parsed.docs[0];
    expect(isMap(doc)).toBe(true);
    if (!isMap(doc) || !Array.isArray(doc.groups) || !isMap(doc.groups[0])) throw new Error("bad shape");
    const rules = doc.groups[0].rules as Record<string, unknown>[];
    // One rule per template, two for the SLO burn pair
    expect(rules).toHaveLength(TEMPLATES.length + 1);
    expect(rules.map((x) => x.alert)).toEqual(r.rules.map((x) => x.alert));
    // Expressions and templated annotations survive the YAML round trip unchanged
    rules.forEach((rule, i) => {
      expect(rule.expr).toBe(r.rules[i].expr);
      expect((rule.annotations as Record<string, string>).summary).toBe(r.rules[i].summary);
      expect((rule.annotations as Record<string, string>).description).toBe(r.rules[i].description);
    });
  });

  it("writes output its own checker has nothing against", () => {
    const r = buildAll();
    if ("errors" in r) throw new Error(r.errors.join("; "));
    const check = ok(r.yaml);
    expect(check.findings).toEqual([]);
    expect(check.alerts).toBe(TEMPLATES.length + 1);
  });

  it("leaves runbook_url out when no base URL is given, and the checker notes it", () => {
    const r = buildAll({ runbookBase: "" });
    if ("errors" in r) throw new Error(r.errors.join("; "));
    expect(r.yaml).not.toContain("runbook_url");
    const check = ok(r.yaml);
    expect(new Set(ids(check))).toEqual(new Set(["no-runbook"]));
  });

  it("appends the alert name to the runbook base", () => {
    const r = buildRules({ groupName: "g", runbookBase: "https://wiki.example.com/runbooks/", format: "file", alerts: [{ template: "target-down" }] });
    if ("errors" in r) throw new Error(r.errors.join("; "));
    expect(r.yaml).toContain("runbook_url: https://wiki.example.com/runbooks/TargetDown");
  });

  it("writes the expected PromQL", () => {
    const r = buildRules({
      groupName: "g",
      format: "file",
      alerts: [
        { template: "error-rate", values: { job: "checkout", threshold: "2" } },
        { template: "latency", values: { quantile: "0.99", metric: "rpc_latency_seconds_bucket", threshold: "1" } },
        { template: "target-down", values: { job: "" } },
        { template: "pod-restarts", values: { namespace: "prod" } },
      ],
    });
    if ("errors" in r) throw new Error(r.errors.join("; "));
    const [err, lat, down, restarts] = r.rules;
    expect(err.expr).toBe(
      [
        "(",
        '  sum by (job) (rate(http_requests_total{job="checkout", status=~"5.."}[5m]))',
        "/",
        '  sum by (job) (rate(http_requests_total{job="checkout"}[5m]))',
        ") * 100 > 2",
      ].join("\n"),
    );
    expect(lat.expr).toBe('histogram_quantile(0.99, sum by (job, le) (rate(rpc_latency_seconds_bucket{job="api"}[5m]))) > 1');
    expect(lat.summary).toBe("High p99 latency on {{ $labels.job }}");
    expect(down.expr).toBe("up == 0");
    expect(restarts.expr).toBe('increase(kube_pod_container_status_restarts_total{namespace="prod"}[15m]) > 3');
  });

  it("writes the SLO burn-rate pair from the SLO target", () => {
    const r = buildRules({ groupName: "slo", format: "file", alerts: [{ template: "slo-burn", values: { slo: "99.5" } }] });
    if ("errors" in r) throw new Error(r.errors.join("; "));
    expect(r.rules.map((x) => [x.alert, x.severity, x.for])).toEqual([
      ["ErrorBudgetBurnFast", "critical", "2m"],
      ["ErrorBudgetBurnSlow", "warning", "15m"],
    ]);
    expect(r.rules[0].expr).toContain("> (14.4 * 0.005)");
    expect(r.rules[0].expr).toContain("[1h]");
    expect(r.rules[0].expr).toContain("[5m]");
    expect(r.rules[1].expr).toContain("> (6 * 0.005)");
    expect(r.rules[1].expr).toContain("[6h]");
    expect(r.rules[1].expr).toContain("[30m]");
  });

  it("escapes quotes in label values", () => {
    const r = buildRules({ groupName: "g", format: "file", alerts: [{ template: "target-down", values: { job: 'we"ird' } }] });
    if ("errors" in r) throw new Error(r.errors.join("; "));
    expect(r.rules[0].expr).toBe('up{job="we\\"ird"} == 0');
    const parsed = parsePlainDocuments(r.yaml);
    expect("error" in parsed).toBe(false);
  });

  it("writes a PrometheusRule resource", () => {
    const r = buildRules({ groupName: "My Service Alerts", format: "crd", alerts: [{ template: "memory" }] });
    if ("errors" in r) throw new Error(r.errors.join("; "));
    expect(r.yaml.startsWith("apiVersion: monitoring.coreos.com/v1\nkind: PrometheusRule\nmetadata:\n  name: my-service-alerts\nspec:\n  groups:\n")).toBe(true);
    expect(r.command).toBe("kubectl apply -f my-service-alerts.yaml");
    expect(ok(r.yaml).alerts).toBe(1);
  });

  it("uses the chosen name, for and severity", () => {
    const r = buildRules({ groupName: "g", format: "file", alerts: [{ template: "memory", alertName: "NodeMemoryHigh", forDuration: "30m", severity: "info" }] });
    if ("errors" in r) throw new Error(r.errors.join("; "));
    expect(r.yaml).toContain("alert: NodeMemoryHigh");
    expect(r.yaml).toContain("for: 30m");
    expect(r.yaml).toContain("severity: info");
  });

  it("validates its inputs", () => {
    const bad = buildRules({
      groupName: " ",
      runbookBase: "runbooks.example.com",
      format: "file",
      alerts: [
        { template: "error-rate", values: { metric: "http requests", threshold: "five", window: "5 minutes" } },
        { template: "memory", alertName: "Bad Name", forDuration: "soon", severity: "" },
        { template: "slo-burn", values: { slo: "100" } },
        { template: "latency", values: { quantile: "0.42" } },
      ],
    });
    expect("errors" in bad).toBe(true);
    if (!("errors" in bad)) return;
    const text = bad.errors.join("\n");
    expect(text).toContain("group a name");
    expect(text).toContain("runbook URL");
    expect(text).toContain("Request counter is not a valid metric");
    expect(text).toContain("Error rate above should be a number");
    expect(text).toContain("Rate window should be a duration");
    expect(text).toContain("alert name should use letters");
    expect(text).toContain('"for" should be a duration');
    expect(text).toContain("severity should be a single word");
    expect(text).toContain("SLO target should be between 0 and 100");
    expect(text).toContain("Percentile should be one of");
  });

  it("rejects an empty selection and duplicate names", () => {
    expect(buildRules({ groupName: "g", format: "file", alerts: [] })).toEqual({ errors: ["Pick at least one alert."] });
    const dup = buildRules({ groupName: "g", format: "file", alerts: [{ template: "memory" }, { template: "memory" }] });
    expect("errors" in dup && dup.errors.some((e) => e.includes("Two alerts are called HighMemoryUsage"))).toBe(true);
  });
});

describe("analyzeExpr", () => {
  it("ignores text inside strings and comments", () => {
    expect(stripPromql('up{job="a>b"} # > 1\n')).toBe('up{job=""} \n');
    expect(exprIds('up{job="x == 1"}')).toContain("no-comparison");
  });

  it("flags short and tight rate ranges against the scrape interval", () => {
    expect(exprIds("rate(http_requests_total[1m]) > 1")).toContain("short-range");
    expect(exprIds("rate(http_requests_total[2m]) > 1")).toContain("tight-range");
    expect(exprIds("rate(http_requests_total[4m]) > 1")).toEqual([]);
    expect(exprIds("rate(http_requests_total[1m]) > 1", "alert", 15_000)).toEqual([]);
    expect(exprIds("increase(x_total[30s]) > 1")).toContain("short-range");
    expect(exprIds("rate(x_total[5x]) > 1")).toContain("bad-range");
  });

  it("reports the same problem once per expression", () => {
    expect(exprIds("sum(rate(x_total[1m])) / sum(rate(x_total[1m])) * 100 > 5")).toEqual(["short-range"]);
  });

  it("reads the range of a subquery", () => {
    expect(exprIds("max_over_time(rate(x_total[5m])[1h:1m]) > 1")).toEqual([]);
    expect(exprIds("rate(sum(x_total)[1m:15s]) > 1")).toContain("short-range");
  });

  it("flags rate() on gauges as a likely mistake, never on counters", () => {
    expect(exprIds("rate(node_memory_MemAvailable_bytes[5m]) > 1")).toContain("rate-on-gauge");
    expect(exprIds("rate(up[5m]) > 1")).toContain("rate-on-gauge");
    expect(exprIds("rate(node_network_receive_bytes_total[5m]) > 1")).toEqual([]);
    expect(exprIds("rate(http_request_duration_seconds_bucket[5m]) > 1")).toEqual([]);
    expect(exprIds("rate(my_custom_thing[5m]) > 1")).toEqual([]);
  });

  it("flags irate in alerts but not in recording rules", () => {
    expect(exprIds("irate(x_total[5m]) > 1")).toContain("irate");
    expect(exprIds("irate(x_total[5m])", "record")).toEqual([]);
  });

  it("flags expressions with no comparison, except absent()", () => {
    expect(exprIds("sum(rate(x_total[5m]))")).toContain("no-comparison");
    expect(exprIds('absent(up{job="api"})')).toEqual([]);
    expect(exprIds("absent_over_time(up[10m])")).toEqual([]);
    expect(exprIds("sum(rate(x_total[5m]))", "record")).toEqual([]);
  });

  it("flags comparisons with bool", () => {
    expect(exprIds("up == bool 0")).toContain("bool");
  });

  it("flags a 0–1 ratio compared with a whole percentage", () => {
    const ratio = 'sum(rate(http_requests_total{code=~"5.."}[5m])) / sum(rate(http_requests_total[5m]))';
    expect(exprIds(`${ratio} > 5`)).toContain("ratio-over-one");
    expect(exprIds(`${ratio} > 0.05`)).not.toContain("ratio-over-one");
    expect(exprIds(`(${ratio}) * 100 > 5`)).not.toContain("ratio-over-one");
    expect(exprIds(`100 * ${ratio} > 5`)).not.toContain("ratio-over-one");
    // Different metrics can have any ratio (bytes per request), so no claim is made
    expect(exprIds("sum(rate(bytes_total[5m])) / sum(rate(requests_total[5m])) > 5000")).not.toContain("ratio-over-one");
  });

  it("checks that histogram_quantile keeps le", () => {
    expect(exprIds("histogram_quantile(0.95, sum by (le) (rate(x_bucket[5m]))) > 1")).toEqual([]);
    expect(exprIds("histogram_quantile(0.95, sum(rate(x_bucket[5m])) by (job, le)) > 1")).toEqual([]);
    expect(exprIds("histogram_quantile(0.95, rate(x_bucket[5m])) > 1")).toEqual([]);
    expect(exprIds("histogram_quantile(0.95, sum by (job) (rate(x_bucket[5m]))) > 1")).toContain("quantile-no-le");
    expect(exprIds("histogram_quantile(0.95, sum(rate(x_bucket[5m]))) > 1")).toContain("quantile-no-le");
    expect(exprIds("histogram_quantile(0.95, sum without (le) (rate(x_bucket[5m]))) > 1")).toContain("quantile-no-le");
    expect(exprIds("histogram_quantile(95, sum by (le) (rate(x_bucket[5m]))) > 1")).toContain("bad-quantile");
  });

  it("stops at unbalanced parentheses", () => {
    expect(exprIds("sum(rate(x_total[5m]) > 1")).toEqual(["parens"]);
    expect(exprIds("sum(x)) > 1")).toEqual(["parens"]);
  });
});

const GOOD = `groups:
  - name: api
    rules:
      - alert: HighErrorRate
        expr: |
          sum(rate(http_requests_total{status=~"5.."}[5m])) / sum(rate(http_requests_total[5m])) > 0.05
        for: 10m
        labels:
          severity: critical
        annotations:
          summary: "High error rate on {{ $labels.job }}"
          description: "{{ $value | humanizePercentage }} of requests failed."
          runbook_url: https://runbooks.example.com/HighErrorRate
      - record: job:http_requests:rate5m
        expr: sum by (job) (rate(http_requests_total[5m]))
`;

describe("checkRules", () => {
  it("passes a clean file and says what it checked", () => {
    const r = ok(GOOD);
    expect(r.findings).toEqual([]);
    expect([r.groups, r.alerts, r.records]).toEqual([1, 1, 1]);
    expect(r.passed).toEqual([
      "Every alert waits for a for: duration before firing.",
      "Every alert has a severity label.",
      "Every alert has a summary and a description.",
      "Every rate() and increase() range is at least four times the 1m scrape interval.",
    ]);
  });

  it("flags a bare alert", () => {
    const r = ok(`groups:
- name: g
  rules:
  - alert: Down
    expr: up == 0
`);
    expect(ids(r).sort()).toEqual(["no-annotations", "no-for", "no-runbook", "no-severity"]);
    expect(r.findings[0].severity).toBe("medium");
    expect(r.findings.every((f) => f.rule === "Down" && f.group === "g")).toBe(true);
    expect(r.passed).toEqual([]);
  });

  it("treats for: 0s as firing at once", () => {
    const r = ok("groups:\n- name: g\n  rules:\n  - alert: A\n    expr: up == 0\n    for: 0s\n    labels: {severity: page}\n    annotations: {summary: s, description: d, runbook_url: http://x}\n");
    expect(ids(r)).toEqual(["no-for"]);
    expect(r.findings[0].title).toBe("for: 0s fires at once");
  });

  it("reports line numbers", () => {
    const r = ok(`groups:
- name: g
  rules:
  - alert: A
    expr: rate(x_total[30s]) > 1
    for: 5m
    labels:
      severity: warning
    annotations:
      summary: s
      description: d
      runbook_url: https://x
`);
    expect(r.findings).toHaveLength(1);
    expect(r.findings[0]).toMatchObject({ id: "short-range", line: 5, severity: "high" });
  });

  it("uses the scrape interval it is given", () => {
    const text = GOOD.replace(/\[5m\]/g, "[1m]");
    expect(ids(ok(text, "1m"))).toContain("short-range");
    expect(ids(ok(text, "15s"))).toEqual([]);
    expect(checkRules(text, "soon")).toEqual({ error: "The scrape interval should be a duration such as 15s, 30s or 1m." });
  });

  it("finds broken templates and $value in labels", () => {
    const r = ok(`groups:
- name: g
  rules:
  - alert: A
    expr: up == 0
    for: 5m
    labels:
      severity: warning
      value: "{{ $value }}"
    annotations:
      summary: "{{ $labels.instance is down"
      description: d
      runbook_url: https://x
`);
    expect(ids(r)).toEqual(["template", "value-in-label"]);
    expect(r.findings[0].line).toBe(11);
  });

  it("checks recording rules for alert-only fields and names", () => {
    const r = ok(`groups:
- name: g
  rules:
  - record: 1bad-name
    expr: sum(x)
    for: 5m
    annotations:
      summary: no
`);
    expect(ids(r).sort()).toEqual(["record-annotations", "record-for", "record-name"]);
    expect(r.records).toBe(1);
  });

  it("checks group structure and invalid durations", () => {
    const r = ok(`groups:
- name: g
  interval: 1 minute
  rules:
  - alert: A
    expr: up == 0
    for: five minutes
    keep_firing_for: 2x
    labels: {severity: warning}
    annotations: {summary: s, description: d, runbook_url: https://x}
  - alert: B
    record: B
    expr: up
  - expr: up
  - alert: C
- name: g
  rules: []
- rules:
  - record: r
    expr: up
`);
    const found = ids(r);
    for (const id of ["bad-duration", "both", "neither", "no-expr", "group-dup", "empty-group", "group-name"]) expect(found, id).toContain(id);
    expect(found.filter((x) => x === "bad-duration")).toHaveLength(3);
  });

  it("allows the same alert name with different severities, but not twice the same", () => {
    const rule = (sev: string, thr: string) =>
      `  - alert: HighLatency\n    expr: x > ${thr}\n    for: 5m\n    labels: {severity: ${sev}}\n    annotations: {summary: s, description: d, runbook_url: https://x}\n`;
    expect(ids(ok(`groups:\n- name: g\n  rules:\n${rule("warning", "1")}${rule("critical", "2")}`))).toEqual([]);
    expect(ids(ok(`groups:\n- name: g\n  rules:\n${rule("warning", "1")}${rule("warning", "2")}`))).toEqual(["alert-dup"]);
  });

  it("reads PrometheusRule resources, including several in one stream", () => {
    const crd = (name: string) => `apiVersion: monitoring.coreos.com/v1
kind: PrometheusRule
metadata:
  name: ${name}
spec:
  groups:
  - name: ${name}
    rules:
    - alert: ${name}Down
      expr: up == 0
`;
    const r = ok(`${crd("a")}---\n${crd("b")}`);
    expect(r.groups).toBe(2);
    expect(r.alerts).toBe(2);
    expect(r.findings.filter((f) => f.id === "no-for")).toHaveLength(2);
  });

  it("sorts findings by severity, then line", () => {
    const r = ok(`groups:
- name: g
  rules:
  - alert: A
    expr: up
  - alert: B
    expr: histogram_quantile(0.9, sum(rate(x_bucket[5m]))) > 1
`);
    const order = { high: 0, medium: 1, low: 2 };
    for (let i = 1; i < r.findings.length; i++) {
      const [a, b] = [r.findings[i - 1], r.findings[i]];
      expect(order[a.severity] < order[b.severity] || (order[a.severity] === order[b.severity] && (a.line ?? 0) <= (b.line ?? 0))).toBe(true);
    }
    expect(r.findings[0].id).toBe("quantile-no-le");
  });

  it("explains input it cannot use", () => {
    expect(checkRules("")).toEqual({ error: "Paste a rule file to check." });
    expect(checkRules("apiVersion: v1\nkind: ConfigMap\n")).toHaveProperty("error");
    expect(checkRules("groups:\n\t- name: g\n")).toEqual({ error: "Line 2 is indented with a tab. YAML only allows spaces." });
  });
});
