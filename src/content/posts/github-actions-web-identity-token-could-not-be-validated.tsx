// Sources checked on 2026-12-23: the AWS STS API reference for AssumeRoleWithWebIdentity, the IAM guide on creating OIDC
// providers, two AWS Knowledge Center articles (InvalidIdentityToken; OIDC federation errors), GitHub's OIDC reference
// including the enterprise issuer and data residency pages, and the configure-aws-credentials README (v6.3.3).
import type { PostMeta } from "@/lib/posts";
import CodeBlock from "@/components/site/CodeBlock";
import { A, Callout, DataTable, H2, Prose, type Heading } from "@/components/blog/Prose";

export const meta: PostMeta = {
  slug: "github-actions-web-identity-token-could-not-be-validated",
  title: "“The web identity token provided could not be validated”: fixing GitHub Actions OIDC to AWS",
  seoTitle: "Web identity token could not be validated: GitHub to AWS",
  description:
    "GitHub Actions fails with \"The web identity token provided could not be validated\"? Check the issuer, provider, audience and account, with the fix for each.",
  date: "2026-12-23",
  tags: ["GitHub Actions", "AWS", "IAM", "CI/CD"],
  readingMinutes: 7,
  service: "ci-cd-automation",
  cta: "Deployments stuck at the AWS sign-in step? I can find out which check fails, fix the provider and the role, and leave the setup in Terraform.",
  summary:
    "This error means AWS rejected the token itself, before it looked at your role's sub condition. Print the token's iss and aud claims, then compare them with the OIDC provider in the account that owns the role. The usual suspects are an issuer that differs from the provider's URL, a provider missing from that account, or a different audience.",
  faqs: [
    {
      q: "What does \"The web identity token provided could not be validated\" mean?",
      a: "AWS STS could not accept the token as valid, so it never reached the conditions in your role's trust policy. Check that the token's issuer matches an OIDC provider in the same AWS account as the role, and that the audience is registered on that provider.",
    },
    {
      q: "What is the difference between this and \"Not authorized to perform sts:AssumeRoleWithWebIdentity\"?",
      a: "Not authorized means the token was fine but the role's trust policy did not match it, usually the sub condition. Could not be validated means there is a problem with the token or the OIDC provider, so changing the sub condition will not help.",
    },
    {
      q: "Do I need to update the thumbprint of the GitHub OIDC provider?",
      a: "No. AWS checks GitHub's endpoint against its own list of trusted certificate authorities. The README of the official AWS action says a thumbprint is no longer necessary and is ignored if you set one.",
    },
    {
      q: "Why does the AWS login fail only sometimes?",
      a: "Many jobs starting at the same moment can make key lookups fail. The current action retries with backoff, up to 12 times by default. If you use an old version, or call the AWS CLI yourself, upgrade or add a retry.",
    },
  ],
};

export const headings: Heading[] = [
  { id: "what-it-means", title: "What the error means" },
  { id: "compare-the-two-sides", title: "Compare the two sides" },
  { id: "issuer", title: "Cause 1: the issuer is not the one you registered" },
  { id: "provider-missing", title: "Cause 2: the provider is missing in that account" },
  { id: "audience", title: "Cause 3: the audience is not registered" },
  { id: "partition", title: "Cause 4: China and GovCloud" },
  { id: "sometimes", title: "Cause 5: it fails only sometimes" },
  { id: "hand-made", title: "Cause 6: the token was handled by a script" },
  { id: "messages", title: "Every related message in one table" },
  { id: "setup", title: "A setup that works" },
];

const claims = `
on: workflow_dispatch

permissions:
  id-token: write
  contents: read

jobs:
  show-claims:
    runs-on: ubuntu-latest
    steps:
      - name: Print the claims, never the token
        run: |
          TOKEN=$(curl -sS -H "Authorization: bearer $ACTIONS_ID_TOKEN_REQUEST_TOKEN" \\
            "$ACTIONS_ID_TOKEN_REQUEST_URL&audience=sts.amazonaws.com" | jq -r .value)
          echo "::add-mask::$TOKEN"
          jq -rn --arg t "$TOKEN" '$t | split(".")[1] | gsub("-";"+") | gsub("_";"/")
            | . + ("=" * ((4 - length % 4) % 4)) | @base64d | fromjson | {iss, aud, sub}'
`;

const providers = `
# Run this with credentials for the account in the role's ARN
aws sts get-caller-identity --query Account --output text
aws iam list-open-id-connect-providers

aws iam get-open-id-connect-provider \\
  --open-id-connect-provider-arn arn:aws:iam::111122223333:oidc-provider/token.actions.githubusercontent.com \\
  --query '{url: Url, audiences: ClientIDList}'
`;

const enterprise = `
# Use the exact iss value from your own token
aws iam create-open-id-connect-provider \\
  --url https://token.actions.githubusercontent.com/octocat-inc \\
  --client-id-list sts.amazonaws.com
`;

const enterpriseTrust = `
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Effect": "Allow",
      "Principal": {
        "Federated": "arn:aws:iam::111122223333:oidc-provider/token.actions.githubusercontent.com/octocat-inc"
      },
      "Action": "sts:AssumeRoleWithWebIdentity",
      "Condition": {
        "StringEquals": {
          "token.actions.githubusercontent.com/octocat-inc:aud": "sts.amazonaws.com",
          "token.actions.githubusercontent.com/octocat-inc:sub": "repo:octo-org/octo-repo:ref:refs/heads/main"
        }
      }
    }
  ]
}
`;

const audience = `
aws iam add-client-id-to-open-id-connect-provider \\
  --open-id-connect-provider-arn arn:aws:iam::111122223333:oidc-provider/token.actions.githubusercontent.com \\
  --client-id sts.amazonaws.com
`;

const china = `
- uses: aws-actions/configure-aws-credentials@v6
  with:
    audience: sts.amazonaws.com.cn
    aws-region: cn-northwest-1
    role-to-assume: arn:aws-cn:iam::111122223333:role/deploy
`;

const terraform = `
resource "aws_iam_openid_connect_provider" "github" {
  url            = "https://token.actions.githubusercontent.com"
  client_id_list = ["sts.amazonaws.com"]
}

data "aws_iam_policy_document" "github_trust" {
  statement {
    actions = ["sts:AssumeRoleWithWebIdentity"]

    principals {
      type        = "Federated"
      identifiers = [aws_iam_openid_connect_provider.github.arn]
    }

    condition {
      test     = "StringEquals"
      variable = "token.actions.githubusercontent.com:aud"
      values   = ["sts.amazonaws.com"]
    }

    condition {
      test     = "StringEquals"
      variable = "token.actions.githubusercontent.com:sub"
      values   = ["repo:octo-org/octo-repo:ref:refs/heads/main"]
    }
  }
}
`;

export default function Article() {
  return (
    <Prose>
      <p>The job stops at the step that signs in to AWS:</p>
      <CodeBlock
        code={`Error: Could not assume role with OIDC: The web identity token provided could not be validated.
See the AssumeRoleWithWebIdentity documentation for requirements.`}
      />
      <p>
        Most advice for OIDC failures is about the <code>sub</code> condition in the role&rsquo;s trust policy. For this message
        that is the wrong place. AWS has not reached your conditions yet: it did not accept the token.
      </p>

      <H2 id="what-it-means">What the error means</H2>
      <p>AWS answers two questions, in this order:</p>
      <ol>
        <li>
          <strong>Is this a valid token from a provider I know?</strong> AWS looks at who issued it, whether it can check the
          signature, and who it is meant for. If not, the API returns <code>InvalidIdentityToken</code>, and you see the message
          above or one of its relatives.
        </li>
        <li>
          <strong>Does the role trust this token?</strong> Only now do the conditions on <code>sub</code> and <code>aud</code>{" "}
          matter. If they do not match, the message is &ldquo;Not authorized to perform sts:AssumeRoleWithWebIdentity&rdquo;. That
          one has <A href="/blog/github-actions-oidc-not-authorized-assumerolewithwebidentity">its own article</A>.
        </li>
      </ol>
      <p>
        The <A href="https://docs.aws.amazon.com/STS/latest/APIReference/API_AssumeRoleWithWebIdentity.html">STS reference</A>{" "}
        mostly says that the token could not be validated and to get a new one. The few reasons it gives concern special claims that
        GitHub does not send. The causes below follow from the documented requirements for a provider and a token. AWS also notes that CloudTrail&rsquo;s event history does not
        record this error, so do not lose time looking for it there.
      </p>

      <H2 id="compare-the-two-sides">Compare the two sides</H2>
      <p>
        One side is what GitHub sends. Run this in the repository that fails. It prints three claims and keeps the token itself out of
        the log:
      </p>
      <CodeBlock lang="yaml" title=".github/workflows/show-claims.yml" code={claims} />
      <p>The other side is what AWS knows. Use credentials for the account that owns the role:</p>
      <CodeBlock lang="bash" code={providers} />
      <p>Three things have to agree:</p>
      <DataTable
        caption="What must match between the GitHub token and the IAM OIDC provider"
        head={["In the token", "In IAM", "Rule"]}
        rows={[
          ["iss", "The provider's URL", "Identical, including any path and upper or lower case"],
          ["aud", "The provider's audiences (client IDs)", "One of the listed values"],
          ["The account in role-to-assume", "The account that has the provider", "The same account"],
        ]}
      />

      <H2 id="issuer">Cause 1: the issuer is not the one you registered</H2>
      <p>
        For most repositories <code>iss</code> is <code>https://token.actions.githubusercontent.com</code>. Two groups of companies
        get something else, and nearly every tutorial leaves them out:
      </p>
      <ul>
        <li>
          <strong>GitHub Enterprise Cloud with a custom issuer.</strong> An administrator can switch on a setting that adds the
          enterprise&rsquo;s name: <code>https://token.actions.githubusercontent.com/octocat-inc</code>. It applies to the whole
          enterprise, so a working pipeline can fail without any change in its repository.
        </li>
        <li>
          <strong>GitHub Enterprise Cloud with data residency.</strong> Tokens come from{" "}
          <code>https://token.actions.SUBDOMAIN.ghe.com</code>.
        </li>
      </ul>
      <p>
        AWS treats each of these as a different provider. The provider URL is case-sensitive and has to correspond to{" "}
        <code>iss</code>. Create one with the exact value from your token:
      </p>
      <CodeBlock lang="bash" code={enterprise} />
      <p>
        The provider&rsquo;s name is also part of the trust policy, in the ARN and in front of every condition key. If you change only
        one of them, the error turns into &ldquo;Not authorized&rdquo;:
      </p>
      <CodeBlock lang="json" title="Trust policy for an enterprise issuer" code={enterpriseTrust} />
      <p>
        GitHub describes the setting under{" "}
        <A href="https://docs.github.com/en/enterprise-cloud@latest/actions/reference/security/oidc">
          customizing the issuer value for an enterprise
        </A>
        .
      </p>

      <H2 id="provider-missing">Cause 2: the provider is missing in that account</H2>
      <p>
        An OIDC provider belongs to one AWS account. A provider in your management or tooling account does nothing for a role in
        production. AWS often says this clearly, with <em>No OpenIDConnect provider found in your account</em>, but check it for both
        messages:
      </p>
      <ul>
        <li>
          Does <code>list-open-id-connect-providers</code> show the provider in the account from the role&rsquo;s ARN?
        </li>
        <li>
          Is the account ID in <code>role-to-assume</code> the one you think? A secret copied from staging is a common mistake.
        </li>
        <li>
          Was the provider created a moment ago, in the same Terraform run or pipeline? IAM changes take a short time to reach every
          region. Wait a minute and run the job again before changing anything.
        </li>
      </ul>

      <H2 id="audience">Cause 3: the audience is not registered</H2>
      <p>
        The official action asks GitHub for the audience <code>sts.amazonaws.com</code>. The provider must have the same value in its
        list. GitHub&rsquo;s own default is different: without a custom audience, <code>aud</code> is the URL of the repository owner. A
        script that requests a token without setting the audience therefore gets one that AWS rejects. When AWS can tell, the message is{" "}
        <em>Incorrect token audience</em>. To add the missing value:
      </p>
      <CodeBlock lang="bash" code={audience} />
      <p>
        A provider can hold up to 100 audiences. If you set the <code>audience</code> input to something of your own, it has to be on the
        provider and in the trust policy&rsquo;s <code>aud</code> condition.
      </p>

      <H2 id="partition">Cause 4: China and GovCloud</H2>
      <p>
        AWS China and AWS GovCloud are separate from the commercial regions, with their own IAM and their own STS. The request has to
        go to an STS endpoint in the partition that holds the role, so set <code>aws-region</code> to a region there. For China the
        audience changes too. This is based on the example in the action&rsquo;s README:
      </p>
      <CodeBlock lang="yaml" code={china} />

      <H2 id="sometimes">Cause 5: it fails only sometimes</H2>
      <p>
        If the same workflow passes when you run it again, the configuration is right. A related message,{" "}
        <em>Couldn&apos;t retrieve verification key from your identity provider</em>, means that STS could not fetch the public keys it
        needs in time. AWS names more than five seconds of delay and throttling as reasons. Users of the action have{" "}
        <A href="https://github.com/aws-actions/configure-aws-credentials/issues/299">reported it</A> when many jobs start together.
      </p>
      <ul>
        <li>
          Use a current version of <code>aws-actions/configure-aws-credentials</code>. It retries with growing pauses, up to 12 times by
          default. Check that <code>disable-retry</code> is not set.
        </li>
        <li>
          In a large matrix, limit how many jobs start together with <code>max-parallel</code>.
        </li>
        <li>If you call the AWS CLI yourself, add a retry with a pause around that call.</li>
      </ul>

      <H2 id="hand-made">Cause 6: the token was handled by a script</H2>
      <p>With a workflow that fetches the token itself, check these before anything in IAM:</p>
      <ul>
        <li>
          <strong>Is it the token, or the JSON around it?</strong> GitHub returns an object. The token is in <code>.value</code>.
        </li>
        <li>
          <strong>Is it complete?</strong> A valid token has three parts separated by dots. Quotes, spaces or a line break at the end
          make it invalid. <em>The ID Token provided is not a valid JWT</em> is the message for the clearest cases.
        </li>
        <li>
          <strong>Is it fresh?</strong> Tokens expire. Request one right before you use it, not at the start of a long job.
        </li>
      </ul>
      <p>If you have no special reason for the script, the official action removes this whole group of problems.</p>

      <H2 id="messages">Every related message in one table</H2>
      <DataTable
        caption="OIDC sign-in messages from AWS, what they mean and where to look"
        head={["Message contains", "Meaning", "Look at"]}
        rows={[
          ["could not be validated", "AWS did not accept the token", "iss and aud against the provider, in the role's account"],
          ["No OpenIDConnect provider found", "No provider with that issuer in this account", "The account ID, then the provider URL"],
          ["Incorrect token audience", "aud is not on the provider", "The provider's client IDs, the action's audience input"],
          ["Couldn't retrieve verification key", "STS could not read the issuer's keys in time", "Retries, and how many jobs start together"],
          ["not a valid JWT", "The text is not a proper token", "The script that passes it"],
          ["ExpiredToken", "The token is too old", "Request it later in the job"],
          ["Not authorized to perform", "The token is fine, the role does not trust it", "The sub condition"],
          ["Credentials could not be loaded", "GitHub never issued a token", "permissions: id-token: write"],
        ]}
      />
      <p>
        AWS explains several of these in{" "}
        <A href="https://repost.aws/knowledge-center/iam-oidc-idp-federation">its article on OIDC federation errors</A>.
      </p>
      <Callout title="Thumbprints are not the problem">
        <p>
          Older answers tell you to update the provider&rsquo;s thumbprint. For GitHub that no longer applies. AWS checks the
          certificate against its own trusted authorities, and the action&rsquo;s README says that a thumbprint is ignored if you set
          one.
        </p>
      </Callout>

      <H2 id="setup">A setup that works</H2>
      <p>
        For repositories on github.com without a custom issuer, this is all of it. Keep it in the same Terraform state as the role, once
        for each account:
      </p>
      <CodeBlock lang="hcl" title="github-oidc.tf" code={terraform} />
      <p>
        Repositories created, renamed or transferred after 15 July 2026 have numeric IDs in <code>sub</code>, so copy the value from
        your own token instead of typing it. The{" "}
        <A href="/tools/github-oidc-trust-policy">GitHub OIDC trust policy generator</A> writes the policy in either format, and the
        article on <A href="/blog/github-actions-aws-oidc-terraform">OIDC with Terraform</A> covers the role&rsquo;s permissions and the
        workflow. When it works, delete the claims workflow and any stored AWS keys that are left.
      </p>
    </Prose>
  );
}
