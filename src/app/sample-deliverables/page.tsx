import type { Metadata } from "next";
import Link from "next/link";
import SiteHeader from "@/components/site/SiteHeader";
import SiteFooter from "@/components/site/SiteFooter";
import PageHero from "@/components/site/PageHero";
import CtaBand from "@/components/site/CtaBand";
import CodeBlock from "@/components/site/CodeBlock";
import JsonLd, { personRef } from "@/components/site/JsonLd";
import SampleDocument, { DocSection } from "@/components/site/SampleDocument";
import FlowDiagram from "@/components/projects/FlowDiagram";
import { A, DataTable, Prose } from "@/components/blog/Prose";
import { checkupQuestions, priorityLabels, type Priority } from "@/lib/checkup";
import { legal, paymentProcessorUses } from "@/lib/legal";
import { priceItems, priceLabel } from "@/lib/pricing";
import { getProject } from "@/lib/projects";
import { process } from "@/lib/services";
import { absoluteUrl, site } from "@/lib/site";

const path = "/sample-deliverables";
const title = "Sample Deliverables: Scope, Review and Handover README";
const description =
  "Examples of the three documents you get from a project: a written scope, an infrastructure review and a handover README, all based on my public AWS 3-tier Terraform project.";

export const metadata: Metadata = {
  title,
  description,
  alternates: { canonical: path },
  openGraph: { title: `${title} | ${site.name}`, description, url: path },
};

function required<T>(value: T | undefined, what: string): T {
  if (value === undefined) throw new Error(`sample-deliverables: missing ${what}`);
  return value;
}

/** Every sample is built on this one public project, so nothing here describes a client. */
const project = required(getProject("aws-3tier-architecture"), "project aws-3tier-architecture");
const scopeItem = required(
  priceItems.find((item) => item.id === "aws-foundation"),
  "price item aws-foundation",
);
const reviewItem = required(
  priceItems.find((item) => item.id === "infrastructure-review"),
  "price item infrastructure-review",
);
const projectPath = `/projects/${project.slug}`;
const articlePath = "/blog/aws-3-tier-architecture-terraform";

/** The checkup's own "why it matters" line, so the review and the checkup say the same thing. */
const why = (id: string) => required(checkupQuestions.find((q) => q.id === id), `checkup question ${id}`).why;

const decision = (titleStart: string) =>
  required(
    project.decisions.find((d) => d.title.startsWith(titleStart)),
    `decision ${titleStart}`,
  ).body;

const samples = [
  { id: "scope", label: "1. A written scope" },
  { id: "review", label: "2. An infrastructure review" },
  { id: "handover", label: "3. A handover README" },
];

// Commands and file contents below are the ones in the project's README and in the article
// src/content/posts/aws-3-tier-architecture-terraform.tsx. Keep them in step with those.
const repoLayout = `
aws-3tier-architecture/
├── modules/
│   ├── vpc/               # VPC, subnets, internet gateway, NAT, routes
│   ├── security-groups/   # ALB, app and database groups
│   ├── alb/               # load balancer and target group
│   ├── asg/               # launch template and Auto Scaling group
│   └── rds/               # MySQL instance
├── environments/
│   └── dev/               # wires the modules together for one environment
├── scripts/
│   └── init-backend.sh    # creates the S3 bucket and DynamoDB table for state
└── Makefile
`;

const backend = `
terraform {
  backend "s3" {
    bucket         = "my-terraform-state-bucket"
    key            = "aws-3tier/dev/terraform.tfstate"
    region         = "us-east-1"
    dynamodb_table = "terraform-state-lock"
    encrypt        = true
  }
}
`;

const run = `
./scripts/init-backend.sh   # once: S3 bucket + DynamoDB lock table

make init
make plan
make apply                  # RDS takes the longest
`;

const destroy = `
make destroy                # when you are done, to stop the charges
`;

type Effort = "Low" | "Medium" | "High";

interface Finding {
  title: string;
  priority: Priority;
  effort: Effort;
  check: string;
  why: string;
  fix: React.ReactNode;
}

/**
 * Illustrative findings for a hand-built version of the 3-tier project's application
 * (the single server described in the project's "problem"). Each fix is what the project does,
 * or what the article lists under "What I'd change before production".
 */
const findings: Finding[] = [
  {
    title: "SSH is open to the whole internet",
    priority: 1,
    effort: "Low",
    check: "The server's security group, for an inbound rule on port 22 with the source 0.0.0.0/0.",
    why: "Only the people who run the server need a shell on it. An open port 22 lets anyone try.",
    fix: (
      <>
        Allow port 22 from one admin IP only, as the 3-tier project does. Better still, close it and use AWS Systems
        Manager Session Manager, which gives shell access with no open port and no key pair to manage.
      </>
    ),
  },
  {
    title: "People and the server share one access key",
    priority: 1,
    effort: "Low",
    check: "IAM users and their access keys, and where each key was last used.",
    why: why("own-credentials"),
    fix: (
      <>
        Give each person their own sign-in, and give the server an IAM role instead of a stored key. Then remove the
        shared key.
      </>
    ),
  },
  {
    title: "Database backups stay on the same server",
    priority: 1,
    effort: "Medium",
    check: "Where the database dumps are written, how old the newest one is, and whether anyone has restored one.",
    why: `${why("backups-offsite")} ${why("backups-restored")}`,
    fix: (
      <>
        Copy automated dumps to S3 and test a restore. My{" "}
        <A href="/projects/s3-database-backup-automation">S3 backup project</A> and the article on{" "}
        <A href="/blog/mysql-backup-to-s3-bash-cron">MySQL backups to S3</A> show one way to do it. After the move in
        finding 5, the database runs on RDS instead.
      </>
    ),
  },
  {
    title: "The environment exists only in the console",
    priority: 2,
    effort: "High",
    check: "Whether any of the network, server or database is described in code, and who changed what.",
    why: why("rebuild-from-code"),
    fix: (
      <>
        Write the setup in Terraform as small modules (VPC, security groups, load balancer, Auto Scaling group,
        database) with one environment folder that connects them. Keep state in S3 with a DynamoDB lock table, so it is
        not on a laptop and two applies cannot run at once.
      </>
    ),
  },
  {
    title: "The application and database share one server in a public subnet",
    priority: 2,
    effort: "High",
    check: "The subnet's route table, and which sources the security group allows on port 3306.",
    why: "Anything that can reach the server can try the database port, and one failure takes both down.",
    fix: (
      <>
        Split the tiers. {decision("Six subnets")} Move the database to RDS MySQL in the database subnets.{" "}
        {decision("Security groups chained")}
      </>
    ),
  },
  {
    title: "One server, so a deploy or a failure takes the site down",
    priority: 2,
    effort: "Medium",
    check: "How many instances serve traffic, and in how many availability zones.",
    why: "With a single instance there is nothing to take traffic while it is replaced or restarted.",
    fix: (
      <>
        Put the application behind a load balancer, on an Auto Scaling group of two to six instances across two
        availability zones. {decision("Scale on CPU")}
      </>
    ),
  },
  {
    title: "Nobody can say what each line on the bill is for",
    priority: 3,
    effort: "Low",
    check: "The largest lines on the bill, and which resource and which person each one belongs to.",
    why: why("bill-explained"),
    fix: (
      <>
        Once everything is in Terraform, each resource has a reason written next to it. A development stack like this
        one can be destroyed when it is not in use, so it stops billing.
      </>
    ),
  },
];

const linkClass = "underline decoration-primary decoration-2 underline-offset-4";

export default function SampleDeliverablesPage() {
  return (
    <>
      <SiteHeader />
      <main id="main">
        <PageHero
          eyebrow="Sample deliverables"
          title="What you get, written down before you hire me."
          lead="Every project ends with documents your team keeps. Here are examples of the three main ones: a written scope, an infrastructure review and a handover README."
          crumbs={[{ name: "Sample deliverables", path }]}
        >
          <p className="max-w-2xl text-text-secondary text-pretty">
            All three are examples I wrote for this page. They are based on my own public project,{" "}
            <Link href={projectPath} className={linkClass}>
              {project.title}
            </Link>
            , not on a client&rsquo;s account or a client&rsquo;s document.
          </p>
        </PageHero>

        <div className="section-container grid gap-x-16 gap-y-12 py-14 sm:py-20 lg:grid-cols-[13rem_minmax(0,1fr)]">
          <nav aria-labelledby="samples-index-heading" className="lg:sticky lg:top-28 lg:self-start">
            <h2 id="samples-index-heading" className="type-eyebrow text-text-tertiary">
              On this page
            </h2>
            <ol className="mt-3 border-t border-border lg:mt-4">
              {samples.map((sample) => (
                <li key={sample.id} className="border-b border-border">
                  <a
                    href={`#${sample.id}`}
                    className="tap flex w-full py-2.5 text-sm font-medium text-text-secondary hover:text-text-primary transition-colors"
                  >
                    {sample.label}
                  </a>
                </li>
              ))}
            </ol>
            <p className="mt-6 text-sm text-text-tertiary text-pretty">
              The source for all three is public:{" "}
              <a href={project.repoUrl} target="_blank" rel="noopener noreferrer" className={linkClass}>
                the repository on GitHub
              </a>
              .
            </p>
          </nav>

          <div className="min-w-0 space-y-20 sm:space-y-28">
            {/* 1. Scope */}
            <SampleDocument
              id="scope"
              label="Sample 1 of 3"
              heading="A written scope"
              intro={
                <p>
                  You get this after the first conversation and before you pay anything. It says what I will do, what I
                  need from you, what you get, and the final price. This example scopes the setup from my 3-tier project
                  as if it were the work.
                </p>
              }
              docTitle={`Scope: ${scopeItem.title}, one environment`}
              meta={[
                {
                  label: "Based on",
                  value: (
                    <Link href={projectPath} className={linkClass}>
                      {project.title}
                    </Link>
                  ),
                },
                { label: "Prepared by", value: site.name },
                { label: "Price item", value: `${scopeItem.title}, ${priceLabel(scopeItem)}` },
                { label: "Step", value: `2 of ${process.length}: ${process[1].title}` },
              ]}
            >
              <DocSection title="Where this document sits">
                <ol className="border-t border-border">
                  {process.map((step, i) => (
                    <li
                      key={step.title}
                      className="grid gap-1 border-b border-border py-3 sm:grid-cols-[2.5rem_12rem_minmax(0,1fr)] sm:gap-4"
                      aria-current={i === 1 ? "step" : undefined}
                    >
                      <span className="font-mono text-sm text-text-tertiary">{String(i + 1).padStart(2, "0")}</span>
                      <span className={`font-medium ${i === 1 ? "text-text-primary" : "text-text-secondary"}`}>
                        {step.title}
                        {i === 1 && <span className="ml-2 type-eyebrow text-text-tertiary">This one</span>}
                      </span>
                      <span className="text-sm text-text-tertiary text-pretty">{step.text}</span>
                    </li>
                  ))}
                </ol>
              </DocSection>

              <DocSection title="What I will do">
                <Prose>
                  <ul>
                    <li>
                      Agree the target layout with you before building: one VPC across two availability zones, with a
                      public, an application and a database subnet in each zone.
                    </li>
                    <li>
                      Write it in Terraform as five modules (vpc, security-groups, alb, asg and rds), with one
                      environment folder that connects them.
                    </li>
                    <li>
                      Put an application load balancer in the public subnets, and the application on EC2 instances in an
                      Auto Scaling group in the private subnets.
                    </li>
                    <li>
                      Put the MySQL database on RDS in its own subnets, reachable on port 3306 from the application tier
                      only.
                    </li>
                    <li>Chain the security groups, so each tier accepts traffic only from the tier in front of it.</li>
                    <li>Keep Terraform state in an S3 bucket, with a DynamoDB table for locking.</li>
                    <li>
                      Do the work in your repository and your AWS account, in pull requests you can follow as they
                      happen.
                    </li>
                  </ul>
                </Prose>
              </DocSection>

              <DocSection title="What I need from you">
                <Prose>
                  <ul>
                    <li>Access to the AWS account the environment goes into, and a Git repository for the code.</li>
                    <li>What the application needs: how it starts, which port it listens on, and what it talks to.</li>
                    <li>The IP address to allow for admin access, and the name of an existing EC2 key pair.</li>
                    <li>Someone who can agree the layout before I build it, and look at the pull requests.</li>
                  </ul>
                </Prose>
              </DocSection>

              <DocSection title="What you get">
                <Prose>
                  <ul>
                    <li>The infrastructure defined in a Git repository you own.</li>
                    <li>A diagram of the network and the main resources.</li>
                    <li>A short README covering how to apply, change and destroy it. Sample 3 below is one.</li>
                    <li>A walkthrough call, so your team can run and change it without me.</li>
                  </ul>
                </Prose>
              </DocSection>

              <DocSection title="What is not included">
                <Prose>
                  <ul>
                    <li>
                      A second environment. The modules are written so one can reuse them, but it is quoted separately.
                    </li>
                    <li>
                      A pipeline that runs <code>terraform plan</code> on each pull request. That is the{" "}
                      <A href="/pricing#ci-cd-pipeline">CI/CD pipeline</A> item.
                    </li>
                    <li>
                      Your AWS bill, domains and third-party licences. The provider bills you for those directly.
                    </li>
                    <li>Anything else outside this scope. I quote it separately before any work on it starts.</li>
                  </ul>
                </Prose>
              </DocSection>

              <DocSection title="Price">
                <div className="border-y border-border py-4">
                  <p className="font-mono text-xl text-text-primary">{priceLabel(scopeItem)}</p>
                  <p className="mt-2 max-w-[68ch] text-text-secondary text-pretty">{scopeItem.covers}</p>
                </div>
                <p className="mt-4 max-w-[68ch] text-sm text-text-tertiary text-pretty">
                  This is the published starting price. In a real scope this line holds the final amount for your work
                  and the expected dates. The price does not change after you accept it.
                </p>
              </DocSection>

              <DocSection title="How payment works">
                <Prose>
                  <ul>
                    <li>Nothing is due until you accept this scope.</li>
                    <li>
                      {legal.advancePercent}% is paid in advance, when you accept it. Work starts after that. If you
                      cancel before work starts, the advance is refunded in full.
                    </li>
                    <li>
                      The other {100 - legal.advancePercent}% is due at handover: the code in your repositories and the
                      walkthrough done.
                    </li>
                    <li>Payments are processed by {paymentProcessorUses}.</li>
                  </ul>
                  <p>
                    These are the terms on the <A href="/pricing">Pricing</A> page. The full versions are the{" "}
                    <A href="/terms">Terms &amp; Conditions</A> and the{" "}
                    <A href="/refund-policy">Cancellation &amp; Refund Policy</A>.
                  </p>
                </Prose>
              </DocSection>
            </SampleDocument>

            {/* 2. Review */}
            <SampleDocument
              id="review"
              label="Sample 2 of 3"
              heading="An infrastructure review"
              intro={
                <p>
                  A review is a written list of findings, ordered by impact and effort, with what I checked, why it
                  matters and what I would change. The findings in this example are illustrative. They describe the
                  problems my 3-tier project solves, not anything I found in someone&rsquo;s account.
                </p>
              }
              docTitle="Review: a hand-built web app and database on one server"
              meta={[
                {
                  label: "Account reviewed",
                  value: "Imagined: the app from my 3-tier project, before it was moved to Terraform",
                },
                { label: "Access", value: "Read-only: look before changing anything" },
                {
                  label: "Price item",
                  value: (
                    <Link href={`/pricing#${reviewItem.id}`} className={linkClass}>
                      {reviewItem.title}, {priceLabel(reviewItem)}
                    </Link>
                  ),
                },
                { label: "Order", value: "By impact, then by effort" },
              ]}
            >
              <DocSection title="Starting point">
                <Prose>
                  <p>
                    For this example, picture the Flask application and its MySQL database from my{" "}
                    <A href={projectPath}>3-tier project</A> running on one server, set up by hand in the AWS console.
                    That is the setup the project was built to replace.
                  </p>
                </Prose>
              </DocSection>

              <DocSection title="Summary">
                <p className="max-w-[68ch] text-sm text-text-tertiary text-pretty">
                  Priority uses the same labels as the{" "}
                  <Link href="/tools/infrastructure-checkup" className={linkClass}>
                    infrastructure checkup
                  </Link>
                  . Effort is my judgement of how much work the fix is, not a measured figure.
                </p>
                <DataTable
                  caption="Findings in this example review, in the order I would fix them"
                  head={["Finding", "Priority", "Effort"]}
                  rows={findings.map((f, i) => [`${i + 1}. ${f.title}`, priorityLabels[f.priority], f.effort])}
                />
              </DocSection>

              <DocSection title="Findings">
                <ol className="space-y-8">
                  {findings.map((f, i) => (
                    <li key={f.title} className="border-t border-border pt-5">
                      <p className="font-mono text-sm text-text-tertiary">
                        {String(i + 1).padStart(2, "0")} · {priorityLabels[f.priority]} · Effort: {f.effort}
                      </p>
                      <h5 className="mt-2 text-lg font-bold leading-snug text-text-primary text-balance">{f.title}</h5>
                      <dl className="mt-4 grid max-w-[68ch] gap-4 text-text-secondary">
                        <div>
                          <dt className="type-eyebrow text-text-tertiary">What I checked</dt>
                          <dd className="mt-1 text-pretty">{f.check}</dd>
                        </div>
                        <div>
                          <dt className="type-eyebrow text-text-tertiary">Why it matters</dt>
                          <dd className="mt-1 text-pretty">{f.why}</dd>
                        </div>
                        <div>
                          <dt className="type-eyebrow text-text-tertiary">What I would change</dt>
                          <dd className="mt-1 text-pretty [&_a]:text-primary [&_a]:underline [&_a]:underline-offset-4">
                            {f.fix}
                          </dd>
                        </div>
                      </dl>
                    </li>
                  ))}
                </ol>
              </DocSection>

              <DocSection title="Not covered">
                <Prose>
                  <p>
                    This example leaves out monitoring, CI/CD and cost detail. A real review says which areas it covered
                    and which it did not, and I can implement the findings you choose.
                  </p>
                </Prose>
              </DocSection>
            </SampleDocument>

            {/* 3. Handover README */}
            <SampleDocument
              id="handover"
              label="Sample 3 of 3"
              heading="A handover README"
              intro={
                <p>
                  The README lives in your repository next to the code. It covers how to apply, change and destroy the
                  setup, and where its state is kept. This example is written from the{" "}
                  <a href={project.repoUrl} target="_blank" rel="noopener noreferrer" className={linkClass}>
                    3-tier project&rsquo;s own README
                  </a>{" "}
                  and my <Link href={articlePath} className={linkClass}>article about it</Link>.
                </p>
              }
              docTitle="README: aws-3tier-architecture, dev environment"
              meta={[
                {
                  label: "Repository",
                  value: (
                    <a href={project.repoUrl} target="_blank" rel="noopener noreferrer" className={`${linkClass} [overflow-wrap:anywhere]`}>
                      {project.repoUrl.replace("https://", "")}
                    </a>
                  ),
                },
                { label: "Environment", value: "dev" },
                { label: "Stack", value: project.stack.join(", ") },
                { label: "Prepared by", value: site.name },
              ]}
            >
              <DocSection title="What this is">
                <Prose>
                  {project.overview.map((paragraph) => (
                    <p key={paragraph}>{paragraph}</p>
                  ))}
                </Prose>
              </DocSection>

              <DocSection title="Diagram">
                <p className="max-w-[68ch] text-text-secondary">
                  Each row is one part of the setup. Read a row left to right, then move down to the next.
                </p>
                <FlowDiagram diagram={project.diagram} id="handover-diagram" />
              </DocSection>

              <DocSection title="Where things are">
                <CodeBlock lang="text" code={repoLayout} />
              </DocSection>

              <DocSection title="Before the first apply">
                <Prose>
                  <ol>
                    {project.steps.slice(0, 2).map((step) => (
                      <li key={step.title}>
                        <strong>{step.title}.</strong> {step.body}
                      </li>
                    ))}
                  </ol>
                </Prose>
              </DocSection>

              <DocSection title="Apply">
                <CodeBlock lang="bash" code={run} />
                <Prose>
                  <p>
                    The Makefile runs the Terraform commands from the right environment folder. {project.steps[2].body.replace(/^make init, make plan, make apply\. /, "")}{" "}
                    {project.steps[3].body}
                  </p>
                </Prose>
              </DocSection>

              <DocSection title="Where state lives">
                <CodeBlock lang="hcl" title="environments/dev/backend.tf" code={backend} />
                <Prose>
                  <p>
                    State is in an S3 bucket, with a DynamoDB table for locking. The lock stops two applies running at
                    once and corrupting the state. <code>encrypt = true</code> matters because state files hold whatever
                    Terraform knows, including database passwords.
                  </p>
                </Prose>
              </DocSection>

              <DocSection title="Making a change">
                <Prose>
                  <ol>
                    <li>
                      Change the module or the variables in <code>environments/dev</code>, on a branch.
                    </li>
                    <li>
                      Run <code>make plan</code> and read what it will add, change or destroy.
                    </li>
                    <li>
                      If the plan matches what you meant, run <code>make apply</code>.
                    </li>
                  </ol>
                  <p>
                    A second environment is a second folder under <code>environments/</code> with its own variables. It
                    reuses the same modules; it is not a copy of them.
                  </p>
                </Prose>
              </DocSection>

              <DocSection title="Why it is built this way">
                <dl className="border-t border-border">
                  {project.decisions.map((d) => (
                    <div key={d.title} className="border-b border-border py-4">
                      <dt className="font-medium text-text-primary">{d.title}</dt>
                      <dd className="mt-1 max-w-[68ch] text-text-secondary text-pretty">{d.body}</dd>
                    </div>
                  ))}
                </dl>
                {project.snippet && (
                  <>
                    <CodeBlock code={project.snippet.code} lang={project.snippet.lang} title={project.snippet.title} />
                    <p className="-mt-2 text-sm text-text-tertiary">{project.snippet.caption}</p>
                  </>
                )}
              </DocSection>

              <DocSection title="Destroy">
                <CodeBlock lang="bash" code={destroy} />
                <Prose>
                  <p>{project.steps[4].body}</p>
                </Prose>
              </DocSection>

              <DocSection title="Known gaps before production">
                <Prose>
                  <ul>
                    <li>
                      <strong>Remove the SSH rule.</strong> The application group allows port 22 from one admin IP.
                      Session Manager gives shell access with no open port and no key pair to manage.
                    </li>
                    <li>
                      <strong>Terminate HTTPS at the load balancer.</strong> The load balancer group already allows 443.
                      It needs a certificate from ACM, an HTTPS listener and a redirect from port 80.
                    </li>
                    <li>
                      <strong>Keep the database password out of Terraform variables.</strong> Let RDS manage it in
                      Secrets Manager, and have the application read it at start-up.
                    </li>
                    <li>
                      <strong>Tighten egress.</strong> Every group allows all outbound traffic. The database has no
                      reason to open connections to the internet.
                    </li>
                    <li>
                      <strong>Run plan in CI.</strong> A pull request should show what will change before anyone applies
                      it.
                    </li>
                  </ul>
                </Prose>
              </DocSection>
            </SampleDocument>
          </div>
        </div>

        <CtaBand
          title="Want these three documents for your own setup?"
          text="Start with the free intro call. The scope comes next, with the final price in it, before you pay anything."
          primary={{ label: "Send a message", href: "/contact" }}
          secondary={{ label: "See the prices", href: "/pricing" }}
        />
      </main>
      <SiteFooter />
      <JsonLd
        data={{
          "@context": "https://schema.org",
          "@type": "WebPage",
          name: title,
          description,
          url: absoluteUrl(path),
          author: personRef,
          about: {
            "@type": "SoftwareSourceCode",
            name: project.title,
            description: project.summary,
            codeRepository: project.repoUrl,
            url: absoluteUrl(projectPath),
            author: personRef,
          },
        }}
      />
    </>
  );
}
