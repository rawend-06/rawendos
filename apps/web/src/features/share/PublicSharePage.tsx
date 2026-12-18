import { getRouteApi } from '@tanstack/react-router';
import { Download, ExternalLink, Link2Off } from 'lucide-react';
import { useEffect } from 'react';
import { Logo } from '@/components/brand/LogoMark';
import { Button } from '@/components/ui/Button';
import { Tile } from '@/components/ui/Tile';
import { errorMessage } from '@/lib/api';
import { bytes, shortDateTime } from '@/lib/format';
import { fileIcon, Preview } from './parts';
import { usePublicShare } from './queries';

const route = getRouteApi('/d/$token');

/** Wat iemand met de link ziet: het bestand en een knop om het te downloaden. Inloggen hoeft niet. */
export function PublicSharePage() {
  const { token } = route.useParams();
  const { data, error } = usePublicShare(token);
  const file = `/api/public/share/${token}/file`;
  const Icon = fileIcon(data?.name ?? '');

  useEffect(() => {
    if (data) document.title = `${data.name} - RawendOS`;
  }, [data]);

  return (
    <main className="flex h-dvh flex-col items-center gap-5 overflow-y-auto p-4 sm:p-8">
      <Logo size={32} />
      <div className="glass my-auto flex w-full max-w-2xl flex-col gap-4 rounded-[26px] p-5 sm:p-6">
        {error ? (
          <div className="py-8 text-center">
            <div className="mx-auto mb-4 grid size-14 place-items-center rounded-2xl bg-accent-soft text-accent">
              <Link2Off className="size-7" />
            </div>
            <h1 className="text-xl font-semibold tracking-[-0.02em]">Dit bestand is er niet</h1>
            <p className="mx-auto mt-2 max-w-sm text-sm text-muted">{errorMessage(error)}</p>
          </div>
        ) : !data ? (
          <div className="h-48 animate-pulse rounded-2xl bg-sunken" />
        ) : (
          <>
            <div className="flex items-center gap-3.5">
              <Tile size={46}>
                <Icon />
              </Tile>
              <div className="min-w-0 flex-1">
                <h1 className="text-[18px] leading-snug font-semibold tracking-[-0.015em] break-words">{data.name}</h1>
                <p className="text-[13px] text-muted">
                  {bytes(data.size)} · gedeeld door {data.sharedBy}
                </p>
              </div>
            </div>
            <Preview url={`${file}?inline=1`} name={data.name} type={data.type} className="h-[min(52dvh,480px)]" />
            <div className="flex flex-col gap-2 sm:flex-row">
              <Button variant="primary" size="lg" className="sm:flex-1" icon={<Download className="size-[18px]" />} onClick={() => location.assign(file)}>
                Downloaden
              </Button>
              {/^(application\/pdf|image\/|video\/)/.test(data.type) && (
                <Button size="lg" icon={<ExternalLink className="size-4" />} onClick={() => window.open(`${file}?inline=1`, '_blank', 'noopener')}>
                  Openen
                </Button>
              )}
            </div>
            {data.expiresAt && <p className="text-center text-[12.5px] text-subtle">Deze link werkt tot {shortDateTime(data.expiresAt)}.</p>}
          </>
        )}
      </div>
    </main>
  );
}
