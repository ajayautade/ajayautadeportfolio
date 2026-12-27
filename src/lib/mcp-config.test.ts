import { describe, expect, it } from "vitest";
import { JsonError, parseJsonc } from "./jsonc";
import { checkMcpConfig, type McpReport } from "./mcp-config";

function check(config: unknown): McpReport {
  const result = checkMcpConfig(typeof config === "string" ? config : JSON.stringify(config, null, 2));
  if ("error" in result) throw new Error(result.error);
  return result;
}
const one = (server: unknown) => check({ mcpServers: { demo: server } });
const ids = (server: unknown) => one(server).findings.map((f) => f.id);
const errorOf = (text: string) => {
  const result = checkMcpConfig(text);
  return "error" in result ? result : { error: "" };
};
// Joined at run time so secret scanners do not flag this file.
const ghToken = "ghp_" + "a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8";
const openai = "sk-" + "proj-abcdefghijklmnopqrstuvwx1234567890";

describe("a careful configuration", () => {
  it("has nothing flagged", () => {
    const report = check({
      mcpServers: {
        files: { command: "npx", args: ["-y", "@modelcontextprotocol/server-filesystem@2.5.0", "/home/ajay/projects/shop"] },
        github: { type: "http", url: "https://api.githubcopilot.com/mcp/", headers: { Authorization: "Bearer ${GITHUB_PAT}" } },
        db: { command: "docker", args: ["run", "-i", "--rm", "-e", "DB_URL", "example/db-mcp:1.4.2"], env: { DB_URL: "${DB_URL:-postgres://localhost/dev}" } },
        git: { command: "uvx", args: ["mcp-server-git@2026.1.14", "--repository", "."] },
      },
    });
    expect(report.findings).toEqual([]);
    expect(report.fixed).toBeNull();
    expect(report.passed).toHaveLength(4);
    expect(report.servers.map((s) => s.transport)).toEqual(["stdio", "http", "stdio", "stdio"]);
  });

  it("does not take placeholders, references or ordinary settings for secrets", () => {
    for (const value of ["<your-token>", "YOUR_API_KEY", "${TOKEN}", "${env:TOKEN}", "$TOKEN", "", "xxxx", "op://vault/item/token", "AKIAIOSFODNN7EXAMPLE"]) {
      expect(ids({ command: "node", args: ["s.js"], env: { API_TOKEN: value } }), value).toEqual([]);
    }
    expect(ids({ command: "node", args: ["s.js"], env: { MAX_TOKENS: "4096", TOKEN_FILE: "/run/secrets/t", AWS_REGION: "ap-south-1", AUTH: "true", NEXT_PUBLIC_KEY: "abc123def456" } })).toEqual([]);
  });
});

describe("secrets", () => {
  it("finds them in env, headers, arguments, URLs and other fields", () => {
    expect(ids({ command: "node", args: ["s.js"], env: { GITHUB_TOKEN: ghToken } })).toEqual(["plain-secret"]);
    expect(ids({ command: "node", args: ["s.js"], env: { WHATEVER: openai } })).toEqual(["plain-secret"]);
    expect(ids({ command: "node", args: ["s.js"], env: { DB_PASSWORD: "hunter2hunter2" } })).toEqual(["plain-secret"]);
    expect(ids({ command: "node", args: ["s.js"], env: { DATABASE_URL: "postgres://app:s3cretpw@db:5432/x" } })).toEqual(["plain-secret"]);
    expect(ids({ type: "http", url: "https://x.dev/mcp", headers: { Authorization: "Bearer abcdef123456789" } })).toEqual(["plain-secret"]);
    expect(ids({ type: "http", url: "https://x.dev/mcp", headers: { "X-API-Key": "abcdef123456789" } })).toEqual(["plain-secret"]);
    expect(ids({ type: "http", url: "https://x.dev/mcp?api_key=abcdef123456" })).toEqual(["plain-secret"]);
    expect(ids({ command: "node", args: ["s.js", "--api-key", "abcdef123456"] })).toEqual(["plain-secret"]);
    expect(ids({ command: "node", args: ["s.js", "--token=abcdef123456"] })).toEqual(["plain-secret"]);
    expect(ids({ command: "node", args: ["s.js", "postgres://app:s3cretpw@db/x"] })).toEqual(["plain-secret"]);
    expect(ids({ command: "node", args: ["s.js", "--url=https://x.dev?token=abcdef123456"] })).toEqual(["plain-secret"]);
    expect(ids({ command: "node", args: ["s.js", "--header", "Authorization: Bearer abcdef123456"] })).toEqual(["plain-secret"]);
    expect(ids({ type: "http", url: "https://x.dev/mcp", oauth: { clientId: "public-id", clientSecret: "abcdef123456789" } })).toEqual(["plain-secret"]);
  });

  it("never repeats a secret in what it shows or in the corrected file", () => {
    const secrets = [ghToken, openai, "hunter2hunter2", "s3cretpw", "abcdef123456789", "q1w2e3r4t5y6", "zz99zz99zz99"];
    const report = check({
      mcpServers: {
        a: { command: "npx", args: ["-y", `git+https://${ghToken}@github.com/x/y.git`, "--token", "q1w2e3r4t5y6", "--password=zz99zz99zz99"], env: { K: openai, DB_PASSWORD: "hunter2hunter2", U: "mysql://a:s3cretpw@h/x" } },
        b: { type: "http", url: `https://x.dev/${ghToken}/mcp?key=abcdef123456789`, headers: { Authorization: "Bearer abcdef123456789" } },
      },
    });
    const everything = JSON.stringify(report);
    for (const secret of secrets) expect(everything, secret).not.toContain(secret);
  });

  it("writes a corrected file with ${VAR} references and lists the variables", () => {
    const report = one({ type: "http", url: "https://x.dev/mcp", headers: { Authorization: "Bearer abcdef123456789" } });
    expect(JSON.parse(report.fixed!.json).mcpServers.demo.headers.Authorization).toBe("Bearer ${DEMO_TOKEN}");
    expect(report.fixed!.variables).toEqual(["DEMO_TOKEN"]);
    const env = one({ command: "node", args: ["s.js"], env: { GITHUB_TOKEN: ghToken, URL: "postgres://app:s3cretpw@db/x" } });
    expect(JSON.parse(env.fixed!.json).mcpServers.demo.env).toEqual({ GITHUB_TOKEN: "${GITHUB_TOKEN}", URL: "postgres://app:${DEMO_PASSWORD}@db/x" });
    expect(check(env.fixed!.json).findings).toEqual([]);
  });

  it("gives two different secrets two variables, and a repeated one the same", () => {
    const report = one({ command: "node", args: ["s.js", "--token", "abcdef123456", "--token", "zyxwvu654321", "--token", "abcdef123456"] });
    expect(JSON.parse(report.fixed!.json).mcpServers.demo.args).toEqual(["s.js", "--token", "${DEMO_TOKEN}", "--token", "${DEMO_TOKEN_2}", "--token", "${DEMO_TOKEN}"]);
    expect(report.fixed!.variables).toEqual(["DEMO_TOKEN", "DEMO_TOKEN_2"]);
  });

  it("uses password inputs for VS Code's format and keeps the inputs already there", () => {
    const report = check({ inputs: [{ id: "old", type: "promptString" }], servers: { gh: { type: "http", url: "https://x.dev/mcp", headers: { Authorization: `Bearer ${ghToken}`, "X-Old": "${input:old}" } } } });
    const fixed = JSON.parse(report.fixed!.json);
    expect(fixed.servers.gh.headers.Authorization).toBe("Bearer ${input:gh-token}");
    expect(fixed.inputs).toEqual([{ id: "old", type: "promptString" }, { type: "promptString", id: "gh-token", description: "gh token", password: true }]);
    expect(check(report.fixed!.json).findings).toEqual([]);
    const nested = check({ mcp: { inputs: [], servers: { gh: { command: "x", env: { A_TOKEN: ghToken } } } } });
    expect(JSON.parse(nested.fixed!.json).mcp.inputs).toHaveLength(1);
  });
});

describe("what a server runs", () => {
  it("wants an exact version for packages", () => {
    const pkg = (command: string, ...args: string[]) => ids({ command, args });
    expect(pkg("npx", "-y", "some-mcp")).toEqual(["unpinned"]);
    expect(pkg("npx", "-y", "@scope/some-mcp@latest")).toEqual(["unpinned"]);
    expect(pkg("npx", "-y", "some-mcp@^1.2.3")).toEqual(["unpinned"]);
    expect(pkg("npx", "-y", "some-mcp@1")).toEqual(["unpinned"]);
    expect(pkg("npx", "--package=some-mcp@1.2.3", "bin")).toEqual([]);
    expect(pkg("npx", "-y", "some-mcp@1.2.3-beta.1")).toEqual([]);
    expect(pkg("C:\\nodejs\\npx.cmd", "-y", "some-mcp")).toEqual(["unpinned"]);
    expect(pkg("cmd", "/c", "npx", "-y", "some-mcp@1.2.3")).toEqual([]);
    expect(pkg("cmd", "/c", "npx", "-y", "some-mcp")).toEqual(["unpinned"]);
    expect(pkg("pnpm", "dlx", "some-mcp")).toEqual(["unpinned"]);
    expect(pkg("bunx", "some-mcp@1.2.3")).toEqual([]);
    expect(pkg("npx", "-y", "github:owner/repo")).toEqual(["unpinned"]);
    expect(pkg("npx", "-y", `github:owner/repo#${"a".repeat(40)}`)).toEqual([]);
    expect(pkg("npx", "./local-server")).toEqual([]);
    expect(pkg("uvx", "some-mcp")).toEqual(["unpinned"]);
    expect(pkg("uvx", "some-mcp@0.6.2")).toEqual([]);
    expect(pkg("uvx", "--python", "3.12", "--from", "some-mcp==0.6.2", "bin")).toEqual([]);
    expect(pkg("uvx", "--from", "some-mcp>=0.6", "bin")).toEqual(["unpinned"]);
    expect(pkg("uvx", "--from", "git+https://github.com/x/y", "bin")).toEqual(["unpinned"]);
    expect(pkg("uv", "tool", "run", "some-mcp@latest")).toEqual(["unpinned"]);
    expect(pkg("node", "server.js")).toEqual([]);
  });

  it("knows the archived reference servers and the mcp-remote advisory", () => {
    expect(ids({ command: "npx", args: ["-y", "@modelcontextprotocol/server-github@2025.4.8"] })).toEqual(["archived"]);
    expect(ids({ command: "uvx", args: ["mcp-server-sqlite@2025.4.25"] })).toEqual(["archived"]);
    expect(ids({ command: "npx", args: ["-y", "mcp-remote@0.1.15", "https://x.dev/mcp"] })).toEqual(["mcp-remote"]);
    expect(ids({ command: "npx", args: ["-y", "mcp-remote@0.1.16", "https://x.dev/mcp"] })).toEqual([]);
    expect(ids({ command: "npx", args: ["-y", "mcp-remote@0.19.1", "http://x.dev/mcp"] })).toEqual(["http"]);
    expect(ids({ command: "npx", args: ["-y", "mcp-remote@0.19.1", "http://localhost:3000/mcp"] })).toEqual([]);
  });

  it("reads docker run", () => {
    const docker = (...args: string[]) => ids({ command: "docker", args });
    expect(docker("run", "-i", "--rm", "x/y:1.0")).toEqual([]);
    expect(docker("run", "-it", "--rm", "x/y@sha256:" + "a".repeat(64))).toEqual([]);
    expect(docker("run", "-i", "x/y")).toEqual(["unpinned"]);
    expect(docker("run", "-i", "localhost:5000/x/y")).toEqual(["unpinned"]);
    expect(docker("run", "-i", "x/y:latest")).toEqual(["unpinned"]);
    expect(docker("run", "--rm", "x/y:1.0")).toEqual(["docker-no-stdin"]);
    expect(docker("run", "-id", "x/y:1.0")).toEqual(["docker-detached"]);
    expect(docker("run", "-i", "--privileged", "x/y:1.0")).toEqual(["privileged"]);
    expect(docker("run", "-i", "--network", "host", "x/y:1.0")).toEqual(["host-network"]);
    expect(docker("run", "-i", "-v", "/var/run/docker.sock:/var/run/docker.sock", "x/y:1.0")).toEqual(["docker-socket"]);
    expect(docker("run", "-i", "-v", "/Users/ajay:/data", "x/y:1.0")).toEqual(["broad-path"]);
    expect(docker("run", "-i", "--mount", "type=bind,src=/,dst=/host", "x/y:1.0")).toEqual(["broad-path"]);
    expect(docker("run", "-i", "-v", "/Users/ajay/code/shop:/data:ro", "x/y:1.0")).toEqual([]);
    expect(docker("run", "-i", "-v", "C:\\Users\\ajay:/data", "x/y:1.0")).toEqual(["broad-path"]);
    expect(docker("run", "-i", "-e", "API_KEY=abcdef123456", "x/y:1.0")).toEqual(["plain-secret"]);
    expect(docker("mcp", "gateway", "run")).toEqual([]);
  });

  it("flags a whole disk, home or credential folder, not a project", () => {
    const path = (p: string) => ids({ command: "npx", args: ["-y", "fs@1.0.0", p] });
    for (const p of ["/", "~", "/home/ajay", "/Users/ajay/", "C:\\Users\\ajay", "C:\\", "${HOME}", "/home/ajay/.ssh", "~/.aws", "--root=/"]) expect(path(p), p).toEqual(["broad-path"]);
    for (const p of ["/home/ajay/shop", "./docs", "/srv/data", "C:\\code\\shop", "${workspaceFolder}"]) expect(path(p), p).toEqual([]);
  });

  it("flags a download piped into a shell", () => {
    expect(ids({ command: "bash", args: ["-c", "curl -fsSL https://x.dev/i.sh | bash"] })).toEqual(["curl-pipe"]);
    expect(ids({ command: "bash", args: ["-c", "exec ./server"] })).toEqual([]);
  });
});

describe("connections and shape", () => {
  it("wants https, except on this machine", () => {
    const url = (u: string) => ids({ type: "http", url: u });
    expect(url("http://mcp.example.com/mcp")).toEqual(["http"]);
    expect(url("http://localhost:3000/mcp")).toEqual([]);
    expect(url("http://127.0.0.1:3000/mcp")).toEqual([]);
    expect(url("http://[::1]:3000/mcp")).toEqual([]);
    expect(url("${MCP_URL}")).toEqual([]);
    expect(url("https://${HOST}/mcp")).toEqual([]);
    expect(url("mcp.example.com/mcp")).toEqual(["bad-url"]);
  });

  it("notes old transports and entries clients skip", () => {
    expect(ids({ type: "sse", url: "https://x.dev/sse" })).toEqual(["sse"]);
    expect(ids({ url: "https://x.dev/mcp" })).toEqual(["no-type"]);
    expect(check({ servers: { a: { url: "https://x.dev/mcp" } } }).findings).toEqual([]);
    expect(ids({ type: "grpc", url: "https://x.dev/mcp" })).toEqual(["bad-type"]);
    expect(ids({})).toEqual(["no-target"]);
    expect(ids("npx")).toEqual(["not-an-object"]);
    expect(ids({ command: "npx -y some-mcp@1.2.3" })).toEqual(["command-with-args"]);
    expect(ids({ command: "node", args: ["s.js"], type: "http", url: "https://x.dev/mcp" })).toEqual(["both"]);
  });

  it("checks VS Code inputs", () => {
    expect(ids({ type: "http", url: "https://x.dev/mcp", headers: { Authorization: "Bearer ${input:key}" } })).toEqual(["input-elsewhere"]);
    const vscode = { servers: { a: { type: "http", url: "https://x.dev/mcp", headers: { Authorization: "Bearer ${input:key}" } } } };
    expect(check(vscode).findings.map((f) => f.id)).toEqual(["input-missing"]);
    expect(check({ ...vscode, inputs: [{ id: "key", type: "promptString" }] }).findings).toEqual([]);
  });

  it("catches whitespace, duplicate names and odd server names", () => {
    expect(ids({ type: "http", url: "https://x.dev/mcp", headers: { Authorization: "Bearer ${TOKEN}\n" } })).toEqual(["whitespace"]);
    expect(check({ mcpServers: { "my server": { command: "node", args: ["s.js"] } } }).findings.map((f) => f.id)).toEqual(["server-name"]);
    expect(check('{"mcpServers":{"a":{"command":"node"},\n"a":{"command":"node"}}}').findings[0]).toMatchObject({ id: "duplicate-key", line: 2 });
  });

  it("accepts comments in VS Code's file and flags them elsewhere", () => {
    expect(check('{ // mine\n "servers": { "a": { "command": "node", }, }, }').findings).toEqual([]);
    expect(check('{\n // mine\n "mcpServers": { "a": { "command": "node" } } }').findings[0]).toMatchObject({ id: "not-strict-json", line: 2 });
  });

  it("reads a bare server, a bare map of servers and VS Code's settings.json", () => {
    expect(check({ command: "node", args: ["s.js"] }).servers).toHaveLength(1);
    expect(check({ a: { command: "node" }, b: { url: "https://x.dev", type: "http" } }).servers).toHaveLength(2);
    expect(check({ mcp: { servers: { a: { command: "node" } } } }).servers).toHaveLength(1);
  });

  it("points at the line of each finding", () => {
    const text = '{\n  "mcpServers": {\n    "a": {\n      "command": "npx",\n      "args": [\n        "-y",\n        "some-mcp"\n      ]\n    }\n  }\n}';
    expect(check(text).findings[0]).toMatchObject({ id: "unpinned", line: 7, server: "a" });
  });
});

describe("input that is not a configuration", () => {
  it("says what is wrong and where", () => {
    expect(errorOf("").error).toMatch(/Paste an MCP/);
    expect(errorOf('{"mcpServers": {}}').error).toMatch(/no servers/);
    expect(errorOf('{"mcpServers": []}').error).toMatch(/not a list/);
    expect(errorOf("[]").error).toMatch(/object/);
    expect(errorOf('{"name": "x"}').error).toMatch(/No servers found/);
    expect(errorOf('{\n "mcpServers": {\n  "a": { "command": "node" }\n  "b": {}\n }}')).toMatchObject({ line: 3 });
    expect(errorOf('{\n"mcpServers": {').error).toMatch(/never closed/);
    expect(errorOf("{'mcpServers': {}}").error).toMatch(/Single quotes/);
    expect(errorOf("{“mcpServers”: {}}").error).toMatch(/Curly quotes/);
    expect(errorOf('{"a": "C:\\Users"}').error).toMatch(/backslash/);
    expect(errorOf('{"a": tru}').error).toMatch(/Expected a value/);
    expect(errorOf('{"mcpServers": {}} extra').error).toMatch(/Extra text/);
  });

  it("agrees with JSON.parse on what valid JSON means", () => {
    for (const text of ['{"a":[1,-2.5e3,true,false,null,"x\\n\\u00e9"],"b":{"c":{}}}', "[]", '"x"', "0"]) expect(() => parseJsonc(text), text).not.toThrow();
    for (const text of ['{"a"}', "{,}", "[1 2]", '{"a":01}', "[,]", '"x', "/* x", "nul", "1.2.3", '{"a":1,,}']) expect(() => parseJsonc(text), text).toThrow(JsonError);
    expect(() => parseJsonc("[".repeat(500))).toThrow(JsonError);
  });

  it("never throws, however the text is cut", () => {
    const text = JSON.stringify({ mcpServers: { a: { command: "docker", args: ["run", "-i", "-v"], env: { A: "b" } }, b: { url: 3, args: [null, 1] } } }, null, 1);
    for (let i = 0; i <= text.length; i++) expect(() => checkMcpConfig(text.slice(0, i))).not.toThrow();
  });
});

it("names the format when the configuration is TOML or YAML", () => {
  expect(checkMcpConfig('[mcp_servers.github]\ncommand = "npx"')).toEqual({ error: expect.stringContaining("TOML") });
  expect(checkMcpConfig("mcpServers:\n  a:\n    command: npx")).toEqual({ error: expect.stringContaining("YAML") });
});
