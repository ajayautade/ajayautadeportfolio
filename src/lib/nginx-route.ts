/**
 * Follows one request through an nginx configuration: which server block takes it, which location wins
 * and why, and where it ends up. The rules are nginx's own; what depends on the disk (try_files) is told
 * as what nginx looks for, in order.
 */
import { child, childrenNamed, inherited, isRegex, levelWith, listensOf, locationOf, parseNginx, toRegExp, walk, type Dir } from "./nginx-parse";
import { passOf, proxyTarget } from "./nginx";

export interface Step {
  title: string;
  detail?: string;
  line?: number;
}

export type OutcomeKind = "proxy" | "file" | "redirect" | "answer" | "none";

export interface Route {
  /** The request as nginx reads it. */
  request: string;
  steps: Step[];
  outcome: { kind: OutcomeKind; text: string; line?: number };
  /** Things in the way that this reader does not work out. */
  notes: string[];
}

interface State {
  scheme: string;
  host: string;
  port: number;
  /** The path as asked for, still encoded, and the decoded one nginx compares. */
  original: string;
  uri: string;
  args: string;
  rewritten: boolean;
  vars: Map<string, string>;
  steps: Step[];
  notes: string[];
  server: Dir;
}

const nameOf = (loc: Dir) => `location ${loc.args.join(" ")}`;

/** The path as nginx compares it: decoded, with //, /./ and /../ taken out. Null when it leaves the root. */
export function normalisePath(path: string): string | null {
  let decoded: string;
  try {
    decoded = decodeURIComponent(path);
  } catch {
    decoded = path;
  }
  const out: string[] = [];
  const parts = decoded.split("/").slice(1);
  parts.forEach((part, i) => {
    const last = i === parts.length - 1;
    if (part === "..") {
      if (out.length === 0) out.push("\0");
      else out.pop();
      if (last) out.push("");
    } else if (part === "." || (part === "" && !last)) {
      if (last) out.push("");
    } else out.push(part);
  });
  if (out.includes("\0")) return null;
  return `/${out.join("/")}`;
}

/** Which server_name fits a host, and how well: nginx prefers exact, then *.x, then x.*, then regex. */
function nameRank(server: Dir, host: string, order: number): { rank: number; name: string } | null {
  let best: { rank: number; name: string } | null = null;
  for (const raw of childrenNamed(server, "server_name").flatMap((d) => d.args)) {
    const name = raw.toLowerCase();
    let rank = -1;
    if (name === host) rank = 4e6;
    else if (name.startsWith("*.") && host.endsWith(name.slice(1))) rank = 3e6 + name.length;
    else if (name.startsWith(".") && (host === name.slice(1) || host.endsWith(name))) rank = (host === name.slice(1) ? 4e6 : 3e6) + (host === name.slice(1) ? 0 : name.length + 1);
    else if (name.endsWith(".*") && host.startsWith(name.slice(0, -1))) rank = 2e6 + name.length;
    else if (raw.startsWith("~") && toRegExp(raw.slice(1), true)?.test(host)) rank = 1e6 - order;
    if (rank >= 0 && (!best || rank > best.rank)) best = { rank, name: raw };
  }
  return best;
}

function pickServer(servers: Dir[], host: string, port: number): { server: Dir; why: string } | null {
  const here = servers.filter((s) => listensOf(s).some((l) => l.port === port));
  if (here.length === 0) return null;
  let best: { server: Dir; rank: number; name: string } | null = null;
  here.forEach((server, i) => {
    const match = nameRank(server, host, i);
    if (match && (!best || match.rank > best.rank)) best = { server, ...match };
  });
  // The compiler cannot see the assignment inside forEach
  const found = best as { server: Dir; rank: number; name: string } | null;
  if (found) return { server: found.server, why: `Its server_name ${found.name} fits ${host}.` };
  const marked = here.find((s) => listensOf(s).some((l) => l.port === port && l.isDefault));
  const only = here.length === 1 ? "It is the only server on" : "No server_name fits, and it is the first server on";
  return marked ? { server: marked, why: `No server_name fits ${host}, and this one is the default_server for port ${port}.` } : { server: here[0], why: `${only} port ${port}, so it takes every host name.` };
}

interface Match {
  loc: Dir;
  why: string;
  captures?: RegExpExecArray;
  /** Found by = or a regex, which ends the search. */
  final: boolean;
}

/** nginx's search: exact first, then the longest prefix, then the regexes in the order they are written. */
function findLocation(block: Dir, uri: string, notes: string[]): Match | null {
  const locs = childrenNamed(block, "location")
    .filter((d) => d.children)
    .map((dir) => ({ dir, ...locationOf(dir) }));
  const exact = locs.find((l) => l.modifier === "=" && l.path === uri);
  if (exact) return { loc: exact.dir, why: "It matches the path exactly (=), so nginx stops looking.", final: true };

  const prefix = locs.filter((l) => (l.modifier === "" || l.modifier === "^~") && uri.startsWith(l.path)).sort((a, b) => b.path.length - a.path.length)[0];
  let current: Match | null = null;
  if (prefix) {
    current = { loc: prefix.dir, why: prefix.path === "/" ? "/ fits every path, and nothing more precise does." : `${prefix.path} is the longest prefix that fits.`, final: false };
    const inner = findLocation(prefix.dir, uri, notes);
    if (inner?.final) return inner;
    if (inner) current = inner;
    if (prefix.modifier === "^~") return { ...current, why: `${prefix.path} is the longest prefix that fits, and ^~ skips the regex locations.` };
  }
  for (const l of locs) {
    if (!isRegex(l.modifier)) continue;
    const re = toRegExp(l.path, l.modifier === "~*");
    if (!re) {
      notes.push(`The regex on line ${l.dir.line} uses something this page cannot read, so it was skipped.`);
      continue;
    }
    const captures = re.exec(uri);
    if (!captures) continue;
    const inner = findLocation(l.dir, uri, notes);
    if (inner) return { ...inner, final: true };
    return { loc: l.dir, why: `Its regex matches${prefix && prefix.path !== "/" ? `, and a regex beats the prefix ${prefix.path} (line ${prefix.dir.line})` : ", and a regex beats a plain prefix"}.`, captures, final: true };
  }
  return current;
}

function fill(value: string, state: State): string {
  return value.replace(/\$\{(\w+)\}|\$(\w+)/g, (whole, a?: string, b?: string) => {
    const name = a ?? b!;
    const known = state.vars.get(name);
    if (known !== undefined) return known;
    switch (name) {
      case "host":
      case "http_host":
        return name === "http_host" && ![80, 443].includes(state.port) ? `${state.host}:${state.port}` : state.host;
      case "server_name":
        return child(state.server, "server_name")?.args[0] ?? "";
      case "scheme":
        return state.scheme;
      case "server_port":
        return String(state.port);
      case "request_uri":
        return state.original + (state.args ? `?${state.args}` : "");
      case "uri":
      case "document_uri":
        return state.uri;
      case "args":
      case "query_string":
        return state.args;
      case "is_args":
        return state.args ? "?" : "";
    }
    if (/^arg_/.test(name)) return new URLSearchParams(state.args).get(name.slice(4)) ?? "";
    return whole;
  });
}

const known = (value: string) => !/\$\w|\$\{/.test(value);

function setCaptures(state: State, m: RegExpExecArray | null | undefined) {
  if (!m) return;
  for (let i = 1; i <= 9; i++) state.vars.set(String(i), m[i] ?? "");
  for (const [name, value] of Object.entries(m.groups ?? {})) state.vars.set(name, value ?? "");
}

/** Whether an if applies: null when it depends on something the request does not show. */
function condition(dir: Dir, state: State): boolean | null {
  const words = dir.args.join(" ").replace(/^\(\s*/, "").replace(/\s*\)$/, "");
  const m = /^(\$\{?\w+\}?)(?:\s*(=|!=|!?~\*?)\s*([\s\S]+))?$/.exec(words);
  if (!m) return null;
  const left = fill(m[1], state);
  if (!known(left)) return null;
  if (!m[2]) return left !== "" && left !== "0";
  const right = m[3].replace(/^(["'])([\s\S]*)\1$/, "$2");
  if (m[2] === "=" || m[2] === "!=") return (left === right) === (m[2] === "=");
  const re = toRegExp(right, m[2].endsWith("*"));
  if (!re) return null;
  const found = re.exec(left);
  if (!m[2].startsWith("!")) setCaptures(state, found);
  return (found !== null) !== m[2].startsWith("!");
}

type Rules = { end: Route["outcome"] } | { again: boolean } | null;

const REASONS: Record<string, string> = { "200": "OK", "204": "No Content", "301": "Moved Permanently", "302": "Found", "307": "Temporary Redirect", "308": "Permanent Redirect", "400": "Bad Request", "403": "Forbidden", "404": "Not Found", "405": "Not Allowed", "410": "Gone", "421": "Misdirected Request", "426": "Upgrade Required", "444": "connection closed without an answer", "500": "Internal Server Error", "502": "Bad Gateway", "503": "Service Unavailable" };
const status = (code: string) => `${code}${REASONS[code] ? ` ${REASONS[code]}` : ""}`;

/** return, rewrite, set and if, in the order they are written. `again` asks for a new location search. */
function runRules(block: Dir, state: State): Rules {
  let changed = false;
  for (const dir of block.children ?? []) {
    if (dir.name === "set" && dir.args.length >= 2) state.vars.set(dir.args[0].replace(/^\$/, ""), fill(dir.args[1], state));
    else if (dir.name === "break") return null;
    else if (dir.name === "return") {
      const [code = "", target] = dir.args;
      const where = target ?? (/^\d{3}$/.test(code) ? undefined : code);
      const number = target === undefined && where !== undefined ? "302" : code;
      if (/^30[12378]$/.test(number) && where) return { end: { kind: "redirect", text: `${number} redirect to ${fill(where, state)}`, line: dir.line } };
      return { end: { kind: "answer", text: `Answers ${status(number)}${where ? ` with "${fill(where, state)}"` : ""}`, line: dir.line } };
    } else if (dir.name === "rewrite") {
      const re = toRegExp(dir.args[0] ?? "", false);
      if (!re) {
        state.notes.push(`The rewrite on line ${dir.line} uses something this page cannot read, so it was skipped.`);
        continue;
      }
      const found = re.exec(state.uri);
      if (!found) continue;
      setCaptures(state, found);
      const flag = dir.args[2];
      const to = fill(dir.args[1] ?? "", state);
      if (flag === "redirect" || flag === "permanent" || /^(https?:\/\/|\$scheme)/.test(dir.args[1] ?? "")) {
        const keep = to.endsWith("?") ? to.slice(0, -1) : to + (state.args ? `${to.includes("?") ? "&" : "?"}${state.args}` : "");
        return { end: { kind: "redirect", text: `${flag === "permanent" ? "301" : "302"} redirect to ${keep}`, line: dir.line } };
      }
      const [path, query] = to.split(/\?([\s\S]*)/);
      if (query !== undefined) state.args = to.endsWith("?") ? query.replace(/\?$/, "") : [query, state.args].filter(Boolean).join("&");
      state.steps.push({ title: `rewrite turns the path into ${path}`, line: dir.line });
      state.uri = path;
      state.rewritten = true;
      changed = true;
      if (flag === "break") return null;
      if (flag === "last") return { again: true };
    } else if (dir.name === "if" && dir.children) {
      const applies = condition(dir, state);
      if (applies === null) state.notes.push(`The if on line ${dir.line} depends on something the address does not show. This result is for when it does not apply.`);
      else if (applies) {
        const result = runRules(dir, state);
        if (result && "end" in result) {
          state.steps.push({ title: `if ${dir.args.join(" ")} applies`, line: dir.line });
          return result;
        }
        if (result?.again) return result;
      }
    }
  }
  return changed ? { again: true } : null;
}

const encode = (path: string) => encodeURI(path).replace(/\?/g, "%3F").replace(/#/g, "%23");

/** The address nginx asks the app for. */
function proxied(pass: Dir, loc: Dir, state: State): string {
  const value = pass.args[0] ?? "";
  const query = state.args ? `?${state.args}` : "";
  const path = state.rewritten ? encode(state.uri) : state.original;
  if (/\$/.test(value)) {
    const full = fill(value, state);
    const target = proxyTarget(full);
    return target && target.uri === null ? `${full}${path}${query}` : full;
  }
  const target = proxyTarget(value);
  if (!target || target.uri === null) return `${value}${path}${query}`;
  const base = value.slice(0, value.length - target.uri.length);
  const { path: prefix, modifier } = locationOf(loc);
  // After rewrite ... break the changed path is sent as it is, and the path in proxy_pass is not used
  if (isRegex(modifier) || modifier === "@" || state.rewritten) return `${base}${encode(state.uri)}${query}`;
  return `${base}${target.uri}${encode(state.uri.slice(prefix.length))}${query}`;
}

function filePath(loc: Dir | undefined, state: State, uri: string): string {
  const alias = child(loc, "alias");
  if (alias && loc) {
    const { path, modifier } = locationOf(loc);
    const base = fill(alias.args[0] ?? "", state);
    return isRegex(modifier) ? base : base + uri.slice(path.length);
  }
  const root = child(levelWith(loc ?? state.server, "root"), "root");
  return `${root ? fill(root.args[0] ?? "", state).replace(/\/+$/, "") : "/etc/nginx/html"}${uri}`;
}

function locate(state: State, dirs: Dir[], hops: number): Route["outcome"] {
  if (hops > 10) return { kind: "answer", text: "Answers 500 Internal Server Error: the rules keep sending the request round in a circle" };
  const match = findLocation(state.server, state.uri, state.notes);

  // A request for /api where only location /api/ passes on to an app
  const slashed = childrenNamed(state.server, "location").find((l) => passOf(l) && ["", "^~"].includes(locationOf(l).modifier) && locationOf(l).path === `${state.uri}/`);
  if (slashed && !(match?.final && locationOf(match.loc).modifier === "="))
    return { kind: "redirect", text: `301 redirect to ${encode(state.uri)}/${state.args ? `?${state.args}` : ""}, because ${nameOf(slashed)} ends with a slash`, line: slashed.line };

  if (!match) {
    if (!levelWith(state.server, "root")) return { kind: "answer", text: "No location here fits, and the server has no root, so nginx looks in its built-in html folder and most likely answers 404", line: state.server.line };
    state.steps.push({ title: "No location fits", detail: "The settings of the server block itself apply." });
    return content(undefined, state, dirs, hops);
  }
  setCaptures(state, match.captures);
  state.steps.push({ title: nameOf(match.loc), detail: match.why, line: match.loc.line });
  return inLocation(match.loc, state, dirs, hops);
}

function inLocation(loc: Dir, state: State, dirs: Dir[], hops: number): Route["outcome"] {
  if (child(loc, "internal") && hops === 0) return { kind: "answer", text: "Answers 404 Not Found: this location is internal, for nginx's own redirects only", line: child(loc, "internal").line };
  const rules = runRules(loc, state);
  if (rules && "end" in rules) return rules.end;
  if (rules?.again) return locate(state, dirs, hops + 1);

  const access = inheritedAccess(loc);
  if (access.length && access[0].name === "deny" && access[0].args[0] === "all") return { kind: "answer", text: "Answers 403 Forbidden", line: access[0].line };
  if (access.length) state.notes.push(`Only some addresses get in: see the allow and deny lines from line ${access[0].line}.`);
  const auth = child(levelWith(loc, "auth_basic"), "auth_basic");
  if (auth && auth.args[0] !== "off") state.notes.push(`The visitor has to log in first (auth_basic, line ${auth.line}).`);
  if (levelWith(loc, "auth_request")) state.notes.push("Another service is asked first whether the visitor may in (auth_request).");
  return content(loc, state, dirs, hops);
}

function inheritedAccess(loc: Dir): Dir[] {
  for (let b: Dir | undefined = loc; b; b = b.parent) {
    const own = (b.children ?? []).filter((d) => d.name === "allow" || d.name === "deny");
    if (own.length) return own;
  }
  return [];
}

function content(loc: Dir | undefined, state: State, dirs: Dir[], hops: number): Route["outcome"] {
  const tries = child(loc ?? state.server, "try_files");
  if (tries && tries.args.length > 1) {
    const files = tries.args.slice(0, -1).map((a) => filePath(loc, state, fill(a, state)));
    const last = tries.args[tries.args.length - 1];
    const fallback = fill(last, state);
    state.steps.push({ title: `try_files looks for ${files.join(", then ")}`, detail: `The first one that exists is sent. The rest of this is for when none does.`, line: tries.line });
    if (last.startsWith("=")) return { kind: "answer", text: `Answers ${status(last.slice(1))} if none of these files exist`, line: tries.line };
    if (last.startsWith("@")) {
      const target = childrenNamed(state.server, "location").find((l) => l.args[0] === last);
      if (!target) return { kind: "answer", text: `Answers 500 Internal Server Error: there is no location ${last}`, line: tries.line };
      state.steps.push({ title: nameOf(target), detail: "The last word of try_files names it.", line: target.line });
      return inLocation(target, state, dirs, hops + 1);
    }
    const [path, query] = fallback.split(/\?([\s\S]*)/);
    if (query !== undefined) state.args = query;
    const same = path === state.uri;
    state.uri = path;
    state.rewritten = true;
    state.steps.push({ title: `None of them exists: nginx starts over with ${fallback}`, line: tries.line });
    // The same path again would find the same location for ever, unless the file is there after all
    if (same || hops > 8) return { kind: "file", text: `Sends the file ${filePath(loc, state, path)}`, line: tries.line };
    const next = findLocation(state.server, path, []);
    if (next && next.loc === loc && !passOf(loc)) return { kind: "file", text: `Sends the file ${filePath(loc, state, path)}`, line: tries.line };
    return locate(state, dirs, hops + 1);
  }

  const pass = passOf(loc) ?? (loc?.children ?? []).filter((d) => d.name === "limit_except").map(passOf).find(Boolean);
  if (pass && loc) {
    if (pass.name === "proxy_pass") {
      const to = proxied(pass, loc, state);
      const host = proxyTarget(pass.args[0] ?? "")?.host;
      const group = dirs.find((d) => d.name === "upstream" && d.args[0] === host);
      const members = childrenNamed(group, "server").map((d) => d.args[0]);
      if (group) state.steps.push({ title: `upstream ${host}`, detail: members.length ? `${members.length > 1 ? "One of " : "Its server is "}${members.join(", ")}.` : "It has no servers.", line: group.line });
      if (!known(to)) state.notes.push("The part with a $ depends on more than the address.");
      return { kind: "proxy", text: `Asks the app for ${to}`, line: pass.line };
    }
    const script = pass.name === "fastcgi_pass" ? ` to run ${filePath(loc, state, state.uri)}` : "";
    return { kind: "proxy", text: `Passes it to ${pass.args[0]}${script}`, line: pass.line };
  }
  if (child(loc, "stub_status")) return { kind: "answer", text: "Shows the nginx status page", line: child(loc, "stub_status").line };
  const other = loc?.children?.find((d) => /_by_lua|^js_content$|^echo/.test(d.name));
  if (other) return { kind: "answer", text: `Is answered by ${other.name}`, line: other.line };

  const file = filePath(loc, state, state.uri);
  const rootLine = (child(loc, "alias") ?? child(levelWith(loc ?? state.server, "root"), "root"))?.line;
  if (rootLine === undefined) state.notes.push("No root is set for this path, so nginx looks in its built-in html folder. The exact folder depends on how it was installed.");
  if (state.uri.endsWith("/")) {
    const names = inherited(loc ?? state.server, "index").flatMap((d) => d.args);
    const files = (names.length ? names : ["index.html"]).map((n) => (n.startsWith("/") ? n : file + n));
    const listing = child(levelWith(loc ?? state.server, "autoindex"), "autoindex")?.args[0] === "on";
    return { kind: "file", text: `Sends ${files.join(", or ")}, or ${listing ? "a list of the folder" : "403 Forbidden"} if there is none`, line: rootLine };
  }
  return { kind: "file", text: `Sends the file ${file}, or 404 if it does not exist`, line: rootLine };
}

/** Reads what people type: a full address, a host with a path, or a path alone. */
export function readRequest(input: string, servers: Dir[]): { scheme: string; host: string; port: number; path: string; args: string } | { error: string } {
  const text = input.trim();
  if (text === "") return { error: "Type an address or a path, such as /api/users." };
  if (/\s/.test(text)) return { error: "An address has no spaces in it." };
  const m = /^(?:(https?):\/\/)?([^/?#]*)([^?#]*)(?:\?([^#]*))?/i.exec(text)!;
  const [, scheme, authority, rawPath, args = ""] = m;
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(text) && !scheme) return { error: "Only http and https requests reach nginx here." };
  const path = rawPath || "/";
  // A path alone goes to the server that does the most, on its own port
  const busiest = [...servers].sort((a, b) => childrenNamed(b, "location").length - childrenNamed(a, "location").length)[0];
  const listens = busiest ? listensOf(busiest) : [];
  if (authority === "") {
    const listen = listens.find((l) => l.ssl) ?? listens.find((l) => l.port !== null) ?? { port: 80, ssl: false };
    const name = childrenNamed(busiest, "server_name").flatMap((d) => d.args).find((n) => /^[\w.-]+$/.test(n) && n !== "_" && !n.startsWith("."));
    return { scheme: listen.ssl ? "https" : "http", host: (name ?? "localhost").toLowerCase(), port: listen.port ?? 80, path, args };
  }
  const at = /^(?:[^@]*@)?(\[[^\]]*\]|[^:]*)(?::(\d{1,5}))?$/.exec(authority);
  if (!at || at[1] === "") return { error: `${authority} is not a host name.` };
  const guess = scheme?.toLowerCase() ?? (servers.some((s) => listensOf(s).some((l) => l.port === 80)) || at[2] ? "http" : "https");
  return { scheme: guess, host: at[1].toLowerCase(), port: at[2] ? Number(at[2]) : guess === "https" ? 443 : 80, path, args };
}

export function traceRequest(text: string, input: string): Route | { error: string } {
  const parsed = parseNginx(text);
  if ("error" in parsed) return { error: "Correct the configuration first: it cannot be read to the end." };
  const dirs: Dir[] = [];
  walk(parsed.dirs, (d) => dirs.push(d));
  let servers = dirs.filter((d) => d.name === "server" && d.children);
  if (servers.length === 0) {
    const loose = parsed.dirs.filter((d) => d.name === "location" && d.children);
    if (loose.length === 0) return { error: "There is no server block here to send a request to." };
    // Locations pasted without their server: treat them as one
    servers = [{ name: "server", args: [], line: 1, start: 0, end: text.length, spans: [], children: parsed.dirs }];
    for (const d of parsed.dirs) d.parent = servers[0];
  }
  const request = readRequest(input, servers);
  if ("error" in request) return request;
  const { scheme, host, port, path, args } = request;
  const shown = `${scheme}://${host}${port === (scheme === "https" ? 443 : 80) ? "" : `:${port}`}${path}${args ? `?${args}` : ""}`;

  const picked = pickServer(servers, host, port);
  if (!picked) {
    const ports = [...new Set(servers.flatMap((s) => listensOf(s).map((l) => l.port)).filter((p) => p !== null))].sort((a, b) => a - b);
    return { request: shown, steps: [], outcome: { kind: "none", text: `Nothing here listens on port ${port}${ports.length ? `, only on ${ports.join(" and ")}` : ""}` }, notes: [] };
  }
  const uri = normalisePath(path);
  if (uri === null) return { request: shown, steps: [], outcome: { kind: "answer", text: "Answers 400 Bad Request: the path climbs above the root" }, notes: [] };

  const names = childrenNamed(picked.server, "server_name").flatMap((d) => d.args);
  const state: State = { scheme, host, port, original: path, uri, args, rewritten: false, vars: new Map(), steps: [], notes: [], server: picked.server };
  if (picked.server.args.length > 0 || picked.server.end > 0) state.steps.push({ title: names.length ? `server ${names[0]}` : "server", detail: picked.why, line: picked.server.line });
  const tls = listensOf(picked.server).find((l) => l.port === port)?.ssl;
  if (tls !== undefined && scheme === "https" && !tls && picked.server.spans.length + picked.server.args.length > 0) state.notes.push(`Port ${port} has no ssl on its listen line, so an https request fails before any of this.`);

  const rules = runRules(picked.server, state);
  const outcome = rules && "end" in rules ? rules.end : locate(state, dirs, 0);
  const includes = [...childrenNamed(picked.server, "include"), ...(picked.server.children ?? []).filter((d) => d.children).flatMap((d) => childrenNamed(d, "include"))].filter((d) => !/params|mime|fastcgi|options-ssl|ssl/.test(d.args[0] ?? ""));
  if (includes.length && !parsed.dump) state.notes.push(`This page cannot see into ${includes[0].args[0]} (line ${includes[0].line}). Paste the output of nginx -T to include it.`);
  return { request: shown, steps: state.steps, outcome, notes: [...new Set(state.notes)] };
}

/** Paths worth trying for this configuration: one for each plain location, the most precise ones first. */
export function suggestPaths(text: string, limit = 4): string[] {
  const parsed = parseNginx(text);
  if ("error" in parsed) return [];
  const paths = new Set<string>();
  walk(parsed.dirs, (d) => {
    if (d.name !== "location" || !d.children) return;
    const { modifier, path } = locationOf(d);
    if (modifier === "=") paths.add(path);
    else if ((modifier === "" || modifier === "^~") && /^\/[\w./-]*$/.test(path)) paths.add(path === "/" ? "/about" : `${path.replace(/\/$/, "")}/test`);
    else if (/\.php/.test(path.replace(/\\/g, ""))) paths.add("/index.php");
  });
  return [...paths].sort((a, b) => b.length - a.length).slice(0, limit);
}
