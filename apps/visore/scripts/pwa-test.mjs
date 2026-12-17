// Test PWA: primo caricamento online, installazione del service worker,
// ricaricamento senza rete e apertura del modello dimostrativo da IndexedDB.
// Uso: LD_LIBRARY_PATH=... FONTCONFIG_FILE=... node scripts/pwa-test.mjs
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';

const outDir = path.resolve('..', 'shots');
fs.mkdirSync(outDir, { recursive: true });
const base = process.env.BASE_URL || 'http://localhost:3000/';
const profile = path.resolve('..', '.pw-pwa-profile');
fs.rmSync(profile, { recursive: true, force: true });

const context = await chromium.launchPersistentContext(profile, {
  viewport: { width: 1100, height: 720 },
  args: ['--no-sandbox', '--disable-dev-shm-usage', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--enable-webgl'],
});
const page = context.pages()[0] || (await context.newPage());
const logs = [];
page.on('console', (m) => {
  const t = m.text();
  if (!t.includes('GPU stall')) logs.push(`[${m.type()}] ${t.slice(0, 400)} @ ${m.location()?.url || ''}`);
});
page.on('requestfailed', (r) => logs.push(`[REQUESTFAILED] ${r.url()} — ${r.failure()?.errorText || ''}`));
page.on('pageerror', (e) => logs.push(`[PAGEERROR] ${e.message}`));
const results = [];
function check(name, cond, detail = '') {
  results.push({ name, ok: !!cond, detail });
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
}
const sleep = (ms) => page.waitForTimeout(ms);
const state = (fn, arg) => page.evaluate(fn, arg);
async function waitViewer(timeout = 180000) {
  await page.waitForFunction(
    () => (document.body.dataset.view === 'viewer' && !document.getElementById('viewer-ui').classList.contains('hidden')) || !document.getElementById('loading-error').classList.contains('hidden'),
    null,
    { timeout }
  );
}

const t0 = Date.now();
await page.goto(base, { waitUntil: 'domcontentloaded' });
await waitViewer();
console.log(`Primo caricamento online: ${((Date.now() - t0) / 1000).toFixed(1)} s`);
if (await state(() => document.body.dataset.view === 'viewer')) {
  const tut = page.locator('#tutorial-modal:not(.hidden)');
  if (await tut.count()) await page.locator('#tutorial-close').click();
  await sleep(500);
}
check('Primo avvio online nel visore', await state(() => document.body.dataset.view === 'viewer' && !!window.__casaVR.currentRecord));

// Service worker: attivo, controlla la pagina e ha riempito la cache.
let sw = { active: false, controlled: false, caches: [], files: 0 };
for (let i = 0; i < 40; i++) {
  sw = await state(async () => {
    const reg = await navigator.serviceWorker.ready;
    const keys = await caches.keys();
    let files = 0;
    for (const k of keys) files += (await (await caches.open(k)).keys()).length;
    return { active: !!reg.active, controlled: !!navigator.serviceWorker.controller, caches: keys, files };
  });
  if (sw.active && sw.controlled && sw.files > 0) break;
  await sleep(500);
}
check('Service worker attivo e cache piena', sw.active && sw.controlled && sw.files >= 10, `cache=${sw.caches.join(', ')} · file=${sw.files}`);
const cacheInfo = await state(async () => {
  const keys = await caches.keys();
  const names = [];
  for (const k of keys) {
    const c = await caches.open(k);
    for (const r of await c.keys()) names.push(new URL(r.url).pathname);
  }
  return names;
});
console.log('File in cache:', cacheInfo.join(', '));
console.log('Script caricato dalla pagina:', await state(() => document.querySelector('script[type=module]')?.getAttribute('src')));
check('In cache: app, decodificatori e modello demo', cacheInfo.some((n) => n.endsWith('/index.html')) && cacheInfo.some((n) => n.includes('/decoders/draco/')) && cacheInfo.some((n) => n.endsWith('/models/showroom.glb')), `${cacheInfo.length} file`);

// Da qui in poi: nessuna rete.
await context.setOffline(true);
const tOff = Date.now();
try {
  await page.reload({ waitUntil: 'domcontentloaded', timeout: 60000 });
} catch (e) {
  console.log('Reload offline:', e.message.split('\n')[0]);
}
let offlineOk = false;
try {
  await page.waitForFunction(() => ['library', 'viewer'].includes(document.body.dataset.view), null, { timeout: 30000 });
  offlineOk = true;
} catch (e) {
  offlineOk = false;
}
console.log(`Ricarica offline (fino alla schermata): ${((Date.now() - tOff) / 1000).toFixed(1)} s`);
check('Ricarica senza rete: app disponibile', offlineOk && (await state(() => navigator.onLine === false)), `vista=${await state(() => document.body.dataset.view)}`);
await sleep(600);
const lib = await state(() => ({
  view: document.body.dataset.view,
  cards: document.querySelectorAll('#library-grid .model-card').length,
  text: document.querySelector('#library-grid .model-card')?.innerText || '',
  thumb: !!document.querySelector('#library-grid .model-card img'),
  sw: !!navigator.serviceWorker.controller,
}));
console.log('Libreria offline:', JSON.stringify({ ...lib, text: lib.text.replace(/\n/g, ' | ').slice(0, 200) }));
try { await page.screenshot({ path: path.join(outDir, '30-library-offline.png'), timeout: 30000 }); } catch (_) {}

let openedOffline = false;
if (lib.view === 'viewer') {
  openedOffline = true;
} else if (lib.cards > 0) {
  const t1 = Date.now();
  await page.locator('#library-grid .model-card [data-action="open"]').first().click();
  try {
    await waitViewer(180000);
    openedOffline = await state(() => document.body.dataset.view === 'viewer' && !!window.__casaVR.currentRecord && window.__casaVR.modelStats && window.__casaVR.modelStats.triangles > 100000);
    console.log(`Apertura modello offline: ${((Date.now() - t1) / 1000).toFixed(1)} s`);
  } catch (e) {
    console.log('Errore apertura offline:', await page.locator('#error-message').textContent().catch(() => e.message.split('\n')[0]));
  }
}
check('Libreria offline con modello demo, miniatura e comandi', lib.cards >= 1 && lib.thumb && /Showroom/.test(lib.text) && /Apri|Rimuovi/i.test(lib.text), lib.text.replace(/\n/g, ' | ').slice(0, 140));
check('Modello demo aperto senza rete', openedOffline, openedOffline ? `triangoli=${await state(() => window.__casaVR.modelStats?.triangles)}` : 'non aperto');
if (openedOffline) {
  await sleep(800);
  const tut = page.locator('#tutorial-modal:not(.hidden)');
  if (await tut.count()) await page.locator('#tutorial-close').click();
  await sleep(600);
  try { await page.screenshot({ path: path.join(outDir, '31-offline-viewer.png'), timeout: 60000 }); } catch (_) {}
}

const errors = logs.filter((l) => l.startsWith('[PAGEERROR]') || (l.startsWith('[error]') && !l.includes("Couldn't load texture blob")));
if (errors.length) console.log('Errori rilevanti:\n' + errors.slice(-8).join('\n'));
const failed = results.filter((x) => !x.ok);
console.log(`\nRISULTATO PWA: ${results.length - failed.length}/${results.length} controlli superati.`);
fs.writeFileSync(path.join(outDir, 'pwa-results.json'), JSON.stringify({ results, logs: logs.slice(-30) }, null, 2));
await context.close();
process.exit(failed.length ? 2 : 0);
