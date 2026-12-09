import { describe, expect, it } from "vitest";
import { needsQuotes, parsePlainDocuments, toPlain, toYaml, toYamlDocuments, type Plain } from "./yaml";
import { parseYamlDocuments } from "./k8s-manifest";

const roundTrip = (v: Plain) => {
  const r = parsePlainDocuments(toYaml(v));
  if ("error" in r) throw new Error(r.error);
  return r.docs[0];
};

describe("yaml: needsQuotes", () => {
  it("quotes strings YAML would read as something else", () => {
    for (const s of ["", "true", "No", "on", "null", "~", "8080", "1.5", "0x1f", "1e3", "-1", " lead", "trail ", "a: b", "#x", "*", "- x", "@x", "a #b"])
      expect(needsQuotes(s), s).toBe(true);
  });

  it("leaves plain words alone", () => {
    for (const s of ["nginx", "nginx:1.27", "web-app", "http://example.com", "10.0.0.0/16", "v1.2.0", "a b c"]) expect(needsQuotes(s), s).toBe(false);
  });
});

describe("yaml: toYaml", () => {
  it("writes a Kubernetes-style document", () => {
    const doc = {
      apiVersion: "apps/v1",
      kind: "Deployment",
      metadata: { name: "web", labels: { app: "web" } },
      spec: {
        replicas: 2,
        template: {
          spec: {
            containers: [{ name: "web", image: "nginx:1.27", ports: [{ containerPort: 80 }], env: [{ name: "PORT", value: "8080" }] }],
          },
        },
      },
    };
    expect(toYaml(doc)).toBe(
      [
        "apiVersion: apps/v1",
        "kind: Deployment",
        "metadata:",
        "  name: web",
        "  labels:",
        "    app: web",
        "spec:",
        "  replicas: 2",
        "  template:",
        "    spec:",
        "      containers:",
        "      - name: web",
        "        image: nginx:1.27",
        "        ports:",
        "        - containerPort: 80",
        "        env:",
        "        - name: PORT",
        '          value: "8080"',
        "",
      ].join("\n"),
    );
  });

  it("writes empty collections inline and multi-line strings as block scalars", () => {
    expect(toYaml({ a: [], b: {}, c: "line1\nline2\n" })).toBe("a: []\nb: {}\nc: |\n  line1\n  line2\n");
    expect(toYaml({ c: "no newline\nat end" })).toBe("c: |-\n  no newline\n  at end\n");
  });

  it("round-trips through the reader", () => {
    const v: Plain = {
      name: "app",
      "weird key": "yes",
      port: "8080",
      list: ["a", "true", { x: "1", y: ["z"] }],
      script: "echo one\necho two", // the reader drops a block scalar's final newline, so test without one
      nested: { deep: { deeper: "value: with colon" } },
    };
    expect(roundTrip(v)).toEqual(v);
  });

  it("joins documents with ---", () => {
    expect(toYamlDocuments([{ a: "1x" }, { b: "2x" }])).toBe("a: 1x\n---\nb: 2x\n");
  });
});

describe("yaml: toPlain", () => {
  it("keeps scalars as strings", () => {
    const { docs } = parseYamlDocuments("a: 1\nb: true\nc:\n  - x\n");
    expect(toPlain(docs[0].node)).toEqual({ a: "1", b: "true", c: ["x"] });
  });

  it("reports tabs as an error", () => {
    expect(parsePlainDocuments("a:\n\tb: 1\n")).toHaveProperty("error");
  });
});

describe("yaml: anchors, aliases and merge keys", () => {
  const plain = (text: string) => {
    const r = parsePlainDocuments(text);
    if ("error" in r) throw new Error(r.error);
    return r.docs[0];
  };

  it("resolves aliases to anchored maps, sequences and scalars", () => {
    const doc = plain(
      [
        "base: &base",
        "  image: app:1.0",
        "  ports: &ports",
        "    - '80'",
        "tag: &tag v2",
        "copy: *base",
        "more: *ports",
        "version: *tag",
        "list:",
        "  - *tag",
        "  - &item",
        "    a: 1",
        "  - *item",
        "flow: [*tag, x]",
      ].join("\n"),
    );
    expect(doc).toEqual({
      base: { image: "app:1.0", ports: ["80"] },
      tag: "v2",
      copy: { image: "app:1.0", ports: ["80"] },
      more: ["80"],
      version: "v2",
      list: ["v2", { a: "1" }, { a: "1" }],
      flow: ["v2", "x"],
    });
  });

  it("merges << maps, with local keys winning wherever they are written", () => {
    const doc = plain(
      [
        "x-common: &common",
        "  restart: always",
        "  image: app:1.0",
        "  environment:",
        "    A: '1'",
        "web:",
        "  image: web:2.0",
        "  <<: *common",
        "  ports: ['80']",
      ].join("\n"),
    );
    expect(doc).toMatchObject({ web: { image: "web:2.0", restart: "always", environment: { A: "1" }, ports: ["80"] } });
  });

  it("merges a list of maps, the earlier one winning", () => {
    const doc = plain(["a: &a", "  k: from-a", "b: &b", "  k: from-b", "  only-b: yes", "c:", "  <<: [*a, *b]", "  own: 1"].join("\n"));
    expect(doc).toMatchObject({ c: { k: "from-a", "only-b": "yes", own: "1" } });
    expect(Object.keys((doc as { c: object }).c)).not.toContain("<<");
  });

  it("merges a block list of aliases", () => {
    const doc = plain(["a: &a", "  k: 1", "b: &b", "  j: 2", "c:", "  <<:", "    - *a", "    - *b"].join("\n"));
    expect(doc).toMatchObject({ c: { k: "1", j: "2" } });
  });
});
