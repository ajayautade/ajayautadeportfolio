import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { blogDiagrams } from "@/content/blogDiagrams";
import { postBodies } from "@/content/posts";
import { adjacentPosts, getPost, isIndexableTag, lastModified, posts, relatedPosts, tagSlug, tags, getTag } from "./posts";
import { services } from "./services";
import { projects } from "./projects";

const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** A real calendar date in yyyy-mm-dd form (rejects 2026-02-30). */
const isIsoDate = (s: string) => ISO_DATE_RE.test(s) && new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10) === s;
const words = (s: string) => s.trim().split(/\s+/).filter(Boolean).length;
const dupes = (list: string[]) => list.filter((x, i) => list.indexOf(x) !== i);

describe("posts: metadata", () => {
  it("has at least one post", () => {
    expect(posts.length).toBeGreaterThan(0);
  });

  it("provides a distinct cover for each article", () => {
    const covers = posts.map(({ slug }) =>
      readFileSync(path.join(process.cwd(), "public", "blog", `${slug}.svg`), "utf8")
    );
    expect(new Set(covers).size).toBe(posts.length);
  });

  it("has unique, URL-safe slugs", () => {
    const slugs = posts.map((p) => p.slug);
    expect(dupes(slugs)).toEqual([]);
    for (const slug of slugs) expect(slug, slug).toMatch(SLUG_RE);
  });

  it("fills in the required text fields", () => {
    for (const p of posts) {
      expect(p.title.trim(), p.slug).not.toBe("");
      expect(p.description.trim(), p.slug).not.toBe("");
      expect(p.cta.trim(), p.slug).not.toBe("");
      expect(p.tags.length, p.slug).toBeGreaterThan(0);
      expect(Number.isInteger(p.readingMinutes) && p.readingMinutes > 0, p.slug).toBe(true);
    }
  });

  it("leads every post to a service that exists", () => {
    const ids = new Set(services.map((s) => s.id));
    for (const p of posts) expect(ids.has(p.service), `${p.slug} → ${p.service}`).toBe(true);
  });

  it("links a post's project only when that project exists", () => {
    const slugs = new Set(projects.map((p) => p.slug));
    for (const p of posts) if (p.project !== undefined) expect(slugs.has(p.project), `${p.slug} → ${p.project}`).toBe(true);
  });

  it("uses valid ISO dates, with updated on or after date", () => {
    for (const p of posts) {
      expect(isIsoDate(p.date), `${p.slug} date ${p.date}`).toBe(true);
      if (p.updated !== undefined) {
        expect(isIsoDate(p.updated), `${p.slug} updated ${p.updated}`).toBe(true);
        expect(p.updated >= p.date, `${p.slug}: updated ${p.updated} < date ${p.date}`).toBe(true);
      }
    }
  });

  it("keeps summaries short (2–3 sentences, at most about 70 words)", () => {
    for (const p of posts) {
      if (p.summary === undefined) continue;
      expect(p.summary.trim(), p.slug).not.toBe("");
      expect(words(p.summary), `${p.slug} summary is ${words(p.summary)} words`).toBeLessThanOrEqual(70);
    }
  });

  it("keeps search titles and descriptions short enough not to be cut off in results", () => {
    for (const p of posts) {
      const searchTitle = p.seoTitle ?? p.title;
      expect(searchTitle.length, `${p.slug} search title is ${searchTitle.length} characters`).toBeLessThanOrEqual(60);
      expect(p.description.length, `${p.slug} description is ${p.description.length} characters`).toBeLessThanOrEqual(160);
    }
  });

  it("never dates a post in the future", () => {
    const today = new Date().toISOString().slice(0, 10);
    for (const p of posts) expect(p.date <= today, `${p.slug} is dated ${p.date}`).toBe(true);
  });

  it("is sorted newest first", () => {
    for (let i = 1; i < posts.length; i++) expect(posts[i - 1].date >= posts[i].date).toBe(true);
  });
});

describe("posts: bodies", () => {
  it("has a body for every post and no body without a post", () => {
    const slugs = posts.map((p) => p.slug).sort();
    expect(Object.keys(postBodies).sort()).toEqual(slugs);
  });

  it("exports a component and unique heading ids for each body", () => {
    for (const [slug, { Body, headings }] of Object.entries(postBodies)) {
      expect(typeof Body, slug).toBe("function");
      const hIds = headings.map((h) => h.id);
      expect(dupes(hIds), slug).toEqual([]);
      for (const id of hIds) expect(id, `${slug}#${id}`).toMatch(SLUG_RE);
    }
  });
});

describe("tags", () => {
  it("turns tag names into URL slugs", () => {
    expect(tagSlug("CI/CD")).toBe("ci-cd");
    expect(tagSlug("AWS S3")).toBe("aws-s3");
    expect(tagSlug("  Docker & Kubernetes!  ")).toBe("docker-kubernetes");
    expect(tagSlug("GitHub Actions")).toBe("github-actions");
  });

  it("gives every tag in use a unique, non-empty slug", () => {
    const slugs = tags.map((t) => t.slug);
    expect(dupes(slugs)).toEqual([]);
    for (const t of tags) expect(t.slug, t.name).toMatch(SLUG_RE);
  });

  it("lists each tag once with the posts that use it, most used first", () => {
    const names = new Set(posts.flatMap((p) => p.tags));
    expect(tags.map((t) => t.name).sort()).toEqual([...names].sort());
    for (const t of tags) {
      expect(t.posts.length).toBe(posts.filter((p) => p.tags.includes(t.name)).length);
      expect(getTag(t.slug)).toBe(t);
      expect(isIndexableTag(t)).toBe(t.posts.length >= 2);
    }
    for (let i = 1; i < tags.length; i++) expect(tags[i - 1].posts.length).toBeGreaterThanOrEqual(tags[i].posts.length);
  });
});

describe("helpers", () => {
  it("looks posts up by slug", () => {
    expect(getPost(posts[0].slug)).toBe(posts[0]);
    expect(getPost("no-such-post")).toBeUndefined();
  });

  it("uses updated as the last-modified date when set", () => {
    expect(lastModified({ ...posts[0], date: "2025-01-01", updated: "2025-03-01" })).toBe("2025-03-01");
    expect(lastModified({ ...posts[0], date: "2025-01-01", updated: undefined })).toBe("2025-01-01");
  });

  it("suggests up to three other posts, never the post itself or a repeat", () => {
    for (const p of posts) {
      const related = relatedPosts(p);
      expect(related.length).toBe(Math.min(3, posts.length - 1));
      expect(related.map((r) => r.slug)).not.toContain(p.slug);
      expect(dupes(related.map((r) => r.slug))).toEqual([]);
    }
    expect(relatedPosts(posts[0], 1)).toHaveLength(Math.min(1, posts.length - 1));
  });

  it("ranks a post sharing the project and service above unrelated ones", () => {
    const withProject = posts.find((p) => p.project && posts.some((o) => o !== p && o.project === p.project));
    if (!withProject) return; // nothing to compare in the current content
    const first = relatedPosts(withProject, 1)[0];
    const score = (o: typeof first) =>
      (o.project === withProject.project ? 3 : 0) + (o.service === withProject.service ? 2 : 0) + o.tags.filter((t) => withProject.tags.includes(t)).length;
    const best = Math.max(...posts.filter((o) => o !== withProject).map(score));
    expect(score(first)).toBe(best);
  });
});

describe("adjacentPosts", () => {
  it("links each article to its neighbours by date, with none past either end", () => {
    expect(adjacentPosts(posts[0]).newer).toBeUndefined();
    expect(adjacentPosts(posts[posts.length - 1]).older).toBeUndefined();
    for (let i = 1; i < posts.length; i++) {
      expect(adjacentPosts(posts[i]).newer).toBe(posts[i - 1]);
      expect(adjacentPosts(posts[i - 1]).older).toBe(posts[i]);
    }
  });

  it("returns nothing for an article that is not published", () => {
    expect(adjacentPosts({ ...posts[0], slug: "no-such-post" })).toEqual({});
  });
});

describe("post FAQs", () => {
  const withFaqs = posts.filter((post) => post.faqs?.length);

  it("asks each question once, with a real answer", () => {
    for (const post of withFaqs) {
      const questions = post.faqs!.map((faq) => faq.q);
      expect(new Set(questions).size, post.slug).toBe(questions.length);
      for (const faq of post.faqs!) {
        expect(faq.q.endsWith("?"), faq.q).toBe(true);
        expect(words(faq.a), faq.q).toBeGreaterThanOrEqual(15);
      }
    }
  });

  it("only uses figures that appear in the article itself", () => {
    for (const post of withFaqs) {
      const source = readFileSync(path.join(__dirname, "../content/posts", `${post.slug}.tsx`), "utf8");
      const body = source.slice(source.indexOf("export default function"));
      for (const faq of post.faqs!) {
        for (const figure of faq.a.match(/\$[\d,]+(?:\.\d+)?|\d+(?:\.\d+)?%/g) ?? []) {
          expect(body, `${post.slug}: ${figure} in "${faq.q}"`).toContain(figure);
        }
      }
    }
  });
});

describe("interactive article diagrams", () => {
  it("covers the published posts and links each node to a real section", () => {
    expect(Object.keys(blogDiagrams).sort()).toEqual(posts.map(p => p.slug).sort());
    for (const [slug, diagram] of Object.entries(blogDiagrams)) {
      const ids = postBodies[slug].headings.map(h => h.id);
      expect(new Set(diagram.nodes.map(([, id]) => id)).size, slug).toBe(3);
      for (const [label, id, text] of diagram.nodes) {
        expect(ids, slug).toContain(id);
        expect(label.trim() && text.trim(), slug).toBeTruthy();
      }
    }
  });
});
