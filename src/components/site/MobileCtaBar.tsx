"use client";

import { useEffect, useState } from "react";
import BookCallButton from "@/components/site/BookCallButton";
import TrackedLink from "@/components/site/TrackedLink";
import { site } from "@/lib/site";

/**
 * "Book a call / WhatsApp" at the bottom of the screen on phones, for the pages where people decide to hire.
 * Appears once the page hero has scrolled away and leaves again near a form, the closing call to action or
 * the footer, so it never covers a field or repeats a button that is already in view.
 */
export default function MobileCtaBar({ source }: { source: string }) {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const blockers = [...document.querySelectorAll("main header.stage, main form, main > section.stage, footer.stage")];
    const inView = new Set<Element>();
    const observer = new IntersectionObserver((entries) => {
      entries.forEach((entry) => (entry.isIntersecting ? inView.add(entry.target) : inView.delete(entry.target)));
      setVisible(inView.size === 0);
    });
    blockers.forEach((el) => observer.observe(el));
    return () => observer.disconnect();
  }, []);

  return (
    <div
      inert={!visible}
      className={`stage fixed inset-x-0 bottom-0 z-30 border-t border-border transition-transform duration-200 motion-reduce:transition-none lg:hidden ${
        visible ? "translate-y-0" : "translate-y-full"
      }`}
    >
      <div className="section-container grid grid-cols-2 gap-3 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
        <BookCallButton source={`${source}-bar`} label="Book a call" />
        <TrackedLink href={site.whatsappHref} event="whatsapp_click" props={{ source: `${source}-bar` }} className="btn-outline">
          WhatsApp
        </TrackedLink>
      </div>
    </div>
  );
}
