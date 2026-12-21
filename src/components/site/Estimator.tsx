"use client";

import { useId, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import BookCallButton from "@/components/site/BookCallButton";
import {
  buildEstimate,
  MAX_NOTE,
  NEED_OPTIONS,
  PRICE_CAVEAT,
  SERVICE_COUNT_OPTIONS,
  STARTING_OPTIONS,
  type Need,
  type ServiceCount,
  type Starting,
} from "@/lib/estimate";
import { formatUsd, priceLabel, supportPlan } from "@/lib/pricing";
import { contactHref } from "@/lib/share";
import { trackEvent } from "@/lib/track";

const optionClass =
  "flex min-h-11 cursor-pointer items-start gap-3 rounded-sm border border-border-strong px-4 py-3 transition-colors hover:border-text-primary has-[:checked]:border-text-primary has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-text-primary";

const inputClass = "mt-0.5 h-5 w-5 shrink-0 cursor-pointer accent-text-primary focus-visible:outline-none";

const linkClass =
  "tap inline-flex items-center gap-1.5 font-medium text-text-primary underline decoration-primary decoration-2 underline-offset-4";

function Step({ n, title, hint, children, id }: { n: number; title: string; hint: string; children: React.ReactNode; id?: string }) {
  return (
    <fieldset className="border-b border-border py-8" aria-describedby={id}>
      <legend className="flex gap-4">
        <span className="pt-1 font-mono text-sm text-text-tertiary" aria-hidden="true">
          {String(n).padStart(2, "0")}
        </span>
        <span className="type-card-title text-text-primary text-pretty">{title}</span>
      </legend>
      <p className="pt-2 text-text-secondary sm:pl-10">{hint}</p>
      <div className="mt-5 sm:pl-10">{children}</div>
    </fieldset>
  );
}

export default function Estimator() {
  const uid = useId();
  const [needs, setNeeds] = useState<Need[]>([]);
  const [starting, setStarting] = useState<Starting>();
  const [services, setServices] = useState<ServiceCount>();
  const [note, setNote] = useState("");
  const [shown, setShown] = useState(false);
  const [error, setError] = useState(false);
  const tracked = useRef(false);
  const resultRef = useRef<HTMLHeadingElement>(null);

  const estimate = useMemo(() => buildEstimate({ needs, starting, services, note }), [needs, starting, services, note]);
  const hasPrices = estimate.items.length > 0 || estimate.support;

  const toggle = (need: Need, checked: boolean) => {
    setError(false);
    setNeeds((current) => (checked ? [...current, need] : current.filter((value) => value !== need)));
  };

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    if (needs.length === 0) {
      setError(true);
      return;
    }
    setShown(true);
    if (!tracked.current) {
      tracked.current = true;
      trackEvent("estimate_completed", { items: estimate.items.length });
    }
    requestAnimationFrame(() => resultRef.current?.focus());
  };

  const errorId = `${uid}-needs-error`;

  return (
    <div>
      <form onSubmit={submit} noValidate className="border-t border-text-primary">
        <Step n={1} title="What do you need?" hint="Pick everything that applies." id={error ? errorId : undefined}>
          <div className="grid gap-2 sm:grid-cols-2">
            {NEED_OPTIONS.map((option) => (
              <label key={option.value} className={optionClass}>
                <input
                  type="checkbox"
                  name="needs"
                  value={option.value}
                  checked={needs.includes(option.value)}
                  onChange={(event) => toggle(option.value, event.target.checked)}
                  className={inputClass}
                />
                <span>
                  <span className="block font-medium text-text-primary">{option.label}</span>
                  <span className="mt-0.5 block text-sm text-text-tertiary">{option.hint}</span>
                </span>
              </label>
            ))}
          </div>
          {error && (
            <p id={errorId} role="alert" className="mt-4 text-sm font-medium text-primary">
              Pick at least one, or &ldquo;Not sure yet&rdquo;.
            </p>
          )}
        </Step>

        <Step n={2} title="Where are you today?" hint="Optional. This changes the notes, not the prices.">
          <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
            {STARTING_OPTIONS.map((option) => (
              <label key={option.value} className={optionClass}>
                <input
                  type="radio"
                  name="starting"
                  value={option.value}
                  checked={starting === option.value}
                  onChange={() => setStarting(option.value)}
                  className={inputClass}
                />
                <span className="font-medium text-text-primary">{option.label}</span>
              </label>
            ))}
          </div>
        </Step>

        <Step n={3} title="How many services or apps?" hint="Optional. Each starting price covers one.">
          <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
            {SERVICE_COUNT_OPTIONS.map((option) => (
              <label key={option.value} className={optionClass}>
                <input
                  type="radio"
                  name="services"
                  value={option.value}
                  checked={services === option.value}
                  onChange={() => setServices(option.value)}
                  className={inputClass}
                />
                <span className="font-medium text-text-primary">{option.label}</span>
              </label>
            ))}
          </div>
        </Step>

        <div className="border-b border-border py-8">
          <label htmlFor={`${uid}-note`} className="flex gap-4">
            <span className="pt-1 font-mono text-sm text-text-tertiary" aria-hidden="true">
              04
            </span>
            <span className="type-card-title text-text-primary">Anything else?</span>
          </label>
          <p id={`${uid}-note-hint`} className="pt-2 text-text-secondary sm:pl-10">
            Optional. It is only added to the scope request you can send below. Please leave out passwords and keys.
          </p>
          <div className="mt-5 sm:pl-10">
            <textarea
              id={`${uid}-note`}
              rows={4}
              maxLength={MAX_NOTE}
              value={note}
              onChange={(event) => setNote(event.target.value)}
              aria-describedby={`${uid}-note-hint`}
              placeholder="What you run, a deadline you are working to, anything I should know."
              className="block w-full max-w-2xl rounded-sm border border-border-strong bg-bg px-3.5 py-3 text-base text-text-primary placeholder:text-text-quaternary focus:border-text-primary focus:outline-2 focus:outline-offset-2 focus:outline-text-primary"
            />
          </div>
        </div>

        <div className="pt-8">
          <button type="submit" className="btn-primary w-full sm:w-auto">
            Show the prices
            <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      </form>

      {shown && (
        <section aria-labelledby={`${uid}-result`} className="panel mt-12 p-5 sm:p-10">
          <h2 id={`${uid}-result`} ref={resultRef} tabIndex={-1} className="type-eyebrow text-text-tertiary">
            Your rough price
          </h2>

          {hasPrices && (
            <ul className="mt-6 border-t border-text-primary">
              {estimate.items.map((item) => (
                <li key={item.id} className="grid gap-x-8 gap-y-2 border-b border-border py-5 sm:grid-cols-[minmax(0,1fr)_9rem]">
                  <div>
                    <h3 className="type-card-title text-text-primary text-pretty">{item.title}</h3>
                    <p className="mt-2 text-text-secondary text-pretty">{item.covers}</p>
                    <Link href={`/pricing#${item.id}`} className={`${linkClass} mt-2 text-sm`}>
                      On the pricing page
                    </Link>
                  </div>
                  <p className="font-mono text-xl text-text-primary sm:text-right">{priceLabel(item)}</p>
                </li>
              ))}
              {estimate.support && (
                <li className="grid gap-x-8 gap-y-2 border-b border-border py-5 sm:grid-cols-[minmax(0,1fr)_9rem]">
                  <div>
                    <h3 className="type-card-title text-text-primary">{supportPlan.title}</h3>
                    <p className="mt-2 text-text-secondary text-pretty">{supportPlan.covers}</p>
                    <Link href={`/pricing#${supportPlan.id}`} className={`${linkClass} mt-2 text-sm`}>
                      On the pricing page
                    </Link>
                  </div>
                  <p className="font-mono text-xl text-text-primary sm:text-right">
                    <span className="mr-2 font-sans text-sm text-text-tertiary">from</span>
                    {formatUsd(supportPlan.amount)}
                    <span className="block font-sans text-sm text-text-tertiary">a month</span>
                  </p>
                </li>
              )}
            </ul>
          )}

          {hasPrices && (
            <div className="mt-6 grid gap-x-8 gap-y-2 sm:grid-cols-[minmax(0,auto)_minmax(0,1fr)] sm:items-baseline">
              {estimate.items.length > 1 && (
                <p className="text-text-primary">
                  Starting prices add up to <span className="font-mono text-xl">{formatUsd(estimate.startingTotal)}</span>
                </p>
              )}
              <p className="max-w-2xl text-sm text-text-secondary text-pretty">{PRICE_CAVEAT}</p>
            </div>
          )}

          {estimate.notSure && (
            <p className={`${hasPrices ? "mt-8" : "mt-4"} max-w-2xl type-body-lg text-text-secondary text-pretty`}>
              Not sure what you need yet? Start with the free 30-minute intro call, or answer the{" "}
              <Link
                href="/tools/infrastructure-checkup"
                className="font-medium text-text-primary underline decoration-primary decoration-2 underline-offset-4"
              >
                infrastructure checkup
              </Link>{" "}
              to see which gaps to look at first.
            </p>
          )}

          {estimate.notes.length > 0 && (
            <ul className="mt-8 max-w-2xl space-y-2.5">
              {estimate.notes.map((text) => (
                <li key={text} className="flex gap-3 text-text-secondary">
                  <span className="mt-[0.7em] h-1 w-3 shrink-0 bg-text-primary" aria-hidden="true" />
                  {text}
                </li>
              ))}
            </ul>
          )}

          <div className="mt-10 flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center">
            {hasPrices ? (
              <>
                <Link href={contactHref("Pricing or a quote", estimate.summary)} className="btn-primary w-full sm:w-auto">
                  Send this as a scope request
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </Link>
                <BookCallButton source="estimate" label="Book the free intro call" className="btn-outline w-full sm:w-auto" />
              </>
            ) : (
              <>
                <BookCallButton source="estimate" label="Book the free intro call" className="btn-primary w-full sm:w-auto" />
                <Link href={contactHref("Pricing or a quote", estimate.summary)} className="btn-outline w-full sm:w-auto">
                  Send a note instead
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </Link>
              </>
            )}
          </div>
          <Link href="/sample-deliverables" className={`${linkClass} mt-6 text-sm`}>
            See what a scope looks like
            <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </Link>
        </section>
      )}
    </div>
  );
}
