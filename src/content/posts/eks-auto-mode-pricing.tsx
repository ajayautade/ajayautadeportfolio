import type { PostMeta } from "@/lib/posts";
import { A, Callout, DataTable, H2, Prose, type Heading } from "@/components/blog/Prose";
import CodeBlock from "@/components/site/CodeBlock";
import { compareSavingsPlans, estimate, formatUsd, HOURS_PER_MONTH, instanceTypes, presets, PRICES_AS_OF, type CostInput } from "@/lib/aws-cost";

/**
 * EKS Auto Mode management fee, USD per instance-hour, US East (N. Virginia). Read from the AWS Price List,
 * AmazonEKS offer file for us-east-1, published 15 December 2026, checked 22 December 2026:
 * https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/AmazonEKS/current/us-east-1/index.json
 * (products with operation "EKSAutoUsage"). EC2 prices come from src/lib/aws-cost.ts.
 */
const AUTO_FEE: Record<string, number> = {
  "t3.medium": 0.00499,
  "c7g.large": 0.0087,
  "m7g.large": 0.00979,
  "m7i.large": 0.0121,
  "r7g.large": 0.01285,
  "c7i.xlarge": 0.02142,
  "m7i.xlarge": 0.02419,
  "r7i.xlarge": 0.03175,
  "m7i.2xlarge": 0.04838,
};

/**
 * GPU types are not in the site's price data, so their EC2 on-demand Linux price is fixed here too: AWS Price List,
 * AmazonEC2 us-east-1, checked 22 December 2026.
 */
const GPU: { name: string; ec2: number; fee: number }[] = [
  { name: "g6.xlarge", ec2: 0.8048, fee: 0.06277 },
  { name: "g5.xlarge", ec2: 1.006, fee: 0.07847 },
  { name: "p5.48xlarge", ec2: 55.04, fee: 2.64192 },
];

const REGION = presets.eks.region;
const typeOf = (name: string) => instanceTypes.find((t) => t.name === name)!;
const perHour = (n: number) => `$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 5 })}`;
const share = (fee: number, price: number) => `${((fee / price) * 100).toFixed(1)}%`;
const monthly = (hourly: number, count = 1) => hourly * HOURS_PER_MONTH * count;

const pricesAsOf = new Date(`${PRICES_AS_OF}T00:00:00Z`).toLocaleDateString("en-GB", {
  day: "numeric",
  month: "long",
  year: "numeric",
  timeZone: "UTC",
});

const feeRows = Object.entries(AUTO_FEE).map(([name, fee]) => {
  const type = typeOf(name);
  const ec2 = type.hourly[REGION];
  return [name, `${type.vcpu} / ${type.memGiB} GiB`, perHour(ec2), perHour(fee), formatUsd(monthly(fee)), share(fee, ec2)];
});

/** The two larger clusters are the ones priced in the EKS cost article, so the totals agree. */
const clusters: { name: string; input: CostInput }[] = [
  { name: "3 × m7g.large", input: { ...presets.eks, instanceType: "m7g.large", count: 3, volumeGB: 30, natGateways: 3, lbZones: 3 } },
  { name: "6 × m7i.xlarge", input: { ...presets.eks, instanceType: "m7i.xlarge", count: 6, volumeGB: 50, natGateways: 3, lbZones: 3 } },
  { name: "20 × m7i.2xlarge", input: { ...presets.eks, instanceType: "m7i.2xlarge", count: 20, volumeGB: 50, natGateways: 3, lbZones: 3 } },
];
const clusterRows = clusters.map(({ name, input }) => {
  const total = estimate(input).total;
  const fee = monthly(AUTO_FEE[input.instanceType], input.count);
  return [name, formatUsd(total), formatUsd(fee), formatUsd(total + fee), `+${((fee / total) * 100).toFixed(1)}%`];
});

/** One m7i.xlarge under each purchase option. The fee column never changes. */
const planRows = compareSavingsPlans({ ...presets.eks, instanceType: "m7i.xlarge", count: 1 })
  .filter((row) => ["od", "c1", "c3"].includes(row.plan))
  .map((row) => [
    row.label,
    formatUsd(row.computeMonthly),
    formatUsd(monthly(AUTO_FEE["m7i.xlarge"])),
    share(AUTO_FEE["m7i.xlarge"], row.hourly),
  ]);

export const meta: PostMeta = {
  slug: "eks-auto-mode-pricing",
  title: "EKS Auto Mode pricing: the fee per instance, and when it is worth paying",
  seoTitle: "EKS Auto Mode Pricing: Fee per Instance, With Examples",
  description:
    "What EKS Auto Mode costs on top of EC2: the fee for common instance types, monthly totals against managed node groups, and why Savings Plans don't lower it.",
  date: "2026-12-22",
  tags: ["AWS", "Kubernetes", "EKS", "Cost"],
  readingMinutes: 9,
  service: "cloud-optimization-reliability",
  project: "gitops-argocd-deployment",
  cta: "Weighing Auto Mode against node groups or your own Karpenter? I can price both on the nodes you actually run and write up what you would gain and give up.",
  summary:
    "EKS Auto Mode adds an hourly fee per instance on top of the normal EC2 price and the $0.10 an hour cluster fee. For general-purpose instances it is 12% of the on-demand price: $17.66 a month for an m7i.xlarge in N. Virginia. GPU types pay a lower share. Savings Plans, Reserved Instances and Spot lower the EC2 price but not the fee.",
  faqs: [
    {
      q: "How much does EKS Auto Mode cost?",
      a: "You pay the EC2 price of each instance, a management fee per instance, and the normal $0.10 an hour for the cluster. In N. Virginia the fee is $0.0121 an hour for an m7i.large and $0.02419 an hour for an m7i.xlarge, which is 12% of the on-demand price in both cases.",
    },
    {
      q: "Do Savings Plans reduce the EKS Auto Mode fee?",
      a: "No. Savings Plans and Reserved Instances reduce the EC2 price of Auto Mode instances, and Spot does too, but AWS charges the Auto Mode fee independently of how the instance was bought. The fee stays the same, so it becomes a larger share of a discounted instance.",
    },
    {
      q: "Is EKS Auto Mode more expensive than managed node groups?",
      a: "For the same instances, yes. Managed node groups have no fee of their own, while Auto Mode adds 12% of the on-demand price on general-purpose instances. It can still cost less overall if it runs fewer or smaller nodes: at on-demand prices, using 10.7% less EC2 capacity cancels the fee out.",
    },
    {
      q: "Can I mix EKS Auto Mode with managed node groups?",
      a: "Yes. A cluster can run Auto Mode nodes next to managed node groups, self-managed nodes or Karpenter, and the fee applies only to instances Auto Mode launches and manages. Use the eks.amazonaws.com/compute-type label to control which pods go where.",
    },
  ],
};

export const headings: Heading[] = [
  { id: "how-it-is-billed", title: "How Auto Mode is billed" },
  { id: "fee-by-instance", title: "The fee by instance type" },
  { id: "worked-totals", title: "Monthly totals against node groups" },
  { id: "discounts", title: "Savings Plans, Reserved Instances and Spot" },
  { id: "default-pools", title: "What the default node pools cost you" },
  { id: "what-the-fee-buys", title: "What the fee buys" },
  { id: "what-it-does-not", title: "What it does not cover" },
  { id: "break-even", title: "When the fee pays for itself" },
  { id: "worth-it", title: "When it is worth it, and when not" },
  { id: "check-your-bill", title: "Check it on your own bill" },
];

const lookup = `
# The Auto Mode fee for one instance type, from the public AWS Price List (no AWS account needed)
curl -s https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/AmazonEKS/current/us-east-1/index.json |
  jq -r '.terms.OnDemand as $t | .products[]
    | select(.attributes.operation == "EKSAutoUsage" and .attributes.instancetype == "m7i.large")
    | $t[.sku][].priceDimensions[].description'

$0.01210 per hour for EKS Auto Mode management of m7i.large in US East (N. Virginia)
`;

const nodePool = `
apiVersion: karpenter.sh/v1
kind: NodePool
metadata:
  name: flexible
spec:
  template:
    spec:
      nodeClassRef:
        group: eks.amazonaws.com
        kind: NodeClass
        name: default
      requirements:
        - key: eks.amazonaws.com/instance-category
          operator: In
          values: ["c", "m", "r"]
        - key: kubernetes.io/arch
          operator: In
          values: ["arm64", "amd64"]
        - key: karpenter.sh/capacity-type
          operator: In
          values: ["spot", "on-demand"]
  limits:
    cpu: "64"
    memory: 256Gi
`;

const costExplorer = `
aws ce get-cost-and-usage \\
  --time-period Start=2026-11-01,End=2026-12-01 \\
  --granularity MONTHLY \\
  --metrics UnblendedCost UsageQuantity \\
  --filter '{"Dimensions": {"Key": "OPERATION", "Values": ["EKSAutoUsage"]}}' \\
  --group-by Type=DIMENSION,Key=USAGE_TYPE
`;

export default function Article() {
  return (
    <Prose>
      <p>
        EKS Auto Mode hands the worker nodes to AWS: it picks the instances, adds and removes them, patches them and
        replaces them. You pay for that with a fee on every instance it runs. The{" "}
        <A href="https://aws.amazon.com/eks/pricing/">EKS pricing page</A> shows the fee in a table you have to load by
        region, so this article puts numbers on it: what it is per instance type, what it adds to a whole cluster, and
        what has to be true for it to pay off.
      </p>
      <p>
        Fees are from the{" "}
        <A href="https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/index.json">AWS Price List</A> file for Amazon
        EKS published on 15 December 2026, and EC2 prices from the same source as of {pricesAsOf}. Everything is
        in US dollars for Linux in N. Virginia, with a month of {HOURS_PER_MONTH} hours. For the rest of an EKS bill
        (control plane, NAT gateways, Fargate), see{" "}
        <A href="/blog/eks-cluster-cost-per-month">what an EKS cluster costs per month</A>.
      </p>

      <H2 id="how-it-is-billed">How Auto Mode is billed</H2>
      <p>A cluster with Auto Mode has three charges for compute and management:</p>
      <ul>
        <li>
          <strong>The cluster fee.</strong> $0.10 an hour, the same as any EKS cluster, or $0.60 once the Kubernetes
          version is in extended support.
        </li>
        <li>
          <strong>The EC2 price</strong> of each instance, billed by EC2 as usual.
        </li>
        <li>
          <strong>The Auto Mode fee</strong> for each instance Auto Mode launches and manages. It depends on the
          instance type, and is billed per second with a one-minute minimum.
        </li>
      </ul>
      <p>
        There is no separate charge for turning Auto Mode on. With no Auto Mode instances running, there is no fee. If
        the cluster also has managed node groups, their instances do not pay it. AWS asks organisations planning more
        than 150 Auto Mode nodes to contact their account team for pricing.
      </p>

      <H2 id="fee-by-instance">The fee by instance type</H2>
      <DataTable
        caption="EKS Auto Mode fee for common instance types in us-east-1"
        head={["Instance", "vCPU / memory", "EC2 per hour", "Auto fee per hour", "Fee per month", "Share"]}
        rows={feeRows}
      />
      <p>
        The share is 12% on every row, and the same holds for all 72 general-purpose, compute, memory and burstable
        types in the cost calculator&rsquo;s price data that Auto Mode can run, in N. Virginia, Ireland and Mumbai. So
        for ordinary nodes, take the on-demand price in your region and multiply by 0.12. For an{" "}
        <code>m7i.large</code> that is $0.0121 an hour, and for an <code>m7i.xlarge</code> $0.02419 an hour, or $17.66 a
        month.
      </p>
      <p>GPU instances are where that rule breaks. Their fee is higher in dollars but a smaller share of the price:</p>
      <DataTable
        caption="EKS Auto Mode fee for three GPU instance types in us-east-1"
        head={["Instance", "EC2 per hour", "Auto fee per hour", "Fee per month", "Share"]}
        rows={GPU.map((g) => [g.name, perHour(g.ec2), perHour(g.fee), formatUsd(monthly(g.fee)), share(g.fee, g.ec2)])}
      />
      <p>To look up any other type, or another region, read it from the Price List:</p>
      <CodeBlock lang="bash" title="Look up one fee" code={lookup} />

      <H2 id="worked-totals">Monthly totals against node groups</H2>
      <p>
        <A href="https://docs.aws.amazon.com/eks/latest/userguide/managed-node-groups.html">Managed node groups</A> have
        no fee of their own, and neither do self-managed nodes, so for the same instances the difference is exactly the
        Auto Mode fee. These totals include the control plane, nodes, gp3 volumes, three NAT gateways, one load balancer
        and public IPv4 addresses, before traffic. The first two are the medium and larger clusters from the{" "}
        <A href="/blog/eks-cluster-cost-per-month">EKS cost article</A>.
      </p>
      <DataTable
        caption="Monthly cost of three clusters with managed node groups and with Auto Mode, us-east-1, on-demand"
        head={["Nodes", "Node groups", "Auto Mode fee", "With Auto Mode", "Change"]}
        rows={clusterRows}
      />
      <p>
        The fee is 12% of the instances, not of the bill, so it moves a small cluster&rsquo;s total by less than that.
        The more of your bill is EC2, the closer the increase gets to 12%. To see your own split, price the
        nodes in the <A href="/tools/aws-cost-estimator">EKS cost calculator</A> and add 12% of the instance line.
      </p>

      <H2 id="discounts">Savings Plans, Reserved Instances and Spot</H2>
      <p>
        All EC2 purchase options work with Auto Mode, but none of them touch the fee. The pricing page says Auto Mode
        charges are independent of the purchase option, and the{" "}
        <A href="https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/amazon-ec2-managed-instances.html">
          EC2 managed instances guide
        </A>{" "}
        gives this exact case: a Savings Plan reduces the instance rate, while the EKS charge stays as it was. So the
        better your EC2 discount, the bigger the fee looks next to it:
      </p>
      <DataTable
        caption="One m7i.xlarge for a month under three purchase options, us-east-1"
        head={["Purchase option", "EC2 per month", "Auto Mode fee", "Fee as a share"]}
        rows={planRows}
      />
      <p>
        The Savings Plan rows are the no-upfront Compute plans. Spot behaves the same way: the instance gets cheaper and
        the fee does not, so a cluster that runs mostly on Spot pays proportionally the most for Auto Mode.
      </p>

      <H2 id="default-pools">What the default node pools cost you</H2>
      <p>
        Auto Mode comes with two{" "}
        <A href="https://docs.aws.amazon.com/eks/latest/userguide/set-builtin-node-pools.html">built-in node pools</A>,{" "}
        <code>general-purpose</code> and <code>system</code>. Their limits affect the bill more than the fee does:
      </p>
      <ul>
        <li>
          <strong>On-demand only.</strong> Neither uses Spot.
        </li>
        <li>
          <strong>No Graviton in general-purpose.</strong> It launches only <code>amd64</code> instances. The Arm types
          in the tables above need your own node pool.
        </li>
        <li>
          <strong>C, M and R families, generation 5 or newer.</strong> No burstable T instances, so the{" "}
          <code>t3.medium</code> nodes many small clusters run on are not what you get by default. Auto Mode also skips
          nano, micro and small sizes and anything with a single vCPU.
        </li>
        <li>
          <strong>No resource limits.</strong> AWS&rsquo;s{" "}
          <A href="https://docs.aws.amazon.com/eks/latest/userguide/auto-cost-control.html">cost guide for Auto Mode</A>{" "}
          points out that the built-in pools can keep growing with your workloads.
        </li>
      </ul>
      <p>
        You cannot edit the built-in pools, but you can add your own. This one allows Graviton and Spot, and stops at a
        ceiling:
      </p>
      <CodeBlock lang="yaml" title="nodepool.yaml" code={nodePool} />
      <p>
        Only allow <code>arm64</code> if your images are built for it, and Spot for workloads that survive an
        interruption. If the limit is reached, new pods stay Pending, so set it above your real peak.
      </p>

      <H2 id="what-the-fee-buys">What the fee buys</H2>
      <p>
        The <A href="https://docs.aws.amazon.com/eks/latest/userguide/automode.html">Auto Mode documentation</A> lists
        what moves to AWS:
      </p>
      <ul>
        <li>
          <strong>Node scaling</strong> based on Karpenter: nodes are added for pods that do not fit, and removed or
          replaced with cheaper ones when load drops.
        </li>
        <li>
          <strong>Node images and patching.</strong> AWS chooses a locked-down Bottlerocket image and replaces every node
          within 21 days.
        </li>
        <li>
          <strong>Parts you would otherwise install and upgrade:</strong> the VPC CNI, kube-proxy, CoreDNS, the EBS CSI
          driver, the AWS Load Balancer Controller and Karpenter itself.
        </li>
        <li>
          <strong>Version upgrades of the nodes.</strong> When you upgrade the control plane, Auto Mode replaces the nodes
          to match, within your disruption budgets.
        </li>
      </ul>

      <H2 id="what-it-does-not">What it does not cover</H2>
      <ul>
        <li>
          <strong>The control plane upgrade is still your job.</strong> Auto Mode does not change the version support
          dates, and a cluster left on an old version still pays for extended support. The{" "}
          <A href="/tools/eks-version-support-calculator">EKS version support calculator</A> shows when that starts.
        </li>
        <li>
          <strong>Everything else AWS bills:</strong> disks, load balancers, public IPv4 addresses, NAT gateways and{" "}
          <A href="/blog/kubernetes-cross-az-traffic-cost">traffic between zones</A>. Auto Mode creates load
          balancers for you, and you pay the normal price for them.
        </li>
        <li>
          <strong>Your workloads.</strong> Requests that are twice what a pod uses still buy twice the nodes, now with a
          fee on top.
        </li>
        <li>
          <strong>Access to the node.</strong> There is no SSH or SSM, no custom image and no Windows. Agents that need
          the host have to run as DaemonSets.
        </li>
      </ul>
      <Callout title="Instances you may not see">
        <p>
          Since 22 April 2026, new Auto Mode instances are hidden from the EC2 console and from{" "}
          <code>describe-instances</code> by default. They are still billed, and still show up in{" "}
          <code>kubectl get nodes</code> and in your cost reports. Scripts that count instances to check spending will
          miss them.
        </p>
      </Callout>

      <H2 id="break-even">When the fee pays for itself</H2>
      <p>
        There are two ways to earn the fee back: fewer nodes, or fewer hours of someone&rsquo;s time.
      </p>
      <p>
        <strong>Nodes.</strong> With a fee of 12% on on-demand prices, Auto Mode costs the same as node groups when it runs 10.7% less
        EC2 (1 &minus; 1 &divide; 1.12). A node group that was sized once and never revisited may have that much slack. A cluster that already runs
        Karpenter probably does not, because Auto Mode scales nodes with the same engine.
        With discounted instances the bar is higher, since the fee is a larger share.
      </p>
      <p>
        Check the slack before you decide. Compare what is requested with what the nodes offer:
      </p>
      <CodeBlock lang="bash" code={`kubectl describe nodes | grep -A 8 "Allocated resources"`} />
      <p>
        If requests fill a small part of each node, consolidation has something to remove. The{" "}
        <A href="/tools/kubernetes-resource-calculator">Kubernetes resource calculator</A> shows how many pods of a given
        size fit on a node.
      </p>
      <p>
        <strong>Time.</strong> Divide the monthly fee by what an hour of the person who looks after your nodes costs. For
        three <code>m7g.large</code> nodes the fee is $21.44 a month, which very little engineering time will beat. For
        twenty <code>m7i.2xlarge</code> it is $706.35 a month, and at that size it is a fair question whether node
        upgrades and add-ons take that much of someone&rsquo;s month.
      </p>

      <H2 id="worth-it">When it is worth it, and when not</H2>
      <p>Auto Mode is a good fit when:</p>
      <ul>
        <li>The cluster is small to medium and nobody&rsquo;s job is running Kubernetes nodes.</li>
        <li>Load changes through the day and the current node groups do not follow it.</li>
        <li>Node upgrades keep getting postponed, along with the security patches in them.</li>
      </ul>
      <p>Stay with node groups or your own Karpenter when:</p>
      <ul>
        <li>You need a custom AMI, Windows nodes, or access to the host.</li>
        <li>
          The fleet is large, steady and already covered by 3-year Savings Plans or Spot, where the fee is the largest
          share of what you pay.
        </li>
        <li>You already run Karpenter well. You would be paying for something you have.</li>
      </ul>
      <p>
        It does not have to be all or nothing. Auto Mode can run next to existing node groups, so you can move one
        workload with the <code>eks.amazonaws.com/compute-type: auto</code> node selector and compare a month of real
        cost. And if one or two services are all you run, compare with{" "}
        <A href="/blog/ecs-or-eks-small-team">ECS</A> before paying for either.
      </p>

      <H2 id="check-your-bill">Check it on your own bill</H2>
      <p>
        In the Price List the fee is recorded under Amazon EKS, not EC2, with the operation <code>EKSAutoUsage</code> and a
        usage type for each instance type, such as <code>EKS-Auto:m7i.large-management-hours</code>. Cost Explorer can
        group by it:
      </p>
      <CodeBlock lang="bash" title="Auto Mode fees for November, by instance type" code={costExplorer} />
      <p>
        <code>UsageQuantity</code> is instance-hours, so dividing it by {HOURS_PER_MONTH} gives the average number of
        nodes of each type. Compare that with what you ran before the switch. If the node count did not drop, the fee is
        buying you time only, and you can judge it on that. If you would like someone else to run that
        comparison, it is part of an <A href="/services/cloud-optimization-reliability">infrastructure review</A>.
      </p>
    </Prose>
  );
}
