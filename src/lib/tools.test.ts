import { describe, expect, it } from "vitest";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { getPost } from "./posts";
import { searchPosts } from "./post-search";
import { getTool, toolCategories, toolGuides, toolNextSteps, tools, toolsByCategory, toolSearchDocs } from "./tools";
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

describe("tool next steps", () => {
  it("gives every tool at least one next step", () => {
    for (const tool of tools) expect(toolNextSteps[tool.slug]?.length, tool.slug).toBeGreaterThan(0);
  });

  it("only links to other tools that exist, each once", () => {
    for (const [slug, steps] of Object.entries(toolNextSteps)) {
      expect(getTool(slug), slug).toBeDefined();
      const targets = steps.map((s) => s.slug);
      expect(new Set(targets).size, slug).toBe(targets.length);
      for (const target of targets) {
        expect(getTool(target), `${slug} → ${target}`).toBeDefined();
        expect(target, slug).not.toBe(slug);
      }
    }
  });
});

describe("tool guides", () => {
  it("gives every tool at least one guide, each a published article listed once", () => {
    for (const tool of tools) expect(toolGuides[tool.slug]?.length, tool.slug).toBeGreaterThan(0);
    for (const [slug, guides] of Object.entries(toolGuides)) {
      expect(getTool(slug), slug).toBeDefined();
      expect(new Set(guides).size, slug).toBe(guides.length);
      for (const guide of guides) expect(getPost(guide), `${slug} → ${guide}`).toBeDefined();
    }
  });
});

describe("tool search", () => {
  const find = (query: string) => searchPosts(toolSearchDocs(), query);

  it("shows everything without a query, and nothing for a miss", () => {
    expect(find("  ")).toBeNull();
    expect(find("zzzz")).toEqual([]);
  });

  it("finds tools by name, topic and summary words", () => {
    expect(find("cron")?.[0]).toBe("cron-expression-explainer");
    expect(find("subnet")?.[0]).toBe("cidr-subnet-calculator");
    expect(find("helm")?.[0]).toBe("kubernetes-yaml-to-helm-chart");
    expect(find("eks cost")).toContain("aws-cost-estimator");
  });
});
