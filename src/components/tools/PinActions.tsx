"use client";

import { useState } from "react";
import { lookUpPins, type PinResult } from "@/lib/action-pins";
import { unpinnedRefs, type Pins } from "@/lib/gha-fix";
import { trackEvent } from "@/lib/track";

/** Looks up the commit behind each action's tag at GitHub, on request, and hands the commits back. */
export default function PinActions({ workflow, onPins }: { workflow: string; onPins: (pins: Pins) => void }) {
  const [state, setState] = useState<{ busy: boolean; last?: PinResult }>({ busy: false });
  const missing = new Set(state.last?.missing);
  const refs = unpinnedRefs(workflow).filter((r) => !missing.has(`${r.repo.toLowerCase()}@${r.ref}`));
  const done = Object.keys(state.last?.pins ?? {}).length;

  async function pin() {
    setState((now) => ({ ...now, busy: true }));
    trackEvent("tool_used", { tool: "gha-workflow-pin" });
    const result = await lookUpPins(refs);
    onPins(result.pins);
    setState((now) => ({ busy: false, last: { ...result, missing: [...(now.last?.missing ?? []), ...result.missing] } }));
  }

  if (refs.length === 0 && !state.last) return null;
  return (
    <div className="mt-8 border-t border-border pt-5">
      <h3 className="type-card-title text-text-primary">Pin actions to commits</h3>
      <p className="mt-1 text-sm text-text-secondary">
        This one needs GitHub. Your browser asks it which commit each tag points at, and sends only the names and tags of the actions, such as{" "}
        <span className="font-mono text-text-primary [overflow-wrap:anywhere]">{refs[0] ? `${refs[0].repo}@${refs[0].ref}` : "actions/checkout@v7"}</span>.
        It pins what the tag means today, so use it for actions you already trust.
      </p>
      {refs.length > 0 && (
        <button type="button" className="btn-outline mt-4" onClick={pin} disabled={state.busy}>
          {state.busy ? "Asking GitHub…" : `Pin ${refs.length} ${refs.length === 1 ? "action" : "actions"}`}
        </button>
      )}
      <div role="status" className="text-sm">
        {state.last && !state.busy && (
          <>
            {done > 0 && refs.length === 0 && <p className="mt-3 text-text-secondary">Pinned. Dependabot can keep the commits and their comments up to date.</p>}
            {missing.size > 0 && (
              <p className="mt-3 text-primary [overflow-wrap:anywhere]">GitHub has no public action called {[...missing].join(", ")}. Check the name and tag, or pin a private one by hand.</p>
            )}
            {state.last.problem && <p className="mt-3 text-primary">{state.last.problem}</p>}
          </>
        )}
      </div>
    </div>
  );
}
