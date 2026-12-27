import type { Metadata } from "next";
import Link from "next/link";
import ToolShell from "@/components/tools/ToolShell";
import S3PolicyGenerator from "@/components/tools/S3PolicyGenerator";
import { site } from "@/lib/site";
import type { Faq } from "@/lib/faq";

const title = "S3 Bucket Policy Generator and CORS Builder";
const description =
  "Free S3 bucket policy generator: CloudFront OAC, HTTPS only, VPC endpoint, IP allowlist, cross-account, KMS and public read, plus CORS. JSON, Terraform or CLI.";
const path = "/tools/s3-bucket-policy-generator";

const faqs: Faq[] = [
  {
    q: "What is the difference between a bucket policy and an IAM policy?",
    a: "A bucket policy is attached to the bucket and says who may use it, including other accounts and services such as CloudFront. An IAM policy is attached to a user or role and says what that identity may do. Inside one account, an Allow in either is enough, and a Deny in either wins.",
  },
  {
    q: "Why do I still get a 403 after adding CORS?",
    a: "CORS only tells the browser which sites may read the response. It grants no access. A 403 comes from the bucket policy, the IAM policy or Block Public Access, so fix the permission first.",
  },
];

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
      faqs={faqs}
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
          title: "IP and organization fences",
          body: (
            <>
              The IP rule denies requests whose <code>aws:SourceIp</code> is not in your list. Requests through a VPC
              endpoint carry no <code>aws:SourceIp</code> at all, so list those endpoints too (<code>aws:SourceVpce</code>)
              or they are refused. The organization rule denies principals whose <code>aws:PrincipalOrgID</code> is not
              yours. Both add <code>aws:PrincipalIsAWSService</code> set to <code>false</code>, the exception AWS
              recommends, so services that use their own service principal, such as CloudFront with OAC or CloudTrail,
              are not blocked by the Deny.
            </>
          ),
        },
        {
          title: "One KMS key, and 404s through CloudFront",
          body: (
            <>
              With a key ARN, uploads must name that key in{" "}
              <code>x-amz-server-side-encryption-aws-kms-key-id</code>; asking for <code>aws:kms</code> without a key
              uses the AWS managed key <code>aws/s3</code> and is refused. For CloudFront, S3 answers a missing object
              with 403 unless the caller may list the bucket. Granting CloudFront <code>s3:ListBucket</code> turns those
              into 404s, but set a default root object, or the root URL can show a listing of your keys.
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
