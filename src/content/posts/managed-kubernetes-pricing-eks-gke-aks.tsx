// Prices checked on 2026-12-23. EKS and EC2: AWS Price List (as of 2026-12-10). GKE fee, credit, extended channel and
// Autopilot rates: cloud.google.com/kubernetes-engine/pricing. e2-standard-2: Google's general purpose VM price page (Iowa).
// AKS tiers: azure.microsoft.com AKS pricing page and Microsoft Learn; AKS Automatic and D2as v5: Azure Retail Prices API
// (East US). DigitalOcean: its Kubernetes pricing docs. A month is 730 hours.
import type { PostMeta } from "@/lib/posts";
import CodeBlock from "@/components/site/CodeBlock";
import { A, Callout, DataTable, H2, H3, Prose, type Heading } from "@/components/blog/Prose";

export const meta: PostMeta = {
  slug: "managed-kubernetes-pricing-eks-gke-aks",
  title: "Managed Kubernetes pricing compared: what EKS, GKE and AKS charge for a cluster",
  seoTitle: "Kubernetes Cluster Pricing: EKS vs GKE vs AKS",
  description:
    "What a managed Kubernetes cluster costs on EKS, GKE and AKS: the cluster fee, free tiers, old-version charges, and the same two-node cluster priced on each.",
  date: "2026-12-23",
  tags: ["Kubernetes", "EKS", "Cost", "Comparison"],
  readingMinutes: 8,
  service: "cloud-optimization-reliability",
  cta: "Comparing providers, or paying for more clusters than you use? I can look at what you run and write down what each option would cost before you move anything.",
  summary:
    "EKS and GKE both charge $0.10 an hour per cluster, about $73.00 a month. Google credits $74.40 a month back, which covers one zonal or Autopilot cluster. AKS has a free tier without an uptime guarantee and a $73.00 tier with one. On all three the nodes cost more than the fee once a cluster does real work.",
  faqs: [
    {
      q: "Which managed Kubernetes is the cheapest?",
      a: "For one small cluster, GKE or AKS, because both can bring the cluster fee to zero: GKE through a $74.40 monthly credit for one zonal or Autopilot cluster, AKS through its free tier. EKS always charges $0.10 an hour. With several production clusters the fees are the same, and node prices decide.",
    },
    {
      q: "Is the AKS control plane really free?",
      a: "In the Free tier, yes, but it has no financially backed uptime guarantee and Microsoft does not recommend it above 10 nodes. The Standard tier, meant for production, is $73 per cluster per month.",
    },
    {
      q: "What does a Kubernetes cluster cost per month?",
      a: "Two nodes with 2 vCPU and 8 GB each, plus the cluster fee, come to $194.47 on EKS, $97.84 on GKE with the credit and $125.56 on AKS in the Free tier, at on-demand prices in the US. Disks, load balancers, NAT and traffic are extra.",
    },
    {
      q: "Do you pay more for an old Kubernetes version?",
      a: "On EKS, yes: $0.60 an hour instead of $0.10 once a version is in extended support. GKE charges the same total for clusters in its Extended channel past standard support. On AKS it is a tier you choose, at $438 per cluster per month.",
    },
  ],
};

export const headings: Heading[] = [
  { id: "cluster-fee", title: "The cluster fee, side by side" },
  { id: "same-cluster", title: "The same small cluster on each" },
  { id: "several-clusters", title: "What changes with several clusters" },
  { id: "old-versions", title: "The price of an old version" },
  { id: "no-nodes", title: "When you don't manage nodes" },
  { id: "not-included", title: "What the comparison leaves out" },
  { id: "choosing", title: "How I would choose" },
];

const count = `
# AWS: clusters in one region, with their version
aws eks list-clusters --region us-east-1
aws eks describe-cluster --name my-cluster --query 'cluster.[version,upgradePolicy.supportType]'

# Google Cloud: location shows zonal (us-central1-a) or regional (us-central1)
gcloud container clusters list --format="table(name,location,currentMasterVersion,autopilot.enabled)"

# Azure: the tier is in sku.tier
az aks list --query "[].{name:name, tier:sku.tier, version:kubernetesVersion}" -o table
`;

export default function Article() {
  return (
    <Prose>
      <p>
        &ldquo;What does a Kubernetes cluster cost?&rdquo; has two answers. One is the fee the cloud provider charges
        for running the control plane. The other is everything the cluster needs to do any work. Providers compete on
        the first number, and most of your bill is the second.
      </p>
      <p>
        This article puts Amazon EKS, Google Kubernetes Engine and Azure Kubernetes Service next to each other, using
        their published on-demand prices in US dollars on 23 December 2026. A month is 730 hours. For a full EKS bill,
        line by line, see <A href="/blog/eks-cluster-cost-per-month">what an EKS cluster costs per month</A>.
      </p>

      <H2 id="cluster-fee">The cluster fee, side by side</H2>
      <DataTable
        caption="Control plane fee per cluster on EKS, GKE, AKS and DigitalOcean"
        head={["Service", "Fee", "Per month", "Free allowance"]}
        rows={[
          ["Amazon EKS", "$0.10 / hour", "$73.00", "None"],
          ["GKE, any mode", "$0.10 / hour", "$73.00", "$74.40 credit a month per billing account"],
          ["AKS Free tier", "None", "$0", "No uptime guarantee"],
          ["AKS Standard tier", "$0.10 / hour", "$73.00", "None"],
          ["DigitalOcean", "None", "$0", "High availability is $40.00 a month"],
        ]}
      />
      <p>Three details decide whether &ldquo;free&rdquo; applies to you:</p>
      <ul>
        <li>
          <strong>The GKE credit covers one cluster, and not every kind.</strong> It applies to Autopilot and{" "}
          <em>zonal</em> Standard clusters. A regional cluster, which keeps its control plane in several zones, pays
          the full fee. Unused credit does not roll over.
        </li>
        <li>
          <strong>The AKS Free tier has no financially backed uptime guarantee.</strong> Microsoft describes it as a
          tier for experiments and development, and does not recommend it above 10 nodes. The Standard tier
          guarantees 99.95% for the API server with availability zones, or 99.9% without.
        </li>
        <li>
          <strong>The basic DigitalOcean control plane is not highly available.</strong> That is the $40.00 option.
        </li>
      </ul>
      <p>
        Sources: <A href="https://aws.amazon.com/eks/pricing/">EKS pricing</A>,{" "}
        <A href="https://cloud.google.com/kubernetes-engine/pricing">GKE pricing</A>,{" "}
        <A href="https://azure.microsoft.com/en-us/pricing/details/kubernetes-service/">AKS pricing</A>,{" "}
        <A href="https://learn.microsoft.com/en-us/azure/aks/free-standard-pricing-tiers">AKS tiers</A> and{" "}
        <A href="https://docs.digitalocean.com/products/kubernetes/details/pricing/">DigitalOcean Kubernetes pricing</A>.
      </p>
      <Callout title="Check your Azure invoice">
        <p>
          Azure&rsquo;s public price list also contains a meter called <code>FreeTierInfrastructureCost</code>, at
          $0.05 an hour and dated 1 October 2026. The AKS pricing page still says the Free tier is free, and I found no
          Microsoft page that explains the meter. If you rely on the Free tier, look for that name in your cost
          analysis.
        </p>
      </Callout>

      <H2 id="same-cluster">The same small cluster on each</H2>
      <p>
        Two Linux nodes with 2 vCPU and 8 GB of memory, on demand, in a US region. I picked a low-cost x86 machine from
        each provider, so these are similar and not identical: the AWS type is burstable, and the Google type is from
        its cost-optimised family.
      </p>
      <DataTable
        caption="Monthly price of one cluster with two 2 vCPU, 8 GB nodes, before disks, load balancers and traffic"
        head={["Service", "Node", "Two nodes", "Cluster fee", "Total"]}
        rows={[
          ["EKS, N. Virginia", "t3.large, $0.0832 / hour", "$121.47", "$73.00", "$194.47"],
          ["GKE zonal, Iowa", "e2-standard-2, $0.0670 / hour", "$97.84", "$0 after credit", "$97.84"],
          ["GKE regional, Iowa", "e2-standard-2, $0.0670 / hour", "$97.84", "$73.00", "$170.84"],
          ["AKS Free, East US", "D2as v5, $0.086 / hour", "$125.56", "$0", "$125.56"],
          ["AKS Standard, East US", "D2as v5, $0.086 / hour", "$125.56", "$73.00", "$198.56"],
        ]}
      />
      <p>
        The cheapest row is about half of the most expensive one, and most of that gap is the cluster fee. Compare
        the rows you would run in production (EKS, GKE regional, AKS Standard) and the distance shrinks to $27.72. At
        that point the machine type you choose matters more than the provider. Arm nodes, for example, are cheaper than
        their x86 equivalents on AWS. The{" "}
        <A href="/tools/aws-cost-estimator">EKS cost calculator</A> shows the difference for your region.
      </p>

      <H2 id="several-clusters">What changes with several clusters</H2>
      <p>The fee is per cluster, so it grows with how you split your environments and not with how much you run.</p>
      <DataTable
        caption="Cluster fees per month for one, three and five clusters"
        head={["Clusters", "EKS", "GKE", "AKS"]}
        rows={[
          ["1", "$73.00", "$0 to $73.00", "$0 (Free) or $73.00 (Standard)"],
          ["3: dev, staging, production", "$219.00", "$144.60 with one eligible for the credit", "$73.00 with only production on Standard"],
          ["5", "$365.00", "$290.60 with one eligible for the credit", "$73.00 to $365.00"],
        ]}
      />
      <p>
        This is where AKS stands out for small teams: test clusters can stay in the Free tier. On EKS and GKE the usual
        answer is fewer clusters. One non-production cluster with a namespace for each environment costs one fee, as
        long as you set quotas and access rules between them. Find out what you have first:
      </p>
      <CodeBlock lang="bash" title="List clusters, tiers and versions" code={count} />

      <H2 id="old-versions">The price of an old version</H2>
      <p>
        Kubernetes releases about three versions a year, and each provider supports a version for a limited time. What
        happens afterwards differs, and it is the most expensive surprise in this comparison.
      </p>
      <DataTable
        caption="What each provider charges for a cluster on an old Kubernetes version"
        head={["Service", "Per month", "How you get there"]}
        rows={[
          ["EKS extended support", "$438.00", "By default, when standard support for your version ends"],
          ["GKE Extended channel", "$438.00", "Only for clusters you put in that channel, after standard support ends"],
          ["AKS Premium tier", "$438.00", "You choose the tier to get long-term support"],
        ]}
      />
      <p>
        The amount is the same everywhere: $0.60 an hour in total. The difference is consent. An EKS cluster moves to the
        higher price by itself unless you changed its upgrade policy, so a forgotten test cluster can cost more than its
        nodes. The <A href="/tools/eks-version-support-calculator">EKS version support calculator</A> shows the date for
        each version.
      </p>

      <H2 id="no-nodes">When you don&rsquo;t manage nodes</H2>
      <p>All three sell a mode in which the provider runs the nodes too. They charge for it in different ways.</p>
      <H3>EKS Auto Mode</H3>
      <p>
        The normal cluster fee, the EC2 price of each instance, and a management fee per instance. For general-purpose
        instances that is 12% of the on-demand price. I worked through it in{" "}
        <A href="/blog/eks-auto-mode-pricing">EKS Auto Mode pricing</A>.
      </p>
      <H3>GKE Autopilot</H3>
      <p>
        For ordinary workloads you pay for what your pods request, not for nodes: $0.0445 per vCPU-hour and $0.0049225
        per GiB-hour in Iowa. A pod that requests 0.5 vCPU and 2 GiB costs $23.43 for a full month. The first cluster is
        covered by the credit, which makes this an inexpensive way to run two or three small pods. Requests
        that are twice what a pod needs are billed in full, so measure them.
      </p>
      <H3>AKS Automatic</H3>
      <p>
        A higher cluster fee of $0.16 an hour, or $116.80 a month, plus the virtual machines, plus a charge per vCPU that
        starts at $0.007841 an hour for general-purpose machines in East US.
      </p>

      <H2 id="not-included">What the comparison leaves out</H2>
      <p>These exist on every provider, and on a small cluster they often add up to more than the cluster fee:</p>
      <ul>
        <li>
          <strong>Load balancers and public IP addresses.</strong> Usually one load balancer for each cluster, or more if
          every service gets its own.
        </li>
        <li>
          <strong>NAT for private nodes.</strong> On AWS a gateway is $32.85 a month in N. Virginia before any traffic, as
          the <A href="/blog/aws-nat-gateway-cost">NAT gateway article</A> explains.
        </li>
        <li>
          <strong>Traffic between zones and out to the internet.</strong> Kubernetes spreads traffic across zones unless
          you tell it not to. On AWS that is{" "}
          <A href="/blog/kubernetes-cross-az-traffic-cost">a separate charge</A>.
        </li>
        <li>
          <strong>Logs and metrics.</strong> Managed logging is billed by volume, and a chatty application can make it the
          largest line.
        </li>
        <li>
          <strong>Someone&rsquo;s time.</strong> Upgrades, add-ons and access rules take about the same effort on each.
        </li>
      </ul>

      <H2 id="choosing">How I would choose</H2>
      <p>
        Not by the cluster fee. $73.00 a month is less than a few hours of anyone&rsquo;s time, and moving to another
        cloud costs far more than that. In this order:
      </p>
      <ol>
        <li>
          <strong>Where your data and accounts already are.</strong> A cluster next to your database beats a cheaper one in
          another cloud.
        </li>
        <li>
          <strong>Whether you need Kubernetes at all.</strong> For one or two services, a simpler container service is
          often enough. The <A href="/blog/do-you-need-kubernetes-small-team">Kubernetes checklist for small teams</A> and
          the comparison of <A href="/blog/ecs-fargate-pricing">ECS and Fargate prices</A> are a good start.
        </li>
        <li>
          <strong>For learning or a side project,</strong> use a free option: GKE&rsquo;s credit, the AKS Free tier, or{" "}
          <A href="/blog/kind-multi-node-kubernetes-argocd">kind on one machine</A>.
        </li>
        <li>
          <strong>Then tune the nodes.</strong> Right-sized requests, Arm machines and a commitment on the part that never
          turns off will save more than changing providers.
        </li>
      </ol>
      <p>
        My own work is mostly on AWS, so treat the Google and Azure figures as a reading of their price pages and not as
        experience of running them. If you want a second opinion on an existing cluster bill, that is what my{" "}
        <A href="/services/cloud-optimization-reliability">cost and reliability review</A> is for.
      </p>
    </Prose>
  );
}
