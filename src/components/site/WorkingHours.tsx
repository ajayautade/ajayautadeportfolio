"use client";

import { useEffect, useState } from "react";
import { site } from "@/lib/site";
import { hoursIn, type ZoneHours } from "@/lib/working-hours";

const shiftNote = (shift: ZoneHours["dayShift"]) => (shift === -1 ? " (day before)" : shift === 1 ? " (next day)" : "");

/**
 * Working hours in IST, converted into the visitor's own zone and a few common ones.
 * The IST line is rendered on the server; the conversions are worked out in the browser for
 * today's date, so daylight saving is always current. Renders nothing while site.workingHours.start is empty.
 */
export default function WorkingHours({ className = "" }: { className?: string }) {
  const { days, start, end } = site.workingHours;
  const [rows, setRows] = useState<ZoneHours[] | null>(null);

  useEffect(() => {
    if (!start) return;
    const own = Intl.DateTimeFormat().resolvedOptions().timeZone;
    const known = ["Asia/Kolkata", "America/Los_Angeles", "America/New_York", "Europe/London", "Europe/Berlin"];
    const targets = [
      ...(own && !known.includes(own) ? [{ id: own, label: "Your time" }] : []),
      { id: "America/Los_Angeles", label: "US Pacific" },
      { id: "America/New_York", label: "US Eastern" },
      { id: "Europe/London", label: "UK" },
      { id: "Europe/Berlin", label: "Central Europe" },
    ];
    // Computed after mount on purpose: it depends on today's date and the visitor's zone.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setRows(hoursIn(start, end, new Date(), targets));
  }, [start, end]);

  if (!start) return null;

  return (
    <section aria-labelledby="working-hours-heading" className={className}>
      <h2 id="working-hours-heading" className="type-eyebrow text-text-tertiary">
        Working hours
      </h2>
      <p className="mt-3 text-text-secondary">
        {days ? `${days}, ` : ""}
        <span className="font-mono text-text-primary">
          {start}–{end}
        </span>{" "}
        India time (IST, UTC+5:30).
      </p>
      {rows && (
        <dl className="mt-4 border-t border-border text-sm">
          {rows.map((row) => (
            <div key={row.timeZone} className="flex justify-between gap-4 border-b border-border py-2.5">
              <dt className="text-text-secondary">{row.label}</dt>
              <dd className="font-mono text-text-primary">
                {row.start}–{row.end}
                <span className="font-sans text-text-tertiary">{shiftNote(row.dayShift)}</span>
              </dd>
            </div>
          ))}
        </dl>
      )}
    </section>
  );
}
