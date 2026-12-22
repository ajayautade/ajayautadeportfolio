import type { PostMeta } from "@/lib/posts";
import { A, Callout, DataTable, H2, H3, Prose, type Heading } from "@/components/blog/Prose";
import CodeBlock from "@/components/site/CodeBlock";
import { formatUsd, HOURS_PER_MONTH, unitPrices } from "@/lib/aws-cost";

/**
 * Data transfer between Availability Zones in one region, USD per GB, charged in each direction. From the
 * "Data Transfer within the same AWS Region" section of aws.amazon.com/ec2/pricing/on-demand/ and the AWS Price List
 * (AWSDataTransfer, usage type DataTransfer-Regional-Bytes, published 16 December 2026), both checked on
 * 22 December 2026. The Price List has the same rate in Ireland, Mumbai, Tokyo and Sao Paulo.
 */
const PER_GB_EACH_WAY = 0.01;
const PER_GB = PER_GB_EACH_WAY * 2;

const VOLUMES = [500, 5_000, 50_000];
const gb = (n: number) => `${n.toLocaleString("en-US")} GB`;
/** With traffic spread evenly over every pod, the share that lands in another zone is (zones - 1) / zones. */
const crossCost = (total: number, zones: number) => formatUsd(((total * (zones - 1)) / zones) * PER_GB);

const use1 = unitPrices["us-east-1"];
const natMonthly = (use1.natHourly + use1.ipv4Hourly) * HOURS_PER_MONTH;
const natBreakEvenGB = Math.round(natMonthly / PER_GB);

export const meta: PostMeta = {
  slug: "kubernetes-cross-az-traffic-cost",
  title: "Kubernetes cross-AZ traffic costs on AWS: what is charged and how to cut it",
  seoTitle: "Kubernetes Cross-AZ Traffic Costs on AWS: How to Cut Them",
  description:
    "Cross-AZ traffic between pods costs $0.01 per GB in each direction on AWS. What counts, how to measure it on EKS, and how trafficDistribution keeps it in zone.",
  date: "2026-12-22",
  tags: ["Kubernetes", "AWS", "EKS", "Cost"],
  readingMinutes: 10,
  service: "cloud-optimization-reliability",
  cta: "Seeing a regional data transfer line you can't explain? I can trace which services cause it and write up what to change, with the availability trade-offs.",
  summary:
    "AWS charges $0.01 per GB in each direction for traffic between Availability Zones, so 1 GB from a pod in one zone to a pod in another costs $0.02. A Kubernetes Service spreads traffic over all zones by default, which sends about two thirds of it across zones in a three-zone cluster. Setting spec.trafficDistribution to PreferSameZone keeps it local where it can.",
  faqs: [
    {
      q: "How much does cross-AZ traffic cost on AWS?",
      a: "$0.01 per GB in each direction. The sender's side is charged for data out and the receiver's side for data in, so moving 1 GB between instances or pods in two zones costs $0.02 in total. Traffic that stays in one zone over private IP addresses is free.",
    },
    {
      q: "Does a Kubernetes Service send traffic across availability zones?",
      a: "Yes, by default. Kubernetes spreads connections evenly over all ready endpoints of a Service, whichever zone they are in. With pods spread over three zones, about two thirds of the traffic crosses a zone. Set trafficDistribution to PreferSameZone on the Service to prefer endpoints in the caller's zone.",
    },
    {
      q: "What is the difference between PreferClose and PreferSameZone?",
      a: "They do the same thing. PreferClose is the original name, and PreferSameZone replaced it because it is clearer. PreferClose is deprecated but still works. PreferSameZone and PreferSameNode are stable from Kubernetes 1.35, so on 1.33 and older use PreferClose.",
    },
    {
      q: "Is traffic between a load balancer and pods in another zone charged?",
      a: "For an Application Load Balancer, no: traffic to targets in the same VPC over private IP addresses is free, even across zones. For a Network Load Balancer with cross-zone load balancing turned on, yes. In instance mode there can also be a second, charged hop from the node to a pod in another zone.",
    },
  ],
};

export const headings: Heading[] = [
  { id: "why-it-costs", title: "Why pods talking to pods costs money" },
  { id: "the-charge", title: "The exact charge" },
  { id: "what-counts", title: "Which traffic counts" },
  { id: "measure-it", title: "Measure it before changing anything" },
  { id: "traffic-distribution", title: "Keep Service traffic in the zone" },
  { id: "topology-aware-routing", title: "The older topology aware routing" },
  { id: "spread-the-pods", title: "Spread the pods, or it backfires" },
  { id: "load-balancers-and-nat", title: "Load balancers and NAT gateways" },
  { id: "one-zone", title: "Running everything in one zone" },
  { id: "order", title: "What to do first" },
];

const costExplorer = `
# Regional data transfer for November, by service. The usage type carries a region prefix outside
# N. Virginia, for example USE2-DataTransfer-Regional-Bytes in Ohio.
aws ce get-cost-and-usage \\
  --time-period Start=2026-11-01,End=2026-12-01 \\
  --granularity MONTHLY \\
  --metrics UnblendedCost UsageQuantity \\
  --filter '{"Dimensions": {"Key": "USAGE_TYPE", "Values": ["DataTransfer-Regional-Bytes"]}}' \\
  --group-by Type=DIMENSION,Key=SERVICE
`;

const flowLogFormat = `
\${az-id} \${next-hop-az-id} \${flow-direction} \${pkt-srcaddr} \${pkt-dstaddr} \${bytes} \${eks-pod-namespace} \${eks-pod-name}
`;

const flowLogQuery = `
-- Bytes sent to another zone, by namespace.
-- Egress only, so each transfer is not counted twice.
SELECT eks_pod_namespace, SUM(bytes) / 1e9 AS gb_cross_zone
FROM vpc_flow_logs
WHERE flow_direction = 'egress'
  AND next_hop_az_id <> '-'
  AND az_id <> next_hop_az_id
GROUP BY eks_pod_namespace
ORDER BY gb_cross_zone DESC;
`;

const podZones = `
# Which zone each node is in
kubectl get nodes -L topology.kubernetes.io/zone

# Which node each pod of a Service is on
kubectl get pods -n shop -l app=orders -o wide
`;

const service = `
apiVersion: v1
kind: Service
metadata:
  name: orders
  namespace: shop
spec:
  selector:
    app: orders
  ports:
    - port: 80
      targetPort: 8080
  trafficDistribution: PreferSameZone   # PreferClose on Kubernetes 1.33 and older
`;

const checkHints = `
kubectl get endpointslices -n shop -l kubernetes.io/service-name=orders \\
  -o jsonpath='{range .items[*].endpoints[*]}{.addresses[0]}{"\\t"}{.zone}{"\\t"}{.hints.forZones[*].name}{"\\n"}{end}'

10.0.12.41    us-east-1a    us-east-1a
10.0.28.17    us-east-1b    us-east-1b
10.0.44.93    us-east-1c    us-east-1c
`;

const spread = `
spec:
  replicas: 6
  template:
    metadata:
      labels:
        app: orders
    spec:
      topologySpreadConstraints:
        - maxSkew: 1
          topologyKey: topology.kubernetes.io/zone
          whenUnsatisfiable: ScheduleAnyway
          labelSelector:
            matchLabels:
              app: orders
`;

export default function Article() {
  return (
    <Prose>
      <p>
        You spread a cluster over three Availability Zones because that is the advice for staying up. Then a line called
        regional data transfer appears on the AWS bill and grows with every service you add. This is where that line
        comes from, how to find out which workloads cause it, and how to make it smaller without giving up the
        zones.
      </p>

      <H2 id="why-it-costs">Why pods talking to pods costs money</H2>
      <p>
        AWS charges for data that moves between Availability Zones, even inside one VPC. Kubernetes does not know that.
        When a pod calls a Service, kube-proxy picks one of the Service&rsquo;s endpoints, and by default{" "}
        <A href="https://kubernetes.io/docs/reference/networking/virtual-ips/#traffic-distribution">
          traffic is distributed evenly to all endpoints in the cluster
        </A>
        , whatever zone they are in.
      </p>
      <p>
        With callers and endpoints spread evenly over three zones, only one connection in three stays where it started. The
        other two thirds cross a zone boundary, and so do their replies. Every hop between services repeats this, so a
        request that passes through four services can cross zones several times.
      </p>

      <H2 id="the-charge">The exact charge</H2>
      <p>
        The <A href="https://aws.amazon.com/ec2/pricing/on-demand/">EC2 pricing page</A>, under data transfer within the
        same AWS Region, sets it at $0.01 per GB in each direction across zones. Both ends are metered: data out on the
        sender&rsquo;s side, data in on the receiver&rsquo;s. One GB from a pod in one zone to a pod in another is
        therefore $0.02. The AWS Price List shows the same $0.01 rate in N. Virginia, Ireland, Mumbai, Tokyo and S&atilde;o
        Paulo as of December 2026.
      </p>
      <p>Applied to traffic between services that is spread evenly, with no zone preference:</p>
      <DataTable
        caption="Monthly cross-AZ cost of evenly spread pod-to-pod traffic in two and three zones"
        head={["Pod-to-pod traffic a month", "Two zones", "Three zones"]}
        rows={VOLUMES.map((v) => [gb(v), crossCost(v, 2), crossCost(v, 3)])}
      />
      <p>
        At a few hundred GB this is small change and not worth your time. At tens of
        terabytes, it is worth fixing. Which side you are on is a question for the bill, so measure first.
      </p>

      <H2 id="what-counts">Which traffic counts</H2>
      <DataTable
        caption="Which cross-zone traffic AWS charges for"
        head={["Traffic between zones", "Charged?", "Note"]}
        rows={[
          ["Pod to pod, pod to node", "Yes", "$0.01 per GB each way, directly or through a Service"],
          ["Pods to RDS or ElastiCache", "Yes", "When the pod and the database instance are in different zones"],
          ["RDS primary to its standby", "No", "AWS does not charge for Multi-AZ replication"],
          ["Application Load Balancer to pods", "No", "Free over private IP addresses in the same VPC"],
          ["Network Load Balancer to pods", "Only with cross-zone on", "Cross-zone load balancing is off by default on an NLB"],
          ["Node to pod after a NodePort", "Yes", "The extra hop in instance mode, if the pod is in another zone"],
          ["Pods to a NAT gateway elsewhere", "Yes", "On top of the gateway's own per-GB charge"],
          ["Pods to S3 or DynamoDB, same region", "No", "But a NAT gateway in the path still charges for processing"],
          ["Interface endpoints, Transit Gateway", "No", "The cross-zone part has been free since April 2022; their own per-GB charges remain"],
          ["Nodes to the EKS control plane", "Yes", "Listed on the EKS pricing page; usually small"],
        ]}
      />
      <p>
        Two details catch people out. Traffic between two instances through their <em>public</em> or Elastic IP addresses
        is charged at the same rate even inside one zone. And traffic between pods in the same zone over private
        addresses is free, which is what everything below relies on.
      </p>
      <p>
        Sources:{" "}
        <A href="https://aws.amazon.com/ec2/pricing/on-demand/">EC2 pricing</A>,{" "}
        <A href="https://aws.amazon.com/elasticloadbalancing/faqs/">load balancer FAQs</A>,{" "}
        <A href="https://aws.amazon.com/rds/faqs/">RDS FAQs</A>,{" "}
        <A href="https://aws.amazon.com/about-aws/whats-new/2022/04/aws-data-transfer-price-reduction-privatelink-transit-gateway-client-vpn-services/">
          the 2022 PrivateLink and Transit Gateway change
        </A>{" "}
        and <A href="https://aws.amazon.com/eks/pricing/">EKS pricing</A>.
      </p>

      <H2 id="measure-it">Measure it before changing anything</H2>
      <H3>How much, in total</H3>
      <p>
        The charge has its own usage type,{" "}
        <A href="https://docs.aws.amazon.com/cur/latest/userguide/cur-data-transfers-charges.html">
          DataTransfer-Regional-Bytes
        </A>
        . Ask Cost Explorer for it:
      </p>
      <CodeBlock lang="bash" code={costExplorer} />
      <p>
        Inbound and outbound are separate line items, so the quantity counts each transferred GB twice. Halve it to get the
        data that actually moved.
      </p>
      <H3>Which workloads</H3>
      <p>
        The bill does not know about pods. On EKS there are two ways to find out:
      </p>
      <ul>
        <li>
          <strong>
            <A href="https://docs.aws.amazon.com/eks/latest/userguide/network-observability.html">
              Container Network Observability
            </A>
          </strong>{" "}
          shows the top talkers between workloads, within the cluster and across zones, in the EKS console. It needs the
          Network Flow Monitor agent add-on, which has its own price.
        </li>
        <li>
          <strong>VPC Flow Logs</strong> with a custom format. Recent{" "}
          <A href="https://docs.aws.amazon.com/vpc/latest/userguide/flow-log-records.html">flow log fields</A> include the
          zone on both sides of a flow and the EKS pod it belongs to:
        </li>
      </ul>
      <CodeBlock lang="text" title="Custom flow log format" code={flowLogFormat} />
      <p>
        With the logs in S3 and an Athena table over them, this lists the namespaces that send the most across zones.
        Column names depend on how you created the table:
      </p>
      <CodeBlock lang="sql" title="Athena" code={flowLogQuery} />
      <p>
        Flow logs on a busy cluster are not cheap either. Collect a day or two, then turn them off. To see why a given
        Service crosses zones, compare where its pods and nodes are:
      </p>
      <CodeBlock lang="bash" code={podZones} />

      <H2 id="traffic-distribution">Keep Service traffic in the zone</H2>
      <p>
        This is the main fix, and it is one line on the Service. The{" "}
        <A href="https://kubernetes.io/docs/concepts/services-networking/service/#traffic-distribution">
          trafficDistribution
        </A>{" "}
        field tells the service proxy to prefer nearby endpoints:
      </p>
      <CodeBlock lang="yaml" title="service.yaml" code={service} />
      <DataTable
        caption="Values of spec.trafficDistribution and their stage"
        head={["Value", "What it prefers", "Status"]}
        rows={[
          ["PreferSameZone", "Endpoints in the caller's zone, then anywhere", "Stable since 1.35, beta in 1.34"],
          ["PreferSameNode", "The caller's node, then its zone, then anywhere", "Stable since 1.35, beta in 1.34"],
          ["PreferClose", "The same as PreferSameZone", "Original name, stable since 1.33, now deprecated"],
        ]}
      />
      <p>
        These are still the supported values in Kubernetes 1.38, released in December 2026. The deprecated{" "}
        <code>PreferClose</code> has been on by default since 1.31, so it is the one to use on 1.32 and 1.33. To find out how
        long your version has left, use the <A href="/tools/eks-version-support-calculator">EKS version support calculator</A>.
      </p>
      <p>
        It is a preference, not a rule. If a zone has no ready endpoint, its callers go to other zones, so nothing breaks
        when a zone loses its last pod. Check that it took effect by looking for zone hints on the Service&rsquo;s
        EndpointSlices:
      </p>
      <CodeBlock lang="bash" title="Address, zone, and the zone it should serve" code={checkHints} />
      <p>
        If the last column is empty, the preference has not been applied. Check that you changed the right Service, that the
        nodes have a <code>topology.kubernetes.io/zone</code> label, and that the older{" "}
        <code>service.kubernetes.io/topology-mode: Auto</code> annotation is gone: it overrides the field and has
        conditions of its own, covered below. If the hints are there and traffic still crosses zones, look at these:
      </p>
      <ul>
        <li>
          <code>internalTrafficPolicy: Local</code> on the Service takes precedence for traffic from inside the cluster, and
          drops it when the caller&rsquo;s node has no endpoint.
        </li>
        <li>
          Something other than kube-proxy routes the traffic. A service mesh, or a client that connects to pod IPs
          directly, has zone settings of its own.
        </li>
        <li>
          Long-lived connections, such as gRPC or database pools, stay on the endpoint they first reached until they
          reconnect.
        </li>
      </ul>

      <H2 id="topology-aware-routing">The older topology aware routing</H2>
      <p>
        Before this field there was an annotation, <code>service.kubernetes.io/topology-mode: Auto</code>, and many guides
        still recommend it. The Kubernetes docs now call it the{" "}
        <A href="https://kubernetes.io/docs/concepts/services-networking/topology-aware-routing/">legacy approach</A>. It
        shares endpoints out in proportion to each zone&rsquo;s CPU, and gives up without a word when its
        conditions are not met: it needs roughly three or more endpoints per zone, and sets no hints at all if any node lacks a
        zone label.
      </p>
      <p>
        For a new Service, use <code>trafficDistribution</code>. For an old one, remove the annotation when you add the
        field, because the annotation wins if both are set.
      </p>

      <H2 id="spread-the-pods">Spread the pods, or it backfires</H2>
      <p>
        Zone preference sends all of a zone&rsquo;s traffic to that zone&rsquo;s pods, however few there are. If five of
        six replicas run in one zone and most callers are in another, the single pod next to them takes the whole
        load. So make sure each zone has its share of endpoints, with{" "}
        <A href="https://kubernetes.io/docs/concepts/scheduling-eviction/topology-spread-constraints/">
          topology spread constraints
        </A>
        :
      </p>
      <CodeBlock lang="yaml" title="deployment.yaml (excerpt)" code={spread} />
      <p>
        <code>ScheduleAnyway</code> asks for an even spread but still places the pod if that is impossible.{" "}
        <code>DoNotSchedule</code> enforces it, at the price of{" "}
        <A href="/blog/kubernetes-pod-pending-failedscheduling">pods stuck in Pending</A> when a zone has no room.
      </p>
      <Callout title="Watch the autoscaler">
        <p>
          A HorizontalPodAutoscaler looks at the average over all replicas. One overloaded zone can hide behind two idle
          ones, and the extra pods it adds may land in the wrong zone. If callers are uneven between zones, run one
          Deployment and autoscaler per zone, or leave the default routing on that Service.
        </p>
      </Callout>
      <p>
        Give each Service at least two endpoints per zone, so a rolling update does not push a zone&rsquo;s traffic
        elsewhere each time a pod restarts.
      </p>

      <H2 id="load-balancers-and-nat">Load balancers and NAT gateways</H2>
      <ul>
        <li>
          <strong>Use IP targets.</strong> With the AWS Load Balancer Controller in instance mode, the load balancer picks a
          node, and the node may forward to a pod in another zone. That second hop is charged. Setting{" "}
          <code>alb.ingress.kubernetes.io/target-type: ip</code> sends traffic straight to the pod. AWS{" "}
          <A href="https://docs.aws.amazon.com/eks/latest/best-practices/cost-opt-networking.html">recommends IP mode</A>{" "}
          for this reason.
        </li>
        <li>
          <strong>Leave cross-zone off on a Network Load Balancer</strong> if every zone has enough healthy pods. With it
          off, each zone&rsquo;s traffic goes only to targets in that zone.
        </li>
        <li>
          <strong>Route each zone to its own NAT gateway.</strong> With one gateway for three zones, two of them pay the
          cross-zone charge on everything they send and receive through it. A second gateway in N. Virginia costs{" "}
          {formatUsd(natMonthly)} a month with its public address, the same as moving about{" "}
          {natBreakEvenGB.toLocaleString("en-US")} GB across zones. Below that volume, a gateway per zone is about
          availability, not cost.
        </li>
        <li>
          <strong>Take S3 traffic off the NAT gateway</strong> with a free gateway endpoint. This usually saves more than
          the zone change, as the <A href="/blog/aws-nat-gateway-cost">NAT gateway pricing article</A> shows.
        </li>
        <li>
          <strong>Databases:</strong> a single writer lives in one zone, so callers elsewhere pay to reach it. Read
          replicas in the callers&rsquo; zones help if the application can send reads there.
        </li>
      </ul>

      <H2 id="one-zone">Running everything in one zone</H2>
      <p>
        The bluntest fix is to keep all nodes in one zone: no crossings, no charge. It also means one zone failure takes
        down the whole application, so it is a choice about availability before it is one about cost.
      </p>
      <p>
        It is reasonable for development and test clusters, and for batch or data jobs that shuffle a lot of data and can
        be run again. Give those their own node group or Karpenter node pool with a single{" "}
        <code>topology.kubernetes.io/zone</code>, and keep the services your users depend on spread out. EKS itself still
        needs subnets in at least two zones for the control plane, even if every node is in one.
      </p>
      <p>
        For anything customer-facing, compare the saving with an outage. In the table above, 5,000 GB a month across
        three zones costs $66.67. That is a cheap price for surviving the loss of a zone, and most of it can be saved
        with the Service field anyway.
      </p>

      <H2 id="order">What to do first</H2>
      <ol>
        <li>
          Look up <code>DataTransfer-Regional-Bytes</code> in Cost Explorer. If it is a few dollars, stop here.
        </li>
        <li>Find the two or three workloads behind most of it, with network observability or a day of flow logs.</li>
        <li>
          Spread those Deployments evenly over zones, then set <code>trafficDistribution</code> on their Services, one at a
          time. Watch CPU and latency per zone after each.
        </li>
        <li>Switch load balancers to IP targets, and check that each zone&rsquo;s route table uses its own NAT gateway.</li>
        <li>Compare the usage type again after a full week.</li>
      </ol>
      <p>
        Cross-zone traffic is one part of a cluster&rsquo;s bill, and on a small cluster rarely the biggest. The{" "}
        <A href="/blog/eks-cluster-cost-per-month">EKS cost breakdown</A> covers the fixed parts, and an{" "}
        <A href="/services/cloud-optimization-reliability">infrastructure review</A> covers yours.
      </p>
    </Prose>
  );
}
