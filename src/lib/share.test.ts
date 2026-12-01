import { describe, expect, it } from "vitest";
import {
  MAX_CONTACT_SUMMARY,
  MAX_SHARE_URL_LENGTH,
  buildShareUrl,
  cleanInt,
  cleanText,
  contactHref,
  decodeHash,
  encodeHash,
  fitsInLink,
  fromBase64Url,
  hasAnyKey,
  toBase64Url,
  truncate,
} from "./share";

describe("encodeHash / decodeHash", () => {
  it("encodes into a hash with URL escaping", () => {
    expect(encodeHash({ cidr: "10.0.0.0/16", prefix: "20" })).toBe("#cidr=10.0.0.0%2F16&prefix=20");
  });

  it("gives an empty string for no params", () => {
    expect(encodeHash({})).toBe("");
    expect(encodeHash({ a: [] })).toBe("");
  });

  it("round trips plain values", () => {
    const params = decodeHash(encodeHash({ cidr: "10.0.0.0/16", prefix: "20" }));
    expect(params.get("cidr")).toBe("10.0.0.0/16");
    expect(params.get("prefix")).toBe("20");
  });

  it("writes repeated keys for arrays and reads them back in order", () => {
    const hash = encodeHash({ tz: ["UTC", "Asia/Kolkata", "UTC"], n: "1" });
    expect(hash).toBe("#tz=UTC&tz=Asia%2FKolkata&tz=UTC&n=1");
    expect(decodeHash(hash).getAll("tz")).toEqual(["UTC", "Asia/Kolkata", "UTC"]);
  });

  it("round trips characters that need escaping and unicode", () => {
    const tricky = "a+b c&d=e#f%20?/ ✓ héllo 日本 🚀\nnext";
    expect(decodeHash(encodeHash({ q: tricky })).get("q")).toBe(tricky);
  });

  it("accepts a hash with or without #, and empty input", () => {
    expect(decodeHash("#a=1").get("a")).toBe("1");
    expect(decodeHash("a=1").get("a")).toBe("1");
    expect([...decodeHash("").keys()]).toEqual([]);
    expect([...decodeHash("#").keys()]).toEqual([]);
  });

  it("does not throw on malformed escapes", () => {
    expect(() => decodeHash("#a=%E0%A4%A&b=%")).not.toThrow();
    expect(decodeHash("#a=%E0%A4%A&b=%").has("b")).toBe(true);
  });
});

describe("hasAnyKey and buildShareUrl", () => {
  it("is true only when one of the tool's keys is present", () => {
    const params = decodeHash("#cidr=10.0.0.0%2F8");
    expect(hasAnyKey(params, ["prefix", "cidr"])).toBe(true);
    expect(hasAnyKey(params, ["prefix"])).toBe(false);
    expect(hasAnyKey(params, [])).toBe(false);
  });

  it("joins origin, path and hash", () => {
    expect(buildShareUrl("https://ajayautade.com", "/tools/cidr-subnet-calculator", { cidr: "10.0.0.0/16" })).toBe(
      "https://ajayautade.com/tools/cidr-subnet-calculator#cidr=10.0.0.0%2F16",
    );
    expect(buildShareUrl("https://ajayautade.com", "/tools/x", {})).toBe("https://ajayautade.com/tools/x");
  });
});

describe("fitsInLink", () => {
  it("allows exactly the limit and rejects one more character", () => {
    expect(MAX_SHARE_URL_LENGTH).toBe(6000);
    expect(fitsInLink("x".repeat(6000))).toBe(true);
    expect(fitsInLink("x".repeat(6001))).toBe(false);
    expect(fitsInLink("")).toBe(true);
  });
});

describe("toBase64Url / fromBase64Url", () => {
  it("encodes without padding using the URL-safe alphabet", () => {
    expect(toBase64Url("")).toBe("");
    expect(toBase64Url("hello")).toBe("aGVsbG8"); // base64 "aGVsbG8="
    expect(toBase64Url("é")).toBe("w6k"); // UTF-8 C3 A9 → "w6k="
    expect(toBase64Url("￿")).toBe("77-_"); // UTF-8 EF BF BF → base64 "77+/"
  });

  it("round trips multi-byte text", () => {
    for (const text of ["", "a", "ab", "abc", "héllo wörld", "日本語のテキスト", "emoji 🚀👩‍💻", "line1\nline2\ttab", "￿\u0000"]) {
      const encoded = toBase64Url(text);
      expect(encoded).toMatch(/^[A-Za-z0-9_-]*$/);
      expect(fromBase64Url(encoded)).toBe(text);
    }
  });

  it("round trips text larger than one encoding chunk", () => {
    const text = "apiVersion: v1 ✓\n".repeat(5000); // well over 0x8000 bytes
    expect(fromBase64Url(toBase64Url(text))).toBe(text);
  });

  it("decodes valid base64url", () => {
    expect(fromBase64Url("aGVsbG8")).toBe("hello");
    expect(fromBase64Url("77-_")).toBe("￿");
    expect(fromBase64Url("")).toBe("");
  });

  it("returns null for characters outside base64url", () => {
    expect(fromBase64Url("aGVsbG8=")).toBeNull(); // padding
    expect(fromBase64Url("77+/")).toBeNull(); // standard alphabet
    expect(fromBase64Url("aGV sbG8")).toBeNull();
    expect(fromBase64Url("aGVs\nbG8")).toBeNull();
    expect(fromBase64Url("é")).toBeNull();
  });

  it("returns null for an impossible length", () => {
    expect(fromBase64Url("a")).toBeNull();
    expect(fromBase64Url("aGVsb")).toBeNull(); // 5 % 4 === 1
  });

  it("returns null for bytes that are not valid UTF-8", () => {
    expect(fromBase64Url("_w")).toBeNull(); // 0xFF
    expect(fromBase64Url("wA")).toBeNull(); // 0xC0, a truncated sequence
  });
});

describe("cleanText", () => {
  it("passes short single-line text through", () => {
    expect(cleanText("10.0.0.0/16")).toBe("10.0.0.0/16");
    expect(cleanText("")).toBe("");
    expect(cleanText("héllo ✓")).toBe("héllo ✓");
  });

  it("returns null for null or text over the limit", () => {
    expect(cleanText(null)).toBeNull();
    expect(cleanText("x".repeat(200))).toBe("x".repeat(200));
    expect(cleanText("x".repeat(201))).toBeNull();
    expect(cleanText("abcd", 3)).toBeNull();
    expect(cleanText("abc", 3)).toBe("abc");
  });

  it("returns null for control characters", () => {
    for (const c of ["\n", "\r", "\t", "\u0000", "\u001b", "\u001f", "\u007f"]) expect(cleanText(`a${c}b`)).toBeNull();
  });
});

describe("cleanInt", () => {
  it("accepts whole numbers within [min, max], inclusive", () => {
    expect(cleanInt("1", 1, 10)).toBe(1);
    expect(cleanInt("10", 1, 10)).toBe(10);
    expect(cleanInt("007", 1, 10)).toBe(7);
    expect(cleanInt("0", 0, 0)).toBe(0);
  });

  it("rejects numbers outside the range", () => {
    expect(cleanInt("0", 1, 10)).toBeNull();
    expect(cleanInt("11", 1, 10)).toBeNull();
  });

  it("rejects anything that is not 1 to 9 plain digits", () => {
    for (const v of [null, "", "-1", "+1", "1.5", "1e3", " 5", "5 ", "0x10", "abc", "1234567890"]) {
      expect(cleanInt(v, -100, 10_000_000_000)).toBeNull();
    }
    expect(cleanInt("123456789", 0, 1e9)).toBe(123456789);
  });
});

describe("truncate", () => {
  it("leaves short text alone", () => {
    expect(truncate("hello", 5)).toBe("hello");
  });

  it("cuts to max characters including the ellipsis, trimming trailing space", () => {
    expect(truncate("hello world", 6)).toBe("hello…");
    expect(truncate("hello world", 7)).toBe("hello…");
    expect(truncate("hello world", 8)).toBe("hello w…");
    expect(truncate("hello world", 8)).toHaveLength(8);
  });
});

describe("contactHref", () => {
  const read = (href: string) => {
    const url = new URL(href, "https://ajayautade.com");
    return { path: url.pathname, topic: url.searchParams.get("topic"), summary: url.searchParams.get("summary") };
  };

  it("links to the contact form with the topic and the trimmed summary plus a blank line", () => {
    const href = contactHref("Pricing or a quote", "  3 subnets of /20  ");
    expect(href).toBe("/contact?topic=Pricing%20or%20a%20quote&summary=3%20subnets%20of%20%2F20%0A%0A");
    expect(read(href)).toEqual({ path: "/contact", topic: "Pricing or a quote", summary: "3 subnets of /20\n\n" });
  });

  it("escapes & in the topic", () => {
    expect(read(contactHref("Docker & Kubernetes", "x")).topic).toBe("Docker & Kubernetes");
  });

  it("keeps a summary at the limit and truncates a longer one", () => {
    expect(MAX_CONTACT_SUMMARY).toBe(1500);
    const exact = "a".repeat(1500);
    expect(read(contactHref("Something else", exact)).summary).toBe(`${exact}\n\n`);

    const summary = read(contactHref("Something else", "a".repeat(2000))).summary!;
    expect(summary).toBe(`${"a".repeat(1499)}…\n\n`);
    expect(summary.length).toBe(1502);
  });

  it("keeps multi-line summaries and ends with the two newlines even when empty", () => {
    expect(read(contactHref("Something else", "line 1\nline 2\n\n")).summary).toBe("line 1\nline 2\n\n");
    expect(read(contactHref("Something else", "   ")).summary).toBe("\n\n");
  });
});
