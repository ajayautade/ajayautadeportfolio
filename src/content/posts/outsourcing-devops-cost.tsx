// Written 2026-12-23. The only prices are the site's own, read from src/lib/pricing.ts. No market rates: they vary too much to
// state without a source.
import type { PostMeta } from "@/lib/posts";
import { A, Callout, DataTable, H2, Prose, type Heading } from "@/components/blog/Prose";
import { formatRupees, formatUsd, priceItems, supportPlan } from "@/lib/pricing";
import { legal } from "@/lib/legal";

const item = (id: string) => {
  const found = priceItems.find((p) => p.id === id);
  if (!found) throw new Error(`Unknown price item: ${id}`);
  return found;
};
const usd = (id: string) => formatUsd(item(id).amount);
const inr = (id: string) => formatRupees(item(id).amountInr ?? 0);

export const meta: PostMeta = {
  slug: "outsourcing-devops-cost",
  title: "Outsourcing DevOps: what it costs, what to hand over and what to keep",
  seoTitle: "Outsourcing DevOps: Cost, Models and What to Keep",
  description:
    "How much it costs to outsource DevOps depends on the model. Projects, monthly support and managed services compared, plus what to keep and what to ask for.",
  date: "2026-12-23",
  tags: ["Hiring", "Cost", "Checklist"],
  readingMinutes: 7,
  service: "ci-cd-automation",
  cta: "Thinking about handing over some of your infrastructure work? Tell me what takes your team's time today, and I will say which part I would outsource first, even if it is not to me.",
  summary: `The cost of outsourcing DevOps depends on what you buy: a finished project, a number of hours each month, or someone who answers alerts at night. With me, projects start from ${usd("infrastructure-review")} and monthly support from ${formatUsd(supportPlan.amount)}. Outsource work with a clear end first. Keep the accounts, the code and the decisions in your own hands.`,
  faqs: [
    {
      q: "How much does it cost to outsource DevOps?",
      a: "It depends on the model more than on the provider. A defined project has one price, monthly support is priced by agreed hours, and round-the-clock cover costs the most because several people share it. My own starting prices for projects and monthly support are in the table in this article.",
    },
    {
      q: "What should a startup outsource first?",
      a: "Something with a clear end that your developers feel every week, such as a deployment pipeline or a tested backup. It shows quickly whether the provider is any good, and you own the result whatever you decide next.",
    },
    {
      q: "Is it safe to give an outside engineer access to production?",
      a: "It can be, with a separate named role, only the permissions the work needs, multi-factor sign-in, and logging. Never share a root account or a colleague's login. You should be able to remove the access in one step.",
    },
    {
      q: "Is outsourcing DevOps cheaper than hiring?",
      a: "For occasional work, usually, because you pay only for that work. If there is something to do every week and it is close to your product, an employee is often better value and keeps the knowledge in the team.",
    },
  ],
};

export const headings: Heading[] = [
  { id: "what-you-buy", title: "What you are really buying" },
  { id: "what-it-costs", title: "What it costs with me" },
  { id: "hidden-costs", title: "The costs that are not in the quote" },
  { id: "hand-over", title: "What to hand over" },
  { id: "keep", title: "What to keep" },
  { id: "comparable-quotes", title: "How to get quotes you can compare" },
  { id: "leaving", title: "Make it easy to leave" },
  { id: "when-not", title: "When not to outsource" },
];

export default function Article() {
  return (
    <Prose>
      <p>
        &ldquo;How much does it cost to outsource DevOps?&rdquo; is hard to answer because the question covers very
        different things. A pipeline built once, a few hours of help each month, and a phone that somebody answers at three
        in the morning are all sold under the same name. Their prices have little to do with each other.
      </p>
      <p>
        I sell some of this work, so I am not neutral. That is also why I can be specific: the prices below are mine and
        public, and the advice about what not to hand over applies to me as well.
      </p>

      <H2 id="what-you-buy">What you are really buying</H2>
      <DataTable
        caption="Four ways to outsource DevOps work"
        head={["Model", "You get", "Priced by", "Fits when"]}
        rows={[
          ["Project", "One finished thing: a pipeline, a cluster, a migration", "A fixed price for a written scope", "You can describe what done looks like"],
          ["Monthly support", "Agreed hours for upgrades, fixes and small changes", "Hours per month", "The setup exists and needs regular care"],
          ["Managed service", "Someone responsible for keeping it running, often day and night", "A monthly fee, by size and response time", "Downtime costs you more than the fee"],
          ["Extra engineer", "A person who joins your team for some months", "Day or month rate", "You have a backlog and someone to direct the work"],
        ]}
      />
      <p>
        The expensive mistake is to buy the wrong row. A company that needs one pipeline signs a twelve-month managed
        contract. A company that needs someone at night hires a freelancer, who sleeps. Decide which row you need before you
        compare prices.
      </p>

      <H2 id="what-it-costs">What it costs with me</H2>
      <p>
        I do projects and monthly support. I am one person, so I do not sell round-the-clock cover. These are starting
        prices; the final figure is fixed in a written scope before you pay.
      </p>
      <DataTable
        caption="Starting prices for outsourced DevOps work, in US dollars and rupees"
        head={["Work", "From", "In India, from"]}
        rows={[
          ["Infrastructure and cost review", usd("infrastructure-review"), inr("infrastructure-review")],
          ["CI/CD pipeline for one repository", usd("ci-cd-pipeline"), inr("ci-cd-pipeline")],
          ["Monitoring for one application", usd("monitoring-stack"), inr("monitoring-stack")],
          ["One service on Kubernetes", usd("containerise-and-deploy"), inr("containerise-and-deploy")],
          ["AWS foundation in Terraform", usd("aws-foundation"), inr("aws-foundation")],
          ["Monthly support", `${formatUsd(supportPlan.amount)} a month`, `${formatRupees(supportPlan.amountInr)} a month`],
        ]}
      />
      <p>
        Projects are paid {legal.advancePercent}% in advance and {100 - legal.advancePercent}% at handover. The{" "}
        <A href="/pricing">pricing page</A> says what each one covers, and{" "}
        <A href="/blog/freelance-devops-engineer-cost">what a freelance DevOps engineer costs</A> explains how the scope is
        written. For companies in India, there is a separate page on{" "}
        <A href="/hire/devops-engineer-india">hiring a DevOps engineer in India</A>, with rupee prices and UPI. I have left out
        market averages on purpose. Rates differ so much by country, experience and
        responsibility that an average would tell you nothing about your own quote.
      </p>

      <H2 id="hidden-costs">The costs that are not in the quote</H2>
      <p>Whoever you choose, add these to the price:</p>
      <ul>
        <li>
          <strong>Your cloud bill.</strong> The work runs in your account and you pay the provider. Ask for an estimate of the
          monthly cost of what will be built. The <A href="/tools/aws-cost-estimator">AWS cost calculator</A> helps you check
          it.
        </li>
        <li>
          <strong>Your team&rsquo;s time.</strong> Someone has to explain the system, answer questions, review changes and take
          part in the handover. If nobody has that time, the project stalls whatever you pay.
        </li>
        <li>
          <strong>Tools.</strong> Some providers bring their own monitoring or deployment platform. Ask who pays for the
          licences, and what happens to them when the contract ends.
        </li>
        <li>
          <strong>Changing provider.</strong> If the documentation is thin, the next person starts by working out what the last
          one did.
        </li>
      </ul>

      <H2 id="hand-over">What to hand over</H2>
      <p>Good first candidates have a clear end and little company knowledge in them:</p>
      <ul>
        <li>
          A <A href="/services/ci-cd-automation">deployment pipeline</A> with a rollback you have seen working.
        </li>
        <li>Moving hand-made cloud resources into Terraform.</li>
        <li>Backups, together with a restore test.</li>
        <li>Metrics and a small set of alerts.</li>
        <li>An upgrade that keeps being postponed, such as a Kubernetes version.</li>
        <li>A review of cost and access by someone who did not build the system.</li>
      </ul>
      <p>
        If you are not sure where the gaps are, the free{" "}
        <A href="/tools/infrastructure-checkup">infrastructure checkup</A> lists them in the order I would fix them.
      </p>

      <H2 id="keep">What to keep</H2>
      <ul>
        <li>
          <strong>Ownership of every account.</strong> The cloud account, the domain, the Git organisation and the payment method
          belong to your company, with an email address your company controls. The provider gets access to them, never the other
          way round.
        </li>
        <li>
          <strong>The root sign-in and the last admin role.</strong> Kept by someone in the company, with multi-factor
          sign-in.
        </li>
        <li>
          <strong>Decisions about risk.</strong> How much downtime is acceptable, how long you keep backups and who may see
          customer data are business questions. An outside engineer can explain the options but should not choose for you.
        </li>
        <li>
          <strong>The final yes to production.</strong> At least until you trust the pipeline, someone on your side approves
          what goes live.
        </li>
        <li>
          <strong>Basic understanding.</strong> One person in the team should be able to deploy, roll back and read the
          dashboards. If nobody can, you have moved the problem out of sight.
        </li>
      </ul>

      <H2 id="comparable-quotes">How to get quotes you can compare</H2>
      <p>
        Vague requests get vague quotes. Send every provider the same page, with what you run today, what should be different at
        the end, what is out of scope, and when you need it. Then ask each one the same questions:
      </p>
      <ol>
        <li>Who exactly will do the work, and can I speak to them now?</li>
        <li>What will I have at the end that I can check for myself?</li>
        <li>Where will the code live, and who owns it?</li>
        <li>What access do you need, and for how long?</li>
        <li>What happens if the work takes longer than you expected?</li>
        <li>What will the result cost to run each month?</li>
        <li>What does the handover include?</li>
        <li>Can you show me something similar that you built?</li>
      </ol>
      <p>
        The fifth question tells you who carries the risk. The last one matters most when a provider is new to you. I answer it
        with <A href="/projects">public projects and their source code</A>, because they are something you can read without
        taking my word for it.
      </p>
      <Callout title="Compare the scope, then the price">
        <p>
          When one quote is half of another, look for what is missing before you celebrate. It is usually the rollback, the
          documentation or the handover.
        </p>
      </Callout>

      <H2 id="leaving">Make it easy to leave</H2>
      <p>Agree on the end at the beginning. Before you sign, make sure you can say yes to these:</p>
      <ul>
        <li>All code is in our repositories from the first day, not delivered at the end.</li>
        <li>All resources are in our accounts.</li>
        <li>The provider uses its own named role, which we can delete in one step.</li>
        <li>Nothing depends on the provider&rsquo;s own servers, keys or licences.</li>
        <li>There is a README that explains how to deploy, roll back and rebuild.</li>
        <li>The notice period is written down.</li>
      </ul>
      <p>
        A provider who is good at the work has no reason to object. Here is{" "}
        <A href="/sample-deliverables">what a scope, a review and a handover document look like</A> when I write them.
      </p>

      <H2 id="when-not">When not to outsource</H2>
      <ul>
        <li>
          <strong>There is work every week, and it is close to your product.</strong> Hire someone. The knowledge is worth more
          inside.
        </li>
        <li>
          <strong>You cannot describe the problem yet.</strong> Buy a short review, not a project.
        </li>
        <li>
          <strong>The real problem is in the application.</strong> No pipeline fixes tests that nobody trusts.
        </li>
        <li>
          <strong>A simpler platform would remove the work.</strong> If a hosted platform runs your application well, you may not
          need DevOps help at all.
        </li>
      </ul>
      <p>
        If you are choosing between a freelancer, an employee and an agency, there is a short comparison on the page about{" "}
        <A href="/hire/devops-engineer">hiring a freelance DevOps engineer</A>. And if you are not sure which kind of engineer
        the job needs, read{" "}
        <A href="/blog/devops-vs-cloud-vs-platform-engineer-vs-sre">DevOps, cloud, platform engineer or SRE</A>.
      </p>
    </Prose>
  );
}
