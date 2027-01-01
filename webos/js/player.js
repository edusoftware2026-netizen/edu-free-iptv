/* Reproductor: prioriza MSE en Simulator, nativo en TV real. */
(function () {
  'use strict';

  let videoEl = null;
  let hls = null;
  let mpegtsPlayer = null;
  let osdTimer = null;
  let retryCount = 0;
  let last = { url: null, title: '', key: null };
  let progressTimer = null;
  let pendingResume = null;
  let usingNative = false;
  let nativeFallbackTried = false;
  let hlsRelayTried = false;
  let suppressMediaError = false;
  let loadToken = 0;
  let lastKnownTime = 0;
  let progressiveRetries = 0;
  let progressiveRecoveryTimer = null;
  let progressiveRelayTried = false;
  let progressiveSeekTimer = null;
  let progressiveSeekTarget = 0;
  let mpegtsRetryCount = 0;
  let mpegtsTimer = null;
  let mpegtsWatchdog = null;
  let mpegtsStallTime = -1;
  let mpegtsStallCount = 0;
  let mpegtsTargets = null;
  let mpegtsTargetIndex = 0;
  let mpegtsConnectSeq = 0;
  let terminalStreamError = false;
  const MPEGTS_MAX_RETRIES = 8;

  // Secuencia opcional de enlaces para Live/VOD. Cada URL conserva su formato
  // original. La reproducción normal con Player.play sigue usando un solo URL.
  let playbackCandidates = null;
  let candidateAttemptTimer = null;
  const CANDIDATE_ATTEMPT_TIMEOUT = 12000;

  // Preferencias de pistas solo para VOD/Series (Live conserva su flujo actual).
  let vodAudioIndex = -1;
  let vodAudioLanguage = '';
  let vodAudioManual = false;
  let vodSubtitleIndex = -1;
  let vodSubtitleChosen = false;

  // Diagnóstico y recuperación de audio en VOD.
  let lastMode = '';
  let userMuted = false;
  let audioKickArmed = false;
  let audioKickCleanup = null;
  let audioCheckTimer = null;
  let audioCheckRunning = false;
  let audioCheckAttempts = 0;
  let audioWarningShown = false;
  let attemptStartedAt = 0;
  let playedCurrentAttempt = false;
  let bufferStartedAt = 0;
  let bufferNoticeTimer = null;
  let lastForceAudibleAt = 0;

  function isCurrentLive() {
    return /^live:/i.test(String(last.key || ''));
  }

  function tracePlayback(event, fields) {
    EduDiagnostics.record('playback.' + event, Object.assign({
      kind: isCurrentLive() ? 'live' : 'vod',
      attempt: loadToken,
      mode: lastMode,
      elapsed: attemptStartedAt ? Date.now() - attemptStartedAt : 0
    }, fields));
  }

  function clearBufferNotice() {
    if (bufferNoticeTimer !== null) clearTimeout(bufferNoticeTimer);
    bufferNoticeTimer = null;
    bufferStartedAt = 0;
  }

  function isSubtitleTextTrack(track) {
    const kind = String((track && track.kind) || '').toLowerCase();
    return kind !== 'metadata' && kind !== 'chapters';
  }

  function audioTrackLabel(track, index) {
    const name = String((track && (track.name || track.label)) || '').trim();
    const lang = String((track && (track.lang || track.language)) || '').trim();
    if (name && lang && name.toLowerCase().indexOf('(' + lang.toLowerCase() + ')') === -1) return name + ' (' + lang + ')';
    return name || lang || ('Audio ' + (index + 1));
  }

  function textTrackLabel(track, index) {
    const name = String((track && (track.name || track.label)) || '').trim();
    const lang = String((track && (track.lang || track.language)) || '').trim();
    if (name && lang && name.toLowerCase().indexOf('(' + lang.toLowerCase() + ')') === -1) return name + ' (' + lang + ')';
    return name || lang || ('Subtítulos ' + (index + 1));
  }

  function getAudioTrackList() {
    const out = [];
    if (!videoEl) return { mode: 'none', tracks: out };
    const hlsTracks = hls && Array.isArray(hls.audioTracks) ? hls.audioTracks : [];
    if (hlsTracks.length) {
      const current = Number(hls.audioTrack);
      for (let i = 0; i < hlsTracks.length; i++) {
        const t = hlsTracks[i] || {};
        out.push({
          index: i,
          label: audioTrackLabel(t, i),
          lang: String(t.lang || ''),
          selected: i === current
        });
      }
      return { mode: 'hls', tracks: out };
    }
    const list = videoEl.audioTracks;
    if (list && list.length) {
      for (let i = 0; i < list.length; i++) {
        const t = typeof list[i] !== 'undefined' ? list[i] : (list.item && list.item(i));
        if (!t) continue;
        out.push({
          index: i,
          label: audioTrackLabel(t, i),
          lang: String(t.language || ''),
          selected: !!t.enabled
        });
      }
      return { mode: 'native', tracks: out };
    }
    return { mode: 'none', tracks: out };
  }

  function getSubtitleTrackList() {
    const out = [];
    if (!videoEl) return { mode: 'none', tracks: out };
    const hlsTracks = hls && Array.isArray(hls.subtitleTracks) ? hls.subtitleTracks : [];
    if (hlsTracks.length) {
      const current = Number(hls.subtitleTrack);
      const display = hls.subtitleDisplay !== false;
      for (let i = 0; i < hlsTracks.length; i++) {
        const t = hlsTracks[i] || {};
        out.push({
          index: i,
          label: textTrackLabel(t, i),
          lang: String(t.lang || ''),
          selected: i === current && display
        });
      }
      return { mode: 'hls', tracks: out };
    }
    const list = videoEl.textTracks;
    if (list && list.length) {
      for (let i = 0; i < list.length; i++) {
        const t = typeof list[i] !== 'undefined' ? list[i] : (list.item && list.item(i));
        if (!t || !isSubtitleTextTrack(t)) continue;
        out.push({
          index: i,
          label: textTrackLabel(t, i),
          lang: String(t.language || ''),
          selected: t.mode === 'showing'
        });
      }
      return { mode: 'native', tracks: out };
    }
    return { mode: 'none', tracks: out };
  }

  function ensureVodNativeAudio() {
    if (!videoEl || isCurrentLive()) return;
    const list = videoEl.audioTracks;
    if (!list || !list.length) return;
    let target = -1;
    const preferred = preferredVodAudio(Array.from({ length: list.length },
      (_, i) => list[i] || (list.item && list.item(i))), 'language');
    if (vodAudioManual && vodAudioIndex >= 0 && vodAudioIndex < list.length) {
      target = vodAudioIndex;
    } else if (preferred >= 0) {
      target = preferred;
    } else {
      for (let i = 0; i < list.length; i++) {
        const t = typeof list[i] !== 'undefined' ? list[i] : (list.item && list.item(i));
        if (t && t.enabled) { target = i; break; }
      }
      if (target < 0) {
        for (let i = 0; i < list.length; i++) {
          const t = typeof list[i] !== 'undefined' ? list[i] : (list.item && list.item(i));
          const kind = String((t && t.kind) || '').toLowerCase();
          if (kind === 'main' || kind === 'main-desc' || !kind) { target = i; break; }
        }
      }
      if (target < 0) target = 0;
    }
    if (applyNativeAudio(list, target)) vodAudioIndex = target;
  }

  function preferredVodAudio(tracks, key) {
    if (!vodAudioLanguage) return -1;
    return tracks.findIndex(track => track && VodExtras.audioLanguage(track[key]) === vodAudioLanguage);
  }

  function applyNativeAudio(list, index) {
    const target = list[index] || (list.item && list.item(index));
    if (!target) return false;
    try {
      if (!target.enabled) target.enabled = true;
    } catch (_) { return false; }
    if (!target.enabled) return false;
    for (let i = 0; i < list.length; i++) {
      const other = list[i] || (list.item && list.item(i));
      if (i !== index && other && other.enabled) {
        try { other.enabled = false; } catch (_) {}
      }
    }
    return true;
  }

  function applyVodNativeSubtitles(index) {
    if (!videoEl) return false;
    const list = videoEl.textTracks;
    if (!list) return index === -1;
    if (index >= list.length) return false;
    let selected = index === -1;
    let otherShowing = false;
    for (let i = 0; i < list.length; i++) {
      const t = typeof list[i] !== 'undefined' ? list[i] : (list.item && list.item(i));
      if (!t || !isSubtitleTextTrack(t)) continue;
      try {
        if (index >= 0 && i === index) t.mode = 'showing';
        else if (t.mode === 'showing') t.mode = 'disabled';
      } catch (_) {}
      if (i === index) selected = t.mode === 'showing';
      else if (t.mode === 'showing') otherShowing = true;
    }
    return selected && !otherShowing;
  }

  function ensureVodNativeTracks() {
    if (!videoEl || isCurrentLive()) return;
    ensureVodNativeAudio();
    if (vodSubtitleChosen) applyVodNativeSubtitles(vodSubtitleIndex);
  }

  function ensureVodHlsTracks() {
    if (!hls || isCurrentLive()) return;
    const audioList = Array.isArray(hls.audioTracks) ? hls.audioTracks : [];
    if (audioList.length) {
      const preferred = preferredVodAudio(audioList, 'lang');
      if (!vodAudioManual && preferred >= 0) {
        try { if (hls.audioTrack !== preferred) hls.audioTrack = preferred; } catch (_) {}
        vodAudioIndex = preferred;
      } else if (vodAudioIndex >= 0 && vodAudioIndex < audioList.length) {
        try { if (hls.audioTrack !== vodAudioIndex) hls.audioTrack = vodAudioIndex; } catch (_) {}
      } else if (!(Number(hls.audioTrack) >= 0)) {
        let target = 0;
        for (let i = 0; i < audioList.length; i++) {
          if (audioList[i] && audioList[i].default) { target = i; break; }
        }
        try { hls.audioTrack = target; } catch (_) {}
        vodAudioIndex = target;
      } else {
        vodAudioIndex = Number(hls.audioTrack);
      }
    }
    const subtitleList = Array.isArray(hls.subtitleTracks) ? hls.subtitleTracks : [];
    if (vodSubtitleChosen && subtitleList.length) {
      const idx = (vodSubtitleIndex >= 0 && vodSubtitleIndex < subtitleList.length) ? vodSubtitleIndex : -1;
      try {
        hls.subtitleDisplay = idx >= 0;
        hls.subtitleTrack = idx;
      } catch (_) {}
    }
  }

  function getVideoMetadata() {
    if (!videoEl || !videoEl.videoHeight) return [];
    const height = videoEl.videoHeight;
    const level = hls && hls.levels && hls.levels[hls.currentLevel];
    const info = [height === 2160 ? 'UHD' : height === 1080 ? 'FHD' : height === 720 ? 'HD' : height + 'p'];
    if (level) {
      const videoCodec = level.videoCodec || '';
      const audioCodec = level.audioCodec || '';
      const fps = Number(level.attrs && level.attrs['FRAME-RATE']);
      if (videoCodec) info.push(/^avc[13]/i.test(videoCodec) ? 'H.264' : /^(hev1|hvc1)/i.test(videoCodec) ? 'H.265' : videoCodec);
      if (fps > 0 && isFinite(fps)) info.push(fps + ' fps');
      if (audioCodec) info.push(/^mp4a\.40\./i.test(audioCodec) ? 'AAC' : audioCodec);
    }
    return info;
  }

  function getTrackState() {
    const audio = getAudioTrackList();
    const subs = getSubtitleTrackList();
    return {
      isLive: isCurrentLive(),
      muted: !!(videoEl && videoEl.muted),
      volume: videoEl ? Number(videoEl.volume) : 0,
      audioMode: audio.mode,
      subtitleMode: subs.mode,
      audioTracks: audio.tracks,
      subtitleTracks: subs.tracks
    };
  }

  function setMuted(value) {
    if (!videoEl) return false;
    userMuted = !!value;
    try { videoEl.muted = !!value; } catch (_) {}
    return !!videoEl.muted;
  }

  function toggleMuted() {
    return setMuted(!(videoEl && videoEl.muted));
  }

  function selectAudioTrack(index, automatic) {
    if (!videoEl) return false;
    const idx = Number(index);
    if (!Number.isInteger(idx) || idx < 0) return false;
    const hlsTracks = hls && Array.isArray(hls.audioTracks) ? hls.audioTracks : [];
    if (hlsTracks.length) {
      if (idx >= hlsTracks.length) return false;
      try { hls.audioTrack = idx; } catch (_) { return false; }
      vodAudioIndex = idx;
      if (!automatic) rememberManualAudio();
      return true;
    }
    const list = videoEl.audioTracks;
    if (!list || idx >= list.length) return false;
    if (!applyNativeAudio(list, idx)) return false;
    vodAudioIndex = idx;
    if (!automatic) rememberManualAudio();
    return true;
  }

  function rememberManualAudio() {
    vodAudioManual = true;
    clearAudioCheck();
    audioCheckRunning = false;
  }

  function selectSubtitleTrack(index) {
    if (!videoEl) return false;
    const idx = Number(index);
    if (!isFinite(idx) || idx < -1) return false;
    const hlsTracks = hls && Array.isArray(hls.subtitleTracks) ? hls.subtitleTracks : [];
    if (hlsTracks.length) {
      if (idx >= hlsTracks.length) return false;
      try {
        hls.subtitleDisplay = idx >= 0;
        hls.subtitleTrack = idx;
      } catch (_) { return false; }
      vodSubtitleChosen = true;
      vodSubtitleIndex = idx;
      return true;
    }
    if (!applyVodNativeSubtitles(idx)) return false;
    vodSubtitleChosen = true;
    vodSubtitleIndex = idx;
    return true;
  }

  // Fuerza sonido audible en VOD: quita mute, restaura volumen y reaplica pistas.
  // También se usa desde el botón AUDIO cuando la TV no expone pistas.
  function forceAudible() {
    if (!videoEl) return getTrackState();
    userMuted = false;
    try { videoEl.muted = false; } catch (_) {}
    try { if (!(Number(videoEl.volume) > 0)) videoEl.volume = 1; } catch (_) {}
    ensureVodNativeTracks();
    ensureVodHlsTracks();
    if (videoEl.paused) {
      const promise = videoEl.play();
      if (promise && typeof promise.catch === 'function') promise.catch(() => {});
    }
    return getTrackState();
  }

  function forceAudibleIfNeeded() {
    if (!videoEl || isCurrentLive() || userMuted || audioKickArmed || !videoEl.muted) return;
    const now = Date.now();
    if (now - lastForceAudibleAt < 1000) return;
    lastForceAudibleAt = now;
    try { videoEl.muted = false; videoEl.volume = 1; } catch (_) {}
  }

  // Si la TV bloquea el autoplay con sonido, arrancamos silenciados y
  // reactivamos el audio en la primera interacción del control remoto.
  function disarmAudioKick() {
    const cleanup = audioKickCleanup;
    audioKickCleanup = null;
    audioKickArmed = false;
    if (cleanup) {
      try { cleanup(); } catch (_) {}
    }
  }

  function armAudioKick() {
    if (audioKickArmed) return;
    audioKickArmed = true;
    let timer = setTimeout(disarmAudioKick, 15000);
    function kick() {
      disarmAudioKick();
      if (!videoEl || isCurrentLive() || userMuted) return;
      if (videoEl.muted) {
        try { videoEl.muted = false; videoEl.volume = 1; } catch (_) {}
      }
      if (videoEl.paused) {
        const promise = videoEl.play();
        if (promise && typeof promise.catch === 'function') promise.catch(() => {});
      }
    }
    function cleanup() {
      clearTimeout(timer);
      if (document && document.removeEventListener) {
        document.removeEventListener('keydown', kick, true);
        document.removeEventListener('pointerdown', kick, true);
      }
    }
    audioKickCleanup = cleanup;
    if (document && document.addEventListener) {
      document.addEventListener('keydown', kick, true);
      document.addEventListener('pointerdown', kick, true);
    }
  }

  function clearAudioCheck() {
    if (audioCheckTimer) {
      clearTimeout(audioCheckTimer);
      audioCheckTimer = null;
    }
  }

  // En Chromium (webOS) webkitAudioDecodedByteCount permite detectar si el
  // decodificador está produciendo audio. Si se queda en 0 con varias pistas,
  // probamos la siguiente pista automáticamente (p. ej. AC-3 -> AAC).
  function scheduleAudioCheck() {
    if (isCurrentLive() || usingNative || vodAudioManual || vodAudioLanguage || audioCheckRunning) return;
    clearAudioCheck();
    audioCheckRunning = true;
    audioCheckAttempts = 0;
    audioCheckTimer = setTimeout(runAudioCheck, 6000);
  }

  function runAudioCheck() {
    audioCheckTimer = null;
    if (!videoEl || isCurrentLive() || usingNative || vodAudioManual || vodAudioLanguage) {
      audioCheckRunning = false;
      return;
    }
    if (videoEl.paused) {
      audioCheckTimer = setTimeout(runAudioCheck, 3000);
      return;
    }
    let bytes = null;
    try {
      if (typeof videoEl.webkitAudioDecodedByteCount === 'number') bytes = videoEl.webkitAudioDecodedByteCount;
    } catch (_) {}
    if (bytes === null) {
      audioCheckRunning = false;
      return;
    }
    if (bytes > 0) {
      audioCheckRunning = false;
      return;
    }
    const list = getAudioTrackList();
    if (list.tracks.length > 1 && audioCheckAttempts < list.tracks.length - 1) {
      audioCheckAttempts++;
      const next = (Number(vodAudioIndex) + 1) % list.tracks.length;
      if (selectAudioTrack(next, true)) {
        console.info('[EDU-IPTV][VOD-AUDIO] Sin audio decodificado; probando pista', next);
        showMsg('Sin audio. Probando otra pista...');
        setTimeout(hideMsg, 3500);
        audioCheckTimer = setTimeout(runAudioCheck, 6000);
        return;
      }
    }
    audioCheckRunning = false;
    if (audioWarningShown) return;
    audioWarningShown = true;
    console.warn('[EDU-IPTV][VOD-AUDIO] No se detecta audio decodificado en este VOD.');
    const warning = 'No se detecta audio en este contenido. Pulsa INFO.';
    const token = loadToken;
    showMsg(warning);
    setTimeout(function () {
      if (token !== loadToken) return;
      const box = videoEl && videoEl.parentNode;
      const message = box && box.querySelector('.player-msg');
      if (message && message.textContent === warning) hideMsg();
    }, 5000);
  }

  function getAudioDiagnostics() {
    const state = getTrackState();
    const v = videoEl;
    let bytes = null;
    try { if (v && typeof v.webkitAudioDecodedByteCount === 'number') bytes = v.webkitAudioDecodedByteCount; } catch (_) {}
    let moz = null;
    try { if (v && typeof v.mozHasAudio === 'boolean') moz = v.mozHasAudio; } catch (_) {}
    let error = null;
    try { if (v && v.error) error = { code: v.error.code, message: v.error.message || '' }; } catch (_) {}
    let format = '';
    let host = '';
    try {
      const u = new URL(String(last.url || ''));
      host = u.host || '';
      const m = String(u.pathname || '').match(/\.([a-z0-9]+)$/i);
      format = m ? m[1].toLowerCase() : '';
    } catch (_) {}
    return Object.assign({}, state, {
      mode: lastMode,
      format: format,
      host: host,
      readyState: v ? v.readyState : -1,
      networkState: v ? v.networkState : -1,
      paused: v ? !!v.paused : true,
      duration: v && isFinite(v.duration) ? v.duration : 0,
      currentTime: v ? Number(v.currentTime) || 0 : 0,
      videoWidth: v ? v.videoWidth || 0 : 0,
      videoHeight: v ? v.videoHeight || 0 : 0,
      audioTracksSupported: !!(v && 'audioTracks' in v),
      audioDecodedBytes: bytes,
      mozHasAudio: moz,
      error: error,
      userMuted: !!userMuted,
      ua: String(navigator.userAgent || ''),
      webos: !!(window.webOSSystem && !isSimulator())
    });
  }

  function isProgressiveVod() {
    if (isCurrentLive() || !last.url) return false;
    return !isHlsUrl(last.url) && !/\.ts(\?|$)/i.test(last.url);
  }

  function relayBase() {
    try {
      const stored = String(localStorage.getItem('eduwebos.relayUrl') || '').replace(/\/+$/, '');
      // Migrar el dominio antiguo del relay al Worker que también gestiona
      // la licencia y que contiene /api/proxy actualizado.
      if (!stored || /edu-iptv-relay\.eduvc71\.workers\.dev$/i.test(stored)) {
        return 'https://edu-iptv-license.eduvc71.workers.dev';
      }
      return stored;
    } catch (_) {
      return 'https://edu-iptv-relay.eduvc71.workers.dev';
    }
  }

  function isHlsUrl(url) {
    return /\.m3u8(\?|$)/i.test(String(url || ''));
  }

  function toTsUrl(url) {
    return String(url || '').replace(/\.m3u8(?=\?|$)/i, '.ts');
  }

  function destroyHls() {
    if (hls) { try { hls.destroy(); } catch (_) {} hls = null; }
  }

  function clearMpegtsWatchdog() {
    if (mpegtsWatchdog) {
      clearInterval(mpegtsWatchdog);
      mpegtsWatchdog = null;
    }
    mpegtsStallTime = -1;
    mpegtsStallCount = 0;
  }

  function destroyMpegts() {
    clearMpegtsWatchdog();
    if (!mpegtsPlayer) return;
    try { mpegtsPlayer.pause(); } catch (_) {}
    try { mpegtsPlayer.unload(); } catch (_) {}
    try { mpegtsPlayer.detachMediaElement(); } catch (_) {}
    try { mpegtsPlayer.destroy(); } catch (_) {}
    mpegtsPlayer = null;
  }

  function clearMpegtsReconnect() {
    if (mpegtsTimer) {
      clearTimeout(mpegtsTimer);
      mpegtsTimer = null;
    }
  }

  function isForbiddenStreamError(errType, errDetail) {
    const text = String([
      errType || '',
      errDetail || '',
      errDetail && (errDetail.msg || errDetail.detail || errDetail.type || errDetail.code || errDetail.status) || ''
    ].join(' '));
    return /(?:^|\D)403(?:\D|$)|forbidden|access.?denied|httpstatuscodeinvalid/i.test(text) ||
      (/networkerror/i.test(String(errType || '')) && /httpstatuscodeinvalid/i.test(String(errDetail || '')));
  }

  function clearCandidateAttemptTimer() {
    if (candidateAttemptTimer) {
      clearTimeout(candidateAttemptTimer);
      candidateAttemptTimer = null;
    }
  }

  function clearCandidateRun() {
    clearCandidateAttemptTimer();
    playbackCandidates = null;
  }

  function candidateFailureMessage() {
    try {
      if (window.I18n && typeof window.I18n.t === 'function') {
        return window.I18n.t(isCurrentLive() ? 'live_unavailable' : 'vod_unavailable');
      }
    } catch (_) {}
    if (isCurrentLive()) {
      return 'El enlace del canal no está disponible. Selecciona otro canal o actualiza la lista.';
    }
    return 'No se pudo reproducir este contenido. Selecciona otro contenido o actualiza la lista.';
  }

  function localizedPlayerMessage(key, fallback) {
    try {
      if (window.I18n && typeof window.I18n.t === 'function') return window.I18n.t(key);
    } catch (_) {}
    return fallback;
  }

  function finishCandidateFailure(message) {
    tracePlayback('failed');
    clearBufferNotice();
    const hadCandidates = !!playbackCandidates;
    clearCandidateRun();
    if (hadCandidates) {
      clearProgressiveRecovery();
      clearProgressiveSeekWatch();
      clearMpegtsReconnect();
      clearMpegtsWatchdog();
    }
    if (hadCandidates) {
      terminalStreamError = true;
    }
    if (hadCandidates && isCurrentLive()) {
      clearMpegtsReconnect();
      clearMpegtsWatchdog();
      mpegtsRetryCount = MPEGTS_MAX_RETRIES;
    }
    showMsg(hadCandidates ? candidateFailureMessage() : (message || 'No se pudo reproducir el stream en este reproductor.'));
  }

  function normalizeCandidates(candidates) {
    const list = Array.isArray(candidates) ? candidates : [candidates];
    const out = [];
    for (let i = 0; i < list.length; i++) {
      const item = list[i];
      const raw = typeof item === 'string' ? item : item && (item.url || item.src || item.link || item.streamUrl || item.stream_url);
      const url = String(raw || '').trim();
      if (!/^https?:\/\//i.test(url)) continue;
      if (out.indexOf(url) === -1) out.push(url);
    }
    return out;
  }

  function armCandidateAttemptTimer() {
    clearCandidateAttemptTimer();
    if (!playbackCandidates || !last.url) return;
    const run = playbackCandidates;
    const token = loadToken;
    // Si hay 2+ candidatos, usamos el temporizador para probar alternativas.
    // Si hay 1 solo, aún así establecemos un tiempo límite para no quedar colgado para siempre.
    candidateAttemptTimer = setTimeout(function () {
      candidateAttemptTimer = null;
      if (run !== playbackCandidates || token !== loadToken || !last.url) return;
      // A browser may leave the element paused after autoplay policy while the
      // media is already buffered. In that case do not discard a valid URL.
      if (videoEl && !videoEl.error && videoEl.readyState >= 2) return;
      tracePlayback('startup_timeout', { ready: videoEl ? videoEl.readyState : 0 });
      // Si hay más candidatos, intentamos el siguiente; si solo queda uno, fallamos.
      if (run.urls && run.urls.length > run.index + 1) {
        if (!tryNextCandidate('timeout')) finishCandidateFailure();
      } else {
        finishCandidateFailure();
      }
    }, CANDIDATE_ATTEMPT_TIMEOUT);
  }

  function tryNextCandidate(reason) {
    const run = playbackCandidates;
    if (!run || !run.urls || run.index + 1 >= run.urls.length) return false;
    const nextIndex = run.index + 1;
    const nextUrl = run.urls[nextIndex];
    run.index = nextIndex;
    tracePlayback('next_candidate', { candidate: nextIndex + 1, total: run.urls.length });
    clearCandidateAttemptTimer();
    console.info('[EDU-IPTV][CANDIDATE] intentando', nextIndex + 1, 'de', run.urls.length, reason || 'error');
    const result = play(nextUrl, run.title, run.key, { fromCandidates: true, run: run });
    return !!(result && result.ok);
  }

  function showUnavailableStream(message) {
    if (tryNextCandidate('stream-unavailable')) return;
    tracePlayback('failed');
    clearBufferNotice();
    const hadCandidates = !!playbackCandidates;
    clearCandidateRun();
    terminalStreamError = true;
    clearMpegtsReconnect();
    clearMpegtsWatchdog();
    mpegtsRetryCount = MPEGTS_MAX_RETRIES;
    showMsg(hadCandidates ? candidateFailureMessage() : (message || 'El enlace del canal no está disponible. Selecciona otro canal o actualiza la lista.'));
  }

  function scheduleMpegtsReconnect(reason) {
    if (!videoEl || !last.url || !isCurrentLive()) return false;
    if (terminalStreamError) return false;
    if (!mpegtsTargets || mpegtsTargetIndex >= mpegtsTargets.length) return false;
    const token = loadToken;
    const targets = mpegtsTargets;
    let index = mpegtsTargetIndex;
    destroyMpegts();
    clearMpegtsReconnect();
    if (reason) console.info('[EDU-IPTV][MSE-TS] reconectando:', reason);
    showMsg(localizedPlayerMessage('loading_channel', 'Cargando canal... espere por favor...'));

    if (mpegtsRetryCount < MPEGTS_MAX_RETRIES) {
      mpegtsRetryCount++;
      const delay = Math.min(450 + mpegtsRetryCount * 350, 2500);
      mpegtsTimer = setTimeout(function () {
        mpegtsTimer = null;
      if (terminalStreamError || token !== loadToken || !last.url) return;
        startMpegtsAttempt(targets, index, true);
      }, delay);
      return true;
    }

    if (index + 1 < targets.length) {
      index++;
      mpegtsTargetIndex = index;
      mpegtsRetryCount = 0;
      mpegtsTimer = setTimeout(function () {
        mpegtsTimer = null;
        if (terminalStreamError || token !== loadToken || !last.url) return;
        startMpegtsAttempt(targets, index, false);
      }, 400);
      return true;
    }

    if (tryNextCandidate('mpegts-targets-exhausted')) return true;
    finishCandidateFailure('No se pudo reproducir el stream en este reproductor.');
    return false;
  }

  function ensureVideo(container) {
    if (videoEl && videoEl.parentNode === container) return videoEl;
    if (videoEl && videoEl.parentNode) videoEl.parentNode.removeChild(videoEl);

    videoEl = document.createElement('video');
    videoEl.setAttribute('playsinline', '');
    videoEl.setAttribute('webkit-playsinline', '');
    videoEl.setAttribute('autoplay', '');
    videoEl.preload = 'auto';
    container.appendChild(videoEl);

    videoEl.addEventListener('error', onError);
    videoEl.addEventListener('loadedmetadata', () => {
      if (last.url) tracePlayback('metadata', { width: videoEl.videoWidth, height: videoEl.videoHeight });
    });
    videoEl.addEventListener('waiting', () => {
      if (!last.url || terminalStreamError) return;
      if (bufferStartedAt) return;
      bufferStartedAt = Date.now();
      tracePlayback('waiting', { ready: videoEl.readyState, initial: !playedCurrentAttempt, seeking: videoEl.seeking });
      if (!playedCurrentAttempt) {
        if (isCurrentLive()) showMsg(localizedPlayerMessage('loading_channel', 'Cargando canal... espere por favor...'));
        return;
      }
      const token = loadToken;
      bufferNoticeTimer = setTimeout(() => {
        bufferNoticeTimer = null;
        if (token === loadToken && bufferStartedAt && !terminalStreamError && !videoEl.paused) {
          showMsg(localizedPlayerMessage('buffering', 'Almacenando en búfer…'));
        }
      }, 700);
    });
    videoEl.addEventListener('stalled', () => {
      if (last.url && !terminalStreamError) tracePlayback('stalled', { ready: videoEl.readyState });
    });
    videoEl.addEventListener('playing', () => {
      if (last.url) tracePlayback('playing', {
        first: !playedCurrentAttempt,
        bufferedMs: bufferStartedAt ? Date.now() - bufferStartedAt : 0,
        muted: videoEl.muted
      });
      playedCurrentAttempt = true;
      clearBufferNotice();
      clearCandidateAttemptTimer();
      hideMsg();
      if (isCurrentLive()) {
        mpegtsRetryCount = 0;
      } else {
        ensureVodNativeTracks();
        forceAudibleIfNeeded();
        scheduleAudioCheck();
        progressiveRetries = 0;
        progressiveRelayTried = false;
        if (progressiveRecoveryTimer) { clearTimeout(progressiveRecoveryTimer); progressiveRecoveryTimer = null; }
        clearProgressiveSeekWatch();
      }
    });
    videoEl.addEventListener('volumechange', () => {
      if (!isCurrentLive()) forceAudibleIfNeeded();
    });
    videoEl.addEventListener('seeking', () => {
      if (videoEl && !isCurrentLive()) {
        lastKnownTime = Number(videoEl.currentTime) || 0;
        if (isProgressiveVod()) armProgressiveSeekWatch();
      }
    });
    let nativeAudioTracks = null;
    function applyLateNativeAudio() {
      if (last.url && !isCurrentLive() && !(hls && hls.audioTracks && hls.audioTracks.length)) ensureVodNativeAudio();
    }
    videoEl.addEventListener('loadedmetadata', () => {
      if (isCurrentLive()) return;
      const tracks = videoEl.audioTracks;
      if (nativeAudioTracks !== tracks) {
        if (nativeAudioTracks && nativeAudioTracks.removeEventListener) {
          nativeAudioTracks.removeEventListener('addtrack', applyLateNativeAudio);
        }
        if (tracks && tracks.addEventListener) tracks.addEventListener('addtrack', applyLateNativeAudio);
        nativeAudioTracks = tracks;
      }
      ensureVodNativeTracks();
    });
    videoEl.addEventListener('loadeddata', () => { if (!isCurrentLive()) ensureVodNativeTracks(); });
    videoEl.addEventListener('canplay', () => { if (!isCurrentLive()) ensureVodNativeTracks(); });
    videoEl.addEventListener('timeupdate', () => {
      if (videoEl && !isCurrentLive() && !videoEl.seeking && !videoEl.error) {
        lastKnownTime = Number(videoEl.currentTime) || 0;
        if (progressiveSeekTimer && lastKnownTime > progressiveSeekTarget + 0.25) {
          clearProgressiveSeekWatch();
        }
      }
      onTimeUpdate();
    });
    videoEl.addEventListener('pause', saveProgressNow);
    videoEl.addEventListener('ended', () => {
      if (!isCurrentLive() && last.key) Store.clearProgress(last.key);
    });
    return videoEl;
  }

  function mediaErrorMessage(err) {
    if (!err) return 'No se pudo reproducir.';
    if (err.code === 4) return 'No se pudo reproducir este stream en este reproductor (formato no compatible o servidor rechazó la conexión).';
    if (err.code === 3) return 'Error de decodificación.';
    if (err.code === 2) return 'Error de red al cargar el stream.';
    if (err.code === 1) return 'Reproducción abortada.';
    return 'No se pudo reproducir.';
  }

  function clearProgressiveRecovery() {
    if (progressiveRecoveryTimer) {
      clearTimeout(progressiveRecoveryTimer);
      progressiveRecoveryTimer = null;
    }
  }

  function clearProgressiveSeekWatch() {
    if (progressiveSeekTimer) {
      clearTimeout(progressiveSeekTimer);
      progressiveSeekTimer = null;
    }
  }

  function armProgressiveSeekWatch() {
    if (!videoEl || !isProgressiveVod()) return;
    clearProgressiveSeekWatch();
    const token = loadToken;
    const target = Math.max(0, Number(videoEl.currentTime) || 0);
    progressiveSeekTarget = target;
    progressiveSeekTimer = setTimeout(function () {
      progressiveSeekTimer = null;
      if (token !== loadToken || !videoEl || !last.url || !isProgressiveVod()) return;
      if (videoEl.paused || videoEl.ended) return;
      const stuck = videoEl.seeking || videoEl.readyState < 2 ||
        (Number(videoEl.currentTime) || 0) <= target + 0.15;
      if (!stuck) return;
      console.info('[EDU-IPTV][VOD] Búsqueda estancada en', target.toFixed(1), 's; recuperando...');
      lastKnownTime = target;
      if (!recoverProgressivePlayback()) {
        showMsg('No se pudo reanudar la reproducción en la posición seleccionada.');
      }
    }, 9000);
  }

  function recoverProgressivePlayback() {
    if (!videoEl || !last.url) return false;
    if (!isProgressiveVod()) return false;
    if (progressiveRetries >= 3) return false;

    progressiveRetries++;
    const myToken = loadToken;
    const resumeAt = Math.max(0, Number(lastKnownTime) || 0);
    let sourceUrl = last.url;
    if (progressiveRetries >= 2 && !progressiveRelayTried) {
      const relay = relayUrl(last.url);
      if (relay && relay !== last.url) {
        progressiveRelayTried = true;
        sourceUrl = relay;
        console.info('[EDU-IPTV][VOD] Reintento vía relay');
      }
    }
    console.info('[EDU-IPTV][VOD] Recuperando reproducción en', resumeAt.toFixed(1), 's (intento', progressiveRetries + ')');
    clearProgressiveRecovery();
    clearProgressiveSeekWatch();

    suppressMediaError = true;
    try { videoEl.pause(); } catch (_) {}
    try { videoEl.removeAttribute('src'); } catch (_) {}
    try { videoEl.load(); } catch (_) {}
    suppressMediaError = false;

    let restored = false;
    function applyResume() {
      if (!videoEl || myToken !== loadToken) return;
      try {
        if (!restored && resumeAt > 0.5) {
          const dur = Number(videoEl.duration);
          const target = isFinite(dur) && dur > 1 ? Math.min(resumeAt, Math.max(0, dur - 1)) : resumeAt;
          videoEl.currentTime = target;
          restored = true;
        }
      } catch (_) {}
      startPlayback();
    }
    function onRecoveredPlaying() {
      if (!videoEl || myToken !== loadToken) return;
      videoEl.removeEventListener('loadedmetadata', applyResume);
      videoEl.removeEventListener('canplay', applyResume);
      progressiveRetries = 0;
      progressiveRelayTried = false;
      hideMsg();
    }

    videoEl.addEventListener('loadedmetadata', applyResume, { once: true });
    videoEl.addEventListener('canplay', applyResume, { once: true });
    videoEl.addEventListener('playing', onRecoveredPlaying, { once: true });

    progressiveRecoveryTimer = setTimeout(function () {
      progressiveRecoveryTimer = null;
      if (myToken !== loadToken || !last.url) return;
      if (videoEl && !videoEl.paused && videoEl.readyState >= 2 && !videoEl.error) return;
      if (!recoverProgressivePlayback()) {
        if (myToken === loadToken) showMsg('No se pudo reanudar la reproducción en la posición seleccionada.');
      }
    }, 7000);

    videoEl.src = sourceUrl;
    try { videoEl.load(); } catch (_) {}
    startPlayback();
    return true;
  }

  function onError() {
    if (suppressMediaError || !last.url) return;
    if (terminalStreamError) return;
    const err = videoEl && videoEl.error;
    clearBufferNotice();
    tracePlayback('media_error', { code: err ? err.code : 0, ready: videoEl ? videoEl.readyState : 0 });

    // VOD progresivo (MP4/MKV): no recargar desde cero ni mostrar el error al
    // primer fallo de Range; reconectar manteniendo la posición actual.
    if (isProgressiveVod()) {
      if (recoverProgressivePlayback()) return;
      if (tryNextCandidate('vod-error')) return;
      finishCandidateFailure(mediaErrorMessage(err));
      return;
    }

    // Directo por MPEG-TS: si el MediaSource o el stream falla, reconectar el
    // pipeline mpegts en lugar de reiniciar toda la cadena HLS.
    if (isCurrentLive() && mpegtsPlayer) {
      console.info('[EDU-IPTV][MSE-TS] Error de video, reconectando...');
      if (scheduleMpegtsReconnect('video-error')) return;
    }

    const msg = mediaErrorMessage(err);

    // Si el reproductor nativo no pudo con el formato (típico en el emulador
    // cuando intenta abrir HLS/TS de forma nativa), pasar a MSE (HLS.js/mpegts).
    if (usingNative && !nativeFallbackTried && last.url && (!err || err.code === 3 || err.code === 4)) {
      nativeFallbackTried = true;
      usingNative = false;
      console.info('[EDU-IPTV][FALLBACK] Fallo nativo, intentando MSE...');
      showMsg(isCurrentLive()
        ? localizedPlayerMessage('loading_channel', 'Cargando canal... espere por favor...')
        : localizedPlayerMessage('loading_content', 'Cargando...'));
      suppressMediaError = true;
      try { if (videoEl) { videoEl.removeAttribute('src'); videoEl.load(); } } catch (_) {}
      suppressMediaError = false;
      tryLoadMse();
      return;
    }

    if (retryCount < 1 && last.url) {
      retryCount++;
      const retryUrl = last.url;
      const retryToken = loadToken;
      setTimeout(() => {
        if (!last.url || last.url !== retryUrl || loadToken !== retryToken) return;
        showMsg(isCurrentLive()
          ? localizedPlayerMessage('loading_channel', 'Cargando canal... espere por favor...')
          : localizedPlayerMessage('loading_content', 'Cargando...'));
        tryLoad();
      }, 1500);
      showMsg(msg);
      return;
    }

    if (tryNextCandidate('media-error')) return;
    finishCandidateFailure(msg);
  }

  function isSimulator() {
    const ua = String(navigator.userAgent || '');
    const sys = window.webOSSystem || null;
    let model = String((sys && (sys.modelName || sys.model || sys.deviceInfo)) || '');
    try {
      const raw = sys && (sys.deviceInfoJSON || sys.deviceInfo);
      if (raw) {
        const info = typeof raw === 'string' ? JSON.parse(raw) : raw;
        if (info && typeof info === 'object') {
          model += ' ' + String(info.modelName || info.deviceInfo || info.platformVersion || '') + ' ' + JSON.stringify(info);
        }
      }
    } catch (_) {
      try { model += ' ' + String((sys && (sys.deviceInfoJSON || sys.deviceInfo)) || ''); } catch (_) {}
    }
    const desktopUa = /Windows NT|Macintosh|Mac OS X|CrOS|Electron\//i.test(ua);
    return desktopUa || /simulator|emulador/i.test(ua) || /simulator/i.test(model) || /WEBOS\d+_SIMULATOR/i.test(model);
  }

  function isRealWebOS() {
    return !!(window.webOSSystem && !isSimulator());
  }

  function loadScript(src, globalName) {
    if (window[globalName]) return Promise.resolve(window[globalName]);
    return new Promise(function (resolve, reject) {
      const existing = document.querySelector('script[data-player-lib="' + globalName + '"]');
      if (existing) {
        existing.addEventListener('load', function () { resolve(window[globalName]); });
        existing.addEventListener('error', reject);
        return;
      }
      const script = document.createElement('script');
      script.src = src;
      script.async = true;
      script.setAttribute('data-player-lib', globalName);
      script.onload = function () { resolve(window[globalName]); };
      script.onerror = reject;
      document.head.appendChild(script);
    });
  }

  function relayUrl(url) {
    const relay = relayBase();
    if (!relay) return url;
    return relay + '/api/proxy?url=' + encodeURIComponent(url);
  }

  function isXtreamStreamUrl(url) {
    return /\/(?:live|movie|series)\/[^/]+\/[^/]+\/[^/]+\.(?:ts|m3u8|mp4|mkv)(?:\?|$)/i.test(String(url || ''));
  }

  function toHlsUrl(url) {
    return String(url || '').replace(/\.ts(?=\?|$)/i, '.m3u8');
  }

  function startPlayback() {
    if (!videoEl) return;
    const token = loadToken;
    const promise = videoEl.play();
    if (promise && typeof promise.catch === 'function') {
      promise.catch((err) => {
        if (token !== loadToken) return;
        const blocked = !!(err && (err.name === 'NotAllowedError' || err.name === 'SecurityError'));
        tracePlayback('play_rejected', { blocked });
        if (isCurrentLive()) {
          try {
            const retry = videoEl.play();
            if (retry && typeof retry.catch === 'function') retry.catch(() => {});
          } catch (_) {}
          return;
        }
        if (!blocked) return;
        // VOD: si webOS bloquea el autoplay con sonido, iniciar silenciado
        // (permitido) y reactivar el audio con la primera tecla del control.
        armAudioKick();
        try { videoEl.muted = true; } catch (_) {}
        try {
          const retry = videoEl.play();
          if (retry && typeof retry.catch === 'function') retry.catch(() => {});
        } catch (_) {}
      });
    }
  }

  function tryLoadNative() {
    if (!videoEl || !last.url) return false;
    usingNative = true;
    lastMode = 'native';
    const source = Store.getActiveSource();
    const directXtream = !!((source && source.type === 'xtream') || isXtreamStreamUrl(last.url));
    const isTs = /\.ts(\?|$)/i.test(last.url);

    if (directXtream && isTs) {
      tracePlayback('transport', { transport: 'native_hls', relay: false });
      const hlsUrl = toHlsUrl(last.url);
      console.info('[EDU-IPTV][NATIVE] TS → HLS');
      videoEl.src = hlsUrl;
      startPlayback();
      return true;
    }

    const playbackUrl = directXtream ? last.url : relayUrl(last.url);
    tracePlayback('transport', { transport: 'native', relay: playbackUrl !== last.url });
    console.info('[EDU-IPTV][NATIVE] direct');
    videoEl.src = playbackUrl;
    startPlayback();
    return true;
  }

  function makeRelayLoader(Hls) {
    try {
      const BaseLoader = Hls && Hls.DefaultConfig && Hls.DefaultConfig.loader;
      if (!BaseLoader) return null;
      const base = relayBase();
      if (!base) return null;
      return function RelayLoader(config) {
        const loader = new BaseLoader(config);
        const originalLoad = loader.load.bind(loader);
        loader.load = function (context, cfg, callbacks) {
          if (context && context.url && context.url.indexOf(base + '/api/proxy?url=') !== 0) {
            context.url = base + '/api/proxy?url=' + encodeURIComponent(context.url);
          }
          return originalLoad(context, cfg, callbacks);
        };
        return loader;
      };
    } catch (_) {
      return null;
    }
  }

  function attachHls(Hls, hlsUrl, viaRelay) {
    if (!videoEl || !last.url) return;
    const token = loadToken;
    lastMode = viaRelay ? 'hls-relay' : 'hls';
    clearMpegtsReconnect();
    destroyHls();
    destroyMpegts();
    try {
      const options = {
        enableWorker: false,
        lowLatencyMode: false,
        maxBufferLength: 15,
        maxBufferSize: 30 * 1024 * 1024,
        manifestLoadingMaxRetry: viaRelay ? 1 : 0,
        fragLoadingMaxRetry: 3,
        levelLoadingMaxRetry: 3,
        xhrSetup: function (xhr) {
          xhr.withCredentials = false;
        }
      };
      if (viaRelay) {
        const RelayLoader = makeRelayLoader(Hls);
        if (RelayLoader) options.loader = RelayLoader;
      }
      hls = new Hls(options);
      const HLS_EV = (Hls && Hls.Events) || {};
      if (HLS_EV.MANIFEST_PARSED) {
        hls.on(HLS_EV.MANIFEST_PARSED, function () {
          if (token !== loadToken) return;
          ensureVodHlsTracks();
          startPlayback();
        });
      }
      if (HLS_EV.AUDIO_TRACKS_UPDATED) {
        hls.on(HLS_EV.AUDIO_TRACKS_UPDATED, function () {
          if (token !== loadToken) return;
          ensureVodHlsTracks();
          if (videoEl && !isCurrentLive()) videoEl.dispatchEvent(new Event('edu-vod-audio-tracks'));
        });
      }
      if (!isCurrentLive() && HLS_EV.AUDIO_TRACK_SWITCHED) {
        hls.on(HLS_EV.AUDIO_TRACK_SWITCHED, function () {
          if (token === loadToken && videoEl) videoEl.dispatchEvent(new Event('edu-vod-audio-tracks'));
        });
      }
      if (HLS_EV.SUBTITLE_TRACKS_UPDATED) {
        hls.on(HLS_EV.SUBTITLE_TRACKS_UPDATED, function () {
          if (token !== loadToken) return;
          ensureVodHlsTracks();
        });
      }
      hls.on(HLS_EV.ERROR || 'hlsError', function (e, d) {
        if (token !== loadToken) return;
        if (!d || !d.fatal) return;
        console.error('[EDU-IPTV][MSE-HLS]', d.type, d.details || '');
        tracePlayback('hls_error', { relay: !!viaRelay, status: Number(d.response && d.response.code) || 0 });
        destroyHls();
        if (!viaRelay && !hlsRelayTried) {
          hlsRelayTried = true;
          console.info('[EDU-IPTV][FALLBACK] HLS directo falló, intentando HLS vía relay...');
          attachHls(Hls, hlsUrl, true);
          return;
        }
        if (startMpegtsChain()) return;
        if (!viaRelay) {
          videoEl.src = hlsUrl;
          startPlayback();
        } else {
          if (tryNextCandidate('hls-fatal')) return;
          finishCandidateFailure('No se pudo reproducir el stream en este reproductor.');
        }
      });
      console.info('[EDU-IPTV][MSE] format: hls', viaRelay ? '(relay)' : '(direct)');
      tracePlayback('transport', { transport: 'hls_js', relay: !!viaRelay });
      hls.loadSource(hlsUrl);
      hls.attachMedia(videoEl);
      startPlayback();
    } catch (_) {
      destroyHls();
      if (startMpegtsChain()) return;
      try {
        videoEl.src = hlsUrl;
        startPlayback();
      } catch (__) {
        if (tryNextCandidate('hls-exception')) return;
        finishCandidateFailure('No se pudo reproducir el stream en este reproductor.');
      }
    }
  }

  function startMpegtsAttempt(targets, index, isReconnect) {
    if (!videoEl || !last.url) return false;
    if (terminalStreamError) return false;
    lastMode = 'mpegts';
    if (index >= targets.length) {
      if (tryNextCandidate('mpegts-index-exhausted')) return true;
      finishCandidateFailure('No se pudo reproducir el stream en este reproductor.');
      return false;
    }
    const token = loadToken;
    const seq = ++mpegtsConnectSeq;
    mpegtsTargets = targets;
    mpegtsTargetIndex = index;
    if (!isReconnect) mpegtsRetryCount = 0;
    const target = targets[index];
    loadScript('vendor/mpegts.min.js', 'mpegts').then(function (mpegts) {
      if (!videoEl || !last.url || token !== loadToken || seq !== mpegtsConnectSeq) return;
      if (!mpegts || !mpegts.isSupported || !mpegts.isSupported()) {
        if (index + 1 < targets.length) { startMpegtsAttempt(targets, index + 1, false); return; }
        if (tryNextCandidate('mpegts-unsupported')) return;
        finishCandidateFailure('El formato del stream no es compatible con este reproductor.');
        return;
      }
      destroyHls();
      destroyMpegts();
      let movedOn = false;
      try {
        console.info('[EDU-IPTV][MSE-TS] intento', index + 1, 'de', targets.length, isReconnect ? '(reconexión)' : '');
        tracePlayback('transport', { transport: 'mpegts', relay: target !== last.url, reconnect: !!isReconnect });
        mpegtsPlayer = mpegts.createPlayer(
          { type: 'mpegts', isLive: true, url: target },
          {
            enableWorker: false,
            enableStashBuffer: true,
            stashInitialSize: 256 * 1024,
            liveBufferLatencyChasing: false,
            autoCleanupSourceBuffer: true
          }
        );
        mpegtsPlayer.attachMediaElement(videoEl);
        mpegtsPlayer.on(mpegts.Events.ERROR, function (errType, errDetail) {
          if (movedOn || token !== loadToken || seq !== mpegtsConnectSeq) return;
          movedOn = true;
          const detail = (errDetail && (errDetail.msg || errDetail.detail || errDetail.type)) || errDetail || '';
          console.warn('[EDU-IPTV][MSE-TS] error de stream:', errType || '', detail);
          tracePlayback('mpegts_error', { status: Number(errDetail && (errDetail.code || errDetail.status)) || 0 });
          if (isForbiddenStreamError(errType, errDetail) || /networkerror/i.test(String(errType || '') + ' ' + String(errDetail || ''))) {
            showUnavailableStream('El enlace del canal no está disponible. Selecciona otro canal o actualiza la lista.');
            return;
          }
          scheduleMpegtsReconnect('stream-error');
        });
        mpegtsPlayer.load();
        startPlayback();
        clearMpegtsWatchdog();
        mpegtsStallTime = -1;
        mpegtsStallCount = 0;
        mpegtsWatchdog = setInterval(function () {
          if (seq !== mpegtsConnectSeq || token !== loadToken || !videoEl || !mpegtsPlayer) {
            clearMpegtsWatchdog();
            return;
          }
          if (videoEl.paused || videoEl.ended) return;
          const t = Number(videoEl.currentTime) || 0;
          if (videoEl.readyState >= 2 && !videoEl.seeking && t > mpegtsStallTime + 0.12) {
            mpegtsStallTime = t;
            mpegtsStallCount = 0;
            return;
          }
          mpegtsStallCount++;
          if (mpegtsStallCount >= 5) {
            console.info('[EDU-IPTV][MSE-TS] Stream estancado, reconectando...');
            movedOn = true;
            scheduleMpegtsReconnect('stall');
          }
        }, 3000);
      } catch (_) {
        destroyMpegts();
        if (index + 1 < targets.length) startMpegtsAttempt(targets, index + 1, false);
        else if (tryNextCandidate('mpegts-exception')) return;
        else finishCandidateFailure('No se pudo reproducir el stream en este reproductor.');
      }
    }).catch(function () {
      if (token !== loadToken || seq !== mpegtsConnectSeq) return;
      if (index + 1 < targets.length) startMpegtsAttempt(targets, index + 1, false);
      else if (tryNextCandidate('mpegts-loader-error')) return;
      else finishCandidateFailure('No se pudo reproducir el stream en este reproductor.');
    });
    return true;
  }

  function startMpegtsChain() {
    if (!videoEl || !last.url) return false;
    // HLS debe permanecer HLS. Convertir un manifiesto .m3u8 a .ts fabrica
    // una ruta que muchos proveedores rechazan con 403. MPEG-TS queda
    // reservado para URLs .ts que ya entrega la fuente original.
    if (isHlsUrl(last.url)) return false;
    clearMpegtsReconnect();
    destroyHls();
    destroyMpegts();
    const tsUrl = toTsUrl(last.url);
    const targets = [];
    const relay = relayBase();
    if (relay) {
      const proxied = relayUrl(tsUrl);
      if (proxied && proxied !== tsUrl) targets.push(proxied);
    }
    if (targets.indexOf(tsUrl) === -1) targets.push(tsUrl);
    mpegtsRetryCount = 0;
    console.info('[EDU-IPTV][FALLBACK] Intentando MPEG-TS con', targets.length, 'rutas...');
    return startMpegtsAttempt(targets, 0, false);
  }

  function tryLoadMse() {
    if (!videoEl || !last.url) return;
    usingNative = false;
    lastMode = 'mse';
    const isM3U8 = isHlsUrl(last.url);
    const isTs = /\.ts(\?|$)/i.test(last.url);
    const source = Store.getActiveSource();
    const directXtream = !!((source && source.type === 'xtream') || isXtreamStreamUrl(last.url));
    let playbackUrl = last.url;

    if (isM3U8 || isTs) {
      const token = loadToken;
      const hlsUrl = toHlsUrl(playbackUrl);
      console.info('[EDU-IPTV][MSE] format: hls (direct)', directXtream ? 'xtream' : 'm3u');
      loadScript('vendor/hls.min.js', 'Hls').then(function (Hls) {
        if (!videoEl || !last.url || token !== loadToken) return;
        if (!Hls || !Hls.isSupported || !Hls.isSupported()) {
          if (startMpegtsChain()) return;
          videoEl.src = hlsUrl;
          startPlayback();
          return;
        }
        attachHls(Hls, hlsUrl, false);
      }).catch(function () {
        if (!videoEl || !last.url || token !== loadToken) return;
        if (startMpegtsChain()) return;
        videoEl.src = hlsUrl;
        startPlayback();
      });
      return;
    }

    tracePlayback('transport', { transport: 'video_element', relay: false });
    videoEl.src = playbackUrl;
    startPlayback();
  }

  function tryLoad() {
    if (!videoEl || !last.url) return;
    if (isRealWebOS() && !nativeFallbackTried) {
      if (tryLoadNative()) return;
    }
    tryLoadMse();
  }

  function play(url, title, key, options) {
    if (!videoEl) return { ok: false };
    const fromCandidates = !!(options && options.fromCandidates && options.run);
    if (!fromCandidates) {
      clearCandidateRun();
      audioWarningShown = false;
    }
    cleanup({ preserveCandidates: fromCandidates });
    if (fromCandidates) playbackCandidates = options.run;
    terminalStreamError = false;
    retryCount = 0;
    usingNative = false;
    nativeFallbackTried = false;
    hlsRelayTried = false;
    progressiveRetries = 0;
    progressiveRelayTried = false;
    lastKnownTime = 0;
    last = { url, title: title || '', key: key || null, seriesId: fromCandidates && options.run.seriesId };
    vodAudioLanguage = fromCandidates && options.run.vodAudioLanguage || '';
    vodAudioManual = false;
    vodAudioIndex = -1;
    vodSubtitleIndex = -1;
    vodSubtitleChosen = false;
    lastMode = '';
    attemptStartedAt = Date.now();
    playedCurrentAttempt = false;
    userMuted = false;
    audioCheckRunning = false;
    audioCheckAttempts = 0;
    clearAudioCheck();
    disarmAudioKick();
    showOsd(title || 'Reproduciendo');

    const isLiveKey = /^live:/i.test(String(key || ''));
    tracePlayback('start', {
      candidate: playbackCandidates ? playbackCandidates.index + 1 : 1,
      total: playbackCandidates ? playbackCandidates.urls.length : 1,
      realWebOS: isRealWebOS()
    });
    if (isLiveKey) {
      showMsg(localizedPlayerMessage('loading_channel', 'Cargando canal... espere por favor...'));
    } else {
      // VOD/Series: garantizar audio audible al iniciar (nunca heredar mute).
      try {
        videoEl.muted = false;
        videoEl.volume = 1;
      } catch (_) {}
      hideMsg();
    }
    if (key && !isLiveKey) {
      const position = fromCandidates ? options.run.resumePosition : options && options.resumePosition;
      if (Number.isFinite(position) && position > 0) {
        lastKnownTime = position;
        pendingResume = function () {
          pendingResume = null;
          if (isFinite(videoEl.duration) && videoEl.duration > 0 && position < videoEl.duration - 1) {
            videoEl.currentTime = position;
          }
        };
        videoEl.addEventListener('loadedmetadata', pendingResume, { once: true });
      }
      startProgressTicker();
    }
    tryLoad();
    armCandidateAttemptTimer();
    return { ok: true };
  }

  function playCandidates(candidates, title, key, options) {
    const urls = normalizeCandidates(candidates);
    if (!videoEl || !urls.length) return { ok: false };
    audioWarningShown = false;
    const run = {
      urls: urls,
      index: 0,
      title: title || '',
      key: key || null,
      vodAudioLanguage: options && options.audioLanguage,
      seriesId: options && options.seriesId,
      resumePosition: options && options.resumePosition
    };
    clearCandidateRun();
    playbackCandidates = run;
    const result = play(urls[0], run.title, run.key, { fromCandidates: true, run: run });
    if (!result || !result.ok) clearCandidateRun();
    return result || { ok: false };
  }

  function saveProgressNow() {
    if (!videoEl || !last.key) return;
    if (/^live:/i.test(String(last.key))) return;
    const d = videoEl.duration, p = videoEl.currentTime;
    if (videoEl.ended) Store.clearProgress(last.key);
    else if (isFinite(d) && d > 0 && p > 0) Store.setProgress(last.key, p, d, last.seriesId);
  }

  function startProgressTicker() {
    stopProgressTicker();
    progressTimer = setInterval(saveProgressNow, 10000);
  }
  function stopProgressTicker() {
    if (progressTimer) { clearInterval(progressTimer); progressTimer = null; }
  }

  function onTimeUpdate() {}

  function showMsg(text) {
    const box = videoEl && videoEl.parentNode;
    if (!box) return;
    if (terminalStreamError && /cargando canal|cargando\.\.\./i.test(String(text || ''))) return;
    let el = box.querySelector('.player-msg');
    if (!el) { el = document.createElement('div'); el.className = 'player-msg'; box.appendChild(el); }
    el.textContent = text;
    el.style.display = 'flex';
  }
  function hideMsg() {
    const box = videoEl && videoEl.parentNode;
    if (!box) return;
    const el = box.querySelector('.player-msg');
    if (el) el.style.display = 'none';
  }
  function showOsd(text) {
    const box = videoEl && videoEl.parentNode;
    if (!box) return;
    let el = box.querySelector('.player-osd');
    if (!el) { el = document.createElement('div'); el.className = 'player-osd'; box.appendChild(el); }
    el.textContent = text;
    el.classList.add('show');
    clearTimeout(osdTimer);
    osdTimer = setTimeout(() => el.classList.remove('show'), 3500);
  }

  function cleanup(options) {
    const preserveCandidates = !!(options && options.preserveCandidates);
    const box = videoEl && videoEl.parentNode;
    const preserveExpansion = preserveCandidates && box &&
      box.classList.contains('vod-player-box') && box.classList.contains('is-expanded');
    loadToken++;
    clearBufferNotice();
    playedCurrentAttempt = false;
    attemptStartedAt = 0;
    mpegtsConnectSeq++;
    saveProgressNow();
    hideMsg();
    clearProgressiveSeekWatch();
    clearProgressiveRecovery();
    clearMpegtsReconnect();
    clearMpegtsWatchdog();
    clearCandidateAttemptTimer();
    progressiveRetries = 0;
    progressiveRelayTried = false;
    mpegtsTargets = null;
    mpegtsTargetIndex = 0;
    mpegtsRetryCount = 0;
    if (pendingResume && videoEl) {
      videoEl.removeEventListener('loadedmetadata', pendingResume);
      pendingResume = null;
    }
    destroyHls();
    destroyMpegts();
    if (videoEl) {
      suppressMediaError = true;
      try { videoEl.pause(); } catch (e) {}
      videoEl.removeAttribute('src');
      try { videoEl.load(); } catch (e) {}
      suppressMediaError = false;
      if (box && !preserveExpansion) box.classList.remove('is-expanded');
    }
    usingNative = false;
    nativeFallbackTried = false;
    hlsRelayTried = false;
    vodAudioIndex = -1;
    vodSubtitleIndex = -1;
    vodSubtitleChosen = false;
    lastMode = '';
    userMuted = false;
    audioCheckRunning = false;
    audioCheckAttempts = 0;
    clearAudioCheck();
    disarmAudioKick();
    if (!preserveExpansion) {
      document.body.classList.remove('player-expanded');
      const nav = document.querySelector('.nav');
      if (nav) nav.style.display = '';
    }
    stopProgressTicker();
    last = { url: null, title: '', key: null };
    if (!preserveCandidates) playbackCandidates = null;
  }

  function togglePlay() {
    if (!videoEl) return;
    if (videoEl.paused) videoEl.play().catch(() => {});
    else videoEl.pause();
  }

  function isPaused() { return !videoEl || videoEl.paused; }

  function seek(deltaSeconds) {
    if (!videoEl || !isFinite(videoEl.duration) || videoEl.duration <= 0) return false;
    videoEl.currentTime = Math.max(0, Math.min(videoEl.duration, videoEl.currentTime + deltaSeconds));
    return true;
  }

  function isExpanded() {
    return !!(videoEl && videoEl.parentNode && videoEl.parentNode.classList.contains('is-expanded'));
  }
  function fullscreen() {
    if (!videoEl || !videoEl.parentNode) return false;
    const box = videoEl.parentNode;
    const expanded = box.classList.toggle('is-expanded');
    document.body.classList.toggle('player-expanded', expanded);
    const nav = document.querySelector('.nav');
    if (nav) nav.style.display = expanded ? 'none' : '';
    return expanded;
  }
  function exitFullscreen() {
    if (!videoEl || !videoEl.parentNode) return;
    videoEl.parentNode.classList.remove('is-expanded');
    document.body.classList.remove('player-expanded');
    const nav = document.querySelector('.nav');
    if (nav) nav.style.display = '';
  }

  window.Player = {
    ensureVideo, play, playCandidates, togglePlay, isPaused, seek, stop: cleanup,
    fullscreen, exitFullscreen, isExpanded, cleanup,
    getTrackState, getVideoMetadata, getAudioDiagnostics, forceAudible,
    getPlaybackUrl: () => last.url,
    hasPlaybackFailed: () => terminalStreamError,
    setMuted, toggleMuted, selectAudioTrack, selectSubtitleTrack,
    showMessage: showMsg, hideMessage: hideMsg
  };
})();
