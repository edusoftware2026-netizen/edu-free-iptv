(function () {
  'use strict';
  const RELAY_BASE = 'https://edu-iptv-relay.eduvc71.workers.dev';
  const RELAY_KEY = 'eduwebos.relayUrl';
  const KEY_ID = 'edu_webos_device_id';
  const KEY_LIC = 'eduwebos.license.v1';
  const KEY_HW = 'eduwebos.hardware.v1';
  const KEY_GRACE = 'eduwebos.grace.v1';
  const APP_VERSION = '1.1.0';
  const TRIAL_DAYS = 15;
  const DAY_MS = 86400000;
  const GRACE_HOURS = 24;
  const GRACE_MS = GRACE_HOURS * 3600000;
  const HW_CACHE_MS = 24 * 3600000;
  const LUNA_BUDGET_MS = 2500;
  const LUNA_CALL_MS = 650;
  const MAC_SERVICES = [
    'luna://com.webos.service.connectionmanager/getinfo',
    'luna://com.palm.connectionmanager/getinfo',
    'luna://com.webos.service.networkinterface/getNetworkStatus'
  ];
  const SYSTEM_INFO_URI = 'luna://com.webos.service.tv.systemproperty/getSystemInfo';

  let lastStatus = null;
  let pollTimer = null;
  let pollBusy = false;
  let pollCallback = null;

  function getRelayBase() {
    try {
      const saved = localStorage.getItem(RELAY_KEY);
      if (saved && /^https?:\/\//i.test(saved)) return saved.replace(/\/+$/, '');
    } catch (_) {}
    return RELAY_BASE.replace(/\/+$/, '');
  }

  function getDeviceId() {
    let id = '';
    try { id = localStorage.getItem(KEY_ID) || ''; } catch (_) {}
    if (!id) {
      const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
      let code = '';
      for (let i = 0; i < 8; i++) code += chars[Math.floor(Math.random() * chars.length)];
      id = 'LG-' + code;
      try { localStorage.setItem(KEY_ID, id); } catch (_) {}
    }
    return id;
  }

  function getSavedLicense() {
    try { return JSON.parse(localStorage.getItem(KEY_LIC) || 'null'); } catch (_) { return null; }
  }
  function setSavedLicense(status) {
    try { localStorage.setItem(KEY_LIC, JSON.stringify(status)); } catch (_) {}
  }
  function getSavedHardware() {
    try {
      const hw = JSON.parse(localStorage.getItem(KEY_HW) || 'null');
      return hw && typeof hw === 'object' ? hw : null;
    } catch (_) { return null; }
  }
  function setSavedHardware(hw) {
    try { localStorage.setItem(KEY_HW, JSON.stringify(hw)); } catch (_) {}
  }
  function getSavedGrace() {
    try {
      const g = JSON.parse(localStorage.getItem(KEY_GRACE) || 'null');
      if (!g || typeof g !== 'object') return null;
      if (!Number(g.startedAt) || !Number(g.expiresAt)) return null;
      return g;
    } catch (_) { return null; }
  }
  function setSavedGrace(g) {
    try { localStorage.setItem(KEY_GRACE, JSON.stringify(g)); } catch (_) {}
  }
  function clearGrace() {
    try { localStorage.removeItem(KEY_GRACE); } catch (_) {}
  }

  function fetchWithTimeout(url, options, timeoutMs) {
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = setTimeout(function () { if (controller) controller.abort(); }, timeoutMs || 8000);
    const opts = Object.assign({ cache: 'no-store' }, options || {});
    if (controller) opts.signal = controller.signal;
    return fetch(url, opts).then(function (res) {
      clearTimeout(timer);
      return res;
    }, function (err) {
      clearTimeout(timer);
      throw err;
    });
  }

  // ---------- Identidad de hardware (MAC / systemproperty) ----------

  function normalizeMac(value) {
    const mac = String(value || '').trim().toUpperCase().replace(/-/g, ':');
    if (!/^[0-9A-F]{2}(:[0-9A-F]{2}){5}$/.test(mac)) return '';
    if (mac === '00:00:00:00:00:00') return '';
    const first = parseInt(mac.slice(0, 2), 16);
    if (!Number.isFinite(first) || (first & 1) !== 0) return '';
    return mac;
  }

  function maskMac(mac) {
    const parts = String(mac || '').split(':');
    if (parts.length !== 6) return '';
    return '••:••:••:••:' + parts[4] + ':' + parts[5];
  }

  function maskSystemId(value) {
    const raw = String(value || '');
    return raw ? '••••' + raw.slice(-4) : '';
  }

  function lunaCall(uri, params, timeoutMs) {
    return new Promise(function (resolve) {
      let done = false;
      function finish(value) {
        if (done) return;
        done = true;
        resolve(value);
      }
      let Bridge = null;
      try { Bridge = window.WebOSServiceBridge || window.PalmServiceBridge || null; } catch (_) {}
      if (typeof Bridge !== 'function') {
        return finish({ ok: false, reason: 'unavailable' });
      }
      const timer = setTimeout(function () {
        finish({ ok: false, reason: 'timeout' });
      }, Math.max(100, timeoutMs || LUNA_CALL_MS));
      try {
        const bridge = new Bridge();
        bridge.onservicecallback = function (msg) {
          clearTimeout(timer);
          try {
            const data = typeof msg === 'string' ? JSON.parse(msg) : msg;
            finish({ ok: true, data: data });
          } catch (_) {
            finish({ ok: false, reason: 'bad_json' });
          }
        };
        bridge.call(uri, JSON.stringify(params || {}));
      } catch (_) {
        clearTimeout(timer);
        finish({ ok: false, reason: 'exception' });
      }
    });
  }

  function collectMacCandidates(node, path, out, depth) {
    if (!node || typeof node !== 'object' || depth > 5) return;
    Object.keys(node).forEach(function (key) {
      const value = node[key];
      if (typeof value === 'string' && /mac/i.test(key)) {
        out.push({ value: value, path: path + '.' + key });
      } else if (value && typeof value === 'object') {
        collectMacCandidates(value, path + '.' + key, out, depth + 1);
      }
    });
  }

  function pickMac(data) {
    const candidates = [];
    collectMacCandidates(data, '', candidates, 0);
    let best = null;
    candidates.forEach(function (c) {
      const mac = normalizeMac(c.value);
      if (!mac) return;
      const path = c.path.toLowerCase();
      let score = 3;
      let source = 'unknown';
      if (/wired|ethernet|laninfo/.test(path)) { score = 0; source = 'wired'; }
      else if (/wifi|wlan|wireless/.test(path)) { score = 1; source = 'wifi'; }
      if (!best || score < best.score) {
        const first = parseInt(mac.slice(0, 2), 16);
        best = { mac: mac, source: source, score: score, randomized: (first & 0x02) !== 0 };
      }
    });
    return best;
  }

  function findStringField(node, keys, depth) {
    if (!node || typeof node !== 'object' || depth > 5) return '';
    for (let i = 0; i < keys.length; i++) {
      const v = node[keys[i]];
      if (typeof v === 'string' && v.trim()) return v.trim();
    }
    const names = Object.keys(node);
    for (let j = 0; j < names.length; j++) {
      const child = node[names[j]];
      if (child && typeof child === 'object') {
        const found = findStringField(child, keys, depth + 1);
        if (found) return found;
      }
    }
    return '';
  }

  function deviceIdentity(model) {
    return {
      ok: false,
      identity: 'device',
      hardwareId: '',
      hardwareType: 'device',
      source: 'none',
      masked: '',
      randomized: false,
      model: model || '',
      at: Date.now()
    };
  }

  async function detectHardware() {
    let Bridge = null;
    try { Bridge = window.WebOSServiceBridge || window.PalmServiceBridge || null; } catch (_) {}
    if (typeof Bridge !== 'function') return { ok: false, reason: 'unavailable' };

    const deadline = Date.now() + LUNA_BUDGET_MS;
    let lastReason = 'not_found';

    for (let i = 0; i < MAC_SERVICES.length; i++) {
      const remaining = deadline - Date.now();
      if (remaining <= 80) break;
      const res = await lunaCall(MAC_SERVICES[i], {}, Math.min(LUNA_CALL_MS, remaining));
      if (!res.ok) { lastReason = res.reason || lastReason; continue; }
      const picked = pickMac(res.data);
      if (picked) {
        return {
          ok: true,
          identity: 'mac',
          hardwareId: picked.mac,
          hardwareType: 'mac',
          source: picked.source,
          masked: maskMac(picked.mac),
          randomized: picked.randomized,
          model: '',
          at: Date.now()
        };
      }
    }

    const remainingForSystem = deadline - Date.now();
    if (remainingForSystem > 120) {
      const res = await lunaCall(SYSTEM_INFO_URI, { keys: ['deviceId', 'serialNumber', 'modelName'] }, Math.min(LUNA_CALL_MS, remainingForSystem + 150));
      if (res.ok) {
        const rawId = findStringField(res.data, ['deviceId', 'serialNumber'], 0);
        const modelName = findStringField(res.data, ['modelName', 'model'], 0);
        const sanitized = String(rawId || '').replace(/[^A-Za-z0-9._:-]/g, '').slice(0, 110);
        if (sanitized.length >= 4) {
          return {
            ok: true,
            identity: 'system',
            hardwareId: ('sys:' + sanitized).slice(0, 120),
            hardwareType: 'system',
            source: 'system',
            masked: maskSystemId(sanitized),
            randomized: false,
            model: modelName || '',
            at: Date.now()
          };
        }
      } else {
        lastReason = res.reason || lastReason;
      }
    }
    return { ok: false, reason: lastReason };
  }

  async function getHardwareIdentity(options) {
    options = options || {};
    const cached = getSavedHardware();
    const now = Date.now();
    if (!options.force && cached && cached.hardwareId && now - (Number(cached.at) || 0) < HW_CACHE_MS) {
      return cached;
    }
    if (options.cacheOnly) {
      return cached && cached.hardwareId ? cached : deviceIdentity('');
    }
    const detected = await detectHardware();
    if (detected && detected.ok) {
      const hw = Object.assign({}, detected, { at: now });
      setSavedHardware(hw);
      return hw;
    }
    if (cached && cached.hardwareId) return cached;
    return deviceIdentity((detected && detected.model) || '');
  }

  function getCachedHardware() {
    return getSavedHardware();
  }

  async function getMacAddress() {
    const hw = await getHardwareIdentity({ force: true });
    return hw && hw.identity === 'mac' && hw.hardwareId ? hw.hardwareId : null;
  }

  // ---------- Gracia local de 24 horas ----------

  function getGraceInfo() {
    if (getSavedLicense()) return { active: false };
    const g = getSavedGrace();
    if (!g) return { active: false };
    const now = Date.now();
    const ref = Math.max(now, Number(g.maxSeenAt) || 0, Number(g.startedAt) || 0);
    if (ref >= Number(g.expiresAt)) return { active: false, expired: true };
    const hoursLeft = Math.max(1, Math.ceil((Number(g.expiresAt) - ref) / 3600000));
    return { active: true, hoursLeft: hoursLeft, expiresAt: Number(g.expiresAt), startedAt: Number(g.startedAt) };
  }

  function touchGrace(create) {
    if (getSavedLicense()) return { active: false };
    const now = Date.now();
    let g = getSavedGrace();
    if (!g) {
      if (!create) return { active: false };
      g = { startedAt: now, expiresAt: now + GRACE_MS, maxSeenAt: now, deviceId: getDeviceId() };
      setSavedGrace(g);
    } else {
      const maxSeen = Math.max(Number(g.maxSeenAt) || 0, Number(g.startedAt) || 0);
      if (now > maxSeen) {
        g.maxSeenAt = now;
        setSavedGrace(g);
      }
    }
    const ref = Math.max(Date.now(), Number(g.maxSeenAt) || 0, Number(g.startedAt) || 0);
    if (ref >= Number(g.expiresAt)) return { active: false, expired: true, g: g };
    const hoursLeft = Math.max(1, Math.ceil((Number(g.expiresAt) - ref) / 3600000));
    return { active: true, hoursLeft: hoursLeft, g: g };
  }

  // ---------- Licencia / servidor ----------

  function saveServerLicense(data) {
    const now = Date.now();
    const out = Object.assign({}, data);
    if (out.status === 'trial') {
      const serverNow = Number(out.serverNow) || now;
      if (!Number.isFinite(Number(out.expiresAt))) {
        if (Number(out.trialStart) && Number(out.trialDays)) {
          out.expiresAt = Number(out.trialStart) + Number(out.trialDays) * DAY_MS;
        } else if (out.daysLeft != null) {
          out.expiresAt = serverNow + Number(out.daysLeft) * DAY_MS;
        }
      }
      if (!out.trialDays) out.trialDays = TRIAL_DAYS;
    }
    out.savedAt = now;
    out.serverOffset = (Number(out.serverNow) || now) - now;
    delete out.offline;
    setSavedLicense(out);
    clearGrace();
    return Object.assign({}, out, { offline: false });
  }

  function resolveSavedLicense(saved) {
    if (!saved || typeof saved !== 'object') return null;
    if (saved.status === 'licensed') return Object.assign({}, saved, { offline: true });
    if (saved.expiresAt != null) {
      const serverNowEst = Date.now() + (Number(saved.serverOffset) || 0);
      const daysLeft = Math.max(0, Math.ceil((Number(saved.expiresAt) - serverNowEst) / DAY_MS));
      return Object.assign({}, saved, {
        status: daysLeft > 0 ? 'trial' : 'expired',
        daysLeft: daysLeft,
        offline: true
      });
    }
    // Licencia guardada por una versión anterior (sin expiresAt): conservar mientras daysLeft > 0.
    if (saved.status === 'trial' && Number(saved.daysLeft) > 0) {
      return Object.assign({}, saved, { offline: true });
    }
    if (saved.status === 'trial' || saved.status === 'expired') {
      return Object.assign({}, saved, { status: 'expired', daysLeft: 0, offline: true });
    }
    return Object.assign({}, saved, { offline: true });
  }

  function offlineFallback(hw) {
    const resolvedSaved = resolveSavedLicense(getSavedLicense());
    if (resolvedSaved) {
      if (!resolvedSaved.macMasked && hw && hw.masked) resolvedSaved.macMasked = hw.masked;
      if (!resolvedSaved.identity && hw && hw.identity) resolvedSaved.identity = hw.identity;
      if (!resolvedSaved.hardwareSource && hw && hw.source) resolvedSaved.hardwareSource = hw.source;
      return resolvedSaved;
    }
    const deviceId = getDeviceId();
    const g = touchGrace(true);
    const identity = (hw && hw.identity) || 'device';
    const macMasked = (hw && hw.masked) || '';
    const hardwareSource = (hw && hw.source && hw.source !== 'none') ? hw.source : '';
    const warning = identity === 'device' ? 'mac_unavailable' : '';
    if (g.active) {
      const out = {
        ok: true,
        status: 'grace',
        grace: true,
        offline: true,
        graceHoursLeft: g.hoursLeft,
        daysLeft: 0,
        expiresAt: Number(g.g.expiresAt),
        deviceId: deviceId,
        identity: identity,
        macMasked: macMasked,
        hardwareSource: hardwareSource
      };
      if (warning) out.warning = warning;
      return out;
    }
    return {
      ok: false,
      status: 'unregistered',
      offline: true,
      graceExpired: !!(g && g.expired),
      daysLeft: 0,
      deviceId: deviceId,
      identity: identity,
      macMasked: macMasked,
      hardwareSource: hardwareSource,
      warning: warning || undefined
    };
  }

  function buildStatusUrl(deviceId, hw) {
    let qs = '?deviceId=' + encodeURIComponent(deviceId);
    if (hw && hw.identity === 'mac' && hw.hardwareId) {
      qs += '&mac=' + encodeURIComponent(hw.hardwareId);
    } else if (hw && hw.identity === 'system' && hw.hardwareId) {
      qs += '&hardwareType=system&hardwareId=' + encodeURIComponent(hw.hardwareId);
    }
    return getRelayBase() + '/api/license/status' + qs;
  }

  async function requestStatus(hw) {
    const deviceId = getDeviceId();
    try {
      const res = await fetchWithTimeout(buildStatusUrl(deviceId, hw), { method: 'GET' }, 8000);
      if (!res.ok) return offlineFallback(hw);
      const data = await res.json();
      if (data && data.ok) return saveServerLicense(data);
    } catch (_) {}
    return offlineFallback(hw);
  }

  async function registerOrGetStatus(options) {
    options = options || {};
    const hw = await getHardwareIdentity({
      force: !!options.forceHardware,
      cacheOnly: !!options.cacheOnly
    });
    const deviceId = getDeviceId();
    const payload = {
      deviceId: deviceId,
      hardwareId: hw.hardwareId || '',
      hardwareType: hw.hardwareType || 'device',
      hardwareSource: hw.source || 'none',
      platform: 'webOS',
      appVersion: APP_VERSION,
      graceUsed: !!(getGraceInfo().active)
    };
    if (hw.model) payload.model = hw.model;
    let res;
    try {
      res = await fetchWithTimeout(getRelayBase() + '/api/license/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      }, 8000);
    } catch (_) {
      return offlineFallback(hw);
    }
    if (res.status === 404) {
      // Worker antiguo sin /api/license/register: usar el endpoint legacy.
      return requestStatus(hw);
    }
    if (!res.ok) return offlineFallback(hw);
    try {
      const data = await res.json();
      if (data && data.ok) return saveServerLicense(data);
    } catch (_) {}
    return offlineFallback(hw);
  }

  async function checkStatus(options) {
    options = options || {};
    const hw = await getHardwareIdentity({
      force: !!options.forceHardware,
      cacheOnly: options.cacheOnly !== false && !options.forceHardware
    });
    return requestStatus(hw);
  }

  // URL de la página de activación que abre el QR desde el móvil.
  function getActivationUrl() {
    return getRelayBase() + '/?activate=' + encodeURIComponent(getDeviceId());
  }

  // URL pública de los documentos legales servidos por el Worker.
  function getLegalUrl(kind) {
    return getRelayBase() + (kind === 'terms' ? '/terms' : '/privacy');
  }

  // Abrir una URL pública en el navegador del televisor (o del simulador).
  function openExternalUrl(url) {
    const target = String(url || '').trim();
    if (!/^https?:\/\//i.test(target)) return Promise.resolve({ ok: false, reason: 'invalid_url' });
    function openWindow() {
      try {
        window.open(target, '_blank');
        return { ok: true, method: 'window' };
      } catch (_) {
        try { window.location.href = target; return { ok: true, method: 'location' }; } catch (_) {}
        return { ok: false, reason: 'window_failed' };
      }
    }
    // webOS 4+ / 6+ inyecta webOS.service.request; si existe, lanza el navegador del sistema.
    try {
      if (window.webOS && window.webOS.service && typeof window.webOS.service.request === 'function') {
        return new Promise(function (resolve) {
          let done = false;
          const timer = setTimeout(function () {
            if (done) return;
            done = true;
            resolve(openWindow());
          }, 1800);
          function finish(result) {
            if (done) return;
            done = true;
            clearTimeout(timer);
            resolve(result);
          }
          try {
            window.webOS.service.request('luna://com.webos.applicationManager', {
              method: 'launch',
              parameters: { id: 'com.webos.app.browser', params: { target: target } },
              onSuccess: function () { finish({ ok: true, method: 'webos' }); },
              onFailure: function () { finish(openWindow()); }
            });
          } catch (_) {
            finish(openWindow());
          }
        });
      }
    } catch (_) {}
    let Bridge = null;
    try { Bridge = window.WebOSServiceBridge || window.PalmServiceBridge || null; } catch (_) {}
    if (typeof Bridge === 'function') {
      // webOS antiguo: usar el puente luna para abrir el navegador del sistema.
      return lunaCall('luna://com.webos.applicationManager', {
        method: 'launch',
        parameters: { id: 'com.webos.app.browser', params: { target: target } }
      }, 1500).then(function (res) {
        if (res && res.ok && (!res.data || res.data.returnValue !== false)) {
          return { ok: true, method: 'luna' };
        }
        return openWindow();
      });
    }
    // Simulador, escritorio o entorno sin servicios webOS: abrir en pestaña nueva.
    return Promise.resolve(openWindow());
  }

  // Sesión temporal para carga remota de listas por QR (móvil -> TV).
  async function createRemoteSession() {
    const base = getRelayBase();
    const res = await fetchWithTimeout(base + '/api/create', { method: 'POST' }, 12000);
    const data = await res.json();
    if (!res.ok || !data || !data.ok || !data.code) {
      throw new Error((data && data.error) || 'No se pudo crear la sesión QR.');
    }
    const code = String(data.code);
    return {
      code: code,
      url: base + '/?code=' + encodeURIComponent(code),
      expiresIn: Number(data.expiresIn) || 600,
      base: base
    };
  }

  async function pollRemoteSession(code) {
    if (!code) return { ok: false, status: 'expired' };
    try {
      const res = await fetchWithTimeout(
        getRelayBase() + '/api/poll?code=' + encodeURIComponent(code),
        { method: 'GET' },
        8000
      );
      if (res.status === 404) return { ok: false, status: 'expired' };
      const data = await res.json();
      return data || { ok: false, status: 'waiting' };
    } catch (_) {
      return { ok: false, status: 'network' };
    }
  }

  // Sondeo periódico del estado de licencia mientras la pantalla está abierta.
  function startPolling(onUpdate, intervalMs) {
    stopPolling();
    pollCallback = typeof onUpdate === 'function' ? onUpdate : null;
    const period = Math.max(1500, Number(intervalMs) || 5000);
    pollTimer = setInterval(async function () {
      if (pollBusy) return;
      pollBusy = true;
      try {
        const status = await checkStatus();
        if (pollCallback) pollCallback(status);
      } catch (_) {
      } finally {
        pollBusy = false;
      }
    }, period);
  }

  function stopPolling() {
    if (pollTimer) clearInterval(pollTimer);
    pollTimer = null;
    pollCallback = null;
  }

  window.License = {
    APP_VERSION,
    TRIAL_DAYS,
    GRACE_HOURS,
    getRelayBase,
    getDeviceId,
    getActivationUrl,
    getLegalUrl,
    openExternalUrl,
    checkStatus,
    registerOrGetStatus,
    getSavedLicense,
    getCachedHardware,
    getHardwareIdentity,
    getMacAddress,
    getGraceInfo,
    clearGrace,
    createRemoteSession,
    pollRemoteSession,
    startPolling,
    stopPolling
  };
})();
