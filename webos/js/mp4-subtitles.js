(function () {
  'use strict';

  const MAX_METADATA = 16 * 1024 * 1024;
  const MAX_SAMPLES = 25000;

  function range(url, start, length, signal) {
    return fetch(url, { headers: { Range: 'bytes=' + start + '-' + (start + length - 1) }, signal }).then(async response => {
      const header = /^bytes (\d+)-(\d+)\/(\d+)$/i.exec(response.headers.get('Content-Range') || '');
      if (response.status !== 206 || !header || Number(header[1]) !== start ||
          Number(header[2]) !== start + length - 1 || Number(header[3]) <= Number(header[2])) {
        if (response.body && response.body.cancel) response.body.cancel().catch(() => {});
        throw new Error('range');
      }
      const data = await response.arrayBuffer();
      if (data.byteLength !== length) throw new Error('range');
      return { view: new DataView(data), total: Number(header[3]) };
    });
  }

  function tag(view, at) {
    return String.fromCharCode(view.getUint8(at), view.getUint8(at + 1), view.getUint8(at + 2), view.getUint8(at + 3));
  }

  function uint64(view, at) {
    const value = view.getUint32(at) * 4294967296 + view.getUint32(at + 4);
    if (!Number.isSafeInteger(value)) throw new Error('offset');
    return value;
  }

  function boxes(view, start, end) {
    const result = [];
    while (start + 8 <= end) {
      const size32 = view.getUint32(start);
      const header = size32 === 1 ? 16 : 8;
      const size = size32 === 1 ? uint64(view, start + 8) : size32 || end - start;
      if (size < header || size > end - start) throw new Error('box');
      result.push({ type: tag(view, start + 4), start: start + header, end: start + size });
      start += size;
    }
    return result;
  }

  function child(view, parent, type, skip) {
    return parent && boxes(view, parent.start + (skip || 0), parent.end).find(box => box.type === type);
  }

  function table(view, box, width, skip) {
    if (!box || box.end - box.start < skip + 4) throw new Error('table');
    const start = box.start + skip + 4;
    const count = view.getUint32(start - 4);
    if (count > MAX_SAMPLES || start + count * width > box.end) throw new Error('table');
    return Array.from({ length: count }, (_, i) => start + i * width);
  }

  function timeline(view, trak, mediaScale, movieScale) {
    const edit = child(view, child(view, trak, 'edts'), 'elst');
    if (!edit) return [{ offset: 0, start: 0, end: Infinity }];
    const wide = view.getUint8(edit.start) === 1;
    const result = [];
    let cursor = 0;
    table(view, edit, wide ? 20 : 12, 4).forEach(at => {
      const duration = (wide ? uint64(view, at) : view.getUint32(at)) / movieScale;
      const timeAt = at + (wide ? 8 : 4);
      const mediaTime = wide ? view.getInt32(timeAt) * 4294967296 + view.getUint32(timeAt + 4) : view.getInt32(timeAt);
      if (view.getInt32(at + (wide ? 16 : 8)) !== 65536) throw new Error('edit rate');
      if (mediaTime >= 0) result.push({ offset: cursor - mediaTime / mediaScale, start: cursor, end: cursor + duration });
      cursor += duration;
    });
    return result;
  }

  function trackLanguage(view, mdhd) {
    const wide = view.getUint8(mdhd.start) === 1;
    const packed = view.getUint16(mdhd.start + (wide ? 32 : 20));
    const lang = String.fromCharCode(96 + (packed >> 10 & 31), 96 + (packed >> 5 & 31), 96 + (packed & 31));
    return /^[a-z]{3}$/.test(lang) && lang !== 'und' ? lang : '';
  }

  function track(view, trak, movieScale, total) {
    const mdia = child(view, trak, 'mdia');
    const stbl = child(view, child(view, mdia, 'minf'), 'stbl');
    const stsd = child(view, stbl, 'stsd');
    if (!stsd || !child(view, stsd, 'tx3g', 8)) return null;
    const descriptions = boxes(view, stsd.start + 8, stsd.end);
    const mdhd = child(view, mdia, 'mdhd');
    const scaleAt = mdhd.start + (view.getUint8(mdhd.start) === 1 ? 20 : 12);
    const scale = view.getUint32(scaleAt);
    if (!scale) throw new Error('timescale');
    const edits = timeline(view, trak, scale, movieScale);
    const stsz = child(view, stbl, 'stsz');
    const fixedSize = view.getUint32(stsz.start + 4);
    const sizes = table(view, stsz, fixedSize ? 0 : 4, 8);
    const timing = table(view, child(view, stbl, 'stts'), 8, 4);
    const mapping = table(view, child(view, stbl, 'stsc'), 12, 4);
    const largeOffsets = child(view, stbl, 'co64');
    const chunks = table(view, largeOffsets || child(view, stbl, 'stco'), largeOffsets ? 8 : 4, 4);
    const ctts = child(view, stbl, 'ctts');
    const offsets = ctts ? table(view, ctts, 8, 4) : [];
    let timingIndex = 0, mapIndex = 0, offsetIndex = 0, decoded = 0, sample = 0;
    let timeLeft = timing.length ? view.getUint32(timing[0]) : 0;
    let offsetLeft = offsets.length ? view.getUint32(offsets[0]) : 0;
    const samples = [];
    chunks.forEach((at, chunk) => {
      while (mapIndex + 1 < mapping.length && view.getUint32(mapping[mapIndex + 1]) <= chunk + 1) mapIndex++;
      const entry = mapping[mapIndex];
      const count = view.getUint32(entry + 4);
      const desc = descriptions[view.getUint32(entry + 8) - 1];
      if (!desc || view.getUint32(entry) > chunk + 1 || count > sizes.length - sample) throw new Error('chunk');
      let position = largeOffsets ? uint64(view, at) : view.getUint32(at);
      for (let i = 0; i < count; i++, sample++) {
        if (!timeLeft || (ctts && !offsetLeft)) throw new Error('timing');
        const size = fixedSize || view.getUint32(sizes[sample]);
        const duration = view.getUint32(timing[timingIndex] + 4);
        const offset = !ctts ? 0 : view.getUint8(ctts.start) === 1
          ? view.getInt32(offsets[offsetIndex] + 4) : view.getUint32(offsets[offsetIndex] + 4);
        if (position + size > total) throw new Error('sample');
        if (desc.type === 'tx3g' && size > 2 && size <= 65536 && duration > 0) {
          const pts = (decoded + offset) / scale;
          edits.forEach(edit => {
            const start = Math.max(edit.start, pts + edit.offset);
            const end = Math.min(edit.end, pts + edit.offset + duration / scale);
            if (end > start) samples.push({ position, size, start, end });
          });
        }
        position += size;
        decoded += duration;
        if (--timeLeft === 0 && ++timingIndex < timing.length) timeLeft = view.getUint32(timing[timingIndex]);
        if (ctts && --offsetLeft === 0 && ++offsetIndex < offsets.length) offsetLeft = view.getUint32(offsets[offsetIndex]);
      }
    });
    if (sample !== sizes.length) throw new Error('sample count');
    return samples.length ? { label: trackLanguage(view, mdhd), samples } : null;
  }

  async function readMovieBox(url, signal) {
    if (!/^https?:\/\//i.test(url) || !/\.mp4$/i.test(new URL(url).pathname)) return null;
    let position = 0;
    for (let i = 0; i < 64; i++) {
      const { view, total } = await range(url, position, 8, signal);
      const size32 = view.getUint32(0);
      const header = size32 === 1 ? 16 : 8;
      const size = size32 === 1 ? uint64((await range(url, position + 8, 8, signal)).view, 0)
        : size32 || total - position;
      if (size < header || size > total - position) throw new Error('box');
      if (tag(view, 4) === 'moov') {
        if (size <= header || size > MAX_METADATA) throw new Error('metadata');
        const data = (await range(url, position + header, size - header, signal)).view;
        return { data, total };
      }
      position += size;
      if (position + 8 > total) break;
    }
    return null;
  }

  async function discover(url, signal) {
    const movie = await readMovieBox(url, signal);
    if (!movie) return [];
    const { data, total } = movie;
    const root = { start: 0, end: data.byteLength };
    const mvhd = child(data, root, 'mvhd');
    const scale = data.getUint32(mvhd.start + (data.getUint8(mvhd.start) === 1 ? 20 : 12));
    if (!scale) throw new Error('timescale');
    return boxes(data, 0, data.byteLength).filter(box => box.type === 'trak').map(box => {
      try { return track(data, box, scale, total); } catch (_) { return null; }
    }).filter(Boolean).map(item => Object.assign(item, { url }));
  }

  async function inspect(url, signal) {
    const movie = await readMovieBox(url, signal);
    if (!movie) return null;
    const { data } = movie;
    const audio = [];
    let subtitles = 0;
    boxes(data, 0, data.byteLength).filter(box => box.type === 'trak').forEach(box => {
      const mdia = child(data, box, 'mdia');
      const handler = child(data, mdia, 'hdlr');
      const mdhd = child(data, mdia, 'mdhd');
      if (!handler || !mdhd) return;
      const kind = tag(data, handler.start + 8);
      if (kind === 'soun') audio.push(trackLanguage(data, mdhd));
      if (kind === 'text' || kind === 'sbtl' || kind === 'subt' || kind === 'clcp') subtitles++;
    });
    return { audio, subtitles };
  }

  async function readCue(url, sample, signal) {
    const { view } = await range(url, sample.position, sample.size, signal);
    const length = view.getUint16(0);
    if (!length || length > sample.size - 2) return '';
    const bytes = new Uint8Array(view.buffer, 2, length);
    const encoding = bytes[0] === 254 && bytes[1] === 255 ? 'utf-16be'
      : bytes[0] === 255 && bytes[1] === 254 ? 'utf-16le' : 'utf-8';
    return new TextDecoder(encoding).decode(bytes).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }

  function render(video, textTrack, embedded) {
    const loaded = new Set();
    let job = null;
    let closed = false;

    function update() {
      if (closed || job) return;
      const now = video.currentTime;
      const batch = embedded.samples.filter(sample =>
        sample.end > now && sample.start < now + 35 && !loaded.has(sample)).slice(0, 4);
      if (!batch.length) return;
      const controller = new AbortController();
      job = controller;
      const timer = setTimeout(() => controller.abort(), 6000);
      Promise.all(batch.map(async sample => {
        try {
          const text = await readCue(embedded.url, sample, controller.signal);
          if (!controller.signal.aborted && text) textTrack.addCue(new VTTCue(sample.start, sample.end, text));
        } catch (_) {
          // A missing range must not interrupt playback.
        }
        if (!controller.signal.aborted) loaded.add(sample);
      })).then(() => {
        clearTimeout(timer);
        if (job !== controller) return;
        job = null;
        if (!controller.signal.aborted) update();
        else batch.forEach(sample => loaded.add(sample));
      });
    }

    function seek() {
      if (job) job.abort();
      job = null;
      update();
    }
    function close() {
      closed = true;
      if (job) job.abort();
      video.removeEventListener('timeupdate', update);
      video.removeEventListener('seeking', seek);
      video.removeEventListener('emptied', close);
      textTrack.mode = 'disabled';
    }
    video.addEventListener('timeupdate', update);
    video.addEventListener('seeking', seek);
    video.addEventListener('emptied', close);
    update();
    return close;
  }

  window.Mp4Subtitles = { discover, inspect, render };
})();
