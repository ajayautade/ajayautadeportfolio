// Pull back-off timing, imagePullPolicy defaults and imagePullSecrets checked against the Kubernetes
// "Images" and "Pull an Image from a Private Registry" docs. Error strings are the ones containerd and
// the common registries (Docker Hub, ECR, GHCR) return; the exact wording varies a little by runtime.
import type { PostMeta } from "@/lib/posts";
import CodeBlock from "@/components/site/CodeBlock";
import { A, Callout, DataTable, H2, H3, Prose, type Heading } from "@/components/blog/Prose";

export const meta: PostMeta = {
  slug: "kubernetes-imagepullbackoff",
  title: "Kubernetes ImagePullBackOff and ErrImagePull: how to find out why the image won't pull",
  seoTitle: "Kubernetes ImagePullBackOff: causes and fixes",
  description:
    "What ErrImagePull and ImagePullBackOff mean, how to read the pull error in the pod events, and the fixes for bad tags, private registries, ECR and rate limits.",
  date: "2026-12-20",
  tags: ["Kubernetes", "Docker", "AWS"],
  readingMinutes: 9,
  service: "docker-kubernetes",
  cta: "Pods stuck on ImagePullBackOff after a registry or cluster change? I can trace the pull from the node to the registry and fix the credentials, policies or network path behind it.",
  summary:
    "ErrImagePull means the kubelet tried to pull the image and failed; ImagePullBackOff means it is now waiting before the next try, up to 5 minutes between attempts. The reason is in the Events of kubectl describe pod: the registry's own error message says whether the name is wrong, the credentials are missing or the node cannot reach the registry.",
  faqs: [
    {
      q: "What is the difference between ErrImagePull and ImagePullBackOff?",
      a: "ErrImagePull is the status right after a pull attempt fails. ImagePullBackOff is the status while the kubelet waits before trying again, with the delay growing after each failure up to 5 minutes. Both have the same causes, and the error message in the pod's events says which one it is.",
    },
    {
      q: "How do I see why an image pull failed?",
      a: "Run kubectl describe pod and read the Events at the bottom. The Failed event quotes the error the container runtime got from the registry, such as not found, unauthorized or too many requests, and that message points straight at the cause.",
    },
    {
      q: "Does an imagePullSecret have to be in the same namespace as the pod?",
      a: "Yes. A pod can only use Secrets from its own namespace, so a registry Secret created in default does nothing for a pod in another namespace. Create it in each namespace that pulls from the private registry, or have your tooling copy it there.",
    },
    {
      q: "Why does ImagePullBackOff happen on EKS with a private ECR repository?",
      a: "Usually the node's IAM role cannot read from ECR, the repository is in another account whose repository policy does not allow it, or nodes in private subnets have no NAT gateway or VPC endpoints to reach ECR and S3. The error message in the pod events tells these apart.",
    },
  ],
};

export const headings: Heading[] = [
  { id: "what-it-means", title: "What the two statuses mean" },
  { id: "read-the-error", title: "Read the error first" },
  { id: "error-messages", title: "What the error message points to" },
  { id: "common-causes", title: "Common causes and fixes" },
  { id: "pull-policy", title: "imagePullPolicy and why it matters here" },
  { id: "prevent-it", title: "Stopping it before it reaches the cluster" },
];

const getPod = `
kubectl get pod -n shop
NAME                   READY   STATUS             RESTARTS   AGE
api-6f8b9c7d5f-q4zt2   0/1     ImagePullBackOff   0          3m
`;

const describe = `
kubectl describe pod api-6f8b9c7d5f-q4zt2 -n shop
...
Events:
  Type     Reason   From     Message
  ----     ------   ----     -------
  Normal   Pulling  kubelet  Pulling image "registry.example.com/shop/api:1.4.3"
  Warning  Failed   kubelet  Failed to pull image "registry.example.com/shop/api:1.4.3": ... not found
  Warning  Failed   kubelet  Error: ErrImagePull
  Normal   BackOff  kubelet  Back-off pulling image "registry.example.com/shop/api:1.4.3"
  Warning  Failed   kubelet  Error: ImagePullBackOff
`;

const whichImage = `
# The exact image string each container asks for, typos and all
kubectl get pod api-6f8b9c7d5f-q4zt2 -n shop -o jsonpath='{range .spec.containers[*]}{.name}{"\\t"}{.image}{"\\n"}{end}'

# Does that tag exist? (needs only read access to the registry)
docker manifest inspect registry.example.com/shop/api:1.4.3
`;

const regcred = `
# A registry Secret in the pod's own namespace
kubectl create secret docker-registry regcred \\
  --namespace shop \\
  --docker-server=registry.example.com \\
  --docker-username=ci-puller \\
  --docker-password="$REGISTRY_TOKEN"
`;

const podSecret = `
spec:
  imagePullSecrets:
    - name: regcred
  containers:
    - name: api
      image: registry.example.com/shop/api:1.4.3
`;

const saSecret = `
# Every pod that uses this service account gets the pull secret, without editing each manifest
kubectl patch serviceaccount default -n shop \\
  -p '{"imagePullSecrets": [{"name": "regcred"}]}'
`;

const ecrChecks = `
# Which role do the nodes use?
aws eks describe-nodegroup --cluster-name prod --nodegroup-name general \\
  --query 'nodegroup.nodeRole' --output text

# Does that role have ECR read access?
aws iam list-attached-role-policies --role-name <node-role-name>

# Does the image exist with that tag, in that region?
aws ecr describe-images --repository-name shop/api --image-ids imageTag=1.4.3 --region eu-west-1
`;

const nodePull = `
# On the node itself (SSH or a debug pod with host access): pull with the same runtime the kubelet uses
crictl pull registry.example.com/shop/api:1.4.3
`;

const arch = `
# Platforms the image was built for
docker buildx imagetools inspect registry.example.com/shop/api:1.4.3

# Platforms the nodes run
kubectl get nodes -L kubernetes.io/arch
`;

export default function Article() {
  return (
    <Prose>
      <p>
        A new deploy goes out, and instead of starting, the pods sit at <code>ErrImagePull</code> and then{" "}
        <code>ImagePullBackOff</code>. Nothing from your application has run yet, so there are no application logs
        to read. The good news is that this is one of the easier statuses to diagnose: the registry has already
        said what is wrong, and Kubernetes keeps its answer in the pod&apos;s events. This is where to find it and
        what each answer means.
      </p>

      <H2 id="what-it-means">What the two statuses mean</H2>
      <p>
        Before a container can start, the kubelet on the node asks the container runtime (containerd on most
        clusters today) to pull its image. If that pull fails, the container is reported as waiting with the
        reason <code>ErrImagePull</code>. The kubelet then tries again with a growing delay between attempts, and
        while it waits the reason is <code>ImagePullBackOff</code>. The{" "}
        <A href="https://kubernetes.io/docs/concepts/containers/images/#imagepullbackoff">Images documentation</A>{" "}
        describes the delay as increasing up to a compiled-in limit of 300 seconds (5 minutes).
      </p>
      <p>
        So the two names are the same problem at two moments, and the pod alternates between them. The restart
        count stays at 0, because no container has started. That is the quickest way to tell this apart from{" "}
        <A href="/blog/kubernetes-crashloopbackoff">CrashLoopBackOff</A>, where the image pulled fine and the
        container keeps exiting.
      </p>
      <CodeBlock lang="bash" code={getPod} />

      <H2 id="read-the-error">Read the error first</H2>
      <p>
        Do not start by changing things. Run <code>kubectl describe pod</code> and read the Events at the bottom:
      </p>
      <CodeBlock lang="bash" code={describe} />
      <p>
        The line that matters is the first <code>Failed</code> event, <code>Failed to pull image ...</code>. After
        the image name it quotes the error the runtime got back, and that error usually comes straight from the
        registry. <code>Error: ErrImagePull</code> and <code>Error: ImagePullBackOff</code> underneath only repeat
        the status. If the events have already aged out, <code>kubectl get events -n shop --sort-by=.metadata.creationTimestamp</code>{" "}
        shows what is left, and deleting the pod so its controller creates a new one gives you a fresh set. The{" "}
        <A href="/tools/kubernetes-pod-troubleshooter">pod troubleshooter</A> picks out the right line if you paste the
        whole description.
      </p>
      <p>
        Then check which image the pod is really asking for. The manifest in Git is not always what reached the
        cluster, especially when a pipeline fills in the tag:
      </p>
      <CodeBlock lang="bash" code={whichImage} />

      <H2 id="error-messages">What the error message points to</H2>
      <p>
        The wording differs a little between runtimes and registries, but the key phrase is almost always one of
        these:
      </p>
      <DataTable
        caption="Image pull error messages and their usual causes"
        head={["The error says", "Usually means", "Look at"]}
        rows={[
          ["not found, manifest unknown", "The registry has no image with that name and tag", "The image string, the tag your pipeline pushed, and the registry or region"],
          ["pull access denied, repository does not exist or may require authorization", "Either the name is wrong or the repository is private and no credentials were sent", "The name first, then imagePullSecrets"],
          ["unauthorized, authentication required, 401, 403", "Credentials were sent but rejected, or lack read access", "The Secret's contents and expiry, the token's scopes, the node's IAM role"],
          ["toomanyrequests, rate limit", "The registry is throttling pulls from your nodes' IP address or account", "Docker Hub limits, authenticated pulls or a mirror"],
          ["i/o timeout, no such host, connection refused", "The node cannot reach the registry over the network", "DNS, NAT gateway, VPC endpoints, firewall or proxy"],
          ["x509: certificate signed by unknown authority", "The node does not trust the registry's TLS certificate", "The runtime's CA configuration on the node"],
          ["no matching manifest for linux/amd64", "The image was not built for the node's CPU architecture", "The image's platforms and the node's kubernetes.io/arch label"],
        ]}
      />
      <Callout title="InvalidImageName is different">
        <p>
          If the status is <code>InvalidImageName</code>, Kubernetes never tried to pull: the image string itself
          cannot be parsed, for example because it has upper-case letters in the repository name, a stray space or
          a variable that was never filled in. Fix the string; credentials and networking are not involved.
        </p>
      </Callout>

      <H2 id="common-causes">Common causes and fixes</H2>

      <H3>A tag that does not exist</H3>
      <p>
        <strong>Confirm:</strong> <code>not found</code> or <code>manifest unknown</code>, and{" "}
        <code>docker manifest inspect</code> on the same string fails too. Most of the time the pipeline deployed
        a tag before the build that pushes it finished, pushed to a different registry or region, or the tag in
        the manifest has a typo.
      </p>
      <p>
        <strong>Fix:</strong> make the deploy job depend on the push job and pass it the exact tag (or digest) the
        build produced, rather than rebuilding the name in a second place. If you use a tag per commit, the deploy
        should use the same commit SHA the build used.
      </p>

      <H3>A private registry with no credentials, or the wrong ones</H3>
      <p>
        <strong>Confirm:</strong> <code>pull access denied</code>, <code>unauthorized</code> or a 401, for a
        repository you know exists. A registry that sees no credentials often says the repository does not exist
        rather than admitting it is private, so a wrong name and a missing secret can look the same; check the
        name first.
      </p>
      <p>
        <strong>Fix:</strong> create a registry Secret in the pod&apos;s namespace and reference it, as in the{" "}
        <A href="https://kubernetes.io/docs/tasks/configure-pod-container/pull-image-private-registry/">
          private registry guide
        </A>
        . Use a token that can only read, not a personal password:
      </p>
      <CodeBlock lang="bash" code={regcred} />
      <CodeBlock lang="yaml" title="deployment.yaml (excerpt)" code={podSecret} />
      <p>
        Two things catch people. The Secret must live in the same namespace as the pod, because a pod cannot read
        Secrets from anywhere else. And the <code>--docker-server</code> value must match the registry host in the
        image name. If many workloads pull from the same registry, add the Secret to their service account once
        instead of to every manifest:
      </p>
      <CodeBlock lang="bash" code={saSecret} />
      <p>
        If the pull worked for a while and then stopped, check whether the token in the Secret expired. ECR
        passwords from <code>aws ecr get-login-password</code> last 12 hours, so a Secret made from one by hand on a
        cluster outside AWS fails the next day. Clusters outside AWS that pull from ECR need something that renews
        the Secret, or a credential provider on the nodes.
      </p>

      <H3>ECR on EKS: the node role, the account or the network</H3>
      <p>
        On EKS, nodes pull from ECR with their own IAM role, so no Secret is needed for repositories in the same
        account. When it fails, it is usually one of three things:
      </p>
      <ul>
        <li>
          <strong>The node role cannot read ECR</strong>, which shows as a 403 or <code>unauthorized</code>. The AWS
          managed policy <code>AmazonEC2ContainerRegistryReadOnly</code> on the node role covers it.
        </li>
        <li>
          <strong>The repository is in another account.</strong> The repository policy in that account has to allow
          the node role (or your account) to pull, as well as the node role allowing it on your side.
        </li>
        <li>
          <strong>The nodes cannot reach ECR</strong>, which shows as an <code>i/o timeout</code>. Nodes in private
          subnets need a NAT gateway or VPC endpoints: <code>ecr.api</code> and <code>ecr.dkr</code> interface
          endpoints, plus an S3 gateway endpoint, because ECR serves image layers from S3. The{" "}
          <A href="/blog/aws-nat-gateway-cost">NAT gateway cost article</A> covers when the endpoints are cheaper.
        </li>
      </ul>
      <CodeBlock lang="bash" code={ecrChecks} />

      <H3>Docker Hub rate limits</H3>
      <p>
        <strong>Confirm:</strong> <code>toomanyrequests</code> in the event, often on several pods at once, and
        often after nodes were replaced or scaled out, so they all pulled at the same moment. Docker Hub limits
        anonymous pulls per IP address, and every node behind one NAT gateway shares that address. The current
        limits are on Docker&apos;s{" "}
        <A href="https://docs.docker.com/docker-hub/usage/">usage and limits page</A>.
      </p>
      <p>
        <strong>Fix:</strong> pull with an authenticated Docker account through an imagePullSecret, or better, copy
        the public images you depend on into your own registry and pull from there. On AWS, an ECR pull-through
        cache rule does that copy for you on first use.
      </p>

      <H3>The node cannot reach the registry</H3>
      <p>
        <strong>Confirm:</strong> <code>i/o timeout</code>, <code>no such host</code> or <code>connection refused</code>.
        To separate Kubernetes from the network, pull the same image from the node with the runtime the kubelet
        uses:
      </p>
      <CodeBlock lang="bash" code={nodePull} />
      <p>
        <strong>Fix:</strong> if that fails too, the problem is the node&apos;s route to the registry: DNS, a
        missing NAT gateway or endpoint, a security group or firewall rule, or a corporate proxy the runtime was
        not told about. If it works from the node, go back to credentials and the exact image string.
      </p>

      <H3>The wrong CPU architecture</H3>
      <p>
        <strong>Confirm:</strong> <code>no matching manifest for linux/arm64</code> (or amd64). This appears when
        Graviton or other arm64 nodes join a cluster whose images were only ever built on amd64 machines.
      </p>
      <CodeBlock lang="bash" code={arch} />
      <p>
        <strong>Fix:</strong> build a multi-platform image with <code>docker buildx build --platform linux/amd64,linux/arm64</code>,
        or keep the workload on matching nodes with a <code>nodeSelector</code> on{" "}
        <code>kubernetes.io/arch</code> until you do.
      </p>

      <H2 id="pull-policy">imagePullPolicy and why it matters here</H2>
      <p>
        <code>imagePullPolicy</code> decides whether the kubelet contacts the registry at all when the image is
        already on the node. When you leave it out, Kubernetes picks a default from the image string:
      </p>
      <DataTable
        caption="Default imagePullPolicy by image reference"
        head={["Image reference", "Default policy", "Effect"]}
        rows={[
          ["app:latest, or no tag at all", "Always", "Contacts the registry on every container start"],
          ["app:1.4.3", "IfNotPresent", "Pulls only if the node does not have the image yet"],
          ["app@sha256:...", "IfNotPresent", "Pulls only if the node does not have those exact bytes"],
        ]}
      />
      <p>
        This explains a confusing pattern: a pod pulls fine on one node and fails on another. The first node
        already had the image cached, so it never asked the registry; the new node had to, and that is where the
        missing credentials or blocked route showed up. It is also why <code>:latest</code> makes pull problems
        appear at random times. The{" "}
        <A href="/tools/kubernetes-manifest-checker">Kubernetes manifest checker</A> flags images with no tag or{" "}
        <code>:latest</code>.
      </p>

      <H2 id="prevent-it">Stopping it before it reaches the cluster</H2>
      <p>
        Most pull failures I see come from the pipeline, not the cluster. A few habits remove most of them:
      </p>
      <ul>
        <li>
          <strong>Deploy the tag or digest the build pushed</strong>, passed from one job to the next, so the name
          is only written once.
        </li>
        <li>
          <strong>Check the image exists before applying the manifest.</strong> A{" "}
          <code>docker manifest inspect</code> or <code>aws ecr describe-images</code> step fails the pipeline with
          a clear message instead of leaving pods waiting.
        </li>
        <li>
          <strong>Mirror the public images you depend on</strong> into your own registry, so a rate limit or an
          upstream outage does not stop a scale-out.
        </li>
        <li>
          <strong>Build for every architecture your nodes run</strong>, before the first arm64 node joins.
        </li>
        <li>
          <strong>Alert on it.</strong> kube-state-metrics reports the waiting reason, so a rule on{" "}
          <code>ImagePullBackOff</code> and <code>ErrImagePull</code> tells you before a user does; the{" "}
          <A href="/tools/prometheus-alert-rule-builder">Prometheus alert rule builder</A> can generate workload
          rules to start from.
        </li>
      </ul>
    </Prose>
  );
}
