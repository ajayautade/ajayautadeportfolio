import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { gzipSync } from "node:zlib";
import { afterAll, describe, expect, it } from "vitest";
import { createTar, downloadName, mimeFor } from "./download";

describe("downloadName", () => {
  it("takes the file name from a path-like title", () => {
    expect(downloadName("kubernetes.yaml")).toBe("kubernetes.yaml");
    expect(downloadName("web/templates/deployment-web.yaml")).toBe("deployment-web.yaml");
    expect(downloadName(".github/workflows/deploy.yml")).toBe("deploy.yml");
    expect(downloadName("main.tf")).toBe("main.tf");
  });

  it("gives nothing for titles that are not file names", () => {
    expect(downloadName(undefined)).toBeUndefined();
    expect(downloadName("Apply it with the AWS CLI")).toBeUndefined();
    expect(downloadName("Permissions → CORS")).toBeUndefined();
    expect(downloadName("script.sh")).toBeUndefined();
  });

  it("maps file names to MIME types", () => {
    expect(mimeFor("a.json")).toBe("application/json");
    expect(mimeFor("a.yml")).toBe("application/yaml");
    expect(mimeFor("main.tf")).toBe("text/plain");
    expect(mimeFor("Dockerfile")).toBe("application/octet-stream");
  });
});

describe("createTar", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "tar-test-"));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  const longName = `chart/templates/${"a".repeat(90)}/deployment.yaml`;
  const files = [
    { path: "chart/Chart.yaml", content: "apiVersion: v2\nname: chart\n" },
    { path: "chart/values.yaml", content: "message: héllo ✓\n" },
    { path: "chart/templates/empty.yaml", content: "" },
    { path: longName, content: "x".repeat(1500) },
  ];

  it("writes an archive the system tar reads back byte for byte, gzipped or not", () => {
    const tar = createTar(files, 1_700_000_000);
    expect(tar.length % 512).toBe(0);
    for (const [name, bytes, flag] of [
      ["plain.tar", tar, "-xf"],
      ["chart.tgz", gzipSync(tar), "-xzf"],
    ] as const) {
      const out = path.join(dir, name.replace(".", "-"));
      writeFileSync(path.join(dir, name), bytes);
      execFileSync("mkdir", ["-p", out]);
      execFileSync("tar", [flag, path.join(dir, name), "-C", out]);
      for (const file of files) expect(readFileSync(path.join(out, file.path), "utf8")).toBe(file.content);
    }
  });

  it("refuses paths that would escape the folder", () => {
    expect(() => createTar([{ path: "../evil", content: "" }])).toThrow();
    expect(() => createTar([{ path: "/etc/passwd", content: "" }])).toThrow();
  });
});
