// Checked on 2026-12-22 against: the Kubernetes docs (resource management, node-pressure eviction, cgroup v2, pod
// lifecycle, KubeletConfiguration v1beta1), the 1.28 and 1.32 changelogs (memory.oom.group, singleProcessOOMKill), the
// kubelet source (kubelet.go default, oom_watcher_linux.go, eviction/helpers.go), containerd's CRI event handling, the
// kernel's cgroup-v2.rst and mm/oom_kill.c, kube-state-metrics' pod metrics, Oracle's JDK 21 java page, the Node.js CLI
// docs, the Go runtime docs and GC guide, and the Amazon EKS and Amazon Managed Service for Prometheus user guides.
import type { PostMeta } from "@/lib/posts";
import CodeBlock from "@/components/site/CodeBlock";
import { A, Callout, DataTable, H2, H3, Prose, type Heading } from "@/components/blog/Prose";

export const meta: PostMeta = {
  slug: "kubernetes-oomkilled-exit-code-137",
  title: "Kubernetes OOMKilled and exit code 137: confirm it, fix it, alert on it",
  seoTitle: "Kubernetes OOMKilled (exit code 137): causes, fix and alert",
  description:
    "What OOMKilled means, when exit code 137 is not about memory, how to tell a container limit from a full node, how to size limits, and a Prometheus alert.",
  date: "2026-12-22",
  tags: ["Kubernetes", "Prometheus", "Monitoring"],
  readingMinutes: 10,
  service: "docker-kubernetes",
  cta: "Pods getting OOMKilled and nobody sure what the limits should be? I can measure what your workloads use, set requests and limits from it, and add the alerts.",
  summary:
    "OOMKilled means the Linux kernel killed a process in your container because memory ran out, usually at the container's own limit. Exit code 137 only means SIGKILL, so read the Reason next to it: Error points to a probe or an expired grace period instead. Fix the leak or raise the limit from measured usage, then alert on it.",
  faqs: [
    {
      q: "What is the difference between OOMKilled and exit code 137?",
      a: "Exit code 137 is 128 + 9: the process was ended by SIGKILL, whoever sent it. OOMKilled is the reason Kubernetes records when the kernel's out-of-memory killer did it. A container that ignores SIGTERM after a failed liveness probe also ends with 137, but with the reason Error.",
    },
    {
      q: "Is an evicted pod the same as an OOMKilled pod?",
      a: "No. An OOM kill is done by the kernel, and the container restarts in the same pod according to its restartPolicy. An eviction is done by the kubelet when the node runs low on memory: the pod is marked Failed with reason Evicted, and its controller creates a new pod.",
    },
    {
      q: "How do I alert on OOMKilled pods in Prometheus?",
      a: "With kube-state-metrics, combine kube_pod_container_status_last_terminated_reason{reason=\"OOMKilled\"} == 1 with an increase in kube_pod_container_status_restarts_total over the last 10 minutes. The restart check lets the alert resolve, because the last terminated reason stays set until the container terminates again.",
    },
    {
      q: "Does Kubernetes kill the whole container when one process runs out of memory?",
      a: "On cgroup v2 nodes, yes, by default since Kubernetes 1.28: the kubelet sets memory.oom.group, so every process in the container is killed together. Since 1.32, setting singleProcessOOMKill: true in the kubelet configuration goes back to killing only the chosen process, as on cgroup v1.",
    },
  ],
};

export const headings: Heading[] = [
  { id: "what-it-means", title: "What OOMKilled means" },
  { id: "three-lookalikes", title: "OOMKilled, plain 137 and Evicted" },
  { id: "confirm-it", title: "How to confirm it" },
  { id: "limit-or-node", title: "Container limit or full node?" },
  { id: "cgroup-v2", title: "Why the whole container dies on cgroup v2" },
  { id: "sizing", title: "Setting requests and limits from measurements" },
  { id: "runtimes", title: "Telling the runtime about the limit" },
  { id: "prometheus-alert", title: "A Prometheus alert for OOMKilled pods" },
];

const describe = `
kubectl describe pod api-7c9d5b6f4d-x2k8p -n shop

    State:          Running
    Last State:     Terminated
      Reason:       OOMKilled
      Exit Code:    137
    Restart Count:  5
    Limits:
      memory:  512Mi
    Requests:
      memory:  256Mi
`;

const jsonpath = `
kubectl get pod api-7c9d5b6f4d-x2k8p -n shop -o jsonpath='{range .status.containerStatuses[*]}{.name}{"\\t"}{.lastState.terminated.reason}{"\\t"}{.lastState.terminated.exitCode}{"\\t"}{.lastState.terminated.finishedAt}{"\\n"}{end}'
`;

const allPods = `
kubectl get pods -A -o json | jq -r '
  .items[] | . as $p | .status.containerStatuses[]?
  | select(.lastState.terminated.reason == "OOMKilled")
  | [$p.metadata.namespace, $p.metadata.name, .name, .restartCount, .lastState.terminated.finishedAt] | @tsv'
`;

const nodeEvents = `
# Which node was the pod on?
kubectl get pod api-7c9d5b6f4d-x2k8p -n shop -o wide

# Events recorded against nodes, cluster-wide
kubectl get events -A --field-selector involvedObject.kind=Node --sort-by=.metadata.creationTimestamp

# The node's own conditions and what is requested on it
kubectl describe node NODE_NAME
`;

const kernelLog = `
# On the node (SSH, SSM or a privileged debug pod)
journalctl -k | grep -i "out of memory"
`;

const kubeletConfig = `
apiVersion: kubelet.config.k8s.io/v1beta1
kind: KubeletConfiguration
singleProcessOOMKill: true   # kill one process, not the whole container
`;

const measure = `
# Highest working set per container over the last 7 days
max by (namespace, pod, container) (
  max_over_time(container_memory_working_set_bytes{namespace="shop", container="api"}[7d])
)

# What it stays under 95% of the time
max by (namespace, pod, container) (
  quantile_over_time(0.95, container_memory_working_set_bytes{namespace="shop", container="api"}[7d])
)
`;

const resources = `
containers:
  - name: api
    resources:
      requests:
        memory: 384Mi   # what it uses at a normal peak
      limits:
        memory: 512Mi   # above the highest peak you have measured
`;

const alertRule = `
groups:
  - name: kubernetes-oom
    rules:
      - alert: KubeContainerOOMKilled
        expr: |
          (kube_pod_container_status_last_terminated_reason{reason="OOMKilled"} == 1)
          and on (namespace, pod, container)
          (increase(kube_pod_container_status_restarts_total[10m]) > 0)
        labels:
          severity: warning
        annotations:
          summary: "{{ $labels.namespace }}/{{ $labels.pod }} ({{ $labels.container }}) was OOMKilled"
          description: "The container used more memory than its limit and was killed in the last 10 minutes."
`;

const testPod = `
# The Kubernetes docs' example: allocates 250 MiB under a 100 MiB limit
kubectl create namespace mem-example
kubectl apply -n mem-example -f https://k8s.io/examples/pods/resource/memory-request-limit-2.yaml
kubectl get pod memory-demo-2 -n mem-example --watch

kubectl delete namespace mem-example
`;

const noRestart = `
kube_pod_container_status_terminated_reason{reason="OOMKilled"} == 1
`;

export default function Article() {
  return (
    <Prose>
      <p>
        A container restarts, <code>kubectl describe pod</code> says exit code 137, and someone doubles the memory
        limit. Sometimes that is right. Sometimes the kill had nothing to do with memory, or the node was full and the
        limit was fine. This article covers how to tell which one you have, how to set the limit from numbers, and how
        to get told next time.
      </p>

      <H2 id="what-it-means">What OOMKilled means</H2>
      <p>
        A container&apos;s memory limit is set on its Linux cgroup, and the kernel enforces it. When usage reaches the
        limit and the kernel cannot reclaim enough, its out-of-memory (OOM) killer ends a process with{" "}
        <code>SIGKILL</code>. The container runtime sees that and reports <code>OOMKilled</code> as the reason. There is
        no warning signal and no graceful shutdown, so the logs usually just stop.
      </p>
      <p>
        CPU works differently: a container at its CPU limit is slowed down, not killed. The{" "}
        <A href="https://kubernetes.io/docs/concepts/configuration/manage-resources-containers/#how-pods-with-resource-limits-are-run">
          Kubernetes documentation on requests and limits
        </A>{" "}
        describes both. After an OOM kill, the kubelet restarts the container if the pod&apos;s{" "}
        <code>restartPolicy</code> allows it. If it
        keeps happening, the pod shows <code>CrashLoopBackOff</code>; the back-off and the other causes of it are in{" "}
        <A href="/blog/kubernetes-crashloopbackoff">Kubernetes CrashLoopBackOff</A>.
      </p>

      <H2 id="three-lookalikes">OOMKilled, plain 137 and Evicted</H2>
      <p>
        Exit code 137 is 128 + 9, and signal 9 is <code>SIGKILL</code>. It says how the process ended, not who ended
        it. Three different events get mixed up here:
      </p>
      <DataTable
        caption="OOMKilled compared with a grace-period kill and a node-pressure eviction"
        head={["What you see", "Who killed it", "What to look at"]}
        rows={[
          [
            "Reason OOMKilled, exit code 137",
            "The kernel, because memory ran out",
            "The memory limit, the application's usage, and the node",
          ],
          [
            "Reason Error, exit code 137",
            "Usually the kubelet: it sent SIGTERM, the grace period ran out, then SIGKILL",
            "Events for a failed liveness or startup probe, and how the app handles SIGTERM",
          ],
          [
            "Pod status Failed, reason Evicted",
            "The kubelet, to protect a node that is short of memory, disk or process IDs",
            "The pod's message, the node's conditions, and usage compared with requests",
          ],
        ]}
      />
      <p>
        For the second row, raising the memory limit changes nothing. Fix the probe or the shutdown handling; the article
        on{" "}
        <A href="/blog/kubernetes-liveness-readiness-startup-probes">liveness, readiness and startup probes</A> covers
        the settings.
      </p>
      <p>
        Eviction is a separate mechanism. By default on Linux, the kubelet starts evicting when the node has less than
        100Mi of memory available. The{" "}
        <A href="https://kubernetes.io/docs/concepts/scheduling-eviction/node-pressure-eviction/">
          node-pressure eviction page
        </A>{" "}
        explains the order: pods using more than they requested go first, sorted by priority and then by how far over they
        are. The evicted pod&apos;s message starts with <code>The node was low on resource: memory.</code> The pod is not
        restarted; its Deployment or StatefulSet creates a replacement.
      </p>
      <Callout title="A missing OOMKilled is not proof">
        <p>
          containerd&apos;s own source notes that OOM detection can miss a kill when the container&apos;s cgroup is removed
          before its counters are read. If you see 137 with <code>Error</code> and no probe failure or pod deletion to
          explain it, check the node&apos;s kernel log as shown below.
        </p>
      </Callout>

      <H2 id="confirm-it">How to confirm it</H2>
      <H3>1. Read the last state</H3>
      <CodeBlock lang="bash" title="output shortened" code={describe} />
      <p>
        <strong>Last State</strong> is the run that died; <strong>State</strong> is the one running now. Check the limit in
        the same output, because it may not be the one in your manifest: a LimitRange in the namespace can set a default.
        The <A href="/tools/kubernetes-pod-troubleshooter">pod troubleshooter</A> reads these fields from a pasted description.
        To get the reason, exit code and time for every container in the pod on one line each:
      </p>
      <CodeBlock lang="bash" code={jsonpath} />
      <p>
        To list every container in the cluster whose last termination was an OOM kill (needs <code>jq</code>):
      </p>
      <CodeBlock lang="bash" code={allPods} />

      <H3>2. Look at the node</H3>
      <CodeBlock lang="bash" code={nodeEvents} />
      <p>
        A <code>SystemOOM</code> event with the message <code>System OOM encountered</code> comes from the kubelet and
        means the node itself ran out of memory. An <code>OOMKilling</code> event comes from node-problem-detector, if
        your cluster runs it, and quotes the kernel line for any OOM kill. Kubernetes events expire, so look soon after
        the kill.
      </p>

      <H2 id="limit-or-node">Container limit or full node?</H2>
      <p>
        <code>OOMKilled</code> does not always mean the container hit its own limit. On cgroup v2, containerd reads the
        cgroup&apos;s <code>oom_kill</code> counter, which the{" "}
        <A href="https://docs.kernel.org/admin-guide/cgroup-v2.html">kernel documentation</A> defines as processes killed by
        any kind of OOM killer. A container well under its limit can be the victim when the whole node runs out. The
        kernel log settles it:
      </p>
      <CodeBlock lang="bash" code={kernelLog} />
      <ul>
        <li>
          <code>Memory cgroup out of memory: Killed process ...</code> means a cgroup limit was reached: the
          container&apos;s, or a pod-level one.
        </li>
        <li>
          <code>Out of memory: Killed process ...</code> means the node had no memory left.
        </li>
      </ul>
      <p>
        When the node runs out before the kubelet can evict anything, the kernel picks a victim by score. The kubelet
        influences that through <code>oom_score_adj</code>: -997 for Guaranteed pods, 1000 for BestEffort, and in between
        for Burstable, where a larger memory request gives more protection. So the fix for a full node is different from
        the fix for a low limit: set honest memory requests so the scheduler stops overfilling the node, and find the pod
        that uses far more than it requested. That pod may not be the one that was killed.
      </p>

      <H2 id="cgroup-v2">Why the whole container dies on cgroup v2</H2>
      <p>
        If a container runs several processes, such as a web server with workers, the OOM killer used to end only one of
        them. If that was not the main process, the container carried on with a worker missing. Since{" "}
        <A href="https://github.com/kubernetes/kubernetes/pull/117793">Kubernetes 1.28</A>, on nodes with cgroup v2, the
        kubelet sets <code>memory.oom.group</code> on container cgroups, and the kernel kills every process in the
        container together.
      </p>
      <p>
        That is a clean failure, but it surprises applications built to lose one worker and replace it, such as a job
        runner that forks a process per job. Kubernetes 1.32 added a{" "}
        <A href="https://kubernetes.io/docs/reference/config-api/kubelet-config.v1beta1/">kubelet setting</A> to
        go back to the old behaviour:
      </p>
      <CodeBlock lang="yaml" title="kubelet configuration" code={kubeletConfig} />
      <p>
        The default on cgroup v2 is still <code>false</code>, so the whole container is killed. On cgroup v1 only{" "}
        <code>true</code> is allowed. It applies to a whole node, not to one pod. To see which version a node uses, run{" "}
        <code>stat -fc %T /sys/fs/cgroup/</code> on it: <code>cgroup2fs</code> means v2.
      </p>

      <H2 id="sizing">Setting requests and limits from measurements</H2>
      <p>
        First decide whether the usage is legitimate. Plot the container&apos;s memory over several days. A line that
        climbs steadily and drops only at each restart suggests a leak, and a higher limit only delays the next kill. A line that
        jumps with traffic, a batch job or a large upload is a sizing problem.
      </p>
      <p>
        <code>kubectl top pod --containers</code> shows usage now. For sizing you need the history. With Prometheus
        scraping the kubelet&apos;s cAdvisor metrics:
      </p>
      <CodeBlock lang="promql" code={measure} />
      <p>Then set the two numbers for what each one does:</p>
      <ul>
        <li>
          <strong>Request:</strong> what the container uses at a normal peak. The scheduler places pods by requests, and
          staying under the request keeps the pod out of the first group to be evicted.
        </li>
        <li>
          <strong>Limit:</strong> above the highest usage you have measured, with room for growth. Setting it equal to
          the request means the scheduler has reserved everything the container is allowed to use, which is the safest
          choice for anything you do not want killed because of a busy node.
        </li>
      </ul>
      <CodeBlock lang="yaml" title="example values; use your own measurements" code={resources} />
      <p>Three things distort the measurement:</p>
      <ul>
        <li>
          <strong>A container that is being killed never shows its real peak.</strong> The graph stops at the limit. Raise
          the limit for a while, measure, then lower it.
        </li>
        <li>
          <strong>Metrics are samples.</strong> A spike that lasts a second can kill the container between two scrapes and
          never appear in the graph.
        </li>
        <li>
          <strong>Memory-backed volumes count.</strong> Files in an <code>emptyDir</code> with{" "}
          <code>medium: Memory</code> are charged to the container as memory.
        </li>
      </ul>
      <p>
        Check the unit too. <code>400m</code> of memory is 0.4 bytes; you want <code>400Mi</code>. The{" "}
        <A href="/tools/kubernetes-resource-calculator">Kubernetes resource calculator</A> shows the QoS class for the
        values you choose and how many such pods fit on a node.
      </p>

      <H2 id="runtimes">Telling the runtime about the limit</H2>
      <p>
        A garbage-collected runtime decides for itself how large its heap may grow. If that does not match the container
        limit, the kernel steps in first. The heap is only part of the total, so leave room for threads, native libraries
        and buffers.
      </p>
      <DataTable
        caption="Memory settings by language runtime"
        head={["Runtime", "Setting", "What its documentation says"]}
        rows={[
          [
            "Java (HotSpot)",
            "-XX:MaxRAMPercentage=75",
            "Maximum heap as a percentage of available memory. The default is 25 percent. Container support is on by default on Linux",
          ],
          [
            "Node.js",
            "NODE_OPTIONS=--max-old-space-size=384",
            "Limit for V8's old memory section, in MiB. The docs suggest 1536 on a 2 GiB machine",
          ],
          [
            "Go 1.19+",
            "GOMEMLIMIT=460MiB",
            "Soft limit for all memory the Go runtime manages. Off by default. The guide suggests 5-10% headroom in a container",
          ],
        ]}
      />
      <p>
        The Node.js and Go values are examples for a 512Mi limit, using those proportions. Sources:{" "}
        <A href="https://docs.oracle.com/en/java/javase/21/docs/specs/man/java.html">the java command</A>,{" "}
        <A href="https://nodejs.org/api/cli.html#--max-old-space-sizesize-in-mib">Node.js command-line options</A> and{" "}
        <A href="https://go.dev/doc/gc-guide#Memory_limit">the Go GC guide</A>.
      </p>
      <p>
        Old versions are a separate trap. A runtime that cannot read cgroup v2 limits may size its heap from the whole
        node&apos;s memory. The{" "}
        <A href="https://kubernetes.io/docs/concepts/architecture/cgroups/">Kubernetes cgroup v2 page</A> lists OpenJDK
        8u372, 11.0.16 and 15 or later, and Node.js 20.3.0 or later, as versions that read them.
      </p>
      <p>
        If the logs end with <code>java.lang.OutOfMemoryError</code> or{" "}
        <code>JavaScript heap out of memory</code>, the runtime reached its own heap limit, not the container&apos;s. That is
        a different failure, and raising only the Kubernetes limit may not help if the heap size is fixed by a flag.
      </p>

      <H2 id="prometheus-alert">A Prometheus alert for OOMKilled pods</H2>
      <p>
        One OOM kill in a Deployment with several replicas is easy to miss: the container restarts and the pod
        looks healthy again. This rule fires when it happens. It needs{" "}
        <A href="https://github.com/kubernetes/kube-state-metrics/blob/main/docs/metrics/workload/pod-metrics.md">
          kube-state-metrics
        </A>
        , and it is the same rule as in the{" "}
        <A href="/blog/kubernetes-prometheus-alert-rules">Prometheus alert rules for Kubernetes</A> article:
      </p>
      <CodeBlock lang="yaml" title="oom.rules.yml" download="oom.rules.yml" code={alertRule} />
      <ul>
        <li>
          <strong>Why two metrics.</strong> The last terminated reason stays <code>OOMKilled</code> until the container
          terminates again, possibly for weeks. Requiring a restart in the last 10 minutes makes the alert resolve.
        </li>
        <li>
          <strong>Why no <code>for:</code>.</strong> The kill has already happened. Waiting only risks missing it.
        </li>
        <li>
          <strong>Why warning.</strong> One kill rarely needs a person at night. If it repeats, the crash loop alert in the
          same article picks it up.
        </li>
      </ul>
      <p>
        The rule depends on a restart, so it does not see containers that are never restarted, such as a Job with{" "}
        <code>restartPolicy: Never</code>. For those, alert on the current state instead. It keeps firing until the pod is
        deleted:
      </p>
      <CodeBlock lang="promql" code={noRestart} />
      <p>
        Init containers, including sidecars declared as init containers, have their own metrics with the prefix{" "}
        <code>kube_pod_init_container_status_</code>. Evicted pods are not OOM kills and need the node pressure alert.
      </p>
      <H3>On Amazon EKS</H3>
      <p>
        The rule is the same. Check that kube-state-metrics is running and being scraped; Amazon EKS offers it as a{" "}
        <A href="https://docs.aws.amazon.com/eks/latest/userguide/community-addons.html">community add-on</A>. If you use
        Amazon Managed Service for Prometheus, its{" "}
        <A href="https://docs.aws.amazon.com/prometheus/latest/userguide/AMP-Ruler.html">rules files</A> have the same
        format as standalone Prometheus, so you can upload the file above as it is. With the Prometheus Operator, put the
        groups in a <code>PrometheusRule</code>. The{" "}
        <A href="/tools/prometheus-alert-rule-builder">Prometheus alert rule builder</A> writes this alert in either form,
        limited to a namespace if you want, along with one that warns when a container nears its memory limit.
      </p>
      <H3>Test it before you need it</H3>
      <CodeBlock lang="bash" code={testPod} />
      <p>
        The pod is OOMKilled and restarted repeatedly. Leave it for a few minutes and check that the alert reaches the
        place where you read alerts, then delete the namespace.
      </p>
    </Prose>
  );
}
