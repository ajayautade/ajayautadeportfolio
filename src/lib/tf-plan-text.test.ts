import { describe, expect, it } from "vitest";
import { explainPlan, planMarkdown, redactPlan, type PlanSummary } from "./tf-plan";
import { looksLikePlanText } from "./tf-plan-text";

const PLAN = `aws_instance.web: Refreshing state... [id=i-0123]

Note: Objects have changed outside of Terraform

Terraform detected the following changes made outside of Terraform since the
last "terraform apply" which may have affected this plan:

  # aws_sqs_queue.jobs has changed
  ~ resource "aws_sqs_queue" "jobs" {
        id   = "SENTINEL"
      ~ tags = {
          + "Env" = "SENTINEL"
        }
    }

─────────────────────────────────────────────────────────────────────────────

Terraform used the selected providers to generate the following execution
plan. Resource actions are indicated with the following symbols:
  + create
  ~ update in-place
-/+ destroy and then create replacement

Terraform will perform the following actions:

  # data.aws_ami.ubuntu will be read during apply
  # (config refers to values not yet known)
 <= data "aws_ami" "ubuntu" {
      + id = (known after apply)
    }

  # aws_db_instance.main must be replaced
-/+ resource "aws_db_instance" "main" {
      ~ address    = "SENTINEL" -> (known after apply)
      ~ identifier = "SENTINEL" -> "SENTINEL-2" # forces replacement
      ~ password   = (sensitive value)
        name       = "SENTINEL"
        # (42 unchanged attributes hidden)
    }

  # aws_launch_template.app is tainted, so must be replaced
+/- resource "aws_launch_template" "app" {
      ~ id = "SENTINEL" -> (known after apply)
    }

  # aws_iam_user.old[0] will be destroyed
  # (because index [0] is out of range for count)
  - resource "aws_iam_user" "old" {
      - name = "SENTINEL" -> null
      - tags = {
          - "a" = "SENTINEL"
        } -> null
    }

  # module.web["a.b"].aws_instance.web will be updated in-place
  ~ resource "aws_instance" "web" {
        id                     = "SENTINEL"
      ~ instance_type          = "SENTINEL" -> "SENTINEL-2"
      ~ tags                   = {
          ~ "Name" = "SENTINEL" -> "SENTINEL-2"
            "Env"  = "SENTINEL"
        }
      ~ user_data              = <<-EOT
            #!/bin/bash
          - echo SENTINEL
          + echo SENTINEL-2
          ~ fake = 1 -> 2
        EOT
      ~ vpc_security_group_ids = [
          - "SENTINEL",
          + "SENTINEL-2",
        ]
      ~ policy                 = jsonencode(
          ~ {
              ~ Statement = "SENTINEL" -> "SENTINEL-2"
            }
        )

      ~ root_block_device {
          ~ volume_size = 8 -> 20
            # (5 unchanged attributes hidden)
        }

      + ebs_block_device {
          + volume_size = 10
        }
    }

  # aws_s3_bucket.new will be created
  + resource "aws_s3_bucket" "new" {
      + bucket = "SENTINEL"
    }

Plan: 3 to add, 1 to change, 3 to destroy.

Changes to Outputs:
  ~ url = "SENTINEL" -> (known after apply)
`;

const read = (text: string): PlanSummary => {
  const r = explainPlan(text);
  if ("error" in r || "empty" in r) throw new Error(JSON.stringify(r));
  return r;
};

describe("a plan as text", () => {
  const plan = read(PLAN);

  it("sorts the changes and repeats Terraform's own totals", () => {
    expect(plan.counts).toEqual({ create: 1, update: 1, replace: 2, destroy: 1, read: 1, forget: 0, import: 0, move: 0 });
    expect(plan.terraformLine).toBe("Plan: 3 to add, 1 to change, 3 to destroy.");
    expect(plan.flagged[0]).toMatchObject({ address: "aws_db_instance.main", highRisk: true, order: "destroy-first", replacePaths: ["identifier"] });
    expect(plan.flagged.find((c) => c.address === "aws_launch_template.app")).toMatchObject({ order: "create-first" });
    expect(plan.reads[0]).toMatchObject({ address: "data.aws_ami.ubuntu", mode: "data", type: "aws_ami" });
    expect(plan.outputs).toEqual([{ name: "url", kind: "update" }]);
    expect(plan.drift).toEqual([{ address: "aws_sqs_queue.jobs", type: "aws_sqs_queue", kind: "update" }]);
    expect(plan.notes.some((n) => n.includes("missing"))).toBe(false);
  });

  it("keeps Terraform's reasons", () => {
    expect(plan.flagged.find((c) => c.address === "aws_iam_user.old[0]")?.reason).toContain("count");
    expect(plan.flagged.find((c) => c.address === "aws_launch_template.app")?.reason).toContain("tainted");
  });

  it("names the changed attributes, not what is inside a list, a heredoc or jsonencode", () => {
    const web = plan.updates[0];
    expect(web).toMatchObject({ address: 'module.web["a.b"].aws_instance.web', type: "aws_instance" });
    expect(web.attributes.map((a) => a.path)).toEqual(["instance_type", "tags.Name", "user_data", "vpc_security_group_ids", "policy", "root_block_device.volume_size", "ebs_block_device"]);
    expect(plan.flagged[0].attributes).toEqual([
      { path: "identifier", forcesReplacement: true, unknown: false, sensitive: false },
      { path: "password", forcesReplacement: false, unknown: false, sensitive: true },
      { path: "address", forcesReplacement: false, unknown: true, sensitive: false },
    ]);
  });

  it("never returns a value, also in a share link or as Markdown", () => {
    expect(JSON.stringify(plan)).not.toContain("SENTINEL");
    expect(redactPlan(PLAN)).not.toContain("SENTINEL");
    expect(planMarkdown(plan)).not.toContain("SENTINEL");
  });

  it("gives the same result through a share link", () => {
    expect(read(redactPlan(PLAN)!)).toEqual(plan);
  });

  it("reads a CI log with times and colours", () => {
    const log = PLAN.split("\n")
      .map((line) => `2026-12-26T07:03:06.1234567Z \u001b[1m${line}\u001b[0m`)
      .join("\r\n");
    expect(read(log)).toEqual(plan);
  });

  it("says so when part of the plan is missing", () => {
    const cut = PLAN.slice(PLAN.indexOf("  # aws_iam_user.old[0]"));
    expect(read(cut).notes[0]).toMatch(/^Part of the plan is missing.*3 to add, 1 to change and 3 to destroy, but only 1, 1 and 1 are here/);
  });

  it("handles imports, moves, forgotten and deposed objects", () => {
    const plan = read(`  # aws_s3_bucket.a will be imported
    resource "aws_s3_bucket" "a" {
        bucket = "x"
    }

  # aws_s3_bucket.b will be updated in-place
  # (imported from "b")
  ~ resource "aws_s3_bucket" "b" {
      ~ force_destroy = false -> true
    }

  # aws_vpc.old has moved to aws_vpc.main
    resource "aws_vpc" "main" {
        id = "x"
    }

  # aws_instance.c (deposed object 1a2b3c4d) will be destroyed
  # (left over from a partially-failed replacement of this instance)
  - resource "aws_instance" "c" {
      - id = "x" -> null
    }

  # aws_iam_role.d will no longer be managed by Terraform, but will not be destroyed
  # (destroy = false is set in the configuration)
  . resource "aws_iam_role" "d" {
        id = "x"
    }

Plan: 2 to import, 0 to add, 1 to change, 1 to destroy.`);
    expect(plan.counts).toMatchObject({ import: 2, update: 1, move: 1, destroy: 1, forget: 1 });
    expect(plan.moves[0]).toMatchObject({ address: "aws_vpc.main", previousAddress: "aws_vpc.old" });
    expect(plan.flagged[0]).toMatchObject({ address: "aws_instance.c", deposed: true, highRisk: false });
  });

  it("knows a plan without changes", () => {
    expect(explainPlan("aws_vpc.a: Refreshing state... [id=x]\n\nNo changes. Your infrastructure matches the configuration.")).toEqual({ empty: "No changes. Your infrastructure matches the configuration." });
  });

  it("asks for the rest when only the start or the last line is there", () => {
    expect(explainPlan("aws_vpc.a: Refreshing state... [id=x]")).toMatchObject({ error: expect.stringContaining("without the part that lists the changes") });
    expect(explainPlan("Plan: 1 to add, 0 to change, 0 to destroy.")).toMatchObject({ error: expect.stringContaining("without the part that lists the changes") });
  });

  it("does not take JSON for text", () => {
    expect(looksLikePlanText('{"a": "Plan: 1 to add, 0 to change, 0 to destroy."}')).toBe(false);
  });
});
