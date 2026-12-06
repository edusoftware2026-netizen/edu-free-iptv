const { spawn, spawnSync } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { Readable } = require('node:stream');

function findBinary(candidates) {
  for (const p of candidates) {
    try {
      if (p && fs.existsSync(p)) return p;
    } catch (_) {}
  }
  return '';
}

function redactStreamUrl(url) {
  const value = String(url || '').trim();
  if (!value) return 'URL no disponible';
  // Xtream en path: /live/<user>/<pass>/..., /movie/..., /series/...
  const masked = value.replace(/(\/(?:live|movie|series)\/)[^/\s]+\/[^/\s]+\//gi, '$1***/***\/');
  try {
    const parsed = new URL(masked);
    for (const key of ['username', 'password', 'token', 'key', 'auth', 'user', 'pass', 'p', 'u']) {
      if (parsed.searchParams.has(key)) parsed.searchParams.set(key, '***');
    }
    return parsed.toString();
  } catch (_) {
    return masked.replace(/(username|password|token|key|auth|user|pass|p|u)=([^&\s]+)/gi, '$1=***');
  }
}

class MpvController {
  constructor(onEvent) {
    console.log('[EDU-IPTV][MPV] MpvController constructor called, platform:', process.platform);
    this.onEvent = onEvent || (() => {});
    this.proc = null;
    this.pipePath = process.platform === 'win32'
      ? `\\\\.\\pipe\\edu-iptv-mpv-${process.pid}`
      : path.join(os.tmpdir(), `edu-iptv-mpv-${process.pid}.sock`);
    this.socket = null;
    this.reqId = 1;
    this.pending = new Map();
    this.buffer = '';
    this.lastUrl = '';
    this.vlcProc = null;
    this.proxyServer = null;
    this.proxyPort = 0;
    this.proxyStreams = new Map();
  }

  getPaths() {
    console.log('[EDU-IPTV][MPV] getPaths() called, platform:', process.platform);
    if (process.platform === 'darwin') {
      // macOS: misma lógica que Windows — buscar mpv SIEMPRE (reproductor interno primero).
      // EDU_USE_MPV=0 permite desactivarlo explícitamente para pruebas; por defecto está activo.
      const mpvDisabled = process.env.EDU_USE_MPV === '0';
      const resBin = process.resourcesPath ? path.join(process.resourcesPath, 'bin', 'macos', 'mpv') : '';
      const resBinFlat = process.resourcesPath ? path.join(process.resourcesPath, 'bin', 'mpv') : '';
      const localBin = path.join(__dirname, 'bin', 'macos', 'mpv');
      let mpvPath = mpvDisabled ? '' : findBinary([
        resBin,
        resBinFlat,
        localBin,
        '/opt/homebrew/bin/mpv',
        '/usr/local/bin/mpv',
        '/Applications/mpv.app/Contents/MacOS/mpv',
      ]);
      // Última alternativa: mpv en el PATH del sistema (`which mpv`).
      if (!mpvPath && !mpvDisabled) {
        try {
          const r = spawnSync('which', ['mpv'], { encoding: 'utf8' });
          const found = String(r.stdout || '').trim();
          if (r.status === 0 && found && fs.existsSync(found)) mpvPath = found;
        } catch (_) {}
      }

      const vlcPath = findBinary([
        '/Applications/VLC.app/Contents/MacOS/VLC',
        '/opt/homebrew/bin/vlc',
        '/usr/local/bin/vlc',
      ]);

      console.log('[EDU-IPTV][MPV] getPaths darwin result', { mpvPath, vlcPath, hasMpv: !!mpvPath, hasVlc: !!vlcPath });
      return { mpvPath, vlcPath, hasMpv: !!mpvPath, hasVlc: !!vlcPath };
    }

    const resBin = process.resourcesPath ? path.join(process.resourcesPath, 'bin', 'mpv.exe') : '';
    const localBin = path.join(__dirname, 'bin', 'mpv.exe');
    const mpvPath = findBinary([
      resBin,
      localBin,
      'C:\\Program Files\\mpv\\mpv.exe',
      'C:\\Program Files (x86)\\mpv\\mpv.exe',
      path.join(process.env.LOCALAPPDATA || '', 'Programs', 'mpv', 'mpv.exe'),
    ]);

    const vlcPath = findBinary([
      'C:\\Program Files\\VideoLAN\\VLC\\vlc.exe',
      'C:\\Program Files (x86)\\VideoLAN\\VLC\\vlc.exe',
    ]);

    return { mpvPath, vlcPath, hasMpv: !!mpvPath, hasVlc: !!vlcPath };
  }

  async ensureStarted(bounds) {
    if (this.proc && !this.proc.killed && this.socket && !this.socket.destroyed) {
      return true;
    }
    await this.destroy();

    const { mpvPath } = this.getPaths();
    if (!mpvPath) return false;

    const inputConfPath = path.join(os.tmpdir(), 'edu-iptv-mpv-input.conf');
    try {
      fs.writeFileSync(
        inputConfPath,
        [
          'ESC script-message edu-exit-full',
          'BS script-message edu-exit-full',
          'MBTN_LEFT_DBL script-message edu-toggle-full',
          'SPACE cycle pause',
        ].join('\n'),
        'utf8'
      );
    } catch (_) {}

    const isWin = process.platform === 'win32';
    const isMac = process.platform === 'darwin';
    const args = [
      '--idle=yes',
      '--keep-open=no',
      '--hwdec=auto-safe',
      ...(isWin ? ['--vo=gpu', '--show-in-taskbar=no', '--no-taskbar-progress'] : []),
      ...(isMac ? ['--input-vo-keyboard=no'] : []),
      '--no-border',
      '--ontop',
      '--osc=yes',
      '--script-opts=osc-layout=bottombar,osc-seekbarstyle=bar,osc-hidetimeout=2500,osc-fadeduration=200',
      '--no-osd-bar',
      '--user-agent=Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
      `--input-conf=${inputConfPath}`,
      '--ytdl=no',
      '--title=EDU-IPTV PRO Video',
      `--input-ipc-server=${this.pipePath}`,
    ];
    if (bounds && bounds.w > 0 && bounds.h > 0) {
      args.push(`--geometry=${Math.round(bounds.w)}x${Math.round(bounds.h)}+${Math.round(bounds.x)}+${Math.round(bounds.y)}`);
    }

    this.proc = spawn(mpvPath, args, {
      stdio: 'ignore',
      windowsHide: false,
    });

    const mpvProc = this.proc;
    mpvProc.on('error', (err) => {
      console.error('[EDU-IPTV][MPV] mpv spawn error', { message: err.message, code: err.code, mpvPath });
      if (this.proc === mpvProc) {
        this.cleanupSocket();
        this.proc = null;
      }
    });

    mpvProc.on('exit', () => {
      if (this.proc === mpvProc) {
        this.cleanupSocket();
        this.proc = null;
        this.onEvent('ended', {});
      }
    });

    await this.connectPipe();
    return true;
  }

  connectPipe() {
    return new Promise((resolve, reject) => {
      let attempts = 0;
      const tryConnect = () => {
        attempts++;
        const sock = net.connect(this.pipePath, () => {
          this.socket = sock;
          sock.setEncoding('utf8');
          sock.on('data', (chunk) => this.onData(chunk));
          sock.on('close', () => this.cleanupSocket());
          resolve();
        });
        sock.on('error', (err) => {
          sock.destroy();
          if (attempts < 25) {
            setTimeout(tryConnect, 80);
          } else {
            reject(err);
          }
        });
      };
      tryConnect();
    });
  }

  cleanupSocket() {
    if (this.socket) {
      try { this.socket.destroy(); } catch (_) {}
      this.socket = null;
    }
    for (const { reject } of this.pending.values()) {
      reject(new Error('IPC cerrado'));
    }
    this.pending.clear();
  }

  onData(chunk) {
    this.buffer += chunk;
    let idx;
    while ((idx = this.buffer.indexOf('\n')) >= 0) {
      const line = this.buffer.slice(0, idx).trim();
      this.buffer = this.buffer.slice(idx + 1);
      if (!line) continue;
      try {
        const msg = JSON.parse(line);
        if (msg.request_id && this.pending.has(msg.request_id)) {
          const { resolve, reject } = this.pending.get(msg.request_id);
          this.pending.delete(msg.request_id);
          if (msg.error && msg.error !== 'success') reject(new Error(msg.error));
          else resolve(msg.data);
        } else if (msg.event === 'client-message' && Array.isArray(msg.args)) {
          const cmdName = msg.args[0];
          if (cmdName === 'edu-exit-full') this.onEvent('exitFullscreen', {});
          else if (cmdName === 'edu-toggle-full') this.onEvent('toggleFullscreen', {});
        } else if (msg.event === 'file-loaded') {
          this.onEvent('state', { playing: true, state: 'ready', url: redactStreamUrl(this.lastUrl) });
        } else if (msg.event === 'end-file') {
          if (msg.reason === 'error') {
            const url = redactStreamUrl(this.lastUrl);
            const detail = msg.file_error || 'stream no disponible';
            this.onEvent('error', { message: `Error mpv: ${detail}`, url, fileError: detail });
          } else if (msg.reason === 'eof') {
            this.onEvent('state', { playing: false, state: 'ended', url: redactStreamUrl(this.lastUrl) });
          }
        }
      } catch (_) {}
    }
  }

  command(cmd) {
    return new Promise((resolve, reject) => {
      if (!this.socket || this.socket.destroyed) {
        reject(new Error('mpv no conectado'));
        return;
      }
      const id = this.reqId++;
      this.pending.set(id, { resolve, reject });
      this.socket.write(JSON.stringify({ command: cmd, request_id: id }) + '\n');
      setTimeout(() => {
        if (this.pending.has(id)) {
          this.pending.delete(id);
          reject(new Error('Timeout IPC mpv'));
        }
      }, 4000);
    });
  }

  async play({ url, startPositionMs = 0, bounds }) {
    this.lastUrl = String(url || '');
    const ok = await this.ensureStarted(bounds);
    if (!ok) throw new Error('mpv no encontrado');
    if (bounds) await this.setBounds(bounds, !!bounds.fullscreen);
    await this.command(['set_property', 'window-minimized', false]).catch(() => {});
    await this.command(['set_property', 'ontop', true]).catch(() => {});
    await this.command(['loadfile', url, 'replace']);
    if (startPositionMs > 5000) {
      await this.command(['seek', Math.round(startPositionMs / 1000), 'absolute']).catch(() => {});
    }
    await this.command(['set_property', 'pause', false]).catch(() => {});
  }

  async setBounds(bounds, isFullscreen = false) {
    if (!this.socket || this.socket.destroyed || !bounds) return;
    await this.command(['set_property', 'fullscreen', !!isFullscreen]).catch(() => {});
    if (!isFullscreen) {
      const g = `${Math.max(120, Math.round(bounds.w))}x${Math.max(80, Math.round(bounds.h))}+${Math.round(bounds.x)}+${Math.round(bounds.y)}`;
      await this.command(['set_property', 'geometry', g]).catch(() => {});
    }
  }

  async setVisible(visible) {
    if (!this.socket || this.socket.destroyed) return;
    await this.command(['set_property', 'window-minimized', !visible]).catch(() => {});
  }

  async setOntop(ontop) {
    if (!this.socket || this.socket.destroyed) return;
    await this.command(['set_property', 'ontop', !!ontop]).catch(() => {});
  }

  async stop() {
    if (this.vlcProc) {
      const vlc = this.vlcProc;
      this.vlcProc = null;
      try { vlc.kill('SIGKILL'); } catch (_) {}
    }
    if (process.platform === 'darwin') {
      this.cleanupSocket();
      if (this.proc) {
        const p = this.proc;
        this.proc = null;
        try { p.kill('SIGKILL'); } catch (_) {}
      }
      return;
    }
    if (this.socket && !this.socket.destroyed) {
      await this.command(['stop']).catch(() => {});
      await this.command(['set_property', 'window-minimized', true]).catch(() => {});
    }
  }

  async pause() {
    if (this.socket && !this.socket.destroyed) {
      await this.command(['set_property', 'pause', true]).catch(() => {});
    }
  }

  async resume() {
    if (this.socket && !this.socket.destroyed) {
      await this.command(['set_property', 'pause', false]).catch(() => {});
    }
  }

  async seek(positionMs) {
    if (this.socket && !this.socket.destroyed) {
      await this.command(['seek', Math.max(0, positionMs / 1000), 'absolute']).catch(() => {});
    }
  }

  async getPositionMs() {
    try {
      const sec = await this.command(['get_property', 'time-pos']);
      return Math.round((Number(sec) || 0) * 1000);
    } catch (_) {
      return 0;
    }
  }

  async getDurationMs() {
    try {
      const sec = await this.command(['get_property', 'duration']);
      return Math.round((Number(sec) || 0) * 1000);
    } catch (_) {
      return 0;
    }
  }

  ensureLocalProxy() {
    if (this.proxyServer && this.proxyPort > 0) {
      return Promise.resolve(this.proxyPort);
    }
    return new Promise((resolve, reject) => {
      const server = http.createServer(async (req, res) => {
        const reqUrl = new URL(req.url || '/', 'http://127.0.0.1');
        const parts = reqUrl.pathname.split('/').filter(Boolean);
        const token = (parts[1] || '').replace(/\.[a-z0-9]{2,5}$/i, '');
        const target = this.proxyStreams.get(token);
        if (!target) {
          res.writeHead(404);
          res.end('Not found');
          return;
        }
        const controller = new AbortController();
        req.on('close', () => controller.abort());
        try {
          const headers = {
            'User-Agent': 'Free-IPTV-Pro/2.0 (Android)',
            Accept: '*/*',
          };
          if (req.headers.range) headers.Range = req.headers.range;
          const upstream = await fetch(target, {
            method: 'GET',
            headers,
            redirect: 'follow',
            signal: controller.signal,
          });
          const ct = upstream.headers.get('content-type') || 'application/octet-stream';
          const isM3u8 = /mpegurl/i.test(ct) || /\.m3u8(\?|$)/i.test(target);
          if (isM3u8 && upstream.ok) {
            const text = await upstream.text();
            const base = upstream.url || target;
            const rewritten = text.split(/\r?\n/).map((line) => {
              const trimmed = line.trim();
              if (!trimmed) return line;
              if (trimmed.startsWith('#')) {
                return line.replace(/URI="([^"]+)"/gi, (_m, uri) => {
                  try {
                    const abs = new URL(uri, base).href;
                    return `URI="${this.registerMaskedStream(abs, false)}"`;
                  } catch (_) {
                    return `URI="${uri}"`;
                  }
                });
              }
              try {
                const abs = new URL(trimmed, base).href;
                return this.registerMaskedStream(abs, false);
              } catch (_) {
                return line;
              }
            }).join('\n');
            res.writeHead(upstream.status, {
              'Content-Type': ct,
              'Cache-Control': 'no-store',
            });
            res.end(rewritten);
            return;
          }

          const respHeaders = {
            'Content-Type': ct,
            'Cache-Control': 'no-store',
          };
          for (const h of ['content-range', 'accept-ranges', 'content-length']) {
            const val = upstream.headers.get(h);
            if (val) respHeaders[h] = val;
          }
          res.writeHead(upstream.status, respHeaders);
          if (!upstream.body) {
            res.end();
            return;
          }
          const nodeStream = Readable.fromWeb(upstream.body);
          nodeStream.on('error', () => {
            if (!res.writableEnded) res.end();
          });
          nodeStream.pipe(res);
        } catch (_) {
          if (!res.headersSent) res.writeHead(502);
          if (!res.writableEnded) res.end();
        }
      });
      server.on('error', reject);
      server.listen(0, '127.0.0.1', () => {
        this.proxyServer = server;
        this.proxyPort = server.address().port;
        resolve(this.proxyPort);
      });
    });
  }

  registerMaskedStream(targetUrl, resetPrevious = true) {
    if (resetPrevious) {
      this.proxyStreams.clear();
    } else if (this.proxyStreams.size > 400) {
      const oldestKey = this.proxyStreams.keys().next().value;
      if (oldestKey) this.proxyStreams.delete(oldestKey);
    }
    const token = crypto.randomBytes(8).toString('hex');
    this.proxyStreams.set(token, targetUrl);
    let ext = '.ts';
    try {
      const m = new URL(targetUrl).pathname.match(/\.(m3u8|ts|mp4|mkv|avi|mov|flv|webm)$/i);
      if (m) ext = `.${m[1].toLowerCase()}`;
    } catch (_) {}
    return `http://127.0.0.1:${this.proxyPort}/stream/${token}${ext}`;
  }

  async openVlcFallback(url, title, bounds = null, tvMode = false) {
    const { vlcPath, hasVlc } = this.getPaths();
    console.log('[EDU-IPTV][MPV] openVlcFallback called', { url: redactStreamUrl(url), title, bounds, tvMode, hasVlc, vlcPath, platform: process.platform });
    if (!vlcPath) {
      console.log('[EDU-IPTV][MPV] VLC path NOT found, returning false');
      return false;
    }
    console.log('[EDU-IPTV][MPV] VLC path found:', vlcPath);

    let finalUrl = String(url || '');
    if (process.platform === 'darwin' && tvMode) {
      // TV LIVE macOS: conservar siempre la URL original .m3u8/.ts y evitar inspección/proxy.
      // VLC recibe directamente el canal seleccionado.
      finalUrl = String(url || '');
    } else if (/\.m3u8(\?|$)/i.test(finalUrl)) {
      try {
        const res = await fetch(finalUrl, {
          method: 'GET',
          headers: { 'User-Agent': 'Free-IPTV-Pro/2.0 (Android)', Accept: '*/*' },
          redirect: 'follow',
          signal: AbortSignal.timeout(3500),
        });
        const ct = String(res.headers.get('content-type') || '');
        if (!res.ok || (/video\/mp2t|octet-stream/i.test(ct) && !/mpegurl/i.test(ct))) {
          finalUrl = finalUrl.replace(/\.m3u8(\?|$)/i, '.ts$1');
        } else {
          const reader = res.body?.getReader?.();
          if (reader) {
            const { value } = await reader.read();
            reader.cancel().catch(() => {});
            const head = value ? Buffer.from(value.slice(0, 64)).toString('utf8').trimStart() : '';
            if (head && !head.startsWith('#EXTM3U')) {
              finalUrl = finalUrl.replace(/\.m3u8(\?|$)/i, '.ts$1');
            }
          }
        }
      } catch (_) {
        finalUrl = finalUrl.replace(/\.m3u8(\?|$)/i, '.ts$1');
      }
    }

    if (this.vlcProc) {
      const prev = this.vlcProc;
      this.vlcProc = null;
      try { prev.kill('SIGKILL'); } catch (_) {}
    }
    if (process.platform === 'darwin' && !tvMode) {
      try { spawnSync('pkill', ['-x', 'VLC'], { stdio: 'ignore' }); } catch (_) {}
    }

    let vlcTargetUrl = finalUrl;
    if (/^https?:\/\//i.test(finalUrl)) {
      if (process.platform === 'darwin' && tvMode) {
        console.log('[EDU-IPTV][MPV] macOS TV LIVE: using direct URL, skipping proxy');
      } else {
        console.log('[EDU-IPTV][MPV] Calling ensureLocalProxy...');
        try {
          await this.ensureLocalProxy();
          console.log('[EDU-IPTV][MPV] ensureLocalProxy done, proxyPort:', this.proxyPort);
          vlcTargetUrl = this.registerMaskedStream(finalUrl, true);
          console.log('[EDU-IPTV][MPV] Masked stream URL:', vlcTargetUrl);
        } catch (_) {
          console.log('[EDU-IPTV][MPV] ensureLocalProxy failed, using original URL');
        }
      }
    }

    const safeTitle = String(title || 'EDU-IPTV PRO').replace(/[\r\n]/g, ' ').trim() || 'EDU-IPTV PRO';
    const commonArgs = [
      vlcTargetUrl,
      `--meta-title=${safeTitle}`,
      '--no-video-title-show',
      '--http-user-agent=Free-IPTV-Pro/2.0 (Android)',
      '--http-reconnect',
    ];
    const vlcArgs = process.platform === 'darwin'
      ? tvMode
        ? ['--no-one-instance', '--no-playlist-enqueue', ...commonArgs, '--fullscreen', '--no-embedded-video', '--fs-on-top', '--no-playlist-tree']
        : [...commonArgs, '--no-embedded-video', '--play-and-exit', '--intf', 'dummy']
      : commonArgs;
    // Registro mantenido para pruebas: se loguean los argumentos pero con la URL original redactada
    // (vlcTargetUrl ya está enmascarada por el proxy local, sin credenciales).
    console.log('[EDU-IPTV][MPV] About to spawn VLC', {
      vlcPath,
      vlcArgs: vlcArgs.map((a) => (a === vlcTargetUrl ? redactStreamUrl(a) : a.replace(String(url || ''), redactStreamUrl(url)))),
      originalUrl: redactStreamUrl(url),
    });

    let proc;
    proc = spawn(vlcPath, vlcArgs, {
      detached: false,
      stdio: 'ignore',
    });

    proc.on('error', (err) => {
      console.error('[EDU-IPTV][MPV] VLC spawn error', { message: err.message, code: err.code, vlcPath });
      if (process.platform === 'darwin' && tvMode) {
        this.onEvent('vlcEnded', {});
      }
    });

    if (process.platform === 'darwin' && tvMode) {
      const directProc = proc;
      setTimeout(() => {
        if (directProc.exitCode !== null && directProc.exitCode !== 0) {
          console.error('[EDU-IPTV][MPV] VLC direct launch exited unexpectedly', {
            code: directProc.exitCode,
          });
          if (this.vlcProc === directProc) {
            this.vlcProc = null;
            this.onEvent('vlcEnded', {});
          }
        }
      }, 1200);
    }

    this.vlcProc = proc;
    console.log('[EDU-IPTV][MPV] VLC spawned', { pid: proc.pid, killed: proc.killed });

    proc.on('exit', (code, signal) => {
      console.log('[EDU-IPTV][MPV] VLC process exited', { code, signal, pid: proc.pid });
      if (this.vlcProc === proc) {
        this.vlcProc = null;
        this.onEvent('vlcEnded', {});
      }
    });
    if (process.platform === 'darwin' && !tvMode) {
      const applyVlcBounds = () => {
        if (this.vlcProc !== proc) return;
        const scriptLines = ['tell application "VLC"', 'activate'];
        if (bounds && !bounds.fullscreen && bounds.w > 0 && bounds.h > 0) {
          const left = Math.round(bounds.x);
          const top = Math.round(bounds.y);
          const right = Math.round(bounds.x + bounds.w);
          const bottom = Math.round(bounds.y + bounds.h);
          scriptLines.push('try', `set bounds of front window to {${left}, ${top}, ${right}, ${bottom}}`, 'end try');
        }
        scriptLines.push('end tell');
        try { spawn('osascript', ['-e', scriptLines.join('\n')], { stdio: 'ignore' }); } catch (_) {}
      };
      setTimeout(applyVlcBounds, 450);
      setTimeout(applyVlcBounds, 1150);
      setTimeout(applyVlcBounds, 2200);
    } else {
      proc.unref();
    }
    return true;
  }

  async destroy() {
    this.cleanupSocket();
    if (process.platform !== 'win32') {
      try { if (fs.existsSync(this.pipePath)) fs.unlinkSync(this.pipePath); } catch (_) {}
    }
    if (this.proc) {
      try { this.proc.kill(); } catch (_) {}
      this.proc = null;
    }
    if (this.vlcProc) {
      try { this.vlcProc.kill(); } catch (_) {}
      this.vlcProc = null;
    }
    this.proxyStreams.clear();
    if (this.proxyServer) {
      try { this.proxyServer.close(); } catch (_) {}
      this.proxyServer = null;
      this.proxyPort = 0;
    }
  }
}

module.exports = { MpvController };
