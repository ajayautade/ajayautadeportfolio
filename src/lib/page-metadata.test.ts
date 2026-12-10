import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// Pages that declare `const title = "…"` and `const description = "…"` for their metadata. The root layout adds
// " — Ajay Autade" (14 characters) to the title, and search results cut titles at about 60 characters and
// descriptions at about 160.
const SUFFIX = " — Ajay Autade".length;

function pageFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return pageFiles(path);
    return name === "page.tsx" ? [path] : [];
  });
}

const pages = pageFiles(join(process.cwd(), "src/app"))
  .map((file) => {
    const src = readFileSync(file, "utf8");
    const title = src.match(/^const title = "((?:[^"\\]|\\.)*)";$/m)?.[1];
    const description = src.match(/^const description =\s*"((?:[^"\\]|\\.)*)";$/m)?.[1];
    return { file: file.slice(process.cwd().length + 1), title, description };
  })
  .filter((p) => p.title !== undefined || p.description !== undefined);

describe("page titles and descriptions", () => {
  it("finds the pages to check", () => {
    expect(pages.length).toBeGreaterThan(15);
  });

  it("keeps titles within 60 characters including the site name", () => {
    for (const p of pages)
      if (p.title !== undefined)
        expect(p.title.length + SUFFIX, `${p.file}: "${p.title}"`).toBeLessThanOrEqual(60);
  });

  it("keeps descriptions within 160 characters", () => {
    for (const p of pages)
      if (p.description !== undefined) expect(p.description.length, p.file).toBeLessThanOrEqual(160);
  });
});
