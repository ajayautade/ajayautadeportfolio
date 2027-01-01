import { describe, expect, it } from "vitest";
import {
  chartNameFrom,
  convertToHelm,
  halveCpu,
  halveMemory,
  restoreTypes,
  splitImage,
  valuesKey,
  valuesRef,
  type HelmResult,
} from "./k8s-helm";
import { isMap, parsePlainDocuments, toYaml, type Plain, type PlainMap } from "./yaml";

const APP = `apiVersion: v1
kind: Namespace
metadata:
  name: shop
---
apiVersion: apps/v1
kind: Deployment
metadata:
  name: web-app
  namespace: shop
  labels:
    app: web-app
    app.kubernetes.io/name: web-app
spec:
  replicas: 3
  selector:
    matchLabels:
      app: web-app
  template:
    metadata:
      labels:
        app: web-app
    spec:
      serviceAccountName: web-app
      containers:
        - name: web
          image: ghcr.io/acme/web:1.4.2
          imagePullPolicy: IfNotPresent
          ports:
            - containerPort: 8080
          env:
            - name: LOG_LEVEL
              value: info
            - name: PORT
              value: "8080"
            - name: DB_PASSWORD
              value: hunter2
            - name: API_TOKEN
              valueFrom:
                secretKeyRef:
                  name: web-secrets
                  key: api-token
          envFrom:
            - configMapRef:
                name: web-config
          resources:
            requests:
              cpu: 100m
              memory: 256Mi
            limits:
              memory: 512Mi
---
apiVersion: v1
kind: Service
metadata:
  name: web-app
  namespace: shop
spec:
  selector:
    app: web-app
  ports:
    - port: 80
      targetPort: 8080
---
apiVersion: networking.k8s.io/v1
kind: Ingress
metadata:
  name: web-app
  namespace: shop
spec:
  ingressClassName: nginx
  tls:
    - hosts: ["shop.example.com"]
      secretName: web-tls
  rules:
    - host: shop.example.com
      http:
        paths:
          - path: /
            pathType: Prefix
            backend:
              service:
                name: web-app
                port:
                  number: 80
---
apiVersion: v1
kind: ConfigMap
metadata:
  name: web-config
  namespace: shop
data:
  FEATURE_X: "true"
  RETRIES: "3"
---
apiVersion: v1
kind: Secret
metadata:
  name: web-secrets
  namespace: shop
type: Opaque
stringData:
  api-token: s3cr3t
---
apiVersion: v1
kind: ServiceAccount
metadata:
  name: web-app
  namespace: shop
`;

function ok(text: string, opts?: { chartName?: string }): HelmResult {
  const r = convertToHelm(text, opts);
  if ("error" in r) throw new Error(r.error);
  return r;
}

const file = (r: HelmResult, path: string) => {
  const f = r.files.find((x) => x.path === path);
  if (!f) throw new Error(`no ${path} in ${r.files.map((x) => x.path).join(", ")}`);
  return f.content;
};

const parseValues = (text: string): PlainMap => {
  const p = parsePlainDocuments(text);
  if ("error" in p) throw new Error(p.error);
  return (p.docs[0] ?? {}) as PlainMap;
};

/* A small stand-in for `helm template`, covering exactly the constructs the converter writes. */
function lookup(values: PlainMap, ref: string): Plain | undefined {
  const m = /^\(index \.Values((?:\.[A-Za-z_][A-Za-z0-9_]*)*) ((?:"[^"]*" ?)+)\)$/.exec(ref);
  let path: string[];
  if (m) path = [...m[1].split(".").filter(Boolean), ...[...m[2].matchAll(/"([^"]*)"/g)].map((x) => x[1])];
  else if (ref.startsWith(".Values.")) path = ref.slice(".Values.".length).split(".");
  else throw new Error(`unknown ref ${ref}`);
  let cur: Plain | undefined = values;
  for (const seg of path) cur = isMap(cur) ? cur[seg] : undefined;
  return cur;
}

function render(template: string, values: PlainMap, chart: string): string {
  const lines: string[] = [];
  const stack: boolean[] = [];
  for (const line of template.replace(/\n$/, "").split("\n")) {
    const ifm = /^\s*\{\{- if (not )?(\S+) \}\}$/.exec(line);
    if (ifm) {
      const cond = lookup(values, ifm[2]);
      const truthy = !!cond && cond !== "false";
      stack.push(ifm[1] ? !truthy : truthy);
      continue;
    }
    if (line.trim() === "{{- end }}") {
      stack.pop();
      continue;
    }
    if (stack.includes(false)) continue;
    const ty = /^\s*\{\{- toYaml (\S+|\(index [^)]*\)) \| nindent (\d+) \}\}$/.exec(line);
    if (ty) {
      const v = lookup(values, ty[1]) ?? null;
      lines.push(...toYaml(v).replace(/\n$/, "").split("\n").map((l) => " ".repeat(Number(ty[2])) + l));
      continue;
    }
    const lab = new RegExp(`^\\s*\\{\\{- include "${chart}\\.labels" \\. \\| nindent (\\d+) \\}\\}$`).exec(line);
    if (lab) {
      const pad = " ".repeat(Number(lab[1]));
      lines.push(`${pad}helm.sh/chart: ${chart}-0.1.0`, `${pad}app.kubernetes.io/instance: rel`, `${pad}app.kubernetes.io/managed-by: Helm`);
      continue;
    }
    lines.push(
      line
        .replaceAll(`{{ include "${chart}.fullname" . }}`, `rel-${chart}`)
        .replaceAll("{{ .Release.Namespace }}", "prod")
        .replace(/\{\{ index (\S+) (\d+) \| quote \}\}/g, (_, ref, i) => JSON.stringify(String((lookup(values, ref) as Plain[])[Number(i)])))
        .replace(/\{\{ (\S+|\(index [^)]*\)) \| quote \}\}/g, (_, ref) => JSON.stringify(String(lookup(values, ref) ?? "")))
        .replace(/\{\{ (\.Values\S*) \}\}/g, (_, ref) => String(lookup(values, ref))),
    );
  }
  expect(lines.join("\n"), "unrendered template syntax").not.toMatch(/\{\{|\}\}/);
  return lines.join("\n") + "\n";
}

function renderAll(r: HelmResult, valuesText = file(r, "values.yaml")): PlainMap[] {
  const values = parseValues(valuesText);
  return r.files
    .filter((f) => f.path.startsWith("templates/") && f.path.endsWith(".yaml"))
    .map((f) => {
      const out = render(f.content, values, r.chartName);
      if (out.trim() === "") return null;
      const p = parsePlainDocuments(out);
      if ("error" in p) throw new Error(`${f.path}: ${p.error}\n${out}`);
      return p.docs[0] as PlainMap;
    })
    .filter((d): d is PlainMap => d !== null);
}

const byKind = (docs: PlainMap[], kind: string) => docs.find((d) => d.kind === kind)!;
const get = (v: Plain | undefined, ...path: (string | number)[]): Plain | undefined => {
  let cur = v;
  for (const seg of path) cur = typeof seg === "number" ? (Array.isArray(cur) ? cur[seg] : undefined) : isMap(cur) ? cur[seg] : undefined;
  return cur;
};

describe("k8s-helm: helpers", () => {
  it("makes values keys safe for Go templates", () => {
    expect(valuesKey("web-app")).toBe("webApp");
    expect(valuesKey("web.v2")).toBe("webV2");
    expect(valuesKey("2fa")).toBe("app2fa");
    expect(valuesKey("API_Server")).toBe("aPIServer");
    expect(valuesKey("---")).toBe("app");
  });

  it("makes valid chart names", () => {
    expect(chartNameFrom("Web App!")).toBe("web-app");
    expect(chartNameFrom("9lives")).toBe("lives");
    expect(chartNameFrom("")).toBe("my-chart");
  });

  it("writes values references, falling back to index for odd keys", () => {
    expect(valuesRef(["web", "image", "tag"])).toBe(".Values.web.image.tag");
    expect(valuesRef(["web", "env", "MY-VAR"])).toBe('(index .Values.web.env "MY-VAR")');
  });

  it("splits images, keeping registry ports and digests", () => {
    expect(splitImage("nginx")).toEqual({ repository: "nginx", tag: "" });
    expect(splitImage("nginx:1.27")).toEqual({ repository: "nginx", tag: "1.27" });
    expect(splitImage("localhost:5000/team/app:2.0")).toEqual({ repository: "localhost:5000/team/app", tag: "2.0" });
    expect(splitImage("localhost:5000/team/app")).toEqual({ repository: "localhost:5000/team/app", tag: "" });
    expect(splitImage("nginx@sha256:abc")).toEqual({ repository: "nginx", tag: "", digest: "sha256:abc" });
  });

  it("halves CPU and memory", () => {
    expect(halveCpu("100m")).toBe("50m");
    expect(halveCpu(1)).toBe("500m");
    expect(halveCpu("0.5")).toBe("250m");
    expect(halveCpu("1m")).toBe("1m");
    expect(halveCpu("lots")).toBeNull();
    expect(halveMemory("256Mi")).toBe("128Mi");
    expect(halveMemory("1Gi")).toBe("512Mi");
    expect(halveMemory("3Gi")).toBe("1536Mi");
    expect(halveMemory("1Ki")).toBe("1Ki");
    expect(halveMemory("1000")).toBe("500");
    expect(halveMemory("1.5Gi")).toBeNull();
  });

  it("restores numbers and booleans, but not inside string-only fields", () => {
    const r = restoreTypes({
      spec: { replicas: "3", paused: "false", ports: [{ port: "80", name: "http" }] },
      metadata: { labels: { enabled: "true", tier: "1" } },
      data: { RETRIES: "3" },
      env: [{ name: "PORT", value: "8080" }],
      value: "42",
    });
    expect(r).toEqual({
      spec: { replicas: 3, paused: false, ports: [{ port: 80, name: "http" }] },
      metadata: { labels: { enabled: "true", tier: "1" } },
      data: { RETRIES: "3" },
      env: [{ name: "PORT", value: "8080" }],
      value: "42",
    });
  });
});

describe("k8s-helm: errors", () => {
  it("rejects empty, oversized and unreadable input", () => {
    expect(convertToHelm("")).toHaveProperty("error");
    expect(convertToHelm("a: 1\n".repeat(20_000))).toHaveProperty("error");
    expect(convertToHelm("a:\n\tb: 1")).toHaveProperty("error");
    expect(convertToHelm("just: a map\n")).toHaveProperty("error");
  });

  it("skips objects without a name, with a warning", () => {
    const r = ok(`apiVersion: v1
kind: ConfigMap
metadata:
  generateName: x-
data:
  a: b
---
apiVersion: v1
kind: ConfigMap
metadata:
  name: ok
data:
  a: b
`);
    expect(r.objects).toHaveLength(1);
    expect(r.warnings.join(" ")).toMatch(/generateName/);
  });
});

describe("k8s-helm: full chart", () => {
  const r = ok(APP);

  it("names the chart after the first workload and lists the files", () => {
    expect(r.chartName).toBe("web-app");
    expect(r.files.map((f) => f.path)).toEqual([
      "Chart.yaml",
      "values.yaml",
      "values-dev.yaml",
      "values-prod.yaml",
      "templates/_helpers.tpl",
      "templates/deployment-web-app.yaml",
      "templates/service-web-app.yaml",
      "templates/ingress-web-app.yaml",
      "templates/configmap-web-config.yaml",
      "templates/secret-web-secrets.yaml",
      "templates/serviceaccount-web-app.yaml",
    ]);
  });

  it("leaves the Namespace out and says why", () => {
    expect(r.objects.find((o) => o.kind === "Namespace")?.file).toBeNull();
    expect(r.warnings.join(" ")).toMatch(/--create-namespace/);
  });

  it("writes Chart.yaml with the image tag as appVersion", () => {
    const chart = parseValues(file(r, "Chart.yaml"));
    expect(chart).toMatchObject({ apiVersion: "v2", name: "web-app", type: "application", version: "0.1.0", appVersion: "1.4.2" });
  });

  it("moves settings into values.yaml with the right types", () => {
    const text = file(r, "values.yaml");
    expect(text).toContain("replicaCount: 3");
    expect(text).toContain("tag: 1.4.2");
    expect(text).toContain("port: 80");
    expect(text).toContain('PORT: "8080"');
    expect(text).toContain('FEATURE_X: "true"');
    const v = parseValues(text);
    expect(v.webApp).toMatchObject({
      replicaCount: "3",
      image: { repository: "ghcr.io/acme/web", tag: "1.4.2", pullPolicy: "IfNotPresent" },
      resources: { requests: { cpu: "100m", memory: "256Mi" }, limits: { memory: "512Mi" } },
      env: { LOG_LEVEL: "info", PORT: "8080", DB_PASSWORD: "hunter2" },
      service: { type: "ClusterIP", ports: [{ port: "80", targetPort: "8080" }] },
      ingress: { enabled: "true", className: "nginx", host: "shop.example.com" },
    });
    expect(v.webConfig).toEqual({ config: { FEATURE_X: "true", RETRIES: "3" } });
    expect(v.webSecrets).toEqual({ secret: { "api-token": "" } });
    expect(v).toHaveProperty("fullnameOverride");
  });

  it("renders to valid manifests with the values filled in", () => {
    const docs = renderAll(r);
    const dep = byKind(docs, "Deployment");
    expect(get(dep, "metadata", "name")).toBe("rel-web-app-web-app");
    expect(get(dep, "metadata", "namespace")).toBe("prod");
    expect(get(dep, "metadata", "labels")).toEqual({
      "helm.sh/chart": "web-app-0.1.0",
      "app.kubernetes.io/instance": "rel",
      "app.kubernetes.io/managed-by": "Helm",
      app: "web-app",
    });
    expect(get(dep, "spec", "replicas")).toBe("3");
    expect(get(dep, "spec", "selector", "matchLabels")).toEqual({ app: "web-app" });
    const c = get(dep, "spec", "template", "spec", "containers", 0);
    expect(get(c, "image")).toBe("ghcr.io/acme/web:1.4.2");
    expect(get(c, "imagePullPolicy")).toBe("IfNotPresent");
    expect(get(c, "resources", "limits", "memory")).toBe("512Mi");
    expect(get(c, "env")).toEqual([
      { name: "LOG_LEVEL", value: "info" },
      { name: "PORT", value: "8080" },
      { name: "DB_PASSWORD", value: "hunter2" },
      { name: "API_TOKEN", valueFrom: { secretKeyRef: { name: "rel-web-app-web-secrets", key: "api-token" } } },
    ]);
    expect(get(c, "envFrom", 0, "configMapRef", "name")).toBe("rel-web-app-web-config");
    expect(get(dep, "spec", "template", "spec", "serviceAccountName")).toBe("rel-web-app-web-app");

    const svc = byKind(docs, "Service");
    expect(get(svc, "spec", "type")).toBe("ClusterIP");
    expect(get(svc, "spec", "ports", 0, "port")).toBe("80");
    expect(get(svc, "spec", "selector")).toEqual({ app: "web-app" });

    const ing = byKind(docs, "Ingress");
    expect(get(ing, "spec", "ingressClassName")).toBe("nginx");
    expect(get(ing, "spec", "rules", 0, "host")).toBe("shop.example.com");
    expect(get(ing, "spec", "tls", 0, "hosts", 0)).toBe("shop.example.com");
    // Services keep their names, so the backend does too.
    expect(get(ing, "spec", "rules", 0, "http", "paths", 0, "backend", "service", "name")).toBe("web-app");
    // web-tls is not in the input, so it keeps its name.
    expect(get(ing, "spec", "tls", 0, "secretName")).toBe("web-tls");

    expect(get(byKind(docs, "ConfigMap"), "data")).toEqual({ FEATURE_X: "true", RETRIES: "3" });
    const secret = byKind(docs, "Secret");
    expect(get(secret, "stringData")).toEqual({ "api-token": "" });
    expect(get(secret, "data")).toBeUndefined();
  });

  it("drops the Ingress when it is switched off", () => {
    const values = file(r, "values.yaml").replace("enabled: true", "enabled: false");
    expect(renderAll(r, values).some((d) => d.kind === "Ingress")).toBe(false);
  });

  it("writes dev and prod overrides and explains them", () => {
    const dev = parseValues(file(r, "values-dev.yaml"));
    expect(dev.webApp).toEqual({
      replicaCount: "1",
      resources: { requests: { cpu: "50m", memory: "128Mi" }, limits: { memory: "256Mi" } },
    });
    expect(parseValues(file(r, "values-prod.yaml")).webApp).toEqual({ replicaCount: "3" });
    expect(r.devChanges.join(" ")).toMatch(/1 replica instead of 3/);
    expect(r.devChanges.join(" ")).toMatch(/half the CPU and memory/);
    expect(r.prodChanges).toEqual([]);
    expect(file(r, "values-dev.yaml")).toMatch(/^# helm upgrade --install web-app \.\/web-app -f web-app\/values-dev\.yaml/);
  });

  it("warns about secrets, standard labels and selectors", () => {
    const w = r.warnings.join("\n");
    expect(w).toMatch(/DB_PASSWORD looks like a secret/);
    expect(w).not.toMatch(/LOG_LEVEL looks like/);
    expect(w).toMatch(/Secret\/web-secrets: the values were removed/);
    expect(w).toMatch(/dropped app\.kubernetes\.io\/name/);
    expect(w).toMatch(/Selectors and pod labels were left/);
  });

  it("describes what was templated per object", () => {
    expect(r.templated).toContain("Deployment/web-app: replicas, image, resources, env values.");
    expect(r.templated).toContain("ServiceAccount/web-app: name and labels only.");
  });

  it("writes the helpers with the chart name", () => {
    const h = file(r, "templates/_helpers.tpl");
    expect(h).toContain('{{- define "web-app.fullname" -}}');
    expect(h).toContain('{{- define "web-app.labels" -}}');
  });
});

describe("k8s-helm: other cases", () => {
  it("raises prod replicas for a single-replica Deployment but not a StatefulSet", () => {
    const r = ok(`apiVersion: apps/v1
kind: Deployment
metadata:
  name: api
spec:
  replicas: 1
  template:
    spec:
      containers:
        - name: api
          image: api:2
---
apiVersion: apps/v1
kind: StatefulSet
metadata:
  name: db
spec:
  replicas: 1
  serviceName: db
  template:
    spec:
      containers:
        - name: db
          image: postgres:16
---
apiVersion: v1
kind: Service
metadata:
  name: db
spec:
  clusterIP: None
  ports:
    - port: 5432
`);
    expect(parseValues(file(r, "values-prod.yaml"))).toEqual({ api: { replicaCount: "2" } });
    expect(r.prodChanges.join(" ")).toMatch(/api: 2 replicas instead of 1/);
    expect(r.prodChanges.join(" ")).toMatch(/db: replicas left at 1/);
    const docs = renderAll(r);
    expect(get(byKind(docs, "StatefulSet"), "spec", "serviceName")).toBe("db");
  });

  it("puts each container under its own key when a pod has several", () => {
    const r = ok(`apiVersion: apps/v1
kind: Deployment
metadata:
  name: app
spec:
  template:
    spec:
      containers:
        - name: main
          image: app:1.0
        - name: log-shipper
          image: fluent/fluent-bit:3.0
          resources:
            limits:
              cpu: "1"
`);
    const v = parseValues(file(r, "values.yaml"));
    expect(v.app).toMatchObject({ replicaCount: "1", main: { image: { tag: "1.0" } }, logShipper: { image: { repository: "fluent/fluent-bit" } } });
    const c = get(renderAll(r)[0], "spec", "template", "spec", "containers");
    expect(get(c, 1, "image")).toBe("fluent/fluent-bit:3.0");
    expect(parseValues(file(r, "values-dev.yaml")).app).toEqual({ replicaCount: "1", logShipper: { resources: { limits: { cpu: "500m" } } } });
  });

  it("handles CronJobs, digests, untagged images and odd env names", () => {
    const r = ok(`apiVersion: batch/v1
kind: CronJob
metadata:
  name: nightly
spec:
  schedule: "0 2 * * *"
  jobTemplate:
    spec:
      template:
        spec:
          restartPolicy: OnFailure
          containers:
            - name: a
              image: amazon/aws-cli
              env:
                - name: my.var
                  value: "1"
            - name: b
              image: busybox@sha256:1234
`);
    const docs = renderAll(r);
    const containers = get(docs[0], "spec", "jobTemplate", "spec", "template", "spec", "containers");
    expect(get(containers, 0, "image")).toBe("amazon/aws-cli:latest");
    expect(get(containers, 0, "env", 0)).toEqual({ name: "my.var", value: "1" });
    expect(get(containers, 1, "image")).toBe("busybox@sha256:1234");
    expect(get(docs[0], "spec", "schedule")).toBe("0 2 * * *");
    expect(r.warnings.join(" ")).toMatch(/the a image has no fixed tag/);
    expect(r.files.find((f) => f.path === "Chart.yaml")!.content).not.toContain("appVersion");
  });

  it("keeps unknown kinds, drops server fields and status, and avoids file name clashes", () => {
    const r = ok(`apiVersion: example.com/v1
kind: Widget
metadata:
  name: w
  uid: abc
  resourceVersion: "12"
spec:
  size: 3
status:
  ready: true
---
apiVersion: example.com/v1
kind: Widget
metadata:
  name: w
  namespace: other
spec:
  size: 4
`);
    expect(r.files.map((f) => f.path)).toContain("templates/widget-w-2.yaml");
    const docs = renderAll(r);
    expect(docs[0]).not.toHaveProperty("status");
    expect(get(docs[0], "metadata", "uid")).toBeUndefined();
    expect(get(docs[0], "spec", "size")).toBe("3");
    expect(get(docs[1], "metadata", "namespace")).toBe("prod");
  });

  it("supports multiple Ingress hosts and a chosen chart name", () => {
    const r = ok(
      `apiVersion: networking.k8s.io/v1
kind: Ingress
metadata:
  name: edge
spec:
  rules:
    - host: a.example.com
    - host: b.example.com
`,
      { chartName: "Edge Stack" },
    );
    expect(r.chartName).toBe("edge-stack");
    expect(parseValues(file(r, "values.yaml")).edge).toEqual({ ingress: { enabled: "true", hosts: ["a.example.com", "b.example.com"] } });
    expect(get(renderAll(r)[0], "spec", "rules", 1, "host")).toBe("b.example.com");
  });

  it("unwraps a List", () => {
    const r = ok(`apiVersion: v1
kind: List
items:
  - apiVersion: v1
    kind: ConfigMap
    metadata:
      name: one
    data:
      a: b
`);
    expect(r.objects).toEqual([{ kind: "ConfigMap", name: "one", file: "templates/configmap-one.yaml" }]);
  });
});

describe("k8s-helm: version-like tags", () => {
  it("quotes tags YAML would read as numbers", () => {
    const r = ok(`apiVersion: apps/v1
kind: Deployment
metadata:
  name: n
spec:
  template:
    spec:
      containers:
        - name: n
          image: nginx:1.10
`);
    expect(r.files.find((f) => f.path === "values.yaml")!.content).toContain('tag: "1.10"');
    expect(r.files.find((f) => f.path === "Chart.yaml")!.content).toContain('appVersion: "1.10"');
  });
});

describe("k8s-helm: Service names and autoscaling", () => {
  const STACK = `apiVersion: apps/v1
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
      containers:
        - name: web
          image: web:1.0.0
          env:
            - name: DATABASE_URL
              value: postgres://db:5432/app
            - name: REDIS_HOST
              value: redis
---
apiVersion: v1
kind: Service
metadata:
  name: db
spec:
  ports:
    - port: 5432
---
apiVersion: v1
kind: Service
metadata:
  name: redis
spec:
  ports:
    - port: 6379
---
apiVersion: autoscaling/v2
kind: HorizontalPodAutoscaler
metadata:
  name: web
spec:
  scaleTargetRef:
    apiVersion: apps/v1
    kind: Deployment
    name: web
  minReplicas: 2
  maxReplicas: 10
`;

  it("keeps Service names, so host names in env values still resolve", () => {
    const r = ok(STACK);
    const docs = renderAll(r);
    const names = docs.filter((d) => d.kind === "Service").map((d) => get(d, "metadata", "name"));
    expect(names).toEqual(["db", "redis"]);
    expect(get(byKind(docs, "Deployment"), "spec", "template", "spec", "containers", 0, "env")).toEqual([
      { name: "DATABASE_URL", value: "postgres://db:5432/app" },
      { name: "REDIS_HOST", value: "redis" },
    ]);
  });

  it("leaves replicas to the HPA when autoscaling is on", () => {
    const r = ok(STACK);
    const values = parseValues(file(r, "values.yaml"));
    expect(get(values, "web", "autoscaling")).toEqual({ enabled: "true", minReplicas: "2", maxReplicas: "10" });
    expect(file(r, "templates/deployment-web.yaml")).toMatch(/\{\{- if not \.Values\.web\.autoscaling\.enabled \}\}\n\s+replicas:/);

    const on = renderAll(r);
    const dep = byKind(on, "Deployment");
    expect(get(dep, "spec", "replicas")).toBeUndefined();
    const hpa = byKind(on, "HorizontalPodAutoscaler");
    expect(get(hpa, "spec", "minReplicas")).toBe("2");
    expect(get(hpa, "spec", "maxReplicas")).toBe("10");
    expect(get(hpa, "spec", "scaleTargetRef", "name")).toBe(get(dep, "metadata", "name"));

    const off = renderAll(r, file(r, "values.yaml").replace("enabled: true", "enabled: false"));
    expect(get(byKind(off, "Deployment"), "spec", "replicas")).toBe("3");
    expect(off.some((d) => d.kind === "HorizontalPodAutoscaler")).toBe(false);
  });
});

describe("convertToHelm: braces and init containers", () => {
  const file = (text: string, path: RegExp) => {
    const r = convertToHelm(text);
    if ("error" in r) throw new Error(r.error);
    return { content: r.files.find((f) => path.test(f.path))!.content, warnings: r.warnings, values: r.files.find((f) => f.path === "values.yaml")!.content };
  };

  it("keeps {{ }} that is not Helm's from being run", () => {
    const rule = `apiVersion: monitoring.coreos.com/v1
kind: PrometheusRule
metadata:
  name: web
spec:
  groups:
    - name: web
      rules:
        - alert: Down
          expr: up == 0
          annotations:
            summary: "{{ $labels.instance }} is down"
`;
    const r = file(rule, /prometheusrule/);
    expect(r.content).toContain('summary: "{{`{{ $labels.instance }}`}} is down"');
    expect(r.content).toContain('name: {{ include "web.fullname" . }}');
    expect(r.warnings.some((w) => /of its own/.test(w))).toBe(true);
  });

  it("leaves a Helm template alone and says so", () => {
    const r = file("apiVersion: v1\nkind: Service\nmetadata:\n  name: web\n  annotations:\n    a: '{{ .Values.x }}'\nspec:\n  ports:\n    - port: 80\n", /service/);
    expect(r.content).toContain("{{ .Values.x }}");
    expect(r.content).not.toContain("`");
    expect(r.warnings[0]).toMatch(/Helm template already/);
  });

  it("moves init container images with the app's own", () => {
    const text = `apiVersion: apps/v1
kind: Deployment
metadata:
  name: web
spec:
  template:
    spec:
      initContainers:
        - name: migrate
          image: acme/web:1.4.2
        - name: wait
          image: busybox:1.36
      containers:
        - name: web
          image: acme/web:1.4.2
`;
    const r = file(text, /deployment/);
    expect(r.content.match(/image: "\{\{ \.Values\.web\.image\.repository \}\}:\{\{ \.Values\.web\.image\.tag \}\}"/g)).toHaveLength(2);
    expect(r.content).toContain('image: "{{ .Values.web.wait.image.repository }}:{{ .Values.web.wait.image.tag }}"');
    expect(r.values).toMatch(/wait:\n {4}image:\n {6}repository: busybox/);
  });
});
