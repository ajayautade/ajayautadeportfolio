import type { MetadataRoute } from "next";
import { absoluteUrl } from "@/lib/site";
import { projects } from "@/lib/projects";
import { isIndexableTag, lastModified, posts, tags } from "@/lib/posts";
import { services } from "@/lib/services";
import { hirePath, hireRoles } from "@/lib/hire";
import { toolPath, tools } from "@/lib/tools";
import { SHEET_PATH } from "@/lib/cidr-sheet";
import { topics } from "@/lib/topics";
import { targetPath, UPTIME_TARGETS } from "@/lib/uptime-targets";

/*
 * The day each page last changed in a way a reader would notice. Search engines stop trusting <lastmod> when
 * every page claims the same recent day, so change a date only together with its page.
 */
const PAGES: Record<string, string> = {
  "/": "2026-12-27",
  "/hire": "2026-12-27",
  "/services": "2026-12-26",
  "/pricing": "2026-12-24",
  "/projects": "2026-12-23",
  "/about": "2026-12-23",
  "/contact": "2026-12-27",
  "/certifications": "2026-12-10",
  "/deep-dives": "2026-12-23",
  "/sample-deliverables": "2026-12-10",
  "/estimate": "2026-12-10",
  "/privacy": "2026-12-27",
  "/terms": "2026-12-10",
  "/refund-policy": "2026-12-08",
  "/shipping-policy": "2026-11-17",
};
/** Pages made from data files, one date for each kind. */
const HIRE_PAGES = "2026-12-27";
const SERVICE_PAGES = "2026-12-26";
const PROJECT_PAGES = "2026-12-08";
const CHEAT_SHEET = "2026-12-22";
const UPTIME_PAGES = "2026-12-10";
/** When the introductions in src/lib/topics.ts last changed. */
const TOPIC_PAGES = "2026-12-27";

const latest = (...dates: string[]) => dates.sort().at(-1)!;

/** The lists change whenever something in them does. */
const BLOG_UPDATED = latest(...posts.map(lastModified));
const TOOLS_UPDATED = latest(...tools.map((tool) => tool.updated));

/*
 * Every indexable page, and only those. Left out on purpose:
 * - tag pages with one or two articles: noindex (see isIndexableTag)
 * - /feed.xml, share images and other non-HTML routes
 * Hire pages, services, projects, posts, tags and tools come from their data files, so new ones are added here automatically.
 */

export default function sitemap(): MetadataRoute.Sitemap {
  return [
    ...Object.entries(PAGES).map(([path, lastModified]) => ({ url: absoluteUrl(path), lastModified })),
    { url: absoluteUrl("/tools"), lastModified: TOOLS_UPDATED },
    { url: absoluteUrl("/blog"), lastModified: BLOG_UPDATED },
    ...tools.map((tool) => ({
      url: absoluteUrl(toolPath(tool.slug)),
      lastModified: tool.updated,
    })),
    { url: absoluteUrl(SHEET_PATH), lastModified: CHEAT_SHEET },
    // One page per common uptime target under the error budget calculator.
    ...UPTIME_TARGETS.map((value) => ({
      url: absoluteUrl(targetPath(value)),
      lastModified: UPTIME_PAGES,
    })),
    ...hireRoles.map((role) => ({
      url: absoluteUrl(hirePath(role.id)),
      lastModified: HIRE_PAGES,
    })),
    ...services.map((service) => ({
      url: absoluteUrl(`/services/${service.id}`),
      lastModified: SERVICE_PAGES,
    })),
    ...projects.map((project) => ({
      url: absoluteUrl(`/projects/${project.slug}`),
      lastModified: PROJECT_PAGES,
    })),
    ...posts.map((post) => ({
      url: absoluteUrl(`/blog/${post.slug}`),
      lastModified: lastModified(post),
    })),
    // Tag pages with one or two articles are noindex, so they stay out of the sitemap too.
    ...tags.filter(isIndexableTag).map((tag) => ({
      url: absoluteUrl(`/blog/tag/${tag.slug}`),
      lastModified: latest(...tag.posts.map(lastModified), ...(topics[tag.slug] ? [TOPIC_PAGES] : [])),
    })),
  ];
}
