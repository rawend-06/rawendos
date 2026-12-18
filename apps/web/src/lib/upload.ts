import { ApiError } from './api';

/** Upload met voortgang (fetch kan dat nog niet). Geeft het antwoord van de server terug. */
export function upload<T>(url: string, body: Blob, { type = 'application/octet-stream', onProgress, signal }: { type?: string; onProgress?: (fraction: number) => void; signal?: AbortSignal } = {}): Promise<T> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', url);
    xhr.setRequestHeader('Content-Type', type);
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress?.(e.loaded / e.total);
    xhr.onload = () => {
      let data: unknown = null;
      try {
        data = JSON.parse(xhr.responseText);
      } catch {
        /* geen json */
      }
      if (xhr.status >= 200 && xhr.status < 300) return resolve(data as T);
      const err = data as { error?: string; message?: string } | null;
      reject(new ApiError(xhr.status, err?.error ?? 'error', err?.message ?? `Upload mislukt (${xhr.status}).`));
    };
    xhr.onerror = () => reject(new ApiError(0, 'offline', 'De verbinding viel weg tijdens het uploaden.'));
    xhr.onabort = () => reject(new ApiError(0, 'cancelled', 'Geannuleerd.'));
    signal?.addEventListener('abort', () => xhr.abort());
    xhr.send(body);
  });
}
