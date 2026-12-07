import type { Metadata } from "next";
import Link from "next/link";
import ToolShell from "@/components/tools/ToolShell";
import S3PolicyGenerator from "@/components/tools/S3PolicyGenerator";
import { site } from "@/lib/site";

const title = "S3 Bucket Policy Generator and CORS Configuration Builder";
const description =
  "Free S3 bucket policy generator: CloudFront origin access control, HTTPS only, one VPC endpoint, cross-account access, SSE-KMS uploads and public read, plus an S3 CORS configuration. JSON, Terraform or AWS CLI.";
const path = "/tools/s3-bucket-policy-generator";

export const metadata: Metadata = {
  title,
  description,
  alternates: { canonical: path },
  openGraph: { title: `${title} | ${site.name}`, description, url: path },
};

export default function S3PolicyPage() {
  return (
    <ToolShell
      slug="s3-bucket-policy-generator"
      lead="Tick the rules your bucket needs and get one bucket policy that combines them, plus a CORS configuration for browser access, in JSON, Terraform or CLI form."
      description={description}
      notesHeading="Bucket policies, briefly"
      notes={[
        {
          title: "Origin access control, not a public bucket",
          body: (
            <>
              With CloudFront origin access control (OAC), the bucket stays private and only lets the{" "}
              <code>cloudfront.amazonaws.com</code> service read from it, for requests from your distribution. The{" "}
              <code>AWS:SourceArn</code> condition is what ties it to your distribution and not anyone else&apos;s. OAC
              replaces the older origin access identity (OAI), and AWS recommends it for new setups.
            </>
          ),
        },
        {
          title: "Deny statements win",
          body: (
            <>
              S3 evaluates every statement, and an explicit <code>Deny</code> overrides any <code>Allow</code>. That is why
              HTTPS-only and VPC endpoint rules are written as Denies for everyone (<code>&quot;Principal&quot;: &quot;*&quot;</code>
              ): they fence in every request, including ones IAM policies would otherwise allow.
            </>
          ),
        },
        {
          title: "Block Public Access",
          body: (
            <>
              Block Public Access is on by default for new buckets. While its <code>BlockPublicPolicy</code> setting is on,
              S3 refuses to save a policy that makes the bucket public, so the public read rule only works after you turn
              it off for the bucket. CloudFront with OAC gives you a website without doing that.
            </>
          ),
        },
        {
          title: "CORS is not a permission",
          body: (
            <>
              A CORS rule only tells browsers which other sites may call the bucket. It grants nothing on its own: an
              upload from the browser still needs a presigned URL or credentials that the bucket policy and IAM allow. Add{" "}
              <code>ETag</code> to the exposed headers if the browser does multipart uploads, because it has to read each
              part&apos;s ETag to finish.
            </>
          ),
        },
        {
          title: "Check what you paste",
          body: (
            <>
              Paste any policy into the <Link href="/tools/iam-policy-explainer">IAM policy explainer</Link> to read it back
              statement by statement. For buckets that hold backups or Terraform state, see{" "}
              <Link href="/blog/terraform-remote-state-s3-locking">Terraform remote state on S3 with locking</Link> and{" "}
              <Link href="/blog/mysql-backup-to-s3-bash-cron">automated MySQL backups to S3</Link>.
            </>
          ),
        },
      ]}
    >
      <S3PolicyGenerator />
    </ToolShell>
  );
}
