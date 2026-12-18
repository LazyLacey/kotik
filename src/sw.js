// Версия сборки и хэши файлов подставляет build.py.
const V = "__VERSION__";
const FILES = __FILES__; // { "имя": "хэш" }
const C = "kotik-files";
const key = n => n + "?h=" + FILES[n];
const nameOf = u => { const p = new URL(u).pathname.replace(/^.*\//, ""); return p === "" ? "index.html" : p; };
// Установка: качаем только файлы, у которых поменялся хэш.
self.addEventListener("install", e => {
  e.waitUntil(caches.open(C).then(async c => {
    const have = new Set((await c.keys()).map(r => new URL(r.url).pathname.replace(/^.*\//, "") + new URL(r.url).search));
    const need = Object.keys(FILES).filter(n => !have.has(key(n)));
    for (let i = 0; i < need.length; i += 12) await Promise.all(need.slice(i, i + 12).map(async n => {
      const res = await fetch(new Request(n === "index.html" ? "./" : n, { cache: "reload" }));
      if (res.ok) await c.put(new Request(key(n)), res);
    }));
  }));
});
// Активация: чистим старые версии файлов и старые кэши.
self.addEventListener("activate", e => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k !== C) await caches.delete(k);
    const c = await caches.open(C), keep = new Set(Object.keys(FILES).map(key));
    for (const r of await c.keys()) { const u = new URL(r.url); if (!keep.has(u.pathname.replace(/^.*\//, "") + u.search)) await c.delete(r); }
    await self.clients.claim();
  })());
});
self.addEventListener("message", e => { if (e.data === "skip") self.skipWaiting(); });
self.addEventListener("fetch", e => {
  const r = e.request, u = new URL(r.url);
  if (r.method !== "GET" || u.origin !== location.origin) return;
  const n = r.mode === "navigate" ? "index.html" : nameOf(r.url);
  if (n === "version.json" || !FILES[n]) return; // версию и незнакомое — всегда из сети
  e.respondWith(caches.open(C).then(c => c.match(key(n))).then(hit => hit || fetch(r)));
});
