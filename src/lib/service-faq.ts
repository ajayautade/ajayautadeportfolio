import type { Faq } from "./faq";
import { legal } from "./legal";
import { formatRupees, formatUsd, priceForService } from "./pricing";
import type { Service } from "./services";
import { site } from "./site";

const sentenceList = (items: readonly string[]) =>
  items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`;

/**
 * Questions a buyer asks before hiring for one service, shown on its page with FAQPage structured data.
 * Every answer is built from services.ts, pricing.ts, legal.ts and site.ts, so it can't promise more
 * than the rest of the site does: no timelines, savings or outcomes. Plain text only.
 */
export function serviceFaqs(service: Service): Faq[] {
  const price = priceForService(service.id);
  return [
    {
      q: `How much does ${service.title} work cost?`,
      a: price
        ? `${price.from ? "It starts from" : "It costs"} ${formatUsd(price.amount)} (USD)${price.amountInr !== undefined ? `, or ${formatRupees(price.amountInr)} for clients in India,` : ""} for this scope. ${price.covers} I send a written scope with the final price before you pay anything, and it does not change after you accept it.`
        : "It is quoted after a free 30-minute intro call. I send a written scope with the final price before you pay anything, and it does not change after you accept it.",
    },
    {
      q: "What do I get at the end?",
      a: `${service.deliverables.map((item) => `${item}.`).join(" ")} Everything is handed over with a walkthrough.`,
    },
    {
      q: "Which tools do you use?",
      a: `${sentenceList(service.tools)}. If you already use something else, we talk about it on the intro call.`,
    },
    {
      q: "How does payment work?",
      a: `The intro call is free. A project is paid ${legal.advancePercent}% in advance, after you accept the written scope, and ${100 - legal.advancePercent}% at handover.`,
    },
    {
      q: "How do we start?",
      a: `Book the free 30-minute intro call, or send a message from the contact page. I reply within ${site.replyTime}.`,
    },
  ];
}
