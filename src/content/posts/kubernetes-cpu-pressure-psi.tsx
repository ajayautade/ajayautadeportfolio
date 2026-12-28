// Checked on 27 December 2026 against the Kubernetes blog post of 1 December 2026 on PSI and the Kubernetes page on PSI metrics.
// The table in "Same usage, different day" is from runs on a 4-CPU Linux machine (kernel 6.18): busy loops pinned to two CPUs,
// and one loop with a quota of half a CPU, each measured for 15 seconds from /proc/pressure/cpu. It was not a Kubernetes node.
// The kubectl, jq and PromQL lines follow the docs and were not run against a cluster; the jq filters were run on a sample document.
import type { PostMeta } from "@/lib/posts";
import CodeBlock from "@/components/site/CodeBlock";
import { A, DataTable, H2, Prose, type Heading } from "@/components/blog/Prose";

export const meta: PostMeta = {
  slug: "kubernetes-cpu-pressure-psi",
  title: "The node says 40% CPU and the app is slow. Look at CPU pressure",
  seoTitle: "Kubernetes CPU pressure (PSI): find pods that are waiting",
  description:
    "CPU usage shows how busy a node is, not who is waiting. How to read PSI pressure metrics in Kubernetes, and tell a full node from a tight CPU limit.",
  date: "2026-12-27",
  tags: ["Kubernetes", "Monitoring", "Prometheus", "Reliability"],
  readingMinutes: 6,
  service: "monitoring-observability",
  cta: "Slow app, and every dashboard is green? I can add pressure metrics to your monitoring, find out which pods are waiting, and set requests and limits that fit.",
  summary:
    "CPU usage tells you how much work was done. CPU pressure tells you how long something had to wait for a CPU. Kubernetes 1.36 and later report it for every node, pod and container. High pressure on a full node means too much work for it. High pressure on a pod while the node is quiet nearly always means the pod's CPU limit is too low.",
  faqs: [
    {
      q: "What is a good value for CPU pressure in Kubernetes?",
      a: "There is no number that fits everyone. A batch job can run at high pressure and nobody minds, while an API may feel slow much earlier. Write down the value during a normal busy hour, and look into it when it rises well above that.",
    },
    {
      q: "Do I need cgroup v2 for PSI metrics in Kubernetes?",
      a: "Yes. The node needs cgroup v2 and a Linux kernel of 4.20 or newer that was built with PSI support. Some distributions build it in but leave it off, and then you add psi=1 to the kernel command line and reboot.",
    },
  ],
};

export const headings: Heading[] = [
  { id: "same-usage", title: "Same usage, different day" },
  { id: "read-it", title: "How to read the numbers" },
  { id: "node", title: "Ask a node" },
  { id: "pods", title: "Find the pods that wait" },
  { id: "what-to-do", title: "What to do about it" },
  { id: "prometheus", title: "Put it on a graph" },
  { id: "nothing-there", title: "If the numbers aren't there" },
];

const raw = `
$ cat /proc/pressure/cpu
some avg10=93.13 avg60=37.01 avg300=9.11 total=29149038
full avg10=0.00 avg60=0.00 avg300=0.00 total=0
`;

const node = `
NODE=ip-10-0-1-12.eu-west-1.compute.internal
kubectl get --raw "/api/v1/nodes/$NODE/proxy/stats/summary" |
  jq '{cores: (.node.cpu.usageNanoCores / 1e9), some: .node.cpu.psi.some}'
`;

const pods = `
kubectl get --raw "/api/v1/nodes/$NODE/proxy/stats/summary" |
  jq -r '.pods[] | [(.cpu.psi.some.avg60 // 0), ((.cpu.usageNanoCores // 0) / 1e9),
         .podRef.namespace + "/" + .podRef.name] | @tsv' |
  sort -rn | head
`;

const podsOut = `
74.8   0.49   shop/checkout-7c9d
12.1   0.92   shop/search-5b4f
0.3    0.05   kube-system/coredns-9xk
`;

const promql = `
# share of time that something in the pod was waiting for a CPU, 0 to 1
sum by (namespace, pod) (
  rate(container_pressure_cpu_waiting_seconds_total{container!=""}[5m])
)
`;

const throttle = `
sum by (namespace, pod) (rate(container_cpu_cfs_throttled_periods_total{container!=""}[5m]))
/
sum by (namespace, pod) (rate(container_cpu_cfs_periods_total{container!=""}[5m]))
`;

const alert = `
- alert: PodWaitingForCPU
  expr: |
    max by (namespace, pod) (
      rate(container_pressure_cpu_waiting_seconds_total{container!="", namespace="shop"}[10m])
    ) > 0.25
  for: 15m
  labels:
    severity: warning
  annotations:
    summary: "{{ $labels.pod }} spends over a quarter of its time waiting for a CPU"
`;

export default function Article() {
  return (
    <Prose>
      <p>
        Support says checkout is slow. You open the dashboard and the node is at 40% CPU, the pod isn&rsquo;t doing much, memory is fine. So it can&rsquo;t
        be the CPU, and you spend the afternoon on the database.
      </p>
      <p>
        It can be the CPU. Usage tells you how much work got done. It doesn&rsquo;t tell you that something was standing in a queue. Linux keeps a separate
        number for that, called pressure, and Kubernetes has reported it as a stable feature since version 1.36.
      </p>

      <H2 id="same-usage">Same usage, different day</H2>
      <p>Here are three little tests on a Linux machine with 4 CPUs. Each program does nothing but keep a CPU busy:</p>
      <DataTable
        caption="CPU used and CPU pressure over 15 seconds"
        head={["Test", "CPU used", "Pressure"]}
        rows={[
          ["2 programs on 2 CPUs", "2.0", "0%"],
          ["6 programs on the same 2 CPUs", "2.0", "99%"],
          ["1 program, limited to half a CPU, 3.5 CPUs idle", "0.5", "50%"],
        ]}
      />
      <p>
        Look at the first two rows. A usage graph draws the same flat line for both. In the second one, though, there were three programs for
        every CPU, and somebody was waiting practically all the time.
      </p>
      <p>
        The third row is the slow checkout. The machine was almost empty and the program still waited half of the time, because its limit
        didn&rsquo;t let it use what was free. The Kubernetes team did{" "}
        <A href="https://kubernetes.io/blog/2026/12/01/using-psi-to-diagnose-kubernetes-resource-contention/">the same kind of test on a real cluster</A>{" "}
        and saw the same thing: a pod with a 500m limit used 0.51 of a core and showed 75% pressure on a node that was mostly idle.
      </p>

      <H2 id="read-it">How to read the numbers</H2>
      <p>This is the raw version on any recent Linux machine, taken during the second test:</p>
      <CodeBlock lang="text" code={raw} />
      <p>
        <code>some</code> is the share of time in which at least one task was waiting. <code>avg10</code>, <code>avg60</code> and{" "}
        <code>avg300</code> are the last 10 seconds, minute and five minutes. If the first is much higher than the last, it has just
        started. If they&rsquo;re all high, it&rsquo;s been going on for a while. <code>total</code> only ever goes up, in microseconds, and it&rsquo;s
        what Prometheus uses.
      </p>
      <p>
        <code>full</code> means that everything was stuck at once. For a whole machine and its CPU that line stays at zero, so ignore it there. For
        memory and disk it&rsquo;s the bad one.
      </p>

      <H2 id="node">Ask a node</H2>
      <p>You don&rsquo;t need anything installed. The kubelet already has the numbers:</p>
      <CodeBlock lang="bash" code={node} />
      <p>
        Your user needs access to <code>nodes/proxy</code> for this. That&rsquo;s a strong permission, so use your admin account and don&rsquo;t hand it out to
        everyone just for a graph.
      </p>

      <H2 id="pods">Find the pods that wait</H2>
      <p>Same address, but sorted by who waited most in the last minute:</p>
      <CodeBlock lang="bash" code={pods} />
      <p>Pressure comes first, then the cores in use, then the name. With made-up pods it looks like this:</p>
      <CodeBlock lang="text" code={podsOut} />
      <p>
        <code>checkout</code> uses half a core and waits three quarters of the time. If its limit is 500m, you&rsquo;ve found it. <code>search</code> uses
        nearly a full core and hardly waits, so it&rsquo;s busy and fine.
      </p>

      <H2 id="what-to-do">What to do about it</H2>
      <p>Put the pod and its node next to each other:</p>
      <DataTable
        caption="What the combination means"
        head={["Pod waits", "Node", "What it is", "What to change"]}
        rows={[
          ["A lot", "Quiet", "The pod's own CPU limit", "Raise the limit or take it off"],
          ["A lot", "Waits too, and is full", "Too much on this node", "Correct the requests, add a node"],
          ["Hardly", "Full", "A busy node doing its job", "Nothing"],
          ["Hardly", "Quiet", "Not the CPU", "Database, network, locks"],
        ]}
      />
      <p>
        The first row is the one people find hard to believe. A CPU limit counts in slices of a tenth of a second. A program with a limit of 500m
        gets 50 milliseconds in each slice, and if it needs 80 to answer a request, it&rsquo;s put on hold until the next one. The visitor
        waits, and the averages look relaxed.
      </p>
      <p>
        For most web services, a CPU request with no CPU limit works well. Keep the memory limit. It has another
        side, though: a runaway pod can then use whatever is free on the node. The requests still protect its neighbours, as long as they&rsquo;re honest.
        If your platform needs limits, for example because customers share the nodes, raise this one until the pressure is gone at the
        busiest hour.
      </p>
      <p>
        In the second row, look at the requests first. The scheduler packs nodes by what pods ask for, not by what they use. Ten pods that ask for 100m and use 800m will fit
        on a small node on paper. The{" "}
        <A href="/tools/kubernetes-resource-calculator">resource calculator</A> helps to work out better numbers.
      </p>

      <H2 id="prometheus">Put it on a graph</H2>
      <p>
        If Prometheus already collects the kubelet&rsquo;s cAdvisor metrics, and most setups do, the counter is there. This turns it into a share of time:
      </p>
      <CodeBlock lang="promql" code={promql} />
      <p>
        A pod with several containers can go above 1, because the shares add up. To see whether a limit is behind it, put the throttling metric right
        under it:
      </p>
      <CodeBlock lang="promql" code={throttle} />
      <p>If both move together, it&rsquo;s the limit. If only the pressure goes up, the pod is competing with its neighbours.</p>
      <p>And <A href="/tools/prometheus-alert-rule-builder">an alert</A>, for the few services where waiting costs you something:</p>
      <CodeBlock lang="yaml" code={alert} />
      <p>
        The 0.25 is a placeholder. The Kubernetes team says there&rsquo;s no universal threshold, and I agree: a nightly report at 0.9 is doing exactly what it should. Let the
        graph run for a week, see what a normal busy hour looks like, then choose. If you already have the usual{" "}
        <A href="/blog/kubernetes-prometheus-alert-rules">throttling alert</A> and mute it every week, this one is a good
        replacement, because it measures time lost and not how often a limit was touched.
      </p>

      <H2 id="nothing-there">If the numbers aren&rsquo;t there</H2>
      <p>
        An empty <code>psi</code> field usually has one of these causes, all listed on{" "}
        <A href="https://kubernetes.io/docs/reference/instrumentation/understand-psi-metrics/">the Kubernetes page</A>:
      </p>
      <ul>
        <li>The node still uses cgroup v1. Run <code>stat -fc %T /sys/fs/cgroup</code> on it. You want <code>cgroup2fs</code>.</li>
        <li>PSI is built into the kernel but switched off. Then <code>/proc/pressure</code> doesn&rsquo;t work either, and you need <code>psi=1</code> at boot.</li>
        <li>The cluster is older than 1.36, where the feature may not be on yet.</li>
      </ul>
      <p>
        Windows nodes don&rsquo;t have it. For everything else it costs you one graph, and it answers a question you&rsquo;ve probably argued about before: is it
        the CPU or not?
      </p>
    </Prose>
  );
}
