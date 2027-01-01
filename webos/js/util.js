/* Utilidades independientes webOS: escape, redacción y validación. */
(function () {
  'use strict';

  function escapeHtml(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function text(str) {
    return document.createTextNode(String(str == null ? '' : str));
  }

  function el(tag, cls, textContent) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (textContent != null) {
      var value = String(textContent);
      e.textContent = (window.I18n && window.I18n.t) ? window.I18n.t(value) : value;
    }
    return e;
  }

  function redactUrl(u) {
    try {
      const url = new URL(u);
      url.username = '';
      url.password = '';
      url.pathname = url.pathname.replace(
        /\/(live|movie|series)\/([^/]+)\/([^/]+)\//i,
        '/$1/[redacted]/[redacted]/'
      );
      if (url.search) {
        url.search = '';
        return url.toString().replace(/[?#]*$/, '') + '?[redacted]';
      }
      return url.toString();
    } catch (_) {
      return '[invalid-url]';
    }
  }

  function isValidHttpUrl(s) {
    if (!/^https?:\/\//i.test(String(s || ''))) return false;
    try {
      const url = new URL(s);
      return url.protocol === 'http:' || url.protocol === 'https:';
    } catch (_) {
      return false;
    }
  }

  function clamp(n, min, max) {
    return Math.max(min, Math.min(max, Number(n) || min));
  }

  function isPrivateHost(hostname) {
    const h = String(hostname || '').toLowerCase();
    if (h === 'localhost' || h === '127.0.0.1' || h === '::1') return true;
    if (/^10\./.test(h)) return true;
    if (/^192\.168\./.test(h)) return true;
    if (/^172\.(1[6-9]|2\d|3[01])\./.test(h)) return true;
    if (/^169\.254\./.test(h)) return true;
    return false;
  }

  window.Util = {
    escapeHtml,
    text,
    el,
    redactUrl,
    isValidHttpUrl,
    clamp,
    isPrivateHost
  };
})();
