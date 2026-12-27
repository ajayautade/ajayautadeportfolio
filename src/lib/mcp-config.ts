/**
 * Checks an MCP server configuration (.mcp.json, Cursor's, Copilot's and other clients'
 * mcpServers files, VS Code's mcp.json) for secrets in plain text, code that can change under you,
 * and settings that hand a server more than it needs. Reads the text only; it starts and contacts nothing.
 *
 * What the checks rest on, read on RULES_CHECKED:
 * - modelcontextprotocol.io: "Local Server Security" (pin versions, isolate, scope secrets and folders)
 *   and the 2026-07-28 deprecated features registry (HTTP+SSE)
 * - MCP references of the clients that document it (a url needs a type, ${VAR} references, hidden whitespace, server names)
 * - VS Code's MCP configuration reference (servers, inputs, no docker -d)
 * - npm's deprecation notices for the archived reference servers, and advisory GHSA-6xpm-ggf7-wc3p
 */

import { field, JsonError, parseJsonc, stringOf, toValue, type JsonNode } from "./jsonc";

export const RULES_CHECKED = "2026-12-23";

export type Severity = "high" | "medium" | "low";

export interface McpFinding {
  id: string;
  severity: Severity;
  title: string;
  detail: string;
  server?: string;
  line?: number;
}

export interface McpServer {
  name: string;
  line: number;
  transport: "stdio" | "http" | "sse" | "ws" | "unknown";
  /** What runs or where it connects, with secrets masked. */
  target: string;
}

export interface McpReport {
  servers: McpServer[];
  findings: McpFinding[];
  passed: string[];
  /** The same configuration with secrets replaced by references. Null when nothing needed replacing. */
  fixed: { json: string; variables: string[]; style: "env" | "input" } | null;
}

export type McpResult = { error: string; line?: number } | McpReport;

/* ---------- Secrets ---------- */

/** Token formats that identify themselves. Kept to prefixes their issuers document. */
const TOKENS: [string, RegExp][] = [
  ["GitHub token", /\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})/],
  ["API key", /\bsk-(?:proj-|svcacct-|or-)?[\w-]{20,}/],
  ["AWS access key", /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/],
  ["Slack token", /\bxox[a-z]-[\w-]{10,}|\bxapp-[\w-]{10,}/],
  ["GitLab token", /\bglpat-[\w-]{10,}/],
  ["Google API key", /\bAIza[\w-]{35}/],
  ["Stripe key", /\b[sr]k_(?:live|test)_[A-Za-z0-9]{10,}/],
  ["npm token", /\bnpm_[A-Za-z0-9]{20,}/],
  ["Notion token", /\bntn_[A-Za-z0-9]{20,}/],
  ["Hugging Face token", /\bhf_[A-Za-z0-9]{20,}/],
  ["Docker token", /\bdckr_pat_[\w-]{10,}/],
  ["JSON Web Token", /\beyJ[\w-]{8,}\.eyJ[\w-]{8,}\.[\w-]+/],
  ["private key", /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
];

const SECRET_NAME = /(?:token|secret|passw(?:or)?d|passphrase|api[-_]?key|access[-_]?key|private[-_]?key|credentials?|auth(?:orization)?|(?:^|_)pat|(?:^|_)key)$/i;
/** Names that look secret and are not. */
const NOT_SECRET_NAME = /(?:_FILE|_PATH|_DIR|_URL|_ID|_NAME|_LIMIT|MAX_TOKENS?|PUBLIC_KEY|PUBLISHABLE_KEY)$/i;

/** A reference the client fills in, or an obvious stand-in from a README. */
const isReference = (value: string) => /\$\{[^}]+\}|\{env:[^}]+\}|^\$\w+$|^%\w+%$|^op:\/\//.test(value);
const isPlaceholder = (value: string) =>
  value.trim() === "" || /^<[^>]*>$|^\[[^\]]*\]$|^(?:x{3,}|\*{3,}|\.{3,}|…)$|\byour[-_ ]|^(?:changeme|change-me|replace[-_ ]?me|placeholder|todo|example|secret|token|password|api[-_]?key)$/i.test(value.trim()) || /EXAMPLE(?:KEY)?$/.test(value.trim());

function tokenKind(value: string): string | undefined {
  return TOKENS.find(([, pattern]) => pattern.test(value))?.[0];
}

/** user:password@ in a URL or connection string, unless the password is a reference or stand-in. */
function urlPassword(value: string): string | undefined {
  const password = /[a-z][a-z0-9+.-]*:\/\/[^\s/:@]*:([^\s/@]+)@/i.exec(value)?.[1];
  return password && !isReference(password) && !isPlaceholder(password) ? password : undefined;
}

const SECRET_QUERY = /[?&]((?:[\w-]*(?:token|secret|password|api[-_]?key|apikey|access[-_]?key))|key|auth)=([^&\s]+)/i;

/** Is this value, stored under this name, a secret written out? Returns what it seems to be. */
function secretIn(name: string, value: string): string | undefined {
  if (isPlaceholder(value)) return undefined;
  const kind = tokenKind(value);
  if (kind) return kind;
  if (urlPassword(value)) return "password in a connection string";
  if (isReference(value)) return undefined;
  if (!SECRET_NAME.test(name) || NOT_SECRET_NAME.test(name)) return undefined;
  const bare = value.replace(/^(?:Bearer|Basic|Token)\s+/i, "");
  if (isPlaceholder(bare) || /^(?:true|false|none|null|\d{1,6})$/i.test(bare)) return undefined;
  return "secret";
}

/** First characters of a token only when they name its type; otherwise nothing of the value is shown. */
function mask(text: string): string {
  let out = text;
  for (const [, pattern] of TOKENS) out = out.replace(new RegExp(pattern, "g"), (m) => `${/^[A-Za-z_]+[-_]/.exec(m)?.[0] ?? ""}•••`);
  return out
    .replace(/([a-z][a-z0-9+.-]*:\/\/[^\s/:@]*:)[^\s/@]+@/gi, "$1•••@")
    .replace(new RegExp(SECRET_QUERY, "gi"), (m, _name, value: string) => (isReference(value) ? m : m.slice(0, m.length - value.length) + "•••"));
}

/** Names the variable that takes a secret's place, given a hint such as "TOKEN" and the secret itself. */
type Refer = (hint: string, secret: string) => string;

/**
 * Replaces the secrets a string carries inside it: a password in a URL, a key in a query string and
 * tokens with a known format. Returns null when there are none.
 */
function redactInside(value: string, refer: Refer): { text: string; kind: string } | null {
  if (isPlaceholder(value)) return null;
  let text = value;
  let kind: string | undefined;
  const query = SECRET_QUERY.exec(text);
  if (query && !isReference(query[2]) && !isPlaceholder(query[2])) {
    kind = tokenKind(query[2]) ?? "secret";
    text = text.replace(`${query[1]}=${query[2]}`, () => `${query[1]}=${refer(query[1], query[2])}`);
  }
  for (const [name, pattern] of TOKENS) {
    text = text.replace(new RegExp(pattern, "g"), (token) => {
      kind = name;
      return refer("TOKEN", token);
    });
  }
  const password = urlPassword(text);
  if (password) {
    kind = "password in a connection string";
    text = text.replace(`:${password}@`, () => `:${refer("PASSWORD", password)}@`);
  }
  return kind ? { text, kind } : null;
}

const envName = (...parts: string[]) =>
  parts
    .join("_")
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .replace(/[^A-Za-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .toUpperCase()
    .replace(/^(?=\d)/, "_") || "SECRET";

/* ---------- Packages and images ---------- */

/** npm reference servers their maintainers archived; npm marks every one deprecated. */
const ARCHIVED_NPM = ["aws-kb-retrieval", "brave-search", "everart", "gdrive", "github", "gitlab", "google-maps", "postgres", "puppeteer", "redis", "slack"].map((n) => `@modelcontextprotocol/server-${n}`);
/** Python ones from the same archived list. */
const ARCHIVED_PY = ["mcp-server-sentry", "mcp-server-sqlite"];
const REPLACED_BY: Record<string, string> = {
  "@modelcontextprotocol/server-github": "GitHub runs its own server now, at https://api.githubcopilot.com/mcp/ or as the image ghcr.io/github/github-mcp-server.",
  "@modelcontextprotocol/server-brave-search": "Brave maintains its own replacement.",
  "@modelcontextprotocol/server-slack": "The archive's README names a maintained fork by Zencoder.",
};

const isExact = (version: string) => /^v?\d+\.\d+(?:\.\d+)*(?:[-+.]?[0-9A-Za-z][\w.+-]*)?$/.test(version);

interface Launch {
  via: "npm" | "python";
  runner: string;
  name: string;
  version?: string;
  pinned: boolean;
}

const splitNpm = (spec: string): { name: string; version?: string } => {
  const at = spec.indexOf("@", 1);
  return at === -1 ? { name: spec } : { name: spec.slice(0, at), version: spec.slice(at + 1) };
};

function npmLaunch(args: string[], runner: string): Launch | undefined {
  let spec: string | undefined;
  for (let i = 0; i < args.length && spec === undefined; i++) {
    const arg = args[i];
    if (arg === "-p" || arg === "--package") spec = args[i + 1];
    else if (arg.startsWith("--package=")) spec = arg.slice(10);
    else if (arg === "--registry" || arg === "--loglevel" || arg === "--cache") i++;
    else if (!arg.startsWith("-")) spec = arg;
  }
  if (!spec || /^[./~]|^[A-Za-z]:[\\/]/.test(spec)) return undefined;
  if (/^(?:github:|git\+|git:|https?:)/.test(spec) || /^[\w.-]+\/[\w.-]+(?:#|$)/.test(spec)) {
    return { via: "npm", runner, name: spec.replace(/#.*$/, ""), version: spec.split("#")[1], pinned: /#[0-9a-f]{40}$/.test(spec) };
  }
  const { name, version } = splitNpm(spec);
  return { via: "npm", runner, name, version, pinned: version !== undefined && isExact(version) && version.split(".").length > 2 };
}

const UV_VALUE_FLAGS = new Set(["--with", "--with-editable", "--with-requirements", "-p", "--python", "--index", "--index-url", "-i", "--extra-index-url", "--default-index", "--directory", "--project", "--env-file", "--refresh-package", "--cache-dir", "--pip-args"]);

function pythonLaunch(args: string[], runner: string): Launch | undefined {
  let spec: string | undefined;
  for (let i = 0; i < args.length && spec === undefined; i++) {
    const arg = args[i];
    if (arg === "--from" || arg === "--spec") spec = args[i + 1];
    else if (/^--(?:from|spec)=/.test(arg)) spec = arg.slice(arg.indexOf("=") + 1);
    else if (UV_VALUE_FLAGS.has(arg)) i++;
    else if (!arg.startsWith("-")) spec = arg;
  }
  if (!spec || /^[./~]|^[A-Za-z]:[\\/]/.test(spec)) return undefined;
  if (/^(?:git\+|https?:)/.test(spec)) return { via: "python", runner, name: spec, pinned: /@[0-9a-f]{40}(?:#|$)/.test(spec) };
  const m = /^([A-Za-z0-9._-]+)(?:\[[^\]]*\])?(?:(==|@)(.+)|([<>~!].*))?$/.exec(spec);
  if (!m) return undefined;
  const version = m[3]?.trim() ?? m[4];
  return { via: "python", runner, name: m[1], version, pinned: m[3] !== undefined && isExact(m[3].trim()) };
}

const baseName = (command: string) => (command.split(/[\\/]/).pop() ?? command).replace(/\.(?:exe|cmd|bat|ps1)$/i, "").toLowerCase();

const DOCKER_BOOLEAN = new Set(["--rm", "--init", "--privileged", "--read-only", "--interactive", "--tty", "--detach", "--no-healthcheck", "--publish-all", "--quiet", "--sig-proxy", "--oom-kill-disable", "--disable-content-trust"]);

interface DockerRun {
  image?: string;
  imageIndex: number;
  interactive: boolean;
  detached: boolean;
  flags: { name: string; value: string; index: number }[];
}

/** Splits `docker run` arguments into flags and the image, without needing every flag Docker has. */
function dockerRun(args: string[]): DockerRun | undefined {
  const run = args[0] === "container" && args[1] === "run" ? 2 : args[0] === "run" ? 1 : -1;
  if (run === -1) return undefined;
  const out: DockerRun = { imageIndex: -1, interactive: false, detached: false, flags: [] };
  for (let i = run; i < args.length; i++) {
    const arg = args[i];
    if (!arg.startsWith("-")) {
      out.image = arg;
      out.imageIndex = i;
      break;
    }
    if (arg.startsWith("--")) {
      const eq = arg.indexOf("=");
      const name = eq === -1 ? arg : arg.slice(0, eq);
      if (DOCKER_BOOLEAN.has(name)) {
        const on = eq === -1 || arg.slice(eq + 1) !== "false";
        if (name === "--interactive") out.interactive = on;
        if (name === "--detach") out.detached = on;
        out.flags.push({ name, value: String(on), index: i });
      } else out.flags.push({ name, value: eq === -1 ? (args[++i] ?? "") : arg.slice(eq + 1), index: i });
      continue;
    }
    // Short flags: -i, -it, -d combine; -v, -e, -p, -u, -w, -m, -l, -h, -a, -c take a value.
    const letters = arg.slice(1);
    let j = 0;
    while (j < letters.length && "itdPq".includes(letters[j])) {
      if (letters[j] === "i") out.interactive = true;
      if (letters[j] === "d") out.detached = true;
      j++;
    }
    if (j < letters.length) {
      const rest = letters.slice(j + 1).replace(/^=/, "");
      out.flags.push({ name: `-${letters[j]}`, value: rest || (args[++i] ?? ""), index: i });
    }
  }
  return out;
}

const HOME = /^(?:~|\$HOME|\$\{HOME\}|\$\{env:HOME\}|\$\{userHome\}|%USERPROFILE%|\/root|\/home\/[^/]+|\/Users\/[^/]+|[A-Za-z]:[\\/]Users[\\/][^\\/]+)[\\/]?$/i;
const WHOLE_DISK = /^(?:\/|[A-Za-z]:[\\/]?|\/(?:home|Users|etc|mnt|var)\/?|[A-Za-z]:[\\/]Users[\\/]?)$/i;
const CREDENTIAL_DIR = /(?:^|[\\/])\.(?:ssh|aws|kube|gnupg|azure|docker|config[\\/]gcloud)[\\/]?$/i;

/** Why a folder is too much to hand over, or undefined when it looks like a project folder. */
function broadPath(path: string): string | undefined {
  if (WHOLE_DISK.test(path)) return path === "/" || /^[A-Za-z]:/.test(path) ? "the whole disk" : `all of ${path}`;
  if (HOME.test(path)) return "your whole home folder, including SSH keys, cloud credentials and browser profiles";
  if (CREDENTIAL_DIR.test(path)) return "a folder that holds credentials";
  return undefined;
}

/** The host side of "host:container[:options]", minding a Windows drive letter. */
const volumeSource = (value: string) => /^(?:[A-Za-z]:[\\/][^:]*|[^:]+)/.exec(value)?.[0] ?? value;
const mountSource = (value: string) => /(?:^|,)(?:source|src)=([^,]*)/.exec(value)?.[1];

const isLocalHost = (host: string) => /^(?:localhost|.*\.localhost|127(?:\.\d{1,3}){3}|\[::1\]|0\.0\.0\.0|host\.docker\.internal)$/i.test(host);

const olderThan = (version: string, limit: [number, number, number]) => {
  const parts = version.replace(/^v/, "").split(/[.+-]/).slice(0, 3).map(Number);
  for (let i = 0; i < 3; i++) {
    const n = parts[i] ?? 0;
    if (!Number.isFinite(n)) return false;
    if (n !== limit[i]) return n < limit[i];
  }
  return false;
};

/* ---------- Finding the servers ---------- */

type Style = "mcpServers" | "servers";

function findServers(root: JsonNode): { style: Style; servers: JsonNode & { kind: "object" }; inputs?: JsonNode } | { error: string; line?: number } {
  if (root.kind !== "object") return { error: "An MCP configuration is a JSON object that starts with {.", line: root.line };
  const nested = field(root, "mcp");
  const looksLikeServer = (node: JsonNode) => field(node, "command") !== undefined || field(node, "url") !== undefined;
  for (const [node, style, inputs] of [
    [field(root, "mcpServers"), "mcpServers", undefined],
    [field(root, "servers"), "servers", field(root, "inputs")],
    [field(nested, "servers"), "servers", field(nested, "inputs")],
  ] as const) {
    if (!node) continue;
    if (node.kind !== "object") return { error: `“${style}” should be an object with one entry per server, not a list.`, line: node.line };
    return { style, servers: node, inputs };
  }
  if (looksLikeServer(root)) return { style: "mcpServers", servers: { kind: "object", line: root.line, entries: [{ key: "server", line: root.line, value: root }] } };
  if (root.entries.length > 0 && root.entries.every((entry) => looksLikeServer(entry.value))) return { style: "mcpServers", servers: root };
  return { error: "No servers found. The file needs an “mcpServers” object, or “servers” in VS Code's mcp.json." };
}

/* ---------- The check ---------- */

export const MAX_SERVERS = 60;

export function checkMcpConfig(text: string): McpResult {
  if (text.trim() === "") return { error: "Paste an MCP configuration, such as .mcp.json or .cursor/mcp.json." };
  if (/^\s*\[\s*(?:mcp_servers|mcp\.servers)\b/m.test(text)) return { error: "This is a TOML file, as Codex uses in config.toml. This tool reads JSON only. Check the same servers from the JSON file of another client, or paste them as { \"mcpServers\": { ... } }." };
  if (/^\s*(?:mcpServers|servers|extensions)\s*:/m.test(text)) return { error: "This is YAML. This tool reads JSON only, such as .mcp.json, .cursor/mcp.json or .vscode/mcp.json." };
  let doc;
  try {
    doc = parseJsonc(text);
  } catch (error) {
    if (error instanceof JsonError) return { error: `${error.message}.`, line: error.line };
    throw error;
  }
  const found = findServers(doc.root);
  if ("error" in found) return found;
  const { style, servers: map, inputs } = found;
  const vscode = style === "servers";

  const findings: McpFinding[] = [];
  const servers: McpServer[] = [];
  /** String nodes to replace in the corrected file. */
  const replacements = new Map<JsonNode, string>();
  const variables: string[] = [];
  const usedInputs = new Set<string>();
  const checked = { packages: 0, pinned: 0, remotes: 0, encrypted: 0, secrets: 0 };

  const owner = new Map<string, string>();
  /** One variable per secret: the same secret keeps its name, a different one gets a number. */
  const reference = (wanted: string, secret: string) => {
    let name = wanted;
    for (let n = 2; owner.has(name) && owner.get(name) !== secret; n++) name = `${wanted}_${n}`;
    owner.set(name, secret);
    if (!variables.includes(name)) variables.push(name);
    return vscode ? `\${input:${name.toLowerCase().replace(/_/g, "-")}}` : `\${${name}}`;
  };

  if (!vscode && (doc.commentLine || doc.trailingCommaLine)) {
    findings.push({
      id: "not-strict-json",
      severity: "medium",
      title: doc.commentLine ? "Comments are not allowed in strict JSON" : "There is a comma after the last item",
      detail: "VS Code accepts this in its own mcp.json, but other clients can refuse to load the whole file. Remove it.",
      line: doc.commentLine ?? doc.trailingCommaLine,
    });
  }
  for (const { key, line } of doc.duplicateKeys) {
    findings.push({ id: "duplicate-key", severity: "medium", title: `“${key}” appears twice in the same object`, detail: "Most readers keep the last one without a warning, so the first is ignored.", line });
  }

  for (const { key: name, line, value: server } of map.entries.slice(0, MAX_SERVERS)) {
    const add = (id: string, severity: Severity, title: string, detail: string, at: number = line) => findings.push({ id, severity, title, detail, server: name, line: at });
    if (server.kind !== "object") {
      add("not-an-object", "high", "This server is not an object", "Each server needs an object with a command, or a type and a url.");
      servers.push({ name, line, transport: "unknown", target: "" });
      continue;
    }

    const commandNode = field(server, "command");
    const urlNode = field(server, "url") ?? field(server, "serverUrl");
    const command = stringOf(commandNode);
    const url = stringOf(urlNode);
    const type = stringOf(field(server, "type"));
    const argsNode = field(server, "args");
    const argNodes = argsNode?.kind === "array" ? argsNode.items.filter((n): n is JsonNode & { kind: "string" } => n.kind === "string") : [];

    /* Secrets, wherever they are written. */
    const inServer: Refer = (hint, found) => reference(envName(name, hint), found);
    const secret = (kind: string, where: string, node: JsonNode & { kind: "string" }, replaced: string) => {
      checked.secrets++;
      replacements.set(node, replaced);
      const label = kind === "secret" ? "A secret" : kind === "password in a connection string" ? "A password" : `${/^A[A-Z ]/.test(kind) || kind === "API key" ? "An" : "A"} ${kind}`;
      add("plain-secret", "high", `${label} is written in ${where}`, `Anyone who can read or copy this file has it, and so does every commit it was part of. Use a reference instead, and if the file was ever shared or committed, revoke the old value.`, node.line);
    };
    for (const group of ["env", "headers"] as const) {
      const node = field(server, group);
      if (node?.kind !== "object") continue;
      for (const entry of node.entries) {
        if (entry.value.kind !== "string") continue;
        const value = entry.value.value;
        const header = group === "headers" && /^authorization$/i.test(entry.key);
        const kind = secretIn(entry.key, value);
        if (!kind) continue;
        const variable = header ? envName(name, "TOKEN") : envName(entry.key.replace(/^X-/i, group === "headers" ? `${name}_` : "X_"));
        const scheme = /^(?:Bearer|Basic|Token)\s+/i.exec(value)?.[0] ?? "";
        const inside = kind === "password in a connection string" ? redactInside(value, inServer) : null;
        secret(kind, `${group === "env" ? "env" : "the headers"} as ${entry.key}`, entry.value, inside?.text ?? scheme + reference(variable, value.slice(scheme.length)));
      }
    }
    argNodes.forEach((node, i) => {
      const arg = node.value;
      const pair = /^(--?[\w-]+|[A-Z][A-Z0-9_]*)=([\s\S]+)$/.exec(arg);
      const headerArg = /^([\w-]+):\s*([\s\S]+)$/.exec(arg);
      const before = argNodes[i - 1]?.value ?? "";
      if (pair) {
        // "--api-key=x" or, after docker's -e, "KEY=x".
        const kind = secretIn(pair[1].replace(/^-+/, ""), pair[2]);
        if (kind && kind !== "password in a connection string") {
          secret(kind, "the arguments", node, `${pair[1]}=${reference(envName(pair[1].startsWith("-") ? `${name}_${pair[1]}` : pair[1]), pair[2])}`);
          return;
        }
      }
      if (headerArg && /^(?:--header|-H)$/.test(before)) {
        const kind = secretIn(headerArg[1], headerArg[2]);
        if (kind) {
          const scheme = /^(?:Bearer|Basic|Token)\s+/i.exec(headerArg[2])?.[0] ?? "";
          secret(kind, "the arguments", node, `${headerArg[1]}: ${scheme}${inServer("TOKEN", headerArg[2].slice(scheme.length))}`);
          return;
        }
      }
      const inside = redactInside(arg, inServer);
      if (inside) {
        secret(inside.kind, "the arguments", node, inside.text);
        return;
      }
      const flag = /^--?([\w-]+)$/.exec(before)?.[1];
      if (flag && !arg.startsWith("-") && !/^\w+:\/\//.test(arg) && secretIn(flag, arg)) secret("secret", "the arguments", node, inServer(flag, arg));
    });
    const inUrl = urlNode?.kind === "string" ? redactInside(urlNode.value, inServer) : null;
    if (inUrl && urlNode?.kind === "string") secret(inUrl.kind, "the URL", urlNode, inUrl.text);
    // Anything else a client allows, such as an oauth block with a client secret.
    const others = (node: JsonNode) => {
      if (node.kind === "array") node.items.forEach(others);
      if (node.kind !== "object") return;
      for (const { key, value } of node.entries) {
        if (value.kind !== "string") others(value);
        else if (tokenKind(value.value) || (/(?:secret|password|api[-_]?key|token)$/i.test(key) && value.value.length >= 12)) {
          const kind = secretIn(key, value.value);
          if (kind) secret(kind, `“${key}”`, value, inServer(key, value.value));
        }
      }
    };
    for (const entry of server.entries) {
      if (["command", "args", "env", "headers", "url", "serverUrl", "type"].includes(entry.key)) continue;
      others({ kind: "object", line: entry.line, entries: [entry] });
    }
    /** A string as it may be shown: secrets found above replaced, anything token-like masked. */
    const shown = (node: JsonNode & { kind: "string" }) => mask(replacements.get(node) ?? node.value);

    /* Hidden whitespace: some clients use it as written, so a token with a line break fails. */
    const spaced: { where: string; line: number }[] = [];
    const checkSpace = (where: string, node: JsonNode | undefined) => {
      if (node?.kind === "string" && node.value !== node.value.trim()) spaced.push({ where, line: node.line });
    };
    checkSpace("command", commandNode);
    checkSpace("url", urlNode);
    argNodes.forEach((node, i) => checkSpace(`args[${i}]`, node));
    for (const group of ["env", "headers"] as const) {
      const node = field(server, group);
      if (node?.kind === "object") for (const entry of node.entries) checkSpace(`${group}.${entry.key}`, entry.value);
    }
    if (spaced.length > 0) add("whitespace", "medium", `Space or line break at the edge of ${spaced[0].where}`, "Clients use the value exactly as written, so a token pasted with a trailing line break is refused. Remove it.", spaced[0].line);

    if (!/^[\w-]+$/.test(name)) add("server-name", "low", "The name has spaces or special characters", "Some clients take only letters, numbers, hyphens and underscores. A plain name works in every client.");

    /* VS Code input references. */
    const strings: (JsonNode & { kind: "string" })[] = [];
    const collect = (node: JsonNode) => {
      if (node.kind === "string") strings.push(node);
      if (node.kind === "array") node.items.forEach(collect);
      if (node.kind === "object") node.entries.forEach((entry) => collect(entry.value));
    };
    collect(server);
    for (const node of strings) {
      for (const [, id] of node.value.matchAll(/\$\{input:([^}]+)\}/g)) {
        usedInputs.add(id);
        if (!vscode) add("input-elsewhere", "high", "${input:...} works only in VS Code's own mcp.json", `Other clients pass the text on unchanged. Use \${${envName(id)}} and set that environment variable.`, node.line);
        else if (inputs?.kind !== "array" || !inputs.items.some((item) => stringOf(field(item, "id")) === id)) {
          add("input-missing", "high", `The input “${id}” is not defined`, "Add it to the “inputs” list at the top of the file, with \"type\": \"promptString\" and \"password\": true.", node.line);
        }
      }
    }

    /* What kind of server it is. */
    if (command === undefined && url === undefined) {
      add("no-target", "high", "No command and no url", "A local server needs a command. A remote one needs a type and a url.");
      servers.push({ name, line, transport: "unknown", target: "" });
      continue;
    }
    if (command !== undefined && url !== undefined) add("both", "medium", "Both a command and a url", "A server is either started locally or reached by address. Clients pick one; remove the other.");

    if (url !== undefined && command === undefined) {
      checked.remotes++;
      const urlLine = urlNode?.line ?? line;
      const transport = type === "sse" ? "sse" : type === "ws" ? "ws" : "http";
      servers.push({ name, line, transport, target: urlNode?.kind === "string" ? shown(urlNode) : "" });
      if (type === undefined && !vscode) add("no-type", "medium", "A url with no type", "Some clients read an entry without a type as a local server and skip this one. Add \"type\": \"http\", or \"sse\" for an old endpoint.", urlLine);
      else if (type !== undefined && !["http", "sse", "ws", "streamable-http", "streamableHttp"].includes(type)) add("bad-type", "medium", `“${type}” is not a transport for a url`, "Use \"http\". \"sse\" is for old endpoints.", field(server, "type")?.line);

      if (type === "sse" || (type === undefined && /\/sse\/?(?:\?|$)/.test(url))) {
        add("sse", "low", "Uses the deprecated SSE transport", "MCP replaced HTTP+SSE with Streamable HTTP in March 2025 and now lists it for removal. Ask the provider for the HTTP address, which often ends in /mcp.", urlLine);
      }
      if (isReference(url) && !/^https?:|^wss?:/i.test(url)) checked.encrypted++;
      else {
        let parsed: URL | undefined;
        try {
          parsed = new URL(url.replace(/\$\{[^}]*\}/g, "x"));
        } catch {
          add("bad-url", "high", "The url cannot be read", "It should be a full address, such as https://mcp.example.com/mcp.", urlLine);
        }
        if (parsed) {
          const plain = parsed.protocol === "http:" || parsed.protocol === "ws:";
          if (plain && !isLocalHost(parsed.hostname)) {
            add("http", "high", "The connection is not encrypted", "Anyone on the path can read the token and change what the server tells your assistant. Use https.", urlLine);
          } else checked.encrypted++;
        }
      }
      continue;
    }

    /* Local servers. */
    let program = baseName(command ?? "");
    let args = argNodes.map((n) => n.value);
    let nodes = argNodes;
    // "command": "npx -y pkg" in one string: some clients split it, most fail to start it.
    if (/\s/.test((command ?? "").trim()) && !/[\\/]/.test(command ?? "") && args.length === 0) {
      add("command-with-args", "medium", "The command holds its arguments too", "Most clients look for a program with that whole name and fail to start. Put the program in “command” and each argument in “args”.", commandNode?.line);
      const words = (command ?? "").trim().split(/\s+/);
      program = baseName(words[0]);
      args = words.slice(1);
      nodes = args.map((value) => ({ kind: "string" as const, value, line: commandNode?.line ?? line }));
    }
    // Windows: cmd /c npx ...
    if (program === "cmd" && /^\/c$/i.test(args[0] ?? "")) {
      program = baseName(args[1] ?? "");
      args = args.slice(2);
      nodes = nodes.slice(2);
    }
    servers.push({ name, line, transport: "stdio", target: [program, ...nodes.map(shown)].join(" ") });
    const lineOf = (index: number) => nodes[index]?.line ?? line;

    if (["sh", "bash", "zsh", "powershell", "pwsh"].includes(program)) {
      const script = args.join(" ");
      if (/\b(?:curl|wget|iwr|irm|Invoke-WebRequest|Invoke-RestMethod)\b[\s\S]*\|\s*(?:sudo\s+)?(?:sh|bash|zsh|python3?|node|iex)\b/i.test(script)) {
        add("curl-pipe", "high", "Downloads a script and runs it on every start", "Whatever that address returns today runs as you, with your files and keys. Install a pinned package or image instead.", lineOf(0));
      }
    }

    let launch: Launch | undefined;
    if (program === "npx" || program === "bunx") launch = npmLaunch(args, program);
    else if (program === "npm" && args[0] === "exec") launch = npmLaunch(args.slice(1).filter((a) => a !== "--"), "npm exec");
    else if ((program === "pnpm" || program === "yarn") && args[0] === "dlx") launch = npmLaunch(args.slice(1), `${program} dlx`);
    else if (program === "bun" && args[0] === "x") launch = npmLaunch(args.slice(1), "bun x");
    else if (program === "uvx") launch = pythonLaunch(args, "uvx");
    else if (program === "uv" && args[0] === "tool" && args[1] === "run") launch = pythonLaunch(args.slice(2), "uv tool run");
    else if (program === "pipx" && args[0] === "run") launch = pythonLaunch(args.slice(1), "pipx run");

    if (launch) {
      checked.packages++;
      const at = Math.max(0, args.findIndex((arg) => arg.includes(launch.name)));
      if (launch.pinned) checked.pinned++;
      else {
        const example = launch.via === "npm" ? `${launch.name}@1.2.3` : launch.runner === "pipx run" ? `--spec ${launch.name}==1.2.3` : `${launch.name}@1.2.3`;
        const what = launch.version === undefined ? "has no version" : launch.version === "latest" || launch.version === "next" ? `follows “${launch.version}”` : "is not one exact version";
        const label = mask(launch.name);
        const git = /[:/]/.test(launch.name) && !launch.name.startsWith("@");
        add("unpinned", "medium", `${label} ${what}`, git ? "The code can change between two starts. Point it at a full commit hash." : `${launch.runner} can fetch a newer release on a later start, so a hijacked release would reach this machine without any change here. Write the exact version you reviewed, like ${example}.`, lineOf(at));
      }
      if (ARCHIVED_NPM.includes(launch.name) || ARCHIVED_PY.includes(launch.name)) {
        add("archived", "high", `${launch.name} is archived`, `Its maintainers stopped fixing it, security problems included. ${REPLACED_BY[launch.name] ?? "Look for a server run by the product's own vendor."}`, lineOf(at));
      }
      if (launch.name === "mcp-remote" && launch.version && launch.pinned && olderThan(launch.version, [0, 1, 16])) {
        add("mcp-remote", "high", `mcp-remote ${launch.version} lets a hostile server run commands here`, "CVE-2025-6514 affects versions 0.0.5 to 0.1.15 and is fixed in 0.1.16. Move to a current version.", lineOf(at));
      }
      if (launch.name === "mcp-remote") {
        const target = args.find((arg) => /^http:\/\//i.test(arg));
        const host = target ? /^http:\/\/(\[[^\]]+\]|[^/:?#]+)/i.exec(target)?.[1] : undefined;
        if (target && host && !isLocalHost(host)) add("http", "high", "The connection is not encrypted", "mcp-remote passes your sign-in over plain http here. Use the https address.", lineOf(args.indexOf(target)));
      }
    }

    if (program === "docker" || program === "podman") {
      const run = dockerRun(args);
      if (run) {
        const flag = (...names: string[]) => run.flags.filter((f) => names.includes(f.name));
        const privileged = flag("--privileged").find((f) => f.value === "true") ?? flag("--cap-add").find((f) => /^(?:ALL|SYS_ADMIN|CAP_SYS_ADMIN)$/i.test(f.value));
        if (privileged) add("privileged", "high", "The container has near-root access to this machine", "--privileged and --cap-add ALL or SYS_ADMIN undo the isolation that makes a container worth using. Remove the flag.", lineOf(privileged.index));
        const network = flag("--network", "--net").find((f) => f.value === "host");
        if (network) add("host-network", "medium", "The container shares this machine's network", "It can reach every service on localhost, including databases and admin pages that expect only you. Drop --network host, and use --network none if the server needs no internet.", lineOf(network.index));
        for (const f of [...flag("-v", "--volume"), ...flag("--mount")]) {
          const source = f.name === "--mount" ? mountSource(f.value) : volumeSource(f.value);
          if (!source) continue;
          if (/docker\.sock$/.test(source)) {
            add("docker-socket", "high", "The container can control Docker", "With the Docker socket it can start a new container that mounts the whole disk. That is the same as root on this machine.", lineOf(f.index));
            continue;
          }
          const why = broadPath(source);
          if (why) add("broad-path", "high", `The container can read ${why}`, `Mount only the project folder it works on, and add :ro if it only reads.`, lineOf(f.index));
        }
        if (run.detached) add("docker-detached", "high", "The container runs in the background (-d)", "A stdio server talks over standard input and output, so it must stay in the foreground. Remove -d.");
        else if (!run.interactive && run.image) add("docker-no-stdin", "high", "docker run has no -i", "Without it the container gets no input, so the server starts and never answers. Add -i.");
        if (run.image) {
          checked.packages++;
          const last = run.image.split("/").pop() ?? "";
          const tag = run.image.includes("@sha256:") ? "digest" : last.includes(":") ? last.slice(last.indexOf(":") + 1) : undefined;
          if (tag === undefined || tag === "latest") {
            add("unpinned", "medium", `${run.image} ${tag ? "follows “latest”" : "has no tag, so it means “latest”"}`, "Docker reuses a local copy until something pulls again, so two people can run different code. Use a version tag, or a digest (@sha256:...) to freeze every dependency too.", lineOf(run.imageIndex));
          } else checked.pinned++;
        }
      }
    } else {
      args.forEach((arg, i) => {
        const why = broadPath(arg.replace(/^--?[\w-]+=/, ""));
        if (why) add("broad-path", "high", `The server is given ${why}`, "Give it one project folder. A well-behaved server stays inside it, and a container is what enforces it.", lineOf(i));
      });
    }
  }

  if (map.entries.length === 0) return { error: "The configuration is valid but lists no servers.", line: map.line };
  if (map.entries.length > MAX_SERVERS) findings.push({ id: "too-many", severity: "low", title: `Only the first ${MAX_SERVERS} servers were checked`, detail: "Split the file to check the rest." });

  const order: Record<Severity, number> = { high: 0, medium: 1, low: 2 };
  findings.sort((a, b) => order[a.severity] - order[b.severity] || (a.line ?? 0) - (b.line ?? 0));

  const has = (...list: string[]) => findings.some((f) => list.includes(f.id));
  const passed: string[] = [];
  if (!has("plain-secret")) passed.push("No secrets written in plain text that this check recognises");
  if (checked.packages > 0 && checked.pinned === checked.packages) passed.push("Every package and image names a version");
  if (checked.remotes > 0 && checked.encrypted === checked.remotes) passed.push("Remote connections are encrypted");
  if (!has("broad-path", "docker-socket", "privileged")) passed.push("No server is given the whole disk or home folder");

  let fixed: McpReport["fixed"] = null;
  if (replacements.size > 0) {
    const value = toValue(doc.root, (node) => replacements.get(node) ?? node.value) as Record<string, unknown>;
    if (vscode && variables.length > 0) {
      const holder = (field(doc.root, "servers") ? value : value.mcp) as Record<string, unknown>;
      const existing = Array.isArray(holder.inputs) ? (holder.inputs as unknown[]) : [];
      const known = new Set(existing.map((item) => (item as { id?: string })?.id));
      holder.inputs = [
        ...existing,
        ...variables
          .map((name) => ({ type: "promptString", id: name.toLowerCase().replace(/_/g, "-"), description: name.toLowerCase().replace(/_/g, " "), password: true }))
          .filter((item) => !known.has(item.id)),
      ];
    }
    fixed = { json: JSON.stringify(value, null, 2), variables, style: vscode ? "input" : "env" };
  }

  return { servers, findings, passed, fixed };
}
