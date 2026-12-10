import type { Metadata } from "next";
import Link from "next/link";
import ToolShell from "@/components/tools/ToolShell";
import WorkflowChecker from "@/components/tools/WorkflowChecker";
import { site } from "@/lib/site";

const title = "GitHub Actions Workflow Checker: Security and Reliability";
const description =
  "Free GitHub Actions workflow checker: paste a workflow file to find unpinned actions, missing permissions, script injection from event data, long-lived cloud keys, jobs with no timeout, outdated action versions and deprecated workflow commands, with the fix for each.";
const path = "/tools/github-actions-workflow-checker";

export const metadata: Metadata = {
  title,
  description,
  alternates: { canonical: path },
  openGraph: { title: `${title} | ${site.name}`, description, url: path },
};

export default function WorkflowCheckerPage() {
  return (
    <ToolShell
      slug="github-actions-workflow-checker"
      lead="Paste a GitHub Actions workflow to find what could leak your secrets, run code you did not review or hang for six hours."
      description={description}
      notesHeading="What the checks look for"
      notes={[
        {
          title: "Pin actions to a commit",
          body: (
            <>
              A tag such as <code>@v3</code> or a branch such as <code>@main</code> can be moved to new code. A full
              commit SHA cannot. Keep the version in a comment, <code>@&lt;sha&gt; # v7.0.1</code>, and let Dependabot
              update it.
            </>
          ),
        },
        {
          title: "Keep event text out of scripts",
          body: (
            <>
              <code>{"${{ github.event.issue.title }}"}</code> is pasted into a <code>run:</code> script before the shell
              reads it, so a crafted title runs as a command. Set it as an <code>env:</code> value and use{" "}
              <code>&quot;$TITLE&quot;</code> instead.
            </>
          ),
        },
        {
          title: "Give the token only what it needs",
          body: (
            <>
              Start with <code>permissions: contents: read</code> at the top of the file and add scopes per job. With no
              block, the <code>GITHUB_TOKEN</code> gets the repository default, which is read and write on many older
              repositories.
            </>
          ),
        },
        {
          title: "Swap access keys for OIDC",
          body: (
            <>
              With <code>id-token: write</code> and <code>role-to-assume</code>, each run gets short-lived AWS
              credentials and there is no key to rotate or leak. The{" "}
              <Link href="/tools/github-oidc-trust-policy">OIDC trust policy generator</Link> writes the IAM side, and{" "}
              <Link href="/blog/github-actions-aws-oidc-terraform">my OIDC article</Link> sets it up with Terraform.
            </>
          ),
        },
        {
          title: "Outdated actions and commands",
          body: (
            <>
              For common actions such as <code>actions/checkout</code>, <code>actions/cache</code>, the artifact actions,{" "}
              <code>aws-actions/configure-aws-credentials</code>, the Docker actions and CodeQL, a version that no longer
              works (artifact v1 to v3, cache v1 and v2) is high, one built for Node 12, 16 or 20 is medium, and an older
              major is low. Versions were last checked on 9 December 2026; SHA pins are skipped.{" "}
              <code>::set-output</code> and <code>::save-state</code> still work but are deprecated;{" "}
              <code>::set-env</code> and <code>::add-path</code> fail. Write to <code>$GITHUB_OUTPUT</code>,{" "}
              <code>$GITHUB_STATE</code>, <code>$GITHUB_ENV</code> or <code>$GITHUB_PATH</code> instead.
            </>
          ),
        },
        {
          title: "What this tool does not cover",
          body: (
            <>
              It reads the file line by line. It does not fully parse YAML, evaluate expressions, or open reusable
              workflows and composite actions, so problems inside those are not shown. Pair it with zizmor or
              actionlint in CI.
            </>
          ),
        },
      ]}
    >
      <WorkflowChecker />
    </ToolShell>
  );
}
