// DRAFT: written for review on 2026-11-30; check every claim before publishing.
import type { PostMeta } from "@/lib/posts";
import { A, Callout, DataTable, H2, Prose, type Heading } from "@/components/blog/Prose";
import { HOURS_PER_MONTH, formatUsd as formatAws, unitPrices } from "@/lib/aws-cost";

const eksHourly = unitPrices["us-east-1"].eksStandard;
const eksMonthly = formatAws(eksHourly * HOURS_PER_MONTH);

export const meta: PostMeta = {
  slug: "do-you-need-kubernetes-small-team",
  title: "Do you need Kubernetes? A checklist for a small team",
  description:
    "When a small team should run Kubernetes and when not, the simpler options (Docker Compose on a VM, ECS on Fargate, a PaaS) and the signs it is time to move.",
  date: "2026-11-25",
  tags: ["Kubernetes", "Docker", "ECS", "Checklist"],
  readingMinutes: 6,
  service: "docker-kubernetes",
  cta: "Not sure whether your application belongs on Kubernetes yet? I can look at what you run and say which option I would pick, and set it up if you want.",
  summary:
    "Most small teams with one or two services do not need Kubernetes yet: one VM with Docker Compose, ECS on Fargate or a PaaS will run them with less to look after. Kubernetes starts to pay off when you have several services, several people deploying, and someone whose job includes owning the cluster.",
};

export const headings: Heading[] = [
  { id: "short-answer", title: "The short answer" },
  { id: "what-kubernetes-costs", title: "What Kubernetes actually costs you" },
  { id: "alternatives", title: "The simpler options" },
  { id: "checklist", title: "The checklist" },
  { id: "signals", title: "Signs it is time to move" },
  { id: "if-you-do", title: "If you do move, move in steps" },
];

export default function Article() {
  return (
    <Prose>
      <p>
        I like Kubernetes. Many of my projects run on it, from a{" "}
        <A href="/blog/kind-multi-node-kubernetes-argocd">kind cluster on a laptop</A> to the EKS cluster behind my{" "}
        <A href="/projects/mlops-sentiment-analyzer">MLOps sentiment analyzer</A>. That is exactly why I would not
        recommend it to every team that asks. It solves real problems, but they are problems of scale and
        coordination, and a small team may not have them yet.
      </p>
      <p>
        This article is for founders and team leads deciding whether to adopt it. It is not a tutorial. It is the
        set of questions I would ask before you commit.
      </p>

      <H2 id="short-answer">The short answer</H2>
      <p>
        If you run one or two services, deploy a few times a week, and nobody on the team has time to look after a
        cluster, you probably do not need Kubernetes. A single machine with Docker Compose, a managed container
        service like ECS on Fargate, or a platform-as-a-service will run your application with far less to
        maintain.
      </p>
      <p>
        Kubernetes earns its keep when you have several services that need to scale separately, several people
        shipping to production, and someone who owns the platform as part of their job.
      </p>

      <H2 id="what-kubernetes-costs">What Kubernetes actually costs you</H2>
      <p>
        The invoice is the smaller part. On AWS, an EKS cluster costs {formatAws(eksHourly)} an hour for the
        control plane while its Kubernetes version is in standard support, which is {eksMonthly} a month before a
        single node runs. I price a small cluster line by line in{" "}
        <A href="/blog/eks-cluster-cost-per-month">What a small Amazon EKS cluster costs per month</A>, and the{" "}
        <A href="/tools/aws-cost-estimator">EKS cost calculator</A> lets you change the numbers.
      </p>
      <p>The larger cost is attention. A cluster brings its own list of jobs:</p>
      <ul>
        <li>Upgrading the Kubernetes version on a schedule, and the add-ons with it.</li>
        <li>Writing and maintaining manifests or Helm charts for every service.</li>
        <li>Setting resource requests, health probes and autoscaling so the scheduler can do its work.</li>
        <li>Running an ingress controller, certificates, and whatever deploys to the cluster.</li>
        <li>Knowing how to debug a pod that will not start, at the moment it matters.</li>
      </ul>
      <p>
        None of that is hard once someone has done it a few times. All of it is time that is not spent on the
        product, and it does not go away after setup.
      </p>

      <H2 id="alternatives">The simpler options</H2>
      <DataTable
        caption="Where to run containers for a small team: what each option asks of you"
        head={["Option", "What you look after", "Fits when"]}
        rows={[
          [
            "One VM with Docker Compose",
            "The machine: patches, disk, backups, restarts",
            "One or two services, modest traffic, a short outage on deploy is acceptable",
          ],
          [
            "ECS on Fargate",
            "Task definitions, the load balancer, IAM roles",
            "You are on AWS and want no servers or cluster to upgrade",
          ],
          [
            "A PaaS",
            "Very little beyond the application",
            "You want to ship the app and accept the platform's limits and pricing",
          ],
          [
            "Managed Kubernetes (EKS)",
            "Cluster upgrades, add-ons, manifests, scaling settings",
            "Several services and teams, or you need the Kubernetes ecosystem itself",
          ],
        ]}
      />
      <p>
        <strong>One VM with Docker Compose</strong> is underrated. The same Compose file runs on a laptop and on the
        server, so environments stay alike, and there is nothing between you and the machine. The cost is that the
        machine is a single point of failure and a deploy usually means a brief restart. For many early products
        that is a fair trade. My{" "}
        <A href="/blog/prometheus-grafana-docker-compose-alerts">Prometheus and Grafana article</A> runs a whole
        monitoring stack this way.
      </p>
      <p>
        <strong>ECS on Fargate</strong> is my usual answer for a team already on AWS. You describe a task, ECS runs
        it, and there are no nodes to patch and no cluster version to upgrade. Rolling deploys and automatic
        rollback on failure are settings, not projects. I walk through a real setup in{" "}
        <A href="/blog/ecs-fargate-github-actions-terraform">Deploying to ECS Fargate from GitHub Actions</A>, and
        compare the two AWS services directly in <A href="/blog/ecs-or-eks-small-team">ECS or EKS for a small team</A>.
      </p>
      <p>
        <strong>A PaaS</strong> takes the most work off your hands. The trade is control: you accept how the platform
        builds, scales and prices things, and moving off it later is work. For a team whose only goal right now is
        to find out whether the product works, that can be the right call.
      </p>

      <H2 id="checklist">The checklist</H2>
      <p>Answer these honestly. The more you answer yes, the more Kubernetes makes sense.</p>
      <ol>
        <li>Do you run more than a handful of services that deploy independently?</li>
        <li>Do those services need to scale separately, on different schedules or load patterns?</li>
        <li>Are several people or teams deploying to production every week?</li>
        <li>Is there someone whose job includes owning the cluster, upgrades included?</li>
        <li>
          Do you depend on tools that assume Kubernetes, such as Helm charts from vendors, Argo CD, or operators for
          databases and queues?
        </li>
        <li>Do you need to run the same platform on more than one cloud, or on your own hardware?</li>
        <li>Is your application already containerised, with health checks and sensible resource limits?</li>
      </ol>
      <Callout title="How I read the answers">
        <p>
          If question 4 is a no, I would not start with Kubernetes whatever the other answers are. A cluster nobody
          owns falls behind on upgrades, and on EKS an old version also{" "}
          <A href="/blog/eks-cluster-cost-per-month">costs more each hour</A> once it leaves standard support.
        </p>
      </Callout>
      <p>
        If question 7 is a no, that is the first job regardless of where you end up. A clean image, a Compose file
        for local work and a health endpoint make every option above easier, and they carry over if you move to
        Kubernetes later. The <A href="/tools/dockerfile-checker">Dockerfile checker</A> is a quick place to start.
      </p>

      <H2 id="signals">Signs it is time to move</H2>
      <p>These are the signals I look for in a team that has outgrown a simpler setup:</p>
      <ul>
        <li>
          <strong>Deploys are queued behind each other</strong> because everything shares one machine or one
          pipeline.
        </li>
        <li>
          <strong>One busy service slows down the rest</strong>, and the only fix available is a bigger machine for
          all of them.
        </li>
        <li>
          <strong>You are writing your own scheduler</strong>: scripts that restart containers, spread them across
          machines or roll them out one at a time.
        </li>
        <li>
          <strong>Every new service is a small infrastructure project</strong>, with its own load balancer, its own
          deploy script and its own way of doing things.
        </li>
        <li>
          <strong>A vendor or a hire expects Kubernetes</strong>, and working around that costs more than adopting it.
        </li>
      </ul>
      <p>
        One sign on its own is not enough. Two or three together, with someone ready to own the platform, usually
        are.
      </p>

      <H2 id="if-you-do">If you do move, move in steps</H2>
      <p>
        The order I follow is the same one on my <A href="/services/docker-kubernetes">Docker and Kubernetes</A>{" "}
        service page: containerise one service properly, get it running locally with Compose or kind, add probes
        and resource requests, and only then move it to a managed cluster. The{" "}
        <A href="/tools/kubernetes-resource-calculator">Kubernetes resource calculator</A> helps with the requests,
        and the <A href="/tools/kubernetes-manifest-checker">manifest checker</A> catches the common omissions.
      </p>
      <p>
        Moving one service first tells you what the cluster will ask of your team before you have bet everything on
        it. If the answer is &ldquo;more than we can give right now&rdquo;, that is a useful result too. And if it is
        &ldquo;we want this, but nobody can own it yet&rdquo;, read what a{" "}
        <A href="/hire/platform-engineer">platform engineer</A> would set up first, and when you don&rsquo;t need one.
      </p>
    </Prose>
  );
}
