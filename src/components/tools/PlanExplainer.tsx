"use client";

import { useDeferredValue, useMemo, useRef, useState } from "react";
import { Check, Copy } from "lucide-react";
import {
  describeAttribute,
  describeOrder,
  explainPlan,
  planMarkdown,
  redactPlan,
  summaryLine,
  type ChangeKind,
  type PlannedChange,
} from "@/lib/tf-plan";
import { fromBase64Url, toBase64Url } from "@/lib/share";
import { trackEvent } from "@/lib/track";
import InputProblem from "./InputProblem";
import PasteBox, { useHandOff } from "./PasteBox";
import ResultActions, { useSharedHash } from "./ResultActions";

const SHARE_KEYS = ["plan"];

/** Small plans in the documented `terraform show -json` format. Values are dummies; the tool never reads them. */
/** What people have at hand most often: the lines terraform plan printed, here from a CI log. */
const TEXT_EXAMPLE = `Terraform will perform the following actions:

  # aws_db_instance.main must be replaced
-/+ resource "aws_db_instance" "main" {
      ~ address           = "main.abc123.eu-west-1.rds.amazonaws.com" -> (known after apply)
      ~ allocated_storage = 50 -> 100
      ~ identifier        = "main" -> "main-v2" # forces replacement
        name              = "shop"
        # (42 unchanged attributes hidden)
    }

  # aws_iam_user.old_ci will be destroyed
  # (because aws_iam_user.old_ci is not in configuration)
  - resource "aws_iam_user" "old_ci" {
      - name = "old-ci" -> null
    }

  # aws_instance.web will be updated in-place
  ~ resource "aws_instance" "web" {
        id            = "i-0abc123def4567890"
      ~ instance_type = "t3.small" -> "t3.medium"
      ~ tags          = {
          ~ "Name" = "web" -> "web-1"
        }
        # (30 unchanged attributes hidden)
    }

Plan: 1 to add, 1 to change, 2 to destroy.`;

const EXAMPLES: { label: string; plan: object }[] = [
  {
    label: "Database replaced",
    plan: {
      format_version: "1.2",
      terraform_version: "1.9.5",
      resource_changes: [
        {
          address: "aws_db_instance.main",
          mode: "managed",
          type: "aws_db_instance",
          name: "main",
          provider_name: "registry.terraform.io/hashicorp/aws",
          change: {
            actions: ["delete", "create"],
            before: { identifier: "app-db", engine: "postgres", db_subnet_group_name: "app-db-old" },
            after: { identifier: "app-db", engine: "postgres", db_subnet_group_name: "app-db" },
            after_unknown: { id: true, endpoint: true },
            replace_paths: [["db_subnet_group_name"]],
          },
          action_reason: "replace_because_cannot_update",
        },
        {
          address: "aws_db_subnet_group.app",
          mode: "managed",
          type: "aws_db_subnet_group",
          name: "app",
          provider_name: "registry.terraform.io/hashicorp/aws",
          change: { actions: ["create"], before: null, after: { name: "app-db" }, after_unknown: { id: true, arn: true } },
        },
        {
          address: "aws_security_group.db",
          mode: "managed",
          type: "aws_security_group",
          name: "db",
          provider_name: "registry.terraform.io/hashicorp/aws",
          change: {
            actions: ["update"],
            before: { description: "db", ingress: [{ cidr_blocks: ["10.0.0.0/16"], from_port: 5432 }], tags: { Name: "db" } },
            after: { description: "db", ingress: [{ cidr_blocks: ["10.0.0.0/16", "10.1.0.0/16"], from_port: 5432 }], tags: { Name: "app-db" } },
            after_unknown: {},
          },
        },
        {
          address: 'module.web.aws_ecs_service.app["api"]',
          module_address: "module.web",
          mode: "managed",
          type: "aws_ecs_service",
          name: "app",
          index: "api",
          provider_name: "registry.terraform.io/hashicorp/aws",
          change: { actions: ["update"], before: { desired_count: 2 }, after: { desired_count: 3 }, after_unknown: {} },
        },
        {
          address: "aws_cloudwatch_metric_alarm.db_cpu",
          mode: "managed",
          type: "aws_cloudwatch_metric_alarm",
          name: "db_cpu",
          provider_name: "registry.terraform.io/hashicorp/aws",
          change: { actions: ["create"], before: null, after: { alarm_name: "db-cpu-high" }, after_unknown: { id: true } },
        },
        {
          address: "aws_s3_bucket.old_reports",
          mode: "managed",
          type: "aws_s3_bucket",
          name: "old_reports",
          provider_name: "registry.terraform.io/hashicorp/aws",
          change: { actions: ["delete"], before: { bucket: "example-old-reports" }, after: null, after_unknown: {} },
          action_reason: "delete_because_no_resource_config",
        },
        {
          address: "aws_instance.bastion",
          mode: "managed",
          type: "aws_instance",
          name: "bastion",
          provider_name: "registry.terraform.io/hashicorp/aws",
          change: {
            actions: ["create", "delete"],
            before: { ami: "ami-0aaa1111bbbb2222c" },
            after: { ami: "ami-0ddd3333eeee4444f" },
            after_unknown: { id: true },
            replace_paths: [["ami"]],
          },
          action_reason: "replace_because_cannot_update",
        },
        {
          address: "data.aws_iam_policy_document.assume",
          mode: "data",
          type: "aws_iam_policy_document",
          name: "assume",
          provider_name: "registry.terraform.io/hashicorp/aws",
          change: { actions: ["read"], before: null, after: {}, after_unknown: { json: true } },
          action_reason: "read_because_config_unknown",
        },
      ],
      output_changes: {
        db_endpoint: { actions: ["update"], before: "app-db.example.us-east-1.rds.amazonaws.com:5432", after_unknown: true },
      },
    },
  },
  {
    label: "New network",
    plan: {
      format_version: "1.2",
      terraform_version: "1.9.5",
      resource_changes: [
        {
          address: "aws_vpc.main",
          mode: "managed",
          type: "aws_vpc",
          name: "main",
          provider_name: "registry.terraform.io/hashicorp/aws",
          change: { actions: ["create"], before: null, after: { cidr_block: "10.0.0.0/16" }, after_unknown: { id: true } },
        },
        ...[0, 1].map((index) => ({
          address: `aws_subnet.public[${index}]`,
          mode: "managed",
          type: "aws_subnet",
          name: "public",
          index,
          provider_name: "registry.terraform.io/hashicorp/aws",
          change: { actions: ["create"], before: null, after: { cidr_block: `10.0.${index}.0/24` }, after_unknown: { id: true, vpc_id: true } },
        })),
        {
          address: "aws_internet_gateway.main",
          mode: "managed",
          type: "aws_internet_gateway",
          name: "main",
          provider_name: "registry.terraform.io/hashicorp/aws",
          change: { actions: ["create"], before: null, after: {}, after_unknown: { id: true, vpc_id: true } },
        },
        {
          address: "aws_route_table.public",
          mode: "managed",
          type: "aws_route_table",
          name: "public",
          provider_name: "registry.terraform.io/hashicorp/aws",
          change: { actions: ["create"], before: null, after: {}, after_unknown: { id: true, vpc_id: true } },
        },
      ],
      output_changes: {
        vpc_id: { actions: ["create"], before: null, after_unknown: true },
        public_subnet_ids: { actions: ["create"], before: null, after_unknown: true },
      },
    },
  },
];

const pretty = (o: object) => JSON.stringify(o, null, 2);

const PLAN_EXAMPLES = [
  { label: "Text from a terminal", text: TEXT_EXAMPLE },
  ...EXAMPLES.map((example) => ({ label: example.label, text: pretty(example.plan) })),
];

const KIND_LABEL: Record<ChangeKind, string> = {
  create: "Create",
  update: "Update in place",
  replace: "Replace",
  destroy: "Destroy",
  read: "Read data source",
  forget: "Forget (removed from state, not destroyed)",
  import: "Import (added to state, not changed)",
  move: "Move (new address, not changed)",
  other: "Other",
};

const OUTPUT_LABEL: Partial<Record<ChangeKind, string>> = { create: "new", update: "changes", destroy: "removed" };

/** Attributes shown before the rest fold away. */
const ATTRIBUTES_OPEN = 8;

function AttributeItems({ items }: { items: PlannedChange["attributes"] }) {
  return items.map((a) => {
    const mark = describeAttribute(a);
    return (
      <li key={a.path} className="[overflow-wrap:anywhere]">
        <code className={`font-mono ${a.forcesReplacement ? "text-text-primary" : "text-text-secondary"}`}>{a.path}</code>
        {mark && <span className="ml-1.5 text-text-tertiary">{mark}</span>}
      </li>
    );
  });
}

/** Names of the attributes that change. Never their values. */
function AttributeList({ change }: { change: PlannedChange }) {
  const { attributes, attributesOmitted } = change;
  if (attributes.length === 0) return null;
  const open = attributes.slice(0, ATTRIBUTES_OPEN);
  const folded = attributes.slice(ATTRIBUTES_OPEN);
  return (
    <div className="mt-2 text-sm">
      <span className="text-text-tertiary">Changes:</span>
      <ul className="mt-1 space-y-0.5">
        <AttributeItems items={open} />
      </ul>
      {folded.length > 0 && (
        <details className="mt-1">
          <summary className="hit cursor-pointer text-text-tertiary hover:text-text-primary">
            {folded.length + attributesOmitted} more
          </summary>
          <ul className="mt-1 space-y-0.5">
            <AttributeItems items={folded} />
          </ul>
          {attributesOmitted > 0 && <p className="mt-1 text-text-tertiary">and {attributesOmitted} not listed</p>}
        </details>
      )}
      {folded.length === 0 && attributesOmitted > 0 && <p className="mt-1 text-text-tertiary">and {attributesOmitted} more</p>}
    </div>
  );
}

/** Copies the Markdown summary for a pull request comment and confirms for two seconds. */
function CopyMarkdownButton({ text }: { text: () => string }) {
  const [status, setStatus] = useState<"idle" | "copied" | "failed">("idle");

  async function copy() {
    try {
      await navigator.clipboard.writeText(text());
      setStatus("copied");
      trackEvent("code_copied", { tool: "tf-plan" });
    } catch {
      setStatus("failed");
    }
    setTimeout(() => setStatus("idle"), 2000);
  }

  return (
    <button type="button" onClick={copy} className="btn-outline" aria-live="polite">
      {status === "copied" ? <Check className="h-4 w-4" aria-hidden="true" /> : <Copy className="h-4 w-4" aria-hidden="true" />}
      {status === "copied" ? "Copied" : status === "failed" ? "Could not copy" : "Copy as Markdown"}
    </button>
  );
}

function ChangeList({ title, items }: { title: string; items: PlannedChange[] }) {
  if (items.length === 0) return null;
  return (
    <div className="mt-8">
      <h3 className="type-eyebrow text-text-secondary">
        {title} <span className="text-text-tertiary">({items.length})</span>
      </h3>
      <ul className="mt-3 border-t border-border">
        {items.map((c) => (
          <li key={`${c.address}-${c.deposed}`} className="border-b border-border py-3">
            <span className="block [overflow-wrap:anywhere] font-mono text-sm text-text-primary">{c.address}</span>
            <span className="mt-0.5 block text-sm text-text-tertiary">
              {c.mode === "data" ? "data source " : ""}
              <span className="font-mono">{c.type}</span>
              {c.previousAddress && (
                <>
                  , moved from <span className="[overflow-wrap:anywhere] font-mono">{c.previousAddress}</span>
                </>
              )}
              {c.importing && c.kind !== "import" && <>, imported by this plan</>}
              {c.kind === "other" && <>, actions {c.actions.join(", ")}</>}
            </span>
            <AttributeList change={c} />
          </li>
        ))}
      </ul>
    </div>
  );
}

export default function PlanExplainer() {
  const [input, setInput] = useState(PLAN_EXAMPLES[0].text);
  const deferred = useDeferredValue(input);
  const used = useRef(false);
  const result = useMemo(() => explainPlan(deferred), [deferred]);

  // Links carry the redacted plan only: addresses, types and actions, never attribute values.
  useHandOff("terraform-plan-explainer", "plan-input", change);

  useSharedHash(SHARE_KEYS, (params) => {
    const encoded = params.get("plan");
    const text = encoded === null ? null : fromBase64Url(encoded);
    const redacted = text === null ? null : redactPlan(text);
    if (redacted !== null) setInput(pretty(JSON.parse(redacted)));
  });

  function change(value: string) {
    setInput(value);
    if (!used.current) {
      used.current = true;
      trackEvent("tool_used", { tool: "tf-plan" });
    }
  }

  // Counts and flagged addresses only. Never attribute values, which can hold secrets.
  const summary =
    "counts" in result
      ? [
          `Terraform plan explained: ${summaryLine(result)}`,
          ...result.flagged.map(
            (c) => `- ${c.kind === "replace" ? "Replace" : "Destroy"}${c.highRisk ? " (high risk, stateful)" : ""}: ${c.address}`,
          ),
        ].join("\n")
      : "";

  return (
    <div className="grid gap-x-14 gap-y-12 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
      <div className="min-w-0">
        <PasteBox
          id="plan-input"
          tool="terraform-plan-explainer"
          label="Terraform plan"
          hint="the text or the JSON"
          placeholder="Paste what terraform plan printed, or the JSON plan, here"
          value={input}
          onChange={change}
          examples={PLAN_EXAMPLES}
          accept=".json,.txt"
          rows={20}
          error={"error" in result ? result.error : undefined}
          resultId="plan-result"
          resultText="See what it does"
          describedBy="plan-privacy"
        />
        <p id="plan-privacy" className="mt-3 text-sm text-text-tertiary">
          Only addresses, types, actions and attribute names are shown. Attribute values are never displayed, and
          share links and the Markdown copy carry only the names of changed attributes, because plans can contain
          passwords and keys.
        </p>
      </div>

      <section aria-labelledby="plan-result" aria-live="polite" className="min-w-0 self-start">
        <h2 id="plan-result" className="type-eyebrow text-text-tertiary">
          What this plan does
        </h2>
        {"error" in result ? (
          <InputProblem id="plan-input-error" tool="terraform-plan-explainer" text={input} error={result.error} className="max-lg:hidden" />
        ) : "empty" in result ? (
          <p className="mt-4 type-card-title text-text-primary">{result.empty}</p>
        ) : (
          <>
            <p className="mt-3 type-card-title text-text-primary text-pretty">{summaryLine(result)}</p>
            <p className="mt-2 font-mono text-xs text-text-tertiary">
              Terraform would print: {result.terraformLine}
              {result.terraformVersion ? ` (Terraform ${result.terraformVersion})` : ""}
            </p>

            {result.notes.length > 0 && (
              <ul className="mt-4 space-y-2 border-l-2 border-primary pl-4 text-sm text-text-secondary">
                {result.notes.map((n) => (
                  <li key={n}>{n}</li>
                ))}
              </ul>
            )}

            {result.flagged.length > 0 ? (
              <div className="mt-8">
                <h3 className="type-eyebrow text-text-secondary">
                  Flagged first <span className="text-text-tertiary">({result.flagged.length})</span>
                </h3>
                <ol className="mt-3 space-y-4">
                  {result.flagged.map((c) => (
                    <li key={`${c.address}-${c.deposed}`} className="panel p-5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className={`tech-pill ${c.highRisk ? "bg-text-primary text-bg" : ""}`}>
                          {c.highRisk ? "High risk" : c.kind === "replace" ? "Replace" : "Destroy"}
                        </span>
                        {c.highRisk && <span className="tech-pill">{KIND_LABEL[c.kind]}</span>}
                        <span className="font-mono text-xs text-text-tertiary">{c.type}</span>
                      </div>
                      <p className="mt-3 [overflow-wrap:anywhere] font-mono text-sm text-text-primary">{c.address}</p>
                      <ul className="mt-3 space-y-1.5 text-sm text-text-secondary">
                        {c.kind === "replace" && <li>{describeOrder(c.order)}</li>}
                        {c.replacePaths.length > 0 && (
                          <li>
                            Forced by a change to{" "}
                            {c.replacePaths.map((p, i) => (
                              <span key={p}>
                                {i > 0 && ", "}
                                <code className="font-mono text-text-primary">{p}</code>
                              </span>
                            ))}
                            .
                          </li>
                        )}
                        {c.reason && <li>{c.reason}</li>}
                        {c.deposed && <li>This is a deposed object: the old copy left over from an earlier create before destroy.</li>}
                        {c.attributes.length > 0 && (
                          <li>
                            <AttributeList change={c} />
                          </li>
                        )}
                        {c.highRisk && (
                          <li className="text-text-primary">
                            This type holds data. {c.kind === "replace" ? "Replacing" : "Destroying"} it loses that data
                            unless you have a backup or snapshot.
                          </li>
                        )}
                      </ul>
                    </li>
                  ))}
                </ol>
              </div>
            ) : (
              <p className="mt-6 text-sm text-text-secondary">Nothing is destroyed or replaced.</p>
            )}

            <ChangeList title="Create" items={result.creates} />
            <ChangeList title="Update in place" items={result.updates} />
            <ChangeList title="Read data source" items={result.reads} />
            <ChangeList title={KIND_LABEL.forget} items={result.forgets} />
            <ChangeList title={KIND_LABEL.import} items={result.imports} />
            <ChangeList title={KIND_LABEL.move} items={result.moves} />
            <ChangeList title="Other" items={result.others} />

            {result.drift.length > 0 && (
              <div className="mt-8">
                <h3 className="type-eyebrow text-text-secondary">
                  Changed outside of Terraform <span className="text-text-tertiary">({result.drift.length})</span>
                </h3>
                <ul className="mt-3 border-t border-border">
                  {result.drift.map((d) => (
                    <li key={d.address} className="border-b border-border py-3">
                      <span className="block [overflow-wrap:anywhere] font-mono text-sm text-text-primary">{d.address}</span>
                      <span className="mt-0.5 block text-sm text-text-tertiary">
                        <span className="font-mono">{d.type}</span>,{" "}
                        {d.kind === "destroy" ? "deleted" : d.kind === "update" ? "changed" : "changed in another way"} since
                        the last apply
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {result.outputs.length > 0 && (
              <div className="mt-8">
                <h3 className="type-eyebrow text-text-secondary">
                  Outputs <span className="text-text-tertiary">({result.outputs.length})</span>
                </h3>
                <ul className="mt-3 space-y-1 text-sm text-text-secondary">
                  {result.outputs.map((o) => (
                    <li key={o.name}>
                      <span className="font-mono text-text-primary">{o.name}</span>: {OUTPUT_LABEL[o.kind] ?? "other change"}
                    </li>
                  ))}
                </ul>
              </div>
            )}

            <div className="mt-8 border-t border-border pt-5">
              <p className="text-sm text-text-secondary">
                For a pull request comment: the summary, flagged changes and attribute names, without values.
              </p>
              <div className="mt-3">
                <CopyMarkdownButton text={() => planMarkdown(result)} />
              </div>
            </div>

            <div className="mt-2">
              <ResultActions
                tool="tf-plan"
                title="Terraform plan explained"
                params={() => ({ plan: toBase64Url(redactPlan(input) ?? "") })}
                topic="Infrastructure as Code"
                summary={summary}
              />
            </div>
          </>
        )}
      </section>
    </div>
  );
}
