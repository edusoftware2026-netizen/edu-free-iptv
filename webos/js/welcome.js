/* Pantalla de bienvenida (solo primera instalación webOS).
   Se muestra después de aceptar el aviso legal y de validar la licencia,
   justo antes del login, y solo si no se ha marcado como vista.
   No modifica las rutas existentes: añade una ruta nueva ('welcome'). */

(function () {
  'use strict';

  var SEEN_KEY = 'edu_welcome_seen_v1';
  var el = Util.el;

  /* Los textos son claves de i18n: el() los traduce con I18n.t().
     Traducciones es/en/pt en js/i18n.js. */
  var SLIDES = [
    {
      badge: '1',
      title: 'welcome1_title',
      text: 'welcome1_text',
      points: ['welcome1_p1', 'welcome1_p2', 'welcome1_p3']
    },
    {
      badge: '2',
      title: 'welcome2_title',
      text: 'welcome2_text',
      points: ['welcome2_p1', 'welcome2_p2', 'welcome2_p3']
    },
    {
      badge: '3',
      title: 'welcome3_title',
      text: 'welcome3_text',
      points: ['welcome3_p1', 'welcome3_p2', 'welcome3_p3']
    }
  ];

  function isSeen() {
    try { return localStorage.getItem(SEEN_KEY) === '1'; } catch (e) { return false; }
  }

  function markSeen() {
    try { localStorage.setItem(SEEN_KEY, '1'); } catch (e) {}
  }

  var backHandler = null;

  function removeBackHandler() {
    if (backHandler) {
      document.removeEventListener('keydown', backHandler, true);
      backHandler = null;
    }
  }

  Router.register('welcome', function (root, params) {
    // Si la ruta se vuelve a pintar (cambio de idioma), no acumular handlers.
    removeBackHandler();

    var index = params.slide || 0;

    var wrap = el('div', 'screen-welcome');

    var top = el('div', 'welcome-top');
    var brand = el('div', 'welcome-brand');
    brand.appendChild(document.createTextNode('EDU'));
    var brandSpan = el('span', null, '-IPTV PRO');
    brand.appendChild(brandSpan);
    var skipBtn = el('button', 'btn welcome-skip', 'welcome_skip');
    top.appendChild(brand);
    top.appendChild(skipBtn);

    var inner = el('div', 'welcome-inner');
    var card = el('div', 'welcome-card');
    var slideBox = el('div', 'welcome-slide');
    var dotsBox = el('div', 'welcome-dots');
    card.appendChild(slideBox);
    card.appendChild(dotsBox);
    inner.appendChild(card);

    var nav = el('div', 'welcome-nav');
    var prevBtn = el('button', 'btn welcome-prev', 'back');
    var nextBtn = el('button', 'btn primary welcome-next', 'welcome_next');
    nav.appendChild(prevBtn);
    nav.appendChild(nextBtn);

    wrap.appendChild(top);
    wrap.appendChild(inner);
    wrap.appendChild(nav);
    root.appendChild(wrap);

    function render() {
      params.slide = index;
      var slide = SLIDES[index];
      var isLast = index === SLIDES.length - 1;

      slideBox.innerHTML = '';
      var badge = el('div', 'welcome-badge', slide.badge);
      var title = el('h1', 'welcome-title', slide.title);
      var text = el('p', 'welcome-text', slide.text);
      var list = el('ul', 'welcome-list');
      slide.points.forEach(function (p) {
        var li = el('li');
        var mark = el('i', null, '✓');
        li.appendChild(mark);
        li.appendChild(el('span', null, p));
        list.appendChild(li);
      });
      slideBox.appendChild(badge);
      slideBox.appendChild(title);
      slideBox.appendChild(text);
      slideBox.appendChild(list);

      dotsBox.innerHTML = '';
      SLIDES.forEach(function (_, i) {
        dotsBox.appendChild(el('span', 'welcome-dot' + (i === index ? ' active' : '')));
      });

      // Primer slide: el botón "Atrás" queda oculto pero conserva su hueco.
      prevBtn.disabled = index === 0;
      prevBtn.classList.toggle('hidden', index === 0);
      nextBtn.textContent = I18n.t(isLast ? 'welcome_start' : 'welcome_next');

      Focus.setFocus(nextBtn);
    }

    function finish() {
      markSeen();
      removeBackHandler();
      if (typeof params.onFinish === 'function') params.onFinish();
      else Router.replace('login');
    }

    skipBtn.addEventListener('click', finish);

    prevBtn.addEventListener('click', function () {
      if (index > 0) {
        index -= 1;
        render();
      }
    });

    nextBtn.addEventListener('click', function () {
      if (index < SLIDES.length - 1) {
        index += 1;
        render();
      } else {
        finish();
      }
    });

    // Botón "Atrás" del mando: retrocede un slide o termina la bienvenida.
    backHandler = function (evt) {
      if (Router.current !== 'welcome') {
        removeBackHandler();
        return;
      }
      if (evt.key === 'Escape' || evt.keyCode === 461 || evt.keyCode === 10009) {
        evt.preventDefault();
        evt.stopPropagation();
        if (index > 0) {
          index -= 1;
          render();
        } else {
          finish();
        }
      }
    };
    document.addEventListener('keydown', backHandler, true);

    render();
  });

  // API para el arranque (splash) y para poder re-ver la pantalla en pruebas.
  window.Welcome = {
    isSeen: isSeen,
    markSeen: markSeen,
    reset: function () {
      try { localStorage.removeItem(SEEN_KEY); } catch (e) {}
    }
  };
})();
