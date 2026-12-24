import type { Metadata } from "next";
import Link from "next/link";
import ToolShell from "@/components/tools/ToolShell";
import McpConfigChecker from "@/components/tools/McpConfigChecker";
import { site } from "@/lib/site";
import type { Faq } from "@/lib/faq";

const title = "MCP Config Checker: Find Tokens and Risks";
const description =
  "Free MCP config checker: find plain-text tokens, unpinned packages, archived servers, http URLs and broad folders in mcp.json, with the fix for each.";
const path = "/tools/mcp-config-checker";

export const metadata: Metadata = {
  title,
  description,
  alternates: { canonical: path },
  openGraph: { title: `${title} | ${site.name}`, description, url: path },
};

const faqs: Faq[] = [
  {
    q: "Is it safe to paste an MCP config with tokens in it?",
    a: "The check runs in your browser and nothing is sent or stored, and the result never shows the token itself. The safest habit is still to replace a live token with a placeholder before you paste a config into any website.",
  },
  {
    q: "Where is the MCP config file?",
    a: "It depends on the client. Many read a .mcp.json at the root of the project, Cursor reads .cursor/mcp.json, and some desktop apps keep the file in their own settings folder. VS Code now recommends a .mcp.json at the project root, and its older format is .vscode/mcp.json with a servers list. The checker accepts both layouts.",
  },
  {
    q: "Can I use environment variables in mcp.json?",
    a: "Yes, in clients that support it, but the syntax differs. Several replace ${VAR} when they read the file, and some also accept a default as ${VAR:-default}. Check your client's documentation, then set the variable in your shell or secrets manager, and the file can be committed without the token.",
  },
  {
    q: "Does a clean result mean the MCP server is safe?",
    a: "No. The checker reads the configuration, not the server's code or the tool descriptions it sends to the model. A pinned, well-configured server can still be malicious, so read who publishes it and what access its token has.",
  },
];

const ext = { target: "_blank", rel: "noopener noreferrer" } as const;

export default function McpConfigCheckerPage() {
  return (
    <ToolShell
      slug="mcp-config-checker"
      lead="Paste an mcp.json to see what each server can run, read and leak, and get the same file back with the secrets replaced."
      description={description}
      notesHeading="What the checks look for"
      faqs={faqs}
      notes={[
        {
          title: "Secrets",
          body: (
            <>
              Tokens in <code>env</code>, <code>args</code>, headers and URLs. Known formats such as GitHub, Slack and AWS keys are
              recognised by their shape, and other values by the name of the field. The corrected file uses{" "}
              <code>{"${VARIABLE}"}</code> in their place.
            </>
          ),
        },
        {
          title: "Versions",
          body: (
            <>
              <code>npx some-server</code> can fetch a release that came out a minute ago. Pin a version you have looked at, or use a
              container image by digest, which also fixes the packages inside it.
            </>
          ),
        },
        {
          title: "Retired servers",
          body: (
            <>
              Several well-known reference servers, such as the first GitHub, Slack and Postgres ones, are{" "}
              <a href="https://github.com/modelcontextprotocol/servers-archived" {...ext}>archived</a> and get no more security fixes.
              The checker names the replacement where the vendor has one.
            </>
          ),
        },
        {
          title: "Reach",
          body: (
            <>
              A whole home folder, the Docker socket, the host network and privileged containers all turn one bad server into a bad day
              for the whole machine. Give each server one project folder, read-only where you can.
            </>
          ),
        },
        {
          title: "Mistakes that stop it working",
          body: (
            <>
              A URL with no <code>type</code>, a command and its arguments in one string, <code>docker run</code> without{" "}
              <code>-i</code>, comments in strict JSON, and the same key twice.
            </>
          ),
        },
        {
          title: "The reasons behind the rules",
          body: (
            <>
              My article on <Link href="/blog/mcp-server-security-config">MCP server security</Link> explains each risk with a safe
              configuration to copy. The official{" "}
              <a href="https://modelcontextprotocol.io/docs/2026-07-28/tutorials/security/security_best_practices" {...ext}>
                security best practices
              </a>{" "}
              cover the server&rsquo;s side.
            </>
          ),
        },
      ]}
    >
      <McpConfigChecker />
    </ToolShell>
  );
}
