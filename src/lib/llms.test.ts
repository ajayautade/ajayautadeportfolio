import { describe, expect, it } from "vitest";
import { buildLlmsFullTxt, buildLlmsTxt } from "./llms";
import { services } from "./services";
import { posts } from "./posts";
import { projects } from "./projects";
import { tools, toolPath } from "./tools";
import { priceItems, priceLabel, supportPlan, supportPriceLabel } from "./pricing";

const ORIGIN = "https://ajayautade.com";
const LINK_RE = /^- \[([^\]]+)\]\(([^)\s]+)\)(?:: (.+))?$/;

const index = buildLlmsTxt();
const full = buildLlmsFullTxt();
const indexLines = index.split("\n");

/** Link lines in llms.txt whose URL starts with ORIGIN + prefix and has one more path segment. */
const linksUnder = (prefix: string) =>
  indexLines.filter((l) => {
    const url = l.match(LINK_RE)?.[2];
    return url !== undefined && new RegExp(`^${ORIGIN}${prefix}[^/]+$`).test(url);
  });

const hasLinkTo = (path: string) => indexLines.some((l) => l.match(LINK_RE)?.[2] === `${ORIGIN}${path}`);

describe("buildLlmsTxt", () => {
  it("starts with exactly one H1, then a blockquote summary", () => {
    expect(indexLines[0]).toMatch(/^# \S/);
    expect(indexLines.filter((l) => /^# /.test(l))).toHaveLength(1);
    const firstContent = indexLines.slice(1).find((l) => l.trim() !== "");
    expect(firstContent).toMatch(/^> \S/);
  });

  it("has the expected sections", () => {
    const h2 = indexLines.filter((l) => l.startsWith("## "));
    expect(h2).toEqual(["## Hire", "## Services", "## Articles", "## Projects", "## Free tools", "## Contact", "## Optional"]);
  });

  it("has one link line for every service, post, project and tool", () => {
    expect(linksUnder("/services/")).toHaveLength(services.length);
    expect(linksUnder("/blog/")).toHaveLength(posts.length);
    expect(linksUnder("/projects/")).toHaveLength(projects.length);
    expect(linksUnder("/tools/")).toHaveLength(tools.length);
    for (const s of services) expect(hasLinkTo(`/services/${s.id}`), s.id).toBe(true);
    for (const p of posts) expect(hasLinkTo(`/blog/${p.slug}`), p.slug).toBe(true);
    for (const p of projects) expect(hasLinkTo(`/projects/${p.slug}`), p.slug).toBe(true);
    for (const t of tools) expect(hasLinkTo(toolPath(t.slug)), t.slug).toBe(true);
  });

  it("uses the item's own title and a note for each content link", () => {
    for (const s of services) expect(indexLines.find((l) => l.includes(`](${ORIGIN}/services/${s.id})`))).toMatch(new RegExp(`^- \\[${escapeRe(s.title)}\\]\\(.+\\): \\S`));
    for (const p of posts) expect(indexLines.find((l) => l.includes(`](${ORIGIN}/blog/${p.slug})`))).toContain(`: ${p.summary ?? p.description}`);
  });

  it("links pricing, contact and the full text file", () => {
    for (const path of ["/pricing", "/contact", "/llms-full.txt", "/sample-deliverables", "/feed.xml", "/privacy", "/terms"]) {
      expect(hasLinkTo(path), path).toBe(true);
    }
  });

  it("uses absolute https://ajayautade.com URLs for every link", () => {
    const urls = indexLines.map((l) => l.match(LINK_RE)?.[2]).filter((u): u is string => u !== undefined);
    expect(urls.length).toBeGreaterThan(services.length + posts.length + projects.length + tools.length);
    for (const url of urls) {
      expect(url.startsWith(`${ORIGIN}/`), url).toBe(true);
      expect(() => new URL(url)).not.toThrow();
    }
    expect(index).not.toMatch(/\]\((?!https:\/\/ajayautade\.com\/)/);
  });

  it("has no broken markdown link lines", () => {
    for (const l of indexLines.filter((x) => x.startsWith("- ["))) expect(l, l).toMatch(LINK_RE);
  });

  it("has no undefined values or stringified objects", () => {
    for (const bad of ["undefined", "[object Object]", "NaN"]) expect(index).not.toContain(bad);
  });

  it("ends with a single newline", () => {
    expect(index.endsWith("\n")).toBe(true);
    expect(index.endsWith("\n\n")).toBe(false);
  });
});

describe("buildLlmsFullTxt", () => {
  const fullLines = full.split("\n");

  it("starts with the same H1 and blockquote as llms.txt", () => {
    expect(fullLines[0]).toBe(indexLines[0]);
    expect(fullLines.filter((l) => /^# /.test(l))).toHaveLength(1);
    expect(fullLines.find((l) => l.startsWith("> "))).toBe(indexLines.find((l) => l.startsWith("> ")));
  });

  it("includes every price item with its label and the support plan", () => {
    for (const item of priceItems) expect(fullLines, item.id).toContain(`- ${item.title}: ${priceLabel(item)}. ${item.covers}`);
    expect(fullLines).toContain(`- ${supportPlan.title}: ${supportPriceLabel()}. ${supportPlan.covers}`);
  });

  it("has a section for every service, post and project, and a line for every tool", () => {
    for (const s of services) {
      expect(fullLines, s.id).toContain(`### ${s.title}`);
      expect(full).toContain(`Source: ${ORIGIN}/services/${s.id}`);
    }
    for (const p of posts) {
      expect(fullLines, p.slug).toContain(`### ${p.title}`);
      expect(full).toContain(`Source: ${ORIGIN}/blog/${p.slug} · published ${p.date}`);
    }
    for (const p of projects) {
      expect(fullLines, p.slug).toContain(`### ${p.title}`);
      expect(full).toContain(`Case study: ${ORIGIN}/projects/${p.slug}`);
    }
    for (const t of tools) expect(full).toContain(`- ${t.title} (${ORIGIN}${toolPath(t.slug)}): ${t.summary}`);
  });

  it("uses absolute site URLs and has no undefined values or stringified objects", () => {
    for (const bad of ["undefined", "[object Object]", "NaN"]) expect(full).not.toContain(bad);
    for (const m of full.matchAll(/(?:Source|Case study): (https:\/\/ajayautade\.com\S*)/g)) expect(() => new URL(m[1])).not.toThrow();
    expect(full).not.toMatch(/(?:Source|Case study): \//);
  });
});

/** Escapes text for use inside a RegExp. */
function escapeRe(text: string) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
