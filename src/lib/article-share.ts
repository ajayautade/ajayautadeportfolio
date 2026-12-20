/** Links for sharing an article. Pure, so they can be tested without the UI. */

export type ShareNetwork = "linkedin" | "x" | "whatsapp" | "email";

export interface ShareLink {
  network: ShareNetwork;
  label: string;
  href: string;
}

/** One link per network, built from the article's absolute URL and title. */
export function articleShareLinks(url: string, title: string): ShareLink[] {
  const u = encodeURIComponent(url);
  const t = encodeURIComponent(title);
  return [
    { network: "linkedin", label: "LinkedIn", href: `https://www.linkedin.com/sharing/share-offsite/?url=${u}` },
    { network: "x", label: "X", href: `https://x.com/intent/tweet?text=${t}&url=${u}` },
    { network: "whatsapp", label: "WhatsApp", href: `https://wa.me/?text=${encodeURIComponent(`${title} ${url}`)}` },
    { network: "email", label: "Email", href: `mailto:?subject=${t}&body=${u}` },
  ];
}
