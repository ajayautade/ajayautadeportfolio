/**
 * Reads what people copy out of kubectl when a pod misbehaves, into one small model:
 * - kubectl describe pod (one or more pods), which is the main input
 * - kubectl get pod -o yaml or -o json (a Pod or a List)
 * - the tables of kubectl get pods, kubectl get events and kubectl events
 * - a single error message
 *
 * The describe layout follows describePod, describeContainers, describeStatus and DescribeEvents in
 * staging/src/k8s.io/kubectl/pkg/describe/describe.go, read at v1.38.0 on 2026-12-25. Labels and
 * order have been stable for years, so older output reads the same way.
 *
 * pod-troubleshoot.ts turns the model into findings.
 */
import { isMap, parsePlainDocuments, type Plain, type PlainMap } from "./yaml";

export interface PodEvent {
  type: "Normal" | "Warning";
  /** Empty when only a message was pasted. */
  reason: string;
  /** As printed, e.g. "2m (x5 over 10m)". */
  age: string;
  count: number;
  from: string;
  message: string;
  /** From the "spec.containers{api}:" that newer versions of kubectl put before the message. */
  container?: string;
  line?: number;
}

export interface ContainerState {
  kind: "Waiting" | "Running" | "Terminated";
  reason: string;
  message: string;
  exitCode?: number;
  /** Seconds between Started and Finished, when both are real times. */
  ranFor?: number;
  line?: number;
}

export interface Probe {
  /** "http-get http://:8080/healthz", "tcp-socket :5432", "exec [cat /tmp/ok]". */
  target: string;
  port?: string;
  delay: number;
  timeout: number;
  period: number;
  failures: number;
}

export type ProbeType = "Liveness" | "Readiness" | "Startup";

export interface PodContainer {
  name: string;
  kind: "init" | "main" | "ephemeral";
  image: string;
  /** Container ports, without the protocol. */
  ports: string[];
  state?: ContainerState;
  last?: ContainerState;
  ready?: boolean;
  restarts: number;
  limits: Record<string, string>;
  requests: Record<string, string>;
  probes: Partial<Record<ProbeType, Probe>>;
  line?: number;
}

export interface PodVolume {
  name: string;
  /** PersistentVolumeClaim, ConfigMap, Secret and so on. */
  type: string;
  /** Claim, ConfigMap or Secret name. */
  ref: string;
}

export interface Pod {
  name: string;
  namespace: string;
  /** Empty while the pod has no node. */
  node: string;
  status: string;
  /** How long a Terminating pod has been going, in seconds. */
  terminatingFor?: number;
  grace?: number;
  reason: string;
  message: string;
  statusLine?: number;
  conditions: Record<string, string>;
  containers: PodContainer[];
  volumes: PodVolume[];
  nodeSelectors: string[];
  controlledBy: string;
  /** Memory or CPU limits set on the whole pod. */
  podLimits: Record<string, string>;
  /** "none" when kubectl printed Events: <none>, "missing" when the paste has no events at all. */
  events: PodEvent[];
  eventsShown: "listed" | "none" | "missing";
}

export interface PodRow {
  name: string;
  namespace: string;
  ready: string;
  status: string;
  restarts: number;
  line: number;
}

/** Events of something that is not a pod, such as a ReplicaSet that cannot create one. */
export interface OtherObject {
  kind: string;
  name: string;
  namespace: string;
  events: PodEvent[];
}

export type PodInput =
  | { kind: "error"; error: string }
  | { kind: "pods"; source: "describe" | "manifest"; pods: Pod[]; others: OtherObject[] }
  | { kind: "events"; objects: OtherObject[] }
  | { kind: "table"; rows: PodRow[] }
  | { kind: "message"; text: string };

/** Pods read from one paste. Past this the page would be a wall of text. */
export const MAX_PODS = 20;

const emptyPod = (): Pod => ({
  name: "",
  namespace: "",
  node: "",
  status: "",
  reason: "",
  message: "",
  conditions: {},
  containers: [],
  volumes: [],
  nodeSelectors: [],
  controlledBy: "",
  podLimits: {},
  events: [],
  eventsShown: "missing",
});

/* ---------- Small readers ---------- */

/** "3h12m" → seconds. kubectl prints y, d, h, m and s. */
export function parseAge(text: string): number | undefined {
  const m = /^(?:(\d+)y)?(?:(\d+)d)?(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/.exec(text.trim());
  if (!m || m[0] === "") return undefined;
  const [y, d, h, min, s] = m.slice(1).map((n) => Number(n ?? 0));
  return y * 31_536_000 + d * 86_400 + h * 3600 + min * 60 + s;
}

/** Seconds between two printed times, ignoring the 1970 and year 1 dates that mean "never started". */
function secondsBetween(start: string, end: string): number | undefined {
  const a = Date.parse(start);
  const b = Date.parse(end);
  if (Number.isNaN(a) || Number.isNaN(b) || a < 86_400_000 || b < a) return undefined;
  return Math.round((b - a) / 1000);
}

const none = (value: string) => (/^<(?:none|unset|unknown)>$/.test(value) ? "" : value);

function parseProbe(text: string): Probe | undefined {
  const m = /^(.*?)\s*delay=(\S+?)s? timeout=(\S+?)s? period=(\S+?)s? (?:#success|successThreshold)=(\d+) (?:#failure|failureThreshold)=(\d+)/.exec(text);
  if (!m) return undefined;
  const target = m[1].trim();
  // http-get http://:8080/healthz, tcp-socket :5432, grpc <pod>:9090
  const port = /^http-get\s+\w+:\/\/(?:\[[^\]]*\]|[^:/]*):([\w-]+)/.exec(target) ?? /^(?:tcp-socket|grpc)\s+\S*:([\w-]+)/.exec(target);
  return { target, port: port?.[1], delay: Number(m[2]) || 0, timeout: Number(m[3]) || 1, period: Number(m[4]) || 10, failures: Number(m[6]) || 3 };
}

const AGE = String.raw`(?:<unknown>|<invalid>|[\dydhms]+(?: ago)?)(?:\s+\(x\d+ over (?:<unknown>|<invalid>|[\dydhms]+)\))?`;
const EVENT = new RegExp(String.raw`^\s*(Normal|Warning)\s+(\S+)\s+(${AGE})\s+(.*)$`);
const EVENT_ROW = new RegExp(String.raw`^\s*(?:([a-z0-9][a-z0-9-]*)\s+)?(${AGE})\s+(Normal|Warning)\s+(\S+)\s+([A-Za-z.]+)\/(\S+)\s+(.*)$`);

const countOf = (age: string) => Number(/\(x(\d+)/.exec(age)?.[1] ?? 1);

/** Splits "kubelet  Back-off restarting…" into source and message. The source may be "kubelet, node-1". */
function splitSource(rest: string): { from: string; message: string } {
  const wide = /^(\S+(?:, \S+)?)\s{2,}(.*)$/.exec(rest);
  if (wide) return { from: wide[1], message: wide[2] };
  const narrow = /^([\w.-]+(?:, \S+)?)\s+(.*)$/.exec(rest);
  return narrow ? { from: narrow[1], message: narrow[2] } : { from: "", message: rest };
}

/** Takes "spec.containers{api}: " off the front of an event message. */
function splitPath(message: string): { message: string; container?: string } {
  const m = /^spec\.(?:initContainers|containers|ephemeralContainers)\{([^}]+)\}:\s*/.exec(message);
  return m ? { container: m[1], message: message.slice(m[0].length) } : { message };
}

/* ---------- kubectl describe pod ---------- */

interface Line {
  text: string;
  indent: number;
  no: number;
}

const FIELD = /^([A-Za-z][\w ./-]*?):(?:\s+(.*))?$/;

function readState(kind: string, lines: Line[], start: Line): ContainerState {
  const get = (key: string) => {
    const at = lines.findIndex((l) => l.text.startsWith(`${key}:`));
    return at < 0 ? "" : lines[at].text.slice(key.length + 1).trim();
  };
  // A termination message can run over several lines, up to the exit code.
  const from = lines.findIndex((l) => l.text.startsWith("Message:"));
  const to = lines.findIndex((l) => l.text.startsWith("Exit Code:"));
  const message = from < 0 ? "" : [get("Message"), ...lines.slice(from + 1, to < from ? from + 1 : to).map((l) => l.text)].join("\n").trim();
  const exit = get("Exit Code");
  return {
    kind: kind === "Running" || kind === "Terminated" ? kind : "Waiting",
    reason: get("Reason"),
    message,
    exitCode: /^-?\d+$/.test(exit) ? Number(exit) : undefined,
    ranFor: secondsBetween(get("Started"), get("Finished")),
    line: (lines.find((l) => l.text.startsWith("Exit Code:")) ?? lines.find((l) => l.text.startsWith("Reason:")) ?? start).no,
  };
}

/** The lines under `at` that are indented further than it. */
function under(lines: Line[], at: number): Line[] {
  const out: Line[] = [];
  for (let i = at + 1; i < lines.length && (lines[i].text === "" || lines[i].indent > lines[at].indent); i++) out.push(lines[i]);
  return out.filter((l) => l.text !== "");
}

function readQuantities(lines: Line[]): Record<string, string> {
  return Object.fromEntries(lines.flatMap((l) => {
    const m = /^([\w./-]+):\s+(\S+)$/.exec(l.text);
    return m ? [[m[1], m[2]]] : [];
  }));
}

function readContainer(kind: PodContainer["kind"], name: string, head: Line, lines: Line[]): PodContainer {
  const c: PodContainer = { name, kind, image: "", ports: [], restarts: 0, limits: {}, requests: {}, probes: {}, line: head.no };
  const base = Math.min(...lines.map((l) => l.indent));
  lines.forEach((l, i) => {
    if (l.indent !== base) return;
    const m = FIELD.exec(l.text);
    if (!m) return;
    const [, key, raw = ""] = m;
    const value = raw.trim();
    if (key === "Image") c.image = value;
    else if (key === "Port" || key === "Ports") c.ports = none(value).split(",").flatMap((p) => /^\s*(\d+)\//.exec(p)?.[1] ?? []);
    else if (key === "State") c.state = readState(value, under(lines, i), l);
    else if (key === "Last State") c.last = readState(value, under(lines, i), l);
    else if (key === "Ready") c.ready = value === "True";
    else if (key === "Restart Count") c.restarts = Number(value) || 0;
    else if (key === "Limits") c.limits = readQuantities(under(lines, i));
    else if (key === "Requests") c.requests = readQuantities(under(lines, i));
    else if (key === "Liveness" || key === "Readiness" || key === "Startup") {
      const probe = parseProbe(value);
      if (probe) c.probes[key] = probe;
    }
  });
  return c;
}

const SECTIONS: Record<string, PodContainer["kind"]> = { "Init Containers": "init", Containers: "main", "Ephemeral Containers": "ephemeral" };

function readEvents(lines: Line[]): PodEvent[] {
  const events: PodEvent[] = [];
  let previous = 0;
  for (const l of lines) {
    const m = EVENT.exec(l.text);
    // A blank line or the next prompt ends the last message: what follows was copied along with it.
    const joined = l.no === previous + 1 && !/^(?:[\w@~:.[\]/-]*[$#%]|➜|❯)\s/.test(l.text);
    if (m) {
      const age = m[3].replace(/\s+/g, " ");
      const { from, message } = splitSource(m[4]);
      events.push({ type: m[1] as PodEvent["type"], reason: m[2], age, count: countOf(age), from, ...splitPath(message), line: l.no });
      previous = l.no;
    } else if (events.length > 0 && joined) {
      // Probe output and runtime errors can hold line breaks.
      previous = l.no;
      const last = events[events.length - 1];
      last.message = `${last.message}\n${l.text}`;
    }
  }
  return events;
}

/** Reads the block from one "Name:" line up to the next. */
function readPod(lines: Line[]): { pod: Pod; hasContainers: boolean; events: PodEvent[] } {
  const pod = emptyPod();
  let hasContainers = false;
  lines.forEach((l, i) => {
    if (l.indent !== 0) return;
    const m = FIELD.exec(l.text);
    if (!m) return;
    const [, key, raw = ""] = m;
    const value = none(raw.trim());
    if (key in SECTIONS) {
      hasContainers = true;
      const block = under(lines, i);
      const base = Math.min(...block.map((b) => b.indent));
      block.forEach((b, j) => {
        const name = b.indent === base ? /^([a-z0-9][a-z0-9-]*):$/.exec(b.text)?.[1] : undefined;
        if (!name) return;
        const body = under(block, j);
        if (body.length > 0) pod.containers.push(readContainer(SECTIONS[key], name, b, body));
      });
    } else if (key === "Name") pod.name ||= value;
    else if (key === "Namespace") pod.namespace ||= value;
    else if (key === "Node") pod.node = value.split("/")[0];
    else if (key === "Status") {
      pod.statusLine = l.no;
      const gone = /^Terminating \((?:lasts|expires in)?\s*(\S+?)\)$/.exec(value);
      pod.status = /^Terminating/.test(value) ? "Terminating" : value;
      if (gone && !/expires/.test(value)) pod.terminatingFor = parseAge(gone[1]);
    } else if (key === "Termination Grace Period") pod.grace = parseAge(value);
    else if (key === "Reason") pod.reason = value;
    else if (key === "Message") pod.message = value;
    else if (key === "Controlled By") pod.controlledBy = value;
    else if (key === "Node-Selectors") pod.nodeSelectors = [value, ...under(lines, i).map((u) => u.text)].filter((v) => v !== "");
    else if (key === "Resources") {
      const block = under(lines, i);
      const at = block.findIndex((b) => b.text === "Limits:");
      if (at >= 0) pod.podLimits = readQuantities(under(block, at));
    } else if (key === "Conditions") {
      for (const b of under(lines, i)) {
        const c = /^(\S+)\s+(True|False|Unknown)$/.exec(b.text);
        if (c) pod.conditions[c[1]] = c[2];
      }
    } else if (key === "Volumes") {
      const block = under(lines, i);
      const base = Math.min(...block.map((b) => b.indent));
      block.forEach((b, j) => {
        if (b.indent !== base || !b.text.endsWith(":")) return;
        const body = under(block, j).map((u) => u.text);
        const pick = (re: RegExp) => body.flatMap((t) => re.exec(t)?.[1] ?? [])[0] ?? "";
        pod.volumes.push({ name: b.text.slice(0, -1), type: pick(/^Type:\s+(\S+)/), ref: pick(/^(?:ClaimName|SecretName|Name):\s+(\S+)/) });
      });
    } else if (key === "Events") {
      pod.eventsShown = raw.trim() === "<none>" ? "none" : "listed";
      pod.events = readEvents(under(lines, i));
      if (pod.events.length === 0 && pod.eventsShown === "listed") pod.eventsShown = "missing";
    }
  });
  return { pod, hasContainers, events: pod.events };
}

/** Deeper than any real field, for lines that belong to a message. */
const DEEP = 99;

/**
 * kubectl prints a termination message or an event message as it is, so its second line can start in
 * column 0 and look like a new field. This pushes those lines back under the message they belong to.
 */
function keepMessagesTogether(lines: Line[]): Line[] {
  let inside: "" | "message" | "events" = "";
  return lines.map((l, i) => {
    if (inside === "message" && l.text.startsWith("Exit Code:")) inside = "";
    if (inside === "events" && l.indent === 0 && /^Name:\s+\S/.test(l.text)) inside = "";
    const out = inside !== "" && l.text !== "" ? { ...l, indent: DEEP } : l;
    if (inside === "" && l.indent > 0 && /^Message:/.test(l.text) && lines.slice(i + 1, i + 80).some((n) => n.text.startsWith("Exit Code:"))) inside = "message";
    else if (inside === "" && l.indent === 0 && /^Events:/.test(l.text)) inside = "events";
    return out;
  });
}

function readDescribe(raw: Line[]): PodInput {
  const lines = keepMessagesTogether(raw);
  const starts = lines.flatMap((l, i) => (l.indent === 0 && /^Name:\s+\S/.test(l.text) ? [i] : []));
  const pods: Pod[] = [];
  const others: OtherObject[] = [];
  for (const [n, start] of starts.entries()) {
    const block = lines.slice(start, starts[n + 1]);
    const { pod, hasContainers, events } = readPod(block);
    const has = (key: string) => block.some((l) => l.indent === 0 && l.text.startsWith(`${key}:`));
    if ((hasContainers || has("Node")) && !has("Selector") && !has("Pod Template") && !has("Capacity")) pods.push(pod);
    else {
      const kind = has("Capacity")
        ? "Node"
        : has("StrategyType")
          ? "Deployment"
          : has("Pods Statuses") && has("Parallelism")
            ? "Job"
            : has("Desired Number of Nodes Scheduled")
              ? "DaemonSet"
              : has("Update Strategy")
                ? "StatefulSet"
                : has("Pods Status")
                  ? "ReplicaSet"
                  : "Object";
      others.push({ kind, name: pod.name, namespace: pod.namespace, events });
    }
  }
  return { kind: "pods", source: "describe", pods: pods.slice(0, MAX_PODS), others };
}

/* ---------- kubectl get pod -o yaml | json ---------- */

const map = (v: Plain | undefined): PlainMap => (isMap(v) ? v : {});
const list = (v: Plain | undefined): PlainMap[] => (Array.isArray(v) ? v.filter(isMap) : []);
const str = (v: Plain | undefined): string => (typeof v === "string" || typeof v === "number" || typeof v === "boolean" ? String(v) : "");
const strings = (v: Plain | undefined): Record<string, string> => Object.fromEntries(Object.entries(map(v)).map(([k, q]) => [k, str(q)]));

function manifestState(v: Plain | undefined): ContainerState | undefined {
  const state = map(v);
  for (const kind of ["Waiting", "Running", "Terminated"] as const) {
    const key = kind.toLowerCase();
    if (!(key in state)) continue;
    const s = map(state[key]);
    const exit = str(s.exitCode);
    return {
      kind,
      reason: str(s.reason),
      message: str(s.message),
      exitCode: /^-?\d+$/.test(exit) ? Number(exit) : undefined,
      ranFor: secondsBetween(str(s.startedAt), str(s.finishedAt)),
    };
  }
  return undefined;
}

function manifestProbe(v: Plain | undefined): Probe | undefined {
  if (!isMap(v)) return undefined;
  const http = map(v.httpGet);
  const tcp = map(v.tcpSocket);
  const grpc = map(v.grpc);
  const port = str(http.port) || str(tcp.port) || str(grpc.port);
  const target = v.httpGet
    ? `http-get ${(str(http.scheme) || "HTTP").toLowerCase()}://${str(http.host)}:${port}${str(http.path) || "/"}`
    : v.tcpSocket
      ? `tcp-socket ${str(tcp.host)}:${port}`
      : v.grpc
        ? `grpc <pod>:${port}`
        : "exec";
  return {
    target,
    port: port || undefined,
    delay: Number(str(v.initialDelaySeconds)) || 0,
    timeout: Number(str(v.timeoutSeconds)) || 1,
    period: Number(str(v.periodSeconds)) || 10,
    failures: Number(str(v.failureThreshold)) || 3,
  };
}

function manifestPod(doc: PlainMap): Pod {
  const pod = emptyPod();
  const meta = map(doc.metadata);
  const spec = map(doc.spec);
  const status = map(doc.status);
  pod.name = str(meta.name);
  pod.namespace = str(meta.namespace);
  pod.node = str(spec.nodeName);
  pod.status = str(status.phase);
  pod.reason = str(status.reason);
  pod.message = str(status.message);
  pod.nodeSelectors = Object.entries(strings(spec.nodeSelector)).map(([k, v]) => `${k}=${v}`);
  pod.podLimits = strings(map(spec.resources).limits);
  const owner = list(meta.ownerReferences)[0];
  if (owner) pod.controlledBy = `${str(owner.kind)}/${str(owner.name)}`;

  const event = (reason: string, message: string) => pod.events.push({ type: "Warning", reason, age: "", count: 1, from: "", message });
  for (const c of list(status.conditions)) {
    pod.conditions[str(c.type)] = str(c.status);
    // The scheduler writes the text of its FailedScheduling event here too.
    if (str(c.type) === "PodScheduled" && str(c.status) === "False" && str(c.message)) event(str(c.reason) === "SchedulingGated" ? "SchedulingGated" : "FailedScheduling", str(c.message));
  }

  const groups = [
    ["init", spec.initContainers, status.initContainerStatuses],
    ["main", spec.containers, status.containerStatuses],
    ["ephemeral", spec.ephemeralContainers, status.ephemeralContainerStatuses],
  ] as const;
  for (const [kind, containers, statuses] of groups) {
    for (const c of list(containers)) {
      const s = list(statuses).find((x) => str(x.name) === str(c.name));
      const resources = map(c.resources);
      const probes: PodContainer["probes"] = {};
      for (const [type, key] of [["Liveness", "livenessProbe"], ["Readiness", "readinessProbe"], ["Startup", "startupProbe"]] as const) {
        const probe = manifestProbe(c[key]);
        if (probe) probes[type] = probe;
      }
      pod.containers.push({
        name: str(c.name),
        kind,
        image: str(c.image),
        ports: list(c.ports).map((p) => str(p.containerPort)),
        state: manifestState(s?.state),
        last: manifestState(s?.lastState),
        ready: s ? str(s.ready) === "true" : undefined,
        restarts: Number(str(s?.restartCount)) || 0,
        limits: strings(resources.limits),
        requests: strings(resources.requests),
        probes,
      });
    }
  }
  for (const v of list(spec.volumes)) {
    const type = v.persistentVolumeClaim ? "PersistentVolumeClaim" : v.secret ? "Secret" : v.configMap ? "ConfigMap" : "";
    pod.volumes.push({ name: str(v.name), type, ref: str(map(v.persistentVolumeClaim).claimName) || str(map(v.secret).secretName) || str(map(v.configMap).name) });
  }
  return pod;
}

function readManifest(text: string): PodInput {
  let docs: Plain[];
  if (/^\s*[{[]/.test(text)) {
    try {
      docs = [JSON.parse(text) as Plain];
    } catch {
      return { kind: "error", error: "This looks like JSON, but it does not parse. Copy the whole output, from the first { to the last }." };
    }
  } else {
    const parsed = parsePlainDocuments(text);
    if ("error" in parsed) return { kind: "error", error: parsed.error };
    docs = parsed.docs;
  }
  const objects = docs.flatMap((d) => (isMap(d) ? (/List$/.test(str(d.kind)) ? list(d.items) : [d]) : []));
  const found = objects.filter((o) => str(o.kind) === "Pod" || (str(o.kind) === "" && "spec" in o && isMap(o.status) && "phase" in o.status));
  if (found.length === 0) {
    const kind = objects.map((o) => str(o.kind)).find((k) => k !== "");
    return {
      kind: "error",
      error: kind
        ? `This is a ${kind}, not a Pod. A ${kind} does not say why its pods fail. Run kubectl get pods, then paste kubectl describe pod for the one that is failing.`
        : "No Pod found in this YAML or JSON.",
    };
  }
  if (found.every((o) => Object.keys(map(o.status)).length === 0)) {
    return { kind: "error", error: "This Pod has no status, so it is the manifest you wrote and not what the cluster reports. Paste kubectl describe pod, or kubectl get pod NAME -o yaml." };
  }
  return { kind: "pods", source: "manifest", pods: found.slice(0, MAX_PODS).map(manifestPod), others: [] };
}

/* ---------- Tables ---------- */

function readPodTable(lines: Line[], header: number): PodInput {
  const withNamespace = /^NAMESPACE\s/.test(lines[header].text);
  const rows: PodRow[] = [];
  for (const l of lines.slice(header + 1)) {
    const m = /^(?:(\S+)\s+)?(\S+)\s+(\d+\/\d+)\s+(\S+)\s+(\d+)(?:\s|$)/.exec(l.text);
    if (m) rows.push({ namespace: withNamespace ? (m[1] ?? "") : "", name: m[2], ready: m[3], status: m[4], restarts: Number(m[5]), line: l.no });
  }
  return rows.length > 0 ? { kind: "table", rows } : { kind: "error", error: "This has the header of kubectl get pods but no pods under it." };
}

function readEventTable(lines: Line[]): OtherObject[] {
  const objects = new Map<string, OtherObject>();
  for (const l of lines) {
    const m = EVENT_ROW.exec(l.text);
    if (!m) continue;
    const kind = m[5].toLowerCase();
    const key = `${m[1] ?? ""} ${kind} ${m[6]}`;
    const object = objects.get(key) ?? { kind: kind === "pod" ? "Pod" : m[5], name: m[6], namespace: m[1] ?? "", events: [] };
    const age = m[2].replace(/\s+/g, " ");
    object.events.push({ type: m[3] as PodEvent["type"], reason: m[4], age, count: countOf(age), from: "", message: m[7], line: l.no });
    objects.set(key, object);
  }
  return [...objects.values()];
}

/* ---------- Entry ---------- */

/** Terminal colours, a copied prompt, Windows line ends and tabs all come along when people copy. */
function toLines(text: string): Line[] {
  const raw = text.replace(/\u001b\[[0-9;]*[A-Za-z]/g, "").replace(/\u00a0/g, " ").replace(/\r\n?/g, "\n").split("\n");
  // Output copied from a chat or an issue is often indented or quoted as a whole.
  // The line after the first field shows that it is the top of an object, not a Name: further in.
  const name =
    raw
      .map((l, i) => {
        const prefix = /^([\s>]+)(?:Name|apiVersion|kind):\s+\S/.exec(l)?.[1];
        return prefix && raw[i + 1]?.startsWith(prefix) && /^(?:Namespace|Labels|Selector|Roles|kind|apiVersion|metadata):/.test(raw[i + 1].slice(prefix.length)) ? prefix : undefined;
      })
      .find((p) => p !== undefined) ?? "";
  return raw.map((l, i) => {
    const cut = (name !== "" && l.startsWith(name) ? l.slice(name.length) : l).replace(/\t/g, "  ").trimEnd();
    return { text: cut.trimStart(), indent: cut.length - cut.trimStart().length, no: i + 1 };
  });
}

export function readPodInput(text: string): PodInput {
  if (text.trim() === "") return { kind: "error", error: "Paste the output of kubectl describe pod to start." };
  const lines = toLines(text);

  if (/^\s*(?:\{|\[\s*[{\]])/.test(text)) return readManifest(text);
  if (lines.some((l) => l.indent === 0 && /^Name:\s+\S/.test(l.text))) {
    const result = readDescribe(lines);
    if (result.kind === "pods" && (result.pods.length > 0 || result.others.length > 0)) return result;
  }
  if (lines.some((l) => l.indent === 0 && /^(?:apiVersion|kind):\s+\S/.test(l.text))) {
    return readManifest(lines.map((l) => " ".repeat(l.indent) + l.text).join("\n"));
  }

  const header = lines.findIndex((l) => /^(?:NAMESPACE\s+)?NAME\s+READY\s+STATUS\s+RESTARTS/.test(l.text));
  if (header >= 0) return readPodTable(lines, header);

  const table = readEventTable(lines);
  if (table.length > 0) return { kind: "events", objects: table };

  // Only part of the output: the containers or the events without the top.
  const partial = lines.some((l) => /^(?:Init Containers|Containers|Events):/.test(l.text)) || lines.some((l) => EVENT.test(l.text));
  if (partial) {
    const at = lines.findIndex((l) => /^(?:Init Containers|Containers|Events|Conditions):/.test(l.text));
    const shift = at >= 0 ? lines[at].indent : 0;
    const moved = keepMessagesTogether(lines.map((l) => ({ ...l, indent: Math.max(0, l.indent - shift) })));
    const { pod } = readPod(moved);
    if (pod.events.length === 0) {
      pod.events = readEvents(lines.filter((l) => l.text !== ""));
      if (pod.events.length > 0) pod.eventsShown = "listed";
    }
    if (pod.containers.length > 0 || pod.events.length > 0) return { kind: "pods", source: "describe", pods: [pod], others: [] };
  }
  return { kind: "message", text: text.trim() };
}
