/** Small pieces shared by the CIDR calculator's views. */

export const tabClass = (active: boolean) =>
  `flex min-h-11 items-center rounded-sm border px-3.5 text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-text-primary ${
    active ? "border-text-primary bg-text-primary text-bg" : "border-border-strong text-text-primary hover:border-text-primary"
  }`;

export const thClass = "py-3 pr-4 type-eyebrow text-text-tertiary";

/** A row of mutually exclusive buttons, such as "AWS" or "Standard". */
export function Choice<T extends string>({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: readonly { id: T; label: string }[];
  value: T;
  onChange: (id: T) => void;
}) {
  return (
    <div role="group" aria-label={label} className="mt-2 flex flex-wrap gap-2">
      {options.map((o) => (
        <button
          key={o.id}
          type="button"
          aria-pressed={value === o.id}
          onClick={() => onChange(o.id)}
          className={tabClass(value === o.id)}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export const number = (n: number) => n.toLocaleString("en-US");
