import { createHash } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { appPasswordSchema, type AppPasswordList, type Calendar, type ColorName } from '@rawendos/shared';
import { LoginLimiter } from '../auth/limiter';
import { HttpError, parse } from '../lib/http';
import type { AgendaStore, DavObject } from '../personal/agenda';
import { parseIcs, toIcs } from '../personal/ics';
import type { AppPasswords } from './passwords';
import { child, escapeXml, parseXml, type XmlNode } from './xml';

/**
 * CalDAV: je agenda's in de gewone agenda-app van je iPhone, Android (via DAVx⁵) of laptop, in twee
 * richtingen. Aanmelden gaat met je gebruikersnaam en een app-wachtwoord.
 *
 *   /dav/                          jij (de "principal")
 *   /dav/agendas/                  al je agenda's
 *   /dav/agendas/<id>/             één agenda
 *   /dav/agendas/<id>/<naam>.ics   één afspraak of reeks
 */
const DAV = 'DAV:';
const CAL = 'urn:ietf:params:xml:ns:caldav';
const CS = 'http://calendarserver.org/ns/';
const APPLE = 'http://apple.com/ns/ical/';
const NS = `xmlns:d="${DAV}" xmlns:c="${CAL}" xmlns:cs="${CS}" xmlns:a="${APPLE}"`;
const PREFIX: Record<string, string> = { [DAV]: 'd', [CAL]: 'c', [CS]: 'cs', [APPLE]: 'a' };

/** Dezelfde kleuren als in de app (features/personal/colors.ts). */
const HEX: Record<ColorName, string> = {
  blue: '#3B82F6',
  cyan: '#06B6D4',
  teal: '#14B8A6',
  green: '#22C55E',
  lime: '#84CC16',
  amber: '#F59E0B',
  orange: '#F97316',
  red: '#EF4444',
  pink: '#EC4899',
  violet: '#8B5CF6',
  slate: '#64748B',
};

const ALLOW = 'OPTIONS, GET, HEAD, PUT, DELETE, PROPFIND, PROPPATCH, REPORT';
const ROOT = '/dav/';
const HOME = '/dav/agendas/';
const calHref = (id: number) => `${HOME}${id}/`;
const objHref = (id: number, name: string) => `${calHref(id)}${encodeURIComponent(name)}`;

type DavUser = { id: number; displayName: string };

/** "{ns}naam" → inhoud (al veilige XML). Een functie wordt pas uitgerekend als ernaar gevraagd wordt. */
type Props = Record<string, string | (() => string)>;

const tag = (name: string, content: string) => {
  const m = /^\{(.*)\}(.+)$/.exec(name);
  if (!m) return '';
  const local = escapeXml(m[2]!);
  const prefix = PREFIX[m[1]!];
  if (!prefix) return `<x:${local} xmlns:x="${escapeXml(m[1]!)}"/>`;
  return content ? `<${prefix}:${local}>${content}</${prefix}:${local}>` : `<${prefix}:${local}/>`;
};
const href = (path: string) => `<d:href>${escapeXml(path)}</d:href>`;
const propstat = (props: string[], status: string) => `<d:propstat><d:prop>${props.join('')}</d:prop><d:status>HTTP/1.1 ${status}</d:status></d:propstat>`;

/** Zonder `wanted` (allprop) sturen we alles behalve de volledige afspraak. */
function response(path: string, props: Props, wanted: string[] | null) {
  const found: string[] = [];
  const missing: string[] = [];
  for (const name of wanted ?? Object.keys(props).filter((n) => n !== `{${CAL}}calendar-data`)) {
    const value = props[name];
    if (value === undefined) missing.push(tag(name, ''));
    else found.push(tag(name, typeof value === 'function' ? value() : value));
  }
  const stats = [found.length || !missing.length ? propstat(found, '200 OK') : '', missing.length ? propstat(missing, '404 Not Found') : ''];
  return `<d:response>${href(path)}${stats.join('')}</d:response>`;
}

const gone = (path: string) => `<d:response>${href(path)}<d:status>HTTP/1.1 404 Not Found</d:status></d:response>`;
const xml = (reply: FastifyReply, status: number, body: string) => reply.status(status).type('application/xml; charset=utf-8').send(`<?xml version="1.0" encoding="utf-8"?>\n${body}`);
const multistatus = (reply: FastifyReply, responses: string[]) => xml(reply, 207, `<d:multistatus ${NS}>${responses.join('')}</d:multistatus>`);
/** Een weigering met de CalDAV-reden erbij, zodat de agenda-app weet waarom. */
const refuse = (reply: FastifyReply, reason = '') => xml(reply, 403, `<d:error ${NS}>${reason}</d:error>`);
const missing = (reply: FastifyReply) => reply.status(404).type('text/plain; charset=utf-8').send('Niet gevonden.');

const propNames = (root: XmlNode | null | undefined) => child(root, `{${DAV}}prop`)?.children.map((c) => c.name) ?? null;

/** 20270104T180000Z → 2027-01-04; de speling voor tijdzones zit in AgendaStore.touches. */
const rangeDay = (v: string | undefined) => (v && /^\d{8}/.test(v) ? `${v.slice(0, 4)}-${v.slice(4, 6)}-${v.slice(6, 8)}` : null);

export function davRoutes(app: FastifyInstance, deps: { agenda: AgendaStore; passwords: AppPasswords; timeZone: string; origin: string }) {
  const { agenda, passwords, timeZone } = deps;

  // ---------------------------------------------------------------- app-wachtwoorden (in RawendOS zelf)

  const idParams = z.object({ id: z.coerce.number().int().positive() });
  app.get('/api/app-passwords', async (req): Promise<AppPasswordList> => ({ origin: deps.origin, items: passwords.list(req.auth!.user.id) }));
  app.post('/api/app-passwords', async (req) => passwords.create(req.auth!.user.id, parse(appPasswordSchema, req.body).name));
  app.delete('/api/app-passwords/:id', async (req) => {
    passwords.remove(req.auth!.user.id, parse(idParams, req.params).id);
    return { ok: true };
  });

  // ---------------------------------------------------------------- CalDAV

  for (const method of ['PROPFIND', 'PROPPATCH', 'REPORT', 'MKCALENDAR', 'MKCOL']) app.addHttpMethod(method, { hasBody: true });
  const limiter = new LoginLimiter(15);

  const login = (req: FastifyRequest, reply: FastifyReply): DavUser | null => {
    const basic = /^Basic\s+([A-Za-z0-9+/=]+)$/i.exec(req.headers.authorization ?? '')?.[1];
    if (basic) {
      const seconds = limiter.lockedFor(req.ip);
      if (seconds > 0) {
        void reply.status(429).header('Retry-After', String(seconds)).send('Te veel foute pogingen.');
        return null;
      }
      const text = Buffer.from(basic, 'base64').toString('utf8');
      const colon = text.indexOf(':');
      const user = colon > 0 ? passwords.check(text.slice(0, colon).trim(), text.slice(colon + 1)) : null;
      if (user) {
        limiter.succeed(req.ip);
        return user;
      }
      limiter.fail(req.ip);
    }
    void reply
      .status(401)
      .header('WWW-Authenticate', 'Basic realm="RawendOS agenda", charset="UTF-8"')
      .type('text/plain; charset=utf-8')
      .send('Meld je aan met je gebruikersnaam en een app-wachtwoord.');
    return null;
  };

  // ---------------------------------------------------------------- eigenschappen

  const readOnly = '<d:privilege><d:read/></d:privilege>';

  const principal = (user: DavUser): Props => ({
    [`{${DAV}}resourcetype`]: '<d:collection/><d:principal/>',
    [`{${DAV}}displayname`]: escapeXml(user.displayName),
    [`{${DAV}}current-user-principal`]: href(ROOT),
    [`{${DAV}}principal-URL`]: href(ROOT),
    [`{${DAV}}owner`]: href(ROOT),
    [`{${DAV}}principal-collection-set`]: href(ROOT),
    [`{${DAV}}current-user-privilege-set`]: readOnly,
    [`{${CAL}}calendar-home-set`]: href(HOME),
    [`{${CAL}}calendar-user-address-set`]: href(ROOT),
  });

  const home = (user: DavUser): Props => ({
    [`{${DAV}}resourcetype`]: '<d:collection/>',
    [`{${DAV}}displayname`]: `Agenda’s van ${escapeXml(user.displayName)}`,
    [`{${DAV}}current-user-principal`]: href(ROOT),
    [`{${DAV}}owner`]: href(ROOT),
    [`{${DAV}}current-user-privilege-set`]: readOnly,
  });

  /** Verandert zodra er iets in de agenda verandert; zo weet een gsm of er iets op te halen valt. */
  const ctag = (cal: Calendar, objects: Map<string, DavObject>) => {
    const hash = createHash('sha256').update(`${cal.name}|${cal.color}`);
    for (const o of objects.values()) hash.update(`|${o.name}${o.etag}`);
    return hash.digest('hex').slice(0, 32);
  };

  const collection = (cal: Calendar, objects: () => Map<string, DavObject>): Props => ({
    [`{${DAV}}resourcetype`]: '<d:collection/><c:calendar/>',
    [`{${DAV}}displayname`]: escapeXml(cal.name),
    [`{${DAV}}current-user-principal`]: href(ROOT),
    [`{${DAV}}owner`]: href(ROOT),
    [`{${DAV}}current-user-privilege-set`]: cal.kind === 'local' ? ['read', 'write', 'write-content', 'bind', 'unbind'].map((p) => `<d:privilege><d:${p}/></d:privilege>`).join('') : readOnly,
    [`{${DAV}}supported-report-set`]: ['calendar-multiget', 'calendar-query'].map((r) => `<d:supported-report><d:report><c:${r}/></d:report></d:supported-report>`).join(''),
    [`{${CAL}}supported-calendar-component-set`]: '<c:comp name="VEVENT"/>',
    [`{${CAL}}supported-calendar-data`]: '<c:calendar-data content-type="text/calendar" version="2.0"/>',
    [`{${CS}}getctag`]: () => ctag(cal, objects()),
    [`{${APPLE}}calendar-color`]: `${HEX[cal.color]}FF`,
  });

  const ics = (cal: Calendar, rows: DavObject['rows']) => toIcs(cal.name, rows, timeZone, { plain: true });

  const file = (cal: Calendar, o: DavObject): Props => ({
    [`{${DAV}}resourcetype`]: '',
    [`{${DAV}}getetag`]: escapeXml(o.etag),
    [`{${DAV}}getcontenttype`]: 'text/calendar; charset=utf-8; component=VEVENT',
    [`{${CAL}}calendar-data`]: () => escapeXml(ics(cal, o.rows)),
  });

  // ---------------------------------------------------------------- verzoeken

  /** Naam en kleur pas je in RawendOS aan; de app krijgt netjes te horen dat dat hier niet kan. */
  const proppatch = (reply: FastifyReply, path: string, body: string) => {
    const names = (parseXml(body)?.children ?? []).flatMap((c) => propNames(c) ?? []);
    return multistatus(reply, [`<d:response>${href(path)}${propstat(names.map((n) => tag(n, '')), '403 Forbidden')}</d:response>`]);
  };

  const report = (reply: FastifyReply, cal: Calendar, objects: Map<string, DavObject>, root: XmlNode | null) => {
    const wanted = propNames(root) ?? [`{${DAV}}getetag`];
    const answer = (o: DavObject) => response(objHref(cal.id, o.name), file(cal, o), wanted);

    if (root?.name === `{${CAL}}calendar-multiget`) {
      const paths = root.children.filter((c) => c.name === `{${DAV}}href`).map((c) => c.text.trim());
      return multistatus(
        reply,
        paths.slice(0, 5000).map((path) => {
          let name = '';
          try {
            name = decodeURIComponent(path.split('/').pop() ?? '');
          } catch {
            /* onleesbaar adres: bestaat niet */
          }
          const o = objects.get(name);
          return o ? answer(o) : gone(path);
        }),
      );
    }
    if (root?.name === `{${CAL}}calendar-query`) {
      const inner = child(child(child(root, `{${CAL}}filter`), `{${CAL}}comp-filter`), `{${CAL}}comp-filter`);
      // Taken (VTODO) zitten hier niet in.
      if (inner && inner.attrs.name?.toUpperCase() !== 'VEVENT') return multistatus(reply, []);
      const range = child(inner, `{${CAL}}time-range`)?.attrs;
      const from = rangeDay(range?.start);
      const to = rangeDay(range?.end);
      return multistatus(reply, [...objects.values()].filter((o) => (!from && !to) || agenda.touches(o.rows, from, to)).map(answer));
    }
    return refuse(reply, '<d:supported-report/>');
  };

  const put = (reply: FastifyReply, user: DavUser, cal: Calendar, objects: Map<string, DavObject>, name: string, body: string) => {
    const object = objects.get(name);
    let events;
    try {
      events = parseIcs(body, timeZone);
    } catch {
      return refuse(reply, '<c:valid-calendar-data/>');
    }
    const master = events.find((e) => !e.recurrenceId);
    if (!master || name.length > 255 || events.some((e) => e.uid !== master.uid)) return refuse(reply, '<c:valid-calendar-object-resource/>');
    // Liever weigeren dan een herhaling stilletjes kwijtspelen.
    if (master.lostRule) return refuse(reply, '<c:supported-calendar-data/>');
    if (object ? object.uid !== master.uid : [...objects.values()].some((o) => o.uid === master.uid)) return refuse(reply, '<c:no-uid-conflict/>');
    try {
      agenda.davPut(user.id, cal.id, name, events, object);
    } catch (error) {
      if (error instanceof HttpError) return refuse(reply, '<c:valid-calendar-data/>');
      throw error;
    }
    // Bewust geen ETag: wij schrijven de afspraak anders op, dus moet de app ze opnieuw lezen.
    return reply.status(object ? 204 : 201).send();
  };

  const handler = async (req: FastifyRequest, reply: FastifyReply) => {
    reply.header('DAV', '1, 3, calendar-access').header('Cache-Control', 'no-store');
    if (req.method === 'OPTIONS') return reply.header('Allow', ALLOW).status(200).send();
    const user = login(req, reply);
    if (!user) return reply;

    let parts: string[];
    try {
      parts = req.url.split('?')[0]!.split('/').filter(Boolean).slice(1).map(decodeURIComponent);
    } catch {
      return missing(reply);
    }
    const body = typeof req.body === 'string' ? req.body : '';
    const deep = req.headers.depth === '1' || req.headers.depth === 'infinity';
    const reading = req.method === 'GET' || req.method === 'HEAD';

    // Jijzelf en de lijst met agenda's.
    if (parts.length === 0 || (parts.length === 1 && parts[0] === 'agendas')) {
      const root = parts.length === 0;
      if (reading) return reply.type('text/plain; charset=utf-8').send('Dit adres is voor je agenda-app. Zie RawendOS › Instellingen › Gsm koppelen.');
      if (req.method === 'PROPPATCH') return proppatch(reply, root ? ROOT : HOME, body);
      if (req.method === 'REPORT') return multistatus(reply, []);
      if (req.method !== 'PROPFIND') return refuse(reply);
      const wanted = propNames(parseXml(body));
      const out = [root ? response(ROOT, principal(user), wanted) : response(HOME, home(user), wanted)];
      if (deep && root) out.push(response(HOME, home(user), wanted));
      if (deep && !root) for (const c of agenda.calendars(user.id)) out.push(response(calHref(c.id), collection(c, () => agenda.davObjects(c.id)), wanted));
      return multistatus(reply, out);
    }

    const cal = parts[0] === 'agendas' && parts.length <= 3 ? agenda.calendars(user.id).find((c) => String(c.id) === parts[1]) : undefined;
    // Een nieuwe agenda maak je in RawendOS zelf.
    if (!cal) return req.method === 'MKCALENDAR' || req.method === 'MKCOL' ? refuse(reply) : missing(reply);
    const objects = agenda.davObjects(cal.id);

    if (parts.length === 2) {
      const path = calHref(cal.id);
      if (reading) return reply.type('text/calendar; charset=utf-8').send(ics(cal, [...objects.values()].flatMap((o) => o.rows)));
      if (req.method === 'PROPPATCH') return proppatch(reply, path, body);
      if (req.method === 'REPORT') return report(reply, cal, objects, parseXml(body));
      if (req.method !== 'PROPFIND') return refuse(reply);
      const wanted = propNames(parseXml(body));
      const out = [response(path, collection(cal, () => objects), wanted)];
      if (deep) for (const o of objects.values()) out.push(response(objHref(cal.id, o.name), file(cal, o), wanted));
      return multistatus(reply, out);
    }

    // Eén afspraak.
    const name = parts[2]!;
    const object = objects.get(name);
    if (reading) return object ? reply.header('ETag', object.etag).type('text/calendar; charset=utf-8').send(ics(cal, object.rows)) : missing(reply);
    if (req.method === 'PROPFIND') return object ? multistatus(reply, [response(objHref(cal.id, name), file(cal, object), propNames(parseXml(body)))]) : missing(reply);
    if (req.method !== 'PUT' && req.method !== 'DELETE') return refuse(reply);
    if (cal.kind !== 'local') return refuse(reply, '<d:need-privileges/>');

    // Intussen elders aangepast? Dan haalt de app eerst de nieuwste versie op.
    const match = req.headers['if-match'];
    const none = req.headers['if-none-match'];
    if (match && (!object || (match !== '*' && !match.includes(object.etag)))) return reply.status(412).send();
    if (none && object && (none === '*' || none.includes(object.etag))) return reply.status(412).send();

    if (req.method === 'PUT') return put(reply, user, cal, objects, name, body);
    if (!object) return missing(reply);
    agenda.davDelete(user.id, cal.id, object);
    return reply.status(204).send();
  };

  void app.register(async (dav) => {
    dav.removeAllContentTypeParsers();
    dav.addContentTypeParser('*', { parseAs: 'string', bodyLimit: 2 * 1024 * 1024 }, (_req, body, done) => done(null, body));
    // HEAD hoort bij GET; dat regelt Fastify zelf.
    const method = ['OPTIONS', 'GET', 'PUT', 'DELETE', 'PROPFIND', 'PROPPATCH', 'REPORT', 'MKCALENDAR', 'MKCOL'];
    dav.route({ method, url: '/dav', handler });
    dav.route({ method, url: '/dav/*', handler });
    // Een iPhone begint op /.well-known/caldav, sommige apps op het hoofdadres.
    dav.route({ method: ['GET', 'OPTIONS', 'PROPFIND'], url: '/.well-known/caldav', handler: async (_req, reply) => reply.redirect(ROOT, 301) });
    dav.route({ method: 'PROPFIND', url: '/', handler: async (_req, reply) => reply.redirect(ROOT, 301) });
  });
}
