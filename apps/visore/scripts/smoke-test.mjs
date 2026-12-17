// Test funzionale del prototipo nel browser desktop (WebGL software).
// Uso: LD_LIBRARY_PATH=... FONTCONFIG_FILE=... node scripts/smoke-test.mjs
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';

const outDir = path.resolve('..', 'shots');
fs.mkdirSync(outDir, { recursive: true });
const base = process.env.BASE_URL || 'http://localhost:3000/';

const browser = await chromium.launch({
  args: ['--no-sandbox', '--disable-dev-shm-usage', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--enable-webgl'],
});
const page = await browser.newPage({ viewport: { width: 1100, height: 720 }, deviceScaleFactor: 1 });
const logs = [];
page.on('console', (m) => {
  const t = m.text();
  if (!t.includes('GPU stall')) logs.push(`[${m.type()}] ${t.slice(0, 600)}`);
});
page.on('pageerror', (e) => logs.push(`[PAGEERROR] ${e.message}\n${(e.stack || '').split('\n').slice(0, 6).join('\n')}`));

const results = [];
function check(name, cond, detail = '') {
  results.push({ name, ok: !!cond, detail });
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
}
const sleep = (ms) => page.waitForTimeout(ms);
async function shot(name, timeout = 90000) {
  try {
    await page.screenshot({ path: path.join(outDir, name), timeout });
  } catch (e) {
    console.log(`screenshot ${name} failed: ${e.message.split('\n')[0]}`);
  }
}
async function state(fn, arg) {
  return page.evaluate(fn, arg);
}
async function savePanel(name) {
  const data = await state(() => window.__casaVR.panel.canvas.toDataURL('image/png'));
  fs.writeFileSync(path.join(outDir, name), Buffer.from(data.split(',')[1], 'base64'));
}
async function clickRegion(id) {
  return state((regionId) => {
    const a = window.__casaVR;
    const p = a.panel;
    const r = p.regions.find((x) => x.id === regionId);
    if (!r) return { ok: false, ids: p.regions.map((x) => x.id).slice(0, 30) };
    p.clickAt({ x: (r.x + r.w / 2) / 1024, y: 1 - (r.y + r.h / 2) / 1024 });
    return { ok: true, page: p.page };
  }, id);
}

const t0 = Date.now();
await page.goto(base, { waitUntil: 'domcontentloaded' });
let loaded = false;
try {
  await page.waitForFunction(
    () => (document.body.dataset.view === 'viewer' && !document.getElementById('viewer-ui').classList.contains('hidden')) || !document.getElementById('loading-error').classList.contains('hidden'),
    null,
    { timeout: 170000 }
  );
  loaded = true;
} catch (e) {
  console.log('Timeout in apertura');
}
console.log(`Apertura: ${((Date.now() - t0) / 1000).toFixed(1)} s`);
check('Il modello si apre nel visore', await state(() => document.body.dataset.view === 'viewer' && !!window.__casaVR.currentRecord));
if (!loaded || (await state(() => document.body.dataset.view !== 'viewer'))) {
  console.log('Errore:', await page.locator('#error-message').textContent().catch(() => ''));
  console.log(logs.slice(-20).join('\n'));
  await shot('fail-open.png');
  await browser.close();
  process.exit(1);
}

// Guida al primo avvio
const tutorialOpen = await page.locator('#tutorial-modal:not(.hidden)').count();
check('Guida al primo avvio mostrata', tutorialOpen === 1);
if (tutorialOpen) await shot('01-tutorial.png');
if (tutorialOpen) await page.locator('#tutorial-close').click();
await sleep(700);

const init = await state(() => {
  const a = window.__casaVR;
  return {
    spawn: a.startPose,
    dbg: a._spawnDebug,
    colliders: a.colliders.length,
    stats: a.modelStats,
    topbar: document.getElementById('topbar-meta').textContent,
    tutorialSeen: localStorage.getItem('casa-vr:tutorial:v1'),
  };
});
check('Punto di partenza automatico trovato', init.dbg && init.dbg.ok > 0, JSON.stringify(init.spawn));
check('Gerarchia GLB letta', init.stats && init.stats.nodes === 3462, `nodi=${init.stats?.nodes}, materiali=${init.stats?.materials}, texture=${init.stats?.textures}`);
check('Estensioni GLB riconosciute', init.stats && init.stats.extensionsUsed.includes('KHR_draco_mesh_compression'));
check('Guida ricordata dopo la chiusura', init.tutorialSeen === '1');
await shot('02-home.png');

// Movimento con WASD
const beforeMove = await state(() => ({ x: window.__casaVR.feetX, z: window.__casaVR.feetZ, yaw: window.__casaVR.player.rotation.y }));
await page.keyboard.down('KeyW');
// Con il rendering software i fotogrammi sono lenti: tiene premuto finché non vede uno spostamento (max 5 s).
let afterMove = beforeMove;
for (let i = 0; i < 25; i++) {
  await sleep(200);
  afterMove = await state(() => ({ x: window.__casaVR.feetX, z: window.__casaVR.feetZ, y: window.__casaVR.feetY }));
  if (Math.hypot(afterMove.x - beforeMove.x, afterMove.z - beforeMove.z) > 0.05) break;
}
await page.keyboard.up('KeyW');
await sleep(300);
const moved = Math.hypot(afterMove.x - beforeMove.x, afterMove.z - beforeMove.z);
check('Camminata in scala 1:1 (W)', moved > 0.05, `spostamento=${moved.toFixed(2)} m, quota=${afterMove.y.toFixed(2)}`);

// Rotazione a scatti con Q
const yaw0 = await state(() => window.__casaVR.player.rotation.y);
await page.keyboard.press('KeyQ');
await sleep(250);
const yaw1 = await state(() => window.__casaVR.player.rotation.y);
check('Rotazione a scatti di 30°', Math.abs(yaw1 - yaw0 - Math.PI / 6) < 0.02, `Δ=${((yaw1 - yaw0) * 180 / Math.PI).toFixed(1)}°`);
// shot 03 saltata per tempi del test software

// Torna all'inizio
await page.locator('#btn-home').click();
await sleep(400);
const home = await state(() => ({ x: window.__casaVR.feetX, z: window.__casaVR.feetZ, yaw: window.__casaVR.player.rotation.y }));
check('Ritorno al punto di partenza', Math.hypot(home.x - init.spawn.x, home.z - init.spawn.z) < 0.02 && Math.abs(home.yaw - init.spawn.yaw) < 0.02);

// Info
await page.locator('#dock [data-tool="info"]').click();
await page.mouse.move(550, 380);
await sleep(900);
const info = await state(() => {
  const a = window.__casaVR;
  return { name: a.info?.name, dims: a.info?.dimsText, hud: !document.getElementById('hud-info').classList.contains('hidden'), infoText: document.getElementById('info-name').textContent, dimsText: document.getElementById('info-dims').textContent };
});
check('Info: oggetto puntato con nome e ingombro', !!info.name && /m$/.test(info.dims || '') && info.hud, `${info.name} · ${info.dims}`);
console.log('  dock dopo Info:', JSON.stringify(await state(() => [...document.querySelectorAll('#dock [data-tool]')].map((b) => ({ t: b.dataset.tool, cls: b.className, tool: window.__casaVR.tool })))));
await page.mouse.click(550, 380);
await sleep(400);
const pinned1 = await state(() => { const a = window.__casaVR; return { pinned: a.infoPinned, name: a.info?.name }; });
await page.mouse.move(120, 180);
await sleep(500);
const pinned2 = await state(() => { const a = window.__casaVR; return { pinned: a.infoPinned, name: a.info?.name }; });
check('Info: oggetto fissato con clic', pinned1.pinned && pinned2.name === pinned1.name, pinned2.name);
await shot('04-info.png');

// Misura
await page.locator('#dock [data-tool="measure"]').click();
await sleep(250);
await page.mouse.click(470, 430);
await sleep(500);
await page.mouse.click(640, 450);
await sleep(700);
const measure = await state(() => { const a = window.__casaVR; return { ...a.measure, pts: a.measurePoints.length, hud: document.getElementById('measure-value').textContent }; });
check('Misura tra due punti in metri e centimetri', measure.pts === 2 && /m$/.test(measure.text || '') && /\d+ cm/.test(measure.detail || ''), `${measure.text} · ${measure.detail} (HUD: ${measure.hud})`);
console.log('  dock dopo Misura:', JSON.stringify(await state(() => [...document.querySelectorAll('#dock [data-tool]')].map((b) => ({ t: b.dataset.tool, cls: b.className, tool: window.__casaVR.tool })))));
// shot 05 saltata

// Vista plastico
await page.locator('#btn-tabletop').click();
await sleep(900);
const tt = await state(() => {
  const a = window.__casaVR;
  return { active: a.tabletop.active, cutaway: a.tabletop.hiddenForCutaway?.length || 0, pedestal: a.pedestal.visible, hud: !document.getElementById('hud-tabletop').classList.contains('hidden') };
});
check('Vista plastico attiva con tetto rimosso', tt.active && tt.pedestal && tt.hud, `mesh nascoste per la sezione=${tt.cutaway}`);
await shot('06-tabletop.png');

// Cerca un punto calpestabile cliccando intorno al centro del plastico
let selected = false;
const projected = await state(() => {
  const a = window.__casaVR;
  const p = a.tabletop.center.clone();
  p.project(a.camera);
  return { x: (p.x + 1) * 0.5 * innerWidth, y: (1 - p.y) * 0.5 * innerHeight };
});
for (const [dx, dy] of [[0, 0], [0, 25], [0, -25], [25, 10], [-25, 10], [0, 50], [0, -50], [50, 20], [-50, 20], [0, 75], [0, -75]]) {
  await page.mouse.click(projected.x + dx, projected.y + dy);
  await sleep(320);
  selected = await state(() => !!window.__casaVR.tabletop.entryLocal);
  if (selected) break;
}
check('Vista plastico: punto d’ingresso scelto', selected);
if (selected) {
  // shot 07 saltata
  const entryLocal = await state(() => Array.from(window.__casaVR.tabletop.entryLocal.toArray()));
  await page.locator('#btn-tabletop-enter').click();
  await sleep(900);
  const entered = await state((local) => {
    const a = window.__casaVR;
    const v = a.camera.position.clone().set(local[0], local[1], local[2]);
    const w = a.alignRoot.localToWorld(v);
    return { active: a.tabletop.active, dist: Math.hypot(a.feetX - w.x, a.feetZ - w.z), floor: a.feetY, nav: a.navMode };
  }, entryLocal);
  check('Ingresso dal plastico nel punto scelto', !entered.active && entered.dist < 2.0, `distanza dal punto=${entered.dist.toFixed(2)} m, modalità=${entered.nav}`);
} else {
  await page.locator('#btn-tabletop-exit').click();
  await sleep(400);
}

// Da qui in poi basta l'interfaccia: fermo il ciclo di rendering (nel test software è molto lento).
await state(() => window.__casaVR.renderer.setAnimationLoop(null));
await sleep(250);

// Viste salvate e livelli dal menu desktop
await page.locator('#btn-menu').click();
await sleep(400);
const rows = await page.locator('#layers-tree .layer-row').count();
check('Albero dei livelli popolato', rows > 10, `righe visibili=${rows}`);
const viewsBefore = await state(() => window.__casaVR.prefs.views.length);
await page.locator('#btn-save-view').click();
await sleep(500);
const viewsAfter = await state(() => ({ n: window.__casaVR.prefs.views.length, rows: document.querySelectorAll('#views-list .view-row').length, name: window.__casaVR.viewsAll[0]?.name }));
check('Salvataggio vista nel visore', viewsAfter.n === viewsBefore + 1 && viewsAfter.rows === viewsAfter.n, `${viewsAfter.rows} viste (${viewsAfter.name})`);
const posBeforeView = await state(() => ({ x: window.__casaVR.feetX, z: window.__casaVR.feetZ }));
await state(() => { const a = window.__casaVR; a.teleportTo(a.startPose.x + 0.8, a.startPose.z + 0.2, a.startPose.floorY, a.startPose.yaw + 0.5, { silent: true }); });
await sleep(250);
await page.locator('#views-list .view-go').first().click();
await sleep(500);
const posAfterView = await state(() => ({ x: window.__casaVR.feetX, z: window.__casaVR.feetZ }));
check('Ritorno a una vista salvata', Math.hypot(posAfterView.x - posBeforeView.x, posAfterView.z - posBeforeView.z) < 0.15, `Δ=${Math.hypot(posAfterView.x - posBeforeView.x, posAfterView.z - posBeforeView.z).toFixed(2)} m`);

await page.locator('#btn-save-view').scrollIntoViewIfNeeded().catch(() => {});
await shot('08-drawer.png');
// Elimina la vista
await page.locator('#views-list [data-view-delete]').first().click();
await sleep(350);
check('Eliminazione vista salvata', (await state(() => window.__casaVR.prefs.views.length)) === viewsBefore);

// Livelli: nascondi e mostra
await page.locator('#layers-tree').scrollIntoViewIfNeeded();
await sleep(250);
const firstLayer = page.locator('#layers-tree .layer-row').first();
await firstLayer.locator('.layer-check').click();
await sleep(400);
const hidden1 = await state(() => ({ hidden: window.__casaVR.hiddenCount, cols: window.__casaVR.activeColliders.length, firstVisible: window.__casaVR.tree.byId.get(Number(document.querySelector('#layers-tree .layer-row')?.dataset.nodeId)).object.visible }));
check('Nascondere una parte dalla gerarchia', hidden1.hidden >= 1 && hidden1.firstVisible === false, `parti nascoste=${hidden1.hidden}`);
// shot 09 saltata
await page.locator('#btn-show-all').click();
await sleep(400);
const hidden2 = await state(() => window.__casaVR.hiddenCount);
check('Mostra tutto ripristina le parti', hidden2 === 0);

// Correzione scala e rotazione
await page.locator('#btn-scale-plus').scrollIntoViewIfNeeded();
await page.locator('#btn-scale-plus').click();
await sleep(600);
const corr1 = await state(() => ({ scale: window.__casaVR.prefs.scale, yaw: window.__casaVR.prefs.yawDeg, out: document.getElementById('out-scale').textContent }));
check('Correzione scala modello (+5%)', Math.abs(corr1.scale - 1.05) < 0.001, corr1.out);
await page.locator('#btn-rot-plus').click();
await sleep(600);
const corr2 = await state(() => ({ scale: window.__casaVR.prefs.scale, yaw: window.__casaVR.prefs.yawDeg }));
check('Correzione rotazione modello (+15°)', Math.abs(corr2.yaw - 15) < 0.001, `scala=${corr2.scale}, rotazione=${corr2.yaw}°`);
await page.locator('#btn-model-reset').click();
await sleep(600);
const corr3 = await state(() => ({ scale: window.__casaVR.prefs.scale, yaw: window.__casaVR.prefs.yawDeg, spawn: window.__casaVR.startPose }));
check('Ripristino scala e orientamento', corr3.scale === 1 && corr3.yaw === 0, JSON.stringify(corr3.spawn));

// Impostazioni luce, ombre, altezza occhi
await state(() => {
  const a = window.__casaVR;
  const set = (id, v, ev = 'input') => { const el = document.getElementById(id); if (el.type === 'checkbox') el.checked = v; else el.value = v; el.dispatchEvent(new Event(ev, { bubbles: true })); };
  set('opt-sun', 140);
  set('opt-sun-dir', 120);
  set('opt-shadows', true, 'change');
  set('opt-eye-height', 1.45);
  set('opt-vignette', false, 'change');
  set('opt-walkthrough', true, 'change');
});
await sleep(500);
const settings = await state(() => { const a = window.__casaVR; return { ...a.settings, camY: a.camera.position.y, sun: a.sun.intensity, shadow: a.sun.castShadow, through: a.settings.walkThrough }; });
check('Sole, ombre e altezza occhi regolabili', Math.abs(settings.sunIntensity - 140) < 1 && settings.shadows === true && Math.abs(settings.camY - 1.45) < 0.01 && settings.walkThrough === true, `sole=${settings.sun.toFixed(2)}, camera=${settings.camY.toFixed(2)} m`);
await shot('10-settings.png');
// ripristina valori
await state(() => {
  const a = window.__casaVR;
  const set = (id, v, ev = 'input') => { const el = document.getElementById(id); if (el.type === 'checkbox') el.checked = v; else el.value = v; el.dispatchEvent(new Event(ev, { bubbles: true })); };
  set('opt-sun', 100); set('opt-sun-dir', 45); set('opt-shadows', false, 'change'); set('opt-eye-height', 1.65); set('opt-vignette', true, 'change'); set('opt-walkthrough', false, 'change');
});
await sleep(350);
await page.locator('#btn-drawer-close').click();
await sleep(300);

// Pannello VR (disegnato su canvas, usato nel visore)
await state(() => window.__casaVR.openPanel('home'));
await sleep(300);
let r = await clickRegion('mode');
await sleep(250);
check('Pannello VR: pulsante Modalità', r.ok && (await state(() => window.__casaVR.navMode)) === 'teleport', `pagina=${r.page}, modalità=${await state(() => window.__casaVR.navMode)}`);
await clickRegion('mode'); // torna a cammina -> volo
await clickRegion('mode'); // -> cammina
await sleep(250);
await savePanel('20-panel-home.png');

r = await clickRegion('go:settings');
await sleep(300);
check('Pannello VR: pagina Impostazioni', r.ok && (await state(() => window.__casaVR.panel.page)) === 'settings');
await savePanel('21-panel-settings.png');
const beforeShadow = await state(() => window.__casaVR.settings.shadows);
await clickRegion('shadows');
await sleep(250);
check('Pannello VR: interruttore Ombre', (await state(() => window.__casaVR.settings.shadows)) === !beforeShadow);
await clickRegion('shadows');
await clickRegion('eye:-');
await sleep(200);
check('Pannello VR: altezza occhi −5 cm', Math.abs((await state(() => window.__casaVR.settings.eyeHeight)) - 1.6) < 0.001);
await clickRegion('eye:+');
await clickRegion('back');
await sleep(250);

r = await clickRegion('go:views');
await sleep(300);
await clickRegion('saveView');
await sleep(350);
check('Pannello VR: salva vista', (await state(() => window.__casaVR.prefs.views.length)) >= 1);
await savePanel('22-panel-views.png');
await clickRegion('back');
await sleep(200);

r = await clickRegion('go:layers');
await sleep(350);
const layerRegion = await state(() => { const p = window.__casaVR.panel; const rr = p.regions.find((x) => x.id.startsWith('layer:')); return rr ? rr.id : null; });
check('Pannello VR: elenco livelli', !!layerRegion, layerRegion || '');
await savePanel('23-panel-layers.png');
if (layerRegion) {
  await clickRegion(layerRegion);
  await sleep(300);
  check('Pannello VR: mostra/nascondi nodo', (await state(() => window.__casaVR.hiddenCount)) >= 1);
  await clickRegion('layershowall');
  await sleep(300);
}
await clickRegion('back');
await sleep(200);

await clickRegion('go:info');
await sleep(300);
check('Pannello VR: strumento Informazioni', (await state(() => window.__casaVR.tool)) === 'info');
await savePanel('24-panel-info.png');
await clickRegion('back');
await sleep(200);

await clickRegion('go:measure');
await sleep(350);
check('Pannello VR: strumento Misure', (await state(() => window.__casaVR.tool)) === 'measure');
await savePanel('25-panel-measure.png');
await clickRegion('back');
await sleep(200);

await clickRegion('go:guide');
await sleep(300);
check('Pannello VR: pagina Guida', (await state(() => window.__casaVR.panel.page)) === 'guide');
await savePanel('26-panel-guide.png');
await clickRegion('back');
await sleep(200);
await clickRegion('close');
await sleep(250);
check('Pannello VR: chiusura', (await state(() => window.__casaVR.panel.visible)) === false);
await state(() => window.__casaVR.setTool('none', { toggle: false }));

// Errori comprensibili: file non GLB
await state(() => {
  const a = window.__casaVR;
  const f = new File([new TextEncoder().encode('questo non è un glb')], 'rotto.glb', { type: 'model/gltf-binary' });
  a.importFromFile(f);
});
await sleep(700);
const err = await state(() => ({ title: document.getElementById('error-title').textContent, msg: document.getElementById('error-message').textContent, visible: !document.getElementById('loading-overlay').classList.contains('hidden') }));
check('Errore chiaro per file danneggiato', err.visible && /non è un GLB|danneggiato/i.test(err.msg), `${err.title}: ${err.msg}`);
await shot('11-error.png');
await page.locator('#btn-error-close').click();
await sleep(250);
await state(() => window.__casaVR.importFromFile(new File([], 'vuoto.glb', { type: 'model/gltf-binary' })));
await sleep(500);
const err2 = await state(() => document.getElementById('error-message').textContent);
check('Errore chiaro per file vuoto', /vuoto/i.test(err2), err2);
await page.locator('#btn-error-close').click();
await sleep(200);

// Stato finale
const fps = await state(() => Math.round(window.__casaVR.fps));
console.log(`FPS software (non significativo per Quest): ${fps}`);
const errors = logs.filter((l) => l.startsWith('[PAGEERROR]') || l.startsWith('[error]') || l.startsWith('[warning] [Casa VR]'));
console.log('LOG finali rilevanti:\n' + (errors.slice(-12).join('\n') || '(nessuno)'));
const failed = results.filter((x) => !x.ok);
console.log(`\nRISULTATO: ${results.length - failed.length}/${results.length} controlli superati.`);
if (failed.length) console.log('FALLITI: ' + failed.map((f) => f.name).join(' | '));
fs.writeFileSync(path.join(outDir, 'smoke-results.json'), JSON.stringify({ results, logs: logs.slice(-40) }, null, 2));
await browser.close();
process.exit(failed.length ? 2 : 0);
