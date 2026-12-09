/**
 * Builds the IAM trust policy that lets GitHub Actions assume an AWS role through OIDC.
 * The subject formats follow GitHub's documentation for the `sub` claim.
 */

export type SubjectKind = "branch" | "tag" | "environment" | "pull_request" | "any";

export interface TrustSubject {
  kind: SubjectKind;
  /** Branch name, tag pattern or environment name. Ignored for pull_request and any. */
  value: string;
}

export interface TrustInput {
  accountId: string;
  owner: string;
  repo: string;
  subjects: TrustSubject[];
  roleName: string;
  /** Numeric GitHub IDs. With both, subjects use the immutable form repo:OWNER@OWNER_ID/REPO@REPO_ID:... */
  ownerId?: string;
  repoId?: string;
  /** With IDs, also accept the name-only form, for the switch from one form to the other. */
  keepNameForm?: boolean;
  /** Region for the example workflow. Defaults to us-east-1. */
  region?: string;
}

export interface TrustIds {
  ownerId: string;
  /** Empty when repo is "*". */
  repoId: string;
}

export interface TrustResult {
  policyJson: string;
  terraform: string;
  cli: string;
  workflow: string;
  subjects: string[];
  warnings: string[];
  /** Advice that is not a risk in the policy itself. */
  notes: string[];
}

export const PROVIDER_HOST = "token.actions.githubusercontent.com";

const ACCOUNT_RE = /^\d{12}$/;
const OWNER_RE = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;
const REPO_RE = /^[A-Za-z0-9._-]{1,100}$|^\*$/;
const ROLE_RE = /^[\w+=,.@-]{1,64}$/;
const ID_RE = /^\d{1,20}$/;
const REGION_RE = /^[a-z]{2}(-[a-z]+)+-\d{1,2}$/;

/** "refs/heads/main" and "main" name the same branch; the same goes for refs/tags/. */
const stripPrefix = (value: string, prefix: string) => (value.startsWith(prefix) ? value.slice(prefix.length) : value);

/** The `sub` claim GitHub puts in the token for one kind of run. */
export function subjectFor(owner: string, repo: string, subject: TrustSubject, ids?: TrustIds): string {
  const base = ids
    ? `repo:${owner}@${ids.ownerId}/${repo === "*" ? "*" : `${repo}@${ids.repoId}`}`
    : `repo:${owner}/${repo}`;
  switch (subject.kind) {
    case "branch":
      return `${base}:ref:refs/heads/${stripPrefix(subject.value, "refs/heads/")}`;
    case "tag":
      return `${base}:ref:refs/tags/${stripPrefix(subject.value, "refs/tags/")}`;
    case "environment":
      return `${base}:environment:${subject.value}`;
    case "pull_request":
      return `${base}:pull_request`;
    case "any":
      return `${base}:*`;
  }
}

export function buildTrust(input: TrustInput): { error: string } | TrustResult {
  const accountId = input.accountId.trim();
  const owner = input.owner.trim();
  const repo = input.repo.trim();
  const roleName = input.roleName.trim();

  if (!ACCOUNT_RE.test(accountId)) return { error: "The AWS account ID is 12 digits." };
  if (!OWNER_RE.test(owner)) return { error: "Enter the GitHub user or organisation name, for example acme." };
  if (!REPO_RE.test(repo)) return { error: "Enter the repository name, or * for every repository the owner has." };
  if (!ROLE_RE.test(roleName)) return { error: "Role names use letters, numbers and +=,.@_- and are at most 64 characters." };

  const ownerId = (input.ownerId ?? "").trim();
  const repoId = (input.repoId ?? "").trim();
  if ((ownerId !== "" && !ID_RE.test(ownerId)) || (repoId !== "" && !ID_RE.test(repoId)))
    return { error: "GitHub owner and repository IDs are numbers only." };
  if (repo === "*" && repoId !== "") return { error: "With repository *, leave the repository ID empty." };
  if (repo !== "*" && (ownerId === "") !== (repoId === ""))
    return { error: "Enter both the owner ID and the repository ID, or neither." };
  const ids: TrustIds | undefined = ownerId !== "" ? { ownerId, repoId } : undefined;

  const region = (input.region ?? "").trim() || "us-east-1";
  if (!REGION_RE.test(region)) return { error: "Enter an AWS region such as eu-west-2." };

  const needsValue = input.subjects.filter((s) => s.kind === "branch" || s.kind === "tag" || s.kind === "environment");
  if (needsValue.some((s) => s.value.trim() === "")) return { error: "Fill in every branch, tag or environment name." };
  if (input.subjects.length === 0) return { error: "Add at least one kind of run that may assume the role." };

  const trimmed = input.subjects.map((s) => ({ kind: s.kind, value: s.value.trim() }));
  const keepNames = ids !== undefined && input.keepNameForm === true;
  const subjects = [
    ...new Set([
      ...trimmed.map((s) => subjectFor(owner, repo, s, ids)),
      ...(keepNames ? trimmed.map((s) => subjectFor(owner, repo, s)) : []),
    ]),
  ];
  const wildcard = subjects.some((s) => s.includes("*"));
  const subOperator = wildcard ? "StringLike" : "StringEquals";
  const providerArn = `arn:aws:iam::${accountId}:oidc-provider/${PROVIDER_HOST}`;

  const subValue = subjects.length === 1 ? subjects[0] : subjects;
  // aud and sub share one StringEquals block when no wildcard is needed; a duplicate key would drop one.
  const condition: Record<string, Record<string, string | string[]>> = wildcard
    ? { StringEquals: { [`${PROVIDER_HOST}:aud`]: "sts.amazonaws.com" }, StringLike: { [`${PROVIDER_HOST}:sub`]: subValue } }
    : { StringEquals: { [`${PROVIDER_HOST}:aud`]: "sts.amazonaws.com", [`${PROVIDER_HOST}:sub`]: subValue } };

  const policy = {
    Version: "2012-10-17",
    Statement: [
      {
        Effect: "Allow",
        Principal: { Federated: providerArn },
        Action: "sts:AssumeRoleWithWebIdentity",
        Condition: condition,
      },
    ],
  };
  const policyJson = JSON.stringify(policy, null, 2);

  const warnings: string[] = [];
  if (repo === "*")
    warnings.push("Every repository under this owner can assume the role, including ones created later.");
  if (input.subjects.some((s) => s.kind === "any"))
    warnings.push("A :* subject lets pull request runs assume the role too. For a role that can deploy, list branches or environments instead.");
  if (input.subjects.some((s) => s.kind === "pull_request"))
    warnings.push("Pull request runs can assume this role. Keep its permissions read-only, because anyone who can open a pull request controls that code.");
  if (input.subjects.some((s) => (s.kind === "branch" || s.kind === "tag") && s.value.includes("*")))
    warnings.push("A wildcard branch or tag matches names anyone with push access can create. Protect those branches or tags in GitHub.");
  if (keepNames)
    warnings.push(
      "Remove the name-only subjects once your runs send the form with IDs: they trust the repository by name, which is what the IDs are there to stop.",
    );

  const notes: string[] = [];
  if (!trimmed.some((s) => s.kind === "environment" || s.kind === "any"))
    notes.push(
      "A job that sets environment: sends the environment subject (…:environment:NAME), not the branch, so this policy rejects it with \"Not authorized to perform sts:AssumeRoleWithWebIdentity\". Add that environment as a subject if your deploy job uses one.",
    );

  const tfValues = subjects.map((s) => `"${s}"`).join(",\n        ");
  const terraform = `resource "aws_iam_openid_connect_provider" "github" {
  url            = "https://${PROVIDER_HOST}"
  client_id_list = ["sts.amazonaws.com"]
}

data "aws_iam_policy_document" "github_assume" {
  statement {
    actions = ["sts:AssumeRoleWithWebIdentity"]

    principals {
      type        = "Federated"
      identifiers = [aws_iam_openid_connect_provider.github.arn]
    }

    condition {
      test     = "StringEquals"
      variable = "${PROVIDER_HOST}:aud"
      values   = ["sts.amazonaws.com"]
    }

    condition {
      test     = "${subOperator}"
      variable = "${PROVIDER_HOST}:sub"
      values = [
        ${tfValues}
      ]
    }
  }
}

resource "aws_iam_role" "github_actions" {
  name               = "${roleName}"
  assume_role_policy = data.aws_iam_policy_document.github_assume.json
}
`;

  const cli = `# Once per account: register GitHub as an identity provider
aws iam create-open-id-connect-provider \\
  --url https://${PROVIDER_HOST} \\
  --client-id-list sts.amazonaws.com

# Save the policy above as trust-policy.json, then:
aws iam create-role \\
  --role-name ${roleName} \\
  --assume-role-policy-document file://trust-policy.json
`;

  // The trigger matches the runs the policy allows. A job with an environment sends the environment
  // subject whatever triggered it, so an environment-only policy is run by hand.
  const quoted = (list: string[]) => `[${[...new Set(list)].map((v) => JSON.stringify(v)).join(", ")}]`;
  const branches = trimmed.filter((s) => s.kind === "branch").map((s) => stripPrefix(s.value, "refs/heads/"));
  const tags = trimmed.filter((s) => s.kind === "tag").map((s) => stripPrefix(s.value, "refs/tags/"));
  const on: string[] = [];
  if (trimmed.some((s) => s.kind === "any")) on.push("  push:");
  else if (branches.length > 0 || tags.length > 0)
    on.push(
      "  push:",
      ...(branches.length > 0 ? [`    branches: ${quoted(branches)}`] : []),
      ...(tags.length > 0 ? [`    tags: ${quoted(tags)}`] : []),
    );
  if (trimmed.some((s) => s.kind === "pull_request")) on.push("  pull_request:");
  if (on.length === 0) on.push("  workflow_dispatch:");

  const environment = trimmed.find((s) => s.kind === "environment")?.value;
  const workflow = `on:
${on.join("\n")}

permissions:
  id-token: write   # lets the job request the OIDC token
  contents: read

jobs:
  deploy:
    runs-on: ubuntu-latest${environment ? `\n    environment: ${environment}` : ""}
    steps:
      - uses: actions/checkout@v4
      - uses: aws-actions/configure-aws-credentials@v6
        with:
          role-to-assume: arn:aws:iam::${accountId}:role/${roleName}
          aws-region: ${region}
      - run: aws sts get-caller-identity
`;

  return { policyJson, terraform, cli, workflow, subjects, warnings, notes };
}
