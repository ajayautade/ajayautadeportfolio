/**
 * Edits that correct what the Dockerfile checker finds. They work on the lines as written, so comments
 * and layout stay. What needs knowledge the file does not hold (which version to pin, how to split the
 * build into stages, what to do with a secret) is left to the reader.
 */
import { repairJson } from "./dockerfile-rejects";
import { checkDockerfile, parseDockerfile, type Instruction } from "./dockerfile";
import { editLines, withLines, type Fix, type FindingIds, type LineEdit } from "./fixes";

export const dockerfileFindingIds: FindingIds = (text) => {
  const result = checkDockerfile(text);
  return "error" in result ? null : result.findings.map((f) => f.id);
};

/** An instruction with the lines it covers, [start, end), counted from 0. */
interface Span extends Instruction {
  start: number;
  end: number;
  heredoc: boolean;
}

function spans(lines: string[]): Span[] {
  const instructions = parseDockerfile(lines.join("\n"));
  return instructions.map((instruction, i) => {
    const start = instruction.line - 1;
    const limit = i + 1 < instructions.length ? instructions[i + 1].line - 1 : lines.length;
    const heredoc = instruction.args.includes("\n") || (/<<-?["']?[A-Za-z_]/.test(instruction.args) && ["RUN", "COPY", "ADD"].includes(instruction.op));
    let end = start + 1;
    if (heredoc) {
      end = limit;
      while (end > start + 1 && /^\s*(#.*)?$/.test(lines[end - 1])) end--;
    } else {
      // A line ending in a backslash goes on, past any comment lines in between
      for (let k = start; k < limit; k++) {
        const line = lines[k].trim();
        if (k > start && line.startsWith("#")) continue;
        end = k + 1;
        if (!line.endsWith("\\")) break;
      }
    }
    return { ...instruction, start, end, heredoc };
  });
}

/** Edits the instructions a finding points at. `change` gets the instruction's own lines. */
function atFindings(id: string, change: (own: string[], span: Span, all: Span[], lines: string[]) => string[] | null) {
  return (text: string) =>
    withLines(text, (lines) => {
      const result = checkDockerfile(lines.join("\n"));
      if ("error" in result) return null;
      const flagged = new Set(result.findings.filter((f) => f.id === id && f.line).map((f) => f.line));
      const all = spans(lines);
      const edits: LineEdit[] = [];
      for (const span of all) {
        if (!flagged.has(span.line)) continue;
        const own = lines.slice(span.start, span.end);
        const next = change(own, span, all, lines);
        if (next) edits.push({ at: span.start, remove: own.length, insert: next });
      }
      return edits.length ? editLines(lines, edits) : null;
    });
}

/** Replaces text in an instruction's lines, leaving comment lines alone. */
const replaceIn = (pattern: RegExp, replacement: string) => (own: string[]) =>
  own.map((line) => (line.trim().startsWith("#") ? line : line.replace(pattern, replacement)));

/** The instructions of the stage that holds `span`. */
function stageOf(all: Span[], span: Span): Span[] {
  const froms = all.filter((s) => s.op === "FROM");
  const from = froms.filter((s) => s.start <= span.start).pop();
  const next = froms.find((s) => s.start > span.start);
  return all.filter((s) => (!from || s.start >= from.start) && (!next || s.start < next.start));
}

/* ------------------------------------------------------------------ */
/* What the base image is                                              */
/* ------------------------------------------------------------------ */

type Family = "node" | "debian" | "alpine" | "distroless" | "scratch" | "server" | "unknown";

/** Official images whose own start script or default setup expects to begin as root. */
const SERVERS = /^(postgres|mysql|mariadb|mongo|redis|valkey|rabbitmq|memcached|nginx|httpd|traefik|haproxy|vault|elasticsearch|caddy|php)$/;
const DEBIAN = /^(debian|ubuntu|python|ruby|golang|rust|perl|buildpack-deps|gcc|eclipse-temurin|maven|gradle|openjdk)$/;

export function imageFamily(image: string): Family {
  if (image === "scratch") return "scratch";
  if (image.includes("$")) return "unknown";
  const ref = image.split("@")[0].toLowerCase();
  const last = ref.slice(ref.lastIndexOf("/") + 1);
  const [name, tag = ""] = last.split(":");
  if (/\/distroless\//.test(ref)) return "distroless";
  if (SERVERS.test(name)) return "server";
  // Only the official images are known: someorg/python can be built on anything
  if (ref.includes("/") && !/^(docker\.io\/)?library\//.test(ref) && !/^public\.ecr\.aws\/docker\/library\//.test(ref)) return "unknown";
  if (/windows|nanoserver|servercore|ubi|oracle|microdnf/.test(tag)) return "unknown";
  if (name === "node") return "node";
  if (name === "alpine" || /alpine/.test(tag)) return "alpine";
  if (name === "openjdk") return /slim|bullseye|bookworm|buster|trixie/.test(tag) ? "debian" : "unknown";
  return DEBIAN.test(name) ? "debian" : "unknown";
}

/** The image a stage starts from, following FROM <earlier stage>. */
function baseImage(all: Span[], from: Span): string {
  const parts = (s: Span) => s.args.split(/\s+/).filter((p) => p !== "" && !p.startsWith("--"));
  let current = from;
  for (let guard = 0; guard < 50; guard++) {
    const image = parts(current)[0] ?? "";
    const parent = all
      .filter((s) => s.op === "FROM" && s.start < current.start && parts(s)[1]?.toLowerCase() === "as" && parts(s)[2]?.toLowerCase() === image.toLowerCase())
      .pop();
    if (!parent) return image;
    current = parent;
  }
  return "";
}

/* ------------------------------------------------------------------ */
/* The fixes                                                           */
/* ------------------------------------------------------------------ */

/** Moves a lone `RUN apt-get update` into the install right below it. */
function mergeUpdate(text: string): string {
  return withLines(text, (lines) => {
    const all = spans(lines);
    const edits: LineEdit[] = [];
    all.forEach((span, i) => {
      const next = all[i + 1];
      if (span.op !== "RUN" || !/^apt-get\s+(-\S+\s+)*update(\s+-\S+)*$/.test(span.args)) return;
      if (next?.op !== "RUN" || next.heredoc || !/^\s*RUN\s+[^\s[-]/i.test(lines[next.start])) return;
      if (!/\bapt-get\s+install\b/.test(next.args) || /\bapt-get\s+update\b/.test(next.args)) return;
      edits.push({ at: span.start, remove: span.end - span.start, insert: [] });
      edits.push({ at: next.start, remove: 1, insert: [lines[next.start].replace(/^(\s*)RUN\s+/i, (_, pad: string) => `${pad}RUN ${span.args} \\\n${pad}    && `)] });
    });
    return edits.length ? editLines(lines, edits).join("\n").split("\n") : null;
  });
}

function cleanAptLists(own: string[], span: Span, all: Span[]): string[] | null {
  if (span.heredoc || !/^(--\S+\s+)*[^\s[]/.test(span.args) || own.some((line) => line.trim().startsWith("#"))) return null;
  // A later install that relies on this package list would stop finding packages
  const later = stageOf(all, span).filter((s) => s.start > span.start && s.op === "RUN");
  const needsList = later.find((s) => /\bapt(-get)?\s+install\b/.test(s.args));
  if (needsList && !/\bapt(-get)?\s+update\b[\s\S]*\bapt(-get)?\s+install\b/.test(needsList.args)) return null;
  const last = own[own.length - 1].trimEnd();
  if (/[;&|\\]$/.test(last)) return null;
  const pad = own[0].match(/^\s*/)![0];
  return [...own.slice(0, -1), `${last} \\`, `${pad}    && rm -rf /var/lib/apt/lists/*`];
}

/** Words the shell handles itself, or that need a shell to mean anything. */
const SHELL_WORDS = new Set(["cd", "exec", "export", "set", "source", ".", "eval", "if", "for", "while", "until", "case", "trap", "ulimit", "umask", "wait", "read", "test", "time", "true", "false", ":"]);

/** A plain command as its words, or null when it needs a shell (variables, pipes, globs, assignments). */
export function plainWords(command: string): string[] | null {
  const words: string[] = [];
  let rest = command.trim();
  while (rest !== "") {
    const m = rest.match(/^(?:'([^']*)'|"([^"$`\\]*)"|([^\s'"$`\\&|;<>()*?[\]{}~#!]+))(?=\s|$)/);
    if (!m) return null;
    words.push(m[1] ?? m[2] ?? m[3]);
    rest = rest.slice(m[0].length).trimStart();
  }
  if (words.length === 0 || words[0].includes("=") || SHELL_WORDS.has(words[0])) return null;
  return words;
}

function execForm(own: string[], span: Span, all: Span[]): string[] | null {
  if (own.some((line) => line.trim().startsWith("#"))) return null;
  // With an ENTRYPOINT in the same stage, CMD is its arguments and the two have to be read together
  const stage = stageOf(all, span);
  if (stage.some((s) => s !== span && (s.op === "ENTRYPOINT" || s.op === "SHELL")) || (span.op === "ENTRYPOINT" && stage.some((s) => s.op === "CMD"))) return null;
  const words = plainWords(span.args);
  // A script without a #! line runs from a shell but not in exec form, and the file does not say which it is
  if (words && /\.sh$/.test(words[0])) return null;
  return words && [`${own[0].match(/^\s*\w+/)![0]} [${words.map((w) => JSON.stringify(w)).join(", ")}]`];
}

const INSTALLS: { run: RegExp; files: string }[] = [
  { run: /^(?:python3? -m )?pip3? install (?:[^&|;]*\s)?-r (?:\.\/)?requirements\.txt(?:\s+-[^&|;]*)?$/, files: "requirements.txt" },
  { run: /^npm (?:ci|install|i)(?:\s+-[^&|;]*)?$/, files: "package*.json" },
  { run: /^yarn(?: install)?(?:\s+-[^&|;]*)?$/, files: "package.json yarn.lock" },
  { run: /^pnpm (?:install|i)(?:\s+-[^&|;]*)?$/, files: "package.json pnpm-lock.yaml" },
  { run: /^go mod download(?:\s+-[^&|;]*)?$/, files: "go.mod go.sum" },
  { run: /^bundle install(?:\s+-[^&|;]*)?$/, files: "Gemfile Gemfile.lock" },
];

/** COPY . . right before the install becomes: copy the lockfile, install, copy the rest. */
function installFirst(own: string[], span: Span, all: Span[], lines: string[]): string[] | null {
  const install = all[all.indexOf(span) + 1];
  const copy = own.length === 1 ? own[0].match(/^(\s*)COPY((?:\s+--\S+)*)\s+\.\s+(\S+)\s*$/i) : null;
  if (!copy || !install || install.op !== "RUN" || install.heredoc || install.start !== span.end) return null;
  // Before WORKDIR, "." is not where the install will run
  const workdir = stageOf(all, span).filter((s) => s.op === "WORKDIR" && s.start < span.start).pop();
  if (!workdir || ![".", "./", workdir.args, `${workdir.args}/`].includes(copy[3])) return null;
  const files = INSTALLS.find((kind) => kind.run.test(install.args.replace(/^(--\S+\s+)*/, "").replace(/\s+/g, " ").trim()))?.files;
  if (!files) return null;
  const folder = copy[3].endsWith("/") ? copy[3] : `${copy[3]}/`;
  // The install's own lines are written here and taken out of their old place by the caller below
  return [`${copy[1]}COPY${copy[2]} ${files} ${folder}`, ...lines.slice(install.start, install.end), own[0]];
}

function installFirstFix(text: string): string {
  return withLines(text, (lines) => {
    const result = checkDockerfile(lines.join("\n"));
    if ("error" in result) return null;
    const at = result.findings.find((f) => f.id === "cache-order")?.line;
    const all = spans(lines);
    const span = all.find((s) => s.line === at);
    const next = span && installFirst(lines.slice(span.start, span.end), span, all, lines);
    if (!span || !next) return null;
    const install = all[all.indexOf(span) + 1];
    return editLines(lines, [{ at: span.start, remove: install.end - span.start, insert: next }]);
  });
}

/** SHELL with pipefail above the first RUN in each stage that needs it. */
function addPipefail(text: string): string {
  let current = text;
  for (let guard = 0; guard < 20; guard++) {
    const next = withLines(current, (lines) => {
      const result = checkDockerfile(lines.join("\n"));
      if ("error" in result) return null;
      const all = spans(lines);
      for (const f of result.findings.filter((x) => x.id === "pipefail").sort((a, b) => a.line! - b.line!)) {
        const span = all.find((s) => s.line === f.line);
        const from = span && stageOf(all, span)[0];
        if (!span || from?.op !== "FROM") continue;
        const family = imageFamily(baseImage(all, from));
        const shell =
          family === "alpine" || (family === "node" && /alpine/.test(baseImage(all, from)))
            ? '["/bin/ash", "-eo", "pipefail", "-c"]'
            : family === "debian" || family === "node"
              ? '["/bin/bash", "-o", "pipefail", "-c"]'
              : null;
        if (!shell) continue;
        return editLines(lines, [{ at: aboveComments(lines, span.start), insert: [`SHELL ${shell}`] }]);
      }
      return null;
    });
    if (next === current) return current;
    current = next;
  }
  return current;
}

/** The first line of the comment block directly above `at`, or `at` itself. */
function aboveComments(lines: string[], at: number): number {
  let i = at;
  while (i > 0 && lines[i - 1].trim().startsWith("#")) i--;
  return i;
}

/**
 * Creates a user where the base image has none, and switches to it before the start command. By number,
 * because Kubernetes refuses a user name when the pod sets runAsNonRoot.
 */
function addUser(text: string): string {
  return withLines(text, (lines) => {
    const all = spans(lines);
    const from = all.filter((s) => s.op === "FROM").pop();
    if (!from) return null;
    const stage = stageOf(all, from);
    if (stage.some((s) => s.op === "USER")) return null;
    const family = imageFamily(baseImage(all, from));
    if (family === "server") return null;

    const created = stage
      .filter((s) => s.op === "RUN")
      .map((s) => s.args.match(/\b(?:useradd|adduser)\b[^&|;\n]*?\s([a-z_][\w-]*)\s*(?:$|&&|;|\n)/)?.[1])
      .find(Boolean);
    const add: string[] = created
      ? [`USER ${created}`]
      : family === "node"
        ? ["USER node"]
        : family === "distroless"
          ? ["USER 65532:65532"]
          : family === "debian"
            ? ["RUN useradd --create-home --uid 10001 app", "USER 10001"]
            : family === "alpine"
              ? ["RUN adduser -D -u 10001 app", "USER 10001"]
              : ["USER 10001:10001"];

    const start = stage.find((s) => s.op === "CMD" || s.op === "ENTRYPOINT");
    const worksAfter = start && stage.some((s) => s.start > start.start && ["RUN", "COPY", "ADD"].includes(s.op));
    if (start && !worksAfter) return editLines(lines, [{ at: aboveComments(lines, start.start), insert: add }]);
    return editLines(lines, [{ at: stage[stage.length - 1].end, insert: add }]);
  });
}

/** Every fix, in the order they are applied: the ones that move whole lines first. */
export const DOCKERFILE_FIXES: Fix[] = [
  {
    id: "json-form",
    title: "Write the command list as valid JSON",
    targets: ["json-form"],
    apply: atFindings("json-form", (own) => {
      const m = own.length === 1 ? own[0].match(/^(\s*\w+\s+(?:--\S+\s+)*)(\[.*)$/) : null;
      const list = m && repairJson(m[2].trimEnd());
      return m && list ? [m[1] + list] : null;
    }),
  },
  {
    id: "apt-cli",
    title: "Use apt-get instead of apt",
    targets: ["apt-cli"],
    reveals: ["apt-yes", "apt-recommends", "apt-lists", "apt-update-alone"],
    apply: atFindings("apt-cli", replaceIn(/(^|[^\w/.-])apt(?=\s+(?:-\S+\s+)*(?:install|update)\b)/g, "$1apt-get")),
  },
  {
    id: "apt-update-alone",
    title: "Run apt-get update and install in one step",
    targets: ["apt-update-alone"],
    apply: mergeUpdate,
  },
  {
    id: "apt-yes",
    title: "Add -y to apt-get install",
    targets: ["apt-yes"],
    apply: atFindings("apt-yes", replaceIn(/\bapt-get(\s+)install\b/g, "apt-get$1install -y")),
  },
  {
    id: "apt-lists",
    title: "Delete the apt package lists in the same step",
    targets: ["apt-lists"],
    apply: atFindings("apt-lists", cleanAptLists),
  },
  {
    id: "pip-cache",
    title: "Install with pip --no-cache-dir",
    targets: ["pip-cache"],
    apply: atFindings("pip-cache", replaceIn(/\b(pip3?\s+install)\b/g, "$1 --no-cache-dir")),
  },
  {
    id: "apk-cache",
    title: "Install with apk add --no-cache",
    targets: ["apk-cache"],
    apply: atFindings("apk-cache", replaceIn(/\bapk(\s+)add\b/g, "apk$1add --no-cache")),
  },
  {
    id: "add",
    title: "Use COPY instead of ADD for plain files",
    targets: ["add"],
    apply: atFindings("add", (own, span) => {
      // A Git address is not a plain file, and a variable or a wildcard can turn out to be an archive
      if (/git@|\.git\b|[$*?]|\.zst\b|\.(gz|xz|bz2)\b/.test(span.args)) return null;
      return [own[0].replace(/^(\s*)ADD\b/i, "$1COPY"), ...own.slice(1)];
    }),
  },
  {
    id: "maintainer",
    title: "Replace MAINTAINER with a label",
    targets: ["maintainer"],
    apply: atFindings("maintainer", (own, span) => {
      const name = span.args.replace(/^(["'])(.*)\1$/, "$2");
      return own.length === 1 ? [`LABEL org.opencontainers.image.authors=${JSON.stringify(name)}`] : null;
    }),
  },
  {
    id: "shell-form",
    title: "Start the app in exec form, so it receives SIGTERM",
    targets: ["shell-form"],
    apply: atFindings("shell-form", execForm),
  },
  {
    id: "cache-order",
    title: "Install dependencies before copying the source",
    check: "The install step now only sees the dependency files. If it needs more, such as a .npmrc or a postinstall script, copy that too, and keep node_modules in .dockerignore.",
    targets: ["cache-order"],
    apply: installFirstFix,
  },
  {
    id: "pipefail",
    title: "Stop the build when a command inside a pipe fails",
    check: "Every later RUN in the stage uses this shell too. A pipe whose first command is meant to fail or be cut short now stops the build.",
    targets: ["pipefail"],
    apply: addPipefail,
  },
  {
    id: "apt-recommends",
    title: "Install with --no-install-recommends",
    check: "Packages you got as a bonus are gone. A common one is ca-certificates next to curl, without which HTTPS downloads fail: add it to the list by name.",
    targets: ["apt-recommends"],
    apply: atFindings("apt-recommends", replaceIn(/\bapt-get(\s+)install\b/g, "apt-get$1install --no-install-recommends")),
  },
  {
    id: "root",
    title: "Run the app as a user other than root",
    check: "The app can still read its files, which belong to root, but no longer write to them. Before USER, create each folder it writes to, for example RUN install -d -o 10001 uploads.",
    targets: ["root"],
    apply: addUser,
  },
];
