// Checked on 31 December 2026 against the Docker Engine 29.10.0 release notes and moby pull request 53868. Run on Docker 29.10.2 with
// a small plain-HTTP server on 127.0.0.1:5000: default config, insecure-registries with another host, then with localhost:5000 added
// and reloaded. The error text is copied from that run.
import type { PostMeta } from "@/lib/posts";
import CodeBlock from "@/components/site/CodeBlock";
import { A, H2, Prose, type Heading } from "@/components/blog/Prose";

export const meta: PostMeta = {
  slug: "docker-localhost-registry-http-https-client",
  title: "docker push to localhost:5000 worked last month. Now it wants HTTPS",
  seoTitle: "localhost:5000: server gave HTTP response to HTTPS client",
  description:
    "Since Docker 29.10, a local registry can fail with “server gave HTTP response to HTTPS client”. Why it only hits some machines, and the one-line fix.",
  date: "2027-01-02",
  tags: ["Docker", "CI/CD"],
  readingMinutes: 2,
  service: "docker-kubernetes",
  cta: "Is your build setup held together by a local registry and a config file nobody owns? I can move it to something your whole team can rely on.",
  summary:
    "From Docker 29.10, localhost is only treated as an HTTP registry if you haven't set insecure-registries yourself. If daemon.json lists any other registry, add localhost:5000 to the same list and reload Docker. You don't need to restart your containers.",
};

export const headings: Heading[] = [
  { id: "why", title: "Why only some machines" },
  { id: "fix", title: "The fix" },
  { id: "names", title: "localhost and 127.0.0.1 are two entries" },
  { id: "wide", title: "Don't open it wider than that" },
];

const error = `
failed to do request: Head "https://localhost:5000/v2/app/manifests/1":
http: server gave HTTP response to HTTPS client
`;

const info = `
docker version --format '{{.Server.Version}}'
docker info | grep -A3 'Insecure Registries'
`;

const daemon = `
{
  "insecure-registries": [
    "registry.internal:5000",
    "localhost:5000"
  ]
}
`;

const reload = `
sudo systemctl reload docker
docker info | grep -A3 'Insecure Registries'
`;

export default function Article() {
  return (
    <Prose>
      <p>
        You run a small registry on your own machine or build server. Docker gets updated, and the next push or pull says
        this:
      </p>
      <CodeBlock lang="text" code={error} />
      <p>
        Nothing is wrong with your registry. Docker used to talk plain HTTP to <code>localhost</code> without being
        asked. Since <A href="https://docs.docker.com/engine/release-notes/29/">version 29.10</A>, out on 16 November, it
        sometimes doesn&rsquo;t.
      </p>

      <H2 id="why">Why only some machines</H2>
      <p>
        It depends on one setting. If you never touched <code>insecure-registries</code>, localhost still works like
        before. If you set it for any other registry, your list is now the whole list, and localhost isn&rsquo;t on it.
      </p>
      <p>That&rsquo;s why it fails on the build server and works on your laptop. Check both:</p>
      <CodeBlock lang="bash" code={info} />
      <p>
        See <code>127.0.0.0/8</code> in there? Then localhost is fine and your problem is somewhere else. If you only see
        your own registry, read on.
      </p>

      <H2 id="fix">The fix</H2>
      <p>
        Add the local registry to the list you already have in <code>/etc/docker/daemon.json</code>. Keep everything else
        in the file as it is:
      </p>
      <CodeBlock lang="json" title="/etc/docker/daemon.json" code={daemon} />
      <CodeBlock lang="bash" code={reload} />
      <p>
        A reload is enough, so running containers stay up. If your setup starts Docker with{" "}
        <code>--insecure-registry</code> flags instead, add one there. That needs a restart.
      </p>

      <H2 id="names">localhost and 127.0.0.1 are two entries</H2>
      <p>
        I tested this on 29.10.2. With <code>localhost:5000</code> on the list, pulling from{" "}
        <code>localhost:5000</code> worked again and <code>127.0.0.1:5000</code> still failed. Docker compares the name
        you typed. Add the one your scripts use, or both.
      </p>

      <H2 id="wide">Don&rsquo;t open it wider than that</H2>
      <p>
        You&rsquo;ll find answers online that tell you to add <code>0.0.0.0/0</code>. Please don&rsquo;t. It switches off
        certificate checks for every registry you reach by address, and anyone in between could swap an image.
      </p>
      <p>
        For a registry that more than one machine uses, get a real certificate instead of a longer list, and{" "}
        <A href="/blog/tls-certificate-lifetime-47-days">renew it automatically</A>. If a pull
        fails with a login error rather than this one, that&rsquo;s{" "}
        <A href="/blog/docker-hub-incorrect-username-or-password-github-actions">a different story</A>.
      </p>
    </Prose>
  );
}
