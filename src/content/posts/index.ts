import type { ComponentType } from "react";
import type { Heading } from "@/components/blog/Prose";
import ShrinkMlImage, { headings as shrinkMlImageHeadings } from "./shrink-ml-docker-image-multi-stage-build";
import OidcTerraform, { headings as oidcTerraformHeadings } from "./github-actions-aws-oidc-terraform";
import MysqlBackup, { headings as mysqlBackupHeadings } from "./mysql-backup-to-s3-bash-cron";
import GitopsArgo, { headings as gitopsArgoHeadings } from "./gitops-argocd-github-actions-eks";
import ThreeTier, { headings as threeTierHeadings } from "./aws-3-tier-architecture-terraform";
import PromGrafana, { headings as promGrafanaHeadings } from "./prometheus-grafana-docker-compose-alerts";
import KindCluster, { headings as kindClusterHeadings } from "./kind-multi-node-kubernetes-argocd";
import ActionsVsJenkins, { headings as actionsVsJenkinsHeadings } from "./github-actions-vs-jenkins-small-team";
import EksCost, { headings as eksCostHeadings } from "./eks-cluster-cost-per-month";
import PredictScale, { headings as predictScaleHeadings } from "./predictive-autoscaling-kubernetes-control-loop";
import HelmValues, { headings as helmValuesHeadings } from "./helm-chart-dev-prod-values";
import EcsFargate, { headings as ecsFargateHeadings } from "./ecs-fargate-github-actions-terraform";
import NeedKubernetes, { headings as needKubernetesHeadings } from "./do-you-need-kubernetes-small-team";
import FreelanceCost, { headings as freelanceCostHeadings } from "./freelance-devops-engineer-cost";
import EcsOrEks, { headings as ecsOrEksHeadings } from "./ecs-or-eks-small-team";
import LaunchChecklist, { headings as launchChecklistHeadings } from "./production-launch-checklist";
import SiteBuild, { headings as siteBuildHeadings } from "./how-this-site-is-built";
import TfState, { headings as tfStateHeadings } from "./terraform-remote-state-s3-locking";
import TfTemplates, { headings as tfTemplatesHeadings } from "./terraform-templates-aws-starting-points";
import ChatDeploy, { headings as chatDeployHeadings } from "./socketio-chat-app-nginx-docker-kubernetes";
import DjangoProd, { headings as djangoProdHeadings } from "./django-react-docker-compose-production";
import OidcNotAuthorized, { headings as oidcNotAuthorizedHeadings } from "./github-actions-oidc-not-authorized-assumerolewithwebidentity";
import TfReplacement, { headings as tfReplacementHeadings } from "./terraform-plan-forces-replacement";
import K8sAlerts, { headings as k8sAlertsHeadings } from "./kubernetes-prometheus-alert-rules";
import Node20Deprecated, { headings as node20DeprecatedHeadings } from "./github-actions-node-20-deprecated";
import TfLockError, { headings as tfLockErrorHeadings } from "./terraform-error-acquiring-state-lock";
import NatCost, { headings as natCostHeadings } from "./aws-nat-gateway-cost";
import PassRole, { headings as passRoleHeadings } from "./iam-passrole-explained";
import CrashLoop, { headings as crashLoopHeadings } from "./kubernetes-crashloopbackoff";
import ImagePull, { headings as imagePullHeadings } from "./kubernetes-imagepullbackoff";
import PinActions, { headings as pinActionsHeadings } from "./github-actions-pin-commit-sha";
import Probes, { headings as probesHeadings } from "./kubernetes-liveness-readiness-startup-probes";
import PodPending, { headings as podPendingHeadings } from "./kubernetes-pod-pending-failedscheduling";
import TfImport, { headings as tfImportHeadings } from "./terraform-import-existing-aws-resources";
import IdleCost, { headings as idleCostHeadings } from "./aws-idle-resources-cost";
import OomKilled, { headings as oomKilledHeadings } from "./kubernetes-oomkilled-exit-code-137";
import AccessDenied, { headings as accessDeniedHeadings } from "./aws-accessdenied-not-authorized-to-perform";
import IngressRetired, { headings as ingressRetiredHeadings } from "./ingress-nginx-retirement-gateway-api-migration";
import AutoMode, { headings as autoModeHeadings } from "./eks-auto-mode-pricing";
import CrossAz, { headings as crossAzHeadings } from "./kubernetes-cross-az-traffic-cost";
import RbacForbidden, { headings as rbacForbiddenHeadings } from "./kubernetes-forbidden-rbac-error";
import K8sPricing, { headings as k8sPricingHeadings } from "./managed-kubernetes-pricing-eks-gke-aks";
import FargatePricing, { headings as fargatePricingHeadings } from "./ecs-fargate-pricing";
import OutsourceCost, { headings as outsourceCostHeadings } from "./outsourcing-devops-cost";
import WhichEngineer, { headings as whichEngineerHeadings } from "./devops-vs-cloud-vs-platform-engineer-vs-sre";
import TokenInvalid, { headings as tokenInvalidHeadings } from "./github-actions-web-identity-token-could-not-be-validated";
import ActionsLockfile, { headings as actionsLockfileHeadings } from "./github-actions-lockfile";
import PrTargetBlocked, { headings as prTargetBlockedHeadings } from "./github-actions-pull-request-target-blocked";
import McpSecurity, { headings as mcpSecurityHeadings } from "./mcp-server-security-config";
import Tls47Days, { headings as tls47DaysHeadings } from "./tls-certificate-lifetime-47-days";
import K8s138, { headings as k8s138Headings } from "./kubernetes-1-38-upgrade";
import NpmTrusted, { headings as npmTrustedHeadings } from "./npm-trusted-publishing-token-deadline";
import RdsPg14, { headings as rdsPg14Headings } from "./rds-postgresql-14-extended-support-cost";
import DockerNonRoot, { headings as dockerNonRootHeadings } from "./docker-permission-denied-non-root-user";
import ImageSecrets, { headings as imageSecretsHeadings } from "./secrets-in-docker-image-layers";
import TfMinimalRefresh, { headings as tfMinimalRefreshHeadings } from "./terraform-minimal-refresh";
import AzureOutage, { headings as azureOutageHeadings } from "./azure-storage-outage-december-2026-lessons";
import Helm3End, { headings as helm3EndHeadings } from "./helm-3-end-of-life-helm-4";
import PgRepack, { headings as pgRepackHeadings } from "./postgresql-19-repack-concurrently";
import DependabotPaused, { headings as dependabotPausedHeadings } from "./dependabot-alerts-paused-inactive-repositories";
import SecretsInLogs, { headings as secretsInLogsHeadings } from "./github-actions-secrets-in-logs";
import AiAgentAccess, { headings as aiAgentAccessHeadings } from "./ai-agent-kubernetes-read-only-access";
import Alb502, { headings as alb502Headings } from "./alb-502-bad-gateway-keep-alive";
import ChromeP256, { headings as chromeP256Headings } from "./chrome-p-256-ca-certificates-march-2027";
import HashicorpBreach, { headings as hashicorpBreachHeadings } from "./hashicorp-breach-terraform-checklist";
import NodeJsonParse, { headings as nodeJsonParseHeadings } from "./nodejs-json-parse-cve-2026-143945";
import CpuPressure, { headings as cpuPressureHeadings } from "./kubernetes-cpu-pressure-psi";
import KubercDelete, { headings as kubercDeleteHeadings } from "./kubectl-kuberc-confirm-delete";
import OpensshKeygen, { headings as opensshKeygenHeadings } from "./openssh-10-7-ssh-keygen-default";
import KernelReboot, { headings as kernelRebootHeadings } from "./linux-cve-2026-98432-reboot";
import DockerHubLogin, { headings as dockerHubLoginHeadings } from "./docker-hub-incorrect-username-or-password-github-actions";
import GithubAppKeyless, { headings as githubAppKeylessHeadings } from "./github-app-token-without-private-key";
import GhExpiringTokens, { headings as ghExpiringTokensHeadings } from "./github-cli-expiring-tokens";
import ConfusedTcp, { headings as confusedTcpHeadings } from "./linux-confusedtcp-cve-2026-157840";
import OwnerReference, { headings as ownerReferenceHeadings } from "./kubernetes-owner-reference-cve-2026-126533";
import DockerLocalhost, { headings as dockerLocalhostHeadings } from "./docker-localhost-registry-http-https-client";
import AnsibleSudoRs, { headings as ansibleSudoRsHeadings } from "./ansible-ubuntu-26-04-become-timeout";
import ExecFormat, { headings as execFormatHeadings } from "./docker-exec-format-error-arm64-amd64";

/** Article bodies by slug. Metadata lives in src/lib/posts.ts. */
export const postBodies: Record<string, { Body: ComponentType; headings: Heading[] }> = {
  "linux-confusedtcp-cve-2026-157840": { Body: ConfusedTcp, headings: confusedTcpHeadings },
  "kubernetes-owner-reference-cve-2026-126533": { Body: OwnerReference, headings: ownerReferenceHeadings },
  "docker-localhost-registry-http-https-client": { Body: DockerLocalhost, headings: dockerLocalhostHeadings },
  "ansible-ubuntu-26-04-become-timeout": { Body: AnsibleSudoRs, headings: ansibleSudoRsHeadings },
  "docker-exec-format-error-arm64-amd64": { Body: ExecFormat, headings: execFormatHeadings },
  "openssh-10-7-ssh-keygen-default": { Body: OpensshKeygen, headings: opensshKeygenHeadings },
  "linux-cve-2026-98432-reboot": { Body: KernelReboot, headings: kernelRebootHeadings },
  "docker-hub-incorrect-username-or-password-github-actions": { Body: DockerHubLogin, headings: dockerHubLoginHeadings },
  "github-app-token-without-private-key": { Body: GithubAppKeyless, headings: githubAppKeylessHeadings },
  "github-cli-expiring-tokens": { Body: GhExpiringTokens, headings: ghExpiringTokensHeadings },
  "chrome-p-256-ca-certificates-march-2027": { Body: ChromeP256, headings: chromeP256Headings },
  "hashicorp-breach-terraform-checklist": { Body: HashicorpBreach, headings: hashicorpBreachHeadings },
  "nodejs-json-parse-cve-2026-143945": { Body: NodeJsonParse, headings: nodeJsonParseHeadings },
  "kubernetes-cpu-pressure-psi": { Body: CpuPressure, headings: cpuPressureHeadings },
  "kubectl-kuberc-confirm-delete": { Body: KubercDelete, headings: kubercDeleteHeadings },
  "docker-permission-denied-non-root-user": { Body: DockerNonRoot, headings: dockerNonRootHeadings },
  "npm-trusted-publishing-token-deadline": { Body: NpmTrusted, headings: npmTrustedHeadings },
  "rds-postgresql-14-extended-support-cost": { Body: RdsPg14, headings: rdsPg14Headings },
  "secrets-in-docker-image-layers": { Body: ImageSecrets, headings: imageSecretsHeadings },
  "terraform-minimal-refresh": { Body: TfMinimalRefresh, headings: tfMinimalRefreshHeadings },
  "azure-storage-outage-december-2026-lessons": { Body: AzureOutage, headings: azureOutageHeadings },
  "helm-3-end-of-life-helm-4": { Body: Helm3End, headings: helm3EndHeadings },
  "postgresql-19-repack-concurrently": { Body: PgRepack, headings: pgRepackHeadings },
  "dependabot-alerts-paused-inactive-repositories": { Body: DependabotPaused, headings: dependabotPausedHeadings },
  "github-actions-secrets-in-logs": { Body: SecretsInLogs, headings: secretsInLogsHeadings },
  "alb-502-bad-gateway-keep-alive": { Body: Alb502, headings: alb502Headings },
  "ai-agent-kubernetes-read-only-access": { Body: AiAgentAccess, headings: aiAgentAccessHeadings },
  "github-actions-lockfile": { Body: ActionsLockfile, headings: actionsLockfileHeadings },
  "github-actions-pull-request-target-blocked": { Body: PrTargetBlocked, headings: prTargetBlockedHeadings },
  "mcp-server-security-config": { Body: McpSecurity, headings: mcpSecurityHeadings },
  "tls-certificate-lifetime-47-days": { Body: Tls47Days, headings: tls47DaysHeadings },
  "kubernetes-1-38-upgrade": { Body: K8s138, headings: k8s138Headings },
  "managed-kubernetes-pricing-eks-gke-aks": { Body: K8sPricing, headings: k8sPricingHeadings },
  "ecs-fargate-pricing": { Body: FargatePricing, headings: fargatePricingHeadings },
  "outsourcing-devops-cost": { Body: OutsourceCost, headings: outsourceCostHeadings },
  "devops-vs-cloud-vs-platform-engineer-vs-sre": { Body: WhichEngineer, headings: whichEngineerHeadings },
  "github-actions-web-identity-token-could-not-be-validated": { Body: TokenInvalid, headings: tokenInvalidHeadings },
  "kubernetes-forbidden-rbac-error": { Body: RbacForbidden, headings: rbacForbiddenHeadings },
  "eks-auto-mode-pricing": { Body: AutoMode, headings: autoModeHeadings },
  "kubernetes-cross-az-traffic-cost": { Body: CrossAz, headings: crossAzHeadings },
  "ingress-nginx-retirement-gateway-api-migration": { Body: IngressRetired, headings: ingressRetiredHeadings },
  "kubernetes-oomkilled-exit-code-137": { Body: OomKilled, headings: oomKilledHeadings },
  "aws-accessdenied-not-authorized-to-perform": { Body: AccessDenied, headings: accessDeniedHeadings },
  "kubernetes-pod-pending-failedscheduling": { Body: PodPending, headings: podPendingHeadings },
  "terraform-import-existing-aws-resources": { Body: TfImport, headings: tfImportHeadings },
  "aws-idle-resources-cost": { Body: IdleCost, headings: idleCostHeadings },
  "kubernetes-imagepullbackoff": { Body: ImagePull, headings: imagePullHeadings },
  "github-actions-pin-commit-sha": { Body: PinActions, headings: pinActionsHeadings },
  "kubernetes-liveness-readiness-startup-probes": { Body: Probes, headings: probesHeadings },
  "terraform-error-acquiring-state-lock": { Body: TfLockError, headings: tfLockErrorHeadings },
  "aws-nat-gateway-cost": { Body: NatCost, headings: natCostHeadings },
  "iam-passrole-explained": { Body: PassRole, headings: passRoleHeadings },
  "kubernetes-crashloopbackoff": { Body: CrashLoop, headings: crashLoopHeadings },
  "github-actions-node-20-deprecated": { Body: Node20Deprecated, headings: node20DeprecatedHeadings },
  "github-actions-oidc-not-authorized-assumerolewithwebidentity": { Body: OidcNotAuthorized, headings: oidcNotAuthorizedHeadings },
  "terraform-plan-forces-replacement": { Body: TfReplacement, headings: tfReplacementHeadings },
  "kubernetes-prometheus-alert-rules": { Body: K8sAlerts, headings: k8sAlertsHeadings },
  "shrink-ml-docker-image-multi-stage-build": { Body: ShrinkMlImage, headings: shrinkMlImageHeadings },
  "github-actions-aws-oidc-terraform": { Body: OidcTerraform, headings: oidcTerraformHeadings },
  "mysql-backup-to-s3-bash-cron": { Body: MysqlBackup, headings: mysqlBackupHeadings },
  "gitops-argocd-github-actions-eks": { Body: GitopsArgo, headings: gitopsArgoHeadings },
  "aws-3-tier-architecture-terraform": { Body: ThreeTier, headings: threeTierHeadings },
  "prometheus-grafana-docker-compose-alerts": { Body: PromGrafana, headings: promGrafanaHeadings },
  "kind-multi-node-kubernetes-argocd": { Body: KindCluster, headings: kindClusterHeadings },
  "github-actions-vs-jenkins-small-team": { Body: ActionsVsJenkins, headings: actionsVsJenkinsHeadings },
  "eks-cluster-cost-per-month": { Body: EksCost, headings: eksCostHeadings },
  "predictive-autoscaling-kubernetes-control-loop": { Body: PredictScale, headings: predictScaleHeadings },
  "helm-chart-dev-prod-values": { Body: HelmValues, headings: helmValuesHeadings },
  "ecs-fargate-github-actions-terraform": { Body: EcsFargate, headings: ecsFargateHeadings },
  "do-you-need-kubernetes-small-team": { Body: NeedKubernetes, headings: needKubernetesHeadings },
  "freelance-devops-engineer-cost": { Body: FreelanceCost, headings: freelanceCostHeadings },
  "ecs-or-eks-small-team": { Body: EcsOrEks, headings: ecsOrEksHeadings },
  "production-launch-checklist": { Body: LaunchChecklist, headings: launchChecklistHeadings },
  "how-this-site-is-built": { Body: SiteBuild, headings: siteBuildHeadings },
  "terraform-remote-state-s3-locking": { Body: TfState, headings: tfStateHeadings },
  "terraform-templates-aws-starting-points": { Body: TfTemplates, headings: tfTemplatesHeadings },
  "socketio-chat-app-nginx-docker-kubernetes": { Body: ChatDeploy, headings: chatDeployHeadings },
  "django-react-docker-compose-production": { Body: DjangoProd, headings: djangoProdHeadings },
};
