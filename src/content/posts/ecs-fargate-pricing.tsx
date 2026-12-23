// Unit prices: AWS Price List for Amazon ECS (published 2026-12-10), EC2, ELB, VPC and NAT from the same source as the site's
// cost calculator (2026-12-10). Billing rules: the ECS, Fargate and EKS pricing pages and the EKS user guide pages on Fargate,
// checked on 2026-12-23. A month is 730 hours.
import type { PostMeta } from "@/lib/posts";
import CodeBlock from "@/components/site/CodeBlock";
import { A, Callout, DataTable, H2, Prose, type Heading } from "@/components/blog/Prose";

export const meta: PostMeta = {
  slug: "ecs-fargate-pricing",
  title: "ECS and Fargate pricing: what a small service really costs per month",
  seoTitle: "ECS and Fargate Pricing: Cost per Task and per Month",
  description:
    "ECS has no fee of its own, so what do you pay? Fargate prices per task size, a full small service priced, Fargate vs EC2, and what changes on EKS.",
  date: "2026-12-23",
  tags: ["AWS", "ECS", "EKS", "Cost"],
  readingMinutes: 8,
  service: "cloud-optimization-reliability",
  cta: "Not sure whether Fargate, EC2 or something smaller fits your service? I can price your setup line by line and tell you what I would change first.",
  summary:
    "ECS itself is free: you pay for what your containers run on. On Fargate in N. Virginia the smallest task (0.25 vCPU, 0.5 GB) costs $9.01 a month if it never stops, and Arm is about 20% cheaper. A small web service with two tasks and a load balancer comes to $67.07, of which the containers are only $36.04.",
  faqs: [
    {
      q: "Is Amazon ECS free?",
      a: "ECS has no charge of its own on Fargate or EC2. You pay for the Fargate capacity or EC2 instances, plus load balancers, public IPv4 addresses, logs and traffic. ECS Managed Instances and ECS Anywhere do have a fee.",
    },
    {
      q: "How much does a Fargate task cost per month?",
      a: "In N. Virginia, a Linux x86 task that runs all month costs $9.01 with 0.25 vCPU and 0.5 GB, $18.02 with 0.5 vCPU and 1 GB, and $36.04 with 1 vCPU and 2 GB. The same sizes on Arm cost $7.21, $14.42 and $28.84.",
    },
    {
      q: "Is Fargate more expensive than EC2?",
      a: "For the same vCPU and memory running all the time, yes. 2 vCPU and 8 GB cost $85.06 a month on Fargate and $73.58 as an m7i.large. Fargate can still be cheaper for small, bursty or scheduled work, because you do not pay for unused space on an instance.",
    },
    {
      q: "Does Fargate cost more on EKS than on ECS?",
      a: "The unit prices are the same, but the total is higher. EKS adds $73.00 a month for the cluster and 256 MB of memory to each pod, needs private subnets, and does not support Fargate Spot or Arm on Fargate.",
    },
  ],
};

export const headings: Heading[] = [
  { id: "what-you-pay-for", title: "What you pay for with ECS" },
  { id: "task-prices", title: "Fargate prices by task size" },
  { id: "whole-service", title: "A whole small service, priced" },
  { id: "fargate-vs-ec2", title: "Fargate or EC2" },
  { id: "on-eks", title: "What changes on EKS" },
  { id: "part-time", title: "Work that doesn't run all day" },
  { id: "cutting-it", title: "Ways to pay less" },
  { id: "check-your-bill", title: "Check it on your own bill" },
];

const arm = `
{
  "family": "web",
  "requiresCompatibilities": ["FARGATE"],
  "networkMode": "awsvpc",
  "cpu": "512",
  "memory": "1024",
  "runtimePlatform": {
    "cpuArchitecture": "ARM64",
    "operatingSystemFamily": "LINUX"
  }
}
`;

const bill = `
# Fargate cost for November, split into vCPU, memory and architecture
aws ce get-cost-and-usage \\
  --time-period Start=2026-11-01,End=2026-12-01 \\
  --granularity MONTHLY \\
  --metrics UnblendedCost UsageQuantity \\
  --filter '{"Dimensions": {"Key": "SERVICE", "Values": ["Amazon Elastic Container Service"]}}' \\
  --group-by Type=DIMENSION,Key=USAGE_TYPE

# What one service actually uses, against what it asked for
aws cloudwatch get-metric-statistics \\
  --namespace AWS/ECS --metric-name MemoryUtilization \\
  --dimensions Name=ClusterName,Value=prod Name=ServiceName,Value=web \\
  --start-time 2026-12-01T00:00:00Z --end-time 2026-12-15T00:00:00Z \\
  --period 86400 --statistics Average Maximum
`;

export default function Article() {
  return (
    <Prose>
      <p>
        Amazon ECS is unusual on the AWS price list: the service costs nothing, yet the bill for one small web
        application can be larger than people expect. The containers are often about half of it. This article prices the
        parts, starting with a single Fargate task and ending with a service you could put in front of users.
      </p>
      <p>
        Prices are on-demand, in US dollars, from the AWS Price List as published on 10 December 2026. A month is 730 hours.
        If you are still deciding between ECS and Kubernetes, read{" "}
        <A href="/blog/ecs-or-eks-small-team">ECS or EKS for a small team</A> first.
      </p>

      <H2 id="what-you-pay-for">What you pay for with ECS</H2>
      <p>
        There is no charge for an ECS cluster, a service or the scheduling. The{" "}
        <A href="https://aws.amazon.com/ecs/pricing/">ECS pricing page</A> says so directly. What you pay depends on where
        the containers run:
      </p>
      <DataTable
        caption="What each ECS capacity option charges"
        head={["Where tasks run", "You pay", "Extra ECS fee"]}
        rows={[
          ["Fargate", "vCPU and memory per task, per second, one-minute minimum", "None"],
          ["Your own EC2 instances", "The instances and their disks, however full they are", "None"],
          ["ECS Managed Instances", "The EC2 price of instances AWS runs for you", "Per instance: $0.012096 / hour for an m7i.large"],
          ["ECS Anywhere (your servers)", "Your own hardware", "$0.01025 / hour per server"],
        ]}
      />
      <p>
        Express Mode, which creates a Fargate service with a load balancer from a container image, has no charge of its
        own either. You pay for what it creates.
      </p>

      <H2 id="task-prices">Fargate prices by task size</H2>
      <p>
        Fargate has two rates: one for vCPU, one for memory. In N. Virginia on Linux x86 they are $0.04048 per vCPU-hour and
        $0.004445 per GB-hour. On Arm (Graviton) they are $0.03238 and $0.00356. For a task that runs all month:
      </p>
      <DataTable
        caption="Monthly Fargate price of one task running all the time, Linux, on demand"
        head={["Task size", "N. Virginia x86", "N. Virginia Arm", "Mumbai x86", "Mumbai Arm"]}
        rows={[
          ["0.25 vCPU, 0.5 GB", "$9.01", "$7.21", "$9.47", "$5.30"],
          ["0.5 vCPU, 1 GB", "$18.02", "$14.42", "$18.93", "$10.60"],
          ["1 vCPU, 2 GB", "$36.04", "$28.84", "$37.87", "$21.21"],
          ["2 vCPU, 4 GB", "$72.08", "$57.67", "$75.73", "$42.41"],
        ]}
      />
      <p>
        Arm is about 20% cheaper in N. Virginia and about 44% cheaper in Mumbai. Three rules explain most differences
        between this table and a real bill:
      </p>
      <ul>
        <li>
          <strong>The clock starts at the image pull.</strong> You pay from when Fargate starts downloading the image until
          the task stops. A large image makes every deploy and every restart cost a little more.
        </li>
        <li>
          <strong>You pay for the size, not the use.</strong> A task that sits at 5% CPU costs the same as a busy one.
        </li>
        <li>
          <strong>Storage is included up to 20 GB</strong> per task. Beyond that it is $0.000111 per GB-hour, about $0.08 per
          GB a month.
        </li>
      </ul>

      <H2 id="whole-service">A whole small service, priced</H2>
      <p>
        Two tasks with 0.5 vCPU and 1 GB each, in two availability zones, behind an Application Load Balancer. The
        difference between the two columns is only where the tasks sit in the network:
      </p>
      <DataTable
        caption="Monthly cost of a two-task Fargate service in N. Virginia, before traffic and logs"
        head={["Item", "Tasks in public subnets", "Tasks in private subnets"]}
        rows={[
          ["2 tasks, 0.5 vCPU and 1 GB", "$36.04", "$36.04"],
          ["Application Load Balancer", "$16.43", "$16.43"],
          ["Public IPv4 for the load balancer (2)", "$7.30", "$7.30"],
          ["Public IPv4 for the tasks (2)", "$7.30", "None"],
          ["NAT gateway with its address", "None", "$36.50"],
          [<strong key="t">Total</strong>, <strong key="a">$67.07</strong>, <strong key="b">$96.27</strong>],
        ]}
      />
      <p>
        In the private setup the NAT gateway costs more than both containers. That does not make it wrong: tasks without a
        public address are easier to keep closed. But a public subnet with a security group that only accepts traffic from
        the load balancer is a reasonable choice for a small service, as long as someone checks that rule. A middle way is
        private subnets with VPC endpoints for ECR, S3 and CloudWatch Logs, which have their own hourly price. The{" "}
        <A href="/blog/aws-nat-gateway-cost">NAT gateway article</A> compares the options.
      </p>
      <p>
        Not in the table: the load balancer&rsquo;s capacity units, data transfer out, CloudWatch Logs and your database.
        They depend on traffic, so I have left them out instead of guessing.
      </p>

      <H2 id="fargate-vs-ec2">Fargate or EC2</H2>
      <p>For the same amount of vCPU and memory, running all month in N. Virginia:</p>
      <DataTable
        caption="The same capacity as one Fargate task or one EC2 instance, per month"
        head={["Capacity", "Fargate", "EC2 instance", "Fargate costs"]}
        rows={[
          ["2 vCPU, 4 GB, x86", "$72.08", "$30.37 (t3.medium, burstable)", "2.4 times as much"],
          ["2 vCPU, 8 GB, x86", "$85.06", "$73.58 (m7i.large)", "16% more"],
          ["2 vCPU, 8 GB, Arm", "$68.07", "$59.57 (m7g.large)", "14% more"],
        ]}
      />
      <p>
        Against a normal instance the premium is about 15%. Against a burstable one it is large, because a t3 gives you a
        fraction of its vCPUs and the right to go above it for a while. For quiet services that is often all you need.
      </p>
      <p>
        The table assumes the instance is full, and few are. If your tasks use half of an m7i.large, you still pay for all
        of it, and Fargate is cheaper. EC2 also brings disks, operating system patches and scaling of the instances, which
        Fargate takes away. My rule of thumb: start on Fargate, and look at EC2 when the same few tasks run day and night
        and would fill an instance.
      </p>

      <H2 id="on-eks">What changes on EKS</H2>
      <p>Fargate has the same unit prices on EKS. The total is still higher, for four reasons:</p>
      <ul>
        <li>
          <strong>The cluster fee:</strong> $73.00 a month.
        </li>
        <li>
          <strong>256 MB extra for each pod.</strong> Fargate adds it for the Kubernetes components, then rounds up to the
          next size. A pod that asks for 0.5 vCPU and 1 GB is billed as 0.5 vCPU and 2 GB: $21.26 a month instead of $18.02.
        </li>
        <li>
          <strong>No Fargate Spot and no Arm.</strong> The two largest discounts are only available on ECS.
        </li>
        <li>
          <strong>Private subnets only,</strong> so the NAT gateway or VPC endpoints are not optional.
        </li>
      </ul>
      <p>
        DaemonSets do not run on Fargate either, so agents for logs and metrics become sidecars that you also pay for. The
        size each pod was given is in its <code>CapacityProvisioned</code> annotation:
      </p>
      <CodeBlock
        lang="bash"
        code={`kubectl get pod web-7d9c6b5f4-x2k8p -o jsonpath='{.metadata.annotations.CapacityProvisioned}'`}
      />
      <p>
        AWS documents these rules in the EKS guide on{" "}
        <A href="https://docs.aws.amazon.com/eks/latest/userguide/fargate-pod-configuration.html">Fargate pod configuration</A>{" "}
        and <A href="https://docs.aws.amazon.com/eks/latest/userguide/fargate.html">Fargate considerations</A>.
      </p>

      <H2 id="part-time">Work that doesn&rsquo;t run all day</H2>
      <p>This is where per-second billing pays off:</p>
      <ul>
        <li>
          A nightly job with 1 vCPU and 2 GB that runs for 10 minutes costs about $0.25 a month.
        </li>
        <li>
          A staging task with 0.5 vCPU and 1 GB that runs 10 hours a day on 22 working days costs $5.43 instead of $18.02.
          Scheduled scaling on the service can set the task count to zero at night.
        </li>
      </ul>
      <p>
        The load balancer and NAT gateway do not stop with the tasks. For a staging environment, share them between services
        or turn off the whole environment with Terraform.
      </p>

      <H2 id="cutting-it">Ways to pay less</H2>
      <ol>
        <li>
          <strong>Right-size first.</strong> Halving a task that is twice too large halves its price. Compare the task size
          with the maximum memory and CPU over a couple of weeks.
        </li>
        <li>
          <strong>Move to Arm</strong> if your image can be built for it. Most common base images support it. In the task
          definition it is one block:
          <CodeBlock lang="json" title="task-definition.json (excerpt)" code={arm} />
        </li>
        <li>
          <strong>Use Fargate Spot</strong> for workers and test environments. AWS states a discount of up to 70%, and can
          stop a Spot task with a two-minute warning.
        </li>
        <li>
          <strong>Share one load balancer</strong> between services with host or path rules. Each one you avoid saves $16.43 a
          month plus its addresses.
        </li>
        <li>
          <strong>Commit last.</strong> Compute Savings Plans cover Fargate, with savings of up to 50% according to the{" "}
          <A href="https://aws.amazon.com/fargate/pricing/">Fargate pricing page</A>. Do this after right-sizing, or you
          commit to the waste as well.
        </li>
      </ol>

      <H2 id="check-your-bill">Check it on your own bill</H2>
      <p>
        In Cost Explorer, Fargate for ECS is listed under Amazon Elastic Container Service. Usage types that contain{" "}
        <code>Fargate-ARM</code> are Arm tasks, and <code>SpotUsage</code> marks Spot:
      </p>
      <CodeBlock lang="bash" code={bill} />
      <p>
        If the maximum memory stays under half of the task size for two weeks, try the next size down. To deploy a service
        like the one priced here, with the pipeline included, see{" "}
        <A href="/blog/ecs-fargate-github-actions-terraform">ECS Fargate from GitHub Actions and Terraform</A>. If you
        want help with the whole account, I do that as a{" "}
        <A href="/hire/cloud-engineer">freelance AWS cloud engineer</A>.
      </p>
      <Callout title="Compare with the alternative you would really use">
        <p>
          For a small service the honest comparison is often not Fargate against Kubernetes, but Fargate against one small
          EC2 instance. A single <code>t3.small</code> is $15.18 a month. It has no second zone and no rolling deploys, and
          for an internal tool that may be fine.
        </p>
      </Callout>
    </Prose>
  );
}
