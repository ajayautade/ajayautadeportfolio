import type { SearchDoc } from "./post-search";

/** The free tools. Each runs entirely in the browser; only the repository checkup and, on request, the workflow checker ask GitHub something. */
export interface Tool {
  slug: string;
  title: string;
  summary: string;
  /** Short label for chips and cross-links. */
  short: string;
  category: ToolCategoryId;
  /**
   * The day the tool last changed in a way a visitor would notice (ISO date). Shown on the page and used as
   * its <lastmod> in the sitemap, which is how search engines learn there is something new to read.
   */
  updated: string;
}

export type ToolCategoryId = "kubernetes" | "aws" | "delivery" | "ai" | "reliability";

/** How the tools page groups the tools, in display order. */
export const toolCategories: { id: ToolCategoryId; title: string; blurb: string }[] = [
  { id: "kubernetes", title: "Kubernetes and containers", blurb: "Convert, check and size what you run in containers." },
  { id: "aws", title: "AWS and cost", blurb: "Price, secure and lay out AWS resources." },
  { id: "delivery", title: "CI/CD and infrastructure as code", blurb: "Pipelines, Terraform plans and schedules." },
  { id: "ai", title: "AI assistants", blurb: "Check what your coding assistant is allowed to run and read." },
  { id: "reliability", title: "Web servers, monitoring and reliability", blurb: "nginx, certificates, alerts, uptime targets and a quick health check." },
];

export const tools: Tool[] = [
  {
    slug: "nginx-config-checker",
    updated: "2026-12-27",
    category: "reliability",
    title: "Nginx config checker",
    short: "Nginx checker",
    summary: "Paste an nginx configuration to find missing semicolons, proxy_pass slashes that break URLs, lost headers, WebSocket and HTTPS mistakes and folders left open. You get the line, a corrected file, and a tester that shows which location answers any URL and where it leads.",
  },
  {
    slug: "kubernetes-pod-troubleshooter",
    updated: "2026-12-27",
    category: "kubernetes",
    title: "Kubernetes pod troubleshooter",
    short: "Pod troubleshooter",
    summary: "Paste the output of kubectl describe pod to see why a pod is in CrashLoopBackOff, ImagePullBackOff, Pending or OOMKilled. You get the line that shows it, the fix, and the next kubectl command with your pod's name filled in.",
  },
  {
    slug: "mcp-config-checker",
    updated: "2026-12-27",
    category: "ai",
    title: "MCP config checker",
    short: "MCP checker",
    summary: "Paste the MCP configuration of Cursor, Copilot, VS Code or another client to find tokens in plain text, unpinned packages, archived servers, unencrypted connections and folders that give away too much. You get the line, the fix and the same file with secrets replaced.",
  },
  {
    slug: "ssl-certificate-decoder",
    updated: "2026-12-27",
    category: "reliability",
    title: "SSL certificate decoder and renewal planner",
    short: "SSL decoder",
    summary: "Paste a PEM certificate, a whole chain or a CSR to read its names, dates, key and issuer, check that it covers a host, and find expired, weak or out-of-order certificates. Then see how the 64, 100, 45 and 47-day lifetimes change your renewals.",
  },
  {
    slug: "github-actions-cost-calculator",
    updated: "2026-12-27",
    category: "delivery",
    title: "GitHub Actions cost calculator",
    short: "Actions cost",
    summary: "Add your jobs, runners and runs a month to see what GitHub Actions costs after the usage your plan includes, how much of it is only rounding up to whole minutes, and which changes would save the most.",
  },
  {
    slug: "github-repository-checkup",
    updated: "2026-12-26",
    category: "delivery",
    title: "GitHub repository checkup",
    short: "Repository checkup",
    summary: "Paste a link to a public GitHub repository to check its Dockerfiles, GitHub Actions workflows and Kubernetes manifests in one go. You get a score, the problems in each file with the line and the fix, a report link to share and a badge for your README.",
  },
  {
    slug: "infrastructure-checkup",
    updated: "2026-12-09",
    category: "reliability",
    title: "Infrastructure checkup",
    short: "Checkup",
    summary: "Twelve yes-or-no questions about backups, releases, access, monitoring and cost. You get a score per area and the gaps in the order to fix them, each with a first step.",
  },
  {
    slug: "cidr-subnet-calculator",
    updated: "2026-12-27",
    category: "aws",
    title: "CIDR and AWS subnet calculator",
    short: "Subnet calculator",
    summary: "Enter an IPv4 or IPv6 CIDR block like 10.0.0.0/16 or 2001:db8::/48 to see its range and size, turn a subnet mask or an IP range into CIDR, split it into subnets, plan AWS VPC subnets per Availability Zone with Terraform (optionally dual-stack), find the smallest subnet for N hosts, or check a list of blocks for overlaps.",
  },
  {
    slug: "cron-expression-explainer",
    updated: "2026-12-27",
    category: "delivery",
    title: "Cron expression explainer",
    short: "Cron explainer",
    summary: "Paste a cron expression (standard, AWS EventBridge, Quartz or Spring) or a whole crontab line to read it in plain English, convert it between formats, and see the next run times in any time zone.",
  },
  {
    slug: "kubernetes-resource-calculator",
    updated: "2026-12-27",
    category: "kubernetes",
    title: "Kubernetes resource calculator",
    short: "K8s resources",
    summary: "Enter requests, limits and replicas to see the QoS class, total reservation, how many pods fit on a node, and the YAML to paste.",
  },
  {
    slug: "github-oidc-trust-policy",
    updated: "2026-12-27",
    category: "delivery",
    title: "GitHub OIDC trust policy generator",
    short: "OIDC trust policy",
    summary: "Build the IAM trust policy that lets GitHub Actions assume an AWS role without access keys, locked to one repository and branch or environment, including GitHub's subject format with numeric IDs. JSON, Terraform or CLI.",
  },
  {
    slug: "iam-policy-explainer",
    updated: "2026-12-27",
    category: "aws",
    title: "IAM policy explainer",
    short: "IAM explainer",
    summary: "Paste an IAM, S3 bucket or trust policy, as JSON, AWS CLI output, CloudFormation or Terraform, to read each statement in plain English, see which actions each wildcard grants, catch misspelled actions, and spot privilege-escalation paths, public access and ARNs that match nothing.",
  },
  {
    slug: "dockerfile-checker",
    updated: "2026-12-27",
    category: "kubernetes",
    title: "Dockerfile checker",
    short: "Dockerfile checker",
    summary: "Paste a Dockerfile to find unpinned images, root users, secrets in ENV, cache-busting COPY order, pipes without pipefail and broken stage references. You get the fix for each, and a corrected Dockerfile to copy or download.",
  },
  {
    slug: "aws-cost-estimator",
    updated: "2026-12-27",
    category: "aws",
    title: "EC2 pricing and EKS cost calculator",
    short: "EC2 & EKS cost",
    summary: "An EC2 pricing calculator and EKS cost calculator: price instances or a cluster per month, line by line, including NAT gateways, load balancers and public IPv4, across 12 regions and Graviton families, from AWS's published on-demand prices, with a Savings Plans comparison.",
  },
  {
    slug: "eks-version-support-calculator",
    updated: "2026-12-22",
    category: "aws",
    title: "EKS version support calculator",
    short: "EKS versions",
    summary: "Pick your Kubernetes version and number of clusters to see when EKS standard and extended support end, how many days are left, what extended support adds to the bill, and the order to upgrade the control plane and nodes.",
  },
  {
    slug: "github-actions-workflow-checker",
    updated: "2026-12-27",
    category: "delivery",
    title: "GitHub Actions workflow checker",
    short: "Workflow checker",
    summary: "Paste a workflow file to find unpinned or outdated actions, deprecated commands like set-output, missing permissions, script injection, long-lived cloud keys and jobs with no timeout. You get a corrected workflow back, and can pin every action to its commit with one button.",
  },
  {
    slug: "kubernetes-manifest-checker",
    updated: "2026-12-27",
    category: "kubernetes",
    title: "Kubernetes manifest checker",
    short: "Manifest checker",
    summary: "Paste Kubernetes YAML to find removed API versions, selectors and Service ports that don't match, latest image tags, missing requests, limits and probes, and containers running as root. You get corrected YAML back: probes, limits, security settings, Secrets and old Ingress objects rewritten.",
  },
  {
    slug: "terraform-plan-explainer",
    updated: "2026-12-27",
    category: "delivery",
    title: "Terraform plan explainer",
    short: "Plan explainer",
    summary: "Paste what terraform plan printed, or its JSON, to see what will be created, changed, replaced or destroyed and which attributes change, with risky deletions flagged first and a Markdown summary for pull requests.",
  },
  {
    slug: "docker-compose-to-kubernetes",
    updated: "2026-12-27",
    category: "kubernetes",
    title: "Docker Compose to Kubernetes converter",
    short: "Compose to K8s",
    summary: "Paste a docker-compose.yml to get Deployments, StatefulSets for databases, Services, PersistentVolumeClaims and Secrets as Kubernetes YAML, with a list of what didn't carry over (start order, bind mounts, env files) and why.",
  },
  {
    slug: "kubernetes-yaml-to-helm-chart",
    updated: "2026-12-27",
    category: "kubernetes",
    title: "Kubernetes YAML to Helm chart converter",
    short: "YAML to Helm",
    summary: "Paste Kubernetes manifests to get a Helm chart: templates, Chart.yaml, values.yaml and dev and prod values files, with images, replicas, resources, env values, ports and hosts moved into values.",
  },
  {
    slug: "ingress-to-gateway-api",
    updated: "2026-12-27",
    category: "kubernetes",
    title: "Ingress to Gateway API converter",
    short: "Ingress to Gateway",
    summary: "Paste ingress-nginx Ingress objects to get a Gateway and HTTPRoutes: hosts, paths, TLS, redirects, rewrites, canaries and CORS, with a list of the annotations that have no direct equivalent and what to use instead.",
  },
  {
    slug: "kubernetes-secret-decoder",
    updated: "2026-12-27",
    category: "kubernetes",
    title: "Kubernetes Secret decoder and encoder",
    short: "K8s Secrets",
    summary: "Paste a Secret as YAML or JSON to decode its values and find trailing line breaks, double encoding and invalid base64, or build a Secret from keys, files or a .env file. Runs in your browser, with no share link.",
  },
  {
    slug: "kubernetes-rbac-generator",
    updated: "2026-12-27",
    category: "kubernetes",
    title: "Kubernetes RBAC generator and checker",
    short: "K8s RBAC",
    summary: "Build a Role and binding for a ServiceAccount, user or group from presets, single rules or a pasted Forbidden error, with kubectl auth can-i commands to test it. Or paste RBAC YAML to read what it allows and find risky or useless rules.",
  },
  {
    slug: "prometheus-alert-rule-builder",
    updated: "2026-12-27",
    category: "reliability",
    title: "Prometheus alert rule builder and checker",
    short: "Prometheus alerts",
    summary: "Build Prometheus alerting rules for services, Kubernetes workloads and nodes, disks, certificates and SLO burn rate, as a rule file or PrometheusRule, or paste a rule file to find missing for:, labels and annotations, short rate() ranges and expressions that can never fire.",
  },
  {
    slug: "uptime-error-budget-calculator",
    updated: "2026-12-10",
    category: "reliability",
    title: "Uptime and error budget calculator",
    short: "Error budget",
    summary: "Turn an availability target like 99.9% into allowed downtime per day, week, month and year, turn downtime back into uptime, see how much error budget incidents used, get burn-rate alert thresholds, and combine dependent services.",
  },
  {
    slug: "s3-bucket-policy-generator",
    updated: "2026-12-27",
    category: "aws",
    title: "S3 bucket policy and CORS generator",
    short: "S3 policy",
    summary: "Tick the rules a bucket needs (CloudFront origin access control, HTTPS only, IP allowlist, organization only, VPC endpoint, another account, a required KMS key) and get one bucket policy plus a CORS configuration, as JSON, Terraform or CLI.",
  },
];

export const toolPath = (slug: string) => `/tools/${slug}`;
export const getTool = (slug: string) => tools.find((tool) => tool.slug === slug);

/** Tools grouped for display, in category order; categories with no tools are left out. */
export const toolsByCategory = () =>
  toolCategories.map((category) => ({ ...category, tools: tools.filter((tool) => tool.category === category.id) })).filter((group) => group.tools.length > 0);

/** The tools as documents for the search box on /tools (see searchPosts in post-search.ts). */
export const toolSearchDocs = (): SearchDoc[] =>
  tools.map((tool) => ({
    slug: tool.slug,
    title: tool.title,
    description: tool.summary,
    tags: [tool.short, toolCategories.find((c) => c.id === tool.category)?.title ?? ""],
    headings: [],
  }));

/**
 * "Next step" links shown under each tool: where someone who just used it usually goes next.
 * Each text says what the other tool does for them, in one line.
 */
export const toolNextSteps: Record<string, { slug: string; text: string }[]> = {
  "nginx-config-checker": [
    { slug: "ssl-certificate-decoder", text: "Check the names, dates and chain of the certificate this server uses." },
    { slug: "ingress-to-gateway-api", text: "On Kubernetes? Turn your ingress-nginx rules into Gateway API." },
    { slug: "prometheus-alert-rule-builder", text: "Build an alert for the next burst of 5xx errors." },
  ],
  "kubernetes-pod-troubleshooter": [
    { slug: "kubernetes-manifest-checker", text: "Check the Deployment for missing probes, limits and root containers before the next release." },
    { slug: "kubernetes-resource-calculator", text: "Pick requests and limits after an OOMKilled, and see how many pods fit on a node." },
    { slug: "prometheus-alert-rule-builder", text: "Build an alert that tells you about the next crash loop." },
  ],
  "mcp-config-checker": [
    { slug: "github-repository-checkup", text: "Check the Dockerfiles, workflows and manifests in the repository the assistant works on." },
    { slug: "iam-policy-explainer", text: "Read what the AWS keys you give a server can really do." },
  ],
  "ssl-certificate-decoder": [
    { slug: "prometheus-alert-rule-builder", text: "Build an alert that fires before a certificate expires." },
    { slug: "kubernetes-secret-decoder", text: "Take tls.crt out of a Kubernetes Secret, or build a TLS Secret." },
  ],
  "github-actions-cost-calculator": [
    { slug: "github-actions-workflow-checker", text: "Find jobs with no timeout, which can run and bill for up to six hours." },
    { slug: "cron-expression-explainer", text: "See how often a scheduled workflow really runs." },
  ],
  "kubernetes-rbac-generator": [
    { slug: "kubernetes-manifest-checker", text: "Check the workload that uses this ServiceAccount for probes, limits and root containers." },
    { slug: "kubernetes-secret-decoder", text: "Decode the Secrets this role can read, or build a new one." },
  ],
  "kubernetes-secret-decoder": [
    { slug: "kubernetes-rbac-generator", text: "Limit who can read the Secret, by name if possible." },
    { slug: "kubernetes-manifest-checker", text: "Find passwords written straight into env values instead of a Secret." },
  ],
  "eks-version-support-calculator": [
    { slug: "kubernetes-manifest-checker", text: "Find API versions the next Kubernetes version no longer serves." },
    { slug: "aws-cost-estimator", text: "Price the whole cluster: nodes, NAT gateways and load balancers." },
  ],
  "ingress-to-gateway-api": [
    { slug: "kubernetes-manifest-checker", text: "Check the Deployments behind these routes for missing probes and limits." },
    { slug: "kubernetes-yaml-to-helm-chart", text: "Package the manifests as a Helm chart with dev and prod values." },
  ],
  "docker-compose-to-kubernetes": [
    { slug: "kubernetes-yaml-to-helm-chart", text: "Package these manifests as a Helm chart with dev and prod values." },
    { slug: "kubernetes-manifest-checker", text: "Check them for missing probes, limits and root containers." },
  ],
  "kubernetes-yaml-to-helm-chart": [
    { slug: "kubernetes-manifest-checker", text: "Check the manifests for missing probes, limits and root containers first." },
    { slug: "kubernetes-resource-calculator", text: "Work out requests and limits, and how many pods fit on a node." },
  ],
  "kubernetes-manifest-checker": [
    { slug: "kubernetes-pod-troubleshooter", text: "The pod is already failing? Paste kubectl describe pod to find out why." },
    { slug: "github-repository-checkup", text: "Check every manifest in a public repository at once, with its Dockerfiles and workflows." },
    { slug: "kubernetes-yaml-to-helm-chart", text: "Turn the fixed manifests into a Helm chart." },
    { slug: "kubernetes-resource-calculator", text: "Pick requests and limits for the containers it flagged." },
  ],
  "kubernetes-resource-calculator": [
    { slug: "aws-cost-estimator", text: "Price the nodes you need on EC2 or EKS, per month." },
    { slug: "kubernetes-manifest-checker", text: "Check the rest of the manifest once the resources are set." },
  ],
  "github-repository-checkup": [
    { slug: "github-actions-workflow-checker", text: "Edit one workflow and see the findings change as you type." },
    { slug: "infrastructure-checkup", text: "Cover what a repository does not show: backups, access, monitoring and cost." },
  ],
  "dockerfile-checker": [
    { slug: "github-repository-checkup", text: "Check every Dockerfile, workflow and manifest in a public repository at once." },
    { slug: "docker-compose-to-kubernetes", text: "Move the Compose setup that runs this image to Kubernetes." },
    { slug: "github-actions-workflow-checker", text: "Check the workflow that builds and pushes the image." },
  ],
  "prometheus-alert-rule-builder": [
    { slug: "ssl-certificate-decoder", text: "Read a certificate's dates and chain before you write the expiry alert." },
    { slug: "uptime-error-budget-calculator", text: "Turn your availability target into allowed downtime and burn rates." },
    { slug: "infrastructure-checkup", text: "See what else is missing besides alerts: backups, releases, access and cost." },
  ],
  "uptime-error-budget-calculator": [
    { slug: "prometheus-alert-rule-builder", text: "Build the SLO burn-rate alerts that warn you before the budget runs out." },
    { slug: "infrastructure-checkup", text: "Find the gaps most likely to cause the next incident." },
  ],
  "s3-bucket-policy-generator": [
    { slug: "iam-policy-explainer", text: "Paste the generated policy to read it back statement by statement." },
    { slug: "github-oidc-trust-policy", text: "Let GitHub Actions deploy to the bucket without stored AWS keys." },
  ],
  "iam-policy-explainer": [
    { slug: "s3-bucket-policy-generator", text: "Generate a bucket policy for the common cases instead of writing it by hand." },
    { slug: "github-oidc-trust-policy", text: "Build a trust policy for GitHub Actions without access keys." },
  ],
  "github-oidc-trust-policy": [
    { slug: "iam-policy-explainer", text: "Read the trust policy back in plain English." },
    { slug: "github-actions-workflow-checker", text: "Check the workflow that assumes the role." },
  ],
  "github-actions-workflow-checker": [
    { slug: "github-repository-checkup", text: "Check every workflow in a public repository at once, with its Dockerfiles and manifests." },
    { slug: "github-oidc-trust-policy", text: "Replace long-lived AWS keys in the workflow with OIDC." },
    { slug: "github-actions-cost-calculator", text: "Work out what the workflow costs a month on each runner." },
    { slug: "cron-expression-explainer", text: "Check when a scheduled workflow will actually run." },
  ],
  "cron-expression-explainer": [
    { slug: "github-actions-workflow-checker", text: "Check the workflow that uses this schedule." },
  ],
  "terraform-plan-explainer": [
    { slug: "aws-cost-estimator", text: "Estimate what the new resources cost per month." },
    { slug: "iam-policy-explainer", text: "Read the IAM policies the plan creates." },
  ],
  "aws-cost-estimator": [
    { slug: "kubernetes-resource-calculator", text: "Work out how many pods fit on each node before you pick a size." },
    { slug: "cidr-subnet-calculator", text: "Plan the VPC and subnets the cluster will run in." },
  ],
  "cidr-subnet-calculator": [
    { slug: "aws-cost-estimator", text: "Price the instances or EKS cluster that will run in the VPC." },
    { slug: "terraform-plan-explainer", text: "Check the Terraform plan that creates the VPC before you apply it." },
  ],
  "infrastructure-checkup": [
    { slug: "uptime-error-budget-calculator", text: "Set an availability target and see how much downtime it allows." },
    { slug: "prometheus-alert-rule-builder", text: "Build the alert rules for the monitoring gaps it found." },
  ],
};

/**
 * Articles that go with each tool, by post slug, shown under the tool as "Guides". Best match first.
 * Checked against the published posts in tools.test.ts.
 */
export const toolGuides: Record<string, string[]> = {
  "nginx-config-checker": ["alb-502-bad-gateway-keep-alive", "socketio-chat-app-nginx-docker-kubernetes", "django-react-docker-compose-production", "ingress-nginx-retirement-gateway-api-migration", "tls-certificate-lifetime-47-days"],
  "kubernetes-pod-troubleshooter": ["kubernetes-crashloopbackoff", "kubernetes-oomkilled-exit-code-137", "kubernetes-imagepullbackoff", "kubernetes-pod-pending-failedscheduling", "kubernetes-liveness-readiness-startup-probes"],
  "mcp-config-checker": ["mcp-server-security-config", "ai-agent-kubernetes-read-only-access"],
  "ssl-certificate-decoder": ["tls-certificate-lifetime-47-days", "chrome-p-256-ca-certificates-march-2027"],
  "github-actions-cost-calculator": ["github-actions-vs-jenkins-small-team", "github-actions-lockfile"],
  "github-repository-checkup": ["github-actions-pin-commit-sha", "dependabot-alerts-paused-inactive-repositories", "shrink-ml-docker-image-multi-stage-build", "kubernetes-liveness-readiness-startup-probes"],
  "kubernetes-rbac-generator": ["kubernetes-forbidden-rbac-error", "ai-agent-kubernetes-read-only-access"],
  "kubernetes-secret-decoder": ["kubernetes-forbidden-rbac-error", "kubernetes-imagepullbackoff"],
  "eks-version-support-calculator": ["eks-cluster-cost-per-month", "eks-auto-mode-pricing"],
  "ingress-to-gateway-api": ["ingress-nginx-retirement-gateway-api-migration"],
  "docker-compose-to-kubernetes": ["do-you-need-kubernetes-small-team", "socketio-chat-app-nginx-docker-kubernetes"],
  "kubernetes-yaml-to-helm-chart": ["helm-chart-dev-prod-values", "helm-3-end-of-life-helm-4", "gitops-argocd-github-actions-eks"],
  "kubernetes-manifest-checker": ["docker-permission-denied-non-root-user", "kubernetes-1-38-upgrade", "kubernetes-liveness-readiness-startup-probes", "kubernetes-crashloopbackoff", "kubernetes-imagepullbackoff", "kind-multi-node-kubernetes-argocd"],
  "kubernetes-resource-calculator": ["kubernetes-oomkilled-exit-code-137", "kubernetes-pod-pending-failedscheduling", "eks-cluster-cost-per-month", "kubernetes-cpu-pressure-psi", "predictive-autoscaling-kubernetes-control-loop"],
  "dockerfile-checker": ["docker-permission-denied-non-root-user", "shrink-ml-docker-image-multi-stage-build", "secrets-in-docker-image-layers", "django-react-docker-compose-production"],
  "prometheus-alert-rule-builder": ["kubernetes-prometheus-alert-rules", "prometheus-grafana-docker-compose-alerts", "kubernetes-cpu-pressure-psi", "alb-502-bad-gateway-keep-alive"],
  "uptime-error-budget-calculator": ["kubernetes-prometheus-alert-rules", "azure-storage-outage-december-2026-lessons", "production-launch-checklist", "alb-502-bad-gateway-keep-alive"],
  "s3-bucket-policy-generator": ["terraform-remote-state-s3-locking", "mysql-backup-to-s3-bash-cron"],
  "iam-policy-explainer": ["aws-accessdenied-not-authorized-to-perform", "iam-passrole-explained", "github-actions-oidc-not-authorized-assumerolewithwebidentity"],
  "github-oidc-trust-policy": ["github-actions-aws-oidc-terraform", "github-actions-oidc-not-authorized-assumerolewithwebidentity", "github-actions-web-identity-token-could-not-be-validated", "ecs-fargate-github-actions-terraform"],
  "github-actions-workflow-checker": ["github-actions-pull-request-target-blocked", "github-app-token-without-private-key", "docker-hub-incorrect-username-or-password-github-actions", "github-actions-lockfile", "github-actions-pin-commit-sha", "github-actions-secrets-in-logs", "npm-trusted-publishing-token-deadline", "github-actions-node-20-deprecated", "how-this-site-is-built"],
  "cron-expression-explainer": ["mysql-backup-to-s3-bash-cron"],
  "terraform-plan-explainer": ["terraform-plan-forces-replacement", "terraform-minimal-refresh", "terraform-import-existing-aws-resources", "terraform-error-acquiring-state-lock", "hashicorp-breach-terraform-checklist", "terraform-templates-aws-starting-points"],
  "aws-cost-estimator": ["eks-cluster-cost-per-month", "ecs-fargate-pricing", "managed-kubernetes-pricing-eks-gke-aks", "aws-nat-gateway-cost", "aws-idle-resources-cost", "kubernetes-cross-az-traffic-cost", "ecs-or-eks-small-team"],
  "cidr-subnet-calculator": ["aws-3-tier-architecture-terraform", "aws-nat-gateway-cost"],
  "infrastructure-checkup": ["production-launch-checklist", "outsourcing-devops-cost", "freelance-devops-engineer-cost", "devops-vs-cloud-vs-platform-engineer-vs-sre"],
};

/**
 * The tools that go with an article: toolGuides read the other way round. A tool that lists the article
 * near the top comes first.
 */
export const toolsForPost = (post: string, limit = 2): Tool[] =>
  tools
    .map((tool) => ({ tool, rank: (toolGuides[tool.slug] ?? []).indexOf(post) }))
    .filter(({ rank }) => rank >= 0)
    .sort((a, b) => a.rank - b.rank)
    .slice(0, limit)
    .map(({ tool }) => tool);
