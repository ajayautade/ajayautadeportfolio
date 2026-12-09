/**
 * Uptime and error budget maths: allowed downtime for an availability target, how much of a
 * window's budget incidents have used, burn rate, and the combined availability of components
 * that depend on each other.
 *
 * Allowed downtime is computed with exact integer arithmetic on the target as typed (99.95 is
 * 9995 / 10000), so 99.9% of 30 days is exactly 2592 seconds rather than 2591.9999...
 */

const DAY = 86_400;

export interface Period {
  id: string;
  label: string;
  seconds: number;
  note?: string;
}

/**
 * Calendar lengths used throughout. A month is 30 days; the average month (365.25 ÷ 12 = 30.4375 days) is shown next
 * to it because many uptime tables use that length, and the other month lengths are shown separately.
 */
export const PERIODS: Period[] = [
  { id: "day", label: "Per day", seconds: DAY },
  { id: "week", label: "Per week", seconds: 7 * DAY },
  { id: "month", label: "Per month", seconds: 30 * DAY, note: "30 days" },
  { id: "avg-month", label: "Per average month", seconds: (365.25 * DAY) / 12, note: "30.44 days: 365.25 ÷ 12" },
  { id: "quarter", label: "Per quarter", seconds: (365 * DAY) / 4, note: "91.25 days, a quarter of 365" },
  { id: "year", label: "Per year", seconds: 365 * DAY, note: "365 days" },
];

/** Other month lengths, for teams whose SLO window is a calendar month or 28 days. */
export const MONTH_VARIANTS: Period[] = [
  { id: "28d", label: "28 days", seconds: 28 * DAY },
  { id: "31d", label: "31 days", seconds: 31 * DAY },
];

/** Periods offered when turning downtime back into availability, shortest first. */
export const REVERSE_PERIODS: Period[] = [
  { id: "day", label: "1 day", seconds: DAY },
  { id: "week", label: "7 days", seconds: 7 * DAY },
  { id: "28d", label: "28 days", seconds: 28 * DAY },
  { id: "month", label: "30 days", seconds: 30 * DAY },
  { id: "avg-month", label: "Average month (30.44 days)", seconds: (365.25 * DAY) / 12 },
  { id: "31d", label: "31 days", seconds: 31 * DAY },
  { id: "quarter", label: "Quarter (91.25 days)", seconds: (365 * DAY) / 4 },
  { id: "year", label: "Year (365 days)", seconds: 365 * DAY },
];

/**
 * Downtime to uptime: the availability achieved with `downtimeMinutes` of downtime over a period. Pass the minutes from
 * parseIncidentMinutes, so "43m" and "1h30m" work as they do for incidents.
 */
export function achievedAvailability(
  downtimeMinutes: number,
  periodSeconds: number,
): { availability: number; downtimeSeconds: number } | { error: string } {
  if (!(periodSeconds > 0)) return { error: "Choose a period." };
  if (!Number.isFinite(downtimeMinutes) || downtimeMinutes < 0)
    return { error: "Enter the downtime as minutes (43) or a duration such as 1h30m or 90s." };
  const downtimeSeconds = downtimeMinutes * 60;
  if (downtimeSeconds > periodSeconds + 1e-9) return { error: "The downtime is longer than the period." };
  return { availability: Math.max(0, 1 - downtimeSeconds / periodSeconds), downtimeSeconds };
}

export const TARGET_PRESETS = ["99", "99.5", "99.9", "99.95", "99.99", "99.999"];

export interface Target {
  /** The target as a number, e.g. 99.95. */
  percent: number;
  /** Fraction of time allowed to be down, e.g. 0.0005. */
  unavailable: number;
  /** unavailable = num / den exactly. */
  num: number;
  den: number;
}

const MAX_DECIMALS = 6;

/** Reads "99.9", "99.9%" or " 99.95 % ". Accepts more than 0 and at most 100. */
export function parseTarget(input: string): Target | { error: string } {
  const s = input.trim().replace(/\s*%$/, "");
  if (s === "") return { error: "Enter a target, for example 99.9." };
  const m = /^(\d{1,3})(?:\.(\d+))?$/.exec(s);
  if (!m) return { error: "Enter the target as a percentage, for example 99.9." };
  const decimals = m[2] ?? "";
  if (decimals.length > MAX_DECIMALS) return { error: `Use at most ${MAX_DECIMALS} decimal places.` };
  const den = 100 * 10 ** decimals.length;
  const scaled = Number(m[1] + decimals);
  if (scaled > den) return { error: "A target cannot be more than 100%." };
  if (scaled === 0) return { error: "A target of 0% allows unlimited downtime. Enter a target above 0." };
  const num = den - scaled;
  return { percent: scaled / 10 ** decimals.length, unavailable: num / den, num, den };
}

/** Allowed downtime in seconds over a period, exact to the millisecond. */
export function allowedSeconds(target: Target, periodSeconds: number): number {
  return Math.round((periodSeconds * target.num * 1000) / target.den) / 1000;
}

export function allowedDowntime(target: Target, periods: Period[] = PERIODS) {
  return periods.map((p) => ({ ...p, allowed: allowedSeconds(target, p.seconds) }));
}

/** "Number of nines": 99.9% → 3, 99.95% → 3.3. */
export function nines(target: Target): number | null {
  if (target.num === 0) return null;
  return Math.round(-Math.log10(target.unavailable) * 10) / 10;
}

const trim = (s: string) => (s.includes(".") ? s.replace(/0+$/, "").replace(/\.$/, "") : s);

/**
 * Readable duration: "864ms", "25.9s", "43m 12s", "8h 45m 36s", "3d 15h 36m".
 * Below a second, milliseconds; below an hour, tenths of a second; below a day, whole seconds;
 * from a day up, whole minutes.
 */
export function formatDuration(totalSeconds: number): string {
  if (!Number.isFinite(totalSeconds)) return "n/a";
  const negative = totalSeconds < 0;
  const s = Math.abs(totalSeconds);
  let out: string;
  if (s === 0) out = "0s";
  else if (s < 1) out = `${Math.max(1, Math.round(s * 1000))}ms`;
  else if (Math.round(s * 10) < 36_000) {
    const tenths = Math.round(s * 10);
    const m = Math.floor(tenths / 600);
    const sec = trim(((tenths % 600) / 10).toFixed(1));
    out = m > 0 ? (sec === "0" ? `${m}m` : `${m}m ${sec}s`) : `${sec}s`;
  } else if (s < DAY) {
    const whole = Math.round(s);
    const h = Math.floor(whole / 3600);
    const m = Math.floor((whole % 3600) / 60);
    const sec = whole % 60;
    out = [h && `${h}h`, m && `${m}m`, sec && `${sec}s`].filter(Boolean).join(" ") || "0s";
  } else {
    const mins = Math.round(s / 60);
    const d = Math.floor(mins / 1440);
    const h = Math.floor((mins % 1440) / 60);
    const m = mins % 60;
    out = [d && `${d}d`, h && `${h}h`, m && `${m}m`].filter(Boolean).join(" ");
  }
  return negative ? `-${out}` : out;
}

/** An availability as a percentage, with enough decimals to show how close to 100 it is. */
export function formatPercent(fraction: number): string {
  if (!Number.isFinite(fraction)) return "n/a";
  if (fraction >= 1) return "100%";
  if (fraction <= 0) return "0%";
  const downPercent = (1 - fraction) * 100;
  const decimals = Math.min(8, Math.max(2, Math.ceil(-Math.log10(downPercent)) + 3));
  return `${trim((fraction * 100).toFixed(decimals))}%`;
}

/* ------------------------------------------------------------------ */
/* Remaining budget and burn rate                                      */
/* ------------------------------------------------------------------ */

export const WINDOW_PRESETS = [7, 28, 30];

/**
 * Days passed to keep when the window changes to `windowDays`: unchanged if it still fits, cleared (no burn rate)
 * if it is now longer than the window, so picking a shorter window does not turn the result into an error.
 */
export function windowElapsed(elapsed: string, windowDays: number): string {
  const e = Number(elapsed.trim());
  return elapsed.trim() !== "" && Number.isFinite(e) && e > windowDays ? "" : elapsed;
}

/**
 * An incident's downtime in minutes. A plain number is minutes ("12", "7.5"); a duration uses h, m and s in that
 * order ("1h", "30m", "1h30m", "1h 30m", "90s"). NaN when the input cannot be read.
 */
export function parseIncidentMinutes(input: string): number {
  const s = input.trim().toLowerCase();
  if (/^\d+(?:\.\d+)?$/.test(s)) return Number(s);
  const m = /^(?:(\d+(?:\.\d+)?)h)?\s*(?:(\d+(?:\.\d+)?)m)?\s*(?:(\d+(?:\.\d+)?)s)?$/.exec(s);
  if (!m || (m[1] === undefined && m[2] === undefined && m[3] === undefined)) return NaN;
  const [h, min, sec] = [m[1], m[2], m[3]].map((v) => (v === undefined ? 0 : Number(v)));
  return h * 60 + min + sec / 60;
}

export interface BudgetInput {
  target: Target;
  windowDays: number;
  /** Downtime of each incident in minutes. */
  incidentMinutes: number[];
  /** Days of the window that have passed, if known. */
  elapsedDays?: number;
}

export interface BudgetResult {
  budgetSeconds: number;
  usedSeconds: number;
  /** Share of the budget used, 0.25 = 25%. Can exceed 1. */
  usedFraction: number;
  /** Negative once the budget is exceeded. */
  remainingSeconds: number;
  /** Measured availability over the time that has passed (or the whole window). */
  achieved: number;
  /** Observed error rate ÷ allowed error rate; 1 uses exactly the budget by the end of the window. */
  burnRate?: number;
  /** At the current burn rate, the share of the budget used by the end of the window. */
  projectedFraction?: number;
  /** Days from now until the budget runs out at the current burn rate. */
  daysToExhaustion?: number;
}

export function budgetStatus(input: BudgetInput): BudgetResult | { error: string } {
  const { target, windowDays, incidentMinutes, elapsedDays } = input;
  if (!(windowDays > 0) || windowDays > 366) return { error: "The window must be between 1 and 366 days." };
  if (incidentMinutes.some((m) => !Number.isFinite(m) || m < 0))
    return { error: "Enter each incident as minutes (12) or a duration such as 1h30m or 90s." };
  if (elapsedDays !== undefined && (!(elapsedDays > 0) || elapsedDays > windowDays))
    return { error: "Days passed must be more than 0 and no more than the window." };

  const windowSeconds = windowDays * DAY;
  const budgetSeconds = allowedSeconds(target, windowSeconds);
  const usedSeconds = incidentMinutes.reduce((sum, m) => sum + m * 60, 0);
  const observedSeconds = elapsedDays !== undefined ? elapsedDays * DAY : windowSeconds;
  const usedFraction = budgetSeconds === 0 ? (usedSeconds > 0 ? Infinity : 0) : usedSeconds / budgetSeconds;
  const result: BudgetResult = {
    budgetSeconds,
    usedSeconds,
    usedFraction,
    remainingSeconds: budgetSeconds - usedSeconds,
    achieved: Math.max(0, 1 - usedSeconds / observedSeconds),
  };
  if (elapsedDays !== undefined && budgetSeconds > 0) {
    const burnRate = usedFraction / (elapsedDays / windowDays);
    result.burnRate = burnRate;
    result.projectedFraction = burnRate;
    if (burnRate > 0 && usedFraction < 1) {
      // Budget left ÷ budget used per day at the current rate.
      result.daysToExhaustion = (1 - usedFraction) / (usedFraction / elapsedDays);
    }
  }
  return result;
}

/** Share of a window's budget consumed by burning at `rate` for `hours`. 14.4 × 1h of 720h = 2%. */
export function budgetConsumed(rate: number, hours: number, windowHours: number): number {
  return (rate * hours) / windowHours;
}

export interface BurnRateAlert {
  severity: "page" | "ticket";
  burnRate: number;
  longSeconds: number;
  shortSeconds: number;
  /** Share of a 30-day budget spent when the alert fires, as the workbook states it. */
  workbookBudget: number;
}

/**
 * The multiwindow, multi-burn-rate alerts recommended in the Google SRE Workbook, "Alerting on SLOs", Table 5-8
 * (https://sre.google/workbook/alerting-on-slos/). The workbook assumes a 30-day SLO window; the short window is 1/12
 * of the long one.
 */
export const BURN_RATE_ALERTS: BurnRateAlert[] = [
  { severity: "page", burnRate: 14.4, longSeconds: 3600, shortSeconds: 5 * 60, workbookBudget: 0.02 },
  { severity: "page", burnRate: 6, longSeconds: 6 * 3600, shortSeconds: 30 * 60, workbookBudget: 0.05 },
  { severity: "ticket", burnRate: 1, longSeconds: 3 * DAY, shortSeconds: 6 * 3600, workbookBudget: 0.1 },
];

export interface BurnRateRow extends BurnRateAlert {
  /** Share of this window's budget spent by burning at the rate for the whole long window. */
  budgetConsumed: number;
  /** Error rate (as a fraction of requests) that reaches the burn rate: burn rate × (1 − SLO). */
  errorRate: number;
  /** False when the threshold is above 100% of requests, so the alert can never fire. */
  reachable: boolean;
  /** Time for a full budget to run out at this burn rate: window ÷ burn rate. */
  exhaustionSeconds: number;
}

/**
 * The workbook's alerts applied to a target and SLO window. The burn rates and windows stay as published; the budget
 * each alert spends is recomputed for the window, so it only matches the workbook's 2%, 5% and 10% at 30 days.
 */
export function burnRateAlerts(target: Target, windowDays: number): BurnRateRow[] {
  const windowSeconds = windowDays * DAY;
  return BURN_RATE_ALERTS.map((alert) => {
    const errorRate = (alert.burnRate * target.num) / target.den;
    return {
      ...alert,
      budgetConsumed: budgetConsumed(alert.burnRate, alert.longSeconds, windowSeconds),
      errorRate,
      reachable: errorRate <= 1,
      exhaustionSeconds: windowSeconds / alert.burnRate,
    };
  });
}

/* ------------------------------------------------------------------ */
/* Combined availability                                               */
/* ------------------------------------------------------------------ */

export interface Component {
  name: string;
  /** Availability of one copy, as a fraction. */
  availability: number;
  /** Redundant copies, any one of which is enough. 1 = no redundancy. */
  copies: number;
}

export const MAX_COPIES = 10;

/** One component with its copies: 1 − (1 − a)^n. */
export function withRedundancy(availability: number, copies: number): number {
  return 1 - (1 - availability) ** copies;
}

/**
 * Components in series (every one is needed for a request to succeed): the product of each
 * component's availability after redundancy. Assumes failures are independent.
 */
export function combinedAvailability(components: Component[]): { effective: number[]; combined: number } {
  const effective = components.map((c) => withRedundancy(c.availability, c.copies));
  return { effective, combined: effective.reduce((p, a) => p * a, 1) };
}

/** Downtime per 30-day month at a given availability. */
export const monthlyDowntime = (availability: number) => Math.max(0, (1 - availability) * 30 * DAY);
