import { describe, expect, it } from "vitest";
import { articleShareLinks } from "./article-share";

describe("articleShareLinks", () => {
  const url = "https://example.com/blog/a-post?x=1&y=2";
  const title = "Pods & probes: a guide";
  const links = articleShareLinks(url, title);

  it("offers each network once", () => {
    expect(links.map((l) => l.network)).toEqual(["linkedin", "x", "whatsapp", "email"]);
  });

  it("encodes the URL and title so query characters cannot break the link", () => {
    for (const link of links) {
      expect(link.href, link.network).not.toContain("&y=2");
      expect(link.href, link.network).toContain(encodeURIComponent(url));
    }
    expect(links.find((l) => l.network === "x")!.href).toContain(encodeURIComponent(title));
  });

  it("uses https for web networks and mailto for email", () => {
    for (const link of links) {
      if (link.network === "email") expect(link.href.startsWith("mailto:")).toBe(true);
      else expect(link.href.startsWith("https://")).toBe(true);
    }
  });
});
