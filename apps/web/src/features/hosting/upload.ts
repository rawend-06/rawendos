import { zip, type Zippable } from 'fflate';
import type { Job } from '@rawendos/shared';
import { ApiError } from '@/lib/api';

/** Wat we nooit meesturen: die worden op de server zelf opnieuw gemaakt of horen er niet. */
const SKIP = new Set(['node_modules', '.git', '.DS_Store', 'Thumbs.db', '__MACOSX', '.next', '.cache']);

export interface PickedFile {
  path: string;
  file: File;
}

export const fromInput = (files: FileList | File[]): PickedFile[] =>
  Array.from(files).map((file) => ({ path: (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name, file }));

/** Leest een gesleepte map (of losse bestanden) uit, met alle submappen. */
export async function fromDrop(items: DataTransferItemList): Promise<PickedFile[]> {
  const out: PickedFile[] = [];
  const walk = async (entry: FileSystemEntry, prefix: string): Promise<void> => {
    if (SKIP.has(entry.name)) return;
    if (entry.isFile) {
      const file = await new Promise<File>((ok, fail) => (entry as FileSystemFileEntry).file(ok, fail));
      out.push({ path: `${prefix}${entry.name}`, file });
    } else if (entry.isDirectory) {
      const reader = (entry as FileSystemDirectoryEntry).createReader();
      // readEntries geeft ze in stukjes: blijven lezen tot er niets meer komt.
      for (;;) {
        const batch = await new Promise<FileSystemEntry[]>((ok, fail) => reader.readEntries(ok, fail));
        if (!batch.length) break;
        for (const child of batch) await walk(child, `${prefix}${entry.name}/`);
      }
    }
  };
  const entries = Array.from(items)
    .map((i) => i.webkitGetAsEntry?.())
    .filter((e): e is FileSystemEntry => !!e);
  for (const entry of entries) await walk(entry, '');
  return out;
}

const skipped = (path: string) => path.split('/').some((p) => SKIP.has(p));

/** Eén .zip wordt zo doorgestuurd; al het andere wordt in de browser ingepakt. */
export async function toZip(files: PickedFile[], onProgress?: (text: string) => void): Promise<Blob> {
  if (files.length === 1 && /\.zip$/i.test(files[0]!.file.name)) return files[0]!.file;
  const kept = files.filter((f) => !skipped(f.path));
  if (!kept.length) throw new Error('Er zijn geen bestanden om te uploaden.');
  const tree: Zippable = {};
  let done = 0;
  for (const f of kept) {
    tree[f.path] = [new Uint8Array(await f.file.arrayBuffer()), { level: /\.(png|jpe?g|gif|webp|avif|mp4|webm|woff2?|zip|gz)$/i.test(f.path) ? 0 : 6 }];
    if (++done % 50 === 0) onProgress?.(`Bestanden lezen… ${done}/${kept.length}`);
  }
  onProgress?.('Inpakken…');
  const data = await new Promise<Uint8Array>((ok, fail) => zip(tree, (err, out) => (err ? fail(err) : ok(out))));
  return new Blob([data as BlobPart], { type: 'application/zip' });
}

export const summarize = (files: PickedFile[]) => {
  const kept = files.filter((f) => !skipped(f.path));
  return { count: kept.length, size: kept.reduce((s, f) => s + f.file.size, 0), skipped: files.length - kept.length };
};

/** Upload met voortgang (fetch kan dat nog niet). */
export function uploadZip(name: string, blob: Blob, onProgress: (fraction: number) => void): Promise<Job> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', `/api/sites/${encodeURIComponent(name)}/deploy`);
    xhr.setRequestHeader('Content-Type', 'application/zip');
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress(e.loaded / e.total);
    xhr.onload = () => {
      let data: { message?: string; error?: string } | Job | null = null;
      try {
        data = JSON.parse(xhr.responseText);
      } catch {
        /* geen json */
      }
      if (xhr.status >= 200 && xhr.status < 300) resolve(data as Job);
      else reject(new ApiError(xhr.status, (data as { error?: string })?.error ?? 'error', (data as { message?: string })?.message ?? `Upload mislukt (${xhr.status}).`));
    };
    xhr.onerror = () => reject(new ApiError(0, 'offline', 'De verbinding viel weg tijdens het uploaden.'));
    xhr.send(blob);
  });
}
