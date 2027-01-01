import type { Metadata } from "next";
import Link from "next/link";
import ToolShell from "@/components/tools/ToolShell";
import ManifestChecker from "@/components/tools/ManifestChecker";
import { site } from "@/lib/site";
import type { Faq } from "@/lib/faq";

const title = "Kubernetes YAML Checker and Fixer";
const description =
  "Paste Kubernetes YAML to find what the cluster would refuse, from misspelled fields to old API versions, and missing probes or limits. Get corrected YAML.";
const path = "/tools/kubernetes-manifest-checker";

const faqs: Faq[] = [
  {
    q: "How do I validate Kubernetes YAML without a cluster?",
    a: "Paste it here. The page finds what the API server refuses or quietly drops, such as a misspelled field, a number where text belongs or a removed API version, and what causes trouble later, such as missing probes and limits. It does not know your custom resources or admission policies. kubectl apply --dry-run=server checks those against your own cluster.",
  },
  {
    q: "Why does my Service have no endpoints?",
    a: "Either its selector matches no pod, or the pods it matches are not ready. Paste the Service and the Deployment together: the checker compares the selector with the pod labels and targetPort with the container ports.",
  },
  {
    q: "Can it check a Helm chart?",
    a: "Not the templates, because Helm fills them in. Run helm template on the chart and paste what it prints.",
  },
];

export const metadata: Metadata = {
  title,
  description,
  alternates: { canonical: path },
  openGraph: { title: `${title} | ${site.name}`, description, url: path },
};

export default function ManifestCheckerPage() {
  return (
    <ToolShell
      slug="kubernetes-manifest-checker"
      lead="Paste Deployments, Services, Jobs, Ingresses or any other Kubernetes YAML to find what the cluster would refuse and what makes it fragile or less safe, and get corrected YAML back."
      description={description}
      faqs={faqs}
      notesHeading="What the checks look for"
      notes={[
        {
          title: "What the corrected file changes",
          body: (
            <>
              Lines are added where they belong, and your comments and order stay. An API version that only got a new name is
              already ticked. Everything else waits for your tick and says what to check: the memory numbers are a starting
              point, a non-root setting stops an image that runs as root, and a password moved to a Secret needs the Secret
              first, so you get the <code>kubectl</code> command for it. An old Ingress is rewritten for{" "}
              <code>networking.k8s.io/v1</code> in full or not at all. Templates, anchors and JSON are checked but not
              corrected.
            </>
          ),
        },
        {
          title: "What the cluster would refuse or ignore",
          body: (
            <>
              Env values, labels and annotations must be text, so <code>value: 8080</code> and <code>value: true</code> need
              quotes. A misspelled or misplaced field, such as <code>livenessprobe</code>, is refused or dropped by the API
              server depending on how you apply it, so the setting never takes effect. The checker also finds limits below requests, mounts with no
              volume behind them, key names used twice, cron schedules that cannot run, an autoscaler whose target is not
              there or has no CPU request, and a PodDisruptionBudget that blocks every node drain. Field names come from the
              Kubernetes 1.38 API.
            </>
          ),
        },
        {
          title: "Pin the image",
          body: (
            <>
              <code>:latest</code> and an untagged image both move, so two pods of the same Deployment can run different
              code. Pin a version tag, or a digest (<code>@sha256:...</code>) for the exact bytes.{" "}
              <code>imagePullPolicy: Always</code> on a pinned tag is fine and is not flagged.
            </>
          ),
        },
        {
          title: "Requests, limits and QoS",
          body: (
            <>
              Requests are what the scheduler reserves; the memory limit is where the container is killed. With neither the
              pod is BestEffort and evicted first. If you set only a limit, Kubernetes copies it into the request. The{" "}
              <Link href="/tools/kubernetes-resource-calculator">resource calculator</Link> helps pick the numbers.
            </>
          ),
        },
        {
          title: "Probes and security context",
          body: (
            <>
              Long-running workloads need a <code>readinessProbe</code> so traffic waits for the app, and usually a{" "}
              <code>livenessProbe</code>. Jobs and CronJobs are not asked for probes. Every container should set{" "}
              <code>allowPrivilegeEscalation: false</code> and run as non-root, with no <code>privileged</code>, host
              namespaces or <code>hostPath</code> unless it is a node agent that needs them.
            </>
          ),
        },
        {
          title: "Selectors and secrets",
          body: (
            <>
              A Deployment, StatefulSet, DaemonSet or ReplicaSet whose <code>selector</code> asks for labels the pod
              template does not have is rejected by the API server, so it is flagged as high. An env var counts as a
              secret when its name holds one, such as <code>DB_PASSWORD</code> or <code>STRIPE_API_KEY</code>, not when
              it describes one, such as <code>TOKEN_TTL</code> or <code>TLS_KEY_PATH</code>. Empty values and
              placeholders like <code>&lt;your-token&gt;</code> are not flagged.
            </>
          ),
        },
        {
          title: "Removed and deprecated API versions",
          body: (
            <>
              Every object&apos;s <code>apiVersion</code> and <code>kind</code> is checked against the{" "}
              <a href="https://kubernetes.io/docs/reference/using-api/deprecation-guide/" target="_blank" rel="noopener noreferrer">
                deprecated API migration guide
              </a>
              . A version the API server no longer serves, such as <code>extensions/v1beta1</code> Deployments (gone in
              1.16), <code>networking.k8s.io/v1beta1</code> Ingress (1.22) or <code>policy/v1beta1</code>{" "}
              PodDisruptionBudget (1.25), is high, with the version to move to and the fields that changed. v1{" "}
              <code>Endpoints</code>, deprecated in 1.33 but still served, is medium. PodSecurityPolicy has no new version:
              use Pod Security Admission instead.
            </>
          ),
        },
        {
          title: "What this tool does not cover",
          body: (
            <>
              It reads the YAML text. It does not render Helm templates, apply Kustomize overlays, or know about
              LimitRanges and admission policies that change the object in the cluster. Custom
              resources are only checked as YAML, since their fields are defined in your cluster. Run <code>helm template</code> or{" "}
              <code>kubectl kustomize</code> first and paste the output.
            </>
          ),
        },
        {
          title: "Values per environment",
          body: (
            <>
              My <Link href="/blog/helm-chart-dev-prod-values">article on Helm values for dev and prod</Link> shows how to
              split one chart into dev and prod values, including the <code>latest</code> tag and the replica count this
              checker flags.
            </>
          ),
        },
      ]}
    >
      <ManifestChecker />
    </ToolShell>
  );
}
