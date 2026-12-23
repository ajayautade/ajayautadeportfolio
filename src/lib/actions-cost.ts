/**
 * GitHub Actions cost per month, from GitHub's published per-minute rates.
 *
 * Sources, all read on RATES_CHECKED:
 * - docs.github.com/en/billing/reference/actions-runner-pricing (rates, whole-minute rounding)
 * - docs.github.com/en/billing/concepts/product-billing/github-actions (included compute usage per plan,
 *   storage allowances and rates, what is free)
 *
 * Money is counted in tenths of a cent ("mills"), because every rate is a whole number of them.
 * That keeps sums exact; only the display rounds.
 */

export const RATES_CHECKED = "2026-12-23";
export const RATES_URL = "https://docs.github.com/en/billing/reference/actions-runner-pricing";
export const BILLING_URL = "https://docs.github.com/en/billing/concepts/product-billing/github-actions";

export type PlanId = "free" | "pro" | "team" | "enterprise";
export type RunnerGroup = "Standard" | "Larger Linux" | "Larger Windows" | "Larger macOS" | "GPU" | "Your own";

export interface Plan {
  id: PlanId;
  label: string;
  /** Included compute usage a month, in US dollars. */
  includedUsd: number;
  /** Artifact and package storage included, in GB. */
  artifactGb: number;
  /** Larger runners can be used, and their cost can draw from the included amount. */
  larger: boolean;
}

export const plans: Plan[] = [
  { id: "free", label: "Free", includedUsd: 12, artifactGb: 0.5, larger: false },
  { id: "pro", label: "Pro", includedUsd: 18, artifactGb: 1, larger: false },
  { id: "team", label: "Team", includedUsd: 18, artifactGb: 2, larger: true },
  { id: "enterprise", label: "Enterprise Cloud", includedUsd: 300, artifactGb: 50, larger: true },
];

export interface Runner {
  id: string;
  label: string;
  group: RunnerGroup;
  /** Tenths of a cent a minute. $0.006 is 6. */
  mills: number;
}

/** Runner ids are GitHub's billing SKUs without the "actions_" prefix, so a share link stays readable. */
export const runners: Runner[] = [
  { id: "linux", label: "Linux 2-core (x64)", group: "Standard", mills: 6 },
  { id: "linux_arm", label: "Linux 2-core (arm64)", group: "Standard", mills: 5 },
  { id: "linux_slim", label: "Linux 1-core (ubuntu-slim)", group: "Standard", mills: 2 },
  { id: "windows", label: "Windows 2-core (x64)", group: "Standard", mills: 10 },
  { id: "windows_arm", label: "Windows 2-core (arm64)", group: "Standard", mills: 10 },
  { id: "macos", label: "macOS (M1 or Intel)", group: "Standard", mills: 62 },
  { id: "linux_2_core_advanced", label: "Linux Advanced 2-core", group: "Larger Linux", mills: 6 },
  { id: "linux_4_core", label: "Linux 4-core", group: "Larger Linux", mills: 12 },
  { id: "linux_8_core", label: "Linux 8-core", group: "Larger Linux", mills: 22 },
  { id: "linux_16_core", label: "Linux 16-core", group: "Larger Linux", mills: 42 },
  { id: "linux_32_core", label: "Linux 32-core", group: "Larger Linux", mills: 82 },
  { id: "linux_64_core", label: "Linux 64-core", group: "Larger Linux", mills: 162 },
  { id: "linux_96_core", label: "Linux 96-core", group: "Larger Linux", mills: 252 },
  { id: "linux_4_core_arm", label: "Linux 4-core arm64", group: "Larger Linux", mills: 8 },
  { id: "linux_8_core_arm", label: "Linux 8-core arm64", group: "Larger Linux", mills: 14 },
  { id: "linux_16_core_arm", label: "Linux 16-core arm64", group: "Larger Linux", mills: 26 },
  { id: "linux_32_core_arm", label: "Linux 32-core arm64", group: "Larger Linux", mills: 50 },
  { id: "linux_64_core_arm", label: "Linux 64-core arm64", group: "Larger Linux", mills: 98 },
  { id: "windows_4_core", label: "Windows 4-core", group: "Larger Windows", mills: 22 },
  { id: "windows_8_core", label: "Windows 8-core", group: "Larger Windows", mills: 42 },
  { id: "windows_16_core", label: "Windows 16-core", group: "Larger Windows", mills: 82 },
  { id: "windows_32_core", label: "Windows 32-core", group: "Larger Windows", mills: 162 },
  { id: "windows_64_core", label: "Windows 64-core", group: "Larger Windows", mills: 322 },
  { id: "windows_96_core", label: "Windows 96-core", group: "Larger Windows", mills: 552 },
  { id: "windows_4_core_arm", label: "Windows 4-core arm64", group: "Larger Windows", mills: 14 },
  { id: "windows_8_core_arm", label: "Windows 8-core arm64", group: "Larger Windows", mills: 26 },
  { id: "windows_16_core_arm", label: "Windows 16-core arm64", group: "Larger Windows", mills: 50 },
  { id: "windows_32_core_arm", label: "Windows 32-core arm64", group: "Larger Windows", mills: 98 },
  { id: "windows_64_core_arm", label: "Windows 64-core arm64", group: "Larger Windows", mills: 194 },
  { id: "macos_l", label: "macOS 12-core", group: "Larger macOS", mills: 77 },
  { id: "macos_xl", label: "macOS 5-core (M2 Pro)", group: "Larger macOS", mills: 102 },
  { id: "linux_4_core_gpu", label: "Linux 4-core GPU", group: "GPU", mills: 52 },
  { id: "windows_4_core_gpu", label: "Windows 4-core GPU", group: "GPU", mills: 102 },
  { id: "self_hosted", label: "Self-hosted", group: "Your own", mills: 0 },
];

export const getPlan = (id: string | null) => plans.find((p) => p.id === id);
export const getRunner = (id: string | null) => runners.find((r) => r.id === id);
export const isLarger = (runner: Runner) => runner.group !== "Standard" && runner.group !== "Your own";

/** Storage beyond the allowance, US dollars per GB a month. */
export const ARTIFACT_RATE = 0.25;
export const CACHE_RATE = 0.07;
/** Cache storage included for each repository, in GB. */
export const CACHE_INCLUDED_GB = 10;

/** GitHub ends jobs on the single-CPU runner after this long. */
export const SLIM_MAX_MINUTES = 15;

export interface Job {
  name: string;
  runner: string;
  /** Minutes one job takes. May have decimals; GitHub rounds each job up. */
  minutes: number;
  /** Jobs of this kind in one run, such as the size of a matrix. */
  perRun: number;
  /** Workflow runs a month. */
  runs: number;
}

export interface ActionsInput {
  plan: PlanId;
  visibility: "private" | "public";
  jobs: Job[];
  /** Average GB of artifacts and packages stored over the month. */
  artifactGb: number;
  /** Cache storage above the included 10 GB, summed over repositories, in GB. */
  cacheOverGb: number;
}

export interface JobCost {
  job: Job;
  runner: Runner;
  /** What the clock shows: minutes × jobs × runs. */
  usedMinutes: number;
  /** What GitHub bills: each job rounded up to a whole minute. */
  billedMinutes: number;
  /** Cost at the published rate, before the included amount. 0 when the runner is free here. */
  usd: number;
  /** Part of `usd` that comes only from rounding up. */
  roundingUsd: number;
  free: boolean;
  /** Can be paid from the plan's included compute usage. */
  draws: boolean;
}

export interface Saving {
  title: string;
  detail: string;
  /** Lower gross cost a month. The bill falls by this much only once it is past the included amount. */
  usd: number;
}

export interface ActionsResult {
  jobs: JobCost[];
  grossUsd: number;
  includedUsd: number;
  includedUsedUsd: number;
  computeUsd: number;
  storageUsd: number;
  artifactUsd: number;
  cacheUsd: number;
  totalUsd: number;
  usedMinutes: number;
  billedMinutes: number;
  /** Standard Linux minutes the included amount covers, as GitHub explains it. */
  includedLinuxMinutes: number;
  warnings: string[];
  savings: Saving[];
}

/** Floating-point noise must not push 2.0000000001 minutes up to 3. */
const wholeMinutes = (minutes: number) => Math.ceil(Math.round(minutes * 1e6) / 1e6);
const usd = (mills: number) => mills / 1000;
const cents = (value: number) => Math.round(value * 100) / 100;

function costOf(job: Job, input: ActionsInput, plan: Plan): JobCost {
  const runner = getRunner(job.runner) ?? runners[0];
  const count = job.perRun * job.runs;
  const usedMinutes = job.minutes * count;
  const billedMinutes = wholeMinutes(job.minutes) * count;
  // Standard runners are free in public repositories; self-hosted runners are free everywhere.
  const free = runner.group === "Your own" || (input.visibility === "public" && !isLarger(runner));
  const mills = free ? 0 : billedMinutes * runner.mills;
  return {
    job,
    runner,
    usedMinutes,
    billedMinutes,
    usd: usd(mills),
    roundingUsd: free ? 0 : usd((billedMinutes - usedMinutes) * runner.mills),
    free,
    draws: !free && (!isLarger(runner) || plan.larger),
  };
}

/** Same job on another runner, assuming it takes the same time. */
const switchTo = (cost: JobCost, runnerId: string) => usd(cost.billedMinutes * (getRunner(runnerId)?.mills ?? 0));

function savingsFor(costs: JobCost[]): Saving[] {
  const out: Saving[] = [];
  for (const cost of costs) {
    if (cost.free || cost.billedMinutes === 0) continue;
    const name = cost.job.name || cost.runner.label;
    if (cost.runner.id === "linux") {
      out.push({
        title: `Run “${name}” on arm64 Linux`,
        detail: "ubuntu-24.04-arm costs $0.005 a minute against $0.006. Check that your images and tools have arm64 builds.",
        usd: cost.usd - switchTo(cost, "linux_arm"),
      });
      if (cost.job.minutes <= 5) {
        out.push({
          title: `Move “${name}” to ubuntu-slim`,
          detail: "One core at $0.002 a minute suits labelling, linting and small scripts. It runs in an unprivileged container, so no Docker-in-Docker. Fewer cores can also make a job slower.",
          usd: cost.usd - switchTo(cost, "linux_slim"),
        });
      }
    }
    if (cost.runner.id === "windows" || cost.runner.id === "macos") {
      out.push({
        title: `Run the parts of “${name}” that don't need ${cost.runner.id === "macos" ? "macOS" : "Windows"} on Linux`,
        detail: `${cost.runner.id === "macos" ? "macOS costs $0.062" : "Windows costs $0.010"} a minute and Linux $0.006. The figure is for moving the whole job.`,
        usd: cost.usd - switchTo(cost, "linux"),
      });
    }
  }
  const rounding = costs.reduce((sum, cost) => sum + cost.roundingUsd, 0);
  if (rounding > 0) {
    out.push({
      title: "Merge short jobs",
      detail: "Each job is rounded up to a whole minute, so a 20-second job is billed as one minute. Steps in one job share the rounding.",
      usd: rounding,
    });
  }
  return out
    .map((saving) => ({ ...saving, usd: cents(saving.usd) }))
    .filter((saving) => saving.usd >= 0.01)
    .sort((a, b) => b.usd - a.usd)
    .slice(0, 5);
}

export function actionsCost(input: ActionsInput): ActionsResult {
  const plan = getPlan(input.plan) ?? plans[0];
  const jobs = input.jobs.map((job) => costOf(job, input, plan));
  const sum = (pick: (cost: JobCost) => number) => jobs.reduce((total, cost) => total + pick(cost), 0);

  const grossUsd = sum((c) => c.usd);
  const drawing = sum((c) => (c.draws ? c.usd : 0));
  const includedUsedUsd = Math.min(drawing, plan.includedUsd);
  const computeUsd = grossUsd - includedUsedUsd;

  // Artifact storage in public repositories is not metered, so storage only counts for private ones.
  const metered = input.visibility === "private";
  const artifactUsd = metered ? Math.max(0, input.artifactGb - plan.artifactGb) * ARTIFACT_RATE : 0;
  const cacheUsd = metered ? Math.max(0, input.cacheOverGb) * CACHE_RATE : 0;

  const warnings: string[] = [];
  const larger = jobs.filter((c) => isLarger(c.runner) && c.billedMinutes > 0);
  if (larger.length > 0 && !plan.larger) {
    warnings.push(`Larger and GPU runners need a Team or Enterprise Cloud plan. On ${plan.label}, “${larger[0].job.name || larger[0].runner.label}” can't run as set.`);
  }
  if (larger.length > 0 && input.visibility === "public") {
    warnings.push("Larger runners are billed in public repositories too. Only standard runners are free there.");
  }

  const slim = jobs.find((c) => c.runner.id === "linux_slim" && c.job.minutes > SLIM_MAX_MINUTES);
  if (slim) {
    warnings.push(`“${slim.job.name || slim.runner.label}” would be stopped: jobs on ubuntu-slim time out after ${SLIM_MAX_MINUTES} minutes.`);
  }

  return {
    jobs,
    grossUsd: cents(grossUsd),
    includedUsd: plan.includedUsd,
    includedUsedUsd: cents(includedUsedUsd),
    computeUsd: cents(computeUsd),
    artifactUsd: cents(artifactUsd),
    cacheUsd: cents(cacheUsd),
    storageUsd: cents(artifactUsd + cacheUsd),
    totalUsd: cents(computeUsd + artifactUsd + cacheUsd),
    usedMinutes: sum((c) => c.usedMinutes),
    billedMinutes: sum((c) => c.billedMinutes),
    includedLinuxMinutes: Math.round((plan.includedUsd * 1000) / runners[0].mills),
    warnings,
    savings: savingsFor(jobs),
  };
}

export const LIMITS = { jobs: 12, minutes: 4320, perRun: 256, runs: 1_000_000, gb: 100_000 };

/** One job as a share-link value: "runner~minutes~perRun~runs~name". */
export const encodeJob = (job: Job) => [job.runner, job.minutes, job.perRun, job.runs, job.name].join("~");

/** Reads encodeJob's output. Anything out of range or malformed gives null. */
export function decodeJob(text: string): Job | null {
  const [runner, minutes, perRun, runs, ...name] = text.split("~");
  if (!getRunner(runner ?? null)) return null;
  const number = (value: string | undefined, max: number, decimals: boolean) => {
    if (value === undefined || !(decimals ? /^\d{1,7}(\.\d{1,3})?$/ : /^\d{1,7}$/).test(value)) return null;
    const n = Number(value);
    return n <= max ? n : null;
  };
  const m = number(minutes, LIMITS.minutes, true);
  const p = number(perRun, LIMITS.perRun, false);
  const r = number(runs, LIMITS.runs, false);
  if (m === null || p === null || r === null) return null;
  return { runner, minutes: m, perRun: p, runs: r, name: name.join("~").replace(/[\u0000-\u001f\u007f]/g, "").slice(0, 60) };
}
