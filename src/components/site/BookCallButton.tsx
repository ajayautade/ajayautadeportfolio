"use client";

import { useState } from "react";
import dynamic from "next/dynamic";
import { CalendarDays } from "lucide-react";
import { trackEvent } from "@/lib/track";
import { site } from "@/lib/site";

// The calendar only loads when someone asks for it.
const BookCallDialog = dynamic(() => import("./BookCallDialog"), { ssr: false });

interface BookCallButtonProps {
  /** Where the button sits, for analytics: "header", "home-hero", "pricing"… */
  source: string;
  label?: string;
  className?: string;
  icon?: boolean;
}

/**
 * Books the free intro call. With site.bookingUrl set it opens that live scheduler in a new tab;
 * otherwise it opens the request calendar, which sends the chosen slot by email.
 */
export default function BookCallButton({
  source,
  label = "Book a free call",
  className = "btn-primary",
  icon = true,
}: BookCallButtonProps) {
  const [open, setOpen] = useState(false);

  if (site.bookingUrl) {
    return (
      <a
        href={site.bookingUrl}
        target="_blank"
        rel="noopener noreferrer"
        onClick={() => trackEvent("booking_opened", { source })}
        className={className}
      >
        {icon && <CalendarDays className="h-4 w-4" aria-hidden="true" />}
        {label}
        <span className="sr-only"> (opens in a new tab)</span>
      </a>
    );
  }

  return (
    <>
      <button
        type="button"
        aria-haspopup="dialog"
        onClick={() => {
          setOpen(true);
          trackEvent("booking_opened", { source });
        }}
        className={className}
      >
        {icon && <CalendarDays className="h-4 w-4" aria-hidden="true" />}
        {label}
      </button>
      {open && <BookCallDialog source={source} onClose={() => setOpen(false)} />}
    </>
  );
}
