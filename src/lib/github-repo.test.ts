import { describe, expect, it, vi } from "vitest";
import nextConfig from "../../next.config";
import { checkRepository, CheckupError, type Fetch } from "./github-repo";
import type { RepoRef } from "./repo-checkup";

const COMMIT = "b5605bdd5d80c67a29d705490a041e5577b22e48";
const repo: RepoRef = { owner: "octo", name: "app" };
const blob = (path: string, mode = "100644") => ({ path, mode, type: "blob", size: 50 });
const treeResponse = (...entries: object[]) => new Response(JSON.stringify({ sha: COMMIT, tree: entries, truncated: false }));

/** A GitHub that answers the file list with `list` and each raw file with `file`. */
const github = (list: () => Response, file: (path: string) => Response = () => new Response("FROM alpine:3.20")) =>
  vi.fn<Fetch>(async (url) =>
    url.startsWith("https://api.github.com/") ? list() : file(decodeURIComponent(url.split(`${COMMIT}/`)[1])),
  );

const message = async (list: () => Response, ref?: string) => {
  const error = await checkRepository({ ...repo, ref }, { fetcher: github(list) }).catch((e: unknown) => e);
  expect(error).toBeInstanceOf(CheckupError);
  return (error as CheckupError).message;
};

describe("checkRepository", () => {
  it("makes one API request, then reads the files at that commit", async () => {
    const fetcher = github(() => treeResponse(blob("Dockerfile"), blob("my app/Dockerfile"), blob("README.md"), { path: "api", mode: "040000", type: "tree" }));
    const progress: [number, number][] = [];
    const report = await checkRepository(repo, { fetcher, onProgress: (read, total) => progress.push([read, total]) });
    expect(fetcher.mock.calls.map(([url]) => url).sort()).toEqual([
      "https://api.github.com/repos/octo/app/git/trees/HEAD?recursive=1",
      `https://raw.githubusercontent.com/octo/app/${COMMIT}/Dockerfile`,
      `https://raw.githubusercontent.com/octo/app/${COMMIT}/my%20app/Dockerfile`,
    ]);
    expect(report.commit).toBe(COMMIT);
    expect(report.files).toHaveLength(2);
    expect(progress.at(0)).toEqual([0, 2]);
    expect(progress.at(-1)).toEqual([2, 2]);
  });

  it("asks for the branch in the link", async () => {
    const fetcher = github(() => treeResponse());
    await checkRepository({ ...repo, ref: "feature/x" }, { fetcher });
    expect(fetcher.mock.calls[0][0]).toBe("https://api.github.com/repos/octo/app/git/trees/feature%2Fx?recursive=1");
  });

  it("does not follow symbolic links", async () => {
    const report = await checkRepository(repo, { fetcher: github(() => treeResponse(blob("Dockerfile", "120000"))) });
    expect(report.score).toBeNull();
  });

  it("explains each refusal", async () => {
    expect(await message(() => new Response("", { status: 404 }))).toContain("no public repository called octo/app");
    expect(await message(() => new Response("", { status: 404 }), "dev")).toContain("called dev");
    expect(await message(() => new Response("", { status: 409 }))).toContain("empty");
    expect(await message(() => new Response("", { status: 500 }))).toContain("error 500");
    expect(await message(() => new Response("", { status: 403, headers: { "x-ratelimit-remaining": "0", "x-ratelimit-reset": "1798047653" } }))).toMatch(/60 .* an hour.* try again at /);
    expect(await message(() => new Response("{}"))).toContain("does not understand");
    expect(
      await message(() => {
        throw new TypeError("Failed to fetch");
      }),
    ).toContain("could not be reached");
  });

  it("reports files GitHub did not return, and stops asking once it is blocked", async () => {
    const files = Array.from({ length: 20 }, (_, i) => blob(`s${String(i).padStart(2, "0")}/Dockerfile`));
    const fetcher = github(() => treeResponse(...files), (path) => new Response("FROM alpine:3.20", { status: path < "s03" ? 200 : 429 }));
    const report = await checkRepository(repo, { fetcher });
    expect(report.files).toHaveLength(3);
    expect(report.unread).toHaveLength(17);
    expect(fetcher.mock.calls.length).toBeLessThan(15);
  });

  it("stops when it is aborted", async () => {
    const controller = new AbortController();
    const fetcher = vi.fn<Fetch>(async (_url, init) => {
      controller.abort();
      init?.signal?.throwIfAborted();
      return new Response("");
    });
    await expect(checkRepository(repo, { fetcher, signal: controller.signal })).rejects.not.toBeInstanceOf(CheckupError);
  });
});

describe("Content Security Policy", () => {
  it("lets the page reach the two GitHub hosts it reads from, and nothing wider", async () => {
    const rules = await nextConfig.headers!();
    const csp = rules[0].headers.find((h) => h.key === "Content-Security-Policy")!.value;
    const connect = csp.split("; ").find((d) => d.startsWith("connect-src"))!.split(" ");
    expect(connect).toContain("https://api.github.com");
    expect(connect).toContain("https://raw.githubusercontent.com");
    expect(connect).not.toContain("https:");
  });
});
