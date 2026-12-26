"use client";

import { useId, useMemo, useRef, useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import {
  actionsCost,
  BILLING_URL,
  CACHE_INCLUDED_GB,
  decodeJob,
  encodeJob,
  getPlan,
  LIMITS,
  plans,
  RATES_CHECKED,
  RATES_URL,
  runners,
  type ActionsInput,
  type Job,
  type PlanId,
} from "@/lib/actions-cost";
import { cleanInt } from "@/lib/share";
import { trackEvent } from "@/lib/track";
import { FieldLabel, inputClass } from "./fields";
import ResultActions, { useSharedHash } from "./ResultActions";
import ResultBar from "./ResultBar";

/** A job as typed. Numbers stay text so a half-typed value is not rewritten under the cursor. */
interface JobRow {
  key: number;
  name: string;
  runner: string;
  minutes: string;
  perRun: string;
  runs: string;
}

interface Setup {
  plan: PlanId;
  visibility: ActionsInput["visibility"];
  jobs: Job[];
}

const EXAMPLES: Record<string, Setup> = {
  "Small team": {
    plan: "team",
    visibility: "private",
    jobs: [
      { name: "Test", runner: "linux", minutes: 6.5, perRun: 1, runs: 900 },
      { name: "Lint", runner: "linux", minutes: 0.6, perRun: 1, runs: 900 },
      { name: "Build and push image", runner: "linux", minutes: 9, perRun: 1, runs: 180 },
    ],
  },
  "Mobile app": {
    plan: "team",
    visibility: "private",
    jobs: [
      { name: "Android build", runner: "linux", minutes: 14, perRun: 1, runs: 200 },
      { name: "iOS build", runner: "macos", minutes: 18, perRun: 1, runs: 200 },
    ],
  },
  "Test matrix": {
    plan: "free",
    visibility: "private",
    jobs: [{ name: "Test on 9 versions", runner: "linux", minutes: 3.2, perRun: 9, runs: 120 }],
  },
};

const SHARE_KEYS = ["plan", "vis", "job", "gb", "cache"];
const GROUPS = [...new Set(runners.map((r) => r.group))];

const money = (n: number) => n.toLocaleString("en-US", { style: "currency", currency: "USD" });
const minutesText = (n: number) => Math.round(n).toLocaleString("en-US");
const rate = (mills: number) => (mills === 0 ? "free" : `$${(mills / 1000).toFixed(3)}/min`);

const NUMBERS = [
  { id: "minutes", label: "Minutes per job", max: LIMITS.minutes, decimals: true },
  { id: "perRun", label: "Jobs per run", max: LIMITS.perRun, decimals: false },
  { id: "runs", label: "Runs a month", max: LIMITS.runs, decimals: false },
] as const;

/** The number typed, or null when it is not one the calculator can use. */
function parseNumber(text: string, max: number, decimals: boolean): number | null {
  const clean = text.trim().replace(/,/g, "");
  if (clean === "") return 0;
  if (!(decimals ? /^\d*\.?\d*$/ : /^\d+$/).test(clean)) return null;
  const n = Number(clean);
  return Number.isFinite(n) && n <= max ? n : null;
}

let nextKey = 1;
const toRow = (job: Job): JobRow => ({ key: nextKey++, name: job.name, runner: job.runner, minutes: String(job.minutes), perRun: String(job.perRun), runs: String(job.runs) });

const START = EXAMPLES["Small team"];
const START_ROWS: JobRow[] = START.jobs.map((job, i) => ({ ...toRow(job), key: -1 - i }));

export default function ActionsCostCalculator() {
  const [plan, setPlan] = useState<PlanId>(START.plan);
  const [visibility, setVisibility] = useState<ActionsInput["visibility"]>(START.visibility);
  const [rows, setRows] = useState<JobRow[]>(START_ROWS);
  const [artifactText, setArtifactText] = useState("0");
  const [cacheText, setCacheText] = useState("0");
  const used = useRef(false);
  const id = useId();

  const input = useMemo<ActionsInput>(
    () => ({
      plan,
      visibility,
      jobs: rows.map((row) => ({
        name: row.name.trim(),
        runner: row.runner,
        minutes: parseNumber(row.minutes, LIMITS.minutes, true) ?? 0,
        perRun: parseNumber(row.perRun, LIMITS.perRun, false) ?? 0,
        runs: parseNumber(row.runs, LIMITS.runs, false) ?? 0,
      })),
      artifactGb: parseNumber(artifactText, LIMITS.gb, true) ?? 0,
      cacheOverGb: parseNumber(cacheText, LIMITS.gb, true) ?? 0,
    }),
    [plan, visibility, rows, artifactText, cacheText],
  );
  const result = useMemo(() => actionsCost(input), [input]);
  const planInfo = getPlan(plan) ?? plans[0];

  function touch() {
    if (!used.current) {
      used.current = true;
      trackEvent("tool_used", { tool: "actions-cost" });
    }
  }

  function edit(key: number, change: Partial<JobRow>) {
    touch();
    setRows((current) => current.map((row) => (row.key === key ? { ...row, ...change } : row)));
  }

  function load(setup: Setup) {
    touch();
    setPlan(setup.plan);
    setVisibility(setup.visibility);
    setRows(setup.jobs.map(toRow));
    setArtifactText("0");
    setCacheText("0");
  }

  useSharedHash(SHARE_KEYS, (params) => {
    const jobs = params.getAll("job").slice(0, LIMITS.jobs).flatMap((text) => decodeJob(text) ?? []);
    if (jobs.length > 0) setRows(jobs.map(toRow));
    const shared = getPlan(params.get("plan"));
    if (shared) setPlan(shared.id);
    const vis = params.get("vis");
    if (vis === "public" || vis === "private") setVisibility(vis);
    const gb = cleanInt(params.get("gb"), 0, LIMITS.gb);
    if (gb !== null) setArtifactText(String(gb));
    const cache = cleanInt(params.get("cache"), 0, LIMITS.gb);
    if (cache !== null) setCacheText(String(cache));
  });

  const summary = [
    `GitHub Actions cost (${planInfo.label} plan, ${visibility} repositories): ${money(result.totalUsd)} a month after ${money(result.includedUsedUsd)} of included usage.`,
    ...result.jobs.map((c) => `- ${c.job.name || c.runner.label}: ${c.runner.label}, ${minutesText(c.billedMinutes)} billed minutes, ${c.free ? "free" : money(c.usd)}`),
    ...(result.storageUsd > 0 ? [`- Storage: ${money(result.storageUsd)}`] : []),
  ].join("\n");

  const usedShare = result.includedUsd > 0 ? Math.min(1, result.includedUsedUsd / result.includedUsd) : 0;

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-x-14 gap-y-12 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,0.9fr)]">
      <div className="min-w-0">
        <h2 className="type-headline text-text-primary">Your jobs</h2>
        <div className="mt-5 grid grid-cols-[minmax(0,1fr)] gap-5 sm:grid-cols-2">
          <div className="min-w-0">
            <FieldLabel htmlFor={`${id}-plan`}>GitHub plan</FieldLabel>
            <select
              id={`${id}-plan`}
              value={plan}
              onChange={(e) => {
                touch();
                setPlan(e.target.value as PlanId);
              }}
              className={`${inputClass} font-sans`}
            >
              {plans.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label} (${p.includedUsd} included)
                </option>
              ))}
            </select>
          </div>
          <div className="min-w-0">
            <FieldLabel htmlFor={`${id}-vis`}>Repositories</FieldLabel>
            <select
              id={`${id}-vis`}
              value={visibility}
              onChange={(e) => {
                touch();
                setVisibility(e.target.value as ActionsInput["visibility"]);
              }}
              className={`${inputClass} font-sans`}
            >
              <option value="private">Private or internal</option>
              <option value="public">Public</option>
            </select>
          </div>
        </div>

        <ol className="mt-8 space-y-6">
          {rows.map((row, index) => (
            <li key={row.key} className="border-t border-text-primary pt-5">
              <fieldset className="min-w-0">
                <legend className="sr-only">Job {index + 1}</legend>
                <div className="grid grid-cols-[minmax(0,1fr)] gap-4 sm:grid-cols-2">
                  <div className="min-w-0">
                    <FieldLabel htmlFor={`${id}-name-${row.key}`}>Job</FieldLabel>
                    <input
                      id={`${id}-name-${row.key}`}
                      value={row.name}
                      maxLength={60}
                      onChange={(e) => edit(row.key, { name: e.target.value })}
                      placeholder="Name"
                      autoComplete="off"
                      className={`${inputClass} font-sans`}
                    />
                  </div>
                  <div className="min-w-0">
                    <FieldLabel htmlFor={`${id}-runner-${row.key}`}>Runner</FieldLabel>
                    <select id={`${id}-runner-${row.key}`} value={row.runner} onChange={(e) => edit(row.key, { runner: e.target.value })} className={`${inputClass} min-w-0 font-sans`}>
                      {GROUPS.map((group) => (
                        <optgroup key={group} label={group}>
                          {runners
                            .filter((r) => r.group === group)
                            .map((r) => (
                              <option key={r.id} value={r.id}>
                                {r.label} · {rate(r.mills)}
                              </option>
                            ))}
                        </optgroup>
                      ))}
                    </select>
                  </div>
                </div>
                <div className="mt-4 grid grid-cols-[minmax(0,1fr)] gap-4 min-[400px]:grid-cols-3">
                  {NUMBERS.map((field) => {
                    const bad = parseNumber(row[field.id], field.max, field.decimals) === null;
                    return (
                      <div key={field.id} className="flex min-w-0 flex-col justify-end">
                        <FieldLabel htmlFor={`${id}-${field.id}-${row.key}`}>{field.label}</FieldLabel>
                        <input
                          id={`${id}-${field.id}-${row.key}`}
                          value={row[field.id]}
                          onChange={(e) => edit(row.key, { [field.id]: e.target.value })}
                          inputMode={field.decimals ? "decimal" : "numeric"}
                          autoComplete="off"
                          aria-invalid={bad}
                          aria-describedby={bad ? `${id}-${field.id}-${row.key}-error` : undefined}
                          className={inputClass}
                        />
                        {bad && (
                          <p id={`${id}-${field.id}-${row.key}-error`} className="mt-1 text-sm text-primary">
                            {field.decimals ? "A number" : "A whole number"} up to {field.max.toLocaleString("en-US")}
                          </p>
                        )}
                      </div>
                    );
                  })}
                </div>
                {rows.length > 1 && (
                  <button
                    type="button"
                    onClick={() => {
                      touch();
                      setRows((current) => current.filter((other) => other.key !== row.key));
                    }}
                    aria-label={`Remove ${row.name || `job ${index + 1}`}`}
                    className="btn-ghost mt-3 min-h-8 px-2.5 py-1 text-sm"
                  >
                    <Trash2 className="h-4 w-4" aria-hidden="true" />
                    Remove
                  </button>
                )}
              </fieldset>
            </li>
          ))}
        </ol>

        <div className="mt-6 flex flex-wrap items-center gap-3 border-t border-border pt-5">
          <button
            type="button"
            disabled={rows.length >= LIMITS.jobs}
            onClick={() => {
              touch();
              setRows((current) => [...current, toRow({ name: "", runner: "linux", minutes: 5, perRun: 1, runs: 100 })]);
            }}
            className="btn-outline disabled:opacity-40"
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            Add a job
          </button>
          <span className="flex flex-wrap items-center gap-1.5">
            <span className="mr-1 text-sm text-text-tertiary">Try:</span>
            {Object.entries(EXAMPLES).map(([label, setup]) => (
              <button key={label} type="button" onClick={() => load(setup)} className="tech-pill min-h-8 transition-colors hover:text-text-primary">
                {label}
              </button>
            ))}
          </span>
        </div>

        <details className="mt-8 border-y border-border py-4">
          <summary className="cursor-pointer font-medium text-text-primary">Storage for artifacts and caches</summary>
          <div className="mt-5 grid grid-cols-[minmax(0,1fr)] gap-5 sm:grid-cols-2">
            <div className="flex min-w-0 flex-col justify-end">
              <FieldLabel htmlFor={`${id}-gb`} hint={`GB, ${planInfo.artifactGb} included`}>
                Artifacts and packages
              </FieldLabel>
              <input
                id={`${id}-gb`}
                value={artifactText}
                onChange={(e) => {
                  touch();
                  setArtifactText(e.target.value);
                }}
                inputMode="decimal"
                autoComplete="off"
                aria-invalid={parseNumber(artifactText, LIMITS.gb, true) === null}
                className={inputClass}
              />
            </div>
            <div className="flex min-w-0 flex-col justify-end">
              <FieldLabel htmlFor={`${id}-cache`} hint={`GB above ${CACHE_INCLUDED_GB} per repo`}>
                Cache
              </FieldLabel>
              <input
                id={`${id}-cache`}
                value={cacheText}
                onChange={(e) => {
                  touch();
                  setCacheText(e.target.value);
                }}
                inputMode="decimal"
                autoComplete="off"
                aria-invalid={parseNumber(cacheText, LIMITS.gb, true) === null}
                className={inputClass}
              />
            </div>
          </div>
          <p className="mt-3 text-sm text-text-tertiary">Average over the month. Deleting an artifact stops new charges but not the ones already counted this month.</p>
        </details>
        <ResultBar href={`#${id}-result`} text={`${money(result.totalUsd)} a month`} />
      </div>

      <section aria-labelledby={`${id}-result`} aria-live="polite" className="panel min-w-0 self-start p-6 sm:p-8">
        <h2 id={`${id}-result`} className="type-eyebrow text-text-tertiary">
          Added to your bill each month
        </h2>
        <p className="mt-3 type-display-lg text-text-primary">{money(result.totalUsd)}</p>
        <p className="mt-2 text-text-secondary">
          {result.totalUsd === 0 ? (result.grossUsd === 0 ? "Nothing here is billed." : "Your plan's included usage covers all of it.") : `About ${money(result.totalUsd * 12)} a year.`}
        </p>

        {result.grossUsd > 0 && (
          <div className="mt-6">
            <div className="flex flex-wrap justify-between gap-x-4 text-sm text-text-secondary">
              <span>Included usage</span>
              <span className="font-mono">
                {money(result.includedUsedUsd)} of {money(result.includedUsd)}
              </span>
            </div>
            <div className="mt-2 h-2 overflow-hidden rounded-sm bg-surface-elevated" aria-hidden="true">
              <div className="h-full bg-text-primary" style={{ width: `${usedShare * 100}%` }} />
            </div>
            <p className="mt-2 text-sm text-text-tertiary">Enough for {result.includedLinuxMinutes.toLocaleString("en-US")} minutes on a standard 2-core Linux runner.</p>
          </div>
        )}

        {result.warnings.map((warning) => (
          <p key={warning} className="mt-5 border-l-2 border-primary pl-4 text-sm text-text-secondary">
            {warning}
          </p>
        ))}

        <div className="mt-6 overflow-x-auto border-t border-text-primary">
          <table className="w-full text-left">
            <caption className="sr-only">Cost of each job a month, before included usage</caption>
            <thead>
              <tr className="border-b border-border">
                <th scope="col" className="py-3 pr-4 type-eyebrow text-text-tertiary">
                  Job
                </th>
                <th scope="col" className="py-3 text-right type-eyebrow text-text-tertiary">
                  Month
                </th>
              </tr>
            </thead>
            <tbody>
              {result.jobs.map((cost, i) => (
                <tr key={rows[i]?.key ?? i} className="border-b border-border align-top">
                  <td className="py-3 pr-4">
                    <span className="block text-text-primary [overflow-wrap:anywhere]">{cost.job.name || cost.runner.label}</span>
                    <span className="block font-mono text-xs text-text-tertiary">
                      {minutesText(cost.billedMinutes)} min × {rate(cost.runner.mills)}
                    </span>
                  </td>
                  <td className="py-3 text-right font-mono text-text-primary">{cost.free ? "Free" : money(cost.usd)}</td>
                </tr>
              ))}
              {result.storageUsd > 0 && (
                <tr className="border-b border-border">
                  <td className="py-3 pr-4 text-text-primary">Storage above the allowance</td>
                  <td className="py-3 text-right font-mono text-text-primary">{money(result.storageUsd)}</td>
                </tr>
              )}
              {result.includedUsedUsd > 0 && (
                <tr className="border-b border-border">
                  <td className="py-3 pr-4 text-text-secondary">Included in {planInfo.label}</td>
                  <td className="py-3 text-right font-mono text-text-secondary">−{money(result.includedUsedUsd)}</td>
                </tr>
              )}
            </tbody>
            <tfoot>
              <tr>
                <th scope="row" className="py-3 pr-4 text-left type-eyebrow text-text-primary">
                  You pay
                </th>
                <td className="py-3 text-right font-mono font-bold text-text-primary">{money(result.totalUsd)}</td>
              </tr>
            </tfoot>
          </table>
        </div>

        {result.savings.length > 0 && (
          <>
            <h3 className="mt-8 type-eyebrow text-text-tertiary">Where to save</h3>
            <ul className="mt-3 border-t border-border">
              {result.savings.map((saving) => (
                <li key={saving.title} className="border-b border-border py-4">
                  <p className="flex flex-wrap justify-between gap-x-4 text-text-primary">
                    <span className="min-w-0 font-medium [overflow-wrap:anywhere]">{saving.title}</span>
                    <span className="font-mono">{money(saving.usd)}</span>
                  </p>
                  <p className="mt-1 text-sm text-text-secondary">{saving.detail}</p>
                </li>
              ))}
            </ul>
            <p className="mt-3 text-sm text-text-tertiary">
              Before included usage, one at a time, and assuming a job takes just as long on the other runner. Your bill only drops once you are past what the plan includes.
            </p>
          </>
        )}

        <p className="mt-6 text-sm text-text-tertiary">
          Rates from GitHub&apos;s{" "}
          <a href={RATES_URL} target="_blank" rel="noopener noreferrer" className="underline decoration-primary decoration-2 underline-offset-4">
            runner pricing
          </a>{" "}
          and{" "}
          <a href={BILLING_URL} target="_blank" rel="noopener noreferrer" className="underline decoration-primary decoration-2 underline-offset-4">
            Actions billing
          </a>{" "}
          pages, checked {RATES_CHECKED}. Tax, seats and Copilot are not included, and included usage is shared by the whole account.
        </p>

        <ResultActions
          tool="actions-cost"
          title="GitHub Actions cost"
          params={() => ({
            plan,
            vis: visibility,
            job: input.jobs.map(encodeJob),
            gb: String(Math.round(input.artifactGb)),
            cache: String(Math.round(input.cacheOverGb)),
          })}
          topic="CI/CD automation"
          summary={summary}
        />
      </section>
    </div>
  );
}
