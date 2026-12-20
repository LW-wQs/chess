// Service worker : l'appli fonctionne hors ligne.
// Tous les fichiers viennent du MÊME cache versionné (jamais un mélange ancien/nouveau).
// À chaque mise à jour, on change le numéro de version ci-dessous : le nouveau cache se remplit
// en entier en arrière-plan, puis l'appli bascule d'un coup et se recharge toute seule.
const CACHE = "echecs-v31";
const FILES = [
  "./", "index.html", "style.css", "app.js", "manifest.webmanifest",
  "js/backend.js", "js/book.js", "js/humanbook.js", "js/engine.js", "js/rules.js", "js/store.js",
  "lib/chess.js", "lib/stockfish-19-lite-single.js", "lib/stockfish-19-lite-single.wasm",
  "data/puzzles.json", "icons/icon-192.png", "icons/icon-512.png", "icons/apple-touch-icon.png",
];

self.addEventListener("install", (e) => {
  e.waitUntil(
    caches.open(CACHE)
      .then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: "reload" }))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys()
      .then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET" || new URL(req.url).origin !== location.origin) return;
  e.respondWith(
    caches.open(CACHE).then(async (cache) => {
      const hit = await cache.match(req, { ignoreSearch: true });
      if (hit) return hit;
      try {
        const res = await fetch(req);
        if (res.ok && req.url.includes("humanbook.json")) cache.put(req, res.clone());   // livre « humain » : gardé pour le hors-ligne
        return res;
      } catch (_) { return new Response("Hors ligne", { status: 503 }); }
    })
  );
});
