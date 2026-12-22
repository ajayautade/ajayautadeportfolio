import { describe, expect, it } from "vitest";
import { convertIngress, convertRedirect, convertRewrite, nameFromHost, pathForm, regexValue, shareableInput, type GatewayOptions, type GatewayResult } from "./ingress-gateway";
import { isMap, parsePlainDocuments, type Plain, type PlainMap } from "./yaml";

interface P { path?: string; type?: string; svc?: string; port?: string | number }
interface I { name?: string; ns?: string; ann?: Record<string, string>; host?: string | null; paths?: P[]; tls?: { hosts?: string[]; secret?: string }[]; extra?: string }

const N = "nginx.ingress.kubernetes.io/";
function ingress({ name = "app", ns, ann = {}, host = "example.com", paths = [{}], tls, extra = "" }: I = {}): string {
  const annotations = Object.entries(ann).map(([k, v]) => `    ${k.includes("/") ? k : N + k}: ${JSON.stringify(v)}`);
  return [
    "apiVersion: networking.k8s.io/v1", "kind: Ingress", "metadata:", `  name: ${name}`,
    ...(ns ? [`  namespace: ${ns}`] : []),
    ...(annotations.length ? ["  annotations:", ...annotations] : []),
    "spec:", "  ingressClassName: nginx",
    ...(tls ? ["  tls:", ...tls.flatMap((t) => [`  - hosts: [${(t.hosts ?? []).map((h) => `"${h}"`).join(", ")}]`, ...(t.secret ? [`    secretName: ${t.secret}`] : [])])] : []),
    extra,
    "  rules:", host ? `  - host: "${host}"` : "  - http:", ...(host ? ["    http:"] : []), "      paths:",
    ...paths.flatMap((p) => [
      `      - path: ${JSON.stringify(p.path ?? "/")}`, `        pathType: ${p.type ?? "Prefix"}`, "        backend:", "          service:", `            name: ${p.svc ?? "web"}`, "            port:",
      typeof p.port === "string" ? `              name: ${p.port}` : `              number: ${p.port ?? 80}`,
    ]),
  ].filter((l) => l !== "").join("\n");
}

function run(text: string, options?: GatewayOptions): GatewayResult {
  const r = convertIngress(text, options);
  if ("error" in r) throw new Error(r.error);
  return r;
}
const docs = (r: GatewayResult): PlainMap[] => {
  const p = parsePlainDocuments(r.yaml);
  if ("error" in p) throw new Error(p.error);
  return p.docs as PlainMap[];
};
const at = (v: Plain | undefined, ...keys: (string | number)[]): Plain | undefined =>
  keys.reduce<Plain | undefined>((x, k) => (Array.isArray(x) ? x[k as number] : isMap(x) ? x[k as string] : undefined), v);
const kind = (r: GatewayResult, k: string) => docs(r).filter((d) => d.kind === k);
const route = (r: GatewayResult, name: string) => kind(r, "HTTPRoute").find((d) => at(d, "metadata", "name") === name)!;
const rules = (r: GatewayResult, name = "app-example-com") => at(route(r, name), "spec", "rules") as PlainMap[];
const row = (r: GatewayResult, key: string) => r.annotations.find((a) => a.key === (key.includes("/") ? key : N + key))!;
const text = (r: GatewayResult) => JSON.stringify([r.checks, r.fixes]);

describe("plain conversion", () => {
  it("writes a Gateway and an HTTPRoute (ingress2gateway case: simple ingress)", () => {
    const r = run(ingress({ name: "simple", ns: "test", paths: [{ path: "/foo", svc: "example", port: 3000 }] }), { gatewayClassName: "simple", gatewayName: "simple" });
    const [gw] = kind(r, "Gateway");
    expect(gw.apiVersion).toBe("gateway.networking.k8s.io/v1");
    expect(at(gw, "spec", "gatewayClassName")).toBe("simple");
    expect(at(gw, "spec", "listeners")).toEqual([{ name: "http", port: "80", protocol: "HTTP" }]);
    const hr = route(r, "simple-example-com");
    expect(at(hr, "spec", "hostnames")).toEqual(["example.com"]);
    expect(at(hr, "spec", "parentRefs")).toEqual([{ name: "simple", sectionName: "http" }]);
    expect(at(hr, "spec", "rules")).toEqual([{ matches: [{ path: { type: "PathPrefix", value: "/foo" } }], backendRefs: [{ name: "example", port: "3000" }] }]);
    expect(r.fixes).toEqual([]);
  });

  it("maps path types and flags the string prefix of ImplementationSpecific", () => {
    const r = run(ingress({ paths: [{ path: "/a", type: "Exact" }, { path: "/b", type: "Prefix" }, { path: "/c", type: "ImplementationSpecific" }] }));
    expect(rules(r).map((x) => at(x, "matches", 0, "path", "type"))).toEqual(["Exact", "PathPrefix", "PathPrefix"]);
    expect(text(r)).toContain("/csomething");
  });

  it("keeps wildcard hosts and names them like ingress2gateway", () => {
    const r = run(ingress({ host: "*.example.com" }));
    expect(at(route(r, "app-example-com"), "spec", "hostnames")).toEqual(["*.example.com"]);
    expect([nameFromHost("*.a.io"), nameFromHost(""), nameFromHost("a.b.c")]).toEqual(["a-io", "all-hosts", "a-b-c"]);
  });

  it("omits hostnames for a rule without a host", () => {
    const r = run(ingress({ host: null }));
    expect(at(route(r, "app-all-hosts"), "spec", "hostnames")).toBeUndefined();
  });

  it("merges paths for one host across Ingresses and reports duplicates", () => {
    const r = run([ingress({ name: "a", paths: [{ path: "/x" }] }), ingress({ name: "b", paths: [{ path: "/y" }, { path: "/x", svc: "other" }] })].join("\n---\n"));
    expect(kind(r, "HTTPRoute")).toHaveLength(1);
    expect(rules(r, "a-example-com")).toHaveLength(2);
    expect(r.fixes[0].detail).toContain("also defined in a");
  });

  it("splits more than 16 rules over several routes", () => {
    const r = run(ingress({ paths: Array.from({ length: 20 }, (_, i) => ({ path: `/p${i}` })) }));
    expect(rules(r)).toHaveLength(16);
    expect(rules(r, "app-example-com-2")).toHaveLength(4);
  });

  it("adds the redirect nginx sends for a missing trailing slash", () => {
    const r = run(ingress({ paths: [{ path: "/my-path/", type: "Exact" }] }));
    expect(rules(r)[1]).toEqual({
      matches: [{ path: { type: "Exact", value: "/my-path" } }],
      filters: [{ type: "RequestRedirect", requestRedirect: { path: { type: "ReplaceFullPath", replaceFullPath: "/my-path/" }, statusCode: "301" } }],
    });
    expect(rules(run(ingress({ paths: [{ path: "/a/" }, { path: "/a", type: "Exact" }] })))).toHaveLength(2);
  });
});

describe("service ports by name", () => {
  const yaml = ingress({ paths: [{ port: "http" }] });
  it("asks for the number and leaves the port out until it is known", () => {
    const r = run(yaml);
    expect(r.namedPorts).toEqual([{ key: "/web:http", namespace: "", service: "web", portName: "http", number: undefined, source: undefined }]);
    expect(at(rules(r)[0], "backendRefs", 0)).toEqual({ name: "web" });
    expect(r.yaml).toMatch(/^# Not ready to apply/);
  });
  it("uses the number typed in, or the pasted Service", () => {
    expect(at(rules(run(yaml, { portNumbers: { "/web:http": "8080" } }))[0], "backendRefs", 0, "port")).toBe("8080");
    expect(run(yaml, { portNumbers: { "/web:http": "99999" } }).namedPorts[0].number).toBeUndefined();
    const svc = "apiVersion: v1\nkind: Service\nmetadata:\n  name: web\nspec:\n  ports:\n  - name: http\n    port: 81\n    targetPort: 8080";
    const r = run(`${svc}\n---\n${yaml}`);
    expect(at(rules(r)[0], "backendRefs", 0, "port")).toBe("81");
    expect(r.fixes).toEqual([]);
  });
});

describe("TLS", () => {
  const tls = [{ hosts: ["example.com"], secret: "cert" }];
  it("makes an HTTPS listener and a 308 redirect route", () => {
    const r = run(ingress({ tls }));
    expect(at(kind(r, "Gateway")[0], "spec", "listeners", 1)).toEqual({ name: "example-com-https", port: "443", protocol: "HTTPS", hostname: "example.com", tls: { mode: "Terminate", certificateRefs: [{ name: "cert" }] } });
    expect(at(route(r, "app-example-com"), "spec", "parentRefs", 0, "sectionName")).toBe("example-com-https");
    expect(rules(r, "app-example-com-http")).toEqual([{ filters: [{ type: "RequestRedirect", requestRedirect: { scheme: "https", statusCode: "308" } }] }]);
    expect(text(r)).toContain("removes a trailing slash");
  });
  it("serves both listeners when ssl-redirect is off", () => {
    const r = run(ingress({ tls, ann: { "ssl-redirect": "false" } }));
    expect(kind(r, "HTTPRoute")).toHaveLength(1);
    expect((at(route(r, "app-example-com"), "spec", "parentRefs") as Plain[]).length).toBe(2);
    expect(row(r, "ssl-redirect").status).toBe("converted");
  });
  it("redirects only the paths whose Ingress wants it", () => {
    const r = run([ingress({ name: "a", tls, paths: [{ path: "/a" }] }), ingress({ name: "b", ann: { "ssl-redirect": "false" }, paths: [{ path: "/b" }] })].join("\n---\n"));
    const http = rules(r, "a-example-com-http");
    expect(at(http[0], "filters", 0, "requestRedirect", "scheme")).toBe("https");
    expect(at(http[1], "backendRefs", 0, "name")).toBe("web");
  });
  it("does not turn force-ssl-redirect without TLS into a loop", () => {
    const r = run(ingress({ ann: { "force-ssl-redirect": "true" } }));
    expect(row(r, "force-ssl-redirect")).toMatchObject({ status: "manual", blocker: true });
    expect(r.yaml).not.toContain("scheme: https");
  });
  it("asks for a certificate when secretName is missing", () => {
    const r = run(ingress({ tls: [{ hosts: ["example.com"] }] }));
    expect(r.yaml).toContain("name: REPLACE-ME");
    expect(r.fixes[0].detail).toContain("no secretName");
  });
  it("covers a host with a wildcard entry, and reports unused and uncovered hosts", () => {
    const r = run(ingress({ host: "a.example.com", tls: [{ hosts: ["*.example.com", "other.io"], secret: "wild" }] }));
    expect(r.yaml).toContain("name: wild");
    expect(text(r)).toContain("lists other.io");
    expect(text(run(ingress()))).toContain("on HTTP only");
  });
});

describe("namespaces", () => {
  it("adds allowedRoutes and a ReferenceGrant for a Gateway elsewhere", () => {
    const r = run(ingress({ ns: "shop", tls: [{ hosts: ["example.com"], secret: "cert" }] }), { gatewayNamespace: "infra" });
    const [grant] = kind(r, "ReferenceGrant");
    expect(at(grant, "metadata", "namespace")).toBe("shop");
    expect(at(grant, "spec")).toEqual({ from: [{ group: "gateway.networking.k8s.io", kind: "Gateway", namespace: "infra" }], to: [{ group: "", kind: "Secret", name: "cert" }] });
    expect(at(kind(r, "Gateway")[0], "spec", "listeners", 1, "allowedRoutes", "namespaces", "selector", "matchExpressions", 0, "values")).toEqual(["shop"]);
    expect(at(kind(r, "Gateway")[0], "spec", "listeners", 1, "tls", "certificateRefs", 0, "namespace")).toBe("shop");
    expect(at(route(r, "app-example-com"), "spec", "parentRefs", 0, "namespace")).toBe("infra");
  });
  it("needs neither when everything shares a namespace", () => {
    const r = run(ingress({ ns: "shop", tls: [{ hosts: ["example.com"], secret: "cert" }] }));
    expect(r.yaml).not.toMatch(/ReferenceGrant|allowedRoutes/);
    expect(at(kind(r, "Gateway")[0], "metadata", "namespace")).toBe("shop");
  });
  it("grants a canary in another namespace", () => {
    const r = run([ingress({ ns: "a" }), ingress({ name: "c", ns: "b", ann: { canary: "true", "canary-weight": "10" } })].join("\n---\n"));
    expect(at(kind(r, "ReferenceGrant")[0], "spec", "from", 0)).toEqual({ group: "gateway.networking.k8s.io", kind: "HTTPRoute", namespace: "a" });
  });
});

describe("defaultBackend", () => {
  it("is a route without hostnames when there are no rules", () => {
    const r = run("apiVersion: networking.k8s.io/v1\nkind: Ingress\nmetadata:\n  name: all\nspec:\n  defaultBackend:\n    service:\n      name: web\n      port:\n        number: 80");
    expect(rules(r, "all-default-backend")).toEqual([{ matches: [{ path: { type: "PathPrefix", value: "/" } }], backendRefs: [{ name: "web", port: "80" }] }]);
  });
  it("is a / rule on each host next to rules", () => {
    const r = run(ingress({ paths: [{ path: "/api", svc: "api" }], extra: "  defaultBackend:\n    service:\n      name: fallback\n      port:\n        number: 80" }));
    expect(rules(r).map((x) => [at(x, "matches", 0, "path", "value"), at(x, "backendRefs", 0, "name")])).toEqual([["/api", "api"], ["/", "fallback"]]);
  });
});

describe("rewrite-target", () => {
  it.each([
    ["/app(/|$)(.*)", "/$2", { type: "ReplacePrefixMatch", replacePrefixMatch: "/" }, undefined],
    ["/app(/|$)(.*)", "/new$1$2", { type: "ReplacePrefixMatch", replacePrefixMatch: "/new" }, undefined],
    ["/app(/|$)(.*)", "/new/$2", { type: "ReplacePrefixMatch", replacePrefixMatch: "/new" }, { path: "/app", target: "/new/" }],
    ["/app/(.*)", "/$1", { type: "ReplacePrefixMatch", replacePrefixMatch: "/" }, undefined],
    ["/app(/.*)", "/v2$1", { type: "ReplacePrefixMatch", replacePrefixMatch: "/v2" }, undefined],
    ["/(.*)", "/base/$1", { type: "ReplacePrefixMatch", replacePrefixMatch: "/base" }, { path: "/", target: "/base/" }],
    ["/(.*)", "/$1", undefined, undefined],
    ["/app", "/", { type: "ReplaceFullPath", replaceFullPath: "/" }, undefined],
  ])("%s to %s", (path, target, rewrite, exact) => {
    expect(convertRewrite(path, target)).toEqual(expect.objectContaining({ ok: true, ...(rewrite ? { rewrite } : {}), ...(exact ? { exact } : {}) }));
    const r = convertRewrite(path, target);
    expect(r.ok && [!!r.rewrite, !!r.exact]).toEqual([!!rewrite, !!exact]);
  });

  it.each([
    ["/app/?(.*)", "/$1"], ["/app(.*)", "/$1"], ["/app", "/$1"], ["/a/(\\d+)/b", "/$1"], ["/app(/|$)(.*)", "/$2/x"], ["/app(/|$)(.*)", "/x/$1"], ["/app(/|$)(.*)", "$1$2"],
    ["/app", "https://x.io/"], ["/app", "/x?y=1"], ["/app", "/$host"], ["/app/(.*)", "$1"],
  ])("does not convert %s to %s", (path, target) => {
    expect(convertRewrite(path, target).ok).toBe(false);
  });

  /** Runs nginx's match and rewrite next to the converted rules for many request paths. */
  it("gives the same upstream path as nginx for every converted form", () => {
    const requests = ["/", "/app", "/app/", "/app/x", "/app/x/", "/app/x/y.js", "/app/app/x", "/apple", "/other"];
    const segment = (prefix: string, p: string) => prefix === "/" || p === prefix || p.startsWith(`${prefix}/`);
    const rewrites = [["/app(/|$)(.*)", "/$2"], ["/app(/|$)(.*)", "/n$1$2"], ["/app(/|$)(.*)", "/n/$2"], ["/app/(.*)", "/$1"], ["/app/(.*)", "/n/$1"], ["/app(/.*)", "$1"], ["/app(/.*)", "/n$1"], ["/(.*)", "/n/$1"], ["/(.*)", "/$1"], ["/app(/|$)(.*)", "/fixed"]];
    for (const [path, target] of rewrites) {
      const r = convertRewrite(path, target);
      const form = pathForm(path);
      if (!r.ok || form.kind === "regex") throw new Error(path);
      const prefix = form.prefix || "/";
      for (const p of requests) {
        const nginx = new RegExp(`^${path}`, "i").test(p) ? (/\$/.test(target) ? p.replace(new RegExp(`${path}.*`, "i"), target) : target) : null;
        let gateway: string | null = null;
        if (r.exact?.path === p) gateway = r.exact.target;
        else if (segment(prefix, p)) {
          if (!r.rewrite) gateway = p;
          else if (r.rewrite.type === "ReplaceFullPath") gateway = r.rewrite.replaceFullPath as string;
          else {
            const rest = prefix === "/" ? p : p.slice(prefix.length);
            gateway = `${String(r.rewrite.replacePrefixMatch).replace(/\/$/, "")}${rest}` || "/";
          }
        }
        if (r.bareExtra === p) expect(nginx).toBeNull(); // reported to the user
        else expect(gateway, `${path} -> ${target}, request ${p}`).toBe(nginx);
      }
    }
  });

  it("writes the prefix form and the extra Exact rule", () => {
    const r = run(ingress({ ann: { "use-regex": "true", "rewrite-target": "/new/$2", "x-forwarded-prefix": "/app" }, paths: [{ path: "/app(/|$)(.*)", type: "ImplementationSpecific" }] }));
    expect(at(rules(r)[0], "matches", 0, "path")).toEqual({ type: "Exact", value: "/app" });
    expect(at(rules(r)[1], "matches", 0, "path")).toEqual({ type: "PathPrefix", value: "/app" });
    expect(at(rules(r)[1], "filters", 1, "requestHeaderModifier", "set", 0)).toEqual({ name: "X-Forwarded-Prefix", value: "/app" });
    expect(r.annotations.every((a) => a.status === "converted")).toBe(true);
  });

  it("blocks on a form it cannot prove", () => {
    const r = run(ingress({ ann: { "rewrite-target": "/$1" }, paths: [{ path: "/app/?(.*)", type: "ImplementationSpecific" }] }));
    expect(row(r, "rewrite-target")).toMatchObject({ status: "manual", blocker: true });
    expect(r.yaml).toMatch(/^# Not ready/);
    expect(at(rules(r)[0], "matches", 0, "path")).toEqual({ type: "RegularExpression", value: "(?i)/app/?(.*)" });
  });

  it("keeps one full-path rewrite and explains it, as ingress2gateway does", () => {
    const r = run(ingress({ ann: { "rewrite-target": "/" }, paths: [{ path: "/api" }] }));
    expect(at(rules(r)[0], "filters", 0)).toEqual({ type: "URLRewrite", urlRewrite: { path: { type: "ReplaceFullPath", replaceFullPath: "/" } } });
    expect(text(r)).toContain("replaces the whole path");
    expect(text(r)).toContain("case-insensitive prefix");
  });
});

describe("regular expression paths", () => {
  it("adds (?i) and .* like ingress2gateway", () => {
    expect(regexValue("/[A-Z]{3}")).toBe("(?i)/[A-Z]{3}.*");
    expect(regexValue("^/a$")).toBe("(?i)/a");
    expect(regexValue("/a|/b")).toBe("(?i)(?:/a|/b).*");
  });
  it("uses PathPrefix when it means the same", () => {
    const r = run(ingress({ ann: { "use-regex": "true" }, paths: [{ path: "/api/.*", type: "ImplementationSpecific" }] }));
    expect(at(rules(r)[0], "matches", 0, "path")).toEqual({ type: "PathPrefix", value: "/api" });
    expect(text(r)).toContain("PathPrefix also matches /api");
  });
  it("applies to the whole host, also from another Ingress", () => {
    const r = run([ingress({ name: "a", ann: { "use-regex": "true" }, paths: [{ path: "/x[0-9]", type: "ImplementationSpecific" }] }), ingress({ name: "b", paths: [{ path: "/y[0-9]", type: "ImplementationSpecific" }] })].join("\n---\n"));
    expect(rules(r, "a-example-com").map((x) => at(x, "matches", 0, "path", "type"))).toEqual(["RegularExpression", "RegularExpression"]);
  });
  it("treats it as text, and as invalid, when nothing turns it on", () => {
    expect(run(ingress({ paths: [{ path: "/x[0-9]", type: "ImplementationSpecific" }] })).fixes[0].detail).toContain("reject this path");
  });
  it("says when nginx let a longer pattern win over a more specific path", () => {
    const r = run(ingress({ ann: { "rewrite-target": "/$1" }, paths: [{ path: "/(.*)", type: "ImplementationSpecific" }, { path: "/api" }] }));
    expect(text(r)).toContain("was catching the requests for /api");
  });
  it("flags lookaround", () => {
    expect(run(ingress({ ann: { "use-regex": "true" }, paths: [{ path: "/(?!api)", type: "ImplementationSpecific" }] })).fixes[0].detail).toContain("RE2");
  });
});

describe("redirects", () => {
  it("converts permanent-redirect (ingress2gateway case)", () => {
    const r = run(ingress({ ann: { "permanent-redirect": "https://example.com/new-path" } }));
    expect(rules(r)).toEqual([{ matches: [{ path: { type: "PathPrefix", value: "/" } }], filters: [{ type: "RequestRedirect", requestRedirect: { scheme: "https", hostname: "example.com", path: { type: "ReplaceFullPath", replaceFullPath: "/new-path" }, statusCode: "301" } }] }]);
  });
  it("prefers temporal-redirect and honours the code", () => {
    const r = run(ingress({ ann: { "permanent-redirect": "https://a.io", "temporal-redirect": "https://b.io", "temporal-redirect-code": "307" } }));
    expect(at(rules(r)[0], "filters", 0, "requestRedirect", "hostname")).toBe("b.io");
    expect(at(rules(r)[0], "filters", 0, "requestRedirect", "statusCode")).toBe("307");
    expect(row(r, "permanent-redirect").status).toBe("no-change");
  });
  it("keeps the path for $request_uri and refuses other variables and query strings", () => {
    expect(convertRedirect("https://b.io$request_uri", 301)).toMatchObject({ filter: { requestRedirect: { scheme: "https", hostname: "b.io", statusCode: 301 } }, query: false });
    for (const url of ["https://$host/x", "https://b.io/x?y=1", "/x", "https://b.io/x$request_uri", "ftp://b.io"]) expect(convertRedirect(url, 301)).toHaveProperty("reason");
  });
  it("converts app-root and from-to-www-redirect", () => {
    const r = run(ingress({ ann: { "app-root": "/app1", "from-to-www-redirect": "true" }, tls: [{ hosts: ["example.com"], secret: "cert" }] }));
    expect(at(rules(r)[0], "filters", 0, "requestRedirect")).toEqual({ path: { type: "ReplaceFullPath", replaceFullPath: "/app1" }, statusCode: "302" });
    const www = route(r, "app-www-example-com-redirect");
    expect(at(www, "spec", "hostnames")).toEqual(["www.example.com"]);
    expect((at(www, "spec", "parentRefs") as Plain[]).map((p) => at(p, "sectionName"))).toEqual(["http", "www-example-com-https"]);
    expect(row(r, "from-to-www-redirect").status).toBe("converted");
  });
});

describe("canary", () => {
  const pair = (ann: Record<string, string>, canary: P = {}) => run([ingress({ name: "production", host: "echo.prod.mydomain.com", paths: [{ svc: "production" }] }), ingress({ name: "canary", host: "echo.prod.mydomain.com", ann: { canary: "true", ...ann }, paths: [{ svc: "canary", ...canary }] })].join("\n---\n"));
  const refs = (r: GatewayResult) => rules(r, "production-echo-prod-mydomain-com").map((x) => [at(x, "matches", 0, "headers", 0, "value") ?? null, ...(at(x, "backendRefs") as Plain[]).map((b) => `${at(b, "name")}:${at(b, "weight") ?? "-"}`)]);

  it.each([
    [{ "canary-weight": "20" }, [[null, "production:80", "canary:20"]]],
    [{ "canary-weight": "20", "canary-weight-total": "200" }, [[null, "production:180", "canary:20"]]],
    [{ "canary-weight": "150" }, [[null, "production:0", "canary:100"]]],
    [{ "canary-by-header": "X-Canary" }, [["always", "canary:-"], ["never", "production:-"], [null, "production:-"]]],
    [{ "canary-by-header": "X-Canary", "canary-by-header-value": "beta", "canary-weight": "5" }, [["beta", "canary:-"], [null, "production:95", "canary:5"]]],
  ])("%j (same weights as ingress2gateway)", (ann, expected) => {
    expect(refs(pair(ann as unknown as Record<string, string>))).toEqual(expected);
  });
  it("reports a cookie canary and one without a main Ingress", () => {
    const r = pair({ "canary-by-cookie": "beta" });
    expect(row(r, "canary-by-cookie").status).toBe("manual");
    expect(refs(r)).toEqual([[null, "production:-"]]);
    expect(r.fixes[0].detail).toContain("no traffic");
    expect(pair({ "canary-weight": "5" }, { path: "/else" }).fixes[0].detail).toContain("no main Ingress");
  });
});

describe("CORS and headers", () => {
  it("fills in the ingress-nginx defaults", () => {
    const r = run(ingress({ ann: { "enable-cors": "true", "cors-allow-origin": "https://a.io, https://*.b.io" } }));
    expect(at(rules(r)[0], "filters", 0, "cors")).toMatchObject({ allowOrigins: ["https://a.io", "https://*.b.io"], allowCredentials: "true", allowMethods: ["GET", "PUT", "POST", "DELETE", "PATCH", "OPTIONS"], maxAge: "1728000" });
    expect(text(r)).toContain("deeper names");
  });
  it("refuses origins the filter does not take", () => {
    expect(row(run(ingress({ ann: { "enable-cors": "true", "cors-allow-origin": "app://x" } })), "cors-allow-origin")).toMatchObject({ status: "manual", blocker: true });
  });
  it("sets the upstream host", () => {
    expect(at(rules(run(ingress({ ann: { "upstream-vhost": "internal.svc" } })))[0], "filters", 0)).toEqual({ type: "URLRewrite", urlRewrite: { hostname: "internal.svc" } });
  });
});

describe("annotations that do not convert", () => {
  it("lists every annotation exactly once per Ingress", () => {
    const ann = { "proxy-read-timeout": "120", "whitelist-source-range": "10.0.0.0/8", "configuration-snippet": "deny all;", "made-up": "1", "cert-manager.io/cluster-issuer": "le", "nginx.org/rewrites": "x", "vendor.io/x": "1", "ssl-passthrough": "false", "ssl-redirect": "true", canary: "false", "canary-weight": "5", "use-regex": "false" };
    const r = run(ingress({ ann }));
    expect(r.annotations.map((a) => a.key).sort()).toEqual(Object.keys(ann).map((k) => (k.includes("/") ? k : N + k)).sort());
    expect(row(r, "whitelist-source-range").blocker).toBe(true);
    expect(row(r, "proxy-read-timeout").status).toBe("manual");
    expect(r.yaml).not.toContain("timeouts");
    expect(row(r, "ssl-passthrough").status).toBe("no-change");
    expect(row(r, "nginx.org/rewrites").detail).toContain("F5");
  });
  it("ignores main-only annotations on a canary, as the controller does", () => {
    const r = run([ingress(), ingress({ name: "c", ann: { canary: "true", "canary-weight": "5", "rewrite-target": "/bad" } })].join("\n---\n"));
    expect(row(r, "rewrite-target").status).toBe("no-change");
    expect(r.yaml).not.toContain("/bad");
  });
});

describe("input", () => {
  it("reads a List from kubectl get -o yaml", () => {
    const item = ingress().split("\n").map((l, i) => (i === 0 ? `- ${l}` : `  ${l}`)).join("\n");
    expect(run(`apiVersion: v1\nkind: List\nitems:\n${item}`).ingressCount).toBe(1);
  });
  it("reports other objects and old API versions", () => {
    const r = run(`${ingress()}\n---\napiVersion: v1\nkind: ConfigMap\nmetadata:\n  name: x\n---\n${ingress({ name: "old" }).replace("k8s.io/v1", "k8s.io/v1beta1")}`);
    expect(r.skipped).toHaveLength(2);
    expect(r.skipped[1]).toContain("1.22");
  });
  it.each([["", /Paste one/], ["hello", /No Ingress/], ["a:\n\t- b", /tab/], ["name: {{ .Values.x }}", /Helm/], ["kind: Ingress\napiVersion: extensions/v1beta1", /No networking/], ["kind: Ingress\napiVersion: networking.k8s.io/v1", /Nothing to route/]])("explains %j", (input, message) => {
    const r = convertIngress(input);
    expect("error" in r && r.error).toMatch(message);
  });
  it("rejects bad option values", () => {
    expect(convertIngress(ingress(), { gatewayName: "My Gateway" })).toHaveProperty("error");
    expect(convertIngress(ingress(), { gatewayNamespace: "a.b" })).toHaveProperty("error");
  });
  it("keeps secrets and snippets out of the share link", () => {
    const shared = shareableInput(`apiVersion: v1\nkind: Secret\nmetadata:\n  name: s\nstringData:\n  p: hunter2\n---\n${ingress({ ann: { "configuration-snippet": "proxy_set_header Authorization hunter2;" } })}`);
    expect(shared).not.toContain("hunter2");
    expect(run(shared).ingressCount).toBe(1);
  });
});
