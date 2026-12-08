import { describe, expect, it } from "vitest";
import { legal } from "./legal";
import { pricingFaqs } from "./pricing-faq";

const all = pricingFaqs.map((faq) => faq.a).join(" ");

describe("pricing FAQ", () => {
  it("uses the terms from legal.ts", () => {
    expect(all).toContain(`${legal.advancePercent}% in advance`);
    expect(all).toContain(`${100 - legal.advancePercent}% at handover`);
    expect(all).toContain(`${legal.consultationNoticeHours} hours`);
    expect(all).toContain(legal.refundWorkingDays);
  });

  it("names every payment processor", () => {
    for (const p of legal.paymentProcessors) expect(all).toContain(p.name);
  });

  it("has unique questions and plain-text answers", () => {
    expect(new Set(pricingFaqs.map((faq) => faq.q)).size).toBe(pricingFaqs.length);
    for (const faq of pricingFaqs) expect(faq.a).not.toMatch(/[<>]/);
  });
});
