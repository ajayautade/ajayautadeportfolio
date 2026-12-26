import { describe, expect, it } from "vitest";
import { describeAction, describeResource, type Explanation, explainPolicy } from "./iam-policy";

function explain(policy: unknown): Explanation {
  const result = explainPolicy(typeof policy === "string" ? policy : JSON.stringify(policy));
  if ("error" in result) throw new Error(`expected an explanation: ${result.error}`);
  return result;
}

const errorOf = (text: string) => {
  const result = explainPolicy(text);
  return "error" in result ? result.error : null;
};

const policy = (...Statement: unknown[]) => ({ Version: "2012-10-17", Statement });

const PUBLIC = "Anyone on the internet can do this. If that is not intended, name the principal or add a condition.";
const ADMIN = 'Action "*" grants every permission in AWS, including IAM changes. That is administrator access.';
const SERVICE_WILDCARD = "A service-wide wildcard such as s3:* includes delete and permission-changing actions. List the actions the job needs.";
const RESOURCE_STAR = 'Resource "*" applies to every matching resource in the account. Narrow it to ARNs where the service supports it.';
const NOT_ACTION = "Allow with NotAction or NotResource grants everything not listed, including services added later.";
const NO_SUB = "A web identity trust with no sub condition lets every repository or user of that provider assume the role.";

describe("describeAction / describeResource", () => {
  it("reads actions", () => {
    expect(describeAction("*")).toBe("every action in every service");
    expect(describeAction("s3:*")).toBe("every S3 action");
    expect(describeAction("ec2:Describe*")).toBe("EC2 actions starting with Describe");
    expect(describeAction("dynamodb:GetItem")).toBe("DynamoDB GetItem");
    expect(describeAction("unknownsvc:DoThing")).toBe("unknownsvc DoThing");
  });

  it("reads S3 resources", () => {
    expect(describeResource("*")).toBe("every resource");
    expect(describeResource("arn:aws:s3:::logs")).toBe("the bucket logs itself");
    expect(describeResource("arn:aws:s3:::logs/*")).toBe("every object in logs");
    expect(describeResource("arn:aws:s3:::logs/2026/*")).toBe("objects under 2026/ in logs");
    expect(describeResource("arn:aws:s3:::logs/a.txt")).toBe("the object a.txt in logs");
    expect(describeResource("arn:aws:sqs:us-east-1:123456789012:q")).toBe("arn:aws:sqs:us-east-1:123456789012:q");
  });
});

describe("identity policies", () => {
  it("explains a scoped read-only statement with no warnings", () => {
    const r = explain(policy({ Sid: "Read", Effect: "Allow", Action: ["s3:GetObject", "s3:ListBucket"], Resource: ["arn:aws:s3:::data", "arn:aws:s3:::data/*"] }));
    expect(r.kind).toBe("identity");
    expect(r.warnings).toEqual([]);
    const [s] = r.statements;
    expect(s.index).toBe(1);
    expect(s.sid).toBe("Read");
    expect(s.who).toBeUndefined();
    expect(s.sentence).toBe("Allows S3 GetObject and S3 ListBucket on the bucket data itself and every object in data.");
    expect(s.warnings).toEqual([]);
  });

  it('flags Action "*" as administrator access', () => {
    const [s] = explain(policy({ Effect: "Allow", Action: "*", Resource: "*" })).statements;
    expect(s.sentence).toBe("Allows every action in every service on every resource.");
    expect(s.warnings).toEqual([ADMIN]);
  });

  it("flags a service-wide wildcard and Resource *", () => {
    const [s] = explain(policy({ Effect: "Allow", Action: "s3:*", Resource: "*" })).statements;
    expect(s.warnings).toEqual([SERVICE_WILDCARD, RESOURCE_STAR]);
  });

  it("flags Allow with NotAction", () => {
    const [s] = explain(policy({ Effect: "Allow", NotAction: "iam:*", Resource: "*" })).statements;
    expect(s.actions).toBe("every action except every IAM action");
    expect(s.warnings).toContain(NOT_ACTION);
    expect(s.warnings).not.toContain(SERVICE_WILDCARD);
  });

  it("does not warn about wildcards in a Deny", () => {
    const r = explain(policy({ Effect: "Deny", Action: "*", Resource: "*" }));
    expect(r.statements[0].sentence).toBe("Denies every action in every service on every resource.");
    expect(r.statements[0].warnings).toEqual([]);
    expect(r.warnings).toEqual(["An explicit Deny always wins over any Allow, in this policy or any other that applies."]);
  });

  it("flags iam:PassRole on every role", () => {
    const [s] = explain(policy({ Effect: "Allow", Action: "iam:PassRole", Resource: "*" })).statements;
    expect(s.warnings).toContain("iam:PassRole on every role lets the caller hand any role to a service, which can escalate privileges.");
  });

  it("flags S3 object actions on a bucket ARN, and ListBucket on an object ARN", () => {
    const [get] = explain(policy({ Effect: "Allow", Action: "s3:GetObject", Resource: "arn:aws:s3:::data" })).statements;
    expect(get.warnings).toEqual([
      "Object actions such as s3:GetObject apply to object ARNs (bucket/*), not the bucket ARN. As written, this matches nothing.",
    ]);
    const [list] = explain(policy({ Effect: "Allow", Action: "s3:ListBucket", Resource: "arn:aws:s3:::data/*" })).statements;
    expect(list.warnings).toEqual(["s3:ListBucket applies to the bucket ARN (no /*). As written, listing will be denied."]);
  });

  it("warns about a missing or old Version", () => {
    expect(explain({ Statement: [{ Effect: "Allow", Action: "s3:GetObject", Resource: "arn:aws:s3:::d/*" }] }).warnings[0]).toMatch(/^No Version/);
    expect(explain({ Version: "2008-10-17", Statement: [{ Effect: "Allow", Action: "s3:GetObject", Resource: "arn:aws:s3:::d/*" }] }).warnings[0]).toBe(
      'Version is "2008-10-17". Use "2012-10-17"; older versions do not support policy variables.',
    );
  });

  it("accepts a bare statement without a Version warning", () => {
    const r = explain({ Effect: "Allow", Action: "sqs:SendMessage", Resource: "arn:aws:sqs:us-east-1:123456789012:jobs" });
    expect(r.statements).toHaveLength(1);
    expect(r.warnings).toEqual([]);
    expect(r.statements[0].sentence).toBe("Allows SQS SendMessage on arn:aws:sqs:us-east-1:123456789012:jobs.");
  });
});

describe("resource policies", () => {
  it("flags a public bucket policy", () => {
    const r = explain(policy({ Effect: "Allow", Principal: "*", Action: "s3:GetObject", Resource: "arn:aws:s3:::site/*" }));
    expect(r.kind).toBe("resource");
    expect(r.statements[0].sentence).toBe("Lets anyone, including anonymous users, use S3 GetObject on every object in site.");
    expect(r.statements[0].warnings).toEqual([PUBLIC]);
  });

  it('treats {"AWS": "*"} as public too', () => {
    const [s] = explain(policy({ Effect: "Allow", Principal: { AWS: "*" }, Action: "s3:GetObject", Resource: "arn:aws:s3:::site/*" })).statements;
    expect(s.who).toBe("any AWS account or user");
    expect(s.warnings).toEqual([PUBLIC]);
  });

  it("does not call a public statement open when a condition limits it", () => {
    const [s] = explain(
      policy({
        Effect: "Allow",
        Principal: "*",
        Action: "s3:GetObject",
        Resource: "arn:aws:s3:::site/*",
        Condition: { IpAddress: { "aws:SourceIp": ["203.0.113.0/24", "198.51.100.0/24"] } },
      }),
    ).statements;
    expect(s.conditions).toEqual(['the caller\'s IP is in "203.0.113.0/24" or "198.51.100.0/24"']);
    expect(s.sentence).toMatch(/, only when the caller's IP is in .*\.$/);
    expect(s.warnings).toEqual([]);
  });

  it("explains a Deny for non-HTTPS requests and names account principals", () => {
    const r = explain(
      policy(
        { Effect: "Allow", Principal: { AWS: ["arn:aws:iam::111122223333:root", "444455556666"] }, Action: "s3:GetObject", Resource: "arn:aws:s3:::d/*" },
        { Effect: "Deny", Principal: "*", Action: "s3:*", Resource: ["arn:aws:s3:::d", "arn:aws:s3:::d/*"], Condition: { Bool: { "aws:SecureTransport": "false" } } },
      ),
    );
    expect(r.statements[0].who).toBe("account 111122223333 and account 444455556666");
    expect(r.statements[1].sentence).toBe(
      "Stops anyone, including anonymous users, from using every S3 action on the bucket d itself and every object in d, only when the request does not use HTTPS.",
    );
    expect(r.statements[1].warnings).toEqual([]);
  });
});

describe("trust policies", () => {
  const githubTrust = (condition?: Record<string, unknown>) =>
    policy({
      Effect: "Allow",
      Principal: { Federated: "arn:aws:iam::123456789012:oidc-provider/token.actions.githubusercontent.com" },
      Action: "sts:AssumeRoleWithWebIdentity",
      ...(condition ? { Condition: condition } : {}),
    });

  it("explains a GitHub OIDC trust with sub and aud conditions", () => {
    const r = explain(
      githubTrust({
        StringEquals: {
          "token.actions.githubusercontent.com:aud": "sts.amazonaws.com",
          "token.actions.githubusercontent.com:sub": "repo:acme/app:ref:refs/heads/main",
        },
      }),
    );
    expect(r.kind).toBe("trust");
    const [s] = r.statements;
    expect(s.who).toBe("users of the identity provider token.actions.githubusercontent.com");
    expect(s.resources).toBe("this role");
    expect(s.conditions).toEqual(['the token audience is "sts.amazonaws.com"', 'the GitHub token subject matches "repo:acme/app:ref:refs/heads/main"']);
    expect(s.warnings).toEqual([]);
  });

  it("warns when a web identity trust has no sub condition", () => {
    const [s] = explain(githubTrust({ StringEquals: { "token.actions.githubusercontent.com:aud": "sts.amazonaws.com" } })).statements;
    expect(s.warnings).toEqual([NO_SUB]);
  });

  it("explains a service trust", () => {
    const r = explain(policy({ Effect: "Allow", Principal: { Service: "ec2.amazonaws.com" }, Action: "sts:AssumeRole" }));
    expect(r.kind).toBe("trust");
    expect(r.statements[0].sentence).toBe("Lets the ec2.amazonaws.com service use STS AssumeRole on this role.");
  });

  it("recognises the sub key of any OIDC provider, such as an EKS IRSA trust", () => {
    const issuer = "oidc.eks.eu-west-2.amazonaws.com/id/EXAMPLED539D4633E53DE1B71EXAMPLE";
    const [s] = explain(
      policy({
        Effect: "Allow",
        Principal: { Federated: `arn:aws:iam::123456789012:oidc-provider/${issuer}` },
        Action: "sts:AssumeRoleWithWebIdentity",
        Condition: { StringEquals: { [`${issuer}:sub`]: "system:serviceaccount:apps:api", [`${issuer}:aud`]: "sts.amazonaws.com" } },
      }),
    ).statements;
    expect(s.conditions).toEqual(['the token subject matches "system:serviceaccount:apps:api"', 'the token audience is "sts.amazonaws.com"']);
    expect(s.warnings).toEqual([]);
  });

  it("still warns when the only sub condition is negated", () => {
    const [s] = explain(
      githubTrust({
        StringEquals: { "token.actions.githubusercontent.com:aud": "sts.amazonaws.com" },
        StringNotLike: { "token.actions.githubusercontent.com:sub": "repo:evil/*" },
      }),
    ).statements;
    expect(s.conditions[1]).toBe('the GitHub token subject does not match "repo:evil/*"');
    expect(s.warnings).toEqual([NO_SUB]);
  });

  it("treats an identity policy that allows sts:AssumeRole as an identity policy", () => {
    const r = explain(policy({ Effect: "Allow", Action: "sts:AssumeRole", Resource: "arn:aws:iam::111122223333:role/deploy" }));
    expect(r.kind).toBe("identity");
    expect(r.statements[0].sentence).toBe("Allows STS AssumeRole on arn:aws:iam::111122223333:role/deploy.");
    const web = explain(policy({ Effect: "Allow", Action: "sts:AssumeRoleWithWebIdentity", Resource: "*" }));
    expect(web.kind).toBe("identity");
    expect(web.statements[0].warnings).not.toContain(NO_SUB);
  });
});

describe("condition operators", () => {
  const conditionsFor = (Condition: Record<string, unknown>) =>
    explain(policy({ Effect: "Deny", Principal: "*", Action: "s3:*", Resource: "arn:aws:s3:::d/*", Condition })).statements[0].conditions;

  it("reads negated operators as negations", () => {
    expect(conditionsFor({ StringNotEquals: { "aws:PrincipalOrgID": "o-abc123" } })).toEqual(['the caller does not belong to the organisation "o-abc123"']);
    expect(conditionsFor({ StringNotEquals: { "aws:SourceVpce": "vpce-1" } })).toEqual(['the request does not come through VPC endpoint "vpce-1"']);
    expect(conditionsFor({ ArnNotLike: { "aws:SourceArn": "arn:aws:sns:*:111122223333:*" } })).toEqual([
      'the calling resource is not "arn:aws:sns:*:111122223333:*"',
    ]);
    expect(conditionsFor({ StringNotEquals: { "aws:SourceAccount": "111122223333" } })).toEqual([
      'the calling resource does not belong to account "111122223333"',
    ]);
    expect(conditionsFor({ NotIpAddress: { "aws:SourceIp": "203.0.113.0/24" } })).toEqual(['the caller\'s IP is not in "203.0.113.0/24"']);
    expect(conditionsFor({ NumericNotEquals: { "s3:max-keys": "10" } })).toEqual(['s3:max-keys is not "10"']);
    expect(conditionsFor({ StringNotLike: { "s3:prefix": "home/*" } })).toEqual(['s3:prefix does not match "home/*"']);
  });

  it("reads positive operators on other keys in words", () => {
    expect(conditionsFor({ StringLike: { "s3:prefix": "home/*" } })).toEqual(['s3:prefix matches "home/*"']);
    expect(conditionsFor({ NumericLessThanEquals: { "s3:max-keys": "10" } })).toEqual(['s3:max-keys is at most "10"']);
    expect(conditionsFor({ DateGreaterThan: { "aws:CurrentTime": "2026-01-01T00:00:00Z" } })).toEqual([
      'aws:CurrentTime is after "2026-01-01T00:00:00Z"',
    ]);
  });

  it("reads Null as a check for a missing key", () => {
    expect(conditionsFor({ Null: { "aws:TokenIssueTime": "true" } })).toEqual(["aws:TokenIssueTime is missing from the request"]);
    expect(conditionsFor({ Null: { "aws:TokenIssueTime": false } })).toEqual(["aws:TokenIssueTime is present in the request"]);
  });

  it("notes that IfExists also passes when the key is missing", () => {
    expect(conditionsFor({ StringNotEqualsIfExists: { "aws:SourceVpc": "vpc-1" } })).toEqual([
      'the request does not come from VPC "vpc-1" (or aws:SourceVpc is missing from the request)',
    ]);
    expect(conditionsFor({ BoolIfExists: { "aws:MultiFactorAuthPresent": "false" } })).toEqual([
      "the caller did not sign in with MFA (or aws:MultiFactorAuthPresent is missing from the request)",
    ]);
  });

  it("reads ForAnyValue and ForAllValues as set checks", () => {
    expect(conditionsFor({ "ForAnyValue:StringEquals": { "aws:TagKeys": ["env", "team"] } })).toEqual([
      'at least one value of aws:TagKeys is "env" or "team"',
    ]);
    expect(conditionsFor({ "ForAnyValue:StringNotLike": { "aws:TagKeys": "temp*" } })).toEqual([
      'at least one value of aws:TagKeys does not match "temp*"',
    ]);
    expect(conditionsFor({ "ForAllValues:StringEquals": { "aws:TagKeys": ["env", "team"] } })).toEqual([
      'every value of aws:TagKeys is "env" or "team" (also true when aws:TagKeys is missing from the request)',
    ]);
    expect(conditionsFor({ "ForAllValues:StringNotEquals": { "aws:TagKeys": "owner" } })).toEqual([
      'no value of aws:TagKeys is "owner" (also true when aws:TagKeys is missing from the request)',
    ]);
  });

  it("shows unknown operators as written", () => {
    expect(conditionsFor({ MadeUpOperator: { "aws:Foo": "x" } })).toEqual(['aws:Foo MadeUpOperator "x"']);
  });
});

describe("invalid input", () => {
  it.each([
    ["", "Paste a policy document."],
    ["   ", "Paste a policy document."],
    ["[]", "A policy is a JSON object with a Statement."],
    ['"text"', "A policy is a JSON object with a Statement."],
    ['{"Version":"2012-10-17"}', 'No Statement found. A policy looks like { "Version": "2012-10-17", "Statement": [...] }.'],
    ['{"Statement":[]}', "The Statement list is empty."],
    ['{"Statement":["x"]}', "Statement 1 is not an object."],
    ['{"Statement":[{"Effect":"Maybe","Action":"s3:GetObject"}]}', 'Statement 1: Effect must be "Allow" or "Deny".'],
    ['{"Statement":[{"Effect":"Allow","Action":"s3:GetObject"},{"Effect":"Allow","Resource":"*"}]}', "Statement 2 has no Action or NotAction."],
  ])("rejects %j", (text, message) => {
    expect(errorOf(text)).toBe(message);
  });

  it("reports a JSON syntax error", () => {
    expect(errorOf('{"Statement": [')).toBe("Line 1: A [ is never closed.");
    expect(errorOf('{\n  "Version": "2012-10-17"\n  "Statement": []\n}')).toBe("Line 2: Expected a comma after “Version”, found “\"”.");
    expect(errorOf("arn:aws:s3:::x")).toBe("This is not JSON. It should start with {.");
  });

  it("reads a policy with a trailing comma, and says AWS will not", () => {
    const result = explainPolicy('{\n"Version":"2012-10-17",\n"Statement":[{"Effect":"Allow","Action":"s3:GetObject","Resource":"*"},]\n}');
    if ("error" in result) throw new Error(result.error);
    expect(result.statements).toHaveLength(1);
    expect(result.warnings[0]).toBe("Line 3 has a comma with nothing after it. AWS rejects the policy until you remove it.");
  });
});
