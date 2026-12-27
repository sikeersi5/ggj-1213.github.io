// Keeps the page usable without the host, and shows the notifications.
const CACHE = "pi-inbox-1", FILES = ["./", "app.js", "app.css", "manifest.webmanifest", "icon-180.png", "icon-192.png"];
self.addEventListener("install", (e) => { self.skipWaiting(); e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES))); });
self.addEventListener("activate", (e) => e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => clients.claim())));
self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== location.origin) return;
  const fresh = fetch(e.request, { cache: "no-cache" }).then(async (res) => { if (res.ok) await (await caches.open(CACHE)).put(e.request, res.clone()); return res; });
  e.respondWith(caches.match(e.request, { ignoreSearch: true }).then((hit) => hit ?? fresh)); // at once from the phone; a new version is used the next time
  e.waitUntil(fresh.catch(() => {}));
});
self.addEventListener("push", (e) => {
  let m = {}; try { m = e.data.json(); } catch {}
  e.waitUntil(Promise.all([
    self.registration.showNotification(m.title ?? "Pi Inbox", { body: m.body ?? "有新消息", icon: "icon-192.png", data: m.n }),
    self.navigator.setAppBadge?.().catch(() => {}),
    clients.matchAll({ type: "window" }).then((all) => all.forEach((c) => c.postMessage({ refresh: true }))),
  ]));
});
self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  const n = e.notification.data, url = new URL(n ? `./#/${n}` : "./", self.registration.scope).href;
  e.waitUntil(clients.matchAll({ type: "window", includeUncontrolled: true }).then(async ([c]) => {
    if (!c) return clients.openWindow(url);
    c.postMessage({ open: n }); // first, because focus() may be refused
    await c.focus();
  }));
});
