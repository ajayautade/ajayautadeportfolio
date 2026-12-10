import { describe, expect, it } from "vitest";
import { ESCALATION_RULES } from "./iam-escalation";
import { type Explanation, explainPolicy } from "./iam-policy";

function escalations(...Statement: unknown[]) {
  const result = explainPolicy(JSON.stringify({ Version: "2012-10-17", Statement }));
  if ("error" in result) throw new Error(result.error);
  return (result as Explanation).escalations;
}
const ids = (...Statement: unknown[]) => escalations(...Statement).map((f) => f.id);

describe("privilege-escalation paths", () => {
  it("every rule cites its source and starts from Rhino or pathfinding.cloud", () => {
    for (const rule of ESCALATION_RULES) {
      expect(rule.source).toMatch(/Rhino Security Labs|pathfinding\.cloud/);
      for (const t of rule.targets) expect(rule.actions).toContain(t);
    }
    expect(new Set(ESCALATION_RULES.map((r) => r.id)).size).toBe(ESCALATION_RULES.length);
  });

  it("flags single IAM actions on every resource", () => {
    expect(ids({ Effect: "Allow", Action: "iam:CreatePolicyVersion", Resource: "*" })).toEqual(["iam-001"]);
    expect(ids({ Effect: "Allow", Action: ["iam:AttachUserPolicy", "iam:PutRolePolicy"], Resource: "arn:aws:iam::123456789012:*/*" })).toEqual([
      "iam-008",
      "iam-005",
    ]);
    // A name prefix is a deliberate scope; it is not reported.
    expect(ids({ Effect: "Allow", Action: "iam:PutRolePolicy", Resource: "arn:aws:iam::123456789012:role/app-*" })).toEqual([]);
    expect(ids({ Effect: "Allow", Action: ["iam:AttachUserPolicy", "iam:PutRolePolicy"], Resource: "arn:aws:iam::123456789012:user/*" })).toEqual([
      "iam-008",
      "iam-005",
    ]);
  });

  it("reports the high severity, the statements and the fix", () => {
    const [f] = escalations({ Sid: "x", Effect: "Allow", Action: "iam:UpdateAssumeRolePolicy", Resource: "*" });
    expect(f.severity).toBe("high");
    expect(f.grants).toEqual([{ action: "iam:UpdateAssumeRolePolicy", statements: [1] }]);
    expect(f.fix).toMatch(/Scope Resource/);
    expect(f.source).toContain("#14");
    expect(f.conditional).toBe(false);
  });

  it("does not flag the caller's own user or a named role", () => {
    expect(ids({ Effect: "Allow", Action: "iam:CreateAccessKey", Resource: "arn:aws:iam::*:user/${aws:username}" })).toEqual([]);
    expect(ids({ Effect: "Allow", Action: "iam:PassRole", Resource: "arn:aws:iam::123456789012:role/app" }, { Effect: "Allow", Action: "lambda:*", Resource: "*" })).toEqual(
      ["lambda-003"],
    );
  });

  it("expands wildcards: iam:* includes the IAM paths", () => {
    const found = ids({ Effect: "Allow", Action: "iam:*", Resource: "*" });
    expect(found).toEqual(expect.arrayContaining(["iam-001", "set-default-policy-version", "iam-002", "iam-008", "iam-012", "iam-013"]));
    expect(found).not.toContain("lambda-001");
    expect(ids({ Effect: "Allow", Action: "iam:Attach*", Resource: "*" })).toEqual(["iam-008", "iam-010", "iam-009"]);
  });

  it("combines iam:PassRole with a compute action across statements", () => {
    const found = escalations(
      { Effect: "Allow", Action: "iam:PassRole", Resource: "*" },
      { Effect: "Allow", Action: ["lambda:CreateFunction", "lambda:InvokeFunction"], Resource: "arn:aws:lambda:*:*:function:app-*" },
      { Effect: "Allow", Action: "ec2:RunInstances", Resource: "*" },
    );
    expect(found.map((f) => f.id)).toEqual(["ec2-001", "lambda-001"]);
    expect(found[1].grants).toEqual([
      { action: "iam:PassRole", statements: [1] },
      { action: "lambda:CreateFunction", statements: [2] },
      { action: "lambda:InvokeFunction", statements: [2] },
    ]);
  });

  it("needs every part of a combination", () => {
    expect(ids({ Effect: "Allow", Action: ["iam:PassRole", "lambda:CreateFunction"], Resource: "*" })).toEqual([]);
    expect(ids({ Effect: "Allow", Action: "ec2:RunInstances", Resource: "*" })).toEqual([]);
  });

  it("honours iam:PassedToService", () => {
    const passToEc2 = {
      Effect: "Allow",
      Action: "iam:PassRole",
      Resource: "*",
      Condition: { StringEquals: { "iam:PassedToService": "ec2.amazonaws.com" } },
    };
    const compute = { Effect: "Allow", Action: ["ec2:RunInstances", "lambda:CreateFunction", "lambda:InvokeFunction"], Resource: "*" };
    const found = escalations(passToEc2, compute);
    expect(found.map((f) => f.id)).toEqual(["ec2-001"]);
    expect(found[0].conditional).toBe(false);
  });

  it("marks paths that depend on other conditions", () => {
    const [f] = escalations({ Effect: "Allow", Action: "iam:PutUserPolicy", Resource: "*", Condition: { Bool: { "aws:MultiFactorAuthPresent": "true" } } });
    expect(f.conditional).toBe(true);
  });

  it("treats Allow with NotAction as granting what it does not list", () => {
    const found = ids({ Effect: "Allow", NotAction: ["iam:*", "organizations:*"], Resource: "*" });
    expect(found).not.toContain("iam-001");
    expect(found).toContain("lambda-003");
    expect(found).toContain("sts-001");
    expect(ids({ Effect: "Allow", NotAction: "s3:*", Resource: "*" })).toContain("iam-001");
  });

  it("notes a Deny in the same policy that closes the path", () => {
    const [f] = escalations({ Effect: "Allow", Action: "iam:*", Resource: "*" }, { Effect: "Deny", Action: "iam:Create*", Resource: "*" });
    expect(f.id).toBe("iam-001");
    expect(f.deniedBy).toEqual({ action: "iam:CreatePolicyVersion", statement: 2 });
    // A Deny with a condition is not counted: it may not apply.
    const [g] = escalations(
      { Effect: "Allow", Action: "iam:CreatePolicyVersion", Resource: "*" },
      { Effect: "Deny", Action: "iam:*", Resource: "*", Condition: { Bool: { "aws:MultiFactorAuthPresent": "false" } } },
    );
    expect(g.deniedBy).toBeUndefined();
  });

  it("ignores Deny statements, resource policies and full admin", () => {
    expect(ids({ Effect: "Deny", Action: "iam:*", Resource: "*" })).toEqual([]);
    expect(ids({ Effect: "Allow", Principal: { AWS: "arn:aws:iam::123456789012:root" }, Action: "iam:*", Resource: "*" })).toEqual([]);
    // Allow * on * is administrator access already; the explainer warns about that instead.
    expect(ids({ Effect: "Allow", Action: "*", Resource: "*" })).toEqual([]);
  });

  it("ignores resources of another service", () => {
    expect(ids({ Effect: "Allow", Action: "iam:*", Resource: "arn:aws:s3:::bucket/*" })).toEqual([]);
  });
});
