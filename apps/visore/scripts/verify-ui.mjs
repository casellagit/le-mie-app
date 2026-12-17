// Verifica mirata: albero dei livelli (desktop e pannello VR) e testi del pannello.
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';

const outDir = path.resolve('..', 'shots');
fs.mkdirSync(outDir, { recursive: true });
const base = process.env.BASE_URL || 'http://localhost:3000/';
const browser = await chromium.launch({
  args: ['--no-sandbox', '--disable-dev-shm-usage', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--enable-webgl'],
});
const page = await browser.newPage({ viewport: { width: 1100, height: 720 } });
const results = [];
const check = (name, cond, detail = '') => {
  results.push({ name, ok: !!cond, detail });
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
};
const state = (fn, arg) => page.evaluate(fn, arg);
const sleep = (ms) => page.waitForTimeout(ms);
async function savePanel(name) {
  const data = await state(() => window.__casaVR.panel.canvas.toDataURL('image/png'));
  fs.writeFileSync(path.join(outDir, name), Buffer.from(data.split(',')[1], 'base64'));
}
async function clickRegion(id) {
  return state((regionId) => {
    const p = window.__casaVR.panel;
    const r = p.regions.find((x) => x.id === regionId);
    if (!r) return { ok: false, page: p.page, ids: p.regions.map((x) => x.id).slice(0, 12) };
    p.clickAt({ x: (r.x + r.w / 2) / 1024, y: 1 - (r.y + r.h / 2) / 1024 });
    return { ok: true, page: p.page };
  }, id);
}

const t0 = Date.now();
await page.goto(base, { waitUntil: 'domcontentloaded' });
await page.waitForFunction(
  () => (document.body.dataset.view === 'viewer' && !document.getElementById('viewer-ui').classList.contains('hidden')) || !document.getElementById('loading-error').classList.contains('hidden'),
  null,
  { timeout: 200000 }
);
console.log(`Apertura: ${((Date.now() - t0) / 1000).toFixed(1)} s`);
if (await page.locator('#tutorial-modal:not(.hidden)').count()) await page.locator('#tutorial-close').click();
await sleep(500);
check('Visore aperto', await state(() => document.body.dataset.view === 'viewer'));

// Ferma il rendering: da qui basta l'interfaccia.
await state(() => window.__casaVR.renderer.setAnimationLoop(null));
await sleep(200);

// Albero desktop
await page.locator('#btn-menu').click();
await sleep(400);
const tree = await state(() => ({
  rows: document.querySelectorAll('#layers-tree .layer-row').length,
  names: [...document.querySelectorAll('#layers-tree .layer-row .layer-name')].slice(0, 5).map((e) => e.textContent),
  rootDepth: window.__casaVR.tree.root.depth,
  rootName: window.__casaVR.tree.root.name,
  firstChild: window.__casaVR.tree.root.children[0]?.name,
  firstChildDepth: window.__casaVR.tree.root.children[0]?.depth,
  rootKids: window.__casaVR.tree.root.children[0]?.children.length,
}));
check('Albero dei livelli: gruppi principali visibili subito', tree.rows > 10, `${tree.rows} righe · primi: ${tree.names.join(', ')} · radice=${tree.rootName}(${tree.rootDepth}) → ${tree.firstChild}(${tree.firstChildDepth}) con ${tree.rootKids} figli`);

const beforeExpand = tree.rows;
const expandable = await state(() => {
  const b = [...document.querySelectorAll('#layers-tree .layer-row .layer-toggle')].find((x) => x.textContent.trim() === '▸');
  if (!b) return false;
  b.click();
  return true;
});
await sleep(250);
const afterExpand = await state(() => document.querySelectorAll('#layers-tree .layer-row').length);
check('Espansione di un gruppo', expandable && afterExpand > beforeExpand, `${beforeExpand} → ${afterExpand} righe`);
await state(() => document.querySelector('#layers-tree .layer-row .layer-check').click());
await sleep(300);
const hidden1 = await state(() => {
  const first = document.querySelector('#layers-tree .layer-row');
  return { hidden: window.__casaVR.hiddenCount, vis: window.__casaVR.tree.byId.get(Number(first.dataset.nodeId)).object.visible };
});
check('Nascondi gruppo dal cassetto', hidden1.hidden >= 1 && hidden1.vis === false, `parti nascoste=${hidden1.hidden}`);
await page.locator('#btn-show-all').click();
await sleep(250);
check('Mostra tutto', (await state(() => window.__casaVR.hiddenCount)) === 0);
// Riporta l'albero in cima e fai uno screenshot del cassetto con i livelli.
await state(() => { const h = document.getElementById('layers-tree'); h.scrollTop = 0; });
await page.locator('#layers-tree').scrollIntoViewIfNeeded();
await sleep(300);
await page.screenshot({ path: path.join(outDir, '32-layers-fixed.png'), timeout: 60000 }).catch(() => {});
await page.locator('#btn-drawer-close').click();
await sleep(300);

// Pannello VR: livelli e guida
await state(() => window.__casaVR.openPanel('home'));
await sleep(250);
let r = await clickRegion('go:layers');
await sleep(300);
const pn = await state(() => {
  const p = window.__casaVR.panel;
  return { page: p.page, rows: p.collectLayerRows(p.getState()).length, layers: p.regions.filter((x) => x.id.startsWith('layer:')).map((x) => x.id) };
});
check('Pannello VR: elenco livelli popolato', r.ok && pn.page === 'layers' && pn.rows > 10 && pn.layers.length >= 1, `righe totali=${pn.rows}, visibili nella pagina=${pn.layers.join(',')}`);
await savePanel('33-panel-layers-fixed.png');
const region = pn.layers[0];
if (region) {
  await clickRegion(region);
  await sleep(250);
  check('Pannello VR: casella mostra/nascondi', (await state(() => window.__casaVR.hiddenCount)) >= 1);
  await clickRegion('layershowall');
  await sleep(200);
}
await clickRegion('back');
await sleep(200);
r = await clickRegion('go:guide');
await sleep(300);
check('Pannello VR: Guida aperta', r.ok && (await state(() => window.__casaVR.panel.page)) === 'guide');
await savePanel('34-panel-guide-fixed.png');
await clickRegion('back');
await sleep(150);
await clickRegion('close');
await sleep(200);

const failed = results.filter((x) => !x.ok);
console.log(`\nRISULTATO: ${results.length - failed.length}/${results.length}`);
fs.writeFileSync(path.join(outDir, 'verify-ui-results.json'), JSON.stringify(results, null, 2));
await browser.close();
process.exit(failed.length ? 2 : 0);
