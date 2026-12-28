// Checked on 25 December 2026 against the Terraform 1.17 changelog, the plan command docs, issue #35290, pull request
// #38953 and the v1.17.3 source (destroy behaviour, flag conflicts and debug lines come from the source). Terraform 1.17
// itself was not run for this article, so it gives no timings.
import type { PostMeta } from "@/lib/posts";
import CodeBlock from "@/components/site/CodeBlock";
import { A, DataTable, H2, Prose, type Heading } from "@/components/blog/Prose";

export const meta: PostMeta = {
  slug: "terraform-minimal-refresh",
  title: "Terraform 1.17 can skip most of the refresh. Know what it stops looking at",
  seoTitle: "Terraform -minimal-refresh: what it does and misses",
  description:
    "What Terraform 1.17's -minimal-refresh flag checks, what drift it can't see, how it differs from -refresh=false, and where to use it in CI.",
  date: "2026-12-25",
  tags: ["Terraform", "CI/CD"],
  readingMinutes: 5,
  service: "infrastructure-as-code",
  cta: "Plans so slow that people stop reading them? I can look at how your state is split, speed up the pull request plans and keep a proper drift check running.",
  summary:
    "With -minimal-refresh, Terraform 1.17 plans each resource against the saved state first and only asks the cloud about resources that look like they will change. Everything else is assumed to be as the state says. That suits pull request plans on large states. It can't replace a drift check, so keep a full plan running on a schedule.",
};

export const headings: Heading[] = [
  { id: "how-it-decides", title: "How it decides" },
  { id: "what-it-misses", title: "Three changes, two kinds of plan" },
  { id: "refresh-false", title: "Why not just -refresh=false?" },
  { id: "destroy", title: "Be careful with destroy" },
  { id: "where-to-use-it", title: "Where I'd use it" },
];

const run = `
terraform plan -minimal-refresh
`;

const debug = `
TF_LOG=debug terraform plan -minimal-refresh 2>&1 | grep "Minimal refresh"
`;

const lines = `
Minimal refresh: skipping refresh as the initial plan is a no-op for aws_s3_bucket.logs
Minimal refresh: refreshing resource as the initial plan produced a Update change for aws_instance.web
`;

const old = `
terraform plan $(terraform plan -refresh=false -json | jq -r '.change.resource.addr|select(.!=null)|"-target="+.')
`;

const ci = `
# on every pull request
terraform plan -minimal-refresh -lock=false -out=pr.tfplan

# on a schedule, against main: exit code 2 means something differs
terraform plan -detailed-exitcode -lock=false

# before applying to production
terraform plan -out=release.tfplan
terraform apply release.tfplan
`;

export default function Article() {
  return (
    <Prose>
      <p>
        You change one tag, open a pull request, and Terraform spends several minutes asking AWS about nine hundred resources you
        didn&rsquo;t touch. In June 2024 someone{" "}
        <A href="https://github.com/hashicorp/terraform/issues/35290">asked for a lighter plan</A>, and the issue collected 184
        thumbs-up before it was closed in August 2026. The result shipped in October with Terraform 1.17:
      </p>
      <CodeBlock lang="bash" code={run} />
      <p>
        I like it. I also think a lot of teams will put it in every pipeline on day one and find out months later what it
        wasn&rsquo;t telling them.
      </p>

      <H2 id="how-it-decides">How it decides</H2>
      <p>
        A normal plan reads every resource from the provider, updates its picture, then compares that with your code. The minimal
        one turns the order round. It compares your code with <A href="/blog/terraform-remote-state-s3-locking">the saved state</A> first. If a resource comes out unchanged, Terraform
        believes the state and moves on. If it comes out changed, Terraform reads that one resource for real and plans it again.
      </p>
      <p>
        Each instance is judged by itself. Refreshing a security group doesn&rsquo;t cause the instances that use it to be
        refreshed. You can watch the decisions in the debug log:
      </p>
      <CodeBlock lang="bash" code={debug} />
      <CodeBlock lang="text" title="What the lines look like, from the 1.17.3 source" code={lines} />
      <p>
        There are no timings in this article, because any number I gave would be about my state and not yours. The saving depends on
        how many resources you have, how slow their APIs are and how many your change touches. A plan that&rsquo;s slow for other
        reasons, like downloading providers on every run or data sources that take ages, will stay slow.
      </p>

      <H2 id="what-it-misses">Three changes, two kinds of plan</H2>
      <p>
        Say somebody has been in the console. They opened port 22 on a security group and made a database bigger. Meanwhile your
        branch changes a tag on that same database.
      </p>
      <DataTable
        caption="What a full plan and a minimal plan show in this example"
        head={["What happened", "Full plan", "-minimal-refresh"]}
        rows={[
          ["Your new tag on the database", "Shown", "Shown"],
          ["Database resized by hand", "Shown", "Shown, because the tag made it worth a look"],
          ["Port 22 opened by hand", "Shown", "Not shown"],
        ]}
      />
      <p>
        The last row is the price. Your code for the security group matches the state, so as far as this plan is concerned nothing
        happened. &ldquo;No changes&rdquo; from a minimal plan means your code agrees with what Terraform last wrote down. It says
        nothing about AWS.
      </p>

      <H2 id="refresh-false">Why not just -refresh=false?</H2>
      <p>
        Because that one is blind in the place where it hurts. With <code>-refresh=false</code>, even the resources you&rsquo;re about to
        modify are planned from old data. In the example you&rsquo;d approve a small tag change on the database without being told
        that somebody has resized it. The new flag reads exactly those resources before you decide.
      </p>
      <p>People had been getting the same effect with this, from the same GitHub issue:</p>
      <CodeBlock lang="bash" code={old} />
      <p>
        It plans once without a refresh, collects every address that would change and passes them back as targets. If that line or a
        cousin of it lives in one of your scripts, you can now delete it. The flag can&rsquo;t be combined with{" "}
        <code>-refresh=false</code> or <code>-refresh-only</code>; Terraform stops with an error if you try.
      </p>

      <H2 id="destroy">Be careful with destroy</H2>
      <p>
        This part isn&rsquo;t in the docs page, but it is in a comment in the source. For a destroy, the initial plan is always
        &ldquo;delete&rdquo;, so there is nothing to decide, and Terraform skips the refresh completely. The plan you read before
        saying yes is then built from the state alone.
      </p>
      <p>
        For a throwaway test environment, fine. For anything with data in it I&rsquo;d leave the flag off and wait the extra minutes.
      </p>
      <p>
        The docs also say not to use it while moving to a new provider version. A new provider can read the same resource
        differently, and you want to see that before the apply. Terraform does refresh a resource by itself when its schema version
        has changed, but not every difference comes with a new schema version.
      </p>

      <H2 id="where-to-use-it">Where I&rsquo;d use it</H2>
      <CodeBlock lang="bash" code={ci} />
      <p>
        Pull requests get the quick one. A reviewer wants to know what this change does, and they&rsquo;ll read a plan that arrives
        while they still have the tab open. The nightly or weekly job is the one that catches port 22, and it can take as long as it
        likes. Don&rsquo;t skip setting that up. Until now your slow pull request plans were doing that work by accident, and nobody
        will notice when they stop.
      </p>
      <p>
        Production applies get a full plan. If yours takes so long that this hurts, the state is too big, and a flag only hides that
        for a while. Splitting it is more work and fixes more. When a plan is hard to read rather than slow, paste it into the{" "}
        <A href="/tools/terraform-plan-explainer">plan explainer</A>, and if it wants to replace something you only meant to edit,{" "}
        <A href="/blog/terraform-plan-forces-replacement">start here</A>.
      </p>
      <p>
        One oddity to expect: if some other job refreshes the state after a console change, a minimal plan can show that drift after
        all, since the state now knows about it. So two minimal plans of the same branch can differ from one day to the next.
      </p>
    </Prose>
  );
}
