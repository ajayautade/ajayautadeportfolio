"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { ArrowRight, Search } from "lucide-react";
import { cleanPaste, detectFile, detectLine } from "@/lib/paste";
import { searchPosts } from "@/lib/post-search";
import { encodeHash } from "@/lib/share";
import { getTool, toolPath, tools, toolSearchDocs } from "@/lib/tools";
import SendTo from "./SendTo";

/**
 * Search box for /tools. It also takes a pasted file and names the tool that reads it, for visitors who
 * have the file but not the name of the tool. Without a query it shows `children`, the full list.
 */
export default function ToolSearch({ children }: { children: React.ReactNode }) {
  const [query, setQuery] = useState("");
  /** A pasted file. The box itself holds one line, so the text is kept here. */
  const [file, setFile] = useState<string | null>(null);
  const matches = useMemo(() => searchPosts(toolSearchDocs(), query), [query]);
  const shown = matches?.flatMap((slug) => tools.find((tool) => tool.slug === slug) ?? []);
  const line = useMemo(() => detectLine(query), [query]);
  const detected = useMemo(() => (file === null ? null : detectFile(file)), [file]);
  const target = getTool((file === null ? line : detected)?.slug ?? "");

  function reset(value = "") {
    setQuery(value);
    setFile(null);
  }

  const status =
    file !== null
      ? detected
        ? `That looks like ${detected.what}.`
        : "I could not tell what kind of file that is. Pick a tool below."
      : line
        ? `That looks like ${line.what}.`
        : shown === undefined
          ? ""
          : shown.length === 0
            ? `No tools match “${query.trim()}”`
            : `${shown.length} of ${tools.length} tools match “${query.trim()}”`;

  return (
    <>
      <form role="search" onSubmit={(event) => event.preventDefault()} className="mt-6 max-w-xl">
        <label htmlFor="tool-search" className="sr-only">
          Search tools, or paste a file to find the tool that reads it
        </label>
        <div className="relative">
          <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-text-tertiary" aria-hidden="true" />
          <input
            id="tool-search"
            type="search"
            value={query}
            onChange={(event) => reset(event.target.value)}
            onKeyDown={(event) => event.key === "Escape" && reset()}
            onPaste={(event) => {
              const text = cleanPaste(event.clipboardData.getData("text/plain")).trim();
              if (!text.includes("\n") && !detectFile(text)) return;
              event.preventDefault();
              setQuery("");
              setFile(text);
            }}
            placeholder="Search, or paste a file"
            autoComplete="off"
            spellCheck={false}
            className="block min-h-12 w-full rounded-sm border border-border-strong bg-bg pl-10 pr-3.5 text-base text-text-primary placeholder:text-text-tertiary focus:border-text-primary focus:outline-2 focus:outline-offset-2 focus:outline-text-primary"
          />
        </div>
        <p className="mt-2 text-sm text-text-tertiary">
          Not sure which one? Paste a Dockerfile, YAML, a policy, a plan or an error, and this finds the tool that reads it.
        </p>
      </form>
      <p role="status" className={status === "" ? "sr-only" : target ? "mt-6 type-card-title text-text-primary" : "mt-4 text-sm text-text-secondary"}>
        {status}
      </p>
      {target && (
        <p className="mt-3">
          {file !== null ? (
            <SendTo tool={target.slug} text={file} className="btn-primary">
              Open it in the {target.title}
            </SendTo>
          ) : (
            line && (
              // A plain anchor: the tool reads the hash when its page loads
              <a href={`${toolPath(line.slug)}${encodeHash(line.params)}`} className="btn-primary">
                Open it in the {target.title}
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </a>
            )
          )}
        </p>
      )}

      {shown === undefined || line ? (
        children
      ) : (
        <ul className="mt-6 border-t border-text-primary">
          {shown.map((tool) => (
            <li key={tool.slug} className="border-b border-border">
              <Link href={toolPath(tool.slug)} className="group grid gap-x-8 gap-y-2 py-6 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)] sm:items-baseline">
                <span className="type-headline text-text-primary transition-colors group-hover:text-primary">{tool.title}</span>
                <span className="text-text-secondary">{tool.summary}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
