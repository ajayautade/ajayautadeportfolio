import { describe, expect, it } from "vitest";
import { employerFacts, getHireRole, hireFaqs, hireRoleForService, hireRoles, startingPrice, type HireRole } from "./hire";
import { getPost } from "./posts";
import { getProject } from "./projects";
import { getService, services } from "./services";
import { getTool } from "./tools";

/** Everything a visitor reads on one hire page, without shared template text. */
const textOf = (role: HireRole) =>
  [
    role.heading, role.lead, role.summary, role.signs.title, ...role.signs.items, role.start.title,
    ...role.start.steps.flatMap((s) => [s.title, s.text]), role.compare.title, role.compare.intro,
    ...role.compare.rows.flat(), role.notFor.title, ...role.notFor.items, ...role.projects.map((p) => p.shows),
    ...role.faqs.flatMap((f) => [f.q, f.a]),
  ].join(" . ");

const shingles = (text: string, size = 5) => {
  const words = text.toLowerCase().match(/[a-z0-9₹$]+/g) ?? [];
  return new Set(words.slice(0, words.length - size + 1).map((_, i) => words.slice(i, i + size).join(" ")));
};

describe("hire pages", () => {
  it("fit in search results and are unique", () => {
    for (const key of ["id", "heading", "seoTitle", "seoDescription", "lead"] as const)
      expect(new Set(hireRoles.map((r) => r[key])).size, key).toBe(hireRoles.length);
    for (const role of hireRoles) {
      expect(role.seoTitle.length, role.seoTitle).toBeLessThanOrEqual(60);
      expect(role.seoDescription.length, role.id).toBeLessThanOrEqual(160);
      expect(role.seoDescription.length, role.id).toBeGreaterThan(110);
    }
  });

  it("don't repeat each other: near-copies for similar searches are doorway pages", () => {
    hireRoles.forEach((a, i) =>
      hireRoles.slice(i + 1).forEach((b) => {
        const [x, y] = [shingles(textOf(a)), shingles(textOf(b))];
        const shared = [...x].filter((s) => y.has(s)).length / Math.min(x.size, y.size);
        expect(shared, `${a.id} and ${b.id} share ${(shared * 100).toFixed(1)}% of their text`).toBeLessThan(0.1);
      }),
    );
  });

  it("link only to things that exist, with a price for every service", () => {
    for (const role of hireRoles) {
      role.projects.forEach((p) => expect(getProject(p.slug), p.slug).toBeDefined());
      role.tools.forEach((slug) => expect(getTool(slug), slug).toBeDefined());
      role.posts.forEach((slug) => expect(getPost(slug), slug).toBeDefined());
      role.services.forEach((id) => {
        expect(getService(id), id).toBeDefined();
        expect(startingPrice(id, role.rupees)).toMatch(role.rupees ? /^₹/ : /^\$/);
      });
      role.compare.rows.forEach((row) => expect(row.length).toBe(role.compare.head.length));
    }
  });

  it("match every service to a hire page", () => {
    services.forEach((service) => expect(hireRoleForService(service.id), service.id).toBeDefined());
    expect(getHireRole("nobody")).toBeUndefined();
  });

  it("make no claims about past employment, experience or results", () => {
    const all = [...hireRoles.map(textOf), ...employerFacts.map((f) => f.text), ...hireFaqs.map((f) => f.a)].join(" ");
    expect(all).not.toMatch(/\bintern(ship)?\b|years? of experience|\d+\+? (clients|companies|customers)|\d+% (faster|cheaper|less)|guarantee[sd]? (that|a )/i);
    expect(all).not.toMatch(/undefined|NaN|Free\b(?! )/);
  });
});

describe("service pages", () => {
  it("have unique headings and descriptions that fit in search results", () => {
    expect(new Set(services.map((s) => s.heading)).size).toBe(services.length);
    services.forEach((s) => expect(s.seoDescription.length, s.id).toBeLessThanOrEqual(160));
  });
});
