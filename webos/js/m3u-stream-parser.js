/* Parser M3U incremental. Se ejecuta dentro del Web Worker y no conserva
   el documento completo: sólo la línea parcial y un lote de canales. */
(function (scope) {
  'use strict';

  function parseAttributes(body, commaIndex) {
    const attrs = {};
    const part = body.slice(8, commaIndex === -1 ? body.length : commaIndex);
    const re = /([\w-]+)=(?:"([^"]*)"|'([^']*)'|([^\s,]+))/g;
    let match;
    while ((match = re.exec(part))) {
      attrs[match[1].toLowerCase()] = match[2] || match[3] || match[4] || '';
    }
    return attrs;
  }

  function M3UStreamParser(sourceUrl, onBatch, batchSize) {
    this.sourceUrl = sourceUrl || '';
    this.onBatch = onBatch || function () {};
    this.batchSize = batchSize || 512;
    this.buffer = '';
    this.current = null;
    this.batch = [];
    this.count = 0;
    this.categories = { live: Object.create(null), vod: Object.create(null), series: Object.create(null) };
    this.categoryNumbers = { live: 1, vod: 1, series: 1 };
    this.pendingGroup = '';
  }

  M3UStreamParser.prototype.write = function (text) {
    if (!text) return;
    this.buffer += text;
    let start = 0;
    let index;
    while ((index = this.buffer.indexOf('\n', start)) !== -1) {
      let line = this.buffer.slice(start, index);
      if (line.charAt(line.length - 1) === '\r') line = line.slice(0, -1);
      this.processLine(line);
      start = index + 1;
    }
    this.buffer = this.buffer.slice(start);
  };

  M3UStreamParser.prototype.finish = function () {
    if (this.buffer) {
      this.processLine(this.buffer);
      this.buffer = '';
    }
    this.flush(true);
    return { count: this.count, categories: this.buildCategories() };
  };

  M3UStreamParser.prototype.processLine = function (raw) {
    const line = String(raw || '').trim();
    if (!line) return;
    if (line.toUpperCase().indexOf('#EXTGRP:') === 0) {
      this.pendingGroup = line.slice(8).trim();
      return;
    }
    if (line.charAt(0) === '#') {
      if (line.toUpperCase().indexOf('#EXTINF:') === 0) this.readExtInf(line);
      return;
    }
    if (!this.current) return;
    let url = line;
    try { url = new URL(line, this.sourceUrl).href; } catch (_) {}
    this.current.url = url;
    this.current.kind = scope.M3UKind.classify(this.current);
    this.emit(this.current);
    this.current = null;
  };

  M3UStreamParser.prototype.readExtInf = function (line) {
    let quoted = false;
    let comma = -1;
    for (let i = 0; i < line.length; i++) {
      const char = line.charAt(i);
      if (char === '"') quoted = !quoted;
      else if (char === ',' && !quoted) { comma = i; break; }
    }
    this.current = {
      attrs: parseAttributes(line, comma),
      name: comma === -1 ? '' : line.slice(comma + 1).trim(),
      url: '',
      kind: 'live'
    };
    if (!this.current.attrs['group-title'] && this.pendingGroup) {
      this.current.attrs['group-title'] = this.pendingGroup;
    }
    this.pendingGroup = '';
  };

  M3UStreamParser.prototype.emit = function (item) {
    const kind = item.kind;
    const categoryName = String(item.attrs['group-title'] || (kind === 'live' ? 'Todos' : 'Sin categoría')).trim();
    const categories = this.categories[kind];
    if (!categories[categoryName]) {
      categories[categoryName] = this.categoryNumbers[kind]++;
    }
    this.batch.push({
      stream_id: 'm3u_' + (this.count + 1),
      stream_type: kind === 'vod' ? 'movie' : kind,
      name: item.name || 'Sin nombre',
      category_id: categories[categoryName],
      category_name: categoryName,
      url: item.url,
      container_extension: (String(item.url || '').split('?')[0].match(/\.([a-z0-9]{2,5})$/i) || [null, kind === 'live' ? 'm3u8' : 'mp4'])[1].toLowerCase(),
      attrs: item.attrs || {}
    });
    this.count++;
    if (this.batch.length >= this.batchSize) this.flush(false);
  };

  M3UStreamParser.prototype.flush = function (final) {
    if (!this.batch.length) return;
    const items = this.batch;
    this.batch = [];
    this.onBatch(items, final);
  };

  M3UStreamParser.prototype.buildCategories = function () {
    const result = { live: [], vod: [], series: [] };
    ['live', 'vod', 'series'].forEach(function (kind) {
      const source = this.categories[kind];
      Object.keys(source).forEach(function (name) {
        result[kind].push({ category_id: source[name], category_name: name });
      });
    }, this);
    return result;
  };

  scope.M3UStreamParser = M3UStreamParser;
})(self);
