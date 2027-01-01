/**
 * Dockerfile mistakes that fail the build, or build an image that does not do what the file says: a JSON
 * command in single quotes, packages installed after USER, a global ARG that is empty inside a stage, a base
 * image that no longer gets security fixes.
 */
import type { Finding, Instruction } from "./dockerfile";

/**
 * The day free security updates end, from each project's own schedule (checked 2026-12-28): Node.js
 * (github.com/nodejs/Release), Python (peps.python.org), Debian (debian.org/releases, end of LTS), Alpine
 * (alpinelinux.org/releases) and Ubuntu (its distro-info data, end of standard support).
 */
const END_OF_SUPPORT: Record<string, Record<string, string>> = {
  node: { 10: "2021-04-30", 12: "2022-04-30", 14: "2023-04-30", 16: "2023-09-11", 17: "2022-06-01", 18: "2025-04-30", 19: "2023-06-01", 20: "2026-04-30", 21: "2024-06-01", 22: "2027-04-30", 23: "2025-06-01", 24: "2028-04-30", 25: "2026-06-01" },
  python: { 2: "2020-01-01", 2.7: "2020-01-01", 3.6: "2021-12-23", 3.7: "2023-06-27", 3.8: "2024-10-07", 3.9: "2025-10-31", "3.10": "2026-10-01" },
  debian: { stretch: "2022-07-01", 9: "2022-07-01", buster: "2024-06-30", 10: "2024-06-30", bullseye: "2026-08-31", 11: "2026-08-31", bookworm: "2028-06-30", 12: "2028-06-30" },
  ubuntu: { 16.04: "2021-04-30", xenial: "2021-04-30", 18.04: "2023-05-31", bionic: "2023-05-31", 20.04: "2025-05-29", focal: "2025-05-29", 22.04: "2027-06-01", jammy: "2027-06-01" },
  alpine: { 3.14: "2023-05-01", 3.15: "2023-11-01", 3.16: "2024-05-23", 3.17: "2024-11-22", 3.18: "2025-05-09", 3.19: "2025-11-01", "3.20": "2026-04-01", 3.21: "2026-11-01", 3.22: "2027-05-01", 3.23: "2027-11-01" },
};
const LABEL: Record<string, string> = { node: "Node.js", python: "Python", debian: "Debian", ubuntu: "Ubuntu", alpine: "Alpine" };

const day = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });

/** What an image is built on that stopped getting fixes: node:16-buster gives Node.js 16 and Debian buster. */
export function endedSupport(image: string, now: number): { what: string; ended: string }[] {
  const ref = image.split("@")[0].replace(/^(?:docker\.io\/)?(?:library\/)?/, "");
  const m = ref.match(/^([a-z]+):(.+)$/);
  if (!m) return [];
  const [, name, tag] = m;
  const found: { what: string; ended: string }[] = [];
  const look = (project: string, version: string | undefined) => {
    const end = version && END_OF_SUPPORT[project]?.[version];
    if (end && Date.parse(end) < now) found.push({ what: `${LABEL[project]} ${version}`, ended: end });
  };
  const version = tag.match(/^v?(\d+)(?:\.(\d+))?/);
  if (version && name === "node") look("node", version[1]);
  else if (version && (name === "python" || name === "alpine" || name === "ubuntu")) look(name, version[2] === undefined ? version[1] : `${version[1]}.${version[2]}`);
  else if (name === "debian") look("debian", version?.[1]);
  // The system under a language image: python:3.12-slim-bullseye, node:22-alpine3.18
  const alpine = name === "alpine" ? undefined : tag.match(/alpine(\d+\.\d+)/)?.[1];
  look("alpine", alpine);
  for (const project of ["debian", "ubuntu"]) look(project, Object.keys(END_OF_SUPPORT[project]).find((k) => /^[a-z]/.test(k) && new RegExp(`(?:^|-)${k}(?:$|-)`).test(tag)));
  return found;
}

/** ["node", 'server.js'] and [node, server.js]: brackets that are not JSON. */
export function brokenJson(args: string): boolean {
  if (!args.startsWith("[")) return false;
  try {
    const value: unknown = JSON.parse(args);
    return !Array.isArray(value) || !value.every((v) => typeof v === "string");
  } catch {
    return true;
  }
}

/** The same list as real JSON, when the words can be told apart. */
export function repairJson(args: string): string | null {
  const inner = args.match(/^\[([^\n]*)\]?$/)?.[1].replace(/\]$/, "");
  if (inner === undefined) return null;
  const words = [...inner.matchAll(/"((?:[^"\\]|\\.)*)"|'([^']*)'|“([^”]*)”|([^\s,'"“”[\]]+)/g)];
  if (words.length === 0 || inner.replace(/"((?:[^"\\]|\\.)*)"|'([^']*)'|“([^”]*)”|([^\s,'"“”[\]]+)/g, "").replace(/[\s,]/g, "") !== "") return null;
  return `[${words.map((w) => (w[1] !== undefined ? `"${w[1]}"` : JSON.stringify(w[2] ?? w[3] ?? w[4]))).join(", ")}]`;
}

const INSTALLS = /\b(apt-get|apt|apk|yum|dnf|microdnf)\s+(?:-\S+\s+)*(?:install|update|upgrade|add|del|remove)\b/;
const isRoot = (user: string) => /^(?:root|0)(?::|$)/.test(user.trim());

export function checkDockerfileRejects(instructions: Instruction[], add: (f: Finding) => void, now: number) {
  const globals = new Map<string, number>();
  const seenEnd = new Set<string>();
  const stageUser = new Map<string, string>();
  const stageBase = new Map<string, string>();
  let started = false;
  let user = "root";
  let base = "";
  let stage = "";
  let declared = new Set<string>();
  let last: Record<string, Instruction | undefined> = {};
  let installed = "";

  for (const i of instructions) {
    if (i.op === "ARG" && !started) {
      const name = i.args.match(/^([A-Za-z_]\w*)/)?.[1];
      if (name) globals.set(name, i.line);
      continue;
    }

    if (i.op === "FROM") {
      const parts = i.args.split(/\s+/).filter((p) => p !== "" && !p.startsWith("--"));
      const image = parts[0] ?? "";
      const from = image.toLowerCase();
      if (stage) {
        stageUser.set(stage, user);
        stageBase.set(stage, base);
      }
      started = true;
      user = stageUser.get(from) ?? "root";
      base = stageBase.get(from) ?? from;
      stage = parts[1]?.toLowerCase() === "as" ? (parts[2] ?? "").toLowerCase() : "";
      declared = new Set();
      last = {};
      installed = "";
      for (const { what, ended } of endedSupport(image, now)) {
        if (seenEnd.has(what)) continue;
        seenEnd.add(what);
        add({ id: "end-of-support", severity: "medium", line: i.line, title: `${what} gets no more security fixes`, detail: `Free updates for it ended on ${day(ended)}, so holes found since then stay open in ${image}, however often you rebuild. Move to a supported version and run your tests against it.` });
      }
      continue;
    }

    if (["CMD", "ENTRYPOINT", "RUN", "SHELL", "VOLUME", "COPY", "ADD"].includes(i.op)) {
      const args = i.args.replace(/^(?:--\S+\s+)*/, "");
      if (brokenJson(args) && !(i.op === "RUN" && /^\[\[?\s/.test(args))) {
        const right = repairJson(args);
        add({
          id: "json-form",
          severity: "high",
          line: i.line,
          title: `${i.op} has square brackets that are not valid JSON`,
          detail: `The list needs double quotes around every item and commas between them. Otherwise Docker treats the whole line as a shell command, and ${i.op === "CMD" || i.op === "ENTRYPOINT" ? "the container stops at once with an error such as [node,: not found" : "the build fails on it"}.${right ? ` Write ${i.op} ${right}.` : ""}`,
        });
      }
    }

    if (i.op === "CMD" || i.op === "ENTRYPOINT") {
      const before = last[i.op];
      if (before) add({ id: "command-twice", severity: "medium", line: i.line, title: `${i.op} is set twice in this stage`, detail: `Only the last one counts, so the ${i.op} on line ${before.line} is ignored. A container has one main process. To run two programs, use two containers, or a RUN if the first was a build step.` });
      last[i.op] = i;
    }

    if (i.op === "USER") user = i.args;
    if (i.op === "RUN") {
      const script = i.args.replace(/^(?:--\S+\s+)*/, "");
      installed += `\n${script}`;
      const tool = script.match(INSTALLS)?.[1];
      if (tool && !isRoot(user) && !user.includes("$") && !/\bsudo\b/.test(script))
        add({ id: "install-as-user", severity: "high", line: i.line, title: `${tool} runs as ${user}, not root`, detail: `USER ${user} is in force here, and only root may install packages, so the build stops with a permission error. Move this RUN above USER, or put USER root before it and USER ${user} after it.` });
      const alpine = /(?:^|[:-])alpine/.test(base);
      const debian = /^(?:docker\.io\/)?(?:library\/)?(?:debian|ubuntu)[:@]|-(?:slim|bookworm|bullseye|trixie|buster|jammy|noble)(?:$|-)/.test(base);
      if ((tool === "apt-get" || tool === "apt") && alpine) add({ id: "wrong-package-tool", severity: "high", line: i.line, title: `Alpine has no ${tool}`, detail: `${base} is Alpine Linux, whose package tool is apk, so this step fails with "${tool}: not found". Use apk add --no-cache, and check the names: some packages are called something else on Alpine.` });
      if (tool === "apk" && debian) add({ id: "wrong-package-tool", severity: "high", line: i.line, title: "This image has no apk", detail: `${base} is Debian or Ubuntu, whose package tool is apt-get, so this step fails with "apk: not found".` });

      const lines = script.split("\n").flatMap((l) => l.split(/&&|;/)).map((l) => l.trim()).filter(Boolean);
      const final = lines[lines.length - 1] ?? "";
      if (/^(?:export\s+\w+=|source\s+\S+$|\.\s+\S+$)/.test(final))
        add({ id: "lost-shell", severity: "medium", line: i.line, title: `${final.split(/\s/)[0]} does not last past this RUN`, detail: `Each RUN starts a new shell, so what the last command here sets is gone on the next line. ${final.startsWith("export") ? "Use ENV for a variable that later steps and the app need." : 'For a Python virtual environment, set ENV PATH="/opt/venv/bin:$PATH" instead.'}` });
      if (/\bcurl\b[^|&;\n]*\s(?:-[a-zA-Z]*k[a-zA-Z]*|--insecure)(?=\s|$)|--no-check-certificate\b|--trusted-host\b|strict-ssl\s*[= ]\s*false|sslverify\s*[= ]\s*false/i.test(script))
        add({ id: "no-tls-check", severity: "medium", line: i.line, title: "Certificate check switched off", detail: "Anyone between the build and the server can swap the download, and it ends up in your image. Install ca-certificates, or add your company's certificate, and leave the check on." });
    }

    if (i.op === "COPY" || i.op === "ADD") {
      const words = i.args.split("\n")[0].replace(/[[\]",]/g, " ").trim().split(/\s+/);
      const fromStage = words.some((w) => w.startsWith("--from"));
      const sources = words.filter((w) => !w.startsWith("--")).slice(0, -1);
      if (!fromStage) {
        const outside = sources.find((s) => /^\.\.(?:\/|$)/.test(s));
        if (outside) add({ id: "outside-context", severity: "high", line: i.line, title: `${outside} is outside the build context`, detail: "Docker only sees the folder you give to docker build, so the build fails with a not found error. Build from the parent folder and name the Dockerfile: docker build -f app/Dockerfile ." });
        const secret = sources.find((s) => /(?:^|\/)(?:\.env(?:\.(?!example|sample|template)[\w-]+)?|id_(?:rsa|ed25519|ecdsa|dsa)|\.netrc|\.git-credentials|[\w.-]*credentials\.json|\.aws\/?|\.ssh\/?)$/.test(s));
        if (secret) add({ id: "secret-file", severity: "high", line: i.line, title: `${secret} ends up in the image`, detail: "Everyone who can pull the image can read it, and deleting it in a later step leaves it in the layer below. Pass the values when the container starts, or use RUN --mount=type=secret for something only the build needs." });
      }
    }

    if (i.op === "HEALTHCHECK" && /\bcurl\b/.test(i.args) && /(?:-slim|(?:^|[:-])alpine)/.test(base) && !/\bcurl\b/.test(installed))
      add({ id: "health-curl", severity: "medium", line: i.line, title: "The HEALTHCHECK uses curl, which this image does not have", detail: `${base} comes without curl and nothing here installs it, so the container is always reported as unhealthy. ${/alpine/.test(base) ? "Use wget -q --spider, which Alpine has" : "Install curl, or make the check with the language you already have"}.` });

    if (i.op === "ARG" || i.op === "ENV") for (const m of i.args.matchAll(/(?:^|\s)([A-Za-z_]\w*)(?==|\s|$)/g)) declared.add(m[1]);
    if (["RUN", "ENV", "COPY", "ADD", "WORKDIR", "LABEL", "USER", "EXPOSE", "ENTRYPOINT", "CMD"].includes(i.op))
      for (const [name, line] of globals) {
        if (declared.has(name) || (i.op === "ENV" && !new RegExp(`\\$\\{?${name}\\b`).test(i.args))) continue;
        if (!new RegExp(`\\$(?:${name}\\b|\\{${name}\\b(?!:[-+]))`).test(i.args)) continue;
        declared.add(name); // once per stage
        add({ id: "global-arg", severity: "high", line: i.line, title: `$${name} is empty here`, detail: `The ARG on line ${line} stands before the first FROM, so only FROM lines can use it. Add a line ARG ${name} inside this stage, with no value, and it gets the same one.` });
      }
  }
}
