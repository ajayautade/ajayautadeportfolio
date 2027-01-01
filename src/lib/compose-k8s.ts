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
import { parseEnv } from "./env-file";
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
  /** The text of the .env file next to the Compose file, which fills in ${VARIABLES}. */
  env?: string;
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
 * Compose variable substitution with the variables of a .env file: `${VAR:-default}` and
 * `${VAR-default}` fall back to the default, `${VAR:+alt}` is alt when the variable is set, and `$$` is
 * a plain `$`. A variable with no value and no default is returned in `missing`; it becomes empty, as in
 * Compose, or stays as written with `keep`.
 */
export function interpolate(raw: string, vars: ReadonlyMap<string, string> = new Map(), keep = false): { value: string; missing: string[] } {
  const missing: string[] = [];
  const value = raw.replace(/\$\$|\$\{([A-Za-z_][A-Za-z0-9_]*)(?:(:?[-?+])([^}]*))?\}|\$([A-Za-z_][A-Za-z0-9_]*)/g, (all, braced?: string, op?: string, arg?: string, bare?: string) => {
    if (all === "$$") return "$";
    const name = braced ?? bare ?? "";
    const set = vars.get(name);
    const known = set !== undefined && (set !== "" || !op?.startsWith(":"));
    if (op === "+" || op === ":+") return known ? (arg ?? "") : "";
    if (known) return set;
    if (op === "-" || op === ":-") return arg ?? "";
    missing.push(name);
    return keep ? all : "";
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
  if (spec.includes("-")) return { skip: `the port range "${label ?? raw}" (list the ports the container really uses)` };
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

/** "8000-8002:9000-9002" → one entry per port. Longer ranges stay as they are, and are reported. */
function eachPort(entry: Plain): Plain[] {
  const m = str(entry)?.match(/^((?:\d+\.){3}\d+:|\[[^\]]+\]:)?(?:(\d+)(?:-(\d+))?:)?(\d+)-(\d+)(\/\w+)?$/);
  if (!m) return [entry];
  const [, host = "", from, to, first, last, protocol = ""] = m;
  const size = Number(last) - Number(first);
  if (size < 1 || size >= 20 || (from && to && Number(to) - Number(from) !== size)) return [entry];
  return Array.from({ length: size + 1 }, (_, i) => `${host}${from ? `${Number(from) + (to ? i : 0)}:` : ""}${Number(first) + i}${protocol}`);
}

/* ------------------------------------------------------------------ */
/* Files: bind mounts, configs and secrets                             */
/* ------------------------------------------------------------------ */

const PRIVATE_FILE = /\.(?:key|pem|p12|pfx|jks)$|(?:^|\/)id_[a-z0-9]+$|secret|password|credential/i;
const CONFIG_FILE = /\.(?:conf|cnf|cfg|ini|ya?ml|json|toml|properties|env|xml|sql|sh|txt|crt|cer|key|pem|p12|pfx|jks|tmpl|template|tpl|html|rules)$|(?:^|\/)(?:Caddyfile|\.htpasswd)$/i;
/** Folders an image reads its settings from, which hold a few small files. */
const CONFIG_FOLDER = /(?:initdb|conf|config|rules|provisioning|entrypoint|cron|sites-enabled|sites-available)\.d\/?$|\/(?:provisioning(?:\/\w+)?|sites-enabled|sites-available|templates)\/?$/;
const fileName = (path: string) => path.replace(/\/+$/, "").split("/").pop() ?? path;
/** A ConfigMap or Secret key: letters, digits, dashes, underscores and dots. */
const dataKey = (name: string) => name.replace(/[^\w.-]+/g, "-");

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
  "read_only", "shm_size", "group_add", "security_opt", "init", "platform", "profiles", "develop", "pull_policy", "scale",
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
  labels: "Container labels are not copied. Add any you need as pod labels or annotations.",
  extra_hosts: "Use hostAliases in the pod spec, or better, a proper DNS record.",
  logging: "Kubernetes collects container stdout and stderr itself. Configure log shipping at the cluster level.",
  profiles: "Kubernetes has no profiles, so it is included here. Delete its objects from the YAML if you only start it now and then.",
  develop: "develop is for working on your own machine. Nothing in a cluster needs it.",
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
  const vars = new Map(parseEnv(options.env ?? "").pairs.map((p) => [p.key, p.value]));
  for (const [vol, def] of Object.entries(topVolumes))
    if (isMap(def) && (def.external === "true" || isMap(def.external)))
      warnings.push({ service: "", key: "volumes", detail: `The volume ${vol} is external. The claim below creates a new, empty volume; bind it to your existing storage instead.` });

  const secrets: PlainMap[] = [];
  const configMaps: PlainMap[] = [];
  /** Objects made from files on your machine, with the command that creates each. */
  const fromFiles = new Map<string, string>();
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

  // Services that another one waits for until they have finished: migrations and other one-off work.
  const finishes = new Set(
    Object.values(servicesNode).flatMap((raw) =>
      isMap(raw) && isMap(raw.depends_on) ? Object.entries(raw.depends_on).flatMap(([dep, how]) => (isMap(how) && str(how.condition) === "service_completed_successfully" ? [dep] : [])) : [],
    ),
  );
  // "api:3000" in another service's settings says which port a service that lists none is reached on.
  const calledOn = new Map<string, { port: number; by: string }>();
  for (const [by, raw] of Object.entries(servicesNode)) {
    const settings = isMap(raw) ? [...(isMap(raw.environment) ? Object.values(raw.environment) : list(raw.environment)), ...list(raw.command)] : [];
    for (const text of settings)
      for (const [, host, port] of (interpolate(str(text) ?? "", vars).value).matchAll(/(?<![\w.-])([A-Za-z][\w-]*):(\d{2,5})(?!\d)/g))
        if (host in servicesNode && host !== by && !calledOn.has(host)) calledOn.set(host, { port: Number(port), by });
  }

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
        // An empty port or image name would break the file, but a setting is better left where you can see it
        const r = interpolate(v, vars, !["ports", "expose", "image"].includes(key));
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
    for (const { written, filled } of list(svc.ports).flatMap((written) => eachPort(fill("ports", written)).map((filled) => ({ written, filled })))) {
      const p = parsePort(filled, str(written));
      if ("skip" in p) notCarried.push({ service: compose, key: "ports", detail: `Skipped ${p.skip}.` });
      else ports.push(p);
    }
    for (const raw of list(svc.expose)) {
      const entry = fill("expose", raw);
      const n = Number(str(entry)?.split("/")[0]);
      if (Number.isInteger(n) && n > 0) ports.push({ target: n, published: false, protocol: protocolOf(str(entry)?.split("/")[1]) });
    }
    const environment = fill("environment", svc.environment ?? null);
    const entrypoint = fill("entrypoint", svc.entrypoint ?? null);
    const command = fill("command", svc.command ?? null);
    const healthcheck = fill("healthcheck", svc.healthcheck ?? null);
    for (const [key, names] of unsetVars) {
      const missing = [...names].map((n) => `\${${n}}`).join(", ");
      warnings.push({
        service: compose,
        key,
        detail:
          key === "image"
            ? `The image uses ${missing} with no default. It is left as written; paste your .env file to fill it in, or put the real image name in.`
            : key === "ports" || key === "expose"
              ? `${missing} has no default, so it was read as empty here. Paste your .env file to fill it in, or check the ports below.`
              : `${missing} has no value here and is left as written. Kubernetes will not fill it in: paste your .env file, or replace it in the YAML.`,
      });
    }
    // Compose containers reach each other on any port, so a database often lists none. Its Service
    // needs one, or a host name such as db:5432 in another service would not resolve.
    const called = calledOn.get(compose);
    if (ports.length === 0 && !database && called && !finishes.has(compose)) {
      ports.push({ target: called.port, published: false, protocol: "TCP" });
      warnings.push({ service: compose, key: "ports", detail: `No port is listed, but ${called.by} calls ${compose}:${called.port}, so the Service uses ${called.port}. Without a Service the name ${compose} would not resolve.` });
    }
    if (database && ports.length === 0) {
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
    const env = containerEnv(compose, environment === null ? undefined : environment, secretName, secretData, notes);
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
    const toArgs = (v: Plain | undefined): string[] | undefined =>
      typeof v === "string" ? shellSplit(v) : Array.isArray(v) ? v.map((x) => str(x) ?? "") : undefined;
    const cmd = toArgs(entrypoint);
    const args = toArgs(command);
    if (cmd && cmd.length) container.command = cmd;
    if (args && args.length) container.args = args;
    if (str(svc.working_dir)) container.workingDir = str(fill("working_dir", svc.working_dir!))!;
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
    const once = finishes.has(compose) || (str(svc.restart) === "no" && ports.length === 0 && !stateful);
    if (isMap(healthcheck) && !once) {
      const { probe, reason } = probeFrom(healthcheck, uniquePorts.map((p) => p.target));
      if (probe) container.readinessProbe = probe;
      else if (reason) notCarried.push({ service: compose, key: "healthcheck", detail: `No probe added: ${reason}.` });
    }

    // User
    const user = svc.user === undefined ? undefined : str(fill("user", svc.user));
    const security: PlainMap = {};
    if (user) {
      const m = user.match(/^(\d+)(?::(\d+))?$/);
      if (m) {
        security.runAsUser = Number(m[1]);
        if (m[2]) security.runAsGroup = Number(m[2]);
      } else
        notCarried.push({ service: compose, key: "user", detail: `Kubernetes needs a numeric user ID; "${user}" is a name. Look up its ID in the image and set securityContext.runAsUser.` });
    }
    if (str(svc.read_only) === "true") security.readOnlyRootFilesystem = true;
    if (list(svc.security_opt).some((o) => /^no-new-privileges(?:[:=]true)?$/.test(str(o) ?? ""))) security.allowPrivilegeEscalation = false;
    const otherOpts = list(svc.security_opt).map((o) => str(o) ?? "").filter((o) => o && !/^no-new-privileges(?:[:=]true)?$/.test(o));
    if (otherOpts.length)
      notCarried.push({ service: compose, key: "security_opt", detail: `${otherOpts.join(", ")} ${otherOpts.length > 1 ? "are" : "is"} not carried over. Kubernetes sets seccomp, AppArmor and SELinux in securityContext, under seccompProfile, appArmorProfile and seLinuxOptions.` });
    const drop = list(svc.cap_drop).map((c) => (str(c) ?? "").replace(/^CAP_/i, "").toUpperCase()).filter(Boolean);
    if (drop.length) security.capabilities = { drop };
    if (Object.keys(security).length) container.securityContext = security;

    // Volumes
    const volumes: PlainMap[] = [];
    const mounts: PlainMap[] = [];
    let usesClaim = false;
    const addMount = (volName: string, target: string, readOnly: boolean, subPath?: string) => {
      mounts.push({ name: volName, mountPath: target, ...(subPath ? { subPath } : {}), ...(readOnly ? { readOnly: true } : {}) });
    };
    // A new cloud disk has a lost+found folder in it, and these databases refuse to start in a folder that
    // is not empty. A folder inside the disk is.
    const dataFolder = (target: string) => (/^\/var\/lib\/(?:postgresql\/data|mysql)\/?$/.test(target) ? "data" : undefined);
    const fileObject = (kind: "ConfigMap" | "Secret", object: string, from: string, what: string) => {
      const command = `kubectl create ${kind === "Secret" ? "secret generic" : "configmap"} ${object}${namespace ? ` -n ${namespace}` : ""} --from-file=${/[^\w@%+=:,./-]/.test(from) ? `'${from}'` : from}`;
      if (fromFiles.has(object)) return;
      fromFiles.set(object, command);
      notCarried.push({ service: compose, key: "volumes", detail: `${what}. The file is on your machine, so create the ${kind} it is read from before you apply: ${command}` });
    };
    let emptyDirCount = 0;
    const claimTemplates: PlainMap[] = [];
    for (const v of list(svc.volumes)) {
      const { type, source, target, readOnly } = parseVolume(v);
      if (!target) continue;
      if (type === "bind" && source && /docker\.sock$/.test(source)) {
        notCarried.push({ service: compose, key: "volumes", detail: "The Docker socket is not there to mount: clusters run containers with containerd. A tool that lists or starts containers needs the Kubernetes API and a ServiceAccount with rights instead." });
      } else if (type === "bind" && source && (CONFIG_FILE.test(source) || CONFIG_FILE.test(target) || CONFIG_FOLDER.test(target))) {
        // One file or a folder of settings: small enough for a ConfigMap, or a Secret when it is a key
        const folder = !CONFIG_FILE.test(source) && !CONFIG_FILE.test(target);
        const secret = PRIVATE_FILE.test(source);
        const kind = secret ? "Secret" : "ConfigMap";
        const key = dataKey(fileName(folder ? target : source));
        const object = dnsName(`${name}-${folder ? `${fileName(target)}` : fileName(source)}`);
        const volName = object;
        if (!volumes.some((x) => x.name === volName)) volumes.push({ name: volName, ...(secret ? { secret: { secretName: object } } : { configMap: { name: object } }) });
        mounts.push({ name: volName, mountPath: target.replace(/(.)\/$/, "$1"), ...(folder ? {} : { subPath: key }), readOnly: true });
        fileObject(kind, object, folder ? source : `${key}=${source}`, `${source} is mounted at ${target}`);
      } else if (type === "bind") {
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
        addMount(claimName, target, readOnly, dataFolder(target));
      } else if (type === "volume" && source) {
        const claimName = dnsName(source);
        const claim = claims.get(claimName) ?? { name: claimName, users: [] };
        claim.users.push(compose);
        claims.set(claimName, claim);
        if (!volumes.some((x) => x.name === claimName)) volumes.push({ name: claimName, persistentVolumeClaim: { claimName } });
        addMount(claimName, target, readOnly, database && dataFolder(target));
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
    // Compose secrets and configs: files at /run/secrets/NAME and /NAME, unless the service says where
    for (const key of ["secrets", "configs"] as const)
      for (const use of list(svc[key])) {
        const source = isMap(use) ? str(use.source) : str(use);
        if (!source) continue;
        const kind = key === "secrets" ? "Secret" : "ConfigMap";
        const all = root[key];
        const def = isMap(all) && isMap(all[source]) ? all[source] : {};
        const wanted = isMap(use) ? str(use.target) : undefined;
        const target = wanted?.startsWith("/") ? wanted : `${key === "secrets" ? "/run/secrets/" : "/"}${wanted ?? source}`;
        const object = dnsName(str(def.name) ?? source);
        const item = dataKey(source);
        const volName = dnsName(`${key === "secrets" ? "secret" : "config"}-${source}`);
        volumes.push({ name: volName, ...(kind === "Secret" ? { secret: { secretName: object } } : { configMap: { name: object } }) });
        mounts.push({ name: volName, mountPath: target, subPath: item, readOnly: true });
        const content = str(def.content);
        const file = str(def.file);
        if (content !== undefined) {
          const data = { [item]: interpolate(content, vars, true).value };
          const into = kind === "Secret" ? secrets : configMaps;
          if (!into.some((o) => isMap(o.metadata) && o.metadata.name === object)) into.push({ apiVersion: "v1", kind, metadata: meta(object), ...(kind === "Secret" ? { type: "Opaque", stringData: data } : { data }) });
        } else fileObject(kind, object, `${item}=${file ?? `./${source}`}`, file ? `${file} is mounted at ${target}` : `${source} is ${def.external === "true" ? "kept outside this file" : "not a file here"} and is mounted at ${target}`);
      }
    const shm = memoryQuantity(str(svc.shm_size));
    if (shm) {
      volumes.push({ name: "shm", emptyDir: { medium: "Memory", sizeLimit: shm } });
      mounts.push({ name: "shm", mountPath: "/dev/shm" });
    }
    if (mounts.length) container.volumeMounts = mounts;

    // Names added to /etc/hosts. host-gateway stands for your own machine, which a cluster does not have.
    const hosts = (isMap(svc.extra_hosts) ? Object.entries(svc.extra_hosts).map(([h, ip]) => [h, str(ip) ?? ""]) : list(svc.extra_hosts).map((e) => (str(e) ?? "").split(/[:=]([\s\S]*)/).slice(0, 2))) as string[][];
    const hostAliases = hosts.filter(([, ip]) => /^[\d.]+$|^[0-9a-f:]+$/i.test(ip ?? "")).map(([hostname, ip]) => ({ ip, hostnames: [hostname] }));

    // Keys with no equivalent
    for (const key of Object.keys(svc)) {
      if (key in NO_EQUIVALENT && key !== "build" && !(key === "extra_hosts" && hostAliases.length > 0)) {
        if (key === "depends_on") {
          const deps = isMap(svc.depends_on) ? Object.keys(svc.depends_on) : list(svc.depends_on).map((d) => str(d) ?? "");
          notCarried.push({ service: compose, key, detail: `Waits for ${deps.filter(Boolean).join(", ")}. ${NO_EQUIVALENT.depends_on}` });
        } else if (key === "restart" && once) {
          continue;
        } else if (key === "restart" && str(svc.restart) === "no") {
          notCarried.push({ service: compose, key, detail: "restart: \"no\" means it runs once. A Deployment restarts it forever; use a Job if it is a one-off task." });
        } else notCarried.push({ service: compose, key, detail: NO_EQUIVALENT[key] });
      } else if (!HANDLED.has(key))
        notCarried.push({ service: compose, key, detail: `${key} has no direct Kubernetes equivalent in this converter. Check whether you need it.` });
    }

    // Workload
    const replicas = Number(str(deploy.replicas) ?? str(svc.scale));
    const labels = { app: name };
    const podSpec: PlainMap = { containers: [container] };
    if (volumes.length) podSpec.volumes = volumes;
    const grace = durationSeconds(str(svc.stop_grace_period));
    if (grace !== undefined) podSpec.terminationGracePeriodSeconds = grace;
    if (hostAliases.length) podSpec.hostAliases = hostAliases;
    const groups = list(svc.group_add).map((g) => Number(str(g))).filter(Number.isInteger);
    if (groups.length) podSpec.securityContext = { supplementalGroups: groups };
    const groupNames = list(svc.group_add).map((g) => str(g) ?? "").filter((g) => g && !Number.isInteger(Number(g)));
    if (groupNames.length)
      notCarried.push({ service: compose, key: "group_add", detail: `Kubernetes needs numeric group IDs, and ${groupNames.map((g) => `"${g}"`).join(", ")} ${groupNames.length > 1 ? "are names" : "is a name"}. Look the ID up in the image and add it to supplementalGroups.` });
    const arch = str(svc.platform)?.match(/^linux\/(amd64|arm64)/)?.[1];
    if (arch) podSpec.nodeSelector = { "kubernetes.io/arch": arch };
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
    } else if (once) {
      const retries = str(svc.restart)?.match(/^on-failure(?::(\d+))?/);
      // In Compose it starts after the database. Here both start together, so the first tries can fail.
      const waits = (isMap(svc.depends_on) ? Object.keys(svc.depends_on) : list(svc.depends_on)).length > 0;
      podSpec.restartPolicy = retries ? "OnFailure" : "Never";
      workloads.push({
        apiVersion: "batch/v1",
        kind: "Job",
        metadata: meta(name, { labels }),
        spec: { backoffLimit: retries ? Number(retries[1] ?? 6) : waits ? 6 : 0, template: { metadata: { labels }, spec: podSpec } },
      });
      warnings.push({
        service: compose,
        key: finishes.has(compose) ? "depends_on" : "restart",
        detail: `${compose} runs once and stops, so it is a Job. A finished Job does not run again when you apply the same file: delete it first with kubectl delete job ${name}, or run it from your deploy pipeline.${waits && !retries ? " It is tried up to 6 more times, because what it depends on may not be up yet." : ""}${finishes.has(compose) ? " The services that waited for it now start at the same time, so they have to cope until it is done." : ""}`,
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
    if (uniquePorts.length && !once) {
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
  docs.push(...secrets, ...configMaps, ...pvcs, ...workloads);

  return {
    yaml: toYamlDocuments(docs),
    resources: docs.map((d) => ({ kind: str(d.kind) ?? "", name: str((d.metadata as PlainMap).name) ?? "" })),
    services,
    claimTemplates: claimTemplateCount,
    warnings,
    notCarried,
  };
}
