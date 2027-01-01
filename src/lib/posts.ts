import { tagSlug } from "./tag-slug";
export { tagSlug };
import type { Faq } from "@/lib/faq";
import { meta as shrinkMlImage } from "@/content/posts/shrink-ml-docker-image-multi-stage-build";
import { meta as oidcTerraform } from "@/content/posts/github-actions-aws-oidc-terraform";
import { meta as mysqlBackup } from "@/content/posts/mysql-backup-to-s3-bash-cron";
import { meta as gitopsArgo } from "@/content/posts/gitops-argocd-github-actions-eks";
import { meta as threeTier } from "@/content/posts/aws-3-tier-architecture-terraform";
import { meta as promGrafana } from "@/content/posts/prometheus-grafana-docker-compose-alerts";
import { meta as kindCluster } from "@/content/posts/kind-multi-node-kubernetes-argocd";
import { meta as actionsVsJenkins } from "@/content/posts/github-actions-vs-jenkins-small-team";
import { meta as eksCost } from "@/content/posts/eks-cluster-cost-per-month";
import { meta as predictScale } from "@/content/posts/predictive-autoscaling-kubernetes-control-loop";
import { meta as helmValues } from "@/content/posts/helm-chart-dev-prod-values";
import { meta as ecsFargate } from "@/content/posts/ecs-fargate-github-actions-terraform";
import { meta as needKubernetes } from "@/content/posts/do-you-need-kubernetes-small-team";
import { meta as freelanceCost } from "@/content/posts/freelance-devops-engineer-cost";
import { meta as ecsOrEks } from "@/content/posts/ecs-or-eks-small-team";
import { meta as launchChecklist } from "@/content/posts/production-launch-checklist";
import { meta as siteBuild } from "@/content/posts/how-this-site-is-built";
import { meta as tfState } from "@/content/posts/terraform-remote-state-s3-locking";
import { meta as tfTemplates } from "@/content/posts/terraform-templates-aws-starting-points";
import { meta as chatDeploy } from "@/content/posts/socketio-chat-app-nginx-docker-kubernetes";
import { meta as djangoProd } from "@/content/posts/django-react-docker-compose-production";
import { meta as oidcNotAuthorized } from "@/content/posts/github-actions-oidc-not-authorized-assumerolewithwebidentity";
import { meta as tfReplacement } from "@/content/posts/terraform-plan-forces-replacement";
import { meta as k8sAlerts } from "@/content/posts/kubernetes-prometheus-alert-rules";
import { meta as node20Deprecated } from "@/content/posts/github-actions-node-20-deprecated";
import { meta as tfLockError } from "@/content/posts/terraform-error-acquiring-state-lock";
import { meta as natCost } from "@/content/posts/aws-nat-gateway-cost";
import { meta as passRole } from "@/content/posts/iam-passrole-explained";
import { meta as crashLoop } from "@/content/posts/kubernetes-crashloopbackoff";
import { meta as imagePull } from "@/content/posts/kubernetes-imagepullbackoff";
import { meta as pinActions } from "@/content/posts/github-actions-pin-commit-sha";
import { meta as probes } from "@/content/posts/kubernetes-liveness-readiness-startup-probes";
import { meta as podPending } from "@/content/posts/kubernetes-pod-pending-failedscheduling";
import { meta as tfImport } from "@/content/posts/terraform-import-existing-aws-resources";
import { meta as idleCost } from "@/content/posts/aws-idle-resources-cost";
import { meta as oomKilled } from "@/content/posts/kubernetes-oomkilled-exit-code-137";
import { meta as accessDenied } from "@/content/posts/aws-accessdenied-not-authorized-to-perform";
import { meta as ingressRetired } from "@/content/posts/ingress-nginx-retirement-gateway-api-migration";
import { meta as autoMode } from "@/content/posts/eks-auto-mode-pricing";
import { meta as crossAz } from "@/content/posts/kubernetes-cross-az-traffic-cost";
import { meta as rbacForbidden } from "@/content/posts/kubernetes-forbidden-rbac-error";
import { meta as k8sPricing } from "@/content/posts/managed-kubernetes-pricing-eks-gke-aks";
import { meta as fargatePricing } from "@/content/posts/ecs-fargate-pricing";
import { meta as outsourceCost } from "@/content/posts/outsourcing-devops-cost";
import { meta as whichEngineer } from "@/content/posts/devops-vs-cloud-vs-platform-engineer-vs-sre";
import { meta as tokenInvalid } from "@/content/posts/github-actions-web-identity-token-could-not-be-validated";
import { meta as actionsLockfile } from "@/content/posts/github-actions-lockfile";
import { meta as prTargetBlocked } from "@/content/posts/github-actions-pull-request-target-blocked";
import { meta as mcpSecurity } from "@/content/posts/mcp-server-security-config";
import { meta as tls47Days } from "@/content/posts/tls-certificate-lifetime-47-days";
import { meta as k8s138 } from "@/content/posts/kubernetes-1-38-upgrade";
import { meta as npmTrusted } from "@/content/posts/npm-trusted-publishing-token-deadline";
import { meta as dockerNonRoot } from "@/content/posts/docker-permission-denied-non-root-user";
import { meta as rdsPg14 } from "@/content/posts/rds-postgresql-14-extended-support-cost";
import { meta as imageSecrets } from "@/content/posts/secrets-in-docker-image-layers";
import { meta as tfMinimalRefresh } from "@/content/posts/terraform-minimal-refresh";
import { meta as azureOutage } from "@/content/posts/azure-storage-outage-december-2026-lessons";
import { meta as helm3End } from "@/content/posts/helm-3-end-of-life-helm-4";
import { meta as pgRepack } from "@/content/posts/postgresql-19-repack-concurrently";
import { meta as dependabotPaused } from "@/content/posts/dependabot-alerts-paused-inactive-repositories";
import { meta as secretsInLogs } from "@/content/posts/github-actions-secrets-in-logs";
import { meta as aiAgentAccess } from "@/content/posts/ai-agent-kubernetes-read-only-access";
import { meta as alb502 } from "@/content/posts/alb-502-bad-gateway-keep-alive";
import { meta as chromeP256 } from "@/content/posts/chrome-p-256-ca-certificates-march-2027";
import { meta as hashicorpBreach } from "@/content/posts/hashicorp-breach-terraform-checklist";
import { meta as nodeJsonParse } from "@/content/posts/nodejs-json-parse-cve-2026-143945";
import { meta as cpuPressure } from "@/content/posts/kubernetes-cpu-pressure-psi";
import { meta as kubercDelete } from "@/content/posts/kubectl-kuberc-confirm-delete";
import { meta as opensshKeygen } from "@/content/posts/openssh-10-7-ssh-keygen-default";
import { meta as kernelReboot } from "@/content/posts/linux-cve-2026-98432-reboot";
import { meta as dockerHubLogin } from "@/content/posts/docker-hub-incorrect-username-or-password-github-actions";
import { meta as githubAppKeyless } from "@/content/posts/github-app-token-without-private-key";
import { meta as ghExpiringTokens } from "@/content/posts/github-cli-expiring-tokens";
import { meta as confusedTcp } from "@/content/posts/linux-confusedtcp-cve-2026-157840";
import { meta as ownerReference } from "@/content/posts/kubernetes-owner-reference-cve-2026-126533";
import { meta as dockerLocalhost } from "@/content/posts/docker-localhost-registry-http-https-client";
import { meta as ansibleSudoRs } from "@/content/posts/ansible-ubuntu-26-04-become-timeout";
import { meta as execFormat } from "@/content/posts/docker-exec-format-error-arm64-amd64";

export interface PostMeta {
  slug: string;
  title: string;
  /** Shorter title for search results (60 characters or fewer) when `title`, the on-page headline, is longer. */
  seoTitle?: string;
  description: string;
  date: string /* ISO yyyy-mm-dd */;
  /** ISO date of the last meaningful revision. Set it when you change an article's content. */
  updated?: string;
  tags: string[];
  readingMinutes: number;
  /** Id of the service in src/lib/services.ts this article leads to. Drives the call to action at the end. */
  service: string;
  /** Slug of the public project the article is built from, if any (src/lib/projects.ts). */
  project?: string;
  /** One sentence for the call to action: the reader's problem, and what I'd do about it. No results or guarantees. */
  cta: string;
  /**
   * The answer, first: 2–3 sentences shown at the top of the article and used in /llms.txt.
   * Search snippets and AI assistants quote the first clear answer on a page. Every figure
   * in it must appear in the article itself.
   */
  summary?: string;
  /**
   * Questions people search for, answered in plain text after the article, with FAQPage
   * structured data. Every figure in an answer must appear in the article itself.
   */
  faqs?: Faq[];
}

/** Every published article, newest first. */
export const posts: PostMeta[] = [
  dockerNonRoot,
  rdsPg14,
  npmTrusted,
  azureOutage,
  imageSecrets,
  tfMinimalRefresh,
  k8s138,
  actionsLockfile,
  mcpSecurity,
  tls47Days,
  prTargetBlocked,
  k8sPricing,
  fargatePricing,
  outsourceCost,
  whichEngineer,
  tokenInvalid,
  rbacForbidden,
  autoMode,
  crossAz,
  ingressRetired,
  oomKilled,
  accessDenied,
  podPending,
  tfImport,
  idleCost,
  imagePull,
  pinActions,
  probes,
  tfLockError,
  natCost,
  passRole,
  crashLoop,
  node20Deprecated,
  oidcNotAuthorized,
  tfReplacement,
  k8sAlerts,
  djangoProd,
  chatDeploy,
  tfTemplates,
  tfState,
  siteBuild,
  launchChecklist,
  ecsOrEks,
  freelanceCost,
  needKubernetes,
  ecsFargate,
  helmValues,
  predictScale,
  eksCost,
  actionsVsJenkins,
  gitopsArgo,
  threeTier,
  promGrafana,
  kindCluster,
  shrinkMlImage,
  oidcTerraform,
  mysqlBackup,
  alb502,
  secretsInLogs,
  aiAgentAccess,
  helm3End,
  dependabotPaused,
  pgRepack,
  chromeP256,
  hashicorpBreach,
  nodeJsonParse,
  cpuPressure,
  kubercDelete,
  opensshKeygen,
  kernelReboot,
  dockerHubLogin,
  githubAppKeyless,
  ghExpiringTokens,
  confusedTcp,
  ownerReference,
  dockerLocalhost,
  ansibleSudoRs,
  execFormat,
].sort((a, b) => b.date.localeCompare(a.date));

export const getPost = (slug: string): PostMeta | undefined => posts.find((post) => post.slug === slug);

/** The date search engines should treat as "last changed". */
export const lastModified = (post: PostMeta) => post.updated ?? post.date;

export interface TagInfo {
  name: string;
  slug: string;
  posts: PostMeta[];
}

/** Every tag in use, most-used first, then alphabetical. */
export const tags: TagInfo[] = [...new Set(posts.flatMap((post) => post.tags))]
  .map((name) => ({ name, slug: tagSlug(name), posts: posts.filter((post) => post.tags.includes(name)) }))
  .sort((a, b) => b.posts.length - a.posts.length || a.name.localeCompare(b.name));

export const getTag = (slug: string): TagInfo | undefined => tags.find((tag) => tag.slug === slug);

/**
 * A tag page is only worth indexing once it is more than a pointer to an article or two: a search result
 * that leads to a near-empty list helps nobody, and it competes with the articles themselves.
 */
export const isIndexableTag = (tag: TagInfo) => tag.posts.length >= 3;

/**
 * Articles to read next: built from the same project or leading to the same service count most,
 * then shared tags. Unrelated articles fill any gap, newest first.
 */
export function relatedPosts(post: PostMeta, limit = 3): PostMeta[] {
  return posts
    .filter((other) => other.slug !== post.slug)
    .map((other) => ({
      other,
      score:
        (post.project && other.project === post.project ? 3 : 0) +
        (other.service === post.service ? 2 : 0) +
        other.tags.filter((tag) => post.tags.includes(tag)).length,
    }))
    .sort((a, b) => b.score - a.score || b.other.date.localeCompare(a.other.date))
    .slice(0, limit)
    .map(({ other }) => other);
}

/**
 * The articles published just before and just after this one, for "previous / next" links.
 * `posts` is newest first, so the newer article sits one place earlier in the list.
 */
export function adjacentPosts(post: PostMeta): { newer?: PostMeta; older?: PostMeta } {
  const i = posts.findIndex((other) => other.slug === post.slug);
  if (i === -1) return {};
  return { newer: posts[i - 1], older: posts[i + 1] };
}
