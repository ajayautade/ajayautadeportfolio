import type { Metadata } from "next";
import Link from "next/link";
import ToolShell from "@/components/tools/ToolShell";
import K8sResourceCalculator from "@/components/tools/K8sResourceCalculator";
import { site } from "@/lib/site";
import type { Faq } from "@/lib/faq";

const title = "Kubernetes Requests and Limits Calculator";
const description =
  "Free Kubernetes resource calculator: enter CPU and memory requests, limits and replicas to get the QoS class, total reservation, pods per node and YAML.";
const path = "/tools/kubernetes-resource-calculator";

const faqs: Faq[] = [
  {
    q: "What is the difference between requests and limits?",
    a: "The request is what the scheduler reserves on a node. The limit is the most the container may use: above a CPU limit it is slowed down, and above a memory limit it is killed with OOMKilled.",
  },
  {
    q: "Should I set a CPU limit?",
    a: "Often not. A CPU limit slows the container down even when the node has CPU to spare. Set a CPU request that fits normal use, and always set a memory limit, because memory cannot be slowed down, only taken back.",
  },
  {
    q: "What does 100m CPU mean?",
    a: "100 millicores, a tenth of one CPU core. 1000m is one full core. For memory, use Mi or Gi: a lowercase m there means thousandths of a byte.",
  },
];

export const metadata: Metadata = {
  title,
  description,
  alternates: { canonical: path },
  openGraph: { title: `${title} | ${site.name}`, description, url: path },
};

export default function K8sResourcesPage() {
  return (
    <ToolShell
      slug="kubernetes-resource-calculator"
      lead="Enter requests, limits and replicas to see the QoS class, what the scheduler reserves, and how many pods fit on a node."
      description={description}
      faqs={faqs}
      notesHeading="Requests, limits and QoS"
      notes={[
        {
          title: "Requests are for the scheduler",
          body: (
            <>
              A request is what the scheduler sets aside on a node when it places the pod. A pod is only scheduled
              where its requests fit, whether or not it ever uses that much.
            </>
          ),
        },
        {
          title: "Limits are enforced at run time",
          body: (
            <>
              A container that reaches its CPU limit is throttled: it slows down. A container that goes over its
              memory limit is killed and restarted, which shows up as <code>OOMKilled</code>.
            </>
          ),
        },
        {
          title: "The three QoS classes",
          body: (
            <>
              <strong>Guaranteed</strong>: CPU and memory requests equal their limits. <strong>BestEffort</strong>:
              nothing is set. <strong>Burstable</strong>: everything in between. When a node runs out of memory,
              BestEffort pods are evicted first and Guaranteed pods last.
            </>
          ),
        },
        {
          title: "Why a node holds less than its size",
          body: (
            <>
              Part of every node is kept for the kubelet, the operating system and an eviction threshold. The 10%
              default here is a placeholder, not a measurement. For the real figure, read <code>Allocatable</code> in{" "}
              <code>kubectl describe node</code>.
            </>
          ),
        },
        {
          title: "A node also caps the number of pods",
          body: (
            <>
              The kubelet refuses pods beyond its <code>--max-pods</code> setting, 110 by default, however small they
              are. On EKS without prefix delegation the cap depends on how many IP addresses the instance type&apos;s
              network interfaces hold. <code>kubectl describe node</code> shows it as <code>pods</code> under{" "}
              <code>Allocatable</code>.
            </>
          ),
        },
        {
          title: "Where the numbers should come from",
          body: (
            <>
              From measurement, not guesswork: run the service, watch its usage in Prometheus, and set requests
              near what it normally uses. The queries in my{" "}
              <Link href="/blog/kind-multi-node-kubernetes-argocd">kind cluster article</Link> are a starting point.
            </>
          ),
        },
      ]}
    >
      <K8sResourceCalculator />
    </ToolShell>
  );
}
