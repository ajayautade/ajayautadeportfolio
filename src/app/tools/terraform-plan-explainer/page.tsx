import type { Metadata } from "next";
import Link from "next/link";
import ToolShell from "@/components/tools/ToolShell";
import PlanExplainer from "@/components/tools/PlanExplainer";
import { site } from "@/lib/site";
import type { Faq } from "@/lib/faq";

const title = "Terraform Plan Explainer: What Gets Replaced";
const description =
  "Free Terraform plan explainer: paste terraform plan output, as text or JSON, to see what is created, changed, replaced or destroyed, risky changes first.";
const path = "/tools/terraform-plan-explainer";

const faqs: Faq[] = [
  {
    q: "How do I get a Terraform plan as JSON?",
    a: "Run terraform plan -out=tfplan, then terraform show -json tfplan. The JSON has every attribute, and the plain text that terraform plan prints works here as well.",
  },
  {
    q: "What does -/+ mean in a Terraform plan?",
    a: "The resource is replaced: destroyed first, then created again. +/- is a replacement that creates the new one first. ~ is a change in place, + creates and - destroys.",
  },
  {
    q: "Is it safe to paste a plan here?",
    a: "The plan is read in your browser and is not sent or stored. Be careful with plan files elsewhere: the JSON form holds sensitive values in plain text, even those the terminal shows as (sensitive value).",
  },
];

export const metadata: Metadata = {
  title,
  description,
  alternates: { canonical: path },
  openGraph: { title: `${title} | ${site.name}`, description, url: path },
};

export default function TerraformPlanExplainerPage() {
  return (
    <ToolShell
      slug="terraform-plan-explainer"
      lead="Paste a Terraform plan, straight from the terminal or a CI log, to see what it creates, changes, replaces and destroys, which attributes change, and the risky changes at the top."
      description={description}
      faqs={faqs}
      notesHeading="Reading a plan, briefly"
      notes={[
        {
          title: "Text or JSON",
          body: (
            <>
              The text <code>terraform plan</code> prints is enough, also with a CI log&rsquo;s times in front. The JSON
              says a little more: it names items inside lists and numbers repeated blocks. For that, save the plan with <code>terraform plan -out plan.out</code>, then print it with{" "}
              <code>terraform show -json plan.out</code>. Running <code>terraform show -json</code> without a plan file
              prints the current state instead, which says nothing about what will change.
            </>
          ),
        },
        {
          title: "Why replacements matter",
          body: (
            <>
              Some attributes cannot be changed in place, so Terraform destroys the object and builds a new one. For a
              web server that is a short blip. For a database, bucket or disk it can mean the data is gone. The
              plan&rsquo;s <code>replace_paths</code> names the attribute that forced it, which is often a small edit
              you can undo.
            </>
          ),
        },
        {
          title: "create_before_destroy",
          body: (
            <>
              By default Terraform destroys the old object first, then creates the new one. With{" "}
              <code>lifecycle {"{ create_before_destroy = true }"}</code> it builds the new one first and removes the
              old one after, which avoids a gap but needs names that do not clash. For data you cannot lose, add{" "}
              <code>prevent_destroy = true</code> as well.
            </>
          ),
        },
        {
          title: "Which attributes change",
          body: (
            <>
              For updates and replacements, the tool compares <code>before</code>, <code>after</code> and{" "}
              <code>after_unknown</code> in your browser and lists the paths that differ, such as{" "}
              <code>tags.Name</code> or <code>ingress[0].cidr_blocks</code>. Paths in <code>replace_paths</code> are
              marked as forcing the replacement, values Terraform only learns during apply are marked known after
              apply, and anything in <code>before_sensitive</code> or <code>after_sensitive</code> is marked sensitive
              without looking inside it. Copy as Markdown gives the same summary for a pull request comment.
            </>
          ),
        },
        {
          title: "What this tool does not do",
          body: (
            <>
              It shows addresses, types, actions and attribute names, including imports and the drift Terraform
              recorded in the plan. It never shows attribute values, so it tells you which attribute changes but not
              what it changes to, and it does not check cost or policy. The list of stateful types is a common
              subset, not every provider. Read the text plan before you apply.
            </>
          ),
        },
        {
          title: "Want a second pair of eyes?",
          body: (
            <>
              See the <Link href="/services/infrastructure-as-code">Infrastructure as Code service</Link>, or the
              article on building an{" "}
              <Link href="/blog/aws-3-tier-architecture-terraform">AWS three-tier architecture with Terraform</Link>.
            </>
          ),
        },
      ]}
    >
      <PlanExplainer />
    </ToolShell>
  );
}
