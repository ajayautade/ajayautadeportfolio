import type { Metadata } from "next";
import Link from "next/link";
import ToolShell from "@/components/tools/ToolShell";
import CidrCalculator from "@/components/tools/CidrCalculator";
import { site } from "@/lib/site";
import type { Faq } from "@/lib/faq";

const title = "AWS Subnet Calculator (CIDR): IP Range, Mask and Usable IPs";
const description =
  "Free CIDR and AWS VPC subnet calculator: enter a block like 10.0.0.0/16 to get the first and last IP, subnet mask and usable hosts (AWS reserves 5 per subnet), then split it into equal subnets. No sign-up.";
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
    q: "Can I change a VPC's CIDR block after creating it?",
    a: "You cannot change the primary block, but you can add secondary IPv4 blocks to the VPC and create new subnets in them. Existing subnets keep their ranges, so size the primary block with room to grow.",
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
      lead="Enter an IPv4 CIDR block, such as 10.0.0.0/16, to see its IP range, subnet mask and usable addresses, including how many AWS leaves you in a VPC subnet, then split it into equal subnets."
      description={description}
      notesHeading="Reading CIDR notation"
      faqs={faqs}
      notes={[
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
