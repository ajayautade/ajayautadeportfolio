import { describe, expect, it } from "vitest";
import { normalisePath, traceRequest } from "./nginx-route";

const trace = (text: string, url: string) => {
  const route = traceRequest(text, url);
  if ("error" in route) throw new Error(route.error);
  return route;
};
const outcome = (text: string, url: string) => trace(text, url).outcome.text;
const winner = (text: string, url: string) => trace(text, url).steps.filter((s) => s.title.startsWith("location")).map((s) => s.title);

/** The example in nginx's own documentation of location. */
const DOCS = `server {
  location = / { return 200 A; }
  location / { return 200 B; }
  location /documents/ { return 200 C; }
  location ^~ /images/ { return 200 D; }
  location ~* \\.(gif|jpg|jpeg)$ { return 200 E; }
}`;

describe("choosing a location", () => {
  it.each([
    ["/", "A"],
    ["/index.html", "B"],
    ["/documents/document.html", "C"],
    ["/images/1.gif", "D"],
    ["/documents/1.jpg", "E"],
    ["/documents/1.JPG", "E"],
  ])("sends %s to configuration %s, as the documentation says", (url, letter) => {
    expect(outcome(DOCS, url)).toBe(`Answers 200 OK with "${letter}"`);
  });

  it("takes the first regex that matches, in the order written", () => {
    const text = "server { location ~ ^/a { return 200 1; } location ~ ^/ab { return 200 2; } }";
    expect(outcome(text, "/abc")).toContain('"1"');
  });

  it("looks inside nested locations before the outer regexes", () => {
    const text = "server { location /a/ { location ~ \\.txt$ { return 200 in; } return 200 a; } location ~ \\.txt$ { return 200 out; } }";
    expect(outcome(text, "/a/x.txt")).toContain('"in"');
    expect(outcome(text, "/b/x.txt")).toContain('"out"');
    expect(outcome(text, "/a/x")).toContain('"a"');
  });

  it("explains why a regex beat a longer prefix", () => {
    const step = trace("server { location /static/ { root /a; } location ~ \\.css$ { return 404; } }", "/static/a.css").steps.at(-1);
    expect(step?.detail).toContain("a regex beats the prefix /static/ (line 1)");
  });
});

describe("the address asked of the app", () => {
  const to = (location: string, pass: string, url: string, more = "") => outcome(`server { location ${location} { ${more} proxy_pass ${pass}; } }`, url).replace("Asks the app for ", "");

  it.each([
    ["/api/", "http://app:3000/", "/api/users?x=1", "http://app:3000/users?x=1"],
    ["/api/", "http://app:3000", "/api/users", "http://app:3000/api/users"],
    ["/api", "http://app:3000/", "/api/users", "http://app:3000//users"],
    ["/api/", "http://app:3000/v1", "/api/users", "http://app:3000/v1users"],
    ["/api/", "http://app:3000/v1/", "/api/a%20b", "http://app:3000/v1/a%20b"],
    ["~ ^/api/(.*)$", "http://app:3000/$1", "/api/users", "http://app:3000/users"],
    ["~ ^/api/", "http://app:3000", "/api/users", "http://app:3000/api/users"],
  ])("location %s with proxy_pass %s turns %s into %s", (location, pass, url, expected) => {
    expect(to(location, pass, url)).toBe(expected);
  });

  it("uses the path that rewrite ... break left", () => {
    expect(to("/api/", "http://app:3000", "/api/users?x=1", "rewrite ^/api/(.*)$ /$1 break;")).toBe("http://app:3000/users?x=1");
  });

  it("fills in a variable set in the file, and names the servers of an upstream", () => {
    expect(to("/", "http://$app:3000", "/a", "set $app web;")).toBe("http://web:3000/a");
    expect(trace("upstream app { server a:1; server b:1; }\nserver { location / { proxy_pass http://app; } }", "/").steps.at(-1)?.detail).toBe("One of a:1, b:1.");
  });

  it("knows the redirect nginx makes for the path without its slash", () => {
    const text = "server { location /api/ { proxy_pass http://app/; } location / { return 404; } }";
    expect(outcome(text, "/api")).toContain("301 redirect to /api/");
    expect(outcome(text.replace("server {", "server { location = /api { return 200; }"), "/api")).toContain("200");
  });
});

describe("files", () => {
  it("tells root from alias", () => {
    expect(outcome("server { location /s/ { root /srv; } }", "/s/a.css")).toContain("/srv/s/a.css");
    expect(outcome("server { location /s/ { alias /srv/; } }", "/s/a.css")).toContain("/srv/a.css");
    expect(outcome("server { location /s { alias /srv/; } }", "/s../secret")).toContain("/srv/../secret");
  });

  it("follows try_files to the page of a single-page app", () => {
    const route = trace("server { root /srv; location / { try_files $uri $uri/ /index.html; } }", "/about");
    expect(route.steps.some((s) => s.title.includes("/srv/about, then /srv/about/"))).toBe(true);
    expect(route.outcome.text).toBe("Sends the file /srv/index.html");
  });

  it("follows try_files to PHP, to a named location and to a status", () => {
    const php = "server { root /srv; location / { try_files $uri /index.php?$args; } location ~ \\.php$ { fastcgi_pass php:9000; } }";
    expect(winner(php, "/shop?id=1")).toEqual(["location /", "location ~ \\.php$"]);
    expect(outcome(php, "/shop?id=1")).toBe("Passes it to php:9000 to run /srv/index.php");
    expect(outcome("server { root /srv; location / { try_files $uri @app; } location @app { proxy_pass http://app; } }", "/a?b=1")).toBe("Asks the app for http://app/a?b=1");
    expect(outcome("server { root /srv; location / { try_files $uri =404; } }", "/a")).toContain("404 Not Found");
  });

  it("does not run in circles", () => {
    expect(outcome("server { location / { rewrite ^ /a last; } }", "/")).toContain("circle");
  });
});

describe("choosing a server", () => {
  const sites = `server { listen 80; server_name example.com www.example.com; return 301 https://$host$request_uri; }
server { listen 443 ssl; server_name example.com; return 200 exact; }
server { listen 443 ssl; server_name *.example.com; return 200 wild; }
server { listen 443 ssl default_server; server_name _; return 444; }`;

  it("goes by port, then name, then default", () => {
    expect(outcome(sites, "http://www.example.com/a?b=1")).toBe("301 redirect to https://www.example.com/a?b=1");
    expect(outcome(sites, "https://example.com/")).toContain("exact");
    expect(outcome(sites, "https://shop.example.com/")).toContain("wild");
    expect(outcome(sites, "https://other.org/")).toContain("444");
    expect(outcome(sites, "http://example.com:8080/")).toBe("Nothing here listens on port 8080, only on 80 and 443");
  });

  it("applies the ifs that certbot writes", () => {
    const text = "server { listen 80; server_name a.com b.com; if ($host = a.com) { return 301 https://$host$request_uri; } return 404; }";
    expect(outcome(text, "http://a.com/x")).toBe("301 redirect to https://a.com/x");
    expect(outcome(text, "http://b.com/x")).toContain("404");
  });

  it("says when an if depends on something else, and when access is limited", () => {
    const route = trace("server { listen 80; location / { if ($http_user_agent ~ bot) { return 403; } allow 10.0.0.0/8; deny all; proxy_pass http://app; } }", "/");
    expect(route.notes).toHaveLength(2);
    expect(outcome("server { location / { deny all; root /a; } }", "/x")).toContain("403");
  });
});

describe("what people type", () => {
  it("cleans the path the way nginx does", () => {
    expect(normalisePath("/a//b/./c/../d%20e")).toBe("/a/b/d e");
    expect(normalisePath("/a/..")).toBe("/");
    expect(normalisePath("/../etc")).toBeNull();
    expect(normalisePath("/a/")).toBe("/a/");
  });

  it("explains input it cannot use", () => {
    const text = "server { listen 80; }";
    expect(traceRequest(text, "")).toHaveProperty("error");
    expect(traceRequest(text, "ftp://a.com/")).toHaveProperty("error");
    expect(traceRequest("upstream a { server b; }", "/")).toHaveProperty("error");
    expect(trace("location /a { return 204; }", "/a/b").outcome.text).toContain("204");
  });
});
