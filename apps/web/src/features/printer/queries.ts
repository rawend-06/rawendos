import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { isActiveJob, type KnownPrinter, type PreparedFile, type PrinterSetup, type PrinterStatus, type PrinterTest, type PrintJob, type PrintOptions } from '@rawendos/shared';
import { toast } from '@/components/ui/Toaster';
import { isCancelled, withConfirm } from '@/features/admin/confirm';
import { api, errorMessage } from '@/lib/api';
import { upload } from '@/lib/upload';

const onError = (e: unknown) => void (isCancelled(e) || toast.error(errorMessage(e)));

export const usePrinter = () => useQuery({ queryKey: ['printer', 'status'], queryFn: () => api.get<PrinterStatus>('/api/printer'), refetchInterval: 20_000, retry: 1 });

/** Loopt er een opdracht, dan kijken we vaker. */
export const usePrintJobs = () =>
  useQuery({ queryKey: ['printer', 'jobs'], queryFn: () => api.get<PrintJob[]>('/api/printer/jobs'), refetchInterval: (q) => (q.state.data?.some((j) => isActiveJob(j.state)) ? 2500 : 20_000), retry: 1 });

export const useKnownPrinters = (enabled: boolean) => useQuery({ queryKey: ['printer', 'known'], queryFn: () => api.get<KnownPrinter[]>('/api/printer/known'), enabled, retry: false });

export function usePrintActions() {
  const qc = useQueryClient();
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ['printer', 'jobs'] });
    void qc.invalidateQueries({ queryKey: ['printer', 'status'] });
  };
  return {
    print: useMutation({ mutationFn: (v: { fileId: string; options: PrintOptions }) => api.post<PrintJob>('/api/printer/jobs', v), onSuccess: refresh, onError }),
    testPage: useMutation({ mutationFn: () => api.post('/api/printer/testpage'), onSuccess: () => (refresh(), toast.success('De testpagina is onderweg.')), onError }),
    reprint: useMutation({ mutationFn: (id: string) => api.post(`/api/printer/jobs/${id}/reprint`), onSuccess: () => (refresh(), toast.success('Wordt opnieuw afgedrukt.')), onError }),
    cancel: useMutation({ mutationFn: (id: string) => api.delete(`/api/printer/jobs/${id}`), onSuccess: () => (refresh(), toast.info('Afdrukken geannuleerd.')), onError }),
    clear: useMutation({ mutationFn: () => api.delete('/api/printer/jobs'), onSuccess: refresh, onError }),
    setup: useMutation({ mutationFn: (s: PrinterSetup) => api.put<PrinterStatus>('/api/printer', s), onSuccess: (s) => (qc.setQueryData(['printer', 'status'], s), refresh()) }),
    test: useMutation({ mutationFn: (host: string) => api.post<PrinterTest>('/api/printer/test', { host }) }),
    restart: useMutation({
      mutationFn: () => withConfirm(() => api.post('/api/printer/restart'), 'Je herstart de printerdienst van de server.'),
      onSuccess: () => (refresh(), toast.success('De printerdienst is herstart.')),
      onError,
    }),
  };
}

/** iPhone-foto's (HEIC) zet de browser zelf om naar JPEG: de printer kent dat formaat niet. */
async function toPrintable(file: File): Promise<File> {
  if (!/\.hei[cf]$/i.test(file.name) && !/^image\/hei[cf]$/.test(file.type)) return file;
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    throw new Error('Deze browser kan HEIC-foto’s niet openen. Deel de foto vanaf je iPhone, of kies in de camera-instellingen “Meest compatibel”.');
  }
  const canvas = document.createElement('canvas');
  canvas.width = bitmap.width;
  canvas.height = bitmap.height;
  canvas.getContext('2d')!.drawImage(bitmap, 0, 0);
  const blob = await new Promise<Blob | null>((ok) => canvas.toBlob(ok, 'image/jpeg', 0.92));
  if (!blob) throw new Error('De foto kon niet omgezet worden.');
  return new File([blob], file.name.replace(/\.hei[cf]$/i, '') + '.jpg', { type: 'image/jpeg' });
}

export async function uploadPrintFile(file: File, onProgress: (f: number) => void): Promise<PreparedFile> {
  const ready = await toPrintable(file);
  return upload<PreparedFile>(`/api/printer/files?name=${encodeURIComponent(ready.name)}`, ready, { onProgress });
}

/** Een bestand dat al bij Delen staat. HEIC halen we eerst op om het hier om te zetten. */
export async function fromShare(id: string, heicName?: string): Promise<PreparedFile> {
  if (!heicName) return api.post<PreparedFile>(`/api/printer/files/from-share/${id}`);
  const res = await fetch(`/api/shares/${id}/file`);
  if (!res.ok) throw new Error('Het bestand kon niet opgehaald worden.');
  return uploadPrintFile(new File([await res.blob()], heicName, { type: 'image/heic' }), () => {});
}

/** Klaargezet maar toch niet nodig. Is het al afgedrukt, dan houdt de server het nog even bij. */
export const discard = (id: string) => void api.delete(`/api/printer/files/${id}`).catch(() => {});
