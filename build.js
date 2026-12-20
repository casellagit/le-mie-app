const fs = require('fs');
const path = require('path');

const SRC = 'apps';
const OUT = 'dist';
const META_FILE = 'apps.meta.json';
const FAVICON = 'favicon-CV.svg';

fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });

const hasFavicon = fs.existsSync(FAVICON);
if (hasFavicon) fs.copyFileSync(FAVICON, path.join(OUT, FAVICON));

const ICON_TAG = hasFavicon
  ? `<link rel="icon" type="image/svg+xml" href="./${FAVICON}">`
  : '';

let meta = {};
if (fs.existsSync(META_FILE)) {
  meta = JSON.parse(fs.readFileSync(META_FILE, 'utf8'));
}

const apps = [];
for (const name of fs.readdirSync(SRC).sort()) {
  const dir = path.join(SRC, name);
  if (!fs.statSync(dir).isDirectory()) continue;

  const cfg = meta[name] || {};
  if (cfg.hidden) continue;

  fs.cpSync(dir, path.join(OUT, name), { recursive: true });

  const outIdx = path.join(OUT, name, 'index.html');
  if (fs.existsSync(outIdx) && ICON_TAG) {
    let html = fs.readFileSync(outIdx, 'utf8');
    if (!/rel=["'](shortcut )?icon["']/i.test(html)) {
      html = html.replace(/<head[^>]*>/i, (m) => `${m}\n${ICON_TAG}`);
      fs.writeFileSync(outIdx, html);
    }
  }

  let title = name;
  const idx = path.join(dir, 'index.html');
  if (fs.existsSync(idx)) {
    const m = fs.readFileSync(idx, 'utf8').match(/<title>(.*?)<\/title>/is);
    if (m && m[1].trim()) title = m[1].trim();
  }

  apps.push({
    name,
    title: cfg.title || title,
    desc: cfg.desc || '',
    category: cfg.category || 'Altro',
    icon: cfg.icon || '⚡',
    accent: cfg.accent || '#3b82f6',
    order: typeof cfg.order === 'number' ? cfg.order : 999,
  });
}

apps.sort((a, b) => a.order - b.order || a.title.localeCompare(b.title, 'it'));

const esc = (s) =>
  String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const cards = apps
  .map(
    (a) => `
    <a class="card" href="./${esc(a.name)}/" data-cat="${esc(a.category.toLowerCase())}" data-search="${esc(`${a.title} ${a.desc} ${a.category} ${a.name}`.toLowerCase())}" style="--accent:${esc(a.accent)}">
      <div class="card-top">
        <span class="icon" aria-hidden="true">${esc(a.icon)}</span>
        <span class="badge">${esc(a.category)}</span>
      </div>
      <div class="title">${esc(a.title)}</div>
      ${a.desc ? `<div class="desc">${esc(a.desc)}</div>` : ''}
    </a>`
  )
  .join('\n');

const categories = ['Tutte', ...new Set(apps.map((a) => a.category))];
const filters = categories
  .map((c, i) => `<button type="button" class="chip${i === 0 ? ' active' : ''}" data-cat="${esc(c.toLowerCase())}">${esc(c)}</button>`)
  .join('\n');

fs.writeFileSync(
  path.join(OUT, 'index.html'),
  `<!DOCTYPE html>
<html lang="it">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Le app di Enzo</title>
${ICON_TAG}
<style>
  :root { color-scheme: light dark; --bg: #0f1115; --fg: #eef1f6; --card: #171a21; --border: #2a2f3a; --muted: #9aa3b2; }
  @media (prefers-color-scheme: light) {
    :root { --bg: #f6f7f9; --fg: #141820; --card: #ffffff; --border: #dfe3ea; --muted: #5a6475; }
  }
  * { box-sizing: border-box; }
  body { margin: 0; font-family: system-ui, -apple-system, sans-serif; background: var(--bg); color: var(--fg); }
  .wrap { max-width: 920px; margin: 2.5rem auto; padding: 0 1.25rem; }
  header { display: flex; flex-wrap: wrap; gap: 1rem; align-items: center; justify-content: space-between; margin-bottom: 1.25rem; }
  h1 { margin: 0; font-size: 1.75rem; }
  .search { width: 100%; max-width: 280px; padding: 0.6rem 0.85rem; border-radius: 10px; border: 1px solid var(--border); background: var(--card); color: inherit; font: inherit; }
  .filters { display: flex; flex-wrap: wrap; gap: 0.5rem; margin-bottom: 1.5rem; }
  .chip { padding: 0.4rem 0.8rem; border-radius: 999px; border: 1px solid var(--border); background: transparent; color: var(--muted); cursor: pointer; font: inherit; font-size: 0.9rem; }
  .chip.active, .chip:hover { color: var(--fg); border-color: var(--fg); }
  .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(240px, 1fr)); gap: 1rem; }
  .card { display: flex; flex-direction: column; gap: 0.55rem; padding: 1.15rem; border-radius: 14px; border: 1px solid var(--border); border-top: 3px solid var(--accent); background: var(--card); text-decoration: none; color: inherit; transition: transform 0.14s ease, border-color 0.14s ease; }
  .card:hover { transform: translateY(-2px); border-color: var(--accent); }
  .card-top { display: flex; align-items: center; justify-content: space-between; gap: 0.5rem; }
  .icon { font-size: 1.4rem; }
  .badge { font-size: 0.75rem; padding: 0.2rem 0.55rem; border-radius: 999px; background: color-mix(in srgb, var(--accent) 18%, transparent); color: var(--fg); }
  .title { font-weight: 700; font-size: 1.05rem; }
  .desc { color: var(--muted); font-size: 0.9rem; line-height: 1.35; }
  .hidden { display: none; }
</style>
</head>
<body>
<div class="wrap">
  <header>
    <h1>Le app di Enzo</h1>
    <input id="q" class="search" type="search" placeholder="Cerca app..." autocomplete="off">
  </header>
  <div class="filters">${filters}</div>
  <div class="grid" id="grid">
${cards}
  </div>
</div>
<script>
  const q = document.getElementById('q');
  const chips = [...document.querySelectorAll('.chip')];
  const cards = [...document.querySelectorAll('.card')];
  let activeCat = 'tutte';

  function apply() {
    const term = q.value.trim().toLowerCase();
    for (const el of cards) {
      const okCat = activeCat === 'tutte' || el.dataset.cat === activeCat;
      const okTxt = !term || el.dataset.search.includes(term);
      el.classList.toggle('hidden', !(okCat && okTxt));
    }
  }
  q.addEventListener('input', apply);
  for (const ch of chips) {
    ch.addEventListener('click', () => {
      chips.forEach((c) => c.classList.remove('active'));
      ch.classList.add('active');
      activeCat = ch.dataset.cat;
      apply();
    });
  }
</script>
</body>
</html>`
);