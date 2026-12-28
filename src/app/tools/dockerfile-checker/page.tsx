import type { Metadata } from "next";
import Link from "next/link";
import ToolShell from "@/components/tools/ToolShell";
import DockerfileChecker from "@/components/tools/DockerfileChecker";
import { site } from "@/lib/site";
import type { Faq } from "@/lib/faq";

const title = "Dockerfile Checker and Fixer";
const description =
  "Paste a Dockerfile to find build errors, base images past support, root users and slow layer order. Get a corrected file and a list of what only you can fix.";
const path = "/tools/dockerfile-checker";

const faqs: Faq[] = [
  {
    q: "Is this the same as hadolint?",
    a: "No. hadolint is a command-line linter with more rules, including ShellCheck on every RUN line, and it belongs in CI. This page needs no install, explains each finding, and gives you a corrected Dockerfile back. Use this one to fix a file and hadolint to keep it that way.",
  },
  {
    q: "Why should a container not run as root?",
    a: "If someone breaks into the process, they have root inside the container, and a kernel bug or a bad mount can turn that into root on the host. Many clusters also refuse root containers. Create a user in the Dockerfile and switch to it with USER before CMD.",
  },
  {
    q: "Does the order of lines in a Dockerfile matter?",
    a: "Yes. Docker reuses a layer only while everything above it is unchanged. Copy the lockfile and install dependencies before you copy the source, and a code change no longer reinstalls every package.",
  },
];

export const metadata: Metadata = {
  title,
  description,
  alternates: { canonical: path },
  openGraph: { title: `${title} | ${site.name}`, description, url: path },
};

export default function DockerfilePage() {
  return (
    <ToolShell
      slug="dockerfile-checker"
      lead="Paste a Dockerfile to find what breaks the build, and what makes the image bigger, slower to build or less safe than it needs to be, and get a corrected file back."
      description={description}
      faqs={faqs}
      notesHeading="What the checks look for"
      notes={[
        {
          title: "What the corrected file changes",
          body: (
            <>
              Fixes that don&apos;t change how the app runs are already ticked, such as deleting package lists in the
              same step. The ones that can, such as a non-root user, wait for your tick and say what to check. After each
              fix the checker runs again, and a fix that would cause a new finding is dropped. It never guesses a version
              to pin or moves a secret: those stay on your list. If the app stops with &ldquo;permission denied&rdquo;
              after the user change, <Link href="/blog/docker-permission-denied-non-root-user">this article</Link> covers
              the five usual causes.
            </>
          ),
        },
        {
          title: "Pin the base image",
          body: (
            <>
              <code>python:latest</code> and an untagged <code>python</code> both move. Pin a version such as{" "}
              <code>python:3.12-slim</code>, and add a digest (<code>@sha256:...</code>) if you need the same bytes on
              every build.
            </>
          ),
        },
        {
          title: "Base images past support",
          body: (
            <>
              An image such as <code>node:18</code> or <code>debian:buster</code> still builds, but nobody fixes its security
              holes any more. The checker knows the end dates of Node.js, Python, Debian, Ubuntu and Alpine versions and
              compares them with today. Dates were last checked on 28 December 2026.
            </>
          ),
        },
        {
          title: "Lines that build and then fail",
          body: (
            <>
              <code>CMD [&apos;node&apos;, &apos;app.js&apos;]</code> with single quotes is not JSON, so Docker runs it as a
              shell command and the container stops at once. The checker also finds <code>apt-get</code> on Alpine, an install
              after <code>USER</code>, a <code>cd</code> or <code>export</code> that is lost on the next line, a{" "}
              <code>COPY</code> from outside the build folder, a second <code>CMD</code>, and a health check that calls{" "}
              <code>curl</code> in an image without it.
            </>
          ),
        },
        {
          title: "Build in one stage, ship another",
          body: (
            <>
              A multi-stage build compiles and installs in a builder stage, then copies only the result into a clean
              runtime image. Compilers, caches and dev dependencies never reach production.
            </>
          ),
        },
        {
          title: "Order for the cache",
          body: (
            <>
              Docker reuses a layer only if everything before it is unchanged. Copy the lockfile, install dependencies,
              then copy the source, so a code change does not reinstall every package.
            </>
          ),
        },
        {
          title: "Exec form, so signals arrive",
          body: (
            <>
              <code>CMD python app.py</code> runs under <code>/bin/sh -c</code>, which does not pass on{" "}
              <code>SIGTERM</code>. Kubernetes then waits out the grace period and kills the pod. Write{" "}
              <code>CMD [&quot;python&quot;, &quot;app.py&quot;]</code> instead.
            </>
          ),
        },
        {
          title: "Pipes and stage names",
          body: (
            <>
              <code>RUN curl ... | tar -x</code> passes even when the download fails, because <code>/bin/sh</code> keeps
              only the last command&apos;s exit code. Set{" "}
              <code>SHELL [&quot;/bin/bash&quot;, &quot;-o&quot;, &quot;pipefail&quot;, &quot;-c&quot;]</code> first.
              The checker also flags <code>COPY --from</code> names that match no stage, stage numbers past the last one,
              a stage that copies from itself, a stage name used twice, and <code>FROM</code> a stage defined further
              down.
            </>
          ),
        },
        {
          title: "What this tool does not cover",
          body: (
            <>
              It reads the text; it does not build the image, scan packages for CVEs or follow <code>ARG</code>{" "}
              substitution. Pair it with <code>docker scout</code>, Trivy or hadolint in CI.
            </>
          ),
        },
        {
          title: "A worked example",
          body: (
            <>
              My <Link href="/blog/shrink-ml-docker-image-multi-stage-build">article on shrinking an ML Docker image</Link>{" "}
              applies these fixes to a PyTorch service, one step at a time, and measures the result.
            </>
          ),
        },
      ]}
    >
      <DockerfileChecker />
    </ToolShell>
  );
}
