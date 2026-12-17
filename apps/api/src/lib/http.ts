import type { z } from 'zod';

/** Fout met een HTTP-status en een Nederlandse melding die de gebruiker mag zien. */
export class HttpError extends Error {
  constructor(
    public readonly statusCode: number,
    public readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

export const badRequest = (message: string, code = 'bad_request') => new HttpError(400, code, message);
export const unauthorized = (message = 'Je bent niet ingelogd.') => new HttpError(401, 'unauthorized', message);
export const forbidden = (message = 'Dit mag niet.') => new HttpError(403, 'forbidden', message);
export const notFound = (message = 'Niet gevonden.') => new HttpError(404, 'not_found', message);
export const conflict = (message: string) => new HttpError(409, 'conflict', message);
export const tooMany = (message: string) => new HttpError(429, 'too_many_requests', message);

/** Valideer invoer met een Zod-schema; geeft de eerste fout als duidelijke melding terug. */
export function parse<S extends z.ZodType>(schema: S, input: unknown): z.output<S> {
  const result = schema.safeParse(input ?? {});
  if (!result.success) {
    const issue = result.error.issues[0];
    throw badRequest(issue?.message ?? 'Ongeldige invoer.', 'validation');
  }
  return result.data;
}
