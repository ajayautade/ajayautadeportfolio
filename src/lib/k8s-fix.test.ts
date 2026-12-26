import { describe, expect, it } from "vitest";
import { applyFixes, planFixes } from "./fixes";
import { MANIFEST_FIXES, manifestFindingIds } from "./k8s-fix";

const all = new Set(MANIFEST_FIXES.map((f) => f.id));
const correct = (text: string, ids?: string[]) => applyFixes(text, MANIFEST_FIXES, manifestFindingIds, ids ? new Set(ids) : all);
const plan = (text: string) => planFixes(text, MANIFEST_FIXES, manifestFindingIds);

const deployment = (container: string, spec = "") => `apiVersion: apps/v1
kind: Deployment
metadata:
  name: web
  namespace: shop
spec:
  replicas: 2
  selector:
    matchLabels:
      app: web
  template:
    metadata:
      labels:
        app: web
    spec:
${spec}      containers:
${container}`;

describe("containers", () => {
  it("fills in what is missing and keeps the rest as written", () => {
    const out = correct(deployment(`      - name: web # the shop
        image: shop:1.2
        ports:
        - containerPort: 8080
        env:
        - name: DB_PASSWORD
          value: hunter2
`));
    expect(out).toBe(deployment(`      - name: web # the shop
        image: shop:1.2
        ports:
        - containerPort: 8080
        env:
        - name: DB_PASSWORD
          valueFrom:
            secretKeyRef:
              name: web-secrets
              key: db-password
        resources:
          requests:
            cpu: 100m
            memory: 256Mi
          limits:
            memory: 256Mi
        readinessProbe:
          tcpSocket:
            port: 8080
          periodSeconds: 5
        securityContext:
          allowPrivilegeEscalation: false
          runAsNonRoot: true
`));
    expect(manifestFindingIds(out)).toEqual(["no-liveness"]);
    expect(correct(out)).toBe(out);
  });

  it("gives a command for the Secret without repeating the password", () => {
    const text = deployment("        - name: web\n          image: shop:1\n          env:\n            - name: API_TOKEN\n              value: abc123\n");
    const command = plan(text).find((o) => o.id === "plain-secret")?.command;
    expect(command).toBe("kubectl create secret generic web-secrets -n shop \\\n  --from-literal=api-token='<value>'");
  });

  it("adds a memory limit equal to the request, inside the blocks that are there", () => {
    const withLimits = correct(deployment("        - name: web\n          image: a:1\n          resources:\n            requests:\n              cpu: 1\n              memory: 1Gi\n            limits:\n              cpu: 2\n"), ["resources"]);
    expect(withLimits).toContain("            limits:\n              memory: 1Gi\n              cpu: 2");
    const without = correct(deployment("        - name: web\n          image: a:1\n          resources:\n            requests:\n              cpu: 1\n              memory: 1Gi\n          tty: true\n"), ["resources"]);
    expect(without).toContain("              memory: 1Gi\n            limits:\n              memory: 1Gi\n          tty: true");
    expect(correct(deployment("        - name: web\n          image: a:1\n          resources: {}\n"), ["resources"])).toContain("          resources:\n            requests:");
  });

  it("respects a choice the author made", () => {
    const text = deployment("        - name: web\n          image: a:1\n          securityContext:\n            allowPrivilegeEscalation: true\n            runAsUser: 0\n");
    expect(plan(text).map((o) => o.id)).not.toContain("privilege-escalation");
    expect(plan(text).map((o) => o.id)).not.toContain("root");
    const admin = deployment('        - name: web\n          image: a:1\n          securityContext:\n            capabilities:\n              add: ["SYS_ADMIN"]\n');
    expect(plan(admin).map((o) => o.id)).not.toContain("privilege-escalation");
  });

  it("does not guess a port, and asks no Job for a probe", () => {
    expect(plan(deployment("        - name: web\n          image: a:1\n")).map((o) => o.id)).not.toContain("readiness");
    const job = "apiVersion: batch/v1\nkind: Job\nmetadata:\n  name: j\nspec:\n  template:\n    spec:\n      restartPolicy: Never\n      containers:\n        - name: j\n          image: a:1\n          ports:\n            - containerPort: 80\n";
    expect(correct(job)).not.toContain("readinessProbe");
  });

  it("leaves templates, anchors, flow style and JSON alone", () => {
    const helm = deployment("        - name: {{ .Values.name }}\n          image: a:1\n");
    const anchor = deployment("        - &base\n          name: web\n          image: a:1\n        - <<: *base\n          name: two\n");
    const flow = deployment("        - {name: web, image: a:1}\n");
    const json = '{"apiVersion":"v1","kind":"Pod","metadata":{"name":"a"},"spec":{"containers":[{"name":"a","image":"a:1"}]}}';
    for (const text of [helm, anchor, flow, json]) expect(correct(text)).toBe(text);
  });
});

describe("API versions", () => {
  it("changes only the version where the fields are the same", () => {
    expect(correct("apiVersion: batch/v1beta1 # old\nkind: CronJob\nmetadata:\n  name: a\n", ["api-version"])).toBe("apiVersion: batch/v1 # old\nkind: CronJob\nmetadata:\n  name: a\n");
    expect(correct("apiVersion: policy/v1beta1\nkind: PodDisruptionBudget\nspec:\n  selector:\n    matchLabels:\n      a: b\n")).toContain("policy/v1\n");
    // In policy/v1 an empty selector means every pod, not none
    expect(correct("apiVersion: policy/v1beta1\nkind: PodDisruptionBudget\nspec:\n  selector: {}\n")).toContain("policy/v1beta1");
    expect(correct("apiVersion: apiextensions.k8s.io/v1beta1\nkind: CustomResourceDefinition\nmetadata:\n  name: a\n")).toContain("v1beta1");
  });

  it("rewrites an old Ingress", () => {
    const before = `apiVersion: extensions/v1beta1
kind: Ingress
metadata:
  name: shop
spec:
  backend:
    serviceName: fallback
    servicePort: 80
  rules:
    - host: shop.example.com
      http:
        paths:
          - path: /api # public
            backend:
              serviceName: api
              servicePort: http
          - backend:
              servicePort: 3000
              serviceName: "web"
`;
    expect(correct(before)).toBe(`apiVersion: networking.k8s.io/v1
kind: Ingress
metadata:
  name: shop
spec:
  defaultBackend:
    service:
      name: fallback
      port:
        number: 80
  rules:
    - host: shop.example.com
      http:
        paths:
          - path: /api # public
            pathType: ImplementationSpecific
            backend:
              service:
                name: api
                port:
                  name: http
          - backend:
              service:
                name: "web"
                port:
                  number: 3000
            pathType: ImplementationSpecific
`);
  });

  it("leaves an Ingress it can only rewrite in part", () => {
    const text = "apiVersion: networking.k8s.io/v1beta1\nkind: Ingress\nspec:\n  rules:\n    - http:\n        paths:\n          - path: /\n            backend: {serviceName: a, servicePort: 80}\n";
    expect(correct(text)).toBe(text);
  });

  it("adds the selector apps/v1 asks for", () => {
    const out = correct("apiVersion: extensions/v1beta1\nkind: Deployment\nmetadata:\n  name: a\nspec:\n  template:\n    metadata:\n      labels:\n        app: a\n        tier: web\n    spec:\n      containers: []\n", ["api-apps"]);
    expect(out).toContain("apiVersion: apps/v1\n");
    expect(out).toContain("spec:\n  selector:\n    matchLabels:\n      app: a\n      tier: web\n  template:");
  });
});
