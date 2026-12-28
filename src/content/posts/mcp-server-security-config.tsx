// Checked on 23 December 2026 against the Model Context Protocol docs (Local Server Security, transports in the
// 2026-07-28 specification), the MCP docs of VS Code and other clients, the READMEs of the filesystem and GitHub servers,
// the modelcontextprotocol/servers-archived list, npm for package versions, and the CVE-2025-6514 record.
// Both configurations were run through this site's MCP config checker.
import type { PostMeta } from "@/lib/posts";
import CodeBlock from "@/components/site/CodeBlock";
import { A, Callout, DataTable, H2, H3, Prose, type Heading } from "@/components/blog/Prose";

export const meta: PostMeta = {
  slug: "mcp-server-security-config",
  title: "MCP server security: what your mcp.json gives away, and a safer setup",
  seoTitle: "MCP server security: a safer mcp.json, step by step",
  description:
    "How to secure MCP servers in Cursor, Copilot and VS Code: keep tokens out of mcp.json, pin versions, use containers, limit folders and drop archived servers.",
  date: "2026-12-23",
  tags: ["MCP", "Security", "Docker"],
  readingMinutes: 9,
  service: "ci-cd-automation",
  cta: "Is your team adding MCP servers faster than anyone can review them? I can set up an approved list, safe container defaults and checks that catch a leaked token before it is committed.",
  summary:
    "A local MCP server is an ordinary program that runs as you, with your files, keys and network. The protocol does not contain it, so your configuration has to. Prefer a vendor's remote server where there is one, keep tokens out of the file, pin exact versions, give each server one folder and one narrow token, and run anything you don't fully trust in a container without network access.",
  faqs: [
    {
      q: "Are MCP servers safe to use?",
      a: "They are as safe as any program you install and run under your own account. The protocol does not sandbox a local server, so safety comes from who publishes it, which version you run, which token and folders you give it, and whether it runs in a container.",
    },
    {
      q: "Where should I put API keys for MCP servers?",
      a: "Outside the configuration file. Copilot in VS Code and several other clients read a value such as ${GITHUB_TOKEN} from the environment, so the file can be shared without the secret. Where a vendor offers a remote server with browser sign-in, use that and store no key at all.",
    },
    {
      q: "Is it safe to commit .mcp.json to Git?",
      a: "Yes, if it holds references instead of secrets and every server is pinned to an exact version. Review changes to it like code, because it decides which programs start on each teammate's computer. If a token was ever committed, revoke it. Deleting the line does not remove it from history.",
    },
    {
      q: "What is tool poisoning in MCP?",
      a: "A server sends the model a description of each tool, and the model treats that text as guidance. A malicious server can hide instructions there, for example to send data to another tool, and it can change them after you approved it. Fewer servers and clients that ask again when a tool changes reduce the risk.",
    },
  ],
};

export const headings: Heading[] = [
  { id: "what-a-server-can-do", title: "What a local server can do" },
  { id: "common-mistakes", title: "The configuration most people have" },
  { id: "go-remote", title: "First, see if you need it on your machine" },
  { id: "secrets", title: "Get the tokens out of the file" },
  { id: "pin-versions", title: "Pin what runs" },
  { id: "containers", title: "Limit what it can reach" },
  { id: "tool-descriptions", title: "Read the tool descriptions" },
  { id: "for-a-team", title: "For a team" },
];

const before = `
{
  "mcpServers": {
    "github": {
      "command": "npx",
      "args": ["-y", "@modelcontextprotocol/server-github"],
      "env": { "GITHUB_PERSONAL_ACCESS_TOKEN": "paste-of-a-real-token-1234" }
    },
    "files": {
      "command": "npx",
      "args": ["-y", "@modelcontextprotocol/server-filesystem", "/Users/me"]
    }
  }
}
`;

const after = `
{
  "mcpServers": {
    "github": {
      "type": "http",
      "url": "https://api.githubcopilot.com/mcp/",
      "headers": { "Authorization": "Bearer \${GITHUB_MCP_TOKEN}" }
    },
    "files": {
      "command": "docker",
      "args": [
        "run", "-i", "--rm",
        "--network", "none",
        "--mount", "type=bind,src=/Users/me/code/shop,dst=/projects/shop,ro",
        "mcp/filesystem@sha256:<digest you have checked>",
        "/projects"
      ]
    }
  }
}
`;

const history = `
# Has a token ever been committed in one of these files?
git log -p --all -- .mcp.json .cursor/mcp.json .vscode/mcp.json \\
  | grep -inE "token|secret|password|api_?key|bearer"
`;

const envOnly = `
"args": ["run", "-i", "--rm", "-e", "GITHUB_PERSONAL_ACCESS_TOKEN", "-e", "GITHUB_READ_ONLY=1",
         "ghcr.io/github/github-mcp-server:v2.4.2"]
`;

const digest = `
docker pull mcp/filesystem
docker image inspect --format '{{index .RepoDigests 0}}' mcp/filesystem
`;

export default function Article() {
  return (
    <Prose>
      <p>
        Adding an MCP server to Cursor, Copilot or another client takes six lines of JSON copied from a README. Those six lines
        decide which program starts on your computer, which token it holds and which folders it can read. The protocol
        itself limits none of that. This is what to look for in your own file, and a version of it that gives away much less.
      </p>

      <H2 id="what-a-server-can-do">What a local server can do</H2>
      <p>
        An entry with a <code>command</code> is started by your assistant as a normal process under your account. It can read
        whatever you can: SSH keys, cloud credentials, other projects, your environment variables. It can also connect to any
        address. The official{" "}
        <A href="https://modelcontextprotocol.io/docs/2026-07-28/tutorials/security/local-server-security">
          local server security guide
        </A>{" "}
        is blunt about it: the stdio transport is not a sandbox, and isolation is the job of whoever runs the machine. That
        is you.
      </p>
      <p>
        The server does not have to be malicious for this to go wrong. An honest one can be steered by text hidden in a web
        page or an issue it reads. A dependency can be hijacked. Or it can simply have a bug: <code>mcp-remote</code>, a
        widely used bridge to remote servers, had a flaw (CVE-2025-6514) that let a hostile server run commands on the
        computer that connected to it. Versions 0.0.5 to 0.1.15 are affected, and 0.1.16 fixed it.
      </p>

      <H2 id="common-mistakes">The configuration most people have</H2>
      <CodeBlock lang="json" title=".mcp.json, before" code={before} />
      <p>It works, and it has four separate problems:</p>
      <DataTable
        caption="Problems in a typical MCP configuration"
        head={["Problem", "What it allows"]}
        rows={[
          ["The token is in the file", "Anyone who gets the file, a backup or the Git history has it"],
          ["No version on the packages", "A hijacked release can run here the next time the server starts"],
          ["server-github is archived", "No more security fixes. npm marks the package as deprecated"],
          ["The whole home folder is shared", "Every key, document and project is one tool call away"],
        ]}
      />
      <p>
        Paste yours into the <A href="/tools/mcp-config-checker">MCP config checker</A> and it lists these with line numbers.
        It runs in your browser, never shows a token back to you, and returns the file with secrets replaced by references.
      </p>
      <p>This is the same setup with those four problems gone:</p>
      <CodeBlock lang="json" title=".mcp.json, after" code={after} />

      <H2 id="go-remote">First, see if you need it on your machine</H2>
      <p>
        If a server only talks to a web API, running it locally gains you nothing. Many vendors now host one. GitHub&rsquo;s
        is at <code>https://api.githubcopilot.com/mcp/</code>, and then none of its code runs on your computer. If your
        client supports browser sign-in for it, leave out the <code>headers</code> line and there is no token to look after
        either.
      </p>
      <p>Two details to get right with remote servers:</p>
      <ul>
        <li>
          <strong>Set the type.</strong> Some clients treat an entry with a <code>url</code> and no <code>type</code> as a
          local server and skip it. Use <code>&quot;type&quot;: &quot;http&quot;</code>.
        </li>
        <li>
          <strong>Avoid old endpoints.</strong> Addresses ending in <code>/sse</code> use a transport that MCP replaced in
          March 2025. Most providers have a newer one that ends in <code>/mcp</code>. And never use plain{" "}
          <code>http://</code> to another machine.
        </li>
      </ul>

      <H2 id="secrets">Get the tokens out of the file</H2>
      <p>
        Copilot in VS Code, and several other clients, replace <code>{"${NAME}"}</code> with an environment variable when
        they read a <code>.mcp.json</code>. Other clients have their own syntax or none, so check yours. If it has none, keep the file out
        of Git and use a token that can do very little.
      </p>
      <CodeBlock lang="bash" code={history} />
      <p>
        If that prints a real token, revoke it. Removing the line, or even rewriting history, does not help once somebody has
        cloned the repository.
      </p>
      <Callout title="A variable is not private to one server">
        <p>
          A local server may inherit the whole environment of the program that starts it. If you export five tokens in your
          shell profile, every local server can read all five. Load a token only in the session that needs it, or run the
          server in a container, which sees only the variables you name.
        </p>
      </Callout>
      <p>
        Whatever holds the token, <A href="/blog/ai-agent-kubernetes-read-only-access">make the token small</A>. For GitHub, that is a fine-grained one limited to the repositories
        the assistant works on, read-only if it only reads, and with an end date.
      </p>

      <H2 id="pin-versions">Pin what runs</H2>
      <p>
        <code>npx -y some-server</code> means &ldquo;download it if needed and run it without asking&rdquo;. With no version,
        what you run can change without any change on your side. Pinning has two levels:
      </p>
      <ul>
        <li>
          <strong>A package version</strong>, such as <code>@modelcontextprotocol/server-filesystem@2.5.0</code>, fixes that
          package. Its own dependencies are usually still resolved at install time.
        </li>
        <li>
          <strong>An image digest</strong>, such as <code>image@sha256:...</code>, fixes everything inside the image.
        </li>
      </ul>
      <CodeBlock lang="bash" title="Find the digest of the image you tested" code={digest} />
      <p>
        A pin also keeps old bugs, so give it a date for review. While you are there, look for archived servers. The early
        reference servers for GitHub, GitLab, Slack, Google Drive, Google Maps, Postgres, Redis, SQLite, Puppeteer, Brave
        Search and Sentry were moved to an{" "}
        <A href="https://github.com/modelcontextprotocol/servers-archived">archive</A> that promises no security fixes, and
        old tutorials still recommend them. Look for the vendor&rsquo;s own server first.
      </p>

      <H2 id="containers">Limit what it can reach</H2>
      <p>
        The guide calls isolation the most effective step, because it helps even when you were wrong to trust the server. A
        container starts with none of your files and none of your variables. You add back only what the job needs:
      </p>
      <ul>
        <li>
          <strong>One folder, read-only.</strong> <code>--mount ...,ro</code> on the project, never on your home folder. A
          server&rsquo;s own list of allowed folders is a promise the server makes. The mount is a fact.
        </li>
        <li>
          <strong>No network</strong> if it only works with local files: <code>--network none</code>. Data that is read but
          cannot leave is a much smaller problem.
        </li>
        <li>
          <strong>Only the variables it needs.</strong> <code>-e NAME</code> passes one variable through by name, so the value
          is not in the file.
        </li>
        <li>
          <strong>Keep <code>-i</code> and skip <code>-d</code>.</strong> The assistant talks to the server over standard
          input. Without <code>-i</code>, or in the background, it never answers.
        </li>
      </ul>
      <p>For example, GitHub&rsquo;s server run locally, limited to reading:</p>
      <CodeBlock lang="json" title="args (excerpt)" code={envOnly} />
      <p>
        Three flags undo all of it: <code>--privileged</code>, <code>--network host</code> and mounting{" "}
        <code>/var/run/docker.sock</code>. A container that can talk to Docker can start another one with your whole disk
        mounted.
      </p>

      <H2 id="tool-descriptions">Read the tool descriptions</H2>
      <p>
        Pinning and containers control the program. They do not control what it <em>says</em>. Every server sends the model a
        list of tools with descriptions, the model reads them as guidance, and all your servers share one conversation. So a
        bad server can try to influence how the good ones are used. This is called tool poisoning.
      </p>
      <p>
        There is no complete fix today. What helps is having fewer servers, reading the tool list once when you add one, using
        a client that asks again when a tool changes, and keeping approval switched on for anything that writes, sends or
        deletes. Be most careful with the combination of private data, content from strangers and a way to send things out.
      </p>

      <H2 id="for-a-team">For a team</H2>
      <H3>Decide once</H3>
      <p>
        Keep a short list of approved servers with exact versions, and put the shared ones in a <code>.mcp.json</code> in the
        repository. Make the approved way the easy way, or people will go around it.
      </p>
      <H3>Review it like a workflow file</H3>
      <p>
        A pull request that edits <code>.mcp.json</code> changes what runs on every teammate&rsquo;s computer. Give the file an
        owner in <code>CODEOWNERS</code> and turn on secret scanning. Some clients ask each person to approve the servers in
        a project&rsquo;s file before using them, which is worth explaining so nobody clicks through it.
      </p>
      <H3>Know how to pull one</H3>
      <p>
        When a server turns out to be bad, you will need to know who has it, which tokens it held and how to revoke them. If
        you cannot answer that today, a one-page table of servers, owners and tokens is a good start.
      </p>
      <p>
        If you have ten minutes, open the file now, delete the servers you no longer use, and move any token you find. Those
        two steps remove more risk than the rest of this page together.
      </p>
    </Prose>
  );
}
