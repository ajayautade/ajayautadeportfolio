/**
 * Published prices. These are offers, not results: nothing here promises an outcome.
 * "from" prices are the starting point for the scope described; the final amount is
 * fixed in a written scope before any payment is taken.
 */
export interface PriceItem {
  id: string;
  title: string;
  /** Amount in whole US dollars. */
  amount: number;
  /**
   * Optional price in whole Indian rupees for clients in India, set by the owner (not converted
   * automatically, so it doesn't drift with the exchange rate). Shown beside the dollar price when set.
   */
  amountInr?: number;
  /** True when the amount is a starting price that depends on scope. */
  from: boolean;
  /** What the price covers, in one or two sentences. */
  covers: string;
  /** Matching entry in src/lib/services.ts, if there is one. */
  serviceId?: string;
}

export const currency = "USD";

export const priceItems: PriceItem[] = [
  {
    id: "intro-call",
    title: "Intro call, 30 minutes",
    amount: 0,
    from: false,
    covers:
      "A free video call to hear what you run and what is bothering you, and to see whether I can help. No preparation needed and no obligation.",
  },
  {
    id: "consultation",
    title: "Working session, 60 minutes",
    amount: 49,
    amountInr: 1999,
    from: false,
    covers:
      "A paid video call where we work through one problem in detail: I look at your setup with you and say what I would do first. You get a short written summary by email afterwards.",
  },
  {
    id: "infrastructure-review",
    title: "Infrastructure and cost review",
    amount: 299,
    amountInr: 9999,
    from: true,
    covers:
      "Read-only review of one AWS account or environment, with a written list of findings ordered by impact and effort.",
    serviceId: "cloud-optimization-reliability",
  },
  {
    id: "ci-cd-pipeline",
    title: "CI/CD pipeline",
    amount: 399,
    amountInr: 14999,
    from: true,
    covers:
      "Build, test, scan and deploy pipeline for one repository and one environment, in GitHub Actions or Jenkins, with a documented release flow.",
    serviceId: "ci-cd-automation",
  },
  {
    id: "monitoring-stack",
    title: "Monitoring stack",
    amount: 399,
    amountInr: 14999,
    from: true,
    covers:
      "Prometheus and Grafana for one application: metrics scraping, one dashboard per service, and alert rules stored as code.",
    serviceId: "monitoring-observability",
  },
  {
    id: "containerise-and-deploy",
    title: "Containerise and deploy to Kubernetes",
    amount: 499,
    amountInr: 19999,
    from: true,
    covers:
      "Dockerfile, local Compose setup and Kubernetes manifests or a Helm chart for one service, with health probes and resource requests.",
    serviceId: "docker-kubernetes",
  },
  {
    id: "terraform-codebase",
    title: "Terraform codebase",
    amount: 499,
    amountInr: 19999,
    from: true,
    covers:
      "Terraform modules, remote state and a plan-and-apply workflow for one environment, including importing existing resources where practical.",
    serviceId: "infrastructure-as-code",
  },
  {
    id: "aws-foundation",
    title: "AWS foundation",
    amount: 599,
    amountInr: 24999,
    from: true,
    covers:
      "VPC, subnets, security groups, compute and IAM roles for one environment, defined in Terraform in a repository you own, with a diagram and README.",
    serviceId: "aws-cloud-infrastructure",
  },
];

/**
 * Ongoing work, billed monthly. Kept out of priceItems because its price is per month, not per project:
 * it has its own row on the Pricing page and a monthly Offer in the price structured data.
 */
export const supportPlan = {
  id: "monthly-support",
  title: "Monthly support",
  /** Starting monthly price in whole US dollars. */
  amount: 299,
  /** Starting monthly price in whole Indian rupees for clients in India, set by the owner. */
  amountInr: 14999,
  covers:
    "Ongoing help after a project, or for infrastructure you already run: upgrades and patching, pipeline and alert fixes, and small changes, within a number of hours agreed each month. The monthly price depends on those hours and is written into a scope like any other work.",
} as const;

/** 14999 → "₹14,999", grouped the Indian way. */
export const formatRupees = (amount: number) => (amount === 0 ? "Free" : `₹${amount.toLocaleString("en-IN")}`);

/** True once any price has a rupee amount; the Pricing page then mentions rupee prices. */
export const hasRupeePrices = () => priceItems.some((item) => item.amountInr !== undefined);

/** 199 → "$199" */
export const formatUsd = (amount: number) => (amount === 0 ? "Free" : `$${amount.toLocaleString("en-US")}`);
export const formatPrice = formatUsd;
export const formatInr = formatUsd;

export const priceLabel = (item: PriceItem) => `${item.from ? "From " : ""}${formatPrice(item.amount)}`;

/** "From $299 a month" */
export const supportPriceLabel = () => `From ${formatUsd(supportPlan.amount)} a month`;

export const priceForService = (serviceId: string) => priceItems.find((item) => item.serviceId === serviceId);
