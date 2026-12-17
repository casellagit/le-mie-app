import * as THREE from 'three';

const W = 1024;
const H = 1024;
const M = 36;
const CW = W - M * 2;

const COLORS = {
  bg: '#0d1621',
  panel: '#162333',
  panelHi: '#1d2d41',
  panelHover: '#2a3e57',
  line: 'rgba(255,255,255,0.13)',
  lineStrong: 'rgba(255,255,255,0.24)',
  text: '#f6f0e5',
  muted: '#a8b5c5',
  dim: '#77869a',
  accent: '#ffb257',
  accentSoft: 'rgba(255,178,87,0.16)',
  accentInk: '#241605',
  teal: '#7ad9c4',
  danger: '#ff8c86',
};

const FONT = '"Segoe UI", "Avenir Next", "Helvetica Neue", system-ui, sans-serif';

function roundRect(ctx, x, y, w, h, r) {
  const rr = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

function truncate(ctx, text, maxWidth) {
  let t = String(text);
  if (ctx.measureText(t).width <= maxWidth) return t;
  const ell = '…';
  while (t.length > 1 && ctx.measureText(t + ell).width > maxWidth) t = t.slice(0, -1);
  return t.trimEnd() + ell;
}

function wrapLines(ctx, text, maxWidth, maxLines = 4) {
  const words = String(text).split(/\s+/);
  const lines = [];
  let line = '';
  for (const word of words) {
    const test = line ? line + ' ' + word : word;
    if (ctx.measureText(test).width > maxWidth && line) {
      lines.push(line);
      line = word;
    } else {
      line = test;
    }
  }
  if (line) lines.push(line);
  if (lines.length > maxLines) {
    // Non perde parole: unisce il resto nell'ultima riga disponibile e lo accorcia se serve.
    const rest = lines.splice(maxLines - 1).join(' ');
    lines.push(truncate(ctx, rest, maxWidth));
  }
  return lines;
}

function clonePlain(value, depth = 0) {
  if (depth > 3) return String(value);
  if (value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.slice(0, 12).map((v) => clonePlain(v, depth + 1));
  const out = {};
  for (const [k, v] of Object.entries(value)) out[k] = clonePlain(v, depth + 1);
  return out;
}

export class VRPanel {
  constructor({ getState, onAction }) {
    this.getState = getState;
    this.onAction = onAction;

    this.canvas = document.createElement('canvas');
    this.canvas.width = W;
    this.canvas.height = H;
    this.ctx = this.canvas.getContext('2d');

    this.texture = new THREE.CanvasTexture(this.canvas);
    this.texture.colorSpace = THREE.SRGBColorSpace;
    this.texture.minFilter = THREE.LinearFilter;
    this.texture.magFilter = THREE.LinearFilter;
    this.texture.generateMipmaps = false;
    this.texture.anisotropy = 4;

    this.group = new THREE.Group();
    this.group.name = 'PannelloVR';
    this.mesh = new THREE.Mesh(
      new THREE.PlaneGeometry(1.28, 1.28),
      new THREE.MeshBasicMaterial({
        map: this.texture,
        transparent: true,
        toneMapped: false,
        depthTest: true,
        depthWrite: false,
        side: THREE.FrontSide,
      })
    );
    this.mesh.renderOrder = 20;
    this.mesh.position.z = 0.004;
    this.group.add(this.mesh);

    const border = new THREE.Mesh(
      new THREE.PlaneGeometry(1.315, 1.315),
      new THREE.MeshBasicMaterial({ color: 0x33465e, toneMapped: false })
    );
    border.position.z = 0;
    border.renderOrder = 19;
    this.group.add(border);

    this.visible = false;
    this.group.visible = false;

    this.page = 'home';
    this.history = [];
    this.viewPage = 0;
    this.layerPage = 0;
    this.expanded = new Set();
    this.collapsed = new Set();
    this.regions = [];
    this.hoverId = null;
  }

  setVisible(v) {
    this.visible = !!v;
    this.group.visible = this.visible;
    if (this.visible) this.redraw();
  }

  isExpanded(node) {
    if (!node.children.length) return false;
    const auto = node.depth <= 1 || (node.children.length === 1 && node.meshCount === 0 && !node.isMesh);
    return !this.collapsed.has(node.id) && (this.expanded.has(node.id) || auto);
  }

  toggleExpand(nodeId) {
    const state = this.getState();
    const node = state && state.tree && state.tree.byId.get(nodeId);
    if (!node) return;
    if (this.isExpanded(node)) {
      this.collapsed.add(nodeId);
      this.expanded.delete(nodeId);
    } else {
      this.collapsed.delete(nodeId);
      this.expanded.add(nodeId);
    }
    this.redraw();
  }

  navigate(page, { resetHistory = false } = {}) {
    if (resetHistory) this.history = [];
    if (page !== this.page) {
      this.history.push(this.page);
      this.page = page;
    }
    if (page === 'views') this.viewPage = 0;
    if (page === 'layers') {
      this.layerPage = 0;
      this.hoverId = null;
    }
    this.redraw();
  }

  back() {
    const prev = this.history.pop() || 'home';
    this.page = prev;
    this.redraw();
    return prev;
  }

  resetToHome() {
    this.page = 'home';
    this.history = [];
    this.hoverId = null;
    this.redraw();
  }

  hitAt(uv) {
    if (!uv) return null;
    const x = uv.x * W;
    const y = (1 - uv.y) * H;
    for (let i = this.regions.length - 1; i >= 0; i--) {
      const r = this.regions[i];
      if (x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h) return r;
    }
    return null;
  }

  hoverAt(uv) {
    const r = this.hitAt(uv);
    const id = r ? r.id : null;
    if (id !== this.hoverId) {
      this.hoverId = id;
      this.redraw();
    }
    return id;
  }

  clickAt(uv) {
    const r = this.hitAt(uv);
    if (!r) return false;
    // Un clic su un pulsante non deve restare "appeso" come hover.
    this.hoverId = null;
    this.onAction(r.id);
    return true;
  }

  /* ————— disegno ————— */

  redraw() {
    const ctx = this.ctx;
    const state = this.getState();
    this.regions = [];
    ctx.clearRect(0, 0, W, H);

    // Sfondo e cornice
    roundRect(ctx, 0, 0, W, H, 30);
    ctx.fillStyle = COLORS.bg;
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.16)';
    ctx.lineWidth = 3;
    ctx.stroke();

    // Alone decorativo
    const grad = ctx.createRadialGradient(W * 0.86, 0, 10, W * 0.86, 0, 520);
    grad.addColorStop(0, 'rgba(255,178,87,0.14)');
    grad.addColorStop(1, 'rgba(255,178,87,0)');
    ctx.fillStyle = grad;
    roundRect(ctx, 0, 0, W, H, 30);
    ctx.fill();

    if (!state || !state.ready) {
      this.drawCenteredMessage('Nessun modello aperto', 'Torna alla libreria per scegliere un GLB.');
      this.texture.needsUpdate = true;
      return;
    }

    ctx.textBaseline = 'alphabetic';
    switch (this.page) {
      case 'settings':
        this.drawSettings(state);
        break;
      case 'views':
        this.drawViews(state);
        break;
      case 'layers':
        this.drawLayers(state);
        break;
      case 'info':
        this.drawInfo(state);
        break;
      case 'measure':
        this.drawMeasure(state);
        break;
      case 'guide':
        this.drawGuide(state);
        break;
      case 'home':
      default:
        this.drawHome(state);
    }
    this.texture.needsUpdate = true;
  }

  drawCenteredMessage(title, detail) {
    const ctx = this.ctx;
    ctx.fillStyle = COLORS.text;
    ctx.font = `700 44px ${FONT}`;
    ctx.textAlign = 'center';
    ctx.fillText(title, W / 2, H / 2 - 16);
    ctx.fillStyle = COLORS.muted;
    ctx.font = `500 28px ${FONT}`;
    ctx.fillText(detail, W / 2, H / 2 + 36);
    ctx.textAlign = 'left';
  }

  header(title, kicker = 'Casa VR') {
    const ctx = this.ctx;
    this.button(M, 34, 168, 62, '‹ Indietro', 'back', { small: true, ghost: true });
    ctx.textAlign = 'left';
    ctx.fillStyle = COLORS.accent;
    ctx.font = `800 20px ${FONT}`;
    ctx.fillText(kicker.toUpperCase(), 232, 52);
    ctx.fillStyle = COLORS.text;
    ctx.font = `760 42px ${FONT}`;
    ctx.fillText(truncate(ctx, title, W - 232 - M), 232, 98);
    ctx.strokeStyle = COLORS.line;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(M, 118);
    ctx.lineTo(W - M, 118);
    ctx.stroke();
  }

  button(x, y, w, h, label, id, opts = {}) {
    const ctx = this.ctx;
    const { active = false, ghost = false, primary = false, danger = false, disabled = false, sub = '', align = 'center', small = false } = opts;
    const hover = this.hoverId === id && !disabled;

    roundRect(ctx, x, y, w, h, small ? 14 : 18);
    if (primary) {
      ctx.fillStyle = hover ? '#ffc47a' : COLORS.accent;
    } else if (active) {
      ctx.fillStyle = hover ? '#ffc47a' : COLORS.accent;
    } else if (danger) {
      ctx.fillStyle = hover ? 'rgba(255,124,118,0.25)' : 'rgba(255,124,118,0.12)';
    } else if (ghost) {
      ctx.fillStyle = hover ? 'rgba(255,255,255,0.14)' : 'rgba(255,255,255,0.05)';
    } else {
      ctx.fillStyle = hover ? COLORS.panelHover : COLORS.panel;
    }
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = primary || active ? 'rgba(255,255,255,0.26)' : danger ? 'rgba(255,124,118,0.4)' : hover ? COLORS.lineStrong : COLORS.line;
    ctx.stroke();

    let ink = COLORS.text;
    if (primary || active) ink = COLORS.accentInk;
    if (danger) ink = COLORS.danger;
    if (disabled) ink = COLORS.dim;

    ctx.textAlign = align;
    const tx = align === 'left' ? x + 22 : align === 'right' ? x + w - 22 : x + w / 2;
    if (sub) {
      ctx.fillStyle = ink;
      ctx.font = `700 ${small ? 24 : 28}px ${FONT}`;
      ctx.fillText(truncate(ctx, label, w - (align === 'center' ? 36 : 44)), tx, y + h * 0.45);
      ctx.globalAlpha = disabled ? 0.55 : 0.78;
      ctx.fillStyle = ink;
      ctx.font = `500 ${small ? 17 : 20}px ${FONT}`;
      ctx.fillText(truncate(ctx, sub, w - (align === 'center' ? 36 : 44)), tx, y + h * 0.45 + (small ? 24 : 28));
      ctx.globalAlpha = 1;
    } else {
      ctx.fillStyle = ink;
      ctx.font = `700 ${small ? 25 : 29}px ${FONT}`;
      ctx.fillText(truncate(ctx, label, w - 28), tx, y + h / 2 + (small ? 9 : 10));
    }
    ctx.textAlign = 'left';

    if (!disabled) this.regions.push({ id, x, y, w, h });
  }

  smallButton(x, y, w, h, label, id, opts = {}) {
    this.button(x, y, w, h, label, id, { small: true, ghost: true, ...opts });
  }

  drawHome(state) {
    const ctx = this.ctx;
    // Intestazione
    ctx.fillStyle = COLORS.accent;
    ctx.font = `800 21px ${FONT}`;
    ctx.fillText('CASA VR', M, 52);
    ctx.fillStyle = COLORS.text;
    ctx.font = `760 42px ${FONT}`;
    ctx.fillText('Menu', M, 100);
    ctx.textAlign = 'right';
    ctx.fillStyle = COLORS.muted;
    ctx.font = `600 22px ${FONT}`;
    ctx.fillText(`${Math.round(state.fps || 0)} fps · ${state.xr ? 'Visore VR' : 'Schermo'}`, W - M, 58);
    ctx.fillStyle = COLORS.dim;
    ctx.font = `500 20px ${FONT}`;
    ctx.fillText(truncate(ctx, state.modelName || '', 440), W - M, 92);
    ctx.textAlign = 'left';
    ctx.strokeStyle = COLORS.line;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(M, 120);
    ctx.lineTo(W - M, 120);
    ctx.stroke();

    const modeLabel = state.navMode === 'fly' ? 'Volo' : state.navMode === 'teleport' ? 'Teletrasporto' : 'Cammina';
    const modeSub = state.navMode === 'fly' ? 'Muoviti in libertà, senza collisioni' : state.navMode === 'teleport' ? 'Punta il pavimento e premi il grilletto' : 'Cammina in scala 1:1 con collisioni';
    const s = state.settings;
    const gap = 16;
    const bw = (CW - gap) / 2;
    const bh = 94;
    const y0 = 144;

    const items = [
      { label: `Modalità: ${modeLabel}`, id: 'mode', sub: modeSub, active: state.navMode !== 'walk' },
      { label: `Attraversa muri: ${s.walkThrough ? 'Sì' : 'No'}`, id: 'walkthrough', sub: s.walkThrough ? 'Collisioni disattivate' : 'Collisioni con muri e pavimenti', active: s.walkThrough },
      { label: 'Viste salvate', id: 'go:views', sub: `${state.views.length} viste disponibili` },
      { label: 'Livelli e parti', id: 'go:layers', sub: state.hiddenCount ? `${state.hiddenCount} parti nascoste` : 'Mostra e nascondi parti' },
      { label: 'Informazioni', id: 'go:info', sub: 'Nome, ingombro e dati extras', active: state.tool === 'info' },
      { label: 'Misure', id: 'go:measure', sub: 'Distanza tra due punti', active: state.tool === 'measure' },
      { label: 'Vista plastico', id: 'tabletop', sub: 'Scegli dove entrare' },
      { label: 'Impostazioni', id: 'go:settings', sub: 'Comfort, luce e modello' },
      { label: 'Guida ai comandi', id: 'go:guide', sub: 'Rivedi i comandi del visore' },
      { label: 'Torna all’inizio', id: 'home', sub: 'Riparti dal punto di partenza' },
    ];

    items.forEach((it, i) => {
      const col = i % 2;
      const row = Math.floor(i / 2);
      this.button(M + col * (bw + gap), y0 + row * (bh + 14), bw, bh, it.label, it.id, {
        sub: it.sub,
        align: 'left',
        active: it.active,
      });
    });

    // Riga di stato
    const sy = 690;
    roundRect(ctx, M, sy, CW, 108, 18);
    ctx.fillStyle = 'rgba(255,255,255,0.04)';
    ctx.fill();
    ctx.strokeStyle = COLORS.line;
    ctx.stroke();
    ctx.fillStyle = COLORS.accent;
    ctx.font = `800 19px ${FONT}`;
    ctx.fillText('COMANDI RAPIDI', M + 22, sy + 32);
    ctx.fillStyle = COLORS.muted;
    ctx.font = `500 21px ${FONT}`;
    ctx.fillText('Stick sinistro: muovi · Stick destro: ruota · Y: apre il menu', M + 22, sy + 62);
    ctx.fillText('X: cambia modalità · A: conferma · B: torna all’inizio', M + 22, sy + 90);

    ctx.fillStyle = COLORS.dim;
    ctx.font = `500 21px ${FONT}`;
    const dims = state.dims || [0, 0, 0];
    const dimText = `${dims.map((v) => Number(v).toLocaleString('it-IT', { maximumFractionDigits: 2 })).join(' × ')} m`;
    ctx.fillText(`Dimensione modello: ${dimText} · ${state.cameras} camere GLB · ${state.savedCount} viste tue`, M + 4, 826);

    this.button(M, 912, CW, 78, 'Chiudi menu', 'close', { primary: true });
  }

  drawRowShell(y, h) {
    const ctx = this.ctx;
    roundRect(ctx, M, y, CW, h, 16);
    ctx.fillStyle = COLORS.panel;
    ctx.fill();
    ctx.strokeStyle = COLORS.line;
    ctx.lineWidth = 2;
    ctx.stroke();
  }

  drawStepperRow(y, label, sub, valueText, minusId, plusId, stepText = '') {
    const ctx = this.ctx;
    this.drawRowShell(y, 72);
    ctx.fillStyle = COLORS.text;
    ctx.font = `650 26px ${FONT}`;
    ctx.fillText(truncate(ctx, label, 470), M + 20, y + 32);
    ctx.fillStyle = COLORS.muted;
    ctx.font = `500 18px ${FONT}`;
    ctx.fillText(truncate(ctx, sub, 470), M + 20, y + 56);

    const minusHover = this.hoverId === minusId;
    const plusHover = this.hoverId === plusId;
    const bx = 766;
    const by = y + 10;
    const bs = 52;
    for (const [x, labelTxt, id, hover] of [
      [bx, '−', minusId, minusHover],
      [W - M - bs - 10, '+', plusId, plusHover],
    ]) {
      roundRect(ctx, x, by, bs, bs, 12);
      ctx.fillStyle = hover ? 'rgba(255,178,87,0.28)' : 'rgba(255,255,255,0.07)';
      ctx.fill();
      ctx.strokeStyle = hover ? 'rgba(255,178,87,0.55)' : COLORS.line;
      ctx.stroke();
      ctx.fillStyle = COLORS.text;
      ctx.font = `700 32px ${FONT}`;
      ctx.textAlign = 'center';
      ctx.fillText(labelTxt, x + bs / 2, by + 37);
      ctx.textAlign = 'left';
      this.regions.push({ id, x, y: by, w: bs, h: bs });
    }
    ctx.fillStyle = '#ffe0b9';
    ctx.font = `700 25px ${FONT}`;
    ctx.textAlign = 'center';
    ctx.fillText(valueText, 870, y + 44);
    if (stepText) {
      ctx.fillStyle = COLORS.dim;
      ctx.font = `500 16px ${FONT}`;
      ctx.fillText(stepText, 870, y + 64);
    }
    ctx.textAlign = 'left';
  }

  drawToggleRow(y, label, sub, valueText, id, on) {
    const ctx = this.ctx;
    this.drawRowShell(y, 72);
    ctx.fillStyle = COLORS.text;
    ctx.font = `650 26px ${FONT}`;
    ctx.fillText(truncate(ctx, label, 500), M + 20, y + 32);
    ctx.fillStyle = COLORS.muted;
    ctx.font = `500 18px ${FONT}`;
    ctx.fillText(truncate(ctx, sub, 500), M + 20, y + 56);

    const hover = this.hoverId === id;
    const x = 748;
    const w = W - M - 10 - x;
    roundRect(ctx, x, y + 10, w, 52, 13);
    ctx.fillStyle = on ? (hover ? '#ffc47a' : COLORS.accent) : hover ? COLORS.panelHover : 'rgba(255,255,255,0.06)';
    ctx.fill();
    ctx.strokeStyle = on ? 'rgba(255,255,255,0.24)' : hover ? COLORS.lineStrong : COLORS.line;
    ctx.stroke();
    ctx.fillStyle = on ? COLORS.accentInk : COLORS.text;
    ctx.font = `700 24px ${FONT}`;
    ctx.textAlign = 'center';
    ctx.fillText(valueText, x + w / 2, y + 44);
    ctx.textAlign = 'left';
    this.regions.push({ id, x, y: y + 10, w, h: 52 });
  }

  drawSettings(state) {
    const ctx = this.ctx;
    this.header('Impostazioni', 'Menu');
    const s = state.settings;
    const eye = Number(s.eyeHeight).toLocaleString('it-IT', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    let y = 132;
    this.drawStepperRow(y, 'Altezza occhi', 'Per visite da seduti o in piedi', `${eye} m`, 'eye:-', 'eye:+', 'passo 5 cm');
    y += 78;
    this.drawToggleRow(y, 'Rotazione', 'A scatti di 30° oppure fluida', s.snapTurn ? 'A scatti' : 'Fluida', 'turn', s.snapTurn);
    y += 78;
    this.drawToggleRow(y, 'Riduci campo visivo', 'Vignettatura durante movimento e rotazione', s.vignette ? 'Attiva' : 'Spenta', 'vignette', s.vignette);
    y += 78;
    this.drawStepperRow(y, 'Luce del sole', 'Luce ambiente uniforme sempre attiva', `${s.sunIntensity}%`, 'sun:-', 'sun:+', 'passo 10%');
    y += 78;
    this.drawStepperRow(y, 'Direzione del sole', 'Angolo orizzontale della luce', `${s.sunAzimuth}°`, 'sundir:-', 'sundir:+', 'passo 15°');
    y += 78;
    this.drawToggleRow(y, 'Ombre', 'Consigliate spente sul visore', s.shadows ? 'Accese' : 'Spente', 'shadows', s.shadows);
    y += 78;
    this.drawStepperRow(y, 'Scala modello', 'Correzione se l’esportazione è sbagliata', `${Math.round(state.scale * 100)}%`, 'scale:-', 'scale:+', 'passo 5%');
    y += 78;
    this.drawStepperRow(y, 'Rotazione modello', 'Gradi attorno all’asse verticale', `${Math.round(state.yawDeg)}°`, 'rot:-', 'rot:+', 'passo 15°');
    y += 78;
    this.button(M, y, CW, 58, 'Ripristina scala e orientamento', 'modelreset', { ghost: true, small: true });
    y += 68;
    ctx.fillStyle = COLORS.dim;
    ctx.font = `500 19px ${FONT}`;
    ctx.fillText('Il file originale non viene modificato. Le correzioni restano salvate per questo modello.', M + 4, Math.min(y + 14, 990));
  }

  drawViews(state) {
    const ctx = this.ctx;
    this.header('Viste salvate', 'Menu');
    this.button(M, 132, CW, 66, '+  Salva vista attuale', 'saveView', { primary: true });

    const views = state.views || [];
    const perPage = 6;
    const pages = Math.max(1, Math.ceil(views.length / perPage));
    this.viewPage = Math.max(0, Math.min(this.viewPage, pages - 1));
    const start = this.viewPage * perPage;
    const slice = views.slice(start, start + perPage);
    let y = 216;

    if (!slice.length) {
      roundRect(ctx, M, y, CW, 154, 16);
      ctx.fillStyle = 'rgba(255,255,255,0.035)';
      ctx.fill();
      ctx.strokeStyle = COLORS.line;
      ctx.stroke();
      ctx.fillStyle = COLORS.text;
      ctx.font = `650 27px ${FONT}`;
      ctx.textAlign = 'center';
      ctx.fillText('Nessuna vista disponibile', W / 2, y + 62);
      ctx.fillStyle = COLORS.muted;
      ctx.font = `500 22px ${FONT}`;
      ctx.fillText('Salva la posizione attuale o esporta le camere nel GLB.', W / 2, y + 102);
      ctx.textAlign = 'left';
    } else {
      for (const v of slice) {
        const hover = this.hoverId === `view:${v.id}`;
        roundRect(ctx, M, y, CW, 74, 15);
        ctx.fillStyle = hover ? COLORS.panelHover : COLORS.panel;
        ctx.fill();
        ctx.strokeStyle = hover ? COLORS.lineStrong : COLORS.line;
        ctx.lineWidth = 2;
        ctx.stroke();
        ctx.fillStyle = COLORS.text;
        ctx.font = `650 26px ${FONT}`;
        const nameMax = v.custom ? CW - 180 : CW - 40;
        ctx.fillText(truncate(ctx, v.name, nameMax), M + 20, y + 34);
        ctx.fillStyle = v.custom ? COLORS.teal : COLORS.accent;
        ctx.font = `700 17px ${FONT}`;
        ctx.fillText((v.custom ? 'SALVATA DA TE' : 'CAMERA GLB').toUpperCase(), M + 20, y + 58);
        this.regions.push({ id: `view:${v.id}`, x: M, y, w: CW, h: 74 });

        if (v.custom) {
          const dx = W - M - 72;
          const dh = this.hoverId === `viewdel:${v.id}`;
          roundRect(ctx, dx, y + 11, 58, 52, 12);
          ctx.fillStyle = dh ? 'rgba(255,124,118,0.28)' : 'rgba(255,255,255,0.055)';
          ctx.fill();
          ctx.strokeStyle = dh ? 'rgba(255,124,118,0.5)' : COLORS.line;
          ctx.stroke();
          ctx.fillStyle = COLORS.danger;
          ctx.font = `700 28px ${FONT}`;
          ctx.textAlign = 'center';
          ctx.fillText('×', dx + 29, y + 47);
          ctx.textAlign = 'left';
          this.regions.push({ id: `viewdel:${v.id}`, x: dx, y: y + 11, w: 58, h: 52 });
        }
        y += 84;
      }
    }

    // Paginazione
    if (pages > 1) {
      const py = 846;
      this.button(M, py, 170, 58, '‹ Precedente', 'views:prev', { small: true, disabled: this.viewPage === 0 });
      this.button(W - M - 170, py, 170, 58, 'Successiva ›', 'views:next', { small: true, disabled: this.viewPage >= pages - 1 });
      ctx.fillStyle = COLORS.muted;
      ctx.font = `600 22px ${FONT}`;
      ctx.textAlign = 'center';
      ctx.fillText(`Pagina ${this.viewPage + 1} di ${pages}`, W / 2, py + 38);
      ctx.textAlign = 'left';
    }

    ctx.fillStyle = COLORS.dim;
    ctx.font = `500 20px ${FONT}`;
    const hasCams = views.some((v) => !v.custom);
    ctx.fillText(
      hasCams
        ? 'Le camere arrivano dal GLB. Le viste “Salvata da te” restano nella memoria del visore.'
        : 'Questo GLB non contiene camere: le viste disponibili sono quelle salvate da te.',
      M + 4,
      942
    );
  }

  collectLayerRows(state) {
    const rows = [];
    const walk = (node) => {
      for (const child of node.children) {
        rows.push(child);
        if (this.isExpanded(child)) walk(child);
      }
    };
    if (state.tree && state.tree.root) walk(state.tree.root);
    return rows;
  }

  drawLayers(state) {
    const ctx = this.ctx;
    this.header('Livelli e parti', 'Menu');
    const allRows = this.collectLayerRows(state);
    const perPage = 8;
    const pages = Math.max(1, Math.ceil(allRows.length / perPage));
    this.layerPage = Math.max(0, Math.min(this.layerPage, pages - 1));
    const start = this.layerPage * perPage;
    const slice = allRows.slice(start, start + perPage);

    this.button(M, 132, 250, 56, 'Mostra tutto', 'layershowall', { small: true, ghost: true });
    this.button(W - M - 330, 132, 150, 56, '‹ Prec.', 'layers:prev', { small: true, ghost: true, disabled: this.layerPage === 0 });
    this.button(W - M - 168, 132, 168, 56, 'Succ. ›', 'layers:next', { small: true, ghost: true, disabled: this.layerPage >= pages - 1 });
    ctx.fillStyle = COLORS.muted;
    ctx.font = `600 21px ${FONT}`;
    ctx.textAlign = 'right';
    ctx.fillText(`${start + 1}–${Math.min(start + perPage, allRows.length)} di ${allRows.length}`, W - M, 214);
    ctx.textAlign = 'left';
    ctx.fillStyle = COLORS.dim;
    ctx.font = `500 19px ${FONT}`;
    ctx.fillText('Freccia: apri il gruppo · Casella: mostra o nascondi', M + 4, 214);

    let y = 230;
    if (!slice.length) {
      roundRect(ctx, M, y, CW, 120, 16);
      ctx.fillStyle = COLORS.panel;
      ctx.fill();
      ctx.fillStyle = COLORS.muted;
      ctx.font = `500 25px ${FONT}`;
      ctx.textAlign = 'center';
      ctx.fillText('Nessun nodo con contenuto da mostrare.', W / 2, y + 68);
      ctx.textAlign = 'left';
    }
    for (const node of slice) {
      const rowH = 66;
      const depth = Math.min(Math.max(0, node.depth - 1), 6);
      const x0 = M + 8 + depth * 22;
      const hasKids = node.children.length > 0;
      const expanded = this.isExpanded(node);
      const visible = state.isNodeVisible(node.id);
      const inherited = !visible ? false : state.hasHiddenAncestor(node.id);
      const toggleId = `layer:${node.id}`;
      const expandId = `expand:${node.id}`;
      const rowHover = this.hoverId === toggleId || this.hoverId === expandId;

      roundRect(ctx, M, y, CW, rowH - 4, 12);
      ctx.fillStyle = rowHover ? 'rgba(255,255,255,0.075)' : 'rgba(255,255,255,0.025)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(255,255,255,0.055)';
      ctx.lineWidth = 1.5;
      ctx.stroke();

      // Freccia di espansione
      if (hasKids) {
        ctx.fillStyle = this.hoverId === expandId ? COLORS.accent : COLORS.muted;
        ctx.font = `700 24px ${FONT}`;
        ctx.textAlign = 'center';
        ctx.fillText(expanded ? '▾' : '▸', x0 + 18, y + 40);
        ctx.textAlign = 'left';
        this.regions.push({ id: expandId, x: x0, y, w: 38, h: rowH - 4 });
      }

      // Casella mostra/nascondi
      const cx = x0 + 42;
      const cy = y + 15;
      roundRect(ctx, cx, cy, 34, 34, 9);
      ctx.fillStyle = visible ? COLORS.accent : 'rgba(255,255,255,0.06)';
      ctx.fill();
      ctx.strokeStyle = visible ? 'rgba(255,255,255,0.24)' : COLORS.lineStrong;
      ctx.lineWidth = 2;
      ctx.stroke();
      if (visible) {
        ctx.strokeStyle = COLORS.accentInk;
        ctx.lineWidth = 4;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.beginPath();
        ctx.moveTo(cx + 8, cy + 17);
        ctx.lineTo(cx + 14, cy + 24);
        ctx.lineTo(cx + 26, cy + 10);
        ctx.stroke();
        ctx.lineCap = 'butt';
      }
      const textX = x0 + 88;
      ctx.fillStyle = visible ? (inherited ? '#9aa8ba' : COLORS.text) : COLORS.dim;
      ctx.font = `600 25px ${FONT}`;
      const countText = node.subtreeMeshes ? `${node.subtreeMeshes} mesh` : '';
      ctx.fillText(truncate(ctx, node.name, CW - (textX - M) - 118), textX, y + 40);
      if (countText) {
        ctx.fillStyle = COLORS.dim;
        ctx.font = `500 18px ${FONT}`;
        ctx.textAlign = 'right';
        ctx.fillText(countText, W - M - 16, y + 39);
        ctx.textAlign = 'left';
      }
      this.regions.push({ id: toggleId, x: cx, y, w: W - M - 8 - cx, h: rowH - 4 });
      y += rowH;
    }

    ctx.fillStyle = COLORS.dim;
    ctx.font = `500 19px ${FONT}`;
    const hidden = state.hiddenCount || 0;
    ctx.fillText(hidden ? `${hidden} parti nascoste. Le collisioni seguono le parti visibili.` : 'Tutte le parti sono visibili. Le collisioni seguono le parti visibili.', M + 4, 970);
  }

  drawInfo(state) {
    const ctx = this.ctx;
    this.header('Informazioni', 'Strumento');
    const info = state.info;

    roundRect(ctx, M, 140, CW, 150, 18);
    ctx.fillStyle = COLORS.accentSoft;
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,178,87,0.3)';
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.fillStyle = COLORS.text;
    ctx.font = `700 30px ${FONT}`;
    ctx.fillText('Punta un oggetto e premi il grilletto', M + 24, 194);
    ctx.fillStyle = COLORS.muted;
    ctx.font = `500 23px ${FONT}`;
    ctx.fillText('Il nome, le dimensioni di ingombro e i dati extras compaiono qui.', M + 24, 234);
    ctx.fillText('Il riquadro arancione nella scena indica l’oggetto puntato.', M + 24, 266);

    if (info) {
      let y = 330;
      ctx.fillStyle = COLORS.accent;
      ctx.font = `800 20px ${FONT}`;
      ctx.fillText('OGGETTO SELEZIONATO', M + 4, y);
      y += 44;
      ctx.fillStyle = COLORS.text;
      ctx.font = `700 36px ${FONT}`;
      const nameLines = wrapLines(ctx, info.name, CW - 8, 2);
      for (const line of nameLines) {
        ctx.fillText(line, M + 4, y);
        y += 44;
      }
      y += 8;
      roundRect(ctx, M, y, CW, 100, 16);
      ctx.fillStyle = COLORS.panel;
      ctx.fill();
      ctx.strokeStyle = COLORS.line;
      ctx.stroke();
      ctx.fillStyle = COLORS.muted;
      ctx.font = `600 20px ${FONT}`;
      ctx.fillText('INGOMBRO (LARGHEZZA × ALTEZZA × PROFONDITÀ)', M + 20, y + 34);
      ctx.fillStyle = COLORS.text;
      ctx.font = `700 34px ${FONT}`;
      ctx.fillText(info.dimsText, M + 20, y + 78);
      y += 128;

      ctx.fillStyle = COLORS.accent;
      ctx.font = `800 20px ${FONT}`;
      ctx.fillText('DATI EXTRAS', M + 4, y);
      y += 36;
      if (info.extrasText && info.extrasText.length) {
        ctx.fillStyle = '#dbe6f2';
        ctx.font = `500 23px ${FONT}`;
        for (const entry of info.extrasText.slice(0, 6)) {
          const lines = wrapLines(ctx, entry, CW - 12, 2);
          for (const line of lines) {
            ctx.fillText(line, M + 10, y);
            y += 32;
          }
          y += 3;
          if (y > 946) break;
        }
      } else {
        ctx.fillStyle = COLORS.muted;
        ctx.font = `500 24px ${FONT}`;
        ctx.fillText('Nessun dato extras su questo nodo.', M + 10, y + 4);
        y += 40;
      }
      if (info.meshCount > 1) {
        ctx.fillStyle = COLORS.dim;
        ctx.font = `500 20px ${FONT}`;
        if (y < 960) ctx.fillText(`${info.meshCount} mesh nel gruppo selezionato.`, M + 10, Math.max(y + 12, 960));
      }
    } else {
      ctx.fillStyle = COLORS.muted;
      ctx.font = `500 26px ${FONT}`;
      ctx.fillText('Nessun oggetto selezionato per ora.', M + 8, 390);
    }
  }

  drawMeasure(state) {
    const ctx = this.ctx;
    this.header('Misure', 'Strumento');
    const m = state.measure || { count: 0, text: '', detail: '' };

    roundRect(ctx, M, 148, CW, 270, 20);
    ctx.fillStyle = COLORS.panel;
    ctx.fill();
    ctx.strokeStyle = COLORS.lineStrong;
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.fillStyle = COLORS.accent;
    ctx.font = `800 20px ${FONT}`;
    ctx.textAlign = 'center';
    ctx.fillText('DISTANZA TRA I DUE PUNTI', W / 2, 192);
    ctx.fillStyle = m.count >= 2 ? COLORS.text : COLORS.muted;
    ctx.font = m.count >= 2 ? `800 66px ${FONT}` : `600 32px ${FONT}`;
    const main = m.count >= 2 ? m.text : m.count === 1 ? 'Primo punto fissato' : 'Nessun punto';
    ctx.fillText(truncate(ctx, main, CW - 60), W / 2, 276);
    ctx.fillStyle = m.count >= 2 ? COLORS.accent : COLORS.muted;
    ctx.font = `650 28px ${FONT}`;
    ctx.fillText(truncate(ctx, m.count >= 2 ? m.detail : 'Punta una superficie e premi il grilletto', CW - 60), W / 2, 330);
    if (m.count === 1) {
      ctx.fillStyle = COLORS.muted;
      ctx.font = `500 24px ${FONT}`;
      ctx.fillText('Ora punta il secondo punto e premi di nuovo il grilletto.', W / 2, 378);
    }
    ctx.textAlign = 'left';

    const tips = [
      '1. Punta la prima superficie con il raggio del controller.',
      '2. Premi il grilletto: compare un segnaposto e parte la linea.',
      '3. Punta il secondo punto e premi il grilletto: la distanza appare qui.',
      '4. Un nuovo grilletto dopo due punti fa ripartire la misura.',
    ];
    ctx.fillStyle = COLORS.muted;
    ctx.font = `500 24px ${FONT}`;
    tips.forEach((t, i) => ctx.fillText(wrapLines(ctx, t, CW - 10, 2)[0], M + 6, 486 + i * 54));

    ctx.fillStyle = COLORS.dim;
    ctx.font = `500 21px ${FONT}`;
    ctx.fillText('La distanza è calcolata nello spazio del modello, con la scala corretta applicata.', M + 6, 742);

    this.button(M, 800, CW, 74, 'Azzera misura', 'measure:reset', { ghost: true });
    ctx.fillStyle = COLORS.dim;
    ctx.font = `500 20px ${FONT}`;
    ctx.textAlign = 'center';
    ctx.fillText('La misura resta in scena anche dopo aver cambiato strumento.', W / 2, 922);
    ctx.textAlign = 'left';
  }

  drawGuide(state) {
    const ctx = this.ctx;
    this.header('Guida ai comandi', 'Primo avvio');
    const lines = [
      ['Stick sinistro', 'Ti muovi in scala 1:1. In Volo avanzi e indietreggi. Nel plastico ruoti il modello.'],
      ['Stick destro', 'Ruoti la visuale a scatti o in modo fluido. In Volo sali e scendi. Nel plastico ingrandisci.'],
      ['Grilletto', 'Seleziona i pulsanti del menu, teletrasporta, misura o sceglie il punto nel plastico.'],
      ['Tasto Y (sinistra)', 'Apre e chiude questo menu.'],
      ['Tasto X (sinistra)', 'Cambia modalità: Cammina, Teletrasporto, Volo.'],
      ['Tasto A (destra)', 'Conferma nel plastico e fissa le informazioni sull’oggetto puntato.'],
      ['Tasto B (destra)', 'Torna al punto di partenza. Nel plastico esce dalla vista.'],
    ];
    let y = 154;
    for (const [key, text] of lines) {
      roundRect(ctx, M, y - 2, CW, 96, 15);
      ctx.fillStyle = 'rgba(255,255,255,0.04)';
      ctx.fill();
      ctx.fillStyle = COLORS.accent;
      ctx.font = `800 23px ${FONT}`;
      ctx.fillText(key, M + 18, y + 34);
      ctx.fillStyle = '#e4ebf3';
      ctx.font = `500 22px ${FONT}`;
      const wrapped = wrapLines(ctx, text, CW - 36, 2);
      wrapped.forEach((l, i) => ctx.fillText(l, M + 18, y + 62 + i * 25));
      y += 104;
    }
    ctx.fillStyle = COLORS.teal;
    ctx.font = `600 21px ${FONT}`;
    wrapLines(ctx, 'Suggerimento: se il movimento dà fastidio, usa rotazione a scatti e riduzione del campo visivo.', CW - 8, 2)
      .forEach((line, i) => ctx.fillText(line, M + 4, y + 8 + i * 27));
  }
}
