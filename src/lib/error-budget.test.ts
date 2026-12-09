import { describe, expect, it } from "vitest";
import { errorBudget } from "./prom-alerts";
import {
  achievedAvailability,
  allowedDowntime,
  BURN_RATE_ALERTS,
  burnRateAlerts,
  REVERSE_PERIODS,
  allowedSeconds,
  budgetConsumed,
  budgetStatus,
  combinedAvailability,
  formatDuration,
  formatPercent,
  monthlyDowntime,
  MONTH_VARIANTS,
  nines,
  parseTarget,
  PERIODS,
  parseIncidentMinutes,
  TARGET_PRESETS,
  WINDOW_PRESETS,
  windowElapsed,
  withRedundancy,
  type Target,
} from "./error-budget";

const t = (s: string): Target => {
  const r = parseTarget(s);
  if ("error" in r) throw new Error(r.error);
  return r;
};
const period = (id: string) => PERIODS.find((p) => p.id === id)!.seconds;

describe("parseTarget", () => {
  it("reads plain numbers and percentages", () => {
    expect(t("99.9").percent).toBe(99.9);
    expect(t(" 99.95 % ").percent).toBe(99.95);
    expect(t("99.999%").num).toBe(1);
    expect(t("99.999%").den).toBe(100_000);
    expect(t("99").unavailable).toBe(0.01);
  });

  it("accepts 100% with no downtime at all", () => {
    const full = t("100");
    expect(full.num).toBe(0);
    expect(allowedSeconds(full, period("year"))).toBe(0);
    expect(nines(full)).toBeNull();
  });

  it("rejects what is not a usable target", () => {
    for (const bad of ["", "abc", "0", "0.000", "100.1", "101", "-5", "99.9.9", "1e2", "99.1234567"]) {
      expect(parseTarget(bad), bad).toHaveProperty("error");
    }
  });

  it("parses every preset", () => {
    for (const p of TARGET_PRESETS) expect(parseTarget(p)).not.toHaveProperty("error");
  });
});

describe("allowed downtime", () => {
  it("matches the well-known figures exactly", () => {
    expect(allowedSeconds(t("99.9"), period("month"))).toBe(2592); // 43m 12s
    expect(formatDuration(allowedSeconds(t("99.9"), period("month")))).toBe("43m 12s");
    expect(allowedSeconds(t("99.99"), period("year"))).toBe(3153.6);
    expect(formatDuration(allowedSeconds(t("99.99"), period("year")))).toBe("52m 33.6s");
    expect(allowedSeconds(t("99.95"), period("week"))).toBe(302.4);
    expect(formatDuration(allowedSeconds(t("99.95"), period("week")))).toBe("5m 2.4s");
    expect(formatDuration(allowedSeconds(t("99.9"), period("year")))).toBe("8h 45m 36s");
    expect(formatDuration(allowedSeconds(t("99"), period("year")))).toBe("3d 15h 36m");
    expect(formatDuration(allowedSeconds(t("99.999"), period("day")))).toBe("864ms");
    expect(formatDuration(allowedSeconds(t("99.999"), period("month")))).toBe("25.9s");
    expect(formatDuration(allowedSeconds(t("99.9"), period("day")))).toBe("1m 26.4s");
  });

  it("matches the figures quoted in the page notes", () => {
    expect(formatDuration(allowedSeconds(t("99.9"), period("week")))).toBe("10m 4.8s");
    expect(formatDuration(allowedSeconds(t("99.99"), period("month")))).toBe("4m 19.2s");
    expect(formatPercent(combinedAvailability([0, 1, 2].map(() => ({ name: "x", availability: 0.999, copies: 1 }))).combined)).toMatch(/^99\.70/);
  });

  it("uses a quarter of a 365-day year", () => {
    expect(period("quarter")).toBe(91.25 * 86_400);
    expect(allowedSeconds(t("99.9"), period("quarter"))).toBe(7884);
  });

  it("has no floating-point noise", () => {
    for (const p of TARGET_PRESETS) {
      for (const row of allowedDowntime(t(p), [...PERIODS, ...MONTH_VARIANTS])) {
        expect(Number.isInteger(Math.round(row.allowed * 1000))).toBe(true);
        expect(String(row.allowed)).toMatch(/^\d+(?:\.\d{1,3})?$/);
      }
    }
    expect(allowedSeconds(t("99.95"), 28 * 86_400)).toBe(1209.6);
  });

  it("counts nines", () => {
    expect(nines(t("99.9"))).toBe(3);
    expect(nines(t("99.999"))).toBe(5);
    expect(nines(t("99.95"))).toBe(3.3);
    expect(nines(t("99"))).toBe(2);
  });
});

describe("formatDuration", () => {
  it("formats each range", () => {
    expect(formatDuration(0)).toBe("0s");
    expect(formatDuration(0.0004)).toBe("1ms");
    expect(formatDuration(0.25)).toBe("250ms");
    expect(formatDuration(1)).toBe("1s");
    expect(formatDuration(59.96)).toBe("1m");
    expect(formatDuration(60)).toBe("1m");
    expect(formatDuration(3599.99)).toBe("1h");
    expect(formatDuration(3600)).toBe("1h");
    expect(formatDuration(3661)).toBe("1h 1m 1s");
    expect(formatDuration(86_400)).toBe("1d");
    expect(formatDuration(-120)).toBe("-2m");
    expect(formatDuration(Infinity)).toBe("n/a");
  });
});

describe("formatPercent", () => {
  it("shows enough decimals to be meaningful", () => {
    expect(formatPercent(0.999)).toBe("99.9%");
    expect(formatPercent(0.99)).toBe("99%");
    expect(formatPercent(0.999 * 0.999)).toBe("99.8001%");
    expect(formatPercent(1 - 1e-7)).toBe("99.99999%");
    expect(formatPercent(1)).toBe("100%");
    expect(formatPercent(0)).toBe("0%");
  });
});

describe("budgetStatus", () => {
  it("reports budget used and remaining", () => {
    const r = budgetStatus({ target: t("99.9"), windowDays: 30, incidentMinutes: [10, 5.2] });
    if ("error" in r) throw new Error(r.error);
    expect(r.budgetSeconds).toBe(2592);
    expect(r.usedSeconds).toBeCloseTo(912, 9);
    expect(r.usedFraction).toBeCloseTo(912 / 2592, 12);
    expect(r.remainingSeconds).toBeCloseTo(1680, 9);
    expect(r.burnRate).toBeUndefined();
  });

  it("goes negative once the budget is exceeded", () => {
    const r = budgetStatus({ target: t("99.9"), windowDays: 30, incidentMinutes: [60] });
    if ("error" in r) throw new Error(r.error);
    expect(r.remainingSeconds).toBe(2592 - 3600);
    expect(r.usedFraction).toBeGreaterThan(1);
  });

  it("computes burn rate from the time that has passed", () => {
    // Half the budget used in a quarter of the window: burning at 2×, out of budget halfway through.
    const r = budgetStatus({ target: t("99.9"), windowDays: 28, incidentMinutes: [20.16], elapsedDays: 7 });
    if ("error" in r) throw new Error(r.error);
    expect(r.budgetSeconds).toBe(2419.2);
    expect(r.usedFraction).toBeCloseTo(0.5, 12);
    expect(r.burnRate).toBeCloseTo(2, 12);
    expect(r.projectedFraction).toBeCloseTo(2, 12);
    expect(r.daysToExhaustion).toBeCloseTo(7, 9);
  });

  it("matches the SLO definition: observed error rate ÷ allowed error rate", () => {
    const r = budgetStatus({ target: t("99.5"), windowDays: 30, incidentMinutes: [30], elapsedDays: 10 });
    if ("error" in r) throw new Error(r.error);
    const observedErrorRate = (30 * 60) / (10 * 86_400);
    expect(r.burnRate).toBeCloseTo(observedErrorRate / 0.005, 12);
    expect(r.achieved).toBeCloseTo(1 - observedErrorRate, 12);
  });

  it("has a burn rate of 0 with no incidents, and no exhaustion date", () => {
    const r = budgetStatus({ target: t("99.9"), windowDays: 30, incidentMinutes: [], elapsedDays: 3 });
    if ("error" in r) throw new Error(r.error);
    expect(r.burnRate).toBe(0);
    expect(r.daysToExhaustion).toBeUndefined();
    expect(r.achieved).toBe(1);
  });

  it("treats any downtime against a 100% target as over budget", () => {
    const r = budgetStatus({ target: t("100"), windowDays: 30, incidentMinutes: [1] });
    if ("error" in r) throw new Error(r.error);
    expect(r.usedFraction).toBe(Infinity);
    expect(r.burnRate).toBeUndefined();
  });

  it("rejects bad input", () => {
    expect(budgetStatus({ target: t("99.9"), windowDays: 0, incidentMinutes: [] })).toHaveProperty("error");
    expect(budgetStatus({ target: t("99.9"), windowDays: 30, incidentMinutes: [-1] })).toHaveProperty("error");
    expect(budgetStatus({ target: t("99.9"), windowDays: 30, incidentMinutes: [NaN] })).toHaveProperty("error");
    expect(budgetStatus({ target: t("99.9"), windowDays: 30, incidentMinutes: [], elapsedDays: 31 })).toHaveProperty("error");
    expect(budgetStatus({ target: t("99.9"), windowDays: 30, incidentMinutes: [], elapsedDays: 0 })).toHaveProperty("error");
  });
});

// Regression test, fixed 2026-12-09. Was: incident durations such as "1h", "30m", "1h30m" and "90s" were rejected;
// only a plain number of minutes was read.
describe("parseIncidentMinutes", () => {
  it.each([
    ["12", 12],
    [" 7.5 ", 7.5],
    ["0", 0],
    ["1h", 60],
    ["30m", 30],
    ["1h30m", 90],
    ["1h 30m", 90],
    ["90s", 1.5],
    ["2m30s", 2.5],
    ["1h0m15s", 60.25],
    ["1.5h", 90],
    ["1H30M", 90],
  ])("reads %s as %d minutes", (input, minutes) => {
    expect(parseIncidentMinutes(input)).toBeCloseTo(minutes, 10);
  });

  it.each(["", "h", "abc", "1x", "30m1h", "-5", "1h-30m", "1d"])("rejects %j", (input) => {
    expect(parseIncidentMinutes(input)).toBeNaN();
  });
});

// Regression test, fixed 2026-12-09. Was: picking the 7-day window preset showed an error at once, because the
// default "days passed" (10) is more than 7 and budgetStatus rejects that.
describe("windowElapsed", () => {
  it("clears days passed when it no longer fits the window, so every preset works with the defaults", () => {
    for (const w of WINDOW_PRESETS) {
      const elapsed = windowElapsed("10", w);
      const r = budgetStatus({
        target: t("99.9"),
        windowDays: w,
        incidentMinutes: [12, 8],
        elapsedDays: elapsed === "" ? undefined : Number(elapsed),
      });
      expect(r, `${w} days`).not.toHaveProperty("error");
    }
    expect(windowElapsed("10", 7)).toBe("");
  });

  it("keeps days passed that fit the window, and leaves anything else alone", () => {
    expect(windowElapsed("10", 30)).toBe("10");
    expect(windowElapsed("7", 7)).toBe("7");
    expect(windowElapsed("", 7)).toBe("");
    expect(windowElapsed("abc", 7)).toBe("abc");
  });
});

describe("budgetConsumed", () => {
  it("matches the multi-window alert thresholds for a 30-day window", () => {
    expect(budgetConsumed(14.4, 1, 720)).toBeCloseTo(0.02, 12);
    expect(budgetConsumed(6, 6, 720)).toBeCloseTo(0.05, 12);
    expect(budgetConsumed(1, 72, 720)).toBeCloseTo(0.1, 12);
    expect(budgetConsumed(1, 720, 720)).toBe(1);
  });
});

describe("combined availability", () => {
  it("multiplies components in series", () => {
    const { combined, effective } = combinedAvailability([
      { name: "load balancer", availability: 0.9999, copies: 1 },
      { name: "app", availability: 0.999, copies: 1 },
      { name: "database", availability: 0.9995, copies: 1 },
    ]);
    expect(effective).toEqual([0.9999, 0.999, 0.9995]);
    expect(combined).toBeCloseTo(0.9999 * 0.999 * 0.9995, 15);
    expect(combined).toBeLessThan(0.999);
  });

  it("uses 1 − Π(1 − a) for redundant copies", () => {
    expect(withRedundancy(0.99, 1)).toBeCloseTo(0.99, 15);
    expect(withRedundancy(0.99, 2)).toBeCloseTo(0.9999, 15);
    expect(withRedundancy(0.99, 3)).toBeCloseTo(0.999999, 15);
    expect(withRedundancy(0.9, 2)).toBeCloseTo(0.99, 15);
    const { combined } = combinedAvailability([
      { name: "app", availability: 0.99, copies: 2 },
      { name: "db", availability: 0.999, copies: 1 },
    ]);
    expect(combined).toBeCloseTo(0.9999 * 0.999, 15);
  });

  it("is 100% with no components and gives monthly downtime", () => {
    expect(combinedAvailability([]).combined).toBe(1);
    expect(monthlyDowntime(0.999)).toBeCloseTo(2592, 6);
    expect(monthlyDowntime(1)).toBe(0);
  });
});

describe("average month", () => {
  it("is 365.25 ÷ 12 = 30.4375 days and sits after the 30-day month", () => {
    const ids = PERIODS.map((p) => p.id);
    expect(ids.indexOf("avg-month")).toBe(ids.indexOf("month") + 1);
    expect(period("avg-month")).toBe(30.4375 * 86_400);
    expect(PERIODS.find((p) => p.id === "avg-month")!.label).toMatch(/average month/i);
    expect(PERIODS.find((p) => p.id === "avg-month")!.note).toMatch(/30\.44 days/);
  });

  it("gives the usual figures for an average month", () => {
    // 2,629,800 s × 0.001 = 2629.8 s = 43m 49.8s.
    expect(allowedSeconds(t("99.9"), period("avg-month"))).toBe(2629.8);
    expect(formatDuration(allowedSeconds(t("99.9"), period("avg-month")))).toBe("43m 49.8s");
    expect(formatDuration(allowedSeconds(t("99.99"), period("avg-month")))).toBe("4m 23s");
  });
});

describe("achievedAvailability (downtime to uptime)", () => {
  it("turns downtime over a period into availability", () => {
    const r = achievedAvailability(43.2, 30 * 86_400);
    if ("error" in r) throw new Error(r.error);
    expect(r.availability).toBeCloseTo(0.999, 12);
    expect(r.downtimeSeconds).toBeCloseTo(2592, 9);
  });

  it("reads durations through parseIncidentMinutes", () => {
    const r = achievedAvailability(parseIncidentMinutes("1h30m"), 7 * 86_400);
    if ("error" in r) throw new Error(r.error);
    expect(r.availability).toBeCloseTo(1 - 5400 / 604_800, 12);
    expect(formatPercent(r.availability)).toBe("99.1071%");
  });

  it("is 100% with no downtime and 0% when down the whole period", () => {
    expect(achievedAvailability(0, 86_400)).toMatchObject({ availability: 1 });
    expect(achievedAvailability(1440, 86_400)).toMatchObject({ availability: 0 });
  });

  it("rejects downtime that cannot be read, is negative or is longer than the period", () => {
    expect(achievedAvailability(NaN, 86_400)).toHaveProperty("error");
    expect(achievedAvailability(-1, 86_400)).toHaveProperty("error");
    expect(achievedAvailability(1441, 86_400)).toHaveProperty("error");
    expect(achievedAvailability(10, 0)).toHaveProperty("error");
  });

  it("offers each period of the downtime table, including the month variants", () => {
    const ids = REVERSE_PERIODS.map((p) => p.id);
    for (const id of ["day", "week", "28d", "month", "avg-month", "31d", "quarter", "year"]) expect(ids).toContain(id);
  });
});

describe("burnRateAlerts (SRE workbook, Table 5-8)", () => {
  it("uses the workbook's three alerts", () => {
    expect(BURN_RATE_ALERTS.map((a) => [a.severity, a.burnRate, a.longSeconds / 3600, a.shortSeconds / 60, a.workbookBudget])).toEqual([
      ["page", 14.4, 1, 5, 0.02],
      ["page", 6, 6, 30, 0.05],
      ["ticket", 1, 72, 360, 0.1],
    ]);
  });

  it("matches the workbook figures for a 99.9% SLO over 30 days", () => {
    const rows = burnRateAlerts(t("99.9"), 30);
    rows.forEach((r, i) => expect(r.budgetConsumed).toBeCloseTo([0.02, 0.05, 0.1][i], 12));
    rows.forEach((r, i) => expect(r.errorRate).toBeCloseTo([0.0144, 0.006, 0.001][i], 12));
    // Table 5-4: burn rate 1 exhausts a 30-day budget in 30 days.
    expect(rows[2].exhaustionSeconds).toBe(30 * 86_400);
    expect(formatDuration(rows[0].exhaustionSeconds)).toBe("2d 2h");
    expect(rows.every((r) => r.reachable)).toBe(true);
  });

  it("keeps the burn rates for another window and recomputes the budget each alert spends", () => {
    const rows = burnRateAlerts(t("99.9"), 28);
    expect(rows[0].burnRate).toBe(14.4);
    expect(rows[0].budgetConsumed).toBeCloseTo(14.4 / (28 * 24), 12);
    expect(rows[2].budgetConsumed).toBeCloseTo(72 / (28 * 24), 12);
    expect(rows[2].exhaustionSeconds).toBe(28 * 86_400);
  });

  it("flags an error-rate threshold above 100% as unreachable", () => {
    const rows = burnRateAlerts(t("90"), 30);
    expect(rows[0].errorRate).toBeCloseTo(1.44, 12);
    expect(rows[0].reachable).toBe(false);
    expect(rows[1].reachable).toBe(true);
  });

  it("uses the same threshold as the Prometheus alert builder's SLO burn rule", () => {
    for (const slo of ["99", "99.5", "99.9", "99.95", "99.99"]) {
      const rows = burnRateAlerts(t(slo), 30);
      expect(rows[0].errorRate).toBeCloseTo(14.4 * Number(errorBudget(Number(slo))), 12);
      expect(rows[1].errorRate).toBeCloseTo(6 * Number(errorBudget(Number(slo))), 12);
    }
  });
});
