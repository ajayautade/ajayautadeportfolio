"use client";

import { useEffect, useLayoutEffect, useRef } from "react";
import { usePathname } from "next/navigation";

/**
 * Starts every newly opened page at the top.
 *
 * Next.js only scrolls on navigation when the new page's top edge is off screen, and since 16.5
 * it measures that from the page's first box without skipping fixed elements. Every page here
 * starts with the fixed SiteHeader, which is always on screen, so Next.js decided no scroll was
 * needed and a link clicked in the footer opened the next page at the footer.
 *
 * Back and forward are left to the browser, which restores the earlier position, and links to
 * a #section are left alone so they still land on that section.
 */
export default function ScrollToTop() {
  const pathname = usePathname();
  const previous = useRef(pathname);
  const fromHistory = useRef(false);

  useEffect(() => {
    const onPopState = () => {
      fromHistory.current = true;
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, []);

  useLayoutEffect(() => {
    if (pathname === previous.current) return;
    previous.current = pathname;
    if (fromHistory.current) {
      fromHistory.current = false;
      return;
    }
    if (window.location.hash) return;
    window.scrollTo({ top: 0, left: 0, behavior: "instant" });
  }, [pathname]);

  return null;
}
