// Written on 31 December 2026. Run on an x86 machine with Docker 29.10.2: an ARM image, an ARM program inside an image labelled amd64,
// a script without a first line, and a two-platform build. All three broken ones gave the same error. The Go Dockerfile follows
// Docker's multi-platform guide and was not built here, and neither were the push to a registry and the kubectl command.
import type { PostMeta } from "@/lib/posts";
import CodeBlock from "@/components/site/CodeBlock";
import { A, H2, Prose, type Heading } from "@/components/blog/Prose";

export const meta: PostMeta = {
  slug: "docker-exec-format-error-arm64-amd64",
  title: "“exec format error”: it runs on your Mac and dies on the server",
  seoTitle: "Docker “exec format error”: fix ARM and x86 mix-ups",
  description:
    "“exec format error” usually means the image was built for another kind of processor. How to check, how to build for both, and the case that fools you.",
  date: "2027-01-02",
  tags: ["Docker", "Kubernetes", "CI/CD"],
  readingMinutes: 2,
  service: "docker-kubernetes",
  cta: "Thinking about cheaper ARM servers, but your images only run on one kind of machine? I can set up builds for both and move you over step by step.",
  summary:
    "“exec format error” means the machine can't run the file in your image. Usually the image was built on an ARM laptop and the server is x86, or the other way round. Build with --platform for the server you have, or for both. If the processor matches, check that your start script begins with #!/bin/sh.",
};

export const headings: Heading[] = [
  { id: "compare", title: "Compare the image and the machine" },
  { id: "label", title: "The label can be wrong" },
  { id: "build", title: "Build for the right machine" },
  { id: "script", title: "Same processor, same error?" },
  { id: "kubernetes", title: "On Kubernetes" },
];

const error = `
exec /app: exec format error
`;

const compare = `
docker image inspect myapp --format '{{.Os}}/{{.Architecture}}'
uname -m
`;

const look = `
docker create --name peek myapp
docker cp peek:/app ./app-from-image
docker rm peek
file ./app-from-image
`;

const build = `
# for an x86 server, from any laptop
docker build --platform linux/amd64 -t myapp .

# for both kinds, straight to your registry
docker buildx build --platform linux/amd64,linux/arm64 \\
  -t ghcr.io/acme/myapp:1.4 --push .
`;

const goBuild = `
FROM --platform=$BUILDPLATFORM golang:1.27 AS build
ARG TARGETOS TARGETARCH
WORKDIR /src
COPY . .
RUN CGO_ENABLED=0 GOOS=$TARGETOS GOARCH=$TARGETARCH go build -o /app .

FROM scratch
COPY --from=build /app /app
ENTRYPOINT ["/app"]
`;

const script = `
#!/bin/sh
exec node server.js
`;

const nodes = `
kubectl get nodes -L kubernetes.io/arch
`;

export default function Article() {
  return (
    <Prose>
      <p>The image builds. It runs on your laptop. On the server it stops at once with one line in the log:</p>
      <CodeBlock lang="text" code={error} />
      <p>
        The server is saying it can&rsquo;t run this kind of file. Most of the time the reason is the processor. New Macs
        and AWS Graviton servers are ARM. Most other servers are x86. A program built for one doesn&rsquo;t start on the
        other.
      </p>

      <H2 id="compare">Compare the image and the machine</H2>
      <CodeBlock lang="bash" code={compare} />
      <p>
        The names differ, which doesn&rsquo;t help. <code>amd64</code> and <code>x86_64</code> are the same thing. So are{" "}
        <code>arm64</code> and <code>aarch64</code>. If one side is ARM and the other is x86, that&rsquo;s your answer.
      </p>

      <H2 id="label">The label can be wrong</H2>
      <p>
        This one fools people. I put an ARM program into an image on an x86 machine. Docker labelled the image{" "}
        <code>amd64</code>, everything matched, and it still failed with the same error. Docker labels the image. It
        doesn&rsquo;t look at the files you copy in.
      </p>
      <p>It happens when you build the program outside Docker and only copy the result. Look at the file itself:</p>
      <CodeBlock lang="bash" code={look} />
      <p>
        The last line says <code>x86-64</code> or <code>ARM aarch64</code>. Believe that one.
      </p>

      <H2 id="build">Build for the right machine</H2>
      <CodeBlock lang="bash" code={build} />
      <p>
        With the second one, each server pulls the version that fits. Building for a foreign processor can be slow,
        because your machine has to pretend to be the other one. If your language can build for both by itself, as Go does,
        let it:
      </p>
      <CodeBlock lang="text" title="Dockerfile" code={goBuild} />
      <p>
        Compiling inside the Dockerfile also takes care of the wrong label. While you&rsquo;re there, run the file through
        the <A href="/tools/dockerfile-checker">Dockerfile checker</A>.
      </p>

      <H2 id="script">Same processor, same error?</H2>
      <p>
        Then look at your start script. If the first line doesn&rsquo;t say which program should run it, you get exactly
        the same message. It has to be the very first line, with nothing above it:
      </p>
      <CodeBlock lang="bash" title="start.sh" code={script} />

      <H2 id="kubernetes">On Kubernetes</H2>
      <p>
        The pod goes into <A href="/blog/kubernetes-crashloopbackoff">CrashLoopBackOff</A>, and it may only happen on some
        nodes. That&rsquo;s a cluster with both kinds:
      </p>
      <CodeBlock lang="bash" code={nodes} />
      <p>
        Build for both and the problem is gone. If you can&rsquo;t yet, add a <code>nodeSelector</code> with{" "}
        <code>kubernetes.io/arch: amd64</code> so the pod stays on nodes that can run it.
      </p>
    </Prose>
  );
}
