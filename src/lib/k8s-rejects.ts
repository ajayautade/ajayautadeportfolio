/**
 * Checks for manifests that look right and still fail: what the API server or kubectl refuses (a number
 * where a string belongs, a field one level too high, a limit below its request), and objects that are
 * accepted and then do nothing (an autoscaler with no request to measure against).
 *
 * Field names come from the published OpenAPI description of Kubernetes 1.38 (checked 2026-12-28). A name
 * that is not in the lists is only reported when it is clearly a known field in the wrong place or a
 * misspelled one, so a field newer than the lists is never called a mistake.
 */
import type { Finding } from "./k8s-manifest";
import { entry, get, items, str, type YEntry, type YNode, type YScalar } from "./yaml-reader";

export const WORKLOADS = ["Deployment", "StatefulSet", "DaemonSet", "ReplicaSet", "Job", "CronJob", "Pod"] as const;

export function podSpecOf(kind: string, obj: YNode): YNode | undefined {
  if (kind === "Pod") return get(obj, "spec");
  if (kind === "CronJob") return get(obj, "spec", "jobTemplate", "spec", "template", "spec");
  return get(obj, "spec", "template", "spec");
}

export interface Obj {
  kind: string;
  name: string;
  node: YNode;
  line: number;
}
type Add = (f: Finding) => void;

/** Findings that mean the manifest cannot be applied, or can never work, as written. */
export const REJECT_IDS = [
  "string-type", "number-type", "list-type", "duplicate-key", "unknown-field", "bad-name", "bad-quantity", "limit-below-request",
  "volume-missing", "port-name", "restart-policy", "no-selector", "schedule", "ingress-path", "ingress-host", "hpa-range",
];

const words = (text: string) => new Set(text.split(" "));
const POD_SPEC = words(
  "activeDeadlineSeconds affinity automountServiceAccountToken containers dnsConfig dnsPolicy enableServiceLinks ephemeralContainers evictionResponders hostAliases hostIPC hostNetwork hostPID hostUsers hostname hostnameOverride imagePullSecrets initContainers nodeName nodeSelector os overhead podNetwork preemptionPolicy priority priorityClassName readinessGates resourceClaims resources restartPolicy runtimeClassName schedulerName schedulingGates schedulingGroup securityContext serviceAccount serviceAccountName setHostnameAsFQDN shareProcessNamespace subdomain terminationGracePeriodSeconds tolerations topologySpreadConstraints volumes",
);
const CONTAINER = words(
  "args command env envFrom hostCgroupNamespace image imagePullPolicy lifecycle livenessProbe name ports readinessProbe resizePolicy resources restartPolicy restartPolicyRules securityContext startupProbe stdin stdinOnce terminationMessagePath terminationMessagePolicy tty volumeDevices volumeMounts workingDir",
);
const SECURITY = words("allowPrivilegeEscalation appArmorProfile capabilities cgroupOptions privileged procMount readOnlyRootFilesystem runAsGroup runAsNonRoot runAsUser seLinuxOptions seccompProfile windowsOptions");
const POD_SECURITY = words("appArmorProfile fsGroup fsGroupChangePolicy runAsGroup runAsNonRoot runAsUser seLinuxChangePolicy seLinuxOptions seccompProfile supplementalGroups supplementalGroupsPolicy sysctls windowsOptions");
const PROBE = words("exec failureThreshold grpc httpGet initialDelaySeconds periodSeconds successThreshold tcpSocket terminationGracePeriodSeconds timeoutSeconds");
const JOB = words("activeDeadlineSeconds backoffLimit backoffLimitPerIndex completionMode completions managedBy manualSelector maxFailedIndexes parallelism podFailurePolicy podReplacementPolicy scheduling selector successPolicy suspend template ttlSecondsAfterFinished");
const SPECS: Record<string, Set<string>> = {
  Deployment: words("minReadySeconds paused progressDeadlineSeconds replicas revisionHistoryLimit scheduling selector strategy template"),
  StatefulSet: words("minReadySeconds ordinals persistentVolumeClaimRetentionPolicy podManagementPolicy replicas revisionHistoryLimit selector serviceName template updateStrategy volumeClaimTemplates"),
  DaemonSet: words("minReadySeconds revisionHistoryLimit selector template updateStrategy"),
  Job: JOB,
  CronJob: words("concurrencyPolicy failedJobsHistoryLimit jobTemplate schedule startingDeadlineSeconds successfulJobsHistoryLimit suspend timeZone"),
};

const templated = (s: string | undefined) => s !== undefined && /\{\{|\$\{|\$\(/.test(s);
const entries = (n: YNode | undefined): YEntry[] => (n?.kind === "map" ? n.entries : []);
const isWorkload = (kind: string) => (WORKLOADS as readonly string[]).includes(kind);

/* ------------------------------------------------------------------ */
/* Types                                                               */
/* ------------------------------------------------------------------ */

const BOOLEAN_RE = /^(?:true|True|TRUE|false|False|FALSE|yes|Yes|YES|no|No|NO|on|On|ON|off|Off|OFF)$/;
const NUMBER_RE = /^[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][-+]?\d+)?$|^0x[0-9a-fA-F]+$/;

/** How YAML 1.1, which kubectl uses, reads an unquoted value that is not a string. */
export function readsAs(n: YNode | undefined): "number" | "boolean" | undefined {
  if (n?.kind !== "scalar" || !n.plain || n.value === null) return undefined;
  return BOOLEAN_RE.test(n.value) ? "boolean" : NUMBER_RE.test(n.value) ? "number" : undefined;
}

function stringMap(o: Obj, map: YNode | undefined, path: string, add: Add) {
  for (const e of entries(map)) stringValue(o, e.value, e.line, `${path}.${e.key}`, `${e.key}: "${str(e.value)}"`, add);
}

function stringValue(o: Obj, value: YNode, line: number, path: string, fix: string, add: Add, container?: string) {
  const type = readsAs(value);
  if (!type) return;
  const text = (value as YScalar).value!;
  add({
    id: "string-type",
    severity: "high",
    line,
    resource: `${o.kind}/${o.name}`,
    container,
    title: `${path} needs quotes around ${text}`,
    detail: `Without quotes YAML reads ${text} as a ${type}${type === "boolean" && !/^(true|false)$/i.test(text) ? " (yes, no, on and off count as true and false)" : ""}, and this field only takes text. The API server answers "cannot unmarshal ${type === "boolean" ? "bool" : "number"} into ... of type string" and refuses the object.`,
    fix,
    change: { value: `"${text}"` },
  });
}

function numberValue(o: Obj, e: YEntry | undefined, path: string, add: Add, container?: string) {
  if (e?.value.kind !== "scalar" || e.value.plain || !/^\d+$/.test(e.value.value ?? "")) return;
  add({
    id: "number-type",
    severity: "high",
    line: e.line,
    resource: `${o.kind}/${o.name}`,
    container,
    title: `${path} must be a number, not text`,
    detail: `The quotes make "${e.value.value}" a string, and this field takes a whole number, so the API server refuses the object. Remove the quotes.`,
    fix: `${e.key}: ${e.value.value}`,
    change: { value: e.value.value! },
  });
}

/* ------------------------------------------------------------------ */
/* Field names                                                         */
/* ------------------------------------------------------------------ */

/** One letter added, missing, changed, or two neighbours swapped. */
function oneSlip(a: string, b: string): boolean {
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  const [x, y] = [a.slice(i), b.slice(i)];
  return x.slice(1) === y.slice(1) || x === y.slice(1) || x.slice(1) === y || (x[0] === y[1] && x[1] === y[0] && x.slice(2) === y.slice(2));
}

interface Place {
  fields: Set<string>;
  where: string;
  fix?: (key: string) => string;
}

function fieldNames(o: Obj, node: YNode | undefined, path: string, known: Set<string>, elsewhere: Place[], add: Add, container?: string) {
  for (const e of entries(node)) {
    if (known.has(e.key) || e.key === "<<" || templated(e.key)) continue;
    const meant = [...known].find((k) => k.toLowerCase() === e.key.toLowerCase()) ?? (e.key.length > 4 ? [...known].find((k) => oneSlip(k, e.key)) : undefined);
    const place = meant ? undefined : elsewhere.find((p) => p.fields.has(e.key));
    if (!meant && !place) continue;
    add({
      id: "unknown-field",
      severity: "high",
      line: e.line,
      resource: `${o.kind}/${o.name}`,
      container,
      title: meant ? `${e.key} should be ${meant}` : `${e.key} is in the wrong place`,
      detail: `${meant ? `There is no field ${path}.${e.key}. Field names are case-sensitive.` : `${path} has no field ${e.key}: it belongs ${place!.where}. This is usually an indentation slip.`} kubectl 1.25 and later stops with unknown field "${path}.${e.key}". Tools that apply without strict validation drop the setting, so it silently does nothing.`,
      fix: meant ? `${meant}:` : place!.fix?.(e.key),
      ...(meant ? { change: { key: meant } } : {}),
    });
  }
}

function duplicateKeys(o: Obj, node: YNode, path: string, add: Add) {
  if (node.kind === "seq") node.items.forEach((item) => duplicateKeys(o, item, path, add));
  if (node.kind !== "map") return;
  const seen = new Map<string, number>();
  for (const e of node.entries) {
    const first = seen.get(e.key);
    if (first !== undefined && e.key !== "<<" && !templated(e.key))
      add({
        id: "duplicate-key",
        severity: "high",
        line: e.line,
        resource: `${o.kind}/${o.name}`,
        title: `${e.key} is written twice in the same block`,
        detail: `It is already set ${first === e.line ? "on the same line" : `on line ${first}`}. YAML keeps only one of them, normally the last, so everything in the other is lost. kubectl 1.25 and later refuses the file with key "${e.key}" already set in map. Join the two into one ${e.key}.`,
      });
    else seen.set(e.key, e.line);
    duplicateKeys(o, e.value, path ? `${path}.${e.key}` : e.key, add);
  }
}

/* ------------------------------------------------------------------ */
/* Quantities                                                          */
/* ------------------------------------------------------------------ */

const UNITS: Record<string, number> = { n: 1e-9, u: 1e-6, m: 1e-3, "": 1, k: 1e3, M: 1e6, G: 1e9, T: 1e12, P: 1e15, E: 1e18, Ki: 2 ** 10, Mi: 2 ** 20, Gi: 2 ** 30, Ti: 2 ** 40, Pi: 2 ** 50, Ei: 2 ** 60 };

/** "500m" → 0.5, "512Mi" → 536870912; null when Kubernetes would not accept it. */
export function quantity(text: string): number | null {
  const m = text.match(/^([-+]?(?:\d+(?:\.\d*)?|\.\d+))(?:([eE][-+]?\d+)|([numkMGTPE]|[KMGTPE]i)?)$/);
  return m ? Number(m[1] + (m[2] ?? "")) * UNITS[m[3] ?? ""] : null;
}

/** What someone who wrote 512MB, 512mb or 1gb meant. */
function meantQuantity(text: string, resource: string): string | undefined {
  const m = text.match(/^(\d+(?:\.\d+)?)\s*([kmgt])(?:i?b)?$/i);
  return m && resource !== "cpu" ? `${m[1]}${m[2].toUpperCase()}i` : undefined;
}

function resourcesOf(o: Obj, c: YNode, container: string, add: Add) {
  const where = { resource: `${o.kind}/${o.name}`, container };
  const res = get(c, "resources");
  const [requests, limits] = [get(res, "requests"), get(res, "limits")];
  for (const [side, map] of [["requests", requests], ["limits", limits]] as const)
    for (const e of entries(map)) {
      const text = str(e.value);
      if (text === undefined || templated(text)) continue;
      const amount = quantity(text);
      const memory = e.key === "memory" || e.key === "ephemeral-storage";
      if (amount === null) {
        const meant = meantQuantity(text, e.key);
        add({ id: "bad-quantity", severity: "high", line: e.line, ...where, title: `${text} is not an amount Kubernetes reads`, detail: `resources.${side}.${e.key} takes a number with a unit such as ${memory ? "Mi or Gi (512Mi)" : "m (250m is a quarter of a CPU)"}. Units like MB or gb are refused, and so is a space before the unit.`, fix: `${e.key}: ${meant ?? (memory ? "512Mi" : "250m")}`, ...(meant ? { change: { value: meant } } : {}) });
      } else if (memory && amount < 1024 * 1024 && amount > 0) {
        const meant = meantQuantity(text, e.key) ?? (/^\d+$/.test(text) ? `${text}Mi` : undefined);
        add({
          id: "bad-quantity",
          severity: "high",
          line: e.line,
          ...where,
          title: `${e.key}: ${text} is ${text.endsWith("m") ? "less than a byte, not megabytes" : `only ${amount.toLocaleString("en")} bytes`}`,
          detail: `${text.endsWith("m") ? "The suffix m means one thousandth, as it does for CPU." : "A number with no unit counts bytes."} ${side === "limits" ? "With a limit this small the container cannot start." : "The scheduler then plans as if the container needs no memory."}`,
          fix: `${e.key}: ${meant ?? "512Mi"}`,
          ...(meant ? { change: { value: meant } } : {}),
        });
      }
    }
  for (const e of entries(limits)) {
    const request = str(get(requests, e.key));
    const limit = str(e.value);
    if (!request || !limit || templated(request) || templated(limit)) continue;
    const [r, l] = [quantity(request), quantity(limit)];
    const flagged = e.key !== "cpu" && l !== null && l < 1024 * 1024; // already reported as a wrong amount
    if (r !== null && l !== null && r > l && !flagged)
      add({
        id: "limit-below-request",
        severity: "high",
        line: e.line,
        ...where,
        title: `${e.key} limit ${limit} is below the request ${request}`,
        detail: `A container cannot be promised more than it may use, so the API server refuses the pod: "must be less than or equal to ${e.key} limit". For a Deployment, the Deployment itself is refused.`,
        fix: `resources:\n  requests:\n    ${e.key}: ${limit}\n  limits:\n    ${e.key}: ${limit}`,
      });
  }
}

/* ------------------------------------------------------------------ */
/* Workloads                                                           */
/* ------------------------------------------------------------------ */

const NAME_RE = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)*$/;
const NAMED_KINDS = new Set<string>([...WORKLOADS, "Service", "ConfigMap", "Secret", "Ingress", "PersistentVolumeClaim", "ServiceAccount", "HorizontalPodAutoscaler", "PodDisruptionBudget", "NetworkPolicy", "Namespace"]);

const cleanName = (name: string) => name.toLowerCase().replace(/[^a-z0-9.-]+/g, "-").replace(/^[^a-z0-9]+|[^a-z0-9]+$/g, "");

function checkNames(o: Obj, add: Add) {
  if (!NAMED_KINDS.has(o.kind)) return;
  for (const key of ["name", "namespace"]) {
    const e = entry(get(o.node, "metadata"), key);
    const name = str(e?.value);
    if (!e || !name || templated(name) || NAME_RE.test(name)) continue;
    add({
      id: "bad-name",
      severity: "high",
      line: e.line,
      resource: `${o.kind}/${o.name}`,
      title: `${name} is not a valid ${key}`,
      detail: `Use only lowercase letters, digits, dashes${key === "name" && o.kind !== "Service" ? " and dots" : ""}, starting and ending with a letter or digit. Capital letters and underscores are refused.`,
      fix: `metadata:\n  ${key}: ${cleanName(name) || "web"}`,
    });
  }
}

const inContainer = (fields: Set<string>, where: string): Place => ({ fields, where, fix: (key) => (fields === CONTAINER ? `containers:\n  - name: app\n    ${key}: ...` : `${key}: ...`) });

/** `npm start` → ["npm", "start"]. Text that needs a shell gets one, which only a command can have. */
function asList(key: string, text: string): string | undefined {
  if (/^[\w@%+=:,./ -]+$/.test(text)) return `[${text.trim().split(/\s+/).map((w) => JSON.stringify(w)).join(", ")}]`;
  return key === "command" && !text.includes("\n") ? `["sh", "-c", ${JSON.stringify(text)}]` : undefined;
}

/** The labels that say what a pod is. Others, such as a version, change between releases, and a selector cannot. */
export function selectorLabels(labels: YNode | undefined): YEntry[] {
  const all = entries(labels);
  const stable = all.filter((l) => /^(?:app|name|component|role|tier|k8s-app|app\.kubernetes\.io\/(?:name|instance|component))$/.test(l.key));
  return stable.length > 0 ? stable : all;
}

/** A whole workload, and not a Kustomize patch that holds only the fields it changes. */
const hasImage = (o: Obj) => items(get(podSpecOf(o.kind, o.node), "containers")).some((c) => str(get(c, "image")) !== undefined);

function checkPod(o: Obj, add: Add) {
  const spec = podSpecOf(o.kind, o.node);
  if (spec?.kind !== "map") return;
  const resource = `${o.kind}/${o.name}`;
  const path = o.kind === "Pod" ? "spec" : o.kind === "CronJob" ? "spec.jobTemplate.spec.template.spec" : "spec.template.spec";

  fieldNames(o, spec, path, POD_SPEC, [inContainer(CONTAINER, "inside the container")], add);
  fieldNames(o, get(spec, "securityContext"), `${path}.securityContext`, POD_SECURITY, [inContainer(SECURITY, "in the container's own securityContext, not the pod's")], add);
  stringMap(o, get(spec, "nodeSelector"), "nodeSelector", add);

  const volumes = items(get(spec, "volumes")).map((v) => str(get(v, "name")));
  if (o.kind === "StatefulSet") volumes.push(...items(get(o.node, "spec", "volumeClaimTemplates")).map((v) => str(get(v, "metadata", "name"))));
  const names = new Set<string>();

  for (const [list, init] of [["initContainers", true], ["containers", false]] as const)
    for (const c of items(get(spec, list))) {
      const name = str(get(c, "name")) ?? "(unnamed)";
      const container = init ? `${name} (init)` : name;
      const where = { resource, container };
      const own = `${path}.${list}[]`;

      if (!templated(name) && name !== "(unnamed)") {
        const line = entry(c, "name")!.line;
        if (!/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(name))
          add({ id: "bad-name", severity: "high", line, ...where, title: `${name} is not a valid container name`, detail: "Container names take lowercase letters, digits and dashes only, up to 63 characters.", fix: `name: ${cleanName(name).replace(/\./g, "-") || "app"}` });
        else if (names.has(name))
          add({ id: "bad-name", severity: "high", line, ...where, title: `Two containers are called ${name}`, detail: "Every container in a pod, init containers included, needs its own name. The API server refuses a duplicate.", fix: `name: ${name}-2` });
        names.add(name);
      }

      fieldNames(o, c, own, CONTAINER, [
        { fields: POD_SPEC, where: "in the pod's spec, next to containers" },
        { fields: SECURITY, where: "under the container's securityContext", fix: (key) => `securityContext:\n  ${key}: ...` },
      ], add, container);
      fieldNames(o, get(c, "securityContext"), `${own}.securityContext`, SECURITY, [{ fields: POD_SECURITY, where: "in the pod's securityContext, next to containers", fix: (key) => `spec:\n  securityContext:\n    ${key}: ...` }], add, container);
      fieldNames(o, get(c, "resources"), `${own}.resources`, words("claims limits requests"), [{ fields: words("cpu memory"), where: "under requests or limits", fix: (key) => `resources:\n  requests:\n    ${key}: ...` }], add, container);

      for (const key of ["command", "args"]) {
        const e = entry(c, key);
        if (e?.value.kind === "scalar" && str(e.value) !== undefined && !templated(str(e.value)))
          add({
            id: "list-type",
            severity: "high",
            line: e.line,
            ...where,
            title: `${key} must be a list`,
            detail: `Kubernetes does not split a string into words the way a shell does. The API server refuses it with "cannot unmarshal string into ... of type []string".`,
            fix: `${key}: ${asList(key, str(e.value)!) ?? '["first", "second"]'}`,
            ...(asList(key, str(e.value)!) ? { change: { value: asList(key, str(e.value)!)! } } : {}),
          });
        for (const item of items(e?.value)) stringValue(o, item, item.line, key, `- "${str(item)}"`, add, container);
      }
      for (const env of items(get(c, "env"))) {
        const value = entry(env, "value");
        if (value) stringValue(o, value.value, value.line, str(get(env, "name")) ?? "value", `value: "${str(value.value)}"`, add, container);
      }

      resourcesOf(o, c, container, add);

      const ports = items(get(c, "ports"));
      for (const p of ports) numberValue(o, entry(p, "containerPort"), "containerPort", add, container);
      const portNames = ports.map((p) => str(get(p, "name")));
      for (const key of ["livenessProbe", "readinessProbe", "startupProbe"]) {
        const probe = get(c, key);
        fieldNames(o, probe, `${own}.${key}`, PROBE, [{ fields: words("path port scheme httpHeaders"), where: "under httpGet", fix: () => `${key}:\n  httpGet:\n    path: /healthz\n    port: 8080` }], add, container);
        for (const field of ["initialDelaySeconds", "periodSeconds", "timeoutSeconds", "failureThreshold", "successThreshold"]) numberValue(o, entry(probe, field), `${key}.${field}`, add, container);
        const port = entry(get(probe, "httpGet") ?? get(probe, "tcpSocket"), "port");
        const target = str(port?.value);
        if (port && target && !templated(target) && !/^\d+$/.test(target) && !portNames.some((n) => n === target || templated(n)))
          add({
            id: "port-name",
            severity: "high",
            line: port.line,
            ...where,
            title: `${key} uses port ${target}, which this container does not have`,
            detail: `A name here has to match the name of one of the container's own ports. ${portNames.some(Boolean) ? `It has ${portNames.filter(Boolean).join(", ")}.` : "None of its ports has a name."} The probe can never succeed, so ${key === "readinessProbe" ? "the pod never gets traffic" : "the container is restarted over and over"}.`,
            fix: `ports:\n  - name: ${target}\n    containerPort: ${str(get(ports[0], "containerPort")) ?? "8080"}`,
          });
      }

      const paths = new Set<string>();
      for (const m of items(get(c, "volumeMounts"))) {
        const e = entry(m, "name");
        const volume = str(e?.value);
        if (e && volume && !templated(volume) && !volumes.some((v) => v === volume || templated(v)))
          add({
            id: "volume-missing",
            severity: "high",
            line: e.line,
            ...where,
            title: `No volume is called ${volume}`,
            detail: `volumeMounts points at a volume by name, and ${volumes.length > 0 ? `the pod has ${volumes.filter(Boolean).join(", ")}` : "the pod has no volumes"}. The API server refuses it with "volumeMounts[].name: Not found".`,
            fix: `volumes:\n  - name: ${volume}\n    configMap:\n      name: ${volume}`,
          });
        const at = entry(m, "mountPath");
        const mountPath = str(at?.value);
        if (at && mountPath && paths.has(mountPath))
          add({ id: "volume-missing", severity: "high", line: at.line, ...where, title: `Two volumes are mounted at ${mountPath}`, detail: 'Every mountPath in a container has to be different. The API server refuses this with "must be unique". To put single files in one folder, give each its own full path with subPath.', fix: `- name: ${volume ?? "config"}\n  mountPath: ${mountPath.replace(/\/$/, "")}/app.conf\n  subPath: app.conf` });
        if (mountPath) paths.add(mountPath);
      }
    }

  const policy = entry(spec, "restartPolicy");
  const value = str(policy?.value);
  const batch = o.kind === "Job" || o.kind === "CronJob";
  if (batch && hasImage(o) && (value === undefined || value === "Always"))
    add({
      id: "restart-policy",
      severity: "high",
      line: policy?.line ?? spec.line,
      resource,
      title: value ? "restartPolicy: Always is not allowed in a Job" : "A Job needs a restartPolicy",
      detail: `${value ? "" : "The default is Always, which a Job cannot use. "}The API server refuses it with "supported values: OnFailure, Never". OnFailure restarts the container in the same pod; Never starts a new pod, which keeps the logs of each try.`,
      fix: "restartPolicy: OnFailure",
    });
  else if (!batch && o.kind !== "Pod" && value !== undefined && value !== "Always" && !templated(value))
    add({ id: "restart-policy", severity: "high", line: policy!.line, resource, title: `restartPolicy: ${value} is not allowed in a ${o.kind}`, detail: `A ${o.kind} keeps its pods running, so the API server accepts only Always, which is the default. For something that runs once, use a Job.`, fix: "restartPolicy: Always" });
}

function checkWorkloadSpec(o: Obj, add: Add) {
  const spec = get(o.node, "spec");
  const resource = `${o.kind}/${o.name}`;
  const template = o.kind === "CronJob" ? get(spec, "jobTemplate", "spec", "template") : get(spec, "template");
  if (o.kind !== "Pod") {
    if (SPECS[o.kind])
      fieldNames(o, spec, "spec", SPECS[o.kind], [
        ...(o.kind === "CronJob" ? [{ fields: JOB, where: "under jobTemplate.spec" }] : []),
        { fields: POD_SPEC, where: o.kind === "CronJob" ? "under jobTemplate.spec.template.spec" : "under template.spec" },
      ], add);
    fieldNames(o, template, "spec.template", words("metadata spec"), [
      { fields: words("labels annotations"), where: "under template.metadata", fix: (key) => `template:\n  metadata:\n    ${key}:\n      ...` },
      { fields: POD_SPEC, where: "under template.spec" },
    ], add);
  }
  stringMap(o, get(template, "metadata", "labels"), "labels", add);
  stringMap(o, get(template, "metadata", "annotations"), "annotations", add);
  stringMap(o, get(spec, "selector", "matchLabels"), "matchLabels", add);
  numberValue(o, entry(spec, "replicas"), "replicas", add);

  if (["Deployment", "StatefulSet", "DaemonSet", "ReplicaSet"].includes(o.kind) && str(get(o.node, "apiVersion")) === "apps/v1" && spec?.kind === "map" && !entry(spec, "selector") && hasImage(o)) {
    const labels = selectorLabels(get(template, "metadata", "labels"));
    add({
      id: "no-selector",
      severity: "high",
      line: spec.line,
      resource,
      title: "No selector",
      detail: `apps/v1 needs spec.selector, which tells the ${o.kind} which pods are its own. The API server refuses it with "spec.selector: Required value".`,
      fix: `spec:\n  selector:\n    matchLabels:\n${labels.length > 0 ? labels.map((l) => `      ${l.key}: ${str(l.value) ?? ""}`).join("\n") : "      app: web"}`,
    });
  }

  const schedule = o.kind === "CronJob" ? entry(spec, "schedule") : undefined;
  const cron = str(schedule?.value)?.trim();
  if (schedule && cron && !templated(cron)) {
    const fields = cron.split(/\s+/).length;
    const zone = /^(?:CRON_)?TZ=\S+\s/.exec(cron);
    if (zone || (!cron.startsWith("@") && fields !== 5))
      add({
        id: "schedule",
        severity: "high",
        line: schedule.line,
        resource,
        title: zone ? "The time zone does not go in the schedule" : `The schedule has ${fields} ${fields === 1 ? "field" : "fields"} instead of 5`,
        detail: zone ? "Kubernetes refuses TZ= inside schedule. Put the zone in spec.timeZone." : "Kubernetes reads five fields: minute, hour, day of month, month and day of week. It has no field for seconds or years.",
        fix: zone ? `schedule: "${cron.replace(/^\S+\s+/, "")}"\ntimeZone: ${zone[0].trim().replace(/^\w+=/, "")}` : fields === 6 ? `schedule: "${cron.split(/\s+/).slice(1).join(" ")}"` : 'schedule: "0 3 * * *"',
      });
  }
}

/* ------------------------------------------------------------------ */
/* Ingress, autoscaler, disruption budget                              */
/* ------------------------------------------------------------------ */

function checkIngress(o: Obj, add: Add) {
  if (str(get(o.node, "apiVersion")) !== "networking.k8s.io/v1") return; // the older version is reported on its own
  const resource = `Ingress/${o.name}`;
  for (const rule of items(get(o.node, "spec", "rules"))) {
    const host = entry(rule, "host");
    const name = str(host?.value);
    if (host && name && !templated(name) && !/^(?:\*\.)?[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$/.test(name))
      add({ id: "ingress-host", severity: "high", line: host.line, resource, title: `${name} is not a host name`, detail: "host takes the name alone, in lowercase: no https://, no port and no path. The API server refuses anything else.", fix: `host: ${name.toLowerCase().replace(/^[a-z]+:\/\//, "").replace(/[:/].*$/, "")}` });
    for (const path of items(get(rule, "http", "paths"))) {
      if (path.kind !== "map") continue;
      const type = entry(path, "pathType");
      if (!type)
        add({ id: "ingress-path", severity: "high", line: path.line, resource, title: `The path ${str(get(path, "path")) ?? "/"} has no pathType`, detail: 'networking.k8s.io/v1 requires it on every path, and refuses the Ingress with "pathType: Required value". Prefix matches everything below the path, Exact only the path itself.', fix: "pathType: Prefix" });
      const service = get(path, "backend", "service");
      const port = entry(service, "port");
      if (port?.value.kind === "scalar") {
        const value = str(port.value) ?? "80";
        add({ id: "ingress-path", severity: "high", line: port.line, resource, title: "The Service port needs number: or name:", detail: "In networking.k8s.io/v1 the port is a small block, not a plain value, so the API server cannot read this one.", fix: `port:\n  ${/^\d+$/.test(value) ? "number" : "name"}: ${value}` });
      }
      const old = entry(get(path, "backend"), "serviceName");
      if (old) add({ id: "ingress-path", severity: "high", line: old.line, resource, title: "serviceName is from the old Ingress version", detail: "networking.k8s.io/v1 has service.name and service.port instead of serviceName and servicePort.", fix: `backend:\n  service:\n    name: ${str(old.value) ?? "web"}\n    port:\n      number: ${str(get(path, "backend", "servicePort")) ?? "80"}` });
    }
  }
}

const namespaceOf = (o: Obj) => str(get(o.node, "metadata", "namespace")) ?? "";

function checkAutoscaler(o: Obj, objects: Obj[], add: Add) {
  const resource = `${o.kind}/${o.name}`;
  const spec = get(o.node, "spec");
  const [min, max] = [entry(spec, "minReplicas"), entry(spec, "maxReplicas")];
  if (max && Number(str(min?.value) ?? 1) > Number(str(max.value)))
    add({ id: "hpa-range", severity: "high", line: max.line, resource, title: `maxReplicas ${str(max.value)} is below minReplicas ${str(min?.value)}`, detail: 'The API server refuses it: "maxReplicas must be greater than or equal to minReplicas".', fix: `minReplicas: ${str(max.value)}\nmaxReplicas: ${str(min?.value)}` });

  const ref = get(spec, "scaleTargetRef");
  const [kind, name] = [str(get(ref, "kind")), str(get(ref, "name"))];
  if (!kind || !name || templated(name)) return;
  const near = objects.filter((x) => x.kind === kind && namespaceOf(x) === namespaceOf(o));
  const target = near.find((x) => x.name === name);
  if (!target) {
    const close = near.find((x) => oneSlip(x.name, name) || x.name.includes(name) || name.includes(x.name));
    if (close) add({ id: "hpa-target", severity: "medium", line: entry(ref, "name")!.line, resource, title: `It scales ${kind}/${name}, and this text has ${kind}/${close.name}`, detail: "An autoscaler that points at a name that does not exist is accepted and then does nothing.", fix: `scaleTargetRef:\n  apiVersion: apps/v1\n  kind: ${kind}\n  name: ${close.name}` });
    return;
  }
  const replicas = entry(get(target.node, "spec"), "replicas");
  if (replicas)
    add({ id: "hpa-replicas", severity: "medium", line: replicas.line, resource: `${target.kind}/${target.name}`, title: `replicas is set, and ${o.name} scales this ${target.kind}`, detail: "Every kubectl apply or Argo CD sync puts the number back to this one, so a release during a busy hour drops the pods the autoscaler added. Leave replicas out and let minReplicas set the floor.", fix: "# remove replicas: and keep minReplicas on the autoscaler" });
  for (const metric of items(get(spec, "metrics"))) {
    const what = str(get(metric, "resource", "name"));
    if (str(get(metric, "type")) !== "Resource" || str(get(metric, "resource", "target", "type")) !== "Utilization" || !what) continue;
    const missing = items(get(podSpecOf(target.kind, target.node), "containers")).filter((c) => !str(get(c, "resources", "requests", what)) && !str(get(c, "resources", "limits", what)));
    if (missing.length > 0)
      add({
        id: "hpa-no-request",
        severity: "high",
        line: metric.line,
        resource,
        title: `It cannot measure ${what}: ${missing.map((c) => str(get(c, "name")) ?? "a container").join(", ")} has no ${what} request`,
        detail: `Utilization is a percentage of the request. If one container in the pod has none, kubectl get hpa shows <unknown> and the ${target.kind} never scales on ${what}. Sidecars count too.`,
        fix: `resources:\n  requests:\n    ${what}: ${what === "cpu" ? "100m" : "256Mi"}`,
      });
  }
}

function checkBudget(o: Obj, objects: Obj[], add: Add) {
  const spec = get(o.node, "spec");
  const [min, max] = [entry(spec, "minAvailable"), entry(spec, "maxUnavailable")];
  const labels = entries(get(spec, "selector", "matchLabels"));
  const target = objects.find(
    (x) => ["Deployment", "StatefulSet"].includes(x.kind) && namespaceOf(x) === namespaceOf(o) && labels.length > 0 && labels.every((l) => str(get(x.node, "spec", "template", "metadata", "labels", l.key)) === str(l.value)),
  );
  const replicaText = target ? (str(get(target.node, "spec", "replicas")) ?? "1") : undefined;
  const scaled = target && objects.some((x) => x.kind === "HorizontalPodAutoscaler" && str(get(x.node, "spec", "scaleTargetRef", "name")) === target.name);
  const minText = str(min?.value);
  const blocks = str(max?.value) === "0" || str(max?.value) === "0%" || minText === "100%" || (!scaled && replicaText !== undefined && /^\d+$/.test(replicaText) && /^\d+$/.test(minText ?? "") && Number(minText) >= Number(replicaText));
  const e = min ?? max;
  if (blocks && e)
    add({
      id: "pdb-blocks",
      severity: "medium",
      line: e.line,
      resource: `${o.kind}/${o.name}`,
      title: "This budget never lets a pod be moved",
      detail: `${minText && replicaText && minText !== "100%" ? `${target!.kind}/${target!.name} runs ${replicaText} ${replicaText === "1" ? "pod" : "pods"} and ${minText} must stay up` : "Every pod must stay up"}, so kubectl drain waits forever and node upgrades get stuck. Allow at least one pod to be away.`,
      fix: "maxUnavailable: 1",
    });
}

/* ------------------------------------------------------------------ */

export function checkRejects(objects: Obj[], add: Add) {
  for (const o of objects) {
    duplicateKeys(o, o.node, "", add);
    checkNames(o, add);
    stringMap(o, get(o.node, "metadata", "labels"), "labels", add);
    stringMap(o, get(o.node, "metadata", "annotations"), "annotations", add);
    if (o.kind === "ConfigMap") stringMap(o, get(o.node, "data"), "data", add);
    else if (o.kind === "Secret") stringMap(o, get(o.node, "stringData"), "stringData", add);
    else if (o.kind === "Service") {
      stringMap(o, get(o.node, "spec", "selector"), "selector", add);
      for (const p of items(get(o.node, "spec", "ports"))) for (const key of ["port", "nodePort"]) numberValue(o, entry(p, key), key, add);
    } else if (o.kind === "Ingress") checkIngress(o, add);
    else if (o.kind === "HorizontalPodAutoscaler") checkAutoscaler(o, objects, add);
    else if (o.kind === "PodDisruptionBudget") checkBudget(o, objects, add);
    else if (isWorkload(o.kind)) {
      checkWorkloadSpec(o, add);
      checkPod(o, add);
    }
  }
}

