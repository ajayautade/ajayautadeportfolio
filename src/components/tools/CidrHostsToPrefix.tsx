"use client";

import { useRef, useState } from "react";
import { prefixForHosts, type ReserveMode } from "@/lib/cidr";
import { cleanText } from "@/lib/share";
import { trackEvent } from "@/lib/track";
import { Examples, FieldLabel, inputClass, Row } from "./fields";
import ResultActions from "./ResultActions";
import { Choice, number } from "./cidr-shared";

export const HOSTS_SHARE_KEYS = ["hosts", "reserve"];

const MODES = [
  { id: "aws", label: "AWS subnet (5 reserved)" },
  { id: "standard", label: "Standard (2 reserved)" },
] as const;

export default function CidrHostsToPrefix({ initial }: { initial: URLSearchParams | null }) {
  const [hosts, setHosts] = useState(() => {
    const shared = cleanText(initial?.get("hosts") ?? null, 12);
    return shared !== null && /^\d+$/.test(shared) ? shared : "200";
  });
  const [mode, setMode] = useState<ReserveMode>(() => (initial?.get("reserve") === "standard" ? "standard" : "aws"));
  const used = useRef(false);

  const trimmed = hosts.trim().replace(/,/g, "");
  const result = /^\d{1,10}$/.test(trimmed)
    ? prefixForHosts(Number(trimmed), mode)
    : { error: "Enter a whole number of hosts, 1 or more." };

  function touch() {
    if (!used.current) {
      used.current = true;
      trackEvent("tool_used", { tool: "cidr" });
    }
  }

  const note = (() => {
    if ("error" in result) return null;
    if (mode === "aws") {
      return result.prefix === 28
        ? "A /28 is the smallest subnet AWS allows. AWS keeps the first four addresses and the last one."
        : "AWS keeps the first four addresses and the last one in every subnet.";
    }
    if (result.prefix === 32) return "A /32 is a single address, such as one host route.";
    if (result.prefix === 31) {
      return "A /31 has no network or broadcast address, so both are usable, but only on point-to-point links (RFC 3021). On an ordinary LAN use a /30, which has 2 usable.";
    }
    return "Total minus the network and broadcast addresses.";
  })();

  const summary =
    "error" in result
      ? ""
      : `${number(Number(trimmed))} hosts need a /${result.prefix} (${number(result.usable)} usable, ${
          mode === "aws" ? "AWS subnet" : "standard network"
        }).`;

  return (
    <div>
      <div className="grid gap-x-8 gap-y-6 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)]">
        <div>
          <FieldLabel htmlFor="hosts-count">Hosts needed</FieldLabel>
          <input
            id="hosts-count"
            value={hosts}
            onChange={(event) => {
              touch();
              setHosts(event.target.value);
            }}
            inputMode="numeric"
            spellCheck={false}
            autoComplete="off"
            aria-invalid={"error" in result}
            aria-describedby={"error" in result ? "hosts-error" : undefined}
            className={`${inputClass} text-lg`}
          />
          <Examples items={["10", "50", "250", "1000", "4000"]} onPick={(value) => setHosts(value)} />
        </div>
        <div>
          <span className="type-eyebrow text-text-secondary">Reserved addresses</span>
          <Choice
            label="Reserved addresses"
            options={MODES}
            value={mode}
            onChange={(id) => {
              touch();
              setMode(id);
            }}
          />
        </div>
      </div>

      {"error" in result ? (
        <p id="hosts-error" role="alert" className="mt-8 text-primary">
          {result.error}
        </p>
      ) : (
        <section aria-labelledby="hosts-result" className="panel mt-10 p-6 sm:p-8">
          <h2 id="hosts-result" className="type-eyebrow text-text-tertiary">
            Smallest block
          </h2>
          <p className="mt-2 font-mono type-display-md text-text-primary">/{result.prefix}</p>
          <dl className="mt-4 border-t border-text-primary">
            <Row label="Usable addresses" value={number(result.usable)} note={note ?? undefined} />
            <Row label="Total addresses" value={number(result.total)} />
            <Row label="Subnet mask" value={result.netmask} />
            <Row
              label="Next size up"
              value={result.next ? `/${result.next.prefix}: ${number(result.next.usable)} usable` : "none"}
              note={
                result.next
                  ? `Twice the addresses, mask ${result.next.netmask}.`
                  : mode === "aws"
                    ? "A /16 is the largest subnet AWS allows."
                    : "A /0 is the whole IPv4 space."
              }
            />
          </dl>
        </section>
      )}

      <p className="mt-8 border-l-2 border-border-strong pl-4 text-sm text-text-tertiary">
        This sizes IPv4 subnets. IPv6 subnets are not sized by host count: a LAN or cloud subnet is a{" "}
        <code className="font-mono text-text-secondary">/64</code> whatever its size, because address
        autoconfiguration uses 64-bit interface IDs. On AWS the usual choice is a{" "}
        <code className="font-mono text-text-secondary">/64</code> from the VPC&rsquo;s{" "}
        <code className="font-mono text-text-secondary">/56</code>. Use the Split a block tab to divide an IPv6
        block into <code className="font-mono text-text-secondary">/64</code>s.
      </p>

      {!("error" in result) && (
        <ResultActions
          tool="cidr"
          title={`Subnet size for ${trimmed} hosts`}
          params={() => ({ view: "hosts", hosts: trimmed, reserve: mode })}
          topic="Cloud infrastructure on AWS"
          summary={summary}
        />
      )}
    </div>
  );
}
