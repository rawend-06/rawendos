import { HostingError } from './hosting/files';
import type { Handler, Route } from './hosting/routes';

interface Schema<T> {
  safeParse(value: unknown): { success: true; data: T } | { success: false; error: { issues: { message: string }[] } };
}

/** De agent controleert alles zelf opnieuw, ook al deed de API dat al. */
export function check<T>(schema: Schema<T>, value: unknown): T {
  const r = schema.safeParse(value);
  if (!r.success) throw new HostingError(r.error.issues[0]?.message ?? 'Ongeldige invoer.', 400, 'bad_request');
  return r.data;
}

/** Route met `:p` voor elk stukje dat mag verschillen. */
export const routeBuilder = (method: string, path: string, handler: Handler): Route => ({ method, pattern: new RegExp(`^${path.replaceAll(':p', '([^/]+)')}$`), handler });
