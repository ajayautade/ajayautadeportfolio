import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { ArrowRight, ArrowUpRight } from "lucide-react";
import ServiceIcon from "@/components/site/ServiceIcon";
import PostRow from "@/components/blog/PostRow";
import SiteHeader from "@/components/site/SiteHeader";
import SiteFooter from "@/components/site/SiteFooter";
import ProjectPreview from "@/components/projects/ProjectPreview";
import PipelineTour from "@/components/site/PipelineTour";
import PipelineArt, { PipelineArtCompact } from "@/components/site/PipelineArt";
import ProjectOrRole from "@/components/site/ProjectOrRole";
import ContactForm from "@/components/site/ContactForm";
import BookCallButton from "@/components/site/BookCallButton";
import TrackedLink from "@/components/site/TrackedLink";
import Availability from "@/components/site/Availability";
import IntroVideo from "@/components/site/IntroVideo";
import Testimonials from "@/components/site/Testimonials";
import JsonLd, { personLd, personRef } from "@/components/site/JsonLd";
import { site } from "@/lib/site";
import { services } from "@/lib/services";
import { projects } from "@/lib/projects";
import { hirePath, hireRoles, projectContactHref } from "@/lib/hire";
import { principles } from "@/lib/principles";
import { posts } from "@/lib/posts";

export const metadata: Metadata = {
  title: { absolute: "Ajay Autade — Freelance DevOps & Cloud Engineer (AWS, K8s)" },
  description:
    "Freelance DevOps, cloud and platform engineer in India. I set up AWS, Kubernetes, Terraform and CI/CD pipelines for small teams. Open to remote roles too.",
  alternates: { canonical: "/" },
};

function SectionLabel({ index, children }: { index: string; children: React.ReactNode }) {
  return (
    <p className="type-eyebrow text-text-tertiary flex items-center gap-3">
      <span className="text-primary">{index}</span>
      {children}
    </p>
  );
}

export default function Home() {
  const featured = projects.filter((project) => project.featured).slice(0, 3);
  const latest = posts.slice(0, 3);

  return (
    <>
      <SiteHeader />
      <main id="main">
        {/* ── Hero: the black stage ─────────────────────────────── */}
        <section className="stage pt-24 pb-12 sm:pt-36 sm:pb-24 lg:min-h-[90svh] lg:flex lg:items-center">
          <div className="section-container w-full">
            {/* minmax(0,1fr): a long word in the headline must not widen the column past a 320px screen */}
            <div className="grid grid-cols-[minmax(0,1fr)] gap-10 lg:gap-12 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,0.85fr)] lg:items-center">
              <div>
                <Link href="/about" className="group inline-flex items-center gap-3">
                  <Image src="/profile.png" alt="" width={96} height={96} priority className="h-12 w-12 rounded-full object-cover" />
                  <span className="text-sm leading-snug">
                    <span className="block font-medium text-text-primary group-hover:underline underline-offset-4">{site.name}</span>
                    <span className="block text-text-tertiary">Replies within {site.replyTime}</span>
                  </span>
                </Link>
                <h1 className="mt-4 sm:mt-6 type-display-xl text-text-primary text-balance break-words leading-[1.02]">
                  Freelance DevOps and cloud engineer <span className="text-[#c9b2ff]">for AWS and Kubernetes</span>
                </h1>
                <p className="mt-5 sm:mt-7 max-w-xl type-body-lg sm:type-subhead text-text-secondary text-pretty">
                  Reliable infrastructure and automated delivery for small teams. I build the pipelines, clusters and platform tooling with Terraform, and leave you with code you own.
                </p>
                <div className="mt-7 sm:mt-9 flex flex-col sm:flex-row gap-3">
                  <BookCallButton source="home-hero" label="Book a free 30-minute call" />
                  <Link href="/projects" className="btn-outline">
                    Explore my work
                  </Link>
                </div>
                <p className="mt-6 sm:mt-10 flex items-start gap-2.5 text-sm text-text-tertiary [&>span]:mt-1.5">
                  <span className="h-2 w-2 rounded-full bg-success" aria-hidden="true" />
                  Open to freelance projects and to DevOps, cloud and platform roles. Remote, based in India.
                </p>
                <Availability className="mt-3" />
              </div>
              <PipelineTour>
                <PipelineArtCompact className="w-full lg:hidden" />
                <PipelineArt className="hidden w-full lg:block" />
              </PipelineTour>
            </div>
          </div>
        </section>

        {/* ── Two readers: a client and an employer ─────────────── */}
        <section aria-labelledby="hire-heading" className="py-14 sm:py-20">
          <div className="section-container">
            <h2 id="hire-heading" className="sr-only">
              Hire me for a project or a role
            </h2>
            <ProjectOrRole projectHref={projectContactHref} roleHref="/hire#role" />
            <p className="mt-6 text-text-secondary">
              Looking for a{" "}
              {hireRoles.map((role, i) => (
                <span key={role.id}>
                  {i > 0 && (i === hireRoles.length - 1 ? " or a " : ", ")}
                  <Link href={hirePath(role.id)} className="font-medium text-text-primary underline decoration-primary decoration-2 underline-offset-4">
                    {role.label}
                  </Link>
                </span>
              ))}
              ? Each has its own page.
            </p>
          </div>
        </section>

        {/* ── Services: a numbered index, not a card grid ───────── */}
        <section aria-labelledby="services-heading" className="py-12 sm:py-28 border-t border-border">
          <div className="section-container">
            <div className="flex flex-col gap-6 sm:flex-row sm:items-end sm:justify-between">
              <div>
                <SectionLabel index="01">Services</SectionLabel>
                <h2 id="services-heading" className="mt-6 type-display-lg text-text-primary">
                  What I can help with
                </h2>
              </div>
              <div className="flex flex-col gap-3 sm:flex-row sm:shrink-0">
                <Link href="/services" className="btn-outline">
                  All services
                </Link>
                <Link href="/pricing" className="btn-outline">
                  Pricing
                </Link>
              </div>
            </div>

            <ol className="mt-12 border-t border-text-primary">
              {services.map((service, i) => (
                <li key={service.id} className="border-b border-border">
                  <Link
                    href={`/services/${service.id}`}
                    className="group grid gap-x-8 gap-y-1.5 py-5 sm:gap-y-2 sm:py-7 sm:grid-cols-[4rem_minmax(0,1fr)_minmax(0,1.2fr)_2rem] sm:items-center"
                  >
                    <span className="hidden items-center gap-3 font-mono text-sm text-text-tertiary sm:flex">
                      <ServiceIcon id={service.id} />
                      {String(i + 1).padStart(2, "0")}
                    </span>
                    <h3 className="type-headline text-text-primary group-hover:text-primary transition-colors">
                      {service.title}
                    </h3>
                    <p className="text-text-secondary">{service.summary}</p>
                    <ArrowUpRight
                      className="hidden sm:block h-5 w-5 self-center text-text-tertiary group-hover:text-text-primary transition-colors"
                      aria-hidden="true"
                    />
                  </Link>
                </li>
              ))}
            </ol>

            <div className="mt-12 grid gap-6 border-l-2 border-primary pl-5 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center sm:gap-10">
              <div>
                <h3 className="type-card-title text-text-primary">Not sure where to start?</h3>
                <p className="mt-2 max-w-2xl text-text-secondary">
                  The infrastructure checkup asks twelve yes-or-no questions and gives you a list of what to fix
                  first. It runs in your browser and nothing is stored.
                </p>
                <p className="mt-2 hidden max-w-2xl text-text-secondary sm:block">
                  Pricing a new setup? The{" "}
                  <Link href="/tools/aws-cost-estimator" className="font-medium text-text-primary underline decoration-primary decoration-2 underline-offset-4">
                    EC2 pricing and EKS cost calculator
                  </Link>{" "}
                  shows the monthly bill line by line, NAT gateways and public IPs included.
                </p>
              </div>
              <div className="flex flex-col gap-3 sm:flex-row">
                <Link href="/tools/infrastructure-checkup" className="btn-primary">
                  Take the checkup
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </Link>
                <Link href="/tools" className="btn-outline">
                  All free tools
                </Link>
              </div>
            </div>
          </div>
        </section>

        {/* ── Featured projects ─────────────────────────────────── */}
        <section aria-labelledby="projects-heading" className="py-12 sm:py-28 bg-surface">
          <div className="section-container">
            <SectionLabel index="02">Selected work</SectionLabel>
            <h2 id="projects-heading" className="mt-6 type-display-lg text-text-primary max-w-3xl text-balance">
              Projects with the pipeline, the cluster and the mistakes included
            </h2>

            <div className="mt-8 divide-y sm:mt-14 divide-border border-y border-border">
              {featured.map((project, i) => (
                <article key={project.slug} className="grid items-center gap-4 py-8 sm:gap-6 sm:py-12 lg:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)] lg:gap-16">
                  <div>
                    <p className="font-mono text-sm text-text-tertiary">
                      {String(i + 1).padStart(2, "0")} / {String(featured.length).padStart(2, "0")}
                    </p>
                    <h3 className="mt-3 type-display-md text-text-primary">
                      <Link prefetch={false} href={`/projects/${project.slug}`} className="block py-2 hover:text-primary transition-colors">
                        {project.title}
                      </Link>
                    </h3>
                    <ul className="mt-5 hidden flex-wrap gap-1.5 sm:flex" aria-label="Technologies">
                      {project.stack.slice(0, 7).map((tool) => (
                        <li key={tool} className="tech-pill bg-surface-elevated">
                          {tool}
                        </li>
                      ))}
                    </ul>
                    <ProjectPreview project={project} />
                  </div>
                  <div>
                    <p className="type-body-lg text-text-secondary text-pretty">{project.summary}</p>
                    <div className="mt-6 flex flex-wrap gap-x-6 gap-y-3">
                      <Link
                        prefetch={false} href={`/projects/${project.slug}`}
                        className="tap inline-flex items-center gap-1.5 font-medium text-text-primary underline decoration-primary decoration-2 underline-offset-4"
                      >
                        Read the case study
                        <ArrowRight className="h-4 w-4" aria-hidden="true" />
                      </Link>
                      <a
                        href={project.repoUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="tap hidden items-center gap-1.5 text-text-secondary hover:text-text-primary transition-colors sm:inline-flex"
                      >
                        Source on GitHub
                        <ArrowUpRight className="h-4 w-4" aria-hidden="true" />
                      </a>
                    </div>
                  </div>
                </article>
              ))}
            </div>

            <div className="mt-10 sm:mt-16">
              <Link href="/projects" className="btn-primary">
                All projects
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </Link>
            </div>
          </div>
        </section>

        <Testimonials className="border-b border-border" />

        {/* ── About ─────────────────────────────────────────────── */}
        <section aria-labelledby="about-heading" className="py-12 sm:py-28">
          <div className="section-container grid gap-10 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] lg:gap-20">
            <div>
              <SectionLabel index="03">About</SectionLabel>
              <h2 id="about-heading" className="mt-6 type-display-lg text-text-primary text-balance">
                I make deployments boring, on purpose.
              </h2>
            </div>
            <div className="space-y-5 type-body-lg text-text-secondary lg:pt-12">
              <p>
                I&rsquo;m {site.name}, a Cloud &amp; DevOps Engineer with a B.Tech in Computer Science
                and Engineering. I work on the part of software most people only notice when it
                breaks: the servers, pipelines and clusters underneath an application.
              </p>
              <p>
                Most of my work is on AWS with Docker, Kubernetes, Terraform and GitHub Actions. I
                like infrastructure you can read in a repository, rebuild from scratch, and hand to
                someone else without a two-hour call.
              </p>
              <p>
                <Link href="/about" className="tap inline-flex items-center gap-1.5 font-medium text-text-primary underline decoration-primary decoration-2 underline-offset-4">
                  More about me
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </Link>
              </p>
              <IntroVideo className="pt-4" />
            </div>
          </div>
        </section>

        {/* ── Engineering philosophy ────────────────────────────── */}
        <section aria-labelledby="philosophy-heading" className="stage py-12 sm:py-28">
          <div className="section-container">
            <SectionLabel index="04">Engineering philosophy</SectionLabel>
            <h2 id="philosophy-heading" className="mt-6 type-display-lg text-text-primary max-w-3xl text-balance">
              Every pipeline reproducible. Every server disposable. Every deploy a non-event.
            </h2>
            <div className="mt-14 hidden gap-x-16 gap-y-10 sm:grid md:grid-cols-2 lg:grid-cols-3">
              {principles.slice(0, 3).map((principle) => (
                <div key={principle.title} className="border-t border-border pt-5">
                  <h3 className="type-card-title text-text-primary">{principle.title}</h3>
                  <p className="mt-3 text-text-secondary">{principle.text}</p>
                </div>
              ))}
            </div>
            <Link href="/about#how-heading" className="tap mt-6 inline-flex items-center gap-1.5 font-medium text-text-primary underline decoration-primary decoration-2 underline-offset-4 sm:mt-10">
              How I work
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </Link>
          </div>
        </section>

        {/* ── Latest insights ───────────────────────────────────── */}
        {latest.length > 0 && (
          <section aria-labelledby="insights-heading" className="py-12 sm:py-28">
            <div className="section-container">
              <div className="flex flex-col gap-6 sm:flex-row sm:items-end sm:justify-between">
                <div>
                  <SectionLabel index="05">Latest insights</SectionLabel>
                  <h2 id="insights-heading" className="mt-6 type-display-lg text-text-primary">
                    Notes from the terminal
                  </h2>
                </div>
                <Link href="/blog" className="btn-outline sm:shrink-0">
                  All articles
                </Link>
              </div>
              <div className="mt-10 grid gap-x-7 gap-y-10 max-sm:[&>:nth-child(3)]:hidden sm:mt-12 sm:gap-y-12 lg:grid-cols-3">
                {latest.map((post) => (
                  <PostRow key={post.slug} post={post} grid headingLevel="h3" />
                ))}
              </div>
            </div>
          </section>
        )}

        {/* ── Contact ───────────────────────────────────────────── */}
        <section aria-labelledby="contact-heading" className="py-12 sm:py-28 border-t border-border">
          <div className="section-container grid gap-12 lg:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)] lg:gap-20">
            <div>
              <SectionLabel index="06">Contact</SectionLabel>
              <h2 id="contact-heading" className="mt-6 type-display-lg text-text-primary text-balance">
                Tell me what you&rsquo;re running.
              </h2>
              <p className="mt-5 type-body-lg text-text-secondary">
                A sentence or two is enough to start. I reply by email. Or pick a time for a free 30-minute call.
              </p>
              <div className="mt-6 flex flex-col gap-3 sm:flex-row">
                <BookCallButton source="home-contact" className="btn-outline" />
                <TrackedLink href={site.whatsappHref} event="whatsapp_click" props={{ source: "home-contact" }} className="btn-outline">
                  Message on WhatsApp
                </TrackedLink>
              </div>
              <dl className="mt-10 space-y-5">
                <div>
                  <dt className="type-eyebrow text-text-tertiary">Email</dt>
                  <dd className="mt-1.5">
                    <a href={`mailto:${site.email}`} className="tap text-lg font-medium text-text-primary underline decoration-primary decoration-2 underline-offset-4">
                      {site.email}
                    </a>
                  </dd>
                </div>
                <div>
                  <dt className="type-eyebrow text-text-tertiary">Elsewhere</dt>
                  <dd className="flex gap-6 text-lg font-medium">
                    <a href={site.linkedin} target="_blank" rel="noopener noreferrer" className="tap text-text-primary hover:text-primary transition-colors">
                      LinkedIn
                    </a>
                    <a href={site.github} target="_blank" rel="noopener noreferrer" className="tap text-text-primary hover:text-primary transition-colors">
                      GitHub
                    </a>
                  </dd>
                </div>
              </dl>
            </div>
            <ContactForm />
          </div>
        </section>
      </main>
      <SiteFooter />
      <JsonLd
        data={{
          "@context": "https://schema.org",
          "@graph": [
            {
              "@type": "WebSite",
              "@id": `${site.url}/#website`,
              url: site.url,
              name: site.name,
              description: site.description,
              inLanguage: "en",
              publisher: personRef,
            },
            personLd,
          ],
        }}
      />
    </>
  );
}
