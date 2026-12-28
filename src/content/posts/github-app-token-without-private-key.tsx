// Checked on 28 December 2026 against the GitHub changelog of 18 December and GitHub's two pages on workload federation for GitHub
// Apps (public preview). Nothing here was run: it needs an organization with a GitHub App. The YAML was parsed to check its structure.
import type { PostMeta } from "@/lib/posts";
import CodeBlock from "@/components/site/CodeBlock";
import { A, H2, Prose, type Heading } from "@/components/blog/Prose";

export const meta: PostMeta = {
  slug: "github-app-token-without-private-key",
  title: "You can take the GitHub App key out of your Actions secrets",
  seoTitle: "GitHub App tokens in Actions without a private key",
  description:
    "GitHub Apps can now trust a workflow directly, so the private key can leave your secrets. How to set it up, and the two settings that are easy to get wrong.",
  date: "2026-12-28",
  tags: ["GitHub Actions", "Security", "CI/CD"],
  readingMinutes: 2,
  service: "ci-cd-automation",
  cta: "Is there a private key in your Actions secrets that nobody has changed since it was made? I can replace long-lived keys in your pipelines with short-lived access.",
  summary:
    "Since 18 December 2026 a GitHub App can trust one workflow file on one branch, and that workflow gets a token without a private key. It is a public preview for private apps owned by an organization. Limit the events that may use it and the permissions of the token, then delete the old key.",
};

export const headings: Heading[] = [
  { id: "policy", title: "Tell the app which workflow to trust" },
  { id: "workflow", title: "Drop the key from the workflow" },
  { id: "delete", title: "Then delete the key" },
  { id: "limits", title: "Where it doesn't work yet" },
];

const workflow = `
jobs:
  deploy:
    runs-on: ubuntu-latest
    permissions:
      contents: read
      id-token: write
    steps:
      - uses: actions/create-github-app-token@v3
        id: app
        with:
          client-id: \${{ vars.APP_CLIENT_ID }}
          repositories: deploy-config
          permission-actions: write
      - run: gh workflow run deploy.yml --repo acme/deploy-config
        env:
          GH_TOKEN: \${{ steps.app.outputs.token }}
`;

const error = `
401 Federated credential authentication failed
`;

export default function Article() {
  return (
    <Prose>
      <p>
        Lots of pipelines use a GitHub App to start a deploy or open a pull request in another repository. To do that, the
        app&rsquo;s private key sits in the Actions secrets. It never expires, and whoever copies it can act as the app
        from anywhere.
      </p>
      <p>
        Since 18 December you can{" "}
        <A href="https://github.blog/changelog/2026-12-18-github-apps-now-trust-actions-workflows-as-credentials/">
          let the app trust a workflow instead
        </A>
        . If you&rsquo;ve set up{" "}
        <A href="/blog/github-actions-aws-oidc-terraform">AWS access from Actions without keys</A>, it&rsquo;s the same
        idea. It&rsquo;s a public preview, so I&rsquo;d start with something small.
      </p>

      <H2 id="policy">Tell the app which workflow to trust</H2>
      <p>
        In your organization&rsquo;s settings, open Developer settings, then your GitHub App, then Credentials. Under
        Workload federation, add a policy. You pick a repository, one workflow file and one branch.
      </p>
      <p>
        You also pick the events, and this is where to slow down. Workflows started by <code>pull_request_target</code>,{" "}
        <code>issue_comment</code> or <code>workflow_run</code> run on your main branch, but on a public repository a stranger
        can set them off, and they&rsquo;d still match your policy. Choose <strong>Selected events</strong> and tick only what you use, such as{" "}
        <code>push</code>. I wrote more about{" "}
        <A href="/blog/github-actions-pull-request-target-blocked">that first one here</A>.
      </p>

      <H2 id="workflow">Drop the key from the workflow</H2>
      <CodeBlock lang="yaml" title=".github/workflows/release.yml" code={workflow} />
      <p>
        <code>id-token: write</code> lets the job prove who it is. The action needs version 3.5.0 or newer, and it takes
        the app&rsquo;s client ID, not the app ID. The client ID isn&rsquo;t a secret, so a variable is fine.
      </p>
      <p>
        Don&rsquo;t skip the <code>permission-actions</code> line. If no permission is named, the token can do everything the app
        can. The <code>permissions</code> block on the job doesn&rsquo;t limit it.
      </p>
      <p>If you see this, the policy doesn&rsquo;t match. Compare the file name, the branch and the event:</p>
      <CodeBlock lang="text" code={error} />

      <H2 id="delete">Then delete the key</H2>
      <p>
        Run the workflow once without the key. If it works, delete the secret, then remove the key from the app itself,
        because copies of it still work until you do. GitHub won&rsquo;t let you delete an app&rsquo;s last key. In that
        case make a new one, delete the old one, and don&rsquo;t keep the file.
      </p>

      <H2 id="limits">Where it doesn&rsquo;t work yet</H2>
      <p>
        The app has to be private and owned by an organization. Apps on a personal account are out, and so are public
        ones. Each app can have 10 policies. If your workflow calls a reusable one, the policy has to name the file that
        does the calling.
      </p>
      <p>
        To see what else in a workflow could use less access, paste it into the{" "}
        <A href="/tools/github-actions-workflow-checker">workflow checker</A>.
      </p>
    </Prose>
  );
}
