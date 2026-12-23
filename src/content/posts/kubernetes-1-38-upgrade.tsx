// Checked on 23 December 2026 against the v1.38.0 changelog (including its urgent upgrade notes), the release
// schedule and version skew policy on kubernetes.io, and the docs for env files, container runtimes and kubeadm
// upgrades. The search commands were run on sample files; no cluster was upgraded for this article.
import type { PostMeta } from "@/lib/posts";
import CodeBlock from "@/components/site/CodeBlock";
import { A, Callout, DataTable, H2, H3, Prose, type Heading } from "@/components/blog/Prose";

export const meta: PostMeta = {
  slug: "kubernetes-1-38-upgrade",
  title: "Kubernetes 1.38 upgrade: what can break, and how to check before you start",
  seoTitle: "Kubernetes 1.38 upgrade: what can break and how to check",
  description:
    "The Kubernetes 1.38 changes that can stop a kubelet, a login or a deploy: removed feature gates, strict IP addresses and OIDC keys, with commands to check.",
  date: "2026-12-23",
  tags: ["Kubernetes", "EKS", "Reliability"],
  readingMinutes: 9,
  service: "docker-kubernetes",
  cta: "An upgrade overdue and nobody sure what it will break? I can run these checks on your cluster, fix what they find and take you through it one version at a time.",
  summary:
    "Kubernetes 1.38 was released on December 16, 2026. Most workloads will not notice it, but some settings stop components from starting: removed feature gates, one user namespace ID range, and env files with text right after a closing quote. OIDC issuers with RSA keys above 4096 bits stop working, and strict IP address checks can no longer be turned off. Each has a quick check you can run today.",
  faqs: [
    {
      q: "When was Kubernetes 1.38 released, and how long is it supported?",
      a: "It was released on December 16, 2026, and the project supports it until February 28, 2028. The first patch release, 1.38.1, is planned for January 12, 2027. Version 1.35 reaches its end of life on February 28, 2027, so clusters on it should move first.",
    },
    {
      q: "Can I upgrade from Kubernetes 1.36 straight to 1.38?",
      a: "Not the control plane. The API server has to go through every minor version, so 1.36 goes to 1.37 and then to 1.38. Nodes are more flexible, because a kubelet may be up to three minor versions older than the API server, though never newer.",
    },
    {
      q: "Does Kubernetes 1.38 work with containerd 1.x?",
      a: "The changelog for 1.38 moves the planned removal of the old cgroup driver fallback to 1.39, so 1.38 still has it. That fallback is what lets a kubelet work with containerd 1.x. Plan the move to containerd 2 before the version after this one.",
    },
    {
      q: "Is Kubernetes 1.38 available on EKS, GKE and AKS?",
      a: "Managed services add a new version on their own schedule, usually after the upstream release. Check your provider's version page before you plan a date. The checks in this article are worth running earlier, since they apply whenever the version arrives.",
    },
  ],
};

export const headings: Heading[] = [
  { id: "should-you-upgrade", title: "Should you upgrade now?" },
  { id: "stops-a-component", title: "Changes that stop something from starting" },
  { id: "logins", title: "Logins: OIDC keys above 4096 bits" },
  { id: "strict-ip", title: "Manifests: strict IP addresses" },
  { id: "dashboards", title: "Dashboards and scripts that go quiet" },
  { id: "good-news", title: "What you get" },
  { id: "upgrade-order", title: "The order to do it in" },
];

const gates = `
# Self-managed control plane (kubeadm): gates passed to each component
kubectl -n kube-system get pods -l tier=control-plane -o yaml | grep -i "feature-gates"

# Kubelet: the configuration each node is really running with
for node in $(kubectl get nodes -o name | cut -d/ -f2); do
  echo "$node $(kubectl get --raw "/api/v1/nodes/$node/proxy/configz" | jq -c '.kubeletconfig.featureGates')"
done
`;

const subid = `
# On each node that runs pods with hostUsers: false
grep -H kubelet /etc/subuid /etc/subgid

# kubelet:65536:4294901760   start + count = 4294967296, one block too long
# kubelet:65536:4294836224   start + count = 4294901760, fine
`;

const envfile = `
# Text right after a closing single quote, in any .env file under this folder
grep -rnE --include='*.env' "^[^#']*='[^']*'[^[:space:]]" .

# KEY='value'#comment    rejected by the 1.38 kubelet
# KEY='value' # comment  fine
`;

const jwks = `
ISSUER=https://login.example.com   # your --oidc-issuer-url
curl -fsS "$(curl -fsS "$ISSUER/.well-known/openid-configuration" | jq -r .jwks_uri)" \\
  | jq -r '.keys[] | select(.kty == "RSA") | "\\(.kid) \\((.n | length) * 6 / 8 | floor | . * 8) bits"'
`;

const ips = `
# IPv4 addresses with a leading zero in any part
grep -rnoE '([0-9]{1,3}\\.){3}[0-9]{1,3}' manifests/ | grep -E '[:.]0[0-9]'

# IPv4 written inside IPv6
grep -rn '::ffff:' manifests/

# Or let a 1.36 or 1.37 cluster check everything, without changing anything
kubectl apply --dry-run=server -f manifests/ --recursive
`;

const criMetric = `
kubectl get --raw "/api/v1/nodes/<node>/proxy/metrics" | grep kubelet_cri_losing_support
kubectl get nodes -o custom-columns='NODE:.metadata.name,KUBELET:.status.nodeInfo.kubeletVersion,RUNTIME:.status.nodeInfo.containerRuntimeVersion'
`;

const stopSignal = `
spec:
  os:
    name: linux
  containers:
    - name: web
      image: registry.example.com/web:1.4   # your own image, built on Nginx
      lifecycle:
        stopSignal: SIGQUIT   # Nginx finishes open requests, then exits
`;

export default function Article() {
  return (
    <Prose>
      <p>
        Every Kubernetes changelog opens with a section called &ldquo;Urgent Upgrade Notes&rdquo; and the line &ldquo;No,
        really, you MUST read this before you upgrade&rdquo;. The one for{" "}
        <A href="https://github.com/kubernetes/kubernetes/blob/master/CHANGELOG/CHANGELOG-1.38.md">1.38</A> is long, and
        much of it concerns people who write scheduler plugins. This is the part that can affect an ordinary cluster, with a
        command to check each item before you touch anything.
      </p>

      <H2 id="should-you-upgrade">Should you upgrade now?</H2>
      <DataTable
        caption="Kubernetes versions and their end of life"
        head={["Version", "Released", "End of life", "What to do"]}
        rows={[
          ["1.38", "December 16, 2026", "February 28, 2028", "Try it on a test cluster"],
          ["1.37", "August 26, 2026", "October 28, 2027", "No hurry"],
          ["1.36", "April 22, 2026", "June 28, 2027", "Plan the next step"],
          ["1.35", "December 17, 2025", "February 28, 2027", "Move now"],
        ]}
      />
      <p>
        These are the project&rsquo;s own dates. Managed services set theirs, and the{" "}
        <A href="/tools/eks-version-support-calculator">EKS version calculator</A> shows Amazon&rsquo;s. For production, I
        would wait for 1.38.1, planned for January 12, 2027, unless you need something in 1.38 today. If you are on 1.35, the
        clock is the bigger problem: get to 1.36 or 1.37 first.
      </p>

      <H2 id="stops-a-component">Changes that stop something from starting</H2>
      <H3>Feature gates that no longer exist</H3>
      <p>
        A component that is given a feature gate it does not know refuses to start. That matters because these flags are
        often set once, forgotten, and then carried along for years. 1.38 removes a batch of them, among others:
      </p>
      <ul>
        <li>
          <strong>Scheduling:</strong> <code>PodSchedulingReadiness</code>, <code>SeparateTaintEvictionController</code>,{" "}
          <code>MatchLabelKeysInPodAffinity</code>, <code>DynamicResourceAllocation</code>
        </li>
        <li>
          <strong>Nodes:</strong> <code>NodeSwap</code>, <code>ExecProbeTimeout</code>, <code>KubeletTracing</code>,{" "}
          <code>SystemdWatchdog</code>, <code>SupplementalGroupsPolicy</code>
        </li>
        <li>
          <strong>API and storage:</strong> <code>RelaxedEnvironmentVariableValidation</code>,{" "}
          <code>ServiceAccountTokenPodNodeInfo</code>, <code>CRDValidationRatcheting</code>,{" "}
          <code>CustomResourceFieldSelectors</code>, <code>RecoverVolumeExpansionFailure</code>
        </li>
      </ul>
      <CodeBlock lang="bash" code={gates} />
      <p>
        Remove every one of these you find. The features themselves are on for good, so nothing is lost. The exceptions are{" "}
        <code>DRADeviceTaints</code> and <code>DRADeviceTaintRules</code>: they still exist but are locked on, so only a
        setting of <code>false</code> is a problem.
      </p>

      <H3>One ID range for user namespaces</H3>
      <p>
        This applies only if you run pods with <code>hostUsers: false</code> <em>and</em> gave the kubelet its own range of
        IDs. If that range reaches the very last possible ID, the 1.38 kubelet will not start.
      </p>
      <CodeBlock lang="bash" code={subid} />
      <p>
        Lower the count by at least one block of 65536. Then drain the node, or delete any pod stuck in{" "}
        <code>ContainerCreating</code> with a <code>FailedCreatePodSandBox</code> event, because the old kubelet may already
        have given it the bad range.
      </p>

      <H3>Env files with text after the quote</H3>
      <p>
        Pods can read environment variables from a file in a volume, using <code>fileKeyRef</code>. The kubelet used to
        ignore anything right after the closing quote. Now it rejects the line, and the container may not start. ConfigMaps
        and Secrets used as environment variables are not parsed this way and are not affected.
      </p>
      <CodeBlock lang="bash" code={envfile} />
      <p>These files are often written by an init container, so look at the scripts that create them as well.</p>

      <H2 id="logins">Logins: OIDC keys above 4096 bits</H2>
      <p>
        If people or pipelines sign in to your cluster through an external identity provider, the API server now rejects RSA
        signing keys larger than 4096 bits. The cause is a security update in the library that reads them. Few providers use
        such keys, but a company-run one might, and the symptom would be everybody locked out at once. This prints the size
        of each key:
      </p>
      <CodeBlock lang="bash" code={jwks} />
      <p>
        If you see more than 4096, have the provider switch to a smaller key first. Also make sure you have a way into the
        cluster that does not depend on OIDC, such as an admin client certificate, before you start.
      </p>

      <H2 id="strict-ip">Manifests: strict IP addresses</H2>
      <p>
        Kubernetes used to accept <code>10.0.0.010</code> as an address. Some programs read <code>010</code> as 8, others as
        10, so two components could disagree about where traffic goes. Built-in objects now refuse leading zeros and IPv4
        addresses written as IPv6, such as <code>::ffff:10.0.0.1</code>. This has been the default since 1.36. In 1.38 you
        can no longer switch it off, so a cluster that did so loses its exemption.
      </p>
      <CodeBlock lang="bash" code={ips} />
      <p>
        Custom resources, configuration files and command-line arguments are not covered by the rule. The{" "}
        <A href="/tools/kubernetes-manifest-checker">manifest checker</A> looks for the other classic upgrade problem, API
        versions that a release no longer serves.
      </p>

      <H2 id="dashboards">Dashboards and scripts that go quiet</H2>
      <p>These do not stop a cluster. They stop you from noticing something, which can be worse:</p>
      <DataTable
        caption="Smaller changes in 1.38 worth searching for"
        head={["If you use", "What changes", "Do this"]}
        rows={[
          ["apiserver_admission_webhook_rejection_count or ..._fail_open_count", "Deprecated", "Move alerts to the same names ending in _total"],
          ["scheduler_queued_entities and scheduler_queue_incoming_entities_total", "The label type is now called entity", "Update filters"],
          ["Memory metrics from Windows nodes", "They report committed memory, so they may jump", "Review alerts and autoscaling"],
          ["KUBECTL_REMOTE_COMMAND_WEBSOCKETS or KUBECTL_PORT_FORWARD_WEBSOCKETS", "Removed, kubectl always tries WebSockets first", "Allow WebSockets on any proxy in between"],
          ["kubectl label or annotate with --list and a change in one command", "Returns an error", "Split it into two commands"],
          ["StatefulSets with maxUnavailable as a percentage and a partition", "The percentage counts only the pods being updated", "Check the number is still what you want"],
        ]}
      />
      <Callout title="Look at your container runtime while you are here">
        <p>
          With containerd 1.x, the kubelet depends on an old fallback to learn the cgroup driver. It was due to go in 1.38
          and is now planned for 1.39. If the first command below prints a line, that node&rsquo;s runtime is too old for what
          comes next.
        </p>
      </Callout>
      <CodeBlock lang="bash" code={criMetric} />

      <H2 id="good-news">What you get</H2>
      <ul>
        <li>
          <strong>Pod-level resources are stable.</strong> You can set one CPU and memory budget for a whole pod instead of
          guessing a split between an application and its sidecars, and change it without recreating the pod.
        </li>
        <li>
          <strong>A stop signal in the pod spec</strong>, on by default. No more wrapper script or custom image because a
          program shuts down cleanly on something other than <code>SIGTERM</code>.
        </li>
        <li>
          <strong>Permissions on emptyDir volumes</strong>, on by default, with <code>emptyDir.mode</code>.
        </li>
        <li>
          <strong>Drain status on the node.</strong> <code>kubectl drain</code> now records whether a drain is in progress or
          finished, so scripts and colleagues can see it.
        </li>
      </ul>
      <CodeBlock lang="yaml" title="deployment.yaml (pod template excerpt)" code={stopSignal} />

      <H2 id="upgrade-order">The order to do it in</H2>
      <ol>
        <li>
          <strong>Run the checks above</strong> on the real cluster and on the repository your manifests come from. Fix what
          they find while you are still on the old version. Every fix here is valid there too.
        </li>
        <li>
          <strong>Check your add-ons.</strong> The CNI, CSI drivers, ingress or gateway controller, cert-manager and the
          autoscaler each publish the Kubernetes versions they support. This is the most common reason to wait.
        </li>
        <li>
          <strong>Back up etcd</strong> on a self-managed cluster, and test that you can restore it.
        </li>
        <li>
          <strong>Upgrade the control plane one minor version at a time.</strong> From 1.36, that is 1.37 first.
        </li>
        <li>
          <strong>Then the nodes</strong>, in small groups. They may stay up to three minor versions behind, so there is no
          need to do everything in one night. Check that{" "}
          <A href="/blog/kubernetes-pod-pending-failedscheduling">evicted pods have somewhere to go</A>.
        </li>
        <li>
          <strong>Then kubectl</strong> on laptops and in CI images. It should be within one minor version of the API server.
        </li>
      </ol>
      <p>
        This article was written a week after the release, so nobody had long experience with it yet. The useful work now is the
        first step.
        Old feature gates and strange IP addresses are easy to fix on a quiet afternoon, and much less so halfway through an
        upgrade.
      </p>
    </Prose>
  );
}
