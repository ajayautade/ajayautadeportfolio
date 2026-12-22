/**
 * Converts networking.k8s.io/v1 Ingress objects written for the community ingress-nginx controller to
 * Gateway API v1 objects (Gateway, HTTPRoute, ReferenceGrant).
 *
 * Checked on 2026-12-22 against:
 * - the Gateway API v1.7.1 Standard channel CRDs (field names, enums, limits and validation rules);
 * - the archived ingress-nginx source (annotation parsers, nginx.tmpl, template.go, location.go, controller.go)
 *   for what each annotation really does;
 * - ingress2gateway v1.2.0 (providers/ingressnginx) for the mappings, with its own test cases reused in the tests.
 *
 * An annotation is converted only when the Gateway API field does the same thing. Everything else is reported,
 * with a pointer to what to look at instead, and nothing is dropped without a line in the result.
 */
import { isMap, parsePlainDocuments, toYamlDocuments, type Plain, type PlainMap } from "./yaml";
import { MANUAL_ANNOTATIONS, OTHER_ANNOTATIONS } from "./ingress-annotations";

export const NGINX_PREFIX = "nginx.ingress.kubernetes.io/";
export const MAX_INGRESS_INPUT = 200_000;
/** Limits set by the CRDs. */
const MAX_RULES = 16;
const MAX_LISTENERS = 64;
const API_VERSION = "gateway.networking.k8s.io/v1";

export interface GatewayOptions {
  gatewayClassName?: string;
  gatewayName?: string;
  /** Empty: the namespace of the Ingresses. */
  gatewayNamespace?: string;
  /** Numbers for Service ports the Ingress refers to by name, by NamedPort.key. */
  portNumbers?: Record<string, string>;
}

export type AnnotationStatus = "converted" | "no-change" | "manual";

export interface AnnotationRow {
  /** Ingresses that carry it with this outcome. */
  ingresses: string[];
  key: string;
  status: AnnotationStatus;
  /** The converted route loses protection or sends traffic to the wrong place until this is dealt with. */
  blocker: boolean;
  detail: string;
}

export interface GatewayNote {
  where: string;
  detail: string;
}

export interface NamedPort {
  key: string;
  namespace: string;
  service: string;
  portName: string;
  /** Known number, from the pasted Service or from the options. */
  number?: number;
  source?: "service" | "option";
}

export interface GatewayResult {
  yaml: string;
  objects: { kind: string; name: string; namespace: string }[];
  ingressCount: number;
  annotations: AnnotationRow[];
  /** Must be dealt with before applying. */
  fixes: GatewayNote[];
  /** Worth checking; the result can be applied without it. */
  checks: GatewayNote[];
  namedPorts: NamedPort[];
  skipped: string[];
}

interface Ing {
  name: string;
  namespace: string;
  /** `namespace/name`, or just the name when no namespace is known. */
  id: string;
  ann: Record<string, string>;
  spec: PlainMap;
  className: string;
}

interface Loc {
  ing: Ing;
  path: string;
  type: string;
  backend: Plain;
  canaries: { ing: Ing; backend: Plain }[];
}

interface HostInfo {
  host: string;
  locs: Loc[];
  /** nginx reads every path on the host as a case-insensitive regular expression. */
  regex: boolean;
  tls: { hostname: string; namespace: string; secret: string }[];
}

interface Rule {
  match?: PlainMap;
  filters: PlainMap[];
  backendRefs: PlainMap[];
  /** On a TLS host, plain HTTP requests are redirected to HTTPS first. */
  httpsRedirect: boolean;
}

const str = (v: Plain | undefined): string => (v === null || v === undefined || typeof v === "object" ? "" : String(v));
const list = (v: Plain | undefined): Plain[] => (Array.isArray(v) ? v : []);
const map = (v: Plain | undefined): PlainMap => (isMap(v) ? v : {});
/** Go's strconv.ParseBool, which the controller uses. */
const isTrue = (v: string | undefined) => v !== undefined && /^(?:1|t|T|TRUE|true|True)$/.test(v);
const isFalse = (v: string | undefined) => v !== undefined && /^(?:0|f|F|FALSE|false|False)$/.test(v);

/** Same naming as ingress2gateway: every run of other characters becomes one dash. */
export function nameFromHost(host: string): string {
  return host === "" || host === "*" ? "all-hosts" : host.replace(/[^a-zA-Z0-9]+/g, "-").replace(/^-+/, "");
}

/* ------------------------------------------------------------------ */
/* Paths and rewrites                                                  */
/* ------------------------------------------------------------------ */

/** Characters that make a path a real regular expression. A lone dot is treated as a literal dot. */
const REGEX_CHARS = /[\\^$*+?()[\]{}|]/;
/** What the HTTPRoute CRD accepts in Exact and PathPrefix values. */
const PATH_CHARS = /^(?:[-A-Za-z0-9/._~!$&'()*+,;=:@]|%[0-9a-fA-F]{2})+$/;

export function pathProblem(path: string): string | undefined {
  if (!path.startsWith("/")) return "it does not start with /";
  if (/\/\/|\/\.\.?(?:\/|$)|%2f|#/i.test(path)) return "it contains //, /./, /../, %2f or #";
  if (!PATH_CHARS.test(path)) return "it contains characters HTTPRoute does not allow in a path";
  return undefined;
}

export type PathForm =
  /** No regular expression: a plain path. */
  | { kind: "literal"; prefix: string }
  /** /app(/|$)(.*): the segment prefix /app; $1 is the slash, $2 the rest. */
  | { kind: "slash-or-end"; prefix: string }
  /** /app/(.*): everything under /app/; $1 is the rest. */
  | { kind: "rest"; prefix: string }
  /** /app(/.*): everything under /app/; $1 is the slash and the rest. */
  | { kind: "slash-rest"; prefix: string }
  /** Anything else. */
  | { kind: "regex" };

/** Recognises the regular expressions that say exactly the same as a path prefix. */
export function pathForm(raw: string): PathForm {
  const path = raw.replace(/^\^/, "").replace(/([*)])\$$/, "$1");
  const literal = (s: string): string | undefined => {
    const plain = s.replace(/\\([.\-/_])/g, "$1");
    return REGEX_CHARS.test(plain) ? undefined : plain;
  };
  const whole = literal(path);
  if (whole !== undefined) return { kind: "literal", prefix: whole };
  const forms: [RegExp, "slash-or-end" | "rest" | "slash-rest"][] = [
    [/^(\/.*[^/])\(\/\|\$\)\(\.\*\)$/, "slash-or-end"],
    [/^(\/.*[^/]|)\/(?:\(\.\*\)|\.\*)$/, "rest"],
    [/^(\/.*[^/]|)\(\/\.\*\)$/, "slash-rest"],
  ];
  for (const [re, kind] of forms) {
    const m = path.match(re);
    const prefix = m ? literal(m[1]) : undefined;
    if (prefix !== undefined) return { kind, prefix };
  }
  return { kind: "regex" };
}

/** nginx matches `^path` as a case-insensitive prefix; most gateways match the whole path, so add .* */
export function regexValue(path: string): string {
  let p = path.replace(/^\^/, "");
  let end = ".*";
  if (/(?:^|[^\\])\$$/.test(p)) {
    p = p.slice(0, -1);
    end = "";
  } else if (/(?:^|[^\\])\.\*\)?$/.test(p)) end = "";
  return `(?i)${p.includes("|") ? `(?:${p})` : p}${end}`;
}

export type RewriteResult =
  | { ok: true; rewrite?: PlainMap; exact?: { path: string; target: string }; pathType: "keep" | "prefix"; bareExtra?: string }
  | { ok: false; reason: string };

/** What nginx's `rewrite "(?i)<path>" <target> break` means in HTTPRoute terms, when that can be said exactly. */
export function convertRewrite(path: string, target: string): RewriteResult {
  const full = (value: string): PlainMap => ({ type: "ReplaceFullPath", replaceFullPath: value });
  const prefix = (value: string): PlainMap => ({ type: "ReplacePrefixMatch", replacePrefixMatch: value });
  if (/^https?:\/\//i.test(target)) return { ok: false, reason: "the target is a full URL, which makes nginx answer with a redirect" };
  if (!target.startsWith("/") && !/^\$\d/.test(target)) return { ok: false, reason: "the target does not start with /" };
  if (target.includes("?")) return { ok: false, reason: "the target sets a query string, and URLRewrite can only change the path" };
  if (/\$(?!\d)/.test(target)) return { ok: false, reason: "the target uses an nginx variable" };

  const form = pathForm(path);
  const bareExtra = form.kind === "rest" || form.kind === "slash-rest" ? form.prefix || undefined : undefined;
  const asPrefix = form.kind !== "literal" && form.kind !== "regex" ? "prefix" : "keep";
  if (!target.includes("$")) return { ok: true, rewrite: full(target), pathType: asPrefix, bareExtra };

  if (form.kind === "literal") return { ok: false, reason: "the target uses a capture group and the path has none" };
  if (form.kind === "regex") return { ok: false, reason: "the path is not one of the forms that equal a plain prefix" };

  // Everything before the captured rest must be fixed text.
  const suffix = form.kind === "slash-or-end" ? ["/$2", "$1$2"] : form.kind === "rest" ? ["/$1"] : ["$1"];
  const used = suffix.find((s) => target.endsWith(s) && !target.slice(0, -s.length).includes("$"));
  if (!used) return { ok: false, reason: "the target puts the captured text somewhere other than the end of the path" };
  const base = target.slice(0, -used.length);
  if (base.endsWith("/") || (base !== "" && pathProblem(base))) return { ok: false, reason: "the target contains a doubled slash" };
  if (base === "" && used === "$1$2") return { ok: false, reason: "the path without a trailing slash would be rewritten to an empty path" };
  if (base === form.prefix) return { ok: true, pathType: "prefix", bareExtra };
  // /app -> /new/ in nginx, but ReplacePrefixMatch turns /app into /new: an Exact rule keeps the slash.
  const exact =
    base !== "" && used === "/$2" ? { path: form.prefix, target: `${base}/` }
    : base !== "" && form.prefix === "" ? { path: "/", target: `${base}/` }
    : undefined;
  return { ok: true, rewrite: prefix(base || "/"), exact, pathType: "prefix", bareExtra };
}

/* ------------------------------------------------------------------ */
/* Redirect targets and CORS                                           */
/* ------------------------------------------------------------------ */

/** A permanent-redirect or temporal-redirect URL as a RequestRedirect filter. */
export function convertRedirect(url: string, statusCode: number): { filter: PlainMap; query: boolean } | { reason: string } {
  const keepPath = /\$request_uri$/.test(url);
  const plain = url.replace(/\$request_uri$/, "");
  if (plain.includes("$")) return { reason: "the URL uses an nginx variable other than a final $request_uri" };
  const m = plain.match(/^(https?):\/\/([^/:?#]+)(?::(\d{1,5}))?(\/[^?#]*)?([?#].*)?$/i);
  if (!m) return { reason: "the value is not a full http or https URL, which ingress-nginx requires" };
  const [, scheme, host, port, path, extra] = m;
  if (extra) return { reason: "the URL has a query string or fragment, and RequestRedirect has no field for either" };
  if (keepPath && path) return { reason: "the URL adds a path in front of $request_uri" };
  if (!/^[a-z0-9]([-a-z0-9]*[a-z0-9])?(\.[a-z0-9]([-a-z0-9]*[a-z0-9])?)*$/i.test(host) || /^[\d.]+$/.test(host))
    return { reason: "the host in the URL is not a DNS name" };
  if (port && (Number(port) < 1 || Number(port) > 65535)) return { reason: "the port in the URL is out of range" };
  const redirect: PlainMap = { scheme: scheme.toLowerCase(), hostname: host.toLowerCase() };
  if (port) redirect.port = Number(port);
  if (!keepPath) redirect.path = { type: "ReplaceFullPath", replaceFullPath: path || "/" };
  redirect.statusCode = statusCode;
  return { filter: { type: "RequestRedirect", requestRedirect: redirect }, query: !keepPath };
}

const DEFAULT_CORS_METHODS = "GET, PUT, POST, DELETE, PATCH, OPTIONS";
const DEFAULT_CORS_HEADERS = "DNT,Keep-Alive,User-Agent,X-Requested-With,If-Modified-Since,Cache-Control,Content-Type,Range,Authorization";
const CORS_ORIGIN = /^(?:\*|https?:\/\/(?:(?:\*\.)?(?:[a-zA-Z0-9-]+\.)*[a-zA-Z0-9-]+|\*)(?::\d{1,5})?)$/;
const HTTP_METHODS = new Set(["GET", "HEAD", "POST", "PUT", "DELETE", "CONNECT", "OPTIONS", "TRACE", "PATCH"]);

const items = (v: string) => [...new Set(v.split(",").map((s) => s.trim()).filter(Boolean))];

function convertCors(ann: Record<string, string>): { filter: PlainMap; notes: string[] } | { reason: string } {
  const get = (k: string) => ann[`${NGINX_PREFIX}cors-${k}`] || "";
  const notes: string[] = [];
  let origins = items(get("allow-origin") || "*");
  if (origins.includes("*")) origins = ["*"];
  const bad = origins.filter((o) => !CORS_ORIGIN.test(o));
  if (bad.length) return { reason: `the CORS filter only takes http and https origins, and the list has ${bad.join(", ")}` };
  const methods = items((get("allow-methods") || DEFAULT_CORS_METHODS).toUpperCase());
  const unknown = methods.filter((m) => !HTTP_METHODS.has(m));
  if (unknown.length) return { reason: `the CORS filter does not accept the method ${unknown.join(", ")}` };
  let headers = items(get("allow-headers") || DEFAULT_CORS_HEADERS);
  if (headers.includes("*")) headers = ["*"];
  const credentials = !isFalse(ann[`${NGINX_PREFIX}cors-allow-credentials`]);
  const expose = items(get("expose-headers"));
  let maxAge = /^\d+$/.test(get("max-age")) ? Number(get("max-age")) : 1728000;
  if (maxAge < 1) {
    maxAge = 1;
    notes.push("The filter's smallest maxAge is 1 second, so 0 became 1.");
  }
  if (origins.some((o) => o.includes("*.")))
    notes.push("A wildcard origin such as https://*.example.com matched one label in ingress-nginx. In Gateway API it also matches deeper names such as a.b.example.com.");
  if (credentials && origins[0] === "*")
    notes.push("Any origin may send credentials, because that is the ingress-nginx default. Name the origins, or set allowCredentials to false, if you did not mean that.");
  if (credentials && expose.includes("*")) notes.push("With credentials allowed, a * in exposeHeaders cannot be used. List the headers by name.");
  const cors: PlainMap = { allowOrigins: origins, allowCredentials: credentials, allowMethods: methods, allowHeaders: headers };
  if (expose.length) cors.exposeHeaders = expose;
  cors.maxAge = maxAge;
  return { filter: { type: "CORS", cors }, notes };
}

/* ------------------------------------------------------------------ */
/* Reading the input                                                   */
/* ------------------------------------------------------------------ */

function readObjects(docs: Plain[]): PlainMap[] {
  return docs.flatMap((d) => {
    if (!isMap(d)) return [];
    return /List$/.test(str(d.kind)) && Array.isArray(d.items) ? d.items.filter(isMap) : [d];
  });
}

const HOST_RE = /^(?:\*\.)?[a-z0-9](?:[-a-z0-9]*[a-z0-9])?(?:\.[a-z0-9](?:[-a-z0-9]*[a-z0-9])?)*$/;
const NAME_RE = /^[a-z0-9](?:[-a-z0-9.]*[a-z0-9])?$/;
const LABEL_RE = /^[a-z0-9](?:[-a-z0-9]{0,61}[a-z0-9])?$/;

/** The pasted text without Secrets, other objects or nginx snippets, for a share link. */
export function shareableInput(text: string): string {
  const parsed = parsePlainDocuments(text);
  if ("error" in parsed) return "";
  const keep = readObjects(parsed.docs).flatMap((o): Plain[] => {
    const meta = map(o.metadata);
    const base: PlainMap = { name: meta.name ?? null };
    if (meta.namespace) base.namespace = meta.namespace;
    if (str(o.kind) === "Service") return [{ apiVersion: o.apiVersion ?? "v1", kind: "Service", metadata: base, spec: { ports: map(o.spec).ports ?? [] } }];
    if (str(o.kind) !== "Ingress") return [];
    const ann = Object.entries(map(meta.annotations)).filter(([k]) => k !== "kubectl.kubernetes.io/last-applied-configuration");
    if (ann.length) base.annotations = Object.fromEntries(ann.map(([k, v]) => [k, /snippet|auth-proxy-set-headers/.test(k) ? "removed-from-link" : v]));
    return [{ apiVersion: o.apiVersion ?? "", kind: "Ingress", metadata: base, spec: o.spec ?? {} }];
  });
  return keep.length ? toYamlDocuments(keep) : "";
}

/* ------------------------------------------------------------------ */
/* Conversion                                                          */
/* ------------------------------------------------------------------ */

export function convertIngress(text: string, options: GatewayOptions = {}): GatewayResult | { error: string } {
  if (!text.trim()) return { error: "Paste one or more Ingress objects to convert them." };
  if (text.length > MAX_INGRESS_INPUT) return { error: "That is more than 200,000 characters. Paste fewer Ingresses at a time." };
  if (/\{\{.*\}\}/.test(text)) return { error: "This looks like a Helm template. Run helm template first and paste the rendered YAML." };
  const parsed = parsePlainDocuments(text);
  if ("error" in parsed) return parsed;

  const gatewayClassName = options.gatewayClassName?.trim() || "my-gateway-class";
  const gatewayName = options.gatewayName?.trim() || "web";
  const wantedNamespace = options.gatewayNamespace?.trim() ?? "";
  if (!NAME_RE.test(gatewayClassName)) return { error: `"${gatewayClassName}" is not a valid GatewayClass name. Use lower-case letters, digits, dashes and dots.` };
  if (!NAME_RE.test(gatewayName)) return { error: `"${gatewayName}" is not a valid Gateway name. Use lower-case letters, digits, dashes and dots.` };
  if (wantedNamespace && !LABEL_RE.test(wantedNamespace)) return { error: `"${wantedNamespace}" is not a valid namespace. Use lower-case letters, digits and dashes.` };

  const fixes: GatewayNote[] = [];
  const checks: GatewayNote[] = [];
  const skipped: string[] = [];
  const addNote = (to: GatewayNote[], where: string, detail: string) => {
    if (!to.some((n) => n.where === where && n.detail === detail)) to.push({ where, detail });
  };

  /* -- Objects -- */
  const objects = readObjects(parsed.docs);
  const rawIngresses: PlainMap[] = [];
  const rawServices: PlainMap[] = [];
  for (const o of objects) {
    const kind = str(o.kind);
    const label = `${kind || "Object without a kind"}/${str(map(o.metadata).name) || "(no name)"}`;
    if (kind === "Ingress" && str(o.apiVersion) === "networking.k8s.io/v1") rawIngresses.push(o);
    else if (kind === "Ingress")
      skipped.push(`${label}: apiVersion ${str(o.apiVersion) || "is missing"}${/beta1$/.test(str(o.apiVersion)) ? " stopped being served in Kubernetes 1.22" : ""}. Only networking.k8s.io/v1 is read, so change it to that format first.`);
    else if (kind === "Service") rawServices.push(o);
    else skipped.push(`${label}: not an Ingress, so it was left alone.`);
  }
  if (rawIngresses.length === 0)
    return { error: skipped.length ? `No networking.k8s.io/v1 Ingress found. ${skipped[0]}` : "No Ingress found. Paste YAML that starts with apiVersion: networking.k8s.io/v1 and kind: Ingress." };

  /* -- Namespaces: blank stays blank only when nothing names one -- */
  const rawNamespace = (o: PlainMap) => str(map(o.metadata).namespace);
  const anyNamed = wantedNamespace !== "" || rawIngresses.some((o) => rawNamespace(o) !== "");
  const nsOf = (o: PlainMap) => rawNamespace(o) || (anyNamed ? "default" : "");

  const ingresses: Ing[] = rawIngresses.map((o, i) => {
    const meta = map(o.metadata);
    const name = str(meta.name) || `ingress-${i + 1}`;
    const namespace = nsOf(o);
    const ann: Record<string, string> = {};
    for (const [k, v] of Object.entries(map(meta.annotations))) ann[k] = str(v);
    const spec = map(o.spec);
    const ing = { name, namespace, id: namespace ? `${namespace}/${name}` : name, ann, spec, className: str(spec.ingressClassName) || ann["kubernetes.io/ingress.class"] || "" };
    if (!str(meta.name)) addNote(fixes, ing.id, "The Ingress has no metadata.name. A placeholder name was used.");
    if (anyNamed && !rawNamespace(o)) addNote(checks, ing.id, "The Ingress names no namespace, so default was assumed. Change it if you apply it to another one.");
    if (ing.className && !/nginx/i.test(ing.className))
      addNote(checks, ing.id, `Its class is "${ing.className}". If ingress-nginx does not serve that class, this Ingress is not affected by the retirement and its nginx annotations do nothing.`);
    return ing;
  });
  const namespaces = [...new Set(ingresses.map((i) => i.namespace))];
  const gatewayNamespace = wantedNamespace || namespaces[0];
  if (!wantedNamespace && namespaces.length > 1)
    addNote(checks, "Gateway", `The Ingresses are in ${namespaces.length} namespaces. The Gateway was put in ${gatewayNamespace}; many teams use a separate namespace for it, which you can set above.`);

  const isCanary = (ing: Ing) => isTrue(ing.ann[`${NGINX_PREFIX}canary`]);
  const mains = ingresses.filter((i) => !isCanary(i));
  const canaries = ingresses.filter(isCanary);

  /* -- Annotation bookkeeping -- */
  const RANK: Record<AnnotationStatus, number> = { "no-change": 0, converted: 1, manual: 2 };
  const rows = new Map<string, Omit<AnnotationRow, "ingresses" | "detail"> & { ing: Ing; details: string[] }>();
  const report = (ing: Ing, key: string, status: AnnotationStatus, detail: string, blocker = false) => {
    const full = key.includes("/") ? key : NGINX_PREFIX + key;
    if (!(full in ing.ann)) return;
    const id = `${ing.id} ${full}`;
    const row = rows.get(id);
    if (!row) rows.set(id, { ing, key: full, status, blocker, details: [detail] });
    else {
      if (RANK[status] > RANK[row.status]) row.status = status;
      row.blocker ||= blocker;
      if (!row.details.includes(detail)) row.details.push(detail);
    }
  };
  const get = (ing: Ing, key: string): string | undefined => ing.ann[NGINX_PREFIX + key];

  /* -- Service ports -- */
  const servicePorts = new Map<string, Map<string, number>>();
  for (const s of rawServices) {
    const ports = new Map<string, number>();
    for (const p of list(map(s.spec).ports)) if (isMap(p) && str(p.name) && /^\d+$/.test(str(p.port))) ports.set(str(p.name), Number(p.port));
    servicePorts.set(`${nsOf(s)}/${str(map(s.metadata).name)}`, ports);
  }
  const namedPorts = new Map<string, NamedPort>();
  const grants: { namespace: string; from: { kind: string; namespace: string }; to: { kind: string; name: string } }[] = [];
  const grant = (g: (typeof grants)[number]) => {
    if (!grants.some((x) => JSON.stringify(x) === JSON.stringify(g))) grants.push(g);
  };

  /** One backendRef. `routeNamespace` is where the HTTPRoute lives, which differs only for a canary elsewhere. */
  const backendRef = (backend: Plain, ing: Ing, routeNamespace: string): PlainMap | undefined => {
    const b = map(backend);
    const service = map(b.service);
    if (isMap(b.resource)) {
      const r = b.resource;
      addNote(fixes, ing.id, `The backend ${str(r.kind)}/${str(r.name)} is a resource, not a Service. ingress-nginx skips those, and a Gateway only supports them if its documentation says so.`);
      return { group: str(r.apiGroup), kind: str(r.kind), name: str(r.name) };
    }
    if (!str(service.name)) {
      addNote(fixes, ing.id, "A path has no backend Service name, so its rule has no backend.");
      return undefined;
    }
    const ref: PlainMap = { name: str(service.name) };
    if (ing.namespace !== routeNamespace) {
      ref.namespace = ing.namespace;
      grant({ namespace: ing.namespace, from: { kind: "HTTPRoute", namespace: routeNamespace }, to: { kind: "Service", name: str(service.name) } });
    }
    const port = map(service.port);
    if (/^\d+$/.test(str(port.number))) ref.port = Number(port.number);
    else if (str(port.name)) {
      const portName = str(port.name);
      const key = `${ing.namespace}/${str(service.name)}:${portName}`;
      const fromService = servicePorts.get(`${ing.namespace}/${str(service.name)}`)?.get(portName);
      const typed = options.portNumbers?.[key]?.trim() ?? "";
      const fromOption = /^\d{1,5}$/.test(typed) && Number(typed) >= 1 && Number(typed) <= 65535 ? Number(typed) : undefined;
      const number = fromService ?? fromOption;
      namedPorts.set(key, { key, namespace: ing.namespace, service: str(service.name), portName, number, source: fromService ? "service" : fromOption ? "option" : undefined });
      if (number !== undefined) ref.port = number;
      else addNote(fixes, `Service ${ing.namespace ? `${ing.namespace}/` : ""}${str(service.name)}`, `The Ingress uses the port name "${portName}". HTTPRoute backendRefs take a number only, so the port is missing below and the API server will reject the route. Enter the number, or paste the Service as well.`);
    } else addNote(fixes, ing.id, `The backend Service ${str(service.name)} has no port. HTTPRoute needs one.`);
    return ref;
  };

  /* -- Hosts and paths, merged across Ingresses the way the controller does -- */
  const hosts = new Map<string, HostInfo>();
  const hostInfo = (host: string): HostInfo => {
    let info = hosts.get(host);
    if (!info) hosts.set(host, (info = { host, locs: [], regex: false, tls: [] }));
    return info;
  };
  const catchAll: { ing: Ing; backend: Plain }[] = [];
  const rulesOf = (ing: Ing) => list(ing.spec.rules).filter(isMap);
  const hostLabel = (host: string) => host || "all hosts";
  const checkedHosts = new Set<string>();

  for (const ing of mains) {
    const rules = rulesOf(ing);
    const fallback = ing.spec.defaultBackend;
    if (rules.length === 0) {
      if (isMap(fallback)) catchAll.push({ ing, backend: fallback });
      else addNote(fixes, ing.id, "The Ingress has no rules and no defaultBackend, so there is nothing to route.");
    }
    for (const rule of rules) {
      const host = str(rule.host).toLowerCase();
      if (host && !checkedHosts.has(host) && (!HOST_RE.test(host) || /^[\d.]+$/.test(host)))
        addNote(fixes, host, "This is not a hostname HTTPRoute accepts: IP addresses, ports and wildcards other than a leading *. are not allowed.");
      checkedHosts.add(host);
      const info = hostInfo(host);
      const paths = list(map(rule.http).paths).filter(isMap);
      if (paths.length === 0 && !isMap(fallback))
        addNote(checks, ing.id, `The rule for ${hostLabel(host)} has no paths and the Ingress has no defaultBackend, so no route was written for it.`);
      for (const p of paths) {
        const path = str(p.path) || "/";
        let type = str(p.pathType);
        if (!["Exact", "Prefix", "ImplementationSpecific"].includes(type)) {
          addNote(fixes, ing.id, `Path ${path} has ${type ? `the unknown pathType "${type}"` : "no pathType, which networking.k8s.io/v1 requires"}. It was treated as ImplementationSpecific.`);
          type = "ImplementationSpecific";
        }
        const twin = info.locs.find((l) => l.path === path && l.type === type);
        if (twin) {
          addNote(fixes, ing.id, `${hostLabel(host)}${path} (${type}) is also defined in ${twin.ing.id}. The controller keeps the oldest Ingress; the first one pasted was kept here. Check which one is live.`);
          continue;
        }
        info.locs.push({ ing, path, type, backend: p.backend ?? null, canaries: [] });
      }
    }
    // defaultBackend next to rules answers what no path on those hosts matches.
    if (isMap(fallback))
      for (const rule of rules) {
        const info = hostInfo(str(rule.host).toLowerCase());
        if (!info.locs.some((l) => l.path === "/" && l.type !== "Exact")) info.locs.push({ ing, path: "/", type: "Prefix", backend: fallback, canaries: [] });
      }
  }
  if (mains.some((i) => isMap(i.spec.defaultBackend) && rulesOf(i).length > 0))
    addNote(checks, "defaultBackend", "Next to rules, ingress-nginx uses defaultBackend only for unmatched paths on the hosts of that Ingress. It became a / rule on each of those hosts. Requests for hosts in no rule get a 404 from the Gateway.");

  /* -- Regular expression mode is per host, not per Ingress -- */
  for (const info of hosts.values())
    info.regex = info.locs.some((l) => {
      const target = get(l.ing, "rewrite-target");
      return isTrue(get(l.ing, "use-regex")) || (!!target && (target !== "/" || info.locs.some((x) => x.ing === l.ing && x.path !== "/")));
    });

  /* -- TLS, merged per host -- */
  const wildcardCovers = (pattern: string, host: string) => pattern.startsWith("*.") && host.split(".").slice(1).join(".") === pattern.slice(2);
  for (const ing of mains) {
    const entries = list(ing.spec.tls).filter(isMap).map((t) => ({ hosts: list(t.hosts).map((h) => str(h).toLowerCase()), secret: str(t.secretName) }));
    const ruleHosts = rulesOf(ing).map((r) => str(r.host).toLowerCase());
    if (entries.length && ruleHosts.length === 0 && catchAll.some((c) => c.ing === ing)) ruleHosts.push("");
    const used = new Set<string>();
    for (const host of ruleHosts) {
      const info = hostInfo(host);
      const found: { hostname: string; secret: string }[] = [];
      if (host === "")
        for (const e of entries) for (const h of e.hosts.length ? e.hosts : [""]) found.push({ hostname: h, secret: e.secret });
      else {
        const entry = entries.find((e) => e.hosts.includes(host)) ?? entries.find((e) => e.hosts.some((h) => wildcardCovers(h, host))) ?? entries.find((e) => e.hosts.length === 0);
        if (entry) found.push({ hostname: host, secret: entry.secret });
      }
      for (const e of entries) for (const h of e.hosts) if (h === host || host === "" || wildcardCovers(h, host)) used.add(h);
      for (const f of found) {
        const other = info.tls.find((t) => t.hostname === f.hostname);
        if (other) {
          if (other.secret !== f.secret || other.namespace !== ing.namespace) addNote(fixes, hostLabel(host), `Two TLS secrets are given for this host (${other.secret || "none"} and ${f.secret || "none"}). The controller uses one per host; the first was kept.`);
          continue;
        }
        info.tls.push({ hostname: f.hostname, namespace: ing.namespace, secret: f.secret });
        if (!f.secret) addNote(fixes, hostLabel(f.hostname), "The tls entry has no secretName, so ingress-nginx used the controller's default certificate. A Gateway listener needs its own: replace REPLACE-ME with the name of a TLS Secret.");
      }
    }
    const unused = entries.flatMap((e) => e.hosts).filter((h) => !used.has(h));
    if (unused.length) addNote(checks, ing.id, `The tls section lists ${unused.join(", ")}, which no rule uses. No HTTPS listener was written for ${unused.length === 1 ? "it" : "them"}.`);
  }

  /* -- Canaries attach to the main path they shadow -- */
  for (const ing of canaries) {
    if (isMap(ing.spec.defaultBackend)) addNote(fixes, ing.id, "This canary uses defaultBackend. That case was not converted: add a weighted backendRef to the catch-all route by hand.");
    for (const rule of rulesOf(ing)) {
      const host = str(rule.host).toLowerCase();
      for (const p of list(map(rule.http).paths).filter(isMap)) {
        const path = str(p.path) || "/";
        const loc = hosts.get(host)?.locs.find((l) => l.path === path && l.type === str(p.pathType));
        if (!loc) addNote(fixes, ing.id, `This canary has no main Ingress in the pasted YAML with the same host, path and pathType (${hostLabel(host)}${path}), so it was left out. Paste both together.`);
        else if (loc.canaries.length) addNote(checks, ing.id, `${hostLabel(host)}${path} already has a canary (${loc.canaries[0].ing.id}). ingress-nginx applies at most one per rule, so this one was left out.`);
        else loc.canaries.push({ ing, backend: p.backend ?? null });
      }
    }
  }

  /* -- One location to HTTPRoute rules -- */
  const convertLoc = (loc: Loc, info: HostInfo, routeNamespace: string): Rule[] => {
    const { ing, path, type } = loc;
    const where = `${hostLabel(info.host)}${path}`;
    const filters: PlainMap[] = [];
    const form = pathForm(path);
    const isRegexPath = info.regex && form.kind !== "literal";

    /* Redirects end the request, so nothing else on the location matters. */
    let redirect: PlainMap | undefined;
    const temporal = get(ing, "temporal-redirect");
    const permanent = get(ing, "permanent-redirect");
    const [redirectKey, redirectUrl] = temporal ? ["temporal-redirect", temporal] : ["permanent-redirect", permanent];
    if (redirectUrl) {
      const wanted = Number(get(ing, `${redirectKey}-code`));
      const max = temporal ? 307 : 308;
      let code = wanted >= 300 && wanted <= max ? wanted : temporal ? 302 : 301;
      if (![301, 302, 303, 307, 308].includes(code)) {
        report(ing, `${redirectKey}-code`, "manual", `Status ${code} is not one RequestRedirect accepts (301, 302, 303, 307, 308). ${temporal ? 302 : 301} was used instead.`);
        code = temporal ? 302 : 301;
      } else report(ing, `${redirectKey}-code`, "converted", wanted === code ? "statusCode of the RequestRedirect filter." : `Outside the range ingress-nginx accepts, so its default of ${code} applies.`);
      const r = convertRedirect(redirectUrl, code);
      if ("reason" in r) report(ing, redirectKey, "manual", `Not converted: ${r.reason}. The rule still sends traffic to the Service. Write the RequestRedirect filter by hand.`, true);
      else {
        redirect = r.filter;
        report(ing, redirectKey, "converted", `RequestRedirect filter with status ${code}.${r.query ? " nginx sent exactly this URL. The filter has no field for the query string, so check what your implementation does with one on the original request." : ""}`);
      }
      if (temporal && permanent) report(ing, "permanent-redirect", "no-change", "ingress-nginx ignores it when temporal-redirect is set, so it was left out.");
    }

    /* Path match */
    let match: PlainMap;
    let exact: { path: string; target: string } | undefined;
    let rewritePath: PlainMap | undefined;
    const target = get(ing, "rewrite-target");
    let asPrefix = form.kind !== "literal" && form.kind !== "regex";
    if (target && target !== path && !redirect) {
      const r = convertRewrite(path, target);
      if (r.ok) {
        rewritePath = r.rewrite;
        exact = r.exact;
        asPrefix = r.pathType === "prefix";
        const how = !r.rewrite ? "The rewrite puts the same path back, so no filter is needed." : r.rewrite.type === "ReplacePrefixMatch" ? "URLRewrite with ReplacePrefixMatch." : "URLRewrite with ReplaceFullPath.";
        report(ing, "rewrite-target", "converted", exact ? `${how} An extra Exact rule for ${exact.path} keeps the trailing slash nginx adds.` : how);
        if (r.rewrite?.type === "ReplaceFullPath" && type !== "Exact" && !isRegexPath)
          addNote(checks, where, `rewrite-target: ${target} replaces the whole path, so every request under ${path} reaches the Service as ${target}. That is what ingress-nginx does too. To remove only the prefix, use ReplacePrefixMatch: / instead.`);
      } else
        report(ing, "rewrite-target", "manual", `Not converted for ${path}: ${r.reason}. The route is written without a rewrite, so the Service would get the original path. Core Gateway API has no regular expression rewrite; use ReplacePrefixMatch if the rewrite can be said that way, or your implementation's own filter.`, true);
    } else if (target && target === path) report(ing, "rewrite-target", "no-change", "The target is the same as the path, so nginx does not rewrite anything.");
    else if (target && redirect) report(ing, "rewrite-target", "no-change", "The request is redirected before a rewrite could happen.");

    if (isRegexPath && asPrefix) {
      const prefix = (form as { prefix: string }).prefix;
      const bare = form.kind === "rest" || form.kind === "slash-rest" ? prefix : "";
      match = { type: "PathPrefix", value: prefix || "/" };
      if (bare) addNote(checks, where, `The expression needs something after ${bare}, so ${bare} on its own got a 404 from nginx. PathPrefix also matches ${bare}.`);
      report(ing, "use-regex", "converted", "The expression means the same as a path prefix, so a portable PathPrefix match is used.");
    } else if (isRegexPath) {
      match = { type: "RegularExpression", value: regexValue(path) };
      const unsafe = /\(\?[=!<]|\\[1-9]/.test(path);
      report(ing, "use-regex", "converted", "RegularExpression match with (?i) and a trailing .*, to keep the case-insensitive prefix matching of nginx. Support is implementation-specific.");
      addNote(unsafe ? fixes : checks, where, unsafe ? "The expression uses lookaround or a backreference. Gateways that use the RE2 engine reject those, so rewrite it." : `${path} is a regular expression. Regular expression matches, and which rule wins when several match, are implementation-specific in Gateway API. Test it, or replace it with Exact and PathPrefix rules.`);
    } else {
      const value = info.regex && form.kind === "literal" ? form.prefix : path;
      match = { type: type === "Exact" ? "Exact" : "PathPrefix", value };
      const problem = pathProblem(value);
      if (problem) addNote(fixes, where, `HTTPRoute will reject this path because ${problem}.`);
      if (!info.regex && REGEX_CHARS.test(path)) addNote(checks, where, "This looks like a regular expression, but nothing on the host turns on use-regex or rewrite-target, so nginx reads it as plain text. It was kept as plain text.");
      if (!info.regex && type === "ImplementationSpecific" && path !== "/" && !path.endsWith("/")) addNote(checks, where, `With pathType ImplementationSpecific, nginx also sends ${path}something here. PathPrefix matches whole path segments only: ${path} and ${path}/...`);
      report(ing, "use-regex", isTrue(get(ing, "use-regex")) ? "converted" : "no-change", isTrue(get(ing, "use-regex")) ? "The path has no regular expression in it, so a plain match is used." : "It is off, which is what Gateway API does anyway.");
    }

    /* Filters */
    if (!redirect) {
      if (isTrue(get(ing, "enable-cors"))) {
        const c = convertCors(ing.ann);
        if ("reason" in c) for (const k of ["enable-cors", "cors-allow-origin", "cors-allow-methods"]) report(ing, k, "manual", `CORS was not converted: ${c.reason}. Browsers will block cross-origin calls until you add a CORS filter.`, true);
        else {
          filters.push(c.filter);
          for (const n of c.notes) addNote(checks, ing.id, n);
          report(ing, "enable-cors", "converted", "CORS filter. It is in the Standard channel since Gateway API v1.5 with Extended support, so check that your implementation lists it. Settings you did not set keep the ingress-nginx defaults.");
        }
        for (const k of Object.keys(ing.ann)) if (k.startsWith(`${NGINX_PREFIX}cors-`)) report(ing, k, "converted", "Part of the CORS filter.");
      }
      const vhost = get(ing, "upstream-vhost");
      const validVhost = !!vhost && HOST_RE.test(vhost.toLowerCase()) && !vhost.startsWith("*") && !/^[\d.]+$/.test(vhost);
      if (vhost && !validVhost) report(ing, "upstream-vhost", "manual", "Not converted: URLRewrite takes a plain DNS name, without variables or a port.", true);
      if (rewritePath || validVhost) {
        const urlRewrite: PlainMap = {};
        if (validVhost) {
          urlRewrite.hostname = vhost!.toLowerCase();
          report(ing, "upstream-vhost", "converted", "hostname of the URLRewrite filter, which replaces the Host header sent to the Service.");
        }
        if (rewritePath) urlRewrite.path = rewritePath;
        filters.push({ type: "URLRewrite", urlRewrite });
      }
      const forwarded = get(ing, "x-forwarded-prefix");
      if (forwarded) {
        if (!target || target === path) report(ing, "x-forwarded-prefix", "no-change", "ingress-nginx only sends it together with a rewrite, so it does nothing here.");
        else if (forwarded.includes("$")) report(ing, "x-forwarded-prefix", "manual", "Not converted: the value uses an nginx variable or capture group, and RequestHeaderModifier only sets fixed text.");
        else {
          filters.push({ type: "RequestHeaderModifier", requestHeaderModifier: { set: [{ name: "X-Forwarded-Prefix", value: forwarded }] } });
          report(ing, "x-forwarded-prefix", "converted", "RequestHeaderModifier filter.");
        }
      }
    }

    const httpsRedirect = !redirect && (isTrue(get(ing, "force-ssl-redirect")) || !isFalse(get(ing, "ssl-redirect")));
    const rules: Rule[] = [];
    if (redirect) {
      rules.push({ match: { path: match }, filters: [redirect], backendRefs: [], httpsRedirect });
      for (const k of Object.keys(ing.ann))
        if (/^(?:enable-cors|cors-.*|upstream-vhost|x-forwarded-prefix)$/.test(k.slice(NGINX_PREFIX.length)) && k.startsWith(NGINX_PREFIX)) report(ing, k, "no-change", "The request is redirected, so it never reaches a Service.");
      for (const c of loc.canaries) addNote(checks, c.ing.id, `The main Ingress redirects ${where}, so the canary never gets traffic and was left out.`);
      return rules;
    }

    /* Backends and canary */
    const main = backendRef(loc.backend, ing, routeNamespace);
    const canary = loc.canaries[0];
    const weights: PlainMap[] = main ? [main] : [];
    const headerRules: { header: PlainMap; ref: PlainMap }[] = [];
    if (canary && main) {
      const c = canary.ing;
      const ref = backendRef(canary.backend, c, routeNamespace);
      const rawWeight = get(c, "canary-weight");
      const header = get(c, "canary-by-header");
      const headerValue = get(c, "canary-by-header-value");
      report(c, "canary", "converted", "Its Service became a second backendRef on the main route.");
      if (ref && header) {
        if (get(c, "canary-by-header-pattern") && !headerValue)
          report(c, "canary-by-header", "manual", "Not converted: canary-by-header-pattern needs a regular expression header match, which is implementation-specific.");
        else {
          headerRules.push({ header: { name: header, value: headerValue || "always" }, ref });
          if (!headerValue) headerRules.push({ header: { name: header, value: "never" }, ref: main });
          report(c, "canary-by-header", "converted", headerValue ? "A rule with a header match, which wins over the same path without one." : "Two rules with a header match: always goes to the canary, never goes to the main Service.");
          report(c, "canary-by-header-value", "converted", "Value of the header match.");
          if (headerValue) report(c, "canary-by-header-pattern", "no-change", "ingress-nginx ignores it when canary-by-header-value is set.");
        }
      }
      if (ref && rawWeight !== undefined) {
        const totalRaw = Number(get(c, "canary-weight-total"));
        const total = Number.isInteger(totalRaw) && totalRaw > 0 ? totalRaw : 100;
        const parsedWeight = /^\d+$/.test(rawWeight) ? Number(rawWeight) : 0;
        const weight = Math.min(parsedWeight, total);
        if (!/^\d+$/.test(rawWeight) || parsedWeight > total) addNote(checks, c.id, `canary-weight "${rawWeight}" is not a number from 0 to ${total}. ${weight} was used.`);
        weights[0] = { ...main, weight: total - weight };
        weights.push({ ...ref, weight });
        report(c, "canary-weight", "converted", `backendRef weights ${total - weight} and ${weight}.`);
        report(c, "canary-weight-total", "converted", "The two weights add up to this total.");
      } else if (ref && headerRules.length === 0) addNote(fixes, c.id, "None of this canary's rules could be converted, so its Service gets no traffic.");
      report(c, "canary-by-cookie", "manual", "HTTPRoute has no cookie match. An implementation-specific regular expression match on the Cookie header can come close. Requests with that cookie follow the other rules until then.");
    }

    const make = (m: PlainMap, f: PlainMap[], refs: PlainMap[], header?: PlainMap): Rule => ({ match: header ? { path: m, headers: [header] } : { path: m }, filters: f, backendRefs: refs, httpsRedirect });
    const variants: [PlainMap, PlainMap[]][] = [[match, filters]];
    if (exact) {
      const swap = { type: "ReplaceFullPath", replaceFullPath: exact.target };
      variants.unshift([{ type: "Exact", value: exact.path }, filters.map((f) => (f.type === "URLRewrite" ? { type: "URLRewrite", urlRewrite: { ...map(f.urlRewrite), path: swap } } : f))]);
    }
    for (const [m, f] of variants) {
      for (const h of headerRules) rules.push(make(m, f, [h.ref], h.header));
      rules.push(make(m, f, weights));
    }
    return rules;
  };

  /* -- Listeners -- */
  interface Listener { name: string; hostname: string; https: boolean; tls?: { namespace: string; secret: string }; from: Set<string> }
  const listeners: Listener[] = [{ name: "http", hostname: "", https: false, from: new Set() }];
  const takenNames = new Set(["http"]);
  const unique = (name: string, taken: Set<string>) => {
    let out = name;
    for (let i = 2; taken.has(out); i++) out = `${name}-${i}`;
    taken.add(out);
    return out;
  };
  const httpsListener = (hostname: string, tls: { namespace: string; secret: string }): Listener => {
    let l = listeners.find((x) => x.https && x.hostname === hostname);
    if (!l) listeners.push((l = { name: unique(hostname ? `${nameFromHost(hostname)}-https` : "https", takenNames), hostname, https: true, tls, from: new Set() }));
    return l;
  };

  /* -- Routes -- */
  const routes: PlainMap[] = [];
  const routeNames = new Set<string>();
  const parent = (l: Listener, routeNamespace: string): PlainMap => {
    l.from.add(routeNamespace);
    const ref: PlainMap = { name: gatewayName };
    if (gatewayNamespace !== routeNamespace) ref.namespace = gatewayNamespace;
    ref.sectionName = l.name;
    return ref;
  };
  const meta = (name: string, namespace: string): PlainMap => (namespace ? { name, namespace } : { name });
  const addRoute = (baseName: string, namespace: string, hostname: string, on: Listener[], rules: Rule[]) => {
    for (let i = 0; i < rules.length; i += MAX_RULES) {
      const spec: PlainMap = { parentRefs: on.map((l) => parent(l, namespace)) };
      if (hostname) spec.hostnames = [hostname];
      spec.rules = rules.slice(i, i + MAX_RULES).map((r) => {
        const out: PlainMap = {};
        if (r.match) out.matches = [r.match];
        if (r.filters.length) out.filters = r.filters;
        if (r.backendRefs.length) out.backendRefs = r.backendRefs;
        return out;
      });
      const name = unique(i === 0 ? baseName : `${baseName}-${i / MAX_RULES + 1}`, routeNames);
      routes.push({ apiVersion: API_VERSION, kind: "HTTPRoute", metadata: meta(name, namespace), spec });
    }
    if (rules.length > MAX_RULES) addNote(checks, hostLabel(hostname), `An HTTPRoute holds at most ${MAX_RULES} rules, so the ${rules.length} rules were split over several routes. They behave as one.`);
  };
  const toHttps: PlainMap = { type: "RequestRedirect", requestRedirect: { scheme: "https", statusCode: 308 } };

  const writeHost = (info: HostInfo, namespace: string, routeName: string, rules: Rule[]) => {
    const http = listeners[0];
    if (info.tls.length === 0) return addRoute(routeName, namespace, info.host, [http], rules);
    const https = info.tls.map((t) => httpsListener(t.hostname, t));
    if (rules.every((r) => !r.httpsRedirect)) return addRoute(routeName, namespace, info.host, [http, ...https], rules);
    addRoute(routeName, namespace, info.host, https, rules);
    addRoute(
      `${routeName}-http`, namespace, info.host, [http],
      rules.every((r) => r.httpsRedirect)
        ? [{ filters: [toHttps], backendRefs: [], httpsRedirect: true }]
        : rules.map((r) => (r.httpsRedirect ? { ...r, filters: [toHttps], backendRefs: [] } : r)),
    );
  };

  for (const info of hosts.values()) {
    for (const namespace of new Set(info.locs.map((l) => l.ing.namespace))) {
      const locs = info.locs.filter((l) => l.ing.namespace === namespace);
      const routeName = `${locs[0].ing.name}-${nameFromHost(info.host)}`;
      // nginx tries regular expressions longest text first; equal matches in a route are won by the first rule.
      if (info.regex) {
        locs.sort((a, b) => b.path.length - a.path.length);
        const prefixOf = (l: Loc) => { const f = pathForm(l.path); return f.kind === "regex" ? undefined : f.prefix || "/"; };
        locs.forEach((a, i) => {
          for (const b of locs.slice(i + 1)) {
            const [pa, pb] = [prefixOf(a), prefixOf(b)];
            if (pa && pb && a.path.length > b.path.length && pb !== pa && pb.startsWith(pa.endsWith("/") ? pa : `${pa}/`))
              addNote(checks, `${hostLabel(info.host)}${b.path}`, `nginx tries longer path text first, so ${a.path} was catching the requests for ${b.path}. In Gateway API the more specific path wins, so those requests now go to the Service of ${b.path}.`);
          }
        });
      }
      const rules = locs.flatMap((l) => convertLoc(l, info, namespace));

      /* app-root: a 302 for exactly / */
      const rootIng = locs.map((l) => l.ing).find((i) => get(i, "app-root"));
      if (rootIng) {
        const root = get(rootIng, "app-root")!;
        if (!root.startsWith("/") || /[?#$]/.test(root)) report(rootIng, "app-root", "manual", "Not converted: the value must be a plain path that starts with /.", true);
        else {
          for (let i = rules.length - 1; i >= 0; i--) {
            const p = map(map(rules[i].match).path);
            if (p.type === "Exact" && p.value === "/") rules.splice(i, 1);
          }
          rules.unshift({ match: { path: { type: "Exact", value: "/" } }, filters: [{ type: "RequestRedirect", requestRedirect: { path: { type: "ReplaceFullPath", replaceFullPath: root }, statusCode: 302 } }], backendRefs: [], httpsRedirect: !isFalse(get(rootIng, "ssl-redirect")) });
          report(rootIng, "app-root", "converted", "An Exact / rule with a 302 RequestRedirect.");
        }
      }

      /* /app/ exists and /app does not: nginx answers /app with a 301 to /app/ */
      if (!info.regex) {
        const covered = (path: string) => locs.some((l) => l.path === path || (l.type !== "Exact" && l.path !== `${path}/` && (l.path === "/" ? false : path.startsWith(l.path.endsWith("/") ? l.path : `${l.path}/`))));
        for (const l of locs) {
          const bare = l.path.replace(/\/$/, "");
          if (l.path === "/" || !l.path.endsWith("/") || covered(bare) || pathProblem(l.path)) continue;
          if (rules.some((r) => map(map(r.match).path).value === bare && map(map(r.match).path).type === "Exact")) continue;
          rules.push({ match: { path: { type: "Exact", value: bare } }, filters: [{ type: "RequestRedirect", requestRedirect: { path: { type: "ReplaceFullPath", replaceFullPath: l.path }, statusCode: 301 } }], backendRefs: [], httpsRedirect: !isFalse(get(l.ing, "ssl-redirect")) });
          addNote(checks, `${hostLabel(info.host)}${l.path}`, `nginx answers ${bare} with a 301 to ${l.path}, and Gateway API does not. A redirect rule was added to keep that. Remove it if nothing relies on it.`);
        }
      }
      if (rules.length === 0) continue;

      writeHost(info, namespace, routeName, rules);

      /* from-to-www */
      const www = locs.map((l) => l.ing).find((i) => isTrue(get(i, "from-to-www-redirect")));
      if (www) {
        const other = info.host.startsWith("www.") ? info.host.slice(4) : `www.${info.host}`;
        if (!info.host || info.host.startsWith("*")) report(www, "from-to-www-redirect", "manual", "Not converted: it needs a rule with one exact host.");
        else if (hosts.has(other)) report(www, "from-to-www-redirect", "no-change", `${other} has its own rules, and ingress-nginx skips the redirect in that case.`);
        else {
          const on = [listeners[0], ...info.tls.map((t) => httpsListener(other, t))];
          addRoute(`${www.name}-${nameFromHost(other)}-redirect`, namespace, other, on, [{ filters: [{ type: "RequestRedirect", requestRedirect: { hostname: info.host, statusCode: 308 } }], backendRefs: [], httpsRedirect: false }]);
          report(www, "from-to-www-redirect", "converted", `A route that redirects ${other} to ${info.host} with a 308.${info.tls.length ? ` The certificate has to cover ${other} too, as ingress-nginx already required.` : ""}`);
        }
      }
    }
  }

  for (const { ing, backend } of catchAll) {
    if (hosts.get("")?.locs.length || catchAll[0].ing !== ing) {
      addNote(fixes, ing.id, "Another Ingress already answers for all hosts, so this defaultBackend was left out.");
      continue;
    }
    const ignored = ["rewrite-target", "permanent-redirect", "temporal-redirect", "app-root"];
    const info: HostInfo = { host: "", locs: [], regex: false, tls: hosts.get("")?.tls ?? [] };
    const applied: Ing = { ...ing, ann: Object.fromEntries(Object.entries(ing.ann).filter(([k]) => !ignored.includes(k.replace(NGINX_PREFIX, "")))) };
    writeHost(info, ing.namespace, `${ing.name}-default-backend`, convertLoc({ ing: applied, path: "/", type: "Prefix", backend, canaries: [] }, info, ing.namespace));
    for (const k of ignored) report(ing, k, "no-change", "ingress-nginx does not apply it to an Ingress that only has a defaultBackend.");
  }

  /* -- Annotations about HTTPS that depend on the whole Ingress -- */
  for (const ing of mains) {
    const ingHosts = [...new Set(rulesOf(ing).map((r) => str(r.host).toLowerCase()))];
    const tlsHosts = ingHosts.filter((h) => hosts.get(h)?.tls.length);
    const anyTls = tlsHosts.length > 0 || (rulesOf(ing).length === 0 && list(ing.spec.tls).length > 0);
    const off = isFalse(get(ing, "ssl-redirect"));
    report(ing, "ssl-redirect", anyTls ? "converted" : "no-change",
      !anyTls ? "It only acts on hosts with TLS, and this Ingress has none." : off ? "No redirect: the same rules answer on HTTP and HTTPS." : "A route on the HTTP listener that redirects to HTTPS with a 308.");
    if (isTrue(get(ing, "force-ssl-redirect"))) {
      if (anyTls) report(ing, "force-ssl-redirect", "converted", "A route on the HTTP listener that redirects to HTTPS with a 308.");
      else report(ing, "force-ssl-redirect", "manual", "Without a tls section, HTTPS ends at a load balancer in front of nginx, which redirects based on X-Forwarded-Proto. A Gateway redirect on the HTTP listener would loop in that setup. Do the redirect at the load balancer, or end TLS at the Gateway.", true);
    } else report(ing, "force-ssl-redirect", "no-change", "It is off.");
    report(ing, "preserve-trailing-slash", isTrue(get(ing, "preserve-trailing-slash")) ? "converted" : "no-change", isTrue(get(ing, "preserve-trailing-slash")) ? "RequestRedirect keeps the path as it is, including a trailing slash." : "It is off.");
    if (tlsHosts.length && !off && !isTrue(get(ing, "preserve-trailing-slash")))
      addNote(checks, "HTTP to HTTPS redirect", "nginx removes a trailing slash from the path when it redirects to HTTPS. RequestRedirect keeps the path as it is.");
    const noTls = ingHosts.filter((h) => h && !hosts.get(h)?.tls.length);
    if (noTls.length) {
      const secrets = list(ing.spec.tls).filter(isMap).map((t) => str(t.secretName)).filter(Boolean);
      addNote(checks, noTls.join(", "), `No tls entry, so ${noTls.length === 1 ? "this host is" : "these hosts are"} on HTTP only. ingress-nginx also answered HTTPS there with ${secrets.length ? `the certificate in ${secrets.join(" or ")} if it covers the name, and otherwise with ` : ""}its default certificate.`);
    }
    // Per-Ingress switches that only do something when set.
    for (const k of Object.keys(ing.ann)) if (k.startsWith(`${NGINX_PREFIX}canary`)) report(ing, k, "no-change", "canary is not \"true\", so nginx ignores all canary settings on this Ingress.");
    if (!isTrue(get(ing, "enable-cors"))) for (const k of Object.keys(ing.ann)) if (k === `${NGINX_PREFIX}enable-cors` || k.startsWith(`${NGINX_PREFIX}cors-`)) report(ing, k, "no-change", "CORS is not turned on for this Ingress, so it has no effect.");
    if (!rows.has(`${ing.id} ${NGINX_PREFIX}from-to-www-redirect`)) report(ing, "from-to-www-redirect", isTrue(get(ing, "from-to-www-redirect")) ? "manual" : "no-change", isTrue(get(ing, "from-to-www-redirect")) ? "Not converted: no rule with a host was found." : "It is off.");
    const protocol = (get(ing, "backend-protocol") ?? "").toUpperCase();
    if (protocol === "HTTP") report(ing, "backend-protocol", "no-change", "HTTP is the default for an HTTPRoute backend.");
  }

  /* -- Everything not handled above -- */
  for (const ing of ingresses) {
    for (const key of Object.keys(ing.ann)) {
      if (rows.has(`${ing.id} ${key}`)) continue;
      if (key.startsWith(NGINX_PREFIX)) {
        const short = key.slice(NGINX_PREFIX.length);
        const known = MANUAL_ANNOTATIONS[short];
        const keepsOnCanary = /^(?:load-balance|upstream-hash-by|affinity|session-cookie|canary)/.test(short);
        if (isCanary(ing) && !keepsOnCanary) report(ing, key, "no-change", "ingress-nginx ignores it on a canary Ingress; the main Ingress decides.");
        else if (known?.offWhen && known.offWhen.test(ing.ann[key])) report(ing, key, "no-change", "It is off, so there is nothing to convert.");
        else if (known) report(ing, key, "manual", known.detail, known.blocker ?? false);
        else report(ing, key, "manual", "Not converted for this Ingress. It is not in the ingress-nginx annotation list or its main rule is missing, so check it by hand.");
      } else {
        const other = OTHER_ANNOTATIONS.find((o) => o.match.test(key));
        report(ing, key, other?.noChange ? "no-change" : "manual", other?.detail ?? "Not an ingress-nginx annotation. Find out which tool reads it and whether it also reads Gateway or HTTPRoute.");
      }
    }
  }

  /* -- Host-wide regular expression mode -- */
  for (const info of hosts.values())
    if (info.regex && info.locs.some((l) => pathForm(l.path).kind === "literal" && l.path !== "/"))
      addNote(checks, hostLabel(info.host), "use-regex or rewrite-target on any Ingress of a host makes nginx read every path on that host as a case-insensitive prefix, even Exact ones. /App, /app/x and /apple all matched /app. The routes below match exactly what is written, so look in your access logs for requests that relied on it.");

  /* -- Gateway -- */
  const placeholderSecret = "REPLACE-ME";
  const usedListeners = listeners.filter((l) => l.from.size > 0);
  if (usedListeners.length > MAX_LISTENERS) addNote(fixes, "Gateway", `A Gateway holds at most ${MAX_LISTENERS} listeners and this needs ${usedListeners.length}. Use wildcard certificates, more than one Gateway, or ListenerSet objects.`);
  const listenerYaml = usedListeners.map((l): PlainMap => {
    const out: PlainMap = { name: l.name, port: l.https ? 443 : 80, protocol: l.https ? "HTTPS" : "HTTP" };
    if (l.hostname) out.hostname = l.hostname;
    if (l.https && l.tls) {
      const ref: PlainMap = { name: l.tls.secret || placeholderSecret };
      if (l.tls.namespace !== gatewayNamespace) {
        ref.namespace = l.tls.namespace;
        if (l.tls.secret) grant({ namespace: l.tls.namespace, from: { kind: "Gateway", namespace: gatewayNamespace }, to: { kind: "Secret", name: l.tls.secret } });
      }
      out.tls = { mode: "Terminate", certificateRefs: [ref] };
    }
    const from = [...l.from].sort();
    if (from.some((n) => n !== gatewayNamespace))
      out.allowedRoutes = { namespaces: { from: "Selector", selector: { matchExpressions: [{ key: "kubernetes.io/metadata.name", operator: "In", values: from }] } } };
    return out;
  });
  if (routes.length === 0) return { error: `Nothing to route was found. ${fixes[0] ? `${fixes[0].where}: ${fixes[0].detail}` : "The Ingress has no usable rules."}` };

  const gateway: PlainMap = { apiVersion: API_VERSION, kind: "Gateway", metadata: meta(gatewayName, gatewayNamespace), spec: { gatewayClassName, listeners: listenerYaml } };
  const grantObjects = [...new Set(grants.map((g) => `${g.namespace} ${g.from.kind} ${g.from.namespace}`))].map((id): PlainMap => {
    const same = grants.filter((g) => `${g.namespace} ${g.from.kind} ${g.from.namespace}` === id);
    const { namespace, from } = same[0];
    return {
      apiVersion: API_VERSION,
      kind: "ReferenceGrant",
      metadata: meta(`allow-${from.kind.toLowerCase()}-from-${from.namespace}`, namespace),
      spec: { from: [{ group: "gateway.networking.k8s.io", kind: from.kind, namespace: from.namespace }], to: same.map((g) => ({ group: "", kind: g.to.kind, name: g.to.name })) },
    };
  });
  if (grantObjects.length) addNote(checks, "ReferenceGrant", "A reference to a Secret or Service in another namespace only works with a ReferenceGrant in that namespace, so one was added. The v1 version used here is served since Gateway API v1.5; older installs only have v1beta1.");

  /* -- Group identical annotation rows -- */
  const grouped: AnnotationRow[] = [];
  for (const { ing, details, ...rest } of rows.values()) {
    const detail = details.join(" ");
    const same = grouped.find((g) => g.key === rest.key && g.status === rest.status && g.detail === detail);
    if (same) same.ingresses.push(ing.id);
    else grouped.push({ ...rest, ingresses: [ing.id], detail });
  }
  const order = (r: AnnotationRow) => (r.blocker ? 0 : 3 - RANK[r.status]);
  grouped.sort((a, b) => order(a) - order(b));

  const all = [gateway, ...grantObjects, ...routes];
  const blockers = [...fixes.map((f) => `${f.where}: ${f.detail}`), ...grouped.filter((g) => g.blocker).map((g) => `${g.ingresses.join(", ")}: ${g.key} is not carried over.`)];
  const header = blockers.length ? [`# Not ready to apply. ${blockers.length} ${blockers.length === 1 ? "thing needs" : "things need"} a decision first:`, ...blockers.map((b) => `# - ${b.replace(/\s+/g, " ")}`), ""].join("\n") : "";

  return {
    yaml: header + toYamlDocuments(all),
    objects: all.map((o) => ({ kind: str(o.kind), name: str(map(o.metadata).name), namespace: str(map(o.metadata).namespace) })),
    ingressCount: ingresses.length,
    annotations: grouped,
    fixes,
    checks,
    namedPorts: [...namedPorts.values()],
    skipped,
  };
}
