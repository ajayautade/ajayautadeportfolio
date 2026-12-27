/**
 * Carries a pasted file from one tool to another inside the open tab.
 *
 * It lives in memory for one page change only: not in the address, not in storage. That keeps the
 * promise that nothing typed is stored, works for files too long for a link, and is safe for the
 * tools that hold secrets and so have no share link.
 */
let waiting: { slug: string; text: string } | null = null;

export function handOff(slug: string, text: string) {
  waiting = { slug, text };
}

/** The text sent to this tool, once. Anything meant for another tool is dropped. */
export function takeHandOff(slug: string): string | null {
  const text = waiting?.slug === slug ? waiting.text : null;
  waiting = null;
  return text;
}
