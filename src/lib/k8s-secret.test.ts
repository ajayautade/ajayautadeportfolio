import { describe, expect, it } from "vitest";
import { buildSecret, decodeBase64, decodeSecrets, dockerConfigJson, encodeBase64, MASK, parseEnv, readDockerConfig, toText, utf8Bytes, type DecodedSecret, type SecretEntry } from "./k8s-secret";

const b64 = (s: string) => encodeBase64(utf8Bytes(s));
const secrets = (s: string): DecodedSecret[] => {
  const out = decodeSecrets(s);
  if ("error" in out) throw new Error(out.error);
  return out.secrets;
};
const secret = (data: Record<string, string>, extra = "", type = "Opaque") =>
  `apiVersion: v1\nkind: Secret\nmetadata:\n  name: app\ntype: ${type}\ndata:\n${Object.entries(data)
    .map(([k, v]) => `  ${k}: ${v}`)
    .join("\n")}\n${extra}`;
const one = (value: string): SecretEntry => secrets(secret({ k: value }))[0].entries[0];
const texts = (e: { warnings: { text: string }[] }) => e.warnings.map((w) => w.text).join(" ");

describe("base64", () => {
  it("round-trips UTF-8 and long values", () => {
    for (const s of ["pässwörd", "密码", "🔐", "a".repeat(100_000)]) {
      const out = decodeBase64(b64(s));
      expect(out.ok && toText(out.bytes)).toBe(s);
    }
  });

  it("accepts line breaks, as the API server does, and says what is wrong otherwise", () => {
    expect(decodeBase64("YWRt\naW4=").ok).toBe(true);
    const reason = (s: string) => {
      const out = decodeBase64(s);
      return out.ok ? "ok" : out.reason;
    };
    expect(reason("YWRt aW4=")).toContain("spaces inside");
    expect(reason("YWRtaW4")).toContain("multiple of 4");
    expect(reason("my p@ss word")).toContain("plain text");
    expect(reason("p@ssword")).toContain("character @");
    expect(reason("YQ==YQ==")).toContain("in the middle");
    expect(reason(b64("subjects?>>>").replace(/\+/g, "-").replace(/\//g, "_"))).toContain("URL-safe");
  });
});

describe("decodeSecrets", () => {
  it("decodes every value", () => {
    const [s] = secrets(secret({ username: "YWRtaW4=", password: "MWYyZDFlMmU2N2Rm" }));
    expect(s).toMatchObject({ name: "app", type: "Opaque", warnings: [] });
    expect(s.entries.map((e) => [e.key, e.text, e.size, e.warnings.length])).toEqual([
      ["username", "admin", 5, 0],
      ["password", "1f2d1e2e67df", 12, 0],
    ]);
  });

  it("flags a trailing line break on one-line values only", () => {
    expect(texts(one(b64("hunter2\n")))).toContain("echo without -n");
    expect(one(b64("line one\nline two\n")).warnings).toEqual([]);
    expect(texts(one(b64("-n hunter2\n")))).toContain("Starts with -n");
  });

  it("flags values encoded twice, without calling ordinary passwords base64", () => {
    const e = one(b64(b64("hunter2-secret")));
    expect(texts(e)).toContain("encoded twice");
    expect(e.inner).toBe("hunter2-secret");
    for (const s of ["password", "correcthorsebattery1", "9f86d081884c7d659a2feaa0c55ad015", "ABCDEFGHIJKL"]) expect(one(b64(s)).inner, s).toBeUndefined();
  });

  it("describes binary values instead of printing them", () => {
    const e = one(encodeBase64(Uint8Array.from([0x1f, 0x8b, 8, 0, 255])));
    expect(e).toMatchObject({ binary: "gzip data", size: 5 });
    expect(e.text).toBeUndefined();
    expect(one(encodeBase64(Uint8Array.from([0xc3, 0x28]))).binary).toBe("binary data");
  });

  it("never quotes a value in a warning", () => {
    for (const v of [b64("s3cr3t-value\n"), b64(b64("s3cr3t-value")), "s3cr3t-value!", b64("s3cr3t-value").replace("=", "")]) {
      const t = texts(one(v));
      expect(t).not.toContain("s3cr3t");
    }
  });

  it("reads stringData, block scalars and escapes, and says which key wins", () => {
    const [s] = secrets(secret({ user: b64("old") }, 'stringData:\n  user: new\n  esc: "caf\\u00e9"\n  conf: |\n    a: 1\n    b: 2\n  strip: |-\n    x\n'));
    expect(s.entries[0]).toMatchObject({ overridden: true });
    expect(s.entries.slice(1).map((e) => e.text)).toEqual(["new", "café", "a: 1\nb: 2\n", "x"]);
  });

  it("flags numbers and booleans, which the API server rejects", () => {
    const [s] = secrets("kind: Secret\nstringData:\n  port: 5432\n  on: true\n  ok: \"5432\"\n  v: 1.2.3\n");
    expect(s.entries.map((e) => e.warnings.some((w) => w.severity === "error"))).toEqual([true, true, false, false]);
  });

  it("reads kubectl -o json, lists and one bare value", () => {
    const json = JSON.stringify({ kind: "List", items: [{ kind: "Secret", metadata: { name: "a" }, data: { k: b64("v1") } }, { kind: "ConfigMap", metadata: { name: "c" } }] });
    const out = decodeSecrets(json);
    if ("error" in out) throw new Error(out.error);
    expect(out.secrets[0].entries[0].text).toBe("v1");
    expect(out.skipped[0].label).toBe("ConfigMap/c");
    expect(secrets("YWRtaW4=\n")[0].entries[0].text).toBe("admin");
  });

  it("checks the keys a type needs, and swapped TLS files", () => {
    expect(texts(secrets(secret({ "tls.crt": b64("x") }, "", "kubernetes.io/tls"))[0])).toContain("must have the key tls.key");
    const [s] = secrets(secret({ "tls.crt": b64("-----BEGIN PRIVATE KEY-----\n"), "tls.key": b64("-----BEGIN CERTIFICATE-----\n") }, "", "kubernetes.io/tls"));
    expect(texts(s.entries[0])).toContain("swapped");
    expect(texts(s.entries[1])).toContain("swapped");
  });

  it("explains input it cannot use", () => {
    const err = (s: string) => (decodeSecrets(s) as { error?: string }).error ?? "";
    expect(err("")).toContain("Paste a Secret");
    expect(err("{nope")).toContain("does not parse");
    expect(err("p@ss word")).toContain("not base64");
    expect(err("kind: SealedSecret\nmetadata:\n  name: x")).toContain("Only that controller");
    expect(err("hello world: foo")).toContain("No Secret");
    expect(err("kind: Secret\ndata:\n\ta: b")).toContain("tab");
  });
});

describe("Docker config", () => {
  const config = dockerConfigJson({ server: "ghcr.io", username: "bot", password: "tok:en", email: "" });
  it("lists registries and user names, never the password", () => {
    const [s] = secrets(secret({ ".dockerconfigjson": b64(config) }, "", "kubernetes.io/dockerconfigjson"));
    expect(s.entries[0].registries).toEqual([{ server: "ghcr.io", username: "bot", hasPassword: true, email: undefined }]);
    expect(JSON.stringify(s.entries[0].registries)).not.toContain("tok");
    expect(s.entries[0].warnings).toEqual([]);
  });

  it("reads the user name out of auth, and spots a credential helper", () => {
    expect(readDockerConfig(JSON.stringify({ auths: { r: { auth: b64("u:p") } } })).registries[0]).toMatchObject({ username: "u", hasPassword: true });
    expect(texts(readDockerConfig(JSON.stringify({ auths: { r: {} }, credsStore: "desktop" })))).toContain("credential helper");
    expect(texts(readDockerConfig("nope"))).toContain("not valid JSON");
  });
});

describe("parseEnv", () => {
  it("reads quotes, comments, export and values over several lines", () => {
    const out = parseEnv(`# comment\nexport A=1\nB="two words" # note\nC='$x'\nURL=postgres://u:p@h/db?a=b#frag\nKEY="-----BEGIN\nabc\n-----END"\nD=x # y\n`);
    expect(out.pairs).toEqual([
      { key: "A", value: "1" },
      { key: "B", value: "two words" },
      { key: "C", value: "$x" },
      { key: "URL", value: "postgres://u:p@h/db?a=b#frag" },
      { key: "KEY", value: "-----BEGIN\nabc\n-----END" },
      { key: "D", value: "x" },
    ]);
    expect(out.unquoted).toEqual(["B", "C", "KEY"]);
    expect(out.problems).toHaveLength(1);
  });

  it("reports what it left out", () => {
    const out = parseEnv(`nonsense\nA=1\nA=2\nB="open`);
    expect(out.pairs).toEqual([{ key: "A", value: "2" }, { key: "B", value: '"open' }]);
    expect(out.problems).toHaveLength(3);
  });
});

describe("buildSecret", () => {
  const build = (items: { key: string; value: string | Uint8Array }[], type: Parameters<typeof buildSecret>[0]["type"] = "Opaque") => buildSecret({ name: "app", namespace: "shop", type, items });

  it("writes base64 that decodes back to the same values", () => {
    const out = build([{ key: "pass", value: "pä$$: #1\n" }, { key: "file", value: Uint8Array.from([0, 255]) }]);
    if ("errors" in out) throw new Error(out.errors.join());
    const [s] = secrets(out.yaml);
    expect(s).toMatchObject({ name: "app", namespace: "shop", type: "Opaque" });
    expect(s.entries[0].text).toBe("pä$$: #1\n");
    expect(s.entries[1]).toMatchObject({ size: 2, binary: "binary data" });
    expect(out.warnings.join()).toContain("line break");
    expect(out.masked).toContain(`pass: ${MASK}`);
    expect(out.masked).not.toContain(b64("pä$$: #1\n"));
  });

  it("checks names, keys and required keys", () => {
    const errors = (o: ReturnType<typeof buildSecret>) => ("errors" in o ? o.errors.join(" ") : "");
    expect(errors(buildSecret({ name: "My App", namespace: "", type: "Opaque", items: [] }))).toMatch(/name.*at least one key/);
    expect(errors(build([{ key: "a b", value: "x" }]))).toContain("not a valid key");
    expect(errors(build([{ key: "a", value: "x" }, { key: "a", value: "y" }]))).toContain("used twice");
    expect(errors(build([{ key: "tls.crt", value: "x" }], "kubernetes.io/tls"))).toContain("needs tls.key");
  });

  it("warns when the value is already base64", () => {
    const out = build([{ key: "a", value: b64("already-encoded") }]);
    expect("warnings" in out && out.warnings.join()).toContain("already looks like base64");
  });
});

describe("only the data", () => {
  it("reads kubectl's jsonpath output and lines copied from under data", () => {
    for (const text of [`{"password":"aHVudGVyMg==","user":"YWRtaW4="}`, "  password: aHVudGVyMg==\n  user: YWRtaW4=", "data:\n  password: aHVudGVyMg==\n  user: YWRtaW4="])
      expect(secrets(text)[0].entries.map((e) => [e.key, e.text]), text).toEqual([["password", "hunter2"], ["user", "admin"]]);
  });

  it("does not take other settings for a Secret", () => {
    for (const text of ["replicas: 3\nimage: nginx", `{"name":"abc"}`, "password: hunter2"]) expect(decodeSecrets(text)).toHaveProperty("error");
  });

  it("says why kubectl describe cannot be decoded", () => {
    expect(decodeSecrets("Name:         db\nNamespace:    default\n\nType:  Opaque\n\nData\n====\npassword:  8 bytes")).toEqual({ error: expect.stringContaining("kubectl get secret db -o yaml") });
  });
});
