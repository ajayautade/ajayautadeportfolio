/**
 * Builds an S3 bucket policy from common cases (CloudFront origin access control, HTTPS only,
 * one VPC endpoint, an IP allowlist, organization-only access, access for a role or another
 * account, SSE-KMS uploads with an optional specific key, public read) and a CORS configuration. Statement shapes follow the examples in the Amazon S3 and CloudFront
 * documentation. Pure functions, so the UI only renders what comes back.
 */

export type Access = "read" | "readwrite";

export interface PolicyInput {
  bucket: string;
  /** Optional key prefix, such as "public/". Narrows the Allow statements to it. */
  prefix: string;
  cloudfront: {
    enabled: boolean;
    accountId: string;
    distributionId: string;
    /** Also let CloudFront list the bucket, so missing objects return 404 instead of 403. */
    listBucket?: boolean;
  };
  httpsOnly: boolean;
  vpce: { enabled: boolean; endpointId: string; exceptRoleArn: string };
  /** Refuse requests that do not come from one of these addresses or ranges (or, optionally, these VPC endpoints). */
  ipAllow?: { enabled: boolean; cidrs: string[]; endpointIds: string[] };
  /** Refuse requests from principals outside this AWS Organizations organization. */
  org?: { enabled: boolean; orgId: string };
  grant: { enabled: boolean; principal: string; access: Access };
  requireKms: boolean;
  /** With requireKms: the only KMS key uploads may use, as a key ARN. */
  kmsKeyArn?: string;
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

const ORG_ID_RE = /^o-[a-z0-9]{10,32}$/;
const KMS_KEY_ARN_RE =
  /^arn:aws(?:-cn|-us-gov)?:kms:[a-z]{2}(?:-[a-z]+)+-\d:\d{12}:key\/(?:mrk-[0-9a-f]{32}|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/;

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

/** Parses an IPv4 address into a string of 32 "0"/"1" characters, or null. */
function ipv4Bits(ip: string): string | null {
  const parts = ip.split(".");
  if (parts.length !== 4) return null;
  let bits = "";
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part) || Number(part) > 255 || (part.length > 1 && part.startsWith("0"))) return null;
    bits += Number(part).toString(2).padStart(8, "0");
  }
  return bits;
}

/** Parses an IPv6 address (with at most one ::) into a string of 128 "0"/"1" characters, or null. */
function ipv6Bits(ip: string): string | null {
  if (!/^[0-9a-fA-F:]+$/.test(ip) || (ip.match(/::/g) ?? []).length > 1) return null;
  const [head, tail] = ip.includes("::") ? ip.split("::") : [ip, null];
  const left = head === "" ? [] : head.split(":");
  const right = tail === null || tail === "" ? [] : tail.split(":");
  const missing = 8 - left.length - right.length;
  if (tail === null ? missing !== 0 : missing < 1) return null;
  const groups = [...left, ...Array<string>(tail === null ? 0 : missing).fill("0"), ...right];
  let bits = "";
  for (const group of groups) {
    if (!/^[0-9a-fA-F]{1,4}$/.test(group)) return null;
    bits += parseInt(group, 16).toString(2).padStart(16, "0");
  }
  return bits;
}

export interface ParsedCidr {
  /** As written, trimmed. */
  cidr: string;
  version: 4 | 6;
  prefix: number;
  /** Set when the address has bits beyond the prefix, e.g. 203.0.113.7/24; holds the range's first address. */
  network?: string;
}

const chunk = (bits: string, size: number) =>
  Array.from({ length: bits.length / size }, (_, i) => parseInt(bits.slice(i * size, (i + 1) * size), 2));

function formatV4(bits: string): string {
  return chunk(bits, 8).join(".");
}

function formatV6(bits: string): string {
  const groups = chunk(bits, 16).map((g) => g.toString(16));
  // Compress the longest run of two or more zero groups to ::.
  let best = { at: -1, len: 1 };
  for (let i = 0; i < 8; ) {
    let j = i;
    while (j < 8 && groups[j] === "0") j++;
    if (j - i > best.len) best = { at: i, len: j - i };
    i = j === i ? i + 1 : j;
  }
  if (best.at < 0) return groups.join(":");
  return `${groups.slice(0, best.at).join(":")}::${groups.slice(best.at + best.len).join(":")}`;
}

/**
 * Checks one entry for aws:SourceIp: an IPv4 or IPv6 address or CIDR range. IAM treats a bare
 * address as /32 (IPv4). Returns the parsed range or an error message.
 */
export function parseCidr(input: string): ParsedCidr | { error: string } {
  const cidr = input.trim();
  const [address, prefixText, extra] = cidr.split("/");
  if (extra !== undefined || address === "") return { error: `${cidr} is not an IP address or CIDR range.` };
  const v4 = ipv4Bits(address);
  const v6 = v4 === null && address.includes(":") ? ipv6Bits(address) : null;
  if (v4 === null && v6 === null)
    return { error: `${cidr} is not an IP address or CIDR range. Use the form 203.0.113.0/24 or 2001:db8::/32.` };
  const version = v4 !== null ? 4 : 6;
  const width = version === 4 ? 32 : 128;
  if (prefixText !== undefined && !/^\d{1,3}$/.test(prefixText))
    return { error: `${cidr}: the prefix after / is a number from 0 to ${width}.` };
  const prefix = prefixText === undefined ? width : Number(prefixText);
  if (prefix > width) return { error: `${cidr}: an IPv${version} prefix is at most /${width}.` };
  const bits = (v4 ?? v6) as string;
  const parsed: ParsedCidr = { cidr, version, prefix };
  if (bits.slice(prefix).includes("1")) {
    const net = bits.slice(0, prefix).padEnd(width, "0");
    parsed.network = `${version === 4 ? formatV4(net) : formatV6(net)}/${prefix}`;
  }
  return parsed;
}

/** True for the private IPv4 ranges (RFC 1918) and IPv6 unique local addresses (fc00::/7). */
function isPrivateRange(p: ParsedCidr): boolean {
  const address = p.cidr.split("/")[0];
  if (p.version === 6) return /^f[cd]/i.test(address);
  const [a, b] = address.split(".").map(Number);
  return a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
}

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
    if (input.cloudfront.listBucket) {
      add(
        {
          Sid: "AllowCloudFrontServicePrincipalListBucket",
          Effect: "Allow",
          Principal: { Service: "cloudfront.amazonaws.com" },
          Action: "s3:ListBucket",
          Resource: bucketArn,
          Condition: { StringEquals: { "AWS:SourceArn": distributionArn } },
        },
        `CloudFront may list the bucket's keys for distribution ${distributionId}, so a missing object returns 404 Not Found instead of 403 Access Denied.`,
      );
      warnings.push(
        "With list permission, a request for the root of the distribution can return a listing of the bucket's keys if no default root object is set. Set one (such as index.html) on the distribution. The listing permission covers the whole bucket, not only the prefix.",
      );
    }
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

  if (input.ipAllow?.enabled) {
    const ranges: ParsedCidr[] = [];
    for (const entry of splitList(input.ipAllow.cidrs)) {
      const parsed = parseCidr(entry);
      if ("error" in parsed) return { error: parsed.error };
      if (parsed.network) return { error: `${parsed.cidr} has bits set past the /${parsed.prefix} prefix. Did you mean ${parsed.network}?` };
      ranges.push(parsed);
    }
    if (ranges.length === 0) return { error: "Add at least one IP address or CIDR range to allow, such as 203.0.113.0/24." };
    const endpoints = splitList(input.ipAllow.endpointIds).map((id) => id.toLowerCase());
    const badEndpoint = endpoints.find((id) => !VPCE_RE.test(id));
    if (badEndpoint) return { error: `${badEndpoint} is not a VPC endpoint ID. Use the form vpce-1a2b3c4d5e6f7a8b9.` };

    const condition: Statement["Condition"] = { NotIpAddress: { "aws:SourceIp": oneOrMany(ranges.map((r) => r.cidr)) } };
    if (endpoints.length > 0) condition.StringNotEqualsIfExists = { "aws:SourceVpce": oneOrMany(endpoints) };
    condition.BoolIfExists = { "aws:PrincipalIsAWSService": "false" };
    add(
      {
        Sid: "DenyRequestsFromOutsideAllowedIps",
        Effect: "Deny",
        Principal: "*",
        Action: "s3:*",
        Resource: everything,
        Condition: condition,
      },
      `Every request from an address outside ${ranges.length === 1 ? ranges[0].cidr : `the ${ranges.length} allowed ranges`}${
        endpoints.length > 0 ? ` that does not come through ${endpoints.length === 1 ? endpoints[0] : "one of the listed VPC endpoints"}` : ""
      } is refused. AWS services that call S3 with their own service principal, such as CloudFront with origin access control, are not affected.`,
    );
    warnings.push(
      `Requests through a VPC endpoint carry no aws:SourceIp, so they are refused${endpoints.length > 0 ? " unless they use one of the listed endpoints" : ". List your endpoints with the rule if your workloads reach S3 that way"}. Requests that other AWS services send with your credentials on your behalf are refused too, because S3 does not see your address on them. Test before you rely on it: if you lock yourself out, the account's root user can still delete the bucket policy.`,
    );
    const privateRanges = ranges.filter(isPrivateRange);
    if (privateRanges.length > 0)
      warnings.push(
        `${privateRanges.map((r) => r.cidr).join(", ")} ${privateRanges.length === 1 ? "is a private range" : "are private ranges"}. These never match: requests through a VPC endpoint carry no aws:SourceIp, and requests through a NAT gateway or the internet arrive from a public address. Allow the VPC endpoint instead.`,
      );
    if (ranges.some((r) => r.prefix === 0)) warnings.push("A /0 range matches every address of that IP version, so it does not restrict anything.");
    if (input.vpce.enabled && !endpoints.includes(input.vpce.endpointId.trim().toLowerCase()))
      warnings.push(
        `The VPC endpoint rule only lets requests through ${input.vpce.endpointId.trim()}, and those carry no source IP, so the IP allowlist refuses them. Add the endpoint to the allowlist rule, or together the two Denies refuse almost everything.`,
      );
    if (input.publicRead) warnings.push("Public read and the IP allowlist combine: only visitors from the allowed addresses can read.");
  }

  if (input.org?.enabled) {
    const orgId = input.org.orgId.trim();
    if (!ORG_ID_RE.test(orgId))
      return { error: "Enter the organization ID: o- followed by 10 to 32 lowercase letters or digits, for example o-a1b2c3d4e5. Find it in the AWS Organizations console." };
    add(
      {
        Sid: "DenyPrincipalsOutsideOrganization",
        Effect: "Deny",
        Principal: "*",
        Action: "s3:*",
        Resource: everything,
        Condition: {
          StringNotEqualsIfExists: { "aws:PrincipalOrgID": orgId },
          BoolIfExists: { "aws:PrincipalIsAWSService": "false" },
        },
      },
      `Every request from a principal outside organization ${orgId} is refused, including anonymous requests. AWS services that call S3 with their own service principal are not affected, but they still need an Allow.`,
    );
    warnings.push(
      "Without the aws:PrincipalIsAWSService exception, this Deny would also block AWS services that write to or read from the bucket with their own service principal, such as CloudTrail log delivery or CloudFront with origin access control. The exception lets them past this statement only; they still need their own Allow.",
    );
    if (input.grant.enabled)
      warnings.push("The role or account you give access to must belong to this organization, or the organization rule refuses it.");
    if (input.publicRead) warnings.push("Public read and the organization rule contradict each other: anonymous requests have no organization, so the Deny refuses them.");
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

    const keyArn = (input.kmsKeyArn ?? "").trim();
    if (keyArn) {
      if (/:alias\//.test(keyArn))
        return { error: "Use the key ARN (arn:aws:kms:region:account:key/key-id), not an alias. The policy has to name the key itself." };
      if (!KMS_KEY_ARN_RE.test(keyArn))
        return { error: "Enter a KMS key ARN, for example arn:aws:kms:us-east-1:123456789012:key/1234abcd-12ab-34cd-56ef-1234567890ab." };
      add(
        {
          Sid: "DenyUploadsWithOtherKmsKey",
          Effect: "Deny",
          Principal: "*",
          Action: "s3:PutObject",
          Resource: allObjects,
          Condition: { StringNotEquals: { "s3:x-amz-server-side-encryption-aws-kms-key-id": keyArn } },
        },
        `Uploads are refused unless they are encrypted with KMS key ${keyArn.split("/").pop()}.`,
      );
      warnings.push(
        "Clients must send both headers: x-amz-server-side-encryption: aws:kms and x-amz-server-side-encryption-aws-kms-key-id with this key's full ARN. If a request asks for aws:kms but names no key, S3 uses the AWS managed key aws/s3, which does not match, so the upload is refused. S3 Bucket Keys do not change this; they only cut the number of calls S3 makes to KMS.",
      );
      warnings.push(
        "The key must be a symmetric key in the same Region as the bucket, and uploaders need kms:GenerateDataKey on it (plus kms:Decrypt for multipart uploads and for reading).",
      );
    }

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
  const kmsKey = input.requireKms ? (input.kmsKeyArn ?? "").trim() : "";
  if (kmsKey && partitionOf(kmsKey) !== "aws")
    warnings.push("The KMS key is outside the standard aws partition, but the bucket ARNs use arn:aws. Change them to match.");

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

/** One value stays a string, as in the AWS examples; several become a list. */
const oneOrMany = (values: string[]): string | string[] => (values.length === 1 ? values[0] : values);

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
