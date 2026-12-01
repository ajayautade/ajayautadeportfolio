"use client";

import Link from "next/link";
import { site } from "@/lib/site";
import { trackEvent } from "@/lib/track";

/**
 * Email sign-up for the occasional newsletter, sent through Buttondown. The form posts straight
 * to Buttondown, which handles confirmation and unsubscribes; nothing is stored on this site.
 * In Buttondown, turn on double opt-in so every address is confirmed by its owner.
 * Renders nothing while site.newsletterUsername is empty.
 */
export default function NewsletterSignup({ source, className = "" }: { source: string; className?: string }) {
  const username = site.newsletterUsername;
  if (!username) return null;

  return (
    <section aria-labelledby={`newsletter-${source}`} className={`border-t border-text-primary pt-6 ${className}`}>
      <h2 id={`newsletter-${source}`} className="type-card-title text-text-primary">
        Get new articles and tools by email
      </h2>
      <p className="mt-2 max-w-xl text-text-secondary">
        A short email when I publish something new. Every email has an unsubscribe link.
      </p>
      <form
        action={`https://buttondown.com/api/emails/embed-subscribe/${encodeURIComponent(username)}`}
        method="post"
        target="_blank"
        onSubmit={() => trackEvent("newsletter_submitted", { source })}
        className="mt-5 flex max-w-xl flex-col gap-3 sm:flex-row"
      >
        <label htmlFor={`newsletter-email-${source}`} className="sr-only">
          Email address
        </label>
        <input
          id={`newsletter-email-${source}`}
          type="email"
          name="email"
          required
          autoComplete="email"
          placeholder="you@company.com"
          className="block min-h-11 w-full rounded-sm border border-border-strong bg-bg px-3.5 py-2.5 text-base text-text-primary placeholder:text-text-quaternary focus:border-text-primary focus:outline-2 focus:outline-offset-2 focus:outline-text-primary"
        />
        <button type="submit" className="btn-primary shrink-0">
          Subscribe
        </button>
      </form>
      <p className="mt-3 text-xs text-text-tertiary">
        Sent with Buttondown. See the{" "}
        <Link href="/privacy#newsletter" className="underline underline-offset-4">
          privacy policy
        </Link>
        .
      </p>
    </section>
  );
}
