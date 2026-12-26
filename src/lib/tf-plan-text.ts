/**
 * Reads what `terraform plan` prints on the screen or in a CI log, for people who do not have the JSON.
 *
 * It returns the same shape redactPlan() writes for share links: addresses, types, actions and the
 * paths of changed attributes. A value never leaves this module, the same rule as in tf-plan.ts.
 *
 * The text says less than the JSON: a list or a jsonencode() block counts as one changed attribute,
 * and a repeated nested block has no index.
 */

type PathPart = string | number;

interface TextAttribute {
  path: PathPart[];
  unknown?: true;
  sensitive?: true;
}

interface TextChange {
  address: string;
  mode: "managed" | "data";
  type: string;
  action_reason?: string;
  previous_address?: string;
  deposed?: string;
  change: { actions: string[]; importing?: object; replace_paths?: PathPart[][]; changed_attributes?: TextAttribute[] };
}

export interface TextPlan {
  doc: Record<string, unknown>;
  /** Set when the text looks cut off: Terraform's own totals do not match what was found. */
  note?: string;
}

const ANSI = /\u001b\[[0-9;]*[A-Za-z]/g;
/** GitHub Actions and most CI logs put a time in front of every line. */
const LOG_TIME = /^(?:\ufeff)?\[?\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z?\]? ?/;

const HEADER = /^\s*# (\S.*?) (will be created|will be updated in-place|will be destroyed|must be replaced|is tainted, so must be replaced|is tainted, so it must be replaced|will be replaced, as requested|will be replaced due to changes in replace_triggered_by|will be read during apply|will be imported|has moved to (\S+)|will no longer be managed by Terraform, but will not be destroyed|has changed|has been changed|has been deleted)\s*$/;
const TOTALS = /^\s*Plan: (?:(\d+) to import, )?(\d+) to add, (\d+) to change, (\d+) to destroy/;
const NO_CHANGES = /^\s*No changes\./;
const DRIFT = /^\s*Note: Objects have changed outside of Terraform/;
const PLANNED = /^\s*(?:Terraform will perform the following actions|OpenTofu will perform the following actions|Terraform used the selected providers|OpenTofu used the selected providers|Terraform planned the following actions|OpenTofu planned the following actions)/;
const BLOCK = /^\s*(?:-\/\+|\+\/-|[~+-]|<=) (?:resource|data) "[^"]*" "/;
const OUTPUTS = /^\s*Changes to Outputs:/;

/** True when the text is the readable output of a plan, not JSON. */
export function looksLikePlanText(text: string): boolean {
  const clean = text.slice(0, 400_000).replace(ANSI, "");
  if (/^\s*[{[]/.test(clean)) return false;
  return clean.split("\n").some((raw) => {
    const line = raw.replace(LOG_TIME, "");
    return HEADER.test(line) || TOTALS.test(line) || NO_CHANGES.test(line) || PLANNED.test(line) || DRIFT.test(line) || BLOCK.test(line) || /^\S+: (?:Refreshing state|Preparing import|Reading)\.\.\./.test(line);
  });
}

/** Terraform's note under a header, as the JSON plan's action_reason. */
function reasonOf(note: string): string | undefined {
  if (/because .* is not in configuration/.test(note)) return /because module\.\S+ is not/.test(note) ? "delete_because_no_module" : "delete_because_no_resource_config";
  if (/out of range for count/.test(note)) return "delete_because_count_index";
  if (/is not in for_each map/.test(note)) return "delete_because_each_key";
  if (/does not use (?:count|for_each)|uses (?:count|for_each)/.test(note)) return "delete_because_wrong_repetition";
  if (/moved to .*which is not in configuration/.test(note)) return "delete_because_no_move_target";
  if (/changes pending/.test(note)) return "read_because_dependency_pending";
  if (/not yet known/.test(note)) return "read_because_config_unknown";
  return undefined;
}

/** `module.a.data.aws_ami.x["b"]` → { mode: "data", type: "aws_ami" }. */
function kindOfAddress(address: string): { mode: "managed" | "data"; type: string } {
  const bare = address.replace(/\["(?:[^"\\]|\\.)*"\]|\[\d+\]/g, "");
  const parts = bare.split(".");
  while (parts[0] === "module" && parts.length > 2) parts.splice(0, 2);
  return parts[0] === "data" ? { mode: "data", type: parts[1] ?? "unknown" } : { mode: "managed", type: parts[0] || "unknown" };
}

const ATTRIBUTE = /^(\s*)(~|\+|-|-\/\+|\+\/-) (?:"((?:[^"\\]|\\.)*)"|([A-Za-z_][\w.-]*))\s*(=|\{)\s*(.*)$/;
const indentOf = (line: string) => line.length - line.trimStart().length;

/** The changed attributes in one resource's block, as paths. */
function readAttributes(lines: string[]): { found: TextAttribute[]; forced: PathPart[][] } {
  const found: TextAttribute[] = [];
  const forced: PathPart[][] = [];
  const seen = new Set<string>();
  const stack: { name: string; column: number }[] = [];
  /** Set while inside a value that is reported as a whole: its lines are not read. */
  let skip: { column: number; path: PathPart[] } | null = null;

  const record = (path: PathPart[], line: string) => {
    if (/# forces replacement\b/.test(line)) forced.push(path);
    const key = JSON.stringify(path);
    if (seen.has(key)) return;
    seen.add(key);
    found.push({
      path,
      ...(/\(known after apply\)/.test(line) ? { unknown: true as const } : {}),
      ...(/\(sensitive value\)/.test(line) ? { sensitive: true as const } : {}),
    });
  };

  for (const line of lines) {
    if (line.trim() === "") continue;
    const indent = indentOf(line);
    if (skip) {
      if (indent <= skip.column && /^\s*(?:[}\])]|[A-Z]+\b)/.test(line)) {
        if (/# forces replacement\b/.test(line)) forced.push(skip.path);
        skip = null;
      }
      continue;
    }
    while (stack.length > 0 && indent <= stack[stack.length - 1].column) stack.pop();
    const m = ATTRIBUTE.exec(line);
    if (!m) continue;
    const [, lead, symbol, quoted, plain, opener, rest] = m;
    const column = lead.length + symbol.length + 1;
    const path = [...stack.map((s) => s.name), quoted ?? plain];
    const value = opener === "{" ? "{" : rest.replace(/\s*#.*$/, "").trimEnd();
    if (symbol === "~" && value === "{") {
      stack.push({ name: quoted ?? plain, column });
      if (/# forces replacement\b/.test(line)) forced.push(path);
      continue;
    }
    record(path, line);
    if (/[{[(]$/.test(value) || /<<[-~]?\w+$/.test(value)) skip = { column, path };
  }
  return { found, forced };
}

/** Reads a text plan. Null when the part that lists the changes is not in the text. */
export function planFromText(text: string): TextPlan | null {
  const lines = text.replace(ANSI, "").split(/\r?\n/).map((line) => line.replace(LOG_TIME, ""));
  const changes: TextChange[] = [];
  const drift: { address: string; type: string; mode: string; change: { actions: string[] } }[] = [];
  const outputs: Record<string, { actions: string[] }> = {};
  let totals: { import: number; add: number; change: number; destroy: number } | null = null;
  let none = false;
  let inOutputs = false;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (NO_CHANGES.test(line)) none = true;
    else if (PLANNED.test(line) || DRIFT.test(line)) inOutputs = false;
    else if (OUTPUTS.test(line)) inOutputs = true;

    const total = TOTALS.exec(line);
    if (total) {
      totals = { import: Number(total[1] ?? 0), add: Number(total[2]), change: Number(total[3]), destroy: Number(total[4]) };
      continue;
    }
    if (inOutputs) {
      const o = /^ {2}([~+-]) ([\w-]+)\s*=/.exec(line);
      if (o) outputs[o[2]] = { actions: [{ "~": "update", "+": "create", "-": "delete" }[o[1]] as string] };
      continue;
    }

    const header = HEADER.exec(line);
    if (!header) continue;
    let address = header[1];
    const what = header[2];

    // Notes under the header, then the block itself.
    const notes: string[] = [];
    let at = i + 1;
    while (at < lines.length && /^\s*# /.test(lines[at]) && !HEADER.test(lines[at])) notes.push(lines[at++].trim());
    const open = /^(\s*)(-\/\+|\+\/-|[~+.-]|<=)?\s*(?:resource|data) "[^"]*" "[^"]*" \{/.exec(lines[at] ?? "");
    const body: string[] = [];
    if (open) {
      const close = /^\s*(?:-\/\+|\+\/-|[~+.-]|<=)?\s*(?=resource|data)/.exec(lines[at])![0].length;
      for (at++; at < lines.length && !(indentOf(lines[at]) <= close && /^\s*\}/.test(lines[at])) && !HEADER.test(lines[at]); at++) body.push(lines[at]);
      i = at - (HEADER.test(lines[at] ?? "") ? 1 : 0);
    }

    if (/^has (?:been )?(?:changed|deleted)$/.test(what)) {
      drift.push({ address, ...kindOfAddress(address), change: { actions: [what.endsWith("deleted") ? "delete" : "update"] } });
      continue;
    }

    const deposed = / \(deposed object (\S+)\)$/.exec(address);
    if (deposed) address = address.slice(0, deposed.index);
    const change: TextChange = { address, ...kindOfAddress(address), change: { actions: [] } };
    if (deposed) change.deposed = deposed[1];
    const { change: c } = change;

    if (what === "will be created") c.actions = ["create"];
    else if (what === "will be updated in-place") c.actions = ["update"];
    else if (what === "will be destroyed") c.actions = ["delete"];
    else if (what === "will be read during apply") c.actions = ["read"];
    else if (what === "will be imported") c.actions = ["no-op"];
    else if (what.startsWith("will no longer be managed")) c.actions = ["forget"];
    else if (what.startsWith("has moved to")) {
      c.actions = ["no-op"];
      change.previous_address = address;
      change.address = header[3];
    } else c.actions = open?.[2] === "+/-" ? ["create", "delete"] : ["delete", "create"];

    if (what.startsWith("is tainted")) change.action_reason = "replace_because_tainted";
    else if (what.startsWith("will be replaced")) change.action_reason = "replace_by_request";
    else if (what === "must be replaced") change.action_reason = "replace_because_cannot_update";
    if (what === "will be imported" || notes.some((n) => /^# \(imported from /.test(n))) c.importing = {};
    for (const note of notes) {
      const reason = reasonOf(note);
      if (reason) change.action_reason = reason;
      const moved = /^# \(moved from (\S+)\)/.exec(note);
      if (moved) change.previous_address = moved[1];
    }
    if (c.actions[0] === "update" || c.actions.length === 2) {
      const { found, forced } = readAttributes(body);
      c.changed_attributes = found;
      if (forced.length > 0) c.replace_paths = forced;
    }
    changes.push(change);
  }

  // Only the start of a plan, or only its last line: nothing to say about what it does.
  const nothing = none || (totals !== null && totals.import + totals.add + totals.change + totals.destroy === 0) || Object.keys(outputs).length > 0;
  if (changes.length === 0 && !nothing) return null;

  const count = (test: (actions: string[]) => boolean) => changes.filter((c) => test(c.change.actions)).length;
  const add = count((a) => a.includes("create"));
  const change = count((a) => a.includes("update"));
  const destroy = count((a) => a.includes("delete"));
  const complete = !totals || (totals.add === add && totals.change === change && totals.destroy === destroy);
  return {
    doc: { resource_changes: changes, resource_drift: drift, output_changes: outputs },
    ...(complete
      ? {}
      : {
          note: `Part of the plan is missing from this text: Terraform's last line says ${totals!.add} to add, ${totals!.change} to change and ${totals!.destroy} to destroy, but only ${add}, ${change} and ${destroy} are here. Paste it from “Terraform will perform the following actions”.`,
        }),
  };
}
