/* ═══════════════════════════════════════════════════════════════
   TIYAN · vault — تشفير الصور في المتصفح
   AES-GCM 256 + مفتاح مشتق بـ PBKDF2-SHA256 من (تاريخ الميلاد + كلمة السر)
   الصور بتتخزن في الريبو كبلوبات مشفرة (.bin) — مفيش jpg خام.
   ═══════════════════════════════════════════════════════════════ */
(function () {
  'use strict';

  var CFG = window.TIYAN_CONFIG || {};
  var SUB = window.crypto && window.crypto.subtle;

  function b64ToBuf(s) {
    var bin = atob(s), a = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) a[i] = bin.charCodeAt(i);
    return a.buffer;
  }
  function bufToB64(buf) {
    var a = new Uint8Array(buf), s = '';
    for (var i = 0; i < a.length; i++) s += String.fromCharCode(a[i]);
    return btoa(s);
  }
  function hexOf(buf) {
    return Array.prototype.map.call(new Uint8Array(buf), function (b) {
      return ('0' + b.toString(16)).slice(-2);
    }).join('');
  }
  function birthStr() {
    var b = CFG.birth || {};
    var d = (b.d < 10 ? '0' : '') + b.d, m = (b.m < 10 ? '0' : '') + b.m;
    return d + '/' + m + '/' + b.y;
  }
  function vaultCfg() {
    CFG.vault = CFG.vault || {};
    return CFG.vault;
  }

  var key = null, keyPromise = null;
  var urls = {};        /* index → objectURL */
  var jobs = {};        /* index → promise */

  function deriveKey(pass) {
    var v = vaultCfg();
    if (!v.salt) return Promise.reject(new Error('no salt'));
    var enc = new TextEncoder();
    var material = 'TIYAN|' + birthStr() + '|' + (pass || '');
    return SUB.importKey('raw', enc.encode(material), 'PBKDF2', false, ['deriveKey'])
      .then(function (base) {
        return SUB.deriveKey(
          { name: 'PBKDF2', salt: b64ToBuf(v.salt), iterations: v.iter || 250000, hash: 'SHA-256' },
          base, { name: 'AES-GCM', length: 256 }, false, ['decrypt', 'encrypt']
        );
      });
  }

  function verifierOf(pass) {
    var enc = new TextEncoder();
    return SUB.digest('SHA-256', enc.encode('TIYAN-VERIFY|' + vaultCfg().salt + '|' + (pass || '')))
      .then(hexOf);
  }

  /* setKey(pass) → Promise<boolean> ; بيفك القفل وبيتحقق من كلمة السر لو متسجلة */
  function setKey(pass) {
    if (!SUB) return Promise.resolve(false);
    keyPromise = deriveKey(pass).then(function (k) {
      var v = vaultCfg();
      if (v.verifier) {
        return verifierOf(pass).then(function (h) {
          if (h !== v.verifier) { key = null; keyPromise = null; return false; }
          key = k; return true;
        });
      }
      key = k;
      return true;
    }).catch(function () { key = null; keyPromise = null; return false; });
    return keyPromise;
  }

  function ready() {
    if (key) return Promise.resolve(true);
    if (keyPromise) return keyPromise;
    return setKey('');
  }

  function release(i) {
    if (urls[i]) { try { URL.revokeObjectURL(urls[i]); } catch (e) {} delete urls[i]; }
  }
  function releaseAll() {
    Object.keys(urls).forEach(function (i) { release(i); });
  }

  /* src(item, i) → Promise<objectURL|null> ; بيفك تشفير صورة واحدة عند الحاجة */
  function src(item, i) {
    if (!item) return Promise.resolve(null);
    if (item.src) return Promise.resolve(item.src);   /* صور قديمة غير مشفرة */
    if (urls[i]) return Promise.resolve(urls[i]);
    if (jobs[i]) return jobs[i];
    jobs[i] = ready().then(function (ok) {
      if (!ok || !key) return null;
      return fetch(item.f, { cache: 'force-cache' })
        .then(function (r) { if (!r.ok) throw new Error('fetch ' + r.status); return r.arrayBuffer(); })
        .then(function (buf) {
          return SUB.decrypt({ name: 'AES-GCM', iv: b64ToBuf(item.iv) }, key, buf);
        })
        .then(function (plain) {
          var url = URL.createObjectURL(new Blob([plain], { type: 'image/jpeg' }));
          urls[i] = url;
          return url;
        });
    }).catch(function () { return null; }).then(function (u) { delete jobs[i]; return u; });
    return jobs[i];
  }

  /* للمشرف: تشفير بلوب قبل الرفع */
  function encryptBuffer(buf) {
    return ready().then(function (ok) {
      if (!ok || !key) throw new Error('مفيش مفتاح');
      var iv = crypto.getRandomValues(new Uint8Array(12));
      return SUB.encrypt({ name: 'AES-GCM', iv: iv }, key, buf).then(function (ct) {
        return { iv: bufToB64(iv.buffer), b64: bufToB64(ct) };
      });
    });
  }

  function lock() { key = null; keyPromise = null; releaseAll(); }

  window.TIYAN_VAULT = {
    setKey: setKey,
    ready: ready,
    src: src,
    release: release,
    releaseAll: releaseAll,
    lock: lock,
    encryptBuffer: encryptBuffer,
    verifierOf: verifierOf,
    needsPass: function () { return !!(CFG.vault && CFG.vault.verifier); },
    hasKey: function () { return !!key; },
    makeSalt: function () { return bufToB64(crypto.getRandomValues(new Uint8Array(16)).buffer); },
    b64ToBuf: b64ToBuf,
    bufToB64: bufToB64
  };
})();
