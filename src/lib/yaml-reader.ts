/**
 * A minimal, indentation-aware YAML reader for the tools that take pasted YAML: block maps, block
 * sequences, flow collections, block scalars, anchors, aliases and merge keys. Every node keeps its
 * line, so a checker can point at it.
 */

/* ------------------------------------------------------------------ */
/* A minimal YAML reader                                               */
/* ------------------------------------------------------------------ */

export interface YScalar {
  kind: "scalar";
  line: number;
  value: string | null;
  /** Written with no quotes and no tag, so YAML may read it as a number or a boolean. */
  plain?: true;
}
export interface YEntry {
  key: string;
  line: number;
  value: YNode;
}
export interface YMap {
  kind: "map";
  line: number;
  entries: YEntry[];
}
export interface YSeq {
  kind: "seq";
  line: number;
  items: YNode[];
}
export type YNode = YScalar | YMap | YSeq;

interface Line {
  n: number;
  raw: string;
  indent: number;
  /** Content with the comment removed and trimmed; "" for blank and comment-only lines. */
  text: string;
}

function stripComment(s: string): string {
  let quote: string | null = null;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quote) {
      if (c === "\\" && quote === '"') i++;
      else if (c === quote) quote = null;
    } else if (c === '"' || c === "'") {
      if (i === 0 || /[\s:[{,-]/.test(s[i - 1])) quote = c;
    } else if (c === "#" && (i === 0 || /\s/.test(s[i - 1]))) {
      return s.slice(0, i);
    }
  }
  return s;
}

function unquote(s: string): string {
  if (s.length >= 2 && s.startsWith('"') && s.endsWith('"'))
    return s.slice(1, -1).replace(/\\(["\\/nt])/g, (_, c: string) => (c === "n" ? "\n" : c === "t" ? "\t" : c));
  if (s.length >= 2 && s.startsWith("'") && s.endsWith("'")) return s.slice(1, -1).replace(/''/g, "'");
  return s;
}

/** Splits off a leading anchor (&name) and tag (!!str), and says whether there was a tag. */
function readProps(s: string): { rest: string; anchor?: string; tagged?: boolean } {
  let out = s;
  let anchor: string | undefined;
  let tagged = false;
  for (;;) {
    const m = out.match(/^(?:&([^\s]+)|!\S*)(?:\s+|$)/);
    if (!m) return { rest: out, anchor, tagged };
    if (m[1]) anchor = m[1];
    else tagged = true;
    out = out.slice(m[0].length);
  }
}

const ALIAS_RE = /^\*([^\s,[\]{}]+)$/;

/**
 * Applies merge keys (`<<: *base`, `<<: [*a, *b]`): the merged maps' entries are added where
 * the `<<` key stands, earlier maps win over later ones, and keys written in the map itself win
 * over everything merged, wherever they are written.
 */
function applyMerges(map: YMap): YMap {
  if (!map.entries.some((e) => e.key === "<<")) return map;
  const local = new Set(map.entries.filter((e) => e.key !== "<<").map((e) => e.key));
  const added = new Set<string>();
  const entries: YEntry[] = [];
  for (const e of map.entries) {
    if (e.key !== "<<") {
      entries.push(e);
      continue;
    }
    const sources = e.value.kind === "seq" ? e.value.items : [e.value];
    if (!sources.every((s) => s.kind === "map")) {
      entries.push(e); // not a merge we can apply: keep it as an ordinary key
      continue;
    }
    for (const src of sources as YMap[])
      for (const m of src.entries)
        if (!local.has(m.key) && !added.has(m.key)) {
          added.add(m.key);
          entries.push(m);
        }
  }
  return { ...map, entries };
}

const KEY_RE = /^(?:"((?:[^"\\]|\\.)*)"|'((?:[^']|'')*)'|([^\s#'"\-[{][^:]*?|-[^\s:][^:]*?))\s*:(?:\s+(.*))?$/;

function isSeqLine(text: string) {
  return text === "-" || text.startsWith("- ");
}

/** Flow collections: [a, b] and {k: v}. Returns a scalar holding the raw text if it does not parse. */
function parseFlow(src: string, line: number, alias: (name: string) => YNode | undefined = () => undefined): YNode {
  let i = 0;
  const ws = () => {
    while (i < src.length && /\s/.test(src[i])) i++;
  };
  const scalarUntil = (stops: string): string => {
    ws();
    if (src[i] === '"' || src[i] === "'") {
      const q = src[i];
      let j = i + 1;
      while (j < src.length && src[j] !== q) j += src[j] === "\\" && q === '"' ? 2 : 1;
      const raw = src.slice(i, j + 1);
      i = j + 1;
      return unquote(raw);
    }
    const start = i;
    while (i < src.length && !stops.includes(src[i]) && !(src[i] === ":" && /[\s,\]}]/.test(src[i + 1] ?? " "))) i++;
    return src.slice(start, i).trim();
  };
  const value = (): YNode => {
    ws();
    if (src[i] === "[") {
      i++;
      const items: YNode[] = [];
      for (;;) {
        ws();
        if (src[i] === "]") {
          i++;
          break;
        }
        if (i >= src.length) throw new Error("unclosed");
        items.push(value());
        ws();
        if (src[i] === ",") i++;
        else if (src[i] !== "]") throw new Error("bad sequence");
      }
      return { kind: "seq", line, items };
    }
    if (src[i] === "{") {
      i++;
      const entries: YEntry[] = [];
      for (;;) {
        ws();
        if (src[i] === "}") {
          i++;
          break;
        }
        if (i >= src.length) throw new Error("unclosed");
        const key = scalarUntil(",}");
        ws();
        let v: YNode = { kind: "scalar", line, value: null };
        if (src[i] === ":") {
          i++;
          v = value();
        }
        entries.push({ key, line, value: v });
        ws();
        if (src[i] === ",") i++;
        else if (src[i] !== "}") throw new Error("bad map");
      }
      return applyMerges({ kind: "map", line, entries });
    }
    const quoted = src[i] === '"' || src[i] === "'";
    const s = scalarUntil(",]}");
    const ref = quoted ? null : s.match(ALIAS_RE);
    if (ref) return alias(ref[1]) ?? { kind: "scalar", line, value: null };
    return { kind: "scalar", line, value: s === "" || s === "~" || s === "null" ? null : s, ...(quoted ? {} : { plain: true as const }) };
  };
  try {
    const node = value();
    ws();
    if (i < src.length) throw new Error("trailing");
    return node;
  } catch {
    return { kind: "scalar", line, value: src };
  }
}

function flowBalanced(s: string): boolean {
  let depth = 0;
  let quote: string | null = null;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quote) {
      if (c === "\\" && quote === '"') i++;
      else if (c === quote) quote = null;
    } else if (c === '"' || c === "'") quote = c;
    else if (c === "[" || c === "{") depth++;
    else if (c === "]" || c === "}") depth--;
  }
  return depth <= 0;
}

class Reader {
  private pos = 0;
  private lines: Line[];
  constructor(lines: Line[]) {
    this.lines = lines;
  }

  private peek(): Line | undefined {
    while (this.pos < this.lines.length && this.lines[this.pos].text === "") this.pos++;
    return this.lines[this.pos];
  }

  parseDocument(): YNode | null {
    const first = this.peek();
    if (!first) return null;
    return this.parseNode(first.indent);
  }

  /** Lines deeper than `indent` that continue a plain or quoted scalar. */
  private continuation(indent: number, value: string): string {
    let out = value;
    for (let l = this.peek(); l && l.indent > indent && !isSeqLine(l.text) && !KEY_RE.test(l.text); l = this.peek()) {
      out += " " + l.text;
      this.pos++;
    }
    return out;
  }

  private blockScalar(parentIndent: number, indicator: string, line: number): YScalar {
    const body: string[] = [];
    while (this.pos < this.lines.length) {
      const l = this.lines[this.pos];
      const blank = l.raw.trim() === "";
      if (!blank && l.indent <= parentIndent) break;
      body.push(l.raw);
      this.pos++;
    }
    while (body.length && body[body.length - 1].trim() === "") body.pop();
    const min = Math.min(...body.filter((b) => b.trim() !== "").map((b) => b.match(/^ */)![0].length));
    const text = body.map((b) => b.slice(Number.isFinite(min) ? min : 0));
    return { kind: "scalar", line, value: indicator.startsWith(">") ? text.join(" ") : text.join("\n") };
  }

  /** Anchored nodes of this document, for aliases (*name) and merge keys. */
  private anchors = new Map<string, YNode>();
  private alias = (name: string) => this.anchors.get(name);

  private inlineValue(rest: string, indent: number, line: number): YNode {
    const { rest: v, anchor, tagged } = readProps(rest);
    const node = this.inlineNode(v, indent, line);
    if (tagged && node.kind === "scalar") delete node.plain;
    if (anchor) this.anchors.set(anchor, node);
    return node;
  }

  private inlineNode(v: string, indent: number, line: number): YNode {
    if (v === "") return this.nested(indent, line);
    const ref = v.match(ALIAS_RE);
    if (ref) return this.alias(ref[1]) ?? { kind: "scalar", line, value: null };
    if (/^[|>][-+0-9]*$/.test(v)) return this.blockScalar(indent, v, line);
    if (v.startsWith("[") || v.startsWith("{")) {
      let src = v;
      while (!flowBalanced(src)) {
        const l = this.peek();
        // The closing bracket often stands in the key's own column
        if (!l || l.indent < indent || (l.indent === indent && !/^[\]}]/.test(l.text))) break;
        src += " " + l.text;
        this.pos++;
      }
      return parseFlow(src, line, this.alias);
    }
    const full = this.continuation(indent, v);
    return { kind: "scalar", line, value: full === "~" || full === "null" ? null : unquote(full), ...(/^["']/.test(full) ? {} : { plain: true as const }) };
  }

  /** The value of a key or item written on the following lines. */
  private nested(indent: number, line: number): YNode {
    const next = this.peek();
    if (next && next.indent > indent) return this.parseNode(next.indent);
    if (next && next.indent === indent && isSeqLine(next.text)) return this.parseSeq(indent);
    return { kind: "scalar", line, value: null };
  }

  private parseNode(indent: number): YNode {
    const l = this.peek()!;
    if (isSeqLine(l.text)) return this.parseSeq(indent);
    if (KEY_RE.test(l.text)) return this.parseMap(indent);
    this.pos++;
    // A value that starts on a line of its own goes on for as long as the lines are not further left
    return this.inlineValue(l.text, indent - 1, l.n);
  }

  private parseMap(indent: number): YMap {
    const map: YMap = { kind: "map", line: this.peek()!.n, entries: [] };
    for (let l = this.peek(); l && l.indent >= indent; l = this.peek()) {
      if (l.indent > indent) {
        this.pos++; // stray deeper line: skip it rather than guess
        continue;
      }
      if (isSeqLine(l.text)) break;
      const m = l.text.match(KEY_RE);
      this.pos++;
      if (!m) continue;
      const key = m[1] ?? (m[2] !== undefined ? m[2].replace(/''/g, "'") : m[3].trim());
      const value = this.inlineValue(m[4] ?? "", indent, l.n);
      map.entries.push({ key, line: l.n, value });
    }
    return applyMerges(map);
  }

  private parseSeq(indent: number): YSeq {
    const seq: YSeq = { kind: "seq", line: this.peek()!.n, items: [] };
    for (let l = this.peek(); l && l.indent === indent && isSeqLine(l.text); l = this.peek()) {
      const rest = l.text === "-" ? "" : l.text.slice(1).trimStart();
      const props = readProps(rest);
      if (props.rest === "") {
        this.pos++;
        const node = this.nested(indent, l.n);
        if (props.anchor) this.anchors.set(props.anchor, node);
        seq.items.push(node);
        continue;
      }
      // Re-read the rest of the line as if it started at its own column.
      const column = indent + (l.text.length - rest.length);
      l.indent = column;
      l.text = rest;
      seq.items.push(this.parseNode(column));
    }
    return seq;
  }
}

/** Splits on `---` and reads each document. Line numbers are those of the whole input. */
export function parseYamlDocuments(text: string): { docs: { node: YNode; line: number }[]; tabLine?: number } {
  const raw = text.replace(/\r\n?/g, "\n").split("\n");
  const docs: { node: YNode; line: number }[] = [];
  let current: Line[] = [];
  let tabLine: number | undefined;
  const flush = () => {
    const node = new Reader(current).parseDocument();
    const first = current.find((l) => l.text !== "");
    if (node && first) docs.push({ node, line: first.n });
    current = [];
  };
  raw.forEach((r, i) => {
    if (/^---(\s|$)/.test(r) || /^\.\.\.\s*$/.test(r)) {
      flush();
      const after = r.slice(3).trim();
      if (r.startsWith("---") && after && !after.startsWith("#")) current.push({ n: i + 1, raw: after, indent: 0, text: after });
      return;
    }
    if (/^%/.test(r) && current.length === 0) return; // directives such as %YAML 1.2
    const lead = r.match(/^[ \t]*/)![0];
    const content = stripComment(r).trim();
    if (lead.includes("\t") && content !== "" && tabLine === undefined) tabLine = i + 1;
    current.push({ n: i + 1, raw: r, indent: lead.replace(/\t/g, " ").length, text: content });
  });
  flush();
  return { docs, tabLine };
}

/* ------------------------------------------------------------------ */
/* Accessors                                                           */
/* ------------------------------------------------------------------ */

export function entry(n: YNode | undefined, key: string): YEntry | undefined {
  return n?.kind === "map" ? n.entries.find((e) => e.key === key) : undefined;
}
export function get(n: YNode | undefined, ...keys: string[]): YNode | undefined {
  let cur = n;
  for (const k of keys) cur = entry(cur, k)?.value;
  return cur;
}
export function str(n: YNode | undefined): string | undefined {
  return n?.kind === "scalar" && n.value !== null ? n.value : undefined;
}
export function items(n: YNode | undefined): YNode[] {
  return n?.kind === "seq" ? n.items : [];
}
