// Plan output below was produced with Terraform v1.15.5 and the built-in terraform_data resource on 2026-12-09.
// Lifecycle behaviour checked against developer.hashicorp.com; ForceNew arguments against the AWS provider source.
import type { PostMeta } from "@/lib/posts";
import CodeBlock from "@/components/site/CodeBlock";
import { A, Callout, DataTable, H2, Prose, type Heading } from "@/components/blog/Prose";

export const meta: PostMeta = {
  slug: "terraform-plan-forces-replacement",
  title: "Terraform “must be replaced”: why a plan forces replacement and how to stop it",
  seoTitle: "Terraform “must be replaced”: why, and how to stop it",
  description:
    "What \"forces replacement\" and \"must be replaced\" mean in a Terraform plan, the five usual causes, and how to stop replacements or make them safe.",
  date: "2026-12-08",
  tags: ["Terraform", "AWS", "CI/CD"],
  readingMinutes: 9,
  service: "infrastructure-as-code",
  cta: "Afraid to run terraform apply because of what it might replace? I can review your plans and restructure the code so changes stay in place.",
  summary:
    "A plan replaces a resource when an argument the provider cannot change in place has changed, when a count index shifts, when a resource was renamed without a moved block, or when it is tainted, requested or triggered. Find the attribute marked # forces replacement, then revert it, add a moved block, switch count to for_each, or make the replacement safe with create_before_destroy.",
  faqs: [
    {
      q: "What does \"forces replacement\" mean in a Terraform plan?",
      a: "The attribute marked # forces replacement cannot be changed on the existing object, so Terraform will destroy it and create a new one, shown as -/+ destroy and then create replacement. Anything stored on the old object, such as data or its IP address, goes with it.",
    },
    {
      q: "Why does removing one item from a count list replace other resources?",
      a: "With count, resources are addressed by position. Removing the first item shifts every later item down one index, so each of those indexes now has different arguments and gets replaced. Use for_each with stable keys, and moved blocks to migrate the existing state.",
    },
    {
      q: "How do I stop Terraform from replacing a resource?",
      a: "Find the attribute marked # forces replacement and set it back, or tell Terraform about a rename with a moved block. If something outside Terraform changes the attribute, ignore_changes stops Terraform reacting to it, and prevent_destroy makes any plan that would destroy the resource fail.",
    },
    {
      q: "What is the difference between -/+ and +/- in terraform plan?",
      a: "-/+ destroys the old object first and then creates the replacement, which means a gap while neither exists. +/- creates the replacement first and destroys the old one afterwards; you get it by setting create_before_destroy in the resource's lifecycle block.",
    },
    {
      q: "Is terraform taint deprecated?",
      a: "Yes. Since Terraform v0.15.2 the recommended way is terraform apply -replace=ADDRESS, which shows the replacement in the plan before anything happens instead of changing the state first.",
    },
  ],
};

export const headings: Heading[] = [
  { id: "reading-the-plan", title: "Reading the plan" },
  { id: "plan-json", title: "Finding replacements in the JSON plan" },
  { id: "immutable-arguments", title: "Cause 1: an argument that cannot change in place" },
  { id: "count-shift", title: "Cause 2: count indexes that shift" },
  { id: "renames", title: "Cause 3: renamed or moved resources" },
  { id: "unknown-values", title: "Cause 4: values only known after apply" },
  { id: "on-purpose", title: "Cause 5: tainted, requested or triggered" },
  { id: "making-it-safe", title: "Stopping it, or making it safe" },
  { id: "ci-gate", title: "Catch it in CI" },
];

const planOutput = `
Terraform will perform the following actions:

  # aws_security_group.web must be replaced
-/+ resource "aws_security_group" "web" {
      ~ description = "Web servers" -> "Web servers (HTTPS only)" # forces replacement
      ~ id          = "sg-0a1b2c3d4e5f67890" -> (known after apply)
        name        = "web"
        # (6 unchanged attributes hidden)
    }

Plan: 1 to add, 0 to change, 1 to destroy.
`;

const showJson = `
terraform plan -out=plan.bin
terraform show -json plan.bin | jq -c '.resource_changes[]
  | select(.change.actions | index("delete"))
  | {address, actions: .change.actions, reason: .action_reason, paths: .change.replace_paths}'
`;

const jsonOutput = `
{"address":"aws_security_group.web","actions":["delete","create"],"reason":"replace_because_cannot_update","paths":[["description"]]}
{"address":"aws_instance.cache","actions":["delete","create"],"reason":"replace_by_triggers","paths":null}
`;

const countBefore = `
locals { services = ["api", "web", "worker"] }

resource "aws_ecr_repository" "svc" {
  count = length(local.services)
  name  = local.services[count.index]
}
`;

const countPlan = `
  # aws_ecr_repository.svc[0] must be replaced
      ~ name = "api" -> "web" # forces replacement
  # aws_ecr_repository.svc[1] must be replaced
      ~ name = "web" -> "worker" # forces replacement
  # aws_ecr_repository.svc[2] will be destroyed
  # (because index [2] is out of range for count)

Plan: 2 to add, 0 to change, 3 to destroy.
`;

const forEach = `
locals { services = ["web", "worker"] }

resource "aws_ecr_repository" "svc" {
  for_each = toset(local.services)
  name     = each.key
}

# Tell Terraform which old index became which key, so nothing is recreated
moved {
  from = aws_ecr_repository.svc[1]
  to   = aws_ecr_repository.svc["web"]
}

moved {
  from = aws_ecr_repository.svc[2]
  to   = aws_ecr_repository.svc["worker"]
}
`;

const forEachPlan = `
  # aws_ecr_repository.svc[0] will be destroyed
  # (because resource does not use count)
  # aws_ecr_repository.svc[1] has moved to aws_ecr_repository.svc["web"]
  # aws_ecr_repository.svc[2] has moved to aws_ecr_repository.svc["worker"]

Plan: 0 to add, 0 to change, 1 to destroy.
`;

const movedModule = `
moved {
  from = aws_s3_bucket.assets
  to   = module.storage.aws_s3_bucket.assets
}
`;

const lifecycle = `
resource "aws_security_group" "web" {
  name_prefix = "web-"          # a fresh name each time, so the new group can exist alongside the old one
  description = "Web servers"
  vpc_id      = var.vpc_id

  lifecycle {
    create_before_destroy = true
  }
}

resource "aws_db_instance" "main" {
  # ...
  lifecycle {
    prevent_destroy = true
  }
}
`;

const preventError = `
Error: Instance cannot be destroyed

  on main.tf line 1:
   1: resource "aws_db_instance" "main" {

Resource aws_db_instance.main has lifecycle.prevent_destroy set, but the plan
calls for this resource to be destroyed. To avoid this error and continue
with the plan, either disable lifecycle.prevent_destroy or reduce the scope
of the plan using the -target option.
`;

const ciGate = `
terraform plan -input=false -out=plan.bin
REPLACED=$(terraform show -json plan.bin | jq -r '.resource_changes[]
  | select(.change.actions | index("delete")) | .address')

if [ -n "$REPLACED" ]; then
  echo "This plan destroys or replaces:"
  echo "$REPLACED"
  exit 1   # or post it to the pull request and require an approval
fi
`;

export default function Article() {
  return (
    <Prose>
      <p>
        You change one line, run <code>terraform plan</code>, and the output says a security group, a load
        balancer or a database <em>must be replaced</em>. Sometimes that is harmless. Sometimes it means a new IP
        address, a gap in service, or an empty database. This guide explains how to read a replacement in a plan,
        the five things that usually cause one, and how to stop it or make it safe.
      </p>

      <H2 id="reading-the-plan">Reading the plan</H2>
      <p>A replacement looks like this:</p>
      <CodeBlock lang="text" title="terraform plan" code={planOutput} />
      <p>
        Three markers matter. The header says <em>must be replaced</em>, the symbol in front of the resource is{" "}
        <code>-/+</code>, and the attribute responsible ends in <code># forces replacement</code>. That attribute is
        the one to look at. Everything else marked <code>~</code> inside the block is a consequence: the new object
        gets a new ID, a new ARN and so on.
      </p>
      <p>The header tells you why Terraform wants to replace it:</p>
      <DataTable
        caption="Replacement messages in terraform plan"
        head={["Header", "Why"]}
        rows={[
          ["must be replaced", "An argument changed that the provider cannot update in place"],
          ["is tainted, so must be replaced", "The object was marked tainted, usually after a failed create"],
          ["will be replaced, as requested", "You ran plan or apply with -replace=ADDRESS"],
          ["will be replaced due to changes in replace_triggered_by", "A resource listed in its lifecycle replace_triggered_by changed"],
          ["will be destroyed (because index [2] is out of range for count)", "count shrank; see cause 2"],
        ]}
      />
      <p>
        And the symbol tells you the order. <code>-/+</code> destroys the old object and then creates the new one,
        so for a while neither exists. <code>+/-</code> creates the replacement first and destroys the old one
        after; you get that by setting <code>create_before_destroy</code>.
      </p>

      <H2 id="plan-json">Finding replacements in the JSON plan</H2>
      <p>
        In a long plan, replacements are easy to miss. The JSON form lists them explicitly: a replacement has the
        actions <code>[&quot;delete&quot;, &quot;create&quot;]</code>, or <code>[&quot;create&quot;, &quot;delete&quot;]</code>{" "}
        with create_before_destroy, plus a reason and the attribute paths that caused it:
      </p>
      <CodeBlock lang="bash" code={showJson} />
      <CodeBlock lang="json" code={jsonOutput} />
      <p>
        <code>replace_because_cannot_update</code> with a path is cause 1 below; <code>replace_by_triggers</code>,{" "}
        <code>replace_by_request</code> and <code>replace_because_tainted</code> are cause 5. If you would rather
        not use jq, paste the JSON into the <A href="/tools/terraform-plan-explainer">Terraform plan explainer</A>,
        which lists every replacement and deletion and flags the ones that hold data. It runs in your browser and
        keeps only resource addresses, not values.
      </p>

      <H2 id="immutable-arguments">Cause 1: an argument that cannot change in place</H2>
      <p>
        Some settings can only be chosen when a cloud resource is created. Providers mark those arguments so that
        changing one forces a new resource. A few AWS examples that surprise people:
      </p>
      <ul>
        <li>
          <code>description</code> on <code>aws_security_group</code>. Tidying up a description replaces the group,
          and every rule and attachment with it.
        </li>
        <li>
          <code>name</code>, <code>name_prefix</code> and <code>vpc_id</code> on <code>aws_security_group</code>.
        </li>
        <li>
          <code>bucket</code> on <code>aws_s3_bucket</code>. A bucket cannot be renamed; Terraform would try to
          delete it and create another.
        </li>
      </ul>
      <p>
        The provider&apos;s documentation for each resource says which arguments force a new resource. Your
        options:
      </p>
      <ul>
        <li>
          <strong>Change it back</strong> if the change was cosmetic. A description is rarely worth a new security
          group.
        </li>
        <li>
          <strong>Accept it, safely</strong>, with <code>create_before_destroy</code> (see below) if the resource
          can briefly exist twice.
        </li>
        <li>
          <strong>Migrate deliberately</strong> for data stores: create the new resource alongside, move the data,
          then remove the old one in a later change.
        </li>
      </ul>

      <H2 id="count-shift">Cause 2: count indexes that shift</H2>
      <p>
        With <code>count</code>, Terraform addresses resources by position: <code>svc[0]</code>,{" "}
        <code>svc[1]</code>, <code>svc[2]</code>. Here is a list of three repositories:
      </p>
      <CodeBlock lang="hcl" code={countBefore} />
      <p>Remove <code>&quot;api&quot;</code> from the front of the list and every later item moves down one place:</p>
      <CodeBlock lang="text" title="terraform plan" code={countPlan} />
      <p>
        You asked to delete one repository and the plan replaces two more, with their images. The fix is{" "}
        <code>for_each</code>, which addresses resources by a stable key, plus <code>moved</code> blocks so the
        existing objects keep their state under the new addresses:
      </p>
      <CodeBlock lang="hcl" code={forEach} />
      <CodeBlock lang="text" title="terraform plan" code={forEachPlan} />
      <p>
        Only the repository you meant to remove is destroyed. Use <code>count</code> only for &quot;zero or
        one&quot; resources or truly identical copies, and <code>for_each</code> for anything with an identity.
      </p>

      <H2 id="renames">Cause 3: renamed or moved resources</H2>
      <p>
        Terraform tracks resources by address. Rename <code>aws_s3_bucket.assets</code> to{" "}
        <code>aws_s3_bucket.static</code>, or move it into a module, and the plan shows one destroy and one create,
        because as far as Terraform knows the old address was deleted from the code and a new one was added. A{" "}
        <code>moved</code> block tells it they are the same object:
      </p>
      <CodeBlock lang="hcl" code={movedModule} />
      <p>
        The plan then says <em>has moved to</em> and changes nothing. Keep moved blocks in the code until every
        state that uses the module has been applied, then they can go.
      </p>

      <H2 id="unknown-values">Cause 4: values only known after apply</H2>
      <p>
        If an argument that forces replacement gets its value from something Terraform cannot know until apply,
        the plan shows <code>(known after apply)</code> and has to assume it changed. Common sources:
      </p>
      <ul>
        <li>
          A reference to another resource that is itself being replaced in this plan, so its ID or ARN is not yet
          known. Fix the first replacement and the second usually disappears.
        </li>
        <li>
          Functions that return something new on every run, such as <code>timestamp()</code> or{" "}
          <code>uuid()</code>, used in a name or tag that forces replacement.
        </li>
        <li>
          A data source that cannot be read until apply, often because it depends on a resource being changed.
        </li>
      </ul>
      <p>
        Follow the <code>(known after apply)</code> value back to where it comes from; the replacement starts
        there.
      </p>

      <H2 id="on-purpose">Cause 5: tainted, requested or triggered</H2>
      <p>The last three headers in the table are replacements someone asked for, directly or not:</p>
      <ul>
        <li>
          <strong>Tainted.</strong> A create that failed halfway leaves the object tainted, and the next plan
          replaces it. If the object is actually fine, <code>terraform untaint ADDRESS</code> clears the mark.
        </li>
        <li>
          <strong>Requested.</strong> <code>terraform apply -replace=ADDRESS</code> forces a replacement. Since
          Terraform v0.15.2 this replaces <code>terraform taint</code>, which is deprecated, because the
          replacement appears in the plan before anything changes.
        </li>
        <li>
          <strong>Triggered.</strong> <code>replace_triggered_by</code> in a lifecycle block replaces a resource
          whenever another one changes. Useful, for example, to restart instances when their launch configuration
          changes, but easy to forget when the plan surprises you.
        </li>
      </ul>

      <H2 id="making-it-safe">Stopping it, or making it safe</H2>
      <p>Three lifecycle settings cover most cases:</p>
      <CodeBlock lang="hcl" code={lifecycle} />
      <ul>
        <li>
          <strong>create_before_destroy</strong> turns <code>-/+</code> into <code>+/-</code>, so the new object is
          ready before the old one goes. It only works if both can exist at once; fixed names often clash, which is
          why the example uses <code>name_prefix</code>.
        </li>
        <li>
          <strong>prevent_destroy</strong> makes any plan that would destroy the resource fail:
          <CodeBlock lang="text" code={preventError} />
          It is a guard against accidents, not a lock: deleting the resource block from the code still destroys it.
        </li>
        <li>
          <strong>ignore_changes</strong> tells Terraform to stop reacting to an attribute after creation. Use it
          when something outside Terraform legitimately changes that attribute, such as an autoscaler setting a
          desired count. Using it to hide a replacement you do not understand just moves the surprise to later.
        </li>
      </ul>
      <Callout title="Before you apply a replacement of anything with data">
        <p>
          Take a snapshot or backup first, and check what else points at the old object: DNS records, security
          group rules in other stacks, IAM policies with its ARN, hard-coded IDs in application config. Terraform
          only updates the references it manages.
        </p>
      </Callout>

      <H2 id="ci-gate">Catch it in CI</H2>
      <p>
        Most painful replacements are approved by someone who skimmed a long plan. A pipeline step can stop that by
        listing every destroy or replacement and failing, or asking for an explicit approval, when there is one:
      </p>
      <CodeBlock lang="bash" title="plan gate" code={ciGate} />
      <p>
        Pair it with remote state and <A href="/blog/terraform-error-acquiring-state-lock">locking</A>, covered in{" "}
        <A href="/blog/terraform-remote-state-s3-locking">Terraform remote state on S3 with locking</A>, so two
        runs never plan against different states.
      </p>
    </Prose>
  );
}
