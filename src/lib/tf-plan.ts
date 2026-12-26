/**
 * Reads the JSON plan representation from `terraform show -json plan.out`, or the text `terraform plan`
 * prints (tf-plan-text.ts), and sorts the resource
 * changes into create, update, replace, destroy and read, with destroys and replacements flagged.
 *
 * It reads addresses, types, modes, actions, `action_reason`, `replace_paths`, whether a change
 * imports (`importing`, never its ID) and `resource_drift`. For updates and replacements it compares
 * the structure of `before`, `after`, `after_unknown` and `*_sensitive` to name the attributes that
 * change, such as `tags.Name`. It never returns an attribute value: plans can hold passwords, keys
 * and connection strings, so only paths leave this module.
 *
 * Format reference: https://developer.hashicorp.com/terraform/internals/json-format
 */

import { readJson } from "./jsonc";
import { looksLikePlanText, planFromText } from "./tf-plan-text";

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
  /** For updates and replacements: the attribute paths that change, names only. Replacement-forcing ones first. */
  attributes: AttributeChange[];
  /** Changed attributes left out of `attributes` because the list hit MAX_ATTRIBUTES. */
  attributesOmitted: number;
}

/** One changed attribute. Only its path: never its value. */
export interface AttributeChange {
  /** e.g. "tags.Name" or "ingress[0].cidr_blocks". */
  path: string;
  /** In replace_paths: this change is why the resource is replaced. */
  forcesReplacement: boolean;
  /** The new value is only known after apply. */
  unknown: boolean;
  /** Terraform marks the value as sensitive. */
  sensitive: boolean;
}

/** Most changed attributes kept per resource. The rest are only counted. */
export const MAX_ATTRIBUTES = 100;
/** How deep into nested blocks the comparison goes before it reports the whole block as changed. */
const MAX_DEPTH = 12;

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

type PathPart = string | number;
/** A changed attribute as found, before replace_paths is merged in. This is what share links carry. */
interface RawAttribute {
  path: PathPart[];
  unknown?: true;
  sensitive?: true;
}

/**
 * In after_unknown and *_sensitive, `true` marks a leaf. Anything else that is not an object, list,
 * false or null is treated as a mark too, so a malformed plan errs towards "sensitive".
 */
const isMark = (v: unknown) => v !== undefined && v !== null && v !== false && typeof v !== "object";
const child = (v: unknown, key: PathPart): unknown => {
  if (typeof key === "number") return Array.isArray(v) ? v[key] : undefined;
  return isObj(v) ? v[key] : undefined;
};

function sameValue(a: unknown, b: unknown): boolean {
  const x = a === undefined ? null : a;
  const y = b === undefined ? null : b;
  if (x === y) return true;
  if (Array.isArray(x) && Array.isArray(y)) return x.length === y.length && x.every((v, i) => sameValue(v, y[i]));
  if (isObj(x) && isObj(y)) {
    for (const k of new Set([...Object.keys(x), ...Object.keys(y)])) if (!sameValue(x[k], y[k])) return false;
    return true;
  }
  return false;
}

/**
 * Walks before, after and the unknown/sensitive marks together and lists the paths that differ.
 * Values are compared here and nowhere else; only paths and flags come out.
 */
export function diffAttributes(change: Obj): { found: RawAttribute[]; total: number } {
  const found: RawAttribute[] = [];
  let total = 0;
  const record = (attr: RawAttribute) => {
    total++;
    if (found.length < MAX_ATTRIBUTES) found.push(attr);
  };

  const walk = (before: unknown, after: unknown, unknown: unknown, bs: unknown, as: unknown, path: PathPart[]) => {
    const sensitive = isMark(bs) || isMark(as);
    if (isMark(unknown)) {
      if (path.length > 0) record({ path, unknown: true, ...(sensitive ? { sensitive: true as const } : {}) });
      return;
    }
    if (sensitive) {
      if (path.length > 0 && !sameValue(before, after)) record({ path, sensitive: true });
      return;
    }
    const top = path.length === 0;
    // Descend into objects (a null side counts as empty only at the top) and into two lists.
    const objects = isObj(before) && isObj(after);
    const topObjects = top && (isObj(before) || before == null) && (isObj(after) || after == null);
    const lists = Array.isArray(before) && Array.isArray(after);
    const partlyUnknown = (isObj(unknown) || Array.isArray(unknown)) && (before == null || after == null) && !top;
    if (path.length < MAX_DEPTH && (objects || topObjects || lists)) {
      const keys: PathPart[] = lists
        ? Array.from(
            { length: Math.max((before as unknown[]).length, (after as unknown[]).length, Array.isArray(unknown) ? unknown.length : 0) },
            (_, i) => i,
          )
        : [
            ...new Set([
              ...Object.keys(isObj(before) ? before : {}),
              ...Object.keys(isObj(after) ? after : {}),
              ...Object.keys(isObj(unknown) ? unknown : {}),
            ]),
          ];
      for (const key of keys) walk(child(before, key), child(after, key), child(unknown, key), child(bs, key), child(as, key), [...path, key]);
      return;
    }
    if (!top && (partlyUnknown || !sameValue(before, after))) record({ path, ...(partlyUnknown ? { unknown: true as const } : {}) });
  };

  walk(change.before, change.after, change.after_unknown, change.before_sensitive, change.after_sensitive, []);
  return { found, total };
}

/** Reads the changed_attributes list a share link carries instead of values. */
function readRawAttributes(v: unknown): RawAttribute[] {
  if (!Array.isArray(v)) return [];
  const out: RawAttribute[] = [];
  for (const item of v.slice(0, MAX_ATTRIBUTES)) {
    if (!isObj(item) || !Array.isArray(item.path)) continue;
    const path = item.path.filter((p): p is PathPart => typeof p === "string" || (typeof p === "number" && Number.isInteger(p) && p >= 0));
    if (path.length === 0 || path.length !== item.path.length) continue;
    out.push({
      path,
      ...(item.unknown === true ? { unknown: true as const } : {}),
      ...(item.sensitive === true ? { sensitive: true as const } : {}),
    });
  }
  return out;
}

const isPrefix = (a: PathPart[], b: PathPart[]) => a.length <= b.length && a.every((p, i) => p === b[i]);
const related = (a: PathPart[], b: PathPart[]) => isPrefix(a, b) || isPrefix(b, a);

/** Marks paths that forced the replacement, adds replace_paths the comparison did not reach, and sorts. */
function mergeAttributes(raw: RawAttribute[], replacePaths: PathPart[][]): AttributeChange[] {
  const merged: { path: string | null; forcesReplacement: boolean; unknown: boolean; sensitive: boolean }[] = raw.map((a) => ({
    path: formatPath(a.path),
    forcesReplacement: replacePaths.some((r) => related(r, a.path)),
    unknown: a.unknown === true,
    sensitive: a.sensitive === true,
  }));
  for (const r of replacePaths) {
    if (!raw.some((a) => related(r, a.path))) merged.push({ path: formatPath(r), forcesReplacement: true, unknown: false, sensitive: false });
  }
  const rank = (a: AttributeChange) => (a.forcesReplacement ? 0 : a.unknown ? 2 : 1);
  return merged
    .filter((a): a is AttributeChange => a.path !== null)
    .map((a, i) => ({ a, i }))
    .sort((x, y) => rank(x.a) - rank(y.a) || x.i - y.i)
    .map(({ a }) => a);
}

const replacePathParts = (v: unknown): PathPart[][] =>
  Array.isArray(v)
    ? v
        .filter((p): p is unknown[] => Array.isArray(p))
        .map((p) => p.filter((x): x is PathPart => typeof x === "string" || typeof x === "number"))
        .filter((p) => p.length > 0)
    : [];

/** Raw changed attributes for one change: from a share link's list when present, otherwise by comparing values. */
function rawAttributesOf(change: Obj): { found: RawAttribute[]; total: number } {
  if (Array.isArray(change.changed_attributes)) {
    const found = readRawAttributes(change.changed_attributes);
    const extra = change.changed_attributes_omitted;
    const omitted = typeof extra === "number" && Number.isFinite(extra) && extra > 0 ? Math.floor(extra) : 0;
    return { found, total: found.length + omitted };
  }
  return diffAttributes(change);
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

const KIND_ORDER: ChangeKind[] = ["replace", "destroy"];

export function explainPlan(text: string): PlanResult {
  if (text.trim() === "") return { error: "Paste what terraform plan printed, or the JSON from terraform show -json plan.out." };

  let doc: unknown;
  let textNote: string | undefined;
  if (looksLikePlanText(text)) {
    const plan = planFromText(text);
    if (!plan)
      return { error: "This is the start of a plan, without the part that lists the changes. Paste everything from “Terraform will perform the following actions” down to the “Plan:” line." };
    doc = plan.doc;
    textNote = plan.note;
  } else {
    const read = readJson(text);
    if ("error" in read)
      return { error: /^\s*[{[]/.test(text) ? read.error : "This is not a Terraform plan. Paste what terraform plan printed, or the JSON from terraform show -json plan.out." };
    doc = read.value;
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
    const diffable = kindInfo.kind === "update" || kindInfo.kind === "replace";
    const raw = diffable ? rawAttributesOf(item.change) : { found: [], total: 0 };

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
      attributes: diffable ? mergeAttributes(raw.found, replacePathParts(item.change.replace_paths)) : [],
      attributesOmitted: raw.total - raw.found.length,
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
  if (textNote) notes.push(textNote);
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
 * Changed attributes travel as `change.changed_attributes`, a list of `{ path, unknown?, sensitive? }`
 * holding paths only (not a Terraform field), plus `changed_attributes_omitted` past the cap.
 * Returns null when the text is not a plan this tool can explain.
 */
export function redactPlan(text: string): string | null {
  let doc: unknown;
  if (looksLikePlanText(text)) doc = planFromText(text)?.doc;
  else {
    const read = readJson(text);
    doc = "error" in read ? undefined : read.value;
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
      const actions = strings(change.actions);
      const kind = classify(actions)?.kind;
      // Attribute paths only, worked out here so the values themselves stay behind.
      const attrs = kind === "update" || kind === "replace" ? rawAttributesOf(change) : null;
      kept.change = {
        actions,
        ...(Array.isArray(change.replace_paths) ? { replace_paths: change.replace_paths.map(pathParts) } : {}),
        // Only the fact that it imports: the import ID is left behind.
        ...(isObj(change.importing) ? { importing: {} } : {}),
        ...(attrs ? { changed_attributes: attrs.found } : {}),
        ...(attrs && attrs.total > attrs.found.length ? { changed_attributes_omitted: attrs.total - attrs.found.length } : {}),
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

/* ------------------------------------------------------------------ */
/* Markdown for pull request comments                                  */
/* ------------------------------------------------------------------ */

/** Attributes listed inline for one resource before the rest are counted. */
export const MARKDOWN_ATTRIBUTES = 10;
/** Groups longer than this go inside a collapsed <details> block. */
export const MARKDOWN_OPEN_ITEMS = 10;

/** A Markdown code span that survives backticks in the text, with line breaks flattened. */
export function mdCode(text: string): string {
  const flat = text.replace(/[\r\n]+/g, " ");
  const runs = flat.match(/`+/g) ?? [];
  const fence = "`".repeat(Math.max(0, ...runs.map((r) => r.length)) + 1);
  const pad = flat.startsWith("`") || flat.endsWith("`") ? " " : "";
  return `${fence}${pad}${flat}${pad}${fence}`;
}

/** "(forces replacement)", "(known after apply)", "(sensitive)", or "" for a plain change. */
export function describeAttribute(a: AttributeChange): string {
  const marks = [
    ...(a.forcesReplacement ? ["forces replacement"] : []),
    ...(a.unknown ? ["known after apply"] : []),
    ...(a.sensitive ? ["sensitive"] : []),
  ];
  return marks.length > 0 ? `(${marks.join(", ")})` : "";
}

function mdAttributes(c: PlannedChange): string {
  if (c.attributes.length === 0) return "";
  const shown = c.attributes.slice(0, MARKDOWN_ATTRIBUTES).map((a) => {
    const mark = describeAttribute(a);
    return mark ? `${mdCode(a.path)} ${mark}` : mdCode(a.path);
  });
  const more = c.attributes.length - shown.length + c.attributesOmitted;
  return `${shown.join(", ")}${more > 0 ? `, and ${more} more` : ""}`;
}

function mdGroup(title: string, lines: string[]): string[] {
  if (lines.length === 0) return [];
  const heading = `${title} (${lines.length})`;
  if (lines.length > MARKDOWN_OPEN_ITEMS) return ["", `<details><summary>${heading}</summary>`, "", ...lines, "", "</details>"];
  return ["", `**${heading}**`, "", ...lines];
}

const DRIFT_WORD: Partial<Record<ChangeKind, string>> = { destroy: "deleted", update: "changed" };
const OUTPUT_WORD: Partial<Record<ChangeKind, string>> = { create: "new", update: "changes", destroy: "removed" };

/**
 * A compact summary for a pull request comment: the counts, destroys and replacements with their
 * reasons, then the other changes grouped. Addresses, types and attribute names only.
 */
export function planMarkdown(s: PlanSummary): string {
  const out: string[] = ["### Terraform plan", "", `**${summaryLine(s)}**`, "", mdCode(s.terraformLine)];
  if (s.notes.length > 0) out.push("", ...s.notes.map((n) => `> ${n}`));

  if (s.flagged.length > 0) {
    const lines = s.flagged.map((c) => {
      const label = c.kind === "replace" ? "Replace" : "Destroy";
      const parts = [`- ${c.highRisk ? "**HIGH RISK** " : ""}${label} ${mdCode(c.address)} (${mdCode(c.type)})`];
      if (c.kind === "replace") parts.push(c.order === "create-first" ? "create before destroy" : "destroy before create");
      if (c.deposed) parts.push("deposed object left by an earlier create before destroy");
      let line = parts.join(", ");
      if (c.reason) line += `. ${c.reason.replace(/\.$/, "")}`;
      if (c.highRisk) line += ". This type holds data: check for a backup or snapshot";
      line += ".";
      const attrs = mdAttributes(c);
      if (attrs) line += `\n  - Changes: ${attrs}`;
      return line;
    });
    out.push(...mdGroup("Destroyed or replaced", lines));
  } else {
    out.push("", "Nothing is destroyed or replaced.");
  }

  const simple = (items: PlannedChange[]) => items.map((c) => `- ${mdCode(c.address)}`);
  out.push(...mdGroup("Create", simple(s.creates)));
  out.push(
    ...mdGroup(
      "Update in place",
      s.updates.map((c) => {
        const attrs = mdAttributes(c);
        return `- ${mdCode(c.address)}${c.importing ? ", imported" : ""}${attrs ? `: ${attrs}` : ""}`;
      }),
    ),
  );
  out.push(...mdGroup("Read data source", simple(s.reads)));
  out.push(...mdGroup("Forget (removed from state, not destroyed)", simple(s.forgets)));
  out.push(...mdGroup("Import (added to state, not changed)", simple(s.imports)));
  out.push(
    ...mdGroup(
      "Move (new address, not changed)",
      s.moves.map((c) => `- ${mdCode(c.address)}${c.previousAddress ? ` from ${mdCode(c.previousAddress)}` : ""}`),
    ),
  );
  out.push(...mdGroup("Other", s.others.map((c) => `- ${mdCode(c.address)}: actions ${c.actions.join(", ")}`)));
  out.push(...mdGroup("Changed outside of Terraform", s.drift.map((d) => `- ${mdCode(d.address)}: ${DRIFT_WORD[d.kind] ?? "changed in another way"}`)));
  out.push(...mdGroup("Outputs", s.outputs.map((o) => `- ${mdCode(o.name)}: ${OUTPUT_WORD[o.kind] ?? "other change"}`)));

  out.push("", "_Attribute names only. Values are left out because plans can hold secrets._");
  return `${out.join("\n")}\n`;
}
