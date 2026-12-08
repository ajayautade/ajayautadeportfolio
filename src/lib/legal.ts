/**
 * Facts the policy pages share. Pricing, Terms, Refund and Delivery all read from
 * here so they cannot disagree with each other.
 */
export const legal = {
  /** ISO date the policies were last changed. Shown on every policy page. */
  updated: "2026-12-08",
  /** Share of a project fee paid before work starts. */
  advancePercent: 50,
  /** Notice needed to cancel or move a consultation call for a full refund. */
  consultationNoticeHours: 24,
  /** How long an approved refund takes to reach the original payment method (card refunds through Stripe take up to 10). */
  refundWorkingDays: "5 to 10 working days",
  /** How quickly a refund or cancellation request gets a reply. */
  replyWorkingDays: "2 working days",
  governingLaw: "India",
  jurisdiction: "Chhatrapati Sambhajinagar, Maharashtra",
  /**
   * Who takes payments, and for whom. The id matches a key of site.paidSessionPaymentLinks.
   * Stripe in India takes international card payments only (no UPI), so Indian clients pay through Razorpay.
   */
  paymentProcessors: [
    { id: "stripe", name: "Stripe", use: "card payments from outside India", privacyUrl: "https://stripe.com/privacy" },
    { id: "razorpay", name: "Razorpay", use: "payments from India, including UPI", privacyUrl: "https://razorpay.com/privacy/" },
  ],
} as const;

export type PaymentProcessorId = (typeof legal.paymentProcessors)[number]["id"];

/** "Stripe and Razorpay": for sentences that name every payment processor. */
export const paymentProcessorNames = new Intl.ListFormat("en", { type: "conjunction" }).format(
  legal.paymentProcessors.map((p) => p.name),
);

/** "Stripe (card payments from outside India) and Razorpay (payments from India, including UPI)" */
export const paymentProcessorUses = new Intl.ListFormat("en", { type: "conjunction" }).format(
  legal.paymentProcessors.map((p) => `${p.name} (${p.use})`),
);
