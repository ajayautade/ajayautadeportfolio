import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { type ActionData, countNotAction, expandAction, indexActions, matchesAction, matchingActions } from "./iam-actions";

const FIXTURE: ActionData = {
  generated: "2026-01-01",
  services: {
    s3: "lListBucket rGetObject rGetObjectAcl rGetBucketPolicy pPutBucketPolicy pPutObjectAcl wPutObject tPutObjectTagging wDeleteObject",
    ec2: "rDescribeInstances wRunInstances wStartInstances wStopInstances wTerminateInstances",
    iam: "pAttachUserPolicy pCreatePolicyVersion lListRoles rGetRole wPassRole",
    "s3-object-lambda": "rGetObject wWriteGetObjectResponse",
  },
};
const index = indexActions(FIXTURE);
const names = (pattern: string) => matchingActions(index, pattern).map((a) => a.action);

describe("matching follows IAM rules", () => {
  it("is case-insensitive and supports * and ?", () => {
    expect(matchesAction("S3:getobject", "s3:GetObject")).toBe(true);
    expect(matchesAction("s3:Get*", "s3:GetObjectAcl")).toBe(true);
    expect(matchesAction("ec2:*Instances", "ec2:RunInstances")).toBe(true);
    expect(matchesAction("ec2:?unInstances", "ec2:RunInstances")).toBe(true);
    expect(matchesAction("ec2:?Instances", "ec2:RunInstances")).toBe(false);
    expect(matchesAction("*", "iam:PassRole")).toBe(true);
    // A dot in a pattern is literal, not a regular-expression wildcard.
    expect(matchesAction("s3:Get.bject", "s3:GetObject")).toBe(false);
  });

  it("expands wildcards against the list", () => {
    expect(names("s3:Get*")).toEqual(["s3:GetObject", "s3:GetObjectAcl", "s3:GetBucketPolicy"]);
    expect(names("ec2:*Instances")).toEqual(["ec2:DescribeInstances", "ec2:RunInstances", "ec2:StartInstances", "ec2:StopInstances", "ec2:TerminateInstances"]);
    expect(names("iam:*")).toHaveLength(5);
    expect(names("*")).toHaveLength(index.total);
    expect(names("s3*:GetObject")).toEqual(["s3:GetObject", "s3-object-lambda:GetObject"]);
    expect(names("S3:GETOBJECT")).toEqual(["s3:GetObject"]);
  });
});

describe("expandAction", () => {
  it("groups matches by access level, riskiest first", () => {
    const e = expandAction(index, "s3:Put*");
    expect(e.wildcard).toBe(true);
    expect(e.groups.map((g) => g.level)).toEqual(["Permissions management", "Write", "Tagging"]);
    expect(e.groups[0].actions).toEqual(["s3:PutBucketPolicy", "s3:PutObjectAcl"]);
  });

  it("flags permission changes hidden in a wildcard", () => {
    expect(expandAction(index, "s3:Put*").surprise).toBe(
      "s3:Put* includes 2 permissions-management actions (PutObjectAcl, PutBucketPolicy), which can change who has access.",
    );
    expect(expandAction(index, "s3:Get*").surprise).toBeUndefined();
    // Service-wide and global wildcards have a warning of their own in the explainer.
    expect(expandAction(index, "s3:*").surprise).toBeUndefined();
  });

  it("flags writes hidden in a read-sounding wildcard", () => {
    const fixture = indexActions({ generated: "x", services: { logs: "rGetLogEvents wGetLogRecordAndDelete" } });
    expect(expandAction(fixture, "logs:Get*").surprise).toBe("logs:Get* looks read-only but includes 1 write action (GetLogRecordAndDelete).");
  });

  it("suggests the closest action for a typo", () => {
    expect(expandAction(index, "s3:GetObjects").problem).toBe(
      "s3:GetObjects is not in the AWS action list (as of 2026-01-01). Did you mean s3:GetObject?",
    );
    expect(expandAction(index, "ec2:RunInstance").problem).toContain("Did you mean ec2:RunInstances?");
    expect(expandAction(index, "s3:Teleport").problem).toBe("s3:Teleport is not in the AWS action list (as of 2026-01-01).");
  });

  it("suggests the closest service for an unknown prefix", () => {
    expect(expandAction(index, "ec3:RunInstances").problem).toBe(
      'There is no service "ec3" in the AWS action list (as of 2026-01-01). Did you mean ec2?',
    );
  });

  it("flags wildcards that match nothing and malformed actions", () => {
    expect(expandAction(index, "s3:Fly*").problem).toBe("s3:Fly* matches no action in the AWS action list (as of 2026-01-01).");
    expect(expandAction(index, "GetObject").problem).toContain("Actions are written as service:Action");
  });

  it("accepts a different case without complaint", () => {
    const e = expandAction(index, "s3:getobject");
    expect(e.problem).toBeUndefined();
    expect(e.matches.map((a) => a.action)).toEqual(["s3:GetObject"]);
  });
});

describe("countNotAction", () => {
  it("counts what is left", () => {
    const c = countNotAction(index, ["s3:Delete*", "s3:Put*"]);
    expect(c.total).toBe(index.total);
    expect(c.remaining).toBe(index.total - 5);
    expect(c.services).toEqual([{ prefix: "s3", remaining: 4, total: 9 }]);
  });

  it("does not double-count overlapping patterns", () => {
    expect(countNotAction(index, ["iam:*", "iam:PassRole"]).remaining).toBe(index.total - 5);
  });
});

describe("the generated AWS action list", () => {
  const file = path.join(process.cwd(), "public", "data", "iam-actions.json");
  const data = JSON.parse(readFileSync(file, "utf8")) as ActionData;
  const real = indexActions(data);

  it("has a generation date and the main services", () => {
    expect(data.generated).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    for (const prefix of ["s3", "ec2", "iam", "lambda", "sts", "kms"]) expect(real.services.has(prefix)).toBe(true);
    expect(real.total).toBeGreaterThan(15_000);
  });

  it("knows the access levels AWS gives well-known actions", () => {
    const level = (a: string) => real.byName.get(a.toLowerCase())?.level;
    expect(level("s3:GetObject")).toBe("Read");
    expect(level("s3:ListBucket")).toBe("List");
    expect(level("s3:PutObject")).toBe("Write");
    expect(level("s3:PutBucketPolicy")).toBe("Permissions management");
    expect(level("iam:TagRole")).toBe("Tagging");
    expect(level("iam:AttachUserPolicy")).toBe("Permissions management");
    expect(level("iam:PassRole")).toBe("Write");
  });

  it("finds PutBucketPolicy inside s3:Put*", () => {
    const e = expandAction(real, "s3:Put*");
    expect(e.matches.map((a) => a.action)).toContain("s3:PutBucketPolicy");
    expect(e.surprise).toMatch(/^s3:Put\* includes \d+ permissions-management actions/);
  });

  it("catches a typo in a real action name", () => {
    expect(expandAction(real, "s3:GetObjcet").problem).toContain("Did you mean s3:GetObject?");
  });
});
