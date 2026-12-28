import { relatedPosts, type PostMeta } from "./posts";
import { getTool, toolPath, toolsForPost } from "./tools";

export interface NextStep {
  /** Words before the link. */
  intro: string;
  title: string;
  href: string;
}

/** Articles with several matching tools, where the first one listed is not the one the reader needs. */
export const bestTool: Record<string, string> = {
  "kubernetes-forbidden-rbac-error": "kubernetes-rbac-generator",
  "kubernetes-imagepullbackoff": "kubernetes-pod-troubleshooter",
  "github-actions-lockfile": "github-actions-workflow-checker",
  "aws-nat-gateway-cost": "aws-cost-estimator",
};

/**
 * The one page to offer a reader who got the answer from "In short" and is about to leave:
 * the free tool that goes with the article, or else the closest related article.
 */
export function nextStepFor(post: PostMeta): NextStep | undefined {
  const tool = getTool(bestTool[post.slug] ?? "") ?? toolsForPost(post.slug, 1)[0];
  if (tool) return { intro: "Free tool for this:", title: tool.title, href: toolPath(tool.slug) };
  const [related] = relatedPosts(post, 1);
  return related && { intro: "Read next:", title: related.title, href: `/blog/${related.slug}` };
}
