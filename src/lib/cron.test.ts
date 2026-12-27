import { describe, expect, it } from "vitest";
import { type Cron, nextRuns, parseCron, parseSchedule, readCronLine } from "./cron";

function cron(expression: string): Cron {
  const result = parseCron(expression);
  if ("error" in result) throw new Error(`expected "${expression}" to parse: ${result.error}`);
  return result;
}

const values = (expression: string) => cron(expression).fields.map((f) => f.values);
const errorOf = (expression: string) => {
  const result = parseCron(expression);
  return "error" in result ? result.error : null;
};

/** Monday 30 November 2026, 10:30 UTC. Never the real clock. */
const FROM = new Date("2026-11-30T10:30:00Z");
const iso = (dates: Date[]) => dates.map((d) => d.toISOString());

const range = (a: number, b: number, step = 1) => {
  const out: number[] = [];
  for (let v = a; v <= b; v += step) out.push(v);
  return out;
};

describe("parseCron fields", () => {
  it("expands * to the full range of each field, with day of week as 0-6", () => {
    const [minute, hour, dom, month, dow] = cron("* * * * *").fields;
    expect(minute.values).toEqual(range(0, 59));
    expect(hour.values).toEqual(range(0, 23));
    expect(dom.values).toEqual(range(1, 31));
    expect(month.values).toEqual(range(1, 12));
    expect(dow.values).toEqual(range(0, 6));
    expect(cron("* * * * *").fields.every((f) => f.any)).toBe(true);
  });

  it("reads lists, ranges and steps", () => {
    const [minute, hour, dom] = values("0,15,45 9-17 1-10/3 * *");
    expect(minute).toEqual([0, 15, 45]);
    expect(hour).toEqual(range(9, 17));
    expect(dom).toEqual([1, 4, 7, 10]);
  });

  it("reads */n and a start/step such as 5/15", () => {
    expect(values("*/20 * * * *")[0]).toEqual([0, 20, 40]);
    expect(values("5/15 * * * *")[0]).toEqual([5, 20, 35, 50]);
  });

  it("treats */1 as unrestricted but */2 as restricted", () => {
    expect(cron("*/1 * * * *").fields[0].any).toBe(true);
    expect(cron("*/2 * * * *").fields[0].any).toBe(false);
  });

  it("sorts and de-duplicates list values", () => {
    expect(values("30,5,5,10-12 * * * *")[0]).toEqual([5, 10, 11, 12, 30]);
  });

  it("accepts month and day names in any case, including ranges", () => {
    const [, , , month, dow] = values("0 0 * JAN-mar,Dec mon-FRI");
    expect(month).toEqual([1, 2, 3, 12]);
    expect(dow).toEqual([1, 2, 3, 4, 5]);
  });

  it("normalises Sunday given as 7 to 0", () => {
    expect(values("0 0 * * 7")[4]).toEqual([0]);
    expect(values("0 0 * * 5-7")[4]).toEqual([0, 5, 6]);
    expect(values("0 0 * * 0,7")[4]).toEqual([0]);
  });
});

describe("parseCron shortcuts", () => {
  it.each([
    ["@yearly", "0 0 1 1 *"],
    ["@annually", "0 0 1 1 *"],
    ["@monthly", "0 0 1 * *"],
    ["@weekly", "0 0 * * 0"],
    ["@daily", "0 0 * * *"],
    ["@midnight", "0 0 * * *"],
    ["@hourly", "0 * * * *"],
    ["@DAILY", "0 0 * * *"],
  ])("expands %s to %s", (macro, expansion) => {
    expect(cron(macro).expression).toBe(expansion);
  });

  it("explains that @reboot has no schedule", () => {
    expect(errorOf("@reboot")).toMatch(/start-up/);
  });
});

describe("parseCron summary", () => {
  it.each([
    ["* * * * *", "Every minute, every day."],
    ["*/15 * * * *", "Every 15 minutes, every day."],
    ["0 2 * * *", "At 02:00, every day."],
    ["0 * * * *", "Every hour, on the hour, every day."],
    ["30 * * * *", "At minute 30 of every hour, every day."],
    ["0 */6 * * *", "At minute 0, every 6 hours, every day."],
    ["0 9 * * 1-5", "At 09:00, on Monday through Friday."],
    ["0 0 1,15 * *", "At 00:00, on day 1 and 15 of the month."],
    ["0 0 1 1 *", "At 00:00, on day 1 of the month, in January."],
    ["0 0 1 * 1", "At 00:00, on day 1 of the month or on Monday (either day field matching is enough)."],
    ["0 9,17 * * *", "At 09:00 and 17:00, every day."],
  ])("summarises %s", (expression, summary) => {
    expect(cron(expression).summary).toBe(summary);
  });

  // Regression test, fixed 2026-12-09. Was: */7 summarised as "every 7 minutes", but it fires at 0, 7 … 56 and then
  // 0 again, a 4-minute gap. evenStep only checked the values against their own step, not that the step divides 60.
  it.each([
    ["*/7 * * * *", "Every 7th minute from 0 (0, 7, 14 … 56) of every hour, every day."],
    ["*/7 9 * * *", "At every 7th minute from 0 (0, 7, 14 … 56), during hours 9, every day."],
    ["0 */5 * * *", "At 00:00, 05:00, 10:00, 15:00 and 20:00, every day."],
  ])("does not claim a regular interval for a step that does not divide the range: %s", (expression, summary) => {
    expect(cron(expression).summary).toBe(summary);
  });

  it("still uses a regular interval when the step divides the range", () => {
    expect(cron("*/20 * * * *").summary).toBe("Every 20 minutes, every day.");
    expect(cron("0 */8 * * *").summary).toBe("At minute 0, every 8 hours, every day.");
    expect(cron("*/7 * * * *").fields[0].meaning).toBe("every 7th minute from 0 (0, 7, 14 … 56)");
  });

  // Regression test, fixed 2026-12-09. Was: a day field starting with "*" (such as */2) still used the OR rule; Vixie cron
  // then requires both day fields to match.
  it("says both day fields must match when one starts with *", () => {
    expect(cron("0 0 */2 * 1").summary).toMatch(/only when .*Monday.*both day fields/);
    expect(cron("0 0 */2 * 1").dayMatch).toBe("both");
    expect(cron("0 0 1 * 1").dayMatch).toBe("either");
    expect(cron("0 0 1 * *").dayMatch).toBeNull();
  });
});

describe("parseCron errors", () => {
  it("rejects an empty expression", () => {
    expect(errorOf("   ")).toMatch(/Enter a cron expression/);
  });

  it("rejects the wrong number of fields", () => {
    expect(errorOf("* * * *")).toMatch(/has 4/);
    expect(errorOf("0 0 * * * *")).toMatch(/has 6/);
  });

  it.each([
    ["60 * * * *", /Minute: values must be between 0 and 59/],
    ["* 24 * * *", /Hour: values must be between 0 and 23/],
    ["* * 0 * *", /Day of month: values must be between 1 and 31/],
    ["* * * 13 *", /Month: values must be between 1 and 12/],
    ["* * * * 8", /Day of week: values must be between 0 and 7/],
    ["5-70 * * * *", /between 0 and 59/],
    ["30-10 * * * *", /runs backwards/],
    ["*/0 * * * *", /step .* must be a whole number/],
    ["*/x * * * *", /step .* must be a whole number/],
    ["1/2/3 * * * *", /more than one "\/"/],
    ["1,,2 * * * *", /empty value in list/],
    ["foo * * * *", /cannot read "foo"/],
    ["* * * xyz *", /cannot read "xyz"/],
    ["-5 * * * *", /cannot read/],
  ])("rejects %s", (expression, message) => {
    expect(errorOf(expression)).toMatch(message);
  });

  // Regression test, fixed 2026-11-30. Was: a range with two dashes is silently read as its first two numbers ("1-2-3" → 1-2)
  // instead of being rejected. parseField destructures only [a, b] from range.split("-").
  it('rejects a range with more than one "-" such as 1-2-3', () => {
    expect(errorOf("1-2-3 * * * *")).not.toBeNull();
  });
});

describe("nextRuns (UTC)", () => {
  it("finds the next daily runs strictly after the start time", () => {
    expect(iso(nextRuns(cron("0 2 * * *"), FROM, 3, true))).toEqual([
      "2026-12-01T02:00:00.000Z",
      "2026-12-02T02:00:00.000Z",
      "2026-12-03T02:00:00.000Z",
    ]);
  });

  it("does not return the start minute itself", () => {
    expect(iso(nextRuns(cron("30 10 * * *"), FROM, 1, true))).toEqual(["2026-12-01T10:30:00.000Z"]);
  });

  it("ignores seconds in the start time", () => {
    const from = new Date("2026-11-30T10:30:45Z");
    expect(iso(nextRuns(cron("*/15 * * * *"), from, 3, true))).toEqual([
      "2026-11-30T10:45:00.000Z",
      "2026-11-30T11:00:00.000Z",
      "2026-11-30T11:15:00.000Z",
    ]);
  });

  it("returns exactly count results", () => {
    expect(nextRuns(cron("* * * * *"), FROM, 5, true)).toHaveLength(5);
    expect(nextRuns(cron("* * * * *"), FROM, 0, true)).toEqual([]);
  });

  it("runs on weekdays only for 1-5, skipping the weekend", () => {
    // 30 Nov 2026 is a Monday; 5 and 6 December are the weekend.
    expect(iso(nextRuns(cron("0 9 * * 1-5"), FROM, 6, true))).toEqual([
      "2026-12-01T09:00:00.000Z",
      "2026-12-02T09:00:00.000Z",
      "2026-12-03T09:00:00.000Z",
      "2026-12-04T09:00:00.000Z",
      "2026-12-07T09:00:00.000Z",
      "2026-12-08T09:00:00.000Z",
    ]);
  });

  it("matches either day field when both are restricted (the OR rule)", () => {
    // Fridays or the 13th: Fri 4 Dec, Fri 11 Dec, Sun 13 Dec, Fri 18 Dec.
    expect(iso(nextRuns(cron("0 0 13 * 5"), FROM, 4, true))).toEqual([
      "2026-12-04T00:00:00.000Z",
      "2026-12-11T00:00:00.000Z",
      "2026-12-13T00:00:00.000Z",
      "2026-12-18T00:00:00.000Z",
    ]);
  });

  it("uses the AND rule when a restricted day field starts with * (Vixie cron)", () => {
    // Odd days of the month that are also Mondays: Mon 7 Dec, Mon 21 Dec, Mon 11 Jan.
    expect(iso(nextRuns(cron("0 0 */2 * 1"), FROM, 3, true))).toEqual([
      "2026-12-07T00:00:00.000Z",
      "2026-12-21T00:00:00.000Z",
      "2027-01-11T00:00:00.000Z",
    ]);
  });

  it("runs */7 at minute 0 of the next hour after 56, not 7 minutes later", () => {
    const from = new Date("2026-11-30T10:50:00Z");
    expect(iso(nextRuns(cron("*/7 * * * *"), from, 3, true))).toEqual([
      "2026-11-30T10:56:00.000Z",
      "2026-11-30T11:00:00.000Z",
      "2026-11-30T11:07:00.000Z",
    ]);
  });

  it("crosses into the next year for month restrictions", () => {
    expect(iso(nextRuns(cron("0 0 1 */3 *"), FROM, 3, true))).toEqual([
      "2027-01-01T00:00:00.000Z",
      "2027-04-01T00:00:00.000Z",
      "2027-07-01T00:00:00.000Z",
    ]);
  });

  it("finds 29 February in the next leap year", () => {
    expect(iso(nextRuns(cron("0 12 29 2 *"), FROM, 1, true))).toEqual(["2028-02-29T12:00:00.000Z"]);
  });

  it("returns no runs for a date that never exists (31 February)", () => {
    expect(nextRuns(cron("0 0 31 2 *"), FROM, 5, true)).toEqual([]);
  });

  it("only uses days that exist for day 31", () => {
    expect(iso(nextRuns(cron("0 0 31 * *"), FROM, 3, true))).toEqual([
      "2026-12-31T00:00:00.000Z",
      "2027-01-31T00:00:00.000Z",
      "2027-03-31T00:00:00.000Z",
    ]);
  });
});

describe("nextRuns (local time)", () => {
  it("reads the expression against the local clock", () => {
    const from = new Date(2026, 10, 30, 10, 30); // local time, whatever the runner's zone
    const runs = nextRuns(cron("15 14 * * *"), from, 2, false);
    expect(runs).toHaveLength(2);
    for (const run of runs) {
      expect(run.getHours()).toBe(14);
      expect(run.getMinutes()).toBe(15);
    }
    expect(runs[0].getDate()).toBe(30);
    expect(runs[1].getDate()).toBe(1);
  });
});

describe("readCronLine", () => {
  it("separates the schedule from the command, the user and the time zone", () => {
    expect(readCronLine("*/5 * * * * /opt/x.sh >/dev/null 2>&1")).toEqual({ expression: "*/5 * * * *", job: { command: "/opt/x.sh >/dev/null 2>&1" } });
    expect(readCronLine("0 22 * * 1-5 root /usr/bin/backup.sh")).toEqual({ expression: "0 22 * * 1-5", job: { user: "root", command: "/usr/bin/backup.sh" } });
    expect(readCronLine("0 3 * * sun php artisan schedule:run")).toEqual({ expression: "0 3 * * sun", job: { command: "php artisan schedule:run" } });
    expect(readCronLine("@daily /opt/x.sh")).toEqual({ expression: "@daily", job: { command: "/opt/x.sh" } });
    expect(readCronLine("CRON_TZ=Asia/Kolkata 0 9 * * *")).toEqual({ expression: "0 9 * * *", job: { zone: "Asia/Kolkata" } });
  });

  it("reads the line from a workflow, a CronJob, Terraform and Spring", () => {
    expect(readCronLine('- cron: "0 2 * * *"  # nightly').expression).toBe("0 2 * * *");
    expect(readCronLine("schedule: 0 2 * * * # nightly").expression).toBe("0 2 * * *");
    expect(readCronLine('schedule_expression = "rate(5 minutes)"').expression).toBe("rate(5 minutes)");
    expect(readCronLine('@Scheduled(cron = "0 0 9 * * MON-FRI")').expression).toBe("0 0 9 * * MON-FRI");
    expect(readCronLine("'0 2 * * *'").expression).toBe("0 2 * * *");
  });

  it("leaves a plain expression in any format alone", () => {
    for (const text of ["0 2 * * *", "0 0/15 * * * ?", "0 15 10 ? * 6L", "0 0 9 * * MON-FRI", "0 0 12 1 1 ? 2030", "cron(0 18 ? * MON-FRI *)", "@hourly", "0 9 L * ? *", "0 9 ? * 2#1 *", "every 5 minutes"]) expect(readCronLine(text), text).toEqual({ expression: text });
  });
});

describe("parseSchedule on a crontab line", () => {
  it("explains the schedule and warns about an unescaped %", () => {
    const r = parseSchedule("0 2 * * * tar czf /b/$(date +%F).tgz /srv");
    expect(r).toMatchObject({ expression: "0 2 * * *", job: { command: "tar czf /b/$(date +%F).tgz /srv" }, warnings: [expect.stringContaining("not escaped")] });
    expect(parseSchedule("0 2 * * * tar czf /b/$(date +\\%F).tgz /srv")).toMatchObject({ warnings: [] });
  });
  it("warns about an unknown zone and explains Jenkins's H", () => {
    expect(parseSchedule("TZ=Mars/Base 0 9 * * *")).toMatchObject({ warnings: [expect.stringContaining("Mars/Base")] });
    expect(parseSchedule("H/15 * * * *")).toEqual({ error: expect.stringContaining("Jenkins") });
  });
});
