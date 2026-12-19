import type { HTMLAttributes, ReactNode } from 'react';
import { cn } from '@/lib/cn';
import { Tile, type Tone } from './Tile';

/** Kaart in het inhoudspaneel. Past zich aan de beschikbare hoogte aan. */
export function Card({ className, children, ...rest }: HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn(
        'glass card group/card relative flex min-h-0 min-w-0 flex-col overflow-hidden rounded-2xl',
        className,
      )}
      {...rest}
    >
      {children}
    </div>
  );
}

export function CardHeader({
  title,
  description,
  icon,
  tone,
  action,
  className,
}: {
  title: ReactNode;
  description?: ReactNode;
  icon?: ReactNode;
  /** Kleur van de icoontegel; standaard die van de pagina of widget. */
  tone?: Tone;
  action?: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn('@container flex shrink-0 items-center gap-3 px-4 pt-4 sm:px-5', className)}>
      {icon && (
        // In een smalle kaart is de titel belangrijker dan het icoon.
        <Tile tone={tone} size={32} soft className="@max-[15rem]:hidden">
          {icon}
        </Tile>
      )}
      <div className="min-w-0 flex-1">
        <h3 className="truncate text-[14.5px] font-semibold tracking-[-0.01em] text-fg">{title}</h3>
        {description && <p className="truncate text-[12.5px] text-muted">{description}</p>}
      </div>
      {action}
    </div>
  );
}

/** Inhoud van een kaart. Is er echt te veel, dan schuift alleen dit blok, nooit de pagina. */
export function CardBody({ className, ...rest }: HTMLAttributes<HTMLDivElement>) {
  return <div className={cn('min-h-0 flex-1 overflow-y-auto px-4 pt-3 pb-4 [scrollbar-width:thin] sm:px-5', className)} {...rest} />;
}
