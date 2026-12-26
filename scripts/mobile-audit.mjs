#!/usr/bin/env node
/**
 * Phone-layout check for every page in the sitemap, against a running production build.
 * Fails (exit 1) when, at 320, 375 or 414px wide, a page:
 *   - has an element sticking out past the screen edge (outside a sideways-scrolling panel),
 *   - has a .btn-* button or link shorter than 44px (the touch-target size),
 *   - has a text input under 16px, which makes iOS Safari zoom in on focus.
 *
 *   npm run build && npm start &          # or any running build
 *   npm run audit:mobile                  # BASE_URL defaults to http://localhost:3000
 *   BASE_URL=http://localhost:3456 npm run audit:mobile
 *
 * Uses the installed Google Chrome through playwright-core (no browser download).
 * Set CHROME_PATH to use a different Chrome or Chromium binary.
 */
import { chromium } from "playwright-core";

const BASE = (process.env.BASE_URL || "http://localhost:3000").replace(/\/$/, "");
const WIDTHS = [320, 375, 414];

async function main() {
  const sitemap = await fetch(`${BASE}/sitemap.xml`).then((res) => {
    if (!res.ok) throw new Error(`${BASE}/sitemap.xml returned ${res.status}. Is the site running?`);
    return res.text();
  });
  // The sitemap holds production URLs; test the same paths on BASE.
  const paths = [...new Set([...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map(([, loc]) => new URL(loc).pathname))];
  paths.push("/this-page-does-not-exist");

  const browser = await chromium.launch(
    process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: "chrome" },
  );
  const failures = [];

  // Each page is loaded once and then resized, which is three times as fast as loading it per width.
  // A few pages side by side, because most of the time is spent waiting for a page to settle.
  const queue = [...paths];
  const worker = async () => {
    const context = await browser.newContext({
      viewport: { width: WIDTHS[0], height: 760 },
      isMobile: true,
      hasTouch: true,
      deviceScaleFactor: 2,
    });
    const page = await context.newPage();
    for (let path = queue.shift(); path !== undefined; path = queue.shift()) {
      await page.goto(BASE + path, { waitUntil: "networkidle" });
      for (const width of WIDTHS) {
        await page.setViewportSize({ width, height: 760 });
        const problems = await page.evaluate((viewport) => {
          const visible = (el) => {
            const cs = getComputedStyle(el);
            const box = el.getBoundingClientRect();
            return cs.display !== "none" && cs.visibility !== "hidden" && box.width > 0 && box.height > 0;
          };
          // Inside a panel that scrolls sideways (code), or a visually hidden region (sr-only, a stacked
          // table's header row kept for screen readers): extending past the edge is fine there.
          const contained = (el) => {
            for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
              const cs = getComputedStyle(p);
              if (cs.overflowX === "auto" || cs.overflowX === "scroll") return true;
              if (cs.overflow === "hidden" && p.getBoundingClientRect().width <= 1) return true;
            }
            return false;
          };
          const name = (el) =>
            `${el.tagName.toLowerCase()}${el.id ? `#${el.id}` : ""} "${(el.textContent || "").trim().replace(/\s+/g, " ").slice(0, 40)}"`;

          const out = [];
          for (const el of document.querySelectorAll("body *")) {
            if (!visible(el) || getComputedStyle(el).position === "fixed") continue;
            const box = el.getBoundingClientRect();
            if ((box.right > viewport + 1 || box.left < -1) && !contained(el)) {
              out.push(`sticks out past the edge (${Math.round(box.left)}..${Math.round(box.right)}px): ${name(el)}`);
              break; // one per page is enough to point at the problem
            }
          }
          for (const el of document.querySelectorAll(".btn-primary, .btn-outline, .btn-ghost")) {
            if (visible(el) && el.getBoundingClientRect().height < 44) {
              out.push(`button under 44px tall (${Math.round(el.getBoundingClientRect().height)}px): ${name(el)}`);
            }
          }
          for (const el of document.querySelectorAll("input, textarea, select")) {
            if (!visible(el) || ["checkbox", "radio", "range", "hidden", "submit", "button"].includes(el.type)) continue;
            const size = parseFloat(getComputedStyle(el).fontSize);
            if (size < 16) out.push(`input text ${size}px, under 16px makes iOS zoom in: ${name(el)}`);
          }
          return out;
        }, width);
        problems.forEach((problem) => failures.push(`${width}px ${path}: ${problem}`));
      }
    }
    await context.close();
  };
  await Promise.all(Array.from({ length: 4 }, worker));
  await browser.close();

  console.log(`Checked ${paths.length} pages at ${WIDTHS.join(", ")}px.`);
  if (failures.length) {
    console.error(`\n${failures.length} problem${failures.length === 1 ? "" : "s"}:`);
    failures.forEach((failure) => console.error(`  ${failure}`));
    process.exit(1);
  }
  console.log("No layout problems found.");
}

main().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
