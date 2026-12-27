/** IPv4 CIDR maths. Addresses are held as unsigned 32-bit numbers. IPv6 lives in cidr6.ts. */
import { type Cidr6, formatCidr6, normaliseCidr6, parseCidr6, within6 } from "./cidr6";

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

const parseIp = (text: string): number | null => {
  const octets = text.split(".").map(Number);
  return octets.length === 4 && octets.every((o) => o <= 255) ? ((octets[0] << 24) | (octets[1] << 16) | (octets[2] << 8) | octets[3]) >>> 0 : null;
};

/** What the calculator's box holds: one block, or the first and last address of a range. */
export type Block = { cidr: Cidr; note?: string } | { range: { start: number; end: number } } | { error: string };

/**
 * Reads a block in the forms people copy it in: 10.0.0.0/16, with a subnet mask (10.0.0.0 255.255.0.0 or
 * 10.0.0.0/255.255.0.0), with a wildcard mask from a router's access list (10.0.0.0 0.0.255.255), or as a
 * range (10.0.0.1 - 10.0.0.50).
 */
export function readBlock(input: string): Block {
  const IP = String.raw`(\d{1,3}(?:\.\d{1,3}){3})`;
  const range = new RegExp(String.raw`^\s*${IP}\s*(?:-|–|to)\s*${IP}\s*$`, "i").exec(input);
  const masked = new RegExp(String.raw`^\s*${IP}(?:\s*/\s*|\s+(?:(?:net)?mask\s+)?)${IP}\s*$`, "i").exec(input);
  if (range || masked) {
    const first = parseIp((range ?? masked)![1]);
    const second = parseIp((range ?? masked)![2]);
    if (first === null || second === null) return { error: "Each part of the address must be between 0 and 255." };
    if (range) return first <= second ? { range: { start: first, end: second } } : { error: "The first address of the range is after the last one." };
    const asMask = Array.from({ length: 33 }, (_, prefix) => prefix).find((prefix) => maskOf(prefix) === second);
    // 0.0.0.0 and 255.255.255.255 are read as a subnet mask.
    const asWildcard = asMask === undefined ? Array.from({ length: 33 }, (_, prefix) => prefix).find((prefix) => (~maskOf(prefix) >>> 0) === second) : undefined;
    const prefix = asMask ?? asWildcard;
    if (prefix === undefined) return { error: `${masked![2]} is not a subnet mask: its 1 bits have to come first, as in 255.255.240.0.` };
    return { cidr: { ip: first, prefix }, note: `${asMask === undefined ? "Wildcard" : "Subnet"} mask ${masked![2]} is /${prefix}.` };
  }
  const single = new RegExp(String.raw`^\s*${IP}\s*$`).exec(input);
  if (single && parseIp(single[1]) !== null) return { error: `Add the size of the block: ${single[1]}/24 for 256 addresses, or ${single[1]}/32 for this address alone.` };
  const cidr = parseCidr(input);
  return "error" in cidr ? cidr : { cidr };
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

/** First and last address of a block as numbers. */
function bounds({ ip, prefix }: Cidr): { start: number; end: number } {
  const start = (ip & maskOf(prefix)) >>> 0;
  return { start, end: start + 2 ** (32 - prefix) - 1 };
}

/** The canonical form of a block: host bits cleared. */
export const normaliseCidr = (cidr: Cidr): Cidr => ({ ip: bounds(cidr).start, prefix: cidr.prefix });

export const formatCidr = ({ ip, prefix }: Cidr) => `${toIp(ip)}/${prefix}`;

/** Number of zero bits at the low end of an address (32 for 0). */
function trailingZeros(n: number): number {
  let count = 0;
  while (count < 32 && n % 2 ** (count + 1) === 0) count++;
  return count;
}

/**
 * The fewest aligned CIDR blocks that exactly cover the addresses from `start` to `end` inclusive, in address
 * order. Used for the space left over after planning subnets.
 */
export function rangeToCidrs(start: number, end: number): string[] {
  const out: string[] = [];
  let at = start;
  while (at <= end) {
    // Largest block aligned at `at` that does not run past `end`.
    let size = 2 ** trailingZeros(at);
    while (at + size - 1 > end) size /= 2;
    out.push(`${toIp(at)}/${32 - Math.log2(size)}`);
    at += size;
  }
  return out;
}

/** True when `inner` lies wholly inside `outer`. */
function within(inner: Cidr, outer: Cidr): boolean {
  return inner.prefix >= outer.prefix && (inner.ip & maskOf(outer.prefix)) >>> 0 === bounds(outer).start;
}

/** True when two blocks share any address. CIDR blocks are either disjoint or one contains the other. */
const overlaps = (a: Cidr, b: Cidr) => within(a, b) || within(b, a);

const block = (cidr: string) => parseCidr(cidr) as Cidr;

/* AWS VPC subnet planner ------------------------------------------------------------------------------------- */

/** AWS allows IPv4 VPC and subnet blocks from /16 to /28. */
export const AWS_MIN_PREFIX = 16;
export const AWS_MAX_PREFIX = 28;
/** AWS reserves the first four addresses and the last one in every subnet. */
export const AWS_RESERVED = 5;
export const MAX_AZS = 6;

export type TierId = "public" | "private" | "database";

export const TIERS: { id: TierId; label: string; note: string }[] = [
  { id: "public", label: "Public", note: "Will route to an internet gateway; instances get a public IP." },
  { id: "private", label: "Private", note: "Reaches the internet only through a NAT device." },
  { id: "database", label: "Database", note: "Isolated: no route outside the VPC." },
];

export interface VpcPlanInput {
  vpc: string;
  azs: number;
  tiers: TierId[];
  /** "auto" gives every subnet the same, largest size that fits; "custom" uses a prefix per tier. */
  sizing: "auto" | "custom";
  prefixes: Record<TierId, number>;
  /** Used in Name tags in the Terraform output. */
  name: string;
  /** Add an Amazon-provided IPv6 /56 to the VPC and a /64 to every subnet. */
  ipv6?: boolean;
}

export interface PlannedSubnet {
  name: string;
  tier: TierId;
  /** Zero-based Availability Zone index. */
  az: number;
  cidr: string;
  prefix: number;
  total: number;
  usable: number;
  firstUsable: string;
  lastUsable: string;
  /**
   * With IPv6 on, which /64 of the VPC's /56 the subnet gets: the 8 bits after the /56, 0 to 255, used as
   * cidrsubnet(aws_vpc.main.ipv6_cidr_block, 8, index). Null without IPv6.
   */
  ipv6Index: number | null;
}

export interface VpcPlan {
  vpc: string;
  /** The input as typed, when it had host bits set and was moved to the network address. */
  normalisedFrom: string | null;
  /** In tier order, then zone. */
  subnets: PlannedSubnet[];
  /** Unallocated space as aligned blocks, in address order. */
  spare: string[];
  spareAddresses: number;
  total: number;
  warnings: string[];
  /** True when the plan adds IPv6. */
  ipv6: boolean;
  terraform: string;
}

/** Ranges AWS does not accept for a VPC block. */
const VPC_FORBIDDEN: [string, string][] = [
  ["0.0.0.0/8", "0.0.0.0/8"],
  ["127.0.0.0/8", "the loopback range 127.0.0.0/8"],
  ["169.254.0.0/16", "the link-local range 169.254.0.0/16"],
  ["224.0.0.0/4", "the multicast range 224.0.0.0/4"],
];

const RFC1918 = ["10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16"].map(block);

export const VPC_NAME_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,39}$/;

const en = (n: number) => n.toLocaleString("en-US");

export function planVpc(input: VpcPlanInput): VpcPlan | { error: string } {
  const parsed = parseCidr(input.vpc);
  if ("error" in parsed) return parsed;
  if (parsed.prefix < AWS_MIN_PREFIX || parsed.prefix > AWS_MAX_PREFIX) {
    return {
      error: `An AWS VPC block must be between /${AWS_MIN_PREFIX} and /${AWS_MAX_PREFIX}; this one is /${parsed.prefix}.`,
    };
  }
  const vpc = normaliseCidr(parsed);
  const forbidden = VPC_FORBIDDEN.find(([range]) => overlaps(vpc, block(range)));
  if (forbidden) return { error: `AWS does not allow a VPC block in ${forbidden[1]}.` };
  if (!Number.isInteger(input.azs) || input.azs < 1 || input.azs > MAX_AZS) {
    return { error: `Choose between 1 and ${MAX_AZS} Availability Zones.` };
  }
  const tiers = TIERS.map((t) => t.id).filter((id) => input.tiers.includes(id));
  if (tiers.length === 0) return { error: "Choose at least one tier." };
  const name = input.name.trim();
  if (!VPC_NAME_PATTERN.test(name)) {
    return { error: "Use a name of up to 40 letters, digits, hyphens or underscores, starting with a letter or digit." };
  }

  const count = tiers.length * input.azs;
  const prefixOf: Record<TierId, number> = { ...input.prefixes };
  if (input.sizing === "auto") {
    const prefix = vpc.prefix + Math.ceil(Math.log2(count));
    if (prefix > AWS_MAX_PREFIX) {
      return {
        error: `${count} equal subnets do not fit in a /${vpc.prefix}: each would be a /${prefix}, smaller than the /${AWS_MAX_PREFIX} minimum. Use a larger VPC block, fewer zones or fewer tiers.`,
      };
    }
    for (const tier of tiers) prefixOf[tier] = prefix;
  } else {
    for (const tier of tiers) {
      const prefix = prefixOf[tier];
      const label = TIERS.find((t) => t.id === tier)!.label;
      if (!Number.isInteger(prefix) || prefix < AWS_MIN_PREFIX || prefix > AWS_MAX_PREFIX) {
        return { error: `${label} subnets must be between /${AWS_MIN_PREFIX} and /${AWS_MAX_PREFIX}.` };
      }
      if (prefix < vpc.prefix) {
        return { error: `${label} subnets (/${prefix}) are larger than the VPC block (/${vpc.prefix}).` };
      }
    }
  }

  const vpcSize = 2 ** (32 - vpc.prefix);
  const needed = tiers.reduce((sum, tier) => sum + input.azs * 2 ** (32 - prefixOf[tier]), 0);
  if (needed > vpcSize) {
    return {
      error: `These subnets need ${en(needed)} addresses but a /${vpc.prefix} has ${en(vpcSize)}. Use a larger VPC block or smaller subnets.`,
    };
  }

  // Largest subnets first, then tier order, then zone. Sizes only shrink, so each running offset is a multiple of
  // the next subnet's size: every subnet lands on its own boundary and no space is lost between them.
  const requests = tiers
    .flatMap((tier, tierIndex) =>
      Array.from({ length: input.azs }, (_, az) => ({ tier, tierIndex, az, prefix: prefixOf[tier] })),
    )
    .sort((a, b) => a.prefix - b.prefix || a.tierIndex - b.tierIndex || a.az - b.az);

  let offset = 0;
  const placed = new Map<string, PlannedSubnet>();
  for (const r of requests) {
    const size = 2 ** (32 - r.prefix);
    const ip = vpc.ip + offset;
    offset += size;
    const key = `${r.tier}-${r.az + 1}`;
    placed.set(key, {
      name: key,
      tier: r.tier,
      az: r.az,
      cidr: `${toIp(ip)}/${r.prefix}`,
      prefix: r.prefix,
      total: size,
      usable: size - AWS_RESERVED,
      firstUsable: toIp(ip + 4),
      lastUsable: toIp(ip + size - 2),
      ipv6Index: null,
    });
  }
  const ipv6 = input.ipv6 === true;
  // IPv6 /64s are numbered in table order. At most 18 subnets, well inside the 256 a /56 holds.
  const subnets = tiers
    .flatMap((tier) => Array.from({ length: input.azs }, (_, az) => placed.get(`${tier}-${az + 1}`)!))
    .map((s, i) => (ipv6 ? { ...s, ipv6Index: i } : s));

  const warnings: string[] = [];
  if (!RFC1918.some((range) => within(vpc, range))) {
    warnings.push(
      "This block is outside the private RFC 1918 ranges (10.0.0.0/8, 172.16.0.0/12, 192.168.0.0/16) that AWS recommends for a VPC.",
    );
  }
  if (overlaps(vpc, block("172.17.0.0/16"))) {
    warnings.push("Some AWS services use 172.17.0.0/16, so AWS advises against it for a VPC.");
  }

  const plan = {
    vpc: formatCidr(vpc),
    normalisedFrom: vpc.ip !== parsed.ip ? formatCidr(parsed) : null,
    subnets,
    spare: offset < vpcSize ? rangeToCidrs(vpc.ip + offset, vpc.ip + vpcSize - 1) : [],
    spareAddresses: vpcSize - offset,
    total: vpcSize,
    warnings,
    ipv6,
  };
  return { ...plan, terraform: vpcTerraform(plan, name, input.azs) };
}

function vpcTerraform(plan: Omit<VpcPlan, "terraform">, name: string, azs: number): string {
  const width = Math.max(...plan.subnets.map((s) => s.name.length)) + 2;
  const rows = plan.subnets.map(
    (s) =>
      `    ${`"${s.name}"`.padEnd(width)} = { cidr = "${s.cidr}", az = ${s.az}, tier = "${s.tier}"${
        s.ipv6Index === null ? "" : `, ipv6 = ${s.ipv6Index}`
      } }`,
  );
  const v6 = plan.ipv6;
  const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
  return `# VPC ${plan.vpc}: ${plural(plan.subnets.length, "subnet")} across ${plural(azs, "Availability Zone")}.
# Unallocated, kept for growth: ${plan.spare.length > 0 ? plan.spare.join(", ") : "none"}

# Availability Zones only, no Local Zones. The Region needs at least ${azs}.
data "aws_availability_zones" "available" {
  state = "available"

  filter {
    name   = "opt-in-status"
    values = ["opt-in-not-required"]
  }
}

resource "aws_vpc" "main" {
  cidr_block           = "${plan.vpc}"
  enable_dns_support   = true
  enable_dns_hostnames = true${
    v6
      ? `

  # Amazon assigns a /56 from its pool; you cannot choose the range or the size.
  assign_generated_ipv6_cidr_block = true`
      : ""
  }

  tags = {
    Name = "${name}"
  }
}

locals {
  # az is an index into data.aws_availability_zones.available.names.${
    v6 ? "\n  # ipv6 picks the subnet's /64 within the VPC's /56: 8 more bits, so 0 to 255." : ""
  }
  subnets = {
${rows.join("\n")}
  }
}

resource "aws_subnet" "this" {
  for_each = local.subnets

  vpc_id                  = aws_vpc.main.id
  cidr_block              = each.value.cidr
  availability_zone       = data.aws_availability_zones.available.names[each.value.az]
  map_public_ip_on_launch = each.value.tier == "public"${
    v6
      ? `

  ipv6_cidr_block                 = cidrsubnet(aws_vpc.main.ipv6_cidr_block, 8, each.value.ipv6)
  assign_ipv6_address_on_creation = true`
      : ""
  }

  tags = {
    Name = "${name}-\${each.key}"
    Tier = each.value.tier
  }
}

output "subnet_ids" {
  value = { for key, subnet in aws_subnet.this : key => subnet.id }
}
`;
}

/* Hosts to prefix -------------------------------------------------------------------------------------------- */

export type ReserveMode = "aws" | "standard";

/**
 * Usable addresses in a block. AWS keeps 5 in every subnet. Elsewhere the network and broadcast addresses are
 * kept, except in a /31 (both usable on a point-to-point link, RFC 3021) and a /32 (one host).
 */
export function usableFor(prefix: number, mode: ReserveMode): number {
  const total = 2 ** (32 - prefix);
  if (mode === "aws") return total - AWS_RESERVED;
  return prefix >= 31 ? total : total - 2;
}

export interface PrefixSize {
  prefix: number;
  total: number;
  usable: number;
  netmask: string;
}

export interface PrefixFit extends PrefixSize {
  /** One size larger, or null when there is none (an AWS /16, or /0). */
  next: PrefixSize | null;
}

export function prefixForHosts(hosts: number, mode: ReserveMode): PrefixFit | { error: string } {
  if (!Number.isSafeInteger(hosts) || hosts < 1) return { error: "Enter a whole number of hosts, 1 or more." };
  const [largest, smallest] = mode === "aws" ? [AWS_MIN_PREFIX, AWS_MAX_PREFIX] : [0, 32];
  if (hosts > usableFor(largest, mode)) {
    return {
      error:
        mode === "aws"
          ? `The largest AWS subnet, a /16, has ${en(usableFor(16, "aws"))} usable addresses. Spread the hosts over several subnets.`
          : `An IPv4 block holds at most ${en(usableFor(0, "standard"))} hosts.`,
    };
  }
  let prefix = smallest;
  while (usableFor(prefix, mode) < hosts) prefix--;
  const size = (p: number): PrefixSize => ({
    prefix: p,
    total: 2 ** (32 - p),
    usable: usableFor(p, mode),
    netmask: toIp(maskOf(p)),
  });
  return { ...size(prefix), next: prefix > largest ? size(prefix - 1) : null };
}

/* Overlap check ---------------------------------------------------------------------------------------------- */

export interface ListedCidr {
  /** One-based line number in the input. */
  line: number;
  family: 4 | 6;
  label: string;
  /** The block as typed. */
  input: string;
  /** Canonical form. */
  cidr: string;
  /** True when the input had host bits set and was moved to the network address. */
  normalised: boolean;
  /** True when the input was a bare address, read as a /32 (IPv4) or /128 (IPv6). */
  bareAddress: boolean;
}

export interface OverlapReport {
  entries: ListedCidr[];
  invalid: { line: number; text: string; error: string }[];
  /** The same block listed more than once. */
  duplicates: { a: ListedCidr; b: ListedCidr }[];
  /** `outer` contains `inner`. Two CIDR blocks either do not overlap or one contains the other. */
  overlaps: { outer: ListedCidr; inner: ListedCidr }[];
  /** True when the input had more than MAX_OVERLAP_ITEMS items and the rest were skipped. */
  capped: boolean;
}

export const MAX_OVERLAP_ITEMS = 500;

const CIDR_TOKEN = /(?:^|[\s:=])(\d{1,3}(?:\.\d{1,3}){3})(?:\s*\/\s*(\d{1,3}))?(?=[\s:=]|$)/;

/** A whitespace-separated word that could be an IPv6 address or block: hex digits, at least two colons. */
const IPV6_WORD = /^[0-9a-fA-F:.]*:[0-9a-fA-F:.]*:[0-9a-fA-F:.]*(?:\/\d{1,3})?$/;

/** Finds an IPv6 address or block among the words of an item; the other words are the label. */
function ipv6Item(item: string): { typed: string; label: string } | null {
  const words = item.split(/[\s=]+/).filter(Boolean);
  const index = words.findIndex((w) => IPV6_WORD.test(w));
  if (index === -1) return null;
  const label = [...words.slice(0, index), ...words.slice(index + 1)]
    .join(" ")
    .replace(/:(\s|$)/g, "$1")
    .trim();
  return { typed: words[index], label };
}

/**
 * Reads a list of blocks, one per line or separated by commas, each with an optional label before or after it:
 * "prod-vpc 10.0.0.0/16", "10.1.0.0/16 staging", "office: 192.168.0.0/24" or "edge 2001:db8::/32". Blank
 * lines and lines starting with # are skipped. A bare address is read as a /32, or a /128 for IPv6.
 */
export function parseCidrList(text: string): Pick<OverlapReport, "entries" | "invalid" | "capped"> {
  const entries: ListedCidr[] = [];
  const invalid: OverlapReport["invalid"] = [];
  let items = 0;
  let capped = false;
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length && !capped; i++) {
    const line = lines[i].trim();
    if (line === "" || line.startsWith("#")) continue;
    for (const raw of line.split(",")) {
      const item = raw.trim();
      if (item === "") continue;
      if (++items > MAX_OVERLAP_ITEMS) {
        capped = true;
        break;
      }
      // IPv6 first: a mixed-notation block such as ::ffff:10.0.0.0/104 also contains something IPv4-shaped.
      const v6 = ipv6Item(item);
      if (v6) {
        const bareAddress = !v6.typed.includes("/");
        const parsed = parseCidr6(bareAddress ? `${v6.typed}/128` : v6.typed);
        if ("error" in parsed) {
          invalid.push({ line: i + 1, text: item, error: parsed.error });
          continue;
        }
        const cidr = normaliseCidr6(parsed);
        entries.push({
          line: i + 1,
          family: 6,
          label: v6.label,
          input: v6.typed,
          cidr: formatCidr6(cidr),
          normalised: cidr.ip !== parsed.ip,
          bareAddress,
        });
        continue;
      }
      const match = CIDR_TOKEN.exec(item);
      if (!match) {
        invalid.push({
          line: i + 1,
          text: item,
          error: "No IPv4 or IPv6 block found. Write it like 10.0.0.0/16 or 2001:db8::/32.",
        });
        continue;
      }
      const bareAddress = match[2] === undefined;
      const typed = bareAddress ? match[1] : `${match[1]}/${match[2]}`;
      const parsed = parseCidr(`${match[1]}/${bareAddress ? 32 : match[2]}`);
      if ("error" in parsed) {
        invalid.push({ line: i + 1, text: item, error: parsed.error });
        continue;
      }
      const start = match.index + match[0].indexOf(match[1]);
      const label = `${item.slice(0, start)} ${item.slice(match.index + match[0].length)}`
        .replace(/[:=]/g, " ")
        .replace(/\s+/g, " ")
        .trim();
      const cidr = normaliseCidr(parsed);
      entries.push({
        line: i + 1,
        family: 4,
        label,
        input: typed,
        cidr: formatCidr(cidr),
        normalised: cidr.ip !== parsed.ip,
        bareAddress,
      });
    }
  }
  return { entries, invalid, capped };
}

export function checkOverlaps(text: string): OverlapReport {
  const { entries, invalid, capped } = parseCidrList(text);
  // An IPv4 block and an IPv6 block never share an address, so only blocks of the same family are compared.
  const blocks = entries.map((e) => (e.family === 4 ? block(e.cidr) : (parseCidr6(e.cidr) as Cidr6)));
  const duplicates: OverlapReport["duplicates"] = [];
  const found: OverlapReport["overlaps"] = [];
  const inside = (x: number, y: number) =>
    entries[x].family === 4 ? within(blocks[x] as Cidr, blocks[y] as Cidr) : within6(blocks[x] as Cidr6, blocks[y] as Cidr6);
  for (let i = 0; i < entries.length; i++) {
    for (let j = i + 1; j < entries.length; j++) {
      if (entries[i].family !== entries[j].family) continue;
      if (entries[i].cidr === entries[j].cidr) duplicates.push({ a: entries[i], b: entries[j] });
      else if (inside(j, i)) found.push({ outer: entries[i], inner: entries[j] });
      else if (inside(i, j)) found.push({ outer: entries[j], inner: entries[i] });
    }
  }
  return { entries, invalid, duplicates, overlaps: found, capped };
}
