import { booking, formatHour } from "./booking";
import type { Faq } from "./faq";
import { legal, paymentProcessorNames } from "./legal";
import { formatRupees, formatUsd, priceForService, priceItems, supportPlan } from "./pricing";
import { site } from "./site";

/**
 * The /hire pages: one per kind of engineer people look for. Copy rules:
 * - Each page answers a different question with its own text. Near-copies made for similar searches are
 *   doorway pages; hire.test.ts fails when two pages share too much.
 * - Describe the work, not outcomes: no years of experience, client counts, savings or timelines.
 * - Proof is the public projects in projects.ts. Prices come from pricing.ts, payment terms from legal.ts.
 */
export interface HireRole {
  id: string;
  /** Menu and link text. */
  label: string;
  /** One line for lists. */
  summary: string;
  heading: string;
  lead: string;
  seoTitle: string;
  seoDescription: string;
  /** When someone needs this person. */
  signs: { title: string; items: string[] };
  /** What the first piece of work looks like, in order. */
  start: { title: string; steps: { title: string; text: string }[] };
  /** A comparison that helps the reader choose, including against hiring me. */
  compare: { title: string; intro: string; head: string[]; rows: string[][] };
  /** Said plainly, so the wrong projects don't start. */
  notFor: { title: string; items: string[] };
  projects: { slug: string; shows: string }[];
  /** Entries in services.ts, listed with their starting price. */
  services: string[];
  tools: string[];
  posts: string[];
  /** Show rupee prices first. */
  rupees?: boolean;
  faqs: Faq[];
}

const priceOf = (id: string) => {
  const item = priceItems.find((entry) => entry.id === id);
  if (!item) throw new Error(`Unknown price item: ${id}`);
  return item;
};

const session = priceOf("consultation");
const review = priceOf("infrastructure-review");
const pipeline = priceOf("ci-cd-pipeline");
const foundation = priceOf("aws-foundation");

const callDays = "Monday to Saturday";
const callHours = `${formatHour(booking.startHours[0])} and ${formatHour(booking.startHours[booking.startHours.length - 1] + 1)}`;

export const hireRoles: HireRole[] = [
  {
    id: "devops-engineer",
    label: "DevOps engineer",
    summary: "For teams whose releases are slow, manual or stressful, and who want a pipeline they can trust.",
    heading: "Hire a freelance DevOps engineer",
    lead: "I build the path from a commit to a running application: automated tests, container images, deployments you can roll back, and alerts when something breaks. You get it as a fixed scope with a price agreed first.",
    seoTitle: "Hire a Freelance DevOps Engineer for CI/CD and AWS",
    seoDescription:
      "Freelance DevOps engineer for small teams: CI/CD pipelines, Docker, Kubernetes and monitoring. Fixed scope, published prices and a free 30-minute call.",
    signs: {
      title: "You probably need a DevOps engineer if",
      items: [
        "One person knows how to release, and everyone waits for them",
        "A deploy means logging in to a server and hoping",
        "Tests exist, but nothing stops a broken build from going out",
        "You hear about outages from users",
        "Developers lose days to build and environment problems",
      ],
    },
    start: {
      title: "How a first DevOps project goes",
      steps: [
        { title: "Write down today's release", text: "I ask whoever deploys now to show me every step, including the ones that are only in their head. That list is the scope." },
        { title: "Make the build repeatable", text: "Tests, linting and an image build run on each push. This helps your developers even before anything deploys on its own." },
        { title: "Automate one environment", text: "Staging first. It deploys itself, using short-lived cloud credentials, while production stays as it is." },
        { title: "Then production, with a way back", text: "The same steps, with an approval where you want one and a rollback we have tried together." },
      ],
    },
    compare: {
      title: "Freelancer, employee or agency?",
      intro: "All three can be right. It depends on whether the work has an end.",
      head: ["", "Freelancer", "Full-time hire", "Agency"],
      rows: [
        ["Fits when", "The work can be described and finished", "There is infrastructure work every week", "Several specialists are needed at once"],
        ["You talk to", "The person doing the work", "Your own team member", "Often an account or project manager"],
        ["You pay for", "One scope, or agreed hours each month", "A salary, benefits and hiring time", "A team and its overhead"],
        ["Main risk", "One person, so insist on a handover", "Hard to fill, and slow to start", "Knowledge can leave with the contract"],
      ],
    },
    notFor: {
      title: "I'm not the right choice if",
      items: [
        "You need someone on call around the clock. I'm one person.",
        "You need a team of engineers starting next week.",
        "You want a guaranteed uptime figure before anyone has looked at the system.",
      ],
    },
    projects: [
      { slug: "end-to-end-cicd-pipeline", shows: "A pipeline from test run to running service, with no stored AWS keys" },
      { slug: "moviesmonkey", shows: "Separate build and deploy workflows, a Helm chart and alert rules" },
      { slug: "chat-app", shows: "A Jenkins pipeline with a code quality stage, for a three-part application" },
    ],
    services: ["ci-cd-automation", "docker-kubernetes", "monitoring-observability"],
    tools: ["github-actions-workflow-checker", "dockerfile-checker", "infrastructure-checkup"],
    posts: ["freelance-devops-engineer-cost", "outsourcing-devops-cost", "github-actions-vs-jenkins-small-team"],
    faqs: [
      {
        q: "How much does a freelance DevOps engineer cost?",
        a: `With me, a CI/CD pipeline for one repository and one environment starts from ${formatUsd(pipeline.amount)}, and a 60-minute working session on one problem costs ${formatUsd(session.amount)}. The final price is fixed in a written scope before you pay anything.`,
      },
      {
        q: "Can you work with the CI tool we already have?",
        a: "I work with GitHub Actions and Jenkins, and with Argo CD for deployments to Kubernetes. If you use something else, tell me on the intro call and I will say honestly whether I am the right person.",
      },
      {
        q: "Do we need Kubernetes first?",
        a: "No. A good pipeline can deploy to a single server, to ECS or to Kubernetes. For many small teams the simpler target is the better one, and I will say so.",
      },
      {
        q: "Can you stay on after the project?",
        a: `Yes. Monthly support starts from ${formatUsd(supportPlan.amount)} a month for an agreed number of hours. It is optional: the handover is written so that you can run everything without me.`,
      },
    ],
  },
  {
    id: "cloud-engineer",
    label: "Cloud engineer (AWS)",
    summary: "For teams that need an AWS account set up properly, or an existing one cleaned up and made cheaper to run.",
    heading: "Hire a freelance AWS cloud engineer",
    lead: "I design and build AWS accounts that a new colleague can understand: a sensible network, narrow permissions, tested backups and a bill you can explain. Everything is written in Terraform and belongs to you.",
    seoTitle: "Hire a Freelance AWS Cloud Engineer (Terraform, EKS)",
    seoDescription:
      "Freelance AWS cloud engineer for startups: VPC, EC2, EKS and IAM in Terraform, plus read-only cost and security reviews. Published prices, free first call.",
    signs: {
      title: "Common reasons to bring in a cloud engineer",
      items: [
        "The AWS bill went up and the invoice doesn't say why",
        "The account was built by clicking, and nobody dares to touch it",
        "Everyone signs in with the same administrator access",
        "The database sits on a public address",
        "You are moving to AWS and want the first version to be right",
      ],
    },
    start: {
      title: "What I look at first in an AWS account",
      steps: [
        { title: "Who can do what", text: "Users, roles, old access keys and policies with a star in them. It takes read-only access and usually gives the most urgent findings." },
        { title: "What is reachable", text: "Subnets, security groups and anything with a public IP address that doesn't need one." },
        { title: "What costs money while idle", text: "Unattached disks, forgotten load balancers, NAT gateways, and clusters on an old Kubernetes version." },
        { title: "What happens when something is deleted", text: "Whether backups exist, where they are kept, and whether anyone has restored one." },
      ],
    },
    compare: {
      title: "Review first, or build straight away?",
      intro: "Two ways to begin, depending on what you already run.",
      head: ["", "Review", "New foundation"],
      rows: [
        ["Start here if", "You already run something on AWS", "The account is new, or you want a clean one"],
        ["Access I need", "Read-only", "A role that can create resources, in a separate account if possible"],
        ["What you receive", "Written findings, ordered by impact and effort", "Terraform code, a network diagram and a README"],
        ["Starts from", formatUsd(review.amount), formatUsd(foundation.amount)],
      ],
    },
    notFor: {
      title: "Look elsewhere for",
      items: [
        "A formal compliance audit or penetration test. Those need an accredited firm.",
        "Azure-only environments. My cloud work is mostly AWS.",
        "A promised percentage off your bill. I can only tell you after looking.",
      ],
    },
    projects: [
      { slug: "aws-3tier-architecture", shows: "Six subnets in two zones, with only the load balancer open to the internet" },
      { slug: "terraform-templates", shows: "Starting points for EC2, VPC, S3, RDS and EKS" },
      { slug: "s3-database-backup-automation", shows: "Database backups that leave the server and expire on schedule" },
    ],
    services: ["aws-cloud-infrastructure", "cloud-optimization-reliability", "infrastructure-as-code"],
    tools: ["aws-cost-estimator", "iam-policy-explainer", "cidr-subnet-calculator"],
    posts: ["aws-idle-resources-cost", "ecs-fargate-pricing", "terraform-import-existing-aws-resources"],
    faqs: [
      {
        q: "Is it safe to give a freelancer access to our AWS account?",
        a: "Give a separate role, never your own login or a shared key. For a review that role is read-only, and you remove it when the work ends. I will tell you exactly which permissions I need and why.",
      },
      {
        q: "Can you take over infrastructure that was built by hand?",
        a: "Often, yes. Terraform can import many existing resources without recreating them. I start with an inventory and agree with you what to import, what to rebuild and what to leave alone.",
      },
      {
        q: "Are you AWS certified?",
        a: "Not yet. I am studying for AWS Solutions Architect Associate. Until then, judge me by the code: the projects linked on this page are public on GitHub.",
      },
      {
        q: "Will we be locked in to you?",
        a: "No. The code is in your repository, the resources are in your account, and the README explains how to change and destroy them. Any engineer who knows Terraform can continue from there.",
      },
    ],
  },
  {
    id: "platform-engineer",
    label: "Platform engineer",
    summary: "For growing teams that want developers to ship services themselves, on a shared and predictable setup.",
    heading: "Hire a freelance platform engineer",
    lead: "Platform engineering means giving developers a standard way to run a service, so they stop asking for one. I build that with Kubernetes, Argo CD, Helm and reusable Terraform modules, and keep it as small as your team needs.",
    seoTitle: "Freelance Platform Engineer: Kubernetes, GitOps, Helm",
    seoDescription:
      "Freelance platform engineer for growing teams: GitOps with Argo CD, shared Helm charts and Terraform modules, so developers can ship services on their own.",
    signs: {
      title: "It is time for a platform when",
      items: [
        "Every service is deployed in a slightly different way",
        "A new service needs a ticket, a copy-paste and a week",
        "Nobody can say what is running in the cluster without asking the cluster",
        "One engineer has become the help desk for everyone's YAML",
      ],
    },
    start: {
      title: "The smallest platform that is worth having",
      steps: [
        { title: "Git describes the cluster", text: "Argo CD keeps the cluster equal to a repository. A change is a pull request, and undoing it is a revert." },
        { title: "One chart for the ordinary service", text: "A shared Helm chart with probes, resource requests and autoscaling already in it. A team fills in a short values file." },
        { title: "Infrastructure as modules", text: "Terraform modules with few inputs, so a bucket or a queue is a small review and not a research task." },
        { title: "Limits that protect everyone", text: "Namespaces, narrow RBAC roles and quotas, so one team's mistake stays with that team." },
      ],
    },
    compare: {
      title: "DevOps engineer or platform engineer?",
      intro: "The tools overlap. The difference is who the work is for.",
      head: ["", "DevOps engineer", "Platform engineer"],
      rows: [
        ["Works for", "One product and its release process", "Every team that deploys something"],
        ["Typical result", "This application ships safely", "Any application can ship the same way"],
        ["Needed from", "The first production release", "Several services, with more on the way"],
        ["Goes wrong when", "It stays in one person's head", "It is built before anyone needs it"],
      ],
    },
    notFor: {
      title: "You don't need a platform yet if",
      items: [
        "You run one or two services. A pipeline and good notes are enough.",
        "Nobody will own it after I leave. A platform is a product and needs an owner.",
        "The aim is to use Kubernetes, and there is no problem it would solve.",
      ],
    },
    projects: [
      { slug: "gitops-argocd-deployment", shows: "A new cluster that arrives with Argo CD and monitoring already installed" },
      { slug: "mlops-sentiment-analyzer", shows: "Git as the only way to deploy, with probes that wait for the model" },
      { slug: "k8s-predictscale", shows: "A custom autoscaler that runs next to the built-in one" },
    ],
    services: ["docker-kubernetes", "infrastructure-as-code", "ci-cd-automation"],
    tools: ["kubernetes-yaml-to-helm-chart", "kubernetes-rbac-generator", "ingress-to-gateway-api"],
    posts: ["devops-vs-cloud-vs-platform-engineer-vs-sre", "gitops-argocd-github-actions-eks", "do-you-need-kubernetes-small-team"],
    faqs: [
      {
        q: "What does a platform engineer do?",
        a: "Builds and maintains the shared tools and templates that developers use to deploy and run their services: the cluster, the deployment process, the infrastructure modules and the documentation around them.",
      },
      {
        q: "Do you set up Backstage or another developer portal?",
        a: "Not as a starting point. A portal is useful once there is something consistent behind it. I begin with the deployment process, the shared chart and the modules, which help from the first service.",
      },
      {
        q: "Can you work with our existing cluster?",
        a: "Yes, and that is usually the better start. I can put what is already running under Git piece by piece, so nothing has to be moved in one go.",
      },
      {
        q: "How is platform work priced?",
        a: "In pieces with their own scope. The first is normally one service on the new path, end to end. You see it working before deciding whether the next service should follow.",
      },
    ],
  },
  {
    id: "devops-engineer-india",
    label: "DevOps engineer in India",
    summary: "For startups and businesses in India: rupee prices, UPI, and calls in your own working day.",
    heading: "Freelance DevOps engineer in India",
    lead: `I'm based in ${site.locality}, Maharashtra, and work remotely with companies across India. You see the price in rupees, talk directly to the person doing the work, and can message me on WhatsApp.`,
    seoTitle: "Freelance DevOps Engineer in India: Rates in Rupees",
    seoDescription: `Freelance DevOps engineer based in Maharashtra, working remotely across India. AWS, CI/CD, Docker and Kubernetes projects from ${formatRupees(review.amountInr ?? 0)}, with a free first call.`,
    rupees: true,
    signs: {
      title: "Who usually needs this in India",
      items: [
        "Startups with developers but no infrastructure person",
        "Agencies that build applications and need them hosted properly",
        "Businesses moving from shared hosting or one VPS to AWS",
        "Founders who want a second opinion before signing a long contract",
      ],
    },
    start: {
      title: "From first message to first payment",
      steps: [
        { title: "Message or call", text: `Send a WhatsApp message in your own words, or book the free 30-minute call. Calls are ${callDays}, between ${callHours} IST.` },
        { title: "Get the scope in writing", text: "A short document with the work, what I need from you, and one rupee figure. Share it with your team or your CA before you agree." },
        { title: `Pay ${legal.advancePercent}% to begin`, text: `The advance starts the work. If you cancel before it starts, you get it back in full.` },
        { title: "Pay the rest at handover", text: "After the code is in your repository and we have gone through it together on a call." },
      ],
    },
    compare: {
      title: "Ways to hire a DevOps engineer in India",
      intro: "What changes with each route, so you can compare fairly.",
      head: ["", "Direct freelancer", "Freelance marketplace", "Services company"],
      rows: [
        ["Who you deal with", "The engineer", "The engineer, through the platform", "Sales first, then a team"],
        ["Fees on top", "None", "Check the platform's client and contract fees", "Included in the quote"],
        ["Proof to ask for", "Public code, and a call", "Reviews and job history", "Case studies and references"],
        ["Protection", "A written scope and staged payment", "The platform's escrow or dispute process", "A company contract"],
      ],
    },
    notFor: {
      title: "Before you contact me",
      items: [
        "I work remotely. I'm not looking to sit in a client's office for a project.",
        "I'm an individual, not a registered company. If your purchase process needs a company, tell me early.",
        "I don't take over production without a handover from whoever runs it now.",
      ],
    },
    projects: [
      { slug: "kind-voting-app", shows: "Three Kubernetes nodes on one EC2 machine, for when a managed cluster costs too much" },
      { slug: "notes-app-django", shows: "A React and Django application behind Nginx on a plain Linux server" },
      { slug: "aws-3tier-architecture", shows: "The step up from one server: separate tiers and automatic scaling" },
    ],
    services: ["cloud-optimization-reliability", "ci-cd-automation", "docker-kubernetes", "aws-cloud-infrastructure"],
    tools: ["aws-cost-estimator", "uptime-error-budget-calculator", "docker-compose-to-kubernetes"],
    posts: ["eks-cluster-cost-per-month", "ecs-or-eks-small-team", "mysql-backup-to-s3-bash-cron"],
    faqs: [
      {
        q: "What does a freelance DevOps engineer charge in India?",
        a: `Rates vary a lot between freelancers. Mine are public: ${formatRupees(session.amountInr ?? 0)} for a 60-minute working session, from ${formatRupees(review.amountInr ?? 0)} for an infrastructure and cost review, and from ${formatRupees(pipeline.amountInr ?? 0)} for a CI/CD pipeline.`,
      },
      {
        q: "Which payment methods can we use from India?",
        a: `${paymentProcessorNames} handle payments. From India it is Razorpay, which includes UPI. You are paying ${site.legalName}, an individual.`,
      },
      {
        q: "Do you work with companies in Pune, Mumbai or Bengaluru?",
        a: "Yes, remotely, like everywhere else in India. The work happens in your Git repositories and your cloud account, so your city does not change the process or the price.",
      },
      {
        q: "Should we host in the Mumbai region?",
        a: "If your users are in India, usually yes, because it is closer to them. Some prices differ from the US regions, so compare both in the free cost calculator before you decide.",
      },
    ],
  },
];

export const hirePath = (id: string) => `/hire/${id}`;
export const getHireRole = (id: string): HireRole | undefined => hireRoles.find((role) => role.id === id);

/** The hire page that fits a service, for links from service pages. */
const roleByService: Record<string, string> = {
  "aws-cloud-infrastructure": "cloud-engineer",
  "cloud-optimization-reliability": "cloud-engineer",
  "ci-cd-automation": "devops-engineer",
  "monitoring-observability": "devops-engineer",
  "docker-kubernetes": "devops-engineer",
  "infrastructure-as-code": "platform-engineer",
};
export const hireRoleForService = (serviceId: string) => getHireRole(roleByService[serviceId] ?? "");

/** Starting price of a service in the currency the page leads with. */
export function startingPrice(serviceId: string, rupees = false): string | undefined {
  const price = priceForService(serviceId);
  if (!price) return undefined;
  return rupees && price.amountInr !== undefined ? formatRupees(price.amountInr) : formatUsd(price.amount);
}

/** Contact links that open the form with the right topic selected. */
export const projectContactHref = `/contact?topic=${encodeURIComponent("Pricing or a quote")}`;
export const roleContactHref = `/contact?topic=${encodeURIComponent("A role or interview")}`;

/** For employers: what to know before getting in touch about a job. */
export const employerFacts: { title: string; text: string }[] = [
  { title: "Roles", text: "DevOps, cloud and platform engineering." },
  { title: "Where", text: "Based in India, working remotely." },
  { title: "Main tools", text: "AWS, Kubernetes, Docker, Terraform, GitHub Actions, Jenkins, Argo CD, Prometheus and Grafana." },
  { title: "Work you can read", text: "Public projects with source code, design decisions and the problems met along the way." },
  { title: "Resume", text: "Sent by email when you share the job description." },
];

export const hireFaqs: Faq[] = [
  {
    q: "Are you available for full-time roles as well as projects?",
    a: "Yes, both. Choose the role option on this page and send the job description, or choose the project option and describe the work.",
  },
  {
    q: "How quickly do you reply?",
    a: `Within ${site.replyTime}. I read every message myself.`,
  },
  {
    q: "Which one do I need: DevOps, cloud or platform engineer?",
    a: "If releases are the problem, DevOps. If the AWS account or its bill is the problem, cloud. If several teams need one shared way to deploy, platform. If you are not sure, describe the problem on the free call and we will work it out.",
  },
];
