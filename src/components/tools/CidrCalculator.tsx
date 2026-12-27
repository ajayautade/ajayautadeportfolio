"use client";

import { useMemo, useRef, useState } from "react";
import CopyButton from "@/components/site/CopyButton";
import { type Cidr, COPY_LIMIT, describeCidr, rangeToCidrs, readBlock, splitCidr, subnetList, toIp } from "@/lib/cidr";
import {
  type Cidr6,
  describeCidr6,
  groupDigits,
  looksLikeIpv6,
  parseCidr6,
  pow2,
  powerText,
  splitCidr6,
  subnetList6,
} from "@/lib/cidr6";
import { cleanInt, cleanText } from "@/lib/share";
import { trackEvent } from "@/lib/track";
import { Examples, FieldLabel, inputClass, Row } from "./fields";
import ResultActions, { useSharedHash } from "./ResultActions";
import CidrVpcPlanner, { VPC_SHARE_KEYS } from "./CidrVpcPlanner";
import CidrHostsToPrefix, { HOSTS_SHARE_KEYS } from "./CidrHostsToPrefix";
import CidrOverlapCheck, { OVERLAP_SHARE_KEYS } from "./CidrOverlapCheck";
import { tabClass, thClass } from "./cidr-shared";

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

/** Long IPv6 text breaks anywhere rather than pushing the page sideways on a phone. */
const wrap = "[overflow-wrap:anywhere]";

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

/** Reads either family; IPv6 is anything with a colon in it. */
function parseAny(input: string): { family: 4; cidr: Cidr; note?: string } | { family: 6; cidr: Cidr6 } | { range: { start: number; end: number } } | { error: string } {
  if (looksLikeIpv6(input)) {
    const cidr = parseCidr6(input);
    return "error" in cidr ? cidr : { family: 6, cidr };
  }
  const block = readBlock(input);
  return "cidr" in block ? { family: 4, ...block } : block;
}

function SplitView({ initial }: { initial: URLSearchParams | null }) {
  const [input, setInput] = useState(() => {
    const cidr = cleanText(initial?.get("cidr") ?? null, 60);
    return cidr !== null && !("error" in parseAny(cidr)) ? cidr : "10.0.0.0/16";
  });
  // Null until a prefix is picked or shared; each family then has its own default.
  const [newPrefix, setNewPrefix] = useState<number | null>(() => cleanInt(initial?.get("prefix") ?? null, 1, 128));
  const used = useRef(false);

  const parsed = useMemo(() => parseAny(input), [input]);

  function change(value: string) {
    setInput(value);
    if (!used.current) {
      used.current = true;
      trackEvent("tool_used", { tool: "cidr" });
    }
  }

  return (
    <div>
      <FieldLabel htmlFor="cidr-input" hint="IPv4 or IPv6. A subnet mask or a range such as 10.0.0.1 - 10.0.0.50 works too">
        CIDR block
      </FieldLabel>
      <input
        id="cidr-input"
        value={input}
        onChange={(event) => change(event.target.value)}
        spellCheck={false}
        autoComplete="off"
        autoCapitalize="off"
        inputMode="text"
        aria-invalid={"error" in parsed}
        aria-describedby={"error" in parsed ? "cidr-error" : undefined}
        className={`${inputClass} max-w-xl text-lg`}
      />
      <Examples
        items={["10.0.0.0/16", "172.31.0.0/20", "192.168.1.0 255.255.255.0", "10.0.0.1 - 10.0.0.50", "2001:db8:1234:1a00::/56", "fd00::/48"]}
        onPick={change}
      />

      {"error" in parsed ? (
        <p id="cidr-error" role="alert" className="mt-6 text-primary">
          {parsed.error}
        </p>
      ) : "range" in parsed ? (
        <RangeBlocks {...parsed.range} input={input} />
      ) : parsed.family === 4 ? (
        <>
          {parsed.note && <p className="mt-6 text-text-secondary">{parsed.note}</p>}
          <Split4 cidr={parsed.cidr} input={input} newPrefix={newPrefix} onPrefix={setNewPrefix} />
        </>
      ) : (
        <Split6 cidr={parsed.cidr} input={input} newPrefix={newPrefix} onPrefix={setNewPrefix} />
      )}
    </div>
  );
}

/** The blocks that cover a range exactly, for a firewall or security group that takes CIDR only. */
function RangeBlocks({ start, end, input }: { start: number; end: number; input: string }) {
  const cidrs = rangeToCidrs(start, end);
  const total = end - start + 1;
  // The smallest single block around the range, for when a few extra addresses do no harm.
  let around = describeCidr({ ip: start, prefix: 32 });
  for (let prefix = 32; describeCidr({ ip: end, prefix }).network !== around.network; prefix--) around = describeCidr({ ip: start, prefix: prefix - 1 });
  const headline = `${number(total)} ${total === 1 ? "address" : "addresses"} in ${number(cidrs.length)} CIDR ${cidrs.length === 1 ? "block" : "blocks"}`;
  return (
    <section aria-labelledby="cidr-result" className="panel mt-10 p-6 sm:p-8">
      <div className="flex items-start justify-between gap-4">
        <h2 id="cidr-result" className="type-card-title text-text-primary">
          {headline}
        </h2>
        <CopyButton text={cidrs.join("\n")} label="Copy all" />
      </div>
      <p className="mt-2 max-w-2xl text-text-secondary">
        These cover {toIp(start)} to {toIp(end)} exactly.
        {cidrs.length > 1 && ` The smallest single block around them is ${around.cidr}, which also holds ${number(around.total - total)} other addresses.`}
      </p>
      <ul className="mt-5 grid gap-x-8 border-t border-text-primary sm:grid-cols-2">
        {cidrs.map((cidr) => (
          <li key={cidr} className="border-b border-border py-2.5 font-mono text-text-primary">
            {cidr}
          </li>
        ))}
      </ul>
      <ResultActions
        tool="cidr"
        title="IP range as CIDR blocks"
        params={() => ({ view: "split", cidr: input.trim() })}
        topic="Cloud infrastructure on AWS"
        summary={`${toIp(start)} to ${toIp(end)}: ${headline}. ${cidrs.join(", ")}`}
      />
    </section>
  );
}

interface SplitProps<T> {
  cidr: T;
  input: string;
  newPrefix: number | null;
  onPrefix: (prefix: number) => void;
}

function Split4({ cidr: parsed, input, newPrefix, onPrefix }: SplitProps<Cidr>) {
  const info = describeCidr(parsed);

  // Offer splits up to 8 bits deeper; keep the chosen one inside that range.
  const options = Array.from({ length: Math.min(8, 32 - parsed.prefix) }, (_, i) => parsed.prefix + i + 1);
  const chosen =
    newPrefix !== null && options.includes(newPrefix) ? newPrefix : options[Math.min(1, options.length - 1)];
  const split = chosen ? splitCidr(parsed, chosen) : null;
  const copy = chosen ? subnetList(parsed, chosen) : null;

  const summary = [
    `CIDR ${info.cidr}: network ${info.network}, broadcast ${info.broadcast}, usable range ${info.firstHost} – ${info.lastHost}.`,
    `${number(info.usable)} usable hosts${info.awsUsable === null ? "" : ` (${number(info.awsUsable)} in an AWS subnet)`}. Address type: ${info.scope}.`,
    split && chosen ? `Split into ${number(split.count)} subnets of /${chosen}, ${number(split.subnets[0].usable)} usable hosts each.` : "",
  ]
    .filter(Boolean)
    .join("\n");

  return (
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
                <span className="font-mono text-text-primary">{number(split.subnets[0].usable)}</span> usable hosts.
              </p>
            </div>
            <div>
              <FieldLabel htmlFor="cidr-prefix">New prefix</FieldLabel>
              <select
                id="cidr-prefix"
                value={chosen}
                onChange={(event) => onPrefix(Number(event.target.value))}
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

          <SubnetTable
            rows={split.subnets.map((s) => ({ cidr: s.cidr, first: s.first, last: s.last }))}
            firstLabel="First host"
            lastLabel="Last host"
            minWidth="sm:min-w-[32rem]"
          />
          <ListFooter
            shown={split.subnets.length}
            count={number(split.count)}
            more={split.count > split.subnets.length}
            copied={copy?.capped ? number(COPY_LIMIT) : null}
            text={(copy?.cidrs ?? []).join("\n")}
          />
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
  );
}

/** Deepest split offered below an IPv6 block: a /48 can go to /64 in one step. */
const IPV6_SPLIT_DEPTH = 16;

function Split6({ cidr: parsed, input, newPrefix, onPrefix }: SplitProps<Cidr6>) {
  const info = describeCidr6(parsed);

  const options = Array.from(
    { length: Math.min(IPV6_SPLIT_DEPTH, 128 - parsed.prefix) },
    (_, i) => parsed.prefix + i + 1,
  );
  // Default to /64, the size of an IPv6 LAN, when it is in reach; otherwise 8 bits deeper, or as deep as allowed.
  const fallback = options.includes(64) ? 64 : options[Math.min(7, options.length - 1)];
  const chosen = newPrefix !== null && options.includes(newPrefix) ? newPrefix : fallback;
  const split = chosen ? splitCidr6(parsed, chosen) : null;
  const copy = chosen ? subnetList6(parsed, chosen, COPY_LIMIT) : null;
  const countText = chosen ? powerText(chosen - parsed.prefix) : "";
  const eachText = chosen ? powerText(128 - chosen) : "";

  const summary = [
    `IPv6 block ${info.cidr}: ${info.first} – ${info.last}.`,
    `Total addresses: ${info.totalText}. Address type: ${info.scope}.`,
    split && chosen ? `Split into ${countText} subnets of /${chosen}, ${eachText} addresses each.` : "",
  ]
    .filter(Boolean)
    .join("\n");

  return (
    <>
      <section aria-labelledby="cidr-result" className="panel mt-10 p-6 sm:p-8">
        <h2 id="cidr-result" className={`type-eyebrow normal-case text-text-tertiary ${wrap}`}>
          {info.cidr}
        </h2>
        <dl className="mt-3 border-t border-text-primary">
          <Row
            label="Network address"
            value={<span className={wrap}>{info.network}</span>}
            note={<span className={`font-mono ${wrap}`}>{info.expanded}</span>}
          />
          <Row label="First address" value={<span className={wrap}>{info.first}</span>} />
          <Row label="Last address" value={<span className={wrap}>{info.last}</span>} />
          <Row label="Total addresses" value={<span className={wrap}>{info.totalText}</span>} />
          <Row
            label="Broadcast address"
            value="None"
            note="IPv6 has no broadcast; multicast does that job (RFC 4291), so no address is held back for it. The first address is the Subnet-Router anycast address (RFC 4291 section 2.6.1)."
          />
          {info.slash64s !== null && (
            <Row
              label="/64 subnets"
              value={<span className={wrap}>{info.slash64s}</span>}
              note="A LAN subnet is normally a /64, because address autoconfiguration (SLAAC) uses 64-bit interface IDs."
            />
          )}
          <Row
            label="Usable in an AWS subnet"
            value={info.awsUsable === null ? "n/a" : <span className={wrap}>{info.awsUsable}</span>}
            note={
              info.awsUsable === null
                ? "AWS IPv6 subnets must be /44 to /64, in steps of 4."
                : "AWS reserves the first four addresses and the last one in every IPv6 subnet too."
            }
          />
          <Row label="Address type" value={info.scope} />
        </dl>
      </section>

      {split && chosen && (
        <section aria-labelledby="cidr-split" className="mt-12">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
            <div className="min-w-0">
              <h2 id="cidr-split" className="type-headline text-text-primary">
                Split it into subnets
              </h2>
              <p className={`mt-2 text-text-secondary ${wrap}`}>
                <span className="font-mono text-text-primary">{countText}</span> subnets of{" "}
                <span className="font-mono text-text-primary">/{chosen}</span>, each with{" "}
                <span className="font-mono text-text-primary">{eachText}</span> addresses.
              </p>
            </div>
            <div className="shrink-0">
              <FieldLabel htmlFor="cidr-prefix">New prefix</FieldLabel>
              <select
                id="cidr-prefix"
                value={chosen}
                onChange={(event) => onPrefix(Number(event.target.value))}
                className={`${inputClass} sm:w-56`}
              >
                {options.map((prefix) => (
                  <option key={prefix} value={prefix}>
                    /{prefix} ({groupDigits(pow2(prefix - parsed.prefix))} subnets)
                  </option>
                ))}
              </select>
            </div>
          </div>

          <SubnetTable rows={split.subnets} firstLabel="First address" lastLabel="Last address" minWidth="sm:min-w-[40rem]" />
          <ListFooter
            shown={split.subnets.length}
            count={groupDigits(split.count)}
            more={split.count > BigInt(split.subnets.length)}
            copied={copy?.capped ? number(COPY_LIMIT) : null}
            text={(copy?.cidrs ?? []).join("\n")}
          />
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
  );
}

function SubnetTable({
  rows,
  firstLabel,
  lastLabel,
  minWidth,
}: {
  rows: { cidr: string; first: string; last: string }[];
  firstLabel: string;
  lastLabel: string;
  minWidth: string;
}) {
  return (
    <div className="mt-6 border-t border-text-primary sm:overflow-x-auto">
      <table role="table" className={`stack-table w-full text-left ${minWidth}`}>
        <thead role="rowgroup">
          <tr role="row" className="border-b border-border">
            <th role="columnheader" scope="col" className={thClass}>#</th>
            <th role="columnheader" scope="col" className={thClass}>Subnet</th>
            <th role="columnheader" scope="col" className={thClass}>{firstLabel}</th>
            <th role="columnheader" scope="col" className="py-3 type-eyebrow text-text-tertiary">{lastLabel}</th>
          </tr>
        </thead>
        <tbody role="rowgroup" className="font-mono text-sm">
          {rows.map((subnet, i) => (
            <tr key={subnet.cidr} role="row" className="border-b border-border">
              <td role="cell" className="stack-title py-2.5 pr-4 text-text-tertiary">
                <span className="sm:hidden">Subnet </span>
                {i + 1}
              </td>
              <td role="cell" data-label="Subnet" className="py-2.5 pr-4 text-text-primary">
                <span className={wrap}>{subnet.cidr}</span>
              </td>
              <td role="cell" data-label={firstLabel} className="py-2.5 pr-4 text-text-secondary">
                <span className={wrap}>{subnet.first}</span>
              </td>
              <td role="cell" data-label={lastLabel} className="py-2.5 text-text-secondary">
                <span className={wrap}>{subnet.last}</span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function ListFooter({
  shown,
  count,
  more,
  copied,
  text,
}: {
  shown: number;
  /** The full count, already formatted. */
  count: string;
  more: boolean;
  /** The copy limit, formatted, when the list is longer than it. */
  copied: string | null;
  text: string;
}) {
  return (
    <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
      <p className={`text-sm text-text-tertiary ${wrap}`}>
        {more
          ? `Showing the first ${shown} of ${count}. ${copied ? `Copy list copies the first ${copied}.` : `Copy list copies all ${count}.`}`
          : "All subnets shown."}
      </p>
      <CopyButton text={text} label="Copy list" />
    </div>
  );
}
