/**
 * Monthly cost of a small EC2 or EKS setup, from AWS's published prices.
 *
 * Every price comes from the AWS Price List bulk files (the machine-readable source behind the
 * pricing pages), read by scripts/aws-prices.mjs into aws-prices.generated.json: EC2 Linux,
 * shared tenancy, on-demand, in US dollars, plus the Savings Plans rates for the same usage.
 * Run `npm run prices:aws` to refresh them; the date they were taken travels with the data.
 * Nothing here estimates savings or usage; it multiplies.
 */
import prices from "./aws-prices.generated.json";

/** The day the prices were read from the AWS Price List. */
export const PRICES_AS_OF: string = prices.asOf;
export const HOURS_PER_MONTH = 730;

export type Region = string;

export const regions: { id: Region; label: string }[] = prices.regions.map((r) => ({ id: r.id, label: r.label }));

/** Savings Plans: Compute (c) or EC2 Instance (i), 1 or 3 years, no upfront payment. */
export type SavingsPlan = "c1" | "c3" | "i1" | "i3";
export const savingsPlans: { id: SavingsPlan; label: string; short: string }[] = [
  { id: "c1", label: "Compute Savings Plan, 1 year", short: "Compute SP, 1 yr" },
  { id: "c3", label: "Compute Savings Plan, 3 years", short: "Compute SP, 3 yr" },
  { id: "i1", label: "EC2 Instance Savings Plan, 1 year", short: "EC2 Instance SP, 1 yr" },
  { id: "i3", label: "EC2 Instance Savings Plan, 3 years", short: "EC2 Instance SP, 3 yr" },
];

export interface InstanceType {
  name: string;
  family: string;
  vcpu: number;
  memGiB: number;
  arch: "x86" | "arm";
  /** On-demand USD per hour, by region. A region is missing when AWS does not offer the type there. */
  hourly: Record<Region, number>;
  /** Savings Plans USD per hour (no upfront), by region and plan, where AWS publishes a rate. */
  savings: Record<Region, Partial<Record<SavingsPlan, number>>>;
}

type Column = (number | null)[];

const byRegion = (column: Column) => {
  const out: Record<Region, number> = {};
  column.forEach((value, i) => {
    if (value !== null) out[prices.regions[i].id] = value;
  });
  return out;
};

export const instanceTypes: InstanceType[] = prices.types.map((t) => {
  const savings: Record<Region, Partial<Record<SavingsPlan, number>>> = {};
  for (const plan of savingsPlans) {
    for (const [region, rate] of Object.entries(byRegion(t[plan.id] as Column))) (savings[region] ??= {})[plan.id] = rate;
  }
  return {
    name: t.n,
    family: t.n.split(".")[0],
    vcpu: t.v,
    memGiB: t.m,
    arch: t.a === "arm" ? "arm" : "x86",
    hourly: byRegion(t.od as Column),
    savings,
  };
});

/** Instance types AWS offers in a region, in the order of the price table. */
export const typesIn = (region: Region) => instanceTypes.filter((t) => t.hourly[region] !== undefined);

/** Families, in table order, for a grouped picker. */
export function familiesIn(region: Region): { family: string; label: string; types: InstanceType[] }[] {
  const groups = new Map<string, InstanceType[]>();
  for (const t of typesIn(region)) groups.set(t.family, [...(groups.get(t.family) ?? []), t]);
  return [...groups].map(([family, types]) => ({ family, label: familyLabel(family, types[0].arch), types }));
}

const CATEGORY: Record<string, string> = { t: "burstable", m: "general purpose", c: "compute", r: "memory" };
export const familyLabel = (family: string, arch: "x86" | "arm") =>
  `${family} · ${CATEGORY[family[0]] ?? "other"}${arch === "arm" ? " · Graviton (Arm)" : ""}`;

/** Non-EC2 unit prices, the same ones used in the EKS cost article. */
export interface UnitPrices {
  eksStandard: number;
  eksExtended: number;
  natHourly: number;
  natPerGB: number;
  albHourly: number;
  /** Per load balancer capacity unit-hour; shown as a note, not priced (it depends on traffic). */
  albLcuHourly: number;
  ipv4Hourly: number;
  gp3PerGB: number;
}

export const unitPrices: Record<Region, UnitPrices> = Object.fromEntries(
  prices.regions.map((r) => [
    r.id,
    {
      eksStandard: r.eks,
      eksExtended: r.eksExt,
      natHourly: r.natH,
      natPerGB: r.natGB,
      albHourly: r.alb,
      albLcuHourly: r.lcu,
      ipv4Hourly: r.ip4,
      gp3PerGB: r.gp3,
    },
  ]),
);

export interface CostInput {
  region: Region;
  mode: "ec2" | "eks";
  instanceType: string;
  count: number;
  /** Root volume per instance, GB of gp3. */
  volumeGB: number;
  natGateways: number;
  natDataGB: number;
  loadBalancers: number;
  /** Availability zones each internet-facing load balancer spans; it holds a public IPv4 address in each. */
  lbZones: number;
  /** Instances (or nodes) with a public IPv4 address of their own. */
  publicInstances: number;
  extendedSupport: boolean;
}

/** The setups the calculator opens with. The EKS one is the setup priced in the EKS cost article, so the two agree. */
export const presets: Record<CostInput["mode"], CostInput> = {
  eks: { region: "us-east-1", mode: "eks", instanceType: "t3.medium", count: 2, volumeGB: 20, natGateways: 1, natDataGB: 0, loadBalancers: 1, lbZones: 2, publicInstances: 0, extendedSupport: false },
  ec2: { region: "us-east-1", mode: "ec2", instanceType: "t3.small", count: 1, volumeGB: 20, natGateways: 0, natDataGB: 0, loadBalancers: 0, lbZones: 2, publicInstances: 1, extendedSupport: false },
};

/** Used when the chosen type is unknown or not offered in the region; t3.medium is offered in every region here. */
export const FALLBACK_TYPE = "t3.medium";

/** The instance type the estimate prices: the chosen one if AWS offers it in the region, else the fallback. */
export function resolveType(name: string, region: Region): InstanceType {
  const chosen = instanceTypes.find((t) => t.name === name);
  if (chosen && chosen.hourly[region] !== undefined) return chosen;
  return instanceTypes.find((t) => t.name === FALLBACK_TYPE)!;
}

/**
 * Switches between EKS and EC2. An untouched example is swapped for the other mode's example (keeping the region);
 * anything the user has entered is kept, and only the mode changes.
 */
export function switchMode(current: CostInput, mode: CostInput["mode"]): CostInput {
  if (current.mode === mode) return current;
  const example = { ...presets[current.mode], region: current.region };
  const untouched = (Object.keys(example) as (keyof CostInput)[]).every((key) => example[key] === current[key]);
  return untouched ? { ...presets[mode], region: current.region } : { ...current, mode };
}

/** Public IPv4 addresses the setup holds: one per NAT gateway, one per zone of each load balancer, one per public instance. */
export const publicIpCount = (input: CostInput) =>
  input.natGateways + input.loadBalancers * input.lbZones + Math.min(input.publicInstances, input.count);

export interface CostLine {
  item: string;
  unit: string;
  monthly: number;
  /** True for the instance line, the only one a Savings Plan discounts. */
  compute?: boolean;
}

export interface CostResult {
  lines: CostLine[];
  total: number;
  instance: InstanceType;
  computeShare: number;
}

const money = (n: number) => `$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 5 })}`;

export function estimate(input: CostInput): CostResult {
  const instance = resolveType(input.instanceType, input.region);
  const p = unitPrices[input.region] ?? unitPrices[presets.eks.region];
  const hourly = instance.hourly[input.region] ?? instance.hourly[presets.eks.region];
  const lines: CostLine[] = [];
  const push = (item: string, unit: string, monthly: number, compute?: boolean) => {
    if (monthly > 0) lines.push(compute ? { item, unit, monthly, compute } : { item, unit, monthly });
  };

  if (input.mode === "eks") {
    const rate = input.extendedSupport ? p.eksExtended : p.eksStandard;
    push(`EKS control plane${input.extendedSupport ? " (extended support)" : ""}`, `${money(rate)} / hour`, rate * HOURS_PER_MONTH);
  }
  push(
    `${input.count} × ${instance.name}${input.mode === "eks" ? " nodes" : ""}`,
    `${money(hourly)} / hour each`,
    hourly * HOURS_PER_MONTH * input.count,
    true,
  );
  push(`${input.count} × ${input.volumeGB} GB gp3`, `${money(p.gp3PerGB)} / GB-month`, p.gp3PerGB * input.volumeGB * input.count);
  push(`${input.natGateways} × NAT gateway, hourly`, `${money(p.natHourly)} / hour each`, p.natHourly * HOURS_PER_MONTH * input.natGateways);
  if (input.natGateways > 0)
    push(`NAT data processing, ${input.natDataGB} GB`, `${money(p.natPerGB)} / GB`, p.natPerGB * input.natDataGB);
  push(`${input.loadBalancers} × Application Load Balancer, hourly`, `${money(p.albHourly)} / hour each`, p.albHourly * HOURS_PER_MONTH * input.loadBalancers);
  const publicIps = publicIpCount(input);
  push(`${publicIps} × public IPv4 address`, `${money(p.ipv4Hourly)} / hour each`, p.ipv4Hourly * HOURS_PER_MONTH * publicIps);

  // Lines keep full precision; round only for display, so the total matches the unrounded sum.
  const total = lines.reduce((sum, l) => sum + l.monthly, 0);
  const compute = lines.find((l) => l.compute)?.monthly ?? 0;
  return { lines, total, instance, computeShare: total > 0 ? compute / total : 0 };
}

export interface PlanRow {
  plan: "od" | SavingsPlan;
  label: string;
  /** USD per instance-hour. */
  hourly: number;
  /** The instance line for a month. */
  computeMonthly: number;
  /** The whole estimate with the instance line at this rate; every other line stays on-demand. */
  total: number;
  /** Saved per month against on-demand. */
  saving: number;
}

/**
 * The estimate on-demand and under each Savings Plan AWS publishes for the type and region.
 * Savings Plans discount the instance hours only: the EKS cluster fee, NAT gateway, load balancer,
 * gp3 volumes and public IPv4 addresses are billed at their usual prices. It assumes the
 * commitment exactly covers the instances, all month.
 */
export function compareSavingsPlans(input: CostInput): PlanRow[] {
  const result = estimate(input);
  const instance = result.instance;
  const od = instance.hourly[input.region];
  const other = result.total - (result.lines.find((l) => l.compute)?.monthly ?? 0);
  const row = (plan: PlanRow["plan"], label: string, hourly: number): PlanRow => {
    const computeMonthly = hourly * HOURS_PER_MONTH * input.count;
    const total = other + computeMonthly;
    return { plan, label, hourly, computeMonthly, total, saving: result.total - total };
  };
  const rows = [row("od", "On-demand", od)];
  const rates = instance.savings[input.region] ?? {};
  for (const plan of savingsPlans) {
    const rate = rates[plan.id];
    if (rate !== undefined) rows.push(row(plan.id, plan.label, rate));
  }
  return rows;
}

export const formatUsd = (n: number) =>
  `$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
