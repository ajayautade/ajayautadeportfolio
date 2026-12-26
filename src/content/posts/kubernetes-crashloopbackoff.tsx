// Back-off timings and feature gate stages checked on 2026-12-10 against the Kubernetes v1.37 docs (Pod
// lifecycle, feature gate reference) and KEP-4603 / KEP-5593. kubectl flags checked against the v1.37 kubectl
// reference. Event text and CreateContainerConfigError checked against the kubelet source (kuberuntime).
import type { PostMeta } from "@/lib/posts";
import CodeBlock from "@/components/site/CodeBlock";
import { A, Callout, DataTable, H2, H3, Prose, type Heading } from "@/components/blog/Prose";

export const meta: PostMeta = {
  slug: "kubernetes-crashloopbackoff",
  title: "Kubernetes CrashLoopBackOff: what it means and how to find the real cause",
  seoTitle: "Kubernetes CrashLoopBackOff: how to find the cause",
  description:
    "What CrashLoopBackOff means, the kubectl commands that find the cause, what exit codes 1, 126, 127, 137 and 143 mean, and the usual fixes.",
  date: "2026-12-11",
  tags: ["Kubernetes", "Docker", "Monitoring"],
  readingMinutes: 11,
  service: "docker-kubernetes",
  cta: "Pods crash looping and the logs are not telling you why? I can work through the cluster with you and fix the manifests, probes and limits behind it.",
  summary:
    "CrashLoopBackOff is not the error itself: the container keeps exiting and the kubelet is waiting longer between restarts, from 10 seconds up to 5 minutes. Find the cause with kubectl describe pod (Last State, Reason and Exit Code), then kubectl logs --previous for the output of the run that crashed.",
  faqs: [
    {
      q: "What does CrashLoopBackOff mean in Kubernetes?",
      a: "A container in the pod keeps exiting, and the kubelet is applying an exponential back-off before each restart: 10 seconds, then 20, 40 and so on, capped at 5 minutes. The status tells you the container is crashing, not why; the exit code and the logs of the previous run do.",
    },
    {
      q: "How do I see the logs of a container that crashed?",
      a: "Run kubectl logs POD --previous (or -p). Without it you get the logs of the current, freshly restarted container, which may be empty. Add -c CONTAINER for pods with more than one container, including init containers.",
    },
    {
      q: "What does exit code 137 mean in Kubernetes?",
      a: "The process was killed with SIGKILL (128 + 9). If kubectl describe pod shows Reason: OOMKilled, it went over its memory limit. If the reason is Error and the events show a failed liveness probe, the kubelet killed it because the probe failed.",
    },
    {
      q: "How long does Kubernetes wait between CrashLoopBackOff restarts?",
      a: "By default the delay starts at 10 seconds, doubles after each crash and is capped at 300 seconds. It resets once the container has run for 10 minutes without a problem. A per-node maximum can be set in the kubelet configuration, and a faster cluster-wide default is still an alpha feature.",
    },
  ],
};

export const headings: Heading[] = [
  { id: "what-it-means", title: "What CrashLoopBackOff means" },
  { id: "back-off-timing", title: "How long the back-off lasts" },
  { id: "diagnosis-order", title: "Finding the cause, in order" },
  { id: "exit-codes", title: "What the exit code tells you" },
  { id: "common-causes", title: "Common causes and fixes" },
  { id: "not-a-crash-loop", title: "Errors that look similar but are not crash loops" },
  { id: "alerting", title: "Getting told about it" },
];

const getPod = `
kubectl get pod -n shop
NAME                   READY   STATUS             RESTARTS        AGE
api-7c9d5b6f4d-x2k8p   0/1     CrashLoopBackOff   6 (2m10s ago)   9m
`;

const describe = `
kubectl describe pod api-7c9d5b6f4d-x2k8p -n shop

Containers:
  api:
    State:          Waiting
      Reason:       CrashLoopBackOff
    Last State:     Terminated
      Reason:       Error
      Exit Code:    1
    Restart Count:  6
...
Events:
  Type     Reason   From     Message
  ----     ------   ----     -------
  Warning  BackOff  kubelet  Back-off restarting failed container api in pod api-7c9d5b6f4d-x2k8p_shop(...)
`;

const lastState = `
kubectl get pod api-7c9d5b6f4d-x2k8p -n shop -o jsonpath='{range .status.containerStatuses[*]}{.name}{"\\t"}{.lastState.terminated.reason}{"\\t"}{.lastState.terminated.exitCode}{"\\n"}{end}'
`;

const logs = `
# Output of the run that crashed, not the one that just started
kubectl logs api-7c9d5b6f4d-x2k8p -n shop --previous

# Pods with several containers: name the one that is crashing
kubectl logs api-7c9d5b6f4d-x2k8p -n shop -c api --previous

# Init containers are read the same way
kubectl logs api-7c9d5b6f4d-x2k8p -n shop -c migrate --previous
`;

const events = `
kubectl get events -n shop --sort-by=.metadata.creationTimestamp

# or only the events for this pod
kubectl events -n shop --for pod/api-7c9d5b6f4d-x2k8p
`;

const debugCopy = `
# A copy of the pod with the crashing container's command replaced by a shell
kubectl debug api-7c9d5b6f4d-x2k8p -n shop -it --copy-to=api-debug --container=api -- sh

# Then, inside: check env, files and permissions, and run the real command by hand
env | sort
ls -l /app /etc/config

# Clean up afterwards
kubectl delete pod api-debug -n shop
`;

const debugEphemeral = `
# Image without a shell: attach a debug container that shares the app's process namespace
kubectl debug -it api-7c9d5b6f4d-x2k8p -n shop --image=busybox:1.28 --target=api
`;

const startupProbe = `
containers:
  - name: api
    ports:
      - name: http
        containerPort: 8080
    startupProbe:
      httpGet:
        path: /healthz
        port: http
      failureThreshold: 30   # 30 x 10s = up to 300s to start
      periodSeconds: 10
    livenessProbe:
      httpGet:
        path: /healthz
        port: http
      periodSeconds: 10      # only starts once the startup probe has passed
`;

const readOnlyFs = `
containers:
  - name: api
    securityContext:
      readOnlyRootFilesystem: true
    volumeMounts:
      - name: tmp
        mountPath: /tmp       # the one place the app is allowed to write
volumes:
  - name: tmp
    emptyDir: {}
`;

const arch = `
# What the nodes run
kubectl get nodes -L kubernetes.io/arch

# What the image was built for
docker buildx imagetools inspect registry.example.com/shop/api:1.4.2

# Build for both
docker buildx build --platform linux/amd64,linux/arm64 -t registry.example.com/shop/api:1.4.2 --push .
`;

const waitForDb = `
initContainers:
  - name: wait-for-db
    image: busybox:1.28
    command: ["sh", "-c", "until nslookup postgres.shop.svc.cluster.local; do echo waiting for postgres; sleep 2; done"]
`;

export default function Article() {
  return (
    <Prose>
      <p>
        <code>CrashLoopBackOff</code> is one of the first statuses most people meet in Kubernetes, and one of the
        least helpful. It tells you a container keeps stopping. It does not tell you why. The answer is almost
        always one of a handful of things, and the same few commands find it every time, so this is the order I
        run them in and what each result points to.
      </p>

      <H2 id="what-it-means">What CrashLoopBackOff means</H2>
      <p>
        It is not an error from your application. It is the kubelet describing what it is doing: a container in the
        pod has exited, the pod&apos;s restart policy says to restart it, and the kubelet is waiting before it
        tries again. The{" "}
        <A href="https://kubernetes.io/docs/concepts/workloads/pods/pod-lifecycle/#container-restarts">
          Pod lifecycle documentation
        </A>{" "}
        describes it as the back-off delay being in effect for a container that is failing and restarting
        repeatedly. The event that goes with it reads <code>Back-off restarting failed container</code>.
      </p>
      <p>
        Whether a container is restarted at all depends on the pod&apos;s <code>restartPolicy</code>:
      </p>
      <ul>
        <li>
          <strong>Always</strong> (the default, and the only value a Deployment allows) restarts the container after
          any exit, including exit code 0.
        </li>
        <li>
          <strong>OnFailure</strong> restarts it only after a non-zero exit. Jobs commonly use this or Never.
        </li>
        <li>
          <strong>Never</strong> does not restart it, so the pod ends as Failed or Succeeded instead of crash
          looping.
        </li>
      </ul>
      <p>
        The first point matters more than it looks: a container in a Deployment that does its work and exits
        cleanly with 0 still ends up in <code>CrashLoopBackOff</code>, because Always restarts it regardless.
      </p>

      <H2 id="back-off-timing">How long the back-off lasts</H2>
      <p>
        By default the kubelet restarts the container with an exponential delay of 10s, 20s, 40s and so on,
        capped at 300 seconds (5 minutes). Once a container has run for 10 minutes without a problem, the timer
        resets and the next crash is treated as the first. So a container that crashes on every start reaches the
        5-minute wait after about six crashes and stays there; that is why a crash-looping pod seems to sit doing
        nothing for minutes at a time.
      </p>
      <p>
        Kubernetes has been working on making this configurable, first under{" "}
        <A href="https://github.com/kubernetes/enhancements/tree/master/keps/sig-node/4603-tune-crashloopbackoff">
          KEP-4603
        </A>
        , with the per-node maximum now tracked in{" "}
        <A href="https://github.com/kubernetes/enhancements/tree/master/keps/sig-node/5593-configure-the-max-crashloopbackoff-delay">
          KEP-5593
        </A>
        . As of Kubernetes 1.37 (checked on 10 December 2026), the two feature gates stand like this:
      </p>
      <DataTable
        caption="CrashLoopBackOff feature gates in Kubernetes 1.37"
        head={["Feature gate", "Stage", "Default", "What it does"]}
        rows={[
          [
            "KubeletCrashLoopBackOffMax",
            "Beta since 1.35",
            "On",
            "Lets you set crashLoopBackOff.maxContainerRestartPeriod in the kubelet configuration, between 1s and 300s, per node",
          ],
          [
            "ReduceDefaultCrashLoopBackOffDecay",
            "Alpha since 1.33",
            "Off",
            "Changes the cluster defaults to a 1s initial delay and a 60s maximum",
          ],
        ]}
      />
      <p>
        In practice: unless someone has set <code>maxContainerRestartPeriod</code> on your nodes or switched on the
        alpha gate, you have the 10-second start and the 5-minute cap. With a configured maximum the delay still
        starts at 10s and doubles, but stops at your value; if the value is below 10s, every delay is that value.
        The{" "}
        <A href="https://kubernetes.io/docs/reference/command-line-tools-reference/feature-gates/">
          feature gate reference
        </A>{" "}
        lists the current stages.
      </p>
      <Callout title="Waiting for the next restart">
        <p>
          The back-off applies to restarts of a container inside the same pod. If the pod belongs to a Deployment,
          deleting it makes the controller create a new pod, which starts without that back-off. That is useful
          once you have fixed the cause and do not want to wait up to 5 minutes for the next attempt.
        </p>
      </Callout>

      <H2 id="diagnosis-order">Finding the cause, in order</H2>
      <p>
        Run these in this order. Most of the time the second or third one answers the question, and the later ones
        are for the cases where they do not. If you would rather not read the output yourself, paste step 2 into the{" "}
        <A href="/tools/kubernetes-pod-troubleshooter">pod troubleshooter</A>.
      </p>

      <H3>1. kubectl get pod: is it really crashing, and how often?</H3>
      <CodeBlock lang="bash" code={getPod} />
      <p>
        The <code>RESTARTS</code> column is the restart count with the time of the last one. A high count that keeps
        climbing is a real crash loop. A pod with a few restarts days ago that is now <code>Running</code> is a
        different, quieter problem.
      </p>

      <H3>2. kubectl describe pod: the exit code and the events</H3>
      <CodeBlock lang="bash" code={describe} />
      <p>
        Look at three things. <strong>Last State: Terminated</strong> with its <strong>Reason</strong> and{" "}
        <strong>Exit Code</strong> is how the previous run ended; the next section explains the codes. The{" "}
        <strong>Events</strong> at the bottom show what the kubelet did, such as a failed liveness probe or a
        container being killed. And <strong>Limits</strong> and <strong>Environment</strong> in the container
        section show what the container was actually given, which is not always what you think the manifest says.
      </p>
      <p>For a pod with several containers, this prints the last reason and exit code for each:</p>
      <CodeBlock lang="bash" code={lastState} />

      <H3>3. kubectl logs --previous: what the application said before it died</H3>
      <CodeBlock lang="bash" code={logs} />
      <p>
        <code>--previous</code> (or <code>-p</code>) is the flag people miss. Plain <code>kubectl logs</code> shows
        the current container, which has just restarted and may not have printed anything yet. The previous
        instance holds the stack trace or the &quot;missing configuration&quot; line you are looking for. If the
        status is <code>Init:CrashLoopBackOff</code>, it is an init container that keeps failing: use{" "}
        <code>-c</code> with the init container&apos;s name.
      </p>
      <p>
        If the logs are empty, the process died before it printed anything, which itself narrows it down: a wrong
        command, a missing binary, the wrong CPU architecture, or a kill from outside. The exit code tells you
        which.
      </p>

      <H3>4. kubectl get events: the wider picture</H3>
      <CodeBlock lang="bash" code={events} />
      <p>
        <code>kubectl describe</code> shows only the pod&apos;s own recent events. Sorting the namespace&apos;s
        events by time shows what else happened around the crash: a node under memory pressure, a ConfigMap that
        was changed, a rollout that started.
      </p>

      <H3>5. kubectl debug: get inside a container that will not stay up</H3>
      <p>
        You cannot <code>kubectl exec</code> into a container that keeps exiting. <code>kubectl debug</code> with{" "}
        <code>--copy-to</code> makes a copy of the pod and, with <code>--container</code>, replaces that
        container&apos;s command with a shell, so it starts and stays up:
      </p>
      <CodeBlock lang="bash" code={debugCopy} />
      <p>
        From the shell you can check the environment and the mounted files, then run the real start command by
        hand and watch it fail. The copy leaves out liveness, readiness and startup probes unless you pass{" "}
        <code>--keep-liveness</code>, <code>--keep-readiness</code> or <code>--keep-startup</code>, so a probe will
        not kill your session. Without <code>--container</code>, kubectl adds a new container instead of changing
        the existing one.
      </p>
      <p>
        If the image has no shell at all, as with distroless images, add an ephemeral debug container to the
        running pod instead. <code>--target</code> lets it see the application container&apos;s processes, if the
        container runtime supports it:
      </p>
      <CodeBlock lang="bash" code={debugEphemeral} />
      <p>
        Adding ephemeral containers needs permission on the <code>pods/ephemeralcontainers</code> subresource; being
        allowed to edit pods is not enough. The{" "}
        <A href="https://kubernetes.io/docs/tasks/debug/debug-application/debug-running-pod/">
          Debug Running Pods
        </A>{" "}
        page covers both approaches.
      </p>

      <H2 id="exit-codes">What the exit code tells you</H2>
      <p>
        Codes above 128 follow the shell convention of 128 plus the number of the signal that killed the process.
        The OOMKilled example in the Kubernetes documentation shows exit code 137, which is 128 + 9 (SIGKILL).
      </p>
      <DataTable
        caption="Container exit codes and what they usually mean"
        head={["Exit code", "Meaning", "Usually"]}
        rows={[
          [
            "0",
            "The process finished successfully",
            "A job-like command running under restartPolicy Always, or a server that starts in the background and lets the main process exit",
          ],
          ["1", "General error from the application", "Read kubectl logs --previous; the application said why"],
          ["126", "Command found but not executable", "Missing execute permission on the entrypoint script, or a mount over it"],
          ["127", "Command not found", "A typo in command or args, or a binary that is not in the image or not on the PATH"],
          ["137", "Killed by SIGKILL (128 + 9)", "Reason OOMKilled: over the memory limit. Otherwise a kill after a failed probe or an expired grace period"],
          ["139", "Killed by SIGSEGV (128 + 11)", "An invalid memory reference: a crash in the program or in a native library it loads"],
          ["143", "Killed by SIGTERM (128 + 15)", "The process was asked to stop and exited, often after a failed liveness probe"],
        ]}
      />
      <p>
        Codes 126 and 127 come from the shell when the command runs through one, as in{" "}
        <code>sh -c &quot;...&quot;</code>. Sources:{" "}
        <A href="https://www.gnu.org/software/bash/manual/html_node/Exit-Status.html">Bash exit status</A> and{" "}
        <A href="https://man7.org/linux/man-pages/man7/signal.7.html">signal(7)</A> for the signal numbers.
      </p>
      <Callout title="137 is not always memory">
        <p>
          Check the Reason next to the exit code. <code>OOMKilled</code> means the memory limit. <code>Error</code>{" "}
          with an event saying the container <code>failed liveness probe, will be restarted</code> means the kubelet
          stopped it: it sends SIGTERM, then SIGKILL once the grace period runs out. A process ended by the SIGTERM
          itself shows 143; one that ignores it until the SIGKILL shows 137.
        </p>
      </Callout>

      <H2 id="common-causes">Common causes and fixes</H2>

      <H3>A missing environment variable or config file</H3>
      <p>
        <strong>Confirm:</strong> exit code 1, and the previous logs name a setting that is missing or invalid:
        a database URL, an API key, a config path. Compare the <strong>Environment</strong> and{" "}
        <strong>Mounts</strong> in <code>kubectl describe pod</code> with what the application reads.
      </p>
      <p>
        <strong>Fix:</strong> add the variable or mount to the manifest. One trap: a reference to a Secret or
        ConfigMap key marked <code>optional: true</code> lets the pod start without it, so the application gets
        nothing and exits. If the value is required, do not mark it optional; then Kubernetes refuses to start the
        container and tells you which key is missing, which is easier to read than a crash loop (see{" "}
        <a href="#not-a-crash-loop">below</a>).
      </p>

      <H3>A wrong command or args</H3>
      <p>
        <strong>Confirm:</strong> exit code 127 or 126, or 0 with no logs. In the manifest, <code>command</code>{" "}
        replaces the image&apos;s ENTRYPOINT and <code>args</code> replaces its CMD, so setting one when you meant
        the other runs something quite different. A command that finishes and exits 0, such as a migration or a
        script that starts a server in the background, loops under <code>restartPolicy: Always</code>.
      </p>
      <p>
        <strong>Fix:</strong> use <code>kubectl debug --copy-to</code> to get a shell in the image and run the
        command by hand. Work that should run once belongs in a Job or an init container, not in a Deployment, and a
        server must stay in the foreground as the container&apos;s main process.
      </p>

      <H3>A liveness probe killing a slow-starting application</H3>
      <p>
        <strong>Confirm:</strong> the events show <code>Liveness probe failed</code> followed by{" "}
        <code>failed liveness probe, will be restarted</code>, the exit code is 143 or 137 with Reason{" "}
        <code>Error</code>, and the logs show the application still starting up when it was killed.
      </p>
      <p>
        <strong>Fix:</strong> do not stretch the liveness probe&apos;s delay to cover start-up. Add a{" "}
        <A href="https://kubernetes.io/docs/tasks/configure-pod-container/configure-liveness-readiness-startup-probes/#define-startup-probes">
          startup probe
        </A>
        . Liveness and readiness probes do not run until it succeeds, so the application gets{" "}
        <code>failureThreshold × periodSeconds</code> to start, and the liveness probe can stay strict afterwards:
      </p>
      <CodeBlock lang="yaml" title="deployment.yaml (excerpt)" code={startupProbe} />

      <H3>OOMKilled: over the memory limit</H3>
      <p>
        <strong>Confirm:</strong> Last State Reason <code>OOMKilled</code>, exit code 137. The logs often stop
        mid-sentence, because the process got no chance to write anything.
      </p>
      <p>
        <strong>Fix:</strong> the{" "}
        <A href="https://kubernetes.io/docs/concepts/configuration/manage-resources-containers/#my-container-is-terminated">
          Kubernetes documentation
        </A>{" "}
        suggests checking the application for a memory leak first, then raising the memory limit, and possibly the
        request, if its usage is what you expect. The{" "}
        <A href="/tools/kubernetes-resource-calculator">Kubernetes resource calculator</A> shows the QoS class and
        how many pods fit on a node for the requests and limits you choose.
      </p>

      <H3>A dependency that is not reachable yet</H3>
      <p>
        <strong>Confirm:</strong> exit code 1, with logs about a refused connection, a timeout or a DNS name that
        does not resolve, usually for a database or another service. It often happens right after a deploy, when
        everything starts at once.
      </p>
      <p>
        <strong>Fix:</strong> first rule out the real problem: a wrong host name, a Service with no ready
        endpoints, or a NetworkPolicy blocking the traffic. If the dependency is simply slower to start, the best fix
        is in the application: retry the connection instead of exiting, and report not ready through a readiness
        probe until it connects. Where you cannot change the application, an init container can hold the pod until
        the name resolves, as in the{" "}
        <A href="https://kubernetes.io/docs/concepts/workloads/pods/init-containers/">init containers</A>{" "}
        documentation:
      </p>
      <CodeBlock lang="yaml" code={waitForDb} />

      <H3>Permissions, readOnlyRootFilesystem and running as non-root</H3>
      <p>
        <strong>Confirm:</strong> the previous logs show <code>permission denied</code> or{" "}
        <code>read-only file system</code>, usually when the application writes a PID file, a cache or temporary
        files. This tends to appear right after someone hardens the <code>securityContext</code>.
      </p>
      <p>
        <strong>Fix:</strong> keep the hardening and give the application somewhere to write. With{" "}
        <code>readOnlyRootFilesystem: true</code>, mount an <code>emptyDir</code> over the paths it writes to. If
        it runs as a non-root user that cannot write to a mounted volume, set <code>fsGroup</code> in the
        pod&apos;s <code>securityContext</code> so the volume is group-owned by a group the user is in.
      </p>
      <CodeBlock lang="yaml" title="deployment.yaml (excerpt)" code={readOnlyFs} />

      <H3>The image is built for the wrong CPU architecture</H3>
      <p>
        <strong>Confirm:</strong> <code>exec format error</code> in the previous logs or in the container&apos;s
        status message, and nothing from the application itself. This is the Linux kernel refusing to run a binary
        that is{" "}
        <A href="https://man7.org/linux/man-pages/man2/execve.2.html">for the wrong architecture</A>, for example an
        image built only for arm64 scheduled onto an amd64 node, or the other way round.
      </p>
      <p>
        <strong>Fix:</strong> compare the image&apos;s platforms with the nodes&apos;{" "}
        <code>kubernetes.io/arch</code> label, then build for every architecture you run:
      </p>
      <CodeBlock lang="bash" code={arch} />

      <H2 id="not-a-crash-loop">Errors that look similar but are not crash loops</H2>
      <p>
        Some problems stop the container from being created at all, so it never runs and never crash loops. The
        status shows something else, and the reason is in the events of <code>kubectl describe pod</code>:
      </p>
      <ul>
        <li>
          <strong>CreateContainerConfigError</strong>: the kubelet could not build the container&apos;s
          configuration. A missing ConfigMap or Secret, or a key that does not exist in one, is the usual cause;
          the{" "}
          <A href="https://kubernetes.io/docs/tasks/configure-pod-container/configure-pod-configmap/#restrictions">
            ConfigMap documentation
          </A>{" "}
          notes that the pod will not start unless the reference is marked optional. <code>runAsNonRoot: true</code>{" "}
          with an image that runs as root ends here too, with the message{" "}
          <code>container has runAsNonRoot and image will run as root</code>.
        </li>
        <li>
          <strong>ImagePullBackOff</strong>: the image cannot be pulled. Same
          back-off idea, but for pulling, and the cause is the image name, tag or registry credentials.
        </li>
        <li>
          <strong>Pending</strong>: the pod is still waiting to be scheduled to a node, or for its images to download,
          so no container has run yet.
        </li>
      </ul>

      <H2 id="alerting">Getting told about it</H2>
      <p>
        A crash loop in a Deployment with several replicas can run for days without anyone noticing, because the
        other replicas keep serving. An alert on the <code>CrashLoopBackOff</code> waiting reason from
        kube-state-metrics catches it; the{" "}
        <A href="/blog/kubernetes-prometheus-alert-rules">Prometheus alert rules for Kubernetes</A> article has a
        ready rule for it, along with one for OOM kills, and the{" "}
        <A href="/tools/prometheus-alert-rule-builder">Prometheus alert rule builder</A> generates Kubernetes
        workload rules as a rule file or a <code>PrometheusRule</code>.
      </p>
      <p>
        Several of the causes above can be seen in the manifest before anything is deployed. The{" "}
        <A href="/tools/kubernetes-manifest-checker">Kubernetes manifest checker</A> flags containers with missing
        probes, requests or limits and containers running as root, with the fix for each. If crash loops keep coming back
        after every release, look at the release process as well: that is work I take on as a{" "}
        <A href="/hire/devops-engineer">freelance DevOps engineer</A>.
      </p>
    </Prose>
  );
}
