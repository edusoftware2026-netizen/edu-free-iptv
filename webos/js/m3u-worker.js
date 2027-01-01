/* Worker M3U: descarga por fragmentos, parsea fuera del hilo principal y
   entrega lotes normalizados. El fallback relay se hace dentro del worker. */
'use strict';

importScripts('m3u-kind.js', 'm3u-stream-parser.js');

const DEFAULT_RELAY_URL = 'https://edu-iptv-relay.eduvc71.workers.dev';
let cancelled = false;
let activeController = null;

function relayBase() {
  try {
    return String(localStorage.getItem('eduwebos.relayUrl') || DEFAULT_RELAY_URL).replace(/\/+$/, '');
  } catch (_) {
    return DEFAULT_RELAY_URL;
  }
}

function isRetryable(status) {
  return status === 403 || status === 500 || status === 502 || status === 503 || status === 504;
}

async function open(url, timeout, allowRelay) {
  const controller = typeof AbortController !== 'undefined'
    ? new AbortController()
    : { signal: undefined, abort: function () {} };
  activeController = controller;
  const timer = setTimeout(function () { controller.abort(); }, timeout);
  const options = {
    method: 'GET', headers: { Accept: '*/*' },
    credentials: 'omit', cache: 'no-store', redirect: 'follow'
  };
  if (controller.signal) options.signal = controller.signal;
  try {
    let response;
    try {
      response = await fetch(url, options);
    } catch (error) {
      if (!allowRelay || cancelled) throw error;
      const relay = relayBase();
      const proxied = relay + '/api/proxy?url=' + encodeURIComponent(url);
      response = await fetch(proxied, options);
      if (!response.ok) throw new Error('HTTP ' + response.status);
      return { response: response, viaRelay: true };
    }
    if (!response.ok) {
      if (allowRelay && isRetryable(response.status)) {
        try { await response.body && response.body.cancel(); } catch (_) {}
        const relay = relayBase();
        const proxied = relay + '/api/proxy?url=' + encodeURIComponent(url);
        const retry = await fetch(proxied, options);
        if (!retry.ok) throw new Error('HTTP ' + retry.status);
        return { response: retry, viaRelay: true };
      }
      throw new Error('HTTP ' + response.status);
    }
    return { response: response, viaRelay: false };
  } finally {
    clearTimeout(timer);
  }
}

function detectEncoding(prefix, final) {
  if (prefix.length >= 2 && prefix[0] === 0xff && prefix[1] === 0xfe) return { encoding: 'utf-16le', offset: 2 };
  if (prefix.length >= 2 && prefix[0] === 0xfe && prefix[1] === 0xff) return { encoding: 'utf-16be', offset: 2 };
  if (prefix.length >= 3 && prefix[0] === 0xef && prefix[1] === 0xbb && prefix[2] === 0xbf) return { encoding: 'utf-8', offset: 3 };
  if (prefix.length && prefix[0] !== 0xef && prefix[0] !== 0xff && prefix[0] !== 0xfe) return { encoding: 'utf-8', offset: 0 };
  if (prefix.length >= 3 || final) return { encoding: 'utf-8', offset: 0 };
  return null;
}

async function load(request) {
  cancelled = false;
  const started = Date.now();
  let opened;
  try {
    opened = await open(request.url, request.timeout || 180000, true);
  } catch (error) {
    if (cancelled) return;
    self.postMessage({ type: 'error', code: error && error.name === 'AbortError' ? 'cancelled' : 'network', message: String(error && error.message || error) });
    return;
  }

  const response = opened.response;
  const totalHeader = Number(response.headers.get('content-length')) || 0;
  let inputBytes = 0;
  let chunks = 0;
  let parser = null;
  let decoder = null;
  let prefix = new Uint8Array(0);

  function activate(final) {
    const detected = detectEncoding(prefix, final);
    if (!detected) return false;
    decoder = new TextDecoder(detected.encoding);
    const text = decoder.decode(prefix.subarray(detected.offset), { stream: true });
    prefix = new Uint8Array(0);
    if (text) parser.write(text);
    return true;
  }

  parser = new M3UStreamParser(request.url, function (items) {
    self.postMessage({ type: 'batch', items: items });
  }, 512);

  try {
    if (!response.body || !response.body.getReader) {
      const text = await response.text();
      if (!decoder) activate(true);
      if (text) parser.write(text);
      if (decoder) decoder.decode();
    } else {
      const reader = response.body.getReader();
      while (true) {
        if (cancelled) {
          try { await reader.cancel(); } catch (_) {}
          return;
        }
        const next = await reader.read();
        if (next.done) break;
        if (!next.value || !next.value.length) continue;
        inputBytes += next.value.length;
        chunks++;
        if (!decoder) {
          const joined = new Uint8Array(prefix.length + next.value.length);
          joined.set(prefix);
          joined.set(next.value, prefix.length);
          prefix = joined;
          activate(false);
        } else {
          const text = decoder.decode(next.value, { stream: true });
          if (text) parser.write(text);
        }
        if (inputBytes % (8 * 1024 * 1024) < next.value.length) {
          self.postMessage({ type: 'progress', bytes: inputBytes, totalBytes: totalHeader || 0 });
        }
      }
      if (!decoder) activate(true);
      if (decoder) {
        const tail = decoder.decode();
        if (tail) parser.write(tail);
      }
    }
    const result = parser.finish();
    self.postMessage({
      type: 'complete',
      count: result.count,
      categories: result.categories,
      bytes: inputBytes,
      chunks: chunks,
      elapsedMs: Date.now() - started,
      viaRelay: opened.viaRelay
    });
  } catch (error) {
    if (cancelled) return;
    self.postMessage({ type: 'error', code: error && error.name === 'AbortError' ? 'cancelled' : 'parse', message: String(error && error.message || error) });
  }
}

self.onmessage = function (event) {
  const request = event.data || {};
  if (request.type === 'cancel') {
    cancelled = true;
    if (activeController) {
      try { activeController.abort(); } catch (_) {}
    }
    return;
  }
  if (request.type === 'load') load(request);
};
