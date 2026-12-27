import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import SiteHeader from "@/components/site/SiteHeader";
import SiteFooter from "@/components/site/SiteFooter";
import SectionArt from "@/components/site/SectionArt";
import PageHero from "@/components/site/PageHero";
import CtaBand from "@/components/site/CtaBand";
import ToolSearch from "@/components/tools/ToolSearch";
import JsonLd from "@/components/site/JsonLd";
import { absoluteUrl, site } from "@/lib/site";
import { toolPath, tools, toolsByCategory } from "@/lib/tools";
import { SHEET_PATH } from "@/lib/cidr-sheet";
import { targetPath, UPTIME_TARGETS } from "@/lib/uptime-targets";

const title = "Free DevOps Tools: AWS, Kubernetes and CI/CD";
const description =
  "Free browser-based DevOps tools: Compose to Kubernetes and Helm converters, an EC2 and EKS cost calculator, policy generators, and IAM and Kubernetes checkers.";

export const metadata: Metadata = {
  title,
  description,
  alternates: { canonical: "/tools" },
  openGraph: { title: `${title} | ${site.name}`, description, url: "/tools" },
};

export default function ToolsPage() {
  const groups = toolsByCategory();
  return (
    <>
      <SiteHeader />
      <main id="main">
        <PageHero
          aside={<SectionArt section="tools" />}
          compact
          eyebrow="Free tools"
          title="Small tools for everyday infrastructure work."
          lead="The calculations I kept doing by hand or in a scratch file. Each one runs in your browser, with no sign-up, and what you paste is not stored or sent anywhere. Only the repository checkup goes online: it asks GitHub for the public files you point it at."
          crumbs={[{ name: "Tools", path: "/tools" }]}
        />

        <section aria-labelledby="tools-heading" className="py-8 sm:py-16">
          <div className="section-container">
            <h2 id="tools-heading" className="type-eyebrow text-text-tertiary">
              {tools.length} tools, by topic
            </h2>
            <ToolSearch>
            <nav aria-label="Tool topics" className="mt-5">
              <ul className="flex flex-wrap gap-2">
                {groups.map((group) => (
                  <li key={group.id}>
                    <a href={`#${group.id}`} className="tech-pill min-h-11 hover:text-text-primary transition-colors">
                      {group.title}
                      <span className="ml-2 font-mono text-text-tertiary">{group.tools.length}</span>
                    </a>
                  </li>
                ))}
              </ul>
            </nav>

            {groups.map((group) => (
              <section key={group.id} id={group.id} aria-labelledby={`${group.id}-heading`} className="mt-16 scroll-mt-24">
                <h3 id={`${group.id}-heading`} className="type-display-md text-text-primary text-balance">
                  {group.title}
                </h3>
                <p className="mt-2 text-text-secondary">{group.blurb}</p>
                <ul className="mt-6 border-t border-text-primary">
                  {group.tools.map((tool) => (
                    <li key={tool.slug} className="border-b border-border">
                      <Link
                        href={toolPath(tool.slug)}
                        className="group grid gap-x-8 gap-y-2 py-6 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)_2rem] sm:items-baseline"
                      >
                        <span className="type-headline text-text-primary group-hover:text-primary transition-colors">{tool.title}</span>
                        <span className="text-text-secondary">{tool.summary}</span>
                        <ArrowRight
                          className="hidden sm:block h-5 w-5 self-center text-text-tertiary group-hover:text-text-primary transition-colors"
                          aria-hidden="true"
                        />
                        <span className="inline-flex items-center gap-1.5 text-sm font-medium text-text-primary underline decoration-primary decoration-2 underline-offset-4 sm:hidden">
                          Open the tool
                          <ArrowRight className="h-4 w-4" aria-hidden="true" />
                        </span>
                      </Link>
                    </li>
                  ))}
                </ul>
              </section>
            ))}
            <section aria-labelledby="reference-heading" className="mt-16">
              <h3 id="reference-heading" className="type-display-md text-text-primary text-balance">
                Look it up
              </h3>
              <p className="mt-2 text-text-secondary">Answers that need no input.</p>
              <ul className="mt-6 flex flex-wrap gap-2">
                <li>
                  <Link href={SHEET_PATH} className="tech-pill min-h-11 hover:text-text-primary transition-colors">
                    CIDR and subnet mask cheat sheet
                  </Link>
                </li>
                {UPTIME_TARGETS.map((target) => (
                  <li key={target}>
                    <Link href={targetPath(target)} className="tech-pill min-h-11 hover:text-text-primary transition-colors">
                      {target}% uptime in minutes
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
            </ToolSearch>
          </div>
        </section>

        <CtaBand />
      </main>
      <SiteFooter />
      <JsonLd
        data={{
          "@context": "https://schema.org",
          "@type": "CollectionPage",
          url: absoluteUrl("/tools"),
          name: title,
          mainEntity: {
            "@type": "ItemList",
            itemListElement: groups.flatMap((group) => group.tools).map((tool, i) => ({
              "@type": "ListItem",
              position: i + 1,
              url: absoluteUrl(toolPath(tool.slug)),
              name: tool.title,
            })),
          },
        }}
      />
    </>
  );
}
