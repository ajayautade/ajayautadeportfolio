/**
 * What the larger topic pages (/blog/tag/…) say about their subject: a title people search for, a short
 * introduction, and the free tools and service that go with it. Keyed by tag slug. A tag that is not here
 * still gets a plain list of its articles.
 */
export interface Topic {
  /** Page heading and search title, 60 characters or fewer. */
  title: string;
  /** Search description, 70 to 160 characters. */
  description: string;
  /** Two or three sentences for the reader: what the articles cover and where to start. */
  intro: string;
  /** Tool slugs (src/lib/tools.ts), best match first. */
  tools: string[];
  /** Service id (src/lib/services.ts). */
  service: string;
}

export const topics: Record<string, Topic> = {
  kubernetes: {
    title: "Kubernetes guides: errors, upgrades and cost",
    description: "Kubernetes guides for pods that crash, stay Pending or cannot pull an image, plus probes, RBAC, upgrades, Helm and what a managed cluster costs.",
    intro: "Most of these start from an error you can see in kubectl: CrashLoopBackOff, ImagePullBackOff, OOMKilled, FailedScheduling or Forbidden. The rest cover upgrades, Helm, alerts and what a cluster costs. If a pod is failing right now, paste its description into the troubleshooter first.",
    tools: ["kubernetes-pod-troubleshooter", "kubernetes-manifest-checker", "kubernetes-resource-calculator", "kubernetes-rbac-generator"],
    service: "docker-kubernetes",
  },
  aws: {
    title: "AWS guides: permissions, cost and architecture",
    description: "AWS guides on AccessDenied errors, iam:PassRole, EKS, ECS and NAT gateway pricing, load balancer 502s, RDS upgrades and Terraform setups that work.",
    intro: "Three things bring people here: a permission error, a bill, or a first setup. The IAM articles explain what AWS refused and why. The pricing ones work through a month of real line items, and the architecture ones come with Terraform you can read.",
    tools: ["iam-policy-explainer", "aws-cost-estimator", "cidr-subnet-calculator", "s3-bucket-policy-generator"],
    service: "aws-cloud-infrastructure",
  },
  security: {
    title: "DevOps security guides: secrets, IAM and pipelines",
    description: "DevOps security guides: secrets in image layers and build logs, pinned GitHub Actions, IAM and RBAC permissions, certificates, and recent incidents.",
    intro: "Practical fixes for the places where credentials and permissions leak: pipelines, container images, IAM policies and AI assistants. Some follow a recent incident or deadline and list what to check in your own setup.",
    tools: ["iam-policy-explainer", "github-actions-workflow-checker", "mcp-config-checker", "ssl-certificate-decoder"],
    service: "cloud-optimization-reliability",
  },
  "ci-cd": {
    title: "CI/CD guides: GitHub Actions, GitOps and releases",
    description: "CI/CD guides on GitHub Actions security, deploying to AWS without stored keys, GitOps with Argo CD, npm publishing, and Terraform plans in a pipeline.",
    intro: "How to get code from a pull request to production without stored cloud keys or surprises. Start with the OIDC article if your pipeline still uses an AWS access key.",
    tools: ["github-actions-workflow-checker", "github-oidc-trust-policy", "github-actions-cost-calculator", "github-repository-checkup"],
    service: "ci-cd-automation",
  },
  docker: {
    title: "Docker guides: smaller, safer images and Compose",
    description: "Docker guides on multi-stage builds, permission denied with a non-root user, secrets left in image layers, and running Docker Compose in production.",
    intro: "Images that are too big, run as root or carry a secret in a layer, and how to fix each one. There are also complete Compose setups for a web app, a chat server and a monitoring stack.",
    tools: ["dockerfile-checker", "docker-compose-to-kubernetes", "nginx-config-checker"],
    service: "docker-kubernetes",
  },
  "github-actions": {
    title: "GitHub Actions guides: OIDC, pinning and errors",
    description: "GitHub Actions guides: deploy to AWS with OIDC, fix AssumeRoleWithWebIdentity errors, pin actions to a commit, and keep secrets out of the logs.",
    intro: "Two kinds of article: getting GitHub Actions into AWS without keys, including the two errors that stop it, and closing the holes attackers use, such as unpinned actions and pull_request_target.",
    tools: ["github-actions-workflow-checker", "github-oidc-trust-policy", "github-actions-cost-calculator", "cron-expression-explainer"],
    service: "ci-cd-automation",
  },
  cost: {
    title: "Cloud cost guides: AWS and Kubernetes pricing",
    description: "Cloud cost guides with worked examples: EKS, Fargate and NAT gateway pricing, cross-AZ traffic, idle resources, and what DevOps help costs.",
    intro: "What things cost per month, worked out line by line, and which lines are worth cutting. Prices carry the date they were checked, because they change.",
    tools: ["aws-cost-estimator", "eks-version-support-calculator", "github-actions-cost-calculator", "kubernetes-resource-calculator"],
    service: "cloud-optimization-reliability",
  },
  eks: {
    title: "Amazon EKS guides: pricing, upgrades and errors",
    description: "Amazon EKS guides: what a cluster costs per month, Auto Mode fees, cross-AZ traffic, version upgrades, and pods that are Forbidden or stuck in Pending.",
    intro: "What an EKS cluster costs before and after it runs anything, whether you need one, and how to deal with upgrades and the errors that come with them.",
    tools: ["aws-cost-estimator", "eks-version-support-calculator", "kubernetes-resource-calculator"],
    service: "docker-kubernetes",
  },
  terraform: {
    title: "Terraform guides: state, imports and plan errors",
    description: "Terraform guides: why a plan says must be replaced, state lock errors, remote state on S3, importing existing AWS resources, and templates for AWS.",
    intro: "Reading a plan before it destroys something, keeping state safe, and bringing existing resources under Terraform. If you have a plan open now, paste it into the explainer to see the risky changes first.",
    tools: ["terraform-plan-explainer", "cidr-subnet-calculator", "iam-policy-explainer"],
    service: "infrastructure-as-code",
  },
  monitoring: {
    title: "Monitoring guides: Prometheus, alerts and probes",
    description: "Monitoring guides: Prometheus alert rules for Kubernetes, a Grafana setup with Docker Compose, health probes, CPU pressure, and out-of-memory alerts.",
    intro: "Alerts that fire for a reason, with rules you can copy, and how to tell a slow pod from a broken one.",
    tools: ["prometheus-alert-rule-builder", "uptime-error-budget-calculator", "ssl-certificate-decoder"],
    service: "monitoring-observability",
  },
  iam: {
    title: "AWS IAM guides: AccessDenied, PassRole and OIDC",
    description: "AWS IAM guides: how to read an AccessDenied message, what iam:PassRole allows, and the trust policy that lets GitHub Actions in without access keys.",
    intro: "Start from the error message: it names the action, the resource and often the kind of policy that is missing. These articles go through each one, with the policy that fixes it.",
    tools: ["iam-policy-explainer", "github-oidc-trust-policy", "s3-bucket-policy-generator"],
    service: "aws-cloud-infrastructure",
  },
  ecs: {
    title: "Amazon ECS guides: Fargate cost and deployments",
    description: "Amazon ECS guides: what a Fargate task costs per month, deploying from GitHub Actions with Terraform, choosing between ECS and EKS, and random 502s.",
    intro: "For teams that want containers on AWS without running Kubernetes: what it costs, how to deploy to it, and when EKS is the better choice.",
    tools: ["aws-cost-estimator", "github-oidc-trust-policy"],
    service: "aws-cloud-infrastructure",
  },
};
