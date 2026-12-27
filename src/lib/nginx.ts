/**
 * Checks an nginx configuration for the mistakes that stop it from starting, send requests to the wrong
 * place or leave something open. It reads the text only: it does not run nginx, open included files or
 * know which modules are built in.
 */
import {
  BLOCKS,
  child,
  childrenNamed,
  enclosing,
  inherited,
  isRegex,
  KNOWN,
  levelWith,
  listensOf,
  locationOf,
  parseNginx,
  walk,
  type Dir,
  type Parsed,
  type Slip,
} from "./nginx-parse";

export type Severity = "high" | "medium" | "low";

export interface Finding {
  id: string;
  severity: Severity;
  line?: number;
  title: string;
  detail: string;
}

export interface NginxResult extends Parsed {
  findings: Finding[];
  passed: string[];
  servers: number;
  locations: number;
}

/** A finding with the directives it is about, which the fixes use. */
export interface Issue extends Omit<Finding, "line"> {
  dirs: Dir[];
  slip?: Slip;
  line?: number;
}

const SECURITY_HEADERS = /^(strict-transport-security|x-frame-options|x-content-type-options|content-security-policy|referrer-policy|permissions-policy)$/i;
const PASSES = ["proxy_pass", "fastcgi_pass", "uwsgi_pass", "scgi_pass", "grpc_pass", "memcached_pass"];

export const passOf = (block: Dir | undefined) => block?.children?.find((d) => PASSES.includes(d.name));

/** The parts of a proxy_pass address: where it goes, and the path after it, if there is one. */
export function proxyTarget(value: string): { scheme: string; host: string; port: string; uri: string | null } | null {
  const unix = /^(https?):\/\/(unix:[^:]+)(?::(.*))?$/i.exec(value);
  if (unix) return { scheme: unix[1].toLowerCase(), host: unix[2], port: "", uri: unix[3] ?? null };
  const m = /^(https?):\/\/(\[[^\]]*\]|[^/:?#]+)(?::([^/?#]*))?([/?#].*)?$/i.exec(value);
  return m ? { scheme: m[1].toLowerCase(), host: m[2], port: m[3] ?? "", uri: m[4] ?? null } : null;
}

const hasVariable = (text: string) => /\$[{\w]/.test(text);

/** Includes the reader cannot see into, from this block outwards. */
const includesNear = (block: Dir | undefined, pattern: RegExp) => {
  for (let b = block; b; b = b.parent) if (childrenNamed(b, "include").some((d) => pattern.test(d.args[0] ?? ""))) return true;
  return false;
};

/** Edit distance with swapped neighbours counted once, for names this close: 1 for short ones, 2 for long. */
function near(a: string, b: string): boolean {
  const limit = Math.min(a.length, b.length) >= 12 ? 2 : 1;
  if (Math.abs(a.length - b.length) > limit) return false;
  const row = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0));
  for (let i = 0; i <= a.length; i++)
    for (let j = 0; j <= b.length; j++) {
      if (i === 0 || j === 0) row[i][j] = i + j;
      else {
        row[i][j] = Math.min(row[i - 1][j] + 1, row[i][j - 1] + 1, row[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
        if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) row[i][j] = Math.min(row[i][j], row[i - 2][j - 2] + 1);
      }
    }
  return row[a.length][b.length] <= limit;
}

const guesses = new Map<string, string | null>();

/** The directive a misspelled name was meant to be. Remembered, because the fixes ask again for every step. */
export function closestDirective(name: string): string | null {
  const before = guesses.get(name);
  if (before !== undefined) return before;
  if (guesses.size > 5000) guesses.clear();
  const guess = guessDirective(name);
  guesses.set(name, guess);
  return guess;
}

function guessDirective(name: string): string | null {
  if (name.endsWith(":") && KNOWN.has(name.slice(0, -1))) return name.slice(0, -1);
  if (KNOWN.has(name) || name.length < 4 || !/^[a-z0-9_-]+$/i.test(name)) return null;
  const plain = name.toLowerCase().replace(/-/g, "_");
  if (KNOWN.has(plain)) return plain;
  // A different digit is another directive (http2, http3), not a slip
  return [...KNOWN].find((known) => known.replace(/\D/g, "") === plain.replace(/\D/g, "") && near(plain, known)) ?? null;
}

/** Where the directives that people most often put in the wrong block are allowed. */
const PLACES: Record<string, string[]> = {
  server: ["http", "upstream", "stream", "mail"],
  location: ["server", "location"],
  upstream: ["http", "stream"],
  proxy_pass: ["location", "if", "limit_except", "server"],
  fastcgi_pass: ["location", "if"],
  try_files: ["server", "location"],
  alias: ["location"],
  listen: ["server"],
  server_name: ["server"],
  worker_connections: ["events"],
  limit_req_zone: ["http"],
  limit_conn_zone: ["http", "stream"],
  proxy_cache_path: ["http"],
  log_format: ["http", "stream"],
  map: ["http", "stream"],
  return: ["server", "location", "if"],
  root: ["http", "server", "location", "if"],
  index: ["http", "server", "location"],
  ssl_certificate: ["http", "server", "stream", "mail"],
  add_header: ["http", "server", "location", "if"],
  client_max_body_size: ["http", "server", "location"],
  worker_processes: [],
  events: [],
  http: [],
  user: [],
};

/** Directives nginx takes once per block. */
const ONCE = new Set(["root", "alias", "client_max_body_size", "proxy_pass", "fastcgi_pass", "keepalive_timeout", "proxy_read_timeout", "proxy_http_version", "server_tokens", "sendfile", "gzip", "try_files", "ssl_ciphers", "worker_connections", "worker_processes", "autoindex", "default_type"]);

const join = (items: string[]) => (items.length < 2 ? (items[0] ?? "") : `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`);
/** "line 6", "lines 6 and 7". */
const lines = (dirs: Dir[]) => {
  const all = [...new Set(dirs.map((d) => String(d.line)))];
  return `line${all.length > 1 ? "s" : ""} ${join(all)}`;
};
const alsoAt = (dirs: Dir[]) => (dirs.length > 1 ? ` The same goes for ${lines(dirs.slice(1))}.` : "");
const named = (dir: Dir) => `location ${dir.args.join(" ")}`;

/** What a location serves by itself: files, or nothing because it answers or passes on every request. */
const servesFiles = (loc: Dir) => !passOf(loc) && !loc.children?.some((d) => ["return", "stub_status", "deny", "empty_gif", "internal", "rewrite", "proxy_pass", "include", "api"].includes(d.name) || /_by_lua|^js_|^echo/.test(d.name));

export function issuesIn(parsed: Parsed): Issue[] {
  const issues: Issue[] = [];
  const add = (severity: Severity, id: string, dirs: Dir | Dir[], title: string, detail: string) => issues.push({ id, severity, dirs: Array.isArray(dirs) ? dirs : [dirs], title, detail });

  const all: Dir[] = [];
  walk(parsed.dirs, (d) => all.push(d));
  const servers = all.filter((d) => d.name === "server" && d.children);
  const locations = all.filter((d) => d.name === "location" && d.children);
  const upstreams = all.filter((d) => d.name === "upstream" && d.children);
  const http = parsed.dirs.find((d) => d.name === "http" && d.children);
  const main = http ?? parsed.dirs.find((d) => d.name === "events");

  /* What stops nginx from starting */

  for (const slip of parsed.slips) {
    if (slip.kind === "semicolon")
      issues.push({ id: "semicolon", severity: "high", dirs: slip.dir ? [slip.dir] : [], slip, line: slip.line, title: `No semicolon after ${slip.dir?.name ?? "this line"}`, detail: `Every directive ends with a semicolon. Without it nginx reads the next line as part of this one and refuses to start, often with an error about a later line.` });
    else if (slip.kind === "stray")
      issues.push({ id: "stray-semicolon", severity: "high", dirs: [], slip, line: slip.line, title: "A semicolon with nothing in front of it", detail: `nginx stops with unexpected ";". A block ends with } alone, without a semicolon.` });
    else
      issues.push({ id: "regex-brace", severity: "high", dirs: [], slip, line: slip.line, title: "A regex with { } needs quotes", detail: "Without quotes, nginx takes the { in the pattern as the start of the block. Put the whole pattern in double quotes." });
  }

  for (const dir of all) {
    const guess = closestDirective(dir.name);
    if (guess) add("high", "unknown", dir, `There is no ${dir.name} directive`, `nginx stops with unknown directive "${dir.name}". Did you mean ${guess}?`);
  }

  for (const dir of all) {
    const places = PLACES[dir.name];
    const parent = dir.parent?.name ? dir.parent : undefined;
    if (!places) continue;
    const wrong = parent ? !places.includes(parent.name) || (dir.name === "proxy_pass" && parent.name === "server") || (dir.name === "server" && parent.name === "upstream" && dir.children) : main && !parsed.dump && places.length > 0;
    // Inside a block of another module (rtmp, for one) other rules apply
    if (!wrong || (parent && (!BLOCKS.has(parent.name) || /^(stream|mail|limit_except)$/.test(parent.name)))) continue;
    const where = parent ? `inside ${parent.name}` : "outside every block";
    const allowed = dir.name === "proxy_pass" ? ["location"] : places.filter((p) => p !== "stream" && p !== "mail" && p !== "limit_except" && p !== "upstream");
    add("high", "wrong-place", dir, `${dir.name} is not allowed ${where}`, `nginx stops with "${dir.name}" directive is not allowed here. ${allowed.length ? `It belongs in ${join(allowed).replace(" and ", " or ")}.` : "It belongs at the top level of nginx.conf, outside every block."}${dir.name === "server" && parent?.name === "server" ? " If these are two sites, the first one is missing its closing }." : ""}`);
  }

  if (http && !parsed.dirs.some((d) => d.name === "events") && !parsed.dirs.some((d) => d.name === "include"))
    add("high", "no-events", http, "The events block is missing", `A complete nginx.conf needs an events block, even an empty one: nginx stops with no "events" section in configuration.`);

  for (const block of [undefined, ...all.filter((d) => d.children)]) {
    const seen = new Map<string, Dir>();
    for (const dir of block ? block.children! : parsed.dirs) {
      if (!ONCE.has(dir.name)) continue;
      const first = seen.get(dir.name);
      if (first && !parsed.dump) add("high", "duplicate", dir, `${dir.name} is set twice in the same block`, `It is already set on line ${first.line}. nginx stops with "${dir.name}" directive is duplicate. Keep one of them.`);
      else seen.set(dir.name, dir);
    }
  }

  for (const server of [...servers, ...locations]) {
    const seen = new Map<string, Dir>();
    for (const loc of childrenNamed(server, "location")) {
      const { modifier, path } = locationOf(loc);
      // ^~ /x and /x are the same prefix to nginx
      const key = `${modifier === "^~" ? "" : modifier} ${path}`;
      const first = seen.get(key);
      if (first) add("high", "duplicate-location", loc, `${named(loc)} is there twice`, `The first one is on line ${first.line}. nginx stops with duplicate location "${path}". Merge the two blocks.`);
      else seen.set(key, loc);
    }
  }

  const upstreamNames = new Map<string, Dir>();
  for (const up of upstreams) {
    const name = up.args[0] ?? "";
    if (upstreamNames.has(name)) add("high", "duplicate", up, `Two upstreams are called ${name}`, `The first one is on line ${upstreamNames.get(name)!.line}. nginx stops with duplicate upstream "${name}".`);
    else upstreamNames.set(name, up);
    if (!childrenNamed(up, "server").length && !childrenNamed(up, "include").length)
      add("high", "empty-upstream", up, `Upstream ${name} has no servers`, `nginx stops with no servers are inside upstream. Add at least one line such as server app:3000;`);
  }

  const defaults = new Map<string, Dir>();
  const names = new Map<string, Dir>();
  for (const server of servers) {
    for (const listen of listensOf(server)) {
      if (listen.isDefault && listen.dir) {
        const first = defaults.get(listen.key);
        if (first) add("high", "duplicate-default", listen.dir, "Two servers are the default for the same port", `The other one is on line ${first.line}. nginx stops with a duplicate default server. Take default_server off one of them.`);
        else defaults.set(listen.key, listen.dir);
      }
      for (const dir of childrenNamed(server, "server_name"))
        for (const name of dir.args) {
          const key = `${listen.key} ${name.toLowerCase()}`;
          const first = names.get(key);
          if (first && enclosing(first, "server") !== server) {
            if (name !== "_" && name !== "" && !issues.some((x) => x.id === "name-conflict" && x.dirs[0] === dir)) add("medium", "name-conflict", dir, `${name} belongs to two servers`, `The server with line ${first.line} has the same name and port, so nginx warns about a conflicting server name and never uses this one.`);
          } else if (!first) names.set(key, dir);
        }
    }
  }

  /* Locations */

  for (const loc of locations) {
    const { modifier, path } = locationOf(loc);
    if (modifier === "" || modifier === "^~" || modifier === "=") {
      if (/\*/.test(path)) add("high", "glob", loc, `${named(loc)} never matches`, `Without ~ the path is compared letter by letter, so * is a literal star. ${/^\/[\w./-]*\/\*$/.test(path) ? `Write location ${path.slice(0, -1)}, which already covers everything below it.` : "Use a prefix such as /images/, or a regex such as ~ \\.php$."}`);
      else if (modifier !== "=" && path !== "" && !path.startsWith("/") && !hasVariable(path)) add("high", "no-slash-location", loc, `${named(loc)} never matches`, `Every request path starts with a slash. ${/[\\^$|()]/.test(path) ? "If this is a regex, put ~ in front of it." : `Write location /${path}.`}`);
    }
    if (isRegex(modifier)) {
      const dot = /(^|[^\\[.*+?)\]])\.(php|html?|js|css|png|jpe?g|gif|svg|ico|json|xml|txt|py|cgi)\$?$/.exec(path);
      if (dot) add("low", "regex-dot", loc, `The dot in ${path} matches any character`, `A plain dot in a regex stands for any character, so /my${dot[2]} matches too. Write \\.${dot[2]}$.`);
    }
  }

  /* proxy_pass */

  for (const pass of all.filter((d) => d.name === "proxy_pass" || d.name === "grpc_pass")) {
    const value = pass.args[0] ?? "";
    if (pass.name === "grpc_pass") continue;
    const loc = enclosing(pass, "location");
    const { modifier, path } = loc ? locationOf(loc) : { modifier: "" as const, path: "" };
    if (!/^https?:\/\//i.test(value)) {
      if (!hasVariable(value.slice(0, 2))) add("high", "proxy-scheme", pass, "proxy_pass needs http:// or https://", `nginx stops with invalid URL prefix. Write proxy_pass http://${value.replace(/^\/+/, "")};`);
      continue;
    }
    const target = proxyTarget(value);
    if (!target) continue;
    const variables = hasVariable(value);
    const direct = pass.parent === loc;

    if (target.uri !== null && !variables && loc && (isRegex(modifier) || modifier === "@" || !direct)) {
      const why = !direct ? `inside ${pass.parent?.name}` : modifier === "@" ? "in a named location" : "in a regex location";
      add("high", "proxy-uri", pass, `proxy_pass cannot have a path ${why}`, `nginx cannot tell which part of the request ${target.uri} replaces, and stops with "proxy_pass" cannot have URI part. End the address after the host and port. ${target.uri === "/" ? "The request path is then passed on unchanged." : "To change the path, put a rewrite ... break; above it."}`);
    } else if (target.uri !== null && !variables && loc && direct && modifier !== "=") {
      if (target.uri.endsWith("/") && !path.endsWith("/"))
        add("medium", "proxy-slash", pass, `Requests reach the app with a double slash`, `nginx replaces ${path} with ${target.uri}, so ${path}/users becomes ${target.uri}/users. Many apps answer 404 to that. Write location ${path}/ so that both end with a slash.`);
      else if (path.endsWith("/") && path !== "/" && !target.uri.endsWith("/") && !/[?=]/.test(target.uri))
        add("medium", "proxy-join", pass, `The slash between ${target.uri} and the rest gets lost`, `nginx replaces ${path} with ${target.uri}, so ${path}users becomes ${target.uri}users. End the address with a slash too: ${value}/`);
    }

    if (variables && target.uri !== null && target.uri !== "" && !hasVariable(target.uri))
      add("medium", "proxy-variable-path", pass, "Every request goes to the same path", `With a variable in proxy_pass, nginx sends exactly what is written, so every request asks the app for ${target.uri}. Leave the path out to pass the request on as it came, or add $request_uri.`);

    if (hasVariable(target.host) && !levelWith(pass.parent, "resolver") && !includesNear(pass.parent, /resolv/i)) {
      const name = /^\$\{?(\w+)\}?$/.exec(target.host)?.[1];
      const value = name && [...all].reverse().find((d) => d.name === "set" && d.args[0] === `$${name}`)?.args[1];
      const host = value ? (proxyTarget(value)?.host ?? value.split(":")[0]) : null;
      const known = host && !hasVariable(host) && (upstreamNames.has(host) || /^[\d.]+$/.test(host) || host.startsWith("[") || host.startsWith("unix"));
      if (value && !known) add("medium", "resolver", pass, "A variable in proxy_pass needs a resolver", `nginx then looks the name up while it runs, and without a resolver it answers 502 with no resolver defined to resolve ${host ?? "the host"}. In Docker, add resolver 127.0.0.11 valid=30s;`);
    }

    const group = upstreamNames.get(target.host);
    if (group && target.port !== "" && !variables)
      add("high", "upstream-port", pass, `Upstream ${target.host} cannot take a port here`, `The ports are in the upstream block on line ${group.line}. nginx stops with upstream "${target.host}" may not have port ${target.port}. Write ${target.scheme}://${target.host}${target.uri ?? ""}.`);
  }

  /* Headers sent to the app */

  const noHost: Dir[] = [];
  const noVisitor: Dir[] = [];
  const missing = new Set<string>();
  for (const pass of all.filter((d) => d.name === "proxy_pass")) {
    const target = proxyTarget(pass.args[0] ?? "");
    // A public site picks its page by the Host header: there $host would break it
    const own = target && (upstreamNames.has(target.host) || !target.host.includes(".") || /^[\d.]+$/.test(target.host) || target.host.startsWith("unix:"));
    if (!own || includesNear(pass.parent, /prox|header|snippets|params|\.d\/|\*/i)) continue;
    const set = new Set(inherited(pass.parent, "proxy_set_header").map((d) => (d.args[0] ?? "").toLowerCase()));
    if (!set.has("host")) noHost.push(pass);
    else {
      const lacks = [...(set.has("x-forwarded-for") || set.has("x-real-ip") ? [] : ["X-Forwarded-For"]), ...(set.has("x-forwarded-proto") || set.has("x-forwarded-scheme") || set.has("x-scheme") ? [] : ["X-Forwarded-Proto"])];
      if (lacks.length) noVisitor.push(pass);
      for (const h of lacks) missing.add(h);
    }
  }
  if (noHost.length)
    add("medium", "proxy-headers", noHost, "The app does not learn which host name the visitor used", `By default nginx sends the name from proxy_pass as Host, so links, redirects and cookies built by the app point to the wrong place. Set Host, X-Forwarded-For and X-Forwarded-Proto with proxy_set_header.${alsoAt(noHost)}`);
  if (noVisitor.length)
    add("low", "proxy-headers", noVisitor, `The app is not told the visitor's ${join([...missing].sort().map((h) => (h === "X-Forwarded-For" ? "address" : "scheme (http or https)")))}`, `${missing.has("X-Forwarded-For") ? "Its logs then show nginx as every visitor. " : ""}${missing.has("X-Forwarded-Proto") ? "It believes every request came over plain http, which gives redirect loops when it insists on https. " : ""}Set ${join([...missing].sort())} with proxy_set_header.${alsoAt(noVisitor)}`);

  for (const [name, effect] of [
    ["add_header", "visitors no longer get"],
    ["proxy_set_header", "the app no longer gets"],
  ] as const) {
    if (all.some((d) => d.name === "add_header_inherit") && name === "add_header") continue;
    for (const block of [...servers, ...all.filter((d) => d.children && (d.name === "location" || d.name === "if"))]) {
      const own = childrenNamed(block, name);
      if (!own.length || childrenNamed(block, "include").length) continue;
      const lost = lostHeaders(block, name);
      if (lost.length)
        add("medium", name === "add_header" ? "header-lost" : "proxy-header-lost", own[0], `${name} here switches off the ones further out`, `nginx takes these from one level only. Because this ${block.name} sets its own, ${effect} ${join([...new Set(lost.map((d) => d.args[0]))])} from ${lines(lost)}. Repeat them here.`);
    }
  }

  const plain = all.filter((d) => d.name === "add_header" && SECURITY_HEADERS.test(d.args[0] ?? "") && d.args[d.args.length - 1] !== "always");
  if (plain.length) add("low", "header-always", plain, `${join([...new Set(plain.map((d) => d.args[0]))])} ${new Set(plain.map((d) => d.args[0])).size === 1 ? "is" : "are"} missing on error pages`, `Without always, nginx adds a header only to successful and redirect answers, not to a 404 or 500. Put always at the end.${alsoAt(plain)}`);

  for (const block of all.filter((d) => d.children)) {
    const cors = childrenNamed(block, "add_header");
    const origin = cors.find((d) => /^access-control-allow-origin$/i.test(d.args[0] ?? "") && d.args[1] === "*");
    if (origin && cors.some((d) => /^access-control-allow-credentials$/i.test(d.args[0] ?? "") && /true/i.test(d.args[1] ?? "")))
      add("medium", "cors", origin, "Browsers refuse * together with credentials", "With Access-Control-Allow-Credentials set to true, Access-Control-Allow-Origin has to name one origin. Pick the allowed ones with a map on $http_origin and send that variable.");
  }

  const secret = all.find((d) => (d.name === "proxy_set_header" || d.name === "fastcgi_param") && /^(authorization|x-api-key|api-key|x-auth-token)$/i.test(d.args[0] ?? "") && /[\w+/=-]{12,}/.test((d.args[1] ?? "").replace(/\$\{?\w+\}?/g, "").replace(/^(Bearer|Basic)\s+/i, "")));
  if (secret) add("medium", "secret", secret, "A credential is written in the file", "Anyone who can read this file, or the repository it is in, has it. Move the line to a separate file with tight permissions and include that.");

  /* WebSocket */

  for (const pass of all.filter((d) => d.name === "proxy_pass")) {
    const loc = enclosing(pass, "location");
    if (!loc || pass.parent !== loc) continue;
    const headers = inherited(loc, "proxy_set_header");
    const upgrade = headers.some((d) => /^upgrade$/i.test(d.args[0] ?? "") && (d.args[1] ?? "") !== "");
    const connection = headers.some((d) => /^connection$/i.test(d.args[0] ?? "") && (d.args[1] ?? "") !== "");
    const { path } = locationOf(loc);
    const lacks = [...(upgrade ? [] : ["proxy_set_header Upgrade $http_upgrade;"]), ...(connection ? [] : ['proxy_set_header Connection "upgrade";']), ...(child(levelWith(loc, "proxy_http_version"), "proxy_http_version")?.args[0] === "1.1" ? [] : ["proxy_http_version 1.1;"])];
    if (includesNear(loc, /./) && !upgrade) continue;
    if (upgrade && lacks.length)
      add(connection ? "medium" : "high", "websocket", pass, connection ? "WebSockets need HTTP/1.1 to the app" : "WebSocket connections will not open", connection ? "Before 1.29.7, nginx speaks HTTP/1.0 to the app, which has no upgrade, so the connection never opens. Add proxy_http_version 1.1;" : `Upgrade is passed on, but not the rest: add ${join(lacks)}${lacks.some((l) => l.includes("version")) ? " The version line is needed before nginx 1.29.7, which made 1.1 the default." : ""}`);
    else if (!upgrade && /(^|\/)(ws|wss|websockets?|socket\.io|sockjs|cable|_next\/webpack-hmr|hub)(\/|$)/i.test(path.replace(/\\/g, "")))
      add("medium", "websocket", pass, `${named(loc)} looks like a WebSocket, and nginx does not pass the upgrade on`, `The browser's connection then fails or falls back to polling. Add ${join(lacks)}`);
  }

  for (const up of upstreams) {
    if (!child(up, "keepalive")) continue;
    const users = all.filter((d) => d.name === "proxy_pass" && proxyTarget(d.args[0] ?? "")?.host === up.args[0]);
    const slow = users.filter((d) => {
      const connection = inherited(d.parent, "proxy_set_header").find((h) => /^connection$/i.test(h.args[0] ?? ""));
      const upgrades = inherited(d.parent, "proxy_set_header").some((h) => /^upgrade$/i.test(h.args[0] ?? ""));
      return !upgrades && !includesNear(d.parent, /prox|header|snippets|params/i) && (child(levelWith(d.parent, "proxy_http_version"), "proxy_http_version")?.args[0] !== "1.1" || connection?.args[1] !== "");
    });
    if (slow.length) add("low", "keepalive", slow, `keepalive in upstream ${up.args[0]} has no effect on its own`, `Before 1.29.7, nginx speaks HTTP/1.0 to the app and closes each connection. Add proxy_http_version 1.1; and proxy_set_header Connection ""; next to proxy_pass.`);
  }

  /* Files on disk */

  for (const alias of all.filter((d) => d.name === "alias")) {
    const loc = enclosing(alias, "location");
    if (!loc) continue;
    const { modifier, path } = locationOf(loc);
    const to = alias.args[0] ?? "";
    if (isRegex(modifier)) {
      if (!/\$/.test(to)) add("high", "alias-regex", alias, "alias in a regex location needs a captured part", `Every match opens ${to} itself, not the file asked for. Put the end of the path in brackets and use it: location ~ ^/files/(.*)$ with alias ${to.replace(/\/?$/, "/")}$1;`);
    } else if (modifier !== "=") {
      if (!path.endsWith("/") && to.endsWith("/"))
        add("high", "alias-traversal", loc, "Visitors can read files outside the folder", `${path}../ also starts with ${path}, so a request for ${path}../secret.txt opens ${to}../secret.txt, one folder up. End the location with a slash: location ${modifier ? `${modifier} ` : ""}${path}/`);
      else if (path.endsWith("/") && path !== "/" && !to.endsWith("/") && !hasVariable(to))
        add("high", "alias-slash", alias, "alias needs a slash at the end here", `nginx puts the rest of the path right behind it, so ${path}app.css opens ${to}app.css. Write alias ${to}/;`);
    }
  }

  for (const loc of locations) {
    const own = child(loc, "root");
    const { modifier, path } = locationOf(loc);
    const folder = path.replace(/\/+$/, "");
    if (own && modifier !== "=" && !isRegex(modifier) && folder.length > 1 && (own.args[0] ?? "").replace(/\/+$/, "").endsWith(folder))
      add("medium", "root-double", own, `${folder} ends up in the path twice`, `root adds the whole request path, so ${folder}/app.css opens ${(own.args[0] ?? "").replace(/\/+$/, "")}${folder}/app.css. Use alias ${(own.args[0] ?? "").replace(/\/*$/, "/")}; if the files are in that folder.`);
  }

  for (const server of servers) {
    if (levelWith(server, "root") || includesNear(server, /./)) continue;
    const locs = childrenNamed(server, "location");
    const withRoot = locs.filter((l) => child(l, "root") && locationOf(l).modifier !== "=");
    const without = locs.filter((l) => l.children && !child(l, "root") && !child(l, "alias") && servesFiles(l) && !childrenNamed(l, "location").length && (locationOf(l).modifier !== "@"));
    if (withRoot.length && without.length)
      add("medium", "no-root", without, `${named(without[0])} has no root, so its files are not found`, `The root on line ${child(withRoot[0], "root")!.line} counts only inside its own location. Elsewhere nginx looks in its built-in html folder and answers 404. Move root up into the server block.${alsoAt(without)}`);
  }

  if (http && !parsed.dirs.some((d) => d.name === "types") && !child(http, "types")) {
    const includes = all.filter((d) => d.name === "include");
    const files = servers.some((s) => levelWith(s, "root") || childrenNamed(s, "location").some((l) => child(l, "root") || child(l, "alias")));
    if (files && !includes.some((d) => /mime/.test(d.args[0] ?? "")) && !(includes.some((d) => d.parent === http) && servers.length === 0))
      add("medium", "mime", http, "Browsers will refuse the stylesheets and scripts", "Without mime.types, nginx knows only html, gif and jpg. It sends everything else as text/plain, and browsers do not apply a stylesheet of that type. Add include /etc/nginx/mime.types; to the http block.");
  }

  const listing = all.filter((d) => d.name === "autoindex" && d.args[0] === "on");
  if (listing.length) add("medium", "autoindex", listing, "Anyone can browse the folder", `autoindex on shows a list of every file when there is no index page. Turn it off unless this is a public download folder.${alsoAt(listing)}`);

  // ~ /\.  and its longer forms: a slash followed by a literal dot
  const dotRule = locations.some((l) => isRegex(locationOf(l).modifier) && /\/\)?(\\\.|\[\.\])/.test(locationOf(l).path));
  const sites = servers.filter((s) => !includesNear(s, /./) && !childrenNamed(s, "return").length && ["root"].some((n) => child(s, n) || childrenNamed(s, "location").some((l) => child(l, n) && locationOf(l).modifier !== "=")));
  if (sites.length && !dotRule) add("low", "dotfiles", sites[0], "Hidden files are served too", "If a .git folder or a .env file ends up in the web folder, anyone can download it. Refuse names that start with a dot, except /.well-known/, which certificates need.");

  /* PHP */

  for (const pass of all.filter((d) => d.name === "fastcgi_pass")) {
    const loc = pass.parent;
    const includes = [loc, loc?.parent].flatMap((b) => childrenNamed(b, "include")).map((d) => d.args[0] ?? "");
    const params = inherited(loc, "fastcgi_param").map((d) => d.args[0]);
    const onlyParams = includes.length > 0 && includes.every((f) => /(^|\/)fastcgi_params$/.test(f));
    if (!params.includes("SCRIPT_FILENAME") && (onlyParams || includes.length === 0))
      add("high", "php-script", pass, "PHP is not told which file to run", `${onlyParams ? "fastcgi_params does not hold SCRIPT_FILENAME, unlike fastcgi.conf. " : ""}The page stays blank or says File not found, with Primary script unknown in the log. Add fastcgi_param SCRIPT_FILENAME $document_root$fastcgi_script_name;`);
    const safe = child(loc, "try_files") || includes.some((f) => /fastcgi-php/.test(f)) || childrenNamed(loc, "if").some((d) => /-f/.test(d.args.join(" ")));
    if (loc?.name === "location" && !safe && /php/.test(locationOf(loc).path) && isRegex(locationOf(loc).modifier))
      add("low", "php-missing", loc, "PHP is asked to run files that do not exist", "A request for /uploads/photo.jpg/x.php can make PHP run the uploaded file, depending on its cgi.fix_pathinfo setting. Add try_files $uri =404; above fastcgi_pass.");
  }

  /* HTTPS */

  for (const server of servers) {
    const listens = listensOf(server);
    const cert = levelWith(server, "ssl_certificate") || levelWith(server, "acme_certificate");
    const sslOn = childrenNamed(server, "ssl").find((d) => d.args[0] === "on");
    if (sslOn) add("high", "ssl-on", sslOn, "ssl on no longer exists", "It was removed in nginx 1.25.1, which stops with unknown directive \"ssl\". Put ssl on the listen line instead: listen 443 ssl;");
    for (const listen of listens) {
      if (listen.port === 443 && !listen.ssl && !listen.quic && !sslOn && listen.dir)
        add("high", "no-ssl", listen.dir, "Port 443 answers in plain http", "Without ssl on the listen line, nginx does not speak TLS on this port. Browsers show ERR_SSL_PROTOCOL_ERROR. Write listen 443 ssl;");
    }
    const secure = listens.find((l) => l.ssl && l.dir);
    if (secure && !cert && !includesNear(server, /./) && child(server, "ssl_reject_handshake")?.args[0] !== "on")
      add("high", "no-cert", secure.dir!, "HTTPS is on, but there is no certificate", `nginx stops with no "ssl_certificate" is defined, or every connection fails. Add ssl_certificate with the full chain, and ssl_certificate_key.`);
    if (cert && child(server, "ssl_certificate") && !levelWith(server, "ssl_certificate_key") && !includesNear(server, /./))
      add("high", "no-key", child(server, "ssl_certificate"), "The certificate has no private key", `nginx stops with no "ssl_certificate_key" is defined. Add it next to ssl_certificate.`);

    const always = childrenNamed(server, "return").find((d) => /^30[1278]$/.test(d.args[0] ?? "") || /^https?:/.test(d.args[0] ?? ""));
    if (always) {
      const to = /^https:\/\/([^/$]+|\$\{?\w+\}?)/i.exec(always.args[always.args.length - 1] ?? "")?.[1]?.replace(/[{}]/g, "").toLowerCase();
      const own = childrenNamed(server, "server_name").flatMap((d) => d.args.map((a) => a.toLowerCase()));
      const answersTls = listens.some((l) => l.ssl || l.port === 443);
      const same = to !== undefined && (["$host", "$http_host"].includes(to) || own.includes(to) || (to === "$server_name" && own.length === 1));
      if (answersTls && same) add("high", "redirect-loop", always, "HTTPS visitors are redirected to the same address forever", `This server also answers on port 443, so the redirect sends people back to itself: ERR_TOO_MANY_REDIRECTS. Give port 80 a server block of its own with only this return.`);
    }
  }

  const old = all.filter((d) => d.name === "ssl_protocols" && d.args.some((a) => /^(SSLv2|SSLv3|TLSv1|TLSv1\.1)$/.test(a)));
  for (const dir of old) add("high", "old-tls", dir, `${join(dir.args.filter((a) => /^(SSLv2|SSLv3|TLSv1|TLSv1\.1)$/.test(a)))} ${dir.args.filter((a) => /^(SSLv2|SSLv3|TLSv1|TLSv1\.1)$/.test(a)).length === 1 ? "is" : "are"} no longer safe`, "Browsers stopped using these versions years ago, and security scans fail on them. Keep TLSv1.2 and TLSv1.3.");

  const http2 = all.filter((d) => d.name === "listen" && d.args.includes("http2"));
  if (http2.length) add("low", "http2", http2, "http2 on the listen line is deprecated", `Since nginx 1.25.1 it is a directive of its own: listen 443 ssl; and http2 on; in the server block.${alsoAt(http2)}`);

  const secureServers = servers.filter((s) => listensOf(s).some((l) => l.ssl));
  const ownIncludes = parsed.dirs.concat(http?.children ?? []).some((d) => d.name === "include" && /\*|conf\.d|sites/.test(d.args[0] ?? ""));
  if (secureServers.length && !ownIncludes) {
    if (!servers.some((s) => listensOf(s).some((l) => l.port === 80)))
      add("low", "no-redirect", secureServers[0], "Nothing sends http visitors to https", "No server here listens on port 80, so an address typed without https:// does not reach the site. Add a server on port 80 that returns 301 https://$host$request_uri.");
    else {
      const both = secureServers.find((s) => listensOf(s).some((l) => l.port === 80 && !l.ssl) && !childrenNamed(s, "if").some((d) => /scheme|https/.test(d.args.join(" "))) && !childrenNamed(s, "return").length);
      if (both) add("low", "no-redirect", both, "The site is also served over plain http", "This server answers on port 80 and 443 with the same pages. Give port 80 its own server block that returns 301 https://$host$request_uri.");
    }
  }

  /* Redirects, if, limits */

  for (const dir of all) {
    const value = dir.name === "return" ? dir.args[dir.args.length - 1] : dir.name === "rewrite" ? dir.args[1] : undefined;
    if (value && /^(https?:\/\/|\/)/i.test(value) && /\$\{?(uri|document_uri)\b/.test(value) && (dir.name === "return" || /^https?:/i.test(value)))
      add("medium", "uri-redirect", dir, "$uri in a redirect lets others add headers", "nginx puts the decoded path in the answer, so a request with %0d%0a in it can start a new header line, such as a cookie. Use $request_uri, which stays encoded and already has the query string.");
  }

  for (const cond of all.filter((d) => d.name === "if" && d.children && enclosing(d.parent, "location"))) {
    const other = cond.children!.filter((d) => !["return", "rewrite", "set", "break", "access_log", "proxy_pass", "fastcgi_pass", "include"].includes(d.name));
    if (other.length) add("medium", "if", cond, `${other[0].name} inside if can switch off the rest of the location`, "An if in a location works like a location of its own: when it matches, settings such as try_files or proxy_pass outside it may not apply. Only return, rewrite ... last and set are safe. Use a map, or a separate location.");
  }

  for (const cond of all.filter((d) => d.name === "if" && /!-[ef]/.test(d.args.join(" ")) && d.children?.some((c) => c.name === "rewrite")))
    add("low", "if-file", cond, "try_files does this in one line", "if (!-e $request_filename) with a rewrite checks the disk and then starts over. try_files $uri $uri/ /index.php?$args; does the same without the traps of if.");

  const passes = all.filter((d) => PASSES.includes(d.name));
  if (passes.length && !all.some((d) => d.name === "client_max_body_size"))
    add("low", "body-size", passes[0], "Uploads over 1 MB get a 413 error", `That is the limit until client_max_body_size says otherwise, and the app never sees the request.${http ? "" : " Leave this if your nginx.conf already sets it."}`);

  if (http && !all.some((d) => d.name === "server_tokens") && !childrenNamed(http, "include").some((d) => !/mime|conf\.d|sites-enabled|modules/.test(d.args[0] ?? "")))
    add("low", "tokens", http, "Error pages show the nginx version", "It tells people which known problems to try. Add server_tokens off; to the http block.");

  return issues;
}

/** The header lines of the next level out that a block's own ones replace. */
export function lostHeaders(block: Dir, name: "add_header" | "proxy_set_header"): Dir[] {
  const own = new Set(childrenNamed(block, name).map((d) => (d.args[0] ?? "").toLowerCase()));
  return inherited(block.parent, name).filter((d) => !own.has((d.args[0] ?? "").toLowerCase()));
}

const RANK: Record<Severity, number> = { high: 0, medium: 1, low: 2 };

export function checkNginx(text: string): NginxResult | { error: string; line?: number } {
  if (text.trim() === "") return { error: "Paste an nginx configuration to check it." };
  const parsed = parseNginx(text);
  const all: Dir[] = [];
  if (!("error" in parsed)) walk(parsed.dirs, (d) => all.push(d));
  // JSON, YAML and prose can hold braces too: say so before complaining about one of them
  const familiar = /^[ \t]*(server|location|upstream|http|events|listen|server_name|proxy_pass|proxy_set_header|root|include|worker_processes|user|add_header|map|return|rewrite|try_files|if|ssl_\w+|fastcgi_\w+|gzip|limit_req\w*|access_log|error_log|stream)\b[^:=]*([;{]|$)/m.test(text);
  if (!familiar || (!("error" in parsed) && !all.some((d) => KNOWN.has(d.name) || closestDirective(d.name)))) return { error: "This does not look like an nginx configuration. Paste nginx.conf, a server block, or the output of nginx -T." };
  const wrapped = /^[ \t]*["']?[\w./-]+["']?:[ \t]*(\|[+-]?\d*|>-?)?[ \t]*$/m.exec(text);
  if (wrapped && ("error" in parsed || all.some((d) => /:$/.test(d.name)))) return { error: `This is a YAML file with the nginx configuration inside it. Paste only the lines under ${wrapped[0].trim().replace(/:.*/, "")}.` };
  if ("error" in parsed) return parsed;

  const issues = issuesIn(parsed);
  const findings = issues
    .map(({ dirs, slip, line, ...rest }): Finding => ({ ...rest, line: line ?? slip?.line ?? dirs[0]?.line }))
    .sort((a, b) => RANK[a.severity] - RANK[b.severity] || (a.line ?? 0) - (b.line ?? 0));
  const has = (...ids: string[]) => findings.some((f) => ids.includes(f.id));
  const servers = all.filter((d) => d.name === "server" && d.children);
  const passed: string[] = [];
  if (!has("semicolon", "stray-semicolon", "regex-brace", "unknown", "wrong-place", "duplicate")) passed.push("Brackets and semicolons are complete, and every directive is where it belongs");
  if (all.some((d) => d.name === "proxy_pass") && !has("proxy-uri", "proxy-slash", "proxy-join", "proxy-scheme", "upstream-port")) passed.push("proxy_pass addresses fit their locations");
  if (servers.some((s) => listensOf(s).some((l) => l.ssl)) && !has("old-tls", "no-cert", "no-key", "no-ssl", "ssl-on")) passed.push("HTTPS has a certificate and no outdated TLS version");
  if (all.some((d) => d.name === "alias") && !has("alias-traversal", "alias-slash", "alias-regex")) passed.push("alias paths end the way their locations do");
  if (all.some((d) => d.name === "add_header") && !has("header-lost")) passed.push("No location drops the headers set around it");
  return { ...parsed, findings, passed, servers: servers.length, locations: all.filter((d) => d.name === "location" && d.children).length };
}
