/* ============================================================
   SOKOFY — PageLife (ciclo de vida de páginas, media e memória)
   ------------------------------------------------------------
   Vanilla JS, sem dependências. Carregar ANTES de core.js (tem de
   envolver IntersectionObserver/setInterval antes de qualquer
   página os usar) e antes do spa-router.js.

   PROBLEMA QUE RESOLVE (reproduzido em Chromium real, ronda 162):
   O router guarda o DOM vivo de uma página quando se sai dela e
   repõe-no ao voltar (domCache) — mas NÃO volta a correr os
   scripts da página. 21 páginas desligam, em 'bz:spa-leave', os
   seus IntersectionObserver / setInterval / listeners (e fazem-no
   com {once:true}). Resultado: ao voltar, a página aparece igual
   mas "morta" — o scroll infinito da Home deixa de carregar, o
   autoplay dos Reels do feed pára, o carrossel de promoções não
   roda, o "já vi" deixa de contar.

   O QUE FAZ
   1. Livro-razão de recursos: regista IntersectionObserver,
      setInterval (≥1s) e listeners de document/window (tipos de
      ciclo de vida) que a página desligou ao sair; guarda-os por
      URL e volta a ligá-los quando a página regressa da cache
      (evento 'bz:page-thaw'). Ao sair outra vez, desliga o que
      religou (os {once:true} da página já foram gastos), por isso
      nada fica a correr em segundo plano nem acumula.
   2. Continuidade de media: ao sair, pausa todos os <video>/<audio>
      do #main e guarda posição/estado; ao voltar retoma só o que
      estava a tocar e está à vista. Só um som de cada vez; no
      máximo 2–3 vídeos mudos em simultâneo; vídeo que sai do ecrã
      pausa e retoma sozinho ao voltar; app em segundo plano pausa.
      Em telemóveis com pouca RAM liberta o buffer dos vídeos das
      páginas em cache (e repõe src + posição ao voltar).
   3. Memória adaptativa: limite de páginas em cache conforme RAM
      (navigator.deviceMemory), Poupança de dados e pressão de heap;
      páginas com formulário preenchido são protegidas da remoção.
   4. Restauro de estado para páginas que já saíram da cache viva:
      campos de formulário e posição de scroll (sessionStorage,
      30 min, nunca em páginas sensíveis nem campos de password).
   5. Prefetch leve: ao tocar (touchstart) num produto, pede já os
      dados dele — uso único, 15 s — para a página abrir sem espera.
   6. Diagnóstico: PageLife.stats() e um painel opcional
      (localStorage.bz_perf = '1', ?bzperf=1 ou 2 dedos parados ~1,2 s no ecrã) com o
      tempo por frame durante o scroll (média/p95/pior), interruptores de teste
      (sem sombras / blur / animações / fotos), FPS, tarefas
      longas, heap, nós DOM, páginas em cache, recursos activos e
      pedidos repetidos à API — para testar no próprio telemóvel.
   ============================================================ */
(function () {
  'use strict';
  if (window.PageLife) return;
  var W = window, D = document;
  var hasWR = typeof W.WeakRef === 'function';
  var leaving = false;                 // true só durante o dispatch síncrono de 'bz:spa-leave'
  function newBucket() { return { io: new Set(), iv: new Set(), ls: new Set() }; }
  var bucket = newBucket();            // recursos libertados na saída em curso
  var revived = newBucket();           // recursos religados da página que está AGORA no ecrã
  var paused = new Map();              // url -> bucket (páginas em cache viva do router)
  var PAUSED_MAX = 24;

  // ── Perfil do dispositivo ───────────────────────────────────────────
  function profile() {
    var nav = W.navigator || {}, c = nav.connection || {}, mem = nav.deviceMemory || 4, cores = nav.hardwareConcurrency || 4;
    var save = !!c.saveData; try { save = save || localStorage.getItem('bz_datasaver') === '1'; } catch (e) {}
    var slow = /(^|-)2g$|^3g$/.test(c.effectiveType || '');
    var pm = W.performance && performance.memory, heap = pm && pm.jsHeapSizeLimit ? pm.usedJSHeapSize / pm.jsHeapSizeLimit : 0;
    return { mem: mem, cores: cores, save: save, slow: slow, heap: heap, low: mem <= 2 || (mem <= 3 && cores <= 4) };
  }
  // Quantas páginas manter vivas em memória (o router usa isto em vez de um 10 fixo).
  function cacheLimit() {
    var p = profile(), n = p.mem >= 6 ? 12 : p.mem >= 4 ? 8 : p.mem >= 3 ? 6 : 4;
    if (p.save) n = Math.min(n, 5);
    if (p.heap > 0.7) n = Math.min(n, 3);
    return Math.max(3, n);
  }

  // ── 1. IntersectionObserver rastreado ───────────────────────────────
  var NativeIO = W.IntersectionObserver, nativeObserve = NativeIO && NativeIO.prototype.observe;
  if (NativeIO && hasWR && !NativeIO.__bzTracked) {
    var refs = new WeakMap();
    var refOf = function (t) { var r = refs.get(t); if (!r) { r = new WeakRef(t); refs.set(t, r); } return r; };
    var TrackedIO = class extends NativeIO {
      constructor(cb, opts) { super(cb, opts); Object.defineProperty(this, '__bz', { value: { targets: new Set() } }); }
      observe(t) { this.__bz.targets.add(refOf(t)); return super.observe(t); }
      unobserve(t) { var r = refs.get(t); if (r) this.__bz.targets.delete(r); return super.unobserve(t); }
      disconnect() { if (leaving) bucket.io.add(this); else this.__bz.targets.clear(); return super.disconnect(); }
    };
    TrackedIO.__bzTracked = true;
    W.IntersectionObserver = TrackedIO;
  }
  function ioRevive(io) {
    if (!io.__bz || !nativeObserve) return;
    io.__bz.targets.forEach(function (r) { var t = r.deref(); if (t && t.isConnected) { try { nativeObserve.call(io, t); } catch (e) {} } else if (!t) io.__bz.targets.delete(r); });
  }

  // ── 1b. setInterval rastreado (só temporizadores ≥ 1 s, p.ex. tickers) ──
  var nativeSI = W.setInterval, nativeCI = W.clearInterval, ivLive = new Map(), ivAlias = new Map();
  W.setInterval = function (fn, ms) {
    if (typeof fn !== 'function' || !(ms >= 1000)) return nativeSI.apply(W, arguments);
    var args = Array.prototype.slice.call(arguments, 2), rec = { fn: fn, ms: ms, args: args, id: 0, orig: 0 };
    rec.id = rec.orig = nativeSI.call(W, function () { return fn.apply(W, args); }, ms);
    ivLive.set(rec.id, rec);
    return rec.id;
  };
  W.clearInterval = function (id) {
    var real = ivAlias.has(id) ? ivAlias.get(id) : id, rec = ivLive.get(real);
    if (rec) { ivLive.delete(real); if (leaving) bucket.iv.add(rec); }
    return nativeCI.call(W, real);
  };
  function ivRevive(rec) {
    if (ivLive.get(rec.id) === rec) return;
    rec.id = nativeSI.call(W, function () { return rec.fn.apply(W, rec.args); }, rec.ms);
    ivLive.set(rec.id, rec); ivAlias.set(rec.orig, rec.id);
  }

  // ── 1c. Listeners de ciclo de vida em document/window ───────────────
  var LS_TYPES = { visibilitychange: 1, pagehide: 1, pageshow: 1, resize: 1, orientationchange: 1, keydown: 1, keyup: 1, online: 1, offline: 1, focus: 1, blur: 1, scroll: 1 };
  var LS_MAX = 240, lsLive = [], lsNative = new Map();
  var capOf = function (o) { return o === true || !!(o && typeof o === 'object' && o.capture); };
  function wrapTarget(t) {
    var add = t.addEventListener, rem = t.removeEventListener; lsNative.set(t, { add: add, rem: rem });
    t.addEventListener = function (type, fn, o) {
      if (LS_TYPES[type] && typeof fn === 'function' && !(o && typeof o === 'object' && (o.once || o.signal))) {
        var cap = capOf(o), dup = false;
        for (var i = 0; i < lsLive.length; i++) { var r = lsLive[i]; if (r.t === t && r.type === type && r.fn === fn && r.cap === cap) { dup = true; break; } }
        if (!dup) { lsLive.push({ t: t, type: type, fn: fn, o: o, cap: cap }); if (lsLive.length > LS_MAX) lsLive.shift(); }
      }
      return add.call(t, type, fn, o);
    };
    t.removeEventListener = function (type, fn, o) {
      var cap = capOf(o);
      for (var i = 0; i < lsLive.length; i++) {
        var r = lsLive[i];
        if (r.t === t && r.type === type && r.fn === fn && r.cap === cap) { lsLive.splice(i, 1); if (leaving) bucket.ls.add(r); break; }
      }
      return rem.call(t, type, fn, o);
    };
  }
  wrapTarget(D); wrapTarget(W);
  function lsRevive(rec) {
    for (var i = 0; i < lsLive.length; i++) { var r = lsLive[i]; if (r.t === rec.t && r.type === rec.type && r.fn === rec.fn && r.cap === rec.cap) return; }
    lsLive.push(rec); lsNative.get(rec.t).add.call(rec.t, rec.type, rec.fn, rec.o);
  }

  // ── Saída / entrada de páginas ──────────────────────────────────────
  function mainEl() { return D.getElementById('main'); }
  var vstate = new WeakMap();          // <video> -> { p: estava a tocar }
  var autoPaused = new WeakSet();      // pausados por nós (fora do ecrã / segundo plano) → retomam sozinhos

  function inView(el, margin) {
    var r = el.getBoundingClientRect(), h = W.innerHeight || 800, m = margin || 0;
    return r.bottom > -m && r.top < h + m && r.right > 0 && r.left < (W.innerWidth || 400);
  }

  function onLeave() {
    leaving = true;
    var done = false, off = function () { if (!done) { done = true; leaving = false; } };
    (W.queueMicrotask || function (f) { Promise.resolve().then(f); })(off);
    bucket = newBucket();
    // 1) desliga o que religámos (a página já gastou os seus {once:true}); regista-o no bucket
    revived.io.forEach(function (io) { try { io.disconnect(); } catch (e) {} });
    revived.iv.forEach(function (rec) { if (ivLive.get(rec.id) === rec) W.clearInterval(rec.orig); });
    revived.ls.forEach(function (rec) { var n = lsNative.get(rec.t); rec.t.removeEventListener(rec.type, rec.fn, rec.o); });
    revived = newBucket();
    // 2) pausa media e guarda estado
    var m = mainEl();
    if (m) m.querySelectorAll('video,audio').forEach(function (v) {
      try { vstate.set(v, { p: !v.paused && !v.ended }); if (!v.paused) v.pause(); } catch (e) {}
    });
  }

  // O router chama isto depois de mover o #main para a cache. node = o conteúdo guardado.
  function onFreeze(e) {
    var d = e.detail || {};
    if (!d.url) return;
    paused.set(d.url, bucket); bucket = newBucket();
    while (paused.size > PAUSED_MAX) paused.delete(paused.keys().next().value);
    if (d.node) { releaseMedia(d.node); snapshot(d.url, d.node, d.scrollY); }
  }

  function onThaw(e) {
    var d = e.detail || {}, b = d.url ? paused.get(d.url) : null;
    if (b) paused.delete(d.url);
    revived = newBucket();
    if (b) {
      b.io.forEach(function (io) { ioRevive(io); revived.io.add(io); });
      b.iv.forEach(function (rec) { ivRevive(rec); revived.iv.add(rec); });
      b.ls.forEach(function (rec) { lsRevive(rec); revived.ls.add(rec); });
    }
    var m = mainEl();
    if (m) restoreMedia(m);
  }

  function drop(url) { if (!url) { paused.clear(); return; } paused.delete(url); }

  // ── 2. Media ────────────────────────────────────────────────────────
  var MAX_MUTED = profile().low ? 2 : 3;
  function releaseMedia(node) {
    var p = profile(), free = p.low || p.heap > 0.6;
    node.querySelectorAll('video').forEach(function (v) {
      try {
        v.preload = 'none';
        if (!free) return;
        var src = v.currentSrc || v.getAttribute('src');
        if (!src || v.dataset.bzSrc) return;
        v.dataset.bzSrc = src; v.dataset.bzT = String(v.currentTime || 0);
        v.removeAttribute('src'); v.load();   // liberta buffer/descodificador
      } catch (e) {}
    });
  }
  function restoreMedia(root) {
    root.querySelectorAll('video').forEach(function (v) {
      try {
        var st = vstate.get(v), playing = !!(st && st.p);
        if (v.dataset.bzSrc) {
          var t = parseFloat(v.dataset.bzT) || 0, src = v.dataset.bzSrc;
          delete v.dataset.bzSrc; delete v.dataset.bzT;
          v.addEventListener('loadedmetadata', function () {
            try { if (t > 0 && t < (v.duration || 1e9)) v.currentTime = t; } catch (e) {}
            if (!playing && !v.paused) v.pause();
          }, { once: true });
          v.src = src; v.load();
        }
        if (playing && inView(v, 0)) { var pr = v.play(); if (pr && pr.catch) pr.catch(function () {}); }
      } catch (e) {}
    });
  }

  var vio = NativeIO ? new NativeIO(function (entries) {
    entries.forEach(function (en) {
      var v = en.target;
      if (!v.isConnected) { vio.unobserve(v); return; }
      if (!en.isIntersecting || en.intersectionRatio < 0.05) {
        if (!v.paused && !v.ended) { autoPaused.add(v); v.pause(); }
      } else if (en.intersectionRatio >= 0.5 && autoPaused.has(v)) {
        autoPaused.delete(v); var pr = v.play(); if (pr && pr.catch) pr.catch(function () {});
      }
    });
  }, { threshold: [0, 0.05, 0.5] }) : null;
  var watched = new WeakSet();
  function skipVideo(v) {
    return !!(D.body && D.body.classList.contains('reels-fullscreen')) || !!v.closest('[data-bz-self],.bzv,#story-video,.story-viewer') || v.id === 'story-video';
  }
  function onPlay(e) {
    var v = e.target;
    if (!v || (v.tagName !== 'VIDEO' && v.tagName !== 'AUDIO')) return;
    if (!v.muted && v.volume > 0) {                       // só um som de cada vez
      D.querySelectorAll('video,audio').forEach(function (o) { if (o !== v && !o.paused && !o.muted) { try { o.pause(); } catch (x) {} } });
    } else if (v.tagName === 'VIDEO') {                   // limite de pré-visualizações mudas simultâneas
      var playing = [].filter.call(D.querySelectorAll('video'), function (o) { return !o.paused && o.muted && !o.ended; });
      if (playing.length > MAX_MUTED) {
        var mid = (W.innerHeight || 800) / 2;
        playing.filter(function (o) { return o !== v; }).sort(function (a, b) {
          var ra = a.getBoundingClientRect(), rb = b.getBoundingClientRect();
          return Math.abs((rb.top + rb.bottom) / 2 - mid) - Math.abs((ra.top + ra.bottom) / 2 - mid);
        }).slice(0, playing.length - MAX_MUTED).forEach(function (o) { try { o.pause(); } catch (x) {} });
      }
    }
    if (vio && v.tagName === 'VIDEO' && !watched.has(v) && !skipVideo(v) && mainEl() && mainEl().contains(v)) { watched.add(v); vio.observe(v); }
  }
  D.addEventListener('play', onPlay, true);
  // App em segundo plano: pausa o que toca; ao voltar, retoma só o que pausámos.
  D.addEventListener('visibilitychange', function () {
    var m = mainEl(); if (!m) return;
    if (D.hidden) m.querySelectorAll('video').forEach(function (v) { if (!v.paused && !v.ended && !skipVideo(v)) { autoPaused.add(v); try { v.pause(); } catch (e) {} } });
    else m.querySelectorAll('video').forEach(function (v) { if (autoPaused.has(v) && inView(v, 0)) { autoPaused.delete(v); var pr = v.play(); if (pr && pr.catch) pr.catch(function () {}); } });
  });

  // ── 3. Protecção de páginas com trabalho do utilizador ──────────────
  var INPUT_SKIP = /password|hidden|file|checkbox|radio|submit|button|image|range|color/;
  function fieldsOf(node) {
    return node.querySelectorAll('textarea,input');
  }
  function isDirty(node) {
    if (node.querySelector('[data-bz-keep]')) return true;
    var els = fieldsOf(node);
    for (var i = 0; i < els.length; i++) {
      var el = els[i], t = (el.type || '').toLowerCase();
      if (INPUT_SKIP.test(t) || el.autocomplete === 'one-time-code') continue;
      if (el.value && el.value !== el.defaultValue) return true;
    }
    return false;
  }

  // ── 4. Estado das páginas que saíram da cache viva ──────────────────
  var PS = 'bz_ps:', PS_TTL = 30 * 60 * 1000, PS_MAX = 30;
  var SENSITIVE = /^\/(login|register|forgot-password|reset-password|verify-email|checkout|wallet|premium|settings)(\.html)?(\/|\?|$)/;
  function psKey(url) { return PS + url; }
  function snapshot(url, node, y) {
    try {
      if (SENSITIVE.test(url)) return;
      var f = {}, n = 0, els = fieldsOf(node);
      for (var i = 0; i < els.length && n < 30; i++) {
        var el = els[i], t = (el.type || '').toLowerCase();
        if (!el.id || INPUT_SKIP.test(t) || el.autocomplete === 'one-time-code' || el.hasAttribute('data-bz-no-restore')) continue;
        if (el.value && el.value !== el.defaultValue && el.value.length < 4000) { f[el.id] = el.value; n++; }
      }
      var key = psKey(url);
      if (!n && !(y > 200)) { sessionStorage.removeItem(key); return; }
      sessionStorage.setItem(key, JSON.stringify({ t: Date.now(), y: Math.round(y || 0), f: f }));
      var keys = []; for (var k = 0; k < sessionStorage.length; k++) { var kk = sessionStorage.key(k); if (kk && kk.indexOf(PS) === 0) keys.push(kk); }
      if (keys.length > PS_MAX) {
        keys.map(function (kk) { try { return [kk, JSON.parse(sessionStorage.getItem(kk)).t || 0]; } catch (e) { return [kk, 0]; } })
          .sort(function (a, b) { return a[1] - b[1]; }).slice(0, keys.length - PS_MAX).forEach(function (p) { sessionStorage.removeItem(p[0]); });
      }
    } catch (e) {}
  }
  function hasListState(url) {
    try {
      for (var i = 0; i < sessionStorage.length; i++) {
        var k = sessionStorage.key(i); if (!k || k.indexOf('bz_list_') !== 0) continue;
        var st = JSON.parse(sessionStorage.getItem(k) || 'null'); if (st && st.url === url) return true;
      }
    } catch (e) {}
    return false;
  }
  // Página reconstruída (já não estava na cache viva) ao VOLTAR: repõe campos e scroll.
  function restoreFresh(url) {
    var snap; try { snap = JSON.parse(sessionStorage.getItem(psKey(url)) || 'null'); } catch (e) {}
    if (!snap || Date.now() - snap.t > PS_TTL) return;
    var tries = 0, touched = false, doneForms = false;
    var mark = function () { touched = true; };
    W.addEventListener('touchstart', mark, { once: true, passive: true }); W.addEventListener('wheel', mark, { once: true, passive: true });
    var skipScroll = !(snap.y > 200) || hasListState(url);
    (function tick() {
      if (touched || tries++ > 24) return;
      if (W.__bzPageReady !== true) return setTimeout(tick, 150);
      var m = mainEl(); if (!m) return;
      if (!doneForms) {
        doneForms = true;
        Object.keys(snap.f || {}).forEach(function (id) {
          var el = D.getElementById(id);
          if (el && m.contains(el) && !el.value) { el.value = snap.f[id]; try { el.dispatchEvent(new Event('input', { bubbles: true })); } catch (e) {} }
        });
      }
      if (skipScroll || (W.scrollY || 0) > 50) return;
      if (D.documentElement.scrollHeight >= snap.y + (W.innerHeight || 600)) {
        var de = D.documentElement, prev = de.style.scrollBehavior; de.style.scrollBehavior = 'auto'; W.scrollTo(0, snap.y); de.style.scrollBehavior = prev;
      } else setTimeout(tick, 150);
    })();
  }
  var thawedTick = false;
  D.addEventListener('bazares:sparestore', function () { thawedTick = true; setTimeout(function () { thawedTick = false; }, 0); });
  D.addEventListener('bazares:spanavigate', function (e) {
    var d = e.detail || {};
    if (thawedTick || !d.isBack || !d.url) return;
    restoreFresh(d.url);
  });

  // ── 5. Prefetch ao tocar num produto (uso único, 15 s) ──────────────
  var lastPf = 0, pfBurst = [];
  var PRODUCT_RE = /product\.html['"]?\s*,\s*\{\s*id\s*:\s*['"]([^'"\\]+)['"]/;
  var pfTimer = 0;   // adiado 90 ms e cancelado se o dedo se mexer (scroll não pede o produto à rede)
  D.addEventListener('touchmove', function () { clearTimeout(pfTimer); }, { passive: true, capture: true });
  D.addEventListener('touchstart', function (e) {
    clearTimeout(pfTimer);
    var target = e.target;
    pfTimer = setTimeout(function () {
    try {
      var t = target && target.closest ? target.closest('[onclick*="product.html"],a[href*="/product/"],a[href*="product.html"]') : null;
      if (!t) return;
      var id = null, oc = t.getAttribute('onclick'), m = oc && oc.match(PRODUCT_RE);
      if (m) id = m[1]; else { var h = t.getAttribute('href') || '', hm = h.match(/\/product\/([^/?#]+)/) || h.match(/[?&]id=([^&#]+)/); if (hm) id = decodeURIComponent(hm[1]); }
      if (!id) return;
      var now = Date.now(), p = profile();
      if (now - lastPf < 400 || p.save || p.slow || (W.navigator && navigator.onLine === false)) return;
      pfBurst = pfBurst.filter(function (x) { return now - x < 60000; }); if (pfBurst.length >= 8) return;
      lastPf = now; pfBurst.push(now);
      if (typeof api === 'undefined' || !W.Bazares || !Bazares.RequestCache || !Bazares.RequestCache.prefetch) return;
      Bazares.RequestCache.prefetch('/products/' + id, undefined, function () { return api._get('/products/' + id); }, 15000);
    } catch (err) {}
    }, 90);
  }, { passive: true, capture: true });

  // ── 6. Diagnóstico ──────────────────────────────────────────────────
  var diag = { fps: 0, long: [], cls: 0, sf: [], api: { total: 0, repeat: 0, recent: new Map() } };
  function startDiag() {
    if (diag.on) return; diag.on = true;
    try { new PerformanceObserver(function (l) { l.getEntries().forEach(function (e) { diag.long.push([Date.now(), e.duration]); }); }).observe({ type: 'longtask', buffered: true }); } catch (e) {}
    try { new PerformanceObserver(function (l) { l.getEntries().forEach(function (e) { if (!e.hadRecentInput) diag.cls += e.value; }); }).observe({ type: 'layout-shift', buffered: true }); } catch (e) {}
    var nf = W.fetch;
    if (nf) W.fetch = function (input, init) {
      try {
        var u = typeof input === 'string' ? input : (input && input.url) || '', method = ((init && init.method) || (input && input.method) || 'GET').toUpperCase();
        if (/\/api\//.test(u)) {
          var k = method + ' ' + u.replace(/^https?:\/\/[^/]+/, ''), now = Date.now(), last = diag.api.recent.get(k);
          diag.api.total++; if (method === 'GET' && last && now - last < 3000) diag.api.repeat++;
          diag.api.recent.set(k, now); if (diag.api.recent.size > 200) diag.api.recent.delete(diag.api.recent.keys().next().value);
        }
      } catch (e) {}
      return nf.apply(this, arguments);
    };
    var last = performance.now(), frames = 0, prevT = last, lastScroll = -1e9;
    D.addEventListener('scroll', function () { lastScroll = performance.now(); }, { capture: true, passive: true });
    (function loop(t) {
      frames++;
      var dt = t - prevT; prevT = t;
      // Ronda 200 — só conta frames enquanto há scroll (<100 ms desde o último evento); ignora pausas/fundo
      if (dt > 0 && dt < 500 && t - lastScroll < 100) { diag.sf.push(dt); if (diag.sf.length > 600) diag.sf.shift(); }
      if (t - last >= 1000) { diag.fps = Math.round(frames * 1000 / (t - last)); frames = 0; last = t; }
      requestAnimationFrame(loop);
    })(last);
  }
  function stats() {
    var now = Date.now(), pm = W.performance && performance.memory, r = W.BazaresRouter && BazaresRouter.stats ? BazaresRouter.stats() : { cached: 0 };
    diag.long = diag.long.filter(function (x) { return now - x[0] < 60000; });
    var sfa = diag.sf.slice().sort(function (x, y) { return x - y; }), n = sfa.length, sum = 0, over = 0;
    for (var i = 0; i < n; i++) { sum += sfa[i]; if (sfa[i] > 16.9) over++; }
    var scrollFrames = n ? { n: n, avg: Math.round(sum / n * 10) / 10, p95: Math.round(sfa[Math.min(n - 1, Math.floor(n * 0.95))] * 10) / 10, worst: Math.round(sfa[n - 1]), over17: Math.round(over / n * 100) } : null;
    return {
      scrollFrames: scrollFrames,
      fps: diag.fps, longTasks60s: diag.long.length, longTaskMaxMs: Math.round(diag.long.reduce(function (a, x) { return Math.max(a, x[1]); }, 0)),
      cls: Math.round(diag.cls * 1000) / 1000, heapMB: pm ? Math.round(pm.usedJSHeapSize / 1048576) : null,
      domNodes: D.getElementsByTagName('*').length, cachedPages: r.cached, pausedBuckets: paused.size,
      revived: { io: revived.io.size, iv: revived.iv.size, ls: revived.ls.size }, liveIntervals: ivLive.size, trackedListeners: lsLive.length,
      videosPlaying: [].filter.call(D.querySelectorAll('video'), function (v) { return !v.paused; }).length,
      apiTotal: diag.api.total, apiRepeats: diag.api.repeat, cacheLimit: cacheLimit(), device: profile()
    };
  }
  // Painel de medição de scroll (FPS/frames) retirado a pedido (ronda 202). Limpa só os restos guardados
  // no telemóvel para não ficarem interruptores de teste a desligar sombras/blur/animações.
  try { localStorage.removeItem('bz_perf'); localStorage.removeItem('bz_perf_tog'); } catch (e) {}

  D.addEventListener('bz:spa-leave', onLeave);
  D.addEventListener('bz:page-freeze', onFreeze);
  D.addEventListener('bz:page-thaw', onThaw);

  W.PageLife = { cacheLimit: cacheLimit, protect: isDirty, drop: drop, profile: profile, stats: stats, startDiag: startDiag };
})();
