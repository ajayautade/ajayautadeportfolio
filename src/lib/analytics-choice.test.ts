import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { countsVisit, isOptedOut, onChoiceChange, setOptedOut } from "./analytics-choice";
import { beforeSend } from "@/components/site/PrivateAnalytics";

function browser({ webdriver = false, blocked = false } = {}) {
  const saved = new Map<string, string>();
  const fail = () => {
    throw new Error("storage is blocked");
  };
  vi.stubGlobal("navigator", { webdriver });
  vi.stubGlobal("window", new EventTarget());
  vi.stubGlobal("localStorage", {
    getItem: blocked ? fail : (key: string) => saved.get(key) ?? null,
    setItem: blocked ? fail : (key: string, value: string) => void saved.set(key, value),
    removeItem: blocked ? fail : (key: string) => void saved.delete(key),
  });
  return saved;
}

const view = { type: "pageview" as const, url: "https://ajayautade.com/contact?summary=private#form" };

describe("visit counts", () => {
  beforeEach(() => void browser());
  afterEach(() => vi.unstubAllGlobals());

  it("counts a normal visit, without the query string", () => {
    expect(beforeSend(view)?.url).toBe("https://ajayautade.com/contact");
  });

  it("sends nothing after opting out, and counts again after opting back in", () => {
    const saved = browser();
    expect(setOptedOut(true)).toBe(true);
    expect(isOptedOut()).toBe(true);
    expect(saved.get("umami.disabled")).toBe("1");
    expect(beforeSend(view)).toBeNull();
    setOptedOut(false);
    expect(saved.size).toBe(0);
    expect(beforeSend(view)).not.toBeNull();
  });

  it("does not count a browser that a script is driving", () => {
    browser({ webdriver: true });
    expect(countsVisit()).toBe(false);
    expect(beforeSend(view)).toBeNull();
  });

  it("says so when the choice cannot be saved, and keeps counting", () => {
    browser({ blocked: true });
    expect(setOptedOut(true)).toBe(false);
    expect(countsVisit()).toBe(true);
  });

  it("tells the switch when the choice changes", () => {
    const changed = vi.fn();
    const stop = onChoiceChange(changed);
    setOptedOut(true);
    stop();
    setOptedOut(false);
    expect(changed).toHaveBeenCalledTimes(1);
  });
});
