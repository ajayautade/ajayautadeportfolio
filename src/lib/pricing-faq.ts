import type { Faq } from "./faq";
import { legal, paymentProcessorUses } from "./legal";
import { currency } from "./pricing";

/**
 * Questions about paying, shown on the Pricing page with FAQPage structured data and in llms-full.txt.
 * Every term comes from legal.ts or pricing.ts, so these answers can't drift from the policy pages.
 * Plain text only: the structured data must match what the reader sees.
 */
export const pricingFaqs: Faq[] = [
  {
    q: "How does payment work?",
    a: `The intro call is free. A working session is paid in full when you book it. A project is paid ${legal.advancePercent}% in advance, after you accept the written scope, and ${100 - legal.advancePercent}% at handover.`,
  },
  {
    q: "Can I pay from outside India?",
    a: `Yes. Payments are processed by ${paymentProcessorUses}. Card details are entered on the provider's own payment page and never reach this site or me.`,
  },
  {
    q: "Which currency am I charged in?",
    a: `Prices are set in US Dollars (${currency}), and card payments from outside India are charged in ${currency}. Your bank converts that to your own currency and may add a conversion fee. Payments made in India are charged in Indian Rupees (INR), at the amount shown on the payment page.`,
  },
  {
    q: "What does a “from” price mean?",
    a: "It is the starting price for the scope described. I send a written scope with the final amount before you pay anything, so the number never changes after you agree to it.",
  },
  {
    q: "What is not included in the price?",
    a: "Your cloud provider bill, domains and third-party licences. Those are billed to you directly by the provider.",
  },
  {
    q: "What if I need to cancel or move a session or project?",
    a: `A working session can be cancelled or moved up to ${legal.consultationNoticeHours} hours before it starts for a full refund. A project advance is refunded in full if you cancel before work starts. Approved refunds reach your original payment method within ${legal.refundWorkingDays}.`,
  },
];
