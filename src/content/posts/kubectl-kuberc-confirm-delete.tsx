// Checked on 27 December 2026 against the Kubernetes blog post of 21 December 2026 on kuberc and the kuberc reference page for 1.38.
// kubectl 1.38 was not available where this was written, so the kubectl commands and the prompt behaviour come from those pages and
// were not run. The YAML was parsed to check its structure. The part about scripts and shared accounts is my own advice.
import type { PostMeta } from "@/lib/posts";
import CodeBlock from "@/components/site/CodeBlock";
import { A, DataTable, H2, Prose, type Heading } from "@/components/blog/Prose";

export const meta: PostMeta = {
  slug: "kubectl-kuberc-confirm-delete",
  title: "Make kubectl ask before it deletes anything",
  seoTitle: "kubectl kuberc: confirm deletes and set your own defaults",
  description:
    "kubectl 1.38 has a stable settings file, kuberc. Use it to confirm every delete, make server-side apply the default, add aliases and limit login plugins.",
  date: "2026-12-27",
  tags: ["Kubernetes", "Security", "EKS"],
  readingMinutes: 5,
  service: "docker-kubernetes",
  cta: "One wrong context away from deleting production? I can set up safer kubectl defaults, access rules and backups for your team, so that a typo stays a typo.",
  summary:
    "kubectl can read your personal defaults from a file called kuberc, next to your kubeconfig. The format is stable since Kubernetes 1.38. With a few lines in it, kubectl delete shows you what it will remove and waits for a yes. It only protects the person who has the file, so keep access rules and backups for everything else.",
  faqs: [
    {
      q: "How do I make kubectl delete ask for confirmation every time?",
      a: "Add a default for the delete command to ~/.kube/kuberc that sets the interactive option to true. From then on kubectl lists what it is about to delete and waits for your answer. To skip the question once, add --interactive=false to the command.",
    },
    {
      q: "Does kuberc change anything on the cluster?",
      a: "No. It is a file on your own computer that only changes how your kubectl behaves. Your colleagues, your pipeline and other tools don't see it, so it can't replace access rules on the cluster.",
    },
  ],
};

export const headings: Heading[] = [
  { id: "the-file", title: "The file" },
  { id: "delete", title: "What changes when you delete" },
  { id: "apply", title: "Server-side apply, with one warning" },
  { id: "aliases", title: "Aliases your whole team can read" },
  { id: "plugins", title: "Decide which login plugins may run" },
  { id: "scripts", title: "Keep it away from scripts" },
  { id: "limits", title: "What it won't save you from" },
];

const kuberc = `
apiVersion: kubectl.config.k8s.io/v1
kind: Preference
defaults:
  - command: delete
    options:
      - name: interactive
        default: "true"
  - command: apply
    options:
      - name: server-side
        default: "true"
`;

const setCmd = `
kubectl kuberc set --section defaults --command delete --option interactive=true
kubectl kuberc view
`;

const skip = `
kubectl delete pod web-1 --interactive=false
`;

const conflict = `
kubectl diff -f deployment.yaml --server-side
`;

const alias = `
aliases:
  - name: getn
    command: get
    prependArgs:
      - namespace
    options:
      - name: output
        default: json
`;

const plugins = `
credentialPluginPolicy: Allowlist
credentialPluginAllowlist:
  - command: aws
`;

const usedPlugins = `
kubectl config view -o json | jq -r '.users[]?.user.exec.command // empty' | sort -u
`;

const off = `
export KUBERC=off
`;

export default function Article() {
  return (
    <Prose>
      <p>
        <code>kubectl delete -f .</code> in the wrong folder. A namespace that had one more thing in it than you remembered. The right command in the wrong
        terminal tab. Everyone who works with Kubernetes has a story like that, and in all of them kubectl did what it was told, at once, without
        a word.
      </p>
      <p>
        <code>rm</code> has had <code>-i</code> forever. kubectl has <code>--interactive</code> too, but who types it? If you remember to add the flag,
        you&rsquo;re already being careful. You want it on when you&rsquo;re not. There&rsquo;s a settings file for that now, and with
        Kubernetes 1.38 its format is{" "}
        <A href="https://kubernetes.io/blog/2026/12/21/kubernetes-v1-38-kubectl-kuberc-stable/">officially stable</A>.
      </p>

      <H2 id="the-file">The file</H2>
      <p>
        It&rsquo;s called <code>kuberc</code> and it sits next to your kubeconfig, in <code>~/.kube/kuberc</code>. On Windows that&rsquo;s{" "}
        <code>%USERPROFILE%\.kube\kuberc</code>. The kubeconfig says which clusters you can reach. This one says how you like your kubectl:
      </p>
      <CodeBlock lang="yaml" title="~/.kube/kuberc" code={kuberc} />
      <p>If you&rsquo;d rather not write YAML by hand, kubectl can do it:</p>
      <CodeBlock lang="bash" code={setCmd} />
      <p>
        When you have no file yet, <code>view</code> offers to create one with the defaults that the kubectl maintainers recommend. Those are the same two as
        above.
      </p>
      <p>
        You need kubectl 1.38 for the <code>v1</code> line at the top. The version of your cluster doesn&rsquo;t matter for reading the file. If you tried this earlier,
        your file says <code>v1beta1</code> or <code>v1alpha1</code>. Those are deprecated, and any <code>kubectl kuberc set</code> command moves the file to the new
        format.
      </p>

      <H2 id="delete">What changes when you delete</H2>
      <p>
        kubectl first shows what it&rsquo;s about to remove and then waits. For one pod that&rsquo;s a small nuisance. For <code>-f .</code> or a label
        selector it&rsquo;s the moment where you see 40 names and expected 3.
      </p>
      <p>When you&rsquo;re sure, you can skip the question for one command:</p>
      <CodeBlock lang="bash" code={skip} />
      <p>What you type always wins over what&rsquo;s in the file. That holds for every default you set here.</p>
      <p>
        Don&rsquo;t make an alias that skips it. After a week your fingers will use that one for everything, and you&rsquo;re back where you started.
      </p>

      <H2 id="apply">Server-side apply, with one warning</H2>
      <p>
        The second default changes who works out the difference between your file and the cluster. Without it, kubectl does. With it, the cluster
        does, and it remembers which tool set which field. If you and an autoscaler both want to set <code>replicas</code>, you get a message about a
        conflict. Before, one of you silently won.
      </p>
      <p>
        That&rsquo;s also the warning. On objects that another tool has been changing, your first apply may stop with such a conflict. The message suggests{" "}
        <code>--force-conflicts</code>. Read which field it&rsquo;s about first. If it&rsquo;s <code>replicas</code> and you have an autoscaler, take the
        field out of your YAML instead. You can look before you change anything:
      </p>
      <CodeBlock lang="bash" code={conflict} />
      <p>If that sounds like too much for today, leave the apply block out. The delete part works without it.</p>

      <H2 id="aliases">Aliases your whole team can read</H2>
      <p>Most of us have shell aliases that only work on our own laptop. You can keep them here:</p>
      <CodeBlock lang="yaml" code={alias} />
      <p>
        Now <code>kubectl getn web</code> prints the <code>web</code> namespace as JSON. An alias can&rsquo;t take the name of a built-in command, so nobody can
        quietly turn <code>get</code> into something else. There are no passwords or cluster addresses in this file, so you can keep a shared copy in
        a git repository and let new people start with it.
      </p>

      <H2 id="plugins">Decide which login plugins may run</H2>
      <p>
        This part gets less attention and I think it should get more. A kubeconfig can name a program that kubectl starts to log you in. On EKS
        that&rsquo;s <code>aws</code>. But it can name any program, and kubectl runs it as you. If somebody sends you a kubeconfig &ldquo;for the test cluster&rdquo;, using it
        means running whatever they wrote in there.
      </p>
      <p>With these lines kubectl starts only what you list:</p>
      <CodeBlock lang="yaml" code={plugins} />
      <p>First see what your own kubeconfig uses, so you don&rsquo;t lock yourself out:</p>
      <CodeBlock lang="bash" code={usedPlugins} />
      <DataTable
        caption="The program each managed service usually needs"
        head={["Service", "Command"]}
        rows={[
          ["Amazon EKS", "aws"],
          ["Google GKE", "gke-gcloud-auth-plugin"],
          ["Azure AKS with Entra ID", "kubelogin"],
        ]}
      />
      <p>
        The maintainers&rsquo; example uses <code>DenyAll</code>, which blocks every plugin. On a managed cluster that would log you out of
        everything, and <A href="https://kubernetes.io/docs/reference/kubectl/kuberc/">their page</A> says so too. If a login fails after this change, run the command
        with <code>-v=5</code> to see what was blocked. For more safety, write the full path in place of the name, so that another program called{" "}
        <code>aws</code> earlier in your path doesn&rsquo;t count.
      </p>

      <H2 id="scripts">Keep it away from scripts</H2>
      <p>
        A script has nobody to answer the question. If a cleanup job on your laptop, or on a build server where people also log in by hand, calls{" "}
        <code>kubectl delete</code>, it will now sit there or fail. Put this at the top of every script that uses kubectl:
      </p>
      <CodeBlock lang="bash" code={off} />
      <p>
        That&rsquo;s a good habit even if you don&rsquo;t use the file yourself. Somebody else will run your script one day, with their own defaults, and
        it should do the same thing for both of you.
      </p>

      <H2 id="limits">What it won&rsquo;t save you from</H2>
      <p>
        It&rsquo;s your file on your machine. It does nothing about your pipeline, your colleague, k9s or Helm. It doesn&rsquo;t know production
        from a test cluster either, so it asks the same question on both, and after the hundredth time you may press <code>y</code> without reading.
      </p>
      <p>
        So I&rsquo;d still make deleting in production something your normal user can&rsquo;t do, with{" "}
        <A href="/blog/kubernetes-forbidden-rbac-error">a role that leaves it out</A>, and use a second one on the rare day you need it. The same goes for{" "}
        <A href="/blog/ai-agent-kubernetes-read-only-access">an AI assistant that runs kubectl for you</A>. It may well add{" "}
        <code>--interactive=false</code>, because that makes the command work.
      </p>
      <p>Five minutes for the file, though, and it only has to be right once.</p>
    </Prose>
  );
}
