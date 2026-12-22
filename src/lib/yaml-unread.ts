import type { YNode } from "./k8s-manifest";

/**
 * Line numbers of a YAML text that the reader in k8s-manifest.ts passed over, so a tool can say
 * "line 12 was not read" instead of dropping it silently. Usually these are bad indentation or a
 * key with no space after the colon.
 */
export function unreadLines(text: string, nodes: YNode[]): number[] {
  const read = new Set<number>();
  const visit = (n: YNode) => {
    read.add(n.line);
    if (n.kind === "seq") n.items.forEach(visit);
    if (n.kind === "map")
      for (const e of n.entries) {
        read.add(e.line);
        visit(e.value);
      }
  };
  nodes.forEach(visit);

  const out: number[] = [];
  let blockIndent = -1; // inside a block scalar whose key sits at this indent
  let depth = 0; // open brackets of a flow collection
  let last: { indent: number; scalar: boolean } | undefined;
  text
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .forEach((raw, i) => {
      const trimmed = raw.trim();
      if (trimmed === "") return;
      const indent = raw.length - raw.trimStart().length;
      if (blockIndent >= 0) {
        if (indent > blockIndent) return;
        blockIndent = -1;
      }
      const code = trimmed.replace(/(^|\s)#.*$/, "").trim();
      if (code === "" || /^(---|\.\.\.|%)/.test(raw)) return;
      const brackets = (s: string) => {
        const bare = s.replace(/"(?:[^"\\]|\\.)*"|'(?:[^']|'')*'/g, "");
        return (bare.match(/[[{]/g)?.length ?? 0) - (bare.match(/[\]}]/g)?.length ?? 0);
      };
      if (depth > 0) {
        depth += brackets(code);
        return;
      }
      if (read.has(i + 1) || /^(- )*<<\s*:/.test(code)) {
        if (/(^|[:\s])[|>][-+0-9]*$/.test(code)) blockIndent = indent;
        else if (/(^|\s)[[{]/.test(code)) depth = Math.max(0, brackets(code));
        last = { indent, scalar: !/:$|^-$/.test(code) };
        return;
      }
      // A plain or quoted value carried on to the next line.
      if (last?.scalar && indent > last.indent && !/^[^"'\s][^:]*:(\s|$)|^- /.test(code)) return;
      out.push(i + 1);
    });
  return out;
}

/** "Line 4 was not read" or "Lines 4, 5 and 9 were not read", or null when everything was read. */
export function unreadWarning(lines: number[]): string | null {
  if (lines.length === 0) return null;
  const shown = lines.slice(0, 5);
  const rest = lines.length - shown.length;
  const list = shown.length === 1 && rest === 0 ? `Line ${shown[0]} was` : `Lines ${shown.join(", ")}${rest > 0 ? ` and ${rest} more` : ""} were`;
  return `${list} not understood and left out of the result. Check the indentation, and that each colon has a space after it.`;
}
