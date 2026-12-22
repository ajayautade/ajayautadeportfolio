import type { Metadata } from "next";
import Link from "next/link";
import ToolShell from "@/components/tools/ToolShell";
import RbacGenerator from "@/components/tools/RbacGenerator";
import { site } from "@/lib/site";

const title = "Kubernetes RBAC Generator and Checker";
const description =
  "Free Kubernetes RBAC generator: build a Role and binding with the right apiGroups, fix a Forbidden error from its text, and check RBAC YAML for risky rules.";
const path = "/tools/kubernetes-rbac-generator";

export const metadata: Metadata = {
  title,
  description,
  alternates: { canonical: path },
  openGraph: { title: `${title} | ${site.name}`, description, url: path },
};

const link = (href: string, text: string) => (
  <a href={href} target="_blank" rel="noopener noreferrer">
    {text}
  </a>
);

export default function RbacGeneratorPage() {
  return (
    <ToolShell
      slug="kubernetes-rbac-generator"
      lead="Pick who needs access and what for, or paste a Forbidden error, and get the smallest Role and binding with the commands to test it. Or paste RBAC YAML to see what it really allows."
      description={description}
      notesHeading="How Kubernetes RBAC decides"
      notes={[
        {
          title: "Role or ClusterRole, RoleBinding or ClusterRoleBinding",
          body: (
            <>
              A Role covers one namespace. A ClusterRole has none, so it can also cover nodes, namespaces and other
              cluster-scoped resources. The binding decides the reach: a RoleBinding to a ClusterRole still grants only
              the namespace the RoleBinding is in. There are no deny rules; permissions only add up. The{" "}
              {link("https://kubernetes.io/docs/reference/access-authn-authz/rbac/", "RBAC reference")} has the details.
            </>
          ),
        },
        {
          title: "apiGroups and subresources",
          body: (
            <>
              A rule matches the API group, not the version: <code>&quot;&quot;</code> for Pods, Services and Secrets,{" "}
              <code>apps</code> for Deployments, <code>batch</code> for Jobs, <code>networking.k8s.io</code> for Ingresses.
              Logs, exec and scaling are separate resources: <code>pods/log</code>, <code>pods/exec</code>,{" "}
              <code>deployments/scale</code>. The groups, scopes and verbs here come from the Kubernetes 1.38 API
              discovery files.
            </>
          ),
        },
        {
          title: "resourceNames",
          body: (
            <>
              Limits a rule to objects with certain names. It cannot work with a top-level <code>create</code> or with{" "}
              <code>deletecollection</code>, and <code>list</code> and <code>watch</code> then only pass with a field
              selector on <code>metadata.name</code>. The checker flags these.
            </>
          ),
        },
        {
          title: "What counts as a risk",
          body: (
            <>
              The checks follow the Kubernetes{" "}
              {link("https://kubernetes.io/docs/concepts/security/rbac-good-practices/", "RBAC Good Practices")}: wildcards,
              listing Secrets, creating workloads or PersistentVolumes, <code>nodes/proxy</code>, issuing ServiceAccount
              tokens, <code>escalate</code>, <code>bind</code> and <code>impersonate</code>, webhooks, certificate approval,
              and <code>cluster-admin</code>. Many are fine for the right subject, so read them as questions to answer.
            </>
          ),
        },
        {
          title: "What this tool does not cover",
          body: (
            <>
              It reads only the text you paste. It cannot see other bindings for the same subject, whether an object
              exists in your cluster, or access granted outside RBAC, such as EKS access policies. Rules for custom resources
              are described but not checked against their definitions. The <code>can-i</code> commands ask the real cluster, so
              run them.
            </>
          ),
        },
        {
          title: "Fixing a Forbidden error",
          body: (
            <>
              <Link href="/blog/kubernetes-forbidden-rbac-error">How to read and fix a Kubernetes Forbidden error</Link>{" "}
              explains each part of the message and the usual reasons a rule that looks right does not work.
            </>
          ),
        },
      ]}
      faqs={[
        {
          q: "How do I give a ServiceAccount access to one namespace?",
          a: "Create a Role in that namespace with the resources and verbs it needs, and a RoleBinding in the same namespace whose subject is the ServiceAccount, with the ServiceAccount's own namespace. The two namespaces can differ: a CI account in one namespace can be bound in another.",
        },
        {
          q: "Which apiGroup do Deployments and Pods belong to?",
          a: "Deployments, StatefulSets, DaemonSets and ReplicaSets are in the apps group. Pods, Services, ConfigMaps, Secrets and ServiceAccounts are in the core group, which RBAC writes as an empty string. A rule with the wrong group is accepted by the API server but grants nothing.",
        },
        {
          q: "Is read-only access to a whole cluster safe?",
          a: "Not when it is written with wildcards. Get and list on every resource includes the contents of every Secret, and get on nodes/proxy, which can run commands in pods. The built-in view ClusterRole leaves Secrets out, so bind that instead.",
        },
        {
          q: "How do I test RBAC permissions for a ServiceAccount?",
          a: "Run kubectl auth can-i VERB RESOURCE -n NAMESPACE --as=system:serviceaccount:NAMESPACE:NAME. It prints yes or no. For subresources add a flag such as --subresource=log. You need impersonation rights yourself to use --as.",
        },
      ]}
    >
      <RbacGenerator />
    </ToolShell>
  );
}
