"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { LayoutGrid, List, Search, X } from "lucide-react";
import PostRow from "./PostRow";
import type { PostMeta } from "@/lib/posts";
import { searchPosts, type SearchDoc } from "@/lib/post-search";

interface BlogSearchProps {
  posts: PostMeta[];
  /** Section headings per slug, so a search can find a topic inside an article. */
  headings: Record<string, string[]>;
  /** A few tags offered as one-click searches. */
  suggestions: string[];
}

/** Search box and article list for /blog. Without a query it shows every article, newest first. */
export default function BlogSearch({ posts, headings, suggestions }: BlogSearchProps) {
  const [{ query, grid, sort }, setOptions] = useState({ query: "", grid: true, sort: "default" });
  const input = useRef<HTMLInputElement>(null);

  // Restore shared links and browser history without overwriting the URL during hydration.
  useEffect(() => {
    function restore() {
      const params = new URLSearchParams(window.location.search);
      const order = params.get("sort");
      setOptions({
        query: params.get("q") ?? "",
        grid: params.get("view") !== "list",
        sort: order === "short" || order === "oldest" || order === "newest" ? order : "default",
      });
    }
    const frame = requestAnimationFrame(restore);
    window.addEventListener("popstate", restore);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("popstate", restore);
    };
  }, []);

  function update(options: { query?: string; grid?: boolean; sort?: string }) {
    const next = { query, grid, sort, ...options };
    setOptions(next);
    const url = new URL(window.location.href);
    const params = url.searchParams;
    if (next.query.trim()) params.set("q", next.query.trim());
    else params.delete("q");
    if (next.grid) params.delete("view");
    else params.set("view", "list");
    if (next.sort === "default") params.delete("sort");
    else params.set("sort", next.sort);
    window.history.replaceState(null, "", url);
  }

  function setQuery(query: string) {
    update({ query });
  }

  // "/" focuses the search box, as on many developer sites.
  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      const target = event.target as HTMLElement;
      if (event.key !== "/" || event.metaKey || event.ctrlKey || event.altKey) return;
      if (target.closest("input, textarea, select, [contenteditable=true]")) return;
      event.preventDefault();
      input.current?.focus();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const docs: SearchDoc[] = useMemo(
    () => posts.map((p) => ({ slug: p.slug, title: p.title, description: p.description, tags: p.tags, headings: headings[p.slug] ?? [] })),
    [posts, headings],
  );
  const matches = useMemo(() => searchPosts(docs, query), [docs, query]);
  const shown = useMemo(() => {
    const results = matches === null ? [...posts] : matches.map((slug) => posts.find((p) => p.slug === slug)!);
    if (sort === "short") results.sort((a, b) => a.readingMinutes - b.readingMinutes);
    if (sort === "oldest") results.sort((a, b) => a.date.localeCompare(b.date));
    if (sort === "newest") results.sort((a, b) => b.date.localeCompare(a.date));
    return results;
  }, [matches, posts, sort]);

  const status =
    matches === null
      ? `${posts.length} ${posts.length === 1 ? "article" : "articles"}`
      : shown.length === 0
        ? `No articles match “${query.trim()}”`
        : `${shown.length} of ${posts.length} articles match “${query.trim()}”`;

  return (
    <>
      <div className="mb-6 grid items-start gap-x-8 gap-y-4 md:grid-cols-[minmax(0,1fr)_auto]">
        <form role="search" onSubmit={(event) => event.preventDefault()} className="min-w-0">
          <label htmlFor="blog-search" className="sr-only">
            Search articles
          </label>
          <div className="relative">
            <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-text-tertiary" aria-hidden="true" />
            <input
              ref={input}
              id="blog-search"
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              onKeyDown={(event) => event.key === "Escape" && setQuery("")}
              placeholder="Search articles…"
              autoComplete="off"
              spellCheck={false}
              aria-describedby="blog-search-status"
              className="block w-full rounded-sm border border-border-strong bg-bg py-3 pl-10 pr-12 text-base text-text-primary placeholder:text-text-quaternary focus:border-text-primary focus:outline-2 focus:outline-offset-2 focus:outline-text-primary [&::-webkit-search-cancel-button]:hidden"
            />
            {query ? (
              <button
                type="button"
                onClick={() => {
                  setQuery("");
                  input.current?.focus();
                }}
                className="absolute right-1 top-1/2 flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-sm text-text-tertiary hover:text-text-primary transition-colors"
                aria-label="Clear search"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            ) : (
              <kbd className="pointer-events-none absolute right-3 top-1/2 hidden -translate-y-1/2 rounded-sm border border-border px-1.5 font-mono text-xs text-text-tertiary sm:block">
                /
              </kbd>
            )}
          </div>
          <div className="mt-3 hidden flex-wrap items-center gap-1.5 sm:flex">
            <span className="mr-1 text-sm text-text-tertiary">Try:</span>
            {suggestions.map((tag) => (
              <button
                key={tag}
                type="button"
                onClick={() => setQuery(query.trim().toLowerCase() === tag.toLowerCase() ? "" : tag)}
                aria-pressed={query.trim().toLowerCase() === tag.toLowerCase()}
                className="tech-pill min-h-8 hover:text-text-primary transition-colors aria-pressed:bg-text-primary aria-pressed:text-bg"
              >
                {tag}
              </button>
            ))}
          </div>
        </form>

        <div className="flex flex-wrap items-center justify-between gap-3 md:flex-col-reverse md:items-end">
          <h2 id="articles-heading" className="min-w-0 break-words type-eyebrow text-text-secondary md:max-w-64 md:text-right">
            <span id="blog-search-status" role="status" aria-live="polite">{status}</span>
          </h2>
          <div className="flex items-center gap-3">
            <select
              aria-label="Sort articles"
              value={sort === "newest" && matches === null ? "default" : sort}
              onChange={event => update({ sort: event.target.value })}
              className="min-h-11 max-w-full cursor-pointer border border-border-strong bg-bg px-2 text-base text-text-primary"
            >
              <option value="default">{matches === null ? "Newest first" : "Best match"}</option>
              {matches !== null && <option value="newest">Newest first</option>}
              <option value="oldest">Oldest first</option>
              <option value="short">Shortest read</option>
            </select>
            <div role="group" aria-label="Article layout" className="flex border border-border-strong">
              {[LayoutGrid, List].map((Icon, i) => (
                <button
                  key={i}
                  type="button"
                  aria-label={i === 0 ? "Grid view" : "List view"}
                  aria-pressed={grid === (i === 0)}
                  onClick={() => update({ grid: i === 0 })}
                  className="grid size-11 cursor-pointer place-items-center text-text-secondary hover:bg-surface aria-pressed:bg-text-primary aria-pressed:text-bg motion-safe:transition-colors"
                >
                  <Icon aria-hidden="true" size={18} />
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>
      {shown.length > 0 ? (
        <div className={grid ? "grid gap-x-7 gap-y-12 sm:grid-cols-2 lg:grid-cols-3" : "border-b border-border"}>
          {shown.map((post) => (
            <PostRow key={post.slug} post={post} grid={grid} headingLevel="h3" />
          ))}
        </div>
      ) : (
        <div className="border-t border-text-primary pt-6">
          <p className="max-w-xl text-text-secondary">
            Nothing on that yet. Try a broader word, or{" "}
            <Link href="/contact" className="text-text-primary underline decoration-primary decoration-2 underline-offset-4">
              ask me about it
            </Link>
            .
          </p>
          <button type="button" onClick={() => setQuery("")} className="btn-outline mt-6">
            Show all articles
          </button>
        </div>
      )}
    </>
  );
}
