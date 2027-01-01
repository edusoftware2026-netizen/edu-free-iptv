/* Parser M3U con clasificación por metadatos, no por extensión. */
(function () {
  'use strict';

  function parse(text, baseUrl) {
    const lines = String(text || '').replace(/^\uFEFF/, '').split(/\r?\n/);
    const out = [];
    let cur = null;

    for (const raw of lines) {
      const line = raw.trim();
      if (!line) continue;
      if (line.startsWith('#EXTM3U')) continue;

      if (line.startsWith('#EXTINF:')) {
        cur = { attrs: {}, name: '', url: '', kind: 'unknown' };
        const commaIdx = line.indexOf(',');
        if (commaIdx !== -1) cur.name = line.slice(commaIdx + 1).trim();
        const attrPart = line.slice(8, commaIdx === -1 ? undefined : commaIdx);
        const re = /([\w-]+)=(?:"([^"]*)"|'([^']*)'|([^\s,]+))/g;
        let m;
        while ((m = re.exec(attrPart))) {
          cur.attrs[m[1].toLowerCase()] = m[2] || m[3] || m[4] || '';
        }
        continue;
      }
      if (line.startsWith('#')) continue;

      if (cur) {
        // Las playlists pueden usar rutas relativas al servidor de la lista.
        try {
          cur.url = baseUrl ? new URL(line, baseUrl).href : line;
        } catch (_) {
          cur.url = line;
        }
        cur.kind = window.M3UKind.classify(cur);
        out.push(cur);
        cur = null;
      }
    }
    return out;
  }

  function toXtream(items) {
    const categoryIds = Object.create(null);
    let nextCategory = 1;

    return (items || []).map((item, index) => {
      const group = item.attrs && (item.attrs['group-title'] || item.attrs['group-title'.toLowerCase()]);
      const categoryName = String(group || (item.kind === 'live' ? 'Todos' : 'Sin categoría')).trim();
      if (!categoryIds[categoryName]) {
        categoryIds[categoryName] = nextCategory++;
      }
      const streamType = item.kind === 'vod' ? 'movie' : item.kind === 'series' ? 'series' : 'live';
      const path = String(item.url || '').split('?')[0];
      const extensionMatch = path.match(/\.([a-z0-9]{2,5})$/i);
      return {
        stream_id: 'm3u_' + (index + 1),
        stream_type: streamType,
        name: item.name || 'Sin nombre',
        category_id: categoryIds[categoryName],
        category_name: categoryName,
        url: item.url || '',
        container_extension: extensionMatch ? extensionMatch[1].toLowerCase() : (streamType === 'live' ? 'm3u8' : 'mp4'),
        attrs: item.attrs || {}
      };
    });
  }

  function categoriesFromXtream(items) {
    const result = [];
    const seen = Object.create(null);
    (items || []).forEach(item => {
      const id = item.category_id;
      if (!seen[id]) {
        seen[id] = true;
        result.push({ category_id: id, category_name: item.category_name || 'Todos' });
      }
    });
    return result;
  }

  window.M3UParser = { parse, classify: window.M3UKind.classify, toXtream, categoriesFromXtream };
})();
