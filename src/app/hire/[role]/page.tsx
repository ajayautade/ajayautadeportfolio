import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import SiteHeader from "@/components/site/SiteHeader";
import SiteFooter from "@/components/site/SiteFooter";
import PageHero from "@/components/site/PageHero";
import FaqSection from "@/components/site/FaqSection";
import CtaBand from "@/components/site/CtaBand";
import MobileCtaBar from "@/components/site/MobileCtaBar";
import JsonLd, { personRef } from "@/components/site/JsonLd";
import BookCallButton from "@/components/site/BookCallButton";
import TrackedLink from "@/components/site/TrackedLink";
import PostRow from "@/components/blog/PostRow";
import { getHireRole, hirePath, hireRoles, projectContactHref, roleContactHref, startingPrice } from "@/lib/hire";
import { getPost } from "@/lib/posts";
import { getProject } from "@/lib/projects";
import { getService } from "@/lib/services";
import { absoluteUrl, site } from "@/lib/site";
import { getTool, toolPath } from "@/lib/tools";

type Params = { params: Promise<{ role: string }> };

export const dynamicParams = false;

export function generateStaticParams() {
  return hireRoles.map((role) => ({ role: role.id }));
}

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const role = getHireRole((await params).role);
  if (!role) return {};
  const path = hirePath(role.id);
  return {
    title: { absolute: role.seoTitle },
    description: role.seoDescription,
    alternates: { canonical: path },
    openGraph: { title: role.seoTitle, description: role.seoDescription, url: path },
    twitter: { card: "summary_large_image", title: role.seoTitle, description: role.seoDescription },
  };
}

const linkClass = "font-medium text-text-primary underline decoration-primary decoration-2 underline-offset-4";

/** A missing slug is a mistake in hire.ts: fail the build instead of hiding the row. */
function must<T>(value: T | undefined, what: string): T {
  if (value === undefined) throw new Error(`src/lib/hire.ts names an unknown ${what}`);
  return value;
}

function List({ title, items, columns }: { title: string; items: string[]; columns?: boolean }) {
  return (
    <div>
      <h2 className={`${columns ? "type-display-md" : "type-headline"} text-text-primary text-balance`}>{title}</h2>
      <ul className={columns ? "mt-8 grid gap-x-16 gap-y-3 md:grid-cols-2" : "mt-5 space-y-3"}>
        {items.map((item) => (
          <li key={item} className="flex gap-3 text-text-secondary">
            <span className="mt-[0.7em] h-1 w-3 shrink-0 bg-text-primary" aria-hidden="true" />
            {item}
          </li>
        ))}
      </ul>
    </div>
  );
}

export default async function HireRolePage({ params }: Params) {
  const role = getHireRole((await params).role);
  if (!role) notFound();
  const path = hirePath(role.id);

  return (
    <>
      <SiteHeader />
      <main id="main">
        <PageHero
          eyebrow="Hire me"
          title={role.heading}
          lead={role.lead}
          crumbs={[
            { name: "Hire me", path: "/hire" },
            { name: role.label, path },
          ]}
        >
          <div className="flex flex-col gap-3 sm:flex-row">
            <BookCallButton source={`hire-${role.id}`} label="Book a free 30-minute call" />
            {role.rupees ? (
              <TrackedLink href={site.whatsappHref} event="whatsapp_click" props={{ source: `hire-${role.id}` }} className="btn-outline">
                Message on WhatsApp
              </TrackedLink>
            ) : (
              <Link href={projectContactHref} className="btn-outline">
                Describe your project
              </Link>
            )}
          </div>
        </PageHero>

        <section className="py-16 sm:py-24">
          <div className="section-container">
            <List {...role.signs} columns />
          </div>
        </section>

        <section aria-labelledby="start-heading" className="bg-surface py-16 sm:py-24">
          <div className="section-container">
            <h2 id="start-heading" className="type-display-md text-text-primary text-balance">
              {role.start.title}
            </h2>
            <ol className="mt-12 grid gap-x-16 gap-y-10 sm:grid-cols-2">
              {role.start.steps.map((step, i) => (
                <li key={step.title} className="border-t border-text-primary pt-5">
                  <p className="font-mono text-sm text-text-tertiary">{String(i + 1).padStart(2, "0")}</p>
                  <h3 className="mt-2 type-card-title text-text-primary">{step.title}</h3>
                  <p className="mt-3 text-text-secondary text-pretty">{step.text}</p>
                </li>
              ))}
            </ol>
          </div>
        </section>

        <section aria-labelledby="proof-heading" className="py-16 sm:py-24">
          <div className="section-container">
            <h2 id="proof-heading" className="type-display-md text-text-primary">
              Work you can check
            </h2>
            <p className="mt-4 max-w-2xl text-text-secondary">
              Projects I built and published, with the source code. They are my own projects, not client work.
            </p>
            <ul className="mt-10 border-t border-text-primary">
              {role.projects.map(({ slug, shows }) => {
                const project = must(getProject(slug), `project: ${slug}`);
                return (
                  <li key={slug} className="grid gap-x-12 gap-y-2 border-b border-border py-6 md:grid-cols-2 md:items-baseline">
                    <h3 className="type-headline">
                      <Link href={`/projects/${slug}`} className="block py-1 text-text-primary transition-colors hover:text-primary">
                        {project.title}
                      </Link>
                    </h3>
                    <p className="text-text-secondary text-pretty">{shows}.</p>
                  </li>
                );
              })}
            </ul>
          </div>
        </section>

        <section aria-labelledby="compare-heading" className="border-t border-border py-16 sm:py-24">
          <div className="section-container">
            <h2 id="compare-heading" className="type-display-md text-text-primary text-balance">
              {role.compare.title}
            </h2>
            <p className="mt-4 max-w-2xl text-text-secondary">{role.compare.intro}</p>
            <table role="table" className="stack-table mt-8 w-full border-t border-text-primary text-left">
              <caption className="sr-only">{role.compare.title}</caption>
              <thead role="rowgroup">
                <tr role="row" className="border-b border-border">
                  {role.compare.head.map((cell, i) => (
                    <th key={cell || i} role="columnheader" scope="col" className="py-3 pr-6 align-bottom type-eyebrow text-text-tertiary">
                      {cell || <span className="sr-only">Question</span>}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody role="rowgroup">
                {role.compare.rows.map((row) => (
                  <tr key={row[0]} role="row" className="border-b border-border">
                    {row.map((cell, i) => (
                      <td
                        key={i}
                        role="cell"
                        data-label={i === 0 ? undefined : role.compare.head[i]}
                        className={`py-4 pr-6 align-top ${i === 0 ? "stack-title font-medium text-text-primary" : "text-text-secondary"}`}
                      >
                        <span className="block min-w-0">{cell}</span>
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        <section aria-labelledby="cost-heading" className="bg-surface py-16 sm:py-24">
          <div className="section-container grid gap-10 lg:grid-cols-[minmax(0,0.7fr)_minmax(0,1.3fr)] lg:gap-20">
            <div>
              <h2 id="cost-heading" className="type-display-md text-text-primary">
                Starting prices
              </h2>
              <p className="mt-4 text-text-secondary">
                {role.rupees ? "For clients in India. " : ""}The final figure is fixed in a written scope before you pay.{" "}
                <Link href="/pricing" className={linkClass}>
                  All prices
                </Link>
              </p>
            </div>
            <ul className="border-t border-text-primary">
              {role.services.map((id) => {
                const service = must(getService(id), `service: ${id}`);
                return (
                  <li key={id} className="grid gap-x-8 gap-y-1 border-b border-border py-5 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-baseline">
                    <h3 className="type-card-title">
                      <Link href={`/services/${id}`} className={linkClass}>
                        {service.title}
                      </Link>
                    </h3>
                    <p className="font-mono text-lg text-text-primary">
                      <span className="mr-2 font-sans text-sm text-text-tertiary">from</span>
                      {must(startingPrice(id, role.rupees), `price for service: ${id}`)}
                    </p>
                    <p className="text-text-secondary sm:col-span-2">{service.summary}</p>
                  </li>
                );
              })}
            </ul>
          </div>
        </section>

        <section aria-labelledby="read-heading" className="py-16 sm:py-24">
          <div className="section-container">
            <h2 id="read-heading" className="type-display-md text-text-primary">
              Useful before you hire anyone
            </h2>
            <div className="mt-8 border-b border-border">
              {role.posts.map((slug) => (
                <PostRow key={slug} post={must(getPost(slug), `post: ${slug}`)} headingLevel="h3" />
              ))}
            </div>
            <h3 className="mt-12 type-eyebrow text-text-tertiary">Free tools</h3>
            <ul className="mt-4 grid gap-x-12 gap-y-4 md:grid-cols-3">
              {role.tools.map((slug) => (
                <li key={slug} className="border-t border-border pt-4">
                  <Link href={toolPath(slug)} className={linkClass}>
                    {must(getTool(slug), `tool: ${slug}`).title}
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        </section>

        <section className="border-t border-border py-16 sm:py-24">
          <div className="section-container">
            <div className="grid gap-x-20 gap-y-14 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
              <FaqSection faqs={role.faqs} />
              <List {...role.notFor} />
            </div>
            <p className="mt-12 max-w-3xl text-text-secondary">
              Hiring for a permanent or contract role instead?{" "}
              <Link href={roleContactHref} className={linkClass}>
                Send the job description
              </Link>
              .
            </p>
            <nav aria-labelledby="other-roles-heading" className="mt-12">
              <h2 id="other-roles-heading" className="type-eyebrow text-text-tertiary">
                Looking for someone else?
              </h2>
              <ul className="mt-4 flex flex-wrap gap-2">
                {hireRoles
                  .filter((other) => other.id !== role.id)
                  .map((other) => (
                    <li key={other.id}>
                      <Link href={hirePath(other.id)} className="tech-pill min-h-11 px-3 transition-colors hover:text-text-primary">
                        {other.label}
                      </Link>
                    </li>
                  ))}
              </ul>
            </nav>
          </div>
        </section>

        <CtaBand
          primary={{ label: "Describe your project", href: projectContactHref }}
          secondary={{ label: "See my projects", href: "/projects" }}
        />
      </main>
      <MobileCtaBar source={`hire-${role.id}`} />
      <SiteFooter />
      <JsonLd
        data={{
          "@context": "https://schema.org",
          "@type": "Service",
          "@id": `${absoluteUrl(path)}#service`,
          name: role.heading,
          serviceType: role.label,
          description: role.lead,
          url: absoluteUrl(path),
          provider: personRef,
          areaServed: role.rupees ? { "@type": "Country", name: "India" } : "Worldwide",
        }}
      />
    </>
  );
}
