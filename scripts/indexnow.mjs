#!/usr/bin/env node
/**
 * Tells Bing (and the other IndexNow engines: Yandex, Seznam, Naver) which pages changed,
 * so they are re-crawled within hours instead of weeks. ChatGPT search and Microsoft Copilot
 * draw heavily on Bing's index, so this is also how new articles reach AI answers sooner.
 * Google does not use IndexNow; it reads the sitemap from Search Console.
 *
 * Run it AFTER a deploy is live (the key file must be reachable on the site):
 *   npm run indexnow                      every URL in the live sitemap
 *   npm run indexnow -- --since 2026-11-01   only URLs whose <lastmod> is on or after that date
 *   npm run indexnow -- --dry-run         print what would be sent, send nothing
 *
 * The key is public by design: IndexNow checks ownership by fetching /<key>.txt from the site.
 * If you change it, rename public/<key>.txt to match.
 */
const SITE = "https://ajayautade.com";
const KEY = "6712a484607aca7b672304a60578a4cc";
const ENDPOINT = "https://api.indexnow.org/indexnow";

const args = process.argv.slice(2);
const dryRun = args.includes("--dry-run");
const sinceIndex = args.indexOf("--since");
const since = sinceIndex >= 0 ? args[sinceIndex + 1] : undefined;
if (since !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(since)) {
  console.error("--since needs a date as YYYY-MM-DD");
  process.exit(1);
}

async function main() {
  const keyFile = await fetch(`${SITE}/${KEY}.txt`);
  if (!keyFile.ok || (await keyFile.text()).trim() !== KEY) {
    const message = `${SITE}/${KEY}.txt is not live yet. Deploy first, then run this again.`;
    if (!dryRun) throw new Error(message);
    console.warn(`Warning: ${message}\n`);
  }

  const sitemap = await fetch(`${SITE}/sitemap.xml`).then((res) => {
    if (!res.ok) throw new Error(`Sitemap returned ${res.status}`);
    return res.text();
  });

  const entries = [...sitemap.matchAll(/<url>([\s\S]*?)<\/url>/g)].map(([, block]) => ({
    loc: block.match(/<loc>([^<]+)<\/loc>/)?.[1],
    lastmod: block.match(/<lastmod>([^<]+)<\/lastmod>/)?.[1],
  }));
  const urls = entries
    .filter((entry) => entry.loc && (!since || (entry.lastmod && entry.lastmod.slice(0, 10) >= since)))
    .map((entry) => entry.loc);

  if (urls.length === 0) {
    console.log("Nothing to submit.");
    return;
  }
  console.log(`${urls.length} URL${urls.length === 1 ? "" : "s"}${since ? ` changed since ${since}` : ""}:`);
  urls.forEach((url) => console.log(`  ${url}`));
  if (dryRun) {
    console.log("Dry run: nothing sent.");
    return;
  }

  const res = await fetch(ENDPOINT, {
    method: "POST",
    headers: { "Content-Type": "application/json; charset=utf-8" },
    body: JSON.stringify({ host: new URL(SITE).host, key: KEY, keyLocation: `${SITE}/${KEY}.txt`, urlList: urls }),
  });
  // 200 = accepted, 202 = accepted and the key is still being verified.
  if (res.status === 200 || res.status === 202) {
    console.log(`Submitted (HTTP ${res.status}).`);
  } else {
    throw new Error(`IndexNow returned HTTP ${res.status}: ${await res.text()}`);
  }
}

main().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
