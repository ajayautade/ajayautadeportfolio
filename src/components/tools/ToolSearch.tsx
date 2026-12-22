"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { Search } from "lucide-react";
import { searchPosts } from "@/lib/post-search";
import { toolPath, tools, toolSearchDocs } from "@/lib/tools";

/** Search box for /tools. Without a query it shows `children`, the full list grouped by topic. */
export default function ToolSearch({ children }: { children: React.ReactNode }) {
  const [query, setQuery] = useState("");
  const matches = useMemo(() => searchPosts(toolSearchDocs(), query), [query]);
  const shown = matches?.flatMap((slug) => tools.find((tool) => tool.slug === slug) ?? []);

  const status =
    shown === undefined
      ? ""
      : shown.length === 0
        ? `No tools match “${query.trim()}”`
        : `${shown.length} of ${tools.length} tools match “${query.trim()}”`;

  return (
    <>
      <form role="search" onSubmit={(event) => event.preventDefault()} className="mt-6 max-w-xl">
        <label htmlFor="tool-search" className="sr-only">
          Search tools
        </label>
        <div className="relative">
          <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-text-tertiary" aria-hidden="true" />
          <input
            id="tool-search"
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => event.key === "Escape" && setQuery("")}
            placeholder="Search tools, e.g. subnet or IAM"
            autoComplete="off"
            spellCheck={false}
            className="block min-h-12 w-full rounded-sm border border-border-strong bg-bg pl-10 pr-3.5 text-base text-text-primary placeholder:text-text-tertiary focus:border-text-primary focus:outline-2 focus:outline-offset-2 focus:outline-text-primary"
          />
        </div>
      </form>
      <p role="status" className={shown === undefined ? "sr-only" : "mt-4 text-sm text-text-secondary"}>
        {status}
      </p>

      {shown === undefined ? (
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
