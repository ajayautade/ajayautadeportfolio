// Checked on 26 December 2026 against GitHub's changelog posts of 8 December 2026 (alerts pause on inactive repositories),
// the REST API description for /vulnerability-alerts, the Dependabot security updates page and the note on scheduled
// workflows in the events reference. The jq filter was run on sample data and the fields and flags checked in gh 2.89.
// The loop that calls the API was only tested with a stand-in for gh, and no alert was switched off or on.
import type { PostMeta } from "@/lib/posts";
import CodeBlock from "@/components/site/CodeBlock";
import { A, H2, Prose, type Heading } from "@/components/blog/Prose";

export const meta: PostMeta = {
  slug: "dependabot-alerts-paused-inactive-repositories",
  title: "Dependabot has stopped watching the repositories you forgot about",
  seoTitle: "Dependabot alerts paused on inactive repositories",
  description:
    "GitHub now turns off Dependabot alerts on repositories with no push for a year. How to list the ones affected, which to turn back on, and how to keep them on.",
  date: "2026-12-26",
  tags: ["Security", "CI/CD"],
  readingMinutes: 5,
  service: "ci-cd-automation",
  cta: "Have services running from repositories nobody has opened in a year? I can match what is deployed to where it came from and put the forgotten ones back under watch.",
  summary:
    "Since December 8, 2026, GitHub turns off Dependabot alerts on most repositories with no activity for a year. Existing alerts are archived, not deleted. Any push turns them back on, and so does the repository's settings page. To stop it happening again, enforce a security configuration that includes Dependabot alerts.",
};

export const headings: Heading[] = [
  { id: "what-changed", title: "What changed on December 8" },
  { id: "quiet-is-not-dead", title: "Quiet doesn't mean switched off" },
  { id: "find-them", title: "List the ones it applies to" },
  { id: "sort-them", title: "Three piles" },
  { id: "keep-it-on", title: "Making it stick" },
];

const list = `
gh repo list YOUR-ORG --no-archived --limit 1000 --json nameWithOwner,pushedAt --jq '
  map(select(.pushedAt != null)) | sort_by(.pushedAt) | .[]
  | ((now - (.pushedAt | fromdateiso8601)) / 86400 | floor) as $days
  | select($days > 300)
  | "\\($days)\\t\\(.nameWithOwner)"' > quiet.txt
`;

const listed = `
1019    acme/legacy-login
571     acme/invoice-pdf
330     acme/warehouse-sync
`;

const status = `
while read -r days repo; do
  if gh api "repos/$repo/vulnerability-alerts" --silent 2>/dev/null
  then echo "on    $days days  $repo"
  else echo "OFF?  $days days  $repo"
  fi
done < quiet.txt
`;

const enable = `
gh api -X PUT repos/acme/invoice-pdf/vulnerability-alerts
`;

export default function Article() {
  return (
    <Prose>
      <p>
        Most companies have a repository like this. A small service, written by someone who left, that turns orders into
        PDFs. It has worked since the day it went live, so nobody has touched it in two years. It&rsquo;s running right now.
      </p>
      <p>
        Until this month, GitHub would at least have emailed somebody when a hole turned up in one of its libraries. For that
        repository, it has now stopped.
      </p>

      <H2 id="what-changed">What changed on December 8</H2>
      <p>
        GitHub{" "}
        <A href="https://github.blog/changelog/2026-12-08-dependabot-alerts-on-inactive-repos-on-github-com-move-to-cold-storage-ga/">
          turns off Dependabot alerts
        </A>{" "}
        on most repositories that have seen no activity for a year. It applies to every plan on github.com. Alerts that were
        already open are archived, and they come back when alerts are switched on again.
      </p>
      <p>
        Activity means a push to any branch or tag, creating the repository, or turning alerts on. Reading it, deploying from
        it, commenting on an issue: none of those are on GitHub&rsquo;s list.
      </p>
      <p>
        The pull requests go too. Dependabot&rsquo;s security updates are only available where alerts are enabled, so a paused
        repository doesn&rsquo;t get the automatic fix either.
      </p>
      <p>
        I don&rsquo;t think it&rsquo;s a bad decision. GitHub is full of abandoned experiments producing alerts that nobody was ever
        going to read. But GitHub can only see pushes. It has no idea which of the quiet ones is taking your orders.
      </p>

      <H2 id="quiet-is-not-dead">Quiet doesn&rsquo;t mean switched off</H2>
      <p>
        The unsettling part is that this looks like good news. The alert count goes down. A dashboard that adds up open
        alerts gets greener without anybody fixing anything. If your December number is better than November&rsquo;s, find out why
        before you put it on a slide.
      </p>
      <p>
        And old code is where the findings are. A dependency list that hasn&rsquo;t moved in two years has had two years of
        advisories published against it.
      </p>

      <H2 id="find-them">List the ones it applies to</H2>
      <p>This lists everything without a push in the last 300 days, so you also see what is about to cross the line:</p>
      <CodeBlock lang="bash" code={list} />
      <CodeBlock lang="text" title="quiet.txt" code={listed} />
      <p>Then ask GitHub about each one:</p>
      <CodeBlock lang="bash" code={status} />
      <p>
        The question mark is there for a reason. GitHub answers &ldquo;not found&rdquo; when alerts are off, and you also land
        in that branch when your token isn&rsquo;t allowed to ask. You need admin read access to the repository. If every single line says{" "}
        <code>OFF?</code>, suspect the token first.
      </p>
      <p>
        Someone may also have switched alerts off by hand years ago. The list can&rsquo;t tell you which it was, and it makes no
        difference to what you do next.
      </p>

      <H2 id="sort-them">Three piles</H2>
      <p>
        Go through it with whoever has been around longest. The only question is whether something built from this is
        running somewhere. A container, a Lambda function, a cron job on a server, a package that another project installs.
      </p>
      <p>
        <strong>Running.</strong> Turn alerts back on, today:
      </p>
      <CodeBlock lang="bash" code={enable} />
      <p>
        The archived alerts return after a short while and the year starts again. Expect a pile of them. Start with whatever is
        reachable from the internet, and don&rsquo;t try to get to zero in one sitting on code nobody remembers.
      </p>
      <p>
        <strong>Dead.</strong> Archive the repository. It becomes read-only, everybody can see that it&rsquo;s finished, and it
        never shows up in this list again. Check first that nothing still builds from it.
      </p>
      <p>
        <strong>Nobody knows.</strong> Treat it as running. Look for its image name in the cluster and its name in the
        cloud account&rsquo;s tags, and turn alerts on while you look. This is usually the longest pile, and working through it is
        worth more than the alerts are.
      </p>

      <H2 id="keep-it-on">Making it stick</H2>
      <p>
        Turning alerts on resets the clock and nothing more. In a year you&rsquo;re back here. GitHub leaves alone any repository
        with an <em>enforced</em> security configuration that has Dependabot alerts enabled, so if you have an organization, make one,
        apply it to the repositories that matter and set it to enforced. Enterprises get the same protection when their policy doesn&rsquo;t let
        repository admins switch alerts on or off.
      </p>
      <p>
        You might be tempted to add a scheduled scan inside each quiet repository instead. In a public one, GitHub also
        disables scheduled workflows after 60 days without activity, so the thing you added to cover for a silent repository goes silent
        first. If you want a scan of your own, run it from one repository that people push to every week, and point it at the
        images you have deployed.
      </p>
      <p>
        That last idea is better than it sounds. Dependabot reads what is written in the repository. What&rsquo;s running is an
        image built on some Tuesday in 2024, with that day&rsquo;s base layer. Even a perfectly watched repository tells you nothing
        about it until someone rebuilds.
      </p>
      <p>
        So while you have the list open, rebuild one of the running ones. If the build still works, you&rsquo;ve learned that
        you could ship a fix in a hurry. If it doesn&rsquo;t, you&rsquo;d rather know now. For the public repositories on the list, the{" "}
        <A href="/tools/github-repository-checkup">repository checkup</A> shows what else has aged, and{" "}
        <A href="/blog/github-actions-pin-commit-sha">pinned actions</A> are worth a look too.
      </p>
    </Prose>
  );
}
