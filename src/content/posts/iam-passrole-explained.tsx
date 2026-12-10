// Sources checked on 2026-12-10: IAM User Guide ("Grant a user permissions to pass a role to an AWS service",
// "Troubleshoot IAM roles", IAM condition keys, Access Analyzer policy check reference, policy simulator,
// permissions boundaries), AWS Organizations SCP guide, Lambda, ECS and CloudFormation guides, STS API reference,
// Rhino Security Labs' privilege escalation methods and the pathfinding.cloud path library.
import type { PostMeta } from "@/lib/posts";
import CodeBlock from "@/components/site/CodeBlock";
import { A, Callout, DataTable, H2, Prose, type Heading } from "@/components/blog/Prose";

export const meta: PostMeta = {
  slug: "iam-passrole-explained",
  title: "iam:PassRole explained: the AccessDenied error, the fix, and why it is a privilege-escalation risk",
  description:
    "What iam:PassRole is, how to fix \"is not authorized to perform: iam:PassRole on resource\", how to scope it with iam:PassedToService, and why PassRole plus Lambda, EC2, ECS or CloudFormation access can lead to admin.",
  date: "2026-12-10",
  tags: ["AWS", "IAM", "Security"],
  readingMinutes: 10,
  service: "aws-cloud-infrastructure",
  cta: "Not sure which of your users and pipelines can pass which roles? I can review your IAM policies and scope PassRole to what each job actually needs.",
  summary:
    "iam:PassRole is a permission, not an API call: AWS checks it when you hand a role to a service, such as an execution role to a Lambda function. To fix the error, allow iam:PassRole on the exact role ARN for the principal named in it, limited with iam:PassedToService. Never allow it on Resource \"*\": with lambda:CreateFunction or ec2:RunInstances, it lets the holder act as any role that trusts the service.",
  faqs: [
    {
      q: "What does \"is not authorized to perform: iam:PassRole on resource\" mean?",
      a: "The principal named after User: tried to give the role named after resource: to an AWS service, and none of its policies allow iam:PassRole on that role. Add an Allow for iam:PassRole on that role ARN to that principal, ideally with an iam:PassedToService condition for the service that uses the role.",
    },
    {
      q: "Is iam:PassRole an API call?",
      a: "No. It is a permission that AWS checks when another call, such as lambda:CreateFunction or ec2:RunInstances, names a role. Because it is not an API call, CloudTrail logs no PassRole event; you find passed roles in the log of the call that created or changed the resource.",
    },
    {
      q: "What is the difference between iam:PassRole and a role's trust policy?",
      a: "iam:PassRole is checked on the person or pipeline that hands the role over. The trust policy is on the role itself and says which service may assume it, for example lambda.amazonaws.com. You need both: PassRole lets you assign the role, and the trust policy lets the service use it.",
    },
    {
      q: "Why is iam:PassRole on Resource \"*\" dangerous?",
      a: "Together with an action that starts code or infrastructure, such as lambda:CreateFunction with lambda:InvokeFunction, ec2:RunInstances or cloudformation:CreateStack, it lets the holder attach any role that trusts that service, including an administrator role, and then act with that role's permissions.",
    },
  ],
};

export const headings: Heading[] = [
  { id: "what-it-is", title: "What iam:PassRole is" },
  { id: "the-error", title: "Reading the error" },
  { id: "the-fix", title: "The fix: allow PassRole on that role, for that service" },
  { id: "trust-policy", title: "The other half: the role's trust policy" },
  { id: "resource-star", title: "The common mistake: Resource \"*\"" },
  { id: "escalation", title: "Why PassRole is a privilege-escalation path" },
  { id: "prevention", title: "Closing the path" },
  { id: "finding-it", title: "Finding who can pass which roles" },
];

const docError = `
ClientError: An error occurred (AccessDenied) when calling the PutLifecycleHook operation:
User: arn:aws:sts::111122223333:assumed-role/Testrole/Diego is not authorized to perform:
iam:PassRole on resource: arn:aws:iam::111122223333:role/aws-service-role/autoscaling.amazonaws.com/AWSServiceRoleForAutoScaling
`;

const decode = `
aws sts decode-authorization-message \\
  --encoded-message "<the encoded message from the error>" \\
  --query DecodedMessage --output text | jq .
`;

const scopedPolicy = `
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Sid": "PassOnlyTheOrdersExecutionRoleToLambda",
      "Effect": "Allow",
      "Action": "iam:PassRole",
      "Resource": "arn:aws:iam::111122223333:role/orders-api-lambda",
      "Condition": {
        "StringEquals": { "iam:PassedToService": "lambda.amazonaws.com" }
      }
    },
    {
      "Sid": "ReadRoleDetails",
      "Effect": "Allow",
      "Action": "iam:GetRole",
      "Resource": "arn:aws:iam::111122223333:role/orders-api-lambda"
    }
  ]
}
`;

const ec2Policy = `
{
  "Effect": "Allow",
  "Action": "iam:PassRole",
  "Resource": "*",
  "Condition": {
    "StringEquals": {
      "iam:PassedToService": "ec2.amazonaws.com"
    },
    "ArnLike": {
      "iam:AssociatedResourceARN": [
        "arn:aws:ec2:*:111122223333:instance/*"
      ]
    }
  }
}
`;

const pathPolicy = `
"Resource": "arn:aws:iam::111122223333:role/app/*"
`;

const lambdaTrust = `
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Effect": "Allow",
      "Principal": { "Service": "lambda.amazonaws.com" },
      "Action": "sts:AssumeRole"
    }
  ]
}
`;

const starPolicy = `
{
  "Effect": "Allow",
  "Action": ["iam:PassRole", "lambda:CreateFunction", "lambda:InvokeFunction"],
  "Resource": "*"
}
`;

const scp = `
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Sid": "OnlyPlatformAdminsMayPassAdminRoles",
      "Effect": "Deny",
      "Action": "iam:PassRole",
      "Resource": "arn:aws:iam::*:role/admin/*",
      "Condition": {
        "ArnNotLike": {
          "aws:PrincipalArn": "arn:aws:iam::*:role/platform-admin"
        }
      }
    }
  ]
}
`;

const validate = `
aws accessanalyzer validate-policy \\
  --policy-type IDENTITY_POLICY \\
  --policy-document file://deploy-policy.json \\
  --query 'findings[?findingType==\`SECURITY_WARNING\`].[issueCode,findingDetails]'
`;

const simulate = `
aws iam simulate-principal-policy \\
  --policy-source-arn arn:aws:iam::111122223333:role/ci-deploy \\
  --action-names iam:PassRole \\
  --resource-arns arn:aws:iam::111122223333:role/admin/break-glass \\
  --context-entries "ContextKeyName=iam:PassedToService,ContextKeyValues=lambda.amazonaws.com,ContextKeyType=string" \\
  --query 'EvaluationResults[].[EvalActionName,EvalResourceName,EvalDecision]'
`;

export default function Article() {
  return (
    <Prose>
      <p>
        You run <code>terraform apply</code>, a CloudFormation deploy or a plain <code>aws lambda create-function</code>,
        and it stops with <em>is not authorized to perform: iam:PassRole on resource</em>. The action in the error is
        not the one you called, which is what makes it confusing. This article explains what PassRole is, how to
        read and fix the error without opening a hole, and why a loose PassRole permission is one of the best-known
        ways to escalate privileges in AWS.
      </p>

      <H2 id="what-it-is">What iam:PassRole is</H2>
      <p>
        Many AWS services act on your behalf with an IAM role you give them: an EC2 instance gets an instance
        profile, a Lambda function an execution role, an ECS task a task role, a CloudFormation stack a service
        role, a Glue job its job role. Handing a role over like this is called <em>passing</em> it. The service
        assumes the role later and gets that role&apos;s permissions, not yours.
      </p>
      <p>
        To stop anyone from handing a service a role more powerful than they are, AWS checks that the caller has{" "}
        <code>iam:PassRole</code> on the role, whenever an API call names one. In the{" "}
        <A href="https://docs.aws.amazon.com/IAM/latest/UserGuide/id_roles_use_passrole.html">IAM User Guide</A>
        &apos;s words, PassRole is a permission, not an API call. Two consequences follow:
      </p>
      <ul>
        <li>
          <strong>You never call it.</strong> It is checked as part of another call, such as{" "}
          <code>lambda:CreateFunction</code>, <code>ec2:RunInstances</code> or <code>ecs:RunTask</code>, which is
          why the error mentions an action you did not run.
        </li>
        <li>
          <strong>CloudTrail has no PassRole event.</strong> To see which role was passed to what, read the event of
          the call that created or changed the resource; the <code>CreateFunction</code> event records the role
          given to the function.
        </li>
      </ul>
      <p>
        PassRole only works within one account: you can pass a role to a service in the same AWS account. It is
        also needed when you name a service-linked role explicitly; if you leave the role out and let the service
        use its default service-linked role, it is not.
      </p>

      <H2 id="the-error">Reading the error</H2>
      <p>
        The <A href="https://docs.aws.amazon.com/IAM/latest/UserGuide/troubleshoot_roles.html#troubleshoot_roles_not-auth-passrole">IAM troubleshooting guide</A>{" "}
        shows this example, from creating an Auto Scaling group that names its service-linked role:
      </p>
      <CodeBlock lang="text" code={docError} />
      <p>Every PassRole denial has the same three parts, and each tells you something different:</p>
      <DataTable
        caption="The parts of a PassRole AccessDenied message"
        head={["Part", "What it tells you", "In the example"]}
        rows={[
          ["User:", "The principal that needs the permission", "the Testrole session"],
          ["iam:PassRole", "The permission that was missing", "iam:PassRole"],
          ["on resource:", "The role being passed, as an ARN", "AWSServiceRoleForAutoScaling"],
        ]}
      />
      <p>
        Note who the <code>User</code> is. When a pipeline deploys, it is the pipeline&apos;s role, for example a
        GitHub Actions or CodeBuild role, not your own user and not the role being passed. Permissions go on that
        principal.
      </p>
      <p>
        Some services, EC2 among them, return a short <code>UnauthorizedOperation</code> with an encoded
        authorization message instead of the full text. Decode it with{" "}
        <A href="https://docs.aws.amazon.com/STS/latest/APIReference/API_DecodeAuthorizationMessage.html">
          sts:DecodeAuthorizationMessage
        </A>
        ; the result names the principal, the action, the resource, and whether an explicit Deny caused it:
      </p>
      <CodeBlock lang="bash" code={decode} />

      <H2 id="the-fix">The fix: allow PassRole on that role, for that service</H2>
      <ol>
        <li>Take the principal from <code>User:</code> and find the role or user it belongs to.</li>
        <li>Take the role ARN from <code>on resource:</code>.</li>
        <li>
          Add a statement to that principal&apos;s policy allowing <code>iam:PassRole</code> on exactly that ARN.
        </li>
        <li>
          Limit it to the service that will use the role with <code>iam:PassedToService</code>, whose value is the
          service principal, such as <code>lambda.amazonaws.com</code>, <code>ec2.amazonaws.com</code> or{" "}
          <code>ecs-tasks.amazonaws.com</code>.
        </li>
      </ol>
      <p>A deploy role that creates one Lambda function needs this and no more:</p>
      <CodeBlock lang="json" title="deploy role: pass one role, to Lambda only" code={scopedPolicy} />
      <p>
        AWS suggests pairing <code>iam:GetRole</code> with <code>iam:PassRole</code> so the caller can read the
        role&apos;s details. If a job passes several roles, list each ARN, or put
        the roles under an IAM path and allow the path:
      </p>
      <CodeBlock lang="json" code={pathPolicy} />
      <p>
        A second condition key,{" "}
        <A href="https://docs.aws.amazon.com/IAM/latest/UserGuide/reference_policies_iam-condition-keys.html#ck_AssociatedResourceArn">
          iam:AssociatedResourceArn
        </A>
        , limits which resource the role may be attached to. AWS&apos;s own example lets a principal pass roles to
        EC2 for instances in one account, and nothing else:
      </p>
      <CodeBlock lang="json" code={ec2Policy} />
      <p>
        Even here, think about which roles that <code>{`"Resource": "*"`}</code> covers: every role in the account that
        trusts EC2. Scope the resource as well where you can.
      </p>
      <Callout title="Limits of these conditions">
        <p>
          Tag conditions: the IAM User Guide warns against controlling PassRole with the role&apos;s tags and a{" "}
          <code>ResourceTag</code> condition, because the results are not reliable. And{" "}
          <code>iam:PassedToService</code> only names the final service that assumes the role. If one service hands
          the role on to another, the condition must name the last one. AWS also notes that some services do not
          support this key, so check the service&apos;s documentation before relying on it.
        </p>
      </Callout>

      <H2 id="trust-policy">The other half: the role&apos;s trust policy</H2>
      <p>
        PassRole decides whether you may hand the role over. The role&apos;s trust policy decides whether the
        service may take it. They are separate checks on separate policies, and you need both. The{" "}
        <A href="https://docs.aws.amazon.com/lambda/latest/dg/lambda-intro-execution-role.html">Lambda guide</A>{" "}
        requires the execution role to trust the Lambda service principal:
      </p>
      <CodeBlock lang="json" title="trust policy on the execution role" code={lambdaTrust} />
      <p>
        If PassRole is allowed but the trust policy names another service, the call fails differently: Lambda, for
        example, reports that the role cannot be assumed by Lambda.
        The principal is <code>ecs-tasks.amazonaws.com</code> for ECS task roles,{" "}
        <code>ec2.amazonaws.com</code> for instance profiles and <code>cloudformation.amazonaws.com</code> for stack
        service roles. The{" "}
        <A href="https://docs.aws.amazon.com/AmazonECS/latest/developerguide/task-iam-roles.html">ECS guide</A>{" "}
        also recommends <code>aws:SourceAccount</code> or <code>aws:SourceArn</code> conditions in the trust policy
        against the confused deputy problem.
      </p>
      <p>
        If you set these trusts up for GitHub Actions too, the{" "}
        <A href="/tools/github-oidc-trust-policy">GitHub OIDC trust policy generator</A> writes the trust side for
        the pipeline role, and the PassRole statement above goes in that role&apos;s permissions.
      </p>

      <H2 id="resource-star">The common mistake: Resource &quot;*&quot;</H2>
      <p>
        When the error appears in the middle of a deploy, the quickest edit is to allow{" "}
        <code>iam:PassRole</code> on <code>*</code>. It works, and it lets the principal pass every role in the
        account, to every service. IAM Access Analyzer treats this as a security warning:{" "}
        <A href="https://docs.aws.amazon.com/IAM/latest/UserGuide/access-analyzer-reference-policy-checks.html">
          <code>PASS_ROLE_WITH_STAR_IN_RESOURCE</code>
        </A>
        , with related warnings for PassRole reached through <code>NotResource</code>, <code>NotAction</code> or a
        wildcard action. Its recommendation is the one above: name the role ARNs, or at least add{" "}
        <code>iam:PassedToService</code>.
      </p>
      <p>
        <code>{`Action: "*"`}</code> and <code>{`Action: "iam:*"`}</code> include PassRole too, so a policy can grant it
        without ever spelling it out.
      </p>

      <H2 id="escalation">Why PassRole is a privilege-escalation path</H2>
      <p>
        A service that receives a role acts with the role&apos;s permissions, whatever the caller&apos;s own
        permissions are. So if you can create something that runs code and pass it a role, you can do whatever
        that role can do. Take this policy:
      </p>
      <CodeBlock lang="json" code={starPolicy} />
      <p>
        It looks like &ldquo;may deploy Lambda functions&rdquo;. In practice, its holder can create a function
        whose execution role is any role that trusts Lambda, including one with administrator access, write code
        that does what that role allows, and invoke it. Rhino Security Labs listed this and similar combinations
        in{" "}
        <A href="https://rhinosecuritylabs.com/aws/aws-privilege-escalation-methods-mitigation/">
          AWS IAM Privilege Escalation: Methods and Mitigation
        </A>
        , and Datadog&apos;s <A href="https://pathfinding.cloud/paths/">pathfinding.cloud</A> catalogues them with
        IDs:
      </p>
      <DataTable
        caption="Well-known PassRole privilege-escalation combinations"
        head={["Pass a role to", "With", "Reference"]}
        rows={[
          ["EC2", "ec2:RunInstances", "Rhino #3, ec2-001"],
          ["Lambda", "lambda:CreateFunction + lambda:InvokeFunction", "Rhino #15, lambda-001"],
          ["Lambda", "lambda:CreateFunction + lambda:CreateEventSourceMapping", "Rhino #16, lambda-002"],
          ["Glue", "glue:CreateDevEndpoint", "Rhino #18, glue-001"],
          ["CloudFormation", "cloudformation:CreateStack", "Rhino #20, cloudformation-001"],
          ["Data Pipeline", "datapipeline:CreatePipeline + PutPipelineDefinition", "Rhino #21, datapipeline-001"],
          ["ECS", "ecs:RegisterTaskDefinition + ecs:RunTask", "ecs-004"],
          ["CodeBuild", "codebuild:CreateProject + codebuild:StartBuild", "codebuild-001"],
          ["SageMaker", "sagemaker:CreateNotebookInstance", "sagemaker-001"],
        ]}
      />
      <p>
        The EC2 case works because an instance&apos;s applications get the role&apos;s temporary credentials from
        instance metadata; anyone who can log in to, or run user data on, the new instance can read them. The
        CloudFormation case works because a stack with a service role creates its resources with that role, so a
        template can create, for example, an administrator user.
      </p>
      <p>
        The <A href="https://docs.aws.amazon.com/AWSCloudFormation/latest/UserGuide/using-iam-servicerole.html">
          CloudFormation guide
        </A>{" "}
        adds a twist: once a stack has a service role, anyone allowed to update that stack uses the role, whether or
        not they have <code>iam:PassRole</code>. Treat <code>cloudformation:UpdateStack</code> on such stacks with
        the same care.
      </p>
      <p>
        How far an attacker gets depends on the roles that exist. pathfinding.cloud&apos;s entry for lambda-001
        notes that full administrator access needs an administrator role that trusts Lambda; a weaker role still
        gives a foothold and possibly a next hop.
      </p>

      <H2 id="prevention">Closing the path</H2>
      <ul>
        <li>
          <strong>Scope Resource to role ARNs or a path.</strong> This is the main control. Rhino&apos;s central
          advice is to use the <code>Resource</code> element fully, and pathfinding.cloud recommends scoping
          PassRole to specific roles and services.
        </li>
        <li>
          <strong>Add iam:PassedToService.</strong> A role meant for ECS tasks then cannot be passed to Lambda or
          EC2, even by a principal allowed to pass it.
        </li>
        <li>
          <strong>Keep service roles small.</strong> An execution role with administrator access turns every
          PassRole mistake into an account takeover. Give each function, task and stack a role with only what it
          needs.
        </li>
        <li>
          <strong>Cap the roles people can create.</strong> If principals may create roles, require a{" "}
          <A href="https://docs.aws.amazon.com/IAM/latest/UserGuide/access_policies_boundaries.html">
            permissions boundary
          </A>{" "}
          on them with the <code>iam:PermissionsBoundary</code> condition on <code>iam:CreateRole</code>. A boundary
          sets the maximum permissions a role can have, so whatever they pass afterwards stays inside it. Deny them
          the ability to change or remove the boundary, as the IAM guide&apos;s delegation example does for users.
        </li>
        <li>
          <strong>Guard admin roles with an SCP.</strong> In AWS Organizations, a{" "}
          <A href="https://docs.aws.amazon.com/organizations/latest/userguide/orgs_manage_policies_scps.html">
            service control policy
          </A>{" "}
          can deny passing your most powerful roles to everyone except the principals that should. An SCP Deny
          applies to every user and role in the member accounts, including the root user, though not to the
          management account or to service-linked roles.
        </li>
      </ul>
      <CodeBlock lang="json" title="SCP: only the platform admin role may pass roles under /admin/" code={scp} />
      <p>Test an SCP on one account or OU before attaching it widely; AWS recommends exactly that.</p>

      <H2 id="finding-it">Finding who can pass which roles</H2>
      <p>
        <strong>Validate policies with IAM Access Analyzer.</strong> The IAM console runs{" "}
        <A href="https://docs.aws.amazon.com/IAM/latest/UserGuide/access-analyzer-policy-validation.html">
          policy validation
        </A>{" "}
        as you edit a managed or inline policy, and the <code>PASS_ROLE_*</code> checks appear under Security. To
        check policy files in a repository or pipeline, use the CLI:
      </p>
      <CodeBlock lang="bash" code={validate} />
      <p>
        <strong>Ask the policy simulator a precise question.</strong> The{" "}
        <A href="https://docs.aws.amazon.com/IAM/latest/UserGuide/access_policies_testing-policies.html">
          IAM policy simulator
        </A>{" "}
        evaluates a principal&apos;s policies, a permissions boundary and the SCPs that apply, without making a
        real request. You supply the values of condition keys such as <code>iam:PassedToService</code>:
      </p>
      <CodeBlock lang="bash" code={simulate} />
      <p>
        An <code>allowed</code> result for an administrator role means the deploy role can become that
        administrator, given one of the actions in the table above. Results can differ from live behaviour in some
        advanced setups, so confirm important answers for real.
      </p>
      <p>
        <strong>Check combinations, not single actions.</strong> PassRole on its own is harmless; the risk is
        PassRole next to something that runs code. The free{" "}
        <A href="/tools/iam-policy-explainer">IAM policy explainer</A> looks for those combinations in a policy you
        paste: PassRole with <code>lambda:CreateFunction</code>, <code>ec2:RunInstances</code>,{" "}
        <code>cloudformation:CreateStack</code>, ECS, Glue, CodeBuild, SageMaker and Data Pipeline actions. It
        reports a path when PassRole is allowed on every role (<code>*</code>, <code>role/*</code> or{" "}
        <code>NotResource</code>), treats a name prefix such as <code>role/app-*</code> as a deliberate scope, and
        reads <code>iam:PassedToService</code>: a condition that names only other services closes the path. It
        runs in your browser and checks one policy at a time, so it complements Access Analyzer rather than
        replacing it.
      </p>
    </Prose>
  );
}
