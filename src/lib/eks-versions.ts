/**
 * Kubernetes version support on Amazon EKS: which phase a version is in, what the control plane costs
 * in it, and the upgrades needed to leave it. Pure, so it can be tested without the UI; "today" is
 * always passed in.
 *
 * Rules checked on CALENDAR_CHECKED against the EKS user guide (version lifecycle, update-cluster,
 * view-upgrade-policy, rollback-cluster) and the Kubernetes version skew policy.
 */
import { HOURS_PER_MONTH, unitPrices } from "./aws-cost";

export const CALENDAR_URL =
  "https://docs.aws.amazon.com/eks/latest/userguide/kubernetes-versions.html#kubernetes-release-calendar";

/** The day the table below was compared with the EKS release calendar. */
export const CALENDAR_CHECKED = "2026-12-22";

export interface EksVersion {
  version: string;
  /** Release on EKS, ISO date. Standard support runs for 14 months from here. */
  released: string;
  /** Standard support ends, and extended support billing starts, at 00:00 UTC on this day. */
  standardEnds: string;
  /** Extended support ends 12 months after standard support. */
  extendedEnds: string;
}

/** Amazon EKS Kubernetes release calendar, newest first. Source: CALENDAR_URL. */
export const eksVersions: EksVersion[] = [
  { version: "1.37", released: "2026-10-01", standardEnds: "2027-12-01", extendedEnds: "2028-12-01" },
  { version: "1.36", released: "2026-06-02", standardEnds: "2027-08-02", extendedEnds: "2028-08-02" },
  { version: "1.35", released: "2026-01-27", standardEnds: "2027-03-27", extendedEnds: "2028-03-27" },
  { version: "1.34", released: "2025-10-02", standardEnds: "2026-12-02", extendedEnds: "2027-12-02" },
  { version: "1.33", released: "2025-05-29", standardEnds: "2026-07-29", extendedEnds: "2027-07-29" },
  { version: "1.32", released: "2025-01-23", standardEnds: "2026-03-23", extendedEnds: "2027-03-23" },
];

export const getVersion = (version: string) => eksVersions.find((v) => v.version === version);
export const minorOf = (version: string) => Number(version.split(".")[1]);

/** Picker value for anything older than the calendar: AWS no longer lists it, so it has no dates here. */
export const OLDER = "older";

const DAY = 86_400_000;
const utc = (iso: string) => Date.parse(`${iso}T00:00:00Z`);

/** Today's date in UTC, the time zone AWS uses for the calendar and for billing. */
export const utcToday = (now: Date = new Date()) => now.toISOString().slice(0, 10);

/** Whole days from one ISO date to another; negative when `to` is earlier. */
export const daysBetween = (from: string, to: string) => Math.round((utc(to) - utc(from)) / DAY);

export const formatDate = (iso: string) =>
  new Date(utc(iso)).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });

export type Phase = "standard" | "extended" | "ended";

export function phaseOn(v: EksVersion, today: string): Phase {
  if (today < v.standardEnds) return "standard";
  return today < v.extendedEnds ? "extended" : "ended";
}

/**
 * The cluster's upgradePolicy.supportType. EXTENDED is the default outside the console;
 * STANDARD clusters are upgraded by EKS at the end of standard support and never pay the extra.
 */
export type SupportPolicy = "EXTENDED" | "STANDARD";

/** Control plane prices. The same in every region this site has prices for (a test checks it). */
export const STANDARD_HOURLY = unitPrices["us-east-1"].eksStandard;
export const EXTENDED_HOURLY = unitPrices["us-east-1"].eksExtended;
/** What extended support adds per cluster-hour, without floating-point dust. */
export const EXTRA_HOURLY = Math.round((EXTENDED_HOURLY - STANDARD_HOURLY) * 1e5) / 1e5;

export const MAX_CLUSTERS = 1000;

/** A whole number of clusters, or a message saying what is wrong with the input. */
export function parseClusters(text: string): { clusters: number } | { error: string } {
  const trimmed = text.trim();
  const n = Number(trimmed);
  if (!/^\d+$/.test(trimmed) || n < 1 || n > MAX_CLUSTERS)
    return { error: `Enter a whole number of clusters from 1 to ${MAX_CLUSTERS.toLocaleString("en-US")}.` };
  return { clusters: n };
}

export interface SupportCost {
  phase: Phase;
  daysToStandardEnd: number;
  daysToExtendedEnd: number;
  /** Control plane price per hour for one cluster today. */
  hourlyNow: number;
  /** All clusters, a 730-hour month, at today's rate. */
  monthlyNow: number;
  /** Added per month while in extended support, all clusters. 0 under the STANDARD policy. */
  extraMonthly: number;
  /** Days of extended support still to be billed if nobody upgrades, from today or from the day it starts. */
  extendedDaysLeft: number;
  /** Extra paid over those days, all clusters. */
  extraUntilEnd: number;
}

export function supportCost(v: EksVersion, clusters: number, policy: SupportPolicy, today: string): SupportCost {
  const phase = phaseOn(v, today);
  const paysExtra = policy === "EXTENDED";
  // Past the end date EKS upgrades to the oldest version in extended support, which costs the same.
  const hourlyNow = phase !== "standard" && paysExtra ? EXTENDED_HOURLY : STANDARD_HOURLY;
  const from = today > v.standardEnds ? today : v.standardEnds;
  const extendedDaysLeft = paysExtra ? Math.max(0, daysBetween(from, v.extendedEnds)) : 0;
  return {
    phase,
    daysToStandardEnd: daysBetween(today, v.standardEnds),
    daysToExtendedEnd: daysBetween(today, v.extendedEnds),
    hourlyNow,
    monthlyNow: hourlyNow * HOURS_PER_MONTH * clusters,
    extraMonthly: paysExtra ? EXTRA_HOURLY * HOURS_PER_MONTH * clusters : 0,
    extendedDaysLeft,
    extraUntilEnd: EXTRA_HOURLY * 24 * extendedDaysLeft * clusters,
  };
}

/** The oldest version still in standard support: the nearest one that ends the extra charge. */
export const oldestInStandard = (today: string) => eksVersions.filter((v) => phaseOn(v, today) === "standard").at(-1);

/** The version EKS upgrades expired clusters to: the oldest one still supported. */
export const oldestSupported = (today: string) => eksVersions.filter((v) => phaseOn(v, today) !== "ended").at(-1);

/** A kubelet may be up to three minor versions older than the API server, and never newer. */
export const MAX_SKEW = 3;

export type PathStep =
  | { kind: "control-plane"; from: string; to: string; nodesBehind: number }
  | { kind: "nodes"; from: string; to: string; required: boolean };

/**
 * The order of upgrades from one version to another. The control plane moves one minor version at a
 * time. Nodes are only moved where the skew rule forces it, then to the target at the end; AWS
 * recommends moving them after every step, which the page says next to the list.
 */
export function upgradePath(from: string, to: string, nodeLag = 0): PathStep[] {
  const steps: PathStep[] = [];
  const target = minorOf(to);
  let control = minorOf(from);
  let nodes = control - nodeLag;
  const name = (minor: number) => `1.${minor}`;
  while (control < target) {
    if (control + 1 - nodes > MAX_SKEW) {
      steps.push({ kind: "nodes", from: name(nodes), to: name(control), required: true });
      nodes = control;
    }
    steps.push({ kind: "control-plane", from: name(control), to: name(control + 1), nodesBehind: control + 1 - nodes });
    control += 1;
  }
  if (nodes < control) steps.push({ kind: "nodes", from: name(nodes), to: name(control), required: false });
  return steps;
}
