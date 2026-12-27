import { unstable_cache } from "next/cache";
import sitemap from "@/app/sitemap";
import { changedSince, INDEXNOW_ENDPOINT, indexNowBody, sinceDay } from "@/lib/indexnow";

/*
 * Called once a day by Vercel (see "crons" in vercel.json), so new and changed pages are announced without
 * GitHub Actions. Anyone can open this address, so the work is cached per day: however often it is called,
 * the search engines hear from it once, and only ever about this site's own pages.
 */
export const dynamic = "force-dynamic";

const announce = unstable_cache(
  // The day is part of the cache key.
  async (day: string) => {
    const urls = changedSince(sitemap(), sinceDay(new Date(`${day}T00:00:00Z`)));
    if (urls.length === 0) return { day, sent: 0 };
    const res = await fetch(INDEXNOW_ENDPOINT, {
      method: "POST",
      headers: { "Content-Type": "application/json; charset=utf-8" },
      body: JSON.stringify(indexNowBody(urls)),
      cache: "no-store",
    });
    // 200 is accepted; 202 is accepted while the key is being checked. An error is not cached, so the next call tries again.
    if (res.status !== 200 && res.status !== 202) throw new Error(`IndexNow answered ${res.status}`);
    return { day, sent: urls.length };
  },
  ["indexnow"],
  { revalidate: 86_400 },
);

export async function GET() {
  const headers = { "Cache-Control": "no-store", "X-Robots-Tag": "noindex" };
  // Previews and local builds must not announce anything.
  if (process.env.VERCEL_ENV !== "production") return Response.json({ sent: 0, reason: "not production" }, { headers });
  try {
    return Response.json(await announce(new Date().toISOString().slice(0, 10)), { headers });
  } catch (error) {
    console.error(error);
    return Response.json({ sent: 0, reason: "IndexNow did not accept the list" }, { status: 502, headers });
  }
}
