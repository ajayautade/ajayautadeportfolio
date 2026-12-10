// DRAFT: NAT gateway prices come from src/lib/aws-cost.ts (AWS Price List). Billing rules checked against
// aws.amazon.com/vpc/pricing, aws.amazon.com/privatelink/pricing and the Amazon VPC user guide on 2026-12-10.
// Interface endpoint and internet data transfer rates are not in the site's price data: they are the
// us-east-1 rates from the AWS Price List (AmazonVPC published 2026-12-04, AWSDataTransfer published
// 2026-11-19), checked on 2026-12-10. Review before publishing.
import type { PostMeta } from "@/lib/posts";
import { A, Callout, DataTable, H2, Prose, type Heading } from "@/components/blog/Prose";
import CodeBlock from "@/components/site/CodeBlock";
import { HOURS_PER_MONTH, PRICES_AS_OF, formatUsd, regions, unitPrices } from "@/lib/aws-cost";

/** A unit rate as AWS prints it: $0.045, $0.005. */
const rate = (n: number) => `$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 5 })}`;
const label = (id: string) => regions.find((r) => r.id === id)?.label ?? id;

const pricesAsOf = new Date(`${PRICES_AS_OF}T00:00:00Z`).toLocaleDateString("en-GB", {
  day: "numeric",
  month: "long",
  year: "numeric",
  timeZone: "UTC",
});

const use1 = unitPrices["us-east-1"];
const natHourly = rate(use1.natHourly);
const natPerGB = rate(use1.natPerGB);
const ipv4Hourly = rate(use1.ipv4Hourly);
const oneNatMonthly = use1.natHourly * HOURS_PER_MONTH;
const ipv4Monthly = use1.ipv4Hourly * HOURS_PER_MONTH;

/** The regions in the table: the cheapest, a European one and an Asian one. */
const TABLE_REGIONS = ["us-east-1", "eu-central-1", "ap-south-1"];

/** Worked example: one gateway per zone in three zones, with this much traffic processed in a month. */
const EXAMPLE_ZONES = 3;
const EXAMPLE_GB = 1000;
const EXAMPLE_S3_GB = 600;
const exampleHourly = use1.natHourly * HOURS_PER_MONTH * EXAMPLE_ZONES;
const exampleProcessing = use1.natPerGB * EXAMPLE_GB;
const exampleIpv4 = ipv4Monthly * EXAMPLE_ZONES;
const exampleTotal = exampleHourly + exampleProcessing + exampleIpv4;
const exampleS3Saving = use1.natPerGB * EXAMPLE_S3_GB;

/**
 * Interface endpoint prices in US East (N. Virginia), from the AWS Price List (AmazonVPC, published
 * 4 December 2026) and aws.amazon.com/privatelink/pricing, checked 10 December 2026. They are not part
 * of the site's price data, so they are fixed here and named in the text with their date.
 */
const ENDPOINT_HOURLY_PER_AZ = 0.01;
const ENDPOINT_PER_GB = 0.01;
const endpointMonthly = ENDPOINT_HOURLY_PER_AZ * HOURS_PER_MONTH * EXAMPLE_ZONES;
const breakEvenGB = Math.ceil(endpointMonthly / (use1.natPerGB - ENDPOINT_PER_GB));

/** Data transfer out to the internet from N. Virginia, first 10 TB a month (AWS Price List, AWSDataTransfer, published 19 November 2026). */
const INTERNET_OUT_PER_GB = 0.09;

export const meta: PostMeta = {
  slug: "aws-nat-gateway-cost",
  title: "AWS NAT gateway pricing: what you actually pay and how to cut it",
  seoTitle: "AWS NAT gateway pricing, and how to cut it",
  description:
    "What an AWS NAT gateway costs per month: the hourly and per-GB charges and data transfer, priced for three regions, and how to cut it with endpoints and IPv6.",
  date: "2026-12-10",
  tags: ["AWS", "Cost", "VPC"],
  readingMinutes: 10,
  service: "cloud-optimization-reliability",
  cta: "Not sure how much of your AWS bill is NAT gateway traffic? I can look at what goes through yours and write up what can move to endpoints or IPv6.",
  summary: `A NAT gateway in N. Virginia costs ${natHourly} an hour (${formatUsd(oneNatMonthly)} a month) plus ${natPerGB} for every GB it processes, at AWS Price List rates from ${pricesAsOf}. One per zone across ${EXAMPLE_ZONES} zones is ${formatUsd(exampleHourly)} a month before traffic. The biggest savings are free gateway endpoints for S3 and DynamoDB, a single gateway outside production, and IPv6 traffic through an egress-only internet gateway.`,
  faqs: [
    {
      q: "How much does an AWS NAT gateway cost per month?",
      a: "There are two charges: an hourly charge for each gateway for as long as it exists, partial hours billed as full ones, and a charge for every GB it processes, whatever the source or destination. Each zonal gateway also holds a public IPv4 address, which is billed by the hour, and standard data transfer is charged on top.",
    },
    {
      q: "Is NAT gateway data processing the same as data transfer?",
      a: "No. Data processing is the NAT gateway's own per-GB charge and applies to all traffic through it, whatever the source or destination. Standard AWS data transfer charges apply on top: internet data transfer out for traffic leaving AWS, and cross-zone transfer when an instance uses a NAT gateway in a different availability zone.",
    },
    {
      q: "Is a VPC endpoint cheaper than a NAT gateway?",
      a: "For S3 and DynamoDB, yes: gateway endpoints have no hourly or processing charge, so moving that traffic off the NAT gateway is pure saving. Interface endpoints for other services charge per hour in every zone plus a smaller per-GB rate, so they only pay off once enough traffic to that service goes through them.",
    },
    {
      q: "Do I need a NAT gateway in every availability zone?",
      a: "For production it is the usual layout: a zonal NAT gateway lives in one zone, and if that zone fails, private subnets in the other zones that route through it lose outbound access. One per zone also avoids cross-zone data transfer. For development and test environments one gateway is usually enough. A regional NAT gateway spans the zones for you but is still billed per zone it runs in.",
    },
  ],
};

export const headings: Heading[] = [
  { id: "two-charges", title: "The two charges" },
  { id: "by-region", title: "Per month, by region" },
  { id: "worked-example", title: "A worked example" },
  { id: "data-transfer", title: "Processing is not the same as transfer" },
  { id: "find-the-traffic", title: "Find out what goes through it" },
  { id: "gateway-endpoints", title: "Gateway endpoints for S3 and DynamoDB" },
  { id: "interface-endpoints", title: "Interface endpoints: when they pay off" },
  { id: "how-many", title: "How many NAT gateways you need" },
  { id: "ipv6", title: "IPv6 and the egress-only internet gateway" },
  { id: "nat-instances", title: "NAT instances" },
  { id: "checklist", title: "In order of effort" },
];

const metricsCli = `
aws cloudwatch get-metric-statistics \\
  --namespace AWS/NATGateway \\
  --metric-name BytesOutToDestination \\
  --dimensions Name=NatGatewayId,Value=nat-0123456789abcdef0 \\
  --start-time 2026-11-01T00:00:00Z \\
  --end-time 2026-12-01T00:00:00Z \\
  --period 86400 \\
  --statistics Sum
`;

const flowLogFormat = `
\${interface-id} \${srcaddr} \${dstaddr} \${pkt-srcaddr} \${pkt-dstaddr} \${bytes} \${pkt-dst-aws-service}
`;

const gatewayEndpoint = `
resource "aws_vpc_endpoint" "s3" {
  vpc_id            = aws_vpc.main.id
  service_name      = "com.amazonaws.us-east-1.s3"
  vpc_endpoint_type = "Gateway"
  route_table_ids   = aws_route_table.private[*].id
}

resource "aws_vpc_endpoint" "dynamodb" {
  vpc_id            = aws_vpc.main.id
  service_name      = "com.amazonaws.us-east-1.dynamodb"
  vpc_endpoint_type = "Gateway"
  route_table_ids   = aws_route_table.private[*].id
}
`;

export default function Article() {
  return (
    <Prose>
      <p>
        A NAT gateway lets instances in private subnets reach the internet without being reachable from it. It is
        in almost every AWS VPC built from a template, and it is one of the lines on the bill that people least
        expect to be large. This article works out what it costs, explains what is charged on top, and goes
        through the ways to pay less, each with what you give up.
      </p>
      <p>
        NAT gateway prices below come from the{" "}
        <A href="https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/index.json">AWS Price List</A>, the
        machine-readable source behind the pricing pages, as read on {pricesAsOf}. A month is taken as{" "}
        {HOURS_PER_MONTH} hours. Prices are on-demand, in US dollars. Check the{" "}
        <A href="https://aws.amazon.com/vpc/pricing/">Amazon VPC pricing page</A> before relying on any figure.
        To price a whole setup, the <A href="/tools/aws-cost-estimator">AWS cost estimator</A> prices NAT gateways
        and their data processing per region from the same data.
      </p>

      <H2 id="two-charges">The two charges</H2>
      <p>
        The <A href="https://aws.amazon.com/vpc/pricing/">VPC pricing page</A> bills a NAT gateway in two ways:
      </p>
      <ul>
        <li>
          <strong>Per hour</strong>, for each hour the gateway is provisioned and available. A partial hour is
          billed as a full hour. In N. Virginia that is {natHourly} an hour, {formatUsd(oneNatMonthly)} a month,
          whether any traffic flows or not.
        </li>
        <li>
          <strong>Per GB processed</strong>, for every gigabyte that passes through the gateway, regardless of the
          traffic&rsquo;s source or destination. In N. Virginia that is {natPerGB} per GB.
        </li>
      </ul>
      <p>
        Two more charges sit next to these. Each zonal NAT gateway has an Elastic IP address, and AWS bills{" "}
        <A href="https://aws.amazon.com/vpc/pricing/">every public IPv4 address</A> at {ipv4Hourly} an hour,{" "}
        {formatUsd(ipv4Monthly)} a month. And standard data transfer charges apply to traffic through the
        gateway, which the section on data transfer below covers.
      </p>

      <H2 id="by-region">Per month, by region</H2>
      <p>
        The hourly charge is per gateway, so the fixed cost depends on how many you run. A common layout is one
        per availability zone. These figures are the hourly charge only, before any traffic and before the public
        IPv4 addresses.
      </p>
      <DataTable
        caption={`NAT gateway hourly and per-GB prices, and monthly hourly charge for one, two and three gateways, from the AWS Price List as of ${pricesAsOf}`}
        head={["Region", "Per hour", "Per GB processed", "1 gateway", "2 gateways", "3 gateways"]}
        rows={TABLE_REGIONS.map((id) => {
          const p = unitPrices[id];
          const month = p.natHourly * HOURS_PER_MONTH;
          return [label(id), rate(p.natHourly), rate(p.natPerGB), formatUsd(month), formatUsd(month * 2), formatUsd(month * 3)];
        })}
      />
      <p>
        A useful way to read these: in N. Virginia, {Math.round(oneNatMonthly / use1.natPerGB).toLocaleString("en-US")}{" "}
        GB a month through a gateway costs as much in processing as keeping that gateway running all month. Below
        that, the hourly charge is the bigger line; above it, traffic is.
      </p>

      <H2 id="worked-example">A worked example</H2>
      <p>
        A production VPC in N. Virginia with private subnets in {EXAMPLE_ZONES} zones, one NAT gateway per zone,
        and {EXAMPLE_GB.toLocaleString("en-US")} GB a month going through them:
      </p>
      <DataTable
        caption={`Monthly cost of ${EXAMPLE_ZONES} NAT gateways processing ${EXAMPLE_GB} GB in us-east-1`}
        head={["Item", "Unit price", "Per month"]}
        rows={[
          [`${EXAMPLE_ZONES} × NAT gateway, hourly`, `${natHourly} / hour each`, formatUsd(exampleHourly)],
          [`Data processing, ${EXAMPLE_GB.toLocaleString("en-US")} GB`, `${natPerGB} / GB`, formatUsd(exampleProcessing)],
          [`${EXAMPLE_ZONES} × public IPv4 address`, `${ipv4Hourly} / hour each`, formatUsd(exampleIpv4)],
          [<strong key="t">Total, before data transfer</strong>, "", <strong key="v">{formatUsd(exampleTotal)}</strong>],
        ]}
      />
      <p>
        If that traffic goes to the internet, data transfer out is added on top. In N. Virginia the AWS Price List
        (published 19 November 2026) charges {rate(INTERNET_OUT_PER_GB)} per GB for the first 10 TB a month, after
        the 100 GB a month that the{" "}
        <A href="https://aws.amazon.com/ec2/pricing/on-demand/">EC2 pricing page</A> gives free across your
        account. Traffic to AWS services in the same region is not internet traffic, but it still pays the
        processing charge if it goes through the NAT gateway.
      </p>

      <H2 id="data-transfer">Processing is not the same as transfer</H2>
      <p>
        This is the part that surprises people. The processing charge belongs to the NAT gateway. Data transfer
        is billed separately, by the normal EC2 rules, and the{" "}
        <A href="https://aws.amazon.com/vpc/pricing/">VPC pricing page</A> says it applies to all data
        transferred via the NAT gateway. In practice that means:
      </p>
      <ul>
        <li>
          <strong>Internet egress.</strong> Traffic leaving AWS through the gateway pays the processing charge and
          then data transfer out to the internet.
        </li>
        <li>
          <strong>Cross-zone transfer.</strong> If an instance in one zone uses a NAT gateway in another, AWS
          charges data transfer between the instance and the gateway as well. The rate is on the{" "}
          <A href="https://aws.amazon.com/ec2/pricing/on-demand/">EC2 pricing page</A> under data transfer within
          the same region.
        </li>
        <li>
          <strong>Traffic to S3 in the same region.</strong> AWS&rsquo;s own example on the VPC pricing page shows
          no data transfer charge from an instance to S3 in the same region, but the NAT gateway&rsquo;s
          processing charge still applies. That is the charge a gateway endpoint removes.
        </li>
      </ul>
      <Callout title="The usual surprise">
        <p>
          Private nodes pulling container images from ECR or writing to S3 send that traffic through the NAT
          gateway unless something routes it elsewhere. It never leaves AWS, yet it pays {natPerGB} per GB in
          processing in N. Virginia.
        </p>
      </Callout>

      <H2 id="find-the-traffic">Find out what goes through it</H2>
      <p>
        Before changing anything, measure. Each NAT gateway publishes{" "}
        <A href="https://docs.aws.amazon.com/vpc/latest/userguide/metrics-dimensions-nat-gateway.html">
          CloudWatch metrics
        </A>{" "}
        in the <code>AWS/NATGateway</code> namespace. The two that matter for cost are{" "}
        <code>BytesOutToDestination</code> (bytes sent out to the destination) and <code>BytesInFromDestination</code>{" "}
        (bytes received back from it). For a zonal gateway the dimension is <code>NatGatewayId</code>; a regional
        one also reports per <code>AvailabilityZone</code>. Summed over a month, they show how much data the
        gateway handled:
      </p>
      <CodeBlock lang="bash" title="Bytes sent out through one NAT gateway, per day, for November" code={metricsCli} />
      <p>
        The metrics say how much, not where to. For that, turn on{" "}
        <A href="https://docs.aws.amazon.com/vpc/latest/userguide/flow-logs-records-examples.html">VPC Flow Logs</A>{" "}
        with a custom format on a zonal NAT gateway&rsquo;s network interface. On that interface the{" "}
        <code>dstaddr</code> field shows the gateway itself, while <code>pkt-dstaddr</code> shows the real
        destination, and <code>pkt-dst-aws-service</code> names the AWS service when the destination is one:
      </p>
      <CodeBlock lang="text" title="Custom flow log format" code={flowLogFormat} />
      <p>
        Group the records by destination service and sum the bytes. If S3, ECR or DynamoDB sit at the top, the
        cheap fixes below apply. Flow logs are billed too, so collect a few days, read them, and turn them off or
        filter them down.
      </p>

      <H2 id="gateway-endpoints">Gateway endpoints for S3 and DynamoDB</H2>
      <p>
        A{" "}
        <A href="https://docs.aws.amazon.com/vpc/latest/privatelink/gateway-endpoints.html">gateway endpoint</A>{" "}
        sends traffic for S3 or DynamoDB in the same region straight to the service, without a NAT gateway. AWS
        documents no additional charge for gateway endpoints, and the VPC pricing page says there are no data
        processing or hourly charges for them. It is the rare change with no running cost.
      </p>
      <CodeBlock lang="hcl" title="main.tf" code={gatewayEndpoint} />
      <p>
        The endpoint adds a route to the route tables you associate, using a prefix list for the service, so
        instances pick it up without any change to the application. In the worked example above, if{" "}
        {EXAMPLE_S3_GB} of the {EXAMPLE_GB.toLocaleString("en-US")} GB were S3 traffic, the endpoint would take{" "}
        {formatUsd(exampleS3Saving)} a month off the processing charge.
      </p>
      <p>The trade-offs are small but real:</p>
      <ul>
        <li>
          It only covers S3 and DynamoDB in the same region. Traffic to a bucket in another region still takes the
          default route.
        </li>
        <li>
          Existing connections to S3 can be briefly interrupted when the route appears, which the{" "}
          <A href="https://docs.aws.amazon.com/AmazonECR/latest/userguide/vpc-endpoints.html">ECR documentation</A>{" "}
          warns about. Add it in a quiet period.
        </li>
      </ul>
      <p>
        Container images are a common case. ECR stores image layers in S3, so the S3 gateway endpoint alone moves
        most of the bytes of an image pull off the NAT gateway.
      </p>

      <H2 id="interface-endpoints">Interface endpoints: when they pay off</H2>
      <p>
        Most other AWS services, such as the ECR API (<code>ecr.api</code> and <code>ecr.dkr</code>), STS and
        CloudWatch Logs, are reached privately through interface endpoints (AWS PrivateLink). These are not free.
        The <A href="https://aws.amazon.com/privatelink/pricing/">PrivateLink pricing page</A> bills each endpoint
        for every hour it is provisioned in each availability zone, plus a charge per GB processed. In N. Virginia
        the AWS Price List (published 4 December 2026, checked {pricesAsOf}) lists {rate(ENDPOINT_HOURLY_PER_AZ)}{" "}
        per endpoint per zone per hour and {rate(ENDPOINT_PER_GB)} per GB for the first petabyte a month.
      </p>
      <p>
        One endpoint in {EXAMPLE_ZONES} zones is therefore {formatUsd(endpointMonthly)} a month before any
        traffic. Each GB it carries instead of the NAT gateway saves the difference between {natPerGB} and{" "}
        {rate(ENDPOINT_PER_GB)}. On those numbers an endpoint pays for itself at about{" "}
        {breakEvenGB.toLocaleString("en-US")} GB a month to that one service. Below that, it costs more than it
        saves.
      </p>
      <p>
        So the question is per service. An endpoint for a service your nodes call a few times an hour, such as
        STS, is usually there for security or for subnets with no NAT at all, not for cost. An endpoint for a
        service that moves a lot of data, such as CloudWatch Logs on a chatty cluster, can pay off. The flow log
        breakdown above tells you which is which.
      </p>

      <H2 id="how-many">How many NAT gateways you need</H2>
      <p>
        A zonal NAT gateway lives in one availability zone. If that zone has a problem, private subnets in the
        other zones that route through it lose outbound access. That is why production VPCs usually run one per
        zone, and why the{" "}
        <A href="https://docs.aws.amazon.com/vpc/latest/userguide/nat-gateway-pricing.html">VPC user guide</A>{" "}
        suggests either keeping resources in the same zone as their gateway or creating one in each zone that has
        resources. One per zone also avoids cross-zone data transfer.
      </p>
      <ul>
        <li>
          <strong>Production:</strong> one per zone. In N. Virginia, three zones cost{" "}
          {formatUsd(exampleHourly)} a month in hourly charges instead of {formatUsd(oneNatMonthly)}, and that
          difference buys resilience to a zone failure.
        </li>
        <li>
          <strong>Development and test:</strong> one gateway is usually enough. The cost is a single point of
          failure for outbound traffic and some cross-zone transfer, both normally acceptable outside production.
        </li>
      </ul>
      <p>
        AWS also offers a{" "}
        <A href="https://docs.aws.amazon.com/vpc/latest/userguide/nat-gateways-regional.html">regional NAT gateway</A>
        , created with availability mode set to regional. It needs no public subnet, uses one ID and one route for
        every zone, and expands to a zone when workloads appear there and contracts when they leave. It is a
        simpler setup, not a cheaper one: the{" "}
        <A href="https://aws.amazon.com/vpc/pricing/">VPC pricing page</A> charges it per hour for each zone it is
        configured in, plus the same per-GB processing. It does not support private NAT, and expanding to a new
        zone can take up to 60 minutes, during which that zone&rsquo;s traffic is processed in another zone.
      </p>

      <H2 id="ipv6">IPv6 and the egress-only internet gateway</H2>
      <p>
        IPv6 addresses are public by design, so IPv6 needs no address translation. An{" "}
        <A href="https://docs.aws.amazon.com/vpc/latest/userguide/egress-only-internet-gateway.html">
          egress-only internet gateway
        </A>{" "}
        lets instances open IPv6 connections out to the internet while blocking connections started from outside,
        which is the job a NAT gateway does for IPv4. AWS documents no charge for the egress-only internet gateway
        itself; data transfer charges still apply.
      </p>
      <p>
        The catch is that it only carries IPv6. Anything your workloads reach over IPv4 still needs the NAT
        gateway, so the saving depends on how much of your outbound traffic has an IPv6 destination. Giving
        private subnets an IPv6 range and a <code>::/0</code> route to the egress-only gateway is a low-risk
        change: traffic moves over where both ends support IPv6 and stays on the NAT gateway where they do not.
        The <A href="/tools/cidr-subnet-calculator">CIDR and VPC subnet calculator</A> plans dual-stack subnets
        with an IPv6 /64 per subnet if you are adding IPv6 to an existing VPC.
      </p>

      <H2 id="nat-instances">NAT instances</H2>
      <p>
        Before NAT gateways existed, you ran NAT on an EC2 instance. You still can, and it replaces both NAT
        gateway charges with the instance&rsquo;s own price. AWS steers people away from it: the{" "}
        <A href="https://docs.aws.amazon.com/vpc/latest/userguide/VPC_NAT_Instance.html">VPC user guide</A> says
        NAT gateways give better availability and higher bandwidth with less administrative effort, recommends
        moving existing NAT instances to NAT gateways, and notes that the old NAT AMI is built on Amazon Linux AMI
        2018.03, which has reached the end of maintenance support. If you go
        this way you build your own image from a current Amazon Linux, and you own its patching, its failover and
        its bandwidth limits.
      </p>
      <p>
        For a development VPC with little traffic that can tolerate an outage, a small NAT instance can make
        sense. For production, the time spent keeping it healthy usually costs more than the gateway.
      </p>

      <H2 id="checklist">In order of effort</H2>
      <ol>
        <li>
          Read the <code>BytesOutToDestination</code> and <code>BytesInFromDestination</code> metrics for each
          gateway to see how much it processes.
        </li>
        <li>Add gateway endpoints for S3 and DynamoDB. They cost nothing to run.</li>
        <li>Use one NAT gateway in development and test VPCs, and delete the ones in VPCs nobody uses.</li>
        <li>Check that each zone&rsquo;s private subnets route to the gateway in the same zone.</li>
        <li>Use flow logs to find the services behind the rest, and add interface endpoints where the volume pays for them.</li>
        <li>Add IPv6 and an egress-only internet gateway, so IPv6 traffic stops paying for NAT.</li>
      </ol>
      <p>
        NAT gateways are also a fixed line in the cost of a cluster; the{" "}
        <A href="/blog/eks-cluster-cost-per-month">EKS cost breakdown</A> shows how much of a small cluster&rsquo;s
        bill they make up. If your own bill has a NAT line nobody can explain, that is the kind of thing an{" "}
        <A href="/services/cloud-optimization-reliability">infrastructure review</A> is for.
      </p>
    </Prose>
  );
}
