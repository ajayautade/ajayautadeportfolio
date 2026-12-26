"use client";

import Link from "next/link";
import { useMemo, useRef, useState } from "react";
import { ArrowRight } from "lucide-react";
import BookCallButton from "@/components/site/BookCallButton";
import CodeBlock from "@/components/site/CodeBlock";
import CopyButton from "@/components/site/CopyButton";
import { checkMcpConfig, type McpFinding, type McpReport, type Severity } from "@/lib/mcp-config";
import { contactHref } from "@/lib/share";
import { trackEvent } from "@/lib/track";
import InputProblem from "./InputProblem";
import PasteBox, { LineLink, thingsToLookAt, useHandOff } from "./PasteBox";

const EXAMPLES: { label: string; text: string }[] = [
  {
    label: "Needs work",
    text: `{
  "mcpServers": {
    "github": {
      "command": "npx",
      "args": ["-y", "@modelcontextprotocol/server-github"],
      "env": {
        "GITHUB_PERSONAL_ACCESS_TOKEN": "paste-of-a-real-token-1234"
      }
    },
    "files": {
      "command": "npx",
      "args": ["-y", "@modelcontextprotocol/server-filesystem", "/Users/me"]
    },
    "tickets": {
      "url": "http://mcp.example.com/sse",
      "headers": { "Authorization": "Bearer 4f9c2e71aa03" }
    }
  }
}`,
  },
  {
    label: "Pinned and scoped",
    text: `{
  "mcpServers": {
    "files": {
      "command": "npx",
      "args": ["-y", "@modelcontextprotocol/server-filesystem@2.5.0", "/Users/me/code/shop"]
    },
    "tickets": {
      "type": "http",
      "url": "https://mcp.example.com/mcp",
      "headers": { "Authorization": "Bearer \${TICKETS_TOKEN}" }
    }
  }
}`,
  },
  {
    label: "Docker",
    text: `{
  "mcpServers": {
    "database": {
      "command": "docker",
      "args": [
        "run", "--rm", "--network", "host",
        "-v", "/var/run/docker.sock:/var/run/docker.sock",
        "example/db-mcp:latest"
      ]
    }
  }
}`,
  },
  {
    label: "VS Code",
    text: `{
  // .vscode/mcp.json
  "servers": {
    "tickets": {
      "type": "http",
      "url": "https://mcp.example.com/mcp",
      "headers": { "Authorization": "Bearer 4f9c2e71aa03" }
    }
  }
}`,
  },
];

const SEVERITY: Record<Severity, { label: string; className: string }> = {
  high: { label: "Fix", className: "bg-text-primary text-bg" },
  medium: { label: "Should fix", className: "" },
  low: { label: "Consider", className: "bg-transparent border border-border-strong" },
};

const TRANSPORT = { stdio: "Runs on this computer", http: "Remote, HTTP", sse: "Remote, SSE", ws: "Remote, WebSocket", unknown: "Not usable" } as const;

function markdown(report: McpReport, counts: Record<Severity, number>) {
  const place = (f: McpFinding) => [f.server && `\`${f.server}\``, f.line && `line ${f.line}`].filter(Boolean).join(", ");
  return [
    `**MCP configuration check**: ${report.servers.length} servers, ${counts.high} to fix, ${counts.medium} should fix, ${counts.low} to consider.`,
    "",
    ...report.findings.map((f) => `- **${SEVERITY[f.severity].label}**${place(f) ? ` (${place(f)})` : ""}: ${f.title}. ${f.detail}`),
  ].join("\n");
}

export default function McpConfigChecker() {
  const [input, setInput] = useState(EXAMPLES[0].text);
  const used = useRef(false);
  const result = useMemo(() => checkMcpConfig(input), [input]);

  function change(value: string) {
    setInput(value);
    if (!used.current) {
      used.current = true;
      trackEvent("tool_used", { tool: "mcp-config" });
    }
  }

  useHandOff("mcp-config-checker", "mcp-input", change);

  const report = "error" in result ? null : result;
  // “Expected a value, found x” only helps when the text is JSON at all
  const notJson = input.trim() !== "" && !/^\s*(?:[{[]|\/[/*])/.test(input);
  const problem = !("error" in result) ? "" : notJson ? "This is not an MCP configuration. It should be JSON that starts with {." : `${result.line ? `Line ${result.line}: ` : ""}${result.error}`;
  const count = (severity: Severity) => report?.findings.filter((f) => f.severity === severity).length ?? 0;
  const counts = { high: count("high"), medium: count("medium"), low: count("low") };

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-x-14 gap-y-12 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
      <div className="min-w-0">
        <PasteBox
          id="mcp-input"
          tool="mcp-config-checker"
          label="MCP configuration"
          hint=".mcp.json, .cursor/mcp.json, .vscode/mcp.json"
          placeholder="Paste your MCP configuration here"
          value={input}
          onChange={change}
          examples={EXAMPLES}
          accept=".json,.jsonc,.txt"
          rows={22}
          error={"error" in result ? problem : undefined}
          resultId="mcp-result"
          resultText={report ? thingsToLookAt(report.findings.length) : undefined}
          describedBy="mcp-privacy"
        />
        <p id="mcp-privacy" className="mt-4 text-sm text-text-tertiary">
          These files often hold real tokens, so this page has no share link, and results never repeat a value it recognises as a secret.
        </p>
      </div>

      <section aria-labelledby="mcp-result" aria-live="polite" className="min-w-0 self-start">
        <h2 id="mcp-result" className="type-eyebrow text-text-tertiary">
          Result
        </h2>
        {!report ? (
          <InputProblem id="mcp-input-error" tool="mcp-config-checker" text={input} error={problem} className="max-lg:hidden" />
        ) : (
          <>
            <p className="mt-3 type-display-md text-text-primary">
              {report.findings.length === 0 ? "Nothing to flag." : `${report.findings.length} ${report.findings.length === 1 ? "thing" : "things"} to look at`}
            </p>
            <p className="mt-2 font-mono text-sm text-text-tertiary">
              {counts.high} fix · {counts.medium} should fix · {counts.low} consider · {report.servers.length} {report.servers.length === 1 ? "server" : "servers"}
            </p>

            {report.findings.length > 0 && (
              <ol className="mt-6 border-t border-text-primary">
                {report.findings.map((f, i) => (
                  <li key={`${f.id}-${f.server ?? ""}-${f.line ?? ""}-${i}`} className="border-b border-border py-4">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className={`tech-pill ${SEVERITY[f.severity].className}`}>{SEVERITY[f.severity].label}</span>
                      {f.line && <LineLink inputId="mcp-input" line={f.line} />}
                      {f.server && <span className="min-w-0 font-mono text-xs text-text-tertiary [overflow-wrap:anywhere]">{f.server}</span>}
                    </div>
                    <p className="mt-2 type-card-title text-text-primary [overflow-wrap:anywhere]">{f.title}</p>
                    <p className="mt-1 text-sm text-text-secondary [overflow-wrap:anywhere]">{f.detail}</p>
                  </li>
                ))}
              </ol>
            )}

            {report.fixed && (
              <div className="mt-8">
                <h3 className="type-eyebrow text-text-tertiary">The same file without the secrets</h3>
                <CodeBlock lang="json" title="mcp.json" download="mcp.json" code={report.fixed.json} />
                <p className="text-sm text-text-secondary">
                  {report.fixed.style === "input"
                    ? "VS Code asks for each value the first time and keeps it in its secret storage. Its newer Copilot format has no inputs and uses ${NAME} environment variables."
                    : `Set ${report.fixed.variables.join(", ")} as environment variables where the client starts. GitHub Copilot and several other clients fill in \${NAME} references; check that yours does.`}{" "}
                  Only secrets were changed: versions, folders and addresses above are still yours to fix.
                </p>
              </div>
            )}

            <h3 className="mt-8 type-eyebrow text-text-tertiary">What each server is</h3>
            <dl className="mt-3 border-t border-border">
              {report.servers.map((server) => (
                <div key={`${server.name}-${server.line}`} className="border-b border-border py-3">
                  <dt className="font-medium text-text-primary [overflow-wrap:anywhere]">
                    {server.name} <span className="ml-1 text-sm font-normal text-text-tertiary">{TRANSPORT[server.transport]}</span>
                  </dt>
                  {server.target && <dd className="mt-1 font-mono text-xs text-text-secondary [overflow-wrap:anywhere]">{server.target}</dd>}
                </div>
              ))}
            </dl>

            {report.passed.length > 0 && (
              <>
                <h3 className="mt-8 type-eyebrow text-text-tertiary">Looks right</h3>
                <ul className="mt-3 space-y-1.5 text-sm text-text-secondary">
                  {report.passed.map((p) => (
                    <li key={p} className="flex gap-2">
                      <span aria-hidden="true" className="text-text-primary">
                        ✓
                      </span>
                      {p}
                    </li>
                  ))}
                </ul>
              </>
            )}

            {report.findings.length > 0 && (
              <div className="mt-6">
                <CopyButton text={markdown(report, counts)} label="Copy findings as Markdown" />
              </div>
            )}
          </>
        )}

        {/* No share link and nothing from the file in the contact link. */}
        <div className="mt-8 border-t border-border pt-5">
          <p className="text-sm text-text-secondary">Rolling out AI assistants across a team? Book a free 30-minute call, or send me a note.</p>
          <div className="mt-4 flex flex-col gap-3 sm:flex-row sm:flex-wrap">
            <BookCallButton source="tool-mcp-config" className="btn-primary" />
            <Link href={contactHref("Something else", "I would like help setting up MCP servers safely for my team.")} className="btn-outline">
              Ask about it
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </Link>
          </div>
        </div>
      </section>
    </div>
  );
}
