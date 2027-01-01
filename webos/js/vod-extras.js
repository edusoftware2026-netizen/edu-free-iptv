(function () {
  'use strict';

  function httpUrl(value) {
    if (typeof value !== 'string' || !/^https?:\/\//i.test(value)) return null;
    try { return new URL(value); } catch (_) { return null; }
  }

  function subtitles(info) {
    const entries = info && Array.isArray(info.subtitles) ? info.subtitles : [];
    const seen = new Set();
    return entries.reduce((tracks, entry) => {
      if (!entry) return tracks;
      const url = httpUrl(entry.url || entry.subtitle_url);
      const format = String(entry.format || entry.extension || '').toLowerCase();
      if (!url || (!/\.(srt|vtt|webvtt)$/i.test(url.pathname) && !/^(srt|vtt|webvtt)$/.test(format))) return tracks;
      if (seen.has(url.href)) return tracks;
      seen.add(url.href);
      const lang = String(entry.language || entry.lang || '');
      tracks.push({ url: url.href, lang, label: String(entry.label || entry.name || entry.title || lang) });
      return tracks;
    }, []);
  }

  function cues(text) {
    function seconds(value) {
      return value.replace(',', '.').split(':').reduce((total, part) => total * 60 + Number(part), 0);
    }
    const timing = /^(\d{2,}:\d{2}(?::\d{2})?[.,]\d{3})[ \t]+-->[ \t]+(\d{2,}:\d{2}(?::\d{2})?[.,]\d{3})(?:[ \t].*)?$/;
    return text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').split(/\n[ \t]*\n/).reduce((result, block) => {
      if (/^(WEBVTT|NOTE|STYLE|REGION)(?:\s|$)/.test(block)) return result;
      const lines = block.split('\n');
      const index = timing.test(lines[0]) ? 0 : 1;
      const match = timing.exec(lines[index] || '');
      if (!match) return result;
      const start = seconds(match[1]);
      const end = seconds(match[2]);
      const caption = lines.slice(index + 1).join('\n').trim();
      if (caption && end > start) result.push({ start, end, caption });
      return result;
    }, []);
  }

  async function inspectHls(urls) {
    const candidates = Array.from(new Set(urls.map(httpUrl).filter(url =>
      url && /\.m3u8$/i.test(url.pathname)).map(url => url.href)));
    if (!candidates.length) return 'not_advertised';
    const results = await Promise.all(candidates.map(async url => {
      const response = await Http.request(url, { allowRelay: false, timeout: 5000, maxBytes: 256 * 1024 });
      if (!response.ok || !/^\s*#EXTM3U\b/.test(response.text)) {
        return 'unverified';
      }
      const groups = new Map();
      const variantGroups = new Set();
      for (const line of response.text.split(/\r?\n/)) {
        if (line.indexOf('#EXT-X-STREAM-INF:') === 0) {
          const audio = /(?:^|,)AUDIO="([^"]+)"/.exec(line.slice(line.indexOf(':') + 1));
          if (audio) variantGroups.add(audio[1]);
        }
        if (!/^#EXT-X-MEDIA:/.test(line)) continue;
        const attrs = line.slice(line.indexOf(':') + 1);
        if (!/(?:^|,)TYPE=AUDIO(?:,|$)/.test(attrs)) continue;
        const group = /(?:^|,)GROUP-ID="([^"]+)"/.exec(attrs);
        const name = /(?:^|,)NAME="([^"]+)"/.exec(attrs);
        if (!group || !name) continue;
        if (!groups.has(group[1])) groups.set(group[1], new Set());
        groups.get(group[1]).add(name[1]);
      }
      return Array.from(variantGroups).some(id => groups.has(id) && groups.get(id).size > 1)
        ? 'multiaudio' : 'not_multiaudio';
    }));
    if (results.includes('multiaudio')) return 'multiaudio';
    return results.includes('unverified') ? 'unverified' : 'not_multiaudio';
  }

  function audioLanguage(value) {
    const code = String(value || '').toLowerCase().split(/[-_]/)[0];
    return ({ spa: 'es', eng: 'en', por: 'pt', kor: 'ko', fra: 'fr', fre: 'fr', deu: 'de', ger: 'de',
      ita: 'it', jpn: 'ja', zho: 'zh', chi: 'zh' })[code] || code;
  }

  function audioLabel(value) {
    const code = audioLanguage(value);
    try { return new Intl.DisplayNames([I18n.language], { type: 'language', fallback: 'code' }).of(code); }
    catch (_) { return I18n.t('audio_lang_' + code) === 'audio_lang_' + code ? code : I18n.t('audio_lang_' + code); }
  }

  window.VodExtras = { subtitles, cues, inspectHls, audioLanguage, audioLabel };
})();
