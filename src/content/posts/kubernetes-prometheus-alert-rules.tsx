// Metric names checked on 2026-12-09 against the kube-state-metrics docs (pod, job, deployment, node and HPA
// metrics) and the kubernetes-mixin alert sources; rules validated with this site's Prometheus rule checker.
import type { PostMeta } from "@/lib/posts";
import CodeBlock from "@/components/site/CodeBlock";
import { A, Callout, DataTable, H2, Prose, type Heading } from "@/components/blog/Prose";

export const meta: PostMeta = {
  slug: "kubernetes-prometheus-alert-rules",
  title: "Prometheus alert rules every Kubernetes cluster needs (copy and paste)",
  description:
    "Fourteen Prometheus alert rules for Kubernetes, ready to copy: CrashLoopBackOff, OOMKilled, pods not ready, missing replicas, failed Jobs, node NotReady, volumes filling up, CPU throttling and a Watchdog, with what each one means.",
  date: "2026-12-07",
  tags: ["Kubernetes", "Prometheus", "Monitoring"],
  readingMinutes: 10,
  service: "monitoring-observability",
  cta: "Alerts that never fire, or fire all night? I can set up Prometheus rules and routing that page you only for things that need a person.",
  summary:
    "Start with fourteen rules: crash loops, OOM kills, pods stuck in Pending, Deployments missing replicas, maxed-out autoscalers, failed Jobs, containers near their memory limit, CPU throttling above 25%, nodes not ready or under pressure, volumes below 3% free or full within 4 days, scrape targets down, and an always-firing Watchdog. They need kube-state-metrics plus kubelet and cAdvisor metrics.",
  faqs: [
    {
      q: "How do I alert on CrashLoopBackOff in Prometheus?",
      a: "Use kube-state-metrics: max_over_time(kube_pod_container_status_waiting_reason{reason=\"CrashLoopBackOff\"}[5m]) >= 1 with for: 15m. The max_over_time keeps the alert steady while the container briefly leaves the waiting state between restarts.",
    },
    {
      q: "How do I get an alert when a pod is OOMKilled?",
      a: "Combine kube_pod_container_status_last_terminated_reason{reason=\"OOMKilled\"} == 1 with an increase in kube_pod_container_status_restarts_total over the last 10 minutes. The restart check stops the alert firing forever, because the last terminated reason stays set until the next termination.",
    },
    {
      q: "Why are my PrometheusRule alerts not showing up in Prometheus?",
      a: "With the Prometheus Operator, Prometheus only loads PrometheusRule objects that match its ruleSelector. With kube-prometheus-stack that usually means a label matching the Helm release. Compare the rule's labels with the ruleSelector on the Prometheus object.",
    },
    {
      q: "What is the Watchdog alert in Prometheus?",
      a: "An alert whose expression is vector(1), so it is always firing. You route it to a dead man's switch service; if it stops arriving, Prometheus or Alertmanager is down and none of your other alerts would reach you either.",
    },
    {
      q: "How do I alert before a Kubernetes persistent volume is full?",
      a: "Divide kubelet_volume_stats_available_bytes by kubelet_volume_stats_capacity_bytes. Alert as critical below 3% free, and as a warning when less than 15% is free and predict_linear over the last 6 hours says it runs out within 4 days.",
    },
  ],
};

export const headings: Heading[] = [
  { id: "before-you-start", title: "Before you start" },
  { id: "workloads", title: "Workloads: crash loops, OOM kills, stuck pods" },
  { id: "resources", title: "Resources: memory limits and CPU throttling" },
  { id: "nodes-and-storage", title: "Nodes and storage" },
  { id: "monitoring-itself", title: "Watching the monitoring itself" },
  { id: "loading-the-rules", title: "Loading the rules" },
  { id: "routing", title: "Who gets woken up" },
  { id: "what-not-to-alert-on", title: "What not to alert on" },
];

const workloads = `
groups:
  - name: kubernetes-workloads
    rules:
      - alert: KubePodCrashLooping
        expr: max_over_time(kube_pod_container_status_waiting_reason{reason="CrashLoopBackOff"}[5m]) >= 1
        for: 15m
        labels:
          severity: warning
        annotations:
          summary: "{{ $labels.namespace }}/{{ $labels.pod }} ({{ $labels.container }}) is crash looping"
          description: "The container has been restarting in a loop for 15 minutes. Check kubectl logs --previous."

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

      - alert: KubePodNotReady
        expr: sum by (namespace, pod) (kube_pod_status_phase{phase=~"Pending|Unknown"}) > 0
        for: 15m
        labels:
          severity: warning
        annotations:
          summary: "{{ $labels.namespace }}/{{ $labels.pod }} has not been ready for 15 minutes"
          description: "The pod is stuck in Pending or Unknown. kubectl describe pod shows why."

      - alert: KubeDeploymentReplicasMismatch
        expr: kube_deployment_spec_replicas > kube_deployment_status_replicas_available
        for: 15m
        labels:
          severity: warning
        annotations:
          summary: "{{ $labels.namespace }}/{{ $labels.deployment }} is missing replicas"
          description: "Fewer replicas are available than the Deployment asks for, for 15 minutes."

      - alert: KubeHpaMaxedOut
        expr: |
          (kube_horizontalpodautoscaler_status_current_replicas == kube_horizontalpodautoscaler_spec_max_replicas)
          and on (namespace, horizontalpodautoscaler)
          (kube_horizontalpodautoscaler_spec_max_replicas != kube_horizontalpodautoscaler_spec_min_replicas)
        for: 15m
        labels:
          severity: warning
        annotations:
          summary: "{{ $labels.namespace }}/{{ $labels.horizontalpodautoscaler }} is at its maximum replicas"
          description: "The autoscaler has been at its maximum for 15 minutes and cannot add more pods."

      - alert: KubeJobFailed
        expr: kube_job_failed{condition="true"} > 0
        for: 15m
        labels:
          severity: warning
        annotations:
          summary: "Job {{ $labels.namespace }}/{{ $labels.job_name }} failed"
          description: "Delete the Job once you have read its logs, or the alert keeps firing."
`;

const resources = `
groups:
  - name: kubernetes-resources
    rules:
      - alert: KubeContainerMemoryNearLimit
        expr: |
          max by (namespace, pod, container) (container_memory_working_set_bytes{container!="", image!=""})
          / on (namespace, pod, container)
          max by (namespace, pod, container) (kube_pod_container_resource_limits{resource="memory"})
          > 0.9
        for: 15m
        labels:
          severity: warning
        annotations:
          summary: "{{ $labels.namespace }}/{{ $labels.pod }} ({{ $labels.container }}) is above 90% of its memory limit"
          description: "At the limit the container is OOMKilled. Raise the limit or find out why memory keeps growing."

      - alert: KubeCPUThrottlingHigh
        expr: |
          sum by (namespace, pod, container) (increase(container_cpu_cfs_throttled_periods_total{container!=""}[5m]))
          / on (namespace, pod, container)
          sum by (namespace, pod, container) (increase(container_cpu_cfs_periods_total{container!=""}[5m]))
          > 0.25
        for: 15m
        labels:
          severity: info
        annotations:
          summary: "{{ $labels.namespace }}/{{ $labels.pod }} ({{ $labels.container }}) is throttled in over 25% of CPU periods"
          description: "The container keeps hitting its CPU limit, which shows up as slow responses rather than errors."
`;

const nodesStorage = `
groups:
  - name: kubernetes-nodes-and-storage
    rules:
      - alert: KubeNodeNotReady
        expr: kube_node_status_condition{condition="Ready", status="true"} == 0
        for: 15m
        labels:
          severity: critical
        annotations:
          summary: "Node {{ $labels.node }} is not ready"
          description: "The node has not reported Ready for 15 minutes."

      - alert: KubeNodePressure
        expr: kube_node_status_condition{condition=~"MemoryPressure|DiskPressure|PIDPressure", status="true"} == 1
        for: 5m
        labels:
          severity: warning
        annotations:
          summary: "Node {{ $labels.node }} reports {{ $labels.condition }}"
          description: "The kubelet starts evicting pods from this node if the pressure continues."

      - alert: KubePersistentVolumeFillingUp
        expr: kubelet_volume_stats_available_bytes / kubelet_volume_stats_capacity_bytes < 0.03
        for: 1m
        labels:
          severity: critical
        annotations:
          summary: "Volume {{ $labels.namespace }}/{{ $labels.persistentvolumeclaim }} has less than 3% free"
          description: "The application on this volume will start failing writes very soon."

      - alert: KubePersistentVolumeFillingUpSoon
        expr: |
          (kubelet_volume_stats_available_bytes / kubelet_volume_stats_capacity_bytes < 0.15)
          and predict_linear(kubelet_volume_stats_available_bytes[6h], 4 * 24 * 3600) < 0
        for: 1h
        labels:
          severity: warning
        annotations:
          summary: "Volume {{ $labels.namespace }}/{{ $labels.persistentvolumeclaim }} will be full within 4 days"
          description: "Less than 15% is free and the trend over the last 6 hours runs out within 4 days."
`;

const monitoring = `
groups:
  - name: monitoring-itself
    rules:
      - alert: TargetDown
        expr: up == 0
        for: 10m
        labels:
          severity: warning
        annotations:
          summary: "{{ $labels.job }} target {{ $labels.instance }} is down"
          description: "Prometheus cannot scrape this target, so its other alerts cannot fire."

      - alert: Watchdog
        expr: vector(1)
        labels:
          severity: none
        annotations:
          summary: "Always firing, to prove the alerting pipeline works"
          description: "Route this to a dead man's switch. If it stops arriving, Prometheus or Alertmanager is down."
`;

const prometheusRule = `
apiVersion: monitoring.coreos.com/v1
kind: PrometheusRule
metadata:
  name: kubernetes-alerts
  namespace: monitoring
  labels:
    release: kube-prometheus-stack   # must match your Prometheus ruleSelector, see below
spec:
  groups:
    - name: kubernetes-workloads
      rules:
        # ...the rules from the files above, indented under spec
`;

const ruleSelector = `
kubectl get prometheus -A -o jsonpath='{range .items[*]}{.metadata.name}{"  "}{.spec.ruleSelector}{"\\n"}{end}'
`;

const promConfig = `
rule_files:
  - /etc/prometheus/rules/*.rules.yml
`;

const routing = `
route:
  receiver: team-chat
  group_by: [alertname, namespace]
  routes:
    - matchers:
        - alertname = "Watchdog"
      receiver: heartbeat
      repeat_interval: 1m
    - matchers:
        - severity = "critical"
      receiver: pager
    - matchers:
        - severity = "info"
      receiver: "null"

receivers:
  - name: team-chat     # Slack, Teams or email: looked at during working hours
  - name: pager         # PagerDuty, Opsgenie or similar: wakes someone up
  - name: heartbeat     # a dead man's switch service that alerts when this stops
  - name: "null"        # receives nothing; info alerts stay visible in the Alertmanager UI
`;

export default function Article() {
  return (
    <Prose>
      <p>
        Most clusters start with either no alerts or several hundred copied from somewhere, and both end the same
        way: nobody trusts them. This is a short set to start from, fourteen rules that each mean something a person
        should look at, with the reasoning behind the thresholds. Copy the files, load them, and tune from there.
      </p>

      <H2 id="before-you-start">Before you start</H2>
      <p>The rules use three sources of metrics, all of which a normal Prometheus setup on Kubernetes scrapes:</p>
      <DataTable
        caption="Where the metrics come from"
        head={["Source", "Metrics used", "Gives you"]}
        rows={[
          [
            "kube-state-metrics",
            <>
              kube_pod_*
              <br />
              kube_deployment_*
              <br />
              kube_job_*
              <br />
              kube_node_*
              <br />
              kube_horizontal<wbr />podautoscaler_*
            </>,
            "What Kubernetes thinks: phases, reasons, replicas",
          ],
          ["kubelet", "kubelet_volume_stats_*", "Free space on persistent volumes"],
          [
            "cAdvisor (via the kubelet)",
            <>
              container_memory_*
              <br />
              container_cpu_cfs_*
            </>,
            "What containers actually use",
          ],
        ]}
      />
      <Callout title="Already running kube-prometheus-stack?">
        <p>
          Its default rules, from the kubernetes-mixin project, already include versions of most of these. Check
          what is loaded before adding duplicates. This set is for clusters without those defaults, or for teams
          who want a smaller list they understand line by line.
        </p>
      </Callout>

      <H2 id="workloads">Workloads: crash loops, OOM kills, stuck pods</H2>
      <CodeBlock lang="yaml" title="workloads.rules.yml" download="workloads.rules.yml" code={workloads} />
      <ul>
        <li>
          <strong>KubePodCrashLooping.</strong> Between restarts the container briefly leaves the waiting state,
          so a plain <code>== 1</code> flaps. <code>max_over_time(...[5m])</code> smooths that out, and{" "}
          <code>for: 15m</code> ignores a pod that crashes twice and then recovers.
        </li>
        <li>
          <strong>KubeContainerOOMKilled.</strong> The last terminated reason stays <code>OOMKilled</code> until
          the container terminates again, which may be weeks. Requiring a restart in the last 10 minutes makes the
          alert fire when it happens and then resolve. It has no <code>for:</code> on purpose: an OOM kill has
          already happened, there is nothing to wait for.
        </li>
        <li>
          <strong>KubePodNotReady.</strong> Pods stuck in <code>Pending</code> usually mean nothing can schedule
          them: not enough CPU or memory on any node, a volume in another availability zone, or an image that cannot
          be pulled.
        </li>
        <li>
          <strong>KubeDeploymentReplicasMismatch.</strong> Catches a rollout that never finishes and a Deployment
          that quietly runs with fewer pods than you think.
        </li>
        <li>
          <strong>KubeHpaMaxedOut.</strong> An autoscaler at its maximum cannot absorb more load. The second half of
          the expression skips autoscalers whose minimum and maximum are equal, which are always &quot;at max&quot;.
        </li>
        <li>
          <strong>KubeJobFailed.</strong> Note the label is <code>job_name</code>, not <code>job</code>; in
          Prometheus <code>job</code> already means the scrape job.
        </li>
      </ul>

      <H2 id="resources">Resources: memory limits and CPU throttling</H2>
      <CodeBlock lang="yaml" title="resources.rules.yml" download="resources.rules.yml" code={resources} />
      <ul>
        <li>
          <strong>KubeContainerMemoryNearLimit</strong> warns before the OOM kill instead of after.{" "}
          <code>container_memory_working_set_bytes</code> is the usage figure Kubernetes itself reports for a container
          (it is what <code>kubectl top</code> shows), and the closest one to what triggers an OOM kill. The{" "}
          <code>max by</code> on both sides gives exactly one series per container, so the division matches up.
          Containers without a memory limit have no series on the right and are skipped, which is its own problem;
          the <A href="/tools/kubernetes-manifest-checker">Kubernetes manifest checker</A> flags them.
        </li>
        <li>
          <strong>KubeCPUThrottlingHigh</strong> is <code>info</code>, not a page. Throttling in more than 25% of
          scheduling periods means the CPU limit is slowing the container down. That shows up as latency, not
          errors, so it is easy to miss. Raise the limit, or remove it and rely on requests; the{" "}
          <A href="/tools/kubernetes-resource-calculator">Kubernetes resource calculator</A> helps with the
          numbers.
        </li>
      </ul>

      <H2 id="nodes-and-storage">Nodes and storage</H2>
      <CodeBlock lang="yaml" title="nodes-storage.rules.yml" download="nodes-storage.rules.yml" code={nodesStorage} />
      <ul>
        <li>
          <strong>KubeNodeNotReady</strong> is the one critical alert here that is about a machine. On managed
          services a broken node may be repaired or replaced automatically, if that is switched on; if this fires
          for 15 minutes, nothing has fixed it.
        </li>
        <li>
          <strong>KubeNodePressure</strong> fires before evictions start. <code>DiskPressure</code> is often images
          and logs filling the node&apos;s root volume, not your data.
        </li>
        <li>
          <strong>Two volume alerts.</strong> Less than 3% free is critical and fires after a minute. The warning is
          the useful one: less than 15% free <em>and</em> the trend over the last 6 hours runs out within 4 days,
          so a volume that is 88% full and stable stays quiet, and one that is filling fast warns you while there is
          still time to resize it.
        </li>
      </ul>

      <H2 id="monitoring-itself">Watching the monitoring itself</H2>
      <CodeBlock lang="yaml" title="monitoring.rules.yml" download="monitoring.rules.yml" code={monitoring} />
      <p>
        <strong>TargetDown</strong> matters more than it looks: if kube-state-metrics cannot be scraped, every rule
        above silently returns nothing and nothing fires. <strong>Watchdog</strong> covers the case where Prometheus
        or Alertmanager itself is down. It is always firing; you send it to a dead man&apos;s switch service, which
        alerts you when the heartbeat stops.
      </p>

      <H2 id="loading-the-rules">Loading the rules</H2>
      <p>
        With plain Prometheus, put the four files in a rules directory and point the configuration at it, then run{" "}
        <code>promtool check rules</code> on them before reloading:
      </p>
      <CodeBlock lang="yaml" title="prometheus.yml" code={promConfig} />
      <p>
        With the Prometheus Operator or kube-prometheus-stack, the rules go into a <code>PrometheusRule</code>{" "}
        object instead, with the groups under <code>spec</code>:
      </p>
      <CodeBlock lang="yaml" title="kubernetes-alerts.yaml" code={prometheusRule} />
      <p>
        The most common reason these rules never appear is the label. Prometheus only loads{" "}
        <code>PrometheusRule</code> objects that match its <code>ruleSelector</code>, and with kube-prometheus-stack
        that selector is built from the Helm release by default. Check what yours expects:
      </p>
      <CodeBlock lang="bash" code={ruleSelector} />
      <p>
        If you would rather build rules from a form, or check a rules file for mistakes such as a missing{" "}
        <code>for:</code> or a rate window shorter than the scrape interval, the{" "}
        <A href="/tools/prometheus-alert-rule-builder">Prometheus alert rule builder and checker</A> does both in
        the browser.
      </p>

      <H2 id="routing">Who gets woken up</H2>
      <p>
        Severity labels only matter if Alertmanager routes on them. A starting point: critical pages someone,
        warnings go to a team channel, info is kept out of notifications, and the Watchdog goes to its heartbeat
        service every minute.
      </p>
      <CodeBlock lang="yaml" title="alertmanager.yml" code={routing} />
      <p>
        In this set only <code>KubeNodeNotReady</code> and the 3% volume alert are critical. If more of your alerts
        are critical than that, people stop reading them.
      </p>

      <H2 id="what-not-to-alert-on">What not to alert on</H2>
      <ul>
        <li>
          <strong>Node CPU at 80%.</strong> A busy node is a well-used node. Alert on what users feel, latency and
          errors, and on throttling, not on utilisation.
        </li>
        <li>
          <strong>Every pod restart.</strong> A single restart is Kubernetes doing its job. Crash loops and OOM
          kills are the restarts worth knowing about.
        </li>
        <li>
          <strong>Things with no action.</strong> If the honest response to an alert is &quot;wait and see&quot;,
          lengthen its <code>for:</code> or delete it.
        </li>
      </ul>
      <p>
        These rules tell you the platform is unhealthy. They do not tell you whether users are getting errors; for
        that, add alerts on your application&apos;s own error rate and latency, ideally as an SLO. The{" "}
        <A href="/tools/uptime-error-budget-calculator">uptime and error budget calculator</A> turns a target into
        allowed downtime, and{" "}
        <A href="/blog/prometheus-grafana-docker-compose-alerts">Prometheus and Grafana with Docker Compose</A> shows
        a full stack with alerting wired up end to end.
      </p>
    </Prose>
  );
}
