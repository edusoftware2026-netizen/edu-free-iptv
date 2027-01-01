/* Aviso legal obligatorio. Versión local. */
(function () {
  'use strict';

  const LEGAL_VERSION = '1.1.0';
  const KEY = 'eduwebos.legal.accepted.version';

  function isAccepted() {
    try {
      return localStorage.getItem(KEY) === LEGAL_VERSION;
    } catch (e) {
      return false;
    }
  }

  function accept() {
    try {
      localStorage.setItem(KEY, LEGAL_VERSION);
    } catch (e) { /* ignore */ }
  }

  function revoke() {
    try { localStorage.removeItem(KEY); } catch (e) {}
  }

  window.Legal = { LEGAL_VERSION, isAccepted, accept, revoke };
})();