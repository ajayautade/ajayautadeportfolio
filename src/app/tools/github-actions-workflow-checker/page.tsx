import type { Metadata } from "next";
import Link from "next/link";
import ToolShell from "@/components/tools/ToolShell";
import WorkflowChecker from "@/components/tools/WorkflowChecker";
import { site } from "@/lib/site";
import type { Faq } from "@/lib/faq";

const title = "GitHub Actions Workflow Checker and Fixer";
const description =
  "Paste a GitHub Actions workflow to find what breaks it and what leaks secrets: missing outputs, wrong conditions, unpinned actions. Get a corrected file.";
const path = "/tools/github-actions-workflow-checker";

const faqs: Faq[] = [
  {
    q: "How do I check a workflow without pushing it?",
    a: "Paste it here for jobs and outputs that do not exist, conditions that are always true, retired runners, security problems and old actions. For a full check of every expression, run actionlint on your machine. To run the jobs themselves without a push, act starts them in Docker, with some differences from GitHub's runners.",
  },
  {
    q: "What permissions should GITHUB_TOKEN have?",
    a: "As few as the job needs. Set permissions: contents: read at the top of the workflow, then add a write permission only to the job that needs it, such as packages: write to push an image or id-token: write for OIDC.",
  },
  {
    q: "Should I pin GitHub's own actions to a commit as well?",
    a: "It is the same risk in smaller size: a tag can be moved to other code, a commit cannot. Pinning everything also keeps one rule for the whole repository. Let Dependabot update the commits, so pinning does not leave you on old versions.",
  },
];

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
      lead="Paste a GitHub Actions workflow to find what stops it from running, what could leak your secrets and what may hang for six hours, and get a corrected file back."
      privacy="Your workflow is checked in your browser and never sent anywhere. Only if you press “Pin actions” does your browser ask GitHub for the commits, with the names and tags of the actions."
      description={description}
      faqs={faqs}
      notesHeading="What the checks look for"
      notes={[
        {
          title: "What the corrected file changes",
          body: (
            <>
              Event text moves out of scripts into <code>env</code>, and old commands write to{" "}
              <code>$GITHUB_OUTPUT</code> and its siblings. Those are already ticked. A read-only token, a timeout, one
              deploy at a time and newer action versions wait for your tick, because they can change what a run does. If the
              file shows a job that pushes, publishes or comments, the read-only token isn&apos;t offered. Scripts for
              PowerShell or Python are left as they are.
            </>
          ),
        },
        {
          title: "Mistakes GitHub reports late, or never",
          body: (
            <>
              A job that <code>needs</code> one that does not exist stops the whole file. Others fail quietly:{" "}
              <code>if: {"${{ github.ref }}"} == &apos;main&apos;</code> is always true, because text outside the braces
              makes it a plain string, and <code>github.ref == &apos;main&apos;</code> is never true, because the value is{" "}
              <code>refs/heads/main</code>. An output that no step sets is empty, and <code>node-version: 3.10</code> without
              quotes means 3.1. A job on a runner image that GitHub has retired waits and then fails.
            </>
          ),
        },
        {
          title: "How pinning works",
          body: (
            <>
              Press the button and your browser asks GitHub which commit each tag points at now, then writes{" "}
              <code>@&lt;commit&gt; # v7</code>. That fixes the version you run; it says nothing about whether the code is
              good. GitHub answers 60 of these an hour from one network without a sign-in.{" "}
              <Link href="/blog/github-actions-pin-commit-sha">My article on pinning</Link> explains how to keep the commits up
              to date.
            </>
          ),
        },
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
              It does not run expressions, check the inputs of each action, or open reusable workflows and composite
              actions, so problems inside those are not shown. Pair it with zizmor or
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
