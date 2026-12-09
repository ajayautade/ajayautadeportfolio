"use client";

import { useMemo, useRef, useState } from "react";
import { Plus, X } from "lucide-react";
import {
  achievedAvailability,
  allowedDowntime,
  allowedSeconds,
  budgetStatus,
  burnRateAlerts,
  combinedAvailability,
  formatDuration,
  formatPercent,
  MAX_COPIES,
  monthlyDowntime,
  MONTH_VARIANTS,
  nines,
  parseIncidentMinutes,
  parseTarget,
  REVERSE_PERIODS,
  TARGET_PRESETS,
  WINDOW_PRESETS,
  windowElapsed,
} from "@/lib/error-budget";
import { trackEvent } from "@/lib/track";
import { FieldLabel, inputClass, Row } from "./fields";
import ResultActions, { useSharedHash } from "./ResultActions";

interface ComponentRow {
  name: string;
  availability: string;
  copies: string;
}

const DEFAULT_TARGET = "99.9";
const DEFAULT_WINDOW = "30";
const DEFAULT_INCIDENTS = ["12", "8"];
const DEFAULT_ELAPSED = "10";
/** Example values only: replace them with your own components' measured or promised availability. */
const DEFAULT_COMPONENTS: ComponentRow[] = [
  { name: "Load balancer", availability: "99.99", copies: "1" },
  { name: "App servers", availability: "99.5", copies: "2" },
  { name: "Database", availability: "99.95", copies: "1" },
];
const MAX_ROWS = 20;
const DEFAULT_DOWNTIME = "43m";
const DEFAULT_REVERSE_PERIOD = "month";

const SHARE_KEYS = ["t", "w", "e", "i", "c", "d", "p"];

/** A share of the budget or of requests, as a readable percentage: 0.02 → "2%", 0.0144 → "1.44%". */
const percentOf = (fraction: number) => `${Number((fraction * 100).toPrecision(4))}%`;

const windowLabel = (seconds: number) =>
  seconds % 86_400 === 0 ? `${seconds / 86_400}d` : seconds % 3600 === 0 ? `${seconds / 3600}h` : `${seconds / 60}m`;

const chip = (active: boolean) =>
  `tech-pill min-h-9 font-mono normal-case tracking-normal transition-colors ${
    active ? "bg-text-primary text-bg" : "hover:text-text-primary"
  }`;

const num = (s: string) => (s.trim() === "" ? NaN : Number(s.trim().replace(/\s*%$/, "")));

export default function ErrorBudgetCalculator() {
  const [target, setTarget] = useState(DEFAULT_TARGET);
  const [windowDays, setWindowDays] = useState(DEFAULT_WINDOW);
  const [incidents, setIncidents] = useState<string[]>(DEFAULT_INCIDENTS);
  const [elapsed, setElapsed] = useState(DEFAULT_ELAPSED);
  const [components, setComponents] = useState<ComponentRow[]>(DEFAULT_COMPONENTS);
  const [downtimeInput, setDowntimeInput] = useState(DEFAULT_DOWNTIME);
  const [reversePeriod, setReversePeriod] = useState(DEFAULT_REVERSE_PERIOD);
  const used = useRef(false);

  function touch() {
    if (!used.current) {
      used.current = true;
      trackEvent("tool_used", { tool: "error-budget" });
    }
  }

  useSharedHash(SHARE_KEYS, (params) => {
    const t = params.get("t");
    if (t && t.length <= 12 && !("error" in parseTarget(t))) setTarget(t);
    const w = params.get("w");
    if (w && /^\d{1,3}$/.test(w)) setWindowDays(w);
    const e = params.get("e");
    if (e !== null && e.length <= 8 && (e === "" || Number.isFinite(Number(e)))) setElapsed(e);
    const i = params.getAll("i").filter((v) => v.length <= 10 && Number.isFinite(parseIncidentMinutes(v))).slice(0, MAX_ROWS);
    if (params.has("i")) setIncidents(i);
    const c = params
      .getAll("c")
      .slice(0, MAX_ROWS)
      .map((v) => v.split("~"))
      .filter((p) => p.length === 3 && p[0].length <= 40 && p[1].length <= 12 && /^\d{1,2}$/.test(p[2]))
      .map(([name, availability, copies]) => ({ name, availability, copies }));
    if (c.length > 0) setComponents(c);
    const d = params.get("d");
    if (d !== null && d.length <= 12 && Number.isFinite(parseIncidentMinutes(d))) setDowntimeInput(d);
    const p = params.get("p");
    if (p && REVERSE_PERIODS.some((period) => period.id === p)) setReversePeriod(p);
  });

  const parsed = useMemo(() => parseTarget(target), [target]);
  const targetOk = !("error" in parsed);

  const downtime = useMemo(() => (targetOk ? allowedDowntime(parsed) : []), [parsed, targetOk]);
  const variants = useMemo(() => (targetOk ? allowedDowntime(parsed, MONTH_VARIANTS) : []), [parsed, targetOk]);

  const budget = useMemo(() => {
    if (!targetOk) return null;
    const w = num(windowDays);
    const minutes = incidents.filter((m) => m.trim() !== "").map(parseIncidentMinutes);
    const e = elapsed.trim() === "" ? undefined : num(elapsed);
    return budgetStatus({ target: parsed, windowDays: w, incidentMinutes: minutes, elapsedDays: e });
  }, [parsed, targetOk, windowDays, incidents, elapsed]);

  const reversePeriodRow = REVERSE_PERIODS.find((p) => p.id === reversePeriod) ?? REVERSE_PERIODS[3];
  const reverse = useMemo(
    () => achievedAvailability(parseIncidentMinutes(downtimeInput), reversePeriodRow.seconds),
    [downtimeInput, reversePeriodRow],
  );

  const burnWindow = num(windowDays);
  const burnWindowOk = burnWindow > 0 && burnWindow <= 366;
  const burnRows = useMemo(
    () => (targetOk && burnWindowOk ? burnRateAlerts(parsed, burnWindow) : []),
    [parsed, targetOk, burnWindow, burnWindowOk],
  );

  const combined = useMemo(() => {
    const rows = components.map((c) => ({ name: c.name.trim() || "Component", a: num(c.availability), n: num(c.copies) }));
    const bad = rows.find((r) => !(r.a > 0 && r.a <= 100) || !Number.isInteger(r.n) || r.n < 1 || r.n > MAX_COPIES);
    if (rows.length === 0) return { error: "Add at least one component." };
    if (bad) return { error: `${bad.name}: availability must be above 0 and at most 100, and copies a whole number from 1 to ${MAX_COPIES}.` };
    const result = combinedAvailability(rows.map((r) => ({ name: r.name, availability: r.a / 100, copies: r.n })));
    return { ...result, rows };
  }, [components]);

  const monthRow = downtime.find((d) => d.id === "month");
  const summary = targetOk
    ? [
        `Availability target ${parsed.percent}% allows ${monthRow ? formatDuration(monthRow.allowed) : ""} of downtime per 30-day month.`,
        "error" in reverse
          ? ""
          : `${downtimeInput.trim()} of downtime over ${reversePeriodRow.label.toLowerCase()} is ${formatPercent(reverse.availability)} availability.`,
        budget && !("error" in budget)
          ? `Over a ${windowDays.trim()}-day window: ${
              budget.usedFraction === Infinity ? "over budget" : `${Math.round(budget.usedFraction * 1000) / 10}% of the error budget used`
            }${budget.burnRate !== undefined ? `, burn rate ${budget.burnRate.toFixed(2)}` : ""}.`
          : "",
        burnRows.length > 0
          ? `Burn-rate alerts over a ${windowDays.trim()}-day window: ${burnRows
              .map((r) => `${r.severity} at burn rate ${r.burnRate} (${windowLabel(r.longSeconds)}/${windowLabel(r.shortSeconds)}, error rate above ${percentOf(r.errorRate)})`)
              .join("; ")}.`
          : "",
        "error" in combined ? "" : `Combined availability of ${combined.rows.length} components: ${formatPercent(combined.combined)}.`,
      ]
        .filter(Boolean)
        .join("\n")
    : "";

  return (
    <div className="space-y-16">
      {/* 1. Allowed downtime ------------------------------------------------ */}
      <section aria-labelledby="eb-allowed" className="grid gap-x-14 gap-y-10 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <div>
          <h2 id="eb-allowed" className="type-headline text-text-primary">
            1. Allowed downtime
          </h2>
          <div className="mt-5">
            <FieldLabel htmlFor="eb-target" hint="% of time up">
              Availability target
            </FieldLabel>
            <input
              id="eb-target"
              value={target}
              onChange={(e) => {
                setTarget(e.target.value);
                touch();
              }}
              inputMode="decimal"
              autoComplete="off"
              aria-invalid={!targetOk}
              aria-describedby={!targetOk ? "eb-target-error" : undefined}
              className={inputClass}
            />
            <div className="mt-3 flex flex-wrap gap-1.5" role="group" aria-label="Common targets">
              {TARGET_PRESETS.map((p) => (
                <button
                  key={p}
                  type="button"
                  aria-pressed={target.trim().replace(/\s*%$/, "") === p}
                  onClick={() => {
                    setTarget(p);
                    touch();
                  }}
                  className={chip(target.trim().replace(/\s*%$/, "") === p)}
                >
                  {p}%
                </button>
              ))}
            </div>
            {!targetOk && (
              <p id="eb-target-error" role="alert" className="mt-3 text-primary">
                {parsed.error}
              </p>
            )}
          </div>
        </div>

        <div aria-live="polite" className="panel self-start p-6 sm:p-8">
          <p className="type-eyebrow text-text-tertiary">Downtime allowed at {targetOk ? `${parsed.percent}%` : "this target"}</p>
          {targetOk && (
            <>
              {monthRow && <p className="mt-3 type-display-md text-text-primary">{formatDuration(monthRow.allowed)}</p>}
              <p className="mt-1 text-sm text-text-tertiary">
                per 30-day month
                {nines(parsed) !== null && ` · ${nines(parsed)} nines`}
              </p>
              <dl className="mt-6 border-t border-text-primary">
                {downtime.map((row) => (
                  <Row
                    key={row.id}
                    label={row.label}
                    value={formatDuration(row.allowed)}
                    note={
                      row.id === "month"
                        ? `30 days. 28 days: ${formatDuration(variants[0].allowed)}; 31 days: ${formatDuration(variants[1].allowed)}.`
                        : row.note
                    }
                  />
                ))}
              </dl>
              {parsed.num === 0 && (
                <p className="mt-6 border-l-2 border-primary pl-4 text-sm text-text-secondary">
                  100% leaves no room for any downtime, including deploys and planned maintenance. Targets are usually set
                  below the availability of what the service depends on.
                </p>
              )}
            </>
          )}
        </div>
      </section>

      {/* 2. Downtime to uptime --------------------------------------------- */}
      <section aria-labelledby="eb-reverse" className="grid gap-x-14 gap-y-10 border-t border-border pt-12 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <div>
          <h2 id="eb-reverse" className="type-headline text-text-primary">
            2. Downtime to uptime
          </h2>
          <p className="mt-2 text-text-secondary">The availability you achieved with a given amount of downtime.</p>
          <div className="mt-5 grid gap-5 sm:grid-cols-2">
            <div>
              <FieldLabel htmlFor="eb-downtime" hint="43m, 1h30m, 90s">
                Downtime
              </FieldLabel>
              <input
                id="eb-downtime"
                value={downtimeInput}
                onChange={(e) => {
                  setDowntimeInput(e.target.value);
                  touch();
                }}
                autoComplete="off"
                spellCheck={false}
                aria-invalid={"error" in reverse}
                aria-describedby={"error" in reverse ? "eb-downtime-error" : undefined}
                className={inputClass}
              />
            </div>
            <div>
              <FieldLabel htmlFor="eb-reverse-period">Over</FieldLabel>
              <select
                id="eb-reverse-period"
                value={reversePeriodRow.id}
                onChange={(e) => {
                  setReversePeriod(e.target.value);
                  touch();
                }}
                className={inputClass}
              >
                {REVERSE_PERIODS.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.label}
                  </option>
                ))}
              </select>
            </div>
          </div>
        </div>

        <div aria-live="polite" className="panel self-start p-6 sm:p-8">
          <p className="type-eyebrow text-text-tertiary">Availability achieved</p>
          {"error" in reverse ? (
            <p id="eb-downtime-error" role="alert" className="mt-4 text-primary">
              {reverse.error}
            </p>
          ) : (
            <>
              <p className="mt-3 type-display-md text-text-primary">{formatPercent(reverse.availability)}</p>
              <p className="mt-1 text-sm text-text-tertiary">
                {formatDuration(reverse.downtimeSeconds)} down over {reversePeriodRow.label.toLowerCase()}
              </p>
              {targetOk && (
                <dl className="mt-6 border-t border-text-primary">
                  <Row
                    label={`Allowed at ${parsed.percent}%`}
                    value={formatDuration(allowedSeconds(parsed, reversePeriodRow.seconds))}
                    note={
                      reverse.availability >= 1 - parsed.unavailable - 1e-12
                        ? "Within the target in section 1."
                        : `Misses the target in section 1 by ${formatDuration(reverse.downtimeSeconds - allowedSeconds(parsed, reversePeriodRow.seconds))}.`
                    }
                  />
                </dl>
              )}
            </>
          )}
        </div>
      </section>

      {/* 3. Remaining budget ------------------------------------------------ */}
      <section aria-labelledby="eb-budget" className="grid gap-x-14 gap-y-10 border-t border-border pt-12 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <div>
          <h2 id="eb-budget" className="type-headline text-text-primary">
            3. Error budget left
          </h2>
          <p className="mt-2 text-text-secondary">Uses the target above.</p>

          <div className="mt-5 grid gap-5 sm:grid-cols-2">
            <div>
              <FieldLabel htmlFor="eb-window" hint="days">
                SLO window
              </FieldLabel>
              <input
                id="eb-window"
                value={windowDays}
                onChange={(e) => {
                  setWindowDays(e.target.value);
                  touch();
                }}
                inputMode="numeric"
                autoComplete="off"
                className={inputClass}
              />
              <div className="mt-3 flex flex-wrap gap-1.5" role="group" aria-label="Common windows">
                {WINDOW_PRESETS.map((w) => (
                  <button
                    key={w}
                    type="button"
                    aria-pressed={windowDays.trim() === String(w)}
                    onClick={() => {
                      setWindowDays(String(w));
                      setElapsed(windowElapsed(elapsed, w));
                    }}
                    className={chip(windowDays.trim() === String(w))}
                  >
                    {w} days
                  </button>
                ))}
              </div>
            </div>
            <div>
              <FieldLabel htmlFor="eb-elapsed" hint="optional, for burn rate">
                Days passed
              </FieldLabel>
              <input
                id="eb-elapsed"
                value={elapsed}
                onChange={(e) => {
                  setElapsed(e.target.value);
                  touch();
                }}
                inputMode="decimal"
                autoComplete="off"
                className={inputClass}
              />
            </div>
          </div>

          <fieldset className="mt-8">
            <legend className="type-eyebrow text-text-secondary">Incidents in this window, downtime of each</legend>
            <p className="mt-1 text-sm text-text-tertiary">
              Minutes (<code className="font-mono">12</code>) or a duration such as{" "}
              <code className="font-mono">1h30m</code> or <code className="font-mono">90s</code>.
            </p>
            <ul className="mt-3 space-y-2">
              {incidents.map((m, i) => (
                <li key={i} className="flex items-center gap-2">
                  <label htmlFor={`eb-incident-${i}`} className="sr-only">
                    Incident {i + 1}, downtime
                  </label>
                  <input
                    id={`eb-incident-${i}`}
                    value={m}
                    onChange={(e) => {
                      const next = [...incidents];
                      next[i] = e.target.value;
                      setIncidents(next);
                      touch();
                    }}
                    autoComplete="off"
                    spellCheck={false}
                    className={inputClass.replace("mt-2 ", "")}
                  />
                  <button
                    type="button"
                    onClick={() => setIncidents(incidents.filter((_, j) => j !== i))}
                    className="btn-ghost !w-auto shrink-0 px-3"
                    aria-label={`Remove incident ${i + 1}`}
                  >
                    <X className="h-4 w-4" aria-hidden="true" />
                  </button>
                </li>
              ))}
            </ul>
            {incidents.length < MAX_ROWS && (
              <button type="button" onClick={() => setIncidents([...incidents, ""])} className="btn-ghost mt-3">
                <Plus className="h-4 w-4" aria-hidden="true" />
                Add an incident
              </button>
            )}
          </fieldset>
        </div>

        <div aria-live="polite" className="panel self-start p-6 sm:p-8">
          <p className="type-eyebrow text-text-tertiary">Error budget</p>
          {!targetOk ? (
            <p className="mt-4 text-text-secondary">Enter a valid target in section 1.</p>
          ) : budget && "error" in budget ? (
            <p role="alert" className="mt-4 text-primary">
              {budget.error}
            </p>
          ) : budget ? (
            <>
              <p className="mt-3 type-display-md text-text-primary">
                {budget.usedFraction === Infinity ? "Over budget" : `${Math.round(budget.usedFraction * 1000) / 10}% used`}
              </p>
              <div
                className="mt-4 h-2 w-full overflow-hidden rounded-sm bg-surface-elevated"
                role="img"
                aria-label={`${Math.min(100, Math.round(budget.usedFraction * 100))}% of the error budget used`}
              >
                <div
                  className={budget.usedFraction >= 1 ? "h-full bg-primary" : "h-full bg-text-primary"}
                  style={{ width: `${Math.min(100, budget.usedFraction * 100)}%` }}
                />
              </div>
              <dl className="mt-6 border-t border-text-primary">
                <Row label="Budget for the window" value={formatDuration(budget.budgetSeconds)} />
                <Row label="Downtime so far" value={formatDuration(budget.usedSeconds)} />
                <Row
                  label={budget.remainingSeconds >= 0 ? "Left" : "Over by"}
                  value={formatDuration(Math.abs(budget.remainingSeconds))}
                />
                <Row
                  label="Availability so far"
                  value={formatPercent(budget.achieved)}
                  note={elapsed.trim() === "" ? "Measured over the whole window." : `Measured over the ${elapsed.trim()} days that have passed.`}
                />
                {budget.burnRate !== undefined && (
                  <Row
                    label="Burn rate"
                    value={budget.burnRate.toFixed(2)}
                    note={
                      budget.burnRate === 0
                        ? "No budget used yet."
                        : budget.burnRate <= 1
                          ? `On course to use ${Math.round(budget.burnRate * 100)}% of the budget by the end of the window.`
                          : budget.daysToExhaustion !== undefined
                            ? `Spending faster than the budget allows: it runs out in about ${budget.daysToExhaustion.toFixed(1)} days at this rate.`
                            : "The budget is already used up."
                    }
                  />
                )}
              </dl>
            </>
          ) : null}
        </div>
      </section>

      {/* 4. Burn-rate alerts ------------------------------------------------ */}
      <section aria-labelledby="eb-burn" className="border-t border-border pt-12">
        <h2 id="eb-burn" className="type-headline text-text-primary">
          4. Burn-rate alerts
        </h2>
        <p className="mt-2 max-w-3xl text-text-secondary">
          The multiwindow, multi-burn-rate alerts from the{" "}
          <a href="https://sre.google/workbook/alerting-on-slos/" target="_blank" rel="noopener noreferrer">
            Google SRE workbook
          </a>
          , for the target in section 1 and the SLO window in section 3. An alert fires when the error rate is above the
          threshold over both the long and the short window.
        </p>
        {!targetOk ? (
          <p className="mt-4 text-text-secondary">Enter a valid target in section 1.</p>
        ) : !burnWindowOk ? (
          <p className="mt-4 text-text-secondary">Enter an SLO window between 1 and 366 days in section 3.</p>
        ) : parsed.num === 0 ? (
          <p className="mt-4 text-text-secondary">A 100% target has no error budget, so any error at all exhausts it.</p>
        ) : (
          <>
            <div className="mt-6 border-t border-text-primary sm:overflow-x-auto">
              <table role="table" className="stack-table w-full text-left sm:min-w-[40rem]">
                <thead role="rowgroup">
                  <tr role="row" className="border-b border-border">
                    {["Alert", "Burn rate", "Long / short window", "Budget spent", "Error rate above", "Budget gone in"].map((h) => (
                      <th key={h} role="columnheader" scope="col" className="py-3 pr-4 type-eyebrow text-text-tertiary">
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody role="rowgroup" className="font-mono text-sm">
                  {burnRows.map((r, i) => (
                    <tr key={i} role="row" className="border-b border-border">
                      <td role="cell" className="stack-title py-2.5 pr-4 font-sans font-medium text-text-primary">
                        {r.severity === "page" ? "Page" : "Ticket"}
                      </td>
                      <td role="cell" data-label="Burn rate" className="py-2.5 pr-4 text-text-primary">
                        <span>{r.burnRate}</span>
                      </td>
                      <td role="cell" data-label="Long / short window" className="py-2.5 pr-4 text-text-primary">
                        <span>
                          {windowLabel(r.longSeconds)} / {windowLabel(r.shortSeconds)}
                        </span>
                      </td>
                      <td role="cell" data-label="Budget spent" className="py-2.5 pr-4 text-text-primary">
                        <span>{percentOf(r.budgetConsumed)}</span>
                      </td>
                      <td role="cell" data-label="Error rate above" className="py-2.5 pr-4 text-text-primary">
                        <span>{r.reachable ? percentOf(r.errorRate) : `${percentOf(r.errorRate)} (can never fire)`}</span>
                      </td>
                      <td role="cell" data-label="Budget gone in" className="py-2.5 text-text-secondary">
                        <span>{formatDuration(r.exhaustionSeconds)}</span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="mt-3 max-w-3xl text-sm text-text-tertiary">
              Budget spent is the share of the window&rsquo;s budget used by burning at that rate for the whole long window.
              The workbook&rsquo;s 2%, 5% and 10% assume a 30-day window
              {burnWindow === 30 ? "" : `; with ${windowDays.trim()} days the same burn rates spend the shares shown`}.
              Budget gone in is how long a full budget lasts at that rate. The short window, 1/12 of the long one, checks that
              the budget is still burning, so the alert resets soon after the errors stop.
              {burnRows.some((r) => !r.reachable) &&
                " A threshold above 100% can never be reached, so that alert never fires for this target."}
            </p>
          </>
        )}
      </section>

      {/* 5. Combined availability ------------------------------------------- */}
      <section aria-labelledby="eb-combined" className="grid gap-x-14 gap-y-10 border-t border-border pt-12 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <div>
          <h2 id="eb-combined" className="type-headline text-text-primary">
            5. Combined availability
          </h2>
          <p className="mt-2 text-text-secondary">
            Every component is needed for a request to succeed. Copies are redundant: any one of them is enough.
          </p>
          <ul className="mt-5 space-y-5">
            {components.map((c, i) => (
              <li key={i} className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-2 gap-y-3 border-t border-border pt-4 sm:grid-cols-[minmax(0,1fr)_7rem_5rem_auto] sm:items-end">
                <div className="col-span-2 sm:col-span-1">
                  <FieldLabel htmlFor={`eb-c-name-${i}`}>Component</FieldLabel>
                  <input
                    id={`eb-c-name-${i}`}
                    value={c.name}
                    maxLength={40}
                    onChange={(e) => setComponents(components.map((x, j) => (j === i ? { ...x, name: e.target.value.replace(/~/g, "") } : x)))}
                    autoComplete="off"
                    className={inputClass}
                  />
                </div>
                <div className="grid grid-cols-2 gap-2 sm:contents">
                  <div>
                    <FieldLabel htmlFor={`eb-c-a-${i}`} hint="%">
                      Each copy
                    </FieldLabel>
                    <input
                      id={`eb-c-a-${i}`}
                      value={c.availability}
                      onChange={(e) => {
                        setComponents(components.map((x, j) => (j === i ? { ...x, availability: e.target.value } : x)));
                        touch();
                      }}
                      inputMode="decimal"
                      autoComplete="off"
                      className={inputClass}
                    />
                  </div>
                  <div>
                    <FieldLabel htmlFor={`eb-c-n-${i}`}>Copies</FieldLabel>
                    <input
                      id={`eb-c-n-${i}`}
                      value={c.copies}
                      onChange={(e) => {
                        setComponents(components.map((x, j) => (j === i ? { ...x, copies: e.target.value } : x)));
                        touch();
                      }}
                      inputMode="numeric"
                      autoComplete="off"
                      className={inputClass}
                    />
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setComponents(components.filter((_, j) => j !== i))}
                  className="btn-ghost !w-auto self-end px-3 max-sm:col-start-2 max-sm:row-start-2"
                  aria-label={`Remove ${c.name || `component ${i + 1}`}`}
                >
                  <X className="h-4 w-4" aria-hidden="true" />
                </button>
              </li>
            ))}
          </ul>
          <div className="mt-4 flex flex-wrap gap-3">
            {components.length < MAX_ROWS && (
              <button
                type="button"
                onClick={() => setComponents([...components, { name: "", availability: "99.9", copies: "1" }])}
                className="btn-ghost"
              >
                <Plus className="h-4 w-4" aria-hidden="true" />
                Add a component
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                setTarget(DEFAULT_TARGET);
                setWindowDays(DEFAULT_WINDOW);
                setIncidents(DEFAULT_INCIDENTS);
                setElapsed(DEFAULT_ELAPSED);
                setComponents(DEFAULT_COMPONENTS);
                setDowntimeInput(DEFAULT_DOWNTIME);
                setReversePeriod(DEFAULT_REVERSE_PERIOD);
              }}
              className="btn-ghost"
            >
              Reset everything to the example
            </button>
          </div>
        </div>

        <div aria-live="polite" className="panel self-start p-6 sm:p-8">
          <p className="type-eyebrow text-text-tertiary">All components together</p>
          {"error" in combined ? (
            <p role="alert" className="mt-4 text-primary">
              {combined.error}
            </p>
          ) : (
            <>
              <p className="mt-3 type-display-md text-text-primary">{formatPercent(combined.combined)}</p>
              <p className="mt-1 text-sm text-text-tertiary">about {formatDuration(monthlyDowntime(combined.combined))} of downtime per 30-day month</p>
              <dl className="mt-6 border-t border-text-primary">
                {combined.rows.map((r, i) => (
                  <Row
                    key={i}
                    label={r.name}
                    value={formatPercent(combined.effective[i])}
                    note={r.n > 1 ? `${r.n} copies at ${r.a}% each: 1 − (1 − ${r.a / 100})^${r.n}` : undefined}
                  />
                ))}
              </dl>
              <p className="mt-6 text-sm text-text-secondary">
                Formula: multiply the components, each after redundancy:{" "}
                <code className="font-mono text-text-primary">A = Π (1 − (1 − aᵢ)^nᵢ)</code>. This assumes failures are
                independent; copies that share a zone, a deploy or a database fail together and are worth less than this.
              </p>
            </>
          )}

          {targetOk && (
            <ResultActions
              tool="error-budget"
              title={`Error budget at ${parsed.percent}%`}
              params={() => ({
                t: target.trim(),
                w: windowDays.trim(),
                e: elapsed.trim(),
                i: incidents.filter((m) => m.trim() !== "").map((m) => m.trim()),
                c: components.map((c) => `${c.name.trim()}~${c.availability.trim()}~${c.copies.trim()}`),
                d: downtimeInput.trim(),
                p: reversePeriodRow.id,
              })}
              topic="Monitoring & observability"
              summary={summary}
            />
          )}
        </div>
      </section>
    </div>
  );
}
