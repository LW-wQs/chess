// Stockage local (IndexedDB, avec repli sur localStorage). Tout reste dans l'appareil.
const DB = "echecs-local", STORE = "kv";
let dbp = null;
const cache = new Map();

function open() {
  if (dbp) return dbp;
  dbp = new Promise((res, rej) => {
    if (!("indexedDB" in self)) return rej(new Error("no idb"));
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE);
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
  return dbp;
}

export async function get(key, def) {
  if (cache.has(key)) return structuredClone(cache.get(key));
  let val;
  try {
    const db = await open();
    val = await new Promise((res, rej) => {
      const q = db.transaction(STORE).objectStore(STORE).get(key);
      q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error);
    });
  } catch (_) {
    try { const s = localStorage.getItem("kv:" + key); val = s ? JSON.parse(s) : undefined; } catch (_) {}
  }
  if (val === undefined) val = def;
  cache.set(key, val);
  return structuredClone(val);
}

export async function set(key, val) {
  cache.set(key, structuredClone(val));
  try {
    const db = await open();
    await new Promise((res, rej) => {
      const tx = db.transaction(STORE, "readwrite");
      tx.objectStore(STORE).put(val, key);
      tx.oncomplete = res; tx.onerror = () => rej(tx.error);
    });
  } catch (_) {
    try { localStorage.setItem("kv:" + key, JSON.stringify(val)); } catch (_) {}
  }
}

// Demande au navigateur de ne pas effacer les données automatiquement.
export function persist() { try { navigator.storage && navigator.storage.persist && navigator.storage.persist(); } catch (_) {} }
