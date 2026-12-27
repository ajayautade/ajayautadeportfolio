import type { Metadata } from "next";
import Link from "next/link";
import ToolShell from "@/components/tools/ToolShell";
import PromAlertBuilder from "@/components/tools/PromAlertBuilder";
import { site } from "@/lib/site";
import type { Faq } from "@/lib/faq";

const title = "Prometheus Alert Rule Builder and Checker";
const description =
  "Free Prometheus alert rule builder: error rate, latency, SLO burn rate, disk and Kubernetes alerts as a rule file or PrometheusRule, plus a rule file checker.";
const path = "/tools/prometheus-alert-rule-builder";

const faqs: Faq[] = [
  {
    q: "What does for: do in an alert rule?",
    a: "The expression has to stay true for that long before the alert fires. Until then it is pending. Without it, one bad scrape is enough to page someone.",
  },
  {
    q: "What range should I use with rate()?",
    a: "At least four times the scrape interval, so 2m for a 30-second scrape. rate() needs two samples inside the range, and a shorter one returns nothing after a single missed scrape.",
  },
];

export const metadata: Metadata = {
  title,
  description,
  alternates: { canonical: path },
  openGraph: { title: `${title} | ${site.name}`, description, url: path },
};

export default function PromAlertBuilderPage() {
  return (
    <ToolShell
      slug="prometheus-alert-rule-builder"
      lead="Build Prometheus alerting rules for services, servers and Kubernetes from common examples, or paste a rule file to find alerts that will be noisy, silent or hard to act on."
      description={description}
      faqs={faqs}
      notesHeading="What makes a good alert"
      notes={[
        {
          title: "Wait before firing: for:",
          body: (
            <>
              Without <code>for:</code>, an alert fires the first time its expression is true, so a single slow scrape or a
              short spike can page someone. A few minutes is usual. While it waits, the alert shows as pending in
              Prometheus. Leave <code>for:</code> out only for alerts that must fire immediately.
            </>
          ),
        },
        {
          title: "Labels route, annotations explain",
          body: (
            <>
              Alertmanager routes alerts by their labels, so every alert needs a <code>severity</code> label. Put the
              human-readable part in annotations: a <code>summary</code>, a <code>description</code> with{" "}
              <code>{"{{ $labels.instance }}"}</code> and <code>{"{{ $value }}"}</code>, and a <code>runbook_url</code>.
              Never put <code>$value</code> in a label: every change of value then becomes a new alert.
            </>
          ),
        },
        {
          title: "Rate ranges and the scrape interval",
          body: (
            <>
              <code>rate()</code> and <code>increase()</code> need at least two samples inside their range. A common rule
              of thumb is a range of at least four times the scrape interval, so one missed scrape does not break the
              result. With a one-minute scrape interval, <code>[5m]</code> is a safe default. Use <code>rate()</code> rather
              than <code>irate()</code> in alerts: <code>irate()</code> only looks at the last two samples and flaps.
            </>
          ),
        },
        {
          title: "Percentiles from histograms",
          body: (
            <>
              <code>histogram_quantile()</code> works on the <code>le</code> (bucket boundary) label. If the aggregation
              inside it drops <code>le</code>, as <code>sum(rate(..._bucket[5m]))</code> does, the result is empty and the
              alert can never fire. Keep it: <code>sum by (le) (...)</code>, or <code>sum by (job, le) (...)</code> for one
              result per job.
            </>
          ),
        },
        {
          title: "Burn-rate alerts for an SLO",
          body: (
            <>
              The SLO template follows the multiwindow, multi-burn-rate approach from the{" "}
              <a href="https://sre.google/workbook/alerting-on-slos/" target="_blank" rel="noopener noreferrer">
                Google SRE Workbook
              </a>
              : two alerts that page, when 2% of a 30-day error budget is used in an hour (14.4× the allowed rate) or 5% in
              6 hours (6×), and one that should open a ticket, when 10% is used in 3 days (1×). Each checks a long and a
              short window, so it stops firing soon after the errors stop. The 3-day window reads a lot of data, so on a
              busy service consider recording rules for the error ratio. To see what an SLO target allows, use the{" "}
              <Link href="/tools/uptime-error-budget-calculator">uptime and error budget calculator</Link>.
            </>
          ),
        },
        {
          title: "Kubernetes alerts",
          body: (
            <>
              The Kubernetes templates use kube-state-metrics, kubelet volume stats and cAdvisor metrics, so those need to
              be scraped. With the default values they write the same rules as my article{" "}
              <Link href="/blog/kubernetes-prometheus-alert-rules">Prometheus alert rules every Kubernetes cluster needs</Link>
              , which explains each threshold. <code>KubeContainerOOMKilled</code> has no <code>for:</code> on purpose, so
              the checker flags it; the kill has already happened and there is nothing to wait for. If you run
              kube-prometheus-stack, its default rules already include versions of most of these, so check what is loaded
              before adding duplicates.
            </>
          ),
        },
        {
          title: "Watchdog: the alert that always fires",
          body: (
            <>
              <code>Watchdog</code> has the expression <code>vector(1)</code>, so it fires all the time. Route it to a
              dead man&apos;s switch service, which tells you when it stops arriving: then Prometheus or Alertmanager is
              down and no other alert would reach you either. The checker recognises an expression of exactly{" "}
              <code>vector(1)</code> and does not ask it for a comparison or a <code>for:</code>.
            </>
          ),
        },
        {
          title: "Why a PrometheusRule is not loaded",
          body: (
            <>
              The Prometheus Operator only loads PrometheusRule objects whose labels match the <code>ruleSelector</code>{" "}
              of the Prometheus resource, from the namespaces its <code>ruleNamespaceSelector</code> allows (by default,
              only its own). With kube-prometheus-stack the selector usually expects a <code>release</code> label with
              the Helm release name. See what yours expects with{" "}
              <code>{"kubectl get prometheus -A -o jsonpath='{.items[*].spec.ruleSelector}'"}</code> and add those
              labels in the builder.
            </>
          ),
        },
        {
          title: "What this tool does not cover",
          body: (
            <>
              It reads the rules as text. It does not connect to Prometheus, so it cannot tell whether a metric exists or
              whether an expression returns anything. Run <code>promtool check rules</code> before loading a file, and try
              each expression in the Prometheus UI. For a full setup with alerts wired to Alertmanager, see my{" "}
              <Link href="/blog/prometheus-grafana-docker-compose-alerts">Prometheus and Grafana with Docker Compose</Link>{" "}
              article, or how I work on <Link href="/services/monitoring-observability">monitoring and observability</Link>.
            </>
          ),
        },
      ]}
    >
      <PromAlertBuilder />
    </ToolShell>
  );
}
