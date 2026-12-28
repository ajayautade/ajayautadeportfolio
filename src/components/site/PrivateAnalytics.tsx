"use client";

import { Analytics, type BeforeSendEvent } from "@vercel/analytics/react";
import { countsVisit } from "@/lib/analytics-choice";

/**
 * Vercel Analytics with query strings removed from every recorded URL. Links such as
 * /contact?summary=… carry text people typed into a tool or the estimate form, and the
 * page path is all analytics needs. (Umami gets the same treatment with data-exclude-search.)
 * Nothing is sent for browsers that opted out on the privacy page, or that a script is driving.
 */
export function beforeSend(event: BeforeSendEvent): BeforeSendEvent | null {
  if (!countsVisit()) return null;
  try {
    const url = new URL(event.url);
    url.search = "";
    url.hash = "";
    return { ...event, url: url.toString() };
  } catch {
    return event;
  }
}

export default function PrivateAnalytics() {
  return <Analytics beforeSend={beforeSend} />;
}
