/* Entrada principal. UI sin innerHTML con datos externos. */
(function () {
  'use strict';

  const { el } = Util;
  let activePlayerControls = null;
  let vodLoadCancel = null;
  let catalogModalClose = null;
  let catalogModalSeq = 0;
  let remoteQrClose = null;
  let sourceDialogClose = null;
  let confirmModalClose = null;
  let catalogSearchClose = null;
  let restartOnRelaunch = false;
  let connectionTestCancel = null;
  const liveCollator = new Intl.Collator(undefined, { sensitivity: 'base', numeric: true, ignorePunctuation: true });
  let liveExpandPromptTimer = null;
  let liveExpandPromptVideo = null;
  let liveExpandPromptHandlers = null;
  let liveExpandPromptToken = 0;
  const catalogInflight = Object.create(null);
  const autoRefresh = {
    active: false,
    sourceId: null,
    kinds: {},
    startedAt: 0,
    finishedAt: 0,
    hadError: false,
    errorKinds: [],
    hideTimer: null
  };

  function hostLabel(server) {
    const raw = String(server || '').trim();
    if (!raw) return '';
    try {
      return new URL(/^https?:\/\//i.test(raw) ? raw : 'http://' + raw).host;
    } catch (_) {
      return raw.replace(/^https?:\/\//i, '').replace(/\/+$/, '');
    }
  }

  function sourceDisplayName(source) {
    const name = String(source.name || '').trim();
    const host = hostLabel(source.server || source.url);
    if (!name || (host && name.toLowerCase().indexOf(host.toLowerCase()) >= 0) ||
        /https?:\/\/|^[\w-]+(?:\.[\w-]+)+(?::\d+)?(?:\/.*)?$/i.test(name)) {
      return I18n.t(source.type === 'xtream' ? 'xtream_tab' : 'm3u_tab');
    }
    return name;
  }

  function isAutoRefreshEnabled() {
    return Store.getSettings().autoRefreshCatalog !== false;
  }

  const CATALOG_KINDS = [
    { kind: 'live', title: 'catalog_live_title', noun: 'live_channels', action: 'load_live', reload: 'reload_live' },
    { kind: 'vod', title: 'catalog_movies_title', noun: 'movies_count', action: 'load_movies', reload: 'reload_movies' },
    { kind: 'series', title: 'catalog_series_title', noun: 'series_count', action: 'load_series', reload: 'reload_series' }
  ];

  function catalogMeta(kind) {
    return CATALOG_KINDS.find(meta => meta.kind === kind) || CATALOG_KINDS[0];
  }

  // Construye una lista ordenada con las URLs que ya entrega el catálogo.
  // No se fabrican extensiones ni rutas alternativas. El reproductor decide
  // después si necesita su relay de transporte para una URL concreta.
  function addPlaybackCandidate(list, value) {
    const url = String(value || '').trim();
    if (!/^https?:\/\//i.test(url)) return;
    if (list.indexOf(url) < 0) list.push(url);
  }

  function getPlaybackCandidates(kind, item, cfg) {
    const list = [];
    if (!item) return list;

    // direct_source representa el enlace que el proveedor entregó para ese
    // elemento. Se prueba primero y luego la URL normal del catálogo.
    addPlaybackCandidate(list, item.direct_source);
    if (cfg && cfg.type === 'xtream' && !sourceNeedsConnection(cfg) && item.stream_id != null) {
      if (kind === 'live') {
        addPlaybackCandidate(list, Xtream.liveUrl(cfg, item.stream_id, cfg.output || 'm3u8'));
      } else if (kind === 'vod') {
        addPlaybackCandidate(list, Xtream.vodUrl(cfg, item.stream_id, item.container_extension || 'mp4'));
      }
    }
    addPlaybackCandidate(list, item.url);
    return list;
  }

  function playPlaybackCandidates(candidates, title, key, options) {
    const list = Array.isArray(candidates) ? candidates.filter(function (url, index, all) {
      return /^https?:\/\//i.test(String(url || '').trim()) && all.indexOf(url) === index;
    }) : [];
    if (!list.length) return { ok: false };
    if (Player && typeof Player.playCandidates === 'function') {
      return Player.playCandidates(list, title || '', key || '', options || {});
    }
    return Player.play(list[0], title || '', key || '');
  }

  // ============ ACTUALIZACIÓN EN SEGUNDO PLANO AL INICIAR ============
  function autoRefreshStatusInfo() {
    const kinds = Object.keys(autoRefresh.kinds || {});
    if (!kinds.length) return { show: false, text: '', cls: '' };
    const parts = [];
    CATALOG_KINDS.forEach(function (meta) {
      const st = autoRefresh.kinds[meta.kind];
      if (!st) return;
      if (st.status === 'loading') parts.push(I18n.t(meta.title) + ': ' + (st.message || I18n.t('loading')));
      else if (st.status === 'done') parts.push(I18n.t(meta.title) + ': ' + st.count + ' ✓');
      else parts.push(I18n.t(meta.title) + ': error');
    });
    if (autoRefresh.active) {
      return { show: true, text: 'Actualizando catálogo — ' + parts.join(' · '), cls: 'is-loading' };
    }
    if (autoRefresh.hadError) {
      return {
        show: true,
        text: 'Actualización incompleta (las secciones con error conservan su catálogo anterior) — ' + parts.join(' · '),
        cls: 'is-error'
      };
    }
    if (autoRefresh.finishedAt) {
      return { show: true, text: 'Catálogo actualizado — ' + parts.join(' · '), cls: 'is-ready' };
    }
    return { show: false, text: '', cls: '' };
  }

  function ensureAutoRefreshStrip() {
    let strip = document.getElementById('catalog-refresh-strip');
    if (!strip) {
      strip = el('div', 'catalog-refresh-strip');
      strip.id = 'catalog-refresh-strip';
      strip.setAttribute('role', 'status');
      strip.setAttribute('aria-live', 'polite');
      strip.style.display = 'none';
      document.body.appendChild(strip);
    }
    return strip;
  }

  function updateAutoRefreshUI() {
    const strip = ensureAutoRefreshStrip();
    const info = autoRefreshStatusInfo();
    if (!info.show) {
      strip.style.display = 'none';
      strip.textContent = '';
      strip.className = 'catalog-refresh-strip';
      return;
    }
    strip.style.display = '';
    strip.className = 'catalog-refresh-strip ' + info.cls;
    strip.textContent = info.text;
  }

  function finishBackgroundCatalogRefresh(cfg) {
    const done = CATALOG_KINDS.every(function (meta) {
      const st = autoRefresh.kinds[meta.kind];
      return st && st.status !== 'loading';
    });
    if (!done) return;
    autoRefresh.active = false;
    autoRefresh.finishedAt = Date.now();
    updateAutoRefreshUI();
    if (!document.getElementById('catalog-loading-modal')) {
      refreshCatalogScreenIfSafe();
    }
    if (autoRefresh.hadError) {
      toast(I18n.t('catalog_partial_refresh'), 'error');
    } else {
      toast('Catálogo actualizado.', 'success');
    }
    if (autoRefresh.hideTimer) clearTimeout(autoRefresh.hideTimer);
    autoRefresh.hideTimer = setTimeout(function () {
      autoRefresh.hideTimer = null;
      if (autoRefresh.active) return;
      autoRefresh.finishedAt = 0;
      autoRefresh.hadError = false;
      autoRefresh.errorKinds = [];
      autoRefresh.kinds = {};
      updateAutoRefreshUI();
    }, 8000);
  }

  // Cancela el estado visual del refresco automático al cambiar de lista.
  // Las descargas en curso del catálogo anterior pueden terminar y guardarse
  // en su propia fuente sin afectar a la lista activa.
  function resetAutoRefreshForSwitch() {
    if (autoRefresh.hideTimer) {
      clearTimeout(autoRefresh.hideTimer);
      autoRefresh.hideTimer = null;
    }
    autoRefresh.active = false;
    autoRefresh.sourceId = null;
    autoRefresh.finishedAt = 0;
    autoRefresh.hadError = false;
    autoRefresh.errorKinds = [];
    autoRefresh.kinds = {};
    updateAutoRefreshUI();
  }

  function sourceNeedsConnection(src) {
    return src.type === 'xtream' ? !(src.server && src.username && src.password) : !src.url;
  }

  function reconnectSource(src, replace) {
    Router[replace ? 'replace' : 'go']('login', { sourceMode: src.type, reconnectId: src.id });
  }

  async function switchToSource(id, options) {
    const source = Store.getSourceById(id);
    if (source && sourceNeedsConnection(source)) {
      reconnectSource(source, false);
      return false;
    }
    const src = Store.activateSource(id);
    if (!src) return false;
    resetAutoRefreshForSwitch();
    Store.resetCatalogs();
    if (!await Store.loadSourceCatalogs(src.id)) return false;
    const hasAny = CATALOG_KINDS.some(function (meta) { return Store.hasCatalog(meta.kind); });
    if (!options || options.navigate !== false) Router.replace('home');
    if (src.type === 'xtream' && !hasAny && (!options || options.openModalIfEmpty !== false)) {
      openCatalogLoadingModal();
    }
    if (src.type === 'm3u' && !hasAny && (!options || options.openModalIfEmpty !== false)) refreshCatalog();
    return true;
  }

  // Lanza las 3 secciones en segundo plano sin bloquear la interfaz ni abrir el modal.
  function startBackgroundCatalogRefresh(cfg) {
    if (!cfg || cfg.type !== 'xtream' || !cfg.id || sourceNeedsConnection(cfg)) return false;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return false;
    if (autoRefresh.active && autoRefresh.sourceId === cfg.id) return false;
    if (autoRefresh.hideTimer) {
      clearTimeout(autoRefresh.hideTimer);
      autoRefresh.hideTimer = null;
    }
    autoRefresh.active = true;
    autoRefresh.sourceId = cfg.id;
    autoRefresh.startedAt = Date.now();
    autoRefresh.finishedAt = 0;
    autoRefresh.hadError = false;
    autoRefresh.errorKinds = [];
    autoRefresh.kinds = {};
    CATALOG_KINDS.forEach(function (meta) {
      const kind = meta.kind;
      const st = { status: 'loading', message: I18n.t('catalog_queued'), count: null };
      autoRefresh.kinds[kind] = st;
      const job = startCatalogJob(cfg, kind);
      st.message = job.progress || st.message;
      const listenerId = 'auto-refresh-' + kind;
      job.listeners[listenerId] = function (message) {
        if (autoRefresh.sourceId !== cfg.id) return;
        st.message = message;
        updateAutoRefreshUI();
      };
      job.promise.then(function (result) {
        delete job.listeners[listenerId];
        if (autoRefresh.sourceId !== cfg.id) return;
        st.status = 'done';
        st.count = result && result.count != null ? result.count : 0;
        st.message = '';
        updateAutoRefreshUI();
        finishBackgroundCatalogRefresh(cfg);
      }, function (error) {
        delete job.listeners[listenerId];
        if (autoRefresh.sourceId !== cfg.id) return;
        st.status = 'error';
        st.message = (error && error.message) || I18n.t('catalog_refresh_failed');
        autoRefresh.hadError = true;
        autoRefresh.errorKinds.push(I18n.t(meta.title));
        updateAutoRefreshUI();
        finishBackgroundCatalogRefresh(cfg);
      });
    });
    updateAutoRefreshUI();
    return true;
  }

  async function loadCachedSourceIntoMemory(sourceId) {
    Store.resetCatalogs();
    if (!await Store.loadSourceCatalogs(sourceId)) return false;
    return CATALOG_KINDS.some(function (meta) { return Store.hasCatalog(meta.kind); });
  }

  // ============ MODAL DE CARGA/BUFFER (CON ONPLAY) ============
  function showLoadModal(root, title, kind, onPlay) {
    // Si se proporciona onPlay, reproducir automáticamente y no mostrar modal de buffer
    if (onPlay) {
      // Simular "CARGANDO CONTENIDO..." por un momento y luego reproducir
      setTimeout(() => {
        onPlay();
      }, 500);
      return null;
    }

    const modal = el('div', 'load-modal');
    modal.innerHTML =
      '<div class="load-modal-backdrop"></div>' +
      '<div class="load-modal-content">' +
        '<div class="load-modal-header">' +
          '<h2>' + (title || I18n.t('loading')) + '</h2>' +
          '<button class="load-modal-close focusable" aria-label="' + Util.escapeHtml(I18n.t('close')) + '">✕</button>' +
        '</div>' +
        '<div class="load-modal-body">' +
          '<div class="load-spinner"></div>' +
          '<p>' + I18n.t(kind === 'live' ? 'buffering' : 'loading_content') + '</p>' +
        '</div>' +
        '<div class="load-modal-footer">' +
          '<button class="btn primary load-replay focusable">' + I18n.t(kind === 'live' ? 'play_live_action' : 'play_action') + '</button>' +
        '</div>' +
      '</div>';

    const rootEl = document.getElementById('app') || root;
    rootEl.appendChild(modal);

    // Eventos
    const closeBtn = modal.querySelector('.load-modal-close');
    const replayBtn = modal.querySelector('.load-replay');

    function hideModal() {
      modal.style.display = 'none';
      rootEl.removeChild(modal);
    }

    closeBtn.addEventListener('click', (e) => {
      e.preventDefault();
      hideModal();
    });

    replayBtn.addEventListener('click', (e) => {
      e.preventDefault();
      hideModal();
      // Ejecutar callback de reproducción automática si existe
      if (window.loadModalCallback) {
        window.loadModalCallback();
        window.loadModalCallback = null;
      }
    });

    // Cerrar si se hace clic fuera del contenido
    modal.addEventListener('click', (e) => {
      if (e.target === modal) {
        hideModal();
      }
    });

    return modal;
  }

  // ============ ENTRADA PRINCIPAL ============

  function revealPlayerControls() {
    if (activePlayerControls && activePlayerControls.show) activePlayerControls.show();
  }

  function setPlayerExpanded(box, expanded) {
    if (!box) return false;
    const on = !!expanded;
    box.classList.toggle('is-expanded', on);
    document.body.classList.toggle('player-expanded', on);
    const nav = document.querySelector('.nav');
    if (nav) nav.style.display = on ? 'none' : '';
    const ctrl = box._playerControls;
    if (ctrl && ctrl.updateFullscreenIcon) ctrl.updateFullscreenIcon(on);
    return on;
  }

  function detachLiveExpandPromptListeners() {
    if (!liveExpandPromptVideo || !liveExpandPromptHandlers) return;
    liveExpandPromptVideo.removeEventListener('playing', liveExpandPromptHandlers.playing);
    liveExpandPromptVideo.removeEventListener('pause', liveExpandPromptHandlers.cancel);
    liveExpandPromptVideo.removeEventListener('ended', liveExpandPromptHandlers.cancel);
    liveExpandPromptVideo.removeEventListener('error', liveExpandPromptHandlers.error);
    liveExpandPromptVideo = null;
    liveExpandPromptHandlers = null;
  }

  function cancelLiveExpandPrompt(closeDialog) {
    liveExpandPromptToken += 1;
    if (liveExpandPromptTimer) {
      clearTimeout(liveExpandPromptTimer);
      liveExpandPromptTimer = null;
    }
    detachLiveExpandPromptListeners();
    if (closeDialog) {
      const dialog = document.getElementById('app-confirm-modal');
      if (dialog && dialog.getAttribute('data-kind') === 'live-expand' && confirmModalClose) {
        confirmModalClose(false);
      }
    }
  }

  function armLiveExpandPrompt(box, video, returnFocus) {
    cancelLiveExpandPrompt(false);
    if (!box || !video || box.classList.contains('is-expanded')) return;
    const token = liveExpandPromptToken;
    const handlers = {};
    handlers.cancel = function () { cancelLiveExpandPrompt(false); };
    handlers.started = false;
    handlers.error = function () { if (handlers.started) handlers.cancel(); };
    handlers.playing = function () {
      if (token !== liveExpandPromptToken || !document.body.contains(box)) return;
      handlers.started = true;
      video.removeEventListener('playing', handlers.playing);
      video.addEventListener('pause', handlers.cancel);
      video.addEventListener('ended', handlers.cancel);
      liveExpandPromptTimer = setTimeout(function () {
        liveExpandPromptTimer = null;
        if (token !== liveExpandPromptToken || !document.body.contains(box) || box.classList.contains('is-expanded') || video.paused || video.ended) return;
        detachLiveExpandPromptListeners();
        const focusTarget = returnFocus && document.body.contains(returnFocus)
          ? returnFocus
          : (document.querySelector('.channel-item.active') || document.querySelector('.channel-item.focused'));
        openConfirmModal({
          kind: 'live-expand',
          title: I18n.t('live_expand_title'),
          message: I18n.t('live_expand_message'),
          cancelLabel: I18n.t('no'),
          confirmLabel: I18n.t('yes'),
          focusConfirm: true,
          returnFocus: focusTarget,
          onConfirm: function () {
            if (document.body.contains(box)) setPlayerExpanded(box, true);
          }
        });
      }, 5000);
    };
    liveExpandPromptVideo = video;
    liveExpandPromptHandlers = handlers;
    video.addEventListener('playing', handlers.playing);
    video.addEventListener('error', handlers.error);
  }

  function exitPlayerFullscreen() {
    const box = document.querySelector('.player-box.is-expanded');
    if (box) setPlayerExpanded(box, false);
    if (Player && Player.exitFullscreen) Player.exitFullscreen();
    const nav = document.querySelector('.nav');
    if (nav) nav.style.display = '';
  }

  function cancelVodLoading(goBack) {
    if (vodLoadCancel) vodLoadCancel(!!goBack);
  }

  function showVodLoadingModal(params, hooks) {
    hooks = hooks || {};
    cancelVodLoading(false);
    const host = document.getElementById('modal-root') || document.body;
    const overlay = el('div', 'vod-load-modal');
    overlay.id = 'vod-loading-modal';
    const card = el('div', 'vod-load-card');
    card.appendChild(el('h2', null, I18n.t('Cargando contenido')));
    if (params.title) card.appendChild(el('div', 'vod-load-title', params.title));
    const status = el('div', 'vod-load-status');
    status.setAttribute('role', 'status');
    card.appendChild(status);
    const bar = el('div', 'vod-load-bar');
    bar.setAttribute('role', 'progressbar');
    bar.setAttribute('aria-label', I18n.t('loading_content'));
    bar.appendChild(el('div', 'vod-load-fill'));
    card.appendChild(bar);
    const actions = el('div', 'vod-load-actions');
    const retry = el('button', 'btn focusable', I18n.t('retry'));
    const cancel = el('button', 'btn focusable', I18n.t('cancel'));
    actions.append(retry, cancel);
    card.appendChild(actions);
    overlay.appendChild(card);
    host.appendChild(overlay);
    document.body.classList.add('vod-loading-active');
    const candidates = params.candidates || [params.url];
    const timeout = Math.max(15000, Number(Store.getSettings().httpTimeout) || 25000,
      12000 * candidates.length + 3000);
    let watch = null;
    let attempt = 0;
    let manual = 0;
    const autoLimit = 3;
    const manualLimit = 3;

    function stopWatching() {
      clearInterval(watch);
      watch = null;
    }

    function close(goBack) {
      if (vodLoadCancel !== close) return;
      vodLoadCancel = null;
      stopWatching();
      overlay.remove();
      document.body.classList.remove('vod-loading-active');
      Focus.clear();
      if (goBack) {
        if (hooks.cancel) hooks.cancel();
        else Router.back();
      }
      else setTimeout(() => {
        const box = document.querySelector('#app .vod-player-box.is-expanded');
        if (box && box._playerControls) box._playerControls.show();
        const play = box && box.querySelector('.osd-controls .osd-btn.primary');
        if (play) Focus.setFocus(play);
        else Focus.initial();
      }, 30);
    }

    function startAttempt() {
      stopWatching();
      attempt++;
      const startedAt = Date.now();
      overlay.style.display = attempt === 1 ? 'none' : '';
      retry.style.display = 'none';
      bar.style.display = '';
      status.textContent = attempt === 1 ? I18n.t('loading_content') :
        I18n.t('vod_loading_attempt').replace('{number}', attempt - 1);
      status.classList.remove('is-error');
      if (attempt > 1) Focus.setFocus(cancel);
      EduDiagnostics.record('vod.loading_start', { attempt, timeout });
      watch = setInterval(() => {
        const video = document.querySelector('#app .player-box video');
        const elapsed = Date.now() - startedAt;
        if (!video || Router.current !== 'player') return close(false);
        if (Player.hasPlaybackFailed() || elapsed >= timeout) {
          stopWatching();
          EduDiagnostics.record('vod.loading_failed', { attempt, elapsed });
          if (attempt < autoLimit) {
            replay();
            return;
          }
          Player.stop();
          status.classList.add('is-error');
          status.textContent = I18n.t('vod_unavailable');
          bar.style.display = 'none';
          if (manual < manualLimit) {
            retry.textContent = I18n.t('vod_manual_retry').replace('{number}', manual + 1).replace('{total}', manualLimit);
            retry.style.display = '';
            Focus.setFocus(retry);
          } else if (hooks.exhausted) {
            close(false);
            hooks.exhausted();
          } else {
            Focus.setFocus(cancel);
          }
          return;
        }
        if (!video.paused && video.readyState >= 2 && video.currentTime > 0) {
          setPlayerExpanded(video.parentNode, true);
          EduDiagnostics.record('vod.loading_ready', { attempt, elapsed });
          close(false);
          if (hooks.ready) hooks.ready();
        }
      }, 150);
    }

    function replay() {
      const box = document.querySelector('#app .vod-player-box');
      if (box) setPlayerExpanded(box, true);
      playPlaybackCandidates(candidates, params.title, params.key, params);
      startAttempt();
    }

    vodLoadCancel = close;
    cancel.addEventListener('click', () => close(true));
    retry.addEventListener('click', () => {
      if (watch !== null || attempt < autoLimit || manual >= manualLimit) return;
      manual++;
      replay();
    });
    startAttempt();
  }

  function checkVodAvailability(candidates) {
    const unavailable = new Set();
    if (typeof AbortController !== 'function') return { unavailable, done: Promise.resolve(), cancel() {} };
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 4000);
    const done = (async function () {
      for (const url of candidates.slice(0, 3)) {
        if (controller.signal.aborted) break;
        try {
          const response = await fetch(url, {
            headers: { Range: 'bytes=0-1023' },
            credentials: 'omit',
            cache: 'no-store',
            signal: controller.signal
          });
          const type = response.headers.get('Content-Type') || '';
          let looksLikeErrorPage = false;
          if (response.ok && response.body && response.body.getReader) {
            const reader = response.body.getReader();
            try {
              const part = await reader.read();
              if (part.value && typeof TextDecoder === 'function') {
                const head = new TextDecoder().decode(part.value.subarray(0, 256));
                looksLikeErrorPage = /^\s*(?:<!doctype\s+html\b|<html\b|<head\b|<body\b)/i.test(head);
              }
            } finally {
              reader.cancel().catch(() => {});
            }
          } else if (response.body && response.body.cancel) {
            response.body.cancel().catch(() => {});
          }
          if (response.status === 404 || response.status === 410 ||
              looksLikeErrorPage || (response.ok && /^(text\/html|application\/json)\b/i.test(type))) {
            unavailable.add(url);
          } else {
            // Other results, including CORS, leave the normal player fallback available.
            break;
          }
        } catch (_) { break; }
      }
    })().then(() => clearTimeout(timer));
    return { unavailable, done, cancel() { clearTimeout(timer); controller.abort(); } };
  }

  function openPlayer(params) {
    if (!params) return;
    const key = String(params.key || '');
    const kind = key.split(':')[0];
    const item = (kind === 'live' || kind === 'vod')
      ? (Store.getCatalog(kind) || []).find(entry => kind + ':' + (entry.stream_id || entry.url) === key)
      : null;
    withParentalAccess(item, key, () => chooseVodResume(params, openAuthorizedPlayer));
  }

  function chooseVodResume(params, start) {
    const key = String(params.key || '');
    const progress = key && !/^live:/i.test(key) ? Store.getProgress(key) : null;
    if (!progress || !(progress.pos > 0 && progress.pos < progress.dur - 1)) return start(params);
    openConfirmModal({
      kind: 'vod-resume',
      title: I18n.t('vod_resume_title'),
      confirmLabel: I18n.t('continue_watching'),
      cancelLabel: I18n.t('vod_start_over'),
      focusConfirm: true,
      returnFocus: document.querySelector('.focused'),
      onConfirm: () => start(Object.assign({}, params, { resumePosition: progress.pos })),
      onAlternate: () => start(Object.assign({}, params, { resumePosition: 0 }))
    });
  }

  function openAuthorizedPlayer(params) {
    if (/^live:/i.test(String(params.key || ''))) {
      Router.go('player', params);
      return;
    }
    if (!Util.isValidHttpUrl(String(params.url || '').trim())) {
      toast('La URL del contenido no es válida.', 'error');
      return;
    }
    // En webOS el audio del <video> solo se habilita si play() ocurre dentro
    // del gesto del usuario. Abrimos el reproductor de inmediato y dejamos el
    // modal de carga como overlay de validación (antes se abría tras el modal
    // asíncrono, perdiendo el gesto y quedando el VOD sin sonido).
    Router.go('player', params);
    showVodLoadingModal(params);
  }

  function vodCategory(item) {
    const categories = Store.getCategories('vod') || [];
    const category = categories.find(entry => String(entry.category_id) === String(item.category_id));
    return item.category_name || (category && category.category_name) || I18n.t('vod_category_unknown');
  }

  function showMovieDetail(item, resumeKey) {
    const key = 'vod:' + (item.stream_id || item.url);
    withParentalAccess(item, key, () => {
      if (Router.current === 'vod' && Router.params && Router.params.categoryId == null) {
        Router.params.categoryId = item.category_id || null;
      }
      Router.go('detail', { kind: 'vod', item, resumeKey, fromUnfinished: inUnfinishedCategory('vod') });
    });
  }

  function openVodSelection(item, resumeKey, unavailable, audioLanguage) {
    const source = Store.getActiveSource();
    const options = [];
    const primaryUrls = new Set();
    const keys = new Set();
    const matches = resumeKey ? [] : VodDiscovery.sameTitle(item, visibleCatalog('vod'));
    [item].concat(matches).forEach(entry => {
      const key = 'vod:' + (entry.stream_id || entry.url);
      const candidates = getPlaybackCandidates('vod', entry, source)
        .filter(url => !unavailable || !unavailable.has(url));
      if (!candidates.length || keys.has(key) || primaryUrls.has(candidates[0])) return;
      keys.add(key);
      primaryUrls.add(candidates[0]);
      options.push({ item: entry, url: candidates[0], candidates, title: entry.name, key: resumeKey || key, audioLanguage });
    });
    if (!options.length) return toast(I18n.t('vod_unavailable'), 'error');
    if (options.length === 1) return openPlayer(options[0]);

    if (sourceDialogClose) sourceDialogClose();
    const host = document.getElementById('modal-root');
    const returnFocus = document.querySelector('#app .focused');
    const overlay = el('div', 'catalog-search-overlay');
    overlay.id = 'source-dialog-modal';
    const dialog = el('section', 'catalog-search-dialog');
    dialog.setAttribute('role', 'dialog');
    dialog.setAttribute('aria-modal', 'true');
    dialog.setAttribute('aria-label', I18n.t('vod_versions'));
    dialog.appendChild(el('h2', null, item.name || I18n.t('movies')));
    dialog.appendChild(el('p', 'catalog-load-sub', I18n.t('vod_versions')));
    const status = el('p', 'catalog-load-sub');
    status.setAttribute('role', 'status');
    dialog.appendChild(status);
    const list = el('div', 'catalog-search-results');
    const buttons = [];
    const failed = new Set();
    let attempt = null;

    function clearAttempt() {
      if (!attempt) return null;
      const previous = attempt;
      attempt = null;
      buttons.forEach(button => { button.disabled = false; });
      return previous;
    }

    function ownsPlayer(previous) {
      return Router.current === 'player' && Router.params === previous.option;
    }

    function returnFromAttempt(previous) {
      if (previous && ownsPlayer(previous)) Router.back();
    }

    function close() {
      const previous = clearAttempt();
      if (previous && ownsPlayer(previous)) cancelVodLoading(false);
      overlay.remove();
      if (sourceDialogClose === close) sourceDialogClose = null;
      returnFromAttempt(previous);
      Focus.clear();
      if (returnFocus && returnFocus.isConnected) Focus.setFocus(returnFocus);
      else Focus.initial();
    }

    function testOption(option, index) {
      if (attempt) return;
      if (parentalLocked() && Parental.isRestricted(option.item, option.key, Store.getCategories('vod'))) {
        close();
        return openPlayer(option);
      }
      chooseVodResume(option, selected => startOption(selected, index));
    }

    function startOption(option, index) {
      const current = { option };
      attempt = current;
      buttons.forEach(button => { button.disabled = true; });
      status.textContent = '';

      function fail() {
        if (attempt !== current) return;
        clearAttempt();
        returnFromAttempt(current);
        failed.add(index);
        status.textContent = I18n.t('vod_option_unavailable');
        const ordered = buttons.slice(index + 1).concat(buttons.slice(0, index));
        const next = ordered.find(button => !failed.has(buttons.indexOf(button)));
        Focus.setFocus(next || cancel);
      }

      try {
        Router.go('player', option);
        showVodLoadingModal(option, {
          cancel: close,
          exhausted: fail,
          ready() {
            clearAttempt();
            close();
          }
        });
      } catch (_) {
        fail();
      }
    }

    options.forEach((option, index) => {
      const button = el('button', 'list-item catalog-search-result');
      button.appendChild(el('strong', null, I18n.t('vod_play_option').replace('{number}', index + 1)));
      button.appendChild(el('span', null, option.title || ''));
      button.appendChild(el('small', 'catalog-result-category', vodCategory(option.item)));
      button.addEventListener('click', () => testOption(option, index));
      buttons.push(button);
      list.appendChild(button);
    });
    const cancel = el('button', 'btn focusable', I18n.t('cancel'));
    cancel.addEventListener('click', close);
    dialog.append(list, cancel);
    overlay.appendChild(dialog);
    host.appendChild(overlay);
    sourceDialogClose = close;
    Focus.setFocus(list.firstElementChild);
  }

  function withParentalAccess(item, key, proceed) {
    const kind = key.split(':')[0];
    if (!parentalLocked() || !Parental.isRestricted(item, key, Store.getCategories(kind))) return proceed();
    requestParentalPin(proceed);
  }

  function parentalLocked() {
    return Store.getParental().enabled && !Parental.isUnlocked();
  }

  function visibleCatalog(kind) {
    const items = Store.getCatalog(kind) || [];
    if (!parentalLocked()) return items;
    const categories = (Store.getCategories(kind) || []).filter(Parental.isRestrictedCategory);
    return items.filter(item => {
      const key = kind + ':' + ((kind === 'series' ? item.series_id : item.stream_id) || item.url);
      return !Parental.isRestricted(item, key, categories);
    });
  }

  function alphabeticLive(items) {
    return items.slice().sort((a, b) => liveCollator.compare(a.name || '', b.name || ''));
  }

  function requestParentalPin(proceed) {
    const route = Router.current;
    const params = Router.params;
    openSourceDialog({
      title: I18n.t('parental_pin'),
      message: I18n.t('parental_edit_hint'),
      input: true,
      inputType: 'password',
      pinVisibility: true,
      inputLabel: I18n.t('parental_pin'),
      confirmLabel: I18n.t('confirm'),
      emptyError: I18n.t('parental_denied'),
      validatePin: pin => /^\d{4,8}$/.test(pin) && Parental.verifyPin(pin),
      onConfirm: () => {
        if (Router.current === route && Router.params === params) proceed();
      }
    });
  }

  function openSeriesDetail(item) {
    withParentalAccess(item, 'series:' + (item.series_id || item.stream_id || item.url),
      () => Router.go('detail', { kind: 'series', item, fromUnfinished: inUnfinishedCategory('series') }));
  }

  const UNFINISHED_VOD_CATEGORY = '__unfinished_vod__';

  function inUnfinishedCategory(kind) {
    return Router.current === kind && Router.params && Router.params.categoryId === UNFINISHED_VOD_CATEGORY;
  }

  function formatBytes(bytes) {
    const value = Number(bytes) || 0;
    if (value < 1024) return value + ' B';
    if (value < 1024 * 1024) return (value / 1024).toFixed(1) + ' KB';
    return (value / (1024 * 1024)).toFixed(1) + ' MB';
  }

  function renderConnectionTest() {
    const row = el('div', 'field settings-field');
    row.appendChild(el('label', null, I18n.t('speed_test')));
    const controls = el('div', 'settings-control settings-control-col');
    const button = el('button', 'btn focusable', I18n.t('speed_start'));
    button.type = 'button';
    const status = el('div', 'catalog-load-sub');
    status.setAttribute('role', 'status');
    controls.append(button, status);
    row.appendChild(controls);
    let active = null;

    button.addEventListener('click', async () => {
      if (active) {
        active();
        return;
      }
      if (typeof AbortController === 'undefined') {
        status.textContent = I18n.t('speed_failed');
        return;
      }
      const controller = new AbortController();
      let cancelled = false;
      const cancel = () => {
        cancelled = true;
        controller.abort();
        if (row.isConnected) status.textContent = I18n.t('speed_cancelled');
      };
      active = cancel;
      connectionTestCancel = cancel;
      button.textContent = I18n.t('cancel');
      const timeout = setTimeout(() => controller.abort(), 25000);
      try {
        const result = await ConnectionTest.measure(controller.signal, key => {
          if (!cancelled && row.isConnected) status.textContent = I18n.t(key);
        });
        if (!cancelled && row.isConnected) {
          status.textContent = I18n.t('speed_result')
            .replace('{download}', result.download.toFixed(1))
            .replace('{upload}', result.upload.toFixed(1))
            .replace('{latency}', Math.round(result.latency));
        }
      } catch (_) {
        if (!cancelled && row.isConnected) status.textContent = I18n.t('speed_failed');
      } finally {
        clearTimeout(timeout);
        active = null;
        if (connectionTestCancel === cancel) connectionTestCancel = null;
        if (row.isConnected) button.textContent = I18n.t('speed_start');
      }
    });
    return row;
  }

  function loadM3UStreaming(url, onProgress) {
    return new Promise(function (resolve) {
      if (typeof Worker === 'undefined') {
        resolve({ ok: false, message: 'Este dispositivo no admite carga M3U en segundo plano.' });
        return;
      }
      const catalogs = { live: [], vod: [], series: [] };
      const started = Date.now();
      EduDiagnostics.record('catalog.start', { source: 'm3u', section: 'all' });
      let count = 0;
      let settled = false;
      let worker;
      try {
        worker = new Worker('js/m3u-worker.js');
      } catch (error) {
        resolve({ ok: false, message: 'No se pudo iniciar el cargador M3U.' });
        return;
      }
      const finish = function (result) {
        if (settled) return;
        settled = true;
        EduDiagnostics.record('catalog.finish', {
          source: 'm3u', ok: !!result.ok, elapsed: Date.now() - started,
          bytes: result.bytes, live: catalogs.live.length, vod: catalogs.vod.length, series: catalogs.series.length,
          relay: result.viaRelay
        });
        try { worker.terminate(); } catch (e) {}
        resolve(result);
      };
      worker.onmessage = function (event) {
        const message = event.data || {};
        if (message.type === 'batch') {
          const items = message.items || [];
          count += items.length;
          for (let i = 0; i < items.length; i++) {
            const item = items[i];
            if (item.stream_type === 'live') catalogs.live.push(item);
            else if (item.stream_type === 'movie') catalogs.vod.push(item);
            else if (item.stream_type === 'series') catalogs.series.push(item);
          }
          return;
        }
        if (message.type === 'progress') {
          if (onProgress) onProgress(message);
          return;
        }
        if (message.type === 'complete') {
          const categories = message.categories || { live: [], vod: [], series: [] };
          finish({ ok: true, count: count || message.count || 0, catalogs: catalogs, categories: categories,
            bytes: message.bytes || 0, viaRelay: !!message.viaRelay });
          return;
        }
        if (message.type === 'error') {
          finish({ ok: false, message: message.code === 'cancelled' ? 'Carga cancelada.' : 'No se pudo cargar la lista M3U.' });
        }
      };
      worker.onerror = function () {
        finish({ ok: false, message: 'No se pudo procesar la lista M3U.' });
      };
      worker.postMessage({ type: 'load', url: url, timeout: 180000 });
    });
  }

  function toast(msg, type, duration) {
    msg = I18n.t(msg);
    const t = document.getElementById('toast');
    t.textContent = msg;
    t.className = 'toast show' + (type ? ' ' + type : '');
    clearTimeout(toast._t);
    toast._t = setTimeout(() => { t.className = 'toast'; }, duration || 3000);
  }

  function applyReduceMotion() {
    document.documentElement.classList.toggle('reduce-motion', !!Store.getSettings().reduceMotion);
  }

  function topbar(title, onRefresh) {
    const top = el('div', 'topbar');
    const logo = el('div', 'logo');
    logo.appendChild(document.createTextNode('EDU'));
    const sp = el('span'); sp.textContent = '-IPTV PRO'; logo.appendChild(sp);

    const rightSide = el('div');
    rightSide.style.display = 'flex';
    rightSide.style.alignItems = 'center';
    rightSide.style.gap = '10px';

    if (onRefresh) {
      const refreshBtn = el('button', 'btn', '↻ ' + I18n.t('refresh_catalog'));
      refreshBtn.style.padding = '8px 16px';
      refreshBtn.style.fontSize = '16px';
      refreshBtn.addEventListener('click', onRefresh);
      rightSide.appendChild(refreshBtn);
    }
    const settingsBtn = el('button', 'btn focusable', I18n.t('settings'));
    settingsBtn.style.padding = '8px 16px';
    settingsBtn.style.fontSize = '16px';
    settingsBtn.tabIndex = 0;
    settingsBtn.addEventListener('click', function () {
      Router.go('settings');
    });
    rightSide.appendChild(settingsBtn);

    const profile = el('div', 'profile', title || '');
    const exitBtn = el('button', 'btn topbar-exit', I18n.t('app_exit'));
    exitBtn.style.padding = '8px 16px';
    exitBtn.style.fontSize = '16px';
    exitBtn.addEventListener('click', function () {
      requestExitApp(exitBtn);
    });

    rightSide.appendChild(profile);
    rightSide.appendChild(exitBtn);

    top.appendChild(logo);
    top.appendChild(rightSide);
    return top;
  }

  // Carga una sola sección del catálogo Xtream y la guarda de forma independiente.
  async function loadCatalogSection(cfg, kind, onProgress) {
    if (!cfg || cfg.type !== 'xtream') {
      throw new Error(I18n.t('catalog_sections_xtream'));
    }
    const notify = typeof onProgress === 'function' ? onProgress : function () {};

    if (kind === 'live') {
      notify(I18n.t('catalog_live_categories'));
      const liveC = await Xtream.getLiveCategories(cfg);
      if (!liveC.ok) throw new Error(liveC.message || 'No se pudieron cargar las categorías Live.');
      notify(I18n.t('catalog_live_download'));
      const live = await Xtream.getLiveStreams(cfg, null, liveC.data || []);
      if (!live.ok) throw new Error(live.message || 'No se pudo cargar el catálogo Live.');
      const items = live.data || [];
      notify(I18n.t('catalog_save_live').replace('{count}', items.length));
      const activeNow = Store.getActiveSource();
      await Store.setSourceCatalog(cfg.id, 'live', items, liveC.data || [], {
        syncMemory: !!(activeNow && activeNow.id === cfg.id)
      });
      return { kind: 'live', count: items.length };
    }

    if (kind === 'vod') {
      notify(I18n.t('catalog_movie_categories'));
      const vodC = await Xtream.getVodCategories(cfg);
      if (!vodC.ok) throw new Error(vodC.message || 'No se pudieron cargar las categorías de películas.');
      const categories = vodC.data || [];
      let lastProgress = 0;

      notify(I18n.t('catalog_movie_download'));
      const complete = await Xtream.getAllVodStreams(cfg, {
        categories: categories,
        timeout: 180000,
        maxBytes: 128 * 1024 * 1024,
        onProgress: function (p) {
          const now = Date.now();
          if (now - lastProgress < 150) return;
          lastProgress = now;
          const loadedMb = p && p.loaded ? (p.loaded / (1024 * 1024)).toFixed(1) : '0.0';
          if (p && p.total) {
            const pct = Math.min(99, Math.round((p.loaded / p.total) * 100));
            notify(I18n.t('catalog_movie_percent').replace('{size}', loadedMb).replace('{pct}', pct));
          } else {
            notify(I18n.t('catalog_movie_bytes').replace('{size}', loadedMb));
          }
        }
      });

      let vod = complete;
      if (!complete.ok) {
        // Fallback para paneles que cortan la respuesta completa (timeout/tamaño):
        // carga por categorías, con reintentos y sin aceptar catálogos parciales.
        notify(I18n.t('catalog_movie_fallback'));
        vod = await Xtream.getAllVodStreamsGrouped(cfg, null, {
          categories: categories,
          concurrency: 3,
          categoryRetries: 2,
          onProgress: function (p) {
            if (!p || !p.totalCategories) {
              notify(I18n.t('catalog_movie_grouped'));
              return;
            }
            const pct = Math.min(99, Math.round((p.loadedCategories / p.totalCategories) * 100));
            notify(
              I18n.t('catalog_movie_group_progress').replace('{loaded}', p.loadedCategories).replace('{total}', p.totalCategories).replace('{count}', p.count).replace('{pct}', pct)
            );
          }
        });
      }
      if (!vod.ok) throw new Error(vod.message || 'No se pudo cargar el catálogo de películas.');
      const items = vod.data || [];
      notify(I18n.t('catalog_save_movies').replace('{count}', items.length));
      const activeNowVod = Store.getActiveSource();
      await Store.setSourceCatalog(cfg.id, 'vod', items, vod.categories || categories, {
        syncMemory: !!(activeNowVod && activeNowVod.id === cfg.id)
      });
      return { kind: 'vod', count: items.length };
    }

    if (kind === 'series') {
      notify(I18n.t('catalog_series_categories'));
      const serC = await Xtream.getSeriesCategories(cfg);
      if (!serC.ok) throw new Error(serC.message || 'No se pudieron cargar las categorías de series.');
      notify(I18n.t('catalog_series_download'));
      const ser = await Xtream.getSeries(cfg, null, serC.data || []);
      if (!ser.ok) throw new Error(ser.message || 'No se pudo cargar el catálogo de series.');
      const items = ser.data || [];
      notify(I18n.t('catalog_save_series').replace('{count}', items.length));
      const activeNowSer = Store.getActiveSource();
      await Store.setSourceCatalog(cfg.id, 'series', items, serC.data || [], {
        syncMemory: !!(activeNowSer && activeNowSer.id === cfg.id)
      });
      return { kind: 'series', count: items.length };
    }

    throw new Error('Tipo de catálogo no válido.');
  }

  function refreshCatalogScreenIfSafe() {
    // Con el modal abierto la pantalla se refrescará al cerrarlo.
    if (document.getElementById('catalog-loading-modal')) return;
    const route = Router.current;
    if (route === 'home' || route === 'vod' || route === 'series') {
      Router.replace(route);
      return;
    }
    if (route === 'live') {
      const active = document.querySelector('.channel-item.active');
      const video = document.querySelector('.player-box video');
      const playing = video && video.currentSrc && !video.paused && !video.ended;
      if (!active && !playing) Router.replace('live');
    }
  }

  // Reutiliza una carga en curso si el usuario cierra y vuelve a abrir el modal.
  function startCatalogJob(cfg, kind) {
    const key = cfg.id + ':' + kind;
    let job = catalogInflight[key];
    if (job) return job;
    const started = Date.now();
    EduDiagnostics.record('catalog.start', { source: 'xtream', section: kind });

    // El refresco en segundo plano no debe abrir el modal ni notificar a
    // listeners de una fuente que ya no está activa.

    job = { key: key, progress: 'Iniciando carga...', listeners: {} };
    job.promise = loadCatalogSection(cfg, kind, function (message) {
      job.progress = message;
      const listeners = job.listeners;
      Object.keys(listeners).forEach(function (id) {
        try { listeners[id](message); } catch (e) {}
      });
    });
    job.promise.then(function (result) {
      EduDiagnostics.record('catalog.finish', { source: 'xtream', section: kind, ok: true,
        elapsed: Date.now() - started, count: result && result.count });
      if (catalogInflight[key] === job) delete catalogInflight[key];
    }, function () {
      EduDiagnostics.record('catalog.finish', { source: 'xtream', section: kind, ok: false, elapsed: Date.now() - started });
      if (catalogInflight[key] === job) delete catalogInflight[key];
    });
    catalogInflight[key] = job;
    return job;
  }

  function openCatalogLoadingModal(options) {
    options = options || {};
    const cfg = Store.getActiveSource();
    if (!cfg) {
      Router.replace('login');
      return null;
    }
    if (sourceNeedsConnection(cfg)) {
      reconnectSource(cfg, false);
      return null;
    }
    if (cfg.type !== 'xtream') {
      toast(I18n.t('catalog_sections_xtream'), 'error');
      return null;
    }
    if (document.getElementById('catalog-loading-modal')) return null;

    const host = document.getElementById('modal-root') || document.body;
    const overlay = el('div', 'catalog-load-modal');
    overlay.id = 'catalog-loading-modal';
    const card = el('div', 'catalog-load-card');
    card.appendChild(el('h2', null, I18n.t('load_catalog')));
    card.appendChild(el('div', 'catalog-load-sub',
      I18n.t('choose_sections')));
    const list = el('div', 'catalog-kind-list');
    const states = {};
    const buttons = [];
    const modalId = 'catalog-modal-' + (++catalogModalSeq);
    const watched = [];
    let alive = true;

    function watchJob(kind, st, job) {
      st.loading = true;
      st.btn.disabled = true;
      st.btn.textContent = I18n.t('loading');
      st.status.className = 'catalog-kind-status is-loading';
      st.status.textContent = job.progress || I18n.t('loading');
      if (watched.indexOf(job) === -1) watched.push(job);
      job.listeners[modalId] = function (message) {
        if (!alive) return;
        st.status.textContent = message;
      };
      job.promise.then(function (result) {
        delete job.listeners[modalId];
        if (!alive) {
          refreshCatalogScreenIfSafe();
          return;
        }
        st.loading = false;
        st.btn.disabled = false;
        st.status.className = 'catalog-kind-status is-ready';
        st.status.textContent = I18n.t('ready') + ': ' + result.count + ' ' + I18n.t(st.meta.noun);
        st.btn.textContent = I18n.t(st.meta.reload);
        toast(I18n.t(st.meta.title) + ': ' + result.count + ' ' + I18n.t(st.meta.noun), 'success');
      }, function (error) {
        delete job.listeners[modalId];
        console.error('[EDU-IPTV][Catálogo]', kind, error);
        if (!alive) {
          refreshCatalogScreenIfSafe();
          return;
        }
        st.loading = false;
        st.btn.disabled = false;
        st.status.className = 'catalog-kind-status is-error';
        st.status.textContent = I18n.t('catalog_load_failed');
        st.btn.textContent = I18n.t('retry');
      });
    }

    CATALOG_KINDS.forEach(function (meta) {
      const kind = meta.kind;
      const hasLoaded = Store.hasCatalog(kind);
      const count = hasLoaded ? (Store.getCatalog(kind) || []).length : 0;
      const row = el('div', 'catalog-kind-row');
      const info = el('div', 'catalog-kind-info');
      info.appendChild(el('div', 'catalog-kind-title', I18n.t(meta.title)));
      const status = el('div', 'catalog-kind-status' + (hasLoaded ? ' is-ready' : ''),
        hasLoaded ? (I18n.t('ready') + ': ' + count + ' ' + I18n.t(meta.noun)) : I18n.t('not_loaded'));
      info.appendChild(status);

      const btn = el('button', 'btn primary focusable catalog-kind-btn', hasLoaded ? I18n.t(meta.reload) : I18n.t(meta.action));
      btn.type = 'button';
      btn.tabIndex = 0;
      row.appendChild(info);
      row.appendChild(btn);
      list.appendChild(row);

      states[kind] = { meta: meta, row: row, status: status, btn: btn, loading: false };
      buttons.push(btn);
      btn.addEventListener('click', function () { startKind(kind); });
      const job = catalogInflight[cfg.id + ':' + kind];
      if (job) watchJob(kind, states[kind], job);
    });

    card.appendChild(list);
    const actions = el('div', 'catalog-load-actions');
    const closeBtn = el('button', 'btn focusable catalog-close-btn', I18n.t('close'));
    closeBtn.type = 'button';
    closeBtn.tabIndex = 0;
    actions.appendChild(closeBtn);
    card.appendChild(actions);
    overlay.appendChild(card);
    host.appendChild(overlay);

    function close() {
      if (!alive) return;
      alive = false;
      watched.forEach(function (job) { delete job.listeners[modalId]; });
      if (overlay.parentNode) overlay.parentNode.removeChild(overlay);
      if (catalogModalClose === close) catalogModalClose = null;
      if (window.Focus && Focus.clear) Focus.clear();
      refreshCatalogScreenIfSafe();
      setTimeout(function () {
        if (alive) return;
        if (window.Focus && Focus.initial) Focus.initial();
      }, 40);
    }
    catalogModalClose = close;
    closeBtn.addEventListener('click', close);
    overlay.addEventListener('click', function (evt) {
      if (evt.target === overlay) close();
    });

    function startKind(kind) {
      const st = states[kind];
      if (!st || st.loading) return;
      watchJob(kind, st, startCatalogJob(cfg, kind));
    }

    const preferred = options.focusKind && states[options.focusKind] ? states[options.focusKind].btn : null;
    const target = preferred || buttons[0];
    setTimeout(function () {
      if (alive && window.Focus && Focus.setFocus) Focus.setFocus(target);
    }, 0);
    return overlay;
  }

  const m3uRefreshes = new Set();

  async function refreshCatalog() {
    const cfg = Store.getActiveSource();
    if (cfg && sourceNeedsConnection(cfg)) return reconnectSource(cfg, false);
    if (cfg && cfg.type === 'm3u') {
      if (m3uRefreshes.has(cfg.id)) return;
      m3uRefreshes.add(cfg.id);
      toast(I18n.t('loading'), 'info');
      try {
        const result = await loadM3UStreaming(cfg.url);
        if (Store.getSourceById(cfg.id) !== cfg) return;
        if (!result.ok || !result.count) {
          toast(I18n.t('source_refresh_failed'), 'error');
          return;
        }
        for (const kind of ['live', 'vod', 'series']) {
          if (Store.getSourceById(cfg.id) !== cfg) return;
          await Store.setSourceCatalog(cfg.id, kind, result.catalogs[kind], result.categories[kind], {
            syncMemory: Store.getActiveSource() === cfg
          });
        }
        if (Store.getActiveSource() === cfg) {
          refreshCatalogScreenIfSafe();
          toast(I18n.t('source_refresh_done'), 'success');
        }
      } catch (_) {
        toast(I18n.t('source_refresh_failed'), 'error');
      } finally {
        m3uRefreshes.delete(cfg.id);
      }
      return;
    }
    if (!cfg || cfg.type !== 'xtream') {
      toast(I18n.t('catalog_refresh_sections_xtream'), 'error');
      return;
    }
    openCatalogLoadingModal();
  }

  function resolveXtreamOutput(auth, requestedOutput) {
    const allowed = Array.isArray(auth && auth.data && auth.data.user_info && auth.data.user_info.allowed_output_formats)
      ? auth.data.user_info.allowed_output_formats.map(function (value) { return String(value).toLowerCase(); })
      : [];
    const requested = String(requestedOutput || '').toLowerCase();
    if (requested === 'ts') return 'ts';
    if (requested === 'm3u8') return 'm3u8';
    if (allowed.indexOf('m3u8') >= 0) return 'm3u8';
    if (allowed.indexOf('ts') >= 0) return 'ts';
    return 'm3u8';
  }

  async function activateXtreamFromLogin(params) {
    const server = String(params.server || '').trim();
    const username = String(params.username || '').trim();
    const password = String(params.password || '');
    const dup = Store.findDuplicateSource({ type: 'xtream', server: server, username: username });
    const source = {
      id: params.reconnectId || Store.newSourceId('xtream'),
      type: 'xtream',
      name: String(params.name || '').trim() || (dup && dup.name) || hostLabel(server) || server,
      server: server,
      username: username,
      password: password,
      output: params.output || 'm3u8'
    };
    Store.resetCatalogs();
    resetAutoRefreshForSwitch();
    const { source: saved, persisted } = await Store.setActiveSource(source);
    if (!dup && !params.reconnectId) parentalRecommendationSource = saved.id;
    if (dup || params.reconnectId) {
      if (!await Store.loadSourceCatalogs(saved.id)) return saved;
      const hasAny = CATALOG_KINDS.some(function (meta) { return Store.hasCatalog(meta.kind); });
      if (hasAny) {
        Router.replace('home');
        if (params.loadAll || (params.reconnectId && isAutoRefreshEnabled())) startBackgroundCatalogRefresh(saved);
        toast(persisted ? 'Lista ya existente; activada.' : I18n.t('source_session_only'), persisted ? 'success' : 'info');
        return saved;
      }
    }
    Router.replace('home');
    if (!(params.loadAll && startBackgroundCatalogRefresh(saved))) openCatalogLoadingModal();
    toast(I18n.t(persisted ? 'playlist_saved' : 'source_session_only'), persisted ? 'success' : 'info');
    return saved;
  }

  async function authenticateXtreamPlaylist(url) {
    const link = Xtream.parseLink(url);
    if (!link) return null;
    try {
      const auth = await Xtream.authenticate(link);
      if (auth && auth.ok) return Object.assign({}, link, { output: resolveXtreamOutput(auth, link.output) });
    } catch (_) {}
    return null;
  }

  // Aplica una lista recibida por QR: agrega la fuente a "Mis listas" y la activa.
  function remoteReviewSteps(payload) {
    const rawUrl = String(payload.url || '').trim();
    const xtream = payload.type === 'load_xtream' ? payload : Xtream.parseLink(rawUrl);
    const mask = '****';
    const steps = [{
      title: 'm3u_tab',
      values: [
        ['optional_name', String(payload.name || '').trim() || '—'],
        ['m3u_url', rawUrl ? mask : '—']
      ]
    }];
    if (xtream) steps.push({
      title: 'xtream_tab',
      values: [
        ['server_url', xtream.server ? mask : '—'],
        ['username', xtream.username ? mask : '—'],
        ['password', xtream.password ? mask : '—']
      ]
    });
    return steps;
  }

  function openRemoteReview(payload) {
    if (sourceDialogClose) sourceDialogClose();
    const host = document.getElementById('modal-root') || document.body;
    const overlay = el('div', 'catalog-load-modal');
    overlay.id = 'source-dialog-modal';
    const card = el('section', 'catalog-load-card source-dialog-card');
    card.setAttribute('role', 'dialog');
    card.setAttribute('aria-modal', 'true');
    card.setAttribute('aria-label', I18n.t('qr_review_title'));
    const steps = remoteReviewSteps(payload);
    let index = 0;
    let reviewTimer = null;

    function close() {
      clearTimeout(reviewTimer);
      overlay.remove();
      if (sourceDialogClose === close) sourceDialogClose = null;
      Focus.clear();
      Focus.initial();
    }

    function render() {
      const step = steps[index];
      const last = index === steps.length - 1;
      card.textContent = '';
      card.appendChild(el('h2', null, I18n.t('qr_review_title') + ' · ' + I18n.t(step.title)));
      card.appendChild(el('p', 'catalog-load-sub', I18n.t('qr_review_hint')));
      step.values.forEach(([key, value]) => {
        const field = el('div', 'field source-dialog-field');
        field.appendChild(el('label', null, I18n.t(key)));
        const input = el('input');
        input.type = 'text';
        input.readOnly = true;
        input.tabIndex = -1;
        input.setAttribute('data-focus-skip', '');
        input.setAttribute('aria-label', I18n.t(key));
        input.value = value;
        field.appendChild(input);
        card.appendChild(field);
      });
      reviewTimer = setTimeout(() => {
        if (sourceDialogClose !== close || !overlay.parentNode) return;
        if (!last) { index++; render(); return; }
        close();
        applyRemoteLoad(payload);
      }, 5000);
    }
    overlay.appendChild(card);
    host.appendChild(overlay);
    sourceDialogClose = close;
    Focus.clear();
    card.tabIndex = -1;
    card.focus();
    render();
  }

  async function applyRemoteLoad(payload) {
    if (!payload) return;
    try {
      if (payload.type === 'load_xtream') {
        const server = String(payload.server || '').trim();
        const username = String(payload.username || '').trim();
        const password = String(payload.password || '');
        if (!/^https?:\/\//i.test(server) || !username || !password) {
          toast(I18n.t('qr_invalid_xtream'), 'error');
          return;
        }
        toast(I18n.t('qr_connecting_xtream'));
        const auth = await Xtream.authenticate({ server: server, username: username, password: password, output: 'm3u8' });
        if (!auth.ok) {
          toast(I18n.t('qr_auth_failed'), 'error');
          return;
        }
        await activateXtreamFromLogin({
          name: payload.name,
          server: server,
          username: username,
          password: password,
          output: resolveXtreamOutput(auth, ''),
          loadAll: true
        });
        return;
      }

      const rawUrl = String(payload.url || '').trim();
      if (!Util.isValidHttpUrl(rawUrl)) {
        toast(I18n.t('invalid_remote'), 'error');
        return;
      }
      const xtreamLink = await authenticateXtreamPlaylist(rawUrl);
      if (xtreamLink) {
        await activateXtreamFromLogin(Object.assign(xtreamLink, { name: payload.name, loadAll: true }));
        return;
      }
      toast(I18n.t('qr_downloading_m3u'));
      const loaded = await loadM3UStreaming(rawUrl);
      if (!loaded.ok) {
        toast(I18n.t('qr_m3u_failed'), 'error');
        return;
      }
      if (!loaded.count) {
        toast(I18n.t('qr_empty_playlist'), 'error');
        return;
      }
      const source = {
        id: Store.newSourceId('m3u'),
        type: 'm3u',
        name: String(payload.name || '').trim() || 'Lista desde móvil',
        url: rawUrl
      };
      const duplicate = Store.findDuplicateSource(source);
      resetAutoRefreshForSwitch();
      Store.resetCatalogs();
      const { source: active, persisted } = await Store.setActiveSource(source);
      await Store.setSourceCatalogs(active.id, loaded.catalogs, loaded.categories);
      if (!duplicate) parentalRecommendationSource = active.id;
      Router.replace('home');
      toast(persisted ? I18n.t('qr_m3u_added').replace('{count}', () => loaded.count) :
        I18n.t('source_session_only'), persisted ? 'success' : 'info');
    } catch (e) {
      console.error('[EDU-IPTV][QR]', e);
      toast(I18n.t('qr_apply_failed'), 'error');
    }
  }

  // Modal "Cargar lista por QR": crea una sesión temporal en el Worker y espera la lista.
  function openRemoteQrModal() {
    if (document.getElementById('remote-qr-modal')) return null;
    const host = document.getElementById('modal-root') || document.body;
    const overlay = el('div', 'catalog-load-modal');
    overlay.id = 'remote-qr-modal';
    const card = el('div', 'catalog-load-card remote-qr-card');
    card.appendChild(el('h2', null, I18n.t('qr_load_title')));
    card.appendChild(el('div', 'catalog-load-sub', I18n.t('qr_send_hint')));

    const body = el('div', 'remote-qr-body');
    const qrBox = el('div', 'remote-qr-box');
    qrBox.id = 'remote-qr-svg';
    const info = el('div', 'remote-qr-info');
    const status = el('div', 'remote-qr-status', I18n.t('qr_generating'));
    status.id = 'remote-qr-status';
    const codeLine = el('div', 'remote-qr-code', '');
    codeLine.id = 'remote-qr-code';
    info.appendChild(status);
    info.appendChild(codeLine);
    body.appendChild(qrBox);
    body.appendChild(info);
    card.appendChild(body);

    const actions = el('div', 'catalog-load-actions');
    const regenBtn = el('button', 'btn focusable', I18n.t('qr_regenerate'));
    regenBtn.type = 'button';
    regenBtn.tabIndex = 0;
    const closeBtn = el('button', 'btn focusable', I18n.t('close'));
    closeBtn.type = 'button';
    closeBtn.tabIndex = 0;
    actions.appendChild(regenBtn);
    actions.appendChild(closeBtn);
    card.appendChild(actions);
    overlay.appendChild(card);
    host.appendChild(overlay);

    let alive = true;
    let code = '';
    let pollTimer = null;
    let expiresTimer = null;
    let polling = false;
    let sessionSeq = 0;

    function stopTimers() {
      if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
      if (expiresTimer) { clearTimeout(expiresTimer); expiresTimer = null; }
    }

    function close() {
      if (!alive) return;
      alive = false;
      sessionSeq++;
      stopTimers();
      if (overlay.parentNode) overlay.parentNode.removeChild(overlay);
      if (remoteQrClose === close) remoteQrClose = null;
      if (window.Focus && Focus.clear) Focus.clear();
      refreshCatalogScreenIfSafe();
      setTimeout(function () {
        if (window.Focus && Focus.initial) Focus.initial();
      }, 40);
    }

    async function poll() {
      if (!alive || polling || !code) return;
      polling = true;
      const myCode = code;
      try {
        const res = await License.pollRemoteSession(myCode);
        if (!alive || myCode !== code) return;
        if (res && res.ok && res.status === 'ready' && res.payload) {
          stopTimers();
          code = '';
          status.className = 'remote-qr-status is-ready';
          const payload = res.payload;
          close();
          openRemoteReview(payload);
          return;
        }
        if (res && res.status === 'expired') {
          stopTimers();
          status.className = 'remote-qr-status is-error';
          status.textContent = I18n.t('qr_expired');
        }
      } catch (_) {
      } finally {
        polling = false;
      }
    }

    async function startSession() {
      sessionSeq++;
      const mySeq = sessionSeq;
      stopTimers();
      code = '';
      qrBox.innerHTML = '';
      codeLine.textContent = '';
      status.className = 'remote-qr-status';
      status.textContent = I18n.t('qr_generating');
      try {
        const sess = await License.createRemoteSession();
        if (!alive || mySeq !== sessionSeq) return;
        code = sess.code;
        const svg = window.Qr && Qr.renderSvg ? Qr.renderSvg(sess.url, 240) : '';
        if (svg) qrBox.innerHTML = svg;
        else qrBox.appendChild(el('div', 'remote-qr-fallback', I18n.t('qr_render_failed')));
        status.textContent = I18n.t('qr_waiting');
        codeLine.textContent = I18n.t('qr_code').replace('{code}', () => code);
        pollTimer = setInterval(poll, 3000);
        expiresTimer = setTimeout(function () {
          if (!alive || code !== sess.code) return;
          stopTimers();
          status.className = 'remote-qr-status is-error';
          status.textContent = I18n.t('qr_expired');
        }, Math.max(5000, (Number(sess.expiresIn) || 600) * 1000));
        poll();
      } catch (e) {
        if (!alive || mySeq !== sessionSeq) return;
        status.className = 'remote-qr-status is-error';
        status.textContent = I18n.t('qr_server_failed');
      }
    }

    remoteQrClose = close;
    closeBtn.addEventListener('click', close);
    overlay.addEventListener('click', function (evt) { if (evt.target === overlay) close(); });
    regenBtn.addEventListener('click', function () { startSession(); });

    setTimeout(function () {
      if (alive && window.Focus && Focus.setFocus) Focus.setFocus(closeBtn);
    }, 0);
    startSession();
    return overlay;
  }

  function openSourceDialog(opts) {
    if (sourceDialogClose) sourceDialogClose();
    const host = document.getElementById('modal-root') || document.body;
    const overlay = el('div', 'catalog-load-modal');
    overlay.id = 'source-dialog-modal';
    const card = el('div', 'catalog-load-card source-dialog-card');
    card.appendChild(el('h2', null, opts.title || ''));
    if (opts.message) card.appendChild(el('div', 'catalog-load-sub', opts.message));
    let input = null, confirmation = null;
    const fields = [];
    function addInput(label, value) {
      const field = el('div', 'field source-dialog-field');
      const inputLabel = el('label', null, label);
      const control = document.createElement('input');
      control.id = 'source-dialog-value-' + fields.length;
      inputLabel.htmlFor = control.id;
      control.type = opts.inputType || 'text';
      control.maxLength = control.type === 'password' ? 8 : 80;
      if (control.type === 'password') {
        control.inputMode = 'numeric';
        control.autocomplete = 'off';
      }
      control.tabIndex = 0;
      control.value = value || '';
      field.appendChild(inputLabel);
      field.appendChild(control);
      card.appendChild(field);
      fields.push(control);
      return control;
    }
    if (opts.input) {
      input = addInput(opts.inputLabel || I18n.t('source_name'), opts.inputValue);
      if (opts.confirmPin) confirmation = addInput(I18n.t('parental_confirm_pin'), '');
    }
    if (opts.pinVisibility && input) {
      const eye = el('button', 'btn focusable', '👁 ' + I18n.t('parental_eye_show'));
      eye.type = 'button';
      eye.setAttribute('aria-pressed', 'false');
      eye.addEventListener('click', () => {
        const reveal = input.type === 'password';
        fields.forEach(field => { field.type = reveal ? 'text' : 'password'; });
        eye.textContent = '👁 ' + I18n.t(reveal ? 'parental_eye_hide' : 'parental_eye_show');
        eye.setAttribute('aria-pressed', String(reveal));
      });
      card.appendChild(eye);
    }
    const inputError = el('div', 'form-error');
    inputError.setAttribute('role', 'alert');
    inputError.style.display = 'none';
    card.appendChild(inputError);
    const actions = el('div', 'catalog-load-actions');
    const cancelBtn = el('button', 'btn focusable', I18n.t('cancel'));
    cancelBtn.type = 'button';
    cancelBtn.tabIndex = 0;
    const okBtn = el('button', 'btn focusable ' + (opts.danger ? 'danger' : 'primary'), opts.confirmLabel || I18n.t('accept'));
    okBtn.type = 'button';
    okBtn.tabIndex = 0;
    if (opts.pinVisibility) fields.forEach((field, index) => {
      field.addEventListener('keydown', evt => {
        evt.stopPropagation();
        if (evt.isComposing || evt.keyCode === 229) return;
        const back = evt.key === 'Escape' || evt.keyCode === 461 || evt.keyCode === 10009;
        const done = evt.key === 'Enter' || evt.key === 'OK' || evt.keyCode === 13;
        if (!back && !done) return;
        evt.preventDefault();
        field.blur();
        Focus.setFocus(back ? field : (fields[index + 1] || okBtn));
      });
    });
    if (opts.danger) {
      actions.appendChild(cancelBtn);
      actions.appendChild(okBtn);
    } else {
      actions.appendChild(okBtn);
      actions.appendChild(cancelBtn);
    }
    card.appendChild(actions);
    overlay.appendChild(card);
    host.appendChild(overlay);

    let alive = true;
    function close() {
      if (!alive) return;
      alive = false;
      fields.forEach(field => { field.value = ''; });
      if (overlay.parentNode) overlay.parentNode.removeChild(overlay);
      if (sourceDialogClose === close) sourceDialogClose = null;
      if (window.Focus && Focus.clear) Focus.clear();
      setTimeout(function () {
        if (window.Focus && Focus.initial) Focus.initial();
      }, 40);
    }
    sourceDialogClose = close;
    cancelBtn.addEventListener('click', close);
    overlay.addEventListener('click', function (evt) { if (evt.target === overlay) close(); });
    okBtn.addEventListener('click', function () {
      if (okBtn.disabled) return;
      const value = input ? input.value : '';
      if (opts.validatePin) {
        inputError.style.display = 'none';
        okBtn.disabled = true;
        const showDenied = () => {
          if (!alive) return;
          input.value = '';
          inputError.textContent = I18n.t('parental_denied');
          inputError.style.display = 'block';
          okBtn.disabled = false;
          Focus.setFocus(input);
        };
        Promise.resolve().then(() => opts.validatePin(value)).then(valid => {
          if (!alive) return;
          if (!valid) return showDenied();
          close();
          opts.onConfirm();
        }, showDenied);
        return;
      }
      if (opts.confirmPin) {
        const error = !/^\d{4,8}$/.test(value) ? I18n.t('parental_pin')
          : confirmation.value !== value ? I18n.t('parental_pin_mismatch') : '';
        if (error) {
          inputError.textContent = error;
          inputError.style.display = 'block';
          return;
        }
        inputError.style.display = 'none';
        okBtn.disabled = true;
        Promise.resolve(opts.onConfirm(value)).then(result => {
          if (!alive) return;
          if (result && result.ok) {
            close();
            Router.replace('settings');
            toast(I18n.t('parental_saved'), 'success');
            return;
          }
          inputError.textContent = result && result.message || I18n.t('parental_save_failed');
          inputError.style.display = 'block';
          okBtn.disabled = false;
          Focus.setFocus(okBtn);
        }, () => {
          if (!alive) return;
          inputError.textContent = I18n.t('parental_save_failed');
          inputError.style.display = 'block';
          okBtn.disabled = false;
          Focus.setFocus(okBtn);
        });
        return;
      }
      if (opts.input && !String(value || '').trim()) {
        toast(opts.emptyError || I18n.t('source_valid_value'), 'error');
        return;
      }
      close();
      try {
        const ret = opts.onConfirm ? opts.onConfirm(value) : null;
        if (ret && typeof ret.catch === 'function') {
          ret.catch(function (e) { toast((e && e.message) || 'Error.', 'error'); });
        }
      } catch (e) {
        toast((e && e.message) || 'Error.', 'error');
      }
    });
    setTimeout(function () {
      if (!alive || !window.Focus) return;
      if (input) Focus.setFocus(input);
      else if (opts.danger) Focus.setFocus(cancelBtn);
      else Focus.setFocus(okBtn);
    }, 0);
    return overlay;
  }

  function openConfirmModal(opts) {
    opts = opts || {};
    if (confirmModalClose) confirmModalClose();
    const host = document.getElementById('modal-root') || document.body;
    const overlay = el('div', 'confirm-modal');
    overlay.id = 'app-confirm-modal';
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.setAttribute('aria-labelledby', 'app-confirm-title');
    if (opts.kind) overlay.setAttribute('data-kind', opts.kind);

    const card = el('div', 'confirm-card' + (opts.danger ? ' is-danger' : ''));
    const icon = el('div', 'confirm-icon');
    icon.setAttribute('aria-hidden', 'true');
    icon.innerHTML = opts.danger
      ? '<svg viewBox="0 0 48 48"><path d="M24 5 3 43h42L24 5Zm0 12a2.6 2.6 0 0 1 2.6 2.6v9.8a2.6 2.6 0 0 1-5.2 0v-9.8A2.6 2.6 0 0 1 24 17Zm0 20.6a3.1 3.1 0 1 1 0 6.2 3.1 3.1 0 0 1 0-6.2Z"/></svg>'
      : '<svg viewBox="0 0 48 48"><path d="M23 5h2a2.2 2.2 0 0 1 2.2 2.2v18.2a2.2 2.2 0 0 1-4.4 0V7.2A2.2 2.2 0 0 1 23 5Zm14.2 7.9a2.1 2.1 0 0 1 .5 3l-1.9 2.6a2.1 2.1 0 0 1-3-.4 11.4 11.4 0 1 1-17.6 0 2.1 2.1 0 0 1-3 .4l-1.9-2.6a2.1 2.1 0 0 1 .5-3 15.6 15.6 0 1 1 26.4 0Z"/></svg>';
    card.appendChild(icon);

    const title = el('h2', 'confirm-title', opts.title || I18n.t('confirm_title'));
    title.id = 'app-confirm-title';
    card.appendChild(title);
    if (opts.message) card.appendChild(el('p', 'confirm-message', opts.message));
    if (opts.extra) card.appendChild(opts.extra);

    const actions = el('div', 'confirm-actions');
    const cancelBtn = el('button', 'btn confirm-cancel focusable', opts.cancelLabel || I18n.t('cancel'));
    cancelBtn.type = 'button';
    cancelBtn.tabIndex = 0;
    const okBtn = el('button', 'btn confirm-ok focusable ' + (opts.danger ? 'danger' : 'primary'), opts.confirmLabel || I18n.t('accept'));
    okBtn.type = 'button';
    okBtn.tabIndex = 0;
    actions.appendChild(cancelBtn);
    actions.appendChild(okBtn);
    card.appendChild(actions);
    overlay.appendChild(card);
    host.appendChild(overlay);

    let alive = true;
    function focusBack() {
      if (opts.returnFocus && window.Focus && Focus.setFocus && document.body.contains(opts.returnFocus)) {
        Focus.setFocus(opts.returnFocus);
        return;
      }
      if (window.Focus && Focus.initial) Focus.initial();
    }
    function close(restoreFocus) {
      if (!alive) return;
      alive = false;
      if (overlay.parentNode) overlay.parentNode.removeChild(overlay);
      if (confirmModalClose === close) confirmModalClose = null;
      if (window.Focus && Focus.clear) Focus.clear();
      if (opts.onClose) opts.onClose();
      if (restoreFocus !== false) {
        setTimeout(function () {
          if (document.getElementById('app-confirm-modal')) return;
          focusBack();
        }, 30);
      }
    }
    confirmModalClose = close;
    cancelBtn.addEventListener('click', function () {
      if (opts.onAlternate) finish(opts.onAlternate);
      else close(true);
    });
    overlay.addEventListener('click', function (evt) { if (evt.target === overlay) close(true); });
    okBtn.addEventListener('click', () => finish(opts.onConfirm));
    function finish(action) {
      if (!alive) return;
      close(false);
      try {
        const ret = action ? action() : null;
        if (ret && typeof ret.catch === 'function') {
          ret.catch(function (e) { toast((e && e.message) || 'Error.', 'error'); });
        }
      } catch (e) {
        toast((e && e.message) || 'Error.', 'error');
      }
    }
    setTimeout(function () {
      if (alive && window.Focus && Focus.setFocus) Focus.setFocus(opts.focusConfirm ? okBtn : cancelBtn);
    }, 0);
    return overlay;
  }

  // ============ VISOR LEGAL A PANTALLA COMPLETA (botón "Atrás" → Ajustes) ============
  let legalFullClose = null;

  const LEGAL_DOCS = {
    privacy: {
      title: I18n.t('privacy'),
      html: `<div class="legal-note"><strong>Resumen:</strong> EDU-IPTV PRO no incluye canales, listas, películas, series ni credenciales. Solo tratamos los datos necesarios para configurar tus fuentes, recordar tus preferencias y controlar la prueba gratuita de 15 días y la licencia.</div>
        <section>
          <h2>1. Datos que la app trata localmente</h2>
          <ul>
            <li>La configuración de las fuentes M3U o Xtream introducidas por el usuario (URL de lista, servidor, usuario, contraseña y nombre de la lista).</li>
            <li>Favoritos, progreso de reproducción, ajustes y configuración del control parental.</li>
            <li>El <code>deviceId</code> local con formato <code>LG-XXXXXXXX</code>, el identificador de hardware o MAC necesario para registrar la prueba y gestionar la licencia, y el último estado de licencia para poder funcionar sin conexión.</li>
            <li>El PIN parental se guarda como una huella con sal aleatoria. Se usa PBKDF2-SHA-256 cuando Web Crypto está disponible y bcrypt como alternativa compatible.</li>
            <li>Almacenamiento utilizado: <code>localStorage</code> e <code>IndexedDB</code> del propio televisor.</li>
          </ul>
        </section>
        <section>
          <h2>2. Registro de la prueba gratuita y de la licencia</h2>
          <ul>
            <li>En el primer arranque tras aceptar el aviso legal, la app lee la MAC del televisor mediante los servicios del sistema webOS (interfaz Ethernet primero y después Wi-Fi). Si la MAC no está disponible, utiliza un identificador alternativo del sistema o el <code>deviceId</code> local.</li>
            <li>Ese identificador se envía por HTTPS al servidor de licencias (Cloudflare Worker <code>edu-iptv-relay</code>) únicamente para registrar la prueba gratuita de 15 días, controlar su vencimiento y gestionar la activación de la licencia.</li>
            <li>El servidor guarda solo un hash HMAC-SHA-256 del identificador con un secreto del servidor (nunca la MAC completa) y una versión enmascarada (últimos 4 caracteres) para mostrarla en la app y en el panel de administración.</li>
            <li>La prueba está ligada a la MAC o al identificador del equipo: reinstalar la app o borrar los datos locales no reinicia el período de 15 días. En el primer arranque sin conexión y sin licencia guardada existe una gracia local máxima de 24 horas; una prueba vencida no genera una nueva gracia.</li>
            <li>La app guarda localmente el estado de la licencia y las fechas de la prueba para funcionar sin conexión. El equipo puede seguir usando una licencia ya guardada sin red hasta volver a consultar el servidor.</li>
            <li>Estos datos no se usan para publicidad ni se venden o comparten con terceros ajenos a la infraestructura indicada.</li>
          </ul>
        </section>
        <section>
          <h2>3. Datos que la app NO recopila</h2>
          <ul>
            <li>No se usa analítica, rastreo ni publicidad.</li>
            <li>No se registran credenciales en logs.</li>
            <li>Las credenciales de listas Xtream no se envían al servidor de licencias. Solo se envían el identificador del equipo y datos técnicos básicos (modelo, plataforma y versión de la app).</li>
            <li>No se recopila ni distribuye contenido audiovisual, canales, listas ni credenciales precargadas.</li>
          </ul>
        </section>
        <section>
          <h2>4. Terceros y servicios utilizados</h2>
          <ul>
            <li>Las URL y credenciales que el usuario introduce se envían directamente al servidor indicado por él. Si una conexión directa falla por restricciones CORS del navegador del televisor, la app puede usar el Worker como proxy técnico temporal para entregar esa misma respuesta; el contenido no se almacena.</li>
            <li>El servidor de licencias está alojado en Cloudflare Workers y su base de datos KV se usa solo para el control de la prueba, la licencia y las sesiones temporales de carga por QR. Cloudflare actúa como proveedor de infraestructura.</li>
            <li>La carga remota por QR usa el mismo Worker para transmitir temporalmente la lista o los datos Xtream enviados desde el móvil. La sesión expira automáticamente en pocos minutos y el contenido se consume una sola vez.</li>
          </ul>
        </section>
        <section>
          <h2>5. Seguridad</h2>
          <ul>
            <li>Los datos de conexión de las listas se guardan cifrados en el dispositivo si webOS admite el almacenamiento seguro. Si este falla, la conexión se mantiene solo durante la sesión.</li>
            <li>El PIN parental se guarda como una huella con sal aleatoria para verificarlo en el televisor.</li>
            <li>La comunicación con el Worker de licencias y de carga por QR se realiza por HTTPS.</li>
          </ul>
        </section>
        <section>
          <h2>6. Conservación y derechos sobre los datos</h2>
          <ul>
            <li>Los registros de prueba y licencia se conservan mientras estén asociados al equipo para poder controlar la prueba, la activación y la revocación.</li>
            <li>Puedes borrar los datos locales desde <strong>Ajustes → Cerrar sesión y borrar datos</strong>. Ten en cuenta que el registro de prueba ligado al equipo en el servidor no se reinicia por borrar los datos locales.</li>
            <li>Para desbloquear y activar la licencia de por vida, o para consultar o solicitar la eliminación de los datos de licencia del equipo, escribe a <strong>edusoftware2026@gmail.com</strong> o por WhatsApp al <strong>+591 63127007</strong>, indicando el ID visible en la app y, si aparece, la MAC enmascarada.</li>
          </ul>
        </section>
        <section>
          <h2>7. Cambios en esta política</h2>
          <p>Si cambiamos esta política, actualizaremos la fecha y la versión del documento. La app solicitará aceptar de nuevo el aviso legal cuando cambie su versión legal.</p>
        </section>`
    },
    terms: {
      title: I18n.t('terms'),
      html: `<div class="legal-note"><strong>Importante:</strong> EDU-IPTV PRO es solo un reproductor técnico. No incluye ni distribuye contenido audiovisual, canales, listas ni credenciales, y el usuario es responsable del origen y la legalidad de las fuentes que agregue.</div>
        <ol class="legal-clauses">
          <li><strong>Objeto y naturaleza del reproductor</strong>EDU-IPTV PRO es un reproductor de listas M3U y paneles Xtream Codes.</li>
          <li><strong>Sin contenido incluido</strong>No incluye ni distribuye contenido audiovisual, canales, listas ni credenciales.</li>
          <li><strong>Responsabilidad del usuario</strong>El usuario es el único responsable del origen y la legalidad de las fuentes que agregue.</li>
          <li><strong>Sin afiliación</strong>No existe afiliación con Xtream Codes ni con proveedores IPTV.</li>
          <li><strong>Derechos de autor</strong>El uso de contenido protegido por derechos de autor sin autorización es responsabilidad exclusiva del usuario.</li>
          <li><strong>Garantías</strong>La app se ofrece «tal cual», sin garantías de disponibilidad ni de compatibilidad de códecs en todos los modelos.</li>
          <li><strong>Prueba gratuita y licencia</strong>La prueba gratuita dura 15 días desde el registro del televisor y está ligada al identificador del equipo. Si el primer arranque se realiza sin conexión y sin licencia guardada, se concede una gracia local de 24 horas para registrar el equipo; una prueba vencida no genera una nueva gracia. Reinstalar la app o borrar los datos locales no reinicia la prueba.</li>
          <li><strong>Privacidad y datos del equipo</strong>La lectura de la MAC y su envío al servidor de licencias se rigen por la Política de Privacidad. El usuario puede solicitar información o la eliminación de los datos de licencia escribiendo a <strong>edusoftware2026@gmail.com</strong> o por WhatsApp al <strong>+591 63127007</strong>.</li>
          <li><strong>Cambios en los términos</strong>El desarrollador puede actualizar estos términos; el usuario deberá aceptarlos de nuevo si cambian.</li>
        </ol>`
    }
  };

  function openLegalDoc(kind, returnFocus) {
    const doc = I18n.legalDoc(kind, LEGAL_DOCS[kind]);
    if (!doc) return null;
    if (legalFullClose) legalFullClose();
    const host = document.getElementById('modal-root') || document.body;
    const overlay = el('div', 'legal-fullmodal');
    overlay.id = 'legal-fullmodal';
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.setAttribute('aria-label', doc.title);

    const head = el('div', 'legal-head');
    const backBtn = el('button', 'btn primary focusable legal-back', I18n.t('back'));
    backBtn.type = 'button';
    backBtn.tabIndex = 0;
    const headText = el('div', 'legal-head-text');
    headText.appendChild(el('div', 'legal-eyebrow', I18n.t('legal_document')));
    headText.appendChild(el('h2', 'legal-title', doc.title));
    head.appendChild(backBtn);
    head.appendChild(headText);
    overlay.appendChild(head);

    const body = el('div', 'legal-body');
    body.tabIndex = 0;
    body.innerHTML = doc.html;
    // The Back button owns the initial focus. Capture the D-pad at the document
    // level so the text stays scrollable with the remote without opening the TV
    // keyboard or moving focus away from the header controls.
    //
    // IMPORTANT: the listener must live on `document` (capture phase), not on
    // the overlay. The app focus system only toggles the .focused class and
    // never sets native DOM focus, so key events target <body> — which sits
    // OUTSIDE the modal in the propagation path and therefore never triggered
    // an overlay-level listener (this was why the text could not be scrolled
    // with the remote).
    function scrollLegal(evt) {
      if (document.getElementById('legal-fullmodal') !== overlay) return;
      let amount = 0;
      if (evt.key === 'ArrowDown' || evt.keyCode === 40 || evt.keyCode === 20) amount = 180;
      else if (evt.key === 'ArrowUp' || evt.keyCode === 38 || evt.keyCode === 19) amount = -180;
      else if (evt.key === 'PageDown' || evt.keyCode === 34) amount = Math.max(240, body.clientHeight * 0.8);
      else if (evt.key === 'PageUp' || evt.keyCode === 33) amount = -Math.max(240, body.clientHeight * 0.8);
      if (!amount) return;
      body.scrollTop = Math.max(0, Math.min(body.scrollHeight - body.clientHeight, body.scrollTop + amount));
      evt.preventDefault();
      evt.stopPropagation();
    }
    document.addEventListener('keydown', scrollLegal, true);
    overlay.appendChild(body);
    host.appendChild(overlay);

    let alive = true;
    function close(restoreFocus) {
      if (!alive) return;
      alive = false;
      document.removeEventListener('keydown', scrollLegal, true);
      if (overlay.parentNode) overlay.parentNode.removeChild(overlay);
      if (legalFullClose === close) legalFullClose = null;
      if (window.Focus && Focus.clear) Focus.clear();
      if (restoreFocus !== false) {
        // Foco síncrono: el visor legal es grande y un setTimeout se retrasa
        // cientos de ms al retirarlo; así "Atrás" devuelve el foco al instante.
        if (returnFocus && document.body.contains(returnFocus) && window.Focus && Focus.setFocus) {
          Focus.setFocus(returnFocus);
        } else if (window.Focus && Focus.initial) {
          Focus.initial();
        }
      }
    }
    legalFullClose = close;
    backBtn.addEventListener('click', function () { close(true); });
    setTimeout(function () {
      if (alive && window.Focus && Focus.setFocus) Focus.setFocus(backBtn);
    }, 0);
    return overlay;
  }

  function exitApplication() {
    try {
      if (window.webOS && typeof window.webOS.platformBack === 'function') {
        window.webOS.platformBack();
        return;
      }
      if (window.webOSSystem && typeof window.webOSSystem.platformBack === 'function') {
        window.webOSSystem.platformBack();
        return;
      }
      window.close();
    } catch (_) {
      try { window.close(); } catch (e) {}
    }
  }

  function requestExitApp(returnFocusEl) {
    openConfirmModal({
      kind: 'exit',
      title: I18n.t('app_exit_title'),
      message: I18n.t('app_exit_confirm'),
      confirmLabel: I18n.t('app_exit'),
      cancelLabel: I18n.t('cancel'),
      returnFocus: returnFocusEl || null,
      onConfirm: () => {
        restartOnRelaunch = true;
        Parental.lockNow();
        Player.stop();
        exitApplication();
      }
    });
  }

  function confirmStopFullscreen(onConfirm, returnFocus, message) {
    openConfirmModal({
      kind: 'close-player',
      title: I18n.t('close_player_title'),
      message: message || I18n.t('close_player_message'),
      confirmLabel: I18n.t('close_player_confirm'),
      cancelLabel: I18n.t('cancel'),
      returnFocus: returnFocus || document.querySelector('.player-box.is-expanded .focused'),
      onConfirm
    });
  }

  function catalogShortcutDestination(evt) {
    return ({ '1': 'live', '2': 'vod', '3': 'series' })[evt.key] ||
      ({ 49: 'live', 50: 'vod', 51: 'series', 97: 'live', 98: 'vod', 99: 'series' })[evt.keyCode];
  }

  function handleCatalogShortcut(evt, modalOpen) {
    const route = Router.current;
    if (!route || ['settings', 'license', 'legal', 'select-language', 'splash'].includes(route) ||
        evt.defaultPrevented || evt.isComposing || evt.ctrlKey || evt.altKey || evt.metaKey ||
        (evt.target.closest && evt.target.closest('input, textarea, select, [contenteditable]'))) return false;
    const destination = catalogShortcutDestination(evt);
    if (!destination || modalOpen) return false;
    evt.preventDefault();
    if (evt.repeat) return true;
    const expanded = document.querySelector('.player-box.is-expanded');
    if (expanded) {
      const msgKey = ({
        live: 'close_player_button1',
        vod: 'close_player_button2',
        series: 'close_player_button3'
      })[destination];
      confirmStopFullscreen(() => {
        cancelVodLoading(false);
        Player.stop();
        Router.replace(destination);
      }, null, msgKey ? I18n.t(msgKey) : null);
    } else if (route !== destination) {
      if (route === 'player') Router.replace(destination);
      else Router.go(destination);
    }
    return true;
  }

  function requestWipeData(returnFocusEl) {
    openConfirmModal({
      kind: 'wipe',
      title: I18n.t('wipe'),
      message: I18n.t('wipe_message'),
      confirmLabel: I18n.t('confirm').toUpperCase(),
      cancelLabel: I18n.t('cancel').toUpperCase(),
      danger: true,
      returnFocus: returnFocusEl || null,
      onConfirm: async function () {
        try {
          await Store.wipeAll();
          Parental.lockNow();
          resetAutoRefreshForSwitch();
          Router.replace('login');
          toast(I18n.t('wipe_done'), 'success');
        } catch (_) {
          toast(I18n.t('wipe_failed'), 'error');
        }
      }
    });
  }

  function navBar(active, links) {
    const nav = el('div', 'nav');
    links.forEach(l => {
      const b = el('button', 'nav-item' + (l.route === active ? ' active' : ''), l.name);
      if (active === 'home' && l.route === 'home') b.setAttribute('data-initial-focus', '');
      b.addEventListener('click', () => {
        if (!l.back) { Router.go(l.route); return; }
        // "Atrás": volver al modal/pantalla anterior; si no hay pila, ir a Inicio.
        const before = Router.current;
        Router.back();
        if (Router.current === before && l.fallback) Router.go(l.fallback);
      });
      nav.appendChild(b);
    });
    return nav;
  }

  // ============ GRACIA LOCAL DE 24 HORAS (PRIMER ARRANQUE SIN RED) ============
  let graceWatchTimer = null;
  let graceWatchBusy = false;

  function graceRetryIntervalMs() {
    try {
      const custom = Number(localStorage.getItem('eduwebos.graceRetryMs'));
      if (Number.isFinite(custom) && custom >= 500) return custom;
    } catch (_) {}
    return 20000;
  }

  function ensureGraceBanner() {
    let banner = document.getElementById('grace-banner');
    if (!banner) {
      banner = el('div', 'grace-banner');
      banner.id = 'grace-banner';
      banner.setAttribute('role', 'status');
      banner.setAttribute('aria-live', 'polite');
      document.body.appendChild(banner);
    }
    return banner;
  }

  function hideGraceBanner() {
    const banner = document.getElementById('grace-banner');
    if (banner && banner.parentNode) banner.parentNode.removeChild(banner);
    document.body.classList.remove('has-grace-banner');
  }

  function showGraceBanner(hoursLeft) {
    const hours = Math.max(1, Number(hoursLeft) || 1);
    const banner = ensureGraceBanner();
    banner.innerHTML = '';
    banner.appendChild(el('span', 'grace-banner-text',
      I18n.t('Prueba sin registrar: quedan ') + hours + I18n.t(' h de gracia. Conéctate a internet para activar la prueba de 15 días.')));
    const btn = el('button', 'btn grace-banner-btn focusable', I18n.t('retry_registration'));
    btn.id = 'grace-retry-btn';
    btn.type = 'button';
    btn.tabIndex = 0;
    btn.addEventListener('click', function () { retryGraceRegistration(); });
    banner.appendChild(btn);
    document.body.classList.add('has-grace-banner');
  }

  function stopGraceWatch() {
    if (graceWatchTimer) clearInterval(graceWatchTimer);
    graceWatchTimer = null;
  }

  function syncGraceBannerFromLocal() {
    const route = Router.current;
    if (route === 'splash' || route === 'legal') {
      hideGraceBanner();
      return;
    }
    if (License.getSavedLicense()) {
      hideGraceBanner();
      stopGraceWatch();
      return;
    }
    const grace = License.getGraceInfo();
    if (grace && grace.active) {
      showGraceBanner(grace.hoursLeft);
      startGraceWatch();
    } else {
      hideGraceBanner();
      if (!graceWatchBusy) stopGraceWatch();
      if (grace && grace.expired && route !== 'license') {
        setTimeout(function () {
          if (!License.getSavedLicense() && License.getGraceInfo().expired && Router.current !== 'license') {
            Router.replace('license');
          }
        }, 0);
      }
    }
  }

  function handleGraceRegistrationResult(st) {
    if (st && st.ok && st.status === 'grace') {
      showGraceBanner(st.graceHoursLeft);
      return;
    }
    if (st && st.ok && (st.status === 'trial' || st.status === 'licensed')) {
      hideGraceBanner();
      stopGraceWatch();
      if (st.status === 'trial') toast(I18n.t('trial_registered'), 'success');
      else toast(I18n.t('license_activated'), 'success');
      syncGraceBannerFromLocal();
      if (Router.current === 'license' && typeof window.__licenseReloadStatus === 'function') {
        window.__licenseReloadStatus();
      }
      return;
    }
    hideGraceBanner();
    stopGraceWatch();
    if (st && st.status === 'expired') {
      toast(I18n.t('expired_activate'), 'error');
    } else {
      toast('No se pudo registrar la prueba. Conéctate a internet e inténtalo de nuevo.', 'error');
    }
    if (Router.current && Router.current !== 'license' && Router.current !== 'splash' && Router.current !== 'legal') {
      Router.replace('license');
    } else if (Router.current === 'license' && typeof window.__licenseReloadStatus === 'function') {
      window.__licenseReloadStatus();
    }
  }

  async function retryGraceRegistration() {
    const btn = document.getElementById('grace-retry-btn');
    if (btn) {
      btn.disabled = true;
      btn.textContent = I18n.t('registering');
    }
    try {
      const st = await License.registerOrGetStatus({ forceHardware: true });
      handleGraceRegistrationResult(st);
    } catch (_) {
      toast(I18n.t('retry_connection'), 'error');
      if (btn && document.getElementById('grace-retry-btn') === btn) {
        btn.disabled = false;
        btn.textContent = I18n.t('retry_registration');
      }
    }
  }

  function startGraceWatch() {
    if (graceWatchTimer) return;
    graceWatchTimer = setInterval(async function () {
      if (Router.current === 'splash' || Router.current === 'legal') return;
      if (graceWatchBusy) return;
      if (License.getSavedLicense()) {
        syncGraceBannerFromLocal();
        return;
      }
      const grace = License.getGraceInfo();
      if (!grace || !grace.active) {
        hideGraceBanner();
        stopGraceWatch();
        if (grace && grace.expired && Router.current !== 'license') {
          toast('La gracia de 24 h terminó. Conéctate a internet para registrar la prueba.', 'error');
          Router.replace('license');
        }
        return;
      }
      graceWatchBusy = true;
      try {
        const st = await License.registerOrGetStatus({ cacheOnly: true });
        if (st && st.ok && st.status === 'grace') {
          showGraceBanner(st.graceHoursLeft);
        } else {
          handleGraceRegistrationResult(st);
        }
      } catch (_) {
      } finally {
        graceWatchBusy = false;
      }
    }, graceRetryIntervalMs());
  }

  // ============ SPLASH ============
  Router.register('select-language', (root) => {
    const screen = el('section', 'screen-splash language-intro');
    const brand = el('h1', 'brand');
    brand.appendChild(document.createTextNode('EDU'));
    brand.appendChild(el('span', null, '-IPTV PRO'));
    screen.appendChild(brand);
    screen.appendChild(el('p', null, I18n.t('legal_intro')));
    const caption = el('h2', null, I18n.t('language'));
    screen.appendChild(caption);
    const choices = el('div', 'screen-language-picker');
    choices.setAttribute('role', 'group');
    choices.setAttribute('aria-label', I18n.t('language'));
    [['es', 'Español'], ['en', 'English'], ['pt', 'Português']].forEach(([code, name]) => {
      const button = el('button', 'btn language-choice');
      button.type = 'button';
      button.lang = code;
      button.textContent = name;
      if (code === I18n.language) button.setAttribute('data-initial-focus', '');
      button.addEventListener('click', () => {
        if (Router.current !== 'select-language') return;
        I18n.setLanguage(code);
        Router.replace('splash');
      });
      choices.appendChild(button);
    });
    screen.appendChild(choices);
    root.appendChild(screen);
  });

  Router.register('splash', (root, params) => {
    shortcutNoticeShown = false;
    const wrap = el('div', 'screen-splash');
    const brand = el('div', 'brand');
    brand.appendChild(document.createTextNode('EDU'));
    const sp = el('span'); sp.textContent = '-IPTV PRO'; brand.appendChild(sp);
    wrap.appendChild(brand);
    wrap.appendChild(el('div', 'tag', 'webOS · IPTV Player'));
    const version = el('div', 'splash-version', I18n.t('app_version').replace('{version}', License.APP_VERSION));
    wrap.appendChild(version);
    root.appendChild(wrap);
    try {
      const manifest = new XMLHttpRequest();
      manifest.open('GET', 'appinfo.json', true);
      manifest.onload = () => {
        try {
          const value = JSON.parse(manifest.responseText).version;
          if (typeof value === 'string') version.textContent = I18n.t('app_version').replace('{version}', value);
        } catch (_) {}
      };
      manifest.send();
    } catch (_) {}

    setTimeout(async () => {
      if (!Legal.isAccepted()) return Router.replace('legal');
      Store.loadAll();
      await Store.restoreSourceConnections();
      const initialSource = Store.getActiveSource();
      if (initialSource && initialSource.id) {
        await Store.loadSourceCatalogs(initialSource.id);
      } else {
        await Promise.all([
          Store.loadCachedCatalog('live'),
          Store.loadCachedCatalog('vod'),
          Store.loadCachedCatalog('series'),
          Store.loadCachedCategories('live'),
          Store.loadCachedCategories('vod'),
          Store.loadCachedCategories('series')
        ]);
      }
      // En el primer arranque (o tras reinstalar) se lee la MAC y se registra
      // o recupera la prueba de 15 días en el Worker. Sin red se aplica la
      // gracia local de 24 h solo si nunca hubo una licencia guardada.
      const lic = await License.registerOrGetStatus({ forceHardware: true });
      const allowed = !!(lic && lic.ok && (
        lic.status === 'licensed' || lic.status === 'trial' || lic.status === 'grace'
      ));
      if (!allowed) {
        hideGraceBanner();
        return Router.replace('license');
      }
      if (lic.status === 'grace') showGraceBanner(lic.graceHoursLeft);
      else hideGraceBanner();
      function continueStartup() {
        const startupSource = Store.getActiveSource();
        if (!startupSource) return Router.replace('login');
        Router.replace('home');
        if (startupSource.type === 'm3u' && !sourceNeedsConnection(startupSource) &&
            !CATALOG_KINDS.some(meta => Store.hasCatalog(meta.kind))) {
          refreshCatalog();
        }
        if (startupSource.type === 'xtream' && isAutoRefreshEnabled()) {
          setTimeout(function () {
            const cfgNow = Store.getActiveSource();
            if (cfgNow && cfgNow.id === startupSource.id) startBackgroundCatalogRefresh(cfgNow);
          }, 100);
        }
      }
      if (window.Welcome && (params.afterLegal || (!Store.getActiveSource() && !Welcome.isSeen()))) {
        return Router.replace('welcome', { onFinish: continueStartup });
      }
      continueStartup();
    }, 900);
  });

  // ============ LEGAL ============
  // ===== Desplazamiento del aviso legal con el D-Pad =====
  // Mismo patrón que el visor de Términos/Políticas: el listener va en
  // `document` (fase de captura) porque el sistema de foco no mueve el foco
  // nativo y los eventos de tecla llegan con destino en <body>, fuera del
  // árbol de la ruta. Sin esto, con el mando no se puede leer el texto.
  let legalScrollHandler = null;
  function removeLegalScrollHandler() {
    if (legalScrollHandler) {
      document.removeEventListener('keydown', legalScrollHandler, true);
      legalScrollHandler = null;
    }
  }

  Router.register('legal', (root) => {
    removeLegalScrollHandler(); // al re-renderizar (cambio de idioma), no acumular
    const wrap = el('div', 'legal-wrap');
    wrap.appendChild(el('h1', null, I18n.t('legal_title')));
    wrap.appendChild(el('p', null, I18n.t('legal_intro')));
    wrap.appendChild(el('p', null, I18n.t('legal_no_content')));
    wrap.appendChild(el('p', null, I18n.t('legal_responsibility')));
    wrap.appendChild(el('p', null, I18n.t('legal_no_affiliation')));

    wrap.appendChild(el('h2', null, I18n.t('legal_trial')));
    wrap.appendChild(el('p', null, I18n.t('legal_trial_registration')));
    wrap.appendChild(el('p', null, I18n.t('legal_trial_privacy')));
    wrap.appendChild(el('p', null, I18n.t('legal_contact')));

    const actions = el('div', 'legal-actions');
    const bA = el('button', 'btn primary', I18n.t('accept'));
    const bR = el('button', 'btn danger', I18n.t('reject'));
    bA.setAttribute('data-initial-focus', '');
    actions.appendChild(bA); actions.appendChild(bR);
    wrap.appendChild(actions);

    // ▲/▼ desplazan el texto para poder leer el aviso completo con el mando;
    // el foco se mantiene en los botones para que OK siga aceptando.
    function scrollLegalScreen(evt) {
      if (Router.current !== 'legal' || !wrap.isConnected) { removeLegalScrollHandler(); return; }
      const app = document.getElementById('app');
      if (!app) return;
      let amount = 0;
      if (evt.key === 'ArrowDown' || evt.keyCode === 40 || evt.keyCode === 20) amount = 180;
      else if (evt.key === 'ArrowUp' || evt.keyCode === 38 || evt.keyCode === 19) amount = -180;
      else if (evt.key === 'PageDown' || evt.keyCode === 34) amount = Math.max(240, app.clientHeight * 0.8);
      else if (evt.key === 'PageUp' || evt.keyCode === 33) amount = -Math.max(240, app.clientHeight * 0.8);
      if (!amount) return;
      app.scrollTop = Math.max(0, Math.min(app.scrollHeight - app.clientHeight, app.scrollTop + amount));
      evt.preventDefault();
      evt.stopPropagation();
    }
    legalScrollHandler = scrollLegalScreen;
    document.addEventListener('keydown', scrollLegalScreen, true);

    root.appendChild(wrap);

    bA.addEventListener('click', () => { Legal.accept(); Router.replace('splash', { afterLegal: true }); });
    bR.addEventListener('click', () => toast(I18n.t('must_accept'), 'error'));
  });

  // ============ LOGIN ============
  Router.register('login', (root, params) => {
    let mode = params.sourceMode || 'm3u';
    const reconnect = params.reconnectId && Store.getSourceById(params.reconnectId);

    function render() {
      params.sourceMode = mode;
      root.innerHTML = '';
      const wrap = el('div', 'login-wrap');
      wrap.appendChild(el('h1', null, I18n.t('connect_source')));
      if (reconnect) wrap.appendChild(el('p', null, I18n.t('source_reconnect')));

      const tabs = el('div', 'tabs');
      const tM = el('button', 'tab' + (mode === 'm3u' ? ' active' : ''), I18n.t('m3u_tab'));
      const tX = el('button', 'tab' + (mode === 'xtream' ? ' active' : ''), I18n.t('xtream_tab'));
      tabs.appendChild(tM); tabs.appendChild(tX);
      if (reconnect) tabs.style.display = 'none';
      wrap.appendChild(tabs);

      const form = el('div', 'source-manual-form');
      const err = el('div', 'form-error'); err.style.display = 'none';

      function field(label, id, type) {
        const f = el('div', 'field');
        const fieldLabel = el('label', null, label);
        fieldLabel.htmlFor = id;
        f.appendChild(fieldLabel);
        const i = el('input'); i.type = type; i.id = id; i.tabIndex = 0;
        i.autocomplete = 'off';
        i.autocapitalize = 'none';
        i.spellcheck = false;
        i.setAttribute('data-edit-on-ok', '');
        i.addEventListener('focus', () => Focus.setFocus(i));
        f.appendChild(i);
        return f;
      }

      if (mode === 'm3u') {
        form.appendChild(field(I18n.t('optional_name'), 'inpName', 'text'));
        form.appendChild(field(I18n.t('m3u_url'), 'inpUrl', 'text'));
      } else {
        form.appendChild(field(I18n.t('server_url'), 'inpServer', 'text'));
        form.appendChild(field(I18n.t('username'), 'inpUser', 'text'));
        form.appendChild(field(I18n.t('password'), 'inpPass', 'password'));
      }
      wrap.appendChild(form);
      wrap.appendChild(err);

      const actions = el('div', 'form-actions');
      const bC = el('button', 'btn primary', I18n.t('connect'));
      const bQr = el('button', 'btn focusable', I18n.t('qr_mobile'));
      bQr.type = 'button';
      bQr.tabIndex = 0;
      bQr.addEventListener('click', () => openRemoteQrModal());
      const bBack = el('button', 'btn', I18n.t('back'));
      const bExit = el('button', 'btn danger focusable', I18n.t('app_exit'));
      bExit.type = 'button';
      bExit.addEventListener('click', () => requestExitApp(bExit));
      actions.append(bC, bQr, bBack, bExit);
      wrap.appendChild(actions);
      root.appendChild(wrap);

      function switchMode(nextMode) {
        mode = nextMode;
        render();
        const first = root.querySelector('.source-manual-form input');
        if (first) Focus.setFocus(first);
      }
      tM.addEventListener('click', () => switchMode('m3u'));
      tX.addEventListener('click', () => switchMode('xtream'));
      bBack.addEventListener('click', () => { if (!Router.back()) requestExitApp(bBack); });
      form.addEventListener('keydown', evt => {
        const input = evt.target;
        if (input.tagName !== 'INPUT') return;
        // El teclado de webOS y la edición nativa conservan sus flechas y teclas.
        evt.stopPropagation();
        if (evt.isComposing || evt.keyCode === 229) return;
        const back = evt.key === 'Escape' || evt.keyCode === 461 || evt.keyCode === 10009;
        const done = evt.key === 'Enter' || evt.key === 'OK' || evt.keyCode === 13;
        if (!back && !done) return;
        evt.preventDefault();
        input.blur();
        const fields = Array.from(form.querySelectorAll('input'));
        Focus.setFocus(back ? input : (fields[fields.indexOf(input) + 1] || bC));
      });

      async function onConnect() {
        err.style.display = 'none';
        if (mode === 'm3u') {
          const name = (document.getElementById('inpName').value || '').trim();
          const url = (document.getElementById('inpUrl').value || '').trim();
          if (!Util.isValidHttpUrl(url)) return showErr(I18n.t('invalid_url'));

          if (Xtream.parseLink(url)) {
            bC.disabled = true; bC.textContent = I18n.t('xtream_authenticating');
            const xtreamLink = await authenticateXtreamPlaylist(url);
            if (!form.isConnected) return;
            if (xtreamLink) {
              await activateXtreamFromLogin(Object.assign(xtreamLink, {
                name: name || (reconnect && reconnect.name),
                reconnectId: reconnect ? reconnect.id : null,
                loadAll: true
              }));
              return;
            }
          }

          bC.disabled = true; bC.textContent = I18n.t('loading');
          const loaded = await loadM3UStreaming(url, function (progress) {
            if (progress.bytes) bC.textContent = I18n.t('loading_bytes').replace('{size}', () => formatBytes(progress.bytes));
          });
          if (!form.isConnected) return;
          bC.disabled = false; bC.textContent = I18n.t('connect');
          if (!loaded.ok) return showErr(loaded.message);
          if (!loaded.count) return showErr(I18n.t('invalid_channels'));

          const dup = Store.findDuplicateSource({ type: 'm3u', url: url });
          const source = {
            id: reconnect ? reconnect.id : Store.newSourceId('m3u'),
            type: 'm3u',
            name: name || (reconnect && reconnect.name) || (dup && dup.name) || hostLabel(url) || I18n.t('m3u_tab'),
            url: url
          };
          Store.resetCatalogs();
          resetAutoRefreshForSwitch();
          const { source: saved, persisted } = await Store.setActiveSource(source);
          await Store.setSourceCatalogs(saved.id, loaded.catalogs, loaded.categories);
          if (!dup && !reconnect) parentalRecommendationSource = saved.id;

          toast(persisted ? I18n.t('loaded_channels').replace('{count}', loaded.count) :
            I18n.t('source_session_only'), persisted ? 'success' : 'info');
          Router.replace('home');
        } else {
          const server = (document.getElementById('inpServer').value || '').trim();
          const user = (document.getElementById('inpUser').value || '').trim();
          const pass = form.querySelector('#inpPass').value;
          if (!server || !user || !pass) return showErr(I18n.t('fill_fields'));
          if (!Util.isValidHttpUrl(server)) return showErr(I18n.t('server_protocol'));

          bC.disabled = true; bC.textContent = I18n.t('authenticating');
          const cfg = { server, username: user, password: pass, output: 'm3u8' };
          const auth = await Xtream.authenticate(cfg);
          if (!form.isConnected) return;
          bC.disabled = false; bC.textContent = I18n.t('connect');
          if (!auth.ok) return showErr(auth.message);

          const passInput = form.querySelector('#inpPass');
          if (passInput) passInput.value = '';
          await activateXtreamFromLogin({
            server: server,
            username: user,
            password: pass,
            name: reconnect ? reconnect.name : '',
            reconnectId: reconnect ? reconnect.id : null,
            loadAll: true,
            output: resolveXtreamOutput(auth, '')
          });
        }
      }

      function showErr(m) { err.textContent = m; err.style.display = 'block'; }
      bC.addEventListener('click', () => {
        if (bC.disabled) return;
        onConnect().catch(() => {
          if (!form.isConnected) return;
          bC.disabled = false;
          bC.textContent = I18n.t('connect');
          showErr(I18n.t('source_connect_failed'));
          Focus.setFocus(bC);
        });
      });
    }

    render();
  });

  // ============ MIS LISTAS (MULTI-FUENTE) ============
  Router.register('sources', (root) => {
    root.appendChild(topbar('Mis listas'));
    root.appendChild(navBar('sources', [
      { name: '← ' + I18n.t('back'), back: true, fallback: 'home' },
      { name: I18n.t('settings'), route: 'settings' }
    ]));

    const wrap = el('div', 'home-section sources-wrap');
    wrap.appendChild(el('h2', null, I18n.t('my_iptv')));
    wrap.appendChild(el('p', 'sources-hint',
      I18n.t('playlist_manage_hint')));

    const toolbar = el('div', 'sources-toolbar');
    const addBtn = el('button', 'btn primary focusable', I18n.t('playlist_add'));
    addBtn.type = 'button';
    addBtn.tabIndex = 0;
    addBtn.addEventListener('click', () => Router.go('login'));
    const qrBtn = el('button', 'btn focusable', I18n.t('qr_mobile'));
    qrBtn.type = 'button';
    qrBtn.tabIndex = 0;
    qrBtn.addEventListener('click', () => openRemoteQrModal());
    toolbar.appendChild(addBtn);
    toolbar.appendChild(qrBtn);
    wrap.appendChild(toolbar);

    const sources = Store.listSources();
    const activeId = (Store.getActiveSource() || {}).id || null;
    if (!sources.length) {
      const empty = el('div', 'empty-state sources-empty');
      empty.appendChild(el('div', 'empty-state-title', I18n.t('playlist_empty')));
      empty.appendChild(el('div', 'empty-state-text', I18n.t('playlist_empty_hint')));
      const emptyAdd = el('button', 'btn primary focusable empty-action', I18n.t('playlist_add'));
      emptyAdd.type = 'button';
      emptyAdd.addEventListener('click', () => Router.go('login'));
      empty.appendChild(emptyAdd);
      wrap.appendChild(empty);
      root.appendChild(wrap);
      return;
    }

    const list = el('div', 'sources-list');
    sources.forEach(function (src) {
      const isActive = src.id === activeId;
      const item = el('div', 'source-item' + (isActive ? ' is-active' : ''));
      item.id = 'source-item-' + src.id;
      item.setAttribute('data-source-id', src.id);

      const info = el('div', 'source-info');
      const titleRow = el('div', 'source-title-row');
      titleRow.appendChild(el('div', 'source-name', sourceDisplayName(src)));
      titleRow.appendChild(el('span', 'source-type', src.type === 'xtream' ? 'XTREAM' : 'M3U'));
      if (isActive) titleRow.appendChild(el('span', 'source-active-badge', I18n.t('playlist_active')));
      info.appendChild(titleRow);
      item.appendChild(info);

      const acts = el('div', 'source-actions');
      const activateBtn = el('button',
        'btn focusable' + (!isActive ? ' primary' : ''),
        isActive ? I18n.t('playlist_active') : I18n.t('playlist_activate'));
      activateBtn.type = 'button';
      activateBtn.tabIndex = 0;
      if (isActive && !sourceNeedsConnection(src)) {
        activateBtn.disabled = true;
      } else {
        activateBtn.addEventListener('click', async function () {
          const ok = await switchToSource(src.id);
          if (ok) toast(I18n.t('playlist_activated').replace('{name}', () => sourceDisplayName(src)), 'success');
        });
      }
      acts.appendChild(activateBtn);

      const renameBtn = el('button', 'btn focusable', I18n.t('playlist_rename_action'));
      renameBtn.type = 'button';
      renameBtn.tabIndex = 0;
      renameBtn.addEventListener('click', function () {
        openSourceDialog({
          title: I18n.t('playlist_rename'),
          input: true,
          inputLabel: I18n.t('playlist_name'),
          inputValue: sourceDisplayName(src),
          confirmLabel: 'Guardar',
          emptyError: I18n.t('playlist_name_required'),
          onConfirm: function (value) {
            Store.renameSource(src.id, value);
            Router.replace('sources');
            toast(I18n.t('playlist_renamed'), 'success');
          }
        });
      });
      acts.appendChild(renameBtn);

      const deleteBtn = el('button', 'btn danger focusable', I18n.t('playlist_delete_action'));
      deleteBtn.type = 'button';
      deleteBtn.tabIndex = 0;
      deleteBtn.addEventListener('click', function () {
        openSourceDialog({
          title: I18n.t('playlist_delete'),
          message: I18n.t('playlist_delete_message').replace('{name}', () => sourceDisplayName(src)),
          danger: true,
          confirmLabel: I18n.t('playlist_delete_action'),
          onConfirm: async function () {
            const result = await Store.removeSource(src.id);
            if (!result || !result.ok) {
              toast(I18n.t('playlist_delete_failed'), 'error');
              return;
            }
            if (!Store.getActiveSource()) {
              Store.resetCatalogs();
              Router.replace('login');
            } else if (result.replacedActive && Store.getActiveSource().id === result.active.id) {
              if (await switchToSource(result.active.id, { openModalIfEmpty: false })) {
                if (result.active.type === 'xtream') startBackgroundCatalogRefresh(result.active);
                else if (result.active.type === 'm3u') refreshCatalog();
              }
            } else {
              Router.replace('sources');
            }
            toast(I18n.t('playlist_deleted_named').replace('{name}', () => sourceDisplayName(src)), 'success');
          }
        });
      });
      acts.appendChild(deleteBtn);

      item.appendChild(acts);
      list.appendChild(item);
    });
    wrap.appendChild(list);
    root.appendChild(wrap);
  });

  function getItemImage(it) {
    if (!it) return '';
    return it.stream_icon || it.cover || it.poster || (it.attrs && it.attrs['tvg-logo']) || it.backdrop_path || '';
  }

  function getItemQualityBadge(it) {
    const name = ((it && it.name) || '').toUpperCase();
    if (name.includes('4K') || name.includes('UHD')) return '4K';
    if (name.includes('FHD') || name.includes('1080')) return 'FHD';
    return 'HD';
  }

  function createStreamCard(opts) {
    const c = el('div', 'stream-card' + (opts.isLive ? ' is-live' : ''));
    c.tabIndex = 0;

    const poster = el('div', 'card-poster');
    const titleText = opts.title || 'Sin nombre';
    const fallback = el('div', 'card-poster-fallback', titleText.slice(0, 2).toUpperCase());

    if (opts.image) {
      const img = document.createElement('img');
      img.src = opts.image;
      img.alt = titleText;
      img.loading = 'lazy';
      img.onerror = function () {
        img.remove();
        poster.appendChild(fallback);
      };
      poster.appendChild(img);
    } else {
      poster.appendChild(fallback);
    }

    const badges = el('div', 'card-badges');
    if (opts.typeBadge) {
      badges.appendChild(el('span', 'badge ' + (opts.isLive ? 'badge-live' : 'badge-vod'), opts.typeBadge));
    }
    if (opts.qualityBadge) {
      badges.appendChild(el('span', 'badge badge-hd', opts.qualityBadge));
    }
    poster.appendChild(badges);

    const prog = opts.progress || (opts.key ? Store.getProgress(opts.key) : null);
    if (prog && prog.dur > 0 && prog.pos > 0) {
      const pct = Math.min(100, Math.max(2, Math.round((prog.pos / prog.dur) * 100)));
      const bar = el('div', 'card-progress');
      const fill = el('div', 'card-progress-fill');
      fill.style.width = pct + '%';
      bar.appendChild(fill);
      poster.appendChild(bar);
    }

    const body = el('div', 'card-body');
    body.appendChild(el('div', 'card-title', titleText));
    body.appendChild(el('div', 'card-meta', opts.meta || ''));

    c.appendChild(poster);
    c.appendChild(body);
    if (opts.onClick) c.addEventListener('click', opts.onClick);
    return c;
  }

  function buildHeroBanner(cont, liveItems, vodItems, seriesItems) {
    let heroData = null;

    if (cont && cont.length) {
      const topCont = cont[0];
      const allVod = vodItems || [];
      const foundVod = allVod.find(it => ('vod:' + (it.stream_id || it.url)) === topCont.key);
      if (foundVod) {
        heroData = {
          title: foundVod.name,
          meta: (foundVod.category_name || I18n.t('home_movie_fallback')) + ' · ' +
            I18n.t('home_minutes_watched').replace('{value}', Math.floor(topCont.pos / 60)),
          image: getItemImage(foundVod),
          badge: 'VOD',
          quality: getItemQualityBadge(foundVod),
          btnLabel: I18n.t('continue_watching_label'),
          go: () => showMovieDetail(foundVod, topCont.key)
        };
      }
    }

    if (!heroData && vodItems && vodItems.length) {
      const feat = vodItems.find(it => getItemImage(it)) || vodItems[0];
      heroData = {
        title: feat.name || 'Destacado VOD',
        meta: feat.category_name || (feat.attrs && feat.attrs['group-title']) || 'Película destacada',
        image: getItemImage(feat),
        badge: 'VOD',
        quality: getItemQualityBadge(feat),
        btnLabel: I18n.t('movie_details'),
        go: () => showMovieDetail(feat)
      };
    }

    if (!heroData && liveItems && liveItems.length) {
      const feat = liveItems.find(it => getItemImage(it)) || liveItems[0];
      const cfg = Store.getActiveSource();
      const candidates = getPlaybackCandidates('live', feat, cfg);
      heroData = {
        title: feat.name || 'TV en Vivo',
        meta: feat.category_name || (feat.attrs && feat.attrs['group-title']) || 'Transmisión en directo',
        image: getItemImage(feat),
        badge: 'LIVE',
        quality: getItemQualityBadge(feat),
        btnLabel: I18n.t('watch_live'),
        go: () => candidates.length && openPlayer({ url: candidates[0], candidates: candidates, title: feat.name, key: 'live:' + (feat.stream_id || feat.url) })
      };
    }

    if (!heroData && seriesItems && seriesItems.length) {
      const feat = seriesItems[0];
      heroData = {
        title: feat.name || 'Serie destacada',
        meta: feat.category_name || 'Serie',
        image: getItemImage(feat),
        badge: 'VOD',
        quality: getItemQualityBadge(feat),
        btnLabel: '▶ Ver serie',
        go: () => openSeriesDetail(feat)
      };
    }

    if (!heroData) return null;

    const banner = el('div', 'hero-banner');
    if (heroData.image) {
      const bg = el('div', 'hero-bg');
      bg.style.backgroundImage = `url("${heroData.image}")`;
      banner.appendChild(bg);
    }
    banner.appendChild(el('div', 'hero-overlay'));

    const content = el('div', 'hero-content');
    const badges = el('div', 'hero-badges');
    badges.appendChild(el('span', 'badge ' + (heroData.badge === 'LIVE' ? 'badge-live' : 'badge-vod'), heroData.badge));
    badges.appendChild(el('span', 'badge badge-hd', heroData.quality));
    content.appendChild(badges);

    content.appendChild(el('h1', 'hero-title', heroData.title));
    content.appendChild(el('div', 'hero-meta', heroData.meta));

    const playBtn = el('button', 'hero-play-btn', heroData.btnLabel);
    playBtn.tabIndex = 0;
    playBtn.addEventListener('click', heroData.go);
    content.appendChild(playBtn);

    banner.appendChild(content);
    return banner;
  }

  // ============ HOME ============
  let shortcutNoticeShown = false;
  let parentalRecommendationSource = null;
  const SHORTCUT_NOTICE_OPT_OUT = 'eduwebos.catalogShortcutsHidden';

  function showParentalRecommendation() {
    const source = Store.getActiveSource();
    if (!source || source.id !== parentalRecommendationSource ||
        Router.current !== 'home' || document.querySelector('#modal-root > *')) return;
    parentalRecommendationSource = null;
    const config = Store.getParental();
    if (config.enabled && config.pinHash) return;
    openConfirmModal({
      kind: 'parental-recommendation',
      title: I18n.t('parental_recommend_title'),
      message: I18n.t('parental_recommend_message'),
      confirmLabel: I18n.t('configure_pin'),
      cancelLabel: I18n.t('parental_recommend_later'),
      onConfirm: () => Router.go('settings', { focusParentalPin: true }),
      onClose: () => setTimeout(showShortcutNotice, 100)
    });
  }

  function showShortcutNotice() {
    if (shortcutNoticeShown || Router.current !== 'home' || document.querySelector('#modal-root > *')) return;
    try { if (localStorage.getItem(SHORTCUT_NOTICE_OPT_OUT) === '1') return; } catch (_) {}
    shortcutNoticeShown = true;
    const checkbox = el('button', 'btn focusable shortcut-notice-check');
    checkbox.type = 'button';
    checkbox.setAttribute('role', 'checkbox');
    checkbox.setAttribute('aria-checked', 'false');
    checkbox.textContent = I18n.t('catalog_shortcuts_opt_out');
    checkbox.addEventListener('click', () => {
      const checked = checkbox.getAttribute('aria-checked') !== 'true';
      checkbox.setAttribute('aria-checked', String(checked));
      try {
        if (checked) localStorage.setItem(SHORTCUT_NOTICE_OPT_OUT, '1');
        else localStorage.removeItem(SHORTCUT_NOTICE_OPT_OUT);
      } catch (_) {}
    });
    const content = el('div', 'shortcut-notice-content');
    const remote = el('img', 'shortcut-notice-remote');
    remote.src = 'assets/shortcut-remote.png';
    remote.alt = '';
    const guide = el('div', 'shortcut-notice-guide');
    guide.appendChild(el('p', 'shortcut-notice-intro', I18n.t('catalog_shortcuts_intro')));
    const entries = [
      ['live', '1', 'live_tv', 'catalog_shortcuts_live_description'],
      ['vod', '2', 'movies', 'catalog_shortcuts_vod_description'],
      ['series', '3', 'series', 'catalog_shortcuts_series_description']
    ];
    const rows = new Map();
    entries.forEach(([route, number, title, description]) => {
      const row = el('div', 'shortcut-notice-row');
      const text = el('div');
      text.append(el('strong', null, I18n.t(title)), el('span', null, I18n.t(description)));
      row.append(el('kbd', null, number), text);
      guide.appendChild(row);
      rows.set(route, row);
    });
    const feedback = el('p', 'shortcut-notice-feedback');
    feedback.setAttribute('aria-live', 'polite');
    guide.append(feedback, checkbox);
    content.append(remote, guide);
    let destination = null;
    const dialog = openConfirmModal({
      kind: 'shortcut-notice',
      title: I18n.t('catalog_shortcuts_title'),
      extra: content,
      confirmLabel: I18n.t('accept'),
      cancelLabel: I18n.t('close'),
      returnFocus: document.querySelector('#app .focused'),
      onConfirm: () => {
        if (destination) Router.go(destination);
        else Focus.initial();
      }
    });
    dialog._selectShortcut = route => {
      destination = route;
      const label = I18n.t(({ live: 'live_tv', vod: 'movies', series: 'series' })[route]);
      feedback.textContent = I18n.t('catalog_shortcuts_destination').replace('{section}', label);
      rows.forEach((row, key) => row.classList.toggle('is-selected', key === route));
      Focus.setFocus(dialog.querySelector('.confirm-ok'));
    };
  }

  Router.register('home', (root) => {
    const src = Store.getActiveSource();
    root.appendChild(topbar(src ? sourceDisplayName(src) : '', refreshCatalog));
    if (parentalRecommendationSource) setTimeout(showParentalRecommendation, 0);
    if (!shortcutNoticeShown) setTimeout(showShortcutNotice, 800);
    if (src && sourceNeedsConnection(src)) {
      const reconnect = el('button', 'btn focusable', I18n.t('source_reconnect'));
      reconnect.type = 'button';
      reconnect.addEventListener('click', () => reconnectSource(src, false));
      root.appendChild(reconnect);
    }

    const liveItems = alphabeticLive(visibleCatalog('live'));
    const vodItems = visibleCatalog('vod');
    const seriesItems = visibleCatalog('series');
    const liveCount = liveItems.length;
    const vodCount = vodItems.length;
    const seriesCount = seriesItems.length;
    const totalCount = liveCount + vodCount + seriesCount;
    const catalogSummary = I18n.t('catalog') + ': ' +
      liveCount + ' ' + I18n.t('live_channels') + ' · ' +
      vodCount + ' ' + I18n.t('movies_count') + ' · ' +
      seriesCount + ' ' + I18n.t('series_count');
    const xtreamSource = !!(src && src.type === 'xtream');
    const missingKinds = CATALOG_KINDS.filter(function (m) { return !Store.hasCatalog(m.kind); });

    if (xtreamSource) {
      const summary = el('div', 'catalog-summary catalog-summary-row');
      summary.appendChild(el('span', null, totalCount > 0
        ? catalogSummary
        : I18n.t('catalog_pending')));
      if (missingKinds.length) {
        const openBtn = el('button', 'btn primary focusable catalog-open-btn',
          totalCount > 0 ? I18n.t('load_sections') : I18n.t('load_catalog'));
        openBtn.type = 'button';
        openBtn.tabIndex = 0;
        openBtn.addEventListener('click', function () { openCatalogLoadingModal(); });
        summary.appendChild(openBtn);
      }
      root.appendChild(summary);
    } else if (totalCount > 0) {
      root.appendChild(el('div', 'catalog-summary',
        catalogSummary));
    }
    root.appendChild(navBar('home', [
      { name: I18n.t('home'), route: 'home' },
      { name: I18n.t('live'), route: 'live' },
      { name: I18n.t('movies'), route: 'vod' },
      { name: I18n.t('series'), route: 'series' },
      { name: I18n.t('my_lists'), route: 'sources' },
      { name: I18n.t('settings'), route: 'settings' }
    ]));

    const cont = Store.listContinueWatching(8);
    const hero = buildHeroBanner(cont, liveItems, vodItems, seriesItems);
    if (hero) root.appendChild(hero);

    if (cont.length) {
      const s = el('div', 'home-section');
      s.appendChild(el('h2', null, I18n.t('continue_watching')));
      const row = el('div', 'carousel-row');
      cont.forEach(p => {
        const foundVod = vodItems.find(it => ('vod:' + (it.stream_id || it.url)) === p.key);
        const foundLive = liveItems.find(it => ('live:' + (it.stream_id || it.url)) === p.key);
        const matched = foundVod || foundLive;
        const isLive = !!foundLive;
        const title = matched ? matched.name : p.key;
        const meta = Math.floor(p.pos / 60) + ' min';
        const c = createStreamCard({
          key: p.key,
          title,
          meta,
          image: getItemImage(matched),
          isLive,
          typeBadge: isLive ? 'LIVE' : 'VOD',
          qualityBadge: getItemQualityBadge(matched),
          progress: p,
          onClick: () => {
            if (foundVod) {
              showMovieDetail(foundVod, p.key);
            } else if (foundLive) {
              const cfg = Store.getActiveSource();
              const candidates = getPlaybackCandidates('live', foundLive, cfg);
              if (candidates.length) openPlayer({ url: candidates[0], candidates: candidates, title: foundLive.name, key: p.key });
            }
          }
        });
        row.appendChild(c);
      });
      s.appendChild(row);
      root.appendChild(s);
    }

    root.appendChild(sectionRow(I18n.t('live_tv'), 'live', (it) => ({
      key: 'live:' + (it.stream_id || it.url),
      title: it.name,
      isLive: true,
      typeBadge: 'LIVE',
      go: () => {
        const cfg = Store.getActiveSource();
        const candidates = getPlaybackCandidates('live', it, cfg);
        if (candidates.length) openPlayer({ url: candidates[0], candidates: candidates, title: it.name, key: 'live:' + (it.stream_id || it.url) });
      }
    })));

    root.appendChild(sectionRow(I18n.t('movies'), 'vod', (it) => ({
      key: 'vod:' + (it.stream_id || it.url),
      title: it.name,
      isLive: false,
      typeBadge: 'VOD',
      go: () => showMovieDetail(it)
    })));

    root.appendChild(sectionRow(I18n.t('series'), 'series', (it) => ({
      key: 'series:' + (it.series_id || it.url),
      title: it.name,
      isLive: false,
      typeBadge: 'VOD',
      go: () => openSeriesDetail(it)
    })));
  });

  function sectionRow(title, kind, mapFn) {
    const s = el('div', 'home-section');
    s.appendChild(el('h2', null, title));
    const row = el('div', 'carousel-row');
    const catalog = visibleCatalog(kind);
    const items = kind === 'live' ? alphabeticLive(catalog) : catalog;
    if (!items.length) {
      if (!Store.hasCatalog(kind)) {
        const src = Store.getActiveSource();
        const meta = catalogMeta(kind);
        const box = el('div', 'empty-state', I18n.t('section_not_loaded'));
        if (src && src.type === 'xtream') {
          const b = el('button', 'btn primary focusable catalog-open-btn empty-action', I18n.t(meta.action));
          b.type = 'button';
          b.tabIndex = 0;
          b.addEventListener('click', function () { openCatalogLoadingModal({ focusKind: kind }); });
          box.appendChild(b);
        }
        row.appendChild(box);
      } else {
        row.appendChild(el('div', 'empty-state', I18n.t('connect_valid_source')));
      }
      s.appendChild(row);
      return s;
    }
    items.slice(0, 14).forEach(it => {
      const m = mapFn(it);
      const c = createStreamCard({
        key: m.key,
        title: it.name || 'Sin nombre',
        meta: (it.category_name || (it.attrs && it.attrs['group-title'])) || '',
        image: getItemImage(it),
        isLive: !!m.isLive,
        typeBadge: m.typeBadge,
        qualityBadge: getItemQualityBadge(it),
        onClick: m.go
      });
      row.appendChild(c);
    });
    s.appendChild(row);
    return s;
  }

  function createPlayerControls(box, onStop, options) {
    const isLive = !!(options && options.live);
    let hideTimer = null;
    let progressTimer = null;
    let isDragging = false;
    let trackMenu = null;
    let menuOpen = false;
    let audioMenuSignature = null;
    let trackMenuBack = null;
    let lastFocusBeforeMenu = null;
    let externalSubtitles = [];
    let externalSubtitleTrack = null;
    let selectedExternalSubtitle = null;
    let embeddedProbe = null;
    let stopEmbeddedSubtitles = null;
    let subtitleRequest = 0;
    let extrasPending = !!options.extras;
    let hlsCheck = '';
    if (options.extras) {
      options.extras.then(extras => {
        extrasPending = false;
        externalSubtitles = extras.subtitles;
        return extras.hls;
      }).then(result => { hlsCheck = result; }, () => { extrasPending = false; });
    }
    let diagPanel = null;
    let diagOpen = false;
    let diagTimer = null;

    // Contenedor principal OSD premium
    const osd = el('div', 'player-osd-premium');
    box.appendChild(osd);

    // Barra de progreso superior
    const topBar = el('div', 'osd-top-bar');
    const progress = el('div', 'osd-progress');
    if (isLive) progress.classList.add('live-indicator');
    topBar.appendChild(progress);
    osd.appendChild(topBar);

    // Etiqueta LIVE (solo canales en vivo)
    if (isLive) {
      const liveBadge = el('div', 'osd-live-badge');
      const dot = el('span', 'live-dot');
      liveBadge.appendChild(dot);
      liveBadge.appendChild(document.createTextNode('EN VIVO'));
      osd.appendChild(liveBadge);
    }

    // Panel inferior de controles
    const panel = el('div', 'osd-bottom-panel');
    osd.appendChild(panel);

    // ---- Izquierda: información del contenido ----
    const info = el('div', 'osd-info');
    const thumb = el('div', 'osd-info-thumb');
    const thumbEmpty = el('div', 'osd-info-thumb-empty', 'NA');
    thumb.appendChild(thumbEmpty);
    info.appendChild(thumb);

    const infoText = el('div', 'osd-info-text');
    const titleEl = el('div', 'osd-info-title', options.title || '');
    const metaEl = el('div', 'osd-info-meta');
    const typeChip = el('span', 'chip' + (isLive ? ' live' : ''), isLive ? 'LIVE' : 'VOD');
    metaEl.appendChild(typeChip);
    if (isLive) {
      metaEl.appendChild(document.createTextNode('  ·  '));
      metaEl.appendChild(el('span', 'chip', 'HD'));
      infoText.appendChild(titleEl);
    }
    infoText.appendChild(metaEl);
    info.appendChild(infoText);
    panel.appendChild(info);

    // ---- Centro: barra de progreso y tiempo ----
    const center = el('div', 'osd-center');
    const timeRow = el('div', 'osd-time-row');
    const curTime = el('span', 'time-current', '00:00');
    const sep = document.createTextNode(' / ');
    const totTime = el('span', 'time-total', '00:00');
    timeRow.appendChild(curTime);
    timeRow.appendChild(sep);
    timeRow.appendChild(totTime);
    center.appendChild(timeRow);

    const range = el('input');
    range.type = 'range';
    range.min = '0';
    range.max = '100';
    range.value = '0';
    range.className = 'osd-range';
    if (isLive) range.style.display = 'none';
    center.appendChild(range);
    panel.appendChild(center);

    // ---- Derecha: botones de control ----
    const controls = el('div', 'osd-controls');

    function osdBtn(label, iconHtml, primary, cls) {
      const b = el('button', 'osd-btn' + (primary ? ' primary' : '') + (cls ? ' ' + cls : ''));
      b.type = 'button';
      b.tabIndex = 0;
      b.setAttribute('aria-label', label);
      b.setAttribute('title', label);
      b.innerHTML = iconHtml;
      return b;
    }

    const backIcon = '<svg class="osd-icon-skip-back" viewBox="0 0 48 48" aria-hidden="true"><path d="M28 10 14 24l14 14V34h14V14H28z"/></svg>';
    const forwardIcon = '<svg class="osd-icon-skip-forward" viewBox="0 0 48 48" aria-hidden="true"><path d="m20 10 14 14-14 14v-8H6V14h14z"/></svg>';
    const playIcon = '<svg class="osd-icon-play" viewBox="0 0 48 48" aria-hidden="true"><path d="M13 9v30l26-15z"/></svg>';
    const pauseIcon = '<svg class="osd-icon-pause" viewBox="0 0 48 48" aria-hidden="true"><path d="M12 9h8v30h-8zm16 0h8v30h-8z"/></svg>';
    const stopIcon = '<svg class="osd-icon-stop" viewBox="0 0 48 48" aria-hidden="true"><rect x="11" y="11" width="26" height="26" rx="2"/></svg>';
    const fullIcon = '<svg class="osd-icon-full" viewBox="0 0 48 48" aria-hidden="true"><path d="M8 8h13v6H14v7H8zm19 0h13v13h-6v-7h-7zm-19 19h6v7h7v6H8zm25 0h6v13H27v-6h7z"/></svg>';

    const bBack = osdBtn(I18n.t('ui_skip_back'), backIcon, false);
    const bPlay = osdBtn(I18n.t('ui_play_pause'), playIcon + pauseIcon, true);
    const bForward = osdBtn(I18n.t('ui_skip_forward'), forwardIcon, false);
    const bStop = osdBtn(I18n.t('ui_stop'), stopIcon, false);
    const bFull = osdBtn(I18n.t('ui_fullscreen'), fullIcon, false);

    const volumeIcon = '<svg class="osd-icon-volume" viewBox="0 0 48 48" aria-hidden="true"><path d="M6 18v12h8l10 8V10L14 18H6zm20.5 6a8.5 8.5 0 0 0-4.5-7.5v15a8.5 8.5 0 0 0 4.5-7.5zM22 4.8v4.1a15 15 0 0 1 0 30.2v4.1A19 19 0 0 0 22 4.8z"/></svg>';
    const mutedIcon = '<svg class="osd-icon-muted" viewBox="0 0 48 48" aria-hidden="true"><path d="M6 18v12h8l10 8V10L14 18H6zm22.8 6 6.6-6.6-2.8-2.8-6.6 6.6-6.6-6.6-2.8 2.8 6.6 6.6-6.6 6.6 2.8 2.8 6.6-6.6 6.6 6.6 2.8-2.8-6.6-6.6z"/></svg>';
    const audioIcon = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9v6h4l5 4V5L8 9H4zm12 0a4 4 0 0 1 0 6v-2a2 2 0 0 0 0-2V9zm2-3a8 8 0 0 1 0 12v-2a6 6 0 0 0 0-8V6z"/></svg>';
    const subIcon = '<span class="osd-btn-label" aria-hidden="true">CC</span>';
    let bMute = null;
    let bAudio = null;
    let bSubtitles = null;
    let bInfo = null;
    let vodMetadata = null;
    if (!isLive) {
      const header = el('div', 'osd-vod-header');
      const back = osdBtn(I18n.t('back'),
        '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 11H7.8l5.6-5.6L12 4l-8 8 8 8 1.4-1.4L7.8 13H20z"/></svg>',
        false);
      back.addEventListener('click', () => bStop.click());
      vodMetadata = el('div', 'osd-vod-metadata');
      header.append(back, titleEl, vodMetadata);
      osd.appendChild(header);
      bMute = osdBtn(I18n.t('ui_mute'), volumeIcon + mutedIcon, false, 'osd-btn-mute');
      bAudio = osdBtn(I18n.t('vod_audio'), audioIcon, false, 'osd-vod-track');
      bAudio.appendChild(el('span', null, I18n.t('vod_audio')));
      bSubtitles = osdBtn(I18n.t('vod_subtitles'), subIcon, false, 'osd-vod-track');
      bSubtitles.appendChild(el('span', null, I18n.t('vod_subtitles')));
      bInfo = osdBtn('Diagnóstico de audio', '<span class="osd-btn-label" aria-hidden="true">INFO</span>', false, 'osd-btn-info');
      bAudio.setAttribute('aria-haspopup', 'true');
      bSubtitles.setAttribute('aria-haspopup', 'true');
    }

    function updatePlayIcon() {
      const paused = !!(Player.isPaused && Player.isPaused());
      bPlay.classList.toggle('is-playing', !paused);
    }

    bBack.addEventListener('click', () => { Player.seek(-10); showOsdPanel(); });
    bPlay.addEventListener('click', () => { Player.togglePlay(); setTimeout(updatePlayIcon, 0); showOsdPanel(); });
    bForward.addEventListener('click', () => { Player.seek(10); showOsdPanel(); });
    if (bMute) {
      bMute.addEventListener('click', () => {
        if (window.Player && Player.toggleMuted) Player.toggleMuted();
        refreshVodControls();
        showOsdPanel();
      });
      bAudio.addEventListener('click', () => openTrackMenu('audio', bAudio));
      bSubtitles.addEventListener('click', () => openTrackMenu('subtitle', bSubtitles));
      bInfo.addEventListener('click', toggleAudioDiag);
    }
    function stopPlayback() {
      dismissTrackMenu(false);
      closeAudioDiag();
      if (isLive) cancelLiveExpandPrompt(false);
      setPlayerExpanded(box, false);
      Player.stop();
      if (onStop) onStop();
    }
    bStop.addEventListener('click', () => {
      if (box.classList.contains('is-expanded')) confirmStopFullscreen(stopPlayback, bStop);
      else stopPlayback();
    });
    bFull.addEventListener('click', () => {
      setPlayerExpanded(box, !box.classList.contains('is-expanded'));
      showOsdPanel();
    });

    function updateFullscreenIcon(expanded) {
      const on = typeof expanded === 'boolean' ? expanded : box.classList.contains('is-expanded');
      bFull.setAttribute('aria-label', on ? I18n.t('ui_exit_fullscreen') : I18n.t('ui_fullscreen'));
      bFull.setAttribute('title', on ? I18n.t('ui_exit_fullscreen') : I18n.t('ui_fullscreen'));
    }

    if (!isLive) {
      controls.appendChild(bBack);
      controls.appendChild(bPlay);
      controls.appendChild(bForward);
      controls.appendChild(bMute);
      const tracks = el('div', 'osd-vod-tracks');
      tracks.append(bSubtitles, bAudio);
      info.appendChild(tracks);
      controls.appendChild(bInfo);
    } else {
      controls.appendChild(bPlay);
    }
    controls.appendChild(bStop);
    controls.appendChild(bFull);
    panel.appendChild(controls);

    // ---- Lógica del slider de tiempo (VOD) ----
    if (!isLive && range) {
      range.addEventListener('input', () => { isDragging = true; });
      range.addEventListener('change', (e) => {
        const video = document.querySelector('video');
        if (video && video.duration && isFinite(video.duration)) {
          const seekTime = (parseFloat(range.value) / 100) * video.duration;
          video.currentTime = seekTime;
        }
        isDragging = false;
        showOsdPanel();
      });
    }

    function showOsdPanel() {
      refreshVodControls();
      osd.classList.add('visible');
      panel.classList.add('visible');
      clearTimeout(hideTimer);
      hideTimer = setTimeout(() => {
        if (menuOpen) return;
        osd.classList.remove('visible');
        panel.classList.remove('visible');
      }, 4000);
    }

    function dismissTrackMenu(restoreFocus) {
      if (!menuOpen) return false;
      menuOpen = false;
      audioMenuSignature = null;
      if (trackMenu) {
        trackMenu.style.display = 'none';
        trackMenu.innerHTML = '';
      }
      const back = lastFocusBeforeMenu || trackMenuBack;
      lastFocusBeforeMenu = null;
      if (restoreFocus !== false && back && document.body.contains(back) && window.Focus && Focus.setFocus) {
        try { Focus.setFocus(back); } catch (_) {}
      }
      return true;
    }

    function closeTrackMenu() {
      let wasOpen = dismissTrackMenu(true);
      if (diagOpen) { closeAudioDiag(); wasOpen = true; }
      if (wasOpen) showOsdPanel();
      return wasOpen;
    }

    function ensureTrackMenu() {
      if (trackMenu) return trackMenu;
      trackMenu = el('div', 'osd-track-menu');
      trackMenu.style.display = 'none';
      trackMenu.setAttribute('role', 'menu');
      trackMenu.addEventListener('keydown', (evt) => {
        if (!menuOpen) return;
        const key = evt.key;
        const code = evt.keyCode;
        if (key === 'ArrowUp' || key === 'ArrowDown' || code === 38 || code === 40) {
          const opts = Array.from(trackMenu.querySelectorAll('.osd-track-option'));
          if (!opts.length) return;
          const cur = document.querySelector('.focused');
          let idx = opts.indexOf(cur);
          if (idx < 0) idx = 0;
          else idx = Math.max(0, Math.min(opts.length - 1, idx + ((key === 'ArrowDown' || code === 40) ? 1 : -1)));
          if (window.Focus && Focus.setFocus) Focus.setFocus(opts[idx]);
          evt.preventDefault();
          evt.stopPropagation();
          return;
        }
        if (key === 'ArrowLeft' || key === 'ArrowRight' || code === 37 || code === 39 || code === 412 || code === 417) {
          evt.preventDefault();
          evt.stopPropagation();
        }
      });
      box.appendChild(trackMenu);
      return trackMenu;
    }

    async function openTrackMenu(kind, openerBtn) {
      if (isLive || !window.Player || !Player.getTrackState) return;
      const request = ++subtitleRequest;
      let state = Player.getTrackState();
      if (!state) return;
      const video = box.querySelector('video');
      let embedded = [];
      if (kind === 'subtitle') {
        const url = Player.getPlaybackUrl();
        const hasNativeSubtitles = state.subtitleTracks.some(track => !externalSubtitleTrack ||
          state.subtitleMode !== 'native' || video.textTracks[track.index] !== externalSubtitleTrack);
        if (!hasNativeSubtitles && url && typeof AbortController === 'function' &&
            typeof TextDecoder === 'function' && typeof VTTCue === 'function' && /\.mp4(?:[?#]|$)/i.test(url)) {
          if (!embeddedProbe || embeddedProbe.url !== url) {
            const controller = new AbortController();
            const timer = setTimeout(() => controller.abort(), 7000);
            embeddedProbe = {
              url,
              tracks: Mp4Subtitles.discover(url, controller.signal).catch(() => []).then(tracks => {
                clearTimeout(timer);
                EduDiagnostics.record('vod.mp4_subtitles', { tracks: tracks.length, timeout: controller.signal.aborted });
                return tracks;
              })
            };
            if (!externalSubtitles.length) toast(I18n.t('loading'), 'info');
          }
          embedded = await embeddedProbe.tracks;
          if (request !== subtitleRequest || !document.body.contains(box) || Player.getPlaybackUrl() !== url) return;
          state = Player.getTrackState();
        }
      }
      const sourceTracks = kind === 'audio' ? state.audioTracks : state.subtitleTracks.filter(track =>
        !externalSubtitleTrack || state.subtitleMode !== 'native' ||
        video.textTracks[track.index] !== externalSubtitleTrack);
      if (kind === 'subtitle') externalSubtitles.concat(embedded).forEach((track, index) => sourceTracks.push({
        index: index,
        label: track.label || I18n.t('vod_subtitles') + ' ' + (index + 1),
        selected: track === selectedExternalSubtitle,
        external: track
      }));
      if (!sourceTracks.length && kind !== 'audio') {
        toast(I18n.t(kind === 'audio' ? 'vod_no_audio_tracks' :
          extrasPending ? 'loading' : 'vod_no_subtitle_tracks'), 'info');
        return;
      }
      const menu = ensureTrackMenu();
      const focusedAudioIndex = kind === 'audio' && menu.contains(document.activeElement)
        ? document.activeElement.getAttribute('data-audio-index') : null;
      audioMenuSignature = kind === 'audio' ? JSON.stringify([state.audioMode, sourceTracks]) : null;
      menu.innerHTML = '';
      menu.appendChild(el('div', 'osd-track-menu-title', I18n.t(kind === 'audio' ? 'vod_audio' : 'vod_subtitles')));
      if (!sourceTracks.length) {
        const message = el('div', 'osd-track-menu-title', I18n.t('vod_no_audio_tracks'));
        message.setAttribute('role', 'status');
        menu.appendChild(message);
      }
      const options = [];
      let selectedBtn = null;
      function addOption(index, label, selected, external) {
        const opt = el('button', 'osd-track-option' + (selected ? ' is-selected' : ''));
        opt.type = 'button';
        opt.tabIndex = 0;
        opt.setAttribute('role', 'menuitemradio');
        opt.setAttribute('aria-checked', selected ? 'true' : 'false');
        if (kind === 'audio') opt.setAttribute('data-audio-index', index);
        opt.appendChild(el('span', 'osd-track-check', selected ? '✓' : ''));
        opt.appendChild(el('span', 'osd-track-label', label));
        opt.addEventListener('click', async () => {
          const request = kind === 'subtitle' ? ++subtitleRequest : null;
          let ok = false;
          if (kind === 'audio') {
            if (Player.selectAudioTrack) ok = Player.selectAudioTrack(index);
          } else if (external) {
            try {
              let cues = [];
              if (!external.samples) {
                const response = await Http.request(external.url, { allowRelay: false, timeout: 8000, maxBytes: 1024 * 1024 });
                if (response.ok) cues = VodExtras.cues(response.text);
              }
              if (request !== subtitleRequest || !document.body.contains(box) || !menu.contains(opt)) return;
              if (external.samples && Player.getPlaybackUrl() !== external.url) return;
              if (video && typeof video.addTextTrack === 'function' && typeof VTTCue === 'function' &&
                  (external.samples || cues.length)) {
                const parsed = cues.map(cue => new VTTCue(cue.start, cue.end, cue.caption));
                if (!externalSubtitleTrack) externalSubtitleTrack = video.addTextTrack('subtitles', I18n.t('vod_subtitles'));
                if (stopEmbeddedSubtitles) stopEmbeddedSubtitles();
                stopEmbeddedSubtitles = null;
                Player.selectSubtitleTrack(-1);
                externalSubtitleTrack.mode = 'hidden';
                while (externalSubtitleTrack.cues.length) externalSubtitleTrack.removeCue(externalSubtitleTrack.cues[0]);
                parsed.forEach(cue => externalSubtitleTrack.addCue(cue));
                externalSubtitleTrack.mode = 'showing';
                if (external.samples) stopEmbeddedSubtitles = Mp4Subtitles.render(video, externalSubtitleTrack, external);
                selectedExternalSubtitle = external;
                ok = true;
              }
            } catch (_) {}
          } else if (Player.selectSubtitleTrack) {
            ok = Player.selectSubtitleTrack(index);
            if (ok && externalSubtitleTrack) {
              if (stopEmbeddedSubtitles) stopEmbeddedSubtitles();
              stopEmbeddedSubtitles = null;
              externalSubtitleTrack.mode = 'disabled';
              selectedExternalSubtitle = null;
            }
          }
          if (!ok) {
            toast(I18n.t('vod_track_selection_failed'), 'info');
            return;
          }
          closeTrackMenu();
          refreshVodControls();
        });
        menu.appendChild(opt);
        options.push(opt);
        if (selected && !selectedBtn) selectedBtn = opt;
      }
      if (kind === 'subtitle') {
        const hasOn = sourceTracks.some(t => !!t.selected);
        addOption(-1, I18n.t('disabled'), !hasOn);
      }
      sourceTracks.forEach(t => addOption(t.index, t.label, !!t.selected, t.external));
      lastFocusBeforeMenu = openerBtn || document.querySelector('.focused') || null;
      trackMenuBack = openerBtn || null;
      menuOpen = true;
      menu.style.display = '';
      const first = options.find(opt => focusedAudioIndex !== null &&
        opt.getAttribute('data-audio-index') === focusedAudioIndex) || selectedBtn || options[0];
      if (first && window.Focus && Focus.setFocus) {
        try { Focus.setFocus(first); } catch (_) {}
      } else if (kind === 'audio') {
        menu.tabIndex = -1;
        menu.focus();
      }
      showOsdPanel();
    }

    function ensureAudioDiag() {
      if (diagPanel) return diagPanel;
      diagPanel = el('div', 'osd-audio-diag');
      diagPanel.style.display = 'none';
      box.appendChild(diagPanel);
      return diagPanel;
    }

    function updateAudioDiag() {
      if (!diagPanel || !window.Player || !Player.getAudioDiagnostics) return;
      const d = Player.getAudioDiagnostics();
      const audioTracks = (d.audioTracks || []).map(t => (t.selected ? '▶ ' : '') + t.label).join(' | ') || 'ninguna';
      const lines = [
        'AUDIO (' + d.audioMode + '): ' + (d.muted ? 'SILENCIADO' : 'activo') + ' · volumen ' + Math.round((Number(d.volume) || 0) * 100) + '% · pistas: ' + audioTracks,
        I18n.t('vod_subtitles') + ' (' + d.subtitleMode + '): ' +
          ((d.subtitleTracks || []).map(t => (t.selected ? '▶ ' : '') + t.label).join(' | ') || '0'),
        'Xtream SRT/WebVTT: ' + (extrasPending ? '…' : externalSubtitles.length) + (hlsCheck ? ' · HLS: ' + hlsCheck : ''),
        'DECODIFICADO: ' + (d.audioDecodedBytes == null ? 'no disponible' : d.audioDecodedBytes + ' bytes') + ' · API audioTracks: ' + (d.audioTracksSupported ? 'sí' : 'no'),
        'VIDEO: ' + d.videoWidth + 'x' + d.videoHeight + ' · ' + (d.format || '?') + ' · modo: ' + (d.mode || '?') + ' · ready: ' + d.readyState + ' · ' + (d.paused ? 'pausado' : 'reproduciendo'),
        'ERROR: ' + (d.error ? (d.error.code + ' ' + d.error.message) : 'ninguno'),
        'UA: ' + String(d.ua || '').slice(0, 90)
      ];
      diagPanel.textContent = lines.join('\n');
    }

    function closeAudioDiag() {
      diagOpen = false;
      if (diagTimer) { clearInterval(diagTimer); diagTimer = null; }
      if (diagPanel) diagPanel.style.display = 'none';
    }

    function toggleAudioDiag() {
      if (!diagPanel) ensureAudioDiag();
      diagOpen = !diagOpen;
      if (diagOpen) {
        updateAudioDiag();
        diagPanel.style.display = '';
        if (diagTimer) clearInterval(diagTimer);
        diagTimer = setInterval(updateAudioDiag, 1000);
        if (window.Player && Player.getAudioDiagnostics) {
          try { console.info('[EDU-IPTV][VOD-AUDIO]', Player.getAudioDiagnostics()); } catch (_) {}
        }
      } else {
        closeAudioDiag();
      }
      showOsdPanel();
    }

    function refreshVodControls() {
      if (isLive || !window.Player || !Player.getTrackState) return;
      const state = Player.getTrackState();
      if (!state) return;
      if (bMute) {
        const muted = !!state.muted;
        bMute.classList.toggle('is-muted', muted);
        bMute.setAttribute('aria-label', muted ? I18n.t('ui_unmute') : I18n.t('ui_mute'));
        bMute.setAttribute('title', muted ? I18n.t('ui_unmute') : I18n.t('ui_mute'));
      }
      if (vodMetadata && Player.getVideoMetadata) vodMetadata.textContent = Player.getVideoMetadata().join(' · ');
      if (bSubtitles) {
        const anySub = (state.subtitleTracks || []).some(t => !!t.selected);
        bSubtitles.classList.toggle('is-active', anySub);
      }
      if (diagOpen) updateAudioDiag();
    }

    function updateProgress() {
      const video = document.querySelector('video');
      if (!video) return;
      if (video.duration && isFinite(video.duration) && video.duration > 0 && !isDragging && !isLive) {
        const pct = Math.round((video.currentTime / video.duration) * 100);
        progress.style.width = pct + '%';
        range.max = '100';
        range.value = pct + '';
        const curMin = Math.floor(video.currentTime / 60);
        const curSec = Math.floor(video.currentTime % 60).toString().padStart(2, '0');
        const durMin = Math.floor(video.duration / 60);
        const durSec = Math.floor(video.duration % 60).toString().padStart(2, '0');
        curTime.textContent = curMin + ':' + curSec;
        totTime.textContent = durMin + ':' + durSec;
      }
      if (isLive) {
        progress.style.width = '100%';
      }
    }

    function startProgressTimer() {
      stopProgressTimer();
      progressTimer = setInterval(updateProgress, 1000);
      updateProgress();
    }
    function stopProgressTimer() {
      if (progressTimer) { clearInterval(progressTimer); progressTimer = null; }
    }

    // Video events
    const video = document.querySelector('video');
    if (video) {
      video.addEventListener('loadedmetadata', startProgressTimer);
      video.addEventListener('playing', () => { updatePlayIcon(); startProgressTimer(); });
      video.addEventListener('play', () => setTimeout(updatePlayIcon, 0));
      video.addEventListener('pause', () => { updatePlayIcon(); stopProgressTimer(); });
      video.addEventListener('ended', () => { updatePlayIcon(); stopProgressTimer(); });
      if (!isLive) {
        let watchedAudioTracks = null;
        function updateAudioMenu() {
          const tracks = video.audioTracks;
          if (watchedAudioTracks !== tracks) {
            ['addtrack', 'removetrack', 'change'].forEach(event => {
              if (watchedAudioTracks && watchedAudioTracks.removeEventListener) {
                watchedAudioTracks.removeEventListener(event, updateAudioMenu);
              }
              if (tracks && tracks.addEventListener) tracks.addEventListener(event, updateAudioMenu);
            });
            watchedAudioTracks = tracks;
          }
          if (!menuOpen || audioMenuSignature === null) return;
          const state = Player.getTrackState();
          if (JSON.stringify([state.audioMode, state.audioTracks]) !== audioMenuSignature) openTrackMenu('audio', bAudio);
        }
        video.addEventListener('loadedmetadata', updateAudioMenu);
        video.addEventListener('playing', updateAudioMenu);
        video.addEventListener('edu-vod-audio-tracks', updateAudioMenu);
        updateAudioMenu();
        video.addEventListener('loadedmetadata', refreshVodControls);
        video.addEventListener('loadeddata', refreshVodControls);
        video.addEventListener('canplay', refreshVodControls);
        video.addEventListener('playing', refreshVodControls);
        video.addEventListener('volumechange', refreshVodControls);
      }
    }

    // Mostrar OSD al interactuar
    function showOsd() {
      showOsdPanel();
      startProgressTimer();
    }
    box.addEventListener('pointermove', showOsd, { passive: true });
    box.addEventListener('pointerdown', showOsd, { passive: true });
    box.addEventListener('touchstart', showOsd, { passive: true });
    box.addEventListener('keydown', showOsd);
    box.addEventListener('focusin', showOsd);

    // Teclas del mando dentro del reproductor
    box.addEventListener('keydown', (evt) => {
      if (evt.keyCode === 415 || evt.keyCode === 19 || evt.keyCode === 179) {
        Player.togglePlay(); setTimeout(updatePlayIcon, 0); showOsdPanel(); evt.preventDefault();
      } else if (evt.keyCode === 417) {
        if (Player.seek) Player.seek(10); showOsdPanel(); evt.preventDefault();
      } else if (evt.keyCode === 412) {
        if (Player.seek) Player.seek(-10); showOsdPanel(); evt.preventDefault();
      }
    });

    box._playerControls = {
      show: showOsdPanel,
      hide: () => {
        dismissTrackMenu(false);
        closeAudioDiag();
        osd.classList.remove('visible');
        panel.classList.remove('visible');
        clearTimeout(hideTimer);
        stopProgressTimer();
      },
      updatePlayIcon,
      updateFullscreenIcon,
      setTitle: (text) => { titleEl.textContent = text || ''; },
      closeMenu: closeTrackMenu,
      refreshVod: refreshVodControls
    };
    activePlayerControls = box._playerControls;
    showOsdPanel();
    updatePlayIcon();
    updateFullscreenIcon(box.classList.contains('is-expanded'));
    if (!isLive) refreshVodControls();
    return osd;
  }

  // ============ RUTAS Y NAVEGACIÓN ============

  // ============ VISTA REUTILIZABLE (Live / VOD / Series) ============
  function openCatalogSearch(trigger, kind, items, selectItem) {
    if (kind === 'live') cancelLiveExpandPrompt(true);
    const host = document.getElementById('modal-root');
    const titleKey = { live: 'search_live', vod: 'search_vod', series: 'search_series' }[kind];
    const overlay = el('div', 'catalog-search-overlay');
    const vodSearch = kind === 'vod';
    const dialog = el('section', 'catalog-search-dialog' + (vodSearch ? ' catalog-search-vod' : ''));
    dialog.setAttribute('role', 'dialog');
    dialog.setAttribute('aria-modal', 'true');
    dialog.setAttribute('aria-label', I18n.t(titleKey));
    const heading = el('h2', null, I18n.t(titleKey));
    const controls = el('div', 'catalog-search-controls');
    const edit = el('button', 'btn primary', I18n.t('search_edit'));
    const input = el('input', 'catalog-search-input');
    input.type = 'text';
    input.tabIndex = -1;
    input.setAttribute('data-focus-skip', '');
    input.setAttribute('aria-label', I18n.t('search_edit'));
    input.placeholder = I18n.t('search_edit');
    const closeButton = el('button', 'btn', I18n.t('close'));
    const status = el('p', 'catalog-search-status');
    status.setAttribute('role', 'status');
    const results = el('div', 'catalog-search-results');
    controls.append(edit, input, closeButton);
    dialog.append(heading, controls, status, results);
    overlay.appendChild(dialog);
    host.appendChild(overlay);

    const limit = 40;
    function normalizeName(value) {
      return String(value || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    }
    const index = vodSearch ? VodDiscovery.searchIndex(items) : items.map(item => ({ item, name: normalizeName(item.name) }));
    function updateResults() {
      const query = normalizeName(input.value.trim());
      results.textContent = '';
      results.scrollTop = 0;
      status.textContent = '';
      if (!query) return;
      const matches = vodSearch
        ? VodDiscovery.ranked(index, query)
        : index.filter(entry => entry.name.includes(query)).map(entry => entry.item);
      if (matches.length > limit) status.textContent = I18n.t('search_refine');
      for (const item of matches.slice(0, limit)) {
        const button = el('button', 'list-item' + (vodSearch ? ' catalog-search-result' : ''));
        button.appendChild(el('span', null, item.name));
        if (vodSearch) button.appendChild(el('small', 'catalog-result-category', vodCategory(item)));
        button.addEventListener('click', () => {
          close();
          selectItem(item);
        });
        results.appendChild(button);
      }
      if (!matches.length) status.textContent = I18n.t('search_empty');
    }
    function close() {
      input.blur();
      overlay.remove();
      catalogSearchClose = null;
      Focus.clear();
      if (document.body.contains(trigger)) Focus.setFocus(trigger);
    }
    catalogSearchClose = close;
    edit.addEventListener('click', () => input.focus());
    input.addEventListener('input', updateResults);
    closeButton.addEventListener('click', close);
    Focus.setFocus(edit);
  }

  function renderVodList(container, items, onSelect, categoryButton, initialIndex) {
    const viewport = el('div', 'catalog-vod-viewport');
    const canvas = el('div', 'catalog-vod-canvas');
    viewport.appendChild(canvas);
    container.appendChild(viewport);
    const cards = new Map();
    const rowHeight = 72;
    canvas.style.height = (items.length * rowHeight) + 'px';
    let frame = null;

    function paint() {
      const first = Math.max(0, Math.floor(viewport.scrollTop / rowHeight) - 2);
      const end = Math.min(items.length, Math.ceil((viewport.scrollTop + viewport.clientHeight) / rowHeight) + 3);
      cards.forEach((card, index) => {
        if ((index < first || index >= end) && !card.classList.contains('focused')) {
          card.remove();
          cards.delete(index);
        }
      });
      for (let i = first; i < end; i++) {
        if (!cards.has(i)) {
          const item = items[i];
          const card = el('button', 'catalog-vod-row');
          card.type = 'button';
          card.style.top = (i * rowHeight + 3) + 'px';
          card.style.height = (rowHeight - 6) + 'px';
          card.appendChild(el('span', 'catalog-vod-name', item.name || ''));
          const rating = Number(item.rating) || Number(item.rating_5based) * 2;
          if (Number.isFinite(rating) && rating > 0 && rating <= 10) {
            card.appendChild(el('span', 'catalog-vod-rating', '★ ' +
              rating.toLocaleString(I18n.language, { maximumFractionDigits: 1 })));
          }
          card.addEventListener('click', () => onSelect(item));
          card._catalogMove = dir => move(i, dir);
          cards.set(i, card);
          canvas.appendChild(card);
        }
      }
    }

    function at(index) {
      const top = index * rowHeight;
      if (top < viewport.scrollTop) viewport.scrollTop = top;
      else if (top + rowHeight > viewport.scrollTop + viewport.clientHeight) {
        viewport.scrollTop = top + rowHeight - viewport.clientHeight;
      }
      paint();
      return cards.get(index);
    }

    function move(index, dir) {
      if (dir === 'left') return categoryButton();
      if (dir === 'up' && index > 0) return at(index - 1);
      if (dir === 'down' && index + 1 < items.length) return at(index + 1);
      return null;
    }

    viewport.addEventListener('scroll', () => {
      if (frame !== null) return;
      frame = requestAnimationFrame(() => { frame = null; paint(); });
    });
    viewport._refreshVodList = paint;
    paint();
    return at(Math.min(initialIndex || 0, items.length - 1));
  }

  function renderCategoryView(root, kind, title, playAction, viewState) {
    const source = Store.getActiveSource();
    root.appendChild(topbar(source ? sourceDisplayName(source) : '', refreshCatalog));

    const nav = navBar(kind, [
      { name: '← ' + I18n.t('back'), back: true, fallback: 'home' },
      { name: 'Live', route: 'live' },
      { name: 'Películas', route: 'vod' },
      { name: 'Series', route: 'series' }
    ]);
    root.appendChild(nav);

    const grid = el('div', 'live-grid' + (kind === 'live' ? ' tivimate-layout' : ' catalog-browse-grid'));
    const colCat = el('div', 'live-col category-list-col' + (kind === 'live' ? ' live-sidebar' : ''));
    colCat.appendChild(el('h3', null, I18n.t('category_heading')));
    if (kind === 'live') colCat.appendChild(el('div', 'favorite-remote-hint', I18n.t('favorite_remote_hint')));

    const colList = el('div', 'live-col catalog-items-col' + (kind === 'live' ? ' live-channels-col' : ''));
    colList.appendChild(el('h3', null, title));

    grid.appendChild(colCat);
    grid.appendChild(colList);

    let colPlay = null;
    if (kind === 'live') {
      colPlay = el('div', 'player-box live-player-box');
      grid.appendChild(colPlay);
      Player.ensureVideo(colPlay);
      createPlayerControls(colPlay, null, { live: true });
      colPlay.addEventListener('dblclick', () => {
        setPlayerExpanded(colPlay, !colPlay.classList.contains('is-expanded'));
      });
    }

    root.appendChild(grid);

    let cats = (Store.getCategories(kind) || []).slice();
    const catalog = visibleCatalog(kind);
    const all = kind === 'live' ? alphabeticLive(catalog) : catalog;
    if (parentalLocked()) {
      const original = Store.getCatalog(kind) || [];
      const catalogIds = new Set(original.map(item => String(item.category_id)));
      const visibleIds = new Set(all.map(item => String(item.category_id)));
      const totalCategories = cats.length;
      cats = cats.filter(category => {
        const id = String(category.category_id);
        return !Parental.isRestrictedCategory(category) && (!catalogIds.has(id) || visibleIds.has(id));
      });
      if (all.length < original.length || cats.length < totalCategories) {
        const protectedCategory = el('button', 'list-item', '🔒 ' + I18n.t('parental_protected'));
        protectedCategory.type = 'button';
        if (!cats.length && !all.length) protectedCategory.setAttribute('data-initial-focus', '');
        protectedCategory.addEventListener('click', () => requestParentalPin(() => {
          Parental.unlockSession();
          if (kind === 'live') Player.stop();
          Router.replace(kind);
        }));
        colCat.appendChild(protectedCategory);
      }
    }
    const recentCategory = '__recently_added__';
    const unfinishedCategory = UNFINISHED_VOD_CATEGORY;
    const recentIds = new Set();
    if (kind !== 'live') {
      const recentNames = /^(recientemente agregad[oa]s|agregad[oa]s recientemente|añadid[oa]s recientemente|recently added|recent additions|adicionad[oa]s recentemente|recentemente adicionad[oa]s)$/i;
      cats = cats.filter(category => {
        const name = String(category.category_name || '').replace(/[^a-záéíóúñ ]/gi, ' ').replace(/\s+/g, ' ').trim();
        if (!recentNames.test(name)) return true;
        recentIds.add(String(category.category_id));
        return false;
      });
      cats.sort((a, b) => String(a.category_name || '').localeCompare(String(b.category_name || '')));
    }
    const searchTitle = I18n.t({ live: 'search_live', vod: 'search_vod', series: 'search_series' }[kind]);
    const search = el('button', 'nav-item catalog-search-button');
    search.setAttribute('aria-label', searchTitle);
    search.title = searchTitle;
    const icon = el('span', 'catalog-search-icon');
    icon.setAttribute('aria-hidden', 'true');
    search.append(icon, el('span', null, I18n.t('search')));
    if (all.length) {
      nav.appendChild(search);
      search.addEventListener('click', () => openCatalogSearch(search, kind, all, item => {
        if (kind !== 'live') {
          playAction(item);
          return;
        }
        setActiveCat(null);
        const channel = renderItems(null, false, [item]);
        Focus.setFocus(channel);
        channel.click();
      }));
    }

    if (kind === 'live') {
      cats.sort((a, b) => liveCollator.compare(a.category_name || '', b.category_name || ''));
    }

    if (!cats.length && !all.length) {
      colCat.appendChild(el('div', 'empty-state', 'Sin categorías.'));
      const loaded = Store.hasCatalog(kind);
      const box = el('div', 'empty-state',
        loaded ? 'Sin contenido.' : 'Esta sección aún no está cargada.');
      const src = Store.getActiveSource();
      if (!loaded && src && src.type === 'xtream') {
        const meta = catalogMeta(kind);
        const b = el('button', 'btn primary focusable catalog-open-btn empty-action', I18n.t(meta.action));
        b.type = 'button';
        b.tabIndex = 0;
        b.addEventListener('click', function () { openCatalogLoadingModal({ focusKind: kind }); });
        box.appendChild(b);
      }
      colList.appendChild(box);
      return;
    }

    const RENDER_BATCH = 60;
    const FAVORITES_CATEGORY = '__favorites__';
    let currentList = [];
    let renderedCount = 0;
    let moreRow = null;
    let moreBtn = null;
    let activeCategoryId = null;
    let bFavorites = null;

    function liveFavoriteKey(item) {
      return 'live:' + (item && (item.stream_id || item.url));
    }

    function updateFavoritesLabel() {
      if (!bFavorites) return;
      const count = all.filter(item => Store.isFavorite(liveFavoriteKey(item))).length;
      bFavorites.textContent = I18n.t('favorites') + ' (' + count + ')';
    }

    function renderItems(catId, focusFirstChannel, searchItems) {
      activeCategoryId = catId;
      if (viewState) viewState.categoryId = catId;
      colList.innerHTML = '';
      if (kind !== 'live') colList.appendChild(el('h3', null, title));

      let list = searchItems;
      if (!list && catId === unfinishedCategory) {
        const recent = new Map();
        Store.listContinueWatching().forEach(entry => {
          if (entry.hiddenFromUnfinished || entry.pos <= 0 || entry.pos >= entry.dur - 1) return;
          const key = kind === 'vod' && entry.key.indexOf('vod:') === 0 ? entry.key
            : kind === 'series' && entry.seriesId ? 'series:' + entry.seriesId
            : kind === 'series' && entry.key.indexOf('series:') === 0 ? entry.key : null;
          if (key && !recent.has(key)) recent.set(key, entry.updated);
        });
        const keyOf = item => kind === 'vod' ? 'vod:' + (item.stream_id || item.url)
          : 'series:' + (item.series_id || item.url);
        list = all.filter(item => recent.has(keyOf(item)));
        list.sort((a, b) => recent.get(keyOf(b)) - recent.get(keyOf(a)));
      }
      if (!list && catId === recentCategory) {
        list = recentIds.size ? all.filter(item =>
          recentIds.has(String(item.category_id)) ||
          (Array.isArray(item.category_ids) && item.category_ids.some(id => recentIds.has(String(id))))
        ) : all.slice(0, 100);
      }
      list = list || (catId === FAVORITES_CATEGORY
        ? all.filter(x => Store.isFavorite(liveFavoriteKey(x)))
        : (catId ? all.filter(x => String(x.category_id) === String(catId)) : all.slice()));
      if (!list.length) {
        currentList = [];
        renderedCount = 0;
        moreRow = null;
        moreBtn = null;
        colList.appendChild(el('div', 'empty-state', catId === FAVORITES_CATEGORY ? I18n.t('no_favorites')
          : catId === unfinishedCategory ? I18n.t('vod_unfinished_empty') : 'Sin contenido.'));
        return;
      }

      currentList = list;
      renderedCount = 0;
      moreRow = null;
      moreBtn = null;
      const lastItem = viewState && viewState.item;
      const selectedIndex = lastItem ? list.indexOf(lastItem) : -1;
      const firstChannel = kind === 'live' ? appendBatch(false) : renderVodList(colList, list, item => {
        if (viewState) viewState.item = item;
        playAction(item);
      }, () => colCat.querySelector('.list-item.active'), Math.max(0, selectedIndex));
      if (selectedIndex >= 0 && firstChannel) firstChannel.setAttribute('data-initial-focus', '');
      if (focusFirstChannel && firstChannel && window.Focus && window.Focus.setFocus) {
        // Move D-Pad focus from the category column to the first result.
        setTimeout(() => {
          if (document.body.contains(firstChannel)) window.Focus.setFocus(firstChannel);
        }, 0);
      }
      return firstChannel;
    }

    function appendBatch(focusNew) {
      const start = renderedCount;
      const end = Math.min(currentList.length, start + RENDER_BATCH);
      // Se insertan por lotes para no crear decenas de miles de nodos en webOS.
      const frag = document.createDocumentFragment();
      let firstNew = null;
      for (let i = start; i < end; i++) {
        const item = currentList[i];
        let node;
        if (kind === 'live') {
          const row = el('div', 'channel-row');
          const b = el('button', 'channel-item');
          b.tabIndex = 0;

          const logoBox = el('div', 'channel-logo');
          const logoUrl = getItemImage(item);
          const nameStr = item.name || 'Canal';
          const fallback = el('span', 'channel-logo-fallback', nameStr.slice(0, 2).toUpperCase());
          if (logoUrl) {
            const img = document.createElement('img');
            img.src = logoUrl;
            img.alt = nameStr;
            img.loading = 'lazy';
            img.onerror = function () {
              img.remove();
              logoBox.appendChild(fallback);
            };
            logoBox.appendChild(img);
          } else {
            logoBox.appendChild(fallback);
          }

          const favoriteKey = liveFavoriteKey(item);
          const favoriteButton = el('button', 'channel-favorite', Store.isFavorite(favoriteKey) ? '★' : '☆');
          favoriteButton.type = 'button';
          favoriteButton.tabIndex = 0;
          b.appendChild(logoBox);
          b.appendChild(el('span', 'channel-name', nameStr));
          b.dataset.favoriteKey = favoriteKey;
          favoriteButton.dataset.favoriteKey = favoriteKey;

          function updateFavoriteButton() {
            const isFavorite = Store.isFavorite(favoriteKey);
            favoriteButton.textContent = isFavorite ? '★' : '☆';
            favoriteButton.classList.toggle('is-favorite', isFavorite);
            favoriteButton.setAttribute('aria-pressed', String(isFavorite));
            favoriteButton.setAttribute('aria-label', I18n.t(isFavorite ? 'favorite_remove_action' : 'favorite_add_action') + ': ' + nameStr);
            favoriteButton.setAttribute('title', I18n.t(isFavorite ? 'favorite_remove_action' : 'favorite_add_action'));
            b.classList.toggle('is-favorite', isFavorite);
            b.setAttribute('aria-label', nameStr);
          }

          function toggleFavorite() {
            const focusedFavorite = document.querySelector('.channel-favorite.focused') === favoriteButton;
            Store.toggleFavorite(favoriteKey);
            const isFavorite = Store.isFavorite(favoriteKey);
            updateFavoriteButton();
            updateFavoritesLabel();
            toast(I18n.t(isFavorite ? 'favorite_added' : 'favorite_removed'), 'success');

            if (activeCategoryId === FAVORITES_CATEGORY && !isFavorite) {
              const index = currentList.indexOf(item);
              const nextItem = currentList[index + 1] || currentList[index - 1] || null;
              const nextKey = nextItem ? liveFavoriteKey(nextItem) : null;
              renderItems(FAVORITES_CATEGORY, false);
              setTimeout(function () {
                let target = null;
                if (nextKey) {
                  const selector = focusedFavorite ? '.channel-favorite' : '.channel-item';
                  target = Array.from(colList.querySelectorAll(selector)).find(node => node.dataset.favoriteKey === nextKey);
                }
                if (!target) target = colList.querySelector(focusedFavorite ? '.channel-favorite' : '.channel-item');
                if (target && window.Focus && window.Focus.setFocus) window.Focus.setFocus(target);
              }, 0);
            }
          }

          b._toggleFavorite = toggleFavorite;
          favoriteButton._toggleFavorite = toggleFavorite;
          updateFavoriteButton();
          favoriteButton.addEventListener('click', function (evt) {
            evt.stopPropagation();
            toggleFavorite();
          });
          b.addEventListener('click', () => {
            colList.querySelectorAll('.channel-item.active').forEach(el => el.classList.remove('active'));
            b.classList.add('active');
            playAction(item);
          });
          row.appendChild(b);
          row.appendChild(favoriteButton);
          node = row;
        }
        if (!firstNew) firstNew = kind === 'live' ? node.querySelector('.channel-item') : node;
        frag.appendChild(node);
      }
      renderedCount = end;

      if (moreRow && moreRow.parentNode === colList) {
        colList.insertBefore(frag, moreRow);
      } else {
        colList.appendChild(frag);
      }

      if (renderedCount < currentList.length) {
        if (!moreRow) {
          moreRow = el('div', 'catalog-more-row');
          moreBtn = el('button', 'btn focusable catalog-more-btn', '');
          moreBtn.type = 'button';
          moreBtn.tabIndex = 0;
          moreBtn.addEventListener('click', function () {
            if (renderedCount >= currentList.length) return;
            const first = appendBatch(true);
            if (first && window.Focus && window.Focus.setFocus) window.Focus.setFocus(first);
          });
          moreRow.appendChild(moreBtn);
        }
        moreBtn.textContent = I18n.t('catalog_load_more').replace('{shown}', () => renderedCount).replace('{total}', () => currentList.length);
        if (moreRow.parentNode !== colList) colList.appendChild(moreRow);
      } else if (moreRow && moreRow.parentNode) {
        moreRow.parentNode.removeChild(moreRow);
      }
      return firstNew;
    }

    const setActiveCat = (btn) => {
      colCat.querySelectorAll('.list-item.active').forEach(el => el.classList.remove('active'));
      if (btn) btn.classList.add('active');
    };

    if (kind === 'live') {
      bFavorites = el('button', 'list-item', '');
      bFavorites.tabIndex = 0;
      bFavorites.addEventListener('click', () => { setActiveCat(bFavorites); renderItems(FAVORITES_CATEGORY, true); });
      colCat.appendChild(bFavorites);
      updateFavoritesLabel();
    }

    const bAll = el('button', 'list-item active', I18n.t('all_categories'));
    let initialCategory = bAll;
    let initialCategoryId = null;
    const savedCategory = viewState && viewState.categoryId;
    bAll.tabIndex = 0;
    bAll.addEventListener('click', () => { setActiveCat(bAll); renderItems(null, true); });
    colCat.appendChild(bAll);

    if (kind !== 'live') {
      const bUnfinished = el('button', 'list-item', I18n.t('vod_unfinished'));
      bUnfinished.type = 'button';
      bUnfinished.addEventListener('click', () => { setActiveCat(bUnfinished); renderItems(unfinishedCategory, true); });
      colCat.appendChild(bUnfinished);
      if (savedCategory === unfinishedCategory) {
        initialCategory = bUnfinished;
        initialCategoryId = unfinishedCategory;
      }
      const bRecent = el('button', 'list-item', I18n.t('recently_added'));
      bRecent.tabIndex = 0;
      bRecent.addEventListener('click', () => { setActiveCat(bRecent); renderItems(recentCategory, true); });
      colCat.appendChild(bRecent);
      if (savedCategory === recentCategory || (savedCategory != null && recentIds.has(String(savedCategory)))) {
        initialCategory = bRecent;
        initialCategoryId = recentCategory;
      }
    }

    cats.forEach(c => {
      const b = el('button', 'list-item', c.category_name || 'Sin nombre');
      b.tabIndex = 0;
      b.addEventListener('click', () => { setActiveCat(b); renderItems(c.category_id, true); });
      colCat.appendChild(b);
      if (savedCategory != null && String(savedCategory) === String(c.category_id)) {
        initialCategory = b;
        initialCategoryId = c.category_id;
      }
    });

    setActiveCat(initialCategory);
    const initialItem = renderItems(initialCategoryId);
    if (!initialItem || !initialItem.hasAttribute('data-initial-focus')) initialCategory.setAttribute('data-initial-focus', '');
  }

  // ============ LIVE ============
  Router.register('live', (root) => {
    // Mostrar categorías y canales LIVE
    renderCategoryView(root, 'live', 'Canales', (ch) => {
      withParentalAccess(ch, 'live:' + (ch.stream_id || ch.url), () => {
      const cfg = Store.getActiveSource();
      const url = cfg && cfg.type === 'xtream'
        ? (ch.direct_source || Xtream.liveUrl(cfg, ch.stream_id, cfg.output || 'm3u8'))
        : (ch && ch.url);

      const box = document.querySelector('.player-box.live-player-box') || document.querySelector('.player-box');
      if (!url) {
        cancelLiveExpandPrompt(false);
        if (Player && Player.stop) Player.stop();
        if (Player && Player.showMessage) Player.showMessage('No se pudo cargar el canal. Intente con otro.');
        else toast('No se pudo cargar el canal.', 'error');
        return;
      }

      // Flujo LIVE: mostrar mensaje de carga y reproducir automáticamente en la
      // tercera columna; al iniciar el video el mensaje desaparece solo.
      const video = box && box.querySelector('video');
      const returnFocus = document.querySelector('.channel-item.active') || document.querySelector('.channel-item.focused');
      armLiveExpandPrompt(box, video, returnFocus);
      const candidates = getPlaybackCandidates('live', ch, cfg);
      playPlaybackCandidates(candidates, ch.name, 'live:' + (ch.stream_id || ch.url));

      // Reutilizar los controles ya creados en renderCategoryView
      if (box && box._playerControls) {
        if (box._playerControls.setTitle) box._playerControls.setTitle(ch.name || '');
        if (box._playerControls.show) box._playerControls.show();
      }
      });
    });
  });

  // Variable global para callback LIVE
  window.loadModalCallbackLive = null;

  // ============ VOD ============
  Router.register('vod', (root, params) => {
    renderCategoryView(root, 'vod', I18n.t('movies'), showMovieDetail, params);
  });

  // ============ SERIES ============
  Router.register('series', (root, params) => {
    renderCategoryView(root, 'series', 'Series', (it) => {
      openSeriesDetail(it);
    }, params);
  });

  function addVodTrackOptions(parent, url, initialInfo, priorCheck) {
    const controls = el('div', 'vod-detail-track-options');
    const audio = el('button', 'btn focusable');
    const summary = el('p', 'vod-detail-meta');
    summary.setAttribute('role', 'status');
    audio.type = 'button';
    const languages = [''];
    let selected = 0;
    let audioCount = null;
    let embedded = null;
    let external = VodExtras.subtitles(initialInfo).length;

    function update() {
      audio.textContent = I18n.t('vod_audio') + ' · ' +
        (languages[selected] ? VodExtras.audioLabel(languages[selected]) : I18n.t('vod_audio_auto'));
      audio.hidden = languages.length < 3;
      const audioInfo = audioCount == null ? I18n.t('vod_audio_on_play')
        : I18n.t('vod_audio') + ' · ' + audioCount;
      const subtitleCount = (embedded || 0) + external;
      summary.textContent = embedded !== null || external
        ? audioInfo + ' · ' + I18n.t('vod_subtitles') + ' · ' + subtitleCount : audioInfo;
    }

    audio.addEventListener('click', () => {
      selected = (selected + 1) % languages.length;
      update();
    });
    controls.append(audio, summary);
    parent.appendChild(controls);
    update();
    const controller = typeof AbortController === 'function' ? new AbortController() : null;
    let timer = null;
    if (controller && url) Promise.resolve(priorCheck).then(() => {
      if (controller.signal.aborted || !document.body.contains(controls)) return null;
      timer = setTimeout(() => controller.abort(), 4500);
      return Mp4Subtitles.inspect(url, controller.signal);
    }).then(info => {
      if (!info || controller.signal.aborted || !document.body.contains(controls)) return;
      audioCount = info.audio.length;
      embedded = info.subtitles;
      info.audio.map(VodExtras.audioLanguage).forEach(lang => {
        if (lang && !languages.includes(lang)) languages.push(lang);
      });
      update();
    }, () => {}).then(() => clearTimeout(timer));

    return {
      choose() {
        clearTimeout(timer);
        if (controller) controller.abort();
        return languages[selected] || I18n.language;
      },
      setExternal(info) {
        external = VodExtras.subtitles(info).length;
        update();
      }
    };
  }

  function addRemoveFromUnfinished(parent, params) {
    if (!params.fromUnfinished) return;
    const item = params.item;
    const series = params.kind === 'series';
    const key = series ? 'series:' + (item.series_id || item.url) : 'vod:' + (item.stream_id || item.url);
    const button = el('button', 'btn focusable vod-remove-unfinished', I18n.t('vod_remove_unfinished'));
    button.type = 'button';
    button.addEventListener('click', () => {
      Store.hideFromUnfinished(key, series ? item.series_id : null);
      Router.back();
    });
    parent.appendChild(button);
  }

  // ============ DETAIL ============
  Router.register('detail', async (root, params) => {
    const cfg = Store.getActiveSource();
    root.appendChild(topbar(cfg ? sourceDisplayName(cfg) : ''));
    root.appendChild(navBar('detail', [{ name: '← ' + I18n.t('go_back'), back: true }]));

    const box = el('div');
    root.appendChild(box);

    if (params.kind === 'vod') {
      const it = params.item;
      box.className = 'vod-detail';
      const poster = el('img', 'vod-detail-poster');
      poster.alt = '';
      poster.hidden = true;
      poster.addEventListener('error', () => { poster.hidden = true; });
      const details = el('div', 'vod-detail-copy');
      const title = el('h1', null, it.name || '');
      const category = el('p', 'vod-detail-category', vodCategory(it));
      const meta = el('p', 'vod-detail-meta');
      const synopsis = el('p', 'vod-detail-plot');
      const credits = el('p', 'vod-detail-meta');
      const b = el('button', 'btn primary', I18n.t('play_now'));
      b.type = 'button';
      b.setAttribute('data-initial-focus', '');
      const candidates = getPlaybackCandidates('vod', it, cfg);
      const availability = checkVodAvailability(candidates);
      details.append(title, category);
      box.append(poster, details);
      const tracks = addVodTrackOptions(details, candidates[0], null, availability.done);
      b.addEventListener('click', () => {
        availability.cancel();
        openVodSelection(it, params.resumeKey, availability.unavailable, tracks.choose());
        availability.unavailable.clear();
      });
      details.appendChild(b);
      addRemoveFromUnfinished(details, params);
      details.append(meta, synopsis, credits);

      function renderDetails(info) {
        const data = Object.assign({}, it, info);
        const image = [data.movie_image, data.cover_big, getItemImage(it)]
          .find(url => typeof url === 'string' && Util.isValidHttpUrl(url));
        if (image && poster.getAttribute('src') !== image) {
          poster.hidden = false;
          poster.src = image;
        }
        meta.textContent = [data.year || String(data.releasedate || data.release_date || '').slice(0, 4),
          data.duration, data.genre, Number(data.rating) > 0 ? '★ ' + data.rating : '',
          data.video && Number(data.video.height) > 0 ? data.video.height + 'p' : '',
          data.audio && typeof data.audio.codec_name === 'string' ? data.audio.codec_name.toUpperCase() : '']
          .filter(Boolean).join(' · ');
        synopsis.textContent = data.plot || data.description || '';
        credits.textContent = [data.cast || data.actors, data.director].filter(Boolean).join(' · ');
      }
      renderDetails({});
      if (cfg && cfg.type === 'xtream' && !sourceNeedsConnection(cfg) && it.stream_id) {
        try {
          const response = await Xtream.getVodInfo(cfg, it.stream_id);
          if (root.contains(box) && response.ok && response.data && response.data.info) {
            renderDetails(response.data.info);
            tracks.setExternal(response.data.info);
          }
        } catch (_) {}
      }
    } else {
      const it = params.item;
      const header = el('div', 'vod-detail');
      const poster = el('img', 'vod-detail-poster');
      poster.alt = '';
      poster.hidden = true;
      poster.addEventListener('error', () => { poster.hidden = true; });
      const details = el('div', 'vod-detail-copy');
      details.appendChild(el('h1', null, it.name || ''));
      const description = el('p', 'vod-detail-plot');
      details.appendChild(description);
      addRemoveFromUnfinished(details, params);
      header.append(poster, details);
      box.appendChild(header);
      function renderSeriesInfo(meta) {
        const image = [meta.cover, meta.cover_big, getItemImage(it)]
          .find(url => typeof url === 'string' && Util.isValidHttpUrl(url));
        if (image && poster.getAttribute('src') !== image) {
          poster.hidden = false;
          poster.src = image;
        }
        description.textContent = meta.plot || it.plot || it.description || '';
      }
      renderSeriesInfo({});
      if (!cfg || cfg.type !== 'xtream') {
        const b = el('button', 'btn primary', 'Reproducir');
        const availability = checkVodAvailability(Util.isValidHttpUrl(it.url) ? [it.url] : []);
        b.addEventListener('click', () => {
          availability.cancel();
          if (availability.unavailable.delete(it.url)) return toast(I18n.t('vod_unavailable'), 'error');
          openPlayer({ url: it.url, title: it.name, key: 'series:' + (it.series_id || it.url) });
        });
        details.appendChild(b);
        return;
      }
      const spinner = el('div', 'spinner');
      box.appendChild(spinner);
      const info = await Xtream.getSeriesInfo(cfg, it.series_id);
      if (!root.contains(box)) return;
      spinner.remove();
      if (!info.ok) { box.appendChild(el('div', 'empty-state', 'No se pudo cargar la serie.')); return; }
      renderSeriesInfo((info.data && info.data.info) || {});

      let episodes = (info.data && info.data.episodes) || {};

      if (Array.isArray(episodes)) {
        const normalized = {};
        episodes.forEach((seasonEpisodes, index) => { normalized[String(index)] = seasonEpisodes; });
        episodes = normalized;
      }

      if (!episodes || Object.keys(episodes).length === 0) {
        box.appendChild(el('div', 'empty-state', I18n.t('no_episodes')));
        return;
      }

      Object.keys(episodes).forEach(season => {
        box.appendChild(el('h2', null, I18n.t('season_label').replace('{number}', season)));
        const row = el('div', 'card-row');
        (episodes[season] || []).forEach(ep => {
          const c = el('div', 'card'); c.tabIndex = 0;
          c.appendChild(el('div', 'card-title', ep.title || ('Ep ' + ep.episode_num)));
          c.addEventListener('click', () => {
            const url = Xtream.seriesUrl(cfg, ep.id, ep.container_extension || 'mp4');
            const candidates = [];
            addPlaybackCandidate(candidates, ep.direct_source);
            addPlaybackCandidate(candidates, url);
            Router.go('episode-detail', { url: candidates[0], candidates, title: it.name + ' · ' + (ep.title || ''),
              key: 'ep:' + ep.id, seriesId: it.series_id, episodeInfo: ep.info, episodeSource: ep.direct_source });
          });
          row.appendChild(c);
        });
        box.appendChild(row);
      });
    }
  });

  Router.register('episode-detail', (root, params) => {
    root.appendChild(topbar(params.title));
    root.appendChild(navBar('episode-detail', [{ name: '← ' + I18n.t('go_back'), back: true }]));
    const details = el('section', 'vod-detail');
    const copy = el('div', 'vod-detail-copy');
    copy.appendChild(el('h1', null, params.title));
    details.appendChild(copy);
    root.appendChild(details);
    const tracks = addVodTrackOptions(copy, params.url, params.episodeInfo);
    const play = el('button', 'btn primary', I18n.t('play_now'));
    play.type = 'button';
    play.setAttribute('data-initial-focus', '');
    play.addEventListener('click', () => openPlayer(Object.assign({}, params, { audioLanguage: tracks.choose() })));
    copy.appendChild(play);
  });

  // ============ PLAYER ============
  async function loadXtreamVodExtras(params) {
    const source = Store.getActiveSource();
    if (!source || source.type !== 'xtream') return null;
    const id = String(params.key || '').match(/^vod:(\d+)$/);
    let info = params.episodeInfo || {};
    let movie = {};
    let metadataStatus = id ? 'unverified' : 'not_available';
    const streamId = params.item && params.item.stream_id;
    if (streamId || id) {
      const response = await Xtream.getVodInfo(source, streamId || id[1]);
      metadataStatus = response.ok ? 'loaded' : 'unverified';
      if (response.ok && response.data) {
        info = response.data.info || {};
        movie = response.data.movie_data || {};
      }
    } else if (params.episodeInfo) {
      metadataStatus = 'loaded';
    }
    const subtitles = VodExtras.subtitles(info);
    const hls = VodExtras.inspectHls([params.url, params.episodeSource, info.hls_url, info.direct_source,
      movie.hls_url, movie.direct_source, params.item && params.item.direct_source]).then(result => {
      EduDiagnostics.record('vod.extras', { subtitles: subtitles.length, metadata: metadataStatus, hls: result });
      return metadataStatus === 'unverified' && result === 'not_advertised' ? 'unverified' : result;
    });
    return { subtitles, hls };
  }

  Router.register('player', (root, params) => {
    const isLive = /^live:/i.test(String(params.key || ''));
    const header = topbar(params.title || '');
    if (!isLive) header.classList.add('vod-player-topbar');
    root.appendChild(header);
    root.appendChild(navBar('player', [{ name: '← ' + I18n.t('go_back'), back: true }]));

    const box = el('div', isLive ? 'player-box' : 'player-box vod-player-box');
    root.appendChild(box);

    Player.ensureVideo(box);
    playPlaybackCandidates(params.candidates || [params.url], params.title, params.key, params);

    // Controles del player (OSD premium)
    const source = Store.getActiveSource();
    const extras = !isLive && source && source.type === 'xtream' ? loadXtreamVodExtras(params) : null;
    createPlayerControls(box, () => Router.back(), { live: isLive, title: params.title || '', extras });

    // VOD/Series abren directamente en pantalla completa; Live conserva la vista con su OSD.
    if (!isLive) setPlayerExpanded(box, true);

  });


  // ============ SETTINGS ============
  Router.register('settings', (root, params) => {
    root.appendChild(topbar(I18n.t('settings')));

    const wrap = el('div', 'settings-wrap');
    wrap.style.width = '100%';
    wrap.style.height = '100%';
    wrap.style.position = 'fixed';
    wrap.style.top = 0;
    wrap.style.left = 0;
    wrap.style.right = 0;
    wrap.style.bottom = 0;
    wrap.style.zIndex = 3000;
    wrap.style.overflow = 'auto';
    const head = el('div', 'settings-head');
    const headText = el('div', 'settings-head-text');
    headText.appendChild(el('h1', 'settings-title', I18n.t('settings')));
    headText.appendChild(el('p', 'settings-sub', I18n.t('settings_sub')));
    headText.appendChild(el('p', 'settings-remote-hint', I18n.t('remote_edit_hint')));
    const activeSource = Store.getActiveSource();
    const activeHost = activeSource && hostLabel(activeSource.server || activeSource.url);
    if (activeHost) headText.appendChild(el('p', 'settings-sub', I18n.t('server_url') + ' · ' + activeHost));
    head.appendChild(headText);

    // Botón "Atrás" visible en la cabecera: regresa al modal/pantalla anterior.
    // (La barra de nav quedaba cubierta por este panel fijo, por eso vive aquí.)
    const backBtn = el('button', 'btn settings-back focusable', '← ' + I18n.t('back'));
    backBtn.type = 'button';
    backBtn.tabIndex = 0;
    backBtn.addEventListener('click', () => {
      const before = Router.current;
      Router.back();
      if (Router.current === before) Router.go('home');
    });
    head.appendChild(backBtn);
    wrap.appendChild(head);

    // El foco inicial cae en el botón visible al entrar en Ajustes.
    setTimeout(() => {
      if (Router.current !== 'settings') return;
      if (document.getElementById('app-confirm-modal') || document.getElementById('legal-fullmodal')) return;
      const pinButton = params.focusParentalPin && wrap.querySelector('[data-settings-pin]');
      if (window.Focus && Focus.setFocus) Focus.setFocus(pinButton || backBtn);
    }, 60);

    const grid = el('div', 'settings-grid');
    grid.style.width = '100%';
    grid.style.maxWidth = 'none';
    grid.style.gap = '16px';
    grid.style.gridTemplateAreas = '"play catalog" "security legal" "exit exit"';

    function settingsIcon(paths) {
      const box = el('span', 'settings-card-icon');
      box.setAttribute('aria-hidden', 'true');
      box.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">' + paths + '</svg>';
      return box;
    }

    function makeCard(title, iconPaths, extraClass) {
      const card = el('section', 'settings-card' + (extraClass ? ' ' + extraClass : ''));
      const ch = el('div', 'settings-card-head');
      ch.appendChild(settingsIcon(iconPaths));
      ch.appendChild(el('h3', null, title));
      card.appendChild(ch);
      return card;
    }

    function makeToggle(cls, text) {
      const b = el('button', 'btn settings-toggle focusable' + (cls ? ' ' + cls : ''), text);
      b.type = 'button';
      b.tabIndex = 0;
      return b;
    }

    // --- Interfaz y reproducción ---
    const cardPlay = makeCard(I18n.t('ui_play'),
      '<rect x="2.5" y="4.5" width="19" height="15" rx="3"/><path d="M10 8.7v6.6l5.5-3.3L10 8.7Z" fill="currentColor" stroke="none"/>');
    {
      const f = el('div', 'field settings-field');
      f.appendChild(el('label', null, I18n.t('reduce_motion')));
      const b = makeToggle('', Store.getSettings().reduceMotion ? I18n.t('enabled') : I18n.t('disabled'));
      b.classList.toggle('is-on', !!Store.getSettings().reduceMotion);
      b.addEventListener('click', () => {
        Store.getSettings().reduceMotion = !Store.getSettings().reduceMotion;
        Store.saveSettings(); applyReduceMotion();
        b.textContent = Store.getSettings().reduceMotion ? I18n.t('enabled') : I18n.t('disabled');
        b.classList.toggle('is-on', !!Store.getSettings().reduceMotion);
      });
      f.appendChild(b);
      cardPlay.appendChild(f);
    }
    {
      const f = el('div', 'field settings-field');
      const info = el('div', 'settings-field-info');
      info.appendChild(el('label', null, I18n.t('buffer')));
      info.appendChild(el('span', 'settings-hint', I18n.t('buffer_hint')));
      f.appendChild(info);
      const ctrl = el('div', 'settings-control settings-control-col');
      const i = el('input'); i.type = 'number'; i.min = 5; i.max = 120;
      i.value = Store.getSettings().buffer;
      i.addEventListener('change', () => { Store.getSettings().buffer = Number(i.value) || 30; Store.saveSettings(); });
      ctrl.appendChild(i);
      f.appendChild(ctrl);
      cardPlay.appendChild(f);
    }
    grid.appendChild(cardPlay);

    // --- Catálogo y listas ---
    const cardCatalog = makeCard(I18n.t('catalog_lists'),
      '<path d="M4 6h16M4 12h16M4 18h10"/><circle cx="19" cy="18" r="1.6" fill="currentColor" stroke="none"/>');
    {
      const f = el('div', 'field settings-field');
      f.appendChild(el('label', null, I18n.t('auto_catalog')));
      const b = makeToggle('', Store.getSettings().autoRefreshCatalog !== false ? I18n.t('enabled_auto') : I18n.t('disabled_auto'));
      b.classList.toggle('is-on', Store.getSettings().autoRefreshCatalog !== false);
      b.addEventListener('click', () => {
        Store.getSettings().autoRefreshCatalog = Store.getSettings().autoRefreshCatalog === false;
        Store.saveSettings();
        b.textContent = Store.getSettings().autoRefreshCatalog !== false ? I18n.t('enabled_auto') : I18n.t('disabled_auto');
        b.classList.toggle('is-on', Store.getSettings().autoRefreshCatalog !== false);
        toast(Store.getSettings().autoRefreshCatalog !== false
          ? 'Las fuentes Xtream actualizarán su catálogo en segundo plano al iniciar.'
          : 'Actualización automática al iniciar desactivada.', 'success');
      });
      f.appendChild(b);
      cardCatalog.appendChild(f);
    }
    {
      const f = el('div', 'field settings-field');
      f.appendChild(el('label', null, I18n.t('my_iptv')));
      const row = el('div', 'settings-inline-actions');
      const bManage = el('button', 'btn primary focusable', I18n.t('manage_lists'));
      bManage.type = 'button';
      bManage.tabIndex = 0;
      bManage.addEventListener('click', () => Router.go('sources'));
      const bQr = el('button', 'btn focusable', I18n.t('qr_load'));
      bQr.type = 'button';
      bQr.tabIndex = 0;
      bQr.addEventListener('click', () => openRemoteQrModal());
      row.appendChild(bManage);
      row.appendChild(bQr);
      f.appendChild(row);
      cardCatalog.appendChild(f);
    }
    cardCatalog.appendChild(renderConnectionTest());
    grid.appendChild(cardCatalog);

    // --- Seguridad y licencia ---
    const cardSecurity = makeCard(I18n.t('security_license'),
      '<path d="M12 3 4.5 6v5.5c0 4.5 3.1 7.8 7.5 9.5 4.4-1.7 7.5-5 7.5-9.5V6L12 3Z"/><path d="m9.2 12.2 2 2 3.8-4"/>');
    {
      const f = el('div', 'field settings-field');
      f.appendChild(el('label', null, I18n.t('parental_pin')));
      const ctrl = el('div', 'settings-control settings-pin-control');
      const parental = Store.getParental();
      const hasPin = !!(parental.enabled && parental.pinHash);
      f.appendChild(el('div', 'catalog-load-sub', I18n.t(hasPin ? 'parental_active' : 'parental_not_set')));
      const b = el('button', 'btn focusable', I18n.t('configure_pin'));
      b.type = 'button'; b.tabIndex = 0;
      b.setAttribute('data-settings-pin', '');
      b.addEventListener('click', () => {
        const edit = () => openSourceDialog({
          title: I18n.t('configure_pin'),
          message: I18n.t('parental_edit_hint'),
          input: true,
          inputType: 'password',
          inputLabel: I18n.t('parental_pin'),
          confirmPin: true,
          pinVisibility: true,
          confirmLabel: I18n.t('parental_save'),
          onConfirm: pin => Parental.setPin(pin)
        });
        if (hasPin) requestParentalPin(edit);
        else edit();
      });
      ctrl.appendChild(b);
      f.appendChild(ctrl);
      if (hasPin) {
        const access = el('button', 'btn focusable', I18n.t(Parental.isUnlocked() ? 'parental_hide' : 'parental_show'));
        access.type = 'button';
        access.addEventListener('click', () => {
          if (Parental.isUnlocked()) {
            Parental.lockNow();
            Router.replace('settings');
          } else {
            requestParentalPin(() => {
              Parental.unlockSession();
              Router.replace('settings');
            });
          }
        });
        f.appendChild(access);
      }
      // --- Mover "LICENCIA DE POR VIDA" aquí ---
      const lic = el('div', 'field settings-field');
      lic.appendChild(el('label', null, I18n.t('lifetime')));
      const bl = el('button', 'btn focusable', I18n.t('activate_license'));
      bl.type = 'button'; bl.tabIndex = 0;
      bl.addEventListener('click', () => Router.go('license'));
      lic.appendChild(bl);
      f.appendChild(lic);
      cardSecurity.appendChild(f);
    }
    {
      const f = el('div', 'field settings-field');
      f.appendChild(el('label', null, I18n.t('license')));
      const b = el('button', 'btn focusable', I18n.t('view_license'));
      b.type = 'button'; b.tabIndex = 0;
      b.addEventListener('click', () => Router.go('license'));
      f.appendChild(b);
      cardSecurity.appendChild(f);
    }
    grid.appendChild(cardSecurity);

    // --- Legal y soporte ---
    const cardLegal = makeCard(I18n.t('legal_support'),
      '<path d="M6 3.5h9l4 4V20a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 5 20V5A1.5 1.5 0 0 1 6.5 3.5Z"/><path d="M14.5 3.5V8H19M8.5 12.5h7M8.5 16h5"/>');
    {
      const row = el('div', 'settings-inline-actions');
      const bP = el('button', 'btn focusable', I18n.t('privacy'));
      const bT = el('button', 'btn focusable', I18n.t('terms'));
      bP.type = 'button'; bP.tabIndex = 0;
      bT.type = 'button'; bT.tabIndex = 0;
      bP.addEventListener('click', () => openLegalDoc('privacy', bP));
      bT.addEventListener('click', () => openLegalDoc('terms', bT));
      row.appendChild(bP); row.appendChild(bT);
      cardLegal.appendChild(row);

      const contact = el('div', 'settings-contact');
      contact.appendChild(el('strong', null, I18n.t('lifetime')));
      contact.appendChild(el('p', null, I18n.t('legal_contact_short')));
      cardLegal.appendChild(contact);
    }
    grid.appendChild(cardLegal);

    // --- Sesión y salida ---
    const cardExit = makeCard(I18n.t('session_exit'),
      '<path d="M10 4H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h4"/><path d="M15 8l4 4-4 4M19 12H9"/>',
      'settings-card-wide settings-card-danger');
    {
      const row = el('div', 'settings-danger-actions');
      const bWipe = el('button', 'btn danger settings-action-btn focusable', I18n.t('wipe'));
      bWipe.type = 'button'; bWipe.tabIndex = 0;
      bWipe.addEventListener('click', () => requestWipeData(bWipe));
      const bExit = el('button', 'btn danger settings-action-btn focusable', I18n.t('exit_app'));
      bExit.type = 'button'; bExit.tabIndex = 0;
      bExit.addEventListener('click', () => requestExitApp(bExit));
      row.appendChild(bWipe);
      row.appendChild(bExit);
      cardExit.appendChild(row);
    }
    grid.appendChild(cardExit);

    wrap.appendChild(grid);
    root.appendChild(wrap);
  });

  // ============ LICENCIA / ACTIVACIÓN ============
  Router.register('license', async (root) => {
    const src = Store.getActiveSource();
    root.appendChild(topbar(src ? sourceDisplayName(src) : 'EDU-IPTV PRO'));
    root.appendChild(navBar('license', [
      { name: '← ' + I18n.t('back'), back: true, fallback: 'home' },
      { name: 'Mis listas', route: 'sources' }
    ]));

    const wrap = el('div', 'home-section license-wrap');
    wrap.appendChild(el('h2', null, I18n.t('license_title')));

    const statusBox = el('div', 'license-status');
    statusBox.id = 'license-status-box';
    wrap.appendChild(statusBox);
    root.appendChild(wrap);

    const deviceId = License.getDeviceId();
    const activationUrl = License.getActivationUrl();
    let currentStatus = null;
    let alive = true;

    function formatDate(ms) {
      const n = Number(ms);
      if (!Number.isFinite(n) || n <= 0) return '';
      try {
        return new Date(n).toLocaleDateString('es-ES', { day: '2-digit', month: '2-digit', year: 'numeric' });
      } catch (_) {
        return new Date(n).toLocaleDateString();
      }
    }

    function formatDateTime(ms) {
      const n = Number(ms);
      if (!Number.isFinite(n) || n <= 0) return '';
      try {
        return new Date(n).toLocaleString('es-ES', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
      } catch (_) {
        return new Date(n).toLocaleString();
      }
    }

    function statusSignature(st) {
      if (!st) return '';
      return [
        st.status || '',
        st.daysLeft == null ? '' : st.daysLeft,
        st.trialDays == null ? '' : st.trialDays,
        st.lifetime ? '1' : '0',
        st.offline ? '1' : '0',
        st.identity || '',
        st.macMasked || '',
        st.hardwareSource || '',
        st.graceHoursLeft == null ? '' : st.graceHoursLeft,
        st.expiresAt == null ? '' : st.expiresAt,
        st.trialStart == null ? '' : st.trialStart,
        st.warning || ''
      ].join('|');
    }

    function renderStatus(st) {
      statusBox.innerHTML = '';
      const grid = el('div', 'license-grid');

      const left = el('div', 'license-col-main');
      left.appendChild(el('h2', null, I18n.t('license_activation_heading')));

      let badgeText = I18n.t('license_pending');
      let badgeCls = 'unregistered';
      if (st && st.status === 'licensed') {
        badgeText = I18n.t('license_active');
        badgeCls = 'licensed';
      } else if (st && st.status === 'expired') {
        badgeText = I18n.t('trial_expired');
        badgeCls = 'expired';
      } else if (st && st.status === 'grace') {
        const gh = Math.max(1, Number(st.graceHoursLeft) || 1);
        badgeText = I18n.t('license_grace_badge').replace('{value}', gh);
        badgeCls = 'grace';
      } else if (st && st.status === 'unregistered') {
        badgeText = I18n.t('trial_unregistered');
        badgeCls = 'unregistered';
      } else if (st && st.daysLeft != null) {
        badgeText = I18n.t('license_trial_badge').replace('{value}', st.daysLeft);
        badgeCls = 'trial';
      }
      const badge = el('div', 'license-badge ' + badgeCls, badgeText);
      badge.id = 'license-badge';
      left.appendChild(badge);

      if (st && st.status === 'licensed') {
        const thanks = el('div', 'license-thanks');
        thanks.id = 'license-thanks';
        thanks.appendChild(el('div', 'license-thanks-title', I18n.t('thanks')));
        thanks.appendChild(el('div', 'license-thanks-text',
          I18n.t('license_saved_thanks')));
        left.appendChild(thanks);
      }

      if (st && st.offline) {
        let offlineText = I18n.t('license_offline_saved');
        if (st.status === 'grace') {
          offlineText = I18n.t('license_offline_grace');
        } else if (st.status === 'unregistered') {
          offlineText = I18n.t('license_offline_unregistered');
        }
        left.appendChild(el('div', 'license-offline-note', offlineText));
      }

      left.appendChild(el('p', null,
        I18n.t('license_trial_help')));

      const identity = (st && st.identity) ? String(st.identity) : 'device';
      const macMasked = (st && st.macMasked) ? String(st.macMasked) : '';
      const hwSource = (st && st.hardwareSource) ? String(st.hardwareSource) : '';
      if (macMasked) {
        const macBox = el('div', 'license-id license-id-mac');
        let macLabel = I18n.t('license_equipment_id');
        if (identity === 'mac') {
          macLabel = I18n.t('license_equipment_mac');
          if (hwSource === 'wired') macLabel += ' (ETHERNET)';
          else if (hwSource === 'wifi') macLabel += ' (WI-FI)';
        }
        macBox.appendChild(el('span', 'label', macLabel));
        const macVal = el('div', 'value', macMasked);
        macVal.id = 'license-mac-masked';
        macBox.appendChild(macVal);
        if (identity !== 'mac') {
          macBox.appendChild(el('div', 'license-mac-note', I18n.t('license_mac_note')));
        }
        left.appendChild(macBox);
      } else if (st && (identity === 'device' || st.warning === 'mac_unavailable')) {
        const fb = el('div', 'license-mac-warning', I18n.t('license_mac_warning'));
        fb.id = 'license-mac-fallback';
        left.appendChild(fb);
      }

      const idBox = el('div', 'license-id');
      idBox.appendChild(el('span', 'label', I18n.t('device_id')));
      const idVal = el('div', 'value', deviceId);
      idVal.id = 'license-device-id';
      idBox.appendChild(idVal);
      left.appendChild(idBox);

      if (st && (st.status === 'trial' || st.status === 'grace' || st.status === 'unregistered')) {
        let dateText = '';
        if (st.status === 'trial' && st.expiresAt != null) {
          const parts = [];
          if (st.trialStart != null) parts.push(I18n.t('license_trial_start').replace('{value}', formatDate(st.trialStart)));
          parts.push(I18n.t('license_trial_end').replace('{value}', formatDate(st.expiresAt)));
          parts.push(I18n.t('license_trial_duration').replace('{value}', (Number(st.trialDays) || License.TRIAL_DAYS)));
          dateText = parts.join(' · ');
        } else if (st.status === 'grace' && st.expiresAt != null) {
          dateText = I18n.t('license_grace_end').replace('{value}', formatDateTime(st.expiresAt));
        } else if (st.status === 'unregistered') {
          dateText = I18n.t('license_no_trial');
        }
        if (dateText) {
          const dates = el('div', 'license-dates', dateText);
          dates.id = 'license-dates';
          left.appendChild(dates);
        }
      }

      const steps = el('div', 'license-steps');
      steps.appendChild(el('div', null, I18n.t('step1')));
      steps.appendChild(el('div', null, I18n.t('step2')));
      steps.appendChild(el('div', null, I18n.t('step3')));
      left.appendChild(steps);

      const actions = el('div', 'license-actions');
      const btnRefresh = el('button', 'btn primary focusable', I18n.t('verify'));
      btnRefresh.id = 'license-check-btn';
      btnRefresh.type = 'button';
      btnRefresh.tabIndex = 0;
      btnRefresh.addEventListener('click', async function () {
        btnRefresh.disabled = true;
        btnRefresh.textContent = I18n.t('verifying');
        const updated = await License.checkStatus();
        if (!alive || Router.current !== 'license') return;
        const becameLicensed = updated && updated.status === 'licensed' &&
          (!currentStatus || currentStatus.status !== 'licensed');
        const becameTrial = updated && updated.status === 'trial' && currentStatus && currentStatus.status === 'grace';
        currentStatus = updated;
        renderStatus(updated);
        syncGraceBannerFromLocal();
        if (becameLicensed) toast(I18n.t('license_activated'), 'success');
        else if (becameTrial) toast(I18n.t('trial_registered'), 'success');
      });
      actions.appendChild(btnRefresh);

      if (!st || st.status !== 'licensed') {
        const btnReg = el('button', 'btn focusable', I18n.t('retry_registration'));
        btnReg.id = 'license-register-btn';
        btnReg.type = 'button';
        btnReg.tabIndex = 0;
        btnReg.addEventListener('click', async function () {
          btnReg.disabled = true;
          btnReg.textContent = I18n.t('registering');
          const prev = currentStatus;
          const updated = await License.registerOrGetStatus({ forceHardware: true });
          if (!alive || Router.current !== 'license') return;
          currentStatus = updated;
          renderStatus(updated);
          syncGraceBannerFromLocal();
          if (updated && updated.status === 'licensed' && (!prev || prev.status !== 'licensed')) {
            toast(I18n.t('license_activated'), 'success');
          } else if (updated && updated.status === 'trial' && prev && prev.status === 'grace') {
            toast(I18n.t('trial_registered'), 'success');
          } else if (updated && updated.ok && updated.status === 'grace') {
            toast(I18n.t('license_grace_retained'), 'error');
          } else if (updated && updated.status === 'expired') {
            toast(I18n.t('expired_activate'), 'error');
          } else if (!updated || !updated.ok || updated.status === 'unregistered') {
            toast(I18n.t('retry_connection'), 'error');
          }
        });
        actions.appendChild(btnReg);
      }

      const canContinue = !!(st && st.ok && (
        st.status === 'licensed' || st.status === 'trial' || st.status === 'grace'
      ));
      if (canContinue) {
        const btnContinue = el('button', 'btn focusable', I18n.t('continue'));
        btnContinue.id = 'license-continue-btn';
        btnContinue.type = 'button';
        btnContinue.tabIndex = 0;
        btnContinue.addEventListener('click', function () {
          License.stopPolling();
          const source = Store.getActiveSource();
          if (!source) Router.replace('login');
          else if (sourceNeedsConnection(source)) reconnectSource(source, true);
          else Router.replace('home');
        });
        actions.appendChild(btnContinue);
      }
      left.appendChild(actions);

      const right = el('div', 'license-qr');
      right.id = 'license-qr';
      right.setAttribute('data-url', activationUrl);
      const qrWrap = el('div', 'license-qr-box');
      const qrSvg = el('div', 'license-qr-svg');
      qrSvg.id = 'license-qr-svg';
      const svg = window.Qr && Qr.renderSvg ? Qr.renderSvg(activationUrl, 260) : '';
      if (svg) qrSvg.innerHTML = svg;
      else qrSvg.appendChild(el('div', 'license-qr-fallback', I18n.t('Pega este enlace en el navegador del móvil: ') + activationUrl));
      qrWrap.appendChild(qrSvg);
      right.appendChild(qrWrap);
      right.appendChild(el('p', 'license-qr-hint', I18n.t('scan_mobile')));
      right.appendChild(el('div', 'license-qr-url', activationUrl));

      grid.appendChild(left);
      grid.appendChild(right);
      statusBox.appendChild(grid);
    }

    currentStatus = await License.checkStatus();
    if (!alive || Router.current !== 'license') {
      alive = false;
      License.stopPolling();
      return;
    }
    renderStatus(currentStatus);
    syncGraceBannerFromLocal();

    window.__licenseReloadStatus = async function () {
      if (!alive || Router.current !== 'license') return null;
      const updated = await License.checkStatus();
      if (!alive || Router.current !== 'license') return null;
      if (statusSignature(updated) === statusSignature(currentStatus)) return updated;
      const prev = currentStatus;
      currentStatus = updated;
      renderStatus(updated);
      syncGraceBannerFromLocal();
      if (updated && updated.status === 'licensed' && (!prev || prev.status !== 'licensed')) {
        toast(I18n.t('license_activated'), 'success');
      } else if (updated && updated.status === 'trial' && prev && prev.status === 'grace') {
        toast(I18n.t('trial_registered'), 'success');
      }
      return updated;
    };

    License.startPolling(function (status) {
      if (!alive) return;
      if (Router.current !== 'license') {
        alive = false;
        License.stopPolling();
        return;
      }
      if (statusSignature(status) === statusSignature(currentStatus)) return;
      const prev = currentStatus;
      currentStatus = status;
      renderStatus(status);
      syncGraceBannerFromLocal();
      if (status && status.status === 'licensed' && (!prev || prev.status !== 'licensed')) {
        toast(I18n.t('license_activated'), 'success');
      } else if (status && status.status === 'trial' && prev && prev.status === 'grace') {
        toast(I18n.t('trial_registered'), 'success');
      }
    }, 4000);
  });

  // ============ BOOT ============
  function boot() {
    EduDiagnostics.record('app.boot');
    Store.loadAll();
    applyReduceMotion();
    Router.replace(I18n.hasSelectedLanguage() ? 'splash' : 'select-language');
    document.addEventListener('webOSRelaunch', () => {
      const system = window.webOSSystem || window.PalmSystem;
      if (restartOnRelaunch) {
        restartOnRelaunch = false;
        Router.reset(I18n.hasSelectedLanguage() ? 'splash' : 'select-language');
      }
      if (system && typeof system.activate === 'function') {
        try { system.activate(); } catch (_) {}
      }
    });
    window.__eduRouteChange = function (name) {
      if (connectionTestCancel) connectionTestCancel();
      if (catalogSearchClose) catalogSearchClose();
      if (name !== 'live') cancelLiveExpandPrompt(true);
      if (name !== 'legal') removeLegalScrollHandler();
      if (name === 'splash' || name === 'legal' || name === 'select-language') {
        hideGraceBanner();
        return;
      }
      syncGraceBannerFromLocal();
    };

    document.addEventListener('keydown', (evt) => {
      if (catalogSearchClose) {
        const editingSearch = evt.target.classList && evt.target.classList.contains('catalog-search-input');
        if (!editingSearch && handleCatalogShortcut(evt, false)) return;
        if (evt.key === 'Escape' || evt.keyCode === 461 || evt.keyCode === 10009) {
          catalogSearchClose();
          evt.preventDefault();
        } else if (editingSearch && evt.keyCode === 13 && !evt.isComposing) {
          evt.target.blur();
          const first = document.querySelector('.catalog-search-results button');
          if (first) Focus.setFocus(first);
          evt.preventDefault();
        } else if (!editingSearch) {
          Focus.handleKey(evt);
        }
        return;
      }
      revealPlayerControls();
      const vodModalOpen = !!document.getElementById('vod-loading-modal');
      const catalogModalOpen = !!document.getElementById('catalog-loading-modal');
      const remoteQrOpen = !!document.getElementById('remote-qr-modal');
      const sourceDialogOpen = !!document.getElementById('source-dialog-modal');
      const confirmModal = document.getElementById('app-confirm-modal');
      const confirmModalOpen = !!confirmModal;
      const legalFullOpen = !!document.getElementById('legal-fullmodal');
      if (confirmModal && confirmModal._selectShortcut) {
        const destination = catalogShortcutDestination(evt);
        if (destination) {
          evt.preventDefault();
          if (!evt.repeat) confirmModal._selectShortcut(destination);
          return;
        }
      }
      if (evt.keyCode === 405 || evt.key === 'ColorYellow' || evt.key === 'Yellow') {
        const focusedChannel = document.querySelector('.channel-item.focused, .channel-favorite.focused');
        if (focusedChannel && typeof focusedChannel._toggleFavorite === 'function') {
          focusedChannel._toggleFavorite();
          evt.preventDefault();
          return;
        }
      }
      if (evt.key === 'Escape' || evt.keyCode === 461 || evt.keyCode === 10009) {
        if (legalFullOpen) {
          if (legalFullClose) legalFullClose();
          evt.preventDefault();
          return;
        }
        if (confirmModalOpen) {
          if (confirmModalClose) confirmModalClose();
          evt.preventDefault();
          return;
        }
        if (catalogModalOpen) {
          if (catalogModalClose) catalogModalClose();
          evt.preventDefault();
          return;
        }
        if (remoteQrOpen) {
          if (remoteQrClose) remoteQrClose();
          evt.preventDefault();
          return;
        }
        if (vodModalOpen) {
          cancelVodLoading(true);
          evt.preventDefault();
          return;
        }
        if (sourceDialogOpen) {
          if (sourceDialogClose) sourceDialogClose();
          evt.preventDefault();
          return;
        }
        if (activePlayerControls && activePlayerControls.closeMenu && activePlayerControls.closeMenu()) {
          evt.preventDefault();
          return;
        }
        if (document.querySelector('.player-box.is-expanded')) {
          confirmStopFullscreen(() => {
            Player.stop();
            if (Router.current === 'player') Router.back();
          });
          evt.preventDefault();
          return;
        }
        if (Router.current && Router.current !== 'legal') {
          if (!Router.back()) exitApplication();
          evt.preventDefault();
        }
        return;
      }
      if (handleCatalogShortcut(evt, catalogModalOpen || remoteQrOpen || sourceDialogOpen || confirmModalOpen || legalFullOpen)) return;
      if (vodModalOpen || catalogModalOpen || remoteQrOpen || sourceDialogOpen || confirmModalOpen) {
        Focus.handleKey(evt);
        return;
      }
      if (evt.keyCode === 415 || evt.keyCode === 19 || evt.keyCode === 179) {
        Player.togglePlay();
        if (activePlayerControls && activePlayerControls.updatePlayIcon) setTimeout(activePlayerControls.updatePlayIcon, 0);
        evt.preventDefault();
        return;
      }
      if (evt.keyCode === 417) { if (Player && Player.seek) Player.seek(10); evt.preventDefault(); return; }
      if (evt.keyCode === 412) { if (Player && Player.seek) Player.seek(-10); evt.preventDefault(); return; }
      if (evt.keyCode === 413) {
        if (document.querySelector('.player-box.is-expanded')) {
          confirmStopFullscreen(() => {
            Player.stop();
            if (Router.current === 'player') Router.back();
          });
        } else if (Player && Player.stop) Player.stop();
        evt.preventDefault();
        return;
      }
      Focus.handleKey(evt);
    });

    document.addEventListener('pointermove', revealPlayerControls, { passive: true });
    document.addEventListener('pointerdown', revealPlayerControls, { passive: true });
    document.addEventListener('touchstart', revealPlayerControls, { passive: true });
    window.addEventListener('resize', () => {
      const viewport = document.querySelector('.catalog-vod-viewport');
      if (viewport) viewport._refreshVodList();
    });

    window.addEventListener('online', () => toast('Conexión restablecida.', 'success'));
    window.addEventListener('offline', () => toast('Sin conexión a Internet.', 'error'));
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();







