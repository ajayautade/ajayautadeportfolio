import { describe, expect, it } from "vitest";
import {
  type Cidr6,
  describeCidr6,
  formatCidr6,
  groupDigits,
  looksLikeIpv6,
  parseCidr6,
  parseIp6,
  powerText,
  splitCidr6,
  subnetList6,
  toIp6,
  toIp6Full,
} from "./cidr6";

function parsed(input: string): Cidr6 {
  const result = parseCidr6(input);
  if ("error" in result) throw new Error(`expected ${input} to parse: ${result.error}`);
  return result;
}

/** Parse then print: the RFC 5952 canonical form. */
const canonical = (text: string) => {
  const n = parseIp6(text);
  if (n === null) throw new Error(`expected ${text} to parse`);
  return toIp6(n);
};

describe("parseIp6 and toIp6", () => {
  it.each([
    ["2001:0db8:0000:0000:0000:0000:0000:0001", "2001:db8::1"],
    ["2001:DB8::1", "2001:db8::1"],
    ["2001:db8:0:0:1:0:0:1", "2001:db8::1:0:0:1"], // first of two equal runs (RFC 5952 4.2.3)
    ["2001:db8:0:0:0:1:0:0", "2001:db8::1:0:0"], // longest run wins
    ["2001:db8:0:1:1:1:1:1", "2001:db8:0:1:1:1:1:1"], // a single zero group is not compressed (4.2.2)
    ["0:0:0:0:0:0:0:0", "::"],
    ["::1", "::1"],
    ["1::", "1::"],
    ["fe80::0001", "fe80::1"],
    ["::ffff:192.0.2.1", "::ffff:192.0.2.1"],
    ["::ffff:c000:0201", "::ffff:192.0.2.1"],
    ["0:0:0:0:0:ffff:192.0.2.1", "::ffff:192.0.2.1"],
    ["64:ff9b::192.0.2.33", "64:ff9b::192.0.2.33"],
    ["64:ff9b:0:0:0:0:c000:221", "64:ff9b::192.0.2.33"],
    ["2001:db8::192.0.2.1", "2001:db8::c000:201"], // not a well-known prefix, so hex
    ["ffff:ffff:ffff:ffff:ffff:ffff:ffff:ffff", "ffff:ffff:ffff:ffff:ffff:ffff:ffff:ffff"],
  ])("%s → %s", (input, output) => {
    expect(canonical(input)).toBe(output);
  });

  it("round-trips canonical text", () => {
    for (const text of ["2001:db8::", "2001:db8:1234:1a00::", "fd00:1:2:3::4", "::ffff:10.0.0.1", "ff02::1:ff00:1"]) {
      expect(canonical(text)).toBe(text);
    }
  });

  it.each([
    "",
    "2001:db8",
    "1:2:3:4:5:6:7:8:9",
    "1:2:3:4:5:6:7::8", // "::" must stand for at least one group
    "2001::db8::1",
    "2001:db8::12345",
    "2001:db8::g",
    "::ffff:256.0.0.1",
    "::ffff:1.2.3",
    "1.2.3.4::",
    "2001:db8:::1",
  ])("rejects %j", (input) => {
    expect(parseIp6(input)).toBeNull();
  });

  it("writes every group out in full", () => {
    expect(toIp6Full(parseIp6("2001:db8::1")!)).toBe("2001:0db8:0000:0000:0000:0000:0000:0001");
  });
});

describe("parseCidr6", () => {
  it("parses a block and rejects bad input", () => {
    expect(parseCidr6("2001:db8::/32")).toEqual({ ip: parseIp6("2001:db8::"), prefix: 32 });
    expect(parseCidr6(" 2001:db8::1 / 64 ")).toMatchObject({ prefix: 64 });
    expect(parseCidr6("2001:db8::")).toEqual({ error: expect.stringContaining("CIDR form") });
    expect(parseCidr6("2001:db8::/129")).toEqual({ error: expect.stringContaining("between 0 and 128") });
    expect(parseCidr6("fe80::1%eth0/64")).toEqual({ error: expect.stringContaining("zone index") });
    expect(parseCidr6("2001:zz8::/32")).toEqual({ error: expect.stringContaining("not a valid IPv6") });
  });

  it("tells IPv6 from IPv4 input", () => {
    expect(looksLikeIpv6("2001:db8::/32")).toBe(true);
    expect(looksLikeIpv6("10.0.0.0/16")).toBe(false);
  });
});

describe("describeCidr6", () => {
  it("describes a /56 with host bits set", () => {
    const info = describeCidr6(parsed("2001:DB8:1234:1A42::5/56"));
    expect(info).toMatchObject({
      cidr: "2001:db8:1234:1a00::/56",
      network: "2001:db8:1234:1a00::",
      expanded: "2001:0db8:1234:1a00:0000:0000:0000:0000",
      first: "2001:db8:1234:1a00::",
      last: "2001:db8:1234:1aff:ffff:ffff:ffff:ffff",
      hostBits: 72,
      totalText: "2^72 = 4,722,366,482,869,645,213,696",
      slash64s: "256",
      awsUsable: "2^72 − 5 = 4,722,366,482,869,645,213,691", // AWS subnets may be /44 to /64 in steps of 4
      scope: "Documentation (RFC 3849)",
    });
  });

  it("counts a /64 and its AWS reserved addresses; other sizes have none", () => {
    const info = describeCidr6(parsed("2600:1f18:abcd:ef01::/64"));
    expect(info.totalText).toBe("2^64 = 18,446,744,073,709,551,616");
    expect(info.slash64s).toBe("1");
    expect(info.awsUsable).toBe("2^64 − 5 = 18,446,744,073,709,551,611");
    expect(info.scope).toBe("Global unicast");
    expect(describeCidr6(parsed("2600:1f18::/62")).awsUsable).toBeNull();
    expect(describeCidr6(parsed("2600:1f18::/40")).awsUsable).toBeNull();
    expect(describeCidr6(parsed("2600:1f18::/80")).awsUsable).toBeNull();
  });

  it("handles the extremes", () => {
    expect(describeCidr6(parsed("::/0"))).toMatchObject({
      cidr: "::/0",
      last: "ffff:ffff:ffff:ffff:ffff:ffff:ffff:ffff",
      totalText: "2^128 = 340,282,366,920,938,463,463,374,607,431,768,211,456",
      scope: "Mixed: includes special-purpose ranges",
    });
    expect(describeCidr6(parsed("2001:db8::1/128"))).toMatchObject({
      cidr: "2001:db8::1/128",
      first: "2001:db8::1",
      last: "2001:db8::1",
      totalText: "1",
      slash64s: null,
    });
  });

  it.each([
    ["::1/128", "Loopback (RFC 4291)"],
    ["::/128", "Unspecified address (RFC 4291)"],
    ["fe80::/64", "Link-local unicast (RFC 4291)"],
    ["fd12:3456:789a::/48", "Unique local (RFC 4193)"],
    ["fc00::/7", "Unique local (RFC 4193)"],
    ["2001:db8:abcd::/48", "Documentation (RFC 3849)"],
    ["3fff:1::/32", "Documentation (RFC 9637)"],
    ["ff02::1/128", "Multicast (RFC 4291)"],
    ["64:ff9b::/96", "NAT64 well-known prefix (RFC 6052)"],
    ["64:ff9b:1::/48", "Local-use IPv4/IPv6 translation (RFC 8215)"],
    ["::ffff:0:0/96", "IPv4-mapped (RFC 4291)"],
    ["2002:c000:0201::/48", "6to4 (RFC 3056)"],
    ["2001::/32", "Teredo (RFC 4380)"],
    ["2001:2::/48", "Benchmarking (RFC 5180)"],
    ["2001:100::/24", "IETF protocol assignments (RFC 2928)"],
    ["100::/64", "Discard-only (RFC 6666)"],
    ["fec0::/10", "Site-local, deprecated (RFC 3879)"],
    ["2a00:1450::/32", "Global unicast"],
    ["6000::/3", "Reserved by IETF (outside 2000::/3)"],
    ["2000::/3", "Mixed: includes special-purpose ranges"],
  ])("%s is %s", (cidr, scope) => {
    expect(describeCidr6(parsed(cidr)).scope).toBe(scope);
  });

  it("keeps hex form for the IPv4-mapped block itself but mixed form for addresses in it", () => {
    expect(describeCidr6(parsed("::ffff:0:0/96")).cidr).toBe("::ffff:0:0/96");
    expect(describeCidr6(parsed("::ffff:192.0.2.0/120"))).toMatchObject({
      cidr: "::ffff:192.0.2.0/120",
      last: "::ffff:192.0.2.255",
    });
  });
});

describe("splitCidr6", () => {
  it("splits a /56 into 256 /64s and caps the rows", () => {
    const { count, subnets } = splitCidr6(parsed("2001:db8:1234:1a00::/56"), 64);
    expect(count).toBe(BigInt(256));
    expect(subnets).toHaveLength(64);
    expect(subnets[0]).toEqual({
      cidr: "2001:db8:1234:1a00::/64",
      first: "2001:db8:1234:1a00::",
      last: "2001:db8:1234:1a00:ffff:ffff:ffff:ffff",
    });
    expect(subnets[1].cidr).toBe("2001:db8:1234:1a01::/64");
    expect(subnets[63].cidr).toBe("2001:db8:1234:1a3f::/64");
  });

  it("lists every subnet when there are few", () => {
    const { count, subnets } = splitCidr6(parsed("2001:db8::/32"), 34);
    expect(count).toBe(BigInt(4));
    expect(subnets.map((s) => s.cidr)).toEqual(["2001:db8::/34", "2001:db8:4000::/34", "2001:db8:8000::/34", "2001:db8:c000::/34"]);
  });

  it("copies up to a limit and reports when capped", () => {
    expect(subnetList6(parsed("2001:db8::/48"), 64, 4096)).toMatchObject({ capped: true });
    expect(subnetList6(parsed("2001:db8::/48"), 64, 4096).cidrs).toHaveLength(4096);
    expect(subnetList6(parsed("2001:db8::/56"), 64, 4096)).toMatchObject({ capped: false });
  });

  it("formats big counts", () => {
    expect(groupDigits(BigInt(65536))).toBe("65,536");
    expect(powerText(8)).toBe("256");
    expect(powerText(16)).toBe("2^16 = 65,536");
    expect(formatCidr6(parsed("::ffff:10.0.0.0/104"))).toBe("::ffff:10.0.0.0/104");
  });
});
