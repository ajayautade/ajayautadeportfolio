// DRAFT: prices taken from the AWS Price List on 2026-11-15; pricing overview, free tier and EKS Anywhere
// checked against aws.amazon.com/eks/pricing, /eks/eks-anywhere/pricing and /free on 2026-12-07. Review before publishing.
import type { PostMeta } from "@/lib/posts";
import { A, Callout, DataTable, H2, Prose, type Heading } from "@/components/blog/Prose";
import { compareSavingsPlans, estimate, formatUsd, presets, PRICES_AS_OF, type CostInput } from "@/lib/aws-cost";

// Three common cluster sizes in N. Virginia, priced from the same AWS Price List data as the calculator, so the
// table follows each price refresh. The small one is the setup priced line by line below.
const sizes: { name: string; setup: string; input: CostInput }[] = [
  {
    name: "Small",
    setup: "2 × t3.medium, 1 NAT gateway, 1 load balancer in 2 zones",
    input: presets.eks,
  },
  {
    name: "Medium",
    setup: "3 × m7g.large (Graviton), a NAT gateway in each of 3 zones, 1 load balancer",
    input: { ...presets.eks, instanceType: "m7g.large", count: 3, volumeGB: 30, natGateways: 3, lbZones: 3 },
  },
  {
    name: "Larger",
    setup: "6 × m7i.xlarge, a NAT gateway in each of 3 zones, 1 load balancer",
    input: { ...presets.eks, instanceType: "m7i.xlarge", count: 6, volumeGB: 50, natGateways: 3, lbZones: 3 },
  },
];
const pricesAsOf = new Date(`${PRICES_AS_OF}T00:00:00Z`).toLocaleDateString("en-GB", {
  day: "numeric",
  month: "long",
  year: "numeric",
  timeZone: "UTC",
});

const sizeRows = sizes.map((size) => {
  const plans = compareSavingsPlans(size.input);
  const compute1y = plans.find((p) => p.plan === "c1");
  return {
    ...size,
    total: estimate(size.input).total,
    withPlan: compute1y?.total,
  };
});

export const meta: PostMeta = {
  slug: "eks-cluster-cost-per-month",
  title: "Amazon EKS pricing explained: what a small cluster costs per month",
  seoTitle: "Amazon EKS Pricing 2026: Cluster, Auto Mode, Fargate",
  description:
    "EKS pricing in 2026: $73.00 a month per cluster, plus Auto Mode, Fargate, Hybrid Nodes and EKS Anywhere, three cluster sizes priced, and how to cut the bill.",
  date: "2026-11-20",
  updated: "2026-12-23",
  tags: ["AWS", "Kubernetes", "EKS", "Cost"],
  readingMinutes: 11,
  service: "cloud-optimization-reliability",
  project: "gitops-argocd-deployment",
  cta: "Not sure where your own AWS bill goes? I can go through what you run and write up what each part costs and what can go.",
  summary:
    "A small EKS cluster (two t3.medium nodes, one NAT gateway, one Application Load Balancer) costs $197.16 a month in N. Virginia and $211.33 in Mumbai before traffic, at on-demand prices published on 9 December 2026. The control plane alone is $73.00, more than both nodes ($60.74), and rises to $438.00 once the Kubernetes version moves to extended support.",
  faqs: [
    {
      q: "How much does an EKS cluster cost per month?",
      a: "The cluster itself is $0.10 an hour, $73.00 a month, whatever its size. A small working cluster with two t3.medium nodes, one NAT gateway and one Application Load Balancer comes to $197.16 a month in N. Virginia and $211.33 in Mumbai before data transfer.",
    },
    {
      q: "Is there a free tier for Amazon EKS?",
      a: "No. The AWS Free Tier page lists no free allowance for EKS. New AWS accounts get $100 in credits up front and up to $200 over six months, but check in your billing console whether those credits cover EKS before relying on them.",
    },
    {
      q: "What is EKS extended support and what does it cost?",
      a: "Each Kubernetes version gets 14 months of standard support on EKS, then 12 months of extended support. In extended support the cluster fee rises from $0.10 to $0.60 an hour, which takes it from $73.00 to $438.00 a month. Upgrading the version before then avoids the charge.",
    },
    {
      q: "How much does EKS Auto Mode cost?",
      a: "Auto Mode adds a management fee per instance on top of the normal EC2 price. In every example on the EKS pricing page the fee is 12% of the instance's on-demand price; for a t3.medium in N. Virginia that is $0.00499 an hour, about $3.64 a month per node.",
    },
    {
      q: "How much does EKS on Fargate cost?",
      a: "You pay per pod instead of per node: $0.04048 per vCPU-hour and $0.004445 per GB-hour in N. Virginia, billed per second with a one-minute minimum. A pod with 0.25 vCPU and 0.5 GB running all month costs about $9.01, plus the $73.00 cluster fee.",
    },
    {
      q: "How much does EKS Anywhere cost?",
      a: "The EKS Anywhere software is open source and free. The optional enterprise subscription is $24,000 per cluster on a 1-year term, billed $2,000 a month, or $18,000 per cluster per year on a 3-year term, billed $1,500 a month, and it needs an AWS Enterprise Support or Enterprise On-Ramp plan.",
    },
  ],
};

export const headings: Heading[] = [
  { id: "at-a-glance", title: "EKS pricing at a glance" },
  { id: "free-tier", title: "Is there an EKS free tier?" },
  { id: "the-setup", title: "The setup being priced" },
  { id: "the-bill", title: "The bill, line by line" },
  { id: "what-stands-out", title: "What stands out" },
  { id: "by-size", title: "What bigger clusters cost" },
  { id: "not-included", title: "What is not in the table" },
  { id: "extended-support", title: "The charge that catches people out" },
  { id: "fargate-and-auto-mode", title: "Fargate and Auto Mode" },
  { id: "eks-anywhere", title: "EKS Anywhere pricing" },
  { id: "why-expensive", title: "Why EKS feels expensive" },
  { id: "cutting-it", title: "Ways to cut it" },
  { id: "eks-vs-ecs", title: "EKS or ECS: the cost difference" },
  { id: "do-you-need-eks", title: "Do you need EKS yet?" },
];

export default function Article() {
  return (
    <Prose>
      <p>
        &ldquo;How much will Kubernetes on AWS cost us?&rdquo; is usually asked after the cluster exists. The
        honest answer for a small cluster is that the nodes are not the biggest line. This article prices the
        smallest setup I would call usable, one line at a time, so you can swap in your own numbers.
      </p>
      <p>
        All prices are on-demand, in US dollars, from the{" "}
        <A href="https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/index.json">AWS Price List</A>, the
        machine-readable source behind the pricing pages, as published on 9 December 2026. A month is taken as 730 hours. AWS changes prices, so check the{" "}
        <A href="https://aws.amazon.com/eks/pricing/">EKS</A>,{" "}
        <A href="https://aws.amazon.com/ec2/pricing/on-demand/">EC2</A> and{" "}
        <A href="https://aws.amazon.com/vpc/pricing/">VPC</A> pricing pages before relying on any figure here.
        To price your own setup, change the numbers in the{" "}
        <A href="/tools/aws-cost-estimator">EC2 pricing and EKS cost calculator</A>, which uses the same unit prices.
      </p>

      <H2 id="at-a-glance">EKS pricing at a glance</H2>
      <p>
        EKS charges for the cluster itself, then for whatever runs your pods. These are the prices on the{" "}
        <A href="https://aws.amazon.com/eks/pricing/">EKS pricing page</A> as of December 2026; monthly figures use
        730 hours.
      </p>
      <DataTable
        caption="Amazon EKS charges by type"
        head={["Charge", "Price", "Per month"]}
        rows={[
          ["Cluster, Kubernetes version in standard support", "$0.10 / hour", "$73.00"],
          ["Cluster, Kubernetes version in extended support", "$0.60 / hour", "$438.00"],
          ["EC2 worker nodes", "The EC2 price of each instance", "Depends on size"],
          ["EKS Auto Mode fee", "On top of each instance's EC2 price; 12% of it in AWS's examples", "Depends on size"],
          ["Fargate pods (N. Virginia)", "$0.04048 per vCPU-hour, $0.004445 per GB-hour", "About $9.01 for 0.25 vCPU and 0.5 GB"],
          ["Hybrid Nodes (your own servers)", "From $0.020 per vCPU-hour, lower at high volume", "Depends on vCPUs"],
          ["Provisioned control plane (optional, very large clusters)", "From $1.65 / hour extra (XL tier)", "From $1,204.50 extra"],
        ]}
      />
      <p>
        Standard support covers a Kubernetes version for its first 14 months after release on EKS, and extended
        support for the 12 months after that. Disks, public IPv4 addresses, NAT gateways, load balancers and data
        transfer are billed separately, and on a small cluster they add up to more than the nodes, as the table
        further down shows.
      </p>

      <H2 id="free-tier">Is there an EKS free tier?</H2>
      <p>
        No. The cluster fee starts with the first hour, and neither the EKS pricing page nor the{" "}
        <A href="https://aws.amazon.com/free/">AWS Free Tier page</A> lists a free allowance for EKS. New AWS
        accounts get $100 in credits up front, and up to $200 over six months, but the free plan is limited to
        selected services, so check in your billing console whether the credits cover EKS before relying on them.
      </p>
      <p>
        For learning, you do not need EKS at all: a{" "}
        <A href="/blog/kind-multi-node-kubernetes-argocd">multi-node kind cluster</A> runs on a single machine and
        has no cluster fee.
      </p>

      <H2 id="the-setup">The setup being priced</H2>
      <ul>
        <li>One EKS cluster on a Kubernetes version in standard support.</li>
        <li>
          Two <code>t3.medium</code> worker nodes (2 vCPU, 4 GiB each), one per availability zone, each with a 20
          GB gp3 volume.
        </li>
        <li>Nodes in private subnets, with one NAT gateway for outbound traffic.</li>
        <li>One Application Load Balancer in front, across two zones.</li>
      </ul>
      <p>
        This is close to what the Terraform in my <A href="/projects/gitops-argocd-deployment">GitOps project</A>{" "}
        builds: a VPC, an EKS cluster and the tools on top.
      </p>

      <H2 id="the-bill">The bill, line by line</H2>
      <DataTable
        caption="Monthly cost of a small EKS cluster in us-east-1 and ap-south-1"
        head={["Item", "Unit price (N. Virginia)", "N. Virginia / month", "Mumbai / month"]}
        rows={[
          ["EKS control plane", "$0.10 / hour", "$73.00", "$73.00"],
          ["2 × t3.medium nodes", "$0.0416 / hour each", "$60.74", "$65.41"],
          ["NAT gateway, hourly", "$0.045 / hour", "$32.85", "$40.88"],
          ["Application Load Balancer, hourly", "$0.0225 / hour", "$16.43", "$17.45"],
          ["3 public IPv4 addresses", "$0.005 / hour each", "$10.95", "$10.95"],
          ["2 × 20 GB gp3 volumes", "$0.08 / GB-month", "$3.20", "$3.65"],
          [<strong key="t">Total before traffic</strong>, "", <strong key="a">$197.16</strong>, <strong key="b">$211.33</strong>],
        ]}
      />
      <p>
        Mumbai (<code>ap-south-1</code>) unit prices: <code>t3.medium</code> $0.0448 an hour, NAT gateway $0.056 an
        hour, ALB $0.0239 an hour, gp3 $0.0912 per GB-month. The control plane and IPv4 prices are the same in
        both regions. If you run in Mumbai and want a second look at a bill like this, I take on that work, priced in
        rupees, as a{" "}
        <A href="/hire/devops-engineer-india">freelance DevOps engineer in India</A>.
      </p>
      <p>
        The three public addresses are one for the NAT gateway and one per zone for the load balancer. AWS{" "}
        <A href="https://aws.amazon.com/vpc/pricing/">charges for every public IPv4 address</A>, including the ones
        attached to its own services.
      </p>

      <H2 id="what-stands-out">What stands out</H2>
      <p>
        The two machines that run your application are $60.74 of a $197.16 bill, a little under a third. The
        control plane alone costs more than both nodes. The NAT gateway, which does nothing but let private nodes
        reach the internet, costs more than one of them.
      </p>
      <p>
        That is the shape of a small cluster: a fixed platform cost of about $133 a month in N. Virginia before
        the first pod is scheduled. It is the same whether you run two nodes or twenty, which is why EKS looks
        expensive for a single small service and reasonable for a fleet.
      </p>

      <H2 id="by-size">What bigger clusters cost</H2>
      <p>
        The same fixed costs apply at every size; what changes is the nodes. These three setups are priced in N.
        Virginia, on-demand, before traffic, from the AWS Price List as of {pricesAsOf}. The medium and larger
        ones use a NAT gateway in each zone, as you would in production, so losing one zone does not cut the others
        off from the internet.
      </p>
      <DataTable
        caption="Monthly cost of three EKS cluster sizes in us-east-1, before data transfer"
        head={["Size", "Setup", "On-demand / month", "With a 1-year Compute Savings Plan"]}
        rows={sizeRows.map((row) => [
          <strong key="n">{row.name}</strong>,
          row.setup,
          formatUsd(row.total),
          row.withPlan === undefined ? "Not published" : formatUsd(row.withPlan),
        ])}
      />
      <p>
        A Savings Plan is a commitment to an hourly spend for one or three years, and it only discounts the
        instances: the cluster fee, NAT gateways, load balancer, disks and IPv4 addresses stay at their usual
        prices. The last column assumes the commitment exactly covers the nodes, all month, with no upfront
        payment. To change the instance type, count or region, open the{" "}
        <A href="/tools/aws-cost-estimator">EKS cost calculator</A>, which also compares 3-year plans.
      </p>

      <H2 id="not-included">What is not in the table</H2>
      <p>These depend on traffic and usage, so I have left them out instead of guessing:</p>
      <ul>
        <li>
          <strong>NAT gateway data processing</strong>: $0.045 per GB in N. Virginia, $0.056 in Mumbai, on
          everything that passes through it. Pulling container images through NAT adds up quickly.
        </li>
        <li>
          <strong>Load balancer capacity units</strong>: $0.008 per LCU-hour on top of the hourly charge.
        </li>
        <li>
          <strong>Data transfer</strong> out to the internet and between availability zones; the second is explained in{" "}
          <A href="/blog/kubernetes-cross-az-traffic-cost">Kubernetes cross-AZ traffic costs</A>.
        </li>
        <li>
          <strong>Logs and metrics</strong> sent to CloudWatch, and container image storage in ECR.
        </li>
      </ul>

      <H2 id="extended-support">The charge that catches people out</H2>
      <p>
        The $0.10 an hour control plane price applies while your Kubernetes version is in standard support. Once it
        moves to extended support, the{" "}
        <A href="https://aws.amazon.com/eks/pricing/">EKS pricing page</A> adds $0.50 an hour, for $0.60 in total.
      </p>
      <Callout title="In monthly terms">
        <p>
          The control plane goes from $73.00 to $438.00 a month. Nothing about the cluster changes except the
          date. Upgrading Kubernetes on schedule is the cheapest cost optimisation EKS has.{" "}
          <A href="/tools/eks-version-support-calculator">Check when your version&rsquo;s support ends</A>.
        </p>
      </Callout>

      <H2 id="fargate-and-auto-mode">Fargate and Auto Mode</H2>
      <p>
        <strong>Fargate</strong> replaces nodes with per-pod billing: $0.04048 per vCPU-hour and $0.004445 per
        GB-hour in N. Virginia. A pod with 0.25 vCPU and 0.5 GB running all month comes to about $9.01. That is
        attractive for a handful of small pods and gets expensive as the count grows, because you pay for each
        pod&rsquo;s full request around the clock.
      </p>
      <p>
        <strong>EKS Auto Mode</strong> manages the nodes for you and adds a management fee per instance on top of
        the EC2 price, billed per second with a one-minute minimum like EC2 itself. The fee depends on the instance
        type; in every example on the pricing page it is 12% of the instance&rsquo;s on-demand price. For a{" "}
        <code>t3.medium</code> in N. Virginia the Price List shows $0.00499 an hour, about $3.64 a month per node.
        You are paying AWS to do node upgrades and scaling you would otherwise do yourself.{" "}
        <A href="/blog/eks-auto-mode-pricing">EKS Auto Mode pricing</A> has the fee per instance type and the
        break-even against managing nodes yourself.
      </p>
      <p>
        Fargate is also billed per second with a one-minute minimum, from when the image starts downloading until
        the pod stops. <strong>Hybrid Nodes</strong>, for running pods on your own servers joined to an EKS
        cluster, are charged per vCPU-hour from $0.020, with each node counted at no more than 32 vCPUs.
      </p>

      <H2 id="eks-anywhere">EKS Anywhere pricing</H2>
      <p>
        EKS Anywhere runs Kubernetes on your own hardware, in a data centre or at the edge, with no cluster in AWS.
        The software is open source and free to use. What costs money is the optional{" "}
        <A href="https://aws.amazon.com/eks/eks-anywhere/pricing/">Enterprise Subscription</A>, which adds AWS
        support, curated add-on packages and extended Kubernetes version support:
      </p>
      <ul>
        <li>
          <strong>1-year term:</strong> $24,000 per cluster, billed $2,000 a month.
        </li>
        <li>
          <strong>3-year term:</strong> $18,000 per cluster per year, billed $1,500 a month.
        </li>
      </ul>
      <p>
        The price is per cluster, whatever its size, and buying a subscription also requires an AWS Enterprise
        Support or Enterprise On-Ramp plan, which is priced separately. Your hardware and its running costs are on
        top.
      </p>

      <H2 id="why-expensive">Why EKS feels expensive</H2>
      <p>Because most of a small cluster&rsquo;s bill is fixed, and none of it is the application:</p>
      <ul>
        <li>The cluster fee is the same $73.00 a month for two nodes or two hundred.</li>
        <li>
          Private nodes need a NAT gateway, which is billed by the hour and again for every GB that passes through
          it.
        </li>
        <li>Every public IPv4 address is billed, including the ones on AWS&rsquo;s own load balancers.</li>
        <li>An old Kubernetes version silently moves the cluster fee from $73.00 to $438.00 a month.</li>
      </ul>
      <p>
        Spread over many nodes and teams these fixed costs become small. For one small service they dominate,
        which is the case the section below on whether you need EKS yet is about.
      </p>

      <H2 id="cutting-it">Ways to cut it</H2>
      <ul>
        <li>
          <strong>Destroy what is not in use.</strong> A development cluster that exists only during working hours
          costs a fraction of one that runs all month. Every project of mine that creates a cluster ends with{" "}
          <code>terraform destroy</code> for this reason.
        </li>
        <li>
          <strong>Use one NAT gateway, not one per zone,</strong> outside production. It is a single point of
          failure for outbound traffic, which is usually acceptable for a test environment.
        </li>
        <li>
          <strong>Add VPC endpoints for S3 and ECR</strong> so image pulls stop going through the NAT gateway and
          its per-GB charge.
        </li>
        <li>
          <strong>Keep the Kubernetes version in standard support.</strong> See above.
        </li>
        <li>
          <strong>Share one load balancer</strong> between services with an ingress controller, instead of one per
          service.
        </li>
        <li>
          <strong>Set resource requests from measurements,</strong> so you are not paying for nodes that hold
          reserved but unused capacity. The{" "}
          <A href="/tools/kubernetes-resource-calculator">resource calculator</A> shows how requests translate into
          nodes.
        </li>
      </ul>

      <H2 id="eks-vs-ecs">EKS or ECS: the cost difference</H2>
      <p>
        Amazon ECS has no control plane fee: with the EC2 and Fargate launch types you pay only for the instances
        or Fargate capacity your tasks run on, plus the same NAT gateways, load balancers and data transfer. For the small cluster above, that removes
        $73.00 of the $197.16. What you give up is Kubernetes itself: its API, Helm charts and the tools built on
        it. I compare the two in more depth, including operations and skills, in{" "}
        <A href="/blog/ecs-or-eks-small-team">ECS or EKS for a small team</A>, and price a whole small service in{" "}
        <A href="/blog/ecs-fargate-pricing">ECS and Fargate pricing</A>. For the same cluster on Google Cloud and Azure,
        see <A href="/blog/managed-kubernetes-pricing-eks-gke-aks">managed Kubernetes pricing compared</A>.
      </p>

      <H2 id="do-you-need-eks">Do you need EKS yet?</H2>
      <p>
        For one or two services, possibly not. A single EC2 instance running k3s or Docker Compose has no control
        plane fee and no NAT gateway. An <code>m7i-flex.large</code>, the size my{" "}
        <A href="/projects/moviesmonkey">MoviesMonkey</A> deployment ran on, is $0.09576 an hour in N. Virginia,
        about $69.90 a month. For learning and testing, a{" "}
        <A href="/blog/kind-multi-node-kubernetes-argocd">kind cluster</A> costs only the machine it runs on.
      </p>
      <p>
        What you give up is what the control plane fee buys: a managed, highly available API server, and
        integration with IAM and load balancers. Once losing the one instance would be a real outage, or several
        teams are deploying, that fee starts to look cheap.
      </p>
      <p>
        If you already have a cluster and the bill is higher than this article suggests it should be, that is the
        kind of thing an <A href="/services/cloud-optimization-reliability">infrastructure review</A> is for.
      </p>
    </Prose>
  );
}
