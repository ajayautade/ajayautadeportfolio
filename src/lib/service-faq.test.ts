import { describe, expect, it } from "vitest";
import { priceForService } from "./pricing";
import { serviceFaqs } from "./service-faq";
import { services } from "./services";

describe("serviceFaqs", () => {
  it("gives every service plain-text questions and answers", () => {
    for (const service of services) {
      const faqs = serviceFaqs(service);
      expect(faqs.length).toBeGreaterThanOrEqual(4);
      for (const faq of faqs) {
        expect(faq.q.trim()).not.toBe("");
        expect(faq.a).not.toMatch(/[<>]|undefined|NaN/);
      }
    }
  });

  it("quotes the published price for services that have one", () => {
    for (const service of services) {
      const price = priceForService(service.id);
      const [cost] = serviceFaqs(service);
      if (price) expect(cost.a).toContain(`$${price.amount}`);
    }
  });
});
