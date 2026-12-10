"use client";

import { useMemo, useRef, useState } from "react";
import CodeBlock from "@/components/site/CodeBlock";
import CopyButton from "@/components/site/CopyButton";
import {
  AWS_MAX_PREFIX,
  AWS_MIN_PREFIX,
  MAX_AZS,
  planVpc,
  TIERS,
  type TierId,
  VPC_NAME_PATTERN,
} from "@/lib/cidr";
import { cleanInt, cleanText } from "@/lib/share";
import { trackEvent } from "@/lib/track";
import { Examples, FieldLabel, inputClass } from "./fields";
import ResultActions from "./ResultActions";
import { Choice, number, thClass } from "./cidr-shared";

export const VPC_SHARE_KEYS = ["vpc", "azs", "tiers", "sizing", "pp", "pv", "pd", "name", "v6"];

const PREFIX_KEYS: Record<TierId, string> = { public: "pp", private: "pv", database: "pd" };
const DEFAULT_PREFIXES: Record<TierId, number> = { public: 24, private: 20, database: 24 };
const SIZING = [
  { id: "auto", label: "Equal sizes" },
  { id: "custom", label: "Size per tier" },
] as const;
const PREFIX_OPTIONS = Array.from({ length: AWS_MAX_PREFIX - AWS_MIN_PREFIX + 1 }, (_, i) => AWS_MIN_PREFIX + i);

function readShared(initial: URLSearchParams | null) {
  const get = (key: string) => initial?.get(key) ?? null;
  const tiers = (cleanText(get("tiers"), 40) ?? "")
    .split(",")
    .filter((t): t is TierId => TIERS.some((tier) => tier.id === t));
  const prefixes = { ...DEFAULT_PREFIXES };
  for (const tier of TIERS) {
    const value = cleanInt(get(PREFIX_KEYS[tier.id]), AWS_MIN_PREFIX, AWS_MAX_PREFIX);
    if (value !== null) prefixes[tier.id] = value;
  }
  const name = cleanText(get("name"), 40);
  return {
    vpc: cleanText(get("vpc"), 50) ?? "10.0.0.0/16",
    azs: cleanInt(get("azs"), 1, MAX_AZS) ?? 3,
    tiers: tiers.length > 0 ? tiers : TIERS.map((t) => t.id),
    sizing: get("sizing") === "custom" ? ("custom" as const) : ("auto" as const),
    prefixes,
    name: name !== null && VPC_NAME_PATTERN.test(name) ? name : "main",
    // Links made before IPv6 was added have no v6 key, so they open IPv4-only as before.
    ipv6: get("v6") === "1",
  };
}

export default function CidrVpcPlanner({ initial }: { initial: URLSearchParams | null }) {
  const [start] = useState(() => readShared(initial));
  const [vpc, setVpc] = useState(start.vpc);
  const [azs, setAzs] = useState(start.azs);
  const [tiers, setTiers] = useState<TierId[]>(start.tiers);
  const [sizing, setSizing] = useState<"auto" | "custom">(start.sizing);
  const [prefixes, setPrefixes] = useState(start.prefixes);
  const [name, setName] = useState(start.name);
  const [ipv6, setIpv6] = useState(start.ipv6);
  const used = useRef(false);

  const result = useMemo(
    () => planVpc({ vpc, azs, tiers, sizing, prefixes, name, ipv6 }),
    [vpc, azs, tiers, sizing, prefixes, name, ipv6],
  );

  function touch() {
    if (!used.current) {
      used.current = true;
      trackEvent("tool_used", { tool: "cidr" });
    }
  }

  const toggleTier = (id: TierId, on: boolean) => {
    touch();
    setTiers((list) => (on ? [...list, id] : list.filter((t) => t !== id)));
  };

  const summary =
    "error" in result
      ? ""
      : [
          `AWS VPC plan for ${result.vpc} across ${azs} Availability Zone${azs === 1 ? "" : "s"}:`,
          ...result.subnets.map(
            (s) =>
              `- ${s.name}: ${s.cidr} (${number(s.usable)} usable)${
                s.ipv6Index === null ? "" : `, IPv6 /64 number ${s.ipv6Index} of the VPC's /56`
              }`,
          ),
          `Spare for growth: ${result.spare.length > 0 ? result.spare.join(", ") : "none"}.`,
        ].join("\n");

  return (
    <div>
      <div className="grid gap-x-8 gap-y-6 sm:grid-cols-2">
        <div className="sm:col-span-2">
          <FieldLabel htmlFor="vpc-cidr" hint="/16 to /28">
            VPC CIDR block
          </FieldLabel>
          <input
            id="vpc-cidr"
            value={vpc}
            onChange={(event) => {
              touch();
              setVpc(event.target.value);
            }}
            spellCheck={false}
            autoComplete="off"
            aria-invalid={"error" in result}
            aria-describedby={"error" in result ? "vpc-error" : undefined}
            className={`${inputClass} max-w-md text-lg`}
          />
          <Examples
            items={["10.0.0.0/16", "10.20.0.0/20", "172.31.0.0/16", "192.168.0.0/22"]}
            onPick={(value) => {
              touch();
              setVpc(value);
            }}
          />
        </div>
        <div>
          <FieldLabel htmlFor="vpc-azs">Availability Zones</FieldLabel>
          <select
            id="vpc-azs"
            value={azs}
            onChange={(event) => {
              touch();
              setAzs(Number(event.target.value));
            }}
            className={inputClass}
          >
            {Array.from({ length: MAX_AZS }, (_, i) => i + 1).map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </select>
        </div>
        <div>
          <FieldLabel htmlFor="vpc-name" hint="for Name tags">
            Name
          </FieldLabel>
          <input
            id="vpc-name"
            value={name}
            onChange={(event) => {
              touch();
              setName(event.target.value);
            }}
            spellCheck={false}
            autoComplete="off"
            className={inputClass}
          />
        </div>
      </div>

      <fieldset className="mt-8">
        <legend className="type-eyebrow text-text-secondary">Tiers</legend>
        <ul className="mt-2 space-y-1">
          {TIERS.map((tier) => (
            <li key={tier.id}>
              <label className="flex min-h-11 items-start gap-3 py-2 text-text-primary">
                <input
                  type="checkbox"
                  checked={tiers.includes(tier.id)}
                  onChange={(event) => toggleTier(tier.id, event.target.checked)}
                  className="mt-1 h-4 w-4 shrink-0 accent-[var(--color-text-primary)]"
                />
                <span>
                  <span className="font-medium">{tier.label}</span>
                  <span className="block text-sm text-text-tertiary">{tier.note}</span>
                </span>
              </label>
            </li>
          ))}
        </ul>
      </fieldset>

      <fieldset className="mt-6">
        <legend className="type-eyebrow text-text-secondary">IPv6</legend>
        <label className="mt-2 flex min-h-11 items-start gap-3 py-2 text-text-primary">
          <input
            type="checkbox"
            checked={ipv6}
            onChange={(event) => {
              touch();
              setIpv6(event.target.checked);
            }}
            className="mt-1 h-4 w-4 shrink-0 accent-[var(--color-text-primary)]"
          />
          <span>
            <span className="font-medium">Add IPv6 (dual stack)</span>
            <span className="block text-sm text-text-tertiary">
              AWS gives the VPC a /56 from Amazon&rsquo;s pool, and the plan gives each subnet one /64 of it, the usual
              size. You cannot choose the range, so the plan numbers the /64s instead of naming addresses.
            </span>
          </span>
        </label>
      </fieldset>

      <div className="mt-6">
        <span className="type-eyebrow text-text-secondary">Subnet size</span>
        <Choice
          label="Subnet size"
          options={SIZING}
          value={sizing}
          onChange={(id) => {
            touch();
            setSizing(id);
          }}
        />
        {sizing === "auto" ? (
          <p className="mt-3 text-sm text-text-tertiary">
            Every subnet gets the same, largest size that fits. Any space left over is listed below.
          </p>
        ) : (
          <div className="mt-5 grid gap-5 sm:grid-cols-3">
            {TIERS.filter((t) => tiers.includes(t.id)).map((tier) => (
              <div key={tier.id}>
                <FieldLabel htmlFor={`vpc-prefix-${tier.id}`}>{tier.label}</FieldLabel>
                <select
                  id={`vpc-prefix-${tier.id}`}
                  value={prefixes[tier.id]}
                  onChange={(event) => {
                    touch();
                    setPrefixes((p) => ({ ...p, [tier.id]: Number(event.target.value) }));
                  }}
                  className={inputClass}
                >
                  {PREFIX_OPTIONS.map((p) => (
                    <option key={p} value={p}>
                      /{p} ({number(2 ** (32 - p) - 5)} usable)
                    </option>
                  ))}
                </select>
              </div>
            ))}
          </div>
        )}
      </div>

      {"error" in result ? (
        <p id="vpc-error" role="alert" className="mt-8 text-primary">
          {result.error}
        </p>
      ) : (
        <section aria-labelledby="vpc-result" className="mt-12">
          <h2 id="vpc-result" className="type-headline text-text-primary">
            {result.subnets.length} subnet{result.subnets.length === 1 ? "" : "s"} in {result.vpc}
          </h2>
          <p className="mt-2 text-text-secondary">
            <span className="font-mono text-text-primary">{number(result.total - result.spareAddresses)}</span> of{" "}
            <span className="font-mono text-text-primary">{number(result.total)}</span> addresses allocated. Usable
            IPs leave out the 5 that AWS reserves in every subnet.
          </p>
          {(result.normalisedFrom || result.warnings.length > 0) && (
            <ul className="mt-4 space-y-2 border-l-2 border-primary pl-4 text-sm text-text-secondary">
              {result.normalisedFrom && (
                <li>
                  <span className="font-mono">{result.normalisedFrom}</span> has host bits set; AWS would create it as{" "}
                  <span className="font-mono">{result.vpc}</span>, so the plan uses that.
                </li>
              )}
              {result.warnings.map((warning) => (
                <li key={warning}>{warning}</li>
              ))}
            </ul>
          )}

          <div className="mt-6 border-t border-text-primary sm:overflow-x-auto">
            <table
              role="table"
              className={`stack-table w-full text-left ${result.ipv6 ? "sm:min-w-[44rem]" : "sm:min-w-[36rem]"}`}
            >
              <thead role="rowgroup">
                <tr role="row" className="border-b border-border">
                  <th role="columnheader" scope="col" className={thClass}>Subnet</th>
                  <th role="columnheader" scope="col" className={thClass}>Zone</th>
                  <th role="columnheader" scope="col" className={thClass}>CIDR</th>
                  <th role="columnheader" scope="col" className={thClass}>Usable range</th>
                  {result.ipv6 && (
                    <th role="columnheader" scope="col" className={thClass}>IPv6 /64</th>
                  )}
                  <th role="columnheader" scope="col" className="py-3 type-eyebrow text-text-tertiary sm:text-right">Usable IPs</th>
                </tr>
              </thead>
              <tbody role="rowgroup" className="font-mono text-sm">
                {result.subnets.map((s) => (
                  <tr key={s.name} role="row" className="border-b border-border">
                    <td role="cell" className="stack-title py-2.5 pr-4 text-text-primary">
                      {s.name}
                    </td>
                    <td role="cell" data-label="Zone" className="py-2.5 pr-4 text-text-secondary">
                      <span>AZ {s.az + 1}</span>
                    </td>
                    <td role="cell" data-label="CIDR" className="py-2.5 pr-4 text-text-primary">
                      <span>{s.cidr}</span>
                    </td>
                    <td role="cell" data-label="Usable range" className="py-2.5 pr-4 text-text-secondary">
                      <span className="[overflow-wrap:anywhere]">
                        {s.firstUsable} – {s.lastUsable}
                      </span>
                    </td>
                    {s.ipv6Index !== null && (
                      <td role="cell" data-label="IPv6 /64" className="py-2.5 pr-4 text-text-secondary">
                        <span className="[overflow-wrap:anywhere]">
                          #{s.ipv6Index} (…{s.ipv6Index.toString(16).padStart(2, "0")}::/64)
                        </span>
                      </td>
                    )}
                    <td role="cell" data-label="Usable IPs" className="py-2.5 text-text-primary sm:text-right">
                      <span>{number(s.usable)}</span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm text-text-tertiary">
              AZ 1 is the first zone the Terraform data source returns, AZ 2 the second, and so on.
              {result.ipv6 && (
                <>
                  {" "}
                  IPv6 #N is the Nth /64 in the VPC&rsquo;s /56: its fourth group ends in N in hex, so with{" "}
                  <span className="font-mono [overflow-wrap:anywhere]">2001:db8:1234:1a00::/56</span>, #3 is{" "}
                  <span className="font-mono [overflow-wrap:anywhere]">2001:db8:1234:1a03::/64</span>.
                </>
              )}
            </p>
            <CopyButton
              text={result.subnets
                .map((s) => `${s.name} ${s.cidr}${s.ipv6Index === null ? "" : ` ipv6-index=${s.ipv6Index}`}`)
                .join("\n")}
              label="Copy list"
            />
          </div>

          <h3 className="mt-10 type-eyebrow text-text-tertiary">Spare for growth</h3>
          {result.spare.length > 0 ? (
            <>
              <p className="mt-2 text-text-secondary">
                <span className="font-mono text-text-primary">{number(result.spareAddresses)}</span> addresses (
                {Math.round((result.spareAddresses / result.total) * 1000) / 10}%) are free for more subnets later:
              </p>
              <ul className="mt-3 flex flex-wrap gap-1.5">
                {result.spare.map((cidr) => (
                  <li key={cidr} className="tech-pill font-mono normal-case tracking-normal">
                    {cidr}
                  </li>
                ))}
              </ul>
            </>
          ) : (
            <p className="mt-2 text-text-secondary">
              None. The subnets fill the VPC; to add more later, associate a secondary CIDR block with the VPC.
            </p>
          )}

          <h3 className="mt-10 type-eyebrow text-text-tertiary">Terraform</h3>
          <CodeBlock code={result.terraform} lang="hcl" title="main.tf" download="main.tf" />
          <p className="text-sm text-text-tertiary">
            This creates the VPC and subnets only. A subnet is public because of its routes, so you still need an
            internet gateway and a route table sending <code className="font-mono text-text-secondary">0.0.0.0/0</code>{" "}
            to it for the public subnets, a NAT gateway and route for private subnets that need outbound access, and
            route table associations. Database subnets need a route table with only the VPC&rsquo;s local route.
          </p>
          {result.ipv6 && (
            <p className="mt-3 text-sm text-text-tertiary">
              For IPv6, public subnets also need a <code className="font-mono text-text-secondary">::/0</code> route
              to the internet gateway. IPv6 addresses are public, so instead of a NAT gateway, private subnets
              that need outbound IPv6 use an egress-only internet gateway with a{" "}
              <code className="font-mono text-text-secondary">::/0</code> route to it: instances can start
              connections out, but the internet cannot start connections in. It is free; you pay only for data
              transfer. Leave the database route table without either.
            </p>
          )}

          <ResultActions
            tool="cidr"
            title={`${result.vpc} VPC subnet plan`}
            params={() => ({
              view: "vpc",
              vpc: vpc.trim(),
              azs: String(azs),
              tiers: tiers.join(","),
              sizing,
              ...(sizing === "custom"
                ? Object.fromEntries(tiers.map((t) => [PREFIX_KEYS[t], String(prefixes[t])]))
                : {}),
              name: name.trim(),
              ...(ipv6 ? { v6: "1" } : {}),
            })}
            topic="Cloud infrastructure on AWS"
            summary={summary}
          />
        </section>
      )}
    </div>
  );
}
