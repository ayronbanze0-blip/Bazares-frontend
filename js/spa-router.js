/* ============================================================
   SOKOFY — SPA Router (Fase 1: router + estrutura)
   ------------------------------------------------------------
   Vanilla JS, sem bundler, sem framework. Objectivo: navegação
   entre páginas SEM reload completo, mantendo cada página como
   um ficheiro .html real e independente (deep link, SEO via
   Cloudflare Functions, PWA e cache do sw.js continuam a
   funcionar exactamente como hoje).

   COMO FUNCIONA (padrão "pjax" — fetch + swap + pushState):
     1. Ao clicar num <a> interno para outra página SPA, em vez
        de deixar o browser recarregar, faz fetch() do HTML
        dessa página, extrai o conteúdo de dentro de #main e o
        <title>, e troca isso no DOM da página actual.
     2. Regista a nova URL no histórico via pushState — sem
        reload, o botão voltar/avançar do Android continua a
        funcionar de forma nativa e previsível.
     3. Volta a correr os <script> inline da página nova (que o
        innerHTML NÃO executa sozinho) — é assim que initPage()
        da página de destino corre na mesma.

   SEGURANÇA DA MIGRAÇÃO GRADUAL — is­to é o mais importante:
     Uma página só entra neste fluxo se tiver sido explicitamente
     registada com BazaresRouter.register('nome.html'). Se a
     página ACTUAL ou a de DESTINO não estiver registada, o
     click segue o comportamento nativo de sempre (recarregamento
     completo) — ou seja, este ficheiro pode estar presente numa
     página sem mudar nada nela até essa página (e o destino) 
     serem convertidas de propósito. Zero risco de quebrar
     páginas ainda não migradas.

   INTEGRAÇÃO COM O QUE JÁ EXISTE (não duplica nada):
     - go() (app.js) passa a delegar para BazaresRouter.navigate()
       quando este está carregado e ambas as páginas estão
       registadas; senão mantém o comportamento actual (véu +
       location.href) sem qualquer alteração.
     - Bazares.Loading / Bazares.Breadcrumbs (core.js) são
       reutilizados tal como estão — chamados depois de cada
       navegação SPA, não recriados.
     - O popstate do router só actua em entradas de histórico
       próprias (history.state.spa === true). A guarda de
       overlays/modais já existente em app.js (history.state.
       bzOverlay) usa uma forma diferente de state e continua a
       ser tratada pelo SEU próprio listener, sem conflito — os
       dois coexistem porque cada um ignora o state que não é seu.

   Carregar DEPOIS de core.js e ANTES de app.js (mesma ordem de
   sempre) — só nas páginas que forem sendo convertidas (fase 2).

   Ronda 30b: fundido com o ramo de depuração que isolou o fetch()
   de navegação (Accept:text/html, ver fetchHtml) — o RouteGuard da
   Ronda 30 é mantido, o toast de depuração e a remoção temporária
   do guard NÃO entram (eram só para isolar a causa durante o teste).
   ============================================================ */
window.BazaresRouter = (function () {
  'use strict';

  const SPA_PAGES = new Set();     // preenchido por register() — só páginas já convertidas
  const htmlCache = new Map();     // url -> texto HTML já pedido (evita re-fetch ao voltar atrás)
  let navSeq = 0;                  // protege contra respostas fora de ordem (nav rápida A→B→C)
  let displayedFile = null;        // ficheiro realmente pintado no ecrã agora (ver popstate, Ronda 31)
  // URL completo (path+query) da página realmente pintada agora — usado
  // por cacheCurrentPage() para saber QUE página está a ser abandonada.
  // Não dá para usar `location.pathname` diretamente ali: numa navegação
  // "para trás" o browser já actualizou `location` para o destino ANTES
  // de disparar o popstate, e se dois back-back chegarem depressa (toque
  // repetido na seta do topo) a segunda navegação lia `location` já
  // apontando para o destino da PRIMEIRA — cacheCurrentPage() guardava o
  // DOM errado com a chave errada, corrompendo o domCache para essa URL
  // (a próxima vez que se voltasse lá, aparecia o corpo de outra página).
  let displayedUrl = null;


  // ── Pilha de navegação (Ronda 116) ──────────────────────────────────
  // Cada entrada do histórico guarda o seu índice (state.bzIdx) e o URL fica em NAV.stack[idx].
  // Serve para: (1) não empilhar a mesma página várias vezes (Home→Perfil→Mensagens→Perfil→…
  // passa a voltar ao Perfil que já estava na pilha, em vez de criar outro) e
  // (2) tocar no destino em que já estás atualiza essa página em vez de duplicar a entrada.
  const NAV = { stack: [] };
  const NAV_NO_DEDUPE = /^\/(login|register|forgot-password|reset-password|verify-email|checkout)(\.html)?(\/|\?|$)/;
  function navKey(u) { try { const x = new URL(u || location.href, location.href); return x.pathname + x.search; } catch (e) { return String(u || ''); } }
  function navIdx() { return (history.state && Number.isInteger(history.state.bzIdx)) ? history.state.bzIdx : 0; }
  (function patchHistory() {
    if (history.__bzPatched) return; history.__bzPatched = true;
    const _push = history.pushState.bind(history), _rep = history.replaceState.bind(history);
    NAV.stack[navIdx()] = navKey();
    history.pushState = function (st, t, u) {
      const idx = navIdx() + 1;
      NAV.stack.length = Math.min(NAV.stack.length, idx);
      _push(Object.assign({}, st || {}, { bzIdx: idx }), t, u);
      NAV.stack[idx] = navKey(u);
    };
    history.replaceState = function (st, t, u) {
      const idx = navIdx();
      _rep(Object.assign({}, st || {}, { bzIdx: idx }), t, u);
      NAV.stack[idx] = navKey(u);
    };
  })();
  // Devolve o desvio (negativo) até à entrada anterior com o mesmo URL, ou 0 se não houver.
  function dedupeOffset(url, targetFile) {
    if (history.state && history.state.bzOverlay) return 0;
    if (targetFile === currentFile()) return 0;           // mesmo ficheiro com outro ?query — deixa seguir normal
    const key = navKey(url);
    if (NAV_NO_DEDUPE.test(key)) return 0;
    const cur = navIdx();
    for (let j = cur - 1; j >= 0; j--) if (NAV.stack[j] === key) return j - cur;
    return 0;
  }

  // ── Fase 2 — cache de DOM vivo por URL (preserva estado ao voltar) ──
  // Ao contrário do htmlCache acima (só texto HTML tal como veio do
  // servidor, usado para primeira visita/prefetch), este guarda os
  // NÓS REAIS de #main de uma página que estamos a abandonar — feed já
  // carregado, scroll dos filhos, inputs preenchidos, tudo o que só
  // existe no DOM vivo. Ao voltar atrás para essa URL, volta a
  // encaixar-se esses mesmos nós em vez de pedir o HTML outra vez e
  // voltar a correr os scripts da página do zero — sem isso, qualquer
  // "carregar mais" do feed, posição de scroll ou estado de formulário
  // perdia-se sempre que se voltava atrás.
  const domCache = new Map();      // url -> { node, title, seo, jsonLdBlocks, headStyles, scrollX, scrollY }
  const DOM_CACHE_LIMIT = 10;      // limite simples de memória — LRU por ordem de inserção

  // Separadores principais com feed/scroll infinito: ao tocar no ícone da
  // barra inferior (navegação "para a frente") a página volta EXACTAMENTE
  // como foi deixada — mesma posição, mesmos cartões já carregados —, tal
  // como nos separadores do Facebook/Instagram. Antes só o gesto/botão
  // "voltar" repunha o feed; tocar em "Início" depois de ir ao chat
  // recarregava tudo do topo. Passado TAB_RESTORE_MAX_AGE o feed começa de
  // novo (conteúdo desactualizado). Tocar no separador já activo continua a
  // levar ao topo (app.js).
  const TAB_RESTORE_FILES = new Set(['home.html', 'explorar.html']);
  const TAB_RESTORE_MAX_AGE = 30 * 60 * 1000;

  // Ronda 72 — "flash" de scroll reportado em páginas com scroll
  // infinito (home/bazars/category/favorites/meufeed/search): ao
  // voltar sem um domCache vivo (ex.: 2ª vez que se volta à mesma
  // página, ou navegação por toque num ícone em vez do gesto/botão
  // "voltar"), este ficheiro forçava sempre scrollTo(0,0) logo após
  // trocar #main — e só depois o restoreScrollY() de cada página
  // (getListState/sessionStorage, ver app.js) reaplicava a posição
  // guardada, alguns frames (ou, em home.html, alguns décimos de
  // segundo de rede) mais tarde. Resultado: topo→salto visível.
  // Esta função espreita o mesmo sessionStorage que getListState()
  // consome, sem lhe tocar, só para saber se a página de destino VAI
  // chamar restoreScrollY() a seguir — se vai, não faz sentido este
  // ficheiro forçar o topo primeiro, só para ser imediatamente
  // desfeito. Não altera em nada o refresh de dados (loadFeed etc.
  // continuam a correr exactamente como antes).
  function hasPendingScrollRestore(url) {
    try {
      for (let i = 0; i < sessionStorage.length; i++) {
        const k = sessionStorage.key(i);
        if (!k || !k.startsWith('bz_list_')) continue;
        const raw = sessionStorage.getItem(k);
        if (!raw) continue;
        const st = JSON.parse(raw);
        if (st && st.url === url) return true;
      }
    } catch (e) {}
    return false;
  }

  // CSS específico de página — várias páginas (home.html, explorar.html,
  // chat.html, profile.html, etc.) têm o seu próprio <style> dentro do
  // <head>, além do style.css partilhado (esse é sempre um <link>, nunca
  // <style>, e não é tocado aqui). O router só trocava #main — o <style>
  // do <head> nunca acompanhava a troca, por isso ao navegar via SPA
  // para uma dessas páginas o CSS específico dela simplesmente não era
  // aplicado (ou ficava misturado com o da página anterior, já que
  // nenhum dos dois era removido). marker identifica os <style> que o
  // ROUTER injectou, para os poder substituir sem tocar em nada mais.
  const PAGE_STYLE_MARKER = 'data-spa-page-style';

  function currentHeadStyles() {
    return Array.from(document.querySelectorAll('head > style')).map((s) => s.textContent);
  }

  // Remove TODO o <style> solto em <head> (o injectado pelo router numa
  // navegação SPA anterior E o que a própria página trazia no load
  // completo original — nenhum dos dois pertence à página de destino) e
  // injecta o(s) da página que estamos a mostrar agora. Chamado tanto no
  // avanço normal (fetch + swap) como no atalho de "voltar" via domCache,
  // para o CSS estar sempre certo nos dois sentidos de navegação.
  function applyHeadStyles(styles) {
    document.querySelectorAll('head > style').forEach((s) => s.remove());
    (styles || []).forEach((code) => {
      const s = document.createElement('style');
      s.setAttribute(PAGE_STYLE_MARKER, '1');
      s.textContent = code;
      document.head.appendChild(s);
    });
  }

  // Elementos que vivem FORA de #main (topbar, sidebar, bottom-nav-root)
  // e as classes do próprio <body> (ex.: has-bottom-nav, sidebar-open,
  // pg-landing) são construídos por buildTopbar()/buildSidebar()/
  // mountBottomNav() em app.js, chamados a partir de initPage() — e
  // initPage() só corre no caminho normal (fetch + runScripts). O
  // atalho de "voltar" abaixo restaura o node de #main sem passar por
  // initPage(), por isso, sem isto, ficava com a barra inferior/topbar/
  // menu tal como estavam na página que se está a abandonar, não como
  // estavam na página para onde se está a voltar — a causa exacta do
  // "body quebrado" (ex.: sair de uma página sem aba inferior e voltar
  // à home sem ela reaparecer). Guardar e repor este "chrome" a par do
  // node de #main garante que voltar atrás devolve EXACTAMENTE o que
  // estava lá, tal como um initPage() completo o teria deixado.
  const CHROME_IDS = ['topbar', 'sidebar', 'bottom-nav-root'];
  // Classes TRANSITÓRIAS do body (limpas pelo router ao sair). `reels-fullscreen` NÃO entra aqui:
  // pertence à página dos Reels e tem de voltar com ela (senão o cabeçalho aparece por cima do ecrã
  // inteiro e o body "parte" ao voltar).
  const BODY_TRANSIENT = ['pp-open', 'sidebar-open', 'bz-scroll-locked', 'pg-welcome', 'bz-keyboard-open'];
  function stableBodyClass(cls) {
    const drop = new Set(BODY_TRANSIENT);
    return String(cls || '').split(/\s+/).filter((c) => c && !drop.has(c)).join(' ');
  }
  function snapshotChrome(bodyClassBefore) {
    const html = {};
    CHROME_IDS.forEach((id) => {
      const el = document.getElementById(id);
      html[id] = el ? el.innerHTML : null;
    });
    // O #topbar também tem ESTADO FORA do innerHTML: as classes (tb-sub =
    // cabeçalho "‹ Título" das páginas internas, tb-search-active,
    // is-scrolled) e data-page. Guardar só o innerHTML fazia voltar da
    // página interna para a home repor o HTML do header completo mas
    // deixar o `tb-sub` da página de onde se vinha — o CSS então escondia
    // logo/pesquisa/lua/perfil: o "header partido".
    const tbEl = document.getElementById('topbar');
    const tbTitleEl = document.getElementById('tb-title');
    return {
      html,
      bodyClassName: stableBodyClass(bodyClassBefore != null ? bodyClassBefore : document.body.className),
      topbarPage: tbEl ? (tbEl.dataset.page || '') : null,
      topbarTitle: tbTitleEl ? tbTitleEl.textContent : null
    };
  }
  function restoreChrome(chrome) {
    if (!chrome) return;
    CHROME_IDS.forEach((id) => {
      const saved = chrome.html[id];
      const el = document.getElementById(id);
      // A página guardada NÃO tinha este elemento (ex.: menu sem barra inferior): se ele existe agora
      // (criado pela página de onde se vem), esvazia-o — antes ficava com a barra da página anterior.
      if (saved == null) { if (el && id === 'bottom-nav-root') el.innerHTML = ''; return; }
      if (el) el.innerHTML = saved;
    });
    document.body.className = chrome.bodyClassName || '';
    // Reconstrói o topbar com o construtor oficial em vez de confiar só no
    // innerHTML guardado: assim as classes (tb-sub, etc.) ficam as da página
    // de destino e os listeners da pesquisa (input/focus/Enter), que um
    // innerHTML restaurado perde, voltam a ficar ligados.
    if (chrome.topbarPage != null && typeof window.buildTopbar === 'function') {
      try {
        window.buildTopbar(chrome.topbarPage);
        const t = document.getElementById('tb-title');
        if (t && chrome.topbarTitle) t.textContent = chrome.topbarTitle;
        const tb = document.getElementById('topbar');
        if (tb) tb.classList.toggle('is-scrolled', (window.scrollY || 0) > 4);
        if (typeof window.fitTopbarTitle === 'function') window.fitTopbarTitle(); // limpa/recalcula tb-tight da página anterior
      } catch (_) { /* mantém o innerHTML restaurado acima */ }
    }
  }

  // Ciclo de vida (ver api.js, _bzGuardStale): chamado SEMPRE que se sai de
  // uma página. Devolve se ela já tinha acabado de arrancar. Se não tinha
  // (saída a meio do carregamento), a geração fica "morta": as respostas GET
  // pendentes dela deixam de ser entregues e a página NÃO é guardada em
  // cache (voltar a ela repintaria um esqueleto sem ninguém para o acabar).
  function markLeave() {
    const wasReady = window.__bzPageReady !== false;
    const ep = window.__bzEpoch || 0;
    if (!wasReady) {
      (window.__bzDeadEpochs = window.__bzDeadEpochs || new Set()).add(ep);
    }
    window.__bzEpoch = ep + 1;
    window.__bzPageReady = false; // a página seguinte põe-no a true quando acabar o initPage()
    return wasReady;
  }

  function cacheCurrentPage(bodyClassBefore) {
    const url = displayedUrl != null ? displayedUrl : (location.pathname + location.search);
    const main = document.getElementById('main');
    if (!main) return;
    // Posição de scroll LIDA ANTES de esvaziar o #main: ao mover os filhos
    // para fora, a página fica sem altura e o browser corta o scroll para 0
    // de imediato — por isso a posição guardada era sempre 0 e "voltar"
    // (ou tocar em Início) repunha a página certa mas no topo.
    const savedScrollX = window.scrollX;
    const savedScrollY = window.scrollY;
    const node = document.createElement('div');
    // MOVE (não clona) os filhos — é assim que listeners addEventListener,
    // observers ainda ligados e o estado interno de cada elemento (scroll
    // de sub-contentores, valores de <input>, etc.) sobrevivem intactos.
    while (main.firstChild) node.appendChild(main.firstChild);
    const seo = {};
    SEO_TAGS.forEach(([sel, attr]) => {
      const el = document.querySelector(sel);
      seo[sel] = el ? el.getAttribute(attr) : null;
    });
    const jsonLdBlocks = Array.from(
      document.querySelectorAll('head script[type="application/ld+json"]')
    ).map((s) => s.textContent);
    const headStyles = currentHeadStyles(); // ver PAGE_STYLE_MARKER acima
    const chrome = snapshotChrome(bodyClassBefore);
    domCache.delete(url); // reinserir no fim (LRU) mesmo que já existisse uma versão antiga
    // Ronda 162 — páginas com trabalho do utilizador (formulário preenchido, data-bz-keep) são
    // protegidas da remoção; ver PageLife.protect e evictIfNeeded().
    let protect = false;
    try { protect = !!(window.PageLife && PageLife.protect(node)); } catch (_) {}
    domCache.set(url, {
      node,
      title: document.title,
      seo,
      jsonLdBlocks,
      headStyles,
      chrome,
      scrollX: savedScrollX,
      scrollY: savedScrollY,
      protect,
      t: Date.now()
    });
    // Ronda 162 — PageLife guarda os recursos que a página desligou ao sair (observers, tickers,
    // listeners), liberta buffers de vídeo em telemóveis fracos e grava formulário/scroll.
    document.dispatchEvent(new CustomEvent('bz:page-freeze', { detail: { url, node, scrollY: savedScrollY } }));
    evictIfNeeded();
  }

  // Ronda 162 — limite de páginas vivas ADAPTATIVO (RAM, Poupança de dados, pressão de heap) em vez
  // de um 10 fixo. Remove sempre a menos recente SEM trabalho por guardar; páginas protegidas só
  // saem se passarem de limite+2.
  function dcDel(url) {
    domCache.delete(url);
    if (window.PageLife) PageLife.drop(url);
  }
  function evictIfNeeded() {
    const limit = window.PageLife ? PageLife.cacheLimit() : DOM_CACHE_LIMIT;
    while (domCache.size > limit) {
      let victim = null;
      for (const [k, v] of domCache) { if (!v.protect) { victim = k; break; } }
      if (victim === null) {
        if (domCache.size <= limit + 2) break;
        victim = domCache.keys().next().value;
      }
      dcDel(victim);
    }
  }

  // Permite a uma página invalidar a sua própria cache (ou a de outra)
  // depois de uma mutação que a tornaria desactualizada — ex.: apagar
  // um produto em my-products.html deve invalidar home.html, para não
  // voltar a mostrar o item apagado ao carregar do cache. Sem args,
  // limpa tudo (útil depois de logout/troca de conta).
  function invalidate(url) {
    // Ronda "revisão final" — bug #6: esta função só limpava domCache (o
    // DOM já montado de uma página abandonada), nunca htmlCache (o TEXTO
    // html cru de fetchHtml, usado por QUALQUER navegação — inclusive a
    // primeira vez que se visita essa página, não só o atalho de "voltar
    // atrás"). Uma página que chamasse invalidate() a seguir a uma
    // mutação (ex.: apagar um produto em my-products.html invalidando
    // home.html) continuava a servir o HTML antigo do fetch anterior
    // sempre que o utilizador entrasse em home.html dentro da mesma
    // sessão — o produto apagado continuava a aparecer. Também não havia
    // qualquer forma de invalidar depois de um deploy com a app já
    // aberta. Agora os dois caches são sempre limpos em conjunto.
    if (!url) { domCache.clear(); htmlCache.clear(); if (window.PageLife) PageLife.drop(); return; }
    dcDel(url);
    htmlCache.delete(url);
  }

  // Ronda 162 — antes, QUALQUER pedido não-GET bem sucedido (até um POST /viewed ao abrir um produto)
  // chamava invalidate() e apagava TODA a cache de páginas: voltar à Home reconstruía-a do zero
  // (feed e scroll perdidos). Agora: pedidos que não mudam conteúdo (visualizações, leituras, gostos,
  // seguir, escrever no chat…) não invalidam nada; os que mudam dados críticos só apagam as páginas
  // que os mostram; o que for desconhecido continua a apagar tudo (comportamento seguro de antes).
  const MUT_IGNORE = /\/(viewed|views?|seen|impressions?|analytics|track|typing|read|reactions?|react|share|follow|unfollow|presence|affinity|heartbeat|push|devices?|logs?|report|messages?|send|save-draft|refresh|ping|telemetry|events?|metrics|vitals)(\/|\?|$)|^\/chat\b|^\/notifications\b|^\/stories\/[^/]+\/view/;
  const MUT_GROUPS = [
    [/^\/(orders|checkout|payments?)\b/, ['my-orders', 'order-detail', 'dashboard', 'cart', 'checkout', 'wallet', 'finance', 'admin-orders']],
    [/^\/cart\b/, ['cart', 'checkout']],
    [/^\/(wallet|finance|deposits?|withdrawals?|premium)\b/, ['wallet', 'wallet-history', 'finance', 'dashboard', 'premium', 'admin-wallet', 'admin-finance']],
    [/^\/products\b/, ['home', 'products', 'my-products', 'bazar', 'explorar', 'product', 'search', 'category', 'favorites', 'meufeed', 'bazars', 'dashboard']],
    [/^\/(bazars?|stores?)\b/, ['home', 'bazar', 'my-bazar', 'bazars', 'explorar', 'products', 'search', 'dashboard']],
    [/^\/(announcements?|stories|reels|feed)\b/, ['home', 'meufeed', 'bazar', 'anuncios', 'explorar', 'reels']]
  ];
  function invalidateForMutation(path) {
    const p = String(path || '');
    if (MUT_IGNORE.test(p)) return;
    const g = MUT_GROUPS.find(([re]) => re.test(p));
    if (!g) { invalidate(); return; }
    const files = new Set(g[1].map((n) => n + '.html'));
    Array.from(domCache.keys()).forEach((u) => { if (files.has(resolveFile(u.split('?')[0]))) dcDel(u); });
    htmlCache.clear();
  }

  function register(pages) {
    (Array.isArray(pages) ? pages : [pages]).forEach((p) => SPA_PAGES.add(p));
  }

  function fileOf(pathname) {
    return pathname.split('/').pop() || 'index.html';
  }

  // Ronda "client-side routing" — URLs amigáveis (/product/:slug,
  // /bazar/:slug, /categoria/:cat — ver PRETTY_ROUTES em app.js e
  // functions/*/[x].js no servidor) não terminam em .html, por isso
  // fileOf() sozinho devolvia o slug (ex.: "conjunto-tech") em vez do
  // ficheiro real — SPA_PAGES nunca continha esse "nome", e tanto a
  // saída como a entrada nessas páginas caíam sempre em reload
  // completo, mesmo já registadas. Este mapa faz a mesma tradução
  // prefixo→ficheiro que o servidor já faz (env.ASSETS.fetch dentro de
  // cada Function), só que no browser, para o router saber a que
  // página SPA cada URL bonito corresponde.
  const PRETTY_PREFIXES = {
    product: 'product.html',
    bazar: 'bazar.html',
    categoria: 'products.html'
  };

  function resolveFile(pathname) {
    const parts = pathname.split('/').filter(Boolean);
    const last = parts[parts.length - 1] || '';
    if (/\.html$/.test(last)) return last;
    if (parts.length >= 2 && PRETTY_PREFIXES[parts[0]]) return PRETTY_PREFIXES[parts[0]];
    return fileOf(pathname);
  }

  function currentFile() {
    return resolveFile(location.pathname);
  }

  function isSpaPage(file) {
    return SPA_PAGES.has(file);
  }

  // Só os <script> inline (sem src) do <body> da página de destino —
  // os partilhados (config/api/core/app.js etc.) já estão carregados e
  // não devem voltar a correr. JSON-LD (SEO) e scripts marcados
  // data-spa-skip também ficam de fora.
  // Selectores dos meta tags de SEO que trocam por página — mantidos
  // num só sítio para o swap do head (abaixo) e a extracção usarem
  // sempre a mesma lista.
  const SEO_TAGS = [
    ['meta[name="description"]', 'content'],
    ['link[rel="canonical"]', 'href'],
    ['meta[name="robots"]', 'content'],
    ['meta[property="og:type"]', 'content'],
    ['meta[property="og:title"]', 'content'],
    ['meta[property="og:description"]', 'content'],
    ['meta[property="og:image"]', 'content'],
    ['meta[property="og:url"]', 'content'],
    ['meta[name="twitter:title"]', 'content'],
    ['meta[name="twitter:description"]', 'content'],
    ['meta[name="twitter:image"]', 'content']
  ];

  function extractParts(htmlText) {
    const doc = new DOMParser().parseFromString(htmlText, 'text/html');
    const main = doc.getElementById('main');
    const title = doc.querySelector('title');
    const scripts = Array.from(doc.querySelectorAll('body script:not([src])')).filter(
      (s) => s.getAttribute('type') !== 'application/ld+json' && !s.hasAttribute('data-spa-skip')
    );
    // <script src> da página de destino — ver loadMissingScripts() acima.
    const pageScriptSrcs = Array.from(doc.querySelectorAll('script[src]'))
      .map((s) => s.getAttribute('src'))
      .filter((src) => src && !src.startsWith('http')); // externos (ex.: SDK da Apple) ficam de fora — não fazem falta às páginas que os não pedem
    // SEO estático do <head> de destino (definido por página — ver
    // inject_seo). O JSON-LD dinâmico de produto/loja (setProduct/
    // setStore em js/seo.js) NÃO vem daqui — é recriado pelo próprio
    // script da página de destino depois de buscar os dados na API.
    const seo = {};
    SEO_TAGS.forEach(([sel, attr]) => {
      const el = doc.querySelector(sel);
      seo[sel] = el ? el.getAttribute(attr) : null;
    });
    const jsonLdBlocks = Array.from(
      doc.querySelectorAll('head script[type="application/ld+json"]')
    ).map((s) => s.textContent);
    // CSS específico da página de destino — ver PAGE_STYLE_MARKER/
    // applyHeadStyles() acima. Lido do HTML ainda por trocar no ecrã.
    const headStyles = Array.from(doc.querySelectorAll('head > style')).map((s) => s.textContent);
    // <link rel="stylesheet"> locais da página de destino (ex.: index.html
    // traz css/hero-landing.css + css/splash.css que as outras páginas não
    // têm) — ver loadMissingStyles(). Externos (Google Fonts) ficam de fora.
    const pageStyleLinks = Array.from(doc.querySelectorAll('head link[rel="stylesheet"]'))
      .map((l) => l.getAttribute('href'))
      .filter((h) => h && !/^(https?:)?\/\//.test(h));
    return {
      mainHTML: main ? main.innerHTML : null,
      pageStyleLinks,
      title: title ? title.textContent : document.title,
      seo,
      jsonLdBlocks,
      headStyles,
      scriptCodes: scripts.map((s) => isolate(s.textContent)),
      pageScriptSrcs,
      // Requisitos de acesso da página de destino, declarados no seu
      // próprio <body data-require-auth data-roles data-guest-only> —
      // ver Bazares.RouteGuard (runtime.js). Lidos do HTML ainda por
      // trocar no ecrã, para o guard poder barrar ANTES do swap.
      guard: window.Bazares && Bazares.RouteGuard ? Bazares.RouteGuard.readDeclared(doc) : null
    };
  }

  // Estas páginas foram escritas para correr UMA vez por load completo —
  // é normal terem `let`/`const`/`function` no topo do script (ex:
  // `let _feedPage=1` em home.html). Duas situações rebentariam se
  // corrêssemos o texto tal e qual outra vez:
  //   1. Voltar à MESMA página duas vezes dentro da mesma sessão SPA
  //      (re-injectar as mesmas declarações no mesmo scope global).
  //   2. Voltar a uma página que tinha sido carregada nativamente (não
  //      via router) — as declarações originais já existem a sério no
  //      scope global da página, e uma reinjecção colidiria à mesma.
  // Solução: isolar o código todo dentro de uma IIFE (scope próprio,
  // isolado, uma instância nova de cada vez — nunca colide com nada) e
  // expor ao window só o que é `function`/`async function`/`let`/`const`
  // de topo de nível, porque é a esses nomes que os `onclick="..."`
  // gerados no HTML (ex: `onclick="loadFeed(2)"`) precisam de aceder —
  // esse atributo corre sempre no scope global, nunca dentro da IIFE.
  function isolate(code) {
    const names = new Set();
    const fnRe = /^(?:async\s+)?function\*?\s+([A-Za-z_$][\w$]*)/gm;
    let m;
    while ((m = fnRe.exec(code))) names.add(m[1]);
    // `let`/`const` podem declarar VÁRIAS variáveis separadas por vírgula
    // na mesma instrução — ex.: `let _curPage=1,_curCat='',_filtSheet=null;`
    // (products.html) ou `let _chats=[],_activeChatId=null,...` (chat.html).
    // Isto costumava só capturar a PRIMEIRA (regex parava no primeiro "=").
    // As restantes ficavam por expor a `window`, e como o onclick="" gerado
    // no HTML corre sempre no scope global (nunca dentro desta IIFE),
    // qualquer onclick que lesse essas variáveis directamente (ex.:
    // `onclick="loadProducts(1);_filtSheet?.close()"`) ficava a aceder a
    // `undefined` sempre que a página fosse alcançada por navegação SPA —
    // o filtro de produtos, por exemplo, ficava sem fechar depois de
    // "Aplicar". Agora percorre a lista toda, respeitando vírgulas dentro
    // de `[]`/`{}`/`()`/strings (para não cortar ao meio um valor inicial
    // como `{a:1,b:2}`).
    const declRe = /^(?:let|const)\s+([^;]+);/gm;
    let dm;
    while ((dm = declRe.exec(code))) {
      splitTopLevelCommas(dm[1]).forEach((part) => {
        const nm = part.trim().match(/^([A-Za-z_$][\w$]*)/);
        if (nm) names.add(nm[1]);
      });
    }
    // Ronda "revisão final" — bug crítico #1: `window.NAME = NAME` copiava
    // o VALOR que a variável tinha neste preciso instante (logo a seguir
    // às declarações de topo, ex.: `let _filtSheet = null;`). Qualquer
    // reatribuição feita mais tarde dentro desta mesma página — ex.:
    // `_filtSheet = new BottomSheet(...)` dentro de initPage(), ou
    // `_product = data` depois de um fetch — muda a variável real desta
    // IIFE, mas NUNCA a cópia já guardada em window. Como os `onclick="..."`
    // gerados no HTML (ex.: `onclick="loadProducts(1);_filtSheet?.close()"`,
    // `onclick="shareHappyBuyBadge(_product,5,...)"`) correm no scope
    // global e por isso leem `window._filtSheet`/`window._product`, ficavam
    // presos ao valor inicial (`null`/`undefined`) para sempre depois de
    // uma navegação SPA — o filtro não fechava, o partilhar corria com
    // dados vazios, etc. Corrigido definindo uma propriedade em `window`
    // com getter/setter que leem e escrevem DIRECTAMENTE a variável real
    // desta IIFE (a mesma referida pelo código da página, por partilharem
    // o mesmo closure) — o onclick passa a ver sempre o valor actual,
    // nunca uma fotografia antiga. `configurable:true` permite voltar a
    // definir a mesma propriedade sem rebentar se a página for reaberta
    // via SPA outra vez na mesma sessão.
    const exposes = Array.from(names)
      .map((n) =>
        'try{Object.defineProperty(window,\'' + n + '\',{configurable:true,' +
        'get:function(){return ' + n + ';},' +
        'set:function(v){' + n + '=v;}' +
        '});}catch(e){try{window.' + n + '=' + n + ';}catch(e2){}}'
      )
      .join('\n');
    return '(function(){\n' + code + '\n' + exposes + '\n})();';
  }

  function splitTopLevelCommas(str) {
    const parts = [];
    let depth = 0, cur = '', quote = null;
    for (let i = 0; i < str.length; i++) {
      const c = str[i];
      if (quote) {
        cur += c;
        if (c === quote && str[i - 1] !== '\\') quote = null;
        continue;
      }
      if (c === '"' || c === "'" || c === '`') { quote = c; cur += c; continue; }
      if (c === '(' || c === '[' || c === '{') depth++;
      else if (c === ')' || c === ']' || c === '}') depth--;
      if (c === ',' && depth === 0) { parts.push(cur); cur = ''; continue; }
      cur += c;
    }
    if (cur.trim()) parts.push(cur);
    return parts;
  }

  function runScripts(codes) {
    codes.forEach((code) => {

      const s = document.createElement('script');
      s.textContent = code;
      document.body.appendChild(s);
      s.remove(); // já correu — não precisa de ficar pendurado no DOM
    });
  }

  // ── Scripts partilhados MAS não universais ──────────────────────
  // Nem todas as páginas carregam o mesmo conjunto de <script src>:
  // media-compress.js/image-editor.js (novoproduto/my-products/anuncio/
  // chat/my-bazar/historia), video-editor.js (historia/newreels) e
  // maps.js (my-bazar/checkout/bazar) só existem nas páginas que
  // precisam deles. Como esta navegação SPA nunca faz reload completo,
  // ir de uma página SEM um desses scripts para uma que precisa dele
  // (ex.: home.html → novoproduto.html) deixava `window.MediaCompress`/
  // `openImageEditor`/etc. por definir — upload de fotos ficava sem
  // compressão em silêncio, e abrir o editor de foto rebentava com
  // "openImageEditor is not defined". Corrige carregando aqui, ANTES
  // dos scripts inline da página, qualquer <script src> que o HTML de
  // destino tenha e o documento actual ainda não.
  function normalizeSrc(src) {
    try { return new URL(src, location.href).pathname; } catch { return src.split('?')[0]; }
  }
  function currentlyLoadedSrcs() {
    return new Set(Array.from(document.querySelectorAll('script[src]')).map((s) => normalizeSrc(s.getAttribute('src'))));
  }
  function loadScript(src) {
    return new Promise((resolve) => {
      const s = document.createElement('script');
      s.src = src;
      s.onload = () => resolve();
      s.onerror = () => resolve(); // não bloqueia a navegação por 1 script a falhar — a página cai para os fallbacks que já tem
      document.body.appendChild(s);
    });
  }
  // Mesmo problema dos scripts, mas para CSS: o router só trocava #main e os
  // <style> soltos — um <link rel="stylesheet"> que só a página de destino
  // tem NUNCA era carregado. Caso real: iniciar sessão → Terminar sessão →
  // index.html por SPA e o hero aparecia sem estilo (ícones/etiquetas em
  // coluna, logo gigante). Carrega aqui, ANTES do swap, qualquer folha local
  // que o documento ainda não tenha (compara pelo caminho, ignora ?v=).
  // Nunca bloqueia: timeout de 4s e onerror resolvem na mesma.
  function loadMissingStyles(hrefs) {
    const have = new Set(Array.from(document.querySelectorAll('link[rel="stylesheet"]'))
      .map((l) => normalizeSrc(l.getAttribute('href') || '')));
    const jobs = (hrefs || []).filter((h) => !have.has(normalizeSrc(h))).map((h) => new Promise((resolve) => {
      const l = document.createElement('link');
      l.rel = 'stylesheet';
      l.href = h;
      const done = () => resolve();
      l.onload = done; l.onerror = done;
      setTimeout(done, 4000);
      document.head.appendChild(l);
      have.add(normalizeSrc(h));
    }));
    return jobs.length ? Promise.all(jobs) : Promise.resolve();
  }
  async function loadMissingScripts(pageScriptSrcs) {
    const loaded = currentlyLoadedSrcs();
    const missing = pageScriptSrcs.filter((src) => !loaded.has(normalizeSrc(src)));
    // Sequencial, não Promise.all: alguns destes scripts assumem que os
    // outros partilhados (core.js, api.js) já correram — mantém a mesma
    // ordem em que apareceriam num <head>/<body> carregado de raiz.
    for (const src of missing) { await loadScript(src); }
  }

  async function fetchHtml(url) {
    if (htmlCache.has(url)) return htmlCache.get(url);
    // Accept:text/html faz o sw.js tratar isto como navegação (rede primeiro,
    // só cai para cache se estiver offline) — a mesma frescura de sempre que
    // um reload completo teria, em vez da via stale-while-revalidate usada
    // para pedidos genéricos.
    const res = await fetch(url, { credentials: 'include', headers: { Accept: 'text/html' } });
    if (!res.ok) throw new Error('spa-router: fetch falhou (' + res.status + ')');
    const text = await res.text();
    htmlCache.set(url, text);
    return text;
  }

  // ── Transições estilo app nativa / Facebook ──────────────────────────
  // • entrar numa página (forward): a nova desliza da direita por cima, a antiga recua em paralaxe;
  // • voltar (back): inverso — a actual sai para a direita e revela a anterior;
  // • trocar de separador da barra inferior (Início/Explorar/Chat/Perfil): fade curto, sem deslize
  //   (no Facebook os separadores não "empurram", trocam no sítio).
  // Antes só o caminho lento (com fetch) animava; o "voltar"/separador instantâneo (cache) cortava seco.
  const TAB_FILES = new Set(['home.html', 'explorar.html', 'chat.html', 'pessoa.html']);
  function vtKind(isBack, targetFile) {
    if (TAB_FILES.has(displayedFile) && TAB_FILES.has(targetFile)) return 'tab';
    return isBack ? 'back' : 'forward';
  }
  async function runTransition(apply, kind) {
    const reduced = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
    // Gesto de voltar com o dedo (app.js): a página já deslizou sozinha — sem 2.ª animação e
    // com o #main reposto na posição certa antes de entrar o conteúdo anterior.
    const skip = !!window.__bzSkipVT;
    if (skip) window.__bzSkipVT = false;
    const base = apply;
    apply = () => {
      const m = document.getElementById('main');
      if (m && m.style.transform) { m.style.transition = ''; m.style.transform = ''; m.style.boxShadow = ''; m.style.willChange = ''; }
      base();
    };
    if (skip || !document.startViewTransition || reduced) { apply(); return; }
    const root = document.documentElement;
    root.classList.remove('vt-tab', 'vt-back', 'vt-forward');
    root.classList.add('vt-' + kind);
    const tr = document.startViewTransition(apply);
    // Ronda 162 — navegar depressa (dois toques seguidos / voltar duas vezes) salta a transição anterior e
    // `ready`/`finished` rejeitam com "Transition was skipped": sem este catch ficava um erro por tratar.
    try { tr.ready && tr.ready.catch(() => {}); } catch (_) {}
    tr.finished.catch(() => {}).finally(() => root.classList.remove('vt-tab', 'vt-back', 'vt-forward'));
    // updateCallbackDone (DOM já trocado) em vez de ready (animação já montada): os scripts da
    // página e os pedidos de dados arrancam logo, em paralelo com a animação.
    await (tr.updateCallbackDone || tr.ready).catch(() => {});
  }

  async function navigate(url, opts) {
    opts = opts || {};
    const replace = !!opts.replace;
    const isBack = opts.direction === 'back';
    const path = url.split('?')[0];
    const targetFile = resolveFile(path);

    // ── Pilha: não repetir páginas / atualizar a atual (Ronda 116) ──
    if (!replace && !isBack && !opts.noDedupe) {
      if (navKey(url) === navKey(location.href)) {
        // Já estás aqui (ex.: tocar em "Home" estando na Home): atualiza em vez de empilhar outra entrada.
        invalidate(url);
        try { window.scrollTo({ top: 0, behavior: 'smooth' }); } catch (e) { window.scrollTo(0, 0); }
        return navigate(url, { replace: true, fresh: true, noDedupe: true });
      }
      const off = dedupeOffset(url, targetFile);
      if (off < 0) { history.go(off); return; }          // o popstate trata de mostrar a página (cache viva)
    }

    // Fallback total: página actual ou destino não convertida ainda →
    // comportamento normal, sem qualquer tentativa de SPA.
    if (!isSpaPage(currentFile()) || !isSpaPage(targetFile)) {
      window.location.href = url;
      return;
    }

    // ── Atalho: voltar atrás para uma página ainda em cache viva ──
    // Só se aplica a navegação "para trás" (botão/gesto Android, ou
    // history.back() de dentro da app) — um link normal (forward) pede
    // sempre a versão fresca, para nunca mostrar dados desactualizados
    // sem o utilizador ter pedido explicitamente para voltar. Sem
    // fetch, sem re-correr scripts: zero reload, zero listeners/
    // componentes duplicados, feed e scroll exactamente como ficaram.
    const _tabCached = !isBack && !opts.fresh && TAB_RESTORE_FILES.has(targetFile) && domCache.get(url);
    const restoreTab = !!(_tabCached && _tabCached.t && (Date.now() - _tabCached.t) < TAB_RESTORE_MAX_AGE);
    if (_tabCached && !restoreTab) dcDel(url); // demasiado antiga — começa de novo
    if ((isBack || restoreTab) && domCache.has(url)) {
      const cached = domCache.get(url);
      const main = document.getElementById('main');
      if (main) {
        // Ronda 74 — este atalho (síncrono, sem fetch) nunca participava
        // no contador navSeq usado mais abaixo para descartar respostas
        // fora de ordem. Cenário real: A → toca num link para B (sem
        // domCache, entra no caminho lento e fica à espera do fetch) →
        // antes de resolver, prime "voltar" para C (que TEM domCache,
        // atalho instantâneo, cai aqui). Sem este incremento, quando o
        // fetch de B finalmente resolvia, o seu mySeq ainda batia certo
        // com navSeq (nunca tinha mudado) e B substituía C no ecrã —
        // ecrã a mostrar a página errada, com o histórico já apontando
        // para C. Incrementar aqui invalida qualquer navegação lenta
        // ainda pendente, tal como o caminho lento já faz entre si.
        navSeq++;
        const _leftReady = markLeave();
        const _bodyBefore = document.body.className; // ANTES de as páginas/o router limparem classes
        document.dispatchEvent(new CustomEvent('bz:spa-leave', { detail: { from: currentFile(), to: targetFile } }));
        // Rede de segurança: qualquer painel/sheet que tenha bloqueado o
        // scroll do body (ex.: Bazares.BottomSheet em products.html/
        // bazars.html) já teve, na linha acima, a sua oportunidade de se
        // fechar sozinho. Isto garante que NENHUMA navegação SPA — nem
        // as de componentes futuros que se esqueçam de limpar o seu
        // próprio estado — deixa a app inteira com o scroll preso.
        document.body.style.overflow = ''; document.documentElement.style.overflow = ''; document.body.classList.remove('reels-fullscreen', 'pp-open', 'sidebar-open', 'bz-scroll-locked', 'pg-welcome', 'bz-keyboard-open');
        // O swap inteiro (incl. cacheCurrentPage, que esvazia o #main) corre DENTRO da transição:
        // senão a imagem "antiga" da animação já seria uma página em branco.
        const _kind = vtKind(isBack, targetFile);
        const doRestore = () => {
          if (_leftReady) cacheCurrentPage(_bodyBefore); // guarda a página que se está a abandonar, para um "avançar" a seguir também ser instantâneo (só se já tinha acabado de arrancar)

          main.innerHTML = '';
          main.appendChild(cached.node);
          document.title = cached.title;
          applyHeadStyles(cached.headStyles);
          restoreChrome(cached.chrome);
          SEO_TAGS.forEach(([sel, attr]) => {
            const val = cached.seo[sel];
            if (val == null) return;
            const el = document.querySelector(sel);
            if (el) el.setAttribute(attr, val);
          });
          document.querySelectorAll('head script[type="application/ld+json"]').forEach((s) => s.remove());
          (cached.jsonLdBlocks || []).forEach((code) => {
            const s = document.createElement('script');
            s.type = 'application/ld+json';
            s.textContent = code;
            document.head.appendChild(s);
          });

          if (replace) history.replaceState({ spa: true, url }, '', url);
          else history.pushState({ spa: true, url }, '', url);
          displayedFile = targetFile;
          displayedUrl = url;
          domCache.delete(url); // consumida — volta a ser gerada com posição actual quando se sair outra vez daqui
          window.__bzPageReady = true; // só entram em cache páginas já prontas

          // O CSS global tem html{scroll-behavior:smooth}: um scrollTo normal
          // faria a página "deslizar" do topo até à posição guardada à vista
          // do utilizador. Aqui a reposição tem de ser instantânea (a página
          // já esteve lá), por isso desliga-se o smooth só neste salto.
          const _de = document.documentElement;
          const _prevSb = _de.style.scrollBehavior;
          _de.style.scrollBehavior = 'auto';
          window.scrollTo(cached.scrollX, cached.scrollY);
          _de.style.scrollBehavior = _prevSb;
          // Ronda 162 — religa observers/tickers/listeners que a página desligou ao sair e repõe media.
          document.dispatchEvent(new CustomEvent('bz:page-thaw', { detail: { url, file: targetFile } }));
          document.dispatchEvent(new CustomEvent('bazares:sparestore', { detail: { url } }));
          document.dispatchEvent(new CustomEvent('bazares:spanavigate', { detail: { url } }));
        };
        await runTransition(doRestore, _kind);
        return;
      }
      // Sem #main na página actual (não deveria acontecer) — cai para o fluxo normal abaixo.
    }

    const mySeq = ++navSeq;
    if (window.Bazares && Bazares.Loading) Bazares.Loading.nav.start();

    try {
      const html = await fetchHtml(url);
      if (mySeq !== navSeq) return; // o utilizador já navegou de novo entretanto — descarta esta resposta

      const { mainHTML, title, seo, jsonLdBlocks, headStyles, pageStyleLinks, scriptCodes, pageScriptSrcs, guard } = extractParts(html);

      // Guarda de acesso corre ANTES do swap — se falhar, redirecciona
      // sem alguma vez pôr o conteúdo restrito no ecrã (nem por um
      // instante). initPage() da página de destino faria exactamente
      // esta mesma verificação a seguir, mas só depois de já ter sido
      // pintada — aqui evitamos esse intervalo.
      if (guard && window.Bazares && Bazares.RouteGuard) {
        const result = Bazares.RouteGuard.check({ ...guard, url });
        if (!result.ok) {
          const dest = '/' + result.redirect.replace(/^\/+/, '') + (result.params && Object.keys(result.params).length
            ? '?' + new URLSearchParams(result.params).toString() : '');
          navigate(dest, { replace: true });
          return;
        }
      }

      const main = document.getElementById('main');

      // Página de destino sem #main (ainda não segue a convenção) —
      // cai para navegação normal em vez de mostrar algo a meio.
      if (mainHTML === null || !main) {
        window.location.href = url;
        return;
      }

      // CSS de ficheiro que só a página de destino tem (ex.: hero da landing)
      // — tem de estar pronto ANTES do swap, senão o conteúdo aparece sem estilo.
      await loadMissingStyles(pageStyleLinks);
      if (mySeq !== navSeq) return;

      // Ronda 38 — aviso de saída ANTES do swap: um setInterval/
      // IntersectionObserver criado pelo script inline da página que
      // estamos a abandonar (ex: carrossel do explorar.html) fica preso
      // no closure dessa execução e NÃO pára sozinho só por o #main ser
      // substituído — sem este aviso continuaria a correr para sempre
      // em segundo plano, mesmo sem elementos visíveis para actuar.
      // Páginas com esse tipo de estado ouvem 'bz:spa-leave' uma única
      // vez e fazem a sua própria limpeza (clearInterval/disconnect).
      const _leftReady2 = markLeave();
      const _bodyBefore2 = document.body.className;
      document.dispatchEvent(new CustomEvent('bz:spa-leave', { detail: { from: currentFile(), to: targetFile } }));
        // Rede de segurança: qualquer painel/sheet que tenha bloqueado o
        // scroll do body (ex.: Bazares.BottomSheet em products.html/
        // bazars.html) já teve, na linha acima, a sua oportunidade de se
        // fechar sozinho. Isto garante que NENHUMA navegação SPA — nem
        // as de componentes futuros que se esqueçam de limpar o seu
        // próprio estado — deixa a app inteira com o scroll preso.
        document.body.style.overflow = ''; document.documentElement.style.overflow = ''; document.body.classList.remove('reels-fullscreen', 'pp-open', 'sidebar-open', 'bz-scroll-locked', 'pg-welcome', 'bz-keyboard-open');
      if (_leftReady2) cacheCurrentPage(_bodyBefore2); // guarda a página que se está a abandonar (ver domCache) — permite um "voltar" instantâneo mais tarde

      // Ronda 41 — View Transitions API (progressiva): as telas dão a
      // sensação de estarem ligadas (crossfade + leve slide com direcção)
      // em vez de trocar de conteúdo a seco. Só corre em browsers com
      // suporte (Chromium/Safari recentes) — nos restantes, cai direto
      // para applySwap() sem qualquer diferença de comportamento. Curta
      // de propósito (usa --dur-base, 0.28s) para não parecer lenta.
      const applySwap = () => {
        main.innerHTML = mainHTML;
        document.title = title;
        applyHeadStyles(headStyles); // ver PAGE_STYLE_MARKER acima — troca o CSS próprio da página

        // SEO — aplica os meta tags estáticos da página de destino.
        SEO_TAGS.forEach(([sel, attr]) => {
          const val = seo[sel];
          if (val == null) return;
          const el = document.querySelector(sel);
          if (el) el.setAttribute(attr, val);
        });
        // Remove todo o JSON-LD do head (dinâmico de produto/loja da
        // página anterior incluído — nunca deve sobreviver à troca) e
        // troca pelo estático da página de destino, se tiver.
        document.querySelectorAll('head script[type="application/ld+json"]').forEach((s) => s.remove());
        jsonLdBlocks.forEach((code) => {
          const s = document.createElement('script');
          s.type = 'application/ld+json';
          s.textContent = code;
          document.head.appendChild(s);
        });
      };

      await runTransition(applySwap, vtKind(isBack, targetFile));

      if (replace) history.replaceState({ spa: true, url }, '', url);
      else history.pushState({ spa: true, url }, '', url);
      displayedFile = targetFile;
      displayedUrl = url;

      // Carrega primeiro qualquer <script src> que esta página precise e a
      // anterior não tinha (ver loadMissingScripts) — só depois corre os
      // scripts inline da página, que já podem contar com eles prontos.
      await loadMissingScripts(pageScriptSrcs);
      // Ronda "revisão final" — bug crítico #2: entre o início desta função
      // e este ponto já houve DOIS `await` (fetchHtml, e agora
      // loadMissingScripts), além do `await transition.ready` acima quando
      // a View Transitions API está disponível. Uma navegação mais rápida
      // (o utilizador tocou noutro link entretanto) já teria incrementado
      // navSeq de novo — sem esta segunda verificação, os scripts inline
      // desta página ANTIGA corriam por cima do #main que já pertence à
      // página NOVA (a que o utilizador realmente está a ver), fazendo com
      // que initPage()/listeners/timers da página errada tomem conta do
      // ecrã. O swap do #main e o pushState desta navegação já aconteceram
      // acima, mas a navegação mais recente vai já ter chamado (ou vai
      // chamar) cacheCurrentPage()+swap outra vez por cima — o que falta
      // proteger é precisamente não deixar ESTA correr scripts/efeitos por
      // cima disso.
      if (mySeq !== navSeq) return;
      runScripts(scriptCodes);

      if (window.Bazares && Bazares.Breadcrumbs) Bazares.Breadcrumbs.setLast(null);
      if (!hasPendingScrollRestore(location.pathname + location.search)) {
        // html{scroll-behavior:smooth} fazia a página nova "deslizar" até ao topo a cada
        // navegação (sensação de lentidão) — aqui o salto tem de ser instantâneo.
        const _deT = document.documentElement, _pT = _deT.style.scrollBehavior;
        _deT.style.scrollBehavior = 'auto';
        window.scrollTo(0, 0);
        _deT.style.scrollBehavior = _pT;
      }
      document.dispatchEvent(new CustomEvent('bazares:spanavigate', { detail: { url, isBack } }));
    } catch (e) {
      // Uma navegação SPA falhada nunca deve deixar a app num estado a
      // meio — cai para navegação normal (o utilizador só sente uma
      // navegação um pouco mais lenta, nunca uma página partida).
      window.location.href = url;
    } finally {
      // Ronda "revisão final" — bug #7 do relatório, verificado contra o
      // código real de Bazares.Loading (core.js): NÃO é um bug. Loading é
      // refcounted (start() incrementa, stop() decrementa, só esconde a
      // barra quando o contador chega a 0) — cada navegação chama sempre
      // exactamente um start() (linha ~488) e exactamente um stop() (aqui),
      // por isso mesmo com navegações sobrepostas o contador nunca fica
      // preso: A→B e A→C dão count=2, e a barra só desaparece quando AMBAS
      // tiverem terminado, esteja a mais lenta em 1º ou 2º lugar. Guardar
      // este stop() por trás de `mySeq === navSeq` (como o relatório
      // sugeria) partiria isto a sério: a navegação stale nunca decrementa
      // o que o seu próprio start() tinha incrementado, e o contador fica
      // preso acima de 0 para sempre — a barra de progresso nunca mais
      // desaparece. Por isso este stop() corre sempre, tal como no
      // original.
      if (window.Bazares && Bazares.Loading) Bazares.Loading.nav.stop();
    }
  }

  // Intercepta cliques em links internos. Só entra em acção quando AMBAS
  // as páginas (actual e destino) estão registadas — caso contrário
  // devolve o click ao comportamento nativo do browser.
  document.addEventListener(
    'click',
    function (e) {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = e.target.closest && e.target.closest('a');
      if (!a) return;
      const href = a.getAttribute('href');
      if (!href || href.indexOf('#') === 0 || a.target === '_blank' || a.hasAttribute('download')) return;

      let url;
      try {
        url = new URL(a.href, location.href);
      } catch (err) {
        return;
      }
      if (url.origin !== location.origin) return;
      // Antes exigia .html no path, o que excluía sempre as rotas
      // bonitas (/product/:slug, /bazar/:slug) do fluxo SPA — agora
      // resolve-se o ficheiro real (resolveFile) e deixa isSpaPage()
      // decidir; um link para algo que não é nenhuma página SPA (API,
      // imagens, ficheiros estáticos) simplesmente não bate em
      // nenhuma entrada de SPA_PAGES/PRETTY_PREFIXES e cai para fora
      // na mesma.
      if (!isSpaPage(currentFile()) || !isSpaPage(resolveFile(url.pathname))) return;

      e.preventDefault();
      navigate(url.pathname + url.search);
    },
    true
  );

  // Ronda 31 — correcção crítica: NÃO decidir pela FORMA do history.state
  // (isso ignorava a guarda "Queres sair da app?" ao voltar de uma página
  // SPA para a Home, deixando o exit-confirm de app.js disparar por
  // engano). Decide-se agora por o FICHEIRO REALMENTE MUDAR ou não:
  //   - Ficheiro mudou (navegação real entre páginas): intercepta e
  //     chama stopImmediatePropagation() para o listener de exit-confirm/
  //     overlay de app.js não correr para esta entrada de histórico.
  //   - Mesmo ficheiro (overlay a fechar-se, ou a própria guarda "Queres
  //     sair?" a ser consumida na Home): não mexe em nada — cai sempre
  //     para app.js tratar exactamente como sempre tratou.
  // Capture:true + registado antes de app.js (ordem dos <script> nas
  // páginas) garante que este listener corre primeiro.
  window.addEventListener(
    'popstate',
    function (e) {
      const targetFile = currentFile();
      if (targetFile === displayedFile) return; // mesmo ficheiro — deixa para app.js
      e.stopImmediatePropagation();
      navigate(location.pathname + location.search, { replace: true, direction: 'back' });
    },
    true
  );

  document.addEventListener('DOMContentLoaded', function () {
    displayedFile = currentFile();
    displayedUrl = location.pathname + location.search;
  });

  // Pré-carrega o HTML de uma página (fica em htmlCache, pronto para
  // quando a navegação real acontecer) sem correr scripts nem tocar
  // no DOM. Falha em silêncio — é só uma optimização, nunca deve
  // interromper nada se a rede estiver ocupada/offline.
  function prefetch(url) {
    const file = resolveFile(url.split('?')[0].split('#')[0]);
    if (!isSpaPage(file) || htmlCache.has(url)) return;
    fetchHtml(url).catch(() => {});
  }

  // ── Facebook-like: reage ao DEDO a tocar, não ao dedo a levantar ─────────
  // 1) Pré-carrega a página de destino no touchstart (go('x.html',{...}) ou <a href>) — quando o
  //    toque termina (~80–150ms depois) o HTML já está em cache e a troca é imediata.
  // 2) Realça o elemento tocado logo no touchstart (.bz-press); sai ao levantar, cancelar ou
  //    quando o gesto passa a ser scroll (>8px).
  (function touchFeel() {
    if (!('ontouchstart' in window) && !(navigator.maxTouchPoints > 0)) return;
    const seen = new Set();
    let pressed = null, sx = 0, sy = 0, tmr = 0;

    function targetUrl(el) {
      // Botões com onclick="go(...)" usam URLs "bonitos" — não adivinhamos o destino.
      if (el.getAttribute && el.getAttribute('onclick')) return null;
      if (el.tagName === 'A' && el.getAttribute('href')) {
        try {
          const u = new URL(el.href, location.href);
          if (u.origin === location.origin && /\.html$/.test(u.pathname)) return u.pathname + u.search;
        } catch (_) {}
      }
      return null;
    }
    let pfT = 0;   // pré-carregamento adiado: só corre se o dedo ficar parado (um scroll cancela-o em release())
    function release() { clearTimeout(tmr); clearTimeout(pfT); if (pressed) { pressed.classList.remove('bz-press'); pressed = null; } }

    document.addEventListener('touchstart', (e) => {
      release();
      if (e.touches.length !== 1) return;
      const t = e.target && e.target.closest ? e.target.closest('[onclick],a[href],button,.btn,[role="button"],label') : null;
      if (!t || t.disabled || t.closest('input,textarea,select,video,.pv-track,.bzlb-stage,.reel-scroll')) return;
      sx = e.touches[0].clientX; sy = e.touches[0].clientY;
      const r = t.getBoundingClientRect();
      const big = r.height > 260;                     // cartões/contentores grandes não escurecem ao tocar (só o pré-carregamento)
      pressed = t; if (!big) t.classList.add('bz-press');
      tmr = setTimeout(release, 600);                 // rede de segurança: nunca fica preso
      const url = targetUrl(t);
      // Antes pré-carregava logo no touchstart — mas pousar o dedo para fazer scroll também é um touchstart,
      // e cada cartão tocado pedia o HTML da página de destino à rede a meio do scroll. Agora espera 70 ms.
      if (url && !seen.has(url) && window.BazaresRouter) {
        pfT = setTimeout(() => { if (seen.has(url)) return; seen.add(url); if (seen.size > 80) seen.clear(); try { prefetch(url); } catch (_) {} }, 70);
      }
    }, { passive: true, capture: true });
    document.addEventListener('touchmove', (e) => {
      if (!pressed) return;
      const t0 = e.touches[0];
      if (Math.abs(t0.clientX - sx) > 8 || Math.abs(t0.clientY - sy) > 8) release();
    }, { passive: true, capture: true });
    ['touchend', 'touchcancel'].forEach((ev) => document.addEventListener(ev, () => { setTimeout(release, 70); }, { passive: true, capture: true }));
    document.addEventListener('scroll', release, { passive: true, capture: true });
  })();

  // Ronda 162 — diagnóstico (PageLife.stats / painel bz_perf)
  function stats() { return { cached: domCache.size, protectedPages: Array.from(domCache.values()).filter((v) => v.protect).length, urls: Array.from(domCache.keys()) }; }
  return { register, navigate, isSpaPage, currentFile, prefetch, invalidate, invalidateForMutation, stats };
})();
