/**
 * Reads the JSON plan representation from `terraform show -json plan.out` and sorts the resource
 * changes into create, update, replace, destroy and read, with destroys and replacements flagged.
 *
 * It only ever reads addresses, types, modes, actions, `action_reason`, `replace_paths`, whether a
 * change imports (`importing`, never its ID) and `resource_drift`. It never reads or returns attribute
 * values (`before`, `after`, `after_unknown`, `*_sensitive`): plans can hold passwords, keys and
 * connection strings.
 *
 * Format reference: https://developer.hashicorp.com/terraform/internals/json-format
 */

/**
 * "import" is an import with nothing else to change; an import that also updates is an "update" with `importing`.
 * "move" is a moved block with nothing else to change; a move that also updates keeps its other kind.
 */
export type ChangeKind = "create" | "update" | "replace" | "destroy" | "read" | "forget" | "import" | "move" | "other";

/** Order replacements run in. Terraform's default is destroy first; create_before_destroy flips it. */
export type ReplaceOrder = "create-first" | "destroy-first";

export interface PlannedChange {
  address: string;
  type: string;
  mode: "managed" | "data";
  kind: ChangeKind;
  /** The raw actions list, e.g. ["delete", "create"]. */
  actions: string[];
  /** Set for replacements. */
  order?: ReplaceOrder;
  /** Attribute paths that forced a replacement, e.g. "engine_version" or "ebs_block_device[0].volume_size". */
  replacePaths: string[];
  /** Plain-English reason from `action_reason`, when Terraform gave one. */
  reason?: string;
  /** True when the resource type holds data that is lost if the object is destroyed. */
  stateful: boolean;
  /** Destroy or replace of a stateful type. */
  highRisk: boolean;
  /** Set when the change is to a deposed object left over from an earlier create_before_destroy. */
  deposed: boolean;
  /** Set when the resource was moved from another address. */
  previousAddress?: string;
  /** True when the resource is imported by this plan (an import block). */
  importing: boolean;
}

/** A resource Terraform found changed outside of Terraform since the last apply (`resource_drift`). */
export interface DriftedResource {
  address: string;
  type: string;
  /** "update" when changed, "destroy" when deleted outside of Terraform. */
  kind: ChangeKind;
}

export interface OutputChange {
  name: string;
  kind: ChangeKind;
}

export interface PlanSummary {
  /** `import` counts every imported resource, including ones that are also updated. */
  counts: { create: number; update: number; replace: number; destroy: number; read: number; forget: number; import: number; move: number };
  /** Destroys and replacements, high-risk ones first. */
  flagged: PlannedChange[];
  /** Everything else that does something, grouped by kind. */
  creates: PlannedChange[];
  updates: PlannedChange[];
  reads: PlannedChange[];
  forgets: PlannedChange[];
  /** Imports with nothing else to change. */
  imports: PlannedChange[];
  /** Moved to a new address with nothing else to change. */
  moves: PlannedChange[];
  others: PlannedChange[];
  outputs: OutputChange[];
  /** Resources changed outside of Terraform. */
  drift: DriftedResource[];
  /** The line Terraform itself prints, where a replacement counts as one add and one destroy. */
  terraformLine: string;
  /** Things worth knowing about the plan as a whole. */
  notes: string[];
  terraformVersion?: string;
}

export type PlanResult = PlanSummary | { error: string } | { empty: string };

/**
 * Resource types whose objects hold data (databases, buckets, volumes, file systems, caches,
 * search domains, queues with messages, encryption keys). Destroying or replacing one can lose
 * that data, or for a KMS key, make everything encrypted with it unreadable.
 * Kept deliberately to the common AWS, Google Cloud and Azure types; extend as needed.
 */
export const STATEFUL_TYPES: ReadonlySet<string> = new Set([
  // AWS: databases
  "aws_db_instance",
  "aws_rds_cluster",
  "aws_rds_cluster_instance",
  "aws_docdb_cluster",
  "aws_neptune_cluster",
  "aws_redshift_cluster",
  "aws_dynamodb_table",
  "aws_dynamodb_global_table",
  "aws_timestreamwrite_table",
  "aws_keyspaces_table",
  "aws_memorydb_cluster",
  "aws_elasticache_cluster",
  "aws_elasticache_replication_group",
  "aws_opensearch_domain",
  "aws_elasticsearch_domain",
  // AWS: storage
  "aws_s3_bucket",
  "aws_ebs_volume",
  "aws_efs_file_system",
  "aws_fsx_lustre_file_system",
  "aws_fsx_windows_file_system",
  "aws_fsx_ontap_file_system",
  "aws_fsx_openzfs_file_system",
  "aws_backup_vault",
  "aws_ecr_repository",
  // AWS: data in flight and secrets
  "aws_sqs_queue",
  "aws_kinesis_stream",
  "aws_msk_cluster",
  "aws_kms_key",
  "aws_secretsmanager_secret",
  "aws_cloudwatch_log_group",
  "aws_cognito_user_pool",
  // Google Cloud
  "google_sql_database_instance",
  "google_sql_database",
  "google_storage_bucket",
  "google_bigquery_dataset",
  "google_bigquery_table",
  "google_spanner_instance",
  "google_spanner_database",
  "google_bigtable_instance",
  "google_bigtable_table",
  "google_firestore_database",
  "google_redis_instance",
  "google_filestore_instance",
  "google_compute_disk",
  "google_kms_crypto_key",
  "google_pubsub_topic",
  "google_secret_manager_secret",
  // Azure
  "azurerm_storage_account",
  "azurerm_storage_container",
  "azurerm_mssql_server",
  "azurerm_mssql_database",
  "azurerm_postgresql_flexible_server",
  "azurerm_mysql_flexible_server",
  "azurerm_cosmosdb_account",
  "azurerm_redis_cache",
  "azurerm_managed_disk",
  "azurerm_key_vault",
  "azurerm_key_vault_key",
  "azurerm_servicebus_namespace",
  "azurerm_eventhub_namespace",
]);

/** Documented `action_reason` values, in plain words. */
const REASONS: Record<string, string> = {
  replace_because_tainted: "The object is tainted, usually because an earlier apply failed part way.",
  replace_because_cannot_update: "A changed attribute cannot be updated in place.",
  replace_by_request: "Replacement was requested with -replace or replace_triggered_by.",
  delete_because_no_resource_config: "The resource block was removed from the configuration.",
  delete_because_no_module: "The module that contained it was removed.",
  delete_because_wrong_repetition: "It switched between count, for_each and a single instance.",
  delete_because_count_index: "Its count index is now out of range, so count was lowered.",
  delete_because_each_key: "Its for_each key is no longer in the map or set.",
  delete_because_no_move_target: "A moved block points at an address that no longer exists.",
  read_because_config_unknown: "The data source depends on values that are only known after apply.",
  read_because_dependency_pending: "The data source depends on a resource that has pending changes.",
  read_because_check_nested: "The data source is used in a check block.",
};

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown): string | undefined => (typeof v === "string" ? v : undefined);

/** ["delete","create"] → replace. Unknown combinations land in "other" rather than being guessed. */
export function classify(actions: string[]): { kind: ChangeKind; order?: ReplaceOrder } | null {
  const key = actions.join(",");
  switch (key) {
    case "no-op":
    case "":
      return null;
    case "create":
      return { kind: "create" };
    case "update":
      return { kind: "update" };
    case "delete":
      return { kind: "destroy" };
    case "read":
      return { kind: "read" };
    case "forget":
      return { kind: "forget" };
    case "delete,create":
      return { kind: "replace", order: "destroy-first" };
    case "create,delete":
      return { kind: "replace", order: "create-first" };
    default:
      return { kind: "other" };
  }
}

/** One replace_paths entry, e.g. ["ebs_block_device", 0, "volume_size"] → "ebs_block_device[0].volume_size". */
export function formatPath(path: unknown): string | null {
  if (!Array.isArray(path) || path.length === 0) return null;
  let out = "";
  for (const step of path) {
    if (typeof step === "number") out += `[${step}]`;
    else if (typeof step === "string") out += /^[A-Za-z_][\w-]*$/.test(step) ? (out ? `.${step}` : step) : `[${JSON.stringify(step)}]`;
    else return null;
  }
  return out;
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

const KIND_ORDER: ChangeKind[] = ["replace", "destroy"];

export function explainPlan(text: string): PlanResult {
  if (text.trim() === "") return { error: "Paste the JSON from terraform show -json plan.out." };

  let doc: unknown;
  try {
    doc = JSON.parse(text);
  } catch (err) {
    const raw = text.trimStart();
    if (
      /^(Terraform|Plan:|No changes|Note:|[~+-] |#|\u001b)/.test(raw) ||
      /^\S+: (Preparing import|Refreshing state|Reading)\.\.\./.test(raw)
    )
      return { error: "This looks like the text output of terraform plan. Run terraform show -json plan.out and paste that instead." };
    return { error: `This is not valid JSON: ${(err as Error).message}` };
  }
  if (!isObj(doc)) return { error: "A Terraform plan is a JSON object with format_version and resource_changes." };

  const hasPlanKeys =
    "resource_changes" in doc ||
    "resource_drift" in doc ||
    "planned_values" in doc ||
    "output_changes" in doc ||
    "prior_state" in doc;
  if (!hasPlanKeys) {
    if ("values" in doc || ("format_version" in doc && "terraform_version" in doc))
      return {
        error:
          "This is a state file, not a plan. terraform show -json with no argument prints the current state. Save a plan with terraform plan -out plan.out, then run terraform show -json plan.out.",
      };
    if ("resources" in doc && "serial" in doc)
      return { error: "This is a raw terraform.tfstate file, not a plan. Save a plan with terraform plan -out plan.out, then run terraform show -json plan.out." };
    if ("Statement" in doc) return { error: "This looks like an IAM policy, not a Terraform plan." };
    return { error: "No resource_changes found. This does not look like the JSON from terraform show -json plan.out." };
  }

  const rawChanges = doc.resource_changes;
  if (rawChanges !== undefined && !Array.isArray(rawChanges)) return { error: "resource_changes should be a list." };

  const changes: PlannedChange[] = [];
  for (const [i, item] of (rawChanges ?? []).entries()) {
    if (!isObj(item) || !isObj(item.change)) return { error: `resource_changes[${i}] has no change object.` };
    const actions = Array.isArray(item.change.actions) ? item.change.actions.filter((a): a is string => typeof a === "string") : [];
    // An import block sets change.importing; with no other change its actions are ["no-op"].
    const importing = isObj(item.change.importing);
    // A moved block with no other change is also ["no-op"], with previous_address set.
    const kindInfo =
      classify(actions) ??
      (importing ? { kind: "import" as const } : str(item.previous_address) ? { kind: "move" as const } : null);
    if (!kindInfo) continue;

    const type = str(item.type) ?? "unknown";
    const address = str(item.address) ?? `${type}.${str(item.name) ?? "?"}`;
    const mode = item.mode === "data" ? "data" : "managed";
    const replacePaths = Array.isArray(item.change.replace_paths)
      ? item.change.replace_paths.map(formatPath).filter((p): p is string => p !== null)
      : [];
    const reasonKey = str(item.action_reason);
    const stateful = mode === "managed" && STATEFUL_TYPES.has(type);
    const deposed = typeof item.deposed === "string" && item.deposed !== "";

    changes.push({
      address,
      type,
      mode,
      kind: kindInfo.kind,
      actions,
      order: kindInfo.order,
      replacePaths,
      reason: reasonKey ? (REASONS[reasonKey] ?? reasonKey) : undefined,
      stateful,
      // A deposed object is the old copy left behind by create_before_destroy; deleting it is expected.
      highRisk: stateful && !deposed && (kindInfo.kind === "replace" || kindInfo.kind === "destroy"),
      deposed,
      previousAddress: str(item.previous_address),
      importing,
    });
  }

  const drift: DriftedResource[] = [];
  if (Array.isArray(doc.resource_drift)) {
    for (const item of doc.resource_drift) {
      if (!isObj(item) || !isObj(item.change) || !Array.isArray(item.change.actions)) continue;
      const info = classify(item.change.actions.filter((a): a is string => typeof a === "string"));
      if (!info) continue;
      const type = str(item.type) ?? "unknown";
      drift.push({ address: str(item.address) ?? `${type}.${str(item.name) ?? "?"}`, type, kind: info.kind });
    }
  }

  const outputs: OutputChange[] = [];
  if (isObj(doc.output_changes)) {
    for (const [name, oc] of Object.entries(doc.output_changes)) {
      if (!isObj(oc) || !Array.isArray(oc.actions)) continue;
      const info = classify(oc.actions.filter((a): a is string => typeof a === "string"));
      if (info) outputs.push({ name, kind: info.kind });
    }
  }

  const of = (kind: ChangeKind) => changes.filter((c) => c.kind === kind);
  const counts = {
    create: of("create").length,
    update: of("update").length,
    replace: of("replace").length,
    destroy: of("destroy").length,
    read: of("read").length,
    forget: of("forget").length,
    import: changes.filter((c) => c.importing).length,
    move: of("move").length,
  };

  const notes: string[] = [];
  if (doc.errored === true)
    notes.push("Terraform marked this plan as errored: planning stopped part way, so it is incomplete and cannot be applied.");
  const moved = changes.filter((c) => c.previousAddress).length;
  if (moved > 0) notes.push(`${plural(moved, "resource")} moved to a new address in this plan.`);
  if (of("other").length > 0) notes.push("Some changes use an action combination this tool does not recognise. Check them in the text plan.");
  if (drift.length > 0) {
    notes.push(
      changes.length === 0
        ? `Nothing is planned to change, but ${plural(drift.length, "resource")} changed outside of Terraform since the last apply. This plan does not undo those changes; check they were expected.`
        : `${plural(drift.length, "resource")} changed outside of Terraform since the last apply. Some planned changes may undo or respond to them.`,
    );
  }

  if (changes.length === 0 && drift.length === 0) {
    if (doc.errored === true) return { error: notes[0] };
    return {
      empty:
        outputs.length > 0
          ? `No changes to infrastructure. Only ${plural(outputs.length, "output")} will change.`
          : "No changes. Your infrastructure matches the configuration.",
    };
  }

  const flagged = changes
    .filter((c) => c.kind === "replace" || c.kind === "destroy")
    .sort(
      (a, b) =>
        Number(b.highRisk) - Number(a.highRisk) ||
        KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind) ||
        Number(a.deposed) - Number(b.deposed),
    );

  // Terraform's own line counts a replacement as one add plus one destroy.
  const add = counts.create + counts.replace;
  const destroy = counts.destroy + counts.replace;
  const terraformLine =
    changes.length === 0
      ? "No changes. Your infrastructure matches the configuration."
      : `Plan: ${counts.import > 0 ? `${counts.import} to import, ` : ""}${add} to add, ${counts.update} to change, ${destroy} to destroy` +
        (counts.forget > 0 ? `, ${counts.forget} to forget.` : ".");

  return {
    counts,
    flagged,
    creates: of("create"),
    updates: of("update"),
    reads: of("read"),
    forgets: of("forget"),
    imports: of("import"),
    moves: of("move"),
    others: of("other"),
    outputs,
    drift,
    terraformLine,
    notes,
    terraformVersion: str(doc.terraform_version),
  };
}

/** "2 to create, 1 to update, 1 to replace, 0 to destroy", plus imports, reads and forgets when there are any. */
export function summaryLine(s: PlanSummary): string {
  if (Object.values(s.counts).every((n) => n === 0) && s.others.length === 0 && s.drift.length > 0) {
    return `No changes planned. ${plural(s.drift.length, "resource")} changed outside of Terraform.`;
  }
  const parts = [
    ...(s.counts.import > 0 ? [`${s.counts.import} to import`] : []),
    ...(s.counts.move > 0 ? [`${s.counts.move} to move`] : []),
    `${s.counts.create} to create`,
    `${s.counts.update} to update`,
    `${s.counts.replace} to replace`,
    `${s.counts.destroy} to destroy`,
  ];
  if (s.counts.forget > 0) parts.push(`${s.counts.forget} to forget`);
  let line = parts.join(", ");
  if (s.counts.read > 0) line += `. ${plural(s.counts.read, "data source")} read during apply`;
  return `${line}.`;
}

/** Plain words for the order of a replacement. */
export function describeOrder(order: ReplaceOrder | undefined): string {
  return order === "create-first"
    ? "Create before destroy: the new object is built first, then the old one is removed."
    : "Destroy before create: the old object is removed first, so there is a gap until the new one exists.";
}

/**
 * Copies only the fields explainPlan reads into a new plan, for share links. Every attribute value
 * (`before`, `after`, `*_sensitive`, `planned_values`, `prior_state`, `configuration`, `variables`,
 * output values) is left behind, so a link can never carry a password or key from the plan.
 * Returns null when the text is not a plan this tool can explain.
 */
export function redactPlan(text: string): string | null {
  let doc: unknown;
  try {
    doc = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isObj(doc)) return null;
  const changes = doc.resource_changes;
  if (!Array.isArray(changes) && !isObj(doc.output_changes) && !Array.isArray(doc.resource_drift)) return null;

  const strings = (v: unknown) => (Array.isArray(v) ? v.filter((a): a is string => typeof a === "string") : []);
  const pathParts = (v: unknown) =>
    Array.isArray(v) ? v.filter((p): p is string | number => typeof p === "string" || typeof p === "number") : [];

  const out: Obj = {};
  for (const key of ["format_version", "terraform_version"] as const) {
    const value = str(doc[key]);
    if (value !== undefined) out[key] = value;
  }
  if (doc.errored === true) out.errored = true;

  if (Array.isArray(changes)) {
    out.resource_changes = changes.filter(isObj).map((item) => {
      const kept: Obj = {};
      for (const key of ["address", "mode", "type", "name", "action_reason", "deposed", "previous_address"] as const) {
        const value = str(item[key]);
        if (value !== undefined) kept[key] = value;
      }
      const change = isObj(item.change) ? item.change : {};
      kept.change = {
        actions: strings(change.actions),
        ...(Array.isArray(change.replace_paths) ? { replace_paths: change.replace_paths.map(pathParts) } : {}),
        // Only the fact that it imports: the import ID is left behind.
        ...(isObj(change.importing) ? { importing: {} } : {}),
      };
      return kept;
    });
  }

  if (Array.isArray(doc.resource_drift)) {
    out.resource_drift = doc.resource_drift.filter(isObj).map((item) => {
      const kept: Obj = {};
      for (const key of ["address", "mode", "type", "name"] as const) {
        const value = str(item[key]);
        if (value !== undefined) kept[key] = value;
      }
      kept.change = { actions: strings(isObj(item.change) ? item.change.actions : undefined) };
      return kept;
    });
  }

  if (isObj(doc.output_changes)) {
    const outputs: Obj = {};
    for (const [name, oc] of Object.entries(doc.output_changes)) {
      if (isObj(oc)) outputs[name] = { actions: strings(oc.actions) };
    }
    out.output_changes = outputs;
  }

  return JSON.stringify(out);
}
