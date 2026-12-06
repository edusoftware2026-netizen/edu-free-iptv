/* Reproductor unificado.
   - Android: ExoPlayerPlugin nativo (Media3).
   - Web / fallback: <video> + HLS.js.
   - Guarda progreso para VOD y emite eventos a la UI.
*/

import { store } from '../core/store.js';
import { escapeHtml, loadScript, setNativeOrientation } from '../core/util.js';
import { Logger } from '../core/logger.js';
import { confirmDialog, toast } from '../ui/dom.js';

const listeners = new Map();
let nativeBound = false;
let native = null;
let current = null;
let layout = null;
let web = null;
let hls = null;
let mpegtsPlayer = null;
let progressTimer = 0;
let lastSaved = 0;
let fullscreen = false;
let macLiveAutoFullscreenPending = false;
let retriedFormat = false;
let isStartingPlayback = false;
let startLockTimer = 0;
let vlcFallbackTimer = 0;
let vlcFallbackToken = 0;
let vlcFallbackCleanup = null;
let macLoadingEl = null;
let macLoadingTimer = 0;
let desktopFallbackPending = false;

export const DESKTOP_UNAVAILABLE_MESSAGE = 'CANAL O VOD...NO DISPONIBLE';

function isDesktopPlatform() {
  const platform = window.DesktopBridge?.platform;
  return platform === 'win32' || platform === 'darwin';
}

function hideMacLoading() {
  clearTimeout(macLoadingTimer);
  macLoadingTimer = 0;
  if (macLoadingEl) {
    macLoadingEl.remove();
    macLoadingEl = null;
  }
}

function showMacLoading(title = 'Cargando...', subtitle = 'Verificando señal, por favor espera...', boxLayout = null, autoHideMs = 0) {
  if (window.DesktopBridge?.platform !== 'darwin') return;
  hideMacLoading();
  const el = document.createElement('div');
  el.id = 'mac-player-loading';
  const cssBox = !fullscreen ? toCssBox(boxLayout) : null;
  const posCss = cssBox
    ? `left:${cssBox.left}px;top:${cssBox.top}px;width:${cssBox.width}px;height:${cssBox.height}px;`
    : 'inset:0;';
  el.style.cssText = `position:fixed;${posCss}display:flex;align-items:center;justify-content:center;pointer-events:none;z-index:25;`;
  el.innerHTML = `
    <div style="display:flex;flex-direction:column;align-items:center;gap:10px;padding:18px 24px;border-radius:16px;background:rgba(10,12,20,0.88);border:1px solid rgba(56,189,248,0.35);box-shadow:0 12px 32px rgba(0,0,0,0.65);backdrop-filter:blur(10px);max-width:340px;text-align:center;">
      <span class="spinner" style="width:24px;height:24px;border-width:3px;"></span>
      <div style="font-size:0.95rem;font-weight:700;color:#fff;">${escapeHtml(title)}</div>
      <div style="font-size:0.8rem;color:#94a3b8;line-height:1.35;">${escapeHtml(subtitle)}</div>
    </div>
  `;
  document.body.appendChild(el);
  macLoadingEl = el;
  if (autoHideMs > 0) {
    macLoadingTimer = setTimeout(hideMacLoading, autoHideMs);
  }
}

function clearVlcFallback() {
  desktopFallbackPending = false;
  vlcFallbackToken++;
  if (vlcFallbackTimer) {
    clearTimeout(vlcFallbackTimer);
    vlcFallbackTimer = 0;
  }
  if (vlcFallbackCleanup) {
    try { vlcFallbackCleanup(); } catch (_) {}
    vlcFallbackCleanup = null;
  }
}

function acquireStartLock() {
  isStartingPlayback = true;
  clearTimeout(startLockTimer);
  startLockTimer = setTimeout(() => { isStartingPlayback = false; }, 8000);
}

function releaseStartLock() {
  isStartingPlayback = false;
  clearTimeout(startLockTimer);
  startLockTimer = 0;
}

function emit(name, detail) {
  const set = listeners.get(name);
  if (set) for (const fn of set) {
    try { fn(detail); } catch (err) { console.error('Player listener', err); }
  }
  window.dispatchEvent(new CustomEvent(`player:${name}`, { detail }));
}

export function on(name, fn) {
  if (!listeners.has(name)) listeners.set(name, new Set());
  listeners.get(name).add(fn);
  return () => listeners.get(name)?.delete(fn);
}

function plugin() {
  if (native !== null) return native;
  native = window.Capacitor?.Plugins?.ExoPlayerPlugin || null;
  return native;
}

function desktopPlayer() {
  return window.DesktopBridge?.isDesktop ? window.DesktopBridge.player : null;
}

let desktopBound = false;
function bindDesktop() {
  const dp = desktopPlayer();
  if (!dp || desktopBound) return;
  desktopBound = true;
  dp.onEvent?.((ev) => {
    if (ev?.type === 'state') {
      if (ev.data?.playing || ev.data?.state === 'ready' || ev.data?.state === 'ended') {
        releaseStartLock();
        hideMacLoading();
      }
      if (
        ev.data?.state === 'ready' &&
        macLiveAutoFullscreenPending &&
        window.DesktopBridge?.platform === 'darwin' &&
        current?.live &&
        current?.mode === 'desktop' &&
        !fullscreen
      ) {
        macLiveAutoFullscreenPending = false;
        enterFullscreen().catch(() => {});
      }
      emit('state', ev.data);
    } else if (ev?.type === 'error') {
      releaseStartLock();
      macLiveAutoFullscreenPending = false;
      const detail = ev.data?.message || 'Error mpv';
      const url = ev.data?.url || '';
      Logger.error('DesktopPlayer', detail);
      if (window.DesktopBridge?.platform === 'darwin' && current?.mode === 'desktop' && current?.url) {
        const failed = current;
        (async () => {
          try { await exitFullscreen(); } catch (_) {}
          try { await dp.stop(); } catch (_) {}
          const info = await dp.getInfo().catch(() => null);
          if (info?.hasVlc && current === failed) {
            const box = layout && !layout.fullscreen ? layout : null;
            showMacLoading(`Abriendo en VLC · ${failed.title || ''}`, 'Señal válida, iniciando reproductor...', box, 1800);
            const opened = await dp.openVlc(failed.url, failed.title, box, !!failed.live).catch(() => false);
            if (opened) return;
          }
          hideMacLoading();
          emit('error', {
            message: isDesktopPlatform() ? DESKTOP_UNAVAILABLE_MESSAGE : detail,
            url,
            fileError: ev.data?.fileError || '',
            desktopUnavailable: isDesktopPlatform(),
          });
        })();
      } else {
        hideMacLoading();
        emit('error', {
          message: isDesktopPlatform() ? DESKTOP_UNAVAILABLE_MESSAGE : detail,
          url,
          fileError: ev.data?.fileError || '',
          desktopUnavailable: isDesktopPlatform(),
        });
      }
    } else if (ev?.type === 'exitFullscreen') {
      exitFullscreen();
    } else if (ev?.type === 'vlcEnded' || ev?.type === 'ended') {
      macLiveAutoFullscreenPending = false;
      (async () => {
        try { await exitFullscreen(); } catch (_) {}
        try { await stop({ silent: false }); } catch (_) {}
      })();
    } else if (ev?.type === 'toggleFullscreen') {
      if (isFullscreen()) exitFullscreen();
      else enterFullscreen();
    }
  });
}

export function isNativeAvailable() {
  return !!plugin();
}

function guessMime(url) {
  const u = String(url || '').toLowerCase();
  if (u.includes('.m3u8')) return 'application/x-mpegURL';
  if (u.includes('.mpd')) return 'application/dash+xml';
  if (u.includes('.mkv')) return 'video/x-matroska';
  if (u.includes('.webm')) return 'video/webm';
  return 'video/mp4';
}

function isWebPlayable(url) {
  const u = String(url || '').toLowerCase();
  if (/\.(mkv|avi|flv|wmv|ts)(\?|$)/i.test(u)) return false;
  return true;
}

function isHeavyContainer(url) {
  return /\.(mkv|avi|flv|wmv)(\?|$)/i.test(String(url || '').toLowerCase());
}

function getWebProxyBase() {
  if (/^(localhost|127\.0\.0\.1)$/i.test(location.hostname)) return '';
  try {
    return (localStorage.getItem('edu_iptv_cloud_relay_url') || 'https://edu-iptv-relay.eduvc71.workers.dev').replace(/\/+$/, '');
  } catch (_) {
    return 'https://edu-iptv-relay.eduvc71.workers.dev';
  }
}

function wrapWebProxyUrl(targetUrl, forceProxy = false) {
  const u = String(targetUrl || '');
  if (!u || !/^https?:\/\//i.test(u)) return u;
  if (window.DesktopBridge) return u;
  if (u.includes('/api/proxy?url=')) return u;
  const needHttpsProxy = location.protocol === 'https:' && /^http:\/\//i.test(u);
  if (!needHttpsProxy && !forceProxy) return u;
  const base = getWebProxyBase();
  return `${base}/api/proxy?url=${encodeURIComponent(u)}`;
}

function alternateUrl(url) {
  const u = String(url || '');
  if (/\.m3u8(\?|$)/i.test(u)) return u.replace(/\.m3u8(\?|$)/i, '.ts$1');
  if (/\.ts(\?|$)/i.test(u)) return u.replace(/\.ts(\?|$)/i, '.m3u8$1');
  return '';
}

function fullRect() {
  const dpr = window.devicePixelRatio || 1;
  return {
    x: 0,
    y: 0,
    w: Math.round(window.innerWidth * dpr),
    h: Math.round(window.innerHeight * dpr),
  };
}

async function bindNative() {
  if (nativeBound) return;
  const p = plugin();
  if (!p) return;
  nativeBound = true;
  try {
    await p.addListener('playbackStateChanged', (data) => {
      if (data?.playing || data?.state === 'ready' || data?.state === 'ended') {
        releaseStartLock();
      }
      emit('state', data);
    });
    await p.addListener('playerClosed', () => {
      stop();
    });
    await p.addListener('exitFullscreen', () => {
      exitFullscreen();
    });
    await p.addListener('toggleFullscreen', () => {
      emit('toggleFullscreen');
    });
    await p.addListener('playbackEnded', () => {
      stop();
    });
    await p.addListener('videoCodecError', async (data) => {
      releaseStartLock();
      Logger.warn('Player', 'Fallo de códec de video nativo: ' + JSON.stringify(data));
      const url = data?.url || current?.url;
      const title = data?.title || current?.title || 'Canal';
      const engine = store.state.settings.engine || 'auto';
      const hw = cachedHardware || (await evaluateHardware().catch(() => null));

      if (engine === 'external' || (engine === 'auto' && hw?.hasRecommendedExternalPlayer)) {
        Logger.info('Player', 'Conmutando automáticamente a Reproductor Externo...');
        await stop({ silent: true });
        const launched = await openExternal({ url, title });
        if (!launched) {
          showExternalPlayerPrompt(url, title);
        }
      } else if (engine === 'auto' && current && !current.webFallbackTried && isWebPlayable(url)) {
        current.webFallbackTried = true;
        Logger.info('Player', 'Conmutando a reproductor web (HLS.js) por fallo de códec nativo');
        try {
          await plugin()?.stop();
          current.mode = 'web';
          await playWeb({ url, title, live: current.live, startPosition: current.startPosition || 0 });
          emit('ready', { mode: 'web' });
          return;
        } catch (_) {}
        await stop({ silent: true });
        showExternalPlayerPrompt(url, title);
      } else {
        await stop({ silent: true });
        showExternalPlayerPrompt(url, title);
      }
    });
    await p.addListener('playbackError', async (data) => {
      if (data?.isVideoCodecError) {
        // Manejado prioritariamente por videoCodecError
        return;
      }
      releaseStartLock();
      const message = data?.error || 'Error de reproduccion';
      Logger.warn('Player', message);
      const isHttpDead = message.includes('404') || message.includes('403') || message.includes('2004');
      const isCodecError = message.includes('4003') || message.includes('4001') || message.includes('DECODING_FAILED') || message.includes('DECODER_INIT_FAILED') || message.includes('MediaCodec');
      
      if (isCodecError) {
        const url = current?.url || data?.url;
        const title = current?.title || data?.title;
        const engine = store.state.settings.engine || 'auto';
        if (engine === 'auto' || engine === 'external') {
          await stop({ silent: true });
          const launched = await openExternal({ url, title });
          if (!launched) {
            showExternalPlayerPrompt(url, title);
          }
          return;
        }
      }

      const alt = (!isHttpDead && !isCodecError && current && !retriedFormat) ? alternateUrl(current.url) : '';
      if (alt) {
        retriedFormat = true;
        Logger.info('Player', 'Reintentando formato alternativo');
        try {
          await play({ ...current, url: alt }, { retry: true });
          return;
        } catch (_) {}
      }

      // Si falla en nativo por decodificacion (4003/4001) o error de hardware, intentar con el reproductor web integrado
      if (current && !current.webFallbackTried && isCodecError) {
        current.webFallbackTried = true;
        Logger.info('Player', 'Activando fallback web por falla de codec nativo');
        try {
          await plugin()?.stop();
          current.mode = 'web';
          await playWeb({ url: current.url, title: current.title, live: current.live });
          return;
        } catch (_) {}
      }

      // En caso de error nativo en Android, emitir error para que la UI maneje el aviso y no abrir overlay web
      emit('error', { message });
    });
  } catch (err) {
    Logger.warn('Player', 'No se pudieron enlazar eventos nativos', err?.message || err);
  }
}

function startProgress(item, live) {
  stopProgress();
  if (live || !item) return;
  progressTimer = setInterval(async () => {
    if (!current || current.live) return;
    try {
      let pos = 0;
      let dur = 0;
      if (current.mode === 'native') {
        const p = plugin();
        const r1 = await p.getCurrentPosition();
        pos = Number(r1?.positionMs || 0) / 1000;
        try {
          const r2 = await p.getDuration();
          dur = Number(r2?.durationMs || 0) / 1000;
        } catch (_) {}
      } else if (web?.video) {
        pos = web.video.currentTime || 0;
        dur = Number.isFinite(web.video.duration) ? web.video.duration : 0;
      }
      if (pos > 5) {
        store.setProgress(current.item, pos, dur);
        lastSaved = Date.now();
        emit('progress', { position: pos, duration: dur });
      }
    } catch (_) {}
  }, 5000);
}

function stopProgress() {
  if (progressTimer) clearInterval(progressTimer);
  progressTimer = 0;
}

function destroyWeb() {
  if (hls) {
    try { hls.destroy(); } catch (_) {}
    hls = null;
  }
  if (mpegtsPlayer) {
    try {
      mpegtsPlayer.pause();
      mpegtsPlayer.unload();
      mpegtsPlayer.detachMediaElement();
      mpegtsPlayer.destroy();
    } catch (_) {}
    mpegtsPlayer = null;
  }
  if (web?.root) {
    try { web.video?.pause(); } catch (_) {}
    web.root.remove();
  }
  web = null;
}

function toCssBox(box) {
  if (!box) return null;
  if (typeof box.width === 'number' && typeof box.left === 'number' && box.width > 0 && box.height > 0) {
    return {
      left: Math.max(0, Math.round(box.left)),
      top: Math.max(0, Math.round(box.top)),
      width: Math.round(box.width),
      height: Math.round(box.height),
    };
  }
  if (typeof box.w === 'number' && typeof box.h === 'number' && box.w > 0 && box.h > 0) {
    const dpr = window.devicePixelRatio || 1;
    return {
      left: Math.max(0, Math.round((box.x || 0) / dpr)),
      top: Math.max(0, Math.round((box.y || 0) / dpr)),
      width: Math.round(box.w / dpr),
      height: Math.round(box.h / dpr),
    };
  }
  return null;
}

async function ensureWebOverlay(title, targetLayout = null) {
  destroyWeb();
  const root = document.createElement('div');
  root.className = 'web-player';
  const cssBox = !fullscreen ? toCssBox(targetLayout) : null;

  if (cssBox) {
    root.style.position = 'fixed';
    root.style.left = cssBox.left + 'px';
    root.style.top = cssBox.top + 'px';
    root.style.right = 'auto';
    root.style.bottom = 'auto';
    root.style.width = cssBox.width + 'px';
    root.style.height = cssBox.height + 'px';
    root.style.overflow = 'hidden';
    root.style.zIndex = '15';
  } else {
    root.style.position = 'fixed';
    root.style.inset = '0';
    root.style.width = '100vw';
    root.style.height = '100vh';
    root.style.zIndex = '3000';
  }

  root.innerHTML = `
    <div class="web-player__bar${cssBox ? ' hidden' : ''}">
      <div class="web-player__title">${escapeHtml(title || '')}</div>
      <button class="btn btn--ghost btn--icon" data-web-close aria-label="Cerrar">✕</button>
    </div>
    <video class="web-player__video" playsinline webkit-playsinline controls autoplay></video>`;
  document.body.appendChild(root);
  const video = root.querySelector('video');
  root.querySelector('[data-web-close]')?.addEventListener('click', () => {
    stop();
  });
  web = { root, video };
  return web;
}

async function playWeb({ url, title, live, startPosition = 0, layout: targetLayout = null, forceProxy = false, triedAlt = false }) {
  const { video } = await ensureWebOverlay(title, targetLayout || layout);
  const Hls = window.Hls || await loadScript('vendor/hls.min.js', 'Hls').catch(() => null);

  const isHls = /\.m3u8(\?|$)/i.test(url);
  const isTs = /\.ts(\?|$)/i.test(url);
  const isSafari = /^((?!chrome|android).)*safari/i.test(navigator.userAgent || '');
  if (isHls && isSafari && video.canPlayType('application/vnd.apple.mpegurl')) {
    video.src = wrapWebProxyUrl(url, forceProxy);
  } else if (isHls && Hls?.isSupported?.()) {
    const BaseLoader = Hls.DefaultConfig.loader;
    class ProxyLoader extends BaseLoader {
      load(context, config, callbacks) {
        context.url = wrapWebProxyUrl(context.url, forceProxy);
        super.load(context, config, callbacks);
      }
    }
    hls = new Hls({
      loader: ProxyLoader,
      enableWorker: true,
      lowLatencyMode: true,
      backBufferLength: 30,
      maxBufferLength: 30,
      maxMaxBufferLength: 60,
      maxBufferSize: 60 * 1024 * 1024,
    });
    hls.loadSource(url);
    hls.attachMedia(video);
    hls.on(Hls.Events.ERROR, (_evt, data) => {
      if (!data?.fatal) return;
      Logger.warn('HLS', data.details || 'Error fatal');
      if (data.details === 'manifestParsingError' && !triedAlt) {
        const alt = alternateUrl(url);
        if (alt) {
          Logger.info('HLS', 'manifestParsingError -> probando formato alternativo (.ts)');
          playWeb({ url: alt, title, live, startPosition, layout: targetLayout, forceProxy, triedAlt: true }).catch(() => {});
          return;
        }
      }
      if (data.type === Hls.ErrorTypes.NETWORK_ERROR) {
        if (!forceProxy && !window.DesktopBridge) {
          Logger.info('HLS', 'Reintentando via proxy CORS/HTTPS...');
          playWeb({ url, title, live, startPosition, layout: targetLayout, forceProxy: true, triedAlt }).catch(() => {});
          return;
        }
        if (!triedAlt) {
          const alt = alternateUrl(url);
          if (alt) {
            Logger.info('HLS', 'Error de red -> probando formato alternativo (.ts)');
            playWeb({ url: alt, title, live, startPosition, layout: targetLayout, forceProxy, triedAlt: true }).catch(() => {});
            return;
          }
        }
        try { hls.startLoad(); return; } catch (_) {}
      }
      if (data.type === Hls.ErrorTypes.MEDIA_ERROR) {
        try { hls.recoverMediaError(); return; } catch (_) {}
        toast('Códec 1080p/4K (HEVC/AC-3) no soportado por el navegador. Ábrelo en VLC o en la APK Android.', 'warn', 4500);
        emit('error', { message: 'Códec incompatible con el navegador (usa VLC o la app Android)' });
        return;
      }
      emit('error', {
        message: 'No se pudo reproducir el canal (Web)',
        desktopFallbackPending: window.DesktopBridge?.isDesktop && desktopFallbackPending,
      });
    });
  } else if (isTs) {
    const mpegts = window.mpegts || await loadScript('vendor/mpegts.min.js', 'mpegts').catch(() => null);
    const streamUrl = wrapWebProxyUrl(url, forceProxy || location.protocol === 'https:');
    if (mpegts?.isSupported?.()) {
      mpegtsPlayer = mpegts.createPlayer(
        { type: 'mpegts', isLive: !!live, url: streamUrl },
        {
          enableWorker: true,
          enableStashBuffer: false,
          stashInitialSize: 128,
          liveBufferLatencyChasing: !!live,
          autoCleanupSourceBuffer: true,
        }
      );
      mpegtsPlayer.attachMediaElement(video);
      mpegtsPlayer.on(mpegts.Events.ERROR, () => {
        if (!triedAlt) {
          const alt = alternateUrl(url);
          if (alt) {
            playWeb({ url: alt, title, live, startPosition, layout: targetLayout, forceProxy, triedAlt: true }).catch(() => {});
            return;
          }
        }
        emit('error', {
          message: 'No se pudo reproducir el canal (TS)',
          desktopFallbackPending: window.DesktopBridge?.isDesktop && desktopFallbackPending,
        });
      });
      mpegtsPlayer.load();
      try { mpegtsPlayer.play(); } catch (_) {}
    } else if (video.canPlayType('application/vnd.apple.mpegurl')) {
      // Safari iOS (sin MSE): intentar equivalente .m3u8 nativo
      video.src = wrapWebProxyUrl(alternateUrl(url) || url, forceProxy);
    } else {
      video.src = streamUrl;
    }
  } else if (isHls && video.canPlayType('application/vnd.apple.mpegurl')) {
    video.src = wrapWebProxyUrl(url, forceProxy);
  } else {
    video.src = wrapWebProxyUrl(url, forceProxy);
  }

  if (startPosition > 5 && !live) {
    video.addEventListener('loadedmetadata', () => {
      try { video.currentTime = startPosition; } catch (_) {}
    }, { once: true });
  }
  try {
    await video.play();
    emit('state', { playing: true });
  } catch (_) {}
  video.addEventListener('error', () => emit('error', {
    message: 'No se pudo reproducir el contenido',
    desktopFallbackPending: window.DesktopBridge?.isDesktop && desktopFallbackPending,
  }));
}

export async function play(item, options = {}) {
  console.log('[EDU-IPTV][PLAYER] play() called', { live: options.live, title: options.title, engine: store.state.settings.engine });
  if (!item && !options.url) throw new Error('Contenido no valido');
  const url = options.url || item?.url;
  if (!url) throw new Error('URL no disponible');

  if (isStartingPlayback && !options.retry) {
    toast('Espera a que inicie la reproducción actual...', 'info', 1400);
    return current;
  }

  acquireStartLock();

  // Cerrar siempre cualquier reproducción previa antes de analizar o abrir la nueva
  await stop({ silent: true, keepLock: true });
  if (!options.retry) retriedFormat = false;

  const live = !!options.live;
  const title = options.title || item?.name || 'Reproduccion';
  const startPosition = Number(options.startPosition || 0);
  const engine = store.state.settings.engine || 'auto';
  console.log('[EDU-IPTV][PLAYER] play() parsed', { live, title, startPosition, engine, isDesktop: !!window.DesktopBridge });

  emit('analyzing', { item: item || null, url, title, live });
  if (window.DesktopBridge?.platform === 'darwin') {
    showMacLoading(
      live ? `Cargando canal · ${title}` : `Cargando video · ${title}`,
      'Verificando señal y conectando reproductor, por favor espera...',
      options.layout || null
    );
  }

  // 1. Si el usuario configuró explícitamente Reproductor Externo
  if (engine === 'external' && isNativeAvailable()) {
    current = {
      item: item || null,
      url,
      title,
      live,
      mode: 'external',
      startedAt: Date.now(),
    };
    if (item && live) store.setLastChannel(item);
    emit('start', { item: current.item, url, live, mode: 'external' });
    const ok = await openExternal({ url, title, live });
    if (!ok) {
      showExternalPlayerPrompt(url, title);
    }
    releaseStartLock();
    emit('ready', { mode: 'external' });
    return current;
  }

  // 2. Modo Automático: analizar dispositivo y tipo de contenido.
  //    - Dispositivos modernos: ExoPlayer nativo (SurfaceView + HW).
  //    - Dispositivos antiguos/limitados:
  //        * Contenedores pesados (.mkv/.avi/.flv/.wmv) -> VLC/MX si existe.
  //        * Resto -> intentar DENTRO de la APK primero (ExoPlayer con TextureView + SW),
  //          con fallback automático a HLS.js o reproductor externo si falla el códec.
  if (engine === 'auto' && isNativeAvailable()) {
    const hw = cachedHardware || (await evaluateHardware());
    if (hw?.isHardwareLimited && isHeavyContainer(url) && hw?.hasRecommendedExternalPlayer) {
      current = {
        item: item || null,
        url,
        title,
        live,
        mode: 'external',
        startedAt: Date.now(),
      };
      if (item && live) store.setLastChannel(item);
      emit('start', { item: current.item, url, live, mode: 'external' });
      await openExternal({ url, title, live });
      releaseStartLock();
      emit('ready', { mode: 'external' });
      return current;
    }
  }

  // 2.5) Desktop (Electron + mpv embebido / VLC fallback) — misma lógica en Windows y macOS:
  //      1) si hay mpv, reproducir PRIMERO con el reproductor interno;
  //      2) si no hay mpv pero hay VLC, intentar dentro de la app (web/HLS) y abrir VLC solo si falla.
  const dp = desktopPlayer();
  if (dp && engine !== 'web') {
    const info = await dp.getInfo().catch(() => null);
    console.log('[EDU-IPTV][PLAYER] desktop getInfo', { platform: window.DesktopBridge?.platform, hasMpv: !!info?.hasMpv, hasVlc: !!info?.hasVlc });
    if (info?.hasMpv) {
      bindDesktop();
      current = {
        item: item || null,
        url,
        title,
        live,
        mode: 'desktop',
        startedAt: Date.now(),
      };
      layout = options.layout || layout;
      emit('start', { item: current.item, url, live, mode: 'desktop' });
      try {
        const isMacLive = window.DesktopBridge?.platform === 'darwin' && !!live;
        if (layout) {
          if (isMacLive) {
            await dp.setLayout({
              x: Math.round(layout.x ?? layout.left ?? 0),
              y: Math.round(layout.y ?? layout.top ?? 0),
              w: Math.max(120, Math.round(layout.w ?? layout.width ?? 0)),
              h: Math.max(80, Math.round(layout.h ?? layout.height ?? 0)),
              fullscreen: !!fullscreen,
            });
          } else {
            const dpr = window.devicePixelRatio || 1;
            await dp.setLayout({
              x: Math.round((layout.x ?? layout.left ?? 0) / dpr),
              y: Math.round((layout.y ?? layout.top ?? 0) / dpr),
              w: Math.max(120, Math.round((layout.w ?? layout.width ?? 0) / dpr)),
              h: Math.max(80, Math.round((layout.h ?? layout.height ?? 0) / dpr)),
              fullscreen: !!fullscreen,
            });
          }
        } else {
          await dp.setLayout({ fullscreen: true });
        }
        await dp.setVisibility(true);
        if (isMacLive) {
          macLiveAutoFullscreenPending = true;
        }
        await dp.play({
          url,
          startPositionMs: Math.max(0, Math.round(startPosition * 1000)),
          layout: layout || null,
        });
        Logger.info('DesktopPlayer', `Reproduciendo en mpv: ${title} (${live ? 'Live' : 'VOD'})`);
        if (item && live) store.setLastChannel(item);
        startProgress(item, live);
        releaseStartLock();
        emit('ready', { mode: 'desktop' });
        return current;
      } catch (err) {
        Logger.warn('Player', 'mpv desktop fallo, usando web', err?.message || err);
        // Fallback interno->VLC también en macOS: si mpv no arrancó y hay VLC, abrir VLC tras la web.
        if (!info?.hasVlc) {
          hideMacLoading();
          emit('error', {
            message: DESKTOP_UNAVAILABLE_MESSAGE,
            url,
            desktopUnavailable: true,
          });
          return current;
        }
      }
    }
    if (info?.hasVlc) {
      bindDesktop();
      layout = options.layout || null;
      const cssBox = layout ? toCssBox(layout) : null;
      const vlcBox = cssBox
        ? { x: cssBox.left, y: cssBox.top, w: cssBox.width, h: cssBox.height, fullscreen: false }
        : null;

      // Automático (Windows y macOS por igual): intentar primero dentro de la app (columna 3)
      // y solo abrir VLC si falla o no decodifica. Se elimina el atajo macOS-LIVE→VLC directo.
      clearVlcFallback();
      const token = ++vlcFallbackToken;
      current = {
        item: item || null,
        url,
        title,
        live,
        mode: 'web',
        startedAt: Date.now(),
      };
      emit('start', { item: current.item, url, live, mode: 'web' });

      let switchedToVlc = false;
      const triggerVlc = async (reason) => {
        if (switchedToVlc || token !== vlcFallbackToken || !current || current.url !== url) return;
        switchedToVlc = true;
        clearVlcFallback();
        Logger.info('DesktopPlayer', `Interno no compatible (${reason}), abriendo VLC...`);
        destroyWeb();
        current.mode = 'desktop';
        showMacLoading(`Señal válida · ${title}`, 'Abriendo en VLC, por favor espera...', layout, 1800);
        const opened = await dp.openVlc(url, title, vlcBox, !!live).catch(() => false);
        if (opened) {
          emit('ready', { mode: 'desktop' });
          return;
        }
        hideMacLoading();
        emit('error', {
          message: DESKTOP_UNAVAILABLE_MESSAGE,
          url,
          desktopUnavailable: true,
        });
      };

      const onInternalReady = () => {
        if (token !== vlcFallbackToken) return;
        const t = web?.video?.currentTime || 0;
        if (t > 0.15 || (!web?.video?.paused && web?.video?.readyState >= 3)) {
          clearVlcFallback();
          hideMacLoading();
        }
      };

      const offErr = on('error', () => {
        triggerVlc('error de decodificación/red');
      });

      vlcFallbackTimer = setTimeout(() => {
        triggerVlc('timeout sin video');
      }, 6000);

      vlcFallbackCleanup = () => {
        offErr();
        web?.video?.removeEventListener('playing', onInternalReady);
        web?.video?.removeEventListener('timeupdate', onInternalReady);
      };

      desktopFallbackPending = true;
      await playWeb({ url, title, live, startPosition, layout });
      if (token === vlcFallbackToken && web?.video) {
        web.video.addEventListener('playing', onInternalReady);
        web.video.addEventListener('timeupdate', onInternalReady);
      }
      if (item && live) store.setLastChannel(item);
      startProgress(item, live);
      releaseStartLock();
      emit('ready', { mode: current.mode });
      return current;
    }
  }

  const useNative = engine !== 'web' && isNativeAvailable();

  current = {
    item: item || null,
    url,
    title,
    live,
    mode: useNative ? 'native' : 'web',
    startedAt: Date.now(),
  };
  layout = options.layout || layout;

  emit('start', { item: current.item, url, live, mode: current.mode });

  if (useNative) {
    const p = plugin();
    await bindNative();
    try {
      await p.play({
        url,
        title,
        startPositionMs: Math.max(0, Math.round(startPosition * 1000)),
        isLive: live,
        mimeType: guessMime(url),
        bufferSeconds: Number(store.state.settings.buffer) || 30,
      });
      if (layout) await p.setLayout(layout).catch(() => {});
      releaseStartLock();
      emit('ready', { mode: 'native' });
    } catch (err) {
      Logger.warn('Player', 'ExoPlayer fallo, usando web', err?.message || err);
      current.mode = 'web';
      await playWeb({ url, title, live, startPosition });
      releaseStartLock();
      emit('ready', { mode: 'web' });
    }
  } else {
    await playWeb({ url, title, live, startPosition });
    releaseStartLock();
    emit('ready', { mode: 'web' });
  }

  if (item && live) store.setLastChannel(item);
  startProgress(item, live);
  return current;
}

export async function stop({ silent = false, keepLock = false } = {}) {
  macLiveAutoFullscreenPending = false;
  hideMacLoading();
  clearVlcFallback();
  if (!keepLock) releaseStartLock();
  stopProgress();
  const was = current;
  current = null;
  if (fullscreen) {
    fullscreen = false;
    setNativeOrientation('unspecified');
  }
  if (!silent) emit('stop', { item: was?.item || null });
  try {
    const p = plugin();
    if (p) await p.stop();
  } catch (_) {}
  try {
    const dp = desktopPlayer();
    if (dp) await dp.stop();
  } catch (_) {}
  destroyWeb();
  layout = null;
}

export async function pause() {
  if (!current) return;
  if (current.mode === 'native') {
    try { await plugin()?.pause(); } catch (_) {}
  } else if (current.mode === 'desktop') {
    try { await desktopPlayer()?.pause(); } catch (_) {}
  } else {
    try { web?.video?.pause(); } catch (_) {}
  }
  emit('state', { playing: false });
}

export async function resume() {
  if (!current) return;
  if (current.mode === 'native') {
    try {
      const p = plugin();
      if (p?.resume) await p.resume();
    } catch (_) {}
  } else if (current.mode === 'desktop') {
    try { await desktopPlayer()?.resume(); } catch (_) {}
  } else {
    try { await web?.video?.play(); } catch (_) {}
  }
  emit('state', { playing: true });
}

export async function seek(seconds) {
  if (!current) return;
  const ms = Math.max(0, Math.round(seconds * 1000));
  if (current.mode === 'native') {
    try { await plugin()?.seek({ positionMs: ms }); } catch (_) {}
  } else if (current.mode === 'desktop') {
    try { await desktopPlayer()?.seek(ms); } catch (_) {}
  } else if (web?.video) {
    try { web.video.currentTime = seconds; } catch (_) {}
  }
}

export async function setVisibility(visible) {
  if (current?.mode === 'native') {
    try {
      await plugin()?.setVisibility({ visible: !!visible });
    } catch (_) {}
  } else if (current?.mode === 'desktop') {
    try { await desktopPlayer()?.setVisibility(!!visible); } catch (_) {}
  } else if (web?.root) {
    web.root.style.display = visible ? '' : 'none';
  }
}

export async function setLayout(rect) {
  if (!rect) {
    if (current?.mode === 'native') {
      try { await plugin()?.setVisibility({ visible: false }); } catch (_) {}
    } else if (current?.mode === 'desktop') {
      try { await desktopPlayer()?.setVisibility(false); } catch (_) {}
    } else if (web?.root && !fullscreen) {
      web.root.style.display = 'none';
    }
    return;
  }

  const left = rect.left ?? rect.x ?? 0;
  const top = rect.top ?? rect.y ?? 0;
  const width = rect.width ?? rect.w ?? 0;
  const height = rect.height ?? rect.h ?? 0;

  if (width <= 0 || height <= 0) {
    if (current?.mode === 'native') {
      try { await plugin()?.setVisibility({ visible: false }); } catch (_) {}
    } else if (current?.mode === 'desktop') {
      try { await desktopPlayer()?.setVisibility(false); } catch (_) {}
    } else if (web?.root && !fullscreen) {
      web.root.style.display = 'none';
    }
    return;
  }

  if (current?.mode === 'native') {
    const dpr = window.devicePixelRatio || 1;
    const px = {
      x: Math.max(0, Math.round(left * dpr)),
      y: Math.max(0, Math.round(top * dpr)),
      w: Math.max(1, Math.round(width * dpr)),
      h: Math.max(1, Math.round(height * dpr)),
    };
    layout = px;
    try {
      await plugin()?.setLayout(px);
      await plugin()?.setVisibility({ visible: true });
    } catch (_) {}
  } else if (current?.mode === 'desktop') {
    const isMacLive = window.DesktopBridge?.platform === 'darwin' && !!current.live;
    const desktopLayout = isMacLive
      ? {
          x: Math.round(left),
          y: Math.round(top),
          w: Math.max(120, Math.round(width)),
          h: Math.max(80, Math.round(height)),
          fullscreen: !!fullscreen,
        }
      : {
          x: Math.round(left),
          y: Math.round(top),
          w: Math.max(120, Math.round(width)),
          h: Math.max(80, Math.round(height)),
          fullscreen: !!fullscreen,
        };
    layout = desktopLayout;
    try {
      await desktopPlayer()?.setLayout(desktopLayout);
      await desktopPlayer()?.setVisibility(true);
    } catch (_) {}
  } else if (web?.root && !fullscreen) {
    web.root.style.display = '';
    web.root.style.position = 'fixed';
    web.root.style.left = Math.round(left) + 'px';
    web.root.style.top = Math.round(top) + 'px';
    web.root.style.right = 'auto';
    web.root.style.bottom = 'auto';
    web.root.style.width = Math.round(width) + 'px';
    web.root.style.height = Math.round(height) + 'px';
    web.root.style.overflow = 'hidden';
    web.root.style.zIndex = '15';
  }
}

export async function enterFullscreen() {
  fullscreen = true;
  setNativeOrientation('landscape');
  if (current?.mode === 'native') {
    try { await plugin()?.setLayout({ x: 0, y: 0, w: -1, h: -1, fullscreen: true }); } catch (_) {}
  } else if (current?.mode === 'desktop') {
    try { await desktopPlayer()?.setLayout({ fullscreen: true }); } catch (_) {}
  } else if (web?.root) {
    web.root.style.position = 'fixed';
    web.root.style.left = '0px';
    web.root.style.top = '0px';
    web.root.style.right = '0px';
    web.root.style.bottom = '0px';
    web.root.style.width = '100vw';
    web.root.style.height = '100vh';
    web.root.style.zIndex = '3000';
    web.root.querySelector('.web-player__bar')?.classList.remove('hidden');
  }
  emit('fullscreen', { fullscreen: true });
}

export async function exitFullscreen() {
  fullscreen = false;
  setNativeOrientation('unspecified');
  if (current?.mode === 'native' && layout) {
    try { await plugin()?.setLayout(layout); } catch (_) {}
  } else if (current?.mode === 'desktop' && layout) {
    const isMacLive = window.DesktopBridge?.platform === 'darwin' && !!current.live;
    if (isMacLive) {
      try {
        await desktopPlayer()?.setLayout({
          x: Math.round(layout.x),
          y: Math.round(layout.y),
          w: Math.round(layout.w),
          h: Math.round(layout.h),
          fullscreen: false,
        });
      } catch (_) {}
    } else {
      const dpr = window.devicePixelRatio || 1;
      try {
        await desktopPlayer()?.setLayout({
          x: Math.round(layout.x / dpr),
          y: Math.round(layout.y / dpr),
          w: Math.round(layout.w / dpr),
          h: Math.round(layout.h / dpr),
          fullscreen: false,
        });
      } catch (_) {}
    }
  } else if (web?.root && layout) {
    const dpr = window.devicePixelRatio || 1;
    web.root.style.position = 'fixed';
    web.root.style.left = Math.round(layout.x / dpr) + 'px';
    web.root.style.top = Math.round(layout.y / dpr) + 'px';
    web.root.style.width = Math.round(layout.w / dpr) + 'px';
    web.root.style.height = Math.round(layout.h / dpr) + 'px';
    web.root.style.zIndex = '50';
    web.root.querySelector('.web-player__bar')?.classList.add('hidden');
  }
  emit('fullscreen', { fullscreen: false });
}

export function isFullscreen() {
  return fullscreen;
}

export function getCurrent() {
  return current;
}

export function getVideo() {
  return web?.video || null;
}

export function getLastSaved() {
  return lastSaved;
}

let cachedHardware = null;

export async function evaluateHardware(force = false) {
  if (cachedHardware && !force) return cachedHardware;
  const p = plugin();
  if (!p || typeof p.evaluateHardware !== 'function') {
    return {
      isHardwareLimited: false,
      recommendedEngine: 'native',
      installedPlayers: [],
      hasExternalPlayer: false,
    };
  }
  try {
    cachedHardware = await p.evaluateHardware();
    Logger.info('Player', 'Hardware evaluado: ' + JSON.stringify(cachedHardware));
    return cachedHardware;
  } catch (err) {
    Logger.warn('Player', 'Error evaluando hardware', err?.message || err);
    return {
      isHardwareLimited: false,
      recommendedEngine: 'native',
      installedPlayers: [],
      hasExternalPlayer: false,
    };
  }
}

export async function getInstalledPlayers() {
  const p = plugin();
  if (!p || typeof p.getInstalledVideoPlayers !== 'function') return [];
  try {
    const res = await p.getInstalledVideoPlayers();
    return res?.players || [];
  } catch (_) {
    return [];
  }
}

export async function openExternal(itemOrOptions = {}) {
  const p = plugin();
  if (!p) {
    Logger.warn('Player', 'Reproductor externo solo disponible en Android');
    return false;
  }

  let url = '';
  let title = 'Transmisión';
  if (typeof itemOrOptions === 'string') {
    url = itemOrOptions;
  } else if (itemOrOptions && typeof itemOrOptions === 'object') {
    url = itemOrOptions.url || itemOrOptions.item?.url || current?.url || '';
    title = itemOrOptions.title || itemOrOptions.name || itemOrOptions.item?.name || current?.title || 'Transmisión';
  }

  if (!url) {
    Logger.warn('Player', 'openExternal: URL no disponible');
    return false;
  }

  const targetPackage = store.state.settings.externalPlayer || 'auto';
  const forceChooser = targetPackage === 'chooser';

  try {
    const res = await p.openExternalPlayer({
      url,
      title,
      packageName: targetPackage,
      forceChooser,
    });
    Logger.info('Player', 'Reproductor externo lanzado correctamente', res);
    toast('↗ Abriendo en reproductor externo...', 'info', 2000);
    return true;
  } catch (err) {
    Logger.error('Player', 'Error lanzando reproductor externo', err?.message || err);
    return false;
  }
}

export async function showExternalPlayerPrompt(url, title) {
  const p = plugin();
  const hw = await evaluateHardware();
  const hasPlayer = hw?.hasRecommendedExternalPlayer || false;

  const confirmed = await confirmDialog({
    title: 'Reproductor de Video',
    message: hasPlayer
      ? `El hardware de este dispositivo no soporta la decodificación interna de este formato. ¿Deseas abrir "${title || 'la transmisión'}" en el Reproductor Externo (VLC)?`
      : `El hardware de este dispositivo no cuenta con aceleración de video para este formato. Se recomienda instalar VLC for Android para reproducción fluida por software. ¿Deseas instalar VLC o abrir con otra app?`,
    okLabel: hasPlayer ? 'Abrir en VLC' : 'Instalar VLC',
    cancelLabel: 'Cancelar',
  });

  if (confirmed) {
    if (hasPlayer) {
      await openExternal({ url, title });
    } else {
      window.__eduPendingVlcCheck = true;
      window.__eduPendingVlcPlay = { url, title };
      try {
        await p?.openPlayStore({ packageName: 'org.videolan.vlc' });
      } catch (_) {
        window.open('https://play.google.com/store/apps/details?id=org.videolan.vlc', '_blank');
      }
    }
  }
}

export const Player = {
  play,
  stop,
  pause,
  resume,
  seek,
  setVisibility,
  setLayout,
  enterFullscreen,
  exitFullscreen,
  isFullscreen,
  getCurrent,
  getVideo,
  getLastSaved,
  on,
  isNativeAvailable,
  evaluateHardware,
  getInstalledPlayers,
  openExternal,
  showExternalPlayerPrompt,
  pauseForExternal: pause,
};

// El shell nativo llama a window.Player.pauseForExternal() al pasar a segundo plano.
try { window.Player = Player; } catch (_) {}

export default Player;
