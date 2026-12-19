import type { ReactNode } from 'react';

/** Compacte paginakop: neemt alleen de ruimte die nodig is, de rest is voor de inhoud. */
export function PageHeader({
  eyebrow,
  title,
  description,
  actions,
}: {
  eyebrow?: ReactNode;
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <div className="flex shrink-0 flex-wrap items-center justify-between sm:items-end gap-x-3 gap-y-2 pb-2.5 sm:gap-x-4 sm:pb-4">
      <div className="min-w-0">
        {eyebrow && <p className="mb-1 hidden sm:block text-[11.5px] font-medium text-subtle">{eyebrow}</p>}
        <h1 className="truncate text-[22px] leading-tight font-bold tracking-[-0.03em] text-fg sm:text-[28px]">{title}</h1>
        {description && <p className="mt-0.5 hidden truncate text-[13.5px] text-muted sm:block">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center justify-end gap-2 max-sm:grow sm:shrink-0">{actions}</div>}
    </div>
  );
}
