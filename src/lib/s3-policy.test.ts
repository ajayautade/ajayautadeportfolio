import { describe, expect, it } from "vitest";
import {
  bucketNameError,
  buildCors,
  buildPolicy,
  normalisePrefix,
  PRESIGNED_UPLOAD_CORS,
  principalArn,
  toHcl,
  type CorsInput,
  type PolicyInput,
  type PolicyResult,
  type Statement,
} from "./s3-policy";
import { explainPolicy } from "./iam-policy";

const off: PolicyInput = {
  bucket: "acme-assets",
  prefix: "",
  cloudfront: { enabled: false, accountId: "123456789012", distributionId: "E2QWRUHAPOMQZL" },
  httpsOnly: false,
  vpce: { enabled: false, endpointId: "vpce-1a2b3c4d5e6f7a8b9", exceptRoleArn: "" },
  grant: { enabled: false, principal: "arn:aws:iam::210987654321:role/reader", access: "read" },
  requireKms: false,
  publicRead: false,
};

function build(overrides: Partial<PolicyInput>): PolicyResult {
  const result = buildPolicy({ ...off, ...overrides });
  if ("error" in result) throw new Error(`expected a policy: ${result.error}`);
  return result;
}
const errorOf = (overrides: Partial<PolicyInput>) => {
  const result = buildPolicy({ ...off, ...overrides });
  return "error" in result ? result.error : null;
};
const statements = (r: PolicyResult): Statement[] => {
  const doc = JSON.parse(r.policyJson) as { Version: string; Statement: Statement[] };
  expect(doc.Version).toBe("2012-10-17");
  return doc.Statement;
};
const bySid = (r: PolicyResult, sid: string) => {
  const s = statements(r).find((x) => x.Sid === sid);
  if (!s) throw new Error(`no statement ${sid}`);
  return s;
};

describe("bucketNameError", () => {
  it.each(["acme-assets", "abc", "my.bucket.name", "a".repeat(63), "logs-2026"])("accepts %s", (name) => {
    expect(bucketNameError(name)).toBeNull();
  });

  it.each([
    ["ab", "3 to 63"],
    ["a".repeat(64), "3 to 63"],
    ["Acme", "lowercase"],
    ["acme_assets", "lowercase"],
    ["-acme", "start and end"],
    ["acme.", "start and end"],
    ["acme..assets", "two dots"],
    ["192.168.1.10", "IP address"],
    ["xn--acme", "xn--"],
    ["sthree-acme", "sthree-"],
    ["amzn-s3-demo-bucket", "amzn-s3-demo-"],
    ["acme-s3alias", "-s3alias"],
    ["acme--ol-s3", "--ol-s3"],
    ["acme.mrap", ".mrap"],
    ["acme--x-s3", "--x-s3"],
    ["acme--table-s3", "--table-s3"],
  ])("rejects %s", (name, fragment) => {
    expect(bucketNameError(name)).toContain(fragment);
  });
});

describe("helpers", () => {
  it("normalises prefixes", () => {
    expect(normalisePrefix("")).toBe("");
    expect(normalisePrefix("  ")).toBe("");
    expect(normalisePrefix("images")).toBe("images/");
    expect(normalisePrefix("/a/b/")).toBe("a/b/");
  });

  it("turns account IDs into root ARNs and keeps role and user ARNs", () => {
    expect(principalArn("123456789012")).toBe("arn:aws:iam::123456789012:root");
    expect(principalArn("arn:aws:iam::123456789012:role/app/reader")).toBe("arn:aws:iam::123456789012:role/app/reader");
    expect(principalArn("arn:aws:iam::123456789012:user/ci")).toBe("arn:aws:iam::123456789012:user/ci");
    expect(principalArn("12345")).toBeNull();
    expect(principalArn("arn:aws:iam::123456789012:group/devs")).toBeNull();
    expect(principalArn("arn:aws:s3:::bucket")).toBeNull();
  });

  it("writes HCL for jsonencode with template sequences escaped", () => {
    expect(toHcl({ a: "x", b: ["y", "z"], c: { "d:e": "${f}" } })).toBe(
      '{\n  "a" = "x"\n  "b" = ["y", "z"]\n  "c" = {\n    "d:e" = "$${f}"\n  }\n}',
    );
  });
});

describe("buildPolicy: validation", () => {
  it("needs at least one rule", () => {
    expect(errorOf({})).toContain("at least one rule");
  });

  it("checks the bucket name first", () => {
    expect(errorOf({ bucket: "Bad_Name", httpsOnly: true })).toContain("lowercase");
  });

  it("rejects wildcards in the prefix", () => {
    expect(errorOf({ prefix: "public/*", publicRead: true })).toContain("wildcards");
  });

  it("validates CloudFront inputs", () => {
    expect(errorOf({ cloudfront: { enabled: true, accountId: "1234", distributionId: "E2QWRUHAPOMQZL" } })).toContain("12 digits");
    expect(errorOf({ cloudfront: { enabled: true, accountId: "123456789012", distributionId: "d111111abcdef8.cloudfront.net" } })).toContain(
      "distribution ID",
    );
  });

  it("validates the VPC endpoint and the exception ARN", () => {
    expect(errorOf({ vpce: { enabled: true, endpointId: "vpc-123", exceptRoleArn: "" } })).toContain("VPC endpoint ID");
    expect(errorOf({ vpce: { enabled: true, endpointId: "vpce-1a2b3c4d", exceptRoleArn: "admin" } })).toContain("exception");
  });

  it("validates the principal", () => {
    expect(errorOf({ grant: { enabled: true, principal: "bob", access: "read" } })).toContain("12-digit account ID");
  });
});

describe("buildPolicy: statements", () => {
  it("builds the CloudFront origin access control statement from the AWS example", () => {
    const r = build({ cloudfront: { enabled: true, accountId: "123456789012", distributionId: "e2qwruhapomqzl" } });
    expect(statements(r)).toEqual([
      {
        Sid: "AllowCloudFrontServicePrincipalReadOnly",
        Effect: "Allow",
        Principal: { Service: "cloudfront.amazonaws.com" },
        Action: "s3:GetObject",
        Resource: "arn:aws:s3:::acme-assets/*",
        Condition: { StringEquals: { "AWS:SourceArn": "arn:aws:cloudfront::123456789012:distribution/E2QWRUHAPOMQZL" } },
      },
    ]);
    expect(r.lines[0].text).toContain("E2QWRUHAPOMQZL");
  });

  it("denies plain HTTP on the bucket and every object", () => {
    const s = bySid(build({ httpsOnly: true }), "DenyInsecureTransport");
    expect(s.Effect).toBe("Deny");
    expect(s.Principal).toBe("*");
    expect(s.Action).toBe("s3:*");
    expect(s.Resource).toEqual(["arn:aws:s3:::acme-assets", "arn:aws:s3:::acme-assets/*"]);
    expect(s.Condition).toEqual({ Bool: { "aws:SecureTransport": "false" } });
  });

  it("denies requests outside the VPC endpoint, with an optional exception", () => {
    const plain = bySid(build({ vpce: { enabled: true, endpointId: "VPCE-1A2B3C4D5E6F7A8B9", exceptRoleArn: "" } }), "DenyAccessOutsideVpcEndpoint");
    expect(plain.Condition).toEqual({ StringNotEquals: { "aws:SourceVpce": "vpce-1a2b3c4d5e6f7a8b9" } });

    const r = build({ vpce: { enabled: true, endpointId: "vpce-1a2b3c4d", exceptRoleArn: "arn:aws:iam::123456789012:role/admin" } });
    expect(bySid(r, "DenyAccessOutsideVpcEndpoint").Condition).toEqual({
      StringNotEquals: { "aws:SourceVpce": "vpce-1a2b3c4d" },
      ArnNotLike: { "aws:PrincipalArn": "arn:aws:iam::123456789012:role/admin" },
    });
    expect(r.warnings.join(" ")).toContain("root user can still delete the bucket policy");
  });

  it("grants read access to a role: list on the bucket, get on objects", () => {
    const r = build({ grant: { enabled: true, principal: "arn:aws:iam::210987654321:role/reader", access: "read" } });
    expect(bySid(r, "AllowListForReadAccess")).toMatchObject({
      Principal: { AWS: "arn:aws:iam::210987654321:role/reader" },
      Action: "s3:ListBucket",
      Resource: "arn:aws:s3:::acme-assets",
    });
    expect(bySid(r, "AllowListForReadAccess").Condition).toBeUndefined();
    expect(bySid(r, "AllowObjectRead")).toMatchObject({ Action: "s3:GetObject", Resource: "arn:aws:s3:::acme-assets/*" });
    expect(r.warnings.join(" ")).toContain("another AWS account");
  });

  it("grants read and write, and narrows everything to the prefix", () => {
    const r = build({ prefix: "uploads", grant: { enabled: true, principal: "210987654321", access: "readwrite" } });
    expect(bySid(r, "AllowListForReadWriteAccess")).toMatchObject({
      Principal: { AWS: "arn:aws:iam::210987654321:root" },
      Condition: { StringLike: { "s3:prefix": "uploads/*" } },
    });
    expect(bySid(r, "AllowObjectReadWrite")).toMatchObject({
      Action: ["s3:GetObject", "s3:PutObject", "s3:DeleteObject"],
      Resource: "arn:aws:s3:::acme-assets/uploads/*",
    });
    expect(r.warnings.join(" ")).toContain("Naming a whole account");
  });

  it("requires SSE-KMS on uploads and explains the missing-header case", () => {
    const r = build({ requireKms: true });
    expect(bySid(r, "DenyUploadsWithoutSseKms")).toMatchObject({
      Effect: "Deny",
      Action: "s3:PutObject",
      Resource: "arn:aws:s3:::acme-assets/*",
      Condition: { StringNotEquals: { "s3:x-amz-server-side-encryption": "aws:kms" } },
    });
    expect(r.warnings.join(" ")).toContain("even if the bucket's default encryption is already SSE-KMS");
  });

  it("allows public read with the Block Public Access warning", () => {
    const r = build({ publicRead: true, prefix: "site/" });
    expect(bySid(r, "AllowPublicRead")).toMatchObject({ Principal: "*", Action: "s3:GetObject", Resource: "arn:aws:s3:::acme-assets/site/*" });
    expect(r.warnings.join(" ")).toContain("Block Public Access");
  });

  it("puts Allows before Denies and keeps Sids unique when everything is on", () => {
    const r = build({
      cloudfront: { ...off.cloudfront, enabled: true },
      httpsOnly: true,
      grant: { ...off.grant, enabled: true },
      requireKms: true,
      publicRead: true,
    });
    const all = statements(r);
    const effects = all.map((s) => s.Effect);
    expect(effects.lastIndexOf("Allow")).toBeLessThan(effects.indexOf("Deny"));
    expect(new Set(all.map((s) => s.Sid)).size).toBe(all.length);
    expect(r.lines.map((l) => l.sid)).toEqual(all.map((s) => s.Sid));
    expect(r.warnings.join(" ")).toContain("does not need to be public");
    expect(r.warnings.join(" ")).toContain("KMS key policy");
  });

  it("warns when CloudFront and the endpoint restriction conflict", () => {
    const r = build({ cloudfront: { ...off.cloudfront, enabled: true }, vpce: { ...off.vpce, enabled: true } });
    expect(r.warnings.join(" ")).toContain("CloudFront does not reach S3 through your VPC endpoint");
  });

  it("writes Terraform and CLI output for the same bucket", () => {
    const r = build({ httpsOnly: true });
    expect(r.terraform).toContain('resource "aws_s3_bucket_policy" "this"');
    expect(r.terraform).toContain('bucket = "acme-assets"');
    expect(r.terraform).toContain('"aws:SecureTransport" = "false"');
    expect(r.cli).toContain("aws s3api put-bucket-policy");
    expect(r.cli).toContain("--bucket acme-assets");
  });

  it("produces policies the IAM explainer reads as resource policies", () => {
    const combos: Partial<PolicyInput>[] = [
      { httpsOnly: true },
      { cloudfront: { ...off.cloudfront, enabled: true }, httpsOnly: true },
      { grant: { ...off.grant, enabled: true, access: "readwrite" }, prefix: "data/" },
      { vpce: { ...off.vpce, enabled: true, exceptRoleArn: "arn:aws:iam::123456789012:role/admin" } },
      { requireKms: true, publicRead: true },
    ];
    for (const combo of combos) {
      const r = build(combo);
      const explained = explainPolicy(r.policyJson);
      if ("error" in explained) throw new Error(explained.error);
      expect(explained.kind).toBe("resource");
      expect(explained.statements).toHaveLength(statements(r).length);
    }
  });
});

describe("buildCors", () => {
  const cors = (overrides: Partial<CorsInput> = {}) => buildCors("acme-assets", { ...PRESIGNED_UPLOAD_CORS, ...overrides });
  const ok = (overrides: Partial<CorsInput> = {}) => {
    const r = cors(overrides);
    if ("error" in r) throw new Error(r.error);
    return r;
  };
  const err = (overrides: Partial<CorsInput>) => {
    const r = cors(overrides);
    return "error" in r ? r.error : null;
  };

  it("builds the presigned upload preset", () => {
    const r = ok();
    expect(JSON.parse(r.consoleJson)).toEqual([
      {
        AllowedHeaders: ["*"],
        AllowedMethods: ["GET", "PUT", "HEAD"],
        AllowedOrigins: ["https://app.example.com"],
        ExposeHeaders: ["ETag"],
        MaxAgeSeconds: 3000,
      },
    ]);
    expect(JSON.parse(r.cliJson)).toEqual({ CORSRules: JSON.parse(r.consoleJson) });
    expect(r.terraform).toContain('allowed_origins = ["https://app.example.com"]');
    expect(r.terraform).toContain("max_age_seconds = 3000");
    expect(r.cli).toContain("aws s3api put-bucket-cors");
    expect(r.warnings.join(" ")).toContain("grants no permission");
  });

  it("drops empty optional fields and duplicate entries", () => {
    const r = ok({ methods: ["GET"], allowedHeaders: [], exposeHeaders: [" "], maxAgeSeconds: 0, origins: ["https://a.com", "https://a.com"] });
    expect(r.rules).toEqual([{ AllowedMethods: ["GET"], AllowedOrigins: ["https://a.com"] }]);
    expect(r.terraform).not.toContain("allowed_headers");
    expect(r.terraform).not.toContain("max_age_seconds");
  });

  it("orders methods consistently", () => {
    expect(ok({ methods: ["DELETE", "GET"] }).rules[0].AllowedMethods).toEqual(["GET", "DELETE"]);
  });

  it("accepts one wildcard per origin and warns on * and plain HTTP", () => {
    expect(ok({ origins: ["https://*.example.com"] }).rules[0].AllowedOrigins).toEqual(["https://*.example.com"]);
    expect(ok({ origins: ["*"] }).warnings.join(" ")).toContain("any website");
    expect(ok({ origins: ["http://example.com"] }).warnings.join(" ")).toContain("plain HTTP");
    expect(ok({ origins: ["http://localhost:3000"] }).warnings.join(" ")).not.toContain("plain HTTP");
  });

  it("rejects bad origins, methods, headers and max age", () => {
    expect(err({ origins: [] })).toContain("at least one allowed origin");
    expect(err({ origins: ["https://app.example.com/"] })).toContain("trailing slash");
    expect(err({ origins: ["https://app.example.com/path"] })).toContain("no path");
    expect(err({ origins: ["app.example.com"] })).toContain("not an origin");
    expect(err({ origins: ["https://*.*.example.com"] })).toContain("at most one *");
    expect(err({ methods: [] })).toContain("at least one allowed method");
    expect(err({ allowedHeaders: ["bad header"] })).toContain("not a valid header");
    expect(err({ exposeHeaders: ["x-*"] })).toContain("no wildcards");
    expect(err({ maxAgeSeconds: -1 })).toContain("whole number");
    expect(err({ maxAgeSeconds: 1.5 })).toContain("whole number");
  });

  it("asks for ETag to be exposed when uploads are allowed", () => {
    expect(ok({ exposeHeaders: [] }).warnings.join(" ")).toContain("ETag");
    expect(ok({ methods: ["GET"], exposeHeaders: [] }).warnings.join(" ")).not.toContain("ETag");
  });

  it("checks the bucket name", () => {
    expect(buildCors("No", PRESIGNED_UPLOAD_CORS)).toHaveProperty("error");
  });
});
