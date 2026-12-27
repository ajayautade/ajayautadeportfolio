// Checked on 27 December 2026 against Google's post of 3 December (updated 11 December), the Chrome message on the CCADB list,
// the Let's Encrypt certificates page, the Google Trust Services notices of December 2026, the Cloudflare certificate authority page
// and the AWS Certificate Manager docs. The commands were run with OpenSSL 3.0.13 against two local test servers, one with a P-256
// intermediate and one with a P-384 one. They were not run against public sites. The list of P-256 roots comes from the Debian CA
// bundle, not from Chrome's own root store. certbot and cmctl commands were not run. No AWS statement on this change was found.
import type { PostMeta } from "@/lib/posts";
import CodeBlock from "@/components/site/CodeBlock";
import { A, DataTable, H2, Prose, type Heading } from "@/components/blog/Prose";

export const meta: PostMeta = {
  slug: "chrome-p-256-ca-certificates-march-2027",
  title: "Chrome will block some valid TLS certificates from March 15, 2027. Check yours now",
  seoTitle: "Chrome P-256 CA block, March 2027: check your certificate",
  description:
    "From March 15, 2027 Chrome rejects certificates issued by a CA with a P-256 key. How to check your chain with one command, and what to do if it fails.",
  date: "2026-12-27",
  tags: ["Security", "AWS", "Reliability"],
  readingMinutes: 6,
  service: "cloud-optimization-reliability",
  cta: "Not sure which certificates your domains, load balancers and CDNs really serve? I can check them all, replace the ones Chrome will reject, and set up an alert for the next change.",
  summary:
    "From March 15, 2027 Chrome shows a full-page warning for any public certificate that has a CA with an ECDSA P-256 key in its chain, even if it hasn't expired. Your own P-256 key is fine. It's the intermediate or root above it that counts. Look at the chain your server sends, and if a CA in it says 256 bit, get a new certificate and check again.",
  faqs: [
    {
      q: "Do I have to replace my own P-256 key before March 15, 2027?",
      a: "No. Chrome looks at the keys of the certificate authorities in the chain, so a P-256 key in your own certificate keeps working. Google does recommend moving away from it over time, but that isn't what breaks in March.",
    },
    {
      q: "Are Let's Encrypt certificates affected by the Chrome P-256 change?",
      a: "Not the ones it issues today. Its active ECDSA intermediates and its ECDSA root use P-384, and the others use RSA. Run the check anyway, because a CDN in front of your server may serve a certificate from another authority.",
    },
  ],
};

export const headings: Heading[] = [
  { id: "what-changes", title: "What Chrome is going to block" },
  { id: "check-one", title: "Check one site" },
  { id: "check-all", title: "Check all of them" },
  { id: "who-is-hit", title: "Who is likely to be on the list" },
  { id: "replace", title: "Replace it, then look again" },
  { id: "aws", title: "If the certificate is in ACM" },
  { id: "not-affected", title: "What you can leave alone" },
  { id: "when", title: "When to do this" },
];

const checkOne = `
host=shop.example.com
openssl s_client -connect "$host:443" -servername "$host" </dev/null 2>/dev/null |
  grep -E '^ *[0-9]+ s:|^ *i:|a:PKEY'
`;

const checkOneOut = `
 0 s:CN = shop.example
   i:O = Demo, CN = Demo Intermediate A
   a:PKEY: id-ecPublicKey, 256 (bit); sigalg: ecdsa-with-SHA256
 1 s:O = Demo, CN = Demo Intermediate A
   i:O = Demo, CN = Demo Root P384
   a:PKEY: id-ecPublicKey, 256 (bit); sigalg: ecdsa-with-SHA256
`;

const checkAll = `
#!/usr/bin/env bash
# ./chain-check.sh < hosts.txt     one name per line
while read -r host; do
  openssl s_client -connect "$host:443" -servername "$host" </dev/null 2>/dev/null |
    awk -v h="$host" '
      /^ *[0-9]+ s:/ { seen = 1; ca = ($1 > 0) }
      ca && /a:PKEY: id-ecPublicKey, 256/ { bad = 1 }
      /^ *i:.*(Amazon Root CA 3|ECC Root CA - R4|e-Szigno Root CA 2017)/ { bad = 1 }
      END { print (!seen ? "NO ANSWER" : bad ? "REPLACE" : "ok"), h }'
done
`;

const renew = `
certbot renew --cert-name shop.example.com --force-renewal
cmctl renew shop-tls -n web        # cert-manager
`;

export default function Article() {
  return (
    <Prose>
      <p>
        Your certificate is valid until May. The renewal job is green, the monitoring says 140 days left, and on March 15 people start
        sending you screenshots of a red warning page.
      </p>
      <p>
        That can happen to a certificate with nothing wrong in it. Chrome is going to stop trusting a kind of key that some certificate
        authorities sign with, and it doesn&rsquo;t care when your certificate runs out. An expiry monitor can&rsquo;t see this one
        coming. A two-line check can.
      </p>

      <H2 id="what-changes">What Chrome is going to block</H2>
      <p>
        From midnight UTC on March 15, 2027, Chrome rejects a public certificate if any certificate authority above it has an ECDSA P-256
        key. That covers the root, the intermediates and any cross-signed certificate in between. Google{" "}
        <A href="https://blog.google/security/keeping-https-connections-safe-in-chrome/">announced it on December 3</A> and expects it to
        arrive with Chrome 164. Visitors get the full-page warning, not a small icon in the address bar.
      </p>
      <p>
        The word to hold on to is &ldquo;above&rdquo;. Lots of sites use a P-256 key themselves, because it&rsquo;s what many tools pick by default.
        That still works. What counts is the key of whoever signed your certificate.
      </p>
      <p>
        It isn&rsquo;t a rare case either. Google counted about 330 intermediates and 3 roots with such a key, from 8 companies, behind
        roughly 25% of the certificates Chrome trusts today. More than 99% of those will expire before the date, so most sites will move over
        without noticing. The trouble is for the ones that renew into the same chain again. A 90-day certificate issued on December 15 or
        later is still in use on March 15.
      </p>

      <H2 id="check-one">Check one site</H2>
      <p>You need OpenSSL 3. Put in your own name:</p>
      <CodeBlock lang="bash" code={checkOne} />
      <p>This is what a chain with the problem looks like. It comes from a test server, so the names are invented:</p>
      <CodeBlock lang="text" code={checkOneOut} />
      <p>
        Certificate 0 is the site. Its 256 is fine. Certificate 1 is the intermediate, and there the 256 is the problem. If you see 384
        or <code>rsaEncryption</code> on every line from 1 upwards, that part is OK.
      </p>
      <p>
        Servers normally leave out the root, so look at the last <code>i:</code> line too. It names the root. In the CA bundle
        that ships with Debian, exactly three have a P-256 key: Amazon Root CA 3, GlobalSign ECC Root CA R4 and e-Szigno Root CA 2017.
      </p>
      <p>
        No <code>a:PKEY</code> lines at all means your openssl is an older version. You can also paste the chain into the{" "}
        <A href="/tools/ssl-certificate-decoder">SSL certificate decoder</A> here, which prints the key type of each certificate.
      </p>

      <H2 id="check-all">Check all of them</H2>
      <p>
        The main site is rarely the one that bites. It&rsquo;s the status page, the old API name, the thing marketing pointed at a landing page
        tool. Export the names from your DNS and let this go through them:
      </p>
      <CodeBlock lang="bash" title="chain-check.sh" code={checkAll} />
      <p>
        It prints <code>ok</code>, <code>REPLACE</code> or <code>NO ANSWER</code> for each name. Run it from outside your network. From
        inside, a company proxy can hand you its own certificate and you&rsquo;d be testing that.
      </p>
      <p>
        One limit: a browser can sometimes build another path than the one your server sends. If a name is close to the edge, for example with
        a cross-signed intermediate, ask the certificate authority which path they recommend.
      </p>

      <H2 id="who-is-hit">Who is likely to be on the list</H2>
      <DataTable
        caption="What the certificate authorities say, as of December 27, 2026"
        head={["Where it comes from", "Status"]}
        rows={[
          ["Let's Encrypt", "Not affected. ECDSA intermediates are P-384, the rest RSA"],
          ["Google Trust Services, ECDSA", "Affected. It will revoke these intermediates by March 15"],
          ["Google Trust Services, RSA", "No change planned"],
          ["Cloudflare Universal SSL", "Depends on the authority Cloudflare picked. Cloudflare renews it"],
          ["AWS Certificate Manager", "Check it. I found no notice from AWS"],
          ["Bought from a reseller", "Check it"],
        ]}
      />
      <p>
        The second row is stricter than the rest. Google Trust Services plans to{" "}
        <A href="https://developers.google.com/public-key-infrastructure/updates/december2026-issuing-ca-defaults">
          revoke its P-256 intermediates
        </A>{" "}
        and asks people to replace those certificates as soon as they can. A revoked intermediate isn&rsquo;t a Chrome-only problem. Other
        clients can refuse it as well, and a payment provider calling your webhook won&rsquo;t send you a screenshot.
      </p>

      <H2 id="replace">Replace it, then look again</H2>
      <p>If you run your own renewals, ask for a new certificate now instead of waiting for the schedule:</p>
      <CodeBlock lang="bash" code={renew} />
      <p>
        Then run the check again. Don&rsquo;t skip that. A new certificate can come from the same intermediate as the last one, and then you&rsquo;ve
        reset the expiry date and fixed nothing. If the 256 is still there on line 1, ask for an RSA certificate, or use an authority
        that signs with P-384 or RSA.
      </p>
      <p>
        Look for a pinned intermediate while you&rsquo;re at it. Mobile apps and old Java services sometimes carry a copy of one
        particular CA. They&rsquo;ll break on the day you fix the website.
      </p>

      <H2 id="aws">If the certificate is in ACM</H2>
      <p>
        ACM renews by itself, but not early enough to save you here. Its public certificates now last 198 days, and the renewal
        starts 45 days before the end. Count back from March 15 and you land on October 13. A certificate that ACM issued after that date will
        still be the same one when Chrome changes.
      </p>
      <p>
        So check what the load balancer and CloudFront really serve. As of December 27 I couldn&rsquo;t find a statement from AWS about this
        change, so I can&rsquo;t tell you what they plan for their ECDSA chains. If yours shows 256 on an intermediate, request a new certificate with the RSA 2048
        key type, attach it, and run the check once more. Public ACM certificates that you use on AWS services cost nothing, so it&rsquo;s an hour of
        work and no bill.
      </p>

      <H2 id="not-affected">What you can leave alone</H2>
      <ul>
        <li>Your own server key, if it&rsquo;s P-256 and the CAs above it aren&rsquo;t.</li>
        <li>A private CA that you installed on your own machines. Chrome doesn&rsquo;t apply this to locally trusted roots.</li>
        <li>SSH keys, JWT signing keys and code signing. This is about websites.</li>
      </ul>
      <p>
        And don&rsquo;t read P-384 as &ldquo;safe from quantum computers&rdquo;. Google calls this a stopgap and says so itself. The long-term plan is a different kind
        of certificate altogether. If you want to do something useful today, turn on the X25519MLKEM768 key exchange on your servers, which protects
        recorded traffic and doesn&rsquo;t depend on your certificate.
      </p>

      <H2 id="when">When to do this</H2>
      <p>
        This week for the check, because it takes ten minutes. January for the replacements. Google warns that the date could move forward if the
        research into breaking these keys goes faster than expected, and I wouldn&rsquo;t want to find that out on a Friday.
      </p>
      <p>
        Then put the check in the same job that watches your expiry dates. Public certificates are{" "}
        <A href="/blog/tls-certificate-lifetime-47-days">getting shorter every year</A>, so the chain above yours will change more often than it
        used to, and nobody sends an email when it does.
      </p>
    </Prose>
  );
}
