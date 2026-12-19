import type { HTMLAttributes, ReactNode } from 'react';
import { cn } from '@/lib/cn';
import { followPointer } from '@/lib/follow-pointer';
import { Tile, type Tone } from './Tile';

/** Kaart in het inhoudspaneel. Past zich aan de beschikbare hoogte aan. */
export function Card({ className, children, ...rest }: HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn(
        'glass card group/card relative flex min-h-0 min-w-0 flex-col overflow-hidden rounded-[22px]',
        className,
      )}
      onPointerMove={followPointer}
      {...rest}
    >
      <span className="card-light" aria-hidden />
      {/* lichtlijn op de bovenrand van het glas */}
      <span className="pointer-events-none absolute inset-x-8 top-0 h-px bg-[linear-gradient(90deg,transparent,rgb(255_255_255/0.9),transparent)] opacity-70 transition-opacity duration-300 group-hover/card:opacity-100" aria-hidden />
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
    <div className={cn('flex shrink-0 items-center gap-3 px-4 pt-4 sm:px-5', className)}>
      {icon && (
        <Tile tone={tone} size={32} soft className="card-icon">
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
