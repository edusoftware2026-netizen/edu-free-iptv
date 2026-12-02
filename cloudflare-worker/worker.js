// Cloudflare Worker: Puente remoto temporal para enviar listas M3U / Xtream a EDU-IPTV PRO
// Requiere un KV Namespace enlazado con el nombre: RELAY_KV

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': '*',
  'Cache-Control': 'no-store',
};

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', ...CORS_HEADERS },
  });
}

function isAllowedProxyOrigin(origin) {
  if (!origin) return true;
  return /^https:\/\/([a-z0-9-]+\.)?edu-free-iptv\.pages\.dev$/i.test(origin)
    || /^https:\/\/edu-iptv-relay\.eduvc71\.workers\.dev$/i.test(origin)
    || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin);
}

function isBlockedTargetHost(hostname) {
  const h = String(hostname || '').toLowerCase().replace(/^\[|\]$/g, '');
  if (!h || h === 'localhost' || h.endsWith('.local') || h.endsWith('.internal')) return true;
  if (h === '::1' || h.startsWith('fe80:') || h.startsWith('fc') || h.startsWith('fd')) return true;
  if (/^127\./.test(h) || /^10\./.test(h) || /^192\.168\./.test(h) || /^169\.254\./.test(h) || h === '0.0.0.0') return true;
  const m172 = h.match(/^172\.(\d+)\./);
  if (m172 && Number(m172[1]) >= 16 && Number(m172[1]) <= 31) return true;
  return false;
}

function genCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const arr = new Uint8Array(6);
  crypto.getRandomValues(arr);
  let out = '';
  for (let i = 0; i < 6; i++) out += chars[arr[i] % chars.length];
  return out;
}

function renderWebHtml(prefilledCode = '') {
  const safeCode = prefilledCode.replace(/[^A-Za-z0-9]/g, '').toUpperCase().slice(0, 8);
  return `<!doctype html>
<html lang="es">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no">
  <title>EDU-IPTV PRO · Carga Remota</title>
  <style>
    :root{--bg:#05050a;--card:#10101c;--line:rgba(255,255,255,.1);--txt:#f4f7fb;--mut:#8b93a7;--acc:#00f3ff;--acc2:#00b8d4}
    *{box-sizing:border-box;font-family:system-ui,-apple-system,sans-serif}
    body{margin:0;background:var(--bg);color:var(--txt);padding:18px;max-width:460px;margin-inline:auto}
    .brand{font-weight:800;letter-spacing:.12em;font-size:1.1rem;text-align:center;margin-bottom:4px}
    .brand span{color:var(--acc)}
    .sub{text-align:center;color:var(--mut);font-size:.82rem;margin-bottom:16px}
    .card{background:var(--card);border:1px solid var(--line);border-radius:16px;padding:16px;display:grid;gap:12px}
    label{font-size:.8rem;color:var(--mut);display:block;margin-bottom:5px}
    input,textarea{width:100%;padding:12px;border-radius:10px;border:1px solid var(--line);background:#080810;color:var(--txt);font-size:.95rem;outline:none}
    input:focus,textarea:focus{border-color:var(--acc)}
    .code{text-align:center;font-weight:800;letter-spacing:.2em;font-size:1.25rem;color:var(--acc);text-transform:uppercase}
    .btn{padding:13px 16px;border-radius:99px;border:0;font-weight:700;font-size:.95rem;cursor:pointer;width:100%}
    .btn-p{background:linear-gradient(135deg,var(--acc),var(--acc2));color:#001014}
    .btn-g{background:#181828;color:var(--txt);border:1px solid var(--line)}
    .msg{padding:10px 12px;border-radius:10px;font-size:.85rem;text-align:center;display:none}
    .msg.ok{display:block;background:rgba(34,197,94,.16);color:#4ade80}
    .msg.err{display:block;background:rgba(255,77,109,.16);color:#ff758f}
  </style>
</head>
<body>
  <div class="brand">EDU-IPTV <span>PRO</span></div>
  <div class="sub">Envío seguro de listas a distancia</div>
  <div id="msg" class="msg"></div>
  <div class="card">
    <div>
      <label>Código mostrado en el TV</label>
      <input id="code" class="code" maxlength="8" placeholder="EJ: K7M9P2" value="${safeCode}">
    </div>
    <div>
      <label>URL M3U o enlace Xtream completo</label>
      <textarea id="url" rows="3" placeholder="http://servidor:8080/get.php?username=..."></textarea>
    </div>
    <div>
      <label>Nombre de lista (opcional)</label>
      <input id="name" placeholder="Mi lista">
    </div>
    <button class="btn btn-p" onclick="sendUrl()">Enviar lista al TV</button>
    <hr style="border:0;border-top:1px solid var(--line);width:100%">
    <div style="font-size:.82rem;color:var(--mut);font-weight:700">O datos Xtream por separado:</div>
    <input id="srv" placeholder="Servidor (http://host:8080)">
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px">
      <input id="usr" placeholder="Usuario">
      <input id="pwd" type="password" placeholder="Contraseña">
    </div>
    <button class="btn btn-g" onclick="sendXtream()">Conectar Xtream en TV</button>
  </div>
  <script>
    function show(t, ok) {
      var m = document.getElementById('msg');
      m.textContent = t;
      m.className = 'msg ' + (ok ? 'ok' : 'err');
    }
    async function post(payload) {
      var code = document.getElementById('code').value.trim().toUpperCase();
      if (!code) { show('Ingresa el código del TV', false); return; }
      payload.code = code;
      try {
        var r = await fetch('/api/send', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload)
        });
        var j = await r.json();
        if (!r.ok || !j.ok) { show(j.error || 'Código inválido o expirado', false); return; }
        show('¡Enviado! El TV cargará la lista en unos segundos.', true);
      } catch (e) {
        show('Error de red al enviar', false);
      }
    }
    function sendUrl() {
      var url = document.getElementById('url').value.trim();
      if (!url) { show('Pega una URL primero', false); return; }
      post({ type: 'load_url', url: url, name: document.getElementById('name').value.trim() });
    }
    function sendXtream() {
      var server = document.getElementById('srv').value.trim();
      var username = document.getElementById('usr').value.trim();
      var password = document.getElementById('pwd').value;
      if (!server || !username || !password) { show('Completa servidor, usuario y contraseña', false); return; }
      post({ type: 'load_xtream', server: server, username: username, password: password });
    }
  </script>
</body>
</html>`;
}

export default {
  async fetch(request, env) {
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }

    const url = new URL(request.url);

    if (request.method === 'POST' && url.pathname === '/api/create') {
      const code = genCode();
      await env.RELAY_KV.put(`sess:${code}`, JSON.stringify({ status: 'waiting' }), { expirationTtl: 900 });
      return json({ ok: true, code, expiresIn: 900 });
    }

    if (request.method === 'POST' && url.pathname === '/api/send') {
      const rawBody = await request.text();
      if (rawBody.length > 16384) return json({ ok: false, error: 'Payload demasiado grande' }, 413);
      let body;
      try { body = JSON.parse(rawBody); } catch (_) { return json({ ok: false, error: 'JSON inválido' }, 400); }
      const code = String(body?.code || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
      if (!code) return json({ ok: false, error: 'Falta el código' }, 400);

      const existing = await env.RELAY_KV.get(`sess:${code}`);
      if (!existing) return json({ ok: false, error: 'Código no encontrado o expirado. Genera un QR nuevo en el TV.' }, 404);

      const payload = body.type === 'load_xtream'
        ? { type: 'load_xtream', server: body.server, username: body.username, password: body.password }
        : { type: 'load_url', url: body.url, name: body.name || '' };

      await env.RELAY_KV.put(`sess:${code}`, JSON.stringify({ status: 'ready', payload }), { expirationTtl: 300 });
      return json({ ok: true });
    }

    if (request.method === 'GET' && url.pathname === '/api/poll') {
      const code = String(url.searchParams.get('code') || '').trim().toUpperCase();
      if (!code) return json({ ok: false, error: 'Falta code' }, 400);

      const raw = await env.RELAY_KV.get(`sess:${code}`);
      if (!raw) return json({ ok: false, status: 'expired' }, 404);

      const data = JSON.parse(raw);
      if (data.status === 'ready' && data.payload) {
        // Consumo único: borrar inmediatamente de KV tras entregarlo al TV
        await env.RELAY_KV.delete(`sess:${code}`);
        return json({ ok: true, status: 'ready', payload: data.payload });
      }
      return json({ ok: true, status: 'waiting' });
    }

    if (request.method === 'GET' && url.pathname === '/api/proxy') {
      const origin = request.headers.get('Origin') || '';
      if (!isAllowedProxyOrigin(origin)) {
        return json({ ok: false, error: 'Origen no permitido' }, 403);
      }
      const target = url.searchParams.get('url') || '';
      let parsedTarget;
      try {
        parsedTarget = new URL(target);
        if (!/^https?:$/i.test(parsedTarget.protocol)) throw new Error('protocolo');
      } catch (_) {
        return json({ ok: false, error: 'URL inválida' }, 400);
      }
      if (isBlockedTargetHost(parsedTarget.hostname)) {
        return json({ ok: false, error: 'Destino no permitido' }, 403);
      }
      try {
        const reqHeaders = { 'User-Agent': 'Free-IPTV-Pro/2.0 (Android)', Accept: '*/*' };
        const range = request.headers.get('Range');
        if (range) reqHeaders['Range'] = range;
        const upstream = await fetch(target, {
          method: 'GET',
          headers: reqHeaders,
          redirect: 'follow',
        });
        const ct = upstream.headers.get('content-type') || 'text/plain; charset=utf-8';
        const isM3u8 = /mpegurl/i.test(ct) || /\.m3u8(\?|$)/i.test(target);
        if (isM3u8 && upstream.ok) {
          const text = await upstream.text();
          const base = upstream.url || target;
          const rewritten = text.split(/\r?\n/).map((line) => {
            const trimmed = line.trim();
            if (!trimmed) return line;
            if (trimmed.startsWith('#')) {
              return line.replace(/URI="([^"]+)"/gi, (_m, uri) => {
                try { return `URI="${new URL(uri, base).href}"`; } catch (_) { return `URI="${uri}"`; }
              });
            }
            try { return new URL(trimmed, base).href; } catch (_) { return line; }
          }).join('\n');
          return new Response(rewritten, {
            status: upstream.status,
            headers: { 'Content-Type': ct, ...CORS_HEADERS },
          });
        }
        const respHeaders = { 'Content-Type': ct, ...CORS_HEADERS };
        const cr = upstream.headers.get('content-range');
        const ar = upstream.headers.get('accept-ranges');
        const cl = upstream.headers.get('content-length');
        if (cr) respHeaders['Content-Range'] = cr;
        if (ar) respHeaders['Accept-Ranges'] = ar;
        if (cl) respHeaders['Content-Length'] = cl;
        return new Response(upstream.body, {
          status: upstream.status,
          headers: respHeaders,
        });
      } catch (err) {
        return json({ ok: false, error: err?.message || 'Error de proxy' }, 502);
      }
    }

    const codeParam = url.searchParams.get('code') || '';
    return new Response(renderWebHtml(codeParam), {
      status: 200,
      headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' },
    });
  },
};
