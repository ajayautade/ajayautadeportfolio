/**
 * Reads nginx configuration text into a tree of directives, the way nginx itself splits it into words:
 * quotes, backslashes, ${variables}, comments and Lua blocks. It goes on after the mistakes people make
 * most (a missing semicolon, a stray one, an unquoted { in a regex), so the rest can still be checked.
 */

export interface Dir {
  name: string;
  args: string[];
  /** Line of the name, from 1. */
  line: number;
  /** Offsets in the text: first character of the name, and just past the closing ; or }. */
  start: number;
  end: number;
  /** Offsets of each argument as written, quotes included. */
  spans: [number, number][];
  /** For a block: what is inside, and the offsets of its braces. */
  children?: Dir[];
  open?: number;
  close?: number;
  parent?: Dir;
}

/** A slip nginx would refuse, which the reader got past. `at` is where the correction goes. */
export interface Slip {
  kind: "semicolon" | "stray" | "brace";
  line: number;
  at: number;
  /** For "brace": the end of the word that needs quotes. */
  to?: number;
  dir?: Dir;
}

export interface Parsed {
  dirs: Dir[];
  slips: Slip[];
  /** The output of nginx -T: several files after each other. */
  dump: boolean;
}

/** Blocks that hold data, not directives. */
export const DATA_BLOCKS = new Set(["map", "geo", "types", "split_clients", "charset_map", "match", "otel_exporter"]);

/** Directives that need a block, with the ones people write most in the other direction left out. */
export const BLOCKS = new Set(["http", "server", "location", "events", "upstream", "stream", "mail", "if", "limit_except", "types", "map", "geo", "split_clients"]);

const COMMON =
  "absolute_redirect accept_mutex access_log add_after_body add_before_body add_header add_header_inherit add_trailer aio alias allow auth_basic auth_basic_user_file auth_request auth_request_set autoindex autoindex_exact_size autoindex_format autoindex_localtime break charset charset_types chunked_transfer_encoding client_body_buffer_size client_body_in_file_only client_body_in_single_buffer client_body_temp_path client_body_timeout client_header_buffer_size client_header_timeout client_max_body_size daemon default_type deny directio disable_symlinks env error_log error_page etag events expires fastcgi_bind fastcgi_buffer_size fastcgi_buffering fastcgi_buffers fastcgi_busy_buffers_size fastcgi_cache fastcgi_cache_bypass fastcgi_cache_key fastcgi_cache_lock fastcgi_cache_methods fastcgi_cache_min_uses fastcgi_cache_path fastcgi_cache_use_stale fastcgi_cache_valid fastcgi_connect_timeout fastcgi_hide_header fastcgi_ignore_headers fastcgi_index fastcgi_intercept_errors fastcgi_keep_conn fastcgi_next_upstream fastcgi_no_cache fastcgi_param fastcgi_pass fastcgi_pass_header fastcgi_read_timeout fastcgi_request_buffering fastcgi_send_timeout fastcgi_split_path_info fastcgi_temp_file_write_size fastcgi_temp_path geo grpc_pass grpc_read_timeout grpc_send_timeout grpc_set_header grpc_ssl_verify gunzip gzip gzip_buffers gzip_comp_level gzip_disable gzip_http_version gzip_min_length gzip_proxied gzip_static gzip_types gzip_vary hash http http2 http3 http2_max_concurrent_streams http2_push http2_push_preload if if_modified_since ignore_invalid_headers include index internal ip_hash keepalive keepalive_disable keepalive_requests keepalive_time keepalive_timeout large_client_header_buffers least_conn limit_conn limit_conn_log_level limit_conn_status limit_conn_zone limit_except limit_rate limit_rate_after limit_req limit_req_log_level limit_req_status limit_req_zone lingering_close lingering_time lingering_timeout listen load_module location log_format log_not_found log_subrequest mail map map_hash_bucket_size map_hash_max_size merge_slashes mirror mirror_request_body msie_padding multi_accept open_file_cache open_file_cache_errors open_file_cache_min_uses open_file_cache_valid output_buffers pcre_jit pid port_in_redirect postpone_output proxy_bind proxy_buffer_size proxy_buffering proxy_buffers proxy_busy_buffers_size proxy_cache proxy_cache_background_update proxy_cache_bypass proxy_cache_key proxy_cache_lock proxy_cache_lock_age proxy_cache_lock_timeout proxy_cache_methods proxy_cache_min_uses proxy_cache_path proxy_cache_revalidate proxy_cache_use_stale proxy_cache_valid proxy_connect_timeout proxy_cookie_domain proxy_cookie_flags proxy_cookie_path proxy_force_ranges proxy_headers_hash_bucket_size proxy_headers_hash_max_size proxy_hide_header proxy_http_version proxy_ignore_client_abort proxy_ignore_headers proxy_intercept_errors proxy_limit_rate proxy_max_temp_file_size proxy_method proxy_next_upstream proxy_next_upstream_timeout proxy_next_upstream_tries proxy_no_cache proxy_pass proxy_pass_header proxy_pass_request_body proxy_pass_request_headers proxy_read_timeout proxy_redirect proxy_request_buffering proxy_send_lowat proxy_send_timeout proxy_set_body proxy_set_header proxy_socket_keepalive proxy_ssl_certificate proxy_ssl_certificate_key proxy_ssl_ciphers proxy_ssl_name proxy_ssl_protocols proxy_ssl_server_name proxy_ssl_session_reuse proxy_ssl_trusted_certificate proxy_ssl_verify proxy_ssl_verify_depth proxy_store proxy_temp_file_write_size proxy_temp_path quic_retry random real_ip_header real_ip_recursive recursive_error_pages request_pool_size reset_timedout_connection resolver resolver_timeout return rewrite rewrite_log root satisfy scgi_param scgi_pass secure_link secure_link_md5 send_lowat send_timeout sendfile sendfile_max_chunk server server_name server_name_in_redirect server_names_hash_bucket_size server_names_hash_max_size server_tokens set set_real_ip_from split_clients ssi ssl ssl_buffer_size ssl_certificate ssl_certificate_key ssl_ciphers ssl_client_certificate ssl_conf_command ssl_crl ssl_dhparam ssl_early_data ssl_ecdh_curve ssl_ocsp ssl_password_file ssl_prefer_server_ciphers ssl_preread ssl_protocols ssl_reject_handshake ssl_session_cache ssl_session_ticket_key ssl_session_tickets ssl_session_timeout ssl_stapling ssl_stapling_file ssl_stapling_responder ssl_stapling_verify ssl_trusted_certificate ssl_verify_client ssl_verify_depth stream stub_status sub_filter sub_filter_last_modified sub_filter_once sub_filter_types subrequest_output_buffer_size tcp_nodelay tcp_nopush thread_pool timer_resolution try_files types types_hash_bucket_size types_hash_max_size underscores_in_headers uninitialized_variable_warn upstream use user uwsgi_buffering uwsgi_param uwsgi_pass uwsgi_read_timeout uwsgi_send_timeout valid_referers variables_hash_bucket_size variables_hash_max_size worker_aio_requests worker_connections worker_cpu_affinity worker_priority worker_processes worker_rlimit_core worker_rlimit_nofile worker_shutdown_timeout zone";

/** The directives people use most. Not all of them, so an unknown name is only a mistake when it is close to one of these. */
export const KNOWN = new Set(COMMON.split(" "));

const isSpace = (c: string) => c === " " || c === "\t" || c === "\n" || c === "\r";

interface Word {
  text: string;
  start: number;
  end: number;
  quoted: boolean;
}

export type ParseResult = Parsed | { error: string; line: number };

export function parseNginx(text: string): ParseResult {
  const lineStarts = [0];
  for (let i = text.indexOf("\n"); i !== -1; i = text.indexOf("\n", i + 1)) lineStarts.push(i + 1);
  const lineOf = (offset: number) => {
    let lo = 0;
    let hi = lineStarts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (lineStarts[mid] <= offset) lo = mid;
      else hi = mid - 1;
    }
    return lo + 1;
  };
  const indentOf = (offset: number) => {
    const from = lineStarts[lineOf(offset) - 1];
    const m = /^[ \t]*/.exec(text.slice(from, offset))![0];
    // Something else before it on the line: its column says nothing
    return m.length === offset - from ? m.replace(/\t/g, "    ").length : null;
  };

  const root: Dir[] = [];
  const stack: Dir[] = [];
  const slips: Slip[] = [];
  let words: Word[] = [];
  let i = 0;

  const make = (used: Word[], end: number): Dir => {
    const parent = stack[stack.length - 1];
    const dir: Dir = {
      name: used[0].text,
      args: used.slice(1).map((w) => w.text),
      line: lineOf(used[0].start),
      start: used[0].start,
      end,
      spans: used.slice(1).map((w) => [w.start, w.end]),
      parent,
    };
    (parent?.children ?? root).push(dir);
    return dir;
  };
  const inData = () => stack.length > 0 && DATA_BLOCKS.has(stack[stack.length - 1].name);

  /** Ends a directive that has no semicolon, and notes where it belongs. */
  const endWithout = (used: Word[]) => {
    const last = used[used.length - 1];
    const dir = make(used, last.end);
    slips.push({ kind: "semicolon", line: lineOf(last.start), at: last.end, dir });
  };

  while (i < text.length) {
    const c = text[i];
    if (isSpace(c)) {
      i++;
      continue;
    }
    if (c === "#") {
      const end = text.indexOf("\n", i);
      i = end === -1 ? text.length : end;
      continue;
    }
    // Template tags of Jinja, Helm or gomplate. One that has its line to itself is an if or a loop, not a word.
    const tag = c === "{" ? templateTag(text, i) : 0;
    if (tag && words.length === 0 && startsLine(text, i) && /^[ \t]*(\r?\n|$)/.test(text.slice(i + tag, i + tag + 200))) {
      i += tag;
      continue;
    }
    if (c === ";") {
      if (words.length === 0) slips.push({ kind: "stray", line: lineOf(i), at: i });
      else make(words, i + 1);
      words = [];
      i++;
      continue;
    }
    if (c === "{" && !tag) {
      if (words.length === 0) return { error: `Line ${lineOf(i)} opens a { with no block name in front of it.`, line: lineOf(i) };
      const dir = make(words, i + 1);
      words = [];
      dir.open = i;
      if (/_by_lua_block$/.test(dir.name)) {
        // Lua has its own syntax: only its braces are counted
        let depth = 0;
        let k = i;
        for (; k < text.length; k++) {
          if (text[k] === "{") depth++;
          else if (text[k] === "}" && --depth === 0) break;
        }
        if (k >= text.length) return { error: `The Lua block opened on line ${dir.line} is never closed. Add the missing }.`, line: dir.line };
        dir.close = k;
        dir.end = k + 1;
        i = k + 1;
        continue;
      }
      dir.children = [];
      stack.push(dir);
      i++;
      continue;
    }
    if (c === "}") {
      if (words.length > 0) {
        endWithout(words);
        words = [];
      }
      const dir = stack.pop();
      const headless = dir ? null : withoutBrace(root);
      if (headless) return { error: `The ${headless.name} on line ${headless.line} has no { after it.`, line: headless.line };
      if (!dir) return { error: `The } on line ${lineOf(i)} closes nothing. A block above it is closed once too often, or its opening line is missing.`, line: lineOf(i) };
      dir.close = i;
      dir.end = i + 1;
      i++;
      continue;
    }

    // A word
    const start = i;
    let word: Word;
    if (c === '"' || c === "'") {
      let k = i + 1;
      let value = "";
      while (k < text.length && text[k] !== c) {
        if (text[k] === "\\" && k + 1 < text.length) {
          // nginx drops the backslash before quotes and backslashes, and keeps it before anything else
          value += /["'\\]/.test(text[k + 1]) ? text[k + 1] : text[k] + text[k + 1];
          k += 2;
        } else value += text[k++];
      }
      if (k >= text.length) return { error: `The ${c === '"' ? "double" : "single"} quote opened on line ${lineOf(start)} is never closed.`, line: lineOf(start) };
      i = k + 1;
      word = { text: value, start, end: i, quoted: true };
    } else {
      let k = i;
      let braces = false;
      while (k < text.length) {
        const ch = text[k];
        if (ch === "\\") {
          k += 2;
          continue;
        }
        if (ch === "$" && text[k + 1] === "{") {
          k += 2;
          continue;
        }
        const inner = ch === "{" ? templateTag(text, k) : 0;
        if (inner) {
          k += inner;
          continue;
        }
        if (ch === "{" && k > start && /^\{\d+(,\d*)?\}/.test(text.slice(k, k + 12)) && isRegexWord(words)) {
          // \d{4} without quotes: nginx takes the { as the start of the block
          braces = true;
          k = text.indexOf("}", k) + 1;
          continue;
        }
        if (isSpace(ch) || ch === ";" || ch === "{") break;
        k++;
      }
      i = Math.min(k, text.length);
      word = { text: text.slice(start, i), start, end: i, quoted: false };
      if (braces) slips.push({ kind: "brace", line: lineOf(start), at: start, to: i });
    }

    // "..." where someone left a part out
    if (words.length === 0 && !word.quoted && /^[[(<]?(\.{2,}|…)[\])>]?$/.test(word.text)) continue;

    // A known directive at the start of a line, while the one above has no semicolon yet
    if (words.length > 0 && !word.quoted && !inData() && KNOWN.has(word.text) && words[0].text !== "log_format" && !isBlockName(words[0]) && startsLine(text, start)) {
      const rest = text.slice(i, text.indexOf("\n", i) === -1 ? undefined : text.indexOf("\n", i)).replace(/\s#.*$/, "");
      if (/^\s+\S.*[;{]/.test(rest) || (/^\s*[;{]/.test(rest) && ["internal", "ip_hash", "least_conn", "break", "events", "http", "server", "types"].includes(word.text))) {
        endWithout(words);
        words = [];
      }
    }
    words.push(word);
  }

  if (stack.length > 0) {
    const guilty = unclosed(root, stack, indentOf) ?? stack[stack.length - 1];
    return {
      error: `The ${guilty.name} block opened on line ${guilty.line} is never closed. Add the missing } at its end.`,
      line: guilty.line,
    };
  }
  if (words.length > 0) endWithout(words);

  const dump = /^# configuration file \S+:$/m.test(text);
  if (dump) {
    // nginx -T prints the included files after nginx.conf. What they hold belongs in its http block.
    const http = root.find((d) => d.name === "http");
    if (http?.children) for (const d of root) if (["server", "upstream", "map"].includes(d.name)) d.parent = http;
  }
  if (!root.some((d) => d.name === "http")) {
    // A file from conf.d: what stands outside its servers is part of the http block, and counts for all of them
    const file: Dir = { name: "", args: [], line: 1, start: 0, end: text.length, spans: [], children: root };
    for (const d of root) d.parent = file;
  }
  return { dirs: root, slips, dump };
}

/** A block's first line whose { is missing. An upstream has server lines without one. */
function withoutBrace(dirs: Dir[]): Dir | null {
  for (const dir of dirs) {
    if (dir.children) {
      const inside = withoutBrace(dir.children);
      if (inside) return inside;
    } else if (["location", "http", "events", "upstream", "if"].includes(dir.name) || (dir.name === "server" && dir.parent?.name !== "upstream")) return dir;
  }
  return null;
}

/** Length of the {{ ... }} or {% ... %} that starts here, or 0. */
function templateTag(text: string, at: number): number {
  const close = { "{{": "}}", "{%": "%}" }[text.slice(at, at + 2)];
  if (!close) return 0;
  const end = text.indexOf(close, at + 2);
  return end === -1 || text.slice(at, end).includes("\n") ? 0 : end + 2 - at;
}

const isBlockName = (word: Word) => BLOCKS.has(word.text);

/** Whether the word being read is the regex of a location, server_name or rewrite. */
function isRegexWord(words: Word[]): boolean {
  const [first, second] = words;
  if (!first) return false;
  if (first.text === "location") return words.length === 1 || /^~\*?$/.test(second?.text ?? "");
  return (first.text === "rewrite" && words.length === 1) || first.text === "if" || first.text === "server_name";
}

function startsLine(text: string, at: number): boolean {
  let k = at - 1;
  while (k >= 0 && (text[k] === " " || text[k] === "\t")) k--;
  return k < 0 || text[k] === "\n";
}

/**
 * Which block is missing its brace: nginx only says it reached the end of the file. A block closed by a
 * brace further left than its own first line has taken the brace of the block around it.
 */
function unclosed(root: Dir[], stack: Dir[], indentOf: (offset: number) => number | null): Dir | null {
  const open = new Set(stack);
  let found: Dir | null = null;
  const visit = (dirs: Dir[]) => {
    for (const dir of dirs) {
      if (found || !dir.children) continue;
      visit(dir.children);
      if (found) return;
      if (!open.has(dir) && dir.close !== undefined) {
        const own = indentOf(dir.start);
        const end = indentOf(dir.close);
        if (own !== null && end !== null && end < own) found = dir;
      }
      // A server inside a server: the outer one was never closed
      if (!found && dir.name === "server" && dir.children.some((d) => d.name === "server" && d.children)) found = dir;
    }
  };
  visit(root);
  return found;
}

/* ------------------------------------------------------------------ */
/* Looking around in the tree                                          */
/* ------------------------------------------------------------------ */

/** Every directive, outer ones first, without the contents of map, types and similar, stream and mail. */
export function walk(dirs: Dir[], visit: (dir: Dir) => void) {
  for (const dir of dirs) {
    visit(dir);
    if (dir.children && !DATA_BLOCKS.has(dir.name) && dir.name !== "stream" && dir.name !== "mail") walk(dir.children, visit);
  }
}

export const childrenNamed = (block: Dir | undefined, name: string) => (block?.children ?? []).filter((d) => d.name === name);

export const child = (block: Dir | undefined, name: string) => childrenNamed(block, name)[0];

/** The nearest block, from `block` outwards, that has the directive. nginx takes the settings of that level only. */
export function levelWith(block: Dir | undefined, name: string): Dir | undefined {
  for (let b = block; b; b = b.parent) if (child(b, name)) return b;
  return undefined;
}

export const inherited = (block: Dir | undefined, name: string) => childrenNamed(levelWith(block, name), name);

export function enclosing(dir: Dir | undefined, name: string): Dir | undefined {
  for (let b = dir; b; b = b.parent) if (b.name === name) return b;
  return undefined;
}

export type Modifier = "" | "=" | "^~" | "~" | "~*" | "@";

/** A location's modifier and path. nginx also takes them written together: location =/x, location ~\.php$. */
export function locationOf(dir: Dir): { modifier: Modifier; path: string } {
  const [first = "", second] = dir.args;
  if (second !== undefined && /^(=|\^~|~\*?)$/.test(first)) return { modifier: first as Modifier, path: second };
  const joined = /^(=|\^~|~\*|~)(.+)$/.exec(first);
  if (joined) return { modifier: joined[1] as Modifier, path: joined[2] };
  if (first.startsWith("@")) return { modifier: "@", path: first };
  return { modifier: "", path: first };
}

export const isRegex = (modifier: Modifier) => modifier === "~" || modifier === "~*";

export interface Listen {
  port: number | null;
  ssl: boolean;
  quic: boolean;
  isDefault: boolean;
  /** The address and port as nginx compares them. */
  key: string;
  dir?: Dir;
}

export function listensOf(server: Dir): Listen[] {
  const list = childrenNamed(server, "listen").map((dir): Listen => {
    const [address = "80", ...flags] = dir.args;
    const port = address.startsWith("unix:") ? null : /^\d+$/.test(address) ? Number(address) : Number(/:(\d+)$/.exec(address.replace(/^\[[^\]]*\]/, "*"))?.[1] ?? 80);
    const quic = flags.includes("quic");
    return { port, ssl: flags.includes("ssl"), quic, isDefault: flags.includes("default_server") || flags.includes("default"), key: `${/^\d+$/.test(address) ? `*:${address}` : address.replace(/^0\.0\.0\.0:/, "*:")}${quic ? " quic" : ""}`, dir };
  });
  return list.length ? list : [{ port: 80, ssl: false, quic: false, isDefault: false, key: "*:80" }];
}

/** A PCRE pattern as a JavaScript one, or null when it uses something JavaScript does not have. */
export function toRegExp(pattern: string, ignoreCase: boolean): RegExp | null {
  const inline = /^\(\?i\)/.test(pattern);
  try {
    return new RegExp(inline ? pattern.slice(4) : pattern, ignoreCase || inline ? "i" : "");
  } catch {
    return null;
  }
}
