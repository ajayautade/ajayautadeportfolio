// Checked on 28 December 2026 against the GitHub changelog of 16 December and GitHub's page on signing in with the CLI. gh 2.108 was
// not available where this was written, so the sign-in was not run. Checked in gh 2.89: GH_TOKEN and GITHUB_TOKEN win over the stored
// login (gh help environment). The grep was run on a sample file.
import type { PostMeta } from "@/lib/posts";
import CodeBlock from "@/components/site/CodeBlock";
import { A, H2, Prose, type Heading } from "@/components/blog/Prose";

export const meta: PostMeta = {
  slug: "github-cli-expiring-tokens",
  title: "Your next gh login gives you a token that expires in hours",
  seoTitle: "gh auth login tokens now expire: what to fix first",
  description:
    "From GitHub CLI 2.108, new logins get a token that expires within hours. gh renews it by itself. Copies in your shell profile or .npmrc just stop working.",
  date: "2026-12-28",
  tags: ["Security", "CI/CD", "Bash"],
  readingMinutes: 2,
  service: "ci-cd-automation",
  cta: "How many laptops in your team hold a GitHub token that never ends? I can help you find them and move people and pipelines to short-lived access.",
  summary:
    "From version 2.108, gh auth login gives you a token that expires within hours and renews it for you. Copies don't renew. If your shell profile, .npmrc or a Docker login holds the output of gh auth token, it will stop working the same day. Ask gh for the token each time you need it.",
};

export const headings: Heading[] = [
  { id: "copies", title: "Where the copies are" },
  { id: "ask", title: "Ask for it each time" },
  { id: "switch", title: "Switch an old login" },
  { id: "opt-out", title: "When you need the old kind" },
];

const find = `
grep -noE 'gh auth token|gho_|GITHUB_TOKEN|GH_TOKEN' \\
  ~/.bashrc ~/.zshrc ~/.profile ~/.npmrc .env 2>/dev/null
`;

const profile = `
export GITHUB_TOKEN=$(gh auth token)
`;

const perCommand = `
GITHUB_TOKEN=$(gh auth token) terraform plan
gh auth token | docker login ghcr.io -u YOUR_NAME --password-stdin
`;

const relogin = `
gh auth logout
gh auth login
gh auth setup-git
gh auth status
`;

export default function Article() {
  return (
    <Prose>
      <p>
        The token behind <code>gh auth login</code> used to have no end date. If somebody copied it off your laptop, it
        kept working for them too. From{" "}
        <A href="https://github.blog/changelog/2026-12-16-github-cli-expiring-tokens-by-default-for-new-logins-ga/">
          version 2.108
        </A>
        , a new login gets a token that runs out within hours, and <code>gh</code> fetches the next one for you.
      </p>
      <p>
        You won&rsquo;t notice while you use <code>gh</code> and <code>git</code>. You will if you copied the token
        somewhere, because a copy doesn&rsquo;t renew.
      </p>

      <H2 id="copies">Where the copies are</H2>
      <CodeBlock lang="bash" code={find} />
      <p>
        It prints the line number and the word it found, not the token. Add any other config file you&rsquo;ve pasted a
        token into, such as the one for{" "}
        <A href="/blog/mcp-server-security-config">your editor&rsquo;s MCP servers</A>.
      </p>
      <p>The one I&rsquo;d fix first is this line in a shell profile:</p>
      <CodeBlock lang="bash" title="~/.zshrc" code={profile} />
      <p>
        It reads the token once, when the terminal opens. And <code>gh</code> prefers that variable over its own login.
        So a terminal you leave open all day will fail in the afternoon, <code>gh</code> included, while a new one works
        fine. Good luck guessing that one.
      </p>

      <H2 id="ask">Ask for it each time</H2>
      <p>
        <code>gh auth token</code> renews the token if it has to, then prints it. Call it at the moment you need it:
      </p>
      <CodeBlock lang="bash" code={perCommand} />
      <p>
        Docker saves what you give it, so that login lasts as long as the token does. Run it again before a push, or put
        both in one script.
      </p>

      <H2 id="switch">Switch an old login</H2>
      <p>
        Updating <code>gh</code> doesn&rsquo;t change a login you already have. To get the new kind, sign out and in
        again:
      </p>
      <CodeBlock lang="bash" code={relogin} />
      <p>
        Signing out also revokes the old token. Every copy of it stops at that moment, which is a quick way to find the
        ones you forgot. Don&rsquo;t do it ten minutes before a release.
      </p>

      <H2 id="opt-out">When you need the old kind</H2>
      <p>
        Some setups can&rsquo;t cope, like one <code>gh</code> config shared by several containers. For those there is{" "}
        <code>gh auth login --no-expiring</code>. Pipelines don&rsquo;t need it: the <code>GITHUB_TOKEN</code> in
        Actions hasn&rsquo;t changed, and neither has a token you pass in yourself.
      </p>
      <p>
        If a token has already ended up in a build log, renewing won&rsquo;t undo that. Here is{" "}
        <A href="/blog/github-actions-secrets-in-logs">what to do then</A>.
      </p>
    </Prose>
  );
}
