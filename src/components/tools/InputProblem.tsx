"use client";

import { useMemo } from "react";
import { detectFile } from "@/lib/paste";
import { getTool } from "@/lib/tools";
import SendTo from "./SendTo";

/**
 * What stands in for a result when the text cannot be read. An empty box is not a mistake, so it gets a
 * plain line; a file that belongs in another tool gets a button that takes it there.
 */
export default function InputProblem({ id, tool, text, error, className = "" }: { id?: string; tool: string; text: string; error: string; className?: string }) {
  if (text.trim() === "")
    return (
      <p id={id} className={`mt-4 text-text-secondary ${className}`}>
        {error}
      </p>
    );
  return (
    <div className={`mt-4 ${className}`}>
      <p id={id} role="alert" className="text-primary [overflow-wrap:anywhere]">
        {error}
      </p>
      <OtherTool tool={tool} text={text} />
    </div>
  );
}

/** "This looks like a Dockerfile", with a button to the tool that reads it. Nothing when the file is in the right place. */
export function OtherTool({ tool, text }: { tool: string; text: string }) {
  const detected = useMemo(() => detectFile(text), [text]);
  const other = detected && detected.slug !== tool ? getTool(detected.slug) : undefined;
  if (!detected || !other) return null;
  return (
    <div className="mt-4 border-l-2 border-primary pl-4">
      <p className="text-text-primary">This looks like {detected.what}.</p>
      <p className="mt-3">
        <SendTo tool={other.slug} text={text}>
          Open it in the {other.title}
        </SendTo>
      </p>
    </div>
  );
}
