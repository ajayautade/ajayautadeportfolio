import Link from "next/link";
import { ArrowUpRight } from "lucide-react";
import type { PostMeta } from "@/lib/posts";
import { tagSlug } from "@/lib/tag-slug";
import PostCover from "./PostCover";
import { formatPostDate } from "./date";

export default function PostRow({ post, headingLevel = "h2", grid = false }: {
  post: PostMeta;
  headingLevel?: "h2" | "h3";
  grid?: boolean;
}) {
  const Title = headingLevel;
  return (
    <article className={`group relative min-w-0 ${grid ? "flex flex-col" : "grid grid-cols-[6rem_minmax(0,1fr)] gap-4 border-t border-border py-6 sm:grid-cols-[14rem_minmax(0,1fr)] sm:gap-7 sm:py-8"}`}>
      <div className="relative self-start overflow-hidden bg-surface">
        <PostCover slug={post.slug} className="motion-safe:transition-transform motion-safe:duration-500 motion-safe:group-hover:scale-105 motion-safe:group-focus-within:scale-105" />
        {grid && (
          <span className="absolute right-3 top-3 grid size-9 place-items-center rounded-full bg-black/80 text-white group-hover:bg-white group-hover:text-black motion-safe:transition-colors">
            <ArrowUpRight size={19} aria-hidden="true" />
          </span>
        )}
      </div>
      <div className={grid ? "mt-5 flex flex-1 flex-col" : ""}>
        <p className="flex flex-wrap gap-x-3 gap-y-1 font-mono text-xs text-text-tertiary">
          <time dateTime={post.date}>{formatPostDate(post.date)}</time>
          <span>{post.readingMinutes} min read</span>
        </p>
        <Title className={`mt-3 break-words text-balance text-text-primary ${grid ? "type-headline" : "type-card-title sm:type-headline"}`}>
          <Link href={`/blog/${post.slug}`} prefetch={false} className="after:absolute after:inset-0 hover:underline decoration-2 underline-offset-4">
            {post.title}
          </Link>
        </Title>
        <p className={`mt-3 mb-5 max-w-2xl text-text-secondary text-pretty ${grid ? "" : "hidden sm:block"}`}>{post.description}</p>
        <ul className={`relative flex flex-wrap gap-1.5 ${grid ? "mt-auto" : "mt-4 sm:mt-0"}`} aria-label="Topics">
          {post.tags.map((tag) => (
            <li key={tag}>
              <Link href={`/blog/tag/${tagSlug(tag)}`} prefetch={false} className="tech-pill min-h-8 hover:text-text-primary transition-colors">
                {tag}
              </Link>
            </li>
          ))}
        </ul>
      </div>
    </article>
  );
}
