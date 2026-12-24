// DRAFT: written for review on 2026-11-30; check every claim before publishing.
import type { PostMeta } from "@/lib/posts";
import { A, Callout, DataTable, H2, Prose, type Heading } from "@/components/blog/Prose";
import { checkupQuestions, priorityLabels } from "@/lib/checkup";

const total = checkupQuestions.length;
const fixFirst = checkupQuestions.filter((q) => q.priority === 1).length;

export const meta: PostMeta = {
  slug: "production-launch-checklist",
  title: "Before your first production launch: a checklist",
  description:
    "What to have before real users arrive: restored backups, a written rollback, separate credentials, alerts that reach a person and a cost alarm.",
  date: "2026-11-28",
  tags: ["Checklist", "Backups", "Monitoring", "AWS"],
  readingMinutes: 6,
  service: "cloud-optimization-reliability",
  cta: "Launching soon and not sure what is missing? I can review your setup read-only and write up the gaps in the order I would fix them.",
  summary: `Before launch, make sure you can restore a backup, roll back a release with written steps, hear about an outage before a customer does, and revoke any one person's access. Those are the ${fixFirst} "fix first" items in my ${total}-question infrastructure checkup; automated deploys, infrastructure as code and a tidy bill can follow soon after.`,
};

export const headings: Heading[] = [
  { id: "why-before", title: "Why before, not after" },
  { id: "backups", title: "Backups, and a restore you have tested" },
  { id: "releases", title: "Releases you can undo" },
  { id: "access", title: "Access you can take away" },
  { id: "monitoring", title: "Monitoring that reaches a person" },
  { id: "infrastructure", title: "Infrastructure you can rebuild" },
  { id: "cost", title: "Cost guardrails" },
  { id: "the-list", title: "The whole list" },
];

export default function Article() {
  return (
    <Prose>
      <p>
        A first launch is the point where mistakes start to cost something. Before it, a lost database is an
        inconvenience. After it, it is your customers&rsquo; data. This checklist is what I would want in place
        before real users arrive, and it is the same ground the free{" "}
        <A href="/tools/infrastructure-checkup">infrastructure checkup</A> covers in {total} yes-or-no questions.
      </p>
      <p>
        It is written for founders and team leads, not only for whoever does the work. Each item is something you
        can ask your team and expect a clear yes or no.
      </p>

      <H2 id="why-before">Why before, not after</H2>
      <p>
        Most of these take hours to set up on a quiet week, and days to set up during an incident. Launch is also the
        last time the system is small enough to change easily. Once traffic arrives, every change has to be made
        carefully on something that is running. Of the {total} items below, I would not launch without the {fixFirst}{" "}
        marked &ldquo;fix first&rdquo;. The rest can follow in the weeks after.
      </p>

      <H2 id="backups">Backups, and a restore you have tested</H2>
      <ul>
        <li>
          <strong>Databases are backed up automatically, to somewhere other than the server they run on.</strong> A
          backup on the same machine is lost along with the machine. On AWS that usually means automated snapshots
          for a managed database, or a scheduled dump copied to S3 for one you run yourself.
        </li>
        <li>
          <strong>Someone has restored a backup recently, to check that it works.</strong> A backup nobody has
          restored is an assumption. Do the first restore now, into a separate database, and write down the steps
          and how long it took.
        </li>
      </ul>
      <p>
        My <A href="/blog/mysql-backup-to-s3-bash-cron">MySQL backup to S3 article</A> walks through a scheduled
        backup with off-site copies, and the{" "}
        <A href="/projects/s3-database-backup-automation">backup automation project</A> is the code behind it.
      </p>

      <H2 id="releases">Releases you can undo</H2>
      <ul>
        <li>
          <strong>A bad release can be rolled back with steps that are written down.</strong> Without a known way
          back, every failed deploy becomes live debugging in production. The steps should work for someone other
          than the person who wrote them.
        </li>
        <li>
          <strong>Tests run automatically on every push</strong>, not only when someone remembers.
        </li>
        <li>
          <strong>Deploys do not depend on someone&rsquo;s laptop.</strong> A pipeline does the same thing every
          time; a person running commands does not.
        </li>
      </ul>
      <p>
        Rollback is easiest when every release is a numbered, immutable artefact: an image tagged with the commit
        it came from, and a deploy that points at it. Going back then means pointing at the previous one. The{" "}
        <A href="/blog/ecs-fargate-github-actions-terraform">ECS Fargate article</A> shows this with task definition
        revisions, and the <A href="/blog/gitops-argocd-github-actions-eks">GitOps article</A> with a Git revert. The{" "}
        <A href="/tools/github-actions-workflow-checker">GitHub Actions workflow checker</A> catches common pipeline
        problems.
      </p>

      <H2 id="access">Access you can take away</H2>
      <ul>
        <li>
          <strong>Each person and each service has its own credentials</strong>, with no shared access keys. A shared
          key cannot be revoked for one person, and nobody can tell who did what.
        </li>
        <li>
          <strong>CI deploys without long-lived access keys stored as secrets.</strong> GitHub Actions can exchange a
          short-lived token with AWS through OIDC instead. I cover the setup in{" "}
          <A href="/blog/github-actions-aws-oidc-terraform">GitHub Actions to AWS without long-lived keys</A>, and
          the <A href="/tools/github-oidc-trust-policy">OIDC trust policy generator</A> writes the AWS side.
        </li>
      </ul>
      <Callout title="A quick test">
        <p>
          Ask: if one person left today, could we remove their access in a few minutes without breaking a deploy?
          If the answer involves rotating a key that several things use, that is the gap.
        </p>
      </Callout>
      <p>
        While you are there, check that the account&rsquo;s root user is not used day to day and has MFA turned on.
        The <A href="/tools/iam-policy-explainer">IAM policy explainer</A> helps when a policy is hard to read.
      </p>

      <H2 id="monitoring">Monitoring that reaches a person</H2>
      <ul>
        <li>
          <strong>An alert would tell you about an outage before a customer does.</strong> At minimum, something
          outside your system checks that the site responds, and tells a person when it does not.
        </li>
        <li>
          <strong>When an alert fires, someone acts on it.</strong> Alerts that fire too often get ignored, including
          the one that matters. Start with a few that always mean something is wrong, and decide who receives them.
        </li>
      </ul>
      <p>
        For a small setup, the{" "}
        <A href="/blog/prometheus-grafana-docker-compose-alerts">Prometheus and Grafana article</A> shows a
        monitoring stack with alert rules stored as code. Managed options such as CloudWatch alarms work just as
        well; what matters is that the alert reaches someone who will act.
      </p>

      <H2 id="infrastructure">Infrastructure you can rebuild</H2>
      <ul>
        <li>
          <strong>The environment could be rebuilt from a repository</strong>, without clicking through a cloud
          console. Resources made by hand are hard to reproduce, review or recover after a mistake.
        </li>
        <li>
          <strong>The application runs the same way on a laptop as in production</strong>, for example in
          containers, so &ldquo;it works on my machine&rdquo; bugs show up before launch rather than after.
        </li>
      </ul>
      <p>
        If your infrastructure was built by hand, you do not need to rewrite it all before launch. Importing the
        main pieces into Terraform is enough to start, and the{" "}
        <A href="/tools/terraform-plan-explainer">Terraform plan explainer</A> makes the changes easier to review.
        My <A href="/blog/aws-3-tier-architecture-terraform">3-tier architecture article</A> shows a whole
        environment defined this way.
      </p>

      <H2 id="cost">Cost guardrails</H2>
      <ul>
        <li>
          <strong>You can say what each large line on your cloud bill is for.</strong> Resources without an owner or
          a reason keep costing money after they stop being useful.
        </li>
        <li>
          <strong>A budget alert is set.</strong> AWS can email you when spending is forecast to pass an amount you
          choose. It takes minutes to set up, and it catches the forgotten test environment or the runaway job
          before the invoice does.
        </li>
        <li>
          <strong>Resources are tagged</strong> by environment and owner, so the bill can be broken down later.
        </li>
      </ul>
      <p>
        A launch often adds resources quickly, and some of them are temporary. The{" "}
        <A href="/blog/eks-cluster-cost-per-month">EKS cost article</A> shows how quickly fixed charges add up on a
        small setup, and the <A href="/tools/aws-cost-estimator">EC2 and EKS cost calculator</A> lets you price your own before
        you create it.
      </p>

      <H2 id="the-list">The whole list</H2>
      <p>
        These are the {total} questions from the checkup, in the order I would fix them. A &ldquo;no&rdquo; or a
        &ldquo;not sure&rdquo; is a gap.
      </p>
      <DataTable
        caption="Pre-launch checklist, from the infrastructure checkup"
        head={["Priority", "Area", "Question"]}
        rows={[...checkupQuestions]
          .sort((a, b) => a.priority - b.priority)
          .map((q) => [priorityLabels[q.priority], q.area, q.question])}
      />
      <p>
        The budget alert and tagging from the cost section are not in the checkup. They take minutes, so I would
        set them up before launch as well. To get your own answers as a prioritised list, run the{" "}
        <A href="/tools/infrastructure-checkup">checkup</A>. If you would rather someone went through the account
        with you, that is what my <A href="/services/cloud-optimization-reliability">review service</A> is for. When the
        gaps are in releases and rollback, a <A href="/hire/devops-engineer">DevOps engineer for one fixed project</A> is
        usually the shortest way to close them.
      </p>
    </Prose>
  );
}
