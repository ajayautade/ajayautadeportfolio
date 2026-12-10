import { ogContentType, ogImage, ogSize } from "@/lib/og";
import { getTag, tags } from "@/lib/posts";

export const alt = "Articles by Ajay Autade";
export const size = ogSize;
export const contentType = ogContentType;

export function generateStaticParams() {
  return tags.map((tag) => ({ tag: tag.slug }));
}

export default async function Image({ params }: { params: Promise<{ tag: string }> }) {
  const { tag: slug } = await params;
  const tag = getTag(slug);
  if (!tag) return ogImage({ eyebrow: "Blog", title: "DevOps blog" });
  const count = tag.posts.length;
  return ogImage({ eyebrow: "Blog", title: `${tag.name} articles`, detail: `${count} ${count === 1 ? "article" : "articles"} by Ajay Autade.` });
}
