import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from 'react';
import { LoaderCircle } from 'lucide-react';
import { cn } from '@/lib/cn';

type Variant = 'primary' | 'secondary' | 'ghost' | 'danger';
type Size = 'sm' | 'md' | 'lg' | 'icon';

const variants: Record<Variant, string> = {
  primary:
    'bg-brand text-accent-fg shadow-[inset_0_1px_0_rgb(255_255_255/0.28),inset_0_-1px_0_rgb(0_0_0/0.15),0_10px_24px_-10px_var(--accent)] hover:brightness-110 hover:shadow-[inset_0_1px_0_rgb(255_255_255/0.28),0_14px_30px_-10px_var(--accent)]',
  secondary: 'border border-line-strong bg-surface-2 text-fg shadow-[inset_0_1px_0_var(--highlight)] hover:border-accent/35 hover:bg-surface-solid',
  ghost: 'text-muted hover:text-fg hover:bg-sunken',
  danger: 'text-white bg-[linear-gradient(135deg,#f43f5e,#e11d48)] shadow-[inset_0_1px_0_rgb(255_255_255/0.25),0_10px_22px_-10px_#f43f5e] hover:brightness-110',
};

const sizes: Record<Size, string> = {
  sm: 'h-9 lg:h-8 px-3 text-[13px] gap-1.5 rounded-lg',
  md: 'h-10 px-4 text-sm gap-2 rounded-xl',
  lg: 'h-12 px-5 text-[15px] gap-2 rounded-xl',
  icon: 'size-10 rounded-xl',
};

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant;
  size?: Size;
  loading?: boolean;
  icon?: ReactNode;
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = 'secondary', size = 'md', loading, icon, className, children, disabled, type = 'button', ...rest },
  ref,
) {
  return (
    <button
      ref={ref}
      type={type}
      disabled={disabled || loading}
      className={cn(
        'relative inline-flex shrink-0 select-none items-center justify-center font-medium whitespace-nowrap',
        'transition-[transform,filter,background-color,color,box-shadow] duration-200 ease-out-soft',
        'active:scale-[0.97] disabled:opacity-55 disabled:active:scale-100',
        variants[variant],
        sizes[size],
        className,
      )}
      {...rest}
    >
      {loading ? <LoaderCircle className="size-4 animate-spin" aria-hidden /> : icon}
      {children}
    </button>
  );
});
