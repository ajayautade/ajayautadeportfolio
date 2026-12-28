/**
 * Reads pasted RBAC YAML back in plain English, and flags risky permissions and rules that do not
 * do what they look like they do. Static: it knows only what is in the paste, not the cluster.
 *
 * Sources, read on 2026-12-22 (Kubernetes 1.38):
 * - Risks: https://kubernetes.io/docs/concepts/security/rbac-good-practices/
 * - Rule matching: pkg/apis/rbac/v1/evaluation_helpers.go; validation: pkg/apis/rbac/validation/validation.go
 * - resourceNames, bindings, default roles: https://kubernetes.io/docs/reference/access-authn-authz/rbac/
 * - Removed groups: https://kubernetes.io/docs/reference/using-api/deprecation-guide/
 */
import { K8S_GROUPS } from "./k8s-api-resources";
import type { Severity } from "./k8s-manifest";
import { parseYamlDocuments, type YNode } from "./yaml-reader";
import { groupLabel, KNOWN_RESOURCES, RBAC_GROUP, splitResource } from "./k8s-rbac";
import { unreadLines, unreadWarning } from "./yaml-unread";

export interface RbacFinding {
  id: string;
  severity: Severity;
  line?: number;
  /** `Role/deployer` */
  object: string;
  title: string;
  detail: string;
  fix?: string;
}

export interface RoleView {
  kind: "Role" | "ClusterRole";
  name: string;
  namespace?: string;
  line?: number;
  scope: string;
  rules: { line?: number; text: string }[];
}

export interface BindingView {
  kind: string;
  name: string;
  line?: number;
  text: string;
}

export interface RbacCheck {
  roles: RoleView[];
  bindings: BindingView[];
  accounts: number;
  skipped: string[];
  findings: RbacFinding[];
  warnings: string[];
}

interface Rule {
  line?: number;
  groups: string[];
  resources: string[];
  names: string[];
  urls: string[];
  verbs: string[];
  has: { groups: boolean; resources: boolean };
}
interface Role {
  kind: "Role" | "ClusterRole";
  name: string;
  namespace?: string;
  line?: number;
  rules: Rule[];
  aggregated: boolean;
}
interface Subject {
  kind: string;
  name: string;
  namespace?: string;
  apiGroup?: string;
  line?: number;
}
interface Binding {
  kind: "RoleBinding" | "ClusterRoleBinding";
  name: string;
  namespace?: string;
  line?: number;
  ref: { kind: string; name: string; apiGroup?: string; line?: number };
  subjects: Subject[];
}

/* ------------------------------------------------------------------ */
/* Reading                                                             */
/* ------------------------------------------------------------------ */

const child = (n: YNode | undefined, key: string): YNode | undefined => (n?.kind === "map" ? n.entries.find((e) => e.key === key)?.value : undefined);
const lineOf = (n: YNode | undefined) => (n && n.line > 0 ? n.line : undefined);
const text = (n: YNode | undefined): string | undefined => (n?.kind === "scalar" && n.value !== null ? n.value : undefined);
const items = (n: YNode | undefined): YNode[] => (n?.kind === "seq" ? n.items : []);
/** A list of strings. A single value is accepted; the API server is stricter, so that is flagged separately. */
const strings = (n: YNode | undefined): string[] => (n?.kind === "seq" ? n.items.map((i) => text(i) ?? "") : text(n) !== undefined ? [text(n)!] : []);

/** JSON values as reader nodes, without line numbers. */
function fromJson(v: unknown): YNode {
  if (Array.isArray(v)) return { kind: "seq", line: 0, items: v.map(fromJson) };
  if (typeof v === "object" && v !== null)
    return { kind: "map", line: 0, entries: Object.entries(v).map(([key, value]) => ({ key, line: 0, value: fromJson(value) })) };
  return { kind: "scalar", line: 0, value: v === null || v === undefined ? null : String(v) };
}

const RULE_KEYS = ["apiGroups", "resources", "resourceNames", "nonResourceURLs", "verbs"];

function readRule(n: YNode): Rule {
  return {
    line: lineOf(n),
    groups: strings(child(n, "apiGroups")),
    resources: strings(child(n, "resources")),
    names: strings(child(n, "resourceNames")),
    urls: strings(child(n, "nonResourceURLs")),
    verbs: strings(child(n, "verbs")),
    has: { groups: child(n, "apiGroups") !== undefined, resources: child(n, "resources") !== undefined },
  };
}

/* ------------------------------------------------------------------ */
/* Plain English                                                       */
/* ------------------------------------------------------------------ */

const andList = (list: string[]) => (list.length < 2 ? (list[0] ?? "") : `${list.slice(0, -1).join(", ")} and ${list.at(-1)}`);

function verbText(verbs: string[]): string {
  if (verbs.includes("*")) return "do anything (every verb) with";
  const has = (v: string) => verbs.includes(v);
  const out: string[] = [];
  const reads = ["get", "list", "watch"].filter(has);
  if (reads.length) out.push(`read (${reads.join(", ")})`);
  if (has("create")) out.push("create");
  if (has("update") && has("patch")) out.push("change");
  else if (has("update")) out.push("change (update only)");
  else if (has("patch")) out.push("change (patch only)");
  if (has("delete")) out.push(has("deletecollection") ? "delete, one or many at once" : "delete");
  else if (has("deletecollection")) out.push("delete many at once");
  const known = ["get", "list", "watch", "create", "update", "patch", "delete", "deletecollection"];
  out.push(...verbs.filter((v) => !known.includes(v)).map((v) => `"${v}"`));
  return andList(out);
}

const SUBRESOURCE_TEXT: Record<string, string> = {
  "pods/log": "pod logs",
  "pods/exec": "commands run inside pods (pods/exec)",
  "pods/attach": "attached sessions to running containers (pods/attach)",
  "pods/portforward": "port-forwards to pods",
  "pods/eviction": "pod evictions",
  "pods/ephemeralcontainers": "debug containers in running pods",
  "nodes/proxy": "the kubelet API on nodes (nodes/proxy)",
  "serviceaccounts/token": "tokens for ServiceAccounts",
};

function resourceText(resource: string): string {
  if (resource === "*") return "every resource";
  if (SUBRESOURCE_TEXT[resource]) return SUBRESOURCE_TEXT[resource];
  const [base, sub] = splitResource(resource);
  if (!sub) return base;
  if (base === "*") return `the ${sub} subresource of every resource`;
  if (sub === "scale") return `the replica count of ${base}`;
  return `the ${sub} of ${base}`;
}

function describeRule(rule: Rule): string {
  const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
  if (rule.verbs.length === 0) return "Grants nothing: there are no verbs.";
  const parts: string[] = [];
  if (rule.urls.length) parts.push(`${cap(verbText(rule.verbs))} the API server ${rule.urls.length === 1 ? "path" : "paths"} ${andList(rule.urls)}.`);
  if (rule.resources.length || rule.urls.length === 0) {
    if (rule.resources.length === 0 || rule.groups.length === 0) return parts[0] ?? `Grants nothing: ${rule.resources.length === 0 ? "resources" : "apiGroups"} is missing.`;
    const groups = rule.groups.includes("*")
      ? "in every API group"
      : `in the ${andList([...new Set(rule.groups.map(groupLabel))])} API ${rule.groups.length === 1 ? "group" : "groups"}`;
    const names = rule.names.length ? `, only ${rule.names.length === 1 ? "the one named" : "those named"} ${andList(rule.names)}` : "";
    parts.push(`${cap(verbText(rule.verbs))} ${andList(rule.resources.map(resourceText))} ${groups}${names}.`);
  }
  return parts.join(" ");
}

const subjectText = (s: Subject, bindingNs: string | undefined): string => {
  if (s.kind === "ServiceAccount") return `ServiceAccount ${s.name} (namespace ${s.namespace ?? bindingNs ?? "not set"})`;
  if (s.kind === "Group" && s.name === "system:authenticated") return "every authenticated user (system:authenticated)";
  if (s.kind === "Group" && s.name === "system:unauthenticated") return "anyone, without logging in (system:unauthenticated)";
  if (s.kind === "Group" && s.name === "system:serviceaccounts") return "every ServiceAccount in the cluster (system:serviceaccounts)";
  const inNs = s.kind === "Group" ? s.name.match(/^system:serviceaccounts:(.+)$/) : null;
  if (inNs) return `every ServiceAccount in namespace ${inNs[1]}`;
  return `${s.kind || "subject"} ${s.name}`;
};

/* ------------------------------------------------------------------ */
/* Rule checks                                                         */
/* ------------------------------------------------------------------ */

const KNOWN_VERBS = new Set(["get", "list", "watch", "create", "update", "patch", "delete", "deletecollection", "use", "bind", "escalate", "impersonate", "approve", "sign", "attest", "unsafe-delete-ignore-read-errors", "*"]);
const PREFIXED_VERB = /^(impersonate|impersonate-on|associated-node|arbitrary-node):/;
const VERB_HINTS: Record<string, string> = {
  read: "get, list and watch",
  view: "get, list and watch",
  write: "create, update and patch",
  edit: "update and patch",
  modify: "update and patch",
  post: "create",
  put: "update",
  remove: "delete",
  exec: "create on the pods/exec resource",
  logs: "get on the pods/log resource",
  log: "get on the pods/log resource",
  scale: "update and patch on the deployments/scale resource",
};
/** Kinds once served from groups that no longer exist, or no longer hold them. */
const LEGACY_GROUPS = new Set(["extensions"]);
/** Subresources that are checked but not listed by discovery. */
const HIDDEN_SUBRESOURCES = new Set(["deployments/rollback", "resourceclaims/binding", "resourceclaims/driver"]);
const WORKLOADS = ["deployments", "daemonsets", "statefulsets", "replicasets", "replicationcontrollers", "jobs", "cronjobs"];
const NAMED_REQUEST_NAMESPACE_VERBS = ["get", "update", "patch", "delete"];

const yamlList = (list: string[]) => `[${list.map((v) => `"${v}"`).join(", ")}]`;
const ruleFix = (group: string, resources: string[], verbs: string[]) => `- apiGroups: ${yamlList([group])}\n  resources: ${yamlList(resources)}\n  verbs: ${yamlList(verbs)}`;

/** The plural resource name someone probably meant: Pod, pod, po → pods. */
function suggestResource(name: string): string | undefined {
  const lower = name.toLowerCase();
  return KNOWN_RESOURCES.find((r) => r.kind && (r.name === lower || r.kind.toLowerCase() === lower || r.shortNames.includes(lower)))?.name;
}

type Add = (f: Omit<RbacFinding, "object" | "line"> & { line?: number }) => void;

function checkNames(role: Role, rule: Rule, add: Add) {
  const wrong = new Map<string, string[]>(); // right group → resources
  const wantedGroups = rule.groups.filter((g) => g !== "*");
  const custom = wantedGroups.some((g) => !K8S_GROUPS.has(g) && !LEGACY_GROUPS.has(g) && g !== "metrics.k8s.io" && !badGroup(g));
  for (const resource of rule.resources) {
    if (resource === "*" || resource.startsWith("*/")) continue;
    const [base, sub] = splitResource(resource);
    if (resource.includes("*")) {
      add({
        id: "bad-glob",
        severity: "high",
        title: `${resource} matches nothing`,
        detail: "RBAC allows * on its own for every resource, or */scale for one subresource of every resource. Any other pattern is taken as a literal name.",
        fix: sub === "*" && !base.includes("*") ? `resources: ${yamlList(base === "pods" ? ["pods", "pods/log"] : [base, `${base}/status`])}` : undefined,
      });
      continue;
    }
    const known = KNOWN_RESOURCES.filter((r) => r.name === base);
    const inGroup = rule.groups.includes("*") ? known : known.filter((r) => rule.groups.includes(r.group));

    if (inGroup.length === 0) {
      if (custom || rule.groups.length === 0) continue; // could be a custom resource
      if (known.length) {
        const right = known.find((r) => r.kind) ?? known[0];
        wrong.set(right.group, [...(wrong.get(right.group) ?? []), resource]);
        continue;
      }
      if (rule.groups.includes("*")) {
        const guess = suggestResource(base);
        if (!guess) continue;
      }
      if (base === "podsecuritypolicies") {
        add({ id: "removed-resource", severity: "low", title: "podsecuritypolicies no longer exists", detail: "PodSecurityPolicy was removed in Kubernetes 1.25, so on newer clusters this rule does nothing. Pod Security admission replaces it and needs no RBAC rule to use." });
        continue;
      }
      const dotted = base.match(/^([a-z]+)\.([a-z0-9.-]+)$/);
      const guess = suggestResource(dotted ? dotted[1] : base);
      add({
        id: "unknown-resource",
        severity: guess ? "high" : "medium",
        title: `There is no built-in resource called ${resource}`,
        detail: guess
          ? `RBAC wants the lower-case plural name, as it appears in the API path: ${guess}. The API server accepts the rule as written, but it grants nothing.`
          : `None of ${andList(rule.groups.map(groupLabel))} has a resource with this name in Kubernetes 1.38, so the rule grants nothing there. Check it against kubectl api-resources.`,
        fix: guess ? `resources: ${yamlList([sub ? `${guess}/${sub}` : guess])}` : undefined,
      });
      continue;
    }

    if (sub !== undefined && base !== "nodes" && base !== "userextras" && !HIDDEN_SUBRESOURCES.has(resource) && !inGroup.some((r) => sub in r.subresources)) {
      const subs = [...new Set(inGroup.flatMap((r) => Object.keys(r.subresources)))];
      const near = subs.find((s) => s === sub.replace(/s$/, "") || s.replace(/s$/, "") === sub);
      add({
        id: "unknown-subresource",
        severity: "high",
        title: `${base} has no subresource called ${sub}`,
        detail: subs.length ? `The ones it has are ${andList(subs)}.` : `${base} has no subresources.`,
        fix: near ? `resources: ${yamlList([`${base}/${near}`])}` : undefined,
      });
      continue;
    }

    // Verbs that this resource never sees.
    if (!rule.verbs.includes("*") && rule.verbs.length && rule.verbs.every((v) => KNOWN_VERBS.has(v)) && !HIDDEN_SUBRESOURCES.has(resource)) {
      const supported = new Set(inGroup.flatMap((r) => (sub === undefined ? r.verbs : (r.subresources[sub] ?? []))));
      const special = ["use", "bind", "escalate", "impersonate", "approve", "sign", "attest", "unsafe-delete-ignore-read-errors"];
      if (supported.size && !rule.verbs.some((v) => supported.has(v) || special.includes(v)))
        add({
          id: "verb-mismatch",
          severity: "medium",
          title: `${resource} does not support ${andList(rule.verbs)}`,
          detail: `It only takes ${andList([...supported])}, so this part of the rule grants nothing.`,
        });
      else if (["pods/exec", "pods/attach", "pods/portforward"].includes(resource) && !rule.verbs.includes("create"))
        add({
          id: "exec-needs-create",
          severity: "medium",
          title: `${resource} without create`,
          detail: "Kubernetes 1.35 and later check create on this subresource for every connection, so get alone is refused. On older clusters get alone was enough over a WebSocket, so do not count on this rule to keep people out either. Grant create if they need it; drop the rule if they do not.",
        });
    }

    // Cluster-scoped resources in a Role.
    if (role.kind === "Role" && inGroup.every((r) => !r.namespaced)) {
      if (base === "namespaces") {
        const lost = rule.verbs.filter((v) => !NAMED_REQUEST_NAMESPACE_VERBS.includes(v) && v !== "*");
        if (lost.length)
          add({
            id: "cluster-scoped-in-role",
            severity: "high",
            title: `A Role cannot grant ${andList(lost)} on namespaces`,
            detail: "Inside a Role, a namespaces rule only covers the Role's own namespace, by name. Listing or creating namespaces happens at the cluster scope and needs a ClusterRole with a ClusterRoleBinding.",
          });
      } else
        add({
          id: "cluster-scoped-in-role",
          severity: "high",
          title: `A Role cannot grant access to ${resource}`,
          detail: `${base} ${base.endsWith("s") ? "are" : "is"} not in any namespace, and a Role only covers one. The API server accepts the rule, but requests stay Forbidden. Use a ClusterRole with a ClusterRoleBinding.`,
        });
    }
  }
  for (const [group, resources] of wrong) {
    const given = rule.groups.map((g) => (g === "" ? '""' : g));
    const legacy = rule.groups.length > 0 && rule.groups.every((g) => LEGACY_GROUPS.has(g));
    add({
      id: "wrong-group",
      severity: "high",
      title: `${andList(resources)} ${resources.length === 1 && !resources[0].includes("/") ? "are" : resources.length === 1 ? "is" : "are"} not in ${andList(given)}`,
      detail: `${resources.length === 1 ? "This resource is" : "These resources are"} in the ${groupLabel(group)} API group${group === "" ? ', written as ""' : ""}.${legacy ? " Current Kubernetes versions no longer serve the extensions group." : ""} The API server accepts the rule as written, but it grants nothing for ${resources.length === 1 ? "it" : "them"}.`,
      fix: ruleFix(group, resources, rule.verbs),
    });
  }
}

const badGroup = (g: string) => g === "core" || /(^|\/)v\d+((alpha|beta)\d+)?$/.test(g);

function checkShape(role: Role, rule: Rule, node: YNode, add: Add) {
  if (rule.verbs.length === 0) add({ id: "no-verbs", severity: "high", title: "This rule has no verbs", detail: "verbs needs at least one value. The API server rejects the object." });
  if (rule.urls.length) {
    if (role.kind === "Role")
      add({ id: "urls-in-role", severity: "high", title: "nonResourceURLs in a Role", detail: "Paths such as /metrics or /healthz are not in a namespace, so the API server rejects them in a Role. Use a ClusterRole and a ClusterRoleBinding." });
    if (rule.resources.length || rule.has.groups) add({ id: "urls-and-resources", severity: "high", title: "One rule mixes resources and nonResourceURLs", detail: "A rule covers one or the other. The API server rejects a rule with both; split it in two." });
    return;
  }
  if (rule.groups.length === 0)
    add({ id: "no-groups", severity: "high", title: "This rule has no apiGroups", detail: 'The API server rejects a resource rule with no apiGroups. For Pods, Services, ConfigMaps, Secrets and other core resources write apiGroups: [""].', fix: 'apiGroups: [""]' });
  if (rule.resources.length === 0) add({ id: "no-resources", severity: "high", title: "This rule has no resources", detail: "The API server rejects a rule that names neither resources nor nonResourceURLs." });
  for (const key of ["apiGroups", "resources", "resourceNames", "verbs"]) {
    const n = child(node, key);
    if (n?.kind === "scalar" && n.value !== null) add({ id: "not-a-list", severity: "high", title: `${key} must be a list`, detail: "It is written as a single value. The API server rejects that.", fix: `${key}: ${yamlList([n.value])}` });
  }
  for (const g of rule.groups.filter(badGroup)) {
    const right = g === "core" || /^v\d/.test(g) ? "" : g.split("/")[0];
    add({
      id: "bad-group",
      severity: "high",
      title: `"${g}" is not an API group`,
      detail: right === "" ? 'The core group, which holds Pods, Services, Secrets and ConfigMaps, is written as an empty string.' : "Write the group without its version. RBAC rules cover every version of a resource.",
      fix: `apiGroups: ["${right}"]`,
    });
  }
  for (const v of rule.verbs) {
    if (KNOWN_VERBS.has(v) || PREFIXED_VERB.test(v)) continue;
    const lower = v.toLowerCase();
    const hint = KNOWN_VERBS.has(lower) ? `Verbs are lower case: ${lower}.` : VERB_HINTS[lower] ? `You probably want ${VERB_HINTS[lower]}.` : "Unless an operator or aggregated API defines it, it grants nothing.";
    add({ id: "unknown-verb", severity: KNOWN_VERBS.has(lower) || VERB_HINTS[lower] ? "high" : "low", title: `"${v}" is not a standard Kubernetes verb`, detail: hint });
  }
}

function checkResourceNames(rule: Rule, add: Add) {
  if (rule.names.length === 0) return;
  const top = rule.resources.filter((r) => !r.includes("/"));
  const createLike = rule.verbs.filter((v) => (v === "create" && top.length) || v === "deletecollection");
  if (createLike.length)
    add({
      id: "names-create",
      severity: "high",
      title: `resourceNames blocks ${andList(createLike)}`,
      detail: `${createLike.includes("create") ? "A create request does not carry the new object's name when it is authorized" : "deletecollection acts on many objects"}, so a rule limited by name never matches it. Put ${andList(createLike)} in a separate rule without resourceNames.`,
      fix: rule.resources.length ? ruleFix(rule.groups[0] ?? "", createLike.includes("create") ? top : rule.resources, createLike) : undefined,
    });
  const lists = rule.verbs.filter((v) => v === "list" || v === "watch");
  if (lists.length)
    add({
      id: "names-list",
      severity: "medium",
      title: `${andList(lists)} with resourceNames needs a field selector`,
      detail: `A plain kubectl get ${top[0] ?? "configmaps"} is still Forbidden. The request has to ask for the one name, as in: kubectl get ${top[0] ?? "configmaps"} --field-selector=metadata.name=${rule.names[0]}`,
    });
}

function checkRisks(role: Role, rule: Rule, add: Add) {
  if (rule.urls.length || rule.verbs.length === 0) return;
  const cluster = role.kind === "ClusterRole";
  const where = cluster ? "in every namespace when bound with a ClusterRoleBinding" : "in this namespace";
  const verb = (...list: string[]) => rule.verbs.includes("*") || list.some((v) => rule.verbs.includes(v));
  const group = (g: string) => rule.groups.includes("*") || rule.groups.includes(g);
  const all = rule.resources.includes("*");
  /** Named outright; the wildcard has its own finding. */
  const names = (resource: string) => rule.resources.includes(resource) || (resource.includes("/") && rule.resources.includes(`*/${resource.split("/")[1]}`));
  const limited = rule.names.length > 0;

  if (all && rule.groups.includes("*") && rule.verbs.includes("*")) {
    add({
      id: "full-control",
      severity: "high",
      title: cluster ? "Full control, the same as cluster-admin" : "Full control of the namespace",
      detail: `Every verb on every resource ${where}, including ones added to the cluster later. That covers reading Secrets, running commands in pods and handing out more access. List the resources and verbs that are needed instead.`,
    });
    return;
  }
  if (all) {
    const holdsSecrets = group("");
    const readsSecrets = holdsSecrets && verb("get", "list", "watch");
    add({
      id: "wildcard-resources",
      severity: holdsSecrets ? "high" : "medium",
      title: `Every resource in ${rule.groups.includes("*") ? "every API group" : andList(rule.groups.map(groupLabel))}`,
      detail: [
        "The * also covers subresources and any resource added later.",
        readsSecrets && "It includes the contents of every Secret.",
        holdsSecrets && cluster && verb("get") && "With get it also includes nodes/proxy, which can run commands in any pod.",
        holdsSecrets && verb("create") && "With create it includes pods, pods/exec and ServiceAccount tokens.",
        group(RBAC_GROUP) && rule.verbs.includes("*") && "Every verb on RBAC objects includes bind and escalate, which bypass the escalation guard.",
      ]
        .filter(Boolean)
        .join(" "),
    });
    return;
  }

  if (rule.verbs.includes("*"))
    add({
      id: "wildcard-verbs",
      severity: "medium",
      title: `Every verb on ${andList(rule.resources)}`,
      detail: "The * includes deletecollection, special verbs such as impersonate, bind and escalate where they apply, and any verb added later. List the verbs that are used.",
    });
  if (rule.groups.includes("*"))
    add({ id: "wildcard-groups", severity: "medium", title: `${andList(rule.resources)} in every API group`, detail: "This also matches custom resources with the same name in other groups. Name the group." });

  const rbac = group(RBAC_GROUP);
  if (rbac && verb("escalate") && (names("roles") || names("clusterroles")))
    add({ id: "escalate", severity: "high", title: "escalate allows any permission", detail: "Kubernetes normally stops you writing a role with more access than you have. The escalate verb switches that off, so the holder can give itself anything it can put in a role." });
  if (rbac && verb("bind") && (names("roles") || names("clusterroles")) && !limited)
    add({
      id: "bind",
      severity: "high",
      title: "bind allows handing out any role",
      detail: "With bind and permission to create bindings, the holder can bind a role it does not have itself, cluster-admin included. Limit it with resourceNames to the roles it may hand out.",
      fix: `resourceNames: ["view", "edit"]`,
    });
  const impersonated = ["users", "groups", "serviceaccounts", "uids"].filter((r) => names(r) && (rule.verbs.some((v) => v === "impersonate" || v.startsWith("impersonate:")) || (rule.verbs.includes("*") && (r !== "serviceaccounts" || group("")))));
  if (impersonated.length && !limited)
    add({ id: "impersonate", severity: "high", title: `Can impersonate any of the ${andList(impersonated)}`, detail: "The holder can act with all the rights of whoever it impersonates, including administrators. Limit it with resourceNames." });

  if (names("nodes/proxy") && group("") && verb("get", "create", "update", "patch", "delete"))
    add({
      id: "nodes-proxy",
      severity: "high",
      title: "nodes/proxy can run commands in any pod on the node",
      detail: "It opens the kubelet API, which can exec into containers and bypasses audit logging and admission control. get is enough for that, so this is not a read-only permission.",
    });
  if (names("secrets") && group("") && !limited) {
    if (verb("list", "watch"))
      add({
        id: "secrets-list",
        severity: cluster ? "high" : "medium",
        title: "Can read every Secret",
        detail: `list and watch return the full contents of Secrets, not only their names, ${where}. If a few known Secrets are enough, use get with resourceNames.`,
        fix: `- apiGroups: [""]\n  resources: ["secrets"]\n  resourceNames: ["app-secrets"]\n  verbs: ["get"]`,
      });
    else if (verb("get"))
      add({ id: "secrets-get", severity: "medium", title: "Can read any Secret whose name it knows", detail: `get without resourceNames covers every Secret ${where}. Add the names it needs.`, fix: `resourceNames: ["app-secrets"]` });
  }
  if (names("serviceaccounts/token") && group("") && verb("create") && !limited)
    add({ id: "sa-token", severity: "high", title: "Can issue a token for any ServiceAccount", detail: `With a token the holder can act as that ServiceAccount, ${where}. Limit it with resourceNames to the accounts it needs.` });

  const exec = ["pods/exec", "pods/attach"].filter((r) => names(r) && group("") && verb("create", "get"));
  if (exec.length)
    add({ id: "exec", severity: "medium", title: `${andList(exec)} gives a way into running containers`, detail: `Whoever is in the container can read its environment, mounted Secrets and ServiceAccount token, ${where}. Keep it for people who debug, not for automation.` });
  if (names("pods/ephemeralcontainers") && group("") && verb("update", "patch"))
    add({ id: "ephemeral", severity: "medium", title: "Can add a debug container to running pods", detail: "The debug container runs an image of the holder's choice next to the application, so treat it like pods/exec." });

  const creates = [
    ...(names("pods") && group("") && verb("create") ? ["pods"] : []),
    ...WORKLOADS.filter((w) => names(w) && KNOWN_RESOURCES.some((r) => r.name === w && r.kind && group(r.group)) && verb("create", "update", "patch")),
  ];
  if (creates.length && !(limited && !verb("update", "patch")))
    add({
      id: "workloads",
      severity: cluster ? "medium" : "low",
      title: `Running workloads (${creates.join(", ")}) gives indirect access to more`,
      detail: `A pod can mount any Secret or ConfigMap in its namespace and run as any ServiceAccount there. That is normal for a deploy pipeline, ${cluster ? "but as a ClusterRole it can apply to every namespace: bind it per namespace with a RoleBinding" : "but keep powerful ServiceAccounts in other namespaces"}, and enforce the Baseline or Restricted Pod Security Standard.`,
    });
  if (names("persistentvolumes") && group("") && verb("create"))
    add({ id: "pv", severity: "medium", title: "Can create PersistentVolumes", detail: "A PersistentVolume can be of type hostPath, which opens the node's own file system. Application teams only need persistentvolumeclaims." });
  const webhooks = ["validatingwebhookconfigurations", "mutatingwebhookconfigurations"].filter((r) => names(r) && group("admissionregistration.k8s.io") && verb("create", "update", "patch"));
  if (webhooks.length)
    add({ id: "webhooks", severity: "high", title: "Can change admission webhooks", detail: `A webhook can read any object admitted to the cluster, Secrets included${webhooks.includes("mutatingwebhookconfigurations") ? ", and a mutating one can change it" : ""}.` });
  if (names("certificatesigningrequests/approval") && group("certificates.k8s.io") && verb("update", "patch"))
    add({ id: "csr", severity: "medium", title: "Can approve certificate requests", detail: "Together with creating requests for the kubernetes.io/kube-apiserver-client signer, this can produce a client certificate for any user name, system components included." });
  if (names("namespaces") && group("") && verb("update", "patch"))
    add({ id: "namespace-labels", severity: "medium", title: "Can change namespace labels", detail: "Pod Security admission and many NetworkPolicies are driven by namespace labels, so whoever changes them can loosen both." });
}

/* ------------------------------------------------------------------ */
/* Bindings                                                            */
/* ------------------------------------------------------------------ */

const DEFAULT_CLUSTER_ROLES = new Set(["cluster-admin", "admin", "edit", "view"]);
/** Bindings Kubernetes itself creates for these broad groups. */
const PUBLIC_DEFAULTS = new Set(["system:discovery", "system:basic-user", "system:public-info-viewer", "system:service-account-issuer-discovery", "system:cluster-trust-bundle-discovery"]);
const nsText = (ns: string | undefined) => (ns === undefined ? "no namespace set" : `namespace ${ns}`);

function checkBinding(b: Binding, roles: Role[], accounts: { name: string; namespace?: string }[], add: Add) {
  const { ref } = b;
  if (b.kind === "RoleBinding" && b.namespace === undefined)
    add({ id: "no-namespace", severity: "low", title: "No namespace on this RoleBinding", detail: "It goes into whatever namespace kubectl is set to when you apply it, and only grants access there. Write the namespace in the file." });
  if (ref.apiGroup !== undefined && ref.apiGroup !== "" && ref.apiGroup !== RBAC_GROUP)
    add({ id: "ref-group", line: ref.line, severity: "high", title: `roleRef.apiGroup must be ${RBAC_GROUP}`, detail: `It is ${ref.apiGroup}, which the API server rejects.`, fix: `apiGroup: ${RBAC_GROUP}` });
  if (!ref.name) add({ id: "no-ref", line: ref.line, severity: "high", title: "roleRef has no name", detail: "The binding has to name the Role or ClusterRole it grants." });
  else if (ref.kind !== "Role" && ref.kind !== "ClusterRole") add({ id: "ref-kind", line: ref.line, severity: "high", title: `roleRef.kind "${ref.kind}" is not valid`, detail: "It must be Role or ClusterRole." });
  else if (b.kind === "ClusterRoleBinding" && ref.kind === "Role")
    add({ id: "ref-kind", line: ref.line, severity: "high", title: "A ClusterRoleBinding cannot use a Role", detail: "It can only point at a ClusterRole, and the API server rejects this. Use a RoleBinding for one namespace, or turn the Role into a ClusterRole." });
  else if (ref.kind === "Role") {
    const same = roles.filter((r) => r.kind === "Role" && r.name === ref.name);
    if (!same.some((r) => r.namespace === b.namespace)) {
      const clusterRole = roles.some((r) => r.kind === "ClusterRole" && r.name === ref.name) || DEFAULT_CLUSTER_ROLES.has(ref.name);
      if (same.length)
        add({
          id: "role-namespace",
          line: ref.line,
          severity: "high",
          title: `Role ${ref.name} is in another namespace`,
          detail: `The binding has ${nsText(b.namespace)}, the Role has ${nsText(same[0].namespace)}. A RoleBinding only finds a Role in its own namespace, so this grants nothing. Move one of them, or use a ClusterRole.`,
        });
      else if (clusterRole)
        add({ id: "role-kind", line: ref.line, severity: "high", title: `${ref.name} is a ClusterRole, not a Role`, detail: "roleRef.kind has to match, or the binding points at nothing.", fix: "kind: ClusterRole" });
      else
        add({
          id: "role-missing",
          line: ref.line,
          severity: "medium",
          title: `Role ${ref.name} is not in this paste`,
          detail: `The API server accepts a binding to a role that does not exist, and it grants nothing until the role is created. Check it: kubectl get role ${ref.name}${b.namespace ? ` -n ${b.namespace}` : ""}`,
        });
    }
  } else {
    const found = roles.find((r) => r.kind === "ClusterRole" && r.name === ref.name);
    if (!found && !DEFAULT_CLUSTER_ROLES.has(ref.name) && !ref.name.startsWith("system:")) {
      const asRole = roles.some((r) => r.kind === "Role" && r.name === ref.name);
      add(
        asRole
          ? { id: "role-kind", line: ref.line, severity: "high", title: `${ref.name} is a Role, not a ClusterRole`, detail: "roleRef.kind has to match, or the binding points at nothing.", fix: "kind: Role" }
          : { id: "role-missing", line: ref.line, severity: "medium", title: `ClusterRole ${ref.name} is not in this paste`, detail: `The API server accepts a binding to a role that does not exist, and it grants nothing until the role is created. Check it: kubectl get clusterrole ${ref.name}` },
      );
    }
    if (found && b.kind === "RoleBinding") {
      const lost = [
        ...new Set(
          found.rules.flatMap((rule) => [
            ...rule.urls,
            ...rule.resources.filter((res) => {
              const [base] = splitResource(res);
              const known = KNOWN_RESOURCES.filter((r) => r.name === base && (rule.groups.includes("*") || rule.groups.includes(r.group)));
              return base !== "namespaces" && known.length > 0 && known.every((r) => !r.namespaced);
            }),
          ]),
        ),
      ];
      if (lost.length)
        add({
          id: "cluster-scoped-rolebinding",
          line: ref.line,
          severity: "medium",
          title: `This RoleBinding leaves out ${andList(lost)}`,
          detail: `A RoleBinding only grants the namespaced part of a ClusterRole. ${andList(lost)} ${lost.length === 1 ? "is" : "are"} not in a namespace, so ${lost.length === 1 ? "it needs" : "they need"} a ClusterRoleBinding.`,
        });
    }
  }

  if (ref.kind === "ClusterRole" && ref.name === "cluster-admin")
    add({
      id: "cluster-admin",
      line: ref.line,
      severity: "high",
      title: b.kind === "ClusterRoleBinding" ? "Binds cluster-admin across the cluster" : "Binds cluster-admin in the namespace",
      detail:
        b.kind === "ClusterRoleBinding"
          ? "The subjects can do anything to any resource in every namespace, and read every Secret. Give them a role with the rules they use; for a namespace owner, the built-in admin or edit ClusterRole with a RoleBinding is usually enough."
          : "The subjects get every verb on every resource in the namespace, the namespace itself included. The built-in admin or edit ClusterRole is usually enough.",
    });
  if (ref.kind === "ClusterRole" && (ref.name === "edit" || ref.name === "admin") && b.kind === "ClusterRoleBinding")
    add({ id: "broad-default", line: ref.line, severity: "medium", title: `Binds ${ref.name} in every namespace`, detail: `${ref.name} can read Secrets and run pods as any ServiceAccount. Bound cluster-wide that includes kube-system. A RoleBinding per namespace keeps it contained.` });

  if (b.subjects.length === 0) add({ id: "no-subjects", severity: "medium", title: "This binding has no subjects", detail: "It is valid but grants nobody anything." });
  for (const s of b.subjects) {
    if (!["ServiceAccount", "User", "Group"].includes(s.kind)) {
      add({ id: "subject-kind", line: s.line, severity: "high", title: `Subject kind "${s.kind}" is not valid`, detail: "It must be ServiceAccount, User or Group, spelled like that." });
      continue;
    }
    if (!s.name) add({ id: "subject-name", line: s.line, severity: "high", title: `This ${s.kind} has no name`, detail: "The API server rejects a subject without a name." });
    if (s.kind === "ServiceAccount") {
      if (s.apiGroup) add({ id: "subject-group", line: s.line, severity: "high", title: "A ServiceAccount subject takes no apiGroup", detail: "ServiceAccounts are in the core group. The API server rejects any other value, so remove the line." });
      if (s.namespace === undefined && b.kind === "ClusterRoleBinding")
        add({ id: "subject-namespace", line: s.line, severity: "high", title: `ServiceAccount ${s.name} has no namespace`, detail: "In a ClusterRoleBinding the namespace is required, and the API server rejects the object without it.", fix: "namespace: my-namespace" });
      const ns = s.namespace ?? b.namespace;
      const sameName = accounts.filter((a) => a.name === s.name);
      if (sameName.length && !sameName.some((a) => a.namespace === ns))
        add({ id: "sa-namespace", line: s.line, severity: "high", title: `ServiceAccount ${s.name} is in another namespace`, detail: `The subject says ${nsText(ns)}, the ServiceAccount in this paste has ${nsText(sameName[0].namespace)}. The binding then applies to a different account.` });
      if (s.name === "default")
        add({ id: "default-sa", line: s.line, severity: "medium", title: "Grants access to the default ServiceAccount", detail: "Every pod in that namespace that names no ServiceAccount runs as default, so all of them get this. Create one for the workload and set serviceAccountName." });
      continue;
    }
    if (s.apiGroup !== undefined && s.apiGroup !== "" && s.apiGroup !== RBAC_GROUP)
      add({ id: "subject-group", line: s.line, severity: "high", title: `Subject apiGroup must be ${RBAC_GROUP}`, detail: `It is ${s.apiGroup}, which the API server rejects for a ${s.kind}.` });
    const open = (s.kind === "Group" && s.name === "system:unauthenticated") || (s.kind === "User" && s.name === "system:anonymous");
    if (open && ref.name !== "system:public-info-viewer")
      add({ id: "public", line: s.line, severity: "high", title: "Open to anyone who can reach the API server", detail: `${s.name} covers requests with no credentials at all. Remove this subject.` });
    if (s.kind === "Group" && s.name === "system:authenticated" && !PUBLIC_DEFAULTS.has(ref.name))
      add({ id: "all-users", line: s.line, severity: "high", title: "Open to every user and ServiceAccount", detail: "system:authenticated covers everyone with valid credentials, so every pod's token included. Name the group or account that needs it." });
    if (s.kind === "Group" && s.name === "system:serviceaccounts" && !PUBLIC_DEFAULTS.has(ref.name))
      add({ id: "all-sas", line: s.line, severity: "high", title: "Open to every ServiceAccount in the cluster", detail: "Every pod with a token gets this access. Name the ServiceAccount, or use system:serviceaccounts:NAMESPACE for one namespace." });
    if (s.kind === "Group" && s.name === "system:masters")
      add({ id: "masters", line: s.line, severity: "medium", title: "system:masters bypasses RBAC", detail: "Members of this group already have unrestricted access, and removing this binding does not take it away. Keep people out of the group itself." });
  }
}

/* ------------------------------------------------------------------ */
/* Entry point                                                         */
/* ------------------------------------------------------------------ */

const ORDER: Record<Severity, number> = { high: 0, medium: 1, low: 2 };

export function checkRbac(input: string): RbacCheck | { error: string } {
  if (!input.trim()) return { error: "Paste a Role, ClusterRole, RoleBinding or ClusterRoleBinding to check." };
  const warnings: string[] = [];
  let nodes: YNode[];
  if (/^\s*[{[]/.test(input)) {
    try {
      nodes = [fromJson(JSON.parse(input))];
    } catch (e) {
      return { error: `This looks like JSON but does not parse: ${e instanceof Error ? e.message : "syntax error"}` };
    }
  } else {
    try {
      const { docs, tabLine } = parseYamlDocuments(input);
      if (tabLine !== undefined) return { error: `Line ${tabLine} is indented with a tab. YAML only allows spaces.` };
      nodes = docs.map((d) => d.node);
    } catch (e) {
      return { error: e instanceof Error ? e.message : "Could not read the YAML." };
    }
    const unread = unreadWarning(unreadLines(input, nodes));
    if (unread) warnings.push(unread);
  }

  const objects = nodes.flatMap(function flatten(n): YNode[] {
    const kind = text(child(n, "kind"));
    if (kind?.endsWith("List") && child(n, "items")) return items(child(n, "items")).flatMap(flatten);
    return [n];
  });

  const roles: (Role & { nodes: YNode[] })[] = [];
  const bindings: Binding[] = [];
  const accounts: { name: string; namespace?: string }[] = [];
  const skipped: string[] = [];
  const findings: RbacFinding[] = [];

  if (!objects.some((n) => n.kind === "map")) return { error: "This is not a Kubernetes object. Paste the whole YAML, from apiVersion down." };

  for (const n of objects) {
    const kind = text(child(n, "kind"));
    const name = text(child(child(n, "metadata"), "name")) ?? "";
    const namespace = text(child(child(n, "metadata"), "namespace"));
    const line = lineOf(n);
    const label = `${kind ?? "no kind"}/${name || "(no name)"}`;
    const isRbac = kind === "Role" || kind === "ClusterRole" || kind === "RoleBinding" || kind === "ClusterRoleBinding";
    if (!isRbac) {
      if (kind === "ServiceAccount") accounts.push({ name, namespace });
      else if (kind === undefined && n.kind === "map" && n.entries.some((e) => ["rules", "roleRef", "subjects"].includes(e.key)))
        return { error: "This has no kind. Paste the whole object, from apiVersion down, so it is clear whether it is a Role or a ClusterRole." };
      else skipped.push(label);
      continue;
    }
    const add = (f: Omit<RbacFinding, "object">) => findings.push({ line, ...f, object: label });
    const api = text(child(n, "apiVersion"));
    if (api === undefined) add({ id: "api-version", severity: "high", title: "apiVersion is missing", detail: "kubectl refuses an object without it.", fix: `apiVersion: ${RBAC_GROUP}/v1` });
    else if (api !== `${RBAC_GROUP}/v1`)
      add({ id: "api-version", severity: "high", title: `apiVersion ${api} is not served`, detail: api.endsWith("/v1beta1") ? "The v1beta1 version was removed in Kubernetes 1.22. The fields are the same in v1." : `RBAC objects use ${RBAC_GROUP}/v1.`, fix: `apiVersion: ${RBAC_GROUP}/v1` });
    if (!name) add({ id: "no-name", severity: "high", title: "metadata.name is missing", detail: "The object needs a name before it can be applied." });
    if ((kind === "ClusterRole" || kind === "ClusterRoleBinding") && namespace !== undefined)
      add({ id: "cluster-namespace", severity: "low", title: `A ${kind} has no namespace`, detail: `It is cluster-wide, so namespace: ${namespace} does not limit it to that namespace.${kind === "ClusterRoleBinding" ? " Use a RoleBinding if one namespace is what you want." : ""}` });

    if (kind === "Role" || kind === "ClusterRole") {
      const ruleNodes = items(child(n, "rules"));
      for (const r of ruleNodes)
        if (r.kind === "map")
          for (const e of r.entries)
            if (!RULE_KEYS.includes(e.key))
              add({ id: "unknown-field", line: lineOf(r), severity: "medium", title: `"${e.key}" is not a field of an RBAC rule`, detail: `A rule has ${andList(RULE_KEYS)}. Check the spelling, capitals included.` });
      const aggregated = child(n, "aggregationRule") !== undefined;
      if (ruleNodes.length === 0 && !aggregated) add({ id: "no-rules", severity: "medium", title: "This role has no rules", detail: "It is valid but grants nothing. rules has to be a list at the top level of the object, next to metadata." });
      if (aggregated && child(n, "rules") !== undefined)
        add({ id: "aggregated-rules", severity: ruleNodes.length ? "medium" : "low", title: "rules in an aggregated ClusterRole are overwritten", detail: "The control plane fills in rules from the ClusterRoles the aggregationRule selects, so anything written here is lost. Leave rules out, and put these in a ClusterRole with the matching label." });
      if (kind === "Role" && namespace === undefined) add({ id: "no-namespace", severity: "low", title: "No namespace on this Role", detail: "It goes into whatever namespace kubectl is set to when you apply it. Write the namespace in the file." });
      roles.push({ kind, name, namespace, line, rules: ruleNodes.map(readRule), aggregated, nodes: ruleNodes });
    } else {
      const ref = child(n, "roleRef");
      const refLine = n.kind === "map" ? n.entries.find((e) => e.key === "roleRef")?.line || undefined : undefined;
      bindings.push({
        kind,
        name,
        namespace: kind === "RoleBinding" ? namespace : undefined,
        line,
        ref: { kind: text(child(ref, "kind")) ?? "", name: text(child(ref, "name")) ?? "", apiGroup: text(child(ref, "apiGroup")), line: refLine },
        subjects: items(child(n, "subjects")).map((s) => ({ kind: text(child(s, "kind")) ?? "", name: text(child(s, "name")) ?? "", namespace: text(child(s, "namespace")), apiGroup: text(child(s, "apiGroup")), line: lineOf(s) })),
      });
    }
  }
  if (roles.length + bindings.length === 0)
    return { error: `No Role, ClusterRole, RoleBinding or ClusterRoleBinding in this text.${skipped.length ? ` It has ${andList(skipped.slice(0, 4))}.` : ""}` };

  for (const role of roles) {
    role.rules.forEach((rule, i) => {
      const add: Add = (f) => findings.push({ line: rule.line, ...f, object: `${role.kind}/${role.name}` });
      checkShape(role, rule, role.nodes[i], add);
      checkNames(role, rule, add);
      checkResourceNames(rule, add);
      checkRisks(role, rule, add);
    });
  }
  for (const b of bindings) checkBinding(b, roles, accounts, (f) => findings.push({ line: b.line, ...f, object: `${b.kind}/${b.name}` }));

  const roleViews = roles.map((role): RoleView => {
    const users = bindings.filter((b) => b.ref.kind === role.kind && b.ref.name === role.name && (role.kind === "ClusterRole" || b.namespace === role.namespace));
    const scope =
      role.kind === "Role"
        ? `In ${role.namespace ? `namespace ${role.namespace}` : "the namespace it is applied to"}${users.length ? "" : ". Nothing in this paste binds it, so on its own it grants nobody anything"}`
        : users.some((b) => b.kind === "ClusterRoleBinding")
          ? "In every namespace, through a ClusterRoleBinding"
          : users.length
            ? `In ${andList([...new Set(users.map((b) => (b.namespace ? `namespace ${b.namespace}` : "the RoleBinding's namespace")))])}, through a RoleBinding`
            : "Wherever it is bound. Nothing in this paste binds it, so on its own it grants nobody anything";
    return {
      kind: role.kind,
      name: role.name,
      namespace: role.namespace,
      line: role.line,
      scope: `${scope}.`,
      rules: role.aggregated && role.rules.length === 0 ? [{ text: "Collects its rules from other ClusterRoles, by label (aggregationRule)." }] : role.rules.map((r) => ({ line: r.line, text: describeRule(r) })),
    };
  });
  const bindingViews = bindings.map((b): BindingView => {
    const who = b.subjects.length ? andList(b.subjects.map((s) => subjectText(s, b.namespace))) : "nobody";
    const where = b.kind === "ClusterRoleBinding" ? "in every namespace" : `in ${b.namespace ? `namespace ${b.namespace}` : "the namespace it is applied to"}`;
    return { kind: b.kind, name: b.name, line: b.line, text: `Gives ${who} the ${b.ref.kind || "role"} ${b.ref.name || "(no name)"} ${where}.` };
  });

  // One finding per problem: a rule repeated word for word is not listed twice on the same line.
  const seen = new Set<string>();
  const unique = findings.filter((f) => {
    const key = JSON.stringify([f.id, f.line, f.object, f.title]);
    return !seen.has(key) && seen.add(key);
  });
  unique.sort((a, b) => ORDER[a.severity] - ORDER[b.severity] || (a.line ?? 0) - (b.line ?? 0));
  return { roles: roleViews, bindings: bindingViews, accounts: accounts.length, skipped, findings: unique, warnings };
}
