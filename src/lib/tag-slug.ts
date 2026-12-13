/** "CI/CD" → "ci-cd", "AWS S3" → "aws-s3". Used in /blog/tag/[tag] URLs. */
export const tagSlug = (tag: string) =>
  tag
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
