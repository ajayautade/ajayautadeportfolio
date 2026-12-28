import { track } from "@vercel/analytics";
import { countsVisit } from "./analytics-choice";

declare global {
  interface Window {
    /** Present when Umami is switched on (site.umamiWebsiteId); see src/app/layout.tsx. */
    umami?: { track: (name: string, data?: Record<string, string | number | boolean>) => void };
  }
}

/**
 * Conversion events, sent to Vercel Analytics and, when it is switched on, to Umami.
 * (Vercel records custom events only on its paid plans; Umami's free plan records them.)
 * Keep the list short and the properties free of personal data: no names, emails or message text.
 */
export type TrackEvent =
  | "contact_submitted"
  | "booking_opened"
  | "booking_requested"
  | "checkup_completed"
  | "pricing_click"
  | "tool_used"
  | "tool_shared"
  | "newsletter_submitted"
  | "whatsapp_click"
  | "code_copied"
  | "code_downloaded"
  | "estimate_completed"
  | "article_shared";

export function trackEvent(name: TrackEvent, props?: Record<string, string | number | boolean>) {
  if (!countsVisit()) return;
  try {
    track(name, props);
  } catch {
    // Analytics must never break the page.
  }
  try {
    window.umami?.track(name, props);
  } catch {
    // Same: a blocked or failed analytics script is not the visitor's problem.
  }
}
