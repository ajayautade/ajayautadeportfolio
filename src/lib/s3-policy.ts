/**
 * Builds an S3 bucket policy from common cases (CloudFront origin access control, HTTPS only,
 * one VPC endpoint, access for a role or another account, SSE-KMS uploads, public read) and a
 * CORS configuration. Statement shapes follow the examples in the Amazon S3 and CloudFront
 * documentation. Pure functions, so the UI only renders what comes back.
 */

export type Access = "read" | "readwrite";

export interface PolicyInput {
  bucket: string;
  /** Optional key prefix, such as "public/". Narrows the Allow statements to it. */
  prefix: string;
  cloudfront: { enabled: boolean; accountId: string; distributionId: string };
  httpsOnly: boolean;
  vpce: { enabled: boolean; endpointId: string; exceptRoleArn: string };
  grant: { enabled: boolean; principal: string; access: Access };
  requireKms: boolean;
  publicRead: boolean;
}

export const CORS_METHODS = ["GET", "PUT", "POST", "HEAD", "DELETE"] as const;
export type CorsMethod = (typeof CORS_METHODS)[number];

export interface CorsInput {
  origins: string[];
  methods: CorsMethod[];
  allowedHeaders: string[];
  exposeHeaders: string[];
  maxAgeSeconds: number;
}

export interface ExplainedLine {
  sid: string;
  text: string;
}

export interface PolicyResult {
  policy: PolicyDocument;
  policyJson: string;
  terraform: string;
  cli: string;
  lines: ExplainedLine[];
  warnings: string[];
}

export interface CorsResult {
  rules: CorsRule[];
  /** The S3 console's CORS editor takes the bare array of rules. */
  consoleJson: string;
  /** The CLI and API take { "CORSRules": [...] }. */
  cliJson: string;
  terraform: string;
  cli: string;
  warnings: string[];
}

type Json = string | number | boolean | null | Json[] | { [key: string]: Json };

export interface Statement {
  Sid: string;
  Effect: "Allow" | "Deny";
  Principal: "*" | { Service: string } | { AWS: string };
  Action: string | string[];
  Resource: string | string[];
  Condition?: Record<string, Record<string, string | string[]>>;
}

export interface PolicyDocument {
  Version: "2012-10-17";
  Statement: Statement[];
}

export interface CorsRule {
  AllowedHeaders?: string[];
  AllowedMethods: CorsMethod[];
  AllowedOrigins: string[];
  ExposeHeaders?: string[];
  MaxAgeSeconds?: number;
}

/** S3's limit on the size of a bucket policy. */
export const POLICY_MAX_BYTES = 20 * 1024;

/* ------------------------------------------------------------------ */
/* Validation                                                          */
/* ------------------------------------------------------------------ */

const ACCOUNT_RE = /^\d{12}$/;
const DISTRIBUTION_RE = /^[A-Z0-9]{8,20}$/;
const VPCE_RE = /^vpce-[0-9a-f]{8,17}$/;
const PRINCIPAL_ARN_RE = /^arn:aws(?:-cn|-us-gov)?:iam::\d{12}:(?:role|user)\/[\w+=,.@/-]{1,512}$/;
const PRINCIPAL_PATTERN_RE = /^arn:aws(?:-cn|-us-gov)?:iam::\d{12}:(?:role|user)\/[\w+=,.@/*?-]{1,512}$/;

const RESERVED_PREFIXES = ["xn--", "sthree-", "amzn-s3-demo-"];
const RESERVED_SUFFIXES = ["-s3alias", "--ol-s3", ".mrap", "--x-s3", "--table-s3"];

/** Checks a general purpose bucket name against the S3 naming rules. Returns the problem, or null. */
export function bucketNameError(name: string): string | null {
  if (name.length < 3 || name.length > 63) return "Bucket names are 3 to 63 characters long.";
  if (!/^[a-z0-9.-]+$/.test(name)) return "Bucket names use only lowercase letters, numbers, dots and hyphens.";
  if (!/^[a-z0-9]/.test(name) || !/[a-z0-9]$/.test(name)) return "Bucket names start and end with a letter or number.";
  if (name.includes("..")) return "Bucket names cannot have two dots in a row.";
  if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(name)) return "Bucket names cannot look like an IP address.";
  const prefix = RESERVED_PREFIXES.find((p) => name.startsWith(p));
  if (prefix) return `Bucket names cannot start with ${prefix}, which S3 reserves.`;
  const suffix = RESERVED_SUFFIXES.find((s) => name.endsWith(s));
  if (suffix) return `Bucket names cannot end with ${suffix}, which S3 reserves.`;
  return null;
}

/** "images" → "images/", "/a/b/" → "a/b/", "" → "". */
export function normalisePrefix(prefix: string): string {
  const p = prefix.trim().replace(/^\/+/, "");
  if (p === "") return "";
  return p.endsWith("/") ? p : `${p}/`;
}

/** A 12-digit account ID becomes the account's root ARN; a role or user ARN stays as it is. */
export function principalArn(input: string): string | null {
  const value = input.trim();
  if (ACCOUNT_RE.test(value)) return `arn:aws:iam::${value}:root`;
  if (PRINCIPAL_ARN_RE.test(value)) return value;
  return null;
}

const partitionOf = (arn: string) => arn.split(":")[1] ?? "aws";

/* ------------------------------------------------------------------ */
/* Bucket policy                                                       */
/* ------------------------------------------------------------------ */

export function buildPolicy(input: PolicyInput): { error: string } | PolicyResult {
  const bucket = input.bucket.trim();
  const nameError = bucketNameError(bucket);
  if (nameError) return { error: nameError };
  if (/[*?]/.test(input.prefix)) return { error: "Leave wildcards out of the prefix; the generator adds them." };
  const prefix = normalisePrefix(input.prefix);

  const bucketArn = `arn:aws:s3:::${bucket}`;
  const allObjects = `${bucketArn}/*`;
  const scopedObjects = `${bucketArn}/${prefix}*`;
  const where = prefix ? `objects under ${prefix}` : "every object";

  const statements: Statement[] = [];
  const lines: ExplainedLine[] = [];
  const warnings: string[] = [];
  const add = (statement: Statement, text: string) => {
    statements.push(statement);
    lines.push({ sid: statement.Sid, text });
  };

  // Allow statements first, then the Denies that fence everything in.
  if (input.cloudfront.enabled) {
    const accountId = input.cloudfront.accountId.trim();
    const distributionId = input.cloudfront.distributionId.trim().toUpperCase();
    if (!ACCOUNT_RE.test(accountId)) return { error: "The AWS account ID that owns the CloudFront distribution is 12 digits." };
    if (!DISTRIBUTION_RE.test(distributionId))
      return { error: "Enter the CloudFront distribution ID, for example E2QWRUHAPOMQZL (not the d1234.cloudfront.net domain)." };
    const distributionArn = `arn:aws:cloudfront::${accountId}:distribution/${distributionId}`;
    add(
      {
        Sid: "AllowCloudFrontServicePrincipalReadOnly",
        Effect: "Allow",
        Principal: { Service: "cloudfront.amazonaws.com" },
        Action: "s3:GetObject",
        Resource: scopedObjects,
        Condition: { StringEquals: { "AWS:SourceArn": distributionArn } },
      },
      `CloudFront may read ${where}, but only for requests from distribution ${distributionId}.`,
    );
  }

  if (input.grant.enabled) {
    const raw = input.grant.principal.trim();
    const arn = principalArn(raw);
    if (!arn) return { error: "Enter a 12-digit account ID, or the ARN of an IAM role or user (arn:aws:iam::123456789012:role/name)." };
    const isAccount = arn.endsWith(":root");
    const who = isAccount ? `account ${arn.split(":")[4]}` : arn.split(":").slice(5).join(":");
    const writes = input.grant.access === "readwrite";

    add(
      {
        Sid: writes ? "AllowListForReadWriteAccess" : "AllowListForReadAccess",
        Effect: "Allow",
        Principal: { AWS: arn },
        Action: "s3:ListBucket",
        Resource: bucketArn,
        ...(prefix ? { Condition: { StringLike: { "s3:prefix": `${prefix}*` } } } : {}),
      },
      `${capitalise(who)} may list ${prefix ? `keys under ${prefix}` : "the bucket's keys"}.`,
    );
    add(
      {
        Sid: writes ? "AllowObjectReadWrite" : "AllowObjectRead",
        Effect: "Allow",
        Principal: { AWS: arn },
        Action: writes ? ["s3:GetObject", "s3:PutObject", "s3:DeleteObject"] : "s3:GetObject",
        Resource: scopedObjects,
      },
      `${capitalise(who)} may ${writes ? "read, upload and delete" : "read"} ${where}.`,
    );

    if (isAccount)
      warnings.push(
        `Naming a whole account lets that account's administrators pass the access on to any of their roles or users. Name one role instead if you can.`,
      );
    warnings.push(
      "If this principal is in another AWS account, it also needs an IAM policy in its own account that allows these actions on the bucket. A bucket policy alone is not enough across accounts.",
    );
  }

  if (input.publicRead) {
    add(
      {
        Sid: "AllowPublicRead",
        Effect: "Allow",
        Principal: "*",
        Action: "s3:GetObject",
        Resource: scopedObjects,
      },
      `Anyone on the internet may read ${where}, without signing in.`,
    );
    warnings.push(
      "Public read only works after Block Public Access is turned off for this bucket (and for the account, if it is on there). While BlockPublicPolicy is on, S3 refuses to save a public policy.",
    );
    warnings.push(
      "For a website, a private bucket behind CloudFront with origin access control is usually the better choice: HTTPS on your own domain, caching, and no public bucket.",
    );
    if (input.cloudfront.enabled)
      warnings.push("CloudFront access and public read are both on. With origin access control, the bucket does not need to be public.");
  }

  const everything = [bucketArn, allObjects];

  if (input.httpsOnly) {
    add(
      {
        Sid: "DenyInsecureTransport",
        Effect: "Deny",
        Principal: "*",
        Action: "s3:*",
        Resource: everything,
        Condition: { Bool: { "aws:SecureTransport": "false" } },
      },
      "Every request made over plain HTTP is refused, whoever sends it.",
    );
  }

  if (input.vpce.enabled) {
    const endpointId = input.vpce.endpointId.trim().toLowerCase();
    if (!VPCE_RE.test(endpointId)) return { error: "Enter the VPC endpoint ID, for example vpce-1a2b3c4d5e6f7a8b9." };
    const except = input.vpce.exceptRoleArn.trim();
    if (except && !PRINCIPAL_PATTERN_RE.test(except))
      return { error: "The exception must be the ARN of an IAM role or user, for example arn:aws:iam::123456789012:role/admin." };

    const condition: Statement["Condition"] = { StringNotEquals: { "aws:SourceVpce": endpointId } };
    if (except) condition.ArnNotLike = { "aws:PrincipalArn": except };
    add(
      {
        Sid: "DenyAccessOutsideVpcEndpoint",
        Effect: "Deny",
        Principal: "*",
        Action: "s3:*",
        Resource: everything,
        Condition: condition,
      },
      `Every request that does not come through ${endpointId} is refused${except ? `, except from ${except.split(":").slice(5).join(":")}` : ""}.`,
    );
    warnings.push(
      `Requests from the S3 console, your laptop and other AWS services do not come through ${endpointId}, so they are refused too${except ? " unless they use the exception" : ""}. Test with care: if you lock yourself out, the account's root user can still delete the bucket policy.`,
    );
    if (input.cloudfront.enabled)
      warnings.push("CloudFront does not reach S3 through your VPC endpoint, so the endpoint restriction will block it. Use one or the other on this bucket.");
    if (input.publicRead) warnings.push("Public read and the endpoint restriction contradict each other: the Deny wins, so nobody outside the endpoint can read.");
  }

  if (input.requireKms) {
    add(
      {
        Sid: "DenyUploadsWithoutSseKms",
        Effect: "Deny",
        Principal: "*",
        Action: "s3:PutObject",
        Resource: allObjects,
        Condition: { StringNotEquals: { "s3:x-amz-server-side-encryption": "aws:kms" } },
      },
      "Uploads are refused unless they ask for SSE-KMS encryption in the request.",
    );
    warnings.push(
      "Uploads that do not send the x-amz-server-side-encryption: aws:kms header are refused, even if the bucket's default encryption is already SSE-KMS. If you only want every object encrypted with KMS, setting the bucket's default encryption is usually enough.",
    );
    if (input.cloudfront.enabled)
      warnings.push("CloudFront can only serve SSE-KMS objects if the KMS key policy also allows the CloudFront service principal to decrypt with it.");
  }

  if (statements.length === 0) return { error: "Turn on at least one rule for the bucket policy." };

  const policy: PolicyDocument = { Version: "2012-10-17", Statement: statements };
  const policyJson = JSON.stringify(policy, null, 2);
  if (new TextEncoder().encode(JSON.stringify(policy)).length > POLICY_MAX_BYTES)
    warnings.push("This policy is over the 20 KB limit S3 sets for bucket policies.");

  const partitionHint = statements.some((s) => typeof s.Principal === "object" && "AWS" in s.Principal && partitionOf(s.Principal.AWS) !== "aws");
  if (partitionHint) warnings.push("The principal is outside the standard aws partition, but the bucket ARNs use arn:aws. Change them to match.");

  const terraform = `resource "aws_s3_bucket_policy" "this" {
  bucket = "${bucket}"
  policy = jsonencode(${toHcl(policy as unknown as Json, 2)})
}
`;

  const cli = `# Save the policy above as policy.json, then:
aws s3api put-bucket-policy \\
  --bucket ${bucket} \\
  --policy file://policy.json

# Read it back to check:
aws s3api get-bucket-policy --bucket ${bucket} --query Policy --output text
`;

  return { policy, policyJson, terraform, cli, lines, warnings };
}

/* ------------------------------------------------------------------ */
/* CORS                                                                */
/* ------------------------------------------------------------------ */

const ORIGIN_RE = /^https?:\/\/[A-Za-z0-9*.-]+(?::\d{1,5})?$/;
const HEADER_RE = /^[A-Za-z0-9!#$%&'*+.^_`|~-]+$/;

const splitList = (values: string[]) => [...new Set(values.map((v) => v.trim()).filter(Boolean))];

export function buildCors(bucketName: string, input: CorsInput): { error: string } | CorsResult {
  const bucket = bucketName.trim();
  const nameError = bucketNameError(bucket);
  if (nameError) return { error: nameError };

  const origins = splitList(input.origins);
  if (origins.length === 0) return { error: "Add at least one allowed origin, such as https://app.example.com." };
  for (const origin of origins) {
    if (origin === "*") continue;
    if (/\/$/.test(origin) || /^https?:\/\/[^/]+\/./.test(origin))
      return { error: `${origin}: an origin has no path or trailing slash. Browsers send only scheme, host and port.` };
    if (!ORIGIN_RE.test(origin)) return { error: `${origin} is not an origin. Use the form https://app.example.com.` };
    if ((origin.match(/\*/g) ?? []).length > 1) return { error: `${origin}: S3 allows at most one * in each origin.` };
  }

  const methods = CORS_METHODS.filter((m) => input.methods.includes(m));
  if (methods.length === 0) return { error: "Pick at least one allowed method." };

  const allowedHeaders = splitList(input.allowedHeaders);
  for (const h of allowedHeaders) {
    if (!HEADER_RE.test(h)) return { error: `${h} is not a valid header name.` };
    if ((h.match(/\*/g) ?? []).length > 1) return { error: `${h}: S3 allows at most one * in each allowed header.` };
  }
  const exposeHeaders = splitList(input.exposeHeaders);
  for (const h of exposeHeaders) if (!HEADER_RE.test(h) || h.includes("*")) return { error: `${h} is not a header name S3 can expose (no wildcards).` };

  const maxAge = input.maxAgeSeconds;
  if (!Number.isInteger(maxAge) || maxAge < 0) return { error: "Max age is a whole number of seconds." };

  const warnings: string[] = [];
  if (origins.includes("*"))
    warnings.push("* lets any website call the bucket from a browser. List your own origins unless the content is meant for everyone.");
  const insecure = origins.filter((o) => o.startsWith("http://") && !/^http:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?$/.test(o));
  if (insecure.length > 0) warnings.push(`${insecure.join(", ")} ${insecure.length === 1 ? "uses" : "use"} plain HTTP. Use https:// outside local development.`);
  if (methods.some((m) => m === "PUT" || m === "POST" || m === "DELETE"))
    warnings.push("CORS only tells browsers which sites may call the bucket. It grants no permission: uploads still need a presigned URL or credentials that the bucket policy and IAM allow.");
  if ((methods.includes("PUT") || methods.includes("POST")) && !exposeHeaders.map((h) => h.toLowerCase()).includes("etag"))
    warnings.push("Browser code cannot read the ETag response header unless it is exposed. Multipart uploads need it to complete, so add ETag to the exposed headers.");

  const rule: CorsRule = {
    ...(allowedHeaders.length ? { AllowedHeaders: allowedHeaders } : {}),
    AllowedMethods: methods,
    AllowedOrigins: origins,
    ...(exposeHeaders.length ? { ExposeHeaders: exposeHeaders } : {}),
    ...(maxAge > 0 ? { MaxAgeSeconds: maxAge } : {}),
  };
  const rules = [rule];

  const list = (values: string[]) => `[${values.map((v) => hclString(v)).join(", ")}]`;
  const terraform = `resource "aws_s3_bucket_cors_configuration" "this" {
  bucket = "${bucket}"

  cors_rule {
${[
  allowedHeaders.length ? `    allowed_headers = ${list(allowedHeaders)}` : null,
  `    allowed_methods = ${list(methods)}`,
  `    allowed_origins = ${list(origins)}`,
  exposeHeaders.length ? `    expose_headers  = ${list(exposeHeaders)}` : null,
  maxAge > 0 ? `    max_age_seconds = ${maxAge}` : null,
]
  .filter(Boolean)
  .join("\n")}
  }
}
`;

  const cli = `# Save the CORS rules above as cors.json, then:
aws s3api put-bucket-cors \\
  --bucket ${bucket} \\
  --cors-configuration file://cors.json

# Read it back to check:
aws s3api get-bucket-cors --bucket ${bucket}
`;

  return {
    rules,
    consoleJson: JSON.stringify(rules, null, 2),
    cliJson: JSON.stringify({ CORSRules: rules }, null, 2),
    terraform,
    cli,
    warnings,
  };
}

/** The "browser uploads from one domain with presigned URLs" starting point. */
export const PRESIGNED_UPLOAD_CORS: CorsInput = {
  origins: ["https://app.example.com"],
  methods: ["GET", "PUT", "HEAD"],
  allowedHeaders: ["*"],
  exposeHeaders: ["ETag"],
  maxAgeSeconds: 3000,
};

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */

function capitalise(s: string) {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/** A string literal for HCL, with Terraform's template sequences escaped. */
function hclString(s: string): string {
  return JSON.stringify(s).replace(/\$\{/g, () => "$${").replace(/%\{/g, () => "%%{");
}

/** JSON value → HCL expression for jsonencode(), indented for readability. */
export function toHcl(value: Json, indent = 0): string {
  const pad = " ".repeat(indent);
  const inner = " ".repeat(indent + 2);
  if (value === null) return "null";
  if (typeof value === "string") return hclString(value);
  if (typeof value !== "object") return String(value);
  if (Array.isArray(value)) {
    if (value.length === 0) return "[]";
    if (value.every((v) => typeof v !== "object" || v === null)) return `[${value.map((v) => toHcl(v)).join(", ")}]`;
    return `[\n${value.map((v) => `${inner}${toHcl(v, indent + 2)}`).join(",\n")}\n${pad}]`;
  }
  const entries = Object.entries(value);
  if (entries.length === 0) return "{}";
  return `{\n${entries.map(([k, v]) => `${inner}${hclString(k)} = ${toHcl(v, indent + 2)}`).join("\n")}\n${pad}}`;
}
