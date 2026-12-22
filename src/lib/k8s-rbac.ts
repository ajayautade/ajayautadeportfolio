/**
 * Kubernetes RBAC: builds Roles and bindings from a list of permissions, reads the API server's
 * "Forbidden" message back into the missing rule, and gives the `kubectl auth can-i` commands to test it.
 * The checker for pasted RBAC YAML is in k8s-rbac-check.ts.
 *
 * Sources, read on 2026-12-22 (Kubernetes 1.38):
 * - RBAC reference: https://kubernetes.io/docs/reference/access-authn-authz/rbac/
 * - Message format: forbiddenMessage() in apiserver/pkg/endpoints/handlers/responsewriters/errors.go
 *   and NewForbidden() in apimachinery/pkg/api/errors/errors.go
 * - can-i arguments: kubectl/pkg/cmd/auth/cani.go
 */
import { K8S_RESOURCES, type K8sResource } from "./k8s-api-resources";
import { toYamlDocuments, type Plain, type PlainMap } from "./yaml";

export const RBAC_GROUP = "rbac.authorization.k8s.io";
const API_VERSION = `${RBAC_GROUP}/v1`;

export type SubjectKind = "ServiceAccount" | "User" | "Group";
export interface RbacSubject {
  kind: SubjectKind;
  name: string;
  /** ServiceAccounts only. */
  namespace: string;
}

/** One permission: verbs on one resource, or on a non-resource path such as /metrics. */
export interface Grant {
  group: string;
  /** Plural name, with the subresource if there is one: pods, pods/log. Empty for a path. */
  resource: string;
  verbs: string[];
  /** Limit to objects with these names. */
  names?: string[];
  /** Non-resource URL, for example /metrics. */
  path?: string;
}

const VERB_ORDER = ["get", "list", "watch", "create", "update", "patch", "delete", "deletecollection"];
export const sortVerbs = (verbs: Iterable<string>) =>
  [...new Set(verbs)].sort((a, b) => {
    const [x, y] = [VERB_ORDER.indexOf(a), VERB_ORDER.indexOf(b)];
    return (x < 0 ? 99 : x) - (y < 0 ? 99 : y) || a.localeCompare(b);
  });

export const splitResource = (resource: string): [base: string, sub: string | undefined] => {
  const at = resource.indexOf("/");
  return at < 0 ? [resource, undefined] : [resource.slice(0, at), resource.slice(at + 1)];
};

/** Resources that exist only for authorization checks, or come from a well-known add-on. */
const EXTRA_RESOURCES: K8sResource[] = [
  // Impersonation: https://kubernetes.io/docs/reference/access-authn-authz/user-impersonation/
  ...["users", "groups"].flatMap((name) =>
    ["", "authentication.k8s.io"].map((group) => ({ group, name, kind: "", namespaced: false, verbs: ["impersonate"], subresources: {}, shortNames: [] })),
  ),
  ...["userextras", "uids"].map((name) => ({ group: "authentication.k8s.io", name, kind: "", namespaced: false, verbs: ["impersonate"], subresources: {}, shortNames: [] })),
  { group: "certificates.k8s.io", name: "signers", kind: "", namespaced: false, verbs: ["approve", "sign", "attest"], subresources: {}, shortNames: [] },
  // metrics-server, behind kubectl top.
  { group: "metrics.k8s.io", name: "pods", kind: "PodMetrics", namespaced: true, verbs: ["get", "list"], subresources: {}, shortNames: [] },
  { group: "metrics.k8s.io", name: "nodes", kind: "NodeMetrics", namespaced: false, verbs: ["get", "list"], subresources: {}, shortNames: [] },
];
export const KNOWN_RESOURCES: K8sResource[] = [...K8S_RESOURCES, ...EXTRA_RESOURCES];

export const findResource = (group: string, resource: string): K8sResource | undefined => {
  const [base] = splitResource(resource);
  return KNOWN_RESOURCES.find((r) => r.group === group && r.name === base);
};

export const groupLabel = (group: string) => (group === "" ? "core" : group);

/* ------------------------------------------------------------------ */
/* Presets                                                             */
/* ------------------------------------------------------------------ */

export type PresetId = "read" | "logs" | "deploy" | "restart" | "exec" | "configmaps" | "secrets" | "jobs" | "nodes";

export interface Preset {
  id: PresetId;
  label: string;
  hint: string;
  /** Shown in the result when the preset is on. */
  note?: string;
  grants: Grant[];
}

const READ = ["get", "list", "watch"];
const APPLY = [...READ, "create", "update", "patch"];
const on = (group: string, resources: string[], verbs: string[]): Grant[] => resources.map((resource) => ({ group, resource, verbs }));

export const PRESETS: Preset[] = [
  {
    id: "read",
    label: "Read-only",
    hint: "workloads, Services, config and events, no Secrets",
    note: "Kubernetes ships a ClusterRole called view that does much the same, also without Secrets. Binding that one saves you maintaining your own.",
    grants: [
      ...on("", ["pods", "pods/log", "services", "endpoints", "configmaps", "events", "persistentvolumeclaims", "serviceaccounts"], READ).map((g) =>
        g.resource === "pods/log" ? { ...g, verbs: ["get"] } : g,
      ),
      ...on("apps", ["deployments", "replicasets", "statefulsets", "daemonsets"], READ),
      ...on("batch", ["jobs", "cronjobs"], READ),
      ...on("autoscaling", ["horizontalpodautoscalers"], READ),
      ...on("networking.k8s.io", ["ingresses", "networkpolicies"], READ),
      ...on("policy", ["poddisruptionbudgets"], READ),
      ...on("discovery.k8s.io", ["endpointslices"], READ),
    ],
  },
  { id: "logs", label: "View logs", hint: "kubectl logs", grants: [...on("", ["pods"], READ), ...on("", ["pods/log"], ["get"])] },
  {
    id: "deploy",
    label: "Deploy from CI",
    hint: "kubectl apply and rollout status, no delete, no Secrets",
    note: "Deploying is powerful by nature: whoever can create a workload can mount any Secret in the namespace and run as any ServiceAccount in it. Helm also needs access to Secrets, because it stores its releases there by default.",
    grants: [
      ...on("apps", ["deployments", "statefulsets", "daemonsets"], APPLY),
      ...on("apps", ["replicasets"], READ),
      ...on("batch", ["jobs", "cronjobs"], APPLY),
      ...on("", ["services", "configmaps"], APPLY),
      ...on("networking.k8s.io", ["ingresses"], APPLY),
      ...on("", ["pods"], READ),
    ],
  },
  {
    id: "restart",
    label: "Restart and scale",
    hint: "kubectl rollout restart, kubectl scale",
    note: "kubectl rollout restart patches the pod template, so it needs patch on the workload itself. That also allows changing its image.",
    grants: [
      ...on("apps", ["deployments", "statefulsets"], [...READ, "patch"]),
      ...on("apps", ["deployments/scale", "statefulsets/scale"], ["get", "update", "patch"]),
    ],
  },
  {
    id: "exec",
    label: "Exec and port-forward",
    hint: "a shell in a running pod",
    note: "A shell in a container can read everything that container can: its environment, mounted Secrets and ServiceAccount token.",
    grants: [...on("", ["pods"], ["get", "list"]), ...on("", ["pods/exec", "pods/portforward"], ["create"])],
  },
  { id: "configmaps", label: "Manage ConfigMaps", hint: "create, change and delete", grants: on("", ["configmaps"], [...APPLY, "delete"]) },
  {
    id: "secrets",
    label: "Manage Secrets",
    hint: "includes reading every value",
    note: "list and watch return the contents of every Secret in scope, not only the names. If one known Secret is enough, remove this and add a rule with its name and get.",
    grants: on("", ["secrets"], [...APPLY, "delete"]),
  },
  {
    id: "jobs",
    label: "Run Jobs",
    hint: "start, watch and clean up",
    grants: [...on("batch", ["jobs"], [...READ, "create", "delete"]), ...on("", ["pods"], READ), ...on("", ["pods/log"], ["get"])],
  },
  {
    id: "nodes",
    label: "View nodes and usage",
    hint: "kubectl get nodes, kubectl top",
    note: "kubectl top needs metrics-server in the cluster, which serves the metrics.k8s.io group.",
    grants: [...on("", ["nodes"], READ), ...on("metrics.k8s.io", ["nodes", "pods"], ["get", "list"])],
  },
];

/** Resources offered in the picker, as "group|resource", grouped roughly by use. */
export const PICKER_RESOURCES: string[] = KNOWN_RESOURCES.filter(
  (r) => !["internal.apiserver.k8s.io", "lifecycle.k8s.io", "storagemigration.k8s.io", "authentication.k8s.io", "authorization.k8s.io"].includes(r.group) && r.kind !== "" && r.name !== "componentstatuses" && r.name !== "bindings",
)
  .flatMap((r) => [r.name, ...Object.keys(r.subresources).filter((s) => s !== "dynamic").map((s) => `${r.name}/${s}`)].map((name) => `${r.group}|${name}`))
  .sort((a, b) => a.localeCompare(b));

/** Verbs a resource or subresource supports, or null for one that is not built in. */
export function verbsFor(group: string, resource: string): string[] | null {
  const known = findResource(group, resource);
  if (!known) return null;
  const [, sub] = splitResource(resource);
  const verbs = sub === undefined ? known.verbs : known.subresources[sub];
  return verbs ? sortVerbs(verbs) : null;
}

/* ------------------------------------------------------------------ */
/* Building                                                            */
/* ------------------------------------------------------------------ */

export interface BuildInput {
  subject: RbacSubject;
  createServiceAccount: boolean;
  scope: "namespace" | "cluster";
  namespace: string;
  roleName: string;
  grants: Grant[];
}

export interface PolicyRule {
  apiGroups?: string[];
  resources?: string[];
  resourceNames?: string[];
  nonResourceURLs?: string[];
  verbs: string[];
}

export interface BuildOutput {
  yaml: string;
  /** What gets created, for the summary. */
  objects: string[];
  commands: string;
  notes: string[];
}

const DNS_LABEL = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/;
const DNS_SUBDOMAIN = /^(?=.{1,253}$)[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*$/;

/** Merges grants for the same resource, then puts resources with equal verbs in one rule. */
export function toRules(grants: Grant[]): PolicyRule[] {
  const merged = new Map<string, { group: string; resource: string; path?: string; names: string[]; verbs: Set<string> }>();
  for (const g of grants) {
    const names = [...new Set(g.names ?? [])].sort();
    const key = JSON.stringify([g.group, g.resource, g.path ?? "", names]);
    const row = merged.get(key) ?? { group: g.group, resource: g.resource, path: g.path, names, verbs: new Set<string>() };
    g.verbs.forEach((v) => row.verbs.add(v));
    merged.set(key, row);
  }
  const rules = new Map<string, PolicyRule>();
  for (const row of merged.values()) {
    const verbs = sortVerbs(row.verbs);
    if (verbs.length === 0) continue;
    const key = JSON.stringify([row.path !== undefined, row.group, row.names, verbs]);
    const rule = rules.get(key);
    if (row.path !== undefined) {
      if (rule) rule.nonResourceURLs!.push(row.path);
      else rules.set(key, { nonResourceURLs: [row.path], verbs });
    } else if (rule) rule.resources!.push(row.resource);
    else rules.set(key, { apiGroups: [row.group], resources: [row.resource], ...(row.names.length ? { resourceNames: row.names } : {}), verbs });
  }
  return [...rules.values()];
}

const ruleToPlain = (r: PolicyRule): PlainMap => {
  const out: PlainMap = {};
  for (const key of ["apiGroups", "resources", "resourceNames", "nonResourceURLs", "verbs"] as const) if (r[key]) out[key] = r[key] as Plain;
  return out;
};

/** Writes the lists inside rules on one line, as the Kubernetes docs do: verbs: ["get", "list"]. */
const inlineRuleLists = (yaml: string) =>
  yaml.replace(/^([ -] (?:apiGroups|resources|resourceNames|nonResourceURLs|verbs):)\n((?: {2}- .*\n?)+)/gm, (_, head: string, list: string) => {
    const values = list.trimEnd().split("\n").map((line) => line.slice(4));
    return `${head} [${values.map((v) => (v.startsWith('"') ? v : `"${v}"`)).join(", ")}]${list.endsWith("\n") ? "\n" : ""}`;
  });

/** Quotes an argument for a POSIX shell when it holds anything unusual. */
export const shellQuote = (s: string) => (/^[A-Za-z0-9_@%+=:,./-]+$/.test(s) ? s : `'${s.replace(/'/g, `'\\''`)}'`);

/** The flags that make kubectl act as the subject. Impersonating a group needs a user name too. */
export function impersonationFlags(subject: RbacSubject): string {
  if (subject.kind === "ServiceAccount") return `--as=${shellQuote(`system:serviceaccount:${subject.namespace}:${subject.name}`)}`;
  if (subject.kind === "User") return `--as=${shellQuote(subject.name)}`;
  return `--as=test-user --as-group=${shellQuote(subject.name)}`;
}

export function canICommand(grant: Grant, verb: string, flags: string, namespace: string | undefined): string {
  if (grant.path !== undefined) return `kubectl auth can-i ${verb} ${shellQuote(grant.path)} ${flags}`;
  const [base, sub] = splitResource(grant.resource);
  const type = grant.group === "" ? base : `${base}.${grant.group}`;
  const target = grant.names?.length ? `${type}/${grant.names[0]}` : type;
  return ["kubectl auth can-i", shellQuote(verb), shellQuote(target), sub ? `--subresource=${sub}` : "", namespace ? `-n ${namespace}` : "-A", flags].filter(Boolean).join(" ");
}

/** Above this many checks the list is cut to one per resource. */
const MAX_COMMANDS = 24;

const isClusterScoped = (g: Grant) => g.path !== undefined || findResource(g.group, g.resource)?.namespaced === false;

export function buildRbac(input: BuildInput): BuildOutput | { errors: string[] } {
  const errors: string[] = [];
  const subject = { ...input.subject, name: input.subject.name.trim(), namespace: input.subject.namespace.trim() };
  const namespace = input.namespace.trim();
  const roleName = input.roleName.trim();

  if (!subject.name) errors.push(`Enter the ${subject.kind === "ServiceAccount" ? "ServiceAccount" : subject.kind.toLowerCase()} name.`);
  else if (subject.kind === "ServiceAccount" && !DNS_SUBDOMAIN.test(subject.name))
    errors.push("A ServiceAccount name can hold lower-case letters, digits, - and ., and starts and ends with a letter or digit.");
  if (subject.kind === "ServiceAccount" && !DNS_LABEL.test(subject.namespace)) errors.push("Enter the namespace the ServiceAccount lives in: lower-case letters, digits and -, 63 characters at most.");
  if (input.scope === "namespace" && !DNS_LABEL.test(namespace)) errors.push("Enter the namespace to grant access in: lower-case letters, digits and -, 63 characters at most.");
  if (!roleName) errors.push("Enter a name for the role.");
  else if (/[/%]/.test(roleName) || roleName === "." || roleName === "..") errors.push("A role name cannot hold / or %, or be . or ...");
  for (const g of input.grants) {
    const label = g.path ?? g.resource;
    if (g.path !== undefined && !g.path.startsWith("/")) errors.push(`${label} is not a path. Non-resource URLs start with /.`);
    if (g.path === undefined && !g.resource) errors.push("One of the added rules has no resource.");
    else if (g.verbs.length === 0) errors.push(`Pick at least one verb for ${label}.`);
  }
  const grants = input.grants.filter((g) => g.verbs.length > 0);
  if (input.grants.length === 0) errors.push("Pick at least one permission.");
  if (errors.length) return { errors: [...new Set(errors)] };

  const notes: string[] = [];
  const cluster = input.scope === "cluster";
  const forCluster = cluster ? grants : grants.filter(isClusterScoped);
  const forNamespace = cluster ? [] : grants.filter((g) => !isClusterScoped(g));

  const docs: Plain[] = [];
  const objects: string[] = [];
  const subjectRef: PlainMap =
    subject.kind === "ServiceAccount"
      ? { kind: "ServiceAccount", name: subject.name, namespace: subject.namespace }
      : { kind: subject.kind, name: subject.name, apiGroup: RBAC_GROUP };
  const add = (kind: string, metadata: PlainMap, rest: PlainMap, apiVersion = API_VERSION) => {
    docs.push({ apiVersion, kind, metadata, ...rest });
    objects.push(`${kind} ${metadata.name}`);
  };

  if (subject.kind === "ServiceAccount" && input.createServiceAccount) add("ServiceAccount", { name: subject.name, namespace: subject.namespace }, {}, "v1");
  if (forNamespace.length) {
    add("Role", { name: roleName, namespace }, { rules: toRules(forNamespace).map(ruleToPlain) });
    add("RoleBinding", { name: roleName, namespace }, { subjects: [subjectRef], roleRef: { apiGroup: RBAC_GROUP, kind: "Role", name: roleName } });
  }
  if (forCluster.length) {
    const name = cluster || forNamespace.length === 0 ? roleName : `${roleName}-cluster`;
    add("ClusterRole", { name }, { rules: toRules(forCluster).map(ruleToPlain) });
    add("ClusterRoleBinding", { name }, { subjects: [subjectRef], roleRef: { apiGroup: RBAC_GROUP, kind: "ClusterRole", name } });
    if (!cluster) {
      const names = [...new Set(forCluster.map((g) => g.path ?? g.resource))].join(", ");
      notes.push(`Not in any namespace, so a Role cannot grant it: ${names}. That part is a ClusterRole with a ClusterRoleBinding.`);
    }
  }
  if (cluster && grants.some((g) => !isClusterScoped(g))) notes.push("This applies in every namespace, including kube-system and any namespace created later. Choose one namespace if that is all the subject needs.");
  if (subject.kind === "ServiceAccount" && subject.name === "default") notes.push("Every pod in the namespace that does not name a ServiceAccount runs as default, so all of them get these permissions. A ServiceAccount of its own is safer.");
  if (subject.kind !== "ServiceAccount") notes.push(`Kubernetes has no ${subject.kind} object to create. The name must match exactly what your cluster's authentication reports, upper and lower case included.`);

  const flags = impersonationFlags(subject);
  const checks = [
    ...forNamespace.map((g) => ({ g, ns: namespace })),
    // -A asks about every namespace, and is also right for resources that have none.
    ...forCluster.map((g) => ({ g, ns: undefined })),
  ];
  const seen = new Set<string>();
  const unique = (list: string[]) => list.filter((c) => !seen.has(c) && seen.add(c));
  const all = unique(checks.flatMap(({ g, ns }) => sortVerbs(g.verbs).map((v) => canICommand(g, v, flags, ns))));
  let lines = all;
  let heading = "# Each of these should print yes";
  if (all.length > MAX_COMMANDS) {
    seen.clear();
    const merged = new Map<string, { g: Grant; ns: string | undefined; verbs: string[] }>();
    for (const c of checks) {
      const key = `${c.ns}|${c.g.group}|${c.g.resource}|${c.g.path}|${c.g.names?.join()}`;
      const row = merged.get(key) ?? { ...c, verbs: [] };
      row.verbs.push(...c.g.verbs);
      merged.set(key, row);
    }
    lines = unique([...merged.values()].map(({ g, ns, verbs }) => canICommand(g, sortVerbs(verbs).at(-1)!, flags, ns)));
    heading = "# One check per resource. Each should print yes";
  }
  const listNs = cluster ? "" : ` -n ${namespace}`;
  const grantsSecrets = grants.some((g) => g.group === "" && (g.resource === "secrets" || g.resource === "*") && g.verbs.some((v) => v === "list" || v === "*"));
  const commands = [
    "kubectl apply -f rbac.yaml",
    "",
    heading,
    ...lines,
    ...(grantsSecrets ? [] : ["", "# This one should print no, unless another binding allows it", canICommand({ group: "", resource: "secrets", verbs: ["list"] }, "list", flags, cluster ? undefined : namespace)]),
    "",
    "# Everything the subject can do, other bindings included",
    `kubectl auth can-i --list${listNs} ${flags}`,
  ].join("\n");

  return { yaml: inlineRuleLists(toYamlDocuments(docs)).trimEnd(), objects, commands, notes };
}

/* ------------------------------------------------------------------ */
/* Reading a Forbidden message                                         */
/* ------------------------------------------------------------------ */

export interface ForbiddenRequest {
  user: string;
  subject: RbacSubject;
  verb: string;
  group: string;
  resource: string;
  /** Set when the request named one object. */
  name?: string;
  /** Undefined at the cluster scope. */
  namespace?: string;
  path?: string;
}

export interface ForbiddenResult {
  requests: ForbiddenRequest[];
  notes: string[];
}

/** User name in a message → the subject to bind. ServiceAccounts appear as system:serviceaccount:NAMESPACE:NAME. */
export function subjectFromUser(user: string): RbacSubject {
  const sa = user.match(/^system:serviceaccount:([^:]+):([^:]+)$/);
  return sa ? { kind: "ServiceAccount", namespace: sa[1], name: sa[2] } : { kind: "User", namespace: "", name: user };
}

const NAME_PREFIX = String.raw`(?:[a-z0-9.-]+ (?:"([^"]+)" )?is forbidden: )?`;
const REQUEST_RE = new RegExp(`${NAME_PREFIX}User "([^"]*)" cannot (\\S+) resource "([^"]+)" in API group "([^"]*)" (?:in the namespace "([^"]+)"|(at the cluster scope))`, "g");
const PATH_RE = /User "([^"]*)" cannot (\S+) path "([^"]+)"/g;

/** Forbidden messages that RBAC rules on the denied resource will not fix. */
const OTHER_CAUSES: { test: RegExp; text: string }[] = [
  {
    test: /attempting to grant RBAC permissions not currently held/,
    text: "This is the escalation guard, not a missing rule on the role you are applying. Whoever runs kubectl may only create a Role or binding that grants what they already have themselves. Have someone with those permissions apply it, for example a cluster admin.",
  },
  { test: /exceeded quota|must specify limits|must specify requests/, text: "This was refused by a ResourceQuota, not by RBAC. Look at kubectl describe resourcequota in that namespace." },
  { test: /violates PodSecurity/, text: "This was refused by Pod Security admission, not by RBAC. The message lists the securityContext fields to change." },
  { test: /admission webhook/, text: "This was refused by an admission webhook, not by RBAC. The webhook's name in the message tells you which policy tool to look at." },
  {
    test: /must be logged in to the server|\bUnauthorized\b/,
    text: "Unauthorized means the API server did not accept the credentials at all, so no Role will help. Check the kubeconfig and token; on EKS, check that the IAM identity has an access entry.",
  },
];

export function parseForbidden(input: string): ForbiddenResult | { error: string } {
  const text = input
    .replace(/\\"/g, '"')
    .replace(/[“”]/g, '"')
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();
  if (!text) return { error: "Paste the whole message, starting with Error from server (Forbidden)." };

  const requests: ForbiddenRequest[] = [];
  const seen = new Set<string>();
  const push = (r: ForbiddenRequest) => {
    const key = JSON.stringify([r.user, r.verb, r.group, r.resource, r.name, r.namespace, r.path]);
    if (!seen.has(key)) requests.push(r);
    seen.add(key);
  };
  for (const m of text.matchAll(REQUEST_RE))
    push({ user: m[2], subject: subjectFromUser(m[2]), verb: m[3], resource: m[4], group: m[5], name: m[1], namespace: m[6] });
  for (const m of text.matchAll(PATH_RE)) push({ user: m[1], subject: subjectFromUser(m[1]), verb: m[2], group: "", resource: "", path: m[3] });

  const other = OTHER_CAUSES.filter((c) => c.test.test(text)).map((c) => c.text);
  if (requests.length === 0) {
    if (other.length) return { error: other[0] };
    return {
      error: /forbidden/i.test(text)
        ? 'This is a Forbidden message, but the part with the missing rule is not in it. Paste the whole text, including User "..." cannot VERB resource "..." in API group "...".'
        : 'This does not look like a Forbidden message. It should contain User "..." cannot VERB resource "..." in API group "...".',
    };
  }

  const notes = [...other];
  const user = requests[0].user;
  const missing = [...text.matchAll(/((?:cluster)?role)\.rbac\.authorization\.k8s\.io "([^"]+)" not found/g)];
  for (const name of new Set(missing.map((m) => `${m[1] === "role" ? "Role" : "ClusterRole"} ${m[2]}`)))
    notes.push(`The message also says ${name} was not found: a binding for this subject points at a role that does not exist. Fixing that name may be all you need.`);
  if (user === "system:anonymous") notes.push("The request arrived with no valid credentials (system:anonymous). Fix the login or token instead of granting this: a rule for system:anonymous would be open to everyone who can reach the API server.");
  else if (user.startsWith("system:node:")) notes.push("This is a node's kubelet. Nodes get their access from the Node authorizer, so check how the node registered before you add RBAC rules for it.");
  else if (/^arn:aws/.test(user)) notes.push("This is an IAM identity on EKS. For a role, the last part of the name is the session and can change on each login, so give the access entry a Kubernetes group and bind that Group.");
  const mine = requests.filter((r) => r.user === user);
  if (mine.some((r) => r.namespace === undefined && !r.path && findResource(r.group, r.resource)?.namespaced))
    notes.push("The request covered every namespace (for example kubectl get -A, or a controller not limited to one namespace). If one namespace is enough, change the request and choose One namespace here.");
  if (mine.some((r) => r.verb === "list" || r.verb === "watch")) notes.push("Controllers and operators usually need get, list and watch together. If this came from one, expect watch to be refused next.");
  return { requests, notes };
}

export interface ForbiddenFill {
  subject: RbacSubject;
  scope: "namespace" | "cluster";
  namespace: string;
  roleName: string;
  grants: Grant[];
  /** Requests that need a separate role: another user or another namespace. */
  left: string[];
}

export const describeRequest = (r: ForbiddenRequest) =>
  r.path ? `${r.verb} ${r.path}` : `${r.verb} ${r.resource}${r.group ? ` (${r.group})` : ""}${r.namespace ? ` in ${r.namespace}` : " at the cluster scope"}`;

/** Turns the parsed message into generator input: the first subject, in the first namespace. */
export function fillFromForbidden({ requests }: ForbiddenResult): ForbiddenFill {
  const first = requests[0];
  const mine = requests.filter((r) => r.user === first.user);
  const everywhere = mine.some((r) => r.namespace === undefined && !r.path && findResource(r.group, r.resource)?.namespaced !== false);
  const namespace = mine.find((r) => r.namespace)?.namespace ?? "";
  const cluster = everywhere || !namespace;
  const used = mine.filter((r) => cluster || r.namespace === undefined || r.namespace === namespace);
  const slug = `${first.subject.name}-${splitResource(first.resource)[0] || "paths"}`.toLowerCase().replace(/[^a-z0-9.-]+/g, "-").replace(/^[-.]+|[-.]+$/g, "");
  return {
    subject: first.subject,
    scope: cluster ? "cluster" : "namespace",
    namespace,
    roleName: slug.length > 60 ? slug.slice(-60).replace(/^[-.]+/, "") : slug,
    grants: used.map((r) => ({ group: r.group, resource: r.resource, verbs: [r.verb], ...(r.path ? { path: r.path } : {}) })),
    left: requests.filter((r) => !used.includes(r)).map((r) => `${r.user}: ${describeRequest(r)}`),
  };
}
