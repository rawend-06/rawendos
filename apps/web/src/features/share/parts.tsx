import { Upload } from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import { useRef, useState, type DragEvent, type ReactNode } from 'react';
import { File as FileIcon, FileArchive, FileImage, FileMusic, FileSpreadsheet, FileText, FileVideo, Presentation, type LucideIcon } from 'lucide-react';
import { extensionOf, isShareLive, type SharedFile } from '@rawendos/shared';
import { toast } from '@/components/ui/Toaster';
import { useMediaQuery } from '@/lib/use-media-query';
import { cn } from '@/lib/cn';
import { errorMessage } from '@/lib/api';
import { shortDateTime } from '@/lib/format';

export function fileIcon(name: string): LucideIcon {
  const ext = extensionOf(name);
  if (/^(png|jpe?g|gif|webp|avif|heic|bmp|svg|tiff?)$/.test(ext)) return FileImage;
  if (/^(mp4|m4v|mov|webm|mkv|avi)$/.test(ext)) return FileVideo;
  if (/^(mp3|m4a|wav|ogg|flac)$/.test(ext)) return FileMusic;
  if (/^(zip|rar|7z|gz|tar)$/.test(ext)) return FileArchive;
  if (/^(xlsx?|ods|csv)$/.test(ext)) return FileSpreadsheet;
  if (/^(pptx?|odp)$/.test(ext)) return Presentation;
  if (/^(pdf|docx?|odt|rtf|txt|md|log)$/.test(ext)) return FileText;
  return FileIcon;
}

export const isImageFile = (name: string) => /^(png|jpe?g|gif|webp|avif)$/.test(extensionOf(name));

/** In gewone taal hoe het met de link staat. */
export function linkState(f: SharedFile): { label: string; tone: 'success' | 'neutral' | 'warning' } {
  if (f.stopped) return { label: 'Link gestopt', tone: 'neutral' };
  if (!isShareLive(f)) return { label: 'Link verlopen', tone: 'warning' };
  if (f.expiresAt === null) return { label: 'Link zonder einde', tone: 'success' };
  const left = f.expiresAt - Date.now();
  const hours = Math.ceil(left / 3600_000);
  return { label: hours <= 48 ? `Nog ${hours} uur` : `Nog ${Math.ceil(left / 86_400_000)} dagen`, tone: 'success' };
}

/** Gebied waarop je bestanden kan slepen; de knop of het vak opent de bestandskiezer. */
export function useFileDrop(onFiles: (files: File[]) => void) {
  const [over, setOver] = useState(false);
  const depth = useRef(0);
  const hasFiles = (e: DragEvent) => e.dataTransfer.types.includes('Files');
  return {
    over,
    handlers: {
      onDragEnter: (e: DragEvent) => {
        if (!hasFiles(e)) return;
        e.preventDefault();
        depth.current++;
        setOver(true);
      },
      onDragOver: (e: DragEvent) => hasFiles(e) && e.preventDefault(),
      onDragLeave: (e: DragEvent) => {
        if (!hasFiles(e)) return;
        depth.current = Math.max(0, depth.current - 1);
        if (!depth.current) setOver(false);
      },
      onDrop: (e: DragEvent) => {
        if (!hasFiles(e)) return;
        e.preventDefault();
        depth.current = 0;
        setOver(false);
        const files = Array.from(e.dataTransfer.items)
          .filter((i) => i.kind === 'file' && !i.webkitGetAsEntry?.()?.isDirectory)
          .map((i) => i.getAsFile())
          .filter((f): f is File => !!f);
        if (files.length) onFiles(files);
        else toast.info('Een map delen kan niet. Maak er eerst een zip van.');
      },
    },
  };
}

export const DropHint = ({ show, children }: { show: boolean; children: ReactNode }) => (
  <div className={cn('pointer-events-none absolute inset-2 z-10 grid place-items-center rounded-[18px] border-2 border-dashed border-accent bg-[color-mix(in_oklab,var(--accent)_16%,var(--surface-solid))] transition-opacity', show ? 'opacity-100' : 'opacity-0')} aria-hidden>
    <p className="flex items-center gap-2 text-[15px] font-semibold text-accent">
      <Upload className="size-5" /> {children}
    </p>
  </div>
);

/** Bekijken in de app zelf. `url` geeft het bestand met ?inline=1. */
export function Preview({ url, name, type, className }: { url: string; name: string; type: string; className?: string }) {
  const wide = useMediaQuery('(min-width: 1024px)');
  const box = cn('w-full overflow-hidden rounded-2xl bg-sunken', className);
  if (/^image\/(png|jpeg|gif|webp|avif)/.test(type)) return <img src={url} alt={name} className={cn(box, 'object-contain')} />;
  if (type.startsWith('video/')) return <video src={url} controls playsInline preload="metadata" className={cn(box, 'bg-black')} />;
  if (type.startsWith('audio/')) return <audio src={url} controls className="w-full" />;
  // Op een gsm tonen browsers een pdf niet (volledig) in een kader; daar openen we hem apart.
  if (type === 'application/pdf' && wide) return <iframe src={`${url}#navpanes=0&view=FitH`} title={name} className={cn(box, 'border-0')} />;
  if (type.startsWith('text/')) return <TextPreview url={url} className={box} />;
  return null;
}

function TextPreview({ url, className }: { url: string; className: string }) {
  const { data, error } = useQuery({
    queryKey: ['preview', url],
    queryFn: async () => {
      // Enkel het begin: een groot logbestand hoeft niet helemaal binnen.
      const res = await fetch(url, { headers: { Range: 'bytes=0-99999' } });
      if (!res.ok) throw new Error('Het voorbeeld kon niet geladen worden.');
      return res.text();
    },
    staleTime: 60_000,
  });
  return <pre className={cn(className, 'overflow-auto p-3 font-mono text-[12px] leading-relaxed break-words whitespace-pre-wrap')}>{error ? errorMessage(error) : (data ?? 'Laden…')}</pre>;
}

export const viewedText = (f: SharedFile) => {
  if (!f.views && !f.downloads) return 'Nog niet bekeken';
  return `${f.views}× bekeken, ${f.downloads}× gedownload${f.lastViewedAt ? `, laatst ${shortDateTime(f.lastViewedAt)}` : ''}`;
};
