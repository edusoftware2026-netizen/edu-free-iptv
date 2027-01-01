/* Control parental. El desbloqueo de la sesión nunca se guarda en disco. */
(function () {
  'use strict';
  let sessionUnlocked = false;

  function randomSalt() {
    const a = new Uint8Array(16);
    crypto.getRandomValues(a);
    return Array.from(a).map(b => b.toString(16).padStart(2, '0')).join('');
  }

  async function pbkdf2(pin, saltHex, iterations) {
    if (!window.crypto || !window.crypto.subtle) return null;
    const enc = new TextEncoder();
    const key = await crypto.subtle.importKey('raw', enc.encode(pin), 'PBKDF2', false, ['deriveBits']);
    const salt = new Uint8Array(saltHex.match(/.{2}/g).map(h => parseInt(h, 16)));
    const bits = await crypto.subtle.deriveBits(
      { name: 'PBKDF2', salt, iterations, hash: 'SHA-256' },
      key, 256
    );
    return Array.from(new Uint8Array(bits)).map(b => b.toString(16).padStart(2, '0')).join('');
  }

  async function setPin(pin) {
    if (!/^\d{4,8}$/.test(pin)) return { ok: false, message: I18n.t('parental_pin') };
    let salt = null;
    let hash = null;
    const iters = 120000;
    try {
      if (window.crypto && window.crypto.subtle) {
        salt = randomSalt();
        hash = await pbkdf2(pin, salt, iters);
      }
    } catch (_) {}
    if (!hash) {
      salt = null;
      try { if (window.bcrypt) hash = await window.bcrypt.hash(pin, 10); } catch (_) {}
    }
    if (!hash) return { ok: false, message: I18n.t('parental_save_failed') };
    const p = Store.getParental();
    const previous = Object.assign({}, p);
    p.pinSalt = salt; p.pinHash = hash; p.iterations = iters;
    p.enabled = true; p.unlockUntil = 0;
    if (!Store.saveParental()) {
      Object.assign(p, previous);
      return { ok: false, message: I18n.t('parental_save_failed') };
    }
    sessionUnlocked = false;
    return { ok: true };
  }

  async function verifyPin(pin) {
    const p = Store.getParental();
    if (!/^\d{4,8}$/.test(pin) || !p.pinHash) return false;
    try {
      if (/^\$2[aby]\$/.test(p.pinHash)) return !!window.bcrypt && await window.bcrypt.compare(pin, p.pinHash);
      if (!p.pinSalt) return false;
      const hash = await pbkdf2(pin, p.pinSalt, p.iterations || 120000);
      return hash === p.pinHash;
    } catch (_) { return false; }
  }

  function isUnlocked() {
    return sessionUnlocked;
  }
  function unlockSession() { sessionUnlocked = true; }
  function lockNow() {
    sessionUnlocked = false;
  }

  function isCategoryBlocked(name) { return !!Store.getParental().blockedCategories[name]; }
  function isItemBlocked(key) { return !!Store.getParental().blockedItems[key]; }
  function isHidden(key) { return !!Store.getParental().hidden[key]; }

  function adultFlag(value) {
    return /^(1|true|yes|18\+)$/i.test(String(value || '').trim());
  }

  function isRestrictedCategory(category) {
    if (!category) return false;
    const name = String(category.category_name || category.name || '');
    return isCategoryBlocked(name) || adultFlag(category.is_adult) || adultFlag(category.adult) ||
      /(?:^|[^a-z0-9])(?:adult(?:[ao]s?|s|es?)?|xxx|18\s*\+|\+\s*18)(?=$|[^a-z0-9])/i.test(name);
  }

  function isRestricted(item, key, categories) {
    if (isItemBlocked(key) || isHidden(key)) return true;
    if (!item) return false;
    const attrs = item.attrs || {};
    if (adultFlag(item.is_adult) || adultFlag(item.adult) || adultFlag(attrs['is-adult']) ||
      adultFlag(attrs['tvg-adult']) || isRestrictedCategory({ name: item.category_name || attrs['group-title'] })) return true;
    const ids = (Array.isArray(item.category_ids) ? item.category_ids : []).concat(item.category_id)
      .filter(id => id != null && id !== '').map(String);
    return (categories || []).some(category => ids.indexOf(String(category.category_id)) >= 0 && isRestrictedCategory(category));
  }

  function toggleCategory(name) {
    const p = Store.getParental();
    if (p.blockedCategories[name]) delete p.blockedCategories[name];
    else p.blockedCategories[name] = true;
    Store.saveParental();
  }
  function toggleItem(key) {
    const p = Store.getParental();
    if (p.blockedItems[key]) delete p.blockedItems[key];
    else p.blockedItems[key] = true;
    Store.saveParental();
  }
  function toggleHidden(key) {
    const p = Store.getParental();
    if (p.hidden[key]) delete p.hidden[key];
    else p.hidden[key] = true;
    Store.saveParental();
  }

  function disable() {
    lockNow();
    const p = Store.getParental();
    p.enabled = false; p.pinHash = null; p.pinSalt = null; p.unlockUntil = 0;
    Store.saveParental();
  }

  window.Parental = {
    setPin, verifyPin, isUnlocked, unlockSession, lockNow, isRestricted, isRestrictedCategory,
    isCategoryBlocked, isItemBlocked, isHidden,
    toggleCategory, toggleItem, toggleHidden, disable
  };
})();
