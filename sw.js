// Keeps the page usable without the host, and shows the notifications.
const CACHE = "pi-inbox-3", FILES = ["./", "app.js", "app.css", "manifest.webmanifest", "icon-180.png", "icon-192.png"];
self.addEventListener("install", (e) => { self.skipWaiting(); e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES))); });
self.addEventListener("activate", (e) => e.waitUntil(caches.keys()
  .then((keys) => Promise.all(keys.filter((k) => k.startsWith("pi-inbox-") && k !== CACHE).map((k) => caches.delete(k)))) // only its own: other pages share this origin
  .then(() => clients.claim())));
self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url), base = new URL(self.registration.scope).pathname;
  if (e.request.method !== "GET" || url.origin !== location.origin || !url.pathname.startsWith(base) || url.pathname.startsWith(base + "toeic/")) return;
  e.respondWith((async () => { // the network first, so that a fix arrives at once; the copy on the phone when it fails or takes over 3 s
    const c = await caches.open(CACHE), hit = await c.match(e.request, { ignoreSearch: true });
    try {
      const res = await fetch(e.request, { cache: "no-cache", signal: hit && AbortSignal.timeout?.(3000) });
      if (res.ok && !url.search) await c.put(e.request, res.clone());
      return res.ok ? res : hit ?? res;
    } catch (err) { if (hit) return hit; throw err; }
  })());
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
