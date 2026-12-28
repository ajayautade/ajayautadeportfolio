import type { Metadata } from "next";
import Link from "next/link";
import ToolShell from "@/components/tools/ToolShell";
import HelmConverter from "@/components/tools/HelmConverter";
import { site } from "@/lib/site";
import type { Faq } from "@/lib/faq";

const title = "Kubernetes YAML to Helm Chart Converter";
const description =
  "Free Kubernetes YAML to Helm chart converter: get Chart.yaml, templates and dev and prod values files, with images, replicas, resources and env in values.";
const path = "/tools/kubernetes-yaml-to-helm-chart";

const faqs: Faq[] = [
  {
    q: "How do I test the chart before I install it?",
    a: "Run helm lint on the folder, then helm template and compare the output with the manifests you started from. helm install --dry-run=server also checks it against your cluster without creating anything.",
  },
  {
    q: "What should go into values.yaml?",
    a: "Only what differs between environments or releases: image tag, replicas, resources, hosts and settings. A chart where every line is a value is harder to read than the YAML it replaced.",
  },
];

export const metadata: Metadata = {
  title,
  description,
  alternates: { canonical: path },
  openGraph: { title: `${title} | ${site.name}`, description, url: path },
};

export default function HelmConverterPage() {
  return (
    <ToolShell
      slug="kubernetes-yaml-to-helm-chart"
      lead="Convert Kubernetes manifests to a Helm chart: paste Deployments, Services, Ingresses, ConfigMaps and more, and get templates with the settings that change between installs moved into values files."
      description={description}
      faqs={faqs}
      notesHeading="How the conversion works"
      notes={[
        {
          title: "What moves into values",
          body: (
            <>
              Image repository and tag, pull policy, replica count, resources, literal env values, Service type and
              ports, Ingress host and class, ConfigMap data and Secret key names. Everything else stays in the template
              as you wrote it. A pod with several containers gets one values block per container. When a
              HorizontalPodAutoscaler targets a workload, its min and max replicas move into an{" "}
              <code>autoscaling</code> block, and the workload sets <code>replicas</code> only while autoscaling is
              off, so <code>helm upgrade</code> does not undo the autoscaler.
            </>
          ),
        },
        {
          title: "Names, labels and namespaces",
          body: (
            <>
              Every name except a Service&apos;s is prefixed with the release&apos;s full name from{" "}
              <code>_helpers.tpl</code>, the same helper <code>helm create</code> writes. References between the
              objects you paste, such as a ConfigMap in <code>envFrom</code>, are renamed to match. Services keep
              their names, because apps reach them through host names written anywhere, such as{" "}
              <code>postgres://db:5432/app</code> in an env value or a config file, and those cannot all be
              renamed safely. A set namespace becomes <code>{"{{ .Release.Namespace }}"}</code>, and Namespace objects are left
              out: use <code>--namespace</code> and <code>--create-namespace</code>.
            </>
          ),
        },
        {
          title: "Text that looks like a template",
          body: (
            <>
              Alert rules and dashboards often hold their own <code>{"{{ }}"}</code>, such as{" "}
              <code>{"{{ $labels.pod }}"}</code>. Helm would try to fill them in and fail, so they are escaped and reach the
              cluster unchanged. If what you paste is already a Helm template, the page says so and leaves it alone.
            </>
          ),
        },
        {
          title: "Selectors stay as they were",
          body: (
            <>
              A Deployment&apos;s selector cannot change after it is created, so selectors and pod labels are kept.
              That lets you adopt running workloads. If you will install the chart twice in one namespace, add the
              release name to them.
            </>
          ),
        },
        {
          title: "Dev and prod values",
          body: (
            <>
              <code>values-dev.yaml</code> runs one replica and halves CPU and memory requests and limits.{" "}
              <code>values-prod.yaml</code> runs at least two replicas of each Deployment, so one pod can restart
              without downtime. StatefulSets keep their count, and workloads with an autoscaler leave it to the
              autoscaler. Install with{" "}
              <code>helm upgrade --install NAME ./CHART -f CHART/values-prod.yaml</code>. My{" "}
              <Link href="/blog/helm-chart-dev-prod-values">article on dev and prod values for one Helm chart</Link>{" "}
              covers the pattern in more depth.
            </>
          ),
        },
        {
          title: "Secrets are blanked",
          body: (
            <>
              Secret values are removed and only the key names are kept, so nothing sensitive ends up in a values file.
              Set them at install time with <code>--set-string</code>, or use an external secrets tool.
            </>
          ),
        },
        {
          title: "Check the result",
          body: (
            <>
              Run <code>helm lint</code> and <code>helm template</code> on the chart before installing it. To check the
              manifests themselves for missing probes, limits and security settings, use the{" "}
              <Link href="/tools/kubernetes-manifest-checker">Kubernetes manifest checker</Link>.
            </>
          ),
        },
      ]}
    >
      <HelmConverter />
    </ToolShell>
  );
}
