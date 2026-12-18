// 푸시 알림 수신용 서비스 워커
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));

self.addEventListener('push', e => {
  let p = {};
  try { p = e.data ? e.data.json() : {}; } catch (_) { p = { data: { body: e.data && e.data.text() } }; }
  const n = p.notification || {};
  const d = p.data || {};
  const title = d.title || n.title || 'AI·디지털헬스 브리프';
  const opts = {
    body: d.body || n.body || '새 소식이 올라왔어요.',
    icon: 'icon-192.png',
    badge: 'icon-192.png',
    data: { link: d.link || './' },
  };
  if (d.tag) opts.tag = d.tag;
  e.waitUntil(self.registration.showNotification(title, opts));
});

self.addEventListener('notificationclick', e => {
  e.notification.close();
  const url = new URL((e.notification.data && e.notification.data.link) || './', self.registration.scope).href;
  e.waitUntil((async () => {
    const all = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const c of all) {
      if (c.url.startsWith(self.registration.scope)) {
        try { await c.navigate(url); } catch (_) {}
        return c.focus();
      }
    }
    return self.clients.openWindow(url);
  })());
});
