// Checked on 2026-12-22. Message format and the "RBAC: ... not found" suffix: Kubernetes 1.38 source
// (apiserver responsewriters/errors.go, apimachinery api/errors, plugin/pkg/auth/authorizer/rbac/rbac.go).
// API groups, scopes and subresource verbs: api/discovery in the same branch. RBAC behaviour and kubectl
// commands: kubernetes.io RBAC, Authorization and RBAC Good Practices pages. EKS: the EKS User Guide pages on
// access entries, access policies and troubleshooting.
import type { PostMeta } from "@/lib/posts";
import CodeBlock from "@/components/site/CodeBlock";
import { A, Callout, DataTable, H2, H3, Prose, type Heading } from "@/components/blog/Prose";

export const meta: PostMeta = {
  slug: "kubernetes-forbidden-rbac-error",
  title: "Kubernetes \"Error from server (Forbidden)\": how to read it and fix the RBAC rule",
  seoTitle: "Fix Kubernetes Error from server (Forbidden)",
  description:
    "Read the Kubernetes Forbidden message part by part, confirm it with kubectl auth can-i, and add the smallest Role and RoleBinding that fixes it.",
  date: "2026-12-22",
  tags: ["Kubernetes", "Security", "EKS"],
  readingMinutes: 9,
  service: "docker-kubernetes",
  cta: "Pods or pipelines stuck on Forbidden, or everything running as cluster-admin to avoid it? I can work through your RBAC with you and cut it down to what each workload needs.",
  summary:
    "Forbidden means Kubernetes knows who you are, but no rule allows the request. The message names the user, verb, resource, API group and namespace that are missing. Put exactly those in a Role, bind it to that user in that namespace, and test with kubectl auth can-i and --as. If the rule already exists, check the binding's namespace, the API group and the subresource.",
  faqs: [
    {
      q: "What does Error from server (Forbidden) mean in Kubernetes?",
      a: "The API server accepted your credentials but found no rule that allows the request, so it answered with HTTP 403. The rest of the message names the user, the verb, the resource, the API group and the namespace. Those five values are what the missing RBAC rule and binding need.",
    },
    {
      q: "How do I check what a ServiceAccount can do?",
      a: "Run kubectl auth can-i list pods -n NAMESPACE --as=system:serviceaccount:SA_NAMESPACE:SA_NAME for one action, or kubectl auth can-i --list with the same flags for everything. You need permission to impersonate, which cluster admins have.",
    },
    {
      q: "Why is my Role ignored even though the rule looks right?",
      a: "Usually the RoleBinding is in a different namespace from the request, the rule names the wrong API group, or the request is for a subresource such as pods/log that the rule does not list. A Role also cannot grant cluster-scoped resources such as nodes.",
    },
    {
      q: "What is the difference between Unauthorized and Forbidden in Kubernetes?",
      a: "Unauthorized means the API server did not accept your credentials, so it does not know who you are. Forbidden means it knows who you are and refuses the action. RBAC rules only fix Forbidden.",
    },
  ],
};

export const headings: Heading[] = [
  { id: "read-the-message", title: "Reading the message" },
  { id: "confirm", title: "Confirm it with kubectl auth can-i" },
  { id: "fix", title: "The smallest Role and binding that fix it" },
  { id: "common-causes", title: "When the rule exists and it is still Forbidden" },
  { id: "not-cluster-admin", title: "What not to do" },
  { id: "eks", title: "On EKS: is the IAM identity mapped at all?" },
  { id: "not-rbac", title: "Forbidden messages that are not about RBAC" },
];

const message = `
Error from server (Forbidden): pods is forbidden: User "system:serviceaccount:ci:deployer"
cannot list resource "pods" in API group "" in the namespace "shop"
`;

const canI = `
kubectl auth can-i list pods -n shop --as=system:serviceaccount:ci:deployer
no
`;

const canIMore = `
# A subresource goes in its own flag
kubectl auth can-i get pods --subresource=log -n shop --as=system:serviceaccount:ci:deployer

# Name the API group after a dot
kubectl auth can-i patch deployments.apps -n shop --as=system:serviceaccount:ci:deployer

# Everything the account may do in the namespace
kubectl auth can-i --list -n shop --as=system:serviceaccount:ci:deployer

# Your own identity, as the API server sees it
kubectl auth whoami
`;

const role = `
apiVersion: rbac.authorization.k8s.io/v1
kind: Role
metadata:
  name: pod-lister
  namespace: shop            # the namespace from the message
rules:
  - apiGroups: [""]          # API group "" from the message
    resources: ["pods"]
    verbs: ["list"]
---
apiVersion: rbac.authorization.k8s.io/v1
kind: RoleBinding
metadata:
  name: pod-lister
  namespace: shop            # same namespace as the Role
subjects:
  - kind: ServiceAccount
    name: deployer
    namespace: ci            # where the ServiceAccount lives
roleRef:
  apiGroup: rbac.authorization.k8s.io
  kind: Role
  name: pod-lister
`;

const imperative = `
kubectl create role pod-lister --verb=list --resource=pods -n shop
kubectl create rolebinding pod-lister --role=pod-lister --serviceaccount=ci:deployer -n shop
`;

const findBindings = `
kubectl get rolebindings,clusterrolebindings -A -o wide | grep deployer
`;

const groups = `
kubectl api-resources | grep -i ingress
ingressclasses    networking.k8s.io/v1   false   IngressClass
ingresses   ing   networking.k8s.io/v1   true    Ingress
`;

const podSa = `
kubectl get pod api-7c9d5b6f4d-x2k8p -n shop -o jsonpath='{.spec.serviceAccountName}'
`;

const deploymentSa = `
spec:
  template:
    spec:
      serviceAccountName: api    # without this line the pod runs as "default"
`;

const clusterScoped = `
Error from server (Forbidden): nodes is forbidden: User "system:serviceaccount:ops:reporter"
cannot list resource "nodes" in API group "" at the cluster scope
`;

const eks = `
# Is there an access entry for this role or user?
aws eks list-access-entries --cluster-name my-cluster

# If not, create one and put it in a Kubernetes group that your RoleBindings name
aws eks create-access-entry --cluster-name my-cluster \\
  --principal-arn arn:aws:iam::111122223333:role/my-role \\
  --type STANDARD --kubernetes-groups viewers
`;

export default function Article() {
  return (
    <Prose>
      <p>
        A Forbidden error from Kubernetes is long and easy to skim past. That is a pity, because it holds everything the
        fix needs: who asked, what for, and where. This article takes the message apart, shows how to confirm the
        problem without redeploying anything, and lists the reasons a rule that looks right still does not work.
      </p>

      <H2 id="read-the-message">Reading the message</H2>
      <CodeBlock lang="text" code={message} />
      <p>
        <code>Forbidden</code> is HTTP 403. The API server knows who is asking, and none of its{" "}
        <A href="https://kubernetes.io/docs/reference/access-authn-authz/authorization/">authorization modes</A> allowed
        the request. Access is denied by default, so this nearly always means a missing rule rather than a rule that
        blocks you: RBAC has no deny rules. Each part of the text maps to a field you will write:
      </p>
      <DataTable
        caption="Parts of a Kubernetes Forbidden message and the RBAC field each belongs to"
        head={["In the message", "What it is", "Where it goes"]}
        rows={[
          ['User "system:serviceaccount:ci:deployer"', "ServiceAccount deployer in namespace ci", "subjects in the binding"],
          ["cannot list", "The verb", "verbs in the rule"],
          ['resource "pods"', "Plural name, with any subresource: pods/log", "resources in the rule"],
          ['API group ""', "Empty means the core group", "apiGroups in the rule"],
          ['in the namespace "shop"', "Where access is needed", "metadata.namespace of the Role and RoleBinding"],
        ]}
      />
      <p>
        If the message ends with <code>at the cluster scope</code> instead of a namespace, the request was not limited to
        one: either the resource has no namespace, like nodes, or someone asked for all of them, as{" "}
        <code>kubectl get pods -A</code> does. If a single object was requested, its name comes first, as in{" "}
        <code>pods &quot;api-0&quot; is forbidden</code>.
      </p>
      <Callout title="Read to the end of the line">
        <p>
          Sometimes the message carries on with{" "}
          <code>RBAC: role.rbac.authorization.k8s.io &quot;pod-reader&quot; not found</code>. That means a binding for this
          user does exist, but points at a role that does not. Fix the name, or create the role, and you may be done.
        </p>
      </Callout>

      <H2 id="confirm">Confirm it with kubectl auth can-i</H2>
      <p>
        You do not have to log in as the ServiceAccount or wait for the next pipeline run.{" "}
        <A href="https://kubernetes.io/docs/reference/access-authn-authz/authorization/#checking-api-access">
          <code>kubectl auth can-i</code>
        </A>{" "}
        asks the API server directly, and <code>--as</code> asks on behalf of someone else. Copy the user name from the
        message as it is:
      </p>
      <CodeBlock lang="bash" code={canI} />
      <p>
        Now you have a test that fails, and will print <code>yes</code> once the rule is right. <code>--as</code> itself
        needs the <code>impersonate</code> permission, which a cluster admin has. A few variants worth knowing:
      </p>
      <CodeBlock lang="bash" code={canIMore} />
      <p>
        If the answer is <code>yes</code> but the application still gets Forbidden, compare the user name again. The
        workload is probably running as a different ServiceAccount from the one you tested.
      </p>

      <H2 id="fix">The smallest Role and binding that fix it</H2>
      <p>
        Copy the values across. The Role goes in the namespace from the message. The RoleBinding goes in the same one, and
        its subject keeps the ServiceAccount&apos;s own namespace, which may be different:
      </p>
      <CodeBlock lang="yaml" title="rbac.yaml" code={role} />
      <p>Or the same thing from the command line:</p>
      <CodeBlock lang="bash" code={imperative} />
      <p>
        Run the <code>can-i</code> command again. The workload does not need a restart: its identity has not changed, and
        the rules are evaluated on each request. Expect a second error, though. Tools often need several verbs, and they
        stop at the first refusal. Something that watches pods needs <code>get</code>, <code>list</code> and{" "}
        <code>watch</code>; <code>kubectl apply</code> needs <code>get</code>, <code>create</code> and <code>patch</code>.
      </p>
      <p>
        The <A href="/tools/kubernetes-rbac-generator">Kubernetes RBAC generator</A> does this step for you: paste the
        Forbidden message and it fills in the rule, the binding and the <code>can-i</code> command.
      </p>

      <H2 id="common-causes">When the rule exists and it is still Forbidden</H2>
      <p>
        First, see which bindings mention the account at all. With <code>-o wide</code>, kubectl prints the role and the
        subjects of each one:
      </p>
      <CodeBlock lang="bash" code={findBindings} />
      <p>
        This finds bindings that name the account. It can also have access through a group, such as{" "}
        <code>system:serviceaccounts:ci</code>. If a binding is there, it is usually one of these.
      </p>

      <H3>The RoleBinding is in the wrong namespace</H3>
      <p>
        A RoleBinding grants access in the namespace it is created in, not in the namespace of the ServiceAccount. For a
        CI account in <code>ci</code> that deploys to <code>shop</code>, the Role and the RoleBinding both belong in{" "}
        <code>shop</code>. A RoleBinding also cannot use a Role from another namespace: it looks the name up in its own,
        and the API server does not complain at creation time if nothing is there. To use the same rules in several
        namespaces, write one ClusterRole and a RoleBinding to it in each.
      </p>

      <H3>The API group is wrong</H3>
      <p>
        <code>apiGroups: [&quot;&quot;]</code> covers Pods, Services, ConfigMaps and Secrets, and nothing else you deploy
        with. Deployments are in <code>apps</code>, Jobs in <code>batch</code>, Ingresses in{" "}
        <code>networking.k8s.io</code>. A rule for <code>deployments</code> in the core group is accepted and matches
        nothing. The group in the error message is the right one. You can also look it up; write the group without its
        version:
      </p>
      <CodeBlock lang="bash" code={groups} />

      <H3>The subresource is missing</H3>
      <p>
        Permission on <code>pods</code> does not include <code>pods/log</code>, <code>pods/exec</code> or{" "}
        <code>pods/portforward</code>. In RBAC they are separate resources and have to be listed. The same goes for{" "}
        <code>deployments/scale</code>. Use <code>get</code> for logs, and <code>create</code> for exec and port-forward:
        from Kubernetes 1.35 the API server{" "}
        <A href="https://kubernetes.io/docs/reference/command-line-tools-reference/feature-gates/">
          checks create for those connections
        </A>{" "}
        even when they arrive as a WebSocket <code>GET</code>. A role that only had <code>get</code> on{" "}
        <code>pods/exec</code> can stop working after that upgrade.
      </p>

      <H3>The pod uses another ServiceAccount</H3>
      <p>
        If the user in the message ends in <code>:default</code>, the pod never named a ServiceAccount, so it runs as the
        namespace&apos;s <code>default</code> one. Check what a running pod uses:
      </p>
      <CodeBlock lang="bash" code={podSa} />
      <p>
        Do not add the permissions to <code>default</code>, because every other pod in the namespace that names no account
        would get them too. Create a ServiceAccount and set it in the pod template. It{" "}
        <A href="https://kubernetes.io/docs/tasks/configure-pod-container/configure-service-account/">
          cannot be changed on an existing pod
        </A>
        , but changing the Deployment creates new ones:
      </p>
      <CodeBlock lang="yaml" title="deployment.yaml (excerpt)" code={deploymentSa} />

      <H3>A Role is used for a cluster-scoped resource</H3>
      <CodeBlock lang="text" code={clusterScoped} />
      <p>
        Nodes, PersistentVolumes, StorageClasses and namespaces do not live in a namespace, so a Role cannot grant them,
        and neither can a RoleBinding to a ClusterRole. They need a ClusterRole and a ClusterRoleBinding.{" "}
        <code>kubectl api-resources --namespaced=false</code> lists them all. If the resource does have a namespace, the
        better fix may be on the other side: configure the tool to watch one namespace instead of every one.
      </p>

      <H3>resourceNames is combined with list or create</H3>
      <p>
        A rule limited by <code>resourceNames</code> never matches a <code>create</code> request, because the new
        object&apos;s name is not known when the request is authorized. <code>list</code> and <code>watch</code> only
        match{" "}
        <A href="https://kubernetes.io/docs/reference/access-authn-authz/rbac/#referring-to-resources">
          when the client asks for that one name
        </A>{" "}
        with a field selector. Put those verbs in a separate rule without names.
      </p>

      <Callout title="Changing the role of a binding">
        <p>
          You cannot edit <code>roleRef</code> on an existing binding. Delete the binding and create it again, or use{" "}
          <code>kubectl auth reconcile -f rbac.yaml</code>, which does that for you.
        </p>
      </Callout>

      <H2 id="not-cluster-admin">What not to do</H2>
      <p>
        The quickest search result is often a command that binds the ServiceAccount to <code>cluster-admin</code>. The
        error goes away, and so does the boundary: any process that gets hold of that pod&apos;s token can read every
        Secret and change anything in every namespace. The Kubernetes{" "}
        <A href="https://kubernetes.io/docs/concepts/security/rbac-good-practices/">RBAC Good Practices</A> advise against
        it, and against a few smaller shortcuts:
      </p>
      <ul>
        <li>
          <strong>Wildcards.</strong> <code>resources: [&quot;*&quot;]</code> with only <code>get</code> and{" "}
          <code>list</code> looks read-only, but it includes the contents of every Secret, and any resource type added
          later.
        </li>
        <li>
          <strong>list on Secrets to find one Secret.</strong> <code>list</code> returns the values, not only the names. Use{" "}
          <code>get</code> with <code>resourceNames</code>.
        </li>
        <li>
          <strong>A ClusterRoleBinding because the RoleBinding did not work.</strong> It may hide a wrong namespace, and
          grants the access everywhere, <code>kube-system</code> included.
        </li>
        <li>
          <strong>Binding to system:authenticated.</strong> That is every user and every ServiceAccount in the cluster.
        </li>
      </ul>
      <p>
        If you need something broad, start with the built-in ClusterRoles and a RoleBinding in one namespace.{" "}
        <code>view</code> <A href="/blog/ai-agent-kubernetes-read-only-access">reads most objects but not Secrets</A>. <code>edit</code> can change workloads, and can read Secrets,
        so treat it as trusted access.
      </p>

      <H2 id="eks">On EKS: is the IAM identity mapped at all?</H2>
      <p>
        On Amazon EKS people and pipelines sign in with an IAM role or user, and the cluster has to know that identity
        before RBAC matters. The AWS{" "}
        <A href="https://docs.aws.amazon.com/eks/latest/userguide/troubleshooting.html#unauthorized">
          troubleshooting guide
        </A>{" "}
        ties this error to an IAM identity with no access entry, or an entry with no groups or access policy that grant
        what it needs:
      </p>
      <CodeBlock lang="text" code="error: You must be logged in to the server (Unauthorized)" />
      <p>
        A Role will not fix a missing entry. An{" "}
        <A href="https://docs.aws.amazon.com/eks/latest/userguide/creating-access-entries.html">access entry</A> will (or,
        on clusters that still use it, the <code>aws-auth</code> ConfigMap):
      </p>
      <CodeBlock lang="bash" code={eks} />
      <p>
        If instead you get <code>Forbidden</code> with a user name like{" "}
        <code>arn:aws:sts::111122223333:assumed-role/my-role/session</code>, the entry works and permissions are what is
        missing. Bind a Role to the entry&apos;s Kubernetes group, as above, or associate one of the{" "}
        <A href="https://docs.aws.amazon.com/eks/latest/userguide/access-policies.html">EKS access policies</A>. Bind the
        group rather than that user name, because the last part is the session name.
      </p>
      <p>
        Access policies are separate from RBAC, which affects testing. AWS notes that{" "}
        <code>kubectl auth can-i --list</code> does not show what they grant, and that <code>--as</code> ignores them. To
        test an access policy, sign in as the role itself.
      </p>

      <H2 id="not-rbac">Forbidden messages that are not about RBAC</H2>
      <p>
        Admission control runs after authorization and also answers with Forbidden. These have no{" "}
        <code>User ... cannot ...</code> part, and no Role will fix them:
      </p>
      <ul>
        <li>
          <code>exceeded quota</code>: a ResourceQuota in the namespace is full. The{" "}
          <A href="/blog/kubernetes-pod-pending-failedscheduling">article on Pending pods</A> covers finding it.
        </li>
        <li>
          <code>violates PodSecurity</code>: the namespace enforces a Pod Security Standard. The message lists the{" "}
          <code>securityContext</code> fields to change.
        </li>
        <li>
          <code>is attempting to grant RBAC permissions not currently held</code>: you are creating a role or binding that
          grants more than you have yourself. Someone who holds those permissions has to apply it.
        </li>
      </ul>
      <p>
        Once the error is gone, look at what the account ended up with. Paste the YAML into the check view of the{" "}
        <A href="/tools/kubernetes-rbac-generator">RBAC generator and checker</A> to read each rule in plain English and
        see the risky ones, and remove what was only added while you were guessing.
      </p>
    </Prose>
  );
}
