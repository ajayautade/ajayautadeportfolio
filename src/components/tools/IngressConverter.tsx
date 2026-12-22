"use client";

import { useMemo, useRef, useState } from "react";
import CodeBlock from "@/components/site/CodeBlock";
import { convertIngress, NGINX_PREFIX, shareableInput, type AnnotationRow, type AnnotationStatus, type GatewayNote } from "@/lib/ingress-gateway";
import { cleanText, fromBase64Url, toBase64Url } from "@/lib/share";
import { trackEvent } from "@/lib/track";
import { FieldLabel, inputClass, InputActions } from "./fields";
import ResultActions, { useSharedHash } from "./ResultActions";

const EXAMPLES: { label: string; text: string }[] = [
  {
    label: "TLS and a path rewrite",
    text: `apiVersion: networking.k8s.io/v1
kind: Ingress
metadata:
  name: shop
  namespace: shop
  annotations:
    nginx.ingress.kubernetes.io/use-regex: "true"
    nginx.ingress.kubernetes.io/rewrite-target: /$2
    nginx.ingress.kubernetes.io/proxy-read-timeout: "120"
    cert-manager.io/cluster-issuer: letsencrypt
spec:
  ingressClassName: nginx
  tls:
  - hosts:
    - shop.example.com
    secretName: shop-tls
  rules:
  - host: shop.example.com
    http:
      paths:
      - path: /api(/|$)(.*)
        pathType: ImplementationSpecific
        backend:
          service:
            name: api
            port:
              name: http
---
apiVersion: networking.k8s.io/v1
kind: Ingress
metadata:
  name: shop-web
  namespace: shop
spec:
  ingressClassName: nginx
  rules:
  - host: shop.example.com
    http:
      paths:
      - path: /
        pathType: Prefix
        backend:
          service:
            name: web
            port:
              number: 80`,
  },
  {
    label: "Canary release",
    text: `apiVersion: networking.k8s.io/v1
kind: Ingress
metadata:
  name: web
spec:
  ingressClassName: nginx
  rules:
  - host: www.example.com
    http:
      paths:
      - path: /
        pathType: Prefix
        backend:
          service:
            name: web
            port:
              number: 80
---
apiVersion: networking.k8s.io/v1
kind: Ingress
metadata:
  name: web-canary
  annotations:
    nginx.ingress.kubernetes.io/canary: "true"
    nginx.ingress.kubernetes.io/canary-by-header: X-Canary
    nginx.ingress.kubernetes.io/canary-weight: "10"
spec:
  ingressClassName: nginx
  rules:
  - host: www.example.com
    http:
      paths:
      - path: /
        pathType: Prefix
        backend:
          service:
            name: web-v2
            port:
              number: 80`,
  },
  {
    label: "Annotations that need work",
    text: `apiVersion: networking.k8s.io/v1
kind: Ingress
metadata:
  name: admin
  annotations:
    nginx.ingress.kubernetes.io/whitelist-source-range: 203.0.113.0/24
    nginx.ingress.kubernetes.io/auth-url: https://auth.example.com/oauth2/auth
    nginx.ingress.kubernetes.io/proxy-body-size: 50m
    nginx.ingress.kubernetes.io/enable-cors: "true"
    nginx.ingress.kubernetes.io/cors-allow-origin: https://app.example.com
    nginx.ingress.kubernetes.io/configuration-snippet: |
      more_set_headers "X-Frame-Options: DENY";
spec:
  ingressClassName: nginx
  rules:
  - host: admin.example.com
    http:
      paths:
      - path: /
        pathType: Prefix
        backend:
          service:
            name: admin
            port:
              number: 8080`,
  },
];

const SHARE_KEYS = ["ing", "class", "gw", "ns", "port"];

const STATUS: Record<AnnotationStatus, string> = { converted: "Converted", "no-change": "Nothing to do", manual: "No direct equivalent" };

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

function NoteList({ notes }: { notes: GatewayNote[] }) {
  return (
    <ul className="mt-3 border-t border-border">
      {notes.map((n, i) => (
        <li key={`${n.where}-${i}`} className="border-b border-border py-3.5">
          <p className="font-mono text-xs text-text-tertiary break-words">{n.where}</p>
          <p className="mt-1.5 text-sm text-text-secondary text-pretty [overflow-wrap:anywhere]">{n.detail}</p>
        </li>
      ))}
    </ul>
  );
}

function AnnotationList({ rows }: { rows: AnnotationRow[] }) {
  return (
    <ul className="mt-3 border-t border-border">
      {rows.map((a) => (
        <li key={`${a.key}-${a.ingresses.join()}`} className="border-b border-border py-3.5">
          <p className="flex flex-wrap items-center gap-2">
            <span className="tech-pill">{a.blocker ? "Fix first" : STATUS[a.status]}</span>
            <span className="min-w-0 font-mono text-xs text-text-primary [overflow-wrap:anywhere]">{a.key.replace(NGINX_PREFIX, "")}</span>
          </p>
          <p className="mt-1.5 text-sm text-text-secondary text-pretty">{a.detail}</p>
          <p className="mt-1 font-mono text-xs text-text-tertiary break-words">{a.ingresses.join(", ")}</p>
        </li>
      ))}
    </ul>
  );
}

export default function IngressConverter() {
  const [input, setInput] = useState(EXAMPLES[0].text);
  const [className, setClassName] = useState("my-gateway-class");
  const [gatewayName, setGatewayName] = useState("web");
  const [namespace, setNamespace] = useState("");
  const [ports, setPorts] = useState<Record<string, string>>({});
  const used = useRef(false);

  const result = useMemo(
    () => convertIngress(input, { gatewayClassName: className, gatewayName, gatewayNamespace: namespace, portNumbers: ports }),
    [input, className, gatewayName, namespace, ports],
  );

  function touch() {
    if (!used.current) {
      used.current = true;
      trackEvent("tool_used", { tool: "ingress-gateway" });
    }
  }

  useSharedHash(SHARE_KEYS, (params) => {
    const encoded = params.get("ing");
    const text = encoded === null ? null : fromBase64Url(encoded);
    if (text !== null && text.trim() !== "" && text.length <= 20_000) setInput(text);
    const cls = cleanText(params.get("class"), 253);
    if (cls !== null) setClassName(cls);
    const gw = cleanText(params.get("gw"), 253);
    if (gw !== null) setGatewayName(gw);
    const ns = cleanText(params.get("ns"), 63);
    if (ns !== null) setNamespace(ns);
    const shared: Record<string, string> = {};
    for (const p of params.getAll("port").slice(0, 50)) {
      const m = p.match(/^([a-z0-9./:-]{1,400})=(\d{1,5})$/);
      if (m) shared[m[1]] = m[2];
    }
    if (Object.keys(shared).length) setPorts(shared);
  });

  const ok = "error" in result ? null : result;
  const manual = ok?.annotations.filter((a) => a.status === "manual") ?? [];
  const handled = ok?.annotations.filter((a) => a.status !== "manual") ?? [];
  const toType = ok?.namedPorts.filter((p) => p.source !== "service") ?? [];
  const blockers = ok ? ok.fixes.length + manual.filter((a) => a.blocker).length : 0;

  const summary = ok
    ? [
        `Ingress to Gateway API: ${plural(ok.ingressCount, "Ingress", "Ingresses")} to ${ok.objects.map((o) => `${o.kind}/${o.name}`).join(", ")}.`,
        ...(manual.length ? [`Annotations with no direct equivalent: ${manual.map((a) => a.key.replace(NGINX_PREFIX, "")).join(", ")}.`] : []),
        ...(ok.fixes.length ? ["To fix first:", ...ok.fixes.map((f) => `- ${f.where}: ${f.detail}`)] : []),
      ].join("\n")
    : "";

  return (
    <div className="grid gap-x-14 gap-y-12 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
      <div className="min-w-0 space-y-8">
        <div>
          <FieldLabel htmlFor="ingress-input" hint="one or more, separated by ---">
            Ingress YAML
          </FieldLabel>
          <textarea
            id="ingress-input"
            value={input}
            onChange={(event) => {
              touch();
              setInput(event.target.value);
            }}
            spellCheck={false}
            autoComplete="off"
            rows={24}
            aria-invalid={!ok}
            aria-describedby={ok ? undefined : "ingress-error"}
            wrap="off"
            className={`${inputClass} resize-y sm:text-[13px] leading-[1.6]`}
          />
          <InputActions
            examples={EXAMPLES.map((example) => ({ label: example.label, onPick: () => { touch(); setInput(example.text); } }))}
            onPick={(text) => { touch(); setInput(text); }}
            onClear={() => { touch(); setInput(""); }}
            accept=".yaml,.yml"
            canClear={input.length > 0}
          />
          <p className="mt-3 text-sm text-text-tertiary">
            From a cluster: <code className="font-mono text-text-secondary [overflow-wrap:anywhere]">kubectl get ingress -A -o yaml</code>. Paste the
            Services too and named ports are filled in.
          </p>
        </div>

        <div className="grid gap-5 sm:grid-cols-2">
          <div className="sm:col-span-2">
            <FieldLabel htmlFor="ingress-class" hint="see kubectl get gatewayclass">
              gatewayClassName
            </FieldLabel>
            <input id="ingress-class" value={className} onChange={(event) => { touch(); setClassName(event.target.value); }} spellCheck={false} autoCapitalize="none" autoComplete="off" className={inputClass} />
          </div>
          <div>
            <FieldLabel htmlFor="ingress-gateway">Gateway name</FieldLabel>
            <input id="ingress-gateway" value={gatewayName} onChange={(event) => { touch(); setGatewayName(event.target.value); }} spellCheck={false} autoCapitalize="none" autoComplete="off" className={inputClass} />
          </div>
          <div>
            <FieldLabel htmlFor="ingress-namespace" hint="optional">
              Gateway namespace
            </FieldLabel>
            <input id="ingress-namespace" value={namespace} placeholder="same as the Ingress" onChange={(event) => { touch(); setNamespace(event.target.value); }} spellCheck={false} autoCapitalize="none" autoComplete="off" className={inputClass} />
          </div>
        </div>

        {toType.length > 0 && (
          <fieldset>
            <legend className="type-eyebrow text-text-secondary">Named Service ports</legend>
            <p className="mt-2 text-sm text-text-tertiary">
              HTTPRoute takes port numbers only. Find them with <code className="font-mono text-text-secondary">kubectl get service</code>. Use the Service port, not the container port.
            </p>
            <div className="mt-4 grid gap-5 sm:grid-cols-2">
              {toType.map((p, i) => (
                <div key={p.key} className="min-w-0">
                  <label htmlFor={`ingress-port-${i}`} className="font-mono text-sm text-text-primary [overflow-wrap:anywhere]">
                    {p.namespace ? `${p.namespace}/` : ""}{p.service}: {p.portName}
                  </label>
                  <input
                    id={`ingress-port-${i}`}
                    value={ports[p.key] ?? ""}
                    placeholder="80"
                    inputMode="numeric"
                    maxLength={5}
                    aria-invalid={!!ports[p.key] && p.number === undefined}
                    onChange={(event) => { touch(); setPorts({ ...ports, [p.key]: event.target.value }); }}
                    autoComplete="off"
                    className={inputClass}
                  />
                </div>
              ))}
            </div>
          </fieldset>
        )}
      </div>

      <section aria-labelledby="ingress-result" aria-live="polite" className="min-w-0 self-start">
        <h2 id="ingress-result" className="type-eyebrow text-text-tertiary">
          Result
        </h2>
        {!ok ? (
          <p id="ingress-error" role="alert" className="mt-4 text-primary [overflow-wrap:anywhere]">
            {"error" in result && result.error}
          </p>
        ) : (
          <>
            <p className="mt-3 type-display-md text-text-primary">
              {plural(ok.objects.length, "object")} from {plural(ok.ingressCount, "Ingress", "Ingresses")}
            </p>
            <p className="mt-2 text-sm text-text-secondary">
              {blockers > 0 ? `Not ready to apply: ${plural(blockers, "thing needs", "things need")} a decision first.` : "Nothing blocks applying it. Read the notes, then test it next to the old controller."}
            </p>

            <CodeBlock code={ok.yaml} lang="yaml" title="gateway.yaml" download="gateway.yaml" />

            {ok.fixes.length > 0 && (
              <>
                <h3 className="mt-10 type-eyebrow text-text-tertiary">Fix before applying ({ok.fixes.length})</h3>
                <NoteList notes={ok.fixes} />
              </>
            )}
            {manual.length > 0 && (
              <>
                <h3 className="mt-10 type-eyebrow text-text-tertiary">Annotations with no direct equivalent ({manual.length})</h3>
                <AnnotationList rows={manual} />
              </>
            )}
            {ok.checks.length > 0 && (
              <>
                <h3 className="mt-10 type-eyebrow text-text-tertiary">Behaviour to check ({ok.checks.length})</h3>
                <NoteList notes={ok.checks} />
              </>
            )}
            {handled.length > 0 && (
              <>
                <h3 className="mt-10 type-eyebrow text-text-tertiary">Annotations taken care of ({handled.length})</h3>
                <AnnotationList rows={handled} />
              </>
            )}
            {ok.skipped.length > 0 && (
              <>
                <h3 className="mt-10 type-eyebrow text-text-tertiary">Not read ({ok.skipped.length})</h3>
                <ul className="mt-3 border-t border-border">
                  {ok.skipped.map((s, i) => (
                    <li key={i} className="border-b border-border py-3.5 text-sm text-text-secondary [overflow-wrap:anywhere]">{s}</li>
                  ))}
                </ul>
              </>
            )}

            <ResultActions
              tool="ingress-gateway"
              title="Ingress to Gateway API"
              params={() => ({
                ing: toBase64Url(shareableInput(input)),
                class: className,
                gw: gatewayName,
                ...(namespace ? { ns: namespace } : {}),
                port: toType.filter((p) => p.number !== undefined).map((p) => `${p.key}=${p.number}`),
              })}
              topic="Docker & Kubernetes"
              summary={summary}
            />
          </>
        )}
      </section>
    </div>
  );
}
