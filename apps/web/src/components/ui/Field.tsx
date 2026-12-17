import { forwardRef, useId, useState, type InputHTMLAttributes, type ReactNode } from 'react';
import { Eye, EyeOff } from 'lucide-react';
import { cn } from '@/lib/cn';

export const inputClass =
  'h-11 w-full rounded-[14px] border border-line bg-sunken px-3.5 text-[15px] text-fg placeholder:text-subtle ' +
  'transition-[border-color,box-shadow,background-color] duration-200 outline-none ' +
  'hover:border-line-strong focus:border-accent/60 focus:bg-surface-2 focus:shadow-[0_0_0_4px_var(--accent-soft)] ' +
  'aria-[invalid=true]:border-danger/60';

interface FieldProps extends InputHTMLAttributes<HTMLInputElement> {
  label: string;
  hint?: ReactNode;
  error?: string | null;
  trailing?: ReactNode;
}

export const Field = forwardRef<HTMLInputElement, FieldProps>(function Field(
  { label, hint, error, trailing, className, id, type, ...rest },
  ref,
) {
  const autoId = useId();
  const inputId = id ?? autoId;
  const [reveal, setReveal] = useState(false);
  const isPassword = type === 'password';

  return (
    <div className={cn('space-y-1.5', className)}>
      <label htmlFor={inputId} className="block text-[13px] font-medium text-muted">
        {label}
      </label>
      <div className="relative">
        <input
          ref={ref}
          id={inputId}
          type={isPassword && reveal ? 'text' : type}
          aria-invalid={error ? true : undefined}
          aria-describedby={error || hint ? `${inputId}-note` : undefined}
          className={cn(inputClass, (isPassword || trailing) && 'pr-11')}
          {...rest}
        />
        {isPassword ? (
          <button
            type="button"
            onClick={() => setReveal((r) => !r)}
            className="absolute inset-y-0 right-0 grid w-11 place-items-center text-subtle transition-colors hover:text-fg"
            aria-label={reveal ? 'Wachtwoord verbergen' : 'Wachtwoord tonen'}
          >
            {reveal ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
          </button>
        ) : (
          trailing && <div className="absolute inset-y-0 right-0 grid w-11 place-items-center">{trailing}</div>
        )}
      </div>
      {(error || hint) && (
        <p id={`${inputId}-note`} className={cn('text-[12.5px]', error ? 'text-danger' : 'text-subtle')}>
          {error ?? hint}
        </p>
      )}
    </div>
  );
});
