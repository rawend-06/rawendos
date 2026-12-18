/*
 * Android: "Delen" in een andere app en dan RawendOS kiezen.
 * De browser stuurt een formulier naar /delen/ontvangen. Dat vangen we hier op (het gaat nooit zo
 * naar de server): we leggen het even in een cache en openen /delen, waar je kiest wat je ermee doet.
 */
self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'POST' || url.origin !== self.location.origin || url.pathname !== '/delen/ontvangen') return;
  event.respondWith(
    (async () => {
      try {
        const form = await event.request.formData();
        await caches.delete('rawendos-gedeeld');
        const cache = await caches.open('rawendos-gedeeld');
        const files = form.getAll('bestanden').filter((f) => typeof f !== 'string' && f.size > 0);
        await Promise.all(files.map((file, i) => cache.put(`/gedeeld/${i}`, new Response(file, { headers: { 'X-Name': encodeURIComponent(file.name || 'bestand'), 'Content-Type': file.type || 'application/octet-stream' } }))));
        const text = ['title', 'text', 'url']
          .map((k) => form.get(k))
          .filter((v, i, all) => typeof v === 'string' && v.trim() && all.indexOf(v) === i)
          .join('\n');
        if (text) await cache.put('/gedeeld/tekst', new Response(text));
      } catch {
        // Lukt het niet, dan opent gewoon de pagina Delen.
      }
      return Response.redirect('/delen?shared=1', 303);
    })(),
  );
});
