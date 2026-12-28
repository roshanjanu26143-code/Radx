/* Serves the bus device (/bus-device) and the parent portal (/parent/, and /parent-transport for apps installed earlier), each registered with its own scope.
   Pages: network first, the last copy when offline. Built files have a hash in their name and never change: cache first.
   Answers of the transport service are never stored here. */
const CACHE = 'radx-transport-2', scope = new URL(self.registration.scope).pathname;
const isPage = r => r.ok && (r.headers.get('content-type') || '').includes('text/html');
self.addEventListener('install', e => { self.skipWaiting(); e.waitUntil(caches.open(CACHE).then(async c => {
  const r = await fetch(scope, { cache: 'no-store' }); if (!isPage(r)) return;
  await c.put(scope, r.clone());
  const files = [...(await r.text()).matchAll(/(?:src|href)="(\/(?:assets|transport)\/[^"]+)"/g)].map(m => m[1]);
  await Promise.all(files.map(f => c.add(f).catch(() => undefined)));
}).catch(() => undefined)); });
self.addEventListener('activate', e => e.waitUntil((async () => {
  for (const k of await caches.keys()) if (k.startsWith('radx-transport-') && k !== CACHE) await caches.delete(k);
  await self.clients.claim();
})()));
self.addEventListener('fetch', e => {
  const r = e.request, u = new URL(r.url);
  if (r.method !== 'GET' || u.origin !== self.location.origin) return;
  if (r.mode === 'navigate') {
    e.respondWith((async () => {
      const c = await caches.open(CACHE);
      try { const a = await fetch(r); if (isPage(a)) await c.put(scope, a.clone()); return a; }
      catch (err) { const old = await c.match(scope); if (old) return old; throw err; }
    })());
  } else if (u.pathname.startsWith('/assets/') || u.pathname.startsWith('/transport/')) {
    e.respondWith((async () => {
      const c = await caches.open(CACHE), old = await c.match(r); if (old) return old;
      const a = await fetch(r);
      // a missing file is answered with the portal's page; that must not be kept in its place
      if (a.ok && !isPage(a)) { await c.put(r, a.clone()); const keys = (await c.keys()).filter(k => new URL(k.url).pathname.startsWith('/assets/')); if (keys.length > 120) await Promise.all(keys.slice(0, keys.length - 100).map(k => c.delete(k))); }
      return a;
    })());
  }
});
self.addEventListener('push', e => {
  let p = {}; try { p = e.data ? e.data.json() : {}; } catch (_) {}
  // an open portal asks at once what is new, so that its voice does not wait for the next round
  const said = clients.matchAll({ type: 'window', includeUncontrolled: true }).then(all => all.forEach(c => c.postMessage({ said: true }))).catch(() => undefined);
  e.waitUntil(Promise.all([said, self.registration.showNotification(p.title || 'Parent Portal (-by Radx)', { body: p.body || '', icon: '/transport/portal-192.png', badge: '/transport/badge.png', tag: p.tag, renotify: !!p.tag, data: { url: p.url || '/parent/' } })]));
});
self.addEventListener('notificationclick', e => {
  e.notification.close();
  const target = new URL(e.notification.data?.url || '/parent/', self.location.origin);
  e.waitUntil((async () => {
    const all = await clients.matchAll({ type: 'window', includeUncontrolled: true }), own = p => p === target.pathname || p === '/parent-transport', open = all.find(c => own(new URL(c.url).pathname));
    if (!open) return clients.openWindow(scope === '/parent-transport' ? scope + target.hash : target.href);
    open.postMessage({ go: target.hash || '#home' }); return open.focus();
  })());
});
