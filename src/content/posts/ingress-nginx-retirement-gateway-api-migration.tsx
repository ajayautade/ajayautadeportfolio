// Checked on 2026-12-22. Retirement wording and dates: kubernetes.io blog posts of 2025-11-11, 2026-01-29 and
// 2026-02-27, and the kubernetes/ingress-nginx repository (archived; last releases 2026-03-19). Annotation behaviour:
// ingress-nginx docs and source (nginx.tmpl, template.go, lua_ingress.lua). Gateway API: v1.7.1 Standard channel CRDs
// and the v1.5 and v1.7 release notes. ingress2gateway: v1.2.0. IngressClass controller names: both projects' manifests.
import type { PostMeta } from "@/lib/posts";
import CodeBlock from "@/components/site/CodeBlock";
import { A, Callout, DataTable, H2, H3, Prose, type Heading } from "@/components/blog/Prose";

export const meta: PostMeta = {
  slug: "ingress-nginx-retirement-gateway-api-migration",
  title: "ingress-nginx is retired: how to check if you run it and move to Gateway API",
  seoTitle: "ingress-nginx retirement: migrate to Gateway API",
  description:
    "ingress-nginx has had no security fixes since March 2026. How to check whether you run it, what your options are, and a safe order for moving to Gateway API.",
  date: "2026-12-22",
  tags: ["Kubernetes", "Nginx", "Security"],
  readingMinutes: 10,
  service: "docker-kubernetes",
  cta: "Still on ingress-nginx and not sure what will break? I can list what your Ingresses depend on, set up the new Gateway next to the old controller, and move the traffic host by host.",
  summary:
    "The community ingress-nginx controller was retired in March 2026: no releases, no bug fixes, no security patches. It keeps running, so nothing warns you. Check for it with kubectl, install a Gateway API controller or another Ingress controller next to it, convert and test your routes, move DNS one host at a time, then remove it.",
  faqs: [
    {
      q: "Is ingress-nginx still safe to use?",
      a: "It still works, but it has had no security updates since it was retired in March 2026, and none are coming. The Kubernetes Steering and Security Response Committees say that staying on it leaves you and your users vulnerable to attack, so plan the move even if nothing is broken today.",
    },
    {
      q: "Is NGINX Ingress Controller from F5 retired too?",
      a: "No. F5's NGINX Ingress Controller is a separate project that also uses NGINX and is still released. The retired one is the Kubernetes community project, in the kubernetes/ingress-nginx repository, with annotations that start with nginx.ingress.kubernetes.io.",
    },
    {
      q: "Is the Kubernetes Ingress API being removed?",
      a: "No. The Ingress API is stable and frozen: the Kubernetes project has no plans to remove it, but it gets no new features. Only this one controller was retired, so you can keep your Ingress objects and change to another controller, although the nginx annotations will not come with you.",
    },
    {
      q: "Can I run Gateway API and ingress-nginx at the same time?",
      a: "Yes, and it is the safest way to migrate. Each controller gets its own external address, so you can test the Gateway with real host names while ingress-nginx keeps serving users, and then change DNS one host at a time.",
    },
  ],
};

export const headings: Heading[] = [
  { id: "what-ended", title: "What ended, and when" },
  { id: "which-nginx", title: "ingress-nginx or NGINX Ingress Controller?" },
  { id: "do-you-run-it", title: "How to check whether you run it" },
  { id: "options", title: "Your options" },
  { id: "migration-order", title: "A safe order for the migration" },
  { id: "move-dns", title: "Moving DNS, and moving back" },
  { id: "what-does-not-convert", title: "What does not convert" },
];

const findPods = `
kubectl get pods --all-namespaces --selector app.kubernetes.io/name=ingress-nginx
`;

const findImages = `
# By image, for installs that changed the labels
kubectl get pods -A -o jsonpath='{range .items[*]}{.metadata.namespace}{"\\t"}{.metadata.name}{"\\t"}{.spec.containers[*].image}{"\\n"}{end}' | grep ingress-nginx

# By class: which controller answers for which ingressClassName
kubectl get ingressclass -o custom-columns=NAME:.metadata.name,CONTROLLER:.spec.controller
`;

const classOutput = `
NAME    CONTROLLER
nginx   k8s.io/ingress-nginx
`;

const countAnnotations = `
kubectl get ingress -A -o json \\
  | jq -r '.items[].metadata.annotations // {} | keys[]' \\
  | grep '^nginx.ingress.kubernetes.io/' | sort | uniq -c | sort -rn
`;

const configMap = `
kubectl get configmap -n ingress-nginx ingress-nginx-controller -o yaml
kubectl get deployment -n ingress-nginx ingress-nginx-controller -o jsonpath='{.spec.template.spec.containers[0].args}'
`;

const installCrds = `
# Is Gateway API already installed, and which version?
kubectl get crd httproutes.gateway.networking.k8s.io -o jsonpath='{.metadata.annotations.gateway\\.networking\\.k8s\\.io/bundle-version}'

# If not, and your controller does not install it for you
kubectl apply --server-side -f https://github.com/kubernetes-sigs/gateway-api/releases/download/v1.7.1/standard-install.yaml

kubectl get gatewayclass
`;

const routeYaml = `
apiVersion: gateway.networking.k8s.io/v1
kind: Gateway
metadata:
  name: web
  namespace: shop
spec:
  gatewayClassName: my-gateway-class
  listeners:
  - name: http
    port: 80
    protocol: HTTP
  - name: shop-example-com-https
    port: 443
    protocol: HTTPS
    hostname: shop.example.com
    tls:
      mode: Terminate
      certificateRefs:
      - name: shop-tls
---
apiVersion: gateway.networking.k8s.io/v1
kind: HTTPRoute
metadata:
  name: shop
  namespace: shop
spec:
  parentRefs:
  - name: web
    sectionName: shop-example-com-https
  hostnames:
  - shop.example.com
  rules:
  # was: path /api(/|$)(.*) with rewrite-target: /$2
  - matches:
    - path:
        type: PathPrefix
        value: /api
    filters:
    - type: URLRewrite
      urlRewrite:
        path:
          type: ReplacePrefixMatch
          replacePrefixMatch: /
    backendRefs:
    - name: api
      port: 80
`;

const checkStatus = `
kubectl wait -n shop --for=condition=Programmed gateway/web --timeout=5m
kubectl get gateway -n shop web -o jsonpath='{.status.addresses}'

# Every parent should say Accepted=True and ResolvedRefs=True
kubectl describe httproute -n shop shop
`;

const testRoute = `
# The Gateway has an IP address
curl -sSI --resolve shop.example.com:443:203.0.113.10 https://shop.example.com/api/health

# The Gateway has a host name, as on AWS
curl -sSI --connect-to shop.example.com:443:my-gateway.elb.example.net:443 https://shop.example.com/api/health
`;

const quietCheck = `
kubectl logs -n ingress-nginx -l app.kubernetes.io/component=controller --since=24h --tail=-1 | grep '\\[shop-'
`;

export default function Post() {
  return (
    <Prose>
      <p>
        If your cluster uses <code>ingress-nginx</code>, the software that takes every request from the internet no
        longer gets security fixes. Nothing in the cluster tells you that. This guide covers what ended, how to find
        out if it affects you, and an order for the move in which each step can be undone.
      </p>

      <H2 id="what-ended">What ended, and when</H2>
      <p>
        In November 2025 the Kubernetes project{" "}
        <A href="https://kubernetes.io/blog/2025/11/11/ingress-nginx-retirement/">announced</A> that best-effort
        maintenance of Ingress NGINX would continue until March 2026, followed by &quot;no further releases, no bugfixes, and no
        updates to resolve any security vulnerabilities&quot;. The last controller releases, v1.15.1, v1.14.5 and v1.13.9, came
        out on 19 March 2026, and the{" "}
        <A href="https://github.com/kubernetes/ingress-nginx">repository</A> is now archived.
      </p>
      <p>
        A{" "}
        <A href="https://kubernetes.io/blog/2026/01/29/ingress-nginx-statement/">
          statement from the Steering and Security Response Committees
        </A>{" "}
        in January 2026 was blunter. It says that staying on the controller after its retirement leaves you and your
        users open to attack, and that no alternative is a drop-in replacement.
      </p>
      <p>Two things did not end:</p>
      <ul>
        <li>
          <strong>Running installs.</strong> Existing deployments keep working, and the images and Helm charts stay
          available. That is why this is easy to miss.
        </li>
        <li>
          <strong>The Ingress API.</strong> It is{" "}
          <A href="https://kubernetes.io/docs/concepts/services-networking/ingress/">frozen</A>, so it gets no new
          features, but the project has no plans to remove it. Other controllers still support it.
        </li>
      </ul>

      <H2 id="which-nginx">ingress-nginx or NGINX Ingress Controller?</H2>
      <p>
        Two projects have almost the same name, and only one is retired. Both use NGINX as the proxy, and that is where
        the connection ends.
      </p>
      <DataTable
        caption="How to tell the two controllers apart"
        head={["", "Retired: ingress-nginx", "Not retired: F5's controller"]}
        rows={[
          ["Repository", "kubernetes/ingress-nginx", "nginx/kubernetes-ingress"],
          ["Annotations", "nginx.ingress.kubernetes.io/", "nginx.org/"],
          ["IngressClass controller", "k8s.io/ingress-nginx", "nginx.org/ingress-controller"],
          ["Image", "registry.k8s.io/ingress-nginx/controller", "nginx/nginx-ingress"],
        ]}
      />
      <p>
        F5 also makes NGINX Gateway Fabric, which is a third product: a Gateway API implementation. Moving from
        ingress-nginx to either F5 product is still a migration, because the annotations do not carry over as they are.
      </p>

      <H2 id="do-you-run-it">How to check whether you run it</H2>
      <p>This is the command from the Kubernetes announcement. It needs permission to list pods in every namespace:</p>
      <CodeBlock code={findPods} lang="bash" />
      <p>
        An empty answer is not proof, because it depends on a label. Check the images and the IngressClasses as well:
      </p>
      <CodeBlock code={findImages} lang="bash" />
      <CodeBlock code={classOutput} lang="text" title="You run the retired controller" />
      <p>
        If your platform installed the controller for you, ask the vendor which one it is and whether they still
        patch it.
      </p>
      <p>Next, find out what you depend on. This counts every ingress-nginx annotation in the cluster:</p>
      <CodeBlock code={countAnnotations} lang="bash" />
      <p>
        That list decides how much work you have. A cluster with only <code>ssl-redirect</code> and a few plain paths
        is a short job. One with <code>configuration-snippet</code>, <code>auth-url</code> and rate limits needs a plan
        for each of those. Look at the controller&apos;s ConfigMap and arguments too, since they change the defaults
        for every Ingress:
      </p>
      <CodeBlock code={configMap} lang="bash" />

      <H2 id="options">Your options</H2>
      <p>These are three kinds of replacement, not a ranking. The right one depends mostly on your annotation list.</p>
      <H3>A Gateway API implementation</H3>
      <p>
        <A href="https://gateway-api.sigs.k8s.io/">Gateway API</A> is what the Kubernetes project recommends moving to.
        A <code>Gateway</code> holds the listeners and certificates, and an <code>HTTPRoute</code> holds the rules for
        an app. Much of what needed an annotation is now a real field: redirects, rewrites, weights and headers. The{" "}
        <A href="https://gateway-api.sigs.k8s.io/docs/implementations/list/">list of implementations</A> shows which ones
        pass the conformance tests. In alphabetical order, it includes Cilium, Envoy Gateway, Google Kubernetes Engine,
        Istio, NGINX Gateway Fabric and Traefik. Many features are optional (&quot;Extended&quot;), so compare the
        list with the ones you need.
      </p>
      <H3>Another Ingress controller</H3>
      <p>
        You keep the <code>Ingress</code> objects and change <code>ingressClassName</code>. The Kubernetes documentation
        has a{" "}
        <A href="https://kubernetes.io/docs/concepts/services-networking/ingress-controllers/">list of controllers</A>.
        This is less work when you use few annotations. Each controller has its own annotations though, so{" "}
        <code>nginx.ingress.kubernetes.io/</code> settings are normally ignored without an error. Check whether the
        controller you pick documents support for them.
      </p>
      <H3>Your cloud&apos;s load balancer controller</H3>
      <p>
        The <A href="https://kubernetes-sigs.github.io/aws-load-balancer-controller/latest/guide/gateway/gateway/">AWS Load Balancer Controller</A>{" "}
        and the GKE Gateway controller set up a managed load balancer in place of proxy pods in your cluster. Both support Gateway
        API. There is less to run and patch, and the features and price are those of the cloud load balancer.
      </p>

      <H2 id="migration-order">A safe order for the migration</H2>
      <p>
        The steps below assume Gateway API. The{" "}
        <A href="https://gateway-api.sigs.k8s.io/guides/getting-started/migrating-from-ingress-nginx/">project&apos;s own guide</A>{" "}
        for ingress-nginx users recommends the same basic idea: run both controllers, each on its own external address.
      </p>
      <H3>1. Install the new controller next to the old one</H3>
      <p>
        Follow the documentation of your implementation, which often installs the Gateway API resources too. If you
        install them yourself, use the Standard channel. Do not delete or upgrade anything that belongs to
        ingress-nginx yet.
      </p>
      <CodeBlock code={installCrds} lang="bash" />
      <H3>2. Convert the Ingresses</H3>
      <p>
        The <A href="/tools/ingress-to-gateway-api">Ingress to Gateway API converter</A> turns pasted YAML into a Gateway
        and HTTPRoutes in your browser, and lists every annotation with what it became or what to use instead. The
        Kubernetes project has a command-line tool,{" "}
        <A href="https://github.com/kubernetes-sigs/ingress2gateway">ingress2gateway</A>, that can read straight from the
        cluster. Comparing the two outputs is a cheap way to find surprises. A typical result:
      </p>
      <CodeBlock code={routeYaml} lang="yaml" title="gateway.yaml" />
      <p>
        An HTTPRoute needs the port <em>number</em> of the Service. If your Ingress uses a port name, look the number
        up with <code>kubectl get service</code>. ingress-nginx also redirects HTTP to HTTPS on hosts with
        TLS, so you need a second, small route on the <code>http</code> listener for that. The converter writes it.
      </p>
      <H3>3. Apply it and read the status</H3>
      <CodeBlock code={checkStatus} lang="bash" />
      <p>
        <code>Accepted=False</code> usually means the hostname or namespace does not fit the listener, or the controller
        does not support a filter you used. <code>ResolvedRefs=False</code> means a Service, port or Secret was not
        found, or a <code>ReferenceGrant</code> is missing for a reference to another namespace.
      </p>
      <H3>4. Test with the real host name</H3>
      <p>DNS still points to the old controller, so tell curl where to connect:</p>
      <CodeBlock code={testRoute} lang="bash" />
      <p>
        Send the same requests to both addresses and compare status codes, redirects and headers. Take the paths from
        your access logs, and include the odd ones: wrong case, missing trailing slash, double slashes, a large upload,
        a WebSocket, a slow download. Test that anything behind a login or an IP allowlist is still refused.
      </p>
      <H3>5. Sort out certificates before DNS</H3>
      <p>
        The Gateway can use the same TLS Secret, so there is nothing to reissue on day one. <A href="/blog/tls-certificate-lifetime-47-days">Renewal needs a look</A> if you
        use cert-manager. An HTTP-01 challenge is answered wherever DNS points, so the solver has to match the
        controller that gets the traffic. Certificates that cert-manager created from an Ingress annotation are also
        owned by that Ingress and are deleted with it, so set up renewal for the{" "}
        <A href="https://cert-manager.io/docs/usage/gateway/">Gateway</A> before you delete the Ingress.
      </p>

      <H2 id="move-dns">Moving DNS, and moving back</H2>
      <ol>
        <li>Lower the TTL of the record, for example to 60 seconds, and wait until the old TTL has passed.</li>
        <li>
          Start with a host that matters least. Point its record at the Gateway&apos;s address. If your DNS provider has
          weighted records, send a small share first.
        </li>
        <li>
          Watch error rates and response times for that host. If something is wrong, point the record back. The old
          controller is still running with its Ingress, so that is all a rollback takes.
        </li>
        <li>Move the other hosts the same way, one at a time.</li>
      </ol>
      <p>
        If ExternalDNS manages your records, it reads HTTPRoutes only when started with{" "}
        <code>--source=gateway-httproute</code>. Do not let the Ingress and the route both claim the same name. Decide
        which one owns it at each step.
      </p>
      <p>
        Some clients keep old DNS answers for a long time. Leave ingress-nginx running until its access log has been quiet for a few
        days:
      </p>
      <CodeBlock code={quietCheck} lang="bash" />
      <p>
        The default log format has no host name in it, but it has the upstream as{" "}
        <code>[namespace-service-port]</code>, so this finds requests for anything in the <code>shop</code> namespace.
        When it stays empty, delete the old Ingresses and uninstall the controller. Check that its{" "}
        <code>ValidatingWebhookConfiguration</code> is gone as well: it is set to fail closed, so if it stays behind with
        no controller to answer, it blocks changes to every Ingress you keep.
      </p>

      <H2 id="what-does-not-convert">What does not convert</H2>
      <p>These are the settings to look for in your annotation count. Those that protect something come first.</p>
      <DataTable
        caption="ingress-nginx annotations without a direct Gateway API equivalent"
        head={["Annotation", "What to do"]}
        rows={[
          ["whitelist-source-range", "No client IP match in HTTPRoute. Use your implementation's policy or a firewall, or the route is open to everyone."],
          ["auth-url, auth-type", "Not in the Standard channel. Use an auth policy or a proxy in front of the app."],
          ["limit-rps, limit-connections", "Use your implementation's rate limit policy, or limit at the CDN."],
          ["configuration-snippet, server-snippet", "Raw NGINX configuration. Work out what each line does and find it a new home."],
          ["proxy-read-timeout", "A different kind of timeout: NGINX limits the gap between reads, HTTPRoute limits the whole request."],
          ["proxy-body-size", "No field. The 1m default of ingress-nginx disappears too, so set a limit in the app if you relied on it."],
          ["affinity: cookie", "Session persistence is still Experimental. Use your implementation's policy."],
          ["rewrite-target with $1", "Only forms that equal a prefix change convert. There is no regular expression rewrite."],
        ]}
      />
      <H3>Behaviour that changes without an error</H3>
      <p>
        A route can be valid and still act differently. The Kubernetes blog documents{" "}
        <A href="https://kubernetes.io/blog/2026/02/27/ingress-nginx-before-you-migrate/">five of these</A>, and the
        first three catch people who never wrote a regular expression on purpose:
      </p>
      <ul>
        <li>Regular expression paths in ingress-nginx match prefixes and ignore case. Most gateways do neither.</li>
        <li>
          <code>use-regex</code> on one Ingress switches every path of that host to regular expressions, even paths in
          other Ingresses.
        </li>
        <li>
          <code>rewrite-target</code> does the same, without saying so. Requests to <code>/App</code> may work today only
          because of that.
        </li>
        <li>
          With a path of <code>/app/</code>, NGINX redirects <code>/app</code> to it. Gateway API needs a redirect rule
          for that.
        </li>
        <li>
          NGINX cleans up <code>{"//"}</code>, <code>/./</code> and <code>/../</code> before matching. Check what your
          implementation does.
        </li>
      </ul>
      <Callout title="Start with the list">
        <p>
          If you do one thing today, run the pod check and the annotation count above. The first tells you whether you
          have a problem, and the second how big it is.
        </p>
      </Callout>
      <p>
        If you are unsure whether you still need a cluster of your own for this app, read{" "}
        <A href="/blog/do-you-need-kubernetes-small-team">do you need Kubernetes</A> before you put work into the
        migration.
      </p>
    </Prose>
  );
}
