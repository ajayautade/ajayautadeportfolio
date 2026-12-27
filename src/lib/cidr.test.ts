import { describe, expect, it } from "vitest";
import {
  type Cidr,
  checkOverlaps,
  COPY_LIMIT,
  describeCidr,
  readBlock,
  parseCidr,
  parseCidrList,
  planVpc,
  prefixForHosts,
  rangeToCidrs,
  splitCidr,
  subnetList,
  toIp,
  usableFor,
  type VpcPlan,
  type VpcPlanInput,
} from "./cidr";

function parsed(input: string): Cidr {
  const result = parseCidr(input);
  if ("error" in result) throw new Error(`expected ${input} to parse: ${result.error}`);
  return result;
}

const info = (input: string) => describeCidr(parsed(input));

describe("parseCidr", () => {
  it("parses a valid block into an unsigned address and prefix", () => {
    expect(parseCidr("10.0.0.0/16")).toEqual({ ip: 0x0a000000, prefix: 16 });
    // Top bit set must stay positive (unsigned 32-bit).
    expect(parseCidr("255.255.255.255/32")).toEqual({ ip: 0xffffffff, prefix: 32 });
  });

  it("tolerates surrounding and inner whitespace", () => {
    expect(parseCidr("  192.168.1.0 / 24  ")).toEqual({ ip: 0xc0a80100, prefix: 24 });
  });

  it.each([
    ["10.0.0.0", "no prefix"],
    ["10.0.0/8", "three octets"],
    ["abc", "not an address"],
    ["", "empty"],
    ["10.0.0.0/", "empty prefix"],
    ["10.0.0.0/123", "three-digit prefix"],
    ["1.2.3.4.5/8", "five octets"],
  ])("rejects %s (%s) with the format hint", (input) => {
    expect(parseCidr(input)).toEqual({ error: expect.stringContaining("CIDR form") });
  });

  it("rejects an octet above 255", () => {
    expect(parseCidr("256.0.0.1/8")).toEqual({ error: expect.stringContaining("between 0 and 255") });
  });

  it("rejects a prefix above 32", () => {
    expect(parseCidr("10.0.0.0/33")).toEqual({ error: expect.stringContaining("between 0 and 32") });
  });
});

describe("toIp", () => {
  it("formats unsigned 32-bit numbers as dotted quads", () => {
    expect(toIp(0)).toBe("0.0.0.0");
    expect(toIp(0xffffffff)).toBe("255.255.255.255");
    expect(toIp(0xc0a8010a)).toBe("192.168.1.10");
  });
});

describe("describeCidr", () => {
  it("describes a /16 VPC block", () => {
    expect(info("10.0.0.0/16")).toEqual({
      cidr: "10.0.0.0/16",
      network: "10.0.0.0",
      broadcast: "10.0.255.255",
      netmask: "255.255.0.0",
      wildcard: "0.0.255.255",
      firstHost: "10.0.0.1",
      lastHost: "10.0.255.254",
      total: 65536,
      usable: 65534,
      awsUsable: 65531,
      scope: "Private (RFC 1918)",
    });
  });

  it("normalises an address with host bits set to its network", () => {
    const r = info("192.168.1.77/24");
    expect(r.cidr).toBe("192.168.1.0/24");
    expect(r.network).toBe("192.168.1.0");
    expect(r.broadcast).toBe("192.168.1.255");
    expect(r.firstHost).toBe("192.168.1.1");
    expect(r.lastHost).toBe("192.168.1.254");
    expect(r.usable).toBe(254);
  });

  it("handles a non-octet-aligned prefix", () => {
    const r = info("172.16.5.130/26");
    expect(r.network).toBe("172.16.5.128");
    expect(r.broadcast).toBe("172.16.5.191");
    expect(r.netmask).toBe("255.255.255.192");
    expect(r.wildcard).toBe("0.0.0.63");
    expect(r.total).toBe(64);
    expect(r.usable).toBe(62);
    expect(r.awsUsable).toBe(59);
  });

  it("counts AWS usable addresses (5 reserved) only for /16 to /28", () => {
    expect(info("10.0.0.0/28").awsUsable).toBe(11);
    expect(info("10.0.0.0/16").awsUsable).toBe(65531);
    expect(info("10.0.0.0/29").awsUsable).toBeNull();
    expect(info("10.0.0.0/15").awsUsable).toBeNull();
  });

  it("treats /31 as a point-to-point pair with both addresses usable", () => {
    const r = info("10.0.0.0/31");
    expect(r.total).toBe(2);
    expect(r.usable).toBe(2);
    expect(r.firstHost).toBe("10.0.0.0");
    expect(r.lastHost).toBe("10.0.0.1");
    expect(r.broadcast).toBe("10.0.0.1");
    expect(r.awsUsable).toBeNull();
  });

  it("treats /32 as a single host", () => {
    const r = info("8.8.8.8/32");
    expect(r.total).toBe(1);
    expect(r.usable).toBe(1);
    expect(r.network).toBe("8.8.8.8");
    expect(r.firstHost).toBe("8.8.8.8");
    expect(r.lastHost).toBe("8.8.8.8");
    expect(r.netmask).toBe("255.255.255.255");
    expect(r.wildcard).toBe("0.0.0.0");
  });

  it("handles /0, the whole address space", () => {
    const r = info("1.2.3.4/0");
    expect(r.cidr).toBe("0.0.0.0/0");
    expect(r.netmask).toBe("0.0.0.0");
    expect(r.broadcast).toBe("255.255.255.255");
    expect(r.total).toBe(2 ** 32);
    expect(r.usable).toBe(2 ** 32 - 2);
  });

  it.each([
    ["10.1.0.0/16", "Private (RFC 1918)"],
    ["172.31.0.0/16", "Private (RFC 1918)"],
    ["172.32.0.0/16", "Public"],
    ["192.168.0.0/24", "Private (RFC 1918)"],
    ["100.64.0.0/10", "Shared address space (RFC 6598, carrier-grade NAT)"],
    ["127.0.0.1/32", "Loopback"],
    ["169.254.169.254/32", "Link-local"],
    ["224.0.0.0/4", "Multicast"],
    ["8.8.8.0/24", "Public"],
  ])("classifies %s as %s", (cidr, scope) => {
    expect(info(cidr).scope).toBe(scope);
  });

  // Regression test, fixed 2026-12-09. Was: documentation, benchmarking, reserved and other special-purpose ranges from
  // the IANA IPv4 special-purpose registry were reported as "Public".
  it.each([
    ["192.0.2.0/24", "Documentation (TEST-NET-1, RFC 5737)"],
    ["198.51.100.0/24", "Documentation (TEST-NET-2, RFC 5737)"],
    ["203.0.113.7/32", "Documentation (TEST-NET-3, RFC 5737)"],
    ["100.100.0.0/16", "Shared address space (RFC 6598, carrier-grade NAT)"],
    ["169.254.0.0/16", "Link-local"],
    ["198.18.0.0/15", "Benchmarking (RFC 2544)"],
    ["198.19.255.0/24", "Benchmarking (RFC 2544)"],
    ["192.0.0.0/24", "IETF protocol assignments (RFC 6890)"],
    ["240.0.0.0/4", "Reserved (RFC 1112)"],
    ["250.1.0.0/16", "Reserved (RFC 1112)"],
    ["255.255.255.255/32", "Limited broadcast (RFC 919)"],
    ["0.0.0.0/8", "This network (RFC 791)"],
    ["127.0.0.0/8", "Loopback"],
    ["239.1.0.0/16", "Multicast"],
    ["198.20.0.0/16", "Public"],
    ["192.0.3.0/24", "Public"],
  ])("classifies special-purpose %s as %s", (cidr, scope) => {
    expect(info(cidr).scope).toBe(scope);
  });

  it("does not give a block the label of a smaller special range inside it", () => {
    expect(info("0.0.0.0/0").scope).toBe("Mixed: includes special-purpose ranges");
    expect(info("192.0.0.0/16").scope).toBe("Mixed: includes special-purpose ranges");
    expect(info("172.0.0.0/8").scope).toBe("Mixed: includes special-purpose ranges");
  });
});

describe("splitCidr", () => {
  it("splits a /16 into four /18 subnets", () => {
    const { count, subnets } = splitCidr(parsed("10.0.0.0/16"), 18);
    expect(count).toBe(4);
    expect(subnets.map((s) => s.cidr)).toEqual(["10.0.0.0/18", "10.0.64.0/18", "10.0.128.0/18", "10.0.192.0/18"]);
    expect(subnets[1]).toEqual({ cidr: "10.0.64.0/18", first: "10.0.64.1", last: "10.0.127.254", usable: 16382 });
  });

  it("starts from the network address when the input has host bits set", () => {
    const { subnets } = splitCidr(parsed("10.0.5.9/16"), 17);
    expect(subnets.map((s) => s.cidr)).toEqual(["10.0.0.0/17", "10.0.128.0/17"]);
  });

  it("returns the full count but lists at most 64 subnets by default", () => {
    const { count, subnets } = splitCidr(parsed("10.0.0.0/16"), 24);
    expect(count).toBe(256);
    expect(subnets).toHaveLength(64);
    expect(subnets[63].cidr).toBe("10.0.63.0/24");
  });

  it("honours a custom limit", () => {
    const { count, subnets } = splitCidr(parsed("10.0.0.0/16"), 24, 3);
    expect(count).toBe(256);
    expect(subnets.map((s) => s.cidr)).toEqual(["10.0.0.0/24", "10.0.1.0/24", "10.0.2.0/24"]);
  });

  // Regression test, fixed 2026-12-09. Was: "Copy list" copied only the 64 subnets shown in the table.
  it("lists every subnet for copying, up to COPY_LIMIT", () => {
    const all = subnetList(parsed("10.0.0.0/16"), 24);
    expect(all.capped).toBe(false);
    expect(all.cidrs).toHaveLength(256);
    expect(all.cidrs[255]).toBe("10.0.255.0/24");

    const capped = subnetList(parsed("10.0.0.0/8"), 24);
    expect(capped.capped).toBe(true);
    expect(capped.cidrs).toHaveLength(COPY_LIMIT);
    expect(COPY_LIMIT).toBe(4096);
  });

  it("splits into /32 single hosts", () => {
    const { count, subnets } = splitCidr(parsed("192.168.0.0/30"), 32);
    expect(count).toBe(4);
    expect(subnets.map((s) => s.cidr)).toEqual(["192.168.0.0/32", "192.168.0.1/32", "192.168.0.2/32", "192.168.0.3/32"]);
    expect(subnets.every((s) => s.usable === 1 && s.first === s.last)).toBe(true);
  });

  it("splits at the top of the address space without overflowing", () => {
    const { subnets } = splitCidr(parsed("255.255.255.0/24"), 25);
    expect(subnets.map((s) => s.cidr)).toEqual(["255.255.255.0/25", "255.255.255.128/25"]);
    expect(subnets[1].last).toBe("255.255.255.254");
  });
});

describe("rangeToCidrs", () => {
  it("covers a range with the fewest aligned blocks", () => {
    const start = parsed("10.0.144.0/32").ip;
    const end = parsed("10.0.255.255/32").ip;
    expect(rangeToCidrs(start, end)).toEqual(["10.0.144.0/20", "10.0.160.0/19", "10.0.192.0/18"]);
  });

  it("handles single addresses and the whole space", () => {
    expect(rangeToCidrs(5, 5)).toEqual(["0.0.0.5/32"]);
    expect(rangeToCidrs(0, 0xffffffff)).toEqual(["0.0.0.0/0"]);
  });
});

const basePlan: VpcPlanInput = {
  vpc: "10.0.0.0/16",
  azs: 3,
  tiers: ["public", "private", "database"],
  sizing: "auto",
  prefixes: { public: 24, private: 20, database: 24 },
  name: "main",
};

function plan(overrides: Partial<VpcPlanInput> = {}): VpcPlan {
  const result = planVpc({ ...basePlan, ...overrides });
  if ("error" in result) throw new Error(`expected a plan: ${result.error}`);
  return result;
}

const planError = (overrides: Partial<VpcPlanInput>) => {
  const result = planVpc({ ...basePlan, ...overrides });
  return "error" in result ? result.error : null;
};

describe("planVpc", () => {
  it("gives every subnet the same largest size in automatic mode", () => {
    const result = plan();
    expect(result.subnets.map((s) => `${s.name} ${s.cidr}`)).toEqual([
      "public-1 10.0.0.0/20",
      "public-2 10.0.16.0/20",
      "public-3 10.0.32.0/20",
      "private-1 10.0.48.0/20",
      "private-2 10.0.64.0/20",
      "private-3 10.0.80.0/20",
      "database-1 10.0.96.0/20",
      "database-2 10.0.112.0/20",
      "database-3 10.0.128.0/20",
    ]);
    expect(result.subnets.every((s) => s.total === 4096 && s.usable === 4091)).toBe(true);
    expect(result.subnets[0]).toMatchObject({ az: 0, tier: "public", firstUsable: "10.0.0.4", lastUsable: "10.0.15.254" });
    expect(result.spare).toEqual(["10.0.144.0/20", "10.0.160.0/19", "10.0.192.0/18"]);
    expect(result.spareAddresses).toBe(65536 - 9 * 4096);
    expect(result.warnings).toEqual([]);
    expect(result.normalisedFrom).toBeNull();
  });

  it("places larger subnets first so every block stays aligned", () => {
    const result = plan({ azs: 2, sizing: "custom" });
    expect(result.subnets.map((s) => `${s.name} ${s.cidr}`)).toEqual([
      "public-1 10.0.32.0/24",
      "public-2 10.0.33.0/24",
      "private-1 10.0.0.0/20",
      "private-2 10.0.16.0/20",
      "database-1 10.0.34.0/24",
      "database-2 10.0.35.0/24",
    ]);
    expect(result.spare).toEqual(["10.0.36.0/22", "10.0.40.0/21", "10.0.48.0/20", "10.0.64.0/18", "10.0.128.0/17"]);
    for (const s of result.subnets) {
      const { ip, prefix } = parsed(s.cidr);
      expect(ip % 2 ** (32 - prefix)).toBe(0);
    }
  });

  it("uses only the chosen tiers, in a fixed order", () => {
    const result = plan({ azs: 2, tiers: ["private", "public"] });
    expect(result.subnets.map((s) => s.name)).toEqual(["public-1", "public-2", "private-1", "private-2"]);
    expect(result.subnets[0].cidr).toBe("10.0.0.0/18");
    expect(result.spare).toEqual([]);
  });

  it("fills a whole VPC exactly with no spare space", () => {
    const result = plan({ vpc: "10.0.0.0/24", azs: 4, tiers: ["private"] });
    expect(result.subnets.map((s) => s.cidr)).toEqual(["10.0.0.0/26", "10.0.0.64/26", "10.0.0.128/26", "10.0.0.192/26"]);
    expect(result.spare).toEqual([]);
    expect(result.spareAddresses).toBe(0);
  });

  it("moves a block with host bits set to its network address", () => {
    const result = plan({ vpc: "10.0.5.0/16" });
    expect(result.vpc).toBe("10.0.0.0/16");
    expect(result.normalisedFrom).toBe("10.0.5.0/16");
  });

  it("warns about public ranges and 172.17.0.0/16", () => {
    expect(plan({ vpc: "100.64.0.0/16" }).warnings).toEqual([expect.stringContaining("RFC 1918")]);
    expect(plan({ vpc: "172.17.0.0/16" }).warnings).toEqual([expect.stringContaining("172.17.0.0/16")]);
  });

  it.each([
    [{ vpc: "10.0.0.0/15" }, "between /16 and /28"],
    [{ vpc: "10.0.0.0/29" }, "between /16 and /28"],
    [{ vpc: "nope" }, "CIDR form"],
    [{ vpc: "169.254.0.0/16" }, "link-local"],
    [{ vpc: "127.0.0.0/16" }, "loopback"],
    [{ vpc: "224.0.0.0/16" }, "multicast"],
    [{ azs: 0 }, "between 1 and 6"],
    [{ azs: 7 }, "between 1 and 6"],
    [{ tiers: [] }, "at least one tier"],
    [{ name: "my vpc" }, "letters, digits"],
    [{ vpc: "10.0.0.0/24", azs: 6 }, "18 equal subnets do not fit"],
    [{ vpc: "10.0.0.0/24", sizing: "custom" as const }, "larger than the VPC block"],
    [{ sizing: "custom" as const, prefixes: { public: 29, private: 20, database: 24 } }, "between /16 and /28"],
    [
      {
        vpc: "10.0.0.0/24",
        azs: 2,
        tiers: ["public" as const, "private" as const],
        sizing: "custom" as const,
        prefixes: { public: 25, private: 25, database: 28 },
      },
      "need 512 addresses but a /24 has 256",
    ],
  ])("rejects %o", (overrides, message) => {
    expect(planError(overrides)).toContain(message);
  });

  it("generates Terraform with a for_each over a locals map", () => {
    const tf = plan({ name: "prod" }).terraform;
    expect(tf).toContain('cidr_block           = "10.0.0.0/16"');
    expect(tf).toMatch(/"public-1"\s+= \{ cidr = "10\.0\.0\.0\/20", az = 0, tier = "public" \}/);
    expect(tf).toMatch(/"database-3"\s+= \{ cidr = "10\.0\.128\.0\/20", az = 2, tier = "database" \}/);
    expect(tf).toContain("for_each = local.subnets");
    expect(tf).toContain("availability_zone       = data.aws_availability_zones.available.names[each.value.az]");
    expect(tf).toContain('map_public_ip_on_launch = each.value.tier == "public"');
    expect(tf).toContain('values = ["opt-in-not-required"]');
    expect(tf).toContain('Name = "prod-${each.key}"');
    expect(tf).toContain("# Unallocated, kept for growth: 10.0.144.0/20, 10.0.160.0/19, 10.0.192.0/18");
    expect(tf).not.toContain("aws_route_table");
    expect(tf).not.toContain("ipv6");
  });

  it("leaves IPv6 off unless asked", () => {
    const result = plan();
    expect(result.ipv6).toBe(false);
    expect(result.subnets.every((s) => s.ipv6Index === null)).toBe(true);
  });

  it("numbers each subnet's IPv6 /64 within the VPC's /56 in table order", () => {
    const result = plan({ ipv6: true, azs: 2, sizing: "custom" });
    expect(result.ipv6).toBe(true);
    // Table order (tier, then zone), not address order, so the indices stay stable when IPv4 sizes change.
    expect(result.subnets.map((s) => `${s.name} ${s.ipv6Index}`)).toEqual([
      "public-1 0",
      "public-2 1",
      "private-1 2",
      "private-2 3",
      "database-1 4",
      "database-2 5",
    ]);
  });

  it("generates dual-stack Terraform", () => {
    const tf = plan({ ipv6: true }).terraform;
    expect(tf).toContain("assign_generated_ipv6_cidr_block = true");
    expect(tf).toMatch(/"public-1"\s+= \{ cidr = "10\.0\.0\.0\/20", az = 0, tier = "public", ipv6 = 0 \}/);
    expect(tf).toMatch(/"database-3"\s+= \{ cidr = "10\.0\.128\.0\/20", az = 2, tier = "database", ipv6 = 8 \}/);
    expect(tf).toContain("ipv6_cidr_block                 = cidrsubnet(aws_vpc.main.ipv6_cidr_block, 8, each.value.ipv6)");
    expect(tf).toContain("assign_ipv6_address_on_creation = true");
    expect(tf).not.toContain("egress_only_internet_gateway");
  });
});

describe("usableFor and prefixForHosts", () => {
  it("counts usable addresses per reservation rule", () => {
    expect(usableFor(24, "standard")).toBe(254);
    expect(usableFor(31, "standard")).toBe(2);
    expect(usableFor(32, "standard")).toBe(1);
    expect(usableFor(24, "aws")).toBe(251);
    expect(usableFor(28, "aws")).toBe(11);
  });

  it.each([
    [1, 32, 1],
    [2, 31, 2],
    [3, 29, 6],
    [6, 29, 6],
    [7, 28, 14],
    [100, 25, 126],
    [254, 24, 254],
    [255, 23, 510],
  ])("standard: %i hosts → /%i (%i usable)", (hosts, prefix, usable) => {
    expect(prefixForHosts(hosts, "standard")).toMatchObject({ prefix, usable });
  });

  it.each([
    [1, 28, 11],
    [11, 28, 11],
    [12, 27, 27],
    [251, 24, 251],
    [252, 23, 507],
    [65531, 16, 65531],
  ])("AWS: %i hosts → /%i (%i usable)", (hosts, prefix, usable) => {
    expect(prefixForHosts(hosts, "aws")).toMatchObject({ prefix, usable });
  });

  it("gives the next size up with its mask", () => {
    expect(prefixForHosts(200, "aws")).toEqual({
      prefix: 24,
      total: 256,
      usable: 251,
      netmask: "255.255.255.0",
      next: { prefix: 23, total: 512, usable: 507, netmask: "255.255.254.0" },
    });
  });

  it("has no next size at the largest block", () => {
    expect(prefixForHosts(65531, "aws")).toMatchObject({ next: null });
    expect(prefixForHosts(2 ** 32 - 2, "standard")).toMatchObject({ prefix: 0, next: null });
  });

  it("rejects counts that are not whole, positive or that do not fit", () => {
    expect(prefixForHosts(0, "aws")).toEqual({ error: expect.stringContaining("1 or more") });
    expect(prefixForHosts(1.5, "standard")).toEqual({ error: expect.stringContaining("whole number") });
    expect(prefixForHosts(65532, "aws")).toEqual({ error: expect.stringContaining("65,531") });
    expect(prefixForHosts(2 ** 32 - 1, "standard")).toEqual({ error: expect.stringContaining("at most") });
  });
});

describe("parseCidrList and checkOverlaps", () => {
  const sample = [
    "# comment",
    "prod-vpc 10.0.0.0/16",
    "staging: 10.1.0.0/16",
    "10.0.5.0/24 app",
    "10.0.0.5/16 copy",
    "bad line",
    "192.168.1.10, corp 172.16.0.0/12",
    "",
    "300.1.1.1/8",
  ].join("\n");

  it("reads labels before or after the block, commas, comments and bare addresses", () => {
    const { entries, invalid, capped } = parseCidrList(sample);
    expect(entries.map((e) => [e.line, e.label, e.cidr])).toEqual([
      [2, "prod-vpc", "10.0.0.0/16"],
      [3, "staging", "10.1.0.0/16"],
      [4, "app", "10.0.5.0/24"],
      [5, "copy", "10.0.0.0/16"],
      [7, "", "192.168.1.10/32"],
      [7, "corp", "172.16.0.0/12"],
    ]);
    expect(entries[3]).toMatchObject({ input: "10.0.0.5/16", normalised: true });
    expect(entries[4]).toMatchObject({ input: "192.168.1.10", bareAddress: true, normalised: false });
    expect(invalid).toEqual([
      { line: 6, text: "bad line", error: expect.stringContaining("No IPv4 or IPv6 block") },
      { line: 9, text: "300.1.1.1/8", error: expect.stringContaining("between 0 and 255") },
    ]);
    expect(capped).toBe(false);
  });

  it("reports duplicates and which block contains which", () => {
    const report = checkOverlaps(sample);
    expect(report.duplicates.map(({ a, b }) => [a.label, b.label])).toEqual([["prod-vpc", "copy"]]);
    expect(report.overlaps.map(({ outer, inner }) => [outer.label, inner.label])).toEqual([
      ["prod-vpc", "app"],
      ["copy", "app"],
    ]);
  });

  it("finds containment whichever comes first", () => {
    const report = checkOverlaps("a 10.0.1.0/24\nb 10.0.0.0/8\nc 11.0.0.0/8");
    expect(report.overlaps.map(({ outer, inner }) => [outer.label, inner.label])).toEqual([["b", "a"]]);
    expect(report.duplicates).toEqual([]);
  });

  it("reports nothing for disjoint neighbours", () => {
    const report = checkOverlaps("10.0.0.0/17\n10.0.128.0/17");
    expect(report.overlaps).toEqual([]);
    expect(report.duplicates).toEqual([]);
  });

  it("reads IPv6 blocks with labels, bare addresses and mixed notation", () => {
    const { entries, invalid } = parseCidrList(
      [
        "edge: 2001:db8::/32",
        "2001:DB8:0:1::5/64 app",
        "fe80::1, mapped ::ffff:10.0.0.0/104",
        "lab = fd00::/8",
        "bad 2001:db8::/129",
      ].join("\n"),
    );
    expect(entries.map((e) => [e.line, e.family, e.label, e.cidr])).toEqual([
      [1, 6, "edge", "2001:db8::/32"],
      [2, 6, "app", "2001:db8:0:1::/64"],
      [3, 6, "", "fe80::1/128"],
      [3, 6, "mapped", "::ffff:10.0.0.0/104"],
      [4, 6, "lab", "fd00::/8"],
    ]);
    expect(entries[1]).toMatchObject({ input: "2001:DB8:0:1::5/64", normalised: true });
    expect(entries[2]).toMatchObject({ bareAddress: true, normalised: false });
    expect(invalid).toEqual([{ line: 5, text: "bad 2001:db8::/129", error: expect.stringContaining("0 and 128") }]);
  });

  it("finds IPv6 overlaps and compares only within one family", () => {
    const report = checkOverlaps(
      [
        "vpc-a 2001:db8:1234:1a00::/56",
        "subnet 2001:db8:1234:1a05::/64",
        "vpc-b 2001:db8:1234:1b00::/56",
        "copy 2001:0db8:1234:1a00::/56",
        "v4 10.0.0.0/8",
        "mapped ::ffff:10.0.0.0/104",
        "v4-inner 10.1.0.0/16",
      ].join("\n"),
    );
    expect(report.duplicates.map(({ a, b }) => [a.label, b.label])).toEqual([["vpc-a", "copy"]]);
    expect(report.overlaps.map(({ outer, inner }) => [outer.label, inner.label])).toEqual([
      ["vpc-a", "subnet"],
      ["copy", "subnet"],
      ["v4", "v4-inner"],
    ]);
  });

  it("stops after the item limit", () => {
    const text = Array.from({ length: 501 }, (_, i) => `10.${Math.floor(i / 256)}.${i % 256}.0/24`).join("\n");
    const report = parseCidrList(text);
    expect(report.capped).toBe(true);
    expect(report.entries).toHaveLength(500);
  });
});

describe("readBlock", () => {
  it("reads subnet masks and wildcard masks", () => {
    for (const text of ["10.0.0.0 255.255.0.0", "10.0.0.0/255.255.0.0", "10.0.0.0 mask 255.255.0.0", "10.0.0.0 0.0.255.255"]) expect(readBlock(text), text).toMatchObject({ cidr: { ip: 0x0a000000, prefix: 16 } });
    expect(readBlock("192.168.1.0 255.255.255.0")).toMatchObject({ cidr: { prefix: 24 }, note: "Subnet mask 255.255.255.0 is /24." });
    expect(readBlock("0.0.0.0 0.0.0.0")).toMatchObject({ cidr: { prefix: 0 } });
    expect(readBlock("10.0.0.1 255.255.255.255")).toMatchObject({ cidr: { prefix: 32 } });
    expect(readBlock("10.0.0.0 255.0.255.0")).toEqual({ error: expect.stringContaining("not a subnet mask") });
  });

  it("reads a range, which rangeToCidrs then covers exactly", () => {
    const r = readBlock("10.0.0.1 - 10.0.0.6");
    expect(r).toEqual({ range: { start: 0x0a000001, end: 0x0a000006 } });
    expect(rangeToCidrs(0x0a000001, 0x0a000006)).toEqual(["10.0.0.1/32", "10.0.0.2/31", "10.0.0.4/31", "10.0.0.6/32"]);
    expect(rangeToCidrs(0, 0xffffffff)).toEqual(["0.0.0.0/0"]);
    expect(readBlock("10.0.0.6-10.0.0.1")).toEqual({ error: expect.stringContaining("after the last") });
    expect(readBlock("10.0.0.1-10.0.0.300")).toEqual({ error: expect.stringContaining("between 0 and 255") });
  });

  it("still reads plain CIDR, and says what a bare address lacks", () => {
    expect(readBlock(" 10.0.0.0/16 ")).toEqual({ cidr: { ip: 0x0a000000, prefix: 16 } });
    expect(readBlock("10.0.0.5")).toEqual({ error: expect.stringContaining("10.0.0.5/24") });
    expect(readBlock("x")).toEqual({ error: expect.stringContaining("CIDR form") });
  });
});
