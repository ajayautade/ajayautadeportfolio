import { describe, expect, it } from "vitest";
import { site } from "./site";

describe("WhatsApp link", () => {
  const url = new URL(site.whatsappHref);

  it("uses the public phone number with its country code and nothing but digits", () => {
    expect(url.origin).toBe("https://wa.me");
    expect(url.pathname).toBe(`/${site.phone.replace(/\D/g, "")}`);
    expect(url.pathname).toBe("/919545034120");
  });

  it("starts a message that names every kind of work", () => {
    const text = url.searchParams.get("text") ?? "";
    for (const option of ["full-time role", "part-time role", "project", "freelance work"]) expect(text).toContain(option);
    expect(text.split("\n")).toHaveLength(5);
  });
});
