"use client";

import { Download } from "lucide-react";
import { mimeFor } from "@/lib/download";
import { trackEvent } from "@/lib/track";

/** Saves bytes as a file in the browser. Nothing is uploaded. */
export function saveFile(fileName: string, data: BlobPart, type: string) {
  const url = URL.createObjectURL(new Blob([data], { type }));
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Downloads a code block's text as a file, styled to sit next to CopyButton. */
export default function DownloadButton({ text, fileName }: { text: string; fileName: string }) {
  return (
    <button
      type="button"
      onClick={() => {
        saveFile(fileName, text.endsWith("\n") ? text : `${text}\n`, mimeFor(fileName));
        trackEvent("code_downloaded");
      }}
      aria-label={`Download ${fileName}`}
      className="hit inline-flex min-h-8 shrink-0 items-center gap-1.5 rounded-sm px-2 type-eyebrow text-text-tertiary transition-colors hover:text-text-primary"
    >
      <Download className="h-3.5 w-3.5" aria-hidden="true" />
      {/* Icon only on phones, where the caption also holds Wrap and Copy; aria-label names it. */}
      <span className="max-sm:hidden">Download</span>
    </button>
  );
}
