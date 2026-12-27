import { describe, expect, it } from "vitest";
import { cleanPaste, detectFile, detectLine } from "./paste";
import { handOff, takeHandOff } from "./handoff";
import { getTool } from "./tools";

const deployment = `apiVersion: apps/v1
kind: Deployment
metadata:
  name: web`;

describe("cleanPaste", () => {
  it("takes the file out of a Markdown code fence", () => {
    expect(cleanPaste("```yaml\na: 1\nb: 2\n```")).toBe("a: 1\nb: 2");
    expect(cleanPaste("\n~~~\nFROM node:24\n~~~\n")).toBe("FROM node:24");
    expect(cleanPaste("  ```dockerfile\nFROM node:24\n  ```")).toBe("FROM node:24");
  });

  it("leaves a file that only contains a fence alone", () => {
    const text = "data:\n  README: |\n    ```\n    code\n    ```\nmore: 1";
    expect(cleanPaste(text)).toBe(text);
    const two = "```\na\n```\ntext\n```\nb\n```";
    expect(cleanPaste(two)).toBe(two);
  });

  it("repairs spaces and line ends from web pages and Windows", () => {
    expect(cleanPaste("\ufeffa:\r\n\u00a0\u00a0b: 1\r\n")).toBe("a:\n  b: 1\n");
    expect(cleanPaste("a\u200b: 1")).toBe("a: 1");
  });

  it("keeps ordinary text, tabs and trailing line ends", () => {
    expect(cleanPaste("a:\n\tb: 1\n\n")).toBe("a:\n\tb: 1\n\n");
    expect(cleanPaste("")).toBe("");
  });
});

describe("detectFile", () => {
  const cases: [string, string][] = [
    ["dockerfile-checker", "# build\nFROM node:24 AS build\nWORKDIR /app\nRUN npm ci"],
    ["github-actions-workflow-checker", "name: CI\non: push\njobs:\n  a:\n    runs-on: ubuntu-latest\n    steps:\n      - run: make"],
    ["kubernetes-manifest-checker", deployment],
    ["kubernetes-manifest-checker", `${deployment}\n---\napiVersion: v1\nkind: Secret`],
    ["kubernetes-manifest-checker", '{"apiVersion":"v1","kind":"Pod","spec":{"containers":[]}}'],
    ["kubernetes-secret-decoder", "apiVersion: v1\nkind: Secret\ndata:\n  a: aGk="],
    ["kubernetes-secret-decoder", "apiVersion: v1\nkind: List\nitems:\n- apiVersion: v1\n  kind: Secret\n  data: {}"],
    ["ingress-to-gateway-api", "apiVersion: networking.k8s.io/v1\nkind: Ingress"],
    ["kubernetes-rbac-generator", "apiVersion: v1\nkind: ServiceAccount\n---\napiVersion: rbac.authorization.k8s.io/v1\nkind: Role"],
    ["kubernetes-rbac-generator", 'Error from server (Forbidden): pods is forbidden: User "system:serviceaccount:shop:ci" cannot list resource "pods" in API group "" in the namespace "shop"'],
    ["prometheus-alert-rule-builder", "groups:\n  - name: a\n    rules:\n      - alert: Down\n        expr: up == 0"],
    ["prometheus-alert-rule-builder", "apiVersion: monitoring.coreos.com/v1\nkind: PrometheusRule"],
    ["docker-compose-to-kubernetes", "services:\n  web:\n    image: nginx"],
    ["nginx-config-checker", "server {\n  listen 80;\n  location / {\n    return 200;\n  }\n}"],
    ["nginx-config-checker", "location /api/ {\n  proxy_pass http://app:3000/;\n}"],
    ["kubernetes-manifest-checker", "apiVersion: v1\nkind: ConfigMap\ndata:\n  a.conf: |\n    server {\n      listen 80;\n    }"],
    ["mcp-config-checker", '{"mcpServers": {"a": {"command": "npx"}}}'],
    ["mcp-config-checker", '{"servers": {"a": {"url": "https://example.com/mcp"}}}'],
    ["iam-policy-explainer", '{"Version":"2012-10-17","Statement":[{"Effect":"Allow","Action":"*"}]}'],
    ["terraform-plan-explainer", '{"format_version":"1.2","resource_changes":[]}'],
    ["terraform-plan-explainer", "  # aws_instance.web will be created\n  + resource \"aws_instance\" \"web\" {"],
    ["terraform-plan-explainer", "2026-12-26T07:00:00.0000000Z Plan: 1 to add, 0 to change, 0 to destroy."],
    ["ssl-certificate-decoder", "-----BEGIN CERTIFICATE-----\nMIIB\n-----END CERTIFICATE-----"],
    ["ssl-certificate-decoder", "-----BEGIN CERTIFICATE REQUEST-----\nMIIB\n-----END CERTIFICATE REQUEST-----"],
    ["kubernetes-pod-troubleshooter", "Name:         web-1\nNamespace:    shop\nStatus:       Running\nEvents:"],
    ["kubernetes-pod-troubleshooter", "NAME    READY   STATUS    RESTARTS   AGE\nweb-1   0/1     Error     3          2m"],
    ["kubernetes-pod-troubleshooter", 'Back-off pulling image "nginx:nope": ImagePullBackOff'],
  ];
  it.each(cases)("finds %s", (slug, text) => {
    expect(detectFile(text)?.slug).toBe(slug);
    expect(getTool(slug)).toBeDefined();
  });

  it("says nothing when it cannot tell", () => {
    for (const text of ["", "  \n", "how do I fix my docker build?", "stages: [build]\nbuild:\n  script: [make]", 'resource "aws_s3_bucket" "a" {\n  bucket = "x"\n}', '{"a": 1}', "[]"]) {
      expect(detectFile(text)).toBeNull();
    }
  });
});

describe("detectLine", () => {
  it("recognises what the calculators take", () => {
    expect(detectLine("https://github.com/argoproj/argo-cd/tree/master")).toMatchObject({ slug: "github-repository-checkup", params: { repo: "argoproj/argo-cd" } });
    expect(detectLine("github.com/a/b.git")).toMatchObject({ params: { repo: "a/b" } });
    expect(detectLine("10.0.0.0/16")).toMatchObject({ slug: "cidr-subnet-calculator", params: { cidr: "10.0.0.0/16" } });
    expect(detectLine("2001:db8::/48")).toMatchObject({ slug: "cidr-subnet-calculator" });
    expect(detectLine("*/5 * * * *")).toMatchObject({ slug: "cron-expression-explainer" });
    expect(detectLine("0 9 ? * MON-FRI *")).toMatchObject({ slug: "cron-expression-explainer" });
    expect(detectLine("0 2 * * * root /opt/backup.sh")).toMatchObject({ slug: "cron-expression-explainer", params: { cron: "0 2 * * * root /opt/backup.sh" } });
    for (const block of ["10.0.0.0 255.255.0.0", "10.0.0.1 - 10.0.0.50"]) expect(detectLine(block)).toMatchObject({ slug: "cidr-subnet-calculator", params: { cidr: block } });
    expect(detectLine("rate(5 minutes)")).toMatchObject({ slug: "cron-expression-explainer" });
  });

  it("leaves a search alone", () => {
    for (const text of ["", "subnet", "iam policy", "kubernetes 1 38 upgrade cost", "how to pin actions in github", "s3", "ci/cd"]) expect(detectLine(text)).toBeNull();
  });
});

describe("handOff", () => {
  it("gives the text once, and only to the tool it was sent to", () => {
    handOff("dockerfile-checker", "FROM a");
    expect(takeHandOff("dockerfile-checker")).toBe("FROM a");
    expect(takeHandOff("dockerfile-checker")).toBeNull();
    handOff("dockerfile-checker", "FROM a");
    expect(takeHandOff("iam-policy-explainer")).toBeNull();
    expect(takeHandOff("dockerfile-checker")).toBeNull();
  });
});

it("sends Terraform and CloudFormation policies, and a container's start error, to the tool that reads them", () => {
  expect(detectFile('data "aws_iam_policy_document" "x" {\n  statement {}\n}')?.slug).toBe("iam-policy-explainer");
  expect(detectFile("Resources:\n  P:\n    Properties:\n      PolicyDocument:\n        Statement: []")?.slug).toBe("iam-policy-explainer");
  expect(detectFile("exec /start.sh: no such file or directory")?.slug).toBe("kubernetes-pod-troubleshooter");
});
