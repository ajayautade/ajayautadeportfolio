/**
 * The common uptime targets that get their own page under the uptime and error budget calculator
 * (/tools/uptime-error-budget-calculator/99-9). Every figure comes from src/lib/error-budget.ts, so a page always
 * agrees with the calculator.
 */
import {
  allowedDowntime,
  burnRateAlerts,
  combinedAvailability,
  formatDuration,
  nines,
  parseTarget,
  REVERSE_PERIODS,
  type Target,
} from "./error-budget";
import { encodeHash } from "./share";
import { toolPath } from "./tools";

export const CALCULATOR_SLUG = "uptime-error-budget-calculator";

/** The targets with a page, lowest first. Each must parse with parseTarget. */
export const UPTIME_TARGETS = ["99", "99.5", "99.9", "99.95", "99.99", "99.999"] as const;

/** The SLO window the burn-rate table uses: the SRE workbook's 30 days. */
export const BURN_WINDOW_DAYS = 30;

/** "99.95" → "99-95". Dots do not read well in a path segment. */
export const targetSlug = (value: string) => value.replace(".", "-");

export const targetPath = (value: string) => `${toolPath(CALCULATOR_SLUG)}/${targetSlug(value)}`;

/** The full calculator with this target filled in, using the calculator's share-link hash (t=). */
export const calculatorHref = (value: string) => `${toolPath(CALCULATOR_SLUG)}${encodeHash({ t: value })}`;

export function parsedTarget(value: string): Target {
  const parsed = parseTarget(value);
  if ("error" in parsed) throw new Error(`Bad uptime target ${value}: ${parsed.error}`);
  return parsed;
}

/** The target value for a slug, or undefined for one without a page. */
export const targetFromSlug = (slug: string) => UPTIME_TARGETS.find((value) => targetSlug(value) === slug);

/** Allowed downtime per day, week, 28 / 30 / 31 days, average month, quarter and year. */
export const downtimeRows = (value: string) => allowedDowntime(parsedTarget(value), REVERSE_PERIODS);

/** Allowed downtime over one period id from REVERSE_PERIODS ("day", "month", "avg-month", ...). */
export function allowedFor(value: string, periodId: string): number {
  const row = downtimeRows(value).find((r) => r.id === periodId);
  if (!row) throw new Error(`Unknown period ${periodId}`);
  return row.allowed;
}

/** The SRE workbook's burn-rate alerts for this target over a 30-day window. */
export const burnRows = (value: string) => burnRateAlerts(parsedTarget(value), BURN_WINDOW_DAYS);

/** Combined availability when a request needs `count` components that each meet this target. */
export function chainAvailability(value: string, count: number): number {
  const availability = parsedTarget(value).percent / 100;
  return combinedAvailability(Array.from({ length: count }, (_, i) => ({ name: `${i + 1}`, availability, copies: 1 }))).combined;
}

/** The targets either side of this one in UPTIME_TARGETS. */
export function neighbours(value: string): { lower?: string; higher?: string } {
  const i = UPTIME_TARGETS.indexOf(value as (typeof UPTIME_TARGETS)[number]);
  if (i < 0) return {};
  return { lower: UPTIME_TARGETS[i - 1], higher: UPTIME_TARGETS[i + 1] };
}

/** How many times more downtime `a` allows than `b`: 99.9 vs 99.99 → 10. */
export function downtimeRatio(a: string, b: string): number {
  const ta = parsedTarget(a);
  const tb = parsedTarget(b);
  return Math.round(((ta.num * tb.den) / (ta.den * tb.num)) * 1000) / 1000;
}

/** 2 → "half the downtime", 5 → "a fifth of the downtime", 10 → "a tenth of the downtime". */
export function fractionWord(ratio: number): string {
  const share = ratio === 2 ? "half" : ratio === 5 ? "a fifth of" : ratio === 10 ? "a tenth of" : `1/${ratio} of`;
  return `${share} the downtime`;
}

/** A share of the budget or of requests, as a readable percentage: 0.02 → "2%", 0.0144 → "1.44%". */
export const percentOf = (fraction: number) => `${Number((fraction * 100).toPrecision(4))}%`;

/** 3600 → "1h", 300 → "5m", 259200 → "3d". */
export const windowLabel = (seconds: number) =>
  seconds % 86_400 === 0 ? `${seconds / 86_400}d` : seconds % 3600 === 0 ? `${seconds / 3600}h` : `${seconds / 60}m`;

/** "3 nines" or "3.3 nines". */
export const ninesLabel = (value: string) => `${nines(parsedTarget(value))} nines`;

/** Allowed downtime over a period id, formatted as the calculator shows it. */
export const downtimeText = (value: string, periodId: string) => formatDuration(allowedFor(value, periodId));

/**
 * General guidance on what each target asks of a setup. Plain language only: the figures on the page come from the
 * maths above.
 */
export const TARGET_GUIDANCE: Record<(typeof UPTIME_TARGETS)[number], string[]> = {
  "99": [
    "This is the loosest target most teams write down. The monthly budget is long enough to absorb an unplanned outage that someone fixes by hand during working hours, or a planned maintenance window.",
    "It usually suits internal tools, back-office systems, batch jobs and staging environments, where a single server or a single instance of each service is acceptable.",
  ],
  "99.5": [
    "There is still room for a manual recovery, but not for a long one: an outage noticed late, or a restore from backup, can spend most of the month's budget.",
    "Typical setups run more than one instance behind a load balancer in a single region, with basic uptime checks that alert someone, and deploys that may cause a short interruption.",
  ],
  "99.9": [
    "Three nines is a common target for customer-facing web applications and APIs. The monthly budget covers a short incident or two, but one slow manual recovery can use most of it.",
    "It usually needs instances spread across availability zones, health checks that replace failed instances on their own, deploys that do not drop requests, a database with a standby, and alerts that page someone on call.",
  ],
  "99.95": [
    "Half the downtime of 99.9%. A single incident that takes a person to notice, diagnose and fix can spend the whole month's budget, so detection and rollback have to be fast.",
    "Setups that meet it usually add automatic database failover, rollbacks that take minutes, burn-rate alerts rather than plain uptime checks, and a rehearsed incident process on top of everything 99.9% needs.",
  ],
  "99.99": [
    "Four nines leaves too little time for a person to respond to most incidents, so recovery has to be automatic: failover without a human, canary or progressive releases that roll back on their own, and capacity to lose a zone without falling over.",
    "Every dependency counts against the budget, including DNS, the cloud provider's managed services and third-party APIs, so each one needs to be more available than the target or have a fallback.",
  ],
  "99.999": [
    "Five nines is a budget of seconds per month. It is mostly set for core infrastructure such as networking, storage and payment or telecom systems, rather than ordinary web applications.",
    "Reaching it usually means active-active redundancy across regions, automated failover tested regularly, changes that can never cause visible errors, and dependencies that are themselves more available than the target. Measuring it accurately is a challenge of its own.",
  ],
};
