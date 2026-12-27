import type { Metadata } from "next";
import Link from "next/link";
import ToolShell from "@/components/tools/ToolShell";
import AwsCostEstimator from "@/components/tools/AwsCostEstimator";
import { regions } from "@/lib/aws-cost";
import { site } from "@/lib/site";
import type { Faq } from "@/lib/faq";

const title = "EC2 Pricing and EKS Cost Calculator";
const description =
  "Free EC2 pricing and EKS cost calculator: monthly cost line by line, with NAT gateways, load balancers, IPv4 and EBS, from AWS prices, plus Savings Plans.";
const path = "/tools/aws-cost-estimator";

const faqs: Faq[] = [
  {
    q: "Why is my AWS bill higher than the estimate?",
    a: "The estimate covers instances, the EKS control plane, NAT gateways, load balancers, public IPv4 and disks. Bills also carry data transfer, snapshots, logs, support plans and tax. Check data transfer first, because it is the part people expect least.",
  },
  {
    q: "Is a Savings Plan worth it for a small setup?",
    a: "It is if the instances run all day and you expect to keep that much compute for a year. Commit to less than you use now, because you pay for the commitment whether you use it or not. The comparison above shows the difference for your numbers.",
  },
];

export const metadata: Metadata = {
  title,
  description,
  alternates: { canonical: path },
  openGraph: { title: `${title} | ${site.name}`, description, url: path },
};

export default function AwsCostPage() {
  return (
    <ToolShell
      slug="aws-cost-estimator"
      lead="An EC2 pricing calculator and EKS cost calculator in one: price a few EC2 instances or a small EKS cluster per month, line by line, from AWS's published on-demand prices."
      description={description}
      faqs={faqs}
      notesHeading="What goes into the number"
      notes={[
        {
          title: "How do I calculate EC2 cost per month?",
          body: (
            <>
              Multiply the instance&apos;s hourly on-demand price by the hours it runs; this calculator uses 730 hours
              for a full month. Then add what sits around it: the gp3 EBS disk per GB, a public IPv4 address per hour,
              and a NAT gateway or load balancer if you use one. Choose a region and instance type above and each of
              those appears as its own line.
            </>
          ),
        },
        {
          title: "How much does an EKS cluster cost per month?",
          body: (
            <>
              The control plane alone is $0.10 an hour, which is $73.00 for a 730-hour month, before any nodes. The
              nodes are EC2 instances priced as above, and most clusters also pay for a NAT gateway and a load
              balancer. The default setup in this calculator is a typical small cluster; change the node count and
              instance type to price your own.
            </>
          ),
        },
        {
          title: "How is this different from the AWS Pricing Calculator?",
          body: (
            <>
              This one is quicker and covers less: on-demand Linux prices for EC2 and EKS, with the network lines
              people forget shown up front. The{" "}
              <a href="https://calculator.aws/" target="_blank" rel="noopener noreferrer">
                AWS Pricing Calculator
              </a>{" "}
              covers every service and discount, and is the one to use for a budget.
            </>
          ),
        },
        {
          title: "Where the prices come from",
          body: (
            <>
              The AWS Price List bulk files, the machine-readable source behind the pricing pages: Linux, shared
              tenancy, on-demand, in US dollars, for {regions.length} regions and the current burstable, general
              purpose, compute and memory families, Intel, AMD and Graviton. The Savings Plans rates come from the
              Savings Plans price list for the same instances. The date the prices were taken is shown under the
              result. AWS changes prices, so treat the number as a starting point.
            </>
          ),
        },
        {
          title: "What do Savings Plans save?",
          body: (
            <>
              Tick &ldquo;Compare with Savings Plans&rdquo; to see the same setup with the instances on a Compute or
              EC2 Instance Savings Plan, for 1 or 3 years with no upfront payment. A Savings Plan is a commitment to
              spend a set amount an hour for the whole term, and it only discounts compute: the EKS cluster fee, NAT
              gateways, load balancers, EBS disks and public IPv4 addresses are billed as before.
            </>
          ),
        },
        {
          title: "What about Spot instances?",
          body: (
            <>
              Spot prices are not part of the AWS Price List and change often, so this calculator does not show them.
              Check the current Spot price for your instance type in the EC2 console before you plan around it.
            </>
          ),
        },
        {
          title: "The lines people forget",
          body: (
            <>
              A NAT gateway costs money every hour it exists, plus a charge per GB it processes. Every public IPv4
              address is billed, including the ones AWS puts on your load balancer and NAT gateway. On a small cluster
              these can cost more than the nodes.
            </>
          ),
        },
        {
          title: "EKS extended support",
          body: (
            <>
              The control plane is $0.10 an hour while your Kubernetes version is in standard support. When it moves to
              extended support the price rises to $0.60 an hour, six times as much, until you upgrade.
            </>
          ),
        },
        {
          title: "What is not included",
          body: (
            <>
              Tax, data transfer out to the internet, load balancer capacity units, CloudWatch, EBS snapshots, Spot,
              Reserved Instances and Savings Plans with an upfront payment. It also assumes everything runs all month. Use the AWS Pricing Calculator for
              a quote you can budget against.
            </>
          ),
        },
        {
          title: "The worked example",
          body: (
            <>
              The default EKS setup is the one priced in my{" "}
              <Link href="/blog/eks-cluster-cost-per-month">article on what a small EKS cluster costs per month</Link>,
              which also covers ways to bring the bill down.
            </>
          ),
        },
      ]}
    >
      <AwsCostEstimator />
    </ToolShell>
  );
}
