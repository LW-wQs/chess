// Service worker : l'appli fonctionne hors ligne. Les fichiers sont servis depuis le cache,
// et mis à jour en arrière-plan (la nouvelle version s'affiche au lancement suivant).
// Les fichiers sont toujours re-téléchargés « frais » (cache: "reload" / "no-cache") pour que les mises à jour arrivent vite.
const CACHE = "echecs-v3";
const FILES = [
  "./", "index.html", "style.css", "app.js", "pieces.svg", "manifest.webmanifest",
  "js/backend.js", "js/engine.js", "js/rules.js", "js/store.js",
  "lib/chess.js", "lib/stockfish-19-lite-single.js", "lib/stockfish-19-lite-single.wasm",
  "data/puzzles.json", "icons/icon-192.png", "icons/icon-512.png", "icons/apple-touch-icon.png",
];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: "reload" })))).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET" || new URL(req.url).origin !== location.origin) return;
  e.respondWith(caches.open(CACHE).then(async (cache) => {
    const hit = await cache.match(req, { ignoreSearch: true });
    const net = fetch(req.url, { cache: "no-cache" }).then((res) => { if (res.ok) cache.put(req, res.clone()); return res; }).catch(() => null);
    return hit || (await net) || new Response("Hors ligne", { status: 503 });
  }));
});
