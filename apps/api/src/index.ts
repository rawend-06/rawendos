import { buildApp } from './app';

const { app, config } = await buildApp();

try {
  await app.listen({ host: config.host, port: config.port });
} catch (error) {
  app.log.error(error);
  process.exit(1);
}

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    app.log.info(`${signal} ontvangen, RawendOS stopt`);
    app.close().then(() => process.exit(0));
  });
}
