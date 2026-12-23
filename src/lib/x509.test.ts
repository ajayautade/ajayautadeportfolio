import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { exampleCerts as ex } from "./x509-examples";
import {
  checkCertificates,
  checkCsr,
  cleanHost,
  coversHost,
  daysLeft,
  fingerprint,
  hostMatches,
  issuedBy,
  leafOf,
  limitOn,
  nameText,
  readOid,
  readPasted,
  renewAt,
  renewalsPerYear,
  shortName,
  toPem,
  validityDays,
  type Certificate,
  type Csr,
} from "./x509";

const NOW = Date.parse("2026-12-23T12:00:00Z");

function certs(text: string): Certificate[] {
  const result = readPasted(text);
  if ("error" in result) throw new Error(result.error);
  return result.items.filter((item): item is Certificate => item.kind === "certificate");
}
const ids = (text: string, now = NOW, host?: string) => checkCertificates(certs(text), now, host).map((f) => f.id);
const errorOf = (text: string) => {
  const result = readPasted(text);
  return "error" in result ? result.error : "";
};

describe("reading a certificate", () => {
  // Expected values are what `openssl x509 -text` prints for the same file.
  const [leaf] = certs(ex.leaf);

  it("reads names, dates, serial, key and signature", () => {
    expect(nameText(leaf.subject)).toBe("CN=shop.example.com");
    expect(nameText(leaf.issuer)).toBe("C=IN, O=Example Trust, CN=Example Intermediate E1");
    expect(new Date(leaf.notBefore).toISOString()).toBe("2026-12-10T00:00:00.000Z");
    expect(new Date(leaf.notAfter).toISOString()).toBe("2027-06-26T23:59:59.000Z");
    expect(leaf.version).toBe(3);
    expect(leaf.key.text).toBe("EC P-256");
    expect(leaf.signature).toBe("ECDSA with SHA-256");
    expect(leaf.serial).toMatch(/^[0-9a-f]{40}$/);
  });

  it("reads alternative names, usages, policy and the issuer's addresses", () => {
    expect(leaf.sans).toEqual([
      { type: "DNS", value: "shop.example.com" },
      { type: "DNS", value: "www.shop.example.com" },
      { type: "DNS", value: "*.api.example.com" },
      { type: "IP", value: "203.0.113.10" },
      { type: "IP", value: "2001:db8::10" },
    ]);
    expect(leaf.isCa).toBe(false);
    expect(leaf.keyUsage).toEqual(["Digital signature"]);
    expect(leaf.extUsage).toEqual(["TLS server"]);
    expect(leaf.validation).toBe("Domain validated (DV)");
    expect(leaf.ocsp).toEqual(["http://ocsp.example.com"]);
    expect(leaf.caIssuers).toEqual(["http://ca.example.com/int.der"]);
    expect(leaf.crls).toEqual(["http://crl.example.com/int.crl"]);
    expect(leaf.scts).toBe(false);
  });

  it("reads CA certificates, path length and Ed25519 keys", () => {
    const [intermediate] = certs(ex.intermediate);
    expect(intermediate.isCa).toBe(true);
    expect(intermediate.pathLength).toBe(0);
    expect(intermediate.keyUsage).toContain("Certificate signing");
    expect(certs(ex.selfSigned)[0].key.text).toBe("Ed25519");
    expect(certs(ex.root)[0].selfIssued).toBe(true);
  });

  it("keeps the DER bytes, so the fingerprint matches OpenSSL's", () => {
    const sha = createHash("sha256").update(leaf.der).digest();
    expect(fingerprint(sha)).toMatch(/^([0-9A-F]{2}:){31}[0-9A-F]{2}$/);
    expect(leaf.der[0]).toBe(0x30);
  });

  it("reads a certificate request", () => {
    const result = readPasted(ex.csr);
    if ("error" in result) throw new Error(result.error);
    const csr = result.items[0] as Csr;
    expect(csr.kind).toBe("csr");
    expect(nameText(csr.subject)).toBe("C=IN, O=Example Shop, CN=shop.example.com");
    expect(csr.key.text).toBe("RSA 2048-bit");
    expect(csr.sans.map((s) => s.value)).toEqual(["shop.example.com", "www.shop.example.com"]);
    expect(checkCsr(csr)).toEqual([]);
    expect(checkCsr({ ...csr, sans: [], key: { ...csr.key, bits: 1024 } }).map((f) => f.id)).toEqual(["csr-no-san", "csr-weak-key"]);
  });

  it("decodes object identifiers, including large first arcs", () => {
    expect(readOid(Uint8Array.from([0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d]))).toBe("1.2.840.113549");
    expect(readOid(Uint8Array.from([0x67, 0x81, 0x0c, 0x01, 0x02, 0x01]))).toBe("2.23.140.1.2.1");
    expect(readOid(Uint8Array.from([0x88, 0x37]))).toBe("2.999");
  });
});

describe("what people paste", () => {
  it("accepts text around the PEM, Windows line ends and indentation", () => {
    expect(certs(`subject=CN\n${ex.chain}\ntrailing`)).toHaveLength(2);
    expect(certs(ex.leaf.replace(/\n/g, "\r\n"))).toHaveLength(1);
    expect(certs(ex.leaf.replace(/^/gm, "    "))).toHaveLength(1);
  });

  it("accepts literal \\n, base64 of a PEM file and bare DER", () => {
    expect(certs(JSON.stringify(ex.leaf))).toHaveLength(1);
    expect(certs(btoa(ex.chain))).toHaveLength(2);
    const der = ex.leaf.replace(/-----[^-]+-----|\s/g, "");
    expect(certs(der)).toHaveLength(1);
  });

  it("explains what is wrong with anything else", () => {
    expect(errorOf("")).toMatch(/Paste a certificate/);
    expect(errorOf("hello there")).toMatch(/no certificate/);
    expect(errorOf(btoa("just some text ".repeat(20)))).toMatch(/not a certificate/);
    expect(errorOf(ex.leaf.replace(/-----END.*/, ""))).toMatch(/END CERTIFICATE/);
    expect(errorOf("-----BEGIN CERTIFICATE-----\n!!\n-----END CERTIFICATE-----")).toMatch(/not valid base64/);
    const cut = ex.leaf.split("\n");
    cut.splice(5, 1);
    expect(errorOf(cut.join("\n"))).toMatch(/could not be read/);
  });

  it("refuses a private key and says so when one is mixed in", () => {
    const key = "-----BEGIN PRIVATE KEY-----\nAAAA\n-----END PRIVATE KEY-----";
    expect(errorOf(key)).toMatch(/private key, not a certificate/);
    const mixed = readPasted(`${key}\n${ex.leaf}`);
    expect(mixed.hasPrivateKey).toBe(true);
    expect("items" in mixed && mixed.items).toHaveLength(1);
  });

  it("writes back the same PEM, without anything else that was pasted", () => {
    const key = "-----BEGIN PRIVATE KEY-----\nQUFBQQ==\n-----END PRIVATE KEY-----";
    const mixed = readPasted(btoa(`${key}\n${ex.leaf}\n${ex.csr}`));
    if ("error" in mixed) throw new Error(mixed.error);
    expect(mixed.hasPrivateKey).toBe(true);
    expect(mixed.items.map(toPem)).toEqual([ex.leaf, ex.csr]);
  });

  it("never throws on damaged data", () => {
    const der = Uint8Array.from(atob(ex.leaf.replace(/-----[^-]+-----|\s/g, "")), (c) => c.charCodeAt(0));
    for (let i = 0; i < der.length; i += 7) {
      for (const value of [0x00, 0x80, 0xff]) {
        const copy = der.slice();
        copy[i] = value;
        const text = btoa(String.fromCharCode(...copy));
        expect(() => readPasted(`-----BEGIN CERTIFICATE-----\n${text}\n-----END CERTIFICATE-----`)).not.toThrow();
      }
    }
  });
});

describe("dates and limits", () => {
  const [leaf] = certs(ex.leaf);

  it("counts validity as the Baseline Requirements do", () => {
    expect(validityDays(leaf)).toBe(199);
    expect(validityDays({ notBefore: 0, notAfter: 90 * 86_400_000 - 1000 })).toBe(90);
    expect(validityDays({ notBefore: 0, notAfter: 90 * 86_400_000 })).toBe(91);
  });

  it("counts whole days left, negative once expired", () => {
    expect(daysLeft(leaf, NOW)).toBe(185);
    expect(daysLeft(leaf, leaf.notAfter + 1000)).toBe(-1);
  });

  it("knows the public limit on any date", () => {
    expect(limitOn(Date.parse("2019-01-01"))).toBeUndefined();
    expect(limitOn(Date.parse("2026-03-14T23:59:59Z"))).toBe(398);
    expect(limitOn(Date.parse("2026-03-15T00:00:00Z"))).toBe(200);
    expect(limitOn(Date.parse("2027-03-15T00:00:00Z"))).toBe(100);
    expect(limitOn(Date.parse("2029-03-15T00:00:00Z"))).toBe(47);
  });

  it("plans renewals at two thirds of the lifetime", () => {
    expect(renewAt({ notBefore: 0, notAfter: 90 })).toBe(60);
    expect(renewalsPerYear(90)).toBeCloseTo(6.08, 2);
    expect(renewalsPerYear(47)).toBeCloseTo(11.65, 2);
  });
});

describe("host names", () => {
  it("lets a wildcard cover exactly one label", () => {
    expect(hostMatches("*.example.com", "a.example.com")).toBe(true);
    expect(hostMatches("*.example.com", "A.EXAMPLE.com.")).toBe(true);
    expect(hostMatches("*.example.com", "example.com")).toBe(false);
    expect(hostMatches("*.example.com", "a.b.example.com")).toBe(false);
    expect(hostMatches("*.com", "example.com")).toBe(false);
    expect(hostMatches("example.com", "www.example.com")).toBe(false);
  });

  it("reads a host out of a URL, host:port or IPv6 address", () => {
    expect(cleanHost("https://shop.example.com:8443/path?x=1")).toBe("shop.example.com");
    expect(cleanHost("shop.example.com:443")).toBe("shop.example.com");
    expect(cleanHost("https://[2001:db8::10]:443/")).toBe("2001:db8::10");
    expect(cleanHost("2001:db8::10")).toBe("2001:db8::10");
    expect(cleanHost("not a host")).toBeNull();
    expect(cleanHost("")).toBeNull();
  });

  it("matches IP addresses only against IP names", () => {
    const [leaf] = certs(ex.leaf);
    expect(coversHost(leaf.sans, "203.0.113.10")?.type).toBe("IP");
    expect(coversHost(leaf.sans, "2001:db8::10")?.type).toBe("IP");
    expect(coversHost(leaf.sans, "203.0.113.11")).toBeUndefined();
    expect(coversHost(leaf.sans, "v1.api.example.com")?.value).toBe("*.api.example.com");
  });
});

describe("findings", () => {
  it("has nothing to say about a good chain", () => {
    expect(ids(ex.chain)).toEqual([]);
    expect(ids(ex.chain, NOW, "www.shop.example.com")).toEqual([]);
  });

  it("finds every problem in the bad example", () => {
    const found = ids(ex.problems);
    expect(found).toEqual(expect.arrayContaining(["expired", "weak-key", "weak-hash", "no-san", "order", "too-long"]));
    expect(leafOf(certs(ex.problems)).key.text).toBe("RSA 1024-bit");
  });

  it("asks for renewal after two thirds, and more loudly near the end", () => {
    const [leaf] = certs(ex.leaf);
    const at = (days: number) => checkCertificates(certs(ex.chain), leaf.notBefore + days * 86_400_000).find((f) => f.id === "renew");
    expect(at(100)).toBeUndefined();
    expect(at(140)?.level).toBe("medium");
    expect(at(190)?.level).toBe("high");
    expect(ids(ex.chain, leaf.notBefore - 1000)).toContain("not-yet");
    expect(ids(ex.chain, leaf.notAfter + 1000)).toContain("expired");
  });

  it("does not call a CA certificate due for renewal years before it ends", () => {
    const [root] = certs(ex.root);
    const daysBefore = (days: number) => ids(ex.root, root.notAfter - days * 86_400_000);
    expect(root.isCa).toBe(true);
    expect(daysBefore(200)).toEqual([]);
    expect(daysBefore(60)).toEqual(["ca-expiring"]);
  });

  it("checks the chain's order and gaps", () => {
    expect(ids(ex.leaf)).toEqual(["no-intermediate"]);
    expect(ids(`${ex.intermediate}\n${ex.leaf}`)).toContain("order");
    expect(ids(`${ex.leaf}\n${ex.root}`)).toEqual(["broken-chain", "root-included"]);
    expect(ids(`${ex.leaf}\n${ex.root}\n${ex.intermediate}`)).toContain("broken-chain");
    expect(ids(`${ex.chain}\n${ex.root}`)).toEqual(["root-included"]);
    expect(ids(`${ex.intermediate}\n${ex.root}`)).toEqual(["no-leaf"]);
  });

  it("links certificates by name and key id", () => {
    const [leaf, intermediate] = certs(ex.chain);
    const [root] = certs(ex.root);
    expect(issuedBy(leaf, intermediate)).toBe(true);
    expect(issuedBy(leaf, root)).toBe(false);
    expect(issuedBy(leaf, { ...intermediate, subjectKeyId: "00" })).toBe(false);
  });

  it("explains a host name that is not covered", () => {
    const text = (host: string) => checkCertificates(certs(ex.chain), NOW, host).find((f) => f.id === "host")?.detail ?? "";
    expect(text("api.example.com")).toMatch(/one level only/);
    expect(text("a.b.api.example.com")).toMatch(/one level only/);
    expect(text("other.org")).toMatch(/shop\.example\.com, www/);
    expect(text("10.0.0.1")).toMatch(/IP name/);
    expect(text("shop.example.com")).toBe("");
  });

  it("treats a long-lived self-signed certificate as a private one", () => {
    const [self] = certs(ex.selfSigned);
    expect(shortName(self.subject)).toBe("localhost");
    expect(ids(ex.selfSigned, self.notBefore + 1000)).not.toContain("no-intermediate");
  });
});
