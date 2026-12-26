// Scheduler behaviour (requests vs usage, taints, affinity, WaitForFirstConsumer, quota at admission) checked
// against the Kubernetes scheduling, resource management and storage docs. FailedScheduling messages are the
// usual default-scheduler wording; the exact text varies a little between Kubernetes versions.
import type { PostMeta } from "@/lib/posts";
import CodeBlock from "@/components/site/CodeBlock";
import { A, Callout, DataTable, H2, H3, Prose, type Heading } from "@/components/blog/Prose";

export const meta: PostMeta = {
  slug: "kubernetes-pod-pending-failedscheduling",
  title: "Kubernetes pod stuck in Pending: how to read FailedScheduling and fix it",
  seoTitle: "Kubernetes pod stuck in Pending: FailedScheduling fixes",
  description:
    "Why a pod stays Pending, how to read the FailedScheduling event, and the fixes for missing CPU or memory, taints, node selectors, volumes and pod limits.",
  date: "2026-12-21",
  tags: ["Kubernetes", "EKS", "Autoscaling"],
  readingMinutes: 9,
  service: "docker-kubernetes",
  cta: "Pods sitting in Pending while the cluster looks half empty? I can read the scheduler's reasons, right-size the requests and fix the node groups or autoscaler behind it.",
  summary:
    "A pod stays Pending when the scheduler cannot find a node that meets all of its rules. The FailedScheduling event in kubectl describe pod lists, node by node, what ruled each one out: not enough requested CPU or memory, a taint, a node selector or affinity, a volume in another zone, or the node's pod limit. Fix that rule, or add a node that meets it.",
  faqs: [
    {
      q: "Why is my pod Pending when the nodes have free CPU?",
      a: "The scheduler places pods by their requests, not by what the nodes are actually using. A node can be mostly idle and still be full on paper because the pods already on it requested most of its allocatable CPU or memory. kubectl describe node shows the requested totals under Allocated resources.",
    },
    {
      q: "What does 0/3 nodes are available mean?",
      a: "It is the start of the FailedScheduling message: the scheduler checked 3 nodes and none of them could run the pod. The rest of the message groups the nodes by the reason each was rejected, such as Insufficient memory or an untolerated taint, and those reasons are what you fix.",
    },
    {
      q: "Why doesn't the cluster autoscaler add a node for my Pending pod?",
      a: "It only adds a node when a new node from one of its node groups would let the pod schedule. If the node group is already at its maximum size, or the pod asks for more than one node of that type can offer, or needs a label, zone or toleration no group provides, no scale-up happens and the autoscaler records why in the pod's events.",
    },
    {
      q: "What does volume node affinity conflict mean?",
      a: "The pod's PersistentVolume can only be attached in one zone, usually because it is an EBS volume, and no node that could run the pod is in that zone. Add capacity in that zone, or use a StorageClass with volumeBindingMode WaitForFirstConsumer so new volumes are created where the pod is scheduled.",
    },
  ],
};

export const headings: Heading[] = [
  { id: "what-pending-means", title: "What Pending means" },
  { id: "read-the-event", title: "Read the FailedScheduling event" },
  { id: "reasons", title: "What each reason points to" },
  { id: "common-causes", title: "Common causes and fixes" },
  { id: "no-pod-at-all", title: "When there is no pod to describe" },
  { id: "prevent-it", title: "Keeping pods schedulable" },
];

const getPod = `
kubectl get pod -n shop -o wide
NAME                      READY   STATUS    RESTARTS   AGE   IP       NODE     ...
worker-7d9c6b8f4d-2xkpl   0/1     Pending   0          6m    <none>   <none>   ...
`;

const describe = `
kubectl describe pod worker-7d9c6b8f4d-2xkpl -n shop
...
Events:
  Type     Reason            From               Message
  ----     ------            ----               -------
  Warning  FailedScheduling  default-scheduler  0/3 nodes are available: 1 node(s) had untolerated taint
           {dedicated: gpu}, 2 Insufficient memory. preemption: 0/3 nodes are available: 1 Preemption is not
           helpful for scheduling, 2 No preemption victims found for incoming pod.
`;

const allEvents = `
# Every scheduling failure in the namespace, newest last
kubectl get events -n shop --field-selector reason=FailedScheduling \\
  --sort-by=.metadata.creationTimestamp
`;

const allocated = `
# Requested totals per node, which is what the scheduler counts
kubectl describe nodes | grep -A 8 "Allocated resources"

# What the pod asks for
kubectl get pod worker-7d9c6b8f4d-2xkpl -n shop \\
  -o jsonpath='{range .spec.containers[*]}{.name}{"\\t"}{.resources.requests}{"\\n"}{end}'
`;

const taints = `
# Taints on every node
kubectl get nodes -o custom-columns='NAME:.metadata.name,TAINTS:.spec.taints[*].key'

# Labels the pod's nodeSelector or affinity could be matching against
kubectl get nodes --show-labels
`;

const toleration = `
spec:
  tolerations:
    - key: dedicated
      operator: Equal
      value: gpu
      effect: NoSchedule
  nodeSelector:
    dedicated: gpu
`;

const pvc = `
kubectl get pvc -n shop
kubectl describe pvc data-worker-0 -n shop

# Which zone the volume is tied to, and which zones the nodes are in
kubectl get pv <pv-name> -o jsonpath='{.spec.nodeAffinity}'
kubectl get nodes -L topology.kubernetes.io/zone
`;

const storageClass = `
apiVersion: storage.k8s.io/v1
kind: StorageClass
metadata:
  name: gp3
provisioner: ebs.csi.aws.com
volumeBindingMode: WaitForFirstConsumer
parameters:
  type: gp3
`;

const maxPods = `
# How many pods each node will accept, and how many it runs now
kubectl get nodes -o custom-columns='NAME:.metadata.name,MAX_PODS:.status.allocatable.pods'
kubectl get pods -A -o wide --field-selector spec.nodeName=<node-name> | wc -l
`;

const quota = `
# No pod at all? The ReplicaSet explains why it could not create one
kubectl describe replicaset -n shop -l app=worker
...
  Warning  FailedCreate  replicaset-controller  Error creating: pods "worker-7d9c6b8f4d-..." is forbidden:
           exceeded quota: compute, requested: requests.memory=2Gi, used: requests.memory=15Gi, limited: requests.memory=16Gi

kubectl describe resourcequota -n shop
`;

export default function Article() {
  return (
    <Prose>
      <p>
        You apply a Deployment, and one or more of its pods never start. There is no crash, no image error and no
        log, only <code>Pending</code>, sometimes for hours. Most of the time the pod has not been placed on a
        node at all, and the scheduler has already written down exactly why. This is how to find that reason and
        what to do about each one.
      </p>

      <H2 id="what-pending-means">What Pending means</H2>
      <p>
        <code>Pending</code> is the pod phase from the moment the API server accepts the pod until all its
        containers have been created. That covers two different waits: waiting for the scheduler to choose a
        node, and, once a node is chosen, waiting for images to download and volumes to attach. The quickest way
        to tell them apart is the <code>NODE</code> column:
      </p>
      <CodeBlock lang="bash" code={getPod} />
      <p>
        If <code>NODE</code> is <code>&lt;none&gt;</code>, the pod has not been scheduled and the rest of this
        article applies. If a node is named, the pod was placed and is waiting on that node, usually for its image
        (see <A href="/blog/kubernetes-imagepullbackoff">ImagePullBackOff</A>) or for a volume to attach.
      </p>

      <H2 id="read-the-event">Read the FailedScheduling event</H2>
      <p>
        Every time the scheduler tries and fails to place a pod, it records a <code>FailedScheduling</code> event
        on it. <code>kubectl describe pod</code> shows it at the bottom:
      </p>
      <CodeBlock lang="bash" code={describe} />
      <p>
        Read it in two parts. <code>0/3 nodes are available</code> says the scheduler checked 3 nodes and none
        passed. After the colon, the nodes are grouped by the reason each was ruled out: here, 1 node has a taint
        the pod does not tolerate and 2 do not have enough memory. Every node is ruled out by something, and a node
        that is short of both CPU and memory is counted under each, so the counts can add up to more than the number of
        nodes. The <A href="/tools/kubernetes-pod-troubleshooter">pod troubleshooter</A> splits the event up for you.
      </p>
      <p>
        The part after <code>preemption:</code> says whether evicting lower-priority pods would help. For most
        clusters, where every pod has the same priority, it will say no and can be ignored. To see failures across
        a whole namespace at once:
      </p>
      <CodeBlock lang="bash" code={allEvents} />

      <H2 id="reasons">What each reason points to</H2>
      <p>The wording changes a little between Kubernetes versions, but the reasons are recognisable:</p>
      <DataTable
        caption="FailedScheduling reasons and what they mean"
        head={["The event says", "Usually means", "Look at"]}
        rows={[
          ["Insufficient cpu, Insufficient memory", "The pod's requests do not fit in what is left of the node's allocatable resources", "Pod requests, node Allocated resources, autoscaler limits"],
          ["had untolerated taint {key: value}", "The node is reserved with a taint and the pod has no matching toleration", "Node taints and pod tolerations"],
          ["didn't match Pod's node affinity/selector", "No node carries the labels the pod's nodeSelector or node affinity asks for", "Node labels and the pod's selector"],
          ["didn't match pod anti-affinity rules", "Every eligible node already runs a pod the anti-affinity rule keeps it away from", "Replica count against node count"],
          ["pod has unbound immediate PersistentVolumeClaims", "A PVC the pod mounts has no volume yet", "The PVC's events and its StorageClass"],
          ["had volume node affinity conflict", "The pod's volume can only attach in a zone where no suitable node is", "Volume zone and node zones"],
          ["Too many pods", "The node has reached the number of pods it accepts", "allocatable.pods on the nodes"],
          ["didn't have free ports for the requested pod ports", "A hostPort the pod asks for is already used on every node", "hostPort in the pod spec"],
        ]}
      />

      <H2 id="common-causes">Common causes and fixes</H2>

      <H3>Not enough CPU or memory, on paper</H3>
      <p>
        <strong>Confirm:</strong> <code>Insufficient cpu</code> or <code>Insufficient memory</code>. The surprise
        here is usually that the nodes look idle in your dashboards. The scheduler does not look at actual usage;
        it adds up the <em>requests</em> of the pods already on each node and checks whether the new pod&apos;s
        requests fit in what is left of the node&apos;s allocatable capacity. Allocatable is less than the
        machine&apos;s size, because the kubelet, the system and eviction thresholds reserve part of it.
      </p>
      <CodeBlock lang="bash" code={allocated} />
      <p>
        <strong>Fix:</strong> if the pod asks for far more than it uses, lower its requests; the{" "}
        <A href="/tools/kubernetes-resource-calculator">Kubernetes resource calculator</A> helps pick values from
        what you measure. If other pods on the node over-request, fix those, since they are taking space they never
        use. If the requests are honest, the cluster needs more capacity: a bigger node size, or a higher maximum
        on the node group. One request larger than any single node&apos;s allocatable can never fit, however many
        nodes you add.
      </p>

      <H3>The autoscaler did not add a node</H3>
      <p>
        On a cluster with the Cluster Autoscaler or Karpenter, a Pending pod should bring a new node. When it does
        not, the autoscaler usually says why in the pod&apos;s events, next to the scheduler&apos;s. The common
        reasons are a node group already at its maximum size, a pod that would not fit even on a new node of that
        type, or a pod that needs a label, zone or toleration that no node group provides. A new node also takes a
        few minutes to join, so a pod that is Pending for one or two minutes after a scale-out is normal.
      </p>

      <H3>A taint the pod does not tolerate</H3>
      <p>
        <strong>Confirm:</strong> <code>had untolerated taint</code>. Taints keep general pods off nodes reserved
        for something else, such as GPU or system nodes. The message names the taint.
      </p>
      <CodeBlock lang="bash" code={taints} />
      <p>
        <strong>Fix:</strong> if the pod belongs on those nodes, add a toleration for that taint. A toleration only
        allows the pod onto the node; to make it go there, add a <code>nodeSelector</code> or node affinity too:
      </p>
      <CodeBlock lang="yaml" title="deployment.yaml (excerpt)" code={toleration} />
      <p>
        If the pod does not belong there, the taint is doing its job, and the real problem is that the other nodes
        are full.
      </p>

      <H3>A node selector or affinity nothing matches</H3>
      <p>
        <strong>Confirm:</strong> <code>didn&apos;t match Pod&apos;s node affinity/selector</code>. A label was
        mistyped, a node group was replaced and its new nodes lack a label the old ones had, or a chart sets a
        default selector you did not notice. Compare the pod&apos;s selector with <code>kubectl get nodes --show-labels</code>.
      </p>
      <p>
        <strong>Fix:</strong> correct the selector, or add the label to the node group&apos;s configuration (not
        to the nodes by hand, which is lost when they are replaced).
      </p>

      <H3>Anti-affinity with more replicas than nodes</H3>
      <p>
        <strong>Confirm:</strong> <code>didn&apos;t match pod anti-affinity rules</code>. A required anti-affinity
        rule that keeps replicas on separate nodes means 4 replicas need 4 eligible nodes. With 3, the fourth stays
        Pending.
      </p>
      <p>
        <strong>Fix:</strong> use <code>preferredDuringSchedulingIgnoredDuringExecution</code> instead of the
        required form, or <code>topologySpreadConstraints</code> with <code>whenUnsatisfiable: ScheduleAnyway</code>,
        so replicas spread when they can and still schedule when they cannot.
      </p>

      <H3>Volumes: unbound claims and zone conflicts</H3>
      <p>
        <strong>Confirm:</strong> <code>unbound immediate PersistentVolumeClaims</code> or{" "}
        <code>volume node affinity conflict</code>. The first means the claim has no volume yet; its own events say
        why, often a StorageClass name that does not exist or a CSI driver that is not installed. The second is
        common on EKS: an EBS volume lives in one Availability Zone and can only attach to nodes in that zone. If a
        StatefulSet&apos;s volume was created in one zone and the nodes that could run the pod are all in others,
        the pod can never be placed.
      </p>
      <CodeBlock lang="bash" code={pvc} />
      <p>
        <strong>Fix:</strong> for an existing volume, make sure the node group has capacity in that zone. For new
        volumes, use a StorageClass with <code>WaitForFirstConsumer</code>, which creates the volume only after the
        pod is scheduled, in the same zone as its node:
      </p>
      <CodeBlock lang="yaml" title="storageclass.yaml" code={storageClass} />

      <H3>Too many pods on the node</H3>
      <p>
        <strong>Confirm:</strong> <code>Too many pods</code>, often on nodes with plenty of CPU and memory left.
        Each node accepts a fixed number of pods. On EKS with the default VPC CNI, that number comes from how many
        IP addresses the instance type can hold, so small instance types accept few pods.
      </p>
      <CodeBlock lang="bash" code={maxPods} />
      <p>
        <strong>Fix:</strong> use fewer, larger instance types, or turn on prefix delegation in the VPC CNI so each
        node gets more IP addresses. DaemonSets count toward the limit too, so a node that runs many agents has
        fewer places left for your own pods.
      </p>

      <H2 id="no-pod-at-all">When there is no pod to describe</H2>
      <p>
        Sometimes a Deployment shows fewer ready replicas than it should, and there is no Pending pod at all. Then
        the pod was never created, because something refused it before it reached the scheduler. The most common
        cause is a ResourceQuota in the namespace. The error is on the ReplicaSet, not the Deployment:
      </p>
      <CodeBlock lang="bash" code={quota} />
      <Callout title="Quota counts requests, too">
        <p>
          A quota on <code>requests.memory</code> or <code>requests.cpu</code> counts what pods ask for, in the
          same way the scheduler does. Raising a Deployment&apos;s requests can push a namespace over its quota
          even when real usage has not changed. Admission webhooks, such as policy engines, can also reject pods,
          and their message appears in the same place.
        </p>
      </Callout>

      <H2 id="prevent-it">Keeping pods schedulable</H2>
      <ul>
        <li>
          <strong>Set requests from measurements</strong>, and review them when an application changes, so nodes
          are not full of capacity nobody uses.
        </li>
        <li>
          <strong>Give node groups a maximum with headroom</strong>, and check that the largest pod you run fits on
          one node of each group it can land on.
        </li>
        <li>
          <strong>Keep labels and taints in the node group&apos;s code</strong>, not applied by hand, so replaced
          nodes come back the same.
        </li>
        <li>
          <strong>Use WaitForFirstConsumer</strong> for zonal storage, and spread node groups across the zones your
          volumes live in.
        </li>
        <li>
          <strong>Alert on it.</strong> A rule on pods stuck in Pending for more than a few minutes catches all of
          the above; the <A href="/blog/kubernetes-prometheus-alert-rules">Kubernetes alert rules article</A>{" "}
          includes one.
        </li>
      </ul>
    </Prose>
  );
}
