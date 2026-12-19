import { Copy, KeyRound, Trash2 } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { ask } from '@/components/ui/Ask';
import { Button } from '@/components/ui/Button';
import { Dialog } from '@/components/ui/Dialog';
import { Segmented } from '@/components/ui/Segmented';
import { copyText } from '@/features/network/parts';
import { relativeTime } from '@/lib/format';
import { useShareKeyActions, useShareKeys } from './queries';

type Phone = 'iphone' | 'android';

/** Uitleg om vanuit elke app naar RawendOS te delen. iPhone werkt via de app Opdrachten, Android via het gewone deelmenu. */
export function PhoneGuide({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const [phone, setPhone] = useState<Phone>(() => (/Android/i.test(navigator.userAgent) ? 'android' : 'iphone'));
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title="Delen vanaf je gsm" description="Eén keer instellen. Daarna staat RawendOS in het deelmenu van je foto’s en andere apps." className="sm:w-[min(92vw,36rem)]">
      <Segmented
        label="Soort gsm"
        value={phone}
        onChange={setPhone}
        options={[
          { id: 'iphone', label: 'iPhone' },
          { id: 'android', label: 'Android' },
        ]}
      />
      <div className="mt-4">{phone === 'iphone' ? <IphoneSteps open={open} /> : <AndroidSteps />}</div>
    </Dialog>
  );
}

function Step({ n, children }: { n: number; children: ReactNode }) {
  return (
    <li className="flex gap-3">
      <span className="grid size-6 shrink-0 place-items-center rounded-full bg-accent-soft text-[12px] font-semibold text-accent">{n}</span>
      <div className="min-w-0 flex-1 space-y-2 pt-0.5 text-[13.5px] leading-relaxed">{children}</div>
    </li>
  );
}

function CopyLine({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center gap-2 rounded-xl bg-sunken py-1 pr-1 pl-3">
      <span className="min-w-0 flex-1">
        <span className="block text-[11.5px] text-subtle">{label}</span>
        <span className="block truncate font-mono text-[12.5px]">{value}</span>
      </span>
      <Button size="icon" variant="ghost" aria-label={`${label} kopiëren`} icon={<Copy className="size-4" />} onClick={() => void copyText(value)} />
    </div>
  );
}

const B = ({ children }: { children: ReactNode }) => <span className="font-semibold">{children}</span>;

function IphoneSteps({ open }: { open: boolean }) {
  const keys = useShareKeys(open);
  const { create, remove } = useShareKeyActions();
  const key = create.data?.key;
  return (
    <div className="space-y-5">
      <p className="text-[13px] text-muted">
        Doe dit op je iPhone zelf, dan kan je alles gewoon kopiëren en plakken. Enkel nu en dan een bestand? Dan volstaat de knop <B>Bestand delen</B> in RawendOS.
      </p>
      <ol className="space-y-4">
        <Step n={1}>
          <p>Maak een deelsleutel. Daarmee kan je iPhone alleen iets toevoegen, niets lezen of wissen.</p>
          {key ? (
            <>
              <CopyLine label="Waarde voor Authorization" value={`Bearer ${key}`} />
              <p className="text-[12.5px] text-warning">Je ziet deze sleutel maar één keer.</p>
            </>
          ) : (
            <Button size="sm" variant="primary" icon={<KeyRound className="size-4" />} loading={create.isPending} onClick={() => create.mutate('iPhone')}>
              Sleutel maken
            </Button>
          )}
        </Step>
        <Step n={2}>
          <p>
            Open de app <B>Opdrachten</B>, tik op <B>+</B> en noem de opdracht <B>RawendOS</B>. Zet bij de details (ⓘ) <B>Toon in deelpaneel</B> aan.
          </p>
        </Step>
        <Step n={3}>
          <p>
            Voeg de taak <B>Herhaal met elk onderdeel</B> toe, met als invoer <B>Opdrachtinvoer</B>. Zo werken meerdere foto’s tegelijk.
          </p>
        </Step>
        <Step n={4}>
          <p>
            Zet daarbinnen de taak <B>Haal inhoud van URL op</B>, met dit adres:
          </p>
          <CopyLine label="URL" value={`${location.origin}/api/public/drop`} />
        </Step>
        <Step n={5}>
          <p>
            Tik op <B>Toon meer</B> en kies:
          </p>
          <ul className="list-disc space-y-1 pl-4">
            <li>
              Methode: <B>POST</B>
            </li>
            <li>
              Kopteksten: sleutel <B>Authorization</B>, met als tekst de waarde uit stap 1
            </li>
            <li>
              Verzoektekst: <B>Formulier</B>, met een veld van het type <B>Bestand</B>, sleutel <B>bestand</B> en waarde <B>Herhaalonderdeel</B>
            </li>
          </ul>
        </Step>
        <Step n={6}>
          <p>
            Wil je meteen de link? Voeg na de herhaling <B>Haal waarde op uit woordenboek</B> toe met sleutel <B>url</B>, en dan <B>Kopieer naar klembord</B>.
          </p>
        </Step>
        <Step n={7}>
          <p>
            Klaar. Open een foto, tik op <B>Deel</B> en kies <B>RawendOS</B>. De eerste keer vraagt je iPhone of dat mag.
          </p>
        </Step>
      </ol>
      <p className="rounded-2xl bg-accent-soft p-3 text-[13px] text-muted">
        Tekst naar het gedeelde klembord sturen? Kopieer de opdracht en gebruik in plaats van het bestand een veld van het type <B>Tekst</B> met sleutel <B>tekst</B>.
      </p>
      {!!keys.data?.length && (
        <div>
          <p className="mb-1.5 text-[13px] font-medium text-muted">Je deelsleutels</p>
          <ul className="space-y-1">
            {keys.data.map((k) => (
              <li key={k.id} className="flex items-center gap-2 rounded-xl bg-sunken py-1 pr-1 pl-3 text-[13px]">
                <span className="min-w-0 flex-1 truncate">
                  <span className="font-medium">{k.name}</span> <span className="text-subtle">· {k.lastUsedAt ? `gebruikt ${relativeTime(k.lastUsedAt)}` : `gemaakt ${relativeTime(k.createdAt)}, nog niet gebruikt`}</span>
                </span>
                <Button size="icon" variant="ghost" aria-label={`Sleutel ${k.name} wissen`} icon={<Trash2 className="size-4" />} onClick={async () => (await ask({ title: 'Deze sleutel wissen?', text: 'De opdracht op die iPhone werkt dan niet meer.', action: 'Wissen' })) && remove.mutate(k.id)} />
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

function AndroidSteps() {
  return (
    <ol className="space-y-4">
      <Step n={1}>
        <p>
          Open RawendOS in <B>Chrome</B> op je gsm, via het https-adres.
        </p>
      </Step>
      <Step n={2}>
        <p>
          Tik op het menu (⋮) en kies <B>App installeren</B> of <B>Toevoegen aan startscherm</B>.
        </p>
      </Step>
      <Step n={3}>
        <p>
          Klaar. Open een foto of bestand, tik op <B>Delen</B> en kies <B>RawendOS</B>. Daarna kies je of je het deelt, afdrukt of op het klembord zet.
        </p>
      </Step>
      <p className="rounded-2xl bg-accent-soft p-3 text-[13px] text-muted">Staat RawendOS er niet meteen bij? Wacht een minuut na het installeren, of kijk bij “Meer” in het deelmenu.</p>
    </ol>
  );
}
