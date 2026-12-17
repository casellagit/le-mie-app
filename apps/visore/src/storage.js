const DB_NAME = 'casa-vr';
const DB_VERSION = 1;
const STORE = 'models';
const GLOBAL_KEY = 'casa-vr:settings:v1';
const PREF_PREFIX = 'casa-vr:model:';

let dbPromise = null;

function openDb() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    if (!('indexedDB' in window)) {
      reject(new Error('IndexedDB non disponibile in questo browser.'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) {
        const store = db.createObjectStore(STORE, { keyPath: 'id' });
        store.createIndex('date', 'date');
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Impossibile aprire l’archivio locale.'));
  });
  return dbPromise;
}

function tx(mode, fn) {
  return openDb().then(
    (db) =>
      new Promise((resolve, reject) => {
        const t = db.transaction(STORE, mode);
        const store = t.objectStore(STORE);
        let result;
        try {
          result = fn(store);
        } catch (err) {
          reject(err);
          return;
        }
        t.oncomplete = () => resolve(result && result.__req ? result.__req.result : result);
        t.onerror = () => reject(t.error || new Error('Errore nell’archivio locale.'));
        t.onabort = () => reject(t.error || new Error('Operazione annullata nell’archivio locale.'));
      })
  );
}

export function makeId() {
  if (crypto && crypto.randomUUID) return crypto.randomUUID();
  return 'm-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 9);
}

export async function listModels() {
  const items = await tx('readonly', (store) => ({ __req: store.getAll() }));
  return (items || []).sort((a, b) => (b.date || 0) - (a.date || 0));
}

export async function getModel(id) {
  return tx('readonly', (store) => ({ __req: store.get(id) }));
}

export async function putModel(record) {
  await tx('readwrite', (store) => {
    store.put(record);
  });
  return record;
}

export async function deleteModel(id) {
  await tx('readwrite', (store) => {
    store.delete(id);
  });
  try {
    localStorage.removeItem(PREF_PREFIX + id);
  } catch (_) {
    /* lo spazio locale può non essere disponibile */
  }
}

export async function storageEstimate() {
  try {
    if (navigator.storage && navigator.storage.estimate) {
      const est = await navigator.storage.estimate();
      return { usage: est.usage || 0, quota: est.quota || 0 };
    }
  } catch (_) {
    /* stima non disponibile */
  }
  return null;
}

export async function requestPersistentStorage() {
  try {
    if (navigator.storage && navigator.storage.persist) {
      return await navigator.storage.persist();
    }
  } catch (_) {
    /* alcuni browser non lo supportano */
  }
  return false;
}

/** Legge un Blob con avanzamento reale (0..1). */
export function readBlobWithProgress(blob, onProgress) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onprogress = (ev) => {
      if (ev.lengthComputable) onProgress(ev.loaded / ev.total);
    };
    reader.onload = () => {
      onProgress(1);
      resolve(reader.result);
    };
    reader.onerror = () => reject(reader.error || new Error('Lettura del file non riuscita.'));
    reader.readAsArrayBuffer(blob);
  });
}

const DEFAULT_SETTINGS = {
  eyeHeight: 1.65,
  snapTurn: true,
  vignette: true,
  sunIntensity: 100,
  sunAzimuth: 45,
  shadows: false,
  walkThrough: false,
};

export function loadSettings() {
  try {
    const raw = localStorage.getItem(GLOBAL_KEY);
    if (!raw) return { ...DEFAULT_SETTINGS };
    return { ...DEFAULT_SETTINGS, ...JSON.parse(raw) };
  } catch (_) {
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveSettings(settings) {
  try {
    localStorage.setItem(GLOBAL_KEY, JSON.stringify(settings));
  } catch (_) {
    /* spazio locale non disponibile */
  }
}

const DEFAULT_PREFS = {
  scale: 1,
  yawDeg: 0,
  hidden: [],
  views: [],
};

export function loadModelPrefs(id) {
  try {
    const raw = localStorage.getItem(PREF_PREFIX + id);
    if (!raw) return { ...DEFAULT_PREFS, hidden: [], views: [] };
    const data = JSON.parse(raw);
    return {
      ...DEFAULT_PREFS,
      ...data,
      hidden: Array.isArray(data.hidden) ? data.hidden : [],
      views: Array.isArray(data.views) ? data.views : [],
    };
  } catch (_) {
    return { ...DEFAULT_PREFS, hidden: [], views: [] };
  }
}

export function saveModelPrefs(id, prefs) {
  try {
    localStorage.setItem(PREF_PREFIX + id, JSON.stringify(prefs));
  } catch (_) {
    /* spazio locale non disponibile */
  }
}

export function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  const i = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const value = bytes / Math.pow(1024, i);
  return `${value.toLocaleString('it-IT', { maximumFractionDigits: value >= 100 || i === 0 ? 0 : 1 })} ${units[i]}`;
}

export function formatDate(ts) {
  if (!ts) return '—';
  try {
    return new Date(ts).toLocaleDateString('it-IT', { day: '2-digit', month: 'short', year: 'numeric' });
  } catch (_) {
    return '—';
  }
}
