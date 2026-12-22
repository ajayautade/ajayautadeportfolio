/**
 * Decodes and builds Kubernetes Secrets, entirely in the browser.
 *
 * Nothing in here logs, stores or links to a value. Messages never quote a value either, so they
 * are safe to show while the values themselves are masked.
 *
 * Sources, read on 2026-12-22 (Kubernetes 1.38):
 * - https://kubernetes.io/docs/concepts/configuration/secret/ (types, keys, 1 MiB limit, stringData)
 * - https://kubernetes.io/docs/tasks/configmap-secret/managing-secret-using-config-file/ (newlines in base64)
 * - ValidateSecret() in pkg/apis/core/validation/validation.go (keys each type requires)
 * - Go encoding/base64: StdEncoding skips \r and \n, and rejects spaces, missing padding, - and _
 */
import { parseYamlDocuments, type YEntry, type YNode } from "./k8s-manifest";
import { needsQuotes, toYaml, type PlainMap } from "./yaml";
import { unreadLines, unreadWarning } from "./yaml-unread";

export const MAX_SECRET_BYTES = 1024 * 1024;

/* ------------------------------------------------------------------ */
/* Bytes, text and base64                                              */
/* ------------------------------------------------------------------ */

export const utf8Bytes = (text: string): Uint8Array => new TextEncoder().encode(text);

export function encodeBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

export type Base64Result =
  | { ok: true; bytes: Uint8Array }
  /** `bytes` is set when the value can still be read, although Kubernetes would refuse it. */
  | { ok: false; reason: string; bytes?: Uint8Array };

/** Decodes base64 the way the API server does, and says what is wrong when it would be refused. */
export function decodeBase64(value: string): Base64Result {
  const s = value.replace(/[\r\n]/g, "");
  const read = (b64: string): Uint8Array | undefined => {
    try {
      return Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    } catch {
      return undefined;
    }
  };
  if (/^[A-Za-z0-9+/]*={0,2}$/.test(s) && s.length % 4 === 0) {
    const bytes = read(s);
    if (bytes) return { ok: true, bytes };
  }
  const pad = (t: string) => {
    const bare = t.replace(/=+$/, "");
    return bare.length % 4 === 1 ? undefined : read(bare.padEnd(Math.ceil(bare.length / 4) * 4, "="));
  };
  if (/\s/.test(s)) {
    const joined = s.replace(/\s/g, "");
    if (/^[A-Za-z0-9+/]+={0,2}$/.test(joined) && joined.length % 4 === 0)
      return { ok: false, reason: "There are spaces inside the base64, usually from a value wrapped over several lines. Encode it as one line: base64 -w 0 on Linux, base64 on macOS.", bytes: read(joined) };
    return { ok: false, reason: "This is not base64: it contains spaces. It looks like plain text; put it under stringData, or encode it first." };
  }
  if (/^[A-Za-z0-9_-]+={0,2}$/.test(s) && /[-_]/.test(s)) {
    const bytes = pad(s.replace(/-/g, "+").replace(/_/g, "/"));
    if (bytes && toText(bytes) !== null)
      return { ok: false, reason: "This is URL-safe base64, with - and _. Kubernetes only accepts the standard alphabet, with + and /.", bytes };
  }
  const bad = s.match(/[^A-Za-z0-9+/=]/);
  if (bad) return { ok: false, reason: `This is not base64: it contains ${bad[0] === " " ? "a space" : `the character ${bad[0]}`}. If it is plain text, put it under stringData, or encode it first.` };
  if (/=[^=]/.test(s)) return { ok: false, reason: "There is a = in the middle. Padding only goes at the end, so two values may have been joined." };
  const bytes = pad(s);
  if (bytes && toText(bytes) !== null) return { ok: false, reason: `The length is not a multiple of 4: the = padding at the end is missing or wrong. The value may have been cut when it was copied.`, bytes };
  return { ok: false, reason: "This is not valid base64: the length is not a multiple of 4. It may be plain text, or cut short." };
}

/** Bytes as text, or null when they are not valid UTF-8 or hold control characters. A byte order mark is kept. */
export function toText(bytes: Uint8Array): string | null {
  try {
    const text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
    return /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(text) ? null : text;
  } catch {
    return null;
  }
}

const startsWith = (bytes: Uint8Array, ...head: number[]) => head.every((b, i) => bytes[i] === b);

/** What kind of binary this is, from its first bytes. */
function binaryKind(bytes: Uint8Array): string {
  if (startsWith(bytes, 0x1f, 0x8b)) return "gzip data";
  if (startsWith(bytes, 0xfe, 0xed, 0xfe, 0xed)) return "a Java keystore (JKS)";
  if (startsWith(bytes, 0x50, 0x4b, 0x03, 0x04)) return "a ZIP archive";
  if (startsWith(bytes, 0xff, 0xfe) || startsWith(bytes, 0xfe, 0xff)) return "UTF-16 text";
  if (startsWith(bytes, 0x30, 0x82)) return "DER data, such as a certificate, key or PKCS #12 keystore";
  return "binary data";
}

export const formatBytes = (n: number) => (n === 1 ? "1 byte" : n < 1024 ? `${n} bytes` : n < 1024 * 1024 ? `${(n / 1024).toFixed(1)} KiB` : `${(n / 1024 / 1024).toFixed(2)} MiB`);

/* ------------------------------------------------------------------ */
/* Decoding                                                            */
/* ------------------------------------------------------------------ */

export interface SecretWarning {
  severity: "error" | "warning" | "info";
  text: string;
}

export interface DockerRegistry {
  server: string;
  username?: string;
  hasPassword: boolean;
  email?: string;
}

export interface SecretEntry {
  key: string;
  source: "data" | "stringData";
  line?: number;
  /** Size of the decoded value. Undefined when it could not be decoded. */
  size?: number;
  /** The value as text. Undefined for binary and unreadable values. */
  text?: string;
  /** The second decoding, when the value was encoded twice. */
  inner?: string;
  /** "gzip data", "a Java keystore (JKS)" and so on. */
  binary?: string;
  /** Replaced by the same key under stringData. */
  overridden: boolean;
  warnings: SecretWarning[];
  registries?: DockerRegistry[];
}

export interface DecodedSecret {
  name: string;
  namespace?: string;
  type: string;
  line?: number;
  entries: SecretEntry[];
  warnings: SecretWarning[];
}

export interface DecodeResult {
  secrets: DecodedSecret[];
  skipped: { label: string; reason: string }[];
  warnings: string[];
}

interface RawValue {
  key: string;
  line?: number;
  value: string | null;
  /** Not a string in the source: a number, a boolean, a list or a map. */
  notString?: string;
}
interface RawSecret {
  name: string;
  namespace?: string;
  type?: string;
  line?: number;
  annotations: string[];
  data: RawValue[];
  stringData: RawValue[];
}

const KEY_RE = /^[-._a-zA-Z0-9]+$/;
const PEM_CERT = /-----BEGIN (?:TRUSTED )?CERTIFICATE-----/g;
const PEM_KEY = /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY-----/;

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** The text hidden in a value that was base64-encoded twice, or null. */
function doubleEncoded(text: string): string | null {
  const s = text.trim();
  if (s.length < 8 || s.length % 4 !== 0 || !/^[A-Za-z0-9+/\r\n]+={0,2}$/.test(s)) return null;
  const again = decodeBase64(s);
  if (!again.ok || again.bytes.length < 4) return null;
  return toText(again.bytes);
}

function valueWarnings(text: string, key: string, type: string): SecretWarning[] {
  const out: SecretWarning[] = [];
  const body = text.replace(/[\r\n]+$/, "");
  const singleLine = !/[\r\n]/.test(body);
  if (text === "") return [{ severity: "info", text: "Empty value." }];
  if (singleLine && body !== text)
    out.push({
      severity: "warning",
      text: `Ends with a ${text.endsWith("\r\n") ? "Windows line break" : "line break"}. That usually comes from echo without -n, and it becomes part of the password or token. Use printf '%s' 'value' | base64, or echo -n in bash.`,
    });
  if (/^-n /.test(text)) out.push({ severity: "warning", text: "Starts with -n and a space. Some shells print the -n of echo -n instead of obeying it. Use printf '%s' instead." });
  if (text.startsWith("\ufeff")) out.push({ severity: "warning", text: "Starts with a byte order mark, an invisible character some Windows editors add. It becomes part of the value." });
  else if (singleLine && body.trim() !== body && !/^-n /.test(text)) out.push({ severity: "warning", text: "Has a space or tab at the start or end, which becomes part of the value." });
  if (singleLine && /^(["']).*\1$/.test(body) && body.length > 1) out.push({ severity: "warning", text: "Is wrapped in quotes, and the quotes are part of the value. That happens when a .env file with quotes goes through kubectl create secret --from-env-file." });
  if (!singleLine && /\r\n/.test(body)) out.push({ severity: "info", text: "Uses Windows line breaks (CRLF)." });
  if (key !== ".dockerconfigjson" && type !== "helm.sh/release.v1" && doubleEncoded(text) !== null)
    out.push({ severity: "warning", text: "Looks base64-encoded twice: decoding it once more also gives readable text. The application would receive base64 instead of the value. Encode it once, or put the plain value under stringData." });
  return out;
}

/** Registries in a Docker config. Passwords are never returned, only whether there is one. */
export function readDockerConfig(text: string, legacy = false): { registries: DockerRegistry[]; warnings: SecretWarning[] } {
  const warnings: SecretWarning[] = [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { registries: [], warnings: [{ severity: "error", text: "This is not valid JSON, and the API server requires JSON for this Secret type." }] };
  }
  const auths = legacy ? parsed : isObject(parsed) ? parsed.auths : undefined;
  if (!isObject(auths)) {
    warnings.push({ severity: "error", text: 'There is no "auths" object, so the kubelet finds no credentials in it.' });
    if (isObject(parsed) && (parsed.credsStore || parsed.credHelpers))
      warnings.push({ severity: "error", text: "It refers to a credential helper on your computer (credsStore or credHelpers). Nodes do not have it. Create the Secret with kubectl create secret docker-registry instead." });
    return { registries: [], warnings };
  }
  const registries: DockerRegistry[] = [];
  for (const [server, raw] of Object.entries(auths)) {
    const auth = isObject(raw) ? raw : {};
    const str = (k: string) => (typeof auth[k] === "string" ? (auth[k] as string) : undefined);
    let username = str("username");
    let password = str("password");
    const encoded = str("auth");
    if (encoded) {
      const out = decodeBase64(encoded);
      const pair = out.ok ? toText(out.bytes) : null;
      const at = pair?.indexOf(":") ?? -1;
      if (pair === null || at < 0) warnings.push({ severity: "error", text: `The auth value for ${server} is not base64 of username:password.` });
      else {
        const [u, p] = [pair.slice(0, at), pair.slice(at + 1)];
        if ((username !== undefined && username !== u) || (password !== undefined && password !== p))
          warnings.push({ severity: "warning", text: `The auth value for ${server} does not match its username and password fields.` });
        username ??= u;
        password ??= p;
        if (/[\r\n]$/.test(p)) warnings.push({ severity: "warning", text: `The password for ${server} ends with a line break, which most registries refuse.` });
      }
    }
    const token = str("identitytoken") ?? str("registrytoken");
    if (!username && !password && !token) warnings.push({ severity: "error", text: `The entry for ${server} has no credentials.${isObject(parsed) && parsed.credsStore ? " They are in the credential helper named by credsStore, which nodes do not have." : ""}` });
    registries.push({ server, username, hasPassword: Boolean(password || token), email: str("email") });
  }
  if (registries.length === 0) warnings.push({ severity: "error", text: "It lists no registries." });
  return { registries, warnings };
}

function decodeEntry(raw: RawValue, source: "data" | "stringData", type: string, overridden: boolean): SecretEntry {
  const entry: SecretEntry = { key: raw.key, source, line: raw.line, overridden, warnings: [] };
  const warn = (severity: SecretWarning["severity"], text: string) => entry.warnings.push({ severity, text });
  if (!KEY_RE.test(raw.key) || raw.key === "." || raw.key.startsWith("..") || raw.key.length > 253) warn("error", "This key is not allowed. Keys can hold letters, digits, -, _ and ., up to 253 characters, and cannot be . or start with two dots.");
  if (raw.notString) {
    warn("error", `The value is ${raw.notString}. The API server only accepts strings here${source === "stringData" ? ", so put it in quotes" : ""}.`);
    if (raw.value === null) return entry;
  }
  if (overridden) warn("info", "The same key is also under stringData, and that one wins.");

  let bytes: Uint8Array;
  if (source === "stringData") {
    bytes = utf8Bytes(raw.value ?? "");
    if (doubleEncoded(raw.value ?? "") !== null)
      warn("warning", "Looks like base64. stringData takes the plain value and Kubernetes encodes it, so the application would receive the base64 text. Move it to data, or write the plain value.");
  } else {
    const value = raw.value ?? "";
    if (/^ENC\[/.test(value)) {
      warn("info", "Encrypted by SOPS. Only sops with the right key can read it.");
      return entry;
    }
    const out = decodeBase64(value);
    if (!out.ok) warn("error", `${out.reason} The API server refuses the Secret as it is.`);
    if (!out.bytes) return entry;
    bytes = out.bytes;
  }

  entry.size = bytes.length;
  const text = toText(bytes);
  if (text === null) {
    entry.binary = binaryKind(bytes);
    if (entry.binary === "UTF-16 text") warn("warning", "This is UTF-16, which Windows PowerShell writes by default. Most applications expect UTF-8.");
    return entry;
  }
  entry.text = text;
  if (source === "data") {
    entry.warnings.push(...valueWarnings(text, raw.key, type));
    if (type === "helm.sh/release.v1" && raw.key === "release") warn("info", "Helm stores a release as gzip inside a second layer of base64, so this is still encoded. helm get manifest shows what is in it.");
    else entry.inner = doubleEncoded(text) ?? undefined;
  }
  if (raw.key === ".dockerconfigjson" || raw.key === ".dockercfg") {
    const docker = readDockerConfig(text, raw.key === ".dockercfg");
    entry.registries = docker.registries;
    entry.warnings = [...entry.warnings.filter((w) => w.severity === "error"), ...docker.warnings];
  }
  return entry;
}

/** Keys each built-in type needs, as ValidateSecret checks them. */
const REQUIRED: Record<string, string[]> = {
  "kubernetes.io/tls": ["tls.crt", "tls.key"],
  "kubernetes.io/dockerconfigjson": [".dockerconfigjson"],
  "kubernetes.io/dockercfg": [".dockercfg"],
  "kubernetes.io/ssh-auth": ["ssh-privatekey"],
};

function decodeSecret(raw: RawSecret): DecodedSecret {
  const type = raw.type || "Opaque";
  const literal = new Set(raw.stringData.map((v) => v.key));
  const entries = [...raw.data.map((v) => decodeEntry(v, "data", type, literal.has(v.key))), ...raw.stringData.map((v) => decodeEntry(v, "stringData", type, false))];
  const warnings: SecretWarning[] = [];
  const live = new Map(entries.filter((e) => !e.overridden).map((e) => [e.key, e]));

  for (const key of REQUIRED[type] ?? []) if (!live.has(key)) warnings.push({ severity: "error", text: `A ${type} Secret must have the key ${key}. The API server refuses it without.` });
  if (type === "kubernetes.io/basic-auth" && !live.has("username") && !live.has("password"))
    warnings.push({ severity: "error", text: "A kubernetes.io/basic-auth Secret must have username or password. The API server refuses it without." });
  if (type === "kubernetes.io/service-account-token" && !raw.annotations.includes("kubernetes.io/service-account.name"))
    warnings.push({ severity: "error", text: "A service account token Secret needs the annotation kubernetes.io/service-account.name." });
  if (raw.annotations.includes("kubectl.kubernetes.io/last-applied-configuration"))
    warnings.push({ severity: "info", text: "The kubectl.kubernetes.io/last-applied-configuration annotation holds a second copy of the values, as they were last applied. Remove it as well before you share this manifest." });

  if (type === "kubernetes.io/tls") {
    const [crt, key] = [live.get("tls.crt"), live.get("tls.key")];
    const certs = crt?.text?.match(PEM_CERT)?.length ?? 0;
    if (crt?.text !== undefined && certs === 0)
      crt.warnings.push({ severity: "error", text: PEM_KEY.test(crt.text) ? "This is a private key. tls.crt and tls.key look swapped." : "There is no PEM certificate in it (-----BEGIN CERTIFICATE-----)." });
    else if (certs) crt!.warnings.push({ severity: "info", text: certs === 1 ? "One certificate. If a public CA issued it, clients usually also need the intermediate certificate after it." : `${certs} certificates in the chain.` });
    if (key?.text !== undefined && !PEM_KEY.test(key.text))
      key.warnings.push({ severity: "error", text: /-----BEGIN (?:TRUSTED )?CERTIFICATE-----/.test(key.text) ? "This is a certificate. tls.crt and tls.key look swapped." : "There is no PEM private key in it (-----BEGIN PRIVATE KEY-----)." });
    if (key?.text !== undefined && /ENCRYPTED/.test(key.text)) key.warnings.push({ severity: "warning", text: "The private key is protected with a passphrase. Ingress controllers cannot ask for one, so store it without." });
    for (const e of [crt, key]) if (e?.binary) e.warnings.push({ severity: "error", text: "TLS Secrets hold PEM text, and this is binary. Convert it with openssl first." });
  }
  const total = [...live.values()].reduce((n, e) => n + (e.size ?? 0), 0);
  if (total > MAX_SECRET_BYTES) warnings.push({ severity: "error", text: `The values add up to ${formatBytes(total)}. A Secret can hold 1 MiB at most.` });
  if (entries.length === 0) warnings.push({ severity: "info", text: "This Secret has no data." });
  return { name: raw.name || "(no name)", namespace: raw.namespace, type, line: raw.line, entries, warnings };
}

/** Kinds that hold secrets in a form this tool cannot read. */
const NOT_READABLE: Record<string, string> = {
  SealedSecret: "encrypted for the Sealed Secrets controller in the cluster. Only that controller can decrypt it.",
  ExternalSecret: "a pointer to a secret store. The values are in the Secret the operator creates from it.",
  SecretProviderClass: "a pointer to a secret store, with no values in it.",
  ConfigMap: "a ConfigMap. Its data is plain text already.",
};

const child = (n: YNode | undefined, key: string): YNode | undefined => (n?.kind === "map" ? n.entries.find((e) => e.key === key)?.value : undefined);
const str = (n: YNode | undefined): string | undefined => (n?.kind === "scalar" && n.value !== null ? n.value : undefined);

/** Reads one `key: value` entry, going back to the source line for what the shared reader simplifies. */
function yamlValue(e: YEntry, lines: string[]): RawValue {
  const out: RawValue = { key: e.key, line: e.line, value: null };
  if (e.value.kind !== "scalar") return { ...out, notString: e.value.kind === "seq" ? "a list" : "a map" };
  out.value = e.value.value;
  const source = (lines[e.line - 1] ?? "").trimEnd();
  const block = source.match(/[:\s]([|>])([-+0-9]*)$/);
  // Block scalars end with a line break unless they are marked with a minus sign.
  if (block && out.value) {
    if (!block[2].includes("-")) out.value += "\n";
    return out;
  }
  const quoted = source.match(/:\s+("(?:[^"\\]|\\.)*")\s*(?:#.*)?$/);
  if (quoted) {
    try {
      out.value = JSON.parse(quoted[1]) as string; // reads \u, \r and the other escapes
    } catch {
      // An escape only YAML has: keep what the shared reader made of it.
    }
  } else if (out.value !== null && !/["']/.test(source) && needsQuotes(out.value) && /^(?:[-+]?[\d._]+(?:e[-+]?\d+)?|true|false|0x[0-9a-f]+)$/i.test(out.value)) {
    out.notString = /^(true|false)$/i.test(out.value) ? "a boolean, not text" : "a number, not text";
  }
  return out;
}

function fromYaml(n: YNode, lines: string[]): RawSecret {
  const values = (key: string) => {
    const node = child(n, key);
    return node?.kind === "map" ? node.entries.map((e) => yamlValue(e, lines)) : [];
  };
  const meta = child(n, "metadata");
  const annotations = child(meta, "annotations");
  return {
    name: str(child(meta, "name")) ?? "",
    namespace: str(child(meta, "namespace")),
    type: str(child(n, "type")),
    line: n.line,
    annotations: annotations?.kind === "map" ? annotations.entries.map((e) => e.key) : [],
    data: values("data"),
    stringData: values("stringData"),
  };
}

function fromJson(o: Record<string, unknown>): RawSecret {
  const values = (key: string): RawValue[] =>
    isObject(o[key])
      ? Object.entries(o[key]).map(([k, v]) =>
          typeof v === "string" || v === null ? { key: k, value: v as string | null } : { key: k, value: typeof v === "object" ? null : String(v), notString: Array.isArray(v) ? "a list" : typeof v === "object" ? "a map" : `a ${typeof v}, not text` },
        )
      : [];
  const meta = isObject(o.metadata) ? o.metadata : {};
  const text = (v: unknown) => (typeof v === "string" ? v : undefined);
  return { name: text(meta.name) ?? "", namespace: text(meta.namespace), type: text(o.type), annotations: isObject(meta.annotations) ? Object.keys(meta.annotations) : [], data: values("data"), stringData: values("stringData") };
}

export function decodeSecrets(input: string): DecodeResult | { error: string } {
  if (!input.trim()) return { error: "Paste a Secret manifest, or one base64 value." };
  const result: DecodeResult = { secrets: [], skipped: [], warnings: [] };
  const take = (kind: string | undefined, name: string, read: () => RawSecret) => {
    if (kind === "Secret") result.secrets.push(decodeSecret(read()));
    else result.skipped.push({ label: `${kind ?? "no kind"}/${name || "(no name)"}`, reason: NOT_READABLE[kind ?? ""] ?? "not a Secret." });
  };

  if (/^\s*[{[]/.test(input)) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(input);
    } catch {
      return { error: "This looks like JSON but does not parse. Paste the whole output of kubectl get secret NAME -o json." };
    }
    const visit = (v: unknown) => {
      if (!isObject(v)) return;
      const kind = typeof v.kind === "string" ? v.kind : undefined;
      if (Array.isArray(v.items)) v.items.forEach((i) => visit(isObject(i) && !i.kind && kind === "SecretList" ? { ...i, kind: "Secret" } : i));
      else if (kind === undefined && isObject(v.auths)) {
        const docker = readDockerConfig(JSON.stringify(v));
        result.secrets.push({ name: "Docker config", type: "pasted directly, not in a Secret", warnings: [], entries: [{ key: "config.json", source: "stringData", size: utf8Bytes(input).length, text: input, overridden: false, warnings: docker.warnings, registries: docker.registries }] });
      } else take(kind, isObject(v.metadata) ? String(v.metadata.name ?? "") : "", () => fromJson(v));
    };
    (Array.isArray(parsed) ? parsed : [parsed]).forEach(visit);
  } else {
    // One bare value, such as the output of -o jsonpath='{.data.password}'.
    const bare = input.trim();
    if (/^[A-Za-z0-9+/_=\r\n-]+$/.test(bare) && !bare.startsWith("---")) {
      const entry = decodeEntry({ key: "value", value: bare }, "data", "Opaque", false);
      if (entry.size === undefined) return { error: decodeBase64(bare).ok ? "Could not read this value." : (decodeBase64(bare) as { reason: string }).reason };
      result.secrets.push({ name: "One base64 value", type: "pasted directly, not in a Secret", entries: [entry], warnings: [] });
      return result;
    }
    if (!/[\n:]/.test(bare)) return { error: (decodeBase64(bare) as { reason?: string }).reason ?? "Could not read this value." };
    let nodes: YNode[];
    try {
      const { docs, tabLine } = parseYamlDocuments(input);
      if (tabLine !== undefined) return { error: `Line ${tabLine} is indented with a tab. YAML only allows spaces.` };
      nodes = docs.map((d) => d.node);
    } catch {
      return { error: "Could not read this as YAML." };
    }
    const lines = input.replace(/\r\n?/g, "\n").split("\n");
    const visit = (n: YNode) => {
      const kind = str(child(n, "kind"));
      const list = child(n, "items");
      if (list?.kind === "seq") return list.items.forEach(visit);
      if (n.kind !== "map") return void result.skipped.push({ label: `line ${n.line}`, reason: "not a Kubernetes object." });
      if (kind === undefined && (child(n, "data") || child(n, "stringData"))) {
        result.warnings.push("There is no kind in this manifest, so it is read as a Secret. kubectl needs kind: Secret and apiVersion: v1.");
        return take("Secret", "", () => fromYaml(n, lines));
      }
      take(kind, str(child(child(n, "metadata"), "name")) ?? "", () => fromYaml(n, lines));
    };
    nodes.forEach(visit);
    const unread = unreadWarning(unreadLines(input, nodes));
    if (unread) result.warnings.push(unread);
  }
  if (result.secrets.length === 0)
    return { error: result.skipped.length ? `No Secret in this text. ${result.skipped.map((s) => `${s.label}: ${s.reason}`).join(" ")}` : "No Secret in this text. Paste the whole manifest, with kind: Secret, or one base64 value." };
  return result;
}

/* ------------------------------------------------------------------ */
/* Encoding                                                            */
/* ------------------------------------------------------------------ */

export interface EnvLine {
  key: string;
  value: string;
}

/**
 * Reads KEY=value lines: comments, `export`, and values in single or double quotes, which may run
 * over several lines. Quotes are removed, as Docker Compose does. kubectl --from-env-file keeps them.
 */
export function parseEnv(input: string): { pairs: EnvLine[]; problems: string[]; unquoted: string[] } {
  const lines = input.replace(/^\ufeff/, "").replace(/\r\n?/g, "\n").split("\n");
  const pairs: EnvLine[] = [];
  const problems: string[] = [];
  const unquoted: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const start = i + 1;
    const line = lines[i].trimStart();
    if (line.trim() === "" || line.startsWith("#")) continue;
    const m = line.match(/^(?:export\s+)?([^\s=]+)\s*=(.*)$/);
    if (!m) {
      problems.push(`Line ${start} has no = sign and was left out.`);
      continue;
    }
    const key = m[1];
    let value = m[2].trim();
    const quote = value[0];
    if (quote === '"' || quote === "'") {
      const closed = (s: string) => {
        for (let j = 1; j < s.length; j++) {
          if (s[j] === "\\" && quote === '"') j++;
          else if (s[j] === quote) return j;
        }
        return -1;
      };
      let whole = m[2].trimStart();
      let end = closed(whole);
      let j = i;
      while (end < 0 && j + 1 < lines.length) {
        whole += `\n${lines[++j]}`;
        end = closed(whole);
      }
      if (end < 0) {
        problems.push(`Line ${start}: the quote around ${key} is never closed, so it was read as it stands.`);
      } else {
        i = j;
        const tail = whole.slice(end + 1).trim();
        if (tail !== "" && !tail.startsWith("#")) problems.push(`Line ${j + 1}: the text after the closing quote of ${key} was left out.`);
        value = whole.slice(1, end);
        if (quote === '"') value = value.replace(/\\([nrt"\\$])/g, (_, c: string) => ({ n: "\n", r: "\r", t: "\t" })[c] ?? c);
        unquoted.push(key);
      }
    } else {
      const comment = value.search(/\s#/);
      if (comment >= 0) {
        value = value.slice(0, comment).trimEnd();
        problems.push(`Line ${start}: the text after # was read as a comment. Put the value of ${key} in quotes if the # belongs to it.`);
      }
    }
    const existing = pairs.find((p) => p.key === key);
    if (existing) {
      problems.push(`${key} appears twice. The last value is used.`);
      existing.value = value;
    } else pairs.push({ key, value });
  }
  return { pairs, problems, unquoted };
}

export const SECRET_TYPES = ["Opaque", "kubernetes.io/tls", "kubernetes.io/dockerconfigjson", "kubernetes.io/basic-auth", "kubernetes.io/ssh-auth"] as const;
export type SecretType = (typeof SECRET_TYPES)[number];

export interface SecretItem {
  key: string;
  value: string | Uint8Array;
}

export interface DockerInput {
  server: string;
  username: string;
  password: string;
  email: string;
}

/** The .dockerconfigjson content kubectl create secret docker-registry writes. */
export function dockerConfigJson(d: DockerInput): string {
  const auth = encodeBase64(utf8Bytes(`${d.username}:${d.password}`));
  return JSON.stringify({ auths: { [d.server]: { username: d.username, password: d.password, ...(d.email ? { email: d.email } : {}), auth } } });
}

export interface SecretBuild {
  yaml: string;
  /** The same YAML with every value replaced by dots. */
  masked: string;
  warnings: string[];
  keys: number;
  size: number;
}

const DNS_SUBDOMAIN = /^(?=.{1,253}$)[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*$/;
const DNS_LABEL = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/;
export const MASK = "••••••••";

export function buildSecret(input: { name: string; namespace: string; type: SecretType; items: SecretItem[] }): SecretBuild | { errors: string[] } {
  const errors: string[] = [];
  const name = input.name.trim();
  const namespace = input.namespace.trim();
  if (!DNS_SUBDOMAIN.test(name)) errors.push("Enter a name: lower-case letters, digits, - and ., starting and ending with a letter or digit.");
  if (namespace && !DNS_LABEL.test(namespace)) errors.push("The namespace can hold lower-case letters, digits and -, 63 characters at most.");
  const items = input.items.filter((i) => i.key.trim() !== "" || i.value.length > 0).map((i) => ({ key: i.key.trim(), value: i.value }));
  if (items.length === 0) errors.push("Add at least one key and value.");
  const seen = new Set<string>();
  for (const { key } of items) {
    if (!key) errors.push("One value has no key.");
    else if (!KEY_RE.test(key) || key === "." || key.startsWith("..") || key.length > 253) errors.push(`"${key}" is not a valid key. Use letters, digits, -, _ and ., up to 253 characters.`);
    if (key && seen.has(key)) errors.push(`${key} is used twice.`);
    seen.add(key);
  }
  for (const key of REQUIRED[input.type] ?? []) if (!items.some((i) => i.key === key && i.value.length > 0)) errors.push(`A ${input.type} Secret needs ${key}.`);
  if (input.type === "kubernetes.io/basic-auth" && !seen.has("username") && !seen.has("password")) errors.push("A kubernetes.io/basic-auth Secret needs username or password.");

  const encoded = items.map((i) => ({ key: i.key, bytes: typeof i.value === "string" ? utf8Bytes(i.value) : i.value }));
  const size = encoded.reduce((n, i) => n + i.bytes.length, 0);
  if (size > MAX_SECRET_BYTES) errors.push(`The values add up to ${formatBytes(size)}. A Secret can hold 1 MiB at most.`);
  if (errors.length) return { errors: [...new Set(errors)] };

  const warnings: string[] = [];
  for (const i of encoded) {
    const text = toText(i.bytes);
    if (i.bytes.length === 0) warnings.push(`${i.key} is empty.`);
    if (text === null || text === "" || i.key === ".dockerconfigjson") continue;
    const body = text.replace(/[\r\n]+$/, "");
    if (body !== text && !/[\r\n]/.test(body)) warnings.push(`${i.key} ends with a line break, which becomes part of the value.`);
    if (doubleEncoded(text) !== null) warnings.push(`${i.key} already looks like base64. Enter the plain value: it is encoded for you here.`);
  }
  if (input.type === "kubernetes.io/tls")
    for (const [key, re, what] of [["tls.crt", /-----BEGIN (?:TRUSTED )?CERTIFICATE-----/, "certificate"], ["tls.key", PEM_KEY, "private key"]] as const) {
      const item = encoded.find((i) => i.key === key);
      if (item && !re.test(toText(item.bytes) ?? "")) warnings.push(`${key} does not contain a PEM ${what}.`);
    }

  const doc = (value: (bytes: Uint8Array) => string): PlainMap => ({
    apiVersion: "v1",
    kind: "Secret",
    metadata: { name, ...(namespace ? { namespace } : {}) },
    type: input.type,
    data: Object.fromEntries(encoded.map((i) => [i.key, value(i.bytes)])),
  });
  return { yaml: toYaml(doc(encodeBase64)).trimEnd(), masked: toYaml(doc(() => MASK)).trimEnd(), warnings, keys: encoded.length, size };
}
