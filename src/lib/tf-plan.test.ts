import { describe, expect, it } from "vitest";
import { classify, describeOrder, explainPlan, formatPath, redactPlan, summaryLine, type PlanResult, type PlanSummary } from "./tf-plan";

/** Values planted in every attribute field. None of them may appear in the result. */
const SENTINELS = [
  "SENTINEL-before-hunter2",
  "SENTINEL-after-s3cr3t",
  "SENTINEL-unknown",
  "SENTINEL-before-sensitive",
  "SENTINEL-after-sensitive",
  "SENTINEL-planned",
  "SENTINEL-prior",
  "SENTINEL-config",
  "SENTINEL-variable",
  "SENTINEL-output-before",
  "SENTINEL-output-after",
];

type Change = Record<string, unknown>;

/** A resource_changes entry with attribute values full of sentinels. */
function rc(address: string, actions: string[], extra: Change = {}, changeExtra: Change = {}): Change {
  const dot = address.replace(/^data\./, "").split(".");
  return {
    address,
    mode: address.startsWith("data.") ? "data" : "managed",
    type: dot[0],
    name: dot[1],
    provider_name: "registry.terraform.io/hashicorp/aws",
    change: {
      actions,
      before: { password: "SENTINEL-before-hunter2", nested: { list: ["SENTINEL-before-hunter2"] } },
      after: { password: "SENTINEL-after-s3cr3t", connection_string: "postgres://u:SENTINEL-after-s3cr3t@db" },
      after_unknown: { id: true, note: "SENTINEL-unknown" },
      before_sensitive: { password: "SENTINEL-before-sensitive" },
      after_sensitive: { password: "SENTINEL-after-sensitive" },
      ...changeExtra,
    },
    ...extra,
  };
}

function plan(changes: Change[], extra: Change = {}): string {
  return JSON.stringify({
    format_version: "1.2",
    terraform_version: "1.9.5",
    variables: { db_password: { value: "SENTINEL-variable" } },
    planned_values: { root_module: { resources: [{ values: { password: "SENTINEL-planned" } }] } },
    prior_state: { values: { root_module: { resources: [{ values: { password: "SENTINEL-prior" } }] } } },
    configuration: { root_module: { resources: [{ expressions: { password: { constant_value: "SENTINEL-config" } } }] } },
    resource_changes: changes,
    ...extra,
  });
}

function summary(r: PlanResult): PlanSummary {
  if ("error" in r) throw new Error(`unexpected error: ${r.error}`);
  if ("empty" in r) throw new Error(`unexpected empty: ${r.empty}`);
  return r;
}

const MIXED = plan(
  [
    rc("aws_instance.web", ["create"]),
    rc("aws_security_group.web", ["update"]),
    rc("aws_db_instance.main", ["delete", "create"], { action_reason: "replace_because_cannot_update" }, { replace_paths: [["engine_version"]] }),
    rc("aws_launch_template.app", ["create", "delete"], { action_reason: "replace_by_request" }),
    rc("aws_iam_role.old", ["delete"], { action_reason: "delete_because_no_resource_config" }),
    rc("aws_s3_bucket.logs", ["delete"]),
    rc("data.aws_ami.ubuntu", ["read"], { action_reason: "read_because_config_unknown" }),
    rc("aws_vpc.main", ["no-op"]),
  ],
  {
    output_changes: {
      url: { actions: ["update"], before: "SENTINEL-output-before", after: "SENTINEL-output-after" },
      same: { actions: ["no-op"], before: "SENTINEL-output-before", after: "SENTINEL-output-before" },
    },
  },
);

describe("explainPlan: a mixed plan", () => {
  const s = summary(explainPlan(MIXED));

  it("counts each kind of change and ignores no-ops", () => {
    expect(s.counts).toEqual({ create: 1, update: 1, replace: 2, destroy: 2, read: 1, forget: 0, import: 0, move: 0 });
    const all = [...s.flagged, ...s.creates, ...s.updates, ...s.reads, ...s.forgets, ...s.others].map((c) => c.address);
    expect(all).not.toContain("aws_vpc.main");
    expect(all).toHaveLength(7);
  });

  it("prints Terraform's own line, counting a replace as one add and one destroy", () => {
    expect(s.terraformLine).toBe("Plan: 3 to add, 1 to change, 4 to destroy.");
  });

  it("writes the tool's own summary line", () => {
    expect(summaryLine(s)).toBe("1 to create, 1 to update, 2 to replace, 2 to destroy. 1 data source read during apply.");
  });

  it("flags destroys and replaces, high risk first, then replaces before destroys", () => {
    expect(s.flagged.map((c) => [c.address, c.kind, c.highRisk])).toEqual([
      ["aws_db_instance.main", "replace", true],
      ["aws_s3_bucket.logs", "destroy", true],
      ["aws_launch_template.app", "replace", false],
      ["aws_iam_role.old", "destroy", false],
    ]);
  });

  it("records the replacement order", () => {
    const by = (a: string) => s.flagged.find((c) => c.address === a)!;
    expect(by("aws_db_instance.main").order).toBe("destroy-first");
    expect(by("aws_launch_template.app").order).toBe("create-first");
    expect(by("aws_iam_role.old").order).toBeUndefined();
  });

  it("explains action_reason and replace_paths", () => {
    const db = s.flagged[0];
    expect(db.replacePaths).toEqual(["engine_version"]);
    expect(db.reason).toBe("A changed attribute cannot be updated in place.");
    expect(db.actions).toEqual(["delete", "create"]);
    expect(s.flagged.find((c) => c.address === "aws_iam_role.old")!.reason).toBe("The resource block was removed from the configuration.");
  });

  it("marks stateful types and lists data source reads", () => {
    expect(s.flagged[0]).toMatchObject({ type: "aws_db_instance", mode: "managed", stateful: true, deposed: false });
    expect(s.creates.map((c) => [c.address, c.stateful, c.highRisk])).toEqual([["aws_instance.web", false, false]]);
    expect(s.updates.map((c) => c.address)).toEqual(["aws_security_group.web"]);
    expect(s.reads).toHaveLength(1);
    expect(s.reads[0]).toMatchObject({ address: "data.aws_ami.ubuntu", mode: "data", kind: "read", stateful: false, highRisk: false });
    expect(s.reads[0].reason).toBe("The data source depends on values that are only known after apply.");
  });

  it("lists output changes, skipping no-ops", () => {
    expect(s.outputs).toEqual([{ name: "url", kind: "update" }]);
  });

  it("keeps the Terraform version and has no notes for an ordinary plan", () => {
    expect(s.terraformVersion).toBe("1.9.5");
    expect(s.notes).toEqual([]);
  });
});

describe("explainPlan: never returns attribute values", () => {
  it("does not copy any before/after/unknown/sensitive/planned/state/config value into the result", () => {
    const serialised = JSON.stringify(explainPlan(MIXED));
    for (const sentinel of SENTINELS) expect(serialised).not.toContain(sentinel);
    expect(serialised).not.toContain("SENTINEL");
    // Sanity check: the input really does hold them.
    for (const sentinel of SENTINELS) expect(MIXED).toContain(sentinel);
  });

  it("holds for empty, output-only and errored plans too", () => {
    const inputs = [
      plan([rc("aws_vpc.main", ["no-op"])]),
      plan([rc("aws_vpc.main", ["no-op"])], { output_changes: { url: { actions: ["create"], after: "SENTINEL-output-after" } } }),
      plan([rc("aws_vpc.main", ["no-op"])], { errored: true }),
      plan([rc("aws_kms_key.k", ["delete"], { deposed: "00abc" })], { errored: true }),
    ];
    for (const input of inputs) expect(JSON.stringify(explainPlan(input))).not.toContain("SENTINEL");
  });
});

describe("explainPlan: high risk", () => {
  it("flags destroy or replace of every stateful type tried, but not create or update", () => {
    for (const type of ["aws_rds_cluster", "aws_dynamodb_table", "aws_ebs_volume", "aws_kms_key", "google_sql_database_instance", "azurerm_storage_account"]) {
      const s = summary(
        explainPlan(plan([rc(`${type}.a`, ["delete"]), rc(`${type}.b`, ["create", "delete"]), rc(`${type}.c`, ["create"]), rc(`${type}.d`, ["update"])])),
      );
      expect(s.flagged.map((c) => [c.address, c.highRisk])).toEqual([
        [`${type}.b`, true],
        [`${type}.a`, true],
      ]);
      expect(s.creates[0]).toMatchObject({ stateful: true, highRisk: false });
      expect(s.updates[0]).toMatchObject({ stateful: true, highRisk: false });
    }
  });

  it("does not flag a deposed object left over from create_before_destroy", () => {
    const s = summary(explainPlan(plan([rc("aws_db_instance.main", ["delete"], { deposed: "1a2b3c" }), rc("aws_s3_bucket.b", ["delete"])])));
    expect(s.flagged.map((c) => [c.address, c.deposed, c.highRisk])).toEqual([
      ["aws_s3_bucket.b", false, true],
      ["aws_db_instance.main", true, false],
    ]);
  });

  it("never treats a data source as stateful", () => {
    const s = summary(explainPlan(plan([rc("data.aws_s3_bucket.b", ["read"])])));
    expect(s.reads[0]).toMatchObject({ stateful: false, highRisk: false });
  });
});

describe("explainPlan: other cases", () => {
  it("adds forgets to Terraform's line", () => {
    const s = summary(explainPlan(plan([rc("aws_s3_bucket.b", ["forget"]), rc("aws_instance.a", ["create"])])));
    expect(s.counts.forget).toBe(1);
    expect(s.forgets.map((c) => c.address)).toEqual(["aws_s3_bucket.b"]);
    expect(s.terraformLine).toBe("Plan: 1 to add, 0 to change, 0 to destroy, 1 to forget.");
    expect(summaryLine(s)).toBe("1 to create, 0 to update, 0 to replace, 0 to destroy, 1 to forget.");
  });

  it("puts unknown action combinations in others with a note", () => {
    const s = summary(explainPlan(plan([rc("aws_instance.a", ["create", "update"])])));
    expect(s.others.map((c) => c.address)).toEqual(["aws_instance.a"]);
    expect(s.notes).toContain("Some changes use an action combination this tool does not recognise. Check them in the text plan.");
    expect(s.terraformLine).toBe("Plan: 0 to add, 0 to change, 0 to destroy.");
  });

  it("notes moved resources", () => {
    const s = summary(
      explainPlan(plan([rc("aws_instance.b", ["update"], { previous_address: "aws_instance.a" }), rc("aws_instance.c", ["update"], { previous_address: "aws_instance.x" })])),
    );
    expect(s.updates[0].previousAddress).toBe("aws_instance.a");
    expect(s.notes).toEqual(["2 resources moved to a new address in this plan."]);
  });

  it("notes an errored plan that still has changes", () => {
    const s = summary(explainPlan(plan([rc("aws_instance.a", ["create"])], { errored: true })));
    expect(s.notes[0]).toMatch(/^Terraform marked this plan as errored/);
  });

  it("builds an address when the plan has none and passes unknown reasons through", () => {
    const s = summary(explainPlan(JSON.stringify({ resource_changes: [{ type: "aws_instance", name: "x", action_reason: "some_new_reason", change: { actions: ["delete"] } }] })));
    expect(s.flagged[0]).toMatchObject({ address: "aws_instance.x", reason: "some_new_reason", mode: "managed" });
    expect(s.terraformVersion).toBeUndefined();
  });

  it("formats replace_paths, dropping entries it cannot read", () => {
    const s = summary(
      explainPlan(
        plan([], {
          resource_changes: [
            rc("aws_instance.a", ["delete", "create"], {}, { replace_paths: [["ebs_block_device", 0, "volume_size"], ["tags", "Name"], [], "bad", [true]] }),
          ],
        }),
      ),
    );
    expect(s.flagged[0].replacePaths).toEqual(["ebs_block_device[0].volume_size", "tags.Name"]);
  });
});

// Regression tests, fixed 2026-12-09. Was: a plan that only imports resources (actions ["no-op"] with change.importing)
// or only shows drift (resource_drift) was reported as "No changes".
describe("explainPlan: imports", () => {
  /** Shape of `terraform show -json` from Terraform 1.15.5 for two import blocks on terraform_data resources. */
  const IMPORT_ONLY = plan([
    rc("terraform_data.a", ["no-op"], { provider_name: "terraform.io/builtin/terraform" }, { importing: { id: "SENTINEL-import-id-a" } }),
    rc("terraform_data.b", ["no-op"], { provider_name: "terraform.io/builtin/terraform" }, { importing: { id: "SENTINEL-import-id-b" } }),
  ]);

  it("lists and counts an import-only plan instead of calling it empty", () => {
    const s = summary(explainPlan(IMPORT_ONLY));
    expect(s.counts.import).toBe(2);
    expect(s.imports.map((c) => c.address)).toEqual(["terraform_data.a", "terraform_data.b"]);
    expect(s.imports.every((c) => c.kind === "import" && c.importing)).toBe(true);
    expect(s.terraformLine).toBe("Plan: 2 to import, 0 to add, 0 to change, 0 to destroy.");
    expect(summaryLine(s)).toBe("2 to import, 0 to create, 0 to update, 0 to replace, 0 to destroy.");
    expect(s.flagged).toEqual([]);
  });

  it("counts an import that is also updated once as an import and once as an update", () => {
    const s = summary(
      explainPlan(plan([rc("aws_s3_bucket.logs", ["update"], {}, { importing: { id: "logs" } }), rc("aws_instance.a", ["create"])])),
    );
    expect(s.counts).toMatchObject({ import: 1, update: 1, create: 1 });
    expect(s.updates[0]).toMatchObject({ address: "aws_s3_bucket.logs", importing: true });
    expect(s.imports).toEqual([]);
    expect(s.terraformLine).toBe("Plan: 1 to import, 1 to add, 1 to change, 0 to destroy.");
  });

  it("never returns the import ID", () => {
    expect(JSON.stringify(explainPlan(IMPORT_ONLY))).not.toContain("SENTINEL");
    expect(redactPlan(IMPORT_ONLY)).not.toContain("SENTINEL");
  });

  it("keeps imports in share links", () => {
    expect(explainPlan(redactPlan(IMPORT_ONLY)!)).toEqual(explainPlan(IMPORT_ONLY));
  });
});

describe("explainPlan: drift", () => {
  const drift = (address: string, actions: string[]) => {
    const { address: a, mode, type, name, change } = rc(address, actions) as { address: string; mode: string; type: string; name: string; change: Change };
    return { address: a, mode, type, name, change };
  };
  const DRIFT_ONLY = plan([rc("aws_instance.web", ["no-op"])], {
    resource_drift: [drift("aws_instance.web", ["update"]), drift("aws_s3_bucket.tmp", ["delete"])],
  });

  it("says when nothing is planned but resources changed outside Terraform", () => {
    const s = summary(explainPlan(DRIFT_ONLY));
    expect(s.drift).toEqual([
      { address: "aws_instance.web", type: "aws_instance", kind: "update" },
      { address: "aws_s3_bucket.tmp", type: "aws_s3_bucket", kind: "destroy" },
    ]);
    expect(summaryLine(s)).toBe("No changes planned. 2 resources changed outside of Terraform.");
    expect(s.terraformLine).toBe("No changes. Your infrastructure matches the configuration.");
    expect(s.notes.join(" ")).toMatch(/changed outside of Terraform/);
  });

  it("reads a refresh-only plan that has resource_drift and no resource_changes", () => {
    const s = summary(explainPlan(JSON.stringify({ format_version: "1.2", resource_drift: [drift("aws_instance.web", ["update"])] })));
    expect(s.drift).toHaveLength(1);
  });

  it("notes drift next to planned changes", () => {
    const s = summary(explainPlan(plan([rc("aws_instance.web", ["update"])], { resource_drift: [drift("aws_instance.web", ["update"])] })));
    expect(s.counts.update).toBe(1);
    expect(s.drift).toHaveLength(1);
    expect(s.notes.join(" ")).toMatch(/1 resource changed outside of Terraform/);
  });

  it("keeps drift in share links without its values", () => {
    const redacted = redactPlan(DRIFT_ONLY)!;
    expect(redacted).not.toContain("SENTINEL");
    expect(explainPlan(redacted)).toEqual(explainPlan(DRIFT_ONLY));
  });
});

describe("explainPlan: empty plans", () => {
  it("reports no changes when everything is a no-op or there are no resource changes", () => {
    const msg = { empty: "No changes. Your infrastructure matches the configuration." };
    expect(explainPlan(plan([rc("aws_vpc.main", ["no-op"])]))).toEqual(msg);
    expect(explainPlan(plan([]))).toEqual(msg);
    expect(explainPlan(JSON.stringify({ format_version: "1.2", planned_values: {} }))).toEqual(msg);
  });

  it("mentions output-only changes", () => {
    expect(
      explainPlan(plan([], { output_changes: { a: { actions: ["create"] }, b: { actions: ["update"] }, c: { actions: ["no-op"] } } })),
    ).toEqual({ empty: "No changes to infrastructure. Only 2 outputs will change." });
    expect(explainPlan(plan([], { output_changes: { a: { actions: ["delete"] } } }))).toEqual({
      empty: "No changes to infrastructure. Only 1 output will change.",
    });
  });

  it("turns an errored plan with no changes into an error", () => {
    const r = explainPlan(plan([], { errored: true }));
    expect(r).toHaveProperty("error");
    expect((r as { error: string }).error).toMatch(/^Terraform marked this plan as errored/);
  });
});

describe("explainPlan: input that is not a plan", () => {
  const err = (text: string) => {
    const r = explainPlan(text);
    if (!("error" in r)) throw new Error("expected an error");
    return r.error;
  };

  it("asks for input when empty", () => {
    expect(err("")).toBe("Paste the JSON from terraform show -json plan.out.");
    expect(err("   \n")).toBe("Paste the JSON from terraform show -json plan.out.");
  });

  it("reports invalid JSON", () => {
    expect(err("{not json")).toMatch(/^This is not valid JSON: /);
    expect(err('{"resource_changes": [}')).toMatch(/^This is not valid JSON: /);
  });

  it("recognises the text output of terraform plan", () => {
    for (const text of [
      "Terraform used the selected providers to generate the following execution plan.",
      "Plan: 1 to add, 0 to change, 0 to destroy.",
      "  # aws_instance.web will be created",
      "+ resource \"aws_instance\" \"web\" {",
      "No changes. Your infrastructure matches the configuration.",
      // Terraform 1.15.5, import blocks: the text starts with the import progress lines.
      'terraform_data.a: Preparing import... [id=aaa]\nterraform_data.a: Refreshing state... [id=aaa]\n\n  # terraform_data.a will be imported\n\nPlan: 1 to import, 0 to add, 0 to change, 0 to destroy.',
      "aws_instance.web: Refreshing state... [id=i-0123]\n\nNote: Objects have changed outside of Terraform",
      "Note: Objects have changed outside of Terraform",
    ]) {
      expect(err(text)).toMatch(/^This looks like the text output of terraform plan/);
    }
  });

  it("wants a JSON object", () => {
    for (const text of ["[]", "42", '"plan"', "null"]) {
      expect(err(text)).toBe("A Terraform plan is a JSON object with format_version and resource_changes.");
    }
  });

  it("recognises a state file from terraform show -json", () => {
    expect(err(JSON.stringify({ format_version: "1.0", terraform_version: "1.9.5", values: { root_module: {} } }))).toMatch(/^This is a state file, not a plan/);
    expect(err(JSON.stringify({ format_version: "1.0", terraform_version: "1.9.5" }))).toMatch(/^This is a state file, not a plan/);
  });

  it("recognises a raw terraform.tfstate", () => {
    expect(err(JSON.stringify({ version: 4, serial: 12, lineage: "x", resources: [] }))).toMatch(/^This is a raw terraform.tfstate file/);
  });

  it("recognises an IAM policy and other JSON", () => {
    expect(err(JSON.stringify({ Version: "2012-10-17", Statement: [] }))).toBe("This looks like an IAM policy, not a Terraform plan.");
    expect(err(JSON.stringify({ foo: 1 }))).toMatch(/^No resource_changes found/);
  });

  it("rejects malformed resource_changes", () => {
    expect(err(JSON.stringify({ resource_changes: {} }))).toBe("resource_changes should be a list.");
    expect(err(JSON.stringify({ resource_changes: [{ address: "a.b" }] }))).toBe("resource_changes[0] has no change object.");
    expect(err(JSON.stringify({ resource_changes: [{ change: { actions: ["create"] } }, "x"] }))).toBe("resource_changes[1] has no change object.");
  });

  it("does not echo state values in the state-file error", () => {
    const text = JSON.stringify({ format_version: "1.0", terraform_version: "1.9.5", values: { password: "SENTINEL-state" } });
    expect(JSON.stringify(explainPlan(text))).not.toContain("SENTINEL");
  });
});

describe("classify", () => {
  it.each([
    [["no-op"], null],
    [[], null],
    [["create"], { kind: "create" }],
    [["update"], { kind: "update" }],
    [["delete"], { kind: "destroy" }],
    [["read"], { kind: "read" }],
    [["forget"], { kind: "forget" }],
    [["delete", "create"], { kind: "replace", order: "destroy-first" }],
    [["create", "delete"], { kind: "replace", order: "create-first" }],
    [["update", "delete"], { kind: "other" }],
  ])("%j → %j", (actions, expected) => {
    expect(classify(actions)).toEqual(expected);
  });
});

describe("formatPath", () => {
  it.each([
    [["engine_version"], "engine_version"],
    [["ebs_block_device", 0, "volume_size"], "ebs_block_device[0].volume_size"],
    [["tags", "Name"], "tags.Name"],
    [["tags", "my key"], 'tags["my key"]'],
    [[0, "name"], "[0].name"],
    [[], null],
    ["engine_version", null],
    [[null], null],
  ])("%j → %j", (path, expected) => {
    expect(formatPath(path)).toBe(expected);
  });
});

describe("describeOrder", () => {
  it("describes both orders, defaulting to Terraform's destroy-first", () => {
    expect(describeOrder("create-first")).toMatch(/^Create before destroy/);
    expect(describeOrder("destroy-first")).toMatch(/^Destroy before create/);
    expect(describeOrder(undefined)).toMatch(/^Destroy before create/);
  });
});

describe("redactPlan", () => {
  it("keeps everything the explanation needs", () => {
    const redacted = redactPlan(MIXED);
    expect(redacted).not.toBeNull();
    expect(explainPlan(redacted!)).toEqual(explainPlan(MIXED));
  });

  it("drops every attribute value, so a share link cannot leak one", () => {
    const redacted = redactPlan(MIXED)!;
    for (const sentinel of SENTINELS) expect(redacted).not.toContain(sentinel);
    for (const key of ["before", "after", "after_unknown", "variables", "planned_values", "prior_state", "configuration"])
      expect(redacted).not.toContain(`"${key}"`);
  });

  it("keeps moved, deposed and errored details", () => {
    const text = plan(
      [
        rc("aws_instance.new", ["no-op"], { previous_address: "aws_instance.old" }),
        rc("aws_instance.web", ["delete"], { deposed: "00000001" }),
        rc("aws_instance.app", ["update"]),
      ],
      { errored: true },
    );
    expect(explainPlan(redactPlan(text)!)).toEqual(explainPlan(text));
  });

  it("returns null for text that is not a plan", () => {
    expect(redactPlan("not json")).toBeNull();
    expect(redactPlan("[]")).toBeNull();
    expect(redactPlan(JSON.stringify({ Statement: [] }))).toBeNull();
  });
});

// Regression test, fixed 2026-12-09. Was: a plan whose only change is a moved block (actions ["no-op"] with
// previous_address) was reported as "No changes", so the move was not mentioned.
describe("explainPlan: moves", () => {
  const MOVE_ONLY = plan([{ ...rc("aws_s3_bucket.logs", ["no-op"]), previous_address: "aws_s3_bucket.old" }]);

  it("lists a move-only plan instead of calling it empty", () => {
    const s = summary(explainPlan(MOVE_ONLY));
    expect(s.counts.move).toBe(1);
    expect(s.moves).toMatchObject([{ address: "aws_s3_bucket.logs", previousAddress: "aws_s3_bucket.old", kind: "move" }]);
    expect(s.terraformLine).toBe("Plan: 0 to add, 0 to change, 0 to destroy.");
    expect(summaryLine(s)).toBe("1 to move, 0 to create, 0 to update, 0 to replace, 0 to destroy.");
  });

  it("keeps moves in share links", () => {
    expect(explainPlan(redactPlan(MOVE_ONLY)!)).toEqual(explainPlan(MOVE_ONLY));
  });

  it("still ignores a no-op that did not move", () => {
    expect(explainPlan(plan([rc("aws_s3_bucket.logs", ["no-op"])]))).toHaveProperty("empty");
  });
});
