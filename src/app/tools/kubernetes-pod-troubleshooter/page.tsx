import type { Metadata } from "next";
import Link from "next/link";
import ToolShell from "@/components/tools/ToolShell";
import PodTroubleshooter from "@/components/tools/PodTroubleshooter";
import { site } from "@/lib/site";
import type { Faq } from "@/lib/faq";

const title = "Kubernetes Pod Troubleshooter: Find the Cause";
const description =
  "Paste kubectl describe pod to find out why a pod is in CrashLoopBackOff, ImagePullBackOff, Pending or OOMKilled, with the fix and the next command.";
const path = "/tools/kubernetes-pod-troubleshooter";

export const metadata: Metadata = {
  title,
  description,
  alternates: { canonical: path },
  openGraph: { title: `${title} | ${site.name}`, description, url: path },
};

const faqs: Faq[] = [
  {
    q: "How do I find out why a Kubernetes pod is failing?",
    a: "Run kubectl describe pod with the pod's name and read three places: State and Last State of each container, the exit code, and the Events at the bottom. If the container ran and stopped, kubectl logs with --previous shows what the program said. Paste the description above to have those places read for you.",
  },
  {
    q: "Is it safe to paste kubectl describe output here?",
    a: "The text is read in your browser and is not sent or stored. The output can contain environment variables with real passwords, so it is still a good habit to remove those before you paste it into any website. The checks never read the Environment section, and the share link leaves it out.",
  },
  {
    q: "Why does kubectl describe pod show no events?",
    a: "Kubernetes deletes events after one hour unless the cluster is set up to keep them longer. Describe the pod soon after it fails, or send events to your logging system. The container's Last State and exit code stay for as long as the pod exists.",
  },
  {
    q: "What is the difference between CrashLoopBackOff and ImagePullBackOff?",
    a: "With CrashLoopBackOff the container starts and then stops, so the cause is in the program, its settings, its memory limit or a probe. With ImagePullBackOff it never starts, because the node cannot download the image. In both, BackOff means that Kubernetes waits longer before each new try, up to five minutes.",
  },
];

const ext = { target: "_blank", rel: "noopener noreferrer" } as const;

export default function PodTroubleshooterPage() {
  return (
    <ToolShell
      slug="kubernetes-pod-troubleshooter"
      lead="Paste what kubectl describe pod prints. You get the reason the pod is failing, how to fix it, and the next command with your pod's name already in it."
      description={description}
      notesHeading="Where the answer usually is"
      faqs={faqs}
      notes={[
        {
          title: "Get the output",
          body: (
            <>
              Run <code>kubectl describe pod NAME -n NAMESPACE</code> and copy everything from <code>Name</code> to <code>Events</code>. On a Mac,
              add <code>| pbcopy</code>. If you do not know which pod it is, paste <code>kubectl get pods</code>{" "}
              first. The output of <code>kubectl get events</code>, or one error line, works too.
            </>
          ),
        },
        {
          title: "The container ran and stopped",
          body: (
            <>
              Look at <code>Last State</code>. <code>OOMKilled</code> is memory, 143 or 137 with a failed liveness probe is the probe, and 1 is
              the program itself. The guides on <Link href="/blog/kubernetes-crashloopbackoff">CrashLoopBackOff</Link> and{" "}
              <Link href="/blog/kubernetes-oomkilled-exit-code-137">OOMKilled</Link> go through each one.
            </>
          ),
        },
        {
          title: "The container never started",
          body: (
            <>
              Then there are no logs, and the events have the reason: an image that cannot be pulled, a missing Secret or ConfigMap, a volume that
              does not mount, or a command that is not in the image.
            </>
          ),
        },
        {
          title: "The pod is Pending",
          body: (
            <>
              The <code>FailedScheduling</code> event counts the nodes that turned the pod away, reason by reason. The tool splits that line up and
              puts the reason you can act on first. More in the guide on{" "}
              <Link href="/blog/kubernetes-pod-pending-failedscheduling">Pending pods</Link>.
            </>
          ),
        },
        {
          title: "Running, but no traffic",
          body: (
            <>
              A pod that is <code>Running</code> and not <code>Ready</code> is left out of its Services. The failed readiness probe in the events
              says why. See <Link href="/blog/kubernetes-liveness-readiness-startup-probes">liveness, readiness and startup probes</Link>.
            </>
          ),
        },
        {
          title: "What this tool does not see",
          body: (
            <>
              It reads the text you paste and nothing else: not your logs, your nodes or your cluster. The rules follow the messages in the{" "}
              <a href="https://github.com/kubernetes/kubernetes/tree/v1.38.0" {...ext}>
                Kubernetes 1.38 source
              </a>{" "}
              and the older wordings, checked on 25 December 2026. When several things are wrong, fix the first one and describe the pod again.
            </>
          ),
        },
      ]}
    >
      <PodTroubleshooter />
    </ToolShell>
  );
}
