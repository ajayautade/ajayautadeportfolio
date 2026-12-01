/**
 * Shareable tool links and the "Discuss this result" contact link.
 *
 * Tool state goes in the URL hash, never the query string: the hash is not sent to the server
 * or to analytics, which matters because people paste account IDs, policies and Dockerfiles.
 * Everything here is pure so it can be tested without the UI.
 */

/** Longest share link we create. Past this, chat apps and some browsers start to cut links. */
export const MAX_SHARE_URL_LENGTH = 6000;

/** Longest summary put into the contact form link. */
export const MAX_CONTACT_SUMMARY = 1500;

/** The contact form's topics (src/components/site/ContactForm.tsx). */
export type ContactTopic =
  | "Cloud infrastructure on AWS"
  | "CI/CD automation"
  | "Docker & Kubernetes"
  | "Infrastructure as Code"
  | "Monitoring & observability"
  | "A consultation call"
  | "Pricing or a quote"
  | "A role or interview"
  | "Something else";

/** `{ cidr: "10.0.0.0/16", prefix: "20" }` → `#cidr=10.0.0.0%2F16&prefix=20`. Repeated keys take an array. */
export function encodeHash(params: Record<string, string | string[]>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    for (const item of Array.isArray(value) ? value : [value]) search.append(key, item);
  }
  const text = search.toString();
  return text ? `#${text}` : "";
}

/** Reads a hash written by encodeHash. Never throws; an empty or unreadable hash gives empty params. */
export function decodeHash(hash: string): URLSearchParams {
  try {
    return new URLSearchParams(hash.startsWith("#") ? hash.slice(1) : hash);
  } catch {
    return new URLSearchParams();
  }
}

/** True when the params hold at least one of the tool's keys. */
export const hasAnyKey = (params: URLSearchParams, keys: readonly string[]) => keys.some((key) => params.has(key));

/** Full share URL: origin + pathname + hash. */
export function buildShareUrl(origin: string, pathname: string, params: Record<string, string | string[]>): string {
  return `${origin}${pathname}${encodeHash(params)}`;
}

export const fitsInLink = (url: string) => url.length <= MAX_SHARE_URL_LENGTH;

/** UTF-8 text → base64url without padding. */
export function toBase64Url(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** base64url → UTF-8 text, or null if it is not valid base64url or not valid UTF-8. */
export function fromBase64Url(encoded: string): string | null {
  if (!/^[A-Za-z0-9_-]*$/.test(encoded) || encoded.length % 4 === 1) return null;
  try {
    const base64 = encoded.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(encoded.length / 4) * 4, "=");
    const binary = atob(base64);
    const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
}

/** A short single-line value from a hash: within the length limit and free of control characters. */
export function cleanText(value: string | null, max = 200): string | null {
  if (value === null || value.length > max) return null;
  return /[\u0000-\u001f\u007f]/.test(value) ? null : value;
}

/** A whole number from a hash, within [min, max]. */
export function cleanInt(value: string | null, min: number, max: number): number | null {
  if (value === null || !/^\d{1,9}$/.test(value)) return null;
  const n = Number(value);
  return n >= min && n <= max ? n : null;
}

/** Cuts text to max characters, ending with an ellipsis if it was cut. */
export function truncate(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max - 1).trimEnd()}…`;
}

/**
 * Link to the contact form with the topic and a plain-text summary filled in. The summary ends
 * with a blank line so the person can type below it.
 */
export function contactHref(topic: ContactTopic, summary: string): string {
  const text = `${truncate(summary.trim(), MAX_CONTACT_SUMMARY)}\n\n`;
  return `/contact?topic=${encodeURIComponent(topic)}&summary=${encodeURIComponent(text)}`;
}
