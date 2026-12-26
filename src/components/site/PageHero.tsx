import Breadcrumbs, { type Crumb } from "./Breadcrumbs";

interface PageHeroProps {
  eyebrow?: string;
  title: string;
  compactTitle?: boolean;
  lead?: string;
  crumbs?: Crumb[];
  /** Chips, byline, actions: sits under the lead. */
  children?: React.ReactNode;
  /** Tool pages: shorter on a phone, so the tool itself is on the first screen. */
  compact?: boolean;
  /** Optional art on the right at large widths. */
  aside?: React.ReactNode;
}

/**
 * Lets a long CamelCase word such as CrashLoopBackOff wrap at its capitals on a narrow screen,
 * instead of breaking at whatever letter reaches the edge.
 */
function softBreaks(title: string): React.ReactNode {
  // Keep short names like DevOps intact even when text balancing is active.
  return title.split(/(\s+)/).map((word, i) => {
    if (word.length < 11) return word;
    return word.split(/(?<=[a-z])(?=[A-Z])/).flatMap((part, j) =>
      j === 0 ? [part] : [<wbr key={`${i}-${j}`} />, part]
    );
  });
}

/**
 * The black opening stage every inner page shares. The h1 lives here,
 * so each page gets exactly one.
 */
export default function PageHero({ eyebrow, title, compactTitle, lead, crumbs, children, compact, aside }: PageHeroProps) {
  return (
    <header className={`stage pt-20 ${compact ? "pb-7 sm:pt-28 sm:pb-12" : "pb-12 sm:pt-36 sm:pb-20"}`}>
      <div className="section-container">
        {crumbs && <Breadcrumbs items={crumbs} />}
        {/* minmax(0,1fr): without it, one long unbreakable word in the title widens the column past the screen */}
        <div className={`mt-4 sm:mt-8 grid grid-cols-[minmax(0,1fr)] gap-10 ${aside ? "lg:grid-cols-[minmax(0,1fr)_minmax(0,0.8fr)] lg:items-end" : ""}`}>
          <div className="max-w-4xl">
            {eyebrow && <p className={`type-eyebrow text-text-tertiary mb-5 ${compact ? "max-sm:hidden" : ""}`}>{eyebrow}</p>}
            <h1 className={`${compactTitle || compact ? "type-display-lg" : "type-display-xl"} text-text-primary text-balance break-words`}>{softBreaks(title)}</h1>
            {lead && (
              <p className={`${compact ? "mt-3 sm:mt-5" : "mt-6"} max-w-2xl type-body-lg sm:type-subhead text-text-secondary text-pretty break-words`}>
                {lead}
              </p>
            )}
            {children && <div className={compact ? "mt-4 sm:mt-6" : "mt-8"}>{children}</div>}
          </div>
          {aside}
        </div>
      </div>
    </header>
  );
}
