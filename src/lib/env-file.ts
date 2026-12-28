/** Reads .env files. */

export interface EnvLine {
  key: string;
  value: string;
}

/**
 * Reads KEY=value lines: comments, `export`, and values in single or double quotes, which may run
 * over several lines. Quotes are removed, as Docker Compose does. kubectl --from-env-file keeps them.
 */
export function parseEnv(input: string): { pairs: EnvLine[]; problems: string[]; unquoted: string[] } {
  const lines = input.replace(/^\ufeff/, "").replace(/\r\n?/g, "\n").split("\n");
  const pairs: EnvLine[] = [];
  const problems: string[] = [];
  const unquoted: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const start = i + 1;
    const line = lines[i].trimStart();
    if (line.trim() === "" || line.startsWith("#")) continue;
    const m = line.match(/^(?:export\s+)?([^\s=]+)\s*=(.*)$/);
    if (!m) {
      problems.push(`Line ${start} has no = sign and was left out.`);
      continue;
    }
    const key = m[1];
    let value = m[2].trim();
    const quote = value[0];
    if (quote === '"' || quote === "'") {
      const closed = (s: string) => {
        for (let j = 1; j < s.length; j++) {
          if (s[j] === "\\" && quote === '"') j++;
          else if (s[j] === quote) return j;
        }
        return -1;
      };
      let whole = m[2].trimStart();
      let end = closed(whole);
      let j = i;
      while (end < 0 && j + 1 < lines.length) {
        whole += `\n${lines[++j]}`;
        end = closed(whole);
      }
      if (end < 0) {
        problems.push(`Line ${start}: the quote around ${key} is never closed, so it was read as it stands.`);
      } else {
        i = j;
        const tail = whole.slice(end + 1).trim();
        if (tail !== "" && !tail.startsWith("#")) problems.push(`Line ${j + 1}: the text after the closing quote of ${key} was left out.`);
        value = whole.slice(1, end);
        if (quote === '"') value = value.replace(/\\([nrt"\\$])/g, (_, c: string) => ({ n: "\n", r: "\r", t: "\t" })[c] ?? c);
        unquoted.push(key);
      }
    } else {
      const comment = value.search(/\s#/);
      if (comment >= 0) {
        value = value.slice(0, comment).trimEnd();
        problems.push(`Line ${start}: the text after # was read as a comment. Put the value of ${key} in quotes if the # belongs to it.`);
      }
    }
    const existing = pairs.find((p) => p.key === key);
    if (existing) {
      problems.push(`${key} appears twice. The last value is used.`);
      existing.value = value;
    } else pairs.push({ key, value });
  }
  return { pairs, problems, unquoted };
}
