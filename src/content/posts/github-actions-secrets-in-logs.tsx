// Checked on 26 December 2026 against GitHub's changelog post of 8 December 2026 (secret scanning for workflow logs), the
// secure use and workflow commands pages, the REST API description, and the runner's source on main (HostContext.cs,
// ValueEncoders.cs, SecretMasker.cs, Worker.cs, ActionCommandManager.cs). The table and the JSON example come from a small
// Python copy of those masking rules, not from a real workflow run. The commands for old logs were not run.
import type { PostMeta } from "@/lib/posts";
import CodeBlock from "@/components/site/CodeBlock";
import { A, DataTable, H2, Prose, type Heading } from "@/components/blog/Prose";

export const meta: PostMeta = {
  slug: "github-actions-secrets-in-logs",
  title: "GitHub Actions hides your secret in the log. One newline and it doesn't",
  seoTitle: "GitHub Actions secrets in logs: when masking fails",
  description:
    "How GitHub Actions masks secrets in logs, which changes to a value get past it, why JSON secrets leak, and what to do with logs that already show one.",
  date: "2026-12-26",
  tags: ["GitHub Actions", "Security", "CI/CD"],
  readingMinutes: 6,
  service: "ci-cd-automation",
  cta: "Not sure what your pipeline logs give away? I can go through your workflows, move the risky secrets to short-lived credentials and clean up the old runs.",
  faqs: [
    {
      q: "Why is my secret not masked in GitHub Actions logs?",
      a: "Because the text in the log is not the text GitHub stored. The runner replaces exact matches of the secret and of a handful of encodings of it. A trimmed, reversed, hashed or hex-encoded version, or a field taken out of a JSON secret, is a different string.",
    },
    {
      q: "Does GitHub scan workflow logs for leaked secrets?",
      a: "Only if you pay for it. Scanning of workflow logs became generally available on December 8, 2026 for GitHub Enterprise Cloud customers with Secret Protection or Advanced Security. The free secret scanning on public repositories does not include logs.",
    },
  ],
};

export const headings: Heading[] = [
  { id: "exact-match", title: "It's a search and replace" },
  { id: "what-gets-through", title: "What gets through" },
  { id: "json", title: "The JSON secret" },
  { id: "add-mask", title: "Tell the runner about the new value" },
  { id: "already-leaked", title: "If it's already in a log" },
  { id: "scanning", title: "The new scanner probably isn't for you" },
];

const leak = `
- run: echo "$DB_PASSWORD" | base64
  env:
    DB_PASSWORD: \${{ secrets.DB_PASSWORD }}
`;

const output = `
echo:     UzNjcjN0IXBhc3Mvd29yZAo=
printf:   ***
`;

const jsonSecret = `
{
  "user": "app",
  "password": "hunter2-prod"
}
`;

const jsonLog = `
the step prints:   password=hunter2-prod
the log shows:     password=hunter2-prod

the step prints:   {"a":1}
the log shows:     ***"a":1***
`;

const mask = `
- name: Get a session token
  run: |
    token=$(./login.sh)
    echo "::add-mask::$token"
    echo "SESSION=$token" >> "$GITHUB_ENV"
`;

const search = `
# needles.txt: one leaked form per line, for example the base64 text
gh run list --limit 200 --json databaseId --jq '.[].databaseId' | while read -r id; do
  gh run view "$id" --log 2>/dev/null </dev/null | grep -q -F -f needles.txt && echo "$id"
done
`;

const remove = `
gh api -X DELETE repos/OWNER/REPO/actions/runs/RUN_ID/logs
`;

export default function Article() {
  return (
    <Prose>
      <p>Here is a step that looks harmless, or at least looks covered:</p>
      <CodeBlock lang="yaml" code={leak} />
      <p>
        GitHub masks secrets in logs, and it even knows about base64. So this should print three stars. With a password like{" "}
        <code>S3cr3t!pass/word</code>, it prints the password.
      </p>
      <CodeBlock lang="text" code={output} />
      <p>
        <code>echo</code> adds a newline. The newline gets encoded along with the password, which changes the end of the
        base64 text, and the runner is looking for the version without it. Whoever reads the log needs one command to get your password
        back. With <code>printf &apos;%s&apos;</code> there is no newline and the stars appear.
      </p>
      <p>
        The really annoying detail is that it depends on the length. If the password has 15 or 18 characters, or any other multiple of three, the
        same line is masked. You can test this with one secret, be satisfied, and leak the next one.
      </p>

      <H2 id="exact-match">It&rsquo;s a search and replace</H2>
      <p>
        The runner is <A href="https://github.com/actions/runner">open source</A>, so you can read what it does. When a job
        starts, it gets the list of secrets. For each one it works out a few variations: base64 (three of them, so that <code>user:password</code> is mostly caught
        too), URL encoding, JSON and XML escaping, quotes with a backslash in front. If a secret has several lines, each line
        counts as a secret as well.
      </p>
      <p>
        Then every line of output is searched for those exact strings, and matches are replaced with <code>***</code>. There
        is no cleverness beyond that. It can&rsquo;t recognise a password. It can only recognise that one.
      </p>

      <H2 id="what-gets-through">What gets through</H2>
      <DataTable
        caption="What the runner's masking rules do with the password S3cr3t!pass/word"
        head={["What the step prints", "In the log"]}
        rows={[
          ["The password itself", "Masked"],
          ["URL-encoded, or base64 of exactly the password", "Masked"],
          ["The base64 login of an HTTP header, deploy:password", "Masked, apart from the user name and two characters"],
          ["Base64 with a newline at the end", "Readable"],
          ["Hex, for example from xxd", "Readable"],
          ["Base64 done twice", "Readable"],
          ["Upper case, or with the last character cut off", "Readable"],
          ["One character per line", "Readable"],
        ]}
      />
      <p>
        Nobody prints hex on purpose. It comes from a debug flag left on, a stack trace that includes the connection string cut to
        80 characters, a tool that reports its own configuration when it fails. The failing run is the one to
        worry about, and it&rsquo;s also the one people open and share.
      </p>
      <p>
        So the masking is there for accidents. It does nothing against somebody who can edit a workflow. Anyone with write access to
        the repository can print a secret in a form the runner doesn&rsquo;t know, and GitHub&rsquo;s documentation says as much:
        write access means read access to every secret in the repository.
      </p>

      <H2 id="json">The JSON secret</H2>
      <p>It&rsquo;s tempting to keep a whole credentials file in one secret:</p>
      <CodeBlock lang="json" code={jsonSecret} />
      <p>
        Now the runner knows four lines, and one of them is <code>{'"password": "hunter2-prod"'}</code>. It has never heard of{" "}
        <code>hunter2-prod</code> by itself. As soon as a step pulls out the field and uses it, the value is unprotected. At
        the same time the first and last lines are secrets too, so every brace in your logs becomes three stars:
      </p>
      <CodeBlock lang="text" code={jsonLog} />
      <p>
        If your logs are full of <code>***</code> in strange places, this is probably why. Make one secret per value. Where
        a tool insists on the file, put it together inside the job from the separate secrets.
      </p>

      <H2 id="add-mask">Tell the runner about the new value</H2>
      <p>
        Anything your job creates is unknown to it: a session token, a password read from a vault, a signed URL. Register
        it before anything else touches it.
      </p>
      <CodeBlock lang="yaml" code={mask} />
      <p>
        The order matters, since only lines printed afterwards are masked. And look out for <code>set -x</code>. In a shell that
        prints its commands, the assignment on the line above has already shown the token before the mask exists.
      </p>
      <p>
        Better than masking is having less to mask. A job that gets{" "}
        <A href="/blog/github-actions-aws-oidc-terraform">temporary AWS credentials through OIDC</A> has nothing in its log that
        still works tomorrow.
      </p>

      <H2 id="already-leaked">If it&rsquo;s already in a log</H2>
      <p>
        Change the secret first. Anyone who can read the repository can download its logs, and on a public repository
        that&rsquo;s a lot of people. Deleting comes second, because you can&rsquo;t delete the copies.
      </p>
      <p>Then find the other runs. A workflow that leaked once has usually leaked on every run since the line was added:</p>
      <CodeBlock lang="bash" code={search} />
      <CodeBlock lang="bash" title="Delete the logs of one run" code={remove} />
      <p>
        Delete <code>needles.txt</code> when you&rsquo;re done, and run this on your own machine. Doing it in a workflow would write
        the thing you&rsquo;re looking for into one more log.
      </p>

      <H2 id="scanning">The new scanner probably isn&rsquo;t for you</H2>
      <p>
        On December 8 GitHub made{" "}
        <A href="https://github.blog/changelog/2026-12-08-secret-scanning-alerts-for-github-actions-workflow-logs/">
          secret scanning for workflow logs
        </A>{" "}
        generally available, and the headline is better than the small print. You need Enterprise Cloud with Secret Protection
        or Advanced Security. An owner has to switch it on, it only looks at runs that finish after that, and it finds tokens
        with a known provider format. Your database password has no known format. The free scanning on public repositories
        leaves logs out.
      </p>
      <p>
        If you have it, turn it on. If you don&rsquo;t, spend twenty minutes with a failed run of your most important workflow. Read
        the log as if you&rsquo;d never seen it. Then paste the workflow into the{" "}
        <A href="/tools/github-actions-workflow-checker">workflow checker</A>, and look at{" "}
        <A href="/blog/github-actions-pull-request-target-blocked">who else can start it</A>.
      </p>
    </Prose>
  );
}
