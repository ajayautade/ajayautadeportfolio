"use client";

import { useMemo, useRef, useState } from "react";
import CodeBlock from "@/components/site/CodeBlock";
import { downloadName } from "@/lib/download";
import {
  buildCors,
  buildPolicy,
  CORS_METHODS,
  PRESIGNED_UPLOAD_CORS,
  type Access,
  type CorsMethod,
} from "@/lib/s3-policy";
import { cleanInt, cleanText } from "@/lib/share";
import { trackEvent } from "@/lib/track";
import { FieldLabel, inputClass } from "./fields";
import SendTo from "./SendTo";
import ResultActions, { useSharedHash } from "./ResultActions";
import ResultBar from "./ResultBar";

const POLICY_OUTPUTS = [
  { id: "json", label: "Policy JSON" },
  { id: "terraform", label: "Terraform" },
  { id: "cli", label: "AWS CLI" },
] as const;
const CORS_OUTPUTS = [
  { id: "console", label: "Console JSON" },
  { id: "terraform", label: "Terraform" },
  { id: "cli", label: "AWS CLI" },
] as const;
type PolicyOut = (typeof POLICY_OUTPUTS)[number]["id"];
type CorsOut = (typeof CORS_OUTPUTS)[number]["id"];

const SHARE_KEYS = ["b", "p", "on", "cfa", "cfd", "cl", "vpce", "vx", "ip", "ipv", "org", "gp", "ga", "kk", "co", "cm", "ch", "ce", "cx"];

const RULES = [
  { id: "cf", label: "Serve it through CloudFront", hint: "origin access control" },
  { id: "https", label: "Refuse plain HTTP", hint: "aws:SecureTransport" },
  { id: "grant", label: "Give a role or another account access" },
  { id: "vpce", label: "Only allow requests through a VPC endpoint" },
  { id: "ip", label: "Only allow requests from listed IP addresses", hint: "aws:SourceIp" },
  { id: "org", label: "Only allow principals in my AWS organization", hint: "aws:PrincipalOrgID" },
  { id: "kms", label: "Refuse uploads without SSE-KMS" },
  { id: "public", label: "Public read for a static website", hint: "not recommended" },
  { id: "cors", label: "Add a CORS configuration", hint: "browser access" },
] as const;
type RuleId = (typeof RULES)[number]["id"];

const PRESETS: { label: string; on: RuleId[] }[] = [
  { label: "Website behind CloudFront", on: ["cf", "https"] },
  { label: "Browser uploads with presigned URLs", on: ["https", "cors"] },
  { label: "Share with another account", on: ["grant", "https"] },
  { label: "Private to a VPC endpoint", on: ["vpce", "https"] },
];

const splitLines = (s: string) => s.split(/[\n,]/).map((v) => v.trim()).filter(Boolean);

function Tabs<T extends string>({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: readonly { id: T; label: string }[];
  value: T;
  onChange: (id: T) => void;
}) {
  return (
    <div role="tablist" aria-label={label} className="mt-6 flex flex-wrap gap-2">
      {options.map((o) => (
        <button
          key={o.id}
          type="button"
          role="tab"
          aria-selected={value === o.id}
          onClick={() => onChange(o.id)}
          className={`flex min-h-11 items-center rounded-sm border px-3.5 text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-text-primary ${
            value === o.id ? "border-text-primary bg-text-primary text-bg" : "border-border-strong text-text-primary hover:border-text-primary"
          }`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export default function S3PolicyGenerator() {
  const [bucket, setBucket] = useState("my-app-assets");
  const [prefix, setPrefix] = useState("");
  const [on, setOn] = useState<Set<RuleId>>(new Set(["cf", "https"]));
  const [cfAccount, setCfAccount] = useState("123456789012");
  const [cfDistribution, setCfDistribution] = useState("E2QWRUHAPOMQZL");
  const [vpceId, setVpceId] = useState("vpce-1a2b3c4d5e6f7a8b9");
  const [vpceExcept, setVpceExcept] = useState("");
  const [cfList, setCfList] = useState(false);
  const [ipRanges, setIpRanges] = useState("203.0.113.0/24");
  const [ipEndpoints, setIpEndpoints] = useState("");
  const [orgId, setOrgId] = useState("o-a1b2c3d4e5");
  const [kmsKey, setKmsKey] = useState("");
  const [principal, setPrincipal] = useState("arn:aws:iam::210987654321:role/reporting");
  const [access, setAccess] = useState<Access>("read");
  const [origins, setOrigins] = useState(PRESIGNED_UPLOAD_CORS.origins.join("\n"));
  const [methods, setMethods] = useState<CorsMethod[]>(PRESIGNED_UPLOAD_CORS.methods);
  const [allowedHeaders, setAllowedHeaders] = useState(PRESIGNED_UPLOAD_CORS.allowedHeaders.join(", "));
  const [exposeHeaders, setExposeHeaders] = useState(PRESIGNED_UPLOAD_CORS.exposeHeaders.join(", "));
  const [maxAge, setMaxAge] = useState(String(PRESIGNED_UPLOAD_CORS.maxAgeSeconds));
  const [policyOut, setPolicyOut] = useState<PolicyOut>("json");
  const [corsOut, setCorsOut] = useState<CorsOut>("console");
  const used = useRef(false);

  const has = (id: RuleId) => on.has(id);
  const policyRules = RULES.filter((r) => r.id !== "cors" && on.has(r.id)).length;

  const policy = useMemo(
    () =>
      policyRules === 0
        ? null
        : buildPolicy({
            bucket,
            prefix,
            cloudfront: { enabled: on.has("cf"), accountId: cfAccount, distributionId: cfDistribution, listBucket: cfList },
            httpsOnly: on.has("https"),
            vpce: { enabled: on.has("vpce"), endpointId: vpceId, exceptRoleArn: vpceExcept },
            ipAllow: { enabled: on.has("ip"), cidrs: splitLines(ipRanges), endpointIds: splitLines(ipEndpoints) },
            org: { enabled: on.has("org"), orgId },
            grant: { enabled: on.has("grant"), principal, access },
            requireKms: on.has("kms"),
            kmsKeyArn: kmsKey,
            publicRead: on.has("public"),
          }),
    [policyRules, bucket, prefix, on, cfAccount, cfDistribution, cfList, vpceId, vpceExcept, ipRanges, ipEndpoints, orgId, principal, access, kmsKey],
  );

  const cors = useMemo(
    () =>
      on.has("cors")
        ? buildCors(bucket, {
            origins: splitLines(origins),
            methods,
            allowedHeaders: splitLines(allowedHeaders),
            exposeHeaders: splitLines(exposeHeaders),
            maxAgeSeconds: maxAge.trim() === "" ? 0 : Number(maxAge),
          })
        : null,
    [on, bucket, origins, methods, allowedHeaders, exposeHeaders, maxAge],
  );

  useSharedHash(SHARE_KEYS, (params) => {
    const b = cleanText(params.get("b"), 63);
    if (b !== null) setBucket(b);
    const p = cleanText(params.get("p"), 200);
    if (p !== null) setPrefix(p);
    const shared = params.getAll("on").filter((id): id is RuleId => RULES.some((r) => r.id === id));
    if (shared.length > 0) setOn(new Set(shared));
    const cfa = cleanText(params.get("cfa"), 12);
    if (cfa !== null) setCfAccount(cfa);
    const cfd = cleanText(params.get("cfd"), 20);
    if (cfd !== null) setCfDistribution(cfd);
    if (params.get("cl") === "1") setCfList(true);
    const ip = params.getAll("ip").map((r) => cleanText(r, 50)).filter((r): r is string => r !== null);
    if (ip.length > 0) setIpRanges(ip.slice(0, 50).join("\n"));
    const ipv = params.getAll("ipv").map((r) => cleanText(r, 30)).filter((r): r is string => r !== null);
    if (ipv.length > 0) setIpEndpoints(ipv.slice(0, 20).join("\n"));
    const org = cleanText(params.get("org"), 40);
    if (org !== null) setOrgId(org);
    const kk = cleanText(params.get("kk"), 200);
    if (kk !== null) setKmsKey(kk);
    const v = cleanText(params.get("vpce"), 30);
    if (v !== null) setVpceId(v);
    const vx = cleanText(params.get("vx"), 300);
    if (vx !== null) setVpceExcept(vx);
    const gp = cleanText(params.get("gp"), 300);
    if (gp !== null) setPrincipal(gp);
    const ga = params.get("ga");
    if (ga === "read" || ga === "readwrite") setAccess(ga);
    const co = params.getAll("co").map((o) => cleanText(o, 200)).filter((o): o is string => o !== null);
    if (co.length > 0) setOrigins(co.join("\n"));
    const cm = params.getAll("cm").filter((m): m is CorsMethod => (CORS_METHODS as readonly string[]).includes(m));
    if (cm.length > 0) setMethods(cm);
    const ch = cleanText(params.get("ch"), 300);
    if (ch !== null) setAllowedHeaders(ch);
    const ce = cleanText(params.get("ce"), 300);
    if (ce !== null) setExposeHeaders(ce);
    const cx = cleanInt(params.get("cx"), 0, 86400 * 365);
    if (cx !== null) setMaxAge(String(cx));
  });

  function touch() {
    if (!used.current) {
      used.current = true;
      trackEvent("tool_used", { tool: "s3-policy" });
    }
  }

  const toggle = (id: RuleId, checked: boolean) => {
    touch();
    setOn((current) => {
      const next = new Set(current);
      if (checked) next.add(id);
      else next.delete(id);
      return next;
    });
  };

  const applyPreset = (ids: RuleId[]) => {
    touch();
    setOn(new Set(ids));
    if (ids.includes("cors")) {
      setOrigins(PRESIGNED_UPLOAD_CORS.origins.join("\n"));
      setMethods(PRESIGNED_UPLOAD_CORS.methods);
      setAllowedHeaders(PRESIGNED_UPLOAD_CORS.allowedHeaders.join(", "));
      setExposeHeaders(PRESIGNED_UPLOAD_CORS.exposeHeaders.join(", "));
      setMaxAge(String(PRESIGNED_UPLOAD_CORS.maxAgeSeconds));
    }
  };

  const text = (id: string, label: string, value: string, set: (v: string) => void, hint?: string, placeholder?: string) => (
    <div>
      <FieldLabel htmlFor={`s3-${id}`} hint={hint}>
        {label}
      </FieldLabel>
      <input
        id={`s3-${id}`}
        value={value}
        placeholder={placeholder}
        onChange={(event) => {
          touch();
          set(event.target.value);
        }}
        spellCheck={false}
        autoComplete="off"
        className={inputClass}
      />
    </div>
  );

  const area = (id: string, label: string, value: string, set: (v: string) => void, hint?: string, placeholder?: string) => (
    <div>
      <FieldLabel htmlFor={`s3-${id}`} hint={hint}>
        {label}
      </FieldLabel>
      <textarea
        id={`s3-${id}`}
        value={value}
        placeholder={placeholder}
        onChange={(event) => {
          touch();
          set(event.target.value);
        }}
        rows={3}
        spellCheck={false}
        autoComplete="off"
        className={inputClass}
      />
    </div>
  );

  const details: Partial<Record<RuleId, React.ReactNode>> = {
    cf: (
      <div className="grid gap-5">
        <div className="grid gap-5 sm:grid-cols-2">
          {text("cf-account", "Account ID", cfAccount, setCfAccount, "owns the distribution")}
          {text("cf-dist", "Distribution ID", cfDistribution, setCfDistribution, "starts with E")}
        </div>
        <label className="flex min-h-11 cursor-pointer items-start gap-3 text-text-primary">
          <input
            type="checkbox"
            checked={cfList}
            onChange={(event) => {
              touch();
              setCfList(event.target.checked);
            }}
            className="mt-1 h-4 w-4 shrink-0 accent-[var(--color-text-primary)]"
          />
          <span>
            Return 404 for missing objects
            <span className="ml-2 text-sm text-text-tertiary">adds s3:ListBucket</span>
          </span>
        </label>
      </div>
    ),
    ip: (
      <div className="grid gap-5">
        {area("ip-ranges", "Allowed IP addresses", ipRanges, setIpRanges, "one per line, IPv4 or IPv6", "203.0.113.0/24")}
        {area("ip-vpce", "Also allow VPC endpoints", ipEndpoints, setIpEndpoints, "optional, one per line", "vpce-1a2b3c4d5e6f7a8b9")}
      </div>
    ),
    org: <div className="grid gap-5">{text("org", "Organization ID", orgId, setOrgId, "starts with o-")}</div>,
    kms: (
      <div className="grid gap-5">
        {text("kms-key", "Require one KMS key", kmsKey, setKmsKey, "optional key ARN", "arn:aws:kms:us-east-1:123456789012:key/…")}
      </div>
    ),
    vpce: (
      <div className="grid gap-5">
        {text("vpce", "VPC endpoint ID", vpceId, setVpceId)}
        {text("vpce-except", "Exception", vpceExcept, setVpceExcept, "optional role ARN", "arn:aws:iam::123456789012:role/admin")}
      </div>
    ),
    grant: (
      <div className="grid gap-5">
        {text("principal", "Role ARN or account ID", principal, setPrincipal)}
        <fieldset>
          <legend className="type-eyebrow text-text-secondary">Access</legend>
          <div className="mt-3 flex flex-wrap gap-x-6 gap-y-2">
            {(
              [
                ["read", "Read only"],
                ["readwrite", "Read and write"],
              ] as const
            ).map(([value, label]) => (
              <label key={value} className="flex min-h-11 items-center gap-2.5 text-text-primary">
                <input
                  type="radio"
                  name="s3-access"
                  value={value}
                  checked={access === value}
                  onChange={() => {
                    touch();
                    setAccess(value);
                  }}
                  className="h-4 w-4 accent-[var(--color-text-primary)]"
                />
                {label}
              </label>
            ))}
          </div>
        </fieldset>
      </div>
    ),
    cors: (
      <div className="grid gap-5">
        <div>
          <FieldLabel htmlFor="s3-origins" hint="one per line">
            Allowed origins
          </FieldLabel>
          <textarea
            id="s3-origins"
            value={origins}
            onChange={(event) => {
              touch();
              setOrigins(event.target.value);
            }}
            rows={3}
            spellCheck={false}
            autoComplete="off"
            className={inputClass}
          />
        </div>
        <fieldset>
          <legend className="type-eyebrow text-text-secondary">Allowed methods</legend>
          <div className="mt-3 flex flex-wrap gap-x-5 gap-y-1">
            {CORS_METHODS.map((m) => (
              <label key={m} className="flex min-h-11 items-center gap-2 font-mono text-sm text-text-primary">
                <input
                  type="checkbox"
                  checked={methods.includes(m)}
                  onChange={(event) => {
                    touch();
                    setMethods((list) => (event.target.checked ? [...list, m] : list.filter((x) => x !== m)));
                  }}
                  className="h-4 w-4 accent-[var(--color-text-primary)]"
                />
                {m}
              </label>
            ))}
          </div>
        </fieldset>
        <div className="grid gap-5 sm:grid-cols-2">
          {text("cors-allowed", "Allowed headers", allowedHeaders, setAllowedHeaders, "comma-separated")}
          {text("cors-expose", "Exposed headers", exposeHeaders, setExposeHeaders, "comma-separated")}
        </div>
        <div className="sm:max-w-[12rem]">{text("cors-age", "Max age", maxAge, setMaxAge, "seconds")}</div>
      </div>
    ),
  };

  const policyOk = policy && !("error" in policy) ? policy : null;
  const corsOk = cors && !("error" in cors) ? cors : null;

  const summary = [
    `S3 bucket policy for ${bucket}${prefix ? ` (prefix ${prefix})` : ""}.`,
    ...(policyOk ? ["Statements:", ...policyOk.lines.map((l) => `- ${l.text}`)] : []),
    ...(corsOk ? [`CORS: ${corsOk.rules[0].AllowedMethods.join(", ")} from ${corsOk.rules[0].AllowedOrigins.join(", ")}.`] : []),
    ...([...(policyOk?.warnings ?? []), ...(corsOk?.warnings ?? [])].length > 0
      ? ["Warnings:", ...[...(policyOk?.warnings ?? []), ...(corsOk?.warnings ?? [])].map((w) => `- ${w}`)]
      : []),
  ].join("\n");

  const policyCode = policyOk
    ? {
        json: { code: policyOk.policyJson, lang: "json", title: "policy.json" },
        terraform: { code: policyOk.terraform, lang: "hcl", title: "main.tf" },
        cli: { code: policyOk.cli, lang: "bash", title: "Apply it with the AWS CLI" },
      }[policyOut]
    : null;

  const nothingOn = on.size === 0;

  return (
    <div className="grid gap-x-14 gap-y-12 lg:grid-cols-[minmax(0,0.85fr)_minmax(0,1.15fr)]">
      <div className="min-w-0 space-y-10">
        <div>
          <p className="type-eyebrow text-text-secondary">Start from</p>
          <div className="mt-3 flex flex-wrap gap-2">
            {PRESETS.map((preset) => (
              <button key={preset.label} type="button" onClick={() => applyPreset(preset.on)} className="btn-outline min-h-11 px-3.5 text-sm">
                {preset.label}
              </button>
            ))}
          </div>
        </div>

        <fieldset>
          <legend className="type-headline text-text-primary">Bucket</legend>
          <div className="mt-5 grid gap-5 sm:grid-cols-2">
            {text("bucket", "Bucket name", bucket, setBucket)}
            {text("prefix", "Prefix", prefix, setPrefix, "optional", "public/")}
          </div>
        </fieldset>

        <fieldset>
          <legend className="type-headline text-text-primary">Rules</legend>
          <ul className="mt-5 border-t border-border">
            {RULES.map((rule) => (
              <li key={rule.id} className="border-b border-border py-3">
                <label className="flex min-h-11 cursor-pointer items-start gap-3 text-text-primary">
                  <input
                    type="checkbox"
                    checked={has(rule.id)}
                    onChange={(event) => toggle(rule.id, event.target.checked)}
                    className="mt-1 h-4 w-4 shrink-0 accent-[var(--color-text-primary)]"
                  />
                  <span>
                    {rule.label}
                    {"hint" in rule && <span className="ml-2 text-sm text-text-tertiary">{rule.hint}</span>}
                  </span>
                </label>
                {has(rule.id) && details[rule.id] && <div className="mt-3 pb-2 sm:pl-7">{details[rule.id]}</div>}
              </li>
            ))}
          </ul>
        </fieldset>
        <ResultBar href="#s3-result" text={nothingOn ? "Turn on at least one rule" : policy && "error" in policy ? policy.error : cors && "error" in cors ? cors.error : policyOk ? "Your bucket policy is ready" : "Your CORS configuration is ready"} />
      </div>

      <section aria-labelledby="s3-result" aria-live="polite" className="min-w-0 self-start">
        <h2 id="s3-result" className="type-eyebrow text-text-tertiary">
          Result
        </h2>

        {nothingOn && <p className="mt-4 text-text-secondary">Turn on at least one rule, or start from one of the common setups.</p>}

        {policy && "error" in policy && (
          <p role="alert" className="mt-4 text-primary">
            {policy.error}
          </p>
        )}

        {policyOk && (
          <>
            <h3 className="mt-4 type-card-title text-text-primary">Bucket policy</h3>
            <dl className="mt-3 border-t border-text-primary">
              {policyOk.lines.map((line) => (
                <div key={line.sid} className="border-b border-border py-3">
                  <dt className="[overflow-wrap:anywhere] font-mono text-xs text-text-tertiary">{line.sid}</dt>
                  <dd className="mt-1 text-text-primary text-pretty">{line.text}</dd>
                </div>
              ))}
            </dl>
            {policyOk.warnings.length > 0 && (
              <ul className="mt-6 space-y-2 border-l-2 border-primary pl-4 text-sm text-text-secondary">
                {policyOk.warnings.map((warning) => (
                  <li key={warning}>{warning}</li>
                ))}
              </ul>
            )}
            <Tabs label="Bucket policy format" options={POLICY_OUTPUTS} value={policyOut} onChange={setPolicyOut} />
            {policyCode && <CodeBlock key={policyOut} code={policyCode.code} lang={policyCode.lang} title={policyCode.title} download={downloadName(policyCode.title)} />}
            <SendTo tool="iam-policy-explainer" text={policyOk.policyJson}>
              Read this policy in plain English
            </SendTo>
          </>
        )}

        {cors && "error" in cors && (
          <p role="alert" className="mt-6 text-primary">
            CORS: {cors.error}
          </p>
        )}

        {corsOk && (
          <div className={policyOk ? "mt-12 border-t border-border pt-8" : "mt-4"}>
            <h3 className="type-card-title text-text-primary">CORS configuration</h3>
            {corsOk.warnings.length > 0 && (
              <ul className="mt-4 space-y-2 border-l-2 border-primary pl-4 text-sm text-text-secondary">
                {corsOk.warnings.map((warning) => (
                  <li key={warning}>{warning}</li>
                ))}
              </ul>
            )}
            <Tabs label="CORS format" options={CORS_OUTPUTS} value={corsOut} onChange={setCorsOut} />
            {corsOut === "console" && (
              <>
                <CodeBlock key="cors-console" code={corsOk.consoleJson} lang="json" title="Permissions → CORS" />
                <p className="text-sm text-text-tertiary">Paste this into the bucket&apos;s Permissions tab, under Cross-origin resource sharing.</p>
              </>
            )}
            {corsOut === "terraform" && <CodeBlock key="cors-tf" code={corsOk.terraform} lang="hcl" title="main.tf" download="main.tf" />}
            {corsOut === "cli" && (
              <>
                <CodeBlock key="cors-json" code={corsOk.cliJson} lang="json" title="cors.json" download="cors.json" />
                <CodeBlock key="cors-cli" code={corsOk.cli} lang="bash" title="Apply it with the AWS CLI" />
              </>
            )}
          </div>
        )}

        {(policyOk || corsOk) && (
          <ResultActions
            tool="s3-policy"
            title="S3 bucket policy"
            params={() => ({
              b: bucket,
              p: prefix,
              on: [...on],
              ...(on.has("cf") ? { cfa: cfAccount, cfd: cfDistribution, ...(cfList ? { cl: "1" } : {}) } : {}),
              ...(on.has("vpce") ? { vpce: vpceId, vx: vpceExcept } : {}),
              ...(on.has("ip") ? { ip: splitLines(ipRanges), ipv: splitLines(ipEndpoints) } : {}),
              ...(on.has("org") ? { org: orgId } : {}),
              ...(on.has("kms") && kmsKey.trim() ? { kk: kmsKey.trim() } : {}),
              ...(on.has("grant") ? { gp: principal, ga: access } : {}),
              ...(on.has("cors")
                ? { co: splitLines(origins), cm: methods, ch: allowedHeaders, ce: exposeHeaders, cx: maxAge }
                : {}),
            })}
            topic="Cloud infrastructure on AWS"
            summary={summary}
          />
        )}
      </section>
    </div>
  );
}
