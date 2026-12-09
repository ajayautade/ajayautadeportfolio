import { describe, expect, it } from "vitest";
import {
  type Cron,
  convert,
  detectFormat,
  type FormatChoice,
  isTimeZone,
  nextRuns,
  parseSchedule,
  timeZones,
  wallToInstants,
} from "./cron";

function cron(expression: string, choice: FormatChoice = "auto"): Cron {
  const result = parseSchedule(expression, choice);
  if ("error" in result) throw new Error(`expected "${expression}" to parse: ${result.error}`);
  if (result.kind !== "cron") throw new Error(`expected "${expression}" to be a cron expression`);
  return result;
}
const errorOf = (expression: string, choice: FormatChoice = "auto") => {
  const result = parseSchedule(expression, choice);
  return "error" in result ? result.error : null;
};
const field = (c: Cron, role: string) => c.fields.find((f) => f.role === role)!;
const iso = (dates: Date[]) => dates.map((d) => d.toISOString());

/** Monday 30 November 2026, 10:30 UTC. Never the real clock. */
const FROM = new Date("2026-11-30T10:30:00Z");

describe("detectFormat", () => {
  it.each([
    ["cron(0 10 * * ? *)", "eventbridge"],
    ["rate(5 minutes)", "eventbridge"],
    ["0 10 * * ? *", "eventbridge"],
    ["15 10 ? * 6L 2019-2022", "eventbridge"],
    ["0 0 12 * * ?", "quartz"],
    ["0 0 12 ? * MON-FRI 2027", "quartz"],
    ["0 0 9 * * MON-FRI", "spring"],
    ["0 2 * * *", "standard"],
    ["@daily", "standard"],
  ])("reads %s as %s", (expression, format) => {
    expect(detectFormat(expression).format).toBe(format);
    const parsed = parseSchedule(expression);
    expect("error" in parsed ? parsed.error : parsed.format).toBe(format);
  });

  it("explains the guess", () => {
    const result = parseSchedule("0 0 12 * * ?");
    expect("detected" in result && result.detected).toMatch(/Quartz/);
  });

  it("asks for a usable number of fields", () => {
    expect(errorOf("* * * *")).toMatch(/Enter 5 fields .* This one has 4/);
    expect(errorOf("1 2 3 4 5 6 7 8")).toMatch(/has 8/);
  });

  it("uses the selected format instead of guessing", () => {
    expect(errorOf("0 2 * * *", "quartz")).toMatch(/Quartz cron expression has 6 or 7 fields/);
    expect(cron("0 10 * * ? *", "eventbridge").format).toBe("eventbridge");
    expect(cron("cron(0 10 * * ? *)", "eventbridge").expression).toBe("0 10 * * ? *");
  });
});

describe("EventBridge cron", () => {
  it("numbers the days of the week 1-7 from Sunday", () => {
    expect(field(cron("cron(0 18 ? * 2-6 *)"), "dow").values).toEqual([1, 2, 3, 4, 5]);
    expect(field(cron("cron(0 18 ? * MON-FRI *)"), "dow").values).toEqual([1, 2, 3, 4, 5]);
    expect(field(cron("cron(0 18 ? * 1 *)"), "dow").values).toEqual([0]);
    expect(errorOf("cron(0 18 ? * 8 *)")).toMatch(/between 1 and 7/);
    expect(errorOf("cron(0 18 ? * 0 *)")).toMatch(/between 1 and 7/);
  });

  it('needs "?" in exactly one day field', () => {
    expect(errorOf("cron(0 10 * * MON *)")).toMatch(/needs "\?"/);
    expect(errorOf("cron(0 10 ? * ? *)")).toMatch(/only one/);
  });

  it("reads a wrapping hour range such as 20-2, as in the AWS examples", () => {
    expect(field(cron("cron(0/30 20-2 ? * MON-FRI *)"), "hour").values).toEqual([0, 1, 2, 20, 21, 22, 23]);
  });

  it('rejects "/" in the day of week and years outside 1970-2199', () => {
    expect(errorOf("cron(0 10 ? * 1/2 *)")).toMatch(/"\/" is not allowed/);
    expect(errorOf("cron(0 10 * * ? 2200)")).toMatch(/between 1970 and 2199/);
  });

  it("reads L, W and #", () => {
    expect(field(cron("cron(0 12 ? * 3#2 *)"), "dow").special).toEqual({ kind: "nth", dow: 2, n: 2 });
    expect(field(cron("cron(15 10 ? * 6L *)"), "dow").special).toEqual({ kind: "lastOf", dow: 5 });
    expect(field(cron("cron(0 0 L * ? *)"), "dom").special).toEqual({ kind: "last", offset: 0 });
    expect(field(cron("cron(0 0 3W * ? *)"), "dom").special).toEqual({ kind: "nearestWeekday", day: 3 });
    expect(errorOf("cron(0 0 ? * 3#1,6#3 *)")).not.toBeNull();
  });

  it("warns about forms AWS does not document", () => {
    expect(cron("cron(0 0 LW * ? *)").warnings.join(" ")).toMatch(/does not document "LW"/);
    expect(cron("cron(0 0 10 * ? *)").warnings).toEqual([]);
  });

  it.each([
    ["cron(0 10 * * ? *)", "At 10:00, every day."],
    ["cron(0 18 ? * MON-FRI *)", "At 18:00, on Monday through Friday."],
    ["cron(0/15 * * * ? *)", "Every 15 minutes, every day."],
    ["cron(15 10 ? * 6L 2019-2022)", "At 10:15, on the last Friday of the month, in 2019 through 2022."],
    ["cron(0 8 1 * ? *)", "At 08:00, on day 1 of the month."],
  ])("summarises %s", (expression, summary) => {
    expect(cron(expression).summary).toBe(summary);
  });

  it("finds the second Tuesday of each month", () => {
    expect(iso(nextRuns(cron("cron(0 12 ? * 3#2 *)"), FROM, 3, "UTC"))).toEqual([
      "2026-12-08T12:00:00.000Z",
      "2027-01-12T12:00:00.000Z",
      "2027-02-09T12:00:00.000Z",
    ]);
  });

  it("stops at the last year in the year field", () => {
    expect(nextRuns(cron("cron(15 10 ? * 6L 2019-2022)"), FROM, 5, "UTC")).toEqual([]);
    expect(iso(nextRuns(cron("cron(0 0 1 1 ? 2028)"), FROM, 5, "UTC"))).toEqual(["2028-01-01T00:00:00.000Z"]);
  });
});

describe("EventBridge rate", () => {
  it("reads a rate expression", () => {
    const r = parseSchedule("rate(5 minutes)");
    expect(r).toMatchObject({ kind: "rate", value: 5, unit: "minute", seconds: 300, warnings: [] });
    expect("summary" in r && r.summary).toMatch(/Every 5 minutes, counted from when the schedule starts/);
    expect(parseSchedule("rate(2 days)")).toMatchObject({ seconds: 172_800 });
  });

  it("follows the singular and plural rules", () => {
    expect(errorOf("rate(5 hour)")).toMatch(/use the plural/);
    expect(parseSchedule("rate(1 hours)")).toMatchObject({ warnings: [expect.stringMatching(/singular/)] });
    expect(parseSchedule("rate(1 hour)")).toMatchObject({ warnings: [expect.stringMatching(/plural/)] });
  });

  it("rejects what is not a rate", () => {
    expect(errorOf("rate(0 minutes)")).toMatch(/positive whole number/);
    expect(errorOf("rate(1.5 hours)")).toMatch(/positive whole number/);
    expect(errorOf("rate(2 weeks)")).toMatch(/not a rate unit/);
    expect(errorOf("rate(5)")).toMatch(/looks like rate/);
  });
});

describe("Quartz", () => {
  it("numbers days 1-7 from Sunday and reads L alone as Saturday", () => {
    expect(field(cron("0 0 9 ? * 2-6"), "dow").values).toEqual([1, 2, 3, 4, 5]);
    expect(field(cron("0 0 9 ? * L"), "dow").values).toEqual([6]);
  });

  it('needs "?" in one day field and years up to 2099', () => {
    expect(errorOf("0 0 12 * * MON", "quartz")).toMatch(/needs "\?"/);
    expect(errorOf("0 0 12 * * ? 2100")).toMatch(/between 1970 and 2099/);
  });

  it.each([
    ["0 0 12 * * ?", "At 12:00, every day."],
    ["0/15 * * * * ?", "Every 15 seconds, every day."],
    ["30 0 9 * * ?", "At second 30, at 09:00, every day."],
    ["0 15 10 ? * 6#3", "At 10:15, on the third Friday of the month."],
    ["0 0 0 L-3 * ?", "At 00:00, on 3 days before the last day of the month."],
    ["0 0 12 LW * ?", "At 12:00, on the last weekday (Monday to Friday) of the month."],
  ])("summarises %s", (expression, summary) => {
    expect(cron(expression).summary).toBe(summary);
  });

  it("runs every 20 seconds", () => {
    expect(iso(nextRuns(cron("*/20 * * * * ?"), FROM, 3, "UTC"))).toEqual([
      "2026-11-30T10:30:20.000Z",
      "2026-11-30T10:30:40.000Z",
      "2026-11-30T10:31:00.000Z",
    ]);
  });

  it("finds the last Friday of the month", () => {
    expect(iso(nextRuns(cron("0 15 10 ? * 6L"), FROM, 2, "UTC"))).toEqual([
      "2026-12-25T10:15:00.000Z",
      "2027-01-29T10:15:00.000Z",
    ]);
  });

  it("finds the last weekday of the month (LW)", () => {
    // 30 Nov 2026 is a Monday, 31 Dec 2026 a Thursday; 31 Jan 2027 and 28 Feb 2027 are Sundays.
    expect(iso(nextRuns(cron("0 0 12 LW * ?"), FROM, 4, "UTC"))).toEqual([
      "2026-11-30T12:00:00.000Z",
      "2026-12-31T12:00:00.000Z",
      "2027-01-29T12:00:00.000Z",
      "2027-02-26T12:00:00.000Z",
    ]);
  });

  it("keeps nW inside the month", () => {
    // 1 May 2027 is a Saturday: 1W runs on Monday the 3rd, not Friday 30 April.
    expect(iso(nextRuns(cron("0 0 12 1W * ?"), new Date("2027-04-15T00:00:00Z"), 1, "UTC"))).toEqual([
      "2027-05-03T12:00:00.000Z",
    ]);
    // 15 May 2027 is a Saturday (→ Friday 14th); 15 August 2027 is a Sunday (→ Monday 16th).
    const runs = iso(nextRuns(cron("0 0 12 15W * ?"), new Date("2027-05-01T00:00:00Z"), 4, "UTC"));
    expect(runs[0]).toBe("2027-05-14T12:00:00.000Z");
    expect(runs[3]).toBe("2027-08-16T12:00:00.000Z");
  });

  it("reads L-3 as three days before the last day", () => {
    expect(iso(nextRuns(cron("0 0 0 L-3 * ?"), FROM, 3, "UTC"))).toEqual([
      "2026-12-28T00:00:00.000Z",
      "2027-01-28T00:00:00.000Z",
      "2027-02-25T00:00:00.000Z",
    ]);
  });
});

describe("Spring", () => {
  it("numbers days 0-7 with 0 and 7 both Sunday", () => {
    expect(field(cron("0 0 9 * * MON-FRI"), "dow").values).toEqual([1, 2, 3, 4, 5]);
    expect(field(cron("0 0 0 * * 0", "spring"), "dow").values).toEqual([0]);
    expect(field(cron("0 0 0 * * 7", "spring"), "dow").values).toEqual([0]);
    expect(field(cron("0 0 0 * * 1-5", "spring"), "dow").values).toEqual([1, 2, 3, 4, 5]);
  });

  it("reads L, W and # as documented, and rejects L alone in the day of week", () => {
    expect(field(cron("0 0 0 ? * MON#1", "spring"), "dow").special).toEqual({ kind: "nth", dow: 1, n: 1 });
    expect(field(cron("0 0 0 * * 5L", "spring"), "dow").special).toEqual({ kind: "lastOf", dow: 5 });
    expect(errorOf("0 0 0 * * L", "spring")).toMatch(/only after a day/);
  });

  it("expands Spring's macros to six fields", () => {
    expect(cron("@hourly", "spring").expression).toBe("0 0 * * * *");
    expect(cron("@daily", "spring").expression).toBe("0 0 0 * * *");
  });

  it("needs both day fields to match", () => {
    const friday13 = cron("0 0 0 13 * FRI", "spring");
    expect(friday13.dayMatch).toBe("both");
    expect(friday13.summary).toBe(
      "At 00:00, on day 13 of the month, but only when that day is also Friday (Spring needs both day fields to match).",
    );
    expect(iso(nextRuns(friday13, FROM, 1, "UTC"))).toEqual(["2027-08-13T00:00:00.000Z"]);
  });
});

describe("standard cron stays strict", () => {
  it("rejects ?, L, W and # with a pointer to the other formats", () => {
    expect(errorOf("0 0 L * *")).toMatch(/standard cron does not have/);
    expect(errorOf("0 0 ? * 1", "standard")).toMatch(/standard cron does not have/);
  });

  it("does not take month or day names for L or W", () => {
    expect(cron("0 0 * JUL WED").fields.map((f) => f.values.length)).toEqual([1, 1, 31, 1, 1]);
  });
});

describe("convert", () => {
  it("converts standard cron to the other formats", () => {
    const c = cron("0 9 * * 1-5");
    expect(convert(c, "eventbridge").expression).toBe("cron(0 9 ? * 2-6 *)");
    expect(convert(c, "quartz").expression).toBe("0 0 9 ? * 2-6");
    expect(convert(c, "spring").expression).toBe("0 0 9 * * 1-5");
  });

  it("converts EventBridge to standard cron", () => {
    expect(convert(cron("cron(0/15 * * * ? *)"), "standard").expression).toBe("*/15 * * * *");
    expect(convert(cron("cron(0 8 1 * ? *)"), "standard").expression).toBe("0 8 1 * *");
    expect(convert(cron("cron(0 10 * * ? 2027)"), "standard").reason).toMatch(/no year field/);
    expect(convert(cron("cron(0 10 * * ? 2027)"), "quartz").expression).toBe("0 0 10 * * ? 2027");
  });

  it("round-trips through every format for a simple schedule", () => {
    for (const target of ["standard", "eventbridge", "quartz", "spring"] as const) {
      const out = convert(cron("30 4 1,15 * *"), target);
      expect(out.expression, target).toBeDefined();
      const back = cron(out.expression!, target);
      expect(convert(back, "standard").expression).toBe("30 4 1,15 * *");
    }
  });

  it("keeps L and # where the target has them", () => {
    const c = cron("0 15 10 ? * 6L");
    expect(convert(c, "standard").reason).toMatch(/L, W or #/);
    expect(convert(c, "eventbridge").expression).toBe("cron(15 10 ? * 6L *)");
    expect(convert(c, "spring").expression).toBe("0 15 10 * * 5L");
    expect(convert(cron("0 0 12 LW * ?"), "eventbridge").reason).toMatch(/does not document/);
  });

  it("says when it cannot convert", () => {
    expect(convert(cron("30 * * * * ?"), "standard").reason).toMatch(/second 30/);
    expect(convert(cron("0 0 13 * 5"), "eventbridge").reason).toMatch(/either one matching/);
    expect(convert(cron("0 0 13 * 5"), "spring").reason).toMatch(/needs both to match/);
    expect(convert(cron("0 0 0 13 * FRI", "spring"), "standard").reason).toMatch(/both must match/);
  });

  it("carries Vixie cron's AND rule into Spring", () => {
    expect(convert(cron("0 0 */2 * 1"), "spring").expression).toBe("0 0 0 */2 * 1");
  });
});

describe("time zones", () => {
  it("lists UTC first and validates names", () => {
    expect(timeZones()[0]).toBe("UTC");
    expect(timeZones()).toContain("America/New_York");
    expect(isTimeZone("America/New_York")).toBe(true);
    expect(isTimeZone("Mars/Olympus_Mons")).toBe(false);
  });

  it("maps wall-clock times to instants across daylight saving changes", () => {
    const ny = "America/New_York";
    expect(wallToInstants(Date.UTC(2027, 2, 14, 2, 30), ny)).toEqual([]);
    expect(wallToInstants(Date.UTC(2027, 10, 7, 1, 30), ny).map((t) => new Date(t).toISOString())).toEqual([
      "2027-11-07T05:30:00.000Z",
      "2027-11-07T06:30:00.000Z",
    ]);
    expect(wallToInstants(Date.UTC(2027, 0, 10, 12, 0), ny)).toEqual([Date.UTC(2027, 0, 10, 17, 0)]);
  });
});

describe("nextRuns across daylight saving changes (America/New_York, 2027)", () => {
  const NY = "America/New_York";
  // Clocks go forward at 02:00 on Sunday 14 March 2027 and back at 02:00 on Sunday 7 November 2027.
  const SPRING = new Date("2027-03-13T12:00:00Z");
  const AUTUMN = new Date("2027-11-06T12:00:00Z");

  it("reads the expression in the chosen zone", () => {
    expect(iso(nextRuns(cron("0 9 * * *"), new Date("2027-01-10T00:00:00Z"), 1, NY))).toEqual(["2027-01-10T14:00:00.000Z"]);
    expect(iso(nextRuns(cron("0 9 * * *"), new Date("2027-07-10T00:00:00Z"), 1, NY))).toEqual(["2027-07-10T13:00:00.000Z"]);
  });

  it("standard cron runs a job in the skipped hour soon after the change (cron(8))", () => {
    expect(iso(nextRuns(cron("30 2 * * *"), SPRING, 2, NY))).toEqual(["2027-03-14T07:00:00.000Z", "2027-03-15T06:30:00.000Z"]);
  });

  it("EventBridge Scheduler and Quartz skip a time that does not exist", () => {
    const expected = ["2027-03-15T06:30:00.000Z", "2027-03-16T06:30:00.000Z"];
    expect(iso(nextRuns(cron("cron(30 2 * * ? *)"), SPRING, 2, NY))).toEqual(expected);
    expect(iso(nextRuns(cron("0 30 2 * * ?"), SPRING, 2, NY))).toEqual(expected);
  });

  it("standard cron does not re-run a fixed-time job in the repeated hour", () => {
    expect(iso(nextRuns(cron("30 1 * * *"), AUTUMN, 2, NY))).toEqual(["2027-11-07T05:30:00.000Z", "2027-11-08T06:30:00.000Z"]);
  });

  it("EventBridge Scheduler runs once, at the second 01:30", () => {
    expect(iso(nextRuns(cron("cron(30 1 * * ? *)"), AUTUMN, 2, NY))).toEqual(["2027-11-07T06:30:00.000Z", "2027-11-08T06:30:00.000Z"]);
  });

  it("Quartz and Spring list both 01:30s", () => {
    expect(iso(nextRuns(cron("0 30 1 * * ?"), AUTUMN, 3, NY))).toEqual([
      "2027-11-07T05:30:00.000Z",
      "2027-11-07T06:30:00.000Z",
      "2027-11-08T06:30:00.000Z",
    ]);
  });

  it("standard cron runs wildcard jobs on the new time, in both passes of the repeated hour", () => {
    expect(iso(nextRuns(cron("*/30 1 * * *"), new Date("2027-11-07T05:00:00Z"), 4, NY))).toEqual([
      "2027-11-07T05:30:00.000Z",
      "2027-11-07T06:00:00.000Z",
      "2027-11-07T06:30:00.000Z",
      "2027-11-08T06:00:00.000Z",
    ]);
    // Hourly: the skipped 02:00 does not run; 03:00 EDT does.
    expect(iso(nextRuns(cron("0 * * * *"), new Date("2027-03-14T06:30:00Z"), 2, NY))).toEqual([
      "2027-03-14T07:00:00.000Z",
      "2027-03-14T08:00:00.000Z",
    ]);
  });

  it("starting inside the repeated hour still finds the second pass", () => {
    const from = new Date("2027-11-07T05:50:00Z"); // 01:50 EDT, before the clocks go back
    expect(iso(nextRuns(cron("0 30 1 * * ?"), from, 1, NY))).toEqual(["2027-11-07T06:30:00.000Z"]);
    expect(iso(nextRuns(cron("30 1 * * *"), from, 1, NY))).toEqual(["2027-11-08T06:30:00.000Z"]);
  });

  it("treats true as UTC, as before", () => {
    expect(nextRuns(cron("0 2 * * *"), FROM, 3, true)).toEqual(nextRuns(cron("0 2 * * *"), FROM, 3, "UTC"));
  });
});
