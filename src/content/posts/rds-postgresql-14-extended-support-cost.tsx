// Checked on 25 December 2026 against the RDS for PostgreSQL release calendar, the RDS Extended Support pages, the RDS
// for PostgreSQL pricing page (US East, Ohio), the major version upgrade guide and the blue/green limitations page.
// The SQL was run on PostgreSQL 16 with a forgotten prepared transaction and a regconfig column planted for it to find.
// The --query filter was run against sample output. No AWS command was run against a real account.
import type { PostMeta } from "@/lib/posts";
import CodeBlock from "@/components/site/CodeBlock";
import { A, DataTable, H2, Prose, type Heading } from "@/components/blog/Prose";

export const meta: PostMeta = {
  slug: "rds-postgresql-14-extended-support-cost",
  title: "PostgreSQL 14 on RDS: from March, the late fee can cost more than the database",
  seoTitle: "RDS PostgreSQL 14 end of support: cost and upgrade",
  description:
    "RDS standard support for PostgreSQL 14 ends February 28, 2027. What Extended Support costs per month, the default that enrols you, and how to upgrade.",
  date: "2026-12-25",
  tags: ["AWS", "PostgreSQL", "Cost"],
  readingMinutes: 7,
  service: "cloud-optimization-reliability",
  cta: "Still on PostgreSQL 13 or 14 and not sure what an upgrade would break? I can run it on a restored copy first and give you a plan with real timings.",
  summary:
    "RDS standard support for PostgreSQL 14 ends on February 28, 2027. From March 1, anything still on it moves to Extended Support by default and is charged $0.10 per vCPU-hour in US East (Ohio), about $146 a month for a 2 vCPU instance and double that with Multi-AZ. You can upgrade straight from 14 to 18.",
  faqs: [
    {
      q: "Will AWS upgrade my PostgreSQL 14 database automatically?",
      a: "Not with the default setting. The instance stays on version 14 and Extended Support charges begin. Only instances where Extended Support has been disabled are scheduled for a forced major upgrade, and if that fails its checks, RDS turns Extended Support back on and bills you.",
    },
    {
      q: "Can I upgrade RDS from PostgreSQL 14 directly to 18?",
      a: "Yes, from recent 14 minor versions. The upgrade guide lists 14.24 to 18.6, for example. Ask RDS which targets your exact minor version allows, because an old minor may need a step first.",
    },
    {
      q: "Is PostgreSQL 13 already being charged on RDS?",
      a: "Yes. Extended Support charges for version 13 started on March 1, 2026. Version 12 is worse off: it enters its third year on March 1, 2027, when the rate in US East (Ohio) goes from $0.10 to $0.20 per vCPU-hour.",
    },
  ],
};

export const headings: Heading[] = [
  { id: "the-bill", title: "The bill" },
  { id: "opt-out", title: "Opting out is a trap for the unprepared" },
  { id: "pre-checks", title: "Six queries before you plan anything" },
  { id: "which-version", title: "15, 16, 17 or 18?" },
  { id: "in-place-or-blue-green", title: "In place, or blue/green" },
  { id: "after", title: "The hour after the upgrade" },
];

const list = `
aws rds describe-db-instances \\
  --query "DBInstances[?Engine=='postgres' && starts_with(EngineVersion,'14.')].[DBInstanceIdentifier,EngineVersion,DBInstanceClass,MultiAZ,EngineLifecycleSupport]" \\
  --output table
`;

const targets = `
aws rds describe-db-engine-versions --engine postgres --engine-version 14.24 \\
  --query "DBEngineVersions[*].ValidUpgradeTarget[*].{EngineVersion:EngineVersion}" --output text
`;

const checks = `
-- 1. Forgotten two-phase transactions. Any row here stops the upgrade.
SELECT gid, prepared, owner, database FROM pg_prepared_xacts;

-- 2. Logical replication slots (Debezium, DMS, Fivetran and friends).
SELECT slot_name, plugin, active FROM pg_replication_slots WHERE slot_type = 'logical';

-- 3. Databases left half-dropped.
SELECT datname FROM pg_database WHERE datconnlimit = -2;

-- 4. Large objects. Millions of them need a lot of memory.
SELECT count(*) FROM pg_largeobject_metadata;

-- 5. Extensions, to compare with the target version's list.
SELECT extname, extversion FROM pg_extension ORDER BY 1;

-- 6. Column types that can't be carried across. Run it in every database.
SELECT n.nspname, c.relname, a.attname, format_type(a.atttypid, a.atttypmod) AS type
FROM pg_attribute a
JOIN pg_class c ON c.oid = a.attrelid
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE NOT a.attisdropped
  AND a.atttypid IN ('regproc'::regtype, 'regprocedure'::regtype, 'regoper'::regtype,
                     'regoperator'::regtype, 'regconfig'::regtype, 'regdictionary'::regtype,
                     'aclitem'::regtype, 'aclitem[]'::regtype)
  AND n.nspname NOT IN ('pg_catalog', 'information_schema');
`;

const found = `
 nspname | relname | attname |   type
---------+---------+---------+-----------
 public  | docs    | cfg     | regconfig
`;

const rehearse = `
aws rds restore-db-instance-from-db-snapshot \\
  --db-snapshot-identifier app-before-pg18 \\
  --db-instance-identifier app-pg18-rehearsal

aws rds modify-db-instance \\
  --db-instance-identifier app-pg18-rehearsal \\
  --engine-version 18.6 \\
  --db-parameter-group-name app-pg18 \\
  --allow-major-version-upgrade \\
  --apply-immediately
`;

const after = `
ANALYZE VERBOSE;

SELECT name, installed_version, default_version
FROM pg_available_extensions
WHERE installed_version IS DISTINCT FROM default_version AND installed_version IS NOT NULL;

ALTER EXTENSION pg_stat_statements UPDATE;
`;

export default function Article() {
  return (
    <Prose>
      <p>
        A <code>db.t4g.medium</code> running PostgreSQL costs about $47 a month on demand in Ohio. If it&rsquo;s still on version
        14 on March 1, 2027, AWS adds $146 a month to it.
      </p>
      <p>
        RDS Extended Support is priced by vCPU, whatever the instance itself costs, so it lands hardest on the small
        databases that everybody forgot about. The big production one has an owner who reads the emails. The staging copy
        doesn&rsquo;t.
      </p>

      <H2 id="the-bill">The bill</H2>
      <p>
        The PostgreSQL project itself stopped releasing fixes for 14 on November 12, 2026. RDS keeps it on standard support until
        February 28, 2027. After that you pay $0.10 per vCPU-hour for two years and $0.20 in the third, until support ends for
        good on February 28, 2030. Those are the Ohio prices; other regions differ. The standby in a Multi-AZ pair counts too.
      </p>
      <DataTable
        caption="Extended Support fee per month at 730 hours, US East (Ohio), on top of the instance price"
        head={["Instance", "Years 1 and 2", "Year 3"]}
        rows={[
          ["2 vCPU, single", "$146", "$292"],
          ["2 vCPU, Multi-AZ", "$292", "$584"],
          ["8 vCPU, single", "$584", "$1,168"],
          ["8 vCPU, Multi-AZ", "$1,168", "$2,336"],
        ]}
      />
      <p>See what you have. This prints one region, so loop over the ones you use:</p>
      <CodeBlock lang="bash" code={list} />
      <p>
        Check 13 while you&rsquo;re there. It has been charged since March 1, 2026, and version 12 moves to the $0.20 rate on the
        same day that 14 starts paying.
      </p>

      <H2 id="opt-out">Opting out is a trap for the unprepared</H2>
      <p>
        The last column of that command is the setting that decides what happens. The default is{" "}
        <code>open-source-rds-extended-support</code>, and it means: no downtime, no upgrade, start billing. You were enrolled
        when the instance was created, whether or not anyone noticed the option.
      </p>
      <p>
        You can switch it to <code>open-source-rds-extended-support-disabled</code>, and that sounds like the way to avoid the charge.
        Read what it does first. Once standard support ends, RDS schedules a major version upgrade for
        you, and that can start straight away. So you get the same upgrade, the same downtime and the same risk of a broken
        extension, at a moment you didn&rsquo;t pick. If the pre-check fails, RDS rolls back, flips the setting to enabled and
        charges you anyway.
      </p>
      <p>
        It&rsquo;s a reasonable setting for a database nobody would miss for an hour. For anything else, a month or two of the fee
        is cheaper than a surprise. Snapshots matter here too: restoring an old one in 2028 brings back a version 14 instance, and
        the fee with it.
      </p>

      <H2 id="pre-checks">Six queries before you plan anything</H2>
      <p>
        RDS runs its own checks before it upgrades and stops if it doesn&rsquo;t like what it finds. By then you&rsquo;re in the
        maintenance window. These take a minute and can run today, against production, read-only:
      </p>
      <CodeBlock lang="sql" title="pre-upgrade.sql" code={checks} />
      <p>
        The first and the last are the ones people don&rsquo;t expect. A prepared transaction can sit there for months after some
        job died halfway, holding locks and <A href="/blog/postgresql-19-repack-concurrently">blocking vacuum</A> the whole time. And <code>regconfig</code> looks harmless; it turns
        up when somebody stores the text search language per row:
      </p>
      <CodeBlock lang="text" code={found} />
      <p>
        <code>ALTER TABLE docs ALTER COLUMN cfg TYPE text USING cfg::text</code> gets rid of it. It rewrites the table under a
        lock, so do it on a quiet evening well before the upgrade, and look for generated columns or indexes that use it.
        The <code>aclitem</code> types only matter if you&rsquo;re going to 16 or later.
      </p>
      <p>
        Logical slots have to be dropped before an in-place upgrade from 14, which means your change data capture tool needs a
        fresh start afterwards. Talk to whoever owns the warehouse before you pick a date.
      </p>

      <H2 id="which-version">15, 16, 17 or 18?</H2>
      <p>
        Not 15. Its standard support on RDS ends on February 29, 2028, so you&rsquo;d be doing all this again in a year. The
        others end on the last day of February in 2029, 2030 and 2031.
      </p>
      <p>
        I&rsquo;d go to 18 unless an extension or a driver holds you back. It buys the most time, and there&rsquo;s a practical
        reason as well: from 18, most planner statistics survive the upgrade. With 17 and older, the database comes back with
        none, and every query plan is a guess until <code>ANALYZE</code> has finished. On a big database that&rsquo;s a slow first
        hour with users watching.
      </p>
      <p>The jump from 14 is direct. Ask RDS what your minor version can reach:</p>
      <CodeBlock lang="bash" code={targets} />

      <H2 id="in-place-or-blue-green">In place, or blue/green</H2>
      <p>
        In place is one command and some downtime. How much depends on your data, which is why you rehearse it on a restored
        snapshot and write the time down. You need a parameter group for the new family first, because the old one won&rsquo;t
        attach. Delete the copy the same day.
      </p>
      <CodeBlock lang="bash" title="A rehearsal, never the real one first" code={rehearse} />
      <p>
        If the rehearsal says forty minutes and you can live with that at 3 a.m., stop there and do it in place. It has the fewest moving parts.
      </p>
      <p>
        Blue/green gets the switch down to a short pause by keeping a second copy in sync with logical replication. It asks more
        of you while it runs. No schema changes at all: a stray <code>CREATE TABLE</code> or even a <code>GRANT</code> puts the
        green side into a degraded state, and you start over. Tables without a primary key can&rsquo;t take updates or deletes
        unless you set a replica identity. New large objects don&rsquo;t copy across. It also doesn&rsquo;t work with a master
        password managed by Secrets Manager, which catches a lot of newer setups. So freeze your migrations for the duration, and
        that includes the ones your framework runs on deploy.
      </p>
      <p>
        One more thing to know before you delete the old side. The new database&rsquo;s point-in-time recovery starts when the green
        copy was created. To go back to last Tuesday, you need the old instance, so keep it as long as your recovery policy says.
      </p>

      <H2 id="after">The hour after the upgrade</H2>
      <CodeBlock lang="sql" code={after} />
      <p>
        Extensions keep their old version until you update them, one <code>ALTER EXTENSION</code> each. Run <code>ANALYZE</code>{" "}
        even on 18, since not everything is carried over. Then compare your slowest queries with last week&rsquo;s; if one plan
        went bad, you want to be the one who finds it.
      </p>
      <p>
        And if you can&rsquo;t make it by the end of February, pay the fee for a month and do it properly in March. $146 is less
        than the cost of a rushed upgrade. Just put the date in the calendar, because the fee is easy to stop seeing. While
        you&rsquo;re reading the bill, <A href="/blog/aws-idle-resources-cost">a few idle resources</A> are probably on the same page.
      </p>
    </Prose>
  );
}
