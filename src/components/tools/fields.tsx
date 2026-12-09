/** Small shared pieces for the calculators, so the tools read as one family. */

export const inputClass =
  "mt-2 block w-full rounded-sm border border-border-strong bg-bg px-3.5 py-3 font-mono text-base text-text-primary placeholder:text-text-quaternary focus:border-text-primary focus:outline-2 focus:outline-offset-2 focus:outline-text-primary";

export function FieldLabel({ htmlFor, children, hint }: { htmlFor: string; children: React.ReactNode; hint?: string }) {
  return (
    <label htmlFor={htmlFor} className="type-eyebrow text-text-secondary">
      {children}
      {hint && <span className="ml-2 font-normal normal-case tracking-normal text-text-tertiary">{hint}</span>}
    </label>
  );
}

/** A labelled value in a results table. Values are literals, so they use the mono voice. */
export function Row({ label, value, note }: { label: string; value: React.ReactNode; note?: React.ReactNode }) {
  return (
    <div className="grid gap-x-8 gap-y-1 border-b border-border py-3.5 sm:grid-cols-[minmax(0,0.8fr)_minmax(0,1.2fr)]">
      <dt className="type-eyebrow text-text-tertiary sm:pt-1">{label}</dt>
      <dd className="min-w-0">
        <span className="break-words font-mono text-text-primary">{value}</span>
        {note && <span className="mt-1 block text-sm text-text-tertiary">{note}</span>}
      </dd>
    </div>
  );
}

export function Examples({ items, onPick }: { items: string[]; onPick: (value: string) => void }) {
  return (
    <div className="mt-3 flex flex-wrap items-center gap-1.5">
      <span className="mr-1 text-sm text-text-tertiary">Try:</span>
      {items.map((item) => (
        <button
          key={item}
          type="button"
          onClick={() => onPick(item)}
          className="tech-pill min-h-8 font-mono normal-case tracking-normal hover:text-text-primary transition-colors"
        >
          {item}
        </button>
      ))}
    </div>
  );
}

/** Largest file the paste-in tools will read, so a wrong pick cannot freeze the page. */
export const MAX_INPUT_BYTES = 1024 * 1024;

/**
 * The row under a paste-in tool's text box: example chips, Open file and Clear.
 * Files are read in the browser and never uploaded.
 */
export function InputActions({
  examples,
  onPick,
  onClear,
  accept,
  canClear,
}: {
  examples: { label: string; onPick: () => void }[];
  /** Receives the text of a file the visitor opened, or an error message. */
  onPick: (text: string) => void;
  onClear: () => void;
  /** File types offered in the picker, e.g. ".yaml,.yml". All files can still be chosen. */
  accept?: string;
  canClear: boolean;
}) {
  return (
    <div className="mt-3 flex flex-wrap items-center gap-1.5">
      <span className="mr-1 text-sm text-text-tertiary">Try:</span>
      {examples.map((example) => (
        <button
          key={example.label}
          type="button"
          onClick={example.onPick}
          className="tech-pill min-h-8 hover:text-text-primary transition-colors"
        >
          {example.label}
        </button>
      ))}
      <span className="ml-auto flex gap-1.5">
        <label className="btn-ghost min-h-8 cursor-pointer whitespace-nowrap px-2.5 py-1 text-sm focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-text-primary">
          Open file
          <input
            type="file"
            accept={accept}
            className="sr-only text-base"
            onChange={async (event) => {
              const file = event.target.files?.[0];
              event.target.value = "";
              if (!file) return;
              if (file.size > MAX_INPUT_BYTES) {
                window.alert(`${file.name} is larger than 1 MB. Paste the part you want to check instead.`);
                return;
              }
              onPick(await file.text());
            }}
          />
        </label>
        <button type="button" onClick={onClear} disabled={!canClear} className="btn-ghost min-h-8 whitespace-nowrap px-2.5 py-1 text-sm disabled:opacity-40">
          Clear
        </button>
      </span>
    </div>
  );
}
