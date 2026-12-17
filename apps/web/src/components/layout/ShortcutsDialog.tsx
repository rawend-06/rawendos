import { useNav } from '@/app/nav';
import { Kbd } from '@/components/ui/Badge';
import { Dialog } from '@/components/ui/Dialog';
import { isMac } from '@/lib/format';

export function ShortcutsDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const { items: navItems } = useNav();
  const mod = isMac() ? '⌘' : 'Ctrl';
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title="Sneltoetsen" description="Druk eerst op g en dan op een letter om naar een pagina te gaan.">
      <div className="space-y-5">
        <section>
          <h4 className="mb-2 text-[11px] font-semibold tracking-wider text-subtle uppercase">Algemeen</h4>
          <Row label="Alles doorzoeken" keys={[mod, 'K']} />
          <Row label="Zoeken" keys={['/']} />
          <Row label="Snel toevoegen" keys={['+']} />
          <Row label="Laatste actie ongedaan maken" keys={[mod, 'Z']} />
          <Row label="Dit overzicht" keys={['?']} />
        </section>
        <section>
          <h4 className="mb-2 text-[11px] font-semibold tracking-wider text-subtle uppercase">Ga naar</h4>
          <div className="grid gap-x-6 sm:grid-cols-2">
            {navItems.map((item) => (
              <Row key={item.id} label={item.label} keys={['g', item.key]} />
            ))}
          </div>
        </section>
      </div>
    </Dialog>
  );
}

function Row({ label, keys }: { label: string; keys: string[] }) {
  return (
    <div className="flex h-9 items-center justify-between gap-3 border-b border-line text-[13.5px] last:border-0">
      <span className="text-muted">{label}</span>
      <span className="flex gap-1">
        {keys.map((k) => (
          <Kbd key={k}>{k}</Kbd>
        ))}
      </span>
    </div>
  );
}
