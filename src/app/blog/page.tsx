import type { Metadata } from "next";
import SiteHeader from "@/components/site/SiteHeader";
import SiteFooter from "@/components/site/SiteFooter";
import SectionArt from "@/components/site/SectionArt";
import Breadcrumbs from "@/components/site/Breadcrumbs";
import { ChevronDown } from "lucide-react";
import CtaBand from "@/components/site/CtaBand";
import NewsletterSignup from "@/components/site/NewsletterSignup";
import JsonLd, { personRef } from "@/components/site/JsonLd";
import BlogSearch from "@/components/blog/BlogSearch";
import { postBodies } from "@/content/posts";
import Link from "next/link";
import { lastModified, posts, tags } from "@/lib/posts";
import { absoluteUrl } from "@/lib/site";

const title = "DevOps Blog: AWS, Docker, Kubernetes and CI/CD";
const description =
  "Practical DevOps notes from real projects: Docker image size, GitHub Actions with AWS, Terraform, backups and troubleshooting, with working commands.";

export const metadata: Metadata = {
  title,
  description,
  alternates: { canonical: "/blog", types: { "application/rss+xml": "/feed.xml" } },
  openGraph: { title, description, url: "/blog", type: "website" },
  twitter: { card: "summary_large_image", title, description },
};

const blogLd = {
  "@context": "https://schema.org",
  "@type": "Blog",
  "@id": `${absoluteUrl("/blog")}#blog`,
  url: absoluteUrl("/blog"),
  name: "Engineering Journal",
  description,
  inLanguage: "en",
  author: personRef,
  blogPost: posts.map((post) => ({
    "@type": "BlogPosting",
    headline: post.title,
    description: post.description,
    datePublished: post.date,
    dateModified: lastModified(post),
    url: absoluteUrl(`/blog/${post.slug}`),
    author: personRef,
  })),
};

// Only the heading titles go to the browser, not the article bodies.
const headings = Object.fromEntries(
  Object.entries(postBodies).map(([slug, { headings }]) => [slug, headings.map((heading) => heading.title)]),
);

export default function BlogIndexPage() {
  return (
    <>
      <SiteHeader />
      <main id="main">
        <header className="stage pt-20 pb-4 sm:pt-24 sm:pb-7">
          <div className="section-container relative">
            <div className="absolute right-12 top-0 hidden w-72 lg:block">
              <SectionArt section="blog" />
            </div>
            <Breadcrumbs items={[{ name: "Blog", path: "/blog" }]} />
            <h1 className="mt-3 type-display-xl lg:max-w-[65%] text-balance text-text-primary">Engineering journal</h1>
            <p className="mt-3 max-w-xl text-base sm:type-body-lg text-text-secondary">
              Practical AWS, Kubernetes and CI/CD guides with interactive diagrams.
            </p>
            <details className="group mt-2">
              <summary className="flex min-h-11 w-fit cursor-pointer list-none items-center gap-2 text-sm font-medium text-text-primary [&::-webkit-details-marker]:hidden">
                Browse all {tags.length} topics
                <ChevronDown aria-hidden="true" size={16} className="group-open:rotate-180 motion-safe:transition-transform" />
              </summary>
              <nav aria-label="Topics">
                <ul className="mt-4 flex flex-wrap lg:max-w-[65%] gap-1.5">
                  {tags.map((tag) => (
                    <li key={tag.slug}>
                      <Link prefetch={false} href={`/blog/tag/${tag.slug}`} className="tech-pill min-h-8 hover:text-text-primary transition-colors">
                        {tag.name}
                      </Link>
                    </li>
                  ))}
                </ul>
              </nav>
            </details>
          </div>
        </header>

        <section aria-labelledby="articles-heading" className="pt-5 pb-16 sm:pt-8 sm:pb-24">
          <div className="section-container">
            <BlogSearch posts={posts} headings={headings} suggestions={tags.slice(0, 6).map((tag) => tag.name)} />
            <NewsletterSignup source="blog" className="mt-16" />
          </div>
        </section>

        <CtaBand
          title="Stuck on something similar?"
          text="If one of these problems looks like yours, tell me what you're running. I'm happy to take a look."
        />
      </main>
      <SiteFooter />
      <JsonLd data={blogLd} />
    </>
  );
}
