import type { Metadata } from "next";
import Link from "next/link";
import ToolShell from "@/components/tools/ToolShell";
import ActionsCostCalculator from "@/components/tools/ActionsCostCalculator";
import { site } from "@/lib/site";
import type { Faq } from "@/lib/faq";

const title = "GitHub Actions Cost Calculator by Runner";
const description =
  "Free GitHub Actions cost calculator: monthly cost by job and runner after the usage your plan includes, with the price of rounding up to whole minutes.";
const path = "/tools/github-actions-cost-calculator";

export const metadata: Metadata = {
  title,
  description,
  alternates: { canonical: path },
  openGraph: { title: `${title} | ${site.name}`, description, url: path },
};

const faqs: Faq[] = [
  {
    q: "How many free GitHub Actions minutes do I get?",
    a: "For private repositories, the Free plan includes $12 of compute a month, which is 2,000 minutes on a standard Linux runner. Pro and Team include $18, or 3,000 minutes, and Enterprise Cloud $300, or 50,000. Costlier runners use it up faster. Standard runners are free in public repositories.",
  },
  {
    q: "How much does a GitHub Actions minute cost?",
    a: "$0.006 on a standard 2-core Linux runner, $0.005 on the arm64 one and $0.002 on the single-core ubuntu-slim runner. Windows is $0.010 and macOS $0.062. Larger runners cost more, and every job is rounded up to a whole minute.",
  },
  {
    q: "Are self-hosted runners free?",
    a: "GitHub does not charge for minutes on self-hosted runners at these rates. You pay for the machine, its updates and its security instead. Do not use them for public repositories, where a pull request from a stranger could run code on your machine.",
  },
  {
    q: "Why is my bill higher than the minutes I see in the logs?",
    a: "Each job is rounded up on its own, so a matrix of twenty 10-second jobs is billed as 20 minutes, not about 3. Artifact storage and cache above 10 GB per repository are charged separately, and re-runs count again.",
  },
];

const ext = { target: "_blank", rel: "noopener noreferrer" } as const;

export default function ActionsCostCalculatorPage() {
  return (
    <ToolShell
      slug="github-actions-cost-calculator"
      lead="Add your jobs to see the monthly bill after the usage your plan includes, and which change would save the most."
      description={description}
      notesHeading="How GitHub bills Actions"
      faqs={faqs}
      notes={[
        {
          title: "Every job rounds up",
          body: (
            <>
              A job that takes 10 seconds is billed as a minute. Many short jobs can cost several times the time they really take, so
              joining a few quick checks into one job is often the easiest saving. The calculator shows how much of your total is
              only rounding.
            </>
          ),
        },
        {
          title: "The runner is a multiplier",
          body: (
            <>
              One macOS minute costs about as much as ten standard Linux minutes. Run what you can on Linux, and keep macOS for the build
              and signing steps that need it. The arm64 Linux runner is a little cheaper than x64 if your images support it.
            </>
          ),
        },
        {
          title: "The one-core runner",
          body: (
            <>
              <code>ubuntu-slim</code> costs a third of the standard Linux rate and stops a job after 15 minutes. It suits linting,
              labelling and small scripts. It runs your job in an unprivileged container, so check anything that needs Docker.
            </>
          ),
        },
        {
          title: "What the included amount covers",
          body: (
            <>
              It is an amount of money, not minutes, and it resets each month. Larger runners can use it only on Team and Enterprise
              plans, and they are billed in public repositories too.
            </>
          ),
        },
        {
          title: "Cut runs, not only minutes",
          body: (
            <>
              Cancel superseded runs with <code>concurrency</code>, skip docs-only changes with <code>paths-ignore</code>, and set{" "}
              <code>timeout-minutes</code> so a stuck job does not run for six hours. The{" "}
              <Link href="/tools/github-actions-workflow-checker">workflow checker</Link> finds jobs with no timeout.
            </>
          ),
        },
        {
          title: "Where the prices come from",
          body: (
            <>
              GitHub&rsquo;s{" "}
              <a href="https://docs.github.com/en/billing/reference/actions-runner-pricing" {...ext}>runner pricing</a> and{" "}
              <a href="https://docs.github.com/en/billing/concepts/product-billing/github-actions" {...ext}>billing</a> pages, read on December
              23, 2026. US dollars, before tax and any discount in your contract.
            </>
          ),
        },
      ]}
    >
      <ActionsCostCalculator />
    </ToolShell>
  );
}
