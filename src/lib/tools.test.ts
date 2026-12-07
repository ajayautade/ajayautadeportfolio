import { describe, expect, it } from "vitest";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { getTool, toolCategories, tools, toolsByCategory } from "./tools";
import { services } from "./services";

describe("tools", () => {
  it("has unique slugs, each with its own page", () => {
    const slugs = tools.map((t) => t.slug);
    expect(new Set(slugs).size).toBe(slugs.length);
    for (const slug of slugs) expect(existsSync(join(process.cwd(), "src/app/tools", slug, "page.tsx")), slug).toBe(true);
  });

  it("puts every tool in exactly one known category, and lists each tool once when grouped", () => {
    const ids = new Set(toolCategories.map((c) => c.id));
    for (const t of tools) expect(ids.has(t.category), t.slug).toBe(true);
    const grouped = toolsByCategory().flatMap((g) => g.tools.map((t) => t.slug));
    expect(grouped.sort()).toEqual(tools.map((t) => t.slug).sort());
  });

  it("only links service pages to tools that exist", () => {
    for (const s of services) for (const slug of s.freeTools ?? []) expect(getTool(slug), `${s.id} → ${slug}`).toBeDefined();
  });
});
