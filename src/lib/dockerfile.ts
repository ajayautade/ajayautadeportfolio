/**
 * A small static checker for Dockerfiles. It reads the instructions and flags common problems
 * with image size, security and build caching. It does not build the image or run hadolint.
 */

import { checkDockerfileRejects } from "./dockerfile-rejects";

export type Severity = "high" | "medium" | "low";

export interface Finding {
  id: string;
  severity: Severity;
  line?: number;
  title: string;
  detail: string;
}

export interface Instruction {
  line: number;
  op: string;
  args: string;
}

export interface CheckResult {
  instructions: Instruction[];
  stages: number;
  findings: Finding[];
  passed: string[];
}

/** Heredoc openers such as <<EOF, <<-EOF, <<'EOF' or <<"EOF" (BuildKit reads them on RUN, COPY and ADD). */
const HEREDOC_RE = /<<(-?)(["']?)([A-Za-z_][\w.-]*)\2/g;
const HEREDOC_OPS = new Set(["RUN", "COPY", "ADD"]);

/**
 * Joins continuation lines and drops comments, keeping the line each instruction starts on.
 * A heredoc body (RUN <<EOF ... EOF) belongs to its instruction: it is appended to the args after a newline,
 * so the lines inside are never read as instructions of their own.
 */
export function parseDockerfile(text: string): Instruction[] {
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  const out: Instruction[] = [];
  let buffer = "";
  let start = 0;
  // While reading heredoc bodies: the instruction they belong to, the terminators still expected, and the body so far
  let pending: Instruction | null = null;
  let terminators: { word: string; stripTabs: boolean }[] = [];
  let body: string[] = [];

  const finish = (instruction: Instruction) => {
    if (body.length > 0) instruction.args += "\n" + body.join("\n");
    out.push(instruction);
    pending = null;
    terminators = [];
    body = [];
  };
  const complete = (joined: string) => {
    const match = joined.match(/^(\w+)\s*([\s\S]*)$/);
    if (!match) return;
    const instruction: Instruction = { line: start, op: match[1].toUpperCase(), args: match[2].trim() };
    const openers = HEREDOC_OPS.has(instruction.op) ? [...instruction.args.matchAll(HEREDOC_RE)] : [];
    if (openers.length === 0) {
      out.push(instruction);
      return;
    }
    pending = instruction;
    terminators = openers.map((m) => ({ word: m[3], stripTabs: m[1] === "-" }));
  };

  lines.forEach((raw, i) => {
    if (pending) {
      const current = terminators[0];
      const content = current.stripTabs ? raw.replace(/^\t+/, "") : raw;
      if (content.trim() === current.word) {
        terminators.shift();
        if (terminators.length === 0) finish(pending);
      } else body.push(content);
      return;
    }
    const line = raw.trim();
    if (buffer === "" && (line === "" || line.startsWith("#"))) return;
    if (buffer !== "" && line.startsWith("#")) return; // comments inside a continuation
    if (buffer === "") start = i + 1;
    if (line.endsWith("\\")) {
      buffer += line.slice(0, -1) + " ";
      return;
    }
    buffer += line;
    complete(buffer);
    buffer = "";
  });
  if (!pending && buffer.trim()) complete(buffer);
  if (pending) finish(pending); // a heredoc that is never closed runs to the end of the file
  return out;
}

/** Words that make a variable name look like it holds a secret. */
const SECRET_WORD_RE = /password|passwd|secret|token|api_?key|access_?key|private_?key|auth_?key|credentials?|(?:^|_)pass$/i;
/** Endings that say where or how to find a secret rather than holding it: TOKEN_URL, PASSWORD_FILE, ACCESS_KEY_ID. */
const NOT_SECRET_SUFFIX_RE = /_(url|uri|path|file|dir|ttl|host|endpoint|name|id|port|timeout|expiry|header|type|version|region|length|enabled)$/i;

export function isSecretName(name: string): boolean {
  return SECRET_WORD_RE.test(name) && !NOT_SECRET_SUFFIX_RE.test(name);
}

/** The names an ENV or ARG instruction gives a non-empty value. */
function assignedNames(op: string, args: string): string[] {
  const pairs = [...args.matchAll(/(?:^|\s)([A-Za-z_][\w.-]*)=("(?:[^"\\]|\\.)*"|'[^']*'|\S*)/g)];
  if (pairs.length > 0) return pairs.filter((m) => !["", '""', "''"].includes(m[2])).map((m) => m[1]);
  // Legacy form ENV NAME value; a bare ARG NAME has no value
  const legacy = op === "ENV" ? args.match(/^([A-Za-z_][\w.-]*)\s+\S/) : null;
  return legacy ? [legacy[1]] : [];
}

/** The image (or earlier stage) a FROM starts from, and the stage name it gives, in lower case as Docker stores it. */
function fromParts(args: string): { image: string; name?: string } {
  const parts = args.split(/\s+/).filter((p) => p !== "" && !p.startsWith("--"));
  const name = parts[1]?.toLowerCase() === "as" && parts[2] ? parts[2].toLowerCase() : undefined;
  return { image: parts[0] ?? "", name };
}

/** The shell script of a shell-form RUN, without its flags, quoted strings and comment lines; null for exec form. */
function shellScript(args: string): string | null {
  const script = args.replace(/^(--\S+\s+)*/, "");
  if (script.startsWith("[")) return null;
  return script
    .split("\n")
    .filter((l) => !l.trim().startsWith("#"))
    .join("\n")
    .replace(/"(?:[^"\\]|\\.)*"|'[^']*'/g, '""');
}

/** A real pipe: | or |&, but not || and not an escaped \|. */
const hasPipe = (script: string) => /(?<![|\\])\|(?!\|)/.test(script);

const selfCopy = (line: number, from: string): Finding => ({
  id: "stage-self",
  severity: "high",
  line,
  title: `COPY --from=${from} copies from its own stage`,
  detail: "A stage cannot read from itself, so the build stops with a circular dependency error. Point --from at an earlier stage, or copy from the build context without --from.",
});

export function checkDockerfile(text: string, now = Date.now()): { error: string } | CheckResult {
  if (text.trim() === "") return { error: "Paste a Dockerfile." };
  const instructions = parseDockerfile(text);
  if (!instructions.some((i) => i.op === "FROM")) return { error: "No FROM instruction found. Every Dockerfile starts from a base image." };

  const findings: Finding[] = [];
  const passed: string[] = [];
  const add = (f: Finding) => findings.push(f);

  const froms = instructions.filter((i) => i.op === "FROM");
  const stageNames = new Set<string>();
  for (const from of froms) {
    const parts = from.args.split(/\s+/).filter((p) => !p.startsWith("--"));
    const image = parts[0] ?? "";
    const asIndex = parts.findIndex((p) => p.toLowerCase() === "as");
    if (asIndex > 0 && parts[asIndex + 1]) stageNames.add(parts[asIndex + 1].toLowerCase());
    if (stageNames.has(image.toLowerCase()) || image === "scratch" || image.startsWith("$")) continue;
    const ref = image.split("@")[0];
    const tag = ref.includes(":") && !ref.endsWith("]") ? ref.slice(ref.lastIndexOf(":") + 1) : "";
    if (image.includes("@sha256:")) continue;
    if (tag === "" || tag.includes("/"))
      add({ id: "untagged", severity: "high", line: from.line, title: `${image} has no tag`, detail: "With no tag Docker pulls :latest, so the same Dockerfile can build a different image tomorrow. Pin a version such as python:3.12-slim." });
    else if (tag === "latest")
      add({ id: "latest", severity: "high", line: from.line, title: `${image} uses :latest`, detail: "The :latest tag moves. Pin a version, and a digest (@sha256:...) if you need byte-for-byte repeatable builds." });
  }

  const stages = froms.length;
  const finalStart = froms[froms.length - 1].line;
  const finalStage = instructions.filter((i) => i.line >= finalStart);
  const runs = instructions.filter((i) => i.op === "RUN");
  const allRun = runs.map((r) => r.args).join("\n");
  const installsBuildTools = /\b(gcc|g\+\+|build-essential|make|cargo|go build|npm (ci|install)|yarn install|pnpm install|pip install|mvn |gradle )/i.test(allRun);

  if (stages === 1 && installsBuildTools)
    add({ id: "single-stage", severity: "medium", title: "Single-stage build with build tools", detail: "Compilers, package caches and dev dependencies end up in the image you ship. Build in one stage and COPY --from only the output into a clean runtime stage." });
  else if (stages > 1) passed.push(`Multi-stage build (${stages} stages)`);

  const users = finalStage.filter((i) => i.op === "USER");
  const lastUser = users[users.length - 1];
  const finalBase = froms[froms.length - 1].args.split(/\s+/).filter((p) => !p.startsWith("--"))[0] ?? "";
  const distroless = /distroless.*nonroot|chainguard/i.test(finalBase);
  if (!lastUser && !distroless)
    add({ id: "root", severity: "high", title: "The container runs as root", detail: "No USER in the final stage, so the process runs as root. Create a user and switch to it: RUN useradd --create-home --uid 10001 app, then USER 10001. Kubernetes can only check a number." });
  else if (lastUser && /^(root|0)(:|$)/.test(lastUser.args))
    add({ id: "root", severity: "high", line: lastUser.line, title: "The final USER is root", detail: "The last USER instruction switches back to root, so the process runs as root. End with a non-root USER." });
  else passed.push("Runs as a non-root user");

  for (const run of runs) {
    const a = run.args;
    // RUN --mount=type=cache,target=... keeps that folder out of the layer, so there is nothing to delete
    const cacheMount = (dir: RegExp) =>
      [...a.matchAll(/--mount=(\S+)/g)].some((m) => /\btype=cache\b/.test(m[1]) && dir.test(m[1].match(/\b(?:target|dst|destination)=([^,\s]+)/)?.[1] ?? ""));
    if (/\bapt-get\s+install\b/.test(a)) {
      if (!/--no-install-recommends/.test(a))
        add({ id: "apt-recommends", severity: "low", line: run.line, title: "apt-get install without --no-install-recommends", detail: "Recommended packages are installed too, which often adds tens of megabytes you never use." });
      if (!/rm -rf \/var\/lib\/apt\/lists/.test(a) && !cacheMount(/^\/var\/lib\/apt(\/lists)?\/?$/))
        add({ id: "apt-lists", severity: "low", line: run.line, title: "apt lists are left in the layer", detail: "Add && rm -rf /var/lib/apt/lists/* in the same RUN. Deleting them in a later RUN does not shrink the image." });
      // -y alone or combined with other short flags (-yq, -qy), or the long forms
      if (!/\s-[a-zA-Z]*y[a-zA-Z]*\b|--yes|--assume-yes/.test(a))
        add({ id: "apt-yes", severity: "medium", line: run.line, title: "apt-get install without -y", detail: "The build waits for a yes that never comes and fails." });
    }
    if (/\bapt-get\s+update\b/.test(a) && !/\binstall\b/.test(a))
      add({ id: "apt-update-alone", severity: "medium", line: run.line, title: "apt-get update in its own RUN", detail: "Docker caches this layer, so a later install can use a stale package list. Run update and install in the same RUN." });
    if (/\bapt\s+(install|update)\b/.test(a))
      add({ id: "apt-cli", severity: "low", line: run.line, title: "apt instead of apt-get", detail: "apt is meant for people at a terminal and warns that its interface may change. Use apt-get in scripts." });
    if (/\bpip3?\s+install\b/.test(a) && !/--no-cache-dir/.test(a) && !/PIP_NO_CACHE_DIR/.test(text) && !cacheMount(/\.cache(\/pip)?\/?$/))
      add({ id: "pip-cache", severity: "low", line: run.line, title: "pip install keeps its cache", detail: "Add --no-cache-dir (or set ENV PIP_NO_CACHE_DIR=1). The wheel cache can be hundreds of megabytes for ML packages." });
    if (/\bapk\s+add\b/.test(a) && !/--no-cache/.test(a) && !cacheMount(/^\/(var\/)?cache\/apk\/?$|^\/etc\/apk\/cache\/?$/))
      add({ id: "apk-cache", severity: "low", line: run.line, title: "apk add without --no-cache", detail: "The package index stays in the layer. --no-cache fetches it, installs, and leaves nothing behind." });
    if (/\b(curl|wget)\b[^|]*\|\s*(ba|z)?sh\b/.test(a))
      add({ id: "curl-pipe", severity: "medium", line: run.line, title: "Downloads a script and pipes it to a shell", detail: "Whatever the server returns runs in your build. Download it, check a checksum, then run it." });
    if (/\bsudo\b/.test(a))
      add({ id: "sudo", severity: "low", line: run.line, title: "sudo in a RUN", detail: "Build steps already run as the current USER. Switch with USER root for the step instead of installing sudo." });
    if (/\bchmod\s+(-R\s+)?777\b/.test(a))
      add({ id: "chmod-777", severity: "medium", line: run.line, title: "chmod 777", detail: "World-writable files let any process in the container change them. Set ownership with COPY --chown and use tighter modes." });
    if (/\bchown\s+-R\b/.test(a))
      add({ id: "chown-r", severity: "low", line: run.line, title: "chown -R in a RUN", detail: "Changing ownership rewrites every file into a new layer, doubling its size. Use COPY --chown=user:group instead." });
    if (/^cd\s+\S+$/.test(a))
      add({ id: "cd", severity: "low", line: run.line, title: "RUN cd on its own", detail: "Each RUN starts a new shell, so the cd does not carry over. Use WORKDIR." });
  }

  // Pipes without pipefail (hadolint DL4006). SHELL carries over to later RUNs in the stage and to stages built FROM it.
  const pipefailByStage = new Map<string, boolean>();
  let pipefail = false;
  let otherShell = false;
  let stageName = "";
  for (const i of instructions) {
    if (i.op === "FROM") {
      if (stageName) pipefailByStage.set(stageName, pipefail);
      const { image, name } = fromParts(i.args);
      pipefail = pipefailByStage.get(image.toLowerCase()) ?? false;
      otherShell = false;
      stageName = name ?? "";
    } else if (i.op === "SHELL") {
      const shell = i.args.toLowerCase();
      pipefail = /pipefail/.test(shell);
      otherShell = /powershell|pwsh|cmd(\.exe)?["\s]/.test(shell);
    } else if (i.op === "RUN" && !pipefail && !otherShell) {
      const script = shellScript(i.args);
      if (script !== null && hasPipe(script) && !/\bset\s+[^;&|\n]*-[a-zA-Z]*o\s+pipefail\b/.test(script))
        add({
          id: "pipefail",
          severity: "medium",
          line: i.line,
          title: "Pipe in RUN without pipefail",
          detail:
            'RUN runs under /bin/sh -c, which keeps only the exit code of the last command in a pipe, so curl ... | tar -x passes even when the download fails. Add SHELL ["/bin/bash", "-o", "pipefail", "-c"] before this RUN (on Alpine without bash: SHELL ["/bin/ash", "-eo", "pipefail", "-c"]). Starting the RUN with set -o pipefail && also works, but not on Debian 12 and older, whose /bin/sh (dash) rejects the option and fails the build.',
        });
    }
  }

  // Multi-stage references: COPY --from and FROM point at stages by name or index.
  const definedAt = new Map<string, number>(); // stage name -> index of its FROM
  const stageList = froms.map((f) => ({ ...fromParts(f.args), line: f.line }));
  stageList.forEach((s, index) => {
    if (!s.name) return;
    const first = definedAt.get(s.name);
    if (first !== undefined)
      add({
        id: "stage-duplicate",
        severity: "medium",
        line: s.line,
        title: `Stage name "${s.name}" is used twice`,
        detail: `Line ${stageList[first].line} already defines a stage called ${s.name}. Docker warns (DuplicateStageName), and every COPY --from=${s.name} copies from the last stage with that name, even a COPY written between the two. Give each stage its own name.`,
      });
    else definedAt.set(s.name, index);
  });
  const lastIndexOf = (name: string) => stageList.map((s) => s.name).lastIndexOf(name);
  stageList.forEach((s, index) => {
    const base = s.image.toLowerCase();
    const later = lastIndexOf(base);
    if (later > index && !stageList.slice(0, index).some((p) => p.name === base))
      add({
        id: "stage-order",
        severity: "high",
        line: s.line,
        title: `FROM ${s.image} names a stage that is not defined yet`,
        detail: `FROM only sees stages defined above it, so Docker looks for an image called ${s.image} instead of the stage on line ${stageList[later].line}, and the pull fails or picks up the wrong image. Move the ${base} stage above this one.`,
      });
  });
  let stageIndex = -1;
  for (const i of instructions) {
    if (i.op === "FROM") stageIndex++;
    if (i.op !== "COPY" || stageIndex < 0) continue;
    const from = i.args.match(/(?:^|\s)--from=("[^"]*"|'[^']*'|\S+)/)?.[1].replace(/^["']|["']$/g, "");
    if (!from || from.includes("$")) continue;
    if (/^\d+$/.test(from)) {
      const n = Number(from);
      if (n >= stageList.length)
        add({
          id: "stage-missing",
          severity: "high",
          line: i.line,
          title: `COPY --from=${from} points past the last stage`,
          detail: `Stages are numbered from 0 and this file has ${stageList.length}, so the build fails with "invalid stage index". Use the stage's name instead of its number.`,
        });
      else if (n === stageIndex)
        add(selfCopy(i.line, from));
      continue;
    }
    const name = from.toLowerCase();
    const at = lastIndexOf(name);
    if (at === stageIndex && !stageList.slice(0, stageIndex).some((p) => p.name === name)) add(selfCopy(i.line, from));
    else if (at > stageIndex && !stageList.slice(0, stageIndex).some((p) => p.name === name))
      add({
        id: "stage-order",
        severity: "low",
        line: i.line,
        title: `COPY --from=${from} uses a stage defined further down`,
        detail: `BuildKit resolves it, but the classic builder (DOCKER_BUILDKIT=0) fails and the file reads out of order. Move the ${name} stage above this one.`,
      });
    else if (at === -1 && /^[a-z][a-z0-9_.-]*$/i.test(from) && !from.includes(".")) {
      const close = [...definedAt.keys()].find((n) => n !== name && (n.includes(name) || name.includes(n)));
      add({
        id: "stage-missing",
        severity: "medium",
        line: i.line,
        title: `COPY --from=${from} does not match any stage`,
        detail: `No stage is called ${from}, so Docker treats it as an image (docker.io/library/${name}:latest) or a --build-context of that name.${close ? ` Did you mean ${close}?` : ""} If you meant a stage, fix the name; if you meant an image, write it with a tag, such as ${name}:<version>.`,
      });
    }
  }

  const adds = instructions.filter((i) => i.op === "ADD");
  for (const add_ of adds) {
    const isUrl = /https?:\/\//.test(add_.args);
    const isArchive = /\.(tar|tar\.gz|tgz|tar\.bz2|tar\.xz)\b/.test(add_.args);
    if (!isUrl && !isArchive)
      add({ id: "add", severity: "low", line: add_.line, title: "ADD where COPY would do", detail: "ADD also unpacks archives and fetches URLs, which can surprise you. Use COPY for plain files." });
  }

  for (const i of instructions) {
    if ((i.op === "ENV" || i.op === "ARG") && assignedNames(i.op, i.args).some(isSecretName))
      add({ id: "secret", severity: "high", line: i.line, title: `Possible secret in ${i.op}`, detail: `${i.op} values are stored in the image metadata and visible with docker history. Pass secrets at run time, or use RUN --mount=type=secret during the build.` });
  }

  const copyAll = instructions.find((i) => i.op === "COPY" && /^(--\S+\s+)*\.\s+\S+$/.test(i.args));
  const installAfter = copyAll && runs.find((r) => r.line > copyAll.line && /\b(pip3? install|npm (ci|install)|yarn( install)?$|pnpm install|go mod download|bundle install|composer install)/.test(r.args));
  if (copyAll && installAfter)
    add({ id: "cache-order", severity: "medium", line: copyAll.line, title: "Source copied before dependencies are installed", detail: "Any code change invalidates the cache for the install step below it. Copy the lockfile (requirements.txt, package-lock.json) first, install, then COPY . ." });
  if (copyAll)
    add({ id: "dockerignore", severity: "low", line: copyAll.line, title: "COPY . . sends the whole folder", detail: "Make sure a .dockerignore excludes .git, node_modules, .env and test data, or they end up in the image and slow every build." });

  const workdir = instructions.some((i) => i.op === "WORKDIR");
  if (!workdir)
    add({ id: "workdir", severity: "low", title: "No WORKDIR", detail: "Files land in / by default. Set WORKDIR /app so paths are predictable." });

  const hasCmd = finalStage.some((i) => i.op === "CMD" || i.op === "ENTRYPOINT");
  const shellForm = finalStage.filter((i) => (i.op === "CMD" || i.op === "ENTRYPOINT") && !i.args.startsWith("["));
  if (!hasCmd)
    add({ id: "no-cmd", severity: "low", title: "No CMD or ENTRYPOINT in the final stage", detail: "The image inherits the base image's command, which is rarely your app." });
  for (const s of shellForm)
    add({ id: "shell-form", severity: "medium", line: s.line, title: `${s.op} in shell form`, detail: `Shell form runs your app under /bin/sh -c, so it does not receive SIGTERM and Kubernetes has to kill it after the grace period. Use the exec form: ${s.op} ["executable", "arg"].` });

  checkDockerfileRejects(instructions, add, now);
  // How to write the apt-get line better does not matter on an image that has no apt-get.
  const noApt = new Set(findings.filter((f) => f.id === "wrong-package-tool").map((f) => f.line));
  if (noApt.size > 0) findings.splice(0, findings.length, ...findings.filter((f) => !(/^apt-/.test(f.id) && noApt.has(f.line))));
  if (hasCmd && shellForm.length === 0 && !findings.some((f) => f.id === "json-form")) passed.push("CMD / ENTRYPOINT in exec form");

  const maintainer = instructions.find((i) => i.op === "MAINTAINER");
  if (maintainer)
    add({ id: "maintainer", severity: "low", line: maintainer.line, title: "MAINTAINER is deprecated", detail: 'Use LABEL org.opencontainers.image.authors="..." instead.' });

  if (!instructions.some((i) => i.op === "HEALTHCHECK"))
    passed.push("No HEALTHCHECK: fine on Kubernetes, which ignores it and uses probes instead");

  if (!findings.some((f) => f.id === "untagged" || f.id === "latest")) passed.push("Base images are pinned to a tag");

  const order: Record<Severity, number> = { high: 0, medium: 1, low: 2 };
  findings.sort((a, b) => order[a.severity] - order[b.severity] || (a.line ?? 0) - (b.line ?? 0));
  return { instructions, stages, findings, passed };
}
