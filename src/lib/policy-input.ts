/**
 * Finds the IAM policy in what people really have on screen: the JSON itself, the answer of an AWS CLI
 * command that wraps it, a CloudFormation template, or Terraform. Returns plain policy documents;
 * iam-policy.ts explains them. Nothing here is evaluated: a value that only Terraform or CloudFormation
 * can fill in stays in the text as ${...}.
 */
import { readJson } from "./jsonc";
import { parsePlainDocuments } from "./yaml";

export type Json = string | number | boolean | null | Json[] | { [key: string]: Json };
type Obj = { [key: string]: Json };

export interface FoundPolicy {
  /** Which policy it is when a file holds several, such as "DeployRole: AssumeRolePolicyDocument". */
  label: string;
  doc: Json;
}

export interface PolicyInput {
  policies: FoundPolicy[];
  /** Where the policies were found, for the reader: "Terraform". Absent for a plain policy. */
  from?: string;
  /** What a strict JSON parser rejects in the text. */
  loose?: string;
}

/** Enough for a large template without filling the page with buttons. */
const MAX_POLICIES = 40;

const isObj = (v: Json | undefined): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const isStatement = (v: Json | undefined) => isObj(v) && ("Effect" in v || "Action" in v || "NotAction" in v);
const isPolicy = (v: Json | undefined): v is Obj => isObj(v) && "Statement" in v && (Array.isArray(v.Statement) ? v.Statement.some(isStatement) : isStatement(v.Statement));

/** `{ "Ref": "Bucket" }` and `{ "Fn::Sub": "..." }` as the text a reader expects. */
function resolveIntrinsics(value: Json): Json {
  if (typeof value === "string") return value.replace(/^Fn::Sub:\s*/, "");
  if (Array.isArray(value)) return value.map(resolveIntrinsics);
  if (!isObj(value)) return value;
  const keys = Object.keys(value);
  if (keys.length === 1 && (keys[0] === "Ref" || keys[0].startsWith("Fn::"))) {
    const inner = value[keys[0]];
    if (keys[0] === "Ref") return `\${${String(inner)}}`;
    if (keys[0] === "Fn::Sub") return String(Array.isArray(inner) ? inner[0] : inner);
    if (keys[0] === "Fn::GetAtt") return `\${${Array.isArray(inner) ? inner.join(".") : String(inner)}}`;
    if (keys[0] === "Fn::Join" && Array.isArray(inner) && Array.isArray(inner[1])) return inner[1].map((part) => String(resolveIntrinsics(part))).join(String(inner[0]));
    return `\${${keys[0].slice(4)}}`;
  }
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, resolveIntrinsics(item)]));
}

/** A policy the CLI or the API returned as text: JSON in a string, sometimes percent-encoded. */
function policyInString(text: string): Obj | null {
  let raw = text.trim();
  if (/^%7B/i.test(raw)) {
    try {
      raw = decodeURIComponent(raw);
    } catch {
      return null;
    }
  }
  if (!raw.startsWith("{") || !raw.includes("Statement")) return null;
  const read = readJson(raw);
  return "error" in read || !isPolicy(read.value as Json) ? null : (read.value as Obj);
}

/** Every policy inside a CLI answer or a template, with a name for each. */
function collect(root: Json): FoundPolicy[] {
  const found: FoundPolicy[] = [];
  const visit = (value: Json, key: string, owner: string, depth: number) => {
    if (depth > 30 || found.length >= MAX_POLICIES) return;
    const add = (doc: Json) => found.push({ label: [owner, key].filter(Boolean).join(": "), doc: resolveIntrinsics(doc) });
    if (typeof value === "string") {
      const doc = policyInString(value);
      if (doc) add(doc);
    } else if (Array.isArray(value)) value.forEach((item) => visit(item, key, owner, depth + 1));
    else if (isPolicy(value)) add(value);
    else if (isObj(value)) {
      const named = ["PolicyName", "RoleName", "UserName", "GroupName"].map((name) => value[name]).find((name) => typeof name === "string");
      for (const [childKey, child] of Object.entries(value)) visit(child, childKey, key === "Resources" ? childKey : typeof named === "string" ? named : owner, depth + 1);
    }
  };
  visit(root, "", "", 0);
  return found;
}

/* ---------- Terraform ---------- */

/** Reads the parts of HCL that a policy uses. Anything it cannot work out is kept as "${...}". */
class Hcl {
  constructor(
    private text: string,
    public at = 0,
  ) {}

  skip(newlines = true) {
    for (;;) {
      const rest = this.text.slice(this.at, this.at + 2);
      if (rest[0] === "#" || rest === "//") while (this.at < this.text.length && this.text[this.at] !== "\n") this.at++;
      else if (rest === "/*") {
        const end = this.text.indexOf("*/", this.at);
        this.at = end < 0 ? this.text.length : end + 2;
      } else if (rest[0] === " " || rest[0] === "\t" || rest[0] === "\r" || (newlines && rest[0] === "\n")) this.at++;
      else return;
    }
  }

  private word(): string {
    const word = /^[\w-]+/.exec(this.text.slice(this.at, this.at + 200))?.[0] ?? "";
    this.at += word.length;
    return word;
  }

  private quoted(): string {
    let out = "";
    let depth = 0;
    this.at++;
    while (this.at < this.text.length) {
      const c = this.text[this.at];
      if (c === "\\" && depth === 0) {
        const next = this.text[this.at + 1] ?? "";
        out += next === "n" ? "\n" : next === "t" ? "\t" : next;
        this.at += 2;
        continue;
      }
      if (c === '"' && depth === 0) {
        this.at++;
        break;
      }
      if ((c === "$" || c === "%") && this.text[this.at + 1] === "{") {
        depth++;
        out += c;
        this.at++;
      } else if (c === "}" && depth > 0) depth--;
      out += this.text[this.at++];
    }
    return out;
  }

  /** Text up to the end of an expression this reader does not evaluate. */
  private raw(): string {
    const start = this.at;
    let depth = 0;
    while (this.at < this.text.length) {
      const c = this.text[this.at];
      if (c === '"') {
        this.quoted();
        continue;
      }
      if ("([{".includes(c)) depth++;
      else if (")]}".includes(c)) {
        if (depth === 0) break;
        depth--;
      } else if (depth === 0 && (c === "," || c === "\n" || c === "#")) break;
      this.at++;
    }
    return this.text.slice(start, this.at).trim();
  }

  value(depth = 0): Json {
    this.skip();
    const start = this.at;
    if (depth > 40) return this.raw();
    const c = this.text[this.at];
    let out: Json;
    if (/^[[{]\s*for\s/.test(this.text.slice(this.at, this.at + 20))) {
      return `\${${this.raw().replace(/\s+/g, " ")}}`;
    } else if (c === "[") {
      out = [];
      this.at++;
      for (;;) {
        this.skip();
        if (this.at >= this.text.length || this.text[this.at] === "]") break;
        if (this.text[this.at] === ",") this.at++;
        else out.push(this.value(depth + 1));
      }
      this.at++;
    } else if (c === "{") {
      const obj: Obj = {};
      this.at++;
      for (;;) {
        this.skip();
        if (this.at >= this.text.length || this.text[this.at] === "}") break;
        if (this.text[this.at] === ",") {
          this.at++;
          continue;
        }
        const key = this.text[this.at] === '"' ? this.quoted() : this.word() || this.raw();
        this.skip();
        if (this.text[this.at] !== "=" && this.text[this.at] !== ":") {
          // Not a key: move on rather than loop.
          this.at++;
          continue;
        }
        this.at++;
        obj[key] = this.value(depth + 1);
      }
      this.at++;
      out = obj;
    } else if (c === '"') out = this.quoted();
    else {
      const text = this.raw();
      // A stray bracket or comma would leave the reader where it was.
      if (this.at === start) this.at++;
      return /^(?:true|false)$/.test(text) ? text === "true" : /^-?\d+$/.test(text) ? Number(text) : `\${${text}}`;
    }
    // Something follows the literal, such as "a" == "b" ? ...: keep the whole expression as text.
    this.skip(false);
    if (this.at < this.text.length && !/[\n,\]})#]/.test(this.text[this.at])) {
      this.raw();
      return `\${${this.text.slice(start, this.at).trim()}}`;
    }
    return out;
  }

  /** The inside of a block, from just after its "{": attributes, and nested blocks by type. */
  body(): { attrs: Obj; blocks: { type: string; labels: string[]; body: ReturnType<Hcl["body"]> }[] } {
    const attrs: Obj = {};
    const blocks: { type: string; labels: string[]; body: ReturnType<Hcl["body"]> }[] = [];
    while (this.at < this.text.length) {
      this.skip();
      if (this.text[this.at] === "}") {
        this.at++;
        break;
      }
      const name = this.word();
      if (!name) {
        this.at++;
        continue;
      }
      const labels: string[] = [];
      this.skip(false);
      while (this.text[this.at] === '"') {
        labels.push(this.quoted());
        this.skip(false);
      }
      if (this.text[this.at] === "=") {
        this.at++;
        attrs[name] = this.value();
      } else if (this.text[this.at] === "{") {
        this.at++;
        blocks.push({ type: name, labels, body: this.body() });
      }
    }
    return { attrs, blocks };
  }
}

const DOCUMENT_BLOCK = /\bdata\s+"aws_iam_policy_document"\s+"([^"]+)"\s*\{/g;

function fromTerraform(text: string): FoundPolicy[] {
  const found: FoundPolicy[] = [];
  for (const match of text.matchAll(DOCUMENT_BLOCK)) {
    const { attrs, blocks } = new Hcl(text, match.index + match[0].length).body();
    const statements: Json[] = [];
    for (const block of blocks) {
      // dynamic "statement" { content { ... } } is read as one statement.
      const body = block.type === "dynamic" && block.labels[0] === "statement" ? block.body.blocks.find((b) => b.type === "content")?.body : block.type === "statement" ? block.body : undefined;
      if (!body) continue;
      const a = body.attrs;
      const statement: Obj = { Effect: a.effect ?? "Allow" };
      for (const [from, to] of [["sid", "Sid"], ["actions", "Action"], ["not_actions", "NotAction"], ["resources", "Resource"], ["not_resources", "NotResource"]] as const) if (a[from] !== undefined) statement[to] = a[from];
      for (const [type, to] of [["principals", "Principal"], ["not_principals", "NotPrincipal"]] as const) {
        const who = body.blocks.filter((b) => b.type === type);
        if (who.length === 0) continue;
        if (who.some((b) => b.body.attrs.type === "*")) statement[to] = "*";
        else {
          const principal: Obj = {};
          for (const { body: { attrs: p } } of who) principal[String(p.type)] = [...((principal[String(p.type)] as Json[]) ?? []), ...(Array.isArray(p.identifiers) ? p.identifiers : [p.identifiers ?? ""])];
          statement[to] = principal;
        }
      }
      const conditions: Obj = {};
      for (const { type, body: { attrs: c } } of body.blocks) {
        if (type !== "condition") continue;
        const test = String(c.test);
        conditions[test] = { ...((conditions[test] as Obj) ?? {}), [String(c.variable)]: c.values ?? [] };
      }
      if (Object.keys(conditions).length > 0) statement.Condition = conditions;
      statements.push(statement);
    }
    if (statements.length > 0) found.push({ label: match[1], doc: { Version: attrs.version ?? "2012-10-17", Statement: statements } });
  }
  const ownerAt = (index: number) => [...text.slice(0, index).matchAll(/\b(?:resource|data)\s+"[^"]+"\s+"([^"]+)"/g)].at(-1)?.[1] ?? "policy";
  const attributeAt = (index: number) => /([\w]+)\s*=\s*$/.exec(text.slice(0, index))?.[1];
  const label = (index: number) => [ownerAt(index), attributeAt(index)].filter(Boolean).join(": ");
  for (const match of text.matchAll(/\bjsonencode\s*\(/g)) {
    const doc = new Hcl(text, match.index + match[0].length).value();
    if (isPolicy(doc)) found.push({ label: label(match.index), doc });
  }
  for (const match of text.matchAll(/<<[-~]?"?(\w+)"?[ \t]*\n([\s\S]*?)\n[ \t]*\1\b/g)) {
    const doc = policyInString(match[2]);
    if (doc) found.push({ label: label(match.index), doc });
  }
  return found.slice(0, MAX_POLICIES);
}

/* ---------- AccessDenied ---------- */

/** An AccessDenied message pasted in place of a policy: says what was refused and which policy to look at. */
function accessDenied(text: string): string | null {
  const m = /(?:User: (\S+) is |You are )not authorized to perform:? (?:this operation|([\w-]+:[\w*]+))(?: on resource: (\S+))?(?:\s+(because|with) ([^\n]*))?/i.exec(text);
  if (!m) return null;
  const [, , action, , how, why = ""] = m;
  const start = `This is an AccessDenied error, not a policy.${action ? ` The refused action is ${action}.` : ""}`;
  const type = /\b(service control|resource control|permissions boundary|session|identity-based|resource-based|VPC endpoint)\b/i.exec(why)?.[1];
  const policy = type ? (/boundary/i.test(type) ? type : `${type} policy`) : "";
  if (how === "with" || /explicit deny/i.test(why)) return `${start} An explicit Deny${policy ? ` in a ${policy}` : ""} caused it, so adding an Allow will not help. Paste that policy to find the statement.`;
  return `${start} ${policy ? `No ${policy} allows it.` : "The message does not say which policy is missing."} Paste the policy that should allow it to see why it does not.`;
}

/* ---------- Reading ---------- */

const NO_POLICY = 'No Statement found. A policy looks like { "Version": "2012-10-17", "Statement": [...] }.';

/** CloudFormation's short tags, which the YAML reader does not know, as text. */
const plainTags = (yaml: string) =>
  yaml
    .replace(/!Sub\s+(?=["'\w$*])/g, "")
    .replace(/!(?:Ref|GetAtt)\s+["']?([\w.:]+)["']?/g, '"${$1}"')
    .replace(/!(Join|Select|If|Split|FindInMap|ImportValue|Sub)\s+\[.*\]/g, '"${$1}"');

export function readPolicies(text: string): PolicyInput | { error: string } {
  if (/\bdata\s+"aws_iam_policy_document"|\bjsonencode\s*\(|\bresource\s+"aws_\w+"/.test(text)) {
    const policies = fromTerraform(text);
    return policies.length > 0 ? { policies, from: "Terraform" } : { error: "No policy found in this Terraform. It reads aws_iam_policy_document data sources, jsonencode({ ... }) and JSON between <<EOF markers." };
  }

  if (/^[\s\ufeff]*(?:[[{"]|\/[/*])/.test(text)) {
    const read = readJson(text);
    if ("error" in read) return read;
    const value = read.value as Json;
    if (Array.isArray(value) && value.length > 0 && value.every(isStatement)) return { policies: [{ label: "", doc: { Version: "2012-10-17", Statement: value } }], loose: read.loose };
    if (typeof value === "string") {
      const doc = policyInString(value);
      if (doc) return { policies: [{ label: "", doc }] };
    }
    if (!isObj(value)) return { error: "A policy is a JSON object with a Statement." };
    // A whole policy, or one bare statement.
    if ("Statement" in value || "Effect" in value) return { policies: [{ label: "", doc: resolveIntrinsics(value) }], loose: read.loose };
    const policies = collect(value);
    if (policies.length === 0) return { error: NO_POLICY };
    return { policies, from: "Resources" in value ? "a CloudFormation template" : "the AWS CLI output" };
  }

  const denied = accessDenied(text);
  if (denied) return { error: denied };

  if (/^\s*(?:- )?["']?(?:Statement|Effect|\w*PolicyDocument|KeyPolicy|Resources)["']?\s*:/m.test(text)) {
    const read = parsePlainDocuments(plainTags(text));
    if ("error" in read) return read;
    const value = read.docs[0] as Json;
    if (Array.isArray(value) && value.length > 0 && value.every(isStatement)) return { policies: [{ label: "", doc: { Version: "2012-10-17", Statement: value } }], from: "YAML" };
    if (isObj(value) && ("Statement" in value || "Effect" in value)) return { policies: [{ label: "", doc: resolveIntrinsics(value) }], from: "YAML" };
    const policies = collect(value ?? null);
    return policies.length > 0 ? { policies, from: isObj(value) && "Resources" in value ? "a CloudFormation template" : "YAML" } : { error: "No policy with a Statement found in this YAML." };
  }
  return { error: "This does not look like a policy. Paste its JSON, the output of an aws iam command, or the CloudFormation or Terraform that holds it." };
}
