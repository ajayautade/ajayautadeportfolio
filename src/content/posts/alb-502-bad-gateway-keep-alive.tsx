// Checked on 26 December 2026. The race and the fix were run locally with Node 22.24: a small stand-in for the load balancer
// reused each connection once after a random 0 to 10 second pause, through a relay adding 1 ms each way (4 runs of 8,000 requests
// per setting). It was not a real Application Load Balancer. Idle times were measured for Node 22.24, gunicorn 27.0.1, uvicorn 0.58
// and Go 1.27.5; the others come from the source of Puma (6.6.0 and main), Tomcat, Apache httpd and nginx. The Node 27 change is in
// the Node docs on main. Load balancer behaviour and log fields: the AWS pages for troubleshooting, access logs and attributes.
// ECS order: the ECS task lifecycle page. Pod shutdown: Kubernetes docs and the EKS best practices guide. The awk command ran on
// sample lines in the documented format. The AWS, Terraform and Kubernetes snippets were not run.
import type { PostMeta } from "@/lib/posts";
import CodeBlock from "@/components/site/CodeBlock";
import { A, DataTable, H2, Prose, type Heading } from "@/components/blog/Prose";

export const meta: PostMeta = {
  slug: "alb-502-bad-gateway-keep-alive",
  title: "Random 502s from your AWS load balancer, and nothing in the app's log",
  seoTitle: "ALB 502 Bad Gateway: how to fix the random ones",
  description:
    "Why an AWS Application Load Balancer returns a 502 now and then, how to find the cause in the access log, and the timeout and shutdown settings that stop it.",
  date: "2026-12-26",
  tags: ["AWS", "ECS", "Kubernetes", "Reliability"],
  readingMinutes: 7,
  service: "cloud-optimization-reliability",
  cta: "Seeing 502s that nobody can reproduce? I can read the load balancer logs, find which of these it is, and fix the timeouts and deploys behind it.",
  summary:
    "Random 502s from an Application Load Balancer usually mean the app closed an idle connection just as the load balancer reused it. The load balancer keeps connections for 60 seconds, while Node.js closes them after about 5. Set the app's keep-alive timeout above the load balancer's idle timeout, for example 65 seconds. If the 502s come with deploys, fix the shutdown instead.",
  faqs: [
    {
      q: "What should the keep-alive timeout be behind an AWS Application Load Balancer?",
      a: "Longer than the load balancer's idle timeout, which is 60 seconds unless someone changed it. 65 seconds is a common choice. If you raise the idle timeout on the load balancer later, raise the app's keep-alive timeout with it.",
    },
    {
      q: "How do I know if the 502 came from the load balancer or from my app?",
      a: "Look at the target status code in the access log, which is field 10. If it says 502, your app or a proxy in front of it sent the error. If it is a dash, the load balancer never got an answer it could use and made the 502 itself.",
    },
  ],
};

export const headings: Heading[] = [
  { id: "who-sent-it", title: "Find out who sent the 502" },
  { id: "the-race", title: "The five-second race" },
  { id: "check-yours", title: "What does your server do?" },
  { id: "fix-it", title: "The fix is one number" },
  { id: "deploys", title: "If they come with a deploy" },
  { id: "every-time", title: "If the same URL fails every time" },
  { id: "other-codes", title: "503 and 504 are different problems" },
  { id: "afterwards", title: "Check that it worked" },
];

const awk = `
zcat *.log.gz | awk '$9 == 502 { print substr($2, 1, 16), $5, $7, $10 }' | sort
`;

const awkOut = `
2026-12-26T09:14 10.0.1.12:3000 0.002 -
2026-12-26T11:02 10.0.2.40:3000 0.011 502
`;

const oneLiner = `
time (exec 3<>/dev/tcp/localhost/3000
  printf 'GET / HTTP/1.1\\r\\nHost: x\\r\\n\\r\\n' >&3
  cat <&3 >/dev/null)
`;

const node = `
const server = app.listen(3000);
server.keepAliveTimeout = 65_000; // the load balancer waits 60 s
`;

const others = `
next start --keepAliveTimeout 65000          # Next.js
KEEP_ALIVE_TIMEOUT=65000 node server.js      # Next.js, standalone build
uvicorn app:app --timeout-keep-alive 65
gunicorn app:app --threads 4 --keep-alive 65
`;

const describe = `
aws elbv2 describe-load-balancer-attributes \\
  --load-balancer-arn "$ALB_ARN" \\
  --query "Attributes[?Key=='idle_timeout.timeout_seconds'].Value" --output text
`;

const sigterm = `
process.on("SIGTERM", () => {
  server.close(() => process.exit(0));
});
`;

const podSpec = `
spec:
  terminationGracePeriodSeconds: 60
  containers:
    - name: app
      lifecycle:
        preStop:
          sleep:
            seconds: 15
`;

export default function Article() {
  return (
    <Prose>
      <p>
        A customer sends a screenshot of a white page that says 502 Bad Gateway. You open the site and it works. You look in the
        app&rsquo;s log for that minute and there&rsquo;s no error, not even the request. A few days later it happens again.
      </p>
      <p>
        The missing request is the clue. The app is healthy and never saw it, because the load balancer sent it down a connection that
        the app was closing at that very moment. That takes one setting to fix. But a 502 can also come from a deploy or from a broken
        response, so spend five minutes in the load balancer&rsquo;s own log before you change anything.
      </p>

      <H2 id="who-sent-it">Find out who sent the 502</H2>
      <p>
        The Application Load Balancer writes a line for every request if you turn on{" "}
        <A href="https://docs.aws.amazon.com/elasticloadbalancing/latest/application/load-balancer-access-logs.html">access logs</A>.
        They&rsquo;re off by default, and they won&rsquo;t cover errors that already happened, so turn them on today. You pay for the S3
        storage, not for the delivery. Then download the files for a bad hour and run:
      </p>
      <CodeBlock lang="bash" code={awk} />
      <p>You get the minute, the target, how long the target took, and the status the target sent back:</p>
      <CodeBlock lang="text" code={awkOut} />
      <p>
        The last column splits the problem in two. In the second line the app answered 502 itself, or an nginx in front of it did, so
        carry on in those logs. In the first line it&rsquo;s a dash. The load balancer got no usable answer and made up the 502 on its
        own. The rest of this article is about that dash.
      </p>
      <DataTable
        caption="What the pattern of the errors points to"
        head={["What you see", "Likely cause"]}
        rows={[
          ["A few a day, any URL, time near 0 or -1", "The keep-alive race"],
          ["A cluster within a minute or two of each release", "The old containers stop too early"],
          ["Always the same URL", "The response itself is broken"],
          ["One target only", "That container crashes. Look for restarts"],
        ]}
      />

      <H2 id="the-race">The five-second race</H2>
      <p>
        The load balancer doesn&rsquo;t open a new connection for each request. It keeps the old ones and uses them again, and it lets
        them sit idle for 60 seconds before it gives up on them. Your app has its own idea about that. A Node server closes a connection
        after about five quiet seconds.
      </p>
      <p>
        So the app is always the one that hangs up. Most of the time that&rsquo;s harmless, because the load balancer hears about it and
        opens another connection. But the news needs a moment to travel. If a request leaves in that moment, it arrives at a door that
        just closed, and the visitor gets a 502. AWS describes exactly this in{" "}
        <A href="https://docs.aws.amazon.com/elasticloadbalancing/latest/application/edit-load-balancer-attributes.html">
          its page on the idle timeout
        </A>
        .
      </p>
      <p>
        How rare is it? Here&rsquo;s a test with a small script in place of the load balancer. It sends a request to a Node server, waits
        somewhere between 0 and 10 seconds, and sends another one on the same connection if that&rsquo;s still open. The network adds a
        millisecond each way.
      </p>
      <DataTable
        caption="Failed requests with the default and the longer keep-alive timeout"
        head={["Keep-alive timeout", "Requests", "Failed"]}
        rows={[
          ["5 seconds, Node's default", "32,000", "12"],
          ["65 seconds", "32,000", "0"],
        ]}
      />
      <p>
        That&rsquo;s about one in 2,700. All twelve failed after a pause between 5,995 and 6,001 milliseconds. (Node 22 adds a second on
        top of its five.) A real load balancer will give you different numbers, but this is why nobody can reproduce it by clicking
        around. It&rsquo;s also why a quiet site can suffer more than a busy one: on a busy site, connections rarely sit still for five
        seconds.
      </p>

      <H2 id="check-yours">What does your server do?</H2>
      <p>These are the times with nothing configured. Anything under 60 seconds can lose the race:</p>
      <DataTable
        caption="How long common servers keep an idle connection open by default"
        head={["Server", "Closes after", "Safe?"]}
        rows={[
          ["Node 22, 24 and 26", "5 s, plus 1", "No"],
          ["uvicorn", "5 s", "No"],
          ["gunicorn with threads", "2 s", "No"],
          ["gunicorn, default sync worker", "Every response", "Yes"],
          ["Apache httpd", "5 s", "No"],
          ["Puma 6 and older", "20 s", "No"],
          ["Puma 7", "65 s", "Yes"],
          ["Tomcat inside Spring Boot", "60 s", "Too close"],
          ["nginx", "75 s", "Yes"],
          ["Go net/http", "Never, unless you set ReadTimeout", "Depends"],
        ]}
      />
      <p>
        The Go one is sneaky. If you set <code>ReadTimeout</code> and leave <code>IdleTimeout</code> alone, Go uses the first for both.
        A sensible-looking 10 seconds against slow clients brings the race back. The gunicorn default is safe because it says{" "}
        <code>Connection: close</code> with each response, so the load balancer never tries to reuse the connection.
      </p>
      <p>
        Node should drop off this list at some point. The version 27 alphas change the default from 5 to 65 seconds. Until you run that,
        you have to set it yourself.
      </p>
      <p>Defaults change and base images override them, so measure yours. Run this in bash on the machine or in the container:</p>
      <CodeBlock lang="bash" code={oneLiner} />
      <p>
        It sends one request and waits for the server to hang up. The <code>real</code> time it prints is your keep-alive timeout. A plain
        Node server gives 6.013 seconds. If it&rsquo;s still sitting there after a minute and a half, you&rsquo;re fine. Press
        Ctrl+C.
      </p>

      <H2 id="fix-it">The fix is one number</H2>
      <p>Make the app wait longer than the load balancer. Then the load balancer always hangs up first, and there&rsquo;s no race:</p>
      <CodeBlock lang="js" title="server.js" code={node} />
      <CodeBlock lang="bash" title="Other servers" code={others} />
      <p>
        In Go it&rsquo;s <code>IdleTimeout: 65 * time.Second</code> on the server, in Spring Boot{" "}
        <code>server.tomcat.keep-alive-timeout=65s</code>, and in Apache <code>KeepAliveTimeout 65</code>.
      </p>
      <p>
        Older advice for Node says to raise <code>headersTimeout</code> as well. You don&rsquo;t need that on Node 22: with it
        left at 60 seconds, a connection sat idle for 62 and the next request still went through.
      </p>
      <p>Before you settle on 65, look at what the load balancer is really set to:</p>
      <CodeBlock lang="bash" code={describe} />
      <p>
        Somebody may have raised it to 120 or 300 for a slow report. Then 65 loses the race again, and you need 125 or 305. Write the two
        numbers next to each other in your Terraform, with a comment, because the person who changes one won&rsquo;t know about the
        other.
      </p>
      <p>
        If there&rsquo;s <A href="/tools/nginx-config-checker">an nginx container</A> between the load balancer and the app, the load balancer talks to nginx. That&rsquo;s the one
        whose timeout counts here.
      </p>

      <H2 id="deploys">If they come with a deploy</H2>
      <p>
        Lay the times from the log next to your release times. If they match, connections aren&rsquo;t timing out. The old containers are
        being stopped with requests still inside them.
      </p>
      <p>
        First, does your app shut down politely? When it gets <code>SIGTERM</code>, a plain Node process dies on the spot. Send it the
        signal in the middle of a three-second request and the client gets an empty reply. With these lines the same request finishes
        with a 200:
      </p>
      <CodeBlock lang="js" title="server.js" code={sigterm} />
      <p>
        The signal has to reach the app too. If your Dockerfile says <code>CMD npm start</code>, npm and a shell can sit in between, and the app may
        never hear it. Use{" "}
        <code>CMD [&quot;node&quot;, &quot;server.js&quot;]</code>.
      </p>
      <p>
        <strong>On ECS</strong> the order is on your side. ECS takes the task out of the target group first and sends the signal after
        that. What can still go wrong is a request that outlives the deregistration delay. The default is 300 seconds, but many people
        cut it to 5 or 10 to make deploys faster. Keep it longer than your slowest normal request.
      </p>
      <p>
        <strong>On Kubernetes</strong> the two things happen at the same time. The pod gets its signal while the AWS Load Balancer
        Controller is still telling AWS to stop sending it traffic, so new requests keep arriving at an app that has stopped listening. Make the
        pod wait a little before it gets the signal:
      </p>
      <CodeBlock lang="yaml" code={podSpec} />
      <p>
        The built-in <code>sleep</code> works from Kubernetes 1.30 and needs no shell in the image. The grace period includes the sleep,
        so 60 here leaves 45 seconds for the last requests. Fifteen seconds is my starting point, not a rule. If you still see 502s on a
        release, give it more. A{" "}
        <A href="/blog/kubernetes-liveness-readiness-startup-probes">readiness probe</A> covers the other end, when the new pods come
        up.
      </p>

      <H2 id="every-time">If the same URL fails every time</H2>
      <p>
        Then you&rsquo;re lucky, because you can reproduce it. Call the app directly, past the load balancer, with <code>curl -v</code>.
        These are the usual ones from{" "}
        <A href="https://docs.aws.amazon.com/elasticloadbalancing/latest/application/load-balancer-troubleshooting.html">
          the AWS list
        </A>
        :
      </p>
      <ul>
        <li>The response headers are bigger than 32 KB in total. A cookie that grows with every login can get there.</li>
        <li>The response is malformed, or one of its headers isn&rsquo;t valid HTTP.</li>
        <li>The target group speaks HTTPS and the app doesn&rsquo;t, or the handshake fails.</li>
        <li>The target is a Lambda function that timed out, threw an error or returned more than 1 MB.</li>
        <li>The process dies on that request. Check for a restart, and for{" "}
          <A href="/blog/kubernetes-oomkilled-exit-code-137">exit code 137</A>, at the same minute.</li>
      </ul>

      <H2 id="other-codes">503 and 504 are different problems</H2>
      <p>They tend to end up in the same ticket, so here&rsquo;s how to keep them apart:</p>
      <DataTable
        caption="What each status code from the load balancer means"
        head={["Code", "Meaning", "Look at"]}
        rows={[
          ["502", "The target answered badly or hung up", "This article"],
          ["503", "The target group has no targets", "Is anything registered? Did the service scale to zero?"],
          ["504", "No connection in 10 s, or no answer within the idle timeout", "Slow queries, security groups"],
        ]}
      />
      <p>
        Take care with the 504. The quick fix is to raise the idle timeout on the load balancer. That works, and it also moves the finish
        line for the race. If random 502s started a week after somebody &ldquo;fixed the timeouts&rdquo;, that&rsquo;s where I&rsquo;d
        look.
      </p>

      <H2 id="afterwards">Check that it worked</H2>
      <p>
        You can&rsquo;t test for something that happens once in thousands of requests by reloading the page. Watch the{" "}
        <code>HTTPCode_ELB_502_Count</code> metric in CloudWatch instead. It only counts the ones the load balancer made itself, which is
        what you want. Compare a full week before with a full week after, and include a release or two.
      </p>
      <p>
        Then leave an alarm on it. A handful per day from a race is easy to live with for months, until the one that fails is somebody
        paying you.
      </p>
    </Prose>
  );
}
