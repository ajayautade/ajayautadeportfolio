import type { Metadata } from "next";
import Link from "next/link";
import SiteHeader from "@/components/site/SiteHeader";
import SiteFooter from "@/components/site/SiteFooter";
import PageHero from "@/components/site/PageHero";
import CtaBand from "@/components/site/CtaBand";
import PipelineSimulator from "@/components/PipelineSimulator";

const title = "CI/CD Pipeline Simulator: Push to Deploy";
const description =
  "Replay a GitOps pipeline step by step in your browser: lint and tests, image build, security scan, then an Argo CD deploy to EKS. Scripted, nothing to install.";

export const metadata: Metadata = {
  title,
  description,
  alternates: { canonical: "/deep-dives" },
  openGraph: {
    title: `${title} | Ajay Autade`,
    description,
    url: "/deep-dives",
    type: "website",
  },
};

export default function DeepDivesPage() {
  return (
    <>
      <SiteHeader />
      <main id="main">
        <PageHero
          crumbs={[{ name: "Pipeline simulator", path: "/deep-dives" }]}
          eyebrow="Pipeline simulator"
          title="What happens after a git push"
          lead="A scripted replay of the pipeline behind one of my projects, from the first check to the deploy on Kubernetes. It shows the order of the steps; nothing real is deployed."
        >
          <div className="flex flex-col sm:flex-row gap-3">
            <a href="#pipeline" className="btn-primary">
              Go to the simulator
            </a>
            <Link href="/projects/mlops-sentiment-analyzer" className="btn-outline">
              Read about the project
            </Link>
          </div>
        </PageHero>
        <PipelineSimulator />
        <CtaBand
          title="Want a pipeline like this for your team?"
          text="Tell me how you release today. I'll reply with what I would automate first."
          secondary={{ label: "CI/CD pipeline setup", href: "/services/ci-cd-automation" }}
        />
      </main>
      <SiteFooter />
    </>
  );
}
