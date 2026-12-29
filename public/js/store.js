// 本地持久化：设置放 localStorage，药水放 IndexedDB（失败时回退 localStorage）。
const SETTINGS_KEY = 'aoqimozhou.settings.v1';
const FALLBACK_KEY = 'aoqimozhou.potions.v1';

export const DEFAULT_SETTINGS = {
  protocol: 'openai',
  baseUrl: '',
  apiKey: '',
  model: '',
  maxTokens: 6000,
  temperature: 0.45,
  searchProvider: 'auto',
  tavilyKey: '',
};

export function loadSettings() {
  try {
    const raw = JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}');
    return { ...DEFAULT_SETTINGS, ...(raw && typeof raw === 'object' ? raw : {}) };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveSettings(s) {
  const clean = { ...DEFAULT_SETTINGS, ...s };
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(clean));
  return clean;
}

export function apiReady(s) {
  if (!s || !s.baseUrl || !s.model) return false;
  if (s.apiKey) return true;
  return /^https?:\/\/(localhost|127\.0\.0\.1|0\.0\.0\.0)(:|\/|$)/i.test(s.baseUrl);
}

/* ---------------- IndexedDB ---------------- */
const DB_NAME = 'aoqimozhou_db';
const STORE = 'potions';
let dbPromise = null;

function openDB() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    if (!('indexedDB' in window)) return reject(new Error('no indexedDB'));
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: 'id' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('IndexedDB 打开失败'));
  }).catch((e) => { dbPromise = null; throw e; });
  return dbPromise;
}

function tx(mode, fn) {
  return openDB().then((db) => new Promise((resolve, reject) => {
    const t = db.transaction(STORE, mode);
    const store = t.objectStore(STORE);
    let result;
    try { result = fn(store); } catch (e) { reject(e); return; }
    t.oncomplete = () => resolve(result && result.__req ? result.__req.result : result);
    t.onerror = () => reject(t.error || new Error('本地药水柜读写失败'));
    t.onabort = () => reject(t.error || new Error('本地药水柜写入被中止（可能空间不足）'));
  }));
}

function fallbackList() {
  try { return JSON.parse(localStorage.getItem(FALLBACK_KEY) || '[]'); } catch { return []; }
}
function fallbackSave(list) {
  try { localStorage.setItem(FALLBACK_KEY, JSON.stringify(list)); } catch { throw new Error('本地存储空间不足，请先导出并删除旧药水'); }
}

export async function listPotions() {
  try {
    const db = await openDB();
    return await new Promise((resolve, reject) => {
      const req = db.transaction(STORE, 'readonly').objectStore(STORE).getAll();
      req.onsuccess = () => resolve((req.result || []).sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt))));
      req.onerror = () => reject(req.error);
    });
  } catch {
    return fallbackList().sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  }
}

export async function getPotion(id) {
  try {
    const db = await openDB();
    return await new Promise((resolve, reject) => {
      const req = db.transaction(STORE, 'readonly').objectStore(STORE).get(id);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return fallbackList().find((p) => p.id === id) || null;
  }
}

export async function putPotion(potion) {
  try {
    await tx('readwrite', (store) => { store.put(potion); });
  } catch (e) {
    if (/no indexedDB|IndexedDB 打开失败/.test(e.message) || e.name === 'InvalidStateError') {
      const list = fallbackList().filter((p) => p.id !== potion.id);
      list.push(potion);
      fallbackSave(list);
      return;
    }
    throw e;
  }
}

export async function deletePotion(id) {
  try {
    await tx('readwrite', (store) => { store.delete(id); });
  } catch (e) {
    if (/no indexedDB|IndexedDB 打开失败/.test(e.message) || e.name === 'InvalidStateError') {
      fallbackSave(fallbackList().filter((p) => p.id !== id));
      return;
    }
    throw e;
  }
}
