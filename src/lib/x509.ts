/**
 * Reads X.509 certificates and certificate requests (CSRs) in the browser.
 *
 * A small DER reader plus the parts of RFC 5280 that matter for running a web server: names, dates,
 * alternative names, key, signature algorithm, usages and the links between a chain's certificates.
 * It does not check signatures, revocation or whether a browser trusts the issuer; the page says so.
 *
 * Validity limits come from the CA/Browser Forum Baseline Requirements, section 6.3.2.
 */

export const LIMITS_CHECKED = "2026-12-23";

/* ---------- DER ---------- */

export interface Node {
  /** Full identifier octet, e.g. 0x30 for SEQUENCE, 0xa3 for context tag 3, constructed. */
  tag: number;
  /** Contents, without tag and length. */
  body: Uint8Array;
  /** Tag, length and contents. */
  raw: Uint8Array;
}

class DerError extends Error {}

function readNode(bytes: Uint8Array, offset: number): { node: Node; next: number } {
  if (offset + 2 > bytes.length) throw new DerError("The data ends too early");
  const tag = bytes[offset];
  if ((tag & 0x1f) === 0x1f) throw new DerError("Unsupported long tag");
  let length = bytes[offset + 1];
  let start = offset + 2;
  if (length === 0x80) throw new DerError("Indefinite length is not allowed in DER");
  if (length > 0x80) {
    const count = length & 0x7f;
    if (count > 4 || start + count > bytes.length) throw new DerError("Bad length");
    length = 0;
    for (let i = 0; i < count; i++) length = length * 256 + bytes[start + i];
    start += count;
  }
  const end = start + length;
  if (end > bytes.length) throw new DerError("The data ends too early");
  return { node: { tag, body: bytes.subarray(start, end), raw: bytes.subarray(offset, end) }, next: end };
}

function readChildren(node: Node): Node[] {
  const out: Node[] = [];
  let offset = 0;
  while (offset < node.body.length) {
    const { node: child, next } = readNode(node.body, offset);
    out.push(child);
    offset = next;
  }
  return out;
}

const SEQUENCE = 0x30;
const SET = 0x31;
const INTEGER = 0x02;
const BIT_STRING = 0x03;
const OCTET_STRING = 0x04;
const OID = 0x06;
const BOOLEAN = 0x01;

function expect(node: Node | undefined, tag: number, what: string): Node {
  if (!node || node.tag !== tag) throw new DerError(`Expected ${what}`);
  return node;
}

export function readOid(body: Uint8Array): string {
  const parts: number[] = [];
  let value = 0;
  for (const byte of body) {
    value = value * 128 + (byte & 0x7f);
    if (!(byte & 0x80)) {
      if (parts.length === 0) {
        const first = Math.min(2, Math.floor(value / 40));
        parts.push(first, value - first * 40);
      } else parts.push(value);
      value = 0;
    }
  }
  return parts.join(".");
}

const hex = (bytes: Uint8Array, separator = "") => Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join(separator);
export const fingerprint = (bytes: Uint8Array) => hex(bytes, ":").toUpperCase();

/** Bits in an unsigned big-endian integer. */
function bitLength(bytes: Uint8Array): number {
  let i = 0;
  while (i < bytes.length && bytes[i] === 0) i++;
  return i === bytes.length ? 0 : (bytes.length - i - 1) * 8 + (32 - Math.clz32(bytes[i]));
}

function readString(node: Node): string {
  if (node.tag === 0x1e) {
    // BMPString: UTF-16, big-endian.
    let text = "";
    for (let i = 0; i + 1 < node.body.length; i += 2) text += String.fromCharCode(node.body[i] * 256 + node.body[i + 1]);
    return text;
  }
  // Old T61/Latin-1 strings are not valid UTF-8; fall back instead of showing replacement characters.
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(node.body);
  } catch {
    return Array.from(node.body, (b) => String.fromCharCode(b)).join("");
  }
}

/** UTCTime (0x17) or GeneralizedTime (0x18) to milliseconds. */
function readTime(node: Node): number {
  const text = readString(node);
  const m = node.tag === 0x17 ? /^(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})?Z$/.exec(text) : /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})?(?:\.\d+)?Z$/.exec(text);
  if ((node.tag !== 0x17 && node.tag !== 0x18) || !m) throw new DerError("Unreadable date");
  const year = node.tag === 0x17 ? Number(m[1]) + (Number(m[1]) >= 50 ? 1900 : 2000) : Number(m[1]);
  return Date.UTC(year, Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]), Number(m[6] ?? 0));
}

/* ---------- Names ---------- */

const NAME_LABELS: Record<string, string> = {
  "2.5.4.3": "CN",
  "2.5.4.4": "SN",
  "2.5.4.5": "serialNumber",
  "2.5.4.6": "C",
  "2.5.4.7": "L",
  "2.5.4.8": "ST",
  "2.5.4.9": "street",
  "2.5.4.10": "O",
  "2.5.4.11": "OU",
  "2.5.4.12": "title",
  "2.5.4.15": "businessCategory",
  "2.5.4.17": "postalCode",
  "2.5.4.42": "GN",
  "2.5.4.97": "organizationIdentifier",
  "1.2.840.113549.1.9.1": "emailAddress",
  "0.9.2342.19200300.100.1.25": "DC",
  "0.9.2342.19200300.100.1.1": "UID",
  "1.3.6.1.4.1.311.60.2.1.1": "jurisdictionL",
  "1.3.6.1.4.1.311.60.2.1.2": "jurisdictionST",
  "1.3.6.1.4.1.311.60.2.1.3": "jurisdictionC",
};

export interface Name {
  parts: { label: string; value: string }[];
  /** DER as hex, for comparing one certificate's issuer with another's subject. */
  key: string;
}

function readName(node: Node): Name {
  expect(node, SEQUENCE, "a name");
  const parts = readChildren(node).flatMap((set) =>
    readChildren(expect(set, SET, "a name part")).map((pair) => {
      const [type, value] = readChildren(pair);
      const oid = readOid(expect(type, OID, "a name type").body);
      return { label: NAME_LABELS[oid] ?? oid, value: value ? readString(value) : "" };
    }),
  );
  return { parts, key: hex(node.raw) };
}

export const nameText = (name: Name) => name.parts.map((p) => `${p.label}=${p.value}`).join(", ") || "(empty)";
const part = (name: Name, label: string) => name.parts.find((p) => p.label === label)?.value;
/** The most telling part of a name: common name, else organization, else everything. */
export const shortName = (name: Name) => part(name, "CN") || part(name, "O") || nameText(name);

/* ---------- Algorithms ---------- */

const SIGNATURES: Record<string, { name: string; weak?: string }> = {
  "1.2.840.113549.1.1.2": { name: "RSA with MD2", weak: "MD2" },
  "1.2.840.113549.1.1.4": { name: "RSA with MD5", weak: "MD5" },
  "1.2.840.113549.1.1.5": { name: "RSA with SHA-1", weak: "SHA-1" },
  "1.2.840.113549.1.1.10": { name: "RSA-PSS" },
  "1.2.840.113549.1.1.11": { name: "RSA with SHA-256" },
  "1.2.840.113549.1.1.12": { name: "RSA with SHA-384" },
  "1.2.840.113549.1.1.13": { name: "RSA with SHA-512" },
  "1.2.840.10045.4.1": { name: "ECDSA with SHA-1", weak: "SHA-1" },
  "1.2.840.10045.4.3.2": { name: "ECDSA with SHA-256" },
  "1.2.840.10045.4.3.3": { name: "ECDSA with SHA-384" },
  "1.2.840.10045.4.3.4": { name: "ECDSA with SHA-512" },
  "1.3.101.112": { name: "Ed25519" },
  "1.3.101.113": { name: "Ed448" },
  "2.16.840.1.101.3.4.3.17": { name: "ML-DSA-44" },
  "2.16.840.1.101.3.4.3.18": { name: "ML-DSA-65" },
  "2.16.840.1.101.3.4.3.19": { name: "ML-DSA-87" },
};

const CURVES: Record<string, { name: string; bits: number }> = {
  "1.2.840.10045.3.1.7": { name: "P-256", bits: 256 },
  "1.3.132.0.34": { name: "P-384", bits: 384 },
  "1.3.132.0.35": { name: "P-521", bits: 521 },
  "1.3.132.0.10": { name: "secp256k1", bits: 256 },
};

export interface PublicKey {
  kind: "RSA" | "EC" | "other";
  /** "RSA 2048-bit", "EC P-256", "Ed25519"... */
  text: string;
  bits?: number;
  /** The SubjectPublicKeyInfo as hex, for comparing a certificate with a CSR. */
  spki: string;
}

function readKey(spki: Node): PublicKey {
  const [algorithm, bits] = readChildren(expect(spki, SEQUENCE, "a public key"));
  const [oidNode, params] = readChildren(expect(algorithm, SEQUENCE, "a key algorithm"));
  const oid = readOid(expect(oidNode, OID, "a key type").body);
  const base = { spki: hex(spki.raw) };
  if (oid === "1.2.840.113549.1.1.1" || oid === "1.2.840.113549.1.1.10") {
    const inner = readNode(expect(bits, BIT_STRING, "key bits").body, 1).node;
    const size = bitLength(expect(readChildren(inner)[0], INTEGER, "an RSA modulus").body);
    return { ...base, kind: "RSA", bits: size, text: `RSA ${size}-bit` };
  }
  if (oid === "1.2.840.10045.2.1") {
    const curveOid = params?.tag === OID ? readOid(params.body) : "";
    const curve = CURVES[curveOid];
    return { ...base, kind: "EC", bits: curve?.bits, text: `EC ${curve?.name ?? (curveOid || "unnamed curve")}` };
  }
  return { ...base, kind: "other", text: SIGNATURES[oid]?.name ?? oid };
}

/* ---------- Extensions ---------- */

const KEY_USAGES = ["Digital signature", "Non-repudiation", "Key encipherment", "Data encipherment", "Key agreement", "Certificate signing", "CRL signing", "Encipher only", "Decipher only"];

const EXT_USAGES: Record<string, string> = {
  "1.3.6.1.5.5.7.3.1": "TLS server",
  "1.3.6.1.5.5.7.3.2": "TLS client",
  "1.3.6.1.5.5.7.3.3": "Code signing",
  "1.3.6.1.5.5.7.3.4": "Email protection",
  "1.3.6.1.5.5.7.3.8": "Time stamping",
  "1.3.6.1.5.5.7.3.9": "OCSP signing",
  "2.5.29.37.0": "Any",
};
const SERVER_AUTH = "1.3.6.1.5.5.7.3.1";

const POLICIES: Record<string, string> = {
  "2.23.140.1.1": "Extended validation (EV)",
  "2.23.140.1.2.1": "Domain validated (DV)",
  "2.23.140.1.2.2": "Organization validated (OV)",
  "2.23.140.1.2.3": "Individual validated (IV)",
};

export type SanType = "DNS" | "IP" | "Email" | "URI" | "Other";
export interface San {
  type: SanType;
  value: string;
}

/** IPv6 in its short form (RFC 5952). */
function ipText(bytes: Uint8Array): string {
  if (bytes.length === 4) return bytes.join(".");
  if (bytes.length !== 16) return hex(bytes, ":");
  const groups = Array.from({ length: 8 }, (_, i) => bytes[i * 2] * 256 + bytes[i * 2 + 1]);
  let best = { start: -1, length: 1 };
  for (let i = 0; i < 8; i++) {
    let length = 0;
    while (i + length < 8 && groups[i + length] === 0) length++;
    if (length > best.length) best = { start: i, length };
  }
  const text = (list: number[]) => list.map((g) => g.toString(16)).join(":");
  return best.start === -1 ? text(groups) : `${text(groups.slice(0, best.start))}::${text(groups.slice(best.start + best.length))}`;
}

function readSans(value: Uint8Array): San[] {
  return readChildren(expect(readNode(value, 0).node, SEQUENCE, "alternative names")).map((name): San => {
    switch (name.tag) {
      case 0x81:
        return { type: "Email", value: readString(name) };
      case 0x82:
        return { type: "DNS", value: readString(name) };
      case 0x86:
        return { type: "URI", value: readString(name) };
      case 0x87:
        return { type: "IP", value: ipText(name.body) };
      default:
        return { type: "Other", value: hex(name.body).slice(0, 80) };
    }
  });
}

interface Extensions {
  sans: San[];
  /** undefined: the extension is absent. */
  isCa?: boolean;
  pathLength?: number;
  keyUsage?: string[];
  extUsage?: string[];
  serverAuth?: boolean;
  policies: string[];
  subjectKeyId?: string;
  authorityKeyId?: string;
  ocsp: string[];
  caIssuers: string[];
  crls: string[];
  /** Signed certificate timestamps are embedded (Certificate Transparency). */
  scts: boolean;
}

/** Every URI (context tag 6) anywhere below a node. Used for CRL distribution points. */
function findUris(node: Node): string[] {
  if (node.tag === 0x86) return [readString(node)];
  return node.tag & 0x20 ? readChildren(node).flatMap(findUris) : [];
}

function readExtensions(list: Node | undefined): Extensions {
  const out: Extensions = { sans: [], policies: [], ocsp: [], caIssuers: [], crls: [], scts: false };
  if (!list) return out;
  for (const extension of readChildren(expect(list, SEQUENCE, "extensions"))) {
    const fields = readChildren(extension);
    const oid = readOid(expect(fields[0], OID, "an extension type").body);
    const value = expect(fields[fields.length - 1], OCTET_STRING, "an extension value").body;
    const inner = () => readNode(value, 0).node;
    switch (oid) {
      case "2.5.29.17":
        out.sans = readSans(value);
        break;
      case "2.5.29.19": {
        const [ca, path] = readChildren(inner());
        out.isCa = ca?.tag === BOOLEAN && ca.body[0] !== 0;
        if (path?.tag === INTEGER) out.pathLength = path.body[path.body.length - 1];
        break;
      }
      case "2.5.29.15": {
        const bits = inner().body;
        out.keyUsage = KEY_USAGES.filter((_, i) => ((bits[1 + (i >> 3)] ?? 0) & (0x80 >> (i & 7))) !== 0);
        break;
      }
      case "2.5.29.37": {
        const oids = readChildren(inner()).map((n) => readOid(n.body));
        out.extUsage = oids.map((o) => EXT_USAGES[o] ?? o);
        out.serverAuth = oids.includes(SERVER_AUTH) || oids.includes("2.5.29.37.0");
        break;
      }
      case "2.5.29.32":
        out.policies = readChildren(inner()).map((p) => readOid(readChildren(p)[0].body));
        break;
      case "2.5.29.14":
        out.subjectKeyId = hex(inner().body);
        break;
      case "2.5.29.35": {
        const id = readChildren(inner()).find((n) => n.tag === 0x80);
        if (id) out.authorityKeyId = hex(id.body);
        break;
      }
      case "2.5.29.31":
        out.crls = findUris(inner());
        break;
      case "1.3.6.1.5.5.7.1.1":
        for (const access of readChildren(inner())) {
          const [method, location] = readChildren(access);
          if (location?.tag !== 0x86) continue;
          const kind = readOid(method.body);
          if (kind === "1.3.6.1.5.5.7.48.1") out.ocsp.push(readString(location));
          if (kind === "1.3.6.1.5.5.7.48.2") out.caIssuers.push(readString(location));
        }
        break;
      case "1.3.6.1.4.1.11129.2.4.2":
        out.scts = true;
        break;
    }
  }
  return out;
}

/* ---------- Certificates and requests ---------- */

export interface Certificate extends Extensions {
  kind: "certificate";
  version: number;
  serial: string;
  subject: Name;
  issuer: Name;
  notBefore: number;
  notAfter: number;
  key: PublicKey;
  signature: string;
  /** Set when the signature uses a broken hash: "SHA-1", "MD5". */
  weakHash?: string;
  /** Subject and issuer are the same name. */
  selfIssued: boolean;
  validation?: string;
  der: Uint8Array;
}

export interface Csr {
  kind: "csr";
  subject: Name;
  sans: San[];
  key: PublicKey;
  signature: string;
  weakHash?: string;
  der: Uint8Array;
}

function readSignature(node: Node | undefined) {
  const oid = readOid(expect(readChildren(expect(node, SEQUENCE, "a signature algorithm"))[0], OID, "a signature type").body);
  return { signature: SIGNATURES[oid]?.name ?? oid, weakHash: SIGNATURES[oid]?.weak };
}

export function parseCertificate(der: Uint8Array): Certificate {
  const { node: root, next } = readNode(der, 0);
  if (next !== der.length) throw new DerError("Extra data after the certificate");
  const [tbs, algorithm] = readChildren(expect(root, SEQUENCE, "a certificate"));
  const fields = readChildren(expect(tbs, SEQUENCE, "a certificate body"));
  let i = 0;
  let version = 1;
  if (fields[0]?.tag === 0xa0) {
    version = readChildren(fields[0])[0].body[0] + 1;
    i = 1;
  }
  const serial = expect(fields[i], INTEGER, "a serial number").body;
  const issuer = readName(fields[i + 2]);
  const [from, to] = readChildren(expect(fields[i + 3], SEQUENCE, "validity dates"));
  const subject = readName(fields[i + 4]);
  const extensionList = fields.slice(i + 6).find((n) => n.tag === 0xa3);
  const extensions = readExtensions(extensionList && readChildren(extensionList)[0]);
  return {
    ...extensions,
    kind: "certificate",
    version,
    // A leading zero byte only marks the number as positive.
    serial: hex(serial.length > 1 && serial[0] === 0 ? serial.subarray(1) : serial),
    subject,
    issuer,
    notBefore: readTime(from),
    notAfter: readTime(to),
    key: readKey(fields[i + 5]),
    ...readSignature(algorithm),
    selfIssued: subject.key === issuer.key,
    validation: extensions.policies.map((p) => POLICIES[p]).find(Boolean),
    der,
  };
}

export function parseCsr(der: Uint8Array): Csr {
  const [info, algorithm] = readChildren(expect(readNode(der, 0).node, SEQUENCE, "a certificate request"));
  const fields = readChildren(expect(info, SEQUENCE, "a request body"));
  let sans: San[] = [];
  for (const attribute of fields[3]?.tag === 0xa0 ? readChildren(fields[3]) : []) {
    const [type, values] = readChildren(attribute);
    if (readOid(type.body) === "1.2.840.113549.1.9.14") sans = readExtensions(readChildren(values)[0]).sans;
  }
  return { kind: "csr", subject: readName(fields[1]), key: readKey(fields[2]), sans, ...readSignature(algorithm), der };
}

/** Back to PEM, from the bytes that were read. A share link carries this, never the pasted text. */
export function toPem(item: Certificate | Csr): string {
  let binary = "";
  for (const byte of item.der) binary += String.fromCharCode(byte);
  const label = item.kind === "csr" ? "CERTIFICATE REQUEST" : "CERTIFICATE";
  return `-----BEGIN ${label}-----\n${btoa(binary).replace(/(.{64})(?=.)/g, "$1\n")}\n-----END ${label}-----`;
}

/* ---------- Reading what people paste ---------- */

const PEM = /-----BEGIN ([A-Z0-9 ]+)-----([\s\S]*?)-----END \1-----/g;

function fromBase64(text: string): Uint8Array | null {
  const clean = text.replace(/\s+/g, "");
  // No certificate is this short, and a few plain words would pass as base64.
  if (clean.length < 100 || !/^[A-Za-z0-9+/]+={0,2}$/.test(clean)) return null;
  try {
    return Uint8Array.from(atob(clean), (c) => c.charCodeAt(0));
  } catch {
    return null;
  }
}

export type Pasted = { items: (Certificate | Csr)[]; hasPrivateKey: boolean; notes: string[] } | { error: string; hasPrivateKey: boolean };

export const MAX_ITEMS = 20;

/**
 * Finds certificates and CSRs in pasted text: PEM blocks, PEM with literal \n (from JSON or an env
 * file), base64 of a PEM file (a Kubernetes Secret's tls.crt), or bare base64 DER.
 */
export function readPasted(input: string): Pasted {
  let text = input.trim();
  if (text === "") return { error: "Paste a certificate that starts with -----BEGIN CERTIFICATE-----.", hasPrivateKey: false };
  const notes: string[] = [];
  if (!text.includes("-----BEGIN")) {
    const bytes = fromBase64(text.replace(/^["']|["']$/g, ""));
    if (!bytes) return { error: "There is no certificate in this text. A PEM certificate starts with -----BEGIN CERTIFICATE-----.", hasPrivateKey: false };
    const decoded = Array.from(bytes.subarray(0, 40), (b) => String.fromCharCode(b)).join("");
    if (decoded.includes("-----BEGIN")) {
      text = new TextDecoder().decode(bytes);
      notes.push("The text was base64, like tls.crt in a Kubernetes Secret, and was decoded first.");
    } else {
      try {
        return { items: [parseCertificate(bytes)], hasPrivateKey: false, notes: ["Read as base64 DER, with no BEGIN and END lines."] };
      } catch {
        return { error: "This is base64, but not a certificate.", hasPrivateKey: false };
      }
    }
  }
  if (!/\n/.test(text) && text.includes("\\n")) text = text.replace(/\\r/g, "").replace(/\\n/g, "\n");
  const hasPrivateKey = /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/.test(text);

  const items: (Certificate | Csr)[] = [];
  const problems: string[] = [];
  let blocks = 0;
  for (const [, label, body] of text.matchAll(PEM)) {
    const certificate = label === "CERTIFICATE" || label === "X509 CERTIFICATE" || label === "TRUSTED CERTIFICATE";
    const request = label === "CERTIFICATE REQUEST" || label === "NEW CERTIFICATE REQUEST";
    if (!certificate && !request) continue;
    blocks++;
    if (blocks > MAX_ITEMS) continue;
    const der = fromBase64(body);
    try {
      if (!der) throw new DerError("not valid base64");
      // OpenSSL's "trusted" form puts its own data after the certificate.
      items.push(request ? parseCsr(der) : parseCertificate(label === "TRUSTED CERTIFICATE" ? readNode(der, 0).node.raw : der));
    } catch (error) {
      problems.push(`Block ${blocks} could not be read: ${error instanceof DerError ? error.message.toLowerCase() : "it is damaged"}. A line may be missing or changed.`);
    }
  }
  if (items.length === 0) {
    if (problems.length > 0) return { error: problems[0], hasPrivateKey };
    if (hasPrivateKey) return { error: "This is a private key, not a certificate. Paste the certificate file instead, often called fullchain.pem or tls.crt.", hasPrivateKey };
    if (/-----BEGIN (?:TRUSTED )?CERTIFICATE/.test(text)) return { error: "The -----END CERTIFICATE----- line is missing, so the end was probably cut off when copying.", hasPrivateKey };
    return { error: "There is no certificate in this text. A PEM certificate starts with -----BEGIN CERTIFICATE-----.", hasPrivateKey };
  }
  if (blocks > MAX_ITEMS) notes.push(`Only the first ${MAX_ITEMS} of ${blocks} are shown.`);
  return { items, hasPrivateKey, notes: [...notes, ...problems] };
}

/* ---------- Dates and limits ---------- */

const DAY = 86_400_000;

/**
 * Validity in days as the Baseline Requirements count it: 86,400 seconds is a day, both ends are
 * included, and any fraction above a whole day counts as one more.
 */
export const validityDays = (cert: Pick<Certificate, "notBefore" | "notAfter">) => Math.ceil((cert.notAfter - cert.notBefore + 1000) / DAY);

/** Whole days left, rounded down. Negative once expired. */
export const daysLeft = (cert: Pick<Certificate, "notAfter">, now: number) => Math.floor((cert.notAfter - now) / DAY);

/** Longest validity a public CA may give a TLS certificate issued from each date. */
export const VALIDITY_LIMITS = [
  { from: "2020-09-01", days: 398 },
  { from: "2026-03-15", days: 200 },
  { from: "2027-03-15", days: 100 },
  { from: "2029-03-15", days: 47 },
] as const;

/** Let's Encrypt's default (classic) profile. */
export const LETS_ENCRYPT = [
  { from: "2027-02-10", days: 64 },
  { from: "2028-02-16", days: 45 },
] as const;

export function limitOn(time: number): number | undefined {
  return [...VALIDITY_LIMITS].reverse().find((limit) => time >= Date.parse(`${limit.from}T00:00:00Z`))?.days;
}

/** When to renew: two thirds of the way through, as Let's Encrypt advises. */
export const renewAt = (cert: Pick<Certificate, "notBefore" | "notAfter">) => cert.notBefore + ((cert.notAfter - cert.notBefore) * 2) / 3;

/** A third of the old 398-day limit. Private certificates that last years are not "due" at two thirds. */
const LONGEST_NOTICE = 134;

/** Renewals a year for one certificate of this validity, renewed two thirds of the way through. */
export const renewalsPerYear = (days: number) => 365 / ((days * 2) / 3);

/* ---------- Host names ---------- */

/** RFC 6125 matching as browsers do it: a wildcard stands for exactly one leftmost label. */
export function hostMatches(pattern: string, host: string): boolean {
  const p = pattern.toLowerCase().replace(/\.$/, "");
  const h = host.toLowerCase().replace(/\.$/, "");
  if (p === h) return true;
  if (!p.startsWith("*.")) return false;
  const dot = h.indexOf(".");
  return dot > 0 && h.slice(dot) === p.slice(1) && p.slice(2).includes(".");
}

/** A host name from whatever was typed: a URL, host:port or a name. Null when it is not one. */
export function cleanHost(input: string): string | null {
  const text = input.trim().replace(/^[a-z][a-z0-9+.-]*:\/\//i, "").replace(/[/?#].*$/, "").replace(/^.*@/, "");
  const v6 = /^\[([0-9a-f:.]+)\](?::\d+)?$/i.exec(text)?.[1] ?? (/^[0-9a-f:]*:[0-9a-f:]*:[0-9a-f:.]*$/i.test(text) ? text : null);
  if (v6) return v6.toLowerCase();
  const host = text.replace(/:\d+$/, "").toLowerCase();
  return /^(?=.{1,253}$)[a-z0-9_](?:[a-z0-9_-]*[a-z0-9_])?(?:\.[a-z0-9_](?:[a-z0-9_-]*[a-z0-9_])?)*\.?$/.test(host) ? host : null;
}

const isIp = (host: string) => /^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host.includes(":");

export function coversHost(sans: San[], host: string): San | undefined {
  if (isIp(host)) return sans.find((san) => san.type === "IP" && san.value === host);
  return sans.find((san) => san.type === "DNS" && hostMatches(san.value, host));
}

/* ---------- Findings ---------- */

export type Level = "high" | "medium" | "low";
export interface Finding {
  id: string;
  level: Level;
  title: string;
  detail: string;
}

export const formatDay = (time: number) => new Date(time).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
const days = (n: number) => `${n.toLocaleString("en-US")} ${Math.abs(n) === 1 ? "day" : "days"}`;

/** Does `issuer` look like the certificate that signed `cert`? Compared by name, then by key id. */
export function issuedBy(cert: Certificate, issuer: Certificate): boolean {
  if (cert.issuer.key !== issuer.subject.key) return false;
  return !cert.authorityKeyId || !issuer.subjectKeyId || cert.authorityKeyId === issuer.subjectKeyId;
}

/** The certificate a server would present: the first that is not a CA, else the first. */
export const leafOf = (certs: Certificate[]) => certs.find((c) => !c.isCa) ?? certs[0];

export function checkCertificates(certs: Certificate[], now: number, host?: string | null): Finding[] {
  const out: Finding[] = [];
  const add = (id: string, level: Level, title: string, detail: string) => out.push({ id, level, title, detail });
  const leaf = leafOf(certs);
  if (!leaf) return out;

  for (const cert of certs) {
    const name = `“${shortName(cert.subject)}”`;
    const left = daysLeft(cert, now);
    if (now > cert.notAfter) {
      add("expired", "high", `${name} has expired`, `It ended on ${formatDay(cert.notAfter)}. Clients refuse the connection until the server presents a new one.`);
    } else if (now < cert.notBefore) {
      add("not-yet", "high", `${name} is not valid yet`, `It starts on ${formatDay(cert.notBefore)}. If that is in the past for you, check the clock on this computer.`);
    } else if (!cert.isCa && now >= renewAt(cert) && left <= LONGEST_NOTICE) {
      const total = validityDays(cert);
      const urgent = left < Math.min(14, total / 6);
      add("renew", urgent ? "high" : "medium", `Renew ${name} now: ${left < 1 ? "less than a day" : days(left)} left`, `It is past two thirds of its ${days(total)}, when automatic renewal should already have run. Check the renewal job and its logs.`);
    } else if (cert.isCa && left < 90) {
      add("ca-expiring", "medium", `The CA certificate ${name} expires in ${days(left)}`, "Everything it signed stops working on that day. Move to the issuer's newer intermediate.");
    }
    if (cert.key.kind === "RSA" && (cert.key.bits ?? 2048) < 2048) {
      add("weak-key", "high", `${name} has a ${cert.key.bits}-bit RSA key`, "Browsers and public CAs require at least 2048 bits. Create a new key, not only a new certificate.");
    }
    // The signature on a self-signed root is never checked, so its hash does not matter.
    if (cert.weakHash && !(cert.selfIssued && cert.isCa)) {
      add("weak-hash", "high", `${name} is signed with ${cert.weakHash}`, "Browsers reject it. Have it reissued with SHA-256 or better.");
    }
  }

  if (!leaf.isCa) {
    if (leaf.sans.length === 0) {
      add("no-san", "high", "No subject alternative names", "Browsers ignore the common name and match only the SAN list, so this certificate is valid for no host name. Reissue it with the names as SANs.");
    }
    const limit = limitOn(leaf.notBefore);
    const total = validityDays(leaf);
    if (limit && total > limit && leaf.serverAuth !== false) {
      add("too-long", "low", `Valid for ${days(total)}, over the ${limit}-day public limit`, `Public CAs could issue for at most ${limit} days on ${formatDay(leaf.notBefore)}. That is fine for a private CA your clients already trust.`);
    }
    if (leaf.extUsage && !leaf.serverAuth) {
      add("not-server", "high", "Not meant for a TLS server", `Its extended key usage is ${leaf.extUsage.join(", ")}. A web server needs “TLS server”.`);
    }
    if (host) {
      if (isIp(host) && !coversHost(leaf.sans, host)) {
        add("host", "high", `It does not cover ${host}`, "An IP address must be listed as an IP name in the certificate. Wildcards and DNS names do not cover it.");
      } else if (!coversHost(leaf.sans, host)) {
        const parent = leaf.sans.find((san) => san.type === "DNS" && san.value.startsWith("*.") && (host === san.value.slice(2) || host.endsWith(san.value.slice(1))));
        add("host", "high", `It does not cover ${host}`, parent ? `${parent.value} covers one level only: not ${parent.value.slice(2)} itself and not deeper names. Add ${host} as its own SAN.` : `The names it covers are ${leaf.sans.filter((s) => s.type === "DNS" || s.type === "IP").slice(0, 5).map((s) => s.value).join(", ") || "none"}.`);
      }
    }
    if (leaf.selfIssued) {
      add("self-signed", "medium", "Self-signed certificate", "Clients trust it only if you install it on each one. For a public site, use a public CA such as Let's Encrypt.");
    } else if (certs.length === 1) {
      add("no-intermediate", "medium", "Only the server certificate is here", `The server should also send the intermediate “${shortName(leaf.issuer)}”. Desktop browsers may fetch it themselves, while curl, Java and many mobile apps fail. With Certbot, that means fullchain.pem and not cert.pem.`);
    }
  } else if (certs.length > 1) {
    add("no-leaf", "low", "Only CA certificates here", "This looks like a CA bundle, not a server's chain.");
  }

  if (certs.length > 1 && !leaf.isCa) {
    if (certs[0] !== leaf) {
      add("order", "high", "The server certificate is not first", "Most servers, Nginx included, use the first certificate in the file as their own. Put it first, then each issuer after the one it signed.");
    } else {
      const gap = certs.findIndex((cert, i) => i > 0 && !issuedBy(certs[i - 1], cert));
      if (gap > 0) {
        const wanted = certs.some((other) => issuedBy(certs[gap - 1], other));
        add("broken-chain", wanted ? "medium" : "high", wanted ? "The chain is out of order" : `Certificate ${gap + 1} did not issue certificate ${gap}`, `“${shortName(certs[gap - 1].subject)}” was issued by “${shortName(certs[gap - 1].issuer)}”, but the next one is “${shortName(certs[gap].subject)}”.`);
      }
    }
    const root = certs.find((cert) => cert.isCa && cert.selfIssued);
    if (root) add("root-included", "low", "The root certificate is included", `Clients use their own copy of “${shortName(root.subject)}”, so sending it only makes each handshake bigger. It is harmless in a CA file.`);
  }

  const order: Record<Level, number> = { high: 0, medium: 1, low: 2 };
  return out.sort((a, b) => order[a.level] - order[b.level]);
}

export function checkCsr(csr: Csr): Finding[] {
  const out: Finding[] = [];
  if (csr.sans.length === 0) out.push({ id: "csr-no-san", level: "medium", title: "No subject alternative names in the request", detail: "Some CAs add the common name as a SAN for you; private CAs often don't. Ask for the names with -addext \"subjectAltName=DNS:example.com\" in openssl req." });
  if (csr.key.kind === "RSA" && (csr.key.bits ?? 2048) < 2048) out.push({ id: "csr-weak-key", level: "high", title: `The key is only ${csr.key.bits}-bit RSA`, detail: "Public CAs refuse keys under 2048 bits." });
  if (csr.weakHash) out.push({ id: "csr-weak-hash", level: "low", title: `The request is signed with ${csr.weakHash}`, detail: "The CA picks the hash for the certificate, but some CAs refuse the request. Sign it with SHA-256." });
  return out;
}
