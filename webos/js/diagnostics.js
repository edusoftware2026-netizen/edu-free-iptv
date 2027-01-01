(function (global) {
  'use strict';

  const events = [];
  const maxEntries = 500;
  let started = Date.now();

  function record(event, fields) {
    const row = { ms: Date.now() - started, event };
    Object.keys(fields || {}).forEach(key => {
      const value = fields[key];
      // Callers only supply controlled codes and measurements. URLs, names,
      // raw network errors, and credentials never belong in a diagnostic row.
      if (typeof value === 'boolean' || (typeof value === 'number' && Number.isFinite(value)) ||
          (typeof value === 'string' && /^[a-z0-9_-]{1,32}$/i.test(value))) row[key] = value;
    });
    events.push(row);
    if (events.length > maxEntries) events.shift();
  }

  global.EduDiagnostics = {
    record,
    clear() { events.length = 0; started = Date.now(); },
    dump() { return events.map(event => JSON.stringify(event)).join('\n'); }
  };
})(window);
