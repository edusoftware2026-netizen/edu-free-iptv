const { app, BrowserWindow, ipcMain, screen, globalShortcut } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { MpvController } = require('./mpv-controller');

console.log('[EDU-IPTV][MAIN] main.js loaded, process.platform:', process.platform);

let mainWin = null;
let lastLayout = null;
let mpv = null;

function resolveWebIndex() {
  const packaged = path.join(__dirname, 'www', 'index.html');
  if (fs.existsSync(packaged)) return packaged;
  return path.resolve(__dirname, '..', 'www', 'index.html');
}

function computePhysicalBounds() {
  if (!mainWin || mainWin.isDestroyed()) return null;
  const cb = mainWin.getContentBounds();
  const disp = screen.getDisplayMatching(cb);
  const scale = process.platform === 'win32' ? (disp?.scaleFactor || 1) : 1;
  if (!lastLayout || lastLayout.fullscreen) {
    const b = disp?.bounds || cb;
    return {
      x: b.x * scale,
      y: b.y * scale,
      w: b.width * scale,
      h: b.height * scale,
      fullscreen: true,
    };
  }
  return {
    x: (cb.x + (lastLayout.x || 0)) * scale,
    y: (cb.y + (lastLayout.y || 0)) * scale,
    w: Math.max(120, lastLayout.w || cb.width) * scale,
    h: Math.max(80, lastLayout.h || cb.height) * scale,
    fullscreen: false,
  };
}

function positionVideoWindow() {
  const b = computePhysicalBounds();
  if (b) mpv?.setBounds(b, !!b.fullscreen);
}

function createWindow() {
  console.log('[EDU-IPTV][MAIN] createWindow() called');
  const workArea = screen.getPrimaryDisplay().workAreaSize;
  console.log('[EDU-IPTV][MAIN] workArea:', workArea);
  mainWin = new BrowserWindow({
    width: Math.min(1366, workArea.width),
    height: Math.min(820, workArea.height),
    minWidth: 800,
    minHeight: 540,
    show: false,
    backgroundColor: '#05050A',
    autoHideMenuBar: true,
    title: 'EDU-IPTV PRO',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  console.log('[EDU-IPTV][MAIN] BrowserWindow created, loading file...');
  mainWin.loadFile(resolveWebIndex());
  mainWin.webContents.session.webRequest.onHeadersReceived((details, callback) => {
    const urlStr = String(details.url || '');
    if (urlStr.startsWith('http://') || urlStr.startsWith('https://')) {
      const headers = { ...(details.responseHeaders || {}) };
      delete headers['access-control-allow-origin'];
      delete headers['Access-Control-Allow-Origin'];
      headers['Access-Control-Allow-Origin'] = ['*'];
      headers['Access-Control-Allow-Headers'] = ['*'];
      callback({ responseHeaders: headers });
      return;
    }
    callback({ responseHeaders: details.responseHeaders });
  });
  mainWin.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  mainWin.webContents.on('will-navigate', (event, targetUrl) => {
    if (!String(targetUrl || '').startsWith('file://')) {
      event.preventDefault();
    }
  });
  mainWin.once('ready-to-show', () => {
    mainWin.maximize();
    mainWin.show();
  });
  mainWin.on('move', positionVideoWindow);
  mainWin.on('resize', positionVideoWindow);
  mainWin.on('maximize', () => setTimeout(positionVideoWindow, 80));
  mainWin.on('unmaximize', () => setTimeout(positionVideoWindow, 80));
  mainWin.on('minimize', () => mpv?.setVisible(false));
  mainWin.on('restore', () => { mpv?.setVisible(true); positionVideoWindow(); });
  mainWin.on('blur', () => mpv?.setOntop(false));
  mainWin.on('focus', () => mpv?.setOntop(true));
  mainWin.on('closed', () => {
    mpv?.destroy();
    mainWin = null;
  });
}

mpv = new MpvController((type, data) => {
  if (type === 'exitFullscreen' && mainWin && !mainWin.isDestroyed()) {
    if (mainWin.isFullScreen()) mainWin.setFullScreen(false);
    mainWin.focus();
  }
  if (type === 'vlcEnded' && mainWin && !mainWin.isDestroyed()) {
    console.log('[EDU-IPTV][MAIN] vlcEnded event received');
    if (mainWin.isMinimized()) mainWin.restore();
    mainWin.show();
    mainWin.focus();
  }
  if (mainWin && !mainWin.isDestroyed()) {
    mainWin.webContents.send('player:event', { type, data });
  }
});

ipcMain.handle('app:quit', () => {
  mpv?.destroy();
  app.quit();
});

function desktopLogPath() {
  const dir = path.join(app.getPath('userData'), 'logs');
  try { if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true }); } catch (_) {}
  return path.join(dir, 'app.log');
}

ipcMain.handle('log:writeBatch', (_e, batch) => {
  try {
    if (!Array.isArray(batch) || !batch.length) return;
    fs.appendFileSync(desktopLogPath(), batch.join('\n') + '\n', 'utf8');
  } catch (_) {}
});

ipcMain.handle('log:read', () => {
  try {
    const p = desktopLogPath();
    return fs.existsSync(p) ? fs.readFileSync(p, 'utf8') : '';
  } catch (_) {
    return '';
  }
});

ipcMain.handle('log:clear', () => {
  try {
    const p = desktopLogPath();
    if (fs.existsSync(p)) fs.unlinkSync(p);
  } catch (_) {}
});

ipcMain.handle('http:fetchText', async (_event, url, opts = {}) => {
  const timeout = Number(opts?.timeout || 25000);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  try {
    const res = await fetch(url, {
      method: 'GET',
      headers: {
        'User-Agent': 'EDU-IPTV-PRO/1.0 (Windows)',
        Accept: '*/*',
        ...(opts?.headers || {}),
      },
      redirect: 'follow',
      signal: controller.signal,
    });
    const text = await res.text();
    if (!res.ok) {
      return { ok: false, status: res.status, error: `HTTP ${res.status}`, body: text };
    }
    return { ok: true, status: res.status, body: text };
  } catch (err) {
    return { ok: false, status: 0, error: err?.message || 'Error de red' };
  } finally {
    clearTimeout(timer);
  }
});

ipcMain.handle('player:getInfo', () => mpv.getPaths());

ipcMain.handle('player:play', async (_event, opts = {}) => {
  if (process.platform === 'darwin' && opts.layout) {
    lastLayout = opts.layout;
  }
  const bounds = computePhysicalBounds();
  await mpv.play({
    url: opts.url,
    startPositionMs: opts.startPositionMs || 0,
    bounds,
  });
  if (process.platform === 'darwin') {
    setTimeout(() => positionVideoWindow(), 150);
  }
  return { ok: true };
});

ipcMain.handle('player:stop', async () => {
  await mpv.stop();
  return { ok: true };
});

ipcMain.handle('player:pause', async () => { await mpv.pause(); return { ok: true }; });
ipcMain.handle('player:resume', async () => { await mpv.resume(); return { ok: true }; });
ipcMain.handle('player:seek', async (_e, ms) => { await mpv.seek(ms); return { ok: true }; });

ipcMain.handle('player:setLayout', async (_e, rect) => {
  lastLayout = rect || { fullscreen: true };
  if (mainWin && !mainWin.isDestroyed() && mpv?.getPaths?.().hasMpv) {
    const wantFull = !!lastLayout.fullscreen;
    if (mainWin.isFullScreen() !== wantFull) {
      mainWin.setFullScreen(wantFull);
    }
  }
  positionVideoWindow();
  setTimeout(() => {
    positionVideoWindow();
    mpv?.setOntop(true);
  }, 150);
  return { ok: true };
});

ipcMain.handle('player:setVisibility', async (_e, visible) => {
  await mpv.setVisible(!!visible);
  return { ok: true };
});

ipcMain.handle('player:getPosition', async () => ({ positionMs: await mpv.getPositionMs() }));
ipcMain.handle('player:getDuration', async () => ({ durationMs: await mpv.getDurationMs() }));
ipcMain.handle('player:openVlc', (_e, url, title, box, tvMode) => {
  console.log('[EDU-IPTV][MAIN] player:openVlc called', { url: String(url || '').replace(/(\/(?:live|movie|series)\/)[^/\s]+\/[^/\s]+\//gi, '$1***/***\/'), title, box, tvMode, platform: process.platform });
  if (box && !box.fullscreen && box.w > 0 && box.h > 0) {
    lastLayout = { x: box.x, y: box.y, w: box.w, h: box.h, fullscreen: false };
  } else {
    lastLayout = { fullscreen: true };
  }
  const absBounds = computePhysicalBounds();
  console.log('[EDU-IPTV][MAIN] Calling mpv.openVlcFallback', { absBounds, tvMode: !!tvMode });
  const result = mpv.openVlcFallback(url, title, absBounds, !!tvMode);
  console.log('[EDU-IPTV][MAIN] mpv.openVlcFallback returned', { result });
  return result;
});

console.log('[EDU-IPTV][MAIN] app.whenReady registering...');
app.whenReady().then(() => {
  console.log('[EDU-IPTV][MAIN] app is ready, calling createWindow()');
  createWindow();
  // macOS: Escape global cierra VLC aunque tenga el foco (mpv.stop() ejecuta pkill -x VLC).
  if (process.platform === 'darwin') {
    globalShortcut.register('Escape', () => {
      if (!mainWin || mainWin.isDestroyed()) return;
      if (mainWin.isFullScreen()) {
        mainWin.setFullScreen(false);
        mainWin.webContents.send('player:event', { type: 'exitFullscreen', data: { fullscreen: false } });
        mainWin.show();
        mainWin.focus();
      }
    });
  }
});
app.on('window-all-closed', () => {
  console.log('[EDU-IPTV][MAIN] window-all-closed');
  mpv?.destroy();
  app.quit();
});