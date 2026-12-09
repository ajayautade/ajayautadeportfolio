/**
 * Shared YAML helpers for the tools.
 *
 * Reading uses the indentation-aware reader in k8s-manifest.ts (block maps and sequences, flow
 * collections, block scalars, anchors, aliases and merge keys, multiple documents). This file adds
 * two things on top of it:
 * - toPlain: turn the reader's nodes into plain JS values (scalars stay strings, so nothing
 *   quoted like "8080" is silently turned into a number).
 * - toYaml: write plain JS values back out as block-style YAML, quoting only where needed.
 */
import { parseYamlDocuments, type YNode } from "./k8s-manifest";

export { parseYamlDocuments, type YNode };

export type Plain = string | number | boolean | null | Plain[] | { [key: string]: Plain };
export type PlainMap = { [key: string]: Plain };

/** Reader node → plain value. Scalars are returned as strings (or null); callers convert. */
export function toPlain(node: YNode | undefined): Plain {
  if (!node) return null;
  if (node.kind === "scalar") return node.value;
  if (node.kind === "seq") return node.items.map(toPlain);
  const out: PlainMap = {};
  for (const e of node.entries) out[e.key] = toPlain(e.value);
  return out;
}

/** Parse every document in a YAML stream to plain values. Returns an error message on failure. */
export function parsePlainDocuments(text: string): { docs: Plain[] } | { error: string } {
  try {
    const { docs, tabLine } = parseYamlDocuments(text);
    if (tabLine !== undefined) return { error: `Line ${tabLine} is indented with a tab. YAML only allows spaces.` };
    return { docs: docs.map((d) => toPlain(d.node)).filter((d) => d !== null) };
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Could not read the YAML." };
  }
}

export const isMap = (v: Plain | undefined): v is PlainMap => typeof v === "object" && v !== null && !Array.isArray(v);

/** Words YAML 1.1 (used by many tools, including older Kubernetes libraries) reads as booleans or null. */
const RESERVED = /^(?:true|false|yes|no|on|off|y|n|null|~)$/i;
const NUMBER_LIKE = /^[-+]?(?:\d[\d_]*(?:\.\d*)?|\.\d+)(?:e[-+]?\d+)?$|^0x[0-9a-f]+$|^0o[0-7]+$|^[-+]?\.(?:inf|nan)$/i;

/** Whether a string has to be quoted to be read back as the same string. */
export function needsQuotes(s: string): boolean {
  if (s === "") return true;
  if (RESERVED.test(s) || NUMBER_LIKE.test(s)) return true;
  if (/^\s|\s$/.test(s)) return true;
  if (/^[-?:,[\]{}#&*!|>'"%@`]/.test(s)) return true;
  if (/: |:$| #|\t/.test(s)) return true;
  return false;
}

function quote(s: string): string {
  return `"${s.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\t/g, "\\t")}"`;
}

function scalar(v: string | number | boolean | null): string {
  if (v === null) return "null";
  if (typeof v === "number" || typeof v === "boolean") return String(v);
  return needsQuotes(v) ? quote(v) : v;
}

const KEY_SAFE = /^[A-Za-z0-9_./-][A-Za-z0-9_./ -]*$/;
const key = (k: string) => (KEY_SAFE.test(k) && !needsQuotes(k) ? k : quote(k));

function isEmptyCollection(v: Plain): boolean {
  return (Array.isArray(v) && v.length === 0) || (isMap(v) && Object.keys(v).length === 0);
}

function inline(v: Plain): string {
  if (Array.isArray(v)) return "[]";
  if (isMap(v)) return "{}";
  return scalar(v);
}

function blockString(s: string, pad: string): string[] {
  const keep = s.endsWith("\n") ? "" : "-";
  const body = s.replace(/\n$/, "").split("\n");
  return [`|${keep}`, ...body.map((line) => (line === "" ? "" : pad + line))];
}

function emit(v: Plain, indent: number, out: string[], prefix: string): void {
  const pad = " ".repeat(indent);
  if (isMap(v) && Object.keys(v).length > 0) {
    let first = true;
    for (const [k, val] of Object.entries(v)) {
      const lead = first ? prefix : pad;
      first = false;
      writeEntry(`${lead}${key(k)}:`, val, indent, out);
    }
    return;
  }
  if (Array.isArray(v) && v.length > 0) {
    let first = true;
    for (const item of v) {
      const lead = first ? prefix : pad;
      first = false;
      if ((isMap(item) || Array.isArray(item)) && !isEmptyCollection(item)) {
        emit(item, indent + 2, out, `${lead}- `);
      } else if (typeof item === "string" && item.includes("\n")) {
        const [head, ...rest] = blockString(item, " ".repeat(indent + 2));
        out.push(`${lead}- ${head}`, ...rest);
      } else {
        out.push(`${lead}- ${inline(item)}`);
      }
    }
    return;
  }
  out.push(`${prefix}${inline(v)}`);
}

function writeEntry(head: string, val: Plain, indent: number, out: string[]) {
  if (typeof val === "string" && val.includes("\n")) {
    const [first, ...rest] = blockString(val, " ".repeat(indent + 2));
    out.push(`${head} ${first}`, ...rest);
  } else if ((isMap(val) || Array.isArray(val)) && !isEmptyCollection(val)) {
    // Sequences under a key sit at the key's indent, the common Kubernetes style.
    const childIndent = Array.isArray(val) ? indent : indent + 2;
    out.push(head);
    emit(val, childIndent, out, " ".repeat(childIndent));
  } else {
    out.push(`${head} ${inline(val)}`);
  }
}

/** Plain value → block-style YAML. Undefined map values are skipped. */
export function toYaml(value: Plain): string {
  const out: string[] = [];
  emit(stripUndefined(value), 0, out, "");
  return out.join("\n") + "\n";
}

/** Several documents separated by ---. */
export function toYamlDocuments(values: Plain[]): string {
  return values.map((v) => toYaml(v)).join("---\n");
}

function stripUndefined(v: Plain): Plain {
  if (Array.isArray(v)) return v.map(stripUndefined);
  if (isMap(v)) {
    const out: PlainMap = {};
    for (const [k, val] of Object.entries(v)) if (val !== undefined) out[k] = stripUndefined(val);
    return out;
  }
  return v;
}
