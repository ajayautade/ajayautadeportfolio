import { describe, expect, it } from "vitest";
import { type CheckResult, checkDockerfile, type Finding, parseDockerfile } from "./dockerfile";

const lines = (...rows: string[]) => rows.join("\n");

function check(text: string): CheckResult {
  const result = checkDockerfile(text);
  if ("error" in result) throw new Error(`expected a check result: ${result.error}`);
  return result;
}

/** Findings with one id, as [line] pairs, so line numbers are checked too. */
const found = (text: string, id: string) => check(text).findings.filter((f) => f.id === id).map((f) => f.line);
const ids = (findings: Finding[]) => findings.map((f) => f.id);

/** A multi-stage Node build with none of the problems the checker knows about. */
const CLEAN = lines(
  "# syntax=docker/dockerfile:1",
  "FROM node:22-alpine AS build",
  "WORKDIR /app",
  "COPY package.json package-lock.json ./",
  "RUN npm ci",
  "COPY src ./src",
  "RUN npm run build",
  "",
  "FROM node:22-alpine",
  "WORKDIR /app",
  "COPY --from=build /app/dist ./dist",
  "USER node",
  'CMD ["node", "dist/index.js"]',
);

/** Wraps a few lines in an otherwise clean single-stage file: FROM is line 1, the extra lines start at line 3. */
const withLines = (...rows: string[]) => lines("FROM debian:12-slim", "WORKDIR /app", ...rows, "USER app", 'CMD ["/app/run"]');

describe("parseDockerfile", () => {
  it("joins continuation lines and keeps the line each instruction starts on", () => {
    const text = lines("# comment", "", "FROM ubuntu:22.04", "RUN apt-get update && \\", "    # inside", "    apt-get install -y curl", "cmd echo hi");
    expect(parseDockerfile(text)).toEqual([
      { line: 3, op: "FROM", args: "ubuntu:22.04" },
      { line: 4, op: "RUN", args: "apt-get update &&  apt-get install -y curl" },
      { line: 7, op: "CMD", args: "echo hi" },
    ]);
  });

  it("handles Windows line endings and a trailing continuation", () => {
    expect(parseDockerfile("FROM alpine:3.20\r\nRUN echo a \\")).toEqual([
      { line: 1, op: "FROM", args: "alpine:3.20" },
      { line: 2, op: "RUN", args: "echo a" },
    ]);
  });
});

describe("heredocs", () => {
  // Regression tests, fixed 2026-12-09. Was: heredoc bodies were read line by line as instructions, so `user root` inside a
  // COPY <<EOF file became a USER instruction, `env PASSWORD = x` a secret and `add ...` an ADD, while the RUN itself had no script.
  it("keeps a RUN heredoc body inside the RUN", () => {
    const text = lines("FROM debian:12-slim", "RUN <<EOF", "set -eux", "", "# comment in the script", "apt-get update", "EOF", "USER app");
    expect(parseDockerfile(text)).toEqual([
      { line: 1, op: "FROM", args: "debian:12-slim" },
      { line: 2, op: "RUN", args: "<<EOF\nset -eux\n\n# comment in the script\napt-get update" },
      { line: 8, op: "USER", args: "app" },
    ]);
  });

  it("handles <<-, quoted delimiters, a command after the opener and several heredocs in one instruction", () => {
    const text = lines(
      "FROM alpine:3.20",
      "RUN <<-EOT bash",
      "\techo one",
      "\tEOT",
      "COPY <<'EOF' /app/a.ini <<\"END\" /app/b.ini",
      "user root",
      "EOF",
      "add here",
      "END",
      "CMD [\"x\"]",
    );
    expect(parseDockerfile(text)).toEqual([
      { line: 1, op: "FROM", args: "alpine:3.20" },
      { line: 2, op: "RUN", args: "<<-EOT bash\necho one" },
      { line: 5, op: "COPY", args: "<<'EOF' /app/a.ini <<\"END\" /app/b.ini\nuser root\nadd here" },
      { line: 10, op: "CMD", args: '["x"]' },
    ]);
  });

  it("runs the RUN checks on the heredoc script and nothing from a COPY heredoc becomes an instruction", () => {
    const text = lines(
      "# syntax=docker/dockerfile:1",
      "FROM python:3.12-slim",
      "WORKDIR /app",
      "RUN <<EOF",
      "apt-get update",
      "apt-get install curl",
      "EOF",
      "COPY <<EOF /app/config.ini",
      "user root",
      "env PASSWORD = x",
      "add stuff here",
      "EOF",
      "USER app",
      'CMD ["python", "main.py"]',
    );
    const r = check(text);
    expect(r.instructions.map((i) => i.op)).toEqual(["FROM", "WORKDIR", "RUN", "COPY", "USER", "CMD"]);
    expect(ids(r.findings).sort()).toEqual(["apt-lists", "apt-recommends", "apt-yes"]);
    expect(found(text, "apt-yes")).toEqual([4]);
  });

  it("does not treat << in other instructions or a here-string as a heredoc", () => {
    const text = lines("FROM alpine:3.20", 'LABEL note="a <<b"', "RUN cat <<< hi", "USER app");
    expect(parseDockerfile(text).map((i) => i.op)).toEqual(["FROM", "LABEL", "RUN", "USER"]);
  });
});

describe("checkDockerfile input errors", () => {
  it("asks for a Dockerfile when empty", () => {
    expect(checkDockerfile("  \n ")).toEqual({ error: "Paste a Dockerfile." });
  });

  it("requires a FROM", () => {
    expect(checkDockerfile("RUN echo hi")).toEqual({ error: expect.stringMatching(/^No FROM instruction/) });
  });
});

describe("a clean Dockerfile", () => {
  it("has no findings and lists what passed", () => {
    const r = check(CLEAN);
    expect(r.findings).toEqual([]);
    expect(r.stages).toBe(2);
    expect(r.passed).toEqual([
      "Multi-stage build (2 stages)",
      "Runs as a non-root user",
      "CMD / ENTRYPOINT in exec form",
      "No HEALTHCHECK: fine on Kubernetes, which ignores it and uses probes instead",
      "Base images are pinned to a tag",
    ]);
  });

  it("is also clean as the wrapper used below", () => {
    expect(check(withLines()).findings).toEqual([]);
  });
});

describe("base image tags", () => {
  it("flags an untagged image and :latest on their lines", () => {
    const text = lines("FROM python AS build", "WORKDIR /app", "FROM python:latest", "USER app", 'CMD ["x"]');
    expect(found(text, "untagged")).toEqual([1]);
    expect(found(text, "latest")).toEqual([3]);
    expect(check(text).passed).not.toContain("Base images are pinned to a tag");
  });

  it("treats a registry port as not a tag", () => {
    expect(found(lines("FROM registry.local:5000/app", "WORKDIR /a", "USER a", 'CMD ["x"]'), "untagged")).toEqual([1]);
  });

  it("accepts digests, scratch, build args, earlier stage names and --platform", () => {
    const text = lines(
      "FROM --platform=$BUILDPLATFORM golang:1.22 AS build",
      "WORKDIR /src",
      "FROM python@sha256:0123456789abcdef",
      "FROM $BASE_IMAGE",
      "FROM build AS test",
      "FROM scratch",
      "USER 65532",
      'ENTRYPOINT ["/app"]',
    );
    const r = check(text);
    expect(ids(r.findings)).not.toContain("untagged");
    expect(ids(r.findings)).not.toContain("latest");
  });
});

describe("user", () => {
  it("flags a final stage with no USER (no line, since nothing is there)", () => {
    const r = check(lines("FROM alpine:3.20", "WORKDIR /a", 'CMD ["x"]'));
    const root = r.findings.filter((f) => f.id === "root");
    expect(root).toHaveLength(1);
    expect(root[0]).toMatchObject({ severity: "high", title: "The container runs as root" });
    expect(root[0].line).toBeUndefined();
  });

  it("flags a USER only in the build stage", () => {
    expect(found(lines("FROM node:22 AS b", "USER node", "FROM node:22-slim", "WORKDIR /a", 'CMD ["x"]'), "root")).toEqual([undefined]);
  });

  it("flags switching back to root on that line", () => {
    expect(found(lines("FROM alpine:3.20", "WORKDIR /a", "USER app", "USER root", 'CMD ["x"]'), "root")).toEqual([4]);
    expect(found(lines("FROM alpine:3.20", "WORKDIR /a", "USER 0:0", 'CMD ["x"]'), "root")).toEqual([3]);
  });

  it("trusts distroless nonroot images without a USER", () => {
    expect(found(lines("FROM gcr.io/distroless/static-debian12:nonroot", "WORKDIR /a", 'CMD ["/app"]'), "root")).toEqual([]);
  });
});

describe("RUN checks", () => {
  it("flags apt-get install without -y, --no-install-recommends or list cleanup on the RUN's first line", () => {
    const text = withLines("RUN apt-get update && \\", "    apt-get install curl");
    expect(found(text, "apt-yes")).toEqual([3]);
    expect(found(text, "apt-recommends")).toEqual([3]);
    expect(found(text, "apt-lists")).toEqual([3]);
    expect(found(text, "apt-update-alone")).toEqual([]);
  });

  it("does not flag a well-formed apt-get install", () => {
    const text = withLines("RUN apt-get update && apt-get install -y --no-install-recommends curl && rm -rf /var/lib/apt/lists/*");
    expect(check(text).findings).toEqual([]);
  });

  // Regression test, fixed 2026-11-30. Was: the -y check is /\s-y\b|--yes|--assume-yes/, so combined short flags such as -yq or -qy
  // (both mean "assume yes, quiet") are reported as "apt-get install without -y".
  it("accepts -y combined with other short flags such as -yq", () => {
    const text = withLines("RUN apt-get update && apt-get install -yq --no-install-recommends curl && rm -rf /var/lib/apt/lists/*");
    expect(found(text, "apt-yes")).toEqual([]);
  });

  // Regression test, fixed 2026-12-09. Was: a RUN --mount=type=cache over the apt lists or the pip and apk caches keeps them out of
  // the layer, but the checker still reported "apt lists are left in the layer", "pip install keeps its cache" and "apk add without --no-cache".
  it("accepts cache mounts in place of deleting the cache", () => {
    const text = withLines(
      "RUN --mount=type=cache,target=/var/cache/apt,sharing=locked --mount=type=cache,target=/var/lib/apt/lists,sharing=locked \\",
      "    apt-get update && apt-get install -y --no-install-recommends curl",
      "RUN --mount=type=cache,target=/root/.cache/pip pip install flask",
      "RUN --mount=type=cache,target=/var/cache/apk apk add curl",
    );
    // No image has both apt-get and apk; that is reported on its own
    expect(ids(check(text).findings)).toEqual(["wrong-package-tool", "single-stage"]);
    expect(found(withLines("RUN --mount=type=cache,target=/root/.npm npm ci", "RUN pip install flask"), "pip-cache")).toEqual([4]);
  });

  it("flags apt-get update in its own RUN and apt instead of apt-get", () => {
    const text = withLines("RUN apt-get update", "RUN apt install -y curl");
    expect(found(text, "apt-update-alone")).toEqual([3]);
    expect(found(text, "apt-cli")).toEqual([4]);
  });

  it("flags pip without --no-cache-dir unless PIP_NO_CACHE_DIR is set", () => {
    expect(found(withLines("RUN pip install flask"), "pip-cache")).toEqual([3]);
    expect(found(withLines("RUN pip3 install --no-cache-dir flask"), "pip-cache")).toEqual([]);
    expect(found(withLines("ENV PIP_NO_CACHE_DIR=1", "RUN pip install flask"), "pip-cache")).toEqual([]);
  });

  it("flags apk add without --no-cache", () => {
    expect(found(withLines("RUN apk add curl"), "apk-cache")).toEqual([3]);
    expect(found(withLines("RUN apk add --no-cache curl"), "apk-cache")).toEqual([]);
  });

  it("flags piping a download into a shell", () => {
    expect(found(withLines("RUN curl -fsSL https://example.com/install.sh | bash"), "curl-pipe")).toEqual([3]);
    expect(found(withLines("RUN wget -qO- https://example.com/i | sh"), "curl-pipe")).toEqual([3]);
    expect(found(withLines("RUN curl -fsSLo /tmp/i.sh https://example.com/i.sh"), "curl-pipe")).toEqual([]);
  });

  it("flags sudo, chmod 777, chown -R and a lone cd", () => {
    const text = withLines("RUN sudo make install", "RUN chmod -R 777 /app", "RUN chown -R app:app /app", "RUN cd /app");
    expect(found(text, "sudo")).toEqual([3]);
    expect(found(text, "chmod-777")).toEqual([4]);
    expect(found(text, "chown-r")).toEqual([5]);
    expect(found(text, "cd")).toEqual([6]);
    expect(found(withLines("RUN cd /app && make"), "cd")).toEqual([]);
    expect(found(withLines("RUN chmod 755 /app/run"), "chmod-777")).toEqual([]);
  });

  it("flags a single-stage build that installs build tools", () => {
    expect(found(withLines("RUN apt-get update && apt-get install -y --no-install-recommends gcc && rm -rf /var/lib/apt/lists/*"), "single-stage")).toEqual([undefined]);
    expect(found(withLines("RUN echo hello"), "single-stage")).toEqual([]);
  });
});

describe("ADD, secrets and copy order", () => {
  it("flags ADD for plain files but not URLs or archives", () => {
    const text = withLines("ADD app.py /app/", "ADD https://example.com/tool /usr/local/bin/tool", "ADD rootfs.tar.gz /");
    expect(found(text, "add")).toEqual([3]);
  });

  it("flags secrets in ENV and ARG values", () => {
    const text = withLines("ENV API_KEY=abc123", "ARG GITHUB_TOKEN=ghp_x", "ENV NODE_ENV=production", "ARG NPM_TOKEN");
    expect(found(text, "secret")).toEqual([3, 4]);
  });

  // Regression test, fixed 2026-12-09. Was: any name containing TOKEN, SECRET or PASSWORD was a secret, so TOKEN_URL,
  // GITHUB_TOKEN_PATH and PASSWORD_FILE (which point at a secret, not hold one) were reported as high-severity secrets.
  it("does not flag names that describe where a secret is, only names that hold one", () => {
    const text = withLines(
      "ARG TOKEN_URL=https://auth.example.com/token",
      "ENV GITHUB_TOKEN_PATH=/run/secrets/gh SECRET_NAME=db TOKEN_TTL=60",
      "ENV DB_PASSWORD_FILE=/run/secrets/db",
      "ENV AWS_ACCESS_KEY_ID=AKIA0000",
    );
    expect(found(text, "secret")).toEqual([]);
  });

  it("still flags real secrets, in any position, legacy form or camel case", () => {
    const text = withLines(
      "ENV NODE_ENV=production DB_PASSWORD=hunter2",
      "ENV AWS_SECRET_ACCESS_KEY wJalr",
      "ARG npmToken=abc",
      "ENV SECRET_KEY_BASE=abc DB_PASS=x",
      "ARG NPM_TOKEN",
      'ENV API_KEY=""',
    );
    expect(found(text, "secret")).toEqual([3, 4, 5, 6]);
  });

  it("flags COPY . . before a dependency install, and COPY . . itself", () => {
    const text = withLines("COPY . .", "RUN pip install --no-cache-dir -r requirements.txt");
    expect(found(text, "cache-order")).toEqual([3]);
    expect(found(text, "dockerignore")).toEqual([3]);
  });

  it("does not flag copy order when the lockfile is installed first", () => {
    const text = withLines("COPY requirements.txt .", "RUN pip install --no-cache-dir -r requirements.txt", "COPY . .");
    expect(found(text, "cache-order")).toEqual([]);
    expect(found(text, "dockerignore")).toEqual([5]);
  });
});

describe("structure", () => {
  it("flags a missing WORKDIR and a missing CMD", () => {
    const r = check(lines("FROM alpine:3.20", "USER app"));
    expect(ids(r.findings)).toEqual(expect.arrayContaining(["workdir", "no-cmd"]));
    expect(r.passed).not.toContain("CMD / ENTRYPOINT in exec form");
  });

  it("only counts CMD in the final stage", () => {
    expect(found(lines("FROM node:22 AS b", 'CMD ["x"]', "FROM node:22-slim", "WORKDIR /a", "USER node"), "no-cmd")).toEqual([undefined]);
  });

  it("flags shell-form CMD and ENTRYPOINT on their lines", () => {
    const text = lines("FROM alpine:3.20", "WORKDIR /a", "USER app", "ENTRYPOINT /app/run", "CMD node server.js");
    expect(found(text, "shell-form")).toEqual([4, 5]);
    expect(check(text).passed).not.toContain("CMD / ENTRYPOINT in exec form");
  });

  it("flags MAINTAINER", () => {
    expect(found(lines("FROM alpine:3.20", "MAINTAINER me@example.com", "WORKDIR /a", "USER a", 'CMD ["x"]'), "maintainer")).toEqual([2]);
  });

  it("drops the HEALTHCHECK note when one is present", () => {
    const r = check(withLines("HEALTHCHECK CMD wget -q -O- http://localhost/ || exit 1"));
    expect(r.passed.some((p) => p.startsWith("No HEALTHCHECK"))).toBe(false);
  });

  it("sorts findings by severity, then line", () => {
    const text = lines("FROM python", "ADD app.py /app/", "ENV SECRET_KEY=x", "CMD python app.py");
    const severities = check(text).findings.map((f) => f.severity);
    expect(severities).toEqual([...severities].sort((a, b) => ["high", "medium", "low"].indexOf(a) - ["high", "medium", "low"].indexOf(b)));
    expect(check(text).findings.filter((f) => f.severity === "high").map((f) => [f.id, f.line])).toEqual([
      ["root", undefined],
      ["untagged", 1],
      ["secret", 3],
    ]);
  });
});

describe("pipefail", () => {
  it("flags a shell-form RUN with a pipe on its line", () => {
    expect(found(withLines("RUN curl -fsSL https://example.com/x.tar.gz | tar -xz -C /opt"), "pipefail")).toEqual([3]);
    expect(found(withLines("RUN ps aux |& grep app"), "pipefail")).toEqual([3]);
  });

  it("flags a pipe inside a heredoc body", () => {
    expect(found(withLines("RUN <<EOF", "wget -qO- https://example.com/list | sort > /list", "EOF"), "pipefail")).toEqual([3]);
  });

  it("ignores ||, pipes in quotes or comments, and exec form", () => {
    expect(found(withLines("RUN test -f /a || exit 1"), "pipefail")).toEqual([]);
    expect(found(withLines("RUN grep -E 'a|b' /etc/hosts && echo \"x | y\""), "pipefail")).toEqual([]);
    expect(found(withLines("RUN <<EOF", "# a | b in a comment", "echo hi", "EOF"), "pipefail")).toEqual([]);
    expect(found(withLines('RUN ["sh", "-c", "a | b"]'), "pipefail")).toEqual([]);
    expect(found(withLines("RUN echo a\\|b"), "pipefail")).toEqual([]);
  });

  it("accepts set -o pipefail in the RUN, in any spelling", () => {
    expect(found(withLines("RUN set -o pipefail && curl -fsSL https://x | tar -x"), "pipefail")).toEqual([]);
    expect(found(withLines("RUN set -euo pipefail; curl -fsSL https://x | tar -x"), "pipefail")).toEqual([]);
    expect(found(withLines("RUN set -eux -o pipefail; curl -fsSL https://x | tar -x"), "pipefail")).toEqual([]);
  });

  it("accepts a SHELL with pipefail earlier in the stage, and stages built FROM it", () => {
    const text = lines(
      "FROM debian:12-slim AS base",
      'SHELL ["/bin/bash", "-o", "pipefail", "-c"]',
      "RUN curl -fsSL https://x | tar -x",
      "FROM base AS app",
      "RUN curl -fsSL https://y | tar -x",
      "FROM debian:12-slim",
      "RUN curl -fsSL https://z | tar -x",
    );
    expect(found(text, "pipefail")).toEqual([7]);
  });

  it("flags RUNs before the SHELL, and after a SHELL without pipefail", () => {
    const text = lines(
      "FROM debian:12-slim",
      "RUN a | b",
      'SHELL ["/bin/bash", "-o", "pipefail", "-c"]',
      "RUN c | d",
      'SHELL ["/bin/bash", "-c"]',
      "RUN e | f",
    );
    expect(found(text, "pipefail")).toEqual([2, 6]);
  });

  it("skips Windows shells", () => {
    expect(found(lines("FROM mcr.microsoft.com/windows/servercore:ltsc2022", 'SHELL ["powershell", "-Command"]', "RUN Get-ChildItem | Select-Object Name"), "pipefail")).toEqual([]);
  });

  it("is medium severity", () => {
    expect(check(withLines("RUN a | b")).findings.find((f) => f.id === "pipefail")?.severity).toBe("medium");
  });
});

describe("multi-stage references", () => {
  it("passes a clean multi-stage build", () => {
    const r = check(CLEAN);
    expect(ids(r.findings).filter((id) => id.startsWith("stage-"))).toEqual([]);
  });

  it("accepts stage names in any case, numeric indexes and external images", () => {
    const text = lines(
      "FROM golang:1.23 AS Builder",
      "RUN go build -o /out/app .",
      "FROM alpine:3.20",
      "COPY --from=builder /out/app /app",
      "COPY --from=0 /out/app /app2",
      "COPY --from=nginx:1.27 /etc/nginx/nginx.conf /etc/nginx/",
      "COPY --from=ghcr.io/org/tools:1.0 /bin/tool /bin/",
      "COPY --from=$STAGE /x /x",
      "WORKDIR /a",
      "USER app",
      'CMD ["/app"]',
    );
    expect(ids(check(text).findings).filter((id) => id.startsWith("stage-"))).toEqual([]);
  });

  it("flags a --from name that matches no stage, and suggests a close one", () => {
    const text = lines("FROM golang:1.23 AS builder", "FROM alpine:3.20", "COPY --from=build /out/app /app");
    expect(found(text, "stage-missing")).toEqual([3]);
    const f = check(text).findings.find((x) => x.id === "stage-missing")!;
    expect(f.severity).toBe("medium");
    expect(f.detail).toContain("Did you mean builder?");
  });

  it("flags a numeric --from past the last stage as high", () => {
    const text = lines("FROM golang:1.23", "FROM alpine:3.20", "COPY --from=2 /out/app /app");
    expect(found(text, "stage-missing")).toEqual([3]);
    expect(check(text).findings.find((f) => f.id === "stage-missing")?.severity).toBe("high");
  });

  it("flags duplicate stage names, ignoring case", () => {
    const text = lines("FROM node:22 AS build", "FROM node:22 AS Build", "FROM alpine:3.20", "COPY --from=build /a /a");
    expect(found(text, "stage-duplicate")).toEqual([2]);
    expect(found(text, "stage-missing")).toEqual([]);
  });

  it("flags FROM of a stage that is only defined later", () => {
    const text = lines("FROM build AS app", "COPY . .", "FROM golang:1.23 AS build");
    expect(found(text, "stage-order")).toEqual([1]);
    expect(check(text).findings.find((f) => f.id === "stage-order")?.severity).toBe("high");
  });

  it("does not flag FROM image AS the same name, or FROM an earlier stage", () => {
    expect(found(lines("FROM node:22 AS node", "FROM node AS app"), "stage-order")).toEqual([]);
    expect(found(lines("FROM node AS node"), "stage-order")).toEqual([]);
  });

  it("flags COPY --from a stage defined further down as low", () => {
    const text = lines("FROM alpine:3.20 AS app", "COPY --from=build /out /out", "FROM golang:1.23 AS build");
    expect(found(text, "stage-order")).toEqual([2]);
    expect(check(text).findings.find((f) => f.id === "stage-order")?.severity).toBe("low");
    expect(found(text, "stage-missing")).toEqual([]);
  });

  it("flags COPY --from its own stage, by name or index", () => {
    expect(found(lines("FROM alpine:3.20 AS app", "COPY --from=app /a /b"), "stage-self")).toEqual([2]);
    expect(found(lines("FROM golang:1.23", "FROM alpine:3.20", "COPY --from=1 /a /b"), "stage-self")).toEqual([3]);
  });
});
