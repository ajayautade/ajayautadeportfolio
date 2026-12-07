/** The free tools. Each runs entirely in the browser. */
export interface Tool {
  slug: string;
  title: string;
  summary: string;
  /** Short label for chips and cross-links. */
  short: string;
  category: ToolCategoryId;
}

export type ToolCategoryId = "kubernetes" | "aws" | "delivery" | "reliability";

/** How the tools page groups the tools, in display order. */
export const toolCategories: { id: ToolCategoryId; title: string; blurb: string }[] = [
  { id: "kubernetes", title: "Kubernetes and containers", blurb: "Convert, check and size what you run in containers." },
  { id: "aws", title: "AWS and cost", blurb: "Price, secure and lay out AWS resources." },
  { id: "delivery", title: "CI/CD and infrastructure as code", blurb: "Pipelines, Terraform plans and schedules." },
  { id: "reliability", title: "Monitoring and reliability", blurb: "Alerts, uptime targets and a quick health check." },
];

export const tools: Tool[] = [
  {
    slug: "infrastructure-checkup",
    category: "reliability",
    title: "Infrastructure checkup",
    short: "Checkup",
    summary: "Twelve yes-or-no questions about backups, releases, access, monitoring and cost. You get a list of gaps in the order to fix them.",
  },
  {
    slug: "cidr-subnet-calculator",
    category: "aws",
    title: "CIDR and AWS subnet calculator",
    short: "Subnet calculator",
    summary: "Enter a CIDR block like 10.0.0.0/16 to see its IP range, mask and usable addresses, including the 5 AWS reserves in every VPC subnet, then split it into equal subnets.",
  },
  {
    slug: "cron-expression-explainer",
    category: "delivery",
    title: "Cron expression explainer",
    short: "Cron explainer",
    summary: "Paste a five-field cron expression to read it in plain English, field by field, with the next run times in your time zone and UTC.",
  },
  {
    slug: "kubernetes-resource-calculator",
    category: "kubernetes",
    title: "Kubernetes resource calculator",
    short: "K8s resources",
    summary: "Enter requests, limits and replicas to see the QoS class, total reservation, how many pods fit on a node, and the YAML to paste.",
  },
  {
    slug: "github-oidc-trust-policy",
    category: "delivery",
    title: "GitHub OIDC trust policy generator",
    short: "OIDC trust policy",
    summary: "Build the IAM trust policy that lets GitHub Actions assume an AWS role without access keys, locked to one repository and branch or environment. JSON, Terraform or CLI.",
  },
  {
    slug: "iam-policy-explainer",
    category: "aws",
    title: "IAM policy explainer",
    short: "IAM explainer",
    summary: "Paste an IAM, S3 bucket or trust policy to read each statement in plain English, with warnings for public access, broad wildcards and ARNs that match nothing.",
  },
  {
    slug: "dockerfile-checker",
    category: "kubernetes",
    title: "Dockerfile checker",
    short: "Dockerfile checker",
    summary: "Paste a Dockerfile to find unpinned images, root users, single-stage builds, secrets in ENV and cache-busting COPY order, with the fix for each.",
  },
  {
    slug: "aws-cost-estimator",
    category: "aws",
    title: "EC2 pricing and EKS cost calculator",
    short: "EC2 & EKS cost",
    summary: "An EC2 pricing calculator and EKS cost calculator: price instances or a cluster per month, line by line, including NAT gateways, load balancers and public IPv4, from AWS's published on-demand prices.",
  },
  {
    slug: "github-actions-workflow-checker",
    category: "delivery",
    title: "GitHub Actions workflow checker",
    short: "Workflow checker",
    summary: "Paste a workflow file to find unpinned actions, missing permissions, script injection from event data, long-lived cloud keys and jobs with no timeout, with the fix for each.",
  },
  {
    slug: "kubernetes-manifest-checker",
    category: "kubernetes",
    title: "Kubernetes manifest checker",
    short: "Manifest checker",
    summary: "Paste Kubernetes YAML to find latest image tags, missing requests and limits, missing probes, containers running as root and privileged settings, with the fix for each.",
  },
  {
    slug: "terraform-plan-explainer",
    category: "delivery",
    title: "Terraform plan explainer",
    short: "Plan explainer",
    summary: "Paste the JSON from terraform show -json to see what will be created, changed, replaced or destroyed, with replacements and deletions of stateful resources flagged first.",
  },
  {
    slug: "docker-compose-to-kubernetes",
    category: "kubernetes",
    title: "Docker Compose to Kubernetes converter",
    short: "Compose to K8s",
    summary: "Paste a docker-compose.yml to get Deployments, Services, PersistentVolumeClaims and Secrets as Kubernetes YAML, with a list of what didn't carry over (start order, bind mounts, env files) and why.",
  },
  {
    slug: "kubernetes-yaml-to-helm-chart",
    category: "kubernetes",
    title: "Kubernetes YAML to Helm chart converter",
    short: "YAML to Helm",
    summary: "Paste Kubernetes manifests to get a Helm chart: templates, Chart.yaml, values.yaml and dev and prod values files, with images, replicas, resources, env values, ports and hosts moved into values.",
  },
  {
    slug: "prometheus-alert-rule-builder",
    category: "reliability",
    title: "Prometheus alert rule builder and checker",
    short: "Prometheus alerts",
    summary: "Build Prometheus alerting rules for error rate, latency, target down, disk, memory, restarts, certificates and SLO burn rate, or paste a rule file to find missing for:, severity labels and annotations, short rate() ranges and expressions that can never fire.",
  },
  {
    slug: "uptime-error-budget-calculator",
    category: "reliability",
    title: "Uptime and error budget calculator",
    short: "Error budget",
    summary: "Turn an availability target like 99.9% into allowed downtime per day, week, month and year, see how much error budget your incidents have used and the burn rate, and combine the availability of services that depend on each other.",
  },
  {
    slug: "s3-bucket-policy-generator",
    category: "aws",
    title: "S3 bucket policy and CORS generator",
    short: "S3 policy",
    summary: "Tick the rules a bucket needs (CloudFront origin access control, HTTPS only, one VPC endpoint, access for another account, SSE-KMS uploads) and get one bucket policy plus a CORS configuration, as JSON, Terraform or CLI.",
  },
];

export const toolPath = (slug: string) => `/tools/${slug}`;
export const getTool = (slug: string) => tools.find((tool) => tool.slug === slug);

/** Tools grouped for display, in category order; categories with no tools are left out. */
export const toolsByCategory = () =>
  toolCategories.map((category) => ({ ...category, tools: tools.filter((tool) => tool.category === category.id) })).filter((group) => group.tools.length > 0);
