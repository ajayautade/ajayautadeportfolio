import { describe, expect, it } from "vitest";
import {
  diffAttributes,
  explainPlan,
  MAX_ATTRIBUTES,
  mdCode,
  planMarkdown,
  redactPlan,
  type PlanResult,
  type PlanSummary,
  type PlannedChange,
} from "./tf-plan";
import { fromBase64Url, toBase64Url } from "./share";

/** Changed attributes and the Markdown summary. Every value below is a sentinel that must never come out. */

type Obj = Record<string, unknown>;

function rc(address: string, actions: string[], change: Obj, extra: Obj = {}): Obj {
  const [type, name] = address.split(".");
  return { address, mode: "managed", type, name, provider_name: "registry.terraform.io/hashicorp/aws", change: { actions, ...change }, ...extra };
}

const plan = (changes: Obj[], extra: Obj = {}) =>
  JSON.stringify({ format_version: "1.2", terraform_version: "1.9.5", resource_changes: changes, ...extra });

function summary(r: PlanResult): PlanSummary {
  if ("error" in r) throw new Error(r.error);
  if ("empty" in r) throw new Error(r.empty);
  return r;
}
const find = (s: PlanSummary, address: string): PlannedChange => {
  const c = [...s.flagged, ...s.updates, ...s.creates].find((x) => x.address === address);
  if (!c) throw new Error(`no ${address}`);
  return c;
};

const SG = rc("aws_security_group.web", ["update"], {
  before: {
    name: "web",
    description: "SENTINEL-desc-same",
    tags: { Name: "SENTINEL-tag-old", Team: "SENTINEL-team" },
    ingress: [{ cidr_blocks: ["SENTINEL-10.0.0.0/8"], from_port: 443 }],
    egress: [],
    db_password: "SENTINEL-pass-old",
    note: null,
  },
  after: {
    name: "web",
    description: "SENTINEL-desc-same",
    tags: { Name: "SENTINEL-tag-new", Team: "SENTINEL-team", "kubernetes.io/role": "SENTINEL-new-tag" },
    ingress: [{ cidr_blocks: ["SENTINEL-0.0.0.0/0"], from_port: 443 }],
    egress: [],
    db_password: "SENTINEL-pass-new",
  },
  after_unknown: { arn: true, tags: {}, ingress: [{ cidr_blocks: [false] }] },
  before_sensitive: { db_password: true },
  after_sensitive: { db_password: true, tags: {} },
});

const DB = rc(
  "aws_db_instance.main",
  ["delete", "create"],
  {
    before: { engine_version: "SENTINEL-14", instance_class: "SENTINEL-db.t3", password: "SENTINEL-pw", id: "SENTINEL-id" },
    after: { engine_version: "SENTINEL-16", instance_class: "SENTINEL-db.t3", password: "SENTINEL-pw" },
    after_unknown: { id: true, endpoint: true },
    before_sensitive: { password: true },
    after_sensitive: { password: true },
    replace_paths: [["engine_version"]],
  },
  { action_reason: "replace_because_cannot_update" },
);

const TEXT = plan([SG, DB, rc("aws_s3_bucket.logs", ["create"], { before: null, after: { bucket: "SENTINEL-bucket" }, after_unknown: { id: true } })]);

describe("changed attributes", () => {
  it("lists changed paths for updates, names only", () => {
    const sg = find(summary(explainPlan(TEXT)), "aws_security_group.web");
    expect(sg.attributes.map((a) => a.path)).toEqual([
      "tags.Name",
      'tags["kubernetes.io/role"]',
      "ingress[0].cidr_blocks[0]",
      "db_password",
      "arn",
    ]);
    expect(sg.attributes.find((a) => a.path === "db_password")).toMatchObject({ sensitive: true, unknown: false, forcesReplacement: false });
    expect(sg.attributes.find((a) => a.path === "arn")).toMatchObject({ unknown: true });
    expect(sg.attributesOmitted).toBe(0);
  });

  it("puts paths that force a replacement first and marks known-after-apply ones", () => {
    const db = find(summary(explainPlan(TEXT)), "aws_db_instance.main");
    expect(db.attributes).toEqual([
      { path: "engine_version", forcesReplacement: true, unknown: false, sensitive: false },
      { path: "id", forcesReplacement: false, unknown: true, sensitive: false },
      { path: "endpoint", forcesReplacement: false, unknown: true, sensitive: false },
    ]);
  });

  it("leaves creates, destroys and reads without attributes", () => {
    const s = summary(explainPlan(TEXT));
    expect(find(s, "aws_s3_bucket.logs").attributes).toEqual([]);
  });

  it("does not report a sensitive value that did not change", () => {
    const db = find(summary(explainPlan(TEXT)), "aws_db_instance.main");
    expect(db.attributes.map((a) => a.path)).not.toContain("password");
  });

  it("adds replace_paths the comparison did not reach and matches nested ones", () => {
    const text = plan([
      rc("aws_instance.a", ["delete", "create"], {
        before: { ebs_block_device: [{ volume_size: 10 }] },
        after: { ebs_block_device: [{ volume_size: 20 }] },
        after_unknown: {},
        replace_paths: [["ebs_block_device"], ["user_data"]],
      }),
    ]);
    const c = summary(explainPlan(text)).flagged[0];
    expect(c.attributes).toEqual([
      { path: "ebs_block_device[0].volume_size", forcesReplacement: true, unknown: false, sensitive: false },
      { path: "user_data", forcesReplacement: true, unknown: false, sensitive: false },
    ]);
  });

  it("reports a whole block when it is added or removed, and a list that grew", () => {
    const { found } = diffAttributes({
      before: { logging: { bucket: "a" }, rules: [1] },
      after: { logging: null, rules: [1, 2], website: { index: "x" } },
      after_unknown: {},
    });
    expect(found.map((f) => f.path)).toEqual([["logging"], ["rules", 1], ["website"]]);
  });

  it("treats a whole sensitive block as one path without looking inside", () => {
    const { found } = diffAttributes({
      before: { environment: { variables: { KEY: "SENTINEL-a" } } },
      after: { environment: { variables: { KEY: "SENTINEL-b", NEW_SECRET_NAME: "SENTINEL-c" } } },
      after_unknown: {},
      before_sensitive: { environment: { variables: true } },
      after_sensitive: { environment: { variables: true } },
    });
    expect(found).toEqual([{ path: ["environment", "variables"], sensitive: true }]);
  });

  it("caps long lists and counts the rest", () => {
    const before: Obj = {};
    const after: Obj = {};
    for (let i = 0; i < MAX_ATTRIBUTES + 25; i++) {
      before[`a${i}`] = 1;
      after[`a${i}`] = 2;
    }
    const text = plan([rc("aws_ssm_parameter.p", ["update"], { before, after, after_unknown: {} })]);
    const c = summary(explainPlan(text)).updates[0];
    expect(c.attributes).toHaveLength(MAX_ATTRIBUTES);
    expect(c.attributesOmitted).toBe(25);
    const redacted = redactPlan(text)!;
    expect(explainPlan(redacted)).toEqual(explainPlan(text));
  });

  it("stops descending at a sensible depth", () => {
    let before: Obj = { v: 1 };
    let after: Obj = { v: 2 };
    for (let i = 0; i < 30; i++) {
      before = { n: before };
      after = { n: after };
    }
    const { found } = diffAttributes({ before, after, after_unknown: {} });
    expect(found).toHaveLength(1);
    expect(found[0].path.length).toBeLessThanOrEqual(12);
  });
});

describe("changed attributes: privacy", () => {
  it("never returns a value, in the result, the share link or the Markdown", () => {
    expect(TEXT).toContain("SENTINEL");
    const result = explainPlan(TEXT);
    expect(JSON.stringify(result)).not.toContain("SENTINEL");
    const redacted = redactPlan(TEXT)!;
    expect(redacted).not.toContain("SENTINEL");
    expect(toBase64Url(redacted)).not.toContain(toBase64Url("SENTINEL").slice(0, 8));
    expect(fromBase64Url(toBase64Url(redacted))).not.toContain("SENTINEL");
    expect(planMarkdown(summary(result))).not.toContain("SENTINEL");
  });

  it("explains a share link exactly as the full plan", () => {
    const redacted = redactPlan(TEXT)!;
    expect(explainPlan(redacted)).toEqual(explainPlan(TEXT));
    // And again from the link's own copy, which is what the page reloads.
    expect(explainPlan(redactPlan(redacted)!)).toEqual(explainPlan(TEXT));
    for (const key of ['"before"', '"after"', '"after_unknown"', '"before_sensitive"', '"after_sensitive"']) expect(redacted).not.toContain(key);
  });

  it("ignores malformed changed_attributes in a link instead of trusting them", () => {
    const text = plan([
      rc("aws_instance.a", ["update"], {
        changed_attributes: [{ path: ["ok"] }, { path: [] }, { path: [{ x: 1 }] }, { path: ["n", -1] }, "junk", { path: ["s"], sensitive: "yes" }],
        changed_attributes_omitted: "many",
      }),
    ]);
    const c = summary(explainPlan(text)).updates[0];
    expect(c.attributes.map((a) => a.path)).toEqual(["ok", "s"]);
    expect(c.attributes[1].sensitive).toBe(false);
    expect(c.attributesOmitted).toBe(0);
  });
});

describe("planMarkdown", () => {
  it("writes a summary line, flagged changes with reasons, then groups", () => {
    const md = planMarkdown(summary(explainPlan(TEXT)));
    expect(md).toBe(
      [
        "### Terraform plan",
        "",
        "**1 to create, 1 to update, 1 to replace, 0 to destroy.**",
        "",
        "`Plan: 2 to add, 1 to change, 1 to destroy.`",
        "",
        "**Destroyed or replaced (1)**",
        "",
        "- **HIGH RISK** Replace `aws_db_instance.main` (`aws_db_instance`), destroy before create. A changed attribute cannot be updated in place. This type holds data: check for a backup or snapshot.",
        "  - Changes: `engine_version` (forces replacement), `id` (known after apply), `endpoint` (known after apply)",
        "",
        "**Create (1)**",
        "",
        "- `aws_s3_bucket.logs`",
        "",
        "**Update in place (1)**",
        "",
        '- `aws_security_group.web`: `tags.Name`, `tags["kubernetes.io/role"]`, `ingress[0].cidr_blocks[0]`, `db_password` (sensitive), `arn` (known after apply)',
        "",
        "_Attribute names only. Values are left out because plans can hold secrets._",
        "",
      ].join("\n"),
    );
  });

  it("folds long groups into details and caps attributes per resource", () => {
    const after: Obj = {};
    const before: Obj = {};
    for (let i = 0; i < 14; i++) {
      before[`k${i}`] = 0;
      after[`k${i}`] = 1;
    }
    const creates = Array.from({ length: 12 }, (_, i) => rc(`aws_route.r${i}`, ["create"], { before: null, after: {} }));
    const md = planMarkdown(summary(explainPlan(plan([...creates, rc("aws_iam_role.r", ["update"], { before, after, after_unknown: {} })]))));
    expect(md).toContain("<details><summary>Create (12)</summary>\n\n- `aws_route.r0`");
    expect(md).toContain("\n\n</details>");
    expect(md).toContain("`k9`, and 4 more");
    expect(md).toContain("Nothing is destroyed or replaced.");
  });

  it("includes notes, drift and outputs", () => {
    const text = plan([rc("aws_instance.a", ["delete"], {})], {
      resource_drift: [rc("aws_instance.b", ["update"], {})],
      output_changes: { url: { actions: ["create"], after: "SENTINEL-out" } },
    });
    const md = planMarkdown(summary(explainPlan(text)));
    expect(md).toContain("> 1 resource changed outside of Terraform");
    expect(md).toContain("- Destroy `aws_instance.a` (`aws_instance`).");
    expect(md).toContain("**Changed outside of Terraform (1)**\n\n- `aws_instance.b`: changed");
    expect(md).toContain("**Outputs (1)**\n\n- `url`: new");
    expect(md).not.toContain("SENTINEL");
  });
});

describe("mdCode", () => {
  it("wraps text with backticks or line breaks safely", () => {
    expect(mdCode("a.b")).toBe("`a.b`");
    expect(mdCode('x["a`b"]')).toBe('``x["a`b"]``');
    expect(mdCode("`edge")).toBe("`` `edge ``");
    expect(mdCode("a\nb")).toBe("`a b`");
  });
});
