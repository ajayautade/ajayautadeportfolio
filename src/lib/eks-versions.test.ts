import { describe, expect, it } from "vitest";
import { regions, unitPrices } from "./aws-cost";
import {
  CALENDAR_CHECKED,
  daysBetween,
  eksVersions,
  EXTENDED_HOURLY,
  EXTRA_HOURLY,
  formatDate,
  getVersion,
  MAX_SKEW,
  minorOf,
  oldestInStandard,
  oldestSupported,
  parseClusters,
  phaseOn,
  STANDARD_HOURLY,
  supportCost,
  upgradePath,
  utcToday,
} from "./eks-versions";

const addMonths = (iso: string, months: number) => {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() + months);
  return d.toISOString().slice(0, 10);
};
const v = (version: string) => getVersion(version)!;

describe("EKS release calendar", () => {
  it("has real, ordered dates for every version", () => {
    for (const row of eksVersions) {
      for (const date of [row.released, row.standardEnds, row.extendedEnds])
        expect(new Date(`${date}T00:00:00Z`).toISOString().slice(0, 10), row.version).toBe(date);
      expect(row.released < row.standardEnds, row.version).toBe(true);
      expect(row.standardEnds < row.extendedEnds, row.version).toBe(true);
    }
  });

  it("follows AWS's 14 months of standard and 12 of extended support", () => {
    for (const row of eksVersions) {
      expect(row.standardEnds, row.version).toBe(addMonths(row.released, 14));
      expect(row.extendedEnds, row.version).toBe(addMonths(row.standardEnds, 12));
    }
  });

  it("lists consecutive minor versions, newest first, with later dates for newer versions", () => {
    for (let i = 1; i < eksVersions.length; i++) {
      const [newer, older] = [eksVersions[i - 1], eksVersions[i]];
      expect(minorOf(newer.version)).toBe(minorOf(older.version) + 1);
      for (const key of ["released", "standardEnds", "extendedEnds"] as const)
        expect(newer[key] > older[key], `${newer.version} ${key}`).toBe(true);
    }
  });

  it("matched the versions AWS listed as standard and extended on the checked date", () => {
    const inPhase = (phase: string) => eksVersions.filter((row) => phaseOn(row, CALENDAR_CHECKED) === phase).map((row) => row.version);
    expect(inPhase("standard")).toEqual(["1.37", "1.36", "1.35"]);
    expect(inPhase("extended")).toEqual(["1.34", "1.33", "1.32"]);
  });
});

describe("dates", () => {
  it("uses the UTC date and counts whole days", () => {
    expect(utcToday(new Date("2026-12-01T23:30:00-05:00"))).toBe("2026-12-02");
    expect(daysBetween("2026-12-22", "2027-03-27")).toBe(95);
    expect(daysBetween("2026-12-22", "2026-12-02")).toBe(-20);
    expect(formatDate("2027-03-27")).toBe("27 March 2027");
  });

  it("changes phase on the day support ends, not the day after", () => {
    expect(phaseOn(v("1.34"), "2026-12-01")).toBe("standard");
    expect(phaseOn(v("1.34"), "2026-12-02")).toBe("extended");
    expect(phaseOn(v("1.34"), "2027-12-01")).toBe("extended");
    expect(phaseOn(v("1.34"), "2027-12-02")).toBe("ended");
  });
});

describe("cost", () => {
  it("has the same cluster prices in every region, so the tool needs no region", () => {
    for (const { id } of regions) {
      expect(unitPrices[id].eksStandard, id).toBe(STANDARD_HOURLY);
      expect(unitPrices[id].eksExtended, id).toBe(EXTENDED_HOURLY);
    }
    expect(EXTRA_HOURLY).toBe(0.5);
  });

  it("prices a version in extended support from today to its end date", () => {
    const cost = supportCost(v("1.34"), 2, "EXTENDED", "2026-12-22");
    expect(cost.phase).toBe("extended");
    expect(cost.monthlyNow).toBeCloseTo(876, 6);
    expect(cost.extraMonthly).toBeCloseTo(730, 6);
    expect(cost.extendedDaysLeft).toBe(345);
    expect(cost.extraUntilEnd).toBeCloseTo(345 * 24 * 0.5 * 2, 6);
  });

  it("counts the whole extended year for a version still in standard support", () => {
    const cost = supportCost(v("1.37"), 1, "EXTENDED", "2026-12-22");
    expect(cost.phase).toBe("standard");
    expect(cost.monthlyNow).toBeCloseTo(73, 6);
    expect(cost.extendedDaysLeft).toBe(366); // 2028 is a leap year
    expect(cost.extraUntilEnd).toBeCloseTo(4392, 6);
  });

  it("charges nothing extra under the STANDARD policy", () => {
    for (const row of eksVersions) {
      const cost = supportCost(row, 3, "STANDARD", "2026-12-22");
      expect(cost.monthlyNow).toBeCloseTo(219, 6);
      expect(cost.extraMonthly).toBe(0);
      expect(cost.extraUntilEnd).toBe(0);
    }
  });

  it("never reports a negative remainder after the end", () => {
    const cost = supportCost(v("1.32"), 1, "EXTENDED", "2027-06-01");
    expect(cost.phase).toBe("ended");
    expect(cost.extendedDaysLeft).toBe(0);
    expect(cost.extraUntilEnd).toBe(0);
  });

  it("accepts whole cluster counts only", () => {
    expect(parseClusters(" 12 ")).toEqual({ clusters: 12 });
    for (const bad of ["", "0", "-1", "1.5", "abc", "1e2", "1001"]) expect(parseClusters(bad), bad).toHaveProperty("error");
  });
});

describe("where EKS moves a cluster", () => {
  it("finds the oldest supported versions for a date", () => {
    expect(oldestInStandard("2026-12-22")?.version).toBe("1.35");
    expect(oldestSupported("2026-12-22")?.version).toBe("1.32");
    expect(oldestSupported("2027-03-23")?.version).toBe("1.33");
    expect(oldestInStandard("2030-01-01")).toBeUndefined();
  });
});

describe("upgrade path", () => {
  it("moves the control plane one minor version at a time and the nodes at the end", () => {
    expect(upgradePath("1.35", "1.37")).toEqual([
      { kind: "control-plane", from: "1.35", to: "1.36", nodesBehind: 1 },
      { kind: "control-plane", from: "1.36", to: "1.37", nodesBehind: 2 },
      { kind: "nodes", from: "1.35", to: "1.37", required: false },
    ]);
  });

  it("forces a node upgrade before nodes would fall more than three versions behind", () => {
    const path = upgradePath("1.32", "1.37");
    expect(path.map((s) => `${s.kind} ${s.to}`)).toEqual([
      "control-plane 1.33",
      "control-plane 1.34",
      "control-plane 1.35",
      "nodes 1.35",
      "control-plane 1.36",
      "control-plane 1.37",
      "nodes 1.37",
    ]);
    expect(upgradePath("1.34", "1.35", 3)[0]).toEqual({ kind: "nodes", from: "1.31", to: "1.34", required: true });
  });

  it("never exceeds the skew limit, whatever the start", () => {
    for (let from = 32; from <= 37; from++)
      for (let to = from; to <= 37; to++)
        for (let lag = 0; lag <= MAX_SKEW; lag++)
          for (const step of upgradePath(`1.${from}`, `1.${to}`, lag))
            if (step.kind === "control-plane") expect(step.nodesBehind).toBeLessThanOrEqual(MAX_SKEW);
  });

  it("is empty when there is nothing to do, and still catches up lagging nodes", () => {
    expect(upgradePath("1.37", "1.37")).toEqual([]);
    expect(upgradePath("1.37", "1.37", 1)).toEqual([{ kind: "nodes", from: "1.36", to: "1.37", required: false }]);
  });
});
