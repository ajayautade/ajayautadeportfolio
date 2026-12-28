// Checked on 23 December 2026 against the CA/Browser Forum Baseline Requirements (sections 4.2.1 and 6.3.2), the
// Let's Encrypt posts of 2 December 2025 and 7 October 2026 and its profiles page, the Certbot docs and changelog,
// and the cert-manager Certificate and ACME docs. Renewal figures are arithmetic: renew at two thirds of the lifetime.
// openssl -checkend was run against a test certificate.
import type { PostMeta } from "@/lib/posts";
import CodeBlock from "@/components/site/CodeBlock";
import { A, Callout, DataTable, H2, H3, Prose, type Heading } from "@/components/blog/Prose";

export const meta: PostMeta = {
  slug: "tls-certificate-lifetime-47-days",
  title: "TLS certificates are dropping to 47 days: the dates, and what to change first",
  seoTitle: "47-day TLS certificates: dates and what to change",
  description:
    "The dates for 100-day and 47-day TLS certificates, Let's Encrypt's move to 64 and 45 days, and how to fix cron jobs, cert-manager, Certbot and alerts.",
  date: "2026-12-23",
  tags: ["Security", "Kubernetes", "Monitoring"],
  readingMinutes: 9,
  service: "monitoring-observability",
  cta: "Not sure which certificates renew themselves and which depend on somebody's calendar? I can build the inventory, automate the manual ones and add alerts that fire while there is still time.",
  summary:
    "Public TLS certificates are limited to 200 days today, 100 days from March 15, 2027 and 47 days from March 15, 2029. Let's Encrypt moves sooner: 64 days from February 10, 2027 and 45 days from February 16, 2028. Automated renewals mostly cope. What breaks is anything with a fixed number of days in it: cron jobs, renewal settings, alert thresholds and calendar reminders.",
  faqs: [
    {
      q: "When do 47-day certificates start?",
      a: "On March 15, 2029, for publicly trusted TLS certificates issued from that day. The limit drops in steps: 200 days since March 15, 2026, then 100 days from March 15, 2027, then 47. Certificates issued before a step keep their original end date.",
    },
    {
      q: "Is Let's Encrypt changing its 90-day certificates?",
      a: "Yes. From February 10, 2027, its default certificates last 64 days, and from February 16, 2028, 45 days. Certificates already issued stay valid, and Let's Encrypt expects the last 90-day one to expire on May 11, 2027. If your client renews by itself at two thirds of the lifetime, you have nothing to change.",
    },
    {
      q: "Do the new limits apply to internal or self-signed certificates?",
      a: "No. They bind certificate authorities that browsers trust by default. A private CA for internal services can issue for as long as you decide, although shorter lifetimes and automatic renewal are a good idea there too.",
    },
    {
      q: "How many days before expiry should I be alerted?",
      a: "Less than the time that normally remains when a renewal runs, or the alert fires in every cycle. A 45-day certificate renews with about 15 days left, so 10 days is a sensible threshold. An alert set at 30 days would be on most of the time.",
    },
  ],
};

export const headings: Heading[] = [
  { id: "the-dates", title: "The dates that matter" },
  { id: "what-breaks", title: "What breaks when lifetimes shrink" },
  { id: "find-certificates", title: "Find every certificate you have" },
  { id: "fix-automation", title: "Fix the automation you already have" },
  { id: "fix-alerts", title: "Fix the alerts" },
  { id: "manual-certificates", title: "Certificates somebody installs by hand" },
  { id: "test-early", title: "Test the short ones now" },
];

const inspect = `
# What a server really sends, from outside
echo | openssl s_client -connect www.example.com:443 -servername www.example.com 2>/dev/null \\
  | openssl x509 -noout -subject -issuer -dates

# Every cert-manager certificate, with its renewal time
kubectl get certificates -A \\
  -o custom-columns='NS:.metadata.namespace,NAME:.metadata.name,EXPIRES:.status.notAfter,RENEWS:.status.renewalTime'
`;

const grep = `
# Scheduled renewals. Look for schedules such as "every two months".
grep -rnE "certbot|acme|renew" /etc/cron* 2>/dev/null
systemctl list-timers --all | grep -iE "certbot|acme|renew"

# Fixed numbers of days in your own scripts and runbooks
grep -rniE "cert|renew|acme" ./scripts ./docs | grep -wE "30|60|80|83|90"

# Certbot settings that override its own timing
grep -rn "renew_before_expiry" /etc/letsencrypt/renewal/

# cert-manager certificates with a fixed renewBefore
kubectl get certificates -A -o json \\
  | jq -r '.items[] | select(.spec.renewBefore) | "\\(.metadata.namespace)/\\(.metadata.name) \\(.spec.renewBefore)"'
`;

const certManager = `
apiVersion: cert-manager.io/v1
kind: Certificate
metadata:
  name: www-example-com
  namespace: web
spec:
  secretName: www-example-com-tls
  dnsNames:
    - www.example.com
  issuerRef:
    name: letsencrypt
    kind: ClusterIssuer
  # No renewBefore: the default is two thirds of the real lifetime.
  # If you must set it, use a share of the lifetime, not a number of hours:
  # renewBeforePercentage: 33
`;

const reload = `
# Runs only after a certificate was really renewed
certbot renew --deploy-hook "systemctl reload nginx"
`;

const alert = `
groups:
  - name: certificates
    rules:
      - alert: CertificateExpiresSoon
        expr: (probe_ssl_earliest_cert_expiry{job="blackbox"} - time()) / 86400 < 10
        for: 1h
        labels:
          severity: warning
        annotations:
          summary: "{{ $labels.instance }}: certificate ends in {{ $value | printf \\"%.0f\\" }} days"
`;

const checkend = `
# Exit code 1 if the certificate ends within 10 days (864000 seconds)
echo | openssl s_client -connect www.example.com:443 -servername www.example.com 2>/dev/null \\
  | openssl x509 -noout -checkend 864000
`;

const testNow = `
# Certbot: a full rehearsal against the staging server. Nothing is installed.
certbot renew --dry-run

# Certbot 4.0 or newer: ask for a 45-day certificate on one site today
certbot certonly --nginx -d test.example.com --preferred-profile tlsserver
`;

const issuer = `
apiVersion: cert-manager.io/v1
kind: ClusterIssuer
metadata:
  name: letsencrypt-45-days
spec:
  acme:
    server: https://acme-v02.api.letsencrypt.org/directory
    profile: tlsserver
    privateKeySecretRef:
      name: letsencrypt-45-days-account
    solvers:
      - http01:
          ingress:
            ingressClassName: my-ingress-class
`;

export default function Article() {
  return (
    <Prose>
      <p>
        A certificate used to be something you renewed once a year. By 2029 the longest one a public certificate authority
        may issue lasts 47 days. Most teams will first meet the change much sooner, on February 10, 2027, when Let&rsquo;s
        Encrypt cuts its default certificates from 90 days to 64. If your renewals are automatic and well set up, this is
        a non-event. Here is how to find out whether they are.
      </p>

      <H2 id="the-dates">The dates that matter</H2>
      <p>
        The limits come from the{" "}
        <A href="https://github.com/cabforum/servercert/blob/main/docs/BR.md">Baseline Requirements</A>, the rules that
        every browser-trusted CA has to follow. Let&rsquo;s Encrypt has its own,{" "}
        <A href="https://letsencrypt.org/2026/10/07/64-day-certs">earlier schedule</A>.
      </p>
      <DataTable
        caption="Certificate lifetime changes in date order"
        head={["From", "What changes", "Longest certificate"]}
        rows={[
          ["March 15, 2026", "Limit for every public CA", "200 days"],
          ["February 10, 2027", "Let's Encrypt default", "64 days"],
          ["March 15, 2027", "Limit for every public CA", "100 days"],
          ["February 16, 2028", "Let's Encrypt default", "45 days"],
          ["March 15, 2029", "Limit for every public CA", "47 days"],
        ]}
      />
      <p>
        A date applies to certificates <em>issued</em> from that day. Nothing you already have is cut short.
      </p>
      <p>
        A second number shrinks at the same time: how long a CA may reuse its last check that you control the domain. It is
        200 days now, 100 from March 15, 2027 and only 10 from March 15, 2029. So the proof has to be automated as well, not
        only the download. A process where someone approves an email or adds a DNS record by hand for each certificate will
        not last.
      </p>

      <H2 id="what-breaks">What breaks when lifetimes shrink</H2>
      <p>
        Renewing at about two thirds of the lifetime is the usual advice, because it leaves a third to notice a failure and
        fix it. This is what that third becomes:
      </p>
      <DataTable
        caption="Renewal timing at two thirds of the lifetime"
        head={["Lifetime", "Renew on day", "Days left to fix a failure", "Renewals a year"]}
        rows={[
          ["398 days", "265", "133", "1 to 2"],
          ["200 days", "133", "67", "about 3"],
          ["100 days", "67", "33", "5 to 6"],
          ["90 days", "60", "30", "about 6"],
          ["64 days", "43", "21", "8 to 9"],
          ["47 days", "31", "16", "11 to 12"],
          ["45 days", "30", "15", "about 12"],
        ]}
      />
      <p>So the risk is not the renewal itself. It is every place where somebody wrote down a number:</p>
      <ul>
        <li>
          <strong><A href="/tools/cron-expression-explainer">A cron job every two months</A>.</strong> July 1 to September 1 is 62 days. That works for a 90-day
          certificate, leaves 2 days on a 64-day one and is an outage on a 45-day one.
        </li>
        <li>
          <strong>A calendar reminder.</strong> One forgotten reminder a year becomes several chances to forget.
        </li>
        <li>
          <strong>An alert at 30 days.</strong> It turns into background noise, and then nobody reads it.
        </li>
        <li>
          <strong>A certificate copied to a second place</strong>, such as a CDN, a mail server or a partner&rsquo;s trust
          list, where the copy is manual even though the renewal is not.
        </li>
      </ul>

      <H2 id="find-certificates">Find every certificate you have</H2>
      <p>
        Start from the outside. The certificate that visitors receive is the one that counts, and it is not always the one
        on disk.
      </p>
      <CodeBlock lang="bash" code={inspect} />
      <p>
        For each one, write down who issued it, what renews it and who gets told when that fails. Then paste the chain into
        the <A href="/tools/ssl-certificate-decoder">SSL certificate decoder</A> to see its lifetime, the names it covers,
        whether the intermediate is there, and how often it would renew under each new limit. It runs in your browser.
      </p>
      <p>
        Certificates that a cloud provider issues <em>and</em> installs for you, such as AWS Certificate Manager on a load
        balancer, are renewed by the provider. The usual way to break them is to delete the DNS validation record because it
        looks unused.
      </p>

      <H2 id="fix-automation">Fix the automation you already have</H2>
      <p>Let&rsquo;s Encrypt&rsquo;s own suggestion is to search for hardcoded numbers such as 60, 80 and 83. These commands cover the common places:</p>
      <CodeBlock lang="bash" code={grep} />
      <H3>Certbot</H3>
      <p>
        From version 4.0, Certbot renews when less than a third of the lifetime is left. Older versions use a fixed 30 days,
        which still works with short certificates but renews them earlier than needed. From 4.1 it also asks the CA when to
        renew, using ACME Renewal Information (ARI), so the CA can bring renewals forward if it ever has to revoke
        certificates in bulk. Check <code>certbot --version</code>, remove <code>renew_before_expiry</code> unless you have a
        reason for it, and let <code>certbot renew</code> run at least once a day. It does nothing until a renewal is due.
      </p>
      <p>
        A renewed file changes nothing until the web server reads it. If the reload is missing, the site keeps serving the
        old certificate until it expires:
      </p>
      <CodeBlock lang="bash" code={reload} />
      <H3>cert-manager</H3>
      <p>
        By default, cert-manager renews at two thirds of the certificate&rsquo;s real lifetime, so it adjusts by itself. The
        trap is a fixed <code>renewBefore</code> copied from an old example. <code>renewBefore: 1440h</code> means 60 days.
        On a 64-day certificate, that is a renewal every 4 days, and on a 45-day one it is longer than the certificate lives.
        The cert-manager docs recommend <code>renewBeforePercentage</code> to avoid renewal loops of this kind.
      </p>
      <CodeBlock lang="yaml" title="certificate.yaml" code={certManager} />

      <H2 id="fix-alerts">Fix the alerts</H2>
      <p>
        An expiry alert should mean &ldquo;the renewal should have happened, and did not&rdquo;. That puts the threshold
        below the days normally left at renewal: under 21 for a 64-day certificate, under 15 for a 45-day one. Ten days works
        for both. With the Prometheus Blackbox exporter, which connects from outside like a visitor does:
      </p>
      <CodeBlock lang="yaml" title="alerts.yaml" code={alert} />
      <p>
        The <A href="/tools/prometheus-alert-rule-builder">alert rule builder</A> writes this rule with your own threshold and
        labels. Without Prometheus, a scheduled job and one command are enough:
      </p>
      <CodeBlock lang="bash" code={checkend} />
      <Callout title="Mixed lifetimes">
        <p>
          If you also have certificates that a person renews, give those a second, earlier alert. Someone who needs a purchase
          order and an approval cannot work with ten days.
        </p>
      </Callout>

      <H2 id="manual-certificates">Certificates somebody installs by hand</H2>
      <p>These are the real work, so begin with them while the limit is still 200 days. In order of preference:</p>
      <ol>
        <li>
          <strong>Move the TLS endpoint</strong> to something that renews itself: a load balancer, a CDN, or a proxy such as
          Caddy or Nginx with an ACME client.
        </li>
        <li>
          <strong>Use ACME with your current CA.</strong> Several commercial CAs offer it, so a paid certificate does not have
          to be a manual one. Ask yours.
        </li>
        <li>
          <strong>Script the device.</strong> Many firewalls, printers and mail gateways accept a certificate through an API
          or SSH, even if the admin page is all you have used.
        </li>
        <li>
          <strong>Use a private CA for internal names.</strong> The public limits do not apply to it. You do have to install
          its root certificate on every client.
        </li>
      </ol>
      <p>
        Look for pinning as well. A mobile app or a partner that trusts one exact certificate has to be updated at each
        renewal. Ask them to trust the CA instead, or to pin a public key that you keep from one certificate to the next.
      </p>

      <H2 id="test-early">Test the short ones now</H2>
      <p>
        You don&rsquo;t have to wait for the deadline. Let&rsquo;s Encrypt&rsquo;s staging server has issued 64-day
        certificates since October 14, 2026, and its opt-in <code>tlsserver</code> profile gives you 45-day ones in
        production today. Put a low-risk site on it and watch two or three renewals go by.
      </p>
      <CodeBlock lang="bash" code={testNow} />
      <p>With cert-manager 1.18 or newer, the profile goes on the issuer:</p>
      <CodeBlock lang="yaml" title="cluster-issuer.yaml" code={issuer} />
      <p>
        That profile leaves out the old common name field and takes at most 25 names per certificate instead of 100. Very old
        clients and very large certificates are worth a check first.
      </p>
      <p>
        The order I suggest: list what you have this month, fix fixed numbers and alerts before February 10, 2027, and spend
        the time until March 2029 getting people out of the renewal process altogether.
      </p>
    </Prose>
  );
}
