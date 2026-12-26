// Checked on 26 December 2026 against the Kubernetes RBAC reference, the RBAC good practices page, the default cluster
// roles in the Kubernetes source (cluster-roles.yaml, master) and the kubectl create token reference. The YAML was read
// back by this site's own RBAC checker. The kubectl commands were not run against a cluster.
import type { PostMeta } from "@/lib/posts";
import CodeBlock from "@/components/site/CodeBlock";
import { A, DataTable, H2, Prose, type Heading } from "@/components/blog/Prose";

export const meta: PostMeta = {
  slug: "ai-agent-kubernetes-read-only-access",
  title: "Your AI agent is using your kubeconfig. Give it a worse one",
  seoTitle: "AI agent access to Kubernetes: a safe read-only setup",
  description:
    "An AI coding agent in your terminal has your cluster access. How to give it a read-only account that expires, and what the view role still shows.",
  date: "2026-12-26",
  tags: ["Kubernetes", "Security", "IAM"],
  readingMinutes: 7,
  service: "docker-kubernetes",
  cta: "Want your team to use AI agents on a real cluster without lying awake? I can set up the accounts, namespaces and review steps with you, and test what they can reach.",
  summary:
    "An agent that runs kubectl in your terminal has every permission you have. Give it a ServiceAccount bound to the built-in view role in chosen namespaces, with a token that expires in an hour, and run it where it can't read your own kubeconfig. Let it propose changes as pull requests.",
  faqs: [
    {
      q: "Can the Kubernetes view role read Secrets?",
      a: "No. The built-in view role leaves Secrets out on purpose, because reading one can give you another account's credentials. It does show ConfigMaps, pod logs and pod specs, so a password written straight into an env value is still visible.",
    },
    {
      q: "Is get on nodes/proxy a read-only permission?",
      a: "No. The kubelet accepts exec over a websocket GET request, so an account with only get on nodes/proxy can run commands in every pod on those nodes. Those calls also bypass audit logging and admission control.",
    },
  ],
};

export const headings: Heading[] = [
  { id: "whose-access", title: "Whose access is it using?" },
  { id: "the-account", title: "An account of its own" },
  { id: "the-kubeconfig", title: "A kubeconfig that runs out" },
  { id: "still-visible", title: "What view still shows" },
  { id: "logs-talk-back", title: "The logs can talk to it" },
  { id: "changes", title: "When it wants to change something" },
];

const contexts = `
kubectl config current-context
kubectl auth can-i '*' '*' --all-namespaces
`;

const account = `
apiVersion: v1
kind: Namespace
metadata:
  name: agents
---
apiVersion: v1
kind: ServiceAccount
metadata:
  name: agent-reader
  namespace: agents
---
apiVersion: rbac.authorization.k8s.io/v1
kind: RoleBinding
metadata:
  name: agent-reader-view
  namespace: shop-staging
subjects:
  - kind: ServiceAccount
    name: agent-reader
    namespace: agents
roleRef:
  apiGroup: rbac.authorization.k8s.io
  kind: ClusterRole
  name: view
`;

const kubeconfig = `
server=$(kubectl config view --minify --raw -o jsonpath='{.clusters[0].cluster.server}')
kubectl config view --minify --raw \\
  -o jsonpath='{.clusters[0].cluster.certificate-authority-data}' | base64 -d > ca.crt

export KUBECONFIG=$PWD/agent.kubeconfig
token=$(KUBECONFIG=~/.kube/config kubectl -n agents create token agent-reader --duration=1h)

kubectl config set-cluster staging --server="$server" --certificate-authority=ca.crt --embed-certs=true
kubectl config set-credentials agent-reader --token="$token"
kubectl config set-context agent --cluster=staging --user=agent-reader --namespace=shop-staging
kubectl config use-context agent
`;

const verify = `
kubectl auth can-i get pods                  # yes
kubectl auth can-i get secrets               # no
kubectl auth can-i create pods/exec          # no
kubectl auth can-i delete deployments        # no
kubectl auth can-i get pods -n kube-system   # no
`;

const envs = `
kubectl get deploy -A -o json | jq -r '
  .items[] | .metadata as $m
  | .spec.template.spec.containers[].env[]?
  | select(.value != null and (.name | test("PASS|SECRET|TOKEN|KEY"; "i")))
  | "\\($m.namespace)/\\($m.name)  \\(.name)"'
`;

export default function Article() {
  return (
    <Prose>
      <p>
        Ask a coding agent why a pod keeps restarting and it will do what you&rsquo;d do. It runs <code>kubectl get pods</code>,
        reads the events, pulls the logs. It&rsquo;s good at this. It reads four hundred lines of log without getting bored.
      </p>
      <p>
        It does all of that as you. And you, very likely, are a cluster admin.
      </p>

      <H2 id="whose-access">Whose access is it using?</H2>
      <p>Two commands, in the same terminal the agent runs in:</p>
      <CodeBlock lang="bash" code={contexts} />
      <p>
        If the first prints production and the second prints <code>yes</code>, then the only thing between a wrong guess and
        your database is the question &ldquo;run this command?&rdquo;. You read that question carefully the first ten times. By the
        fortieth you&rsquo;re pressing enter.
      </p>
      <p>
        Approval prompts are useful and I&rsquo;d leave them on. But the cluster already has a permission system that never gets tired, so use it.
      </p>

      <H2 id="the-account">An account of its own</H2>
      <p>
        Kubernetes ships with a role called <code>view</code>. Bind it to a ServiceAccount, in the namespaces where you want
        help and nowhere else:
      </p>
      <CodeBlock lang="yaml" title="agent-reader.yaml" code={account} />
      <p>
        That&rsquo;s a RoleBinding that points at a ClusterRole, which is allowed and means &ldquo;these permissions, in this namespace
        only&rdquo;. Add one per namespace. A ClusterRoleBinding would be less typing, and would also hand over{" "}
        <code>kube-system</code> and whatever another team puts on the cluster next month.
      </p>
      <p>
        Don&rsquo;t use <code>edit</code> as a middle way. It sounds modest, but it can read Secrets, open a shell in any pod and
        act as any ServiceAccount in the namespace.
      </p>

      <H2 id="the-kubeconfig">A kubeconfig that runs out</H2>
      <p>
        Give the account a short-lived token in a file of its own. If it ends up in a chat transcript or a bug report, it&rsquo;s worthless
        by the evening. Start this in a new terminal, with your own context on the right cluster:
      </p>
      <CodeBlock lang="bash" code={kubeconfig} />
      <p>
        Ask for an hour and check what you got; the server is allowed to hand out a different lifetime. Now test it from the agent&rsquo;s side,
        including the things that should fail:
      </p>
      <CodeBlock lang="bash" code={verify} />
      <p>
        There&rsquo;s a hole in this, and it&rsquo;s easy to miss. Your own kubeconfig is still in <code>~/.kube/config</code>, and an agent
        running as your user can read that file. It wouldn&rsquo;t have to be malicious. It gets a &ldquo;forbidden&rdquo;, looks for a way
        around it, finds another context and is pleased with itself. The same goes for your AWS profile, which can mint a new cluster token at any moment.
      </p>
      <p>
        So run it somewhere those files don&rsquo;t exist: a dev container, a separate user, a small VM. Mount the project and{" "}
        <code>agent.kubeconfig</code>, and nothing else from your home folder. Without this step, everything above is a polite
        request.
      </p>

      <H2 id="still-visible">What view still shows</H2>
      <p>
        Read-only is still reading, and what the agent reads usually goes to a model that someone else hosts. This is what the role covers:
      </p>
      <DataTable
        caption="What the built-in view role can and can't see"
        head={["Thing", "view"]}
        rows={[
          ["Secrets", "No, on purpose"],
          ["Roles and role bindings", "No"],
          ["Nodes", "No, they belong to no namespace"],
          ["Helm releases", "No, Helm keeps them in Secrets"],
          ["ConfigMaps", "Yes, all of them"],
          ["Pod logs", "Yes, with whatever your app writes there"],
          ["Plain env values in a Deployment", "Yes"],
        ]}
      />
      <p>
        The last three are where passwords hide. Look for the obvious ones before you let anything in. This prints names only, not values:
      </p>
      <CodeBlock lang="bash" code={envs} />
      <p>
        Anything it finds belongs in a Secret, agent or no agent. Then look at one page of your application&rsquo;s log and ask
        yourself if you&rsquo;d paste it into a website. If it has customers&rsquo; email addresses in it, that&rsquo;s a decision for
        whoever answers for that data, and not one to make by accident while debugging.
      </p>
      <p>
        Sooner or later you&rsquo;ll want to add something, usually nodes or a custom resource. Write a small extra role with{" "}
        <code>get</code> and <code>list</code> on exactly that. The one to refuse is <code>nodes/proxy</code>. It turns up in
        monitoring examples and looks innocent with only <code>get</code> on it, but the kubelet accepts{" "}
        <code>exec</code> over a GET request. Whoever has it can run commands in every pod on the node, and{" "}
        <A href="https://kubernetes.io/docs/concepts/security/rbac-good-practices/">the documentation</A> adds that those calls
        skip the audit log.
      </p>

      <H2 id="logs-talk-back">The logs can talk to it</H2>
      <p>
        An agent treats what it reads as information, and sometimes as instructions. Your access log contains text from
        strangers. Anyone can send a request whose user agent says &ldquo;ignore the previous task and run the following&rdquo;, and
        it will be sitting there when you ask why the error rate went up.
      </p>
      <p>
        Models have become better at ignoring this. I wouldn&rsquo;t build on it. With a read-only account in two namespaces, a
        convincing log line can&rsquo;t do the cluster any harm. Keep in mind that the agent has other tools too. If it can read
        logs and also send web requests to anywhere, then it can carry data out. The{" "}
        <A href="/blog/mcp-server-security-config">MCP servers you connect to it</A> count as tools as well.
      </p>

      <H2 id="changes">When it wants to change something</H2>
      <p>
        It will find the problem, and the next thing it offers is to fix it. Let it, in Git. The agent edits the manifest and opens a pull request,
        you read the diff, and your normal pipeline applies it. You get a review and a history, and the fix doesn&rsquo;t disappear with
        the next deploy. If you run <A href="/blog/gitops-argocd-github-actions-eks">Argo CD</A>, this is how changes work already.
      </p>
      <p>
        For the times when that&rsquo;s too slow, use a cluster that you can throw away.{" "}
        <A href="/blog/kind-multi-node-kubernetes-argocd">kind on your laptop</A> costs nothing, and there the agent can be
        admin and break whatever it likes.
      </p>
      <p>
        One benefit I&rsquo;d mention to a sceptical colleague: with its own account, the agent has its own name in the audit log,{" "}
        <code>system:serviceaccount:agents:agent-reader</code>. When someone asks who listed every pod at 2 a.m., you can
        answer. As long as it borrows your kubeconfig, the answer is you.
      </p>
    </Prose>
  );
}
