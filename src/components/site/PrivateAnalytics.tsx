"use client";

import { Analytics, type BeforeSendEvent } from "@vercel/analytics/react";

/**
 * Vercel Analytics with query strings removed from every recorded URL. Links such as
 * /contact?summary=… carry text people typed into a tool or the estimate form, and the
 * page path is all analytics needs. (Umami gets the same treatment with data-exclude-search.)
 */
function withoutQuery(event: BeforeSendEvent): BeforeSendEvent {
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
  return <Analytics beforeSend={withoutQuery} />;
}
