import { describe, expect, it } from "vitest";
import { applyFixes, changedParts, diffLines, editLines, MAX_FIX_LENGTH, planFixes, withLines, type Fix } from "./fixes";

// A toy checker: every "bad" and "worse" line is a finding.
const ids = (text: string) => (text === "" ? null : text.split("\n").filter((l) => l === "bad" || l === "worse"));
const fix = (over: Partial<Fix>): Fix => ({ id: "f", title: "t", targets: ["bad"], apply: (t) => t.replace(/^bad$/gm, "good"), ...over });

describe("planFixes and applyFixes", () => {
  it("offers a fix with the number of findings it removes", () => {
    expect(planFixes("bad\nok\nbad", [fix({})], ids)).toEqual([{ id: "f", title: "t", check: undefined, command: undefined, count: 2 }]);
    expect(applyFixes("bad\nok\nbad", [fix({})], ids, new Set(["f"]))).toBe("good\nok\ngood");
    expect(applyFixes("bad", [fix({})], ids, new Set())).toBe("bad");
  });

  it("drops a fix that changes nothing, breaks the file or brings a new problem", () => {
    expect(planFixes("ok", [fix({})], ids)).toEqual([]);
    expect(planFixes("bad", [fix({ apply: (t) => t })], ids)).toEqual([]);
    expect(planFixes("bad", [fix({ apply: () => "" })], ids)).toEqual([]);
    const worse = fix({ apply: () => "worse" });
    expect(planFixes("bad", [worse], ids)).toEqual([]);
    expect(applyFixes("bad", [worse], ids, new Set(["f"]))).toBe("bad");
    expect(planFixes("bad", [{ ...worse, reveals: ["worse"] }], ids)).toHaveLength(1);
  });

  it("leaves very long files alone", () => {
    expect(planFixes(`bad\n${"x".repeat(MAX_FIX_LENGTH)}`, [fix({})], ids)).toEqual([]);
  });
});

describe("diffLines", () => {
  it("rebuilds both texts from the difference", () => {
    const before = "a\nb\nc\nd\ne";
    const after = "a\nx\nc\nd\ny\nz\ne";
    const diff = diffLines(before, after);
    expect(diff.filter((l) => l.kind !== "add").map((l) => l.text).join("\n")).toBe(before);
    expect(diff.filter((l) => l.kind !== "remove").map((l) => l.text).join("\n")).toBe(after);
    expect(diff.filter((l) => l.kind !== "same").map((l) => l.kind)).toEqual(["remove", "add", "add", "add"]);
  });

  it("shows only the lines around a change", () => {
    const text = Array.from({ length: 20 }, (_, i) => `line ${i}`);
    const parts = changedParts(diffLines(text.join("\n"), text.with(10, "new").join("\n")), 1);
    expect(parts.map((p) => p?.text ?? null)).toEqual([null, "line 9", "line 10", "new", "line 11", null]);
    expect(changedParts(diffLines("a", "a"))).toEqual([]);
  });
});

describe("line edits", () => {
  it("applies edits from the bottom up and keeps the order of two at one place", () => {
    expect(editLines(["a", "b", "c"], [{ at: 1, insert: ["1"] }, { at: 1, insert: ["2"] }, { at: 2, remove: 1, insert: [] }])).toEqual(["a", "1", "2", "b"]);
  });

  it("keeps Windows line endings", () => {
    expect(withLines("a\r\nb", (l) => [...l, "c"])).toBe("a\r\nb\r\nc");
    expect(withLines("a\r\nb", () => null)).toBe("a\r\nb");
  });
});
