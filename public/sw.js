/* JA TERANGA BUSINESS — service worker : coquille hors ligne, réseau d'abord pour les pages et l'API */
const VERSION = "jt-v13";
const COQUILLE = ["/app", "/style.css", "/manifest.webmanifest", "/icones/icone-192.png", "/icones/vide.png", "/hors-ligne.html"];
self.addEventListener("install", e => { e.waitUntil(caches.open(VERSION).then(c => c.addAll(COQUILLE)).then(() => self.skipWaiting())); });
self.addEventListener("activate", e => { e.waitUntil(caches.keys().then(k => Promise.all(k.filter(x => x !== VERSION).map(x => caches.delete(x)))).then(() => self.clients.claim())); });
self.addEventListener("fetch", e => {
  const r = e.request, u = new URL(r.url);
  if (r.method !== "GET" || u.origin !== location.origin || u.pathname.startsWith("/api/") || u.pathname.startsWith("/webhooks/")) return;
  if (u.pathname.startsWith("/u/") || u.pathname.startsWith("/icones/")) {
    e.respondWith(caches.match(r).then(m => m || fetch(r).then(res => { if (res.ok) { const c = res.clone(); caches.open(VERSION).then(x => x.put(r, c)); } return res; })));
    return;
  }
  e.respondWith(fetch(r).then(res => { if (res.ok && (r.mode === "navigate" || u.pathname === "/style.css")) { const c = res.clone(); caches.open(VERSION).then(x => x.put(r, c)); } return res; })
    .catch(() => caches.match(r).then(m => m || (r.mode === "navigate" ? caches.match("/hors-ligne.html") : Response.error()))));
});
