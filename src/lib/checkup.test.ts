import { describe, expect, it } from "vitest";
import { areaScores, checkupAreas, checkupQuestions, orderedGaps, priorityLabels, type Answer, type Priority } from "./checkup";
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

describe("first steps", () => {
  it("gives every question, and so every possible gap, one short first step", () => {
    for (const q of checkupQuestions) {
      const step = q.firstStep.trim();
      expect(step, q.id).not.toBe("");
      expect(step, q.id).toMatch(/^[A-Z].*\.$/);
      // One sentence: no full stop before the end
      expect(step.slice(0, -1), q.id).not.toMatch(/\.\s/);
      expect(step.length, q.id).toBeLessThanOrEqual(160);
    }
  });

  it("has a first step for each gap in any set of answers", () => {
    const all: Record<string, Answer> = Object.fromEntries(checkupQuestions.map((q, i) => [q.id, i % 2 ? "no" : "unsure"]));
    const gaps = orderedGaps(all);
    expect(gaps).toHaveLength(checkupQuestions.length);
    for (const q of gaps) expect(q.firstStep.trim(), q.id).not.toBe("");
  });

  it("makes no promises and quotes no figures", () => {
    for (const q of checkupQuestions) {
      expect(q.firstStep, q.id).not.toMatch(/\d|%|guarantee|always|never|will save/i);
    }
  });
});

describe("orderedGaps", () => {
  it("lists only no and not sure, highest priority first, then question order", () => {
    const answers: Record<string, Answer> = Object.fromEntries(checkupQuestions.map((q) => [q.id, "no"]));
    const gaps = orderedGaps(answers);
    for (let i = 1; i < gaps.length; i++) {
      const [a, b] = [gaps[i - 1], gaps[i]];
      expect(a.priority < b.priority || (a.priority === b.priority && checkupQuestions.indexOf(a) < checkupQuestions.indexOf(b))).toBe(true);
    }
    const first = checkupQuestions[0].id;
    expect(orderedGaps({ ...answers, [first]: "yes" }).map((q) => q.id)).not.toContain(first);
    expect(orderedGaps({})).toEqual([]);
  });
});

describe("areaScores", () => {
  it("covers every area once, in order, with all questions counted", () => {
    const scores = areaScores({});
    expect(scores.map((s) => s.area)).toEqual(checkupAreas);
    expect(scores.reduce((sum, s) => sum + s.total, 0)).toBe(checkupQuestions.length);
    expect(scores.every((s) => s.inPlace === 0 && s.total > 0)).toBe(true);
  });

  it("counts only yes as in place", () => {
    const backups = checkupQuestions.filter((q) => q.area === "Backups");
    const answers: Record<string, Answer> = { [backups[0].id]: "yes", [backups[1].id]: "unsure" };
    expect(areaScores(answers).find((s) => s.area === "Backups")).toEqual({ area: "Backups", inPlace: 1, total: backups.length });
    const allYes: Record<string, Answer> = Object.fromEntries(checkupQuestions.map((q) => [q.id, "yes"]));
    expect(areaScores(allYes).every((s) => s.inPlace === s.total)).toBe(true);
  });
});
