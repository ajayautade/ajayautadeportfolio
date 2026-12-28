// Checked on 25 December 2026 against Truffle Security's report of 10 December 2026 and the Docker docs on build secrets,
// build context, provenance attestations and cache backends. Every docker command and its output was run on Docker 29.10
// with a small local image and fake keys. TruffleHog's commands are from its README and were not run.
import type { PostMeta } from "@/lib/posts";
import CodeBlock from "@/components/site/CodeBlock";
import { A, H2, Prose, type Heading } from "@/components/blog/Prose";

export const meta: PostMeta = {
  slug: "secrets-in-docker-image-layers",
  title: "You deleted the key in the Dockerfile. It's still in the image.",
  seoTitle: "Secrets in Docker image layers: find and remove them",
  description:
    "A public image was found holding 226 OpenAI credentials. See how a deleted file comes back out of a Docker layer, and how to keep keys out of the build.",
  date: "2026-12-25",
  tags: ["Docker", "Security"],
  readingMinutes: 5,
  service: "docker-kubernetes",
  cta: "Not sure what has been baked into your images over the years? I can check what's in your registry, clean up the builds and add a scan before each push.",
};

export const headings: Heading[] = [
  { id: "the-dockerfile", title: "A Dockerfile that cleans up after itself" },
  { id: "getting-it-back", title: "Getting it back" },
  { id: "build-args", title: "Build arguments are easier still" },
  { id: "keep-it-out", title: "Keeping it out" },
  { id: "already-pushed", title: "If it's already pushed" },
];

const dockerfile = `
FROM base
ARG NPM_TOKEN
WORKDIR /app
COPY . .
RUN echo "using $NPM_TOKEN" > /dev/null
RUN rm -rf .codex .env
`;

const looksClean = `
$ docker run --rm leaky ls -A /app
Dockerfile
src
`;

const extract = `
$ docker save leaky -o image.tar
$ mkdir layers && tar -xf image.tar -C layers && cd layers
$ jq -r '.[0].Layers[]' manifest.json | while read -r layer; do
    tar -xOf "$layer" app/.codex/auth.json 2>/dev/null
  done
{"OPENAI_API_KEY":"sk-proj-EXAMPLE-not-a-real-key"}
`;

const history = `
$ docker history --no-trunc --format '{{.CreatedBy}}' leaky
RUN |1 NPM_TOKEN=npm_EXAMPLE /bin/sh -c rm -rf .codex .env # buildkit
RUN |1 NPM_TOKEN=npm_EXAMPLE /bin/sh -c echo "using $NPM_TOKEN" > /dev/null # buildkit
COPY . . # buildkit
WORKDIR /app
ARG NPM_TOKEN=npm_EXAMPLE
`;

const scan = `
#!/usr/bin/env bash
# usage: scan.sh image:tag   (run it in an empty directory)
docker save "$1" -o image.tar && mkdir -p layers && tar -xf image.tar -C layers && cd layers
jq -r '.[0].Layers[]' manifest.json | while read -r layer; do
  tar -tf "$layer" | grep -E '(^|/)(\\.env|\\.npmrc|\\.git-credentials|auth\\.json|credentials|id_rsa|id_ed25519|[^/]+\\.pem|[^/]+\\.db)$'
done
`;

const ignore = `
*
!src
!package.json
!package-lock.json
`;

const mount = `
RUN --mount=type=secret,id=npmrc,target=/root/.npmrc npm ci
`;

const buildSecret = `
docker build --secret id=npmrc,src=$HOME/.npmrc -t app .
`;

const trufflehog = `
trufflehog docker --image registry.example.com/app:latest --results=verified --fail
`;

export default function Article() {
  return (
    <Prose>
      <p>
        Somebody published a Docker image with 226 different OpenAI credentials inside. Truffle Security found it and{" "}
        <A href="https://trufflesecurity.com/blog/one-docker-image-exposed-226-openai-credentials">wrote it up on December 10</A>.
        When they tested the keys in October, 177 still worked. The keys were in places
        like <code>/root/.codex/auth.json</code> and the local database of a coding assistant, plus a few leftovers in{" "}
        <code>/tmp</code>.
      </p>
      <p>
        They don&rsquo;t say how the files got there. The paths do show how the problem has moved, though. We all learned to look for{" "}
        <code>.env</code>. Now each coding tool keeps a login in a dot folder of its own. Point one of them at the project directory, or
        run <code>docker commit</code> on a container you&rsquo;ve been working in, and that login goes into the image. Most{" "}
        <code>.dockerignore</code> files are older than the tools.
      </p>

      <H2 id="the-dockerfile">A Dockerfile that cleans up after itself</H2>
      <p>This one was written by somebody who knows secrets are a problem. It takes the token as an argument and deletes the leftovers:</p>
      <CodeBlock lang="dockerfile" title="Dockerfile" code={dockerfile} />
      <p>Start a container and it all looks fine. No <code>.env</code>, no <code>.codex</code>:</p>
      <CodeBlock lang="bash" code={looksClean} />

      <H2 id="getting-it-back">Getting it back</H2>
      <p>
        An image is a stack of tar files, one for each step that changed something. The <code>COPY</code> made a layer with the key
        in it. The <code>rm</code> made another layer on top, and all that one contains is a marker, <code>app/.wh..codex</code>,
        telling Docker to hide the folder. The layer underneath ships to everybody who pulls the image.
      </p>
      <CodeBlock lang="bash" code={extract} />
      <p>All that took was <code>tar</code> and <code>jq</code>.</p>

      <H2 id="build-args">Build arguments are easier still</H2>
      <p>For the npm token you don&rsquo;t even need to unpack the image:</p>
      <CodeBlock lang="bash" code={history} />
      <p>
        The value is printed next to every <code>RUN</code> that came after it. Moving the <code>ARG</code> to <A href="/blog/shrink-ml-docker-image-multi-stage-build">an earlier build stage</A>
        takes it out of the final image&rsquo;s history, which is the usual advice. It isn&rsquo;t enough if you
        publish provenance. Attestations at the <code>max</code> level record the values of build arguments, and{" "}
        <code>docker/build-push-action</code> adds those by default when the repository is public. Exported build caches in{" "}
        <code>mode=max</code> have the same problem, since they include the layers of every stage.
      </p>

      <H2 id="keep-it-out">Keeping it out</H2>
      <p>
        Turn <code>.dockerignore</code> around. A list of things to leave out is always one tool behind. A list of things to let in
        isn&rsquo;t:
      </p>
      <CodeBlock lang="text" title=".dockerignore" code={ignore} />
      <p>
        With that file, the same Dockerfile and the same <code>COPY . .</code> give an image that contains the source and nothing
        else. The first build after the change will probably fail because you forgot something like <code>tsconfig.json</code>. Good.
        That&rsquo;s a build error, and you fix it in a minute.
      </p>
      <p>
        For a secret that the build really needs, mount it. The file exists while that one command runs and never becomes part of a
        layer:
      </p>
      <CodeBlock lang="dockerfile" title="Dockerfile" code={mount} />
      <CodeBlock lang="bash" code={buildSecret} />
      <p>
        It does nothing for you if the command copies the secret somewhere itself, for instance a <code>git clone</code> with the token
        in the URL, which git then saves in <code>.git/config</code>. If you&rsquo;d like a second pair of eyes on a file, the{" "}
        <A href="/tools/dockerfile-checker">Dockerfile checker</A> here runs in your browser and flags secrets in <code>ARG</code> and{" "}
        <code>ENV</code>.
      </p>

      <H2 id="already-pushed">If it&rsquo;s already pushed</H2>
      <p>
        Revoke the key. Do that before you rebuild, before you delete the tag, before you work out who did it. Deleting a tag doesn&rsquo;t reach the machines that already pulled the image. The one in the report was first seen on September 9,
        and four weeks later most of its keys still opened something.
      </p>
      <p>Then look for others. This is crude, but it only needs <code>docker</code> and <code>jq</code>, and it lists file names from every layer, including deleted files:</p>
      <CodeBlock lang="bash" title="scan.sh" code={scan} />
      <p>
        On the image above it prints <code>app/.codex/auth.json</code> and <code>app/.env</code>. It only knows the names you give it.
        TruffleHog looks at contents and checks whether a key is live, which makes it the better thing to run in the pipeline
        between build and push:
      </p>
      <CodeBlock lang="bash" code={trufflehog} />
      <p>
        <code>--fail</code> makes it exit with 183 when it finds something, so the job stops there. Start with your base images and
        anything public. Then do the private registry as well. Every laptop and CI runner that can pull from it can do what the
        four lines of shell above did.
      </p>
    </Prose>
  );
}
