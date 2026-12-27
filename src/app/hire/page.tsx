import type { Metadata } from "next";
import Link from "next/link";
import SiteHeader from "@/components/site/SiteHeader";
import SiteFooter from "@/components/site/SiteFooter";
import PageHero from "@/components/site/PageHero";
import ProjectOrRole from "@/components/site/ProjectOrRole";
import FaqSection from "@/components/site/FaqSection";
import CtaBand from "@/components/site/CtaBand";
import MobileCtaBar from "@/components/site/MobileCtaBar";
import JsonLd, { personLd } from "@/components/site/JsonLd";
import BookCallButton from "@/components/site/BookCallButton";
import WhatsAppButton, { WhatsAppNote } from "@/components/site/WhatsAppButton";
import { employerFacts, hireFaqs, roleContactHref } from "@/lib/hire";
import { absoluteUrl, site } from "@/lib/site";

const title = "Hire a DevOps, Cloud or Platform Engineer";
const description =
  "Hire Ajay Autade for a fixed-scope DevOps, AWS or Kubernetes project, or for a DevOps, cloud or platform engineering role. Remote, with a free first call.";

export const metadata: Metadata = {
  title,
  description,
  alternates: { canonical: "/hire" },
  openGraph: { title: `${title} | ${site.name}`, description, url: "/hire" },
};

export default function HirePage() {
  return (
    <>
      <SiteHeader />
      <main id="main">
        <PageHero
          eyebrow="Hire me"
          title="Hire a DevOps, cloud or platform engineer"
          lead={`I'm ${site.name}. I take on fixed-scope projects for small teams and I'm open to engineering roles, both remote. Tell me which one you have in mind.`}
          crumbs={[{ name: "Hire me", path: "/hire" }]}
        >
          <div className="flex flex-col gap-3 sm:flex-row">
            <BookCallButton source="hire" />
            <WhatsAppButton source="hire" />
          </div>
          <WhatsAppNote />
        </PageHero>

        <section aria-label="Project or role" className="py-16 sm:py-24">
          <div className="section-container">
            <ProjectOrRole as="h2" />
          </div>
        </section>

        <section id="role" aria-labelledby="employers-heading" className="scroll-mt-20 border-t border-border py-16 sm:py-24">
          <div className="section-container grid gap-10 lg:grid-cols-[minmax(0,0.7fr)_minmax(0,1.3fr)] lg:gap-20">
            <div>
              <h2 id="employers-heading" className="type-display-md text-text-primary">
                For employers
              </h2>
              <p className="mt-4 text-text-secondary">
                The short version, so you can tell quickly whether it is worth a conversation.
              </p>
              <div className="mt-6 flex flex-col gap-3 sm:flex-row lg:flex-col lg:items-start">
                <Link href={roleContactHref} className="btn-primary">
                  Send a job description
                </Link>
                <WhatsAppButton source="hire-role" />
              </div>
            </div>
            <div>
              <dl className="border-t border-text-primary">
                {employerFacts.map((fact) => (
                  <div key={fact.title} className="grid gap-2 border-b border-border py-5 sm:grid-cols-[12rem_minmax(0,1fr)] sm:gap-8">
                    <dt className="type-card-title text-text-primary">{fact.title}</dt>
                    <dd className="text-text-secondary">{fact.text}</dd>
                  </div>
                ))}
              </dl>
              <p className="mt-6 text-text-secondary">
                Start with the{" "}
                <Link href="/projects" className="font-medium text-text-primary underline decoration-primary decoration-2 underline-offset-4">
                  project case studies
                </Link>
                , or read{" "}
                <Link href="/about" className="font-medium text-text-primary underline decoration-primary decoration-2 underline-offset-4">
                  more about me
                </Link>
                .
              </p>
            </div>
          </div>
        </section>

        <section className="border-t border-border py-16 sm:py-24">
          <div className="section-container">
            <FaqSection faqs={hireFaqs} className="max-w-3xl" />
          </div>
        </section>

        <CtaBand secondary={{ label: "See pricing", href: "/pricing" }} />
      </main>
      <MobileCtaBar source="hire" />
      <SiteFooter />
      <JsonLd data={{ "@context": "https://schema.org", "@type": "ProfilePage", name: title, url: absoluteUrl("/hire"), mainEntity: personLd }} />
    </>
  );
}
