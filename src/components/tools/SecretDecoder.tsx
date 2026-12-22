"use client";

import { useMemo, useRef, useState } from "react";
import Link from "next/link";
import { ArrowRight, Eye, EyeOff } from "lucide-react";
import BookCallButton from "@/components/site/BookCallButton";
import CodeFrame from "@/components/site/CodeFrame";
import CopyButton from "@/components/site/CopyButton";
import {
  buildSecret,
  decodeSecrets,
  dockerConfigJson,
  encodeBase64,
  formatBytes,
  MASK,
  parseEnv,
  SECRET_TYPES,
  toText,
  utf8Bytes,
  type DecodeResult,
  type SecretEntry,
  type SecretType,
  type SecretWarning,
} from "@/lib/k8s-secret";
import { contactHref } from "@/lib/share";
import { trackEvent } from "@/lib/track";
import { FieldLabel, inputClass, InputActions, MAX_INPUT_BYTES } from "./fields";

/*
 * This tool handles secrets: it has no share link, writes nothing to storage, and its analytics
 * events carry the tool name only. Keep it that way.
 */

type Mode = "decode" | "encode";
interface Item {
  id: number;
  key: string;
  value: string | Uint8Array;
  shown: boolean;
}

const b64 = (text: string) => encodeBase64(utf8Bytes(text));

const EXAMPLES: { label: string; text: string }[] = [
  {
    label: "Common mistakes",
    text: `apiVersion: v1
kind: Secret
metadata:
  name: api-secrets
  namespace: shop
type: Opaque
data:
  DB_USER: ${b64("shop_app")}
  DB_PASSWORD: ${b64("example-password\n")}
  API_TOKEN: ${b64(b64("example-token-123"))}
  GREETING: ${b64("Grüße, 你好")}
  CACHE_KEY: not base64!
  keystore.jks: ${encodeBase64(Uint8Array.from([0xfe, 0xed, 0xfe, 0xed, 0, 0, 0, 2, 0, 0, 0, 1]))}
stringData:
  LOG_LEVEL: info`,
  },
  {
    label: "Registry login",
    text: `apiVersion: v1
kind: Secret
metadata:
  name: registry
  namespace: shop
type: kubernetes.io/dockerconfigjson
data:
  .dockerconfigjson: ${b64(dockerConfigJson({ server: "registry.example.com", username: "deploy-bot", password: "example-password", email: "" }))}`,
  },
  {
    label: "TLS, swapped",
    text: `apiVersion: v1
kind: Secret
metadata:
  name: web-tls
type: kubernetes.io/tls
data:
  tls.crt: ${b64("-----BEGIN PRIVATE KEY-----\nexample, not a real key\n-----END PRIVATE KEY-----\n")}
  tls.key: ${b64("-----BEGIN CERTIFICATE-----\nexample, not a real certificate\n-----END CERTIFICATE-----\n")}`,
  },
];

const tabClass = (active: boolean) =>
  `flex min-h-11 items-center rounded-sm border px-3.5 text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-text-primary ${
    active ? "border-text-primary bg-text-primary text-bg" : "border-border-strong text-text-primary hover:border-text-primary"
  }`;

const LEVEL: Record<SecretWarning["severity"], { label: string; className: string }> = {
  error: { label: "Fix", className: "bg-text-primary text-bg" },
  warning: { label: "Check", className: "" },
  info: { label: "Note", className: "bg-transparent border border-border-strong" },
};

function Warnings({ list }: { list: SecretWarning[] }) {
  if (list.length === 0) return null;
  return (
    <ul className="mt-3 space-y-2">
      {list.map((w) => (
        <li key={w.text} className="flex items-start gap-2.5 text-sm text-text-secondary">
          <span className={`tech-pill shrink-0 ${LEVEL[w.severity].className}`}>{LEVEL[w.severity].label}</span>
          <span className="min-w-0 pt-0.5 [overflow-wrap:anywhere]">{w.text}</span>
        </li>
      ))}
    </ul>
  );
}

function ShowButton({ shown, onClick, what }: { shown: boolean; onClick: () => void; what: string }) {
  const Icon = shown ? EyeOff : Eye;
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={shown}
      className="hit inline-flex min-h-8 shrink-0 items-center gap-1.5 rounded-sm px-2 type-eyebrow text-text-tertiary transition-colors hover:text-text-primary"
    >
      <Icon className="h-3.5 w-3.5" aria-hidden="true" />
      {shown ? "Hide" : "Show"}
      <span className="sr-only"> {what}</span>
    </button>
  );
}

let nextId = 1;
const newItem = (key = "", value: string | Uint8Array = ""): Item => ({ id: nextId++, key, value, shown: false });

export default function SecretDecoder() {
  const [mode, setMode] = useState<Mode>("decode");
  const used = useRef(false);
  function touch() {
    if (used.current) return;
    used.current = true;
    trackEvent("tool_used", { tool: "k8s-secret" });
  }

  return (
    <div>
      <p className="mb-8 max-w-2xl border-l-2 border-primary pl-5 text-text-secondary">
        <strong className="font-medium text-text-primary">Base64 is encoding, not encryption.</strong> Anyone who has the manifest can read the values. What you enter here stays in this tab: there is
        no share link, nothing is saved in the browser, and no part of it goes into analytics.
      </p>
      <div role="tablist" aria-label="What to do" className="flex flex-wrap gap-2">
        {(
          [
            ["decode", "Decode a Secret"],
            ["encode", "Build a Secret"],
          ] as const
        ).map(([id, label]) => (
          <button key={id} id={`secret-tab-${id}`} type="button" role="tab" aria-selected={mode === id} aria-controls={`secret-panel-${id}`} onClick={() => setMode(id)} className={tabClass(mode === id)}>
            {label}
          </button>
        ))}
      </div>
      {/* Both stay mounted, so switching tabs does not lose what was typed. */}
      <div id="secret-panel-decode" role="tabpanel" aria-labelledby="secret-tab-decode" hidden={mode !== "decode"}>
        <Decode touch={touch} />
      </div>
      <div id="secret-panel-encode" role="tabpanel" aria-labelledby="secret-tab-encode" hidden={mode !== "encode"}>
        <Encode touch={touch} />
      </div>
      {/* No "Share link" or result text here: a fixed sentence only. */}
      <div className="mt-12 border-t border-border pt-5">
        <p className="text-sm text-text-secondary">Want help keeping Secrets out of Git and out of manifests? Book a free 30-minute call, or send me a note.</p>
        <div className="mt-4 flex flex-col gap-3 sm:flex-row sm:flex-wrap">
          <BookCallButton source="tool-k8s-secret" className="btn-primary" />
          <Link href={contactHref("Docker & Kubernetes", "I would like help managing Kubernetes Secrets.")} className="btn-outline">
            Ask about it
            <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </Link>
        </div>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Decode                                                              */
/* ------------------------------------------------------------------ */

function Decode({ touch }: { touch: () => void }) {
  const [input, setInput] = useState(EXAMPLES[0].text);
  const [shown, setShown] = useState<ReadonlySet<string>>(new Set());
  const result = useMemo(() => decodeSecrets(input), [input]);

  function change(text: string) {
    touch();
    setInput(text);
    setShown(new Set()); // new content starts hidden again
  }

  return (
    <div className="mt-10 grid gap-x-14 gap-y-12 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
      <div className="min-w-0">
        <FieldLabel htmlFor="secret-input" hint="YAML, JSON or one base64 value">
          Secret
        </FieldLabel>
        <textarea
          id="secret-input"
          value={input}
          onChange={(e) => change(e.target.value)}
          spellCheck={false}
          autoCapitalize="none"
          autoComplete="off"
          rows={18}
          aria-invalid={"error" in result}
          aria-describedby={"error" in result ? "secret-error" : undefined}
          wrap="off"
          className={`${inputClass} resize-y sm:text-[13px] leading-[1.6]`}
        />
        <InputActions examples={EXAMPLES.map((e) => ({ label: e.label, onPick: () => change(e.text) }))} onPick={change} onClear={() => change("")} accept=".yaml,.yml,.json" canClear={input.length > 0} />
        <p className="mt-4 text-sm text-text-tertiary">
          From a cluster: <code className="font-mono text-text-secondary [overflow-wrap:anywhere]">kubectl get secret NAME -o json</code>
        </p>
      </div>
      <section aria-labelledby="secret-result" aria-live="polite" className="min-w-0 self-start">
        <h2 id="secret-result" className="type-eyebrow text-text-tertiary">
          Result
        </h2>
        {"error" in result ? (
          <p id="secret-error" role="alert" className="mt-4 text-primary">
            {result.error}
          </p>
        ) : (
          <Decoded result={result} shown={shown} setShown={setShown} />
        )}
      </section>
    </div>
  );
}

function Decoded({ result, shown, setShown }: { result: DecodeResult; shown: ReadonlySet<string>; setShown: (s: ReadonlySet<string>) => void }) {
  const ids = result.secrets.flatMap((s, i) => s.entries.flatMap((e, j) => (e.text ? [`${i}-${j}`] : [])));
  const total = result.secrets.reduce((n, s) => n + s.entries.length, 0);
  const problems = result.secrets.reduce((n, s) => n + [...s.warnings, ...s.entries.flatMap((e) => e.warnings)].filter((w) => w.severity !== "info").length, 0);
  const allShown = ids.length > 0 && ids.every((id) => shown.has(id));
  const toggle = (id: string) => {
    const next = new Set(shown);
    if (!next.delete(id)) next.add(id);
    setShown(next);
  };

  return (
    <>
      <p className="mt-3 type-display-md text-text-primary">
        {total} {total === 1 ? "value" : "values"}
      </p>
      <div className="mt-2 flex flex-wrap items-center justify-between gap-3">
        <p className="font-mono text-sm text-text-tertiary">{problems === 0 ? "nothing to flag" : `${problems} to look at`}</p>
        {ids.length > 0 && (
          <button type="button" onClick={() => setShown(new Set(allShown ? [] : ids))} className="btn-outline">
            {allShown ? <EyeOff className="h-4 w-4" aria-hidden="true" /> : <Eye className="h-4 w-4" aria-hidden="true" />}
            {allShown ? "Hide all values" : "Show all values"}
          </button>
        )}
      </div>
      {result.warnings.map((w) => (
        <p key={w} className="mt-4 text-sm text-primary">
          {w}
        </p>
      ))}
      {result.secrets.map((s, i) => (
        <div key={i} className="mt-8">
          <h3 className="type-card-title text-text-primary [overflow-wrap:anywhere]">{s.name}</h3>
          <p className="mt-1 font-mono text-sm text-text-tertiary [overflow-wrap:anywhere]">
            {s.type}
            {s.namespace ? ` · namespace ${s.namespace}` : ""}
          </p>
          <Warnings list={s.warnings} />
          <ul className="mt-4 border-t border-text-primary">
            {s.entries.map((e, j) => (
              <Entry key={`${e.source}-${e.key}-${j}`} entry={e} shown={shown.has(`${i}-${j}`)} onToggle={() => toggle(`${i}-${j}`)} />
            ))}
          </ul>
        </div>
      ))}
      {result.skipped.length > 0 && (
        <>
          <h3 className="mt-8 type-eyebrow text-text-tertiary">Not decoded</h3>
          <ul className="mt-3 space-y-1.5 text-sm text-text-secondary">
            {result.skipped.map((s, i) => (
              <li key={i} className="[overflow-wrap:anywhere]">
                <span className="font-mono text-text-primary">{s.label}</span>: {s.reason}
              </li>
            ))}
          </ul>
        </>
      )}
    </>
  );
}

function Entry({ entry: e, shown, onToggle }: { entry: SecretEntry; shown: boolean; onToggle: () => void }) {
  return (
    <li className="border-b border-border py-4">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <p className="min-w-0 font-mono text-text-primary [overflow-wrap:anywhere]">
          {e.key}
          <span className="ml-2 text-xs text-text-tertiary">
            {e.size === undefined ? "not decoded" : formatBytes(e.size)}
            {e.source === "stringData" ? " · stringData" : ""}
          </span>
        </p>
        {e.text ? (
          <span className="-mr-2 flex shrink-0">
            <ShowButton shown={shown} onClick={onToggle} what={e.key} />
            <CopyButton text={e.text} />
          </span>
        ) : null}
      </div>
      {e.text ? (
        <pre
          tabIndex={shown ? 0 : undefined}
          className={`panel mt-2 max-h-80 overflow-auto px-3 py-2 font-mono text-[13px] leading-[1.6] ${shown ? "whitespace-pre-wrap text-text-primary [overflow-wrap:anywhere]" : "text-text-tertiary"}`}
        >
          {shown ? e.text : <span aria-label="Hidden value">{MASK}</span>}
        </pre>
      ) : e.binary ? (
        <p className="mt-2 text-sm text-text-secondary">
          Not text: {e.binary}. To save it: <code className="font-mono text-text-primary [overflow-wrap:anywhere]">{`kubectl get secret NAME -o jsonpath='{.data.${e.key.replace(/\./g, "\\.")}}' | base64 -d > file`}</code>
        </p>
      ) : null}
      {shown && e.inner !== undefined && (
        <div className="mt-3">
          <p className="type-eyebrow text-text-tertiary">Decoded once more</p>
          <pre tabIndex={0} className="panel mt-2 max-h-80 overflow-auto whitespace-pre-wrap px-3 py-2 font-mono text-[13px] leading-[1.6] text-text-primary [overflow-wrap:anywhere]">
            {e.inner}
          </pre>
        </div>
      )}
      {e.registries && e.registries.length > 0 && (
        <dl className="mt-3 text-sm">
          {e.registries.map((r) => (
            <div key={r.server} className="border-l-2 border-border-strong py-1 pl-4">
              <dt className="font-mono text-text-primary [overflow-wrap:anywhere]">{r.server}</dt>
              <dd className="text-text-secondary [overflow-wrap:anywhere]">
                {r.username ? `user ${r.username}` : "no user name"}, {r.hasPassword ? <>password <span aria-label="hidden">{MASK}</span></> : "no password"}
                {r.email ? `, ${r.email}` : ""}
              </dd>
            </div>
          ))}
        </dl>
      )}
      <Warnings list={e.warnings} />
    </li>
  );
}

/* ------------------------------------------------------------------ */
/* Encode                                                              */
/* ------------------------------------------------------------------ */

const TYPE_LABEL: Record<SecretType, string> = {
  Opaque: "Opaque (any keys)",
  "kubernetes.io/tls": "TLS certificate and key",
  "kubernetes.io/dockerconfigjson": "Registry login (image pull)",
  "kubernetes.io/basic-auth": "Basic auth",
  "kubernetes.io/ssh-auth": "SSH private key",
};
const TYPE_KEYS: Record<SecretType, string[]> = {
  Opaque: [],
  "kubernetes.io/tls": ["tls.crt", "tls.key"],
  "kubernetes.io/dockerconfigjson": [],
  "kubernetes.io/basic-auth": ["username", "password"],
  "kubernetes.io/ssh-auth": ["ssh-privatekey"],
};
const PLAIN_FIELD = { spellCheck: false, autoCapitalize: "none", autoComplete: "off" } as const;

function Encode({ touch }: { touch: () => void }) {
  const [name, setName] = useState("api-secrets");
  const [namespace, setNamespace] = useState("");
  const [type, setType] = useState<SecretType>("Opaque");
  const [items, setItems] = useState<Item[]>([{ id: 0, key: "DB_PASSWORD", value: "", shown: false }]);
  const [docker, setDocker] = useState({ server: "", username: "", password: "", email: "" });
  const [dockerShown, setDockerShown] = useState(false);
  const [env, setEnv] = useState("");
  const [envNote, setEnvNote] = useState<string[]>([]);
  const [showYaml, setShowYaml] = useState(false);
  const [fileNote, setFileNote] = useState("");

  const isDocker = type === "kubernetes.io/dockerconfigjson";
  const dockerReady = docker.server.trim() !== "" && docker.username !== "" && docker.password !== "";
  const untouched = isDocker ? !docker.server && !docker.username && !docker.password : items.every((i) => i.value.length === 0);
  const built = useMemo(
    () =>
      buildSecret({
        name,
        namespace,
        type,
        items: isDocker ? (dockerReady ? [{ key: ".dockerconfigjson", value: dockerConfigJson({ ...docker, server: docker.server.trim() }) }] : []) : items,
      }),
    [name, namespace, type, items, docker, isDocker, dockerReady],
  );

  const edit = (id: number, over: Partial<Item>) => {
    touch();
    setItems((all) => all.map((i) => (i.id === id ? { ...i, ...over } : i)));
  };

  function pickType(next: SecretType) {
    touch();
    setType(next);
    setItems((all) => {
      const kept = all.filter((i) => i.value.length > 0 || (next === "Opaque" && i.key !== ""));
      const missing = TYPE_KEYS[next].filter((k) => !kept.some((i) => i.key === k)).map((k) => newItem(k));
      const out = [...missing, ...kept];
      return out.length ? out : [newItem()];
    });
  }

  function addEnv(text: string) {
    if (!text.trim()) return;
    touch();
    const { pairs, problems, unquoted } = parseEnv(text);
    setItems((all) => {
      const out = all.filter((i) => i.value.length > 0 && !pairs.some((p) => p.key === i.key));
      const next = [...out, ...pairs.map((p) => newItem(p.key, p.value))];
      return next.length ? next : all;
    });
    setEnv("");
    setEnvNote([
      pairs.length === 0 ? "No KEY=value lines in that text." : `Added ${pairs.length} ${pairs.length === 1 ? "key" : "keys"}, values hidden.`,
      ...problems,
      ...(unquoted.length ? [`Quotes were removed around ${unquoted.join(", ")}, as Docker Compose does. kubectl create secret --from-env-file would keep them as part of the value.`] : []),
    ]);
  }

  async function readFile(file: File | undefined, done: (bytes: Uint8Array) => void) {
    if (!file) return;
    if (file.size > MAX_INPUT_BYTES) {
      setFileNote(`${file.name} is larger than 1 MiB, the most a Secret can hold.`);
      return;
    }
    setFileNote("");
    done(new Uint8Array(await file.arrayBuffer()));
  }

  return (
    <div className="mt-10 grid gap-x-14 gap-y-12 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
      <div className="min-w-0 space-y-10">
        <div className="grid gap-5 sm:grid-cols-2">
          <div className="min-w-0">
            <FieldLabel htmlFor="secret-name">Secret name</FieldLabel>
            <input id="secret-name" value={name} onChange={(e) => { touch(); setName(e.target.value); }} {...PLAIN_FIELD} className={inputClass} />
          </div>
          <div className="min-w-0">
            <FieldLabel htmlFor="secret-ns" hint="optional">
              Namespace
            </FieldLabel>
            <input id="secret-ns" value={namespace} onChange={(e) => { touch(); setNamespace(e.target.value); }} {...PLAIN_FIELD} className={inputClass} />
          </div>
          <div className="min-w-0 sm:col-span-2">
            <FieldLabel htmlFor="secret-type">Type</FieldLabel>
            <select id="secret-type" value={type} onChange={(e) => pickType(e.target.value as SecretType)} className={inputClass}>
              {SECRET_TYPES.map((t) => (
                <option key={t} value={t}>
                  {TYPE_LABEL[t]}
                </option>
              ))}
            </select>
          </div>
        </div>

        {isDocker ? (
          <div className="grid gap-5 sm:grid-cols-2">
            {(
              [
                ["server", "Registry", "ghcr.io"],
                ["username", "User name", ""],
                ["password", "Password or token", ""],
                ["email", "Email", "optional"],
              ] as const
            ).map(([field, label, placeholder]) => (
              <div key={field} className="min-w-0">
                <div className="flex items-center justify-between">
                  <FieldLabel htmlFor={`secret-docker-${field}`}>{label}</FieldLabel>
                  {field === "password" && <ShowButton shown={dockerShown} onClick={() => setDockerShown(!dockerShown)} what="password" />}
                </div>
                <input
                  id={`secret-docker-${field}`}
                  type={field === "password" && !dockerShown ? "password" : "text"}
                  value={docker[field]}
                  placeholder={placeholder}
                  onChange={(e) => {
                    touch();
                    setDocker({ ...docker, [field]: e.target.value });
                  }}
                  {...PLAIN_FIELD}
                  className={inputClass}
                />
              </div>
            ))}
            <p className="text-sm text-text-tertiary sm:col-span-2">
              For Docker Hub the registry is <code className="font-mono text-text-secondary">https://index.docker.io/v1/</code>.
            </p>
          </div>
        ) : (
          <>
            <fieldset>
              <legend className="type-headline text-text-primary">Keys and values</legend>
              <ul className="mt-4 border-t border-text-primary">
                {items.map((item, i) => (
                  <ItemRow
                    key={item.id}
                    item={item}
                    index={i}
                    onEdit={(over) => edit(item.id, over)}
                    onRemove={() => { touch(); setItems(items.length === 1 ? [newItem()] : items.filter((x) => x.id !== item.id)); }}
                    onFile={(file) => readFile(file, (bytes) => edit(item.id, { value: toText(bytes) ?? bytes, shown: false, key: item.key || file!.name.replace(/[^-._a-zA-Z0-9]/g, "-") }))}
                  />
                ))}
              </ul>
              {fileNote && <p className="mt-3 text-sm text-primary">{fileNote}</p>}
              <button type="button" onClick={() => { touch(); setItems([...items, newItem()]); }} className="btn-outline mt-5">
                Add a key
              </button>
            </fieldset>

            <div>
              <FieldLabel htmlFor="secret-env" hint="KEY=value lines">
                Or paste a .env file
              </FieldLabel>
              <textarea
                id="secret-env"
                value={env}
                rows={3}
                placeholder="Pasted lines move to the list above, hidden"
                onChange={(e) => setEnv(e.target.value)}
                onPaste={(e) => {
                  const text = e.clipboardData.getData("text/plain");
                  if (env.trim() !== "" || !text.includes("=")) return;
                  e.preventDefault(); // straight to the list, so the values never show here
                  addEnv(text);
                }}
                {...PLAIN_FIELD}
                className={`${inputClass} resize-y sm:text-[13px] leading-[1.6]`}
              />
              <div className="mt-3 flex flex-wrap gap-3">
                <button type="button" onClick={() => addEnv(env)} disabled={env.trim() === ""} className="btn-outline disabled:opacity-40">
                  Add these lines
                </button>
                <label className="btn-ghost cursor-pointer focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-text-primary">
                  Open a .env file
                  <input
                    type="file"
                    className="sr-only text-base"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      e.target.value = "";
                      void readFile(file, (bytes) => {
                        const text = toText(bytes);
                        if (text === null) setEnvNote(["That file is not UTF-8 text, so it was not read."]);
                        else addEnv(text);
                      });
                    }}
                  />
                </label>
              </div>
              <div aria-live="polite">
                {envNote.map((n) => (
                  <p key={n} className="mt-3 text-sm text-text-secondary [overflow-wrap:anywhere]">
                    {n}
                  </p>
                ))}
              </div>
            </div>
          </>
        )}
      </div>

      <section aria-labelledby="secret-build-result" aria-live="polite" className="min-w-0 self-start">
        <h2 id="secret-build-result" className="type-eyebrow text-text-tertiary">
          Result
        </h2>
        {untouched ? (
          <p className="mt-4 text-text-secondary">{isDocker ? "Enter the registry, user name and password to get the manifest." : "Enter a value, open a file or paste a .env file to get the manifest."}</p>
        ) : "errors" in built ? (
          <ul role="alert" className="mt-4 space-y-1.5 text-primary">
            {(isDocker && !dockerReady ? ["Registry, user name and password are all needed."] : built.errors).map((e) => (
              <li key={e} className="[overflow-wrap:anywhere]">
                {e}
              </li>
            ))}
          </ul>
        ) : (
          <>
            <p className="mt-3 type-display-md text-text-primary">
              {built.keys} {built.keys === 1 ? "key" : "keys"}
            </p>
            <p className="mt-2 font-mono text-sm text-text-tertiary">{formatBytes(built.size)} of 1 MiB</p>
            <figure className="panel my-6 overflow-hidden">
              <CodeFrame
                label="secret.yaml"
                meta={<ShowButton shown={showYaml} onClick={() => setShowYaml(!showYaml)} what="the encoded values" />}
                copyText={built.yaml}
                download="secret.yaml"
                wrappable={false}
              >
                <code>{showYaml ? built.yaml : built.masked}</code>
              </CodeFrame>
            </figure>
            {!showYaml && <p className="text-sm text-text-tertiary">Values are hidden on screen. Copy and Download contain the real ones.</p>}
            <Warnings list={built.warnings.map((text) => ({ severity: "warning", text }))} />
            <p className="mt-4 text-sm text-text-secondary">
              Apply it with <code className="font-mono text-text-primary">kubectl apply -f secret.yaml</code>, then delete the file. Do not commit it: anyone with the repository can decode it.
            </p>
          </>
        )}
      </section>
    </div>
  );
}

function ItemRow({ item, index, onEdit, onRemove, onFile }: { item: Item; index: number; onEdit: (over: Partial<Item>) => void; onRemove: () => void; onFile: (file: File | undefined) => void }) {
  const id = `secret-item-${item.id}`;
  const label = item.key || `value ${index + 1}`;
  const binary = typeof item.value !== "string";
  const text = typeof item.value === "string" ? item.value : "";
  const lines = text.split("\n").length;
  return (
    <li className="border-b border-border py-5">
      <FieldLabel htmlFor={`${id}-key`}>Key</FieldLabel>
      <input id={`${id}-key`} value={item.key} onChange={(e) => onEdit({ key: e.target.value })} {...PLAIN_FIELD} className={inputClass} />
      <div className="mt-4 flex flex-wrap items-center justify-between gap-x-3">
        <FieldLabel htmlFor={`${id}-value`}>Value</FieldLabel>
        {!binary && <ShowButton shown={item.shown} onClick={() => onEdit({ shown: !item.shown })} what={label} />}
      </div>
      {binary ? (
        <input id={`${id}-value`} readOnly value={`Binary file, ${formatBytes(item.value.length)}`} className={inputClass} />
      ) : item.shown ? (
        <textarea id={`${id}-value`} value={text} rows={Math.min(8, lines)} onChange={(e) => onEdit({ value: e.target.value })} {...PLAIN_FIELD} className={`${inputClass} resize-y`} />
      ) : lines > 1 ? (
        <input id={`${id}-value`} readOnly value={`${lines} lines, hidden`} className={inputClass} />
      ) : (
        <input
          id={`${id}-value`}
          type="password"
          value={text}
          onChange={(e) => onEdit({ value: e.target.value })}
          onPaste={(e) => {
            // A password field would join the lines of a pasted key or certificate.
            const pasted = e.clipboardData.getData("text/plain");
            if (!/[\r\n]+[^\r\n]/.test(pasted)) return;
            e.preventDefault();
            const el = e.currentTarget;
            onEdit({ value: (text.slice(0, el.selectionStart ?? 0) + pasted + text.slice(el.selectionEnd ?? text.length)).replace(/\r\n?/g, "\n") });
          }}
          {...PLAIN_FIELD}
          className={inputClass}
        />
      )}
      <div className="mt-2 flex flex-wrap gap-1">
        <label className="btn-ghost min-h-8 cursor-pointer px-2.5 py-1 text-sm focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-text-primary">
          Value from a file
          <span className="sr-only"> for {label}</span>
          <input
            type="file"
            className="sr-only text-base"
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = "";
              onFile(file);
            }}
          />
        </label>
        <button type="button" onClick={onRemove} className="btn-ghost min-h-8 px-2.5 py-1 text-sm">
          Remove<span className="sr-only"> {label}</span>
        </button>
      </div>
    </li>
  );
}
