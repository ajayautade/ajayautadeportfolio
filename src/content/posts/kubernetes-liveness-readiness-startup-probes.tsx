// Probe behaviour and field defaults checked against the Kubernetes "Liveness, Readiness and Startup Probes"
// concept page and the "Configure Liveness, Readiness and Startup Probes" task page.
import type { PostMeta } from "@/lib/posts";
import CodeBlock from "@/components/site/CodeBlock";
import { A, Callout, DataTable, H2, H3, Prose, type Heading } from "@/components/blog/Prose";

export const meta: PostMeta = {
  slug: "kubernetes-liveness-readiness-startup-probes",
  title: "Liveness, readiness and startup probes: what each one does and how to set them",
  seoTitle: "Kubernetes liveness vs readiness vs startup probes",
  description:
    "What happens when each Kubernetes probe fails, the default timings, a sensible setup for a web service, and the probe mistakes that cause outages.",
  date: "2026-12-18",
  tags: ["Kubernetes", "Monitoring", "Docker"],
  readingMinutes: 9,
  service: "docker-kubernetes",
  cta: "Rollouts that drop requests, or pods restarted by their own health checks? I can review the probes, resources and rollout settings across your workloads and fix what is causing it.",
  summary:
    "A failing readiness probe takes the pod out of its Service but leaves it running; a failing liveness probe restarts the container; a startup probe holds both back until the app has started. With the defaults, a probe runs every 10 seconds, times out after 1 second, and acts after 3 failures in a row.",
  faqs: [
    {
      q: "What is the difference between a liveness probe and a readiness probe?",
      a: "A failing readiness probe marks the pod not ready, so Services stop sending it traffic, but the container keeps running. A failing liveness probe makes the kubelet restart the container. Readiness is for temporary inability to serve; liveness is for a process that is stuck and will not recover by itself.",
    },
    {
      q: "What are the default settings for a Kubernetes probe?",
      a: "initialDelaySeconds 0, periodSeconds 10, timeoutSeconds 1, successThreshold 1 and failureThreshold 3. So by default a probe runs every 10 seconds, each check must answer within 1 second, and three failures in a row trigger the action.",
    },
    {
      q: "When do I need a startup probe?",
      a: "When the application takes longer to start than the liveness probe allows. The startup probe runs first and the other probes wait until it succeeds, so a slow start gets failureThreshold times periodSeconds to finish while the liveness probe can stay strict.",
    },
    {
      q: "Should a liveness probe check the database?",
      a: "No. If the database has a short outage, every pod's liveness probe fails together and Kubernetes restarts all of them, which does not fix the database and adds a cold start on top. Liveness should check only that the process itself is working.",
    },
  ],
};

export const headings: Heading[] = [
  { id: "three-probes", title: "Three probes, three different actions" },
  { id: "timings", title: "The settings and their defaults" },
  { id: "probe-types", title: "How a probe checks" },
  { id: "a-good-setup", title: "A sensible setup for a web service" },
  { id: "mistakes", title: "Probe mistakes that cause outages" },
  { id: "checking", title: "Seeing what the probes are doing" },
];

const fullExample = `
containers:
  - name: api
    image: registry.example.com/shop/api:1.4.3
    ports:
      - name: http
        containerPort: 8080
    startupProbe:
      httpGet:
        path: /livez
        port: http
      periodSeconds: 5
      failureThreshold: 24     # up to 24 x 5s = 120s to start
    readinessProbe:
      httpGet:
        path: /readyz          # can the app serve requests right now?
        port: http
      periodSeconds: 5
      failureThreshold: 2      # out of the Service after about 10s
    livenessProbe:
      httpGet:
        path: /livez           # is the process itself alive?
        port: http
      periodSeconds: 10
      timeoutSeconds: 2
      failureThreshold: 3      # restarted after about 30s of failures
`;

const otherTypes = `
# TCP: success if the port accepts a connection
readinessProbe:
  tcpSocket:
    port: 5432

# gRPC: uses the standard gRPC health checking protocol
livenessProbe:
  grpc:
    port: 9090

# exec: success if the command exits 0
livenessProbe:
  exec:
    command: ["sh", "-c", "test -f /tmp/healthy"]
`;

const describe = `
kubectl describe pod api-6f8b9c7d5f-q4zt2 -n shop
...
    Liveness:   http-get http://:http/livez delay=0s timeout=2s period=10s #success=1 #failure=3
    Readiness:  http-get http://:http/readyz delay=0s timeout=1s period=5s #success=1 #failure=2
...
Events:
  Warning  Unhealthy  kubelet  Readiness probe failed: HTTP probe failed with statuscode: 503
  Warning  Unhealthy  kubelet  Liveness probe failed: Get "http://10.0.3.17:8080/livez": context deadline exceeded
  Normal   Killing    kubelet  Container api failed liveness probe, will be restarted
`;

const notReady = `
# Pods that are running but not ready, and so not receiving traffic
kubectl get pods -n shop
NAME                   READY   STATUS    RESTARTS   AGE
api-6f8b9c7d5f-q4zt2   0/1     Running   0          4m

# Which pod IPs the Service is sending traffic to right now
kubectl get endpointslices -n shop -l kubernetes.io/service-name=api
`;

export default function Article() {
  return (
    <Prose>
      <p>
        Probes are a few lines of YAML that decide when Kubernetes sends a pod traffic and when it restarts it.
        Left out, a rollout can send users to pods that have not finished starting. Set carelessly, they cause
        the outage themselves: a slow dependency makes every pod fail its health check at once, and Kubernetes
        restarts the whole service. This is what each probe does, what the defaults mean in seconds, and the setup
        I start from for a web service.
      </p>

      <H2 id="three-probes">Three probes, three different actions</H2>
      <p>
        All three probes run the same kinds of check. What differs is what the kubelet does when the check fails,
        as the{" "}
        <A href="https://kubernetes.io/docs/concepts/configuration/liveness-readiness-startup-probes/">
          probes documentation
        </A>{" "}
        describes:
      </p>
      <DataTable
        caption="What each probe does when it fails"
        head={["Probe", "When it fails", "Use it to answer"]}
        rows={[
          ["Readiness", "The pod is marked not ready and removed from its Services' endpoints. The container keeps running.", "Can this pod take requests right now?"],
          ["Liveness", "The kubelet restarts the container.", "Is this process stuck in a way only a restart will fix?"],
          ["Startup", "Until it succeeds, the other two probes do not run. If it fails failureThreshold times, the container is restarted.", "Has the application finished starting?"],
        ]}
      />
      <p>
        Readiness runs for the whole life of the container, not only at start-up. A pod can go not ready under
        load or while a cache rebuilds, stop getting traffic, and come back when the probe passes again, without
        ever restarting. That is what makes readiness the safe probe and liveness the dangerous one: a wrong
        readiness probe costs some capacity, while a wrong liveness probe restarts working containers.
      </p>
      <p>
        Readiness also controls rollouts. A Deployment counts a new pod as available only once it is ready, so
        without a readiness probe, a rolling update moves on as soon as the container has started, and old pods
        are removed while the new ones may still be loading.
      </p>

      <H2 id="timings">The settings and their defaults</H2>
      <p>Each probe has the same five timing fields. Leave them out and you get these:</p>
      <DataTable
        caption="Probe timing fields and their default values"
        head={["Field", "Default", "Meaning"]}
        rows={[
          ["initialDelaySeconds", "0", "Wait this long after the container starts before the first check"],
          ["periodSeconds", "10", "Time between checks"],
          ["timeoutSeconds", "1", "How long one check may take before it counts as a failure"],
          ["failureThreshold", "3", "Failures in a row before the probe acts"],
          ["successThreshold", "1", "Successes in a row to count as passing again; must be 1 for liveness and startup"],
        ]}
      />
      <p>
        So a default liveness probe restarts a container after roughly 30 seconds of failing (three checks, 10
        seconds apart). The 1-second timeout is the default that bites most often: an endpoint that normally
        answers in 50 milliseconds can take longer during a garbage-collection pause or a traffic spike, and every
        slow answer counts as a failure.
      </p>
      <Callout title="Use a startup probe, not a long initialDelaySeconds">
        <p>
          A long <code>initialDelaySeconds</code> on the liveness probe makes every start wait that long, and still
          kills an unusually slow one. A startup probe gives the application up to{" "}
          <code>failureThreshold × periodSeconds</code> to start, hands over to the other probes the moment it
          passes, and leaves the liveness probe strict for the rest of the container&apos;s life.
        </p>
      </Callout>

      <H2 id="probe-types">How a probe checks</H2>
      <p>Each probe uses one of four mechanisms:</p>
      <ul>
        <li>
          <strong>httpGet</strong> calls a path on the container. Any status from 200 to 399 is success. This is the
          usual choice for web services.
        </li>
        <li>
          <strong>tcpSocket</strong> succeeds if the port accepts a connection. It proves something is listening,
          not that it works, so it suits databases and services without an HTTP endpoint.
        </li>
        <li>
          <strong>grpc</strong> calls the standard gRPC health checking service on a port, for gRPC servers that
          implement it.
        </li>
        <li>
          <strong>exec</strong> runs a command inside the container and succeeds on exit code 0. It starts a new
          process for every check, so on a short period across many pods it costs real CPU; prefer one of the
          others where you can.
        </li>
      </ul>
      <CodeBlock lang="yaml" code={otherTypes} />

      <H2 id="a-good-setup">A sensible setup for a web service</H2>
      <p>
        Give the application two endpoints that answer two different questions, then point the probes at them:
      </p>
      <ul>
        <li>
          <strong>/livez</strong> answers only &quot;is this process working?&quot;. It does no I/O: if the
          request handler can run and return 200, the process is alive. It must not check the database or any other
          service.
        </li>
        <li>
          <strong>/readyz</strong> answers &quot;should this pod get traffic?&quot;. It can check what the pod needs
          to serve: that start-up work is done and that its connection pool to the database is usable. It should
          return 503 while the pod is shutting down, too.
        </li>
      </ul>
      <CodeBlock lang="yaml" title="deployment.yaml (excerpt)" code={fullExample} />
      <p>
        The startup probe reuses <code>/livez</code> and allows two minutes to start. Readiness checks more often
        and acts sooner, because taking a pod out of rotation is cheap and reversible. Liveness is slower and more
        forgiving, with a 2-second timeout, because a restart is neither. Adjust the numbers to how your
        application really behaves: how long it takes to start on a busy node, and how slow its health endpoint
        gets under load.
      </p>

      <H2 id="mistakes">Probe mistakes that cause outages</H2>

      <H3>A liveness probe that checks dependencies</H3>
      <p>
        This is the big one. If <code>/livez</code> checks the database and the database has a 30-second hiccup,
        every pod fails liveness together and Kubernetes restarts all of them. The database recovers; your service
        is now cold-starting every pod at once, which can take longer than the original problem. Dependencies
        belong in readiness, or nowhere: if every pod depends on the same database, taking all of them out of the
        Service changes nothing for users either.
      </p>

      <H3>The same endpoint and settings for liveness and readiness</H3>
      <p>
        If both probes hit the same path with the same thresholds, they fail together, and the restart wins. The
        pod never gets the chance to drop out of traffic, recover and come back. Use separate endpoints, or at least
        a liveness probe that tolerates more failures than readiness.
      </p>

      <H3>A liveness probe that kills slow starts</H3>
      <p>
        If start-up takes longer than the liveness probe allows, the container is restarted before it is ready,
        starts again, and is restarted again: a{" "}
        <A href="/blog/kubernetes-crashloopbackoff">CrashLoopBackOff</A> caused entirely by the probe. The events
        show <code>failed liveness probe, will be restarted</code> while the logs show the application still
        starting. The fix is a startup probe.
      </p>

      <H3>A timeout shorter than the endpoint under load</H3>
      <p>
        With the default 1-second timeout, a health endpoint that slows down under load fails exactly when the
        service is busiest, and a liveness restart then removes capacity at the worst moment. Keep health endpoints
        cheap, run them outside any request queue if your framework allows it, and set a timeout that leaves room.
      </p>

      <H3>No readiness probe at all</H3>
      <p>
        Without one, a pod is ready the moment its container starts. Every rollout and every scale-out sends
        requests to pods that are still loading, and users see errors that never show up in a test with one pod.
        The{" "}
        <A href="/tools/kubernetes-manifest-checker">Kubernetes manifest checker</A> flags containers with no
        readiness or liveness probe.
      </p>

      <H2 id="checking">Seeing what the probes are doing</H2>
      <p>
        <code>kubectl describe pod</code> shows each probe as Kubernetes understood it, with every timing filled in,
        and the probe failures in the events. Compare the first block with what you meant to configure:
      </p>
      <CodeBlock lang="bash" code={describe} />
      <p>
        A pod failing only readiness is easy to miss, because its status still says Running. Look at the READY
        column, and at the endpoints the Service is actually using:
      </p>
      <CodeBlock lang="bash" code={notReady} />
      <p>
        For alerting, kube-state-metrics reports pods that are not ready and containers that keep restarting; the{" "}
        <A href="/blog/kubernetes-prometheus-alert-rules">Prometheus alert rules for Kubernetes</A> article has rules
        for both.
      </p>
    </Prose>
  );
}
