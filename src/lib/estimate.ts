/**
 * The "rough price" estimator on /estimate. Pure, so it can be tested without the UI.
 *
 * It only ever reads prices from pricing.ts and never adds to them: the answers about where
 * someone runs today and how many services they have change the explanatory text, not the
 * numbers. A sum of starting prices is a starting point, never a quote.
 */
import { formatUsd, priceItems, priceLabel, supportPlan, supportPriceLabel, type PriceItem } from "@/lib/pricing";
import { MAX_CONTACT_SUMMARY, truncate } from "@/lib/share";

/** Price items a visitor can pick, by id from pricing.ts, in the order they are asked. */
export const NEED_ITEM_IDS = [
  "aws-foundation",
  "ci-cd-pipeline",
  "containerise-and-deploy",
  "terraform-codebase",
  "monitoring-stack",
  "infrastructure-review",
] as const;

export type NeedItemId = (typeof NEED_ITEM_IDS)[number];
export type Need = NeedItemId | typeof supportPlan.id | "not-sure";

export const NEED_OPTIONS: { value: Need; label: string; hint: string }[] = [
  { value: "aws-foundation", label: "Set up AWS", hint: "Network, compute and access for one environment" },
  { value: "ci-cd-pipeline", label: "A CI/CD pipeline", hint: "Build, test and deploy on every change" },
  {
    value: "containerise-and-deploy",
    label: "Containerise and deploy to Kubernetes",
    hint: "Docker, Compose and Kubernetes for a service",
  },
  { value: "terraform-codebase", label: "Infrastructure in Terraform", hint: "Your setup written as code" },
  { value: "monitoring-stack", label: "Monitoring and alerts", hint: "Prometheus and Grafana for an application" },
  { value: "infrastructure-review", label: "A review of what I run, and its cost", hint: "Written findings for one AWS account" },
  { value: supportPlan.id, label: "Ongoing support", hint: "Help each month after a project, or for what you already run" },
  { value: "not-sure", label: "Not sure yet", hint: "Talk it through first" },
];

export type Starting = "none" | "aws" | "elsewhere";

export const STARTING_OPTIONS: { value: Starting; label: string }[] = [
  { value: "none", label: "Nothing in the cloud yet" },
  { value: "aws", label: "Running on AWS" },
  { value: "elsewhere", label: "Running somewhere else" },
];

export type ServiceCount = "1" | "2-3" | "more";

export const SERVICE_COUNT_OPTIONS: { value: ServiceCount; label: string }[] = [
  { value: "1", label: "1" },
  { value: "2-3", label: "2 to 3" },
  { value: "more", label: "More than 3" },
];

/** Longest "anything else" note we accept. */
export const MAX_NOTE = 600;

export interface EstimateAnswers {
  needs: Need[];
  starting?: Starting;
  services?: ServiceCount;
  note?: string;
}

export interface Estimate {
  /** Matching price items from pricing.ts, in the order they are listed there. */
  items: PriceItem[];
  /** Monthly support was picked. It has no published price, so it never counts towards the total. */
  support: boolean;
  /** "Not sure yet" was picked, or nothing else was: point to the free call and the checkup. */
  notSure: boolean;
  /** The starting prices of the matched items added up. Not a quote. 0 when there are no items. */
  startingTotal: number;
  /** Plain sentences that explain the answers. They never change a price. */
  notes: string[];
  /** Plain-text summary for the contact form, within MAX_CONTACT_SUMMARY characters. */
  summary: string;
}

/** The caveat shown beside any price on the page and repeated in the summary. */
export const PRICE_CAVEAT =
  "These are starting prices, not a quote. The final price is fixed in a written scope after a call, before you pay anything.";

const isNeedItemId = (need: Need): need is NeedItemId => (NEED_ITEM_IDS as readonly string[]).includes(need);

const optionLabel = <T extends string>(options: { value: T; label: string }[], value: T | undefined) =>
  options.find((option) => option.value === value)?.label;

export function buildEstimate(answers: EstimateAnswers): Estimate {
  const picked = new Set(answers.needs);
  const items = priceItems.filter((item) => isNeedItemId(item.id as Need) && picked.has(item.id as Need));
  const support = picked.has(supportPlan.id);
  const notSure = picked.has("not-sure") || (items.length === 0 && !support);
  const startingTotal = items.reduce((sum, item) => sum + item.amount, 0);

  const notes: string[] = [];
  const has = (id: NeedItemId) => picked.has(id);

  if (answers.starting === "none") {
    notes.push(
      "With nothing in the cloud yet, the AWS foundation is usually where a project starts, because the other work needs somewhere to run.",
    );
    if (has("infrastructure-review")) {
      notes.push("A review looks at an AWS account that is already running, so it may not be the right first step for you.");
    }
  } else if (answers.starting === "aws") {
    notes.push(
      has("terraform-codebase") || has("aws-foundation")
        ? "You already run on AWS, so the work builds on your account as it is. Existing resources can be brought into Terraform where practical."
        : "You already run on AWS, so the work builds on your account as it is.",
    );
  } else if (answers.starting === "elsewhere") {
    notes.push(
      "The AWS foundation and the review are written for AWS. If you plan to move from another provider, the move itself is scoped on the call.",
    );
  }

  if (answers.services && items.length > 0) {
    notes.push(
      answers.services === "1"
        ? "The starting prices cover one service or app, which matches what you described."
        : "The starting prices cover one service or app. More is scoped on the call.",
    );
  }

  if (support) {
    notes.push("Monthly support has no published price. It is agreed after a call and written into a scope.");
  }

  return { items, support, notSure, startingTotal, notes, summary: buildSummary(answers, items, support, startingTotal) };
}

function buildSummary(answers: EstimateAnswers, items: PriceItem[], support: boolean, startingTotal: number): string {
  const needs = items.map((item) => `- ${item.title} (${priceLabel(item).toLowerCase()})`);
  if (support) needs.push(`- ${supportPlan.title} (${supportPriceLabel().toLowerCase()})`);
  if (answers.needs.includes("not-sure") || needs.length === 0) needs.push("- Not sure yet");

  const context: string[] = [];
  const starting = optionLabel(STARTING_OPTIONS, answers.starting);
  if (starting) context.push(`Where we are today: ${starting}`);
  const services = optionLabel(SERVICE_COUNT_OPTIONS, answers.services);
  if (services) context.push(`Services or apps: ${services}`);

  const prices: string[] = [];
  if (items.length > 1) prices.push(`Starting prices add up to ${formatUsd(startingTotal)}.`);
  if (items.length > 0 || support) prices.push(PRICE_CAVEAT);

  const head = [["Rough price from the estimate page.", "What I need:", ...needs], context, prices]
    .map((block) => block.join("\n"))
    .filter(Boolean)
    .join("\n\n");

  const note = (answers.note ?? "").trim().slice(0, MAX_NOTE);
  if (!note) return truncate(head, MAX_CONTACT_SUMMARY);
  const prefix = `${head}\n\nAnything else:\n`;
  const room = MAX_CONTACT_SUMMARY - prefix.length;
  return room > 20 ? `${prefix}${truncate(note, room)}` : truncate(head, MAX_CONTACT_SUMMARY);
}
