import { Reorder, useDragControls } from 'motion/react';
import { ArrowDown, ArrowUp, GripVertical, RotateCcw } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/Button';
import { Dialog } from '@/components/ui/Dialog';
import { cn } from '@/lib/cn';
import type { LayoutItem, WidgetDef } from './use-layout';

/** Widgets kiezen, verslepen (of met pijltjes verplaatsen) en breed of smal zetten. */
export function CustomizeDialog({
  open,
  onOpenChange,
  items,
  defs,
  onChange,
  onReset,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  items: LayoutItem[];
  defs: WidgetDef[];
  onChange: (items: LayoutItem[]) => void;
  onReset: () => void;
}) {
  // Tijdens slepen lokaal bijhouden; pas bij loslaten bewaren.
  const [order, setOrder] = useState(items);
  useEffect(() => setOrder(items), [items]);

  const update = (next: LayoutItem[]) => {
    setOrder(next);
    onChange(next);
  };
  const move = (index: number, dir: -1 | 1) => {
    const next = [...order];
    const [item] = next.splice(index, 1);
    next.splice(index + dir, 0, item!);
    update(next);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange} title="Overzicht aanpassen" description="Sleep om de volgorde te veranderen. Je indeling is dezelfde op al je toestellen.">
      <Reorder.Group axis="y" values={order} onReorder={setOrder} className="space-y-2">
        {order.map((item, i) => {
          const def = defs.find((d) => d.id === item.id)!;
          return (
            <Row
              key={item.id}
              item={item}
              def={def}
              first={i === 0}
              last={i === order.length - 1}
              onDrop={() => onChange(order)}
              onMove={(dir) => move(i, dir)}
              onToggle={() => update(order.map((w) => (w.id === item.id ? { ...w, visible: !w.visible } : w)))}
              onSize={() => update(order.map((w) => (w.id === item.id ? { ...w, size: w.size === 'wide' ? 'normal' : 'wide' } : w)))}
            />
          );
        })}
      </Reorder.Group>
      <div className="mt-4 flex justify-between gap-2">
        <Button variant="ghost" size="sm" icon={<RotateCcw className="size-4" />} onClick={onReset}>
          Standaard
        </Button>
        <Button variant="primary" size="sm" onClick={() => onOpenChange(false)}>
          Klaar
        </Button>
      </div>
    </Dialog>
  );
}

function Row({
  item,
  def,
  first,
  last,
  onDrop,
  onMove,
  onToggle,
  onSize,
}: {
  item: LayoutItem;
  def: WidgetDef;
  first: boolean;
  last: boolean;
  onDrop: () => void;
  onMove: (dir: -1 | 1) => void;
  onToggle: () => void;
  onSize: () => void;
}) {
  const controls = useDragControls();
  return (
    <Reorder.Item
      value={item}
      dragListener={false}
      dragControls={controls}
      onDragEnd={onDrop}
      className={cn('flex items-center gap-2 rounded-2xl border border-line bg-surface-solid p-2 pr-3', !item.visible && 'opacity-60')}
    >
      <button
        type="button"
        onPointerDown={(e) => controls.start(e)}
        className="grid size-9 shrink-0 cursor-grab touch-none place-items-center rounded-xl text-subtle hover:bg-sunken active:cursor-grabbing"
        aria-label={`${def.title} verslepen`}
      >
        <GripVertical className="size-4" />
      </button>
      <div className="min-w-0 flex-1">
        <p className="text-[13.5px] font-medium">{def.title}</p>
        <p className="truncate text-[12px] text-subtle">{def.description}</p>
      </div>
      <div className="flex shrink-0 items-center gap-1">
        <button type="button" onClick={() => onMove(-1)} disabled={first} className="grid size-8 place-items-center rounded-lg text-subtle hover:bg-sunken disabled:opacity-30" aria-label={`${def.title} omhoog`}>
          <ArrowUp className="size-3.5" />
        </button>
        <button type="button" onClick={() => onMove(1)} disabled={last} className="grid size-8 place-items-center rounded-lg text-subtle hover:bg-sunken disabled:opacity-30" aria-label={`${def.title} omlaag`}>
          <ArrowDown className="size-3.5" />
        </button>
        <button
          type="button"
          onClick={onSize}
          disabled={!item.visible}
          className="hidden h-8 rounded-lg border border-line px-2 text-[12px] text-muted hover:bg-sunken disabled:opacity-40 lg:block"
          aria-pressed={item.size === 'wide'}
        >
          {item.size === 'wide' ? 'Breed' : 'Smal'}
        </button>
        <Switch checked={item.visible} onChange={onToggle} label={`${def.title} tonen`} />
      </div>
    </Reorder.Item>
  );
}

export function Switch({ checked, onChange, label }: { checked: boolean; onChange: () => void; label: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={onChange}
      className={cn('relative ml-1 h-6 w-10 shrink-0 rounded-full transition-colors', checked ? 'bg-accent' : 'bg-line-strong')}
    >
      <span className={cn('absolute top-0.5 left-0.5 size-5 rounded-full bg-white shadow transition-transform duration-200', checked && 'translate-x-4')} />
    </button>
  );
}
