(function (scope) {
  'use strict';

  function normalize(value) {
    return String(value || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  }

  function classify(item) {
    const attrs = item.attrs || {};
    const type = normalize(attrs['tvg-type'] || attrs.type).trim();
    if (/^(movie|vod|film|movies)$/.test(type)) return 'vod';
    if (/^(series|show|episode)$/.test(type)) return 'series';
    if (/^(live|tv|channel)$/.test(type)) return 'live';

    // Xtream playlists carry a section in each stream path even without tags.
    let path = '';
    try { path = new URL(item.url).pathname; } catch (_) {}
    const section = path.match(/\/(movie|series|live)\//i);
    if (section) return { movie: 'vod', series: 'series', live: 'live' }[section[1].toLowerCase()];

    const group = normalize(attrs['group-title']);
    const name = normalize(item.name);
    if (/\b(s\d{1,2}\s*e\d{1,3}|\d{1,2}x\d{1,3})\b/i.test(name)) return 'series';
    if (/\b(peliculas?|movies?|vod|cine|cinema|films?|filmes?)\b/.test(group)) return 'vod';
    if (/\b(series?|shows?|novelas?|temporadas?|seasons?|episodios?|anime|doramas?)\b/.test(group)) return 'series';
    if (/\b(live|tv|canais|canal|canales|ao vivo|en vivo|noticias|news|deportes|esportes|sports|entretenimiento|entertainment)\b/.test(group)) return 'live';
    if (/\b(pelicula|movie|filme)\b/.test(name) || /\.(mp4|mkv|avi|mov|webm)$/i.test(path)) return 'vod';
    return 'live';
  }

  scope.M3UKind = { classify };
})(typeof self !== 'undefined' ? self : window);
