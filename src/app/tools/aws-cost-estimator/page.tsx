import type { Metadata } from "next";
import Link from "next/link";
import ToolShell from "@/components/tools/ToolShell";
import AwsCostEstimator from "@/components/tools/AwsCostEstimator";
import { site } from "@/lib/site";

const title = "EC2 Pricing Calculator and EKS Cost Calculator (Monthly)";
const description =
  "Free EC2 pricing calculator and EKS cost calculator: price EC2 instances or an EKS cluster per month, line by line, with NAT gateways, load balancers, public IPv4 and gp3 EBS disks, from AWS's published on-demand prices.";
const path = "/tools/aws-cost-estimator";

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
              The AWS Price List, the machine-readable source behind the pricing pages: Linux, shared tenancy,
              on-demand, in US dollars. The date the prices were taken is shown under the result. AWS changes prices, so
              treat the number as a starting point.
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
              Tax, data transfer out to the internet, load balancer capacity units, CloudWatch, EBS snapshots, Savings
              Plans and Reserved Instances. It also assumes everything runs all month. Use the AWS Pricing Calculator for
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
