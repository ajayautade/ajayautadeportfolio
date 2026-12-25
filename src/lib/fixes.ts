/**
 * The "corrected file" the Dockerfile, workflow and manifest checkers give back.
 *
 * Each checker has a list of fixes that edit the pasted text. This file decides which of them apply:
 * a fix is only offered when running the checker on its output shows that the problem is gone and
 * that no new one appeared. Everything else in the file (comments, order, spacing) stays as it was.
 */

export interface Fix {
  id: string;
  /** What it does, as an instruction: "Add -y to apt-get install". */
  title: string;
  /**
   * What to check before using it. Fixes without one do not change what the file does, or only do what
   * the author clearly meant, and are on from the start. The others wait for the visitor to tick them.
   */
  check?: string;
  /** Checker finding ids this fix removes. */
  targets: string[];
  /** Findings that can appear once this one is gone, because the checker can now see them. */
  reveals?: string[];
  /** Returns the edited text, or the same text when there is nothing it can change safely. */
  apply: (text: string) => string;
  /** A command to run next to the change, worked out from the original text. */
  command?: (text: string) => string | undefined;
}

export interface FixOption {
  id: string;
  title: string;
  check?: string;
  command?: string;
  /** Findings it removes. */
  count: number;
}

/** The ids of a checker's findings for a text, one entry per finding; null when the text cannot be read. */
export type FindingIds = (text: string) => string[] | null;

/** Longer files are checked but not corrected, so typing in the box stays quick. */
export const MAX_FIX_LENGTH = 60_000;

const tally = (ids: string[]) => {
  const counts = new Map<string, number>();
  for (const id of ids) counts.set(id, (counts.get(id) ?? 0) + 1);
  return counts;
};

/** Runs one fix and returns its output with the number of findings removed, or null if it is no improvement. */
function attempt(text: string, fix: Fix, findingIds: FindingIds): { text: string; count: number } | null {
  const before = findingIds(text);
  if (!before || !before.some((id) => fix.targets.includes(id))) return null;
  const out = fix.apply(text);
  if (out === text) return null;
  const after = findingIds(out);
  if (!after) return null;
  const was = tally(before);
  const is = tally(after);
  const allowed = new Set([...fix.targets, ...(fix.reveals ?? [])]);
  for (const [id, n] of is) if (n > (was.get(id) ?? 0) && !allowed.has(id)) return null;
  const count = fix.targets.reduce((sum, id) => sum + (was.get(id) ?? 0) - (is.get(id) ?? 0), 0);
  return count > 0 ? { text: out, count } : null;
}

/** The fixes this text can take, in the order they are applied. */
export function planFixes(text: string, fixes: Fix[], findingIds: FindingIds): FixOption[] {
  if (text.length > MAX_FIX_LENGTH) return [];
  const options: FixOption[] = [];
  let current = text;
  for (const fix of fixes) {
    const result = attempt(current, fix, findingIds);
    if (!result) continue;
    options.push({ id: fix.id, title: fix.title, check: fix.check, command: fix.command?.(current), count: result.count });
    current = result.text;
  }
  return options;
}

/** Applies the chosen fixes. A fix that would not help, or would add a new problem, is skipped. */
export function applyFixes(text: string, fixes: Fix[], findingIds: FindingIds, chosen: ReadonlySet<string>): string {
  if (text.length > MAX_FIX_LENGTH) return text;
  return fixes.reduce((current, fix) => (chosen.has(fix.id) ? (attempt(current, fix, findingIds)?.text ?? current) : current), text);
}

/* ------------------------------------------------------------------ */
/* Showing the change                                                  */
/* ------------------------------------------------------------------ */

export interface DiffLine {
  kind: "same" | "add" | "remove";
  text: string;
}

/** Line-by-line difference: the longest common subsequence between the parts that are not the same. */
export function diffLines(before: string, after: string): DiffLine[] {
  const a = before.split("\n");
  const b = after.split("\n");
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA--;
    endB--;
  }
  const n = endA - start;
  const m = endB - start;
  const same = (text: string): DiffLine => ({ kind: "same", text });
  const out: DiffLine[] = a.slice(0, start).map(same);

  if (n * m > 4_000_000) {
    out.push(...a.slice(start, endA).map((text): DiffLine => ({ kind: "remove", text })));
    out.push(...b.slice(start, endB).map((text): DiffLine => ({ kind: "add", text })));
  } else {
    // common[i][j]: longest common run of lines from a[start + i] and b[start + j] to the end
    const width = m + 1;
    const common = new Uint16Array((n + 1) * width);
    for (let i = n - 1; i >= 0; i--)
      for (let j = m - 1; j >= 0; j--)
        common[i * width + j] =
          a[start + i] === b[start + j]
            ? common[(i + 1) * width + j + 1] + 1
            : Math.max(common[(i + 1) * width + j], common[i * width + j + 1]);
    let i = 0;
    let j = 0;
    while (i < n || j < m) {
      if (i < n && j < m && a[start + i] === b[start + j]) {
        out.push(same(a[start + i]));
        i++;
        j++;
      } else if (i < n && (j === m || common[(i + 1) * width + j] >= common[i * width + j + 1])) {
        out.push({ kind: "remove", text: a[start + i] });
        i++;
      } else {
        out.push({ kind: "add", text: b[start + j] });
        j++;
      }
    }
  }
  out.push(...a.slice(endA).map(same));
  return out;
}

/** The changed lines with a few unchanged ones around them; `null` marks where lines were left out. */
export function changedParts(diff: DiffLine[], context = 2): (DiffLine | null)[] {
  const keep = new Set<number>();
  diff.forEach((line, i) => {
    if (line.kind === "same") return;
    for (let k = Math.max(0, i - context); k <= Math.min(diff.length - 1, i + context); k++) keep.add(k);
  });
  const out: (DiffLine | null)[] = [];
  let last = -1;
  for (const i of [...keep].sort((x, y) => x - y)) {
    if (i > last + 1) out.push(null);
    out.push(diff[i]);
    last = i;
  }
  if (keep.size > 0 && last < diff.length - 1) out.push(null);
  return out;
}

/* ------------------------------------------------------------------ */
/* Line edits shared by the fixers                                     */
/* ------------------------------------------------------------------ */

/** Replaces lines [at, at + remove) with `insert`. `at` counts from 0. */
export interface LineEdit {
  at: number;
  remove?: number;
  insert: string[];
}

/** Applies edits that were all worked out on the same lines, last one first so the positions stay right. */
export function editLines(lines: string[], edits: LineEdit[]): string[] {
  const out = [...lines];
  const ordered = edits.map((edit, order) => ({ edit, order })).sort((x, y) => y.edit.at - x.edit.at || y.order - x.order);
  for (const { edit } of ordered) out.splice(edit.at, edit.remove ?? 0, ...edit.insert);
  return out;
}

/** Splits text into lines and puts it back with the line endings it came with. */
export function withLines(text: string, change: (lines: string[]) => string[] | null): string {
  const crlf = text.includes("\r\n");
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  const out = change(lines);
  if (!out) return text;
  const joined = out.join("\n");
  return crlf ? joined.replace(/\n/g, "\r\n") : joined;
}
