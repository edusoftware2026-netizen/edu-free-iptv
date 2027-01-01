/* HTTP con límites de tamaño, clasificación de errores y limpieza garantizada. */
(function () {
  'use strict';

  // Límite general para respuestas JSON o texto. Las playlists M3U se
  // solicitan explícitamente sin límite para que una lista grande no falle
  // por el tamaño antes de ser normalizada al formato interno Xtream.
  const MAX_BYTES = 48 * 1024 * 1024;
  const DEFAULT_TIMEOUT = 25000;
  const DEFAULT_RELAY_URL = 'https://edu-iptv-relay.eduvc71.workers.dev';

  function getRelayBase() {
    try {
      return String(localStorage.getItem('eduwebos.relayUrl') || DEFAULT_RELAY_URL)
        .replace(/\/+$/, '');
    } catch (_) {
      return DEFAULT_RELAY_URL;
    }
  }

  function classify(err, res) {
    if (!navigator.onLine) return { code: 'OFFLINE', message: 'Sin conexión a Internet.' };
    if (res && res.status === 401) return { code: 'HTTP_401', message: 'No autorizado (401).' };
    if (res && res.status === 403) return { code: 'HTTP_403', message: 'Prohibido (403).' };
    if (res && res.status === 404) return { code: 'HTTP_404', message: 'No encontrado (404).' };
    if (res) return { code: 'HTTP_' + res.status, message: 'Error HTTP ' + res.status };
    if (err && err.name === 'AbortError') return { code: 'TIMEOUT', message: 'Tiempo de espera agotado.' };
    const m = String(err && err.message || '');
    if (/Failed to fetch|NetworkError|ERR_NAME_NOT_RESOLVED|ERR_CONNECTION_REFUSED/i.test(m)) {
      return { code: 'NETWORK', message: 'No se pudo conectar (DNS/red/CORS).' };
    }
    if (/CORS/i.test(m)) return { code: 'CORS', message: 'Bloqueado por CORS del servidor.' };
    return { code: 'UNKNOWN', message: 'Error de red.' };
  }

  async function readTextLimited(res, maxBytes, onProgress) {
    const headerTotal = Number(res.headers && res.headers.get ? res.headers.get('content-length') : 0);
    const totalBytes = isFinite(headerTotal) && headerTotal > 0 ? headerTotal : 0;
    function report(loaded) {
      if (typeof onProgress !== 'function') return;
      try { onProgress({ loaded: loaded, total: totalBytes }); } catch (e) {}
    }
    if (!res.body || !res.body.getReader) {
      // Fallback sin streaming
      const t = await res.text();
      if (t.length > maxBytes) throw new Error('RESPONSE_TOO_LARGE');
      report(t.length);
      return t;
    }
    const reader = res.body.getReader();
    const decoder = new TextDecoder('utf-8');
    const parts = [];
    let total = 0;
    let lastReport = 0;
    report(0);
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (maxBytes !== Infinity && total > maxBytes) {
        try { await reader.cancel(); } catch (e) {}
        throw new Error('RESPONSE_TOO_LARGE');
      }
      parts.push(decoder.decode(value, { stream: true }));
      const now = Date.now();
      if (now - lastReport >= 150) {
        lastReport = now;
        report(total);
      }
    }
    parts.push(decoder.decode());
    report(total);
    return parts.join('');
  }

  async function requestDirect(url, opts) {
    const timeout = opts.timeout || Store.getSettings().httpTimeout || DEFAULT_TIMEOUT;
    const retries = opts.retries == null ? 1 : opts.retries;
    const maxBytes = opts.maxBytes == null ? MAX_BYTES : opts.maxBytes;
    let lastErr = null;
    let lastRes = null;

    for (let attempt = 0; attempt <= retries; attempt++) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeout);
      try {
        const res = await fetch(url, {
          method: opts.method || 'GET',
          headers: opts.headers || {},
          signal: controller.signal,
          credentials: 'omit',
          cache: 'no-store',
          redirect: 'follow'
        });
        lastRes = res;
        if (!res.ok) {
          return Object.assign({ ok: false }, classify(null, res));
        }
        try {
          const text = await readTextLimited(res, maxBytes, opts.onProgress);
          return { ok: true, text };
        } catch (e) {
          if (String(e.message || '') === 'RESPONSE_TOO_LARGE') {
            return { ok: false, code: 'TOO_LARGE', message: 'La respuesta supera el límite permitido.' };
          }
          throw e;
        }
      } catch (err) {
        lastErr = err;
        if (attempt < retries) await new Promise(r => setTimeout(r, 800));
      } finally {
        clearTimeout(timer); // SIEMPRE se limpia
      }
    }
    return Object.assign({ ok: false }, classify(lastErr, lastRes));
  }

  async function requestThroughRelay(url, opts) {
    const relay = getRelayBase();
    if (!relay) return { ok: false, code: 'NO_RELAY', message: 'No hay relay HTTP configurado.' };

    const proxyUrl = relay + '/api/proxy?url=' + encodeURIComponent(url);
    const result = await requestDirect(proxyUrl, {
      ...opts,
      retries: 0,
      allowRelay: false
    });
    if (!result.ok && result.code === 'HTTP_403') {
      return {
        ok: false,
        code: 'RELAY_FORBIDDEN',
        message: 'El relay rechazó la conexión de webOS. Actualiza el Worker y permite el origen app://com.edu.iptvpro.'
      };
    }
    if (!result.ok) return result;
    return Object.assign({}, result, { viaRelay: true });
  }

  async function request(url, opts) {
    opts = opts || {};
    if (!/^https?:\/\//i.test(url)) {
      return { ok: false, code: 'INVALID_URL', message: 'URL inválida.' };
    }
    if (location.protocol === 'https:' && url.startsWith('http://')) {
      return { ok: false, code: 'MIXED_CONTENT', message: 'HTTP bloqueado en contexto HTTPS.' };
    }

    const start = Date.now();
    function recordResult(result, transport) {
      const code = String(result.code || '');
      EduDiagnostics.record('http.result', {
        transport, ok: !!result.ok, elapsed: Date.now() - start,
        code: /^(HTTP_\d{3}|NETWORK|CORS|UNKNOWN|TIMEOUT|TOO_LARGE|NO_RELAY|RELAY_FORBIDDEN)$/.test(code) ? code : undefined
      });
    }
    const direct = await requestDirect(url, opts);
    recordResult(direct, 'direct');
    if (direct.ok || opts.allowRelay === false) return direct;

    // Un fetch webOS fallido puede ser CORS, DNS o TLS. El relay permite
    // recuperar catálogos M3U whose origin does not expose CORS headers.
    const retryable = ['NETWORK', 'CORS', 'UNKNOWN', 'HTTP_403', 'HTTP_500', 'HTTP_502', 'HTTP_503', 'HTTP_504'];
    if (retryable.indexOf(direct.code) === -1) return direct;

    const relayed = await requestThroughRelay(url, opts);
    recordResult(relayed, 'relay');
    if (relayed.ok || relayed.code === 'RELAY_FORBIDDEN') return relayed;
    return direct;
  }

  window.Http = { request };
})();
