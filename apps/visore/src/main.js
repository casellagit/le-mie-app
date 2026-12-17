import * as THREE from 'three';
import { acceleratedRaycast, MeshBVH } from 'three-mesh-bvh';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { VRPanel } from './panel.js';
import * as store from './storage.js';
import {
  parseGlb,
  createThumbnail,
  toFriendlyError,
  getExtras,
  ModelError,
  MAX_FILE_BYTES,
  WARN_FILE_BYTES,
  extensionLabel,
} from './glb.js';
import './style.css';

THREE.Mesh.prototype.raycast = acceleratedRaycast;

const $ = (id) => document.getElementById(id);
const DEG = Math.PI / 180;
const UP = new THREE.Vector3(0, 1, 0);
const FWD = new THREE.Vector3(0, 0, -1);
const EYE_BASE = 1.65;
const WALK_SPEED = 1.65;
const FLY_SPEED = 2.4;
const BODY_RADIUS = 0.22;
const STEP_HEIGHT = 0.34;
const SNAP_ANGLE = 30 * DEG;
const TURN_SPEED = 105 * DEG;

const fmtInt = (n) => Number(n || 0).toLocaleString('it-IT');
const fmtDec = (n, d = 2) => Number(n || 0).toLocaleString('it-IT', { minimumFractionDigits: d, maximumFractionDigits: d });
const fmtDim = (n) => Number(n || 0).toLocaleString('it-IT', { maximumFractionDigits: 2 });
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

function escapeHtml(value) {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function valueToText(v) {
  if (v === null || v === undefined) return '—';
  if (typeof v === 'string') return v;
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  try {
    const s = JSON.stringify(v);
    return s.length > 90 ? s.slice(0, 87) + '…' : s;
  } catch (_) {
    return String(v);
  }
}

function flattenExtras(extras, prefix = '', out = [], depth = 0) {
  if (!extras || typeof extras !== 'object') return out;
  for (const [key, value] of Object.entries(extras)) {
    const name = prefix ? `${prefix}.${key}` : key;
    if (value && typeof value === 'object' && !Array.isArray(value) && depth < 2) {
      flattenExtras(value, name, out, depth + 1);
    } else {
      out.push(`${name}: ${valueToText(value)}`);
    }
  }
  return out;
}

class CasaVRApp {
  constructor() {
    this.ui = {};
    this.models = [];
    this.currentRecord = null;
    this.modelRoot = null;
    this.tree = null;
    this.modelStats = null;
    this.allMeshes = [];
    this.colliders = [];
    this.activeColliders = [];
    this.glbCameras = [];
    this.cameraViews = [];
    this.viewsAll = [];
    this.prefs = { scale: 1, yawDeg: 0, hidden: [], views: [] };
    this.settings = store.loadSettings();
    this.navMode = 'walk';
    this.tool = 'none';
    this.feetY = 0;
    this.feetX = 0;
    this.feetZ = 0;
    this.desktopPitch = 0;
    this.desktopKeys = new Set();
    this.startPose = { x: 0, z: 0, floorY: 0, yaw: 0 };
    this.info = null;
    this.infoPinned = false;
    this.hoverInfo = null;
    this.measurePoints = [];
    this.measure = { count: 0, text: '', detail: '' };
    this.fps = 60;
    this._fpsAccum = 0;
    this._fpsFrames = 0;
    this._uiAccum = 0;
    this._lastFrame = 0;
    this._lastInfoRay = 0;
    this._lastToolHitDistance = 0;
    this._snapReady = true;
    this._snapFlash = 0;
    this._drag = null;
    this._vignetteLevel = 0;
    this._downKeys = new Set();
    this._bridge = { pulse: () => {}, isXR: () => false };
    this.xr = { session: null, controllers: [], prev: {}, active: false, pointerHand: 'right' };
    this.tabletop = { active: false, yaw: 0, zoom: 1, center: new THREE.Vector3(), baseY: 1, baseScale: 1, bbox: null, entryLocal: null, saved: null };
    this.importing = false;
    this._panelRefreshAccum = 0;
    this._xrVignetteWasOn = false;
    this._teleportTarget = null;
    this._teleportMarkerValid = false;

    this.cacheDom();
    this.initThree();
    this.buildOverlayHelpers();
    this.initXRControllers();
    this.panel = new VRPanel({
      getState: () => this.getPanelState(),
      onAction: (id) => this.onPanelAction(id),
    });
    this.scene.add(this.panel.group);
    this.bindUi();
    this.bindPointer();
    this.bindKeys();
    this.setupResize();
    this.applySettings(false);
  }

  cacheDom() {
    const ids = [
      'boot-screen', 'library-screen', 'viewer-ui', 'scene', 'topbar-name', 'topbar-meta', 'fps-badge', 'mode-badge',
      'desktop-hint', 'hud-info', 'info-name', 'info-dims', 'info-extras', 'hud-measure', 'measure-value', 'measure-detail',
      'hud-tabletop', 'tabletop-title', 'tabletop-detail', 'btn-tabletop-enter', 'btn-tabletop-exit', 'dock', 'toasts', 'btn-tabletop', 'btn-home',
      'drawer-backdrop', 'menu-drawer', 'btn-drawer-close', 'btn-library', 'btn-guide', 'btn-enter-xr', 'btn-menu',
      'btn-install', 'xr-availability', 'btn-import', 'file-input', 'url-form', 'url-input', 'library-empty',
      'btn-load-demo-empty', 'library-grid', 'storage-info', 'loading-overlay', 'loading-kicker', 'loading-title',
      'loading-step', 'loading-bar', 'loading-percent', 'loading-error', 'error-title', 'error-message',
      'btn-error-close', 'tutorial-modal', 'tutorial-title', 'tutorial-lead', 'tutorial-close', 'tutorial-x',
      'opt-walkthrough', 'btn-home-drawer', 'opt-eye-height', 'out-eye-height', 'opt-snap-turn', 'opt-vignette',
      'opt-sun', 'out-sun', 'opt-sun-dir', 'out-sun-dir', 'opt-shadows', 'btn-scale-minus', 'btn-scale-plus',
      'out-scale', 'btn-rot-minus', 'btn-rot-plus', 'btn-rot-90', 'out-rotation', 'btn-model-reset', 'btn-save-view',
      'views-list', 'btn-show-all', 'layers-tree', 'crosshair',
    ];
    for (const id of ids) this.ui[id] = $(id);
    this.ui.drawerModes = [...document.querySelectorAll('#menu-drawer [data-mode]')];
    this.ui.dockModes = [...document.querySelectorAll('#dock [data-mode]')];
    this.ui.dockTools = [...document.querySelectorAll('#dock [data-tool]')];
    this.ui.spinner = this.ui['loading-overlay'].querySelector('.spinner');
    this.ui.track = this.ui['loading-overlay'].querySelector('.progress-track');
  }

  /* ———————————————————————————— Three.js ———————————————————————————— */

  initThree() {
    const canvas = this.ui.scene;
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      powerPreference: 'high-performance',
      alpha: false,
      stencil: false,
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.6));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.02;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.xr.enabled = true;
    this.renderer.xr.setReferenceSpaceType('local-floor');
    this.renderer.setSize(window.innerWidth, window.innerHeight, false);

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color('#b9c7d7');

    // Ambiente morbido per riflessi PBR (nessuna luce direzionale extra).
    try {
      const pmrem = new THREE.PMREMGenerator(this.renderer);
      const envScene = new RoomEnvironment();
      this.scene.environment = pmrem.fromScene(envScene, 0.04).texture;
      this.scene.environmentIntensity = 0.42;
      pmrem.dispose();
    } catch (err) {
      console.warn('Ambiente PBR non disponibile:', err);
    }

    this.camera = new THREE.PerspectiveCamera(72, window.innerWidth / window.innerHeight, 0.05, 600);
    this.camera.position.set(0, EYE_BASE, 0);
    this.camera.rotation.order = 'YXZ';

    this.player = new THREE.Group();
    this.player.name = 'Giocatore';
    this.scene.add(this.player);
    this.player.add(this.camera);

    this.stageRoot = new THREE.Group();
    this.stageRoot.name = 'Palco';
    this.scene.add(this.stageRoot);

    this.alignRoot = new THREE.Group();
    this.alignRoot.name = 'ModelloAllineato';
    this.stageRoot.add(this.alignRoot);

    // Luce uniforme di base + sole regolabile.
    this.hemi = new THREE.HemisphereLight(0xffffff, 0xc3cad4, 1.25);
    this.scene.add(this.hemi);
    const ambient = new THREE.AmbientLight(0xffffff, 0.52);
    this.scene.add(ambient);
    this.ambient = ambient;

    this.sun = new THREE.DirectionalLight(0xfff0dc, 2.2);
    this.sun.castShadow = false;
    this.sun.shadow.mapSize.set(1024, 1024);
    this.sun.shadow.bias = -0.0004;
    this.sun.shadow.normalBias = 0.035;
    this.scene.add(this.sun);
    this.scene.add(this.sun.target);
    this.sunBaseIntensity = 2.2;

    // Piano d'appoggio esterno, sotto il modello.
    const ground = new THREE.Mesh(
      new THREE.PlaneGeometry(400, 400),
      new THREE.MeshStandardMaterial({ color: 0x9ba9b9, roughness: 0.95, metalness: 0 })
    );
    ground.rotation.x = -Math.PI / 2;
    ground.position.y = -0.07;
    ground.receiveShadow = true;
    this.ground = ground;
    this.scene.add(ground);

    // Luci puntiformi eventualmente presenti nel GLB (KHR_lights_punctual).
    this.modelLights = [];
    this.defaultLightIntensities = new WeakMap();

    // Raycaster condivisi.
    this.rayCollide = new THREE.Raycaster();
    this.rayCollide.firstHitOnly = true;
    this.rayTool = new THREE.Raycaster();
    this.rayTool.firstHitOnly = true;
    this.rayPointer = new THREE.Raycaster();
    this.rayPointer.firstHitOnly = true;
    this._ndc = new THREE.Vector2();

    // Vignettatura di comfort, figlia della camera.
    this.vignette = this.makeVignette();
    this.camera.add(this.vignette.mesh);

    // Gruppo per le misure.
    this.measureGroup = new THREE.Group();
    this.measureGroup.name = 'Misure';
    this.scene.add(this.measureGroup);

    // Contenitore per i marker di teletrasporto/plastico.
    this.markerGroup = new THREE.Group();
    this.scene.add(this.markerGroup);
    this.teleportMarker = this.makeRingMarker(0xffb257, 0.22);
    this.teleportMarker.visible = false;
    this.markerGroup.add(this.teleportMarker);

    this.selectedBox = new THREE.Box3();
    this.selectedBoxHelper = new THREE.Box3Helper(this.selectedBox, 0xffb257);
    this.selectedBoxHelper.material.depthTest = false;
    this.selectedBoxHelper.material.transparent = true;
    this.selectedBoxHelper.material.opacity = 0.95;
    this.selectedBoxHelper.renderOrder = 40;
    this.selectedBoxHelper.visible = false;
    this.scene.add(this.selectedBoxHelper);

    this.pedestal = this.makePedestal();
    this.pedestal.visible = false;
    this.scene.add(this.pedestal);
  }

  makeVignette() {
    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 512;
    const ctx = canvas.getContext('2d');
    const g = ctx.createRadialGradient(256, 256, 170, 256, 256, 255);
    g.addColorStop(0, 'rgba(0,0,0,0)');
    g.addColorStop(0.58, 'rgba(0,0,0,0)');
    g.addColorStop(0.82, 'rgba(6,10,16,0.55)');
    g.addColorStop(1, 'rgba(4,7,12,0.95)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 512, 512);
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    const mat = new THREE.MeshBasicMaterial({
      map: tex,
      transparent: true,
      opacity: 0,
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
      side: THREE.DoubleSide,
    });
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(1.75, 1.75), mat);
    mesh.position.set(0, 0, -0.32);
    mesh.renderOrder = 1000;
    mesh.frustumCulled = false;
    mesh.visible = false;
    return { mesh, material: mat };
  }

  makeRingMarker(color, radius = 0.22) {
    const group = new THREE.Group();
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(radius * 0.72, radius, 40),
      new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.95, side: THREE.DoubleSide, depthTest: false, toneMapped: false })
    );
    ring.rotation.x = -Math.PI / 2;
    ring.renderOrder = 45;
    group.add(ring);
    const dot = new THREE.Mesh(
      new THREE.CircleGeometry(radius * 0.16, 24),
      new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.95, side: THREE.DoubleSide, depthTest: false, toneMapped: false })
    );
    dot.rotation.x = -Math.PI / 2;
    dot.renderOrder = 45;
    group.add(dot);
    group.userData.radius = radius;
    return group;
  }

  makePedestal() {
    const group = new THREE.Group();
    const mat = new THREE.MeshStandardMaterial({ color: 0x1c2a3b, roughness: 0.78, metalness: 0.15 });
    const top = new THREE.Mesh(new THREE.CylinderGeometry(0.53, 0.53, 0.035, 56), mat);
    top.position.y = -0.0175;
    top.receiveShadow = true;
    group.add(top);
    const column = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.075, 1, 28), mat);
    group.add(column);
    const base = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.34, 0.04, 48), mat);
    base.position.y = -1;
    base.receiveShadow = true;
    group.add(base);
    const edge = new THREE.Mesh(
      new THREE.TorusGeometry(0.532, 0.008, 10, 72),
      new THREE.MeshBasicMaterial({ color: 0xffb257, toneMapped: false })
    );
    edge.rotation.x = Math.PI / 2;
    edge.position.y = 0.002;
    group.add(edge);
    group.userData = { top, column, base, edge };
    return group;
  }

  buildOverlayHelpers() {
    // Etichetta del plastico, sempre rivolta verso l'utente.
    const canvas = document.createElement('canvas');
    canvas.width = 1024;
    canvas.height = 160;
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    this.tableHint = { canvas, texture: tex, sprite: null };
    const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false, toneMapped: false });
    const sprite = new THREE.Sprite(mat);
    sprite.scale.set(1.18, 0.184, 1);
    sprite.renderOrder = 60;
    sprite.visible = false;
    this.tableHint.sprite = sprite;
    this.scene.add(sprite);
    this.updateTableHint('');

    // Marker del punto d'ingresso nel plastico.
    this.tableMarker = this.makeRingMarker(0x7ad9c4, 0.035);
    this.tableMarker.visible = false;
    this.scene.add(this.tableMarker);

    // Etichetta della misura.
    const mcanvas = document.createElement('canvas');
    mcanvas.width = 512;
    mcanvas.height = 200;
    const mtex = new THREE.CanvasTexture(mcanvas);
    mtex.colorSpace = THREE.SRGBColorSpace;
    this.measureLabel = { canvas: mcanvas, texture: mtex, sprite: null };
    const mmat = new THREE.SpriteMaterial({ map: mtex, transparent: true, depthTest: false, toneMapped: false });
    const msprite = new THREE.Sprite(mmat);
    msprite.scale.set(0.62, 0.24, 1);
    msprite.renderOrder = 55;
    msprite.visible = false;
    this.measureLabel.sprite = msprite;
    this.scene.add(msprite);
  }

  setupResize() {
    window.addEventListener('resize', () => {
      if (this.renderer.xr.isPresenting) return;
      const w = window.innerWidth;
      const h = window.innerHeight;
      this.camera.aspect = w / h;
      this.camera.updateProjectionMatrix();
      this.renderer.setSize(w, h, false);
    });
  }

  /* ———————————————————————————— Avvio e libreria ———————————————————————————— */

  async init() {
    this.setView('boot');
    this.registerServiceWorker();
    this.setupInstallPrompt();
    this.initTutorial();
    this.applySettings(false);
    this.refreshXRAvailability();
    try {
      this.models = await store.listModels();
    } catch (err) {
      console.warn(err);
      this.models = [];
      this.toast('Archivio locale non disponibile: i modelli non potranno essere salvati.');
    }
    this.renderLibrary();
    this.setView('library');

    const bootstrapped = localStorage.getItem('casa-vr:bootstrapped:v1');
    if (!bootstrapped && this.models.length === 0) {
      try {
        localStorage.setItem('casa-vr:bootstrapped:v1', '1');
      } catch (_) { /* ignora */ }
      try {
        await this.importDemo({ open: true });
      } catch (err) {
        console.warn('Demo non caricata:', err);
        this.showErrorOverlay(err);
      }
    }
    this.renderer.setAnimationLoop((time, frame) => this.tick(time, frame));
  }

  registerServiceWorker() {
    if (!import.meta.env.PROD) return;
    if (!('serviceWorker' in navigator)) return;
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('./sw.js').catch((err) => console.warn('Service worker non registrato:', err));
    });
  }

  setupInstallPrompt() {
    window.addEventListener('beforeinstallprompt', (ev) => {
      ev.preventDefault();
      this._installPrompt = ev;
      this.ui['btn-install'].classList.remove('hidden');
    });
    this.ui['btn-install'].addEventListener('click', async () => {
      if (!this._installPrompt) return;
      this._installPrompt.prompt();
      try {
        await this._installPrompt.userChoice;
      } catch (_) { /* ignora */ }
      this._installPrompt = null;
      this.ui['btn-install'].classList.add('hidden');
    });
    window.addEventListener('appinstalled', () => {
      this.ui['btn-install'].classList.add('hidden');
      this.toast('Casa VR è stata installata sul dispositivo.');
    });
  }

  async refreshXRAvailability() {
    const chip = this.ui['xr-availability'];
    let ok = false;
    try {
      if (navigator.xr && navigator.xr.isSessionSupported) ok = await navigator.xr.isSessionSupported('immersive-vr');
    } catch (_) {
      ok = false;
    }
    this.xrSupported = ok;
    if (ok) {
      chip.textContent = 'Visore VR pronto';
      chip.classList.add('ok');
      chip.classList.remove('warn');
      this.ui['btn-enter-xr'].classList.remove('hidden');
    } else {
      chip.textContent = 'WebXR non disponibile in questo browser';
      chip.classList.remove('ok');
      chip.classList.add('warn');
      this.ui['btn-enter-xr'].classList.add('hidden');
    }
  }

  setView(view) {
    document.body.dataset.view = view;
    this.ui['boot-screen'].classList.toggle('hidden', view !== 'boot');
    this.ui['library-screen'].classList.toggle('hidden', view !== 'library');
    this.ui['viewer-ui'].classList.toggle('hidden', view !== 'viewer');
    if (view !== 'viewer') this.closeDrawer();
    document.body.dataset.mode = this.navMode;
    document.body.dataset.tool = this.tool || '';
  }

  setLibraryBusy(busy) {
    this.ui['btn-import'].disabled = busy;
    this.ui['btn-load-demo-empty'].disabled = busy;
    this.ui['url-input'].disabled = busy;
  }

  async refreshLibrary() {
    try {
      this.models = await store.listModels();
    } catch (_) {
      this.models = [];
    }
    this.renderLibrary();
  }

  async renderLibrary() {
    const grid = this.ui['library-grid'];
    const empty = this.ui['library-empty'];
    const models = this.models || [];
    empty.classList.toggle('hidden', models.length > 0);
    grid.classList.toggle('hidden', models.length === 0);

    if (models.length) {
      grid.innerHTML = models
        .map((m) => {
          const meta = m.meta || {};
          const facts = [];
          if (meta.triangles) facts.push(`${fmtInt(meta.triangles)} triangoli`);
          if (meta.nodes) facts.push(`${fmtInt(meta.nodes)} nodi`);
          if (meta.materials) facts.push(`${fmtInt(meta.materials)} materiali`);
          if (meta.textures) facts.push(`${fmtInt(meta.textures)} texture`);
          const ext = (meta.extensionsUsed || []).filter((e) => e === 'KHR_draco_mesh_compression' || e === 'EXT_meshopt_compression' || e === 'KHR_texture_basisu');
          const thumb = m.thumbnail
            ? `<img src="${m.thumbnail}" alt="Miniatura di ${escapeHtml(m.name)}" loading="lazy" />`
            : `<div class="empty-thumb"></div>`;
          return `
            <article class="model-card" data-id="${escapeHtml(m.id)}">
              <div class="model-thumb">
                ${thumb}
                <span class="badge">GLB</span>
              </div>
              <div class="model-body">
                <h3>${escapeHtml(m.name || 'Senza nome')}</h3>
                <div class="model-meta">${store.formatBytes(m.size || 0)} · ${store.formatDate(m.date)}</div>
                <div class="model-facts">
                  ${facts.map((f) => `<span class="fact">${escapeHtml(f)}</span>`).join('')}
                  ${ext.map((e) => `<span class="fact">${escapeHtml(extensionLabel(e))}</span>`).join('')}
                </div>
              </div>
              <div class="model-actions">
                <button class="btn btn-primary" type="button" data-action="open">Apri nel visore</button>
                <button class="btn btn-danger" type="button" data-action="delete" aria-label="Elimina ${escapeHtml(m.name || 'modello')}" title="Elimina modello">Elimina</button>
              </div>
            </article>`;
        })
        .join('');
    } else {
      grid.innerHTML = '';
    }

    const est = await store.storageEstimate();
    if (est && est.usage) {
      this.ui['storage-info'].textContent = `Spazio usato sul dispositivo: ${store.formatBytes(est.usage)}`;
    } else {
      this.ui['storage-info'].textContent = 'Archivio locale del browser';
    }
    this.ui['btn-load-demo-empty'].disabled = !!this.importing;
  }

  /* ———————————————————————————— Caricamento modelli ———————————————————————————— */

  showLoading(title, kicker = 'Caricamento modello') {
    this.ui['loading-kicker'].textContent = kicker;
    this.ui['loading-title'].textContent = title;
    this.ui['loading-step'].textContent = 'Apertura del file…';
    this.ui['loading-step'].classList.remove('hidden');
    this.ui['loading-percent'].textContent = '0%';
    this.ui['loading-percent'].classList.remove('hidden');
    this.ui['loading-bar'].style.width = '0%';
    this.ui.track.classList.remove('hidden');
    this.ui.spinner.classList.remove('hidden');
    this.ui['loading-error'].classList.add('hidden');
    this.ui['btn-error-close'].classList.remove('hidden');
    this.ui['loading-overlay'].classList.remove('hidden');
  }

  setLoading(frac, step) {
    const pct = clamp(Math.round(frac * 100), 0, 100);
    this.ui['loading-bar'].style.width = `${pct}%`;
    this.ui['loading-percent'].textContent = `${pct}%`;
    if (step) this.ui['loading-step'].textContent = step;
  }

  showErrorOverlay(err) {
    const { title, message } = toFriendlyError(err);
    this.ui['loading-overlay'].classList.remove('hidden');
    this.ui['loading-kicker'].textContent = 'Problema con il modello';
    this.ui['loading-title'].textContent = title;
    this.ui['loading-step'].classList.add('hidden');
    this.ui['loading-percent'].classList.add('hidden');
    this.ui['loading-bar'].style.width = '0%';
    this.ui.track.classList.add('hidden');
    this.ui.spinner.classList.add('hidden');
    this.ui['error-title'].textContent = title;
    this.ui['error-message'].textContent = message;
    this.ui['loading-error'].classList.remove('hidden');
    this.setLibraryBusy(false);
    this.setBusy(false);
  }

  hideLoading() {
    this.ui['loading-overlay'].classList.add('hidden');
    this.ui['loading-error'].classList.add('hidden');
    this.ui.spinner.classList.remove('hidden');
    this.ui.track.classList.remove('hidden');
    this.ui['loading-step'].classList.remove('hidden');
    this.ui['loading-percent'].classList.remove('hidden');
    this.setLibraryBusy(false);
    this.setBusy(false);
  }

  setBusy(v) {
    this.importing = !!v;
    this.setLibraryBusy(v);
  }

  async fetchArrayBufferWithProgress(url, onProgress, { sameOrigin = false } = {}) {
    let res;
    try {
      // Per il modello di prova servono i cookie della stessa origine (utile anche dietro accessi protetti).
      // Per i link esterni niente credenziali: il server deve autorizzare la lettura (CORS).
      res = sameOrigin
        ? await fetch(url, { credentials: 'same-origin' })
        : await fetch(url, { credentials: 'omit', mode: 'cors', cache: 'no-store' });
    } catch (err) {
      throw new ModelError(
        'Download non riuscito',
        'Non è stato possibile scaricare il link. Controlla la connessione e che il server autorizzi la lettura del file (CORS).'
      );
    }
    if (!res.ok) {
      const messages = {
        400: 'Il server ha rifiutato la richiesta (errore 400).',
        401: 'Il link richiede un accesso. Usa un link pubblico o autorizzato.',
        403: 'Il server non permette di scaricare il file (errore 403).',
        404: 'Il file non esiste a questo indirizzo (errore 404). Controlla il link.',
        500: 'Il server del link ha un problema (errore 500). Riprova più tardi.',
      };
      throw new ModelError('Download non riuscito', messages[res.status] || `Il server ha risposto con errore ${res.status}.`);
    }
    const total = Number(res.headers.get('content-length')) || 0;
    if (total > MAX_FILE_BYTES) {
      throw new ModelError('File troppo pesante', `Il file è grande ${(total / 1048576).toFixed(0)} MB e supera il limite di ${Math.round(MAX_FILE_BYTES / 1048576)} MB.`);
    }
    if (!res.body || !res.body.getReader) {
      const ab = await res.arrayBuffer();
      onProgress(1, ab.byteLength, total || ab.byteLength);
      return ab;
    }
    const reader = res.body.getReader();
    const chunks = [];
    let received = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      received += value.byteLength;
      if (received > MAX_FILE_BYTES) {
        try { await reader.cancel(); } catch (_) { /* ignora */ }
        throw new ModelError('File troppo pesante', `Il file supera il limite di ${Math.round(MAX_FILE_BYTES / 1048576)} MB.`);
      }
      onProgress(total ? Math.min(received / total, 0.995) : 0, received, total);
    }
    const out = new Uint8Array(received);
    let offset = 0;
    for (const chunk of chunks) {
      out.set(chunk, offset);
      offset += chunk.byteLength;
    }
    onProgress(1, received, total || received);
    return out.buffer;
  }

  isValidUrl(value) {
    try {
      const u = new URL(value);
      return u.protocol === 'http:' || u.protocol === 'https:';
    } catch (_) {
      return false;
    }
  }

  async importFromFile(file) {
    if (this.importing) return;
    this.setBusy(true);
    this.showLoading('Importazione del modello', 'Nuovo modello');
    try {
      if (!file) throw new ModelError('Nessun file', 'Non è stato scelto alcun file.');
      if (!/\.glb$/i.test(file.name)) {
        throw new ModelError('Formato non supportato', 'Questa versione apre solo file in formato GLB (.glb). I file SKP saranno gestiti in una fase successiva.');
      }
      if (file.size === 0) throw new ModelError('File vuoto', 'Il file selezionato è vuoto.');
      if (file.size > MAX_FILE_BYTES) {
        throw new ModelError('File troppo pesante', `Il file pesa ${store.formatBytes(file.size)} e supera il limite di ${Math.round(MAX_FILE_BYTES / 1048576)} MB.`);
      }
      this.setLoading(0.02, 'Lettura del file…');
      const buffer = await store.readBlobWithProgress(file, (f) => this.setLoading(0.02 + f * 0.23, 'Lettura del file…'));
      const record = await this.processAndStore(buffer, { name: file.name.replace(/\.glb$/i, ''), source: 'file' });
      this.hideLoading();
      await this.refreshLibrary();
      if (file.size > WARN_FILE_BYTES) {
        this.toast(`File grande (${store.formatBytes(file.size)}): sul visore potrebbe essere meno fluido.`);
      }
      await this.openModel(record);
    } catch (err) {
      console.warn('Importazione non riuscita:', err);
      this.showErrorOverlay(err);
    }
  }

  async importFromUrl(url) {
    if (this.importing) return;
    const clean = String(url || '').trim();
    if (!this.isValidUrl(clean)) {
      this.setBusy(true);
      this.showLoading('Download del modello', 'Da link diretto');
      this.showErrorOverlay(new ModelError('Link non valido', 'Inserisci un indirizzo completo che inizi con https:// o http://.'));
      return;
    }
    this.setBusy(true);
    this.showLoading('Download del modello', 'Da link diretto');
    try {
      this.setLoading(0, 'Connessione al server…');
      const buffer = await this.fetchArrayBufferWithProgress(clean, (f, received, total) => {
        const frac = f * 0.42;
        const step = total
          ? `Download in corso… ${store.formatBytes(received)} di ${store.formatBytes(total)}`
          : `Download in corso… ${store.formatBytes(received)}`;
        this.setLoading(frac, step);
      });
      let name = 'Modello da link';
      try {
        const u = new URL(clean);
        const last = decodeURIComponent(u.pathname.split('/').filter(Boolean).pop() || '');
        if (last) name = last.replace(/\.glb$/i, '');
      } catch (_) { /* ignora */ }
      const record = await this.processAndStore(buffer, { name, source: clean });
      this.hideLoading();
      await this.refreshLibrary();
      if (buffer.byteLength > WARN_FILE_BYTES) this.toast(`File grande (${store.formatBytes(buffer.byteLength)}): sul visore potrebbe essere meno fluido.`);
      await this.openModel(record);
    } catch (err) {
      console.warn('Download non riuscito:', err);
      this.showErrorOverlay(err);
    }
  }

  async processAndStore(buffer, { name, source, id = null }) {
    // Controllo rapido prima della decodifica: un JSON non valido non deve nemmeno partire.
    const parseStage = (step) => this.setLoading(0.56, step);
    this.setLoading(0.48, 'Controllo del file…');
    const parsed = await parseGlb(buffer, { renderer: this.renderer, onStage: parseStage, fileName: name });
    this.setLoading(0.86, 'Creazione della miniatura…');
    await new Promise((r) => setTimeout(r, 0));

    const thumb = createThumbnail(parsed.scene, 480, 300);
    const meta = parsed.stats;
    let finalName = name || 'Modello';
    const m = meta.bbox.size;
    const record = {
      id: id || store.makeId(),
      name: finalName,
      size: buffer.byteLength,
      date: Date.now(),
      source: source || 'file',
      thumbnail: thumb,
      blob: new Blob([buffer], { type: 'model/gltf-binary' }),
      meta: {
        triangles: meta.triangles,
        drawCalls: meta.drawCalls,
        nodes: meta.nodes,
        meshes: meta.meshes,
        materials: meta.materials,
        textures: meta.textures,
        cameras: meta.cameras,
        lights: meta.lights,
        instances: meta.instancedMeshes,
        extrasObjects: meta.extrasObjects,
        extrasMaterials: meta.extrasMaterials,
        extensionsUsed: meta.extensionsUsed,
        extensionsRequired: meta.extensionsRequired,
        generator: meta.generator,
        size: [m[0], m[1], m[2]],
      },
    };
    this.setLoading(0.95, 'Salvataggio nella libreria…');
    try {
      await store.putModel(record);
      store.requestPersistentStorage();
    } catch (err) {
      throw new ModelError('Salvataggio non riuscito', 'Il modello è stato letto, ma non c’è spazio sufficiente nell’archivio del browser. Elimina qualche modello e riprova.');
    }
    this.setLoading(1, 'Completato');
    return record;
  }

  async importDemo({ open = true } = {}) {
    const existing = this.models.find((m) => m.id === 'demo-showroom' || m.source === 'demo');
    if (existing) {
      if (open) await this.openModel(existing);
      return existing;
    }
    if (this.importing) return null;
    this.setBusy(true);
    this.showLoading('Caricamento del modello di prova', 'Showroom');
    try {
      this.setLoading(0.02, 'Lettura del modello di prova…');
      const buffer = await this.fetchArrayBufferWithProgress('./models/showroom.glb', (f) => this.setLoading(0.02 + f * 0.42, 'Lettura del modello di prova…'), { sameOrigin: true });
      const record = await this.processAndStore(buffer, { name: 'Showroom (modello di prova)', source: 'demo', id: 'demo-showroom' });
      this.hideLoading();
      await this.refreshLibrary();
      if (open) await this.openModel(record);
      return record;
    } catch (err) {
      console.warn('Modello di prova non caricato:', err);
      this.showErrorOverlay(err);
      return null;
    }
  }

  async openModel(record) {
    if (!record || !record.blob) {
      this.toast('Il modello non è disponibile nella libreria.');
      return;
    }
    if (this.renderer.xr.isPresenting) {
      this.toast('Esci dalla sessione VR prima di cambiare modello.');
      return;
    }
    this.closeDrawer();
    this.showLoading(record.name || 'Modello', 'Apertura modello');
    try {
      this.setLoading(0.02, 'Lettura del file salvato…');
      const buffer = await store.readBlobWithProgress(record.blob, (f) => this.setLoading(0.02 + f * 0.2, 'Lettura del file salvato…'));
      this.setLoading(0.24, 'Controllo e decodifica…');
      const parsed = await parseGlb(buffer, { renderer: this.renderer, onStage: (step) => this.setLoading(0.56, step), fileName: record.name });
      this.setLoading(0.8, 'Ottimizzazione in memoria…');
      await new Promise((r) => setTimeout(r, 0));
      this.mountModel(record, parsed);
      this.setLoading(1, 'Pronto');
      await new Promise((r) => setTimeout(r, 120));
      this.hideLoading();
      this.setView('viewer');
      this.maybeShowTutorial();
      this.refreshAllUi();
      if (record.size > WARN_FILE_BYTES) {
        this.toast(`Modello grande (${store.formatBytes(record.size)}): controlla la fluidità sul visore.`);
      }
      this._lastInfoRay = 0;
    } catch (err) {
      console.warn('Apertura non riuscita:', err);
      this.disposeModel();
      this.showErrorOverlay(err);
    }
  }

  async deleteRecord(id) {
    const rec = this.models.find((m) => m.id === id);
    if (!rec) return;
    if (this.currentRecord && this.currentRecord.id === id) {
      this.toast('Chiudi il modello prima di eliminarlo.');
      return;
    }
    const ok = window.confirm(`Eliminare “${rec.name}”? Il file verrà tolto dalla libreria del visore.`);
    if (!ok) return;
    try {
      await store.deleteModel(id);
      await this.refreshLibrary();
      this.toast('Modello eliminato.');
    } catch (err) {
      this.toast('Eliminazione non riuscita.');
    }
  }

  backToLibrary() {
    if (this.renderer.xr.isPresenting) return;
    this.closeDrawer();
    this.tutorialClose();
    this.setView('library');
    this.refreshLibrary();
  }

  /* ———————————————————————————— Metodi completati nelle sezioni successive ———————————————————————————— */

  /* ———————————————————————————— Montaggio e ottimizzazione ———————————————————————————— */

  mountModel(record, parsed) {
    this.disposeModel();
    this.currentRecord = record;
    this.modelStats = parsed.stats;
    this.tree = parsed.tree;
    this.prefs = store.loadModelPrefs(record.id);
    this.prefs.scale = clamp(Number(this.prefs.scale) || 1, 0.05, 20);
    this.prefs.yawDeg = Number(this.prefs.yawDeg) || 0;
    this.prefs.views = Array.isArray(this.prefs.views) ? this.prefs.views : [];
    this.prefs.hidden = Array.isArray(this.prefs.hidden) ? this.prefs.hidden : [];

    const scene = parsed.scene;
    this.modelRoot = scene;
    this.alignRoot.add(scene);
    this.stageRoot.position.set(0, 0, 0);
    this.stageRoot.rotation.set(0, 0, 0);
    this.stageRoot.scale.set(1, 1, 1);
    this.stageRoot.updateMatrixWorld(true);

    // Allineamento di base: pavimento a quota 0, centro orizzontale nell'origine.
    scene.updateMatrixWorld(true);
    const baseBox = new THREE.Box3().setFromObject(scene);
    const baseCenter = baseBox.getCenter(new THREE.Vector3());
    scene.position.x -= baseCenter.x;
    scene.position.y -= baseBox.min.y;
    scene.position.z -= baseCenter.z;
    scene.updateMatrixWorld(true);

    const maxAniso = Math.min(4, this.renderer.capabilities.getMaxAnisotropy());
    const seenMaterials = new Set();
    this.allMeshes = [];
    this.modelLights = [];
    this.activeMeshes = [];
    scene.traverse((obj) => {
      if (obj.isMesh) {
        this.allMeshes.push(obj);
        obj.castShadow = false;
        obj.receiveShadow = true;
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const mat of mats) {
          if (!mat || seenMaterials.has(mat)) continue;
          seenMaterials.add(mat);
          for (const key of Object.keys(mat)) {
            const val = mat[key];
            if (val && val.isTexture) val.anisotropy = maxAniso;
          }
        }
      } else if (obj.isLight) {
        this.modelLights.push(obj);
        if (!this.defaultLightIntensities.has(obj)) this.defaultLightIntensities.set(obj, obj.intensity);
      }
    });

    // Applica la correzione salvata prima di costruire collisioni e punto di partenza.
    this.applyAlignTransform();

    // Ripristina mostra/nascondi salvato.
    for (const node of this.tree.nodes) node.object.visible = true;
    for (const path of this.prefs.hidden) {
      const node = this.tree.byPath.get(path);
      if (node && node.id !== 0) node.object.visible = false;
    }

    this.applyModelLights();
    this.buildRaycastAcceleration();
    this.buildColliders();
    this.updateColliderActive();
    this.persistHidden(false);
    this.applyShadowState();
    this.refreshCameraViews();

    // Stato pulito.
    this.navMode = 'walk';
    this.tool = 'none';
    this.info = null;
    this.infoPinned = false;
    this.hoverInfo = null;
    this.selectedBoxHelper.visible = false;
    this.clearMeasureVisuals();
    this.measurePoints = [];
    this.measure = { count: 0, text: '', detail: '' };
    this.closePanel();
    this.ui['hud-info'].classList.add('hidden');
    this.ui['hud-measure'].classList.add('hidden');
    this.ui['hud-tabletop'].classList.add('hidden');
    this.tabletop.active = false;
    this.tabletop.entryLocal = null;
    this.tableHint.sprite.visible = false;
    this.tableMarker.visible = false;
    this.pedestal.visible = false;
    this.teleportMarker.visible = false;

    const spawn = this.findAutoSpawn();
    this.startPose = { ...spawn };
    this.desktopPitch = 0;
    this.teleportTo(spawn.x, spawn.z, spawn.floorY, spawn.yaw, { silent: true });
    this.updateSunTarget();
    this.updateHeader();
    this.refreshViews();
    this.syncControls();
    this.refreshModeUi();
    this.refreshToolUi();
    this._fpsAccum = 0;
    this._fpsFrames = 0;
    this._lastInfoRay = 0;
    console.info('[Casa VR] Modello montato', {
      triangles: this.modelStats.triangles,
      drawCalls: this.modelStats.drawCalls,
      nodes: this.modelStats.nodes,
      textures: this.modelStats.textures,
      colliders: this.colliders.length,
      spawn,
      bbox: this.modelStats.bbox.size,
    });
  }

  disposeModel() {
    if (this.selectedBoxHelper) this.selectedBoxHelper.visible = false;
    if (this.tableHint) this.tableHint.sprite.visible = false;
    if (this.tableMarker) this.tableMarker.visible = false;
    if (this.pedestal) this.pedestal.visible = false;
    if (this.teleportMarker) this.teleportMarker.visible = false;
    if (this.panel) this.closePanel();
    if (this.measureGroup) this.clearMeasureVisuals();

    if (this.modelRoot) {
      const geos = new Set();
      const mats = new Set();
      const texs = new Set();
      this.modelRoot.traverse((obj) => {
        if (obj.geometry) geos.add(obj.geometry);
        const ms = Array.isArray(obj.material) ? obj.material : obj.material ? [obj.material] : [];
        for (const m of ms) {
          mats.add(m);
          for (const key of Object.keys(m)) {
            const val = m[key];
            if (val && val.isTexture) texs.add(val);
          }
        }
      });
      this.alignRoot.remove(this.modelRoot);
      for (const g of geos) {
        try {
          if (typeof g.disposeBoundsTree === 'function') g.disposeBoundsTree();
          g.dispose();
        } catch (_) { /* ignora */ }
      }
      for (const m of mats) {
        try { m.dispose(); } catch (_) { /* ignora */ }
      }
      for (const t of texs) {
        try { t.dispose(); } catch (_) { /* ignora */ }
      }
    }

    this.modelRoot = null;
    this.currentRecord = null;
    this.tree = null;
    this.modelStats = null;
    this.allMeshes = [];
    this.activeMeshes = [];
    this.colliders = [];
    this.activeColliders = [];
    this.glbCameras = [];
    this.cameraViews = [];
    this.viewsAll = [];
    this.modelLights = [];
    this.info = null;
    this.measurePoints = [];
    this.measure = { count: 0, text: '', detail: '' };
    this.tabletop.active = false;
    this.tabletop.entryLocal = null;
    this.stageRoot.position.set(0, 0, 0);
    this.stageRoot.rotation.set(0, 0, 0);
    this.stageRoot.scale.set(1, 1, 1);
    if (this.alignRoot) {
      this.alignRoot.position.set(0, 0, 0);
      this.alignRoot.rotation.set(0, 0, 0);
      this.alignRoot.scale.set(1, 1, 1);
    }
  }

  applyAlignTransform() {
    this.alignRoot.position.set(0, 0, 0);
    this.alignRoot.rotation.set(0, (Number(this.prefs.yawDeg) || 0) * DEG, 0);
    this.alignRoot.scale.setScalar(clamp(Number(this.prefs.scale) || 1, 0.05, 20));
    this.alignRoot.updateMatrixWorld(true);
  }

  applyModelLights() {
    // Le luci punctual del GLB restano attive; la nostra luce uniforme garantisce una base leggibile.
    for (const light of this.modelLights) light.visible = true;
    if (this.ground) this.ground.position.y = this.currentAlignedBox().min.y - 0.06;
  }

  currentAlignedBox() {
    this.alignRoot.updateMatrixWorld(true);
    return new THREE.Box3().setFromObject(this.alignRoot);
  }

  /* ———————————————————————————— Collisioni ———————————————————————————— */

  /** Prepara l'accelerazione delle intersezioni per info e misure (geometrie condivise: una BVH per geometria). */
  buildRaycastAcceleration() {
    let built = 0;
    let tris = 0;
    const started = performance.now();
    for (const mesh of this.allMeshes) {
      const geom = mesh.geometry;
      if (!geom || !geom.getAttribute('position')) continue;
      if (geom.boundsTree) continue;
      try {
        geom.boundsTree = new MeshBVH(geom, { maxLeafTris: 12 });
        const index = geom.getIndex();
        tris += index ? index.count / 3 : geom.getAttribute('position').count / 3;
        built++;
      } catch (err) {
        console.warn('[Casa VR] BVH non creata per una geometria:', err);
      }
    }
    console.info(`[Casa VR] Raycast accelerato: ${built} geometrie, ${Math.round(tris)} triangoli, ${Math.round(performance.now() - started)} ms`);
  }

  buildColliders() {
    this.colliders = [];
    let triTotal = 0;
    const started = performance.now();
    for (const mesh of this.allMeshes) {
      const bbox = new THREE.Box3().setFromObject(mesh);
      const s = bbox.getSize(new THREE.Vector3());
      const horiz = Math.max(s.x, s.z);
      // Muri, pavimenti, soffitti, scale e strutture grandi. Gli arredi piccoli restano attraversabili.
      const structural = (horiz >= 2.2 && s.y >= 0.1) || (s.y >= 2.0 && horiz >= 0.42);
      if (!structural) continue;
      const geom = mesh.geometry;
      if (!geom || !geom.getAttribute('position')) continue;
      try {
        if (!geom.boundsTree) geom.boundsTree = new MeshBVH(geom, { maxLeafTris: 12 });
        this.colliders.push(mesh);
        const index = geom.getIndex();
        triTotal += index ? index.count / 3 : geom.getAttribute('position').count / 3;
      } catch (err) {
        console.warn('[Casa VR] Collisore saltato:', err);
      }
    }
    console.info(`[Casa VR] Collisioni: ${this.colliders.length} mesh, ${Math.round(triTotal)} triangoli, ${Math.round(performance.now() - started)} ms`);
  }

  isChainVisible(obj) {
    let cur = obj;
    while (cur) {
      if (cur.visible === false) return false;
      if (cur === this.alignRoot) break;
      cur = cur.parent;
    }
    return true;
  }

  updateColliderActive() {
    this.activeColliders = this.colliders.filter((m) => this.isChainVisible(m));
    this.activeMeshes = this.allMeshes.filter((m) => this.isChainVisible(m));
  }

  collideRay(origin, dir, far) {
    if (!this.activeColliders.length) return null;
    this.rayCollide.set(origin, dir);
    this.rayCollide.far = far;
    this.rayCollide.near = 0;
    this.rayCollide.camera = null;
    const hits = this.rayCollide.intersectObjects(this.activeColliders, false);
    return hits.length ? hits[0] : null;
  }

  hitNormal(hit) {
    if (!hit || !hit.face) return UP.clone();
    return hit.face.normal.clone().transformDirection(hit.object.matrixWorld).normalize();
  }

  floorFromHits(x, z, fromY, far) {
    if (!this.activeColliders.length) return null;
    const origin = new THREE.Vector3(x, fromY, z);
    this.rayCollide.set(origin, new THREE.Vector3(0, -1, 0));
    this.rayCollide.far = far;
    this.rayCollide.near = 0;
    const hits = this.rayCollide.intersectObjects(this.activeColliders, false);
    for (const hit of hits) {
      const n = this.hitNormal(hit);
      if (n.y > 0.55) return hit;
    }
    return null;
  }

  /** Cerca un pavimento vicino a refY, salendo al massimo di "up" e scendendo di "down". */
  findFloorAt(x, z, refY, { up = STEP_HEIGHT, down = 1.25 } = {}) {
    const hit = this.floorFromHits(x, z, refY + up, up + down);
    return hit ? hit.point.y : null;
  }

  positionBlocked(x, z, feetY) {
    if (!this.activeColliders.length) return false;
    const origin = new THREE.Vector3();
    const dir = new THREE.Vector3();
    const far = BODY_RADIUS + 0.035;
    const heights = [0.36, 1.05, 1.55];
    for (const h of heights) {
      origin.set(x, feetY + h, z);
      for (let k = 0; k < 6; k++) {
        const a = (k * Math.PI) / 3;
        dir.set(Math.cos(a), 0, Math.sin(a));
        if (this.collideRay(origin, dir, far)) return true;
      }
    }
    return false;
  }

  tryStep(x, z, feetY) {
    if (this.positionBlocked(x, z, feetY)) return null;
    const floor = this.findFloorAt(x, z, feetY);
    if (floor === null) return null;
    if (floor - feetY > STEP_HEIGHT) return null;
    if (feetY - floor > 0.62) return null;
    return floor;
  }

  moveWalk(dx, dz) {
    if (Math.abs(dx) < 1e-6 && Math.abs(dz) < 1e-6) return;
    if (this.settings.walkThrough) {
      const nx = this.feetX + dx;
      const nz = this.feetZ + dz;
      const floor = this.findFloorAt(nx, nz, this.feetY, { up: STEP_HEIGHT, down: 2.4 });
      this.feetX = nx;
      this.feetZ = nz;
      if (floor !== null) this.feetY = floor;
      this.player.position.x = nx;
      this.player.position.z = nz;
      this.applyPlayerHeight();
      return;
    }
    const length = Math.hypot(dx, dz);
    const steps = Math.max(1, Math.ceil(length / 0.045));
    const sx = dx / steps;
    const sz = dz / steps;
    for (let i = 0; i < steps; i++) {
      const fx = this.feetX + sx;
      const fz = this.feetZ + sz;
      let floor = this.tryStep(fx, fz, this.feetY);
      let nx = fx;
      let nz = fz;
      if (floor === null) {
        // Scivola lungo il muro: prima solo asse X, poi solo asse Z.
        floor = this.tryStep(this.feetX + sx, this.feetZ, this.feetY);
        if (floor !== null) {
          nx = this.feetX + sx;
          nz = this.feetZ;
        } else {
          floor = this.tryStep(this.feetX, this.feetZ + sz, this.feetY);
          if (floor !== null) {
            nx = this.feetX;
            nz = this.feetZ + sz;
          }
        }
      }
      if (floor === null) break;
      this.feetX = nx;
      this.feetZ = nz;
      this.feetY = floor;
    }
    this.player.position.x = this.feetX;
    this.player.position.z = this.feetZ;
    this.applyPlayerHeight();
  }

  /** Trova un punto di partenza calpestabile, con spazio intorno e una buona visuale. */
  findAutoSpawn() {
    const box = this.currentAlignedBox();
    const size = box.getSize(new THREE.Vector3());
    const center = box.getCenter(new THREE.Vector3());
    const fallback = { x: center.x, z: center.z, floorY: box.min.y, yaw: 0 };
    if (!this.activeColliders.length) return fallback;

    const step = clamp(Math.min(size.x, size.z) / 14, 0.55, 1.0);
    const margin = 0.45;
    const dirs = [];
    for (let k = 0; k < 8; k++) {
      const a = (k * Math.PI) / 4;
      dirs.push(new THREE.Vector3(Math.cos(a), 0, Math.sin(a)));
    }
    let best = null;
    const dbg = { total: 0, noFloor: 0, badHeight: 0, upBlocked: 0, clearFailed: 0, ok: 0, samples: [] };
    // Si parte poco sopra il pavimento del piano terra: così non si scambiano i tavoli per pavimenti.
    const topY = box.min.y + 0.68;
    const downFar = 1.15;
    for (let x = box.min.x + margin; x <= box.max.x - margin; x += step) {
      for (let z = box.min.z + margin; z <= box.max.z - margin; z += step) {
        dbg.total++;
        const fh = this.floorFromHits(x, z, topY, downFar);
        if (!fh) {
          dbg.noFloor++;
          continue;
        }
        let fy = fh.point.y;
        if (fy < box.min.y - 0.02 || fy > box.min.y + 0.55) {
          dbg.badHeight++;
          continue;
        }
        // Prende lo strato di pavimento più alto (massetto, parquet, tappeto) entro 35 cm.
        const finish = this.findFloorAt(x, z, fy + 0.02, { up: 0.32, down: 0.62 });
        if (finish !== null && finish >= fy - 0.02 && finish <= fy + 0.35) fy = finish;
        // Controllo aria sopra la testa: parte sopra eventuali strati bassi del pavimento.
        const upHit = this.collideRay(new THREE.Vector3(x, fy + 0.45, z), UP, 1.65);
        if (upHit) {
          dbg.upBlocked++;
          if (dbg.samples.length < 6) {
            dbg.samples.push({ x: +x.toFixed(2), z: +z.toFixed(2), why: 'up', fy: +fy.toFixed(2), rawFy: +fh.point.y.toFixed(2), upY: +upHit.point.y.toFixed(2), upD: +upHit.distance.toFixed(2), upName: upHit.object.name });
          }
          continue;
        }
        let minClear = 1.3;
        let sum = 0;
        let ok = true;
        let blockedBy = 0;
        const o = new THREE.Vector3(x, fy + 0.95, z);
        for (const d of dirs) {
          const hit = this.collideRay(o, d, 1.4);
          const dist = hit ? Math.min(hit.distance, 1.3) : 1.3;
          if (dist < 0.32) {
            ok = false;
            blockedBy = dist;
            break;
          }
          minClear = Math.min(minClear, dist);
          sum += dist;
        }
        if (!ok) {
          dbg.clearFailed++;
          if (dbg.samples.length < 5) dbg.samples.push({ x: +x.toFixed(2), z: +z.toFixed(2), why: 'clear', d: +blockedBy.toFixed(2) });
          continue;
        }
        dbg.ok++;
        const centerDist = Math.hypot(x - center.x, z - center.z);
        const score = sum + minClear * 0.6 - centerDist * 1.35;
        if (!best || score > best.score) best = { x, z, floorY: fy, score };
      }
    }
    this._spawnDebug = dbg;
    if (!best) {
      const fh = this.floorFromHits(center.x, center.z, topY, downFar);
      if (fh) fallback.floorY = fh.point.y;
      console.warn('[Casa VR] Punto di partenza automatico non trovato, uso il centro.', dbg);
      return fallback;
    }

    // Direzione iniziale: quella con la veduta più ampia (tre raggi vicini),
    // non il corridoio più lungo. Così si apre una stanza e non un muro o un passaggio stretto.
    let bestYaw = 0;
    let bestView = -1;
    const eye = new THREE.Vector3(best.x, best.floorY + 1.0, best.z);
    for (let k = 0; k < 24; k++) {
      const a = (k / 24) * Math.PI * 2;
      let viewScore = 0;
      for (const off of [-0.27, 0, 0.27]) {
        const aa = a + off;
        const dir = new THREE.Vector3(-Math.sin(aa), 0, -Math.cos(aa));
        const hit = this.collideRay(eye, dir, 6.5);
        viewScore += hit ? Math.min(hit.distance, 6.5) : 6.5;
      }
      if (viewScore > bestView) {
        bestView = viewScore;
        bestYaw = a;
      }
    }
    return { x: best.x, z: best.z, floorY: best.floorY, yaw: bestYaw };
  }

  /* ———————————————————————————— Posizione e movimento ———————————————————————————— */

  isXR() {
    return !!(this.renderer && this.renderer.xr && this.renderer.xr.isPresenting);
  }

  applyPlayerHeight() {
    if (this.isXR()) {
      this.player.position.y = this.feetY + (this.settings.eyeHeight - EYE_BASE);
    } else {
      this.player.position.y = this.feetY;
      this.camera.position.set(0, this.settings.eyeHeight, 0);
    }
  }

  getHeadWorldPosition(out = new THREE.Vector3()) {
    return this.camera.getWorldPosition(out);
  }

  getHeadWorldQuaternion(out = new THREE.Quaternion()) {
    return this.camera.getWorldQuaternion(out);
  }

  teleportTo(x, z, floorY, yaw, { silent = false } = {}) {
    this.feetX = x;
    this.feetZ = z;
    this.feetY = floorY;
    this.player.position.x = x;
    this.player.position.z = z;
    if (typeof yaw === 'number') this.player.rotation.y = yaw;
    this.applyPlayerHeight();
    this.desktopPitch = 0;
    if (!this.isXR()) {
      this.camera.rotation.x = 0;
      this.camera.rotation.y = 0;
      this.camera.rotation.z = 0;
    }
    this.teleportMarker.visible = false;
    if (!silent) this.pulseHaptic('right', 0.35, 30);
  }

  rotatePlayer(angle, { flash = false, haptic = false } = {}) {
    if (this.tabletop.active) return;
    if (this.isXR()) {
      const head = this.getHeadWorldPosition();
      const px = head.x;
      const pz = head.z;
      const relX = px - this.player.position.x;
      const relZ = pz - this.player.position.z;
      const c = Math.cos(angle);
      const s = Math.sin(angle);
      this.player.position.x = px - (relX * c + relZ * s);
      this.player.position.z = pz - (-relX * s + relZ * c);
      this.player.rotation.y += angle;
      this.feetX = this.player.position.x;
      this.feetZ = this.player.position.z;
    } else {
      this.player.rotation.y += angle;
    }
    if (flash) this._snapFlash = 0.22;
    if (haptic) this.pulseHaptic('right', 0.28, 22);
  }

  returnToStart() {
    if (!this.currentRecord) return;
    if (this.tabletop.active) this.exitTabletop({ restore: false });
    this.closePanel();
    this.teleportTo(this.startPose.x, this.startPose.z, this.startPose.floorY, this.startPose.yaw, { silent: true });
    this.desktopPitch = 0;
    this.toast('Sei tornato al punto di partenza.');
    this.pulseHaptic('left', 0.3, 30);
  }

  setNavMode(mode) {
    if (this.tabletop.active) return;
    if (!['walk', 'teleport', 'fly'].includes(mode)) return;
    if (mode === this.navMode) return;
    const prev = this.navMode;
    if (prev === 'fly' && mode !== 'fly') {
      const floor = this.findFloorAt(this.feetX, this.feetZ, this.feetY, { up: 0.4, down: 8 });
      if (floor !== null) {
        this.feetY = floor;
        this.applyPlayerHeight();
      }
    }
    this.navMode = mode;
    this.teleportMarker.visible = false;
    this.refreshModeUi();
    this.refreshPanel();
    if (this.isXR()) this.pulseHaptic('left', 0.25, 20);
  }

  cycleNavMode() {
    const order = ['walk', 'teleport', 'fly'];
    const next = order[(order.indexOf(this.navMode) + 1) % order.length];
    this.setNavMode(next);
    this.toast(`Modalità: ${next === 'walk' ? 'Cammina' : next === 'teleport' ? 'Teletrasporto' : 'Volo'}`);
  }

  /* ———————————————————————————— Correzione modello ———————————————————————————— */

  changeScale(delta) {
    if (!this.currentRecord) return;
    const next = clamp(Math.round(((Number(this.prefs.scale) || 1) + delta) * 100) / 100, 0.05, 20);
    if (next === this.prefs.scale) return;
    this.prefs.scale = next;
    this.applyCorrection();
  }

  changeYaw(delta) {
    if (!this.currentRecord) return;
    this.prefs.yawDeg = (((Number(this.prefs.yawDeg) || 0) + delta) % 360 + 360) % 360;
    this.applyCorrection();
  }

  resetCorrection() {
    if (!this.currentRecord) return;
    this.prefs.scale = 1;
    this.prefs.yawDeg = 0;
    this.applyCorrection();
  }

  applyCorrection() {
    if (!this.modelRoot) return;
    if (this.tabletop.active) this.exitTabletop({ restore: false });
    const wasPanel = this.panel.visible;
    const wasPage = this.panel.page;
    this.applyAlignTransform();
    this.updateColliderActive();
    this.refreshCameraViews();
    this.updateSunTarget();
    this.updateHeader();
    this.syncControls();
    this.refreshViews();
    this.updateActiveCollidersAndMaybeInfo();

    // Il punto di partenza viene ricalcolato sulla nuova geometria.
    const spawn = this.findAutoSpawn();
    this.startPose = { ...spawn };
    this.teleportTo(spawn.x, spawn.z, spawn.floorY, spawn.yaw, { silent: true });
    store.saveModelPrefs(this.currentRecord.id, this.prefs);
    this.updateScaleUi();
    if (wasPanel && this.isXR()) {
      // Il pannello era ancorato al punto precedente: lo riapro davanti all'utente.
      this.openPanel(wasPage);
    } else {
      this.refreshPanel();
    }
    this.toast(`Modello corretto: scala ${Math.round(this.prefs.scale * 100)}%, rotazione ${Math.round(this.prefs.yawDeg)}°.`);
  }

  updateActiveCollidersAndMaybeInfo() {
    if (this.info && this.info.obj && !this.isChainVisible(this.info.obj)) {
      this.info = null;
      this.infoPinned = false;
      this.hoverInfo = null;
      this.selectedBoxHelper.visible = false;
      this.updateInfoHud();
    }
  }

  /* ———————————————————————————— Livelli ———————————————————————————— */

  persistHidden(save = true) {
    if (!this.tree || !this.prefs) return 0;
    const hidden = [];
    for (const node of this.tree.nodes) {
      if (node.id !== 0 && node.object.visible === false) hidden.push(node.path);
    }
    this.prefs.hidden = hidden;
    this.hiddenCount = hidden.length;
    if (save && this.currentRecord) store.saveModelPrefs(this.currentRecord.id, this.prefs);
    return hidden.length;
  }

  toggleNode(nodeId) {
    if (!this.tree) return;
    const node = this.tree.byId.get(nodeId);
    if (!node || node.id === 0) return;
    node.object.visible = !node.object.visible;
    this.updateColliderActive();
    this.persistHidden(true);
    this.updateActiveCollidersAndMaybeInfo();
    this.renderLayersTree();
    this.refreshPanel();
    this.renderViewsListIfChanged?.();
  }

  showAllNodes() {
    if (!this.tree) return;
    for (const node of this.tree.nodes) node.object.visible = true;
    this.updateColliderActive();
    this.persistHidden(true);
    this.updateActiveCollidersAndMaybeInfo();
    this.renderLayersTree();
    this.refreshPanel();
  }

  /* ———————————————————————————— Viste ———————————————————————————— */

  refreshCameraViews() {
    const views = [];
    if (this.modelRoot) {
      this.alignRoot.updateMatrixWorld(true);
      const p = new THREE.Vector3();
      const q = new THREE.Quaternion();
      this.alignRoot.traverse((obj) => {
        if (!obj.isCamera) return;
        obj.getWorldPosition(p);
        obj.getWorldQuaternion(q);
        views.push({
          id: `cam-${views.length}`,
          custom: false,
          name: `Camera GLB: ${obj.name || 'Camera ' + (views.length + 1)}`,
          position: p.toArray(),
          quaternion: q.toArray(),
        });
      });
    }
    this.glbCameras = views;
    this.cameraViews = views;
  }

  refreshViews() {
    const custom = (this.prefs.views || []).map((v) => ({ ...v, custom: true }));
    this.viewsAll = [...this.cameraViews, ...custom];
    this.renderViewsList();
    this.refreshPanel();
  }

  saveCurrentView() {
    if (!this.currentRecord || this.tabletop.active) {
      this.toast('Esci dalla vista plastico per salvare una vista.');
      return;
    }
    const p = this.getHeadWorldPosition();
    const q = this.getHeadWorldQuaternion().normalize();
    const n = (this.prefs.views.length || 0) + 1;
    const view = {
      id: store.makeId(),
      custom: true,
      name: `Vista ${n}`,
      position: [p.x, p.y, p.z],
      quaternion: [q.x, q.y, q.z, q.w],
      floorY: this.feetY,
      createdAt: Date.now(),
    };
    this.prefs.views.push(view);
    store.saveModelPrefs(this.currentRecord.id, this.prefs);
    this.refreshViews();
    this.toast(`“${view.name}” salvata.`);
    this.pulseHaptic('right', 0.3, 25);
  }

  deleteSavedView(id) {
    if (!this.currentRecord) return;
    this.prefs.views = this.prefs.views.filter((v) => v.id !== id);
    store.saveModelPrefs(this.currentRecord.id, this.prefs);
    this.refreshViews();
    this.toast('Vista eliminata.');
  }

  applyView(view) {
    if (!view) return;
    if (this.tabletop.active) this.exitTabletop({ restore: false });
    this.closePanel();
    const q = new THREE.Quaternion().fromArray(view.quaternion);
    const e = new THREE.Euler().setFromQuaternion(q, 'YXZ');
    const yaw = Math.atan2(-new THREE.Vector3(0, 0, -1).applyQuaternion(q).x, -new THREE.Vector3(0, 0, -1).applyQuaternion(q).z);
    const pitch = clamp(e.x, -1.25, 1.25);
    const [x, y, z] = view.position;
    let floor = null;
    if (typeof view.floorY === 'number') {
      floor = this.findFloorAt(x, z, view.floorY, { up: 0.3, down: 0.9 });
    }
    if (floor === null) {
      floor = this.findFloorAt(x, z, y - 0.15, { up: 0.8, down: 5.5 });
    }
    if (floor === null) floor = typeof view.floorY === 'number' ? view.floorY : this.feetY;
    this.teleportTo(x, z, floor, yaw, { silent: true });
    this.desktopPitch = pitch;
    if (!this.isXR()) this.camera.rotation.x = pitch;
    this.toast(`Vista: ${view.name}`);
    this.pulseHaptic('right', 0.3, 25);
  }

  /* ———————————————————————————— Info e misure ———————————————————————————— */

  setTool(tool, { toggle = true } = {}) {
    const wanted = tool || 'none';
    let next = wanted;
    if (toggle && wanted !== 'none' && this.tool === wanted) next = 'none';
    if (next !== 'none' && this.tabletop.active) this.exitTabletop({ restore: true });
    if (next !== this.tool) {
      this.infoPinned = false;
      this.hoverInfo = null;
      if (this.tool === 'info' || next !== 'info') {
        if (next === 'none' || next === 'measure') {
          this.info = null;
          this.selectedBoxHelper.visible = false;
        }
      }
    }
    this.tool = next;
    this.refreshToolUi();
    this.refreshPanel();
  }

  hitToInfo(hit) {
    if (!hit || !hit.object || !this.tree) return null;
    const obj = hit.object;
    const node = this.tree.byObject.get(obj);
    let name = node ? node.name : obj.name || 'Oggetto';
    if (node && node.parentId >= 0 && /^(Mesh|Primitive)[_ ]?\d+$/i.test(name)) {
      const parent = this.tree.byId.get(node.parentId);
      if (parent) name = parent.name;
    }
    const box = new THREE.Box3().setFromObject(obj);
    const size = box.getSize(new THREE.Vector3());
    const dimsText = `${fmtDec(size.x)} × ${fmtDec(size.y)} × ${fmtDec(size.z)} m`;
    let extras = flattenExtras(getExtras(obj));
    if (!extras.length) {
      const mat = Array.isArray(obj.material) ? obj.material[0] : obj.material;
      if (mat) {
        const me = getExtras(mat);
        if (Object.keys(me).length) extras = flattenExtras(me, 'materiale');
      }
    }
    return {
      obj,
      nodeId: node ? node.id : -1,
      name,
      dimsText,
      extrasText: extras,
      meshCount: node ? node.subtreeMeshes : 1,
      box,
    };
  }

  setInfo(info, { pinned = false } = {}) {
    this.info = info;
    if (info) {
      this.selectedBox.copy(info.box);
      this.selectedBoxHelper.visible = this.tool === 'info';
    } else {
      this.selectedBoxHelper.visible = false;
    }
    if (pinned) this.infoPinned = !!info;
    this.updateInfoHud();
    if (this.panel.visible && this.panel.page === 'info') this.panel.redraw();
  }

  clearInfo() {
    this.infoPinned = false;
    this.hoverInfo = null;
    this.setInfo(null);
  }

  handleInfoRay(raycaster) {
    if (this.tool !== 'info' || !this.activeMeshes.length) return null;
    if (this.infoPinned) return this.info;
    raycaster.far = 25;
    const hits = raycaster.intersectObjects(this.activeMeshes, false);
    this._lastToolHitDistance = hits.length ? hits[0].distance : 0;
    if (hits.length) {
      const info = this.hitToInfo(hits[0]);
      this.hoverInfo = info;
      this.setInfo(info);
      return info;
    }
    this.hoverInfo = null;
    this.setInfo(null);
    return null;
  }

  lockInfoFromRay(raycaster) {
    if (this.tool !== 'info' || !this.activeMeshes.length) return;
    raycaster.far = 25;
    const hits = raycaster.intersectObjects(this.activeMeshes, false);
    if (hits.length) {
      const info = this.hitToInfo(hits[0]);
      this.setInfo(info, { pinned: true });
      if (info) {
        this.toast('Oggetto fissato. Premi di nuovo il grilletto su un altro oggetto per cambiare.');
        this.pulseHaptic('right', 0.3, 25);
      }
    } else {
      this.clearInfo();
    }
  }

  updateInfoHud() {
    const card = this.ui['hud-info'];
    const active = this.tool === 'info' && !!this.currentRecord;
    card.classList.toggle('hidden', !active);
    if (!active) return;
    const info = this.info;
    this.ui['info-name'].textContent = info ? info.name : 'Punta un oggetto';
    this.ui['info-dims'].textContent = info ? `L × A × P: ${info.dimsText}` : 'Ingombro: —';
        const ex = this.ui['info-extras'];
    if (info && info.extrasText && info.extrasText.length) {
      ex.innerHTML = info.extrasText
        .slice(0, 8)
        .map((t) => {
          const idx = t.indexOf(': ');
          const key = idx > 0 ? t.slice(0, idx) : 'extra';
          const val = idx > 0 ? t.slice(idx + 2) : t;
          return `<div><dt>${escapeHtml(key)}</dt><dd>${escapeHtml(val)}</dd></div>`;
        })
        .join('');
    } else {
      ex.innerHTML = `<div><dt>extras</dt><dd>${info ? 'Nessun dato extras su questo oggetto' : '—'}</dd></div>`;
    }
  }

  addMeasurePoint(point) {
    if (!point) return;
    if (this.measurePoints.length >= 2) {
      this.measurePoints = [];
      this.clearMeasureVisuals();
    }
    this.measurePoints.push(point.clone());
    if (this.measurePoints.length === 1) {
      this.measure = { count: 1, text: '', detail: 'Secondo punto' };
    } else {
      const d = this.measurePoints[0].distanceTo(this.measurePoints[1]);
      this.measure = { count: 2, text: `${fmtDec(d, 2)} m`, detail: `${Math.round(d * 100)} cm` };
      this.pulseHaptic('right', 0.4, 30);
    }
    this.renderMeasureVisuals();
    this.updateMeasureHud();
    if (this.panel.visible && this.panel.page === 'measure') this.panel.redraw();
  }

  measureFromRay(raycaster) {
    if (this.tool !== 'measure' || !this.activeMeshes.length) return;
    raycaster.far = 30;
    const hits = raycaster.intersectObjects(this.activeMeshes, false);
    if (hits.length) {
      this.addMeasurePoint(hits[0].point);
    } else {
      this.toast('Nessuna superficie colpita. Punta un pavimento, un muro o un oggetto.');
    }
  }

  clearMeasureVisuals() {
    if (this.measureLabel && this.measureLabel.sprite) this.measureLabel.sprite.visible = false;
    if (!this.measureGroup) return;
    for (const child of [...this.measureGroup.children]) {
      this.measureGroup.remove(child);
      if (child.geometry) child.geometry.dispose();
      if (child.material) child.material.dispose();
    }
  }

  renderMeasureVisuals() {
    this.clearMeasureVisuals();
    if (!this.measurePoints.length) return;
    const lineMat = new THREE.LineBasicMaterial({ color: 0x7ad9c4, depthTest: false, transparent: true, opacity: 0.98, toneMapped: false });
    const dotMat = new THREE.MeshBasicMaterial({ color: 0xffb257, depthTest: false, transparent: true, opacity: 1, toneMapped: false });
    const addDot = (p, radius = 0.022) => {
      const m = new THREE.Mesh(new THREE.SphereGeometry(radius, 16, 12), dotMat);
      m.position.copy(p);
      m.renderOrder = 52;
      this.measureGroup.add(m);
    };
    addDot(this.measurePoints[0], 0.026);
    if (this.measurePoints.length >= 2) {
      const p2 = this.measurePoints[1];
      addDot(p2, 0.026);
      const geo = new THREE.BufferGeometry().setFromPoints([this.measurePoints[0], p2]);
      const line = new THREE.Line(geo, lineMat);
      line.renderOrder = 51;
      this.measureGroup.add(line);

      const d = this.measurePoints[0].distanceTo(p2);
      const mid = this.measurePoints[0].clone().add(p2).multiplyScalar(0.5);
      mid.y += 0.08;
      this.measureLabel.sprite.position.copy(mid);
      this.measureLabel.sprite.visible = true;
      const ctx = this.measureLabel.canvas.getContext('2d');
      const c = this.measureLabel.canvas;
      ctx.clearRect(0, 0, c.width, c.height);
      ctx.fillStyle = 'rgba(13,22,33,0.92)';
      ctx.strokeStyle = '#ffb257';
      ctx.lineWidth = 4;
      const r = 26;
      ctx.beginPath();
      ctx.moveTo(16 + r, 16);
      ctx.arcTo(c.width - 16, 16, c.width - 16, c.height - 16, r);
      ctx.arcTo(c.width - 16, c.height - 16, 16, c.height - 16, r);
      ctx.arcTo(16, c.height - 16, 16, 16, r);
      ctx.arcTo(16, 16, c.width - 16, 16, r);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.textAlign = 'center';
      ctx.fillStyle = '#f6f0e5';
      ctx.font = '800 70px "Segoe UI", system-ui, sans-serif';
      ctx.fillText(`${fmtDec(d, 2)} m`, c.width / 2, 94);
      ctx.fillStyle = '#7ad9c4';
      ctx.font = '700 46px "Segoe UI", system-ui, sans-serif';
      ctx.fillText(`${Math.round(d * 100)} cm`, c.width / 2, 158);
      this.measureLabel.texture.needsUpdate = true;
    }
  }

  resetMeasure() {
    this.measurePoints = [];
    this.measure = { count: 0, text: '', detail: '' };
    this.clearMeasureVisuals();
    this.updateMeasureHud();
    if (this.panel.visible && this.panel.page === 'measure') this.panel.redraw();
  }

  updateMeasureHud() {
    const box = this.ui['hud-measure'];
    const active = this.tool === 'measure' && !!this.currentRecord;
    box.classList.toggle('hidden', !active);
    if (!active) return;
    const m = this.measure;
    if (m.count >= 2) {
      this.ui['measure-value'].textContent = `${m.text} · ${m.detail}`;
      this.ui['measure-detail'].textContent = 'Grilletto su un nuovo punto per ricominciare.';
    } else if (m.count === 1) {
      this.ui['measure-value'].textContent = 'Primo punto fissato';
      this.ui['measure-detail'].textContent = 'Punta il secondo punto e premi il grilletto. Distanza in metri e centimetri.';
    } else {
      this.ui['measure-value'].textContent = 'Punta una superficie e premi il grilletto';
      this.ui['measure-detail'].textContent = 'La distanza apparirà qui, in metri e centimetri.';
    }
  }

  /* ———————————————————————————— Luci e ombre ———————————————————————————— */

  sunDirection() {
    const az = (Number(this.settings.sunAzimuth) || 0) * DEG;
    const el = 52 * DEG;
    return new THREE.Vector3(Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el));
  }

  updateSunTarget() {
    const box = new THREE.Box3();
    if (this.currentRecord) {
      box.setFromObject(this.stageRoot);
    } else {
      box.set(new THREE.Vector3(-3, 0, -3), new THREE.Vector3(3, 3, 3));
    }
    const center = box.getCenter(new THREE.Vector3());
    const size = box.getSize(new THREE.Vector3());
    const radius = Math.max(1, Math.max(size.x, size.y, size.z) * 0.62);
    const dir = this.sunDirection();
    this.sun.target.position.copy(center);
    this.sun.position.copy(center).addScaledVector(dir, Math.max(24, radius * 2.4));
    this.sun.target.updateMatrixWorld();
    const cam = this.sun.shadow.camera;
    cam.left = -radius;
    cam.right = radius;
    cam.top = radius;
    cam.bottom = -radius;
    cam.near = 0.5;
    cam.far = Math.max(60, radius * 6);
    cam.updateProjectionMatrix();
    this.sun.shadow.bias = -0.0005;
    this.sun.shadow.normalBias = Math.max(0.02, radius * 0.003);
  }

  applySettings(save = true) {
    const s = this.settings;
    s.eyeHeight = clamp(Number(s.eyeHeight) || EYE_BASE, 0.9, 2.1);
    s.sunIntensity = clamp(Number(s.sunIntensity) || 0, 0, 200);
    s.sunAzimuth = ((Number(s.sunAzimuth) || 0) % 360 + 360) % 360;
    this.hemi.intensity = 1.22;
    this.ambient.intensity = 0.5;
    this.sun.intensity = this.sunBaseIntensity * (s.sunIntensity / 100);
    this.applyShadowState();
    this.updateSunTarget();
    if (this.currentRecord) this.applyPlayerHeight();
    this.syncSettingsUi();
    if (save) store.saveSettings(s);
  }

  applyShadowState() {
    const on = !!this.settings.shadows;
    this.sun.castShadow = on;
    const size = this.isXR() ? 1024 : 2048;
    if (this.sun.shadow.mapSize.x !== size) {
      this.sun.shadow.mapSize.set(size, size);
      if (this.sun.shadow.map) {
        this.sun.shadow.map.dispose();
        this.sun.shadow.map = null;
      }
    }
    if (this.allMeshes) for (const m of this.allMeshes) m.castShadow = on;
    if (this.ground) this.ground.receiveShadow = true;
    this.scene.traverse((o) => {
      if (o.isMesh && o !== this.ground && !this.allMeshes.includes(o)) o.receiveShadow = true;
    });
    if (on) this.updateSunTarget();
  }

  /* ———————————————————————————— Interfaccia ———————————————————————————— */

  updateHeader() {
    if (!this.currentRecord) return;
    this.ui['topbar-name'].textContent = this.currentRecord.name;
    const st = this.modelStats;
    if (st) {
      this.ui['topbar-meta'].textContent =
        `${fmtInt(st.triangles)} triangoli · ${fmtInt(st.nodes)} nodi · ${fmtInt(st.drawCalls)} chiamate di disegno · ${store.formatBytes(this.currentRecord.size || 0)}`;
    }
  }

  refreshAllUi() {
    this.updateHeader();
    this.updateScaleUi();
    this.syncSettingsUi();
    this.renderViewsList();
    this.renderLayersTree();
    this.refreshModeUi();
    this.refreshToolUi();
    this.updateActiveCollidersAndMaybeInfo();
  }

  refreshModeUi() {
    document.body.dataset.mode = this.navMode;
    const labels = { walk: 'Cammina', teleport: 'Teletrasporto', fly: 'Volo' };
    this.ui['mode-badge'].textContent = labels[this.navMode];
    for (const b of [...this.ui.drawerModes, ...this.ui.dockModes]) {
      b.classList.toggle('active', b.dataset.mode === this.navMode);
    }
    if (this.navMode !== 'teleport') this.teleportMarker.visible = false;
  }

  refreshToolUi() {
    document.body.dataset.tool = this.tool === 'none' ? '' : this.tool;
    for (const b of this.ui.dockTools) b.classList.toggle('active', b.dataset.tool === this.tool);
    this.ui['hud-info'].classList.toggle('hidden', this.tool !== 'info' || !this.currentRecord);
    this.ui['hud-measure'].classList.toggle('hidden', this.tool !== 'measure' || !this.currentRecord);
    this.selectedBoxHelper.visible = this.tool === 'info' && !!this.info;
    this.updateInfoHud();
    this.updateMeasureHud();
    document.body.dataset.tool = this.tool === 'none' ? '' : this.tool;
  }

  syncSettingsUi() {
    const s = this.settings;
    if (!this.ui['opt-eye-height']) return;
    this.ui['opt-eye-height'].value = String(s.eyeHeight);
    this.ui['out-eye-height'].textContent = `${fmtDec(s.eyeHeight, 2)} m`;
    this.ui['opt-snap-turn'].checked = !!s.snapTurn;
    this.ui['opt-vignette'].checked = !!s.vignette;
    this.ui['opt-sun'].value = String(s.sunIntensity);
    this.ui['out-sun'].textContent = `${Math.round(s.sunIntensity)}%`;
    this.ui['opt-sun-dir'].value = String(s.sunAzimuth);
    this.ui['out-sun-dir'].textContent = `${Math.round(s.sunAzimuth)}°`;
    this.ui['opt-shadows'].checked = !!s.shadows;
    this.ui['opt-walkthrough'].checked = !!s.walkThrough;
  }

  syncControls() {
    this.syncSettingsUi();
    this.updateScaleUi();
    this.refreshModeUi();
    this.refreshToolUi();
  }

  updateScaleUi() {
    if (!this.ui['out-scale']) return;
    if (!this.currentRecord) return;
    const box = this.currentAlignedBox();
    const s = box.getSize(new THREE.Vector3());
    this.ui['out-scale'].textContent = `${Math.round((this.prefs.scale || 1) * 100)}% · ${fmtDim(s.x)} × ${fmtDim(s.y)} × ${fmtDim(s.z)} m`;
    this.ui['out-rotation'].textContent = `${Math.round(((this.prefs.yawDeg || 0) % 360 + 360) % 360)}° attorno all’asse verticale`;
  }

  renderViewsList() {
    const host = this.ui['views-list'];
    if (!host) return;
    const views = this.viewsAll || [];
    if (!views.length) {
      const hasCams = this.glbCameras && this.glbCameras.length;
      host.innerHTML = `<div class="empty-note">${hasCams ? 'Nessuna vista disponibile.' : 'Questo GLB non contiene camere. Salva la posizione attuale per creare la prima vista.'}</div>`;
      return;
    }
    host.innerHTML = views
      .map(
        (v) => `
        <div class="view-row">
          <button class="view-go" type="button" data-view-id="${escapeHtml(v.id)}" title="${escapeHtml(v.name)}">
            ${escapeHtml(v.name)}<small>${v.custom ? 'tua' : 'GLB'}</small>
          </button>
          ${v.custom ? `<button class="icon-btn" type="button" data-view-delete="${escapeHtml(v.id)}" aria-label="Elimina ${escapeHtml(v.name)}" title="Elimina vista">×</button>` : ''}
        </div>`
      )
      .join('');
  }

  renderViewsListIfChanged() {
    /* segnaposto: le viste non dipendono dai livelli */
  }

  renderLayersTree() {
    const host = this.ui['layers-tree'];
    if (!host) return;
    if (!this.tree) {
      host.innerHTML = '';
      return;
    }
    if (!this._uiExpanded) {
      this._uiExpanded = new Set();
      this._uiCollapsed = new Set();
    }
    const rows = [];
    const isExp = (node) => {
      if (!node.children.length) return false;
      // La radice resta sempre aperta (non compare come riga): così si vedono subito i gruppi principali.
      const auto = node.depth <= 1 || (node.children.length === 1 && node.meshCount === 0 && !node.isMesh);
      return !this._uiCollapsed.has(node.id) && (this._uiExpanded.has(node.id) || auto);
    };
    const walk = (node) => {
      for (const child of node.children) {
        if (rows.length >= 600) return;
        rows.push(child);
        if (isExp(child)) walk(child);
      }
    };
    walk(this.tree.root);

    const hiddenCache = new Map();
    const hasHiddenAncestor = (node) => {
      let p = node.parentId;
      while (p >= 0) {
        if (hiddenCache.has(p)) {
          if (hiddenCache.get(p)) return true;
          p = this.tree.byId.get(p).parentId;
          continue;
        }
        const pn = this.tree.byId.get(p);
        const val = pn ? pn.object.visible === false : false;
        hiddenCache.set(p, val);
        if (val) return true;
        p = pn ? pn.parentId : -1;
      }
      return false;
    };

    const scrollTop = host.scrollTop;
    host.innerHTML = rows
      .map((node) => {
        const depth = Math.min(Math.max(0, node.depth - 1), 8);
        const hasKids = node.children.length > 0;
        const expanded = isExp(node);
        const visible = node.object.visible !== false;
        const inherited = visible && hasHiddenAncestor(node);
        return `
          <div class="layer-row ${visible ? '' : 'off'} ${inherited ? 'ancestor-off' : ''}" data-node-id="${node.id}" style="padding-left:${depth * 13}px">
            <button class="layer-toggle ${hasKids ? '' : 'empty'}" type="button" data-layer-role="expand" tabindex="${hasKids ? '0' : '-1'}" aria-label="Apri o chiudi gruppo">${expanded ? '▾' : '▸'}</button>
            <button class="layer-check ${visible ? 'on' : ''}" type="button" data-layer-role="toggle" aria-label="${visible ? 'Nascondi' : 'Mostra'} ${escapeHtml(node.name)}">${visible ? '✓' : ''}</button>
            <button class="layer-name" type="button" data-layer-role="toggle" title="${escapeHtml(node.name)}">${escapeHtml(node.name)}</button>
            <span class="layer-count">${node.subtreeMeshes || ''}</span>
          </div>`;
      })
      .join('');
    if (rows.length >= 600) {
      host.insertAdjacentHTML('beforeend', '<div class="empty-note" style="margin:6px">Elenco limitato a 600 righe visibili. Chiudi qualche gruppo per vedere il resto.</div>');
    }
    host.scrollTop = scrollTop;
  }

  toggleLayerExpand(nodeId) {
    if (!this.tree) return;
    const node = this.tree.byId.get(nodeId);
    if (!node) return;
    if (!this._uiExpanded) {
      this._uiExpanded = new Set();
      this._uiCollapsed = new Set();
    }
    const auto = (node.depth <= 1 || (node.children.length === 1 && node.meshCount === 0 && !node.isMesh)) && !this._uiCollapsed.has(node.id) && !this._uiExpanded.has(node.id);
    const expanded = this._uiExpanded.has(node.id) || auto;
    if (expanded) {
      this._uiExpanded.delete(node.id);
      this._uiCollapsed.add(node.id);
    } else {
      this._uiCollapsed.delete(node.id);
      this._uiExpanded.add(node.id);
    }
    this.renderLayersTree();
  }

  openDrawer() {
    if (!this.currentRecord) return;
    this.ui['menu-drawer'].classList.remove('hidden');
    this.ui['menu-drawer'].scrollTop = 0;
    this.ui['drawer-backdrop'].classList.remove('hidden');
    this.ui['btn-menu'].setAttribute('aria-expanded', 'true');
    this.renderLayersTree();
    this.renderViewsList();
    this.syncControls();
  }

  closeDrawer() {
    if (!this.ui['menu-drawer']) return;
    this.ui['menu-drawer'].classList.add('hidden');
    this.ui['drawer-backdrop'].classList.add('hidden');
    this.ui['btn-menu'].setAttribute('aria-expanded', 'false');
  }

  toggleDrawer() {
    if (this.ui['menu-drawer'].classList.contains('hidden')) this.openDrawer();
    else this.closeDrawer();
  }

  toast(message, duration = 2800) {
    const host = this.ui.toasts;
    if (!host) return;
    const el = document.createElement('div');
    el.className = 'toast';
    el.textContent = message;
    host.appendChild(el);
    setTimeout(() => {
      el.classList.add('out');
      setTimeout(() => el.remove(), 280);
    }, duration);
  }

  /* ———————————————————————————— Guida ———————————————————————————— */

  initTutorial() {
    this._tutorialFirst = false;
  }

  maybeShowTutorial() {
    let seen = false;
    try {
      seen = localStorage.getItem('casa-vr:tutorial:v1') === '1';
    } catch (_) { /* ignora */ }
    if (!seen) this.openTutorial(true);
  }

  openTutorial(firstRun = false) {
    this._tutorialFirst = !!firstRun;
    this.ui['tutorial-title'].textContent = firstRun ? 'Benvenuto in Casa VR' : 'Guida ai comandi';
    this.ui['tutorial-lead'].textContent = firstRun
      ? 'Quattro cose da sapere prima di entrare. Puoi riaprire questa guida dal pulsante “Guida”.'
      : 'Ecco come muoverti e usare gli strumenti nel visore e sul computer.';
    this.ui['tutorial-close'].textContent = firstRun ? 'Inizia la visita' : 'Chiudi guida';
    this.ui['tutorial-x'].classList.toggle('hidden', firstRun);
    this.ui['tutorial-modal'].classList.remove('hidden');
  }

  tutorialClose() {
    this.ui['tutorial-modal'].classList.add('hidden');
    if (this._tutorialFirst) {
      try {
        localStorage.setItem('casa-vr:tutorial:v1', '1');
      } catch (_) { /* ignora */ }
    }
    this._tutorialFirst = false;
  }

  /* ———————————————————————————— Pannello VR ———————————————————————————— */

  refreshPanel() {
    if (this.panel && this.panel.visible) this.panel.redraw();
  }

  openPanel(page = 'home') {
    if (!this.currentRecord) return;
    this.panel.setVisible(false);
    this.panel.resetToHome();
    if (page && page !== 'home') this.panel.navigate(page);

    this.player.updateMatrixWorld(true);
    const head = this.getHeadWorldPosition(new THREE.Vector3());
    const q = this.getHeadWorldQuaternion(new THREE.Quaternion());
    const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(q);
    fwd.y = 0;
    if (fwd.lengthSq() < 1e-5) fwd.set(0, 0, -1);
    fwd.normalize();
    const pos = head.clone().addScaledVector(fwd, 0.95);
    pos.y = head.y - 0.06;
    this.panel.group.position.copy(pos);
    this.panel.group.lookAt(head.x, head.y - 0.06, head.z);
    this.panel.group.updateMatrixWorld(true);
    this.panel.setVisible(true);
    this.panel.hoverId = null;
    this.panel.redraw();
  }

  closePanel() {
    if (!this.panel) return;
    this.panel.setVisible(false);
    this.panel.hoverId = null;
    for (const c of this.xr.controllers) {
      if (c.line) c.line.visible = false;
    }
  }

  togglePanel() {
    if (this.panel.visible) {
      this.closePanel();
    } else {
      if (this.tabletop.active) this.exitTabletop({ restore: true });
      this.openPanel('home');
    }
  }

  getPanelState() {
    if (!this.currentRecord || !this.tree) return { ready: false };
    let dims = [0, 0, 0];
    try {
      const box = this.tabletop.active && this.tabletop.bbox ? this.tabletop.bbox : this.currentAlignedBox();
      const size = box.getSize(new THREE.Vector3());
      dims = [size.x, size.y, size.z];
    } catch (_) { /* ignora */ }
    return {
      ready: true,
      fps: this.fps,
      xr: this.isXR(),
      modelName: this.currentRecord.name,
      navMode: this.navMode,
      settings: this.settings,
      tool: this.tool,
      dims,
      cameras: this.glbCameras ? this.glbCameras.length : 0,
      savedCount: this.prefs.views ? this.prefs.views.length : 0,
      views: this.viewsAll || [],
      hiddenCount: this.hiddenCount || 0,
      tree: this.tree,
      scale: this.prefs.scale,
      yawDeg: this.prefs.yawDeg,
      isNodeVisible: (id) => {
        const n = this.tree.byId.get(id);
        return n ? n.object.visible !== false : true;
      },
      hasHiddenAncestor: (id) => {
        let n = this.tree.byId.get(id);
        let p = n ? n.parentId : -1;
        while (p >= 0) {
          const pn = this.tree.byId.get(p);
          if (pn && pn.object.visible === false) return true;
          p = pn ? pn.parentId : -1;
        }
        return false;
      },
      info: this.info
        ? {
            name: this.info.name,
            dimsText: this.info.dimsText,
            extrasText: this.info.extrasText,
            meshCount: this.info.meshCount,
          }
        : null,
      measure: { ...this.measure },
    };
  }

  onPanelPage(page) {
    if (page === 'info') this.setTool('info', { toggle: false });
    else if (page === 'measure') this.setTool('measure', { toggle: false });
    else this.setTool('none', { toggle: false });
    this.refreshPanel();
  }

  onPanelAction(id) {
    if (!id) return;
    if (id === 'close') {
      this.closePanel();
      return;
    }
    if (id.startsWith('go:')) {
      const page = id.slice(3);
      this.panel.navigate(page);
      this.onPanelPage(page);
      return;
    }
    if (id === 'back') {
      const prev = this.panel.back();
      this.onPanelPage(prev);
      return;
    }
    if (id === 'mode') {
      this.cycleNavMode();
      this.refreshPanel();
      return;
    }
    if (id === 'walkthrough') {
      this.settings.walkThrough = !this.settings.walkThrough;
      this.applySettings(true);
      this.toast(this.settings.walkThrough ? 'Attraversamento muri attivo.' : 'Collisioni riattivate.');
      this.refreshPanel();
      return;
    }
    if (id === 'home') {
      this.returnToStart();
      return;
    }
    if (id === 'tabletop') {
      this.closePanel();
      this.enterTabletop();
      return;
    }
    if (id.startsWith('eye:')) {
      const d = id.endsWith('+') ? 0.05 : -0.05;
      this.settings.eyeHeight = clamp(Math.round((this.settings.eyeHeight + d) * 100) / 100, 0.9, 2.1);
      this.applySettings(true);
      this.refreshPanel();
      return;
    }
    if (id === 'turn') {
      this.settings.snapTurn = !this.settings.snapTurn;
      this.applySettings(true);
      this.refreshPanel();
      return;
    }
    if (id === 'vignette') {
      this.settings.vignette = !this.settings.vignette;
      this.applySettings(true);
      this.refreshPanel();
      return;
    }
    if (id.startsWith('sun:')) {
      const d = id.endsWith('+') ? 10 : -10;
      this.settings.sunIntensity = clamp(Math.round((this.settings.sunIntensity + d) / 10) * 10, 0, 200);
      this.applySettings(true);
      this.refreshPanel();
      return;
    }
    if (id.startsWith('sundir:')) {
      const d = id.endsWith('+') ? 15 : -15;
      this.settings.sunAzimuth = (((this.settings.sunAzimuth + d) % 360) + 360) % 360;
      this.applySettings(true);
      this.refreshPanel();
      return;
    }
    if (id === 'shadows') {
      this.settings.shadows = !this.settings.shadows;
      this.applySettings(true);
      this.refreshPanel();
      return;
    }
    if (id === 'scale:-') return this.changeScale(-0.05);
    if (id === 'scale:+') return this.changeScale(0.05);
    if (id === 'rot:-') return this.changeYaw(-15);
    if (id === 'rot:+') return this.changeYaw(15);
    if (id === 'modelreset') return this.resetCorrection();
    if (id === 'saveView') {
      this.saveCurrentView();
      this.refreshPanel();
      return;
    }
    if (id === 'views:prev') {
      this.panel.viewPage = Math.max(0, this.panel.viewPage - 1);
      this.panel.redraw();
      return;
    }
    if (id === 'views:next') {
      this.panel.viewPage += 1;
      this.panel.redraw();
      return;
    }
    if (id.startsWith('viewdel:')) {
      this.deleteSavedView(id.slice(8));
      this.panel.redraw();
      return;
    }
    if (id.startsWith('view:')) {
      const view = this.viewsAll.find((v) => v.id === id.slice(5));
      this.applyView(view);
      return;
    }
    if (id === 'layers:prev') {
      this.panel.layerPage = Math.max(0, this.panel.layerPage - 1);
      this.panel.redraw();
      return;
    }
    if (id === 'layers:next') {
      this.panel.layerPage += 1;
      this.panel.redraw();
      return;
    }
    if (id.startsWith('expand:')) {
      this.panel.toggleExpand(Number(id.slice(7)));
      return;
    }
    if (id.startsWith('layer:')) {
      this.toggleNode(Number(id.slice(6)));
      return;
    }
    if (id === 'layershowall') {
      this.showAllNodes();
      this.panel.redraw();
      return;
    }
    if (id === 'measure:reset') {
      this.resetMeasure();
      return;
    }
  }

  /* ———————————————————————————— WebXR ———————————————————————————— */

  initXRControllers() {
    this.xr.controllers = [];
    for (let i = 0; i < 2; i++) {
      const targetRay = this.renderer.xr.getController(i);
      const grip = this.renderer.xr.getControllerGrip(i);
      targetRay.visible = false;
      grip.visible = false;
      this.player.add(targetRay);
      this.player.add(grip);

      const mat = new THREE.MeshStandardMaterial({ color: 0x263547, roughness: 0.55, metalness: 0.25 });
      const handle = new THREE.Mesh(new THREE.CylinderGeometry(0.019, 0.025, 0.115, 18), mat);
      handle.rotation.x = Math.PI / 2;
      handle.position.set(0, -0.005, -0.015);
      grip.add(handle);
      const ringMat = new THREE.MeshBasicMaterial({ color: 0xffb257, toneMapped: false });
      const ring = new THREE.Mesh(new THREE.TorusGeometry(0.026, 0.005, 8, 24), ringMat);
      ring.position.set(0, 0.028, -0.045);
      grip.add(ring);
      const tip = new THREE.Mesh(new THREE.SphereGeometry(0.013, 12, 10), ringMat);
      tip.position.set(0, 0.012, -0.04);
      grip.add(tip);

      const lineGeo = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, 0, -1)]);
      const lineMat = new THREE.LineBasicMaterial({ color: 0xffb257, transparent: true, opacity: 0.9, toneMapped: false, depthTest: false });
      const line = new THREE.Line(lineGeo, lineMat);
      line.scale.z = 1.2;
      line.frustumCulled = false;
      line.renderOrder = 35;
      line.visible = false;
      targetRay.add(line);

      const ctrl = { index: i, ray: targetRay, grip, line, source: null, handedness: null, prev: {} };
      targetRay.addEventListener('connected', (ev) => {
        ctrl.source = ev.data;
        ctrl.handedness = ev.data.handedness;
      });
      targetRay.addEventListener('disconnected', () => {
        ctrl.source = null;
        ctrl.handedness = null;
      });
      targetRay.addEventListener('selectstart', () => this.onXRSelect(ctrl));
      this.xr.controllers.push(ctrl);
    }
  }

  async enterXR() {
    if (!this.currentRecord) return;
    if (!this.xrSupported || !navigator.xr) {
      this.toast('Questo browser non supporta la realtà virtuale immersiva.');
      return;
    }
    if (this.xr.session) return;
    try {
      const session = await navigator.xr.requestSession('immersive-vr', {
        optionalFeatures: ['local-floor', 'bounded-floor', 'hand-tracking'],
      });
      this.xr.session = session;
      this.xr.active = true;
      this.xr.prev = {};
      session.addEventListener('end', () => this.onXRSessionEnd());
      if (this.tabletop.active) this.exitTabletop({ restore: true });
      this.closeDrawer();
      this.closePanel();
      await this.renderer.xr.setSession(session);
      for (const c of this.xr.controllers) {
        c.ray.visible = true;
        c.grip.visible = true;
        c.prev = {};
      }
      this.applyPlayerHeight();
      document.body.classList.add('in-xr');
      const startGuide = () => {
        if (!this.xr.active) return;
        let seen = false;
        try { seen = localStorage.getItem('casa-vr:guida-vr:v1') === '1'; } catch (_) { /* ignora */ }
        if (!seen) {
          this.openPanel('guide');
          try { localStorage.setItem('casa-vr:guida-vr:v1', '1'); } catch (_) { /* ignora */ }
        }
      };
      setTimeout(startGuide, 900);
      this.toast('Sessione VR avviata. Tasto Y per il menu.');
    } catch (err) {
      this.xr.session = null;
      this.xr.active = false;
      this.toast('Impossibile avviare la sessione VR. ' + (err && err.message ? err.message : ''));
    }
  }

  onXRSessionEnd() {
    this.xr.session = null;
    this.xr.active = false;
    this.closePanel();
    if (this.tabletop.active) this.exitTabletop({ restore: true });
    for (const c of this.xr.controllers) {
      c.ray.visible = false;
      c.grip.visible = false;
      c.line.visible = false;
      c.prev = {};
    }
    document.body.classList.remove('in-xr');
    setTimeout(() => {
      this.player.rotation.x = 0;
      this.player.rotation.z = 0;
      this.applyPlayerHeight();
      this.camera.rotation.x = this.desktopPitch || 0;
      this.camera.rotation.y = 0;
      this.camera.rotation.z = 0;
      this.refreshXRAvailability();
    }, 40);
  }

  pulseHaptic(hand = 'right', intensity = 0.3, ms = 25) {
    const session = this.xr.session;
    if (!session) return;
    try {
      for (const src of session.inputSources) {
        if (hand !== 'any' && src.handedness !== hand) continue;
        const act = src.gamepad && src.gamepad.hapticActuators && src.gamepad.hapticActuators[0];
        if (act && typeof act.pulse === 'function') {
          const p = act.pulse(intensity, ms);
          if (p && p.catch) p.catch(() => {});
        }
      }
    } catch (_) { /* feedback non disponibile */ }
  }

  xrRay(ctrl) {
    ctrl.ray.updateWorldMatrix(true, false);
    const origin = new THREE.Vector3().setFromMatrixPosition(ctrl.ray.matrixWorld);
    const quat = new THREE.Quaternion().setFromRotationMatrix(ctrl.ray.matrixWorld);
    const dir = new THREE.Vector3(0, 0, -1).applyQuaternion(quat).normalize();
    return { origin, dir, ray: new THREE.Ray(origin.clone(), dir.clone()) };
  }

  getXRInputSources() {
    const out = { left: null, right: null, any: null };
    const session = this.xr.session;
    if (!session) return out;
    for (const src of session.inputSources) {
      if (!src.gamepad) continue;
      if (src.handedness === 'left') out.left = src;
      else if (src.handedness === 'right') out.right = src;
      else if (!out.any) out.any = src;
    }
    return out;
  }

  xrStick(src) {
    if (!src || !src.gamepad) return { x: 0, y: 0 };
    const ax = src.gamepad.axes || [];
    let x = ax.length >= 4 ? ax[2] : ax[0] || 0;
    let y = ax.length >= 4 ? ax[3] : ax[1] || 0;
    const dz = 0.2;
    if (Math.abs(x) < dz) x = 0;
    if (Math.abs(y) < dz) y = 0;
    return { x, y };
  }

  xrEdge(hand, src, index) {
    const key = hand + ':' + index;
    let pressed = false;
    if (src && src.gamepad) {
      const btn = src.gamepad.buttons && src.gamepad.buttons[index];
      pressed = !!(btn && (btn.pressed || btn.value > 0.5));
    }
    const was = !!this.xr.prev[key];
    this.xr.prev[key] = pressed;
    return pressed && !was;
  }

  activeXRController() {
    const cs = this.xr.controllers;
    return cs.find((c) => c.handedness === 'right' && c.source) || cs.find((c) => c.handedness === 'left' && c.source) || cs.find((c) => c.source) || cs[0] || null;
  }

  panelHitFromRay(rayInfo) {
    if (!this.panel.visible) return null;
    this.panel.group.updateMatrixWorld(true);
    const rc = this.rayPointer;
    rc.set(rayInfo.origin, rayInfo.dir);
    rc.near = 0;
    rc.far = 4;
    rc.camera = null;
    const hits = rc.intersectObject(this.panel.mesh, false);
    return hits.length && hits[0].uv ? hits[0] : null;
  }

  onXRSelect(ctrl) {
    if (!this.xr.active) return;
    const r = this.xrRay(ctrl);
    if (this.panel.visible) {
      const hit = this.panelHitFromRay(r);
      if (hit) {
        this.panel.clickAt(hit.uv);
        this.pulseHaptic(ctrl.handedness || 'right', 0.35, 22);
      }
      return;
    }
    if (this.tabletop.active) {
      this.pickTabletopPoint(r.ray);
      return;
    }
    this.rayTool.set(r.origin, r.dir);
    this.rayTool.near = 0;
    this.rayTool.camera = null;
    if (this.tool === 'measure') {
      this.measureFromRay(this.rayTool);
      this._comfortActive = false;
      return;
    }
    if (this.tool === 'info') {
      this.lockInfoFromRay(this.rayTool);
      return;
    }
    if (this.navMode === 'teleport') {
      this.teleportFromRay(r.ray);
    }
  }

  updateXR(dt, time) {
    const sources = this.getXRInputSources();
    const left = sources.left || sources.any;
    const right = sources.right || sources.any;

    const yLeft = this.xrEdge('left', left, 5);
    const xLeft = this.xrEdge('left', left, 4);
    const bRight = this.xrEdge('right', right, 5);
    const aRight = this.xrEdge('right', right, 4);

    if (yLeft) {
      this.togglePanel();
      this._comfortActive = false;
      this.pulseHaptic('left', 0.25, 20);
      return;
    }
    if (xLeft && !this.panel.visible && !this.tabletop.active) {
      this.cycleNavMode();
      return;
    }
    if (bRight) {
      if (this.panel.visible) this.closePanel();
      else if (this.tabletop.active) this.exitTabletop({ restore: true });
      else this.returnToStart();
      return;
    }
    if (aRight) {
      if (this.panel.visible) {
        if (this.panel.hoverId) {
          const id = this.panel.hoverId;
          this.panel.hoverId = null;
          this.onPanelAction(id);
          this.pulseHaptic('right', 0.35, 22);
          return;
        }
      } else if (this.tabletop.active) {
        if (this.tabletop.entryLocal) this.enterTabletopPoint();
        return;
      } else if (this.tool === 'info') {
        const c = this.activeXRController();
        if (c) {
          const r = this.xrRay(c);
          this.rayTool.set(r.origin, r.dir);
          this.rayTool.near = 0;
          this.lockInfoFromRay(this.rayTool);
        }
        return;
      }
    }

    const active = this.activeXRController();
    const leftStick = this.xrStick(left);
    const rightStick = this.xrStick(right);

    if (this.panel.visible) {
      for (const c of this.xr.controllers) {
        if (!c.line) continue;
        c.line.visible = !!c.source && c === active;
        c.line.scale.z = 1.0;
      }
      if (active) {
        const r = this.xrRay(active);
        const hit = this.panelHitFromRay(r);
        if (hit) {
          this.panel.hoverAt(hit.uv);
          active.line.scale.z = Math.max(0.2, hit.distance);
          const hov = this.panel.hoverId;
          active.line.material.color.set(hov ? 0x7ad9c4 : 0xffb257);
        } else {
          this.panel.hoverAt(null);
          active.line.scale.z = 1.6;
          active.line.material.color.set(0xffb257);
        }
      }
      this._comfortActive = false;
      return;
    }

    if (this.tabletop.active) {
      if (leftStick.x) {
        this.tabletop.yaw -= leftStick.x * 1.8 * dt;
        this.updateTabletopTransform();
      }
      if (rightStick.y) {
        this.tabletop.zoom = clamp(this.tabletop.zoom * Math.exp(-rightStick.y * 1.35 * dt), 0.5, 2.6);
        this.updateTabletopTransform();
      }
      this.updateXRPointer(active, dt, time);
      this._comfortActive = false;
      return;
    }

    // Movimento
    const camQ = this.getHeadWorldQuaternion(new THREE.Quaternion());
    const fullFwd = new THREE.Vector3(0, 0, -1).applyQuaternion(camQ).normalize();
    const flatFwd = new THREE.Vector3(fullFwd.x, 0, fullFwd.z);
    if (flatFwd.lengthSq() < 1e-5) flatFwd.set(0, 0, -1);
    flatFwd.normalize();
    const rightFlat = new THREE.Vector3(-flatFwd.z, 0, flatFwd.x);

    if (this.navMode === 'walk') {
      const mx = leftStick.x;
      const my = -leftStick.y;
      if (mx || my) {
        const len = Math.hypot(mx, my);
        const nx = mx / Math.max(1, len);
        const ny = my / Math.max(1, len);
        const dx = (flatFwd.x * ny + rightFlat.x * nx) * WALK_SPEED * dt;
        const dz = (flatFwd.z * ny + rightFlat.z * nx) * WALK_SPEED * dt;
        this.moveWalk(dx, dz);
        this._comfortActive = true;
      }
    } else if (this.navMode === 'fly') {
      const mx = leftStick.x;
      const my = -leftStick.y;
      const vert = -rightStick.y;
      if (mx || my || vert) {
        const len = Math.max(1, Math.hypot(mx, my));
        const nx = mx / len;
        const ny = my / len;
        this.feetX += (fullFwd.x * ny + rightFlat.x * nx) * FLY_SPEED * dt;
        this.feetY += (fullFwd.y * ny + vert) * FLY_SPEED * dt;
        this.feetZ += (fullFwd.z * ny + rightFlat.z * nx) * FLY_SPEED * dt;
        this.feetY = clamp(this.feetY, -20, 120);
        this.player.position.x = this.feetX;
        this.player.position.z = this.feetZ;
        this.applyPlayerHeight();
        this._comfortActive = true;
      }
    }

    // Rotazione
    if (rightStick.x) {
      if (this.settings.snapTurn) {
        if (Math.abs(rightStick.x) > 0.62 && this._snapReady) {
          this.rotatePlayer(-Math.sign(rightStick.x) * SNAP_ANGLE, { flash: true, haptic: true });
          this._snapReady = false;
        }
      } else {
        this.rotatePlayer(-rightStick.x * TURN_SPEED * dt, { flash: true });
        this._comfortActive = true;
      }
    }
    if (Math.abs(rightStick.x) < 0.28) this._snapReady = true;

    this.updateXRPointer(active, dt, time);
  }

  updateXRPointer(active, dt, time) {
    for (const c of this.xr.controllers) {
      if (c.line) {
        c.line.visible = c === active && !!c.source;
        c.line.scale.z = 1.2;
        c.line.material.color.set(0xffb257);
      }
    }
    if (!active) return;
    const r = this.xrRay(active);
    let lineLen = 1.2;
    let lineColor = 0xffb257;
    this.rayTool.set(r.origin, r.dir);
    this.rayTool.near = 0;
    this.rayTool.camera = null;

    if (this.tool === 'info') {
      if (!this.infoPinned && time - this._lastInfoRay > 110) {
        this._lastInfoRay = time;
        this.handleInfoRay(this.rayTool);
      }
      if (!this.infoPinned && this._lastToolHitDistance > 0) lineLen = Math.min(this._lastToolHitDistance, 6);
      else lineLen = 1.6;
      lineColor = 0x7ad9c4;
      this.showTeleportTarget(null);
    } else if (this.tool === 'measure') {
      lineLen = 1.8;
      lineColor = 0x7ad9c4;
      this.showTeleportTarget(null);
    } else if (this.navMode === 'teleport') {
      const t = this.computeTeleportTarget(r.ray);
      this.showTeleportTarget(t);
      if (t) {
        lineLen = Math.min(t.distance, 12);
        lineColor = 0x7ad9c4;
      } else {
        lineLen = 2.4;
      }
    } else {
      this.showTeleportTarget(null);
    }
    active.line.scale.z = Math.max(0.15, lineLen);
    active.line.material.color.set(lineColor);
  }

  computeTeleportTarget(ray) {
    if (!this.activeColliders.length) return null;
    const rc = this.rayCollide;
    rc.set(ray.origin, ray.direction);
    rc.far = 14;
    rc.near = 0;
    rc.camera = null;
    const hits = rc.intersectObjects(this.activeColliders, false);
    for (const hit of hits) {
      const n = this.hitNormal(hit);
      if (n.y < 0.35) continue;
      const floor = this.findFloorAt(hit.point.x, hit.point.z, hit.point.y + 0.02, { up: 0.32, down: 0.75 });
      if (floor === null) continue;
      return { x: hit.point.x, z: hit.point.z, floorY: floor, distance: hit.distance };
    }
    return null;
  }

  showTeleportTarget(target) {
    if (target) {
      this._teleportTarget = target;
      this.teleportMarker.position.set(target.x, target.floorY + 0.012, target.z);
      this.teleportMarker.visible = this.navMode === 'teleport';
    } else {
      this._teleportTarget = null;
      this.teleportMarker.visible = false;
    }
  }

  teleportFromRay(ray) {
    const t = this.computeTeleportTarget(ray);
    if (!t) {
      this.toast('Punta un pavimento o una scala per il teletrasporto.');
      return false;
    }
    this.teleportTo(t.x, t.z, t.floorY, undefined, { silent: true });
    this.pulseHaptic('right', 0.35, 30);
    this.showTeleportTarget(null);
    return true;
  }

  /* ———————————————————————————— Vista plastico ———————————————————————————— */

  enterTabletop() {
    if (!this.currentRecord || this.tabletop.active) return;
    this.closePanel();
    this.setTool('none', { toggle: false });
    this.player.updateMatrixWorld(true);
    const head = this.getHeadWorldPosition(new THREE.Vector3());
    const q = this.getHeadWorldQuaternion(new THREE.Quaternion());
    const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(q);
    fwd.y = 0;
    if (fwd.lengthSq() < 1e-5) fwd.set(0, 0, -1);
    fwd.normalize();

    const box = this.currentAlignedBox();
    const size = box.getSize(new THREE.Vector3());
    const maxDim = Math.max(size.x, size.y, size.z, 0.1);
    const baseScale = 0.84 / maxDim;
    const baseY = this.feetY + 0.98;
    const cx = head.x + fwd.x * 1.02;
    const cz = head.z + fwd.z * 1.02;

    this.tabletop.saved = {
      x: this.feetX,
      z: this.feetZ,
      floorY: this.feetY,
      yaw: this.player.rotation.y,
      pitch: this.camera.rotation.x,
      navMode: this.navMode,
      xr: this.isXR(),
    };
    this.tabletop.active = true;
    this.tabletop.yaw = 0;
    this.tabletop.zoom = 1;
    this.tabletop.center.set(cx, baseY, cz);
    this.tabletop.baseY = baseY;
    this.tabletop.baseScale = baseScale;
    this.tabletop.bbox = box.clone();
    this.tabletop.entryLocal = null;

    // Toglie il tetto (o i solai superiori) per mostrare l'interno del plastico.
    this.tabletop.hiddenForCutaway = [];
    const topThreshold = box.min.y + size.y * 0.62;
    const minHoriz = Math.max(size.x, size.z) * 0.55;
    for (const m of this.colliders) {
      const mb = new THREE.Box3().setFromObject(m);
      const ms = mb.getSize(new THREE.Vector3());
      const horiz = Math.max(ms.x, ms.z);
      if (ms.y <= Math.max(0.45, size.y * 0.17) && horiz >= minHoriz && mb.min.y >= topThreshold && m.visible) {
        this.tabletop.hiddenForCutaway.push({ mesh: m, visible: true });
        m.visible = false;
      }
    }
    this.updateColliderActive();

    this.pedestal.visible = true;
    this.tableMarker.visible = false;
    // L'etichetta fluttuante serve solo nel visore; sul desktop bastano i comandi nell'HUD.
    this.tableHint.sprite.visible = this.isXR();
    this.measureGroup.visible = false;
    this.measureLabel.sprite.visible = false;
    this.teleportMarker.visible = false;
    this.updateTableHint('');
    this.ui['hud-tabletop'].classList.remove('hidden');
    this.ui['tabletop-title'].textContent = 'Scegli dove entrare';
    this.ui['tabletop-detail'].textContent = this.isXR()
      ? 'Stick sinistro: ruota · Stick destro: ingrandisci · Grilletto: scegli il punto · A: entra · B: esci'
      : 'Trascina per ruotare · rotella per ingrandire · clic per scegliere il punto';
    this.ui['btn-tabletop-enter'].disabled = true;
    document.body.dataset.tabletop = '1';

    this.updateTabletopTransform();
    if (!this.isXR()) {
      this.camera.lookAt(this.tabletop.center);
      const targetBtn = this.ui['btn-tabletop'];
      if (targetBtn) targetBtn.classList.add('active');
    }
    this.refreshModeUi();
    this.ui['mode-badge'].textContent = 'Vista plastico';
  }

  updateTabletopTransform() {
    const t = this.tabletop;
    if (!t.active || !t.bbox) return;
    const s = t.baseScale * t.zoom;
    const c = t.bbox.getCenter(new THREE.Vector3());
    const R = new THREE.Matrix4().makeRotationY(t.yaw);
    const local = new THREE.Vector3(c.x * s, t.bbox.min.y * s, c.z * s).applyMatrix4(R);
    this.stageRoot.position.set(t.center.x - local.x, t.center.y - local.y, t.center.z - local.z);
    this.stageRoot.rotation.set(0, t.yaw, 0);
    this.stageRoot.scale.setScalar(s);
    this.stageRoot.updateMatrixWorld(true);

    // Piedistallo
    this.pedestal.position.set(t.center.x, t.center.y, t.center.z);
    const floorRef = this.feetY; // in XR e desktop il piedistallo poggia sul pavimento virtuale
    const colH = Math.max(0.08, t.center.y - floorRef - 0.035);
    const col = this.pedestal.userData.column;
    col.scale.set(1, colH, 1);
    col.position.set(0, -0.035 - colH / 2, 0);
    const base = this.pedestal.userData.base;
    base.position.set(0, -0.035 - colH - 0.02, 0);

    // Etichetta sotto il plastico
    this.tableHint.sprite.position.set(t.center.x, t.center.y - 0.22, t.center.z);

    // Segnaposto del punto scelto
    if (t.entryLocal) {
      this.alignRoot.updateMatrixWorld(true);
      const w = this.alignRoot.localToWorld(t.entryLocal.clone());
      this.tableMarker.position.set(w.x, w.y + 0.006, w.z);
      this.tableMarker.visible = true;
    } else {
      this.tableMarker.visible = false;
    }

    if (!this.isXR()) {
      this.player.updateMatrixWorld(true);
      this.camera.lookAt(t.center);
    }
  }

  updateTableHint(selectedText) {
    if (!this.tableHint) return;
    const c = this.tableHint.canvas;
    const ctx = c.getContext('2d');
    ctx.clearRect(0, 0, c.width, c.height);
    ctx.fillStyle = 'rgba(13,22,33,0.92)';
    ctx.strokeStyle = selectedText ? '#7ad9c4' : '#ffb257';
    ctx.lineWidth = 4;
    const r = 34;
    ctx.beginPath();
    ctx.moveTo(16 + r, 14);
    ctx.arcTo(c.width - 16, 14, c.width - 16, c.height - 14, r);
    ctx.arcTo(c.width - 16, c.height - 14, 16, c.height - 14, r);
    ctx.arcTo(16, c.height - 14, 16, 14, r);
    ctx.arcTo(16, 14, c.width - 16, 14, r);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.textAlign = 'center';
    ctx.fillStyle = selectedText ? '#9ef0de' : '#f6f0e5';
    ctx.font = '700 38px "Segoe UI", system-ui, sans-serif';
    const text = selectedText || 'Sinistro: ruota · Destro: ingrandisci · Grilletto: scegli · A: entra · B: esci';
    ctx.fillText(text, c.width / 2, c.height / 2 + 13, c.width - 70);
    this.tableHint.texture.needsUpdate = true;
  }

  pickTabletopPoint(ray) {
    if (!this.tabletop.active || !this.activeColliders.length) return;
    const rc = this.rayCollide;
    rc.set(ray.origin, ray.direction);
    rc.far = 25;
    rc.near = 0;
    rc.camera = null;
    const hits = rc.intersectObjects(this.activeColliders, false);
    let chosen = null;
    for (const hit of hits) {
      const n = this.hitNormal(hit);
      if (n.y > 0.35) {
        chosen = hit;
        break;
      }
    }
    if (!chosen) {
      this.toast('Punta un pavimento del plastico per scegliere il punto.');
      return;
    }
    this.alignRoot.updateMatrixWorld(true);
    const local = this.alignRoot.worldToLocal(chosen.point.clone());
    this.tabletop.entryLocal = local;
    this.updateTabletopTransform();
    this.updateTableHint('Punto scelto! Premi A per entrare · B per uscire');
    this.ui['tabletop-title'].textContent = 'Punto scelto';
    this.ui['tabletop-detail'].textContent = this.isXR()
      ? 'Premi A sul controller destro per entrare. Stick per ruotare o ingrandire ancora.'
      : 'Premi “Entra nel punto scelto” per visitare la casa da qui.';
    this.ui['btn-tabletop-enter'].disabled = false;
    this.pulseHaptic('right', 0.35, 25);
  }

  findNearbyWalkable(x, z, refFloor) {
    const offsets = [[0, 0]];
    for (const r of [0.32, 0.62, 0.95, 1.3]) {
      for (let k = 0; k < 8; k++) {
        const a = (k * Math.PI) / 4 + (r > 0.5 ? Math.PI / 8 : 0);
        offsets.push([Math.cos(a) * r, Math.sin(a) * r]);
      }
    }
    for (const [ox, oz] of offsets) {
      const cx = x + ox;
      const cz = z + oz;
      const fy = this.findFloorAt(cx, cz, refFloor, { up: 0.36, down: 1.1 });
      if (fy === null) continue;
      if (this.positionBlocked(cx, cz, fy)) continue;
      const head = this.collideRay(new THREE.Vector3(cx, fy + 0.16, cz), UP, 1.85);
      if (head) continue;
      return { x: cx, z: cz, floorY: fy };
    }
    return null;
  }

  enterTabletopPoint() {
    const t = this.tabletop;
    if (!t.active || !t.entryLocal) return;
    const local = t.entryLocal.clone();
    this.exitTabletop({ restore: true });
    this.alignRoot.updateMatrixWorld(true);
    const w = this.alignRoot.localToWorld(local.clone());
    let refFloor = this.findFloorAt(w.x, w.z, w.y + 0.12, { up: 0.4, down: 3.2 });
    if (refFloor === null) refFloor = this.startPose.floorY;
    const spot = this.findNearbyWalkable(w.x, w.z, refFloor);
    if (!spot) {
      this.toast('Il punto scelto non è praticabile. Torno al punto di partenza.');
      this.teleportTo(this.startPose.x, this.startPose.z, this.startPose.floorY, this.startPose.yaw, { silent: true });
      return;
    }
    this.teleportTo(spot.x, spot.z, spot.floorY, undefined, { silent: true });
    this.pulseHaptic('right', 0.45, 40);
    this.toast('Sei entrato nel punto scelto.');
  }

  exitTabletop({ restore = true } = {}) {
    const t = this.tabletop;
    if (!t.active) return;
    const saved = t.saved;
    if (t.hiddenForCutaway) {
      for (const item of t.hiddenForCutaway) item.mesh.visible = item.visible;
      t.hiddenForCutaway = [];
    }
    this.stageRoot.position.set(0, 0, 0);
    this.stageRoot.rotation.set(0, 0, 0);
    this.stageRoot.scale.set(1, 1, 1);
    this.pedestal.visible = false;
    this.tableMarker.visible = false;
    this.tableHint.sprite.visible = false;
    this.measureGroup.visible = true;
    if (this.measurePoints.length >= 2) this.renderMeasureVisuals();
    else this.measureLabel.sprite.visible = false;
    this.ui['hud-tabletop'].classList.add('hidden');
    document.body.dataset.tabletop = '';
    const prevNav = saved && saved.navMode ? saved.navMode : 'walk';
    t.active = false;
    t.entryLocal = null;
    t.bbox = null;
    this.updateColliderActive();
    if (this.currentRecord) this.navMode = prevNav;
    this.ui['btn-tabletop'].classList.remove('active');
    this.ui['btn-tabletop-enter'].disabled = true;
    if (restore && saved) {
      if (!this.isXR()) {
        this.feetX = saved.x;
        this.feetZ = saved.z;
        this.feetY = saved.floorY;
        this.player.position.x = saved.x;
        this.player.position.z = saved.z;
        this.player.rotation.y = saved.yaw;
        this.desktopPitch = saved.pitch;
        this.applyPlayerHeight();
        this.camera.rotation.x = saved.pitch;
        this.camera.rotation.y = 0;
        this.camera.rotation.z = 0;
      } else {
        this.applyPlayerHeight();
      }
    }
    t.saved = null;
    this.refreshModeUi();
    this.updateSunTarget();
  }

  /* ———————————————————————————— Input desktop ———————————————————————————— */

  updateDesktop(dt) {
    if (!this.currentRecord || this.isXR()) return;
    if (this.tabletop.active) return;
    const keys = this._downKeys;
    let f = 0;
    let s = 0;
    if (keys.has('KeyW') || keys.has('ArrowUp')) f += 1;
    if (keys.has('KeyS') || keys.has('ArrowDown')) f -= 1;
    if (keys.has('KeyD')) s += 1;
    if (keys.has('KeyA')) s -= 1;

    const turn = (keys.has('KeyQ') || keys.has('ArrowLeft') ? 1 : 0) - (keys.has('KeyE') || keys.has('ArrowRight') ? 1 : 0);
    if (!this.settings.snapTurn && turn) {
      this.rotatePlayer(turn * TURN_SPEED * dt, { flash: true });
      this._comfortActive = true;
    }

    if (!f && !s) return;
    const yaw = this.player.rotation.y;
    const sin = Math.sin(yaw);
    const cos = Math.cos(yaw);
    const fx = -sin;
    const fz = -cos;
    const rx = cos;
    const rz = -sin;
    const len = Math.max(1, Math.hypot(f, s));
    const nf = f / len;
    const ns = s / len;

    if (this.navMode === 'walk') {
      const dx = (fx * nf + rx * ns) * WALK_SPEED * dt;
      const dz = (fz * nf + rz * ns) * WALK_SPEED * dt;
      this.moveWalk(dx, dz);
      this._comfortActive = true;
    } else if (this.navMode === 'fly') {
      this.camera.updateMatrixWorld(true);
      const q = this.camera.getWorldQuaternion(new THREE.Quaternion());
      const dir = new THREE.Vector3(0, 0, -1).applyQuaternion(q).normalize();
      const right = new THREE.Vector3().crossVectors(dir, UP).normalize();
      const vert = (keys.has('Space') ? 1 : 0) - (keys.has('ControlLeft') || keys.has('KeyC') ? 1 : 0);
      this.feetX += (dir.x * nf + right.x * ns) * FLY_SPEED * dt;
      this.feetY += (dir.y * nf + vert) * FLY_SPEED * dt;
      this.feetZ += (dir.z * nf + right.z * ns) * FLY_SPEED * dt;
      this.feetY = clamp(this.feetY, -20, 120);
      this.player.position.x = this.feetX;
      this.player.position.z = this.feetZ;
      this.applyPlayerHeight();
      this._comfortActive = true;
    }
  }

  /* ———————————————————————————— Eventi interfaccia ———————————————————————————— */

  bindUi() {
    const u = this.ui;
    const on = (el, ev, fn, opts) => {
      if (el) el.addEventListener(ev, fn, opts);
    };

    on(u['btn-import'], 'click', () => {
      if (!this.importing) u['file-input'].click();
    });
    on(u['file-input'], 'change', (e) => {
      const f = e.target.files && e.target.files[0];
      e.target.value = '';
      if (f) this.importFromFile(f);
    });
    on(u['url-form'], 'submit', (e) => {
      e.preventDefault();
      this.importFromUrl(u['url-input'].value);
    });
    on(u['library-grid'], 'click', (e) => {
      const btn = e.target.closest('[data-action]');
      if (!btn) return;
      const card = btn.closest('.model-card');
      const id = card && card.dataset.id;
      const rec = this.models.find((m) => m.id === id);
      if (!rec) return;
      if (btn.dataset.action === 'open') this.openModel(rec);
      else if (btn.dataset.action === 'delete') this.deleteRecord(id);
    });
    on(u['btn-load-demo-empty'], 'click', () => this.importDemo({ open: true }));
    on(u['btn-library'], 'click', () => this.backToLibrary());
    on(u['btn-guide'], 'click', () => this.openTutorial(false));
    on(u['tutorial-close'], 'click', () => this.tutorialClose());
    on(u['tutorial-x'], 'click', () => this.tutorialClose());
    on(u['tutorial-modal'], 'click', (e) => {
      if (e.target === u['tutorial-modal'] && !this._tutorialFirst) this.tutorialClose();
    });
    on(u['btn-menu'], 'click', () => this.toggleDrawer());
    on(u['btn-drawer-close'], 'click', () => this.closeDrawer());
    on(u['drawer-backdrop'], 'click', () => this.closeDrawer());
    on(u['btn-enter-xr'], 'click', () => this.enterXR());
    on(u['btn-error-close'], 'click', () => {
      this.hideLoading();
      if (document.body.dataset.view !== 'viewer') this.setView('library');
    });

    for (const b of [...u.drawerModes, ...u.dockModes]) {
      on(b, 'click', () => this.setNavMode(b.dataset.mode));
    }
    for (const b of u.dockTools) {
      on(b, 'click', () => this.setTool(b.dataset.tool));
    }
    on(u['btn-tabletop'], 'click', () => {
      if (this.tabletop.active) this.exitTabletop({ restore: true });
      else this.enterTabletop();
    });
    on(u['btn-home'], 'click', () => this.returnToStart());
    on(u['btn-home-drawer'], 'click', () => {
      this.closeDrawer();
      this.returnToStart();
    });
    on(u['btn-tabletop-enter'], 'click', () => this.enterTabletopPoint());
    on(u['btn-tabletop-exit'], 'click', () => this.exitTabletop({ restore: true }));

    const bindToggle = (id, key, after) => {
      on(u[id], 'change', () => {
        this.settings[key] = u[id].checked;
        this.applySettings(true);
        if (after) after();
        this.refreshPanel();
      });
    };
    bindToggle('opt-snap-turn', 'snapTurn');
    bindToggle('opt-vignette', 'vignette');
    bindToggle('opt-shadows', 'shadows');
    bindToggle('opt-walkthrough', 'walkThrough', () => {
      this.toast(this.settings.walkThrough ? 'Attraversamento muri attivo.' : 'Collisioni riattivate.');
    });

    on(u['opt-eye-height'], 'input', () => {
      this.settings.eyeHeight = clamp(parseFloat(u['opt-eye-height'].value) || EYE_BASE, 0.9, 2.1);
      this.applySettings(true);
      this.refreshPanel();
    });
    on(u['opt-sun'], 'input', () => {
      this.settings.sunIntensity = clamp(Number(u['opt-sun'].value) || 0, 0, 200);
      this.applySettings(true);
      this.refreshPanel();
    });
    on(u['opt-sun-dir'], 'input', () => {
      this.settings.sunAzimuth = ((Number(u['opt-sun-dir'].value) || 0) % 360 + 360) % 360;
      this.applySettings(true);
      this.refreshPanel();
    });

    on(u['btn-scale-minus'], 'click', () => this.changeScale(-0.05));
    on(u['btn-scale-plus'], 'click', () => this.changeScale(0.05));
    on(u['btn-rot-minus'], 'click', () => this.changeYaw(-15));
    on(u['btn-rot-plus'], 'click', () => this.changeYaw(15));
    on(u['btn-rot-90'], 'click', () => this.changeYaw(90));
    on(u['btn-model-reset'], 'click', () => this.resetCorrection());

    on(u['btn-save-view'], 'click', () => this.saveCurrentView());
    on(u['views-list'], 'click', (e) => {
      const del = e.target.closest('[data-view-delete]');
      if (del) {
        this.deleteSavedView(del.dataset.viewDelete);
        return;
      }
      const go = e.target.closest('[data-view-id]');
      if (!go) return;
      const view = this.viewsAll.find((v) => v.id === go.dataset.viewId);
      if (view) this.applyView(view);
    });

    on(u['layers-tree'], 'click', (e) => {
      const row = e.target.closest('[data-node-id]');
      if (!row) return;
      const nodeId = Number(row.dataset.nodeId);
      const role = e.target.closest('[data-layer-role]');
      if (role && role.dataset.layerRole === 'expand') this.toggleLayerExpand(nodeId);
      else this.toggleNode(nodeId);
    });
    on(u['btn-show-all'], 'click', () => this.showAllNodes());
  }

  bindPointer() {
    const canvas = this.ui.scene;
    const ndcFromEvent = (e) => {
      const r = canvas.getBoundingClientRect();
      return new THREE.Vector2(((e.clientX - r.left) / Math.max(1, r.width)) * 2 - 1, -((e.clientY - r.top) / Math.max(1, r.height)) * 2 + 1);
    };
    const setRayFromEvent = (e) => {
      this._ndc.copy(ndcFromEvent(e));
      this.player.updateMatrixWorld(true);
      this.rayTool.setFromCamera(this._ndc, this.camera);
      this.rayTool.camera = null;
      this.rayTool.near = 0;
      this.rayTool.far = 30;
      return this.rayTool;
    };

    canvas.addEventListener('pointerdown', (e) => {
      if (document.body.dataset.view !== 'viewer' || !this.currentRecord || this.isXR()) return;
      if (e.pointerType === 'mouse' && e.button !== 0 && e.button !== 2) return;
      this._drag = { pointerId: e.pointerId, button: e.button, x: e.clientX, y: e.clientY, lastX: e.clientX, lastY: e.clientY, moved: false };
      try { canvas.setPointerCapture(e.pointerId); } catch (_) { /* ignora */ }
    });

    canvas.addEventListener('pointermove', (e) => {
      if (document.body.dataset.view !== 'viewer' || !this.currentRecord || this.isXR()) return;
      const drag = this._drag;
      if (!drag) {
        this.handleDesktopHover(e, setRayFromEvent);
        return;
      }
      if (e.pointerId !== drag.pointerId) return;
      const dx = e.clientX - drag.lastX;
      const dy = e.clientY - drag.lastY;
      if (!drag.moved && Math.hypot(e.clientX - drag.x, e.clientY - drag.y) > 5) drag.moved = true;
      if (drag.moved) {
        if (this.tabletop.active) {
          if (drag.button === 0) {
            this.tabletop.yaw -= dx * 0.008;
            this.updateTabletopTransform();
          }
        } else {
          this.rotatePlayer(-dx * 0.0034);
          this.desktopPitch = clamp(this.desktopPitch - dy * 0.003, -1.25, 1.25);
          this.camera.rotation.x = this.desktopPitch;
        }
      }
      drag.lastX = e.clientX;
      drag.lastY = e.clientY;
    });

    const finishDrag = (e, cancelled = false) => {
      const drag = this._drag;
      if (!drag || e.pointerId !== drag.pointerId) return;
      try { canvas.releasePointerCapture(e.pointerId); } catch (_) { /* ignora */ }
      this._drag = null;
      if (!cancelled && !drag.moved && drag.button === 0) this.handleDesktopClick(e, setRayFromEvent);
    };
    canvas.addEventListener('pointerup', (e) => finishDrag(e, false));
    canvas.addEventListener('pointercancel', (e) => finishDrag(e, true));
    canvas.addEventListener('pointerleave', () => {
      if (!this._drag && this.navMode === 'teleport') this.showTeleportTarget(null);
    });
    canvas.addEventListener(
      'wheel',
      (e) => {
        if (document.body.dataset.view !== 'viewer' || !this.currentRecord || this.isXR()) return;
        if (!this.tabletop.active) return;
        e.preventDefault();
        this.tabletop.zoom = clamp(this.tabletop.zoom * Math.exp(-e.deltaY * 0.0011), 0.5, 2.6);
        this.updateTabletopTransform();
      },
      { passive: false }
    );
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  handleDesktopHover(e, setRayFromEvent) {
    if (document.body.dataset.view !== 'viewer' || !this.currentRecord || this.isXR()) return;
    if (this.tabletop.active) return;
    const ray = setRayFromEvent(e);
    if (this.tool === 'info') {
      const now = performance.now();
      if (now - this._lastInfoRay > 70) {
        this._lastInfoRay = now;
        this.handleInfoRay(ray);
      }
      this.teleportMarker.visible = false;
      return;
    }
    if (this.tool === 'measure') {
      this.teleportMarker.visible = false;
      return;
    }
    if (this.navMode === 'teleport') {
      this.showTeleportTarget(this.computeTeleportTarget(ray.ray));
    }
  }

  handleDesktopClick(e, setRayFromEvent) {
    if (document.body.dataset.view !== 'viewer' || !this.currentRecord || this.isXR()) return;
    const ray = setRayFromEvent(e);
    if (this.tabletop.active) {
      this.pickTabletopPoint(ray.ray);
      return;
    }
    if (this.tool === 'measure') {
      this.measureFromRay(ray);
      return;
    }
    if (this.tool === 'info') {
      this.lockInfoFromRay(ray);
      return;
    }
    if (this.navMode === 'teleport') {
      this.teleportFromRay(ray.ray);
    }
  }

  bindKeys() {
    window.addEventListener('keydown', (e) => {
      const tag = e.target && e.target.tagName ? e.target.tagName : '';
      if (/^(INPUT|TEXTAREA|SELECT)$/.test(tag)) return;

      if (e.code === 'Escape') {
        if (!this.ui['tutorial-modal'].classList.contains('hidden')) {
          if (!this._tutorialFirst) this.tutorialClose();
          return;
        }
        if (!this.ui['menu-drawer'].classList.contains('hidden')) {
          this.closeDrawer();
          return;
        }
        if (this.tabletop.active) this.exitTabletop({ restore: true });
        return;
      }

      if (document.body.dataset.view !== 'viewer' || !this.currentRecord) return;
      if (this._downKeys.has(e.code)) {
        if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) e.preventDefault();
        return;
      }
      this._downKeys.add(e.code);

      if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) e.preventDefault();
      if (this.isXR()) return;

      if (e.code === 'Tab') {
        e.preventDefault();
        this.toggleDrawer();
        return;
      }
      if (this.tabletop.active) return;

      if (e.code === 'KeyQ' || e.code === 'ArrowLeft' || e.code === 'KeyE' || e.code === 'ArrowRight') {
        if (this.settings.snapTurn) {
          const left = e.code === 'KeyQ' || e.code === 'ArrowLeft';
          this.rotatePlayer((left ? 1 : -1) * SNAP_ANGLE, { flash: true });
          this._snapFlash = 0.24;
        }
      } else if (e.code === 'KeyM') {
        this.cycleNavMode();
      } else if (e.code === 'KeyH') {
        this.returnToStart();
      } else if (e.code === 'KeyT') {
        if (this.tabletop.active) this.exitTabletop({ restore: true });
        else this.enterTabletop();
      } else if (e.code === 'KeyI') {
        this.setTool('info');
      } else if (e.code === 'KeyK') {
        this.setTool('measure');
      }
    });

    window.addEventListener('keyup', (e) => this._downKeys.delete(e.code));
    window.addEventListener('blur', () => this._downKeys.clear());
  }

  updateVignette(dt) {
    this._snapFlash = Math.max(0, this._snapFlash - dt);
    const want = this.settings.vignette && (this._comfortActive || this._snapFlash > 0) ? 1 : 0;
    const rate = want > this._vignetteLevel ? 14 : 6;
    this._vignetteLevel += (want - this._vignetteLevel) * Math.min(1, dt * rate);
    if (this._vignetteLevel < 0.01) this._vignetteLevel = 0;
    this.vignette.material.opacity = this._vignetteLevel * 0.95;
    this.vignette.mesh.visible = this._vignetteLevel > 0.01;
  }

  tick(time, frame) {
    const now = typeof time === 'number' && time > 0 ? time : performance.now();
    if (!this._lastFrame) this._lastFrame = now;
    let rawDt = (now - this._lastFrame) / 1000;
    this._lastFrame = now;
    if (!Number.isFinite(rawDt) || rawDt <= 0) rawDt = 1 / 72;
    const dt = Math.min(Math.max(rawDt, 1 / 240), 1 / 20);

    const inst = 1 / Math.min(Math.max(rawDt, 0.001), 0.25);
    this.fps = this.fps * 0.9 + inst * 0.1;

    this._comfortActive = false;
    if (this.currentRecord) {
      if (this.isXR()) this.updateXR(dt, now);
      else this.updateDesktop(dt);
      this.updateVignette(dt);
    }

    this._uiAccum += rawDt;
    if (this._uiAccum > 0.5) {
      this._uiAccum = 0;
      if (this.ui['fps-badge']) {
        this.ui['fps-badge'].textContent = this.isXR() ? 'VR' : `${Math.round(this.fps)} fps`;
      }
    }
    if (this.panel.visible) {
      this._panelRefreshAccum += rawDt;
      if (this._panelRefreshAccum > 1) {
        this._panelRefreshAccum = 0;
        if (this.panel.page === 'home') this.panel.redraw();
      }
    }

    this.renderer.render(this.scene, this.camera);
  }

  // __APPEND_POINT_4__
}

const app = new CasaVRApp();
window.__casaVR = app;
app.init().catch((err) => {
  console.error('Avvio non riuscito:', err);
  const el = document.getElementById('boot-screen');
  if (el) {
    el.innerHTML = `<div style="max-width:560px;padding:28px;text-align:center"><h2>Avvio non riuscito</h2><p style="color:#a8b5c5;line-height:1.5">${escapeHtml(err.message || String(err))}</p><button class="btn btn-primary" onclick="location.reload()">Riprova</button></div>`;
  }
});

export { app };
