import { describe, expect, it } from "vitest";
import { checkWorkflow } from "./gha-workflow";
import { buildTrust, PROVIDER_HOST, subjectFor, type TrustInput, type TrustResult, type TrustSubject } from "./oidc-trust";

const base: TrustInput = {
  accountId: "123456789012",
  owner: "acme",
  repo: "app",
  subjects: [{ kind: "branch", value: "main" }],
  roleName: "github-deploy",
};

function build(overrides: Partial<TrustInput> = {}): TrustResult {
  const result = buildTrust({ ...base, ...overrides });
  if ("error" in result) throw new Error(`expected a trust policy: ${result.error}`);
  return result;
}

const errorOf = (overrides: Partial<TrustInput>) => {
  const result = buildTrust({ ...base, ...overrides });
  return "error" in result ? result.error : null;
};

interface Statement {
  Effect: string;
  Principal: { Federated: string };
  Action: string;
  Condition: Record<string, Record<string, string | string[]>>;
}
const statementOf = (r: TrustResult): Statement => {
  const doc = JSON.parse(r.policyJson) as { Version: string; Statement: Statement[] };
  expect(doc.Version).toBe("2012-10-17");
  expect(doc.Statement).toHaveLength(1);
  return doc.Statement[0];
};

const AUD = `${PROVIDER_HOST}:aud`;
const SUB = `${PROVIDER_HOST}:sub`;

describe("subjectFor", () => {
  it.each<[TrustSubject, string]>([
    [{ kind: "branch", value: "main" }, "repo:acme/app:ref:refs/heads/main"],
    [{ kind: "tag", value: "v1.2.0" }, "repo:acme/app:ref:refs/tags/v1.2.0"],
    [{ kind: "environment", value: "production" }, "repo:acme/app:environment:production"],
    [{ kind: "pull_request", value: "ignored" }, "repo:acme/app:pull_request"],
    [{ kind: "any", value: "ignored" }, "repo:acme/app:*"],
  ])("builds the GitHub sub claim for %j", (subject, expected) => {
    expect(subjectFor("acme", "app", subject)).toBe(expected);
  });
});

describe("buildTrust policy", () => {
  it("trusts the GitHub OIDC provider in the given account", () => {
    const s = statementOf(build());
    expect(s.Effect).toBe("Allow");
    expect(s.Action).toBe("sts:AssumeRoleWithWebIdentity");
    expect(s.Principal).toEqual({ Federated: "arn:aws:iam::123456789012:oidc-provider/token.actions.githubusercontent.com" });
  });

  it("uses one StringEquals block for aud and an exact branch subject", () => {
    const r = build();
    expect(r.subjects).toEqual(["repo:acme/app:ref:refs/heads/main"]);
    expect(statementOf(r).Condition).toEqual({
      StringEquals: { [AUD]: "sts.amazonaws.com", [SUB]: "repo:acme/app:ref:refs/heads/main" },
    });
    expect(r.warnings).toEqual([]);
  });

  it("uses StringEquals for an environment subject and adds it to the workflow", () => {
    const r = build({ subjects: [{ kind: "environment", value: "production" }] });
    expect(statementOf(r).Condition.StringEquals[SUB]).toBe("repo:acme/app:environment:production");
    expect(r.workflow).toContain("    environment: production\n");
  });

  it("leaves the environment line out of the workflow when there is none", () => {
    expect(build().workflow).not.toContain("environment:");
  });

  it("uses StringEquals for pull_request and warns that PR code controls the role", () => {
    const r = build({ subjects: [{ kind: "pull_request", value: "" }] });
    expect(statementOf(r).Condition).toEqual({ StringEquals: { [AUD]: "sts.amazonaws.com", [SUB]: "repo:acme/app:pull_request" } });
    expect(r.warnings).toEqual([expect.stringMatching(/^Pull request runs can assume this role/)]);
  });

  it("switches the sub test to StringLike for a wildcard tag, keeping aud on StringEquals", () => {
    const r = build({ subjects: [{ kind: "tag", value: "v*" }] });
    expect(statementOf(r).Condition).toEqual({
      StringEquals: { [AUD]: "sts.amazonaws.com" },
      StringLike: { [SUB]: "repo:acme/app:ref:refs/tags/v*" },
    });
    expect(r.warnings).toEqual([expect.stringMatching(/^A wildcard branch or tag/)]);
  });

  it("uses StringLike for the any subject and warns about pull requests", () => {
    const r = build({ subjects: [{ kind: "any", value: "" }] });
    expect(statementOf(r).Condition.StringLike).toEqual({ [SUB]: "repo:acme/app:*" });
    expect(r.warnings).toEqual([expect.stringMatching(/^A :\* subject lets pull request runs/)]);
  });

  it("lists several subjects as an array and drops duplicates", () => {
    const r = build({
      subjects: [
        { kind: "branch", value: "main" },
        { kind: "environment", value: "prod" },
        { kind: "branch", value: " main " },
      ],
    });
    expect(r.subjects).toEqual(["repo:acme/app:ref:refs/heads/main", "repo:acme/app:environment:prod"]);
    expect(statementOf(r).Condition.StringEquals[SUB]).toEqual(r.subjects);
  });

  it("uses StringLike for every subject once any one of them needs a wildcard", () => {
    const r = build({ subjects: [{ kind: "branch", value: "main" }, { kind: "branch", value: "release/*" }] });
    const c = statementOf(r).Condition;
    expect(c.StringEquals).toEqual({ [AUD]: "sts.amazonaws.com" });
    expect(c.StringLike[SUB]).toEqual(["repo:acme/app:ref:refs/heads/main", "repo:acme/app:ref:refs/heads/release/*"]);
  });

  it("allows every repository with repo *, using StringLike and a warning", () => {
    const r = build({ repo: "*" });
    expect(r.subjects).toEqual(["repo:acme/*:ref:refs/heads/main"]);
    expect(statementOf(r).Condition.StringLike).toBeDefined();
    expect(r.warnings[0]).toMatch(/^Every repository under this owner/);
  });

  it("trims whitespace from every input", () => {
    const r = build({ accountId: " 123456789012 ", owner: " acme ", repo: " app ", roleName: " github-deploy " });
    expect(r.subjects).toEqual(["repo:acme/app:ref:refs/heads/main"]);
    expect(r.cli).toContain("--role-name github-deploy \\");
  });
});

describe("buildTrust outputs", () => {
  it("writes Terraform with the provider, both conditions and the role name", () => {
    const tf = build().terraform;
    expect(tf).toContain(`url            = "https://${PROVIDER_HOST}"`);
    expect(tf).toContain('client_id_list = ["sts.amazonaws.com"]');
    expect(tf).toContain(`variable = "${AUD}"`);
    expect(tf).toMatch(/test {5}= "StringEquals"\n {6}variable = "token\.actions\.githubusercontent\.com:sub"/);
    expect(tf).toContain('"repo:acme/app:ref:refs/heads/main"');
    expect(tf).toContain('name               = "github-deploy"');
  });

  it("uses StringLike in Terraform for a wildcard subject and lists every value", () => {
    const tf = build({ subjects: [{ kind: "branch", value: "main" }, { kind: "tag", value: "v*" }] }).terraform;
    expect(tf).toMatch(/test {5}= "StringLike"\n {6}variable = "token\.actions\.githubusercontent\.com:sub"/);
    expect(tf).toContain('"repo:acme/app:ref:refs/heads/main",\n        "repo:acme/app:ref:refs/tags/v*"');
  });

  it("writes CLI commands for the provider and the role", () => {
    const cli = build().cli;
    expect(cli).toContain(`--url https://${PROVIDER_HOST}`);
    expect(cli).toContain("--client-id-list sts.amazonaws.com");
    expect(cli).toContain("--role-name github-deploy");
    expect(cli).toContain("--assume-role-policy-document file://trust-policy.json");
  });

  it("writes a workflow that requests an id-token and assumes the role ARN", () => {
    const wf = build().workflow;
    expect(wf).toContain("id-token: write");
    expect(wf).toContain("role-to-assume: arn:aws:iam::123456789012:role/github-deploy");
  });
});

describe("buildTrust validation", () => {
  it.each<[Partial<TrustInput>, RegExp]>([
    [{ accountId: "12345678901" }, /12 digits/],
    [{ accountId: "1234567890123" }, /12 digits/],
    [{ accountId: "12345678901a" }, /12 digits/],
    [{ owner: "" }, /GitHub user or organisation/],
    [{ owner: "-acme" }, /GitHub user or organisation/],
    [{ owner: "ac me" }, /GitHub user or organisation/],
    [{ owner: "a".repeat(40) }, /GitHub user or organisation/],
    [{ repo: "" }, /repository name/],
    [{ repo: "acme/app" }, /repository name/],
    [{ repo: "app*" }, /repository name/],
    [{ roleName: "" }, /Role names/],
    [{ roleName: "has space" }, /Role names/],
    [{ roleName: "r".repeat(65) }, /Role names/],
    [{ subjects: [] }, /at least one kind of run/],
    [{ subjects: [{ kind: "branch", value: "  " }] }, /Fill in every branch, tag or environment name/],
    [{ subjects: [{ kind: "environment", value: "" }] }, /Fill in every/],
  ])("rejects %j", (overrides, message) => {
    expect(errorOf(overrides)).toMatch(message);
  });

  it("accepts the longest valid owner and role names", () => {
    expect(errorOf({ owner: "a".repeat(39), roleName: "r".repeat(64) })).toBeNull();
  });

  it("does not need a value for pull_request or any", () => {
    expect(errorOf({ subjects: [{ kind: "pull_request", value: "" }, { kind: "any", value: "" }] })).toBeNull();
  });

  it.each<[Partial<TrustInput>, RegExp]>([
    [{ ownerId: "12a", repoId: "456" }, /numbers/],
    [{ ownerId: "123", repoId: "-456" }, /numbers/],
    [{ ownerId: "123", repoId: "" }, /both the owner ID and the repository ID/],
    [{ ownerId: "", repoId: "456" }, /both the owner ID and the repository ID/],
    [{ repo: "*", ownerId: "123", repoId: "456" }, /leave the repository ID empty/],
    [{ region: "Frankfurt" }, /AWS region/],
  ])("rejects %j", (overrides, message) => {
    expect(errorOf(overrides)).toMatch(message);
  });
});

describe("branch and tag names", () => {
  it("accepts a full refs/heads/ or refs/tags/ name without doubling the prefix", () => {
    expect(subjectFor("acme", "app", { kind: "branch", value: "refs/heads/main" })).toBe("repo:acme/app:ref:refs/heads/main");
    expect(subjectFor("acme", "app", { kind: "tag", value: "refs/tags/v1.*" })).toBe("repo:acme/app:ref:refs/tags/v1.*");
    const r = build({ subjects: [{ kind: "branch", value: " refs/heads/main " }, { kind: "branch", value: "main" }] });
    expect(r.subjects).toEqual(["repo:acme/app:ref:refs/heads/main"]);
    expect(r.workflow).toContain('branches: ["main"]');
  });
});

describe("subjects with owner and repository IDs", () => {
  const ids = { ownerId: "123456", repoId: "456789" };

  it.each<[TrustSubject, string]>([
    [{ kind: "branch", value: "main" }, "repo:acme@123456/app@456789:ref:refs/heads/main"],
    [{ kind: "tag", value: "v1" }, "repo:acme@123456/app@456789:ref:refs/tags/v1"],
    [{ kind: "environment", value: "prod" }, "repo:acme@123456/app@456789:environment:prod"],
    [{ kind: "pull_request", value: "" }, "repo:acme@123456/app@456789:pull_request"],
    [{ kind: "any", value: "" }, "repo:acme@123456/app@456789:*"],
  ])("builds the immutable sub claim for %j", (subject, expected) => {
    expect(subjectFor("acme", "app", subject, ids)).toBe(expected);
  });

  it("uses only the ID form when both IDs are given", () => {
    const r = build({ ownerId: " 123456 ", repoId: "456789" });
    expect(r.subjects).toEqual(["repo:acme@123456/app@456789:ref:refs/heads/main"]);
    expect(statementOf(r).Condition.StringEquals[SUB]).toBe("repo:acme@123456/app@456789:ref:refs/heads/main");
    expect(r.terraform).toContain('"repo:acme@123456/app@456789:ref:refs/heads/main"');
  });

  it("can accept both forms during the switch, in the policy and in Terraform", () => {
    const r = build({ ...ids, keepNameForm: true });
    expect(r.subjects).toEqual(["repo:acme@123456/app@456789:ref:refs/heads/main", "repo:acme/app:ref:refs/heads/main"]);
    expect(statementOf(r).Condition).toEqual({ StringEquals: { [AUD]: "sts.amazonaws.com", [SUB]: r.subjects } });
    expect(r.terraform).toContain('"repo:acme@123456/app@456789:ref:refs/heads/main",\n        "repo:acme/app:ref:refs/heads/main"');
    expect(r.warnings).toEqual([expect.stringMatching(/^Remove the name-only subjects/)]);
  });

  it("ignores keepNameForm when no IDs are given", () => {
    expect(build({ keepNameForm: true }).subjects).toEqual(["repo:acme/app:ref:refs/heads/main"]);
  });

  it("uses only the owner ID with repo *", () => {
    const r = build({ repo: "*", ownerId: "123456", repoId: "" });
    expect(r.subjects).toEqual(["repo:acme@123456/*:ref:refs/heads/main"]);
    expect(statementOf(r).Condition.StringLike[SUB]).toBe("repo:acme@123456/*:ref:refs/heads/main");
  });
});

describe("buildTrust workflow", () => {
  it("adds an on: trigger matching the branches, tags and pull requests", () => {
    const wf = build({
      subjects: [
        { kind: "branch", value: "main" },
        { kind: "tag", value: "v*" },
        { kind: "pull_request", value: "" },
      ],
    }).workflow;
    expect(wf.startsWith('on:\n  push:\n    branches: ["main"]\n    tags: ["v*"]\n  pull_request:\n')).toBe(true);
  });

  it("runs an environment-only workflow by hand", () => {
    const wf = build({ subjects: [{ kind: "environment", value: "production" }] }).workflow;
    expect(wf.startsWith("on:\n  workflow_dispatch:\n")).toBe(true);
  });

  it("uses the chosen region and the current configure-aws-credentials", () => {
    const wf = build({ region: "eu-west-2" }).workflow;
    expect(wf).toContain("aws-region: eu-west-2");
    expect(wf).toContain("aws-actions/configure-aws-credentials@v6");
    expect(build().workflow).toContain("aws-region: us-east-1");
  });
});

describe("buildTrust notes", () => {
  it("explains that an environment job sends the environment subject, not the branch", () => {
    expect(build().notes).toEqual([expect.stringMatching(/environment:.*not the branch/)]);
  });

  it("leaves the note out when the policy already lists an environment or any run", () => {
    expect(build({ subjects: [{ kind: "branch", value: "main" }, { kind: "environment", value: "prod" }] }).notes).toEqual([]);
    expect(build({ subjects: [{ kind: "any", value: "" }] }).notes).toEqual([]);
  });
});

describe("the example workflow", () => {
  it("uses action versions that this site's workflow checker considers current", () => {
    const result = checkWorkflow(build().workflow);
    if ("error" in result) throw new Error(result.error);
    expect(result.findings.filter((f) => f.id === "outdated-action")).toEqual([]);
  });
});
