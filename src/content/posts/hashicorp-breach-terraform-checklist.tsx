// Checked on 27 December 2026 against HashiCorp's bulletin HCSEC-2026-64 (updated 17 December), two Aikido write-ups of the
// incident, and the HashiCorp docs for the dependency lock file and for dynamic AWS credentials. The git commands were run in a
// throwaway repository. Terraform and HCP Terraform were not run for this article. The advice on auto-apply, tokens and state
// copies is mine, not HashiCorp's.
import type { PostMeta } from "@/lib/posts";
import CodeBlock from "@/components/site/CodeBlock";
import { A, DataTable, H2, Prose, type Heading } from "@/components/blog/Prose";

export const meta: PostMeta = {
  slug: "hashicorp-breach-terraform-checklist",
  title: "HashiCorp got breached in December. What to check in your own Terraform setup",
  seoTitle: "HashiCorp breach, December 2026: a Terraform checklist",
  description:
    "What HashiCorp says happened in December 2026, why your HCP Terraform runs stopped applying, and the lock file, token and state checks to do this week.",
  date: "2026-12-27",
  tags: ["Terraform", "Security", "CI/CD", "Checklist"],
  readingMinutes: 7,
  service: "infrastructure-as-code",
  cta: "Not sure what your Terraform pipeline would let a stolen token do? I can go through the lock files, tokens, roles and state with you, and fix what I find.",
  summary:
    "HashiCorp says its December 2026 breach didn't touch its signing keys or published releases, and it found no sign that customer data was taken from its platform. Two things still need you. HCP Terraform came back with auto-apply switched off everywhere, and some customers' API tokens were misused. Commit your lock file, replace old tokens, and keep a copy of your state.",
  faqs: [
    {
      q: "Why did HCP Terraform stop applying my runs automatically?",
      a: "HashiCorp turned auto-apply off on every run and workspace when it brought the service back on December 15, 2026. It doesn't come back by itself. You have to turn it on again for each workspace, which is a good moment to decide which ones should have it.",
    },
    {
      q: "Do I need to reinstall Terraform or my providers after the HashiCorp breach?",
      a: "HashiCorp checked its published releases and says they are authentic, so it doesn't ask you to reinstall. Keep the versions and checksums in your lock file, and don't run an upgrade in the pipeline without someone reading the change.",
    },
  ],
};

export const headings: Heading[] = [
  { id: "what-happened", title: "What happened, in dates" },
  { id: "auto-apply", title: "Your workspaces stopped applying" },
  { id: "lock-file", title: "Is your lock file doing its job?" },
  { id: "tokens", title: "Replace the tokens nobody remembers" },
  { id: "roles", title: "Take the AWS keys out of the workspace" },
  { id: "logs", title: "Read the audit log" },
  { id: "state-copy", title: "Could you work without HCP Terraform for six days?" },
  { id: "order", title: "If you only have an hour" },
];

const lockCheck = `
git ls-files '*.terraform.lock.hcl'             # one per root module?
git check-ignore -v .terraform.lock.hcl          # prints a rule if git ignores it
git grep -nE 'init.*-upgrade' -- '*.yml' '*.yaml' '*.sh' Makefile
`;

const ciInit = `
terraform init -input=false -lockfile=readonly
`;

const platforms = `
terraform providers lock -platform=linux_amd64 -platform=darwin_arm64
`;

const moduleRef = `
module "vpc" {
  source  = "terraform-aws-modules/vpc/aws"
  version = "6.5.1"     # exact. "~> 6.0" can change under you
}
`;

const trust = `
"Condition": {
  "StringEquals": {
    "app.terraform.io:aud": "aws.workload.identity",
    "app.terraform.io:sub": "organization:acme:project:web:workspace:web-prod:run_phase:apply"
  }
}
`;

const pull = `
terraform state pull > "web-prod-$(date +%F).tfstate"
`;

export default function Article() {
  return (
    <Prose>
      <p>
        Somebody merges a Terraform change, the plan looks right, and then nothing happens. The run sits there waiting for a person to press
        Confirm. It never did that before.
      </p>
      <p>
        If you use HCP Terraform, that&rsquo;s probably how you noticed. HashiCorp had a break-in this month, took the service down for most of a week, and
        brought it back with a few things changed. If you only use the terraform command on your own machines, you may not have noticed at
        all. Both kinds of team have something to check.
      </p>

      <H2 id="what-happened">What happened, in dates</H2>
      <p>
        The short version comes from{" "}
        <A href="https://discuss.hashicorp.com/t/hcsec-2026-64-security-update-regarding-hashicorp-ci-systems-updated-december-17-2026/78844">
          HashiCorp&rsquo;s own bulletin
        </A>
        , which it updated several times:
      </p>
      <DataTable
        caption="The December 2026 incident"
        head={["Date", "What happened"]}
        rows={[
          ["December 5", "Two HashiCorp bot accounts pushed workflows that steal secrets into 12 of its GitHub repositories, among them Vault, Packer and the AWS, Google and Azure providers"],
          ["December 7", "HashiCorp published the first bulletin"],
          ["December 9", "HCP Terraform was taken offline"],
          ["December 15", "HCP Terraform came back at 05:33 UTC, with auto-apply off for everyone"],
          ["December 17", "HashiCorp called the investigation complete"],
        ]}
      />
      <p>
        The part everybody worried about was a poisoned Terraform release or provider. HashiCorp says that didn&rsquo;t happen. It found no evidence that
        the signing keys left, nothing was signed without permission between December 4 and 12, and it checked the published releases against
        what it built. It also found no evidence that customer data was read by breaking into the platform.
      </p>
      <p>
        There&rsquo;s one sentence to read twice, though. For a small number of organizations, HashiCorp saw possible misuse of the
        customer&rsquo;s own API tokens, inside whatever those tokens were allowed to do. It says it contacted them. The rest of
        this article is mostly about making that sentence boring for you.
      </p>

      <H2 id="auto-apply">Your workspaces stopped applying</H2>
      <p>
        Auto-apply is off on every workspace until you turn it on, under the workspace&rsquo;s general settings. Before you go and click through all of
        them, think about which ones deserve it.
      </p>
      <p>
        I&rsquo;d turn it on for development and leave production waiting for a person. With auto-apply on, anyone who holds a token that can
        start a run can change your infrastructure. With it off, they also need somebody to press the button.
      </p>
      <p>
        Watch out if you manage workspaces with the <code>tfe</code> provider. Your code probably still says{" "}
        <code>auto_apply = true</code>. The next plan will show that as drift, and if you approve it without reading, it switches everything back on at
        once.
      </p>

      <H2 id="lock-file">Is your lock file doing its job?</H2>
      <p>
        This time the releases were clean. If they hadn&rsquo;t been, the thing between you and a bad provider would have been{" "}
        <code>.terraform.lock.hcl</code>. It holds the exact version of each provider and its checksums. If the package behind that version
        changes, <code>terraform init</code> refuses to install it.
      </p>
      <p>That only helps if the file is in git and the pipeline respects it. Three commands tell you:</p>
      <CodeBlock lang="bash" code={lockCheck} />
      <p>
        The second one catches more people than you&rsquo;d think. Somebody adds <code>.terraform*</code> to the gitignore to hide the plugin folder,
        and the lock file goes with it. Then each pipeline run picks the newest provider your version rules allow, a few minutes
        after it&rsquo;s published if you&rsquo;re unlucky.
      </p>
      <p>In CI, run init so that it can read the file but not change it:</p>
      <CodeBlock lang="bash" code={ciInit} />
      <p>
        Now a missing or different checksum fails the job, and a person has to look. It will probably fail on the first day, because the file was made
        on a Mac and the runner is Linux. Add both platforms once and commit the result:
      </p>
      <CodeBlock lang="bash" code={platforms} />
      <p>
        Two gaps remain. The lock file trusts whatever it sees the first time, so the pull request that adds or upgrades a provider is the one to read
        slowly. And{" "}
        <A href="https://developer.hashicorp.com/terraform/language/files/dependency-lock">it only covers providers</A>. Modules aren&rsquo;t in
        it at all, so give those an exact version, or a commit if they come from git:
      </p>
      <CodeBlock lang="hcl" code={moduleRef} />
      <p>
        It&rsquo;s the same idea as <A href="/blog/github-actions-pin-commit-sha">pinning your GitHub Actions to a commit</A>, and it exists for the
        same reason. This break-in started with workflows pushed to a repository.
      </p>

      <H2 id="tokens">Replace the tokens nobody remembers</H2>
      <p>
        HCP Terraform has tokens for people, teams and the whole organization. Go through all three lists. For each one, somebody should be able to
        say what uses it. If nobody can, delete it and see who complains. During working hours, please.
      </p>
      <p>
        For the ones you keep, make a new token with an end date, put it where it&rsquo;s used, then delete the old one. Prefer a team token that can
        reach one project over a personal one, since a personal token can do everything its owner can. The usual hiding places are CI secrets, a{" "}
        <code>credentials.tfrc.json</code> on a build machine, and somebody&rsquo;s old laptop.
      </p>
      <p>
        The stealing in this attack happened inside CI, so check there first. GitHub hides a secret in the log only when it appears exactly as
        you saved it. An encoded copy{" "}
        <A href="/blog/github-actions-secrets-in-logs">goes straight through</A>.
      </p>

      <H2 id="roles">Take the AWS keys out of the workspace</H2>
      <p>
        Many workspaces still have an <code>AWS_ACCESS_KEY_ID</code> variable that somebody pasted in two years ago. It&rsquo;s marked sensitive, so
        you can&rsquo;t read it in the UI. A run can.
      </p>
      <p>
        HCP Terraform can ask AWS for short-lived credentials for each run instead. You add it to AWS as an identity provider, create a role, and set{" "}
        <code>TFC_AWS_PROVIDER_AUTH=true</code> and <code>TFC_AWS_RUN_ROLE_ARN</code> on the workspace. The part to get right is the condition on
        the role:
      </p>
      <CodeBlock lang="json" title="Trust policy, for the apply role" code={trust} />
      <p>
        Always name your organization in there. HashiCorp&rsquo;s{" "}
        <A href="https://developer.hashicorp.com/terraform/cloud-docs/dynamic-provider-credentials/aws-configuration">setup page</A> warns
        about it too: without that check, somebody else&rsquo;s organization could get into your account. Use a second role that can only read for the
        plan phase, with <code>TFC_AWS_PLAN_ROLE_ARN</code>. Then a pull request that runs a plan can&rsquo;t change anything.
      </p>
      <p>Delete the old access key afterwards. This is the step people forget, and the key keeps working until you do.</p>

      <H2 id="logs">Read the audit log</H2>
      <p>
        On the Standard and Premium plans, HashiCorp stretched the audit log so that it goes back to November 26. That ends on December 28, and
        then it&rsquo;s 14 days again. If you&rsquo;re reading this in time, export it through the audit trails API today, even if you only look at it next
        week. Afterwards you&rsquo;ll have the last two weeks and whatever you had already shipped elsewhere.
      </p>
      <p>Look for token use at odd hours, runs nobody started, new tokens, and workspaces whose variables changed. For the AWS side, look in CloudTrail for the keys that sat in your workspaces.</p>

      <H2 id="state-copy">Could you work without HCP Terraform for six days?</H2>
      <p>
        That&rsquo;s how long it was gone. If your state lived there, you couldn&rsquo;t plan or apply, and you couldn&rsquo;t move to another
        backend either, because moving needs the state.
      </p>
      <p>A copy fixes most of that. For each workspace, on a schedule:</p>
      <CodeBlock lang="bash" code={pull} />
      <p>
        Treat that file like a password, because state holds database passwords and private keys in plain text. Put it in an encrypted bucket that few
        people can open, with versioning on. If the service goes away again, you can point the code at{" "}
        <A href="/blog/terraform-remote-state-s3-locking">an S3 backend</A> and push the newest copy into it. Try that once on a small
        workspace, so that the first attempt isn&rsquo;t during an outage. And make sure nobody applies from two places when the service comes back.
      </p>

      <H2 id="order">If you only have an hour</H2>
      <ol>
        <li>Save the audit log, if it&rsquo;s still there.</li>
        <li>Delete the tokens nobody can explain, and replace the rest.</li>
        <li>Check that the lock file is in git, and add <code>-lockfile=readonly</code> in CI.</li>
        <li>Turn auto-apply back on for development only.</li>
        <li>Take one copy of every production state.</li>
      </ol>
      <p>
        The AWS roles take longer than an hour, so put them on next week&rsquo;s list. They&rsquo;re also the change that would have mattered most
        if one of the misused tokens had been yours.
      </p>
    </Prose>
  );
}
