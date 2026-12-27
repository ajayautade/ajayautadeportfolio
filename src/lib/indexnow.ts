import type { MetadataRoute } from "next";
import { site } from "./site";

/**
 * IndexNow tells Bing, Yandex, Seznam and Naver which pages changed, so they come back within hours.
 * Google does not take part; it reads the sitemap. The key is public by design: the engines check it by
 * fetching /<key>.txt from the site. scripts/indexnow.mjs is the same thing by hand.
 */
export const INDEXNOW_KEY = "6712a484607aca7b672304a60578a4cc";
export const INDEXNOW_ENDPOINT = "https://api.indexnow.org/indexnow";

/** The pages whose <lastmod> is on or after a day (ISO date). */
export const changedSince = (entries: MetadataRoute.Sitemap, since: string): string[] =>
  entries.filter((entry) => typeof entry.lastModified === "string" && entry.lastModified.slice(0, 10) >= since).map((entry) => entry.url);

export const indexNowBody = (urls: string[]) => ({
  host: new URL(site.url).host,
  key: INDEXNOW_KEY,
  keyLocation: `${site.url}/${INDEXNOW_KEY}.txt`,
  urlList: urls,
});

/** Two days back: a page dated yesterday can go live after today's run. */
export const sinceDay = (now: Date) => new Date(now.getTime() - 2 * 86_400_000).toISOString().slice(0, 10);
