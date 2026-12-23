"use client";

import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { cleanText, fromBase64Url, toBase64Url } from "@/lib/share";
import { trackEvent } from "@/lib/track";
import {
  checkCertificates,
  checkCsr,
  cleanHost,
  daysLeft,
  fingerprint,
  formatDay,
  leafOf,
  LETS_ENCRYPT,
  LIMITS_CHECKED,
  nameText,
  readPasted,
  renewalsPerYear,
  renewAt,
  shortName,
  toPem,
  validityDays,
  VALIDITY_LIMITS,
  type Certificate,
  type Csr,
  type Level,
} from "@/lib/x509";
import { exampleCerts } from "@/lib/x509-examples";
import CopyButton from "@/components/site/CopyButton";
import { FieldLabel, inputClass, InputActions, Row } from "./fields";
import ResultActions, { useSharedHash } from "./ResultActions";

const EXAMPLES = [
  { label: "Server and intermediate", text: exampleCerts.chain },
  { label: "Problems", text: exampleCerts.problems },
  { label: "Request (CSR)", text: exampleCerts.csr },
];

const SHARE_KEYS = ["pem", "host"];

const LEVEL: Record<Level, { label: string; className: string }> = {
  high: { label: "Fix", className: "bg-text-primary text-bg" },
  medium: { label: "Should fix", className: "" },
  low: { label: "Good to know", className: "bg-transparent border border-border-strong" },
};

/**
 * The time, known only in the browser. The server renders null and the first client render matches it,
 * so days left never cause a hydration mismatch. One reading per visit keeps the value stable.
 */
let visitTime: number | undefined;
const noSubscription = () => () => {};
const useNow = () => useSyncExternalStore<number | null>(noSubscription, () => (visitTime ??= Date.now()), () => null);

const plural = (n: number, word: string) => `${n.toLocaleString("en-US")} ${word}${Math.abs(n) === 1 ? "" : "s"}`;

function leftNote(cert: Certificate, now: number) {
  const left = daysLeft(cert, now);
  if (now > cert.notAfter) return `${plural(Math.max(1, -left), "day")} ago`;
  return left === 0 ? "less than a day left" : `${plural(left, "day")} left`;
}

export default function CertificateDecoder() {
  const [input, setInput] = useState(EXAMPLES[0].text);
  const [hostText, setHostText] = useState("");
  const now = useNow();
  const used = useRef(false);
  const parsed = useMemo(() => readPasted(input), [input]);
  const host = cleanHost(hostText);

  function touch() {
    if (!used.current) {
      used.current = true;
      trackEvent("tool_used", { tool: "ssl-certificate" });
    }
  }

  function change(value: string) {
    touch();
    setInput(value);
  }

  useSharedHash(SHARE_KEYS, (params) => {
    const encoded = params.get("pem");
    const text = encoded === null ? null : fromBase64Url(encoded);
    if (text !== null && text.trim() !== "" && text.length <= 40_000) setInput(text);
    const sharedHost = cleanText(params.get("host"), 253);
    if (sharedHost) setHostText(sharedHost);
  });

  const items = "error" in parsed ? [] : parsed.items;
  const certs = items.filter((item): item is Certificate => item.kind === "certificate");
  const csrs = items.filter((item): item is Csr => item.kind === "csr");
  const leaf = certs.length > 0 ? leafOf(certs) : undefined;
  const findings = now === null ? [] : [...checkCertificates(certs, now, host), ...csrs.flatMap(checkCsr)];

  const headline = !leaf
    ? "Certificate request"
    : now === null
      ? "Checking today’s date"
      : now > leaf.notAfter
        ? `Expired ${leftNote(leaf, now)}`
        : now < leaf.notBefore
          ? "Not valid yet"
          : `${plural(Math.max(0, daysLeft(leaf, now)), "day")} left`;

  const summary = leaf
    ? [
        `Certificate check for ${shortName(leaf.subject)}: valid ${formatDay(leaf.notBefore)} to ${formatDay(leaf.notAfter)} (${plural(validityDays(leaf), "day")}), issued by ${shortName(leaf.issuer)}.`,
        ...findings.map((f) => `- ${LEVEL[f.level].label}: ${f.title}`),
      ].join("\n")
    : csrs.length > 0
      ? `Certificate request for ${shortName(csrs[0].subject)}, ${csrs[0].key.text}.`
      : "";

  return (
    <div className="space-y-16">
      <div className="grid grid-cols-[minmax(0,1fr)] gap-x-14 gap-y-12 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <div className="min-w-0">
          <FieldLabel htmlFor="cert-input" hint="PEM, one or a whole chain">
            Certificate or CSR
          </FieldLabel>
          <textarea
            id="cert-input"
            value={input}
            onChange={(event) => change(event.target.value)}
            spellCheck={false}
            autoComplete="off"
            rows={16}
            aria-invalid={"error" in parsed}
            aria-describedby={"error" in parsed ? "cert-error" : undefined}
            wrap="off"
            className={`${inputClass} resize-y sm:text-[13px] leading-[1.6]`}
          />
          <InputActions
            examples={EXAMPLES.map((example) => ({ label: example.label, onPick: () => change(example.text) }))}
            onPick={change}
            onClear={() => change("")}
            accept=".pem,.crt,.cer,.csr,.txt"
            canClear={input.length > 0}
          />
          <div className="mt-6">
            <FieldLabel htmlFor="cert-host" hint="optional">
              Does it cover this host?
            </FieldLabel>
            <input
              id="cert-host"
              value={hostText}
              onChange={(event) => {
                touch();
                setHostText(event.target.value);
              }}
              placeholder="www.example.com"
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              aria-invalid={hostText.trim() !== "" && host === null}
              className={inputClass}
            />
            {hostText.trim() !== "" && host === null && <p className="mt-1 text-sm text-primary">Enter a host name or IP address, such as www.example.com.</p>}
          </div>
          <div className="mt-8 border-t border-border pt-5">
            <p className="font-medium text-text-primary">Get the certificate a server sends</p>
            <pre tabIndex={0} className="mt-2 overflow-x-auto rounded-sm bg-surface p-3 font-mono text-sm text-text-primary">
              {`openssl s_client -connect ${host && !host.includes(":") ? host : "example.com"}:443 \\
  -servername ${host && !host.includes(":") ? host : "example.com"} \\
  -showcerts </dev/null`}
            </pre>
            <p className="mt-2 text-sm text-text-tertiary">Paste the whole output. The other lines are ignored.</p>
          </div>
        </div>

        <section aria-labelledby="cert-result" aria-live="polite" className="min-w-0 self-start">
          <h2 id="cert-result" className="type-eyebrow text-text-tertiary">
            Result
          </h2>
          {parsed.hasPrivateKey && (
            <p role="alert" className="mt-4 border-l-2 border-primary pl-4 text-sm text-text-secondary">
              <span className="font-semibold text-text-primary">There is a private key in this text.</span> It stays in your browser and is not decoded or put in a share link, but a private key should not be pasted into any website. If you are unsure
              who has seen it, replace it.
            </p>
          )}
          {"error" in parsed ? (
            <p id="cert-error" role="alert" className="mt-4 text-primary">
              {parsed.error}
            </p>
          ) : (
            <>
              <p className="mt-3 type-display-md text-text-primary">{headline}</p>
              {leaf && (
                <p className="mt-2 text-text-secondary [overflow-wrap:anywhere]">
                  {shortName(leaf.subject)}, issued by {shortName(leaf.issuer)}
                </p>
              )}
              {parsed.notes.map((note) => (
                <p key={note} className="mt-3 text-sm text-text-tertiary">
                  {note}
                </p>
              ))}

              {host && leaf && !leaf.isCa && !findings.some((f) => f.id === "host") && (
                <p className="mt-4 flex gap-2 text-text-secondary">
                  <span aria-hidden="true" className="text-text-primary">
                    ✓
                  </span>
                  It covers {host}.
                </p>
              )}

              {findings.length > 0 ? (
                <ol className="mt-6 border-t border-text-primary">
                  {findings.map((f, i) => (
                    <li key={`${f.id}-${i}`} className="border-b border-border py-4">
                      <span className={`tech-pill ${LEVEL[f.level].className}`}>{LEVEL[f.level].label}</span>
                      <p className="mt-2 type-card-title text-text-primary [overflow-wrap:anywhere]">{f.title}</p>
                      <p className="mt-1 text-sm text-text-secondary [overflow-wrap:anywhere]">{f.detail}</p>
                    </li>
                  ))}
                </ol>
              ) : (
                now !== null && <p className="mt-6 border-y border-border py-4 text-text-secondary">Nothing to flag: {certs.length > 1 ? "the dates, keys, names and chain order" : certs.length === 1 ? "the dates, key and names" : "the key and names"} look right.</p>
              )}

              {items.map((item, i) => (
                <details key={i} open={item === leaf || (!leaf && i === 0)} className="border-b border-border py-4">
                  <summary className="cursor-pointer font-medium text-text-primary [overflow-wrap:anywhere]">
                    {item.kind === "csr" ? "Request" : item.isCa ? (item.selfIssued ? "Root" : "Intermediate") : "Server certificate"}: {shortName(item.subject)}
                  </summary>
                  {item.kind === "csr" ? <CsrDetails csr={item} /> : <CertDetails cert={item} now={now} />}
                </details>
              ))}

              {summary && (
                <ResultActions
                  tool="ssl-certificate"
                  title="Certificate check"
                  // Rebuilt from the certificates that were read, so nothing else that was pasted can end up in the link.
                  params={() => ({ pem: toBase64Url(items.map(toPem).join("\n")), ...(host ? { host } : {}) })}
                  topic="Something else"
                  summary={summary}
                />
              )}
            </>
          )}
        </section>
      </div>

      <RenewalPlanner now={now} onUse={touch} />
    </div>
  );
}

function Names({ sans }: { sans: Certificate["sans"] }) {
  if (sans.length === 0) return <>None</>;
  return (
    <>
      {sans.slice(0, 30).map((san, i) => (
        <span key={i} className="block">
          {san.type === "DNS" ? "" : `${san.type}: `}
          {san.value}
        </span>
      ))}
      {sans.length > 30 && <span className="block text-text-tertiary">and {sans.length - 30} more</span>}
    </>
  );
}

function CsrDetails({ csr }: { csr: Csr }) {
  return (
    <dl className="mt-4 border-t border-border">
      <Row label="Subject" value={nameText(csr.subject)} />
      <Row label="Names requested" value={<Names sans={csr.sans} />} />
      <Row label="Key" value={csr.key.text} />
      <Row label="Signed with" value={csr.signature} />
    </dl>
  );
}

function CertDetails({ cert, now }: { cert: Certificate; now: number | null }) {
  const [sha256, setSha256] = useState<string | null>(null);

  useEffect(() => {
    let current = true;
    // Missing on plain http pages; the row is then left out.
    crypto.subtle
      ?.digest("SHA-256", cert.der.slice())
      .then((digest) => current && setSha256(fingerprint(new Uint8Array(digest))))
      .catch(() => {});
    return () => {
      current = false;
    };
  }, [cert]);

  return (
    <dl className="mt-4 border-t border-border">
      <Row label="Subject" value={nameText(cert.subject)} />
      <Row label="Issuer" value={nameText(cert.issuer)} />
      {(!cert.isCa || cert.sans.length > 0) && <Row label="Names it covers" value={<Names sans={cert.sans} />} />}
      <Row label="Valid from" value={formatDay(cert.notBefore)} />
      <Row label="Valid until" value={formatDay(cert.notAfter)} note={now === null ? undefined : leftNote(cert, now)} />
      <Row label="Lifetime" value={plural(validityDays(cert), "day")} note={cert.isCa ? undefined : `Two thirds is ${formatDay(renewAt(cert))}, a good day to renew.`} />
      <Row label="Key" value={cert.key.text} />
      <Row label="Signed with" value={cert.signature} />
      {cert.validation && <Row label="Validation" value={cert.validation} />}
      {cert.keyUsage && <Row label="Key usage" value={cert.keyUsage.join(", ") || "None"} />}
      {cert.extUsage && <Row label="Extended usage" value={cert.extUsage.join(", ")} />}
      <Row label="Serial number" value={cert.serial} />
      {cert.subjectKeyId && <Row label="Subject key ID" value={cert.subjectKeyId} />}
      {cert.authorityKeyId && <Row label="Authority key ID" value={cert.authorityKeyId} />}
      {cert.ocsp.length > 0 && <Row label="OCSP" value={cert.ocsp.join(", ")} />}
      {cert.crls.length > 0 && <Row label="CRL" value={cert.crls.join(", ")} />}
      {cert.caIssuers.length > 0 && <Row label="Issuer certificate" value={cert.caIssuers.join(", ")} />}
      {!cert.isCa && <Row label="Transparency log" value={cert.scts ? "Timestamps embedded" : "None embedded"} />}
      {sha256 && (
        <Row
          label="SHA-256 fingerprint"
          value={
            <>
              {sha256} <CopyButton text={sha256} />
            </>
          }
        />
      )}
    </dl>
  );
}

const PLAN_ROWS = [
  { who: "Public limit today", days: 200, from: "2026-03-15" },
  ...LETS_ENCRYPT.slice(0, 1).map((step) => ({ who: "Let's Encrypt default", ...step })),
  ...VALIDITY_LIMITS.slice(2, 3).map((step) => ({ who: "Public limit", ...step })),
  ...LETS_ENCRYPT.slice(1).map((step) => ({ who: "Let's Encrypt default", ...step })),
  ...VALIDITY_LIMITS.slice(3).map((step) => ({ who: "Public limit", ...step })),
];

/** What the shorter lifetimes mean in renewals and hours a year, for people who still renew by hand. */
function RenewalPlanner({ now, onUse }: { now: number | null; onUse: () => void }) {
  const [countText, setCountText] = useState("10");
  const [minutesText, setMinutesText] = useState("30");
  const read = (text: string, max: number) => (/^\d{1,6}$/.test(text.trim()) && Number(text) <= max ? Number(text) : null);
  const count = read(countText, 100_000);
  const minutes = read(minutesText, 600);

  return (
    <section aria-labelledby="planner-heading" className="border-t border-border pt-12">
      <h2 id="planner-heading" className="type-headline text-text-primary">
        Renewal planner
      </h2>
      <p className="mt-2 max-w-3xl text-text-secondary">
        Certificate lifetimes are being cut in steps. See how often you will renew, and what that costs in time if a person still does it by hand.
      </p>
      <div className="mt-6 grid max-w-xl grid-cols-[minmax(0,1fr)] gap-5 sm:grid-cols-2">
        <div>
          <FieldLabel htmlFor="plan-count">Certificates</FieldLabel>
          <input
            id="plan-count"
            value={countText}
            onChange={(event) => {
              onUse();
              setCountText(event.target.value);
            }}
            inputMode="numeric"
            autoComplete="off"
            aria-invalid={count === null}
            className={inputClass}
          />
        </div>
        <div>
          <FieldLabel htmlFor="plan-minutes" hint="by hand">
            Minutes each
          </FieldLabel>
          <input
            id="plan-minutes"
            value={minutesText}
            onChange={(event) => {
              onUse();
              setMinutesText(event.target.value);
            }}
            inputMode="numeric"
            autoComplete="off"
            aria-invalid={minutes === null}
            className={inputClass}
          />
        </div>
      </div>
      {count === null || minutes === null ? (
        <p role="alert" className="mt-6 text-primary">
          Enter whole numbers: up to 100,000 certificates and 600 minutes.
        </p>
      ) : (
        <div className="mt-8 sm:overflow-x-auto" aria-live="polite">
          <table role="table" className="stack-table w-full border-t border-text-primary text-left">
            <caption className="sr-only">Renewals and hours a year at each certificate lifetime</caption>
            <thead role="rowgroup">
              <tr role="row" className="border-b border-border">
                {["Applies from", "Lifetime", "Renewals a year", "Hours a year by hand"].map((head) => (
                  <th key={head} role="columnheader" scope="col" className="py-3 pr-5 align-bottom type-eyebrow text-text-tertiary last:pr-0">
                    {head}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody role="rowgroup">
              {PLAN_ROWS.map((row) => {
                const renewals = renewalsPerYear(row.days) * count;
                const from = Date.parse(`${row.from}T00:00:00Z`);
                return (
                  <tr key={row.from} role="row" className="border-b border-border">
                    <td role="cell" className="stack-title py-3 pr-5 align-top font-medium text-text-primary">
                      <span className="block min-w-0">
                        {formatDay(from)}
                        <span className="block text-sm font-normal text-text-tertiary">
                          {row.who}
                          {now !== null && now < from ? `, in ${plural(Math.ceil((from - now) / 86_400_000), "day")}` : ""}
                        </span>
                      </span>
                    </td>
                    <td role="cell" data-label="Lifetime" className="py-3 pr-5 align-top font-mono text-text-secondary">
                      <span className="block min-w-0">{row.days} days</span>
                    </td>
                    <td role="cell" data-label="Renewals a year" className="py-3 pr-5 align-top font-mono text-text-secondary">
                      <span className="block min-w-0">{Math.round(renewals).toLocaleString("en-US")}</span>
                    </td>
                    <td role="cell" data-label="Hours a year by hand" className="py-3 align-top font-mono text-text-secondary">
                      <span className="block min-w-0">{Math.round((renewals * minutes) / 60).toLocaleString("en-US")}</span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <p className="mt-4 max-w-3xl text-sm text-text-tertiary">
        Counts a renewal two thirds of the way through each certificate&apos;s life. Public limits are from the CA/Browser Forum Baseline Requirements and Let&apos;s Encrypt&apos;s dates from its own posts, checked {LIMITS_CHECKED}. Certificates from your
        own private CA are not affected.
      </p>
    </section>
  );
}
