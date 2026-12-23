// Sources checked on 2026-12-09: GitHub Docs "OpenID Connect reference" (subject formats, immutable subjects,
// 15 July 2026 rollout), the GitHub changelog of 2026-04-23, and the aws-actions/configure-aws-credentials README.
import type { PostMeta } from "@/lib/posts";
import CodeBlock from "@/components/site/CodeBlock";
import { A, Callout, DataTable, H2, Prose, type Heading } from "@/components/blog/Prose";

export const meta: PostMeta = {
  slug: "github-actions-oidc-not-authorized-assumerolewithwebidentity",
  title: "“Not authorized to perform sts:AssumeRoleWithWebIdentity”: fixing GitHub Actions OIDC to AWS",
  seoTitle: "AssumeRoleWithWebIdentity not authorized: GitHub OIDC fix",
  description:
    "Why GitHub Actions fails with \"Not authorized to perform sts:AssumeRoleWithWebIdentity\", GitHub's 2026 subject claim change, and a trust policy that works.",
  date: "2026-12-09",
  updated: "2026-12-23",
  tags: ["GitHub Actions", "AWS", "IAM", "CI/CD", "Security"],
  readingMinutes: 9,
  service: "ci-cd-automation",
  cta: "Pipelines failing to reach AWS, or still using stored access keys? I can set up OIDC roles that match how your workflows actually run.",
  summary:
    "The error means the token GitHub sent does not match the role's trust policy, almost always its sub condition. Since 15 July 2026, new, renamed and transferred repositories send a subject with numeric IDs, such as repo:octo-org@123456/octo-repo@456789:ref:refs/heads/main, which name-only policies reject. Decode the token's claims in the workflow, then make the policy match them.",
  faqs: [
    {
      q: "What does \"Not authorized to perform sts:AssumeRoleWithWebIdentity\" mean?",
      a: "AWS checked the token from GitHub against the role's trust policy and a condition did not match. It is usually the sub claim: a different branch, an environment, a pull request, a typo, or the newer subject format with owner and repository IDs.",
    },
    {
      q: "Why did OIDC stop working for a new or renamed GitHub repository?",
      a: "Repositories created, renamed or transferred after 15 July 2026 send an immutable subject that includes numeric IDs, for example repo:octo-org@123456/octo-repo@456789:ref:refs/heads/main. A trust policy that only allows repo:octo-org/octo-repo no longer matches it.",
    },
    {
      q: "How do I see the sub claim GitHub Actions sends to AWS?",
      a: "Add a step that requests an OIDC token with the sts.amazonaws.com audience, decodes only its middle part and prints the claims such as sub, aud and ref. The job needs id-token: write, and you should never print the token itself.",
    },
    {
      q: "Why does a job with an environment fail when the branch is allowed?",
      a: "When a job references an environment, the subject becomes repo:ORG/REPO:environment:NAME instead of the branch form. The trust policy has to allow the environment subject, or the job has to stop using the environment.",
    },
    {
      q: "Should I use StringLike or StringEquals for the sub condition?",
      a: "StringEquals for exact values, StringLike only when you need a wildcard. A wildcard written under StringEquals is compared literally and never matches, and a wide wildcard such as repo:ORG/* lets every repository in the organisation assume the role.",
    },
  ],
};

export const headings: Heading[] = [
  { id: "what-it-means", title: "What the error means" },
  { id: "see-the-claims", title: "Step one: see the claims GitHub sends" },
  { id: "new-subject-format", title: "Cause 1: the new subject format with IDs" },
  { id: "environments-and-prs", title: "Cause 2: environments and pull requests" },
  { id: "typos-and-wildcards", title: "Cause 3: typos, case and wildcards" },
  { id: "audience", title: "Cause 4: the audience" },
  { id: "other-errors", title: "Errors that look similar" },
  { id: "checklist", title: "A checklist" },
];

const claimsStep = `
permissions:
  id-token: write
  contents: read

jobs:
  debug-oidc:
    runs-on: ubuntu-latest
    steps:
      - name: Print the OIDC claims (never the token)
        run: |
          TOKEN=$(curl -sS -H "Authorization: bearer $ACTIONS_ID_TOKEN_REQUEST_TOKEN" \\
            "$ACTIONS_ID_TOKEN_REQUEST_URL&audience=sts.amazonaws.com" | jq -r .value)
          PAYLOAD=$(echo "$TOKEN" | cut -d. -f2 | tr '_-' '/+')
          while [ $(( \${#PAYLOAD} % 4 )) -ne 0 ]; do PAYLOAD="$PAYLOAD="; done
          echo "$PAYLOAD" | base64 -d | jq '{sub, aud, ref, environment, repository, repository_id, repository_owner_id}'
`;

const claimsOutput = `
{
  "sub": "repo:octo-org@123456/octo-repo@456789:ref:refs/heads/main",
  "aud": "sts.amazonaws.com",
  "ref": "refs/heads/main",
  "environment": null,
  "repository": "octo-org/octo-repo",
  "repository_id": "456789",
  "repository_owner_id": "123456"
}
`;

const findIds = `
gh api repos/octo-org/octo-repo --jq '"owner id: \\(.owner.id)  repo id: \\(.id)"'
`;

const bothFormats = `
condition {
  test     = "StringEquals"
  variable = "token.actions.githubusercontent.com:sub"
  values = [
    # The name-only subject, sent by repositories that have not moved to the new format
    "repo:octo-org/octo-repo:ref:refs/heads/main",
    # The immutable subject, sent by new, renamed or transferred repositories
    "repo:octo-org@123456/octo-repo@456789:ref:refs/heads/main",
  ]
}
`;

const bothFormatsJson = `
"Condition": {
  "StringEquals": {
    "token.actions.githubusercontent.com:aud": "sts.amazonaws.com",
    "token.actions.githubusercontent.com:sub": [
      "repo:octo-org/octo-repo:ref:refs/heads/main",
      "repo:octo-org@123456/octo-repo@456789:ref:refs/heads/main"
    ]
  }
}
`;

const envJob = `
jobs:
  deploy:
    runs-on: ubuntu-latest
    environment: production   # the subject is now repo:ORG/REPO:environment:production
    steps:
      - uses: aws-actions/configure-aws-credentials@v6
        with:
          role-to-assume: \${{ vars.AWS_ROLE_ARN }}
          aws-region: eu-west-1
`;

export default function Article() {
  return (
    <Prose>
      <p>
        Your workflow reaches the <code>aws-actions/configure-aws-credentials</code> step and stops with{" "}
        <em>Could not assume role with OIDC: Not authorized to perform sts:AssumeRoleWithWebIdentity</em>. The
        message is the same whatever went wrong, which is why it eats afternoons. This guide shows how to see
        exactly what GitHub sent, then goes through the causes in the order I would check them. One of them is new
        in 2026 and catches repositories that worked fine until they were renamed.
      </p>
      <p>
        If you are setting this up for the first time, start with{" "}
        <A href="/blog/github-actions-aws-oidc-terraform">GitHub Actions to AWS without long-lived keys</A>, which
        builds the provider, role and policy in Terraform. This article is for when that setup refuses to work.
      </p>

      <H2 id="what-it-means">What the error means</H2>
      <p>
        Each run, the job asks GitHub for a signed token describing itself and hands it to AWS STS together with a
        role ARN. AWS checks the signature, then compares the token&apos;s claims with the conditions in the
        role&apos;s trust policy. If any condition fails, STS returns this error. AWS does not say which condition
        failed or what the token contained, so guessing at the policy rarely helps. Look at the token first.
      </p>
      <p>The two claims that matter are:</p>
      <ul>
        <li>
          <code>aud</code>, the audience. The AWS action asks for <code>sts.amazonaws.com</code> unless you change
          it.
        </li>
        <li>
          <code>sub</code>, the subject. It names the repository and what the job is running for: a branch, a tag,
          a pull request or an environment.
        </li>
      </ul>

      <H2 id="see-the-claims">Step one: see the claims GitHub sends</H2>
      <p>
        Add this job, or the step inside your failing job, and run it on the same branch or environment. It
        requests a token exactly as the AWS action would, decodes the middle section (the claims) and prints only
        the fields you need:
      </p>
      <CodeBlock lang="yaml" title=".github/workflows/debug-oidc.yml" code={claimsStep} />
      <p>The output looks like this:</p>
      <CodeBlock lang="json" code={claimsOutput} />
      <Callout title="Keep the token itself out of logs">
        <p>
          The claims are not secret, but the token is a credential for as long as it is valid. The step above only
          prints the decoded claims. GitHub also publishes an action for this, <code>github/actions-oidc-debugger</code>
          , if you would rather not write the shell.
        </p>
      </Callout>
      <p>
        Now put the printed <code>sub</code> next to the <code>sub</code> values in your trust policy. The
        difference is nearly always one of the causes below.
      </p>

      <H2 id="new-subject-format">Cause 1: the new subject format with IDs</H2>
      <p>
        Until 2026 the subject only used names: <code>repo:octo-org/octo-repo:ref:refs/heads/main</code>. Names can
        be reused. If a repository is deleted or renamed, someone can create a new one with the old name and its
        tokens would match your policy. GitHub&apos;s fix is an immutable subject that adds the numeric owner and
        repository IDs:
      </p>
      <CodeBlock lang="text" code={`repo:octo-org@123456/octo-repo@456789:ref:refs/heads/main`} />
      <p>According to GitHub&apos;s OIDC reference:</p>
      <ul>
        <li>Repositories created after 15 July 2026 use the immutable subject by default.</li>
        <li>Repositories renamed or transferred after 15 July 2026 move to it as well.</li>
        <li>Older repositories keep the name-only subject until someone opts in, per repository or organisation.</li>
        <li>GitHub Enterprise Server is not part of the change.</li>
      </ul>
      <p>
        So a role that has worked for months can break the day the repository is renamed, and a role copied from a
        tutorial fails on a brand-new repository. If the decoded <code>sub</code> contains <code>@</code>, this is
        your cause.
      </p>
      <p>Get the two IDs with the GitHub CLI:</p>
      <CodeBlock lang="bash" code={findIds} />
      <p>
        Then allow the subject the repository actually sends. During a migration, allow both forms; IAM matches the
        condition if any value in the list matches:
      </p>
      <CodeBlock lang="hcl" title="trust policy condition (Terraform)" code={bothFormats} />
      <p>The same in a JSON trust policy:</p>
      <CodeBlock lang="json" code={bothFormatsJson} />
      <p>
        Once every repository using the role sends the new form, remove the name-only line. Do not replace the IDs
        with <code>*</code>: a subject like <code>repo:octo-org@*/octo-repo@*</code> matches a recreated repository
        with the same name, which is exactly what the IDs are there to stop.
      </p>

      <H2 id="environments-and-prs">Cause 2: environments and pull requests</H2>
      <p>
        The subject does not always describe the branch. GitHub picks one form, in this order:
      </p>
      <DataTable
        caption="Which subject GitHub Actions sends"
        head={["The job…", "Subject", "Example"]}
        rows={[
          ["references an environment", "environment", "repo:ORG/REPO:environment:production"],
          ["runs for a pull_request event", "pull_request", "repo:ORG/REPO:pull_request"],
          ["runs for a branch", "ref", "repo:ORG/REPO:ref:refs/heads/main"],
          ["runs for a tag", "ref", "repo:ORG/REPO:ref:refs/tags/v1.4.0"],
        ]}
      />
      <p>
        The first row catches most people. Adding <code>environment: production</code> to a deploy job, often to
        get approval rules, changes its subject even though it still runs on <code>main</code>:
      </p>
      <CodeBlock lang="yaml" code={envJob} />
      <p>
        A policy that only allows <code>ref:refs/heads/main</code> now rejects it. Allow the environment subject
        instead; it is the better control anyway, because the environment&apos;s protection rules decide who can
        deploy. In the immutable form the IDs are part of the repository segment, so it becomes{" "}
        <code>repo:octo-org@123456/octo-repo@456789:environment:production</code>.
      </p>
      <p>
        For pull requests, think before allowing <code>pull_request</code>: runs from pull requests can execute
        code that has not been reviewed. Give them a separate role with read-only permissions, if they need AWS at
        all.
      </p>

      <H2 id="typos-and-wildcards">Cause 3: typos, case and wildcards</H2>
      <ul>
        <li>
          <strong>Case.</strong> Condition operators like <code>StringEquals</code> are case-sensitive. If the
          organisation is <code>Octo-Org</code>, the subject says <code>Octo-Org</code>, and a lower-case policy
          will not match.
        </li>
        <li>
          <strong>Wildcards under the wrong operator.</strong> <code>*</code> only works with{" "}
          <code>StringLike</code>. Under <code>StringEquals</code> it is compared as a literal asterisk and never
          matches.
        </li>
        <li>
          <strong>Half a ref.</strong> The subject contains the full ref, <code>ref:refs/heads/main</code>. Writing{" "}
          <code>ref:main</code>, or doubling it to <code>refs/heads/refs/heads/main</code>, fails.
        </li>
        <li>
          <strong>Reusable workflows.</strong> When a workflow calls a reusable workflow from another repository,
          the subject still describes the calling repository and its ref, not the repository holding the reusable
          workflow.
        </li>
      </ul>
      <p>
        Also check that the wildcard is not too wide in the other direction. <code>repo:octo-org/*</code> lets any
        repository in the organisation assume the role, including one created tomorrow by anyone with permission
        to create repositories.
      </p>

      <H2 id="audience">Cause 4: the audience</H2>
      <p>
        The AWS action requests the audience <code>sts.amazonaws.com</code> by default, and the IAM identity
        provider for <code>token.actions.githubusercontent.com</code> must list the same value as a client ID. If
        you set a custom <code>audience</code> input on the action, or created the provider with another client ID,
        the two no longer agree. The decoded <code>aud</code> claim from step one tells you which side is
        different.
      </p>

      <H2 id="other-errors">Errors that look similar</H2>
      <p>These fail at the same step but have different causes:</p>
      <ul>
        <li>
          <strong>
            <em>The web identity token provided could not be validated</em>.
          </strong>{" "}
          AWS rejected the token before it looked at the trust policy. The issuer, the provider or the audience is wrong,
          and each has{" "}
          <A href="/blog/github-actions-web-identity-token-could-not-be-validated">its own check and fix</A>.
        </li>
        <li>
          <strong>No token at all.</strong> If the job&apos;s <code>permissions</code> do not include{" "}
          <code>id-token: write</code>, the action cannot request a token and reports that credentials could not
          be loaded. AWS is never asked. When you set <code>permissions</code> anywhere, every permission you leave
          out becomes none, so check the job-level block too.
        </li>
        <li>
          <strong>
            <em>No OpenIDConnect provider found in your account for https://token.actions.githubusercontent.com</em>
            .
          </strong>{" "}
          The identity provider does not exist in the account that owns the role. Each AWS account needs its own
          provider; a provider in the management account does not cover member accounts.
        </li>
        <li>
          <strong>
            <em>The requested DurationSeconds exceeds the MaxSessionDuration set for this role</em>.
          </strong>{" "}
          The workflow sets <code>role-duration-seconds</code> higher than the role allows. Lower it, or raise the
          role&apos;s maximum session duration.
        </li>
      </ul>

      <H2 id="checklist">A checklist</H2>
      <ol>
        <li>
          The job has <code>id-token: write</code>.
        </li>
        <li>The OIDC provider exists in the same AWS account as the role, with <code>sts.amazonaws.com</code> as a client ID.</li>
        <li>
          The decoded <code>aud</code> is <code>sts.amazonaws.com</code>, or matches whatever the provider lists.
        </li>
        <li>
          The decoded <code>sub</code> appears in the trust policy character for character, including case, the
          full ref, and the <code>@</code> IDs if the repository sends them.
        </li>
        <li>
          Jobs with an <code>environment</code> are allowed by the environment subject, not the branch.
        </li>
        <li>
          Wildcards use <code>StringLike</code> and are no wider than they need to be, and never replace the IDs.
        </li>
      </ol>
      <p>
        Once it works, keep the trust policy narrow and the role&apos;s permissions small. If you want a second
        opinion on what a policy allows, paste it into the{" "}
        <A href="/tools/iam-policy-explainer">IAM policy explainer</A>, and the{" "}
        <A href="/tools/github-actions-workflow-checker">GitHub Actions workflow checker</A> flags workflows that
        have no permissions block, grant <code>write-all</code>, or still use stored AWS keys.
      </p>
    </Prose>
  );
}
