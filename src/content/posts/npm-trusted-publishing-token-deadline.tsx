// Checked on 25 December 2026 against GitHub's changelog post of 14 December 2026 and its community discussion, the npm
// docs on trusted publishers and staged publishing, and the source and --help output of npm 12.2.3 (the log lines are
// copied from lib/utils/oidc.js). The grep was run on a sample workflow. No real package was published.
import type { PostMeta } from "@/lib/posts";
import CodeBlock from "@/components/site/CodeBlock";
import { A, Callout, H2, Prose, type Heading } from "@/components/blog/Prose";

export const meta: PostMeta = {
  slug: "npm-trusted-publishing-token-deadline",
  title: "Your npm publish token has an end date, and the replacement can fail without telling you",
  seoTitle: "npm trusted publishing before the February 2027 cutoff",
  description:
    "npm plans to end token publishing from CI on February 28, 2027. How to move to trusted publishing, and why a green release doesn't prove it works.",
  date: "2026-12-25",
  tags: ["GitHub Actions", "CI/CD", "Security"],
  readingMinutes: 6,
  service: "ci-cd-automation",
  cta: "Several packages, one old token, and nobody sure which workflow still uses it? I can move your releases to trusted publishing and revoke the token at the end.",
  summary:
    "npm is targeting February 28, 2027 for the end of direct publishing with granular tokens that bypass 2FA. The replacement for most CI jobs is trusted publishing, which needs no secret. When you test it, take the old token out of the publish step first. If the new setup fails, npm quietly uses the old token and the release still goes green.",
  faqs: [
    {
      q: "Will npm ci stop working for private packages in February?",
      a: "No. The change is about publishing. A granular token can still read private packages after the cutoff, so the read token your install step uses can stay where it is. It is worth making sure that token really is read-only.",
    },
    {
      q: "Does npm trusted publishing work on self-hosted runners?",
      a: "Not today. npm's docs list GitHub-hosted runners, GitLab.com shared runners and CircleCI cloud. On a self-hosted runner, either move the publish job alone to a hosted runner, or use staged publishing with a token that can only stage.",
    },
  ],
};

export const headings: Heading[] = [
  { id: "what-stops", title: "What stops in February" },
  { id: "setup", title: "The setup" },
  { id: "the-fallback", title: "A green release proves nothing yet" },
  { id: "when-it-fails", title: "When the exchange fails" },
  { id: "staging", title: "If your CI isn't on the list" },
];

const find = `
grep -rnE "npm publish|changeset publish|semantic-release|lerna publish|NPM_TOKEN|NODE_AUTH_TOKEN" .github/workflows

# the same question for a whole GitHub organization
gh search code NODE_AUTH_TOKEN --owner your-org
`;

const workflow = `
name: release
on:
  push:
    tags: ["v*"]

permissions:
  contents: read
  id-token: write

jobs:
  publish:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
      - uses: actions/setup-node@8fccf151e3ba8038c300f83b40c8fd1e94f9c5ce # v7.2.0
        with:
          node-version: 24
          registry-url: https://registry.npmjs.org
          package-manager-cache: false
      - run: npm ci
      - run: npm test
      - run: npm publish --loglevel verbose
`;

const trust = `
npm trust github your-package --repo your-org/your-repo --file release.yml --allow-publish --dry-run
npm trust github your-package --repo your-org/your-repo --file release.yml --allow-publish
npm trust list your-package
`;

const logs = `
npm verbose oidc Successfully retrieved and set token
npm verbose oidc Failed token exchange request with body message: ...
`;

const stage = `
# in CI, with a stage-only token
npm stage publish

# on your machine, with 2FA
npm stage list your-package
npm stage download <stage-id>
npm stage approve <stage-id>
`;

export default function Article() {
  return (
    <Prose>
      <p>
        Look in the release workflow of any package that&rsquo;s a few years old and there&rsquo;s usually an{" "}
        <code>NPM_TOKEN</code> in it. Someone made it, ticked the box that lets it skip two-factor, and it has worked ever
        since. npm wants to switch that off on February 28, 2027. That&rsquo;s a Sunday. If nobody has looked by then,
        you&rsquo;ll hear about it from the first release in March.
      </p>
      <p>
        I&rsquo;d do the move in January. The setup is short, but there is one trap in it that makes a broken setup look like a
        working one.
      </p>

      <H2 id="what-stops">What stops in February</H2>
      <p>
        Less than the headlines suggest. A granular token with &ldquo;bypass 2FA&rdquo; can no longer run a direct{" "}
        <code>npm publish</code>. It can still read private packages, so your install steps are fine, and you can still
        publish by hand from a laptop with a second factor. <A href="https://github.blog/changelog/2026-12-14-npm-ending-bypass-2fa-direct-publishing-feb-28-2027-whats-next-ga/">GitHub&rsquo;s post</A>{" "}
        says they are <em>targeting</em> that date, so it could slip. I wouldn&rsquo;t plan around that.
      </p>
      <p>Find out how many workflows you&rsquo;re talking about:</p>
      <CodeBlock lang="bash" code={find} />
      <p>
        Release tools hide the word &ldquo;publish&rdquo;, which is why the pattern is that long. The second command uses
        GitHub&rsquo;s older search index and can miss things. Treat an empty result as a hint.
      </p>

      <H2 id="setup">The setup</H2>
      <p>
        With trusted publishing, npm is told once which repository and which workflow file may publish a package. The job
        proves who it is with a short-lived token from GitHub, npm swaps that for a publish token, and there is no secret to
        store. If you already let Actions into AWS that way, <A href="/blog/github-actions-aws-oidc-terraform">it&rsquo;s the same idea</A>.
      </p>
      <CodeBlock lang="yaml" title=".github/workflows/release.yml" code={workflow} />
      <p>
        You need npm 11.5.1 and Node 22.14 or newer, and the package must already exist on npm. Then register the workflow,
        either on the package&rsquo;s settings page or from a terminal with a current npm:
      </p>
      <CodeBlock lang="bash" code={trust} />
      <p>
        Do this on a day you intend to release. A new entry has to complete its first publish within two days or it expires,
        and entries can&rsquo;t be edited, only deleted and made again.
      </p>

      <H2 id="the-fallback">A green release proves nothing yet</H2>
      <p>
        Here is the trap. The obvious careful approach is to add the new permission, leave the old secret in place in case
        something goes wrong, and cut a release. It passes. You tick the ticket off.
      </p>
      <p>
        But npm treats the exchange as optional. Open <code>lib/utils/oidc.js</code> in npm 12.2.3
        and every failure path does the same thing: write a line to the verbose log and return. Nothing throws. npm then carries on with whatever
        token it finds in the config, which is your old one. The release goes out, the workflow is green, and the new setup may
        never have worked for a second. You&rsquo;d learn that in March.
      </p>
      <p>
        So delete <code>NODE_AUTH_TOKEN</code> from the publish step <em>before</em> the test release. If you need a token for
        private dependencies, set it on the <code>npm ci</code> step only. And leave <code>--loglevel verbose</code> on until
        you&rsquo;ve seen the first of these two lines:
      </p>
      <CodeBlock lang="text" code={logs} />
      <p>
        Once you have, open the package&rsquo;s publishing access settings, choose the option that requires two-factor and
        disallows tokens, and revoke the old token. Until it&rsquo;s revoked, you have only added a second way in.
      </p>

      <H2 id="when-it-fails">When the exchange fails</H2>
      <p>
        npm doesn&rsquo;t check what you typed when you save a trusted publisher. A typo sits there until the first publish.
        These are the ones the docs warn about:
      </p>
      <ul>
        <li>The workflow field takes a file name, <code>release.yml</code>, not a path. It&rsquo;s case-sensitive.</li>
        <li>
          <code>repository.url</code> in <code>package.json</code> has to match the GitHub repository exactly. Renamed repos and
          forks trip on this one.
        </li>
        <li>
          If publishing happens in a reusable workflow, npm checks the name of the workflow that <em>called</em> it, and both
          files need <code>id-token: write</code>.
        </li>
        <li>If you named an environment on npm&rsquo;s side, the job has to use that environment.</li>
      </ul>
      <p>
        I&rsquo;d name an environment, by the way. Without one, anyone who can push a <code>v*</code> tag can publish. With one,
        GitHub can hold the job until a person approves it.
      </p>

      <H2 id="staging">If your CI isn&rsquo;t on the list</H2>
      <p>
        Trusted publishing covers GitHub-hosted runners, GitLab.com&rsquo;s shared runners and CircleCI cloud. Self-hosted runners
        are out. npm says it hopes to add Vercel, Buildkite, Azure Pipelines and TeamCity before the cutoff, and that Bitbucket
        won&rsquo;t make it.
      </p>
      <p>
        For those there&rsquo;s staged publishing. CI uploads the package with a token that can only stage, and a maintainer
        releases it with their second factor. It needs npm 11.15 or newer.
      </p>
      <CodeBlock lang="bash" code={stage} />
      <Callout title="Brand-new package names">
        <p>
          Staging a package that doesn&rsquo;t exist yet publishes a public placeholder, version <code>0.0.0-stage</code>. If
          the name itself is a secret until launch day, don&rsquo;t stage it early.
        </p>
      </Callout>
      <p>
        If other people install what you publish, staging is worth a look even when you don&rsquo;t need it. A <A href="/blog/github-actions-pull-request-target-blocked">stolen CI session</A>
        can then prepare a bad version, but it can&rsquo;t ship one. For an internal package that releases ten times a day, I
        wouldn&rsquo;t bother.
      </p>
    </Prose>
  );
}
