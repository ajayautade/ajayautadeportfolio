import JsonLd from "@/components/site/JsonLd";
import type { Faq } from "@/lib/faq";

/**
 * Questions and answers shown open on the page, with matching FAQPage structured data.
 * Answers are plain text so the structured data is exactly what the reader sees.
 * Pass title={null} when the page already has a heading for the questions.
 */
export default function FaqSection({
  faqs,
  id = "faq",
  title = "Common questions",
  className = "",
}: {
  faqs: Faq[];
  id?: string;
  title?: string | null;
  className?: string;
}) {
  if (faqs.length === 0) return null;
  return (
    <section aria-labelledby={title === null ? undefined : id} className={className}>
      {title !== null && (
        <h2 id={id} className="scroll-mt-24 type-headline text-text-primary text-balance">
          {title}
        </h2>
      )}
      <div className={`${title === null ? "" : "mt-6 "}border-t border-text-primary`}>
        {faqs.map((faq) => (
          <div key={faq.q} className="border-b border-border py-5">
            <h3 className="type-card-title text-text-primary text-pretty">{faq.q}</h3>
            <p className="mt-2 max-w-2xl text-text-secondary text-pretty">{faq.a}</p>
          </div>
        ))}
      </div>
      <JsonLd
        data={{
          "@context": "https://schema.org",
          "@type": "FAQPage",
          mainEntity: faqs.map((faq) => ({
            "@type": "Question",
            name: faq.q,
            acceptedAnswer: { "@type": "Answer", text: faq.a },
          })),
        }}
      />
    </section>
  );
}
