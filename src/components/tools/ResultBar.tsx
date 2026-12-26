import { ArrowDown } from "lucide-react";

/**
 * Below 1024px a calculator's result sits under a long form. This bar keeps the answer in view at the
 * bottom of the screen while the fields are being filled in, and leads down to the whole result.
 * Put it last inside the form's column: being sticky, it is gone once that column has scrolled past.
 */
export default function ResultBar({ href, text }: { href: string; text: string }) {
  return (
    <div className="sticky bottom-0 z-10 -mx-1 mt-8 border-t border-text-primary bg-bg px-1 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] lg:hidden">
      <a href={href} className="flex min-h-11 items-center justify-between gap-4 text-text-primary">
        <span className="min-w-0 truncate font-medium">{text}</span>
        <span className="inline-flex shrink-0 items-center gap-1.5 text-sm underline decoration-primary decoration-2 underline-offset-4">
          Full result
          <ArrowDown className="h-4 w-4" aria-hidden="true" />
        </span>
      </a>
    </div>
  );
}
