import { describe, expect, it } from "vitest";
import { explainPolicy } from "./iam-policy";
import { readPolicies } from "./policy-input";

const found = (text: string) => {
  const r = readPolicies(text);
  if ("error" in r) throw new Error(r.error);
  return r;
};
const errorOf = (text: string) => {
  const r = readPolicies(text);
  return "error" in r ? r.error : "";
};
const explained = (text: string, pick?: number) => {
  const r = explainPolicy(text, pick);
  if ("error" in r) throw new Error(r.error);
  return r;
};
const POLICY = { Version: "2012-10-17", Statement: [{ Effect: "Allow", Action: "s3:GetObject", Resource: "arn:aws:s3:::b/*" }] };
const TRUST = { Version: "2012-10-17", Statement: [{ Effect: "Allow", Principal: { Service: "ec2.amazonaws.com" }, Action: "sts:AssumeRole" }] };

describe("plain policies", () => {
  it("reads a policy, a bare statement and a list of statements without naming a source", () => {
    for (const value of [POLICY, POLICY.Statement[0], POLICY.Statement]) {
      const r = explained(JSON.stringify(value));
      expect(r.source).toBeUndefined();
      expect(r.statements).toHaveLength(1);
      expect(r.statements[0].actionList).toEqual(["s3:GetObject"]);
    }
  });
});

describe("AWS CLI output", () => {
  it("unwraps get-policy-version, get-role and get-role-policy", () => {
    expect(explained(JSON.stringify({ PolicyVersion: { Document: POLICY, VersionId: "v1" } })).statements[0].sentence).toContain("Allows S3 GetObject");
    const role = explained(JSON.stringify({ Role: { RoleName: "web", AssumeRolePolicyDocument: TRUST } }));
    expect(role.kind).toBe("trust");
    expect(role.source).toEqual({ from: "the AWS CLI output", labels: ["web: AssumeRolePolicyDocument"], picked: 0 });
    expect(explained(JSON.stringify({ RoleName: "web", PolicyName: "read", PolicyDocument: POLICY })).source?.labels).toEqual(["read: PolicyDocument"]);
  });

  it("unwraps a policy returned as text, plain or percent-encoded", () => {
    expect(explained(JSON.stringify({ Policy: JSON.stringify(POLICY) })).statements).toHaveLength(1);
    expect(explained(JSON.stringify({ Attributes: { QueueArn: "x", Policy: JSON.stringify(POLICY) } })).statements).toHaveLength(1);
    expect(explained(JSON.stringify({ PolicyDocument: encodeURIComponent(JSON.stringify(POLICY)) })).statements).toHaveLength(1);
  });

  it("lists every policy it finds and explains the chosen one", () => {
    const text = JSON.stringify({ Roles: [{ RoleName: "a", AssumeRolePolicyDocument: TRUST }, { RoleName: "b", AssumeRolePolicyDocument: TRUST, RolePolicyList: [{ PolicyName: "p", PolicyDocument: POLICY }] }] });
    expect(explained(text).source?.labels).toEqual(["a: AssumeRolePolicyDocument", "b: AssumeRolePolicyDocument", "p: PolicyDocument"]);
    expect(explained(text, 2).kind).toBe("identity");
    expect(explained(text, 99).source?.picked).toBe(0);
  });

  it("says so when the JSON holds no policy", () => {
    expect(errorOf('{"Buckets":[]}')).toContain("No Statement found");
    expect(errorOf("[1]")).toContain("A policy is a JSON object");
  });
});

describe("CloudFormation", () => {
  const YAML = `Resources:
  DeployRole:
    Type: AWS::IAM::Role
    Properties:
      AssumeRolePolicyDocument:
        Version: "2012-10-17"
        Statement:
          - Effect: Allow
            Principal: { Service: lambda.amazonaws.com }
            Action: sts:AssumeRole
      Policies:
        - PolicyName: assets
          PolicyDocument:
            Version: "2012-10-17"
            Statement:
              - Effect: Allow
                Action: [s3:GetObject, s3:PutObject]
                Resource: !Sub "arn:aws:s3:::\${Assets}/*"
              - Effect: Allow
                Action: s3:ListBucket
                Resource: !GetAtt Assets.Arn
              - Effect: Allow
                Action: sqs:SendMessage
                Resource:
                  - !Join ["", ["arn:", !Ref Queue]]
`;
  it("reads a YAML template, keeping what only CloudFormation can fill in", () => {
    const r = explained(YAML, 1);
    expect(r.source).toEqual({ from: "a CloudFormation template", labels: ["DeployRole: AssumeRolePolicyDocument", "assets: PolicyDocument"], picked: 1 });
    expect(r.statements.map((s) => s.resources).join(" | ")).toContain("${Assets.Arn}");
    expect(found(YAML).policies[1].doc).toMatchObject({ Statement: [{ Resource: "arn:aws:s3:::${Assets}/*" }, { Resource: "${Assets.Arn}" }, { Resource: ["${Join}"] }] });
  });

  it("resolves the long function names in a JSON template", () => {
    const doc = { Resources: { P: { Properties: { PolicyDocument: { Statement: { Effect: "Allow", Action: "s3:*", Resource: [{ "Fn::Sub": "arn:${B}" }, { Ref: "Topic" }, { "Fn::GetAtt": ["B", "Arn"] }, { "Fn::Join": ["", ["arn:", { Ref: "X" }]] }] } } } } } };
    expect(found(JSON.stringify(doc)).policies).toEqual([{ label: "P: PolicyDocument", doc: { Statement: { Effect: "Allow", Action: "s3:*", Resource: ["arn:${B}", "${Topic}", "${B.Arn}", "arn:${X}"] } } }]);
  });

  it("reads a policy written as YAML on its own", () => {
    expect(explained('Version: "2012-10-17"\nStatement:\n  - Effect: Deny\n    Action: s3:*\n    Resource: "*"').statements[0].effect).toBe("Deny");
    expect(explained("- Effect: Allow\n  Action: s3:GetObject\n  Resource: '*'").statements).toHaveLength(1);
  });
});

describe("Terraform", () => {
  it("reads aws_iam_policy_document with principals, conditions, comments and references", () => {
    const text = `# who may assume it
data "aws_iam_policy_document" "trust" {
  statement {
    actions = ["sts:AssumeRoleWithWebIdentity"] // GitHub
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
      values   = ["repo:\${var.org}/\${var.repo}:ref:refs/heads/main"]
    }
  }
}

data "aws_iam_policy_document" "deploy" {
  statement {
    sid         = "NotIam"
    effect      = "Deny"
    not_actions = ["iam:*"]
    resources   = ["\${aws_s3_bucket.b.arn}/*", local.other, var.prod ? "a" : "b"]
  }
  dynamic "statement" {
    for_each = var.extra
    content {
      actions   = statement.value.actions
      resources = [for b in var.buckets : "\${b}/*"]
    }
  }
}`;
    const { policies, from } = found(text);
    expect(from).toBe("Terraform");
    expect(policies).toEqual([
      {
        label: "trust",
        doc: {
          Version: "2012-10-17",
          Statement: [
            {
              Effect: "Allow",
              Action: ["sts:AssumeRoleWithWebIdentity"],
              Principal: { Federated: ["${aws_iam_openid_connect_provider.github.arn}"] },
              Condition: { StringEquals: { "token.actions.githubusercontent.com:aud": ["sts.amazonaws.com"], "token.actions.githubusercontent.com:sub": ["repo:${var.org}/${var.repo}:ref:refs/heads/main"] } },
            },
          ],
        },
      },
      {
        label: "deploy",
        doc: {
          Version: "2012-10-17",
          Statement: [
            { Effect: "Deny", Sid: "NotIam", NotAction: ["iam:*"], Resource: ["${aws_s3_bucket.b.arn}/*", "${local.other}", '${var.prod ? "a" : "b"}'] },
            { Effect: "Allow", Action: "${statement.value.actions}", Resource: '${[for b in var.buckets : "${b}/*"]}' },
          ],
        },
      },
    ]);
    expect(explained(text).kind).toBe("trust");
  });

  it("reads jsonencode and heredoc policies and names the resource", () => {
    const text = `resource "aws_iam_role_policy" "app" {
  name = "app"
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect   = "Allow"
      Action   = ["sqs:SendMessage", "sqs:ReceiveMessage"]
      Resource = aws_sqs_queue.q.arn
    }]
  })
}
resource "aws_s3_bucket_policy" "b" {
  policy = <<EOF
{ "Version": "2012-10-17", "Statement": [{ "Effect": "Allow", "Principal": "*", "Action": "s3:GetObject", "Resource": "arn:aws:s3:::b/*" }] }
EOF
}`;
    const { policies } = found(text);
    expect(policies.map((p) => p.label)).toEqual(["app: policy", "b: policy"]);
    expect(policies[0].doc).toMatchObject({ Statement: [{ Action: ["sqs:SendMessage", "sqs:ReceiveMessage"], Resource: "${aws_sqs_queue.q.arn}" }] });
    expect(explained(text, 1).kind).toBe("resource");
  });

  it("ends on text that is cut off or not a policy", () => {
    for (const text of ['data "aws_iam_policy_document" "x" {\n statement {\n actions = ["s3:Get', 'x = jsonencode({ a = [1, { b = ', 'x = jsonencode({ } ] , = })', 'resource "aws_s3_bucket" "b" {}']) expect(() => readPolicies(text)).not.toThrow();
    expect(errorOf('resource "aws_s3_bucket" "b" {}')).toContain("No policy found in this Terraform");
  });
});

describe("an AccessDenied error in place of a policy", () => {
  it("names the action and the kind of policy to look at", () => {
    const start = "An error occurred (AccessDenied) when calling the PutObject operation: User: arn:aws:iam::123456789012:user/a is not authorized to perform: s3:PutObject on resource: arn:aws:s3:::b/x ";
    expect(errorOf(`${start}because no identity-based policy allows the s3:PutObject action`)).toContain("The refused action is s3:PutObject. No identity-based policy allows it.");
    expect(errorOf(`${start}with an explicit deny in a service control policy`)).toContain("An explicit Deny in a service control policy caused it");
    expect(errorOf("You are not authorized to perform this operation.")).toContain("does not say which policy is missing");
  });
});
