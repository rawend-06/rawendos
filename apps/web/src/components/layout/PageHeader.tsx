import type { ReactNode } from 'react';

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
    <div className="flex flex-col gap-4 px-1 pt-3 pb-5 sm:flex-row sm:items-end sm:justify-between sm:pt-5 sm:pb-6">
      <div className="min-w-0">
        {eyebrow && <div className="mb-2 text-[11.5px] font-semibold tracking-[0.08em] text-subtle uppercase">{eyebrow}</div>}
        <h1 className="text-[28px] leading-[1.15] font-semibold tracking-[-0.03em] text-fg sm:text-[34px]">{title}</h1>
        {description && <p className="mt-2 max-w-2xl text-[14.5px] leading-relaxed text-muted">{description}</p>}
      </div>
      {actions && <div className="flex shrink-0 flex-wrap gap-2">{actions}</div>}
    </div>
  );
}
