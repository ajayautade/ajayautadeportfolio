"use client";

import { useEffect, useEffectEvent, useRef, useState } from "react";
import { ArrowDown, ClipboardPaste, FolderOpen, Undo2, X } from "lucide-react";
import { cleanPaste } from "@/lib/paste";
import { takeHandOff } from "@/lib/handoff";
import { FieldLabel, inputClass, MAX_INPUT_BYTES } from "./fields";
import InputProblem from "./InputProblem";

/** The box listens for these on its textarea, so a finding or a corrected file elsewhere on the page can reach it. */
const SHOW_LINE = "pastebox:line";
const REPLACE = "pastebox:replace";

/** Scrolls a line of the box into view and marks it. Focus stays where it is: on a phone it would open the keyboard. */
export function showLine(inputId: string, line: number) {
  document.getElementById(inputId)?.dispatchEvent(new CustomEvent(SHOW_LINE, { detail: line }));
}

/** Puts a text in the box, with Undo offered as for a paste. */
export function replaceInBox(inputId: string, text: string) {
  document.getElementById(inputId)?.dispatchEvent(new CustomEvent(REPLACE, { detail: text }));
}

/**
 * Runs once when the page opens: takes the file another tool sent here (see lib/handoff.ts) and brings
 * the box into view.
 */
export function useHandOff(slug: string, inputId: string, apply: (text: string) => void) {
  const onText = useEffectEvent(apply);
  useEffect(() => {
    const text = takeHandOff(slug);
    if (text === null) return;
    onText(text);
    requestAnimationFrame(() => document.getElementById(inputId)?.closest("[data-pastebox]")?.scrollIntoView());
  }, [slug, inputId]);
}

interface PasteBoxProps {
  /** Id of the textarea. The error in the result column is `${id}-error`. */
  id: string;
  /** Tool slug, so a file for another tool can be recognised. */
  tool: string;
  label: string;
  hint?: string;
  placeholder: string;
  value: string;
  onChange: (text: string) => void;
  examples: { label: string; text: string }[];
  /** File types offered in the picker, e.g. ".yaml,.yml". All files can still be chosen. */
  accept: string;
  rows?: number;
  /** What is wrong with the text, if it cannot be read. Shown under the box where the result is below it. */
  error?: string;
  /** Id of the result's heading, and what it says in a few words, for the jump link on small screens. */
  resultId: string;
  resultText?: string;
  describedBy?: string;
}

/** The input half of every paste-in tool: the box with line numbers, and Paste, Open, Clear, Undo and examples around it. */
export default function PasteBox({ id, tool, label, hint, placeholder, value, onChange, examples, accept, rows = 22, error, resultId, resultText, describedBy }: PasteBoxProps) {
  const box = useRef<HTMLTextAreaElement>(null);
  const gutter = useRef<HTMLPreElement>(null);
  const band = useRef<HTMLDivElement>(null);
  const [marked, setMarked] = useState<number | null>(null);
  const [undo, setUndo] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [dragging, setDragging] = useState(false);

  const empty = value.trim() === "";
  const isExample = examples.some((example) => example.text === value);
  const lines = value.split("\n").length;

  /** The box's content changes as a whole: the visitor's own text can be brought back. */
  function replace(raw: string) {
    const text = cleanPaste(raw);
    setUndo(!empty && !isExample && text !== value ? value : null);
    setMarked(null);
    setNote("");
    onChange(text);
    if (box.current) box.current.scrollTop = 0;
  }

  async function openFile(file: File | undefined) {
    if (!file) return;
    if (file.size > MAX_INPUT_BYTES) {
      setNote(`${file.name} is larger than 1 MB. Paste the part you want to check instead.`);
      return;
    }
    const text = await file.text();
    if (text.includes("\u0000")) {
      setNote(`${file.name} is not a text file.`);
      return;
    }
    replace(text);
  }

  async function pasteFromClipboard() {
    try {
      const text = await navigator.clipboard.readText();
      if (text.trim() === "") setNote("The clipboard has no text in it.");
      else replace(text);
    } catch {
      // The browser asks first, and some never allow it: get the box ready for a paste by hand.
      box.current?.focus();
      box.current?.select();
      setNote("Your browser did not let this page read the clipboard. The box is selected: paste into it.");
    }
  }

  function onPaste(event: React.ClipboardEvent<HTMLTextAreaElement>) {
    const raw = event.clipboardData.getData("text/plain");
    if (raw === "") return;
    const { selectionStart, selectionEnd } = event.currentTarget;
    // Over an example nobody edited, or over everything: the paste is the new file, wherever the cursor was.
    const partial = selectionEnd > selectionStart && selectionEnd - selectionStart < value.length;
    if (empty || (isExample && !partial) || selectionEnd - selectionStart === value.length) {
      event.preventDefault();
      replace(raw);
    }
  }

  const followScroll = () => {
    const top = box.current?.scrollTop ?? 0;
    if (gutter.current) gutter.current.style.transform = `translateY(${-top}px)`;
    if (band.current) band.current.style.transform = `translateY(${-top}px)`;
  };

  const onLine = useEffectEvent((line: number) => {
    const el = box.current;
    if (!el) return;
    setMarked(line);
    const height = parseFloat(getComputedStyle(el).lineHeight);
    el.scrollTop = Math.max(0, (line - 1) * height - el.clientHeight / 3);
    el.scrollLeft = 0;
    const calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    el.scrollIntoView({ block: "center", behavior: calm ? "auto" : "smooth" });
  });
  const onReplace = useEffectEvent((text: string) => {
    replace(text);
    box.current?.focus();
  });

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const line = (event: Event) => onLine((event as CustomEvent<number>).detail);
    const text = (event: Event) => onReplace((event as CustomEvent<string>).detail);
    el.addEventListener(SHOW_LINE, line);
    el.addEventListener(REPLACE, text);
    return () => {
      el.removeEventListener(SHOW_LINE, line);
      el.removeEventListener(REPLACE, text);
    };
  }, []);

  const action = "btn-ghost w-auto! gap-1.5! sm:min-h-9! whitespace-nowrap px-2.5! py-1! text-sm!";
  const digits = String(lines).length;
  const textSize = "text-base sm:text-[13px] leading-[1.6]!";

  return (
    <div
      data-pastebox
      className="scroll-mt-6"
      onDragOver={(event) => {
        if (!event.dataTransfer.types.includes("Files")) return;
        event.preventDefault();
        setDragging(true);
      }}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false);
      }}
      onDrop={(event) => {
        setDragging(false);
        if (event.dataTransfer.files.length === 0) return;
        event.preventDefault();
        void openFile(event.dataTransfer.files[0]);
      }}
    >
      <FieldLabel htmlFor={id} hint={hint}>
        {label}
      </FieldLabel>

      <div className="mt-2 -mx-2.5 flex flex-wrap items-center">
        <button type="button" onClick={pasteFromClipboard} className={`${action} text-text-primary!`}>
          <ClipboardPaste className="h-4 w-4" aria-hidden="true" />
          Paste
        </button>
        <label className={`${action} cursor-pointer focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-text-primary`}>
          <FolderOpen className="h-4 w-4" aria-hidden="true" />
          Open file
          <input
            type="file"
            accept={accept}
            className="sr-only text-base"
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = "";
              void openFile(file);
            }}
          />
        </label>
        <button type="button" onClick={() => { replace(""); box.current?.focus({ preventScroll: true }); }} disabled={value === ""} className={`${action} disabled:opacity-40`}>
          <X className="h-4 w-4" aria-hidden="true" />
          Clear
        </button>
        {undo !== null && (
          <button type="button" onClick={() => { onChange(undo); setUndo(null); setMarked(null); }} className={`${action} text-text-primary!`}>
            <Undo2 className="h-4 w-4" aria-hidden="true" />
            Undo
          </button>
        )}
      </div>

      <div className="relative mt-1 overflow-hidden rounded-sm bg-bg">
        <div aria-hidden="true" className={`pointer-events-none absolute inset-0 overflow-hidden font-mono ${textSize}`}>
          {marked !== null && (
            <div ref={band} className="absolute inset-x-0 top-0">
              <div className="border-l-4 border-primary bg-surface-elevated" style={{ marginTop: `calc(0.75rem + 1px + ${marked - 1} * 1.6em)`, height: "1.6em" }} />
            </div>
          )}
          <pre ref={gutter} className="absolute left-0 top-0 select-none pt-[calc(0.75rem+1px)] text-right text-text-tertiary" style={{ width: `calc(${digits}ch + 1rem)` }}>
            {Array.from({ length: lines }, (_, i) => i + 1).join("\n")}
          </pre>
        </div>
        <textarea
          ref={box}
          id={id}
          value={value}
          onChange={(event) => {
            setUndo(null);
            setMarked(null);
            setNote("");
            onChange(event.target.value);
          }}
          onPaste={onPaste}
          onScroll={followScroll}
          placeholder={placeholder}
          spellCheck={false}
          autoCapitalize="none"
          autoComplete="off"
          autoCorrect="off"
          rows={rows}
          aria-invalid={error !== undefined && !empty}
          aria-describedby={[error !== undefined && `${id}-error`, describedBy].filter(Boolean).join(" ") || undefined}
          wrap="off"
          className={`${inputClass} relative mt-0! resize-y bg-transparent! pr-3.5! ${textSize} max-lg:h-72`}
          style={{ paddingLeft: `calc(${digits}ch + 1.75rem)` }}
        />
        {dragging && (
          <p className="pointer-events-none absolute inset-0 flex items-center justify-center border-2 border-dashed border-primary bg-bg/90 font-medium text-text-primary">Drop the file to open it here</p>
        )}
      </div>

      <p role="status" className={note ? "mt-2 text-sm text-primary" : "sr-only"}>
        {note}
      </p>

      {/* Below 1024px the result column is under the box, out of sight: say what went wrong right here. */}
      {error !== undefined && !empty && <InputProblem tool={tool} text={value} error={error} className="mb-6 lg:hidden" />}

      <div className="mt-3 flex flex-wrap items-center gap-1.5">
        <span className="mr-1 text-sm text-text-tertiary">{isExample ? "This is an example. Try:" : "Examples:"}</span>
        {examples.map((example) => (
          <button
            key={example.label}
            type="button"
            aria-pressed={example.text === value}
            onClick={() => replace(example.text)}
            className="tech-pill min-h-8 transition-colors hover:text-text-primary aria-pressed:text-text-primary aria-pressed:underline aria-pressed:underline-offset-4"
          >
            {example.label}
          </button>
        ))}
      </div>

      {/* The same for the result: say what it holds, and lead to it. */}
      <div className="lg:hidden">
        {error === undefined && (
          <a href={`#${resultId}`} className="btn-outline mt-5">
            {resultText ?? "See the result"}
            <ArrowDown className="h-4 w-4" aria-hidden="true" />
          </a>
        )}
      </div>
    </div>
  );
}

/** The checkers' headline, repeated on the jump link: "3 things to look at". */
export const thingsToLookAt = (count: number) => (count === 0 ? "Nothing to flag" : `${count} ${count === 1 ? "thing" : "things"} to look at`);

/** "line 12" next to a finding: press it to see that line in the box. */
export function LineLink({ inputId, line, children }: { inputId: string; line: number; children?: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={() => showLine(inputId, line)}
      title={`Show line ${line} in the box`}
      className="hit font-mono text-xs text-text-secondary underline decoration-border-strong underline-offset-4 transition-colors hover:text-text-primary hover:decoration-text-primary"
    >
      {children ?? `line ${line}`}
    </button>
  );
}
