"use client";

import { useState, type ReactNode } from "react";

const steps = [
  ["Push", "A push to the main branch starts the delivery pipeline."],
  ["Check", "Tests, linting and security scans check the change before release."],
  ["Deploy", "The cluster rolls out the new image while monitoring tracks service health."],
] as const;

export default function PipelineTour({ children }: { children: ReactNode }) {
  const [step, setStep] = useState(0);

  return (
    <div className="pipeline-tour mx-auto w-full max-w-sm lg:max-w-none" data-step={step}>
      {children}
      <div role="group" aria-label="Explore the delivery pipeline" className="mt-5 grid grid-cols-3 border-y border-border">
        {steps.map(([label], index) => (
          <button
            key={label}
            type="button"
            aria-pressed={step === index}
            onClick={() => setStep(index)}
            className="min-h-12 cursor-pointer font-mono text-xs text-text-secondary hover:bg-surface aria-pressed:bg-[#c9b2ff] aria-pressed:text-black motion-safe:transition-colors"
          >
            {label}
          </button>
        ))}
      </div>
      <p aria-live="polite" className="mt-3 min-h-[4.5em] text-sm leading-normal text-text-secondary sm:min-h-[3em]">
        {steps[step][1]}
      </p>
    </div>
  );
}
