import { legal, type PaymentProcessorId } from "./legal";
import { site } from "./site";

export interface PaymentOption {
  id: PaymentProcessorId;
  /** Button text on the Pricing page. */
  label: string;
  /** One line under the button saying who it is for. */
  note: string;
  href: string;
}

const labels: Record<PaymentProcessorId, { label: string; note: string }> = {
  stripe: { label: "Pay by card", note: "Outside India, in USD, via Stripe" },
  razorpay: { label: "Pay in India", note: "UPI or Indian card, in INR, via Razorpay" },
};

/** Ways to pay for the 60-minute session, in the order of legal.paymentProcessors. Only links that are set. */
export function paymentOptions(links: Record<PaymentProcessorId, string> = site.paidSessionPaymentLinks): PaymentOption[] {
  return legal.paymentProcessors
    .filter((p) => links[p.id].trim() !== "")
    .map((p) => ({ id: p.id, href: links[p.id].trim(), ...labels[p.id] }));
}
