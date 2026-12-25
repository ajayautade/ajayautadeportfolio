import { describe, expect, it } from "vitest";
import { DOCKERFILE_FIXES, dockerfileFindingIds, imageFamily, plainWords } from "./dockerfile-fix";
import { applyFixes, planFixes } from "./fixes";

const plan = (text: string) => planFixes(text, DOCKERFILE_FIXES, dockerfileFindingIds);
const all = new Set(DOCKERFILE_FIXES.map((f) => f.id));
const correct = (text: string, only?: string[]) => applyFixes(text, DOCKERFILE_FIXES, dockerfileFindingIds, only ? new Set(only) : all);

describe("Dockerfile corrections", () => {
  it("corrects a typical first Dockerfile", () => {
    const before = `FROM node:22
WORKDIR /app
COPY . .
RUN npm ci
# start the API
CMD npm start`;
    expect(correct(before)).toBe(`FROM node:22
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
USER node
# start the API
CMD ["npm", "start"]`);
  });

  it("only changes what is surely the same without being asked", () => {
    const options = plan("FROM python:3.13-slim\nWORKDIR /app\nCOPY . .\nRUN pip install -r requirements.txt\nCMD python app.py");
    expect(options.filter((o) => !o.check).map((o) => o.id)).toEqual(["pip-cache", "shell-form"]);
    expect(options.filter((o) => o.check).map((o) => o.id)).toEqual(["cache-order", "root"]);
  });

  it("joins apt-get update to the install below it and cleans up", () => {
    expect(correct("FROM debian:12\nRUN apt-get update\nRUN apt-get install -y curl\nUSER 1000", ["apt-update-alone", "apt-lists"])).toBe(
      "FROM debian:12\nRUN apt-get update \\\n    && apt-get install -y curl \\\n    && rm -rf /var/lib/apt/lists/*\nUSER 1000",
    );
  });

  it("keeps the package lists when a later step still needs them", () => {
    const text = "FROM debian:12\nRUN apt-get update && apt-get install -y curl\nRUN apt-get install -y git\nUSER 1000";
    const out = correct(text, ["apt-lists"]);
    expect(out).toContain("install -y curl\n");
    expect(out).toContain("install -y git \\\n    && rm -rf");
  });

  it("turns apt into apt-get, then fixes what that brings up", () => {
    expect(correct("FROM debian:12\nRUN apt update && apt install git\nUSER 1000", ["apt-cli", "apt-yes"])).toBe(
      "FROM debian:12\nRUN apt-get update && apt-get install -y git\nUSER 1000",
    );
  });

  it("does not touch comments or package names", () => {
    const out = correct("FROM debian:12\nRUN apt update \\\n  # apt install is below\n  && apt install -y apt-transport-https\nUSER 1000", ["apt-cli"]);
    expect(out).toContain("# apt install is below");
    expect(out).toContain("apt-get install -y apt-transport-https");
  });

  it("leaves a command in shell form when it needs a shell", () => {
    for (const cmd of ["CMD node server.js --port $PORT", "CMD migrate && serve", "CMD exec gunicorn app", "CMD FOO=1 node app.js", "CMD /run.sh"])
      expect(correct(`FROM node:22\nWORKDIR /app\n${cmd}`, ["shell-form"])).toContain(cmd);
    // CMD next to an ENTRYPOINT is its arguments
    expect(correct('FROM node:22\nENTRYPOINT ["/start"]\nCMD npm start', ["shell-form"])).toContain("CMD npm start");
  });

  it("reads quoted words", () => {
    expect(plainWords(`java -jar "my app.jar" --name 'a b'`)).toEqual(["java", "-jar", "my app.jar", "--name", "a b"]);
    expect(plainWords(`echo "$HOME"`)).toBeNull();
    expect(plainWords(`echo 'open`)).toBeNull();
  });

  it("uses the user the image already has, or makes one the image can make", () => {
    const user = (from: string, extra = "") => correct(`${from}\nWORKDIR /app\n${extra}CMD ["x"]`, ["root"]).split("\n").filter((l) => /^(RUN|USER)/.test(l));
    expect(user("FROM node:22-alpine")).toEqual(["USER node"]);
    expect(user("FROM python:3.13-alpine")).toEqual(["RUN adduser -D -u 10001 app", "USER 10001"]);
    expect(user("FROM python:3.13-slim")).toEqual(["RUN useradd --create-home --uid 10001 app", "USER 10001"]);
    expect(user("FROM gcr.io/distroless/static-debian12")).toEqual(["USER 65532:65532"]);
    expect(user("FROM example.com/team/base:1")).toEqual(["USER 10001:10001"]);
    expect(user("FROM python:3.13-slim AS base\nFROM base")).toEqual(["RUN useradd --create-home --uid 10001 app", "USER 10001"]);
    expect(user("FROM debian:12", "RUN useradd -m web\n")).toEqual(["RUN useradd -m web", "USER web"]);
    // These start as root and drop to their own user
    expect(user("FROM postgres:17")).toEqual([]);
    expect(user("FROM nginx:1.29")).toEqual([]);
  });

  it("knows the shell for pipefail, and adds it once a stage", () => {
    const pipe = (from: string) => correct(`FROM ${from}\nRUN a | b\nRUN c | d\nUSER 1`, ["pipefail"]);
    expect(pipe("debian:12")).toBe('FROM debian:12\nSHELL ["/bin/bash", "-o", "pipefail", "-c"]\nRUN a | b\nRUN c | d\nUSER 1');
    expect(pipe("node:22-alpine")).toContain('SHELL ["/bin/ash", "-eo", "pipefail", "-c"]');
    expect(pipe("example.com/base:1")).not.toContain("SHELL");
  });

  it("does not move an install it does not understand", () => {
    for (const run of ["RUN npm ci && npm run build", "RUN pip install .", "RUN make deps"])
      expect(correct(`FROM node:22\nWORKDIR /app\nCOPY . .\n${run}\nUSER node\nCMD ["x"]`, ["cache-order"])).toContain(`COPY . .\n${run}`);
  });

  it("keeps ADD where it may unpack or fetch", () => {
    const out = correct("FROM debian:12\nADD app.conf /etc/\nADD git@github.com:o/r.git /src\nADD $FILE /x/\nUSER 1", ["add"]);
    expect(out).toContain("COPY app.conf /etc/");
    expect(out).toContain("ADD git@github.com:o/r.git /src");
    expect(out).toContain("ADD $FILE /x/");
  });

  it("changes nothing the second time", () => {
    const once = correct("FROM python:latest\nRUN apt update\nRUN apt install gcc\nWORKDIR /app\nCOPY . .\nRUN pip3 install -r requirements.txt\nMAINTAINER A \"B\" <a@b.c>\nCMD python app.py");
    expect(correct(once)).toBe(once);
    expect(plan(once)).toEqual([]);
  });
});

describe("imageFamily", () => {
  it("only trusts official images", () => {
    expect(imageFamily("python:3.13")).toBe("debian");
    expect(imageFamily("docker.io/library/python:3.13")).toBe("debian");
    expect(imageFamily("someone/python:3.13")).toBe("unknown");
    expect(imageFamily("eclipse-temurin:21-ubi9")).toBe("unknown");
    expect(imageFamily("$BASE")).toBe("unknown");
  });
});
