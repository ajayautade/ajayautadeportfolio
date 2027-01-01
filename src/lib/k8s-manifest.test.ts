import { describe, expect, it } from "vitest";
import { checkManifest, imageTag, parseYamlDocuments, type CheckResult, type Finding } from "./k8s-manifest";

const yaml = (...lines: string[]) => lines.join("\n");

function ok(text: string): CheckResult {
  const result = checkManifest(text);
  if ("error" in result) throw new Error(`unexpected error: ${result.error}`);
  return result;
}

const errorOf = (text: string) => {
  const r = checkManifest(text);
  return "error" in r ? r.error : null;
};

const byId = (r: CheckResult, id: string): Finding[] => r.findings.filter((f) => f.id === id);
const ids = (r: CheckResult) => [...new Set(r.findings.map((f) => f.id))].sort();
/** 1-based line of the first line containing `needle`. */
const lineOf = (text: string, needle: string) => {
  const i = text.split("\n").findIndex((l) => l.includes(needle));
  if (i === -1) throw new Error(`not found: ${needle}`);
  return i + 1;
};

/** A Deployment that passes every check. */
const CLEAN = yaml(
  "apiVersion: apps/v1", // 1
  "kind: Deployment", // 2
  "metadata:", // 3
  "  name: web", // 4
  "spec:", // 5
  "  replicas: 2", // 6
  "  template:", // 7
  "    spec:", // 8
  "      securityContext:", // 9
  "        runAsNonRoot: true", // 10
  "      containers:", // 11
  "        - name: app", // 12
  "          image: registry.example.com:5000/team/app:1.4.2", // 13
  "          resources:", // 14
  "            requests:", // 15
  "              cpu: 100m", // 16
  "              memory: 128Mi", // 17
  "            limits:", // 18
  "              memory: 128Mi", // 19
  "          readinessProbe:", // 20
  "            httpGet: {path: /ready, port: 8080}", // 21
  "          livenessProbe:", // 22
  "            httpGet: {path: /healthz, port: 8080}", // 23
  "          securityContext:", // 24
  "            allowPrivilegeEscalation: false", // 25
  "          env:", // 26
  "            - name: DB_PASSWORD", // 27
  "              valueFrom:", // 28
  "                secretKeyRef: {name: db, key: password}", // 29
  "            - name: LOG_LEVEL", // 30
  "              value: info # plain values are fine for non-secrets", // 31
  "    metadata: {labels: {app: web}}", // 32, last so the line numbers above stay readable
  "  selector: {matchLabels: {app: web}}", // 33
);

/** CLEAN with one line swapped. */
const swap = (from: string, to: string) => {
  if (!CLEAN.includes(from)) throw new Error(`not in CLEAN: ${from}`);
  return CLEAN.replace(from, to);
};

/** A minimal workload of `kind` whose pod spec is at the right path, with one container. */
function workload(kind: string, container: string[], podExtra: string[] = []) {
  const pod = [...podExtra, "containers:", "  - name: c", ...container.map((l) => `    ${l}`)];
  const at = (indent: number) => pod.map((l) => " ".repeat(indent) + l);
  const head = ["apiVersion: v1", `kind: ${kind}`, "metadata:", "  name: x"];
  if (kind === "Pod") return yaml(...head, "spec:", ...at(2));
  if (kind === "CronJob") return yaml(...head, "spec:", "  schedule: '*/5 * * * *'", "  jobTemplate:", "    spec:", "      template:", "        spec:", ...at(10));
  return yaml(...head, "spec:", "  template:", "    spec:", ...at(6));
}

const SAFE_CONTAINER = [
  "image: app:1.0.0",
  "resources: {requests: {cpu: 100m, memory: 64Mi}, limits: {memory: 64Mi}}",
  "securityContext: {allowPrivilegeEscalation: false, runAsNonRoot: true}",
];

describe("checkManifest: errors", () => {
  it("asks for input when empty", () => {
    expect(errorOf("")).toBe("Paste a Kubernetes manifest.");
    expect(errorOf(" \n \n")).toBe("Paste a Kubernetes manifest.");
  });

  it("reports a document with no kind", () => {
    expect(errorOf(yaml("apiVersion: v1", "metadata:", "  name: x"))).toBe(
      "No Kubernetes object found. Each document needs apiVersion and kind, such as kind: Deployment.",
    );
  });

  it("reports the first tab-indented line", () => {
    expect(errorOf(yaml("apiVersion: v1", "kind: Pod", "spec:", "\tcontainers: []"))).toBe(
      "Line 4 is indented with a tab. YAML allows spaces only.",
    );
  });

  it("ignores tabs on blank lines", () => {
    expect(errorOf(yaml("apiVersion: v1", "\t", "kind: ConfigMap", "metadata:", "  name: x"))).toBeNull();
  });

  it("recognises an unrendered Helm template", () => {
    expect(errorOf(yaml('{{- include "chart.deployment" . }}', "{{- if .Values.enabled }}", "{{- end }}"))).toBe(
      "This looks like a Helm template. Render it first with helm template, then paste the output.",
    );
  });

  it("checks what it can in a partly templated manifest and warns", () => {
    const r = ok(swap("image: registry.example.com:5000/team/app:1.4.2", 'image: "{{ .Values.image }}"'));
    expect(r.warnings[0]).toMatch(/^Template syntax/);
    expect(byId(r, "image-tag")).toEqual([]); // templated values are not judged
  });
});

describe("checkManifest: a clean Deployment", () => {
  it("has no findings and passes every check", () => {
    const r = ok(CLEAN);
    expect(r.findings).toEqual([]);
    expect(r.documents).toBe(1);
    expect(r.workloads).toEqual([{ kind: "Deployment", name: "web", line: 2 }]);
    expect(r.skipped).toEqual([]);
    expect(r.containers).toBe(1);
    expect(r.warnings).toEqual([]);
    expect(r.passed).toEqual([
      "Images are pinned to a version tag or digest",
      "CPU and memory requests and a memory limit are set",
      "Readiness and liveness probes are set",
      "Containers run as non-root",
      "No privileged containers or privilege escalation",
      "No host namespaces or hostPath volumes",
      "No secret-looking env values in plain text",
      "No wrong types, misspelled fields or broken references found",
      "No removed or deprecated API versions",
    ]);
  });
});

describe("imageTag", () => {
  it.each([
    ["nginx", ""],
    ["nginx:latest", "latest"],
    ["nginx:1.27", "1.27"],
    ["registry:5000/app", ""],
    ["registry.example.com:5000/team/app", ""],
    ["registry.example.com:5000/team/app:2.0", "2.0"],
    ["ghcr.io/org/app:v1", "v1"],
  ])("%s → tag %j", (image, tag) => {
    expect(imageTag(image)).toEqual({ tag, digest: false });
  });

  it("treats a digest as pinned, with or without a tag", () => {
    expect(imageTag("app@sha256:abc123")).toEqual({ tag: "", digest: true });
    expect(imageTag("registry:5000/app:latest@sha256:abc123")).toEqual({ tag: "", digest: true });
  });
});

describe("checkManifest: image tags", () => {
  const image = (ref: string) => ok(swap("image: registry.example.com:5000/team/app:1.4.2", `image: ${ref}`));
  const line = lineOf(CLEAN, "image:");

  it("flags an untagged image, including one behind a registry with a port", () => {
    for (const ref of ["nginx", "registry:5000/app"]) {
      const f = byId(image(ref), "image-tag");
      expect(f.map((x) => [x.line, x.severity, x.title, x.container])).toEqual([[line, "high", `${ref} has no tag`, "app"]]);
    }
  });

  it("flags :latest", () => {
    const f = byId(image("nginx:latest"), "image-tag");
    expect(f.map((x) => x.title)).toEqual(["nginx:latest uses :latest"]);
    expect(f[0].fix).toContain("image: nginx:<version>");
  });

  it("accepts a version tag or a digest", () => {
    for (const ref of ["nginx:1.27", "registry:5000/app:3", "app@sha256:0123abcd", "app:latest@sha256:0123abcd"]) {
      expect(byId(image(ref), "image-tag")).toEqual([]);
    }
  });

  it("skips image values with shell-style variables", () => {
    expect(byId(image("app:$TAG"), "image-tag")).toEqual([]);
  });
});

describe("checkManifest: resources", () => {
  const resources = (...lines: string[]) =>
    ok(
      CLEAN.replace(
        yaml(
          "          resources:",
          "            requests:",
          "              cpu: 100m",
          "              memory: 128Mi",
          "            limits:",
          "              memory: 128Mi",
        ),
        lines.join("\n"),
      ),
    );

  it("flags a container with no requests or limits at the container's line", () => {
    const r = resources();
    expect(byId(r, "no-resources").map((f) => [f.line, f.severity])).toEqual([[12, "medium"]]);
    expect(byId(r, "no-requests")).toEqual([]);
    expect(r.passed).not.toContain("CPU and memory requests and a memory limit are set");
  });

  it("flags a missing memory request and memory limit", () => {
    const r = resources("          resources:", "            requests:", "              cpu: 100m");
    expect(byId(r, "no-requests").map((f) => [f.line, f.title])).toEqual([[14, "No memory request"]]); // the resources: line
    expect(byId(r, "no-memory-limit").map((f) => f.line)).toEqual([14]);
  });

  it("treats a limit as an implied request", () => {
    const r = resources("          resources:", "            limits: {cpu: 500m, memory: 256Mi}");
    expect(ids(r).filter((id) => id.startsWith("no-"))).toEqual([]);
  });

  it("flags only the missing cpu request when memory is set", () => {
    const r = resources("          resources:", "            limits:", "              memory: 256Mi");
    expect(byId(r, "no-requests").map((f) => f.title)).toEqual(["No cpu request"]);
    expect(byId(r, "no-memory-limit")).toEqual([]);
  });

  it("reports the line of resources: when it exists", () => {
    const text = yaml(
      "apiVersion: v1", // 1
      "kind: Pod", // 2
      "metadata: {name: p}", // 3
      "spec:", // 4
      "  containers:", // 5
      "    - name: c", // 6
      "      image: app:1", // 7
      "      resources:", // 8
      "        requests: {cpu: 1}", // 9
    );
    expect(byId(ok(text), "no-requests").map((f) => f.line)).toEqual([8]);
  });
});

describe("checkManifest: probes", () => {
  it("flags missing readiness (medium) and liveness (low) on long-running workloads", () => {
    for (const kind of ["Deployment", "StatefulSet", "DaemonSet", "ReplicaSet", "Pod"]) {
      const r = ok(workload(kind, SAFE_CONTAINER));
      expect(byId(r, "no-readiness").map((f) => f.severity)).toEqual(["medium"]);
      expect(byId(r, "no-liveness").map((f) => f.severity)).toEqual(["low"]);
      expect(r.workloads[0].kind).toBe(kind);
    }
  });

  it("skips probes for Jobs, CronJobs and run-once Pods", () => {
    const cases = [
      workload("Job", SAFE_CONTAINER, ["restartPolicy: Never"]),
      workload("CronJob", SAFE_CONTAINER, ["restartPolicy: OnFailure"]),
      workload("Pod", SAFE_CONTAINER, ["restartPolicy: Never"]),
      workload("Pod", SAFE_CONTAINER, ["restartPolicy: OnFailure"]),
    ];
    for (const text of cases) {
      const r = ok(text);
      expect(r.containers).toBe(1);
      expect(byId(r, "no-readiness")).toEqual([]);
      expect(byId(r, "no-liveness")).toEqual([]);
      expect(r.findings).toEqual([]);
      // With no long-running containers the probe check is not claimed as passed either.
      expect(r.passed).not.toContain("Readiness and liveness probes are set");
    }
  });

  it("finds the CronJob's containers under jobTemplate", () => {
    const r = ok(workload("CronJob", ["image: app:latest"]));
    expect(byId(r, "image-tag")).toHaveLength(1);
    expect(r.containers).toBe(1);
  });
});

describe("checkManifest: security context", () => {
  const sec = (...lines: string[]) =>
    ok(swap("          securityContext:\n            allowPrivilegeEscalation: false", lines.join("\n")));

  it("flags privileged: true as high, and does not also flag privilege escalation", () => {
    const text = swap("            allowPrivilegeEscalation: false", "            privileged: true");
    const r = ok(text);
    expect(byId(r, "privileged").map((f) => [f.line, f.severity])).toEqual([[lineOf(text, "privileged: true"), "high"]]);
    expect(byId(r, "privilege-escalation")).toEqual([]);
    expect(r.passed).not.toContain("No privileged containers or privilege escalation");
  });

  it("flags allowPrivilegeEscalation when missing or true", () => {
    let r = sec("          securityContext:", "            readOnlyRootFilesystem: true");
    expect(byId(r, "privilege-escalation").map((f) => [f.line, f.severity])).toEqual([[24, "medium"]]);
    r = sec("          securityContext:", "            allowPrivilegeEscalation: true");
    expect(byId(r, "privilege-escalation").map((f) => f.line)).toEqual([24]);
    // No securityContext at all: reported at the container's line.
    r = sec();
    expect(byId(r, "privilege-escalation").map((f) => f.line)).toEqual([12]);
  });

  it("flags runAsUser: 0 as high at that line, from the container or the pod", () => {
    let text = swap("            allowPrivilegeEscalation: false", "            allowPrivilegeEscalation: false\n            runAsUser: 0");
    expect(byId(ok(text), "root").map((f) => [f.line, f.severity, f.title])).toEqual([
      [lineOf(text, "runAsUser: 0"), "high", "runAsUser: 0 runs the container as root"],
    ]);
    text = swap("        runAsNonRoot: true", "        runAsUser: 0");
    expect(byId(ok(text), "root").map((f) => [f.line, f.severity])).toEqual([[lineOf(text, "runAsUser: 0"), "high"]]);
  });

  it("flags runAsNonRoot not set as medium, unless a non-zero runAsUser is set", () => {
    let text = swap("      securityContext:\n        runAsNonRoot: true\n", "");
    expect(byId(ok(text), "root").map((f) => [f.severity, f.title])).toEqual([["medium", "runAsNonRoot is not set"]]);
    text = swap("        runAsNonRoot: true", "        runAsUser: 10001");
    expect(byId(ok(text), "root")).toEqual([]);
    text = swap("        runAsNonRoot: true", "        runAsNonRoot: false");
    expect(byId(ok(text), "root").map((f) => f.severity)).toEqual(["medium"]);
  });

  it("lets a container runAsNonRoot override a missing pod setting", () => {
    const text = swap("      securityContext:\n        runAsNonRoot: true\n", "").replace(
      "            allowPrivilegeEscalation: false",
      "            allowPrivilegeEscalation: false\n            runAsNonRoot: true",
    );
    expect(byId(ok(text), "root")).toEqual([]);
  });
});

describe("checkManifest: host access", () => {
  it("flags hostNetwork, hostPID and hostIPC: true at their lines", () => {
    const text = swap("      securityContext:\n", "      hostNetwork: true\n      hostPID: true\n      hostIPC: yes\n      securityContext:\n");
    const r = ok(text);
    expect(byId(r, "host-namespace").map((f) => [f.line, f.severity, f.title])).toEqual([
      [lineOf(text, "hostNetwork"), "high", "hostNetwork: true"],
      [lineOf(text, "hostPID"), "high", "hostPID: true"],
      [lineOf(text, "hostIPC"), "high", "hostIPC: true"],
    ]);
    expect(r.passed).not.toContain("No host namespaces or hostPath volumes");
  });

  it("does not flag hostNetwork: false", () => {
    expect(byId(ok(swap("      securityContext:\n", "      hostNetwork: false\n      securityContext:\n")), "host-namespace")).toEqual([]);
  });

  it("flags hostPath volumes, high for dangerous paths and medium otherwise", () => {
    const paths = ["/var/log", "/var/run/docker.sock", "/run/containerd/containerd.sock", "/", "/etc", "/etc/kubernetes", "/proc", "/var/lib/kubelet/pods", "/etcd-data"];
    const volumes = paths.flatMap((p, i) => [`        - name: v${i}`, "          hostPath:", `            path: ${p}`]);
    const text = swap("      securityContext:\n", ["      volumes:", ...volumes, "      securityContext:", ""].join("\n"));
    const f = byId(ok(text), "host-path");
    expect(f.map((x) => [x.title, x.severity])).toEqual([
      ["hostPath volume v1 (/var/run/docker.sock)", "high"],
      ["hostPath volume v2 (/run/containerd/containerd.sock)", "high"],
      ["hostPath volume v3 (/)", "high"],
      ["hostPath volume v4 (/etc)", "high"],
      ["hostPath volume v5 (/etc/kubernetes)", "high"],
      ["hostPath volume v6 (/proc)", "high"],
      ["hostPath volume v7 (/var/lib/kubelet/pods)", "high"],
      ["hostPath volume v0 (/var/log)", "medium"],
      ["hostPath volume v8 (/etcd-data)", "medium"],
    ]);
    // Each finding points at its hostPath: line.
    expect(f.find((x) => x.title.includes("v0"))!.line).toBe(lineOf(text, "- name: v0") + 1);
  });
});

describe("checkManifest: replicas", () => {
  it("flags replicas: 1 on a Deployment at its line", () => {
    const r = ok(swap("  replicas: 2", "  replicas: 1"));
    expect(byId(r, "single-replica").map((f) => [f.line, f.severity, f.resource])).toEqual([[6, "low", "Deployment/web"]]);
  });

  it("does not flag 2 or more replicas, or an unset count", () => {
    expect(byId(ok(CLEAN), "single-replica")).toEqual([]);
    expect(byId(ok(swap("  replicas: 2\n", "")), "single-replica")).toEqual([]);
  });
});

describe("checkManifest: secrets in env", () => {
  const env = (...lines: string[]) =>
    ok(
      CLEAN.replace(
        yaml("            - name: LOG_LEVEL", "              value: info # plain values are fine for non-secrets"),
        lines.join("\n"),
      ),
    );

  it("flags secret-looking names with plain values, at the value line", () => {
    const r = env(
      "            - name: DB_PASSWORD", // 30
      "              value: hunter2", // 31
      "            - name: API_TOKEN", // 32
      '              value: "abc"', // 33
      "            - name: aws.secret.key", // 34
      "              value: xyz", // 35
    );
    const f = byId(r, "plain-secret");
    expect(f.map((x) => [x.line, x.severity, x.title])).toEqual([
      [31, "high", "DB_PASSWORD is set as a plain value"],
      [33, "high", "API_TOKEN is set as a plain value"],
      [35, "high", "aws.secret.key is set as a plain value"],
    ]);
    expect(f[0].fix).toContain("secretKeyRef");
    expect(r.passed).not.toContain("No secret-looking env values in plain text");
  });

  it("ignores ordinary names, empty values, $(VAR) references and words that only contain KEY", () => {
    const r = env(
      "            - name: LOG_LEVEL",
      "              value: debug",
      "            - name: DB_PASSWORD_FILE_PATH_X",
      "              value: ''",
      "            - name: APP_SECRET",
      "              value: $(OTHER_SECRET)",
      "            - name: KEYCLOAK_URL",
      "              value: https://auth.example.com",
    );
    expect(byId(r, "plain-secret")).toEqual([]);
  });

  it("does not flag settings about a secret: TTLs, URLs, paths, files, IDs and names", () => {
    const r = env(
      "            - name: TOKEN_TTL",
      "              value: '3600'",
      "            - name: TOKEN_URL",
      "              value: https://auth.example.com/token",
      "            - name: TLS_KEY_PATH",
      "              value: /etc/tls/tls.key",
      "            - name: DB_PASSWORD_FILE",
      "              value: /run/secrets/db",
      "            - name: AWS_ACCESS_KEY_ID",
      "              value: AKIAEXAMPLE",
      "            - name: OAUTH_TOKEN_ENDPOINT",
      "              value: https://auth.example.com/oauth/token",
      "            - name: SECRET_NAME",
      "              value: web-secrets",
      "            - name: VAULT_TOKEN_HOST",
      "              value: vault",
    );
    expect(byId(r, "plain-secret")).toEqual([]);
  });

  it("does not flag obvious placeholders and references", () => {
    const r = env(
      "            - name: API_TOKEN",
      "              value: <your-token>",
      "            - name: DB_PASSWORD",
      "              value: ${DB_PASSWORD}",
      "            - name: CLIENT_SECRET",
      "              value: REPLACE_ME",
    );
    expect(byId(r, "plain-secret")).toEqual([]);
  });

  it("still flags real secrets, including names ending in KEY or PASS", () => {
    const r = env(
      "            - name: STRIPE_API_KEY",
      "              value: sk_live_abc",
      "            - name: JWT_PRIVATE_KEY",
      "              value: abc",
      "            - name: DB_PASS",
      "              value: hunter2",
      "            - name: SECRET_KEY_BASE",
      "              value: abc123",
      "            - name: AWS_SECRET_ACCESS_KEY",
      "              value: changeme",
    );
    expect(byId(r, "plain-secret").map((f) => f.title.split(" ")[0])).toEqual(["STRIPE_API_KEY", "JWT_PRIVATE_KEY", "DB_PASS", "SECRET_KEY_BASE", "AWS_SECRET_ACCESS_KEY"]);
  });
});

describe("checkManifest: selectors", () => {
  const deploy = (kind: string, selector: string[], labels: string[]) =>
    yaml(
      "apiVersion: apps/v1",
      `kind: ${kind}`,
      "metadata:",
      "  name: web",
      "spec:",
      "  selector:", // 6
      ...selector.map((l) => `    ${l}`),
      "  template:",
      "    metadata:",
      "      labels:",
      ...labels.map((l) => `        ${l}`),
      "    spec:",
      "      containers:",
      ...SAFE_CONTAINER.map((l, i) => (i === 0 ? `        - name: c\n          ${l}` : `          ${l}`)),
    );

  it("flags matchLabels that the pod template labels do not match, at the selector", () => {
    for (const kind of ["Deployment", "StatefulSet", "DaemonSet", "ReplicaSet"]) {
      const r = ok(deploy(kind, ["matchLabels:", "  app: web", "  tier: front"], ["app: web-app", "tier: front"]));
      const f = byId(r, "selector-mismatch");
      expect(f.map((x) => [x.severity, x.line, x.resource]), kind).toEqual([["high", 6, `${kind}/web`]]);
      expect(f[0].detail).toMatch(/app: web/);
    }
  });

  it("flags a selector label missing from the template", () => {
    const r = ok(deploy("Deployment", ["matchLabels: {app: web, version: v1}"], ["app: web"]));
    expect(byId(r, "selector-mismatch")).toHaveLength(1);
  });

  it("accepts a selector that is a subset of the template labels", () => {
    const r = ok(deploy("Deployment", ["matchLabels:", "  app: web"], ["app: web", "version: v1"]));
    expect(byId(r, "selector-mismatch")).toEqual([]);
  });

  it("reads matchExpressions", () => {
    const good = ok(
      deploy(
        "Deployment",
        ["matchExpressions:", "  - {key: app, operator: In, values: [web, api]}", "  - {key: canary, operator: DoesNotExist}", "  - {key: tier, operator: Exists}"],
        ["app: web", "tier: front"],
      ),
    );
    expect(byId(good, "selector-mismatch")).toEqual([]);
    const bad = ok(deploy("Deployment", ["matchExpressions:", "  - key: app", "    operator: NotIn", "    values: [web]"], ["app: web"]));
    expect(byId(bad, "selector-mismatch")).toHaveLength(1);
  });

  it("skips templated values and unknown operators", () => {
    const r = ok(
      deploy("Deployment", ["matchLabels:", "  app: '{{ .Values.name }}'", "matchExpressions:", "  - {key: app, operator: Weird}"], ["app: web"]),
    );
    expect(byId(r, "selector-mismatch")).toEqual([]);
  });
});

describe("checkManifest: multiple documents and kinds", () => {
  const text = yaml(
    "# app manifests", // 1
    "apiVersion: v1", // 2
    "kind: Service", // 3
    "metadata:", // 4
    "  name: web", // 5
    "---", // 6
    "apiVersion: v1", // 7
    "kind: ConfigMap", // 8
    "metadata:", // 9
    "  name: web-config", // 10
    "data:", // 11
    "  key: value", // 12
    "--- # the workload", // 13
    "apiVersion: apps/v1", // 14
    "kind: Deployment", // 15
    "metadata:", // 16
    "  name: api", // 17
    "spec:", // 18
    "  replicas: 1", // 19
    "  template:", // 20
    "    spec:", // 21
    "      containers:", // 22
    "        - name: app", // 23
    "          image: api:latest", // 24
  );

  it("counts documents and keeps whole-input line numbers", () => {
    const r = ok(text);
    expect(r.documents).toBe(3);
    expect(r.workloads).toEqual([{ kind: "Deployment", name: "api", line: 15 }]);
    expect(byId(r, "single-replica").map((f) => f.line)).toEqual([19]);
    expect(byId(r, "image-tag").map((f) => f.line)).toEqual([24]);
    expect(byId(r, "no-resources").map((f) => f.line)).toEqual([23]);
    expect(r.findings.every((f) => f.resource === "Deployment/api")).toBe(true);
  });

  it("lists non-workload kinds as not checked", () => {
    expect(ok(text).skipped).toEqual([
      { kind: "Service", name: "web", line: 3 },
      { kind: "ConfigMap", name: "web-config", line: 8 },
    ]);
  });

  it("returns no findings or passes for non-workloads only", () => {
    const r = ok(yaml("apiVersion: v1", "kind: ConfigMap", "metadata:", "  name: c"));
    expect(r).toMatchObject({ documents: 1, workloads: [], containers: 0, findings: [], passed: [], warnings: [] });
    expect(r.skipped).toEqual([{ kind: "ConfigMap", name: "c", line: 2 }]);
  });

  it("reads the items of a List", () => {
    const r = ok(
      yaml(
        "apiVersion: v1",
        "kind: List",
        "items:",
        "  - apiVersion: v1",
        "    kind: Secret",
        "    metadata: {name: s}",
        "  - apiVersion: apps/v1",
        "    kind: Deployment",
        "    metadata: {name: d}",
        "    spec:",
        "      template:",
        "        spec:",
        "          containers:",
        "            - name: c",
        "              image: app",
      ),
    );
    expect(r.workloads.map((w) => `${w.kind}/${w.name}`)).toEqual(["Deployment/d"]);
    expect(r.skipped.map((w) => `${w.kind}/${w.name}`)).toEqual(["Secret/s"]);
    expect(byId(r, "image-tag")).toHaveLength(1);
  });

  it("warns when a workload has no containers", () => {
    const r = ok(yaml("apiVersion: apps/v1", "kind: Deployment", "metadata:", "  name: d", "spec:", "  replicas: 3"));
    expect(r.containers).toBe(0);
    expect(r.warnings).toEqual(["No containers found in the workloads. Check the indentation under spec."]);
    expect(r.passed).toEqual([]);
  });

  it("names init containers and skips resource and probe checks for them", () => {
    const text2 = swap("      containers:\n", "      initContainers:\n        - name: migrate\n          image: migrate:latest\n          securityContext: {allowPrivilegeEscalation: false}\n      containers:\n");
    const r = ok(text2);
    expect(r.containers).toBe(2);
    expect(r.findings.map((f) => [f.id, f.container])).toEqual([["image-tag", "migrate (init)"]]);
  });
});

describe("checkManifest: sorting", () => {
  it("sorts high → medium → low, then by line", () => {
    const r = ok(workload("Deployment", ["image: app", "securityContext: {privileged: true, runAsUser: 0}"], ["hostPID: true"]));
    const order = { high: 0, medium: 1, low: 2 };
    expect(r.findings.length).toBeGreaterThan(3);
    for (let i = 1; i < r.findings.length; i++) {
      const a = r.findings[i - 1];
      const b = r.findings[i];
      expect(order[a.severity] < order[b.severity] || (a.severity === b.severity && (a.line ?? 0) <= (b.line ?? 0))).toBe(true);
    }
  });
});

describe("parseYamlDocuments", () => {
  it("parses block maps, sequences, flow collections and block scalars", () => {
    const { docs } = parseYamlDocuments(
      yaml("a: 1", "b:", "  - x", "  - {k: v, n: [1, 2]}", "c: |", "  line one", "  line two", 'd: "quoted # not a comment"', "e: ~"),
    );
    expect(docs).toHaveLength(1);
    const root = docs[0].node;
    expect(root.kind).toBe("map");
    if (root.kind !== "map") return;
    const get = (k: string) => root.entries.find((e) => e.key === k)!.value;
    expect(get("a")).toMatchObject({ kind: "scalar", value: "1", line: 1 });
    const b = get("b");
    expect(b.kind).toBe("seq");
    if (b.kind === "seq") {
      expect(b.items[0]).toMatchObject({ kind: "scalar", value: "x", line: 3 });
      expect(b.items[1]).toMatchObject({ kind: "map", line: 4 });
    }
    expect(get("c")).toMatchObject({ kind: "scalar", value: "line one\nline two" });
    expect(get("d")).toMatchObject({ kind: "scalar", value: "quoted # not a comment" });
    expect(get("e")).toMatchObject({ kind: "scalar", value: null });
  });

  it("skips empty documents and records where each starts", () => {
    const { docs } = parseYamlDocuments(yaml("---", "", "---", "# only a comment", "---", "a: 1", "...", "---", "b: 2"));
    expect(docs.map((d) => d.line)).toEqual([6, 9]);
  });
});

describe("checkManifest: removed and deprecated API versions", () => {
  const object = (apiVersion: string, kind: string) => yaml(`apiVersion: ${apiVersion}`, `kind: ${kind}`, "metadata:", "  name: x");

  it("flags a removed Deployment apiVersion as high, on the apiVersion line, with the replacement", () => {
    const text = CLEAN.replace("apiVersion: apps/v1", "apiVersion: extensions/v1beta1");
    const [f] = byId(ok(text), "api-removed");
    expect(f).toMatchObject({ severity: "high", line: 1, resource: "Deployment/web" });
    expect(f.title).toBe("extensions/v1beta1 Deployment was removed in Kubernetes 1.16");
    expect(f.detail).toContain("apps/v1");
    expect(f.detail).toContain("spec.selector");
    expect(f.fix).toBe("apiVersion: apps/v1\nkind: Deployment");
    expect(ok(text).passed).not.toContain("No removed or deprecated API versions");
  });

  it.each([
    ["apps/v1beta1", "Deployment", "1.16", "apps/v1"],
    ["apps/v1beta2", "DaemonSet", "1.16", "apps/v1"],
    ["apps/v1beta1", "StatefulSet", "1.16", "apps/v1"],
    ["extensions/v1beta1", "NetworkPolicy", "1.16", "networking.k8s.io/v1"],
    ["extensions/v1beta1", "Ingress", "1.22", "networking.k8s.io/v1"],
    ["networking.k8s.io/v1beta1", "Ingress", "1.22", "networking.k8s.io/v1"],
    ["rbac.authorization.k8s.io/v1beta1", "ClusterRoleBinding", "1.22", "rbac.authorization.k8s.io/v1"],
    ["apiextensions.k8s.io/v1beta1", "CustomResourceDefinition", "1.22", "apiextensions.k8s.io/v1"],
    ["storage.k8s.io/v1beta1", "StorageClass", "1.22", "storage.k8s.io/v1"],
    ["batch/v1beta1", "CronJob", "1.25", "batch/v1"],
    ["policy/v1beta1", "PodDisruptionBudget", "1.25", "policy/v1"],
    ["autoscaling/v2beta1", "HorizontalPodAutoscaler", "1.25", "autoscaling/v2"],
    ["autoscaling/v2beta2", "HorizontalPodAutoscaler", "1.26", "autoscaling/v2"],
    ["storage.k8s.io/v1beta1", "CSIStorageCapacity", "1.27", "storage.k8s.io/v1"],
    ["flowcontrol.apiserver.k8s.io/v1beta2", "FlowSchema", "1.29", "flowcontrol.apiserver.k8s.io/v1"],
    ["flowcontrol.apiserver.k8s.io/v1beta3", "PriorityLevelConfiguration", "1.32", "flowcontrol.apiserver.k8s.io/v1"],
  ])("flags %s %s as removed in %s", (apiVersion, kind, version, replacement) => {
    const [f] = byId(ok(object(apiVersion, kind)), "api-removed");
    expect(f.title).toBe(`${apiVersion} ${kind} was removed in Kubernetes ${version}`);
    expect(f.fix).toBe(`apiVersion: ${replacement}\nkind: ${kind}`);
  });

  it("explains the Ingress v1 field changes", () => {
    const [f] = byId(ok(object("networking.k8s.io/v1beta1", "Ingress")), "api-removed");
    expect(f.detail).toContain("pathType");
    expect(f.detail).toContain("service.port.number");
    expect(f.detail).toContain("defaultBackend");
  });

  it("says PodSecurityPolicy has no replacement and points to Pod Security Admission", () => {
    const [f] = byId(ok(object("policy/v1beta1", "PodSecurityPolicy")), "api-removed");
    expect(f.severity).toBe("high");
    expect(f.title).toBe("PodSecurityPolicy (policy/v1beta1) was removed in Kubernetes 1.25");
    expect(f.detail).toContain("Pod Security Admission");
    expect(f.fix).toContain("pod-security.kubernetes.io/enforce");
    expect(byId(ok(object("extensions/v1beta1", "PodSecurityPolicy")), "api-removed")[0].title).toContain("1.16");
  });

  it("flags v1 Endpoints as deprecated (medium), pointing to EndpointSlice", () => {
    const [f] = byId(ok(object("v1", "Endpoints")), "api-deprecated");
    expect(f).toMatchObject({ severity: "medium", line: 1, resource: "Endpoints/x" });
    expect(f.title).toBe("v1 Endpoints is deprecated since Kubernetes 1.33");
    expect(f.fix).toBe("apiVersion: discovery.k8s.io/v1\nkind: EndpointSlice");
  });

  it("checks objects inside a List", () => {
    const r = ok(yaml("apiVersion: v1", "kind: List", "items:", "  - apiVersion: batch/v1beta1", "    kind: CronJob", "    metadata: {name: c}"));
    expect(byId(r, "api-removed").map((f) => [f.resource, f.line])).toEqual([["CronJob/c", 4]]);
  });

  it("does not flag current versions, or a version that never had that kind", () => {
    for (const [v, k] of [
      ["apps/v1", "Deployment"],
      ["networking.k8s.io/v1", "Ingress"],
      ["policy/v1", "PodDisruptionBudget"],
      ["autoscaling/v2", "HorizontalPodAutoscaler"],
      ["batch/v1", "CronJob"],
      ["discovery.k8s.io/v1", "EndpointSlice"],
      ["v1", "Service"],
      ["apps/v1beta1", "DaemonSet"],
      ["example.com/v1beta1", "Ingress"],
    ])
      expect(ids(ok(object(v, k))).filter((id) => id.startsWith("api-"))).toEqual([]);
  });
});

describe("Services against the workloads in the same text", () => {
  const deployment = (ports = "", ns = "") => `apiVersion: apps/v1
kind: Deployment
metadata:
  name: web${ns}
spec:
  selector:
    matchLabels: {app: web}
  template:
    metadata:
      labels: {app: web, tier: front}
    spec:
      containers:
        - name: web
          image: a:1${ports}
---
`;
  const service = (selector: string, port: string, ns = "") => `apiVersion: v1
kind: Service
metadata:
  name: web${ns}
spec:
  selector: {${selector}}
  ports:
    - port: 80
      targetPort: ${port}`;
  const PORTS = "\n          ports:\n            - {name: http, containerPort: 8080}";
  const of = (text: string) => ok(text).findings.filter((f) => f.id.startsWith("service-")).map((f) => [f.id, f.severity, f.line]);

  it("accepts a match by number, by name, and by some of the labels", () => {
    for (const port of ["8080", "http"]) {
      const r = ok(deployment(PORTS) + service("app: web", port));
      expect(r.findings.filter((f) => f.id.startsWith("service-"))).toEqual([]);
      expect(r.passed).toContain("Services match pods and ports in this text");
    }
  });

  it("flags a wrong value of a label the pods have, with the labels to use", () => {
    const [f] = byId(ok(deployment(PORTS) + service("app: webb", "8080")), "service-selector");
    expect(f).toMatchObject({ severity: "high", line: 23, resource: "Service/web" });
    expect(f.detail).toContain("app: webb");
    expect(f.fix).toContain("app: web\n    tier: front");
  });

  it("only mentions a selector that shares no label, since the pods can be in another file", () => {
    expect(of(deployment(PORTS) + service("run: other", "8080"))).toEqual([["service-selector", "low", 23]]);
  });

  it("flags a port name that does not exist, and a number the container does not list", () => {
    expect(of(deployment(PORTS) + service("app: web", "web"))).toEqual([["service-port", "high", 26]]);
    expect(of(deployment(PORTS) + service("app: web", "9090"))).toEqual([["service-port", "medium", 26]]);
    expect(of(deployment() + service("app: web", "9090"))).toEqual([]);
    expect(of(deployment() + service("app: web", "http"))).toEqual([["service-port", "high", 24]]);
  });

  it("stays quiet with nothing to compare: another namespace, no workload, a template", () => {
    expect(of(deployment(PORTS, "\n  namespace: a") + service("app: x", "1", "\n  namespace: b"))).toEqual([]);
    expect(of(service("app: x", "1"))).toEqual([]);
    expect(of(deployment(PORTS) + service("app: '{{ .Values.app }}'", "8080"))).toEqual([]);
    expect(ok(deployment(PORTS, "\n  namespace: a") + service("app: x", "1")).passed).not.toContain("Services match pods and ports in this text");
  });
});

it("does not pass a Helm template whose containers it cannot see", () => {
  const text = 'apiVersion: apps/v1\nkind: Deployment\nmetadata:\n  name: {{ include "app.fullname" . }}\nspec:\n  replicas: {{ .Values.replicaCount }}';
  expect(checkManifest(text)).toEqual({ error: expect.stringContaining("helm template") });
});
