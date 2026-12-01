/**
 * Converts working hours set in India Standard Time into other time zones for a given date.
 * IST is UTC+5:30 all year (India has no daylight saving), so the UTC instants are exact;
 * the target zones' daylight saving is handled by Intl for the date passed in.
 */

export const IST_OFFSET_MINUTES = 5 * 60 + 30;

export const zones = [
  { id: "America/Los_Angeles", label: "US Pacific" },
  { id: "America/New_York", label: "US Eastern" },
  { id: "Europe/London", label: "UK" },
  { id: "Europe/Berlin", label: "Central Europe" },
] as const;

/** "09:30" → 570, or null if it isn't a valid 24-hour HH:MM time. */
export function parseTime(value: string): number | null {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(value.trim());
  return match ? Number(match[1]) * 60 + Number(match[2]) : null;
}

/** The UTC instant of an IST wall-clock time on the IST calendar day that contains `on`. */
export function istToUtc(minutes: number, on: Date): Date {
  const istNow = new Date(on.getTime() + IST_OFFSET_MINUTES * 60_000);
  const utcMidnightOfIstDay = Date.UTC(istNow.getUTCFullYear(), istNow.getUTCMonth(), istNow.getUTCDate());
  return new Date(utcMidnightOfIstDay + (minutes - IST_OFFSET_MINUTES) * 60_000);
}

const dayKey = (instant: Date, timeZone: string) =>
  new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(instant);

const clock = (instant: Date, timeZone: string) =>
  new Intl.DateTimeFormat("en-GB", { timeZone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(instant);

export interface ZoneHours {
  label: string;
  timeZone: string;
  start: string;
  end: string;
  /** -1 when the zone's start falls on the previous calendar day compared with India, +1 on the next. */
  dayShift: -1 | 0 | 1;
}

/** Start and end of the IST working day in each zone, for the date `on`. Null if the times are invalid. */
export function hoursIn(
  start: string,
  end: string,
  on: Date,
  targets: readonly { id: string; label: string }[] = zones,
): ZoneHours[] | null {
  const startMin = parseTime(start);
  const endMin = parseTime(end);
  if (startMin === null || endMin === null || endMin <= startMin) return null;
  const from = istToUtc(startMin, on);
  const to = istToUtc(endMin, on);
  const istDay = dayKey(from, "Asia/Kolkata");
  return targets.map((zone) => {
    const zoneDay = dayKey(from, zone.id);
    const dayShift = zoneDay < istDay ? -1 : zoneDay > istDay ? 1 : 0;
    return { label: zone.label, timeZone: zone.id, start: clock(from, zone.id), end: clock(to, zone.id), dayShift };
  });
}
