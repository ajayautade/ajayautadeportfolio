// Lock output below was produced with Terraform v1.15.5 (local backend) on 2026-12-10; user, host and IDs replaced.
// Backend lock behaviour checked against developer.hashicorp.com and the Terraform v1.15.5 source
// (internal/backend/remote-state/{s3,azure,gcs}, internal/command/clistate, internal/command/unlock.go).
import type { PostMeta } from "@/lib/posts";
import CodeBlock from "@/components/site/CodeBlock";
import { A, Callout, DataTable, H2, Prose, type Heading } from "@/components/blog/Prose";

export const meta: PostMeta = {
  slug: "terraform-error-acquiring-state-lock",
  title: "Terraform “Error acquiring the state lock”: what it means and how to fix it safely",
  seoTitle: "Terraform “Error acquiring the state lock”: the fix",
  description:
    "Why Terraform says \"Error acquiring the state lock\", how to read the Lock Info, the error on S3, DynamoDB, azurerm and GCS, and when force-unlock is safe.",
  date: "2026-12-10",
  tags: ["Terraform", "AWS S3", "CI/CD"],
  readingMinutes: 8,
  service: "infrastructure-as-code",
  cta: "Do your Terraform runs keep tripping over each other's locks? I can set up the backend and the pipeline so applies queue instead of colliding.",
  summary:
    "The error means another Terraform run holds the lock on this state, or a run that died never released it. Check the Who and Created fields and your CI runs first: if something is still running, wait or retry with -lock-timeout. Only when you are sure the holder is gone, run terraform force-unlock with the lock ID from the error.",
  faqs: [
    {
      q: "How do I fix \"Error acquiring the state lock\" in Terraform?",
      a: "Read the Lock Info block. If the Who and Created fields point to a run that is still going, wait for it or retry with -lock-timeout. If that run crashed or was cancelled, run terraform force-unlock LOCK_ID from the same configuration and workspace, then run terraform plan to check the state.",
    },
    {
      q: "Is terraform force-unlock safe?",
      a: "It does not touch your infrastructure, only the lock. It is safe when the run that took the lock is definitely dead. If that run is still alive, unlocking lets a second run write the same state at the same time, which HashiCorp warns can cause multiple writers.",
    },
    {
      q: "Can I use -lock=false to get past the error?",
      a: "Not for apply. Terraform's documentation calls it dangerous if others might run commands against the same workspace, because nothing then stops two runs from writing the state at once. Fix the lock instead of switching it off.",
    },
    {
      q: "What does ConditionalCheckFailedException mean in a Terraform lock error?",
      a: "It is the DynamoDB error returned when Terraform tries to write its lock item and an item with the same LockID already exists. In other words, the state is already locked, through the older DynamoDB locking that the S3 backend now marks as deprecated.",
    },
  ],
};

export const headings: Heading[] = [
  { id: "what-it-means", title: "What the error means" },
  { id: "lock-info", title: "Reading the Lock Info block" },
  { id: "per-backend", title: "What it looks like on each backend" },
  { id: "is-it-running", title: "Step 1: is something still running?" },
  { id: "lock-timeout", title: "Step 2: wait for it with -lock-timeout" },
  { id: "force-unlock", title: "Step 3: force-unlock a dead lock" },
  { id: "manual", title: "Last resort: remove the lock by hand" },
  { id: "lock-false", title: "Why not -lock=false?" },
  { id: "releasing", title: "\"Error releasing the state lock\"" },
  { id: "prevent", title: "Stop it happening in CI" },
];

const lockError = `
╷
│ Error: Error acquiring the state lock
│
│ Error message: <the backend's reason, see below>
│ Lock Info:
│   ID:        5b3e2a61-0d8c-4f1e-9a27-6c4d1e8f0b93
│   Path:      acme-terraform-state/prod/network/terraform.tfstate
│   Operation: OperationTypeApply
│   Who:       runner@build-host
│   Version:   1.15.5
│   Created:   2026-12-10 09:14:02.183457 +0000 UTC
│   Info:
│
│
│ Terraform acquires a state lock to protect the state from being written
│ by multiple users at the same time. Please resolve the issue above and try
│ again. For most commands, you can disable locking with the "-lock=false"
│ flag, but this is not recommended.
╵
`;

const timeout = `
terraform plan -lock-timeout=10m
terraform apply -lock-timeout=10m tfplan
`;

const forceUnlock = `
# Same directory, same backend config, same workspace as the run that failed
terraform init
terraform workspace show

terraform force-unlock 5b3e2a61-0d8c-4f1e-9a27-6c4d1e8f0b93
# Do you really want to force-unlock?
#   Enter a value: yes
#
# Terraform state has been successfully unlocked!

# Then check what the dead run left behind
terraform plan
`;

const s3Manual = `
# S3 native locking: the lock is <key>.tflock next to the state object
aws s3 cp s3://acme-terraform-state/prod/network/terraform.tfstate.tflock -
aws s3 rm s3://acme-terraform-state/prod/network/terraform.tfstate.tflock
`;

const ddbManual = `
# DynamoDB locking: the lock item's LockID is "<bucket>/<key>"
aws dynamodb get-item --table-name terraform-locks \\
  --key '{"LockID": {"S": "acme-terraform-state/prod/network/terraform.tfstate"}}'

aws dynamodb delete-item --table-name terraform-locks \\
  --key '{"LockID": {"S": "acme-terraform-state/prod/network/terraform.tfstate"}}'
`;

const workflow = `
name: terraform-apply
on:
  push:
    branches: [main]

concurrency:
  group: terraform-prod-network   # one group per state file
  cancel-in-progress: false       # queue, never kill a running apply

jobs:
  apply:
    runs-on: ubuntu-latest
    environment: production
    timeout-minutes: 60
    steps:
      - uses: actions/checkout@v7
      - uses: hashicorp/setup-terraform@v4
      - run: terraform init -input=false
      - run: terraform apply -input=false -auto-approve -lock-timeout=10m
`;

export default function Article() {
  return (
    <Prose>
      <p>
        You run <code>terraform plan</code> or <code>apply</code> and it stops before doing anything, with{" "}
        <code>Error acquiring the state lock</code> and a block of lock details. Nothing is broken yet. Terraform
        refused to start because it could not get exclusive access to the state, and that refusal is the lock doing
        its job. The fix depends on one question: is the run that holds the lock still alive?
      </p>

      <H2 id="what-it-means">What the error means</H2>
      <p>
        If your <A href="https://developer.hashicorp.com/terraform/language/state/locking">backend supports locking</A>,
        Terraform locks the state for every operation that could write it, and if it cannot get the lock it does not
        continue. That includes <code>plan</code> as well as <code>apply</code>, so a long plan in one terminal can
        block an apply in another. The lock exists so that two runs never read the same state, make different
        changes and both write back their own version.
      </p>
      <p>
        There are only two reasons the lock is taken: another run is genuinely in progress, or a run died before it
        could release the lock (a killed laptop session, a cancelled CI job, a runner that lost its network). Your
        job is to work out which.
      </p>

      <H2 id="lock-info">Reading the Lock Info block</H2>
      <p>This is the format Terraform v1.15.5 prints, with the values replaced:</p>
      <CodeBlock lang="text" code={lockError} />
      <ul>
        <li>
          <strong>ID</strong> is the lock ID. You need it, exactly, for <code>force-unlock</code>.
        </li>
        <li>
          <strong>Path</strong> is the state the lock protects. On the S3 backend it is <code>bucket/key</code>.
        </li>
        <li>
          <strong>Operation</strong> is what the holder was doing, such as <code>OperationTypePlan</code> or{" "}
          <code>OperationTypeApply</code>. A held apply lock deserves more care than a plan.
        </li>
        <li>
          <strong>Who</strong> is <code>user@hostname</code> of the machine that took the lock. A CI runner&apos;s
          hostname usually gives it away.
        </li>
        <li>
          <strong>Version</strong> is the Terraform version that took it, and <strong>Created</strong> is when, in
          UTC.
        </li>
      </ul>

      <H2 id="per-backend">What it looks like on each backend</H2>
      <p>
        The Lock Info block is the same everywhere. The <code>Error message</code> line above it comes from the
        backend, and that is the part people search for:
      </p>
      <DataTable
        caption="How each backend holds the lock and what its error says"
        head={["Backend", "Where the lock lives", "What the error mentions"]}
        rows={[
          [
            "S3, use_lockfile = true",
            <>
              a <code>&lt;key&gt;.tflock</code> object next to the state
            </>,
            "the failed conditional write of the .tflock object (S3 answers 412 Precondition Failed)",
          ],
          [
            "S3 with dynamodb_table",
            <>
              an item in the table whose <code>LockID</code> is <code>bucket/key</code>
            </>,
            "ConditionalCheckFailedException: The conditional request failed",
          ],
          ["azurerm", "a lease on the state blob", "state blob is already locked"],
          [
            "gcs",
            <>
              a <code>&lt;prefix&gt;/&lt;workspace&gt;.tflock</code> object
            </>,
            'writing "gs://bucket/prefix/default.tflock" failed',
          ],
          ["local", "an OS lock on terraform.tfstate", "resource temporarily unavailable (the wording on macOS; other systems may differ)"],
        ]}
      />
      <p>
        On S3, native locking with <code>use_lockfile</code> arrived in{" "}
        <A href="https://github.com/hashicorp/terraform/blob/v1.10/CHANGELOG.md">Terraform 1.10</A> and became
        generally available in{" "}
        <A href="https://github.com/hashicorp/terraform/blob/v1.11/CHANGELOG.md">1.11</A>, which also deprecated the
        DynamoDB arguments. If you set both, Terraform takes both locks, so you can see either error. How to set up
        the bucket and the lock file is in{" "}
        <A href="/blog/terraform-remote-state-s3-locking">Terraform remote state on S3 with locking</A>.
      </p>

      <H2 id="is-it-running">Step 1: is something still running?</H2>
      <p>Before touching the lock, rule out a live run:</p>
      <ul>
        <li>
          <strong>Who</strong> is a colleague&apos;s laptop: ask them. Their apply may be waiting at the{" "}
          <code>yes</code> prompt, which holds the lock the whole time.
        </li>
        <li>
          <strong>Who</strong> is a CI runner: open your pipeline&apos;s run history and look for a run on this
          state that started around the <strong>Created</strong> time. If it is still running, it owns the lock.
        </li>
        <li>
          <strong>Created</strong> is a few seconds ago: you probably collided with a run that just started. Waiting
          is the answer.
        </li>
        <li>
          <strong>Created</strong> is hours or days ago and no run matches: the holder almost certainly died. Go to
          step 3.
        </li>
      </ul>

      <H2 id="lock-timeout">Step 2: wait for it with -lock-timeout</H2>
      <p>
        By default Terraform does not wait for a lock: <code>-lock-timeout</code> defaults to zero, so it fails at
        once. The <A href="https://developer.hashicorp.com/terraform/cli/commands/plan">-lock-timeout option</A>{" "}
        makes it retry for a while before giving up:
      </p>
      <CodeBlock lang="bash" code={timeout} />
      <p>
        This is the right setting for automation. A pipeline that starts while someone else&apos;s apply is finishing
        then waits its turn instead of failing. Pick a timeout longer than your usual apply.
      </p>

      <H2 id="force-unlock">Step 3: force-unlock a dead lock</H2>
      <p>
        Once you are sure nothing holds the lock, release it with{" "}
        <A href="https://developer.hashicorp.com/terraform/cli/commands/force-unlock">
          <code>terraform force-unlock LOCK_ID</code>
        </A>
        . It removes the lock for the current configuration and workspace and does not modify your infrastructure.
        Run it from the same directory, backend configuration and workspace as the run that failed, or it will look
        at a different state:
      </p>
      <CodeBlock lang="bash" code={forceUnlock} />
      <ul>
        <li>
          It asks for confirmation. <code>-force</code> skips the prompt, which is only worth it in a script that has
          already checked the holder is dead.
        </li>
        <li>
          The ID must match. On S3 with a <code>.tflock</code> file and on azurerm, Terraform reads the current lock
          and refuses to unlock if its ID is different, which protects you from removing a newer lock by mistake.
        </li>
        <li>
          Local state cannot be unlocked by another process. If you hit the lock on local state, another Terraform
          process in that directory is still running; find it and let it finish or stop it.
        </li>
      </ul>
      <Callout title="Unlocking a live run">
        <p>
          HashiCorp&apos;s own wording is &quot;be very careful with this command&quot;. If the holder is still
          running, you now have two writers on one state: each writes back its own version, and the changes in the
          one that writes first are lost from the state even though they happened in your cloud account.
        </p>
      </Callout>
      <p>
        If the dead run was an apply, run <code>terraform plan</code> before anything else. Terraform warns that data
        loss may occur when an apply is interrupted, so the state may not record everything the run created. A plan
        that wants to create something you can see in the console means you need to import it, not create it again.
        A versioned state bucket also lets you look at the state as it was before the run.
      </p>

      <H2 id="manual">Last resort: remove the lock by hand</H2>
      <p>
        If <code>force-unlock</code> itself fails, for example because the backend configuration has changed, you
        can delete the lock where it lives. Read it first, and check the ID inside matches the one in the error.
      </p>
      <p>
        With S3 native locking, the lock is a JSON object at the state key plus <code>.tflock</code>, holding the same
        lock info:
      </p>
      <CodeBlock lang="bash" code={s3Manual} />
      <p>
        On a versioned bucket this delete only adds a delete marker, and{" "}
        <A href="https://docs.aws.amazon.com/AmazonS3/latest/userguide/conditional-writes.html">
          S3 conditional writes
        </A>{" "}
        succeed when the current version is a delete marker, so the next run can take the lock.
      </p>
      <p>
        With DynamoDB locking, the{" "}
        <A href="https://developer.hashicorp.com/terraform/language/backend/s3">table&apos;s partition key</A> is{" "}
        <code>LockID</code>, and the lock item&apos;s value is the bucket and key joined with a slash. For a workspace
        other than default, the key includes the workspace prefix and name.
      </p>
      <CodeBlock lang="bash" code={ddbManual} />
      <p>
        The same table also holds an item whose <code>LockID</code> ends in <code>-md5</code>. That is the state
        checksum, not the lock. Leave it alone: delete only the item whose <code>LockID</code> is exactly{" "}
        <code>bucket/key</code>.
      </p>

      <H2 id="lock-false">Why not -lock=false?</H2>
      <p>
        The error message itself mentions <code>-lock=false</code>, and it works for most commands. Terraform&apos;s
        documentation describes it as dangerous if others might run commands against the same workspace. On{" "}
        <code>apply</code> it removes the only thing stopping two runs from writing the state at the same time, which
        is the exact situation the lock was protecting you from. If a lock is in the way, find out who holds it.
      </p>

      <H2 id="releasing">&quot;Error releasing the state lock&quot;</H2>
      <p>
        The opposite error appears at the end of a run, when Terraform finished but could not remove its lock, for example
        because the network or its credentials went away. Terraform&apos;s message says the lock may or may not have been
        released. Try the next command; if it reports a lock held by your own finished run, that lock is stale and{" "}
        <code>force-unlock</code> with its ID is the fix.
      </p>

      <H2 id="prevent">Stop it happening in CI</H2>
      <p>
        In CI, lock errors come from two pipeline runs on the same state at once, or from a run killed
        halfway. In GitHub Actions, a{" "}
        <A href="https://docs.github.com/en/actions/how-tos/write-workflows/choose-when-workflows-run/control-workflow-concurrency">
          concurrency group
        </A>{" "}
        allows at most one running job in the group at a time:
      </p>
      <CodeBlock lang="yaml" title=".github/workflows/terraform-apply.yml" code={workflow} />
      <ul>
        <li>
          <strong>One group per state.</strong> Name it after the state file, so applies to different stacks still
          run in parallel.
        </li>
        <li>
          <strong>
            <code>cancel-in-progress: false</code>
          </strong>{" "}
          for applies. With <code>true</code>, a new push cancels the apply that is running.{" "}
          <A href="https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-cancellation">
            Cancelling
          </A>{" "}
          sends Terraform an interrupt, then a terminate signal after 7.5 seconds, then kills it 2.5 seconds later. A
          longer apply cannot finish cleanly in that time, so you get a stale lock and possibly a state that is
          missing changes. With <code>false</code>, the new run waits; a newer push replaces the waiting run, not the
          running one.
        </li>
        <li>
          <strong>Do not cancel a running apply by hand</strong>, for the same reason. Let it finish and fix forward.
        </li>
        <li>
          <strong>A generous <code>timeout-minutes</code>.</strong> A job timeout ends the run the same way a cancel
          does, so set it well above your longest normal apply, and use it to catch a hung job rather than to cut off
          a slow one.
        </li>
        <li>
          <strong>
            <code>-lock-timeout</code>
          </strong>{" "}
          on every command, so a run that starts while a person is applying by hand waits instead of failing.
        </li>
      </ul>
      <p>
        The <A href="/tools/github-actions-workflow-checker">GitHub Actions workflow checker</A> flags deploy
        workflows that have no concurrency group, and the{" "}
        <A href="/tools/terraform-plan-explainer">Terraform plan explainer</A> summarises what a plan will create,
        change and destroy before you apply it. If the plan after an unlock wants to replace things you did not
        expect, <A href="/blog/terraform-plan-forces-replacement">why a plan forces replacement</A> walks through the
        causes.
      </p>
    </Prose>
  );
}
