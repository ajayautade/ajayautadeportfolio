/**
 * Annotations the Ingress to Gateway API converter does not convert, and what to look at instead.
 * Keys follow the annotation table in the ingress-nginx documentation. "Standard" and "Experimental" refer
 * to the Gateway API v1.7 release channels, checked on 2026-12-22.
 */
export interface ManualAnnotation {
  detail: string;
  /** Without it the route is open, broken or sent to the wrong place. */
  blocker?: boolean;
  /** Values that mean the feature is off, so nothing is lost. */
  offWhen?: RegExp;
}

const OFF = /^(?:false|off|0|)$/i;

const auth = "No Standard channel equivalent, so the route is open without it. The external auth filter is still Experimental. Use your implementation's auth policy, or a proxy such as oauth2-proxy in front of the Service.";
const basicAuth = "No equivalent: Gateway API has no basic or digest auth, so the route is open without it. Use your implementation's auth policy or authenticate in the app.";
const clientCert = "No direct equivalent per route. Client certificates are checked on the Gateway instead, under spec.tls.frontend, in the Standard channel since v1.5. Until that is set, clients without a certificate get in.";
const ipRange = "No equivalent: HTTPRoute cannot match on the client address, so the route is open to everyone. Use your implementation's IP policy, a cloud firewall or loadBalancerSourceRanges on the Gateway's Service.";
const rate = "No equivalent in Gateway API. Use your implementation's rate limit policy, or a limit at the CDN or WAF.";
const timeout = "Not converted, because it is a different kind of timeout. nginx limits the gap between two reads or writes; HTTPRoute timeouts limit the whole request, so the same number would cut off long downloads and streams. Set rules[].timeouts.request yourself to the longest request you allow. ingress2gateway uses ten times the largest of the three nginx timeouts as a guess.";
const affinity = "No Standard channel equivalent. Session persistence is still Experimental, so use your implementation's own policy.";
const buffering = "No equivalent: it tunes nginx's own buffers. Look for a buffer setting in your implementation only if you relied on it.";
const upstreamTls = "Needs a BackendTLSPolicy (v1, Standard channel), which sets the CA and the hostname to check for a Service.";
const snippet = "No equivalent: it is raw nginx configuration. Read what it does and find each part in HTTPRoute filters or in your implementation's policies.";
const modsecurity = "No equivalent: Gateway API has no web application firewall. Use one at the CDN or load balancer, or an implementation that ships one.";
const tracing = "No Standard channel equivalent. Tracing is set up in your Gateway implementation.";
const logging = "No equivalent per route. Access logs are set up in your Gateway implementation.";
const retry = "No direct equivalent. HTTPRoute has rules[].retry with status codes and attempts, in the Standard channel since v1.7. attempts counts retries after the first request, while the nginx tries include it.";
const mirror = "nginx mirrors to a URL. The RequestMirror filter mirrors to a Service in the cluster, so add it by hand if the target is one.";
const proxyRedirect = "No equivalent: Gateway API does not rewrite Location headers from the Service. Fix the URL in the app, or set a fixed value with ResponseHeaderModifier.";
const cookies = "No equivalent: nothing rewrites Set-Cookie attributes. Set the right domain and path in the app.";
const ciphers = "No portable field. TLS versions and ciphers are set through listener tls.options or a policy, both implementation-specific.";

export const MANUAL_ANNOTATIONS: Record<string, ManualAnnotation> = {
  affinity: { detail: affinity },
  "affinity-mode": { detail: affinity },
  "affinity-canary-behavior": { detail: affinity },
  "session-cookie-change-on-failure": { detail: affinity },
  "session-cookie-conditional-samesite-none": { detail: affinity },
  "session-cookie-domain": { detail: affinity },
  "session-cookie-expires": { detail: affinity },
  "session-cookie-max-age": { detail: affinity },
  "session-cookie-name": { detail: affinity },
  "session-cookie-path": { detail: affinity },
  "session-cookie-samesite": { detail: affinity },
  "session-cookie-secure": { detail: affinity },
  "auth-realm": { detail: basicAuth },
  "auth-secret": { detail: basicAuth, blocker: true },
  "auth-secret-type": { detail: basicAuth },
  "auth-type": { detail: basicAuth, blocker: true },
  "auth-tls-secret": { detail: clientCert, blocker: true },
  "auth-tls-verify-depth": { detail: clientCert },
  "auth-tls-verify-client": { detail: clientCert, blocker: true, offWhen: OFF },
  "auth-tls-error-page": { detail: clientCert },
  "auth-tls-pass-certificate-to-upstream": { detail: clientCert, offWhen: OFF },
  "auth-tls-match-cn": { detail: clientCert, blocker: true },
  "auth-url": { detail: auth, blocker: true },
  "auth-method": { detail: auth },
  "auth-signin": { detail: auth },
  "auth-signin-redirect-param": { detail: auth },
  "auth-response-headers": { detail: auth },
  "auth-request-redirect": { detail: auth },
  "auth-always-set-cookie": { detail: auth, offWhen: OFF },
  "auth-cache-key": { detail: auth },
  "auth-cache-duration": { detail: auth },
  "auth-keepalive": { detail: auth },
  "auth-keepalive-share-vars": { detail: auth },
  "auth-keepalive-requests": { detail: auth },
  "auth-keepalive-timeout": { detail: auth },
  "auth-proxy-set-headers": { detail: auth },
  "auth-snippet": { detail: snippet, blocker: true },
  "enable-global-auth": { detail: "It switches the controller's global auth on or off for this Ingress. If your controller ConfigMap sets global-auth-url, that check has to be rebuilt on the Gateway." },
  satisfy: { detail: "No equivalent: it combines the IP and auth checks, and neither is carried over. Decide the combination in your implementation's policies." },
  "backend-protocol": {
    detail: "HTTPS and GRPCS to the Service need a BackendTLSPolicy (v1, Standard channel) with a CA to check, which nginx did not do by default. GRPC needs a GRPCRoute. FCGI has no equivalent. As written, the route uses plain HTTP.",
    blocker: true,
  },
  "canary-by-header-pattern": { detail: "An HTTPRoute header match can be a regular expression, but that is implementation-specific, so it was not written for you." },
  "canary-by-cookie": { detail: "HTTPRoute has no cookie match." },
  "client-body-buffer-size": { detail: buffering },
  "configuration-snippet": { detail: snippet, blocker: true },
  "server-snippet": { detail: snippet, blocker: true },
  "stream-snippet": { detail: snippet, blocker: true },
  "custom-http-errors": { detail: "No equivalent: Gateway API cannot replace error responses. Serve the error page from the app or the CDN." },
  "disable-proxy-intercept-errors": { detail: "It only matters together with custom-http-errors, which has no equivalent.", offWhen: OFF },
  "custom-headers": { detail: "It points at a ConfigMap of response headers. Copy them into a ResponseHeaderModifier filter (Extended support)." },
  "default-backend": { detail: "No equivalent: a Gateway has no fallback Service for when a backend has no endpoints. It answers with a 5xx instead." },
  "http2-push-preload": { detail: "No equivalent: Gateway API has nothing for HTTP/2 push.", offWhen: OFF },
  "limit-connections": { detail: rate },
  "limit-rps": { detail: rate },
  "limit-rpm": { detail: rate },
  "limit-burst-multiplier": { detail: rate },
  "limit-rate": { detail: rate },
  "limit-rate-after": { detail: rate },
  "limit-allowlist": { detail: rate },
  "limit-whitelist": { detail: rate },
  "proxy-body-size": { detail: "No field for it in Gateway API. nginx rejected bodies over this size with a 413 (default 1m). Look for a request size policy in your implementation, or check the size in the app." },
  "proxy-cookie-domain": { detail: cookies, offWhen: /^off$/ },
  "proxy-cookie-path": { detail: cookies, offWhen: /^off$/ },
  "proxy-connect-timeout": { detail: timeout },
  "proxy-send-timeout": { detail: timeout },
  "proxy-read-timeout": { detail: timeout },
  "proxy-next-upstream": { detail: retry },
  "proxy-next-upstream-timeout": { detail: retry },
  "proxy-next-upstream-tries": { detail: retry },
  "proxy-request-buffering": { detail: buffering },
  "proxy-redirect-from": { detail: proxyRedirect, offWhen: /^off$/ },
  "proxy-redirect-to": { detail: proxyRedirect, offWhen: /^off$/ },
  "proxy-http-version": { detail: "No equivalent on the route. The protocol to a Service comes from appProtocol on the Service port, for example kubernetes.io/h2c." },
  "proxy-ssl-secret": { detail: upstreamTls },
  "proxy-ssl-ciphers": { detail: ciphers },
  "proxy-ssl-name": { detail: `${upstreamTls} The name goes in validation.hostname.` },
  "proxy-ssl-protocols": { detail: ciphers },
  "proxy-ssl-verify": { detail: upstreamTls, offWhen: OFF },
  "proxy-ssl-verify-depth": { detail: "No equivalent: BackendTLSPolicy has no verification depth." },
  "proxy-ssl-server-name": { detail: upstreamTls, offWhen: OFF },
  "enable-rewrite-log": { detail: logging, offWhen: OFF },
  "enable-access-log": { detail: logging, offWhen: /^true$/i },
  "server-alias": { detail: "No single field. Add the names to spec.hostnames of the HTTPRoute, and an HTTPS listener with a matching certificate for each. Until then those names get a 404.", blocker: true },
  "service-upstream": { detail: "No equivalent. Whether a gateway sends traffic to pod addresses or to the Service address is up to the implementation.", offWhen: OFF },
  "ssl-passthrough": { detail: "Needs a TLSRoute and a listener with protocol TLS and mode Passthrough (both v1 in the Standard channel since v1.5) in place of the HTTPS route below. As written, the Gateway would end TLS itself.", blocker: true, offWhen: OFF },
  "upstream-hash-by": { detail: "No equivalent. Load balancing algorithms belong to the implementation's own policy." },
  "upstream-hash-by-subset": { detail: "No equivalent. Load balancing algorithms belong to the implementation's own policy.", offWhen: OFF },
  "upstream-hash-by-subset-size": { detail: "No equivalent. Load balancing algorithms belong to the implementation's own policy." },
  "load-balance": { detail: "No equivalent. Load balancing algorithms belong to the implementation's own policy." },
  "denylist-source-range": { detail: ipRange, blocker: true },
  "whitelist-source-range": { detail: ipRange, blocker: true },
  "allowlist-source-range": { detail: ipRange, blocker: true },
  "proxy-buffering": { detail: buffering },
  "proxy-buffers-number": { detail: buffering },
  "proxy-buffer-size": { detail: `${buffering} A larger value is often there because of big response headers or cookies.` },
  "proxy-busy-buffers-size": { detail: buffering },
  "proxy-max-temp-file-size": { detail: buffering },
  "ssl-ciphers": { detail: ciphers },
  "ssl-prefer-server-ciphers": { detail: ciphers },
  "connection-proxy-header": { detail: "No portable equivalent: Connection is a hop-by-hop header that the gateway manages itself. ingress2gateway writes a RequestHeaderModifier for it; test that before relying on it." },
  "enable-opentelemetry": { detail: tracing, offWhen: OFF },
  "opentelemetry-trust-incoming-span": { detail: tracing },
  "opentelemetry-operation-name": { detail: tracing },
  "enable-modsecurity": { detail: modsecurity, offWhen: OFF, blocker: true },
  "enable-owasp-core-rules": { detail: modsecurity, offWhen: OFF },
  "modsecurity-transaction-id": { detail: modsecurity },
  "modsecurity-snippet": { detail: modsecurity, blocker: true },
  "mirror-request-body": { detail: mirror },
  "mirror-target": { detail: mirror },
  "mirror-host": { detail: mirror },
  "relative-redirects": { detail: "No equivalent: RequestRedirect decides the form of the Location header.", offWhen: OFF },
  "use-port-in-redirects": { detail: "RequestRedirect has a port field if the redirect needs a port other than 80 or 443.", offWhen: OFF },
};

/** Annotations other tools read. The first match wins. */
export const OTHER_ANNOTATIONS: { match: RegExp; detail: string; noChange?: boolean }[] = [
  { match: /^kubectl\.kubernetes\.io\/last-applied-configuration$/, detail: "Written by kubectl apply. It does not belong in the new objects.", noChange: true },
  { match: /^kubernetes\.io\/ingress\.class$/, detail: "The old way to pick a controller. gatewayClassName on the Gateway does that now.", noChange: true },
  { match: /^kubernetes\.io\/tls-acme$|^(?:acme\.)?cert-manager\.io\//, detail: "Read by cert-manager, which looks at Ingress annotations. For a Gateway, put the issuer annotation on the Gateway and turn on Gateway API support in cert-manager." },
  { match: /^external-dns\.(?:alpha\.)?kubernetes\.io\//, detail: "Read by ExternalDNS. It takes DNS names from HTTPRoutes only when started with --source=gateway-httproute, and reads its target annotation from the Gateway." },
  { match: /^nginx\.org\/|^nginx\.com\/|^appprotect\.f5\.com\//, detail: "This belongs to F5's NGINX Ingress Controller, a different project that is not the one retired. ingress-nginx ignores it. If F5's controller serves this Ingress, this converter is not the right tool." },
  { match: /^meta\.helm\.sh\//, detail: "Written by Helm for the old release. It does not belong in the new objects.", noChange: true },
];
