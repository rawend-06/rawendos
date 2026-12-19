/*
 * Pushmeldingen: de server stuurt ze via de dienst van de browser, ook als RawendOS dicht is.
 * Wordt ingeladen door de service worker (zie vite.config.ts).
 */
self.addEventListener('push', (event) => {
  let message = {};
  try {
    message = event.data.json();
  } catch {
    // Een leeg of onleesbaar bericht: toch iets tonen, anders trekt de browser de toestemming in.
  }
  event.waitUntil(
    Promise.all([
      self.registration.showNotification(message.title || 'RawendOS', {
        body: message.body || '',
        icon: '/icons/icon-192.png',
        badge: '/icons/icon-192.png',
        tag: message.tag,
        data: { url: message.url || '/meldingen' },
      }),
      // Het cijfertje op het app-icoon.
      self.navigator.setAppBadge && message.unread ? self.navigator.setAppBadge(message.unread).catch(() => {}) : undefined,
    ]),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = new URL(event.notification.data?.url || '/', self.location.origin);
  if (url.origin !== self.location.origin) return;
  event.waitUntil(
    (async () => {
      const open = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      for (const client of open) {
        try {
          await client.focus();
          // De app springt zelf naar de pagina, zonder opnieuw te laden.
          client.postMessage({ type: 'rawendos-open', path: url.pathname });
          return;
        } catch {
          // Dit venster kan niet naar voren: het volgende proberen.
        }
      }
      await self.clients.openWindow(url.href);
    })(),
  );
});
