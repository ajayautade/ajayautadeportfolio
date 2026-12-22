"use client";

import { useRef, useState, useSyncExternalStore } from "react";
import { formatUsd, HOURS_PER_MONTH } from "@/lib/aws-cost";
import {
  CALENDAR_CHECKED,
  CALENDAR_URL,
  daysBetween,
  eksVersions,
  EXTENDED_HOURLY,
  EXTRA_HOURLY,
  formatDate,
  getVersion,
  MAX_SKEW,
  minorOf,
  OLDER,
  oldestInStandard,
  oldestSupported,
  parseClusters,
  phaseOn,
  STANDARD_HOURLY,
  supportCost,
  upgradePath,
  utcToday,
  type EksVersion,
  type Phase,
  type SupportPolicy,
} from "@/lib/eks-versions";
import { cleanInt } from "@/lib/share";
import { trackEvent } from "@/lib/track";
import { FieldLabel, inputClass, Row } from "./fields";
import ResultActions, { useSharedHash } from "./ResultActions";

const DEFAULTS = { version: "1.34", clusters: "1", policy: "EXTENDED" as SupportPolicy, lag: 0 };
const SHARE_KEYS = ["v", "n", "p", "k", "t"];
const PHASE_LABEL: Record<Phase, string> = { standard: "Standard support", extended: "Extended support", ended: "Support ended" };

/**
 * Today's UTC date, known only in the browser. The server renders null and the first client render
 * matches it, so days left never cause a hydration mismatch.
 */
const noSubscription = () => () => {};
const useToday = () => useSyncExternalStore<string | null>(noSubscription, () => utcToday(), () => null);

const rate = (n: number) => `$${n.toFixed(2)}`;
const plural = (n: number, word: string) => `${n.toLocaleString("en-US")} ${word}${n === 1 ? "" : "s"}`;

function daysNote(days: number) {
  if (days > 0) return `${plural(days, "day")} left`;
  return days === 0 ? "Today" : `${plural(-days, "day")} ago`;
}

/** Newer versions a cluster can move to; for clusters older than the calendar, all of them. */
const targetsFor = (version: string): EksVersion[] =>
  version === OLDER ? eksVersions : eksVersions.filter((v) => minorOf(v.version) > minorOf(version));

export default function EksVersionSupport() {
  const [version, setVersion] = useState(DEFAULTS.version);
  const [clustersText, setClustersText] = useState(DEFAULTS.clusters);
  const [policy, setPolicy] = useState<SupportPolicy>(DEFAULTS.policy);
  const [lag, setLag] = useState(DEFAULTS.lag);
  const [targetChoice, setTargetChoice] = useState<string | null>(null);
  const today = useToday();
  const used = useRef(false);

  function touch() {
    if (used.current) return;
    used.current = true;
    trackEvent("tool_used", { tool: "eks-version-support" });
  }

  useSharedHash(SHARE_KEYS, (params) => {
    const v = params.get("v");
    if (v && (v === OLDER || getVersion(v))) setVersion(v);
    const n = params.get("n");
    if (n && !("error" in parseClusters(n))) setClustersText(n);
    const p = params.get("p");
    if (p === "EXTENDED" || p === "STANDARD") setPolicy(p);
    const k = cleanInt(params.get("k"), 0, MAX_SKEW);
    if (k !== null) setLag(k);
    const t = params.get("t");
    if (t && getVersion(t)) setTargetChoice(t);
  });

  const current = getVersion(version);
  const parsed = parseClusters(clustersText);
  const clusters = "error" in parsed ? null : parsed.clusters;
  const cost = current && clusters !== null && today ? supportCost(current, clusters, policy, today) : null;

  const targets = targetsFor(version);
  const target = targets.find((v) => v.version === targetChoice) ?? targets[0];
  const pathStart = current?.version ?? eksVersions.at(-1)!.version;
  const steps = target || lag > 0 ? upgradePath(pathStart, target?.version ?? pathStart, current ? lag : 0) : [];
  const controlSteps = steps.filter((s) => s.kind === "control-plane").length;
  const forcedNodes = steps.some((s) => s.kind === "nodes" && s.required);

  const exit = today ? oldestInStandard(today) : undefined;
  const fallback = today ? oldestSupported(today) : undefined;
  const hopsToExit = current && exit ? minorOf(exit.version) - minorOf(current.version) : 0;

  const summary = !current
    ? "Our EKS clusters run a Kubernetes version older than the ones AWS still supports."
    : cost && clusters !== null
      ? [
          `${plural(clusters, "EKS cluster")} on Kubernetes ${current.version}, ${PHASE_LABEL[cost.phase].toLowerCase()}, upgrade policy ${policy}.`,
          `Standard support ends ${formatDate(current.standardEnds)}, extended support ends ${formatDate(current.extendedEnds)}.`,
          `Control plane now: ${formatUsd(cost.monthlyNow)} a month.`,
          cost.extraUntilEnd > 0 ? `Extended support fees to the end date: ${formatUsd(cost.extraUntilEnd)}.` : "",
          target ? `Planned upgrade: ${current.version} to ${target.version}, ${plural(controlSteps, "control plane upgrade")} per cluster.` : "",
        ]
          .filter(Boolean)
          .join("\n")
      : "";

  return (
    <div className="space-y-16">
      <section aria-labelledby="ev-cost" className="grid grid-cols-[minmax(0,1fr)] gap-x-14 gap-y-10 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <div>
          <h2 id="ev-cost" className="type-headline text-text-primary">
            1. Your clusters
          </h2>
          <div className="mt-5 space-y-6">
            <div>
              <FieldLabel htmlFor="ev-version">Kubernetes version</FieldLabel>
              <select
                id="ev-version"
                value={version}
                onChange={(e) => {
                  setVersion(e.target.value);
                  touch();
                }}
                className={inputClass}
              >
                {eksVersions.map((v) => (
                  <option key={v.version} value={v.version}>
                    {v.version}
                  </option>
                ))}
                <option value={OLDER}>Older than {eksVersions.at(-1)!.version}</option>
              </select>
            </div>
            <div>
              <FieldLabel htmlFor="ev-clusters" hint="on this version">
                Number of clusters
              </FieldLabel>
              <input
                id="ev-clusters"
                value={clustersText}
                onChange={(e) => {
                  setClustersText(e.target.value);
                  touch();
                }}
                inputMode="numeric"
                autoComplete="off"
                aria-invalid={"error" in parsed}
                aria-describedby={"error" in parsed ? "ev-clusters-error" : undefined}
                className={inputClass}
              />
              {"error" in parsed && (
                <p id="ev-clusters-error" role="alert" className="mt-3 text-primary">
                  {parsed.error}
                </p>
              )}
            </div>
            <div>
              <FieldLabel htmlFor="ev-policy" hint="upgradePolicy.supportType">
                Upgrade policy
              </FieldLabel>
              <select
                id="ev-policy"
                value={policy}
                onChange={(e) => {
                  setPolicy(e.target.value as SupportPolicy);
                  touch();
                }}
                className={inputClass}
              >
                <option value="EXTENDED">EXTENDED: pay</option>
                <option value="STANDARD">STANDARD: upgrade</option>
              </select>
              <p className="mt-3 text-sm text-text-tertiary">
                Not sure? Clusters created with the API, CLI or infrastructure as code are EXTENDED unless you set it.
                Check with:
              </p>
              <pre className="mt-2 whitespace-pre-wrap [overflow-wrap:anywhere] rounded-sm bg-surface p-3 font-mono text-sm text-text-primary">
                {`aws eks describe-cluster \\
  --name my-cluster \\
  --query "cluster.[version,upgradePolicy.supportType]"`}
              </pre>
            </div>
          </div>
        </div>

        <div aria-live="polite" className="panel self-start p-6 sm:p-8">
          {!current ? (
            <OlderResult fallback={fallback} clusters={clusters} />
          ) : (
            <>
              <p className="type-eyebrow text-text-tertiary">Kubernetes {current.version} on EKS</p>
              <p className="mt-3 type-display-md text-text-primary">{today ? PHASE_LABEL[phaseOn(current, today)] : "Checking today’s date"}</p>
              <dl className="mt-6 border-t border-text-primary">
                <Row
                  label="Standard support ends"
                  value={formatDate(current.standardEnds)}
                  note={today ? daysNote(daysBetween(today, current.standardEnds)) : undefined}
                />
                <Row
                  label="Extended support ends"
                  value={formatDate(current.extendedEnds)}
                  note={today ? daysNote(daysBetween(today, current.extendedEnds)) : undefined}
                />
                {cost && clusters !== null && (
                  <>
                    <Row
                      label="Control plane now"
                      value={`${formatUsd(cost.monthlyNow)} / month`}
                      note={`${plural(clusters, "cluster")} at ${rate(cost.hourlyNow)} an hour, ${HOURS_PER_MONTH} hours`}
                    />
                    <Row
                      label="Extended support adds"
                      value={policy === "STANDARD" ? "Nothing" : `${formatUsd(cost.extraMonthly)} / month`}
                      note={
                        policy === "STANDARD"
                          ? "EKS upgrades the cluster instead of charging the fee."
                          : cost.phase === "standard"
                            ? `From ${formatDate(current.standardEnds)}, if the cluster is still on ${current.version}.`
                            : "Already included in the price above."
                      }
                    />
                    {cost.extendedDaysLeft > 0 && (
                      <Row
                        label="Added until the end date"
                        value={formatUsd(cost.extraUntilEnd)}
                        note={`${plural(cost.extendedDaysLeft, "day")} of extended support at ${rate(EXTRA_HOURLY)} an hour extra, if nobody upgrades.`}
                      />
                    )}
                  </>
                )}
              </dl>
              {clusters === null && <p className="mt-6 text-text-secondary">Fix the number of clusters to see the cost.</p>}

              {today && (
                <div className="mt-6 border-l-2 border-primary pl-4 text-sm text-text-secondary">
                  <p className="font-semibold text-text-primary">What happens next</p>
                  <p className="mt-1">
                    <NextEvent current={current} phase={phaseOn(current, today)} policy={policy} />
                  </p>
                  {phaseOn(current, today) !== "standard" && policy === "EXTENDED" && exit && hopsToExit > 0 && (
                    <p className="mt-2">
                      {plural(hopsToExit, "control plane upgrade")}, to {exit.version}, {hopsToExit === 1 ? "gets" : "get"} each
                      cluster back to {rate(STANDARD_HOURLY)} an hour until {formatDate(exit.standardEnds)}.
                    </p>
                  )}
                </div>
              )}
            </>
          )}

          {summary && (
            <ResultActions
              tool="eks-version-support"
              title={current ? `EKS ${current.version} support dates and cost` : "EKS version support"}
              params={() => ({ v: version, n: clustersText.trim(), p: policy, k: String(lag), ...(target ? { t: target.version } : {}) })}
              topic="Docker & Kubernetes"
              summary={summary}
            />
          )}
        </div>
      </section>

      <section aria-labelledby="ev-path" className="border-t border-border pt-12">
        <h2 id="ev-path" className="type-headline text-text-primary">
          2. Upgrade path
        </h2>
        <p className="mt-2 max-w-3xl text-text-secondary">
          EKS upgrades the control plane one minor version at a time. Nodes may run up to three minor versions behind it, and
          never ahead.
        </p>
        <div className="mt-6 grid gap-6 sm:grid-cols-2">
          <div>
            <FieldLabel htmlFor="ev-target">Upgrade to</FieldLabel>
            <select
              id="ev-target"
              value={target?.version ?? ""}
              disabled={!target}
              onChange={(e) => {
                setTargetChoice(e.target.value);
                touch();
              }}
              className={inputClass}
            >
              {!target && <option value="">Already on the newest</option>}
              {targets.map((v) => (
                <option key={v.version} value={v.version}>
                  {v.version}
                </option>
              ))}
            </select>
          </div>
          {current && (
            <div>
              <FieldLabel htmlFor="ev-lag" hint="kubelet version">
                Oldest nodes
              </FieldLabel>
              <select
                id="ev-lag"
                value={lag}
                onChange={(e) => {
                  setLag(Number(e.target.value));
                  touch();
                }}
                className={inputClass}
              >
                {Array.from({ length: MAX_SKEW + 1 }, (_, n) => (
                  <option key={n} value={n}>
                    1.{minorOf(current.version) - n}
                    {n === 0 ? " (same)" : ` (${n} behind)`}
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>

        {!current && (
          <p className="mt-6 max-w-3xl text-text-secondary">
            The steps below start from {pathStart}. From an older version, add one control plane upgrade for each minor version
            before it, and check the node versions as you go.
          </p>
        )}

        {steps.length === 0 ? (
          <p className="mt-6 text-text-secondary">
            {current
              ? `${current.version} is the newest version on EKS in this calendar, and the nodes match it. Nothing to upgrade.`
              : `Reach ${pathStart} first, one minor version at a time.`}
          </p>
        ) : (
          <ol className="mt-8 max-w-3xl border-t border-text-primary">
            {steps.map((step, i) => (
              <li key={i} className="grid grid-cols-[2rem_minmax(0,1fr)] gap-x-3 border-b border-border py-3.5">
                <span className="font-mono text-text-tertiary">{i + 1}</span>
                <div>
                  <p className="font-medium text-text-primary">
                    {step.kind === "control-plane" ? "Control plane" : "Nodes"}{" "}
                    <span className="font-mono">
                      {step.from} → {step.to}
                    </span>
                  </p>
                  <p className="mt-1 text-sm text-text-tertiary">
                    {step.kind === "nodes"
                      ? step.required
                        ? "Required first: one more control plane upgrade would leave these nodes more than three versions behind."
                        : "Bring the nodes up to the control plane version."
                      : step.nodesBehind === 1
                        ? "Nodes are one minor version behind after this."
                        : `Nodes are ${step.nodesBehind} minor versions behind after this.`}
                  </p>
                </div>
              </li>
            ))}
          </ol>
        )}
        {steps.length > 0 && (
          <p className="mt-4 max-w-3xl text-sm text-text-tertiary">
            {forcedNodes ? "This is the fewest node upgrades the skew rule allows. " : ""}
            AWS recommends keeping nodes on the control plane version, so the safer order is control plane, nodes, then add-ons
            at every version. Before each step, read the cluster&rsquo;s upgrade insights for removed APIs.
          </p>
        )}
      </section>

      <section aria-labelledby="ev-table" className="border-t border-border pt-12">
        <h2 id="ev-table" className="type-headline text-text-primary">
          3. All supported versions
        </h2>
        <p className="mt-2 max-w-3xl text-text-secondary">
          From the{" "}
          <a href={CALENDAR_URL} target="_blank" rel="noopener noreferrer" className="underline underline-offset-4">
            Amazon EKS release calendar
          </a>
          , checked on {formatDate(CALENDAR_CHECKED)}. Dates are in UTC.
        </p>
        <div className="mt-6 border-t border-text-primary sm:overflow-x-auto">
          <table role="table" className="stack-table w-full text-left sm:min-w-[44rem]">
            <caption className="sr-only">Kubernetes versions supported on Amazon EKS, with support end dates</caption>
            <thead role="rowgroup">
              <tr role="row" className="border-b border-border">
                {["Version", "On EKS since", "Standard ends", "Extended ends", "Now", "Per cluster-hour"].map((h) => (
                  <th key={h} role="columnheader" scope="col" className="py-3 pr-4 type-eyebrow text-text-tertiary">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody role="rowgroup" className="text-sm">
              {eksVersions.map((v) => {
                const phase = today ? phaseOn(v, today) : null;
                const cells: [string, string][] = [
                  ["On EKS since", formatDate(v.released)],
                  ["Standard ends", formatDate(v.standardEnds)],
                  ["Extended ends", formatDate(v.extendedEnds)],
                  ["Now", phase ? PHASE_LABEL[phase] : "…"],
                  ["Per cluster-hour", !phase ? "…" : phase === "ended" ? "Not offered" : rate(phase === "extended" ? EXTENDED_HOURLY : STANDARD_HOURLY)],
                ];
                return (
                  <tr key={v.version} role="row" className={`border-b border-border ${v.version === version ? "bg-surface" : ""}`}>
                    <td role="cell" className="stack-title py-2.5 pr-4 font-mono text-base font-medium text-text-primary">
                      {v.version}
                      {v.version === version && <span className="ml-2 font-sans text-sm font-normal text-text-tertiary">yours</span>}
                    </td>
                    {cells.map(([label, value]) => (
                      <td key={label} role="cell" data-label={label} className="py-2.5 pr-4 text-text-secondary">
                        <span>{value}</span>
                      </td>
                    ))}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <p className="mt-3 max-w-3xl text-sm text-text-tertiary">
          AWS adds a version about every four months and can change a date. For the live list, run{" "}
          <code className="font-mono text-text-primary">aws eks describe-cluster-versions</code>.
        </p>
      </section>
    </div>
  );
}

function NextEvent({ current, phase, policy }: { current: EksVersion; phase: Phase; policy: SupportPolicy }) {
  if (phase === "ended")
    return (
      <>
        Extended support for {current.version} is over. EKS upgrades the control plane to the oldest version it still supports,
        at any time and without notice, and that upgrade cannot be rolled back.
      </>
    );
  if (policy === "STANDARD")
    return phase === "standard" ? (
      <>
        After {formatDate(current.standardEnds)}, EKS upgrades the control plane to the next version. Managed node groups and
        self-managed nodes stay on the old version until you update them.
      </>
    ) : (
      <>
        Standard support for {current.version} is over, so a cluster with this policy is due an automatic upgrade. If it is
        being billed for extended support, the policy is really EXTENDED, and it can only be changed after you upgrade to a
        version in standard support.
      </>
    );
  return phase === "standard" ? (
    <>
      On {formatDate(current.standardEnds)} at 00:00 UTC the price goes from {rate(STANDARD_HOURLY)} to {rate(EXTENDED_HOURLY)} an
      hour per cluster. Upgrade before then, or set the policy to STANDARD while it still can be changed.
    </>
  ) : (
    <>
      The extra fee runs until you upgrade. After {formatDate(current.extendedEnds)}, EKS upgrades the control plane by itself, at
      any time and without notice. Managed node groups and self-managed nodes are left on {current.version}.
    </>
  );
}

function OlderResult({ fallback, clusters }: { fallback: EksVersion | undefined; clusters: number | null }) {
  return (
    <>
      <p className="type-eyebrow text-text-tertiary">Older than {eksVersions.at(-1)!.version}</p>
      <p className="mt-3 type-display-md text-text-primary">Support ended</p>
      <p className="mt-6 text-text-secondary">
        AWS no longer lists this version, so there are no dates to show. EKS upgrades control planes in this state to the oldest
        version it still supports{fallback ? `, ${fallback.version} today` : ""}, at any time and without notice. Nodes are not
        upgraded with it.
      </p>
      {clusters !== null && (
        <p className="mt-4 text-text-secondary">
          The oldest supported version is itself in extended support, at {rate(EXTENDED_HOURLY)} an hour:{" "}
          {formatUsd(EXTENDED_HOURLY * HOURS_PER_MONTH * clusters)} a month for {plural(clusters, "cluster")}.
        </p>
      )}
    </>
  );
}
