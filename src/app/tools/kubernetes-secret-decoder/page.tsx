import type { Metadata } from "next";
import Link from "next/link";
import ToolShell from "@/components/tools/ToolShell";
import SecretDecoder from "@/components/tools/SecretDecoder";
import { site } from "@/lib/site";

const title = "Kubernetes Secret Decoder and Encoder";
const description =
  "Free Kubernetes Secret decoder: paste a Secret as YAML or JSON to read its base64 values, or build one from keys or a .env file. Runs in your browser only.";
const path = "/tools/kubernetes-secret-decoder";

export const metadata: Metadata = {
  title,
  description,
  alternates: { canonical: path },
  openGraph: { title: `${title} | ${site.name}`, description, url: path },
};

const link = (href: string, text: string) => (
  <a href={href} target="_blank" rel="noopener noreferrer">
    {text}
  </a>
);

export default function SecretDecoderPage() {
  return (
    <ToolShell
      slug="kubernetes-secret-decoder"
      lead="Paste a Secret to decode every value and catch the usual mistakes, or enter values to build one. Values stay hidden until you choose to show them."
      description={description}
      notesHeading="How Secrets store values"
      notes={[
        {
          title: "Base64 is not encryption",
          body: (
            <>
              <code>data</code> holds base64 so that a Secret can carry any bytes, not to protect them. By default Secrets
              are also stored unencrypted in etcd. The{" "}
              {link("https://kubernetes.io/docs/concepts/configuration/secret/", "Kubernetes documentation")} recommends
              encryption at rest and least-privilege access rules. A Secret manifest does not belong in Git unless something
              such as SOPS or Sealed Secrets encrypts it first.
            </>
          ),
        },
        {
          title: "What happens to what you enter",
          body: (
            <>
              Decoding and encoding run in this page. The values are not sent anywhere, not saved in the browser, and not
              part of any link or analytics event. They are gone when you close or reload the tab. Your clipboard and a
              downloaded <code>secret.yaml</code> are yours to clean up.
            </>
          ),
        },
        {
          title: "The trailing line break",
          body: (
            <>
              <code>echo &apos;value&apos; | base64</code> encodes the line break that <code>echo</code> adds, so the
              password becomes one character longer than you think. Use <code>printf &apos;%s&apos; &apos;value&apos; | base64</code>.
              A trailing line break is only flagged on one-line values; certificates and config files normally end with one.
            </>
          ),
        },
        {
          title: "data and stringData",
          body: (
            <>
              <code>stringData</code> takes plain text and Kubernetes encodes it for you. If a key is in both, stringData wins.
              Values must be strings, so <code>5432</code> and <code>true</code> need quotes. Keys can hold letters, digits,{" "}
              <code>-</code>, <code>_</code> and <code>.</code>, and a whole Secret can hold 1 MiB.
            </>
          ),
        },
        {
          title: "Built-in types",
          body: (
            <>
              <code>kubernetes.io/tls</code> needs <code>tls.crt</code> and <code>tls.key</code>, but the API server does
              not check that they are a certificate and its key. This page checks which is which, not that they match. For{" "}
              <code>kubernetes.io/dockerconfigjson</code> it lists each registry and user name. If pulls still fail, see{" "}
              <Link href="/blog/kubernetes-imagepullbackoff">fixing ImagePullBackOff</Link>.
            </>
          ),
        },
        {
          title: "What this tool does not cover",
          body: (
            <>
              It cannot open values encrypted by SOPS or Sealed Secrets, unpack Helm release Secrets, or read keystores: for
              binary values it shows the size and what the first bytes look like. It does not check certificate dates.
            </>
          ),
        },
      ]}
      faqs={[
        {
          q: "How do I decode a Kubernetes Secret with kubectl?",
          a: "For one key, run kubectl get secret NAME -o jsonpath='{.data.KEY}' | base64 -d. If the key contains a dot, escape it with a backslash, as in {.data.tls\\.crt}. To see all values at once, paste the output of kubectl get secret NAME -o yaml into this page. The lines under data are enough. kubectl describe secret shows only the size of each value.",
        },
        {
          q: "Are Kubernetes Secrets encrypted?",
          a: "Not by default. The values are base64-encoded, which anyone can reverse, and they are stored unencrypted in etcd unless encryption at rest is configured. Managed Kubernetes services may add their own encryption, so check your provider's documentation.",
        },
        {
          q: "Why does my application reject a password that looks correct?",
          a: "Often the encoded value ends with a line break, because it was made with echo without -n. Another common cause is encoding a value that was already base64, so the application receives base64 text. Both show up here when you decode the Secret.",
        },
        {
          q: "Is it safe to paste a Secret into this page?",
          a: "The page works without sending the values anywhere, and there is no share link and nothing is saved. You can check that in your browser's network panel, or load the page and disconnect before you paste. If your company does not allow secrets in web pages, use kubectl and base64 instead.",
        },
      ]}
    >
      <SecretDecoder />
    </ToolShell>
  );
}
