import { Plus, Trash2 } from 'lucide-react';
import { agendaViews, type AgendaView, type Calendar, type ColorName, type ShiftTemplate } from '@rawendos/shared';
import { Button } from '@/components/ui/Button';
import { inputClass } from '@/components/ui/Field';
import { Segmented } from '@/components/ui/Segmented';
import { cn } from '@/lib/cn';
import { colorHex } from '@/features/personal/colors';
import { useAgendaSettings } from '@/features/personal/queries';
import { Label, newId, Select, SwitchRow } from '@/features/personal/ui';
import { colorNames } from '@rawendos/shared';

export const viewLabels: Record<AgendaView, string> = { day: 'Dag', '3days': '3 dagen', week: 'Week', month: 'Maand', year: 'Jaar', list: 'Lijst' };

/** Instellingen voor de agenda (ook op de pagina Instellingen). */
export function AgendaSettingsForm({ calendars }: { calendars: Calendar[] }) {
  const { value: s, set } = useAgendaSettings();
  const own = calendars.filter((c) => c.kind === 'local');
  const setShift = (id: string, patch: Partial<ShiftTemplate>) => set({ ...s, shifts: s.shifts.map((x) => (x.id === id ? { ...x, ...patch } : x)) });

  return (
    <div className="space-y-5">
      <div className="grid gap-3 sm:grid-cols-2">
        <Select label="Standaardagenda" value={s.defaultCalendarId ?? own[0]?.id ?? ''} onChange={(e) => set({ ...s, defaultCalendarId: Number(e.target.value) || null })}>
          {own.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </Select>
        <Select label="Openen in" value={s.startView} onChange={(e) => set({ ...s, startView: e.target.value as AgendaView })}>
          {agendaViews.map((v) => (
            <option key={v} value={v}>
              {viewLabels[v]}
            </option>
          ))}
        </Select>
      </div>
      <div className="flex flex-wrap items-end gap-4">
        <div>
          <Label>Week begint op</Label>
          <Segmented label="Week begint op" small value={String(s.weekStart) as '0' | '1'} onChange={(v) => set({ ...s, weekStart: v === '0' ? 0 : 1 })} options={[{ id: '1', label: 'Maandag' }, { id: '0', label: 'Zondag' }]} />
        </div>
        <Select label="Dag begint rond" className="w-36" value={s.dayStartHour} onChange={(e) => set({ ...s, dayStartHour: Number(e.target.value) })}>
          {Array.from({ length: 13 }, (_, h) => (
            <option key={h} value={h}>
              {String(h).padStart(2, '0')}:00
            </option>
          ))}
        </Select>
      </div>
      <SwitchRow label="Belgische feestdagen tonen" hint="Wettelijke feestdagen in het groen, plus Pasen, Pinksteren en 11 juli." checked={s.showHolidays} onChange={(v) => set({ ...s, showHolidays: v })} />

      <div>
        <Label>Werkdiensten</Label>
        <p className="mb-2 text-[12.5px] text-subtle">Kies in de agenda "Diensten" en tik op een dag: de dienst staat er meteen in.</p>
        <div className="space-y-2">
          {s.shifts.map((sh) => (
            <div key={sh.id} className="glass-inset flex flex-wrap items-center gap-2 rounded-2xl p-2">
              <input aria-label="Naam dienst" value={sh.label} maxLength={30} onChange={(e) => setShift(sh.id, { label: e.target.value })} onBlur={(e) => !e.target.value.trim() && setShift(sh.id, { label: 'Dienst' })} className={cn(inputClass, 'h-9 w-28 flex-1')} />
              <input type="time" aria-label="Begin" value={sh.start} onChange={(e) => e.target.value && setShift(sh.id, { start: e.target.value })} className={cn(inputClass, 'h-9 w-[6.5rem] px-2')} />
              <span className="text-subtle">–</span>
              <input type="time" aria-label="Einde" value={sh.end} onChange={(e) => e.target.value && setShift(sh.id, { end: e.target.value })} className={cn(inputClass, 'h-9 w-[6.5rem] px-2')} />
              <select aria-label="Kleur" value={sh.color} onChange={(e) => setShift(sh.id, { color: e.target.value as ColorName })} className="h-9 w-9 cursor-pointer appearance-none rounded-full border-2 border-white/60 text-transparent" style={{ background: colorHex[sh.color] }}>
                {colorNames.map((c) => (
                  <option key={c} value={c} style={{ color: 'initial' }}>
                    {c}
                  </option>
                ))}
              </select>
              <Button size="icon" variant="ghost" className="size-9" aria-label={`${sh.label} weghalen`} onClick={() => set({ ...s, shifts: s.shifts.filter((x) => x.id !== sh.id) })} icon={<Trash2 className="size-4" />} />
            </div>
          ))}
          {s.shifts.length < 12 && (
            <Button variant="ghost" size="sm" icon={<Plus className="size-4" />} onClick={() => set({ ...s, shifts: [...s.shifts, { id: newId(), label: 'Dienst', start: '09:00', end: '17:00', color: 'teal' }] })}>
              Dienst toevoegen
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}
