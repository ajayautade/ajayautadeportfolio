/** Kubernetes resource maths for one container replicated N times. CPU in millicores, memory in MiB. */
export interface ResourceInput {
  replicas: number;
  cpuRequest: number | null;
  cpuLimit: number | null;
  memRequest: number | null;
  memLimit: number | null;
  nodeCpu: number; // vCPU
  nodeMemGiB: number;
  /** Share of the node kept back for the kubelet, system daemons and eviction threshold. */
  reservedPercent: number;
  /** The kubelet's max pods setting: 110 unless the cluster changes it. */
  maxPods: number;
}

/** What caps pods per node: CPU requests, memory requests or the kubelet's max pods. */
export type PodLimit = "cpu" | "memory" | "maxPods";

export type QosClass = "Guaranteed" | "Burstable" | "BestEffort";

export interface ResourceResult {
  qos: QosClass;
  qosReason: string;
  totalCpuRequest: number;
  totalMemRequest: number;
  totalCpuLimit: number | null;
  totalMemLimit: number | null;
  allocCpu: number;
  allocMem: number;
  podsPerNode: number;
  /** Every limit that gives the pods-per-node figure (more than one on a tie). */
  limitedBy: PodLimit[];
  nodes: number | null;
  warnings: string[];
  yaml: string;
}

/**
 * QoS rules for a single-container pod, from the Kubernetes documentation:
 * Guaranteed needs CPU and memory requests equal to limits; BestEffort has
 * no requests or limits at all; everything else is Burstable. A limit set
 * without a request makes the request default to the limit.
 */
export function calculate(input: ResourceInput): ResourceResult {
  const cpuRequest = input.cpuRequest ?? input.cpuLimit;
  const memRequest = input.memRequest ?? input.memLimit;
  const { cpuLimit, memLimit } = input;
  const warnings: string[] = [];

  let qos: QosClass;
  let qosReason: string;
  if (cpuRequest === null && memRequest === null && cpuLimit === null && memLimit === null) {
    qos = "BestEffort";
    qosReason = "No requests or limits are set. These pods are the first to be evicted when a node runs short of memory.";
  } else if (cpuLimit !== null && memLimit !== null && cpuRequest === cpuLimit && memRequest === memLimit) {
    qos = "Guaranteed";
    qosReason = "CPU and memory requests equal their limits. These pods are the last to be evicted under memory pressure.";
  } else {
    qos = "Burstable";
    qosReason = "At least one request is set, but requests and limits are not all equal. Evicted after BestEffort pods, before Guaranteed ones.";
  }

  if (cpuLimit !== null && cpuRequest !== null && cpuLimit < cpuRequest) warnings.push("The CPU limit is lower than the CPU request. Kubernetes rejects this.");
  if (memLimit !== null && memRequest !== null && memLimit < memRequest) warnings.push("The memory limit is lower than the memory request. Kubernetes rejects this.");
  if (memLimit === null && qos !== "BestEffort") warnings.push("No memory limit: a leak in this container can take memory from everything else on the node.");
  if (memRequest === null && qos !== "BestEffort") warnings.push("No memory request: the scheduler assumes this container needs no memory when placing it.");
  if (cpuRequest === null && qos !== "BestEffort") warnings.push("No CPU request: the container gets the smallest CPU share when the node is busy.");

  // Multiply before dividing: 1000 * (1 - 7/100) is 929.999… in floating point, which floor() turns into 929.
  const keepPercent = 100 - input.reservedPercent;
  const allocCpu = Math.floor((input.nodeCpu * 1000 * keepPercent) / 100);
  const allocMem = Math.floor((input.nodeMemGiB * 1024 * keepPercent) / 100);

  const fits: [PodLimit, number][] = [];
  if (cpuRequest) fits.push(["cpu", Math.floor(allocCpu / cpuRequest)]);
  if (memRequest) fits.push(["memory", Math.floor(allocMem / memRequest)]);
  fits.push(["maxPods", Math.max(0, Math.floor(input.maxPods))]);
  const podsPerNode = Math.min(...fits.map(([, n]) => n));
  const limitedBy = fits.filter(([, n]) => n === podsPerNode).map(([limit]) => limit);
  if (podsPerNode === 0 && !limitedBy.includes("maxPods")) warnings.push("One pod's requests are larger than a node's allocatable resources, so it can never be scheduled.");
  const nodes = podsPerNode ? Math.ceil(input.replicas / podsPerNode) : null;

  const lines = ["resources:"];
  if (cpuRequest !== null || memRequest !== null) {
    lines.push("  requests:");
    if (cpuRequest !== null) lines.push(`    cpu: "${cpuRequest}m"`);
    if (memRequest !== null) lines.push(`    memory: "${memQuantity(memRequest)}"`);
  }
  if (cpuLimit !== null || memLimit !== null) {
    lines.push("  limits:");
    if (cpuLimit !== null) lines.push(`    cpu: "${cpuLimit}m"`);
    if (memLimit !== null) lines.push(`    memory: "${memQuantity(memLimit)}"`);
  }
  if (lines.length === 1) lines[0] = "resources: {}";

  return {
    qos,
    qosReason,
    totalCpuRequest: (cpuRequest ?? 0) * input.replicas,
    totalMemRequest: (memRequest ?? 0) * input.replicas,
    totalCpuLimit: cpuLimit === null ? null : cpuLimit * input.replicas,
    totalMemLimit: memLimit === null ? null : memLimit * input.replicas,
    allocCpu,
    allocMem,
    podsPerNode,
    limitedBy,
    nodes,
    warnings,
    yaml: lines.join("\n"),
  };
}

const MIB = 1024 * 1024;

/** Whole MiB as "256Mi"; anything else (from 500M, say) as plain bytes, so the quantity stays exact. */
const memQuantity = (mib: number) => (Number.isInteger(mib) ? `${mib}Mi` : String(Math.round(mib * MIB)));

const NUMBER = String.raw`(\d+(?:\.\d*)?|\.\d+)`;

/**
 * Reads a CPU quantity the way Kubernetes does: a plain number is cores (0.5, 2), a number ending in m is
 * millicores (500m). Returns millicores, rounded up to a whole millicore as Kubernetes does; null when blank,
 * undefined when it is not a CPU quantity.
 */
export function parseCpu(text: string): number | null | undefined {
  const value = text.trim();
  if (value === "") return null;
  const match = value.match(new RegExp(`^${NUMBER}(m?)$`));
  if (!match) return undefined;
  const millicores = match[2] === "m" ? Number(match[1]) : Number(match[1]) * 1000;
  return Math.ceil(millicores - 1e-9);
}

const MEMORY_UNITS: Record<string, number> = {
  "": 1,
  k: 1e3,
  M: 1e6,
  G: 1e9,
  T: 1e12,
  Ki: 1024,
  Mi: MIB,
  Gi: 1024 ** 3,
  Ti: 1024 ** 4,
};

/**
 * Reads a memory quantity with Kubernetes suffixes: Ki, Mi, Gi, Ti (powers of 1024), k, M, G, T (powers of 1000),
 * or plain bytes. Returns MiB; null when blank, undefined when it is not a memory quantity.
 */
export function parseMemory(text: string): number | null | undefined {
  const value = text.trim();
  if (value === "") return null;
  const match = value.match(new RegExp(`^${NUMBER}(Ki|Mi|Gi|Ti|k|M|G|T)?$`));
  if (!match) return undefined;
  return (Number(match[1]) * MEMORY_UNITS[match[2] ?? ""]) / MIB;
}

export const formatCpu =(millicores: number) =>
  millicores >= 1000 ? `${(millicores / 1000).toFixed(millicores % 1000 === 0 ? 0 : 2)} vCPU` : `${millicores}m`;

export const formatMem = (mib: number) =>
  mib >= 1024 ? `${(mib / 1024).toFixed(mib % 1024 === 0 ? 0 : 2)} GiB` : `${Number.isInteger(mib) ? mib : mib.toFixed(2)} MiB`;
