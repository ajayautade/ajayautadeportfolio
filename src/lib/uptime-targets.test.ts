import { describe, expect, it } from "vitest";
import { formatDuration, parseTarget, REVERSE_PERIODS, TARGET_PRESETS } from "./error-budget";
import { decodeHash } from "./share";
import {
  burnRows,
  calculatorHref,
  downtimeRatio,
  downtimeRows,
  downtimeText,
  fractionWord,
  neighbours,
  ninesLabel,
  percentOf,
  TARGET_GUIDANCE,
  targetFromSlug,
  targetPath,
  targetSlug,
  UPTIME_TARGETS,
} from "./uptime-targets";

describe("uptime target list", () => {
  it("parses every target, lowest first, and matches the calculator's preset chips", () => {
    const percents = UPTIME_TARGETS.map((value) => {
      const parsed = parseTarget(value);
      if ("error" in parsed) throw new Error(parsed.error);
      return parsed.percent;
    });
    expect([...percents].sort((a, b) => a - b)).toEqual(percents);
    expect([...UPTIME_TARGETS]).toEqual(TARGET_PRESETS);
  });

  it("gives each target a unique slug that maps back to it", () => {
    const slugs = UPTIME_TARGETS.map(targetSlug);
    expect(new Set(slugs).size).toBe(slugs.length);
    for (const slug of slugs) expect(slug).toMatch(/^\d+(?:-\d+)?$/);
    for (const value of UPTIME_TARGETS) expect(targetFromSlug(targetSlug(value))).toBe(value);
    expect(targetSlug("99.95")).toBe("99-95");
    expect(targetPath("99.9")).toBe("/tools/uptime-error-budget-calculator/99-9");
    expect(targetFromSlug("99.9")).toBeUndefined();
    expect(targetFromSlug("98")).toBeUndefined();
  });

  it("has guidance for every target", () => {
    expect(Object.keys(TARGET_GUIDANCE).sort()).toEqual([...UPTIME_TARGETS].sort());
  });

  it("links to the calculator with the share-link hash it reads", () => {
    const href = calculatorHref("99.95");
    expect(href).toBe("/tools/uptime-error-budget-calculator#t=99.95");
    expect(decodeHash(href.slice(href.indexOf("#"))).get("t")).toBe("99.95");
  });
});

describe("downtime rows", () => {
  it("lists day, week, 28/30/31 days, average month, quarter and year", () => {
    expect(downtimeRows("99.9").map((r) => r.id)).toEqual(REVERSE_PERIODS.map((p) => p.id));
    expect(downtimeRows("99.9").map((r) => r.id)).toEqual(["day", "week", "28d", "month", "avg-month", "31d", "quarter", "year"]);
  });

  it("matches the calculator's figures for 99.9%", () => {
    const text = Object.fromEntries(downtimeRows("99.9").map((r) => [r.id, formatDuration(r.allowed)]));
    expect(text).toEqual({
      day: "1m 26.4s",
      week: "10m 4.8s",
      "28d": "40m 19.2s",
      month: "43m 12s",
      "avg-month": "43m 49.8s",
      "31d": "44m 38.4s",
      quarter: "2h 11m 24s",
      year: "8h 45m 36s",
    });
    expect(downtimeText("99.9", "avg-month")).toBe("43m 49.8s");
  });

  it("gives the well-known monthly figures for the other targets", () => {
    expect(downtimeText("99", "month")).toBe("7h 12m");
    expect(downtimeText("99.5", "month")).toBe("3h 36m");
    expect(downtimeText("99.95", "month")).toBe("21m 36s");
    expect(downtimeText("99.99", "month")).toBe("4m 19.2s");
    expect(downtimeText("99.999", "month")).toBe("25.9s");
    expect(downtimeText("99.999", "year")).toBe("5m 15.4s");
  });
});

describe("burn rates and comparisons", () => {
  it("uses the workbook's thresholds over 30 days", () => {
    const rows = burnRows("99.9");
    expect(rows.map((r) => r.burnRate)).toEqual([14.4, 6, 1]);
    expect(rows.map((r) => percentOf(r.errorRate))).toEqual(["1.44%", "0.6%", "0.1%"]);
    expect(rows.map((r) => percentOf(r.budgetConsumed))).toEqual(["2%", "5%", "10%"]);
    for (const value of UPTIME_TARGETS) for (const r of burnRows(value)) expect(r.reachable, value).toBe(true);
  });

  it("names neighbours and the downtime ratio between them", () => {
    expect(neighbours("99")).toEqual({ lower: undefined, higher: "99.5" });
    expect(neighbours("99.9")).toEqual({ lower: "99.5", higher: "99.95" });
    expect(neighbours("99.999")).toEqual({ lower: "99.99", higher: undefined });
    expect(downtimeRatio("99.9", "99.95")).toBe(2);
    expect(downtimeRatio("99.5", "99.9")).toBe(5);
    expect(downtimeRatio("99.99", "99.999")).toBe(10);
    expect(fractionWord(2)).toBe("half the downtime");
    expect(fractionWord(10)).toBe("a tenth of the downtime");
  });

  it("counts the nines", () => {
    expect(ninesLabel("99.9")).toBe("3 nines");
    expect(ninesLabel("99.95")).toBe("3.3 nines");
  });
});
