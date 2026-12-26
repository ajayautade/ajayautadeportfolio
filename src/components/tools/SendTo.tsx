"use client";

import { useRouter } from "next/navigation";
import { ArrowRight } from "lucide-react";
import { handOff } from "@/lib/handoff";
import { toolPath } from "@/lib/tools";
import { trackEvent } from "@/lib/track";

/** Opens another tool with this text in its box. A button, not a link: a new tab would open without the text. */
export default function SendTo({ tool, text, children, className = "btn-outline" }: { tool: string; text: string; children: React.ReactNode; className?: string }) {
  const router = useRouter();
  return (
    <button
      type="button"
      className={className}
      onClick={() => {
        handOff(tool, text);
        trackEvent("tool_used", { tool: `to-${tool}` });
        router.push(toolPath(tool));
      }}
    >
      {children}
      <ArrowRight className="h-4 w-4 shrink-0" aria-hidden="true" />
    </button>
  );
}
