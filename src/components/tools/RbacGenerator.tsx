"use client";

import { useMemo, useRef, useState } from "react";
import CodeBlock from "@/components/site/CodeBlock";
import {
  buildRbac,
  describeRequest,
  fillFromForbidden,
  groupLabel,
  parseForbidden,
  PICKER_RESOURCES,
  PRESETS,
  sortVerbs,
  verbsFor,
  type Grant,
  type PresetId,
  type SubjectKind,
} from "@/lib/k8s-rbac";
import { checkRbac, type RbacCheck } from "@/lib/k8s-rbac-check";
import type { Severity } from "@/lib/k8s-manifest";
import { cleanText, fromBase64Url, toBase64Url } from "@/lib/share";
import { trackEvent } from "@/lib/track";
import { FieldLabel, inputClass } from "./fields";
import InputProblem from "./InputProblem";
import PasteBox, { LineLink, useHandOff } from "./PasteBox";
import ResultActions, { useSharedHash } from "./ResultActions";
import ResultBar from "./ResultBar";

type Mode = "generate" | "check";
type RowKind = "known" | "custom" | "path";
interface Row {
  id: number;
  kind: RowKind;
  group: string;
  resource: string;
  path: string;
  verbs: string[];
  names: string;
}

const TOOL = "k8s-rbac";
const TOPIC = "Docker & Kubernetes" as const;
const SHARE_KEYS = ["mode", "k", "n", "sn", "sa", "sc", "ns", "r", "p", "g", "rbac"];
const STANDARD = ["get", "list", "watch", "create", "update", "patch", "delete", "deletecollection"];
const PATH_VERBS = ["get", "post", "put", "patch", "delete"];

const SEVERITY: Record<Severity, { label: string; className: string }> = {
  high: { label: "Fix", className: "bg-text-primary text-bg" },
  medium: { label: "Should fix", className: "" },
  low: { label: "Consider", className: "bg-transparent border border-border-strong" },
};

const FORBIDDEN_EXAMPLE =
  'Error from server (Forbidden): pods is forbidden: User "system:serviceaccount:ci:deployer" cannot list resource "pods" in API group "" in the namespace "shop"';

const EXAMPLES: { label: string; text: string }[] = [
  {
    label: "Too much access",
    text: `apiVersion: v1
kind: ServiceAccount
metadata:
  name: ci
  namespace: shop
---
apiVersion: rbac.authorization.k8s.io/v1
kind: ClusterRole
metadata:
  name: ci
rules:
  - apiGroups: [""]
    resources: ["secrets", "nodes/proxy"]
    verbs: ["get", "list"]
  - apiGroups: ["apps"]
    resources: ["*"]
    verbs: ["*"]
---
apiVersion: rbac.authorization.k8s.io/v1
kind: ClusterRoleBinding
metadata:
  name: ci
subjects:
  - kind: ServiceAccount
    name: ci
    namespace: shop
roleRef:
  apiGroup: rbac.authorization.k8s.io
  kind: ClusterRole
  name: ci
---
apiVersion: rbac.authorization.k8s.io/v1
kind: ClusterRoleBinding
metadata:
  name: everyone
subjects:
  - kind: Group
    name: system:authenticated
    apiGroup: rbac.authorization.k8s.io
roleRef:
  apiGroup: rbac.authorization.k8s.io
  kind: ClusterRole
  name: cluster-admin`,
  },
  {
    label: "Grants nothing",
    text: `apiVersion: rbac.authorization.k8s.io/v1
kind: Role
metadata:
  name: viewer
  namespace: shop
rules:
  - apiGroups: [""]
    resources: ["pods", "pods/logs", "deployments"]
    verbs: ["get", "list"]
  - apiGroups: [""]
    resources: ["nodes"]
    verbs: ["list"]
  - apiGroups: [""]
    resources: ["configmaps"]
    resourceNames: ["app-config"]
    verbs: ["get", "create"]
---
apiVersion: rbac.authorization.k8s.io/v1
kind: RoleBinding
metadata:
  name: viewer
  namespace: monitoring
subjects:
  - kind: ServiceAccount
    name: dashboard
    namespace: monitoring
roleRef:
  apiGroup: rbac.authorization.k8s.io
  kind: Role
  name: viewer`,
  },
  {
    label: "Clean",
    text: `apiVersion: rbac.authorization.k8s.io/v1
kind: Role
metadata:
  name: log-reader
  namespace: shop
rules:
  - apiGroups: [""]
    resources: ["pods"]
    verbs: ["get", "list", "watch"]
  - apiGroups: [""]
    resources: ["pods/log"]
    verbs: ["get"]
---
apiVersion: rbac.authorization.k8s.io/v1
kind: RoleBinding
metadata:
  name: log-reader
  namespace: shop
subjects:
  - kind: Group
    name: support
    apiGroup: rbac.authorization.k8s.io
roleRef:
  apiGroup: rbac.authorization.k8s.io
  kind: Role
  name: log-reader`,
  },
];

const PICKER_GROUPS = [...new Set(PICKER_RESOURCES.map((r) => r.split("|")[0]))].map((group) => ({
  group,
  resources: PICKER_RESOURCES.filter((r) => r.startsWith(`${group}|`)).map((r) => r.slice(group.length + 1)),
}));

const tabClass = (active: boolean) =>
  `flex min-h-11 items-center rounded-sm border px-3.5 text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-text-primary ${
    active ? "border-text-primary bg-text-primary text-bg" : "border-border-strong text-text-primary hover:border-text-primary"
  }`;

let nextRowId = 1;
const newRow = (over: Partial<Row> = {}): Row => ({ id: nextRowId++, kind: "known", group: "", resource: "pods", path: "/metrics", verbs: ["get", "list"], names: "", ...over });

const rowFromGrant = (g: Grant): Row =>
  newRow({
    kind: g.path !== undefined ? "path" : PICKER_RESOURCES.includes(`${g.group}|${g.resource}`) ? "known" : "custom",
    group: g.group,
    resource: g.resource,
    path: g.path ?? "/metrics",
    verbs: g.verbs,
    names: g.names?.join(", ") ?? "",
  });

const rowGrant = (r: Row): Grant =>
  r.kind === "path"
    ? { group: "", resource: "", verbs: r.verbs, path: r.path.trim() }
    : { group: r.group.trim(), resource: r.resource.trim(), verbs: r.verbs, names: r.names.split(/[\s,]+/).filter(Boolean) };

const rowVerbs = (r: Row) => sortVerbs([...(r.kind === "path" ? PATH_VERBS : ((r.kind === "known" && verbsFor(r.group, r.resource)) || STANDARD)), ...r.verbs]);

export default function RbacGenerator() {
  const [mode, setMode] = useState<Mode>("generate");
  const used = useRef(false);

  const [kind, setKind] = useState<SubjectKind>("ServiceAccount");
  const [name, setName] = useState("deployer");
  const [subjectNs, setSubjectNs] = useState("shop");
  const [createSa, setCreateSa] = useState(true);
  const [scope, setScope] = useState<"namespace" | "cluster">("namespace");
  const [namespace, setNamespace] = useState("shop");
  const [roleName, setRoleName] = useState("deployer");
  const [presets, setPresets] = useState<PresetId[]>(["deploy"]);
  const [rows, setRows] = useState<Row[]>([]);

  const [message, setMessage] = useState("");
  const [filled, setFilled] = useState<{ done: string[]; notes: string[]; left: string[] } | { error: string } | null>(null);

  const [yaml, setYaml] = useState(EXAMPLES[0].text);

  function touch() {
    if (used.current) return;
    used.current = true;
    trackEvent("tool_used", { tool: TOOL });
  }
  /** Wraps a setter so that the first change counts as one use of the tool. */
  const set =
    <T,>(setter: (value: T) => void) =>
    (value: T) => {
      touch();
      setter(value);
    };
  const editRow = (id: number, over: Partial<Row>) => {
    touch();
    setRows((all) => all.map((r) => (r.id === id ? { ...r, ...over } : r)));
  };

  const built = useMemo(
    () =>
      buildRbac({
        subject: { kind, name, namespace: subjectNs },
        createServiceAccount: createSa,
        scope,
        namespace,
        roleName,
        grants: [...PRESETS.filter((p) => presets.includes(p.id)).flatMap((p) => p.grants), ...rows.map(rowGrant)],
      }),
    [kind, name, subjectNs, createSa, scope, namespace, roleName, presets, rows],
  );
  const checked = useMemo(() => checkRbac(yaml), [yaml]);

  function fill(text: string) {
    touch();
    const parsed = parseForbidden(text);
    if ("error" in parsed) {
      setFilled(parsed);
      return;
    }
    const f = fillFromForbidden(parsed);
    setKind(f.subject.kind);
    setName(f.subject.name);
    if (f.subject.kind === "ServiceAccount") setSubjectNs(f.subject.namespace);
    setCreateSa(false); // it made the request, so it exists
    setScope(f.scope);
    if (f.namespace) setNamespace(f.namespace);
    setRoleName(f.roleName);
    setPresets([]);
    setRows(f.grants.map(rowFromGrant));
    setFilled({ done: parsed.requests.filter((r) => !f.left.includes(`${r.user}: ${describeRequest(r)}`)).map(describeRequest), notes: parsed.notes, left: f.left });
  }

  useHandOff("kubernetes-rbac-generator", "rbac-yaml", (text) => {
    // A Forbidden error fills in the generator; YAML goes to the checker
    if (!/^\s*(?:- )?(?:apiVersion:|\{)/m.test(text)) {
      setMessage(text.trim());
      fill(text);
      return;
    }
    setMode("check");
    setYaml(text);
  });

  useSharedHash(SHARE_KEYS, (params) => {
    const check = params.get("rbac");
    if (check !== null) {
      const text = fromBase64Url(check);
      if (text !== null && text.trim() !== "" && text.length <= 20_000) {
        setYaml(text);
        setMode("check");
      }
      return;
    }
    const k = params.get("k");
    if (k === "ServiceAccount" || k === "User" || k === "Group") setKind(k);
    const field = (key: string, setter: (v: string) => void) => {
      const v = cleanText(params.get(key), 253);
      if (v !== null) setter(v);
    };
    field("n", setName);
    field("sn", setSubjectNs);
    field("ns", setNamespace);
    field("r", setRoleName);
    setCreateSa(params.get("sa") === "1");
    setScope(params.get("sc") === "cluster" ? "cluster" : "namespace");
    const wanted = (params.get("p") ?? "").split(",");
    setPresets(PRESETS.filter((p) => wanted.includes(p.id)).map((p) => p.id));
    setRows(
      params
        .getAll("g")
        .slice(0, 40)
        .flatMap((g) => {
          const [group, resource, verbs, names, path] = (cleanText(g, 600) ?? "").split("|");
          if (verbs === undefined) return [];
          return [rowFromGrant({ group, resource, verbs: verbs.split(",").filter(Boolean), names: names ? names.split(",") : [], ...(path ? { path } : {}) })];
        }),
    );
  });

  const notes = [...PRESETS.filter((p) => presets.includes(p.id) && p.note).map((p) => p.note!), ...("errors" in built ? [] : built.notes)];

  return (
    <div>
      <div role="tablist" aria-label="What to do" className="flex flex-wrap gap-2">
        {(
          [
            ["generate", "Generate"],
            ["check", "Check my YAML"],
          ] as const
        ).map(([id, label]) => (
          <button key={id} id={`rbac-tab-${id}`} type="button" role="tab" aria-selected={mode === id} aria-controls="rbac-panel" onClick={() => setMode(id)} className={tabClass(mode === id)}>
            {label}
          </button>
        ))}
      </div>

      <div id="rbac-panel" role="tabpanel" aria-labelledby={`rbac-tab-${mode}`}>
        {mode === "generate" ? (
          <div className="mt-10 grid gap-x-14 gap-y-12 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
            <div className="min-w-0 space-y-12">
              <div>
                <FieldLabel htmlFor="rbac-forbidden" hint="optional">
                  Start from a Forbidden message
                </FieldLabel>
                <textarea
                  id="rbac-forbidden"
                  value={message}
                  rows={4}
                  placeholder="Error from server (Forbidden): pods is forbidden: User ..."
                  onChange={(e) => {
                    setMessage(e.target.value);
                    setFilled(null);
                  }}
                  spellCheck={false}
                  autoComplete="off"
                  className={`${inputClass} resize-y sm:text-[13px] leading-[1.6]`}
                />
                <div className="mt-3 flex flex-wrap items-center gap-3">
                  <button type="button" onClick={() => fill(message)} className="btn-primary">
                    Fill in the missing rule
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setMessage(FORBIDDEN_EXAMPLE);
                      fill(FORBIDDEN_EXAMPLE);
                    }}
                    className="tap text-sm text-text-secondary underline underline-offset-4 hover:text-text-primary"
                  >
                    Try an example
                  </button>
                </div>
                <div aria-live="polite">
                  {filled && "error" in filled && <p className="mt-4 text-primary">{filled.error}</p>}
                  {filled && "done" in filled && (
                    <div className="mt-4 space-y-2 text-sm text-text-secondary">
                      <p>
                        Filled in below: <span className="font-mono text-text-primary [overflow-wrap:anywhere]">{filled.done.join("; ")}</span>. The subject already exists, so only the role and binding are written.
                      </p>
                      {filled.notes.map((n) => (
                        <p key={n}>{n}</p>
                      ))}
                      {filled.left.length > 0 && (
                        <p className="text-primary [overflow-wrap:anywhere]">Not included, because they are for another user or namespace: {filled.left.join("; ")}. Paste those on their own.</p>
                      )}
                    </div>
                  )}
                </div>
              </div>

              <fieldset>
                <legend className="type-headline text-text-primary">Who gets access</legend>
                <div className="mt-5 grid gap-5 sm:grid-cols-2">
                  <div className="min-w-0">
                    <FieldLabel htmlFor="rbac-kind">Subject</FieldLabel>
                    <select id="rbac-kind" value={kind} onChange={(e) => set(setKind)(e.target.value as SubjectKind)} className={inputClass}>
                      <option value="ServiceAccount">ServiceAccount</option>
                      <option value="User">User</option>
                      <option value="Group">Group</option>
                    </select>
                  </div>
                  <div className="min-w-0">
                    <FieldLabel htmlFor="rbac-name">Name</FieldLabel>
                    <input id="rbac-name" value={name} onChange={(e) => set(setName)(e.target.value)} spellCheck={false} autoCapitalize="none" autoComplete="off" className={inputClass} />
                  </div>
                  {kind === "ServiceAccount" && (
                    <>
                      <div className="min-w-0">
                        <FieldLabel htmlFor="rbac-sans">Its namespace</FieldLabel>
                        <input id="rbac-sans" value={subjectNs} onChange={(e) => set(setSubjectNs)(e.target.value)} spellCheck={false} autoCapitalize="none" autoComplete="off" className={inputClass} />
                      </div>
                      <label className="flex min-h-11 cursor-pointer items-center gap-3 sm:self-end sm:pb-2">
                        <input type="checkbox" checked={createSa} onChange={(e) => set(setCreateSa)(e.target.checked)} className="h-5 w-5 shrink-0 accent-text-primary" />
                        <span className="text-text-primary">Create the ServiceAccount too</span>
                      </label>
                    </>
                  )}
                </div>
              </fieldset>

              <fieldset>
                <legend className="type-headline text-text-primary">Where</legend>
                <div className="mt-5 grid gap-5 sm:grid-cols-2">
                  <div className="min-w-0">
                    <FieldLabel htmlFor="rbac-scope">Scope</FieldLabel>
                    <select id="rbac-scope" value={scope} onChange={(e) => set(setScope)(e.target.value as "namespace" | "cluster")} className={inputClass}>
                      <option value="namespace">One namespace</option>
                      <option value="cluster">The whole cluster</option>
                    </select>
                  </div>
                  {scope === "namespace" && (
                    <div className="min-w-0">
                      <FieldLabel htmlFor="rbac-ns">Namespace</FieldLabel>
                      <input id="rbac-ns" value={namespace} onChange={(e) => set(setNamespace)(e.target.value)} spellCheck={false} autoCapitalize="none" autoComplete="off" className={inputClass} />
                    </div>
                  )}
                  <div className="min-w-0">
                    <FieldLabel htmlFor="rbac-role">Role name</FieldLabel>
                    <input id="rbac-role" value={roleName} onChange={(e) => set(setRoleName)(e.target.value)} spellCheck={false} autoCapitalize="none" autoComplete="off" className={inputClass} />
                  </div>
                </div>
              </fieldset>

              <fieldset>
                <legend className="type-headline text-text-primary">Permissions</legend>
                <ul className="mt-5 grid border-t border-text-primary sm:grid-cols-2 sm:gap-x-8">
                  {PRESETS.map((p) => (
                    <li key={p.id} className="border-b border-border">
                      <label className="flex cursor-pointer gap-3 py-3.5">
                        <input
                          type="checkbox"
                          checked={presets.includes(p.id)}
                          onChange={() => set(setPresets)(presets.includes(p.id) ? presets.filter((x) => x !== p.id) : [...presets, p.id])}
                          className="mt-0.5 h-5 w-5 shrink-0 accent-text-primary"
                        />
                        <span className="min-w-0">
                          <span className="block font-medium text-text-primary">{p.label}</span>
                          <span className="block text-sm text-text-secondary">{p.hint}</span>
                        </span>
                      </label>
                    </li>
                  ))}
                </ul>

                {rows.map((row, i) => {
                  const id = `rbac-row-${row.id}`;
                  return (
                    <div key={row.id} role="group" aria-label={`Extra rule ${i + 1}`} className="border-b border-border py-6">
                      <div className="flex items-baseline justify-between gap-4">
                        <p className="type-eyebrow text-text-secondary">Rule {i + 1}</p>
                        <button
                          type="button"
                          onClick={() => set(setRows)(rows.filter((r) => r.id !== row.id))}
                          className="tap text-sm text-text-secondary underline underline-offset-4 hover:text-text-primary"
                        >
                          Remove<span className="sr-only"> rule {i + 1}</span>
                        </button>
                      </div>
                      <div className="mt-3 grid gap-5 sm:grid-cols-2">
                        <div className="min-w-0 sm:col-span-2">
                          <FieldLabel htmlFor={`${id}-res`}>Resource</FieldLabel>
                          <select
                            id={`${id}-res`}
                            value={row.kind === "known" ? `${row.group}|${row.resource}` : row.kind}
                            onChange={(e) => {
                              const v = e.target.value;
                              if (v === "custom") return editRow(row.id, { kind: "custom", group: "example.com", resource: "widgets", verbs: ["get", "list", "watch"] });
                              if (v === "path") return editRow(row.id, { kind: "path", verbs: ["get"], names: "" });
                              const [group, resource] = v.split("|");
                              const allowed = verbsFor(group, resource) ?? STANDARD;
                              const kept = row.verbs.filter((x) => allowed.includes(x));
                              editRow(row.id, { kind: "known", group, resource, verbs: kept.length ? kept : [allowed[0]] });
                            }}
                            className={inputClass}
                          >
                            <option value="custom">Something else (custom resource)</option>
                            <option value="path">A path, such as /metrics</option>
                            {PICKER_GROUPS.map((g) => (
                              <optgroup key={g.group} label={groupLabel(g.group)}>
                                {g.resources.map((r) => (
                                  <option key={r} value={`${g.group}|${r}`}>
                                    {r}
                                  </option>
                                ))}
                              </optgroup>
                            ))}
                          </select>
                        </div>
                        {row.kind === "custom" && (
                          <>
                            <div className="min-w-0">
                              <FieldLabel htmlFor={`${id}-group`} hint="empty for core">
                                API group
                              </FieldLabel>
                              <input id={`${id}-group`} value={row.group} onChange={(e) => editRow(row.id, { group: e.target.value })} spellCheck={false} autoCapitalize="none" autoComplete="off" className={inputClass} />
                            </div>
                            <div className="min-w-0">
                              <FieldLabel htmlFor={`${id}-name`} hint="plural">
                                Resource name
                              </FieldLabel>
                              <input id={`${id}-name`} value={row.resource} onChange={(e) => editRow(row.id, { resource: e.target.value })} spellCheck={false} autoCapitalize="none" autoComplete="off" className={inputClass} />
                            </div>
                          </>
                        )}
                        {row.kind === "path" && (
                          <div className="min-w-0 sm:col-span-2">
                            <FieldLabel htmlFor={`${id}-path`}>Path</FieldLabel>
                            <input id={`${id}-path`} value={row.path} onChange={(e) => editRow(row.id, { path: e.target.value })} spellCheck={false} autoCapitalize="none" autoComplete="off" className={inputClass} />
                          </div>
                        )}
                        <fieldset className="min-w-0 sm:col-span-2">
                          <legend className="type-eyebrow text-text-secondary">Verbs</legend>
                          <div className="mt-2 flex flex-wrap gap-x-5 gap-y-1">
                            {rowVerbs(row).map((v) => (
                              <label key={v} className="flex min-h-10 cursor-pointer items-center gap-2 font-mono text-sm text-text-primary">
                                <input
                                  type="checkbox"
                                  checked={row.verbs.includes(v)}
                                  onChange={() => editRow(row.id, { verbs: row.verbs.includes(v) ? row.verbs.filter((x) => x !== v) : sortVerbs([...row.verbs, v]) })}
                                  className="h-5 w-5 shrink-0 accent-text-primary"
                                />
                                {v}
                              </label>
                            ))}
                          </div>
                        </fieldset>
                        {row.kind !== "path" && (
                          <div className="min-w-0 sm:col-span-2">
                            <FieldLabel htmlFor={`${id}-names`} hint="optional, separated by commas">
                              Only these names
                            </FieldLabel>
                            <input id={`${id}-names`} value={row.names} onChange={(e) => editRow(row.id, { names: e.target.value })} spellCheck={false} autoCapitalize="none" autoComplete="off" className={inputClass} />
                            {row.names.trim() !== "" && row.verbs.some((v) => ["list", "watch", "deletecollection"].includes(v) || (v === "create" && !row.resource.includes("/"))) && (
                              <p className="mt-2 text-sm text-primary">
                                Names do not work with create or deletecollection, and list and watch then need a field selector on metadata.name. Put those verbs in a rule without names.
                              </p>
                            )}
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
                <button type="button" onClick={() => set(setRows)([...rows, newRow()])} className="btn-outline mt-6">
                  Add a rule
                </button>
              </fieldset>
              <ResultBar href="#rbac-result" text={"errors" in built ? built.errors[0] : "Your RBAC YAML is ready"} />
            </div>

            <section aria-labelledby="rbac-result" aria-live="polite" className="min-w-0 self-start">
              <h2 id="rbac-result" className="type-eyebrow text-text-tertiary">
                Result
              </h2>
              {"errors" in built ? (
                <ul role="alert" className="mt-4 space-y-1.5 text-primary">
                  {built.errors.map((e) => (
                    <li key={e}>{e}</li>
                  ))}
                </ul>
              ) : (
                <>
                  <p className="mt-3 type-display-md text-text-primary">
                    {built.objects.length} {built.objects.length === 1 ? "object" : "objects"}
                  </p>
                  <p className="mt-2 font-mono text-sm text-text-tertiary [overflow-wrap:anywhere]">{built.objects.join(" · ")}</p>
                  <CodeBlock code={built.yaml} lang="yaml" title="rbac.yaml" download="rbac.yaml" />
                  {notes.length > 0 && (
                    <ul className="space-y-3 border-l-2 border-primary pl-5 text-sm text-text-secondary">
                      {notes.map((n) => (
                        <li key={n}>{n}</li>
                      ))}
                    </ul>
                  )}
                  <h3 className="mt-8 type-eyebrow text-text-tertiary">Apply and test it</h3>
                  <CodeBlock code={built.commands} lang="bash" title="Terminal" />
                  <p className="text-sm text-text-tertiary">
                    <code className="font-mono text-text-secondary">--as</code> needs impersonation rights, which a cluster admin has. Applying the file needs the permissions it grants, or the
                    escalate and bind verbs.
                  </p>
                  <ResultActions
                    tool={TOOL}
                    title="Kubernetes RBAC"
                    params={() => ({
                      k: kind,
                      n: name,
                      sn: subjectNs,
                      sa: createSa ? "1" : "0",
                      sc: scope,
                      ns: namespace,
                      r: roleName,
                      p: presets.join(","),
                      g: rows.map(rowGrant).map((g) => [g.group, g.resource, g.verbs.join(","), g.names?.join(",") ?? "", g.path ?? ""].join("|")),
                    })}
                    topic={TOPIC}
                    summary={[
                      `Kubernetes RBAC for a ${kind}, ${scope === "cluster" ? "cluster-wide" : "in one namespace"}:`,
                      ...PRESETS.filter((p) => presets.includes(p.id)).map((p) => `- ${p.label}`),
                      ...rows.map(rowGrant).map((g) => `- ${g.verbs.join(", ")} on ${g.path ?? g.resource}`),
                    ].join("\n")}
                  />
                </>
              )}
            </section>
          </div>
        ) : (
          <div className="mt-10 grid gap-x-14 gap-y-12 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
            <div className="min-w-0">
              <PasteBox
                id="rbac-yaml"
                tool="kubernetes-rbac-generator"
                label="RBAC YAML"
                placeholder="Paste a Role, ClusterRole or binding here"
                value={yaml}
                onChange={(text) => set(setYaml)(text)}
                examples={EXAMPLES}
                accept=".yaml,.yml,.json"
                rows={24}
                error={"error" in checked ? checked.error : undefined}
                resultId="rbac-check-result"
              />
              <p className="mt-4 text-sm text-text-tertiary">
                From a cluster: <code className="font-mono text-text-secondary [overflow-wrap:anywhere]">kubectl get role,rolebinding -n shop -o yaml</code>
              </p>
            </div>
            <section aria-labelledby="rbac-check-result" aria-live="polite" className="min-w-0 self-start">
              <h2 id="rbac-check-result" className="type-eyebrow text-text-tertiary">
                Result
              </h2>
              {"error" in checked ? (
                <InputProblem id="rbac-yaml-error" tool="kubernetes-rbac-generator" text={yaml} error={checked.error} className="max-lg:hidden" />
              ) : (
                <CheckOutput result={checked} yaml={yaml} />
              )}
            </section>
          </div>
        )}
      </div>
    </div>
  );
}

function CheckOutput({ result, yaml }: { result: RbacCheck; yaml: string }) {
  const count = (s: Severity) => result.findings.filter((f) => f.severity === s).length;
  const plural = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`;
  const totals = `${plural(result.roles.length, "role")} · ${plural(result.bindings.length, "binding")}`;

  return (
    <>
      <p className="mt-3 type-display-md text-text-primary">
        {result.findings.length === 0 ? "Nothing to flag." : `${plural(result.findings.length, "thing")} to look at`}
      </p>
      <p className="mt-2 font-mono text-sm text-text-tertiary">
        {count("high")} fix · {count("medium")} should fix · {count("low")} consider · {totals}
      </p>
      {result.warnings.map((w) => (
        <p key={w} className="mt-4 text-sm text-primary">
          {w}
        </p>
      ))}

      <h3 className="mt-8 type-eyebrow text-text-tertiary">What it allows</h3>
      <ul className="mt-3 border-t border-text-primary">
        {result.roles.map((r, i) => (
          <li key={`role-${i}`} className="border-b border-border py-4">
            <p className="font-mono text-sm text-text-primary [overflow-wrap:anywhere]">
              {r.kind}/{r.name}
            </p>
            <p className="mt-1 text-sm text-text-tertiary">{r.scope}</p>
            <ul className="mt-2 space-y-1.5 text-text-secondary">
              {r.rules.map((rule, j) => (
                <li key={j} className="[overflow-wrap:anywhere]">
                  {rule.text}
                  {rule.line && <span className="ml-2 whitespace-nowrap"><LineLink inputId="rbac-yaml" line={rule.line} /></span>}
                </li>
              ))}
            </ul>
          </li>
        ))}
        {result.bindings.map((b, i) => (
          <li key={`binding-${i}`} className="border-b border-border py-4">
            <p className="font-mono text-sm text-text-primary [overflow-wrap:anywhere]">
              {b.kind}/{b.name}
            </p>
            <p className="mt-1 text-text-secondary [overflow-wrap:anywhere]">{b.text}</p>
          </li>
        ))}
      </ul>

      {result.findings.length > 0 && (
        <>
          <h3 className="mt-10 type-eyebrow text-text-tertiary">Risks and mistakes</h3>
          <ol className="mt-3 border-t border-text-primary">
            {result.findings.map((f, i) => (
              <li key={`${f.id}-${f.line ?? ""}-${i}`} className="border-b border-border py-4">
                <div className="flex flex-wrap items-center gap-2">
                  <span className={`tech-pill ${SEVERITY[f.severity].className}`}>{SEVERITY[f.severity].label}</span>
                  {f.line && <LineLink inputId="rbac-yaml" line={f.line} />}
                  <span className="font-mono text-xs text-text-tertiary [overflow-wrap:anywhere]">{f.object}</span>
                </div>
                <p className="mt-2 type-card-title text-text-primary [overflow-wrap:anywhere]">{f.title}</p>
                <p className="mt-1 text-sm text-text-secondary [overflow-wrap:anywhere]">{f.detail}</p>
                {f.fix && (
                  <pre tabIndex={0} className="panel mt-3 overflow-x-auto px-3 py-2 font-mono text-[13px] leading-[1.6] text-text-primary">
                    <code>{f.fix}</code>
                  </pre>
                )}
              </li>
            ))}
          </ol>
        </>
      )}
      {result.skipped.length > 0 && (
        <p className="mt-6 text-sm text-text-tertiary [overflow-wrap:anywhere]">Not RBAC objects, so not checked: {result.skipped.join(", ")}.</p>
      )}
      <ResultActions
        tool={TOOL}
        title="Kubernetes RBAC check"
        params={() => ({ rbac: toBase64Url(yaml) })}
        topic={TOPIC}
        summary={[
          `Kubernetes RBAC check: ${result.findings.length === 0 ? "nothing to flag" : `${result.findings.length} to look at (${count("high")} fix, ${count("medium")} should fix, ${count("low")} consider)`}; ${totals.replace(" · ", ", ")}.`,
          ...result.findings.map((f) => `- ${SEVERITY[f.severity].label}: ${f.title} [${f.object}]${f.line ? ` (line ${f.line})` : ""}`),
        ].join("\n")}
      />
    </>
  );
}
