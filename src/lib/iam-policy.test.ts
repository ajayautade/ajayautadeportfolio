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
    expect(errorOf('{"Statement": [')).toMatch(/^This is not valid JSON: /);
  });
});
