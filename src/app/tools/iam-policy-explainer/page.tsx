import type { Metadata } from "next";
import Link from "next/link";
import ToolShell from "@/components/tools/ToolShell";
import IamPolicyExplainer from "@/components/tools/IamPolicyExplainer";
import type { Faq } from "@/lib/faq";
import { site } from "@/lib/site";

const title = "IAM Policy Explainer, in Plain English";
const description =
  "Free IAM policy explainer: paste JSON, AWS CLI output, CloudFormation or Terraform to read each statement in plain English and spot risky access.";
const path = "/tools/iam-policy-explainer";

const faqs: Faq[] = [
  {
    q: "Can it read a policy from Terraform or CloudFormation?",
    a: "Yes. It reads aws_iam_policy_document data sources, jsonencode({ ... }) and JSON between <<EOF markers in Terraform, and any PolicyDocument in a CloudFormation template, as YAML or JSON. When a file holds several policies, you pick one. Values that are only known when you deploy, such as a bucket's ARN, stay as ${...}.",
  },
  {
    q: "How do I get a role's policy from the AWS CLI?",
    a: "aws iam get-role shows the trust policy and aws iam get-role-policy shows an inline policy. For a managed policy, use aws iam get-policy-version with its ARN and version. Paste the whole answer: the policy inside it is found for you.",
  },
  {
    q: "Which actions does a wildcard like s3:Put* include?",
    a: "Every action of that service whose name matches, ignoring case: * stands for any run of characters and ? for one. The explainer lists them from the AWS Service Authorization Reference, grouped by access level, and says when a wildcard includes permissions-management actions such as s3:PutBucketPolicy.",
  },
  {
    q: "What does Allow with NotAction grant?",
    a: "Every action that is not listed, in every service, including actions AWS adds later. The explainer counts how many actions that is today.",
  },
  {
    q: "What is IAM privilege escalation?",
    a: "Using a permission to gain more permissions than the policy grants directly, for example by attaching AdministratorAccess to yourself with iam:AttachUserPolicy, or by passing a privileged role to a Lambda function you create and invoke. The explainer checks for well-known paths documented by Rhino Security Labs and pathfinding.cloud.",
  },
  {
    q: "Does a privilege-escalation warning mean the policy is exploitable?",
    a: "Not always. The check reads one document: a permissions boundary, an SCP, another Deny or the target role's trust policy can still close the path. It reports a path only when the needed actions are allowed on a broad resource, so a warning is worth fixing or explaining.",
  },
];

export const metadata: Metadata = {
  title,
  description,
  alternates: { canonical: path },
  openGraph: { title: `${title} | ${site.name}`, description, url: path },
};

export default function IamPolicyPage() {
  return (
    <ToolShell
      slug="iam-policy-explainer"
      lead="Paste an IAM, S3 bucket or trust policy, or the CLI output, CloudFormation or Terraform that holds it, to read what each statement allows or denies, every action its wildcards grant, and what looks risky."
      description={description}
      faqs={faqs}
      notesHeading="Reading a policy, briefly"
      notes={[
        {
          title: "Effect, Action, Resource, Condition",
          body: (
            <>
              Each statement says whether it <code>Allow</code>s or <code>Deny</code>s some actions on some resources,
              optionally only under conditions. Resource policies, such as bucket policies, also name a{" "}
              <code>Principal</code>: who the statement applies to.
            </>
          ),
        },
        {
          title: "Deny always wins",
          body: (
            <>
              AWS starts from an implicit deny. An <code>Allow</code> anywhere opens access, but an explicit{" "}
              <code>Deny</code> in any policy that applies closes it again, whatever else says.
            </>
          ),
        },
        {
          title: "Bucket ARN or object ARN",
          body: (
            <>
              <code>arn:aws:s3:::my-bucket</code> is the bucket; <code>arn:aws:s3:::my-bucket/*</code> is every object
              in it. <code>s3:ListBucket</code> needs the first, <code>s3:GetObject</code> and <code>s3:PutObject</code>{" "}
              need the second. Mixing them up is the most common reason a bucket policy &ldquo;does nothing&rdquo;.
            </>
          ),
        },
        {
          title: "What this tool does not do",
          body: (
            <>
              It explains one document. It does not evaluate it against your other policies, permission boundaries,
              session policies, SCPs or block public access settings, which can all change the outcome. For that, use
              the IAM policy simulator or IAM Access Analyzer.
            </>
          ),
        },
        {
          title: "Where the action list comes from",
          body: (
            <>
              Wildcards are expanded against the{" "}
              <a href="https://docs.aws.amazon.com/service-authorization/latest/reference/service-reference.html" target="_blank" rel="noopener noreferrer">
                AWS Service Authorization Reference
              </a>
              , which gives each action an access level: List, Read, Write, Tagging or Permissions management. The list
              loads after the page, and its date is shown with the result; an action AWS added since then is reported as
              not in the list.
            </>
          ),
        },
        {
          title: "Privilege-escalation paths",
          body: (
            <>
              The escalation check follows the methods published by{" "}
              <a href="https://rhinosecuritylabs.com/aws/aws-privilege-escalation-methods-mitigation/" target="_blank" rel="noopener noreferrer">Rhino Security Labs</a>{" "}
              and the paths catalogued on <a href="https://pathfinding.cloud/paths/" target="_blank" rel="noopener noreferrer">pathfinding.cloud</a>, such as{" "}
              <code>iam:PassRole</code> with <code>lambda:CreateFunction</code> and <code>lambda:InvokeFunction</code>. The
              usual fix is to name the roles in <code>Resource</code> and add an <code>iam:PassedToService</code> condition.
            </>
          ),
        },
        {
          title: "Writing a trust policy instead?",
          body: (
            <>
              The <Link href="/tools/github-oidc-trust-policy">GitHub OIDC trust policy generator</Link> builds one for
              GitHub Actions, locked to a repository and branch or environment.
            </>
          ),
        },
      ]}
    >
      <IamPolicyExplainer />
    </ToolShell>
  );
}
