/**
 * IPv6 CIDR maths. Addresses are held as unsigned 128-bit BigInts.
 *
 * Text forms follow RFC 4291 section 2.2 on input and RFC 5952 (canonical form) on output.
 */

export interface Cidr6 {
  ip: bigint;
  prefix: number;
}

const ZERO = BigInt(0);
const ONE = BigInt(1);
const BITS = 128;
const MAX = (ONE << BigInt(BITS)) - ONE;

/** 2^n as a BigInt. */
export const pow2 = (n: number) => ONE << BigInt(n);

/** Mask with the top `prefix` bits set. */
const maskOf = (prefix: number) => (prefix === 0 ? ZERO : MAX ^ (pow2(BITS - prefix) - ONE));

/** True when the text looks like an IPv6 address or block rather than IPv4. */
export const looksLikeIpv6 = (text: string) => text.includes(":");

const HEX_GROUP = /^[0-9a-fA-F]{1,4}$/;
const IPV4_TAIL = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;

/**
 * Reads an IPv6 address in any RFC 4291 text form: full, with leading zeros, compressed with "::", or with an
 * IPv4 address in the last 32 bits (::ffff:192.0.2.1). Returns null when the text is not an address.
 */
export function parseIp6(text: string): bigint | null {
  const s = text.trim();
  if (s === "" || /[^0-9a-fA-F:.]/.test(s)) return null;
  const halves = s.split("::");
  if (halves.length > 2) return null;

  const groupsOf = (part: string, last: boolean): number[] | null => {
    if (part === "") return [];
    const out: number[] = [];
    const pieces = part.split(":");
    for (let i = 0; i < pieces.length; i++) {
      const piece = pieces[i];
      if (last && i === pieces.length - 1 && piece.includes(".")) {
        const m = IPV4_TAIL.exec(piece);
        if (!m) return null;
        const octets = m.slice(1, 5).map(Number);
        if (octets.some((o) => o > 255)) return null;
        out.push((octets[0] << 8) | octets[1], (octets[2] << 8) | octets[3]);
      } else {
        if (!HEX_GROUP.test(piece)) return null;
        out.push(parseInt(piece, 16));
      }
    }
    return out;
  };

  let groups: number[];
  if (halves.length === 2) {
    const head = groupsOf(halves[0], false);
    const tail = groupsOf(halves[1], true);
    if (!head || !tail) return null;
    // "::" stands for one or more zero groups.
    const missing = 8 - head.length - tail.length;
    if (missing < 1) return null;
    groups = [...head, ...Array<number>(missing).fill(0), ...tail];
  } else {
    const all = groupsOf(s, true);
    if (!all || all.length !== 8) return null;
    groups = all;
  }
  return groups.reduce((acc, g) => (acc << BigInt(16)) | BigInt(g), ZERO);
}

const groupsFrom = (n: bigint) =>
  Array.from({ length: 8 }, (_, i) => Number((n >> BigInt(112 - i * 16)) & BigInt(0xffff)));

/** RFC 5952 compression of hex groups: lower case, no leading zeros, "::" for the longest run of two or more. */
function compress(groups: number[]): string {
  let bestStart = -1;
  let bestLen = 0;
  for (let i = 0; i < groups.length; ) {
    if (groups[i] !== 0) {
      i++;
      continue;
    }
    let j = i;
    while (j < groups.length && groups[j] === 0) j++;
    if (j - i > bestLen) {
      bestStart = i;
      bestLen = j - i;
    }
    i = j;
  }
  const hex = groups.map((g) => g.toString(16));
  if (bestLen < 2) return hex.join(":");
  return `${hex.slice(0, bestStart).join(":")}::${hex.slice(bestStart + bestLen).join(":")}`;
}

/** Prefixes whose addresses carry an IPv4 address in the last 32 bits, written in mixed notation (RFC 5952 section 5). */
const MIXED_PREFIXES = [
  { ip: BigInt(0xffff) << BigInt(32), prefix: 96 }, // ::ffff:0:0/96, IPv4-mapped (RFC 4291)
  { ip: BigInt(0x64ff9b) << BigInt(96), prefix: 96 }, // 64:ff9b::/96, NAT64 well-known prefix (RFC 6052)
];

/**
 * Canonical RFC 5952 text for an address. Addresses in ::ffff:0:0/96 and 64:ff9b::/96 end in dotted IPv4, as
 * RFC 5952 section 5 recommends, unless `mixed` is false.
 */
export function toIp6(n: bigint, mixed = true): string {
  const groups = groupsFrom(n);
  if (mixed && MIXED_PREFIXES.some((p) => (n & maskOf(p.prefix)) === p.ip)) {
    const v4 = [groups[6] >> 8, groups[6] & 255, groups[7] >> 8, groups[7] & 255].join(".");
    // Compress the first six groups with two non-zero stand-ins for the IPv4 part, then swap them out. When the
    // zero run ends at group 6 this leaves "64:ff9b:" (the "::" minus one colon), so one colon always goes back.
    const head = compress([...groups.slice(0, 6), 1, 1]).replace(/:1:1$/, "");
    return `${head}:${v4}`;
  }
  return compress(groups);
}

/** Every group written out with four digits, for reading bit positions. */
export const toIp6Full = (n: bigint) =>
  groupsFrom(n)
    .map((g) => g.toString(16).padStart(4, "0"))
    .join(":");

export function parseCidr6(input: string): Cidr6 | { error: string } {
  const match = /^\s*([^/\s]+)\s*\/\s*(\d{1,3})\s*$/.exec(input);
  if (!match) return { error: "Enter an IPv6 block in CIDR form, for example 2001:db8::/32." };
  if (match[1].includes("%")) return { error: "Leave out the zone index (the part after %)." };
  const ip = parseIp6(match[1]);
  if (ip === null) return { error: `${match[1]} is not a valid IPv6 address.` };
  const prefix = Number(match[2]);
  if (prefix > BITS) return { error: "An IPv6 prefix length must be between 0 and 128." };
  return { ip, prefix };
}

/** Block text: hex form for prefixes up to /96, so ::ffff:0:0/96 reads as in the IANA registry. */
export const formatCidr6 = ({ ip, prefix }: Cidr6) => `${toIp6(ip, prefix > 96)}/${prefix}`;

export const normaliseCidr6 = ({ ip, prefix }: Cidr6): Cidr6 => ({ ip: ip & maskOf(prefix), prefix });

const lastOf = ({ ip, prefix }: Cidr6) => (ip & maskOf(prefix)) | (pow2(BITS - prefix) - ONE);

/** True when `inner` lies wholly inside `outer`. */
export const within6 = (inner: Cidr6, outer: Cidr6) =>
  inner.prefix >= outer.prefix && (inner.ip & maskOf(outer.prefix)) === (outer.ip & maskOf(outer.prefix));

/** "18446744073709551616" → "18,446,744,073,709,551,616". */
export const groupDigits = (n: bigint) => n.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");

/** "2^64 = 18,446,744,073,709,551,616"; small counts are written plainly. */
export const powerText = (bits: number) => (bits <= 10 ? groupDigits(pow2(bits)) : `2^${bits} = ${groupDigits(pow2(bits))}`);

/**
 * The IANA IPv6 Special-Purpose Address Registry, plus multicast, the deprecated site-local block and the
 * address-space allocations. Checked in order, so more specific ranges come first.
 * https://www.iana.org/assignments/iana-ipv6-special-registry/
 */
const SPECIAL6: [string, string][] = [
  ["::/128", "Unspecified address (RFC 4291)"],
  ["::1/128", "Loopback (RFC 4291)"],
  ["::ffff:0:0/96", "IPv4-mapped (RFC 4291)"],
  ["64:ff9b::/96", "NAT64 well-known prefix (RFC 6052)"],
  ["64:ff9b:1::/48", "Local-use IPv4/IPv6 translation (RFC 8215)"],
  ["100::/64", "Discard-only (RFC 6666)"],
  ["100:0:0:1::/64", "Dummy IPv6 prefix (RFC 9780)"],
  ["2001:1::1/128", "Port Control Protocol anycast (RFC 7723)"],
  ["2001:1::2/128", "TURN anycast (RFC 8155)"],
  ["2001:1::3/128", "DNS-SD Service Registration Protocol anycast (RFC 9665)"],
  ["2001:2::/48", "Benchmarking (RFC 5180)"],
  ["2001:3::/32", "AMT (RFC 7450)"],
  ["2001:4:112::/48", "AS112-v6 (RFC 7535)"],
  ["2001:10::/28", "Deprecated, previously ORCHID (RFC 4843)"],
  ["2001:20::/28", "ORCHIDv2 (RFC 7343)"],
  ["2001:30::/28", "Drone Remote ID entity tags (RFC 9374)"],
  ["2001::/32", "Teredo (RFC 4380)"],
  ["2001::/23", "IETF protocol assignments (RFC 2928)"],
  ["2001:db8::/32", "Documentation (RFC 3849)"],
  ["3fff::/20", "Documentation (RFC 9637)"],
  ["2002::/16", "6to4 (RFC 3056)"],
  ["2620:4f:8000::/48", "Direct delegation AS112 service (RFC 7534)"],
  ["5f00::/16", "Segment Routing (SRv6) SIDs (RFC 9602)"],
  ["fc00::/7", "Unique local (RFC 4193)"],
  ["fe80::/10", "Link-local unicast (RFC 4291)"],
  ["fec0::/10", "Site-local, deprecated (RFC 3879)"],
  ["ff00::/8", "Multicast (RFC 4291)"],
];

const block6 = (cidr: string) => parseCidr6(cidr) as Cidr6;
const SPECIAL6_BLOCKS = SPECIAL6.map(([cidr, label]) => ({ ...block6(cidr), label }));
const GLOBAL_UNICAST = block6("2000::/3");

function scopeOf6(network: Cidr6): string {
  const inside = SPECIAL6_BLOCKS.find((r) => within6(network, r));
  if (inside) return inside.label;
  if (SPECIAL6_BLOCKS.some((r) => within6(r, network))) return "Mixed: includes special-purpose ranges";
  if (within6(network, GLOBAL_UNICAST)) return "Global unicast";
  if (within6(GLOBAL_UNICAST, network)) return "Mixed: includes global unicast and reserved space";
  return "Reserved by IETF (outside 2000::/3)";
}

export interface Cidr6Info {
  cidr: string;
  network: string;
  /** The network address with every group written out. */
  expanded: string;
  first: string;
  last: string;
  /** Host bits, so the block holds 2^hostBits addresses. */
  hostBits: number;
  /** "2^64 = 18,446,744,073,709,551,616". */
  totalText: string;
  /** /64 subnets in the block, or null when it is smaller than a /64. */
  slash64s: string | null;
  /** Usable in an AWS subnet (first four and last reserved) when the size is one AWS allows, /44 to /64 in steps of 4. */
  awsUsable: string | null;
  scope: string;
}

export function describeCidr6(cidr: Cidr6): Cidr6Info {
  const net = normaliseCidr6(cidr);
  const hostBits = BITS - cidr.prefix;
  const awsSize = cidr.prefix >= 44 && cidr.prefix <= 64 && cidr.prefix % 4 === 0;
  return {
    cidr: formatCidr6(net),
    network: toIp6(net.ip),
    expanded: toIp6Full(net.ip),
    first: toIp6(net.ip),
    last: toIp6(lastOf(net)),
    hostBits,
    totalText: powerText(hostBits),
    slash64s: cidr.prefix <= 64 ? powerText(64 - cidr.prefix) : null,
    awsUsable: awsSize ? `2^${hostBits} − 5 = ${groupDigits(pow2(hostBits) - BigInt(5))}` : null,
    scope: scopeOf6(net),
  };
}

export interface Subnet6 {
  cidr: string;
  first: string;
  last: string;
}

/** Split a block into equal subnets of `newPrefix`. Returns at most `limit` rows plus the full count. */
export function splitCidr6(cidr: Cidr6, newPrefix: number, limit = 64): { count: bigint; subnets: Subnet6[] } {
  const net = normaliseCidr6(cidr);
  const count = pow2(newPrefix - cidr.prefix);
  const size = pow2(BITS - newPrefix);
  const subnets: Subnet6[] = [];
  const rows = count < BigInt(limit) ? Number(count) : limit;
  for (let i = 0; i < rows; i++) {
    const sub = { ip: net.ip + BigInt(i) * size, prefix: newPrefix };
    subnets.push({ cidr: formatCidr6(sub), first: toIp6(sub.ip), last: toIp6(lastOf(sub)) });
  }
  return { count, subnets };
}

/** Every subnet's CIDR for copying, up to `limit`; `capped` is true when there are more. */
export function subnetList6(cidr: Cidr6, newPrefix: number, limit: number): { cidrs: string[]; capped: boolean } {
  const { count, subnets } = splitCidr6(cidr, newPrefix, limit);
  return { cidrs: subnets.map((s) => s.cidr), capped: count > BigInt(subnets.length) };
}
