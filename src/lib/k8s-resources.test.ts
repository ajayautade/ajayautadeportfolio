import { describe, expect, it } from "vitest";
import { calculate, formatCpu, formatMem, parseCpu, parseMemory, type ResourceInput } from "./k8s-resources";

/** The calculator's default form values: 3 replicas, 250m/500m CPU, 256/512 MiB, 2 vCPU / 4 GiB nodes, 10% reserved, 110 max pods. */
const base: ResourceInput = {
  replicas: 3,
  cpuRequest: 250,
  cpuLimit: 500,
  memRequest: 256,
  memLimit: 512,
  nodeCpu: 2,
  nodeMemGiB: 4,
  reservedPercent: 10,
  maxPods: 110,
};

const calc = (overrides: Partial<ResourceInput> = {}) => calculate({ ...base, ...overrides });

describe("QoS class", () => {
  it("is Burstable when requests are below limits", () => {
    expect(calc().qos).toBe("Burstable");
  });

  it("is Guaranteed when CPU and memory requests equal their limits", () => {
    expect(calc({ cpuRequest: 500, memRequest: 512 }).qos).toBe("Guaranteed");
  });

  it("is Guaranteed when only limits are set, because requests default to the limits", () => {
    const r = calc({ cpuRequest: null, memRequest: null });
    expect(r.qos).toBe("Guaranteed");
    expect(r.totalCpuRequest).toBe(1500);
    expect(r.totalMemRequest).toBe(1536);
  });

  it("is Burstable when CPU matches but the memory limit is missing", () => {
    expect(calc({ cpuRequest: 500, memRequest: 512, memLimit: null }).qos).toBe("Burstable");
  });

  it("is Burstable with only a CPU request", () => {
    expect(calc({ cpuLimit: null, memRequest: null, memLimit: null }).qos).toBe("Burstable");
  });

  it("is BestEffort with no requests or limits, with no warnings and empty resources", () => {
    const r = calc({ cpuRequest: null, cpuLimit: null, memRequest: null, memLimit: null });
    expect(r.qos).toBe("BestEffort");
    expect(r.warnings).toEqual([]);
    expect(r.podsPerNode).toBe(110); // only the max pods limit applies
    expect(r.nodes).toBe(1);
    expect(r.totalCpuRequest).toBe(0);
    expect(r.totalCpuLimit).toBeNull();
    expect(r.yaml).toBe("resources: {}");
  });
});

describe("totals across replicas", () => {
  it("multiplies requests and limits by the replica count", () => {
    const r = calc({ replicas: 4 });
    expect(r.totalCpuRequest).toBe(1000);
    expect(r.totalCpuLimit).toBe(2000);
    expect(r.totalMemRequest).toBe(1024);
    expect(r.totalMemLimit).toBe(2048);
  });

  it("keeps a missing limit as null rather than zero", () => {
    const r = calc({ cpuLimit: null, memLimit: null });
    expect(r.totalCpuLimit).toBeNull();
    expect(r.totalMemLimit).toBeNull();
  });
});

describe("node packing", () => {
  it("computes allocatable resources after the reserved share", () => {
    const r = calc();
    expect(r.allocCpu).toBe(1800); // 2 vCPU × 1000m × 90%
    expect(r.allocMem).toBe(3686); // floor(4 GiB × 1024 × 90%) = floor(3686.4)
  });

  it("limits pods per node by the tighter of CPU and memory", () => {
    // CPU: 1800 / 250 = 7; memory: 3686 / 256 = 14 → 7.
    const r = calc();
    expect(r.podsPerNode).toBe(7);
    expect(r.nodes).toBe(1);
    // Memory-bound: 3686 / 1024 = 3; CPU: 7.
    expect(calc({ memRequest: 1024, memLimit: 1024 }).podsPerNode).toBe(3);
  });

  it("rounds node count up", () => {
    expect(calc({ replicas: 15 }).nodes).toBe(3); // 15 / 7 = 2.14 → 3
    expect(calc({ replicas: 14 }).nodes).toBe(2);
  });

  it("uses the whole node when nothing is reserved", () => {
    const r = calc({ reservedPercent: 0 });
    expect(r.allocCpu).toBe(2000);
    expect(r.allocMem).toBe(4096);
    expect(r.podsPerNode).toBe(8);
  });

  it("warns when one pod cannot fit on a node", () => {
    const r = calc({ cpuRequest: 2000, cpuLimit: 2000 });
    expect(r.podsPerNode).toBe(0);
    expect(r.nodes).toBeNull();
    expect(r.warnings).toContain("One pod's requests are larger than a node's allocatable resources, so it can never be scheduled.");
  });

  // Regression test, fixed 2026-11-30. Was: allocatable CPU is Math.floor(nodeCpu * 1000 * (1 - pct / 100)). For 1 vCPU and 7% reserved
  // that is 1000 * 0.9299999999999999 = 929.9999999999999, floored to 929m instead of 930m.
  it("does not lose a millicore to floating-point error (1 vCPU, 7% reserved → 930m)", () => {
    expect(calc({ nodeCpu: 1, reservedPercent: 7 }).allocCpu).toBe(930);
  });
});

describe("warnings", () => {
  it("has no warnings for the default sensible values", () => {
    expect(calc().warnings).toEqual([]);
  });

  it("warns when a limit is below its request", () => {
    const r = calc({ cpuRequest: 600, memRequest: 1024 });
    expect(r.warnings).toContain("The CPU limit is lower than the CPU request. Kubernetes rejects this.");
    expect(r.warnings).toContain("The memory limit is lower than the memory request. Kubernetes rejects this.");
  });

  it("warns about missing memory settings and CPU request", () => {
    const r = calc({ cpuRequest: null, cpuLimit: null, memRequest: null, memLimit: 512 });
    // memRequest defaults to memLimit, so only the CPU request is missing.
    expect(r.warnings).toEqual(["No CPU request: the container gets the smallest CPU share when the node is busy."]);

    const onlyCpu = calc({ cpuLimit: null, memRequest: null, memLimit: null });
    expect(onlyCpu.warnings).toEqual([
      "No memory limit: a leak in this container can take memory from everything else on the node.",
      "No memory request: the scheduler assumes this container needs no memory when placing it.",
    ]);
  });
});

describe("generated YAML", () => {
  it("writes requests and limits with Kubernetes units", () => {
    expect(calc().yaml).toBe(
      ["resources:", "  requests:", '    cpu: "250m"', '    memory: "256Mi"', "  limits:", '    cpu: "500m"', '    memory: "512Mi"'].join("\n"),
    );
  });

  it("writes the defaulted request when only a limit is given", () => {
    const yaml = calc({ cpuRequest: null, cpuLimit: 300, memRequest: null, memLimit: null }).yaml;
    expect(yaml).toBe(["resources:", "  requests:", '    cpu: "300m"', "  limits:", '    cpu: "300m"'].join("\n"));
  });

  it("omits the limits block when no limits are set", () => {
    const yaml = calc({ cpuLimit: null, memLimit: null }).yaml;
    expect(yaml).not.toContain("limits:");
    expect(yaml).toContain('memory: "256Mi"');
  });
});

describe("formatCpu / formatMem", () => {
  it("formats millicores", () => {
    expect(formatCpu(250)).toBe("250m");
    expect(formatCpu(1000)).toBe("1 vCPU");
    expect(formatCpu(1500)).toBe("1.50 vCPU");
    expect(formatCpu(8000)).toBe("8 vCPU");
  });

  it("formats MiB", () => {
    expect(formatMem(512)).toBe("512 MiB");
    expect(formatMem(1024)).toBe("1 GiB");
    expect(formatMem(1536)).toBe("1.50 GiB");
    expect(formatMem(3686)).toBe("3.60 GiB");
    expect(formatMem(476.837158203125)).toBe("476.84 MiB"); // 500M
  });
});

// Regression tests, fixed 2026-12-09. Was: the form read every field with Math.round(Number(value)) in millicores and MiB, so
// 0.5 CPU became 1 millicore, and Kubernetes quantities such as 500m or 1Gi were rejected as not a number.
describe("parseCpu", () => {
  it("reads cores and millicores the way Kubernetes does", () => {
    expect(parseCpu("0.5")).toBe(500);
    expect(parseCpu("2")).toBe(2000);
    expect(parseCpu(".25")).toBe(250);
    expect(parseCpu("500m")).toBe(500);
    expect(parseCpu(" 1500m ")).toBe(1500);
    expect(parseCpu("0.0001")).toBe(1); // Kubernetes rounds up to 1m
  });

  it("returns null for blank and undefined for anything else", () => {
    expect(parseCpu("  ")).toBeNull();
    expect(parseCpu("abc")).toBeUndefined();
    expect(parseCpu("500 m")).toBeUndefined();
    expect(parseCpu("1Gi")).toBeUndefined();
    expect(parseCpu("-1")).toBeUndefined();
  });
});

describe("parseMemory", () => {
  it("reads binary and decimal suffixes and plain bytes, in MiB", () => {
    expect(parseMemory("256Mi")).toBe(256);
    expect(parseMemory("1Gi")).toBe(1024);
    expect(parseMemory("1.5Gi")).toBe(1536);
    expect(parseMemory("1024Ki")).toBe(1);
    expect(parseMemory("268435456")).toBe(256);
    expect(parseMemory("1G")).toBeCloseTo(953.674, 3);
    expect(parseMemory("500M")).toBeCloseTo(476.837, 3);
    expect(parseMemory("128k")).toBeCloseTo(0.122, 3);
  });

  it("returns null for blank and undefined for anything else", () => {
    expect(parseMemory("")).toBeNull();
    expect(parseMemory("1GB")).toBeUndefined();
    expect(parseMemory("1 Gi")).toBeUndefined();
    expect(parseMemory("x")).toBeUndefined();
  });

  it("writes fractional MiB as bytes in the YAML, so the quantity stays exact", () => {
    const yaml = calc({ memRequest: parseMemory("500M") ?? null, memLimit: parseMemory("1Gi") ?? null }).yaml;
    expect(yaml).toContain('memory: "500000000"');
    expect(yaml).toContain('memory: "1024Mi"');
  });
});

// Regression tests, fixed 2026-12-09. Was: pods per node came from CPU and memory requests only, so small pods on a big node
// showed hundreds per node although the kubelet refuses more than its max pods (110 by default).
describe("max pods per node", () => {
  const tiny = { cpuRequest: 10, cpuLimit: 10, memRequest: 16, memLimit: 16, nodeCpu: 16, nodeMemGiB: 64 };

  it("caps pods per node at the kubelet limit and says which limit binds", () => {
    const r = calc({ ...tiny, replicas: 300 });
    expect(r.podsPerNode).toBe(110);
    expect(r.limitedBy).toEqual(["maxPods"]);
    expect(r.nodes).toBe(3);
    expect(calc({ ...tiny, maxPods: 250 }).podsPerNode).toBe(250);
  });

  it("names CPU or memory when they bind first", () => {
    expect(calc().limitedBy).toEqual(["cpu"]);
    expect(calc({ memRequest: 1024, memLimit: 1024 }).limitedBy).toEqual(["memory"]);
    expect(calc({ maxPods: 7 }).limitedBy).toEqual(["cpu", "maxPods"]);
  });

  it("uses max pods alone when no requests are set", () => {
    const r = calc({ cpuRequest: null, cpuLimit: null, memRequest: null, memLimit: null, replicas: 120 });
    expect(r.podsPerNode).toBe(110);
    expect(r.limitedBy).toEqual(["maxPods"]);
    expect(r.nodes).toBe(2);
  });
});
