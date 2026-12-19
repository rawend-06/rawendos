import { cn } from '@/lib/cn';
import { useActiveTabInView } from '@/lib/useActiveTabInView';

/** Knoppenrij om tussen een paar keuzes te wisselen. */
export function Segmented<T extends string>({ label, value, onChange, options, small }: { label: string; value: T; onChange: (v: T) => void; options: { id: T; label: string }[]; small?: boolean }) {
  const bar = useActiveTabInView(value);
  return (
    <div ref={bar} className="inline-flex max-w-full overflow-x-auto rounded-full bg-sunken p-1 [scrollbar-width:none]" role="tablist" aria-label={label}>
      {options.map((o) => (
        <button
          type="button"
          key={o.id}
          role="tab"
          aria-selected={value === o.id}
          onClick={() => onChange(o.id)}
          className={cn(
            'shrink-0 rounded-full font-medium whitespace-nowrap transition-colors',
            small ? 'h-8 px-3 lg:h-7 text-[12.5px]' : 'h-9 px-4 lg:h-8 text-[13px]',
            value === o.id ? 'bg-brand text-white shadow-[0_6px_14px_-8px_var(--accent)]' : 'text-muted hover:text-fg',
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}
