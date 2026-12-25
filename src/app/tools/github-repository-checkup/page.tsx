import type { Metadata } from "next";
import Link from "next/link";
import ToolShell from "@/components/tools/ToolShell";
import RepoCheckup from "@/components/tools/RepoCheckup";
import type { Faq } from "@/lib/faq";
import { MAX_FILES, POINTS } from "@/lib/repo-checkup";
import { site } from "@/lib/site";

const title = "GitHub Repository Checker for DevOps Files";
const description =
  "Paste a public GitHub link to check its Dockerfiles, GitHub Actions workflows and Kubernetes manifests: a score, a fix for each problem and a report to share.";
const path = "/tools/github-repository-checkup";

export const metadata: Metadata = {
  title,
  description,
  alternates: { canonical: path },
  openGraph: { title: `${title} | ${site.name}`, description, url: path },
};

const faqs: Faq[] = [
  {
    q: "Can it check a private repository?",
    a: "No. It reads GitHub without signing in, so it only sees what anyone can see. For a private repository, paste the files one at a time into the Dockerfile, workflow and manifest checkers, which run in your browser and send nothing.",
  },
  {
    q: "Does it change anything in my repository?",
    a: "No. It only reads files. It cannot open issues or pull requests, and it never asks for a GitHub token or a sign-in.",
  },
  {
    q: "Why does it say GitHub's limit is used up?",
    a: "GitHub answers 60 requests an hour from one network without a sign-in. Each checkup uses one of them, but a shared office or VPN address shares the 60 with everyone on it. The message says when you can try again.",
  },
  {
    q: "Does a score of 100 mean the repository is secure?",
    a: "No. It means these checks found nothing to flag in the files they read. They do not build images, scan packages for known vulnerabilities, look for secrets in the code or see what runs in your cluster.",
  },
];

export default function RepositoryCheckupPage() {
  return (
    <ToolShell
      slug="github-repository-checkup"
      lead="Paste a link to a public GitHub repository. Its Dockerfiles, GitHub Actions workflows and Kubernetes manifests are checked together, and you get one report you can share."
      description={description}
      privacy="Your browser asks GitHub for the public files and checks them on this page. The repository's name and files do not pass through this site, and nothing is stored."
      faqs={faqs}
      notesHeading="How the checkup works"
      notes={[
        {
          title: "What it reads",
          body: (
            <>
              Files called <code>Dockerfile</code> or <code>Containerfile</code>, everything in{" "}
              <code>.github/workflows</code>, and YAML files that hold Kubernetes objects. The checks are the ones in the{" "}
              <Link href="/tools/dockerfile-checker">Dockerfile</Link>,{" "}
              <Link href="/tools/github-actions-workflow-checker">workflow</Link> and{" "}
              <Link href="/tools/kubernetes-manifest-checker">manifest</Link> checkers.
            </>
          ),
        },
        {
          title: "From a finding to a corrected file",
          body: (
            <>
              Each file with findings has a button that opens it in its own checker, in a new tab. There you tick the fixes
              you want and copy or download the corrected file. The text travels in the part of the link after the{" "}
              <code>#</code>, which browsers don&apos;t send to any server.
            </>
          ),
        },
        {
          title: "How the score is worked out",
          body: (
            <>
              Every file starts at 100. Each kind of problem in it takes off {POINTS.high} points for &ldquo;Fix&rdquo;,{" "}
              {POINTS.medium} for &ldquo;Should fix&rdquo; and {POINTS.low} for &ldquo;Consider&rdquo;, once per file however
              often it appears. The repository&apos;s score is the average of its files. The weights are my judgement, not a
              standard.
            </>
          ),
        },
        {
          title: "What the report link holds",
          body: (
            <>
              Only the repository&apos;s name, and the branch if you gave one. Whoever opens the link gets a fresh checkup,
              so the score can differ from yours if the files have changed. To keep today&apos;s result, copy the report as
              Markdown.
            </>
          ),
        },
        {
          title: "What the badge shows",
          body: (
            <>
              The score at the time you copied it. It does not update itself: after a fix, run the checkup again and copy a
              new badge. A click on the badge runs a fresh checkup.
            </>
          ),
        },
        {
          title: "Limits",
          body: (
            <>
              One checkup reads up to {MAX_FILES.docker} Dockerfiles, {MAX_FILES.workflows} workflows and{" "}
              {MAX_FILES.kubernetes} YAML files, each up to 256 KB. GitHub allows 60 checkups an hour from one network.
              Copied-in folders such as <code>node_modules</code> and <code>vendor</code> are ignored.
            </>
          ),
        },
        {
          title: "What it cannot judge",
          body: (
            <>
              Helm templates and Kustomize patches are listed but not scored, because their final values are not in the file.
              Run <code>helm template</code> or <code>kubectl kustomize</code> and paste the output into the{" "}
              <Link href="/tools/kubernetes-manifest-checker">manifest checker</Link>. For known vulnerabilities, add a scanner
              such as Trivy to your pipeline.
            </>
          ),
        },
      ]}
    >
      <RepoCheckup />
    </ToolShell>
  );
}
