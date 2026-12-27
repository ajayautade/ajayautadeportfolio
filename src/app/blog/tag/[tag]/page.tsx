import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import SiteHeader from "@/components/site/SiteHeader";
import SiteFooter from "@/components/site/SiteFooter";
import PageHero from "@/components/site/PageHero";
import CtaBand from "@/components/site/CtaBand";
import JsonLd from "@/components/site/JsonLd";
import PostRow from "@/components/blog/PostRow";
import { getTag, isIndexableTag, tags } from "@/lib/posts";
import { absoluteUrl, site } from "@/lib/site";
import { getService } from "@/lib/services";
import { getTool, toolPath } from "@/lib/tools";
import { topics } from "@/lib/topics";

type Params = { params: Promise<{ tag: string }> };

export const dynamicParams = false;

export function generateStaticParams() {
  return tags.map((tag) => ({ tag: tag.slug }));
}

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const { tag: slug } = await params;
  const tag = getTag(slug);
  if (!tag) return {};
  const path = `/blog/tag/${tag.slug}`;
  const topic = topics[tag.slug];
  const title = topic?.title ?? `${tag.name} articles`;
  const description = topic?.description ?? `Articles about ${tag.name} by ${site.name}: write-ups from real projects, with the commands and configuration used.`;
  return {
    title,
    description,
    alternates: { canonical: path },
    openGraph: { title: `${title} | ${site.name}`, description, url: path },
    // A page listing one or two articles adds nothing to them, so keep it out of the index.
    robots: isIndexableTag(tag) ? undefined : { index: false, follow: true },
  };
}

export default async function TagPage({ params }: Params) {
  const { tag: slug } = await params;
  const tag = getTag(slug);
  if (!tag) notFound();
  const path = `/blog/tag/${tag.slug}`;
  const topic = topics[tag.slug];
  const title = topic?.title ?? `${tag.name} articles`;
  const topicTools = (topic?.tools ?? []).flatMap((tool) => getTool(tool) ?? []);
  const service = topic && getService(topic.service);

  return (
    <>
      <SiteHeader />
      <main id="main">
        <PageHero
          eyebrow="Topic"
          compact
          title={title}
          lead={topic?.intro ?? `${tag.posts.length} ${tag.posts.length === 1 ? "article" : "articles"} tagged ${tag.name}, newest first.`}
          crumbs={[
            { name: "Blog", path: "/blog" },
            { name: tag.name, path },
          ]}
        >
          <nav aria-label="Other topics">
            <ul className="flex flex-wrap gap-1.5">
              {tags
                .filter((other) => other.slug !== tag.slug && isIndexableTag(other))
                .map((other) => (
                  <li key={other.slug}>
                    <Link href={`/blog/tag/${other.slug}`} prefetch={false} className="tech-pill min-h-8 hover:text-text-primary transition-colors">
                      {other.name}
                    </Link>
                  </li>
                ))}
            </ul>
          </nav>
        </PageHero>

        {topicTools.length > 0 && (
          <section aria-labelledby="topic-tools-heading" className="bg-surface py-12 sm:py-16">
            <div className="section-container">
              <h2 id="topic-tools-heading" className="type-eyebrow text-text-tertiary">
                Free tools for this
              </h2>
              <ul className="mt-4 grid gap-x-16 gap-y-4 sm:grid-cols-2">
                {topicTools.map((tool) => (
                  <li key={tool.slug} className="border-t border-border pt-4">
                    <Link
                      href={toolPath(tool.slug)}
                      className="tap font-medium text-text-primary underline decoration-primary decoration-2 underline-offset-4"
                    >
                      {tool.title}
                    </Link>
                    <p className="mt-1 text-text-secondary text-pretty">{tool.summary}</p>
                  </li>
                ))}
              </ul>
            </div>
          </section>
        )}

        <section aria-labelledby="articles-heading" className="py-16 sm:py-24">
          <div className="section-container">
            <h2 id="articles-heading" className={topic ? "mb-8 type-display-md text-text-primary" : "sr-only"}>
              {topic ? `${tag.posts.length} articles, newest first` : "Articles"}
            </h2>
            <div className="border-b border-border">
              {tag.posts.map((post) => (
                <PostRow key={post.slug} post={post} headingLevel="h3" />
              ))}
            </div>
            {service && (
              <p className="mt-10 max-w-2xl text-text-secondary">
                Rather have it done for you? See{" "}
                <Link href={`/services/${service.id}`} className="font-medium text-text-primary underline decoration-primary decoration-2 underline-offset-4">
                  {service.title}
                </Link>
                .
              </p>
            )}
            <Link href="/blog" className="btn-outline mt-10">
              All articles
            </Link>
          </div>
        </section>

        <CtaBand
          title="Stuck on something similar?"
          text="If one of these problems looks like yours, tell me what you're running. I'm happy to take a look."
        />
      </main>
      <SiteFooter />
      <JsonLd
        data={{
          "@context": "https://schema.org",
          "@type": "CollectionPage",
          url: absoluteUrl(path),
          name: title,
          ...(topic ? { description: topic.description } : {}),
          isPartOf: { "@id": `${absoluteUrl("/blog")}#blog` },
          mainEntity: {
            "@type": "ItemList",
            itemListElement: tag.posts.map((post, i) => ({
              "@type": "ListItem",
              position: i + 1,
              url: absoluteUrl(`/blog/${post.slug}`),
              name: post.title,
            })),
          },
        }}
      />
    </>
  );
}
