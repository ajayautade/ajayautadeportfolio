import { describe, expect, it } from "vitest";
import { legal, paymentProcessorNames, paymentProcessorUses } from "./legal";
import { paymentOptions } from "./payments";
import { site } from "./site";

describe("payment processors", () => {
  it("names every processor in policy sentences", () => {
    expect(paymentProcessorNames).toBe("Stripe and Razorpay");
    expect(paymentProcessorUses).toContain("Stripe (card payments from outside India)");
  });

  it("has a payment link slot for each processor, and nothing else", () => {
    expect(Object.keys(site.paidSessionPaymentLinks).sort()).toEqual(legal.paymentProcessors.map((p) => p.id).sort());
  });

  it("only uses https links", () => {
    for (const link of Object.values(site.paidSessionPaymentLinks)) {
      if (link) expect(link).toMatch(/^https:\/\//);
    }
  });
});

describe("paymentOptions", () => {
  it("is empty when no link is set", () => {
    expect(paymentOptions({ stripe: "", razorpay: " " })).toEqual([]);
  });

  it("shows only the processors that have a link, Stripe first", () => {
    const both = paymentOptions({ stripe: "https://buy.stripe.com/x", razorpay: "https://rzp.io/l/y" });
    expect(both.map((o) => o.id)).toEqual(["stripe", "razorpay"]);
    expect(both[0]).toMatchObject({ label: "Pay by card", href: "https://buy.stripe.com/x" });

    const onlyRazorpay = paymentOptions({ stripe: "", razorpay: "https://rzp.io/l/y" });
    expect(onlyRazorpay.map((o) => o.id)).toEqual(["razorpay"]);
  });
});
