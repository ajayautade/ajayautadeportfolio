// Checked on 2026-12-22 against: the IAM User Guide (access denied messages, messages with an authorization ID, policy
// simulator, permissions boundaries, cross-account evaluation, global condition keys), the STS, IAM and EC2 API
// references, the Amazon S3 guide on 403 errors and the GetObject API page, the AWS KMS and AWS Organizations guides,
// the CloudTrail user guide, and the Service Authorization Reference for S3 resource types. The message wording in the
// two tables is quoted from the IAM User Guide.
import type { PostMeta } from "@/lib/posts";
import CodeBlock from "@/components/site/CodeBlock";
import { A, Callout, DataTable, H2, H3, Prose, type Heading } from "@/components/blog/Prose";

export const meta: PostMeta = {
  slug: "aws-accessdenied-not-authorized-to-perform",
  title: "AWS AccessDenied: how to read “is not authorized to perform” and fix the right policy",
  seoTitle: "AWS AccessDenied “not authorized to perform”: how to fix it",
  description:
    "Read an AWS “is not authorized to perform” error: what each “because no … policy allows” ending means, which policy to fix, and how to find the cause.",
  date: "2026-12-22",
  tags: ["AWS", "IAM", "Security"],
  readingMinutes: 10,
  service: "aws-cloud-infrastructure",
  cta: "Stuck on an AccessDenied, or tempted to attach AdministratorAccess to get past it? I can find the policy that blocks the call and write the smallest one that works.",
  summary:
    "The end of the message names the policy type to fix. “Because no identity-based policy allows” means an Allow is missing on the caller's user or role. “With an explicit deny in” means a Deny statement blocks the call and adding an Allow will not help. Run aws sts get-caller-identity first, because the caller is often not who you expect.",
  faqs: [
    {
      q: "What does \"because no identity-based policy allows the action\" mean in AWS?",
      a: "Nothing attached to the IAM user or role that made the call allows that action on that resource. Add an Allow statement to one of its policies, or correct the action name, the resource ARN or the condition in the statement that was meant to cover it.",
    },
    {
      q: "How do I fix an explicit deny in a service control policy?",
      a: "You cannot override it from inside the account. Someone who manages the AWS organization has to change or narrow the Deny statement in the service control policy. The message may include the policy's ARN, which tells them exactly which one to open.",
    },
    {
      q: "Why do I get AccessDenied when my IAM policy allows the action?",
      a: "Another policy type can still block it: a permissions boundary, a session policy, a service control policy, a resource policy or a VPC endpoint policy. Other common reasons are an ARN that does not match, a condition that is not met, or a missing KMS permission.",
    },
    {
      q: "How do I decode an encoded authorization failure message in AWS?",
      a: "Run aws sts decode-authorization-message with the encoded text from the error. You need the sts:DecodeAuthorizationMessage permission. The result shows the principal, action, resource and condition values, and whether an explicit deny caused the failure.",
    },
  ],
};

export const headings: Heading[] = [
  { id: "who-is-calling", title: "First: who is making the call?" },
  { id: "read-the-message", title: "Reading the message" },
  { id: "no-policy-allows", title: "“Because no … policy allows”: a missing Allow" },
  { id: "explicit-deny", title: "“With an explicit deny in”: a Deny statement" },
  { id: "authorization-details", title: "Authorization IDs and encoded messages" },
  { id: "cloudtrail", title: "Finding the denied call in CloudTrail" },
  { id: "common-causes", title: "Common causes when the policy looks right" },
  { id: "simulator", title: "Testing the fix before you deploy it" },
  { id: "less-detail", title: "When the message says less" },
];

const identity = `
aws sts get-caller-identity

{
    "UserId": "AROAEXAMPLEID:deploy-4821",
    "Account": "123456789012",
    "Arn": "arn:aws:sts::123456789012:assumed-role/ci-deploy/deploy-4821"
}
`;

const message = `
User: arn:aws:sts::123456789012:assumed-role/ci-deploy/deploy-4821 is not authorized to perform:
secretsmanager:GetSecretValue on resource: arn:aws:secretsmanager:us-east-1:123456789012:secret:shop/db-AbCdEf
because no identity-based policy allows the secretsmanager:GetSecretValue action
`;

const authId = `
aws iam-toolbox get-request-authorization-details \\
  --region us-east-1 \\
  --authorization-id a0b1c2d3e4f5g6h7i8j9k0l1m
`;

const decode = `
aws sts decode-authorization-message \\
  --encoded-message "ENCODED_TEXT_FROM_THE_ERROR" \\
  --query DecodedMessage --output text | jq .
`;

const cloudtrail = `
aws cloudtrail lookup-events \\
  --region us-east-1 \\
  --lookup-attributes AttributeKey=EventName,AttributeValue=GetSecretValue \\
  --query 'Events[].CloudTrailEvent' --output text |
  jq 'select(.errorCode != null)
      | {eventTime, eventName, errorCode, errorMessage, caller: .userIdentity.arn, vpcEndpointId}'
`;

const s3Policy = `
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Sid": "ListTheBucket",
      "Effect": "Allow",
      "Action": "s3:ListBucket",
      "Resource": "arn:aws:s3:::shop-reports"
    },
    {
      "Sid": "ReadItsObjects",
      "Effect": "Allow",
      "Action": "s3:GetObject",
      "Resource": "arn:aws:s3:::shop-reports/*"
    },
    {
      "Sid": "DecryptThem",
      "Effect": "Allow",
      "Action": "kms:Decrypt",
      "Resource": "arn:aws:kms:us-east-1:123456789012:key/1234abcd-12ab-34cd-56ef-1234567890ab"
    }
  ]
}
`;

const simulate = `
aws iam simulate-principal-policy \\
  --policy-source-arn arn:aws:iam::123456789012:role/ci-deploy \\
  --action-names s3:GetObject \\
  --resource-arns arn:aws:s3:::shop-reports/2026/12/report.csv \\
  --query 'EvaluationResults[].[EvalActionName,EvalDecision]' --output table
`;

export default function Article() {
  return (
    <Prose>
      <p>
        An AWS <code>AccessDenied</code> error is one long sentence, and most people stop reading at the action name. The
        useful part is at the end: it says which kind of policy refused the call. Adding permissions to the role
        helps with only some of those endings. This article goes through each one, where to fix it, and what to do when
        the message says almost nothing.
      </p>

      <H2 id="who-is-calling">First: who is making the call?</H2>
      <p>Before you edit a policy, check that the caller is the one you think it is:</p>
      <CodeBlock lang="bash" code={identity} />
      <p>
        <A href="https://docs.aws.amazon.com/STS/latest/APIReference/API_GetCallerIdentity.html">GetCallerIdentity</A>{" "}
        needs no permissions and works even if a policy denies it. Run it in the same shell, container or pipeline step
        that failed. A forgotten <code>AWS_PROFILE</code>, a different account, or an instance role used in place of
        your own credentials explains many of these errors on the spot.
      </p>
      <p>
        For a role, the ARN has the form <code>assumed-role/ROLE/SESSION</code>. The middle part is the role whose policies
        matter; the last part is only the name of the session.
      </p>

      <H2 id="read-the-message">Reading the message</H2>
      <CodeBlock lang="text" code={message} />
      <DataTable
        caption="The parts of an AWS access denied message"
        head={["Part", "What it tells you"]}
        rows={[
          ["User:", "The caller. Compare it with get-caller-identity"],
          ["to perform:", "The IAM action that was checked. It can differ from the API call you made"],
          ["on resource:", "The exact ARN that was checked, with region and account. Your policy has to match this. Some messages leave it out"],
          ["because … / with an explicit deny …", "The type of policy that refused the call"],
        ]}
      />
      <p>
        The action can be one you never called because one API call may need several permissions. The most common example is{" "}
        <code>iam:PassRole</code>, which has its own article:{" "}
        <A href="/blog/iam-passrole-explained">iam:PassRole explained</A>.
      </p>
      <p>
        The ending comes in two forms. An <em>implicit</em> deny means no statement allowed the call. An{" "}
        <em>explicit</em> deny means a <code>Deny</code> statement matched, and a Deny beats every Allow. The{" "}
        <A href="https://docs.aws.amazon.com/IAM/latest/UserGuide/troubleshoot_access-denied.html">
          IAM User Guide&apos;s page on access denied messages
        </A>{" "}
        has an example of each, and the two tables below use its wording.
      </p>

      <H2 id="no-policy-allows">“Because no … policy allows”: a missing Allow</H2>
      <DataTable
        caption="Implicit denies: message wording, meaning and where to fix it"
        head={["The message ends with", "What it means", "Where to fix it"]}
        rows={[
          [
            "because no identity-based policy allows the X action",
            "No policy on the user, its groups or the role allows it",
            "Add an Allow to the caller's policy",
          ],
          [
            "because no resource-based policy allows the X action",
            "The policy on the resource does not let this caller in",
            "The bucket, key, queue or secret policy, in the account that owns the resource",
          ],
          [
            "because no permissions boundary allows the X action",
            "The boundary caps the user or role below what its policies grant",
            "The policy set as the boundary. A wider identity policy does nothing",
          ],
          [
            "because no session policy allows the X action",
            "The temporary session was created with a policy that narrows it",
            "Whatever calls AssumeRole and passes the session policy",
          ],
          [
            "because no service control policy allows the X action",
            "The organization's SCPs do not allow this action in this account",
            "AWS Organizations, by whoever manages it",
          ],
          [
            "because no VPC endpoint policy allows the X action",
            "The request went through a VPC endpoint whose policy leaves it out",
            "The endpoint's policy, in the VPC",
          ],
          [
            "because no role trust policy allows the sts:AssumeRole action",
            "The role does not trust this caller",
            "The trust policy of the role being assumed",
          ],
        ]}
      />
      <p>
        Within one account, an Allow in either the identity policy or the resource policy is often enough. Across accounts you
        need both: the caller&apos;s own policy must allow the call, and the resource&apos;s policy must name the caller or
        its account. The{" "}
        <A href="https://docs.aws.amazon.com/IAM/latest/UserGuide/reference_policies_evaluation-logic-cross-account.html">
          cross-account evaluation page
        </A>{" "}
        explains it. If the failing action is <code>sts:AssumeRoleWithWebIdentity</code> from a GitHub Actions workflow, go
        to{" "}
        <A href="/blog/github-actions-oidc-not-authorized-assumerolewithwebidentity">
          fixing GitHub Actions OIDC to AWS
        </A>
        ; the cause is almost always the trust policy&apos;s <code>sub</code> condition.
      </p>

      <H2 id="explicit-deny">“With an explicit deny in”: a Deny statement</H2>
      <p>
        Adding an Allow will not fix any of these. Find the Deny statement, then ask why it is there before you change
        it. Many are deliberate guardrails, and the right fix may be to meet the condition, such as signing in
        with MFA or using an approved region.
      </p>
      <DataTable
        caption="Explicit denies: message wording and where the Deny statement is"
        head={["The message ends with", "Where the Deny is"]}
        rows={[
          ["with an explicit deny in an identity-based policy", "A policy on the user, one of its groups or the role"],
          ["with an explicit deny in a resource-based policy", "The policy on the bucket, key, queue, secret or other resource"],
          ["with an explicit deny in a permissions boundary", "The boundary policy of the user or role"],
          ["with an explicit deny in a session policy", "The policy passed when the session was created"],
          ["with an explicit deny in a service control policy", "An SCP on the account, one of its OUs or the root. SCPs limit principals in member accounts"],
          ["with an explicit deny in a resource control policy", "An RCP in the organization that owns the resource. RCPs limit access to resources in member accounts"],
          ["with an explicit deny in a VPC endpoint policy", "The policy on the endpoint the request went through"],
          ["with an explicit deny in the role trust policy", "The trust policy of the role being assumed"],
        ]}
      />
      <p>
        For identity policies, boundaries, session policies, SCPs and RCPs, the message can end with the ARN of the policy.
        If there is no ARN, an inline policy may be the cause.
      </p>
      <Callout title="One fix can reveal the next error">
        <p>
          If several policy types deny a request, AWS names only one of them in the message. A new ending after your fix
          usually means progress: the first problem is solved and the second is now visible.
        </p>
      </Callout>

      <H2 id="authorization-details">Authorization IDs and encoded messages</H2>
      <p>
        Some messages now carry an <em>authorization ID</em> and a console link. It belongs to a feature called{" "}
        <A href="https://docs.aws.amazon.com/IAM/latest/UserGuide/troubleshoot_access-denied-authorization-id.html">
          Access Troubleshooter
        </A>
        , and it shows every check that failed, not only the first, along with the policies and condition values AWS used:
      </p>
      <CodeBlock lang="bash" code={authId} />
      <p>
        You need AWS CLI 2.40.4 or later, the <code>iam:GetRequestAuthorizationDetails</code> permission, and the same
        region as the denied request. AWS keeps the details for at least 24 hours. Support is still rolling out; in December
        2026 the page lists some APIs of nine services, including EC2, IAM, KMS, STS, ECR and SQS.
      </p>
      <p>
        Other calls, many of them in EC2, return <code>UnauthorizedOperation</code> with a long encoded string. Decode it with{" "}
        <A href="https://docs.aws.amazon.com/STS/latest/APIReference/API_DecodeAuthorizationMessage.html">
          DecodeAuthorizationMessage
        </A>
        :
      </p>
      <CodeBlock lang="bash" code={decode} />
      <p>
        In the output, <code>explicitDeny</code> says which of the two forms you have, and <code>context</code> holds
        the principal, action, resource and condition values. The caller needs <code>sts:DecodeAuthorizationMessage</code>.
        Paste the string on one line, because a line break makes it invalid.
      </p>

      <H2 id="cloudtrail">Finding the denied call in CloudTrail</H2>
      <p>
        When an application swallows the error, or a tool prints only &ldquo;Access Denied&rdquo;, CloudTrail usually has
        the rest:
      </p>
      <CodeBlock lang="bash" code={cloudtrail} />
      <ul>
        <li>
          Look in the region where the call was made. Calls to IAM are recorded in <code>us-east-1</code>.
        </li>
        <li>
          If you do not know the event name, filter by <code>Username</code> or <code>EventSource</code>. Only one
          attribute is allowed per lookup.
        </li>
        <li>
          Event history covers{" "}
          <A href="https://docs.aws.amazon.com/awscloudtrail/latest/userguide/view-cloudtrail-events.html">
            the last 90 days of management events
          </A>
          . Data events, such as <code>s3:GetObject</code>, are not in it and are logged only if you set up a trail or
          event data store for them.
        </li>
        <li>
          A <code>vpcEndpointId</code> in the event tells you the request went through an endpoint, so its policy applies.
        </li>
      </ul>

      <H2 id="common-causes">Common causes when the policy looks right</H2>
      <H3>The ARN has the wrong form</H3>
      <p>
        In S3, a bucket and its objects are different resources. <code>s3:ListBucket</code> is checked against{" "}
        <code>arn:aws:s3:::shop-reports</code>, and <code>s3:GetObject</code> and <code>s3:PutObject</code> against{" "}
        <code>arn:aws:s3:::shop-reports/*</code>. A statement with only one of the two forms leaves the other actions denied:
      </p>
      <CodeBlock lang="json" code={s3Policy} />
      <H3>The region or account is different</H3>
      <p>
        Compare the ARN in the message with the one in your policy, character by character. A policy written for{" "}
        <code>us-east-1</code> does not match a secret in <code>eu-west-1</code>, and a staging account ID copied into
        production matches nothing.
      </p>
      <H3>The KMS permission is missing</H3>
      <p>
        Reading an S3 object encrypted with a KMS key you manage needs <code>kms:Decrypt</code> on the key as well as{" "}
        <code>s3:GetObject</code>. Uploading needs <code>kms:GenerateDataKey</code>. The{" "}
        <A href="https://docs.aws.amazon.com/kms/latest/developerguide/key-policy-default.html">key policy</A> has a say too:
        unless it lets the account use IAM policies, an Allow in IAM has no effect on that key. For a key in another
        account, both the key policy and the caller&apos;s policy must allow it.
      </p>
      <H3>A condition is not met</H3>
      <p>
        A statement whose <code>Condition</code> does not match counts as if it were not there. Two that surprise people, both
        in the{" "}
        <A href="https://docs.aws.amazon.com/IAM/latest/UserGuide/reference_policies_condition-keys.html">
          global condition key reference
        </A>
        : <code>aws:SourceIp</code> is not in the request when it comes through a VPC endpoint, and{" "}
        <code>aws:RequestedRegion</code> is always <code>us-east-1</code> for IAM, so a rule that denies every other region
        blocks IAM too.
      </p>
      <H3>The object does not exist</H3>
      <p>
        If you ask S3 for a missing object and do not have <code>s3:ListBucket</code>, you get a 403, not a 404. Check the key
        for a typo before changing the policy.
      </p>

      <H2 id="simulator">Testing the fix before you deploy it</H2>
      <p>
        Read the policy first. The <A href="/tools/iam-policy-explainer">IAM policy explainer</A> puts each statement of a
        policy in plain English, lists the actions a wildcard covers, and points out misspelt actions, object actions on a
        bucket-only ARN and well-known privilege-escalation paths. It reads one document at a time and does not evaluate it
        against your other policies.
      </p>
      <p>For the combined result of everything attached to a role, use the IAM policy simulator:</p>
      <CodeBlock lang="bash" code={simulate} />
      <p>
        The decision is <code>allowed</code>, <code>implicitDeny</code> or <code>explicitDeny</code>. Test one resource at a
        time: with several, the result is now a single decision, the most restrictive one. The{" "}
        <A href="https://docs.aws.amazon.com/IAM/latest/UserGuide/access_policies_testing-policies.html">
          simulator&apos;s documentation
        </A>{" "}
        also lists its limits. It covers identity policies, boundaries and SCPs, but not RCPs, and results can differ for VPC
        endpoint policies and role chaining. It does not know your real condition values, so pass them with{" "}
        <code>--context-entries</code>.
      </p>
      <p>
        Whatever you add, copy the action and the ARN from the message. <code>{`"Action": "*"`}</code> on{" "}
        <code>{`"Resource": "*"`}</code> gets rid of the error and leaves an administrator behind.
      </p>

      <H2 id="less-detail">When the message says less</H2>
      <p>AWS notes that some services do not use the full format. These are the cases to recognise:</p>
      <ul>
        <li>
          <strong>S3 across organizations.</strong>{" "}
          <A href="https://docs.aws.amazon.com/AmazonS3/latest/userguide/troubleshoot-403-errors.html">
            Amazon S3
          </A>{" "}
          gives the reason only when the caller and the bucket are in the same account or the same organization. Otherwise you
          get a plain <code>Access Denied</code>. Directory buckets always return the plain form.
        </li>
        <li>
          <strong>S3 settings that are not IAM policies.</strong> Block Public Access, object ownership with ACLs and
          Requester Pays can all cause a 403.
        </li>
        <li>
          <strong>EC2.</strong> Look for the encoded message, and decode it.
        </li>
        <li>
          <strong>VPC endpoints owned by another account.</strong> A denial by the endpoint policy may not appear in your
          CloudTrail at all.
        </li>
      </ul>
      <p>
        In these cases, work through the two tables above from the top: identity policy, resource policy, boundary,
        session policy, SCP and RCP, endpoint policy. If the caller is in another account, ask the owner of the resource
        to look at their side, because you cannot see their policies from yours. If these errors
        come up every week, the roles probably need a redesign and not one more Allow, which is the kind of work I do as an{" "}
        <A href="/hire/cloud-engineer">AWS cloud engineer</A>.
      </p>
    </Prose>
  );
}
