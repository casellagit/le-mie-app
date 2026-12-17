import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import { KTX2Loader } from 'three/addons/loaders/KTX2Loader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';

/** Limite oltre il quale il file viene rifiutato prima ancora di essere letto. */
export const MAX_FILE_BYTES = 450 * 1024 * 1024;
/** Sopra questa soglia il modello si apre, ma con un avviso. */
export const WARN_FILE_BYTES = 160 * 1024 * 1024;

const EXTENSION_LABELS = {
  KHR_draco_mesh_compression: 'compressione Draco',
  EXT_meshopt_compression: 'compressione Meshopt',
  KHR_texture_basisu: 'texture compresse KTX2 / Basis',
  KHR_texture_transform: 'trasformazione delle texture',
  KHR_materials_unlit: 'materiali senza luce',
  KHR_lights_punctual: 'luci del modello',
  KHR_mesh_quantization: 'geometrie quantizzate',
  EXT_texture_webp: 'texture WebP',
  EXT_texture_avif: 'texture AVIF',
  KHR_materials_clearcoat: 'verniciatura (clearcoat)',
  KHR_materials_transmission: 'materiali trasparenti in trasmissione',
  KHR_materials_volume: 'volume dei materiali',
  KHR_materials_ior: 'indice di rifrazione',
  KHR_materials_specular: 'riflessi speculari',
  KHR_materials_sheen: 'effetto tessuto (sheen)',
  KHR_materials_iridescence: 'iridescenza',
  KHR_materials_anisotropy: 'anisotropia',
  KHR_materials_emissive_strength: 'intensità emissiva',
  KHR_materials_dispersion: 'dispersione',
  KHR_materials_variants: 'varianti dei materiali',
  KHR_texture_basisu: 'texture KTX2 / Basis',
};

const SUPPORTED_REQUIRED = new Set(Object.keys(EXTENSION_LABELS).concat(['KHR_materials_unlit']));

export class ModelError extends Error {
  constructor(title, message, detail) {
    super(message);
    this.name = 'ModelError';
    this.title = title;
    this.userMessage = message;
    this.detail = detail || null;
  }
}

export function extensionLabel(ext) {
  return EXTENSION_LABELS[ext] || ext;
}

function readHeader(buffer) {
  if (!(buffer instanceof ArrayBuffer) || buffer.byteLength < 20) {
    throw new ModelError('File non valido', 'Il file è vuoto o troppo piccolo per essere un GLB.');
  }
  const dv = new DataView(buffer);
  const magic = dv.getUint32(0, true);
  if (magic !== 0x46546c67) {
    throw new ModelError(
      'File non valido',
      'Questo file non è un GLB. La prima versione legge solo modelli in formato glTF 2.0 binario (.glb).'
    );
  }
  const version = dv.getUint32(4, true);
  const declared = dv.getUint32(8, true);
  if (version !== 2) {
    throw new ModelError('Versione non supportata', `Il file usa glTF versione ${version}. Questa app legge solo glTF 2.0.`);
  }
  if (declared > buffer.byteLength + 4) {
    throw new ModelError('File danneggiato', 'Il file sembra incompleto: la dimensione dichiarata non corrisponde al contenuto.');
  }
  const jsonLen = dv.getUint32(12, true);
  const jsonType = dv.getUint32(16, true);
  if (jsonType !== 0x4e4f534a || 20 + jsonLen > buffer.byteLength) {
    throw new ModelError('File danneggiato', 'Il file non contiene un’intestazione glTF valida.');
  }
  let json;
  try {
    const text = new TextDecoder('utf-8').decode(new Uint8Array(buffer, 20, jsonLen));
    json = JSON.parse(text);
  } catch (err) {
    throw new ModelError('File danneggiato', 'I dati interni del modello non sono leggibili. Il file potrebbe essere rovinato.');
  }
  if (!json.asset || !String(json.asset.version || '').startsWith('2')) {
    throw new ModelError('Versione non supportata', 'Il modello non dichiara glTF 2.0.');
  }
  return json;
}

/**
 * Controlla il file prima della decodifica e restituisce il JSON glTF.
 * Serve a dare messaggi chiari per estensioni mancanti o file rovinati.
 */
export function inspectGlb(buffer) {
  const json = readHeader(buffer);
  const required = Array.isArray(json.extensionsRequired) ? json.extensionsRequired : [];
  const missing = required.filter((ext) => !SUPPORTED_REQUIRED.has(ext));
  if (missing.length) {
    const names = missing.map((ext) => `“${ext}”`).join(', ');
    throw new ModelError(
      'Funzione non supportata',
      `Il modello richiede ${names}. Questa versione non la legge. Esporta il GLB senza questa estensione oppure usa solo Draco, Meshopt, KTX2, trasformazione texture, materiali senza luce e luci.`,
      { missing }
    );
  }
  return json;
}

function triCountOfGeometry(geometry) {
  if (!geometry) return 0;
  const index = geometry.getIndex();
  if (index) return Math.floor(index.count / 3);
  const pos = geometry.getAttribute('position');
  return pos ? Math.floor(pos.count / 3) : 0;
}

/** Estrae i dati utili di un oggetto: extras del nodo, senza campi interni di Three.js. */
export function getExtras(object) {
  const out = {};
  if (!object || !object.userData) return out;
  for (const [key, value] of Object.entries(object.userData)) {
    if (key === 'gltfExtensions' || key.startsWith('_')) continue;
    if (value === undefined || value === null) continue;
    // GLTFLoader copia il nome del nodo in userData.name: non è un dato extras del file.
    if (key === 'name' && value === object.name) continue;
    out[key] = value;
  }
  return out;
}

export function extrasCount(extras) {
  return Object.keys(extras || {}).length;
}

/**
 * Costruisce l'albero dei nodi a partire dalla scena GLTF.
 * Ogni voce mantiene il riferimento all'oggetto Three.js e il percorso stabile
 * (indici dei figli) usato per salvare lo stato mostra/nascondi.
 */
export function buildTree(scene) {
  const nodes = [];
  const byObject = new Map();

  function visit(obj, parent, childIndex, parentPath) {
    const id = nodes.length;
    const path = parent ? (parentPath ? `${parentPath}.${childIndex}` : String(childIndex)) : '';
    const node = {
      id,
      path,
      name: obj.name && obj.name.trim() ? obj.name.trim() : parent ? `Nodo ${id}` : 'Modello',
      object: obj,
      parentId: parent ? parent.id : -1,
      children: [],
      depth: parent ? parent.depth + 1 : 0,
      meshCount: 0,
      triCount: 0,
      subtreeTri: 0,
      subtreeMeshes: 0,
      isMesh: !!obj.isMesh,
      hasExtras: false,
      isCamera: !!obj.isCamera,
      isLight: !!obj.isLight,
      expanded: false,
    };
    nodes.push(node);
    byObject.set(obj, node);
    if (parent) parent.children.push(node);

    const kids = obj.children || [];
    for (let i = 0; i < kids.length; i++) visit(kids[i], node, i, path);

    if (obj.isMesh) {
      node.meshCount = 1;
      node.triCount = triCountOfGeometry(obj.geometry);
    }
    node.hasExtras = extrasCount(getExtras(obj)) > 0;
    return node;
  }

  const root = visit(scene, null, 0, '');
  // Somme dal basso verso l'alto.
  for (let i = nodes.length - 1; i >= 0; i--) {
    const n = nodes[i];
    if (n.parentId >= 0) {
      const p = nodes[n.parentId];
      p.subtreeTri += n.triCount + n.children.reduce((s, c) => s + c.subtreeTri, 0);
      p.subtreeMeshes += n.meshCount + n.children.reduce((s, c) => s + c.subtreeMeshes, 0);
    }
  }
  // Ricalcolo semplice e sicuro per ogni sottoalbero.
  const calc = (n) => {
    let tri = n.triCount;
    let meshes = n.meshCount;
    for (const c of n.children) {
      const r = calc(c);
      tri += r.tri;
      meshes += r.meshes;
    }
    n.subtreeTri = tri;
    n.subtreeMeshes = meshes;
    return { tri, meshes };
  };
  calc(root);

  const byPath = new Map(nodes.map((n) => [n.path, n]));
  const byId = new Map(nodes.map((n) => [n.id, n]));
  return { root, nodes, byPath, byId, byObject };
}

export function computeStats(scene, tree, bufferByteLength, json) {
  let drawCalls = 0;
  let triangles = 0;
  let instancedMeshes = 0;
  const materials = new Set();
  const textures = new Set();
  const geometries = new Set();
  const cameras = [];
  const lights = [];
  let extrasObjects = 0;
  let extrasMaterials = 0;

  scene.traverse((obj) => {
    if (obj.isMesh) {
      drawCalls += 1;
      triangles += triCountOfGeometry(obj.geometry);
      if (obj.isInstancedMesh) instancedMeshes += 1;
      geometries.add(obj.geometry);
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const m of mats) {
        if (!m) continue;
        materials.add(m);
        for (const key of Object.keys(m)) {
          const val = m[key];
          if (val && val.isTexture) textures.add(val);
        }
        if (extrasCount(getExtras(m)) > 0) extrasMaterials += 1;
      }
    } else if (obj.isCamera) {
      cameras.push(obj);
    } else if (obj.isLight) {
      lights.push(obj);
    }
    if (extrasCount(getExtras(obj)) > 0) extrasObjects += 1;
  });

  const box = new THREE.Box3().setFromObject(scene);
  const size = box.getSize(new THREE.Vector3());
  const center = box.getCenter(new THREE.Vector3());

  return {
    fileName: '',
    fileSize: bufferByteLength,
    triangles,
    drawCalls,
    geometries: geometries.size,
    nodes: Array.isArray(json.nodes) ? json.nodes.length : Math.max(0, tree.nodes.length - 1),
    objects: tree.nodes.length,
    meshes: tree.nodes.filter((n) => n.isMesh).length,
    materials: materials.size,
    textures: textures.size,
    cameras: cameras.length,
    lights: lights.length,
    instancedMeshes,
    extrasObjects,
    extrasMaterials,
    bbox: { size: [size.x, size.y, size.z], center: [center.x, center.y, center.z], box },
    extensionsUsed: Array.isArray(json.extensionsUsed) ? json.extensionsUsed : [],
    extensionsRequired: Array.isArray(json.extensionsRequired) ? json.extensionsRequired : [],
    generator: (json.asset && json.asset.generator) || '',
  };
}

export function collectCameras(scene) {
  const cams = [];
  scene.updateMatrixWorld(true);
  scene.traverse((obj) => {
    if (!obj.isCamera) return;
    const pos = new THREE.Vector3();
    const quat = new THREE.Quaternion();
    obj.getWorldPosition(pos);
    obj.getWorldQuaternion(quat);
    cams.push({ name: obj.name || 'Camera', object: obj, position: pos.toArray(), quaternion: quat.toArray() });
  });
  return cams;
}

function makeModelError(err) {
  if (err instanceof ModelError) return err;
  const msg = String((err && err.message) || err || 'Errore sconosciuto');
  if (err && err.name === 'QuotaExceededError') {
    return new ModelError('Spazio esaurito', 'La memoria del browser è piena. Elimina qualche modello e riprova.');
  }
  if (/draco/i.test(msg)) {
    return new ModelError(
      'Compressione non valida',
      'Il file usa la compressione Draco, ma i dati non sono leggibili. Esporta di nuovo il modello con Draco attivo.'
    );
  }
  if (/meshopt/i.test(msg)) {
    return new ModelError('Compressione non valida', 'Il file usa la compressione Meshopt, ma i dati non sono leggibili. Esporta di nuovo il modello.');
  }
  if (/ktx2|basis|transcoder/i.test(msg)) {
    return new ModelError('Texture non valide', 'Il file usa texture KTX2 / Basis, ma non è stato possibile decodificarle.');
  }
  if (/unknown extension|not supported|unsupported/i.test(msg)) {
    return new ModelError(
      'Funzione non supportata',
      'Il modello usa una funzione che questa versione non legge. Esporta il GLB con le estensioni supportate.'
    );
  }
  if (/Failed to fetch|NetworkError|Load failed|CORS/i.test(msg)) {
    return new ModelError(
      'Download non riuscito',
      'Non è stato possibile scaricare il file dal link. Controlla la connessione e che il server autorizzi la lettura del file.'
    );
  }
  if (/out of memory|allocation|Array buffer allocation|memory/i.test(msg)) {
    return new ModelError(
      'Modello troppo pesante',
      'Il modello supera la memoria disponibile sul dispositivo. Riduci il numero di triangoli, texture e oggetti.'
    );
  }
  if (/Unexpected token|JSON|Invalid|malformed|corrupt|Unsupported asset/i.test(msg)) {
    return new ModelError('File danneggiato', 'Il file GLB non è leggibile o è incompleto. Prova a esportarlo di nuovo.');
  }
  return new ModelError('Caricamento non riuscito', 'Non è stato possibile aprire il modello. ' + msg);
}

let sharedDraco = null;
let sharedKtx2 = null;

function ensureLoaders(renderer) {
  if (!sharedDraco) {
    sharedDraco = new DRACOLoader();
    sharedDraco.setDecoderPath('./decoders/draco/');
    sharedDraco.setDecoderConfig({ type: 'wasm' });
  }
  if (!sharedKtx2) {
    sharedKtx2 = new KTX2Loader();
    sharedKtx2.setTranscoderPath('./decoders/basis/');
    sharedKtx2.detectSupport(renderer);
  }
}

/**
 * Decodifica un buffer GLB. Restituisce scena, albero e statistiche.
 * Non modifica il file originale.
 */
export async function parseGlb(buffer, { renderer, onStage, fileName = '' } = {}) {
  if (buffer.byteLength > MAX_FILE_BYTES) {
    throw new ModelError(
      'File troppo pesante',
      `Il file pesa ${(buffer.byteLength / 1048576).toFixed(0)} MB. Il limite di questa versione è ${Math.round(MAX_FILE_BYTES / 1048576)} MB. Riduci texture e geometrie prima di esportare.`
    );
  }
  const json = inspectGlb(buffer);
  ensureLoaders(renderer);

  let stage = 'Lettura del modello…';
  const stageTimer = setInterval(() => {
    if (onStage) onStage(stage);
  }, 500);

  const loader = new GLTFLoader();
  loader.setDRACOLoader(sharedDraco);
  loader.setKTX2Loader(sharedKtx2);
  loader.setMeshoptDecoder(MeshoptDecoder);

  try {
    if (onStage) onStage('Decodifica di geometrie e texture…');
    const gltf = await loader.parseAsync(buffer, './');
    stage = 'Analisi della gerarchia…';
    if (onStage) onStage(stage);
    const scene = gltf.scene || (gltf.scenes && gltf.scenes[0]);
    if (!scene) throw new ModelError('File vuoto', 'Il modello non contiene una scena da mostrare.');

    scene.updateMatrixWorld(true);
    const tree = buildTree(scene);
    const stats = computeStats(scene, tree, buffer.byteLength, json);
    stats.fileName = fileName;
    const cameras = collectCameras(scene);

    return { gltf, scene, tree, stats, cameras, json };
  } catch (err) {
    throw makeModelError(err);
  } finally {
    clearInterval(stageTimer);
  }
}

/** Crea la miniatura JPEG del modello senza toccare la scena principale. */
export function createThumbnail(scene, width = 480, height = 300) {
  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false, preserveDrawingBuffer: true, powerPreference: 'high-performance' });
    renderer.setPixelRatio(1);
    renderer.setSize(width, height, false);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.05;

    const thumbScene = new THREE.Scene();
    thumbScene.background = new THREE.Color('#1a2838');
    const hemi = new THREE.HemisphereLight(0xffffff, 0x9aa6b4, 2.0);
    thumbScene.add(hemi);
    const dir = new THREE.DirectionalLight(0xfff3e2, 2.2);
    dir.position.set(4, 8, 5);
    thumbScene.add(dir);

    const parent = scene.parent;
    if (parent) parent.remove(scene);
    thumbScene.add(scene);
    scene.updateMatrixWorld(true);

    const box = new THREE.Box3().setFromObject(scene);
    const size = box.getSize(new THREE.Vector3());
    const center = box.getCenter(new THREE.Vector3());
    const maxDim = Math.max(size.x, size.y, size.z, 0.001);
    const fov = 32;
    const aspect = width / height;
    const vFov = THREE.MathUtils.degToRad(fov);
    const dist = Math.max(maxDim / (2 * Math.tan(vFov / 2) * aspect), size.y / (2 * Math.tan(vFov / 2))) * 1.12;
    const camera = new THREE.PerspectiveCamera(fov, aspect, 0.01, maxDim * 20 + 100);
    const direction = new THREE.Vector3(0.75, 0.55, 1).normalize();
    camera.position.copy(center).addScaledVector(direction, dist);
    camera.lookAt(center);

    renderer.render(thumbScene, camera);
    const dataUrl = renderer.domElement.toDataURL('image/jpeg', 0.84);

    thumbScene.remove(scene);
    if (parent) parent.add(scene);
    renderer.dispose();
    renderer.forceContextLoss();
    return dataUrl;
  } catch (err) {
    console.warn('Miniatura non creata:', err);
    if (renderer) {
      try {
        renderer.dispose();
      } catch (_) {
        /* ignora */
      }
    }
    return '';
  }
}

/** Traduce un errore in titolo + messaggio comprensibile. */
export function toFriendlyError(err) {
  const e = makeModelError(err);
  return { title: e.title || 'Caricamento non riuscito', message: e.userMessage || e.message };
}
