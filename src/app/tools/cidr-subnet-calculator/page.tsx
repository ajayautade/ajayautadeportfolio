import type { Metadata } from "next";
import Link from "next/link";
import ToolShell from "@/components/tools/ToolShell";
import CidrCalculator from "@/components/tools/CidrCalculator";
import { site } from "@/lib/site";
import type { Faq } from "@/lib/faq";

const title = "AWS Subnet Calculator (CIDR, IPv4 and IPv6)";
const description =
  "Free CIDR and AWS VPC subnet calculator: IP range to CIDR, subnet mask to prefix, usable IPs, subnet splits, VPC plans with Terraform and overlap checks.";
const path = "/tools/cidr-subnet-calculator";

export const metadata: Metadata = {
  title,
  description,
  alternates: { canonical: path },
  openGraph: { title: `${title} | ${site.name}`, description, url: path },
};

const faqs: Faq[] = [
  {
    q: "How many usable IP addresses are in a /24 subnet on AWS?",
    a: "251. A /24 has 256 addresses and AWS reserves 5 in every subnet: the network address, the VPC router, DNS, one held for future use, and the broadcast address. On an ordinary network outside AWS a /24 gives 254 usable hosts.",
  },
  {
    q: "What is the largest and smallest subnet AWS allows?",
    a: "An IPv4 VPC block, and each subnet in it, can be anything from a /16 (65,536 addresses) down to a /28 (16 addresses, 11 usable on AWS).",
  },
  {
    q: "How many /24 subnets fit in a /16?",
    a: "256. Every extra bit in the prefix halves the block and doubles the count, and /24 is 8 bits longer than /16, so 2 to the power of 8 is 256. Split 10.0.0.0/16 into /24s in the calculator above to see the count and the first ranges.",
  },
  {
    q: "How do I get the subnet mask from a CIDR prefix?",
    a: "The prefix is the number of 1 bits at the start of the mask. /24 is 255.255.255.0, /20 is 255.255.240.0 and /16 is 255.255.0.0. The calculator shows the mask for any prefix you enter.",
  },
  {
    q: "How do I convert an IP range to CIDR?",
    a: "Type the first and last address with a dash between them, such as 10.0.0.1 - 10.0.0.50. The calculator lists the fewest blocks that cover exactly those addresses, ready to copy into a firewall or security group, and the smallest single block around them.",
  },
  {
    q: "Can I use a subnet mask or a wildcard mask instead of a prefix?",
    a: "Yes. 10.0.0.0 255.255.0.0 and 10.0.0.0/255.255.0.0 are both read as 10.0.0.0/16, and so is 10.0.0.0 0.0.255.255, the wildcard form from a router's access list.",
  },
  {
    q: "Can I change a VPC's CIDR block after creating it?",
    a: "You cannot change the primary block, but you can add secondary IPv4 blocks to the VPC and create new subnets in them. Existing subnets keep their ranges, so size the primary block with room to grow.",
  },
  {
    q: "How do I split a VPC into public, private and database subnets across Availability Zones?",
    a: "Give each tier one subnet per Availability Zone, because a subnet lives in a single zone. The AWS VPC planner tab does this for 1 to 6 zones: it places the largest subnets first so every block stays aligned, lists the space left for growth, and generates Terraform for the VPC and subnets.",
  },
  {
    q: "What subnet size do I need for 100 hosts?",
    a: "On AWS a /25: it has 128 addresses and 123 usable after the 5 AWS reserves. On an ordinary network a /25 gives 126 usable hosts. The Hosts to prefix tab works this out for any count.",
  },
  {
    q: "Can two peered VPCs have overlapping CIDR blocks?",
    a: "No. AWS will not create a VPC peering connection between VPCs with matching or overlapping IPv4 blocks, and a transit gateway does not propagate routes for a VPC whose block overlaps one already attached. Paste your ranges into the Overlap check tab to find clashes before you connect them.",
  },
  {
    q: "How many /64 subnets are in an IPv6 /56?",
    a: "256. A /64 is 8 bits longer than a /56, and 2 to the power of 8 is 256. Each /64 holds 2^64 addresses, about 18.4 quintillion. Enter an IPv6 block such as 2001:db8:1234:1a00::/56 in the Split a block tab to list them.",
  },
  {
    q: "What IPv6 block does AWS give a VPC?",
    a: "An Amazon-provided IPv6 block is a /56 from Amazon's pool; you cannot choose the range. Each subnet takes an IPv6 block of its own from it, normally a /64, and AWS reserves the first four and the last address of each, as it does for IPv4. Tick Add IPv6 in the AWS VPC planner to number each subnet's /64 and get dual-stack Terraform.",
  },
  {
    q: "Does IPv6 have a broadcast address?",
    a: "No. IPv6 has no broadcast; multicast does that job (RFC 4291), so the calculator shows an IPv6 block's first and last address and its total size without subtracting a broadcast address.",
  },
  {
    q: "Which IP range should I use for a VPC?",
    a: "Use a private range: 10.0.0.0/8, 172.16.0.0/12 or 192.168.0.0/16. Pick a block that does not overlap any network you may connect to later, such as an office VPN or another VPC you peer with, because overlapping ranges cannot be routed to each other.",
  },
];

export default function CidrPage() {
  return (
    <ToolShell
      slug="cidr-subnet-calculator"
      lead="Enter a CIDR block such as 10.0.0.0/16, a subnet mask or an IP range to see its range and size and split it into subnets. The other tabs plan an AWS VPC, find the subnet for a number of hosts, and check ranges for overlaps."
      description={description}
      notesHeading="Reading CIDR notation"
      faqs={faqs}
      notes={[
        {
          title: "Every prefix on one page",
          body: (
            <>
              The <Link href="/tools/cidr-subnet-calculator/cheat-sheet">CIDR cheat sheet</Link> lists the mask, size and
              usable addresses of every block from <code>/8</code> to <code>/32</code>.
            </>
          ),
        },
        {
          title: "What the number after the slash means",
          body: (
            <>
              It is how many of the 32 bits are fixed. <code>10.0.0.0/16</code> fixes the first 16 bits, leaving 16
              bits, or 65,536 addresses, for hosts. Each step up halves the block: a <code>/17</code> is half a{" "}
              <code>/16</code>.
            </>
          ),
        },
        {
          title: "Why usable hosts is two fewer than the total",
          body: (
            <>
              The first address identifies the network and the last is the broadcast address, so neither is given to
              a host. The exceptions are <code>/31</code>, used for point-to-point links, and <code>/32</code>, a
              single host.
            </>
          ),
        },
        {
          title: "Why AWS gives you five fewer",
          body: (
            <>
              In every VPC subnet AWS keeps the first four addresses and the last one: the network address, the VPC
              router, DNS, one held for future use, and broadcast. A <code>/28</code>, the smallest subnet AWS
              allows, has 16 addresses and 11 you can use.
            </>
          ),
        },
        {
          title: "IPv6 blocks",
          body: (
            <>
              An IPv6 address has 128 bits, written as eight groups of hex. <code>::</code> stands for a run of zero
              groups, and the calculator prints addresses in the short form RFC 5952 recommends, so{" "}
              <code>2001:0DB8:0:0::1</code> becomes <code>2001:db8::1</code>. There is no broadcast address and no
              mask to subtract, and subnets are sized in <code>/64</code>s rather than by host count:{" "}
              <code>2001:db8::/32</code> is the documentation range, <code>fd00::/8</code> is unique local and{" "}
              <code>fe80::/10</code> is link-local.
            </>
          ),
        },
        {
          title: "Why the planner puts big subnets first",
          body: (
            <>
              A block must start on a multiple of its own size, so a <code>/20</code> cannot follow a{" "}
              <code>/24</code> without a gap. Placing the largest subnets first means each one lands on its boundary
              and the free space is left in one run at the end, ready for more subnets.
            </>
          ),
        },
        {
          title: "Planning a VPC",
          body: (
            <>
              Pick a private range that does not overlap with anything you may peer with later, then split it by tier
              and availability zone. My{" "}
              <Link href="/blog/aws-3-tier-architecture-terraform">3-tier architecture write-up</Link> uses a{" "}
              <code>/16</code> cut into six <code>/24</code> subnets.
            </>
          ),
        },
      ]}
    >
      <CidrCalculator />
    </ToolShell>
  );
}
