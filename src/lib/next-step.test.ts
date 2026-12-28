import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import sitemap from "@/app/sitemap";
import { bestTool, nextStepFor } from "./next-step";
import { getPost, posts } from "./posts";
import { toolsForPost } from "./tools";

/** Every page of the site, as the sitemap lists them. */
const pages = new Set(sitemap().map((entry) => new URL(entry.url).pathname));
const exists = (href: string) => pages.has(href);

/** The site's own pages linked from the text of an article, without the article itself. */
function linksInText(slug: string): string[] {
  const source = readFileSync(path.join(process.cwd(), "src/content/posts", `${slug}.tsx`), "utf8");
  const body = source.slice(source.indexOf("export default function"));
  const links = [...body.matchAll(/href="(\/[^"#?]*)/g)].map((match) => match[1]);
  return [...new Set(links)].filter((href) => href !== `/blog/${slug}`);
}

describe("next step at the top of an article", () => {
  it("leads every article to an existing page that is not the article itself", () => {
    for (const post of posts) {
      const step = nextStepFor(post);
      expect(step, post.slug).toBeDefined();
      expect(exists(step!.href), `${post.slug} → ${step!.href}`).toBe(true);
      expect(step!.href, post.slug).not.toBe(`/blog/${post.slug}`);
    }
  });
});

describe("tools chosen by hand", () => {
  it("names a published article and a tool that already lists it as a guide", () => {
    for (const [slug, tool] of Object.entries(bestTool)) {
      expect(getPost(slug), slug).toBeDefined();
      expect(toolsForPost(slug, 99).map((match) => match.slug), slug).toContain(tool);
      expect(nextStepFor(getPost(slug)!)?.href).toBe(`/tools/${tool}`);
    }
  });
});

describe("links inside the text", () => {
  it("offers at least two other pages of this site in every article, and each one exists", () => {
    for (const post of posts) {
      const links = linksInText(post.slug);
      expect(links.length, `${post.slug} links to ${links.join(", ")}`).toBeGreaterThanOrEqual(2);
      for (const href of links) expect(exists(href), `${post.slug} → ${href}`).toBe(true);
    }
  });
});
