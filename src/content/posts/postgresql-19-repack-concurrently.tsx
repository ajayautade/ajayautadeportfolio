// Checked on 26 December 2026 against the PostgreSQL 19 release notes and documentation (REPACK, explicit locking, MVCC
// caveats, max_repack_replication_slots, wal_level, pg_stat_progress_repack) and the RDS for PostgreSQL release calendar.
// The sizes, the lock and the timeout come from a throwaway PostgreSQL 16.16 server with a 2 million row table, autovacuum
// off. The two queries were run there as well. REPACK itself was not run: that part is read from the documentation.
import type { PostMeta } from "@/lib/posts";
import CodeBlock from "@/components/site/CodeBlock";
import { A, DataTable, H2, Prose, type Heading } from "@/components/blog/Prose";

export const meta: PostMeta = {
  slug: "postgresql-19-repack-concurrently",
  title: "PostgreSQL 19 can shrink a bloated table while the app keeps using it",
  seoTitle: "PostgreSQL 19 REPACK CONCURRENTLY, and its limits",
  description:
    "PostgreSQL 19 adds REPACK, which gives disk space back without locking the table for the whole run. When it helps, when it refuses, and what to do before 19.",
  date: "2026-12-26",
  tags: ["PostgreSQL", "AWS", "Cost"],
  readingMinutes: 7,
  service: "cloud-optimization-reliability",
  cta: "Database growing faster than your data? I can find the bloat, work out what is safe to reclaim and do it without a long outage.",
  faqs: [
    {
      q: "What is the difference between REPACK and VACUUM FULL?",
      a: "Plain REPACK does the same job as VACUUM FULL and takes the same exclusive lock; the old commands stay for compatibility. The new part is the CONCURRENTLY option, which copies the table under a lighter lock and only blocks everybody for the final swap.",
    },
    {
      q: "Does REPACK CONCURRENTLY need wal_level set to logical?",
      a: "No, the default setting of replica is enough. PostgreSQL 19 raises the effective level by itself when a logical replication slot is created, and lowers it again when the last one is gone.",
    },
    {
      q: "Can I use REPACK on Amazon RDS?",
      a: "Not yet. RDS had no PostgreSQL 19 on December 26, 2026. Its release calendar promises a new major version within 30 days of the first minor release, which would be 19.1.",
    },
  ],
};

export const headings: Heading[] = [
  { id: "where-the-space-goes", title: "Where the space goes" },
  { id: "the-old-fix", title: "The old fix, and why people avoid it" },
  { id: "repack", title: "What 19 does differently" },
  { id: "refuses", title: "Tables it won't touch" },
  { id: "before-you-run-it", title: "Before you run it on something you care about" },
  { id: "not-on-19", title: "If you're not on 19" },
];

const vacuumed = `
postgres=# VACUUM (ANALYZE) orders;
postgres=# SELECT count(*) FROM orders;
 500000

postgres=# SELECT pg_size_pretty(pg_table_size('orders'));
 962 MB
`;

const locked = `
postgres=# SET lock_timeout = '300ms';
postgres=# SELECT * FROM orders WHERE id = 4;
ERROR:  canceling statement due to lock timeout
`;

const repack = `
REPACK (CONCURRENTLY, VERBOSE) orders;
`;

const bloat = `
CREATE EXTENSION IF NOT EXISTS pgstattuple;

SELECT approx_tuple_percent, approx_free_percent, pg_size_pretty(approx_free_space)
FROM pgstattuple_approx('orders');
`;

const bloatOut = `
 approx_tuple_percent | approx_free_percent | pg_size_pretty
----------------------+---------------------+----------------
   13.479467429756228 |   86.52053257024377 | 832 MB
`;

const refuses = `
SELECT c.oid::regclass AS table_name,
       c.relkind = 'p'        AS partitioned,
       c.relpersistence = 'u' AS unlogged,
       NOT EXISTS (SELECT 1 FROM pg_index i
                   WHERE i.indrelid = c.oid AND i.indisvalid
                     AND (i.indisprimary OR i.indisreplident)) AS no_key,
       EXISTS (SELECT 1 FROM pg_index i
               WHERE i.indrelid = c.oid AND NOT i.indisvalid) AS broken_index
FROM pg_class c
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE c.relkind IN ('r', 'p')
  AND n.nspname NOT IN ('pg_catalog', 'information_schema')
ORDER BY pg_table_size(c.oid) DESC;
`;

const progress = `
SELECT pid, relid::regclass, phase, heap_blks_scanned, heap_blks_total
FROM pg_stat_progress_repack;
`;

const longest = `
SELECT pid, now() - xact_start AS open_for, state, left(query, 60) AS query
FROM pg_stat_activity
WHERE xact_start IS NOT NULL
ORDER BY xact_start
LIMIT 5;
`;

export default function Article() {
  return (
    <Prose>
      <p>
        Delete three quarters of the rows in a PostgreSQL table and look at the disk. Nothing happened. Run{" "}
        <code>VACUUM</code>, look again, and still nothing. This surprises everybody once.
      </p>
      <p>
        Version 19, out since November 19, has a command that gives the space back without shutting the application out for
        the whole time. It&rsquo;s called <code>REPACK</code>, and it has more conditions than the announcement suggests.
      </p>

      <H2 id="where-the-space-goes">Where the space goes</H2>
      <p>
        An <code>UPDATE</code> in PostgreSQL writes a new copy of the row and leaves the old one behind. A{" "}
        <code>DELETE</code> only marks the row. <code>VACUUM</code> comes by later and makes those spots available again, for
        new rows in the same table. The file on disk stays as big as it ever was.
      </p>
      <p>
        To put numbers on it, take a table with two million orders, 474 MB. Update every row once, delete three out of four, vacuum:
      </p>
      <CodeBlock lang="text" code={vacuumed} />
      <p>
        Half a million rows in a file that could hold four million. For most tables this is fine, because tomorrow&rsquo;s
        rows fill the holes. It hurts after a one-off: a big cleanup, a migration that touched every row, a job that ran
        wild for a weekend. Then you keep <A href="/blog/aws-idle-resources-cost">paying for storage that holds nothing</A>, and every sequential scan reads through it.
        (On RDS the volume itself won&rsquo;t get smaller afterwards. What you win there is room to grow, faster scans and smaller
        restores.)
      </p>

      <H2 id="the-old-fix">The old fix, and why people avoid it</H2>
      <p>
        <code>VACUUM FULL</code> writes the live rows into a new file and throws the old one away. On that table it took 0.8
        seconds on a machine doing nothing else, and the result was good: 122 MB, with the index down from 86 MB to 11.
      </p>
      <p>While it runs, though, this is what a simple read gets:</p>
      <CodeBlock lang="text" code={locked} />
      <p>
        Without the timeout it doesn&rsquo;t fail, it waits. Every query on the table queues up behind the rewrite. For 0.8
        seconds no one notices. For a table of 400 GB it&rsquo;s an outage with a progress bar, so the table stays bloated and
        the disk gets bigger instead.
      </p>

      <H2 id="repack">What 19 does differently</H2>
      <CodeBlock lang="sql" code={repack} />
      <p>
        <code>REPACK</code> on its own is the new name for <code>VACUUM FULL</code> and <code>CLUSTER</code>, with the same
        heavy lock. If you type it without the option in brackets, you&rsquo;ve just run the old thing under a nicer name.
        I expect that to catch a few people.
      </p>
      <p>
        With <code>CONCURRENTLY</code>, the copy is made under a lock that allows reads and writes. Changes that arrive in
        the meantime are picked up through logical decoding, the same machinery replication uses, and applied to the copy. Only at the
        end does it ask for the exclusive lock, apply the last few changes and swap the files. You don&rsquo;t have to change{" "}
        <code>wal_level</code> for it. The server raises the level by itself for as long as it&rsquo;s needed.
      </p>
      <p>
        That last lock is short, but it still has to be granted. If some report has had a transaction open on the table
        since lunch, <code>REPACK</code> waits for it. And while it waits, new queries line up behind <em>it</em>. So check for old
        transactions first:
      </p>
      <CodeBlock lang="sql" code={longest} />

      <H2 id="refuses">Tables it won&rsquo;t touch</H2>
      <p>
        The concurrent form refuses partitioned tables (do the partitions one by one), unlogged tables, materialized views,
        and tables with no primary key or replica identity index. Both forms refuse a table with an invalid index, the kind a failed{" "}
        <code>CREATE INDEX CONCURRENTLY</code> leaves behind. This shows where you stand, largest first, and it runs on the version
        you have today:
      </p>
      <CodeBlock lang="sql" title="can-i-repack.sql" code={refuses} />
      <p>
        A <code>t</code> in any column is a problem to solve first. The missing key is worth fixing even if you never repack
        anything. Log and audit tables are the usual ones, and they tend to be the big ones too.
      </p>

      <H2 id="before-you-run-it">Before you run it on something you care about</H2>
      <p>Measure first. A big table isn&rsquo;t the same as a bloated one, and this is cheap to ask:</p>
      <CodeBlock lang="sql" code={bloat} />
      <CodeBlock lang="text" title="The orders table after the delete" code={bloatOut} />
      <p>
        At 86% free it&rsquo;s worth doing. At 20% I&rsquo;d leave it alone, since a busy table needs some slack and will be back at
        20% in a month.
      </p>
      <DataTable
        caption="What REPACK CONCURRENTLY needs and what it costs"
        head={["Check", "Why"]}
        rows={[
          ["Free disk", "Room for a full second copy of the table and all its indexes, plus the changes made meanwhile"],
          ["Other tables", "It counts as one long transaction, so vacuum can't clean up elsewhere until it's done"],
          ["Schema changes", "DDL on the table during the run can make it fail. Pause your migrations"],
          ["Very busy tables", "Past about 104 million changed rows during the run, it gives up"],
          ["Long snapshots", "A transaction that started earlier and reads the table afterwards can find it empty"],
        ]}
      />
      <p>
        The last row deserves a second look. A repeatable-read export that began before the swap, and gets to this table after
        it, sees no rows and no error. Don&rsquo;t run it while <code>pg_dump</code> is running.
      </p>
      <p>And the first is a trap for anyone doing this because the disk is full. You need space to save space. While it runs, you can follow it from another session:</p>
      <CodeBlock lang="sql" code={progress} />
      <p>
        Version 19 is five weeks old, and this is one of its bigger new parts. I&rsquo;d try it on a restored copy first, and
        I&rsquo;d let a minor release or two go by before pointing it at the table the business runs on.
      </p>

      <H2 id="not-on-19">If you&rsquo;re not on 19</H2>
      <p>
        Nearly everyone. On RDS you can&rsquo;t be: 18 is the newest version there today, and AWS says a new major arrives within
        30 days of the first minor release.
      </p>
      <p>
        The <A href="https://github.com/reorg/pg_repack">pg_repack</A> extension has done this job for years and RDS supports
        it. It uses triggers instead of logical decoding, wants a primary key or a unique index on columns that can&rsquo;t be null, and
        also needs room for a second copy. It comes in two halves, the extension in the database and a program you run from
        outside, and their versions have to match.
      </p>
      <p>
        Better still is not needing either. If you delete old rows on a schedule, partition the table by month and drop the
        oldest partition. The space comes back at once and there is nothing to repack. And let autovacuum work harder on
        the few tables that change a lot, before the holes pile up.
      </p>
      <p>
        Don&rsquo;t upgrade for this alone. But if you&rsquo;re on version 14, you have{" "}
        <A href="/blog/rds-postgresql-14-extended-support-cost">a better reason to move, with a date on it</A>. An in-place
        upgrade carries the bloat along, so it&rsquo;s also a good moment to look for it.
      </p>
    </Prose>
  );
}
