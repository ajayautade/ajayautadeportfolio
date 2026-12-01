import { testimonials } from "@/lib/testimonials";

/** Client quotes. Renders nothing until src/lib/testimonials.ts has a real one. */
export default function Testimonials({ className = "" }: { className?: string }) {
  if (testimonials.length === 0) return null;

  return (
    <section aria-labelledby="testimonials-heading" className={`py-16 sm:py-24 ${className}`}>
      <div className="section-container">
        <h2 id="testimonials-heading" className="type-display-md text-text-primary">
          What clients say
        </h2>
        <ul className="mt-10 grid gap-x-16 gap-y-10 md:grid-cols-2">
          {testimonials.map((t) => (
            <li key={`${t.name}-${t.date}`} className="border-t border-text-primary pt-6">
              <figure>
                <blockquote className="type-body-lg text-text-primary text-pretty">
                  <p>&ldquo;{t.quote}&rdquo;</p>
                </blockquote>
                <figcaption className="mt-4 text-sm text-text-secondary">
                  {t.url ? (
                    <a
                      href={t.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="tap font-medium text-text-primary underline decoration-primary decoration-2 underline-offset-4"
                    >
                      {t.name}
                    </a>
                  ) : (
                    <span className="font-medium text-text-primary">{t.name}</span>
                  )}
                  <span className="block">
                    {t.role}
                    {t.company ? `, ${t.company}` : ""}
                  </span>
                </figcaption>
              </figure>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
