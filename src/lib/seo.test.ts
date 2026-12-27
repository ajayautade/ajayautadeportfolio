import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import sitemap from "@/app/sitemap";
import { changedSince, INDEXNOW_KEY, indexNowBody, sinceDay } from "./indexnow";
import { getTag, isIndexableTag, posts } from "./posts";
import { getService } from "./services";
import { getTool, tools, toolsForPost } from "./tools";
import { topics } from "./topics";

describe("sitemap", () => {
  const entries = sitemap();

  it("lists each page once, with a real day that is not made up of the build date", () => {
    expect(new Set(entries.map((e) => e.url)).size).toBe(entries.length);
    for (const e of entries) expect(e.lastModified, e.url).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it("gives every tool its own date", () => {
    for (const tool of tools) expect(entries.find((e) => e.url.endsWith(`/tools/${tool.slug}`))?.lastModified, tool.slug).toBe(tool.updated);
  });

  it("points only at pages that exist", () => {
    for (const { url } of entries) {
      const path = new URL(url).pathname;
      if (path.split("/").length <= 2) expect(existsSync(`src/app${path === "/" ? "" : path}/page.tsx`), path).toBe(true);
    }
  });
});

describe("topic pages", () => {
  it("belong to an indexed tag and name real tools and services", () => {
    for (const [slug, topic] of Object.entries(topics)) {
      const tag = getTag(slug);
      expect(tag && isIndexableTag(tag), slug).toBe(true);
      expect(getService(topic.service), slug).toBeDefined();
      for (const tool of topic.tools) expect(getTool(tool), `${slug} → ${tool}`).toBeDefined();
    }
  });

  it("have a title and description that fit a search result, each used once", () => {
    const all = Object.values(topics);
    for (const topic of all) {
      expect(topic.title.length, topic.title).toBeLessThanOrEqual(60);
      expect(topic.description.length, topic.title).toBeGreaterThanOrEqual(70);
      expect(topic.description.length, topic.title).toBeLessThanOrEqual(160);
    }
    expect(new Set(all.map((t) => t.title)).size).toBe(all.length);
  });
});

describe("tools on articles", () => {
  it("shows at most two, the closest match first", () => {
    for (const post of posts) expect(toolsForPost(post.slug).length).toBeLessThanOrEqual(2);
    expect(toolsForPost("aws-accessdenied-not-authorized-to-perform")[0].slug).toBe("iam-policy-explainer");
    expect(toolsForPost("kubernetes-crashloopbackoff")[0].slug).toBe("kubernetes-pod-troubleshooter");
    expect(toolsForPost("no-such-post")).toEqual([]);
  });
});

describe("IndexNow", () => {
  it("uses the key file that is on the site, the same key as the script", () => {
    expect(readFileSync(`public/${INDEXNOW_KEY}.txt`, "utf8").trim()).toBe(INDEXNOW_KEY);
    expect(readFileSync("scripts/indexnow.mjs", "utf8")).toContain(INDEXNOW_KEY);
    expect(indexNowBody(["https://ajayautade.com/x"])).toEqual({ host: "ajayautade.com", key: INDEXNOW_KEY, keyLocation: `https://ajayautade.com/${INDEXNOW_KEY}.txt`, urlList: ["https://ajayautade.com/x"] });
  });

  it("sends only pages changed in the last two days", () => {
    const since = sinceDay(new Date("2027-01-03T03:30:00Z"));
    expect(since).toBe("2027-01-01");
    expect(changedSince([{ url: "a", lastModified: "2027-01-01" }, { url: "b", lastModified: "2026-12-31" }, { url: "c" }], since)).toEqual(["a"]);
  });

  it("is called by the daily cron at the route that exists", () => {
    const { crons } = JSON.parse(readFileSync("vercel.json", "utf8")) as { crons: { path: string }[] };
    for (const cron of crons) expect(existsSync(`src/app${cron.path}/route.ts`), cron.path).toBe(true);
  });
});
