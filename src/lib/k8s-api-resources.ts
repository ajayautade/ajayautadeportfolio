/**
 * The resources built into the Kubernetes API server: API group, scope, subresources and verbs.
 * Taken from the discovery files in the kubernetes/kubernetes repository, branch release-1.38
 * (api/discovery/api__v1.json and api/discovery/aggregated_v2.json), read on 2026-12-22.
 * RBAC ignores the API version, so only the group is listed.
 */

type Row = [group: string, name: string, kind: string, namespaced: 0 | 1, subresources: string, shortNames: string, verbs?: string];

/** Verbs almost every top-level resource supports. Rows list verbs only when they differ. */
const STANDARD_VERBS = "create,delete,deletecollection,get,list,patch,update,watch";
/** Verbs of a status or scale subresource. Others are written as name=verb,verb. */
const SUBRESOURCE_VERBS = "get,patch,update";

// prettier-ignore
const ROWS: Row[] = [
  ["", "bindings", "Binding", 1, "", "", "create"],
  ["", "componentstatuses", "ComponentStatus", 0, "", "cs", "get,list"],
  ["", "configmaps", "ConfigMap", 1, "", "cm"],
  ["", "endpoints", "Endpoints", 1, "", "ep"],
  ["", "events", "Event", 1, "", "ev"],
  ["", "limitranges", "LimitRange", 1, "", "limits"],
  ["", "namespaces", "Namespace", 0, "finalize=update status", "ns", "create,delete,get,list,patch,update,watch"],
  ["", "nodes", "Node", 0, "proxy=create,delete,get,patch,update status", "no"],
  ["", "persistentvolumeclaims", "PersistentVolumeClaim", 1, "status", "pvc"],
  ["", "persistentvolumes", "PersistentVolume", 0, "status", "pv"],
  ["", "pods", "Pod", 1, "attach=create,get binding=create dynamic ephemeralcontainers eviction=create exec=create,get log=get portforward=create,get proxy=create,delete,get,patch,update resize status", "po"],
  ["", "podtemplates", "PodTemplate", 1, "", ""],
  ["", "replicationcontrollers", "ReplicationController", 1, "scale status", "rc"],
  ["", "resourcequotas", "ResourceQuota", 1, "status", "quota"],
  ["", "secrets", "Secret", 1, "", ""],
  ["", "serviceaccounts", "ServiceAccount", 1, "token=create", "sa"],
  ["", "services", "Service", 1, "proxy=create,delete,get,patch,update status", "svc"],
  ["admissionregistration.k8s.io", "mutatingadmissionpolicies", "MutatingAdmissionPolicy", 0, "", ""],
  ["admissionregistration.k8s.io", "mutatingadmissionpolicybindings", "MutatingAdmissionPolicyBinding", 0, "", ""],
  ["admissionregistration.k8s.io", "mutatingwebhookconfigurations", "MutatingWebhookConfiguration", 0, "", ""],
  ["admissionregistration.k8s.io", "validatingadmissionpolicies", "ValidatingAdmissionPolicy", 0, "status", ""],
  ["admissionregistration.k8s.io", "validatingadmissionpolicybindings", "ValidatingAdmissionPolicyBinding", 0, "", ""],
  ["admissionregistration.k8s.io", "validatingwebhookconfigurations", "ValidatingWebhookConfiguration", 0, "", ""],
  ["apiextensions.k8s.io", "customresourcedefinitions", "CustomResourceDefinition", 0, "status", "crd crds"],
  ["apiregistration.k8s.io", "apiservices", "APIService", 0, "status", ""],
  ["apps", "controllerrevisions", "ControllerRevision", 1, "", ""],
  ["apps", "daemonsets", "DaemonSet", 1, "status", "ds"],
  ["apps", "deployments", "Deployment", 1, "scale status", "deploy"],
  ["apps", "replicasets", "ReplicaSet", 1, "scale status", "rs"],
  ["apps", "statefulsets", "StatefulSet", 1, "scale status", "sts"],
  ["authentication.k8s.io", "selfsubjectreviews", "SelfSubjectReview", 0, "", "", "create"],
  ["authentication.k8s.io", "tokenreviews", "TokenReview", 0, "", "", "create"],
  ["authorization.k8s.io", "localsubjectaccessreviews", "LocalSubjectAccessReview", 1, "", "", "create"],
  ["authorization.k8s.io", "selfsubjectaccessreviews", "SelfSubjectAccessReview", 0, "", "", "create"],
  ["authorization.k8s.io", "selfsubjectrulesreviews", "SelfSubjectRulesReview", 0, "", "", "create"],
  ["authorization.k8s.io", "subjectaccessreviews", "SubjectAccessReview", 0, "", "", "create"],
  ["autoscaling", "horizontalpodautoscalers", "HorizontalPodAutoscaler", 1, "status", "hpa"],
  ["batch", "cronjobs", "CronJob", 1, "status", "cj"],
  ["batch", "jobs", "Job", 1, "status", ""],
  ["certificates.k8s.io", "certificatesigningrequests", "CertificateSigningRequest", 0, "approval status", "csr"],
  ["certificates.k8s.io", "clustertrustbundles", "ClusterTrustBundle", 0, "", ""],
  ["certificates.k8s.io", "podcertificaterequests", "PodCertificateRequest", 1, "status", ""],
  ["coordination.k8s.io", "leasecandidates", "LeaseCandidate", 1, "", ""],
  ["coordination.k8s.io", "leases", "Lease", 1, "", ""],
  ["discovery.k8s.io", "endpointslices", "EndpointSlice", 1, "", ""],
  ["events.k8s.io", "events", "Event", 1, "", "ev"],
  ["flowcontrol.apiserver.k8s.io", "flowschemas", "FlowSchema", 0, "status", ""],
  ["flowcontrol.apiserver.k8s.io", "prioritylevelconfigurations", "PriorityLevelConfiguration", 0, "status", ""],
  ["internal.apiserver.k8s.io", "storageversions", "StorageVersion", 0, "status", ""],
  ["lifecycle.k8s.io", "evictionrequests", "EvictionRequest", 1, "status", ""],
  ["lifecycle.k8s.io", "evictions", "Eviction", 1, "status", ""],
  ["networking.k8s.io", "ingressclasses", "IngressClass", 0, "", ""],
  ["networking.k8s.io", "ingresses", "Ingress", 1, "status", "ing"],
  ["networking.k8s.io", "ipaddresses", "IPAddress", 0, "", "ip"],
  ["networking.k8s.io", "networkpolicies", "NetworkPolicy", 1, "", "netpol"],
  ["networking.k8s.io", "servicecidrs", "ServiceCIDR", 0, "status", ""],
  ["node.k8s.io", "runtimeclasses", "RuntimeClass", 0, "", ""],
  ["policy", "poddisruptionbudgets", "PodDisruptionBudget", 1, "status", "pdb"],
  ["rbac.authorization.k8s.io", "clusterrolebindings", "ClusterRoleBinding", 0, "", ""],
  ["rbac.authorization.k8s.io", "clusterroles", "ClusterRole", 0, "", ""],
  ["rbac.authorization.k8s.io", "rolebindings", "RoleBinding", 1, "", ""],
  ["rbac.authorization.k8s.io", "roles", "Role", 1, "", ""],
  ["resource.k8s.io", "deviceclasses", "DeviceClass", 0, "", ""],
  ["resource.k8s.io", "devicetaintrules", "DeviceTaintRule", 0, "status", ""],
  ["resource.k8s.io", "resourceclaims", "ResourceClaim", 1, "status", ""],
  ["resource.k8s.io", "resourceclaimtemplates", "ResourceClaimTemplate", 1, "", ""],
  ["resource.k8s.io", "resourcepoolstatusrequests", "ResourcePoolStatusRequest", 0, "status", ""],
  ["resource.k8s.io", "resourceslices", "ResourceSlice", 0, "", ""],
  ["scheduling.k8s.io", "compositepodgroups", "CompositePodGroup", 1, "status", ""],
  ["scheduling.k8s.io", "podgroups", "PodGroup", 1, "status", ""],
  ["scheduling.k8s.io", "priorityclasses", "PriorityClass", 0, "", "pc"],
  ["scheduling.k8s.io", "workloads", "Workload", 1, "", ""],
  ["storage.k8s.io", "csidrivers", "CSIDriver", 0, "", ""],
  ["storage.k8s.io", "csinodes", "CSINode", 0, "status", ""],
  ["storage.k8s.io", "csistoragecapacities", "CSIStorageCapacity", 1, "", ""],
  ["storage.k8s.io", "storageclasses", "StorageClass", 0, "", "sc"],
  ["storage.k8s.io", "volumeattachments", "VolumeAttachment", 0, "status", ""],
  ["storage.k8s.io", "volumeattributesclasses", "VolumeAttributesClass", 0, "", "vac"],
  ["storagemigration.k8s.io", "storageversionmigrations", "StorageVersionMigration", 0, "status", ""],
];

export interface K8sResource {
  group: string;
  /** Plural lower-case name, as RBAC wants it. */
  name: string;
  kind: string;
  namespaced: boolean;
  verbs: string[];
  subresources: Record<string, string[]>;
  shortNames: string[];
}

export const K8S_RESOURCES: K8sResource[] = ROWS.map(([group, name, kind, namespaced, subs, short, verbs]) => ({
  group,
  name,
  kind,
  namespaced: namespaced === 1,
  verbs: (verbs ?? STANDARD_VERBS).split(","),
  subresources: Object.fromEntries(
    subs
      .split(" ")
      .filter(Boolean)
      .map((s) => {
        const [sub, list] = s.split("=");
        return [sub, (list ?? SUBRESOURCE_VERBS).split(",")];
      }),
  ),
  shortNames: short.split(" ").filter(Boolean),
}));

/** API groups served by the API server itself. "" is the core group (Pods, Services, Secrets). */
export const K8S_GROUPS: ReadonlySet<string> = new Set(K8S_RESOURCES.map((r) => r.group));
