"use client";

import { useEffect, useEffectEvent, useState } from "react";
import Link from "next/link";
import { ArrowRight, Check, Link2 } from "lucide-react";
import { buildShareUrl, contactHref, decodeHash, fitsInLink, hasAnyKey, type ContactTopic } from "@/lib/share";
import { trackEvent } from "@/lib/track";
import BookCallButton from "@/components/site/BookCallButton";

type HashParams = Record<string, string | string[]>;

/**
 * Reads a shared result from the URL hash once, after mount, so the first render matches the
 * server HTML. `apply` validates and applies what it can; anything invalid is ignored. The hash
 * is then removed so it does not linger in the address bar.
 */
export function useSharedHash(keys: readonly string[], apply: (params: URLSearchParams) => void) {
  const onHash = useEffectEvent((params: URLSearchParams) => {
    try {
      apply(params);
    } catch {
      // A bad link must never break the tool.
    }
  });

  useEffect(() => {
    const params = decodeHash(window.location.hash);
    if (!hasAnyKey(params, keys)) return;
    onHash(params);
    window.history.replaceState(null, "", window.location.pathname);
    // Runs once on mount; `keys` is a module constant in every caller.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
}

type Status = "idle" | "copied" | "too-long" | "failed";

/** Builds the share link on click: native share sheet on touch devices, otherwise the clipboard. */
export function ShareButton({ tool, title, params }: { tool: string; title: string; params: () => HashParams }) {
  const [status, setStatus] = useState<Status>("idle");

  function flash(next: Status) {
    setStatus(next);
    setTimeout(() => setStatus("idle"), next === "copied" ? 2000 : 5000);
  }

  async function share() {
    const url = buildShareUrl(window.location.origin, window.location.pathname, params());
    if (!fitsInLink(url)) {
      flash("too-long");
      return;
    }
    trackEvent("tool_shared", { tool });

    const touch = window.matchMedia?.("(pointer: coarse)").matches;
    if (touch && typeof navigator.share === "function") {
      try {
        await navigator.share({ url, title });
        return;
      } catch (error) {
        if (error instanceof DOMException && error.name === "AbortError") return;
        // Any other failure falls through to the clipboard.
      }
    }
    try {
      await navigator.clipboard.writeText(url);
      flash("copied");
    } catch {
      flash("failed");
    }
  }

  const label = {
    idle: "Share link",
    copied: "Link copied",
    "too-long": "Too long to share as a link. Copy the text instead.",
    failed: "Could not copy the link",
  }[status];

  return (
    <button type="button" onClick={share} className="btn-outline" aria-live="polite">
      {status === "copied" ? <Check className="h-4 w-4" aria-hidden="true" /> : <Link2 className="h-4 w-4" aria-hidden="true" />}
      {label}
    </button>
  );
}

/** Booking call to action, "Discuss this result" and "Share link", placed directly under a tool's result. */
export default function ResultActions({
  tool,
  title,
  params,
  topic,
  summary,
  shareWarning,
}: {
  /** Tool id for analytics. Never put input values in events. */
  tool: string;
  /** Title for the native share sheet. */
  title: string;
  /** The tool's inputs as hash params, read when the button is pressed. */
  params: () => HashParams;
  topic: ContactTopic;
  /** Plain-text description of the result, not the raw input. */
  summary: string;
  /** What to know before sending the share link, such as a secret in the file it carries. */
  shareWarning?: string;
}) {
  return (
    <div className="mt-6 border-t border-border pt-5">
      <p className="text-sm text-text-secondary">
        Need this set up for your team? Book a free 30-minute call, or send me this result and I&rsquo;ll reply by
        email.
      </p>
      <div className="mt-4 flex flex-col gap-3 sm:flex-row sm:flex-wrap">
        <BookCallButton source={`tool-${tool}`} className="btn-primary" />
        <Link href={contactHref(topic, summary)} className="btn-outline">
          Discuss this result
          <ArrowRight className="h-4 w-4" aria-hidden="true" />
        </Link>
        <ShareButton tool={tool} title={title} params={params} />
      </div>
      {shareWarning && <p className="mt-3 text-sm text-text-secondary">Before you share: {shareWarning}</p>}
    </div>
  );
}
