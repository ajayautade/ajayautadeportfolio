import { describe, expect, it } from "vitest";
import { checkRbac, type RbacCheck } from "./k8s-rbac-check";

const run = (yaml: string): RbacCheck => {
  const out = checkRbac(yaml);
  if ("error" in out) throw new Error(out.error);
  return out;
};
const ids = (yaml: string) => run(yaml).findings.map((f) => f.id);
const role = (rules: string, kind = "Role") => `apiVersion: rbac.authorization.k8s.io/v1
kind: ${kind}
metadata:
  name: r
${kind === "Role" ? "  namespace: shop\n" : ""}rules:
${rules}`;
const rule = (groups: string, resources: string, verbs: string, extra = "") => `- apiGroups: [${groups}]\n  resources: [${resources}]\n  verbs: [${verbs}]\n${extra}`;

describe("checkRbac: plain English", () => {
  it("describes rules, scope and bindings", () => {
    const out = run(`${role(rule('""', '"pods", "pods/log"', '"get", "list"'))}
---
apiVersion: rbac.authorization.k8s.io/v1
kind: RoleBinding
metadata: {name: b, namespace: shop}
subjects:
- kind: ServiceAccount
  name: ci
roleRef: {apiGroup: rbac.authorization.k8s.io, kind: Role, name: r}`);
    expect(out.findings).toEqual([]);
    expect(out.roles[0]).toMatchObject({ scope: "In namespace shop.", rules: [{ line: 7, text: "Read (get, list) pods and pod logs in the core API group." }] });
    expect(out.bindings[0].text).toBe("Gives ServiceAccount ci (namespace shop) the Role r in namespace shop.");
  });

  it("reads kubectl -o json and List output", () => {
    const json = JSON.stringify({ kind: "List", items: [{ apiVersion: "rbac.authorization.k8s.io/v1", kind: "ClusterRole", metadata: { name: "x" }, rules: [{ apiGroups: ["*"], resources: ["*"], verbs: ["*"] }] }] }, null, 2);
    expect(ids(json)).toEqual(["full-control"]);
  });
});

describe("checkRbac: mistakes", () => {
  it("finds the wrong API group, but not when another group in the rule is right", () => {
    const out = run(role(rule('""', '"pods", "deployments"', '"get"')));
    expect(out.findings[0]).toMatchObject({ id: "wrong-group", severity: "high" });
    expect(out.findings[0].fix).toContain('apiGroups: ["apps"]\n  resources: ["deployments"]');
    expect(ids(role(rule('"", "apps"', '"pods", "deployments"', '"get"')))).toEqual([]);
    expect(ids(role(rule('"extensions"', '"ingresses"', '"get"')))).toEqual(["wrong-group"]);
  });

  it("leaves custom resources alone", () => {
    expect(ids(role(rule('"serving.knative.dev"', '"services", "routes"', '"get"')))).toEqual([]);
    expect(ids(role(rule('"example.com"', '"widgets"', '"get"')))).toEqual([]);
  });

  it("finds singular names, missing subresources and patterns that match nothing", () => {
    expect(run(role(rule('""', '"pod"', '"get"'))).findings[0]).toMatchObject({ id: "unknown-resource", fix: 'resources: ["pods"]' });
    expect(run(role(rule('""', '"pods/logs"', '"get"'))).findings[0]).toMatchObject({ id: "unknown-subresource", fix: 'resources: ["pods/log"]' });
    expect(ids(role(rule('""', '"pods/*"', '"get"')))).toEqual(["bad-glob"]);
  });

  it("finds groups with a version, HTTP verbs and verbs in the wrong case", () => {
    expect(ids(role(rule('"apps/v1"', '"deployments"', '"get"')))).toContain("bad-group");
    expect(ids(role(rule('"v1"', '"pods"', '"get"')))).toContain("bad-group");
    expect(ids(role(rule('""', '"pods"', '"Get", "post"'))).filter((i) => i === "unknown-verb")).toHaveLength(2);
  });

  it("explains resourceNames with create and list", () => {
    const names = '  resourceNames: ["app"]\n';
    expect(ids(role(rule('""', '"configmaps"', '"create", "get"', names)))).toEqual(["names-create"]);
    expect(ids(role(rule('""', '"configmaps"', '"list"', names)))).toEqual(["names-list"]);
    expect(ids(role(rule('""', '"configmaps"', '"get", "update"', names)))).toEqual([]);
    // Allowed on a subresource.
    expect(ids(role(rule('""', '"pods/exec"', '"create"', names)))).toEqual(["exec"]);
  });

  it("finds cluster-scoped resources in a Role, with the namespaces exception", () => {
    expect(ids(role(rule('""', '"nodes"', '"get"')))).toEqual(["cluster-scoped-in-role"]);
    expect(ids(role(rule('""', '"namespaces"', '"get"')))).toEqual([]);
    expect(ids(role(rule('""', '"namespaces"', '"get", "list"')))).toEqual(["cluster-scoped-in-role"]);
    expect(ids(role(rule('""', '"nodes"', '"get"'), "ClusterRole"))).toEqual([]);
  });

  it("finds rules the API server rejects", () => {
    expect(ids(role("- resources: [pods]\n  verbs: [get]\n"))).toEqual(["no-groups"]);
    expect(ids(role('- apiGroups: [""]\n  resources: [pods]\n'))).toEqual(["no-verbs"]);
    expect(ids(role("- nonResourceURLs: [/metrics]\n  verbs: [get]\n"))).toEqual(["urls-in-role"]);
    expect(ids(role('- apiGroups: [""]\n  resources: pods\n  verbs: [get]\n'))).toEqual(["not-a-list"]);
    expect(ids(role('- apiGroup: [""]\n  resources: [pods]\n  verbs: [get]\n'))).toEqual(expect.arrayContaining(["unknown-field", "no-groups"]));
  });

  it("finds exec without create and verbs a subresource never takes", () => {
    expect(ids(role(rule('""', '"pods/exec"', '"get"')))).toEqual(["exec-needs-create", "exec"]);
    expect(ids(role(rule('""', '"pods/log"', '"list"')))).toEqual(["verb-mismatch"]);
  });

  it("reports lines it could not read", () => {
    expect(run(role(rule('""', '"pods"', '"get"')) + "    stray\n  badkey:value\n").warnings).toHaveLength(1);
  });
});

describe("checkRbac: risks", () => {
  const cluster = (r: string) => ids(role(r, "ClusterRole"));
  it("flags the escalation paths in the good practices guide", () => {
    expect(cluster(rule('""', '"secrets"', '"list"'))).toEqual(["secrets-list"]);
    expect(cluster(rule('""', '"secrets"', '"get"', '  resourceNames: ["a"]\n'))).toEqual([]);
    expect(cluster(rule('""', '"nodes/proxy"', '"get"'))).toEqual(["nodes-proxy"]);
    expect(cluster(rule('""', '"serviceaccounts/token"', '"create"'))).toEqual(["sa-token"]);
    expect(cluster(rule('""', '"pods"', '"create"'))).toEqual(["workloads"]);
    expect(cluster(rule('""', '"persistentvolumes"', '"create"'))).toEqual(["pv"]);
    expect(cluster(rule('""', '"users", "groups"', '"impersonate"'))).toEqual(["impersonate"]);
    expect(cluster(rule('"rbac.authorization.k8s.io"', '"clusterroles"', '"bind", "escalate"')).sort()).toEqual(["bind", "escalate"]);
    expect(cluster(rule('"admissionregistration.k8s.io"', '"mutatingwebhookconfigurations"', '"update"'))).toEqual(["webhooks"]);
    expect(cluster(rule('"certificates.k8s.io"', '"certificatesigningrequests/approval"', '"update"'))).toEqual(["csr"]);
    expect(cluster(rule('""', '"namespaces"', '"patch"'))).toEqual(["namespace-labels"]);
  });

  it("does not call a read-only wildcard harmless", () => {
    const f = run(role(rule('"*"', '"*"', '"get", "list"'), "ClusterRole")).findings;
    expect(f).toHaveLength(1);
    expect(f[0].detail).toContain("every Secret");
    expect(f[0].detail).toContain("nodes/proxy");
  });
});

describe("checkRbac: bindings", () => {
  const binding = (over: { kind?: string; ns?: string; ref?: string; subject?: string }) => `apiVersion: rbac.authorization.k8s.io/v1
kind: ${over.kind ?? "RoleBinding"}
metadata:
  name: b
${over.kind === "ClusterRoleBinding" ? "" : `  namespace: ${over.ns ?? "shop"}\n`}subjects:
- ${over.subject ?? "kind: User\n  name: jane\n  apiGroup: rbac.authorization.k8s.io"}
roleRef:
  apiGroup: rbac.authorization.k8s.io
  ${over.ref ?? "kind: Role\n  name: r"}
`;
  const r = role(rule('""', '"pods"', '"get"'));

  it("finds a Role in another namespace, or not in the paste", () => {
    expect(ids(`${r}---\n${binding({ ns: "other" })}`)).toEqual(["role-namespace"]);
    expect(ids(binding({}))).toEqual(["role-missing"]);
    expect(ids(`${r}---\n${binding({})}`)).toEqual([]);
    expect(ids(binding({ ref: "kind: Role\n  name: view" }))).toEqual(["role-kind"]);
    expect(ids(binding({ ref: "kind: ClusterRole\n  name: view" }))).toEqual([]);
  });

  it("flags cluster-admin and open groups", () => {
    const admin = "kind: ClusterRole\n  name: cluster-admin";
    expect(ids(binding({ kind: "ClusterRoleBinding", ref: admin }))).toEqual(["cluster-admin"]);
    const group = (name: string) => `kind: Group\n  name: ${name}\n  apiGroup: rbac.authorization.k8s.io`;
    const view = "kind: ClusterRole\n  name: view";
    expect(ids(binding({ kind: "ClusterRoleBinding", ref: view, subject: group("system:authenticated") }))).toEqual(["all-users"]);
    expect(ids(binding({ kind: "ClusterRoleBinding", ref: view, subject: group("system:unauthenticated") }))).toEqual(["public"]);
    expect(ids(binding({ kind: "ClusterRoleBinding", ref: "kind: ClusterRole\n  name: system:discovery", subject: group("system:authenticated") }))).toEqual([]);
  });

  it("finds bindings the API server rejects", () => {
    expect(ids(binding({ kind: "ClusterRoleBinding" }))).toEqual(["ref-kind"]);
    expect(ids(binding({ kind: "ClusterRoleBinding", ref: "kind: ClusterRole\n  name: view", subject: "kind: ServiceAccount\n  name: ci" }))).toEqual(["subject-namespace"]);
  });

  it("notices a RoleBinding that drops the cluster-scoped part of a ClusterRole", () => {
    expect(ids(`${role(rule('""', '"pods", "nodes"', '"get"'), "ClusterRole")}---\n${binding({ ref: "kind: ClusterRole\n  name: r" })}`)).toEqual(["cluster-scoped-rolebinding"]);
  });

  it("notices a ServiceAccount in another namespace", () => {
    const sa = "apiVersion: v1\nkind: ServiceAccount\nmetadata:\n  name: ci\n  namespace: ops\n---\n";
    expect(ids(`${sa}${r}---\n${binding({ subject: "kind: ServiceAccount\n  name: ci" })}`)).toEqual(["sa-namespace"]);
  });
});

describe("checkRbac: input it cannot use", () => {
  it("explains itself", () => {
    const err = (s: string) => (checkRbac(s) as { error?: string }).error ?? "";
    expect(err("")).toContain("Paste a Role");
    expect(err("kind: Deployment\nmetadata:\n  name: x")).toContain("It has Deployment/x");
    expect(err("{bad")).toContain("does not parse");
    expect(err("hello")).toContain("not a Kubernetes object");
    expect(err("rules:\n- verbs: [get]")).toContain("no kind");
    expect(err("kind: Role\nmetadata:\n\tname: x")).toContain("tab");
  });
});
