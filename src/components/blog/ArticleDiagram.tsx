import { ArrowDown } from "lucide-react";
import { blogDiagrams } from "@/content/blogDiagrams";
import styles from "./ArticleDiagram.module.css";

function Connector() {
  return (
    <svg aria-hidden="true" className={styles.connector} viewBox="0 0 32 20" fill="none" stroke="currentColor" strokeWidth="1.5">
      <path d="M2 10h27m-6-6 6 6-6 6" />
      <circle cx="4" cy="10" r="3" fill="currentColor" stroke="none" />
    </svg>
  );
}

export default function ArticleDiagram({ slug }: { slug: string }) {
  const diagram = blogDiagrams[slug];
  if (!diagram) return null;

  return (
    <figure className={`${styles.figure} mb-10 max-w-[68ch] border border-border bg-surface p-4 sm:p-6`}>
      <figcaption id="diagram-title" className="type-card-title text-text-primary">{diagram.title}</figcaption>
      <p className="mt-2 text-sm text-text-secondary">Select {diagram.kind === "flow" ? "a step" : "an item"} to explore it.</p>
      <div role="radiogroup" aria-labelledby="diagram-title" className={`${styles.nodes} ${styles[diagram.kind]}`}>
        {diagram.nodes.map(([label, id], index) => {
          const Icon = diagram.icons[index];
          return (
            <label key={id} className={styles.node}>
              <input
                name="article-diagram"
                type="radio"
                className="sr-only"
                defaultChecked={index === 0}
                aria-controls={`explain-${id}`}
                value={id}
              />
              <Icon aria-hidden="true" size={24} strokeWidth={1.7} />
              <span>{label}</span>
              {diagram.kind === "flow" && index < 2 && <Connector />}
            </label>
          );
        })}
      </div>
      <div aria-live="polite" aria-atomic="true" className={styles.notes}>
        {diagram.nodes.map(([label, id, text]) => (
          <div key={id} id={`explain-${id}`}>
            <p className="text-text-secondary">{text}</p>
            <a href={`#${id}`} className="mt-1 inline-flex min-h-11 items-center gap-2 text-sm font-medium text-text-primary underline decoration-primary underline-offset-4">
              Jump to section<span className="sr-only"> for {label}</span>
              <ArrowDown aria-hidden="true" size={15} />
            </a>
          </div>
        ))}
      </div>
    </figure>
  );
}
