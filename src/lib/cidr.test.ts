import { describe, expect, it } from "vitest";
import { type Cidr, COPY_LIMIT, describeCidr, parseCidr, splitCidr, subnetList, toIp } from "./cidr";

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
