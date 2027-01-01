/* Navegación espacial D-Pad independiente. */
(function () {
  'use strict';

  let current = null;
  let editCandidate = null;
  let editCandidateAt = 0;
  const EDIT_DOUBLE_PRESS_MS = 650;
  let lastMoveKey = null;
  let lastMoveAt = 0;
  const MOVE_GUARD_MS = 120;

  function getFocusRoot() {
    const modalRoot = document.getElementById('modal-root');
    if (modalRoot && modalRoot.children && modalRoot.children.length) return modalRoot;
    return document.getElementById('app');
  }

  function getFocusables() {
    const root = getFocusRoot();
    if (!root) return [];
    return Array.from(root.querySelectorAll(
      'button, [tabindex="0"], input, .card, .list-item, .nav-item, .tab'
    )).filter(el => {
      if (el.disabled || el.hasAttribute('data-focus-skip')) return false;
      const style = window.getComputedStyle ? window.getComputedStyle(el) : null;
      if (style && (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0)) return false;
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0;
    });
  }

  function setFocus(el) {
    if (!el) return;
    if (current && current !== el) {
      current.classList.remove('focused');
      current.classList.remove('edit-pending', 'editing');
      if (current.tagName === 'INPUT') current.blur();
    }
    current = el;
    editCandidate = null;
    editCandidateAt = 0;
    el.classList.add('focused');
    // Do not focus the native input while moving with the D-Pad. On webOS,
    // focusing an input can open the on-screen keyboard immediately.
    try { el.scrollIntoView({ block: 'nearest', inline: 'nearest' }); } catch (e) {}
  }

  function clear() {
    if (current) current.classList.remove('focused');
    current = null;
    editCandidate = null;
    editCandidateAt = 0;
    lastMoveKey = null;
    lastMoveAt = 0;
  }

  function center(el) {
    const r = el.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2, r };
  }

  function usable(el) {
    if (!el || el.disabled) return false;
    const style = window.getComputedStyle ? window.getComputedStyle(el) : null;
    if (style && (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0)) return false;
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  }

  // A Live channel row has two controls. Keep the channel and its favorite
  // button together so the remote never jumps to another column.
  function channelRowMove(el, dir) {
    if (!el || !el.closest) return { handled: false, next: null };
    const row = el.closest('.channel-row');
    if (!row || !row.parentElement) return { handled: false, next: null };
    const rows = Array.from(row.parentElement.children).filter(function (item) {
      return item.classList && item.classList.contains('channel-row') &&
        (item.querySelector('.channel-item') || item.querySelector('.channel-favorite'));
    });
    const channel = row.querySelector('.channel-item');
    const favorite = row.querySelector('.channel-favorite');
    const isFavorite = el.matches('.channel-favorite');

    if (dir === 'left' || dir === 'right') {
      if (!isFavorite && dir === 'right' && usable(favorite)) return { handled: true, next: favorite };
      if (isFavorite && dir === 'left' && usable(channel)) return { handled: true, next: channel };
      if (isFavorite && dir === 'right') return { handled: true, next: null };
      return { handled: false, next: null };
    }
    if (dir !== 'up' && dir !== 'down') return { handled: false, next: null };
    const index = rows.indexOf(row);
    const targetRow = rows[index + (dir === 'up' ? -1 : 1)];
    if (!targetRow) {
      if (dir === 'down') {
        const more = row.parentElement.querySelector('.catalog-more-btn');
        if (usable(more)) return { handled: true, next: more };
      }
      return { handled: true, next: null };
    }
    const target = isFavorite ? targetRow.querySelector('.channel-favorite') : targetRow.querySelector('.channel-item');
    return { handled: true, next: usable(target) ? target : null };
  }

  // Keep list navigation inside the list the user is currently browsing.
  // Without this boundary, the spatial score can choose a control from a
  // neighboring column when two items have similar coordinates.
  function listGroup(el) {
    if (!el || !el.matches) return null;
    let selector = null;
    if (el.matches('.list-item')) selector = '.list-item';
    else if (el.matches('.channel-item')) selector = '.channel-item, .catalog-more-btn';
    else if (el.matches('.card')) selector = '.card, .catalog-more-btn';
    else if (el.matches('.nav-item')) selector = '.nav-item';
    if (!selector || !el.parentElement) return null;
    const group = Array.from(el.parentElement.querySelectorAll(selector)).filter(function (item) {
      if (item.disabled) return false;
      const style = window.getComputedStyle ? window.getComputedStyle(item) : null;
      if (style && (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0)) return false;
      const rect = item.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0;
    });
    return group.length > 1 ? group : null;
  }

  function findNext(dir) {
    const all = getFocusables();
    if (!all.length) return null;
    if (!current || !all.includes(current)) return all[0];
    if (typeof current._catalogMove === 'function') return current._catalogMove(dir);

    const channelMove = channelRowMove(current, dir);
    if (channelMove.handled) return channelMove.next;

    const scoped = listGroup(current);
    // A vertical list must advance exactly one row at a time. The geometric
    // fallback below remains available for crossing columns and card grids.
    const isVerticalList = current.matches && current.matches('.list-item, .channel-item');
    if (scoped && isVerticalList && (dir === 'up' || dir === 'down')) {
      const index = scoped.indexOf(current);
      if (index !== -1) {
        const nextIndex = index + (dir === 'down' ? 1 : -1);
        if (nextIndex >= 0 && nextIndex < scoped.length) return scoped[nextIndex];
        // Do not jump to an unrelated control when the list edge is reached.
        return null;
      }
    }

    const c = center(current);
    let best = null;
    let bestScore = Infinity;

    // Restrict horizontal movement inside a row/list when possible. If there
    // is no candidate in that group, use the complete focus set to cross into
    // the adjacent column (for example category -> channel).
    const candidates = (scoped && (dir === 'left' || dir === 'right')) ? scoped : all;
    function scoreCandidates(items) {
      for (const el of items) {
        if (el === current) continue;
        const e = center(el);
        const dx = e.x - c.x;
        const dy = e.y - c.y;

        let primary, secondary;
        if (dir === 'up')    { if (dy >= -4) continue; primary = -dy; secondary = Math.abs(dx); }
        if (dir === 'down')  { if (dy <=  4) continue; primary =  dy; secondary = Math.abs(dx); }
        if (dir === 'left')  { if (dx >= -4) continue; primary = -dx; secondary = Math.abs(dy); }
        if (dir === 'right') { if (dx <=  4) continue; primary =  dx; secondary = Math.abs(dy); }

        const score = primary + secondary * 2.5;
        if (score < bestScore) { bestScore = score; best = el; }
      }
    }
    scoreCandidates(candidates);
    // At the edge of a list, allow a deliberate left/right move to cross to
    // the neighboring column instead of getting stuck in the local group.
    if (!best && candidates !== all) scoreCandidates(all);
    return best;
  }

  function move(dir) {
    const next = findNext(dir);
    if (next) setFocus(next);
  }

  function activate() {
    const all = getFocusables();
    if (!current || !all.includes(current)) {
      if (all.length) setFocus(all[0]);
      return;
    }
    if (current.tagName === 'INPUT') {
      if (current.hasAttribute('data-edit-on-ok')) {
        current.focus();
        return;
      }
      const now = Date.now();
      if (editCandidate === current && now - editCandidateAt <= EDIT_DOUBLE_PRESS_MS) {
        editCandidate = null;
        editCandidateAt = 0;
        current.classList.remove('edit-pending');
        current.classList.add('editing');
        current.focus();
        try { current.select(); } catch (_) {}
      } else {
        editCandidate = current;
        editCandidateAt = now;
        current.classList.add('edit-pending');
        window.setTimeout(function () {
          if (editCandidate === current && Date.now() - editCandidateAt > EDIT_DOUBLE_PRESS_MS) {
            current.classList.remove('edit-pending');
            editCandidate = null;
            editCandidateAt = 0;
          }
        }, EDIT_DOUBLE_PRESS_MS + 30);
      }
      return;
    }
    current.click();
  }

  function initial() {
    const all = getFocusables();
    if (current && all.indexOf(current) !== -1) return;
    if (all.length) setFocus(all.find(el => el.hasAttribute('data-initial-focus')) || all[0]);
  }

  function handleKey(evt) {
    const key = evt.key;
    const code = evt.keyCode;

    const direction = (key === 'ArrowUp' || code === 38) ? 'up'
      : (key === 'ArrowDown' || code === 40) ? 'down'
      : (key === 'ArrowLeft' || code === 37) ? 'left'
      : (key === 'ArrowRight' || code === 39) ? 'right' : null;
    if (direction) {
      const moveKey = direction + ':' + (code || key);
      const now = Date.now();
      // webOS may emit auto-repeat events for one physical press. Consume
      // those events without advancing twice, while still allowing deliberate
      // presses in quick succession.
      if (evt.repeat || (moveKey === lastMoveKey && now - lastMoveAt < MOVE_GUARD_MS)) {
        evt.preventDefault();
        return;
      }
      lastMoveKey = moveKey;
      lastMoveAt = now;
      move(direction);
      evt.preventDefault();
    }
    else if (key === 'Enter' || key === 'OK' || code === 13) { activate(); evt.preventDefault(); }
  }

  window.Focus = { setFocus, clear, move, activate, handleKey, initial, getFocusables };
})();
