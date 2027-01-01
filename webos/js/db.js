/* IndexedDB con limpieza clara. */
(function () {
  'use strict';

  const DB_NAME = 'eduwebos';
  const DB_VERSION = 4;
  let dbPromise = null;

  function open() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = event => {
        const db = req.result;
        if (!db.objectStoreNames.contains('cache')) db.createObjectStore('cache', { keyPath: 'key' });
        if (!db.objectStoreNames.contains('catalogChunks')) db.createObjectStore('catalogChunks', { keyPath: 'key' });
        if (!db.objectStoreNames.contains('catalogMeta')) db.createObjectStore('catalogMeta', { keyPath: 'key' });
        if (event.oldVersion > 0 && event.oldVersion < 4) {
          // La caché anterior podía contener URLs en claro. Los catálogos son descargables.
          const upgrade = req.transaction;
          upgrade.objectStore('catalogChunks').clear();
          upgrade.objectStore('catalogMeta').clear();
          const cursor = upgrade.objectStore('cache').openCursor();
          cursor.onsuccess = () => {
            const record = cursor.result;
            if (!record) return;
            if (/^catg?:/.test(String(record.key))) record.delete();
            record.continue();
          };
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    return dbPromise;
  }

  function tx(store, mode) {
    return open().then(db => db.transaction(store, mode).objectStore(store));
  }

  async function put(store, key, value) {
    const s = await tx(store, 'readwrite');
    return new Promise((res, rej) => {
      const r = s.put({ key, value, ts: Date.now() });
      s.transaction.oncomplete = () => res();
      s.transaction.onabort = () => rej(s.transaction.error || new Error('IndexedDB transaction abort'));
      r.onerror = () => rej(r.error);
    });
  }

  async function get(store, key) {
    const s = await tx(store, 'readonly');
    return new Promise((res, rej) => {
      const r = s.get(key);
      r.onsuccess = () => res(r.result ? r.result.value : null);
      r.onerror = () => rej(r.error);
    });
  }

  async function del(store, key) {
    const s = await tx(store, 'readwrite');
    return new Promise((res, rej) => {
      const r = s.delete(key);
      r.onsuccess = () => res();
      r.onerror = () => rej(r.error);
    });
  }

  async function clearAll() {
    const db = await open();
    const stores = ['cache', 'catalogChunks', 'catalogMeta'];
    const transaction = db.transaction(stores, 'readwrite');
    return new Promise((resolve, reject) => {
      transaction.oncomplete = () => resolve();
      transaction.onabort = () => reject(transaction.error || new Error('IndexedDB cleanup aborted'));
      stores.forEach(store => transaction.objectStore(store).clear());
    });
  }

  async function deletePlaylistData(id, connectionKey) {
    const db = await open();
    const transaction = db.transaction(['cache', 'catalogChunks', 'catalogMeta'], 'readwrite');
    return new Promise((resolve, reject) => {
      transaction.oncomplete = () => resolve();
      transaction.onabort = () => reject(transaction.error || new Error('IndexedDB cleanup aborted'));
      const cache = transaction.objectStore('cache');
      const meta = transaction.objectStore('catalogMeta');
      cache.delete(connectionKey);
      ['live', 'vod', 'series'].forEach(kind => {
        cache.delete('catg:' + id + ':' + kind);
        meta.delete('catalog:' + id + ':' + kind);
      });
      const prefix = 'chunk:' + id + ':';
      const request = transaction.objectStore('catalogChunks').openCursor(prefixRange(prefix) || undefined);
      request.onsuccess = () => {
        const cursor = request.result;
        if (!cursor) return;
        if (String(cursor.key).indexOf(prefix) === 0) cursor.delete();
        cursor.continue();
      };
    });
  }

  async function putChunk(key, chunk) {
    const s = await tx('catalogChunks', 'readwrite');
    return new Promise((res, rej) => {
      const r = s.put({ key: key, value: chunk, ts: Date.now() });
      r.onsuccess = () => res();
      r.onerror = () => rej(r.error);
    });
  }

  function prefixRange(prefix) {
    if (typeof IDBKeyRange !== 'undefined' && IDBKeyRange.bound) {
      return IDBKeyRange.bound(prefix, prefix + '\uffff');
    }
    return null;
  }

  async function getChunks(prefix) {
    const s = await tx('catalogChunks', 'readonly');
    return new Promise((res, rej) => {
      const values = [];
      const request = s.openCursor(prefixRange(prefix) || undefined);
      request.onsuccess = () => {
        const cursor = request.result;
        if (!cursor) return res(values);
        if (String(cursor.key).indexOf(prefix) === 0) values.push(cursor.value.value);
        cursor.continue();
      };
      request.onerror = () => rej(request.error);
    });
  }

  async function deleteChunks(prefix) {
    const s = await tx('catalogChunks', 'readwrite');
    return new Promise((res, rej) => {
      const request = s.openCursor(prefixRange(prefix) || undefined);
      request.onsuccess = () => {
        const cursor = request.result;
        if (!cursor) return res();
        if (String(cursor.key).indexOf(prefix) === 0) cursor.delete();
        cursor.continue();
      };
      request.onerror = () => rej(request.error);
    });
  }

  // Reemplaza todos los bloques de un catálogo en una sola transacción.
  // Evita abrir una transacción por bloque (muy lento en webOS).
  async function replaceChunks(prefix, chunks, metaKey, metaValue) {
    const db = await open();
    return new Promise((res, rej) => {
      const t = db.transaction(['catalogChunks', 'catalogMeta'], 'readwrite');
      const cs = t.objectStore('catalogChunks');
      const ms = t.objectStore('catalogMeta');
      const range = prefixRange(prefix);
      const request = cs.openCursor(range || undefined);
      const now = Date.now();
      request.onerror = () => rej(request.error);
      request.onsuccess = () => {
        const cursor = request.result;
        if (cursor) {
          if (String(cursor.key).indexOf(prefix) === 0) cursor.delete();
          cursor.continue();
          return;
        }
        const list = Array.isArray(chunks) ? chunks : [];
        for (let i = 0; i < list.length; i++) {
          cs.put({ key: prefix + ('000000' + i).slice(-6), value: list[i], ts: now });
        }
        ms.put({ key: metaKey, value: metaValue || {}, ts: now });
      };
      t.oncomplete = () => res();
      t.onerror = () => rej(t.error);
      t.onabort = () => rej(t.error || new Error('IndexedDB transaction abort'));
    });
  }

  async function putMeta(key, value) {
    const s = await tx('catalogMeta', 'readwrite');
    return new Promise((res, rej) => {
      const r = s.put({ key: key, value: value, ts: Date.now() });
      r.onsuccess = () => res();
      r.onerror = () => rej(r.error);
    });
  }

  async function getMeta(key) {
    const s = await tx('catalogMeta', 'readonly');
    return new Promise((res, rej) => {
      const r = s.get(key);
      r.onsuccess = () => res(r.result ? r.result.value : null);
      r.onerror = () => rej(r.error);
    });
  }

  window.DB = { put, get, del, clearAll, deletePlaylistData, putChunk, getChunks, deleteChunks, replaceChunks, putMeta, getMeta };
})();
