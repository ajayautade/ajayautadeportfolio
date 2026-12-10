/**
 * Docker Compose → Kubernetes manifests.
 *
 * Each Compose service becomes a Deployment, plus a Service when it listens on a port. Named
 * volumes become PersistentVolumeClaims and secret-looking environment values move into a
 * Secret. A database image with a named volume becomes a StatefulSet with a volumeClaimTemplate
 * and a headless Service instead (unless that option is off). Anything with no direct Kubernetes equivalent (start order, bind mounts, env files,
 * restart policies, networks...) is listed so nothing is dropped silently.
 *
 * Pure functions, no React, so it can be tested without the UI.
 */
import { isMap, parsePlainDocuments, toYamlDocuments, type Plain, type PlainMap } from "./yaml";

export type Exposure = "ClusterIP" | "LoadBalancer" | "NodePort";

export interface ConvertOptions {
  /** Kubernetes namespace for every object; empty for none. */
  namespace?: string;
  /** Service type for services that publish a port in Compose. Internal-only services stay ClusterIP. */
  exposure?: Exposure;
  /**
   * Run a database image (postgres, mysql, mongo, redis...) that has a named volume as a
   * StatefulSet with volumeClaimTemplates and a headless Service, instead of a Deployment and a
   * separate claim. On by default.
   */
  statefulSets?: boolean;
}

/** Something from the Compose file that was not carried over, or carried over only in part. */
export interface Note {
  /** Compose service name, or "" for top-level keys. */
  service: string;
  /** The Compose key, e.g. "depends_on". */
  key: string;
  detail: string;
}

export interface Resource {
  kind: string;
  name: string;
}

export interface ConvertResult {
  yaml: string;
  resources: Resource[];
  /** Compose service name → Kubernetes name (they differ when the Compose name is not DNS-safe). */
  services: { compose: string; name: string; ports: number[]; published: boolean }[];
  /** Claims that StatefulSets create from volumeClaimTemplates (not listed in resources). */
  claimTemplates: number;
  /** Generated, but needs your attention before you apply it. */
  warnings: Note[];
  /** Not carried over: needs a Kubernetes-side decision. */
  notCarried: Note[];
}

/* ------------------------------------------------------------------ */
/* Small helpers                                                       */
/* ------------------------------------------------------------------ */

/** A DNS-1123 label: lowercase letters, digits and dashes, starting and ending alphanumeric, at most 63 characters. */
export function dnsName(raw: string): string {
  const name = raw
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 63)
    .replace(/-+$/, "");
  return name || "app";
}

const str = (v: Plain | undefined): string | undefined => (typeof v === "string" ? v : typeof v === "number" || typeof v === "boolean" ? String(v) : undefined);
const list = (v: Plain | undefined): Plain[] => (Array.isArray(v) ? v : v === undefined || v === null ? [] : [v]);

/** Split a command string the way Compose does (POSIX shell quoting, no expansion). */
export function shellSplit(input: string): string[] {
  const out: string[] = [];
  let cur = "";
  let has = false;
  let quote: '"' | "'" | null = null;
  for (let i = 0; i < input.length; i++) {
    const c = input[i];
    if (quote === "'") {
      if (c === "'") quote = null;
      else cur += c;
    } else if (quote === '"') {
      if (c === '"') quote = null;
      else if (c === "\\" && i + 1 < input.length && /["\\$`]/.test(input[i + 1])) cur += input[++i];
      else cur += c;
    } else if (c === "'" || c === '"') {
      quote = c;
      has = true;
    } else if (c === "\\" && i + 1 < input.length) {
      cur += input[++i];
      has = true;
    } else if (/\s/.test(c)) {
      if (has || cur) out.push(cur);
      cur = "";
      has = false;
    } else {
      cur += c;
    }
  }
  if (has || cur) out.push(cur);
  return out;
}

/** "10s", "1m30s", "500ms", "2h" → whole seconds (rounded up, at least 1). Undefined when unreadable. */
export function durationSeconds(raw: string | undefined): number | undefined {
  if (!raw) return undefined;
  const s = raw.trim();
  if (/^\d+$/.test(s)) return Math.max(1, Number(s));
  const units: Record<string, number> = { us: 1e-6, ms: 1e-3, s: 1, m: 60, h: 3600 };
  let total = 0;
  let rest = s;
  const re = /^(\d+(?:\.\d+)?)(us|ms|s|m|h)/;
  if (!re.test(rest)) return undefined;
  while (rest) {
    const m = rest.match(re);
    if (!m) return undefined;
    total += Number(m[1]) * units[m[2]];
    rest = rest.slice(m[0].length);
  }
  return Math.max(1, Math.ceil(total));
}

/** Compose "0.5" CPUs → Kubernetes "500m". */
export function cpuQuantity(raw: string | undefined): string | undefined {
  if (raw === undefined) return undefined;
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return undefined;
  const milli = Math.round(n * 1000);
  return milli % 1000 === 0 ? String(milli / 1000) : `${milli}m`;
}

/** Compose "512m", "1g", "256M", "1gb" → Kubernetes "512Mi", "1Gi". Docker reads these units as binary. */
export function memoryQuantity(raw: string | undefined): string | undefined {
  if (raw === undefined) return undefined;
  const m = raw.trim().match(/^(\d+(?:\.\d+)?)\s*([bkmg]?)b?$/i);
  if (!m) return undefined;
  const unit = { "": "", b: "", k: "Ki", m: "Mi", g: "Gi" }[m[2].toLowerCase()] ?? "";
  return `${m[1]}${unit}`;
}

/**
 * Compose variable substitution, filled in as if no variable were set (this tool cannot see
 * your shell or .env): `${VAR:-default}` and `${VAR-default}` become the default, `$$` becomes
 * `$`, and anything with no default (`${VAR}`, `$VAR`, `${VAR:?err}`, `${VAR:+alt}`) becomes
 * empty, as Compose does for an unset variable. Those names are returned in `missing`.
 */
export function interpolate(raw: string): { value: string; missing: string[] } {
  const missing: string[] = [];
  const value = raw.replace(/\$\$|\$\{([A-Za-z_][A-Za-z0-9_]*)(?:(:?[-?+])([^}]*))?\}|\$([A-Za-z_][A-Za-z0-9_]*)/g, (all, braced?: string, op?: string, arg?: string, bare?: string) => {
    if (all === "$$") return "$";
    if (op === "-" || op === ":-") return arg ?? "";
    missing.push(braced ?? bare ?? "");
    return "";
  });
  return { value, missing };
}

const SECRET_KEY =/pass(word|wd)?(?![a-z])|secret|token|api_?key|private_?key|access_?key|credential/i;
const CREDENTIAL_URI = /^[a-z][a-z0-9+.-]*:\/\/[^/\s:@]+:[^@\s]+@/i;

/** Whether an environment variable looks like it holds a secret. */
export function looksSecret(name: string, value: string): boolean {
  return SECRET_KEY.test(name) || CREDENTIAL_URI.test(value);
}

const DATABASE_IMAGES = /(^|\/)(mysql|mariadb|postgres|postgresql|mongo|mongodb|redis|valkey|elasticsearch|opensearch|cassandra|rabbitmq|kafka|zookeeper|etcd|minio)(:|$|@|[-_])/i;

/** The port each database listens on by default, which other containers use when Compose lists no port. */
const DATABASE_PORTS: Record<string, number> = {
  mysql: 3306, mariadb: 3306, postgres: 5432, postgresql: 5432, mongo: 27017, mongodb: 27017, redis: 6379, valkey: 6379,
  elasticsearch: 9200, opensearch: 9200, cassandra: 9042, rabbitmq: 5672, kafka: 9092, zookeeper: 2181, etcd: 2379, minio: 9000,
};

/** Companion images whose names start with a database name but hold no data: exporters, admin UIs, dashboards. */
const NOT_DATABASE = /[-_](exporter|express|commander|admin|ui|web|dashboards?|operator|proxy|client|cli|tools?)$/i;

/**
 * The database an image runs, matched on the repository name with any registry, path, tag or
 * digest (`postgres:16`, `docker.io/bitnami/postgresql`, `ghcr.io/x/redis@sha256:...`), and the
 * port it listens on by default. Undefined for anything else, including exporters and admin UIs.
 */
export function databaseImage(image: string): { name: string; port: number } | undefined {
  const repo = (image.split("@")[0].split("/").pop() ?? "").split(":")[0].toLowerCase();
  if (NOT_DATABASE.test(repo)) return undefined;
  const m = repo.match(/^(mysql|mariadb|postgresql|postgres|mongodb|mongo|redis|valkey|elasticsearch|opensearch|cassandra|rabbitmq|kafka|zookeeper|etcd|minio)(?:$|[-_])/);
  return m ? { name: m[1], port: DATABASE_PORTS[m[1]] } : undefined;
}

/* ------------------------------------------------------------------ */
/* Ports                                                               */
/* ------------------------------------------------------------------ */

interface PortSpec {
  target: number;
  published: boolean;
  publishedPort?: number;
  hostIp?: string;
  protocol: "TCP" | "UDP" | "SCTP";
}

function protocolOf(raw: string | undefined): PortSpec["protocol"] {
  const p = (raw ?? "tcp").toLowerCase();
  return p === "udp" ? "UDP" : p === "sctp" ? "SCTP" : "TCP";
}

/** Parse one entry of `ports:`. Returns null with a reason when it cannot be mapped. */
function parsePort(entry: Plain, label = str(entry)): PortSpec | { skip: string } {
  if (isMap(entry)) {
    const target = Number(str(entry.target));
    if (!Number.isInteger(target) || target <= 0) return { skip: `a long-syntax port with no usable target` };
    const pub = str(entry.published);
    return {
      target,
      published: pub !== undefined && pub !== "",
      publishedPort: pub !== undefined && /^\d+$/.test(pub) ? Number(pub) : undefined,
      hostIp: str(entry.host_ip),
      protocol: protocolOf(str(entry.protocol)),
    };
  }
  const raw = str(entry);
  if (raw === undefined) return { skip: "an empty port entry" };
  const [spec, proto] = raw.split("/");
  if (spec.includes("-")) return { skip: `the port range "${label ?? raw}" (list each port, or use a range of Service ports)` };
  // [host_ip:][published:]target, where host_ip may be an IPv6 address in brackets.
  const ipv6 = spec.match(/^\[([^\]]+)\]:(.*)$/);
  const hostIp = ipv6 ? ipv6[1] : undefined;
  const parts = (ipv6 ? ipv6[2] : spec).split(":");
  const target = Number(parts[parts.length - 1]);
  if (!Number.isInteger(target) || target <= 0) return { skip: `the port "${label ?? raw}"` };
  if (parts.length === 1) return { target, published: true, protocol: protocolOf(proto), hostIp };
  const pub = parts[parts.length - 2];
  return {
    target,
    published: true,
    publishedPort: /^\d+$/.test(pub) ? Number(pub) : undefined,
    hostIp: parts.length === 3 ? parts[0] : hostIp,
    protocol: protocolOf(proto),
  };
}

/* ------------------------------------------------------------------ */
/* Healthcheck → readiness probe                                       */
/* ------------------------------------------------------------------ */

const HTTP_CHECK =
  /^(?:curl(?:\s+-[a-zA-Z]+|\s+--(?:fail|silent|show-error|location|head|max-time\s+\d+))*|wget(?:\s+-[a-zA-Z]+|\s+--(?:spider|quiet|tries=\d+|timeout=\d+))*)\s+["']?https?:\/\/(?:localhost|127\.0\.0\.1)(?::(\d+))?(\/[^\s"']*)?["']?(?:\s*\|\|\s*exit\s+1)?$/;

function probeFrom(hc: PlainMap, ports: number[]): { probe?: PlainMap; reason?: string } {
  if (hc.disable === "true") return { reason: "the healthcheck is disabled" };
  const test = hc.test;
  let command: string[] | undefined;
  let shell: string | undefined;
  if (typeof test === "string") shell = test;
  else if (Array.isArray(test)) {
    const [mode, ...rest] = test.map((t) => str(t) ?? "");
    if (mode === "NONE") return { reason: "the healthcheck is disabled" };
    if (mode === "CMD") command = rest;
    else if (mode === "CMD-SHELL") shell = rest.join(" ");
    else return { reason: `the healthcheck test starts with "${mode}" instead of CMD or CMD-SHELL` };
  } else return { reason: "the healthcheck has no test" };

  const timing: PlainMap = {};
  const delay = durationSeconds(str(hc.start_period));
  const period = durationSeconds(str(hc.interval));
  const timeout = durationSeconds(str(hc.timeout));
  const retries = Number(str(hc.retries));
  if (delay !== undefined) timing.initialDelaySeconds = delay;
  if (period !== undefined) timing.periodSeconds = period;
  if (timeout !== undefined) timing.timeoutSeconds = timeout;
  if (Number.isInteger(retries) && retries > 0) timing.failureThreshold = retries;

  // A plain curl/wget against localhost becomes an httpGet probe, which needs no curl in the image.
  const asText = shell ?? command?.join(" ");
  const http = asText?.trim().match(HTTP_CHECK);
  if (http) {
    const port = http[1] ? Number(http[1]) : (ports[0] ?? 80);
    return { probe: { httpGet: { path: http[2] ?? "/", port }, ...timing } };
  }
  const exec = shell !== undefined ? ["sh", "-c", shell] : command!;
  return { probe: { exec: { command: exec }, ...timing } };
}

/* ------------------------------------------------------------------ */
/* Conversion                                                          */
/* ------------------------------------------------------------------ */

/** Keys handled below. Anything else on a service is listed as not carried over. */
const HANDLED = new Set([
  "image", "build", "ports", "expose", "environment", "env_file", "command", "entrypoint", "working_dir", "user",
  "healthcheck", "deploy", "volumes", "depends_on", "restart", "networks", "container_name", "hostname",
  "privileged", "cap_add", "cap_drop", "stdin_open", "tty", "stop_grace_period", "mem_limit", "mem_reservation",
  "cpus", "labels", "links", "network_mode", "secrets", "configs", "extra_hosts", "logging", "tmpfs",
]);

/** Fixed explanations for keys with no direct equivalent. */
const NO_EQUIVALENT: Record<string, string> = {
  depends_on:
    "Kubernetes has no start order: every pod starts at once. Give each service a readiness probe so traffic waits until it is ready, make the app retry its connections, or add an init container that waits for the dependency.",
  restart: "Deployments always restart failed containers, so the restart policy is not needed. For a one-off task, use a Job instead.",
  networks:
    "Pods in a namespace can already reach each other through Service names. To limit who talks to whom, add NetworkPolicies (your cluster's network plugin has to support them).",
  container_name: "Kubernetes names pods itself. Other services reach this one through its Service name instead.",
  links: "Links are not needed: pods reach each other through Service names.",
  network_mode: "Pods have their own network namespace. hostNetwork exists but is rarely the right choice.",
  build: "Kubernetes cannot build images. Build and push the image to a registry from CI, then set its name in the Deployment.",
  privileged: "Not copied. If the container really needs it, set securityContext.privileged: true deliberately; most clusters' security policies block it.",
  cap_add: "Not copied. Add the capabilities you need under securityContext.capabilities.add, after checking you really need them.",
  cap_drop: "Not copied. Set securityContext.capabilities.drop (for example [\"ALL\"]) on the container.",
  labels: "Container labels are not copied. Add any you need as pod labels or annotations.",
  secrets: "Compose secrets are files from your machine. Create a Kubernetes Secret from them and mount it as a volume.",
  configs: "Compose configs are files from your machine. Create a ConfigMap from them and mount it as a volume.",
  extra_hosts: "Use hostAliases in the pod spec, or better, a proper DNS record.",
  logging: "Kubernetes collects container stdout and stderr itself. Configure log shipping at the cluster level.",
  hostname: "Pods get their own hostname. Other services should use the Service name.",
};

interface VolumeSpec {
  type: string;
  source?: string;
  target?: string;
  readOnly: boolean;
}

/** One entry of a service's `volumes:`, short or long syntax. */
function parseVolume(v: Plain): VolumeSpec {
  if (isMap(v)) return { type: str(v.type) ?? "volume", source: str(v.source), target: str(v.target), readOnly: v.read_only === "true" };
  const parts = (str(v) ?? "").split(":");
  if (parts.length === 1) return { type: "anonymous", target: parts[0], readOnly: false };
  const source = parts[0];
  return {
    type: /^[./~]/.test(source) || source.includes("/") || source.startsWith("$") ? "bind" : "volume",
    source,
    target: parts[1],
    readOnly: parts[2]?.split(",").includes("ro") ?? false,
  };
}

/** Claim names of a service's named volumes. */
const namedVolumes = (svc: PlainMap): string[] =>
  list(svc.volumes)
    .map(parseVolume)
    .filter((v) => v.type === "volume" && v.source && v.target)
    .map((v) => dnsName(v.source!));

function containerEnv(
  svc: string,
  env: Plain | undefined,
  secretName: string,
  secretData: PlainMap,
  notes: { warnings: Note[]; notCarried: Note[] },
): PlainMap[] {
  const pairs: [string, string | null][] = [];
  if (isMap(env)) for (const [k, v] of Object.entries(env)) pairs.push([k, v === null ? null : (str(v) ?? "")]);
  else
    for (const item of list(env)) {
      const s = str(item);
      if (!s) continue;
      const eq = s.indexOf("=");
      pairs.push(eq === -1 ? [s, null] : [s.slice(0, eq), s.slice(eq + 1)]);
    }
  const out: PlainMap[] = [];
  for (const [name, value] of pairs) {
    if (value === null) {
      notes.notCarried.push({
        service: svc,
        key: "environment",
        detail: `${name} has no value, so Compose takes it from your shell. Set it in the Deployment or a Secret.`,
      });
      continue;
    }
    if (/\$\{?[A-Za-z_]/.test(value))
      notes.warnings.push({
        service: svc,
        key: "environment",
        detail: `${name} uses Compose variable substitution (${value}). Kubernetes will not fill it in; replace it with the real value.`,
      });
    if (looksSecret(name, value)) {
      secretData[name] = value;
      out.push({ name, valueFrom: { secretKeyRef: { name: secretName, key: name } } });
    } else out.push({ name, value });
  }
  return out;
}

export function convertCompose(text: string, options: ConvertOptions = {}): ConvertResult | { error: string } {
  if (!text.trim()) return { error: "Paste a docker-compose.yml file to convert." };
  const parsed = parsePlainDocuments(text);
  if ("error" in parsed) return { error: parsed.error };
  const root = parsed.docs[0];
  if (!isMap(root)) return { error: "This does not look like a Compose file: the top level should be a map with a services: key." };
  const servicesNode = root.services;
  if (!isMap(servicesNode) || Object.keys(servicesNode).length === 0)
    return { error: "No services: found. A Compose file lists its containers under a top-level services: key." };

  const namespace = options.namespace?.trim() ? dnsName(options.namespace) : undefined;
  const exposure: Exposure = options.exposure ?? "ClusterIP";
  const useStatefulSets = options.statefulSets ?? true;
  const meta = (name: string, extra: PlainMap = {}): PlainMap => ({ name, ...(namespace ? { namespace } : {}), ...extra });

  const warnings: Note[] = [];
  const notCarried: Note[] = [];
  const notes = { warnings, notCarried };

  const topVolumes = isMap(root.volumes) ? root.volumes : {};
  // Top-level networks are covered per service; secrets and configs need a decision of their own.
  for (const key of ["secrets", "configs"]) if (root[key] !== undefined) notCarried.push({ service: "", key, detail: NO_EQUIVALENT[key] });
  for (const [vol, def] of Object.entries(topVolumes))
    if (isMap(def) && (def.external === "true" || isMap(def.external)))
      warnings.push({ service: "", key: "volumes", detail: `The volume ${vol} is external. The claim below creates a new, empty volume; bind it to your existing storage instead.` });

  const secrets: PlainMap[] = [];
  const claims = new Map<string, { name: string; users: string[] }>();
  const workloads: PlainMap[] = [];
  const services: ConvertResult["services"] = [];
  const usedNames = new Map<string, string>();
  let claimTemplateCount = 0;

  // How many services mount each named volume. A volumeClaimTemplate gives each pod a claim of
  // its own, so a database whose volume another service also mounts stays a Deployment.
  const volumeUsers = new Map<string, number>();
  for (const raw of Object.values(servicesNode))
    for (const claim of new Set(namedVolumes(isMap(raw) ? raw : {}))) volumeUsers.set(claim, (volumeUsers.get(claim) ?? 0) + 1);

  for (const [compose, raw] of Object.entries(servicesNode)) {
    const svc = isMap(raw) ? raw : {};
    let name = dnsName(compose);
    if (usedNames.has(name)) name = dnsName(`${name}-${usedNames.size + 1}`);
    usedNames.set(name, compose);
    if (name !== compose)
      warnings.push({ service: compose, key: "name", detail: `Renamed to ${name}: Kubernetes names allow only lowercase letters, digits and dashes. Update any URL that uses ${compose} as a host name.` });

    // Compose variables, filled in with their defaults where they have one
    const unsetVars = new Map<string, Set<string>>();
    const fill = (key: string, v: Plain): Plain => {
      if (typeof v === "string") {
        const r = interpolate(v);
        if (r.missing.length) {
          const names = unsetVars.get(key) ?? new Set<string>();
          r.missing.forEach((m) => names.add(m));
          unsetVars.set(key, names);
        }
        return r.value;
      }
      if (Array.isArray(v)) return v.map((x) => fill(key, x));
      if (isMap(v)) return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, fill(key, x)]));
      return v;
    };

    // Image
    const rawImage = str(svc.image);
    const filledImage = rawImage === undefined ? undefined : str(fill("image", rawImage));
    // With a variable that has no default the image name would be broken, so keep it as written.
    let image = unsetVars.has("image") ? rawImage : filledImage;
    if (!image) {
      image = `REGISTRY/${name}:TAG`;
      warnings.push({ service: compose, key: "image", detail: `Only build: is set, so the image name ${image} is a placeholder. Build and push the image, then put its real name here.` });
    } else if (!unsetVars.has("image")) {
      const last = image.split("/").pop() ?? image;
      if (!last.includes(":") && !last.includes("@"))
        warnings.push({ service: compose, key: "image", detail: `${image} has no tag, so it pulls latest. Pin a version so every pod runs the same code.` });
    }
    if (svc.build !== undefined && str(svc.image)) notCarried.push({ service: compose, key: "build", detail: NO_EQUIVALENT.build });
    else if (svc.build !== undefined) notCarried.push({ service: compose, key: "build", detail: "Kubernetes cannot build images. Build and push it from CI." });

    // A database with a named volume of its own runs as a StatefulSet.
    const database = databaseImage(image);
    const ownVolumes = namedVolumes(svc);
    const stateful = useStatefulSets && !!database && ownVolumes.length > 0 && ownVolumes.every((v) => volumeUsers.get(v) === 1);
    if (useStatefulSets && database && ownVolumes.length > 0 && !stateful)
      warnings.push({
        service: compose,
        key: "volumes",
        detail: `${compose} looks like a database, but another service mounts the same volume, so it stays a Deployment with a shared claim. A StatefulSet would give it a claim of its own.`,
      });

    // Ports
    const ports: PortSpec[] = [];
    for (const entry of list(svc.ports)) {
      const p = parsePort(fill("ports", entry), str(entry));
      if ("skip" in p) notCarried.push({ service: compose, key: "ports", detail: `Skipped ${p.skip}.` });
      else ports.push(p);
    }
    for (const raw of list(svc.expose)) {
      const entry = fill("expose", raw);
      const n = Number(str(entry)?.split("/")[0]);
      if (Number.isInteger(n) && n > 0) ports.push({ target: n, published: false, protocol: protocolOf(str(entry)?.split("/")[1]) });
    }
    for (const [key, names] of unsetVars) {
      const vars = [...names].map((n) => `\${${n}}`).join(", ");
      warnings.push({
        service: compose,
        key,
        detail:
          key === "image"
            ? `The image uses ${vars} with no default, so Compose takes it from your shell or a .env file. It is left as written; put the real image name in.`
            : `${vars} has no default, so Compose takes it from your shell or a .env file. It was read as empty here; check the ports below.`,
      });
    }
    // Compose containers reach each other on any port, so a database often lists none. Its Service
    // needs one, or a host name such as db:5432 in another service would not resolve.
    if (stateful && database && ports.length === 0) {
      ports.push({ target: database.port, published: false, protocol: "TCP" });
      warnings.push({
        service: compose,
        key: "ports",
        detail: `No port is listed, so the Service uses ${database.port}, the port ${database.name} listens on by default. Change it if the container is set to another port.`,
      });
    }
    const seen = new Set<string>();
    const uniquePorts = ports.filter((p) => {
      const k = `${p.target}/${p.protocol}`;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
    const published = uniquePorts.some((p) => p.published);
    for (const p of ports)
      if (p.publishedPort !== undefined && p.publishedPort !== p.target)
        notCarried.push({
          service: compose,
          key: "ports",
          detail: `Compose publishes container port ${p.target} on host port ${p.publishedPort}. The Service listens on ${p.target}, the port other pods use; pick the outside port on your Ingress or load balancer.`,
        });
    for (const p of ports)
      if (p.hostIp && p.hostIp !== "0.0.0.0")
        notCarried.push({ service: compose, key: "ports", detail: `The port is bound to ${p.hostIp} only. The Service is reachable inside the cluster; keep it ClusterIP if it should stay private.` });

    // Environment and secrets
    const secretName = `${name}-secrets`;
    const secretData: PlainMap = {};
    const env = containerEnv(compose, svc.environment, secretName, secretData, notes);
    if (Object.keys(secretData).length > 0) {
      secrets.push({ apiVersion: "v1", kind: "Secret", metadata: meta(secretName), type: "Opaque", stringData: secretData });
      warnings.push({
        service: compose,
        key: "environment",
        detail: `Moved ${Object.keys(secretData).join(", ")} into the Secret ${secretName}. Don't commit that Secret to Git as written: it is only base64-encoded once applied. Use Sealed Secrets, External Secrets or your cloud's secret store.`,
      });
    }
    // env_file: the values are on your machine, so the container reads them from a Secret you
    // create. It gets its own name so it does not collide with the generated ${name}-secrets.
    const envFiles = list(svc.env_file)
      .map((f) => ({ path: isMap(f) ? str(f.path) : str(f), required: !(isMap(f) && f.required === "false") }))
      .filter((f): f is { path: string; required: boolean } => !!f.path);
    const envFileSecret = `${name}-env`;
    if (envFiles.length)
      notCarried.push({
        service: compose,
        key: "env_file",
        detail: `${envFiles.map((f) => f.path).join(", ")} ${envFiles.length > 1 ? "are" : "is"} read from your machine, so the values are unknown here. The container loads them with envFrom from the Secret ${envFileSecret}; create it with kubectl create secret generic ${envFileSecret} ${envFiles.map((f) => `--from-env-file=${f.path}`).join(" ")} before you apply.`,
      });

    // Container
    const container: PlainMap = { name, image };
    const entrypoint = svc.entrypoint;
    const command = svc.command;
    const toArgs = (v: Plain | undefined): string[] | undefined =>
      typeof v === "string" ? shellSplit(v) : Array.isArray(v) ? v.map((x) => str(x) ?? "") : undefined;
    const cmd = toArgs(entrypoint);
    const args = toArgs(command);
    if (cmd && cmd.length) container.command = cmd;
    if (args && args.length) container.args = args;
    if (str(svc.working_dir)) container.workingDir = str(svc.working_dir)!;
    if (uniquePorts.length)
      container.ports = uniquePorts.map((p) => ({ containerPort: p.target, ...(p.protocol !== "TCP" ? { protocol: p.protocol } : {}) }));
    if (env.length) container.env = env;
    if (envFiles.length)
      container.envFrom = [{ secretRef: { name: envFileSecret, ...(envFiles.every((f) => !f.required) ? { optional: true } : {}) } }];
    if (svc.stdin_open === "true") container.stdin = true;
    if (svc.tty === "true") container.tty = true;

    // Resources
    const deploy = isMap(svc.deploy) ? svc.deploy : {};
    const res = isMap(deploy.resources) ? deploy.resources : {};
    const limits = isMap(res.limits) ? res.limits : {};
    const reservations = isMap(res.reservations) ? res.reservations : {};
    const limitCpu = cpuQuantity(str(limits.cpus) ?? str(svc.cpus));
    const limitMem = memoryQuantity(str(limits.memory) ?? str(svc.mem_limit));
    const reqCpu = cpuQuantity(str(reservations.cpus));
    const reqMem = memoryQuantity(str(reservations.memory) ?? str(svc.mem_reservation));
    const resources: PlainMap = {};
    if (reqCpu || reqMem) resources.requests = { ...(reqCpu ? { cpu: reqCpu } : {}), ...(reqMem ? { memory: reqMem } : {}) };
    if (limitCpu || limitMem) resources.limits = { ...(limitCpu ? { cpu: limitCpu } : {}), ...(limitMem ? { memory: limitMem } : {}) };
    if (Object.keys(resources).length) container.resources = resources;
    else
      warnings.push({
        service: compose,
        key: "resources",
        detail: "No CPU or memory set. Add requests and limits so the scheduler can place the pod and one container cannot starve the node.",
      });

    // Healthcheck
    if (isMap(svc.healthcheck)) {
      const { probe, reason } = probeFrom(svc.healthcheck, uniquePorts.map((p) => p.target));
      if (probe) container.readinessProbe = probe;
      else if (reason) notCarried.push({ service: compose, key: "healthcheck", detail: `No probe added: ${reason}.` });
    }

    // User
    const user = str(svc.user);
    const security: PlainMap = {};
    if (user) {
      const m = user.match(/^(\d+)(?::(\d+))?$/);
      if (m) {
        security.runAsUser = Number(m[1]);
        if (m[2]) security.runAsGroup = Number(m[2]);
      } else
        notCarried.push({ service: compose, key: "user", detail: `Kubernetes needs a numeric user ID; "${user}" is a name. Look up its ID in the image and set securityContext.runAsUser.` });
    }
    if (Object.keys(security).length) container.securityContext = security;

    // Volumes
    const volumes: PlainMap[] = [];
    const mounts: PlainMap[] = [];
    let usesClaim = false;
    const addMount = (volName: string, target: string, readOnly: boolean) => {
      mounts.push({ name: volName, mountPath: target, ...(readOnly ? { readOnly: true } : {}) });
    };
    let emptyDirCount = 0;
    const claimTemplates: PlainMap[] = [];
    for (const v of list(svc.volumes)) {
      const { type, source, target, readOnly } = parseVolume(v);
      if (!target) continue;
      if (type === "bind") {
        notCarried.push({
          service: compose,
          key: "volumes",
          detail: `The bind mount ${source} → ${target} uses a folder on your machine. For config files, use a ConfigMap; for data, a PersistentVolumeClaim; for code, build it into the image.`,
        });
      } else if (type === "volume" && source && stateful) {
        // The StatefulSet creates the claim from a template; the mount refers to the template by name.
        const claimName = dnsName(source);
        if (!claimTemplates.some((t) => isMap(t.metadata) && t.metadata.name === claimName)) {
          claimTemplates.push({
            metadata: { name: claimName },
            spec: { accessModes: ["ReadWriteOnce"], resources: { requests: { storage: "1Gi" } } },
          });
          claimTemplateCount++;
        }
        addMount(claimName, target, readOnly);
      } else if (type === "volume" && source) {
        const claimName = dnsName(source);
        const claim = claims.get(claimName) ?? { name: claimName, users: [] };
        claim.users.push(compose);
        claims.set(claimName, claim);
        if (!volumes.some((x) => x.name === claimName)) volumes.push({ name: claimName, persistentVolumeClaim: { claimName } });
        addMount(claimName, target, readOnly);
        usesClaim = true;
      } else if (type === "tmpfs") {
        const volName = `tmp-${++emptyDirCount}`;
        volumes.push({ name: volName, emptyDir: { medium: "Memory" } });
        addMount(volName, target, false);
      } else {
        const volName = `scratch-${++emptyDirCount}`;
        volumes.push({ name: volName, emptyDir: {} });
        addMount(volName, target, readOnly);
        notCarried.push({ service: compose, key: "volumes", detail: `${target} is an anonymous volume. It became an emptyDir, which is wiped whenever the pod is replaced.` });
      }
    }
    for (const t of list(svc.tmpfs)) {
      const target = str(t)?.split(":")[0];
      if (!target) continue;
      const volName = `tmp-${++emptyDirCount}`;
      volumes.push({ name: volName, emptyDir: { medium: "Memory" } });
      addMount(volName, target, false);
    }
    if (mounts.length) container.volumeMounts = mounts;

    // Keys with no equivalent
    for (const key of Object.keys(svc)) {
      if (key in NO_EQUIVALENT && key !== "build" && key !== "secrets" && key !== "configs") {
        if (key === "depends_on") {
          const deps = isMap(svc.depends_on) ? Object.keys(svc.depends_on) : list(svc.depends_on).map((d) => str(d) ?? "");
          notCarried.push({ service: compose, key, detail: `Waits for ${deps.filter(Boolean).join(", ")}. ${NO_EQUIVALENT.depends_on}` });
        } else if (key === "restart" && str(svc.restart) === "no") {
          notCarried.push({ service: compose, key, detail: "restart: \"no\" means it runs once. A Deployment restarts it forever; use a Job if it is a one-off task." });
        } else notCarried.push({ service: compose, key, detail: NO_EQUIVALENT[key] });
      } else if (key === "secrets" || key === "configs") notCarried.push({ service: compose, key, detail: NO_EQUIVALENT[key] });
      else if (!HANDLED.has(key))
        notCarried.push({ service: compose, key, detail: `${key} has no direct Kubernetes equivalent in this converter. Check whether you need it.` });
    }

    // Workload
    const replicas = Number(str(deploy.replicas));
    const labels = { app: name };
    const podSpec: PlainMap = { containers: [container] };
    if (volumes.length) podSpec.volumes = volumes;
    const grace = durationSeconds(str(svc.stop_grace_period));
    if (grace !== undefined) podSpec.terminationGracePeriodSeconds = grace;
    const headless = dnsName(`${name.slice(0, 54)}-headless`);
    if (stateful) {
      // podManagementPolicy (OrderedReady) and updateStrategy (RollingUpdate) keep their defaults:
      // with one replica the old pod stops before the new one starts, so the disk is never shared.
      workloads.push({
        apiVersion: "apps/v1",
        kind: "StatefulSet",
        metadata: meta(name, { labels }),
        spec: {
          serviceName: headless,
          replicas: 1,
          selector: { matchLabels: labels },
          template: { metadata: { labels }, spec: podSpec },
          volumeClaimTemplates: claimTemplates,
        },
      });
      const claimNames = claimTemplates.map((t) => `${(t.metadata as PlainMap).name}-${name}-0`);
      warnings.push({
        service: compose,
        key: "volumes",
        detail: `${compose} looks like a database, so it is a StatefulSet with one replica. Its disk comes from volumeClaimTemplates as the claim ${claimNames.join(" and ")}, which stays when the StatefulSet is deleted or scaled down. Raising replicas does not replicate the database: each new pod gets its own empty disk and runs as a separate server. For replicas, use the database's own replication through an operator, or a managed database.`,
      });
      if (Number.isInteger(replicas) && replicas > 1)
        notCarried.push({
          service: compose,
          key: "deploy",
          detail: `Compose asks for ${replicas} replicas. The StatefulSet runs 1, because more copies of a database are separate servers with separate data, not a cluster.`,
        });
    } else {
      const spec: PlainMap = {
        replicas: Number.isInteger(replicas) && replicas >= 0 ? replicas : 1,
        selector: { matchLabels: labels },
        ...(usesClaim ? { strategy: { type: "Recreate" } } : {}),
        template: { metadata: { labels }, spec: podSpec },
      };
      workloads.push({ apiVersion: "apps/v1", kind: "Deployment", metadata: meta(name, { labels }), spec });
      if (usesClaim && DATABASE_IMAGES.test(image))
        warnings.push({
          service: compose,
          key: "volumes",
          detail: `${compose} looks like a database. It is a single-replica Deployment with the Recreate strategy here, which is safe; for anything bigger, use a StatefulSet, an operator or a managed database.`,
        });
      else if (usesClaim)
        warnings.push({
          service: compose,
          key: "volumes",
          detail: "Uses a ReadWriteOnce volume, so the Deployment uses the Recreate strategy: the old pod stops before the new one starts, which means a short gap on each update.",
        });
    }

    // Service
    if (uniquePorts.length) {
      const type: Exposure = published ? exposure : "ClusterIP";
      const many = uniquePorts.length > 1;
      const servicePorts = uniquePorts.map((p) => ({
        ...(many ? { name: `${p.protocol.toLowerCase()}-${p.target}` } : {}),
        port: p.target,
        targetPort: p.target,
        ...(p.protocol !== "TCP" ? { protocol: p.protocol } : {}),
      }));
      workloads.push({
        apiVersion: "v1",
        kind: "Service",
        metadata: meta(name, { labels }),
        spec: {
          ...(type !== "ClusterIP" ? { type } : {}),
          selector: labels,
          ports: servicePorts,
        },
      });
      // A StatefulSet's governing Service: headless, so each pod gets a stable DNS name
      // (db-0.db-headless). Other services keep using the normal Service above.
      if (stateful)
        workloads.push({
          apiVersion: "v1",
          kind: "Service",
          metadata: meta(headless, { labels }),
          spec: { clusterIP: "None", selector: labels, ports: servicePorts },
        });
    }
    services.push({ compose, name, ports: uniquePorts.map((p) => p.target), published });
  }

  // Claims
  const pvcs: PlainMap[] = [];
  for (const claim of claims.values()) {
    pvcs.push({
      apiVersion: "v1",
      kind: "PersistentVolumeClaim",
      metadata: meta(claim.name),
      spec: { accessModes: ["ReadWriteOnce"], resources: { requests: { storage: "1Gi" } } },
    });
    if (claim.users.length > 1)
      warnings.push({
        service: "",
        key: "volumes",
        detail: `The volume ${claim.name} is shared by ${claim.users.join(" and ")}. A ReadWriteOnce claim can only be mounted on one node at a time, so either keep those pods together or use storage that supports ReadWriteMany.`,
      });
  }
  if (pvcs.length || claimTemplateCount)
    warnings.push({
      service: "",
      key: "volumes",
      detail: `The ${pvcs.length ? "PersistentVolumeClaim" : "volumeClaimTemplates"} size (1Gi) is a placeholder; Compose volumes have no size. Set what you need. The cluster's default storage class provides the disk.`,
    });

  if (exposure !== "ClusterIP" && services.some((s) => s.published))
    warnings.push({
      service: "",
      key: "ports",
      detail:
        exposure === "NodePort"
          ? "Services that published a port are NodePort: Kubernetes picks a port on every node, by default between 30000 and 32767."
          : "Services that published a port are LoadBalancer: on a cloud cluster each one creates its own load balancer, which is billed separately. One Ingress in front of them is usually cheaper.",
    });

  const docs: PlainMap[] = [];
  if (namespace) docs.push({ apiVersion: "v1", kind: "Namespace", metadata: { name: namespace } });
  docs.push(...secrets, ...pvcs, ...workloads);

  return {
    yaml: toYamlDocuments(docs),
    resources: docs.map((d) => ({ kind: str(d.kind) ?? "", name: str((d.metadata as PlainMap).name) ?? "" })),
    services,
    claimTemplates: claimTemplateCount,
    warnings,
    notCarried,
  };
}
