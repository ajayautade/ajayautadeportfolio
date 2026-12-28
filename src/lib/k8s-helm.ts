/**
 * Kubernetes YAML → Helm chart.
 *
 * Takes one or more manifests and writes a chart: Chart.yaml, values.yaml, values-dev.yaml,
 * values-prod.yaml, templates/_helpers.tpl and one template per object. The settings people
 * change between installs move into values: image repository and tag, replicas, resources,
 * literal env values, Service type and ports, Ingress host and class, ConfigMap data and Secret
 * keys. Names other than Services get the release's fullname as a prefix, references between the
 * pasted objects are renamed to match, and namespaces follow the release. A workload scaled by a
 * HorizontalPodAutoscaler gets an autoscaling switch and leaves replicas to the HPA while it is on.
 *
 * Templates are written in two steps: the object is built as plain data with placeholder tokens,
 * written out with toYaml, then each token is swapped for its Go template expression. That keeps
 * the YAML layout right without hand-writing indentation.
 */
import { isMap, parsePlainDocuments, toYaml, type Plain, type PlainMap } from "./yaml";

export interface ChartFile {
  path: string;
  content: string;
  /** For syntax highlighting. */
  lang: "yaml" | "text";
}

export interface ChartObject {
  kind: string;
  name: string;
  /** Template path, or null when the object was left out of the chart. */
  file: string | null;
}

export interface HelmResult {
  chartName: string;
  files: ChartFile[];
  objects: ChartObject[];
  /** What was moved into values, per object. */
  templated: string[];
  /** Things to check by hand. */
  warnings: string[];
  /** What values-dev.yaml and values-prod.yaml change, in words. */
  devChanges: string[];
  prodChanges: string[];
}

export const MAX_INPUT = 60_000;

/* ------------------------------------------------------------------ */
/* Names                                                               */
/* ------------------------------------------------------------------ */

/** "my-app" → "myApp", "web.v2" → "webV2", "2fa" → "app2fa". Always a valid Go template field name. */
export function valuesKey(name: string): string {
  const parts = name.split(/[^A-Za-z0-9]+/).filter(Boolean);
  if (parts.length === 0) return "app";
  const joined = parts.map((p, i) => (i === 0 ? p.charAt(0).toLowerCase() + p.slice(1) : p.charAt(0).toUpperCase() + p.slice(1))).join("");
  return /^[0-9]/.test(joined) ? `app${joined}` : joined;
}

/** A valid chart name: lower case letters, digits and dashes, starting with a letter. */
export function chartNameFrom(input: string): string {
  const cleaned = input
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^[-0-9]+|-+$/g, "");
  return cleaned.slice(0, 50).replace(/-+$/, "") || "my-chart";
}

/** Go template access to a values path; segments that are not identifiers use index. */
export function valuesRef(path: string[]): string {
  let expr = ".Values";
  const plain: string[] = [];
  const flushIndex: string[] = [];
  for (const seg of path) {
    if (flushIndex.length === 0 && /^[A-Za-z_][A-Za-z0-9_]*$/.test(seg)) plain.push(seg);
    else flushIndex.push(seg);
  }
  if (plain.length) expr += `.${plain.join(".")}`;
  if (flushIndex.length) expr = `(index ${expr} ${flushIndex.map((s) => JSON.stringify(s)).join(" ")})`;
  return expr;
}

/* ------------------------------------------------------------------ */
/* Types and quantities                                                */
/* ------------------------------------------------------------------ */

/** Keys whose whole subtree is strings in Kubernetes (label values, config data, command lines). */
const STRING_SUBTREES = new Set([
  "labels",
  "annotations",
  "matchLabels",
  "nodeSelector",
  "data",
  "stringData",
  "binaryData",
  "command",
  "args",
  "env",
  "selector",
]);
const STRING_KEYS = new Set(["value", "image", "name", "key", "path", "host", "mountPath", "subPath", "secretName", "claimName", "schedule"]);

/**
 * The reader keeps every scalar as a string. Kubernetes needs numbers and booleans back where
 * YAML would have read them, and strings where the API expects strings ("true" as a label value).
 */
export function restoreTypes(v: Plain, key = "", inString = false): Plain {
  if (Array.isArray(v)) return v.map((item) => restoreTypes(item, key, inString));
  if (isMap(v)) {
    const out: PlainMap = {};
    for (const [k, val] of Object.entries(v)) out[k] = restoreTypes(val, k, inString || STRING_SUBTREES.has(k));
    return out;
  }
  if (typeof v !== "string" || inString || STRING_KEYS.has(key)) return v;
  if (/^-?(?:0|[1-9]\d*)$/.test(v)) return Number(v);
  if (/^-?\d+\.\d+$/.test(v)) return Number(v);
  if (v === "true" || v === "false") return v === "true";
  if (v === "null" || v === "~") return null;
  return v;
}

/** Half a CPU quantity: "100m" → "50m", 1 → "500m". Null when it cannot be read. */
export function halveCpu(q: Plain): string | null {
  const s = String(q);
  let milli: number;
  const m = /^(\d+(?:\.\d+)?)m$/.exec(s);
  if (m) milli = Number(m[1]);
  else if (/^\d+(?:\.\d+)?$/.test(s)) milli = Number(s) * 1000;
  else return null;
  return `${Math.max(1, Math.round(milli / 2))}m`;
}

const MEM_UNITS = ["Ki", "Mi", "Gi", "Ti"];

/** Half a memory quantity: "256Mi" → "128Mi", "1Gi" → "512Mi". Null when it cannot be read. */
export function halveMemory(q: Plain): string | null {
  const s = String(q);
  const m = /^(\d+)(Ki|Mi|Gi|Ti)?$/.exec(s);
  if (!m) return null;
  let n = Number(m[1]);
  let unit = m[2] ?? "";
  if (!unit) return String(Math.max(1, Math.floor(n / 2)));
  if (n % 2 !== 0) {
    const i = MEM_UNITS.indexOf(unit);
    if (i === 0) return `${Math.max(1, Math.floor(n / 2))}Ki`;
    n *= 1024;
    unit = MEM_UNITS[i - 1];
  }
  return `${n / 2}${unit}`;
}

function halveResources(res: Plain): PlainMap | null {
  if (!isMap(res)) return null;
  let changed = false;
  const out: PlainMap = {};
  for (const [section, val] of Object.entries(res)) {
    if (!isMap(val)) {
      out[section] = val;
      continue;
    }
    const next: PlainMap = {};
    for (const [name, q] of Object.entries(val)) {
      const half = name === "cpu" ? halveCpu(q) : name === "memory" ? halveMemory(q) : null;
      if (half !== null) changed = true;
      next[name] = half ?? q;
    }
    out[section] = next;
  }
  return changed ? out : null;
}

/* ------------------------------------------------------------------ */
/* Images                                                              */
/* ------------------------------------------------------------------ */

export interface ImageParts {
  repository: string;
  tag: string;
  digest?: string;
}

/** "ghcr.io/org/app:1.2" → { repository: "ghcr.io/org/app", tag: "1.2" }. Registry ports are kept. */
export function splitImage(image: string): ImageParts {
  const at = image.indexOf("@");
  if (at >= 0) return { repository: image.slice(0, at), tag: "", digest: image.slice(at + 1) };
  const slash = image.lastIndexOf("/");
  const colon = image.lastIndexOf(":");
  if (colon > slash) return { repository: image.slice(0, colon), tag: image.slice(colon + 1) };
  return { repository: image, tag: "" };
}

/* ------------------------------------------------------------------ */
/* Placeholders                                                        */
/* ------------------------------------------------------------------ */

class Placeholders {
  private inlines = new Map<string, string>();
  private blocks = new Map<string, (childIndent: number) => string[]>();
  private lines = new Map<string, (indent: number) => string[]>();
  private n = 0;

  inline(expr: string): string {
    const token = `__HELM_I${this.n++}__`;
    this.inlines.set(token, expr);
    return token;
  }

  /** The key's value is replaced by lines; `lines` receives the indent the child lines need. */
  block(lines: (childIndent: number) => string[]): string {
    const token = `__HELM_B${this.n++}__`;
    this.blocks.set(token, lines);
    return token;
  }

  /** The whole `key: value` line is replaced by lines; `lines` receives the key's indent. */
  line(lines: (indent: number) => string[]): string {
    const token = `__HELM_L${this.n++}__`;
    this.lines.set(token, lines);
    return token;
  }

  apply(yaml: string): string {
    const out: string[] = [];
    for (const line of yaml.replace(/\n$/, "").split("\n")) {
      const whole = /^(\s*)[^\s-].*?: (__HELM_L\d+__)$/.exec(line);
      if (whole && this.lines.has(whole[2])) {
        out.push(...this.lines.get(whole[2])!(whole[1].length));
        continue;
      }
      const block = /^(\s*)(- )?([^\s].*?): (__HELM_B\d+__)$/.exec(line);
      if (block && this.blocks.has(block[4])) {
        const [, indent, dash = "", key, token] = block;
        const childIndent = indent.length + dash.length + 2;
        out.push(`${indent}${dash}${key}:`, ...this.blocks.get(token)!(childIndent));
        continue;
      }
      out.push(line.replace(/__HELM_I\d+__/g, (t) => this.inlines.get(t) ?? t));
    }
    return out.join("\n") + "\n";
  }
}

const sp = (n: number) => " ".repeat(n);

/** `{{- toYaml .Values.x | nindent N }}` on its own line, the usual Helm idiom. */
const toYamlLine = (ref: string) => (indent: number) => [`${sp(indent)}{{- toYaml ${ref} | nindent ${indent} }}`];

/**
 * Braces that belong to the manifest, such as {{ $labels.instance }} in a Prometheus rule or a Go template in
 * an argument. Helm would try to run them, and stop at the first one it does not know.
 */
const escapeBraces = (yaml: string) =>
  yaml.replace(/\{\{[^`\n]*?\}\}|\{\{|\}\}/g, (braces) => `{{\`${braces}\`}}`);
/** Input that is a Helm template already, where the braces are Helm's own. */
const HELM_BRACES = /\{\{-?\s*(?:\.(?:Values|Release|Chart|Capabilities|Template|Files)\b|include\s|template\s|(?:if|with|range|else|end|define)\b)/;

/* ------------------------------------------------------------------ */
/* Kinds                                                               */
/* ------------------------------------------------------------------ */

const CLUSTER_SCOPED = new Set([
  "Namespace",
  "Node",
  "PersistentVolume",
  "StorageClass",
  "ClusterRole",
  "ClusterRoleBinding",
  "CustomResourceDefinition",
  "PriorityClass",
  "IngressClass",
  "MutatingWebhookConfiguration",
  "ValidatingWebhookConfiguration",
  "APIService",
  "RuntimeClass",
]);

const WITH_REPLICAS = new Set(["Deployment", "StatefulSet", "ReplicaSet"]);

/** Path from the object to its pod spec. */
function podSpecPath(kind: string): string[] | null {
  switch (kind) {
    case "Deployment":
    case "StatefulSet":
    case "DaemonSet":
    case "ReplicaSet":
    case "Job":
      return ["spec", "template", "spec"];
    case "CronJob":
      return ["spec", "jobTemplate", "spec", "template", "spec"];
    case "Pod":
      return ["spec"];
    default:
      return null;
  }
}

function at(obj: Plain, path: string[]): Plain | undefined {
  let cur: Plain | undefined = obj;
  for (const seg of path) {
    if (!isMap(cur)) return undefined;
    cur = cur[seg];
  }
  return cur;
}

const asList = (v: Plain | undefined): Plain[] => (Array.isArray(v) ? v : []);
const asStr = (v: Plain | undefined): string | undefined => (typeof v === "string" ? v : typeof v === "number" ? String(v) : undefined);

/** Labels Helm adds itself; an object that already sets them would get each key twice. */
const STANDARD_LABELS = new Set(["helm.sh/chart", "app.kubernetes.io/name", "app.kubernetes.io/instance", "app.kubernetes.io/version", "app.kubernetes.io/managed-by"]);

const SECRET_NAME = /pass(word)?|secret|token|api[_-]?key|private|credential/i;

/* ------------------------------------------------------------------ */
/* Conversion                                                          */
/* ------------------------------------------------------------------ */

interface Parsed {
  kind: string;
  name: string;
  obj: PlainMap;
  key: string;
}

export function convertToHelm(text: string, options: { chartName?: string } = {}): HelmResult | { error: string } {
  if (text.trim() === "") return { error: "Paste one or more Kubernetes manifests to convert." };
  if (text.length > MAX_INPUT) return { error: `That is more than ${MAX_INPUT.toLocaleString("en")} characters. Paste fewer objects at a time.` };

  const parsed = parsePlainDocuments(text);
  if ("error" in parsed) return { error: parsed.error };

  const warnings: string[] = [];
  const fromHelm = HELM_BRACES.test(text);
  if (fromHelm) warnings.push("This looks like a Helm template already. Its {{ }} are kept as they are, and may point at values this chart does not have. Run helm template and paste the output instead.");
  const templated: string[] = [];
  const objects: ChartObject[] = [];
  const items: Parsed[] = [];

  parsed.docs.forEach((doc, i) => {
    if (!isMap(doc)) {
      warnings.push(`Document ${i + 1} is not a Kubernetes object (it is not a map), so it was left out.`);
      return;
    }
    // A List wraps several objects in items:.
    const list = doc.kind === "List" && Array.isArray(doc.items) ? doc.items : [doc];
    for (const raw of list) {
      if (!isMap(raw)) continue;
      const kind = asStr(raw.kind);
      const name = asStr(at(raw, ["metadata", "name"]));
      if (!kind || !raw.apiVersion) {
        warnings.push(`Document ${i + 1} has no kind or apiVersion, so it was left out.`);
        continue;
      }
      if (!name) {
        warnings.push(`A ${kind} has no metadata.name (generateName is not supported here), so it was left out.`);
        continue;
      }
      items.push({ kind, name, obj: restoreTypes(raw) as PlainMap, key: "" });
    }
  });

  if (items.length === 0) return { error: warnings[0] ?? "No Kubernetes objects found. Each one needs apiVersion, kind and metadata.name." };

  const firstWorkload = items.find((it) => podSpecPath(it.kind));
  const chartName = chartNameFrom(options.chartName?.trim() || firstWorkload?.name || items[0].name);
  const fullname = `{{ include "${chartName}.fullname" . }}`;

  // One values key per object name; objects sharing a name (a Deployment and its Service) share a key.
  const keys = new Map<string, string>();
  const usedKeys = new Set(["fullnameOverride", "nameOverride", "global"]);
  for (const it of items) {
    let key = keys.get(it.name);
    if (!key) {
      const base = valuesKey(it.name);
      key = base;
      for (let n = 2; usedKeys.has(key); n++) key = `${base}${n}`;
      usedKeys.add(key);
      keys.set(it.name, key);
    }
    it.key = key;
  }

  // Services keep the names they had. A Service name is also a DNS name, and apps reach it through
  // host names written anywhere: env values (postgres://db:5432/app, REDIS_HOST=redis), ConfigMap
  // data, command lines, config files baked into the image. Only structured references can be
  // renamed reliably, so prefixing Services with the release name would break those connections
  // after install. The cost is that two installs cannot share a namespace, which the unchanged
  // selectors already rule out.
  const keepsName = (kind: string) => kind === "Service";

  // Objects other objects may refer to by name, so the references can be renamed with them.
  const defined = new Set(items.map((it) => `${it.kind}/${it.name}`));
  const ref = (kind: string, name: Plain | undefined) =>
    typeof name === "string" && defined.has(`${kind}/${name}`) && !keepsName(kind) ? `${fullname}-${name}` : undefined;

  // Workloads scaled by a HorizontalPodAutoscaler in the input (`Kind/name` → its bounds). Their
  // replicas are set only while autoscaling is off, or every helm upgrade would undo the HPA.
  const autoscaled = new Map<string, { min: Plain; max: Plain }>();
  for (const it of items) {
    if (it.kind !== "HorizontalPodAutoscaler") continue;
    const targetKind = asStr(at(it.obj, ["spec", "scaleTargetRef", "kind"]));
    const targetName = asStr(at(it.obj, ["spec", "scaleTargetRef", "name"]));
    if (targetKind && WITH_REPLICAS.has(targetKind) && defined.has(`${targetKind}/${targetName}`))
      autoscaled.set(`${targetKind}/${targetName}`, { min: at(it.obj, ["spec", "minReplicas"]) ?? 1, max: at(it.obj, ["spec", "maxReplicas"]) ?? null });
  }

  const values: PlainMap = { nameOverride: "", fullnameOverride: "" };
  const devValues: PlainMap = {};
  const prodValues: PlainMap = {};
  const devChanges: string[] = [];
  const prodChanges: string[] = [];
  const files: ChartFile[] = [];
  const usedFiles = new Set<string>();
  let appVersion: string | undefined;

  const section = (v: PlainMap, key: string): PlainMap => {
    if (!isMap(v[key])) v[key] = {};
    return v[key] as PlainMap;
  };

  for (const it of items) {
    const { kind, name, obj, key } = it;

    if (kind === "Namespace") {
      objects.push({ kind, name, file: null });
      warnings.push(
        `Namespace/${name} was left out. Helm installs into the namespace you pass with --namespace; add --create-namespace to have Helm create it.`,
      );
      continue;
    }

    const ph = new Placeholders();
    const v = section(values, key);
    const did: string[] = [];
    const meta = (isMap(obj.metadata) ? obj.metadata : (obj.metadata = {})) as PlainMap;

    // Name, namespace and labels.
    if (!keepsName(kind)) meta.name = ph.inline(`${fullname}-${name}`);
    if (meta.namespace !== undefined) {
      if (CLUSTER_SCOPED.has(kind)) delete meta.namespace;
      else meta.namespace = ph.inline("{{ .Release.Namespace }}");
    }
    const ownLabels = isMap(meta.labels) ? meta.labels : {};
    const dropped = Object.keys(ownLabels).filter((k) => STANDARD_LABELS.has(k));
    const keptLabels: PlainMap = {};
    for (const [k, val] of Object.entries(ownLabels)) if (!STANDARD_LABELS.has(k)) keptLabels[k] = val;
    if (dropped.length) warnings.push(`${kind}/${name}: dropped ${dropped.join(", ")} from its labels, because the chart's labels helper sets ${dropped.length === 1 ? "it" : "them"}.`);
    meta.labels = ph.block((indent) => [
      `${sp(indent)}{{- include "${chartName}.labels" . | nindent ${indent} }}`,
      ...(Object.keys(keptLabels).length ? indentLines(toYaml(keptLabels), indent) : []),
    ]);
    // Server-side fields that should never be in a chart.
    for (const k of ["uid", "resourceVersion", "creationTimestamp", "generation", "managedFields", "selfLink"]) delete meta[k];
    delete obj.status;

    // Workloads: replicas, images, resources, env.
    const podPath = podSpecPath(kind);
    if (podPath) {
      if (WITH_REPLICAS.has(kind)) {
        const spec = (isMap(obj.spec) ? obj.spec : (obj.spec = {})) as PlainMap;
        const replicas = typeof spec.replicas === "number" ? spec.replicas : 1;
        v.replicaCount = replicas;
        const hpa = autoscaled.get(`${kind}/${name}`);
        if (hpa) {
          // The usual Helm pattern: replicas only when the HPA is switched off. The dev and prod
          // files leave replicaCount alone, since it does nothing while the HPA is on.
          v.autoscaling = { enabled: true, minReplicas: hpa.min, maxReplicas: hpa.max };
          const replicasExpr = `{{ ${valuesRef([key, "replicaCount"])} }}`;
          const cond = `{{- if not ${valuesRef([key, "autoscaling", "enabled"])} }}`;
          spec.replicas = ph.line((indent) => [`${sp(indent)}${cond}`, `${sp(indent)}replicas: ${replicasExpr}`, `${sp(indent)}{{- end }}`]);
          did.push("replicas when autoscaling is off");
        } else {
          spec.replicas = ph.inline(`{{ ${valuesRef([key, "replicaCount"])} }}`);
          did.push("replicas");
          devValues[key] = { ...(devValues[key] as PlainMap), replicaCount: 1 };
          if (replicas !== 1) devChanges.push(`${name}: 1 replica instead of ${replicas}.`);
        }
        if (hpa) {
          prodChanges.push(`${name}: replicas left to the HorizontalPodAutoscaler (${key}.autoscaling in values.yaml).`);
        } else if (kind === "Deployment" || kind === "ReplicaSet") {
          const prod = Math.max(replicas, 2);
          prodValues[key] = { ...(prodValues[key] as PlainMap), replicaCount: prod };
          if (prod !== replicas) prodChanges.push(`${name}: ${prod} replicas instead of ${replicas}, so one pod can restart without downtime.`);
        } else {
          prodChanges.push(`${name}: replicas left at ${replicas}. A StatefulSet usually runs a database or queue, so scale it on purpose.`);
        }
      }

      const pod = at(obj, podPath);
      if (isMap(pod)) {
        renamePodRefs(pod, (k, n) => {
          const renamed = ref(k, n);
          return renamed ? ph.inline(renamed) : undefined;
        });
        const containers = asList(pod.containers).filter(isMap);
        const single = containers.length === 1;
        const imageRefs = new Map<string, string>();
        containers.forEach((c) => {
          const cName = asStr(c.name) ?? "container";
          const cKey = single ? null : valuesKey(cName);
          const cPath = cKey ? [key, cKey] : [key];
          const cv = cKey ? section(v, cKey) : v;

          const image = asStr(c.image);
          if (image) {
            const parts = splitImage(image);
            const imgValues: PlainMap = { repository: parts.repository };
            if (parts.digest) {
              imgValues.digest = parts.digest;
              c.image = ph.inline(`"{{ ${valuesRef([...cPath, "image", "repository"])} }}@{{ ${valuesRef([...cPath, "image", "digest"])} }}"`);
            } else {
              const tag = parts.tag || "latest";
              if (!parts.tag || parts.tag === "latest")
                warnings.push(`${kind}/${name}: the ${cName} image has no fixed tag. Set ${[...cPath, "image", "tag"].join(".")} to a version before installing.`);
              imgValues.tag = tag;
              appVersion ??= parts.tag && parts.tag !== "latest" ? parts.tag : undefined;
              c.image = ph.inline(`"{{ ${valuesRef([...cPath, "image", "repository"])} }}:{{ ${valuesRef([...cPath, "image", "tag"])} }}"`);
            }
            if (typeof c.imagePullPolicy === "string") {
              imgValues.pullPolicy = c.imagePullPolicy;
              c.imagePullPolicy = ph.inline(`{{ ${valuesRef([...cPath, "image", "pullPolicy"])} }}`);
            }
            cv.image = imgValues;
            imageRefs.set(image, c.image as string);
            did.push(single ? "image" : `${cName} image`);
          }

          if (isMap(c.resources) && Object.keys(c.resources).length > 0) {
            cv.resources = c.resources;
            c.resources = ph.block(toYamlLine(valuesRef([...cPath, "resources"])));
            did.push(single ? "resources" : `${cName} resources`);
            const half = halveResources(cv.resources);
            if (half) {
              const dev = section(devValues, key);
              if (cKey) section(dev, cKey).resources = half;
              else dev.resources = half;
              devChanges.push(`${name}${cKey ? ` (${cName})` : ""}: half the CPU and memory requests and limits.`);
            }
          }

          const env = asList(c.env).filter(isMap);
          const literal = env.filter((e) => typeof e.name === "string" && e.value !== undefined && e.valueFrom === undefined);
          if (literal.length) {
            const envValues: PlainMap = {};
            for (const e of literal) {
              const envName = e.name as string;
              envValues[envName] = e.value === null ? "" : String(e.value);
              e.value = ph.inline(`{{ ${valuesRef([...cPath, "env", envName])} | quote }}`);
              if (SECRET_NAME.test(envName))
                warnings.push(`${kind}/${name}: ${envName} looks like a secret. Move it to a Secret and use valueFrom.secretKeyRef instead of a value.`);
            }
            cv.env = envValues;
            did.push(single ? "env values" : `${cName} env values`);
          }
        });
        // Init containers follow the app's image when they use the same one. A migration that stayed on the
        // old tag after an upgrade would run the old code.
        for (const c of asList(pod.initContainers).filter(isMap)) {
          const image = asStr(c.image);
          if (!image) continue;
          const cName = asStr(c.name) ?? "init";
          const same = imageRefs.get(image);
          if (same) {
            c.image = same;
            did.push(`${cName} image (the app's own)`);
            continue;
          }
          const parts = splitImage(image);
          if (parts.digest) continue;
          const cKey = valuesKey(cName);
          if (cKey in v) continue;
          section(v, cKey).image = { repository: parts.repository, tag: parts.tag || "latest" };
          c.image = ph.inline(`"{{ ${valuesRef([key, cKey, "image", "repository"])} }}:{{ ${valuesRef([key, cKey, "image", "tag"])} }}"`);
          imageRefs.set(image, c.image as string);
          did.push(`${cName} image`);
        }
      }
    }

    // Kind-specific settings.
    if (kind === "Service") {
      const spec = (isMap(obj.spec) ? obj.spec : (obj.spec = {})) as PlainMap;
      const sv = section(v, "service");
      sv.type = typeof spec.type === "string" ? spec.type : "ClusterIP";
      spec.type = ph.inline(`{{ ${valuesRef([key, "service", "type"])} }}`);
      if (Array.isArray(spec.ports) && spec.ports.length) {
        sv.ports = spec.ports;
        spec.ports = ph.block(toYamlLine(valuesRef([key, "service", "ports"])));
      }
      did.push("service type and ports");
      // Keep Service type first so the template reads like a normal manifest.
      if (spec.type) reorder(spec, ["type"]);
    }

    let wrapIngress = false;
    if (kind === "Ingress") {
      const spec = isMap(obj.spec) ? obj.spec : {};
      const iv = section(v, "ingress");
      iv.enabled = true;
      wrapIngress = true;
      if (typeof spec.ingressClassName === "string") {
        iv.className = spec.ingressClassName;
        spec.ingressClassName = ph.inline(`{{ ${valuesRef([key, "ingress", "className"])} }}`);
      }
      const rules = asList(spec.rules).filter(isMap);
      const hosts = rules.map((r) => asStr(r.host)).filter((h): h is string => !!h);
      const hostExpr = new Map<string, string>();
      if (hosts.length === 1) {
        iv.host = hosts[0];
        hostExpr.set(hosts[0], `{{ ${valuesRef([key, "ingress", "host"])} | quote }}`);
      } else if (hosts.length > 1) {
        iv.hosts = hosts;
        hosts.forEach((h, i) => hostExpr.set(h, `{{ index ${valuesRef([key, "ingress", "hosts"])} ${i} | quote }}`));
      }
      for (const r of rules) {
        const h = asStr(r.host);
        if (h && hostExpr.has(h)) r.host = ph.inline(hostExpr.get(h)!);
        for (const p of asList(at(r, ["http", "paths"])).filter(isMap)) {
          const svc = at(p, ["backend", "service"]);
          if (isMap(svc)) {
            const renamed = ref("Service", svc.name);
            if (renamed) svc.name = ph.inline(renamed);
          }
        }
      }
      const defSvc = at(spec, ["defaultBackend", "service"]);
      if (isMap(defSvc)) {
        const renamed = ref("Service", defSvc.name);
        if (renamed) defSvc.name = ph.inline(renamed);
      }
      for (const t of asList(spec.tls).filter(isMap)) {
        if (Array.isArray(t.hosts)) t.hosts = t.hosts.map((h) => (typeof h === "string" && hostExpr.has(h) ? ph.inline(hostExpr.get(h)!) : h));
        const renamed = ref("Secret", t.secretName);
        if (renamed) t.secretName = ph.inline(renamed);
      }
      did.push(hosts.length ? "host, class and an enabled switch" : "class and an enabled switch");
    }

    if (kind === "ConfigMap" && isMap(obj.data) && Object.keys(obj.data).length) {
      v.config = obj.data;
      obj.data = ph.block(toYamlLine(valuesRef([key, "config"])));
      did.push("data");
    }

    if (kind === "Secret") {
      const secretKeys = [...Object.keys(isMap(obj.data) ? obj.data : {}), ...Object.keys(isMap(obj.stringData) ? obj.stringData : {})];
      if (secretKeys.length) {
        const blank: PlainMap = {};
        for (const k of secretKeys) blank[k] = "";
        v.secret = blank;
        delete obj.data;
        obj.stringData = ph.block(toYamlLine(valuesRef([key, "secret"])));
        did.push("key names (values blanked)");
        warnings.push(
          `Secret/${name}: the values were removed from the chart. Pass them at install time (--set-string ${key}.secret.KEY=...) or use an external secrets tool. Never commit real secrets to values files.`,
        );
      }
    }

    if (kind === "StatefulSet" && isMap(obj.spec)) {
      const renamed = ref("Service", obj.spec.serviceName);
      if (renamed) obj.spec.serviceName = ph.inline(renamed);
    }
    let autoscalingSwitch: string | undefined;
    if (kind === "HorizontalPodAutoscaler" && isMap(obj.spec) && isMap(obj.spec.scaleTargetRef)) {
      const spec = obj.spec;
      const target = obj.spec.scaleTargetRef;
      const targetKind = asStr(target.kind) ?? "";
      const targetName = asStr(target.name);
      const renamed = ref(targetKind, target.name);
      if (renamed) target.name = ph.inline(renamed);
      if (targetName !== undefined && autoscaled.has(`${targetKind}/${targetName}`)) {
        const targetKey = keys.get(targetName)!;
        spec.minReplicas = ph.inline(`{{ ${valuesRef([targetKey, "autoscaling", "minReplicas"])} }}`);
        spec.maxReplicas = ph.inline(`{{ ${valuesRef([targetKey, "autoscaling", "maxReplicas"])} }}`);
        autoscalingSwitch = valuesRef([targetKey, "autoscaling", "enabled"]);
        did.push("min and max replicas and an enabled switch");
      }
    }
    if ((kind === "RoleBinding" || kind === "ClusterRoleBinding") && isMap(obj)) {
      if (isMap(obj.roleRef)) {
        const renamed = ref(asStr(obj.roleRef.kind) ?? "", obj.roleRef.name);
        if (renamed) obj.roleRef.name = ph.inline(renamed);
      }
      for (const s of asList(obj.subjects).filter(isMap)) {
        const renamed = ref(asStr(s.kind) ?? "", s.name);
        if (renamed) {
          s.name = ph.inline(renamed);
          if (s.namespace !== undefined) s.namespace = ph.inline("{{ .Release.Namespace }}");
        }
      }
    }

    if (Object.keys(v).length === 0) delete values[key];

    const base = `templates/${kind.toLowerCase()}-${chartNameFrom(name)}.yaml`;
    let path = base;
    for (let n = 2; usedFiles.has(path); n++) path = base.replace(/\.yaml$/, `-${n}.yaml`);
    usedFiles.add(path);

    const yaml = toYaml(obj);
    const foreign = !fromHelm && yaml.includes("{{");
    let content = ph.apply(foreign ? escapeBraces(yaml) : yaml);
    if (foreign) warnings.push(`${kind}/${name}: it has {{ }} of its own, which Helm would try to run. They are written as {{\`...\`}}, so Helm copies them out unchanged.`);
    if (wrapIngress) content = `{{- if ${valuesRef([key, "ingress", "enabled"])} }}\n${content}{{- end }}\n`;
    if (autoscalingSwitch) content = `{{- if ${autoscalingSwitch} }}\n${content}{{- end }}\n`;
    files.push({ path, content, lang: "yaml" });
    objects.push({ kind, name, file: path });
    templated.push(`${kind}/${name}: ${did.length ? did.join(", ") : "name and labels only"}.`);
  }

  if (podSpecCount(items) > 0)
    warnings.push(
      "Selectors and pod labels were left as they were, so an existing Deployment can be adopted without a selector change. Services keep their names too, so host names such as db in env values still resolve. If you will install this chart twice in one namespace, add the release name to the selectors, pod labels and Service names (and to the host names that point at them) so the two installs do not clash.",
    );

  const chartYaml = toYaml({
    apiVersion: "v2",
    name: chartName,
    description: `A Helm chart for ${chartName}, converted from Kubernetes manifests.`,
    type: "application",
    version: "0.1.0",
    ...(appVersion ? { appVersion } : {}),
  });

  const header = (lines: string[]) => lines.map((l) => `# ${l}`).join("\n") + "\n";
  const valuesYaml =
    header([`Default values for ${chartName}.`, "Override them per environment with -f values-dev.yaml or -f values-prod.yaml."]) + toYaml(values);
  const devYaml =
    header([`helm upgrade --install ${chartName} ./${chartName} -f ${chartName}/values-dev.yaml`]) +
    (Object.keys(devValues).length ? toYaml(devValues) : "# Nothing to change for dev.\n");
  const prodYaml =
    header([`helm upgrade --install ${chartName} ./${chartName} -f ${chartName}/values-prod.yaml`]) +
    (Object.keys(prodValues).length ? toYaml(prodValues) : "# Nothing to change for prod.\n");

  return {
    chartName,
    files: [
      { path: "Chart.yaml", content: chartYaml, lang: "yaml" },
      { path: "values.yaml", content: valuesYaml, lang: "yaml" },
      { path: "values-dev.yaml", content: devYaml, lang: "yaml" },
      { path: "values-prod.yaml", content: prodYaml, lang: "yaml" },
      { path: "templates/_helpers.tpl", content: helpers(chartName), lang: "text" },
      ...files,
    ],
    objects,
    templated,
    warnings,
    devChanges,
    prodChanges,
  };
}

function podSpecCount(items: Parsed[]) {
  return items.filter((it) => podSpecPath(it.kind) && it.kind !== "Pod" && it.kind !== "Job" && it.kind !== "CronJob").length;
}

function indentLines(yaml: string, indent: number): string[] {
  return yaml
    .replace(/\n$/, "")
    .split("\n")
    .map((l) => (l ? sp(indent) + l : l));
}

function reorder(map: PlainMap, first: string[]) {
  const entries = Object.entries(map);
  for (const k of Object.keys(map)) delete map[k];
  for (const k of first) if (entries.some(([e]) => e === k)) map[k] = entries.find(([e]) => e === k)![1];
  for (const [k, val] of entries) if (!first.includes(k)) map[k] = val;
}

/** Rename references from a pod spec to objects defined in the same input. */
function renamePodRefs(pod: PlainMap, ref: (kind: string, name: Plain | undefined) => string | undefined) {
  // `ref` returns a placeholder token, swapped for the template expression after the YAML is written.
  const swap = (holder: PlainMap, field: string, kind: string) => {
    const renamed = ref(kind, holder[field]);
    if (renamed) holder[field] = renamed;
  };
  for (const k of ["serviceAccountName", "serviceAccount"]) swap(pod, k, "ServiceAccount");
  for (const s of asList(pod.imagePullSecrets).filter(isMap)) swap(s, "name", "Secret");
  for (const vol of asList(pod.volumes).filter(isMap)) {
    if (isMap(vol.configMap)) swap(vol.configMap, "name", "ConfigMap");
    if (isMap(vol.secret)) swap(vol.secret, "secretName", "Secret");
    if (isMap(vol.persistentVolumeClaim)) swap(vol.persistentVolumeClaim, "claimName", "PersistentVolumeClaim");
  }
  for (const c of [...asList(pod.containers), ...asList(pod.initContainers)].filter(isMap)) {
    for (const from of asList(c.envFrom).filter(isMap)) {
      if (isMap(from.configMapRef)) swap(from.configMapRef, "name", "ConfigMap");
      if (isMap(from.secretRef)) swap(from.secretRef, "name", "Secret");
    }
    for (const e of asList(c.env).filter(isMap)) {
      if (isMap(e.valueFrom) && isMap(e.valueFrom.configMapKeyRef)) swap(e.valueFrom.configMapKeyRef, "name", "ConfigMap");
      if (isMap(e.valueFrom) && isMap(e.valueFrom.secretKeyRef)) swap(e.valueFrom.secretKeyRef, "name", "Secret");
    }
  }
}

/** The standard helpers `helm create` writes, trimmed to what the templates use. */
export function helpers(chart: string): string {
  return `{{/*
Chart name, overridable with nameOverride.
*/}}
{{- define "${chart}.name" -}}
{{- default .Chart.Name .Values.nameOverride | trunc 63 | trimSuffix "-" }}
{{- end }}

{{/*
Full name used as the prefix of every object: <release>-<chart>, or just the release name when it
already contains the chart name. Truncated to 63 characters, the limit for many Kubernetes names.
*/}}
{{- define "${chart}.fullname" -}}
{{- if .Values.fullnameOverride }}
{{- .Values.fullnameOverride | trunc 63 | trimSuffix "-" }}
{{- else }}
{{- $name := default .Chart.Name .Values.nameOverride }}
{{- if contains $name .Release.Name }}
{{- .Release.Name | trunc 63 | trimSuffix "-" }}
{{- else }}
{{- printf "%s-%s" .Release.Name $name | trunc 63 | trimSuffix "-" }}
{{- end }}
{{- end }}
{{- end }}

{{/*
Chart name and version, for the helm.sh/chart label.
*/}}
{{- define "${chart}.chart" -}}
{{- printf "%s-%s" .Chart.Name .Chart.Version | replace "+" "_" | trunc 63 | trimSuffix "-" }}
{{- end }}

{{/*
Labels added to every object.
*/}}
{{- define "${chart}.labels" -}}
helm.sh/chart: {{ include "${chart}.chart" . }}
app.kubernetes.io/name: {{ include "${chart}.name" . }}
app.kubernetes.io/instance: {{ .Release.Name }}
{{- if .Chart.AppVersion }}
app.kubernetes.io/version: {{ .Chart.AppVersion | quote }}
{{- end }}
app.kubernetes.io/managed-by: {{ .Release.Service }}
{{- end }}
`;
}
