import { describe, expect, it } from "vitest";
import { K8S_RESOURCES } from "./k8s-api-resources";
import { buildRbac, canICommand, fillFromForbidden, findResource, parseForbidden, PICKER_RESOURCES, PRESETS, shellQuote, splitResource, toRules, verbsFor, type BuildInput } from "./k8s-rbac";
import { checkRbac } from "./k8s-rbac-check";
import { parsePlainDocuments, type PlainMap } from "./yaml";

const base: BuildInput = {
  subject: { kind: "ServiceAccount", name: "ci", namespace: "shop" },
  createServiceAccount: true,
  scope: "namespace",
  namespace: "shop",
  roleName: "ci-deployer",
  grants: PRESETS.find((p) => p.id === "deploy")!.grants,
};
const build = (over: Partial<BuildInput> = {}) => {
  const out = buildRbac({ ...base, ...over });
  if ("errors" in out) throw new Error(out.errors.join("; "));
  return out;
};
const docs = (yaml: string) => {
  const out = parsePlainDocuments(yaml);
  if ("error" in out) throw new Error(out.error);
  return out.docs as PlainMap[];
};

describe("resource table", () => {
  it("has the right group and scope for the usual resources", () => {
    const at = (group: string, name: string) => findResource(group, name)?.namespaced;
    expect(at("", "pods/log")).toBe(true);
    expect(at("apps", "deployments/scale")).toBe(true);
    expect(at("batch", "cronjobs")).toBe(true);
    expect(at("networking.k8s.io", "ingresses")).toBe(true);
    expect(at("", "nodes")).toBe(false);
    expect(at("", "persistentvolumes")).toBe(false);
    expect(at("storage.k8s.io", "storageclasses")).toBe(false);
    expect(findResource("", "deployments")).toBeUndefined();
  });

  it("knows which verbs subresources take", () => {
    expect(verbsFor("", "pods/log")).toEqual(["get"]);
    expect(verbsFor("", "pods/exec")).toEqual(["get", "create"]);
    expect(verbsFor("apps", "deployments/scale")).toEqual(["get", "update", "patch"]);
    expect(verbsFor("", "serviceaccounts/token")).toEqual(["create"]);
    expect(verbsFor("example.com", "widgets")).toBeNull();
  });

  it("lists each resource once per group", () => {
    const keys = K8S_RESOURCES.map((r) => `${r.group}|${r.name}`);
    expect(new Set(keys).size).toBe(keys.length);
    for (const item of PICKER_RESOURCES) {
      const [group, resource] = item.split("|");
      expect(verbsFor(group, resource)?.length, item).toBeGreaterThan(0);
    }
  });
});

describe("presets", () => {
  it("only use resources and verbs that exist", () => {
    for (const p of PRESETS)
      for (const g of p.grants) {
        const verbs = verbsFor(g.group, g.resource);
        expect(verbs, `${p.id} ${g.resource}`).not.toBeNull();
        for (const v of g.verbs) expect(verbs, `${p.id} ${g.resource} ${v}`).toContain(v);
      }
  });

  it("read-only and deploy leave Secrets out", () => {
    for (const id of ["read", "deploy"]) expect(PRESETS.find((p) => p.id === id)!.grants.some((g) => splitResource(g.resource)[0] === "secrets")).toBe(false);
  });
});

describe("buildRbac", () => {
  it("writes a ServiceAccount, Role and RoleBinding that match", () => {
    const [sa, role, binding] = docs(build().yaml);
    expect(sa).toMatchObject({ apiVersion: "v1", kind: "ServiceAccount", metadata: { name: "ci", namespace: "shop" } });
    expect(role).toMatchObject({ kind: "Role", metadata: { name: "ci-deployer", namespace: "shop" } });
    expect(binding).toMatchObject({ kind: "RoleBinding", roleRef: { kind: "Role", name: "ci-deployer" }, subjects: [{ kind: "ServiceAccount", name: "ci", namespace: "shop" }] });
    expect(build().yaml).toContain('- apiGroups: ["apps"]\n  resources: ["deployments", "statefulsets", "daemonsets"]\n  verbs: [');
    expect(role.rules).toContainEqual({ apiGroups: ["apps"], resources: ["deployments", "statefulsets", "daemonsets"], verbs: ["get", "list", "watch", "create", "update", "patch"] });
  });

  it("passes its own checker with nothing to fix, for every preset and scope", () => {
    for (const p of PRESETS)
      for (const scope of ["namespace", "cluster"] as const) {
        const result = checkRbac(build({ grants: p.grants, scope }).yaml);
        if ("error" in result) throw new Error(result.error);
        expect(result.warnings).toEqual([]);
        const mistakes = result.findings.filter((f) => !["secrets-list", "exec", "workloads"].includes(f.id));
        expect(mistakes, `${p.id} ${scope}`).toEqual([]);
      }
  });

  it("puts cluster-scoped resources in a ClusterRole even for one namespace", () => {
    const out = build({ grants: PRESETS.find((p) => p.id === "nodes")!.grants });
    expect(docs(out.yaml).map((d) => d.kind)).toEqual(["ServiceAccount", "Role", "RoleBinding", "ClusterRole", "ClusterRoleBinding"]);
    expect(out.yaml).toContain("name: ci-deployer-cluster");
    expect(out.notes.join(" ")).toContain("a Role cannot grant it: nodes.");
  });

  it("writes can-i commands with the subresource flag, group and identity", () => {
    const out = build({ grants: [{ group: "", resource: "pods/log", verbs: ["get"] }, { group: "apps", resource: "deployments", verbs: ["patch"], names: ["web"] }] });
    expect(out.commands).toContain("kubectl auth can-i get pods --subresource=log -n shop --as=system:serviceaccount:shop:ci");
    expect(out.commands).toContain("kubectl auth can-i patch deployments.apps/web -n shop --as=system:serviceaccount:shop:ci");
    expect(out.commands).toContain("# This one should print no, unless another binding allows it\nkubectl auth can-i list secrets -n shop");
  });

  it("does not claim Secrets are refused when they are granted", () => {
    expect(build({ grants: PRESETS.find((p) => p.id === "secrets")!.grants }).commands).not.toContain("should print no");
  });

  it("uses --as-group for a Group, and quotes odd names", () => {
    const out = build({ subject: { kind: "Group", name: "platform team", namespace: "" } });
    expect(out.commands).toContain("--as=test-user --as-group='platform team'");
    expect(docs(out.yaml)[0].kind).toBe("Role");
    expect(shellQuote("it's")).toBe(`'it'\\''s'`);
  });

  it("asks about all namespaces for cluster scope", () => {
    const out = build({ scope: "cluster", grants: [{ group: "", resource: "pods", verbs: ["list"] }] });
    expect(out.commands).toContain("kubectl auth can-i list pods -A --as=");
    expect(docs(out.yaml).map((d) => d.kind)).toEqual(["ServiceAccount", "ClusterRole", "ClusterRoleBinding"]);
  });

  it("explains bad input", () => {
    const out = buildRbac({ ...base, namespace: "My NS", roleName: "a/b", grants: [] });
    expect("errors" in out && out.errors).toHaveLength(3);
  });

  it("merges verbs for the same resource and keeps named rules apart", () => {
    expect(
      toRules([
        { group: "", resource: "pods", verbs: ["list"] },
        { group: "", resource: "pods", verbs: ["get"] },
        { group: "", resource: "configmaps", verbs: ["get"], names: ["app"] },
      ]),
    ).toEqual([
      { apiGroups: [""], resources: ["pods"], verbs: ["get", "list"] },
      { apiGroups: [""], resources: ["configmaps"], resourceNames: ["app"], verbs: ["get"] },
    ]);
  });
});

const forbidden = (s: string) => {
  const out = parseForbidden(s);
  if ("error" in out) throw new Error(out.error);
  return out;
};

describe("parseForbidden", () => {
  it("reads a namespaced list by a ServiceAccount", () => {
    const { requests } = forbidden(
      'Error from server (Forbidden): pods is forbidden: User "system:serviceaccount:ci:deployer" cannot list resource "pods" in API group "" in the namespace "prod"',
    );
    expect(requests).toEqual([{ user: "system:serviceaccount:ci:deployer", subject: { kind: "ServiceAccount", namespace: "ci", name: "deployer" }, verb: "list", group: "", resource: "pods", name: undefined, namespace: "prod", path: undefined }]);
  });

  it("reads the object name, subresource and API group", () => {
    const { requests } = forbidden(`deployments.apps "web" is forbidden: User "jane@example.com" cannot patch resource "deployments/scale" in API group "apps" in the namespace "shop"`);
    expect(requests[0]).toMatchObject({ name: "web", resource: "deployments/scale", group: "apps", verb: "patch", subject: { kind: "User", name: "jane@example.com" } });
  });

  it("reads cluster scope, wrapped lines and escaped quotes", () => {
    const { requests, notes } = forbidden(`time=x level=error msg="pods is forbidden: User \\"system:serviceaccount:mon:prom\\" cannot list\n resource \\"pods\\" in API group \\"\\" at the cluster scope"`);
    expect(requests[0].namespace).toBeUndefined();
    expect(notes.join(" ")).toContain("every namespace");
  });

  it("reads several messages once each, and non-resource paths", () => {
    const line = 'User "a" cannot get resource "nodes" in API group "" at the cluster scope';
    expect(forbidden(`nodes "n1" is forbidden: ${line}\nnodes "n1" is forbidden: ${line}\nforbidden: User "a" cannot get path "/metrics"`).requests).toHaveLength(2);
  });

  it("spots a binding to a role that does not exist", () => {
    const { notes } = forbidden('pods is forbidden: User "a" cannot list resource "pods" in API group "" in the namespace "x": RBAC: role.rbac.authorization.k8s.io "reader" not found');
    expect(notes[0]).toContain("Role reader was not found");
  });

  it("warns before granting anything to an anonymous request", () => {
    expect(forbidden('pods is forbidden: User "system:anonymous" cannot list resource "pods" in API group "" in the namespace "x"').notes[0]).toContain("no valid credentials");
  });

  it("says when the cause is not a missing rule, or the text is not understood", () => {
    const err = (s: string) => {
      const out = parseForbidden(s);
      return "error" in out ? out.error : "";
    };
    expect(err('roles.rbac.authorization.k8s.io "x" is forbidden: user "a" (groups=["b"]) is attempting to grant RBAC permissions not currently held:')).toContain("escalation guard");
    expect(err('pods "x" is forbidden: exceeded quota: q')).toContain("ResourceQuota");
    expect(err("error: You must be logged in to the server (Unauthorized)")).toContain("credentials");
    expect(err("Error from server (Forbidden): something")).toContain("Paste the whole text");
    expect(err("hello")).toContain("does not look like");
    expect(err("")).toContain("Paste the whole message");
  });

  it("builds a rule that names the right group", () => {
    const { requests } = forbidden('ingresses.networking.k8s.io is forbidden: User "a" cannot list resource "ingresses" in API group "networking.k8s.io" in the namespace "x"');
    expect(canICommand({ ...requests[0], verbs: ["list"] }, "list", "--as=a", "x")).toBe("kubectl auth can-i list ingresses.networking.k8s.io -n x --as=a");
  });

  it("fills the generator with exactly the refused requests, and says what it left", () => {
    const line = (user: string, verb: string, resource: string, where: string) => `User "${user}" cannot ${verb} resource "${resource}" in API group "" ${where}`;
    const sa = "system:serviceaccount:ci:bot";
    const fill = fillFromForbidden(
      forbidden([line(sa, "list", "pods", 'in the namespace "a"'), line(sa, "get", "nodes", "at the cluster scope"), line(sa, "get", "secrets", 'in the namespace "b"'), line("jane", "get", "pods", 'in the namespace "a"')].join("\n")),
    );
    expect(fill).toMatchObject({ scope: "namespace", namespace: "a", roleName: "bot-pods", subject: { name: "bot", namespace: "ci" } });
    expect(fill.grants.map((g) => `${g.verbs} ${g.resource}`)).toEqual(["list pods", "get nodes"]);
    expect(fill.left).toEqual([`${sa}: get secrets in b`, "jane: get pods in a"]);
    expect(fillFromForbidden(forbidden(line(sa, "list", "pods", "at the cluster scope"))).scope).toBe("cluster");
  });
});
