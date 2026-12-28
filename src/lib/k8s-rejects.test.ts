import { describe, expect, it } from "vitest";
import { applyFixes, planFixes } from "./fixes";
import { MANIFEST_FIXES, manifestFindingIds } from "./k8s-fix";
import { checkManifest, type Finding } from "./k8s-manifest";
import { quantity } from "./k8s-rejects";

const find = (text: string, id: string): Finding[] => {
  const r = checkManifest(text);
  if ("error" in r) throw new Error(r.error);
  return r.findings.filter((f) => f.id === id);
};
const titles = (text: string, id: string) => find(text, id).map((f) => f.title);
const fixAll = (text: string) => {
  const plan = planFixes(text, MANIFEST_FIXES, manifestFindingIds);
  return applyFixes(text, MANIFEST_FIXES, manifestFindingIds, new Set(plan.map((p) => p.id)));
};

/** A Deployment with extra lines in its container (10 spaces deep) and pod spec (6 deep). */
const deployment = (container: string, pod = "") => `apiVersion: apps/v1
kind: Deployment
metadata:
  name: web
spec:
  selector:
    matchLabels:
      app: web
  template:
    metadata:
      labels:
        app: web
    spec:
${pod}      containers:
        - name: web
          image: nginx:1.27
${container}`;

describe("values of the wrong type", () => {
  it("asks for quotes around numbers and booleans in env, labels and args", () => {
    const text = deployment(`          args:
            - --port
            - 8080
          env:
            - name: PORT
              value: 8080 # the port
            - name: DEBUG
              value: yes
            - name: NAME
              value: web-1
            - name: QUOTED
              value: "8080"
            - name: TAGGED
              value: !!str 8080
`);
    expect(find(text, "string-type").map((f) => f.line)).toEqual([19, 22, 24]);
    const fixed = fixAll(text);
    expect(fixed).toContain('            - "8080"\n');
    expect(fixed).toContain('value: "8080" # the port');
    expect(fixed).toContain('value: "yes"');
    expect(find(fixed, "string-type")).toEqual([]);
  });

  it("covers ConfigMap data, annotations and commit hashes that look like numbers", () => {
    expect(titles("apiVersion: v1\nkind: ConfigMap\nmetadata:\n  name: c\n  annotations:\n    commit: 1234e56\ndata:\n  A: true\n  B: 1.2.3\n", "string-type")).toEqual([
      "annotations.commit needs quotes around 1234e56",
      "data.A needs quotes around true",
    ]);
  });

  it("wants numbers without quotes, and lists where a list belongs", () => {
    const text = deployment(`          command: npm start
          ports:
            - containerPort: "80"
`).replace("spec:\n  selector", 'spec:\n  replicas: "2"\n  selector');
    expect(titles(text, "number-type")).toEqual(["replicas must be a number, not text", "containerPort must be a number, not text"]);
    expect(titles(text, "list-type")).toEqual(["command must be a list"]);
    const fixed = fixAll(text);
    expect(fixed).toContain("replicas: 2\n");
    expect(fixed).toContain('command: ["npm", "start"]');
  });
});

describe("field names", () => {
  it("finds a misspelled field and one at the wrong level", () => {
    const text = deployment("          imagePullpolicy: Always\n          livenesProbe:\n            httpGet: {path: /, port: 80}\n", "      env: []\n      securityContext:\n        readOnlyRootFilesystem: true\n");
    expect(titles(text, "unknown-field").sort()).toEqual(["env is in the wrong place", "imagePullpolicy should be imagePullPolicy", "livenesProbe should be livenessProbe", "readOnlyRootFilesystem is in the wrong place"]);
    expect(fixAll(text)).toContain("          imagePullPolicy: Always\n          livenessProbe:\n");
  });

  it("says nothing about a field it does not know", () => {
    expect(find(deployment("          somethingNew: true\n", "      futureField: 1\n"), "unknown-field")).toEqual([]);
  });

  it("finds a key written twice", () => {
    const text = deployment("          env:\n            - name: A\n              value: a\n          env:\n            - name: B\n              value: b\n");
    expect(find(text, "duplicate-key").map((f) => [f.line, f.title])).toEqual([[20, "env is written twice in the same block"]]);
  });
});

describe("resources", () => {
  it("reads quantities as Kubernetes does", () => {
    expect([quantity("500m"), quantity("1Gi"), quantity("1e3"), quantity("0.5")]).toEqual([0.5, 2 ** 30, 1000, 0.5]);
    expect([quantity("512MB"), quantity("512 Mi"), quantity("1gb"), quantity("")]).toEqual([null, null, null, null]);
  });

  it("flags units that mean something else, once each", () => {
    const text = deployment("          resources:\n            requests:\n              memory: 256Mi\n            limits:\n              memory: 512m\n");
    expect(titles(text, "bad-quantity")).toEqual(["memory: 512m is less than a byte, not megabytes"]);
    expect(find(text, "limit-below-request")).toEqual([]);
    expect(fixAll(text)).toContain("              memory: 512Mi\n");
    expect(titles(deployment("          resources:\n            limits:\n              memory: 1GB\n"), "bad-quantity")).toEqual(["1GB is not an amount Kubernetes reads"]);
  });

  it("flags a limit below the request", () => {
    const text = deployment("          resources:\n            requests: {cpu: 500m, memory: 1Gi}\n            limits: {cpu: 200m, memory: 1024Mi}\n");
    expect(titles(text, "limit-below-request")).toEqual(["cpu limit 200m is below the request 500m"]);
  });
});

describe("references inside a pod", () => {
  it("wants every volumeMount to have a volume, claim templates included", () => {
    const mounts = "          volumeMounts:\n            - name: data\n              mountPath: /data\n";
    expect(titles(deployment(mounts), "volume-missing")).toEqual(["No volume is called data"]);
    expect(find(deployment(mounts, "      volumes:\n        - name: data\n          emptyDir: {}\n"), "volume-missing")).toEqual([]);
    const stateful = deployment(mounts).replace("kind: Deployment", "kind: StatefulSet").replace("  template:\n", "  volumeClaimTemplates:\n    - metadata:\n        name: data\n  template:\n");
    expect(find(stateful, "volume-missing")).toEqual([]);
  });

  it("wants a named probe port to exist", () => {
    const probe = "          readinessProbe:\n            httpGet: {path: /, port: http}\n";
    expect(titles(deployment(probe), "port-name")).toEqual(["readinessProbe uses port http, which this container does not have"]);
    expect(find(deployment(`          ports:\n            - name: http\n              containerPort: 80\n${probe}`), "port-name")).toEqual([]);
  });
});

describe("Jobs, schedules and selectors", () => {
  const cron = (schedule: string, extra = "") => `apiVersion: batch/v1
kind: CronJob
metadata:
  name: clean
spec:
  schedule: "${schedule}"
  jobTemplate:
    spec:
      template:
        spec:
${extra}          containers:
            - name: clean
              image: clean:1
`;

  it("wants a restartPolicy a Job can use, and adds one", () => {
    expect(titles(cron("0 3 * * *"), "restart-policy")).toEqual(["A Job needs a restartPolicy"]);
    expect(fixAll(cron("0 3 * * *"))).toContain("        spec:\n          restartPolicy: OnFailure\n          containers:");
    expect(find(cron("0 3 * * *", "          restartPolicy: Never\n"), "restart-policy")).toEqual([]);
    expect(titles(deployment("", "      restartPolicy: OnFailure\n"), "restart-policy")).toEqual(["restartPolicy: OnFailure is not allowed in a Deployment"]);
  });

  it("wants five fields and no time zone in a schedule", () => {
    expect(titles(cron("0 0 3 * * *"), "schedule")).toEqual(["The schedule has 6 fields instead of 5"]);
    expect(find(cron("TZ=Asia/Kolkata 0 3 * * *"), "schedule")[0].fix).toBe('schedule: "0 3 * * *"\ntimeZone: Asia/Kolkata');
    expect(find(cron("@daily"), "schedule")).toEqual([]);
  });

  it("adds a selector from the labels that do not change, and leaves patches alone", () => {
    const text = deployment("").replace("  selector:\n    matchLabels:\n      app: web\n", "").replace("        app: web\n", '        app: web\n        version: "3"\n');
    expect(titles(text, "no-selector")).toEqual(["No selector"]);
    expect(fixAll(text)).toContain("  selector:\n    matchLabels:\n      app: web\n  template:");
    expect(find("apiVersion: apps/v1\nkind: Deployment\nmetadata:\n  name: web\nspec:\n  replicas: 3\n", "no-selector")).toEqual([]);
  });
});

describe("Ingress, autoscaler and disruption budget", () => {
  it("completes an Ingress written the old way", () => {
    const text = `apiVersion: networking.k8s.io/v1
kind: Ingress
metadata:
  name: web
spec:
  rules:
    - host: https://shop.example.com/
      http:
        paths:
          - path: /
            backend:
              service:
                name: web
                port: 80
`;
    expect(find(text, "ingress-host")[0].fix).toBe("host: shop.example.com");
    expect(find(text, "ingress-path")).toHaveLength(2);
    expect(fixAll(text)).toContain("          - path: /\n            pathType: Prefix\n");
    expect(fixAll(text)).toContain("                port:\n                  number: 80\n");
  });

  const hpa = `---
apiVersion: autoscaling/v2
kind: HorizontalPodAutoscaler
metadata:
  name: web
spec:
  scaleTargetRef: {apiVersion: apps/v1, kind: Deployment, name: web}
  minReplicas: 2
  maxReplicas: 5
  metrics:
    - type: Resource
      resource: {name: cpu, target: {type: Utilization, averageUtilization: 70}}
`;

  it("says when an autoscaler has nothing to measure", () => {
    expect(titles(deployment("") + hpa, "hpa-no-request")).toEqual(["It cannot measure cpu: web has no cpu request"]);
    expect(find(deployment("          resources: {requests: {cpu: 100m}}\n") + hpa, "hpa-no-request")).toEqual([]);
    expect(titles(deployment("") + hpa.replace("maxReplicas: 5", "maxReplicas: 1"), "hpa-range")).toEqual(["maxReplicas 1 is below minReplicas 2"]);
    expect(find(deployment("").replace("spec:\n  selector", "spec:\n  replicas: 2\n  selector") + hpa, "hpa-replicas").map((f) => f.line)).toEqual([6]);
  });

  it("finds a budget that blocks every drain", () => {
    const pdb = (rule: string) => `---\napiVersion: policy/v1\nkind: PodDisruptionBudget\nmetadata:\n  name: web\nspec:\n  ${rule}\n  selector: {matchLabels: {app: web}}\n`;
    expect(find(deployment("") + pdb("minAvailable: 1"), "pdb-blocks")).toHaveLength(1);
    expect(find(deployment("") + pdb("maxUnavailable: 0"), "pdb-blocks")).toHaveLength(1);
    expect(find(deployment("") + pdb("maxUnavailable: 1"), "pdb-blocks")).toEqual([]);
    expect(find(deployment("") + hpa + pdb("minAvailable: 1"), "pdb-blocks")).toEqual([]);
  });
});
