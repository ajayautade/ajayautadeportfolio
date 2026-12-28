/**
 * Edits that correct what the Kubernetes manifest checker finds. The YAML reader gives the line of
 * every key, and the edits add or change lines there, so comments, order and spacing stay as written.
 * Flow style ({a: b}), anchors, Helm templates and JSON are left alone.
 */
import { editLines, withLines, type Fix, type FindingIds, type LineEdit } from "./fixes";
import {
  API_CHANGES,
  checkManifest,
  entry,
  get,
  items,
  parseYamlDocuments,
  podSpecOf,
  str,
  WORKLOADS,
  type YEntry,
  type YMap,
  type YNode,
} from "./k8s-manifest";
import { selectorLabels } from "./k8s-rejects";

export const manifestFindingIds: FindingIds = (text) => {
  const result = checkManifest(text);
  return "error" in result ? null : result.findings.map((f) => f.id);
};

const spaces = (n: number) => " ".repeat(n);
const indentOf = (line: string) => line.length - line.trimStart().length;

/** Column of a map's keys, or null when the map is not written one key per line. */
function columnOf(lines: string[], map: YNode | undefined): number | null {
  if (map?.kind !== "map" || map.entries.length === 0) return null;
  const line = lines[map.line - 1];
  const col = line.match(/^\s*(?:-\s+)*/)![0].length;
  if (line[col] === "{") return null;
  // Every key has to stand at that column, or this is not the plain layout the edits expect
  const straight = map.entries.every((e) => {
    const own = lines[e.line - 1];
    const at = own.match(/^\s*(?:-\s+)*/)![0].length;
    return at === col && own.slice(col).replace(/^["']/, "").startsWith(e.key);
  });
  return straight ? col : null;
}

/** Index just after the last line of the value that starts with this key. */
function endOf(lines: string[], e: YEntry, col: number): number {
  let end = e.line;
  for (let i = e.line; i < lines.length; i++) {
    const line = lines[i];
    if (line.trim() === "") continue;
    const indent = indentOf(line);
    const list = indent === col && /^-(\s|$)/.test(line.trim());
    if (/^(---|\.\.\.)(\s|$)/.test(line) || (indent <= col && !list)) break;
    end = i + 1;
  }
  return end;
}

/** Index just after the last line of a map. */
const endOfMap = (lines: string[], map: YMap, col: number) => endOf(lines, map.entries.reduce((a, b) => (b.line > a.line ? b : a)), col);

/** True when the key's value starts on the next line, so another key can be added to it. */
const opensBlock = (lines: string[], e: YEntry) => /:\s*(#.*)?$/.test(lines[e.line - 1]);

interface Obj {
  kind: string;
  node: YNode;
}

function objects(text: string): Obj[] {
  return parseYamlDocuments(text).docs.flatMap(({ node }) => {
    const kind = str(get(node, "kind"));
    if (!kind) return [];
    if (!kind.endsWith("List")) return [{ kind, node }];
    return items(get(node, "items")).flatMap((item) => {
      const own = str(get(item, "kind"));
      return own ? [{ kind: own, node: item }] : [];
    });
  });
}

/** Templates, JSON, and anchors and aliases, where one line can stand for several places. */
const leaveAlone = (text: string) =>
  /\{\{/.test(text) || /^\s*[{[]/.test(text) || /^\s*<<\s*:/m.test(text) || /(?:^|:|-)[ \t]+[&*][A-Za-z_][\w.-]*[ \t]*$/m.test(text);

function edit(text: string, plan: (lines: string[], objs: Obj[]) => LineEdit[]): string {
  if (leaveAlone(text)) return text;
  return withLines(text, (lines) => {
    const edits = plan(lines, objects(lines.join("\n")));
    return edits.length ? editLines(lines, edits) : null;
  });
}

interface Container {
  node: YMap;
  col: number;
  init: boolean;
  obj: Obj;
}

function containers(lines: string[], objs: Obj[]): Container[] {
  return objs
    .filter((o) => (WORKLOADS as readonly string[]).includes(o.kind))
    .flatMap((obj) => {
      const spec = podSpecOf(obj.kind, obj.node);
      return (["initContainers", "containers"] as const).flatMap((key) =>
        items(get(spec, key)).flatMap((node) => {
          const col = columnOf(lines, node);
          return node.kind === "map" && col !== null ? [{ node, col, init: key === "initContainers", obj }] : [];
        }),
      );
    });
}

/** Adds a key to a container's map under `parent`, creating the parent when it is missing. */
function addUnder(lines: string[], c: Container, parent: string, child: string[]): LineEdit[] {
  const existing = entry(c.node, parent);
  if (!existing) return [{ at: endOfMap(lines, c.node, c.col), insert: [`${spaces(c.col)}${parent}:`, ...child.map((l) => spaces(c.col + 2) + l)] }];
  const col = columnOf(lines, existing.value);
  if (col === null || !opensBlock(lines, existing)) return [];
  return [{ at: endOf(lines, existing, c.col), insert: child.map((l) => spaces(col) + l) }];
}

/* ------------------------------------------------------------------ */
/* API versions                                                        */
/* ------------------------------------------------------------------ */

/** Changes one `key: value` line, keeping a comment after it. */
const setValue = (line: string, value: string) => line.replace(/^(\s*(?:-\s+)*["']?[\w.-]+["']?\s*:\s*)("[^"]*"|'[^']*'|[^\s#]+)/, (_, key: string) => key + value);

/** Versions where only the apiVersion line differs for this object. */
function sameFields(apiVersion: string, o: Obj, text: string): boolean {
  if (!API_CHANGES[`${apiVersion} ${o.kind}`]?.changes) return true;
  if (apiVersion === "autoscaling/v2beta2") return !/targetAverage|targetValue/.test(text);
  if (apiVersion === "policy/v1beta1" && o.kind === "PodDisruptionBudget") {
    const selector = get(o.node, "spec", "selector");
    return selector?.kind === "map" && selector.entries.length > 0;
  }
  return false;
}

function moveVersions(text: string): string {
  return edit(text, (lines, objs) =>
    objs.flatMap((o) => {
      const e = entry(o.node, "apiVersion");
      const from = str(e?.value);
      const change = from ? API_CHANGES[`${from} ${o.kind}`] : undefined;
      if (!e || !from || !change?.removedIn || !change.replacement || change.replacementKind || !sameFields(from, o, text)) return [];
      return [{ at: e.line - 1, remove: 1, insert: [setValue(lines[e.line - 1], change.replacement)] }];
    }),
  );
}

/** Old Deployments and friends: apps/v1, with the selector the old version filled in by itself. */
function moveToApps(text: string): string {
  return edit(text, (lines, objs) =>
    objs.flatMap((o): LineEdit[] => {
      const e = entry(o.node, "apiVersion");
      const from = str(e?.value);
      if (!e || !from || API_CHANGES[`${from} ${o.kind}`]?.replacement !== "apps/v1") return [];
      const spec = entry(o.node, "spec");
      const version = { at: e.line - 1, remove: 1, insert: [setValue(lines[e.line - 1], "apps/v1")] };
      if (!spec || entry(spec.value, "rollbackTo")) return [];
      if (entry(spec.value, "selector")) return [version];
      const labels = get(spec.value, "template", "metadata", "labels");
      const col = columnOf(lines, spec.value);
      const labelCol = columnOf(lines, labels);
      const template = entry(spec.value, "template");
      if (labels?.kind !== "map" || col === null || labelCol === null || !template) return [];
      const step = Math.max(2, col - indentOf(lines[spec.line - 1]));
      return [
        version,
        {
          at: template.line - 1,
          insert: [
            `${spaces(col)}selector:`,
            `${spaces(col + step)}matchLabels:`,
            ...labels.entries.map((l) => spaces(col + step * 2) + lines[l.line - 1].slice(labelCol).replace(/\s+#.*$/, "")),
          ],
        },
      ];
    }),
  );
}

/** serviceName and servicePort become the nested service block of networking.k8s.io/v1. */
function nestService(lines: string[], backend: YNode): LineEdit[] | null {
  const name = entry(backend, "serviceName");
  const port = entry(backend, "servicePort");
  const col = columnOf(lines, backend);
  const value = (e: YEntry) => lines[e.line - 1].match(/:\s*("[^"]*"|'[^']*'|[^\s#]+)/)?.[1];
  if (!name || !port || col === null || !value(name) || !value(port)) return null;
  const [first, second] = name.line < port.line ? [name, port] : [port, name];
  const number = /^\d+$/.test(str(port.value) ?? "");
  return [
    {
      at: first.line - 1,
      remove: 1,
      insert: [
        `${spaces(col)}service:`,
        `${spaces(col + 2)}name: ${value(name)}`,
        `${spaces(col + 2)}port:`,
        `${spaces(col + 4)}${number ? "number" : "name"}: ${number ? str(port.value) : value(port)}`,
      ],
    },
    { at: second.line - 1, remove: 1, insert: [] },
  ];
}

function moveIngress(text: string): string {
  return edit(text, (lines, objs) =>
    objs.flatMap((o) => {
      const e = entry(o.node, "apiVersion");
      if (o.kind !== "Ingress" || !e || !/^(extensions|networking\.k8s\.io)\/v1beta1$/.test(str(e.value) ?? "")) return [];
      const edits: LineEdit[] = [{ at: e.line - 1, remove: 1, insert: [setValue(lines[e.line - 1], "networking.k8s.io/v1")] }];
      const fallback = entry(get(o.node, "spec"), "backend");
      if (fallback) {
        const nested = nestService(lines, fallback.value);
        if (!nested || !opensBlock(lines, fallback)) return [];
        edits.push({ at: fallback.line - 1, remove: 1, insert: [lines[fallback.line - 1].replace("backend", "defaultBackend")] }, ...nested);
      }
      for (const rule of items(get(o.node, "spec", "rules")))
        for (const path of items(get(rule, "http", "paths"))) {
          const col = columnOf(lines, path);
          const backend = entry(path, "backend");
          if (path.kind !== "map" || col === null || !backend) return [];
          if (!entry(backend.value, "resource")) {
            const nested = nestService(lines, backend.value);
            if (!nested) return [];
            edits.push(...nested);
          }
          if (!entry(path, "pathType")) {
            const at = entry(path, "path")?.line ?? endOfMap(lines, path, col);
            edits.push({ at, insert: [`${spaces(col)}pathType: ImplementationSpecific`] });
          }
        }
      return edits;
    }),
  );
}

/* ------------------------------------------------------------------ */
/* Containers                                                          */
/* ------------------------------------------------------------------ */

const hasAny = (n: YNode | undefined) => n?.kind === "map" && n.entries.length > 0;

function addResources(text: string): string {
  return edit(text, (lines, objs) =>
    containers(lines, objs).flatMap((c): LineEdit[] => {
      if (c.init) return [];
      const existing = entry(c.node, "resources");
      const requests = get(existing?.value, "requests");
      const limits = entry(existing?.value, "limits");
      if (!hasAny(existing?.value)) {
        const block = ["resources:", "  requests:", "    cpu: 100m", "    memory: 256Mi", "  limits:", "    memory: 256Mi"].map((l) => spaces(c.col) + l);
        // resources: {} is the common way to say "nothing set"
        if (existing) return /:\s*(\{\s*\})?\s*(#.*)?$/.test(lines[existing.line - 1]) ? [{ at: existing.line - 1, remove: 1, insert: block }] : [];
        return [{ at: endOfMap(lines, c.node, c.col), insert: block }];
      }
      const memory = str(get(requests, "memory"));
      if (!memory || str(get(limits?.value, "memory"))) return [];
      if (!limits) return addUnder(lines, c, "resources", ["limits:", `  memory: ${memory}`]);
      const col = columnOf(lines, limits.value);
      return col === null || !opensBlock(lines, limits) ? [] : [{ at: limits.line, insert: [`${spaces(col)}memory: ${memory}`] }];
    }),
  );
}

function addReadiness(text: string): string {
  return edit(text, (lines, objs) =>
    containers(lines, objs).flatMap((c): LineEdit[] => {
      if (c.init || entry(c.node, "readinessProbe") || ["Job", "CronJob"].includes(c.obj.kind)) return [];
      if (c.obj.kind === "Pod" && /^(Never|OnFailure)$/.test(str(get(c.obj.node, "spec", "restartPolicy")) ?? "")) return [];
      const port = items(get(c.node, "ports")).find((p) => (str(get(p, "protocol")) ?? "TCP") === "TCP" && /^\d+$/.test(str(get(p, "containerPort")) ?? ""));
      if (!port) return [];
      const block = ["readinessProbe:", "  tcpSocket:", `    port: ${str(get(port, "containerPort"))}`, "  periodSeconds: 5"];
      return [{ at: endOfMap(lines, c.node, c.col), insert: block.map((l) => spaces(c.col) + l) }];
    }),
  );
}

function setSecurity(key: "allowPrivilegeEscalation" | "runAsNonRoot", value: string) {
  return (text: string) =>
    edit(text, (lines, objs) =>
      containers(lines, objs).flatMap((c): LineEdit[] => {
        const own = get(c.node, "securityContext");
        const pod = get(podSpecOf(c.obj.kind, c.obj.node), "securityContext");
        // Set to the other value on purpose: that is the author's to change
        if (entry(own, key) || str(get(own, "privileged")) === "true") return [];
        if (key === "runAsNonRoot" && (entry(pod, key) || entry(own, "runAsUser") || entry(pod, "runAsUser"))) return [];
        // The API server rejects allowPrivilegeEscalation: false next to CAP_SYS_ADMIN
        if (key === "allowPrivilegeEscalation" && items(get(own, "capabilities", "add")).some((cap) => /SYS_ADMIN|^ALL$/.test(str(cap) ?? ""))) return [];
        return addUnder(lines, c, "securityContext", [`${key}: ${value}`]);
      }),
    );
}

/** The Secret name and key an env value moves to, the same ones the checker's own example shows. */
const secretKey = (name: string) => name.toLowerCase().replace(/_/g, "-");
const objectName = (o: Obj) => str(get(o.node, "metadata", "name"));

function plainSecrets(text: string) {
  const result = checkManifest(text);
  if ("error" in result || leaveAlone(text)) return [];
  const flagged = new Set(result.findings.filter((f) => f.id === "plain-secret").map((f) => f.line));
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  return containers(lines, objects(lines.join("\n"))).flatMap((c) =>
    items(get(c.node, "env")).flatMap((env) => {
      const value = entry(env, "value");
      const name = str(get(env, "name"));
      const owner = objectName(c.obj);
      const col = columnOf(lines, env);
      if (!value || !name || !owner || col === null || !flagged.has(value.line)) return [];
      // A value over several lines, or one that shares its line with the dash, needs a person
      if (endOf(lines, value, col) !== value.line || /:\s*[|>]/.test(lines[value.line - 1]) || lines[value.line - 1].trim().startsWith("-")) return [];
      return [{ name, owner, col, line: value.line, namespace: str(get(c.obj.node, "metadata", "namespace")) }];
    }),
  );
}

function moveSecrets(text: string): string {
  return edit(text, () =>
    plainSecrets(text).map((s) => ({
      at: s.line - 1,
      remove: 1,
      insert: ["valueFrom:", "  secretKeyRef:", `    name: ${s.owner}-secrets`, `    key: ${secretKey(s.name)}`].map((l) => spaces(s.col) + l),
    })),
  );
}

/** One kubectl command per Secret, with a placeholder in place of each value. */
function secretCommand(text: string): string | undefined {
  const bySecret = new Map<string, Set<string>>();
  for (const s of plainSecrets(text)) {
    const start = `kubectl create secret generic ${s.owner}-secrets${s.namespace ? ` -n ${s.namespace}` : ""}`;
    bySecret.set(start, (bySecret.get(start) ?? new Set()).add(`--from-literal=${secretKey(s.name)}='<value>'`));
  }
  return bySecret.size ? [...bySecret].map(([start, keys]) => [start, ...keys].join(" \\\n  ")).join("\n") : undefined;
}

/* ------------------------------------------------------------------ */
/* What the API server refuses                                         */
/* ------------------------------------------------------------------ */

const VALUE_LINE = /^(\s*(?:-\s+)*(?:["']?[\w./-]+["']?\s*:\s+)?)("[^"]*"|'[^']*'|[^\s#[{|>&*!"'][^#]*?)(\s*(?:#.*)?)$/;
const KEY_LINE = /^(\s*(?:-\s+)*)["']?[\w./-]+["']?(\s*:(?:\s.*)?)$/;

/** Makes the one-line corrections that the findings with this id carry. */
const changeLines = (id: string) => (text: string) => {
  const result = checkManifest(text);
  if ("error" in result) return text;
  return edit(text, (lines) =>
    result.findings.flatMap((f): LineEdit[] => {
      if (f.id !== id || !f.change || f.line === undefined) return [];
      const line = lines[f.line - 1];
      const { change } = f;
      const next = "value" in change ? line.replace(VALUE_LINE, (_, start: string, _old: string, end: string) => start + change.value + end) : line.replace(KEY_LINE, (_, start: string, end: string) => start + change.key + end);
      return next === line ? [] : [{ at: f.line - 1, remove: 1, insert: [next] }];
    }),
  );
};

function addSelector(text: string): string {
  return edit(text, (lines, objs) =>
    objs.flatMap((o): LineEdit[] => {
      const spec = entry(o.node, "spec");
      const labels = get(spec?.value, "template", "metadata", "labels");
      const template = entry(spec?.value, "template");
      const col = columnOf(lines, spec?.value);
      const labelCol = columnOf(lines, labels);
      if (!["Deployment", "StatefulSet", "DaemonSet", "ReplicaSet"].includes(o.kind) || str(get(o.node, "apiVersion")) !== "apps/v1") return [];
      if (!template || entry(spec?.value, "selector") || labels?.kind !== "map" || col === null || labelCol === null) return [];
      const rows = selectorLabels(labels).map((l) => spaces(col + 4) + lines[l.line - 1].slice(labelCol).replace(/\s+#.*$/, ""));
      return [{ at: template.line - 1, insert: [`${spaces(col)}selector:`, `${spaces(col + 2)}matchLabels:`, ...rows] }];
    }),
  );
}

function addJobRestart(text: string): string {
  return edit(text, (lines, objs) =>
    objs.flatMap((o): LineEdit[] => {
      const spec = podSpecOf(o.kind, o.node);
      const col = columnOf(lines, spec);
      if (!["Job", "CronJob"].includes(o.kind) || spec?.kind !== "map" || col === null) return [];
      const policy = entry(spec, "restartPolicy");
      if (!policy) return [{ at: spec.line - 1, insert: [`${spaces(col)}restartPolicy: OnFailure`] }];
      return str(policy.value) === "Always" ? [{ at: policy.line - 1, remove: 1, insert: [setValue(lines[policy.line - 1], "OnFailure")] }] : [];
    }),
  );
}

/** pathType and the port block on Ingress objects that already have the current version. */
function completeIngress(text: string): string {
  return edit(text, (lines, objs) =>
    objs.flatMap((o) => {
      if (o.kind !== "Ingress" || str(get(o.node, "apiVersion")) !== "networking.k8s.io/v1") return [];
      return items(get(o.node, "spec", "rules")).flatMap((rule) =>
        items(get(rule, "http", "paths")).flatMap((path): LineEdit[] => {
          const col = columnOf(lines, path);
          if (path.kind !== "map" || col === null) return [];
          const edits: LineEdit[] = [];
          const port = entry(get(path, "backend", "service"), "port");
          const value = str(port?.value);
          if (port && value && VALUE_LINE.test(lines[port.line - 1])) {
            const at = indentOf(lines[port.line - 1]);
            edits.push({ at: port.line - 1, remove: 1, insert: [`${spaces(at)}port:`, `${spaces(at + 2)}${/^\d+$/.test(value) ? "number" : "name"}: ${value}`] });
          }
          if (!entry(path, "pathType")) edits.push({ at: entry(path, "path")?.line ?? endOfMap(lines, path, col), insert: [`${spaces(col)}pathType: Prefix`] });
          return edits;
        }),
      );
    }),
  );
}

export const MANIFEST_FIXES: Fix[] = [
  {
    id: "field-name",
    title: "Correct misspelled field names",
    targets: ["unknown-field"],
    reveals: ["string-type", "number-type", "list-type", "bad-quantity", "limit-below-request", "volume-missing", "port-name", "plain-secret", "no-requests", "no-memory-limit"],
    apply: changeLines("unknown-field"),
  },
  {
    id: "string-type",
    title: "Put quotes around numbers and true/false where text is needed",
    targets: ["string-type"],
    apply: changeLines("string-type"),
  },
  {
    id: "number-type",
    title: "Remove quotes from fields that take a number",
    targets: ["number-type"],
    apply: changeLines("number-type"),
  },
  {
    id: "list-type",
    title: "Write command and args as lists",
    targets: ["list-type"],
    apply: changeLines("list-type"),
  },
  {
    id: "bad-quantity",
    title: "Write memory amounts with Mi or Gi",
    check: "512m, 512MB and a bare 512 all become 512Mi. Check that megabytes is what you meant.",
    targets: ["bad-quantity"],
    reveals: ["limit-below-request"],
    apply: changeLines("bad-quantity"),
  },
  {
    id: "no-selector",
    title: "Add the selector that apps/v1 needs",
    targets: ["no-selector"],
    apply: addSelector,
  },
  {
    id: "restart-policy",
    title: "Set restartPolicy: OnFailure on Jobs",
    check: "OnFailure restarts the container in the same pod. Use Never to keep the log of every failed try.",
    targets: ["restart-policy"],
    apply: addJobRestart,
  },
  {
    id: "ingress-path",
    title: "Add pathType and write the Service port as a block",
    check: "Paths get pathType: Prefix, which also matches everything below them. Use Exact where only the path itself should match.",
    targets: ["ingress-path"],
    apply: completeIngress,
  },
  {
    id: "api-version",
    title: "Move removed API versions to the current one",
    targets: ["api-removed"],
    apply: moveVersions,
  },
  {
    id: "api-ingress",
    title: "Rewrite Ingress objects for networking.k8s.io/v1",
    check: "Every path gets pathType: ImplementationSpecific, which is what the old version did without saying so. Change it to Prefix or Exact if you know which one you mean.",
    targets: ["api-removed"],
    apply: moveIngress,
  },
  {
    id: "api-apps",
    title: "Move old workloads to apps/v1 and add the selector",
    check: "Defaults changed between the versions, for rolling updates above all. If the object already runs in a cluster, compare first with kubectl diff.",
    targets: ["api-removed"],
    apply: moveToApps,
  },
  {
    id: "plain-secret",
    title: "Read passwords and keys from a Secret",
    check: "Create the Secret before you apply this, or the pod will not start. Change any password that was ever committed.",
    targets: ["plain-secret"],
    apply: moveSecrets,
    command: secretCommand,
  },
  {
    id: "resources",
    title: "Add memory and CPU requests and a memory limit",
    check: "Where nothing was set, 100m and 256Mi are only a starting point. Replace them with what the container really uses: kubectl top pod shows it.",
    targets: ["no-resources", "no-memory-limit"],
    apply: addResources,
  },
  {
    id: "readiness",
    title: "Wait for the app's port before sending traffic",
    check: "This only tests that the port is open. If the app has a health page, use httpGet with its path instead.",
    targets: ["no-readiness"],
    apply: addReadiness,
  },
  {
    id: "privilege-escalation",
    title: "Set allowPrivilegeEscalation: false",
    check: "Breaks an image that uses sudo or another setuid program at run time. Most do not.",
    targets: ["privilege-escalation"],
    apply: setSecurity("allowPrivilegeEscalation", "false"),
  },
  {
    id: "root",
    title: "Refuse to start as root",
    check: "The pod will not start if the image runs as root, or if its Dockerfile names a user instead of giving a number. Set runAsUser to the number in that case.",
    targets: ["root"],
    apply: setSecurity("runAsNonRoot", "true"),
  },
];
