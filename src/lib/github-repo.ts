/**
 * Reads a public GitHub repository from the visitor's browser, without a token.
 *
 * One checkup makes a single api.github.com request, for the file list. GitHub allows 60 of those an
 * hour from one IP address. The files themselves come from raw.githubusercontent.com, which does not
 * use up that allowance. Both hosts are in connect-src in next.config.ts.
 */
import { buildReport, encodePath, pickFiles, type RepoRef, type RepoReport, type TreeFile } from "./repo-checkup";

export class CheckupError extends Error {}

export type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

/** Files read at the same time. */
const CONCURRENCY = 6;

/** "at 14:05" in the visitor's own clock, from the header GitHub sends with a refusal. */
function resetTime(response: Response): string {
  const seconds = Number(response.headers.get("x-ratelimit-reset"));
  if (!Number.isFinite(seconds) || seconds <= 0) return "within the hour";
  return `at ${new Date(seconds * 1000).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`;
}

function refusal(response: Response, repo: RepoRef): CheckupError {
  const name = `${repo.owner}/${repo.name}`;
  if (response.status === 404)
    return new CheckupError(
      repo.ref
        ? `GitHub has no public repository ${name} with a branch, tag or commit called ${repo.ref}. A branch name with a slash cannot be read from a link; paste the repository's own link to check its default branch.`
        : `GitHub has no public repository called ${name}. Check the spelling. Private repositories cannot be read here; use the single-file checkers for those.`,
    );
  if (response.status === 409) return new CheckupError(`${name} is empty.`);
  if (response.status === 429 || (response.status === 403 && response.headers.get("x-ratelimit-remaining") === "0"))
    return new CheckupError(
      `GitHub allows 60 of these requests an hour from one network, and yours has used them. You can try again ${resetTime(response)}.`,
    );
  return new CheckupError(`GitHub would not list the files in ${name} (error ${response.status}). Try again in a minute.`);
}

interface Tree {
  commit: string;
  files: TreeFile[];
  truncated: boolean;
}

async function readTree(repo: RepoRef, fetcher: Fetch, signal?: AbortSignal): Promise<Tree> {
  const url = `https://api.github.com/repos/${repo.owner}/${repo.name}/git/trees/${encodeURIComponent(repo.ref ?? "HEAD")}?recursive=1`;
  let response: Response;
  try {
    response = await fetcher(url, { signal, headers: { Accept: "application/vnd.github+json" } });
  } catch (error) {
    if (signal?.aborted) throw error;
    throw new CheckupError("GitHub could not be reached. Check your connection, and any extension that blocks api.github.com.");
  }
  if (!response.ok) throw refusal(response, repo);

  const body = (await response.json()) as { sha?: unknown; truncated?: unknown; tree?: unknown };
  if (typeof body.sha !== "string" || !/^[0-9a-f]{40,64}$/.test(body.sha) || !Array.isArray(body.tree))
    throw new CheckupError("GitHub sent an answer this page does not understand. Try again in a minute.");
  const files = body.tree.flatMap((entry: { path?: unknown; mode?: unknown; type?: unknown; size?: unknown }) =>
    // 120000 is a symbolic link, whose content is only the path it points to.
    entry.type === "blob" && entry.mode !== "120000" && typeof entry.path === "string"
      ? [{ path: entry.path, size: typeof entry.size === "number" ? entry.size : 0 }]
      : [],
  );
  return { commit: body.sha, files, truncated: body.truncated === true };
}

/** Reads the repository and returns its report. Throws CheckupError with a message for the visitor. */
export async function checkRepository(
  repo: RepoRef,
  options: { fetcher?: Fetch; signal?: AbortSignal; onProgress?: (read: number, total: number) => void } = {},
): Promise<RepoReport> {
  const { signal, onProgress } = options;
  const fetcher: Fetch = options.fetcher ?? ((url, init) => fetch(url, init));
  const tree = await readTree(repo, fetcher, signal);
  const picked = pickFiles(tree.files);

  const texts = new Map<string, string | null>();
  const total = picked.files.length;
  let next = 0;
  let limited = false;
  onProgress?.(0, total);

  async function worker() {
    while (next < total) {
      const { path } = picked.files[next++];
      let text: string | null = null;
      if (!limited) {
        try {
          const response = await fetcher(
            `https://raw.githubusercontent.com/${repo.owner}/${repo.name}/${tree.commit}/${encodePath(path)}`,
            { signal },
          );
          if (response.ok) text = await response.text();
          // Asking again for the rest would only prolong the block.
          else if (response.status === 429) limited = true;
        } catch (error) {
          if (signal?.aborted) throw error;
        }
      }
      texts.set(path, text);
      onProgress?.(texts.size, total);
    }
  }
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, total) }, worker));

  return buildReport({ repo, commit: tree.commit, picked, texts, truncated: tree.truncated });
}
