// Service worker. Two jobs:
//   1. Exist, so Chrome considers the app installable (manifest + SW).
//   2. Show review pop-ups for new bank payments and handle their taps
//      (server side: lib/push/send.ts; button endpoint: app/api/push/review).
self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});
// No fetch handler on purpose. Adding one (even passthrough) reduces
// performance and adds bugs we don't need to debug yet.

self.addEventListener('push', (event) => {
  let data;
  try {
    data = event.data ? event.data.json() : null;
  } catch {
    data = null;
  }
  if (!data || !data.title) return;

  const options = {
    body: data.body || '',
    tag: data.tag,
    icon: '/icon-192.png',
    data,
    actions: Array.isArray(data.actions)
      ? data.actions.map((a) => ({ action: a.id, title: a.title }))
      : [],
  };
  event.waitUntil(self.registration.showNotification(data.title, options));
});

async function openApp(url) {
  const target = new URL(url || '/budget', self.location.origin).href;
  const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  for (const w of windows) {
    if ('navigate' in w) {
      await w.focus();
      return w.navigate(target);
    }
  }
  return self.clients.openWindow(target);
}

async function fileFromButton(data, categoryId) {
  try {
    const res = await fetch('/api/push/review', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: data.token, categoryId }),
    });
    if (res.ok) return;
  } catch {
    // fall through to opening the app
  }
  // Didn't save (offline, expired, already changed): open it so nothing is lost.
  await openApp(data.url);
}

self.addEventListener('notificationclick', (event) => {
  const data = event.notification.data || {};
  event.notification.close();

  if (event.action && data.kind === 'review' && data.token) {
    event.waitUntil(fileFromButton(data, event.action));
    return;
  }
  event.waitUntil(openApp(data.url));
});
