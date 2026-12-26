"use client";

import { useMemo, useRef, useState } from "react";
import {
  compareSavingsPlans,
  estimate,
  familiesIn,
  formatUsd,
  HOURS_PER_MONTH,
  instanceTypes,
  presets as PRESETS,
  PRICES_AS_OF,
  publicIpCount,
  regions,
  resolveType,
  switchMode,
  unitPrices,
  type CostInput,
  type Region,
} from "@/lib/aws-cost";
import { cleanInt } from "@/lib/share";
import { trackEvent } from "@/lib/track";
import { FieldLabel, inputClass } from "./fields";
import ResultActions, { useSharedHash } from "./ResultActions";
import ResultBar from "./ResultBar";

type NumberField = "count" | "volumeGB" | "natGateways" | "natDataGB" | "loadBalancers" | "lbZones" | "publicInstances";

const NUMBER_FIELDS: { id: NumberField; label: string; hint: string; max: number }[] = [
  { id: "count", label: "Instances", hint: "running all month", max: 500 },
  { id: "volumeGB", label: "Disk per instance", hint: "GB of gp3", max: 16384 },
  { id: "natGateways", label: "NAT gateways", hint: "one per AZ is common", max: 20 },
  { id: "natDataGB", label: "Data through NAT", hint: "GB per month", max: 1_000_000 },
  { id: "loadBalancers", label: "Load balancers", hint: "ALB", max: 50 },
  { id: "lbZones", label: "Zones per load balancer", hint: "an ALB needs at least 2", max: 6 },
  { id: "publicInstances", label: "Instances with a public IP", hint: "0 in private subnets", max: 500 },
];

/** Hash keys for a shared estimate. */
const HASH_KEYS: Record<NumberField, string> = {
  count: "count",
  volumeGB: "disk",
  natGateways: "nat",
  natDataGB: "natgb",
  loadBalancers: "alb",
  lbZones: "albzones",
  publicInstances: "pubinst",
};
const SHARE_KEYS = ["mode", "region", "type", "ext", "sp", ...Object.values(HASH_KEYS)];

export default function AwsCostEstimator() {
  const [input, setInput] = useState<CostInput>(PRESETS.eks);
  const [raw, setRaw] = useState<Record<NumberField, string>>(() => toRaw(PRESETS.eks));
  const [showPlans, setShowPlans] = useState(false);
  const used = useRef(false);
  const result = useMemo(() => estimate(input), [input]);
  const plans = useMemo(() => compareSavingsPlans(input), [input]);
  const families = useMemo(() => familiesIn(input.region), [input.region]);

  function touch() {
    if (!used.current) {
      used.current = true;
      trackEvent("tool_used", { tool: "aws-cost" });
    }
  }

  function update(next: Partial<CostInput>) {
    touch();
    setInput((current) => ({ ...current, ...next }));
  }

  function setNumber(field: (typeof NUMBER_FIELDS)[number], value: string) {
    setRaw((current) => ({ ...current, [field.id]: value }));
    const n = Number(value);
    if (value.trim() === "" || (Number.isFinite(n) && n >= 0)) update({ [field.id]: Math.min(field.max, Math.round(n || 0)) });
  }

  /** A type AWS does not offer in the new region is swapped for the fallback, so the picker never shows a hidden value. */
  function changeRegion(region: Region) {
    update({ region, instanceType: resolveType(input.instanceType, region).name });
  }

  function changeMode(mode: CostInput["mode"]) {
    const next = switchMode(input, mode);
    touch();
    setInput(next);
    setRaw(toRaw(next));
  }

  useSharedHash(SHARE_KEYS, (params) => {
    const mode = params.get("mode");
    const next: CostInput = { ...(mode === "eks" || mode === "ec2" ? PRESETS[mode] : input) };
    const region = params.get("region");
    if (regions.some((r) => r.id === region)) next.region = region as Region;
    const type = params.get("type");
    if (instanceTypes.some((t) => t.name === type)) next.instanceType = type as string;
    for (const field of NUMBER_FIELDS) {
      const n = cleanInt(params.get(HASH_KEYS[field.id]), 0, field.max);
      if (n !== null) next[field.id] = n;
    }
    const ext = params.get("ext");
    if (ext === "1" || ext === "0") next.extendedSupport = ext === "1";
    next.instanceType = resolveType(next.instanceType, next.region).name;
    const sp = params.get("sp");
    if (sp === "1" || sp === "0") setShowPlans(sp === "1");
    setInput(next);
    setRaw(toRaw(next));
  });

  const shareParams = () => ({
    mode: input.mode,
    region: input.region,
    type: input.instanceType,
    ...Object.fromEntries(NUMBER_FIELDS.map((field) => [HASH_KEYS[field.id], String(input[field.id])])),
    ext: input.extendedSupport ? "1" : "0",
    ...(showPlans ? { sp: "1" } : {}),
  });

  const summary = [
    `AWS cost estimate (${input.mode === "eks" ? "EKS cluster" : "EC2 instances"}, ${input.region}): ${formatUsd(result.total)} a month, on-demand (prices as of ${PRICES_AS_OF}).`,
    ...result.lines.map((line) => `- ${line.item}: ${formatUsd(line.monthly)}`),
    ...(showPlans && plans.length > 1
      ? ["With a Savings Plan (no upfront, instances only):", ...plans.slice(1).map((p) => `- ${p.label}: ${formatUsd(p.total)} a month`)]
      : []),
  ].join("\n");

  const invalid = (id: NumberField) => raw[id].trim() !== "" && !(Number(raw[id]) >= 0);

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-x-14 gap-y-12 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
      <div className="space-y-10">
        <fieldset>
          <legend className="type-headline text-text-primary">What you run</legend>
          <div role="radiogroup" aria-label="Setup" className="mt-5 flex flex-wrap gap-2">
            {(
              [
                { value: "eks", label: "EKS cluster" },
                { value: "ec2", label: "EC2 instances" },
              ] as const
            ).map((option) => (
              <label key={option.value} className="relative">
                <input type="radio" name="cost-mode" checked={input.mode === option.value} onChange={() => changeMode(option.value)} className="peer sr-only" />
                <span className="flex min-h-11 cursor-pointer items-center rounded-sm border border-border-strong px-3.5 text-sm font-medium text-text-primary transition-colors hover:border-text-primary peer-checked:border-text-primary peer-checked:bg-text-primary peer-checked:text-bg peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-text-primary">
                  {option.label}
                </span>
              </label>
            ))}
          </div>

          <div className="mt-5 grid grid-cols-[minmax(0,1fr)] gap-5 sm:grid-cols-2">
            <div className="min-w-0">
              <FieldLabel htmlFor="cost-region">Region</FieldLabel>
              <select id="cost-region" value={input.region} onChange={(e) => changeRegion(e.target.value)} className={`${inputClass} min-w-0 font-sans`}>
                {regions.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.label} · {r.id}
                  </option>
                ))}
              </select>
            </div>
            <div className="min-w-0">
              <FieldLabel htmlFor="cost-type" hint={input.mode === "eks" ? "worker nodes" : undefined}>
                Instance type
              </FieldLabel>
              <select id="cost-type" value={input.instanceType} onChange={(e) => update({ instanceType: e.target.value })} className={`${inputClass} min-w-0`}>
                {families.map((group) => (
                  <optgroup key={group.family} label={group.label}>
                    {group.types.map((t) => (
                      <option key={t.name} value={t.name}>
                        {t.name} · {t.vcpu} vCPU · {t.memGiB} GiB
                      </option>
                    ))}
                  </optgroup>
                ))}
              </select>
            </div>
            {NUMBER_FIELDS.map((field) => (
              <div key={field.id}>
                <FieldLabel htmlFor={`cost-${field.id}`} hint={field.hint}>
                  {field.label}
                </FieldLabel>
                <input
                  id={`cost-${field.id}`}
                  value={raw[field.id]}
                  onChange={(e) => setNumber(field, e.target.value)}
                  inputMode="numeric"
                  autoComplete="off"
                  aria-invalid={invalid(field.id)}
                  className={inputClass}
                />
              </div>
            ))}
          </div>

          {input.mode === "eks" && (
            <label className="mt-5 flex cursor-pointer items-start gap-3 text-text-secondary">
              <input
                type="checkbox"
                checked={input.extendedSupport}
                onChange={(e) => update({ extendedSupport: e.target.checked })}
                className="mt-1 h-4 w-4 accent-[var(--color-text-primary)]"
              />
              <span>Kubernetes version is in extended support (control plane $0.60 an hour instead of $0.10)</span>
            </label>
          )}

          <label className="mt-5 flex cursor-pointer items-start gap-3 text-text-secondary">
            <input
              type="checkbox"
              checked={showPlans}
              onChange={(e) => {
                touch();
                setShowPlans(e.target.checked);
              }}
              className="mt-1 h-4 w-4 accent-[var(--color-text-primary)]"
            />
            <span>Compare with Savings Plans (1 and 3 years, no upfront)</span>
          </label>
        </fieldset>
        <ResultBar href="#cost-result" text={`${formatUsd(result.total)} a month`} />
      </div>

      <section aria-labelledby="cost-result" aria-live="polite" className="panel self-start p-6 sm:p-8">
        <h2 id="cost-result" className="type-eyebrow text-text-tertiary">
          Per month, on-demand
        </h2>
        <p className="mt-3 type-display-lg text-text-primary">{formatUsd(result.total)}</p>
        <p className="mt-2 text-text-secondary">
          About {formatUsd(result.total * 12)} a year. The {input.mode === "eks" ? "nodes" : "instances"} are{" "}
          {Math.round(result.computeShare * 100)}% of it.
        </p>

        <div className="mt-6 overflow-x-auto border-t border-text-primary">
          <table className="w-full text-left">
            <caption className="sr-only">Monthly cost line by line</caption>
            <thead>
              <tr className="border-b border-border">
                <th scope="col" className="py-3 pr-4 type-eyebrow text-text-tertiary">Item</th>
                <th scope="col" className="py-3 text-right type-eyebrow text-text-tertiary">Month</th>
              </tr>
            </thead>
            <tbody>
              {result.lines.map((line) => (
                <tr key={line.item} className="border-b border-border align-top">
                  <td className="py-3 pr-4">
                    <span className="block text-text-primary">{line.item}</span>
                    <span className="block font-mono text-xs text-text-tertiary">{line.unit}</span>
                  </td>
                  <td className="py-3 text-right font-mono text-text-primary">{formatUsd(line.monthly)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <th scope="row" className="py-3 pr-4 text-left type-eyebrow text-text-primary">Total</th>
                <td className="py-3 text-right font-mono font-bold text-text-primary">{formatUsd(result.total)}</td>
              </tr>
            </tfoot>
          </table>
        </div>

        {showPlans && (
          <div className="mt-8">
            <h3 className="type-eyebrow text-text-tertiary">With a Savings Plan</h3>
            {plans.length > 1 ? (
              <div className="mt-3 overflow-x-auto border-t border-text-primary">
                <table className="w-full text-left">
                  <caption className="sr-only">Monthly total on-demand and with each Savings Plan</caption>
                  <thead>
                    <tr className="border-b border-border">
                      <th scope="col" className="py-3 pr-4 type-eyebrow text-text-tertiary">{result.instance.name}</th>
                      <th scope="col" className="py-3 pr-4 text-right type-eyebrow text-text-tertiary">Month</th>
                      <th scope="col" className="py-3 text-right type-eyebrow text-text-tertiary">Saved</th>
                    </tr>
                  </thead>
                  <tbody>
                    {plans.map((p) => (
                      <tr key={p.plan} className="border-b border-border align-top">
                        <th scope="row" className="py-3 pr-4 font-normal">
                          <span className="block text-text-primary">{p.label}</span>
                          <span className="block font-mono text-xs text-text-tertiary">${p.hourly} / hour each</span>
                        </th>
                        <td className="py-3 pr-4 text-right font-mono text-text-primary">{formatUsd(p.total)}</td>
                        <td className="py-3 text-right font-mono text-text-secondary">{p.plan === "od" ? "–" : formatUsd(p.saving)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="mt-3 text-text-secondary">AWS publishes no Savings Plans rate for {result.instance.name} in this region.</p>
            )}
            <p className="mt-3 text-sm text-text-tertiary">
              A Savings Plan is a commitment to spend a set amount per hour for 1 or 3 years, billed whether you use it
              or not. It discounts the instance hours only: the{input.mode === "eks" ? " EKS cluster fee," : ""} NAT
              gateway, load balancer, gp3 disks and public IPv4 addresses stay at on-demand prices. A Compute Savings
              Plan applies to any instance family and region; an EC2 Instance Savings Plan is tied to one family in one
              region. This assumes the commitment exactly covers these instances all month.
            </p>
          </div>
        )}

        <p className="mt-5 text-sm text-text-tertiary">
          On-demand Linux prices in US dollars from the AWS Price List, as of {PRICES_AS_OF}. A month is {HOURS_PER_MONTH} hours.
          Public IPv4 addresses ({publicIpCount(input)} here): one per NAT gateway, one per zone of each load balancer
          and one per instance with a public IP.
          Not included: tax, data transfer out to the internet, load balancer capacity units (
          {`$${unitPrices[input.region]?.albLcuHourly ?? ""}`} per LCU-hour here), CloudWatch, snapshots and anything else
          in the account. Spot prices are not in the AWS Price List and change often; check them in the EC2 console. Check the{" "}
          <a href="https://calculator.aws/" className="underline decoration-primary decoration-2 underline-offset-4" rel="noopener" target="_blank">
            AWS Pricing Calculator
          </a>{" "}
          before you commit to a budget.
        </p>

        <ResultActions
          tool="aws-cost"
          title="AWS cost estimate"
          params={shareParams}
          topic="Cloud infrastructure on AWS"
          summary={summary}
        />
      </section>
    </div>
  );
}

function toRaw(input: CostInput): Record<NumberField, string> {
  return {
    count: String(input.count),
    volumeGB: String(input.volumeGB),
    natGateways: String(input.natGateways),
    natDataGB: String(input.natDataGB),
    loadBalancers: String(input.loadBalancers),
    lbZones: String(input.lbZones),
    publicInstances: String(input.publicInstances),
  };
}
