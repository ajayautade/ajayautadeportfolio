import type { Metadata } from "next";
import Link from "next/link";
import ToolShell from "@/components/tools/ToolShell";
import CronExplainer from "@/components/tools/CronExplainer";
import { site } from "@/lib/site";
import type { Faq } from "@/lib/faq";

const title = "Cron Expression Explainer, with Next Run Times";
const description =
  "Free cron explainer: paste an expression or a whole crontab line to read it in plain English and see the next runs. Cron, AWS EventBridge, Quartz and Spring.";
const path = "/tools/cron-expression-explainer";

const faqs: Faq[] = [
  {
    q: "How do I run a cron job every 5 minutes?",
    a: "Use */5 * * * * in a crontab, a Kubernetes CronJob or a GitHub Actions schedule. In AWS EventBridge it is rate(5 minutes), or cron(0/5 * * * ? *) to stay on the clock at 0, 5, 10 and so on.",
  },
  {
    q: "Can I paste a whole crontab line?",
    a: "Yes. The command, the user column of /etc/crontab and a CRON_TZ= prefix are separated from the schedule. A line such as cron: \"0 2 * * *\" from a workflow or a CronJob works too.",
  },
  {
    q: "Why did my cron job not run at the time I expected?",
    a: "The usual reason is the clock: most servers and CI schedulers run on UTC. After that, check whether both day fields are set, because cron then runs when either one matches, and whether the command has an unescaped %, which ends it early.",
  },
];

export const metadata: Metadata = {
  title,
  description,
  alternates: { canonical: path },
  openGraph: { title: `${title} | ${site.name}`, description, url: path },
};

export default function CronPage() {
  return (
    <ToolShell
      slug="cron-expression-explainer"
      lead="Paste a cron expression (standard, EventBridge, Quartz or Spring) or a whole crontab line to read it in plain English, convert it, and see when it will next run."
      description={description}
      faqs={faqs}
      notesHeading="Cron syntax, briefly"
      notes={[
        {
          title: "The five fields",
          body: (
            <>
              In order: minute (0–59), hour (0–23), day of month (1–31), month (1–12 or <code>jan</code>–
              <code>dec</code>), and day of week (0–7 or <code>sun</code>–<code>sat</code>, where both 0 and 7 mean
              Sunday).
            </>
          ),
        },
        {
          title: "The four operators",
          body: (
            <>
              <code>*</code> matches every value. <code>,</code> makes a list (<code>1,15</code>). <code>-</code>{" "}
              makes a range (<code>9-17</code>). <code>/</code> sets a step (<code>*/15</code> is every 15th value
              starting from the lowest). A step that does not divide the range restarts unevenly:{" "}
              <code>*/7</code> in the minute field runs at 0, 7 … 56 and then at 0 again, four minutes later.
            </>
          ),
        },
        {
          title: "The day-of-month and day-of-week trap",
          body: (
            <>
              When both day fields are restricted, standard cron runs the job if <em>either</em> matches.{" "}
              <code>0 0 13 * 5</code> is not &ldquo;Friday the 13th&rdquo;; it is every 13th <em>and</em> every
              Friday. The exception: in Vixie cron and cronie, if either day field starts with <code>*</code>{" "}
              (such as <code>*/2</code>), both have to match.
            </>
          ),
        },
        {
          title: "AWS EventBridge cron and rate expressions",
          body: (
            <>
              EventBridge uses six fields, <code>cron(minutes hours day-of-month month day-of-week year)</code>, with
              day of week 1–7 for Sunday to Saturday. You cannot set both day fields: one must be <code>?</code>, as in{" "}
              <code>cron(0 18 ? * MON-FRI *)</code>. <code>rate(5 minutes)</code> runs at a fixed interval counted from
              when the schedule starts. Expressions run in UTC unless you give EventBridge Scheduler a time zone.
            </>
          ),
        },
        {
          title: "Quartz and Spring",
          body: (
            <>
              Both put seconds first: <code>0 15 10 ? * 6L</code> is 10:15 on the last Friday of the month. Quartz
              takes an optional seventh field for the year, numbers the days of the week 1–7 from Sunday and needs{" "}
              <code>?</code> in one day field. Spring&rsquo;s <code>@Scheduled</code> has exactly six fields and numbers
              the days 0–7 like standard cron, with 0 and 7 both Sunday, so <code>2</code> is Monday in Quartz and
              Tuesday in Spring.
            </>
          ),
        },
        {
          title: "L, W and #",
          body: (
            <>
              Quartz, Spring and EventBridge add <code>L</code> for last (<code>L</code> is the last day of the month,{" "}
              <code>6L</code> the last Friday in Quartz), <code>W</code> for the nearest weekday (<code>15W</code>) and{" "}
              <code>#</code> for the nth weekday (<code>6#3</code>, the third Friday in Quartz). Standard five-field
              cron has none of them.
            </>
          ),
        },
        {
          title: "Time zones and daylight saving",
          body: (
            <>
              Pick the zone the scheduler reads the expression in. When the clocks change, schedulers differ: Vixie
              cron and cronie run a fixed-time job from the skipped hour just after the change and do not repeat it in
              the repeated hour; EventBridge Scheduler skips a time that does not exist and runs a repeated time once,
              at the second occurrence. The next-run list follows the rule for the format.
            </>
          ),
        },
        {
          title: "A cron job worth having",
          body: (
            <>
              <code>0 2 * * *</code> is the schedule in my{" "}
              <Link href="/blog/mysql-backup-to-s3-bash-cron">MySQL backup to S3 article</Link>, including the two
              things cron gets wrong by default: the PATH and where the output goes.
            </>
          ),
        },
      ]}
    >
      <CronExplainer />
    </ToolShell>
  );
}
