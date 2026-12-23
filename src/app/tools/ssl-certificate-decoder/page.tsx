import type { Metadata } from "next";
import Link from "next/link";
import ToolShell from "@/components/tools/ToolShell";
import CertificateDecoder from "@/components/tools/CertificateDecoder";
import { site } from "@/lib/site";
import type { Faq } from "@/lib/faq";

const title = "SSL Certificate Decoder and Renewal Planner";
const description =
  "Free SSL certificate decoder: read a PEM certificate, chain or CSR in your browser, check the host name and chain order, and plan 47-day renewals.";
const path = "/tools/ssl-certificate-decoder";

export const metadata: Metadata = {
  title,
  description,
  alternates: { canonical: path },
  openGraph: { title: `${title} | ${site.name}`, description, url: path },
};

const faqs: Faq[] = [
  {
    q: "How do I get the certificate of a live website?",
    a: "Run openssl s_client -connect example.com:443 -servername example.com -showcerts with your own host name, and paste the whole output here. The decoder picks out the certificate blocks and ignores the rest. This page cannot connect to the site for you, because a browser page has no access to another site's certificate.",
  },
  {
    q: "Is a certificate secret?",
    a: "No. A server sends its certificate and chain to everyone who connects, and public certificates are recorded in public logs. The private key is the secret part. If you paste a private key here by mistake, the page ignores it, warns you, and never puts it in a share link.",
  },
  {
    q: "When do certificates drop to 47 days?",
    a: "For publicly trusted certificates issued from March 15, 2029. The limit is 200 days from March 15, 2026 and 100 days from March 15, 2027. Certificates issued before each date keep the lifetime they were issued with, and private CAs are not bound by these limits.",
  },
  {
    q: "When should a certificate be renewed?",
    a: "At about two thirds of its lifetime, which leaves a third to notice and fix a failed renewal. That is 30 days before the end for a 90-day certificate, but only about 16 days before the end for a 47-day one.",
  },
];

const ext = { target: "_blank", rel: "noopener noreferrer" } as const;

export default function CertificateDecoderPage() {
  return (
    <ToolShell
      slug="ssl-certificate-decoder"
      lead="Paste a certificate, a chain or a CSR to see what it covers, what is wrong with it and when to renew it."
      description={description}
      notesHeading="Reading a certificate"
      faqs={faqs}
      notes={[
        {
          title: "Names decide, not the common name",
          body: (
            <>
              Browsers match the host against the subject alternative names and ignore the common name. A wildcard such as{" "}
              <code>*.example.com</code> covers <code>www.example.com</code>, but not <code>example.com</code> itself and not{" "}
              <code>a.b.example.com</code>.
            </>
          ),
        },
        {
          title: "Chain order",
          body: (
            <>
              The server&rsquo;s own certificate goes first, then the intermediate that signed it. The root can stay out. A missing
              intermediate often works in a desktop browser and fails in <code>curl</code>, Java and mobile apps, which makes it easy
              to miss.
            </>
          ),
        },
        {
          title: "Shorter lifetimes",
          body: (
            <>
              The <a href="https://github.com/cabforum/servercert/blob/main/docs/BR.md" {...ext}>Baseline Requirements</a> cut the longest
              public certificate to 200, then 100, then 47 days. Let&rsquo;s Encrypt goes to 64 days in February 2027 and 45 in February
              2028. My article on <Link href="/blog/tls-certificate-lifetime-47-days">47-day certificates</Link> has the dates and what to
              change.
            </>
          ),
        },
        {
          title: "Alert on what is served",
          body: (
            <>
              A renewed file on disk does nothing until the server reloads it. Alert on the certificate that visitors receive, for
              example with the Blackbox exporter&rsquo;s <code>probe_ssl_earliest_cert_expiry</code>, which the{" "}
              <Link href="/tools/prometheus-alert-rule-builder">alert rule builder</Link> can write for you.
            </>
          ),
        },
        {
          title: "From Kubernetes",
          body: (
            <>
              Run <code>kubectl get secret my-tls -o jsonpath=&apos;{"{.data.tls\\.crt}"}&apos; | base64 -d</code> and paste the result. The{" "}
              <Link href="/tools/kubernetes-secret-decoder">Secret decoder</Link> reads the whole manifest instead.
            </>
          ),
        },
        {
          title: "What this tool does not check",
          body: (
            <>
              It does not verify signatures, contact the CA or look up revocation, and it does not know which roots your device
              trusts. Issuers are matched by name and key identifier. Use <code>openssl verify</code> for the signature check.
            </>
          ),
        },
      ]}
    >
      <CertificateDecoder />
    </ToolShell>
  );
}
