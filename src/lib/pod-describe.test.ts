import { describe, expect, it } from "vitest";
import { parseAge, readPodInput, type Pod } from "./pod-describe";
import { POD_EXAMPLES } from "./pod-examples";

const example = (label: string) => POD_EXAMPLES.find((e) => e.label === label)!.text;

function pods(text: string): Pod[] {
  const input = readPodInput(text);
  if (input.kind !== "pods") throw new Error(`read as ${input.kind}`);
  return input.pods;
}

describe("parseAge", () => {
  it("reads kubectl's ages", () => {
    expect(parseAge("45s")).toBe(45);
    expect(parseAge("3m20s")).toBe(200);
    expect(parseAge("2d3h")).toBe(183_600);
    expect(parseAge("<unknown>")).toBeUndefined();
    expect(parseAge("")).toBeUndefined();
  });
});

describe("kubectl describe pod", () => {
  it("reads the pod, its container and the last run", () => {
    const [pod] = pods(example("Crash loop"));
    expect(pod).toMatchObject({ name: "api-7c9d5b6f4d-x2k8p", namespace: "shop", node: "ip-10-0-12-7.ec2.internal", status: "Running" });
    expect(pod.containers).toHaveLength(1);
    const [c] = pod.containers;
    expect(c).toMatchObject({ name: "api", kind: "main", restarts: 6, ready: false, ports: ["8080"], limits: { memory: "256Mi" }, requests: { cpu: "100m", memory: "256Mi" } });
    expect(c.state).toMatchObject({ kind: "Waiting", reason: "CrashLoopBackOff" });
    expect(c.last).toMatchObject({ kind: "Terminated", reason: "OOMKilled", exitCode: 137, ranFor: 165 });
    expect(pod.conditions.Ready).toBe("False");
  });

  it("reads events with counts, and moves the container name out of the message", () => {
    const [pod] = pods(example("Crash loop"));
    expect(pod.events).toHaveLength(3);
    expect(pod.events[2]).toMatchObject({ type: "Warning", reason: "BackOff", count: 31, from: "kubelet", container: "api" });
    expect(pod.events[2].message).toMatch(/^Back-off restarting/);
  });

  it("reads probes and their ports", () => {
    const [c] = pods(example("Failing probe"))[0].containers;
    expect(c.probes.Liveness).toEqual({ target: "http-get http://:8080/healthz", port: "8080", delay: 10, timeout: 1, period: 10, failures: 3 });
  });

  it("reads the older probe format with #success and #failure", () => {
    const text = example("Failing probe").replace(/successThreshold=(\d+) failureThreshold=(\d+)/g, "#success=$1 #failure=$2");
    expect(pods(text)[0].containers[0].probes.Liveness?.failures).toBe(3);
  });

  it("copes with a prompt, Windows line ends, colours, tabs, quoting and indentation", () => {
    const plain = pods(example("Crash loop"))[0];
    const strip = (pod: Pod) => JSON.stringify(pod).replace(/"(?:line|statusLine)":\d+,?/g, "");
    const versions = [
      `$ kubectl describe pod api-7c9d5b6f4d-x2k8p -n shop\n${example("Crash loop")}`,
      example("Crash loop").replace(/\n/g, "\r\n"),
      example("Crash loop").replace("CrashLoopBackOff", "\u001b[31mCrashLoopBackOff\u001b[0m"),
      example("Crash loop").replace(/^/gm, "    "),
      example("Crash loop").replace(/^/gm, "> "),
      example("Crash loop").replace(/: {2,}/g, ":\t"),
    ];
    for (const text of versions) expect(strip(pods(text)[0])).toBe(strip(plain));
  });

  it("keeps the lines of a long message together, even when they start in column 0", () => {
    const text = example("Crash loop").replace("      Exit Code:    137", "      Message:      panic: no config\ngoroutine 1 [running]:\n\tmain.go:12\nStatus: broken\n      Exit Code:    2");
    const [pod] = pods(text);
    expect(pod.status).toBe("Running");
    expect(pod.containers[0].last).toMatchObject({ exitCode: 2, ranFor: 165 });
    expect(pod.containers[0].last?.message).toContain("goroutine 1");
    expect(pod.containers[0].restarts).toBe(6);
  });

  it("joins an event message that runs over several lines, but not what was copied after it", () => {
    const text = `${example("Crash loop")}\nsecond line\n\n$ kubectl get deployments\nNAME  READY`;
    const last = pods(text)[0].events.at(-1)!;
    expect(last.message).toMatch(/second line$/);
    const direct = `${example("Crash loop")}\nuser@host:~$ kubectl get deployments\nNAME  READY`;
    expect(pods(direct)[0].events.at(-1)!.message).not.toContain("NAME");
  });

  it("reads several pods, and tells apart what is not a pod", () => {
    const input = readPodInput(`${example("Crash loop")}\n\n\n${example("Pending")}\n\nName:  api\nNamespace:  shop\nSelector:  app=api\nReplicas:  1 desired\nStrategyType:  RollingUpdate\nPod Template:\n  Containers:\n   api:\n    Image:  x\nEvents:  <none>`);
    if (input.kind !== "pods") throw new Error(input.kind);
    expect(input.pods.map((p) => p.name)).toEqual(["api-7c9d5b6f4d-x2k8p", "reports-6b8f9c7d5-qq7lm"]);
    expect(input.others).toMatchObject([{ kind: "Deployment", name: "api" }]);
  });

  it("never keeps environment values, commands, labels or annotations", () => {
    const text = example("Crash loop").replace("    Environment:  <none>", "    Environment:\n      DB_PASSWORD:  hunter2").replace("Annotations:      <none>", "Annotations:      note: hunter3").replace("    State:          Waiting", "    Args:\n      --token=hunter4\n    State:          Waiting");
    expect(JSON.stringify(readPodInput(text))).not.toMatch(/hunter/);
  });

  it("reads a paste that starts at Containers or holds only the events", () => {
    const full = example("Crash loop");
    const fromContainers = pods(full.slice(full.indexOf("Containers:")))[0];
    expect(fromContainers.containers[0].last?.reason).toBe("OOMKilled");
    const events = pods(full.slice(full.indexOf("  Normal   Scheduled")))[0];
    expect(events.events).toHaveLength(3);
  });
});

describe("kubectl get pod -o yaml and -o json", () => {
  const manifest = {
    apiVersion: "v1",
    kind: "Pod",
    metadata: { name: "api-1", namespace: "shop", ownerReferences: [{ kind: "ReplicaSet", name: "api" }] },
    spec: { nodeName: "node-1", containers: [{ name: "api", image: "shop/api:1", env: [{ name: "KEY", value: "hunter2" }], resources: { limits: { memory: "128Mi" } }, livenessProbe: { httpGet: { path: "/healthz", port: 8080 } } }] },
    status: {
      phase: "Running",
      containerStatuses: [{ name: "api", ready: false, restartCount: 4, state: { waiting: { reason: "CrashLoopBackOff", message: "back-off 5m0s" } }, lastState: { terminated: { exitCode: 1, reason: "Error", startedAt: "2026-12-25T04:00:00Z", finishedAt: "2026-12-25T04:00:03Z" } } }],
    },
  };

  it("reads JSON, alone or in a List", () => {
    for (const text of [JSON.stringify(manifest, null, 2), JSON.stringify({ kind: "List", items: [manifest] })]) {
      const [pod] = pods(text);
      expect(pod).toMatchObject({ name: "api-1", node: "node-1", controlledBy: "ReplicaSet/api" });
      expect(pod.containers[0]).toMatchObject({ restarts: 4, limits: { memory: "128Mi" }, last: { exitCode: 1, ranFor: 3 } });
      expect(pod.containers[0].probes.Liveness).toMatchObject({ port: "8080", timeout: 1, period: 10, failures: 3 });
      expect(JSON.stringify(pod)).not.toContain("hunter2");
    }
  });

  it("reads YAML", () => {
    const [pod] = pods("apiVersion: v1\nkind: Pod\nmetadata:\n  name: api-1\nspec:\n  containers:\n  - name: api\n    image: shop/api:1\nstatus:\n  phase: Pending\n  conditions:\n  - type: PodScheduled\n    status: \"False\"\n    reason: Unschedulable\n    message: '0/3 nodes are available: 3 Insufficient cpu.'\n");
    expect(pod.status).toBe("Pending");
    expect(pod.events).toMatchObject([{ reason: "FailedScheduling", message: "0/3 nodes are available: 3 Insufficient cpu." }]);
  });

  it("explains a manifest without a status, another kind and broken JSON", () => {
    const error = (text: string) => {
      const input = readPodInput(text);
      return input.kind === "error" ? input.error : `read as ${input.kind}`;
    };
    expect(error("apiVersion: v1\nkind: Pod\nmetadata:\n  name: a\nspec: {}\n")).toMatch(/no status/);
    expect(error("apiVersion: apps/v1\nkind: Deployment\nmetadata:\n  name: a\n")).toMatch(/This is a Deployment/);
    expect(error('{"kind": "Pod", ')).toMatch(/does not parse/);
    expect(error("   \n")).toMatch(/Paste the output/);
  });
});

describe("tables", () => {
  it("reads kubectl get pods, with and without namespaces", () => {
    const one = readPodInput("NAME    READY   STATUS             RESTARTS        AGE\napi-1   0/1     CrashLoopBackOff   6 (2m10s ago)   9m\nweb-1   1/1     Running            0               3d");
    expect(one).toMatchObject({ kind: "table", rows: [{ name: "api-1", status: "CrashLoopBackOff", restarts: 6 }, { name: "web-1", ready: "1/1" }] });
    const all = readPodInput("NAMESPACE   NAME    READY   STATUS    RESTARTS   AGE\nshop        api-1   0/1     Pending   0          9m");
    expect(all).toMatchObject({ kind: "table", rows: [{ namespace: "shop", name: "api-1" }] });
  });

  it("reads kubectl get events", () => {
    const input = readPodInput('LAST SEEN   TYPE      REASON         OBJECT                  MESSAGE\n3m (x2 over 5m)   Warning   Failed   pod/web-1   Failed to pull image "x"\n9s          Warning   FailedCreate   replicaset/api-7c9d   Error creating: pods "api" is forbidden: exceeded quota: small');
    expect(input).toMatchObject({ kind: "events", objects: [{ kind: "Pod", name: "web-1", events: [{ count: 2 }] }, { kind: "replicaset", name: "api-7c9d" }] });
  });
});
