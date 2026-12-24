// "Pin to a full-length commit SHA" wording from GitHub's "Security hardening for GitHub Actions" guide.
// tj-actions/changed-files details from the GitHub advisory for CVE-2025-30066 (March 2025).
// Dependabot behaviour for SHA pins with a version comment from GitHub's Dependabot docs.
// The CI example is this site's own .github/workflows/ci.yml.
import type { PostMeta } from "@/lib/posts";
import CodeBlock from "@/components/site/CodeBlock";
import { A, Callout, DataTable, H2, H3, Prose, type Heading } from "@/components/blog/Prose";

export const meta: PostMeta = {
  slug: "github-actions-pin-commit-sha",
  title: "Pin GitHub Actions to a commit SHA, and let Dependabot keep them current",
  seoTitle: "Pin GitHub Actions to a commit SHA",
  description:
    "Why @v4 is a moving target, how to pin every action to a full commit SHA with the version in a comment, and how Dependabot keeps those pins up to date.",
  date: "2026-12-19",
  updated: "2026-12-23",
  tags: ["GitHub Actions", "CI/CD", "Security"],
  readingMinutes: 8,
  service: "ci-cd-automation",
  cta: "Not sure what your workflows run, or what they could leak if an action were compromised? I can review and harden them: pinned actions, least-privilege tokens and OIDC in place of stored keys.",
  summary:
    "A tag like @v4 can be moved to different code at any time, and every workflow that uses it runs the new code on its next run. Pinning to the full 40-character commit SHA, with the version in a comment, is the only way to fix exactly what runs, and Dependabot can still update those pins for you.",
  faqs: [
    {
      q: "Why pin GitHub Actions to a commit SHA instead of a version tag?",
      a: "Git tags can be moved or deleted, so uses: owner/action@v4 runs whatever commit that tag points to at the moment the workflow starts. A full commit SHA cannot be changed to point at other code, which is why GitHub's security guide calls it the only way to use an action as an immutable release.",
    },
    {
      q: "Does Dependabot update GitHub Actions pinned to a SHA?",
      a: "Yes. With a github-actions entry in dependabot.yml, Dependabot opens pull requests that change the SHA to the new release's commit, and it updates a version comment after the SHA, such as # v4.2.2, at the same time. The comment is what lets a reviewer see which version the SHA is.",
    },
    {
      q: "Is a short commit SHA enough to pin an action?",
      a: "Use the full 40-character SHA. GitHub's guide asks for the full-length SHA, and a short prefix is easier to collide with a different commit that someone pushes on purpose.",
    },
    {
      q: "Do I need to pin actions from GitHub itself, like actions/checkout?",
      a: "It is still worth it. Pinning every action gives one simple rule, makes workflows reproducible, and lets Dependabot show each upgrade as a reviewed pull request instead of a change that arrives silently on the next run.",
    },
  ],
};

export const headings: Heading[] = [
  { id: "tags-move", title: "Why a tag is not a version" },
  { id: "what-happened", title: "What happened with tj-actions/changed-files" },
  { id: "how-to-pin", title: "How to pin an action" },
  { id: "dependabot", title: "Keeping pins up to date with Dependabot" },
  { id: "what-pinning-misses", title: "What pinning does not cover" },
  { id: "the-rest", title: "The rest of the checklist" },
];

const unpinned = `
steps:
  - uses: actions/checkout@v4          # whatever v4 points to today
  - uses: some-org/some-action@main    # whatever was merged to main a minute ago
`;

const pinned = `
steps:
  - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
    with:
      persist-credentials: false
`;

const findSha = `
# The commit a release tag points to (works for lightweight and annotated tags)
gh api repos/actions/checkout/commits/v7.0.1 --jq .sha

# Or with plain git: the line ending in ^{} is the commit an annotated tag points to
git ls-remote --tags https://github.com/actions/checkout 'v7.0.1*'
`;

const dependabot = `
# .github/dependabot.yml
version: 2
updates:
  - package-ecosystem: github-actions
    directory: /
    schedule:
      interval: weekly
    groups:
      actions:
        patterns: ["*"]     # one pull request for all action updates
    commit-message:
      prefix: "ci"
`;

const dependabotPr = `
-  - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
+  - uses: actions/checkout@<new 40-character SHA> # v7.1.0
`;

const findUnpinned = `
# Every uses: line that is not followed by a 40-character SHA (local ./ and docker:// refs excluded)
grep -rnE 'uses:\\s*[^.#[:space:]][^@[:space:]]*@' .github/ \\
  | grep -vE '@[0-9a-f]{40}([[:space:]]|$)' \\
  | grep -v 'docker://'
`;

const permissions = `
# Top of each workflow: the token can read the repository and nothing else
permissions:
  contents: read
`;

export default function Article() {
  return (
    <Prose>
      <p>
        Almost every workflow starts with a line like <code>uses: actions/checkout@v4</code>, and it reads like a
        version number. It is not one. It is a Git tag, and a tag can be pointed at different code at any time by
        anyone who can push to that repository. Every workflow using it then runs the new code on its next run,
        with your secrets in reach. This is how to pin actions so you know exactly what runs, without giving up
        updates.
      </p>
      <p>
        <strong>Update, December 23, 2026:</strong> GitHub now also has a{" "}
        <A href="/blog/github-actions-lockfile">lockfile for workflow actions</A>, which records the commit for you and
        covers the actions inside other actions. For a workflow in the lockfile, SHA pins are no longer needed. They still
        are for reusable workflow calls and on GitHub Enterprise Server.
      </p>

      <H2 id="tags-move">Why a tag is not a version</H2>
      <p>
        When a workflow says <code>owner/action@v4</code>, the runner resolves <code>v4</code> when the job starts.
        Actions publishers usually keep a major tag like <code>v4</code> and move it forward with every release;
        that is the convenience. The cost is that you have agreed in advance to run whatever that tag points to
        next, reviewed by nobody on your side. A branch reference like <code>@main</code> is the same, only more
        so.
      </p>
      <CodeBlock lang="yaml" code={unpinned} />
      <p>
        A commit SHA is different: it is a hash of the commit&apos;s contents, so it cannot be changed to point at
        other code. GitHub&apos;s{" "}
        <A href="https://docs.github.com/en/actions/security-for-github-actions/security-guides/security-hardening-for-github-actions#using-third-party-actions">
          security hardening guide
        </A>{" "}
        puts it plainly: pinning an action to a full-length commit SHA is currently the only way to use an action
        as an immutable release.
      </p>
      <DataTable
        caption="What each kind of action reference fixes in place"
        head={["Reference", "Can change under you?", "Who decides when it changes"]}
        rows={[
          ["@main", "Yes, on every merge", "The action's maintainers"],
          ["@v4", "Yes, whenever the tag is moved", "Anyone who can push tags to the action's repository"],
          ["@v4.2.2", "Yes, tags can be force-moved too", "Same, though maintainers rarely move a full version tag"],
          ["@<40-character SHA>", "No", "You, through a reviewed pull request"],
        ]}
      />

      <H2 id="what-happened">What happened with tj-actions/changed-files</H2>
      <p>
        This is not a theoretical risk. In March 2025, the widely used <code>tj-actions/changed-files</code> action
        was compromised (<A href="https://nvd.nist.gov/vuln/detail/CVE-2025-30066">CVE-2025-30066</A>). The
        attacker moved the action&apos;s existing version tags to a malicious commit. Workflows that referenced
        it by tag picked up the new code on their next run, and that code printed the runner&apos;s secrets into
        the workflow logs. In public repositories, those logs can be read by anyone.
      </p>
      <p>
        Workflows that had pinned the action to an older commit SHA kept running the old, clean code. They were
        not affected by the moved tags at all. That is the whole argument for pinning in one incident.
      </p>
      <Callout title="If you ever used a compromised action">
        <p>
          Pinning protects you from the next one. For a past incident, check your workflow runs from that period,
          and rotate any secret the affected jobs could reach. Deleting the logs alone does not help if someone
          already read them.
        </p>
      </Callout>

      <H2 id="how-to-pin">How to pin an action</H2>
      <p>
        Replace the tag with the full 40-character commit SHA it points to, and put the version in a comment after
        it, so a reviewer can still see which release it is. This is how this site&apos;s own CI workflow does it:
      </p>
      <CodeBlock lang="yaml" title=".github/workflows/ci.yml (excerpt)" code={pinned} />
      <p>To find the SHA behind a release tag:</p>
      <CodeBlock lang="bash" code={findSha} />
      <p>
        With <code>git ls-remote</code>, watch for annotated tags: the first line is the tag object, and the line
        ending in <code>^{"{}"}</code> is the commit it points to. The commit is the one you want.
        <code>gh api .../commits/TAG</code> always returns the commit.
      </p>
      <H3>Check the SHA belongs to the action&apos;s own repository</H3>
      <p>
        GitHub stores a repository and its forks together, so a commit pushed to a fork can sometimes be fetched
        through the parent repository&apos;s name. A SHA copied from a random issue comment or blog post could
        therefore be code the maintainers never wrote. Take the SHA from the action&apos;s own release or tag,
        as above, and not from somewhere else.
      </p>
      <p>
        Use the full SHA, not a short prefix. A seven-character prefix is convenient to read, but it is not what
        GitHub&apos;s guide asks for, and a prefix is far easier to match with a different, deliberately crafted
        commit.
      </p>

      <H2 id="dependabot">Keeping pins up to date with Dependabot</H2>
      <p>
        The usual objection to pinning is that you stop getting fixes. You do not, if Dependabot watches the
        workflows. Add a <code>github-actions</code> entry to <code>.github/dependabot.yml</code>:
      </p>
      <CodeBlock lang="yaml" code={dependabot} />
      <p>
        Dependabot reads the SHA, works out the release it belongs to, and opens a pull request that moves it to
        the newest release&apos;s commit. When the line has a version comment, it updates the comment as well:
      </p>
      <CodeBlock lang="diff" code={dependabotPr} />
      <p>
        The <code>groups</code> block puts all action updates into one pull request a week instead of one per
        action. That matters if your CI runs on every pull request, because each Dependabot pull request costs a
        full CI run in Actions minutes. The{" "}
        <A href="https://docs.github.com/en/code-security/dependabot/working-with-dependabot/keeping-your-actions-up-to-date-with-dependabot">
          Dependabot documentation for actions
        </A>{" "}
        covers the rest of the options.
      </p>
      <p>
        Now an update is a change you review and merge, with a diff and a changelog link, rather than something
        that happens silently on the next run. Read the release notes for anything that changes permissions or
        what the action sends where, and merge.
      </p>

      <H2 id="what-pinning-misses">What pinning does not cover</H2>
      <p>
        A pinned SHA fixes the action&apos;s own code. It does not fix everything that code pulls in when it runs:
      </p>
      <ul>
        <li>
          <strong>Composite actions</strong> can call other actions by tag inside their own <code>action.yml</code>.
          Your pin fixes their file, including those tags, but those inner tags can still move.
        </li>
        <li>
          <strong>Docker container actions</strong> that name an image by tag, such as{" "}
          <code>image: docker://some/image:latest</code>, pull whatever that tag is on the day.
        </li>
        <li>
          <strong>Actions that download tools at run time</strong>, such as a CLI fetched from a release page, run
          whatever the download serves.
        </li>
        <li>
          <strong>Reusable workflows</strong> called with <code>uses: org/repo/.github/workflows/x.yml@main</code>{" "}
          are references too, and should be pinned the same way.
        </li>
      </ul>
      <p>
        For anything sensitive, read the <code>action.yml</code> of the version you pin, or prefer actions that
        are maintained by the tool&apos;s vendor and do the work themselves.
      </p>

      <H2 id="the-rest">The rest of the checklist</H2>
      <p>
        Pinning limits which code runs. These limit what that code can do if something still goes wrong:
      </p>
      <ul>
        <li>
          <strong>Give the token as little as possible.</strong> Set <code>permissions</code> at the top of every
          workflow and widen it only in the job that needs more.
        </li>
        <li>
          <strong>Do not leave the token in the checkout.</strong> <code>persist-credentials: false</code> on{" "}
          <code>actions/checkout</code> stops it writing the token into <code>.git/config</code>, where any later
          step could read it.
        </li>
        <li>
          <strong>Replace stored cloud keys with OIDC.</strong> A short-lived role assumed per run leaks far less
          than an access key in a secret; the{" "}
          <A href="/blog/github-actions-aws-oidc-terraform">GitHub Actions to AWS with OIDC</A> article sets it up.
        </li>
      </ul>
      <CodeBlock lang="yaml" code={permissions} />
      <p>To find the references you still have to pin in a repository:</p>
      <CodeBlock lang="bash" code={findUnpinned} />
      <p>
        Or paste a workflow into the{" "}
        <A href="/tools/github-actions-workflow-checker">GitHub Actions workflow checker</A>. It flags actions
        that are not pinned to a commit, along with missing <code>permissions</code> and other common problems, and
        shows the fix for each.
      </p>
    </Prose>
  );
}
