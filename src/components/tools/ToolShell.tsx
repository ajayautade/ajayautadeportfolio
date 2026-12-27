import Link from "next/link";
import { ArrowRight } from "lucide-react";
import SiteHeader from "@/components/site/SiteHeader";
import SiteFooter from "@/components/site/SiteFooter";
import PageHero from "@/components/site/PageHero";
import CtaBand from "@/components/site/CtaBand";
import NewsletterSignup from "@/components/site/NewsletterSignup";
import FaqSection from "@/components/site/FaqSection";
import JsonLd, { personRef } from "@/components/site/JsonLd";
import { absoluteUrl } from "@/lib/site";
import { getPost } from "@/lib/posts";
import { formatPostDate } from "@/components/blog/date";
import { getTool, toolGuides, toolNextSteps, toolPath, toolsByCategory } from "@/lib/tools";
import type { Faq } from "@/lib/faq";

interface ToolShellProps {
  slug: string;
  lead: string;
  description: string;
  /** The interactive part. */
  children: React.ReactNode;
  /** Reference notes under the tool: title plus body. */
  notes: { title: string; body: React.ReactNode }[];
  notesHeading: string;
  /** Questions people search for, shown after the notes with FAQPage structured data. */
  faqs?: Faq[];
  /** What happens to the input. Only for a tool that needs the network; the rest share the default line. */
  privacy?: string;
}

/** Shared page frame for the calculators: hero, tool, reference notes, other tools, structured data. */
export default function ToolShell({ slug, lead, description, children, notes, notesHeading, faqs = [], privacy }: ToolShellProps) {
  const tool = getTool(slug);
  if (!tool) throw new Error(`Unknown tool: ${slug}`);
  const path = toolPath(slug);
  const nextSteps = (toolNextSteps[slug] ?? []).flatMap((step) => {
    const next = getTool(step.slug);
    return next ? [{ ...step, title: next.title }] : [];
  });
  const guides = (toolGuides[slug] ?? []).flatMap((post) => getPost(post) ?? []);

  return (
    <>
      <SiteHeader />
      <main id="main">
        <PageHero
          eyebrow="Free tool"
          title={tool.title}
          lead={lead}
          compact
          crumbs={[
            { name: "Tools", path: "/tools" },
            { name: tool.title, path },
          ]}
        >
          <p className="max-w-xl text-sm text-text-tertiary">
            {privacy ?? "Runs entirely in your browser. Nothing you type is stored or sent anywhere."}{" "}
            <span className="whitespace-nowrap">
              Updated <time dateTime={tool.updated}>{formatPostDate(tool.updated)}</time>.
            </span>
          </p>
        </PageHero>

        <section aria-label={tool.title} className="py-8 sm:py-14">
          <div className="section-container max-w-6xl">
            {children}
            {nextSteps.length > 0 && (
              <nav aria-labelledby="next-steps-heading" className="mt-16 sm:mt-20">
                <h2 id="next-steps-heading" className="type-eyebrow text-text-tertiary">
                  Next step
                </h2>
                <ul className="mt-4 grid border-t border-text-primary sm:grid-cols-2 sm:gap-x-10">
                  {nextSteps.map((step) => (
                    <li key={step.slug} className="border-b border-border">
                      <Link href={toolPath(step.slug)} className="group flex items-start justify-between gap-4 py-4">
                        <span>
                          <span className="block type-card-title text-text-primary transition-colors group-hover:text-primary">
                            {step.title}
                          </span>
                          <span className="mt-1 block text-sm text-text-secondary">{step.text}</span>
                        </span>
                        <ArrowRight
                          className="mt-1 h-4 w-4 shrink-0 text-text-tertiary transition-transform group-hover:translate-x-0.5 group-hover:text-text-primary"
                          aria-hidden="true"
                        />
                      </Link>
                    </li>
                  ))}
                </ul>
              </nav>
            )}
          </div>
        </section>

        <section aria-labelledby="notes-heading" className="bg-surface py-16 sm:py-24">
          <div className="section-container grid gap-10 lg:grid-cols-[minmax(0,0.75fr)_minmax(0,1.25fr)] lg:gap-20">
            <h2 id="notes-heading" className="type-display-md text-text-primary text-balance">
              {notesHeading}
            </h2>
            <dl className="border-t border-text-primary">
              {notes.map((note) => (
                <div key={note.title} className="border-b border-border py-5">
                  <dt className="type-card-title text-text-primary">{note.title}</dt>
                  <dd className="mt-2 max-w-2xl text-text-secondary [&_code]:rounded-sm [&_code]:bg-surface-elevated [&_code]:px-1.5 [&_code]:py-0.5 [&_code]:font-mono [&_code]:text-[0.8125em] [&_code]:text-text-primary [&_a]:underline [&_a]:decoration-primary [&_a]:decoration-2 [&_a]:underline-offset-4">
                    {note.body}
                  </dd>
                </div>
              ))}
            </dl>
          </div>
        </section>

        {guides.length > 0 && (
          <section aria-labelledby="guides-heading" className="pt-16 sm:pt-24">
            <div className="section-container">
              <h2 id="guides-heading" className="type-display-md text-text-primary text-balance">
                Guides on this topic
              </h2>
              <ul className="mt-6 border-t border-text-primary">
                {guides.map((guide) => (
                  <li key={guide.slug} className="border-b border-border">
                    <Link href={`/blog/${guide.slug}`} className="group grid gap-x-10 gap-y-1 py-5 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)]">
                      <span className="min-w-0 break-words type-card-title text-text-primary transition-colors group-hover:text-primary">
                        {guide.title}
                      </span>
                      <span className="text-text-secondary">{guide.description}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          </section>
        )}

        {faqs.length > 0 && (
          <div className="section-container max-w-4xl pt-16 sm:pt-24">
            <FaqSection faqs={faqs} id="faq-heading" title="Questions people ask" />
          </div>
        )}

        <section aria-labelledby="other-tools-heading" className="py-16 sm:py-20">
          <div className="section-container">
            <NewsletterSignup source={`tool-${slug}`} className="mb-16" />
            <h2 id="other-tools-heading" className="type-eyebrow text-text-tertiary">
              Other free tools
            </h2>
            <div className="mt-6 grid gap-x-10 gap-y-8 border-t border-text-primary pt-6 sm:grid-cols-2 lg:grid-cols-3">
              {toolsByCategory().map((group) => (
                <div key={group.id}>
                  <h3 className="type-card-title text-text-primary">{group.title}</h3>
                  <ul className="mt-2">
                    {group.tools
                      .filter((other) => other.slug !== slug)
                      .map((other) => (
                        <li key={other.slug}>
                          <Link href={toolPath(other.slug)} title={other.summary} className="flex min-h-11 items-center py-1 text-text-secondary transition-colors hover:text-primary">
                            {other.title}
                          </Link>
                        </li>
                      ))}
                  </ul>
                </div>
              ))}
            </div>
          </div>
        </section>

        <CtaBand
          title="Want a second pair of eyes on the real thing?"
          text="Book a free 30-minute call, or send a note about what you run. I'll tell you what I'd look at first."
        />
      </main>
      <SiteFooter />
      <JsonLd
        data={{
          "@context": "https://schema.org",
          "@type": "WebApplication",
          name: tool.title,
          url: absoluteUrl(path),
          description,
          applicationCategory: "DeveloperApplication",
          operatingSystem: "Any",
          browserRequirements: "Requires JavaScript",
          isAccessibleForFree: true,
          dateModified: tool.updated,
          offers: { "@type": "Offer", price: 0, priceCurrency: "USD" },
          author: personRef,
        }}
      />
    </>
  );
}
