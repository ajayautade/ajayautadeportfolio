import { describe, expect, it } from "vitest";
import { checkupQuestions, priorityLabels, type Priority } from "./checkup";
import { services } from "./services";
import { posts } from "./posts";
import { getTool } from "./tools";

const PRIORITIES: Priority[] = [1, 2, 3];

describe("checkupQuestions", () => {
  it("has questions", () => {
    expect(checkupQuestions.length).toBeGreaterThan(0);
  });

  it("has unique ids that are safe in element ids and radio names", () => {
    const ids = checkupQuestions.map((q) => q.id);
    expect(ids.filter((id, i) => ids.indexOf(id) !== i)).toEqual([]);
    for (const id of ids) expect(id).toMatch(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
  });

  it("gives every question the text the UI shows", () => {
    for (const q of checkupQuestions) {
      expect(q.area.trim(), q.id).not.toBe("");
      expect(q.question.trim(), q.id).toMatch(/\?$/);
      expect(q.why.trim(), q.id).not.toBe("");
    }
  });

  it("uses only valid priorities, each with a label", () => {
    for (const q of checkupQuestions) {
      expect(PRIORITIES, q.id).toContain(q.priority);
      expect(priorityLabels[q.priority], q.id).toBeTruthy();
    }
    expect(Object.keys(priorityLabels).map(Number).sort()).toEqual(PRIORITIES);
  });

  it("has at least one question at each priority", () => {
    for (const p of PRIORITIES) expect(checkupQuestions.some((q) => q.priority === p), `priority ${p}`).toBe(true);
  });

  it("links every question to a service that exists", () => {
    const ids = new Set(services.map((s) => s.id));
    for (const q of checkupQuestions) expect(ids.has(q.serviceId), `${q.id} → ${q.serviceId}`).toBe(true);
  });

  it("links a how-to article only when that post exists", () => {
    const slugs = new Set(posts.map((p) => p.slug));
    for (const q of checkupQuestions) if (q.postSlug !== undefined) expect(slugs.has(q.postSlug), `${q.id} → ${q.postSlug}`).toBe(true);
  });

  it("matches the question count stated in the tool's summary", () => {
    const summary = getTool("infrastructure-checkup")?.summary ?? "";
    const numberWords = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen", "twenty"];
    const stated = summary.match(new RegExp(`\\b(${numberWords.join("|")}|\\d+)\\b(?=[\\s-]+(?:yes-or-no\\s+)?questions)`, "i"))?.[1];
    if (stated === undefined) return; // the summary no longer states a count
    const n = /^\d+$/.test(stated) ? Number(stated) : numberWords.indexOf(stated.toLowerCase());
    expect(n).toBe(checkupQuestions.length);
  });
});
