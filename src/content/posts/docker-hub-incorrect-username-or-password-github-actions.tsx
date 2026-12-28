// Checked on 28 December 2026 against GitHub's incident page for 16 December, runner-images issue 15549, Docker's usage limits and
// the Amazon ECR Public quotas. The grep was run on a sample repo. The workflow and the imagetools command were not run: they follow
// the GitHub and Docker documentation.
import type { PostMeta } from "@/lib/posts";
import CodeBlock from "@/components/site/CodeBlock";
import { A, H2, Prose, type Heading } from "@/components/blog/Prose";

export const meta: PostMeta = {
  slug: "docker-hub-incorrect-username-or-password-github-actions",
  title: "Docker Hub says “incorrect username or password”, but you never logged in",
  seoTitle: "Docker Hub “incorrect username or password” in Actions",
  description:
    "A GitHub Actions job fails to pull a public image with a login error, and you never set a login. What happened on 16 December, and how to need Docker Hub less.",
  date: "2026-12-28",
  tags: ["GitHub Actions", "Docker", "CI/CD"],
  readingMinutes: 2,
  service: "ci-cd-automation",
  cta: "Does your pipeline stop when somebody else's service has a bad hour? I can find those spots and give your builds a second source for what they need.",
  summary:
    "GitHub's hosted runners sign in to Docker Hub with GitHub's own account. When that login broke on 16 December 2026, public pulls failed with “incorrect username or password”. Check GitHub's status page before you change a password. Then take official images from Amazon's public registry, and keep your own copy of the ones you can't do without.",
};

export const headings: Heading[] = [
  { id: "whose-login", title: "Whose password is it?" },
  { id: "find", title: "Find every pull from Docker Hub" },
  { id: "official", title: "Move the official images" },
  { id: "rest", title: "For everything else" },
];

const error = `
Error response from daemon: Head "https://registry-1.docker.io/v2/...":
unauthorized: incorrect username or password
`;

const find = `
grep -rnE 'FROM |image:|container:|docker://|docker (run|pull)|setup-buildx' \\
  --include='*.yml' --include='*.yaml' --include='*Dockerfile*' . \\
  | grep -vE 'ghcr\\.io|\\.ecr\\.|gcr\\.io|quay\\.io|mcr\\.microsoft'
`;

const service = `
services:
  db:
    image: public.ecr.aws/docker/library/postgres:17-alpine
    env:
      POSTGRES_PASSWORD: test
`;

const credentials = `
services:
  search:
    image: getmeili/meilisearch:v1.12
    credentials:
      username: \${{ vars.DOCKERHUB_USERNAME }}
      password: \${{ secrets.DOCKERHUB_TOKEN }}
`;

const copy = `
docker buildx imagetools create -t ghcr.io/acme/postgres:17-alpine postgres:17-alpine
`;

export default function Article() {
  return (
    <Prose>
      <p>Your job pulls a public image and dies before the first step:</p>
      <CodeBlock lang="text" code={error} />
      <p>
        There&rsquo;s no Docker login anywhere in your workflow. So people went looking for a password to fix. On 16
        December there was none to find.
      </p>

      <H2 id="whose-login">Whose password is it?</H2>
      <p>
        GitHub&rsquo;s. Its hosted runners come signed in to Docker Hub with a GitHub account. That login broke for
        about an hour around 21:00 UTC, and{" "}
        <A href="https://www.githubstatus.com/incidents/d3qyz0m9fr1n">about 22% of Docker steps failed</A>. Private
        images pulled with your own login were fine. So were self-hosted runners.
      </p>
      <p>
        Next time, open <A href="https://www.githubstatus.com">githubstatus.com</A> before you change a secret. If it&rsquo;s
        all green and the message talks about a pull rate limit, you have a different problem:{" "}
        <A href="https://docs.docker.com/docker-hub/usage/">Docker&rsquo;s own limits</A>.
      </p>

      <H2 id="find">Find every pull from Docker Hub</H2>
      <p>An image name without a registry in front comes from Docker Hub. This lists them:</p>
      <CodeBlock lang="bash" code={find} />
      <p>
        It leaves <code>setup-buildx</code> in on purpose. That action downloads BuildKit from Docker Hub, even when
        your own images live somewhere else.
      </p>

      <H2 id="official">Move the official images</H2>
      <p>
        Docker also publishes its official images, like postgres, node, python and nginx, in Amazon&rsquo;s public
        registry. You don&rsquo;t need an AWS account. Put <code>public.ecr.aws/docker/library/</code> in front:
      </p>
      <CodeBlock lang="yaml" code={service} />
      <p>
        Do this for service containers first. They start before your first step, so adding a login step to the job
        can&rsquo;t save them. Amazon has a limit as well, one anonymous pull per second. A normal pipeline
        shouldn&rsquo;t notice.
      </p>

      <H2 id="rest">For everything else</H2>
      <p>Images that aren&rsquo;t official need your own Docker Hub token. A service container takes it like this:</p>
      <CodeBlock lang="yaml" code={credentials} />
      <p>
        Pull requests from forks don&rsquo;t get your secrets, so this won&rsquo;t work for them. For the one or two
        images you can&rsquo;t release without, keep a copy in your own registry:
      </p>
      <CodeBlock lang="bash" code={copy} />
      <p>
        Copy it again on a schedule, or you&rsquo;ll be running last year&rsquo;s security holes. While you&rsquo;re in
        those files, the <A href="/tools/github-actions-workflow-checker">workflow checker</A> can look for other
        problems. If the same error shows up in a cluster,{" "}
        <A href="/blog/kubernetes-imagepullbackoff">start with ImagePullBackOff</A>.
      </p>
    </Prose>
  );
}
