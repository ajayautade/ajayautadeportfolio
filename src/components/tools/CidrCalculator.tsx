"use client";

import { useMemo, useRef, useState } from "react";
import CopyButton from "@/components/site/CopyButton";
import { COPY_LIMIT, describeCidr, parseCidr, splitCidr, subnetList } from "@/lib/cidr";
import { cleanInt, cleanText } from "@/lib/share";
import { trackEvent } from "@/lib/track";
import { Examples, FieldLabel, inputClass, Row } from "./fields";
import ResultActions, { useSharedHash } from "./ResultActions";
import CidrVpcPlanner, { VPC_SHARE_KEYS } from "./CidrVpcPlanner";
import CidrHostsToPrefix, { HOSTS_SHARE_KEYS } from "./CidrHostsToPrefix";
import CidrOverlapCheck, { OVERLAP_SHARE_KEYS } from "./CidrOverlapCheck";
import { tabClass } from "./cidr-shared";

const number = (n: number) => n.toLocaleString("en-US");

const VIEWS = [
  { id: "split", label: "Split a block" },
  { id: "vpc", label: "AWS VPC planner" },
  { id: "hosts", label: "Hosts to prefix" },
  { id: "overlap", label: "Overlap check" },
] as const;

type View = (typeof VIEWS)[number]["id"];

const SPLIT_SHARE_KEYS = ["cidr", "prefix"];
const SHARE_KEYS = ["view", ...SPLIT_SHARE_KEYS, ...VPC_SHARE_KEYS, ...HOSTS_SHARE_KEYS, ...OVERLAP_SHARE_KEYS];

/**
 * Four CIDR tools behind tabs. Every view stays mounted so its inputs survive switching tabs. A shared link is
 * read once here; the views are then remounted with it so each can take the keys it owns.
 */
export default function CidrCalculator() {
  const [view, setView] = useState<View>("split");
  const [shared, setShared] = useState<{ params: URLSearchParams; seq: number } | null>(null);

  useSharedHash(SHARE_KEYS, (params) => {
    const named = VIEWS.find((v) => v.id === params.get("view"));
    setView(named ? named.id : "split");
    setShared((prev) => ({ params, seq: (prev?.seq ?? 0) + 1 }));
  });

  const key = shared?.seq ?? 0;
  const initial = shared?.params ?? null;

  return (
    <div>
      <div role="tablist" aria-label="Calculator" className="flex flex-wrap gap-2">
        {VIEWS.map((v) => (
          <button
            key={v.id}
            id={`cidr-tab-${v.id}`}
            type="button"
            role="tab"
            aria-selected={view === v.id}
            aria-controls={`cidr-panel-${v.id}`}
            onClick={() => setView(v.id)}
            className={tabClass(view === v.id)}
          >
            {v.label}
          </button>
        ))}
      </div>
      {VIEWS.map((v) => (
        <div
          key={v.id}
          id={`cidr-panel-${v.id}`}
          role="tabpanel"
          aria-labelledby={`cidr-tab-${v.id}`}
          hidden={view !== v.id}
          className="mt-10"
        >
          {v.id === "split" && <SplitView key={key} initial={initial} />}
          {v.id === "vpc" && <CidrVpcPlanner key={key} initial={initial} />}
          {v.id === "hosts" && <CidrHostsToPrefix key={key} initial={initial} />}
          {v.id === "overlap" && <CidrOverlapCheck key={key} initial={initial} />}
        </div>
      ))}
    </div>
  );
}

function SplitView({ initial }: { initial: URLSearchParams | null }) {
  const [input, setInput] = useState(() => {
    const cidr = cleanText(initial?.get("cidr") ?? null, 50);
    return cidr !== null && !("error" in parseCidr(cidr)) ? cidr : "10.0.0.0/16";
  });
  const [newPrefix, setNewPrefix] = useState(() => cleanInt(initial?.get("prefix") ?? null, 1, 32) ?? 18);
  const used = useRef(false);

  const parsed = useMemo(() => parseCidr(input), [input]);
  const ok = !("error" in parsed);
  const info = ok ? describeCidr(parsed) : null;

  // Offer splits up to 8 bits deeper; keep the chosen one inside that range.
  const options = ok ? Array.from({ length: Math.min(8, 32 - parsed.prefix) }, (_, i) => parsed.prefix + i + 1) : [];
  const chosen = options.includes(newPrefix) ? newPrefix : options[Math.min(1, options.length - 1)];
  const split = ok && chosen ? splitCidr(parsed, chosen) : null;
  const copy = ok && chosen ? subnetList(parsed, chosen) : null;

  const summary =
    ok && info
      ? [
          `CIDR ${info.cidr}: network ${info.network}, broadcast ${info.broadcast}, usable range ${info.firstHost} – ${info.lastHost}.`,
          `${number(info.usable)} usable hosts${info.awsUsable === null ? "" : ` (${number(info.awsUsable)} in an AWS subnet)`}. Address type: ${info.scope}.`,
          split && chosen ? `Split into ${number(split.count)} subnets of /${chosen}, ${number(split.subnets[0].usable)} usable hosts each.` : "",
        ]
          .filter(Boolean)
          .join("\n")
      : "";

  function change(value: string) {
    setInput(value);
    if (!used.current) {
      used.current = true;
      trackEvent("tool_used", { tool: "cidr" });
    }
  }

  return (
    <div>
      <FieldLabel htmlFor="cidr-input">CIDR block</FieldLabel>
      <input
        id="cidr-input"
        value={input}
        onChange={(event) => change(event.target.value)}
        spellCheck={false}
        autoComplete="off"
        inputMode="text"
        aria-invalid={!ok}
        aria-describedby={!ok ? "cidr-error" : undefined}
        className={`${inputClass} max-w-md text-lg`}
      />
      <Examples items={["10.0.0.0/16", "172.31.0.0/20", "192.168.1.0/24", "10.0.3.0/28"]} onPick={change} />

      {"error" in parsed ? (
        <p id="cidr-error" role="alert" className="mt-6 text-primary">
          {parsed.error}
        </p>
      ) : (
        info && (
          <>
            <section aria-labelledby="cidr-result" className="panel mt-10 p-6 sm:p-8">
              <h2 id="cidr-result" className="type-eyebrow text-text-tertiary">
                {info.cidr}
              </h2>
              <dl className="mt-3 border-t border-text-primary">
                <Row label="Network address" value={info.network} />
                <Row label="Broadcast address" value={info.broadcast} />
                <Row label="Usable range" value={`${info.firstHost} – ${info.lastHost}`} />
                <Row label="Subnet mask" value={info.netmask} note={`Wildcard mask ${info.wildcard}`} />
                <Row label="Total addresses" value={number(info.total)} />
                <Row
                  label="Usable hosts"
                  value={number(info.usable)}
                  note={
                    parsed.prefix >= 31
                      ? "A /31 or /32 has no separate network and broadcast address."
                      : "Total minus the network and broadcast addresses."
                  }
                />
                <Row
                  label="Usable in an AWS subnet"
                  value={info.awsUsable === null ? "n/a" : number(info.awsUsable)}
                  note={
                    info.awsUsable === null
                      ? "AWS subnets must be between /16 and /28."
                      : "AWS reserves 5 addresses in every subnet: the first four and the last."
                  }
                />
                <Row label="Address type" value={info.scope} />
              </dl>
            </section>

            {split && chosen && (
              <section aria-labelledby="cidr-split" className="mt-12">
                <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
                  <div>
                    <h2 id="cidr-split" className="type-headline text-text-primary">
                      Split it into subnets
                    </h2>
                    <p className="mt-2 text-text-secondary">
                      <span className="font-mono text-text-primary">{number(split.count)}</span> subnets of{" "}
                      <span className="font-mono text-text-primary">/{chosen}</span>, each with{" "}
                      <span className="font-mono text-text-primary">{number(split.subnets[0].usable)}</span> usable
                      hosts.
                    </p>
                  </div>
                  <div>
                    <FieldLabel htmlFor="cidr-prefix">New prefix</FieldLabel>
                    <select
                      id="cidr-prefix"
                      value={chosen}
                      onChange={(event) => setNewPrefix(Number(event.target.value))}
                      className={`${inputClass} sm:w-56`}
                    >
                      {options.map((prefix) => (
                        <option key={prefix} value={prefix}>
                          /{prefix} ({number(2 ** (prefix - parsed.prefix))} subnets)
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="mt-6 border-t border-text-primary sm:overflow-x-auto">
                  <table role="table" className="stack-table w-full text-left sm:min-w-[32rem]">
                    <thead role="rowgroup">
                      <tr role="row" className="border-b border-border">
                        <th role="columnheader" scope="col" className="py-3 pr-4 type-eyebrow text-text-tertiary">#</th>
                        <th role="columnheader" scope="col" className="py-3 pr-4 type-eyebrow text-text-tertiary">Subnet</th>
                        <th role="columnheader" scope="col" className="py-3 pr-4 type-eyebrow text-text-tertiary">First host</th>
                        <th role="columnheader" scope="col" className="py-3 type-eyebrow text-text-tertiary">Last host</th>
                      </tr>
                    </thead>
                    <tbody role="rowgroup" className="font-mono text-sm">
                      {split.subnets.map((subnet, i) => (
                        <tr key={subnet.cidr} role="row" className="border-b border-border">
                          <td role="cell" className="stack-title py-2.5 pr-4 text-text-tertiary">
                            <span className="sm:hidden">Subnet </span>
                            {i + 1}
                          </td>
                          <td role="cell" data-label="Subnet" className="py-2.5 pr-4 text-text-primary">
                            <span>{subnet.cidr}</span>
                          </td>
                          <td role="cell" data-label="First host" className="py-2.5 pr-4 text-text-secondary">
                            <span>{subnet.first}</span>
                          </td>
                          <td role="cell" data-label="Last host" className="py-2.5 text-text-secondary">
                            <span>{subnet.last}</span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
                  <p className="text-sm text-text-tertiary">
                    {split.count > split.subnets.length
                      ? `Showing the first ${split.subnets.length} of ${number(split.count)}. ${
                          copy?.capped
                            ? `Copy list copies the first ${number(COPY_LIMIT)}.`
                            : `Copy list copies all ${number(split.count)}.`
                        }`
                      : "All subnets shown."}
                  </p>
                  <CopyButton text={(copy?.cidrs ?? []).join("\n")} label="Copy list" />
                </div>
              </section>
            )}

            <ResultActions
              tool="cidr"
              title={`${info.cidr} subnet calculation`}
              params={() => ({ cidr: input.trim(), ...(chosen ? { prefix: String(chosen) } : {}) })}
              topic="Cloud infrastructure on AWS"
              summary={summary}
            />
          </>
        )
      )}
    </div>
  );
}
