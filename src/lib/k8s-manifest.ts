/**
 * A small static checker for Kubernetes manifests. It reads the YAML text with the
 * reader in yaml-reader.ts and flags common problems in workloads and their pod specs. Mistakes that
 * make the API server refuse the file are in k8s-rejects.ts. It does not
 * render Helm templates, apply Kustomize overlays, or know about LimitRanges and admission
 * policies in the cluster.
 */

import { checkRejects, podSpecOf, REJECT_IDS, WORKLOADS } from "./k8s-rejects";
import { entry, get, items, parseYamlDocuments, str, type YNode } from "./yaml-reader";

export { entry, get, items, parseYamlDocuments, podSpecOf, str, WORKLOADS };
export type { YEntry, YMap, YNode, YScalar, YSeq } from "./yaml-reader";

export type Severity = "high" | "medium" | "low";

export interface Finding {
  id: string;
  severity: Severity;
  line?: number;
  /** `Deployment/web` */
  resource: string;
  container?: string;
  title: string;
  detail: string;
  /** A short YAML snippet showing the fix. */
  fix?: string;
  /** When changing only this line corrects it: the value to write there, or the name the key should have. */
  change?: { value: string } | { key: string };
}

export interface ObjectRef {
  kind: string;
  name: string;
  line: number;
}

export interface CheckResult {
  documents: number;
  workloads: ObjectRef[];
  skipped: ObjectRef[];
  containers: number;
  findings: Finding[];
  passed: string[];
  warnings: string[];
}

/* ------------------------------------------------------------------ */
/* Checks                                                              */
/* ------------------------------------------------------------------ */

function isTrue(n: YNode | undefined) {
  const s = str(n);
  return s !== undefined && /^(true|yes|on)$/i.test(s);
}

function isFalse(n: YNode | undefined) {
  const s = str(n);
  return s !== undefined && /^(false|no|off)$/i.test(s);
}

function lineOf(n: YNode | undefined, fallback: number): number {
  return n?.line ?? fallback;
}

const BATCH = new Set(["Job", "CronJob"]);

/** Words that make a variable a secret wherever they appear: DB_PASSWORD, SECRET_KEY_BASE. */
const SECRET_WORDS = new Set(["PASSWORD", "PASSWD", "PWD", "PASSPHRASE", "SECRET", "TOKEN", "APIKEY", "ACCESSKEY", "CREDENTIAL", "CREDENTIALS"]);
/** Words that are secrets only as the last word: STRIPE_KEY, DB_PASS (but not KEY_ID or PASS_THROUGH). */
const SECRET_LAST_WORDS = new Set(["KEY", "PASS"]);
/** A last word that makes the variable a setting about a secret, not the secret: TOKEN_TTL, TLS_KEY_PATH. */
const NOT_SECRET_LAST_WORDS = new Set([
  "TTL", "URL", "URI", "PATH", "FILE", "DIR", "ENDPOINT", "HOST", "HOSTNAME", "PORT", "NAME", "ID", "USER", "USERNAME",
  "TYPE", "EXPIRY", "EXPIRES", "EXPIRATION", "LIFETIME", "TIMEOUT", "AGE", "LENGTH", "SIZE", "HEADER", "ENABLED",
  "DISABLED", "REF", "ARN", "REGION", "ALGORITHM", "FORMAT", "MODE", "VERSION", "COUNT", "LIMIT", "PREFIX", "ISSUER",
  "AUDIENCE", "SCOPE", "SCOPES", "SECONDS", "MINUTES", "HOURS", "DAYS",
]);

/** Whether an env var name holds a secret itself, rather than a setting about one. */
export function isSecretName(name: string): boolean {
  const words = name.toUpperCase().split(/[^A-Z0-9]+/).filter(Boolean);
  const last = words[words.length - 1];
  if (!last || NOT_SECRET_LAST_WORDS.has(last)) return false;
  if (words.some((w) => SECRET_WORDS.has(w))) return true;
  return SECRET_LAST_WORDS.has(last) && words[words.length - 2] !== "PUBLIC";
}

/** Values that are not a real secret: a placeholder to fill in, or a reference something else resolves. */
const PLACEHOLDER_RE = /^(?:\$\(.*\)|\$\{.*\}|<[^<>]*>|\{\{.*\}\}|x+|\*+|\.\.\.|todo|tbd|replace[-_ ]?me|your[-_ ].*|placeholder)$/i;

const SELECTOR_KINDS = new Set(["Deployment", "StatefulSet", "DaemonSet", "ReplicaSet"]);

export interface ApiChange {
  /** The Kubernetes minor version that stopped serving it; undefined while it is deprecated but still served. */
  removedIn?: string;
  deprecatedIn?: string;
  /** apiVersion to move to; undefined when there is no direct replacement. */
  replacement?: string;
  /** A different kind to move to, when the kind itself is replaced. */
  replacementKind?: string;
  /** Field changes needed in the new version, in one short sentence. */
  changes?: string;
}

const APPS_V1 =
  "apps/v1 requires spec.selector (immutable after creation): set spec.selector.matchLabels to the pod template's labels.";
const FLOWCONTROL_V1 = "In v1, spec.limited.assuredConcurrencyShares is renamed nominalConcurrencyShares.";
const HPA_V2 =
  "In autoscaling/v2, targetAverageUtilization becomes target.type: Utilization with target.averageUtilization.";

/**
 * apiVersion/kind pairs that Kubernetes no longer serves, or has deprecated, from the Deprecated API Migration Guide:
 * https://kubernetes.io/docs/reference/using-api/deprecation-guide/ (checked 2026-12-09, last removal listed: v1.32).
 * Keyed by "apiVersion kind".
 */
export const API_CHANGES: Record<string, ApiChange> = {
  // v1.16
  "extensions/v1beta1 NetworkPolicy": { removedIn: "1.16", replacement: "networking.k8s.io/v1" },
  "extensions/v1beta1 DaemonSet": { removedIn: "1.16", replacement: "apps/v1", changes: `${APPS_V1} updateStrategy now defaults to RollingUpdate.` },
  "apps/v1beta2 DaemonSet": { removedIn: "1.16", replacement: "apps/v1", changes: APPS_V1 },
  "extensions/v1beta1 Deployment": { removedIn: "1.16", replacement: "apps/v1", changes: `${APPS_V1} spec.rollbackTo is removed.` },
  "apps/v1beta1 Deployment": { removedIn: "1.16", replacement: "apps/v1", changes: `${APPS_V1} spec.rollbackTo is removed.` },
  "apps/v1beta2 Deployment": { removedIn: "1.16", replacement: "apps/v1", changes: APPS_V1 },
  "apps/v1beta1 StatefulSet": { removedIn: "1.16", replacement: "apps/v1", changes: `${APPS_V1} updateStrategy now defaults to RollingUpdate.` },
  "apps/v1beta2 StatefulSet": { removedIn: "1.16", replacement: "apps/v1", changes: APPS_V1 },
  "extensions/v1beta1 ReplicaSet": { removedIn: "1.16", replacement: "apps/v1", changes: APPS_V1 },
  "apps/v1beta1 ReplicaSet": { removedIn: "1.16", replacement: "apps/v1", changes: APPS_V1 },
  "apps/v1beta2 ReplicaSet": { removedIn: "1.16", replacement: "apps/v1", changes: APPS_V1 },
  "extensions/v1beta1 PodSecurityPolicy": { removedIn: "1.16" },
  // v1.22
  "admissionregistration.k8s.io/v1beta1 MutatingWebhookConfiguration": {
    removedIn: "1.22",
    replacement: "admissionregistration.k8s.io/v1",
    changes: "In v1, webhooks[*].sideEffects and admissionReviewVersions are required, and failurePolicy now defaults to Fail.",
  },
  "admissionregistration.k8s.io/v1beta1 ValidatingWebhookConfiguration": {
    removedIn: "1.22",
    replacement: "admissionregistration.k8s.io/v1",
    changes: "In v1, webhooks[*].sideEffects and admissionReviewVersions are required, and failurePolicy now defaults to Fail.",
  },
  "apiextensions.k8s.io/v1beta1 CustomResourceDefinition": {
    removedIn: "1.22",
    replacement: "apiextensions.k8s.io/v1",
    changes: "In v1, spec.scope is required, spec.version and spec.validation are gone, and each entry in spec.versions needs a structural schema.openAPIV3Schema.",
  },
  "apiregistration.k8s.io/v1beta1 APIService": { removedIn: "1.22", replacement: "apiregistration.k8s.io/v1" },
  "authentication.k8s.io/v1beta1 TokenReview": { removedIn: "1.22", replacement: "authentication.k8s.io/v1" },
  ...Object.fromEntries(
    ["LocalSubjectAccessReview", "SelfSubjectAccessReview", "SubjectAccessReview", "SelfSubjectRulesReview"].map((k) => [
      `authorization.k8s.io/v1beta1 ${k}`,
      { removedIn: "1.22", replacement: "authorization.k8s.io/v1", changes: "In v1, spec.group is renamed spec.groups." },
    ]),
  ),
  "certificates.k8s.io/v1beta1 CertificateSigningRequest": {
    removedIn: "1.22",
    replacement: "certificates.k8s.io/v1",
    changes: "In v1, spec.signerName and spec.usages are required.",
  },
  "coordination.k8s.io/v1beta1 Lease": { removedIn: "1.22", replacement: "coordination.k8s.io/v1" },
  ...Object.fromEntries(
    ["extensions/v1beta1", "networking.k8s.io/v1beta1"].map((v) => [
      `${v} Ingress`,
      {
        removedIn: "1.22",
        replacement: "networking.k8s.io/v1",
        changes:
          "In v1, spec.backend is spec.defaultBackend, serviceName and servicePort become service.name and service.port.number (or .name), and every path needs a pathType.",
      },
    ]),
  ),
  "networking.k8s.io/v1beta1 IngressClass": { removedIn: "1.22", replacement: "networking.k8s.io/v1" },
  ...Object.fromEntries(
    ["ClusterRole", "ClusterRoleBinding", "Role", "RoleBinding"].map((k) => [
      `rbac.authorization.k8s.io/v1beta1 ${k}`,
      { removedIn: "1.22", replacement: "rbac.authorization.k8s.io/v1" },
    ]),
  ),
  "scheduling.k8s.io/v1beta1 PriorityClass": { removedIn: "1.22", replacement: "scheduling.k8s.io/v1" },
  ...Object.fromEntries(
    ["CSIDriver", "CSINode", "StorageClass", "VolumeAttachment"].map((k) => [
      `storage.k8s.io/v1beta1 ${k}`,
      { removedIn: "1.22", replacement: "storage.k8s.io/v1" },
    ]),
  ),
  // v1.25
  "batch/v1beta1 CronJob": { removedIn: "1.25", replacement: "batch/v1" },
  "discovery.k8s.io/v1beta1 EndpointSlice": {
    removedIn: "1.25",
    replacement: "discovery.k8s.io/v1",
    changes: "In v1, use each endpoint's nodeName and zone fields instead of topology.",
  },
  "events.k8s.io/v1beta1 Event": {
    removedIn: "1.25",
    replacement: "events.k8s.io/v1",
    changes: "In v1, involvedObject is renamed regarding, type is limited to Normal or Warning, and action, reason, reportingController and reportingInstance are required.",
  },
  "autoscaling/v2beta1 HorizontalPodAutoscaler": { removedIn: "1.25", replacement: "autoscaling/v2", changes: HPA_V2 },
  "policy/v1beta1 PodDisruptionBudget": {
    removedIn: "1.25",
    replacement: "policy/v1",
    changes: "In policy/v1 an empty spec.selector ({}) selects every pod in the namespace instead of none.",
  },
  "policy/v1beta1 PodSecurityPolicy": { removedIn: "1.25" },
  "node.k8s.io/v1beta1 RuntimeClass": { removedIn: "1.25", replacement: "node.k8s.io/v1" },
  // v1.26
  "flowcontrol.apiserver.k8s.io/v1beta1 FlowSchema": { removedIn: "1.26", replacement: "flowcontrol.apiserver.k8s.io/v1" },
  "flowcontrol.apiserver.k8s.io/v1beta1 PriorityLevelConfiguration": {
    removedIn: "1.26",
    replacement: "flowcontrol.apiserver.k8s.io/v1",
    changes: FLOWCONTROL_V1,
  },
  "autoscaling/v2beta2 HorizontalPodAutoscaler": { removedIn: "1.26", replacement: "autoscaling/v2", changes: HPA_V2 },
  // v1.27
  "storage.k8s.io/v1beta1 CSIStorageCapacity": { removedIn: "1.27", replacement: "storage.k8s.io/v1" },
  // v1.29
  "flowcontrol.apiserver.k8s.io/v1beta2 FlowSchema": { removedIn: "1.29", replacement: "flowcontrol.apiserver.k8s.io/v1" },
  "flowcontrol.apiserver.k8s.io/v1beta2 PriorityLevelConfiguration": {
    removedIn: "1.29",
    replacement: "flowcontrol.apiserver.k8s.io/v1",
    changes: FLOWCONTROL_V1,
  },
  // v1.32
  "flowcontrol.apiserver.k8s.io/v1beta3 FlowSchema": { removedIn: "1.32", replacement: "flowcontrol.apiserver.k8s.io/v1" },
  "flowcontrol.apiserver.k8s.io/v1beta3 PriorityLevelConfiguration": { removedIn: "1.32", replacement: "flowcontrol.apiserver.k8s.io/v1" },
  // Deprecated but still served. https://kubernetes.io/blog/2025/04/24/endpoints-deprecation/
  "v1 Endpoints": {
    deprecatedIn: "1.33",
    replacement: "discovery.k8s.io/v1",
    replacementKind: "EndpointSlice",
    changes: "An EndpointSlice links to its Service with the label kubernetes.io/service-name, and lists addresses under endpoints with ports alongside.",
  },
};

function apiVersionFinding(apiVersion: string, kind: string, line: number, resource: string): Finding | undefined {
  const change = API_CHANGES[`${apiVersion} ${kind}`];
  if (!change) return undefined;
  const target = change.replacement ? `${change.replacement}${change.replacementKind ? ` ${change.replacementKind}` : ""}` : "";
  const fix = change.replacement
    ? `apiVersion: ${change.replacement}\nkind: ${change.replacementKind ?? kind}`
    : undefined;
  if (kind === "PodSecurityPolicy")
    return {
      id: "api-removed",
      severity: "high",
      line,
      resource,
      title: `PodSecurityPolicy (${apiVersion}) was removed in Kubernetes ${change.removedIn}`,
      detail: `The API server no longer serves PodSecurityPolicy at all${change.removedIn === "1.16" ? " (this version went in 1.16, and policy/v1beta1 in 1.25)" : ""}, so the apply fails and nothing enforces it. There is no new version: label namespaces for Pod Security Admission (pod-security.kubernetes.io/enforce), or use a policy engine such as Kyverno or Gatekeeper.`,
      fix: "apiVersion: v1\nkind: Namespace\nmetadata:\n  name: app\n  labels:\n    pod-security.kubernetes.io/enforce: restricted",
    };
  if (change.removedIn)
    return {
      id: "api-removed",
      severity: "high",
      line,
      resource,
      title: `${apiVersion} ${kind} was removed in Kubernetes ${change.removedIn}`,
      detail: `Clusters on ${change.removedIn} or later do not serve this apiVersion, so kubectl apply fails with "no matches for kind". Move to ${target}.${change.changes ? ` ${change.changes}` : ""}`,
      fix,
    };
  return {
    id: "api-deprecated",
    severity: "medium",
    line,
    resource,
    title: `${apiVersion} ${kind} is deprecated since Kubernetes ${change.deprecatedIn}`,
    detail: `It still works, but the API server returns a deprecation warning on every read and write, and new features land only in ${target}.${change.changes ? ` ${change.changes}` : ""}`,
    fix,
  };
}

/**
 * The first selector requirement the pod template labels fail, as text (`app: web`), or undefined
 * when they all match. Templated values and operators it does not know are skipped, not guessed.
 */
function selectorMismatch(selector: YNode, labelsNode: YNode | undefined): string | undefined {
  const labels = new Map<string, string>();
  if (labelsNode?.kind === "map") for (const e of labelsNode.entries) labels.set(e.key, str(e.value) ?? "");
  const templated = (s: string | undefined) => s !== undefined && s.includes("{{");
  if ([...labels.values()].some(templated)) return undefined;

  const matchLabels = get(selector, "matchLabels");
  if (matchLabels?.kind === "map")
    for (const e of matchLabels.entries) {
      const want = str(e.value) ?? "";
      if (templated(want) || templated(e.key)) continue;
      if (labels.get(e.key) !== want) return `${e.key}: ${want}`;
    }

  for (const expr of items(get(selector, "matchExpressions"))) {
    const key = str(get(expr, "key"));
    const op = str(get(expr, "operator"));
    const values = items(get(expr, "values")).map((v) => str(v) ?? "");
    if (!key || templated(key) || values.some(templated)) continue;
    const has = labels.has(key);
    const value = labels.get(key);
    const ok =
      op === "In" ? has && values.includes(value!) :
      op === "NotIn" ? !has || !values.includes(value!) :
      op === "Exists" ? has :
      op === "DoesNotExist" ? !has :
      true;
    if (!ok) return `${key} ${op}${values.length ? ` (${values.join(", ")})` : ""}`;
  }
  return undefined;
}

/** `nginx` → no tag, `nginx:latest` → latest, `registry:5000/app` → no tag, `app@sha256:...` → digest. */
export function imageTag(image: string): { tag: string; digest: boolean } {
  if (image.includes("@sha256:")) return { tag: "", digest: true };
  const lastSlash = image.lastIndexOf("/");
  const name = image.slice(lastSlash + 1);
  const colon = name.lastIndexOf(":");
  return { tag: colon >= 0 ? name.slice(colon + 1) : "", digest: false };
}

function checkWorkload(kind: string, name: string, obj: YNode, add: (f: Finding) => void): { containers: number; longRunning: boolean } {
  const resource = `${kind}/${name}`;
  const spec = podSpecOf(kind, obj);
  const restartPolicy = str(get(spec, "restartPolicy"));
  const longRunning = !BATCH.has(kind) && !(kind === "Pod" && (restartPolicy === "Never" || restartPolicy === "OnFailure"));

  if (kind === "Deployment") {
    const replicas = entry(get(obj, "spec"), "replicas");
    if (replicas && str(replicas.value) === "1")
      add({
        id: "single-replica",
        severity: "low",
        line: replicas.line,
        resource,
        title: "Only one replica",
        detail: "When the node drains or the pod is rescheduled there is nothing left to serve traffic. Run two or more, with a PodDisruptionBudget, if the service must stay up.",
        fix: "spec:\n  replicas: 2",
      });
  }

  if (SELECTOR_KINDS.has(kind)) {
    const selector = entry(get(obj, "spec"), "selector");
    const mismatch = selector ? selectorMismatch(selector.value, get(obj, "spec", "template", "metadata", "labels")) : undefined;
    if (selector && mismatch)
      add({
        id: "selector-mismatch",
        severity: "high",
        line: selector.line,
        resource,
        title: "Selector does not match the pod template labels",
        detail: `The selector requires ${mismatch}, which spec.template.metadata.labels does not have. The API server rejects the object with "selector does not match template labels". Make the template labels include every label the selector asks for.`,
        fix: "spec:\n  selector:\n    matchLabels:\n      app: web\n  template:\n    metadata:\n      labels:\n        app: web",
      });
  }

  for (const field of ["hostNetwork", "hostPID", "hostIPC"] as const) {
    const e = entry(spec, field);
    if (e && isTrue(e.value)) {
      const what = { hostNetwork: "the node's network stack", hostPID: "every process on the node", hostIPC: "the node's shared memory" }[field];
      add({
        id: "host-namespace",
        severity: "high",
        line: e.line,
        resource,
        title: `${field}: true`,
        detail: `The pod shares ${what}, so a compromise of the container reaches the node. Remove it unless this is a node-level agent that needs it.`,
        fix: `spec:\n  ${field}: false`,
      });
    }
  }

  for (const vol of items(get(spec, "volumes"))) {
    const hostPath = entry(vol, "hostPath");
    if (!hostPath) continue;
    const path = str(get(hostPath.value, "path")) ?? "";
    const volName = str(get(vol, "name")) ?? "volume";
    const dangerous = path === "/" || /(docker|containerd|crio)\.sock$/.test(path) || /^\/(etc|root|proc|sys|var\/lib\/kubelet)(\/|$)/.test(path);
    add({
      id: "host-path",
      severity: dangerous ? "high" : "medium",
      line: hostPath.line,
      resource,
      title: `hostPath volume ${volName}${path ? ` (${path})` : ""}`,
      detail: dangerous
        ? "This mounts a sensitive part of the node into the pod. Through a container runtime socket or / the pod can take over the node."
        : "The pod reads or writes the node's own filesystem, which ties it to that node and can expose host files. Use a PersistentVolumeClaim, emptyDir or ConfigMap instead.",
      fix: `volumes:\n  - name: ${volName}\n    emptyDir: {}`,
    });
  }

  const podSec = get(spec, "securityContext");
  const containerLists: { node: YNode; init: boolean }[] = [
    ...items(get(spec, "initContainers")).map((node) => ({ node, init: true })),
    ...items(get(spec, "containers")).map((node) => ({ node, init: false })),
  ];

  for (const { node: c, init } of containerLists) {
    const cname = str(get(c, "name")) ?? "(unnamed)";
    const cLine = c.line;
    const where = { resource, container: init ? `${cname} (init)` : cname };

    // 1. Image tag
    const imageEntry = entry(c, "image");
    const image = str(imageEntry?.value);
    if (image && !image.includes("{{") && !image.includes("$")) {
      const { tag, digest } = imageTag(image);
      if (!digest && (tag === "" || tag === "latest"))
        add({
          id: "image-tag",
          severity: "high",
          line: imageEntry!.line,
          ...where,
          title: tag === "" ? `${image} has no tag` : `${image} uses :latest`,
          detail: `${tag === "" ? "With no tag the runtime pulls :latest, which" : ":latest"} moves, so pods started on different days can run different code and a rollback does not roll anything back. Pin a version tag, or a digest for exact bytes.`,
          fix: `image: ${image.replace(/:latest$/, "")}:<version>\n# or, for exact bytes:\n# image: ${image.replace(/:latest$/, "")}@sha256:<digest>`,
        });
    }

    // 2. Resources (main containers only)
    if (!init) {
      const res = get(c, "resources");
      const req = get(res, "requests");
      const lim = get(res, "limits");
      const has = (n: YNode | undefined, k: string) => str(get(n, k)) !== undefined;
      const resLine = entry(c, "resources")?.line ?? cLine;
      if (!has(req, "cpu") && !has(req, "memory") && !has(lim, "cpu") && !has(lim, "memory")) {
        add({
          id: "no-resources",
          severity: "medium",
          line: cLine,
          ...where,
          title: "No resource requests or limits",
          detail: "The scheduler places the pod as if it needs nothing, and with no requests or limits it gets the BestEffort QoS class, so it is evicted first when the node runs short of memory.",
          fix: "resources:\n  requests:\n    cpu: 100m\n    memory: 256Mi\n  limits:\n    memory: 256Mi",
        });
      } else {
        // A limit with no request makes Kubernetes set the request to the limit.
        const missing = ["cpu", "memory"].filter((k) => !has(req, k) && !has(lim, k));
        if (missing.length)
          add({
            id: "no-requests",
            severity: "medium",
            line: resLine,
            ...where,
            title: `No ${missing.join(" or ")} request`,
            detail: `Without a ${missing.join(" and ")} request the scheduler cannot account for what the container uses, so it can land on a node that is already full.`,
            fix: `resources:\n  requests:\n${missing.map((k) => `    ${k}: ${k === "cpu" ? "100m" : "256Mi"}`).join("\n")}`,
          });
        if (!has(lim, "memory"))
          add({
            id: "no-memory-limit",
            severity: "medium",
            line: resLine,
            ...where,
            title: "No memory limit",
            detail: "A leak can take memory from other pods on the node until the kubelet evicts pods or the kernel kills a process. Set a memory limit; equal to the request gives predictable behaviour.",
            fix: `resources:\n  limits:\n    memory: ${str(get(req, "memory")) ?? "256Mi"}`,
          });
      }
    }

    // 3. Probes (long-running main containers only)
    if (!init && longRunning) {
      if (!entry(c, "readinessProbe"))
        add({
          id: "no-readiness",
          severity: "medium",
          line: cLine,
          ...where,
          title: "No readinessProbe",
          detail: "The pod counts as ready as soon as the container starts, so a Service sends it traffic before the app can answer, and rollouts move on too early.",
          fix: "readinessProbe:\n  httpGet:\n    path: /healthz\n    port: 8080\n  periodSeconds: 5",
        });
      if (!entry(c, "livenessProbe"))
        add({
          id: "no-liveness",
          severity: "low",
          line: cLine,
          ...where,
          title: "No livenessProbe",
          detail: "If the process hangs without exiting, Kubernetes never restarts it. Keep the check cheap and its timeouts generous, or it will restart healthy pods under load.",
          fix: "livenessProbe:\n  httpGet:\n    path: /healthz\n    port: 8080\n  periodSeconds: 10\n  failureThreshold: 3",
        });
    }

    // 4. Security context
    const sec = get(c, "securityContext");
    const privileged = entry(sec, "privileged");
    if (privileged && isTrue(privileged.value)) {
      add({
        id: "privileged",
        severity: "high",
        line: privileged.line,
        ...where,
        title: "privileged: true",
        detail: "A privileged container has every capability and access to the node's devices, so escaping to the node is easy. Grant only the capability it needs instead.",
        fix: "securityContext:\n  privileged: false\n  capabilities:\n    drop: [\"ALL\"]\n    add: [\"NET_ADMIN\"]  # only if needed",
      });
    } else if (!isFalse(get(sec, "allowPrivilegeEscalation"))) {
      add({
        id: "privilege-escalation",
        severity: "medium",
        line: entry(c, "securityContext")?.line ?? cLine,
        ...where,
        title: "allowPrivilegeEscalation is not false",
        detail: "Unless it is set to false, a process can gain more privileges than its parent, for example through a setuid binary.",
        fix: "securityContext:\n  allowPrivilegeEscalation: false",
      });
    }

    const runAsUserEntry = entry(sec, "runAsUser") ?? entry(podSec, "runAsUser");
    const runAsNonRoot = get(sec, "runAsNonRoot") ?? get(podSec, "runAsNonRoot");
    if (runAsUserEntry && str(runAsUserEntry.value) === "0") {
      add({
        id: "root",
        severity: "high",
        line: runAsUserEntry.line,
        ...where,
        title: "runAsUser: 0 runs the container as root",
        detail: "Root in the container is root on the node's kernel, so any escape starts with full rights. Run as a non-zero user ID.",
        fix: "securityContext:\n  runAsNonRoot: true\n  runAsUser: 10001",
      });
    } else if (!isTrue(runAsNonRoot) && !(runAsUserEntry && /^[1-9]\d*$/.test(str(runAsUserEntry.value) ?? ""))) {
      add({
        id: "root",
        severity: "medium",
        line: entry(c, "securityContext")?.line ?? cLine,
        ...where,
        title: "runAsNonRoot is not set",
        detail: "The container runs as the image's user, which is root unless the Dockerfile sets USER. runAsNonRoot: true makes the kubelet refuse to start it as root.",
        fix: "securityContext:\n  runAsNonRoot: true\n  runAsUser: 10001",
      });
    }

    // 6. Secrets in plain env values
    for (const env of items(get(c, "env"))) {
      const envName = str(get(env, "name"));
      const valueEntry = entry(env, "value");
      const value = str(valueEntry?.value);
      if (!envName || !valueEntry || value === undefined || value.trim() === "" || PLACEHOLDER_RE.test(value.trim())) continue;
      if (!isSecretName(envName)) continue;
      add({
        id: "plain-secret",
        severity: "high",
        line: valueEntry.line,
        ...where,
        title: `${envName} is set as a plain value`,
        detail: "Anyone who can read the workload or the repo sees it. Put it in a Secret, which RBAC can restrict, and reference it.",
        fix: `env:\n  - name: ${envName}\n    valueFrom:\n      secretKeyRef:\n        name: ${name}-secrets\n        key: ${envName.toLowerCase().replace(/_/g, "-")}`,
      });
    }
  }

  return { containers: containerLists.length, longRunning };
}

/** The labels and ports of the pods a workload makes, for checking the Services in the same paste. */
function podOf(kind: string, obj: YNode) {
  const template = kind === "Pod" ? obj : kind === "CronJob" ? get(obj, "spec", "jobTemplate", "spec", "template") : get(obj, "spec", "template");
  const labelNode = get(template, "metadata", "labels");
  const labels = new Map((labelNode?.kind === "map" ? labelNode.entries : []).map((e) => [e.key, str(e.value) ?? ""]));
  const spec = get(template, "spec");
  const containers = [...items(get(spec, "containers")), ...items(get(spec, "initContainers")).filter((c) => str(get(c, "restartPolicy")) === "Always")];
  return { kind, name: nameOf(obj), namespace: str(get(obj, "metadata", "namespace")), labels, containers };
}
type PodInfo = ReturnType<typeof podOf>;

/**
 * A Service that selects no pod, or sends traffic to a port no container has, is accepted by the API server
 * and then answers nothing. Only checked against workloads in the same text: the pods can also be elsewhere.
 * Returns whether there was anything to compare the Service with.
 */
function checkService(name: string, obj: YNode, pods: PodInfo[], add: (f: Finding) => void): boolean {
  const spec = get(obj, "spec");
  const selector = entry(spec, "selector");
  const wanted = selector?.value.kind === "map" ? selector.value.entries.map((e) => [e.key, str(e.value) ?? ""] as const) : [];
  const templated = (text: string) => text.includes("{{") || text.includes("$");
  if (!selector || wanted.length === 0 || str(get(spec, "type")) === "ExternalName" || wanted.some((pair) => pair.some(templated))) return false;
  const namespace = str(get(obj, "metadata", "namespace"));
  const near = pods.filter((pod) => pod.namespace === namespace && ![...pod.labels.values()].some(templated));
  if (near.length === 0) return false;

  const resource = `Service/${name}`;
  const matched = near.filter((pod) => wanted.every(([key, value]) => pod.labels.get(key) === value));
  if (matched.length === 0) {
    // The same label with another value is most likely a typing mistake; otherwise the pods may be in another file.
    const close = near.length === 1 ? near[0] : near.find((pod) => pod.name === name);
    const wrong = close && wanted.find(([key, value]) => close.labels.has(key) && close.labels.get(key) !== value);
    add({
      id: "service-selector",
      severity: wrong ? "high" : "low",
      line: selector.line,
      resource,
      title: "The selector matches no pod here",
      detail: wrong
        ? `It asks for ${wrong[0]}: ${wrong[1]}, and the pods of ${close.kind}/${close.name} have ${wrong[0]}: ${close.labels.get(wrong[0])}. A Service with no matching pod is created without an error and then refuses every connection.`
        : `No workload in this text has the labels ${wanted.map(([key, value]) => `${key}: ${value}`).join(", ")}. If the pods are defined somewhere else, that is fine. If not, the Service has no endpoints.`,
      fix: close && close.labels.size > 0 ? `spec:\n  selector:\n${[...close.labels].map(([key, value]) => `    ${key}: ${value}`).join("\n")}` : "kubectl get endpointslices -l kubernetes.io/service-name=" + name,
    });
    return true;
  }

  for (const port of items(get(spec, "ports"))) {
    const target = str(get(port, "targetPort")) ?? str(get(port, "port"));
    if (!target || templated(target)) continue;
    const declared = matched.flatMap((pod) => pod.containers.flatMap((c) => items(get(c, "ports")).map((p) => ({ name: str(get(p, "name")), number: str(get(p, "containerPort")) }))));
    const named = !/^\d+$/.test(target);
    if (declared.some((p) => (named ? p.name : p.number) === target) || (!named && declared.length === 0)) continue;
    const line = entry(port, "targetPort")?.line ?? port.line;
    const list = declared.map((p) => (p.name ? `${p.name} (${p.number})` : p.number)).join(", ");
    add({
      id: "service-port",
      severity: named ? "high" : "medium",
      line,
      resource,
      title: named ? `No container port is named ${target}` : `No container lists port ${target}`,
      detail: named
        ? `targetPort uses a name, so a container port with that name has to exist. ${declared.length > 0 ? `The pods list ${list}.` : "The pods list no ports."} Without it the Service has no address to send traffic to.`
        : `The pods list ${list}. containerPort is only a note, so this works if the app does listen on ${target}. If it does not, every connection is refused.`,
      fix: `ports:\n  - port: ${str(get(port, "port")) ?? "80"}\n    targetPort: ${declared[0]?.name ?? declared[0]?.number ?? "8080"}`,
    });
  }
  return true;
}

export function checkManifest(text: string): { error: string } | CheckResult {
  if (text.trim() === "") return { error: "Paste a Kubernetes manifest." };
  const { docs, tabLine } = parseYamlDocuments(text);
  if (tabLine !== undefined) return { error: `Line ${tabLine} is indented with a tab. YAML allows spaces only.` };

  const helm = /\{\{.*\}\}/.test(text);
  const objects: { kind: string; name: string; node: YNode; line: number }[] = [];
  for (const doc of docs) {
    const kind = str(get(doc.node, "kind"));
    if (!kind) continue;
    if (kind === "List" || kind.endsWith("List")) {
      for (const item of items(get(doc.node, "items"))) {
        const k = str(get(item, "kind"));
        if (k) objects.push({ kind: k, name: nameOf(item), node: item, line: item.line });
      }
      continue;
    }
    objects.push({ kind, name: nameOf(doc.node), node: doc.node, line: lineOf(entry(doc.node, "kind")?.value, doc.line) });
  }

  if (objects.length === 0)
    return {
      error: helm
        ? "This looks like a Helm template. Render it first with helm template, then paste the output."
        : "No Kubernetes object found. Each document needs apiVersion and kind, such as kind: Deployment.",
    };

  const findings: Finding[] = [];
  const add = (f: Finding) => findings.push(f);
  const workloads: ObjectRef[] = [];
  const skipped: ObjectRef[] = [];
  let containers = 0;
  let anyLongRunning = false;
  const pods = objects.filter((o) => (WORKLOADS as readonly string[]).includes(o.kind)).map((o) => podOf(o.kind, o.node));
  const services = objects.filter((o) => o.kind === "Service");

  for (const o of objects) {
    const ref = { kind: o.kind, name: o.name, line: o.line };
    const apiEntry = entry(o.node, "apiVersion");
    const apiVersion = str(apiEntry?.value);
    const apiFinding = apiVersion ? apiVersionFinding(apiVersion, o.kind, apiEntry!.line, `${o.kind}/${o.name}`) : undefined;
    if (apiFinding) add(apiFinding);
    if (!(WORKLOADS as readonly string[]).includes(o.kind)) {
      skipped.push(ref);
      continue;
    }
    workloads.push(ref);
    const r = checkWorkload(o.kind, o.name, o.node, add);
    containers += r.containers;
    anyLongRunning ||= r.longRunning && r.containers > 0;
  }

  checkRejects(objects, add);

  const servicesCompared = services.filter((service) => checkService(service.name, service.node, pods, add)).length;

  // Rendering decides what a template holds. With no container to look at, "nothing to flag" would be wrong.
  if (helm && workloads.length > 0 && containers === 0)
    return { error: "This is a Helm template, and its containers are filled in only when Helm renders it. Run helm template, then paste the output." };

  const warnings: string[] = [];
  if (helm) warnings.push("Template syntax ({{ }}) found. Values filled in by Helm are not checked; run helm template and paste the output for a full check.");
  if (workloads.length > 0 && containers === 0) warnings.push("No containers found in the workloads. Check the indentation under spec.");

  const passed: string[] = [];
  if (containers > 0) {
    const none = (...ids: string[]) => !findings.some((f) => ids.includes(f.id));
    if (none("image-tag")) passed.push("Images are pinned to a version tag or digest");
    if (none("no-resources", "no-requests", "no-memory-limit")) passed.push("CPU and memory requests and a memory limit are set");
    if (anyLongRunning && none("no-readiness", "no-liveness")) passed.push("Readiness and liveness probes are set");
    if (none("root")) passed.push("Containers run as non-root");
    if (none("privileged", "privilege-escalation")) passed.push("No privileged containers or privilege escalation");
    if (none("host-namespace", "host-path")) passed.push("No host namespaces or hostPath volumes");
    if (none("plain-secret")) passed.push("No secret-looking env values in plain text");
    if (none(...REJECT_IDS)) passed.push("No wrong types, misspelled fields or broken references found");
    if (none("api-removed", "api-deprecated")) passed.push("No removed or deprecated API versions");
    if (services.length > 0 && servicesCompared === services.length && none("service-selector", "service-port")) passed.push("Services match pods and ports in this text");
  }

  const order: Record<Severity, number> = { high: 0, medium: 1, low: 2 };
  findings.sort((a, b) => order[a.severity] - order[b.severity] || (a.line ?? 0) - (b.line ?? 0));
  return { documents: docs.length, workloads, skipped, containers, findings, passed, warnings };
}

function nameOf(obj: YNode): string {
  return str(get(obj, "metadata", "name")) ?? str(get(obj, "metadata", "generateName")) ?? "(unnamed)";
}
