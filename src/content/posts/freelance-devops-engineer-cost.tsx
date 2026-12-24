// DRAFT: written for review on 2026-11-30; check every claim before publishing.
import type { PostMeta } from "@/lib/posts";
import { A, Callout, DataTable, H2, Prose, type Heading } from "@/components/blog/Prose";
import { formatUsd, priceItems, priceLabel } from "@/lib/pricing";
import { legal } from "@/lib/legal";
import { process } from "@/lib/services";

const projects = priceItems.filter((item) => item.from);
const lowestProject = formatUsd(Math.min(...projects.map((item) => item.amount)));
const highestProject = formatUsd(Math.max(...projects.map((item) => item.amount)));
const advance = legal.advancePercent;
const atHandover = 100 - legal.advancePercent;
const session = priceItems.find((item) => item.id === "consultation");
const review = priceItems.find((item) => item.id === "infrastructure-review");

export const meta: PostMeta = {
  slug: "freelance-devops-engineer-cost",
  title: "What hiring a freelance DevOps engineer costs, and what you get",
  seoTitle: "What a freelance DevOps engineer costs",
  description:
    "How a fixed-scope DevOps project works from first call to handover: the cost, what a scope contains, what you own at the end, and red flags when hiring.",
  date: "2026-11-27",
  updated: "2026-12-23",
  tags: ["Hiring", "Cost", "AWS"],
  readingMinutes: 6,
  service: "cloud-optimization-reliability",
  cta: "Have a piece of infrastructure work you want done but are not sure how to scope it? Tell me what you run, and I will send a written scope with a fixed price before you pay anything.",
  summary: `My fixed-scope projects have starting prices from ${lowestProject} to ${highestProject} depending on the work, with the final price set in a written scope before you pay anything, then paid ${advance}% in advance and ${atHandover}% at handover. You should end up owning everything: the code in your repositories, the resources in your cloud account, and notes your team can work from.`,
};

export const headings: Heading[] = [
  { id: "two-ways-to-pay", title: "Hourly or fixed scope" },
  { id: "what-it-costs", title: "What it costs with me" },
  { id: "how-it-works", title: "How a project runs" },
  { id: "the-scope", title: "What a written scope should contain" },
  { id: "what-you-own", title: "What you should own at the end" },
  { id: "red-flags", title: "Red flags when hiring anyone" },
  { id: "where-to-start", title: "Where to start" },
];

export default function Article() {
  return (
    <Prose>
      <p>
        If you run a small product team, at some point the infrastructure work outgrows the time anyone has for it.
        The pipeline is a script on one laptop, the AWS account was set up by someone who has since left, or the
        bill keeps growing and nobody can say why. Hiring a full-time DevOps engineer may be more than the problem
        needs. A freelancer for a defined piece of work often is not.
      </p>
      <p>
        This article explains how I price and run that kind of work, so you can compare it with anyone else you are
        talking to. Most of it applies whoever you hire. If you are still deciding between a freelancer, an employee
        and an agency, that comparison is on the page about{" "}
        <A href="/hire/devops-engineer">hiring a freelance DevOps engineer</A>. For what to hand over and what to keep,
        see <A href="/blog/outsourcing-devops-cost">outsourcing DevOps</A>.
      </p>

      <H2 id="two-ways-to-pay">Hourly or fixed scope</H2>
      <p>Freelancers usually charge in one of two ways.</p>
      <ul>
        <li>
          <strong>By the hour or day.</strong> Flexible, and fair when nobody knows yet what the work involves. The
          risk sits with you: if the job takes twice as long, you pay twice as much.
        </li>
        <li>
          <strong>A fixed price for a written scope.</strong> The work is described up front, the price is agreed,
          and it does not change. The risk sits with the freelancer, which is why the scope has to be specific.
        </li>
      </ul>
      <p>
        I work on fixed scopes. For a team with a budget to plan, knowing the number before work starts matters more
        than flexibility. When the work genuinely cannot be scoped yet, I suggest a short paid review first, so the
        scope can be written from what is actually there.
      </p>

      <H2 id="what-it-costs">What it costs with me</H2>
      <p>
        These are the prices on my <A href="/pricing">pricing page</A>. &ldquo;From&rdquo; prices are the starting
        point for the scope described; the final amount is set in the written scope.
      </p>
      <DataTable
        caption="Published prices, in US dollars"
        head={["What", "Price", "Covers"]}
        rows={priceItems.map((item) => [item.title, priceLabel(item), item.covers])}
      />
      <p>
        The intro call is free and comes with no obligation. A working session
        {session ? ` (${priceLabel(session)})` : ""} is for one specific problem, when you want a second opinion
        rather than a project. A project is paid {advance}% in advance, once you have accepted the scope, and{" "}
        {atHandover}% at handover. The <A href="/refund-policy">refund policy</A> and <A href="/terms">terms</A>{" "}
        cover what happens if you cancel. Clients in India pay in rupees; those prices are on the page for a{" "}
        <A href="/hire/devops-engineer-india">freelance DevOps engineer in India</A>.
      </p>
      <Callout title="What the price does not include">
        <p>
          Your cloud bill. Everything I build runs in your account and is billed to you by AWS or whoever your
          provider is. A good scope says roughly what the new resources will cost to run, and the{" "}
          <A href="/tools/aws-cost-estimator">EC2 pricing calculator</A> can help you check.
        </p>
      </Callout>

      <H2 id="how-it-works">How a project runs</H2>
      <p>Every project I take on follows the same four steps:</p>
      <ol>
        {process.map((step) => (
          <li key={step.title}>
            <strong>{step.title}.</strong> {step.text}
          </li>
        ))}
      </ol>
      <p>
        The third step matters more than it looks. Working in your repositories and your account means you can see
        progress as it happens, ask questions on a pull request, and stop at any point with everything done so far
        already in your hands.
      </p>

      <H2 id="the-scope">What a written scope should contain</H2>
      <p>
        Whoever you hire, ask for the scope in writing before you pay. Mine is short, but it always answers these:
      </p>
      <ul>
        <li>
          <strong>What will be done</strong>, in terms you can check at the end. &ldquo;A pipeline that runs tests
          and deploys the main branch to staging&rdquo; can be checked. &ldquo;Improve CI/CD&rdquo; cannot.
        </li>
        <li>
          <strong>What is out of scope.</strong> This prevents most disagreements before they start.
        </li>
        <li>
          <strong>What is needed from you</strong>: access, a contact who can answer questions, decisions by a
          certain point.
        </li>
        <li>
          <strong>What you get at the end</strong>: the code, where it lives, the documentation and the handover.
        </li>
        <li>
          <strong>The price and the expected dates</strong>, and what happens if something outside the scope comes
          up. With me, anything extra is quoted separately before it starts.
        </li>
      </ul>

      <H2 id="what-you-own">What you should own at the end</H2>
      <p>Everything. Specifically:</p>
      <ul>
        <li>The infrastructure code, pipeline configuration and scripts, in Git repositories in your organisation.</li>
        <li>The cloud resources, in your account, created under roles you control.</li>
        <li>
          Documentation your team can follow without the person who wrote it: how to deploy, how to roll back, how
          to change and how to tear down.
        </li>
        <li>
          Access that can be removed. When the work ends, you should be able to revoke the freelancer&rsquo;s access
          without anything breaking, because nothing depends on their credentials.
        </li>
      </ul>
      <p>
        If you want to see the kind of documentation I write, my <A href="/projects">public projects</A> link to their
        repositories and READMEs.
      </p>

      <H2 id="red-flags">Red flags when hiring anyone</H2>
      <ul>
        <li>
          <strong>Promising a saving or an uptime figure before looking.</strong> Those depend on your application
          and traffic. Anyone quoting a number before seeing your setup is guessing.
        </li>
        <li>
          <strong>Asking for root credentials or a shared access key.</strong> Ask for a role with the permissions
          the work needs, ideally read-only to start, and one you can revoke.
        </li>
        <li>
          <strong>Building in their own account or repository</strong> and promising to &ldquo;transfer it
          later&rdquo;.
        </li>
        <li>
          <strong>No written scope</strong>, or a scope with no way to tell when the work is finished.
        </li>
        <li>
          <strong>No handover.</strong> If only the person who built it can change it, you have hired a dependency,
          not a fix.
        </li>
        <li>
          <strong>Changing production before understanding it.</strong> The first step on any existing setup should
          be looking, not changing.
        </li>
      </ul>

      <H2 id="where-to-start">Where to start</H2>
      <p>
        If you are not sure what the work is yet, a review is usually the cheapest way to find out. Mine
        {review ? ` (${priceLabel(review).toLowerCase()})` : ""} is read-only and ends with a written list of findings
        ordered by impact and effort, which you can act on yourself or turn into a scope. The free{" "}
        <A href="/tools/infrastructure-checkup">infrastructure checkup</A> asks twelve yes-or-no questions about
        backups, releases, access, monitoring and cost, and lists the gaps in the order I would fix them.
      </p>
      <p>
        If you already know what you need, the <A href="/contact">contact page</A> is the place to start. Tell me what
        you run and what is bothering you, and I will reply with questions or a scope.
      </p>
    </Prose>
  );
}
