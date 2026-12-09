import type { Metadata } from "next";
import Link from "next/link";
import ToolShell from "@/components/tools/ToolShell";
import PlanExplainer from "@/components/tools/PlanExplainer";
import { site } from "@/lib/site";

const title = "Terraform Plan Explainer: What Will Be Replaced or Destroyed";
const description =
  "Free Terraform plan explainer: paste the JSON from terraform show -json to see what will be created, changed, replaced or destroyed, with replacements of databases, buckets and volumes flagged first.";
const path = "/tools/terraform-plan-explainer";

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
      lead="Paste a Terraform plan as JSON to see what it creates, changes, replaces and destroys, with the risky changes at the top."
      description={description}
      notesHeading="Reading a plan, briefly"
      notes={[
        {
          title: "Getting the JSON",
          body: (
            <>
              Save the plan with <code>terraform plan -out plan.out</code>, then print it with{" "}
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
          title: "What this tool does not do",
          body: (
            <>
              It reads addresses, types and actions only, including imports and the drift Terraform recorded in the
              plan. It never shows attribute values, so it will not tell you which value changed, and it does not
              check cost or policy. The list of stateful types is a common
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
