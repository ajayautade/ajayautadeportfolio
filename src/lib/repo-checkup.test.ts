import { describe, expect, it } from "vitest";
import {
  badgeMarkdown,
  badgeSvg,
  buildReport,
  checkerHref,
  checkFile,
  fileScore,
  fileUrl,
  fromShareParams,
  isPatch,
  MAX_FILE_BYTES,
  MAX_FILES,
  mdText,
  parseRepo,
  pickFiles,
  shareParams,
  toMarkdown,
  type RepoRef,
  type TreeFile,
} from "./repo-checkup";
import { decodeHash, fromBase64Url } from "./share";

const COMMIT = "b5605bdd5d80c67a29d705490a041e5577b22e48";
const repo: RepoRef = { owner: "octo", name: "app" };
const tree = (...paths: string[]): TreeFile[] => paths.map((path) => ({ path, size: 100 }));
const picked = (...paths: string[]) => pickFiles(tree(...paths)).files.map((f) => `${f.area}:${f.path}`);

const GOOD_DOCKERFILE = `FROM python:3.12-slim
WORKDIR /app
COPY . .
USER 1000
CMD ["python", "app.py"]`;

const DEPLOYMENT = `apiVersion: apps/v1
kind: Deployment
metadata:
  name: api
spec:
  selector:
    matchLabels: { app: api }
  template:
    metadata:
      labels: { app: api }
    spec:
      containers:
        - name: api
          image: api:latest`;

describe("parseRepo", () => {
  it("reads the forms people paste", () => {
    for (const text of [
      "octo/app",
      "github.com/octo/app",
      "https://github.com/octo/app",
      "https://github.com/octo/app/",
      "https://www.github.com/octo/app.git",
      "http://github.com/octo/app?tab=readme-ov-file#usage",
      "git@github.com:octo/app.git",
      "ssh://git@github.com/octo/app.git",
      "https://github.com/octo/app/issues/12",
      "  octo/app  ",
    ])
      expect(parseRepo(text), text).toEqual(repo);
  });

  it("keeps the branch, tag or commit", () => {
    expect(parseRepo("https://github.com/octo/app/tree/dev")).toEqual({ ...repo, ref: "dev" });
    expect(parseRepo("https://github.com/octo/app/tree/v1.2.0/deploy")).toEqual({ ...repo, ref: "v1.2.0" });
    expect(parseRepo("https://github.com/octo/app/blob/main/Dockerfile#L3")).toEqual({ ...repo, ref: "main" });
    expect(parseRepo(`https://github.com/octo/app/commit/${COMMIT}`)).toEqual({ ...repo, ref: COMMIT });
  });

  it("refuses anything else", () => {
    for (const text of ["", "octo", "https://github.com/octo", "https://gitlab.com/octo/app", "octo/..", "-x/app", "o c/app", "octo/a%2Fb", "https://github.com/octo/app/tree/..%2f..", "javascript://github.com/octo/app"])
      expect(parseRepo(text), text).toHaveProperty("error");
  });
});

describe("share link", () => {
  it("round-trips the repository and branch", () => {
    for (const r of [repo, { ...repo, ref: "feature/x" }]) expect(fromShareParams(new URLSearchParams(shareParams(r)))).toEqual(r);
  });

  it("ignores values that are not a repository or a branch", () => {
    expect(fromShareParams(new URLSearchParams({ repo: "https://evil.example/a/b" }))).toBeNull();
    expect(fromShareParams(new URLSearchParams({ repo: "octo/app", ref: "../../x" }))).toEqual(repo);
    expect(fromShareParams(new URLSearchParams())).toBeNull();
  });
});

describe("pickFiles", () => {
  it("finds each kind of file", () => {
    expect(picked("Dockerfile", "api/Dockerfile.prod", "web.Dockerfile", "Containerfile", ".github/workflows/ci.yml", "k8s/api.yaml").sort()).toEqual(
      ["docker:Containerfile", "docker:Dockerfile", "docker:api/Dockerfile.prod", "docker:web.Dockerfile", "kubernetes:k8s/api.yaml", "workflows:.github/workflows/ci.yml"],
    );
  });

  it("leaves out files that only look similar", () => {
    expect(
      picked(
        "Dockerfile.dockerignore", "Dockerfile.j2", "docs/dockerfile.md", "docker-compose.yml", "compose.prod.yaml", "values.yaml", "chart/Chart.yaml", "action.yml",
        ".github/dependabot.yml", ".github/workflows/sub/ci.yml", ".pre-commit-config.yaml", "node_modules/x/Dockerfile", "vendor/y/deploy.yaml", "README.md",
      ),
    ).toEqual([]);
  });

  it("lists Helm templates as skipped", () => {
    const result = pickFiles(tree("chart/Chart.yaml", "chart/templates/deployment.yaml", "chart/templates/_helpers.tpl", "other/templates/pod.yaml"));
    expect(result.files.map((f) => f.path)).toEqual(["other/templates/pod.yaml"]);
    expect(result.skipped).toEqual([{ reason: expect.stringContaining("Helm templates"), paths: ["chart/templates/deployment.yaml"] }]);
  });

  it("stops at the limit, taking likely manifests first", () => {
    const many = tree(...Array.from({ length: MAX_FILES.kubernetes + 5 }, (_, i) => `data/f${i}.yaml`), "services/api/k8s/deploy.yaml");
    const result = pickFiles(many);
    expect(result.files).toHaveLength(MAX_FILES.kubernetes);
    expect(result.files[0].path).toBe("services/api/k8s/deploy.yaml");
    expect(result.skipped[0].paths).toHaveLength(6);
  });

  it("skips very large files", () => {
    const result = pickFiles([{ path: "k8s/crds.yaml", size: MAX_FILE_BYTES + 1 }]);
    expect(result.files).toEqual([]);
    expect(result.skipped[0].paths).toEqual(["k8s/crds.yaml"]);
  });

  it("knows which Dockerfiles have a .dockerignore", () => {
    const { ignoreFor } = pickFiles(tree("api/Dockerfile", "api/.dockerignore", "web/Dockerfile", "job/Dockerfile", "job/Dockerfile.dockerignore"));
    expect([...ignoreFor].sort()).toEqual(["api/Dockerfile", "job/Dockerfile"]);
    expect(pickFiles(tree(".dockerignore", "api/Dockerfile")).ignoreFor.has("api/Dockerfile")).toBe(true);
  });
});

describe("fileScore", () => {
  it("counts each kind of problem once, at its worst", () => {
    expect(fileScore([])).toBe(100);
    expect(fileScore([{ id: "a", severity: "low" }, { id: "a", severity: "high" }, { id: "a", severity: "high" }, { id: "b", severity: "medium" }])).toBe(72);
  });

  it("never goes below zero", () => {
    expect(fileScore(Array.from({ length: 9 }, (_, i) => ({ id: String(i), severity: "high" as const })))).toBe(0);
  });
});

describe("checkFile", () => {
  it("drops the .dockerignore reminder when there is one", () => {
    const file = { path: "Dockerfile", area: "docker" as const };
    expect(checkFile(file, GOOD_DOCKERFILE, true)).toEqual({ report: { ...file, score: 100, findings: [] } });
    expect(checkFile(file, GOOD_DOCKERFILE, false)).toMatchObject({ report: { score: 98, findings: [{ id: "dockerignore" }] } });
  });

  it("lists the same finding once, with every line", () => {
    const outcome = checkFile(
      { path: ".github/workflows/ci.yml", area: "workflows" },
      "on: push\npermissions: {}\njobs:\n  a:\n    timeout-minutes: 5\n    runs-on: ubuntu-latest\n    steps:\n      - uses: org/tool@main\n      - uses: org/tool@main",
    );
    if (!("report" in outcome)) throw new Error("expected a report");
    expect(outcome.report.findings.filter((f) => f.id === "unpinned")).toMatchObject([{ lines: [8, 9] }]);
  });

  it("ignores YAML that is not Kubernetes", () => {
    const file = { path: "config/app.yaml", area: "kubernetes" as const };
    expect(checkFile(file, "name: x\nkind: thing")).toEqual({ ignore: true });
    expect(checkFile(file, "")).toEqual({ ignore: true });
  });

  it("does not score templates, patches or files with no workload", () => {
    const file = { path: "k8s/api.yaml", area: "kubernetes" as const };
    expect(checkFile(file, DEPLOYMENT.replace("api:latest", "{{ .Values.image }}"))).toHaveProperty("skip");
    expect(checkFile(file, "apiVersion: v1\nkind: Service\nmetadata:\n  name: api")).toHaveProperty("skip");
    expect(checkFile(file, "apiVersion: apps/v1\nkind: Deployment\nmetadata:\n  name: api\nspec:\n  replicas: 3")).toHaveProperty("skip");
    expect(checkFile(file, DEPLOYMENT)).toHaveProperty("report");
  });

  it("still reports a removed API version in a file with no workload", () => {
    const outcome = checkFile({ path: "k8s/i.yaml", area: "kubernetes" }, "apiVersion: extensions/v1beta1\nkind: Ingress\nmetadata:\n  name: web");
    expect(outcome).toMatchObject({ report: { findings: [{ id: "api-removed" }] } });
  });
});

describe("isPatch", () => {
  it("goes by the name or a missing selector", () => {
    expect(isPatch("overlays/prod/patch-api.yaml", DEPLOYMENT)).toBe(true);
    expect(isPatch("overlays/prod/api.yaml", "apiVersion: apps/v1\nkind: Deployment\nspec:\n  replicas: 2")).toBe(true);
    expect(isPatch("base/api.yaml", DEPLOYMENT)).toBe(false);
    expect(isPatch("dispatch/api.yaml", DEPLOYMENT)).toBe(false);
  });
});

const sample = () =>
  buildReport({
    repo,
    commit: COMMIT,
    picked: pickFiles(tree("Dockerfile", ".dockerignore", "k8s/api.yaml", "k8s/svc.yaml", "k8s/gone.yaml", "notes.yaml")),
    texts: new Map<string, string | null>([
      ["Dockerfile", GOOD_DOCKERFILE],
      ["k8s/api.yaml", DEPLOYMENT],
      ["k8s/svc.yaml", "apiVersion: v1\nkind: Service"],
      ["k8s/gone.yaml", null],
      ["notes.yaml", "a: 1"],
    ]),
  });

describe("checkerHref", () => {
  it("opens a file in its own checker with the text in the hash", () => {
    const [api, docker] = sample().files;
    expect(checkerHref(api)).toMatch(/^\/tools\/kubernetes-manifest-checker#manifest=/);
    const params = decodeHash(new URL(checkerHref(docker)!, "https://example.com").hash);
    expect(fromBase64Url(params.get("dockerfile")!)).toBe(GOOD_DOCKERFILE);
    expect(checkerHref({ ...docker, text: "x".repeat(20_001) })).toBeNull();
    expect(checkerHref({ ...docker, text: undefined })).toBeNull();
  });
});

describe("buildReport", () => {
  it("scores the files it could judge and says what it left out", () => {
    const r = sample();
    expect(r.files.map((f) => f.path)).toEqual(["k8s/api.yaml", "Dockerfile"]);
    const [api, docker] = r.files;
    expect(docker.score).toBe(100);
    expect(r.score).toBe(Math.floor((api.score + 100) / 2));
    expect(r.areas.map((a) => [a.id, a.files])).toEqual([["docker", 1], ["kubernetes", 1]]);
    expect(r.unread).toEqual(["k8s/gone.yaml"]);
    expect(r.skipped.flatMap((s) => s.paths)).toEqual(["k8s/svc.yaml"]);
    expect(r.counts.high + r.counts.medium + r.counts.low).toBe(api.findings.length);
  });

  it("has no score when there is nothing to check", () => {
    const r = buildReport({ repo, commit: COMMIT, picked: pickFiles([]), texts: new Map() });
    expect(r).toMatchObject({ score: null, files: [], areas: [] });
  });
});

describe("Markdown and links", () => {
  it("writes a report with line links at the commit that was read", () => {
    const md = toMarkdown(sample(), "https://example.com/#repo=octo%2Fapp");
    expect(md).toContain("# Repository checkup: octo/app");
    expect(md).toContain(`https://github.com/octo/app/blob/${COMMIT}/k8s/api.yaml#L14`);
    expect(md).toContain("- **Fix:** ");
    expect(md).toContain("2 files were left out");
    expect(md).toContain("Run it again: https://example.com/#repo=octo%2Fapp");
  });

  it("encodes odd file names", () => {
    expect(fileUrl(repo, "abc", "a b/#1)/Dockerfile", 2)).toBe("https://github.com/octo/app/blob/abc/a%20b/%231)/Dockerfile#L2");
  });

  it("neutralises Markdown, HTML and mentions from the repository", () => {
    expect(mdText("<img src=x> [a](b) `c`\n# d")).toBe("\\<img src=x\\> \\[a\\](b) \\`c\\` \\# d");
    expect(mdText("ping @octocat")).toBe("ping @\u200boctocat");
    expect(mdText("actions/checkout@v4")).toBe("actions/checkout@v4");
  });
});

describe("badge", () => {
  it("shows the score as text, for every score", () => {
    for (const score of [0, 7, 82, 100]) {
      const svg = badgeSvg(score);
      expect(svg).toContain(`${score}/100</text>`);
      expect(svg).toMatch(/^<svg [^>]*aria-label="repository checkup: /);
    }
  });

  it("links the image to a fresh checkup", () => {
    expect(badgeMarkdown("https://example.com", 82, "https://example.com/t#repo=o%2Fn")).toBe(
      "[![Repository checkup: 82/100](https://example.com/badge/repository-checkup/82.svg)](https://example.com/t#repo=o%2Fn)",
    );
  });
});
