import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, ArrowRight, ArrowUpRight } from "lucide-react";
import SiteHeader from "@/components/site/SiteHeader";
import SiteFooter from "@/components/site/SiteFooter";
import PageHero from "@/components/site/PageHero";
import CtaBand from "@/components/site/CtaBand";
import BookCallButton from "@/components/site/BookCallButton";
import NewsletterSignup from "@/components/site/NewsletterSignup";
import FaqSection from "@/components/site/FaqSection";
import JsonLd, { personRef } from "@/components/site/JsonLd";
import ArticleDiagram from "@/components/blog/ArticleDiagram";
import PostCover from "@/components/blog/PostCover";
import PostRow from "@/components/blog/PostRow";
import ReadingProgress from "@/components/blog/ReadingProgress";
import ShareArticle from "@/components/blog/ShareArticle";
import { TocDisclosure, TocRail } from "@/components/blog/TableOfContents";
import { formatPostDate } from "@/components/blog/date";
import { postBodies } from "@/content/posts";
import { nextStepFor, type NextStep } from "@/lib/next-step";
import { adjacentPosts, getPost, lastModified, posts, relatedPosts, tagSlug } from "@/lib/posts";
import { getProject } from "@/lib/projects";
import { services } from "@/lib/services";
import { formatUsd, priceForService } from "@/lib/pricing";
import { absoluteUrl, site } from "@/lib/site";
import { toolPath, toolsForPost } from "@/lib/tools";

type Params = { params: Promise<{ slug: string }> };

export const dynamicParams = false;

export function generateStaticParams() {
  return posts.map((post) => ({ slug: post.slug }));
}

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const { slug } = await params;
  const post = getPost(slug);
  if (!post) return {};
  const path = `/blog/${post.slug}`;
  return {
    title: { absolute: post.seoTitle ?? post.title },
    description: post.description,
    alternates: { canonical: path },
    openGraph: {
      type: "article",
      title: post.title,
      description: post.description,
      url: path,
      publishedTime: post.date,
      modifiedTime: lastModified(post),
      authors: [site.name],
      tags: post.tags,
    },
    twitter: { card: "summary_large_image", title: post.title, description: post.description },
  };
}

/** One link near the top, for readers who already have their answer. */
function NextStepLine({ step, className }: { step: NextStep; className: string }) {
  return (
    <p className={`${className} text-text-secondary`}>
      {step.intro}{" "}
      <Link href={step.href} className="tap font-medium text-text-primary underline decoration-primary decoration-2 underline-offset-4">
        {step.title}
      </Link>
    </p>
  );
}

export default async function BlogPostPage({ params }: Params) {
  const { slug } = await params;
  const post = getPost(slug);
  const content = postBodies[slug];
  if (!post || !content) notFound();

  const { Body } = content;
  const headings = post.faqs?.length ? [...content.headings, { id: "faq", title: "Common questions" }] : content.headings;
  const path = `/blog/${post.slug}`;

  const related = relatedPosts(post);
  const { newer, older } = adjacentPosts(post);
  const service = services.find((s) => s.id === post.service);
  const servicePrice = service ? priceForService(service.id) : undefined;
  if (!service) throw new Error(`Post ${post.slug} names an unknown service: ${post.service}`);
  const freeTools = toolsForPost(post.slug);
  const nextStep = nextStepFor(post);
  const project = post.project ? getProject(post.project) : undefined;

  const articleLd = {
    "@context": "https://schema.org",
    "@type": "BlogPosting",
    headline: post.title,
    description: post.description,
    ...(post.summary ? { abstract: post.summary } : {}),
    datePublished: post.date,
    dateModified: lastModified(post),
    inLanguage: "en",
    keywords: post.tags.join(", "),
    articleSection: post.tags[0],
    timeRequired: `PT${post.readingMinutes}M`,
    url: absoluteUrl(path),
    isPartOf: { "@type": "Blog", "@id": `${absoluteUrl("/blog")}#blog`, name: "Engineering Journal", url: absoluteUrl("/blog") },
    ...(project
      ? { about: { "@type": "SoftwareSourceCode", name: project.title, url: absoluteUrl(`/projects/${project.slug}`), codeRepository: project.repoUrl } }
      : {}),
    author: personRef,
    publisher: personRef,
    mainEntityOfPage: { "@type": "WebPage", "@id": absoluteUrl(path) },
    image: absoluteUrl(`${path}/opengraph-image`),
  };

  return (
    <>
      <SiteHeader />
      <ReadingProgress targetId="article" />
      <main id="main">
        <article id="article">
          <PageHero
            aside={<PostCover slug={post.slug} eager className="max-w-xl self-center justify-self-center" />}
            compactTitle
            title={post.title}
            lead={post.description}
            crumbs={[
              { name: "Blog", path: "/blog" },
              { name: post.title, path },
            ]}
          >
            <ul className="flex flex-wrap gap-1.5" aria-label="Topics">
              {post.tags.map((tag) => (
                <li key={tag}>
                  <Link href={`/blog/tag/${tagSlug(tag)}`} className="tech-pill min-h-8 hover:text-text-primary transition-colors">
                    {tag}
                  </Link>
                </li>
              ))}
            </ul>
            <div className="mt-8 flex items-center gap-3 border-t border-border pt-6">
              <Image
                src="/profile.png"
                alt=""
                width={40}
                height={40}
                className="h-10 w-10 rounded-full object-cover"
              />
              <div className="text-sm">
                <p className="font-medium text-text-primary">
                  <Link href="/about" className="tap hover:underline underline-offset-4">
                    {site.name}
                  </Link>
                </p>
                <p className="text-text-tertiary">
                  <time dateTime={post.date}>{formatPostDate(post.date)}</time>
                  <span aria-hidden="true"> · </span>
                  {post.readingMinutes} min read
                  {post.updated && post.updated !== post.date && (
                    <>
                      <span aria-hidden="true"> · </span>
                      Updated <time dateTime={post.updated}>{formatPostDate(post.updated)}</time>
                    </>
                  )}
                </p>
              </div>
            </div>
          </PageHero>

          <div className="section-container py-14 sm:py-20">
            <div className="grid gap-x-16 lg:grid-cols-[minmax(0,1fr)_15rem]">
              <div className="min-w-0">
                {post.summary && (
                  <section aria-labelledby="in-short-heading" className="mb-10 max-w-[68ch] border-l-2 border-primary pl-5">
                    <h2 id="in-short-heading" className="type-eyebrow text-text-primary">
                      In short
                    </h2>
                    <p className="mt-2 type-body-lg text-text-primary text-pretty">{post.summary}</p>
                    {nextStep && <NextStepLine step={nextStep} className="mt-4" />}
                  </section>
                )}
                {!post.summary && nextStep && <NextStepLine step={nextStep} className="mb-10 max-w-[68ch]" />}
                <TocDisclosure headings={headings} />
                <ArticleDiagram slug={post.slug} />
                <Body />
                {freeTools.length > 0 && (
                  <aside aria-labelledby="article-tools-heading" className="mt-14 max-w-[68ch] bg-surface p-5 sm:p-6">
                    <h2 id="article-tools-heading" className="type-eyebrow text-text-tertiary">
                      {freeTools.length === 1 ? "Free tool for this" : "Free tools for this"}
                    </h2>
                    <ul className="mt-3 divide-y divide-border">
                      {freeTools.map((tool) => (
                        <li key={tool.slug} className="py-3 last:pb-0">
                          <Link href={toolPath(tool.slug)} className="tap type-card-title text-text-primary underline decoration-primary decoration-2 underline-offset-4">
                            {tool.title}
                          </Link>
                          <p className="mt-1 text-sm text-text-secondary text-pretty">{tool.summary}</p>
                        </li>
                      ))}
                    </ul>
                  </aside>
                )}
                {post.faqs && <FaqSection faqs={post.faqs} className="mt-16 max-w-[68ch]" />}
                <ShareArticle url={absoluteUrl(path)} title={post.title} slug={post.slug} className="mt-16 max-w-[68ch]" />
                <aside aria-labelledby="service-cta-heading" className="mt-16 max-w-[68ch] border-t-2 border-text-primary pt-6">
                  <p className="type-eyebrow text-text-tertiary">I do this as a service</p>
                  <h2 id="service-cta-heading" className="mt-3 type-headline text-text-primary text-balance">
                    {service.title}
                  </h2>
                  <p className="mt-3 text-text-secondary text-pretty">{post.cta}</p>
                  {servicePrice && (
                    <p className="mt-3 text-text-secondary text-pretty">
                      {servicePrice.from ? "Projects like this start from" : "This costs"}{" "}
                      <span className="font-mono text-text-primary">{formatUsd(servicePrice.amount)}</span>. The final price is in a
                      written scope you agree to before paying anything.
                    </p>
                  )}
                  <div className="mt-6 flex flex-col gap-3 sm:flex-row">
                    <Link href={`/services/${service.id}`} className="btn-primary">
                      {service.heading}
                      <ArrowRight className="h-4 w-4" aria-hidden="true" />
                    </Link>
                    <BookCallButton source={`post-${post.slug}`} className="btn-outline" />
                  </div>
                </aside>
                <NewsletterSignup source="article" className="mt-16 max-w-[68ch]" />
              </div>
              <aside className="hidden lg:block">
                <TocRail headings={headings} />
              </aside>
            </div>
          </div>
        </article>

        <section aria-labelledby="related-heading" className="border-t border-border py-16 sm:py-20">
          <div className="section-container">
            <div className="flex items-end justify-between gap-6">
              <h2 id="related-heading" className="type-display-md text-text-primary">
                Keep reading
              </h2>
              <Link
                href="/blog"
                className="inline-flex min-h-11 items-center gap-2 type-eyebrow text-text-tertiary hover:text-text-primary transition-colors"
              >
                <ArrowLeft className="h-4 w-4" aria-hidden="true" />
                All articles
              </Link>
            </div>
            <div className={`mt-8 grid gap-x-16 gap-y-12 ${project ? "lg:grid-cols-[minmax(0,1fr)_20rem]" : ""}`}>
              <div className="border-b border-border">
                {related.map((other) => (
                  <PostRow key={other.slug} post={other} headingLevel="h3" />
                ))}
              </div>
              {project && (
                <aside aria-labelledby="related-project-heading" className="self-start border-t border-text-primary pt-6">
                  <p className="type-eyebrow text-text-tertiary">The project behind this article</p>
                  <h3 id="related-project-heading" className="mt-1 type-headline text-text-primary">
                    <Link href={`/projects/${project.slug}`} className="block py-2 hover:underline decoration-2 underline-offset-4">
                      {project.title}
                    </Link>
                  </h3>
                  <p className="mt-3 text-text-secondary text-pretty">{project.summary}</p>
                  <ul className="mt-5 flex flex-wrap gap-1.5" aria-label="Stack">
                    {project.stack.slice(0, 6).map((item) => (
                      <li key={item} className="tech-pill">
                        {item}
                      </li>
                    ))}
                  </ul>
                  <div className="mt-6 flex flex-wrap gap-x-6 gap-y-2">
                    <Link
                      href={`/projects/${project.slug}`}
                      className="inline-flex min-h-11 items-center gap-2 font-medium text-text-primary underline decoration-primary decoration-2 underline-offset-4"
                    >
                      Read the case study
                      <ArrowRight className="h-4 w-4" aria-hidden="true" />
                    </Link>
                    <a
                      href={project.repoUrl}
                      target="_blank"
                      rel="noopener"
                      className="inline-flex min-h-11 items-center gap-1.5 text-text-secondary hover:text-text-primary transition-colors"
                    >
                      Source on GitHub
                      <ArrowUpRight className="h-4 w-4" aria-hidden="true" />
                    </a>
                  </div>
                </aside>
              )}
            </div>
          </div>
        </section>

        {(newer || older) && (
          <nav aria-label="Previous and next articles" className="border-t border-border">
            <div className="section-container grid grid-cols-1 gap-px sm:grid-cols-2">
              {older ? (
                <Link href={`/blog/${older.slug}`} prefetch={false} className="group block min-w-0 py-8 sm:pr-8">
                  <span className="inline-flex items-center gap-2 type-eyebrow text-text-tertiary">
                    <ArrowLeft className="h-4 w-4" aria-hidden="true" />
                    Previous article
                  </span>
                  <span className="mt-2 block break-words type-card-title text-text-primary text-balance group-hover:underline decoration-2 underline-offset-4">
                    {older.title}
                  </span>
                </Link>
              ) : (
                <span className="hidden sm:block" />
              )}
              {newer && (
                <Link
                  href={`/blog/${newer.slug}`}
                  prefetch={false}
                  className="group block min-w-0 border-t border-border py-8 sm:border-t-0 sm:pl-8 sm:text-right"
                >
                  <span className="inline-flex items-center gap-2 type-eyebrow text-text-tertiary">
                    Next article
                    <ArrowRight className="h-4 w-4" aria-hidden="true" />
                  </span>
                  <span className="mt-2 block break-words type-card-title text-text-primary text-balance group-hover:underline decoration-2 underline-offset-4">
                    {newer.title}
                  </span>
                </Link>
              )}
            </div>
          </nav>
        )}

        <CtaBand
          title="Want this set up on your infrastructure?"
          text="Tell me what you're running and what you'd like to change. I'll reply with how I'd approach it."
        />
      </main>
      <SiteFooter />
      <JsonLd data={articleLd} />
    </>
  );
}
