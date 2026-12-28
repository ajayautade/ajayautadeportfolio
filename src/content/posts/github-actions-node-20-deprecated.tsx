// Sources checked on 2026-12-10: GitHub changelog posts of 2025-09-19 and 2026-09-23, the actions/runner source and
// release notes (v2.327.1, v2.328.0, v2.338.2, v2.339.0), action.yml runs.using at each major tag, the release notes and
// READMEs of the actions listed, and GitHub Docs on Dependabot for GitHub Actions.
import type { PostMeta } from "@/lib/posts";
import CodeBlock from "@/components/site/CodeBlock";
import { A, Callout, DataTable, H2, H3, Prose, type Heading } from "@/components/blog/Prose";

export const meta: PostMeta = {
  slug: "github-actions-node-20-deprecated",
  title: "“Node.js 20 actions are deprecated”: moving GitHub Actions workflows to Node 24",
  seoTitle: "GitHub Actions Node 20 deprecation: move to Node 24",
  description:
    "What GitHub Actions' Node.js 20 deprecation means: the dates, which action versions to move to, the breaking changes, and how to keep actions current.",
  date: "2026-12-10",
  tags: ["GitHub Actions", "CI/CD", "Security"],
  readingMinutes: 10,
  service: "ci-cd-automation",
  cta: "Workflows full of deprecation warnings, or afraid to bump actions in case something breaks? I can update them, read the breaking changes for you and set up Dependabot to keep them current.",
  summary:
    "GitHub removed Node 20 from its hosted runners on 23 September 2026, so every JavaScript action now runs on Node 24, including versions that were only built and tested for Node 20. Move each action to a major that declares node24, such as actions/checkout@v5 or later and actions/setup-node@v5 or later, and read the breaking changes on the way. Self-hosted runners need version 2.327.1 or later to run them.",
  faqs: [
    {
      q: "What does \"Node.js 20 actions are deprecated\" mean in GitHub Actions?",
      a: "The job used at least one JavaScript action whose action.yml says it runs on node20. GitHub made Node 24 the default on 16 June 2026 and removed Node 20 from its runners on 23 September 2026, so the fix is to move each listed action to a major version built for Node 24.",
    },
    {
      q: "Does FORCE_JAVASCRIPT_ACTIONS_TO_NODE24 still do anything?",
      a: "It let you try Node 24 before it became the default on 16 June 2026. After 23 September 2026 Node 24 is the only runtime on GitHub-hosted runners, and the opt-out variable ACTIONS_ALLOW_USE_UNSECURE_NODE_VERSION was removed, so neither changes anything there now.",
    },
    {
      q: "Which version of actions/checkout runs on Node 24?",
      a: "actions/checkout v5 was the first major to run on Node 24, and v7 is the current major. Before jumping to v7, note that v6 stores persisted credentials in a separate file and v7 refuses to check out fork pull request code under pull_request_target or workflow_run unless you opt in.",
    },
    {
      q: "What runner version do self-hosted runners need for Node 24 actions?",
      a: "The release notes of checkout, setup-node, cache, the artifact actions, configure-aws-credentials and the Docker actions all ask for runner v2.327.1 or later. Runners on macOS 13.4 or earlier and on ARM32 cannot run Node 24 and are no longer supported.",
    },
  ],
};

export const headings: Heading[] = [
  { id: "the-warning", title: "The warning and what it means" },
  { id: "timeline", title: "The timeline" },
  { id: "env-vars", title: "FORCE_JAVASCRIPT_ACTIONS_TO_NODE24 and the opt-out" },
  { id: "which-versions", title: "Which versions to move to" },
  { id: "find-affected", title: "Find every affected workflow" },
  { id: "breaking-changes", title: "Breaking changes worth knowing" },
  { id: "self-hosted", title: "Self-hosted runners" },
  { id: "dependabot", title: "Keep them current with Dependabot" },
  { id: "own-actions", title: "If you maintain an action" },
];

const warning = `
Node.js 20 actions are deprecated. The following actions are running on Node.js 20 and may not work as
expected: actions/checkout@v4, actions/setup-node@v4. Actions will be forced to run with Node.js 24 by
default starting June 16th, 2026. Node.js 20 will be removed from the runner on September 23rd, 2026.
Please check if updated versions of these actions are available that support Node.js 24. To opt into
Node.js 24 now, set the FORCE_JAVASCRIPT_ACTIONS_TO_NODE24=true environment variable on the runner or in
your workflow file. Once Node.js 24 becomes the default, you can temporarily opt out by setting
ACTIONS_ALLOW_USE_UNSECURE_NODE_VERSION=true.
`;

const forcedWarning = `
Node.js 20 is deprecated. The following actions target Node.js 20 but are being forced to run on
Node.js 24: actions/checkout@v4, actions/setup-node@v4.
`;

const envVars = `
# Only meaningful before 23 September 2026 on GitHub-hosted runners
env:
  FORCE_JAVASCRIPT_ACTIONS_TO_NODE24: true        # try Node 24 before it was the default
  # ACTIONS_ALLOW_USE_UNSECURE_NODE_VERSION: true # stay on Node 20 after 16 June 2026
`;

const findOld = `
grep -rnE --include='*.yml' --include='*.yaml' \\
  'uses:[[:space:]]*"?(actions/(checkout|setup-node|setup-java|cache)@v[1-4]|actions/(setup-python|setup-go|upload-artifact)@v[1-5]|actions/download-artifact@v[1-6]|aws-actions/configure-aws-credentials@v[1-5]|docker/build-push-action@v[1-6]|docker/(login|setup-buildx|setup-qemu)-action@v[1-3]|docker/metadata-action@v[1-5]|github/codeql-action/[a-z-]+@v[1-3])([^0-9]|$)' \\
  .github
`;

const findOldOutput = `
.github/workflows/ci.yml:14:      - uses: actions/checkout@v4
.github/workflows/ci.yml:17:      - uses: actions/setup-node@v4
.github/workflows/release.yml:31:      - uses: docker/build-push-action@v6
`;

const inventory = `
# Every action and version in use, most used first
grep -rhoE 'uses:[[:space:]]*"?[^ "#]+' .github | sed -E 's/uses:[[:space:]]*"?//' | sort | uniq -c | sort -rn

# SHA pins, with the version comment next to them
grep -rnE '@[0-9a-f]{40}' .github
`;

const runtimeOf = `
# What a third-party action runs on, at the version you use (some repositories use action.yaml)
gh api 'repos/OWNER/REPO/contents/action.yml?ref=v2' --jq .content | base64 -d | grep 'using:'
`;

const setupNodeCache = `
- uses: actions/setup-node@v7
  with:
    node-version: 24
    package-manager-cache: false   # no automatic npm cache in this job
`;

const artifactMatrix = `
jobs:
  build:
    strategy:
      matrix:
        os: [ubuntu-latest, macos-latest]
    runs-on: \${{ matrix.os }}
    steps:
      - run: make dist
      - uses: actions/upload-artifact@v7
        with:
          name: dist-\${{ matrix.os }}   # one artifact per job: names must be unique
          path: dist/
  publish:
    needs: build
    runs-on: ubuntu-latest
    steps:
      - uses: actions/download-artifact@v8
        with:
          pattern: dist-*
          merge-multiple: true
          path: dist/
`;

const dependabot = `
version: 2
updates:
  - package-ecosystem: "github-actions"
    directory: "/"          # covers .github/workflows and a root action.yml
    schedule:
      interval: "weekly"
    groups:
      actions:              # one pull request for all action updates
        patterns:
          - "*"
`;

const shaPins = `
steps:
  - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
  - uses: actions/setup-node@8fccf151e3ba8038c300f83b40c8fd1e94f9c5ce # v7.2.0
    with:
      node-version: 24
`;

const actionYml = `
runs:
  using: node24
  main: dist/index.js
`;

export default function Article() {
  return (
    <Prose>
      <p>
        Through 2026 almost every GitHub Actions run showed the same yellow annotation: <em>Node.js 20 actions are
        deprecated</em>, followed by a list of actions. Since 23 September 2026 Node 20 is gone from GitHub-hosted
        runners, and those same actions now run on Node 24 whether they were built for it or not. This article
        explains what the warning meant, the dates, which version of each common action to move to, the breaking
        changes on the way, and how to stop falling behind again.
      </p>

      <H2 id="the-warning">The warning and what it means</H2>
      <p>
        A JavaScript action declares its runtime in its <code>action.yml</code>, for example{" "}
        <code>runs.using: node20</code>. The runner reads that line for every step. While Node 20 was still on the
        runner but deprecated, any job that used a <code>node20</code> action got this annotation, word for word
        from the runner source, with the action list filled in:
      </p>
      <CodeBlock lang="text" code={warning} />
      <p>
        After Node 24 became the default, the wording changed to tell you the runner had already moved the action
        on:
      </p>
      <CodeBlock lang="text" code={forcedWarning} />
      <p>
        Neither message is an error, and the job carries on. The risk is in the phrase{" "}
        <em>may not work as expected</em>: an action built and tested on Node 20 now runs on a runtime its
        maintainers did not test that release against. Most do run, but the supported fix is the one the warning
        asks for: move to a version of the action that declares <code>node24</code>.
      </p>
      <p>
        Docker container actions and composite actions do not run on the runner&apos;s Node, so they never show
        this warning themselves. A composite action can still call JavaScript actions inside it, and those count.
      </p>

      <H2 id="timeline">The timeline</H2>
      <p>
        The dates come from GitHub&apos;s{" "}
        <A href="https://github.blog/changelog/2025-09-19-deprecation-of-node-20-on-github-actions-runners/">
          deprecation notice of 19 September 2025
        </A>
        , which was updated twice as the dates moved, the{" "}
        <A href="https://github.blog/changelog/2026-09-23-node-20-is-no-longer-available-in-github-actions/">
          final notice of 23 September 2026
        </A>{" "}
        and the <A href="https://github.com/actions/runner/releases">runner release notes</A>:
      </p>
      <DataTable
        caption="Node 20 deprecation timeline for GitHub Actions"
        head={["Date", "What happened"]}
        rows={[
          ["25 July 2025", "Runner v2.327.1 released, the minimum version the Node 24 releases of the official actions ask for"],
          ["13 August 2025", "Runner v2.328.0 ships both Node 20 and Node 24, with Node 20 as the default"],
          ["19 September 2025", "GitHub announces the deprecation of Node 20 on Actions runners"],
          ["April 2026", "Node 20 reaches end of life upstream"],
          ["16 June 2026", "Runners use Node 24 by default; Node 20 is still available through the opt-out"],
          ["23 September 2026", "Node 20 is removed from GitHub-hosted runners and the opt-out stops working"],
          ["10 December 2026", "Runner v2.339.0 removes the bundled Node 20; every JavaScript action runs on Node 24"],
        ]}
      />
      <p>
        The final notice covers github.com and GitHub Enterprise Cloud with data residency. It also says Node 24
        does not run on macOS 13.4 or earlier and has no official ARM32 support, so self-hosted runners on those
        systems are no longer supported.
      </p>

      <H2 id="env-vars">FORCE_JAVASCRIPT_ACTIONS_TO_NODE24 and the opt-out</H2>
      <p>The warning names two environment variables. You could set either on the runner or in the workflow:</p>
      <ul>
        <li>
          <code>FORCE_JAVASCRIPT_ACTIONS_TO_NODE24=true</code> ran <code>node20</code> actions on Node 24 before 16
          June 2026, so you could test the change early.
        </li>
        <li>
          <code>ACTIONS_ALLOW_USE_UNSECURE_NODE_VERSION=true</code> kept them on Node 20 after Node 24 became the
          default. GitHub was clear that it would only work until Node 20 was removed on 23 September 2026.
        </li>
      </ul>
      <CodeBlock lang="yaml" code={envVars} />
      <p>
        On GitHub-hosted runners both are now dead letters: Node 24 is the only runtime, and the opt-out was
        removed. If you still have either variable in a workflow, delete it, and if you added the opt-out to get a
        job working, that job is now running the action on Node 24 anyway. Fix it properly by moving the action to
        a newer major.
      </p>

      <H2 id="which-versions">Which versions to move to</H2>
      <p>
        These are the actions most workflows use. The middle column lists the majors whose{" "}
        <code>action.yml</code> declares Node 20 or older; I checked <code>runs.using</code> at each major tag and
        the latest release of each repository on 10 December 2026.
      </p>
      <DataTable
        caption="Common GitHub Actions: majors built for Node 20 or older, and the current major"
        head={["Action", "Node 20 or older", "First on Node 24", "Current"]}
        rows={[
          ["actions/checkout", "v1–v4", "v5", "v7"],
          ["actions/setup-node", "v1–v4", "v5", "v7"],
          ["actions/setup-python", "v1–v5", "v6", "v7"],
          ["actions/setup-go", "v1–v5", "v6", "v7"],
          ["actions/setup-java", "v1–v4", "v5", "v6"],
          ["actions/cache", "v3–v4 (v1–v2 retired)", "v5", "v6"],
          ["actions/upload-artifact", "v4–v5 (v1–v3 retired)", "v6", "v7"],
          ["actions/download-artifact", "v4–v6 (v1–v3 retired)", "v7", "v8"],
          ["aws-actions/configure-aws-credentials", "v1–v5", "v6", "v6"],
          ["docker/build-push-action", "v2–v6", "v7", "v7"],
          ["docker/login-action", "v1–v3", "v4", "v4"],
          ["docker/setup-buildx-action", "v1–v3", "v4", "v4"],
          ["docker/setup-qemu-action", "v1–v3", "v4", "v4"],
          ["docker/metadata-action", "v1–v5", "v6", "v6"],
          ["github/codeql-action", "v1–v3", "v4", "v4"],
        ]}
      />
      <p>Two things in that table catch people out:</p>
      <ul>
        <li>
          <strong>The artifact actions moved at different majors.</strong> <code>upload-artifact@v6</code> runs on
          Node 24, but <code>download-artifact@v6</code> still declares Node 20; the download side moved at v7.
          Bumping both to the same number is not enough.
        </li>
        <li>
          <strong>A major can support Node 24 without defaulting to it.</strong> The release notes of{" "}
          <code>upload-artifact@v6</code> and <code>download-artifact@v7</code> say the previous major had
          preliminary Node 24 support but still ran on Node 20 by default.
        </li>
      </ul>
      <p>
        You do not have to jump to the newest major in one go. The smallest change that removes the warning is the
        &quot;First on Node 24&quot; column; going to the current major takes you through more breaking changes, which
        the section below lists.
      </p>

      <H2 id="find-affected">Find every affected workflow</H2>
      <p>
        From the root of the repository, this lists every line that uses one of the actions above at a major built
        for Node 20 or older. It covers workflows and composite actions under <code>.github</code>, quoted or not,
        and exact versions such as <code>@v4.2.2</code>:
      </p>
      <CodeBlock lang="bash" code={findOld} />
      <CodeBlock lang="text" code={findOldOutput} />
      <p>
        The grep only knows the actions in the table. For the rest, list every action and version in use, and check
        the SHA pins separately because the version is only in the comment:
      </p>
      <CodeBlock lang="bash" code={inventory} />
      <p>Then look up what each remaining action declares at the version you use:</p>
      <CodeBlock lang="bash" code={runtimeOf} />
      <p>
        If you would rather paste a file than run commands, the free{" "}
        <A href="/tools/github-actions-workflow-checker">GitHub Actions workflow checker</A> flags actions built for
        Node 20 or older and versions behind the current major, along with unpinned actions and missing
        permissions. It reads tags such as <code>@v4</code>, and for SHA pins the version in the comment, such as <code>@&lt;sha&gt; # v4.2.2</code>.
      </p>
      <Callout title="Across an organisation">
        <p>
          The annotations are also the quickest inventory you have. Each one names the exact action and version, so
          opening the latest run of each busy workflow shows what is left without reading any YAML.
        </p>
      </Callout>

      <H2 id="breaking-changes">Breaking changes worth knowing</H2>
      <p>
        Most of these majors changed only the runtime, but several changed behaviour too. These are the ones from
        the release notes and READMEs that can change what a workflow does.
      </p>

      <H3>actions/checkout v4 to v7</H3>
      <ul>
        <li>
          <strong>v5</strong> only moved to Node 24.
        </li>
        <li>
          <strong>v6</strong> stores the credentials it persists in a separate file under <code>$RUNNER_TEMP</code>{" "}
          instead of in <code>.git/config</code>. <code>git fetch</code> and <code>git push</code> keep working, but
          authenticated git commands inside a Docker container action need runner v2.329.0 or later.
        </li>
        <li>
          <strong>v7</strong> refuses to check out a fork&apos;s pull request code when the workflow runs on{" "}
          <code>pull_request_target</code> or <code>workflow_run</code>, because those runs have the base
          repository&apos;s token and secrets. The new input <code>allow-unsafe-pr-checkout: true</code> turns that
          off. If a workflow breaks here, read GitHub&apos;s guidance on these triggers before setting it.
        </li>
      </ul>

      <H3>actions/setup-node v4 to v7</H3>
      <ul>
        <li>
          <strong>v5</strong> turned on dependency caching automatically when <code>package.json</code> has a{" "}
          <code>packageManager</code> field and no <code>cache</code> input is set.
        </li>
        <li>
          <strong>v6</strong> limited that to npm: caching is automatic when <code>packageManager</code> or{" "}
          <code>devEngines.packageManager</code> is npm, and Yarn and pnpm need the <code>cache</code> input again.
          It also removed the <code>always-auth</code> input.
        </li>
        <li>
          <strong>v7</strong> removed the dummy <code>NODE_AUTH_TOKEN</code> it used to export. With{" "}
          <code>registry-url</code> set and no <code>NODE_AUTH_TOKEN</code>, Yarn Classic and older npm versions
          may fail; <A href="/blog/npm-trusted-publishing-token-deadline">npm trusted publishing</A> with OIDC is not affected.
        </li>
      </ul>
      <p>
        The setup-node README recommends turning automatic caching off in workflows with elevated privileges or
        access to secrets, such as release jobs:
      </p>
      <CodeBlock lang="yaml" code={setupNodeCache} />

      <H3>upload-artifact and download-artifact</H3>
      <p>
        If you are still on v3 or older, those versions no longer work at all, and v4 is the big change. Artifacts
        from v4 on are immutable: several jobs can no longer upload into the same artifact name, and v3 artifacts
        cannot be read by v4 actions, so upload and download both need v4 or later. A matrix that used
        to share one name needs one artifact per job, merged on download:
      </p>
      <CodeBlock lang="yaml" title="artifacts in a matrix, v4 and later" code={artifactMatrix} />
      <p>
        To replace an artifact on purpose, <code>overwrite: true</code> deletes the old one first. Two later
        changes: <code>download-artifact@v8</code> fails the job when a download&apos;s hash does not match, where
        it used to warn (the <code>digest-mismatch</code> input controls this), and it no longer unzips files that
        were uploaded unzipped with <code>upload-artifact@v7</code>&apos;s <code>archive: false</code>. The
        README also notes that v4 and later are not supported on GitHub Enterprise Server.
      </p>

      <H3>actions/cache</H3>
      <p>
        v5 moved to Node 24 and v6 moved the code to ESM; neither release lists input changes. Separately, the
        cache README says releases of v4 before v4.2.0 and of v3 before v3.4.0 fail since GitHub moved to a new
        cache service in 2025, so a pin to an old exact version or its SHA can fail outright.
      </p>

      <H3>aws-actions/configure-aws-credentials v4 to v6</H3>
      <p>
        v6 is the Node 24 release, but the jump crosses v5, which changed how boolean inputs are read. An input
        such as <code>mask-aws-account-id</code> or <code>output-credentials</code> with a value that is not a
        valid boolean used to be treated as <code>false</code>; since v5 the action throws an error instead. Check
        any boolean input set from an expression that might be empty or a typo.
      </p>

      <H3>The Docker actions</H3>
      <p>
        <code>docker/build-push-action@v7</code>, <code>login-action@v4</code>, <code>setup-buildx-action@v4</code>
        , <code>setup-qemu-action@v4</code> and <code>metadata-action@v6</code> all made Node 24 the default
        runtime and require runner v2.327.1 or later. On top of that:
      </p>
      <ul>
        <li>
          <code>build-push-action@v7</code> removed the deprecated <code>DOCKER_BUILD_NO_SUMMARY</code> and{" "}
          <code>DOCKER_BUILD_EXPORT_RETENTION_DAYS</code> environment variables.
        </li>
        <li>
          <code>setup-buildx-action@v4</code> removed inputs and outputs that were already deprecated.
        </li>
        <li>
          <code>metadata-action@v6</code> keeps a <code>#</code> inside a list value instead of treating it as a
          comment; full-line comments still work.
        </li>
      </ul>

      <H2 id="self-hosted">Self-hosted runners</H2>
      <p>
        The official actions&apos; Node 24 releases all state the same minimum: <strong>runner v2.327.1</strong> or
        later. That includes checkout v5, setup-node v5, setup-python v6, setup-go v6, setup-java v5, cache v5,
        upload-artifact v6, download-artifact v7, configure-aws-credentials v6 and the Docker actions above.
      </p>
      <ul>
        <li>
          Update the runners before you bump the actions: older runner versions are below the minimum the new
          releases state. Pay attention to runners built from pinned images or with automatic updates turned
          off.
        </li>
        <li>
          Runners on macOS 13.4 or earlier, or on 32-bit ARM, cannot run Node 24 and are no longer supported. Move
          those jobs to another machine.
        </li>
        <li>
          From v2.338.0 the runner also uses Node 24 for its own work, such as <code>hashFiles()</code>. Its
          release notes describe <code>ACTIONS_RUNNER_FORCED_INTERNAL_NODE_VERSION=node20</code> as a temporary
          way back, but v2.339.0 no longer bundles Node 20 at all.
        </li>
      </ul>

      <H2 id="dependabot">Keep them current with Dependabot</H2>
      <p>
        Node 20 was announced as deprecated a year before it was removed, and workflows still ran into it,
        because a workflow that works rarely gets opened. Dependabot can open the update pull requests for you.
        This file is enough:
      </p>
      <CodeBlock lang="yaml" title=".github/dependabot.yml" code={dependabot} />
      <p>
        According to{" "}
        <A href="https://docs.github.com/en/code-security/dependabot/working-with-dependabot/keeping-your-actions-up-to-date-with-dependabot">
          GitHub&apos;s documentation
        </A>
        , the directory must be <code>/</code> to check workflow files in <code>.github/workflows</code>, and it
        also reads an <code>action.yml</code> at the root. If you keep composite actions elsewhere, list their
        folders under <code>directories</code>, which accepts globs. Dependabot ignores actions and reusable
        workflows referenced by a local path such as <code>./.github/actions/build</code>, so it updates the actions
        those files use only if their folder is listed. The <code>groups</code> block is optional; without it you
        get one pull request per action.
      </p>
      <p>
        Dependabot also works with actions <A href="/blog/github-actions-pin-commit-sha">pinned to a full commit SHA</A>, which is the safer way to pin because a tag
        can be moved to different code. Keep the version in a comment on the same line, and Dependabot updates the
        comment along with the SHA:
      </p>
      <CodeBlock lang="yaml" code={shaPins} />
      <p>
        Read the release notes in each major-version pull request before merging; that is where the changes
        listed above were announced. A green build is good evidence, but it will not show you a release job that
        only runs on tags.
      </p>

      <H2 id="own-actions">If you maintain an action</H2>
      <p>
        GitHub&apos;s final notice asks action authors to change <code>runs.using</code> to <code>node24</code>{" "}
        and publish a new release. The official actions did it as a new major, which I would copy: users on the
        old major are not moved to a new runtime without reading the notes.
      </p>
      <CodeBlock lang="yaml" title="action.yml" code={actionYml} />
      <p>
        If the action is used on self-hosted runners, say in the release notes that it needs runner v2.327.1 or
        later, as the official actions do. For your own workflows, the order is: find the old majors with the grep
        above, update self-hosted runners, bump each action to the first Node 24 major or the current one while
        reading its breaking changes, then add Dependabot so the next deprecation arrives as a pull request rather
        than a warning nobody reads.
      </p>
    </Prose>
  );
}
