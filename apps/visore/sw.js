/* Generato automaticamente da scripts/make-sw.mjs — non modificare a mano. */
const VERSION = '4235ee4a43';
const CACHE = 'casa-vr-' + VERSION;
const ASSETS = [
  "./assets/basis_transcoder-VXdx5NbI.wasm",
  "./assets/basis_transcoder-o4Hde_L7.js",
  "./assets/draco_decoder-C32yEggz.wasm",
  "./assets/draco_decoder-Z1_iN-Ht.wasm",
  "./assets/draco_decoder-fzg4nYZr.js",
  "./assets/draco_wasm_wrapper-DxJM36Ib.js",
  "./assets/draco_wasm_wrapper-fZCQGLGb.js",
  "./assets/index-B9CaNSpW.css",
  "./assets/index-yCTSXRke.js",
  "./decoders/basis/basis_transcoder.js",
  "./decoders/basis/basis_transcoder.wasm",
  "./decoders/draco/draco_decoder.js",
  "./decoders/draco/draco_decoder.wasm",
  "./decoders/draco/draco_wasm_wrapper.js",
  "./icons/icon-192.png",
  "./icons/icon-512.png",
  "./icons/icon-maskable-512.png",
  "./index.html",
  "./manifest.webmanifest",
  "./models/showroom.glb"
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE).then((cache) => cache.addAll(ASSETS)).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('casa-vr-') && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return; // i link diretti esterni non passano dalla cache dell'app

  // ignoreVary: alcuni server (es. anteprima Vite) aggiungono «Vary: Origin»;
  // senza questo, i file in cache non corrispondono alle richieste del browser e l'app non parte offline.
  const MATCH = { ignoreSearch: true, ignoreVary: true };

  if (req.mode === 'navigate') {
    event.respondWith(
      caches.match('./index.html', MATCH).then((cached) => cached || fetch(req))
    );
    return;
  }

  event.respondWith(
    caches.match(req, MATCH).then((cached) => {
      if (cached) return cached;
      return fetch(req).then((resp) => {
        if (resp && resp.ok && resp.type === 'basic') {
          const copy = resp.clone();
          caches.open(CACHE).then((cache) => cache.put(req, copy)).catch(() => {});
        }
        return resp;
      }).catch(() => new Response('Risorsa non disponibile senza rete.', {
        status: 504,
        statusText: 'Offline',
        headers: { 'Content-Type': 'text/plain; charset=utf-8' },
      }));
    })
  );
});
