// DRAFT: written for review on 2026-11-30; check every claim before publishing.
import type { PostMeta } from "@/lib/posts";
import { A, Callout, DataTable, H2, Prose, type Heading } from "@/components/blog/Prose";
import { HOURS_PER_MONTH, PRICES_AS_OF, formatUsd as formatAws, unitPrices } from "@/lib/aws-cost";

const { eksStandard, eksExtended } = unitPrices["us-east-1"];
const eksHourly = formatAws(eksStandard);
const eksMonthly = formatAws(eksStandard * HOURS_PER_MONTH);
const eksExtendedHourly = formatAws(eksExtended);
const eksExtendedMonthly = formatAws(eksExtended * HOURS_PER_MONTH);
const pricesAsOf = new Date(`${PRICES_AS_OF}T00:00:00Z`).toLocaleDateString("en-GB", {
  day: "numeric",
  month: "long",
  year: "numeric",
  timeZone: "UTC",
});

export const meta: PostMeta = {
  slug: "ecs-or-eks-small-team",
  title: "ECS or EKS for a small team: operations, cost and skills",
  description:
    "Amazon ECS and EKS both run containers on AWS. How they differ in operations, cost and the skills your team needs, and when I would pick each.",
  date: "2026-11-26",
  updated: "2026-12-23",
  tags: ["AWS", "ECS", "EKS", "Kubernetes", "Comparison"],
  readingMinutes: 6,
  service: "aws-cloud-infrastructure",
  cta: "Choosing where to run containers on AWS? I can look at what you run, recommend ECS or EKS, and build it in Terraform in a repository you own.",
  summary: `For a small team on AWS I would start with ECS on Fargate: there is no cluster version to upgrade and no control plane fee. EKS charges ${eksHourly} an hour per cluster, ${eksMonthly} a month before any nodes, and earns that when you need Kubernetes itself: its tools, Helm charts, or a platform that moves between clouds.`,
};

export const headings: Heading[] = [
  { id: "short-answer", title: "The short answer" },
  { id: "the-difference", title: "What actually differs" },
  { id: "operations", title: "Day-to-day operations" },
  { id: "cost", title: "Cost structure" },
  { id: "skills", title: "Skills your team needs" },
  { id: "when-ecs", title: "When ECS fits" },
  { id: "when-eks", title: "When EKS fits" },
  { id: "switching", title: "If you change your mind later" },
];

export default function Article() {
  return (
    <Prose>
      <p>
        Both services run containers on AWS, both can use Fargate so you never see a server, and both sit behind the
        same load balancers. The difference is in what you are signing up to operate. I have built on both: ECS on
        Fargate in my <A href="/projects/end-to-end-cicd-pipeline">end-to-end CI/CD pipeline</A>, and EKS in my{" "}
        <A href="/projects/mlops-sentiment-analyzer">MLOps sentiment analyzer</A> and{" "}
        <A href="/projects/gitops-argocd-deployment">GitOps project</A>. This is how I would choose between them for
        a small team.
      </p>

      <H2 id="short-answer">The short answer</H2>
      <p>
        If you are on AWS, run a few services, and do not have someone whose job includes looking after a cluster,
        use ECS, usually on Fargate. Choose EKS when you need Kubernetes specifically: the tools built for it, a
        team that already knows it, or a platform that has to work the same way outside AWS.
      </p>

      <H2 id="the-difference">What actually differs</H2>
      <DataTable
        caption="Amazon ECS compared with Amazon EKS for a small team"
        head={["", "ECS", "EKS"]}
        rows={[
          ["What it is", "AWS's own container scheduler", "Managed Kubernetes"],
          ["Control plane fee", "None", `${eksHourly} / hour per cluster`],
          ["Version upgrades", "None to plan for", "Kubernetes and add-on upgrades on a schedule"],
          ["Describing a service", "Task definition and service, often in Terraform", "Kubernetes manifests or Helm charts"],
          ["Deploy tooling", "AWS CLI, GitHub Actions, Terraform", "kubectl, Helm, Argo CD and the wider ecosystem"],
          ["Runs outside AWS", "No", "The same manifests run on any Kubernetes"],
          ["What the team must know", "AWS", "AWS and Kubernetes"],
        ]}
      />

      <H2 id="operations">Day-to-day operations</H2>
      <p>
        With <strong>ECS</strong>, the moving parts are a cluster (a name more than a thing), task definitions that
        describe your containers, and services that keep a number of tasks running behind a load balancer. A deploy
        registers a new task definition revision and points the service at it. Rolling updates, health checks and
        automatic rollback on a failed deploy are settings on the service. My{" "}
        <A href="/blog/ecs-fargate-github-actions-terraform">ECS Fargate article</A> shows all of that, including
        the three settings that stop deploys and Terraform from undoing each other.
      </p>
      <p>
        With <strong>EKS</strong>, AWS runs the Kubernetes API for you, and everything else is Kubernetes. You choose
        and maintain the add-ons: an ingress or load balancer controller, DNS, metrics, autoscaling, and whatever
        delivers your releases. Each Kubernetes version has a support window, so the cluster has to be upgraded on
        a schedule, add-ons included. None of this is difficult once it is routine. It is ongoing work that ECS
        simply does not have.
      </p>
      <p>
        What you get for that work is the Kubernetes model: declarative manifests, GitOps with tools like{" "}
        <A href="/blog/gitops-argocd-github-actions-eks">Argo CD</A>, per-environment{" "}
        <A href="/blog/helm-chart-dev-prod-values">Helm values</A>, and a large catalogue of software packaged to
        install on it.
      </p>

      <H2 id="cost">Cost structure</H2>
      <p>
        The compute is billed the same way on both. EC2 instances cost the same whether ECS or EKS schedules work on
        them, and Fargate is billed for the CPU and memory each task or pod requests. Load balancers, NAT gateways,
        public IP addresses and data transfer are the same too. What that adds up to for one service is in{" "}
        <A href="/blog/ecs-fargate-pricing">ECS and Fargate pricing</A>.
      </p>
      <p>
        The difference is the control plane. According to the{" "}
        <A href="https://aws.amazon.com/ecs/pricing/">ECS pricing page</A>, there is no extra charge for ECS itself
        when you run tasks on EC2 or Fargate; you pay for the resources. EKS charges for every cluster:
      </p>
      <DataTable
        caption={`EKS control plane price per cluster, from the AWS Price List as of ${pricesAsOf}`}
        head={["Kubernetes version", "Per hour", "Per month"]}
        rows={[
          ["In standard support", eksHourly, eksMonthly],
          ["In extended support", eksExtendedHourly, eksExtendedMonthly],
        ]}
      />
      <p>
        That fee is fixed whatever the cluster runs, which is why EKS looks expensive for one small service and
        reasonable for many. It is also per cluster, so separate clusters for staging and production pay it twice.
        The extended support row is the one to watch: a cluster left on an old version costs more for doing nothing
        differently. I break a whole small cluster down line by line in{" "}
        <A href="/blog/eks-cluster-cost-per-month">What a small Amazon EKS cluster costs per month</A>, and you can
        price your own with the <A href="/tools/aws-cost-estimator">EKS cost calculator</A>.
      </p>
      <Callout title="The cost that is not on the bill">
        <p>
          For a small team the larger difference is time. Cluster upgrades, add-on updates and debugging the
          Kubernetes layer are hours somebody spends every month on EKS and not on ECS. Count them honestly when you
          compare.
        </p>
      </Callout>

      <H2 id="skills">Skills your team needs</H2>
      <p>
        ECS needs AWS knowledge: IAM roles for tasks, security groups, load balancer target groups, CloudWatch logs.
        Anyone who already works in AWS can learn the rest quickly, because it uses the same concepts.
      </p>
      <p>
        EKS needs all of that plus Kubernetes: pods, deployments, services, ingress, resource requests, probes, RBAC,
        and how Kubernetes permissions map to IAM. It is a widely known skill, which helps with hiring and with
        finding answers. It is also a second system to understand when something breaks.
      </p>

      <H2 id="when-ecs">When ECS fits</H2>
      <ul>
        <li>You run on AWS and expect to stay there.</li>
        <li>You have a handful of services, mostly web applications, APIs and workers.</li>
        <li>Nobody on the team has time to own a Kubernetes cluster.</li>
        <li>You want deploys, scaling and rollback without a platform to maintain.</li>
      </ul>

      <H2 id="when-eks">When EKS fits</H2>
      <ul>
        <li>The team already knows Kubernetes, or you are hiring people who do.</li>
        <li>
          You depend on software that ships as Helm charts or operators, or want GitOps with Argo CD across many
          services.
        </li>
        <li>You need the same platform on more than one cloud or on your own hardware.</li>
        <li>You have enough services that one shared platform is simpler than many separate setups.</li>
        <li>Someone owns the cluster, upgrades included.</li>
      </ul>
      <p>
        If you are not sure whether you need Kubernetes at all, start with{" "}
        <A href="/blog/do-you-need-kubernetes-small-team">Do you need Kubernetes? A checklist for a small team</A>.
      </p>

      <H2 id="switching">If you change your mind later</H2>
      <p>
        The choice is less permanent than it feels, provided the application is containerised properly. A good image
        with a health endpoint and its configuration in environment variables runs on either. What you rewrite when
        you move is the description around it: task definitions on one side, manifests or a Helm chart on the other,
        and the deploy step in your pipeline.
      </p>
      <p>
        That is an argument for starting simple. Moving from ECS to EKS when you have outgrown it is a contained
        project. Running EKS for a year before you needed it is a cost you do not get back. If you want help
        building either, my <A href="/services/aws-cloud-infrastructure">AWS infrastructure</A> service covers the
        network, compute and access around it, defined in Terraform.
      </p>
    </Prose>
  );
}
