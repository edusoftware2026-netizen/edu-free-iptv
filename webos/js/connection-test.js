(function (global) {
  'use strict';

  const endpoint = 'https://speed.cloudflare.com';

  async function measure(signal, report) {
    const now = () => performance.now();
    async function sample(path, options) {
      const start = now();
      const response = await fetch(endpoint + path, Object.assign({
        cache: 'no-store',
        credentials: 'omit',
        signal
      }, options));
      if (!response.ok) throw new Error('HTTP ' + response.status);
      const bytes = (await response.arrayBuffer()).byteLength;
      return { bytes, ms: Math.max(1, now() - start) };
    }

    report('speed_latency');
    const timings = [];
    for (let i = 0; i < 3; i++) timings.push((await sample('/__down?bytes=1')).ms);
    timings.sort((a, b) => a - b);

    report('speed_download');
    let download = await sample('/__down?bytes=1000000');
    if (download.ms < 900) download = await sample('/__down?bytes=8000000');
    if (!download.bytes) throw new Error('Empty download');

    report('speed_upload');
    async function upload(bytes) {
      const result = await sample('/__up', { method: 'POST', body: new Uint8Array(bytes) });
      return bytes * 8 / (result.ms * 1000);
    }
    const uploadMbps = await upload(download.ms < 900 ? 2000000 : 500000);
    return { latency: timings[1], download: download.bytes * 8 / (download.ms * 1000), upload: uploadMbps };
  }

  global.ConnectionTest = { measure };
})(window);
