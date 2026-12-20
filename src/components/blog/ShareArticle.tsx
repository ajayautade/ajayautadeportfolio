"use client";

import { useState, useSyncExternalStore } from "react";
import { Check, Link2, Share2 } from "lucide-react";
import { articleShareLinks } from "@/lib/article-share";
import { trackEvent } from "@/lib/track";

const noSubscribe = () => () => {};

/**
 * "Share this article": copy the link, the phone's own share sheet where the browser has one,
 * and plain links to LinkedIn, X, WhatsApp and email. No third-party scripts or buttons.
 */
export default function ShareArticle({ url, title, slug, className = "" }: {
  url: string;
  title: string;
  slug: string;
  className?: string;
}) {
  const [copied, setCopied] = useState(false);
  // False on the server and in the first client render, so the markup always matches.
  const canShare = useSyncExternalStore(
    noSubscribe,
    () => typeof navigator.share === "function",
    () => false,
  );

  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      trackEvent("article_shared", { slug, network: "copy" });
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  }

  async function nativeShare() {
    try {
      await navigator.share({ title, url });
      trackEvent("article_shared", { slug, network: "native" });
    } catch {
      // Closing the share sheet rejects the promise; nothing to do.
    }
  }

  const button =
    "inline-flex min-h-11 items-center gap-2 rounded-sm border border-border px-3 text-sm font-medium text-text-secondary transition-colors hover:border-text-primary hover:text-text-primary";

  return (
    <section aria-labelledby="share-heading" className={className}>
      <h2 id="share-heading" className="type-eyebrow text-text-tertiary">
        Share this article
      </h2>
      <ul className="mt-3 flex flex-wrap gap-2">
        <li>
          <button type="button" onClick={copy} className={button} aria-live="polite">
            {copied ? <Check className="h-4 w-4" aria-hidden="true" /> : <Link2 className="h-4 w-4" aria-hidden="true" />}
            {copied ? "Link copied" : "Copy link"}
          </button>
        </li>
        {canShare && (
          <li>
            <button type="button" onClick={nativeShare} className={button}>
              <Share2 className="h-4 w-4" aria-hidden="true" />
              Share…
            </button>
          </li>
        )}
        {articleShareLinks(url, title).map((link) => (
          <li key={link.network}>
            <a
              href={link.href}
              target={link.network === "email" ? undefined : "_blank"}
              rel={link.network === "email" ? undefined : "noopener noreferrer"}
              onClick={() => trackEvent("article_shared", { slug, network: link.network })}
              className={button}
            >
              {link.label}
              {link.network !== "email" && <span className="sr-only"> (opens in a new tab)</span>}
            </a>
          </li>
        ))}
      </ul>
    </section>
  );
}
