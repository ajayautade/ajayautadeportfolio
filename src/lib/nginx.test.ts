import { describe, expect, it } from "vitest";
import { checkNginx } from "./nginx";
import { NGINX_FIXES, nginxFindingIds } from "./nginx-fix";
import { applyFixes, planFixes } from "./fixes";
import { parseNginx, type Parsed } from "./nginx-parse";

const parse = (text: string) => {
  const parsed = parseNginx(text);
  if ("error" in parsed) throw new Error(parsed.error);
  return parsed as Parsed;
};
const ids = (text: string) => nginxFindingIds(text) ?? ["unreadable"];
const error = (text: string) => {
  const result = checkNginx(text);
  return "error" in result ? result.error : "";
};
const finding = (text: string, id: string) => {
  const result = checkNginx(text);
  return "error" in result ? undefined : result.findings.find((f) => f.id === id);
};
/** The text with one fix, or with all of them. */
const fix = (text: string, ...chosen: string[]) => applyFixes(text, NGINX_FIXES, nginxFindingIds, new Set(chosen.length ? chosen : NGINX_FIXES.map((f) => f.id)));

/** A server that has nothing to complain about but what the test puts in it. */
const server = (body: string) => `server {\n    listen 80;\n    server_name example.com;\n    client_max_body_size 10m;\n${body
  .split("\n")
  .map((l) => `    ${l}`)
  .join("\n")}\n}\n`;
const proxy = "proxy_set_header Host $host;\nproxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;\nproxy_set_header X-Forwarded-Proto $scheme;";

describe("parseNginx", () => {
  it("reads words, quotes, variables and comments the way nginx does", () => {
    const { dirs } = parse(`# top\nlog_format main '$remote_addr "$request"' # say "hi"\n  '$status';\nadd_header X "a;b{c}";\nset $a \${host}x;\nlocation ~ \\.php$ { fastcgi_pass unix:/run/php.sock; }`);
    expect(dirs.map((d) => d.name)).toEqual(["log_format", "add_header", "set", "location"]);
    expect(dirs[0].args).toEqual(["main", '$remote_addr "$request"', "$status"]);
    expect(dirs[1].args).toEqual(["X", "a;b{c}"]);
    expect(dirs[2].args).toEqual(["$a", "${host}x"]);
    expect(dirs[3]).toMatchObject({ args: ["~", "\\.php$"], line: 6 });
    expect(dirs[3].children).toHaveLength(1);
  });

  it("does not look for directives inside map, types and Lua", () => {
    expect(ids(server("location / { return 200; }") + "map $a $b {\n  default 0;\n  index 1;\n  roott 2;\n}\ntypes { text/html html; }\n")).toEqual([]);
    expect(parse("content_by_lua_block { if x then return { a = 1 } end }\nroot /a;").dirs).toHaveLength(2);
  });

  it("puts the files of nginx -T back in the http block", () => {
    const dump = `nginx: configuration file /etc/nginx/nginx.conf test is successful\n# configuration file /etc/nginx/nginx.conf:\nevents {}\nhttp {\n  include mime.types;\n  server_tokens off;\n  proxy_set_header Host $host;\n  include conf.d/*.conf;\n}\n# configuration file /etc/nginx/conf.d/a.conf:\n${server("location / { proxy_pass http://app:3000; }")}`;
    expect(ids(dump)).not.toContain("wrong-place");
    expect(finding(dump, "proxy-headers")?.title ?? "").not.toContain("host name");
  });

  it("reads past placeholders and template tags", () => {
    expect(ids(server("...\nlocation / {\n  {{- if .Values.x }}\n  return 200 {{ .Values.text }};\n  {% endif %}\n}"))).toEqual([]);
  });
});

describe("text that cannot be read", () => {
  it("names the block that was never closed, not the end of the file", () => {
    expect(error("server {\n  listen 80;\n  location / {\n    root /a;\n\n  location /b {\n    root /b;\n  }\n}\n")).toContain("location block opened on line 3");
    expect(error("server {\n  listen 80;\n\nserver {\n  listen 81;\n}\n")).toContain("server block opened on line 1");
  });

  it("explains a } too many, a missing { and an open quote", () => {
    expect(error("server {\n  listen 80;\n}\n}\n")).toContain("The } on line 4 closes nothing");
    expect(error("server {\n  listen 80;\n  location /\n    return 200;\n  }\n}\n")).toContain("location on line 3 has no {");
    expect(error('server {\n  listen 80;\n  add_header A "b;\n}\n')).toContain("quote opened on line 3");
  });

  it("says when it is something else", () => {
    for (const text of ["hello there", '{"server": {"a": 1}}', "function a() { return 1; }"]) expect(error(text), text).toContain("does not look like");
    expect(error("apiVersion: v1\nkind: ConfigMap\ndata:\n  default.conf: |\n    server {\n      listen 80;\n    }\n")).toContain("YAML");
    expect(error("  ")).toContain("Paste an nginx configuration");
  });
});

/** Each finding: a text that has it, and one that is close but fine. */
const cases: [id: string, bad: string, good: string][] = [
  ["semicolon", server("root /var/www\nlocation ~ /\\. { deny all; }"), server("root /var/www;\nlocation ~ /\\. { deny all; }")],
  ["semicolon", server("location / {\n    return 200\n}"), server("location / {\n    return 200;\n}")],
  ["stray-semicolon", server("location / { return 200; };"), server("location / { return 200; }")],
  ["regex-brace", server("location ~ ^/\\d{4}/ { return 200; }"), server('location ~ "^/\\d{4}/" { return 200; }')],
  ["unknown", server("sever_name a.com;"), server("more_set_headers 'A: b';\nbrotli on;\nmodsecurity on;")],
  ["unknown", server("proxy-read-timeout 5s;"), server("proxy_read_timeout 5s;")],
  ["wrong-place", server("proxy_pass http://app:3000;"), server(`location / {\n${proxy}\nproxy_pass http://app:3000;\n}`)],
  ["wrong-place", "events {}\nserver { listen 80; }\n", "events {}\nhttp { include mime.types; server_tokens off; server { listen 80; } }\n"],
  ["no-events", "http { include mime.types; }\n", "events {}\nhttp { include mime.types; }\n"],
  ["duplicate", server("location / {\n  root /a;\n  root /b;\n}"), server("location /a { alias /a; }\nlocation /b { alias /b; }")],
  ["duplicate-location", server("location /a { return 200; }\nlocation ^~ /a { return 201; }"), server("location /a { return 200; }\nlocation = /a { return 201; }")],
  ["duplicate-default", "server { listen 80 default_server; }\nserver { listen 80 default_server; }\n", "server { listen 80 default_server; }\nserver { listen 81 default_server; listen [::]:80 default_server; }\n"],
  ["name-conflict", server("return 200;") + server("return 201;"), server("return 200;") + server("return 201;").replace("example.com", "www.example.com")],
  ["empty-upstream", "upstream app { }\n", "upstream app { server app:3000; }\n"],
  ["glob", server("location /api/* { return 200; }"), server("location ~ ^/api/.* { return 200; }")],
  ["no-slash-location", server("location api { return 200; }"), server("location /api { return 200; }\nlocation @named { return 200; }")],
  ["regex-dot", server("location ~ .php$ { return 200; }"), server("location ~ \\.php$ { return 200; }\nlocation ~* \\.(js|css)$ { return 200; }")],
  ["proxy-scheme", server("location / { proxy_pass localhost:3000; }"), server(`location / {\n${proxy}\nproxy_pass http://localhost:3000;\n}`)],
  ["proxy-uri", server("location ~ ^/api { proxy_pass http://app:3000/; }"), server("location ~ ^/api { proxy_pass http://app:3000; }")],
  ["proxy-uri", server("location @app { proxy_pass http://app:3000/x; }"), server("location ~ ^/api/(.*) { proxy_pass http://app:3000/$1; }")],
  ["proxy-slash", server("location /api { proxy_pass http://app:3000/; }"), server("location /api/ { proxy_pass http://app:3000/; }\nlocation /b { proxy_pass http://app:3000; }")],
  ["proxy-join", server("location /api/ { proxy_pass http://app:3000/v1; }"), server("location /api/ { proxy_pass http://app:3000/v1/; }\nlocation / { proxy_pass http://app:3000/v1; }")],
  ["proxy-variable-path", server("resolver 127.0.0.11;\nset $app app;\nlocation /a { proxy_pass http://$app/b; }"), server("resolver 127.0.0.11;\nset $app app;\nlocation /a { proxy_pass http://$app$request_uri; }")],
  ["resolver", server("set $app app;\nlocation / { proxy_pass http://$app:3000; }"), server("set $app 10.0.0.1;\nlocation / { proxy_pass http://$app:3000; }")],
  ["upstream-port", `upstream app { server a:1; }\n${server("location / { proxy_pass http://app:3000; }")}`, `upstream app { server a:1; }\n${server("location / { proxy_pass http://app; }")}`],
  ["proxy-headers", server("location / { proxy_pass http://app:3000; }"), server("location / { proxy_pass https://api.example.org; }\nlocation /b { include proxy_params; proxy_pass http://app:3000; }")],
  ["header-lost", server('add_header X-Frame-Options DENY always;\nlocation /a { add_header Cache-Control "no-store"; return 200; }'), server("add_header X-Frame-Options DENY always;\nlocation /a { add_header X-Frame-Options SAMEORIGIN always; return 200; }")],
  ["proxy-header-lost", server(`${proxy}\nlocation / { proxy_set_header Upgrade $http_upgrade; proxy_pass http://app; }`), server(`${proxy}\nlocation / { proxy_pass http://app; }`)],
  ["header-always", server("add_header X-Frame-Options DENY;"), server("add_header X-Frame-Options DENY always;\nadd_header Cache-Control no-store;")],
  ["cors", server("location / { add_header Access-Control-Allow-Origin *; add_header Access-Control-Allow-Credentials true; return 200; }"), server("location / { add_header Access-Control-Allow-Origin $origin; add_header Access-Control-Allow-Credentials true; return 200; }")],
  ["secret", server('location / { proxy_set_header Authorization "Bearer abcdef0123456789"; proxy_pass http://a.example.org; }'), server('location / { proxy_set_header Authorization "Bearer $token_from_elsewhere"; proxy_pass http://a.example.org; }')],
  ["websocket", server("location /ws { proxy_pass http://app; }"), server('location /ws {\nproxy_http_version 1.1;\nproxy_set_header Upgrade $http_upgrade;\nproxy_set_header Connection "upgrade";\nproxy_pass http://app;\n}\nlocation /news { proxy_pass http://app; }')],
  ["websocket", server("location / {\nproxy_set_header Upgrade $http_upgrade;\nproxy_pass http://app;\n}"), server("location / { proxy_pass http://app; }")],
  ["keepalive", `upstream app { server a:1; keepalive 16; }\n${server("location / { proxy_pass http://app; }")}`, `upstream app { server a:1; keepalive 16; }\n${server('location / { proxy_http_version 1.1; proxy_set_header Connection ""; proxy_pass http://app; }')}`],
  ["alias-traversal", server("location /static { alias /srv/static/; }"), server("location /static { alias /srv/static; }\nlocation /b/ { alias /srv/b/; }")],
  ["alias-slash", server("location /static/ { alias /srv/static; }"), server("location /static/ { alias /srv/static/; }")],
  ["alias-regex", server("location ~ ^/files/ { alias /srv/files/; }"), server("location ~ ^/files/(.*)$ { alias /srv/files/$1; }")],
  ["root-double", server("location /static/ { root /srv/static; }"), server("location /static/ { root /srv; }")],
  ["no-root", server("location / { root /srv; }\nlocation /img/ { expires 30d; }"), server("root /srv;\nlocation / { index a.html; }\nlocation /img/ { expires 30d; }")],
  ["mime", `events {}\nhttp { ${server("root /srv;")} }`, `events {}\nhttp { include /etc/nginx/mime.types; ${server("root /srv;")} }`],
  ["autoindex", server("location /pub/ { alias /pub/; autoindex on; }"), server("location /pub/ { alias /pub/; autoindex off; }")],
  ["dotfiles", server("root /srv;"), server("root /srv;\nlocation ~ /\\.(?!well-known/) { deny all; }")],
  ["dotfiles", server("root /srv;\nlocation ~ \\.php$ { return 404; }"), server("root /srv;\nlocation ~ (^|/)\\. { deny all; }")],
  ["php-script", server("location ~ \\.php$ { try_files $uri =404; include fastcgi_params; fastcgi_pass php:9000; }"), server("location ~ \\.php$ { try_files $uri =404; include fastcgi.conf; fastcgi_pass php:9000; }")],
  ["php-missing", server("location ~ \\.php$ { include fastcgi.conf; fastcgi_pass php:9000; }"), server("location ~ \\.php$ { include snippets/fastcgi-php.conf; fastcgi_pass php:9000; }")],
  ["ssl-on", "server { listen 443; ssl on; ssl_certificate a; ssl_certificate_key b; }\n", "server { listen 443 ssl; ssl_certificate a; ssl_certificate_key b; }\n"],
  ["no-ssl", "server { listen 443; ssl_certificate a; ssl_certificate_key b; }\n", "server { listen 443 ssl; ssl_certificate a; ssl_certificate_key b; }\n"],
  ["no-cert", "server { listen 443 ssl; return 200; }\n", "server { listen 443 ssl default_server; ssl_reject_handshake on; }\n"],
  ["no-key", "server { listen 443 ssl; ssl_certificate a; }\n", "ssl_certificate_key b;\nserver { listen 443 ssl; ssl_certificate a; }\n"],
  ["old-tls", server("ssl_protocols TLSv1 TLSv1.2;"), server("ssl_protocols TLSv1.2 TLSv1.3;")],
  ["http2", "server { listen 443 ssl http2; ssl_certificate a; ssl_certificate_key b; }\n", "server { listen 443 ssl; http2 on; ssl_certificate a; ssl_certificate_key b; }\n"],
  ["redirect-loop", "server { listen 80; listen 443 ssl; server_name a.com; ssl_certificate a; ssl_certificate_key b; return 301 https://$host$request_uri; }\n", "server { listen 80; listen 443 ssl; server_name a.com; ssl_certificate a; ssl_certificate_key b; return 301 https://www.a.com$request_uri; }\n"],
  ["no-redirect", "server { listen 443 ssl; ssl_certificate a; ssl_certificate_key b; }\n", "server { listen 80; return 301 https://$host$request_uri; }\nserver { listen 443 ssl; ssl_certificate a; ssl_certificate_key b; }\n"],
  ["uri-redirect", server("return 301 https://$host$uri;"), server("return 301 https://$host$request_uri;")],
  ["if", server("location / { if ($a) { add_header X y; } return 200; }"), server("location / { if ($a) { return 403; } return 200; }")],
  ["if-file", server("location / { if (!-e $request_filename) { rewrite ^ /index.php last; } }"), server("location / { try_files $uri /index.php; }")],
  ["body-size", "location / { proxy_pass http://a.example.org; }\n", "client_max_body_size 5m;\nlocation / { proxy_pass http://a.example.org; }\n"],
  ["tokens", "events {}\nhttp { include mime.types; }\n", "events {}\nhttp { include mime.types; server_tokens off; }\n"],
];

describe("checkNginx", () => {
  it.each(cases)("finds %s, and leaves the right version alone", (id, bad, good) => {
    expect(ids(bad)).toContain(id);
    expect(ids(good)).not.toContain(id);
  });

  it("has nothing to say about a sound reverse proxy", () => {
    const good = `server {\n  listen 80;\n  server_name example.com;\n  return 301 https://$host$request_uri;\n}\nserver {\n  listen 443 ssl;\n  http2 on;\n  server_name example.com;\n  ssl_certificate /a.pem;\n  ssl_certificate_key /a.key;\n  client_max_body_size 20m;\n  location / {\n    proxy_pass http://app:3000;\n    ${proxy.replace(/\n/g, "\n    ")}\n  }\n}\n`;
    const result = checkNginx(good);
    expect(result).toMatchObject({ findings: [], servers: 2, locations: 1 });
    expect("error" in result ? [] : result.passed).toHaveLength(3);
  });

  it("points at the line that needs the semicolon", () => {
    expect(finding(server("root /srv # files\nindex a.html;"), "semicolon")).toMatchObject({ line: 5, title: "No semicolon after root" });
  });
});

describe("the corrected file", () => {
  const change = (text: string, id: string) => {
    const out = fix(text, id);
    expect(out, id).not.toBe(text);
    return out;
  };

  it("adds semicolons before a comment, and removes stray ones", () => {
    expect(change(server("root /srv # files\nindex a.html;"), "semicolon")).toContain("root /srv; # files\n");
    expect(change(server("location / { return 200; };"), "stray-semicolon")).toContain("return 200; }\n");
  });

  it("closes the alias gap and the double slash on the location line", () => {
    expect(change(server("location /static { alias /srv/static/; }"), "alias-traversal")).toContain("location /static/ { alias /srv/static/; }");
    expect(change(server('location "/api" { proxy_pass http://app:3000/; }'), "proxy-slash")).toContain('location "/api/" {');
  });

  it("copies the outer headers instead of dropping them", () => {
    const out = change(server(`add_header X-Frame-Options DENY always;\nlocation /a {\n    add_header Cache-Control "no-store";\n    return 200;\n}`), "header-lost");
    expect(out).toContain('        add_header Cache-Control "no-store";\n        add_header X-Frame-Options DENY always;\n');
  });

  it("keeps the outer proxy headers when it adds the missing ones", () => {
    const out = change(server("proxy_set_header X-Request-Id $request_id;\nlocation / {\n    proxy_pass http://app;\n}"), "proxy-headers");
    expect(out).toContain("        proxy_pass http://app;\n        proxy_set_header X-Request-Id $request_id;\n        proxy_set_header Host $host;\n");
    expect(ids(out)).not.toContain("proxy-header-lost");
  });

  it("moves ssl and http2 to where they belong now", () => {
    expect(change("server {\n  listen 80;\n  listen 443;\n  ssl on;\n  ssl_certificate a;\n  ssl_certificate_key b;\n}\n", "ssl-on")).toContain("listen 80;\n  listen 443 ssl;\n  ssl_certificate a;");
    expect(change("server {\n  listen 443 ssl http2;\n  listen [::]:443 ssl http2;\n  ssl_certificate a;\n  ssl_certificate_key b;\n}\n", "http2")).toContain("listen 443 ssl;\n  listen [::]:443 ssl;\n  http2 on;\n");
  });

  it("keeps Windows line endings", () => {
    const out = change(server("location ~ \\.php$ {\n    include fastcgi_params;\n    fastcgi_pass php:9000;\n}").replace(/\n/g, "\r\n"), "php-script");
    expect(out).toContain("fastcgi_pass php:9000;\r\n        fastcgi_param SCRIPT_FILENAME $document_root$fastcgi_script_name;\r\n");
    expect(out.replace(/\r\n/g, "")).not.toContain("\n");
  });

  it("does not touch a redirect that adds to the path", () => {
    expect(planFixes(server("return 301 https://example.org/old$uri;"), NGINX_FIXES, nginxFindingIds).map((o) => o.id)).not.toContain("uri-redirect");
    expect(change(server("return 301 https://$host$uri$is_args$args;"), "uri-redirect")).toContain("https://$host$request_uri;");
  });

  it("leaves every example readable, and never adds a finding it did not promise", () => {
    for (const [id, bad] of cases) {
      const out = fix(bad);
      expect(error(out), id).toBe("");
      const before = ids(bad);
      if (NGINX_FIXES.some((f) => f.targets.includes(id)) && out !== bad) expect(ids(out).length, id).toBeLessThanOrEqual(before.length);
    }
  });
});
