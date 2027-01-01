import { describe, expect, it } from "vitest";
import { POD_EXAMPLES } from "./pod-examples";
import { getPost } from "./posts";
import { duration, mask, readScheduling, shareText, toMarkdown, toSummary, troubleshoot, type PodFinding, type PodReport } from "./pod-troubleshoot";

const example = (label: string) => POD_EXAMPLES.find((e) => e.label === label)!.text;

function reports(text: string): PodReport[] {
  const result = troubleshoot(text);
  if ("error" in result) throw new Error(result.error);
  return result.reports;
}
const findings = (text: string): PodFinding[] => reports(text)[0].findings;
const ids = (text: string) => findings(text).map((f) => f.id);

/** The crash example with its last run replaced. */
const ended = (reason: string, code: number, events = "") =>
  example("Crash loop").replace("OOMKilled", reason).replace("Exit Code:    137", `Exit Code:    ${code}`) + (events ? `\n${events}` : "");
/** The image example with another pull error. */
const pull = (error: string) => example("Image pull").replace(/rpc error: code = NotFound.*not found/, error);
const mounting = (message: string) =>
  example("Image pull").replace("Reason:       ImagePullBackOff", "Reason:       ContainerCreating").replace(/ {2}Normal {3}Pulling[\s\S]*$/, `  Warning  FailedMount  9s (x5 over 2m)  kubelet  ${message}`);
const sandbox = (message: string) => mounting("x").replace("FailedMount", "FailedCreatePodSandBox").replace(/kubelet {2}x$/, `kubelet  ${message}`);

describe("examples", () => {
  it.each(POD_EXAMPLES.map((e) => [e.label, e] as const))("finds the cause in %s", (_label, e) => {
    const [first] = findings(e.text);
    expect(first.id).toBe(e.finds);
    expect(first.severity).toBe("high");
    expect(first.fix).not.toBe("");
  });
});

describe("containers that stop", () => {
  it("explains OOMKilled with the limit, how long it ran and a higher limit to try", () => {
    const [f] = findings(example("Crash loop"));
    expect(f.title).toContain("256Mi");
    expect(f.detail).toContain("2 minutes 45 seconds");
    expect(f.yaml).toContain("memory: 512Mi");
    expect(f.commands).toContain("kubectl top pod api-7c9d5b6f4d-x2k8p -n shop --containers");
    expect(f.guide).toBe("kubernetes-oomkilled-exit-code-137");
  });

  it("does not blame a limit that is not there", () => {
    const [f] = findings(example("Crash loop").replace("    Limits:\n      memory:  256Mi\n", ""));
    expect(f.id).toBe("oom");
    expect(f.title).toContain("no limit");
    expect(f.yaml).toBeUndefined();
  });

  it.each([
    [0, "exit-0"],
    [1, "exit-app"],
    [126, "exit-126"],
    [127, "exit-127"],
    [134, "exit-134"],
    [137, "exit-137"],
    [139, "exit-139"],
    [143, "exit-143"],
    [135, "exit-signal"],
    [3, "exit-app"],
  ])("reads exit code %i as %s", (code, id) => {
    const [f] = findings(ended(code === 0 ? "Completed" : "Error", code));
    expect(f.id).toBe(id);
    expect(f.commands).toContain("kubectl logs api-7c9d5b6f4d-x2k8p -n shop -c api --previous");
  });

  it("does not read exit code 255 from a lost node as a crash", () => {
    expect(ids(ended("Unknown", 255))[0]).toBe("node-lost");
    expect(ids(ended("Error", 255))[0]).toBe("exit-app");
  });

  it("blames the probe only when the probe did it", () => {
    const [f] = findings(example("Failing probe"));
    expect(f.id).toBe("probe-kill");
    expect(f.detail).toContain("port 8080");
    expect(f.yaml).toContain("startupProbe");
    // The app crashed with its own exit code and the probe failed because of that.
    const crashed = example("Failing probe").replace("Exit Code:    143", "Exit Code:    1").replace(/^.*Killing.*\n/m, "");
    expect(ids(crashed)[0]).toBe("exit-app");
  });

  it("points at a probe on a port the container does not declare", () => {
    const [f] = findings(example("Failing probe").replace("http-get http://:8080/healthz", "http-get http://:9090/healthz"));
    expect(f.detail).toContain("declares port 8080");
  });

  it("treats past restarts of a healthy container as a warning", () => {
    const text = example("Failing probe").replace(/Ready: {10}False/, "Ready:          True").replace(/^.*(?:Killing|Unhealthy).*\n?/gm, "").replace("Exit Code:    143", "Exit Code:    1");
    const [f] = findings(text);
    expect(f).toMatchObject({ id: "exit-app", severity: "medium" });
  });

  it("knows start errors", () => {
    const start = (message: string) => findings(ended("StartError", 128).replace("      Exit Code:    128", `      Message:      ${message}\n      Exit Code:    128`))[0];
    const runc = "failed to create containerd task: failed to create shim task: OCI runtime create failed: runc create failed: unable to start container process: ";
    expect(start(`${runc}exec: "bash": executable file not found in $PATH: unknown`)).toMatchObject({ id: "command-not-found", title: 'The image has no program called "bash"' });
    expect(start(`${runc}exec: "npm start": executable file not found in $PATH: unknown`).yaml).toBe('command: ["npm", "start"]');
    expect(start(`${runc}exec: "/app/run.sh": permission denied: unknown`).id).toBe("not-executable");
    expect(start(`${runc}exec: "/app/run.sh": stat /app/run.sh: no such file or directory: unknown`).id).toBe("command-not-found");
    expect(start("exec /app/server: exec format error").id).toBe("exec-format");
    expect(start(`${runc}something new`).id).toBe("start-error");
  });
});

describe("images", () => {
  it.each([
    ['pull access denied, repository does not exist or may require authorization: server message: insufficient_scope: authorization failed', "image-access"],
    ["failed to authorize: failed to fetch anonymous token: unexpected status from GET request to https://ghcr.io/token: 401 Unauthorized", "image-auth"],
    ["unexpected status from HEAD request to https://123456789012.dkr.ecr.us-east-1.amazonaws.com/v2/api/manifests/1: 403 Forbidden", "image-auth"],
    ["429 Too Many Requests - Server message: toomanyrequests: You have reached your pull rate limit", "image-rate-limit"],
    ["no match for platform in manifest: not found", "image-platform"],
    ["manifest unknown: manifest unknown", "image-not-found"],
    ['failed to do request: Head "https://registry.example.com/v2/": tls: failed to verify certificate: x509: certificate signed by unknown authority', "image-tls"],
    ['failed to do request: Head "https://registry.example.com/v2/": dial tcp: lookup registry.example.com on 10.0.0.2:53: no such host', "image-dns"],
    ['failed to do request: Head "https://registry.example.com/v2/": dial tcp 10.1.1.1:443: i/o timeout', "image-network"],
    ["http: server gave HTTP response to HTTPS client", "image-http"],
    ["failed to extract layer: write /var/lib/containerd/x: no space left on device", "image-disk"],
    ["something nobody has seen before", "image-pull"],
  ])("reads %s", (message, id) => {
    expect(ids(pull(message))[0]).toBe(id);
  });

  it("names the tag that is missing", () => {
    expect(findings(example("Image pull"))[0].title).toBe('There is no "v2.3.1" tag for this image');
  });

  it("knows the statuses that never reach a registry", () => {
    expect(ids(example("Image pull").replace("ImagePullBackOff", "InvalidImageName").replace(/^.*(?:Failed|Pulling|BackOff) {2,}.*\n?/gm, ""))[0]).toBe("image-name");
    expect(ids(example("Image pull").replace("ImagePullBackOff", "ErrImageNeverPull").replace(/^.*(?:Failed|Pulling|BackOff) {2,}.*\n?/gm, ""))[0]).toBe("image-never-pull");
  });
});

describe("configuration", () => {
  it("names the missing Secret, ConfigMap or key", () => {
    const config = (error: string) => findings(example("Missing Secret").replace('secret "smtp-login" not found', error))[0];
    expect(config('secret "smtp-login" not found').title).toBe('The Secret "smtp-login" does not exist in shop');
    expect(config('configmap "app" not found').title).toBe('The ConfigMap "app" does not exist in shop');
    expect(config("couldn't find key password in Secret shop/smtp-login")).toMatchObject({ id: "missing-key", title: 'The Secret "smtp-login" has no key "password"' });
    expect(config("container has runAsNonRoot and image will run as root (pod: x, container: y)").id).toBe("runs-as-root");
    expect(config("container has runAsNonRoot and image has non-numeric user (node), cannot verify user is non-root").detail).toContain('"node"');
  });
});

describe("scheduling", () => {
  it("splits the scheduler's message and leaves the preemption part out", () => {
    const { total, reasons } = readScheduling("0/6 nodes are available: 1 node(s) had untolerated taint {node-role.kubernetes.io/control-plane: }, 2 Insufficient cpu, 5 node(s) had volume node affinity conflict. preemption: 0/6 nodes are available: 6 Preemption is not helpful for scheduling.");
    expect(total).toBe(6);
    expect(reasons.map((r) => [r.nodes, r.reason])).toEqual([
      [1, "node(s) had untolerated taint {node-role.kubernetes.io/control-plane: }"],
      [2, "Insufficient cpu"],
      [5, "node(s) had volume node affinity conflict"],
    ]);
  });

  it("puts what can be fixed before the control plane's own taint", () => {
    const text = example("Pending").replace("1 node(s) had untolerated taint(s), 2 Insufficient cpu, 4 Insufficient memory", "3 node(s) had untolerated taint {node-role.kubernetes.io/control-plane: }, 2 Insufficient memory");
    const [f] = findings(text);
    expect(f.nodes?.[0].reason).toBe("Insufficient memory");
    expect(f.detail).toContain("reports 8Gi");
  });

  it("explains the autoscaler and a message with no node count", () => {
    expect(ids(example("Pending"))).toEqual(["unschedulable", "no-scale-up"]);
    const [f] = findings("0/3 nodes are available: pod has unbound immediate PersistentVolumeClaims. preemption: not eligible due to preemptionPolicy=Never.");
    expect(f.nodes).toMatchObject([{ nodes: undefined, reason: "pod has unbound immediate PersistentVolumeClaims" }]);
    expect(f.commands).toContain("kubectl get pvc");
  });

  it("ignores an old scheduling failure once the pod has a node", () => {
    const text = example("Crash loop").replace("  Normal   Scheduled", "  Warning  FailedScheduling  23m  default-scheduler  0/3 nodes are available: 3 Insufficient cpu.\n  Normal   Scheduled");
    expect(ids(text)).toEqual(["oom"]);
  });

  it("says so when there is no reason to read", () => {
    const text = example("Pending").replace(/Events:[\s\S]*$/, "Events:  <none>");
    expect(ids(text)).toEqual(["no-reason"]);
  });
});

describe("volumes and network", () => {
  it.each([
    ['MountVolume.SetUp failed for volume "certs" : secret "tls" not found', "missing-ref"],
    ['Multi-Attach error for volume "pvc-1" Volume is already used by pod(s) db-0', "multi-attach"],
    ['MountVolume.MountDevice failed for volume "pvc-1" : driver name ebs.csi.aws.com not found in the list of registered CSI drivers', "csi-missing"],
    ["Unable to attach or mount volumes: unmounted volumes=[data], unattached volumes=[data]: timed out waiting for the condition", "mount-failed"],
    ['MountVolume.SetUp failed for volume "nfs" : mount failed: exit status 32 mount.nfs: access denied by server', "mount-denied"],
  ])("reads %s", (message, id) => {
    expect(ids(mounting(message))[0]).toBe(id);
  });

  it("reads sandbox errors", () => {
    expect(ids(sandbox('Failed to create pod sandbox: rpc error: code = Unknown desc = failed to setup network for sandbox "a": plugin type="aws-cni" name="aws-cni" failed (add): add cmd: failed to assign an IP address to container'))[0]).toBe("no-ip");
    expect(ids(sandbox("Failed to create pod sandbox: rpc error: code = DeadlineExceeded desc = context deadline exceeded"))[0]).toBe("sandbox");
    expect(ids(sandbox('Failed to create pod sandbox: failed to setup network for sandbox "a": plugin type="calico" failed (add): connection is unauthorized'))[0]).toBe("network");
  });

  it("does not report a mount that worked in the end", () => {
    const text = example("Image pull").replace("  Normal   Pulling", '  Warning  FailedMount  3m  kubelet  MountVolume.SetUp failed for volume "a" : secret "x" not found\n  Normal   Pulling');
    expect(ids(text)).toEqual(["image-not-found"]);
  });
});

describe("whole pods", () => {
  const failed = (reason: string, message: string) => example("Pending").replace("Status:           Pending", `Status:           Failed\nReason:           ${reason}\nMessage:          ${message}`).replace("Node:             <none>", "Node:             node-1/10.0.0.1");

  it("reads evictions", () => {
    const [memory] = findings(failed("Evicted", "The node was low on resource: memory. Threshold quantity: 100Mi, available: 80Mi. "));
    expect(memory).toMatchObject({ id: "evicted", title: "Evicted: the node ran low on memory" });
    const [disk] = findings(failed("Evicted", "The node was low on resource: ephemeral-storage. "));
    expect(disk.title).toContain("disk space");
    const [own] = findings(failed("Evicted", 'Usage of EmptyDir volume "cache" exceeds the limit "1Gi". '));
    expect(own.title).toContain("more local disk");
  });

  it("reads node shutdowns and unknown reasons", () => {
    expect(ids(failed("Terminated", "Pod was terminated in response to imminent node shutdown."))[0]).toBe("node-shutdown");
    expect(ids(failed("SomethingNew", "no idea"))[0]).toBe("pod-failed");
  });

  it("notices a pod that will not go away", () => {
    const text = (lasts: string) => example("Failing probe").replace("Status:           Running", `Status:           Terminating (lasts ${lasts})\nTermination Grace Period:  30s`);
    expect(ids(text("3h12m"))[0]).toBe("stuck-terminating");
    expect(ids(text("20s"))).not.toContain("stuck-terminating");
  });

  it("finds nothing wrong with a healthy or finished pod", () => {
    const healthy = example("Failing probe").replace(/Ready: {10}False/, "Ready:          True").replace(/ {4}Last State:[\s\S]*?(?= {4}Ready:)/, "").replace("Restart Count:  9", "Restart Count:  0").replace(/^.*(?:Killing|Unhealthy).*\n?/gm, "");
    expect(reports(healthy)[0]).toMatchObject({ status: "Running", findings: [] });
    const done = healthy.replace("Status:           Running", "Status:           Succeeded").replace("State:          Running", "State:          Terminated\n      Reason:       Completed\n      Exit Code:    0");
    expect(reports(done)[0]).toMatchObject({ status: "Completed", findings: [] });
  });

  it("points at the init container the rest is waiting for", () => {
    const text = example("Pending").replace("Node:             <none>", "Node:             node-1/10.0.0.1").replace("PodScheduled   False", "PodScheduled   True").replace(/Events:[\s\S]*$/, "").replace("Containers:", "Init Containers:\n  wait-db:\n    Image:  busybox:1.28\n    State:  Running\n      Started:  Fri, 25 Dec 2026 09:40:11 +0530\n    Ready:  False\n    Restart Count:  0\nContainers:");
    expect(reports(text)[0].status).toBe("Init:0/1");
    expect(findings(text)[0]).toMatchObject({ id: "init-running", container: "wait-db" });
  });
});

describe("other input", () => {
  it("lists the unhealthy pods of a table, worst first", () => {
    const found = reports("NAME    READY   STATUS             RESTARTS   AGE\nold-1   1/1     Running            14         9d\nweb-1   1/1     Running            0          3d\njob-1   0/1     Completed          0          1h\napi-1   0/1     CrashLoopBackOff   6          9m\napi-2   1/2     Running            0          9m");
    expect(found.map((r) => r.name)).toEqual(["api-1", "api-2", "old-1"]);
    expect(found[0].findings[0].commands).toBe("kubectl describe pod api-1");
  });

  it("reads single messages and statuses", () => {
    expect(ids('Failed to pull image "nginx:9.99": manifest unknown')).toEqual(["image-not-found"]);
    expect(ids('Error: secret "db" not found')).toEqual(["missing-ref"]);
    expect(ids("Back-off restarting failed container")).toEqual(["crash-loop"]);
    expect(ids("CrashLoopBackOff")).toEqual(["status"]);
    expect(ids('Error creating: pods "api-1" is forbidden: violates PodSecurity "restricted:latest": runAsNonRoot != true')).toEqual(["pod-security"]);
  });

  it("explains why a ReplicaSet has no pods", () => {
    const [r] = reports('LAST SEEN   TYPE   REASON   OBJECT   MESSAGE\n9s   Warning   FailedCreate   replicaset/api-7c9d   Error creating: pods "api" is forbidden: exceeded quota: small, requested: cpu=2');
    expect(r).toMatchObject({ kind: "replicaset", name: "api-7c9d" });
    expect(r.findings[0].id).toBe("quota");
  });

  it("gives an error for text that is about something else, and never throws", () => {
    for (const text of ["hello", "Name:", "Events:", "Containers:\n", "Name: x\nContainers:\n  a:\n", "{}", "[]", "NAME READY STATUS RESTARTS AGE", "\u0000", ":::", "Name:  a\nNode:  \nEvents:\n  Warning"]) {
      expect(() => troubleshoot(text)).not.toThrow();
    }
    expect(troubleshoot("hello")).toHaveProperty("error");
  });
});

describe("sharing", () => {
  it("gives the same findings from the shortened text", () => {
    for (const e of POD_EXAMPLES) {
      const result = troubleshoot(e.text);
      if ("error" in result) throw new Error(result.error);
      const text = shareText(result.input);
      expect(text.length, e.label).toBeLessThan(2500);
      const again = reports(text);
      expect(again.map((r) => r.findings.map((f) => [f.id, f.title, f.detail])), e.label).toEqual(result.reports.map((r) => r.findings.map((f) => [f.id, f.title, f.detail])));
    }
  });

  it("leaves out secrets, labels and addresses", () => {
    const text = example("Crash loop")
      .replace("    Environment:  <none>", "    Environment:\n      DB_PASSWORD:  hunter2")
      .replace("Back-off restarting failed container", "failed to call https://bob:hunter3@db.local?token=hunter4 Back-off restarting failed container");
    const result = troubleshoot(text);
    if ("error" in result) throw new Error(result.error);
    for (const out of [shareText(result.input), toMarkdown(result.reports), toSummary(result.reports)]) expect(out).not.toMatch(/hunter|10\.0\.12\.41/);
  });

  it("masks passwords and tokens, and nothing else", () => {
    expect(mask("postgres://app:s3cret@db:5432/x")).toBe("postgres://***@db:5432/x");
    expect(mask("--password=abc --name=web")).toBe("--password=*** --name=web");
    expect(mask('MountVolume.SetUp failed for volume "db-secret" : secret "db" not found')).toBe('MountVolume.SetUp failed for volume "db-secret" : secret "db" not found');
  });
});

describe("output", () => {
  it("only puts valid names into commands", () => {
    const [f] = findings(example("Crash loop").replace(/api-7c9d5b6f4d-x2k8p/g, "$(reboot)"));
    expect(f.commands).toContain("kubectl top pod POD -n shop");
    expect(f.commands).not.toContain("reboot");
  });

  it("links only to published articles", () => {
    const guides = new Set(POD_EXAMPLES.flatMap((e) => findings(e.text).flatMap((f) => f.guide ?? [])));
    expect(guides.size).toBeGreaterThan(3);
    for (const slug of guides) expect(getPost(slug), slug).toBeDefined();
  });

  it("writes durations", () => {
    expect([1, 95, 3600, 3700, 200_000].map(duration)).toEqual(["1 second", "1 minute 35 seconds", "1 hour", "1 hour 1 minute", "2 days"]);
  });
});

it("reads the start errors a container leaves in its own log", () => {
  const first = (text: string) => {
    const r = troubleshoot(text);
    if ("error" in r) throw new Error(r.error);
    return r.reports[0].findings[0];
  };
  expect(first("exec /docker-entrypoint.sh: no such file or directory")).toMatchObject({ id: "command-not-found", title: '"/docker-entrypoint.sh" is not in the image' });
  expect(first("exec /app/run.sh: permission denied").id).toBe("not-executable");
  expect(first("standard_init_linux.go:228: exec user process caused: exec format error").id).toBe("exec-format");
});

it("reads mount and network events from kubectl get events", () => {
  const found = reports(`LAST SEEN   TYPE      REASON                   OBJECT          MESSAGE
2m          Warning   FailedMount              pod/api-1       MountVolume.SetUp failed for volume "cfg" : configmap "app-config" not found
3m          Warning   FailedCreatePodSandBox   pod/web-1       Failed to create pod sandbox: rpc error: code = Unknown desc = failed to assign an IP address to container
3m          Warning   FailedAttachVolume       pod/db-0        Multi-Attach error for volume "pvc-1" Volume is already used by pod(s) db-1`);
  expect(found.map((r) => [r.name, r.findings[0].id])).toEqual([["api-1", "missing-ref"], ["web-1", "no-ip"], ["db-0", "multi-attach"]]);
});

it("reads a single line about an exit code, a claim, an account or a full node", () => {
  const id = (text: string) => reports(text)[0].findings[0].id;
  expect(id("command terminated with exit code 137")).toBe("exit-137");
  expect(id("Exit Code: 139")).toBe("exit-139");
  expect(id("exit status 1")).toBe("exit-app");
  expect(id('serviceaccount "api" not found')).toBe("service-account");
  expect(id("The node was low on resource: ephemeral-storage.")).toBe("evicted");
  expect(reports("pod has unbound immediate PersistentVolumeClaims")[0].findings[0].title).toBe("The pod waits for its volume claim");
  // 137 on its own does not say why
  expect(reports("exit code 137")[0].findings[0].detail).toContain("If Last State shows OOMKilled");
});
