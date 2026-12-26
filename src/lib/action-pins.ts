/**
 * Asks GitHub which commit a tag or branch of a public action points at, from the visitor's browser
 * and without a token. GitHub answers 60 of these an hour from one network. It runs only when the
 * visitor presses the button, and only the action's name and tag are sent.
 */
import { pinKey, type ActionRef } from "./gha-fix";
import type { Fetch } from "./github-repo";

/** Lookups in one go, well under GitHub's hourly limit. */
export const MAX_LOOKUPS = 30;

export interface PinResult {
  /** Commit by "owner/name@ref". */
  pins: Record<string, string>;
  /** Refs GitHub does not know, or that are private. */
  missing: string[];
  /** Set when the lookup stopped early, in words for the visitor. */
  problem?: string;
}

export async function lookUpPins(refs: ActionRef[], fetcher: Fetch = (url, init) => fetch(url, init)): Promise<PinResult> {
  const result: PinResult = { pins: {}, missing: [] };
  const queue = refs.slice(0, MAX_LOOKUPS);
  if (refs.length > queue.length) result.problem = `Only the first ${MAX_LOOKUPS} actions were looked up. Press the button again for the rest.`;
  let stop = false;

  async function worker() {
    for (let ref = queue.shift(); ref && !stop; ref = queue.shift()) {
      const key = pinKey(ref);
      let response: Response;
      try {
        response = await fetcher(`https://api.github.com/repos/${ref.repo}/commits/${encodeURIComponent(ref.ref)}`, {
          headers: { Accept: "application/vnd.github.sha" },
        });
      } catch {
        stop = true;
        result.problem = "GitHub could not be reached. Check your connection, and any extension that blocks api.github.com.";
        return;
      }
      if (response.ok) {
        const sha = (await response.text()).trim();
        if (/^[0-9a-f]{40}$/.test(sha)) result.pins[key] = sha;
        else result.missing.push(key);
      } else if (response.status === 404 || response.status === 422) {
        result.missing.push(key);
      } else {
        stop = true;
        result.problem =
          response.status === 403 || response.status === 429
            ? "GitHub allows 60 of these lookups an hour from one network, and yours has used them. Try again later."
            : `GitHub answered with error ${response.status}. Try again in a minute.`;
        return;
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(4, queue.length) }, worker));
  return result;
}
