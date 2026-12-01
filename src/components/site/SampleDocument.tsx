interface SampleDocumentProps {
  /** Anchor the page index links to, e.g. "scope". */
  id: string;
  /** "Sample 1 of 3" style label. */
  label: string;
  /** Section heading on the page (h2). */
  heading: string;
  /** One or two sentences on what this document is and when you get it. */
  intro: React.ReactNode;
  /** The document's own title, printed at the top of the sheet (h3). */
  docTitle: string;
  /** Short facts printed under the document title, e.g. "Based on" / "Prepared by". */
  meta: { label: string; value: React.ReactNode }[];
  children: React.ReactNode;
}

/**
 * One sample deliverable: a heading on the page, then the document itself on a plain sheet
 * with a hairline edge. Every sheet opens with the same "example" note, so no sample can be
 * read as a client's real document.
 */
export default function SampleDocument({ id, label, heading, intro, docTitle, meta, children }: SampleDocumentProps) {
  return (
    <section id={id} aria-labelledby={`${id}-heading`} className="scroll-mt-24 border-t border-text-primary pt-8">
      <p className="font-mono text-sm text-text-tertiary">{label}</p>
      <h2 id={`${id}-heading`} className="mt-2 type-display-md text-text-primary text-balance">
        {heading}
      </h2>
      <div className="mt-4 max-w-[68ch] type-body-lg text-text-secondary text-pretty">{intro}</div>

      <article
        aria-labelledby={`${id}-doc-title`}
        className="mt-8 rounded border border-border-strong bg-bg px-4 py-6 sm:px-8 sm:py-10 lg:px-12"
      >
        <p className="type-eyebrow text-text-tertiary">Example document, not a client&rsquo;s</p>
        <h3 id={`${id}-doc-title`} className="mt-3 type-headline text-text-primary text-balance">
          {docTitle}
        </h3>
        <dl className="mt-6 grid gap-x-8 gap-y-3 border-y border-border py-4 sm:grid-cols-2">
          {meta.map((item) => (
            <div key={item.label} className="min-w-0">
              <dt className="type-eyebrow text-text-tertiary">{item.label}</dt>
              <dd className="mt-1 text-sm text-text-primary break-words">{item.value}</dd>
            </div>
          ))}
        </dl>
        <div className="mt-2">{children}</div>
      </article>
    </section>
  );
}

/** A titled part of a sample document (h4). */
export function DocSection({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="mt-10">
      <h4 className="type-card-title text-text-primary">{title}</h4>
      <div className="mt-4">{children}</div>
    </div>
  );
}
