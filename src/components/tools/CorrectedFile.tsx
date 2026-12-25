"use client";

import { useId, useMemo, useState } from "react";
import { CornerUpLeft } from "lucide-react";
import CodeBlock from "@/components/site/CodeBlock";
import CodeFrame from "@/components/site/CodeFrame";
import { changedParts, diffLines, type FixOption } from "@/lib/fixes";
import { trackEvent } from "@/lib/track";

interface CorrectedFileProps {
  /** Tool id for analytics. */
  tool: string;
  /** The file as pasted. */
  input: string;
  /** What can be corrected, from planFixes. */
  options: FixOption[];
  /** The corrected text for a set of fixes. */
  correct: (chosen: ReadonlySet<string>) => string;
  /** Number of findings in a text. */
  countFindings: (text: string) => number;
  lang: string;
  fileName: string;
  /** Puts the corrected text in the input box. */
  onUse: (text: string) => void;
  /** More controls between the list and the file, such as pinning actions. */
  children?: (corrected: string) => React.ReactNode;
}

/**
 * The corrected file under a checker: the fixes to tick, then the changes or the whole file to copy
 * or download. Fixes that need a check first are off until the visitor ticks them.
 */
export default function CorrectedFile({ tool, input, options, correct, countFindings, lang, fileName, onUse, children }: CorrectedFileProps) {
  const id = useId();
  // Only the visitor's own ticks are kept, so an edit in the box never resets them
  const [ticks, setTicks] = useState<Record<string, boolean>>({});
  const [whole, setWhole] = useState(false);
  const isOn = (option: FixOption) => ticks[option.id] ?? !option.check;
  const chosen = options.filter(isOn).map((o) => o.id);
  const key = chosen.join(" ");

  const corrected = useMemo(
    () => correct(new Set(key.split(" "))),
    // `correct` changes with the input
    [correct, key],
  );
  const parts = useMemo(() => changedParts(diffLines(input, corrected)), [input, corrected]);
  const changed = corrected !== input;
  const before = useMemo(() => countFindings(input), [countFindings, input]);
  const after = useMemo(() => countFindings(corrected), [countFindings, corrected]);
  const allOn = options.every(isOn);

  function tick(ids: string[], on: boolean) {
    setTicks((now) => ({ ...now, ...Object.fromEntries(ids.map((fix) => [fix, on])) }));
    trackEvent("tool_used", { tool: `${tool}-fix` });
  }

  const groups = [
    { title: "Safe to apply", items: options.filter((o) => !o.check) },
    { title: "Check these first", items: options.filter((o) => o.check) },
  ].filter((g) => g.items.length > 0);

  return (
    <section id="corrected-file" aria-labelledby={`${id}-title`} className="mt-16 scroll-mt-24 border-t border-text-primary pt-8 sm:mt-20">
      <h2 id={`${id}-title`} className="type-display-md text-text-primary">
        Corrected file
      </h2>
      <p className="mt-2 max-w-2xl text-text-secondary" aria-live="polite">
        {changed
          ? `${before - after} of ${before} ${before === 1 ? "finding" : "findings"} corrected. ${
              after === 0 ? "Nothing is left to fix." : allOn ? "What is left needs a decision only you can make." : "Read what the others change, then tick the ones you want."
            }`
          : "Tick what you want changed. Your file stays as it is until then."}
      </p>

      <div className="mt-8 grid grid-cols-[minmax(0,1fr)] gap-x-14 gap-y-10 lg:grid-cols-[minmax(0,0.8fr)_minmax(0,1.2fr)]">
        <div className="min-w-0">
          {groups.map((group) => (
            <fieldset key={group.title} className="mb-8">
              <legend className="type-eyebrow text-text-tertiary">{group.title}</legend>
              <ul className="mt-3 border-t border-border">
                {group.items.map((option) => (
                  <li key={option.id} className="border-b border-border">
                    <label className="flex min-h-11 cursor-pointer items-start gap-3 py-3">
                      <input
                        type="checkbox"
                        checked={isOn(option)}
                        onChange={(event) => tick([option.id], event.target.checked)}
                        aria-describedby={option.check ? `${id}-${option.id}` : undefined}
                        className="mt-1 h-4 w-4 shrink-0 accent-[var(--color-primary)]"
                      />
                      <span className="min-w-0">
                        <span className="block text-text-primary">
                          {option.title}
                          {option.count > 1 && <span className="ml-2 whitespace-nowrap font-mono text-xs text-text-tertiary">{option.count} places</span>}
                        </span>
                        {option.check && (
                          <span id={`${id}-${option.id}`} className="mt-1 block text-sm text-text-secondary">
                            {option.check}
                          </span>
                        )}
                      </span>
                    </label>
                    {option.command && isOn(option) && (
                      <div className="pl-7">
                        <CodeBlock lang="bash" title="Run this first" code={option.command} />
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            </fieldset>
          ))}
          {options.length > 1 && (
            <button type="button" className="btn-outline" onClick={() => tick(options.map((o) => o.id), !allOn)}>
              {allOn ? "Untick all" : "Tick all"}
            </button>
          )}
          {children?.(corrected)}
        </div>

        <div className="min-w-0">
          <div role="group" aria-label="What to show" className="flex gap-2">
            {[
              { label: "Changes", on: false },
              { label: "Whole file", on: true },
            ].map((view) => (
              <button
                key={view.label}
                type="button"
                aria-pressed={whole === view.on}
                onClick={() => setWhole(view.on)}
                className={`tech-pill min-h-8 transition-colors ${whole === view.on ? "bg-text-primary text-bg hover:text-bg" : "hover:text-text-primary"}`}
              >
                {view.label}
              </button>
            ))}
          </div>
          {whole ? (
            <CodeBlock lang={lang} title={fileName} download={fileName} code={corrected} />
          ) : (
            <figure className="panel my-6 overflow-hidden">
              <CodeFrame label={fileName} copyText={corrected.replace(/\s+$/, "")} download={fileName} wrappable>
                <code>
                  {parts.length === 0
                    ? "No changes yet."
                    : parts.map((part, i) => (
                        <span
                          key={i}
                          className={`block min-h-[1.6em] ${
                            part?.kind === "add"
                              ? "border-l-2 border-primary bg-surface-elevated pl-2 text-text-primary"
                              : part?.kind === "remove"
                                ? "border-l-2 border-transparent pl-2 text-text-tertiary"
                                : "border-l-2 border-transparent pl-2 text-text-secondary"
                          }`}
                        >
                          {part && part.kind !== "same" && <span className="sr-only">{part.kind === "add" ? "Added: " : "Removed: "}</span>}
                          <span aria-hidden="true" className="select-none">
                            {part === null ? "⋯" : { add: "+ ", remove: "- ", same: "  " }[part.kind]}
                          </span>
                          {part?.text}
                        </span>
                      ))}
                </code>
              </CodeFrame>
            </figure>
          )}
          <p className="text-sm text-text-tertiary">Copy and Download always give you the whole file.</p>
          {changed && (
            <button type="button" className="btn-outline mt-4" onClick={() => onUse(corrected)}>
              <CornerUpLeft className="h-4 w-4" aria-hidden="true" />
              Put this in the box above
            </button>
          )}
        </div>
      </div>
    </section>
  );
}

/** The line under a checker's result that points at the corrected file further down. */
export function CorrectedFileLink({ options }: { options: FixOption[] }) {
  const count = options.reduce((sum, o) => sum + o.count, 0);
  if (count === 0) return null;
  return (
    <p className="mt-4">
      <a href="#corrected-file" className="btn-primary">
        {count === 1 ? "Get a file with 1 of them corrected" : `Get a file with ${count} of them corrected`}
      </a>
    </p>
  );
}
