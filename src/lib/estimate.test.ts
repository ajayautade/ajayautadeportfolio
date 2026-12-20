import { describe, expect, it } from "vitest";
import { buildEstimate, MAX_NOTE, NEED_ITEM_IDS, NEED_OPTIONS, PRICE_CAVEAT } from "@/lib/estimate";
import { formatUsd, priceItems, supportPlan, supportPriceLabel } from "@/lib/pricing";
import { MAX_CONTACT_SUMMARY } from "@/lib/share";

const price = (id: string) => priceItems.find((item) => item.id === id)!;

describe("estimate options", () => {
  it("maps every need to a published price item, the support plan or not sure", () => {
    for (const id of NEED_ITEM_IDS) expect(price(id)).toBeDefined();
    const values = NEED_OPTIONS.map((option) => option.value);
    expect(values).toEqual([...NEED_ITEM_IDS, supportPlan.id, "not-sure"]);
  });

  it("never offers the free call or the paid session as a need", () => {
    const values: string[] = NEED_OPTIONS.map((option) => option.value);
    expect(values).not.toContain("intro-call");
    expect(values).not.toContain("consultation");
  });
});

describe("buildEstimate", () => {
  it("returns the picked items in pricing.ts order with amounts from pricing.ts", () => {
    const result = buildEstimate({ needs: ["aws-foundation", "ci-cd-pipeline"] });
    expect(result.items.map((item) => item.id)).toEqual(
      priceItems.filter((item) => item.id === "aws-foundation" || item.id === "ci-cd-pipeline").map((item) => item.id),
    );
    expect(result.startingTotal).toBe(price("aws-foundation").amount + price("ci-cd-pipeline").amount);
    expect(result.support).toBe(false);
    expect(result.notSure).toBe(false);
  });

  it("keeps support out of the items and the total", () => {
    const result = buildEstimate({ needs: ["monitoring-stack", supportPlan.id] });
    expect(result.items.map((item) => item.id)).toEqual(["monitoring-stack"]);
    expect(result.support).toBe(true);
    expect(result.startingTotal).toBe(price("monitoring-stack").amount);
    expect(result.notes.join(" ")).toMatch(/no published price/);
  });

  it("treats not sure, or nothing picked, as a pointer to the free call", () => {
    expect(buildEstimate({ needs: ["not-sure"] })).toMatchObject({ items: [], notSure: true, startingTotal: 0 });
    expect(buildEstimate({ needs: [] }).notSure).toBe(true);
    expect(buildEstimate({ needs: [supportPlan.id] }).notSure).toBe(false);
    expect(buildEstimate({ needs: ["not-sure", "terraform-codebase"] }).items).toHaveLength(1);
  });

  it("never changes prices for where they run or how many services they have", () => {
    const base = buildEstimate({ needs: ["containerise-and-deploy", "terraform-codebase"] });
    for (const starting of ["none", "aws", "elsewhere"] as const) {
      for (const services of ["1", "2-3", "more"] as const) {
        const result = buildEstimate({ needs: ["containerise-and-deploy", "terraform-codebase"], starting, services });
        expect(result.items).toEqual(base.items);
        expect(result.startingTotal).toBe(base.startingTotal);
      }
    }
  });

  it("explains that the starting price covers one service", () => {
    const notes = buildEstimate({ needs: ["ci-cd-pipeline"], services: "more" }).notes.join(" ");
    expect(notes).toMatch(/cover one service or app\. More is scoped on the call/);
  });

  it("flags a review when nothing runs in the cloud yet", () => {
    const notes = buildEstimate({ needs: ["infrastructure-review"], starting: "none" }).notes.join(" ");
    expect(notes).toMatch(/already running/);
  });
});

describe("summary", () => {
  it("lists the answers, the matched items and the caveat", () => {
    const { summary } = buildEstimate({
      needs: ["aws-foundation", "ci-cd-pipeline", supportPlan.id],
      starting: "aws",
      services: "2-3",
    });
    expect(summary).toContain(`- ${price("aws-foundation").title} (from ${formatUsd(price("aws-foundation").amount)})`);
    expect(summary).toContain(`- ${supportPlan.title} (${supportPriceLabel().toLowerCase()})`);
    expect(summary).toContain("Where we are today: Running on AWS");
    expect(summary).toContain("Services or apps: 2 to 3");
    expect(summary).toContain(
      `Starting prices add up to ${formatUsd(price("aws-foundation").amount + price("ci-cd-pipeline").amount)}.`,
    );
    expect(summary).toContain(PRICE_CAVEAT);
    expect(summary).not.toContain("—");
  });

  it("does not show a total for a single item", () => {
    const { summary } = buildEstimate({ needs: ["monitoring-stack"] });
    expect(summary).not.toContain("add up to");
    expect(summary).toContain(PRICE_CAVEAT);
  });

  it("says not sure and leaves out the caveat when no price is shown", () => {
    const { summary } = buildEstimate({ needs: ["not-sure"] });
    expect(summary).toContain("- Not sure yet");
    expect(summary).not.toContain(PRICE_CAVEAT);
  });

  it("adds the note last and stays within the contact form limit", () => {
    const { summary } = buildEstimate({ needs: ["aws-foundation"], note: "  We use Postgres.  " });
    expect(summary.endsWith("Anything else:\nWe use Postgres.")).toBe(true);

    const long = buildEstimate({ needs: [...NEED_ITEM_IDS, supportPlan.id, "not-sure"], note: "x".repeat(5000) });
    expect(long.summary.length).toBeLessThanOrEqual(MAX_CONTACT_SUMMARY);
    expect(long.summary.split("Anything else:\n")[1].length).toBeLessThanOrEqual(MAX_NOTE);
    expect(long.summary).toContain(PRICE_CAVEAT);
  });
});
