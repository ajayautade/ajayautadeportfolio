"use client";

import { useState, useSyncExternalStore } from "react";
import { isOptedOut, onChoiceChange, setOptedOut } from "@/lib/analytics-choice";

/** The switch on the privacy page that stops this browser from being counted. */
export default function AnalyticsOptOut() {
  const off = useSyncExternalStore(onChoiceChange, isOptedOut, () => false);
  const [failed, setFailed] = useState(false);

  return (
    <div className="mt-5">
      <button type="button" className="btn-outline" onClick={() => setFailed(!setOptedOut(!off))}>
        {off ? "Count my visits again" : "Don\u2019t count my visits"}
      </button>
      <p role="status" className="mt-3 text-sm text-text-secondary">
        {failed
          ? "Your browser did not save this choice. It may block storage for this site."
          : off
            ? "Visits from this browser are not counted."
            : "Visits from this browser are counted, without cookies."}
      </p>
    </div>
  );
}
