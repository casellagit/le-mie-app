// Genera dist/sw.js dopo la build: mette in cache tutti i file dell'app,
// compresi decodificatori e modello di prova, per l'uso offline sul visore.
import { createHash } from 'node:crypto';
import { readdirSync, statSync, writeFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

const dist = join(process.cwd(), 'dist');

function walk(dir) {
  const out = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(p));
    else if (entry.isFile()) out.push(p);
  }
  return out;
}

const files = walk(dist)
  .map((f) => relative(dist, f).split(sep).join('/'))
  .filter((f) => f !== 'sw.js' && !f.endsWith('.map'))
  .sort();

const hash = createHash('sha1');
for (const f of files) {
  hash.update(f);
  hash.update(String(statSync(join(dist, f)).size));
}
const version = hash.digest('hex').slice(0, 10);
const assets = files.map((f) => './' + f);

const sw = `/* Generato automaticamente da scripts/make-sw.mjs — non modificare a mano. */
const VERSION = '${version}';
const CACHE = 'casa-vr-' + VERSION;
const ASSETS = ${JSON.stringify(assets, null, 2)};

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
`;

writeFileSync(join(dist, 'sw.js'), sw);
console.log(`[make-sw] Cache casa-vr-${version} con ${files.length} file.`);
