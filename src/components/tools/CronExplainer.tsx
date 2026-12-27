"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  convert,
  type CronFormat,
  dstRuleFor,
  FALLBACK_TIME_ZONES,
  FORMATS,
  type FormatChoice,
  formatLabel,
  isTimeZone,
  localTimeZone,
  nextRuns,
  parseSchedule,
  readCronLine,
  timeZones,
} from "@/lib/cron";
import { cleanText } from "@/lib/share";
import { trackEvent } from "@/lib/track";
import { Examples, FieldLabel, inputClass, Row } from "./fields";
import ResultActions, { useSharedHash } from "./ResultActions";

const SHARE_KEYS = ["cron", "clock", "fmt", "show"];

const EXAMPLES = [
  "0 2 * * *",
  "*/15 * * * *",
  "0 9-17 * * 1-5",
  "@hourly",
  "cron(0 18 ? * MON-FRI *)",
  "rate(5 minutes)",
  "0 0/15 * * * ?",
  "0 15 10 ? * 6L",
  "0 0 9 * * MON-FRI",
  "30 1 * * 0 /usr/local/bin/backup.sh",
];

const FORMAT_CHOICES: { id: FormatChoice; label: string }[] = [
  { id: "auto", label: "Detect automatically" },
  ...FORMATS.map((f) => ({ id: f.id, label: f.label })),
];

export default function CronExplainer() {
  const [input, setInput] = useState("0 2 * * *");
  const [choice, setChoice] = useState<FormatChoice>("auto");
  /** The clock the scheduler reads the expression against. */
  const [zone, setZone] = useState("UTC");
  /** An extra zone to show each run in; defaults to the visitor's own. */
  const [showZone, setShowZone] = useState<string | null>(null);
  // The clock, the visitor's zone and the zone list are read after mount, so the server-rendered HTML and the first
  // client render agree.
  const [now, setNow] = useState<Date | null>(null);
  const [localZone, setLocalZone] = useState("UTC");
  const [zones, setZones] = useState<string[]>(FALLBACK_TIME_ZONES);
  const used = useRef(false);

  useEffect(() => {
    const id = requestAnimationFrame(() => {
      setNow(new Date());
      setLocalZone(localTimeZone());
      setZones(timeZones());
    });
    return () => cancelAnimationFrame(id);
  }, []);

  const parsed = useMemo(() => parseSchedule(input, choice), [input, choice]);
  const displayZone = showZone ?? localZone;
  const runs = useMemo(
    () => (now && !("error" in parsed) && parsed.kind === "cron" ? nextRuns(parsed, now, 5, zone) : []),
    [parsed, now, zone],
  );
  const conversions = useMemo(
    () =>
      "error" in parsed || parsed.kind !== "cron"
        ? []
        : FORMATS.filter((f) => f.id !== parsed.format).map((f) => convert(parsed, f.id)),
    [parsed],
  );

  useSharedHash(SHARE_KEYS, (params) => {
    const fmt = params.get("fmt");
    const nextChoice: FormatChoice = FORMAT_CHOICES.some((c) => c.id === fmt) ? (fmt as FormatChoice) : "auto";
    setChoice(nextChoice);
    const cron = cleanText(params.get("cron"), 200);
    if (cron !== null && !("error" in parseSchedule(cron, nextChoice))) setInput(cron);
    const clock = params.get("clock");
    if (clock === "utc") setZone("UTC");
    else if (clock === "local") setZone(localTimeZone());
    else if (clock && isTimeZone(clock)) setZone(clock);
    const show = params.get("show");
    if (show && isTimeZone(show)) setShowZone(show);
  });

  function touch() {
    if (!used.current) {
      used.current = true;
      trackEvent("tool_used", { tool: "cron" });
    }
  }

  function change(value: string) {
    setInput(value);
    // A CRON_TZ= prefix says which clock the schedule runs on.
    const named = readCronLine(value).job?.zone;
    if (named && isTimeZone(named)) setZone(named);
    touch();
  }

  const format = (date: Date, timeZone: string) =>
    date.toLocaleString("en-GB", {
      weekday: "short",
      day: "2-digit",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      second: !("error" in parsed) && parsed.kind === "cron" && parsed.fields[0].role === "second" ? "2-digit" : undefined,
      timeZone,
      timeZoneName: "short",
    });

  const zoneOptions = useMemo(() => {
    const extra = [zone, displayZone, localZone].filter((z) => !zones.includes(z));
    return [...new Set([...zones, ...extra])];
  }, [zones, zone, displayZone, localZone]);

  const columns = [
    { zone, label: zone === "UTC" ? "UTC (schedule clock)" : `${zone} (schedule clock)` },
    ...(zone !== "UTC" ? [{ zone: "UTC", label: "UTC" }] : []),
    ...(displayZone !== zone && displayZone !== "UTC" ? [{ zone: displayZone, label: displayZone }] : []),
  ];

  const currentFormat: CronFormat | null = "error" in parsed ? (choice === "auto" ? null : choice) : parsed.format;
  const hint = FORMATS.find((f) => f.id === (currentFormat ?? "standard"))!.fields;

  const summary =
    "error" in parsed
      ? ""
      : [
          `${formatLabel(parsed.format)} expression ${parsed.expression}: ${parsed.summary}`,
          ...(parsed.kind === "cron" ? parsed.fields.map((field) => `- ${field.label} (${field.raw}): ${field.meaning}`) : []),
          ...conversions.map((c) => `${formatLabel(c.format)}: ${c.expression ?? `no exact equivalent (${c.reason})`}`),
          parsed.kind === "cron" ? `Schedule clock: ${zone}.` : "",
        ]
          .filter(Boolean)
          .join("\n");

  return (
    <div>
      <div className="grid gap-5 sm:grid-cols-[minmax(0,1fr)_minmax(0,16rem)] sm:items-end">
        <div className="min-w-0">
          <FieldLabel htmlFor="cron-input" hint={hint}>
            Cron expression or crontab line
          </FieldLabel>
          <input
            id="cron-input"
            value={input}
            onChange={(event) => change(event.target.value)}
            spellCheck={false}
            autoComplete="off"
            aria-invalid={"error" in parsed}
            aria-describedby={"error" in parsed ? "cron-error" : "cron-summary"}
            className={`${inputClass} text-lg`}
          />
        </div>
        <div className="min-w-0">
          <FieldLabel htmlFor="cron-format">Format</FieldLabel>
          <select
            id="cron-format"
            value={choice}
            onChange={(event) => {
              setChoice(event.target.value as FormatChoice);
              touch();
            }}
            className={inputClass}
          >
            {FORMAT_CHOICES.map((c) => (
              <option key={c.id} value={c.id}>
                {c.label}
              </option>
            ))}
          </select>
        </div>
      </div>
      <Examples
        items={EXAMPLES}
        onPick={(value) => {
          setChoice("auto");
          change(value);
        }}
      />

      {"error" in parsed ? (
        <p id="cron-error" role="alert" className="mt-6 text-primary">
          {parsed.error}
        </p>
      ) : (
        <>
          <section aria-labelledby="cron-meaning" className="panel mt-10 p-6 sm:p-8">
            <div className="flex flex-wrap items-center gap-2">
              <h2 id="cron-meaning" className="type-eyebrow text-text-tertiary">
                In plain English
              </h2>
              <span className="tech-pill">{formatLabel(parsed.format)}</span>
            </div>
            <p className="mt-2 text-sm text-text-tertiary">{parsed.detected}</p>
            <p id="cron-summary" aria-live="polite" className="mt-3 type-display-md text-text-primary text-balance">
              {parsed.summary}
            </p>
            {parsed.job?.command && (
              <p className="mt-4 max-w-2xl text-sm text-text-secondary">
                Runs <code className="font-mono text-text-primary [overflow-wrap:anywhere]">{parsed.job.command}</code>
                {parsed.job.user && (
                  <>
                    {" "}
                    as <code className="font-mono text-text-primary">{parsed.job.user}</code>
                  </>
                )}
                . The command is not part of the share link.
              </p>
            )}
            {parsed.kind === "cron" && parsed.dayMatch === "either" && (
              <p className="mt-4 max-w-2xl text-sm text-text-secondary">
                Both day fields are set. Cron runs the job when <strong className="text-text-primary">either</strong> one
                matches, not only when both do.
              </p>
            )}
            {parsed.kind === "cron" && parsed.dayMatch === "both" && parsed.format === "standard" && (
              <p className="mt-4 max-w-2xl text-sm text-text-secondary">
                Both day fields are set, and one starts with <code className="font-mono">*</code>. Vixie cron and cronie
                then run the job only when <strong className="text-text-primary">both</strong> match, unlike the usual
                either-one rule.
              </p>
            )}
            {parsed.kind === "cron" && parsed.dayMatch === "both" && parsed.format === "spring" && (
              <p className="mt-4 max-w-2xl text-sm text-text-secondary">
                Both day fields are set. Spring runs the job only when <strong className="text-text-primary">both</strong>{" "}
                match, unlike standard cron&rsquo;s either-one rule.
              </p>
            )}
            {parsed.warnings.map((warning) => (
              <p key={warning} className="mt-4 max-w-2xl border-l-2 border-primary pl-4 text-sm text-text-secondary">
                {warning}
              </p>
            ))}
            {parsed.kind === "cron" && (
              <dl className="mt-6 border-t border-text-primary">
                {parsed.fields.map((field) => (
                  <Row key={field.role} label={field.label} value={field.raw} note={field.meaning} />
                ))}
              </dl>
            )}
          </section>

          {parsed.kind === "cron" && (
            <section aria-labelledby="cron-convert" className="mt-12">
              <h2 id="cron-convert" className="type-headline text-text-primary">
                In other formats
              </h2>
              <p className="mt-2 max-w-2xl text-text-secondary">
                Only exact equivalents are shown. Day-of-week numbers change between formats: Sunday is 0 in standard cron
                and Spring, 1 in Quartz and EventBridge.
              </p>
              <dl className="mt-6 border-t border-text-primary">
                {conversions.map((c) => (
                  <Row
                    key={c.format}
                    label={formatLabel(c.format)}
                    value={c.expression ?? "No exact equivalent"}
                    note={c.reason}
                  />
                ))}
              </dl>
            </section>
          )}

          <section aria-labelledby="cron-next" className="mt-12">
            <h2 id="cron-next" className="type-headline text-text-primary">
              {parsed.kind === "rate" ? "When it runs" : "Next 5 runs"}
            </h2>

            {parsed.kind === "rate" ? (
              <p className="mt-4 max-w-2xl text-text-secondary">
                A rate expression has no fixed clock times: EventBridge Scheduler counts from the schedule&rsquo;s start
                date, or from when it is created if there is none, so the run times depend on when it started. It cannot
                be converted to a cron expression exactly for the same reason.
              </p>
            ) : (
              <>
                <div className="mt-5 grid gap-5 sm:grid-cols-2">
                  <div className="min-w-0">
                    <FieldLabel htmlFor="cron-zone" hint="the clock the scheduler uses">
                      Schedule time zone
                    </FieldLabel>
                    <select
                      id="cron-zone"
                      value={zone}
                      onChange={(event) => {
                        setZone(event.target.value);
                        touch();
                      }}
                      className={inputClass}
                    >
                      {zoneOptions.map((z) => (
                        <option key={z} value={z}>
                          {z === localZone && z !== "UTC" ? `${z} (your time zone)` : z}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="min-w-0">
                    <FieldLabel htmlFor="cron-show-zone">Also show times in</FieldLabel>
                    <select
                      id="cron-show-zone"
                      value={displayZone}
                      onChange={(event) => setShowZone(event.target.value)}
                      className={inputClass}
                    >
                      {zoneOptions.map((z) => (
                        <option key={z} value={z}>
                          {z === localZone && z !== "UTC" ? `${z} (your time zone)` : z}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="mt-6 border-t border-text-primary sm:overflow-x-auto">
                  <table role="table" className="stack-table w-full text-left sm:min-w-[30rem]">
                    <thead role="rowgroup">
                      <tr role="row" className="border-b border-border">
                        <th role="columnheader" scope="col" className="py-3 pr-4 type-eyebrow text-text-tertiary">
                          #
                        </th>
                        {columns.map((col) => (
                          <th
                            key={col.label}
                            role="columnheader"
                            scope="col"
                            className="py-3 pr-4 type-eyebrow text-text-tertiary"
                          >
                            {col.label}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody role="rowgroup" className="font-mono text-sm">
                      {runs.map((run, i) => (
                        <tr key={run.getTime()} role="row" className="border-b border-border">
                          <td role="cell" className="stack-title py-2.5 pr-4 text-text-tertiary">
                            <span className="sm:hidden">Run </span>
                            {i + 1}
                          </td>
                          {columns.map((col, j) => (
                            <td
                              key={col.label}
                              role="cell"
                              data-label={col.label}
                              className={`py-2.5 pr-4 ${j === 0 ? "text-text-primary" : "text-text-secondary"}`}
                            >
                              <span>{format(run, col.zone)}</span>
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {now && runs.length === 0 && (
                  <p className="mt-4 text-text-secondary">
                    This schedule never matches a date from now on, for example 31 February or a year that has passed.
                  </p>
                )}
                <p className="mt-3 max-w-3xl text-sm text-text-tertiary">
                  {parsed.format === "standard" && (
                    <>
                      Cron uses the server&rsquo;s clock. Many servers and most CI schedulers run on UTC; check with{" "}
                      <code className="font-mono text-text-secondary">timedatectl</code> before trusting the times.{" "}
                    </>
                  )}
                  {parsed.format === "eventbridge" && (
                    <>
                      EventBridge reads the expression in UTC unless you give EventBridge Scheduler a schedule time
                      zone.{" "}
                    </>
                  )}
                  {dstRuleFor(parsed.format) === "cron" &&
                    "Daylight saving, as cron(8) describes for Vixie cron and cronie: a job at a fixed time in the skipped hour runs just after the clocks go forward, and one in the repeated hour is not run again when they go back; jobs with * in the minute or hour field follow the new time. Other schedulers that read five-field cron may handle the change differently."}
                  {dstRuleFor(parsed.format) === "eventbridge" &&
                    "Daylight saving: EventBridge Scheduler skips a time that does not exist when the clocks go forward, and runs once, at the second occurrence, when a time repeats."}
                  {dstRuleFor(parsed.format) === "wall" &&
                    "Daylight saving: the list shows every wall-clock time that exists in the zone, so a time in the skipped hour is missing and one in the repeated hour appears twice. The Quartz documentation warns that runs near a change can be skipped or repeated; check jobs scheduled in those hours."}
                </p>
              </>
            )}

            <ResultActions
              tool="cron"
              title={`Cron: ${parsed.summary}`}
              params={() => ({
                cron: parsed.expression,
                clock: zone === "UTC" ? "utc" : zone,
                ...(choice !== "auto" ? { fmt: choice } : {}),
                ...(showZone ? { show: showZone } : {}),
              })}
              topic="Something else"
              summary={summary}
            />
          </section>
        </>
      )}
    </div>
  );
}
