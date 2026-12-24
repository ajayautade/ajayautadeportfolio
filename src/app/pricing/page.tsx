import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight, ArrowUpRight } from "lucide-react";
import SiteHeader from "@/components/site/SiteHeader";
import SiteFooter from "@/components/site/SiteFooter";
import PageHero from "@/components/site/PageHero";
import CtaBand from "@/components/site/CtaBand";
import MobileCtaBar from "@/components/site/MobileCtaBar";
import JsonLd, { personRef } from "@/components/site/JsonLd";
import BookCallButton from "@/components/site/BookCallButton";
import Availability from "@/components/site/Availability";
import TrackedLink from "@/components/site/TrackedLink";
import FaqSection from "@/components/site/FaqSection";
import { legal } from "@/lib/legal";
import { pricingFaqs } from "@/lib/pricing-faq";
import { paymentOptions } from "@/lib/payments";
import { currency, formatInr, formatRupees, hasRupeePrices, priceItems, supportPlan } from "@/lib/pricing";
import { hirePath } from "@/lib/hire";
import { process } from "@/lib/services";
import { absoluteUrl, site } from "@/lib/site";

const title = "Pricing: DevOps Consultation and Project Rates";
const description =
  "Prices for Cloud and DevOps work by Ajay Autade: a free intro call, a paid 60-minute session and project prices for CI/CD, Kubernetes, Terraform and AWS (USD).";

export const metadata: Metadata = {
  title,
  description,
  alternates: { canonical: "/pricing" },
  openGraph: { title: `${title} | ${site.name}`, description, url: "/pricing" },
};

/** Ways to pay for the 60-minute session; empty until a Payment Link is set in site.ts. */
const payOptions = paymentOptions();

const contactHref = (topic: string, item: string) =>
  `/contact?topic=${encodeURIComponent(topic)}&summary=${encodeURIComponent(`I'd like to ask about: ${item}.\n\n`)}`;

/**
 * When money changes hands at each step of a project. Built from legal.ts, the same source as the
 * Terms and Refund pages, so the three can't disagree. One entry per step in `process`.
 */
const payments = [
  { label: "Free", text: "The 30-minute intro call costs nothing and commits you to nothing." },
  {
    label: "Nothing to pay yet",
    text: "The scope sets the final price and the expected dates. The price does not change after you accept it.",
  },
  {
    label: `${legal.advancePercent}% advance`,
    text: `Work starts once you accept the scope and pay the advance. If you cancel before work starts, it is refunded in full. Anything outside the scope is quoted separately first.`,
  },
  {
    label: `${100 - legal.advancePercent}% at handover`,
    text: "The rest is due when the work is handed over: the code in your repositories and the walkthrough done.",
  },
];

export default function PricingPage() {
  return (
    <>
      <SiteHeader />
      <main id="main">
        <PageHero
          eyebrow="Pricing"
          title="Prices, written down before any work starts."
          lead={`A free intro call, one fixed-price working session, and starting prices for the six kinds of project I take on. All amounts are in US Dollars${hasRupeePrices() ? ", with rupee prices for clients in India" : ""}.`}
          crumbs={[{ name: "Pricing", path: "/pricing" }]}
        >
          {/* PageHero spaces its children, so pass the line only when there is one */}
          {site.availability ? <Availability /> : undefined}
        </PageHero>

        <section aria-labelledby="prices-heading" className="py-16 sm:py-24">
          <div className="section-container">
            <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
              <h2 id="prices-heading" className="type-eyebrow text-text-tertiary">
                {priceItems.length} items, prices in {currency}
              </h2>
              <Link
                href="/estimate"
                className="tap inline-flex items-center gap-1.5 font-medium text-text-primary underline decoration-primary decoration-2 underline-offset-4"
              >
                Not sure which? Get a rough price
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </Link>
            </div>
            {hasRupeePrices() && (
              <p className="mt-6 max-w-2xl text-text-secondary">
                Rupee prices are for clients in India. How the first call, the scope and UPI payment work is on the page for a{" "}
                <Link
                  href={hirePath("devops-engineer-india")}
                  className="font-medium text-text-primary underline decoration-primary decoration-2 underline-offset-4"
                >
                  freelance DevOps engineer in India
                </Link>
                .
              </p>
            )}
            <ul className="mt-8 border-t border-text-primary">
              {priceItems.map((item) => (
                <li
                  key={item.id}
                  id={item.id}
                  className="grid scroll-mt-24 gap-x-10 gap-y-4 border-b border-border py-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)_12rem] lg:items-start"
                >
                  <div>
                    <h3 className="type-headline text-text-primary text-balance">{item.title}</h3>
                    {item.serviceId && (
                      <Link
                        href={`/services/${item.serviceId}`}
                        className="tap mt-2 text-sm font-medium text-text-primary underline decoration-primary decoration-2 underline-offset-4"
                      >
                        What this service covers
                      </Link>
                    )}
                  </div>
                  <p className="text-text-secondary text-pretty">{item.covers}</p>
                  <div className="lg:text-right">
                    <p className="font-mono text-xl text-text-primary">
                      {item.from && <span className="mr-2 font-sans text-sm text-text-tertiary">from</span>}
                      {formatInr(item.amount)}
                    </p>
                    {item.amountInr !== undefined && (
                      <span className="mt-1 block font-mono text-sm text-text-tertiary">{formatRupees(item.amountInr)} in India</span>
                    )}
                    {item.id === "intro-call" ? (
                      <BookCallButton source="pricing" label="Pick a time" className="btn-primary mt-4" />
                    ) : item.id === "consultation" && payOptions.length > 0 ? (
                      <ul className="mt-4 flex flex-col gap-3 lg:items-end">
                        {payOptions.map((option) => (
                          <li key={option.id} className="flex flex-col gap-1 lg:items-end">
                            <TrackedLink
                              href={option.href}
                              event="pricing_click"
                              props={{ item: item.id, provider: option.id }}
                              className="btn-outline"
                            >
                              {option.label}
                              <ArrowUpRight className="h-4 w-4" aria-hidden="true" />
                            </TrackedLink>
                            <span className="text-xs text-balance text-text-tertiary lg:text-right">{option.note}</span>
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <TrackedLink
                        href={
                          item.id === "consultation"
                            ? contactHref("A consultation call", item.title)
                            : contactHref("Pricing or a quote", item.title)
                        }
                        event="pricing_click"
                        props={{ item: item.id }}
                        className="btn-outline mt-4"
                      >
                        {item.id === "consultation" ? "Book this session" : "Ask for a scope"}
                        <ArrowRight className="h-4 w-4" aria-hidden="true" />
                      </TrackedLink>
                    )}
                  </div>
                </li>
              ))}
              <li
                id={supportPlan.id}
                className="grid scroll-mt-24 gap-x-10 gap-y-4 border-b border-border py-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)_12rem] lg:items-start"
              >
                <h3 className="type-headline text-text-primary">{supportPlan.title}</h3>
                <p className="text-text-secondary text-pretty">{supportPlan.covers}</p>
                <div className="lg:text-right">
                  <p className="font-mono text-xl text-text-primary">
                    <span className="mr-2 font-sans text-sm text-text-tertiary">from</span>
                    {formatInr(supportPlan.amount)}
                    <span className="ml-1 font-sans text-sm text-text-tertiary">a month</span>
                  </p>
                  <span className="mt-1 block font-mono text-sm text-text-tertiary">
                    {formatRupees(supportPlan.amountInr)} a month in India
                  </span>
                  <TrackedLink
                    href={contactHref("Pricing or a quote", supportPlan.title)}
                    event="pricing_click"
                    props={{ item: supportPlan.id }}
                    className="btn-outline mt-4"
                  >
                    Ask about support
                    <ArrowRight className="h-4 w-4" aria-hidden="true" />
                  </TrackedLink>
                </div>
              </li>
              <li className="grid gap-x-10 gap-y-4 border-b border-border py-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)_12rem] lg:items-start">
                <h3 className="type-headline text-text-primary">Something else</h3>
                <p className="text-text-secondary text-pretty">
                  Work that spans several services, ongoing support, or anything not listed here. Tell me what you
                  need and I will send a written quote.
                </p>
                <div className="lg:text-right">
                  <p className="font-mono text-xl text-text-primary">Quote</p>
                  <Link href={contactHref("Pricing or a quote", "a custom quote")} className="btn-outline mt-4">
                    Ask for a quote
                    <ArrowRight className="h-4 w-4" aria-hidden="true" />
                  </Link>
                </div>
              </li>
            </ul>
            <p className="mt-8 max-w-3xl text-text-secondary text-pretty">
              These are my fees. Your AWS bill is separate: to see what the infrastructure itself would cost each
              month, try the{" "}
              <Link href="/tools/aws-cost-estimator" className="font-medium text-text-primary underline decoration-primary decoration-2 underline-offset-4">
                EC2 pricing and EKS cost calculator
              </Link>
              .
            </p>
          </div>
        </section>

        <section aria-labelledby="engagement-heading" className="border-t border-border py-16 sm:py-24">
          <div className="section-container">
            <div className="max-w-3xl">
              <h2 id="engagement-heading" className="type-display-md text-text-primary text-balance">
                How a project goes, and when you pay
              </h2>
              <p className="mt-5 type-body-lg text-text-secondary text-pretty">
                Every project follows the same four steps. Nothing is paid until you have a written scope with the
                final price in it.
              </p>
              <Link
                href="/sample-deliverables"
                className="tap mt-4 inline-flex items-center gap-1.5 font-medium text-text-primary underline decoration-primary decoration-2 underline-offset-4"
              >
                See a sample scope, review and handover
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </Link>
            </div>
            <ol className="mt-12 grid gap-x-10 gap-y-10 sm:grid-cols-2 lg:grid-cols-4">
              {process.map((step, i) => (
                // On wide screens each step spans four rows of a shared subgrid, so the payment rows line up.
                <li
                  key={step.title}
                  className="flex flex-col border-t border-text-primary pt-5 lg:row-span-4 lg:grid lg:grid-rows-subgrid lg:gap-0"
                >
                  <p className="font-mono text-sm text-text-tertiary">{String(i + 1).padStart(2, "0")}</p>
                  <h3 className="mt-2 type-card-title text-text-primary">{step.title}</h3>
                  <p className="mt-3 text-text-secondary text-pretty">{step.text}</p>
                  <div className="mt-6 self-start border-t border-border pt-4">
                    <p className="font-mono text-sm text-text-primary">{payments[i].label}</p>
                    <p className="mt-1 text-sm text-text-tertiary text-pretty">{payments[i].text}</p>
                  </div>
                </li>
              ))}
            </ol>
          </div>
        </section>

        <section aria-labelledby="terms-heading" className="bg-surface py-16 sm:py-24">
          <div className="section-container grid gap-10 lg:grid-cols-[minmax(0,0.75fr)_minmax(0,1.25fr)] lg:gap-20">
            <div>
              <h2 id="terms-heading" className="scroll-mt-24 type-display-md text-text-primary">
                Questions about paying
              </h2>
              <p className="mt-5 text-text-secondary">
                The short answers. The full versions are the{" "}
                <Link href="/terms" className="underline decoration-primary decoration-2 underline-offset-4">
                  Terms &amp; Conditions
                </Link>
                , the{" "}
                <Link href="/refund-policy" className="underline decoration-primary decoration-2 underline-offset-4">
                  Cancellation &amp; Refund Policy
                </Link>{" "}
                and the{" "}
                <Link href="/shipping-policy" className="underline decoration-primary decoration-2 underline-offset-4">
                  Shipping &amp; Delivery Policy
                </Link>
                .
              </p>
            </div>
            <FaqSection faqs={pricingFaqs} title={null} />
          </div>
        </section>

        <CtaBand
          title="Not sure which of these you need?"
          text="Start with the free intro call, or send a note about what you run. I'll tell you what I'd look at first."
          primary={{ label: "Get in touch", href: "/contact" }}
          secondary={{ label: "Try the infrastructure checkup", href: "/tools/infrastructure-checkup" }}
        />
      </main>
      <MobileCtaBar source="pricing" />
      <SiteFooter />
      <JsonLd
        data={{
          "@context": "https://schema.org",
          "@type": "OfferCatalog",
          name: "Cloud and DevOps services by Ajay Autade",
          url: absoluteUrl("/pricing"),
          itemListElement: [
            ...priceItems.map((item) => ({
            "@type": "Offer",
            name: item.title,
            description: item.covers,
            url: absoluteUrl(`/pricing#${item.id}`),
            priceCurrency: currency,
            price: item.amount,
            priceSpecification: {
              "@type": "PriceSpecification",
              priceCurrency: currency,
              ...(item.from ? { minPrice: item.amount } : { price: item.amount }),
            },
            seller: personRef,
          })),
            {
              "@type": "Offer",
              name: supportPlan.title,
              description: supportPlan.covers,
              url: absoluteUrl(`/pricing#${supportPlan.id}`),
              priceCurrency: currency,
              price: supportPlan.amount,
              priceSpecification: {
                "@type": "UnitPriceSpecification",
                priceCurrency: currency,
                minPrice: supportPlan.amount,
                unitText: "MONTH",
              },
              seller: personRef,
            },
          ],
        }}
      />
    </>
  );
}
