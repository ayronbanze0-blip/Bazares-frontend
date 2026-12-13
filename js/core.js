/* ============================================================
   SOKOFY — Core (gestores centrais)
   ------------------------------------------------------------
   Isto NÃO substitui o que já existe (Session, initPage, go(),
   toast(), o esquema de overlays/popstate) — liga-se a isso.
   Cobre só o que faltava centralizar:

     Bazares.Error       — captura erros globais, evita spam de
                            toasts repetidos, manda ao Sentry se
                            estiver activo.
     Bazares.Loading     — contador global de "há pedidos em
                            curso" (refcounted), para uma barra
                            de progresso no topo funcionar sem
                            cada página ter de gerir isso à mão.
     Bazares.RequestCache— cache curta (TTL) + deduplicação de
                            GETs idênticos em voo ao mesmo tempo.
     Bazares.Recovery    — guarda a última acção que falhou por
                            erro de rede, para um botão "Tentar
                            novamente" a poder repetir sem o
                            utilizador ter de repetir os passos.

   Carregar DEPOIS de api.js e ANTES de app.js.
============================================================ */
'use strict';

window.Bazares = window.Bazares || {};
Bazares.Utils = Bazares.Utils || {};

// ── ERROR MANAGER ───────────────────────────────────────────
// Um único ponto a apanhar erros não tratados (JS a rebentar,
// promises rejeitadas sem .catch) em qualquer página, em vez de
// cada página ter (ou não ter) o seu próprio try/catch solto.
// Evita mostrar o mesmo erro em toast repetidamente num curto
// espaço de tempo (ex.: um erro dentro de um loop de render).
Bazares.Error = (() => {
  let lastMsgAt = 0;
  let lastMsg = '';

  function report(err, context) {
    const message = err instanceof Error ? err.message : String(err?.message || err || 'Erro desconhecido');
    try {
      if (window.Sentry?.captureException) {
        window.Sentry.captureException(err instanceof Error ? err : new Error(message), {
          extra: { context: context || 'unknown' }
        });
      }
    } catch {}
    // Complementa o Sentry: um registo próprio, consultável em
    // GET /api/analytics/summary — dá para ver "esta página está a
    // gerar erros" sem precisar de abrir o dashboard do Sentry.
    try {
      Bazares.Analytics?.track('client_error', {
        message: (message || '').slice(0, 300),
        context: context || 'unknown',
        stack: (err?.stack || '').slice(0, 500)
      });
    } catch {}
  }

  function userFacingMessage(err) {
    // Erros já "de negócio" (vindos da api, com .message legível em
    // português) mostram-se tal como estão; erros de programação
    // (TypeError, etc.) não devem aparecer crus ao utilizador.
    if (err && typeof err.message === 'string' && err.ok === false) return err.message;
    return 'Algo correu mal. Já estamos a par — tente novamente.';
  }

  function notify(err, context) {
    const msg = userFacingMessage(err);
    const now = Date.now();
    if (msg === lastMsg && (now - lastMsgAt) < 4000) return; // já mostrado agora mesmo — não repetir
    lastMsg = msg; lastMsgAt = now;
    if (typeof toast === 'function') toast(msg, 'err');
    report(err, context);
  }

  window.addEventListener('error', (ev) => {
    // Erros de <img>/<script> a falhar a carregar disparam 'error' mas
    // não são bugs de JS — ignora-os aqui (têm o seu próprio fallback).
    if (ev.target && ev.target !== window) return;
    report(ev.error || ev.message, 'window.onerror');
  });
  window.addEventListener('unhandledrejection', (ev) => {
    report(ev.reason, 'unhandledrejection');
  });

  // Liga o utilizador autenticado ao Sentry (login/logout/bootstrap —
  // ver Bazares.State em runtime.js) — sem isto, cada erro aparece no
  // Sentry como "utilizador desconhecido" e não dá para saber quantas
  // PESSOAS diferentes estão a ser afectadas pelo mesmo problema, só
  // quantas VEZES aconteceu.
  document.addEventListener('bazares:state:user', (ev) => {
    try {
      const user = ev.detail?.value;
      if (user?.id) window.Sentry?.setUser?.({ id: user.id, username: user.name || undefined });
      else window.Sentry?.setUser?.(null);
    } catch {}
  });

  return { notify, report };
})();

// ── CONNECTIVITY MANAGER ────────────────────────────────────
// Os eventos 'online'/'offline' do browser só reflectem a interface
// de rede (Wi-Fi/dados ligados ou não) — NÃO se há internet a sério.
// Em mobile é comum ficar "ligado" a uma rede sem internet (dados
// desligados mas Wi-Fi de casa sem router activo, etc.) sem o browser
// alguma vez disparar 'offline'. Por isso, a única forma fiável é
// tentar mesmo um pedido leve ao backend (/health) e ver se responde.
// Corre uma verificação periódica só quando a página está visível
// (poupa bateria/dados) e mais vezes seguidas quando já está offline
// (para detectar a recuperação depressa).
Bazares.Connectivity = (() => {
  let isOnline = true;
  let timer = null;
  const listeners = new Set();

  function setState(next) {
    if (next === isOnline) return;
    isOnline = next;
    if (window.Bazares?.State) Bazares.State.set('online', isOnline);
    listeners.forEach(fn => { try { fn(isOnline); } catch {} });
    if (typeof toast === 'function') {
      if (!isOnline) toast('Sem ligação à internet. A aplicação vai voltar a funcionar assim que a rede regressar.', 'warn', 6000);
      else toast('Ligação à internet recuperada.', 'ok', 2500);
    }
    schedule(); // muda o ritmo de verificação consoante o novo estado
  }

  async function checkNow() {
    if (document.visibilityState === 'hidden') return isOnline;
    try {
      const controller = new AbortController();
      const t = setTimeout(() => controller.abort(), 5000);
      const res = await fetch((typeof API_BASE !== 'undefined' ? API_BASE : '') + '/health', {
        method: 'GET', cache: 'no-store', signal: controller.signal
      });
      clearTimeout(t);
      setState(res.ok);
    } catch {
      setState(false);
    }
    return isOnline;
  }

  function schedule() {
    clearTimeout(timer);
    // offline: verifica de 8 em 8s (quer detectar a recuperação depressa);
    // online: só de 45 em 45s (é só uma rede de segurança de fundo).
    timer = setTimeout(checkNow, isOnline ? 45000 : 8000);
  }

  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') checkNow(); });
  schedule();
  checkNow();

  return { checkNow, isOnline: () => isOnline, onChange: (fn) => listeners.add(fn) };
})();

// ── LOADING MANAGER ─────────────────────────────────────────
// Contador global (refcounted): várias chamadas em simultâneo não
// fazem a barra "acabar" antes de tempo — só desaparece quando a
// última pendente terminar. Dispara um evento; quem quiser mostrar
// uma barra de progresso no topo só precisa de ouvir 'bazares:loading'.
Bazares.Loading = (() => {
  let count = 0;
  function emit() {
    document.dispatchEvent(new CustomEvent('bazares:loading', { detail: { active: count > 0, count } }));
  }
  function start() { count++; emit(); }
  function stop() { count = Math.max(0, count - 1); emit(); }
  function isActive() { return count > 0; }
  // Contador só das navegações entre páginas — é este que acende a barra do topo (ver initLoadingBar).
  let navCount = 0;
  const nav = {
    start() { navCount++; document.dispatchEvent(new CustomEvent('bazares:navloading', { detail: { active: true } })); },
    stop() { navCount = Math.max(0, navCount - 1); if (navCount === 0) document.dispatchEvent(new CustomEvent('bazares:navloading', { detail: { active: false } })); }
  };
  return { start, stop, isActive, nav };
})();

// ── AVISO DE DEMORA — em vez de deixar a página parada sem dizer nada ──
// Quando um pedido ao servidor demora (rede fraca, servidor a acordar, repetições automáticas), mostra um
// aviso discreto e honesto: "a demorar mais que o normal", depois "servidor lento", e a tentativa em curso.
// Só conta pedidos em primeiro plano (não analytics/presença/etc.) nem uploads grandes (esses têm progresso próprio).
Bazares.NetSlow = (() => {
  const live = new Map(); // id -> { t0, attempt, of }
  let seq = 0, tick = null, el = null;
  const BG = /(analytics|presence|typing|heartbeat|push|health|track|ping|unread|badge|seen|read-receipt|sync)/i;
  function ensure() {
    if (el) return el;
    el = document.createElement('div');
    el.id = 'bz-slow';
    el.setAttribute('role', 'status'); el.setAttribute('aria-live', 'polite');
    el.style.cssText = 'position:fixed;left:50%;top:calc(env(safe-area-inset-top,0px) + 62px);transform:translateX(-50%) translateY(-12px);width:max-content;' +
      'max-width:calc(100vw - 28px);box-sizing:border-box;padding:9px 14px;border-radius:14px;display:flex;align-items:center;gap:9px;' +
      'background:var(--surf,#fff);color:var(--text,#111);border:1px solid var(--brd,#e5e7eb);box-shadow:0 6px 22px rgba(0,0,0,.14);' +
      'font-size:13px;font-weight:500;line-height:1.35;font-family:inherit;z-index:99998;opacity:0;pointer-events:none;transition:opacity .25s ease,transform .25s ease';
    el.innerHTML = '<span class="spinner spinner-dark" style="width:14px;height:14px;flex:none"></span><span id="bz-slow-txt"></span>';
    document.body.appendChild(el);
    return el;
  }
  function msg(age, r) {
    const tent = r && r.attempt > 1 ? ` (tentativa ${r.attempt} de ${r.of})` : '';
    if (age >= 30) return 'Ainda sem resposta. Verifique a ligação à internet — continuamos a tentar' + tent + '.';
    if (age >= 15) return 'O servidor está lento ou a acordar. Continuamos a tentar' + tent + ' — pode demorar um pouco mais.';
    return 'A demorar mais que o normal… a aguardar o servidor' + tent + '.';
  }
  function render() {
    if (!live.size) { hide(); return; }
    let oldest = null;
    live.forEach((r) => { if (!oldest || r.t0 < oldest.t0) oldest = r; });
    const age = (Date.now() - oldest.t0) / 1000;
    if (age < 6) { hide(); return; }
    const b = ensure();
    b.querySelector('#bz-slow-txt').textContent = msg(age, oldest);
    b.style.opacity = '1'; b.style.transform = 'translateX(-50%) translateY(0)';
  }
  function hide() {
    if (!el) return;
    el.style.opacity = '0'; el.style.transform = 'translateX(-50%) translateY(-12px)';
  }
  function begin(path, opts) {
    if (!document.body || BG.test(String(path || '')) || (opts && opts.upload)) return 0;
    const id = ++seq;
    live.set(id, { t0: Date.now(), attempt: 1, of: 1 });
    if (!tick) tick = setInterval(render, 1000);
    return id;
  }
  function retry(id, attempt, of) { const r = live.get(id); if (r) { r.attempt = attempt; r.of = of; render(); } }
  function end(id) {
    if (!id) return;
    live.delete(id);
    if (!live.size) { if (tick) { clearInterval(tick); tick = null; } hide(); } else render();
  }
  document.addEventListener('bz:spa-leave', () => { live.clear(); if (tick) { clearInterval(tick); tick = null; } hide(); });
  return { begin, retry, end };
})();

// ── PAGE TIMEOUT — timers de página cancelados automaticamente ao sair ──
// Ronda "revisão final" — bug #4 do relatório: um `setTimeout(() =>
// location.reload(), 700)` (ou `go(...)`) criado por uma página (ex.:
// depois de guardar o perfil em profile.html) fica preso no closure
// dessa execução SPA. Sair da página antes do timer disparar — via
// navegação SPA para outra página, OU pelo botão físico de voltar do
// Android — NÃO o cancela sozinho, porque nada no router sabia até
// agora que esse timer existia. Cenário real: guardar o perfil → cria o
// timer de 700ms → utilizador toca em "Home" antes disso → 700ms depois
// a Home recarrega-se sozinha, sem qualquer acção do utilizador para
// justificar. Encontrado o mesmo padrão em profile.html, my-bazar.html,
// verify-email.html, checkout.html, register.html, forgot-password.html,
// settings.html e bazar.html.
// Bazares.pageTimeout.set(fn, ms) é um substituto directo de setTimeout
// que se regista aqui e é cancelado automaticamente no lifecycle
// 'bz:spa-leave' (disparado pelo router em toda a saída de página, SPA
// ou por botão físico) — usar em qualquer timer cujo efeito só faz
// sentido se o utilizador ainda estiver na mesma página quando disparar.
Bazares.pageTimeout = (() => {
  const active = new Set();
  document.addEventListener('bz:spa-leave', () => {
    active.forEach((id) => clearTimeout(id));
    active.clear();
  });
  function set(fn, ms) {
    const id = setTimeout(() => { active.delete(id); fn(); }, ms);
    active.add(id);
    return id;
  }
  function clear(id) { active.delete(id); clearTimeout(id); }
  return { set, clear };
})();

// Barra fina no topo do ecrã, sem cada página ter de a desenhar —
// aparece sempre que há pelo menos um pedido de rede em curso.
(function initLoadingBar() {
  // Como o Facebook: a barra só aparece em NAVEGAÇÕES entre páginas (não em cada pedido à API),
  // só se a navegação demorar mais de ~180 ms (navegações rápidas não mostram nada), avança
  // devagar até ~85% e completa quando a página chega.
  let bar, delayTimer = null, trickle = null, hideTimer = null, shown = false;
  function ensureBar() {
    if (bar) return bar;
    bar = document.createElement('div');
    bar.id = 'bz-loading-bar';
    bar.style.cssText = 'position:fixed;top:0;left:0;height:3px;width:0;background:var(--g-green,#16A34A);z-index:99999;transition:width .35s ease,opacity .3s ease;opacity:0;pointer-events:none';
    document.body.appendChild(bar);
    return bar;
  }
  function begin() {
    if (hideTimer) { clearTimeout(hideTimer); hideTimer = null; }
    if (delayTimer || shown) return;
    delayTimer = setTimeout(() => {
      delayTimer = null; shown = true;
      const b = ensureBar();
      b.style.transition = 'none'; b.style.width = '0'; b.style.opacity = '1';
      void b.offsetWidth; b.style.transition = 'width .35s ease,opacity .3s ease';
      b.style.width = '25%';
      trickle = setInterval(() => {
        const w = parseFloat(b.style.width) || 0;
        if (w < 85) b.style.width = (w + (85 - w) * 0.18) + '%';
      }, 300);
    }, 180);
  }
  function end() {
    if (delayTimer) { clearTimeout(delayTimer); delayTimer = null; }   // acabou depressa: nunca chegou a aparecer
    if (!shown) return;
    if (trickle) { clearInterval(trickle); trickle = null; }
    const b = ensureBar();
    b.style.width = '100%';
    hideTimer = setTimeout(() => { b.style.opacity = '0'; shown = false; hideTimer = null; setTimeout(() => { if (!shown) b.style.width = '0'; }, 320); }, 250);
  }
  document.addEventListener('bazares:navloading', (ev) => { if (ev.detail.active) begin(); else end(); });
})();

// memoize: guarda o resultado de uma função pura por argumento — só
// vale a pena para funções chamadas muitas vezes com os MESMOS
// argumentos repetidos (ex.: formatar o mesmo preço em dezenas de
// cartões do feed) e cujo resultado nunca muda para o mesmo input.
// NUNCA usar em funções que dependem de algo além dos argumentos
// (Date.now(), Math.random(), estado externo) — ficaria "presa" no
// primeiro resultado calculado. `maxSize` evita crescer sem limite:
// ao chegar ao topo, limpa tudo de uma vez (mais simples que um LRU
// real, e suficiente aqui — o padrão de chamadas repete muito pouco
// depois de "aquecer" a cache num ecrã).
Bazares.Utils.memoize = function memoize(fn, { maxSize = 500 } = {}) {
  const cache = new Map();
  const memoized = function (...args) {
    const key = args.length === 1 ? String(args[0]) : JSON.stringify(args);
    if (cache.has(key)) return cache.get(key);
    if (cache.size >= maxSize) cache.clear();
    const result = fn.apply(this, args);
    cache.set(key, result);
    return result;
  };
  memoized.clear = () => cache.clear();
  return memoized;
};

// loadScriptOnce: injecta um <script src> só quando é mesmo preciso
// (ex.: maps.js/MapLibre só ao clicar em "ordenar por distância", em
// vez de em todas as visitas a products.html) — devolve sempre a
// MESMA promise para o mesmo src, por isso é seguro chamar várias
// vezes seguidas (ex.: cliques repetidos) sem duplicar o <script>.
Bazares.Utils.loadScriptOnce = (function () {
  const inflight = new Map();
  return function loadScriptOnce(src) {
    if (inflight.has(src)) return inflight.get(src);
    const p = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = src;
      s.onload = () => resolve();
      s.onerror = () => { inflight.delete(src); reject(new Error('falha ao carregar ' + src)); };
      document.head.appendChild(s);
    });
    inflight.set(src, p);
    return p;
  };
})();


// Dois pedidos GET idênticos disparados quase ao mesmo tempo (ex.:
// dois componentes da mesma página a pedir os mesmos dados) partilham
// uma única chamada de rede em vez de duas. Cache curta opcional por
// cima disso, para dados que não mudam a cada segundo (ex.: categorias).
Bazares.RequestCache = (() => {
  const inFlight = new Map();   // key -> Promise
  const cache = new Map();      // key -> { data, expiresAt }

  function key(method, path, params) {
    return method + ' ' + path + (params ? '?' + new URLSearchParams(params).toString() : '');
  }

  // Ronda 162 — "pré-aquecimento" de USO ÚNICO: um prefetch (ex.: toque num produto) guarda a
  // resposta no máximo `ttl` ms e o PRIMEIRO pedido igual consome-a e apaga-a. Nunca serve dados
  // velhos duas vezes (preço/stock são críticos) — só poupa a volta de rede à abertura.
  const warm = new Map();       // key -> { p: Promise, exp }
  function prefetch(path, params, fetcher, ttlMs = 15000) {
    const k = key('GET', path, params);
    const w = warm.get(k);
    if (w && w.exp > Date.now()) return;
    if (inFlight.has(k) || (cache.get(k) && cache.get(k).expiresAt > Date.now())) return;
    const p = fetcher();
    warm.set(k, { p, exp: Date.now() + ttlMs });
    if (warm.size > 12) warm.delete(warm.keys().next().value);
    p.catch(() => { if (warm.get(k) && warm.get(k).p === p) warm.delete(k); });
  }

  // ttlMs = 0 desliga a cache (só faz a deduplicação de pedidos em voo)
  async function dedupedGet(path, params, fetcher, ttlMs = 0) {
    const k = key('GET', path, params);
    const hit = cache.get(k);
    if (hit && hit.expiresAt > Date.now()) return hit.data;
    const w = warm.get(k);
    if (w) { warm.delete(k); if (w.exp > Date.now()) return w.p; }

    if (inFlight.has(k)) return inFlight.get(k);

    const p = fetcher().then((data) => {
      inFlight.delete(k);
      if (ttlMs > 0) cache.set(k, { data, expiresAt: Date.now() + ttlMs });
      return data;
    }).catch((err) => { inFlight.delete(k); throw err; });

    inFlight.set(k, p);
    return p;
  }

  function invalidate(pathPrefix) {
    for (const k of cache.keys()) if (!pathPrefix || k.includes(pathPrefix)) cache.delete(k);
    for (const k of warm.keys()) if (!pathPrefix || k.includes(pathPrefix)) warm.delete(k);
  }

  return { dedupedGet, invalidate, prefetch };
})();

// ── RECOVERY MANAGER ────────────────────────────────────────
// Guarda a última acção que falhou por erro de REDE (não erro de
// validação — não faz sentido "tentar de novo" um pedido inválido
// sem o utilizador mudar algo). Mostra um toast com botão "Tentar
// novamente" que repete exactamente a mesma chamada.
Bazares.Recovery = (() => {
  let lastAction = null; // { fn, label }

  async function attempt(fn, label = 'a acção') {
    try {
      const res = await fn();
      lastAction = null;
      return res;
    } catch (err) {
      if (err?.networkError) {
        lastAction = { fn, label };
        showRetryToast(label);
      }
      throw err;
    }
  }

  function showRetryToast(label) {
    let root = document.getElementById('toast-root');
    if (!root) { root = document.createElement('div'); root.id = 'toast-root'; document.body.appendChild(root); }
    const el = document.createElement('div');
    el.className = 'toast t-warn toast-el';
    el.innerHTML = `<span class="t-msg">Não foi possível ${esc(label)}.</span>
      <button type="button" style="margin-left:8px;font-weight:700;text-decoration:underline;background:none;border:none;color:inherit" id="bz-retry-btn">Tentar novamente</button>`;
    root.appendChild(el);
    const btn = el.querySelector('#bz-retry-btn');
    btn.onclick = async () => {
      el.remove();
      if (lastAction) await attempt(lastAction.fn, lastAction.label);
    };
    setTimeout(() => el.remove(), 8000);
  }

  return { attempt };
})();

// ── BREADCRUMBS ─────────────────────────────────────────────
// Equivalente MPA de breadcrumbs de SPA: cada página conhece o seu
// "pai" lógico na árvore do site (não a página anterior no histórico
// do browser, que pode ser qualquer coisa). Zero-touch — não precisa
// de tocar em nenhum dos ficheiros .html: injecta-se sozinha dentro
// de #main assim que initPage() corre.
//
// Páginas que mostram uma entidade concreta (produto, loja,
// categoria, encomenda, anúncio) arrancam com uma etiqueta genérica
// ("Produto") e podem, opcionalmente, chamar
// Bazares.Breadcrumbs.setLast('Nome real') assim que os dados
// chegarem da API, para trocar só o último item pelo nome real —
// isto é opcional, sem isso a breadcrumb funciona à mesma.
//
// Carregar DEPOIS de api.js e ANTES de app.js (usa esc()/go(), que
// só existem em runtime — são chamados só dentro de render(), nunca
// no carregamento do próprio ficheiro).
Bazares.Breadcrumbs = (() => {
  // Páginas "raiz" — mesmas do topbar (TB_ROOT_PAGES em app.js) mais
  // o fluxo de autenticação e o visualizador de stories (imersivo,
  // não é uma página de navegação normal).
  const HIDDEN = new Set([
    'index.html', 'home.html', 'explorar.html', 'chat.html', 'pessoa.html',
    'login.html', 'register.html', 'forgot-password.html', 'verify-email.html',
    'historia.html'
  ]);

  const TREE = {
    'products.html':          { label: 'Produtos',                parent: 'home.html' },
    'product.html':           { label: 'Produto',                 parent: 'products.html' },
    'category.html':          { label: 'Categoria',                parent: 'products.html' },
    'bazars.html':            { label: 'Lojas',                    parent: 'home.html' },
    'bazar.html':              { label: 'Loja',                     parent: 'bazars.html' },
    'cart.html':               { label: 'Carrinho',                 parent: 'home.html' },
    'checkout.html':           { label: 'Finalizar compra',         parent: 'cart.html' },
    'my-orders.html':          { label: 'Minhas encomendas',        parent: 'pessoa.html' },
    'order-detail.html':       { label: 'Encomenda',                parent: 'my-orders.html' },
    'wallet.html':             { label: 'Carteira',                 parent: 'pessoa.html' },
    'wallet-history.html':     { label: 'Histórico',                parent: 'wallet.html' },
    'favorites.html':          { label: 'Favoritos',                parent: 'pessoa.html' },
    'notifications.html':      { label: 'Notificações',             parent: 'home.html' },
    'settings.html':           { label: 'Definições',               parent: 'pessoa.html' },
    'dashboard.html':          { label: 'Painel',                   parent: 'home.html' },
    'my-products.html':        { label: 'Meus produtos',            parent: 'dashboard.html' },
    'novoproduto.html':        { label: 'Novo produto',             parent: 'my-products.html' },
    'my-bazar.html':           { label: 'Minha loja',               parent: 'dashboard.html' },
    'finance.html':            { label: 'Finanças',                 parent: 'dashboard.html' },
    'premium.html':            { label: 'Premium',                  parent: 'pessoa.html' },
    'referrals.html':          { label: 'Indicações',               parent: 'pessoa.html' },
    'ranking.html':            { label: 'Ranking',                  parent: 'home.html' },
    'reels.html':              { label: 'Reels',                    parent: 'home.html' },
    'newreels.html':           { label: 'Nova reel',                parent: 'reels.html' },
    'meufeed.html':            { label: 'Meu feed',                 parent: 'pessoa.html' },
    'anuncios.html':           { label: 'Anúncios',                 parent: 'home.html' },
    'anuncio.html':            { label: 'Anúncio',                  parent: 'anuncios.html' },
    'search.html':             { label: 'Pesquisa',                 parent: 'home.html' },
    'support.html':            { label: 'Suporte',                  parent: 'pessoa.html' },
    'seller-guidelines.html':  { label: 'Regras para vender',   parent: 'support.html' },
    'terms.html':              { label: 'Termos de uso',            parent: 'support.html' },
    'privacy.html':            { label: 'Privacidade',              parent: 'support.html' },
    'refund-policy.html':      { label: 'Política de reembolso',    parent: 'support.html' },
    'admin.html':              { label: 'Admin',                    parent: 'home.html' },
    'admin-orders.html':       { label: 'Encomendas',               parent: 'admin.html' },
    'admin-products.html':     { label: 'Produtos',                 parent: 'admin.html' },
    'admin-premium.html':      { label: 'Premium',                  parent: 'admin.html' },
    'admin-logs.html':         { label: 'Logs',                     parent: 'admin.html' },
    'admin-finance.html':      { label: 'Finanças',                 parent: 'admin.html' },
    'admin-wallet.html':       { label: 'Carteira',                 parent: 'admin.html' },
    'admin-broadcast.html':    { label: 'Broadcast',                parent: 'admin.html' },
    'admin-denuncias.html':    { label: 'Denúncias',                parent: 'admin.html' },
    'admin-reports.html':      { label: 'Relatórios',               parent: 'admin.html' },
    'admin-users.html':        { label: 'Utilizadores',             parent: 'admin.html' }
  };

  const HOME_LABEL = 'Início';
  let lastOverride = null; // { label } — só preenchido se a página chamar setLast()

  function currentPage() {
    return location.pathname.split('/').pop() || 'index.html';
  }

  function buildTrail(page) {
    const trail = [];
    let node = page;
    let guard = 0; // protecção contra ciclo mal configurado na TREE
    while (node && TREE[node] && guard++ < 12) {
      trail.unshift({ label: TREE[node].label, href: node });
      node = TREE[node].parent;
    }
    if (trail.length && trail[0].href !== 'home.html') {
      trail.unshift({ label: HOME_LABEL, href: 'home.html' });
    }
    return trail;
  }

  function render() {
    const page = currentPage();
    const main = document.getElementById('main');
    let nav = document.getElementById('bz-crumbs');
    if (!main) return;

    if (HIDDEN.has(page) || !TREE[page]) {
      if (nav) nav.remove();
      lastOverride = null;
      return;
    }

    const trail = buildTrail(page);
    if (trail.length < 2) { if (nav) nav.remove(); return; }

    const lastIdx = trail.length - 1;
    const html = trail.map((c, i) => {
      const isLast = i === lastIdx;
      const label = esc(isLast && lastOverride ? lastOverride.label : c.label);
      if (isLast) return `<span class="bz-crumb-current" aria-current="page">${label}</span>`;
      return `<a class="bz-crumb-link" href="${c.href}" onclick="return _bzCrumbNav(event,'${c.href}')">${label}</a>`;
    }).join('<span class="bz-crumb-sep" aria-hidden="true">/</span>');

    if (!nav) {
      nav = document.createElement('nav');
      nav.id = 'bz-crumbs';
      nav.className = 'bz-crumbs';
      nav.setAttribute('aria-label', 'Localização');
      main.insertBefore(nav, main.firstChild);
    }
    nav.innerHTML = html;
  }

  // Chamado opcionalmente por páginas de entidade (produto, loja,
  // categoria, encomenda, anúncio) assim que o nome real chega da
  // API, para trocar a etiqueta genérica pelo nome real.
  function setLast(label) {
    lastOverride = label ? { label } : null;
    render();
  }

  return { render, setLast, currentPage };
})();

// Breadcrumb usa go() (definido em app.js) em vez de deixar o <a>
// navegar normalmente, para manter a mesma lógica central de
// navegação (transição suave, etc.) que o resto da app usa.
function _bzCrumbNav(ev, page) {
  ev.preventDefault();
  go(page);
  return false;
}

// ── DEBOUNCE / THROTTLE ─────────────────────────────────────
// Utilitário genérico único — antes disto cada ficheiro (app.js,
// maps.js, mentions.js) reimplementava o seu próprio
// clearTimeout/setTimeout à mão, cada um com um comportamento
// ligeiramente diferente. Agora é uma só implementação testada,
// usada em qualquer sítio que precise de atrasar chamadas (busca
// em tempo real, scroll, resize, etc.).

// debounce: só corre depois de `wait` ms sem nova chamada — ideal
// para "espera que a pessoa pare de escrever" (busca, autocomplete).
// options.immediate: corre logo na primeira chamada, e só volta a
// poder correr depois de `wait` ms de silêncio (útil para botões).
Bazares.Utils.debounce = function debounce(fn, wait = 300, options = {}) {
  let timer = null;
  const debounced = function (...args) {
    const callNow = options.immediate && !timer;
    clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      if (!options.immediate) fn.apply(this, args);
    }, wait);
    if (callNow) fn.apply(this, args);
  };
  debounced.cancel = () => { clearTimeout(timer); timer = null; };
  return debounced;
};

// throttle: corre no máximo uma vez a cada `wait` ms, mesmo com
// chamadas contínuas — ideal para scroll/resize/drag, onde
// debounce deixaria a UI "presa" à espera do fim do gesto.
// Garante sempre uma chamada final (trailing) com os últimos args.
Bazares.Utils.throttle = function throttle(fn, wait = 200) {
  let last = 0;
  let timer = null;
  let lastArgs = null;
  const throttled = function (...args) {
    const now = Date.now();
    const remaining = wait - (now - last);
    lastArgs = args;
    if (remaining <= 0) {
      clearTimeout(timer); timer = null;
      last = now;
      fn.apply(this, args);
    } else if (!timer) {
      timer = setTimeout(() => {
        last = Date.now();
        timer = null;
        fn.apply(this, lastArgs);
      }, remaining);
    }
  };
  throttled.cancel = () => { clearTimeout(timer); timer = null; };
  return throttled;
};

// ── UNDO MANAGER ────────────────────────────────────────────
// Padrão "eliminar já, mas dá para desfazer" (como o Gmail): a UI
// remove o item imediatamente (sensação instantânea), e só ao fim
// de `timeout` ms é que o pedido de eliminação real é enviado ao
// servidor. Se a pessoa clicar "Desfazer" antes disso, o pedido ao
// servidor NUNCA chega a sair — mais seguro e mais rápido do que um
// modal de confirmação a bloquear o fluxo.
//
// Uso típico:
//   const row = document.getElementById('item-123');
//   row.style.display = 'none';               // 1. esconde já
//   Bazares.Undo.perform({
//     message: 'Produto eliminado.',
//     onUndo:   () => { row.style.display = ''; },      // desfez — mostra outra vez
//     onCommit: async () => { await api.delete('/products/123'); } // confirmou (silêncio) — apaga a sério
//   });
Bazares.Undo = (() => {
  // Pendentes: se a pessoa fecha a app ou a manda para segundo plano dentro dos 5 s, o timer pode nunca correr
  // e o item "apagado" ressuscitava no servidor. Nesse caso confirma-se já (Desfazer deixa de ser possível).
  const pending = new Set();
  function flushPending() { Array.from(pending).forEach(fn => fn()); }
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flushPending(); });
  window.addEventListener('pagehide', flushPending);

  function perform({ message, onUndo, onCommit, timeout = 5000 }) {
    let settled = false;
    const run = async () => {
      if (settled) return;
      settled = true;
      pending.delete(run);
      try { await onCommit?.(); }
      catch (e) {
        // Falhou a apagar a sério — repõe a UI e avisa, para não ficar
        // "meio apagado" (escondido no ecrã mas ainda vivo no servidor).
        onUndo?.();
        toast(typeof apiErrorMessage === 'function' ? apiErrorMessage(e) : 'Não foi possível concluir a acção.', 'err');
      }
    };
    pending.add(run);
    const timer = setTimeout(run, timeout);

    showToast(message, () => {
      if (settled) return;
      settled = true;
      pending.delete(run);
      clearTimeout(timer);
      onUndo?.();
    }, timeout);
  }

  function showToast(message, onClickUndo, timeout) {
    let root = document.getElementById('toast-root');
    if (!root) { root = document.createElement('div'); root.id = 'toast-root'; document.body.appendChild(root); }
    const el = document.createElement('div');
    el.className = 'toast t-info toast-el bz-undo-toast';
    el.innerHTML = `<span class="t-msg">${esc(message)}</span>
      <button type="button" class="bz-undo-btn">Desfazer</button>`;
    root.appendChild(el);
    let clicked = false;
    el.querySelector('.bz-undo-btn').onclick = () => {
      if (clicked) return;
      clicked = true;
      el.remove();
      onClickUndo();
    };
    setTimeout(() => { if (!clicked) el.remove(); }, timeout + 300);
  }

  return { perform };
})();

// ── EDIT HISTORY (Undo/Redo genérico) ───────────────────────
// Diferente do Bazares.Undo acima (que é "eliminei já, mas ainda dá
// para cancelar antes de confirmar no servidor" — um caso muito
// específico, sem Redo com sentido: depois de confirmado no
// servidor não há nada para desfazer). Isto é o padrão clássico de
// editor: uma pilha de snapshots do estado, para voltar atrás/à
// frente livremente enquanto se edita ALGO LOCAL (ainda não
// enviado) — ex.: o editor de fotos (rotação/enquadramento/filtro/
// ajustes).
//
// Uso típico:
//   const hist = Bazares.EditHistory.create(
//     () => ({...st}),           // getState — devolve uma cópia do estado actual
//     (s) => { Object.assign(st, s); redraw(); } // setState — aplica um snapshot
//   );
//   hist.push();       // chamar depois de CADA mudança confirmada (ex.: soltar o slider)
//   hist.undo();        // volta ao snapshot anterior
//   hist.redo();        // avança outra vez, se tiver havido undo()
//   hist.canUndo() / hist.canRedo()  // para activar/desactivar os botões ↶ ↷
Bazares.EditHistory = (() => {
  function create(getState, setState, opts = {}) {
    const limit = opts.limit || 30;
    let stack = [getState()];
    let index = 0; // posição actual dentro de stack

    function push() {
      const snapshot = getState();
      // corta qualquer "futuro" (redos) que ainda existisse — editar
      // depois de um undo() abre um novo ramo, como em qualquer editor
      stack = stack.slice(0, index + 1);
      stack.push(snapshot);
      if (stack.length > limit) stack.shift(); else index++;
    }

    function undo() {
      if (index <= 0) return false;
      index--;
      setState(stack[index]);
      return true;
    }

    function redo() {
      if (index >= stack.length - 1) return false;
      index++;
      setState(stack[index]);
      return true;
    }

    function canUndo() { return index > 0; }
    function canRedo() { return index < stack.length - 1; }

    // Reinicia a pilha (ex.: ao abrir uma foto nova no mesmo editor,
    // sem fechar/reabrir o componente).
    function reset() { stack = [getState()]; index = 0; }

    return { push, undo, redo, canUndo, canRedo, reset };
  }

  return { create };
})();

// ── RECENT SEARCHES ─────────────────────────────────────────
// Histórico de pesquisa local (localStorage, por dispositivo — sem
// endpoint no backend). Usado pela pesquisa da topbar (js/app.js) e
// por search.html. Cap de 8 termos, mais recente primeiro, sem
// duplicados (reintroduzir um termo já existente só o traz para o
// topo em vez de duplicar a entrada).
Bazares.RecentSearches = (() => {
  const KEY = 'bz_recent_searches';
  const MAX = 8;

  function get() {
    try { return JSON.parse(localStorage.getItem(KEY) || '[]'); } catch { return []; }
  }
  function add(term) {
    const t = (term || '').trim();
    if (!t) return;
    try {
      let list = get().filter(x => x.toLowerCase() !== t.toLowerCase());
      list.unshift(t);
      if (list.length > MAX) list = list.slice(0, MAX);
      localStorage.setItem(KEY, JSON.stringify(list));
    } catch {}
  }
  function remove(term) {
    try { localStorage.setItem(KEY, JSON.stringify(get().filter(x => x !== term))); } catch {}
  }
  function clear() {
    try { localStorage.removeItem(KEY); } catch {}
  }
  return { get, add, remove, clear };
})();

// ── DISTÂNCIA DE EDIÇÃO (Levenshtein) ───────────────────────
// Usado para sugerir correcções ortográficas ("Quis dizer...?")
// quando uma pesquisa não devolve resultados — comparação leve,
// só contra listas curtas já carregadas no cliente (categorias,
// pesquisas recentes), nunca contra o catálogo inteiro.
Bazares.Utils.levenshtein = function levenshtein(a, b) {
  a = (a || '').toLowerCase(); b = (b || '').toLowerCase();
  const m = a.length, n = b.length;
  if (!m) return n; if (!n) return m;
  let prev = Array.from({ length: n + 1 }, (_, i) => i);
  for (let i = 1; i <= m; i++) {
    const cur = [i];
    for (let j = 1; j <= n; j++) {
      cur[j] = a[i - 1] === b[j - 1]
        ? prev[j - 1]
        : 1 + Math.min(prev[j - 1], prev[j], cur[j - 1]);
    }
    prev = cur;
  }
  return prev[n];
};

// Dado um termo pesquisado e uma lista de candidatos (ex.: nomes de
// categoria, pesquisas recentes), devolve o candidato mais próximo se
// estiver "suficientemente perto" (distância pequena face ao tamanho
// da palavra) — ou null se nenhum servir, para nunca sugerir algo
// aleatório face a um termo genuinamente sem correspondência.
Bazares.Utils.closestMatch = function closestMatch(term, candidates) {
  const t = (term || '').trim().toLowerCase();
  if (t.length < 3 || !candidates?.length) return null;
  let best = null, bestDist = Infinity;
  for (const c of candidates) {
    const cl = (c || '').toLowerCase();
    if (cl === t) continue; // igual não é "correcção"
    const dist = Bazares.Utils.levenshtein(t, cl);
    const maxAllowed = t.length <= 4 ? 1 : t.length <= 8 ? 2 : 3;
    if (dist <= maxAllowed && dist < bestDist) { best = c; bestDist = dist; }
  }
  return best;
};

// ── VALIDAÇÃO INLINE (genérica) ──────────────────────────────
// Generaliza o padrão já usado em novoproduto.html (grupo com id
// `<campo>-grp`, classe `.fg--err`/`.field-err-msg`) para qualquer
// formulário: cada campo valida-se ao sair (blur) e, uma vez marcado
// com erro, também a cada tecla seguinte — para o erro desaparecer
// assim que a pessoa corrige, sem esperar por outro blur.
//
// Uso típico:
//   const v = Bazares.InlineValidate.attach({
//     rname: { rule: (val) => val.trim().length >= 2 || 'Escreve o teu nome.' },
//     remail:{ rule: (val) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(val) || 'Email inválido.' },
//     rpw2:  { rule: (val) => val === document.getElementById('rpw').value || 'As senhas não coincidem.' }
//   });
//   form.addEventListener('submit', e => { if (!v.validateAll()) e.preventDefault(); });
//
// A `rule` devolve `true` (válido), `false` (inválido, sem mensagem
// própria) ou uma string (inválido, com essa mensagem).
Bazares.InlineValidate = (() => {
  function paint(el, grp, rule) {
    const result = rule(el.value, el);
    const ok = result === true;
    const msg = typeof result === 'string' ? result : null;
    grp.classList.toggle('fg--err', !ok);
    grp.classList.toggle('af-field--err', !ok);
    grp.classList.toggle('fg--ok', ok && el.value.trim() !== '');
    grp.classList.toggle('af-field--ok', ok && el.value.trim() !== '');
    if (msg) {
      const errEl = grp.querySelector('.field-err-msg');
      if (errEl) errEl.textContent = msg;
    }
    return ok;
  }

  // fields: { inputId: { rule: fn, groupId?: string } } — groupId por
  // omissão é `<inputId>-grp`.
  function attach(fields) {
    const entries = {};
    Object.entries(fields).forEach(([id, cfg]) => {
      const el = document.getElementById(id);
      const grp = document.getElementById(cfg.groupId || (id + '-grp'));
      if (!el || !grp) return;
      entries[id] = { el, grp, rule: cfg.rule };
      el.addEventListener('blur', () => paint(el, grp, cfg.rule));
      el.addEventListener('input', () => {
        if (grp.classList.contains('fg--err') || grp.classList.contains('af-field--err')) paint(el, grp, cfg.rule);
      });
    });
    function validateField(id) {
      const e = entries[id];
      return e ? paint(e.el, e.grp, e.rule) : true;
    }
    function validateAll() {
      let firstInvalid = null;
      for (const id in entries) {
        if (!validateField(id) && !firstInvalid) firstInvalid = id;
      }
      if (firstInvalid) {
        const { el } = entries[firstInvalid];
        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
        el.focus();
        return false;
      }
      return true;
    }
    return { validateField, validateAll };
  }

  return { attach };
})();

// ── MÁSCARAS DE INPUT ────────────────────────────────────────
// Formata o valor de um campo enquanto a pessoa escreve — evita ter
// de explicar o formato esperado (telefone, preço) num placeholder
// que desaparece assim que se começa a escrever.
Bazares.InputMask = (() => {
  // Telefone moçambicano: +258 8X XXX XXXX
  function phoneMZ(el) {
    el.addEventListener('input', () => {
      let d = el.value.replace(/\D/g, '');
      if (d.startsWith('258')) d = d.slice(3);
      d = d.slice(0, 9);
      if (!d) { el.value = ''; return; }
      let out = '+258 ' + d.slice(0, 2);
      if (d.length > 2) out += ' ' + d.slice(2, 5);
      if (d.length > 5) out += ' ' + d.slice(5, 9);
      el.value = out;
    });
  }
  // Preço/valor monetário: separador de milhares enquanto escreve
  function currency(el) {
    el.addEventListener('input', () => {
      const d = el.value.replace(/\D/g, '');
      el.value = d ? Number(d).toLocaleString('pt-PT') : '';
    });
  }
  return { phoneMZ, currency };
})();

// ── FILTER CHIPS ──────────────────────────────────────────────
// Resumo visual dos filtros activos numa listagem (categoria, preço,
// ordenação, etc.), cada um removível individualmente, mais um chip
// "Limpar tudo". Renderiza-se de novo sempre que os filtros mudam —
// não guarda estado próprio, só pinta o que lhe é passado.
Bazares.FilterChips = (() => {
  function render(container, chips, onClearAll) {
    if (!container) return;
    if (!chips || !chips.length) { container.innerHTML = ''; container.style.display = 'none'; return; }
    container.style.display = 'flex';
    container.innerHTML = chips.map((c, i) =>
      `<button type="button" class="filter-chip" data-i="${i}">${esc(c.label)}<span aria-hidden="true">×</span></button>`
    ).join('') + `<button type="button" class="filter-chip filter-chip--clear" id="fc-clear-all">Limpar tudo</button>`;
    container.querySelectorAll('.filter-chip[data-i]').forEach(btn => {
      btn.onclick = () => chips[+btn.dataset.i]?.onRemove?.();
    });
    const clearBtn = container.querySelector('#fc-clear-all');
    if (clearBtn) clearBtn.onclick = () => onClearAll?.();
  }
  return { render };
})();

// ── SCROLL LOCK (partilhado por Modal/Sheet/Sidebar) ─────────────
// Pedido do Darwin: com qualquer modal ou o menu (sidebar) aberto, o
// scroll da página por trás tem de ficar mesmo bloqueado — antes só
// o BottomSheet (painel de filtros) e o sidebar tratavam disto cada
// um por si; Bazares.Modal (usado por ~60 sítios da app — openModal,
// confirm(), etc.) nunca tocava em overflow, por isso um dedo a
// arrastar sobre o fundo escurecido do modal conseguia fazer scroll
// da página por baixo (o "vazamento" de scroll típico de overlays em
// mobile). Contador em vez de um simples true/false porque modais
// podem empilhar (stack:true, ex.: confirm() por cima de outro modal)
// — só destranca quando a ÚLTIMA camada fechar.
Bazares.ScrollLock = (() => {
  let count = 0;
  function lock() {
    count++;
    if (count === 1) {
      document.documentElement.style.overflow = 'hidden';
      document.body.classList.add('bz-scroll-locked');
    }
  }
  function unlock() {
    if (count === 0) return;
    count--;
    if (count === 0) {
      document.documentElement.style.overflow = '';
      document.body.classList.remove('bz-scroll-locked');
    }
  }
  // Rede de segurança: sair da página (navegação SPA) com algo ainda
  // "trancado" nunca deve deixar o scroll preso na página seguinte —
  // mesmo raciocínio do bz:spa-leave já usado por BottomSheet/Modal.
  function reset() {
    count = 0;
    document.documentElement.style.overflow = '';
    document.body.classList.remove('bz-scroll-locked');
  }
  document.addEventListener('bz:spa-leave', reset);
  return { lock, unlock, reset, get active() { return count > 0; } };
})();

// ── FILTER BOTTOM SHEET (mobile) ─────────────────────────────
// Um painel de filtros já existente (ex.: .pfilt-panel) passa a
// comportar-se como bottom sheet em ecrãs pequenos — fica fixo ao
// fundo, com fundo escurecido por trás e fecha com Esc/toque fora —
// sem tocar em como se comporta em ecrãs largos (continua um painel
// inline normal lá).
Bazares.BottomSheet = (() => {
  function enable(panel) {
    if (!panel) return { open() {}, close() {}, toggle() {} };
    const mq = window.matchMedia('(max-width:680px)');
    let backdrop = null;
    let locked = false;

    function open() {
      panel.classList.add('open');
      if (mq.matches) {
        if (!backdrop) {
          backdrop = document.createElement('div');
          backdrop.className = 'bz-sheet-backdrop';
          backdrop.onclick = close;
          document.body.appendChild(backdrop);
        }
        if (!locked) { locked = true; Bazares.ScrollLock.lock(); }
      }
    }
    function close() {
      panel.classList.remove('open');
      if (backdrop) { backdrop.remove(); backdrop = null; }
      if (locked) { locked = false; Bazares.ScrollLock.unlock(); }
    }
    function toggle() { panel.classList.contains('open') ? close() : open(); }

    document.addEventListener('keydown', e => {
      if (e.key === 'Escape' && panel.classList.contains('open')) close();
    });

    // Sem isto, navegar para outra página (ex.: tocar num produto) com
    // este painel ainda aberto deixava `document.body.style.overflow`
    // preso em 'hidden' para sempre — o router só troca #main, nunca
    // mexe no body, e "Aplicar"/Escape/toque no fundo eram as ÚNICAS
    // formas de o desbloquear. Resultado: scroll bloqueado na app
    // inteira a partir daí, mesmo depois de já se ter saído desta
    // página. 'bz:spa-leave' é disparado pelo router mesmo antes de
    // qualquer troca de página (avançar ou voltar) — fecha sempre o
    // painel nesse momento, tal como já faziam Bazares.Modal e os
    // outros overlays via registerOverlayCloser.
    document.addEventListener('bz:spa-leave', close);
    // Também conta como "camada" para o botão/gesto voltar físico
    // fechar o painel em vez de sair logo da página — mesmo mecanismo
    // do Bazares.Modal.
    if (window.Bazares && Bazares.History && Bazares.History.registerOverlayCloser) {
      Bazares.History.registerOverlayCloser(
        'bottom-sheet-' + (panel.id || Math.random().toString(36).slice(2)),
        () => panel.classList.contains('open'),
        close
      );
    }
    return { open, close, toggle };
  }
  return { enable };
})();

// ── STEPPER ───────────────────────────────────────────────────
// Indicador horizontal de progresso para processos com várias
// etapas (registo de vendedor, publicação de anúncio em passos).
Bazares.Stepper = (() => {
  function render(container, steps, currentIndex) {
    if (!container) return;
    container.className = (container.className + ' bz-stepper').trim();
    container.innerHTML = steps.map((label, i) => {
      const state = i < currentIndex ? 'done' : i === currentIndex ? 'active' : 'pending';
      return `<div class="bz-step bz-step--${state}">
          <div class="bz-step-dot">${i < currentIndex ? '✓' : i + 1}</div>
          <div class="bz-step-label">${esc(label)}</div>
        </div>${i < steps.length - 1 ? '<div class="bz-step-line' + (i < currentIndex ? ' bz-step-line--done' : '') + '"></div>' : ''}`;
    }).join('');
  }
  return { render };
})();

// ── PROGRESS INDICATOR ───────────────────────────────────────
// Barra de progresso simples para processos demorados (upload de
// imagens/vídeo, compressão) onde uma percentagem real ajuda mais
// que um spinner indeterminado.
Bazares.Progress = (() => {
  function create(container, label) {
    if (!container) return { set() {}, done() {}, error() {} };
    container.innerHTML = `<div class="bz-progress"><div class="bz-progress-bar" style="width:0%"></div></div>
      <div class="bz-progress-label">${esc(label || '')}</div>`;
    const bar = container.querySelector('.bz-progress-bar');
    const lbl = container.querySelector('.bz-progress-label');
    return {
      set(pct, text) {
        bar.style.width = Math.max(0, Math.min(100, pct)) + '%';
        if (text != null) lbl.textContent = text;
      },
      done(text) {
        bar.style.width = '100%';
        bar.classList.add('bz-progress-bar--done');
        if (text) lbl.textContent = text;
      },
      error(text) {
        bar.classList.add('bz-progress-bar--err');
        if (text) lbl.textContent = text;
      }
    };
  }
  return { create };
})();

// ── AUTOSAVE DE RASCUNHOS ────────────────────────────────────
// Guarda o estado de um formulário longo em localStorage enquanto a
// pessoa preenche (debounced), para não perder tudo se sair sem
// querer ou a app fechar (ex.: publicar produto/anúncio).
Bazares.Autosave = (() => {
  function attach(key, getState, opts = {}) {
    const save = Bazares.Utils.debounce(() => {
      try { localStorage.setItem(key, JSON.stringify(getState())); } catch {}
    }, opts.wait || 800);
    return {
      save,
      restore() { try { return JSON.parse(localStorage.getItem(key) || 'null'); } catch { return null; } },
      clear() { try { localStorage.removeItem(key); } catch {} }
    };
  }
  return { attach };
})();

// ── BOTÃO COM ESTADO DE SUCESSO TEMPORÁRIO ───────────────────
// Depois de uma acção terminar com sucesso (ex.: "Guardar"), mostra
// por instantes um estado visual próprio (✓ + texto) em vez de voltar
// logo ao rótulo normal — confirma no próprio botão que a acção
// resultou, sem precisar de um toast à parte para algo já óbvio pelo
// contexto (ex.: um formulário de definições).
// Uso: Bazares.Utils.btnSuccess(btn, 'Guardado');
Bazares.Utils.btnSuccess = function btnSuccess(btn, label, ms) {
  if (!btn) return;
  const orig = btn._origHtml !== undefined ? btn._origHtml : btn.innerHTML;
  btn._origHtml = orig;
  btn.classList.add('btn-success-flash');
  btn.disabled = true;
  btn.innerHTML = `<svg class="ico-inline" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg> ${esc(label || 'Feito')}`;
  setTimeout(() => {
    btn.classList.remove('btn-success-flash');
    btn.disabled = false;
    btn.innerHTML = orig;
    delete btn._origHtml;
  }, ms || 1600);
};

// ── PROGRESS TOAST ────────────────────────────────────────────
// Para tarefas demoradas que correm em segundo plano (a pessoa pode
// continuar a navegar): um toast que fica fixo — não desaparece
// sozinho — com uma barra de progresso lá dentro, até se chamar
// .done()/.error(), altura em que passa a comportar-se como um toast
// normal (desaparece ao fim de alguns segundos).
// Uso:
//   const p = Bazares.ProgressToast.create('A comprimir vídeo…');
//   p.set(40); ... p.set(90); ... p.done('Vídeo publicado!');
Bazares.ProgressToast = (() => {
  function ensureRoot() {
    let root = document.getElementById('toast-root');
    if (!root) {
      root = document.createElement('div');
      root.id = 'toast-root';
      root.setAttribute('aria-live', 'polite');
      root.setAttribute('role', 'status');
      document.body.appendChild(root);
    }
    return root;
  }
  function create(label) {
    const root = ensureRoot();
    const el = document.createElement('div');
    el.className = 'toast t-info toast-el toast-progress';
    el.innerHTML = `<div class="toast-progress-inner">
        <span class="t-msg tp-label">${esc(label || '')}</span>
        <div class="bz-progress tp-bar"><div class="bz-progress-bar" style="width:2%"></div></div>
      </div>`;
    root.appendChild(el);
    const bar = el.querySelector('.bz-progress-bar');
    const lbl = el.querySelector('.tp-label');
    let dismissed = false;
    function dismiss(delay) {
      if (dismissed) return;
      dismissed = true;
      setTimeout(() => {
        el.classList.add('leaving');
        el.addEventListener('animationend', () => el.remove(), { once: true });
      }, delay || 0);
    }
    return {
      set(pct, text) {
        bar.style.width = Math.max(2, Math.min(100, pct)) + '%';
        if (text != null) lbl.textContent = text;
      },
      done(text) {
        bar.style.width = '100%';
        el.classList.remove('t-info'); el.classList.add('t-ok');
        if (text) lbl.textContent = text;
        dismiss(2000);
      },
      error(text) {
        el.classList.remove('t-info'); el.classList.add('t-err');
        if (text) lbl.textContent = text;
        dismiss(4000);
      },
      dismiss: () => dismiss(0)
    };
  }
  return { create };
})();

// ══════════════════════════════════════════════════════════════════
// PERF (ronda 198) — um só MutationObserver partilhado para "nós novos".
// Antes havia 4 observers independentes em document.body (subtree), vários a correr
// querySelectorAll de forma síncrona a cada anexo do scroll infinito. Agora os nós
// adicionados são juntados, sem repetidos nem descendentes de outro nó já na lista, e
// entregues UMA vez por frame (rAF) aos subscritores — BzAdded.on(fn) com fn(elemento).
// ══════════════════════════════════════════════════════════════════
(function () {
  if (window.BzAdded) return;
  const subs = [];
  let pending = new Set(), queued = false, started = false;
  function flush() {
    queued = false;
    const set = pending; pending = new Set();
    window.BzAdded.flushId = (window.BzAdded.flushId || 0) + 1;
    const roots = [];
    set.forEach((n) => {
      if (!n.isConnected) return;
      for (let p = n.parentElement; p; p = p.parentElement) if (set.has(p)) return;
      roots.push(n);
    });
    for (const n of roots) for (const fn of subs) { try { fn(n); } catch (e) { /* um subscritor nunca parte os outros */ } }
  }
  function start() {
    if (started || !document.body) return; started = true;
    new MutationObserver((muts) => {
      for (const m of muts) for (const n of m.addedNodes) if (n.nodeType === 1) pending.add(n);
      if (pending.size && !queued) { queued = true; requestAnimationFrame(flush); }
    }).observe(document.body, { childList: true, subtree: true });
  }
  window.BzAdded = { on(fn) { subs.push(fn); start(); } };
  if (document.body) start(); else document.addEventListener('DOMContentLoaded', start);
})();

// ══════════════════════════════════════════════════════════════════
// Acessibilidade — <div onclick=...> como botão de teclado
// ══════════════════════════════════════════════════════════════════
// Muitos cartões/tiles/linhas clicáveis do app são <div onclick="...">
// em vez de <button> (27 páginas, ~79 pontos, achado de auditoria
// Set/2026). Trocar a tag por <button> em cada um exigiria rever
// caso a caso (muitos têm layout de grid/flex específico que um botão
// nativo, com o seu estilo próprio, podia partir) — e boa parte destes
// onclick nem sequer existe no HTML estático: são gerados por JS
// (innerHTML) com atributos condicionais, por isso também não dava
// para anotar role/tabindex direito na origem de forma fiável.
// Em vez disso, esta correcção universal cobre qualquer <div onclick>
// já no ecrã ou que venha a aparecer (MutationObserver), sem tocar
// em nenhum template: torna-o focável por Tab e activável com
// Enter/Espaço, sem alterar nada visualmente.
(function () {
  function patch(scope) {
    scope.querySelectorAll('div[onclick]:not([tabindex])').forEach(el => {
      el.setAttribute('tabindex', '0');
      if (!el.hasAttribute('role')) el.setAttribute('role', 'button');
    });
  }
  document.addEventListener('keydown', e => {
    if ((e.key === 'Enter' || e.key === ' ') &&
        e.target.matches && e.target.matches('div[onclick]')) {
      e.preventDefault();
      e.target.click();
    }
  });
  const onAdded = (n) => {
    if (n.matches && n.matches('div[onclick]')) patch(n.parentElement || document);
    else if (n.querySelector) patch(n);
  };
  const start = () => { patch(document); window.BzAdded.on(onAdded); };
  if (document.body) start(); else document.addEventListener('DOMContentLoaded', start);
})();

// ─── Realtime partilhado ─────────────────────────────────────────────
// Uma só ligação socket.io para as páginas que precisam de eventos do backend
// (order:updated, stock:updated, product:updated). O chat.html mantém a sua própria.
// Os subscritores são limpos ao sair da página (SPA); a ligação fica viva.
Bazares.Realtime = (() => {
  let socket = null, loading = false;
  const subs = new Map();      // evento -> Set(handler)
  const attached = new Set();  // eventos já ligados ao socket

  function attach(ev) {
    if (!socket || attached.has(ev)) return;
    attached.add(ev);
    socket.on(ev, (data) => { (subs.get(ev) || []).forEach((h) => { try { h(data); } catch (e) {} }); });
  }
  function connect() {
    if (socket) return;
    if (typeof io === 'undefined') {
      if (loading) return;
      loading = true;
      const sc = document.createElement('script');
      sc.src = 'https://cdn.socket.io/4.7.5/socket.io.min.js';
      sc.async = true;
      // se o script carregar mas não definir `io` (rede com filtro, resposta trocada), não volta a pedi-lo sem parar
      sc.onload = () => { loading = false; if (typeof io !== 'undefined') connect(); };
      sc.onerror = () => { loading = false; };
      document.head.appendChild(sc);
      return;
    }
    const token = typeof getAccessToken === 'function' ? getAccessToken() : null;
    if (!token) return;
    const base = typeof SOCKET_BASE !== 'undefined' ? SOCKET_BASE : (window.BAZARES_API_BASE || '');
    try { socket = io(base, { auth: { token }, transports: ['websocket', 'polling'] }); } catch (e) { socket = null; return; }
    subs.forEach((_, ev) => attach(ev));
  }
  const persistent = new Set();
  function on(ev, handler, opts) {
    if (opts && opts.persist) persistent.add(handler);
    if (!subs.has(ev)) subs.set(ev, new Set());
    subs.get(ev).add(handler);
    if (socket) attach(ev); else connect();
    return () => { const set = subs.get(ev); if (set) set.delete(handler); };
  }
  document.addEventListener('bz:spa-leave', () => {
    subs.forEach((set) => set.forEach((h) => { if (!persistent.has(h)) set.delete(h); }));
  });
  return { on };
})();

// ─── Feature flags do backend ────────────────────────────────────────
// GET /api/app/config diz o que está ligado. Falha => tudo visível (nunca esconde por engano).
Bazares.Features = (() => {
  let _p = null;
  const PAGES = { reels: ['reels.html', 'newreels.html'], communities: ['comunidades.html'], premium: ['premium.html'] };
  const load = () => _p || (_p = (typeof api !== 'undefined' ? api.get('/app/config', undefined, { global: true }) : Promise.reject())
    .then((r) => (r && r.data && r.data.features) || {}).catch(() => { _p = null; return {}; }));
  async function applyToSidebar() {
    const f = await load();
    Object.keys(PAGES).forEach((k) => {
      if (f[k] !== false) return;
      PAGES[k].forEach((pg) => {
        document.querySelectorAll('#sidebar .sb-lnk[onclick*="' + pg + '"]').forEach((el) => { el.style.display = 'none'; });
      });
    });
  }
  return { load, applyToSidebar };
})();

// ─── Backend como comandante ─────────────────────────────────────────
// O frontend não decide rótulos, menu nem o que fazer com cada erro: pergunta ao backend
// (GET /api/app/bootstrap) e obedece. Também escuta `app:command` (o servidor manda agir)
// e os eventos do manifesto (dizem que dados ficaram obsoletos).
//   Bazares.Backend.start(user)  · .navigation() · .status(code) · .errorAction(code)
//   document.addEventListener('bz:invalidate', e => e.detail.keys)  — páginas reagem a chaves
Bazares.Backend = (() => {
  let manifest = null, started = false, loading = null;

  const load = () => loading || (loading = (typeof api !== 'undefined' ? api.get('/app/bootstrap', undefined, { global: true }) : Promise.reject())
    .then((r) => { manifest = (r && r.data) || null; return manifest; })
    .catch(() => { loading = null; return null; }));

  const fill = (tpl, data) => String(tpl).replace(/\{(\w+)\}/g, (_, k) => (data && data[k] != null ? data[k] : ''));

  function invalidate(keys) {
    keys = (keys || []).filter(Boolean);
    if (!keys.length) return;
    if (window.Bazares && Bazares.Cache && Bazares.Cache.invalidate) { try { Bazares.Cache.invalidate(); } catch (e) {} }
    if (window.BazaresRouter && BazaresRouter.invalidate) { try { BazaresRouter.invalidate(); } catch (e) {} }
    document.dispatchEvent(new CustomEvent('bz:invalidate', { detail: { keys }, cancelable: true }));
  }

  // Anti-loop: o servidor pode repetir um comando (ex.: 'refresh' a cada ligação do socket).
  // Sem isto, refresh => reload => socket volta a ligar => recebe 'refresh' => reload... sem fim.
  const COOLDOWN = { refresh: 30000, logout: 30000, navigate: 3000, maintenance: 60000 };
  function tooSoon(cmd) {
    const t = cmd && cmd.type, ms = COOLDOWN[t];
    if (!ms) return false;
    try {
      const kT = 'bz_cmd_t_' + t, kI = 'bz_cmd_i_' + t;
      const last = Number(sessionStorage.getItem(kT) || 0);
      const lastId = sessionStorage.getItem(kI);
      if (cmd.id != null && String(cmd.id) === lastId) return true;
      if (Date.now() - last < ms) return true;
      sessionStorage.setItem(kT, String(Date.now()));
      if (cmd.id != null) sessionStorage.setItem(kI, String(cmd.id));
    } catch (e) {}
    return false;
  }

  // Refresh suave: quando o servidor diz "dados obsoletos" (bz:invalidate), a página aberta
  // volta a carregar-se SÓ se for seguro (não está a escrever, sem modal aberto, separador
  // visível, página não é editor/chat/checkout) e no máximo 1x a cada 15s.
  // Uma página pode tratar ela própria: document.addEventListener('bz:invalidate', e => { e.preventDefault(); ... }).
  const NO_REFRESH = /^(chat|newreels|reels|anuncio|novoproduto|historia|checkout|login|register|forgot-password|settings|nova-comunidade)\.html$/;
  let rTimer = null, rLast = 0, rStale = false, rEvt = null;
  function safeToRefresh() {
    if (document.hidden) return false;
    const R = window.BazaresRouter;
    if (!R || !R.currentFile || !R.isSpaPage) return false;
    const file = R.currentFile();
    if (!R.isSpaPage(file) || NO_REFRESH.test(file)) return false;
    if (typeof _bzDirty !== 'undefined' && _bzDirty) return false;
    const a = document.activeElement;
    if (a && (/^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName) || a.isContentEditable)) return false;
    if (document.body && (document.body.style.overflow === 'hidden' || document.documentElement.style.overflow === 'hidden' || document.body.classList.contains('bz-scroll-locked'))) return false; // modal/sheet aberto
    return true;
  }
  function runSoftRefresh() {
    rTimer = null;
    if (rEvt && rEvt.defaultPrevented) { rStale = false; return; } // a página tratou sozinha
    const wait = 15000 - (Date.now() - rLast);
    if (wait > 0) { rTimer = setTimeout(runSoftRefresh, wait); return; }
    if (!safeToRefresh()) { rStale = true; return; }
    rStale = false; rLast = Date.now();
    const y = window.scrollY, url = location.pathname + location.search;
    Promise.resolve(BazaresRouter.navigate(url, { replace: true }))
      .then(() => window.scrollTo(0, y)).catch(() => {});
  }
  function scheduleSoftRefresh(e) {
    rEvt = e || rEvt;
    clearTimeout(rTimer);
    rTimer = setTimeout(runSoftRefresh, 1500);
  }
  document.addEventListener('bz:invalidate', scheduleSoftRefresh);
  // Ficou pendente porque o utilizador estava a escrever / separador em 2º plano: retoma quando livre.
  document.addEventListener('visibilitychange', () => { if (!document.hidden && rStale) scheduleSoftRefresh(); });
  document.addEventListener('focusout', () => { if (rStale) setTimeout(() => { if (rStale) scheduleSoftRefresh(); }, 600); });

  function runCommand(cmd) {
    if (tooSoon(cmd)) return;
    const t = cmd && cmd.type, p = (cmd && cmd.payload) || {};
    if (t === 'invalidate') return invalidate(p.keys || ['*']);
    if (t === 'toast') return typeof toast === 'function' && toast(p.message || '', p.kind || 'ok');
    if (t === 'navigate') return typeof go === 'function' && /^[a-z0-9-]+\.html/i.test(p.to || '') && go(p.to);
    if (t === 'refresh') { invalidate(['*']); return location.reload(); }
    if (t === 'maintenance') return typeof toast === 'function' && toast(p.message || 'Manutenção em curso. Pode haver lentidão.', 'warn', 8000);
    if (t === 'logout') return typeof doLogout === 'function' && doLogout({ confirm: false });
  }

  function wire() {
    if (started || !window.Bazares || !Bazares.Realtime) return;
    started = true;
    Bazares.Realtime.on('app:command', runCommand, { persist: true });
    Object.keys((manifest && manifest.events) || {}).forEach((ev) => {
      Bazares.Realtime.on(ev, (data) => {
        const rule = manifest.events[ev] || {};
        invalidate((rule.invalidate || []).map((k) => fill(k, data)));
      }, { persist: true });
    });
  }

  return {
    async start(user) {
      if (!user) return null;
      const m = await load();
      if (m) wire();
      return m;
    },
    navigation: () => (manifest && manifest.navigation && manifest.navigation.length ? manifest.navigation : null),
    status: (code) => (manifest && manifest.orderStatuses && manifest.orderStatuses[code]) || null,
    errorAction: (code) => (manifest && manifest.errorActions && manifest.errorActions[code]) || null,
    run: runCommand
  };
})();

/* ─── Acessibilidade: onclick em elementos que NÃO são div/botão/link ────────
   Complementa o bloco dos <div onclick> acima (que já trata das divs, incl.
   Enter/Espaço): cobre span, li, article, img, section… Dá-lhes role,
   tabindex e Enter/Espaço (TalkBack e teclado). Só toca em elementos sem
   role e sem descendentes interactivos; nada muda visualmente. */
(function () {
  const SEL = '[onclick]:not(div):not(button):not(a):not(input):not(select):not(textarea):not([role]):not([tabindex])';
  const INNER = 'button,a,input,select,textarea,[role="button"],[role="link"]';
  function enhance(el) {
    if (!el || el.nodeType !== 1 || el.querySelector(INNER)) return;
    el.setAttribute('role', 'button');
    el.setAttribute('tabindex', '0');
    if (!el.hasAttribute('aria-label') && !(el.textContent || '').trim() && el.getAttribute('title')) el.setAttribute('aria-label', el.getAttribute('title'));
  }
  function scan(root) {
    if (!root || root.nodeType !== 1) return;
    if (root.matches && root.matches(SEL)) enhance(root);
    root.querySelectorAll && root.querySelectorAll(SEL).forEach(enhance);
  }
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    const el = e.target;
    if (!el || el.getAttribute('role') !== 'button' || /^(DIV|BUTTON|A|INPUT|TEXTAREA|SELECT)$/.test(el.tagName)) return;
    if (!el.hasAttribute('onclick')) return;
    e.preventDefault();
    el.click();
  });
  function init() {
    scan(document.body);
    window.BzAdded.on(scan);
  }
  if (document.body) init(); else document.addEventListener('DOMContentLoaded', init);
})();

// ── BODY GUARD (Ronda 208) ───────────────────────────────────
// Regra inquebrável da identidade: o <body> nunca fica "partido" (scroll preso, página alargada, classes de
// outro ecrã). A limpeza ao navegar já existe no spa-router; isto cobre o que ele não vê — voltar do
// fundo (Android/iOS), restauro da cache de páginas (pageshow) e fim de navegação — e só mexe no que é
// DEFINITIVAMENTE velho: sem modal/gaveta/menu/Reels abertos. Se houver dúvida, não toca em nada.
// Também detecta a causa nº 1 de "body partido" (página mais larga que o ecrã) e regista QUAL elemento a
// alarga (window.__bzWide + aviso na consola + Sentry), para se corrigir em vez de esconder com overflow-x.
Bazares.BodyGuard = (() => {
  let wideFor = '';
  function file() {
    try { return (window.BazaresRouter && BazaresRouter.currentFile && BazaresRouter.currentFile()) || ''; } catch (_) { return ''; }
  }
  function heal() {
    const b = document.body, h = document.documentElement;
    if (!b) return;
    const f = file(), cl = b.classList;
    if (f && f !== 'index.html' && cl.contains('pg-welcome')) cl.remove('pg-welcome');
    if (f && f !== 'reels.html' && cl.contains('reels-fullscreen')) cl.remove('reels-fullscreen');
    const open = (Bazares.ScrollLock && Bazares.ScrollLock.active) || cl.contains('sidebar-open') || cl.contains('pp-open') ||
      cl.contains('reels-fullscreen') || document.querySelector('.modal-bd,.drawer-bd,.sheet-bd');
    if (open) return;
    if (b.style.overflow) b.style.overflow = '';
    if (h.style.overflow) h.style.overflow = '';
    if (b.style.position === 'fixed') {
      const top = parseInt(b.style.top || '0', 10) || 0;
      b.style.position = ''; b.style.top = ''; b.style.width = '';
      if (top) window.scrollTo(0, -top);
    }
    cl.remove('bz-scroll-locked');
  }
  function findWide() {
    const vw = window.innerWidth + 1, hit = [];
    const all = document.body ? document.body.getElementsByTagName('*') : [];
    for (let i = 0; i < all.length && i < 4000 && hit.length < 3; i++) {
      const el = all[i];
      if (el.closest && el.closest('[style*="overflow-x"],.scroll-x,.hs,.tabs-scroll')) continue;
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.right > vw && getComputedStyle(el).position !== 'fixed') hit.push(el);
    }
    return hit;
  }
  function checkWide() {
    const h = document.documentElement;
    // html/body têm overflow-x:clip (rede de segurança que CORTA o excesso): por isso mede-se o body, não só o html
    if (!h || Math.max(h.scrollWidth, document.body ? document.body.scrollWidth : 0) <= window.innerWidth + 1) return;
    const key = location.pathname;
    if (wideFor === key) return;
    wideFor = key;
    const els = findWide();
    const info = { page: key, vw: window.innerWidth, sw: Math.max(h.scrollWidth, document.body.scrollWidth),
      els: els.map(e => (e.tagName.toLowerCase() + (e.id ? '#' + e.id : '') + (e.className && typeof e.className === 'string' ? '.' + e.className.trim().split(/\s+/).slice(0, 2).join('.') : ''))) };
    window.__bzWide = info;
    try { console.warn('[body-wide] a página é mais larga que o ecrã', info); } catch (_) {}
    try { window.Sentry && window.Sentry.captureMessage && window.Sentry.captureMessage('body-wide ' + key, { level: 'warning', extra: info }); } catch (_) {}
  }
  function later(fn, ms) { setTimeout(fn, ms); }
  function idle(fn) {
    try { if (window.requestIdleCallback) { window.requestIdleCallback(fn, { timeout: 3000 }); return; } } catch (_) {}
    setTimeout(fn, 0);
  }
  document.addEventListener('bazares:spanavigate', () => { later(heal, 250); later(() => idle(checkWide), 1200); });
  window.addEventListener('pageshow', (e) => { if (e.persisted) later(heal, 100); });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) later(heal, 150); });
  document.addEventListener('bz:resume', () => later(heal, 150));
  return { heal, checkWide };
})();
