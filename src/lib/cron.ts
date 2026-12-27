/**
 * Parser and explainer for cron expressions in four dialects:
 *
 * - standard: five-field crontab (minute hour day-of-month month day-of-week), as in Vixie cron, cronie, Kubernetes
 *   CronJobs and GitHub Actions. Day of week 0-7, 0 and 7 both Sunday.
 * - eventbridge: Amazon EventBridge scheduled rules and EventBridge Scheduler, `cron(Minutes Hours Day-of-month Month
 *   Day-of-week Year)` and `rate(value unit)`. Day of week 1-7 = SUN-SAT; one day field must be "?".
 *   https://docs.aws.amazon.com/eventbridge/latest/userguide/eb-scheduled-rule-pattern.html
 *   https://docs.aws.amazon.com/scheduler/latest/UserGuide/schedule-types.html
 * - quartz: Quartz CronTrigger, `sec min hour dom month dow [year]`. Day of week 1-7 = SUN-SAT; one day field must be "?".
 *   https://www.quartz-scheduler.org/documentation/quartz-2.3.0/tutorials/crontrigger.html
 * - spring: Spring's CronExpression (@Scheduled), `sec min hour dom month dow`. Day of week 0-7 with 0 and 7 Sunday, as
 *   in standard cron; "?" is the same as "*"; both day fields must match.
 *   https://docs.spring.io/spring-framework/docs/current/javadoc-api/org/springframework/scheduling/support/CronExpression.html
 */

export type CronFormat = "standard" | "eventbridge" | "quartz" | "spring";
export type FormatChoice = "auto" | CronFormat;

export const FORMATS: { id: CronFormat; label: string; fields: string }[] = [
  { id: "standard", label: "Standard cron", fields: "minute hour day-of-month month day-of-week" },
  { id: "eventbridge", label: "AWS EventBridge", fields: "cron(minutes hours day-of-month month day-of-week year) or rate(5 minutes)" },
  { id: "quartz", label: "Quartz", fields: "second minute hour day-of-month month day-of-week [year]" },
  { id: "spring", label: "Spring @Scheduled", fields: "second minute hour day-of-month month day-of-week" },
];

export const formatLabel = (format: CronFormat) => FORMATS.find((f) => f.id === format)!.label;

type Role = "second" | "minute" | "hour" | "dom" | "month" | "dow" | "year";

interface FieldSpec {
  role: Role;
  label: string;
  min: number;
  max: number;
  names?: string[];
  /** The number the first name stands for: 1 for months, 0 or 1 for days of the week. */
  nameBase?: number;
  /** Ranges such as 20-2 wrap past the maximum (documented by AWS for EventBridge). */
  wrap?: boolean;
  /** Characters "/" is not allowed in this field (EventBridge day of week). */
  noStep?: boolean;
}

const MONTH_NAMES = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const DAY_NAMES = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
const MONTH_FULL = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const DAY_FULL = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

const SECOND: FieldSpec = { role: "second", label: "Second", min: 0, max: 59 };
const MINUTE: FieldSpec = { role: "minute", label: "Minute", min: 0, max: 59 };
const HOUR: FieldSpec = { role: "hour", label: "Hour", min: 0, max: 23 };
const DOM: FieldSpec = { role: "dom", label: "Day of month", min: 1, max: 31 };
const MONTH: FieldSpec = { role: "month", label: "Month", min: 1, max: 12, names: MONTH_NAMES, nameBase: 1 };
const DOW_0_7: FieldSpec = { role: "dow", label: "Day of week", min: 0, max: 7, names: DAY_NAMES, nameBase: 0 };
const DOW_1_7: FieldSpec = { role: "dow", label: "Day of week", min: 1, max: 7, names: DAY_NAMES, nameBase: 1 };

const LAYOUTS: Record<CronFormat, FieldSpec[]> = {
  standard: [MINUTE, HOUR, DOM, MONTH, DOW_0_7],
  eventbridge: [
    { ...MINUTE, wrap: true },
    { ...HOUR, wrap: true },
    { ...DOM, wrap: true },
    { ...MONTH, wrap: true },
    { ...DOW_1_7, wrap: true, noStep: true },
    { role: "year", label: "Year", min: 1970, max: 2199, wrap: false },
  ],
  quartz: [SECOND, MINUTE, HOUR, DOM, MONTH, DOW_1_7, { role: "year", label: "Year", min: 1970, max: 2099 }],
  spring: [SECOND, MINUTE, HOUR, DOM, MONTH, DOW_0_7],
};

const MACROS: Record<string, string> = {
  "@yearly": "0 0 1 1 *",
  "@annually": "0 0 1 1 *",
  "@monthly": "0 0 1 * *",
  "@weekly": "0 0 * * 0",
  "@daily": "0 0 * * *",
  "@midnight": "0 0 * * *",
  "@hourly": "0 * * * *",
};

/** Spring's macros, from the CronExpression documentation. */
const SPRING_MACROS: Record<string, string> = {
  "@yearly": "0 0 0 1 1 *",
  "@annually": "0 0 0 1 1 *",
  "@monthly": "0 0 0 1 * *",
  "@weekly": "0 0 0 * * 0",
  "@daily": "0 0 0 * * *",
  "@midnight": "0 0 0 * * *",
  "@hourly": "0 0 * * * *",
};

/** A day-of-month rule written with L or W. */
export type DomSpecial = { kind: "last"; offset: number } | { kind: "lastWeekday" } | { kind: "nearestWeekday"; day: number };
/** A day-of-week rule written with L or #. Days of week are 0-6, Sunday 0. */
export type DowSpecial = { kind: "lastOf"; dow: number } | { kind: "nth"; dow: number; n: number };

export interface CronField {
  role: Role;
  label: string;
  raw: string;
  /** Sorted matching values. Day of week is normalised to 0–6 with Sunday as 0. */
  values: number[];
  /** True when the field is "*" (or "*​/1"), or "?": it places no restriction. */
  any: boolean;
  /** True for "?" in a day field. */
  none?: boolean;
  special?: DomSpecial | DowSpecial;
  meaning: string;
}

export interface Cron {
  kind: "cron";
  format: CronFormat;
  expression: string;
  /** Fields in the order the format writes them. */
  fields: CronField[];
  summary: string;
  /**
   * How the two day fields combine when both are restricted: "either" (the usual OR rule) or "both" (Vixie cron's
   * AND rule when one of them starts with "*", and always in Spring). Null when at most one day field is restricted.
   */
  dayMatch: "either" | "both" | null;
  /** Things that are valid here but worth checking. */
  warnings: string[];
}

export interface RateSchedule {
  kind: "rate";
  format: "eventbridge";
  expression: string;
  value: number;
  unit: "minute" | "hour" | "day";
  /** Interval in seconds. */
  seconds: number;
  summary: string;
  warnings: string[];
}

export type Schedule = Cron | RateSchedule;
export type Parsed = (Schedule & { detected: string; job?: CronJob }) | { error: string };

/* ------------------------------------------------------------------ */
/* Field parsing                                                       */
/* ------------------------------------------------------------------ */

function parseField(raw: string, spec: FieldSpec): number[] | string {
  const values = new Set<number>();
  const toNumber = (token: string): number | null => {
    const lower = token.toLowerCase();
    if (spec.names) {
      const index = spec.names.indexOf(lower);
      if (index >= 0) return index + (spec.nameBase ?? 0);
    }
    return /^\d+$/.test(token) ? Number(token) : null;
  };
  // In 0-7 day-of-week fields, "*" covers 0-6 so Sunday is not listed twice.
  const top = spec.role === "dow" && spec.min === 0 ? 6 : spec.max;

  for (const part of raw.split(",")) {
    if (part === "") return `${spec.label}: empty value in list.`;
    const [range, stepText, extra] = part.split("/");
    if (extra !== undefined) return `${spec.label}: "${part}" has more than one "/".`;
    if (stepText !== undefined && spec.noStep) return `${spec.label}: "/" is not allowed in this field.`;
    const step = stepText === undefined ? 1 : Number(stepText);
    if (!Number.isInteger(step) || step < 1) return `${spec.label}: step in "${part}" must be a whole number of 1 or more.`;

    let start: number;
    let end: number;
    if (range === "*") {
      start = spec.min;
      end = top;
    } else if (range.includes("-")) {
      const pieces = range.split("-");
      // Exactly two ends: "1-2-3" is not a range.
      if (pieces.length !== 2) return `${spec.label}: cannot read "${part}".`;
      const [a, b] = pieces.map(toNumber);
      if (a === null || b === null || a === undefined || b === undefined) return `${spec.label}: cannot read "${part}".`;
      start = a;
      end = b;
    } else {
      const single = toNumber(range);
      if (single === null) return `${spec.label}: cannot read "${part}".`;
      start = single;
      // "5/15" means "from 5, every 15" up to the maximum.
      end = stepText === undefined ? single : top;
    }
    if (start < spec.min || end > spec.max || start > spec.max || end < spec.min) {
      return `${spec.label}: values must be between ${spec.min} and ${spec.max}.`;
    }
    if (start > end) {
      if (!spec.wrap) return `${spec.label}: range "${range}" runs backwards.`;
      // A wrapping range such as 20-2: 20 … max, then min … 2.
      const span = spec.max - spec.min + 1;
      for (let i = 0, v = start; i <= (end - start + span) % span; i += step, v = start + i) {
        values.add(v > spec.max ? v - span : v);
      }
      continue;
    }
    for (let v = start; v <= end; v += step) values.add(v);
  }
  return [...values].sort((a, b) => a - b);
}

/** Day-of-week values in the format's numbering → 0-6, Sunday 0. */
function normaliseDow(values: number[], spec: FieldSpec): number[] {
  const out = values.map((v) => (spec.min === 1 ? v - 1 : v % 7));
  return [...new Set(out)].sort((a, b) => a - b);
}

function dowNumber(token: string, spec: FieldSpec): number | null {
  const lower = token.toLowerCase();
  const name = DAY_NAMES.indexOf(lower);
  if (name >= 0) return name;
  if (!/^\d+$/.test(token)) return null;
  const n = Number(token);
  if (n < spec.min || n > spec.max) return null;
  return spec.min === 1 ? n - 1 : n % 7;
}

/** "L", "L-3", "LW", "15W", "6L", "6#3" and "?" in the day fields. Returns null when the field is a plain list. */
function parseSpecial(
  raw: string,
  spec: FieldSpec,
  format: CronFormat,
  warnings: string[],
): { special?: DomSpecial | DowSpecial; none?: true; values?: number[] } | string | null {
  const upper = raw.toUpperCase();
  const hasSpecial = upper === "?" || /[LW#]/.test(upper.replace(/[A-Z]{3}/g, (m) => (DAY_NAMES.includes(m.toLowerCase()) || MONTH_NAMES.includes(m.toLowerCase()) ? "" : m)));
  if (!hasSpecial) return null;
  if (format === "standard") {
    return `${spec.label}: "${raw}" uses ${upper === "?" ? "?" : "L, W or #"}, which standard cron does not have. Choose Quartz, Spring or EventBridge as the format.`;
  }
  if (upper === "?") return { none: true };

  if (spec.role === "dom") {
    if (upper === "L") return { special: { kind: "last", offset: 0 } };
    const offset = /^L-(\d+)$/.exec(upper);
    if (offset) {
      const n = Number(offset[1]);
      if (n < 1 || n > 30) return `${spec.label}: the offset in "${raw}" must be between 1 and 30.`;
      if (format === "eventbridge") warnings.push(`AWS does not document "${raw}" for EventBridge; Quartz and Spring do.`);
      return { special: { kind: "last", offset: n } };
    }
    if (upper === "LW") {
      if (format === "eventbridge") warnings.push(`AWS does not document "LW" for EventBridge; Quartz and Spring do.`);
      return { special: { kind: "lastWeekday" } };
    }
    const weekday = /^(\d+)W$/.exec(upper);
    if (weekday) {
      const day = Number(weekday[1]);
      if (day < 1 || day > 31) return `${spec.label}: the day in "${raw}" must be between 1 and 31.`;
      return { special: { kind: "nearestWeekday", day } };
    }
    return `${spec.label}: cannot read "${raw}". L and W work on their own, as L, L-3, LW or 15W, not in a list or range.`;
  }

  // Day of week.
  if (upper === "L") {
    if (format === "spring") return `${spec.label}: Spring documents L in this field only after a day, such as 5L or FRIL.`;
    // Quartz: "L" alone in day-of-week means 7, Saturday. AWS: the last day of the week, which runs SUN-SAT.
    return { values: [6] };
  }
  const last = /^(\w+)L$/.exec(upper);
  if (last) {
    const dow = dowNumber(last[1], spec);
    if (dow === null) return `${spec.label}: cannot read "${raw}".`;
    return { special: { kind: "lastOf", dow } };
  }
  const nth = /^(\w+)#(\d+)$/.exec(upper);
  if (nth) {
    const dow = dowNumber(nth[1], spec);
    const n = Number(nth[2]);
    if (dow === null) return `${spec.label}: cannot read "${raw}".`;
    if (n < 1 || n > 5) return `${spec.label}: the number after # in "${raw}" must be between 1 and 5.`;
    return { special: { kind: "nth", dow, n } };
  }
  return `${spec.label}: cannot read "${raw}". L and # work on their own, as 6L or 6#3, not in a list or range.`;
}

/* ------------------------------------------------------------------ */
/* Plain English                                                       */
/* ------------------------------------------------------------------ */

const pad = (n: number) => String(n).padStart(2, "0");

function list(items: string[]): string {
  if (items.length <= 1) return items.join("");
  return `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}

/** Collapse consecutive runs: [1,2,3,5] → ["1 through 3", "5"]. */
function runs(values: number[], name: (n: number) => string): string[] {
  const out: string[] = [];
  for (let i = 0; i < values.length; ) {
    let j = i;
    while (j + 1 < values.length && values[j + 1] === values[j] + 1) j++;
    out.push(j - i >= 2 ? `${name(values[i])} through ${name(values[j])}` : values.slice(i, j + 1).map(name).join(", "));
    i = j + 1;
  }
  return out;
}

interface Bounds {
  min: number;
  max: number;
}

/** The step when values run from the field minimum to the end of the range in equal steps, e.g. 0,7,…,56 → 7. */
function rangeStep(values: number[], spec: Bounds): number | null {
  if (values.length < 2 || values[0] !== spec.min) return null;
  const step = values[1] - values[0];
  if (step < 2) return null;
  const expected: number[] = [];
  for (let v = spec.min; v <= spec.max; v += step) expected.push(v);
  return expected.length === values.length && expected.every((v, i) => v === values[i]) ? step : null;
}

/**
 * Recognise an even step over the whole range, e.g. minutes 0,15,30,45 → 15. The step must divide the range
 * (60 minutes, 24 hours), or the gap from the last value back to the first is shorter: *​/7 runs at 56 and then 0.
 */
function evenStep(values: number[], spec: Bounds): number | null {
  const step = rangeStep(values, spec);
  return step && (spec.max - spec.min + 1) % step === 0 ? step : null;
}

const ordinal = (n: number) => {
  const tens = n % 100;
  const suffix = tens >= 11 && tens <= 13 ? "th" : (["th", "st", "nd", "rd"][n % 10] ?? "th");
  return `${n}${suffix}`;
};

/** "every 7th minute from 0 (0, 7, 14 … 56)" for a step that does not divide the range; null otherwise. */
function unevenStep(values: number[], spec: Bounds & { role: Role }): string | null {
  const step = rangeStep(values, spec);
  if (!step || evenStep(values, spec) || values.length < 4) return null;
  return `every ${ordinal(step)} ${spec.role} from ${values[0]} (${values.slice(0, 3).join(", ")} … ${values[values.length - 1]})`;
}

const BOUNDS: Record<Role, Bounds> = {
  second: { min: 0, max: 59 },
  minute: { min: 0, max: 59 },
  hour: { min: 0, max: 23 },
  dom: { min: 1, max: 31 },
  month: { min: 1, max: 12 },
  dow: { min: 0, max: 6 },
  year: { min: 1970, max: 2199 },
};

function specialMeaning(special: DomSpecial | DowSpecial): string {
  switch (special.kind) {
    case "last":
      return special.offset === 0
        ? "the last day of the month"
        : `${special.offset} day${special.offset === 1 ? "" : "s"} before the last day of the month`;
    case "lastWeekday":
      return "the last weekday (Monday to Friday) of the month";
    case "nearestWeekday":
      return `the weekday (Monday to Friday) nearest day ${special.day} of the month, without leaving the month`;
    case "lastOf":
      return `the last ${DAY_FULL[special.dow]} of the month`;
    case "nth":
      return `the ${["first", "second", "third", "fourth", "fifth"][special.n - 1]} ${DAY_FULL[special.dow]} of the month`;
  }
}

function fieldMeaning(field: Omit<CronField, "meaning" | "label">): string {
  if (field.none) return "no specific value (?)";
  if (field.special) return specialMeaning(field.special);
  const role = field.role;
  const label = { second: "second", minute: "minute", hour: "hour", dom: "day of month", month: "month", dow: "day of week", year: "year" }[role];
  if (field.any) return `every ${label}`;
  const bounds = { ...BOUNDS[role], role };
  const timed = role === "minute" || role === "hour" || role === "second";
  const step = timed ? evenStep(field.values, bounds) : null;
  if (step) return `every ${step} ${role}s`;
  const uneven = timed ? unevenStep(field.values, bounds) : null;
  if (uneven) return uneven;
  const name =
    role === "month" ? (n: number) => MONTH_FULL[n - 1] : role === "dow" ? (n: number) => DAY_FULL[n] : (n: number) => String(n);
  return list(runs(field.values, name));
}

type Named = Partial<Record<Role, CronField>> & { minute: CronField; hour: CronField; dom: CronField; month: CronField; dow: CronField };

function named(fields: CronField[]): Named {
  return Object.fromEntries(fields.map((f) => [f.role, f])) as Named;
}

const restricted = (f: CronField) => !f.any && !f.none;

/**
 * Standard cron runs the job when either restricted day field matches. Vixie cron (and cronie) only apply that OR
 * rule when neither field starts with "*": *​/2 in one of them makes both fields have to match. Spring always needs
 * both. Quartz and EventBridge leave one field as "?".
 */
function dayMatchOf(format: CronFormat, dom: CronField, dow: CronField): Cron["dayMatch"] {
  if (!restricted(dom) || !restricted(dow)) return null;
  if (format === "spring") return "both";
  return dom.raw.startsWith("*") || dow.raw.startsWith("*") ? "both" : "either";
}

function timePhrase(f: Named): string {
  const { minute, hour } = f;
  const minuteStep = evenStep(minute.values, BOUNDS.minute);
  const hourStep = evenStep(hour.values, BOUNDS.hour);
  const minuteUneven = unevenStep(minute.values, { ...BOUNDS.minute, role: "minute" });
  const hourUneven = unevenStep(hour.values, { ...BOUNDS.hour, role: "hour" });

  if (minute.any && hour.any) return "Every minute";
  if (minuteStep && hour.any) return `Every ${minuteStep} minutes`;
  if (minuteUneven && hour.any) return `Every ${minuteUneven.slice("every ".length)} of every hour`;
  if (minute.values.length === 1 && hour.values.length === 1 && !hour.any) return `At ${pad(hour.values[0])}:${pad(minute.values[0])}`;
  if (minute.values.length === 1 && hour.any) {
    return minute.values[0] === 0 ? "Every hour, on the hour" : `At minute ${minute.values[0]} of every hour`;
  }
  if (minute.values.length === 1 && hourStep) return `At minute ${minute.values[0]}, every ${hourStep} hours`;
  if (minute.values.length === 1 && hour.values.length <= 6) {
    return `At ${list(hour.values.map((h) => `${pad(h)}:${pad(minute.values[0])}`))}`;
  }
  const minutePart = minute.any ? "every minute" : minuteStep ? `every ${minuteStep} minutes` : (minuteUneven ?? `minute ${minute.meaning}`);
  const hourPart = hour.any ? "every hour" : hourStep ? `every ${hourStep} hours` : (hourUneven ?? `hours ${hour.meaning}`);
  return minute.values.length === 1 && minute.values[0] === 0 ? `On the hour, during ${hourPart}` : `At ${minutePart}, during ${hourPart}`;
}

function summarise(format: CronFormat, f: Named, dayMatch: Cron["dayMatch"]): string {
  let time = timePhrase(f);
  const second = f.second;
  if (second && !(second.values.length === 1 && second.values[0] === 0)) {
    const secondStep = evenStep(second.values, BOUNDS.second);
    const secondPart = second.any
      ? "Every second"
      : secondStep
        ? `Every ${secondStep} seconds`
        : second.values.length === 1
          ? `At second ${second.values[0]}`
          : `At seconds ${second.meaning}`;
    time = f.minute.any && f.hour.any ? secondPart : `${secondPart}, ${time.charAt(0).toLowerCase()}${time.slice(1)}`;
  } else if (second && second.values.length === 1 && f.minute.any && f.hour.any) {
    time = "Every minute, at second 0";
  }

  const { dom, dow, month, year } = f;
  const domText = dom.special ? `on ${specialMeaning(dom.special)}` : `on day ${dom.meaning} of the month`;
  const dowText = dow.special ? `on ${specialMeaning(dow.special)}` : `on ${dow.meaning}`;
  let days: string;
  if (!restricted(dom) && !restricted(dow)) days = "every day";
  else if (restricted(dom) && !restricted(dow)) days = domText;
  else if (!restricted(dom) && restricted(dow)) days = dowText;
  else if (dayMatch === "both") {
    days =
      format === "spring"
        ? `${domText}, but only when that day is also ${dow.special ? specialMeaning(dow.special) : dow.meaning} (Spring needs both day fields to match)`
        : `${domText}, but only when that day is also ${dow.meaning} (a day field starting with * makes both day fields have to match)`;
  } else days = `${domText} or ${dowText} (either day field matching is enough)`;

  const months = month.any ? "" : `, in ${month.meaning}`;
  const years = !year || year.any ? "" : `, in ${year.values.length === 1 ? year.values[0] : list(runs(year.values, String))}`;
  return `${time}, ${days}${months}${years}.`;
}

/* ------------------------------------------------------------------ */
/* Parsing a whole expression                                          */
/* ------------------------------------------------------------------ */

function buildCron(format: CronFormat, parts: string[], layout: FieldSpec[]): Cron | { error: string } {
  const warnings: string[] = [];
  const fields: CronField[] = [];
  for (let i = 0; i < layout.length; i++) {
    const spec = layout[i];
    const raw = parts[i] ?? "*";
    let field: Omit<CronField, "meaning">;
    const special = spec.role === "dom" || spec.role === "dow" ? parseSpecial(raw, spec, format, warnings) : null;
    if (typeof special === "string") return { error: special };
    if (special && (special.none || special.special)) {
      field = {
        role: spec.role,
        label: spec.label,
        raw,
        values: [],
        any: !!special.none,
        none: special.none,
        special: special.special,
      };
    } else if (special && special.values) {
      field = { role: spec.role, label: spec.label, raw, values: special.values, any: false };
    } else {
      if (raw.includes("?")) return { error: `${spec.label}: "?" is only allowed on its own in the day-of-month or day-of-week field.` };
      const parsed = parseField(raw, spec);
      if (typeof parsed === "string") return { error: parsed };
      const values = spec.role === "dow" ? normaliseDow(parsed, spec) : parsed;
      const any = raw === "*" || raw === "*/1";
      field = { role: spec.role, label: spec.label, raw, values, any };
    }
    fields.push({ ...field, meaning: fieldMeaning(field) });
  }

  const f = named(fields);
  if (format === "eventbridge" || format === "quartz") {
    const where = format === "eventbridge" ? "EventBridge" : "Quartz";
    if (f.dom.none && f.dow.none) return { error: `${where}: only one of day of month and day of week can be "?"; put a value or * in the other.` };
    if (!f.dom.none && !f.dow.none) {
      return {
        error: `${where} needs "?" in either day of month or day of week: you cannot set both. For example ${
          format === "eventbridge" ? "cron(0 10 * * ? *)" : "0 0 10 * * ?"
        }.`,
      };
    }
  }
  const dayMatch = dayMatchOf(format, f.dom, f.dow);
  const expression = parts.join(" ");
  return { kind: "cron", format, expression, fields, summary: summarise(format, f, dayMatch), dayMatch, warnings };
}

const COUNT_HELP: Record<CronFormat, (n: number) => string> = {
  standard: (n) =>
    `A standard cron expression has 5 fields (minute, hour, day of month, month, day of week). This one has ${n}.`,
  eventbridge: (n) =>
    `An EventBridge cron expression has 6 fields (minutes, hours, day of month, month, day of week, year). This one has ${n}.`,
  quartz: (n) =>
    `A Quartz cron expression has 6 or 7 fields (seconds, minutes, hours, day of month, month, day of week, and an optional year). This one has ${n}.`,
  spring: (n) =>
    `A Spring cron expression has 6 fields (second, minute, hour, day of month, month, day of week). This one has ${n}.`,
};

/** Parse as one format. */
export function parseAs(input: string, format: CronFormat): Schedule | { error: string } {
  let trimmed = input.trim();
  if (!trimmed) return { error: "Enter a cron expression, for example 0 2 * * *." };
  const lower = trimmed.toLowerCase();

  if (format === "eventbridge") {
    if (lower.startsWith("rate(")) return parseRate(trimmed);
    const wrapped = /^cron\(([\s\S]*)\)$/i.exec(trimmed);
    if (wrapped) trimmed = wrapped[1].trim();
    else if (lower.startsWith("cron(")) return { error: 'The expression starts with "cron(" but has no closing ")".' };
  }

  if (trimmed.startsWith("@")) {
    if (lower === "@reboot") return { error: "@reboot runs once at start-up, so it has no schedule to explain." };
    if (format === "standard" && MACROS[lower]) trimmed = MACROS[lower];
    else if (format === "spring" && SPRING_MACROS[lower]) trimmed = SPRING_MACROS[lower];
    else return { error: `${formatLabel(format)} does not document the ${trimmed} shortcut.` };
  }

  const parts = trimmed.split(/\s+/);
  const hashed = parts.find((part) => /^H(?:\(\d+-\d+\))?(?:\/\d+)?$/.test(part));
  if (hashed)
    return {
      error: `${hashed} is Jenkins syntax. Jenkins picks the value from the job's name, to spread jobs out, so the exact times cannot be read from the expression. To see an example, write * in place of H in a step (*/15) and a number anywhere else.`,
    };
  const layout = LAYOUTS[format];
  const ok = format === "quartz" ? parts.length === 6 || parts.length === 7 : parts.length === layout.length;
  if (!ok) return { error: COUNT_HELP[format](parts.length) };
  return buildCron(format, parts, format === "quartz" ? layout.slice(0, parts.length) : layout);
}

function parseRate(input: string): RateSchedule | { error: string } {
  const m = /^rate\(\s*(\S+)\s+(\S+)\s*\)$/i.exec(input.trim());
  if (!m) return { error: "A rate expression looks like rate(5 minutes): a value and a unit inside rate( )." };
  if (!/^\d+$/.test(m[1]) || Number(m[1]) < 1) return { error: `The value in a rate expression must be a positive whole number, not "${m[1]}".` };
  const value = Number(m[1]);
  const unitText = m[2].toLowerCase();
  const unit = ({ minute: "minute", minutes: "minute", hour: "hour", hours: "hour", day: "day", days: "day" } as const)[
    unitText as "minute"
  ];
  if (!unit) return { error: `"${m[2]}" is not a rate unit. Use minutes, hours or days.` };
  const plural = unitText.endsWith("s");
  const warnings: string[] = [];
  if (value > 1 && !plural) return { error: `rate(${value} ${unitText}) is not valid: use the plural, rate(${value} ${unitText}s).` };
  if (value === 1 && plural) {
    warnings.push(
      `EventBridge scheduled rules need the singular for a value of 1, rate(1 ${unit}); EventBridge Scheduler lists only plural units.`,
    );
  } else if (value === 1) {
    warnings.push(`EventBridge Scheduler's documentation lists only plural units, rate(1 ${unit}s); scheduled rules use rate(1 ${unit}).`);
  }
  const seconds = value * { minute: 60, hour: 3600, day: 86_400 }[unit];
  const summary = `Every ${value === 1 ? unit : `${value} ${unit}s`}, counted from when the schedule starts, not from the clock.`;
  return { kind: "rate", format: "eventbridge", expression: `rate(${value} ${unitText})`, value, unit, seconds, summary, warnings };
}

/** Guess the format from the expression, with the reason shown to the reader. */
export function detectFormat(input: string): { format: CronFormat; reason: string } {
  const trimmed = input.trim();
  const lower = trimmed.toLowerCase();
  if (lower.startsWith("cron(")) return { format: "eventbridge", reason: 'It is wrapped in "cron( )", the EventBridge form.' };
  if (lower.startsWith("rate(")) return { format: "eventbridge", reason: 'It is a "rate( )" expression, used by EventBridge.' };
  if (lower.startsWith("@")) return { format: "standard", reason: "A shortcut such as @daily is read as standard cron." };
  const parts = trimmed.split(/\s+/);
  if (parts.length === 7) return { format: "quartz", reason: "7 fields: seconds first and a year last, the Quartz form." };
  if (parts.length === 6) {
    if (parts[2] === "?" || parts[4] === "?") {
      return { format: "eventbridge", reason: '6 fields with "?" in the 3rd or 5th field, where EventBridge puts its day fields.' };
    }
    if (parts[3] === "?" || parts[5] === "?") {
      return { format: "quartz", reason: '6 fields with "?" in a day field after a seconds field, the Quartz form.' };
    }
    if (/^(19|2[01])\d\d(?:[-,/].*)?$/.test(parts[5])) {
      return { format: "eventbridge", reason: "6 fields ending in a year, the EventBridge form." };
    }
    return { format: "spring", reason: '6 fields with seconds first and no "?", the Spring @Scheduled form (Quartz would need a "?").' };
  }
  return { format: "standard", reason: "5 fields, the standard crontab form." };
}

/** What stands around the expression when a whole line is pasted from a crontab or a config file. */
export interface CronJob {
  /** The command after the five fields. */
  command?: string;
  /** The account column of /etc/crontab and /etc/cron.d. */
  user?: string;
  /** From a CRON_TZ= or TZ= prefix. */
  zone?: string;
}

const CONFIG_KEY = /^(?:-\s*)?["']?(?:cron|schedule|schedule_expression|scheduleExpression|cronExpression|expression)["']?\s*[:=]\s*/i;
const FIELD_TOKEN = /^(?:[\d*?/,\-LW#]|(?:sun|mon|tue|wed|thu|fri|sat|jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)(?![a-z]))+$/i;

/**
 * Takes the expression out of the line it was copied with: a crontab entry with its command, a CRON_TZ= prefix,
 * or `- cron: "0 2 * * *"` from a workflow, a CronJob or Terraform. Text that is only an expression comes back as it is.
 */
export function readCronLine(input: string): { expression: string; job?: CronJob } {
  let text = input.trim();
  const scheduled = /@Scheduled\([^)]*?cron\s*=\s*"([^"]+)"/.exec(text);
  if (scheduled) return { expression: scheduled[1] };
  if (CONFIG_KEY.test(text)) {
    text = text.replace(CONFIG_KEY, "");
    const quoted = /^(["'])(.*?)\1/.exec(text);
    text = quoted ? quoted[2] : text.replace(/\s+#.*$/, "").replace(/,$/, "");
  } else {
    const quoted = /^(["'])(.*)\1$/.exec(text);
    if (quoted) text = quoted[2];
  }
  text = text.trim();

  const job: CronJob = {};
  const zone = /^(?:CRON_)?TZ=(\S+)\s+/.exec(text);
  if (zone) {
    job.zone = zone[1];
    text = text.slice(zone[0].length);
  }

  // Five fields (or a macro) and then something that cannot be a sixth field: the rest is the command.
  const line = /^(@\w+|(?:\S+\s+){4}\S+)\s+(\S[\s\S]*)$/.exec(text);
  const rest = line?.[2] ?? "";
  if (line && !/^(?:cron|rate)\(/i.test(text) && !FIELD_TOKEN.test(rest.split(/\s+/)[0]) && !line[1].split(/\s+/).some((field) => !field.startsWith("@") && !FIELD_TOKEN.test(field))) {
    text = line[1];
    // In /etc/crontab a plain word comes before the command, which is then nearly always a path.
    const user = /^([a-z_][\w-]*)\s+(\/[\s\S]*)$/i.exec(rest);
    if (user) job.user = user[1];
    job.command = user ? user[2] : rest;
  }
  return Object.keys(job).length > 0 ? { expression: text, job } : { expression: text };
}

/** In a crontab, an unescaped % ends the command: the rest is sent to it as input. */
const hasBarePercent = (command: string) => /(?:^|[^\\])%/.test(command);

/** Parse with a chosen format, or work it out from the expression when the choice is "auto". */
export function parseSchedule(input: string, choice: FormatChoice = "auto"): Parsed {
  const { expression, job } = readCronLine(input);
  const result = parseExpression(expression, choice);
  if ("error" in result || !job) return result;
  const warnings = [...result.warnings];
  if (job.command && hasBarePercent(job.command))
    warnings.push("The command has a % that is not escaped. In a crontab, % ends the command and the rest is sent to it as input. Write \\% instead, as in date +\\%F.");
  if (job.zone && !isTimeZone(job.zone)) warnings.push(`"${job.zone}" is not a time zone this browser knows, so the times below use the zone picked there.`);
  return { ...result, warnings, job };
}

function parseExpression(input: string, choice: FormatChoice): Parsed {
  if (choice !== "auto") {
    const result = parseAs(input, choice);
    return "error" in result ? result : { ...result, detected: `Read as ${formatLabel(choice)}, as selected.` };
  }
  const parts = input.trim().split(/\s+/);
  if (!input.trim().startsWith("@") && !/^(cron|rate)\(/i.test(input.trim()) && input.trim() && (parts.length < 5 || parts.length > 7)) {
    return {
      error: `Enter 5 fields (standard cron), 6 (EventBridge, Quartz or Spring) or 7 (Quartz with a year). This one has ${parts.length}.`,
    };
  }
  const { format, reason } = detectFormat(input);
  const result = parseAs(input, format);
  return "error" in result ? result : { ...result, detected: reason };
}

/** Standard five-field cron only (kept for the existing callers). */
export function parseCron(input: string): Cron | { error: string } {
  const result = parseAs(input, "standard");
  return result as Cron | { error: string };
}

/* ------------------------------------------------------------------ */
/* Conversion                                                          */
/* ------------------------------------------------------------------ */

export interface Conversion {
  format: CronFormat;
  expression?: string;
  /** Why there is no exact equivalent. */
  reason?: string;
}

function renderValues(values: number[], role: Role, target: CronFormat, offset = 0): string {
  const b = BOUNDS[role];
  if (role !== "dow" && values.length === b.max - b.min + 1) return "*";
  if (role === "dow" && values.length === 7) return "*";
  if (role !== "dow") {
    const step = rangeStep(values, b);
    if (step) return target === "eventbridge" || target === "quartz" ? `${b.min}/${step}` : `*/${step}`;
  }
  const shifted = values.map((v) => v + offset);
  const out: string[] = [];
  for (let i = 0; i < shifted.length; ) {
    let j = i;
    while (j + 1 < shifted.length && shifted[j + 1] === shifted[j] + 1) j++;
    out.push(j - i >= 2 ? `${shifted[i]}-${shifted[j]}` : shifted.slice(i, j + 1).join(","));
    i = j + 1;
  }
  return out.join(",");
}

function renderSpecial(special: DomSpecial | DowSpecial, target: CronFormat): string {
  const day = (d: number) => String(target === "eventbridge" || target === "quartz" ? d + 1 : d);
  switch (special.kind) {
    case "last":
      return special.offset === 0 ? "L" : `L-${special.offset}`;
    case "lastWeekday":
      return "LW";
    case "nearestWeekday":
      return `${special.day}W`;
    case "lastOf":
      return `${day(special.dow)}L`;
    case "nth":
      return `${day(special.dow)}#${special.n}`;
  }
}

/** An exact equivalent of `cron` in `target`, or the reason there is none. */
export function convert(cron: Cron, target: CronFormat): Conversion {
  const f = named(cron.fields);
  const name = formatLabel(target);
  const hasSeconds = target === "quartz" || target === "spring";
  if (!hasSeconds && f.second && !(f.second.values.length === 1 && f.second.values[0] === 0)) {
    return { format: target, reason: `It runs at second ${f.second.raw}, and ${name} has no seconds field.` };
  }
  if ((target === "standard" || target === "spring") && f.year && !f.year.any) {
    return { format: target, reason: `It is limited to certain years, and ${name} has no year field.` };
  }
  if (target === "quartz" && f.year && !f.year.any && f.year.values.some((y) => y > 2099)) {
    return { format: target, reason: "Quartz years stop at 2099." };
  }
  const specials = [f.dom.special, f.dow.special].filter(Boolean) as (DomSpecial | DowSpecial)[];
  if (target === "standard" && specials.length > 0) {
    return { format: target, reason: "It uses L, W or #, which standard cron does not have." };
  }
  if (target === "eventbridge" && specials.some((s) => (s.kind === "last" && s.offset > 0) || s.kind === "lastWeekday")) {
    return { format: target, reason: "AWS does not document L-n or LW for EventBridge." };
  }

  const domR = restricted(f.dom);
  const dowR = restricted(f.dow);
  let dom: string;
  let dow: string;
  const domText = () => (f.dom.special ? renderSpecial(f.dom.special, target) : renderValues(f.dom.values, "dom", target));
  const dowText = () =>
    f.dow.special
      ? renderSpecial(f.dow.special, target)
      : renderValues(f.dow.values, "dow", target, target === "eventbridge" || target === "quartz" ? 1 : 0);
  if (domR && dowR) {
    if (cron.dayMatch === "both" && target === "spring") {
      dom = domText();
      dow = dowText();
    } else {
      return {
        format: target,
        reason:
          cron.dayMatch === "either"
            ? `Both day fields are set and either one matching is enough; ${name} ${target === "spring" ? "needs both to match" : target === "standard" ? "reads this differently" : 'needs "?" in one of them'}.`
            : `Both day fields are set and both must match; ${name} ${target === "standard" ? "only does that when a day field starts with *" : 'needs "?" in one of them'}.`,
      };
    }
  } else {
    const question = target === "eventbridge" || target === "quartz";
    dom = domR ? domText() : question && !dowR ? "*" : question ? "?" : "*";
    dow = dowR ? dowText() : question ? "?" : "*";
  }
  const minute = renderValues(f.minute.values, "minute", target);
  const hour = renderValues(f.hour.values, "hour", target);
  const month = renderValues(f.month.values, "month", target);
  const second = f.second ? renderValues(f.second.values, "second", target) : "0";
  const year = f.year && !f.year.any ? renderValues(f.year.values, "year", target) : "*";
  let expression: string;
  switch (target) {
    case "standard":
      expression = [minute, hour, dom, month, dow].join(" ");
      break;
    case "eventbridge":
      expression = `cron(${[minute, hour, dom, month, dow, year].join(" ")})`;
      break;
    case "quartz":
      expression = [second, minute, hour, dom, month, dow, ...(f.year && !f.year.any ? [year] : [])].join(" ");
      break;
    case "spring":
      expression = [second, minute, hour, dom, month, dow].join(" ");
      break;
  }
  return { format: target, expression };
}

/* ------------------------------------------------------------------ */
/* Time zones                                                          */
/* ------------------------------------------------------------------ */

/** Used when the browser cannot list its time zones. */
export const FALLBACK_TIME_ZONES = [
  "UTC",
  "America/Los_Angeles",
  "America/Denver",
  "America/Chicago",
  "America/New_York",
  "America/Sao_Paulo",
  "Europe/London",
  "Europe/Paris",
  "Europe/Berlin",
  "Africa/Johannesburg",
  "Asia/Dubai",
  "Asia/Kolkata",
  "Asia/Singapore",
  "Asia/Tokyo",
  "Australia/Sydney",
  "Pacific/Auckland",
];

/** IANA time zones the browser knows, UTC first. */
export function timeZones(): string[] {
  try {
    const supported = (Intl as unknown as { supportedValuesOf?: (key: string) => string[] }).supportedValuesOf?.("timeZone");
    if (supported && supported.length > 0) return ["UTC", ...supported.filter((z) => z !== "UTC")];
  } catch {
    // Fall through to the short list.
  }
  return FALLBACK_TIME_ZONES;
}

export function isTimeZone(zone: string): boolean {
  if (!zone || zone.length > 64) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}

export function localTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
}

const formatters = new Map<string, Intl.DateTimeFormat>();

/** The zone's offset from UTC at an instant, in milliseconds (New York in winter: −5h). */
export function zoneOffset(zone: string, instant: number): number {
  if (zone === "UTC") return 0;
  let formatter = formatters.get(zone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat("en-US", {
      timeZone: zone,
      hourCycle: "h23",
      year: "numeric",
      month: "numeric",
      day: "numeric",
      hour: "numeric",
      minute: "numeric",
      second: "numeric",
    });
    formatters.set(zone, formatter);
  }
  const parts = formatter.formatToParts(new Date(instant));
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value);
  const wall = Date.UTC(get("year"), get("month") - 1, get("day"), get("hour") % 24, get("minute"), get("second"));
  return wall - Math.floor(instant / 1000) * 1000;
}

const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;

/**
 * The instants at which a wall-clock time (given as if it were UTC) happens in a zone: none in a gap when the clocks
 * go forward, two in the repeated hour when they go back, otherwise one.
 */
export function wallToInstants(wall: number, zone: string, cache?: Map<number, [number, number]>): number[] {
  if (zone === "UTC") return [wall];
  // The offsets a day either side; at most one clock change falls between them. Cached per wall-clock hour.
  const key = Math.floor(wall / HOUR_MS);
  let pair = cache?.get(key);
  if (!pair) {
    pair = [zoneOffset(zone, key * HOUR_MS - DAY_MS), zoneOffset(zone, key * HOUR_MS + HOUR_MS + DAY_MS)];
    cache?.set(key, pair);
  }
  const [before, after] = pair;
  if (before === after) return [wall - before];
  const out = new Set<number>();
  for (const offset of [before, after]) {
    const t = wall - offset;
    if (zoneOffset(zone, t) === offset) out.add(t);
  }
  return [...out].sort((a, b) => a - b);
}

/** The instant the clocks changed, for a wall time in a gap. */
function gapEnd(wall: number, zone: string): number {
  const a = wall - zoneOffset(zone, wall - DAY_MS);
  const b = wall - zoneOffset(zone, wall + DAY_MS);
  let lo = Math.min(a, b);
  let hi = Math.max(a, b);
  const late = zoneOffset(zone, hi);
  while (hi - lo > 1) {
    const mid = Math.floor((lo + hi) / 2);
    if (zoneOffset(zone, mid) === late) hi = mid;
    else lo = mid;
  }
  return hi;
}

/* ------------------------------------------------------------------ */
/* Next runs                                                           */
/* ------------------------------------------------------------------ */

function domMatches(field: CronField, day: number, weekday: (d: number) => number, lastDay: number): boolean {
  if (field.any) return true;
  const s = field.special as DomSpecial | undefined;
  if (!s) return field.values.includes(day);
  if (s.kind === "last") return day === lastDay - s.offset;
  if (s.kind === "lastWeekday") {
    const w = weekday(lastDay);
    return day === (w === 6 ? lastDay - 1 : w === 0 ? lastDay - 2 : lastDay);
  }
  if (s.day > lastDay) return false;
  const w = weekday(s.day);
  // Nearest Monday-to-Friday day, never leaving the month (Quartz and Spring docs).
  let target = s.day;
  if (w === 6) target = s.day === 1 ? 3 : s.day - 1;
  else if (w === 0) target = s.day === lastDay ? s.day - 2 : s.day + 1;
  return day === target;
}

function dowMatches(field: CronField, day: number, weekdayOfDay: number, lastDay: number): boolean {
  if (field.any) return true;
  const s = field.special as DowSpecial | undefined;
  if (!s) return field.values.includes(weekdayOfDay);
  if (weekdayOfDay !== s.dow) return false;
  if (s.kind === "lastOf") return day + 7 > lastDay;
  return Math.ceil(day / 7) === s.n;
}

/**
 * How a scheduler treats wall-clock times that are skipped or repeated when daylight saving time starts or ends.
 * - "cron": Vixie cron and cronie, from cron(8): a job at a fixed time that falls in the skipped hour runs soon after
 *   the change, and one in the repeated hour is not run again. Jobs with "*" in the minute or hour field follow the
 *   new time.
 * - "eventbridge": EventBridge Scheduler skips a time that does not exist and, in the repeated hour, runs once at the
 *   second occurrence.
 * - "wall": every wall-clock time that exists, skipped times left out and repeated ones listed twice.
 */
export type DstRule = "cron" | "eventbridge" | "wall";

export function dstRuleFor(format: CronFormat): DstRule {
  return format === "standard" ? "cron" : format === "eventbridge" ? "eventbridge" : "wall";
}

/**
 * The next `count` times the schedule fires after `from`. `zone` is the clock the expression is read against: an IANA
 * time zone, true for UTC or false for this machine's zone. Daylight saving changes follow `dstRuleFor(format)`.
 */
export function nextRuns(cron: Cron, from: Date, count: number, zone: boolean | string = true): Date[] {
  if (count <= 0) return [];
  const tz = zone === true ? "UTC" : zone === false ? localTimeZone() : zone;
  const f = named(cron.fields);
  const unit = f.second ? 1000 : 60_000;
  const rule = dstRuleFor(cron.format);
  const fixedTime = !f.minute.raw.startsWith("*") && !f.hour.raw.startsWith("*");
  const fromMs = from.getTime();
  const offsetNow = zoneOffset(tz, fromMs);
  // Near a clock change, start a little earlier so a repeated hour after `from` is not missed.
  const back = zoneOffset(tz, fromMs - 4 * HOUR_MS) !== zoneOffset(tz, fromMs + 4 * HOUR_MS) ? 4 * HOUR_MS : 0;
  let cursor = Math.floor((fromMs + offsetNow - back) / unit) * unit + unit;
  const lastYear = new Date(cursor).getUTCFullYear() + 400;

  const found = new Set<number>();
  const offsets = new Map<number, [number, number]>();
  let stopAt = Infinity;
  const dayOk = (y: number, m: number, d: number) => {
    const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
    const weekday = (day: number) => new Date(Date.UTC(y, m - 1, day)).getUTCDay();
    const domOk = domMatches(f.dom, d, weekday, lastDay);
    const dowOk = dowMatches(f.dow, d, weekday(d), lastDay);
    if (!restricted(f.dom) && !restricted(f.dow)) return true;
    if (!restricted(f.dom)) return dowOk;
    if (!restricted(f.dow)) return domOk;
    return cron.dayMatch === "both" ? domOk && dowOk : domOk || dowOk;
  };

  for (let guard = 0; guard < 2_000_000 && cursor <= stopAt; guard++) {
    const d = new Date(cursor);
    const y = d.getUTCFullYear();
    const m = d.getUTCMonth() + 1;
    const day = d.getUTCDate();
    const h = d.getUTCHours();
    const mi = d.getUTCMinutes();
    if (y > lastYear) break;
    if (f.year && !f.year.any && !f.year.values.includes(y)) {
      if (y > f.year.values[f.year.values.length - 1]) break;
      cursor = Date.UTC(y + 1, 0, 1);
      continue;
    }
    if (!f.month.values.includes(m)) {
      cursor = Date.UTC(y, m, 1);
      continue;
    }
    if (!dayOk(y, m, day)) {
      cursor = Date.UTC(y, m - 1, day + 1);
      continue;
    }
    if (!f.hour.values.includes(h)) {
      cursor = Date.UTC(y, m - 1, day, h + 1);
      continue;
    }
    if (!f.minute.values.includes(mi)) {
      cursor = Date.UTC(y, m - 1, day, h, mi + 1);
      continue;
    }
    if (f.second && !f.second.values.includes(d.getUTCSeconds())) {
      cursor += 1000;
      continue;
    }

    let instants = wallToInstants(cursor, tz, offsets);
    if (instants.length === 0) {
      instants = rule === "cron" && fixedTime ? [gapEnd(cursor, tz)] : [];
    } else if (instants.length === 2) {
      if (rule === "eventbridge") instants = [instants[1]];
      else if (rule === "cron" && fixedTime) instants = [instants[0]];
    }
    for (const t of instants) if (t > fromMs) found.add(t);
    if (found.size >= count) {
      // Later wall-clock times can only happen earlier than kth when the clocks go back close by.
      const kth = [...found].sort((a, b) => a - b)[count - 1];
      const changeNear = zoneOffset(tz, kth - 4 * HOUR_MS) !== zoneOffset(tz, kth + 4 * HOUR_MS);
      stopAt = kth + zoneOffset(tz, kth) + (changeNear ? 4 * HOUR_MS : 0);
    }
    cursor += unit;
  }
  return [...found]
    .sort((a, b) => a - b)
    .slice(0, count)
    .map((t) => new Date(t));
}
