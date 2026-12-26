/**
 * A JSON reader that remembers line numbers and forgives comments and trailing commas, noting each one.
 * JSON.parse gives neither a line for a finding nor a clear message for the usual paste mistakes.
 */

export type JsonNode = { line: number } & (
  | { kind: "object"; entries: JsonEntry[] }
  | { kind: "array"; items: JsonNode[] }
  | { kind: "string"; value: string }
  | { kind: "number"; value: number }
  | { kind: "boolean"; value: boolean }
  | { kind: "null" }
);

export interface JsonEntry {
  key: string;
  line: number;
  value: JsonNode;
}

export interface JsonDocument {
  root: JsonNode;
  /** Line of the first comment or trailing comma: fine in JSONC, an error in strict JSON. */
  commentLine?: number;
  trailingCommaLine?: number;
  duplicateKeys: { key: string; line: number }[];
}

export class JsonError extends Error {
  constructor(
    message: string,
    public line: number,
  ) {
    super(message);
  }
}

const MAX_DEPTH = 60;

export function parseJsonc(text: string): JsonDocument {
  let at = 0;
  let line = 1;
  const doc: Omit<JsonDocument, "root"> = { duplicateKeys: [] };

  const fail = (message: string, where = line): never => {
    throw new JsonError(message, where);
  };
  const shown = () => (at >= text.length ? "the end of the text" : `“${text[at]}”`);

  function skip() {
    while (at < text.length) {
      const c = text[at];
      if (c === "\n") {
        line++;
        at++;
      } else if (c === " " || c === "\t" || c === "\r" || c === "\ufeff" || c === "\u00a0") at++;
      else if (c === "/" && text[at + 1] === "/") {
        doc.commentLine ??= line;
        while (at < text.length && text[at] !== "\n") at++;
      } else if (c === "/" && text[at + 1] === "*") {
        doc.commentLine ??= line;
        const started = line;
        at += 2;
        while (at < text.length && !(text[at] === "*" && text[at + 1] === "/")) {
          if (text[at] === "\n") line++;
          at++;
        }
        if (at >= text.length) fail("A /* comment is never closed", started);
        at += 2;
      } else return;
    }
  }

  function string(): string {
    if (text[at] === "“" || text[at] === "”" || text[at] === "‘" || text[at] === "’") fail("Curly quotes. JSON needs straight double quotes (\")");
    if (text[at] === "'") fail("Single quotes. JSON needs double quotes (\")");
    if (text[at] !== '"') fail(`Expected a string in double quotes, found ${shown()}`);
    const start = at++;
    while (at < text.length && text[at] !== '"') {
      if (text[at] === "\n") fail("A string is missing its closing quote");
      at += text[at] === "\\" ? 2 : 1;
    }
    if (at >= text.length) fail("A string is missing its closing quote");
    at++;
    try {
      return JSON.parse(text.slice(start, at)) as string;
    } catch {
      return fail("A string holds a bad escape. Write each backslash of a Windows path twice, as in C:\\\\Users");
    }
  }

  function value(depth: number): JsonNode {
    if (depth > MAX_DEPTH) fail("Nested too deeply");
    skip();
    const started = line;
    const c = text[at];
    if (c === "{") {
      at++;
      const entries: JsonEntry[] = [];
      const seen = new Set<string>();
      for (;;) {
        skip();
        if (text[at] === "}") {
          at++;
          return { kind: "object", entries, line: started };
        }
        const keyLine = line;
        if (at >= text.length) fail("A { is never closed", started);
        const key = string();
        skip();
        if (text[at] !== ":") fail(`Expected “:” after “${key}”, found ${shown()}`);
        at++;
        if (seen.has(key)) doc.duplicateKeys.push({ key, line: keyLine });
        seen.add(key);
        entries.push({ key, line: keyLine, value: value(depth + 1) });
        const ended = line;
        skip();
        if (text[at] === ",") {
          const comma = line;
          at++;
          skip();
          if (text[at] === "}") doc.trailingCommaLine ??= comma;
        } else if (at >= text.length) fail("A { is never closed", started);
        else if (text[at] !== "}") fail(`Expected a comma after “${key}”, found ${shown()}`, ended);
      }
    }
    if (c === "[") {
      at++;
      const items: JsonNode[] = [];
      for (;;) {
        skip();
        if (text[at] === "]") {
          at++;
          return { kind: "array", items, line: started };
        }
        if (at >= text.length) fail("A [ is never closed", started);
        items.push(value(depth + 1));
        const ended = line;
        skip();
        if (text[at] === ",") {
          const comma = line;
          at++;
          skip();
          if (text[at] === "]") doc.trailingCommaLine ??= comma;
        } else if (at >= text.length) fail("A [ is never closed", started);
        else if (text[at] !== "]") fail(`Expected a comma in the list, found ${shown()}`, ended);
      }
    }
    if (c === '"' || c === "'" || c === "“" || c === "”") return { kind: "string", value: string(), line: started };
    const word = /^(?:true|false|null|-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?)(?![\w.])/.exec(text.slice(at, at + 40))?.[0];
    if (!word) return fail(at >= text.length ? "The text ends where a value should be" : `Expected a value, found ${shown()}`);
    at += word.length;
    if (word === "null") return { kind: "null", line: started };
    if (word === "true" || word === "false") return { kind: "boolean", value: word === "true", line: started };
    return { kind: "number", value: Number(word), line: started };
  }

  const root = value(0);
  skip();
  if (at < text.length) fail(`Extra text after the JSON, starting with ${shown()}`);
  return { root, ...doc };
}

/** The last entry with this key, as JSON.parse would keep. */
export const field = (node: JsonNode | undefined, key: string): JsonNode | undefined =>
  node?.kind === "object" ? node.entries.findLast((entry) => entry.key === key)?.value : undefined;

export const stringOf = (node: JsonNode | undefined): string | undefined => (node?.kind === "string" ? node.value : undefined);

/** Back to a plain value, with a chance to replace each string. */
export function toValue(node: JsonNode, replace: (node: JsonNode & { kind: "string" }) => string = (n) => n.value): unknown {
  switch (node.kind) {
    case "object":
      return Object.fromEntries(node.entries.map((entry) => [entry.key, toValue(entry.value, replace)]));
    case "array":
      return node.items.map((item) => toValue(item, replace));
    case "string":
      return replace(node);
    case "null":
      return null;
    default:
      return node.value;
  }
}

/**
 * Strict JSON for the tools that read a machine-made or cloud document. A failure names the line and what
 * is wrong there. Comments and trailing commas are read anyway, and `loose` says what the real parser rejects.
 */
export function readJson(text: string): { value: unknown; loose?: string } | { error: string } {
  try {
    return { value: JSON.parse(text) as unknown };
  } catch {
    // Read again below, by the parser that knows the line.
  }
  if (!/^[\s\ufeff]*(?:[{["]|\/[/*])/.test(text)) return { error: "This is not JSON. It should start with {." };
  try {
    const doc = parseJsonc(text);
    const loose = doc.trailingCommaLine
      ? `Line ${doc.trailingCommaLine} has a comma with nothing after it`
      : doc.commentLine
        ? `Line ${doc.commentLine} has a comment`
        : undefined;
    return { value: toValue(doc.root), loose };
  } catch (error) {
    if (error instanceof JsonError) return { error: `Line ${error.line}: ${error.message}.` };
    return { error: "This is not valid JSON." };
  }
}
