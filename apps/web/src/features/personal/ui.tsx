import { Check, Plus, X } from 'lucide-react';
import { forwardRef, useId, useState, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes } from 'react';
import { colorNames, type CheckItem, type ColorName } from '@rawendos/shared';
import { inputClass } from '@/components/ui/Field';
import { cn } from '@/lib/cn';
import { colorHex, colorLabel, colorVar } from './colors';

export const newId = () => crypto.randomUUID().slice(0, 12);

/** Label boven een veld (zelfde stijl als Field). */
export function Label({ children, htmlFor }: { children: ReactNode; htmlFor?: string }) {
  return (
    <label htmlFor={htmlFor} className="mb-1.5 block text-[13px] font-medium text-muted">
      {children}
    </label>
  );
}

export function Switch({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={() => onChange(!checked)}
      className={cn('relative h-6 w-10 shrink-0 rounded-full transition-colors', checked ? 'bg-accent' : 'bg-line-strong')}
    >
      <span className={cn('absolute top-0.5 left-0.5 size-5 rounded-full bg-white shadow transition-transform duration-200', checked && 'translate-x-4')} />
    </button>
  );
}

/** Rij met een tekst links en een schakelaar rechts. */
export function SwitchRow({ label, hint, checked, onChange }: { label: string; hint?: ReactNode; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <div className="flex items-center gap-3">
      <div className="min-w-0 flex-1">
        <p className="text-[14px] font-medium">{label}</p>
        {hint && <p className="text-[12.5px] text-subtle">{hint}</p>}
      </div>
      <Switch checked={checked} onChange={onChange} label={label} />
    </div>
  );
}

export const Select = forwardRef<HTMLSelectElement, SelectHTMLAttributes<HTMLSelectElement> & { label?: string }>(function Select({ label, className, id, children, ...rest }, ref) {
  const auto = useId();
  return (
    <div className={className}>
      {label && <Label htmlFor={id ?? auto}>{label}</Label>}
      <select ref={ref} id={id ?? auto} className={cn(inputClass, 'appearance-none bg-[length:16px] bg-[right_12px_center] bg-no-repeat pr-9', 'bg-[url("data:image/svg+xml,%3Csvg xmlns=%27http://www.w3.org/2000/svg%27 viewBox=%270 0 24 24%27 fill=%27none%27 stroke=%27%237d8dbb%27 stroke-width=%272%27%3E%3Cpath d=%27m6 9 6 6 6-6%27/%3E%3C/svg%3E")]')} {...rest}>
        {children}
      </select>
    </div>
  );
});

export const TextArea = forwardRef<HTMLTextAreaElement, TextareaHTMLAttributes<HTMLTextAreaElement> & { label?: string }>(function TextArea({ label, className, id, ...rest }, ref) {
  const auto = useId();
  return (
    <div className={className}>
      {label && <Label htmlFor={id ?? auto}>{label}</Label>}
      <textarea ref={ref} id={id ?? auto} className={cn(inputClass, 'h-auto min-h-20 resize-y py-2.5 leading-relaxed')} {...rest} />
    </div>
  );
});

export function ColorPicker({ value, onChange, label = 'Kleur', allowNone }: { value: ColorName | null; onChange: (c: ColorName | null) => void; label?: string; allowNone?: boolean }) {
  return (
    <div>
      <Label>{label}</Label>
      <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label={label}>
        {allowNone && (
          <button
            type="button"
            role="radio"
            aria-checked={value === null}
            aria-label="Standaardkleur"
            onClick={() => onChange(null)}
            className={cn('grid size-7 place-items-center rounded-full border border-line-strong bg-sunken text-subtle', value === null && 'ring-2 ring-accent ring-offset-2 ring-offset-[var(--surface-solid)]')}
          >
            <X className="size-3.5" />
          </button>
        )}
        {colorNames.map((c) => (
          <button
            key={c}
            type="button"
            role="radio"
            aria-checked={value === c}
            aria-label={colorLabel[c]}
            title={colorLabel[c]}
            onClick={() => onChange(c)}
            style={{ background: colorHex[c] }}
            className={cn('grid size-7 place-items-center rounded-full text-white transition-transform hover:scale-110', value === c && 'ring-2 ring-accent ring-offset-2 ring-offset-[var(--surface-solid)]')}
          >
            {value === c && <Check className="size-3.5" strokeWidth={3} />}
          </button>
        ))}
      </div>
    </div>
  );
}

/** Woorden als losse "chips" (labels, met wie). Enter of komma voegt toe. */
export function ChipsInput({ label, value, onChange, placeholder, max = 10, prefix }: { label: string; value: string[]; onChange: (v: string[]) => void; placeholder?: string; max?: number; prefix?: string }) {
  const [text, setText] = useState('');
  const id = useId();
  const add = () => {
    const parts = text
      .split(',')
      .map((t) => t.trim().replace(/^#/, ''))
      .filter(Boolean);
    if (parts.length) onChange([...new Set([...value, ...parts])].slice(0, max));
    setText('');
  };
  return (
    <div>
      <Label htmlFor={id}>{label}</Label>
      <div className={cn(inputClass, 'flex h-auto min-h-11 flex-wrap items-center gap-1.5 py-1.5')}>
        {value.map((v) => (
          <span key={v} className="inline-flex h-7 items-center gap-1 rounded-full bg-accent-soft pr-1 pl-2.5 text-[13px] font-medium text-accent">
            {prefix}
            {v}
            <button type="button" onClick={() => onChange(value.filter((x) => x !== v))} className="grid size-5 place-items-center rounded-full hover:bg-accent/15" aria-label={`${v} weghalen`}>
              <X className="size-3" />
            </button>
          </span>
        ))}
        <input
          id={id}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ',') {
              e.preventDefault();
              add();
            } else if (e.key === 'Backspace' && !text && value.length) onChange(value.slice(0, -1));
          }}
          onBlur={add}
          placeholder={value.length ? '' : placeholder}
          className="h-7 min-w-24 flex-1 bg-transparent text-[14px] outline-none placeholder:text-subtle"
        />
      </div>
    </div>
  );
}

/** Rond afvinkvakje. */
export function RoundCheck({ checked, onChange, label, color, size = 20 }: { checked: boolean; onChange: () => void; label: string; color?: ColorName | null; size?: number }) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={checked}
      aria-label={label}
      onClick={(e) => {
        e.stopPropagation();
        onChange();
      }}
      style={{ ...colorVar(color ?? 'blue'), width: size, height: size }}
      className={cn(
        'grid shrink-0 place-items-center rounded-full border-2 transition-all duration-200',
        checked ? 'border-[var(--c)] bg-[var(--c)] text-white' : 'border-line-strong hover:border-[var(--c)] hover:bg-[color-mix(in_oklab,var(--c)_14%,transparent)]',
      )}
    >
      {checked && <Check className="size-[65%]" strokeWidth={3.2} />}
    </button>
  );
}

/** Afvinklijst die je kan aanvullen (meeneemlijst). */
export function CheckItems({ items, onChange, placeholder = 'Iets toevoegen…', compact }: { items: CheckItem[]; onChange: (items: CheckItem[]) => void; placeholder?: string; compact?: boolean }) {
  const [text, setText] = useState('');
  const add = () => {
    const t = text.trim();
    if (!t) return;
    onChange([...items, { id: newId(), text: t.slice(0, 200), done: false }]);
    setText('');
  };
  return (
    <div className="space-y-1">
      {items.map((item) => (
        <div key={item.id} className={cn('group flex items-center gap-2.5 rounded-xl px-1.5', compact ? 'py-0.5' : 'py-1 hover:bg-sunken')}>
          <RoundCheck checked={item.done} label={item.text} onChange={() => onChange(items.map((i) => (i.id === item.id ? { ...i, done: !i.done } : i)))} size={18} />
          <span className={cn('min-w-0 flex-1 truncate text-[13.5px]', item.done && 'text-subtle line-through')}>{item.text}</span>
          <button type="button" onClick={() => onChange(items.filter((i) => i.id !== item.id))} className="grid size-6 place-items-center rounded-lg text-subtle opacity-0 group-hover:opacity-100 pointer-coarse:opacity-100 hover:text-fg focus:opacity-100" aria-label={`${item.text} weghalen`}>
            <X className="size-3.5" />
          </button>
        </div>
      ))}
      <div className="flex items-center gap-2.5 px-1.5">
        <Plus className="size-[18px] shrink-0 text-subtle" />
        <input
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              add();
            }
          }}
          onBlur={add}
          placeholder={placeholder}
          aria-label={placeholder}
          className="h-8 min-w-0 flex-1 bg-transparent text-[13.5px] outline-none placeholder:text-subtle"
        />
      </div>
    </div>
  );
}

export function EmptyState({ icon, title, children }: { icon: ReactNode; title: string; children?: ReactNode }) {
  return (
    <div className="grid h-full min-h-40 place-items-center p-6 text-center">
      <div className="max-w-xs">
        <div className="mx-auto mb-3 grid size-12 place-items-center rounded-2xl bg-accent-soft text-accent [&_svg]:size-6">{icon}</div>
        <p className="text-[14.5px] font-semibold">{title}</p>
        {children && <div className="mt-1 text-[13px] text-muted">{children}</div>}
      </div>
    </div>
  );
}
