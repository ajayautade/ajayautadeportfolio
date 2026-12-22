import type { Metadata } from "next";
import Link from "next/link";
import ToolShell from "@/components/tools/ToolShell";
import IngressConverter from "@/components/tools/IngressConverter";
import type { Faq } from "@/lib/faq";
import { site } from "@/lib/site";

const title = "Ingress to Gateway API Converter";
const description =
  "Free ingress-nginx to Gateway API converter: paste Ingress YAML, get a Gateway and HTTPRoutes, and see which annotations have no direct equivalent.";
const path = "/tools/ingress-to-gateway-api";

export const metadata: Metadata = {
  title,
  description,
  alternates: { canonical: path },
  openGraph: { title: `${title} | ${site.name}`, description, url: path },
};

const faqs: Faq[] = [
  {
    q: "How do I convert an Ingress to an HTTPRoute?",
    a: "Paste the Ingress YAML and set the gatewayClassName of the Gateway API controller you installed. Each host becomes an HTTPRoute, each path becomes a rule, and TLS secrets move to HTTPS listeners on a Gateway. Then go through the lists under the result, because some ingress-nginx annotations have no equivalent.",
  },
  {
    q: "Can an HTTPRoute use a Service port name?",
    a: "No. A backendRef takes the port number of the Service, while an Ingress can use the port name. The converter asks for the number of each named port, or reads it if you paste the Service in the same box.",
  },
  {
    q: "What happens to rewrite-target with capture groups?",
    a: "Gateway API can replace the whole path or a path prefix, not a regular expression. Common forms such as /app(/|$)(.*) with /$2 mean the same as removing a prefix, so they are converted. Any other form is left out and flagged for you to rewrite.",
  },
  {
    q: "How is this different from ingress2gateway?",
    a: "ingress2gateway is the Kubernetes project's own command-line tool. It can read from a cluster, supports other controllers and can write extensions for some implementations. This page needs no install, asks for port numbers, and converts rewrites that equal a prefix. Running both and comparing the results is a good check.",
  },
];

export default function IngressToGatewayPage() {
  return (
    <ToolShell
      slug="ingress-to-gateway-api"
      lead="Paste Ingresses written for ingress-nginx to get a Gateway and HTTPRoutes, plus a list of every annotation: what it became, or what to use instead."
      description={description}
      notesHeading="How the conversion works"
      faqs={faqs}
      notes={[
        {
          title: "What you get",
          body: (
            <>
              One Gateway, one HTTPRoute per host and namespace, and a <code>ReferenceGrant</code> where a Secret or
              Service sits in another namespace. All use <code>gateway.networking.k8s.io/v1</code> and only fields from
              the Standard channel, checked against{" "}
              <a href="https://github.com/kubernetes-sigs/gateway-api/releases/tag/v1.7.1" target="_blank" rel="noopener noreferrer">
                Gateway API v1.7.1
              </a>
              . The CORS filter and <code>ReferenceGrant</code> v1 need v1.5 or later.
            </>
          ),
        },
        {
          title: "Annotations that convert",
          body: (
            <>
              <code>ssl-redirect</code>, <code>force-ssl-redirect</code> on TLS hosts, <code>rewrite-target</code> where
              the result is provably the same, <code>app-root</code>, permanent and temporal redirects,{" "}
              <code>from-to-www-redirect</code>, canary by weight and header, CORS, <code>upstream-vhost</code>,{" "}
              <code>x-forwarded-prefix</code> and <code>use-regex</code>. The rest are listed with what to look at
              instead.
            </>
          ),
        },
        {
          title: "Why timeouts are not converted",
          body: (
            <>
              <code>proxy-read-timeout</code> limits the gap between two reads, so a download may run for an hour as long
              as data keeps coming. <code>timeouts.request</code> on an HTTPRoute limits the whole request. Copying 60
              seconds across would cut that download off, so the tool leaves the choice to you.
            </>
          ),
        },
        {
          title: "Regular expressions affect the whole host",
          body: (
            <>
              With <code>use-regex</code> or <code>rewrite-target</code> on any Ingress of a host, ingress-nginx reads
              every path on that host as a case-insensitive prefix. The Kubernetes project lists this and other surprises in{" "}
              <a href="https://kubernetes.io/blog/2026/02/27/ingress-nginx-before-you-migrate/" target="_blank" rel="noopener noreferrer">
                Before You Migrate
              </a>
              . The tool tells you when one of them applies to your YAML.
            </>
          ),
        },
        {
          title: "What it cannot see",
          body: (
            <>
              The controller&apos;s ConfigMap and flags, which can change defaults for every Ingress: a global{" "}
              <code>ssl-redirect</code>, <code>proxy-body-size</code> (1m by default), <code>global-auth-url</code> or a
              custom annotation prefix. It also cannot see which features your Gateway implementation supports. Check its{" "}
              <a href="https://gateway-api.sigs.k8s.io/docs/implementations/list/" target="_blank" rel="noopener noreferrer">
                conformance report
              </a>{" "}
              for anything with Extended support, such as CORS, URL rewrites and 308 redirects.
            </>
          ),
        },
        {
          title: "Before you switch traffic",
          body: (
            <>
              Run the new Gateway next to ingress-nginx, test it with real host names, and only then move DNS. The order I
              would follow is in{" "}
              <Link href="/blog/ingress-nginx-retirement-gateway-api-migration">the ingress-nginx retirement guide</Link>.
            </>
          ),
        },
      ]}
    >
      <IngressConverter />
    </ToolShell>
  );
}
