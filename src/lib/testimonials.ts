/**
 * What clients have said, word for word. Empty until real quotes exist: the section that shows
 * them stays hidden while this list is empty, so nothing placeholder ever reaches the site.
 *
 * Rules (the project truth rule):
 * - Only quotes a client actually wrote, unedited apart from trimming, with their written OK
 *   to publish their name, role and company. Keep that OK (an email is fine).
 * - No star ratings or review structured data: Google ignores reviews a business shows about itself.
 */
export interface Testimonial {
  quote: string;
  name: string;
  /** e.g. "CTO" */
  role: string;
  company?: string;
  /** Their LinkedIn or company site, if they're happy to be linked. */
  url?: string;
  /** Slug in src/lib/services.ts of the work it refers to. */
  service?: string;
  /** ISO date the quote was given. */
  date: string;
}

export const testimonials: Testimonial[] = [];
