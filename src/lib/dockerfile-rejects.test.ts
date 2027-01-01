import { describe, expect, it } from "vitest";
import { applyFixes } from "./fixes";
import { checkDockerfile, type Finding } from "./dockerfile";
import { DOCKERFILE_FIXES, dockerfileFindingIds } from "./dockerfile-fix";
import { endedSupport, repairJson } from "./dockerfile-rejects";

const NOW = Date.parse("2026-12-28");
const find = (text: string, id: string): Finding[] => {
  const r = checkDockerfile(text, NOW);
  if ("error" in r) throw new Error(r.error);
  return r.findings.filter((f) => f.id === id);
};
const lines = (text: string, id: string) => find(text, id).map((f) => f.line);

describe("commands", () => {
  it("finds a list that is not JSON, and writes it as JSON", () => {
    const text = `FROM node:24-slim\nUSER node\nCMD ['node', 'server.js']\n`;
    expect(lines(text, "json-form")).toEqual([3]);
    expect(applyFixes(text, DOCKERFILE_FIXES, dockerfileFindingIds, new Set(["json-form"]))).toContain('CMD ["node", "server.js"]\n');
    expect([repairJson("[node, server.js]"), repairJson(`["node", 'a b', x]`), repairJson("[“node”, “x.js”]")]).toEqual(['["node", "server.js"]', '["node", "a b", "x"]', '["node", "x.js"]']);
  });

  it("leaves valid lists and shell tests alone", () => {
    expect(find(`FROM a:1\nRUN [ -f x ] && echo y\nRUN [[ -f x ]] || true\nRUN ["ls", "-l"]\nCOPY ["a b", "c/"]\nCMD [ "node", "x" ]\n`, "json-form")).toEqual([]);
  });

  it("finds a second CMD in one stage only", () => {
    expect(lines("FROM a:1\nCMD [\"a\"]\nFROM b:1\nCMD [\"b\"]\nCMD [\"c\"]\n", "command-twice")).toEqual([5]);
  });
});

describe("packages and users", () => {
  it("finds an install after USER, also through a stage", () => {
    expect(lines("FROM debian:13-slim AS base\nRUN useradd app\nUSER app\nFROM base\nRUN apt-get update && apt-get install -y git\nUSER root\nRUN apt-get install -y curl\n", "install-as-user")).toEqual([5]);
  });

  it("knows which package tool an image has", () => {
    expect(lines("FROM node:24-alpine\nRUN apt-get install -y git\n", "wrong-package-tool")).toEqual([2]);
    expect(lines("FROM python:3.13-slim\nRUN apk add git\n", "wrong-package-tool")).toEqual([2]);
    expect(find("FROM node:24-alpine\nRUN apk add --no-cache git\nFROM node:24\nRUN apt-get install -y git\n", "wrong-package-tool")).toEqual([]);
  });

  it("finds a health check that calls a missing curl", () => {
    expect(lines("FROM node:24-slim\nHEALTHCHECK CMD curl -f http://localhost/\n", "health-curl")).toEqual([2]);
    expect(find("FROM node:24-slim\nRUN apt-get install -y curl\nHEALTHCHECK CMD curl -f http://localhost/\n", "health-curl")).toEqual([]);
    expect(find("FROM node:24\nHEALTHCHECK CMD curl -f http://localhost/\n", "health-curl")).toEqual([]);
  });
});

describe("variables and files", () => {
  it("finds a global ARG used inside a stage", () => {
    const text = "ARG VERSION=1.2\nFROM app:${VERSION}\nRUN echo $VERSION\nRUN echo $VERSION\nFROM app:2\nARG VERSION\nRUN echo ${VERSION}\n";
    expect(lines(text, "global-arg")).toEqual([3]);
  });

  it("finds settings that end with their RUN", () => {
    expect(lines("FROM a:1\nRUN export PATH=/x:$PATH\nRUN source venv/bin/activate\nRUN . venv/bin/activate && pip install -r r.txt\nRUN export A=1 && make\n", "lost-shell")).toEqual([2, 3]);
  });

  it("finds secret files and paths outside the context", () => {
    expect(lines("FROM a:1\nCOPY .env .\nCOPY .env.example .\nCOPY keys/id_rsa /root/.ssh/\nCOPY --from=0 /.env .\n", "secret-file")).toEqual([2, 4]);
    expect(lines("FROM a:1\nCOPY ../shared ./shared\nCOPY ./a ../b\n", "outside-context")).toEqual([2]);
  });

  it("finds downloads with the certificate check off", () => {
    expect(lines("FROM a:1\nRUN curl -fsSLk https://a.b/x -o x\nRUN curl -fsSL https://a.b/k -o /usr/k\nRUN wget --no-check-certificate https://a.b\nRUN npm config set strict-ssl false\n", "no-tls-check")).toEqual([2, 4, 5]);
  });
});

describe("end of support", () => {
  it("reads the version and the system under it", () => {
    const what = (image: string) => endedSupport(image, NOW).map((e) => e.what);
    expect(what("node:20-alpine")).toEqual(["Node.js 20"]);
    expect(what("docker.io/library/python:3.10-slim-bullseye")).toEqual(["Python 3.10", "Debian bullseye"]);
    expect(what("golang:1.26-alpine3.20")).toEqual(["Alpine 3.20"]);
    expect(what("ubuntu:20.04")).toEqual(["Ubuntu 20.04"]);
    expect(what("debian:buster-slim")).toEqual(["Debian buster"]);
    for (const image of ["node:24", "node:22-bookworm-slim", "python:3.13", "alpine:3.25", "ubuntu:24.04", "ghcr.io/acme/node:16", "node:latest", "nginx:1.18"]) expect(what(image)).toEqual([]);
  });

  it("starts on the day support ends", () => {
    expect(endedSupport("node:22", Date.parse("2027-04-29"))).toEqual([]);
    expect(endedSupport("node:22", Date.parse("2027-05-02"))).toHaveLength(1);
  });
});

it("does not praise or polish a line that cannot run", () => {
  const out = checkDockerfile("FROM node:24-alpine\nRUN apt-get install -y git\nUSER node\nCMD ['node', 'a.js']\n");
  if ("error" in out) throw new Error(out.error);
  expect(out.findings.map((f) => f.id).filter((id) => /^apt-/.test(id))).toEqual([]);
  expect(out.passed.join()).not.toContain("exec form");
});
