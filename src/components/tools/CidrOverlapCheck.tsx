"use client";

import { useMemo, useRef, useState } from "react";
import { checkOverlaps, type ListedCidr, MAX_OVERLAP_ITEMS } from "@/lib/cidr";
import { fromBase64Url, toBase64Url } from "@/lib/share";
import { trackEvent } from "@/lib/track";
import { FieldLabel, inputClass } from "./fields";
import ResultActions from "./ResultActions";
import { number } from "./cidr-shared";

export const OVERLAP_SHARE_KEYS = ["list"];

const MAX_SHARED_TEXT = 20000;

const EXAMPLE = `prod-vpc     10.0.0.0/16
staging-vpc  10.1.0.0/16
shared: 10.0.128.0/20
office 192.168.0.0/22, vpn 192.168.2.0/24
dev-vpc 10.1.0.5/16
edge-v6 2001:db8:1234:1a00::/56
app-v6  2001:db8:1234:1a05::/64`;

/** "prod-vpc 10.0.0.0/16" or just the block when there is no label. */
function Name({ entry }: { entry: ListedCidr }) {
  return (
    <>
      {entry.label && <span className="font-sans font-medium">{entry.label} </span>}
      <span className="font-mono">{entry.cidr}</span>
    </>
  );
}

export default function CidrOverlapCheck({ initial }: { initial: URLSearchParams | null }) {
  const [text, setText] = useState(() => {
    const encoded = initial?.get("list") ?? null;
    const decoded = encoded ? fromBase64Url(encoded) : null;
    return decoded !== null && decoded.length <= MAX_SHARED_TEXT ? decoded : EXAMPLE;
  });
  const used = useRef(false);
  const report = useMemo(() => checkOverlaps(text), [text]);

  const normalised = report.entries.filter((e) => e.normalised || e.bareAddress);
  const clashes = report.duplicates.length + report.overlaps.length;
  const label = (e: ListedCidr) => (e.label ? `${e.label} ${e.cidr}` : e.cidr);

  const summary = [
    `Checked ${report.entries.length} CIDR blocks for overlaps.`,
    ...report.duplicates.map(({ a, b }) => `- Duplicate: ${label(a)} and ${label(b)}`),
    ...report.overlaps.map(({ outer, inner }) => `- ${label(outer)} contains ${label(inner)}`),
    clashes === 0 ? "No overlaps." : "",
  ]
    .filter(Boolean)
    .join("\n");

  return (
    <div>
      <FieldLabel htmlFor="overlap-input" hint="one per line or comma separated; labels optional">
        CIDR blocks
      </FieldLabel>
      <textarea
        id="overlap-input"
        value={text}
        onChange={(event) => {
          if (!used.current) {
            used.current = true;
            trackEvent("tool_used", { tool: "cidr" });
          }
          setText(event.target.value);
        }}
        spellCheck={false}
        autoComplete="off"
        rows={8}
        className={`${inputClass} text-sm`}
      />
      <p className="mt-2 text-sm text-text-tertiary">
        Write a label before or after each block, such as <code className="font-mono text-text-secondary">prod-vpc 10.0.0.0/16</code>.
        IPv4 and IPv6 can be mixed; each is only compared with its own family, since they never share an address.
        A bare address is read as a <code className="font-mono text-text-secondary">/32</code>, or a{" "}
        <code className="font-mono text-text-secondary">/128</code> for IPv6; lines starting with{" "}
        <code className="font-mono text-text-secondary">#</code> are skipped.
      </p>

      <section aria-labelledby="overlap-result" aria-live="polite" className="mt-10">
        <h2 id="overlap-result" className="type-headline text-text-primary">
          {report.entries.length === 0
            ? "Paste some blocks to check"
            : clashes === 0
              ? `No overlaps in ${report.entries.length} block${report.entries.length === 1 ? "" : "s"}`
              : `${clashes} overlap${clashes === 1 ? "" : "s"} in ${report.entries.length} blocks`}
        </h2>
        {report.entries.length > 0 && clashes === 0 && (
          <p className="mt-2 text-text-secondary">None of these ranges share an address.</p>
        )}

        {clashes > 0 && (
          <ul className="mt-6 border-t border-text-primary">
            {report.duplicates.map(({ a, b }) => (
              <li key={`d-${a.line}-${b.line}-${a.cidr}`} className="border-b border-border py-3">
                <span className="type-eyebrow text-primary">Duplicate</span>
                <p className="mt-1 [overflow-wrap:anywhere] text-text-primary">
                  <Name entry={a} /> <span className="text-text-tertiary">(line {a.line})</span> is the same block as{" "}
                  <Name entry={b} /> <span className="text-text-tertiary">(line {b.line})</span>
                </p>
              </li>
            ))}
            {report.overlaps.map(({ outer, inner }) => (
              <li key={`o-${outer.line}-${inner.line}-${outer.cidr}-${inner.cidr}`} className="border-b border-border py-3">
                <span className="type-eyebrow text-primary">Contains</span>
                <p className="mt-1 [overflow-wrap:anywhere] text-text-primary">
                  <Name entry={outer} /> <span className="text-text-tertiary">(line {outer.line})</span> contains{" "}
                  <Name entry={inner} /> <span className="text-text-tertiary">(line {inner.line})</span>
                </p>
              </li>
            ))}
          </ul>
        )}
        {clashes > 0 && (
          <p className="mt-3 text-sm text-text-tertiary">
            Two CIDR blocks never overlap in part: either they are apart or one sits wholly inside the other. AWS will
            not peer two VPCs whose IPv4 blocks overlap, and a transit gateway does not propagate routes for a VPC
            whose block overlaps one already attached.
          </p>
        )}

        {normalised.length > 0 && (
          <div className="mt-8">
            <h3 className="type-eyebrow text-text-tertiary">Read as</h3>
            <ul className="mt-2 space-y-1.5 text-sm text-text-secondary">
              {normalised.map((e) => (
                <li key={`n-${e.line}-${e.input}`} className="[overflow-wrap:anywhere]">
                  Line {e.line}: <span className="font-mono">{e.input}</span> →{" "}
                  <span className="font-mono text-text-primary">{e.cidr}</span>
                  {e.bareAddress ? " (a single address)" : " (host bits cleared to the network address)"}
                </li>
              ))}
            </ul>
          </div>
        )}

        {report.invalid.length > 0 && (
          <div className="mt-8">
            <h3 className="type-eyebrow text-text-tertiary">Skipped</h3>
            <ul className="mt-2 space-y-1.5 text-sm text-text-secondary">
              {report.invalid.map((item) => (
                <li key={`i-${item.line}-${item.text}`} className="[overflow-wrap:anywhere]">
                  Line {item.line}: <span className="font-mono">{item.text}</span>: {item.error}
                </li>
              ))}
            </ul>
          </div>
        )}
        {report.capped && (
          <p className="mt-4 text-sm text-primary">
            Only the first {number(MAX_OVERLAP_ITEMS)} blocks were checked.
          </p>
        )}

        {report.entries.length > 0 && (
          <ResultActions
            tool="cidr"
            title="CIDR overlap check"
            params={() => ({ view: "overlap", list: toBase64Url(text) })}
            topic="Cloud infrastructure on AWS"
            summary={summary}
          />
        )}
      </section>
    </div>
  );
}
