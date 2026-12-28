// Checked on 23 December 2026 against GitHub's docs (Securely using pull_request_target, Control workflow execution,
// Events that trigger workflows), the changelog posts on the default policy that took effect on 2 December 2026, and
// the actions/checkout, actions/labeler, actions/setup-node and actions/upload-artifact READMEs. The comment script
// was run against a stub of the gh command with good and bad input; it was not run on GitHub.
import type { PostMeta } from "@/lib/posts";
import CodeBlock from "@/components/site/CodeBlock";
import { A, Callout, DataTable, H2, H3, Prose, type Heading } from "@/components/blog/Prose";

export const meta: PostMeta = {
  slug: "github-actions-pull-request-target-blocked",
  title: "pull_request_target is blocked by default: how to fix your workflow safely",
  seoTitle: "pull_request_target blocked by default: how to fix it",
  description:
    "GitHub now blocks pull_request_target in public repositories. How to find affected workflows, move to pull_request, split out secrets, or allow it safely.",
  date: "2026-12-23",
  tags: ["GitHub Actions", "Security", "CI/CD"],
  readingMinutes: 9,
  service: "ci-cd-automation",
  cta: "Workflows failing since the change, or unsure whether yours were ever safe? I can review every trigger in your repositories, fix the risky ones and keep contributor pull requests working.",
  summary:
    "Since December 2, 2026, GitHub blocks workflows triggered by pull_request_target in public repositories unless a policy allows them. Most workflows should move to pull_request. If a job needs a write token or a secret, split it: test the pull request without secrets, then use a second workflow_run workflow that treats the results as untrusted data. Allow the old trigger only for workflows that never run the pull request's code.",
  faqs: [
    {
      q: "Why did my pull_request_target workflow stop running?",
      a: "GitHub added a default policy on December 2, 2026 that blocks the pull_request_target event in public repositories on Free, Team and Enterprise Cloud. The run shows as failed with an annotation about the policy. Private and internal repositories are not affected, and an event policy you had already set stays in force.",
    },
    {
      q: "What is the difference between pull_request and pull_request_target?",
      a: "pull_request runs the workflow from the pull request itself, so GitHub gives forks a read-only token and no secrets. pull_request_target runs the workflow from the base repository's default branch with a token that can write and with secrets. That is safe only while the job never runs code from the pull request.",
    },
    {
      q: "How do I allow pull_request_target again?",
      a: "Create an Actions policy under Settings, Actions, Policies, target only the workflow file that needs it, and allow the pull_request_target event there. First check that the workflow never checks out, builds or runs the pull request's code, and cut its token permissions to the minimum.",
    },
    {
      q: "Why does actions/checkout refuse to check out a fork's pull request?",
      a: "From version 7, actions/checkout stops when a pull_request_target or workflow_run job asks for code from a fork's pull request. The allow-unsafe-pr-checkout input turns that off. Set it only when the files are read as data and nothing from them is ever executed.",
    },
  ],
};

export const headings: Heading[] = [
  { id: "what-changed", title: "What changed on December 2" },
  { id: "why-it-is-risky", title: "Why GitHub blocked it" },
  { id: "find-workflows", title: "Find the workflows affected" },
  { id: "choose-a-fix", title: "Choose the fix" },
  { id: "split-the-workflow", title: "Split the workflow in two" },
  { id: "allow-it", title: "When to allow it, and how" },
  { id: "checklist", title: "Before you merge the fix" },
];

const pwn = `
# INSECURE: do not copy
on:
  pull_request_target:

jobs:
  test:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v6
        with:
          ref: \${{ github.event.pull_request.head.sha }}  # the stranger's code
      - run: npm ci && npm test                           # now it runs, with your secrets
`;

const find = `
# In one repository
grep -rn "pull_request_target" .github/workflows

# Across everything you own (needs the GitHub CLI)
gh search code "pull_request_target" --owner my-org --limit 100
`;

const simple = `
-on:
-  pull_request_target:
+on:
+  pull_request:
+
+permissions:
+  contents: read
`;

const testWorkflow = `
name: Test
on:
  pull_request:

permissions:
  contents: read

jobs:
  test:
    runs-on: ubuntu-latest
    timeout-minutes: 15
    steps:
      - uses: actions/checkout@v7
        with:
          persist-credentials: false
      - uses: actions/setup-node@v7
        with:
          node-version: 24
      - run: npm ci
      - run: npm test
      - name: Save the result
        env:
          PR: \${{ github.event.pull_request.number }}
        run: |
          mkdir -p result
          echo "$PR" > result/pr
          node -p 'require("./coverage/coverage-summary.json").total.lines.pct' > result/coverage
      - uses: actions/upload-artifact@v7
        with:
          name: result
          path: result
          retention-days: 1
`;

const commentWorkflow = `
name: Comment
on:
  workflow_run:
    workflows: [Test]
    types: [completed]

permissions:
  actions: read
  pull-requests: write

jobs:
  comment:
    if: github.event.workflow_run.event == 'pull_request' && github.event.workflow_run.conclusion == 'success'
    runs-on: ubuntu-latest
    timeout-minutes: 5
    env:
      GH_TOKEN: \${{ github.token }}
      GH_REPO: \${{ github.repository }}
      RUN_ID: \${{ github.event.workflow_run.id }}
      HEAD_SHA: \${{ github.event.workflow_run.head_sha }}
    steps:
      - name: Post the coverage
        run: |
          gh run download "$RUN_ID" --name result --dir result

          # Everything in this folder was written by the pull request. Trust none of it.
          pr=$(head -c 20 result/pr)
          coverage=$(head -c 20 result/coverage)
          [[ "$pr" =~ ^[0-9]+$ ]] || { echo "Bad pull request number"; exit 1; }
          [[ "$coverage" =~ ^[0-9]{1,3}(\\.[0-9]+)?$ ]] || { echo "Bad coverage value"; exit 1; }

          # The number must belong to the commit that was really tested
          head=$(gh api "repos/$GH_REPO/pulls/$pr" --jq .head.sha)
          [[ "$head" == "$HEAD_SHA" ]] || { echo "Pull request does not match this run"; exit 1; }

          gh api "repos/$GH_REPO/issues/$pr/comments" -f body="Line coverage: $coverage%"
`;

const labeler = `
name: Label pull requests
on:
  pull_request_target:
    types: [opened, synchronize, reopened]

permissions: {}

jobs:
  label:
    permissions:
      contents: read
      pull-requests: write
    runs-on: ubuntu-latest
    timeout-minutes: 5
    steps:
      # No checkout: the labels come from the list of changed file names
      - uses: actions/labeler@v6
`;

export default function Article() {
  return (
    <Prose>
      <p>
        A workflow that labelled, tested or commented on contributor pull requests for years now fails before its first
        step. If it starts with <code>on: pull_request_target</code> and the repository is public, that is GitHub&rsquo;s
        new default at work. The tempting fix is to switch the old behaviour back on. For many workflows that reopens a
        well-known hole, so here is how to tell which kind you have.
      </p>

      <H2 id="what-changed">What changed on December 2</H2>
      <p>
        GitHub now applies a{" "}
        <A href="https://docs.github.com/en/actions/reference/security/securely-using-pull_request_target">
          default policy
        </A>{" "}
        that blocks the <code>pull_request_target</code> event in public repositories. Blocked runs appear as failed, with
        an annotation that names the policy.
      </p>
      <DataTable
        caption="Where the pull_request_target block applies"
        head={["Repository", "Blocked by default?"]}
        rows={[
          ["Public, on Free, Team or Enterprise Cloud", "Yes, since December 2, 2026"],
          ["Public, with an event policy already set for it", "No, your policy decides"],
          ["Private or internal", "No"],
          ["GitHub Enterprise Server", "No"],
        ]}
      />
      <p>
        If something broke for two hours on November 9 or November 16 and then recovered, that was the same change.
        GitHub switched it on briefly on those days as a warning.
      </p>

      <H2 id="why-it-is-risky">Why GitHub blocked it</H2>
      <p>
        With <code>pull_request</code>, the workflow file comes from the pull request, so anyone can change it. GitHub
        therefore gives a fork a read-only token and no secrets. With <code>pull_request_target</code>, the workflow file
        comes from your default branch. Because that file is yours, the job gets your secrets and a token that can write.
      </p>
      <p>
        That is fine until the job fetches the pull request&rsquo;s code and runs any of it:
      </p>
      <CodeBlock lang="yaml" title="The dangerous pattern" code={pwn} />
      <p>
        A stranger opens a pull request that changes a test, a build script or a dependency, and their code runs next to
        your secrets. No approval from you is needed for this event. It has a name, the &ldquo;pwn request&rdquo;, and
        GitHub&rsquo;s documentation lists it as the root cause of several supply-chain compromises. Note that the checkout
        alone does nothing. The next command is what runs the attacker&rsquo;s code, and <code>npm install</code> is
        enough.
      </p>

      <H2 id="find-workflows">Find the workflows affected</H2>
      <CodeBlock lang="bash" code={find} />
      <p>
        Check private repositories as well. They are not blocked, but the same pattern is just as unsafe wherever people
        you don&rsquo;t fully trust can open a pull request, and it becomes a public problem the day you open-source one.
      </p>

      <H2 id="choose-a-fix">Choose the fix</H2>
      <DataTable
        caption="Which fix suits which workflow"
        head={["What the workflow does", "Fix"]}
        rows={[
          ["Builds, lints or tests, with no secrets", "Use pull_request"],
          ["Tests, then comments, uploads or reports with a token or secret", "Split it into two workflows"],
          ["Labels, assigns or greets, without touching the code", "Allow pull_request_target for that one file"],
          ["Runs the pull request's code with secrets in the same job", "Redesign it. No setting makes this safe"],
        ]}
      />
      <p>
        The first case is the most common, because the trigger was often picked to get around a missing permission. The
        fix is a few lines:
      </p>
      <CodeBlock lang="diff" title=".github/workflows/test.yml" code={simple} />
      <p>
        If you had set <code>ref</code> on the checkout step, remove it. Under <code>pull_request</code>, the default is
        already the pull request merged into your branch, which is what you want to test.
      </p>

      <H2 id="split-the-workflow">Split the workflow in two</H2>
      <p>
        When a job needs to test a contributor&rsquo;s code <em>and</em> write something back, give those jobs to two
        workflows. The first runs their code and holds nothing worth stealing. The second holds the token and never runs
        their code. This pair posts test coverage as a comment:
      </p>
      <CodeBlock lang="yaml" title=".github/workflows/test.yml" code={testWorkflow} />
      <p>
        It assumes your test runner writes <code>coverage/coverage-summary.json</code>, which Jest and Vitest do with the{" "}
        <code>json-summary</code> reporter. The second workflow starts when the first one ends, from your default branch:
      </p>
      <CodeBlock lang="yaml" title=".github/workflows/comment.yml" code={commentWorkflow} />
      <p>
        The checks in the middle are the point. The pull request&rsquo;s code wrote those files, so it could have written
        anything: another pull request&rsquo;s number, a link to a fake login page, a shell command. The script accepts
        only digits, confirms that the number matches the commit GitHub tested, and passes values through{" "}
        <code>env</code> instead of pasting <code>{"${{ }}"}</code> into the script.
      </p>
      <Callout title="workflow_run is not safe by itself">
        <p>
          It has the same power as <code>pull_request_target</code>: secrets and a write token. If the second workflow
          checks out the fork&rsquo;s commit or runs a script from the artifact, you have rebuilt the hole with more
          steps.
        </p>
      </Callout>
      <p>
        The second workflow only runs once it is on your default branch, so merge it before you test the pair with a real
        fork.
      </p>

      <H2 id="allow-it">When to allow it, and how</H2>
      <p>
        Some jobs are a good fit for <code>pull_request_target</code>, because they need to write to the pull request and
        have no interest in its code. A labeller is the usual example:
      </p>
      <CodeBlock lang="yaml" title=".github/workflows/label.yml" code={labeler} />
      <p>To allow it, add a policy that names this file and nothing else:</p>
      <ol>
        <li>
          In the repository or organization, open <strong>Settings</strong>, then <strong>Actions</strong>, then{" "}
          <strong>Policies</strong>, and create a policy.
        </li>
        <li>
          Target only the workflow file that needs it, such as <code>.github/workflows/label.yml</code>.
        </li>
        <li>
          Under <strong>Restrict events</strong>, allow <code>pull_request_target</code>. This is a list of what is
          permitted, so include every other event that the same file uses.
        </li>
        <li>
          Set the policy to active, open a test pull request, and look at <strong>Policy insights</strong> if it is still
          blocked.
        </li>
      </ol>
      <H3>The second guard, in actions/checkout</H3>
      <p>
        From version 7, <code>actions/checkout</code> refuses to fetch a fork&rsquo;s pull request in a{" "}
        <code>pull_request_target</code> or <code>workflow_run</code> job. <code>allow-unsafe-pr-checkout: true</code>{" "}
        switches that off, and the name is meant to stand out in review. The guard covers only this action: a{" "}
        <code>git fetch</code> or <code>gh pr checkout</code> in a script gets past it, so search for those too.
      </p>

      <H2 id="checklist">Before you merge the fix</H2>
      <ul>
        <li>
          <strong>Set permissions explicitly.</strong> Start with <code>permissions: {"{}"}</code> or{" "}
          <code>contents: read</code> and add what one job needs.
        </li>
        <li>
          <strong>Keep untrusted text out of scripts.</strong> A pull request title or branch name inside{" "}
          <code>run:</code> can carry a command. Pass it through <code>env</code> and quote the variable.
        </li>
        <li>
          <strong>Do not use self-hosted runners for strangers&rsquo; pull requests</strong> unless each job gets a clean,
          isolated machine.
        </li>
        <li>
          <strong>Lock your actions.</strong> A <A href="/blog/github-actions-lockfile">lockfile</A> keeps a moved tag from
          swapping the code in a job that holds a write token.
        </li>
        <li>
          <strong>Check the file.</strong> The <A href="/tools/github-actions-workflow-checker">GitHub Actions workflow
          checker</A> flags risky triggers, missing permissions and <A href="/blog/github-actions-pin-commit-sha">unpinned actions</A> in a workflow you paste.
        </li>
      </ul>
      <p>
        If you are in a hurry, change the trigger to <code>pull_request</code> and see what fails. Often nothing does. If
        something does, it is the one step that needs a token, and that step is what belongs in the second workflow.
      </p>
    </Prose>
  );
}
