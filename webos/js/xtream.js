/* Cliente Xtream completo con soporte de categorías múltiples y VOD completo. */
(function () {
  'use strict';

  function parseLink(input) {
    try {
      const parsed = new URL(String(input || '').trim());
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
      const username = parsed.searchParams.get('username') || parsed.searchParams.get('user') || parsed.searchParams.get('u');
      const password = parsed.searchParams.get('password') || parsed.searchParams.get('pass') || parsed.searchParams.get('p');
      const endpoint = parsed.pathname.match(/\/(get|player_api)\.php\/?$/i);
      if (!username || !password || !endpoint) return null;
      return {
        server: parsed.origin + parsed.pathname.slice(0, endpoint.index),
        username: username,
        password: password,
        output: parsed.searchParams.get('output') || ''
      };
    } catch (_) {
      return null;
    }
  }

  function base(server) {
    let s = String(server || '').trim();
    if (!/^https?:\/\//i.test(s)) s = 'http://' + s;
    return s.replace(/\/+$/, '');
  }

  function api(cfg, action, extra) {
    const url = new URL(base(cfg.server) + '/player_api.php');
    url.searchParams.set('username', cfg.username);
    url.searchParams.set('password', cfg.password);
    if (action) url.searchParams.set('action', action);
    if (extra) for (const k in extra) url.searchParams.set(k, extra[k]);
    return url.toString();
  }

  async function callJson(cfg, action, extra, timeout, options) {
    const requestOpts = { timeout: timeout || 25000 };
    if (options) {
      if (options.maxBytes != null) requestOpts.maxBytes = options.maxBytes;
      if (typeof options.onProgress === 'function') requestOpts.onProgress = options.onProgress;
      if (options.retries != null) requestOpts.retries = options.retries;
    }
    const res = await Http.request(api(cfg, action, extra), requestOpts);
    if (!res.ok) return res;
    try { return { ok: true, data: JSON.parse(res.text) }; }
    catch (e) { return { ok: false, code: 'PARSE', message: 'JSON inválido del servidor.' }; }
  }

  async function authenticate(cfg) {
    const r = await callJson(cfg, '', null, 20000);
    if (!r.ok) return r;
    const data = r.data;
    if (!data || !data.user_info) return { ok: false, code: 'AUTH', message: 'Respuesta inválida.' };
    if (Number(data.user_info.auth) === 0) return { ok: false, code: 'AUTH', message: 'Credenciales rechazadas.' };
    return { ok: true, data };
  }

  function normalizeCategory(category) {
    return {
      category_id: String(category.category_id || ''),
      category_name: category.category_name || 'Sin categoría',
      parent_id: String(category.parent_id || ''),
      stream_count: Number(category.stream_count || 0)
    };
  }

  async function getLiveCategories(cfg) {
    const result = await callJson(cfg, 'get_live_categories');
    if (!result.ok) return result;
    result.data = (result.data || []).map(normalizeCategory);
    return result;
  }
  async function getVodCategories(cfg) {
    const result = await callJson(cfg, 'get_vod_categories');
    if (!result.ok) return result;
    result.data = (result.data || []).map(normalizeCategory);
    return result;
  }
  async function getSeriesCategories(cfg) {
    const result = await callJson(cfg, 'get_series_categories');
    if (!result.ok) return result;
    result.data = (result.data || []).map(normalizeCategory);
    return result;
  }

  function buildCategoryMap(categories) {
    const map = Object.create(null);
    (categories || []).forEach(function (cat) {
      map[String(cat.category_id)] = cat.category_name || 'Sin categoría';
    });
    return map;
  }

  function extractCategoryIds(stream) {
    const ids = [];
    if (stream.category_id != null && String(stream.category_id) !== '') {
      ids.push(String(stream.category_id));
    }
    if (Array.isArray(stream.category_ids)) {
      stream.category_ids.forEach(function (id) {
        const sid = String(id);
        if (sid && ids.indexOf(sid) === -1) ids.push(sid);
      });
    }
    return ids;
  }

  function normalizeLiveStream(stream, categoryMap) {
    const ids = extractCategoryIds(stream);
    const primaryId = ids[0] || '';
    return Object.assign({}, stream, {
      stream_id: String(stream.stream_id || ''),
      stream_type: 'live',
      category_id: primaryId,
      category_ids: ids,
      category_name: categoryMap[primaryId] || 'Todos',
      name: stream.name || 'Canal',
      stream_icon: stream.stream_icon || '',
      epg_channel_id: stream.epg_channel_id || '',
      direct_source: stream.direct_source || ''
    });
  }

  function normalizeVodStream(stream, categoryMap) {
    const ids = extractCategoryIds(stream);
    const primaryId = ids[0] || '';
    return Object.assign({}, stream, {
      stream_id: String(stream.stream_id || ''),
      stream_type: 'movie',
      category_id: primaryId,
      category_ids: ids,
      category_name: categoryMap[primaryId] || 'Sin categoría',
      name: stream.name || 'Película',
      stream_icon: stream.stream_icon || '',
      container_extension: String(stream.container_extension || 'mp4'),
      direct_source: stream.direct_source || ''
    });
  }

  function normalizeSeries(series, categoryMap) {
    const ids = extractCategoryIds(series);
    const primaryId = ids[0] || '';
    return Object.assign({}, series, {
      series_id: String(series.series_id || ''),
      stream_type: 'series',
      category_id: primaryId,
      category_ids: ids,
      category_name: categoryMap[primaryId] || 'Series',
      name: series.name || 'Serie',
      cover: series.cover || '',
      plot: series.plot || '',
      direct_source: series.direct_source || ''
    });
  }

  // `categories` es opcional: si el llamador ya descargó las categorías,
  // se reutilizan y se evita una petición extra por cada sección.
  async function getLiveStreams(cfg, catId, categories) {
    const result = await callJson(cfg, 'get_live_streams', catId ? { category_id: catId } : null, 90000);
    if (!result.ok) return result;

    let cats = categories;
    if (!Array.isArray(cats)) {
      const catsResult = await getLiveCategories(cfg);
      cats = catsResult.ok ? (catsResult.data || []) : [];
    }
    const categoryMap = buildCategoryMap(cats);

    result.data = (result.data || []).map(function (stream) {
      return normalizeLiveStream(stream, categoryMap);
    }).filter(function (stream) { return stream.stream_id !== ''; });
    return result;
  }

  async function getVodStreams(cfg, catId, categories) {
    const result = await callJson(cfg, 'get_vod_streams', catId ? { category_id: catId } : null, 120000);
    if (!result.ok) return result;

    let cats = categories;
    if (!Array.isArray(cats)) {
      const catsResult = await getVodCategories(cfg);
      cats = catsResult.ok ? (catsResult.data || []) : [];
    }
    const categoryMap = buildCategoryMap(cats);

    result.data = (result.data || []).map(function (stream) {
      return normalizeVodStream(stream, categoryMap);
    }).filter(function (stream) { return stream.stream_id !== ''; });
    return result;
  }

  /**
   * Descarga TODO el catálogo VOD en una sola petición (igual que Android).
   * Muchos paneles tienen categorías incompletas o no listadas; pedir categoría
   * por categoría deja el catálogo parcial (p. ej. <10k de +30k películas).
   * Opciones: { categories, timeout, maxBytes, onProgress }.
   */
  async function getAllVodStreams(cfg, options) {
    options = options || {};
    let categories = Array.isArray(options.categories) ? options.categories : null;
    if (!categories) {
      const catsResult = await getVodCategories(cfg);
      if (!catsResult.ok) return catsResult;
      categories = catsResult.data || [];
    }
    const categoryMap = buildCategoryMap(categories);
    const result = await callJson(cfg, 'get_vod_streams', null, options.timeout || 180000, {
      maxBytes: options.maxBytes == null ? 128 * 1024 * 1024 : options.maxBytes,
      onProgress: options.onProgress
    });
    if (!result.ok) return result;
    if (!Array.isArray(result.data)) {
      return { ok: false, code: 'PARSE', message: 'Respuesta inválida del catálogo de películas.' };
    }
    const data = result.data.map(function (stream) {
      return normalizeVodStream(stream, categoryMap);
    }).filter(function (stream) { return stream.stream_id !== ''; });
    return {
      ok: true,
      data: data,
      categories: categories,
      stats: { fetched: data.length, totalCategories: categories.length, mode: 'all' }
    };
  }

  /**
   * Fallback VOD por categorías usando un pool de peticiones en paralelo
   * (sin repetir la descarga de categorías por cada llamada).
   * No mezcla el catálogo anterior: si una categoría quedó vacía o se eliminó,
   * debe desaparecer del resultado; ante cualquier fallo se devuelve error y
   * la sección conserva su catálogo previo.
   * Opciones: { categories, onProgress, concurrency, categoryRetries }.
   */
  async function getAllVodStreamsGrouped(cfg, _currentCatalog, options) {
    options = options || {};
    let categories = Array.isArray(options.categories) ? options.categories : null;
    if (!categories) {
      const catsResult = await getVodCategories(cfg);
      if (!catsResult.ok) return catsResult;
      categories = catsResult.data || [];
    }

    const categoryMap = buildCategoryMap(categories);
    const allStreams = [];
    const streamMap = Object.create(null);
    const streamOrder = Object.create(null);

    const total = categories.length;
    let done = 0;
    let fetched = 0;
    let failed = 0;
    let succeeded = 0;
    const failedList = [];

    function report() {
      if (typeof options.onProgress === 'function') {
        options.onProgress({
          loadedCategories: done,
          totalCategories: total,
          count: allStreams.length,
          fetched: fetched,
          failedCategories: failed
        });
      }
    }

    function mergeStream(raw, map, fallbackCategoryId, order) {
      if (!raw) return;
      let source = raw;
      const hasCategory = (raw.category_id != null && String(raw.category_id) !== '') ||
        (Array.isArray(raw.category_ids) && raw.category_ids.length > 0);
      if (!hasCategory && fallbackCategoryId) {
        source = Object.assign({}, raw, { category_id: fallbackCategoryId });
      }
      const stream = normalizeVodStream(source, map);
      if (!stream.stream_id) return;
      const previous = streamMap[stream.stream_id];
      const previousOrder = streamOrder[stream.stream_id];
      const ids = Array.from(new Set((previous ? previous.category_ids : [])
        .concat(stream.category_ids, String(fallbackCategoryId))));
      fetched++;
      if (!previous) {
        streamMap[stream.stream_id] = stream;
        streamOrder[stream.stream_id] = order;
        allStreams.push(stream);
      } else if (order[0] < previousOrder[0] ||
        (order[0] === previousOrder[0] && order[1] < previousOrder[1])) {
        Object.assign(previous, stream);
        streamOrder[stream.stream_id] = order;
      }
      streamMap[stream.stream_id].category_ids = ids;
    }

    if (!total) {
      // Servidores sin categorías VOD: intenta la descarga directa una sola vez.
      const fallback = await getVodStreams(cfg, null, categories);
      if (fallback.ok && Array.isArray(fallback.data)) {
        fallback.data.forEach(function (stream) {
          if (!streamMap[stream.stream_id]) {
            streamMap[stream.stream_id] = stream;
            allStreams.push(stream);
          } else {
            Object.assign(streamMap[stream.stream_id], stream);
          }
        });
        fetched = fallback.data.length;
        succeeded = 1;
      } else {
        failed = 1;
        failedList.push('(todas)');
      }
      done = 1;
      report();
    } else {
      report();
      const concurrency = Math.min(4, Math.max(1, Number(options.concurrency) || 3));
      const categoryRetries = Math.min(4, Math.max(1, Number(options.categoryRetries) || 2));
      let nextIndex = 0;

      async function worker() {
        while (true) {
          const index = nextIndex++;
          if (index >= total) return;
          const cat = categories[index];
          let catResult = { ok: false };
          for (let attempt = 1; attempt <= categoryRetries; attempt++) {
            try {
              catResult = await callJson(cfg, 'get_vod_streams', { category_id: cat.category_id }, 120000);
            } catch (error) {
              catResult = { ok: false };
            }
            if (catResult.ok && Array.isArray(catResult.data)) break;
            if (attempt < categoryRetries) {
              await new Promise(function (resolve) { setTimeout(resolve, 400 * attempt); });
            }
          }
          if (catResult.ok && Array.isArray(catResult.data)) {
            succeeded++;
            for (let i = 0; i < catResult.data.length; i++) {
              mergeStream(catResult.data[i], categoryMap, cat.category_id, [index, i]);
            }
          } else {
            failed++;
            failedList.push(cat.category_id || cat.category_name || '?');
          }
          done++;
          report();
        }
      }

      const workers = [];
      const workerCount = Math.min(concurrency, total);
      for (let i = 0; i < workerCount; i++) workers.push(worker());
      await Promise.all(workers);
      allStreams.sort((a, b) => {
        const left = streamOrder[a.stream_id];
        const right = streamOrder[b.stream_id];
        return left[0] - right[0] || left[1] - right[1];
      });
    }

    if (failed > 0) {
      return {
        ok: false,
        code: total > 0 && succeeded > 0 ? 'VOD_PARTIAL' : 'VOD_SECTION',
        message: total > 0 && succeeded > 0
          ? 'No se pudieron cargar ' + failed + ' de ' + total + ' categorías de películas. Reintenta.'
          : 'No se pudieron cargar las películas del servidor.',
        categories: categories,
        stats: {
          fetched: fetched,
          failedCategories: failed,
          failedIds: failedList,
          totalCategories: total
        }
      };
    }

    // Asignar category_name final
    allStreams.forEach(function (s) {
      if (Array.isArray(s.category_ids) && s.category_ids.length > 0) {
        for (let j = 0; j < s.category_ids.length; j++) {
          const name = categoryMap[s.category_ids[j]];
          if (name) { s.category_name = name; break; }
        }
      }
    });

    return {
      ok: true,
      data: allStreams,
      categories: categories,
      stats: { fetched: fetched, failedCategories: failed, totalCategories: total }
    };
  }

  async function getSeries(cfg, catId, categories) {
    const result = await callJson(cfg, 'get_series', catId ? { category_id: catId } : null, 120000);
    if (!result.ok) return result;

    let cats = categories;
    if (!Array.isArray(cats)) {
      const catsResult = await getSeriesCategories(cfg);
      cats = catsResult.ok ? (catsResult.data || []) : [];
    }
    const categoryMap = buildCategoryMap(cats);

    result.data = (result.data || []).map(function (series) {
      return normalizeSeries(series, categoryMap);
    }).filter(function (series) { return series.series_id !== ''; });
    return result;
  }

  async function getSeriesInfo(cfg, seriesId) {
    return callJson(cfg, 'get_series_info', { series_id: seriesId }, 30000);
  }
  async function getVodInfo(cfg, vodId) {
    return callJson(cfg, 'get_vod_info', { vod_id: vodId }, 30000);
  }

  function liveUrl(cfg, streamId, ext) {
    const b = base(cfg.server);
    const output = ext || cfg.output || 'm3u8';
    return b + '/live/' + encodeURIComponent(cfg.username) + '/' +
      encodeURIComponent(cfg.password) + '/' + streamId + '.' + output;
  }
  function vodUrl(cfg, streamId, ext) {
    const b = base(cfg.server);
    return b + '/movie/' + encodeURIComponent(cfg.username) + '/' +
      encodeURIComponent(cfg.password) + '/' + streamId + '.' + (ext || 'mp4');
  }
  function seriesUrl(cfg, episodeId, ext) {
    const b = base(cfg.server);
    return b + '/series/' + encodeURIComponent(cfg.username) + '/' +
      encodeURIComponent(cfg.password) + '/' + episodeId + '.' + (ext || 'mp4');
  }

  window.Xtream = {
    parseLink,
    authenticate,
    getLiveCategories, getVodCategories, getSeriesCategories,
    getLiveStreams, getVodStreams, getAllVodStreams, getAllVodStreamsGrouped, getSeries,
    getSeriesInfo, getVodInfo,
    liveUrl, vodUrl, seriesUrl,
    extractCategoryIds, buildCategoryMap
  };
})();
