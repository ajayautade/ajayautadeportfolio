import { describe, expect, it } from "vitest";
import {
  type CostInput,
  estimate,
  formatUsd,
  HOURS_PER_MONTH,
  instanceTypes,
  presets,
  publicIpCount,
  switchMode,
  unitPrices,
} from "./aws-cost";

/** The presets the calculator opens with (presets in aws-cost.ts). The EKS one is the setup priced in the EKS cost article. */
const EKS: CostInput = {
  region: "us-east-1",
  mode: "eks",
  instanceType: "t3.medium",
  count: 2,
  volumeGB: 20,
  natGateways: 1,
  natDataGB: 0,
  loadBalancers: 1,
  publicInstances: 0,
  lbZones: 2,
  extendedSupport: false,
};
const EC2: CostInput = {
  region: "us-east-1",
  mode: "ec2",
  instanceType: "t3.small",
  count: 1,
  volumeGB: 20,
  natGateways: 0,
  natDataGB: 0,
  loadBalancers: 0,
  publicInstances: 1,
  lbZones: 2,
  extendedSupport: false,
};

const cents = (n: number) => Math.round(n * 100) / 100;

describe("EKS preset", () => {
  it("totals $197.16 per month in us-east-1, the figure the site publishes", () => {
    const r = estimate(EKS);
    expect(cents(r.total)).toBe(197.16);
    expect(formatUsd(r.total)).toBe("$197.16");
  });

  it("recomputes the total from unit prices × 730 hours", () => {
    // Control plane 0.10 × 730 = 73.00
    // Nodes 0.0416 × 730 × 2 = 60.736
    // gp3 0.08 × 20 GB × 2 = 3.20
    // NAT 0.045 × 730 = 32.85 (no data processed)
    // ALB 0.0225 × 730 = 16.425
    // IPv4 0.005 × 730 × 3 = 10.95
    const expected = 73 + 60.736 + 3.2 + 32.85 + 16.425 + 10.95;
    const r = estimate(EKS);
    expect(r.total).toBeCloseTo(expected, 9);
    expect(r.lines.map((l) => [l.item, l.monthly])).toEqual([
      ["EKS control plane", expect.closeTo(73, 9)],
      ["2 × t3.medium nodes", expect.closeTo(60.736, 9)],
      ["2 × 20 GB gp3", expect.closeTo(3.2, 9)],
      ["1 × NAT gateway, hourly", expect.closeTo(32.85, 9)],
      ["1 × Application Load Balancer, hourly", expect.closeTo(16.425, 9)],
      ["3 × public IPv4 address", expect.closeTo(10.95, 9)],
    ]);
  });

  it("keeps full precision in lines so the total equals their sum", () => {
    const r = estimate(EKS);
    expect(r.lines.find((l) => l.item.includes("t3.medium"))?.monthly).toBeCloseTo(60.736, 9);
    expect(r.total).toBeCloseTo(r.lines.reduce((s, l) => s + l.monthly, 0), 9);
  });

  it("reports the compute share of the bill", () => {
    const r = estimate(EKS);
    expect(r.computeShare).toBeCloseTo(60.736 / 197.161, 9);
    expect(r.instance.name).toBe("t3.medium");
  });

  it("totals $211.33 in Mumbai, matching the article", () => {
    // 73 + 0.0448×730×2 + 0.0912×40 + 0.056×730 + 0.0239×730 + 0.005×730×3
    const r = estimate({ ...EKS, region: "ap-south-1" });
    expect(r.total).toBeCloseTo(73 + 65.408 + 3.648 + 40.88 + 17.447 + 10.95, 9);
    expect(formatUsd(r.total)).toBe("$211.33");
  });

  it("charges $0.60 / hour ($438.00 / month) for the control plane on extended support", () => {
    const r = estimate({ ...EKS, extendedSupport: true });
    const control = r.lines[0];
    expect(control.item).toBe("EKS control plane (extended support)");
    expect(control.unit).toBe("$0.60 / hour");
    expect(control.monthly).toBeCloseTo(438, 9);
    expect(r.total).toBeCloseTo(197.161 + 365, 9);
  });

  it("adds NAT data processing when traffic flows through a NAT gateway", () => {
    const r = estimate({ ...EKS, natDataGB: 100 });
    const line = r.lines.find((l) => l.item.startsWith("NAT data processing"));
    expect(line).toEqual({ item: "NAT data processing, 100 GB", unit: "$0.045 / GB", monthly: expect.closeTo(4.5, 9) });
    expect(r.total).toBeCloseTo(197.161 + 4.5, 9);
  });

  it("ignores NAT data when there are no NAT gateways", () => {
    const r = estimate({ ...EKS, natGateways: 0, natDataGB: 500 });
    expect(r.lines.some((l) => l.item.includes("NAT"))).toBe(false);
  });
});

describe("EC2 preset", () => {
  it("prices one t3.small with a 20 GB disk and one public IP", () => {
    const r = estimate(EC2);
    expect(r.lines.map((l) => [l.item, l.unit])).toEqual([
      ["1 × t3.small", "$0.0208 / hour each"],
      ["1 × 20 GB gp3", "$0.08 / GB-month"],
      ["1 × public IPv4 address", "$0.005 / hour each"],
    ]);
    // 0.0208 × 730 + 0.08 × 20 + 0.005 × 730 = 15.184 + 1.6 + 3.65
    expect(r.total).toBeCloseTo(20.434, 9);
    expect(formatUsd(r.total)).toBe("$20.43");
  });

  it("has no control plane line", () => {
    expect(estimate(EC2).lines.some((l) => l.item.includes("EKS"))).toBe(false);
  });
});

// Regression tests, fixed 2026-12-09. Was: public IPv4 was a number typed by hand ("incl. ALB and NAT"), so after removing the
// NAT gateway and load balancer the estimate still charged for the 3 addresses they had used.
describe("public IPv4 addresses", () => {
  it("counts one per NAT gateway, one per zone of each load balancer, and one per public instance", () => {
    expect(publicIpCount(EKS)).toBe(3); // 1 NAT + 1 ALB × 2 zones, nodes in private subnets
    expect(publicIpCount(EC2)).toBe(1);
    expect(publicIpCount({ ...EKS, natGateways: 3, loadBalancers: 2, lbZones: 3, publicInstances: 1 })).toBe(3 + 6 + 1);
  });

  it("charges nothing when there is no NAT gateway, load balancer or public instance", () => {
    const r = estimate({ ...EKS, natGateways: 0, loadBalancers: 0 });
    expect(r.lines.some((l) => l.item.includes("IPv4"))).toBe(false);
  });

  it("never counts more public instances than instances", () => {
    expect(publicIpCount({ ...EC2, count: 2, publicInstances: 5 })).toBe(2);
  });

  it("keeps the price per address-hour", () => {
    const r = estimate({ ...EC2, publicInstances: 2, count: 2 });
    expect(r.lines.find((l) => l.item.includes("IPv4"))).toEqual({
      item: "2 × public IPv4 address",
      unit: "$0.005 / hour each",
      monthly: expect.closeTo(0.005 * HOURS_PER_MONTH * 2, 9),
    });
  });
});

// Regression tests, fixed 2026-12-09. Was: choosing EKS or EC2 loaded that mode's preset, wiping the instance type, counts and
// everything else the user had entered.
describe("switchMode", () => {
  it("opens with presets equal to the fixtures priced above", () => {
    expect(presets).toEqual({ eks: EKS, ec2: EC2 });
  });

  it("keeps the user's inputs when they changed anything", () => {
    const edited: CostInput = { ...EKS, region: "ap-south-1", instanceType: "m6i.large", count: 4, volumeGB: 50, natDataGB: 200 };
    expect(switchMode(edited, "ec2")).toEqual({ ...edited, mode: "ec2" });
    expect(switchMode({ ...edited, mode: "ec2" }, "eks")).toEqual(edited);
  });

  it("swaps one untouched example for the other, keeping the region", () => {
    expect(switchMode(EKS, "ec2")).toEqual(EC2);
    expect(switchMode({ ...EKS, region: "ap-south-1" }, "ec2")).toEqual({ ...EC2, region: "ap-south-1" });
    expect(switchMode(EC2, "eks")).toEqual(EKS);
  });

  it("does nothing when the mode is unchanged", () => {
    const edited = { ...EKS, count: 9 };
    expect(switchMode(edited, "eks")).toEqual(edited);
  });
});

describe("zero counts and fallbacks", () => {
  it("drops lines that cost nothing", () => {
    const r = estimate({ ...EKS, natGateways: 0, loadBalancers: 0, volumeGB: 0 });
    expect(r.lines.map((l) => l.item)).toEqual(["EKS control plane", "2 × t3.medium nodes"]);
  });

  it("returns an empty bill and a zero compute share when everything is zero", () => {
    const r = estimate({ ...EC2, count: 0 });
    expect(r.lines).toEqual([]);
    expect(r.total).toBe(0);
    expect(r.computeShare).toBe(0);
  });

  it("falls back to t3.medium for an unknown instance type", () => {
    expect(estimate({ ...EC2, instanceType: "x9.huge" }).instance.name).toBe("t3.medium");
  });

  it("scales node cost linearly with the instance count", () => {
    const one = estimate({ ...EC2, instanceType: "m6i.large", publicInstances: 0, volumeGB: 0, count: 1 }).total;
    const five = estimate({ ...EC2, instanceType: "m6i.large", publicInstances: 0, volumeGB: 0, count: 5 }).total;
    expect(one).toBeCloseTo(0.096 * HOURS_PER_MONTH, 9);
    expect(five).toBeCloseTo(one * 5, 9);
  });
});

describe("price tables", () => {
  it("uses 730 hours per month", () => {
    expect(HOURS_PER_MONTH).toBe(730);
  });

  it("has a positive price in every region for every instance type", () => {
    for (const t of instanceTypes) {
      expect(t.hourly["us-east-1"]).toBeGreaterThan(0);
      expect(t.hourly["ap-south-1"]).toBeGreaterThan(0);
    }
    expect(new Set(instanceTypes.map((t) => t.name)).size).toBe(instanceTypes.length);
  });

  it("prices the EKS control plane the same in both regions", () => {
    expect(unitPrices["us-east-1"].eksStandard).toBe(0.1);
    expect(unitPrices["ap-south-1"].eksStandard).toBe(0.1);
  });
});

describe("formatUsd", () => {
  it("rounds to cents with thousands separators", () => {
    expect(formatUsd(0)).toBe("$0.00");
    expect(formatUsd(1234.567)).toBe("$1,234.57");
  });
});
