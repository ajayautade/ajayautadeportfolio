/**
 * Well-known IAM privilege-escalation paths, checked against the Allow statements of one policy.
 *
 * Sources:
 * - Rhino Security Labs, "AWS IAM Privilege Escalation – Methods and Mitigation" (Spencer Gietzen,
 *   2018), methods 1-21: https://rhinosecuritylabs.com/aws/aws-privilege-escalation-methods-mitigation/
 * - pathfinding.cloud, Datadog Security Labs' library of IAM privilege-escalation paths, cited by
 *   path ID (iam-001, lambda-001, ...): https://pathfinding.cloud/paths/ and
 *   https://github.com/DataDog/pathfinding.cloud/tree/main/data/paths/aws
 *
 * A path is reported only when every action it needs is allowed, by Action or by NotAction, and
 * the action that picks the target (the role passed, the user changed, the policy rewritten) is
 * allowed on a broad resource: "*", NotResource, or an ARN whose resource name is a bare "*"
 * (role/*, function:*, or a wildcard type as well). A name prefix such as role/app-* counts as a
 * deliberate scope and is not reported. A Deny with no condition on Resource "*" that covers one
 * of the actions closes the path, and the finding says so instead.
 *
 * Statements with a Principal (resource and trust policies) are skipped: these paths are about
 * what an identity policy lets its holder do.
 */
import { actionRegExp, matchesAction } from "./iam-actions";

type Json = string | number | boolean | null | Json[] | { [key: string]: Json };

/** The parts of a statement the checks need, already normalised by the explainer. */
export interface StatementFacts {
  index: number;
  effect: "Allow" | "Deny";
  actions: string[];
  notAction: boolean;
  resources: string[];
  notResource: boolean;
  hasPrincipal: boolean;
  condition?: Json;
}

interface EscalationRule {
  id: string;
  title: string;
  /** Every action the path needs. */
  actions: string[];
  /** The actions that must be allowed on a broad resource; the rest may be allowed on any resource. */
  targets: string[];
  /** For PassRole paths: the service principals the role is passed to (for iam:PassedToService). */
  passedTo?: string[];
  path: string;
  fix: string;
  source: string;
}

const RHINO = "Rhino Security Labs, AWS IAM privilege escalation methods";
const PF = "pathfinding.cloud";

const FIX_IAM = "Scope Resource to the exact users, groups, roles or policies this must manage, or remove the action. A permissions boundary also caps what can be granted.";
const FIX_PASS = 'Scope iam:PassRole to the role ARNs the job needs and add a condition on iam:PassedToService, or remove it.';

const pass = (id: string, title: string, actions: string[], passedTo: string[], path: string, source: string): EscalationRule => ({
  id,
  title,
  actions: ["iam:PassRole", ...actions],
  targets: ["iam:PassRole"],
  passedTo,
  path,
  fix: FIX_PASS,
  source,
});

export const ESCALATION_RULES: EscalationRule[] = [
  {
    id: "iam-001",
    title: "Rewrite a managed policy",
    actions: ["iam:CreatePolicyVersion"],
    targets: ["iam:CreatePolicyVersion"],
    path: "iam:CreatePolicyVersion can publish a new version of a policy already attached to the caller, set as default, granting \"*\".",
    fix: FIX_IAM,
    source: `${RHINO} #1; ${PF} iam-001`,
  },
  {
    id: "set-default-policy-version",
    title: "Switch to an older policy version",
    actions: ["iam:SetDefaultPolicyVersion"],
    targets: ["iam:SetDefaultPolicyVersion"],
    path: "iam:SetDefaultPolicyVersion can make a more permissive, inactive version of an attached policy the live one.",
    fix: FIX_IAM,
    source: `${RHINO} #2`,
  },
  {
    id: "iam-002",
    title: "Create access keys for other users",
    actions: ["iam:CreateAccessKey"],
    targets: ["iam:CreateAccessKey"],
    path: "iam:CreateAccessKey on other users mints working keys for a more privileged user.",
    fix: 'Limit it to the caller\'s own user, for example Resource "arn:aws:iam::*:user/${aws:username}".',
    source: `${RHINO} #4; ${PF} iam-002`,
  },
  {
    id: "iam-004",
    title: "Set a console password for other users",
    actions: ["iam:CreateLoginProfile"],
    targets: ["iam:CreateLoginProfile"],
    path: "iam:CreateLoginProfile gives a console password to a privileged user who has none, then signs in as them.",
    fix: 'Limit it to the caller\'s own user, for example Resource "arn:aws:iam::*:user/${aws:username}".',
    source: `${RHINO} #5; ${PF} iam-004`,
  },
  {
    id: "iam-006",
    title: "Change other users' console passwords",
    actions: ["iam:UpdateLoginProfile"],
    targets: ["iam:UpdateLoginProfile"],
    path: "iam:UpdateLoginProfile resets the console password of a privileged user, then signs in as them.",
    fix: 'Limit it to the caller\'s own user, for example Resource "arn:aws:iam::*:user/${aws:username}".',
    source: `${RHINO} #6; ${PF} iam-006`,
  },
  {
    id: "iam-008",
    title: "Attach any managed policy to a user",
    actions: ["iam:AttachUserPolicy"],
    targets: ["iam:AttachUserPolicy"],
    path: "iam:AttachUserPolicy can attach AdministratorAccess to the caller's own user.",
    fix: FIX_IAM,
    source: `${RHINO} #7; ${PF} iam-008`,
  },
  {
    id: "iam-010",
    title: "Attach any managed policy to a group",
    actions: ["iam:AttachGroupPolicy"],
    targets: ["iam:AttachGroupPolicy"],
    path: "iam:AttachGroupPolicy can attach AdministratorAccess to a group the caller is in.",
    fix: FIX_IAM,
    source: `${RHINO} #8; ${PF} iam-010`,
  },
  {
    id: "iam-009",
    title: "Attach any managed policy to a role",
    actions: ["iam:AttachRolePolicy"],
    targets: ["iam:AttachRolePolicy"],
    path: "iam:AttachRolePolicy can attach AdministratorAccess to the caller's own role or a role it can assume.",
    fix: FIX_IAM,
    source: `${RHINO} #9; ${PF} iam-009`,
  },
  {
    id: "iam-007",
    title: "Write an inline policy on a user",
    actions: ["iam:PutUserPolicy"],
    targets: ["iam:PutUserPolicy"],
    path: "iam:PutUserPolicy can add an inline policy granting \"*\" to the caller's own user.",
    fix: FIX_IAM,
    source: `${RHINO} #10; ${PF} iam-007`,
  },
  {
    id: "iam-011",
    title: "Write an inline policy on a group",
    actions: ["iam:PutGroupPolicy"],
    targets: ["iam:PutGroupPolicy"],
    path: "iam:PutGroupPolicy can add an inline policy granting \"*\" to a group the caller is in.",
    fix: FIX_IAM,
    source: `${RHINO} #11; ${PF} iam-011`,
  },
  {
    id: "iam-005",
    title: "Write an inline policy on a role",
    actions: ["iam:PutRolePolicy"],
    targets: ["iam:PutRolePolicy"],
    path: "iam:PutRolePolicy can add an inline policy granting \"*\" to the caller's own role or a role it can assume.",
    fix: FIX_IAM,
    source: `${RHINO} #12; ${PF} iam-005`,
  },
  {
    id: "iam-013",
    title: "Join a more privileged group",
    actions: ["iam:AddUserToGroup"],
    targets: ["iam:AddUserToGroup"],
    path: "iam:AddUserToGroup can add the caller to an administrators group.",
    fix: FIX_IAM,
    source: `${RHINO} #13; ${PF} iam-013`,
  },
  {
    id: "iam-012",
    title: "Rewrite a role's trust policy",
    actions: ["iam:UpdateAssumeRolePolicy"],
    targets: ["iam:UpdateAssumeRolePolicy"],
    path: "iam:UpdateAssumeRolePolicy can make a privileged role trust the caller, who then assumes it.",
    fix: FIX_IAM,
    source: `${RHINO} #14; ${PF} iam-012`,
  },
  {
    id: "sts-001",
    title: "Assume any role",
    actions: ["sts:AssumeRole"],
    targets: ["sts:AssumeRole"],
    path: "sts:AssumeRole on every role reaches any role whose trust policy trusts this account, including privileged ones.",
    fix: "List the role ARNs the caller needs to assume.",
    source: `${PF} sts-001`,
  },
  pass("ec2-001", "Launch an instance with any role", ["ec2:RunInstances"], ["ec2.amazonaws.com"],
    "iam:PassRole with ec2:RunInstances starts an instance with a privileged instance profile and reads its credentials from instance metadata.",
    `${RHINO} #3; ${PF} ec2-001`),
  pass("ec2-003", "Request a Spot instance with any role", ["ec2:RequestSpotInstances"], ["ec2.amazonaws.com"],
    "iam:PassRole with ec2:RequestSpotInstances does the same as RunInstances through a Spot request.",
    `${PF} ec2-003`),
  pass("lambda-001", "Create and invoke a Lambda function with any role", ["lambda:CreateFunction", "lambda:InvokeFunction"], ["lambda.amazonaws.com"],
    "iam:PassRole with lambda:CreateFunction and lambda:InvokeFunction runs the caller's code as a privileged role.",
    `${RHINO} #15; ${PF} lambda-001`),
  pass("lambda-002", "Create a Lambda function with any role and trigger it from a stream", ["lambda:CreateFunction", "lambda:CreateEventSourceMapping"], ["lambda.amazonaws.com"],
    "iam:PassRole with lambda:CreateFunction and lambda:CreateEventSourceMapping runs the code from a DynamoDB or Kinesis event, no invoke permission needed.",
    `${RHINO} #16; ${PF} lambda-002`),
  pass("lambda-006", "Create a Lambda function with any role and open it to invocation", ["lambda:CreateFunction", "lambda:AddPermission"], ["lambda.amazonaws.com"],
    "iam:PassRole with lambda:CreateFunction and lambda:AddPermission lets the caller allow itself to invoke a function that runs as a privileged role.",
    `${PF} lambda-006`),
  {
    id: "lambda-003",
    title: "Replace the code of any Lambda function",
    actions: ["lambda:UpdateFunctionCode"],
    targets: ["lambda:UpdateFunctionCode"],
    path: "lambda:UpdateFunctionCode on every function swaps in code that runs as that function's role the next time it runs.",
    fix: "Scope it to the functions this principal deploys, by ARN.",
    source: `${RHINO} #17; ${PF} lambda-003`,
  },
  pass("glue-001", "Create a Glue dev endpoint with any role", ["glue:CreateDevEndpoint"], ["glue.amazonaws.com"],
    "iam:PassRole with glue:CreateDevEndpoint creates an SSH-reachable endpoint that runs as a privileged role.",
    `${RHINO} #18; ${PF} glue-001`),
  {
    id: "glue-002",
    title: "Take over any Glue dev endpoint",
    actions: ["glue:UpdateDevEndpoint"],
    targets: ["glue:UpdateDevEndpoint"],
    path: "glue:UpdateDevEndpoint adds the caller's SSH key to an existing endpoint and uses its role.",
    fix: "Scope it to specific dev endpoints, or remove it.",
    source: `${RHINO} #19; ${PF} glue-002`,
  },
  pass("glue-003", "Run a Glue job with any role", ["glue:CreateJob", "glue:StartJobRun"], ["glue.amazonaws.com"],
    "iam:PassRole with glue:CreateJob and glue:StartJobRun runs a script as a privileged role.",
    `${PF} glue-003`),
  pass("cloudformation-001", "Deploy a stack with any role", ["cloudformation:CreateStack"], ["cloudformation.amazonaws.com"],
    "iam:PassRole with cloudformation:CreateStack deploys a template that CloudFormation applies with the passed role, for example creating an admin user.",
    `${RHINO} #20; ${PF} cloudformation-001`),
  {
    id: "cloudformation-002",
    title: "Update any stack that has a service role",
    actions: ["cloudformation:UpdateStack"],
    targets: ["cloudformation:UpdateStack"],
    path: "cloudformation:UpdateStack on every stack changes a stack's template, which runs with that stack's existing service role.",
    fix: "Scope it to the stacks this principal owns, by ARN.",
    source: `${PF} cloudformation-002`,
  },
  pass("datapipeline-001", "Run a Data Pipeline with any role", ["datapipeline:CreatePipeline", "datapipeline:PutPipelineDefinition"], ["datapipeline.amazonaws.com", "elasticmapreduce.amazonaws.com"],
    "iam:PassRole with datapipeline:CreatePipeline and datapipeline:PutPipelineDefinition runs commands as a privileged role.",
    `${RHINO} #21; ${PF} datapipeline-001`),
  pass("ecs-004", "Run an ECS task with any role", ["ecs:RegisterTaskDefinition", "ecs:RunTask"], ["ecs-tasks.amazonaws.com"],
    "iam:PassRole with ecs:RegisterTaskDefinition and ecs:RunTask runs a container whose task role is a privileged role.",
    `${PF} ecs-004`),
  pass("ecs-003", "Start an ECS service with any role", ["ecs:RegisterTaskDefinition", "ecs:CreateService"], ["ecs-tasks.amazonaws.com"],
    "iam:PassRole with ecs:RegisterTaskDefinition and ecs:CreateService runs containers with a privileged task role.",
    `${PF} ecs-003`),
  pass("codebuild-001", "Run a CodeBuild project with any role", ["codebuild:CreateProject", "codebuild:StartBuild"], ["codebuild.amazonaws.com"],
    "iam:PassRole with codebuild:CreateProject and codebuild:StartBuild runs a build script as a privileged role.",
    `${PF} codebuild-001`),
  pass("sagemaker-001", "Create a SageMaker notebook with any role", ["sagemaker:CreateNotebookInstance"], ["sagemaker.amazonaws.com"],
    "iam:PassRole with sagemaker:CreateNotebookInstance opens a Jupyter notebook that runs as a privileged role.",
    `${PF} sagemaker-001`),
  pass("sagemaker-002", "Run a SageMaker training job with any role", ["sagemaker:CreateTrainingJob"], ["sagemaker.amazonaws.com"],
    "iam:PassRole with sagemaker:CreateTrainingJob runs the caller's container as a privileged role.",
    `${PF} sagemaker-002`),
  pass("sagemaker-003", "Run a SageMaker processing job with any role", ["sagemaker:CreateProcessingJob"], ["sagemaker.amazonaws.com"],
    "iam:PassRole with sagemaker:CreateProcessingJob runs the caller's container as a privileged role.",
    `${PF} sagemaker-003`),
  {
    id: "ec2-002",
    title: "Change the user data of any instance",
    actions: ["ec2:ModifyInstanceAttribute", "ec2:StopInstances", "ec2:StartInstances"],
    targets: ["ec2:ModifyInstanceAttribute"],
    path: "Stopping an instance, rewriting its user data and starting it again runs the caller's script with the instance's role.",
    fix: "Scope these to specific instances, or use a condition on resource tags.",
    source: `${PF} ec2-002`,
  },
  {
    id: "ssm-002",
    title: "Run commands on any instance",
    actions: ["ssm:SendCommand"],
    targets: ["ssm:SendCommand"],
    path: "ssm:SendCommand on every instance runs shell commands there, including reading the instance role's credentials.",
    fix: "Scope it to specific instances or documents, or to instances with a given tag.",
    source: `${PF} ssm-002`,
  },
  {
    id: "ssm-001",
    title: "Open a shell on any instance",
    actions: ["ssm:StartSession"],
    targets: ["ssm:StartSession"],
    path: "ssm:StartSession on every instance opens a shell there, with access to the instance role's credentials.",
    fix: "Scope it to specific instances, or to instances with a given tag.",
    source: `${PF} ssm-001`,
  },
];

export interface EscalationFinding {
  id: string;
  severity: "high";
  title: string;
  /** The actions the path needs and the statements that allow each. */
  grants: { action: string; statements: number[] }[];
  path: string;
  fix: string;
  source: string;
  /** True when every statement that allows part of the path has a condition, which may close it. */
  conditional: boolean;
  /** A Deny in the same policy that closes the path. */
  deniedBy?: { action: string; statement: number };
}

/** Whether a statement's Action or NotAction covers the action. */
function covers(s: StatementFacts, action: string): boolean {
  const hit = s.actions.some((p) => matchesAction(p, action));
  return s.notAction ? !hit : hit;
}

const ARN = /^arn:[^:]*:([^:]*):[^:]*:[^:]*:(.*)$/;

/** Whether the statement's resources could include resources of the action's service at all. */
function anyResourceFor(s: StatementFacts, action: string): boolean {
  if (s.notResource) return true;
  const service = action.split(":")[0];
  return s.resources.some((r) => {
    if (r === "*") return true;
    const m = r.match(ARN);
    return !!m && actionRegExp(m[1] || "*").test(service);
  });
}

/** Whether the statement covers every resource of the action's type: "*", NotResource, or role/*, function:* and the like. */
export function broadFor(s: StatementFacts, action: string): boolean {
  if (s.notResource) return true;
  const service = action.split(":")[0];
  return s.resources.some((r) => {
    if (r === "*") return true;
    const m = r.match(ARN);
    if (!m || !actionRegExp(m[1] || "*").test(service)) return false;
    return /^(\*|[\w-]+)([/:]\*)?$/.test(m[2]) && m[2].endsWith("*");
  });
}

const hasCondition = (s: StatementFacts) =>
  !!s.condition && typeof s.condition === "object" && !Array.isArray(s.condition) && Object.keys(s.condition).length > 0;

/**
 * How an iam:PassedToService condition affects passing roles to these services:
 * "none" when the statement has no such condition, "allows" when it names one of them, "blocks" otherwise.
 */
function passedToService(s: StatementFacts, services: string[]): "none" | "allows" | "blocks" {
  if (!hasCondition(s)) return "none";
  let found = false;
  for (const [operator, block] of Object.entries(s.condition as Record<string, Json>)) {
    if (!block || typeof block !== "object" || Array.isArray(block)) continue;
    for (const [key, value] of Object.entries(block)) {
      if (key.toLowerCase() !== "iam:passedtoservice") continue;
      if (/Not/.test(operator) || !/^(StringEquals|StringLike)(IfExists)?$/.test(operator.replace(/^For(Any|All)Values:/, ""))) continue;
      found = true;
      const values = Array.isArray(value) ? value.map(String) : [String(value)];
      if (values.some((v) => services.some((svc) => actionRegExp(v).test(svc)))) return "allows";
    }
  }
  return found ? "blocks" : "none";
}

/** Whether the statement has a condition other than iam:PassedToService (when that one has been read already). */
function otherConditions(s: StatementFacts, ignorePassedTo: boolean): boolean {
  if (!hasCondition(s)) return false;
  return Object.values(s.condition as Record<string, Json>).some(
    (block) =>
      !block ||
      typeof block !== "object" ||
      Array.isArray(block) ||
      Object.keys(block).some((key) => !(ignorePassedTo && key.toLowerCase() === "iam:passedtoservice")),
  );
}

/** Deny statements that close an action everywhere, simply: no condition and Resource "*". */
function deniedBy(statements: StatementFacts[], action: string): number | undefined {
  return statements.find(
    (s) => s.effect === "Deny" && !s.hasPrincipal && !hasCondition(s) && !s.notResource && s.resources.includes("*") && covers(s, action),
  )?.index;
}

export function findEscalations(statements: StatementFacts[]): EscalationFinding[] {
  const allows = statements.filter((s) => s.effect === "Allow" && !s.hasPrincipal);
  // Allow "*" on "*" with no condition is administrator access already; listing every path adds nothing.
  if (allows.some((s) => !s.notAction && s.actions.includes("*") && !s.notResource && s.resources.includes("*") && !hasCondition(s)))
    return [];

  const findings: EscalationFinding[] = [];
  for (const rule of ESCALATION_RULES) {
    const grants: EscalationFinding["grants"] = [];
    let conditional = false;
    for (const action of rule.actions) {
      const target = rule.targets.includes(action);
      const granting = allows.filter((s) => {
        if (!covers(s, action)) return false;
        if (!(target ? broadFor(s, action) : anyResourceFor(s, action))) return false;
        return !(action === "iam:PassRole" && rule.passedTo && passedToService(s, rule.passedTo) === "blocks");
      });
      if (granting.length === 0) break;
      grants.push({ action, statements: granting.map((s) => s.index) });
      // Only an unconditional grant makes the step certain; a PassedToService condition naming this service still allows it.
      if (granting.every((s) => otherConditions(s, action === "iam:PassRole" && !!rule.passedTo))) conditional = true;
    }
    if (grants.length < rule.actions.length) continue;

    const finding: EscalationFinding = {
      id: rule.id,
      severity: "high",
      title: rule.title,
      grants,
      path: rule.path,
      fix: rule.fix,
      source: rule.source,
      conditional,
    };
    for (const action of rule.actions) {
      const deny = deniedBy(statements, action);
      if (deny !== undefined) {
        finding.deniedBy = { action, statement: deny };
        break;
      }
    }
    findings.push(finding);
  }
  return findings;
}
