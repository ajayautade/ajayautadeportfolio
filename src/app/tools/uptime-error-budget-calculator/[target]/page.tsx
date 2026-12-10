import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowRight } from "lucide-react";
import SiteHeader from "@/components/site/SiteHeader";
import SiteFooter from "@/components/site/SiteFooter";
import PageHero from "@/components/site/PageHero";
import CtaBand from "@/components/site/CtaBand";
import FaqSection from "@/components/site/FaqSection";
import { formatDuration, formatPercent, monthlyDowntime } from "@/lib/error-budget";
import type { Faq } from "@/lib/faq";
import { site } from "@/lib/site";
import { getTool, toolPath } from "@/lib/tools";
import {
  BURN_WINDOW_DAYS,
  burnRows,
  CALCULATOR_SLUG,
  calculatorHref,
  chainAvailability,
  downtimeRatio,
  downtimeRows,
  downtimeText,
  fractionWord,
  neighbours,
  ninesLabel,
  parsedTarget,
  percentOf,
  TARGET_GUIDANCE,
  targetFromSlug,
  targetPath,
  targetSlug,
  UPTIME_TARGETS,
  windowLabel,
} from "@/lib/uptime-targets";

type Params = { params: Promise<{ target: string }> };

export const dynamicParams = false;

export function generateStaticParams() {
  return UPTIME_TARGETS.map((value) => ({ target: targetSlug(value) }));
}

const pageTitle = (value: string) => `${value}% uptime: allowed downtime per day, week, month and year`;

const pageDescription = (value: string) =>
  `${value}% uptime allows ${downtimeText(value, "day")} of downtime per day, ${downtimeText(value, "week")} per week, ${downtimeText(
    value,
    "month",
  )} per 30-day month and ${downtimeText(value, "year")} per year, plus 28- and 31-day months, quarters and burn-rate alert thresholds.`;

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const { target } = await params;
  const value = targetFromSlug(target);
  if (!value) return {};
  const title = pageTitle(value);
  const description = pageDescription(value);
  const path = targetPath(value);
  return {
    title,
    description,
    alternates: { canonical: path },
    openGraph: { title: `${title} | ${site.name}`, description, url: path },
  };
}

function faqsFor(value: string): Faq[] {
  const [page, slowPage, ticket] = burnRows(value);
  return [
    {
      q: `How much downtime does ${value}% uptime allow per month?`,
      a: `${downtimeText(value, "month")} in a 30-day month and ${downtimeText(value, "avg-month")} in an average month of 30.44 days (365.25 ÷ 12). A 28-day window allows ${downtimeText(
        value,
        "28d",
      )} and a 31-day month ${downtimeText(value, "31d")}.`,
    },
    {
      q: `How much downtime does ${value}% uptime allow per year?`,
      a: `${downtimeText(value, "year")} in a 365-day year, ${downtimeText(value, "quarter")} per 91.25-day quarter, ${downtimeText(
        value,
        "week",
      )} per week and ${downtimeText(value, "day")} per day.`,
    },
    {
      q: `At what error rate should a ${value}% SLO page someone?`,
      a: `With the Google SRE workbook's multiwindow burn-rate alerts and a ${BURN_WINDOW_DAYS}-day window: page when more than ${percentOf(
        page.errorRate,
      )} of requests fail over both the last ${windowLabel(page.longSeconds)} and the last ${windowLabel(page.shortSeconds)} (burn rate ${
        page.burnRate
      }), or more than ${percentOf(slowPage.errorRate)} over ${windowLabel(slowPage.longSeconds)} and ${windowLabel(
        slowPage.shortSeconds,
      )} (burn rate ${slowPage.burnRate}). Open a ticket above ${percentOf(ticket.errorRate)} over ${windowLabel(
        ticket.longSeconds,
      )} and ${windowLabel(ticket.shortSeconds)}.`,
    },
    {
      q: `How many nines is ${value}%?`,
      a: `${value}% is ${ninesLabel(value)}: the share of time allowed down is ${percentOf(parsedTarget(value).unavailable)}, and the number of nines is minus the base-10 logarithm of that fraction, rounded to one decimal.`,
    },
  ];
}

export default async function UptimeTargetPage({ params }: Params) {
  const { target } = await params;
  const value = targetFromSlug(target);
  if (!value) notFound();

  const tool = getTool(CALCULATOR_SLUG);
  if (!tool) throw new Error(`Unknown tool: ${CALCULATOR_SLUG}`);
  const rows = downtimeRows(value);
  const alerts = burnRows(value);
  const { lower, higher } = neighbours(value);
  const faqs = faqsFor(value);
  const chain = chainAvailability(value, 3);

  return (
    <>
      <SiteHeader />
      <main id="main">
        <PageHero
          eyebrow="Uptime target"
          title={`${value}% uptime`}
          lead={`${value}% allows ${downtimeText(value, "month")} of downtime in a 30-day month, ${downtimeText(
            value,
            "day",
          )} a day and ${downtimeText(value, "year")} in a 365-day year. That is ${ninesLabel(value)}.`}
          crumbs={[
            { name: "Tools", path: "/tools" },
            { name: tool.title, path: toolPath(CALCULATOR_SLUG) },
            { name: `${value}%`, path: targetPath(value) },
          ]}
        >
          <Link href={calculatorHref(value)} className="btn-primary">
            Open the calculator at {value}%
            <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </Link>
        </PageHero>

        <section aria-labelledby="downtime-heading" className="py-12 sm:py-20">
          <div className="section-container max-w-5xl space-y-16">
            <div>
              <h2 id="downtime-heading" className="type-headline text-text-primary">
                Allowed downtime at {value}%
              </h2>
              <p className="mt-2 max-w-3xl text-text-secondary">
                The downtime {value}% availability leaves over each period. Rolling SLO windows are often 28 or 30 days;
                many uptime tables use the average month, 365.25 ÷ 12 = 30.44 days.
              </p>
              <div className="mt-6 border-t border-text-primary sm:overflow-x-auto">
                <table role="table" className="stack-table w-full text-left">
                  <thead role="rowgroup">
                    <tr role="row" className="border-b border-border">
                      {["Period", "Allowed downtime", "In seconds"].map((h) => (
                        <th key={h} role="columnheader" scope="col" className="py-3 pr-4 type-eyebrow text-text-tertiary">
                          {h}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody role="rowgroup">
                    {rows.map((row) => (
                      <tr key={row.id} role="row" className="border-b border-border">
                        <th role="rowheader" scope="row" className="stack-title py-2.5 pr-4 font-medium text-text-primary">
                          {row.label}
                        </th>
                        <td role="cell" data-label="Allowed downtime" className="py-2.5 pr-4 font-mono text-sm text-text-primary">
                          <span>{formatDuration(row.allowed)}</span>
                        </td>
                        <td role="cell" data-label="In seconds" className="py-2.5 font-mono text-sm text-text-secondary">
                          <span>{row.allowed.toLocaleString("en-US", { maximumFractionDigits: 3 })}s</span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            <div>
              <h2 id="burn-heading" className="type-headline text-text-primary">
                Burn-rate alerts for a {value}% SLO
              </h2>
              <p className="mt-2 max-w-3xl text-text-secondary">
                The multiwindow, multi-burn-rate alerts from the{" "}
                <a
                  href="https://sre.google/workbook/alerting-on-slos/"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="underline decoration-primary decoration-2 underline-offset-4"
                >
                  Google SRE workbook
                </a>{" "}
                over a {BURN_WINDOW_DAYS}-day window. An alert fires when the error rate is above the threshold over both the
                long and the short window. The threshold is the burn rate times the {percentOf(parsedTarget(value).unavailable)}{" "}
                of requests the target allows to fail.
              </p>
              <div className="mt-6 border-t border-text-primary sm:overflow-x-auto">
                <table role="table" className="stack-table w-full text-left sm:min-w-[40rem]">
                  <thead role="rowgroup">
                    <tr role="row" className="border-b border-border">
                      {["Alert", "Burn rate", "Long / short window", "Budget spent", "Error rate above", "Budget gone in"].map((h) => (
                        <th key={h} role="columnheader" scope="col" className="py-3 pr-4 type-eyebrow text-text-tertiary">
                          {h}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody role="rowgroup" className="font-mono text-sm">
                    {alerts.map((r) => (
                      <tr key={`${r.severity}-${r.burnRate}`} role="row" className="border-b border-border">
                        <td role="cell" className="stack-title py-2.5 pr-4 font-sans font-medium text-text-primary">
                          {r.severity === "page" ? "Page" : "Ticket"}
                        </td>
                        <td role="cell" data-label="Burn rate" className="py-2.5 pr-4 text-text-primary">
                          <span>{r.burnRate}</span>
                        </td>
                        <td role="cell" data-label="Long / short window" className="py-2.5 pr-4 text-text-primary">
                          <span>
                            {windowLabel(r.longSeconds)} / {windowLabel(r.shortSeconds)}
                          </span>
                        </td>
                        <td role="cell" data-label="Budget spent" className="py-2.5 pr-4 text-text-primary">
                          <span>{percentOf(r.budgetConsumed)}</span>
                        </td>
                        <td role="cell" data-label="Error rate above" className="py-2.5 pr-4 text-text-primary">
                          <span>{percentOf(r.errorRate)}</span>
                        </td>
                        <td role="cell" data-label="Budget gone in" className="py-2.5 text-text-secondary">
                          <span>{formatDuration(r.exhaustionSeconds)}</span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="mt-3 max-w-3xl text-sm text-text-tertiary">
                Budget spent is the share of the {BURN_WINDOW_DAYS}-day budget used by burning at that rate for the whole
                long window. Budget gone in is how long a full budget lasts at that rate. To build the matching Prometheus
                rules, use the <Link href={toolPath("prometheus-alert-rule-builder")} className="underline decoration-primary decoration-2 underline-offset-4">Prometheus alert rule builder</Link>.
              </p>
            </div>

            <div className="flex flex-wrap gap-3">
              <Link href={calculatorHref(value)} className="btn-primary">
                Open the full calculator at {value}%
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </Link>
              <p className="self-center text-sm text-text-tertiary">
                Track the budget your incidents have used, turn downtime back into uptime and combine dependent services.
              </p>
            </div>
          </div>
        </section>

        <section aria-labelledby="practice-heading" className="bg-surface py-16 sm:py-24">
          <div className="section-container grid gap-10 lg:grid-cols-[minmax(0,0.75fr)_minmax(0,1.25fr)] lg:gap-20">
            <h2 id="practice-heading" className="type-display-md text-text-primary text-balance">
              What {value}% means in practice
            </h2>
            <div className="border-t border-text-primary">
              <div className="space-y-4 border-b border-border py-5 max-w-2xl text-text-secondary">
                <p>
                  {value}% leaves {downtimeText(value, "month")} of downtime a month, about {downtimeText(value, "week")} a
                  week. Planned maintenance, slow deploys and partial outages all count against it unless your SLA excludes
                  them.
                </p>
                {TARGET_GUIDANCE[value].map((paragraph) => (
                  <p key={paragraph}>{paragraph}</p>
                ))}
                <p>
                  Targets multiply when a request needs several services: three components that each meet {value}% give
                  about {formatPercent(chain)} together, or {formatDuration(monthlyDowntime(chain))} of downtime in a
                  30-day month, if they fail independently.
                </p>
              </div>

              <nav aria-labelledby="compare-heading" className="py-5">
                <h3 id="compare-heading" className="type-card-title text-text-primary">
                  Compared with the targets either side
                </h3>
                <ul className="mt-3 max-w-2xl space-y-2 text-text-secondary [&_a]:underline [&_a]:decoration-primary [&_a]:decoration-2 [&_a]:underline-offset-4">
                  {lower && (
                    <li>
                      <Link href={targetPath(lower)}>{lower}%</Link> allows {downtimeRatio(lower, value)} times as much
                      downtime: {downtimeText(lower, "month")} per 30-day month.
                    </li>
                  )}
                  {higher && (
                    <li>
                      <Link href={targetPath(higher)}>{higher}%</Link> allows {fractionWord(downtimeRatio(value, higher))}:{" "}
                      {downtimeText(higher, "month")} per 30-day month.
                    </li>
                  )}
                </ul>
              </nav>
            </div>
          </div>
        </section>

        <section aria-labelledby="all-targets-heading" className="py-16 sm:py-20">
          <div className="section-container max-w-5xl">
            <h2 id="all-targets-heading" className="type-headline text-text-primary">
              Common uptime targets
            </h2>
            <div className="mt-6 border-t border-text-primary sm:overflow-x-auto">
              <table role="table" className="stack-table w-full text-left">
                <thead role="rowgroup">
                  <tr role="row" className="border-b border-border">
                    {["Target", "Nines", "Per day", "Per 30-day month", "Per year"].map((h) => (
                      <th key={h} role="columnheader" scope="col" className="py-3 pr-4 type-eyebrow text-text-tertiary">
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody role="rowgroup" className="font-mono text-sm">
                  {UPTIME_TARGETS.map((other) => {
                    const current = other === value;
                    return (
                      <tr key={other} role="row" className={`border-b border-border ${current ? "bg-surface" : ""}`}>
                        <th role="rowheader" scope="row" className="stack-title py-2.5 pr-4 font-sans font-medium text-text-primary">
                          {current ? (
                            <span aria-current="page">{other}% (this page)</span>
                          ) : (
                            <Link href={targetPath(other)} className="underline decoration-primary decoration-2 underline-offset-4">
                              {other}%
                            </Link>
                          )}
                        </th>
                        <td role="cell" data-label="Nines" className="py-2.5 pr-4 text-text-secondary">
                          <span>{ninesLabel(other).replace(" nines", "")}</span>
                        </td>
                        <td role="cell" data-label="Per day" className="py-2.5 pr-4 text-text-primary">
                          <span>{downtimeText(other, "day")}</span>
                        </td>
                        <td role="cell" data-label="Per 30-day month" className="py-2.5 pr-4 text-text-primary">
                          <span>{downtimeText(other, "month")}</span>
                        </td>
                        <td role="cell" data-label="Per year" className="py-2.5 text-text-primary">
                          <span>{downtimeText(other, "year")}</span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <p className="mt-3 text-sm text-text-tertiary">
              Any other target, such as 99.8% or 99.98%, works in the{" "}
              <Link href={toolPath(CALCULATOR_SLUG)} className="underline decoration-primary decoration-2 underline-offset-4">
                {tool.title.toLowerCase()}
              </Link>
              .
            </p>
          </div>
        </section>

        <div className="section-container max-w-4xl pb-16 sm:pb-24">
          <FaqSection faqs={faqs} id="faq-heading" title="Questions people ask" />
        </div>

        <CtaBand
          title="Need help meeting the target?"
          text="Book a free 30-minute call, or send a note about what you run. I'll tell you what I'd look at first."
        />
      </main>
      <SiteFooter />
    </>
  );
}
