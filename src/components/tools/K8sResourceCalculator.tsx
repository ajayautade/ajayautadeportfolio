"use client";

import { useMemo, useRef, useState } from "react";
import CopyButton from "@/components/site/CopyButton";
import { calculate, formatCpu, formatMem, type PodLimit, parseCpu, parseMemory } from "@/lib/k8s-resources";
import { trackEvent } from "@/lib/track";
import { FieldLabel, inputClass, Row } from "./fields";
import ResultActions, { useSharedHash } from "./ResultActions";
import ResultBar from "./ResultBar";

type Values = Record<string, string>;

const DEFAULTS: Values = {
  replicas: "3",
  cpuRequest: "250m",
  cpuLimit: "500m",
  memRequest: "256Mi",
  memLimit: "512Mi",
  nodeCpu: "2",
  nodeMemGiB: "4",
  reservedPercent: "10",
  maxPods: "110",
};

type Kind = "number" | "cpu" | "memory";

const FIELDS: { id: string; label: string; hint: string; group: "pod" | "node"; kind: Kind }[] = [
  { id: "replicas", label: "Replicas", hint: "pods", group: "pod", kind: "number" },
  { id: "cpuRequest", label: "CPU request", hint: "cores (0.5) or millicores (500m), blank for none", group: "pod", kind: "cpu" },
  { id: "cpuLimit", label: "CPU limit", hint: "cores (0.5) or millicores (500m), blank for none", group: "pod", kind: "cpu" },
  { id: "memRequest", label: "Memory request", hint: "256Mi, 1Gi, 500M or bytes, blank for none", group: "pod", kind: "memory" },
  { id: "memLimit", label: "Memory limit", hint: "256Mi, 1Gi, 500M or bytes, blank for none", group: "pod", kind: "memory" },
  { id: "nodeCpu", label: "Node CPU", hint: "vCPU", group: "node", kind: "number" },
  { id: "nodeMemGiB", label: "Node memory", hint: "GiB", group: "node", kind: "number" },
  { id: "reservedPercent", label: "Reserved for the system", hint: "% of the node", group: "node", kind: "number" },
  { id: "maxPods", label: "Max pods per node", hint: "kubelet --max-pods, 110 by default", group: "node", kind: "number" },
];

/** Hash keys for a shared result. CPU and memory keys changed when the fields started taking Kubernetes quantities. */
const HASH_KEYS: Record<string, string> = {
  replicas: "replicas",
  cpuRequest: "cpurequest",
  cpuLimit: "cpulimit",
  memRequest: "memrequest",
  memLimit: "memlimit",
  nodeCpu: "nodecpu",
  nodeMemGiB: "nodemem",
  reservedPercent: "reserved",
  maxPods: "maxpods",
};
/** Older links held plain millicores and MiB under these keys: give them their unit back. */
const LEGACY_KEYS: Record<string, { key: string; unit: string }> = {
  cpuRequest: { key: "cpureq", unit: "m" },
  cpuLimit: { key: "cpulim", unit: "m" },
  memRequest: { key: "memreq", unit: "Mi" },
  memLimit: { key: "memlim", unit: "Mi" },
};
const SHARE_KEYS = [...Object.values(HASH_KEYS), ...Object.values(LEGACY_KEYS).map((legacy) => legacy.key)];

const isValid = (kind: Kind, value: string) =>
  value.trim() === "" ||
  (kind === "cpu" ? parseCpu(value) !== undefined : kind === "memory" ? parseMemory(value) !== undefined : Number.isFinite(Number(value)));

const LIMIT_NAMES: Record<PodLimit, string> = { cpu: "CPU requests", memory: "memory requests", maxPods: "the max pods limit" };
const limitedByText = (limits: PodLimit[]) => {
  const names = limits.map((limit) => LIMIT_NAMES[limit]);
  return names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}` : names[0];
};

export default function K8sResourceCalculator() {
  const [values, setValues] = useState<Values>(DEFAULTS);
  const used = useRef(false);

  const invalid = FIELDS.filter((field) => !isValid(field.kind, values[field.id]));
  const result = useMemo(() => {
    if (invalid.length > 0) return null;
    return calculate({
      replicas: Math.max(1, Math.round(Number(values.replicas) || 1)),
      cpuRequest: parseCpu(values.cpuRequest) ?? null,
      cpuLimit: parseCpu(values.cpuLimit) ?? null,
      memRequest: parseMemory(values.memRequest) ?? null,
      memLimit: parseMemory(values.memLimit) ?? null,
      nodeCpu: Math.max(0.1, Number(values.nodeCpu) || 0.1),
      nodeMemGiB: Math.max(0.1, Number(values.nodeMemGiB) || 0.1),
      reservedPercent: Math.min(90, Math.max(0, Number(values.reservedPercent) || 0)),
      maxPods: Math.max(1, Math.round(Number(values.maxPods) || 110)),
    });
  }, [values, invalid.length]);

  useSharedHash(SHARE_KEYS, (params) => {
    const next: Values = { ...DEFAULTS };
    for (const field of FIELDS) {
      let value = params.get(HASH_KEYS[field.id]);
      const legacy = LEGACY_KEYS[field.id];
      if (value === null && legacy) {
        const old = params.get(legacy.key);
        value = old !== null && old.trim() !== "" && Number.isFinite(Number(old)) ? `${old.trim()}${legacy.unit}` : old;
      }
      // Same rule as the form: blank (no request or limit) or a value the field can read.
      if (value !== null && value.length <= 20 && isValid(field.kind, value)) next[field.id] = value.trim();
    }
    setValues(next);
  });

  const describe = (value: string, unit: string) => (value.trim() === "" ? "none" : `${value.trim()}${unit}`);
  const summary = result
    ? [
        `Kubernetes resources: ${values.replicas.trim() || "1"} replicas; CPU request ${describe(values.cpuRequest, "")}, limit ${describe(values.cpuLimit, "")}; memory request ${describe(values.memRequest, "")}, limit ${describe(values.memLimit, "")}.`,
        `Nodes: ${describe(values.nodeCpu, " vCPU")}, ${describe(values.nodeMemGiB, " GiB")}, ${describe(values.reservedPercent, "%")} reserved for the system, at most ${describe(values.maxPods, "")} pods.`,
        `Result: QoS ${result.qos}; requests reserve ${formatCpu(result.totalCpuRequest)} and ${formatMem(result.totalMemRequest)}; ${result.podsPerNode} pods fit per node (limited by ${limitedByText(result.limitedBy)}); ${result.nodes === null ? "nodes needed: n/a" : `${result.nodes} ${result.nodes === 1 ? "node" : "nodes"} needed`}.`,
        ...result.warnings.map((warning) => `- ${warning}`),
      ].join("\n")
    : "";

  function change(id: string, value: string) {
    setValues((current) => ({ ...current, [id]: value }));
    if (!used.current) {
      used.current = true;
      trackEvent("tool_used", { tool: "k8s-resources" });
    }
  }

  const group = (name: "pod" | "node", title: string) => (
    <fieldset>
      <legend className="type-headline text-text-primary">{title}</legend>
      <div className="mt-5 grid gap-5 sm:grid-cols-2">
        {FIELDS.filter((field) => field.group === name).map((field) => (
          <div key={field.id}>
            <FieldLabel htmlFor={`k8s-${field.id}`} hint={field.hint}>
              {field.label}
            </FieldLabel>
            <input
              id={`k8s-${field.id}`}
              value={values[field.id]}
              onChange={(event) => change(field.id, event.target.value)}
              inputMode={field.kind === "number" ? "decimal" : "text"}
              spellCheck={false}
              autoCapitalize="off"
              autoComplete="off"
              aria-invalid={invalid.some((bad) => bad.id === field.id)}
              className={inputClass}
            />
          </div>
        ))}
      </div>
    </fieldset>
  );

  return (
    <div className="grid gap-x-14 gap-y-12 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
      <div className="space-y-10">
        {group("pod", "One container")}
        {group("node", "One node")}
        <button type="button" onClick={() => setValues(DEFAULTS)} className="btn-ghost">
          Reset to the example
        </button>
        <ResultBar href="#k8s-result" text={result ? `QoS class: ${result.qos}` : `Check ${invalid[0]?.label ?? "the numbers"}`} />
      </div>

      <section aria-labelledby="k8s-result" aria-live="polite" className="panel self-start p-6 sm:p-8">
        <h2 id="k8s-result" className="type-eyebrow text-text-tertiary">
          Result
        </h2>
        {!result ? (
          <p role="alert" className="mt-4 text-primary">
            {invalid.map((field) => field.label).join(", ")}:{" "}
            {invalid.every((field) => field.kind === "number") ? "enter a number." : "enter a number or a Kubernetes quantity such as 500m or 1Gi."}
          </p>
        ) : (
          <>
            <p className="mt-3 type-display-md text-text-primary">{result.qos}</p>
            <p className="mt-3 text-text-secondary">{result.qosReason}</p>

            <dl className="mt-6 border-t border-text-primary">
              <Row
                label="Reserved by requests"
                value={`${formatCpu(result.totalCpuRequest)} · ${formatMem(result.totalMemRequest)}`}
                note="What the scheduler sets aside across all replicas."
              />
              <Row
                label="Ceiling from limits"
                value={`${result.totalCpuLimit === null ? "no CPU limit" : formatCpu(result.totalCpuLimit)} · ${
                  result.totalMemLimit === null ? "no memory limit" : formatMem(result.totalMemLimit)
                }`}
                note="The most the replicas can use together."
              />
              <Row
                label="Allocatable per node"
                value={`${formatCpu(result.allocCpu)} · ${formatMem(result.allocMem)}`}
                note="Node size minus the share reserved for the system."
              />
              <Row
                label="Pods that fit per node"
                value={String(result.podsPerNode)}
                note={`Limited by ${limitedByText(result.limitedBy)}. Max pods counts every pod on the node, DaemonSets included; on EKS without prefix delegation it depends on the instance type's network interfaces.`}
              />
              <Row
                label="Nodes needed"
                value={result.nodes === null ? "n/a" : String(result.nodes)}
                note="For these replicas only, with nothing else running."
              />
            </dl>

            {result.warnings.length > 0 && (
              <ul className="mt-6 space-y-2 border-l-2 border-primary pl-4 text-sm text-text-secondary">
                {result.warnings.map((warning) => (
                  <li key={warning}>{warning}</li>
                ))}
              </ul>
            )}

            <div className="mt-6 flex items-center justify-between gap-4 border-t border-border pt-4">
              <span className="type-eyebrow text-text-tertiary">Paste into the container spec</span>
              <CopyButton text={result.yaml} />
            </div>
            <pre tabIndex={0} className="mt-2 overflow-x-auto font-mono text-[13px] leading-[1.6] text-text-primary">
              <code>{result.yaml}</code>
            </pre>

            <ResultActions
              tool="k8s-resources"
              title={`Kubernetes resources: ${result.qos}`}
              params={() => Object.fromEntries(FIELDS.map((field) => [HASH_KEYS[field.id], values[field.id]]))}
              topic="Docker & Kubernetes"
              summary={summary}
            />
          </>
        )}
      </section>
    </div>
  );
}
