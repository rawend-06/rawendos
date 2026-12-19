import fs from 'node:fs';
import path from 'node:path';
import Fastify, { type FastifyError } from 'fastify';
import cookie from '@fastify/cookie';
import multipart from '@fastify/multipart';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import websocket from '@fastify/websocket';
import fastifyStatic from '@fastify/static';
import type { ApiErrorBody } from '@rawendos/shared';
import { adminRoutes } from './admin/routes';
import { AppDomains, appRoutes } from './apps/routes';
import { DatabaseIndex, databaseRoutes } from './databases/routes';
import { printerRoutes } from './printer/routes';
import { PrinterService } from './printer/service';
import { shareRoutes } from './share/routes';
import { ShareStore } from './share/store';
import { ConfirmStore, confirmRoutes } from './auth/confirm';
import { passkeyRoutes } from './auth/passkeys';
import { registerAuthGuard } from './auth/plugin';
import { authRoutes } from './auth/routes';
import { AuthService } from './auth/service';
import { SetupCode } from './auth/setup-code';
import { loadConfig, type Config } from './config';
import { AppPasswords } from './dav/passwords';
import { davRoutes } from './dav/routes';
import { openDatabase } from './db/client';
import { HttpError } from './lib/http';
import { hostingRoutes } from './hosting/routes';
import { demoProbe, httpProbe, UptimeMonitor } from './hosting/monitor';
import { HostingService } from './hosting/service';
import { SiteStore } from './hosting/store';
import { layoutRoutes } from './layout/routes';
import { AgentClient } from './metrics/agent-client';
import { MetricsHub } from './metrics/hub';
import { metricsRoutes } from './metrics/routes';
import { networkRoutes } from './network/routes';
import { NetworkService } from './network/service';
import { NetworkStore } from './network/store';
import { notificationRoutes } from './notifications/routes';
import { personalRoutes } from './personal/routes';
import { PersonalService } from './personal/service';
import { PushService, type PushSender } from './notifications/push';
import { NotificationService } from './notifications/service';
import { userRoutes } from './users/routes';

export async function buildApp(overrides: Partial<Config> = {}, testing: { pushSender?: PushSender } = {}) {
  const config = loadConfig(overrides);
  const { db, sqlite } = openDatabase(config.dataDir);

  const app = Fastify({
    trustProxy: config.trustProxy,
    bodyLimit: 1024 * 1024,
    logger:
      config.env === 'test'
        ? false
        : {
            level: config.env === 'production' ? 'info' : 'debug',
            // Wachtwoorden en cookies komen nooit in de logs.
            redact: ['req.headers.cookie', 'req.headers.authorization'],
          },
  });

  app.addHook('onClose', async () => sqlite.close());

  await app.register(cookie);
  // Alleen gebruikt door /api/public/drop (de iPhone-opdracht stuurt een formulier).
  await app.register(multipart);
  await app.register(rateLimit, { global: false });
  await app.register(websocket, { options: { maxPayload: 1024 * 1024 } });
  await app.register(helmet, {
    contentSecurityPolicy: {
      useDefaults: false,
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'", "'unsafe-inline'"],
        imgSrc: ["'self'", 'data:', 'blob:'],
        // Kaartje bij een afspraak met een locatie.
        frameSrc: ["'self'", 'https://www.openstreetmap.org'],
        fontSrc: ["'self'", 'data:'],
        connectSrc: ["'self'"],
        workerSrc: ["'self'"],
        manifestSrc: ["'self'"],
        objectSrc: ["'none'"],
        baseUri: ["'self'"],
        formAction: ["'self'"],
        frameAncestors: ["'none'"],
      },
    },
    crossOriginEmbedderPolicy: false,
  });

  app.setErrorHandler((error: FastifyError, req, reply) => {
    if (error instanceof HttpError) {
      return reply.status(error.statusCode).send({ error: error.code, message: error.message } satisfies ApiErrorBody);
    }
    const status = error.statusCode ?? 500;
    if (status === 429) {
      return reply.status(429).send({ error: 'too_many_requests', message: 'Even rustig aan: te veel verzoeken. Probeer zo opnieuw.' });
    }
    if (status < 500) {
      return reply.status(status).send({ error: 'bad_request', message: 'Ongeldig verzoek.' });
    }
    req.log.error(error);
    return reply.status(500).send({ error: 'server_error', message: 'Er ging iets mis op de server.' });
  });

  const authService = new AuthService(db);
  registerAuthGuard(app, authService);
  authRoutes(app, { config, service: authService, setupCode: new SetupCode(config.dataDir) });
  const confirm = new ConfirmStore();
  confirmRoutes(app, { store: confirm, service: authService });
  passkeyRoutes(app, { config, service: authService, confirm, sqlite });

  userRoutes(app, authService, confirm);

  const push = new PushService(sqlite, config.publicUrl, testing.pushSender);
  const notifications = new NotificationService(sqlite, () => authService.adminIds(), push);
  const agent = config.agentUrl ? new AgentClient(config.agentUrl, config.agentToken) : null;
  const hub = agent ? new MetricsHub(agent, sqlite, notifications) : null;
  if (hub) {
    app.addHook('onReady', async () => hub.start());
    app.addHook('preClose', async () => hub.stop());
  }
  metricsRoutes(app, { hub, agent, notifications });
  notificationRoutes(app, notifications, push);
  layoutRoutes(app, sqlite);

  // Fase 2: websites, containers en bereikbaarheid.
  const isDemo = () => hub?.current().status.source === 'demo';
  const siteStore = new SiteStore(sqlite);
  const monitor = new UptimeMonitor(siteStore, notifications, () => (isDemo() ? { probe: demoProbe, demo: true } : { probe: httpProbe, demo: false }));
  const hosting = new HostingService(agent, siteStore, monitor, notifications, isDemo);
  hostingRoutes(app, { service: hosting, store: siteStore, monitor });

  // Fase 3: bestanden, terminal, onderhoud en voorkeuren.
  adminRoutes(app, { agent, confirm, sqlite });
  if (config.env !== 'test') {
    app.addHook('onReady', async () => monitor.start());
    app.addHook('preClose', async () => monitor.stop());
  }

  // Fase 5: thuisnetwerk, toestellen, firewall en energie.
  const network = new NetworkService(new NetworkStore(sqlite), agent, hub, notifications, config.timeZone);
  networkRoutes(app, { service: network, confirm, sites: siteStore, publicUrl: config.publicUrl });
  if (config.env !== 'test') {
    app.addHook('onReady', async () => network.start());
    app.addHook('preClose', async () => network.stop());
  }

  // Fase 4: persoonlijke hub (agenda, taken, notities, aftellen, uitgaven).
  const personal = new PersonalService(sqlite, notifications, config.timeZone);

  // Fase 7: agenda op je gsm of laptop (CalDAV).
  davRoutes(app, { agenda: personal.agenda, passwords: new AppPasswords(sqlite), timeZone: config.timeZone, origin: config.publicUrl });

  // Fase 6: delen, printer, databases en apps.
  const shares = new ShareStore(sqlite, config.shareDir, { maxFile: config.shareMaxFile, quota: config.shareQuota });
  shareRoutes(app, { store: shares, clips: personal.clips });
  const printer = new PrinterService(sqlite, agent, notifications);
  printerRoutes(app, { printer, shares, confirm });
  const databaseIndex = new DatabaseIndex(agent);
  databaseRoutes(app, { agent, confirm, index: databaseIndex });
  const appDomains = new AppDomains(sqlite);
  hosting.appWithDomain = (domain, except) => appDomains.owner(domain, except);
  appRoutes(app, { hosting, domains: appDomains, confirm, notifications });
  if (config.env !== 'test') {
    let sweep: NodeJS.Timeout;
    app.addHook('onReady', async () => {
      printer.start();
      // Alleen bij het starten en daarna één keer per dag; dan lopen er zelden uploads.
      void shares.sweep();
      sweep = setInterval(() => void shares.sweep(), 24 * 3600_000);
    });
    app.addHook('preClose', async () => {
      printer.stop();
      clearInterval(sweep);
    });
  }

  personalRoutes(app, { personal, sites: siteStore, network: network.store, shares, databases: databaseIndex });
  if (config.env !== 'test') {
    const admins = () => new Set(authService.adminIds());
    app.addHook('onReady', async () => personal.start((id) => admins().has(id)));
    app.addHook('preClose', async () => personal.stop());
  }

  app.get('/api/health', { config: { public: true } }, async () => ({ ok: true }));

  // In productie serveert de API ook de gebouwde frontend (één poort achter Caddy).
  if (config.webDist && fs.existsSync(config.webDist)) {
    await app.register(fastifyStatic, {
      root: config.webDist,
      wildcard: false,
      // Stuurt de .br- of .gz-versie uit scripts/compress-web.mjs als de browser die aankan.
      preCompressed: true,
      setHeaders(res, filePath) {
        const name = path.basename(filePath).replace(/\.(br|gz)$/, '');
        if (filePath.includes(`${path.sep}assets${path.sep}`)) {
          res.header('Cache-Control', 'public, max-age=31536000, immutable');
        } else if (name === 'sw.js' || name.endsWith('.html') || name.endsWith('.webmanifest')) {
          res.header('Cache-Control', 'no-cache');
        }
      },
    });
  }

  app.setNotFoundHandler((req, reply) => {
    if (req.url.startsWith('/api/') || !config.webDist || req.method !== 'GET') {
      return reply.status(404).send({ error: 'not_found', message: 'Niet gevonden.' } satisfies ApiErrorBody);
    }
    // Alle andere paden horen bij de app (client-side routing).
    return reply.header('Cache-Control', 'no-cache').sendFile('index.html');
  });

  return { app, config, db, sqlite, notifications, hub, siteStore, monitor, hosting, confirm, personal, network, shares, printer };
}
