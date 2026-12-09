/** IPv4 CIDR maths. Addresses are held as unsigned 32-bit numbers. */
export interface Cidr {
  ip: number;
  prefix: number;
}

export interface CidrInfo {
  cidr: string;
  network: string;
  broadcast: string;
  netmask: string;
  wildcard: string;
  firstHost: string;
  lastHost: string;
  total: number;
  usable: number;
  /** Usable in an AWS VPC subnet, where 5 addresses are reserved. Null when the block is outside /16–/28. */
  awsUsable: number | null;
  scope: string;
}

export const toIp = (n: number) => [n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255].join(".");

const maskOf = (prefix: number) => (prefix === 0 ? 0 : (0xffffffff << (32 - prefix)) >>> 0);

export function parseCidr(input: string): Cidr | { error: string } {
  const match = /^\s*(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})\s*\/\s*(\d{1,2})\s*$/.exec(input);
  if (!match) return { error: "Enter an IPv4 block in CIDR form, for example 10.0.0.0/16." };
  const octets = match.slice(1, 5).map(Number);
  const prefix = Number(match[5]);
  if (octets.some((o) => o > 255)) return { error: "Each part of the address must be between 0 and 255." };
  if (prefix > 32) return { error: "The prefix length must be between 0 and 32." };
  const ip = ((octets[0] << 24) | (octets[1] << 16) | (octets[2] << 8) | octets[3]) >>> 0;
  return { ip, prefix };
}

/**
 * Ranges that are not ordinary public unicast space, from the IANA IPv4 special-purpose address registry plus
 * multicast. More specific ranges come first.
 */
const SPECIAL_RANGES: [string, string][] = [
  ["255.255.255.255/32", "Limited broadcast (RFC 919)"],
  ["0.0.0.0/8", "This network (RFC 791)"],
  ["10.0.0.0/8", "Private (RFC 1918)"],
  ["172.16.0.0/12", "Private (RFC 1918)"],
  ["192.168.0.0/16", "Private (RFC 1918)"],
  ["100.64.0.0/10", "Shared address space (RFC 6598, carrier-grade NAT)"],
  ["127.0.0.0/8", "Loopback"],
  ["169.254.0.0/16", "Link-local"],
  ["192.0.0.0/24", "IETF protocol assignments (RFC 6890)"],
  ["192.0.2.0/24", "Documentation (TEST-NET-1, RFC 5737)"],
  ["198.51.100.0/24", "Documentation (TEST-NET-2, RFC 5737)"],
  ["203.0.113.0/24", "Documentation (TEST-NET-3, RFC 5737)"],
  ["198.18.0.0/15", "Benchmarking (RFC 2544)"],
  ["224.0.0.0/4", "Multicast"],
  ["240.0.0.0/4", "Reserved (RFC 1112)"],
];

function scopeOf(network: number, prefix: number): string {
  const ranges = SPECIAL_RANGES.map(([cidr, label]) => ({ ...(parseCidr(cidr) as Cidr), label }));
  // The block sits wholly inside a special range.
  const inside = ranges.find((r) => prefix >= r.prefix && (network & maskOf(r.prefix)) >>> 0 === r.ip);
  if (inside) return inside.label;
  // The block is larger than a special range and contains it, e.g. 0.0.0.0/0.
  if (ranges.some((r) => r.prefix > prefix && (r.ip & maskOf(prefix)) >>> 0 === network)) {
    return "Mixed: includes special-purpose ranges";
  }
  return "Public";
}

export function describeCidr({ ip, prefix }: Cidr): CidrInfo {
  const mask = maskOf(prefix);
  const network = (ip & mask) >>> 0;
  const broadcast = (network | (~mask >>> 0)) >>> 0;
  const total = 2 ** (32 - prefix);
  // /31 has two usable addresses on point-to-point links (RFC 3021); /32 is a single host.
  const usable = prefix >= 31 ? total : total - 2;
  return {
    cidr: `${toIp(network)}/${prefix}`,
    network: toIp(network),
    broadcast: toIp(broadcast),
    netmask: toIp(mask),
    wildcard: toIp(~mask >>> 0),
    firstHost: toIp(prefix >= 31 ? network : network + 1),
    lastHost: toIp(prefix >= 31 ? broadcast : broadcast - 1),
    total,
    usable,
    awsUsable: prefix >= 16 && prefix <= 28 ? total - 5 : null,
    scope: scopeOf(network, prefix),
  };
}

export interface Subnet {
  cidr: string;
  first: string;
  last: string;
  usable: number;
}

/** Most subnets "Copy list" puts on the clipboard. */
export const COPY_LIMIT = 4096;

/** Every subnet's CIDR for copying, up to `limit`; `capped` is true when there are more. */
export function subnetList(cidr: Cidr, newPrefix: number, limit = COPY_LIMIT): { cidrs: string[]; capped: boolean } {
  const { count, subnets } = splitCidr(cidr, newPrefix, limit);
  return { cidrs: subnets.map((s) => s.cidr), capped: count > subnets.length };
}

/** Split a block into equal subnets of `newPrefix`. Returns at most `limit` rows plus the full count. */
export function splitCidr({ ip, prefix }: Cidr, newPrefix: number, limit = 64): { count: number; subnets: Subnet[] } {
  const network = (ip & maskOf(prefix)) >>> 0;
  const count = 2 ** (newPrefix - prefix);
  const size = 2 ** (32 - newPrefix);
  const subnets: Subnet[] = [];
  for (let i = 0; i < Math.min(count, limit); i++) {
    const info = describeCidr({ ip: network + i * size, prefix: newPrefix });
    subnets.push({ cidr: info.cidr, first: info.firstHost, last: info.lastHost, usable: info.usable });
  }
  return { count, subnets };
}
