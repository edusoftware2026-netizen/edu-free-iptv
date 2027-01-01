/* Router con pila de navegación. Player.stop() al salir de Live o Player. */
(function () {
  'use strict';

  const routes = {};
  const stack = [];
  let currentRoute = null;
  let currentParams = null;

  function register(name, fn) { routes[name] = fn; }

  function render(name, params) {
    if (!routes[name]) return;
    // Detener reproducción al abandonar Live o Player.
    if (window.Player && (currentRoute === 'player' && name !== 'player' ||
        currentRoute === 'live' && name !== 'live' && name !== 'player')) Player.stop();
    if (name !== 'license' && window.License && window.License.stopPolling) window.License.stopPolling();
    if (name !== 'license') window.__licenseReloadStatus = null;

    currentRoute = name;
    currentParams = params || {};

    const root = document.getElementById('app');
    root.innerHTML = '';
    Focus.clear();
    routes[name](root, currentParams);
    if (typeof window.__eduRouteChange === 'function') {
      try { window.__eduRouteChange(name); } catch (_) {}
    }
    setTimeout(() => Focus.initial(), 30);
  }

  function go(name, params) {
    if (!routes[name]) return;
    stack.push({ route: currentRoute, params: currentParams });
    render(name, params);
  }

  function replace(name, params) {
    render(name, params);
  }

  function reset(name, params) {
    stack.length = 0;
    render(name, params);
  }

  function back() {
    while (stack.length) {
      const prev = stack.pop();
      if (prev.route) {
        render(prev.route, prev.params);
        return true;
      }
    }
    return false;
  }

  window.Router = {
    register, go, replace, reset, back,
    get current() { return currentRoute; },
    get params() { return currentParams; }
  };
})();
