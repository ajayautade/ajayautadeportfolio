import type { Metadata } from "next";
import Link from "next/link";
import ToolShell from "@/components/tools/ToolShell";
import ErrorBudgetCalculator from "@/components/tools/ErrorBudgetCalculator";
import { site } from "@/lib/site";
import { downtimeText, targetPath, UPTIME_TARGETS } from "@/lib/uptime-targets";

const title = "SLA Uptime and Error Budget Calculator: Downtime per Month";
const description =
  "Free SLA uptime calculator and error budget calculator: see how much downtime 99.9%, 99.95% or 99.99% allows per day, week, month and year, turn downtime back into uptime, see how much budget your incidents have used, the burn-rate alert thresholds for your SLO, and the combined availability of services that depend on each other.";
const path = "/tools/uptime-error-budget-calculator";

export const metadata: Metadata = {
  title,
  description,
  alternates: { canonical: path },
  openGraph: { title: `${title} | ${site.name}`, description, url: path },
};

export default function ErrorBudgetPage() {
  return (
    <ToolShell
      slug="uptime-error-budget-calculator"
      lead="Turn an availability target into allowed downtime and downtime back into uptime, see how much of this window's error budget your incidents have used and when to alert on it, and work out the availability of a chain of services."
      description={description}
      notesHeading="Uptime targets and error budgets"
      notes={[
        {
          title: "How much downtime does 99.9% allow?",
          body: (
            <>
              43 minutes 12 seconds in a 30-day month, 10 minutes 4.8 seconds in a week, and 8 hours 45 minutes 36
              seconds in a 365-day year. Each extra nine divides the allowed downtime by ten: 99.99% allows 4 minutes 19.2
              seconds a month.
            </>
          ),
        },
        {
          title: "What the number of nines means",
          body: (
            <>
              Count the nines in the target: 99.9% is three nines, 99.999% is five. A target such as 99.95% sits between
              three and four, which is why it is sometimes called &quot;three and a half nines&quot;.
            </>
          ),
        },
        {
          title: "SLA, SLO and error budget",
          body: (
            <>
              An SLO is the target you set for yourself; an SLA is a promise to customers, usually with credits attached, and
              is normally set looser than the SLO. The error budget is the downtime the SLO allows. While budget is left,
              you can ship and take risks; once it is spent, reliability work comes first.
            </>
          ),
        },
        {
          title: "Which month length",
          body: (
            <>
              This calculator uses a 30-day month, a 91.25-day quarter and a 365-day year. Many uptime tables use the
              average month instead, 365.25 ÷ 12 = 30.44 days, which allows 43 minutes 49.8 seconds at 99.9%; it has its
              own row. Rolling windows of 28 or 30 days are common for SLOs because every window is the same length; the
              28- and 31-day figures are shown under the monthly row.
            </>
          ),
        },
        {
          title: "Burn rate",
          body: (
            <>
              Burn rate compares how fast you are spending the budget with how fast you are allowed to. At 1 you use exactly
              the whole budget by the end of the window; at 2 it runs out halfway through. The{" "}
              <a href="https://sre.google/workbook/alerting-on-slos/" target="_blank" rel="noopener noreferrer">
                Google SRE workbook
              </a>{" "}
              suggests alerting on burn rate over more than one time window, for example paging when the rate over the last
              hour passes 14.4, which spends 2% of a 30-day budget in that hour. Its recommended set pages at 14.4 (1 hour,
              checked against 5 minutes) and 6 (6 hours against 30 minutes) and opens a ticket at 1 (3 days against 6
              hours). The alert threshold is the burn rate times the allowed error rate: at 99.9%, 14.4 × 0.1% = 1.44% of
              requests failing.
            </>
          ),
        },
        {
          title: "Why the combined number is lower",
          body: (
            <>
              When a request needs every component, their availabilities multiply, so three components at 99.9% give about
              99.7%. Redundant copies work the other way: a request fails only if every copy is down at once. That only
              holds if the copies fail independently, which shared zones, deploys and dependencies often break.
            </>
          ),
        },
        {
          title: "Measuring it",
          body: (
            <>
              An error budget is only as good as the measurement behind it. My{" "}
              <Link href="/blog/prometheus-grafana-docker-compose-alerts">Prometheus and Grafana alerting setup</Link>{" "}
              shows the error-rate and latency alerts I start from, and{" "}
              <Link href="/services/monitoring-observability">monitoring and observability</Link> is the service where I set
              up SLOs and alerts for a team.
            </>
          ),
        },
      ]}
    >
      <ErrorBudgetCalculator />
      <nav aria-labelledby="common-targets-heading" className="mt-16 border-t border-border pt-12">
        <h2 id="common-targets-heading" className="type-eyebrow text-text-tertiary">
          Common targets
        </h2>
        <ul className="mt-4 grid border-t border-text-primary sm:grid-cols-2 sm:gap-x-10 lg:grid-cols-3">
          {UPTIME_TARGETS.map((value) => (
            <li key={value} className="border-b border-border">
              <Link href={targetPath(value)} className="group flex items-baseline justify-between gap-4 py-3">
                <span className="type-card-title text-text-primary transition-colors group-hover:text-primary">{value}% uptime</span>
                <span className="font-mono text-sm text-text-secondary">{downtimeText(value, "month")} / 30 days</span>
              </Link>
            </li>
          ))}
        </ul>
      </nav>
    </ToolShell>
  );
}
