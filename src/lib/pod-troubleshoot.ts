/**
 * Works out why a pod is not running from what kubectl prints about it (read by pod-describe.ts), and gives
 * the cause, the fix and the commands to run next. It reads text only and never talks to a cluster.
 *
 * What the rules rest on, read on RULES_CHECKED at Kubernetes v1.38.0 (older wordings are matched too):
 * - scheduler: FitError.Error and the ErrReason strings of its plugins
 * - kubelet: kuberuntime_container.go, kuberuntime_manager.go, images/, prober.go, kubelet_pods.go,
 *   security_context_others.go, eviction/helpers.go, nodeshutdown, preemption, volume_manager.go
 * - containerd: StartError with exit code 128, OOMKilled, Unknown with 255, and its registry errors
 * - runc's start errors, and the IP address error of the Amazon VPC CNI plugin
 * - kube-apiserver's --event-ttl default of one hour, and the probe defaults (timeout 1s, period 10s, 3 failures)
 */
import { parseMemory } from "./k8s-resources";
import { parseAge, readPodInput, type ContainerState, type OtherObject, type Pod, type PodContainer, type PodEvent, type PodInput, type PodRow, type ProbeType } from "./pod-describe";

export const RULES_CHECKED = "2026-12-25";

export type Severity = "high" | "medium" | "low";

/** One reason out of a scheduler message. */
export interface NodeReason {
  /** Nodes it applies to; undefined when the message gives no number. */
  nodes?: number;
  reason: string;
  meaning: string;
}

export interface PodFinding {
  id: string;
  severity: Severity;
  title: string;
  container?: string;
  /** What the finding is based on, as it was pasted. */
  evidence?: string;
  line?: number;
  detail: string;
  fix: string;
  nodes?: NodeReason[];
  /** kubectl commands with the pod's own names filled in. */
  commands?: string;
  yaml?: string;
  /** Slug of the article that goes deeper. */
  guide?: string;
}

export interface PodReport {
  /** "Pod" or, for events of something else, its kind. */
  kind: string;
  name: string;
  namespace: string;
  node: string;
  /** What kubectl get pods would show in the STATUS column, as far as the paste tells. */
  status: string;
  containers: { name: string; kind: PodContainer["kind"]; state: string; restarts: number }[];
  findings: PodFinding[];
  notes: string[];
}

export type TroubleshootResult = { error: string } | { reports: PodReport[]; input: PodInput };

const GUIDES = {
  crash: "kubernetes-crashloopbackoff",
  oom: "kubernetes-oomkilled-exit-code-137",
  image: "kubernetes-imagepullbackoff",
  pending: "kubernetes-pod-pending-failedscheduling",
  probes: "kubernetes-liveness-readiness-startup-probes",
};

/* ---------- Commands ---------- */

const NAME = /^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$/;
/** Pasted names go into commands only when they are valid Kubernetes names. */
const safe = (name: string | undefined, fallback: string) => (name && NAME.test(name) ? name : fallback);

function names(pod: Pick<Pod, "name" | "namespace">) {
  const ns = safe(pod.namespace, "");
  return { pod: safe(pod.name, "POD"), ns: ns ? ` -n ${ns}` : "" };
}

const describeCommand = (pod: Pick<Pod, "name" | "namespace">) => `kubectl describe pod ${names(pod).pod}${names(pod).ns}`;

function logsCommand(pod: Pod, container: string | undefined, previous = true) {
  const n = names(pod);
  return `kubectl logs ${n.pod}${n.ns}${container ? ` -c ${safe(container, "CONTAINER")}` : ""}${previous ? " --previous" : ""}`;
}

/* ---------- Text helpers ---------- */

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** 95 → "1 minute 35 seconds". */
export function duration(seconds: number): string {
  if (seconds < 60) return plural(seconds, "second");
  if (seconds < 3600) return [plural(Math.floor(seconds / 60), "minute"), seconds % 60 ? plural(seconds % 60, "second") : ""].filter(Boolean).join(" ");
  if (seconds < 86_400) return [plural(Math.floor(seconds / 3600), "hour"), Math.floor((seconds % 3600) / 60) ? plural(Math.floor((seconds % 3600) / 60), "minute") : ""].filter(Boolean).join(" ");
  return plural(Math.floor(seconds / 86_400), "day");
}

/** One line of evidence, short enough to read. Errors wrap the real reason in others, so the end stays. */
function quote(text: string, max = 420): string {
  const line = text.replace(/\s*\n\s*/g, " ").trim();
  if (line.length <= max) return line;
  const head = Math.floor(max / 3);
  return `${line.slice(0, head).trimEnd()} … ${line.slice(line.length - (max - head)).trimStart()}`;
}

const SECRETS: [RegExp, string][] = [
  [/(:\/\/)[^\s/@"']+@/g, "$1***@"],
  [/((?:password|passwd|pwd|secret|token|api[_-]?key|access[_-]?key|credentials?)["']?[=:]\s*["']?)[^\s"',;&]+/gi, "$1***"],
  [/\b(Bearer|Basic)\s+[\w.~+/=-]{8,}/g, "$1 ***"],
  [/\b(?:AKIA|ASIA)[0-9A-Z]{16}\b|\bgh[pousr]_[A-Za-z0-9]{20,}|\bgithub_pat_\w{20,}|\bxox[a-z]-[\w-]{10,}|\beyJ[\w-]{10,}\.[\w-]+\.[\w-]*/g, "***"],
];

/** Hides passwords and tokens in messages that leave the page in a link or a copied report. */
export const mask = (text: string) => SECRETS.reduce((t, [re, to]) => t.replace(re, to), text);

/* ---------- Scheduling ---------- */

/** What a scheduler reason means and what to do. `expected` marks reasons that are normal in most clusters. */
interface Meaning {
  meaning: string;
  fix: string;
  expected?: boolean;
}

function taintMeaning(taint: string): Meaning {
  const key = taint.split(":")[0].split("=")[0].trim();
  if (/^node-role\.kubernetes\.io\/(?:control-plane|master)$/.test(key)) {
    return { meaning: "Control plane nodes, which keep ordinary pods away on purpose.", fix: "Leave this taint alone. In a one-node test cluster you can remove it so that pods can run there.", expected: true };
  }
  if (/^node\.kubernetes\.io\/(?:not-ready|unreachable|network-unavailable)$/.test(key) || key === "node.cloudprovider.kubernetes.io/uninitialized") {
    return { meaning: "The node is not ready, so nothing new is placed on it.", fix: "Look at the node itself: run kubectl describe node and read its Conditions, then check the kubelet and the network plugin on it." };
  }
  if (/^node\.kubernetes\.io\/(?:disk|memory|pid)-pressure$/.test(key)) {
    return { meaning: `The node is short of ${key.includes("disk") ? "disk space" : key.includes("memory") ? "memory" : "process IDs"} and refuses new pods until that clears.`, fix: "Free up the node, or add one. Check what fills it with kubectl describe node." };
  }
  if (key === "node.kubernetes.io/unschedulable") {
    return { meaning: "Someone cordoned the node, usually for maintenance.", fix: "When the maintenance is over, run kubectl uncordon NODE." };
  }
  return {
    meaning: `The node is reserved with the taint ${taint.replace(/:\s*$/, "").trim()}, and this pod has no toleration for it.`,
    fix: "If the pod belongs on those nodes, add a matching toleration. If not, it needs room on the other nodes.",
  };
}

function reasonMeaning(reason: string): Meaning {
  const lacking = /^Insufficient (\S+)/.exec(reason)?.[1];
  if (lacking === "cpu" || lacking === "memory") {
    return {
      meaning: `Not enough unreserved ${lacking === "cpu" ? "CPU" : "memory"}. The scheduler counts what pods request, not what they use.`,
      fix: `Lower the pod's ${lacking} request if it asks for more than it needs, or add a node. kubectl describe node shows what is already reserved under Allocated resources.`,
    };
  }
  if (lacking === "ephemeral-storage") return { meaning: "Not enough unreserved local disk.", fix: "Lower the ephemeral-storage request or use nodes with larger disks." };
  if (lacking) {
    return {
      meaning: `The node does not offer enough ${lacking}.`,
      fix: `Check that the device plugin for ${lacking} runs on the nodes and that the resource shows under Allocatable in kubectl describe node.`,
    };
  }
  if (/^Too many pods/.test(reason)) {
    return { meaning: "The node already runs as many pods as it allows.", fix: "Add a node or raise the pod limit per node. On EKS the limit follows the instance type unless prefix delegation is on." };
  }
  const taint = /taints?(?:\(s\))?\s*\{([^}]*)\}/.exec(reason)?.[1];
  if (taint) return taintMeaning(taint);
  if (/taint/.test(reason)) {
    return {
      meaning: "The node has a taint that this pod does not tolerate. Kubernetes 1.35 and later no longer say which one.",
      fix: "List the taints with the command below. A control plane or not-ready taint is not something to tolerate; for a node pool taint, add the matching toleration.",
    };
  }
  if (/node affinity\/selector|node selector|didn't match Pod's node affinity/.test(reason)) {
    return { meaning: "The node's labels do not match the pod's nodeSelector or node affinity.", fix: "Compare the pod's Node-Selectors with kubectl get nodes --show-labels. A renamed or replaced node pool is a common reason." };
  }
  if (/were unschedulable/.test(reason)) return taintMeaning("node.kubernetes.io/unschedulable");
  if (/free ports/.test(reason)) {
    return { meaning: "Another pod already uses the hostPort this pod asks for.", fix: "Remove hostPort and use a Service, or run at most one such pod per node." };
  }
  if (/unbound immediate PersistentVolumeClaims/.test(reason)) {
    return { meaning: "A PersistentVolumeClaim of this pod has no volume yet.", fix: "Describe the claim. The usual reasons are a StorageClass that does not exist, no default StorageClass, or a missing CSI driver." };
  }
  if (/volume node affinity conflict|match PersistentVolume's node affinity|no available volume zone/.test(reason)) {
    return {
      meaning: "The volume lives in another zone or on another node than this one.",
      fix: "A zonal disk can only be used in its own zone, so the pod needs a node there. For new volumes, set volumeBindingMode: WaitForFirstConsumer on the StorageClass.",
    };
  }
  if (/available persistent volumes to bind/.test(reason)) {
    return { meaning: "No PersistentVolume matches the claim, and nothing creates one.", fix: "Check the claim's storageClassName, size and access mode against kubectl get pv,storageclass." };
  }
  if (/max volume count/.test(reason)) return { meaning: "The node has as many volumes attached as it can take.", fix: "Spread the pods with volumes over more nodes, or use an instance type that allows more attachments." };
  if (/persistentvolumeclaim ".*" not found/.test(reason)) {
    return { meaning: "The pod names a PersistentVolumeClaim that does not exist in its namespace.", fix: "Create the claim, or correct claimName. Claims cannot be used from another namespace." };
  }
  if (/persistentvolumeclaim ".*" is being deleted/.test(reason)) return { meaning: "The claim is being deleted.", fix: "Wait for it to go, then create it again." };
  if (/non-existent (?:persistentvolume|pv)/.test(reason)) return { meaning: "The claim points at a volume that no longer exists.", fix: "Restore the volume, or delete the claim and create it again. Check for a backup first." };
  if (/pods? anti-affinity/.test(reason)) {
    return { meaning: "A pod that this one must stay away from already runs there.", fix: "With required anti-affinity you need at least as many nodes (or zones) as replicas. Add nodes, or change the rule to preferredDuringSchedulingIgnoredDuringExecution." };
  }
  if (/pod affinity rules/.test(reason)) return { meaning: "The pod must run next to a pod that is not there.", fix: "Check that the pods named in podAffinity run and carry the labels it selects." };
  if (/topology spread/.test(reason)) {
    return { meaning: "Placing the pod there would make the spread between zones or nodes too uneven.", fix: "Add capacity in the emptier zone, or set whenUnsatisfiable: ScheduleAnyway if an even spread is only a wish." };
  }
  return { meaning: "A less common reason. The message itself is the best description.", fix: "Look at the nodes with kubectl describe node, and compare them with what the pod asks for." };
}

/** "0/5 nodes are available: 2 Insufficient cpu, 3 node(s) had …. preemption: …" → total and reasons. */
export function readScheduling(message: string): { total?: number; reasons: NodeReason[] } {
  const total = /(\d+)\/(\d+) nodes are available/.exec(message)?.[2];
  const body = message
    .replace(/\s+/g, " ")
    .replace(/^.*?nodes are available:\s*/, "")
    .replace(/\s*(?:no new claims to deallocate, )?preemption:.*$/, "")
    .replace(/[.,]\s*$/, "");
  const reasons = body.split(/,\s*(?=\d+ )|\.\s+(?=\d+ )/).flatMap((part) => {
    const m = /^(\d+)\s+(.+?)[.\s]*$/.exec(part.trim());
    const reason = (m ? m[2] : part).trim().replace(/\.$/, "");
    return reason === "" ? [] : [{ nodes: m ? Number(m[1]) : undefined, reason, meaning: reasonMeaning(reason).meaning }];
  });
  return { total: total === undefined ? undefined : Number(total), reasons };
}

function requested(pod: Pod, resource: string): string {
  const asks = pod.containers.filter((c) => c.kind !== "ephemeral" && c.requests[resource]).map((c) => `${c.name} ${c.requests[resource]}`);
  return asks.length > 0 ? ` Requested ${resource === "cpu" ? "CPU" : resource} per container: ${asks.join(", ")}.` : "";
}

function scheduling(pod: Pod): PodFinding[] {
  const out: PodFinding[] = [];
  const events = pod.events.filter((e) => e.reason === "FailedScheduling" || (e.reason === "" && isScheduling(e.message)));
  // The newest message counts: nodes come and go while a pod waits.
  const event = newest(events);
  const n = names(pod);
  if (event) {
    const { total, reasons } = readScheduling(event.message);
    const ranked = reasons.map((r) => ({ ...r, ...reasonMeaning(r.reason) })).sort((a, b) => Number(a.expected ?? false) - Number(b.expected ?? false) || (b.nodes ?? Infinity) - (a.nodes ?? Infinity));
    const top = ranked[0];
    const lacking = /^Insufficient (\S+)/.exec(top?.reason ?? "")?.[1];
    const pvc = ranked.some((r) => /persistentvolume|volume/i.test(r.reason));
    const claims = pod.volumes.filter((v) => v.type === "PersistentVolumeClaim").map((v) => v.ref);
    const commands = [
      ...(pvc ? [`kubectl get pvc${n.ns}`, ...claims.slice(0, 2).map((c) => `kubectl describe pvc ${safe(c, "CLAIM")}${n.ns}`)] : []),
      ...(ranked.some((r) => /taint|unschedulable/.test(r.reason)) ? ["kubectl get nodes -o custom-columns=NAME:.metadata.name,TAINTS:.spec.taints"] : []),
      ...(ranked.some((r) => /selector|affinity/.test(r.reason)) ? ["kubectl get nodes --show-labels"] : []),
      ...(ranked.some((r) => /^Insufficient|^Too many pods/.test(r.reason)) ? ['kubectl describe nodes | grep -A 8 "Allocated resources"'] : []),
    ];
    const empty = total === 0 || /no nodes available/.test(event.message);
    out.push({
      id: "unschedulable",
      severity: "high",
      title: empty ? "The cluster has no nodes to run this pod on" : total ? `None of the ${plural(total, "node")} can run this pod`.replace("None of the 1 node can", "The only node cannot") : "The scheduler cannot place this pod",
      evidence: quote(event.message),
      line: event.line,
      detail: empty
        ? "The scheduler found no node at all, so nothing in the pod itself is wrong."
        : `The pod stays Pending until a node passes every check. The scheduler gave ${ranked.length === 1 ? "one reason" : `${ranked.length} reasons`}, and a node can be counted under more than one.${lacking ? requested(pod, lacking) : ""}`,
      nodes: empty ? undefined : ranked.map(({ nodes, reason, meaning }) => ({ nodes, reason, meaning })),
      fix: empty ? "Check that the node group or autoscaler has started nodes and that they joined the cluster." : (top?.fix ?? "Read the message above and compare it with the nodes."),
      commands: (commands.length > 0 ? commands : ["kubectl get nodes"]).join("\n"),
      guide: GUIDES.pending,
    });
  }
  const gated = newest(pod.events.filter((e) => e.reason === "SchedulingGated")) ?? (pod.status === "Pending" ? pod.events.find((e) => /scheduling gates/.test(e.message)) : undefined);
  if (gated && !event) {
    out.push({
      id: "gated",
      severity: "high",
      title: "The pod is held back by a scheduling gate",
      evidence: quote(gated.message),
      line: gated.line,
      detail: "Something set schedulingGates on the pod, so the scheduler does not look at it until every gate is removed.",
      fix: "Find the controller that owns the gate, often a queueing system, and check why it has not released the pod.",
      commands: `kubectl get pod ${n.pod}${n.ns} -o jsonpath='{.spec.schedulingGates}'`,
      guide: GUIDES.pending,
    });
  }
  const scale = newest(pod.events.filter((e) => e.reason === "NotTriggerScaleUp"));
  if (scale) {
    out.push({
      id: "no-scale-up",
      severity: event ? "medium" : "high",
      title: "The cluster autoscaler will not add a node for it",
      evidence: quote(scale.message),
      line: scale.line,
      detail: /max node group size/.test(scale.message)
        ? "At least one node group is already at its maximum size."
        : "The autoscaler worked out that a new node from any of its groups would not fit this pod either.",
      fix: /max node group size/.test(scale.message)
        ? "Raise the maximum size of the node group, or free up room on the nodes you have."
        : "Compare the pod's requests, selectors and tolerations with what a new node in each group would offer.",
      guide: GUIDES.pending,
    });
  }
  return out;
}

/* ---------- Events ---------- */

/** The most recent event. Ages come first; kubectl describe already lists events in time order. */
function newest(events: PodEvent[]): PodEvent | undefined {
  let best: PodEvent | undefined;
  let bestAge = Infinity;
  for (const e of events) {
    const age = parseAge(e.age.split(" ")[0]) ?? Infinity;
    if (!best || age <= bestAge) {
      best = e;
      bestAge = age;
    }
  }
  return best;
}

const isScheduling = (text: string) => /\d+\/\d+ nodes are available|no nodes available to schedule/.test(text);
const isPull = (text: string) => /failed to pull (?:and unpack )?image|back-off pulling image|ErrImagePull|ErrImageNeverPull|InvalidImageName|manifest unknown|pull access denied|not present with pull policy of Never|failed to apply default image tag|toomanyrequests/i.test(text);
const isMount = (text: string) => /MountVolume\.|AttachVolume\.|unmounted volumes|Multi-Attach|Unable to attach or mount/.test(text);
const isSandbox = (text: string) => /pod sandbox|network is not ready|cni plugin not initialized/i.test(text);
const isConfig = (text: string) => /CreateContainerConfigError|couldn't find key|runAsNonRoot|breaks non-root policy|^(?:Error: )?(?:secret|configmap) ".*" not found/i.test(text);
const isStart = (text: string) => /failed to (?:create|start) (?:containerd task|shim task|container)|OCI runtime|exec format error|executable file not found|unable to start container process|exec user process caused|(?:^|\n)exec \/\S+: (?:no such file|permission denied)/i.test(text);
const isProbe = (text: string) => /(?:Liveness|Readiness|Startup) probe (?:failed|errored)/.test(text);

/* ---------- Images ---------- */

const IMAGE_REASONS = /^(?:ErrImagePull|ImagePullBackOff|InvalidImageName|ErrImageNeverPull|ImageInspectError|RegistryUnavailable|SignatureValidationFailed)$/;

type Advice = Pick<PodFinding, "id" | "title" | "detail" | "fix"> & { commands?: string[]; yaml?: string };

function registryOf(image: string): string {
  const first = image.split("/")[0];
  return image.includes("/") && (/[.:]/.test(first) || first === "localhost") ? first : "docker.io";
}

const IMAGE_NAME = /^[\w.:/@-]+$/;

/** What a failed pull message points to. The order matters: containerd wraps the real reason in general words. */
export function pullAdvice(message: string, image: string, pod: Pod): Advice {
  const shown = image || /(?:pull(?:ing)?(?: and unpack)? image|Container image) "([^"]+)"/i.exec(message)?.[1] || "";
  const registry = registryOf(shown);
  const n = names(pod);
  const ref = IMAGE_NAME.test(shown) ? shown : "IMAGE";
  const ecr = /\.dkr\.ecr\./.test(registry);
  const secret = [`kubectl get pod ${n.pod}${n.ns} -o jsonpath='{.spec.imagePullSecrets}'`, `kubectl get secret${n.ns} --field-selector type=kubernetes.io/dockerconfigjson`];

  if (/InvalidImageName|failed to apply default image tag|invalid reference format|couldn't parse image/i.test(message)) {
    return {
      id: "image-name",
      title: "The image name is not valid",
      detail: `Kubernetes could not read ${shown ? `"${shown}"` : "the name"} as an image, so it never contacted a registry. Usual slips are a capital letter in the repository, a space, a leading https://, or an empty variable that leaves nothing after the colon.`,
      fix: "Correct the image field. The form is registry/repository:tag, in lower case.",
    };
  }
  if (/ErrImageNeverPull|pull policy of Never/i.test(message)) {
    return {
      id: "image-never-pull",
      title: "The image is not on the node, and pulling is switched off",
      detail: "imagePullPolicy is Never, so the image has to be on the node already.",
      fix: "Load the image into the node (kind load docker-image or minikube image load in a local cluster), or change the policy to IfNotPresent.",
    };
  }
  if (/toomanyrequests|\b429\b|rate limit/i.test(message)) {
    return {
      id: "image-rate-limit",
      title: `${registry === "docker.io" ? "Docker Hub" : registry} is limiting your pulls`,
      detail: "Too many pulls came from this account or IP address. Nodes behind one NAT gateway share an address, so the whole cluster counts as one.",
      fix: "Pull with a logged-in account through an imagePullSecret, or copy the image to your own registry or a pull-through cache. It also clears by itself after a while.",
      commands: secret,
    };
  }
  if (/no match for platform|does not match the specified platform|no matching manifest/i.test(message)) {
    return {
      id: "image-platform",
      title: "The image was not built for this node's CPU",
      detail: "The registry has the image, but no version for the node's architecture. That happens when an image built on an Apple silicon Mac meets amd64 nodes, or an amd64 image meets Graviton.",
      fix: "Build and push it for both architectures, or place the pod on matching nodes with the kubernetes.io/arch label.",
      commands: ["kubectl get nodes -L kubernetes.io/arch", `docker buildx imagetools inspect ${ref}`],
    };
  }
  if (/pull access denied|insufficient_scope|repository does not exist/i.test(message)) {
    return {
      id: "image-access",
      title: "The image does not exist, or it is private",
      detail: `${registry === "docker.io" ? "Docker Hub" : registry} gives the same answer for both. ${registry === "docker.io" && !shown.includes("/") ? "A name with no registry and no account, like this one, is looked up among Docker Hub's official images. " : ""}Check the spelling first.`,
      fix: "If the name is right, the pod needs an imagePullSecret for that registry, in its own namespace.",
      commands: [`docker manifest inspect ${ref}`, ...secret],
    };
  }
  if (/\b401\b|\b403\b|unauthorized|forbidden|no basic auth credentials|authentication required|authorization failed|not authorized|access denied/i.test(message)) {
    return {
      id: "image-auth",
      title: "The registry refused the login",
      detail: ecr
        ? "The node could not log in to ECR, or its role may not read this repository. An ECR token used as an imagePullSecret stops working after 12 hours."
        : `${registry} asked for a login and got none, or one that is wrong or expired.`,
      fix: ecr
        ? "Give the node's IAM role the AmazonEC2ContainerRegistryPullOnly policy, and for another account's repository add a repository policy too."
        : "Create a pull secret in the pod's own namespace, and name it under imagePullSecrets in the pod or its ServiceAccount.",
      commands: secret,
    };
  }
  if (/not found|manifest unknown|\b404\b|NotFound|name unknown/i.test(message) && !/lookup|no such host/i.test(message)) {
    const tag = /:([^:/@]+)$/.exec(shown.split("@")[0])?.[1];
    return {
      id: "image-not-found",
      title: tag ? `There is no "${tag}" tag for this image` : "The registry does not have this image",
      detail: `${registry === "docker.io" ? "Docker Hub" : registry} was reached and answered that ${shown ? `"${shown}"` : "the image"} is not there. Either the tag or the repository name is wrong, or the build that should push it failed.`,
      fix: "Check that the pipeline pushed this exact tag, then correct the image field.",
      commands: [`docker manifest inspect ${ref}`],
    };
  }
  if (/x509|certificate/i.test(message)) {
    return {
      id: "image-tls",
      title: "The node does not trust the registry's certificate",
      detail: "The connection reached the registry and stopped at its TLS certificate, which is expired, for another name, or signed by a private CA that the node does not know.",
      fix: "Install the CA certificate in the container runtime's configuration on every node, or renew the certificate.",
      commands: [`openssl s_client -connect ${registry === "docker.io" ? "registry-1.docker.io" : registry.split(":")[0]}:${registry.split(":")[1] ?? "443"} -showcerts </dev/null`],
    };
  }
  if (/server gave HTTP response to HTTPS client/i.test(message)) {
    return {
      id: "image-http",
      title: "The registry speaks plain HTTP",
      detail: "The container runtime uses HTTPS for every registry unless its configuration says otherwise.",
      fix: "Put TLS in front of the registry, or list it as an HTTP registry in containerd's hosts.toml on every node.",
    };
  }
  if (/no space left on device/i.test(message)) {
    return { id: "image-disk", title: "The node's disk is full", detail: "The image was found, but there was no room to unpack it.", fix: "Free disk space on the node or give it a larger disk.", commands: [`kubectl describe node ${safe(pod.node, "NODE")}`] };
  }
  if (/no such host|lookup .* on |server misbehaving|temporary failure in name resolution/i.test(message)) {
    return {
      id: "image-dns",
      title: `The node cannot look up ${registry}`,
      detail: "The host name of the registry did not resolve. This uses the node's own DNS, not the cluster's.",
      fix: "Check the spelling of the registry, then DNS on the node.",
    };
  }
  if (/i\/o timeout|deadline exceeded|connection refused|connection reset|network is unreachable|no route to host|TLS handshake timeout|registry is unavailable|RegistryUnavailable|request canceled|Client\.Timeout/i.test(message)) {
    return {
      id: "image-network",
      title: `The node cannot reach ${registry}`,
      detail: "The registry did not answer. In a private subnet the usual reason is a missing NAT gateway or VPC endpoint; elsewhere, a firewall or proxy.",
      fix: "Test the connection from the node, then fix the route, security group or proxy.",
    };
  }
  if (/signature validation failed|SignatureValidationFailed/i.test(message)) {
    return { id: "image-signature", title: "The image failed the signature check", detail: "The node only accepts signed images, and this one has no valid signature.", fix: "Sign the image in your pipeline, or correct the policy on the node." };
  }
  if (/failed to pull/i.test(message)) {
    return {
      id: "image-pull",
      title: "The image cannot be pulled",
      detail: "The end of the message is the part that counts: it is what the registry or the container runtime answered. This is not one of the common answers.",
      fix: "Pull the same image on your own machine. If that works, the trouble is on the node: its disk, its network or its container runtime.",
      commands: [`docker pull ${ref}`],
    };
  }
  return {
    id: "image-pull",
    title: "The image cannot be pulled",
    detail: "This output does not include the registry's answer, which holds the reason. It is in the event that starts with Failed to pull image. Kubernetes waits longer between tries, up to five minutes.",
    fix: "Describe the pod right after a new try and read that event. Test the same image from your own machine to separate a wrong name from a login problem.",
    commands: [`${describeCommand(pod)} | grep -A 2 "Failed to pull"`, `docker manifest inspect ${ref}`],
  };
}

/* ---------- Starting a container ---------- */

function configAdvice(message: string, pod: Pod): Advice {
  const n = names(pod);
  const missing = /(secret|configmap) "([^"]+)" not found/i.exec(message);
  if (missing) {
    const kind = missing[1].toLowerCase() === "secret" ? "Secret" : "ConfigMap";
    return {
      id: "missing-ref",
      title: `The ${kind} "${missing[2]}" does not exist${pod.namespace ? ` in ${pod.namespace}` : ""}`,
      detail: `The container takes a value from this ${kind}, and Kubernetes does not start it without one. A ${kind} is only visible inside its own namespace.`,
      fix: `Create the ${kind} in the pod's namespace, or correct the name. The container starts by itself soon after.`,
      commands: [`kubectl get ${kind.toLowerCase()}${n.ns}`],
    };
  }
  const key = /couldn't find key (\S+) in (Secret|ConfigMap) ([^/\s]+)\/(\S+)/i.exec(message);
  if (key) {
    const kind = /secret/i.test(key[2]) ? "Secret" : "ConfigMap";
    return {
      id: "missing-key",
      title: `The ${kind} "${key[4]}" has no key "${key[1]}"`,
      detail: `The ${kind} is there, but the key that the container asks for is not in it. Keys are case-sensitive.`,
      fix: "Add the key, or correct the name in the pod.",
      commands: [`kubectl describe ${kind.toLowerCase()} ${safe(key[4], "NAME")}${n.ns}`],
    };
  }
  if (/non-numeric user/.test(message)) {
    const user = /non-numeric user \(([^)]+)\)/.exec(message)?.[1];
    return {
      id: "non-numeric-user",
      title: "Kubernetes cannot tell whether the image runs as root",
      detail: `runAsNonRoot is set, and the image names its user${user ? ` "${user}"` : ""} instead of giving a number. Kubernetes only trusts a number.`,
      fix: "Use a numeric USER in the Dockerfile, or set runAsUser to that user's ID.",
      yaml: "securityContext:\n  runAsNonRoot: true\n  runAsUser: 10001   # the ID of the image's user",
    };
  }
  if (/runAsNonRoot|non-root/.test(message)) {
    return {
      id: "runs-as-root",
      title: "The image runs as root, and the pod forbids that",
      detail: "runAsNonRoot is set, while the image or runAsUser says user 0.",
      fix: "Add a USER to the Dockerfile, or set runAsUser to a user that can read the app's files. Keep runAsNonRoot on.",
      yaml: "securityContext:\n  runAsNonRoot: true\n  runAsUser: 10001",
    };
  }
  return {
    id: "config-error",
    title: "Kubernetes could not put the container's settings together",
    detail: "This status is almost always a Secret, a ConfigMap or a key in one of them that does not exist, or a runAsNonRoot rule that the image breaks. The event that starts with Error: names it.",
    fix: "Read that event, then create what is missing.",
    commands: [describeCommand(pod)],
  };
}

function startAdvice(message: string, pod: Pod): Advice {
  // The runtime quotes the program; the container's own log has it bare: exec /start.sh: no such file or directory.
  const program = /exec: \\?"([^"\\]+)\\?"/.exec(message)?.[1] ?? /(?:^|\n)exec (\/[^\s:]+):/.exec(message)?.[1];
  const quoted = program ? `"${program}"` : "the command";
  if (/exec format error/i.test(message)) {
    return {
      id: "exec-format",
      title: "The program does not fit this node's CPU",
      detail: "The Linux kernel refused to run it. The image was built for another architecture, or the entrypoint is a script with no #! line at the top.",
      fix: "Build the image for the node's architecture. For a script, make #!/bin/sh its first line.",
      commands: ["kubectl get nodes -L kubernetes.io/arch"],
    };
  }
  if (/executable file not found/i.test(message)) {
    return {
      id: "command-not-found",
      title: `The image has no program called ${quoted}`,
      detail: `The container's command starts with ${quoted}, and no such program is on the PATH in the image. Small images often have no bash, only sh, and distroless images have no shell at all.${program && /\s/.test(program) ? " Here the whole command line was given as one name, so the arguments have to be separate items in the list." : ""}`,
      fix: "Correct command or args. command replaces the image's ENTRYPOINT, and args replaces its CMD.",
      yaml: program && /\s/.test(program) ? `command: [${program.trim().split(/\s+/).map((p) => JSON.stringify(p)).join(", ")}]` : undefined,
    };
  }
  if (/not a directory|Are you trying to mount a directory onto a file/i.test(message)) {
    return {
      id: "mount-type",
      title: "A volume is mounted over a file",
      detail: "The mount path is a file in the image, and a ConfigMap or Secret mounts as a folder.",
      fix: "To replace one file, add subPath with the key's name. Otherwise mount the volume at a folder of its own.",
    };
  }
  if (/permission denied/i.test(message)) {
    return {
      id: "not-executable",
      title: `${program ? quoted : "The start command"} is not allowed to run`,
      detail: "The file is in the image but has no execute permission for the user the container runs as.",
      fix: "Run chmod +x on the file in the Dockerfile, or use COPY --chmod=755.",
    };
  }
  if (/no such file or directory/i.test(message)) {
    return {
      id: "command-not-found",
      title: `${program ? quoted : "The start command"} is not in the image`,
      detail: "The path does not exist. If you can see the file in the image, look at its first line: a script saved with Windows line ends, or one that names a missing shell, gives the same error.",
      fix: "Correct the path in command, or fix the script's first line and line ends.",
    };
  }
  if (/OOM-killed|memory limit too low/i.test(message)) {
    return { id: "limit-too-low", title: "The memory limit is too low to start the container", detail: "It ran out of memory before the program began. A limit written as 128m means 0.128 bytes, not 128 MiB.", fix: "Check the unit (Mi, not m) and raise the limit." };
  }
  if (/no command specified/i.test(message)) return { id: "no-command", title: "The image has no command to run", detail: "Neither the image nor the pod says what to start.", fix: "Set command in the pod, or CMD or ENTRYPOINT in the Dockerfile." };
  if (/deadline exceeded|is reserved for/i.test(message)) {
    return {
      id: "runtime-slow",
      title: "The container runtime on the node did not answer in time",
      detail: "The kubelet asked for the container and gave up waiting. A later try can then report that the name is already reserved. The node is usually overloaded, often on disk.",
      fix: "Check the node's disk and load. Moving the pod to another node is a quick way to confirm it.",
      commands: [`kubectl describe node ${safe(pod.node, "NODE")}`],
    };
  }
  if (/nvidia|\bCDI devices?\b/i.test(message)) {
    return {
      id: "gpu-runtime",
      title: "The node's GPU setup stops the container from starting",
      detail: "The NVIDIA hook runs before your program, and it failed. The driver, the container toolkit and the device plugin on the node do not fit together, or no GPU was given to this container.",
      fix: "Check that nvidia-smi works on the node, that the GPU operator's or device plugin's pods are healthy, and that the container asks for nvidia.com/gpu.",
      commands: ["kubectl get pods -A | grep -i nvidia", `kubectl describe node ${safe(pod.node, "NODE")} | grep nvidia.com/gpu`],
    };
  }
  return {
    id: "start-error",
    title: "The container could not be started",
    detail: "The runtime failed before the program ran, so there are no logs. The message says what it tripped over.",
    fix: "Check command, args, the mounts and the securityContext against the message.",
    commands: [describeCommand(pod)],
  };
}

/* ---------- Volumes and network ---------- */

function mountAdvice(message: string, pod: Pod): Advice {
  const n = names(pod);
  const volume = /for volume "([^"]+)"/.exec(message)?.[1] ?? /unmounted volumes=\[([^\]\s]+)/.exec(message)?.[1];
  const missing = /(secret|configmap)s? "([^"]+)" not found/i.exec(message);
  if (missing) {
    const kind = missing[1].toLowerCase() === "secret" ? "Secret" : "ConfigMap";
    return {
      id: "missing-ref",
      title: `The ${kind} "${missing[2]}" does not exist${pod.namespace ? ` in ${pod.namespace}` : ""}`,
      detail: `The pod mounts it${volume ? ` as the volume "${volume}"` : ""}, and stays in ContainerCreating until it is there.`,
      fix: `Create the ${kind} in the pod's namespace, or correct the name. The kubelet tries again by itself.`,
      commands: [`kubectl get ${kind.toLowerCase()}${n.ns}`],
    };
  }
  const key = /references non-existent (secret|config) key: (\S+)/i.exec(message);
  if (key) {
    return { id: "missing-key", title: `The mounted ${/secret/i.test(key[1]) ? "Secret" : "ConfigMap"} has no key "${key[2]}"`, detail: "The volume lists single keys under items, and one of them is not there.", fix: "Add the key, or correct it under items." };
  }
  if (/Multi-Attach/.test(message)) {
    return {
      id: "multi-attach",
      title: "The disk is still attached to another node",
      detail: "The volume is ReadWriteOnce, so one node at a time can use it. The old pod still runs elsewhere, or its node went away without letting go of the disk.",
      fix: "Make sure the old pod is gone. For a Deployment with one replica and a disk, use strategy type Recreate so that the old pod stops first. After a node failure, Kubernetes detaches the disk by force after about six minutes.",
      commands: [`kubectl get pods${n.ns} -o wide`, "kubectl get volumeattachment"],
    };
  }
  if (/not found in the list of registered CSI drivers/.test(message)) {
    const driver = /driver name (\S+) not found/.exec(message)?.[1];
    return {
      id: "csi-missing",
      title: `The storage driver ${driver ?? ""} is not running on this node`.replace("  ", " "),
      detail: "The volume needs a CSI driver, and the kubelet on this node has not heard from it. Its node pod is missing, crashing, or cannot run on a tainted node.",
      fix: "Check the driver's DaemonSet. On EKS, the EBS and EFS drivers are add-ons that you install yourself.",
      commands: ["kubectl get csidriver", "kubectl get pods -n kube-system -o wide | grep csi"],
    };
  }
  if (/not registered|failed to sync (?:configmap|secret) cache/.test(message)) {
    return { id: "mount-wait", title: "The kubelet had not loaded the pod's ConfigMaps or Secrets yet", detail: "This one normally clears within seconds. It often shows up when the pod is being deleted.", fix: "Only look further if it keeps coming back." };
  }
  if (/access denied|permission denied/i.test(message)) {
    return { id: "mount-denied", title: "The storage server refused the mount", detail: `The volume${volume ? ` "${volume}"` : ""} was reached, but this node may not use it.`, fix: "For NFS, check the export's allowed clients. For EFS, check the security group and the access point. For a cloud disk, check the driver's IAM role." };
  }
  if (/bad option|unknown filesystem type|need a \/sbin\/mount/i.test(message)) {
    return { id: "mount-helper", title: "The node lacks the program that mounts this kind of volume", detail: "The mount command does not know the file system.", fix: "Install the client package on the nodes, such as nfs-common on Ubuntu or nfs-utils on Amazon Linux." };
  }
  return {
    id: "mount-failed",
    title: `${volume ? `The volume "${volume}"` : "A volume"} could not be ${/^AttachVolume/.test(message) ? "attached to the node" : "mounted"}`,
    detail: "No container starts until every volume is mounted. A timeout message only says that it took too long; an earlier event usually gives the reason.",
    fix: "Check the claim behind the volume and the storage driver's pods.",
    commands: [`kubectl get pvc${n.ns}`, `kubectl get events${n.ns} --sort-by=.lastTimestamp`],
  };
}

function sandboxAdvice(message: string): Advice {
  if (/failed to assign an IP address|no IP addresses available|no available IP|InsufficientFreeAddresses/i.test(message)) {
    return {
      id: "no-ip",
      title: "There is no free IP address for the pod",
      detail: /failed to assign an IP address/i.test(message)
        ? "This is the Amazon VPC network plugin. Either the subnet has no addresses left, or the node has reached the number its instance type can hold."
        : "The network plugin has handed out every address in this node's range.",
      fix: /failed to assign an IP address/i.test(message)
        ? "Look at the free addresses in the subnet. Turn on prefix delegation, or add a larger subnet for pods."
        : "Remove leftover pods on the node, or give the cluster a larger pod range.",
      commands: /failed to assign an IP address/i.test(message) ? ["aws ec2 describe-subnets --query 'Subnets[].[SubnetId,CidrBlock,AvailableIpAddressCount]' --output table"] : undefined,
    };
  }
  if (/runtime handler|no runtime for/i.test(message)) return { id: "runtime-class", title: "The node does not have the runtime this pod asks for", detail: "runtimeClassName names a handler that is not configured on this node.", fix: "Install the runtime on the node, or remove runtimeClassName." };
  if (/pull|image/i.test(message) && /pause|sandbox image/i.test(message)) {
    return { id: "pause-image", title: "The node cannot pull the pause image", detail: "Every pod starts with a tiny pause container, and its image could not be downloaded.", fix: "Check the node's route to the registry, and the sandbox image in the containerd configuration." };
  }
  if (/subnet\.env: no such file/.test(message)) {
    return { id: "network", title: "Flannel is not running on this node", detail: "It writes the file /run/flannel/subnet.env when it starts, and that file is missing.", fix: "Check the flannel pod on this node and read its log. A pod range that does not match the cluster's is a common reason.", commands: ["kubectl get pods -A -o wide | grep flannel"] };
  }
  if (!/network|\bcni\b|plugin type/i.test(message)) {
    return {
      id: "sandbox",
      title: "The node could not set up the pod's sandbox",
      detail: `The sandbox is what a pod's containers run in, and it comes before any of them. ${/deadline exceeded/i.test(message) ? "The container runtime took too long, which points to an overloaded node or a network plugin that hangs." : "The container runtime on the node refused it."}`,
      fix: "Try the pod on another node. If it works there, look at containerd and the kubelet on this one.",
      commands: ["journalctl -u containerd -u kubelet --since '15 minutes ago'   # on the node"],
    };
  }
  return {
    id: "network",
    title: "The pod's network could not be set up",
    detail: "The failure is in the network plugin on the node, not in your container.",
    fix: "Check that the network plugin's pod (Calico, Cilium, Flannel, aws-node) runs on this node, and read its logs.",
    commands: ["kubectl get pods -n kube-system -o wide"],
  };
}

/* ---------- Probes ---------- */

const probeOf = (message: string) => /(Liveness|Readiness|Startup) probe/.exec(message)?.[1] as ProbeType | undefined;

/** What a failed probe message points to, in one or two sentences. */
function probeCause(message: string, c: PodContainer | undefined, type: ProbeType): { why: string; fix: string } {
  const probe = c?.probes[type];
  const port = probe?.port;
  if (/connection refused/i.test(message)) {
    if (port && /^\d+$/.test(port) && c && c.ports.length > 0 && !c.ports.includes(port)) {
      return { why: `Nothing answers on port ${port}. The container declares port ${c.ports.join(", ")}, so the probe may be looking at the wrong one.`, fix: "Point the probe at the port the app listens on." };
    }
    return {
      why: `Nothing answers on ${port ? `port ${port}` : "the probe's port"}. The app has not opened it yet, uses another port, or listens on 127.0.0.1 only.`,
      fix: "Check which address and port the app logs at start-up. It has to listen on 0.0.0.0.",
    };
  }
  const code = /statuscode:?\s*(\d{3})/i.exec(message)?.[1];
  if (code) {
    if (code === "404") return { why: "The app answers, but the probe's path does not exist (404).", fix: "Correct the path in the probe." };
    if (code === "401" || code === "403") return { why: `The app answers, but wants a login for the probe's path (${code}).`, fix: "Use a health path that needs no login." };
    if (/^3/.test(code)) return { why: `The app sends the probe elsewhere (${code}).`, fix: "Point the probe at a path that answers directly." };
    return { why: `The app answers with ${code}, so it runs but reports that it is not well.`, fix: "Read the app's logs for that request. A health check that also tests the database fails whenever the database does." };
  }
  if (/HTTP response to HTTPS client|malformed HTTP response|first record does not look like/i.test(message)) return { why: "The probe and the app do not agree on HTTP or HTTPS.", fix: "Set scheme: HTTPS on the probe if the app serves TLS, or remove it if not." };
  if (/deadline exceeded|Client\.Timeout|timed? ?out/i.test(message)) {
    return {
      why: `The app did not answer within ${probe ? plural(probe.timeout, "second") : "the timeout, which is 1 second unless you set it"}.`,
      fix: "Raise timeoutSeconds, and check whether the container is short of CPU: a low CPU limit makes health checks slow.",
    };
  }
  if (/executable file not found|no such file or directory/i.test(message)) return { why: "The probe runs a command that is not in the image.", fix: "Use a command the image has, or an httpGet, tcpSocket or grpc probe." };
  if (/EOF|connection reset/i.test(message)) return { why: "The app closed the connection without an answer.", fix: "Check that the probe uses the right port and scheme, and look for a crash in the logs at that moment." };
  if (/no route to host|network is unreachable/i.test(message)) return { why: "The node could not reach the pod's address.", fix: "Check the network plugin on this node." };
  return { why: "The check itself reported a failure; its output is in the event.", fix: "Run the same check by hand inside the container." };
}

/* ---------- Exit codes ---------- */

const SIGNALS: Record<number, string> = { 4: "SIGILL", 6: "SIGABRT", 7: "SIGBUS", 8: "SIGFPE", 9: "SIGKILL", 11: "SIGSEGV", 13: "SIGPIPE", 15: "SIGTERM" };

function exitAdvice(code: number, term: ContainerState, c: PodContainer): Advice {
  const ran = term.ranFor === undefined ? "" : term.ranFor < 1 ? " It ran for less than a second." : ` It ran for ${duration(term.ranFor)}.`;
  const early = term.ranFor !== undefined && term.ranFor <= 10;
  if (term.reason === "ContainerStatusUnknown" || (term.reason === "Unknown" && code === 255)) {
    return { id: "node-lost", title: "Kubernetes lost track of the container", detail: "The node restarted or its runtime was reset, so nobody saw how the container ended. The exit code is a placeholder.", fix: "Check the node around that time. The container itself may be fine." };
  }
  switch (code) {
    case 0:
      return {
        id: "exit-0",
        title: "The program finishes, and Kubernetes starts it again",
        detail: `Exit code 0 means success.${ran} A Deployment expects a program that keeps running, so one that ends is restarted every time. A server that moves itself to the background looks the same.`,
        fix: "Run the server in the foreground. If the work is meant to end, use a Job or CronJob.",
      };
    case 126:
      return { id: "exit-126", title: "The start command was found but could not be run", detail: `Exit code 126 usually means that the script has no execute permission.${ran}`, fix: "Run chmod +x on it in the Dockerfile, or use COPY --chmod=755." };
    case 127:
      return { id: "exit-127", title: "The start command was not found", detail: `Exit code 127 comes from a shell that could not find the program: a typo, a program that is not in the image, or a script saved with Windows line ends.${ran}`, fix: "Check command and args against what the image contains." };
    case 134:
      return { id: "exit-134", title: "The program stopped itself (SIGABRT)", detail: `Exit code 134 is an abort, often a failed assertion, or Node.js running out of heap.${ran}`, fix: "Read the last lines of the log. For Node.js, set --max-old-space-size below the memory limit." };
    case 137:
      return {
        id: "exit-137",
        title: "Something killed the container (SIGKILL), and it was not recorded as out of memory",
        detail: `Exit code 137 only says that it was killed.${ran} Without OOMKilled next to it, look for a failed liveness probe, or a shutdown that took longer than the grace period.`,
        fix: "Read the events for a probe failure or a Killing event. If the app ignores SIGTERM, make it handle the signal.",
      };
    case 139:
      return { id: "exit-139", title: "The program crashed with a memory access error (SIGSEGV)", detail: `Exit code 139 is a segmentation fault, in the program or in a native library it loads.${ran}`, fix: "Check for a library built for another base image, such as glibc code on Alpine, then try the previous image." };
    case 143:
      return {
        id: "exit-143",
        title: "The container was asked to stop, and it did (SIGTERM)",
        detail: `Exit code 143 is a normal stop.${ran} The question is who asked: a failed liveness probe, a rollout, or a node being drained.`,
        fix: "Look for Killing and Unhealthy events. If there are none and it happens once, it was probably a rollout.",
      };
  }
  const signal = code > 128 && code < 160 ? SIGNALS[code - 128] : undefined;
  if (signal) return { id: "exit-signal", title: `The program was ended by ${signal}`, detail: `Exit code ${code} is 128 plus the signal number.${ran}`, fix: "Read the last lines of the log, then look for a crash in the program or a native library." };
  return {
    id: "exit-app",
    title: `The program ${early ? "stops right after it starts" : "stopped with an error"} (exit code ${code})`,
    detail: `This code comes from the program itself, so the reason is in its log.${ran}${early ? " Stopping this fast usually means a missing setting, a file it cannot read, or a database it cannot reach." : ""}`,
    fix: `Read the log of the run that failed.${c.restarts > 0 ? " Without --previous you get the new run, which may not have failed yet." : ""}`,
  };
}

/* ---------- One container ---------- */

function memoryYaml(limit: string): string | undefined {
  const mib = parseMemory(limit);
  if (!mib || mib < 1) return undefined;
  const next = Math.ceil(mib * 2);
  const text = next >= 1024 && next % 1024 === 0 ? `${next / 1024}Gi` : `${next}Mi`;
  return `resources:\n  requests:\n    memory: ${text}\n  limits:\n    memory: ${text}   # was ${limit}, a starting point to measure from`;
}

function crash(pod: Pod, c: PodContainer, events: PodEvent[]): PodFinding | undefined {
  const looping = c.state?.kind === "Waiting" && c.state.reason === "CrashLoopBackOff";
  const term = c.state?.kind === "Terminated" ? c.state : c.last;
  const over = c.state?.kind === "Terminated";
  if (!term && !looping) return undefined;
  // An init container that finished, or a pod that completed, is not a problem.
  if (over && c.state?.exitCode === 0 && c.state.reason !== "OOMKilled") return undefined;
  if (c.kind === "ephemeral") return undefined;

  const well = c.state?.kind === "Running" && c.ready === true;
  const severity: Severity = looping || over ? "high" : well ? "medium" : "high";
  const base = { container: c.name, severity, line: term?.line ?? c.state?.line, guide: GUIDES.crash };
  const again = c.restarts > 0 ? `Restarted ${c.restarts === 1 ? "once" : `${c.restarts} times`}` : "";
  const evidence = [again, term && `last run ended with ${term.reason || "no reason"}, exit code ${term.exitCode ?? "unknown"}`].filter(Boolean).join("; ");
  const n = names(pod);
  const logs = logsCommand(pod, c.name, !(over && c.restarts === 0));

  if (!term) {
    return { ...base, id: "crash-loop", evidence: again || undefined, title: "The container keeps crashing", detail: "The output has no Last State, which holds the exit code of the run that failed.", fix: "Read the log of the previous run, then paste the full output of kubectl describe pod.", commands: `${logs}\n${describeCommand(pod)}` };
  }

  const about = events.filter((e) => e.container === undefined || e.container === c.name);
  const killing = newest(about.filter((e) => /failed (?:liveness|startup) probe/i.test(e.message) && (e.container === c.name || new RegExp(`\\b${escape(c.name)}\\b`).test(e.message) || pod.containers.length === 1)));
  const failed = newest(about.filter((e) => /^(?:Liveness|Startup) probe (?:failed|errored)/.test(e.message) && (e.container === c.name || single(pod, probeOf(e.message)!) === c)));

  if (term.reason === "OOMKilled") {
    const limit = c.limits.memory;
    const podLimit = pod.podLimits.memory;
    return {
      ...base,
      id: "oom",
      evidence,
      title: limit ? `Out of memory, with a limit of ${limit}` : podLimit ? `Out of memory, with a limit of ${podLimit} for the whole pod` : "Out of memory, with no limit on the container",
      detail: limit || podLimit
        ? `The kernel killed it, most likely because it reached that limit. If it was using far less, the whole node ran out.${term.ranFor !== undefined ? ` It lasted ${duration(term.ranFor)}, which ${term.ranFor < 60 ? "points to a limit below what it needs to start" : "leaves room for either a slow leak or a busy moment"}.` : ""} The log often stops mid-line, because the program got no warning.`
        : "No memory limit is shown for this container, so the node itself probably ran out. The kernel then picks a victim, and pods with no memory request go first.",
      fix: limit || podLimit
        ? "Measure what the app uses, then set the limit above its peak. If usage climbs without end, it is a leak, and a higher limit only delays the next crash."
        : "Set a memory request and limit on this container and on its neighbours, so that one of them cannot take the whole node.",
      commands: [`kubectl top pod ${n.pod}${n.ns} --containers`, logs].join("\n"),
      yaml: limit ? memoryYaml(limit) : undefined,
      guide: GUIDES.oom,
    };
  }

  const start = /^(?:StartError|ContainerCannotRun|RunContainerError)$/.test(term.reason) || (term.message !== "" && isStart(term.message));
  if (start) {
    const event = newest(about.filter((e) => isStart(e.message)));
    const message = term.message || event?.message || "";
    const { commands, ...advice } = startAdvice(message, pod);
    return { ...base, ...advice, evidence: quote(message) || evidence, commands: commands?.join("\n") };
  }

  if (killing || (failed && (term.exitCode === 137 || term.exitCode === 143))) {
    const event = failed ?? killing!;
    const type = (failed && probeOf(failed.message)) ?? (/startup/i.test(killing?.message ?? "") ? "Startup" : "Liveness");
    const probe = c.probes[type];
    const allowed = probe ? probe.delay + probe.period * probe.failures : undefined;
    const slow = term.ranFor !== undefined && allowed !== undefined && term.ranFor <= allowed + probe!.timeout * probe!.failures + 45;
    const cause = failed ? probeCause(failed.message, c, type) : { why: "The event with the probe's own error is not in this output.", fix: "Run the same check by hand inside the container." };
    return {
      ...base,
      id: "probe-kill",
      title: `Kubernetes restarts the container because its ${type.toLowerCase()} probe fails`,
      evidence: quote(event.message),
      line: event.line ?? base.line,
      detail: `The program did not crash by itself. ${cause.why}${probe && allowed ? ` With the current settings it gets about ${duration(allowed)} before Kubernetes gives up${slow ? `, and the last run lasted ${duration(term.ranFor!)}, so it may only be slow to start` : ""}.` : ""}`,
      fix: slow && type === "Liveness" && !c.probes.Startup ? `${cause.fix} If the app needs longer to start, add a startup probe instead of a longer liveness delay.` : cause.fix,
      yaml: slow && type === "Liveness" && !c.probes.Startup && probe ? startupYaml(probe.target, probe.port) : undefined,
      commands: logs,
      guide: GUIDES.probes,
    };
  }

  const { commands, ...advice } = exitAdvice(term.exitCode ?? 1, term, c);
  const finding: PodFinding = { ...base, ...advice, evidence, commands: [logs, ...(commands ?? [])].join("\n") };
  if (term.message) finding.evidence = quote(`${evidence}; message: ${term.message}`);
  if (well) finding.detail += " It is running and ready now, so this is about the earlier run.";
  if (advice.id === "exit-137") finding.guide = GUIDES.oom;
  return finding;
}

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

function startupYaml(target: string, port?: string): string | undefined {
  const http = /^http-get\s+(\w+):\/\/[^/]*(\/\S*)?$/.exec(target);
  const check = http && port ? `  httpGet:\n    path: ${http[2] ?? "/"}\n    port: ${port}${http[1] === "https" ? "\n    scheme: HTTPS" : ""}` : /^tcp-socket/.test(target) && port ? `  tcpSocket:\n    port: ${port}` : undefined;
  return check ? `startupProbe:\n${check}\n  periodSeconds: 10\n  failureThreshold: 30   # up to 5 minutes to start` : undefined;
}

/** The only container with a probe of this type, so an event without a container name can be placed. */
function single(pod: Pod, type: ProbeType): PodContainer | undefined {
  const found = pod.containers.filter((c) => c.probes[type]);
  if (found.length === 1) return found[0];
  const main = pod.containers.filter((c) => c.kind === "main");
  return found.length === 0 && main.length === 1 ? main[0] : undefined;
}

function container(pod: Pod, c: PodContainer, crashed: boolean): PodFinding[] {
  const out: PodFinding[] = [];
  const waiting = c.state?.kind === "Waiting" ? c.state : undefined;
  const mine = (e: PodEvent) => e.container === c.name || (e.container === undefined && (pod.containers.length === 1 || e.message.includes(`"${c.image}"`)));
  const add = (advice: Advice, evidence: string, line: number | undefined, guide: string) => {
    const { commands, ...rest } = advice;
    out.push({ ...rest, severity: "high", container: c.name, evidence: evidence ? quote(evidence) : undefined, line, commands: commands?.join("\n"), guide });
  };

  if (waiting && IMAGE_REASONS.test(waiting.reason)) {
    const failed = newest(pod.events.filter((e) => /^Failed to pull image|^image pull failed|pull policy of Never|default image tag/i.test(e.message) && (mine(e) || pod.containers.length === 1)));
    const message = failed?.message ?? waiting.message;
    add(pullAdvice(`${message}${/^(?:Invalid|ErrImageNever)/.test(waiting.reason) ? ` ${waiting.reason}` : ""}`, c.image, pod), message || waiting.reason, failed?.line ?? waiting.line, GUIDES.image);
  } else if (waiting?.reason === "CreateContainerConfigError") {
    const failed = newest(pod.events.filter((e) => isConfig(e.message) && (e.container === undefined || e.container === c.name)));
    const message = failed?.message ?? waiting.message;
    add(configAdvice(message, pod), message || waiting.reason, failed?.line ?? waiting.line, GUIDES.crash);
  } else if (waiting && /^(?:CreateContainerError|RunContainerError|PreCreateHookError|PreStartHookError|PostStartHookError)$/.test(waiting.reason)) {
    const failed = newest(pod.events.filter((e) => e.type === "Warning" && (e.reason === "Failed" || e.reason === "FailedPostStartHook") && !/^Error: (?:Create|Run)Container/.test(e.message) && (e.container === undefined || e.container === c.name)));
    const message = waiting.message || c.last?.message || failed?.message || "";
    if (waiting.reason === "PostStartHookError") {
      add({ id: "post-start", title: "The postStart hook fails, so the container is stopped", detail: "Kubernetes kills a container when its postStart hook returns an error.", fix: "Run the hook's command by hand in the container, and move work that may fail into the program itself.", commands: [logsCommand(pod, c.name)] }, message || waiting.reason, waiting.line, GUIDES.crash);
    } else add(startAdvice(message, pod), message || waiting.reason, failed?.line ?? waiting.line, GUIDES.crash);
  } else {
    const finding = crash(pod, c, pod.events);
    if (finding) out.push(finding);
    else if (c.kind === "main" && c.state?.kind === "Terminated" && c.state.exitCode === 0) {
      out.push({ id: "finished", severity: "low", container: c.name, title: "This container finished without an error", line: c.state.line, detail: "Exit code 0 means success. In a Job that is the goal. In a Deployment Kubernetes starts it again, because it expects the program to keep running.", fix: "If the pod should keep serving, run the program in the foreground.", commands: logsCommand(pod, c.name, false) });
    }
  }

  // Readiness: the container runs, but gets no traffic.
  const running = c.state?.kind === "Running";
  const readiness = newest(pod.events.filter((e) => /^Readiness probe (?:failed|errored)/.test(e.message) && (e.container === c.name || (e.container === undefined && single(pod, "Readiness") === c))));
  const startup = newest(pod.events.filter((e) => /^Startup probe (?:failed|errored)/.test(e.message) && (e.container === c.name || (e.container === undefined && single(pod, "Startup") === c))));
  if (running && c.kind === "main" && c.ready === false && !crashed && !out.some((f) => f.id === "probe-kill")) {
    const event = startup ?? readiness;
    if (event) {
      const type: ProbeType = startup ? "Startup" : "Readiness";
      const cause = probeCause(event.message, c, type);
      out.push({
        id: "not-ready",
        // After a crash the container may simply still be starting.
        severity: out.length > 0 ? "medium" : "high",
        container: c.name,
        title: startup ? "The container runs, but its startup probe has not passed yet" : "The container runs, but it is not ready, so it gets no traffic",
        evidence: quote(event.message),
        line: event.line,
        detail: `${cause.why} ${startup ? "The other probes wait for this one, and the container is restarted if it never passes." : "A failed readiness probe takes the pod out of its Services and does not restart it."}`,
        fix: cause.fix,
        commands: logsCommand(pod, c.name, false),
        guide: GUIDES.probes,
      });
    } else if (!out.length) {
      const has = c.probes.Readiness || c.probes.Startup;
      out.push({
        id: "not-ready-yet",
        severity: "medium",
        container: c.name,
        title: "The container runs but is not ready",
        line: c.state?.line,
        detail: has ? "Its probe has not passed yet, and this output has no event that says why." : "It has no readiness probe, so this usually lasts only a moment after a start.",
        fix: "Wait a minute and describe the pod again. If it stays like this, read the log.",
        commands: logsCommand(pod, c.name, false),
        guide: GUIDES.probes,
      });
    }
  } else if (running && c.ready && readiness) {
    out.push({
      id: "probe-flaky",
      severity: "low",
      container: c.name,
      title: `The readiness probe failed ${readiness.count > 1 ? `${readiness.count} times` : "once"}, but the container is ready now`,
      evidence: quote(readiness.message),
      line: readiness.line,
      detail: "A few failures right after a start are normal. If they keep coming, the pod drops in and out of its Service.",
      fix: probeCause(readiness.message, c, "Readiness").fix,
      guide: GUIDES.probes,
    });
  }
  return out;
}

/* ---------- One pod ---------- */

function podLevel(pod: Pod): PodFinding[] {
  const n = names(pod);
  const text = `${pod.reason} ${pod.message}`;
  const base = { severity: "high" as const, evidence: quote(pod.message || pod.reason), line: pod.statusLine };
  if (pod.reason === "Evicted") {
    const resource = /low on resource: \[?([\w-]+)/.exec(pod.message)?.[1] ?? /condition: \[?(\w+)Pressure/.exec(pod.message)?.[1]?.toLowerCase();
    const own = /exceeded its local ephemeral storage limit|ephemeral local storage usage exceeds|EmptyDir volume .* exceeds/i.test(pod.message);
    const disk = resource === "ephemeral-storage" || resource === "disk" || resource === "inodes";
    return [{
      ...base,
      id: "evicted",
      title: own ? "Evicted: the pod used more local disk than it is allowed" : `Evicted: the node ran low on ${disk ? "disk space" : resource === "memory" ? "memory" : (resource ?? "resources")}`,
      detail: own
        ? "Logs, files written inside the container and emptyDir volumes all count towards this limit."
        : `The kubelet removed the pod to save the node. ${disk ? "Logs, images and files written inside containers fill the same disk." : "Pods that use more than they request go first."} An evicted pod does not come back; its Deployment starts a new one elsewhere.`,
      fix: own
        ? "Raise the ephemeral-storage limit or the emptyDir sizeLimit, or write the data to a volume."
        : disk
          ? "Find what fills the disk, set ephemeral-storage requests and limits, and use a larger node disk if images take most of it."
          : "Set the memory request close to what the pod really uses, so that the scheduler leaves room for it.",
      commands: `kubectl describe node ${safe(pod.node, "NODE")}\nkubectl get pods${n.ns} --field-selector=status.phase=Failed`,
      guide: disk || own ? undefined : GUIDES.oom,
    }];
  }
  if (/^OutOf(\w+)/.test(pod.reason)) {
    return [{ ...base, id: "out-of", title: `The node had no room left for it (${pod.reason})`, detail: "The scheduler chose this node, but by the time the pod arrived the space was gone. It happens after a node restart or when something places pods by hand.", fix: "Delete the failed pod. Its controller creates a new one, which is scheduled again.", commands: `kubectl delete pod ${n.pod}${n.ns}`, guide: GUIDES.pending }];
  }
  if (/node shutdown|NodeShutdown|node is shutting down/.test(text)) {
    return [{ ...base, id: "node-shutdown", title: "The node was shut down", detail: "The pod ended with its node, often because a spot instance was reclaimed or the node was replaced.", fix: "Nothing is wrong with the pod. Run more than one replica and add a PodDisruptionBudget if this caused downtime." }];
  }
  if (pod.reason === "Preempting" || /Preempted/.test(text)) {
    return [{ ...base, id: "preempted", title: "The pod made way for a more important one", detail: "A pod with a higher priority needed the room.", fix: "Add capacity, or give this pod a higher priorityClassName if it matters as much." }];
  }
  if (pod.reason === "DeadlineExceeded") {
    return [{ ...base, id: "deadline", title: "The pod ran longer than activeDeadlineSeconds allows", detail: "The deadline covers retries too, so slow or repeated runs add up.", fix: "Raise activeDeadlineSeconds, or find out why the work takes so long.", commands: logsCommand(pod, undefined, false) }];
  }
  if (pod.reason === "NodeAffinity" || pod.reason === "NodeLost" || pod.reason === "UnexpectedAdmissionError") {
    return [{ ...base, id: "rejected", title: `The node turned the pod away (${pod.reason})`, detail: "The kubelet refused the pod, or lost contact with the cluster. This usually follows a node restart.", fix: "Delete the pod so that its controller makes a new one, then check the node.", commands: `kubectl describe node ${safe(pod.node, "NODE")}` }];
  }
  if (pod.status === "Failed" && pod.reason) {
    return [{ ...base, id: "pod-failed", title: `The pod failed (${pod.reason})`, detail: "The cluster ended the pod as a whole, not one of its containers.", fix: "The message is the best lead. Look at the node as well.", commands: `kubectl describe node ${safe(pod.node, "NODE")}` }];
  }
  if (pod.status === "Terminating" && (pod.terminatingFor ?? 0) > (pod.grace ?? 30) + 60) {
    return [{
      ...base,
      id: "stuck-terminating",
      evidence: `Terminating for ${duration(pod.terminatingFor!)}, grace period ${duration(pod.grace ?? 30)}`,
      title: "The pod is stuck while it is being deleted",
      detail: "It should have been gone when the grace period ended. Either a finalizer holds it, the node no longer answers, or a volume does not unmount.",
      fix: "Check the finalizers and the node first. Force the delete only when you are sure the container no longer runs, above all with a StatefulSet, because a second copy could write to the same data.",
      commands: `kubectl get pod ${n.pod}${n.ns} -o jsonpath='{.metadata.finalizers}'\nkubectl get node ${safe(pod.node, "NODE")}`,
    }];
  }
  return [];
}

const containerState = (c: PodContainer): string => {
  if (!c.state) return "Not started";
  if (c.state.kind === "Running") return c.ready === false ? "Running, not ready" : "Running";
  if (c.state.kind === "Terminated") return `${c.state.reason || "Terminated"}${c.state.exitCode ? ` (exit code ${c.state.exitCode})` : ""}`;
  return c.state.reason || "Waiting";
};

/** The STATUS column of kubectl get pods, from the same order of checks: init containers, then the others. */
function shownStatus(pod: Pod): string {
  if (pod.status === "Terminating") return "Terminating";
  if (pod.reason) return pod.reason;
  const init = pod.containers.filter((c) => c.kind === "init");
  for (const [i, c] of init.entries()) {
    if (c.state?.kind === "Terminated" && c.state.exitCode === 0) continue;
    if (c.state?.kind === "Running" && c.ready) continue;
    if (c.state?.kind === "Terminated") return `Init:${c.state.reason || "Error"}`;
    if (c.state?.kind === "Waiting" && c.state.reason && c.state.reason !== "PodInitializing") return `Init:${c.state.reason}`;
    if (c.state) return `Init:${i}/${init.length}`;
  }
  const main = pod.containers.filter((c) => c.kind === "main");
  const waiting = main.find((c) => c.state?.kind === "Waiting" && c.state.reason);
  if (waiting) return waiting.state!.reason;
  const ended = main.find((c) => c.state?.kind === "Terminated" && c.state.exitCode !== 0);
  if (ended) return ended.state!.reason || "Error";
  if (pod.status === "Succeeded") return "Completed";
  return pod.status || "Unknown";
}

const RANK: Severity[] = ["high", "medium", "low"];

function diagnose(pod: Pod): PodReport {
  const findings = podLevel(pod);
  const notes: string[] = [];
  const has = (reason: string) => pod.events.some((e) => e.reason === reason);
  const started = pod.containers.some((c) => c.state?.kind === "Running" || c.state?.kind === "Terminated" || c.restarts > 0) || has("Started");
  const placed = pod.node !== "" || pod.conditions.PodScheduled === "True" || started || (pod.containers.length === 0 && ["Scheduled", "FailedMount", "FailedAttachVolume", "FailedCreatePodSandBox", "NetworkNotReady"].some(has));
  const failedForGood = pod.status === "Failed" && pod.reason !== "";

  if (!placed) findings.push(...scheduling(pod));

  // Images are pulled after the volumes and the network are ready, so any of these means both worked.
  const past = started || has("Pulling") || has("Pulled") || pod.containers.some((c) => c.state?.kind === "Waiting" && !/^(?:|ContainerCreating|PodInitializing)$/.test(c.state.reason));
  if (placed && !past && !failedForGood) {
    const mounts = pod.events.filter((e) => e.reason === "FailedMount" || e.reason === "FailedAttachVolume" || (e.reason === "" && isMount(e.message)));
    // "timed out" events hide the reason that an earlier event gives.
    const mount = newest(mounts.filter((e) => !/unmounted volumes|timed out waiting/.test(e.message))) ?? newest(mounts);
    if (mount) {
      const { commands, ...advice } = mountAdvice(mount.message, pod);
      findings.push({ ...advice, severity: advice.id === "mount-wait" ? "low" : "high", evidence: quote(mount.message), line: mount.line, commands: commands?.join("\n") });
    }
    const sandbox = newest(pod.events.filter((e) => e.reason === "FailedCreatePodSandBox" || e.reason === "NetworkNotReady" || (e.reason === "" && isSandbox(e.message))));
    if (sandbox) {
      const { commands, ...advice } = sandboxAdvice(sandbox.message);
      findings.push({ ...advice, severity: "high", evidence: quote(sandbox.message), line: sandbox.line, commands: commands?.join("\n") });
    }
  }

  if (!failedForGood || pod.containers.some((c) => c.state?.reason === "OOMKilled")) {
    const crashed = pod.containers.some((c) => c.state?.kind === "Waiting" && c.state.reason === "CrashLoopBackOff");
    for (const c of pod.containers) {
      if (pod.status === "Succeeded") break;
      findings.push(...container(pod, c, crashed && c.state?.reason === "CrashLoopBackOff"));
    }
  }

  // Only events, no containers: say what they show and what is missing.
  if (pod.containers.length === 0 && findings.length === 0) findings.push(...fromEvents(pod));

  const lost = newest(pod.events.filter((e) => e.reason === "NodeNotReady" || e.reason === "TaintManagerEviction"));
  if (lost && !findings.some((f) => f.id === "node-lost" || f.id === "evicted")) {
    findings.push({ id: "node-not-ready", severity: "medium", title: "The node stopped answering", evidence: quote(lost.message), line: lost.line, detail: "Pods on a node that is not ready are moved after about five minutes.", fix: "Check the node's conditions and its kubelet.", commands: `kubectl describe node ${safe(pod.node, "NODE")}` });
  }

  if (findings.length === 0) {
    const n = names(pod);
    const init = pod.containers.find((c) => c.kind === "init" && c.state?.kind === "Running" && !c.ready);
    const pulling = newest(pod.events.filter((e) => e.reason === "Pulling" || e.reason === "Pulled"));
    if (pod.status === "Pending" && !placed) {
      const autoscaling = newest(pod.events.filter((e) => e.reason === "TriggeredScaleUp" || e.reason === "Nominated"));
      findings.push(
        autoscaling
          ? { id: "scaling", severity: "low", title: "A new node is on its way", evidence: quote(autoscaling.message), line: autoscaling.line, detail: "The autoscaler has asked for a node for this pod.", fix: "Give it a few minutes. If the pod is still Pending after ten, check whether the node joined the cluster.", commands: "kubectl get nodes", guide: GUIDES.pending }
          : { id: "no-reason", severity: "high", title: "The pod waits for a node, and the output does not say why", line: pod.statusLine, detail: pod.eventsShown === "none" ? "There are no events. Kubernetes keeps them for an hour by default, so on an older pod they may be gone. On a new pod it means that no scheduler has looked at it." : "The FailedScheduling event with the reason is not in this paste.", fix: "Check that the scheduler runs and that schedulerName is right, then read the PodScheduled condition, which does not expire.", commands: `kubectl get pod ${n.pod}${n.ns} -o jsonpath='{.status.conditions[?(@.type=="PodScheduled")].message}'\nkubectl get pods -n kube-system | grep scheduler`, guide: GUIDES.pending },
      );
    } else if (init) {
      findings.push({ id: "init-running", severity: "medium", title: "An init container is still running, and the rest waits for it", container: init.name, line: init.state?.line, detail: "The app's containers start only after every init container has finished. One that waits for a database or a Service can wait forever.", fix: "Read its log to see what it waits for.", commands: logsCommand(pod, init.name, false) });
    } else if (!started && placed && pod.status === "Pending") {
      findings.push({ id: "creating", severity: "low", title: pulling?.reason === "Pulling" ? "The image is still being pulled" : "The container is still being created", evidence: pulling ? quote(pulling.message) : undefined, line: pulling?.line, detail: "Nothing here has failed. A large image can take minutes on a new node.", fix: "Describe the pod again in a minute.", commands: describeCommand(pod) });
    }
  }

  if (pod.eventsShown === "none" && findings.some((f) => f.severity !== "low") && !findings.some((f) => f.id === "no-reason")) {
    notes.push("There are no events in this output. Kubernetes deletes them after an hour by default, so catch the next failure within that time for the full picture.");
  } else if (pod.eventsShown === "missing" && pod.containers.length > 0 && pod.events.length === 0 && findings.length > 0) {
    notes.push("This paste has no Events section. With it, the answer can be more exact.");
  }

  const order = findings.map((f, i) => ({ f, i })).sort((a, b) => RANK.indexOf(a.f.severity) - RANK.indexOf(b.f.severity) || a.i - b.i);
  return {
    kind: "Pod",
    name: pod.name,
    namespace: pod.namespace,
    node: pod.node,
    status: shownStatus(pod),
    containers: pod.containers.map((c) => ({ name: c.name, kind: c.kind, state: containerState(c), restarts: c.restarts })),
    findings: order.map(({ f }) => f),
    notes,
  };
}

/** For a paste with events or a message but no container section. */
function fromEvents(pod: Pod): PodFinding[] {
  const image = (text: string) => /image "([^"]+)"/.exec(text)?.[1] ?? "";
  const make = (e: PodEvent, { commands, ...advice }: Advice, guide?: string): PodFinding => ({ ...advice, severity: "high", container: e.container, evidence: quote(e.message), line: e.line, commands: commands?.join("\n"), guide });
  const last = (test: (text: string) => boolean) => newest(pod.events.filter((e) => test(e.message)));

  const failedPull = last((t) => isPull(t) && !/^Back-off/.test(t) && !/^Error: (?:ErrImagePull|ImagePullBackOff)$/.test(t)) ?? last(isPull);
  const pulled = failedPull && pod.events.some((e) => e.reason === "Pulled" && image(e.message) === image(failedPull.message) && newest([failedPull, e]) === e);
  if (failedPull && !pulled) return [make(failedPull, pullAdvice(failedPull.message, image(failedPull.message), pod), GUIDES.image)];
  const config = last(isConfig);
  if (config) return [make(config, configAdvice(config.message, pod), GUIDES.crash)];
  const start = last(isStart);
  if (start) return [make(start, startAdvice(start.message, pod), GUIDES.crash)];
  const probe = last(isProbe);
  if (probe) {
    const type = probeOf(probe.message) ?? "Liveness";
    const cause = probeCause(probe.message, undefined, type);
    return [make(probe, { id: type === "Readiness" ? "not-ready" : "probe-kill", title: type === "Readiness" ? "The readiness probe fails, so the pod gets no traffic" : `The ${type.toLowerCase()} probe fails, which restarts the container`, detail: cause.why, fix: cause.fix }, GUIDES.probes)];
  }
  const back = last((t) => /back-off .*restarting failed container|CrashLoopBackOff/i.test(t));
  if (back) return [make(back, { id: "crash-loop", title: "The container keeps crashing", detail: "This event only says that Kubernetes waits before the next try. The exit code under Last State says how the program ended, and the log says why.", fix: "Read the log of the run that failed, then paste the full output of kubectl describe pod here.", commands: [logsCommand(pod, undefined), describeCommand(pod)] }, GUIDES.crash)];
  return [];
}

/* ---------- Things that are not pods ---------- */

function createAdvice(message: string): Advice {
  if (/exceeded quota/.test(message)) {
    return { id: "quota", title: "The namespace has used up its quota", detail: "A ResourceQuota refused the new pod. The message lists what was asked for, what is used and what is allowed.", fix: "Lower the requests, remove something else in the namespace, or raise the quota.", commands: ["kubectl describe resourcequota"] };
  }
  if (/violates PodSecurity/.test(message)) {
    return { id: "pod-security", title: "The namespace's Pod Security level refuses this pod", detail: "The message lists each setting that breaks the level.", fix: "Set those fields in the pod's securityContext. Lower the level on the namespace only if the pod really needs the access." };
  }
  if (/service ?account.* not found/i.test(message)) {
    return { id: "service-account", title: "The pod's ServiceAccount does not exist", detail: "Pods cannot be created until the account they run as is there.", fix: "Create the ServiceAccount in the same namespace, or correct serviceAccountName.", commands: ["kubectl get serviceaccounts"] };
  }
  if (/must specify (?:limits|requests)/.test(message)) return { id: "quota", title: "The quota needs every container to set requests and limits", detail: "A ResourceQuota on CPU or memory refuses pods that leave them out.", fix: "Add them, or set defaults with a LimitRange." };
  if (/webhook/.test(message)) {
    return /denied the request/.test(message)
      ? { id: "webhook-denied", title: "A policy refused the pod", detail: "An admission webhook, such as Kyverno or Gatekeeper, said no. Its reason is in the message.", fix: "Change the pod to meet the policy, or ask its owner for an exception." }
      : { id: "webhook-down", title: "An admission webhook does not answer", detail: "Kubernetes asks it about every new pod and gets no reply, so nothing can be created.", fix: "Check that the webhook's own pods run and that its certificate is valid.", commands: ["kubectl get validatingwebhookconfigurations,mutatingwebhookconfigurations"] };
  }
  return { id: "create-failed", title: "Kubernetes could not create the pod", detail: "The API server refused it, so there is no pod to describe. The message has the reason.", fix: "Correct what the message names in the pod template." };
}

function diagnoseOther(o: OtherObject): PodReport {
  const n = names(o);
  const failed = newest(o.events.filter((e) => e.reason === "FailedCreate" || /^Error creating: /.test(e.message)));
  const findings: PodFinding[] = [];
  if (failed) {
    const { commands, ...advice } = createAdvice(failed.message);
    findings.push({ ...advice, severity: "high", evidence: quote(failed.message), line: failed.line, commands: commands?.map((c) => `${c}${/webhookconf/.test(c) ? "" : n.ns}`).join("\n"), guide: GUIDES.pending });
  } else {
    findings.push({
      id: "not-a-pod",
      severity: "low",
      title: `This describes a ${o.kind === "Object" ? "different object" : o.kind}, not a pod`,
      detail: o.kind === "Deployment" ? "A Deployment does not say why its pods fail. If it has no pods at all, the reason is in the events of its ReplicaSet." : "The reason a pod fails is in the pod's own output.",
      fix: "Find the failing pod, then paste its description here.",
      commands: `kubectl get pods${n.ns}\nkubectl describe pod POD${n.ns}${o.kind === "Deployment" ? `\nkubectl describe replicaset${n.ns}` : ""}`,
    });
  }
  return { kind: o.kind, name: o.name, namespace: o.namespace, node: "", status: "", containers: [], findings, notes: [] };
}

/** What each STATUS in kubectl get pods means, for a table or a bare word. */
const STATUSES: [RegExp, string, string?][] = [
  [/CrashLoopBackOff/, "The container starts, stops and is started again, with a longer wait each time. The exit code says how it ended.", GUIDES.crash],
  [/ImagePullBackOff|ErrImagePull|ErrImageNeverPull|InvalidImageName/, "The image cannot be downloaded. The Failed to pull image event says whether it is the name, the login or the network.", GUIDES.image],
  [/OOMKilled/, "The container went over its memory limit, or the node ran out of memory.", GUIDES.oom],
  [/CreateContainerConfigError/, "A Secret, a ConfigMap or a key in one of them is missing, or the image runs as root where that is not allowed.", GUIDES.crash],
  [/CreateContainerError|RunContainerError|StartError|ContainerCannotRun/, "The container could not be started, most often because of a wrong command or mount.", GUIDES.crash],
  [/Evicted/, "The node ran low on memory or disk and removed the pod."],
  [/^Pending|SchedulingGated/, "No node has taken the pod yet. The FailedScheduling event says why.", GUIDES.pending],
  [/ContainerCreating|PodInitializing/, "Kubernetes is still setting up volumes, the network or the image. After a few minutes, something is stuck."],
  [/^Init:\d+\/\d+/, "An init container has not finished, and the app waits for it."],
  [/Terminating/, "The pod is being deleted. If it stays, a finalizer or an unreachable node holds it."],
  [/ContainerStatusUnknown|Unknown|NodeLost/, "The cluster lost contact with the node."],
  [/Error/, "A container ended with an error. Its log and exit code say why.", GUIDES.crash],
];

function diagnoseRow(row: PodRow): PodReport | undefined {
  const [have, want] = row.ready.split("/").map(Number);
  const base = { kind: "Pod", name: row.name, namespace: row.namespace, node: "", status: row.status, containers: [], notes: [] };
  const known = STATUSES.find(([re]) => re.test(row.status));
  const command = describeCommand(row);
  if (row.status === "Completed" || row.status === "Succeeded") return undefined;
  if (row.status === "Running" && have === want) {
    if (row.restarts < 5) return undefined;
    return { ...base, findings: [{ id: "row-restarts", severity: "medium", title: `Running now, after ${row.restarts} restarts`, line: row.line, detail: "It works at the moment, but something keeps ending it. Last State in the description shows how the previous run ended.", fix: "Describe the pod and paste the output here.", commands: command, guide: GUIDES.crash }] };
  }
  const creating = /ContainerCreating|PodInitializing/.test(row.status);
  return {
    ...base,
    findings: [{
      id: "row",
      severity: creating ? "medium" : "high",
      title: row.status === "Running" ? `Running, but only ${have} of ${want} containers are ready` : row.status,
      line: row.line,
      detail: row.status === "Running" ? "The pod gets no traffic from its Services until all of them are ready. A failing readiness probe is the usual reason." : (known?.[1] ?? "The description of the pod has the details."),
      fix: "Describe the pod and paste the output here for the exact cause.",
      commands: command,
      guide: row.status === "Running" ? GUIDES.probes : known?.[2],
    }],
  };
}

/* ---------- Entry ---------- */

const NOT_FOUND = "I could not find a pod in this. Run kubectl describe pod NAME and paste everything it prints, from Name to Events.";

function fromMessage(text: string): PodReport | undefined {
  const pod: Pod = { name: "", namespace: "", node: "", status: "", reason: "", message: "", conditions: {}, containers: [], volumes: [], nodeSelectors: [], controlledBy: "", podLimits: {}, events: [{ type: "Warning", reason: "", age: "", count: 1, from: "", message: text }], eventsShown: "listed" };
  const report = (findings: PodFinding[]): PodReport => ({ kind: "Message", name: "", namespace: "", node: "", status: "", containers: [], findings, notes: [] });
  const make = ({ commands, ...advice }: Advice): PodFinding => ({ ...advice, severity: "high", evidence: quote(text), commands: commands?.join("\n") });

  if (isScheduling(text)) return report(scheduling(pod));
  if (isSandbox(text)) return report([make(sandboxAdvice(text))]);
  if (isMount(text)) return report([make(mountAdvice(text, pod))]);
  if (/unbound immediate PersistentVolumeClaims?|persistentvolumeclaim "[^"]+" not found/i.test(text)) return report(scheduling({ ...pod, events: [{ ...pod.events[0], message: `0/1 nodes are available: ${text}` }] }).map((f) => ({ ...f, title: "The pod waits for its volume claim", detail: "The scheduler does not place the pod until every claim it mounts is there and bound to a volume.", nodes: undefined, evidence: quote(text) })));
  if (/low on resource: |exceeded its local ephemeral storage limit|ephemeral local storage usage exceeds/i.test(text)) return report(podLevel({ ...pod, reason: "Evicted", message: text }));
  if (/^Error creating: |exceeded quota|violates PodSecurity|service ?account "[^"]+" not found/i.test(text)) return report([make(createAdvice(text))]);
  // A status on its own, as kubectl get pods shows it, says less than an error message.
  const found = /^[\w:/]+$/.test(text) ? [] : fromEvents(pod);
  if (found.length > 0) return report(found);
  const code = text.length < 120 ? /\bexit(?:ed)?(?: with)?(?: (?:code|status))?[ :=(]*(\d{1,3})\b/i.exec(text)?.[1] : undefined;
  if (code !== undefined && +code < 256) {
    if (/OOMKilled/.test(text)) return report([{ id: "status", severity: "medium", title: "Out of memory (OOMKilled)", detail: "The container went over its memory limit, or the node ran out of memory.", fix: "Paste the output of kubectl describe pod, which shows the limit and how long it ran.", commands: "kubectl describe pod POD", guide: GUIDES.oom }]);
    const { commands, ...advice } = exitAdvice(+code, { kind: "Terminated", reason: "", message: "" }, { name: "", kind: "main", image: "", ports: [], restarts: 1, limits: {}, requests: {}, probes: {} });
    if (+code === 137) Object.assign(advice, { title: "Something killed the container (SIGKILL), most often for using too much memory", detail: "Exit code 137 only says that it was killed. If Last State shows OOMKilled, it reached its memory limit. If not, look for a failed liveness probe, or a shutdown that took longer than the grace period.", fix: "Read the Reason next to the exit code in kubectl describe pod. Pasting that whole output here gives the exact cause." });
    return report([{ ...advice, severity: "high", evidence: quote(text), commands: [logsCommand(pod, undefined), describeCommand(pod), ...(commands ?? [])].join("\n"), guide: +code === 137 ? GUIDES.oom : GUIDES.crash }]);
  }
  const known = text.length < 80 ? STATUSES.find(([re]) => re.test(text)) : undefined;
  if (known) return report([{ id: "status", severity: "medium", title: text.length < 40 ? text : "A pod status", detail: known[1], fix: "Paste the output of kubectl describe pod for the exact cause.", commands: "kubectl describe pod POD", guide: known[2] }]);
  return undefined;
}

export function troubleshoot(text: string): TroubleshootResult {
  const input = readPodInput(text);
  switch (input.kind) {
    case "error":
      return { error: input.error };
    case "pods": {
      const reports = [...input.pods.map(diagnose), ...input.others.map(diagnoseOther)];
      return reports.length > 0 ? { reports, input } : { error: NOT_FOUND };
    }
    case "events": {
      const reports = input.objects.flatMap((o) => {
        if (o.kind !== "Pod") {
          const other = diagnoseOther(o);
          return other.findings[0].id === "not-a-pod" ? [] : [other];
        }
        return [diagnose({ name: o.name, namespace: o.namespace, node: "", status: "", reason: "", message: "", conditions: {}, containers: [], volumes: [], nodeSelectors: [], controlledBy: "", podLimits: {}, events: o.events, eventsShown: "listed" })];
      });
      return { reports: worstFirst(reports.filter((r) => r.findings.length > 0)), input };
    }
    case "table":
      return { reports: worstFirst(input.rows.flatMap((r) => diagnoseRow(r) ?? [])), input };
    case "message": {
      const report = fromMessage(input.text);
      return report ? { reports: [report], input } : { error: NOT_FOUND };
    }
  }
}

const worstFirst = (reports: PodReport[]) => reports.map((r, i) => ({ r, i })).sort((a, b) => RANK.indexOf(a.r.findings[0].severity) - RANK.indexOf(b.r.findings[0].severity) || a.i - b.i).map(({ r }) => r);

/* ---------- Sharing ---------- */

const KEEP = /^(?:Scheduled|Started|Pulling|Pulled|Killing|BackOff|NotTriggerScaleUp|TriggeredScaleUp|Nominated|NodeNotReady|TaintManagerEviction)$/;

/**
 * The paste again, rebuilt from only the parts the checks read. Environment variables, commands, labels,
 * annotations and IP addresses are never read, so they cannot end up in a link.
 */
export function shareText(input: PodInput): string {
  const event = (e: PodEvent) => `  ${e.type}  ${e.reason}  ${e.age || "<unknown>"}  ${e.from || "kubelet"}  ${e.container ? `spec.containers{${e.container}}: ` : ""}${mask(quote(e.message, 600))}`;
  if (input.kind === "message") return mask(input.text);
  if (input.kind === "table") return ["NAMESPACE  NAME  READY  STATUS  RESTARTS", ...input.rows.map((r) => `${r.namespace || "default"}  ${r.name}  ${r.ready}  ${r.status}  ${r.restarts}`)].join("\n");
  if (input.kind === "events") return input.objects.flatMap((o) => o.events.map((e) => `${o.namespace ? `${o.namespace}  ` : ""}${e.age || "<unknown>"}  ${e.type}  ${e.reason}  ${o.kind.toLowerCase()}/${o.name}  ${mask(quote(e.message, 600))}`)).join("\n");
  if (input.kind === "error") return "";

  const state = (label: string, s: ContainerState | undefined): string[] => {
    if (!s) return [];
    const lines = [`    ${label}:  ${s.kind}`];
    if (s.reason) lines.push(`      Reason:  ${s.reason}`);
    if (s.kind !== "Terminated") return lines;
    if (s.message) lines.push(`      Message:  ${mask(quote(s.message, 600))}`);
    lines.push(`      Exit Code:  ${s.exitCode ?? 1}`);
    if (s.ranFor !== undefined) {
      const start = Date.UTC(2026, 0, 1);
      lines.push(`      Started:  ${new Date(start).toUTCString()}`, `      Finished:  ${new Date(start + s.ranFor * 1000).toUTCString()}`);
    }
    return lines;
  };
  const quantities = (label: string, q: Record<string, string>, pad: string) => (Object.keys(q).length > 0 ? [`${pad}${label}:`, ...Object.entries(q).map(([k, v]) => `${pad}  ${k}:  ${v}`)] : []);
  const podText = (pod: Pod): string => {
    const events = pod.events.filter((e) => e.type === "Warning" || KEEP.test(e.reason));
    // A manifest keeps the reason in the state; describe shows it as an event.
    for (const c of pod.containers) {
      const message = c.state?.kind === "Waiting" && c.state.reason !== "CrashLoopBackOff" ? c.state.message : "";
      if (message) events.push({ type: "Warning", reason: "Failed", age: "", count: 1, from: "", message: IMAGE_REASONS.test(c.state!.reason) && !isPull(message) ? `Failed to pull image "${c.image}": ${message}` : message, container: c.name });
    }
    const group = (title: string, kind: PodContainer["kind"]) => {
      const found = pod.containers.filter((c) => c.kind === kind);
      if (found.length === 0) return [];
      return [`${title}:`, ...found.flatMap((c) => [
        `  ${c.name}:`,
        `    Image:  ${c.image}`,
        ...(c.ports.length > 0 ? [`    Ports:  ${c.ports.map((p) => `${p}/TCP`).join(", ")}`] : []),
        ...state("State", c.state),
        ...state("Last State", c.last),
        ...(c.ready === undefined ? [] : [`    Ready:  ${c.ready ? "True" : "False"}`]),
        `    Restart Count:  ${c.restarts}`,
        ...quantities("Limits", c.limits, "    "),
        ...quantities("Requests", c.requests, "    "),
        ...Object.entries(c.probes).map(([type, p]) => `    ${type}:  ${/^exec/.test(p.target) ? "exec" : p.target} delay=${p.delay}s timeout=${p.timeout}s period=${p.period}s successThreshold=1 failureThreshold=${p.failures}`),
      ])];
    };
    return [
      `Name:  ${pod.name || "pod"}`,
      `Namespace:  ${pod.namespace || "default"}`,
      `Node:  ${pod.node || "<none>"}`,
      `Status:  ${pod.status === "Terminating" ? `Terminating (lasts ${pod.terminatingFor ?? 0}s)` : pod.status || "Pending"}`,
      ...(pod.grace !== undefined ? [`Termination Grace Period:  ${pod.grace}s`] : []),
      ...(pod.reason ? [`Reason:  ${pod.reason}`] : []),
      ...(pod.message ? [`Message:  ${mask(quote(pod.message, 600))}`] : []),
      ...quantities("Limits", pod.podLimits, "  ").flatMap((l, i) => (i === 0 ? ["Resources:", l] : [l])),
      ...group("Init Containers", "init"),
      ...group("Containers", "main"),
      ...group("Ephemeral Containers", "ephemeral"),
      ...(Object.keys(pod.conditions).length > 0 ? ["Conditions:", ...Object.entries(pod.conditions).map(([k, v]) => `  ${k}  ${v}`)] : []),
      ...(events.length > 0 ? ["Events:", ...events.map(event)] : pod.eventsShown === "none" ? ["Events:  <none>"] : []),
    ].join("\n");
  };
  const other = (o: OtherObject) => [`Name:  ${o.name}`, `Namespace:  ${o.namespace || "default"}`, "Selector:  <none>", ...(o.kind === "Deployment" ? ["StrategyType:  RollingUpdate"] : o.kind === "ReplicaSet" ? ["Pods Status:"] : []), ...(o.events.length > 0 ? ["Events:", ...o.events.filter((e) => e.type === "Warning").map(event)] : [])].join("\n");
  return [...input.pods.map(podText), ...input.others.map(other)].join("\n\n");
}

export const SEVERITY_LABEL: Record<Severity, string> = { high: "Fix", medium: "Check", low: "Note" };

const where = (r: PodReport) => [r.namespace, r.name].filter(Boolean).join("/") || "pod";

/** One line per finding, for the contact form. No messages from the cluster in it. */
export function toSummary(reports: PodReport[]): string {
  const lines = reports.flatMap((r) => r.findings.map((f) => `- ${SEVERITY_LABEL[f.severity]}: ${mask(f.title)}${f.container ? ` [${f.container}]` : ""}`));
  return [`Kubernetes pod check: ${lines.length === 0 ? "nothing wrong found" : plural(lines.length, "finding")}.`, ...lines].join("\n");
}

/** The report as Markdown for a ticket or a chat. */
export function toMarkdown(reports: PodReport[]): string {
  return reports
    .map((r) => {
      const head = `### ${where(r)}${r.status ? ` (${r.status})` : ""}`;
      if (r.findings.length === 0) return `${head}\n\nNothing wrong found in this output.`;
      return [
        head,
        ...r.findings.map((f) =>
          [
            `**${mask(f.title)}**${f.container ? ` (container \`${f.container}\`)` : ""}`,
            f.evidence && `\`\`\`\n${mask(f.evidence)}\n\`\`\``,
            f.detail,
            f.nodes && f.nodes.map((n) => `- ${n.nodes === undefined ? "" : `${plural(n.nodes, "node")}: `}${n.reason}. ${n.meaning}`).join("\n"),
            `What to do: ${f.fix}`,
            f.yaml && `\`\`\`yaml\n${f.yaml}\n\`\`\``,
            f.commands && `\`\`\`bash\n${f.commands}\n\`\`\``,
          ]
            .filter(Boolean)
            .join("\n\n"),
        ),
      ].join("\n\n");
    })
    .join("\n\n");
}
