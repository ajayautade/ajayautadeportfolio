// DRAFT: written for review on 2026-12-07; check every claim against the linked Terraform docs before publishing.
import type { PostMeta } from "@/lib/posts";
import CodeBlock from "@/components/site/CodeBlock";
import { A, Callout, H2, Prose, type Heading } from "@/components/blog/Prose";

export const meta: PostMeta = {
  slug: "terraform-remote-state-s3-locking",
  title: "Terraform remote state on S3 with locking, and no DynamoDB table",
  seoTitle: "Terraform state on S3 with locking, no DynamoDB",
  description:
    "Move Terraform state into an encrypted, versioned S3 bucket with native state locking, a least-privilege IAM policy and one state file per environment.",
  date: "2026-12-01",
  tags: ["Terraform", "AWS S3", "IAM"],
  readingMinutes: 7,
  service: "infrastructure-as-code",
  cta: "Is your Terraform state on one person's laptop, or in a bucket nobody has locked down? I can move it to a shared backend and set up the access rules.",
  summary:
    "Keep Terraform state in a versioned, encrypted S3 bucket with public access blocked, and set use_lockfile = true so Terraform locks the state with a .tflock object next to it, without a DynamoDB table. Give each environment its own state key, and move existing local state with terraform init -migrate-state.",
};

export const headings: Heading[] = [
  { id: "why-local-state-breaks", title: "Why local state stops working" },
  { id: "the-bucket", title: "Create the state bucket first" },
  { id: "the-backend", title: "Point Terraform at it" },
  { id: "locking", title: "How the lock works" },
  { id: "iam", title: "The IAM permissions it needs" },
  { id: "environments", title: "One state file per environment" },
  { id: "migrate", title: "Moving existing local state" },
  { id: "checklist", title: "Checklist" },
];

const bucket = `
# bootstrap/main.tf  (applied once, with its own local state)
resource "aws_s3_bucket" "state" {
  bucket = "acme-terraform-state-123456789012"

  lifecycle {
    prevent_destroy = true
  }
}

resource "aws_s3_bucket_versioning" "state" {
  bucket = aws_s3_bucket.state.id
  versioning_configuration {
    status = "Enabled"
  }
}

resource "aws_s3_bucket_server_side_encryption_configuration" "state" {
  bucket = aws_s3_bucket.state.id
  rule {
    apply_server_side_encryption_by_default {
      sse_algorithm = "aws:kms"
    }
  }
}

resource "aws_s3_bucket_public_access_block" "state" {
  bucket                  = aws_s3_bucket.state.id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}
`;

const backend = `
terraform {
  required_version = ">= 1.11"

  backend "s3" {
    bucket       = "acme-terraform-state-123456789012"
    key          = "prod/network/terraform.tfstate"
    region       = "ap-south-1"
    encrypt      = true
    use_lockfile = true
  }
}
`;

const lockError = `
Error: Error acquiring the state lock

Lock Info:
  ID:        3c2a9a4e-...
  Path:      acme-terraform-state-123456789012/prod/network/terraform.tfstate
  Operation: OperationTypeApply
  Who:       ajay@build-runner
`;

const policy = `
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Sid": "ListStateBucket",
      "Effect": "Allow",
      "Action": "s3:ListBucket",
      "Resource": "arn:aws:s3:::acme-terraform-state-123456789012",
      "Condition": { "StringLike": { "s3:prefix": "prod/network/*" } }
    },
    {
      "Sid": "ReadWriteState",
      "Effect": "Allow",
      "Action": ["s3:GetObject", "s3:PutObject"],
      "Resource": "arn:aws:s3:::acme-terraform-state-123456789012/prod/network/terraform.tfstate"
    },
    {
      "Sid": "ManageLockFile",
      "Effect": "Allow",
      "Action": ["s3:GetObject", "s3:PutObject", "s3:DeleteObject"],
      "Resource": "arn:aws:s3:::acme-terraform-state-123456789012/prod/network/terraform.tfstate.tflock"
    }
  ]
}
`;

const partial = `
# backend.tf: the parts that never change
terraform {
  backend "s3" {
    bucket       = "acme-terraform-state-123456789012"
    region       = "ap-south-1"
    encrypt      = true
    use_lockfile = true
  }
}

# envs/staging.s3.tfbackend
key = "staging/app/terraform.tfstate"

# envs/prod.s3.tfbackend
key = "prod/app/terraform.tfstate"
`;

const initEnv = `
terraform init -backend-config=envs/staging.s3.tfbackend
`;

const migrate = `
# 1. Add the backend block, then:
terraform init -migrate-state

# 2. Confirm nothing changed
terraform plan    # expect: No changes.

# 3. Only then remove the old local copies
rm terraform.tfstate terraform.tfstate.backup
`;

export default function Article() {
  return (
    <Prose>
      <p>
        Terraform keeps a record of everything it manages in a state file. By default that file is{" "}
        <code>terraform.tfstate</code> in your working directory, which is fine while you are the only person
        running Terraform and you never lose your laptop. My{" "}
        <A href="/projects/terraform-templates">Terraform templates</A> use local state on purpose, because
        they are meant to be cloned and tried. Once a second person or a CI job runs <code>apply</code>, the
        state has to move somewhere shared.
      </p>

      <H2 id="why-local-state-breaks">Why local state stops working</H2>
      <ul>
        <li>
          <strong>Two copies drift apart.</strong> If you and a colleague each have a state file, each of you
          sees a different version of what exists in AWS. The next <code>apply</code> can try to create
          something that is already there, or delete something it no longer knows about.
        </li>
        <li>
          <strong>Two runs at once corrupt it.</strong> Without a lock, two <code>apply</code> runs can both
          read the same state and both write back their own version.
        </li>
        <li>
          <strong>It holds secrets in plain text.</strong> Database passwords, generated keys and other
          sensitive values end up in state. It must never be committed to Git, which is why the templates&apos;{" "}
          <code>.gitignore</code> excludes <code>*.tfstate</code>.
        </li>
      </ul>
      <p>
        An S3 bucket fixes all three: one copy, a lock around every write, and encryption and access control
        you decide.
      </p>

      <H2 id="the-bucket">Create the state bucket first</H2>
      <p>
        The backend cannot create the bucket it stores state in, so the bucket comes first. I keep it in a
        tiny separate configuration that is applied once. These settings matter more here than for any other
        bucket you own:
      </p>
      <CodeBlock lang="hcl" title="bootstrap/main.tf" code={bucket} />
      <ul>
        <li>
          <strong>Versioning</strong> is your undo button. If a bad run writes broken state, you can restore
          the previous version from the bucket.
        </li>
        <li>
          <strong>Encryption</strong> with KMS, because the file contains secrets.
        </li>
        <li>
          <strong>Public access blocked</strong> on all four settings.
        </li>
        <li>
          <strong>
            <code>prevent_destroy</code>
          </strong>{" "}
          so a stray <code>terraform destroy</code> in the bootstrap folder fails instead of deleting
          every state file you have.
        </li>
      </ul>

      <H2 id="the-backend">Point Terraform at it</H2>
      <p>In each configuration that should use the bucket, add a backend block:</p>
      <CodeBlock lang="hcl" title="backend.tf" code={backend} />
      <p>
        Backend blocks are read before anything else, so they cannot use variables or locals. Every value
        is either written out like this or passed in at <code>init</code> time, which the environments
        section below uses.
      </p>

      <H2 id="locking">How the lock works</H2>
      <p>
        For years, locking S3 state meant creating a DynamoDB table and passing its name as{" "}
        <code>dynamodb_table</code>. <A href="https://developer.hashicorp.com/terraform/language/backend/s3">
        The S3 backend</A> can now lock on its own: with <code>use_lockfile = true</code>, Terraform writes a{" "}
        <code>.tflock</code> object next to the state file before it changes anything, using an S3
        conditional write so that only one run can create it. When the run ends, it deletes the object.
      </p>
      <p>
        The option arrived in Terraform 1.10, and HashiCorp now marks the DynamoDB arguments as deprecated,
        which is why the example sets <code>required_version</code>. Check your version with{" "}
        <code>terraform version</code> before relying on it. If you already use a DynamoDB table, you can set
        both options during the move, then drop the table once every runner is on a new enough version.
      </p>
      <p>When a second run tries to take the lock, it stops with an error that tells you who holds it:</p>
      <CodeBlock lang="text" code={lockError} />
      <Callout title="Stuck locks">
        <p>
          If a run is killed halfway, the lock object can stay behind. Make sure nothing is still running,
          then release it with <code>terraform force-unlock</code> and the lock ID from the error. Never use
          it to get past a lock that someone else is actively holding.
        </p>
      </Callout>

      <H2 id="iam">The IAM permissions it needs</H2>
      <p>
        The identity that runs Terraform needs to list the bucket, read and write the state object, and
        create and delete the lock object. Scope it to the one key it works on:
      </p>
      <CodeBlock lang="json" title="terraform-state-access.json" code={policy} />
      <p>
        If the bucket uses a customer-managed KMS key, that identity also needs <code>kms:Encrypt</code>,{" "}
        <code>kms:Decrypt</code> and <code>kms:GenerateDataKey</code> on it. In CI, give the pipeline a role
        to assume instead of stored keys; I wrote up how in{" "}
        <A href="/blog/github-actions-aws-oidc-terraform">GitHub Actions to AWS without long-lived keys</A>.
        To check a policy like this one in plain English, paste it into the{" "}
        <A href="/tools/iam-policy-explainer">IAM policy explainer</A>.
      </p>

      <H2 id="environments">One state file per environment</H2>
      <p>
        Staging and production should never share a state file. One mistake in a shared file and a staging
        change can plan to delete production. The simplest split is one key per environment, set at{" "}
        <code>init</code> time with a partial backend configuration:
      </p>
      <CodeBlock lang="hcl" code={partial} />
      <CodeBlock lang="bash" code={initEnv} />
      <p>
        Smaller state files are also faster to plan and safer to change, so I split large setups further by
        layer, for example <code>network</code>, <code>data</code> and <code>app</code>, each with its own
        key. For real separation, put production in its own AWS account with its own bucket.
      </p>

      <H2 id="migrate">Moving existing local state</H2>
      <p>
        If you already have a local <code>terraform.tfstate</code>, Terraform can copy it into the bucket for
        you:
      </p>
      <CodeBlock lang="bash" code={migrate} />
      <p>
        The <code>plan</code> in step 2 is the important part. &quot;No changes&quot; proves the state in
        the bucket matches what is running in AWS. Keep a copy of the old local file somewhere safe until
        you have seen a few clean runs.
      </p>

      <H2 id="checklist">Checklist</H2>
      <ul>
        <li>A dedicated bucket with versioning, KMS encryption, public access blocked and <code>prevent_destroy</code>.</li>
        <li>
          <code>use_lockfile = true</code> and a <code>required_version</code> that supports it.
        </li>
        <li>An IAM policy scoped to the state key and its <code>.tflock</code> object.</li>
        <li>One key per environment, and per layer once a configuration grows.</li>
        <li>No <code>*.tfstate</code> files in Git, ever.</li>
        <li>
          A <code>terraform plan</code> on every pull request, so changes are reviewed before they reach the
          state. The <A href="/tools/terraform-plan-explainer">Terraform plan explainer</A> summarises what a
          plan will create, change and destroy.
        </li>
      </ul>
    </Prose>
  );
}
