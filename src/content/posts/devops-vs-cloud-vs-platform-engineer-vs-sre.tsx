// Sources checked on 2026-12-23: Google's SRE book (introduction) and SRE workbook (How SRE relates to DevOps), DORA's
// platform engineering capability page (updated 2026-01-12), the CNCF platforms white paper, and AWS's "What is DevOps?".
import type { PostMeta } from "@/lib/posts";
import { A, Callout, DataTable, H2, H3, Prose, type Heading } from "@/components/blog/Prose";

export const meta: PostMeta = {
  slug: "devops-vs-cloud-vs-platform-engineer-vs-sre",
  title: "DevOps, cloud, platform engineer or SRE: which one do you need to hire?",
  seoTitle: "DevOps vs Cloud vs Platform Engineer vs SRE",
  description:
    "What a DevOps engineer, cloud engineer, platform engineer and SRE each do, where they overlap, and how to pick the right one from the problem you have.",
  date: "2026-12-23",
  tags: ["Hiring", "Comparison", "Kubernetes"],
  readingMinutes: 7,
  service: "ci-cd-automation",
  cta: "Not sure which title your problem belongs to? Describe the problem on a free call, and I will tell you what kind of engineer I would look for.",
  summary:
    "Start from the problem, not the title. If releases are slow or risky, look for a DevOps engineer. If the cloud account, its security or its bill is the problem, a cloud engineer. If several teams keep solving the same deployment problems, a platform engineer. If a system that matters keeps failing, an SRE. In a small company one person often covers the first two.",
  faqs: [
    {
      q: "What is the difference between a DevOps engineer and a cloud engineer?",
      a: "A DevOps engineer works on how software gets from a commit to production: pipelines, tests, releases and rollback. A cloud engineer works on what it runs on: networks, compute, storage, permissions and cost. Many people do both, especially in small companies.",
    },
    {
      q: "Is a platform engineer the same as a DevOps engineer?",
      a: "They use similar tools for different customers. A DevOps engineer usually helps one product ship. A platform engineer builds shared, self-service tools that let many teams ship without asking for help.",
    },
    {
      q: "What does an SRE do that a DevOps engineer doesn't?",
      a: "A site reliability engineer is responsible for how reliable a running service is, measured against a target. That includes on-call work, incident reviews and capacity. At Google, SREs may spend at most 50% of their time on operational work, and the rest on engineering.",
    },
    {
      q: "Which one should a startup hire first?",
      a: "Usually someone who can do DevOps and cloud work: one good pipeline and one well-organised cloud account solve most early problems. A platform team or a dedicated SRE makes sense later, when there are several teams or strict uptime promises.",
    },
  ],
};

export const headings: Heading[] = [
  { id: "short-version", title: "The short version" },
  { id: "devops-engineer", title: "DevOps engineer" },
  { id: "cloud-engineer", title: "Cloud engineer" },
  { id: "platform-engineer", title: "Platform engineer" },
  { id: "sre", title: "Site reliability engineer" },
  { id: "start-from-the-problem", title: "Start from the problem" },
  { id: "job-post", title: "Writing the job post" },
  { id: "interview", title: "Questions that show the difference" },
];

export default function Article() {
  return (
    <Prose>
      <p>
        Four job titles, one list of tools. Adverts for DevOps, cloud, platform and site reliability engineers all ask for
        Kubernetes, Terraform, AWS and CI/CD, so it is easy to conclude that they are the same job. They are not, and hiring the
        wrong one is an expensive way to find out. The tools overlap. What each person is responsible for does not.
      </p>

      <H2 id="short-version">The short version</H2>
      <DataTable
        caption="DevOps engineer, cloud engineer, platform engineer and SRE compared"
        head={["Role", "Responsible for", "Works for", "Done well, you notice"]}
        rows={[
          ["DevOps engineer", "The path from a commit to production", "One product or a few", "Releases are routine"],
          ["Cloud engineer", "What everything runs on", "The company's cloud accounts", "The account is safe, and the bill makes sense"],
          ["Platform engineer", "Shared tools for developers", "Many internal teams", "Teams ship without asking for help"],
          ["SRE", "The reliability of running services", "Users, through a measured target", "Fewer incidents, and shorter ones"],
        ]}
      />
      <p>
        Titles are used loosely. A &ldquo;DevOps engineer&rdquo; at one company does exactly what another calls platform
        engineering. Use the second column to find out what is meant.
      </p>

      <H2 id="devops-engineer">DevOps engineer</H2>
      <p>
        DevOps began as a way of working and not as a job. AWS&rsquo;s{" "}
        <A href="https://aws.amazon.com/devops/what-is-devops/">introduction to DevOps</A> describes a mix of culture, practices
        and tools that helps an organisation deliver faster, and lists practices such as continuous integration, continuous
        delivery and infrastructure as code. Google&rsquo;s SRE workbook goes further and{" "}
        <A href="https://sre.google/workbook/how-sre-relates/">calls the job title a misnomer</A>: hiring people with that name
        changes little if the rest of the company works as before.
      </p>
      <p>
        The title stuck anyway, and in practice it means someone who builds and looks after the delivery process: pipelines,
        container images, deployments, rollback, and enough monitoring to know whether a release worked. The warning still
        applies. If developers throw their code over a wall to the DevOps engineer, you have renamed the operations team.
      </p>

      <H2 id="cloud-engineer">Cloud engineer</H2>
      <p>
        A cloud engineer works on the foundation: accounts, networks, compute, storage, permissions, backups and cost. The work
        is close to one provider, because the details of AWS IAM or VPC routing do not carry over to Azure. Look for real depth in
        the cloud you use.
      </p>
      <p>
        This is the person to call when the account was built by clicking, when an audit asks who can read the customer database,
        or when the bill has doubled and nobody can explain it. The first pieces of work are usually a review, then moving what
        exists into Terraform.
      </p>

      <H2 id="platform-engineer">Platform engineer</H2>
      <p>
        A platform engineer&rsquo;s customers are the developers in the same company.{" "}
        <A href="https://dora.dev/capabilities/platform-engineering/">DORA</A>, the research group behind the well-known delivery
        metrics, describes the result as an internal product with self-service &ldquo;golden paths&rdquo;. The{" "}
        <A href="https://tag-app-delivery.cncf.io/whitepapers/platforms/">CNCF white paper on platforms</A> lists similar
        attributes, including self-service, good documentation and secure defaults, and advises a thin layer over existing
        services instead of building everything yourself.
      </p>
      <p>
        DORA also names the way it usually fails: the platform team turns into a ticket desk that creates infrastructure on
        request. If developers still have to ask, it is not a platform yet. For one or two teams a shared pipeline template and a
        good README do the same job.
      </p>

      <H2 id="sre">Site reliability engineer</H2>
      <p>
        Site reliability engineering comes from Google, whose{" "}
        <A href="https://sre.google/sre-book/introduction/">SRE book</A> describes it as what you get when software engineers
        design an operations team. Two ideas from it separate an SRE from the other three:
      </p>
      <ul>
        <li>
          <strong>An error budget.</strong> The business sets an availability target below 100%. The difference is a budget for
          failure. While some is left, teams can release quickly. When it is spent, reliability work comes first. The{" "}
          <A href="/tools/uptime-error-budget-calculator">error budget calculator</A> turns a target into minutes.
        </li>
        <li>
          <strong>A limit on manual work.</strong> Google caps operational work such as tickets and on-call at 50% of an SRE&rsquo;s
          time. The rest goes into engineering that removes that work.
        </li>
      </ul>
      <p>
        Without a target and that limit, &ldquo;SRE&rdquo; is often a new name for on-call support. It makes most sense when
        downtime has a clear price and there is enough traffic to measure.
      </p>

      <H2 id="start-from-the-problem">Start from the problem</H2>
      <p>Find the sentence that sounds most like your company:</p>
      <DataTable
        caption="Which engineer fits which problem"
        head={["What you say", "Look for", "First piece of work"]}
        rows={[
          ["Releasing is slow, manual or frightening", "DevOps engineer", "One pipeline, with a tested rollback"],
          ["We don't know what is in our AWS account", "Cloud engineer", "A read-only review, then Terraform"],
          ["The cloud bill keeps growing", "Cloud engineer", "A cost review, largest lines first"],
          ["Every team deploys in a different way", "Platform engineer", "One shared path for an ordinary service"],
          ["Developers wait days for a database or an environment", "Platform engineer", "Self-service modules with safe defaults"],
          ["We have promised uptime and keep missing it", "SRE", "A target, measurements and incident reviews"],
          ["All of the above, and we are eight people", "One generalist", "The pipeline and the account, in that order"],
        ]}
      />
      <p>
        The last row is the most common one. In a small company you do not need four roles. You need one person who can do the first
        two and is honest about the others.
      </p>
      <Callout title="Order matters">
        <p>
          A platform built on a messy cloud account makes the mess easier to repeat. An SRE without a working pipeline spends the
          day on failed releases. Fix delivery and the foundation first.
        </p>
      </Callout>

      <H2 id="job-post">Writing the job post</H2>
      <p>Applicants cannot tell from a list of twenty tools what you need. These four lines help more:</p>
      <ol>
        <li>
          <strong>The problem, in one sentence.</strong> &ldquo;Releases take a day and one person knows how.&rdquo;
        </li>
        <li>
          <strong>What should be true in six months.</strong> &ldquo;Any developer can deploy, and roll back, before lunch.&rdquo;
        </li>
        <li>
          <strong>What exists today.</strong> The cloud, the size of the team, the number of services, and what is on fire.
        </li>
        <li>
          <strong>On-call, yes or no.</strong> How often, and what is paid for it. Good candidates will ask anyway.
        </li>
      </ol>
      <p>
        Then list only the tools that are already in place and will stay. Someone who understands networks, Linux and one cloud
        well will learn your CI system in a week.
      </p>

      <H2 id="interview">Questions that show the difference</H2>
      <p>One question for each role. The answer shows quickly whether someone has thought about that kind of work:</p>
      <H3>For a DevOps engineer</H3>
      <p>
        &ldquo;A deploy went out ten minutes ago and errors are rising. What happens next?&rdquo; Listen for a rollback that is
        already prepared, before any debugging.
      </p>
      <H3>For a cloud engineer</H3>
      <p>
        &ldquo;You get read-only access to our account for one day. What do you look at first?&rdquo; Listen for access and public
        exposure before cost, and for reasons.
      </p>
      <H3>For a platform engineer</H3>
      <p>
        &ldquo;You built a deployment template and two teams refuse to use it. What do you do?&rdquo; Listen for curiosity about the
        two teams. Someone who wants to make it mandatory has skipped a step.
      </p>
      <H3>For an SRE</H3>
      <p>
        &ldquo;The business asks for 100% uptime. What do you answer?&rdquo; Listen for a conversation about what each extra nine
        costs, and what users would notice.
      </p>
      <p>
        If you already know which one you need, I have written down how I work as a{" "}
        <A href="/hire/devops-engineer">freelance DevOps engineer</A>, a <A href="/hire/cloud-engineer">cloud engineer</A> and a{" "}
        <A href="/hire/platform-engineer">platform engineer</A>, including when I am the wrong choice. If you are thinking about
        handing the work to someone outside the company, read{" "}
        <A href="/blog/outsourcing-devops-cost">what to outsource and what to keep</A> first.
      </p>
    </Prose>
  );
}
