// import blocks (Terraform v1.5+), -generate-config-out (v1.5+) and for_each in import blocks (v1.7+) checked
// against the Terraform "Import" docs. Import ID formats are the ones in the AWS provider's resource docs.
import type { PostMeta } from "@/lib/posts";
import CodeBlock from "@/components/site/CodeBlock";
import { A, Callout, DataTable, H2, H3, Prose, type Heading } from "@/components/blog/Prose";

export const meta: PostMeta = {
  slug: "terraform-import-existing-aws-resources",
  title: "Terraform import: bring existing AWS resources under Terraform without recreating them",
  seoTitle: "Terraform import: manage existing AWS resources",
  description:
    "How to import AWS resources made in the console into Terraform with import blocks and generated config, find import IDs, and reach a plan with no changes.",
  date: "2026-12-21",
  tags: ["Terraform", "AWS"],
  readingMinutes: 10,
  service: "infrastructure-as-code",
  cta: "Production running on resources someone clicked together in the console? I can bring them under Terraform one piece at a time, with plans that show no changes before anything is touched.",
  summary:
    "Write an import block with the resource address and its AWS ID, let terraform plan -generate-config-out draft the configuration, then tidy that code until the plan shows only imports and no changes. Importing only records the existing resource in state; nothing in AWS is created, changed or deleted until you apply a plan that says so.",
  faqs: [
    {
      q: "Does terraform import change or recreate the resource in AWS?",
      a: "No. Importing only writes the existing resource into Terraform's state. Changes happen later, if the configuration you wrote differs from the real resource and you apply a plan that updates or replaces it. That is why the goal is a plan that shows the imports and no other changes.",
    },
    {
      q: "What is the difference between an import block and the terraform import command?",
      a: "The terraform import command writes to state immediately, one resource at a time, with no plan to review first. An import block, available since Terraform v1.5, is part of the configuration: terraform plan shows what will be imported, it can generate configuration for you, and the import happens on apply like any other change.",
    },
    {
      q: "Where do I find the ID to import an AWS resource?",
      a: "At the bottom of each resource's page in the AWS provider documentation, under Import. It differs by type: an EC2 instance uses its instance ID, an S3 bucket its name, an IAM role its name, and a Route 53 record the zone ID, record name and type joined with underscores.",
    },
    {
      q: "Should I delete import blocks after importing?",
      a: "You can. Once the resource is in state, the import block has nothing left to do, and Terraform treats it as already done on later plans. Many teams delete them in the next commit to keep the code clean; keeping them is harmless.",
    },
  ],
};

export const headings: Heading[] = [
  { id: "why-import", title: "What importing does, and does not do" },
  { id: "import-blocks", title: "Import blocks and generated config" },
  { id: "import-ids", title: "Finding the import ID" },
  { id: "clean-up", title: "Cleaning up the generated code" },
  { id: "pitfalls", title: "Things that catch people" },
  { id: "a-safe-order", title: "A safe order for a real account" },
];

const importBlock = `
# imports.tf
import {
  to = aws_s3_bucket.logs
  id = "acme-prod-logs"
}

import {
  to = aws_security_group.web
  id = "sg-0a1b2c3d4e5f67890"
}
`;

const generate = `
terraform init
terraform plan -generate-config-out=generated.tf
`;

const planOut = `
aws_s3_bucket.logs: Preparing import... [id=acme-prod-logs]
aws_s3_bucket.logs: Refreshing state... [id=acme-prod-logs]
...
  # aws_s3_bucket.logs will be imported
    resource "aws_s3_bucket" "logs" {
        bucket = "acme-prod-logs"
        ...
    }

Plan: 2 to import, 0 to add, 0 to change, 0 to destroy.
`;

const forEachImport = `
locals {
  queues = {
    orders  = "https://sqs.eu-west-1.amazonaws.com/111122223333/orders"
    billing = "https://sqs.eu-west-1.amazonaws.com/111122223333/billing"
  }
}

import {
  for_each = local.queues
  to       = aws_sqs_queue.this[each.key]
  id       = each.value
}

resource "aws_sqs_queue" "this" {
  for_each = local.queues
  name     = each.key
}
`;

const findIds = `
# Instance IDs with their Name tags
aws ec2 describe-instances \\
  --query 'Reservations[].Instances[].[InstanceId, Tags[?Key==\`Name\`]|[0].Value]' --output table

# Security group IDs and names in one VPC
aws ec2 describe-security-groups --filters Name=vpc-id,Values=vpc-0abc1234 \\
  --query 'SecurityGroups[].[GroupId, GroupName]' --output table
`;

const before = `
# generated.tf (as written by Terraform)
resource "aws_security_group" "web" {
  description            = "web tier"
  egress                 = [ ... ]
  ingress                = [ ... ]
  name                   = "web"
  name_prefix            = null
  revoke_rules_on_delete = null
  tags                   = {}
  tags_all               = {}
  vpc_id                 = "vpc-0abc1234"
}
`;

const after = `
# security_groups.tf (cleaned up)
resource "aws_security_group" "web" {
  name        = "web"
  description = "web tier"
  vpc_id      = aws_vpc.main.id
}

resource "aws_vpc_security_group_ingress_rule" "web_https" {
  security_group_id = aws_security_group.web.id
  cidr_ipv4         = "0.0.0.0/0"
  from_port         = 443
  to_port           = 443
  ip_protocol       = "tcp"
}
`;

const protect = `
resource "aws_db_instance" "main" {
  # ...
  lifecycle {
    prevent_destroy = true
  }
}
`;

export default function Article() {
  return (
    <Prose>
      <p>
        Most AWS accounts I am asked to look at did not start with Terraform. A VPC was made by a wizard, a
        database by hand, a few buckets and security groups by whoever needed them that week. Rebuilding all of
        that from scratch is rarely an option, because production is already running on it. Importing lets
        Terraform take over the resources you already have, and done carefully, it changes nothing in the account.
      </p>

      <H2 id="why-import">What importing does, and does not do</H2>
      <p>
        Terraform decides what to do by comparing three things: your configuration, its state file, and the real
        resources. A resource made in the console exists in AWS but in neither of the other two, so Terraform does
        not know it is there. If you write a matching resource block and run <code>apply</code>, Terraform tries
        to create a second one, which either fails because the name is taken or quietly makes a duplicate.
      </p>
      <p>
        Importing adds the existing resource to state and links it to an address in your code, such as{" "}
        <code>aws_s3_bucket.logs</code>. It does not create, change or delete anything in AWS. The risk comes one
        step later: if the code you write does not match the real resource, the next plan will try to change it to
        match your code, and some of those changes <A href="/blog/terraform-plan-forces-replacement">force a
        replacement</A>. The whole process is about reaching a plan that says nothing will change.
      </p>
      <Callout title="Set up remote state first">
        <p>
          Imported resources are often the important ones. Before you import anything, make sure the state lives
          in a shared, locked backend rather than on one laptop; the{" "}
          <A href="/blog/terraform-remote-state-s3-locking">S3 remote state article</A> shows the setup.
        </p>
      </Callout>

      <H2 id="import-blocks">Import blocks and generated config</H2>
      <p>
        Since Terraform v1.5, the way to import is an <code>import</code> block in your configuration. It names the
        address the resource will have (<code>to</code>) and the ID AWS knows it by (<code>id</code>):
      </p>
      <CodeBlock lang="hcl" code={importBlock} />
      <p>
        You still need a resource block for each address. Writing it by hand means reading every setting off the
        console, which is slow and easy to get wrong, so let Terraform draft it. With the import blocks in place
        and no resource blocks yet, run:
      </p>
      <CodeBlock lang="bash" code={generate} />
      <p>
        Terraform reads each resource from AWS and writes matching resource blocks into <code>generated.tf</code>.
        The file must not exist yet. Then run a normal <code>terraform plan</code> and read the summary:
      </p>
      <CodeBlock lang="text" code={planOut} />
      <p>
        <code>2 to import, 0 to add, 0 to change, 0 to destroy</code> is the result you want. Anything in the add,
        change or destroy columns means the code and the real resource still differ, and the plan shows which
        attribute. When it is clean, <code>terraform apply</code> records the imports in state, and nothing in AWS
        is touched.
      </p>
      <p>
        From Terraform v1.7, an import block can use <code>for_each</code>, which helps when you bring in a set of
        similar resources and want them under one resource block:
      </p>
      <CodeBlock lang="hcl" code={forEachImport} />
      <p>
        The older <code>terraform import ADDRESS ID</code> command still works, but it writes to state straight
        away, one resource per run, with no plan to review and no generated code. On a current Terraform version,
        import blocks are the better choice. OpenTofu supports the same blocks.
      </p>

      <H2 id="import-ids">Finding the import ID</H2>
      <p>
        The <code>id</code> is not always the ID you see in the console. Each resource&apos;s page in the{" "}
        <A href="https://registry.terraform.io/providers/hashicorp/aws/latest/docs">AWS provider documentation</A>{" "}
        ends with an Import section that gives the format. A few common ones:
      </p>
      <DataTable
        caption="Import ID formats for common AWS resources"
        head={["Resource", "Import ID", "Example"]}
        rows={[
          ["aws_instance", "Instance ID", "i-0abc1234def567890"],
          ["aws_s3_bucket", "Bucket name", "acme-prod-logs"],
          ["aws_security_group", "Security group ID", "sg-0a1b2c3d4e5f67890"],
          ["aws_iam_role", "Role name", "app-task-role"],
          ["aws_db_instance", "DB identifier", "prod-postgres"],
          ["aws_route53_record", "Zone ID, name and type joined by _", "Z123ABC_api.example.com_A"],
          ["aws_sqs_queue", "Queue URL", "https://sqs.eu-west-1.amazonaws.com/111122223333/orders"],
        ]}
      />
      <p>The AWS CLI lists most of these faster than the console does:</p>
      <CodeBlock lang="bash" code={findIds} />

      <H2 id="clean-up">Cleaning up the generated code</H2>
      <p>
        Generated configuration is a starting point, not code you want to keep as it is. It writes every
        argument, including defaults and empty values, and hard-codes IDs that should be references:
      </p>
      <CodeBlock lang="hcl" code={before} />
      <p>Tidy it before you apply, and re-run <code>terraform plan</code> after each change:</p>
      <ul>
        <li>
          <strong>Remove arguments set to null or to the provider&apos;s default</strong>, and computed ones such as{" "}
          <code>tags_all</code>. If removing one makes the plan show a change, put it back.
        </li>
        <li>
          <strong>Replace hard-coded IDs with references</strong> once the related resource is also managed, so{" "}
          <code>vpc_id = aws_vpc.main.id</code> instead of the literal ID.
        </li>
        <li>
          <strong>Move blocks into sensible files and names.</strong> The address chosen in the import block is the
          one that ends up in state, so pick names you will keep; renaming later needs a <code>moved</code> block.
        </li>
        <li>
          <strong>Split out separate resources</strong> where the AWS provider expects them, which is the next
          section.
        </li>
      </ul>
      <CodeBlock lang="hcl" code={after} />
      <p>
        The <A href="/tools/terraform-plan-explainer">Terraform plan explainer</A> helps when a plan is too long to
        read through: paste the output of <code>terraform show -json</code> and it lists what will be created,
        changed, replaced or destroyed, with risky replacements first.
      </p>

      <H2 id="pitfalls">Things that catch people</H2>

      <H3>One resource, several Terraform resources</H3>
      <p>
        What the console shows as one bucket is several resources in the AWS provider: since version 4, settings
        such as versioning, encryption, lifecycle rules and the bucket policy are separate resources like{" "}
        <code>aws_s3_bucket_versioning</code> and <code>aws_s3_bucket_policy</code>, and each needs its own import.
        If you import only <code>aws_s3_bucket</code>, Terraform does not manage those settings at all; it neither
        keeps nor removes them. Security group rules work the same way when you use the separate rule resources,
        as above.
      </p>

      <H3>Two ways to manage the same thing</H3>
      <p>
        Never manage the same setting both inline and as a separate resource, such as <code>ingress</code> blocks
        on a security group plus <code>aws_vpc_security_group_ingress_rule</code> resources for the same group.
        The two fight on every apply, each removing what the other added. Pick one style per resource type and
        stick to it.
      </p>

      <H3>Importing into two states</H3>
      <p>
        A resource should be in exactly one state file. If two configurations both import the same security group,
        both will try to manage it, and a <code>destroy</code> in one removes it from under the other. When you split
        a large account into several Terraform roots, decide which root owns each resource before importing.
      </p>

      <H3>Protecting what you cannot recreate</H3>
      <p>
        For databases, buckets with data and anything else that would hurt to lose, add{" "}
        <code>prevent_destroy</code> as you import them. Any plan that would destroy the resource then fails instead
        of being one click from running:
      </p>
      <CodeBlock lang="hcl" code={protect} />

      <H2 id="a-safe-order">A safe order for a real account</H2>
      <p>
        On an account with production running on it, I import in small batches rather than all at once, so each
        plan stays short enough to read:
      </p>
      <ol>
        <li>
          <strong>Inventory first.</strong> List what exists by type, and note which resources depend on which.
        </li>
        <li>
          <strong>Start with resources that are cheap to get wrong</strong>, such as IAM policies and log groups,
          to settle on the code layout and naming.
        </li>
        <li>
          <strong>Then the network</strong>: VPC, subnets, route tables, gateways, security groups. Everything else
          refers to it.
        </li>
        <li>
          <strong>Then compute and data</strong>, with <code>prevent_destroy</code> on the data stores.
        </li>
        <li>
          <strong>After each batch,</strong> apply only when the plan shows imports and no other changes, commit,
          and delete the import blocks.
        </li>
        <li>
          <strong>Finally, run a plan on a schedule</strong> to catch anyone changing the imported resources in the
          console again.
        </li>
      </ol>
      <p>
        After that, the account can be changed through pull requests like any other code. If you are starting new
        infrastructure rather than adopting old, the{" "}
        <A href="/blog/terraform-templates-aws-starting-points">Terraform starting points for AWS</A> are a quicker
        route. For an account with hundreds of hand-made resources, it can help to have a freelance{" "}
        <A href="/hire/cloud-engineer">AWS cloud engineer</A> set up the first batches with you and leave you the pattern.
      </p>
    </Prose>
  );
}
