/**
 * Edits that correct what the nginx checker finds. They change the text at the places the checker points
 * at, so comments and layout stay. What needs knowledge the file does not hold (a certificate path, which
 * of two servers to keep) is left to the reader.
 */
import { checkNginx, closestDirective, issuesIn, lostHeaders, proxyTarget, type Issue } from "./nginx";
import { child, childrenNamed, enclosing, inherited, levelWith, listensOf, locationOf, parseNginx, type Dir } from "./nginx-parse";
import type { FindingIds, Fix } from "./fixes";

export const nginxFindingIds: FindingIds = (text) => {
  const result = checkNginx(text);
  return "error" in result ? null : result.findings.map((f) => f.id);
};

interface Edit {
  from: number;
  to: number;
  text: string;
}

function edit(text: string, edits: Edit[]): string {
  let out = text;
  let limit = Infinity;
  for (const e of [...edits].sort((a, b) => b.from - a.from || b.to - a.to)) {
    // Two edits on the same place: the later one waits for the next run of the checker
    if (e.to > limit) continue;
    out = out.slice(0, e.from) + e.text + out.slice(e.to);
    limit = e.from;
  }
  return out;
}

/** Runs `change` for every finding with this id. */
const at = (id: string, change: (issue: Issue, text: string) => Edit[]) => (text: string) => {
  const parsed = parseNginx(text);
  if ("error" in parsed) return text;
  return edit(text, issuesIn(parsed).filter((i) => i.id === id).flatMap((issue) => change(issue, text)));
};

const lineStart = (text: string, offset: number) => text.lastIndexOf("\n", offset - 1) + 1;

/** The spaces in front of a directive, or null when it shares its line with another. */
function indent(text: string, dir: Dir): string | null {
  const before = text.slice(lineStart(text, dir.start), dir.start);
  return /^[ \t]*$/.test(before) ? before : null;
}

const newline = (text: string) => (text.includes("\r\n") ? "\r\n" : "\n");

/** New lines right after a directive, past a comment on the same line. */
function after(text: string, dir: Dir, lines: string[]): Edit {
  const pad = indent(text, dir) ?? "";
  const comment = /^[ \t]*#[^\r\n]*/.exec(text.slice(dir.end))?.[0].length ?? 0;
  const place = dir.end + comment;
  return { from: place, to: place, text: lines.map((l) => `${newline(text)}${pad}${l}`).join("") };
}

/** New lines at the top of a block, indented like what is in it. */
function inside(text: string, block: Dir, lines: string[]): Edit {
  const first = block.children?.find((d) => indent(text, d) !== null);
  const pad = (first && indent(text, first)) ?? `${indent(text, block) ?? ""}    `;
  const place = block.open! + 1;
  const comment = /^[ \t]*#[^\r\n]*/.exec(text.slice(place))?.[0].length ?? 0;
  const next = text.slice(place + comment).match(/^[ \t]*(\r?\n|$)/);
  return { from: place + comment, to: place + comment, text: `${lines.map((l) => `${newline(text)}${pad}${l}`).join("")}${next ? "" : `${newline(text)}${pad}`}` };
}

const remove = (text: string, dir: Dir): Edit => {
  const from = lineStart(text, dir.start);
  const rest = /^[ \t]*\r?\n/.exec(text.slice(dir.end));
  return indent(text, dir) !== null && rest ? { from, to: dir.end + rest[0].length, text: "" } : { from: dir.start, to: dir.end, text: "" };
};

const arg = (dir: Dir, index: number, value: string): Edit => ({ from: dir.spans[index][0], to: dir.spans[index][1], text: value });

/** Adds something to the end of an argument, before its closing quote. */
const append = (text: string, dir: Dir, index: number, more: string): Edit => {
  const [from, to] = dir.spans[index];
  const quoted = /^["']/.test(text[from]);
  return { from: quoted ? to - 1 : to, to: quoted ? to - 1 : to, text: more };
};

const lastArg = (dir: Dir) => dir.args.length - 1;

const PROXY_HEADERS: [string, string][] = [
  ["Host", "$host"],
  ["X-Forwarded-For", "$proxy_add_x_forwarded_for"],
  ["X-Forwarded-Proto", "$scheme"],
];

export const NGINX_FIXES: Fix[] = [
  {
    id: "semicolon",
    title: "Add the missing semicolon",
    targets: ["semicolon"],
    // Two directives read as one can hide anything about the second
    reveals: ["duplicate", "proxy-headers", "websocket"],
    apply: at("semicolon", ({ slip }) => (slip ? [{ from: slip.at, to: slip.at, text: ";" }] : [])),
  },
  {
    id: "stray-semicolon",
    title: "Remove the stray semicolon",
    targets: ["stray-semicolon"],
    apply: at("stray-semicolon", ({ slip }) => (slip ? [{ from: slip.at, to: slip.at + 1, text: "" }] : [])),
  },
  {
    id: "regex-brace",
    title: "Put quotes around the regex",
    targets: ["regex-brace"],
    apply: at("regex-brace", ({ slip }, text) => (slip?.to ? [{ from: slip.at, to: slip.to, text: `"${text.slice(slip.at, slip.to)}"` }] : [])),
  },
  {
    id: "unknown",
    title: "Correct the misspelled directive",
    check: "Compare it with what you meant: the name is the closest one nginx has.",
    targets: ["unknown"],
    reveals: ["proxy-headers", "body-size", "wrong-place", "proxy-slash", "duplicate", "dotfiles", "autoindex", "header-always", "tokens", "old-tls"],
    apply: at("unknown", ({ dirs: [dir] }) => {
      const name = closestDirective(dir.name);
      return name ? [{ from: dir.start, to: dir.start + dir.name.length, text: name }] : [];
    }),
  },
  {
    id: "no-events",
    title: "Add the events block",
    targets: ["no-events"],
    apply: at("no-events", ({ dirs: [http] }, text) => {
      const from = lineStart(text, http.start);
      return [{ from, to: from, text: `events {}${newline(text)}${newline(text)}` }];
    }),
  },
  {
    id: "proxy-scheme",
    title: "Add http:// to proxy_pass",
    targets: ["proxy-scheme"],
    reveals: ["proxy-headers", "proxy-slash", "proxy-join", "websocket", "proxy-uri", "upstream-port", "resolver", "keepalive"],
    apply: at("proxy-scheme", ({ dirs: [dir] }) => (dir.args[0] ? [arg(dir, 0, `http://${dir.args[0].replace(/^\/+/, "")}`)] : [])),
  },
  {
    id: "upstream-port",
    title: "Take the port off the upstream's name",
    targets: ["upstream-port"],
    apply: at("upstream-port", ({ dirs: [dir] }) => {
      const t = proxyTarget(dir.args[0]);
      return t ? [arg(dir, 0, `${t.scheme}://${t.host}${t.uri ?? ""}`)] : [];
    }),
  },
  {
    id: "ssl-listen",
    title: "Turn on ssl for port 443",
    targets: ["no-ssl"],
    reveals: ["no-cert", "no-redirect"],
    apply: at("no-ssl", ({ dirs: [dir] }, text) => [append(text, dir, 0, " ssl")]),
  },
  {
    id: "ssl-on",
    title: "Replace ssl on with ssl on the listen line",
    targets: ["ssl-on"],
    reveals: ["no-redirect"],
    apply: at("ssl-on", ({ dirs: [dir] }, text) => {
      const listens = listensOf(enclosing(dir, "server")!);
      // ssl on covered every port of the server, port 80 as well
      return [remove(text, dir), ...listens.filter((l) => l.dir && !l.ssl && l.port !== 80).map((l) => append(text, l.dir!, 0, " ssl"))];
    }),
  },
  {
    id: "old-tls",
    title: "Allow only TLS 1.2 and 1.3",
    targets: ["old-tls"],
    apply: at("old-tls", ({ dirs: [dir] }) => [{ from: dir.spans[0][0], to: dir.spans[lastArg(dir)][1], text: "TLSv1.2 TLSv1.3" }]),
  },
  {
    id: "alias-traversal",
    title: "Close the gap that lets visitors out of the alias folder",
    targets: ["alias-traversal"],
    apply: at("alias-traversal", ({ dirs: [loc] }, text) => [append(text, loc, lastArg(loc), "/")]),
  },
  {
    id: "alias-slash",
    title: "End alias with a slash",
    targets: ["alias-slash"],
    apply: at("alias-slash", ({ dirs: [dir] }, text) => [append(text, dir, 0, "/")]),
  },
  {
    id: "glob",
    title: "Drop the * that matches nothing",
    targets: ["glob"],
    reveals: ["proxy-slash", "proxy-join", "duplicate-location", "websocket", "alias-slash"],
    apply: at("glob", ({ dirs: [loc] }) => {
      const { path } = locationOf(loc);
      const index = lastArg(loc);
      return /^\/[\w./-]*\/\*$/.test(path) && loc.args[index].endsWith(path) ? [arg(loc, index, loc.args[index].slice(0, -1))] : [];
    }),
  },
  {
    id: "proxy-join",
    title: "End proxy_pass with a slash, like its location",
    targets: ["proxy-join"],
    apply: at("proxy-join", ({ dirs: [dir] }, text) => [append(text, dir, 0, "/")]),
  },
  {
    id: "mime",
    title: "Send files with their real type",
    targets: ["mime"],
    apply: at("mime", ({ dirs: [http] }, text) => [inside(text, http, ["include /etc/nginx/mime.types;", ...(child(http, "default_type") ? [] : ["default_type application/octet-stream;"])])]),
  },
  {
    id: "php-script",
    title: "Tell PHP which file to run",
    targets: ["php-script"],
    apply: at("php-script", ({ dirs: [dir] }, text) => [after(text, dir, ["fastcgi_param SCRIPT_FILENAME $document_root$fastcgi_script_name;"])]),
  },
  {
    id: "uri-redirect",
    title: "Redirect with $request_uri",
    targets: ["uri-redirect"],
    apply: at("uri-redirect", ({ dirs: [dir] }) => {
      const index = dir.name === "return" ? lastArg(dir) : 1;
      const value = dir.args[index];
      // Only where the whole path is meant: /old$uri would get the path twice over
      const next = value.replace(/^(https?:\/\/[^/]+)\$\{?(?:uri|document_uri)\}?(?:\$is_args\$args|\?\$(?:args|query_string))?$/, "$1$request_uri");
      return dir.name === "return" && next !== value ? [arg(dir, index, next)] : [];
    }),
  },
  {
    id: "header-lost",
    title: "Repeat the outer headers where they get lost",
    targets: ["header-lost"],
    reveals: ["header-always"],
    apply: at("header-lost", ({ dirs: [dir] }, text) => [repeat(text, dir, "add_header")]),
  },
  {
    id: "proxy-header-lost",
    title: "Repeat the outer proxy headers where they get lost",
    targets: ["proxy-header-lost"],
    apply: at("proxy-header-lost", ({ dirs: [dir] }, text) => [repeat(text, dir, "proxy_set_header")]),
  },
  {
    id: "header-always",
    title: "Send the security headers on error pages too",
    targets: ["header-always"],
    apply: at("header-always", ({ dirs }) => dirs.map((dir) => ({ from: dir.spans[lastArg(dir)][1], to: dir.spans[lastArg(dir)][1], text: " always" }))),
  },
  {
    id: "regex-dot",
    title: "Escape the dot in file endings",
    targets: ["regex-dot"],
    apply: at("regex-dot", ({ dirs: [loc] }, text) => {
      const [from, to] = loc.spans[lastArg(loc)];
      return [{ from, to, text: text.slice(from, to).replace(/\.(\w+\$?["']?)$/, "\\.$1") }];
    }),
  },
  {
    id: "tokens",
    title: "Hide the nginx version",
    targets: ["tokens"],
    apply: at("tokens", ({ dirs: [http] }, text) => [inside(text, http, ["server_tokens off;"])]),
  },
  {
    id: "proxy-headers",
    title: "Tell the app who is visiting",
    check: "The app now gets the visitor's own host name, address and scheme. If it checks host names, such as ALLOWED_HOSTS in Django, your domain has to be on that list, and it must be told to trust these headers.",
    targets: ["proxy-headers"],
    reveals: ["proxy-header-lost"],
    apply: at("proxy-headers", ({ dirs }, text) =>
      dirs.map((pass) => {
        const set = new Set(inherited(pass.parent, "proxy_set_header").map((d) => d.args[0]?.toLowerCase()));
        const outer = levelWith(pass.parent, "proxy_set_header");
        // Lines added here would switch off the ones further out, so those come along
        const kept = outer && outer !== pass.parent ? childrenNamed(outer, "proxy_set_header").map((d) => text.slice(d.start, d.end)) : [];
        return after(text, pass, [...kept, ...PROXY_HEADERS.filter(([name]) => !set.has(name.toLowerCase())).map(([name, value]) => `proxy_set_header ${name} ${value};`)]);
      }),
    ),
  },
  {
    id: "websocket",
    title: "Pass WebSocket upgrades on to the app",
    check: "Connection is now upgrade for every request here. Use this on the location that serves WebSockets only, not on a whole site.",
    targets: ["websocket"],
    reveals: ["proxy-header-lost", "proxy-headers"],
    apply: at("websocket", ({ dirs: [pass] }, text) => {
      const headers = inherited(pass.parent, "proxy_set_header");
      const outer = levelWith(pass.parent, "proxy_set_header");
      const has = (name: string) => headers.some((d) => d.args[0]?.toLowerCase() === name && d.args[1] !== "");
      const missing = [...(has("upgrade") ? [] : ["proxy_set_header Upgrade $http_upgrade;"]), ...(has("connection") ? [] : ['proxy_set_header Connection "upgrade";'])];
      const kept = missing.length && outer && outer !== pass.parent ? childrenNamed(outer, "proxy_set_header").map((d) => text.slice(d.start, d.end)) : [];
      const version = child(pass.parent, "proxy_http_version");
      const inheritedVersion = child(levelWith(pass.parent, "proxy_http_version"), "proxy_http_version")?.args[0];
      return [...(version && version.args[0] !== "1.1" ? [arg(version, 0, "1.1")] : []), after(text, pass, [...(version || inheritedVersion === "1.1" ? [] : ["proxy_http_version 1.1;"]), ...kept, ...missing])];
    }),
  },
  {
    id: "proxy-slash",
    title: "End the location with a slash, like proxy_pass",
    check: "The path without the slash is now redirected to the one with it. That changes nothing for a browser, but a client that POSTs to the short path has to follow the redirect.",
    targets: ["proxy-slash"],
    reveals: ["duplicate-location"],
    apply: at("proxy-slash", ({ dirs: [pass] }, text) => {
      const loc = enclosing(pass, "location")!;
      return [append(text, loc, lastArg(loc), "/")];
    }),
  },
  {
    id: "root-double",
    title: "Use alias where root repeats the path",
    check: "Look where the files really are: this is right when they are directly in the folder you named.",
    targets: ["root-double"],
    apply: at("root-double", ({ dirs: [root] }) => {
      const loc = enclosing(root, "location")!;
      const slash = locationOf(loc).path.endsWith("/") ? "/" : "";
      return child(loc, "try_files") ? [] : [{ from: root.start, to: root.spans[0][1], text: `alias ${root.args[0].replace(/\/+$/, "")}${slash}` }];
    }),
  },
  {
    id: "resolver",
    title: "Add Docker's name server",
    check: "127.0.0.11 exists only inside a container on a Docker network. On a server, use the address in /etc/resolv.conf instead.",
    targets: ["resolver"],
    apply: at("resolver", ({ dirs: [pass] }, text) => {
      const server = enclosing(pass, "server");
      return server ? [inside(text, server, ["resolver 127.0.0.11 valid=30s;"])] : [after(text, pass, ["resolver 127.0.0.11 valid=30s;"])];
    }),
  },
  {
    id: "http2",
    title: "Move http2 off the listen line",
    check: "This needs nginx 1.25.1 or later. An older one stops with unknown directive http2. Check with nginx -v.",
    targets: ["http2"],
    apply: at("http2", ({ dirs }, text) => {
      const servers = new Set(dirs.map((d) => d.parent!));
      return [
        ...dirs.map((dir) => {
          const index = dir.args.indexOf("http2");
          return { from: dir.spans[index - 1]?.[1] ?? dir.start, to: dir.spans[index][1], text: "" };
        }),
        ...[...servers].filter((s) => !child(s, "http2")).map((s) => {
          const listens = childrenNamed(s, "listen");
          return after(text, listens[listens.length - 1], ["http2 on;"]);
        }),
      ];
    }),
  },
  {
    id: "autoindex",
    title: "Stop listing folders",
    check: "Leave it on if people are meant to browse these files.",
    targets: ["autoindex"],
    apply: at("autoindex", ({ dirs }) => dirs.map((dir) => arg(dir, 0, "off"))),
  },
  {
    id: "dotfiles",
    title: "Refuse hidden files",
    check: "Everything under a name that starts with a dot now answers 403, except /.well-known/. nginx uses the first regex location that matches, so this one goes to the top.",
    targets: ["dotfiles"],
    apply: at("dotfiles", ({ dirs: [server] }, text) => {
      const first = childrenNamed(server, "location")[0];
      const lines = ["location ~ /\\.(?!well-known/) {", "    deny all;", "}"];
      if (!first || indent(text, first) === null) return [inside(text, server, lines)];
      const pad = indent(text, first)!;
      const from = lineStart(text, first.start);
      return [{ from, to: from, text: `${lines.map((l) => pad + l).join(newline(text))}${newline(text)}${newline(text)}` }];
    }),
  },
  {
    id: "php-missing",
    title: "Answer 404 for PHP files that do not exist",
    check: "Skip this if PHP runs in another container that has the files and nginx does not: nginx would then answer 404 to everything.",
    targets: ["php-missing"],
    apply: at("php-missing", ({ dirs: [loc] }, text) => [inside(text, loc, ["try_files $uri =404;"])]),
  },
  {
    id: "body-size",
    title: "Allow uploads up to 10 MB",
    check: "Pick the size your app accepts. The app can have a limit of its own as well.",
    targets: ["body-size"],
    apply: at("body-size", ({ dirs: [pass] }, text) => {
      const server = enclosing(pass, "server");
      const block = server ?? enclosing(pass, "location");
      return block ? [inside(text, block, ["client_max_body_size 10m;"])] : [];
    }),
  },
];

/** The outer header lines, copied under the block's own ones. */
function repeat(text: string, first: Dir, name: "add_header" | "proxy_set_header"): Edit {
  const own = childrenNamed(first.parent, name);
  return after(text, own[own.length - 1], lostHeaders(first.parent!, name).map((d) => text.slice(d.start, d.end)));
}
