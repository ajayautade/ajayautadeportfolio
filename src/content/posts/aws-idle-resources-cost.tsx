// Prices are AWS on-demand list prices for us-east-1 (N. Virginia) from the EC2, EBS and VPC pricing pages;
// other regions differ. gp3 baseline (3,000 IOPS, 125 MB/s), Elastic Volumes and the 7-day automatic
// restart of stopped RDS instances checked against the EBS and RDS user guides.
import type { PostMeta } from "@/lib/posts";
import CodeBlock from "@/components/site/CodeBlock";
import { A, Callout, DataTable, H2, H3, Prose, type Heading } from "@/components/blog/Prose";

export const meta: PostMeta = {
  slug: "aws-idle-resources-cost",
  title: "Idle AWS resources you are still paying for, and how to find them with the CLI",
  seoTitle: "Idle AWS resources you're still paying for",
  description:
    "Find unattached EBS volumes, old snapshots, unused public IPs, empty load balancers and never-expiring logs with the AWS CLI, and what each one costs.",
  date: "2026-12-21",
  tags: ["AWS", "Cost"],
  readingMinutes: 8,
  service: "cloud-optimization-reliability",
  cta: "AWS bill creeping up with no new traffic to explain it? I can go through the account region by region, find what is idle or oversized, and clean it up safely.",
  summary:
    "Unattached EBS volumes, old snapshots, unused public IPv4 addresses, load balancers with no targets and log groups that never expire all keep billing after the work they did has stopped. Each one is small, but they add up across regions. A handful of AWS CLI commands lists them, and switching gp2 volumes to gp3 cuts their storage price by 20% with no downtime.",
  faqs: [
    {
      q: "Do I pay for an EBS volume that is not attached to anything?",
      a: "Yes. EBS is billed for the size you provisioned, whether or not the volume is attached or the instance is running. A volume left behind when an instance was terminated keeps billing until you delete it. In us-east-1 a gp3 volume costs $0.08 per GB-month.",
    },
    {
      q: "How much does an unused Elastic IP cost?",
      a: "AWS charges for every public IPv4 address, in use or not, at $0.005 an hour in us-east-1, which is about $3.65 a month per address. An Elastic IP that is allocated but not associated with anything is pure cost, so release it if nothing needs it.",
    },
    {
      q: "Is it safe to change an EBS volume from gp2 to gp3?",
      a: "Yes, for most volumes. Elastic Volumes changes the type in place while the volume stays attached and in use, with no downtime. gp3 costs 20% less per GB in us-east-1 and includes a baseline of 3,000 IOPS, so check that a large gp2 volume did not rely on more than that before you switch.",
    },
    {
      q: "Does stopping an EC2 instance stop all charges?",
      a: "No. A stopped instance has no compute charge, but its EBS volumes and any Elastic IP addresses still bill. A stopped RDS instance is similar, and AWS starts it again automatically after 7 days, so a database you meant to leave stopped quietly starts billing again.",
    },
  ],
};

export const headings: Heading[] = [
  { id: "why-it-adds-up", title: "Why idle resources add up" },
  { id: "the-usual-suspects", title: "The usual suspects" },
  { id: "find-them", title: "Finding them with the AWS CLI" },
  { id: "gp2-to-gp3", title: "Switching gp2 to gp3" },
  { id: "delete-safely", title: "Deleting safely" },
  { id: "keep-it-clean", title: "Keeping the account clean" },
];

const regions = `
# Most of these resources are regional, so run each check in every region you use
for region in $(aws ec2 describe-regions --query 'Regions[].RegionName' --output text); do
  echo "== $region"
  aws ec2 describe-volumes --region "$region" --filters Name=status,Values=available \\
    --query 'Volumes[].[VolumeId, Size, VolumeType, CreateTime]' --output text
done
`;

const volumes = `
# EBS volumes not attached to anything
aws ec2 describe-volumes --filters Name=status,Values=available \\
  --query 'Volumes[].{ID:VolumeId, GB:Size, Type:VolumeType, Created:CreateTime}' --output table
`;

const snapshots = `
# Your own snapshots older than a date, oldest first
aws ec2 describe-snapshots --owner-ids self \\
  --query 'sort_by(Snapshots[?StartTime<=\`2026-06-01\`], &StartTime)[].[SnapshotId, VolumeSize, StartTime, Description]' \\
  --output table
`;

const addresses = `
# Elastic IPs that are allocated but not associated with anything
aws ec2 describe-addresses --query 'Addresses[?AssociationId==null].[PublicIp, AllocationId]' --output table
`;

const loadBalancers = `
# Load balancers and their target groups
aws elbv2 describe-load-balancers --query 'LoadBalancers[].[LoadBalancerName, Type, CreatedTime]' --output table
aws elbv2 describe-target-groups --query 'TargetGroups[].[TargetGroupName, TargetGroupArn]' --output text

# How many targets a target group has (none or all unhealthy is a sign nothing uses it)
aws elbv2 describe-target-health --target-group-arn <target-group-arn> \\
  --query 'TargetHealthDescriptions[].TargetHealth.State'
`;

const logs = `
# Log groups with no retention set ("Never expire"), with how much they store
aws logs describe-log-groups \\
  --query 'logGroups[?!retentionInDays].[logGroupName, storedBytes]' --output table

# Keep 30 days instead
aws logs put-retention-policy --log-group-name /aws/lambda/old-function --retention-in-days 30
`;

const gp2 = `
# Every gp2 volume, with its size
aws ec2 describe-volumes --filters Name=volume-type,Values=gp2 \\
  --query 'Volumes[].[VolumeId, Size, State]' --output table

# Change one to gp3 in place
aws ec2 modify-volume --volume-id vol-0abc1234def567890 --volume-type gp3

# Watch the change finish
aws ec2 describe-volumes-modifications --volume-ids vol-0abc1234def567890
`;

const snapshotFirst = `
# Keep a copy before deleting a volume you are not sure about
aws ec2 create-snapshot --volume-id vol-0abc1234def567890 \\
  --description "before delete, $(date +%F)" \\
  --tag-specifications 'ResourceType=snapshot,Tags=[{Key=DeleteAfter,Value=2027-03-31}]'

aws ec2 delete-volume --volume-id vol-0abc1234def567890
`;

export default function Article() {
  return (
    <Prose>
      <p>
        When an AWS bill grows with no new traffic behind it, the cause is rarely one big mistake. It is usually
        dozens of small things that were created for a reason, outlived it, and kept billing: the disk left behind
        when a test instance was terminated, the snapshots of a server nobody runs, the load balancer of a feature
        that was rolled back. None of them shows up as a problem, because nothing is broken. This is where to look
        for them, and how to remove them without deleting something that turns out to matter.
      </p>

      <H2 id="why-it-adds-up">Why idle resources add up</H2>
      <p>
        Most AWS storage and networking is billed for what exists, not for what is used. A volume is billed for the
        size you provisioned, attached or not. A public IPv4 address is billed by the hour, used or not. A log group
        set to never expire bills for every byte it has ever stored. And most of these resources are regional, so
        the ones in a region you tried once and forgot about do not appear when you look at your usual region in
        the console.
      </p>
      <p>
        Cost Explorer, grouped by <em>usage type</em>, shows which kinds of charge are growing. The checks below
        show which resources are behind them.
      </p>

      <H2 id="the-usual-suspects">The usual suspects</H2>
      <p>
        Prices here are AWS on-demand list prices in us-east-1 (N. Virginia); other regions cost a little more or
        less, so check the pricing page for yours.
      </p>
      <DataTable
        caption="Common idle AWS resources and what they cost (us-east-1)"
        head={["Resource", "How it is billed", "Example"]}
        rows={[
          ["Unattached EBS volume", "Per GB-month provisioned: gp3 $0.08, gp2 $0.10", "A forgotten 100 GB gp3 volume is $8 a month"],
          ["EBS snapshot", "$0.05 per GB-month of data stored", "Daily snapshots kept forever keep growing"],
          ["Public IPv4 address", "$0.005 an hour, in use or not", "About $3.65 a month per address"],
          ["Load balancer with no targets", "Hourly charge plus capacity units", "Bills the same with zero traffic"],
          ["Log group set to Never expire", "Per GB stored, every month", "Grows with every log line ever written"],
          ["Stopped EC2 instance", "No compute charge, but its volumes and Elastic IPs still bill", "Looks free in the console"],
          ["NAT gateway in an unused VPC", "Hourly charge plus per GB processed", "See the NAT gateway cost article"],
        ]}
      />
      <Callout title="Stopped is not the same as gone">
        <p>
          A stopped RDS instance does not stay stopped: AWS starts it again automatically after 7 days. If a
          database is no longer needed, take a final snapshot and delete it rather than stopping it.
        </p>
      </Callout>

      <H2 id="find-them">Finding them with the AWS CLI</H2>
      <p>
        Each command below checks one region, the one your CLI profile uses. Wrap any of them in a loop over all
        regions to catch the forgotten ones:
      </p>
      <CodeBlock lang="bash" code={regions} />

      <H3>Unattached EBS volumes</H3>
      <p>
        A volume with the status <code>available</code> is not attached to any instance. Most of them were left
        behind when an instance was terminated with <code>DeleteOnTermination</code> set to false, which is the
        default for volumes attached after launch.
      </p>
      <CodeBlock lang="bash" code={volumes} />

      <H3>Old snapshots</H3>
      <p>
        Snapshots are incremental: each one stores only the blocks that changed since the previous one, so
        deleting a single snapshot may free less than its volume size. Old ones still add up, especially from
        backup scripts with no clean-up step. Snapshots that back an AMI cannot be deleted until the AMI is
        deregistered, so check the description, which usually names the AMI when one is involved.
      </p>
      <CodeBlock lang="bash" code={snapshots} />
      <p>
        For backups, a lifecycle policy in Amazon Data Lifecycle Manager or AWS Backup deletes old snapshots for
        you; the <A href="/blog/mysql-backup-to-s3-bash-cron">MySQL backup article</A> shows the same idea for
        backups kept in S3.
      </p>

      <H3>Public IPv4 addresses</H3>
      <p>
        AWS charges for every public IPv4 address, including the ones on instances and load balancers. An Elastic IP
        that is allocated but not associated with anything does nothing for you:
      </p>
      <CodeBlock lang="bash" code={addresses} />
      <p>
        Release it with <code>aws ec2 release-address --allocation-id</code> if nothing needs that exact address.
        Once released, you are unlikely to get the same address back, so check first that it is not in a DNS
        record, a firewall allow-list or a partner&apos;s configuration.
      </p>

      <H3>Load balancers with nothing behind them</H3>
      <p>
        A load balancer bills by the hour even with no traffic. Look for ones whose target groups have no
        registered targets, or whose name belongs to a project that has ended:
      </p>
      <CodeBlock lang="bash" code={loadBalancers} />

      <H3>Log groups that never expire</H3>
      <p>
        A new CloudWatch log group keeps its logs forever unless you set a retention period. Lambda functions and
        many AWS services create log groups automatically, so an account can collect hundreds of them:
      </p>
      <CodeBlock lang="bash" code={logs} />
      <p>
        Pick a retention that matches what you actually go back to read, and anything you must keep longer for
        compliance can be exported to S3, where storage is cheaper.
      </p>

      <H2 id="gp2-to-gp3">Switching gp2 to gp3</H2>
      <p>
        This one is not idle, but it is the easiest saving in most accounts. gp3 costs $0.08 per GB-month in
        us-east-1 against $0.10 for gp2, which is 20% less for the same size, and it includes a baseline of 3,000
        IOPS and 125 MB/s regardless of size. A 500 GB gp2 volume costs $50 a month; the same volume as gp3 costs
        $40.
      </p>
      <p>
        The change uses Elastic Volumes, so the volume stays attached and in use while it happens. The one thing to
        check: gp2 performance grows with size, so a very large gp2 volume can have more than 3,000 IOPS. For
        those, set <code>--iops</code> on the gp3 volume to match what it uses, which costs extra but is usually
        still cheaper.
      </p>
      <CodeBlock lang="bash" code={gp2} />
      <p>
        After a modification, a volume cannot be modified again for 6 hours, so plan any size changes together. If
        the volumes are managed by Terraform, change <code>type</code> there instead, or the next apply sets them
        back.
      </p>

      <H2 id="delete-safely">Deleting safely</H2>
      <p>
        Idle is a guess until you have checked. Before deleting anything you did not create yourself:
      </p>
      <ul>
        <li>
          <strong>Read the tags and the creation date.</strong> An owner or project tag usually tells you who to
          ask.
        </li>
        <li>
          <strong>Check whether infrastructure code manages it.</strong> A resource in Terraform or CloudFormation
          should be removed from that code, or the next run will try to recreate it.
        </li>
        <li>
          <strong>Snapshot volumes before deleting them</strong> when you are not sure, and tag the snapshot with a
          date to delete it too. A snapshot costs less than the volume and can restore it:
        </li>
      </ul>
      <CodeBlock lang="bash" code={snapshotFirst} />

      <H2 id="keep-it-clean">Keeping the account clean</H2>
      <ul>
        <li>
          <strong>Tag everything with an owner and a project</strong>, and turn those tags on as cost allocation tags
          so the bill can be split by them.
        </li>
        <li>
          <strong>Set an AWS Budget</strong> with an alert, so a growing bill reaches you before the invoice does.
        </li>
        <li>
          <strong>Create resources through code</strong>, so removing a project removes everything it made.
        </li>
        <li>
          <strong>Set retention and lifecycle rules when you create things</strong>: log retention, snapshot
          policies, S3 lifecycle rules and ECR lifecycle policies for old images.
        </li>
        <li>
          <strong>Run the checks above once a month</strong>, in every region.
        </li>
      </ul>
      <p>
        To see what a setup should cost before you build it, the{" "}
        <A href="/tools/aws-cost-estimator">AWS cost estimator</A> prices EC2, EKS, NAT gateways, load balancers,
        IPv4 and EBS line by line, and the <A href="/blog/aws-nat-gateway-cost">NAT gateway cost article</A> covers
        the charge that surprises people most. If the account has grown for years and nobody knows what is safe to delete,
        I do that clean-up as a <A href="/hire/cloud-engineer">freelance AWS cloud engineer</A>, starting read-only.
      </p>
    </Prose>
  );
}
