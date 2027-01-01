/* Estado + persistencia real. Distingue: fuente (localStorage), catálogos (IndexedDB). */
(function () {
  'use strict';

  const NS = 'eduwebos.';
  const SRC_KEY = NS + 'source.v1';      // fuente activa (compatibilidad)
  const SOURCES_KEY = NS + 'sources.v1'; // lista completa de fuentes IPTV
  const FAV_KEY = NS + 'favorites.v1';
  const PROG_KEY = NS + 'progress.v1';
  const SET_KEY = NS + 'settings.v1';
  const PAR_KEY = NS + 'parental.v1';
  const CONNECTION_KEY = 'source-connection:key';
  const CONNECTION_PREFIX = 'source-connection:v1:';
  let connectionWrites = Promise.resolve();
  let catalogGeneration = 0;

  function queueConnectionWrite(write) {
    const result = connectionWrites.then(write);
    connectionWrites = result.catch(() => {});
    return result;
  }

  const state = {
    activeSource: null,
    sources: [],
    activeSourceId: null,
    catalogs: { all: null, live: null, vod: null, series: null },
    categories: { live: null, vod: null, series: null },
    favorites: {},
    progress: {},
    favoritesBySource: {},
    progressBySource: {},
    settings: {
      reduceMotion: false,
      buffer: 30,
      epgEnabled: true,
      httpTimeout: 25000,
      autoRefreshCatalog: true
    },
    parental: {
      enabled: false,
      pinHash: null,
      pinSalt: null,
      iterations: 120000,
      unlockUntil: 0,
      blockedCategories: {},
      blockedItems: {},
      hidden: {}
    }
  };

  // ---------- load/save helpers ----------
  function safeGet(k) {
    try { const r = localStorage.getItem(k); return r ? JSON.parse(r) : null; }
    catch (e) { return null; }
  }
  function safeSet(k, v) {
    try { localStorage.setItem(k, JSON.stringify(v)); return true; }
    catch (e) { return false; }
  }
  function safeDel(k) { try { localStorage.removeItem(k); } catch (e) {} }

  function loadAll() {
    const stored = safeGet(SOURCES_KEY);
    if (stored && Array.isArray(stored.sources)) {
      const currentSources = state.sources;
      state.sources = stored.sources.filter(function (s) { return s && s.id && s.type; }).map(function (s) {
        const current = currentSources.find(function (entry) { return entry.id === s.id; });
        return current ? Object.assign({}, s, current) : s;
      });
      const wanted = stored.activeId || state.activeSourceId || null;
      state.activeSourceId = state.sources.some(function (s) { return s.id === wanted; })
        ? wanted
        : (state.sources[0] ? state.sources[0].id : null);
    } else {
      // Migración desde la versión de una sola fuente.
      const legacy = safeGet(SRC_KEY);
      if (legacy && legacy.type) {
        if (!legacy.id) legacy.id = newSourceId(legacy.type);
        state.sources = [legacy];
        state.activeSourceId = legacy.id;
      } else {
        state.sources = [];
        state.activeSourceId = null;
      }
    }
    state.activeSource = getSourceById(state.activeSourceId);

    // Favoritos y progreso aislados por lista. El formato plano anterior se
    // asigna a la fuente activa (migración de una sola lista).
    const fav = safeGet(FAV_KEY);
    if (fav && fav.v === 2) {
      state.favoritesBySource = (fav.bySource && typeof fav.bySource === 'object') ? fav.bySource : {};
    } else if (fav && typeof fav === 'object' && !Array.isArray(fav)) {
      state.favoritesBySource = {};
      if (Object.keys(fav).length) state.favoritesBySource[activeBucketId()] = fav;
      saveFavorites();
    } else {
      state.favoritesBySource = {};
      saveFavorites();
    }

    const prog = safeGet(PROG_KEY);
    if (prog && prog.v === 2) {
      state.progressBySource = (prog.bySource && typeof prog.bySource === 'object') ? prog.bySource : {};
    } else if (prog && typeof prog === 'object' && !Array.isArray(prog)) {
      state.progressBySource = {};
      if (Object.keys(prog).length) state.progressBySource[activeBucketId()] = prog;
      saveProgress();
    } else {
      state.progressBySource = {};
      saveProgress();
    }
    syncActiveMaps();

    const set = safeGet(SET_KEY);
    if (set) Object.assign(state.settings, set);

    const par = safeGet(PAR_KEY);
    if (par) Object.assign(state.parental, par);
  }

  function sanitizeSource(src) {
    if (!src) return null;
    return { id: src.id, type: src.type, name: src.name, addedAt: src.addedAt, output: src.output };
  }

  function saveSources() {
    const saved = safeSet(SOURCES_KEY, { activeId: state.activeSourceId || null, sources: state.sources.map(sanitizeSource) });
    // Guarda la fuente sin credenciales sensibles en localStorage
    const clean = sanitizeSource(state.activeSource);
    if (clean) safeSet(SRC_KEY, clean);
    else safeDel(SRC_KEY);
    return saved;
  }

  function connectionFields(src) {
    if (src.type === 'm3u' && src.url) return { url: src.url };
    if (src.type === 'xtream' && src.server && src.username && src.password) {
      return { server: src.server, username: src.username, password: src.password };
    }
    return null;
  }

  function connectionParams(src, iv) {
    return { name: 'AES-GCM', iv, additionalData: new TextEncoder().encode(src.type + ':' + src.id) };
  }

  async function ensureDataKey() {
    let key = await DB.get('cache', CONNECTION_KEY);
    if (!key) {
      key = await window.crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
      await DB.put('cache', CONNECTION_KEY, key);
      key = await DB.get('cache', CONNECTION_KEY);
    }
    return key;
  }

  function catalogCipherParams(context, iv) {
    return { name: 'AES-GCM', iv, additionalData: new TextEncoder().encode('catalog:v1:' + context) };
  }

  async function sealCatalog(key, context, value) {
    const iv = window.crypto.getRandomValues(new Uint8Array(12));
    const data = await window.crypto.subtle.encrypt(catalogCipherParams(context, iv), key,
      new TextEncoder().encode(JSON.stringify(value)));
    return { iv, data };
  }

  async function openCatalog(key, context, record) {
    if (!key || !record || !record.iv || !record.data) return null;
    const data = await window.crypto.subtle.decrypt(catalogCipherParams(context, record.iv), key, record.data);
    return JSON.parse(new TextDecoder().decode(data));
  }

  function catalogWriteKey() {
    if (!window.crypto || !window.crypto.subtle) return Promise.resolve(null);
    return queueConnectionWrite(ensureDataKey);
  }

  async function persistConnection(src, fields) {
    if (!window.crypto || !window.crypto.subtle || !fields) return false;
    return queueConnectionWrite(async () => {
      const crypto = window.crypto;
      const key = await ensureDataKey();
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const data = await crypto.subtle.encrypt(connectionParams(src, iv), key,
        new TextEncoder().encode(JSON.stringify(fields)));
      await DB.put('cache', CONNECTION_PREFIX + src.id, { iv, data });
      return true;
    }).catch(() => false);
  }

  async function restoreSourceConnections() {
    await connectionWrites;
    const crypto = window.crypto;
    const key = crypto && crypto.subtle ? await DB.get('cache', CONNECTION_KEY).catch(() => null) : null;
    await Promise.all(state.sources.map(async src => {
      const fields = connectionFields(src);
      if (fields) {
        // Migra las conexiones antiguas antes de limpiar los datos visibles.
        await persistConnection(src, fields);
      } else if (key) {
        try {
          const record = await DB.get('cache', CONNECTION_PREFIX + src.id);
          if (!record) return;
          const decoded = await crypto.subtle.decrypt(connectionParams(src, record.iv), key, record.data);
          const restored = connectionFields(Object.assign({}, JSON.parse(new TextDecoder().decode(decoded)), { type: src.type }));
          if (restored) Object.assign(src, restored);
        } catch (_) {}
      }
    }));
    saveSources();
  }
  function saveFavorites() {
    safeSet(FAV_KEY, { v: 2, bySource: state.favoritesBySource });
  }
  function saveProgress() {
    safeSet(PROG_KEY, { v: 2, bySource: state.progressBySource });
  }
  function saveSettings() { safeSet(SET_KEY, state.settings); }
  function saveParental() {
    if (!safeSet(PAR_KEY, state.parental)) return false;
    const stored = safeGet(PAR_KEY);
    return !!stored && stored.pinHash === state.parental.pinHash &&
      stored.pinSalt === state.parental.pinSalt && stored.enabled === state.parental.enabled;
  }

  function activeBucketId() {
    return state.activeSourceId || '__default__';
  }
  function syncActiveMaps() {
    const id = activeBucketId();
    if (!state.favoritesBySource[id] || typeof state.favoritesBySource[id] !== 'object') state.favoritesBySource[id] = {};
    if (!state.progressBySource[id] || typeof state.progressBySource[id] !== 'object') state.progressBySource[id] = {};
    state.favorites = state.favoritesBySource[id];
    state.progress = state.progressBySource[id];
  }

  // ---------- sources ----------
  function newSourceId(prefix) {
    return (prefix || 'src') + '_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 7);
  }

  function connectionKey(src) {
    if (!src || !src.type) return '';
    if (src.type === 'xtream') {
      let server = String(src.server || '').trim().toLowerCase().replace(/\/+$/, '');
      server = server.replace(/^https?:\/\//, '');
      return 'xtream|' + server + '|' + String(src.username || '').trim();
    }
    if (src.type === 'm3u') return 'm3u|' + String(src.url || '').trim();
    return '';
  }

  function listSources() { return state.sources.slice(); }
  function getSourceById(id) {
    if (!id) return null;
    for (let i = 0; i < state.sources.length; i++) {
      if (state.sources[i].id === id) return state.sources[i];
    }
    return null;
  }
  function findDuplicateSource(src) {
    const key = connectionKey(src);
    if (!key) return null;
    for (let i = 0; i < state.sources.length; i++) {
      if (connectionKey(state.sources[i]) === key) return state.sources[i];
    }
    return null;
  }

  async function setActiveSource(src) {
    if (!src || !src.type) return null;
    if (!src.id) src = Object.assign({}, src, { id: newSourceId(src.type) });
    let idx = state.sources.findIndex(function (s) { return s.id === src.id; });
    if (idx === -1) {
      const dup = findDuplicateSource(src);
      if (dup) idx = state.sources.findIndex(function (s) { return s.id === dup.id; });
    }
    let entry;
    if (idx >= 0) {
      const prev = state.sources[idx];
      entry = Object.assign({}, prev, src, { id: prev.id, addedAt: prev.addedAt || Date.now() });
      state.sources[idx] = entry;
    } else {
      entry = Object.assign({ addedAt: Date.now() }, src);
      state.sources.push(entry);
    }
    catalogGeneration++;
    state.activeSource = entry;
    state.activeSourceId = entry.id;
    syncActiveMaps();
    const persisted = await persistConnection(entry, connectionFields(entry));
    const metadataSaved = saveSources();
    return { source: entry, persisted: persisted && metadataSaved };
  }
  function activateSource(id) {
    const src = getSourceById(id);
    if (!src) return null;
    catalogGeneration++;
    state.activeSource = src;
    state.activeSourceId = src.id;
    saveSources();
    syncActiveMaps();
    return src;
  }
  function renameSource(id, name) {
    const src = getSourceById(id);
    const clean = String(name || '').trim().slice(0, 80);
    if (!src || !clean) return null;
    src.name = clean;
    if (state.activeSourceId === id) state.activeSource = src;
    saveSources();
    return src;
  }
  async function deleteSourceData(id) {
    await queueConnectionWrite(() => DB.deletePlaylistData(id, CONNECTION_PREFIX + id));
  }
  async function removeSource(id) {
    if (!getSourceById(id)) return { ok: false, removed: null, active: state.activeSource };
    try {
      await deleteSourceData(id);
    } catch (_) {
      return { ok: false, removed: null, active: state.activeSource };
    }
    const idx = state.sources.findIndex(s => s.id === id);
    if (idx === -1) return { ok: false, removed: null, active: state.activeSource };
    const removed = state.sources.splice(idx, 1)[0];
    delete state.favoritesBySource[id];
    delete state.progressBySource[id];
    saveFavorites();
    saveProgress();
    if (state.activeSourceId === id) {
      const next = state.sources[idx] || state.sources[0] || null;
      resetCatalogs();
      state.activeSource = next;
      state.activeSourceId = next ? next.id : null;
      saveSources();
      syncActiveMaps();
      return { ok: true, removed: removed, active: next, replacedActive: true };
    }
    saveSources();
    syncActiveMaps();
    return { ok: true, removed: removed, active: state.activeSource };
  }
  function getActiveSource() { return state.activeSource; }

  // ---------- catalogs (memoria + IndexedDB) ----------
  async function setCatalog(kind, data) {
    state.catalogs[kind] = data;
    try {
      const key = await catalogWriteKey();
      if (key) await DB.put('cache', 'cat:' + kind, await sealCatalog(key, 'cat:' + kind, data));
    } catch (e) { /* ignore */ }
  }
  function getCatalog(kind) { return state.catalogs[kind] || null; }

  async function loadCachedCatalog(kind) {
    try {
      const key = await DB.get('cache', CONNECTION_KEY);
      const v = await openCatalog(key, 'cat:' + kind, await DB.get('cache', 'cat:' + kind));
      if (v) state.catalogs[kind] = v;
      return v;
    } catch (e) { return null; }
  }

  async function setCategories(kind, data) {
    state.categories[kind] = data;
    try {
      const key = await catalogWriteKey();
      if (key) await DB.put('cache', 'catg:' + kind, await sealCatalog(key, 'catg:' + kind, data));
    } catch (e) {}
  }
  function getCategories(kind) { return state.categories[kind] || null; }
  async function loadCachedCategories(kind) {
    try {
      const key = await DB.get('cache', CONNECTION_KEY);
      const v = await openCatalog(key, 'catg:' + kind, await DB.get('cache', 'catg:' + kind));
      if (v) state.categories[kind] = v;
      return v;
    } catch (e) { return null; }
  }

  async function setChunkedCatalog(sourceId, kind, chunks, meta) {
    const prefix = 'chunk:' + sourceId + ':' + kind + ':';
    try {
      const key = await catalogWriteKey();
      if (!key) return false;
      const records = [];
      for (const chunk of chunks || []) records.push(await sealCatalog(key, prefix + records.length, chunk));
      if (!getSourceById(sourceId)) return false;
      await DB.replaceChunks(
        prefix,
        records,
        'catalog:' + sourceId + ':' + kind,
        meta || { count: (chunks || []).reduce((n, c) => n + c.length, 0) }
      );
      return true;
    } catch (e) { return false; }
  }

  async function loadChunkedCatalog(sourceId, kind) {
    const prefix = 'chunk:' + sourceId + ':' + kind + ':';
    try {
      const meta = await DB.getMeta('catalog:' + sourceId + ':' + kind);
      if (!meta) return null;
      const key = await DB.get('cache', CONNECTION_KEY);
      if (!key) return null;
      const chunks = await DB.getChunks(prefix);
      const items = [];
      for (let i = 0; i < chunks.length; i++) {
        const chunk = await openCatalog(key, prefix + i, chunks[i]);
        if (!Array.isArray(chunk)) return null;
        for (let j = 0; j < chunk.length; j++) items.push(chunk[j]);
      }
      if (Number.isFinite(meta.count) && items.length !== meta.count) return null;
      return { items: items, meta: meta };
    } catch (e) { return null; }
  }

  async function setSourceCatalog(sourceId, kind, items, categories, options) {
    const list = Array.isArray(items) ? items : [];
    const cats = Array.isArray(categories) ? categories : [];
    const syncMemory = (!options || options.syncMemory !== false) && state.activeSourceId === sourceId;
    if (syncMemory) {
      state.catalogs[kind] = list;
      state.categories[kind] = cats;
    }

    const chunks = [];
    for (let offset = 0; offset < list.length; offset += 512) {
      chunks.push(list.slice(offset, offset + 512));
    }
    const saved = await setChunkedCatalog(sourceId, kind, chunks, { count: list.length, updated: Date.now() });
    if (!saved) return;
    try {
      const context = 'catg:' + sourceId + ':' + kind;
      const key = await catalogWriteKey();
      const record = key && await sealCatalog(key, context, cats);
      if (record && getSourceById(sourceId)) await DB.put('cache', context, record);
    } catch (e) {}
  }

  async function setSourceCatalogs(sourceId, catalogs, categories) {
    const kinds = ['live', 'vod', 'series'];
    for (let i = 0; i < kinds.length; i++) {
      const kind = kinds[i];
      await setSourceCatalog(
        sourceId,
        kind,
        (catalogs && catalogs[kind]) || [],
        (categories && categories[kind]) || []
      );
    }
  }

  async function loadSourceCatalogKind(sourceId, kind) {
    const generation = catalogGeneration;
    const cached = await loadChunkedCatalog(sourceId, kind);
    let categories = null;
    try {
      const context = 'catg:' + sourceId + ':' + kind;
      const key = await DB.get('cache', CONNECTION_KEY);
      categories = await openCatalog(key, context, await DB.get('cache', context));
    } catch (_) {}
    if (generation !== catalogGeneration || state.activeSourceId !== sourceId) return null;
    state.catalogs[kind] = cached ? cached.items : null;
    state.categories[kind] = categories || null;
    return cached;
  }

  async function loadSourceCatalogs(sourceId) {
    const generation = catalogGeneration;
    const kinds = ['live', 'vod', 'series'];
    await Promise.all(kinds.map(function (kind) {
      return loadSourceCatalogKind(sourceId, kind);
    }));
    return generation === catalogGeneration && state.activeSourceId === sourceId;
  }

  function resetCatalogs() {
    catalogGeneration++;
    state.catalogs = { all: null, live: null, vod: null, series: null };
    state.categories = { live: null, vod: null, series: null };
  }

  function hasCatalog(kind) {
    return Array.isArray(state.catalogs[kind]);
  }

  // ---------- favorites ----------
  function toggleFavorite(key) {
    if (state.favorites[key]) delete state.favorites[key];
    else state.favorites[key] = { at: Date.now() };
    saveFavorites();
  }
  function isFavorite(key) { return !!state.favorites[key]; }
  function listFavorites() { return Object.keys(state.favorites); }

  // ---------- progress ----------
  function setProgress(key, pos, dur, seriesId) {
    if (!(dur > 0)) return;
    state.progress[key] = { pos, dur, updated: Date.now() };
    if (seriesId) state.progress[key].seriesId = String(seriesId);
    saveProgress();
  }
  function clearProgress(key) {
    if (!Object.prototype.hasOwnProperty.call(state.progress, key)) return;
    delete state.progress[key];
    saveProgress();
  }
  function hideFromUnfinished(key, seriesId) {
    let changed = false;
    Object.keys(state.progress).forEach(entryKey => {
      const entry = state.progress[entryKey];
      if (entryKey !== key && !(seriesId && String(entry.seriesId) === String(seriesId))) return;
      if (entry.hiddenFromUnfinished) return;
      entry.hiddenFromUnfinished = true;
      changed = true;
    });
    if (changed) saveProgress();
  }
  function getProgress(key) { return state.progress[key] || null; }
  function listContinueWatching(limit) {
    const arr = Object.keys(state.progress).map(k => ({ key: k, ...state.progress[k] }));
    arr.sort((a, b) => b.updated - a.updated);
    return arr.filter(entry => !entry.hiddenFromUnfinished).slice(0, limit);
  }

  // ---------- cleanup ----------
  async function clearSession() {
    await queueConnectionWrite(() => DB.clearAll());
    [SOURCES_KEY, SRC_KEY, FAV_KEY, PROG_KEY].forEach(key => localStorage.removeItem(key));
    state.activeSource = null;
    state.sources = [];
    state.activeSourceId = null;
    resetCatalogs();
    state.favoritesBySource = {};
    state.progressBySource = {};
    state.favorites = {};
    state.progress = {};
  }

  async function wipeAll() {
    await clearSession();
    [SET_KEY, PAR_KEY].forEach(key => localStorage.removeItem(key));
    state.parental = {
      enabled: false, pinHash: null, pinSalt: null, iterations: 120000,
      unlockUntil: 0, blockedCategories: {}, blockedItems: {}, hidden: {}
    };
    state.settings = { reduceMotion: false, buffer: 30, epgEnabled: true, httpTimeout: 25000, autoRefreshCatalog: true };
  }

  window.Store = {
    loadAll, restoreSourceConnections, saveSettings, saveParental,
    getSettings: () => state.settings,
    getParental: () => state.parental,
    setActiveSource, getActiveSource, activateSource, listSources, getSourceById,
    findDuplicateSource, renameSource, removeSource, newSourceId, deleteSourceData,
    setCatalog, getCatalog, loadCachedCatalog,
    setCategories, getCategories, loadCachedCategories,
    setChunkedCatalog, loadChunkedCatalog,
    setSourceCatalog, setSourceCatalogs, loadSourceCatalogKind, loadSourceCatalogs,
    resetCatalogs, hasCatalog,
    toggleFavorite, isFavorite, listFavorites,
    setProgress, clearProgress, hideFromUnfinished, getProgress, listContinueWatching,
    clearSession, wipeAll
  };
})();
