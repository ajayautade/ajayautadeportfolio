import { describe, expect, it } from "vitest";
import { buildPolicy, parseCidr, type PolicyInput, type PolicyResult, type Statement } from "./s3-policy";
import { explainPolicy } from "./iam-policy";

/** Tests for the IP allowlist, organization, specific KMS key and CloudFront listing rules. */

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
const statements = (r: PolicyResult): Statement[] => (JSON.parse(r.policyJson) as { Statement: Statement[] }).Statement;
const bySid = (r: PolicyResult, sid: string) => {
  const s = statements(r).find((x) => x.Sid === sid);
  if (!s) throw new Error(`no statement ${sid}`);
  return s;
};

describe("parseCidr", () => {
  it.each([
    ["203.0.113.0/24", 4, 24],
    ["198.51.100.7", 4, 32],
    ["2001:db8::/32", 6, 32],
    ["2001:DB8:1234:5678::/64", 6, 64],
    ["::1", 6, 128],
    ["0.0.0.0/0", 4, 0],
  ] as const)("accepts %s", (cidr, version, prefix) => {
    const r = parseCidr(cidr);
    if ("error" in r) throw new Error(r.error);
    expect(r).toMatchObject({ version, prefix });
    expect(r.network).toBeUndefined();
  });

  it.each([
    "",
    "203.0.113",
    "256.1.1.1",
    "203.0.113.0/33",
    "2001:db8::/129",
    "1:2:3:4:5:6:7:8:9",
    "2001::db8::1",
    "01.2.3.4",
    "10.0.0.0/x",
    "1.2.3.4/8/9",
    "example.com",
  ])("rejects %j", (cidr) => {
    expect(parseCidr(cidr)).toHaveProperty("error");
  });

  it("points out host bits past the prefix", () => {
    expect(parseCidr("203.0.113.7/24")).toMatchObject({ network: "203.0.113.0/24" });
    expect(parseCidr("2001:db8::1/32")).toMatchObject({ network: "2001:db8::/32" });
    expect(parseCidr("2001:db8:0:0:1:0:0:1/64")).toMatchObject({ network: "2001:db8::/64" });
  });
});

describe("buildPolicy: IP allowlist", () => {
  const ip = (cidrs: string[], endpointIds: string[] = []) => ({ ipAllow: { enabled: true, cidrs, endpointIds } });

  it("denies everything outside the ranges, but not AWS service principals", () => {
    const r = build(ip(["203.0.113.0/24", "2001:db8::/32"]));
    const s = bySid(r, "DenyRequestsFromOutsideAllowedIps");
    expect(s).toMatchObject({
      Effect: "Deny",
      Principal: "*",
      Action: "s3:*",
      Resource: ["arn:aws:s3:::acme-assets", "arn:aws:s3:::acme-assets/*"],
    });
    expect(s.Condition).toEqual({
      NotIpAddress: { "aws:SourceIp": ["203.0.113.0/24", "2001:db8::/32"] },
      BoolIfExists: { "aws:PrincipalIsAWSService": "false" },
    });
    expect(r.warnings.join(" ")).toContain("carry no aws:SourceIp");
  });

  it("can also let named VPC endpoints through", () => {
    const r = build(ip(["203.0.113.10"], ["VPCE-1A2B3C4D5E6F7A8B9"]));
    expect(bySid(r, "DenyRequestsFromOutsideAllowedIps").Condition).toEqual({
      NotIpAddress: { "aws:SourceIp": "203.0.113.10" },
      StringNotEqualsIfExists: { "aws:SourceVpce": "vpce-1a2b3c4d5e6f7a8b9" },
      BoolIfExists: { "aws:PrincipalIsAWSService": "false" },
    });
  });

  it("validates ranges and endpoints with clear errors", () => {
    expect(errorOf(ip([]))).toContain("at least one IP");
    expect(errorOf(ip(["300.1.1.1"]))).toContain("not an IP address");
    expect(errorOf(ip(["203.0.113.7/24"]))).toContain("Did you mean 203.0.113.0/24");
    expect(errorOf(ip(["203.0.113.0/24"], ["vpc-123"]))).toContain("not a VPC endpoint ID");
  });

  it("warns about private ranges, /0 and the VPC endpoint rule", () => {
    const r = build({ ...ip(["10.0.0.0/8", "0.0.0.0/0"]), vpce: { ...off.vpce, enabled: true } });
    const w = r.warnings.join(" ");
    expect(w).toContain("10.0.0.0/8 is a private range");
    expect(w).toContain("/0 range");
    expect(w).toContain("Add the endpoint to the allowlist");
    const listed = build({ ...ip(["203.0.113.0/24"], [off.vpce.endpointId]), vpce: { ...off.vpce, enabled: true } });
    expect(listed.warnings.join(" ")).not.toContain("Add the endpoint to the allowlist");
  });

  it("is ignored while switched off", () => {
    const r = build({ httpsOnly: true, ipAllow: { enabled: false, cidrs: ["not an ip"], endpointIds: [] } });
    expect(statements(r)).toHaveLength(1);
  });
});

describe("buildPolicy: organization only", () => {
  const org = (orgId: string) => ({ org: { enabled: true, orgId } });

  it("denies principals outside the organization, with the service principal exception", () => {
    const r = build(org(" o-a1b2c3d4e5 "));
    const s = bySid(r, "DenyPrincipalsOutsideOrganization");
    expect(s).toMatchObject({ Effect: "Deny", Principal: "*", Action: "s3:*" });
    expect(s.Condition).toEqual({
      StringNotEqualsIfExists: { "aws:PrincipalOrgID": "o-a1b2c3d4e5" },
      BoolIfExists: { "aws:PrincipalIsAWSService": "false" },
    });
  });

  it.each(["", "o-abc", "a1b2c3d4e5", "o-A1B2C3D4E5", "r-a1b2c3d4e5", `o-${"a".repeat(33)}`])("rejects the organization ID %j", (id) => {
    expect(errorOf(org(id))).toContain("organization ID");
  });

  it("warns when public read or a grant conflicts with it", () => {
    const r = build({ ...org("o-a1b2c3d4e5"), publicRead: true, grant: { ...off.grant, enabled: true } });
    const w = r.warnings.join(" ");
    expect(w).toContain("anonymous requests have no organization");
    expect(w).toContain("must belong to this organization");
  });
});

describe("buildPolicy: specific KMS key", () => {
  const KEY = "arn:aws:kms:us-east-1:123456789012:key/1234abcd-12ab-34cd-56ef-1234567890ab";

  it("adds a second Deny for any other key", () => {
    const r = build({ requireKms: true, kmsKeyArn: KEY });
    expect(bySid(r, "DenyUploadsWithoutSseKms")).toBeTruthy();
    expect(bySid(r, "DenyUploadsWithOtherKmsKey")).toMatchObject({
      Effect: "Deny",
      Principal: "*",
      Action: "s3:PutObject",
      Resource: "arn:aws:s3:::acme-assets/*",
      Condition: { StringNotEquals: { "s3:x-amz-server-side-encryption-aws-kms-key-id": KEY } },
    });
    const w = r.warnings.join(" ");
    expect(w).toContain("aws/s3");
    expect(w).toContain("same Region");
  });

  it("accepts multi-Region keys and ignores the key while SSE-KMS is off", () => {
    expect(errorOf({ requireKms: true, kmsKeyArn: "arn:aws:kms:eu-west-1:123456789012:key/mrk-1234abcd12ab34cd56ef1234567890ab" })).toBeNull();
    const r = build({ httpsOnly: true, kmsKeyArn: KEY });
    expect(statements(r).some((s) => s.Sid === "DenyUploadsWithOtherKmsKey")).toBe(false);
  });

  it("rejects aliases and malformed ARNs", () => {
    expect(errorOf({ requireKms: true, kmsKeyArn: "arn:aws:kms:us-east-1:123456789012:alias/app" })).toContain("not an alias");
    expect(errorOf({ requireKms: true, kmsKeyArn: "1234abcd-12ab-34cd-56ef-1234567890ab" })).toContain("KMS key ARN");
    expect(errorOf({ requireKms: true, kmsKeyArn: "arn:aws:kms:us-east-1:12345:key/1234abcd-12ab-34cd-56ef-1234567890ab" })).toContain("KMS key ARN");
  });
});

describe("buildPolicy: CloudFront 404 for missing objects", () => {
  it("lets the distribution list the bucket ARN and warns about the root listing", () => {
    const r = build({ cloudfront: { ...off.cloudfront, enabled: true, listBucket: true }, prefix: "site/" });
    expect(bySid(r, "AllowCloudFrontServicePrincipalListBucket")).toEqual({
      Sid: "AllowCloudFrontServicePrincipalListBucket",
      Effect: "Allow",
      Principal: { Service: "cloudfront.amazonaws.com" },
      Action: "s3:ListBucket",
      Resource: "arn:aws:s3:::acme-assets",
      Condition: { StringEquals: { "AWS:SourceArn": "arn:aws:cloudfront::123456789012:distribution/E2QWRUHAPOMQZL" } },
    });
    expect(r.warnings.join(" ")).toContain("default root object");
  });

  it("is off unless asked for", () => {
    const r = build({ cloudfront: { ...off.cloudfront, enabled: true } });
    expect(statements(r).map((s) => s.Sid)).not.toContain("AllowCloudFrontServicePrincipalListBucket");
  });
});

describe("buildPolicy: every new rule together", () => {
  it("keeps Allows first, unique Sids, and the same statements in JSON and Terraform", () => {
    const r = build({
      cloudfront: { ...off.cloudfront, enabled: true, listBucket: true },
      httpsOnly: true,
      ipAllow: { enabled: true, cidrs: ["203.0.113.0/24"], endpointIds: [] },
      org: { enabled: true, orgId: "o-a1b2c3d4e5" },
      requireKms: true,
      kmsKeyArn: "arn:aws:kms:us-east-1:123456789012:key/1234abcd-12ab-34cd-56ef-1234567890ab",
    });
    const all = statements(r);
    const effects = all.map((s) => s.Effect);
    expect(effects.lastIndexOf("Allow")).toBeLessThan(effects.indexOf("Deny"));
    expect(new Set(all.map((s) => s.Sid)).size).toBe(all.length);
    expect(r.lines.map((l) => l.sid)).toEqual(all.map((s) => s.Sid));
    for (const s of all) expect(r.terraform).toContain(`"Sid" = "${s.Sid}"`);
    expect(r.terraform).toContain('"aws:PrincipalOrgID" = "o-a1b2c3d4e5"');
    expect(r.terraform).toContain('"aws:SourceIp" = "203.0.113.0/24"');
    const explained = explainPolicy(r.policyJson);
    if ("error" in explained) throw new Error(explained.error);
    expect(explained.kind).toBe("resource");
    expect(explained.statements).toHaveLength(all.length);
  });
});
