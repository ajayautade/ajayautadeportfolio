// Checked on 25 December 2026 against Microsoft's post-incident review YG6T-SK8 and The Register's report of 13 December.
// All times are UTC. The timeout figures come from a small local server that accepts a request and never answers, called
// from Node 22. The advice is opinion; nothing here describes a system of mine that was affected.
import type { PostMeta } from "@/lib/posts";
import CodeBlock from "@/components/site/CodeBlock";
import { A, H2, Prose, type Heading } from "@/components/blog/Prose";

export const meta: PostMeta = {
  slug: "azure-storage-outage-december-2026-lessons",
  title: "A security scan took out Azure storage. Your cluster has the same weak spot",
  seoTitle: "Azure outage December 2026: cause and what to change",
  description:
    "What Microsoft's review says about the December 13, 2026 Azure storage outage, and what a small team can change: agent rollouts, timeouts and alerts.",
  date: "2026-12-25",
  tags: ["Azure", "Reliability", "Kubernetes"],
  readingMinutes: 6,
  service: "monitoring-observability",
  cta: "Would you know within minutes if a service you depend on got slow without going down? I can go through your dependencies, timeouts and alerts with you and fix the gaps.",
};

export const headings: Heading[] = [
  { id: "what-happened", title: "What happened" },
  { id: "agents", title: "The things you roll out without calling it a deployment" },
  { id: "second-region", title: "A second region wouldn't have been a clean escape" },
  { id: "timeouts", title: "Slow is worse than down" },
  { id: "alerts", title: "The alerts were late too" },
];

const daemonset = `
apiVersion: apps/v1
kind: DaemonSet
metadata:
  name: security-agent-canary
spec:
  minReadySeconds: 300
  updateStrategy:
    type: RollingUpdate
    rollingUpdate:
      maxUnavailable: 1
  selector:
    matchLabels: { app: security-agent, track: canary }
  template:
    metadata:
      labels: { app: security-agent, track: canary }
    spec:
      nodeSelector:
        agent-track: canary
      containers:
        - name: agent
          image: registry.example.com/security-agent:4.2.1
`;

const timeout = `
const res = await fetch(url, { signal: AbortSignal.timeout(2000) });
`;

const measured = `
with a timeout:  2.0s TimeoutError
default:         300.9s TypeError: fetch failed (UND_ERR_HEADERS_TIMEOUT)
`;

export default function Article() {
  return (
    <Prose>
      <p>
        At 17:20 UTC on Sunday, December 13, storage servers in 57 Azure regions started dropping out. The first statements pointed to a
        recent software change. Microsoft&rsquo;s{" "}
        <A href="https://azure.status.microsoft/en-us/status/history/?trackingId=YG6T-SK8">own review</A> names something else: an
        internal security scan, authorized, run by Microsoft against Microsoft.
      </p>
      <p>
        I don&rsquo;t want to pile on. Their review is unusually frank and it&rsquo;s worth twenty minutes of your time. What
        interested me is that the same mistake is easy to make with ten servers.
      </p>

      <H2 id="what-happened">What happened</H2>
      <p>
        Every storage server runs a Host Agent. It had a bug that had been there since the service was created, and nothing had ever
        triggered it. The scan did. When that agent stops unexpectedly, the platform takes the server out of service on purpose,
        because it can no longer be sure the server is healthy. Sensible for one server. This time it was never more than a tenth of the servers in a region, but it was 57 regions at once.
      </p>
      <p>
        The scan ended around 18:25 and servers kept crashing after it. Engineers had a recovery procedure they trusted at 20:11, but
        tooling and permissions got in the way of automating it, and it wasn&rsquo;t running at scale until 23:46. Nearly all data was
        reachable again by 04:30, and the last services recovered at 11:55 the next day. No data was lost.
      </p>
      <p>
        Microsoft rolls its software out in stages, with pauses to see what breaks. The scan went through none of that, because it had
        been classed as an assessment and those rules were for deployments.
      </p>

      <H2 id="agents">The things you roll out without calling it a deployment</H2>
      <p>
        Your application probably goes through staging, a review and a gradual rollout. Does the log shipper? The security agent that
        updates itself? The Ansible run that &ldquo;only changes sysctl&rdquo;, the admission policy, the cron job copied to every
        host? Those reach every machine at once, usually with more privileges than the application has.
      </p>
      <p>
        On Kubernetes the usual vehicle is a DaemonSet. Its default rolling update takes one node at a time, which feels safe. But it
        only waits for the new pod to become Ready. If an agent starts well and starves the node ten minutes later, the rollout has reached plenty of other nodes before anybody
        notices.
      </p>
      <p>
        My fix is dull. Label two or three nodes, give them their own copy of the DaemonSet, and put new versions there first. Leave
        it for a day. Then change the main one, whose node affinity skips the canary nodes.
      </p>
      <CodeBlock lang="yaml" title="security-agent-canary.yaml" code={daemonset} />
      <p>
        <code>minReadySeconds</code> makes each node wait five minutes before the next one starts. It won&rsquo;t catch everything, but
        it turns &ldquo;all nodes&rdquo; into &ldquo;a few nodes&rdquo; for anything that breaks quickly. And pin the version. An agent
        on <code>latest</code> or with auto-update switched on is a deployment that someone else schedules for you.
      </p>

      <H2 id="second-region">A second region wouldn&rsquo;t have been a clean escape</H2>
      <p>
        After every outage somebody proposes multi-region, and after a big one, multi-cloud. Look at the shape of this one first. 57
        regions had trouble simultaneously, each of them partly. Your failover region was quite likely on the list. Your health check
        might also have said everything was fine, since a single test file on a healthy server tells you nothing about the unlucky ones.
        Microsoft says the same about Key Vault: within one vault, some secrets could be affected and others not.
      </p>
      <p>
        For a small team I&rsquo;d put multi-cloud last. You&rsquo;d run two of everything, understand each of them half as well, and
        test the failover once. A better use of a week is a list of what your service needs from the outside, split in two: what it
        needs to <em>start</em>, and what it needs to answer a request.
      </p>
      <p>
        The first half is where the surprises are. Secrets and container images are the common ones, and both Key Vault and the
        container registry were affected that night. Pods that were already running could carry on with what they had in memory. Pods that had to be created <A href="/blog/kubernetes-imagepullbackoff">might not get a secret or an image</A>. So during an incident like this the worst thing you can do is restart things to see if it
        helps, and the second worst is letting your liveness probes do it for you.{" "}
        <A href="/blog/kubernetes-liveness-readiness-startup-probes">Don&rsquo;t check a remote dependency in a liveness probe</A>,
        ever.
      </p>

      <H2 id="timeouts">Slow is worse than down</H2>
      <p>
        When a dependency refuses the connection, your code gets an error at once and can deal with it. When it accepts the connection
        and then says nothing, your code waits. Here is Node 22&rsquo;s <code>fetch</code> against a test server that accepts a request and never replies:
      </p>
      <CodeBlock lang="text" code={measured} />
      <p>
        Five minutes, for one request. All that time it holds memory and perhaps a database connection, and soon the pages that never
        touch storage are slow as well. One argument fixes it:
      </p>
      <CodeBlock lang="js" code={timeout} />
      <p>
        Go through the calls you make and find the ones with no timeout. Python&rsquo;s <code>requests</code> has none unless you pass
        it. The number matters less than having one. Then decide what the user sees when it fires, because &ldquo;profile pictures
        are missing&rdquo; is a much better evening than &ldquo;the site is down&rdquo;.
      </p>

      <H2 id="alerts">The alerts were late too</H2>
      <p>
        Application Insights and Log Analytics had delays until 19:44 on December 14, almost eight hours after the storage incident was
        declared over, and Microsoft warned of missed or late alerts. If your monitoring lives entirely inside the provider it
        watches, you can lose both in one go.
      </p>
      <p>
        You don&rsquo;t need a second monitoring stack. You need one check that runs somewhere else, loads a page that touches your
        database and your storage, and can phone you. An uptime service does it. So does a cron job on a cheap server at another
        provider, as long as something complains when the cron job itself goes quiet.
      </p>
      <p>
        Microsoft expects to have the permanent fix out in April 2027, and scans now roll out in stages like any other change. I&rsquo;d
        copy that second part this week. Write down everything that can touch all your machines in one go. If the list has something on it
        that surprises you, that&rsquo;s where to start.
      </p>
    </Prose>
  );
}
