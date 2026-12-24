// DRAFT: written from the public repo on 2026-12-07; review before publishing.
import type { PostMeta } from "@/lib/posts";
import CodeBlock from "@/components/site/CodeBlock";
import { A, Callout, H2, Prose, type Heading } from "@/components/blog/Prose";

export const meta: PostMeta = {
  slug: "terraform-templates-aws-starting-points",
  title: "Six Terraform templates for AWS, and what to add before a team uses them",
  seoTitle: "Six Terraform templates for AWS, and what to add",
  description:
    "Standalone Terraform templates for EC2, security groups, a VPC, S3, RDS and EKS, each driven by one tfvars file, plus five changes that make them team-safe.",
  date: "2026-12-02",
  tags: ["Terraform", "AWS", "AWS S3"],
  readingMinutes: 7,
  service: "infrastructure-as-code",
  project: "terraform-templates",
  cta: "Is your AWS setup clicked together in the console, or copied from an old project? I can turn it into Terraform your team can review and rerun.",
  summary:
    "My Terraform templates are six standalone folders for common AWS resources, each changed through one terraform.tfvars file and run with init, plan, apply and destroy. Before a team uses them, pin the Terraform and provider versions, commit the lock file, move state to S3, keep passwords out of tfvars and run plan in CI.",
};

export const headings: Heading[] = [
  { id: "why-templates", title: "Why templates and not a blank file" },
  { id: "the-six", title: "The six templates" },
  { id: "one-folder", title: "One folder, one tfvars file" },
  { id: "defaults", title: "The defaults worth copying" },
  { id: "for-a-team", title: "Five changes before a team uses them" },
  { id: "modules", title: "When to turn them into modules" },
];

const cycle = `
git clone https://github.com/ajayautade/terraform-templates.git
cd terraform-templates/s3-bucket

# set your region and a globally unique bucket name
nano terraform.tfvars

terraform init
terraform plan
terraform apply

# when you are finished
terraform destroy
`;

const tfvars = `
aws_region  = "ap-south-1"
bucket_name = "YOUR_UNIQUE_BUCKET_NAME"
`;

const publicBlock = `
resource "aws_s3_bucket_public_access_block" "block_public" {
  bucket = aws_s3_bucket.bucket.id

  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}
`;

const versions = `
terraform {
  required_version = ">= 1.11"

  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 6.0"
    }
  }
}

provider "aws" {
  region = var.aws_region

  default_tags {
    tags = {
      Project   = var.project_name
      ManagedBy = "terraform"
    }
  }
}
`;

const rdsPassword = `
resource "aws_db_instance" "db" {
  # ...engine, size and storage as before...
  username                    = var.db_username
  manage_master_user_password = true   # RDS creates and rotates it in Secrets Manager
}
`;

const ci = `
terraform fmt -check -recursive
terraform init -input=false
terraform validate
terraform plan -input=false -out=tfplan
`;

const moduleUse = `
module "network" {
  source = "git::https://github.com/acme/terraform-modules.git//vpc?ref=v1.2.0"

  project_name = "shop"
  vpc_cidr     = "10.20.0.0/16"
}
`;

export default function Article() {
  return (
    <Prose>
      <p>
        Most small AWS jobs begin with the same few resources: a network, a server, a firewall rule, a bucket,
        a database. Writing that Terraform from an empty file every time is slow. Copying it from an old
        project is worse, because the old project&apos;s names, sizes and shortcuts come along with it.
      </p>
      <p>
        So I keep a set of <A href="/projects/terraform-templates">clean starting points</A>. This article
        covers how they are laid out, which defaults are worth copying, and what I add when a template stops
        being a personal starting point and becomes something a team runs.
      </p>

      <H2 id="why-templates">Why templates and not a blank file</H2>
      <p>
        A template is a decision you only make once. The S3 template already turns on versioning, encryption
        and the public access block, so a bucket made from it is never left in the default state. The EC2
        template opens SSH only to an address you give it. Starting from that is quicker and safer than
        remembering it each time.
      </p>

      <H2 id="the-six">The six templates</H2>
      <ul>
        <li>
          <strong>ec2-instance</strong>: one server with its own security group.
        </li>
        <li>
          <strong>security-group</strong>: a firewall with the ports a DevOps toolchain uses: SSH, HTTP and HTTPS, Jenkins, SonarQube, Prometheus and Grafana.
        </li>
        <li>
          <strong>vpc</strong>: a network with two public and two private subnets, an internet gateway and a
          NAT gateway.
        </li>
        <li>
          <strong>s3-bucket</strong>: a bucket with versioning, encryption and public access blocked.
        </li>
        <li>
          <strong>rds</strong>: a MySQL or PostgreSQL database.
        </li>
        <li>
          <strong>eks</strong>: a Kubernetes cluster.
        </li>
      </ul>
      <p>Every one of them is used the same way:</p>
      <CodeBlock lang="bash" code={cycle} />
      <Callout title="Destroy is part of the workflow">
        <p>
          AWS bills by the hour, and the VPC&apos;s NAT gateway and the EKS cluster cost money even when
          nothing runs on them. When you are trying a template out, <code>terraform destroy</code> is the
          last step, not an optional one. To see what they cost before you apply, use the{" "}
          <A href="/tools/aws-cost-estimator">EC2 pricing and EKS cost calculator</A>.
        </p>
      </Callout>

      <H2 id="one-folder">One folder, one tfvars file</H2>
      <p>
        The templates do not depend on each other. Each folder has its own <code>main.tf</code>,{" "}
        <code>variables.tf</code> and <code>outputs.tf</code>, so you can copy one folder into another project
        and nothing else comes with it.
      </p>
      <p>
        Everything you are expected to change lives in <code>terraform.tfvars</code>. The resource code stays
        untouched, which keeps it readable and makes the difference between two uses of the same template
        easy to see:
      </p>
      <CodeBlock lang="hcl" title="s3-bucket/terraform.tfvars" code={tfvars} />

      <H2 id="defaults">The defaults worth copying</H2>
      <p>
        If you take one thing from the templates, take the S3 defaults. All four public access settings are
        on, so neither an ACL nor a bucket policy can make the bucket public by accident:
      </p>
      <CodeBlock lang="hcl" title="s3-bucket/main.tf" code={publicBlock} />
      <p>
        The others: versioning, so an overwritten or deleted file can be recovered; encryption at rest; SSH
        limited to one IP address on the EC2 template; and a <code>.gitignore</code> that keeps{" "}
        <code>*.tfstate</code> files out of Git, because state can contain secrets.
      </p>

      <H2 id="for-a-team">Five changes before a team uses them</H2>
      <p>
        The templates are written for one person learning or trying something. When a team runs them against
        a shared account, these five changes matter:
      </p>
      <p>
        <strong>1. Pin the versions.</strong> The templates only declare <code>provider &quot;aws&quot;</code>,
        so <code>init</code> pulls whichever provider version is newest that day. Two people can end up on
        different versions with different behaviour. A <code>terraform</code> block fixes that, and{" "}
        <code>default_tags</code> labels every resource for cost reports at the same time:
      </p>
      <CodeBlock lang="hcl" title="versions.tf" code={versions} />
      <p>
        <strong>2. Commit the lock file.</strong> The templates&apos; <code>.gitignore</code> excludes{" "}
        <code>.terraform.lock.hcl</code>. For a shared configuration, commit it: it records the exact provider
        versions and checksums, so CI and every teammate install the same thing.
      </p>
      <p>
        <strong>3. Move state to S3.</strong> Local state works for one person. For a team it needs to be in
        one shared, locked place. I wrote up the full setup in{" "}
        <A href="/blog/terraform-remote-state-s3-locking">Terraform remote state on S3 with locking</A>.
      </p>
      <p>
        <strong>4. Keep passwords out of tfvars.</strong> The RDS template takes the database password as a
        variable in <code>terraform.tfvars</code>, which is easy to commit by mistake. Let RDS generate and
        store it in Secrets Manager instead:
      </p>
      <CodeBlock lang="hcl" title="rds/main.tf" code={rdsPassword} />
      <p>
        <strong>5. Run plan in CI.</strong> Nobody should apply a change that has not been reviewed. On every
        pull request, run:
      </p>
      <CodeBlock lang="bash" code={ci} />
      <p>
        Then post the plan on the pull request. The{" "}
        <A href="/tools/terraform-plan-explainer">Terraform plan explainer</A> turns a plan into a short list
        of what will be created, changed and destroyed, and flags anything that replaces a resource.
      </p>

      <H2 id="modules">When to turn them into modules</H2>
      <p>
        Copying a folder is fine while you use a template once or twice. When the same VPC appears in three
        projects and you fix a bug in one, the other two keep the bug. That is the moment to make it a module:
        move the folder into its own repository, tag releases, and call it with a fixed version.
      </p>
      <CodeBlock lang="hcl" code={moduleUse} />
      <p>
        The <code>?ref=v1.2.0</code> matters. Each project moves to a new version of the module when it is
        ready, instead of picking up every change the day it lands. A small set of modules like this is often the first
        part of an <A href="/hire/platform-engineer">internal platform</A>.
      </p>
      <p>
        The templates and their README are on the <A href="/projects/terraform-templates">project page</A>. For
        how the VPC template&apos;s layout grows into a full application stack, see{" "}
        <A href="/blog/aws-3-tier-architecture-terraform">A 3-tier AWS architecture in Terraform, tier by tier</A>.
      </p>
    </Prose>
  );
}
