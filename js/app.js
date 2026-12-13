/* ============================================================
   SOKOFY — Auth, Session, Shared Utilities (vanilla JS)
============================================================ */
'use strict';

// ─── DESLIGAR PINCH-ZOOM DA PÁGINA ─────────────────────────────
// O <meta viewport> (maximum-scale=1,user-scalable=no) e o CSS
// (touch-action:manipulation) não chegam sozinhos: o Safari/iOS
// ignora de propósito esses dois desde 2016 (decisão de
// acessibilidade da Apple, permanente — não é bug, não vai voltar a
// funcionar por essa via). O pinch-zoom no iOS dispara os eventos
// proprietários `gesturestart`/`gesturechange` do WebKit — travamos
// aí. No Android/Chrome não há esses eventos, mas o zoom de dois
// dedos passa por `touchmove` com 2+ toques em simultâneo — travamos
// esse caso também. O scroll normal (1 dedo) não é afectado.
document.addEventListener('gesturestart', (e) => e.preventDefault());
document.addEventListener('gesturechange', (e) => e.preventDefault());
// (Android) O zoom de dois dedos já é bloqueado por `touch-action: pan-x pan-y` em html/body (css/style.css).
// Um listener `touchmove` não-passivo no document obrigava o scroll a esperar pelo JS a cada movimento — removido.

// ─── SESSION ────────────────────────────────────────────────────
// Pista local e não-sensível (não é o token — só diz "já esteve
// autenticado neste navegador"). Permite saltar por completo o pedido
// de /auth/refresh para visitantes novos, que é o caso mais comum na
// primeira visita — a página deixa de "esperar pela rede" para pintar.
const SESSION_HINT_KEY = 'bz_had_session';
try{ if (localStorage.getItem('bz_motion') === 'reduced') document.documentElement.setAttribute('data-motion-reduced',''); }catch(e){}
const hadSessionBefore = () => { try { return localStorage.getItem(SESSION_HINT_KEY) === '1'; } catch { return true; } };
const markSessionHint  = (on) => { try { on ? localStorage.setItem(SESSION_HINT_KEY,'1') : localStorage.removeItem(SESSION_HINT_KEY); } catch {} };

const Session = {
  _user: null,

  get user() { return this._user; },

  async bootstrap() {
    // Pedido do Darwin: navegação lenta entre páginas (Home→Explorar,
    // Explorar→Mensagens...). Causa encontrada: initPage() chama
    // bootstrap() em TODA navegação — inclusive SPA, sem reload — e
    // isto fazia sempre um POST /auth/refresh pela rede antes de
    // continuar a renderizar a página seguinte, mesmo sendo a MESMA
    // sessão já confirmada há segundos na página anterior. app.js (e
    // por isso o objecto Session) só é carregado UMA vez — sobrevive
    // intacto entre navegações SPA, o router só troca o #main — por
    // isso essa segunda (terceira, quarta...) chamada de rede por
    // navegação era sempre desperdício puro, e o utilizador sentia
    // esse atraso a cada troca de página. Só vale a pena perguntar ao
    // servidor num carregamento a sério desta aba (F5, abrir a app de
    // novo); dentro da mesma sessão SPA o que já sabemos continua
    // válido — login()/logout()/o 401→bazares:unauthorized já mantêm
    // _user actualizado sozinhos sempre que algo muda a sério, e o
    // apiRequest() já faz o seu próprio refresh silencioso quando uma
    // chamada real precisar (ver api.js).
    // Quebra do body (corrida de arranque): se o utilizador saía da Home ANTES
    // do bootstrap acabar, a página seguinte chamava bootstrap() e recebia logo
    // `_user = null` (porque `_bootstrapped` já era true mas o pedido ainda
    // estava em voo) — o guard via "sem sessão" e mandava para o login ou
    // pintava a página sem utilizador. Agora quem chega a meio espera pelo
    // MESMO pedido em vez de ler um estado ainda por preencher.
    if (this._bootPromise) return this._bootPromise;
    if (this._bootstrapped) return this._user;
    this._bootstrapped = true;
    this._bootPromise = this._doBootstrap();
    try { return await this._bootPromise; }
    finally { this._bootPromise = null; }
  },

  async _doBootstrap() {
    // Sem pista de sessão anterior — não vale a pena tentar /auth/refresh.
    // Poupa uma volta de rede inteira em toda visita de convidado.
    this._bootNetworkError = false;
    if (!hadSessionBefore()) { this._user = null; return null; }
    try {
      const res = await api.post('/auth/refresh');
      if (res?.data?.accessToken) {
        setAccessToken(res.data.accessToken);
        // O /auth/refresh já devolve o utilizador — evita um segundo
        // pedido a /auth/me em cada carregamento de página autenticado.
        if (res.data.user) {
          this._user = bzNormUser(res.data.user);
        } else {
          const me = await api.get('/auth/me');
          this._user = bzNormUser(me?.data?.user || null);
        }
        markSessionHint(true);
      }
    } catch (err) {
      if (err && err.status === 401) { this._user = null; markSessionHint(false); }
      else { this._bootNetworkError = true; }
      // Falha de rede/servidor (err.networkError, timeout, 5xx, etc.):
      // não mexe em _user nem no hint — pode muito bem ser só a app a
      // acordar sem rede ainda pronta. Mantém a pista para o próximo
      // bootstrap voltar a tentar em vez de desistir para sempre.
    }
    finally { if (window.Bazares?.State) Bazares.State.set('user', this._user); }
    return this._user;
  },

  async login(email, password) {
    const res = await api.post('/auth/login', { email, password });
    if (res?.data?.accessToken) setAccessToken(res.data.accessToken);
    // /auth/login já devolve o utilizador — usa-o de imediato em vez de
    // esperar por mais um pedido a /auth/me antes de poder navegar.
    this._user = bzNormUser(res?.data?.user || null);
    markSessionHint(true);
    if (window.Bazares?.State) Bazares.State.set('user', this._user);
    return this._user;
  },

  // Login social (Google / Facebook / Apple). `endpoint` é 'google',
  // 'facebook' ou 'apple'; `body` é o token que o respectivo SDK devolveu.
  async socialLogin(endpoint, body) {
    const res = await api.post(`/auth/${endpoint}`, body);
    if (res?.data?.accessToken) setAccessToken(res.data.accessToken);
    this._user = bzNormUser(res?.data?.user || null);
    markSessionHint(true);
    if (window.Bazares?.State) Bazares.State.set('user', this._user);
    return this._user;
  },

  async logout(_fromOtherTab = false) {
    if (!_fromOtherTab) {
      try { await api.post('/auth/logout'); } catch {}
      AuthSync.broadcastLogout();
    }
    setAccessToken(null);
    clearRefreshToken();
    markSessionHint(false);
    this._user = null;
    if (window.Bazares?.State) {
      Bazares.State.set('user', null);
      // Ronda 74 — unreadNotif/unreadChat ficam persistidos (localStorage,
      // ver Bazares.State.sync) para pintar o badge já correcto ao abrir
      // uma página nova, sem esperar pela rede. Mas isso significa que,
      // num telemóvel partilhado, a próxima pessoa a entrar via via
      // brevemente a contagem de notificações/chat da conta anterior,
      // até o primeiro pedido real corrigir. Repor a 0 aqui evita esse
      // instante — refreshNotifDot()/refreshChatBadge() da conta nova
      // corrigem por cima assim que a página seguinte carregar.
      Bazares.State.set('unreadNotif', 0);
      Bazares.State.set('unreadChat', 0);
    }
  },

  // "Terminar todas as sessões" (todos os dispositivos, incluindo este)
  // — mesma limpeza local de logout(), só muda o endpoint chamado.
  async logoutAll() {
    await api.post('/auth/logout-all');
    AuthSync.broadcastLogout();
    setAccessToken(null);
    clearRefreshToken();
    markSessionHint(false);
    this._user = null;
    if (window.Bazares?.State) {
      Bazares.State.set('user', null);
      Bazares.State.set('unreadNotif', 0);
      Bazares.State.set('unreadChat', 0);
    }
  },

  isLoggedIn() { return !!this._user; },
  isRole(...roles) { return roles.includes(this._user?.role); },
  // CONTA ÚNICA: qualquer pessoa com sessão compra E vende — sem limitações por tipo de conta.
  canBuy() { return !!this._user; },
  canSell() { return !!this._user; }
};

// Mesma regra para quem só tem o objecto utilizador à mão.
function bzCanBuy(u) { return !!u; }
function bzCanSell(u) { return !!u; }
// Contas antigas ainda marcadas BUYER passam a SELLER no cliente (o servidor faz o mesmo
// na migração `conta_unica`); assim nenhuma sessão em cache fica presa com o papel antigo.
function bzNormUser(u) { if (u && u.role === 'BUYER') u.role = 'SELLER'; return u; }
// `const Session` acima é um binding léxico do topo do script — NUNCA
// vira propriedade de `window` sozinho (ao contrário de `var`/function
// declarations). Vários sítios do código (BazaresRouter em spa-router.js
// antes de trocar de página, Bazares.RouteGuard.check/can em runtime.js,
// e o tracking de utilizador em analytics.js) leem `window.Session` como
// forma de aceder à sessão SEM já terem o objecto `user` à mão. Sem esta
// linha, `window.Session` era sempre `undefined`, e todos esses sítios
// tratavam SEMPRE o visitante como "sem sessão" — mesmo estando
// autenticado. Era isto que fazia o router mandar de volta para
// login.html ao navegar para qualquer página que exigisse sessão,
// mesmo com o utilizador já com sessão iniciada (bug crítico de
// navegação — Fase 1, bug #1/#2).
window.Session = Session;

// Pedido do Darwin: "a sessão nunca deve terminar" (como no Facebook) —
// isto só corre quando o SERVIDOR já confirmou que o refresh token está
// mesmo inválido (ver api.js — falha de rede não chega aqui). Mesmo
// assim, deixou de EXPULSAR a pessoa a meio do que estava a fazer:
// antes, qualquer 401 residual (incluindo respostas de rotas com
// optionalAuth, que um visitante sem sessão recebe a toda a hora)
// disparava um toast alarmante + go('login.html') e arrancava-a do
// ecrã actual. Agora só limpa o estado local em silêncio — se a
// próxima acção precisar mesmo de sessão, o RouteGuard normal (já
// usado em toda a app) pede login nesse momento, sem interromper nada
// antes disso.
let _sessionEndedHandled = false;
document.addEventListener('bazares:unauthorized', () => {
  Session._user = null;
  setAccessToken(null);
  if (window.Bazares?.State) Bazares.State.set('user', null);
  // O SERVIDOR confirmou que a sessão terminou (não é falha de rede). Se a página atual exige login, "Tentar outra vez"
  // nunca poderia resultar: avisa e leva ao login, voltando a esta página depois de entrar.
  if (_sessionEndedHandled || !window.__bzPageAuth || !window.__bzPageAuth.requireAuth) return;
  _sessionEndedHandled = true;
  try { toast('A sua sessão expirou. Inicie sessão novamente para continuar.', 'warn'); } catch (_) {}
  const next = location.pathname.split('/').pop() + location.search;
  Bazares.pageTimeout.set(() => { _sessionEndedHandled = false; go('login.html', { next }); }, 1600);
});

// ─── SINCRONIZAÇÃO ENTRE ABAS/SEPARADORES ──────────────────────
// Ao terminar sessão numa aba, todas as outras abas abertas do Sokofy
// devem terminar sessão também (sem isto, uma aba antiga continuava
// autenticada e a fazer pedidos até o token expirar sozinho). Usa
// BroadcastChannel onde existe; cai para o evento 'storage' do
// localStorage (dispara nas OUTRAS abas, não na que escreveu) em
// navegadores mais antigos que não têm BroadcastChannel.
const AUTH_SYNC_KEY = 'bz_logout_ping';
const AuthSync = {
  _bc: null,
  init() {
    try {
      if ('BroadcastChannel' in window) {
        this._bc = new BroadcastChannel('bazares_auth');
        this._bc.onmessage = (ev) => { if (ev.data === 'logout') this._onRemoteLogout(); };
        return;
      }
    } catch {}
    // Fallback sem BroadcastChannel.
    window.addEventListener('storage', (ev) => {
      if (ev.key === AUTH_SYNC_KEY && ev.newValue) this._onRemoteLogout();
    });
  },
  broadcastLogout() {
    try { this._bc?.postMessage('logout'); } catch {}
    try { localStorage.setItem(AUTH_SYNC_KEY, String(Date.now())); } catch {}
  },
  _onRemoteLogout() {
    if (!Session.isLoggedIn() && !getAccessToken()) return; // já sem sessão nesta aba
    Session.logout(true);
    const cur = location.href;
    if (!cur.includes('login.html') && !cur.includes('register.html')) go('login.html');
  }
};
AuthSync.init();

// ─── ESTADO DA LIGAÇÃO (online/offline) ────────────────────────
// Aviso simples e global quando o telemóvel perde/recupera ligação —
// útil sobretudo em zonas com rede móvel instável, para o utilizador
// perceber porque é que uma acção não está a responder, em vez de
// pensar que a app está avariada.
window.addEventListener('offline', () => {
  // Sinal do browser é só um empurrão para verificar já — não confia
  // cegamente nele nem no 'online' (ver Bazares.Connectivity abaixo).
  Bazares?.Connectivity?.checkNow();
});
window.addEventListener('online', () => {
  Bazares?.Connectivity?.checkNow();
});

// ─── NAVIGATION ─────────────────────────────────────────────────
// Véu de transição — um <div> a cobrir o ecrã na cor de fundo,
// criado uma única vez e reutilizado. go() acende-o antes de mudar
// de página, para o corte da navegação MPA (window.location.href)
// ficar suave em vez de um flash branco/brusco. Ver .pt-veil (CSS).
function _ptVeil() {
  let v = document.getElementById('pt-veil');
  if (!v) {
    v = document.createElement('div');
    v.id = 'pt-veil';
    v.className = 'pt-veil';
    document.body.appendChild(v);
  }
  return v;
}

// O antigo profile.html foi eliminado: o perfil é a pessoa.html (como no Facebook).
// Links antigos (notificações do servidor, atalhos, histórico) continuam a funcionar.
function _bzLegacyPage(page, params) {
  if (typeof page === 'string' && /^\/?profile(\.html)?$/.test(page.split('?')[0])) return ['pessoa.html', params];
  return [page, params];
}
// Abre uma secção do ecrã "Mais funções" (mais.html) directamente.
function goMais(id) { try { sessionStorage.setItem('bz_mais_goto', id); } catch (e) {} go('mais.html'); }
window.goMais = goMais;

function go(page, params = {}) {
  [page, params] = _bzLegacyPage(page, params);
  const pretty = prettyUrl(page, params);
  const qs = pretty
    ? ''
    : Object.keys(params).length
      ? '?' + new URLSearchParams(params).toString()
      : '';
  // SEMPRE um path absoluto (começa com "/"). Sem o "/" aqui, `page + qs`
  // era um URL RELATIVO (ex.: "checkout.html?id=123") — funcionava por
  // acaso em páginas "planas" (/product.html), mas ao navegar a partir de
  // uma rota bonita sem "/" final (ex.: /product/algum-slug, /bazar/xyz,
  // /categoria/moda) o browser resolvia-o relativo a esse "directório"
  // (/product/checkout.html?id=123 em vez de /checkout.html?id=123).
  // Esse path não existe no servidor, e o fallback de SPA/404 devolvia a
  // home — daí "Encomendar", "Ver como visitante" e vários outros botões
  // clicados a partir de páginas de produto/loja caírem sempre na home
  // em vez de irem para o destino certo. Era este o "grande erro no
  // redireccionamento go()".
  const url = pretty || ('/' + page.replace(/^\/+/, '') + qs);

  // Se o router SPA estiver carregado nesta página E tanto a página
  // actual como o destino já tiverem sido convertidas (fase 2, página a
  // página), navega sem reload. Em qualquer outro caso — router ausente,
  // ou uma das duas páginas ainda não migrada — cai exactamente no
  // comportamento de sempre (véu + location.href), sem qualquer mudança
  // de comportamento para páginas ainda não convertidas.
  if (window.BazaresRouter && BazaresRouter.isSpaPage(BazaresRouter.currentFile()) && BazaresRouter.isSpaPage(page.split('?')[0])) {
    BazaresRouter.navigate(url);
    return;
  }

  const veil = _ptVeil();
  veil.classList.add('show');
  // Um frame para o browser pintar o véu antes de largar a página —
  // sem isto o fade nunca chega a ser visto (a navegação começa antes
  // do repaint).
  requestAnimationFrame(() => requestAnimationFrame(() => {
    window.location.href = url;
  }));
}

// Destino específico para quando não há histórico de navegação (ex: link
// direto/recarregar a página) — sem isto, essas duas páginas cairiam
// genericamente na home em vez do ecrã-mãe que faz sentido para elas.
const GOBACK_FALLBACK = { 'novoproduto.html': 'my-products.html', 'order-detail.html': 'my-orders.html' };
// Ronda "revisão final" — bug #5: `history.length > 1` só diz que a ABA
// tem várias entradas — não diz que a entrada IMEDIATAMENTE anterior
// pertence ao Sokofy. Ex.: link directo do Google para /product/abc
// pode chegar com history.length alto (o histórico do browser de antes
// de abrir o link), e history.back() mandava o utilizador de volta para
// o Google/resultado de pesquisa em vez do fallback (home.html).
// Duas formas de saber que a entrada anterior é mesmo da app:
//   1. Esta página foi alcançada via push do BazaresRouter (SPA) — nesse
//      caso a entrada anterior é, por construção, o que estava visível
//      antes deste push (sempre dentro da app, mesmo que o ecrã anterior
//      a esse é que tenha vindo de fora).
//   2. Esta página foi carregada de raiz (sem SPA) mas o referrer é do
//      próprio domínio — só é fiável para a entrada imediatamente
//      anterior, que é exactamente o que goBack() precisa de saber.
// Se nenhuma das duas se verificar, é a PRIMEIRA página da app nesta
// janela/aba e a entrada anterior é externa — cai sempre no fallback.
function canGoBackSafely() {
  if (history.state && history.state.spa === true) return true;
  try {
    return !!(document.referrer && new URL(document.referrer).origin === location.origin);
  } catch (e) { return false; }
}
async function goBack() {
  if (_bzDirty) {
    const ok = await confirmDialog('Tem alterações não guardadas nesta página.', {
      title: 'Sair sem guardar?',
      confirmLabel: 'Sair sem guardar',
      cancelLabel: 'Continuar a editar',
      danger: true
    });
    if (!ok) return;
    _bzDirty = false;
  }
  if (canGoBackSafely()) history.back();
  else go(GOBACK_FALLBACK[location.pathname.split('/').pop()] || 'home.html');
}

// ─── Deslizar do bordo esquerdo para voltar atrás ───────────────────────
// Só em modo app (PWA instalada), onde o browser não oferece o gesto.
// Começa nos 22px do bordo, ignora rolagem vertical e janelas abertas.
(function () {
  if (window.__bzSwipeBack) return; window.__bzSwipeBack = 1;
  const standalone = (window.matchMedia && matchMedia('(display-mode: standalone)').matches) || navigator.standalone;
  if (!standalone) return;
  // Ronda 156 — como no Facebook/iOS: a página SEGUE o dedo (translateX do #main com sombra na borda) e,
  // ao largar a mais de 1/3 do ecrã, termina o deslize e volta; senão regressa à posição. Antes só
  // aparecia uma bolinha com seta e a página saltava no fim. O deslize do próprio gesto substitui a
  // animação de "voltar" do router (window.__bzSkipVT), para não animar duas vezes.
  const EDGE = 22;
  let sx = 0, sy = 0, on = false, drag = false, dxNow = 0, main = null;
  const clear = () => {
    if (!main) return;
    main.style.transition = ''; main.style.transform = ''; main.style.boxShadow = ''; main.style.willChange = '';
  };
  const snapBack = () => {
    if (!main) return;
    const m = main;
    m.style.transition = 'transform .2s cubic-bezier(.22,.8,.2,1), box-shadow .2s';
    m.style.transform = 'translateX(0)'; m.style.boxShadow = '0 0 0 rgba(0,0,0,0)';
    setTimeout(() => { if (main === m && !drag) clear(); }, 230);
  };
  document.addEventListener('touchstart', (e) => {
    on = false; drag = false;
    if (e.touches.length !== 1 || e.touches[0].clientX > EDGE) return;
    if (document.getElementById('modal-root')?.children.length) return;
    if (document.body.classList.contains('reels-fullscreen') || document.body.classList.contains('pp-open')) return;
    main = document.getElementById('main');
    if (!main) return;
    sx = e.touches[0].clientX; sy = e.touches[0].clientY; on = true; dxNow = 0;
  }, { passive: true });
  document.addEventListener('touchmove', (e) => {
    if (!on) return;
    const dx = e.touches[0].clientX - sx, dy = Math.abs(e.touches[0].clientY - sy);
    if (!drag) {
      if (dy > Math.max(18, dx * 0.6)) { on = false; return; }   // era scroll vertical
      if (dx < 10) return;
      drag = true;
      main.style.transition = 'none'; main.style.willChange = 'transform';
      main.style.boxShadow = '-12px 0 28px rgba(0,0,0,.2)';
    }
    dxNow = Math.max(0, dx);
    main.style.transform = 'translateX(' + dxNow + 'px)';
  }, { passive: true });
  const finish = (cancel) => {
    if (!on) return;
    on = false;
    if (!drag) return;
    drag = false;
    const m = main;
    const far = !cancel && dxNow >= Math.min(130, window.innerWidth * 0.33);
    if (far && typeof canGoBackSafely === 'function' && canGoBackSafely() && !_bzDirty) {
      m.style.transition = 'transform .17s cubic-bezier(.22,.8,.2,1)';
      m.style.transform = 'translateX(100%)';
      setTimeout(() => {
        window.__bzSkipVT = true;
        goBack();
        // rede de segurança: se a navegação não acontecer (nada para trás), a página volta
        setTimeout(() => { if (window.__bzSkipVT) { window.__bzSkipVT = false; snapBack(); } }, 1200);
      }, 170);
    } else {
      snapBack();
      if (far) goBack();   // há alterações por guardar → goBack() mostra a confirmação
    }
  };
  document.addEventListener('touchend', () => finish(false), { passive: true });
  document.addEventListener('touchcancel', () => finish(true), { passive: true });
})();

// ─── Guarda de alterações não guardadas (Plano robustez, item 10) ───────
// Opt-in por página: chamar watchUnsaved('#seletor-dos-campos') depois de
// desenhar o formulário. Marca _bzDirty ao primeiro input/change; goBack()
// acima já verifica _bzDirty antes de sair (cobre botão "Voltar" do topbar,
// "Cancelar" e o botão físico Android). beforeunload cobre fechar a
// aba/app. Páginas que nunca chamam watchUnsaved() não são afectadas —
// _bzDirty fica sempre false, goBack() comporta-se exactamente como antes.
let _bzDirty = false;
let _bzUnloadBound = false;
function watchUnsaved(selector) {
  _bzDirty = false;
  document.querySelectorAll(selector).forEach(el => {
    const mark = () => { _bzDirty = true; };
    el.addEventListener('input', mark, { passive: true });
    el.addEventListener('change', mark, { passive: true });
  });
  if (!_bzUnloadBound) {
    _bzUnloadBound = true;
    window.addEventListener('beforeunload', (e) => {
      if (!_bzDirty) return;
      e.preventDefault();
      e.returnValue = '';
    });
  }
}
function markUnsavedClean() { _bzDirty = false; }

// ─── MEMÓRIA DE LISTAGEM (voltar sem perder a posição) ─────────────
// Guarda scroll + filtros de uma página de listagem em sessionStorage.
// É "consumido" (apagado) assim que é lido, para só se aplicar na volta
// imediata a seguir a abrir um item — uma visita nova à mesma página
// não é afectada.
try { history.scrollRestoration = 'manual'; } catch (e) {}
function saveListState(key, state) {
  try { sessionStorage.setItem('bz_list_' + key, JSON.stringify({ ...state, url: location.pathname + location.search })); }
  catch (e) {}
}
function getListState(key) {
  try {
    const raw = sessionStorage.getItem('bz_list_' + key);
    if (!raw) return null;
    sessionStorage.removeItem('bz_list_' + key);
    const st = JSON.parse(raw);
    return st.url === location.pathname + location.search ? st : null;
  } catch (e) { return null; }
}
function restoreScrollY(y) {
  const apply = () => window.scrollTo(0, y || 0);
  requestAnimationFrame(() => requestAnimationFrame(apply));
  // Segunda tentativa: alguns navegadores só terminam o layout um pouco
  // depois (imagens do hero/cartões a carregar), o que pode empurrar a
  // página e desviar o scroll já aplicado.
  // Ronda "revisão final" — mesmo padrão do bug #4: este setTimeout solto
  // também sobrevivia a uma navegação SPA feita dentro dos 300ms — a
  // página nova podia levar um salto de scroll que não lhe pertencia.
  Bazares.pageTimeout.set(apply, 300);
}

// Saudação sensível à hora do dia — pequeno toque de cuidado que substitui
// o "Olá" genérico nos dashboards. Usa a hora local do dispositivo.
function greeting() {
  const h = new Date().getHours();
  if (h < 5) return 'Boa madrugada';
  if (h < 12) return 'Bom dia';
  if (h < 18) return 'Boa tarde';
  return 'Boa noite';
}

function getParam(key) {
  return new URLSearchParams(location.search).get(key);
}

// ─── URLs AMIGÁVEIS (SEO) ───────────────────────────────────────────
// Extrai o slug de um URL do tipo /bazar/nome-da-loja a partir de
// window.location.pathname — usado pela própria página (bazar.html)
// para saber que loja mostrar, sem depender de ?id=. `segment` é o
// prefixo da rota (ex.: 'bazar'); devolve o troço seguinte do path,
// ou null se o URL actual não seguir esse padrão (ex.: quando a
// página é aberta directamente como /bazar.html, sem slug).
function getPathSlug(segment) {
  const parts = location.pathname.split('/').filter(Boolean);
  const i = parts.indexOf(segment);
  return i !== -1 && parts[i + 1] ? decodeURIComponent(parts[i + 1]) : null;
}

// Mapeia página+parâmetros para o URL "bonito" equivalente, quando
// existir uma rota amigável para essa página — hoje só /bazar/:slug
// (ver functions/bazar/[slug].js, que trata a mesma rota no servidor
// para SSR das meta tags a crawlers/partilhas). Central aqui em vez
// de em cada sítio que constrói um link de loja: go() e
// buildShareUrl() passam ambos por aqui, por isso um único mapa
// cobre toda a app — dos links do feed às sugestões de pesquisa.
const PRETTY_ROUTES = {
  'bazar.html': (params) => (params.id != null && params.id !== '' ? `/bazar/${encodeURIComponent(params.id)}` : null),
  'product.html': (params) => (params.id != null && params.id !== '' ? `/product/${encodeURIComponent(params.id)}` : null),
  // Comunidades — mesmo princípio, mas falta a peça irmã desta:
  // functions/comunidade/[slug].js não existe neste zip (só o /www —
  // esse ficheiro vive na raiz do projecto Cloudflare Pages, fora
  // daqui). Sem ele, abrir /comunidade/xyz directamente (partilhado,
  // sem passar pela app primeiro) não vai encontrar a página — só
  // funciona hoje quando se chega via navegação dentro da app.
  'comunidade.html': (params) => (params.id != null && params.id !== '' ? `/comunidade/${encodeURIComponent(params.id)}` : null)
};
function prettyUrl(page, params) {
  const build = PRETTY_ROUTES[page];
  const pretty = build ? build(params) : null;
  if (!pretty) return null;
  // Parâmetros extra (além do id, já absorvido na própria rota) continuam
  // como query string — ex.: /bazar/fashion-hub?tab=reels.
  const rest = { ...params };
  delete rest.id;
  const qs = Object.keys(rest).length ? '?' + new URLSearchParams(rest).toString() : '';
  return pretty + qs;
}

// ─── FORMAT HELPERS ─────────────────────────────────────────────
const CATS = [
  { ico: '<svg class="ico-inline" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="5" y="2" width="14" height="20" rx="2"/><line x1="12" y1="18" x2="12.01" y2="18"/></svg>', l: 'Telemóveis e Acessórios', color:'#2563EB',
    subs: ['Smartphones', 'Telemóveis básicos', 'Capas e Películas', 'Carregadores e Cabos', 'Fones e Auscultadores', 'Powerbanks', 'Outros acessórios'] },
  { ico: '<svg class="ico-inline" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="3" width="20" height="14" rx="2"/><line x1="8" y1="21" x2="16" y2="21"/><line x1="12" y1="17" x2="12" y2="21"/></svg>', l: 'Electrónicos', color:'#7C3AED',
    subs: ['Computadores e Portáteis', 'TVs', 'Câmaras e Fotografia', 'Consolas e Jogos', 'Áudio e Colunas', 'Componentes e Acessórios', 'Outros'] },
  { ico: '<svg class="ico-inline" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M8 3l4 3 4-3 3 4-3 2v12H8V9L5 7z"/></svg>', l: 'Moda', color:'#DB2777',
    subs: ['Roupa de Homem', 'Roupa de Mulher', 'Roupa de Criança', 'Acessórios', 'Relógios e Joalharia', 'Malas e Carteiras'] },
  { ico: '<svg class="ico-inline" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M2 18h20v2H2z"/><path d="M4 18v-4l4-2 3 2 4-4 5 3v5"/></svg>', l: 'Calçados', color:'#D97706' },
  { ico: '<svg class="ico-inline" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><polyline points="9 22 9 12 15 12 15 22"/></svg>', l: 'Casa e Jardim', color:'#16A34A',
    subs: ['Decoração', 'Cozinha e Utensílios', 'Jardim e Exterior', 'Ferramentas', 'Iluminação', 'Roupa de Cama e Casa de Banho'] },
  { ico: '<svg class="ico-inline" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 10V7a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v3"/><path d="M2 11a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v3a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2z"/><path d="M4 16v3"/><path d="M20 16v3"/></svg>', l: 'Móveis', color:'#B45309' },
  { ico: '<svg class="ico-inline" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 9l1-6h16l1 6"/><path d="M3 9a2 2 0 0 0 4 0 2 2 0 0 0 4 0 2 2 0 0 0 4 0 2 2 0 0 0 4 0"/><path d="M4 9v10a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1V9"/><path d="M9 21v-6h6v6"/></svg>', l: 'Electrodomésticos', color:'#0891B2' },
  { ico: '<svg class="ico-inline" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 17H3v-5l2-5h14l2 5v5h-2"/><circle cx="7.5" cy="17.5" r="2.5"/><circle cx="16.5" cy="17.5" r="2.5"/><path d="M5 17h9.5"/></svg>', l: 'Automóveis', color:'#DC2626',
    subs: ['Carros ligeiros', 'Carrinhas e SUV', 'Camiões', 'Peças e Acessórios', 'Pneus e Jantes'] },
  { ico: '<svg class="ico-inline" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="5.5" cy="17.5" r="3.5"/><circle cx="18.5" cy="17.5" r="3.5"/><path d="M15 17.5h-9l2-6h4l3 3h3"/><path d="M8 8.5h5"/></svg>', l: 'Motociclos', color:'#EA580C' },
  { ico: '<svg class="ico-inline" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14.7 6.3a4 4 0 1 0-5.66 5.66l-6 6a2 2 0 1 0 2.83 2.83l6-6a4 4 0 1 0 5.66-5.66l-2.12 2.12-2.83-2.83z"/></svg>', l: 'Serviços', color:'#0D9488' },
  { ico: '<svg class="ico-inline" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="2" width="16" height="20"/><line x1="8" y1="6" x2="8" y2="6.01"/><line x1="12" y1="6" x2="12" y2="6.01"/><line x1="16" y1="6" x2="16" y2="6.01"/><line x1="8" y1="10" x2="8" y2="10.01"/><line x1="12" y1="10" x2="12" y2="10.01"/><line x1="16" y1="10" x2="16" y2="10.01"/><line x1="8" y1="14" x2="8" y2="14.01"/><line x1="12" y1="14" x2="12" y2="14.01"/><line x1="16" y1="14" x2="16" y2="14.01"/><line x1="9" y1="22" x2="9" y2="18"/><line x1="15" y1="22" x2="15" y2="18"/></svg>', l: 'Imóveis', color:'#4F46E5',
    subs: ['Casas para Arrendar', 'Casas para Vender', 'Apartamentos', 'Terrenos', 'Escritórios e Comercial'] },
  { ico: '<svg class="ico-inline" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22V10"/><path d="M12 10c-3 0-5-2-5-5 3 0 5 2 5 5z"/><path d="M12 10c3 0 5-2 5-5-3 0-5 2-5 5z"/><path d="M12 15c-2.5 0-4-1.5-4-4 2.5 0 4 1.5 4 4z"/><path d="M12 15c2.5 0 4-1.5 4-4-2.5 0-4 1.5-4 4z"/></svg>', l: 'Agricultura', color:'#65A30D' },
  { ico: '<svg class="ico-inline" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 2h6v6l-2 2v10a1 1 0 0 1-1 1h-0a1 1 0 0 1-1-1V10l-2-2z"/></svg>', l: 'Saúde e Beleza', color:'#E11D48' },
  { ico: '<svg class="ico-inline" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><polygon points="12 7 15.5 9.5 14 13.5 10 13.5 8.5 9.5"/><line x1="12" y1="2" x2="12" y2="7"/><line x1="15.5" y1="9.5" x2="20" y2="8"/><line x1="14" y1="13.5" x2="16.5" y2="19"/><line x1="10" y1="13.5" x2="7.5" y2="19"/><line x1="8.5" y1="9.5" x2="4" y2="8"/></svg>', l: 'Desporto', color:'#F59E0B' },
  { ico: '<svg class="ico-inline" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="16.5" y1="9.4" x2="7.5" y2="4.21"/><path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"/><polyline points="3.27 6.96 12 12.01 20.73 6.96"/><line x1="12" y1="22.08" x2="12" y2="12"/></svg>', l: 'Outros', color:'#64748B' }
];
try { if (typeof window !== "undefined" && !window.CATS) window.CATS = CATS; } catch (_) {} // search.html lê window.CATS

// Conta única: SELLER/BUYER já não são "tipos" visíveis — é só a conta de quem compra e vende.
const ROLE_LABEL = { ADMIN: 'Administrador', SELLER: 'A minha conta', BUYER: 'A minha conta', REVENDEDOR: 'Revendedor' };
const ROLE_BADGE_ROLES = ['ADMIN', 'REVENDEDOR']; // só estes ganham selo ao lado do nome

const STATUS_LABEL = {
  PENDENTE: 'Pendente', ACEITE: 'Aceite', EM_PREPARACAO: 'Em Preparação',
  EM_ENTREGA: 'Em Entrega', ENTREGUE: 'Entregue', CANCELADA: 'Cancelada'
};
const STATUS_BADGE_CLASS = {
  PENDENTE: 'b-amb', ACEITE: 'b-blu', EM_PREPARACAO: 'b-blu',
  EM_ENTREGA: 'b-dark', ENTREGUE: 'b-grn', CANCELADA: 'b-red'
};

const fmtMT = Bazares.Utils.memoize((n) => { const v = Number(n || 0); let t; try { t = v.toLocaleString('pt-MZ', { useGrouping: 'always' }); } catch (e) { t = v.toLocaleString('pt-MZ'); } return t + '\u00A0MT'; });

// ─── Tempo relativo ("há 20 minutos", "há 3 dias"...) ───────────────
// Usado nos cartões de produto e na página de detalhe, ao estilo de
// uma rede social: mostra quando o post foi publicado em vez de só
// a data — reforça a sensação de actividade/novidade do mercado.
function timeAgo(dateStr) {
  if (!dateStr) return '';
  const then = new Date(dateStr).getTime();
  if (Number.isNaN(then)) return '';
  const diffSec = Math.max(0, Math.floor((Date.now() - then) / 1000));
  if (diffSec < 60) return 'agora mesmo';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `há ${diffMin} min`;
  const diffH = Math.floor(diffMin / 60);
  if (diffH < 24) return `há ${diffH}h`;
  const diffD = Math.floor(diffH / 24);
  if (diffD === 1) return 'há 1 dia';
  if (diffD < 7) return `há ${diffD} dias`;
  const diffW = Math.floor(diffD / 7);
  if (diffW === 1) return 'há 1 semana';
  if (diffW < 5) return `há ${diffW} semanas`;
  const diffM = Math.floor(diffD / 30);
  if (diffM === 1) return 'há 1 mês';
  if (diffM < 12) return `há ${diffM} meses`;
  const diffY = Math.floor(diffD / 365);
  return diffY === 1 ? 'há 1 ano' : `há ${diffY} anos`;
}
function fmtDate(d) { return d ? new Date(d).toLocaleDateString('pt-MZ', { day: '2-digit', month: 'short', year: 'numeric' }) : 'Não indicado'; }
function fmtTime(d) { return d ? new Date(d).toLocaleTimeString('pt-MZ', { hour: '2-digit', minute: '2-digit' }) : ''; }
// Texto dos cartões — peças partilhadas (ordem única: contexto → título → metadados → valor/estado).
// plural(1,'produto') → "1 produto" · plural(5,'produto') → "5 produtos" · plural(2,'vendedor','vendedores') → "2 vendedores"
function plural(n, um, varios) { n = Number(n) || 0; return `${n} ${n === 1 ? um : (varios || um + 's')}`; }
// Data e hora numa só linha de metadados: "05 nov 2026 · 14:30"
function fmtDateTime(d) { return d ? `${fmtDate(d)} · ${fmtTime(d)}` : 'Não indicado'; }
// Estado do stock com palavras inteiras (nunca "rest."): Esgotado · Resta 1 · Restam 2 · 12 un.
function stockLabelHtml(stock) {
  const n = Number(stock) || 0;
  if (n <= 0) return '<span class="p-stock p-stock--out">Esgotado</span>';
  if (n <= 3) return `<span class="stock-low">${n === 1 ? 'Resta 1' : 'Restam ' + n}</span>`;
  return `<span class="p-stock">${n} un.</span>`;
}
// O backend já guarda texto com entidades (ex.: "-->" vira "--&gt;"); não voltar a escapar o '&' dessas entidades, senão aparece "&gt;" no ecrã.
function esc(s) { return String(s || '').replace(/&(?!(?:amp|lt|gt|quot|#39|#x27);)/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;'); }

// esc() (acima) escapa & < > " ' — seguro em texto e em atributos HTML.
// Mas para valores metidos dentro de um onclick="..." continua a ser
// preciso escJsAttr() (o HTML decodifica antes do JS correr). Isto morde sempre que um `slug` (gerado a partir de um
// nome livre, ex.: "Loja da Maria's") entra num `onclick="go('product.
// html',{id:'${p.slug}'})"`: um apóstrofo fecha a string JS a meio,
// parte a chamada, e o clique deixa de levar nenhum id — exactamente o
// bug reportado (produto abre e volta sozinho para a listagem, com o
// URL final sem slug nenhum). escJsAttr() escapa para os DOIS níveis
// de aspas em jogo: a string JS de aspas simples (', \) e o atributo
// HTML de aspas duplas à volta (") que a contém.
function escJsAttr(s) {
  return String(s == null ? '' : s)
    .replace(/\\/g, '\\\\')
    .replace(/'/g, "\\'")
    .replace(/"/g, '&quot;')
    .replace(/[\r\n]/g, '');
}

// Mesma ideia, mas para quando o valor é metido via JSON.stringify()
// dentro de um atributo (ex.: onclick="openShareSheet(...{title:${JSON.
// stringify(p.name)}})") — JSON.stringify() usa sempre aspas DUPLAS,
// que colidem directamente com o atributo HTML à volta (também aspas
// duplas), partindo o atributo mesmo sem nenhum apóstrofo envolvido.
// Uso: title:${escJsonAttr(p.name||'')}
function escJsonAttr(value) {
  return JSON.stringify(value).replace(/"/g, '&quot;');
}

// ─── CLOUDINARY — resolução e qualidade sob pedido ───────────────────
// Insere transformações directamente no URL da imagem (sem depender do
// backend) para pedir uma resolução e qualidade específicas. Se o URL
// não for do Cloudinary, devolve-o sem alterações.
function cldUrl(url, transform) {
  if (!url || !url.includes('res.cloudinary.com') || !url.includes('/upload/')) return url;
  return url.replace('/upload/', `/upload/${transform}/`);
}

// Atalhos por cima do cldUrl com um preset sensato por defeito: nunca
// manda mais pixels do que o espaço no ecrã precisa (poupa dados e
// acelera o carregamento), mas com dpr_auto/q_auto:best a imagem sai
// mais nítida que o "tamanho fixo cru" que estava a ser usado antes —
// q_auto escolhe a qualidade óptima por imagem e f_auto entrega
// AVIF/WebP quando o browser suporta. Não faz upscaling — só optimiza
// a entrega do que já existe.
// Poupança de dados (Definições) ou "Poupança de dados" do sistema: imagens
// mais pequenas e com qualidade económica. Lido uma vez por carregamento de página.
const bzDataSaver = () => { try { if (window.Mente && Mente.rede && Mente.rede.qualidade().poupar) return true; } catch (e) {} try { return localStorage.getItem('bz_datasaver') === '1' || !!(navigator.connection && navigator.connection.saveData); } catch (e) { return false; } };
const cldImg = Bazares.Utils.memoize((url, width) => {
  if (bzDataSaver()) return cldUrl(url, `w_${Math.max(160, Math.round(width * 0.6))},q_auto:eco,f_auto,c_limit`);
  // Miniaturas e cartões (≤600px) com q_auto:good — bem menos bytes em 3G/4G; fotos grandes mantêm 'best'
  return cldUrl(url, `w_${width},dpr_auto,${width <= 1000 ? 'q_auto:good' : 'q_auto:best'},f_auto,c_limit`);
}, { maxSize: 1000 });
// PERF (ronda 197): fotos do feed pedidas à medida do ecrã (DPR limitado a 2) — menos pixels a decodificar por frame.
const bzFeedImgW = (() => { try { const w = Math.min(window.innerWidth || 400, 640) * Math.min(window.devicePixelRatio || 1, 2); return Math.max(480, Math.min(900, Math.ceil(w / 40) * 40)); } catch (e) { return 900; } })();
function cldVideo(url, width) {
  if (!url || !url.includes('res.cloudinary.com') || !url.includes('/upload/')) return url;
  // Ordem/valores têm de bater certo com o `eager` gerado no upload
  // (uploadVideoToCloud, backend) para o Cloudinary servir a variante
  // já pronta em cache em vez de a gerar na hora (lento, sobretudo em
  // vídeo) — usa sempre width=1080 aqui, é o único tamanho pré-gerado.
  // q_auto:best (era q_auto:good) — tem de ser IDÊNTICO ao `quality` do
  // eager no backend (uploadService.js). Se um dos dois for alterado
  // sem o outro, deixa de bater com a variante em cache.
  return url.replace('/upload/', `/upload/w_${width},c_limit,q_auto:best,f_auto/`);
}
// Fotograma de poster para o <video> dos Reels — pedido ao próprio
// Cloudinary (primeiro fotograma, como imagem), para nunca aparecer
// um rectângulo preto enquanto o vídeo ainda não carregou.
// (Ronda 73) A troca de extensão só cobria .mp4/.mov/.webm/.m4v — um
// videoUrl entregue pelo Cloudinary sem extensão nenhuma (comum com
// entrega "auto"/f_auto) não batia com a regex, e a função devolvia o
// próprio vídeo em vez de uma imagem: o <img alt="">/CSS background ficava
// em branco (poster e fundo desfocado do Reel no feed, print da Ronda
// 72). Agora normaliza sempre para acabar em `.jpg`, tenha ou não
// extensão o URL original.
const cldVideoPoster = Bazares.Utils.memoize((url, width) => {
  if (!url || !url.includes('res.cloudinary.com') || !url.includes('/upload/')) return '';
  const withTransform = url.replace('/upload/', `/upload/so_0,w_${width},q_auto:good,f_auto,c_limit/`);
  const [base, query] = withTransform.split('?');
  const baseNoExt = base.replace(/\.\w+$/, '');
  return baseNoExt + '.jpg' + (query ? '?' + query : '');
}, { maxSize: 500 });

// ─── Exportação CSV (Premium: relatório de vendas, inventário) ───────
// `rows` é um array de objectos simples; `headers` mapeia
// {chave: 'Rótulo da Coluna'}. Gera e descarrega directamente, sem
// pedir nada ao backend.
function exportToCSV(filename, headers, rows) {
  const cols = Object.keys(headers);
  const escCsv = (v) => {
    const s = v === null || v === undefined ? '' : String(v);
    return /[",\n;]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  };
  const lines = [
    cols.map(c => escCsv(headers[c])).join(';'),
    ...rows.map(r => cols.map(c => escCsv(r[c])).join(';'))
  ];
  const blob = new Blob(['\uFEFF' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = filename;
  document.body.appendChild(a); a.click(); a.remove();
  URL.revokeObjectURL(url);
}

// ─── Convite de upgrade Premium, reaproveitado sempre que um endpoint
// devolve 403 por a funcionalidade ser exclusiva da Conta Premium. As
// mensagens de erro do backend para estes casos contêm sempre
// "exclusiv" + "Premium" — ver premiumController/productController/chatController.
function isPremiumRequiredError(e) {
  const msg = e?.message || '';
  return msg.includes('Premium') && (msg.includes('exclusiv') || msg.includes('exclusiva'));
}
function showPremiumUpsell(message) {
  openModal(`
    <div style="text-align:center;padding:8px 4px">
      <div style="width:52px;height:52px;border-radius:14px;background:linear-gradient(135deg,#F59E0B,#F97316);display:flex;align-items:center;justify-content:center;margin:0 auto 14px;color:#fff">
        ${icon('star',24,2)}
      </div>
      <h3 class="u-mb-8">Funcionalidade Premium</h3>
      <p style="font-size:13px;color:var(--t3);line-height:1.6;margin-bottom:18px">${esc(message || 'Esta funcionalidade é exclusiva da Conta Premium.')}</p>
      <button class="btn btn-primary btn-block" style="background:var(--g-green);margin-bottom:8px" onclick="closeModal();go('premium.html')">${icon('star',16,2)} Ver Conta Premium</button>
      <button class="btn btn-ghost btn-block" onclick="closeModal()">Agora não</button>
    </div>
  `);
}

// Fallback for broken/missing product images. Built with DOM APIs (not an inline
// HTML string) so nested quotes in the SVG markup can never break out of the
// onerror="" attribute value, which was the cause of the "Sem foto'">" text bug.
function imgFallback(el, withIcon) {
  const wrap = el.closest('.p-img');
  if (wrap) wrap.classList.add('loaded');
  const span = document.createElement('span');
  span.style.color = 'var(--t4)';
  span.style.fontSize = '12px';
  if (withIcon !== false) {
    span.innerHTML = '<svg class="ico-inline" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"/><circle cx="12" cy="13" r="4"/></svg> Sem foto';
  } else {
    span.textContent = 'Sem foto';
  }
  el.replaceWith(span);
}

// ─── PASSWORD SHOW/HIDE ──────────────────────────────────────────
// Uso: envolver o <input type="password"> numa <div class="pw-wrap"> e
// colocar a seguir um <button type="button" class="pw-eye" onclick="togglePwField(this)">
// com pwEyeIcon() lá dentro. Reutilizável em qualquer formulário
// (registo, recuperação de senha, alteração de senha, etc.) sem
// duplicar a lógica em cada página.
function pwEyeIcon() {
  return `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M1 12s4-7 11-7 11 7 11 7-4 7-11 7-11-7-11-7z"/><circle cx="12" cy="12" r="2.5"/></svg>`;
}
function togglePwField(btn) {
  const input = btn.parentElement?.querySelector('input');
  if (!input) return;
  const show = input.type === 'password';
  input.type = show ? 'text' : 'password';
  btn.innerHTML = show
    ? '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M17.4 17.4A10.6 10.6 0 0 1 12 19c-7 0-11-7-11-7a19.4 19.4 0 0 1 4.6-5.4M9.9 4.2A10 10 0 0 1 12 4c7 0 11 7 11 7a19.2 19.2 0 0 1-2 2.9M14.1 14.1a3 3 0 1 1-4.2-4.2"/><line x1="2" y1="2" x2="22" y2="22"/></svg>'
    : pwEyeIcon();
}

function stBadge(status) {
  const cls = STATUS_BADGE_CLASS[status] || 'b-gray';
  const lbl = STATUS_LABEL[status] || status;
  return `<span class="badge ${cls}">${lbl}</span>`;
}

function stars(rating, max = 5) {
  let s = '';
  for (let i = 1; i <= max; i++)
    s += `<span style="color:${i <= Math.round(rating || 0) ? '#F59E0B' : 'var(--brd2)'}"><svg class="ico-inline" viewBox="0 0 24 24" fill="currentColor" stroke="none"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg></span>`;
  return `<span class="stars">${s}</span>`;
}

function avatar(name = '?', size = 38, photoUrl = null) {
  if (photoUrl) {
    const src = cldImg(photoUrl, size * 2);
    return `<img src="${esc(src)}" alt="" class="avatar" loading="lazy" decoding="async" style="width:${size}px;height:${size}px;object-fit:cover">`;
  }
  const AV_COLORS = ['#0069B0','#6D28D9','#1D4ED8','#E11D48','#C2410C','#0E7490','#004E86','#4C1D95'];
  // Nome vem de dados do utilizador (perfil próprio ou de terceiros) e
  // vai directo para innerHTML mais abaixo — filtra para só letras/dígitos
  // antes de tirar as iniciais, para um nome tipo "<b>x</b>" nunca poder
  // injectar uma tag a meio do <div>, mesmo sendo só 1-2 caracteres.
  const safeName = (name || '?').replace(/[^\p{L}\p{N} ]/gu, '');
  const ini = (safeName || '?').split(' ').filter(Boolean).slice(0, 2).map(w => w[0]).join('').toUpperCase() || '?';
  // Soma de todos os códigos de carácter do nome (em vez de só o
  // primeiro) — nomes que começam por letras diferentes já não caem
  // sistematicamente na mesma cor por coincidência do módulo.
  let hash = 0;
  for (let i = 0; i < (name || '').length; i++) hash = (hash + name.charCodeAt(i) * (i + 1)) % 997;
  const bg = AV_COLORS[hash % AV_COLORS.length];
  return `<div class="avatar" style="width:${size}px;height:${size}px;background:${bg};font-size:${Math.round(size * .38)}px">${ini}</div>`;
}

// Lê a foto de uma loja tentando todos os nomes de campo que a API já
// devolveu historicamente (logoUrl/logo_url/imageUrl/image_url). Antes,
// cada página só olhava para um ou dois destes — se o endpoint usado
// nessa página devolvesse o campo com outro nome, a foto real (a mesma
// que já aparece em "Meu Feed") ficava por mostrar e caía no ícone de
// loja genérico. Usar sempre esta função elimina essa inconsistência.
function bazarLogo(b) {
  if (!b) return null;
  // Sem logótipo próprio, usa a FOTO DE PERFIL do dono da loja (em vez do ícone de loja).
  const own = b.seller || b.owner || b.user || null;
  return b.logoUrl || b.logo_url || b.imageUrl || b.image_url
    || (own && (own.avatarUrl || own.avatar_url || own.photoUrl)) || b.sellerAvatarUrl || b.ownerAvatarUrl || null;
}

// Ronda 162 — quando o objecto da loja não traz a foto do dono (nem logótipo), o
// avatar de reserva leva data-st-owner e é completado aqui, uma vez por pessoa.
function bazarOwner(b, seller) {
  const objs = [seller, b && b.seller, b && b.owner, b && b.user].filter(o => o && typeof o === 'object');
  let id = null;
  for (const o of objs) id = id || o.id || o.userId || null;
  id = id || (b && (b.sellerId || b.ownerId || b.userId)) || null;
  return { id, bazar: (b && (b.id || b.slug)) || null };
}
// Referência para completar a foto mais tarde (dono e/ou loja) → atributos HTML
function bzPhotoRefAttrs(ref, size, prefix) {
  if (!ref || (!ref.id && !ref.bazar)) return '';
  return (ref.id ? ` data-${prefix}-owner="${esc(ref.id)}"` : '') + (ref.bazar ? ` data-${prefix}-bazar="${esc(ref.bazar)}"` : '') + ` data-${prefix}-size="${size}"`;
}
const _bzOwnerPhoto = new Map();
const _bzBazarPhoto = new Map();
let _bzOwnerTimer = 0;
function bzQueueOwnerAvatars() {
  clearTimeout(_bzOwnerTimer);
  _bzOwnerTimer = setTimeout(() => bzHydrateOwnerAvatars(document), 60);
}
function bzOwnerPhotoById(id) {
  let pr = _bzOwnerPhoto.get(id);
  if (!pr) {
    pr = api.get('/users/' + encodeURIComponent(id) + '/view').then((r) => {
      const d = r?.data || {}; const u = d.user || d;
      return u.avatarUrl || u.avatar_url || u.photoUrl || u.profilePhoto || u.avatar || '';
    }).catch(() => { _bzOwnerPhoto.delete(id); return ''; });
    _bzOwnerPhoto.set(id, pr);
  }
  return pr;
}
function bzBazarPhotoById(idOrSlug) {
  let pr = _bzBazarPhoto.get(idOrSlug);
  if (!pr) {
    pr = api.get('/bazars/' + encodeURIComponent(idOrSlug)).then(async (r) => {
      const bz = r?.data?.bazar || r?.data || {};
      let u = bazarLogo(bz);
      if (!u) { const oid = bazarOwner(bz, bz.seller).id; if (oid) u = await bzOwnerPhotoById(oid); }
      return u || '';
    }).catch(() => { _bzBazarPhoto.delete(idOrSlug); return ''; });
    _bzBazarPhoto.set(idOrSlug, pr);
  }
  return pr;
}
// Completa, de uma vez por pessoa/loja, todos os avatares de reserva (ícone de loja) que
// ficaram sem foto porque o objecto recebido não a trazia.
function bzHydrateOwnerAvatars(root) {
  const SEL = '.store-avatar[data-st-owner],.store-avatar[data-st-bazar],.bz-th[data-th-owner],.bz-th[data-th-bazar],.sc-fallback-ico[data-sc-owner],.sc-fallback-ico[data-sc-bazar]';
  (root || document).querySelectorAll(SEL).forEach((el) => {
    const kind = el.classList.contains('store-avatar') ? 'st' : el.classList.contains('bz-th') ? 'th' : 'sc';
    const oid = el.getAttribute(`data-${kind}-owner`), bid = el.getAttribute(`data-${kind}-bazar`);
    const size = Number(el.getAttribute(`data-${kind}-size`)) || 38;
    ['owner', 'bazar', 'size'].forEach((k) => el.removeAttribute(`data-${kind}-${k}`));
    (async () => {
      let url = oid ? await bzOwnerPhotoById(oid) : '';
      if (!url && bid) url = await bzBazarPhotoById(bid);
      if (!url || !el.isConnected) return;
      if (kind === 'st') el.outerHTML = `<img src="${esc(cldImg(url, size * 2))}" alt="" class="avatar" loading="lazy" decoding="async" style="width:${size}px;height:${size}px;object-fit:cover">`;
      else if (kind === 'th') el.outerHTML = `<span class="bz-th" style="${esc(el.getAttribute('style') || '')}"><img src="${esc(cldImg(url, size * 2))}" alt="" loading="lazy" decoding="async"></span>`;
      else el.outerHTML = `<img class="sc-fallback-logo" src="${esc(cldImg(url, 200))}" alt="" loading="lazy" decoding="async">`;
    })();
  });
}

// ─── Hidrata avatares de loja em falta no feed ──────────────────────
// O objecto "bazar" aninhado que o GET /feed devolve dentro de cada
// item é mais leve do que o de GET /bazars/:id (usado em bazar.html/
// meufeed.html) e por vezes não traz nenhum dos campos de foto que
// bazarLogo() sabe ler — por isso a foto de perfil real (que já
// existe e aparece certinha na própria loja) não aparecia nos
// cartões do feed, caindo sempre no ícone genérico. Em vez de mudar
// o backend (fora deste repo), depois de o feed estar desenhado
// procura, uma única vez por loja (mesmo com vários cartões dela no
// ecrã), a foto real via o endpoint completo e substitui a imagem no
// próprio lugar — sem voltar a desenhar o cartão inteiro.
const _hydratedBazarLogos = {};
const _hydratedBazarFail = {}; // id → instante da última falha (repete passado 1 min; antes ficava sem foto para sempre)
// Núcleo genérico — recebe directamente a lista de bazares (um por
// cartão; pode ter repetidos/nulos) para poder ser chamado tanto pelo
// formato de item do feed geral (home.html) como pelo dos Reels
// (reels.html), que trazem o bazar em sítios diferentes do objecto.
async function hydrateBazarAvatars(bazars) {
  const missing = new Set();
  (bazars || []).forEach(bazar => {
    if (bazar?.id && !bazarLogo(bazar) && !(bazar.id in _hydratedBazarLogos) && !(Date.now() - (_hydratedBazarFail[bazar.id] || 0) < 60000)) missing.add(bazar.id);
  });
  if (!missing.size) return;
  await Promise.all([...missing].map(async id => {
    try {
      const r = await api.get(`/bazars/${id}`);
      _hydratedBazarLogos[id] = bazarLogo(r?.data?.bazar) || null;
    } catch (e) { _hydratedBazarFail[id] = Date.now(); }
  }));
  document.querySelectorAll('[data-fc-avatar]').forEach(el => {
    const id = el.dataset.fcAvatar;
    const photo = _hydratedBazarLogos[id];
    const av = el.querySelector('.avatar');
    if (!photo || !av) return;
    const size = Number(el.dataset.fcSize || 38);
    av.outerHTML = `<img src="${esc(cldImg(photo, size * 2))}" alt="" class="avatar" loading="lazy" decoding="async" style="width:${size}px;height:${size}px;object-fit:cover">`;
  });
}
function hydrateFeedAvatars(items) {
  return hydrateBazarAvatars((items || []).map(it => (it.product || it.announcement || it.reel)?.bazar));
}

// ─── Presença "online" em cartões do feed ─────────────────────────────
// O pontinho verde no avatar da loja (ver home.html/feedCardHtml) só
// deve aparecer quando o vendedor está mesmo online agora — antes
// disto era decoração estática, sempre visível para todos. Uma
// chamada em lote por leva de itens renderizados (não uma por cartão).
async function hydrateFeedPresence(items) {
  const ids = [...new Set((items || [])
    .map(it => (it.product || it.announcement || it.reel)?.seller?.id)
    .filter(Boolean))];
  if (!ids.length) return;
  try {
    const r = await api.get('/users/presence', { ids: ids.join(',') });
    const online = r?.data?.online || {};
    ids.forEach(id => {
      const isOn = !!online[id];
      document.querySelectorAll(`[data-online-user="${id}"]`).forEach(el => el.classList.toggle('is-online', isOn));
    });
  } catch (e) { /* decorativo — falhar em silêncio não deve travar o feed */ }
}

// ─── Avatar de LOJA ──────────────────────────────────────────────────
// Usado em qualquer sítio que represente um bazar (histórias, cartões
// de produto, etc). Com foto, mostra a foto normalmente. Sem foto, em
// vez de cair em iniciais (pareciam provisórias — "FH", "SE"...) usa
// um ícone de loja elegante, com selo verde de verificado sobreposto
// quando aplicável — ver os dois modelos de referência enviados.
function storeAvatar(name = '', size = 38, photoUrl = null, verified = false, owner = null) {
  // Paletes de fundo/ícone para o ícone de loja de reserva — sem isto,
  // qualquer loja sem foto usa sempre o mesmo verde, o que faz a faixa
  // de histórias parecer que é sempre a mesma loja a publicar. A cor é
  // derivada do nome, por isso é estável para a mesma loja.
  const STORE_ICON_COLORS = [
    { bg: 'var(--b-50)', fg: 'var(--b-600)' },
    { bg: '#FDECE3', fg: '#C2530F' },
    { bg: '#FCE4EC', fg: '#BE185D' },
    { bg: '#EDE7F6', fg: '#7C3AED' },
    { bg: '#E0F2F1', fg: '#0F766E' },
    { bg: '#FEF3C7', fg: '#B45309' },
    { bg: '#E3F2FD', fg: '#0369A1' },
    { bg: '#FDECEA', fg: '#B91C1C' }
  ];
  const inner = photoUrl
    ? `<img src="${esc(cldImg(photoUrl, size * 2))}" alt="" class="avatar" loading="lazy" decoding="async" style="width:${size}px;height:${size}px;object-fit:cover">`
    : (() => {
        const ic = Math.round(size * .52);
        let hash = 0;
        for (let i = 0; i < (name || '').length; i++) hash = (hash + name.charCodeAt(i) * (i + 1)) % 997;
        const c = STORE_ICON_COLORS[hash % STORE_ICON_COLORS.length];
        const _ref = bzPhotoRefAttrs(owner, size, 'st'); if (_ref) bzQueueOwnerAvatars();
      return `<div class="avatar store-avatar"${_ref} style="width:${size}px;height:${size}px;background:${c.bg};color:${c.fg};display:flex;align-items:center;justify-content:center">
          <svg width="${ic}" height="${ic}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
            <path d="M3 9.5 4.2 3h15.6l1.2 6.5"/>
            <path d="M3 9.5a2.3 2.3 0 0 0 4.4 1 2.3 2.3 0 0 0 4.4 0 2.3 2.3 0 0 0 4.4 0 2.3 2.3 0 0 0 4.4-1"/>
            <path d="M4.5 10.2V20a1 1 0 0 0 1 1h13a1 1 0 0 0 1-1v-9.8"/>
            <path d="M9.5 21v-5.5a1 1 0 0 1 1-1h3a1 1 0 0 1 1 1V21"/>
          </svg>
        </div>`;
      })();
  if (!verified || size < 26) return inner;
  const badge = Math.max(13, Math.round(size * .32));
  return `<div style="position:relative;width:${size}px;height:${size}px;flex-shrink:0">${inner}<span style="position:absolute;bottom:-1px;right:-1px;width:${badge}px;height:${badge}px;border-radius:50%;background:var(--b-500);border:2px solid var(--surf);display:flex;align-items:center;justify-content:center;color:#fff"><svg width="${Math.round(badge*.56)}" height="${Math.round(badge*.56)}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg></span></div>`;
}

// Devolve a URL da foto de perfil do utilizador, ou null se não tiver
// (nesse caso quem chama cai no fallback avatar() com iniciais).

// ─── Visualizador de imagens em ecrã inteiro ─────────────────────────
// Usado em qualquer foto que valha a pena ver em grande: fotos de
// produtos, logotipo/capa de um bazar, fotos de perfil de outros
// utilizadores, fotos de posts no feed, etc.
// Aceita um único URL (openImageLightbox(url)) ou uma galeria completa
// com o índice inicial (openImageLightbox([url1,url2,...], idx)) — nesse
// caso mostra setas para navegar entre as fotos, tal como um carrossel
// do Instagram. Tem sempre um botão de descarregar a foto.
// v2 (estilo Instagram/TikTok): fundo preto, ecrã inteiro, gestos (deslizar,
// pinça, duplo toque, arrastar para baixo para fechar), pontos indicadores e spinner — estilos .bzlb-* em style.css.
function openImageLightbox(urlOrList, startIndex, opts) {
  const onChange = opts && typeof opts.onChange === 'function' ? opts.onChange : null; // chamado ao mudar de foto (ex.: a página acompanha a foto vista)
  const images = (Array.isArray(urlOrList) ? urlOrList : [urlOrList]).filter(Boolean);
  if (!images.length) return;
  const n = images.length;
  let idx = Math.min(Math.max(startIndex || 0, 0), n - 1);
  _bzReplaceOverlayRoot('img-lightbox-root');

  const ICO = {
    x: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>',
    dl: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3v12"/><polyline points="7 11 12 16 17 11"/><path d="M5 21h14"/></svg>',
    prev: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><polyline points="15 18 9 12 15 6"/></svg>',
    next: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><polyline points="9 18 15 12 9 6"/></svg>'
  };

  const root = document.createElement('div');
  root.id = 'img-lightbox-root';
  root.className = 'bzlb';
  root.setAttribute('role', 'dialog');
  root.setAttribute('aria-modal', 'true');
  root.setAttribute('aria-label', 'Visualizador de fotos');
  root.innerHTML = `
    <div class="bzlb-bg"></div>
    <div class="bzlb-stage"><div class="bzlb-track">${images.map((u, i) => `
      <div class="bzlb-slide"><span class="bzlb-spin" aria-hidden="true"></span><p class="bzlb-err">Não foi possível carregar esta foto.</p>
      <img class="bzlb-img" alt="Foto ${i + 1} de ${n}" decoding="async" draggable="false" ${Math.abs(i - idx) <= 1 ? `src="${esc(u)}"` : `data-src="${esc(u)}"`}></div>`).join('')}
    </div></div>
    <div class="bzlb-top">
      <button type="button" class="bzlb-btn bzlb-x" aria-label="Fechar">${ICO.x}</button>
      <span class="bzlb-count" aria-live="polite"></span>
      <button type="button" class="bzlb-btn bzlb-dl" aria-label="Descarregar foto">${ICO.dl}</button>
    </div>
    ${n > 1 ? `
    <button type="button" class="bzlb-btn bzlb-nav bzlb-prev" aria-label="Foto anterior">${ICO.prev}</button>
    <button type="button" class="bzlb-btn bzlb-nav bzlb-next" aria-label="Foto seguinte">${ICO.next}</button>
    ${n <= 10 ? `<div class="bzlb-dots" aria-hidden="true">${images.map(() => '<i class="bzlb-dot"></i>').join('')}</div>` : ''}` : ''}
  `;

  const stage = root.querySelector('.bzlb-stage');
  const track = root.querySelector('.bzlb-track');
  const bg = root.querySelector('.bzlb-bg');
  const slides = [...root.querySelectorAll('.bzlb-slide')];
  const countEl = root.querySelector('.bzlb-count');
  const dots = [...root.querySelectorAll('.bzlb-dot')];
  const prevBtn = root.querySelector('.bzlb-prev');
  const nextBtn = root.querySelector('.bzlb-next');

  let s = 1, tx = 0, ty = 0;            // zoom/pan da foto actual
  const W = () => stage.clientWidth || window.innerWidth;
  const H = () => stage.clientHeight || window.innerHeight;
  const imgOf = (i) => slides[i] && slides[i].querySelector('.bzlb-img');
  const cur = () => imgOf(idx);

  // Cada foto: spinner até carregar; mensagem clara se falhar.
  slides.forEach((sl) => {
    const im = sl.querySelector('.bzlb-img');
    const done = () => sl.classList.add('ready');
    im.addEventListener('load', done);
    im.addEventListener('error', () => sl.classList.add('err'));
    if (im.complete && im.naturalWidth) done();
  });
  const ensure = (i) => { const im = imgOf(i); if (im && !im.getAttribute('src') && im.dataset.src) im.src = im.dataset.src; };

  const placeTrack = (extra, animate) => {
    track.style.transition = animate ? '' : 'none';
    track.style.transform = `translate3d(${-idx * W() + (extra || 0)}px,0,0)`;
  };
  const placeImg = (animate) => {
    const im = cur(); if (!im) return;
    im.style.transition = animate ? '' : 'none';
    im.style.transform = (s === 1 && !tx && !ty) ? '' : `translate3d(${tx}px,${ty}px,0) scale(${s})`;
    root.classList.toggle('bzlb-zoomed', s > 1.02);
  };
  const resetZoom = (animate) => { s = 1; tx = 0; ty = 0; placeImg(animate); };

  // Tamanho real da foto desenhada (object-fit:contain) para limitar o arrasto
  const fitSize = () => {
    const im = cur(); const w = W(), h = H();
    if (!im || !im.naturalWidth) return { dw: w, dh: h, w, h };
    const f = Math.min(w / im.naturalWidth, h / im.naturalHeight);
    return { dw: im.naturalWidth * f, dh: im.naturalHeight * f, w, h };
  };
  const clampPan = () => {
    const f = fitSize();
    const mx = Math.max(0, (f.dw * s - f.w) / 2), my = Math.max(0, (f.dh * s - f.h) / 2);
    tx = Math.max(-mx, Math.min(mx, tx));
    ty = Math.max(-my, Math.min(my, ty));
  };
  // Zoom em torno de um ponto do ecrã (o ponto debaixo do dedo fica parado)
  const zoomAt = (px, py, ns, base) => {
    const r = stage.getBoundingClientRect();
    const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
    const b = base || { s, tx, ty };
    const ex = (px - cx - b.tx) / b.s, ey = (py - cy - b.ty) / b.s;
    s = Math.max(1, Math.min(5, ns));
    tx = px - cx - ex * s; ty = py - cy - ey * s;
    clampPan();
  };

  const paintUi = () => {
    if (n > 10) countEl.textContent = `${idx + 1} / ${n}`;
    dots.forEach((d, i) => d.classList.toggle('on', i === idx));
    if (prevBtn) prevBtn.hidden = idx === 0;
    if (nextBtn) nextBtn.hidden = idx === n - 1;
  };
  const goTo = (i, animate = true) => {
    i = Math.max(0, Math.min(n - 1, i));
    if (i !== idx) { resetZoom(false); idx = i; if (onChange) { try { onChange(idx); } catch (_) {} } }
    ensure(idx - 1); ensure(idx); ensure(idx + 1);
    placeTrack(0, animate);
    paintUi();
  };

  let closed = false;
  const onKey = (e) => {
    if (!root.isConnected) { document.removeEventListener('keydown', onKey); window.removeEventListener('resize', onResize); return; }
    if (e.key === 'Escape') close();
    else if (e.key === 'ArrowLeft') goTo(idx - 1);
    else if (e.key === 'ArrowRight') goTo(idx + 1);
  };
  const onResize = () => { if (!root.isConnected) return; clampPan(); placeTrack(0, false); placeImg(false); };
  const close = () => {
    if (closed) return; closed = true;
    document.removeEventListener('keydown', onKey);
    window.removeEventListener('resize', onResize);
    _bzCloseOverlayEl(root);
  };

  root.querySelector('.bzlb-x').addEventListener('click', close);
  root.querySelector('.bzlb-dl').addEventListener('click', () => downloadImageUrl(images[idx]));
  root.querySelector('.bzlb-dl').setAttribute('aria-label', 'Guardar foto');
  // Premir e manter na foto (como o Facebook): menu "Guardar foto / Partilhar".
  const stageLP = root.querySelector('.bzlb-stage');
  (function () {
    let lpT = 0, lx = 0, ly = 0;
    const clear = () => { clearTimeout(lpT); lpT = 0; };
    stageLP.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'mouse' || !e.isPrimary) return;
      lx = e.clientX; ly = e.clientY; clear();
      lpT = setTimeout(() => {
        lpT = 0;
        const u = images[idx];
        if (typeof Bazares !== 'undefined' && Bazares.haptic) { try { Bazares.haptic(); } catch (_) {} }
        if (window.BazaresWeb && BazaresWeb.hapticLight) { try { BazaresWeb.hapticLight(); } catch (_) {} }
        openPhotoMenu({ extraRows: [
          ['image', 'Guardar foto', () => downloadImageUrl(u)],
          ['share', 'Partilhar', () => shareImageUrl(u)]
        ] });
      }, 550);
    });
    stageLP.addEventListener('pointermove', (e) => { if (lpT && Math.hypot(e.clientX - lx, e.clientY - ly) > 10) clear(); });
    ['pointerup', 'pointercancel'].forEach(ev => stageLP.addEventListener(ev, clear));
  })();
  if (prevBtn) prevBtn.addEventListener('click', () => goTo(idx - 1));
  if (nextBtn) nextBtn.addEventListener('click', () => goTo(idx + 1));
  // Scroll (roda do rato / trackpad) = próxima / anterior foto, sem sair do visualizador.
  // Ignorado com zoom (a roda serve para mover) e com um pequeno intervalo para um gesto = 1 foto.
  let wheelLock = 0;
  stage.addEventListener('wheel', (e) => {
    if (n < 2 || s > 1.02) return;
    e.preventDefault();
    const now = Date.now();
    if (now - wheelLock < 380) return;
    const d = Math.abs(e.deltaY) >= Math.abs(e.deltaX) ? e.deltaY : e.deltaX;
    if (Math.abs(d) < 6) return;
    wheelLock = now;
    goTo(idx + (d > 0 ? 1 : -1));
  }, { passive: false });

  // ── Gestos: deslizar entre fotos, pinça, duplo toque, arrastar para baixo para fechar ──
  const pts = new Map();
  let mode = null, moved = false, start = { x: 0, y: 0, tx: 0, ty: 0, t: 0 }, pinch0 = null, lastTap = 0, tapTimer = null, dragY = 0;

  stage.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    try { stage.setPointerCapture(e.pointerId); } catch (_) {}
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pts.size === 1) { start = { x: e.clientX, y: e.clientY, tx, ty, t: Date.now() }; mode = null; moved = false; dragY = 0; }
    else if (pts.size === 2) {
      const [a, b] = [...pts.values()];
      pinch0 = { d: Math.hypot(a.x - b.x, a.y - b.y) || 1, s, tx, ty };
      mode = 'pinch'; moved = true;
      placeTrack(0, false);
    }
  });
  stage.addEventListener('pointermove', (e) => {
    if (!pts.has(e.pointerId)) return;
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (mode === 'pinch' && pts.size >= 2) {
      const [a, b] = [...pts.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y) || 1;
      zoomAt((a.x + b.x) / 2, (a.y + b.y) / 2, pinch0.s * d / pinch0.d, pinch0);
      placeImg(false);
      return;
    }
    if (pts.size !== 1) return;
    const dx = e.clientX - start.x, dy = e.clientY - start.y;
    if (!mode) {
      if (Math.hypot(dx, dy) < 8) return;
      moved = true;
      if (s > 1.02) mode = 'pan';
      else if (Math.abs(dx) > Math.abs(dy)) mode = n > 1 ? 'swipe' : 'none';
      else mode = 'dismiss';
    }
    if (mode === 'pan') { tx = start.tx + dx; ty = start.ty + dy; clampPan(); placeImg(false); }
    else if (mode === 'swipe') {
      const edge = (idx === 0 && dx > 0) || (idx === n - 1 && dx < 0);
      placeTrack(edge ? dx * 0.3 : dx, false);
    } else if (mode === 'dismiss') {
      dragY = dy;
      const k = Math.min(1, Math.abs(dy) / (H() * 0.45));
      track.style.transition = 'none';
      track.style.transform = `translate3d(${-idx * W()}px,${dy}px,0) scale(${1 - k * 0.12})`;
      bg.style.opacity = String(1 - k * 0.85);
      root.classList.add('bzlb-dragging');
    }
  });
  const endPtr = (e) => {
    if (!pts.has(e.pointerId)) return;
    const up = pts.get(e.pointerId);
    pts.delete(e.pointerId);
    if (mode === 'pinch') {
      if (pts.size < 2) {
        if (s < 1.05) resetZoom(true); else { clampPan(); placeImg(true); }
        if (pts.size === 1) { const p = [...pts.values()][0]; start = { x: p.x, y: p.y, tx, ty, t: Date.now() }; mode = s > 1.02 ? 'pan' : 'none'; }
        else mode = null;
      }
      return;
    }
    if (pts.size > 0) return;
    const dx = e.clientX - start.x;
    if (mode === 'swipe') {
      const dt = Math.max(1, Date.now() - start.t), v = Math.abs(dx) / dt;
      const fwd = dx < 0;
      if ((Math.abs(dx) > W() * 0.2 || (v > 0.45 && Math.abs(dx) > 30)) && ((fwd && idx < n - 1) || (!fwd && idx > 0))) goTo(fwd ? idx + 1 : idx - 1);
      else placeTrack(0, true);
    } else if (mode === 'dismiss') {
      root.classList.remove('bzlb-dragging');
      if (Math.abs(dragY) > H() * 0.16) close();
      else { placeTrack(0, true); bg.style.opacity = ''; }
    } else if (mode === 'pan') {
      clampPan(); placeImg(true);
    } else if (!moved) {
      // toque simples: dentro da foto mostra/esconde os controlos, fora da foto fecha
      const f = fitSize(), r = stage.getBoundingClientRect();
      const left = r.left + (r.width - f.dw) / 2 + tx, top = r.top + (r.height - f.dh) / 2 + ty;
      const inside = up.x >= left && up.x <= left + f.dw * s && up.y >= top && up.y <= top + f.dh * s;
      const now = Date.now();
      if (!inside && s <= 1.02) { close(); }
      else if (now - lastTap < 300) {
        clearTimeout(tapTimer); lastTap = 0;
        if (s > 1.02) resetZoom(true); else { zoomAt(up.x, up.y, 2.6); placeImg(true); }
      } else {
        lastTap = now;
        clearTimeout(tapTimer);
        tapTimer = setTimeout(() => root.classList.toggle('bzlb-clean'), 260);
      }
    }
    mode = null;
  };
  stage.addEventListener('pointerup', endPtr);
  stage.addEventListener('pointercancel', (e) => { endPtr(e); if (!pts.size) { placeTrack(0, true); placeImg(true); bg.style.opacity = ''; root.classList.remove('bzlb-dragging'); } });
  // Rato/trackpad: roda para ampliar
  stage.addEventListener('wheel', (e) => {
    e.preventDefault();
    zoomAt(e.clientX, e.clientY, s * Math.exp(-e.deltaY * 0.0018));
    placeImg(false);
  }, { passive: false });

  document.addEventListener('keydown', onKey);
  window.addEventListener('resize', onResize);
  document.body.appendChild(root);
  _bzOpenOverlay();
  ensure(idx - 1); ensure(idx); ensure(idx + 1);
  placeTrack(0, false);
  paintUi();
  const first = root.querySelector('.bzlb-x'); if (first && first.focus) first.focus({ preventScroll: true });
}

// Guarda uma foto do feed/produto/reel no telemóvel SEM sair da app.
// Descarrega o ficheiro directamente (blob), sem abrir
// o link do Cloudinary num separador. Só se nada disto for possível (ex.:
// imagem de outra origem sem CORS) abre o link como último recurso.
let _bzSavingImg = false;
async function downloadImageUrl(url) {
  if (!url || _bzSavingImg) return;
  _bzSavingImg = true;
  try {
    toast('A guardar a foto…', 'info', 1500);
    const res = await fetch(url, { mode: 'cors' });
    if (!res.ok) throw new Error('http');
    const blob = await res.blob();
    const ext = ((blob.type || 'image/jpeg').split('/')[1] || 'jpg').split('+')[0].replace('jpeg', 'jpg');
    const filename = `bazares-${Date.now()}.${ext}`;
    const r = window.BazaresWeb && BazaresWeb.saveImage ? await BazaresWeb.saveImage(blob, filename) : null;
    if (r === true) { toast('Foto guardada na galeria.', 'ok'); return; }
    if (r === 'shared') return; // a folha de partilha já foi aberta
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    toast('Foto descarregada.', 'ok');
  } catch (e) {
    const dlUrl = (url.includes('res.cloudinary.com') && url.includes('/upload/'))
      ? url.replace('/upload/', '/upload/fl_attachment/') : url;
    const a = document.createElement('a');
    a.href = dlUrl; a.download = ''; a.rel = 'noopener'; a.target = '_blank';
    document.body.appendChild(a); a.click(); a.remove();
  } finally {
    _bzSavingImg = false;
  }
}
window.downloadImageUrl = downloadImageUrl;

// Partilhar a foto (folha de partilha do telemóvel).
async function shareImageUrl(url) {
  try {
    const res = await fetch(url, { mode: 'cors' });
    const blob = await res.blob();
    const ext = ((blob.type || 'image/jpeg').split('/')[1] || 'jpg').split('+')[0].replace('jpeg', 'jpg');
    const name = `bazares-${Date.now()}.${ext}`;
    const r = window.BazaresWeb && BazaresWeb.shareFile ? await BazaresWeb.shareFile(blob, name, { title: 'Foto do Sokofy' }) : null;
    if (r === null && navigator.canShare && navigator.canShare({ files: [new File([blob], name, { type: blob.type })] })) {
      await navigator.share({ files: [new File([blob], name, { type: blob.type })] });
    } else if (r === null) { toast('Partilha não disponível neste dispositivo.', 'warn'); }
  } catch (e) { toast('Não foi possível partilhar a foto.', 'err'); }
}

function openVideoLightbox(url) {
  if (!url) return;
  _bzReplaceOverlayRoot('img-lightbox-root');
  const div = document.createElement('div');
  div.id = 'img-lightbox-root';
  div.style.cssText = 'position:fixed;inset:0;background:rgba(6,10,20,.94);z-index:99999;display:flex;align-items:center;justify-content:center;padding:24px;animation:fadeIn .15s ease';
  div.innerHTML = `
    <button aria-label="Fechar" style="position:absolute;top:16px;right:16px;width:40px;height:40px;border-radius:50%;background:rgba(255,255,255,.12);border:none;color:#fff;display:flex;align-items:center;justify-content:center;cursor:pointer">
      <svg class="ico-inline" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
    </button>
    <div class="bzv"><video src="${esc(url)}" autoplay playsinline webkit-playsinline disablepictureinpicture controlslist="nodownload noremoteplayback"></video>
      <div class="bzv-bar"><button type="button" class="bzv-pp" aria-label="Pausar">${icon('pause', 18, 2)}</button><div class="bzv-seek" role="slider" aria-label="Posição do vídeo"><i><u></u></i></div><span class="bzv-time">0:00</span><button type="button" class="bzv-mute" aria-label="Som">${icon('volumeOn', 18, 2)}</button></div></div>
  `;
  (function bzVideoControls(root){
    const v = root.querySelector('video'), pp = root.querySelector('.bzv-pp'), mu = root.querySelector('.bzv-mute');
    const seek = root.querySelector('.bzv-seek'), fill = root.querySelector('.bzv-seek u'), tm = root.querySelector('.bzv-time');
    const fmt = (t) => { t = Math.max(0, Math.floor(t || 0)); return Math.floor(t / 60) + ':' + String(t % 60).padStart(2, '0'); };
    const paint = () => { pp.innerHTML = icon(v.paused ? 'play' : 'pause', 18, 2); pp.setAttribute('aria-label', v.paused ? 'Reproduzir' : 'Pausar'); };
    pp.addEventListener('click', (e) => { e.stopPropagation(); v.paused ? v.play().catch(() => {}) : v.pause(); });
    v.addEventListener('click', (e) => { e.stopPropagation(); v.paused ? v.play().catch(() => {}) : v.pause(); });
    v.addEventListener('play', paint); v.addEventListener('pause', paint);
    mu.addEventListener('click', (e) => { e.stopPropagation(); v.muted = !v.muted; mu.innerHTML = icon(v.muted ? 'volumeOff' : 'volumeOn', 18, 2); });
    v.addEventListener('timeupdate', () => { fill.style.width = (v.duration ? v.currentTime / v.duration * 100 : 0) + '%'; tm.textContent = fmt(v.currentTime); });
    const to = (e) => { const r = seek.getBoundingClientRect(); const x = (e.touches ? e.touches[0].clientX : e.clientX) - r.left; if (v.duration) v.currentTime = Math.min(1, Math.max(0, x / r.width)) * v.duration; };
    seek.addEventListener('pointerdown', (e) => { e.stopPropagation(); to(e); const mv = (ev) => to(ev); const up = () => { window.removeEventListener('pointermove', mv); window.removeEventListener('pointerup', up); }; window.addEventListener('pointermove', mv); window.addEventListener('pointerup', up); });
    root.querySelector('.bzv-bar').addEventListener('click', (e) => e.stopPropagation());
  })(div);
  div.querySelector('button').addEventListener('click', () => _bzCloseOverlayEl(div));
  div.addEventListener('click', e => { if (e.target === div) _bzCloseOverlayEl(div); });
  document.addEventListener('keydown', function onEsc(e){ if(e.key==='Escape'){ _bzCloseOverlayEl(div); document.removeEventListener('keydown', onEsc); } });
  document.body.appendChild(div);
  _bzOpenOverlay();
}

// Folha de acções para a foto de perfil do próprio utilizador: ver em
// grande ou trocar. onChangeClick deve accionar o input file escondido.
function openOwnPhotoSheet(url, onChangeClick) {
  const item = (iconName, title, onclick) => `
    <button class="btn-ghost" style="display:flex;align-items:center;gap:12px;width:100%;text-align:left;padding:12px;border-radius:var(--r);border:1px solid var(--brd)" onclick="${onclick}">
      <div style="width:36px;height:36px;border-radius:50%;background:var(--b-50);color:var(--g-green);display:flex;align-items:center;justify-content:center;flex-shrink:0">${icon(iconName, 18)}</div>
      <div style="font-weight:700;font-size:14px">${title}</div>
    </button>`;
  openModal(`
    <div class="modal-hd"><h3>Foto de perfil</h3><button class="modal-x" onclick="closeModal()">${icon('close',18,2)}</button></div>
    <div style="display:flex;flex-direction:column;gap:10px">
      ${url ? item('image', 'Ver foto de perfil', `closeModal();openImageLightbox('${esc(url)}')`) : ''}
      ${item('camera', 'Trocar foto de perfil', `closeModal();__ownPhotoChange()`)}
    </div>
  `);
  window.__ownPhotoChange = () => { closeModal(); onChangeClick(); };
}

// ─── SELECTOR VISUAL DE PAGAMENTO ───────────────────────────────────
// Cartões grandes e reconhecíveis em vez de um <select> nativo — mais
// fáceis de usar com o dedo e mais claros para quem não é técnico.
const PAY_OPTIONS = [
  { v: 'Pagamento na entrega', icon: '<svg class="ico-inline" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="1" y="3" width="15" height="13"/><polygon points="16 8 20 8 23 11 23 16 16 16 16 8"/><circle cx="5.5" cy="18.5" r="2.5"/><circle cx="18.5" cy="18.5" r="2.5"/></svg>' },
  { v: 'M-Pesa', icon: '<svg class="ico-inline" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="5" y="2" width="14" height="20" rx="2"/><line x1="12" y1="18" x2="12.01" y2="18"/></svg>' },
  { v: 'e-Mola', icon: '<svg class="ico-inline" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12V7H5a2 2 0 0 1 0-4h14v4"/><path d="M3 5v14a2 2 0 0 0 2 2h16v-5"/><path d="M18 12a2 2 0 0 0 0 4h4v-4z"/></svg>' },
  { v: 'Mkesh', icon: '<svg class="ico-inline" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="1" y="4" width="22" height="16" rx="2"/><line x1="1" y1="10" x2="23" y2="10"/></svg>' },
  { v: 'Transferência Bancária', icon: '<svg class="ico-inline" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="3" y1="21" x2="21" y2="21"/><line x1="5" y1="21" x2="5" y2="10"/><line x1="9" y1="21" x2="9" y2="10"/><line x1="15" y1="21" x2="15" y2="10"/><line x1="19" y1="21" x2="19" y2="10"/><polygon points="12 3 3 8 21 8"/></svg>' },
];
function payGridHtml(name, selected) {
  selected = selected || PAY_OPTIONS[0].v;
  return `<div class="pay-grid" role="radiogroup" aria-label="Método de pagamento">${PAY_OPTIONS.map(o => `
    <label class="pay-opt${o.v === selected ? ' checked' : ''}">
      <input type="radio" name="${name}" value="${esc(o.v)}"${o.v === selected ? ' checked' : ''} onchange="selectPayOption(this)">
      ${o.icon}<span>${esc(o.v)}</span>
    </label>`).join('')}</div>`;
}
function selectPayOption(radio) {
  const grid = radio.closest('.pay-grid');
  grid.querySelectorAll('.pay-opt').forEach(l => l.classList.remove('checked'));
  radio.closest('.pay-opt').classList.add('checked');
}
function getPayGridValue(name) {
  return document.querySelector(`input[name="${name}"]:checked`)?.value || PAY_OPTIONS[0].v;
}

// NOTA: esta função estava a ser chamada em dashboard.html e profile.html
// mas nunca tinha sido definida em lado nenhum — isso causava um
// ReferenceError não apanhado ao montar o dashboard do vendedor, que
// interrompia o render depois dos dados já terem chegado da API,
// deixando o spinner preso no ecrã para sempre.
function userPhoto(user) {
  return user?.avatarUrl || null;
}

// ─── ICON SYSTEM (outline, stroke-based — substitui emojis na UI de navegação) ──
// Uso: icon('bell', 18) devolve um <svg> inline herdando currentColor.
const ICONS = {
  chevronRight: '<polyline points="9 18 15 12 9 6"/>',
  chevronLeft:  '<polyline points="15 18 9 12 15 6"/>',
  chevronDown:  '<polyline points="6 9 12 15 18 9"/>',
  undo:        '<path d="M3 7v6h6"/><path d="M3 13a9 9 0 1 1 2.6 6.4"/>',
  sync:        '<path d="M23 4v6h-6"/><path d="M1 20v-6h6"/><path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15"/>',
  redo:        '<path d="M21 7v6h-6"/><path d="M21 13a9 9 0 1 0-2.6 6.4"/>',
  menu:        '<path d="M4 6h16M4 12h16M4 18h16"/>',
  bell:        '<path d="M18 8a6 6 0 1 0-12 0c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/>',
  search:      '<circle cx="11" cy="11" r="7"/><path d="M21 21l-4.3-4.3"/>',
  userPlus:    '<circle cx="9" cy="8" r="4"/><path d="M1 21c0-4.4 3.6-8 8-8s8 3.6 8 8"/><line x1="19" y1="8" x2="19" y2="14"/><line x1="16" y1="11" x2="22" y2="11"/>',
  at:          '<circle cx="12" cy="12" r="4"/><path d="M16 8v5a3 3 0 0 0 6 0v-1a10 10 0 1 0-3.9 7.9"/>',
  shield:      '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/>',
  cart:        '<circle cx="9" cy="21" r="1"/><circle cx="20" cy="21" r="1"/><path d="M1 1h4l2.68 13.39a2 2 0 0 0 2 1.61h9.72a2 2 0 0 0 2-1.61L23 6H6"/>',
  user:        '<circle cx="12" cy="8" r="4"/><path d="M4 21c0-4.4 3.6-8 8-8s8 3.6 8 8"/>',
  userMinus:   '<circle cx="9" cy="8" r="4"/><path d="M1 21c0-4.4 3.6-8 8-8s8 3.6 8 8"/><line x1="17" y1="11" x2="23" y2="11"/>',
  slash:       '<circle cx="12" cy="12" r="10"/><line x1="4.93" y1="4.93" x2="19.07" y2="19.07"/>',
  moon:        '<path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8Z"/>',
  home:        '<path d="M3 9.5 12 3l9 6.5"/><path d="M5 10v10h14V10"/>',
  store:       '<path d="M3 9 4.5 4h15L21 9"/><path d="M3 9v10a1 1 0 0 0 1 1h16a1 1 0 0 0 1-1V9"/><path d="M3 9h18"/><path d="M9 20v-6h6v6"/>',
  box:         '<path d="M21 8 12 3 3 8v8l9 5 9-5Z"/><path d="M3 8l9 5 9-5"/><path d="M12 13v8"/>',
  tag:         '<path d="M20.6 12.6 12.6 20.6a2 2 0 0 1-2.8 0L3 13.8V3h10.8l6.8 6.8a2 2 0 0 1 0 2.8Z"/><circle cx="7.5" cy="7.5" r="1.5" fill="currentColor" stroke="none"/>',
  grid:        '<rect x="3" y="3" width="7" height="9" rx="1.5"/><rect x="14" y="3" width="7" height="5" rx="1.5"/><rect x="14" y="12" width="7" height="9" rx="1.5"/><rect x="3" y="16" width="7" height="5" rx="1.5"/>',
  chat:        '<path d="M21 11.5a8.4 8.4 0 0 1-1.1 4.2L21 20l-4.4-1.1a8.5 8.5 0 1 1 4.4-7.4Z"/>',
  wallet:      '<rect x="3" y="6" width="18" height="13" rx="2"/><path d="M3 10h18"/><path d="M16 14.5h2"/>',
  link:        '<path d="M9 13a4.5 4.5 0 0 0 6 0l3-3a4.5 4.5 0 1 0-6-6l-1 1"/><path d="M15 11a4.5 4.5 0 0 0-6 0l-3 3a4.5 4.5 0 1 0 6 6l1-1"/>',
  heart:       '<path d="M12 20.5s-7.5-4.6-10-9.3C0.3 7.8 1.8 4 5.6 3.4 8 3 10 4 12 6.5 14 4 16 3 18.4 3.4 22.2 4 23.7 7.8 22 11.2 19.5 15.9 12 20.5 12 20.5Z"/>',
  settings:    '<circle cx="12" cy="12" r="3"/><path d="M19.4 13a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V19a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1Z"/>',
  support:     '<circle cx="12" cy="12" r="9"/><path d="M12 16v-1.5c0-1 .6-1.5 1.3-2 .8-.6 1.4-1.1 1.4-2.1A2.7 2.7 0 0 0 12 7.7a2.7 2.7 0 0 0-2.7 2.7"/><circle cx="12" cy="18.3" r="0.6" fill="currentColor" stroke="none"/>',
  logout:      '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><path d="M16 17l5-5-5-5"/><path d="M21 12H9"/>',
  pulse:       '<path d="M3 12h4l2 8 4-16 2 8h6"/>',
  flag:        '<path d="M5 21V4"/><path d="M5 4h14l-3 4 3 4H5"/>',
  megaphone:   '<path d="M3 11v2a2 2 0 0 0 2 2h1l3 5 1-5h2l8 4V6l-8 4H6a2 2 0 0 0-2 2v-1"/>',
  bars:        '<path d="M5 21V10"/><path d="M12 21V4"/><path d="M19 21v-7"/>',
  clipboard:   '<rect x="5" y="4" width="14" height="17" rx="2"/><path d="M9 4V3a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v1"/><path d="M9 11h6"/><path d="M9 15h6"/>',
  envelope:    '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 7l9 6 9-6"/>',
  sparkle:     '<path d="M12 3v4M12 17v4M3 12h4M17 12h4M5.6 5.6l2.8 2.8M15.6 15.6l2.8 2.8M18.4 5.6l-2.8 2.8M8.4 15.6l-2.8 2.8"/>',
  percent:     '<line x1="19" y1="5" x2="5" y2="19"/><circle cx="6.5" cy="6.5" r="2.5"/><circle cx="17.5" cy="17.5" r="2.5"/>',
  calendar:    '<rect x="3" y="4.5" width="18" height="16" rx="2"/><line x1="3" y1="9.5" x2="21" y2="9.5"/><line x1="8" y1="2.5" x2="8" y2="6.5"/><line x1="16" y1="2.5" x2="16" y2="6.5"/>',
  pencil:      '<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/>',
  bulb:        '<path d="M9 18h6"/><path d="M10 22h4"/><path d="M12 2a7 7 0 0 0-4 12.7c.7.5 1 1.3 1 2.3h6c0-1 .3-1.8 1-2.3A7 7 0 0 0 12 2z"/>',
  folder:      '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
  lock:        '<rect x="4" y="10.5" width="16" height="10" rx="2"/><path d="M7.5 10.5V7a4.5 4.5 0 0 1 9 0v3.5"/>',
  trash:       '<polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6M14 11v6M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/>',
  checkCircle: '<circle cx="12" cy="12" r="10"/><path d="M8 12.5l2.5 2.5L16 9"/>',
  alertTriangle: '<path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/>',
  helpCircle: '<circle cx="12" cy="12" r="10"/><path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3"/><line x1="12" y1="17" x2="12.01" y2="17"/>',
  refresh:     '<path d="M23 4v6h-6"/><path d="M1 20v-6h6"/><path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15"/>',
  flame:       '<path d="M8.5 14.5A2.5 2.5 0 0 0 11 12c0-1.38-.5-2-1-3-1.072-2.143-.224-4.054 2-6 .5 2.5 2 4.9 4 6.5 2 1.6 3 3.5 3 5.5a7 7 0 1 1-14 0c0-1.153.433-2.294 1-3a2.5 2.5 0 0 0 2.5 2.5z"/>',
  // Adicionados para a barra de ferramentas do editor de vídeo/imagem
  // (estilo CapCut): antes 'rotateLeft'/'rotateRight'/'type' eram
  // usados em video-editor.js mas nunca tinham entrada aqui, por isso
  // saíam como <svg> vazio (ícone em branco) — bug pré-existente,
  // agora corrigido de caminho.
  rotateLeft:  '<path d="M1 4v6h6"/><path d="M3.51 15a9 9 0 1 0 2.13-9.36L1 10"/>',
  rotateRight: '<path d="M23 4v6h-6"/><path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"/>',
  type:        '<polyline points="4 7 4 4 20 4 20 7"/><line x1="9" y1="20" x2="15" y2="20"/><line x1="12" y1="4" x2="12" y2="20"/>',
  music:       '<path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/>',
  sliders:     '<line x1="4" y1="21" x2="4" y2="14"/><line x1="4" y1="10" x2="4" y2="3"/><line x1="12" y1="21" x2="12" y2="12"/><line x1="12" y1="8" x2="12" y2="3"/><line x1="20" y1="21" x2="20" y2="16"/><line x1="20" y1="12" x2="20" y2="3"/><line x1="1" y1="14" x2="7" y2="14"/><line x1="9" y1="8" x2="15" y2="8"/><line x1="17" y1="16" x2="23" y2="16"/>',
  filterFunnel:'<polygon points="22 3 2 3 10 12.46 10 19 14 21 14 12.46 22 3"/>',
  trophy:      '<path d="M8 21h8M12 17v4M7 4h10v5a5 5 0 0 1-10 0V4z"/><path d="M17 6h3a2 2 0 0 1-2 4M7 6H4a2 2 0 0 0 2 4"/>',
  star:        '<path d="M12 2.5l2.9 6.6 7.1.7-5.4 4.7 1.6 7-6.2-3.7-6.2 3.7 1.6-7-5.4-4.7 7.1-.7z"/>',
  check:       '<path d="M20 6 9 17l-5-5"/>',
  clock:       '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3.5 2"/>',
  close:       '<path d="M18 6 6 18"/><path d="M6 6l12 12"/>',
  qrcode:      '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><path d="M14 14h3v3h-3zM20 14h1v1h-1zM14 20h1v1h-1zM18 18h3v3h-3z"/>',
  image:       '<rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="M21 15l-5-5L5 21"/>',
  camera:      '<path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"/><circle cx="12" cy="13" r="4"/>',
  compass:     '<circle cx="12" cy="12" r="10"/><polygon points="16.24 7.76 14.12 14.12 7.76 16.24 9.88 9.88 16.24 7.76" fill="currentColor" stroke="none"/>',
  pin:         '<path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"/><circle cx="12" cy="10" r="3"/>',
  arrowRight:  '<line x1="5" y1="12" x2="19" y2="12"/><polyline points="12 5 19 12 12 19"/>',
  play:        '<polygon points="6 3 20 12 6 21 6 3"/>',
  pause:       '<rect x="6" y="4" width="4" height="16" rx="1"/><rect x="14" y="4" width="4" height="16" rx="1"/>',
  video:       '<rect x="2" y="6" width="14" height="12" rx="2"/><path d="M23 7l-7 5 7 5V7z"/>',
  share:       '<circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><line x1="8.59" y1="13.51" x2="15.42" y2="17.49"/><line x1="15.41" y1="6.51" x2="8.59" y2="10.49"/>',
  plus:        '<path d="M12 5v14M5 12h14"/>',
  bookmark:    '<path d="M6 3h12a1 1 0 0 1 1 1v17l-7-4-7 4V4a1 1 0 0 1 1-1z"/>',
  bellOff:     '<path d="M13.73 21a2 2 0 0 1-3.46 0"/><path d="M18.63 13A17.89 17.89 0 0 1 18 8"/><path d="M6.26 6.26A5.86 5.86 0 0 0 6 8c0 7-3 9-3 9h14"/><path d="M18 8a6 6 0 0 0-9.33-5"/><line x1="1" y1="1" x2="23" y2="23"/>',
  volumeOn:    '<polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" fill="currentColor" stroke="none"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/>',
  volumeOff:   '<polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" fill="currentColor" stroke="none"/><line x1="23" y1="9" x2="17" y2="15"/><line x1="17" y1="9" x2="23" y2="15"/>',
  send:        '<line x1="22" y1="2" x2="11" y2="13"/><polygon points="22 2 15 22 11 13 2 9 22 2"/>',
  more:        '<circle cx="5" cy="12" r="1.6" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="1.6" fill="currentColor" stroke="none"/><circle cx="19" cy="12" r="1.6" fill="currentColor" stroke="none"/>',
  eye:         '<path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/>',
  eyeOff:      '<path d="M17.94 17.94A10.94 10.94 0 0 1 12 20c-7 0-11-8-11-8a20.6 20.6 0 0 1 5.06-5.94M9.9 4.24A10.94 10.94 0 0 1 12 4c7 0 11 8 11 8a20.6 20.6 0 0 1-3.22 4.42"/><path d="M14.12 14.12a3 3 0 1 1-4.24-4.24"/><line x1="1" y1="1" x2="23" y2="23"/>',
  // ── Reacções (estilo Facebook) — Gosto/Riso/Uau/Triste/Ira/Coragem;
  // "Adoro" continua a usar o ícone `heart` já existente acima. ──────
  thumbsUp:    '<path d="M7 11v10H4a1 1 0 0 1-1-1v-8a1 1 0 0 1 1-1h3z"/><path d="M7 11l4.5-8a2 2 0 0 1 2 2l-1 5h5.5a2 2 0 0 1 2 2.4l-1.6 7A2 2 0 0 1 16.4 21H10a3 3 0 0 1-3-3"/>',
  // Riso/Uau/Triste/Ira deixaram de ser caras redondas com "olhinhos"
  // (ficavam com ar de emoji de desenho animado) — agora são símbolos
  // abstratos únicos, ao estilo Apple Tapback: mais discretos e премium.
  laugh:       '<path d="M5 10c0 3.9 3.1 7 7 7s7-3.1 7-7"/><path d="M5 10c0-1 .8-1.5 1.6-1M19 10c0-1-.8-1.5-1.6-1"/>',
  wow:         '<circle cx="12" cy="13" r="3.4"/><path d="M12 5.5v2.4"/>',
  sad:         '<path d="M5 15c0-3.9 3.1-7 7-7s7 3.1 7 7"/>',
  angry:       '<path d="M8.5 14.5A2.5 2.5 0 0 0 11 12c0-1.38-.5-2-1-3-1.072-2.143-.224-4.054 2-6 .5 2.5 2 4.9 4 6.5 2 1.6 3 3.5 3 5.5a7 7 0 1 1-14 0c0-1.153.433-2.294 1-3a2.5 2.5 0 0 0 2.5 2.5z"/>',
  muscle:      '<path d="M2.5 14.2c1-.9 2.3-1 3.2.1l.9 1.1c.5-2.1 2-3.8 4.1-4.6V7.3a1.8 1.8 0 0 1 1.8-1.8h.8a1.8 1.8 0 0 1 1.8 1.8v1.4c1.5-.2 3 .3 3.9 1.5.9 1.1 1.2 2.5.8 3.9l-.7 2.7a3 3 0 0 1-2.9 2.2H10a4 4 0 0 1-3-1.4l-3.3-3.7"/>',
  // Comunidades/Grupos — duas pessoas, para distinguir de "user" (uma
  // só pessoa, usado em Perfil).
  users:       '<path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/>',
};
const icon = Bazares.Utils.memoize((name, size = 18, strokeWidth = 1.8) => {
  const body = ICONS[name] || '';
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${strokeWidth}" stroke-linecap="round" stroke-linejoin="round" style="display:block">${body}</svg>`;
});
try { if (typeof window !== "undefined" && !window.icon) window.icon = icon; } catch (_) {} // mente.js lê root.icon (const não vai para o window)

// ─── BOTTOM TAB NAVIGATION (mobile) ──────────────────────────────────
// Barra fixa inferior, no estilo de apps nativos. `active` é a chave da
// aba corrente (home|categorias|vender|chat|perfil); `role` decide para
// onde o botão central "Vender" leva, já que cada tipo de conta tem uma
// ação central diferente.
function _bnCenterTarget(role) {
  if (role === 'ADMIN') return () => go('my-bazar.html');
  return () => openCreateSheet(); // conta única: todos criam (post, produto, história, reel)
}

// ─── Folha de criação unificada ("+" central da barra inferior) ─────
// Ao estilo Instagram/Facebook: um único botão de publicar que depois
// pergunta o quê. Quatro coisas diferentes, com nomes e descrições que
// não se confundem entre si:
//   • Post  — uma publicação de texto/foto no feed (novidade, promoção)
//   • Produto  — um artigo à venda na loja (fotos, preço, categoria)
//   • História — uma foto que desaparece em 24h
//   • Reel     — um vídeo curto vertical, ao estilo Instagram/TikTok
// Antes este menu só abria depois de perguntar ao servidor se o
// vendedor já tinha Bazar (para escolher logo o destino certo) — por
// isso o "+" demorava a reagir ao toque, sempre, mesmo em boa ligação.
// Já não precisa: anuncio.html/historia.html/newreels.html já fazem
// essa mesma verificação sozinhas ao abrir (mostram "Criar o meu
// Bazar" se for preciso), por isso o menu agora abre instantaneamente
// e deixa cada página tratar disso, sem duplicar o pedido.
// Ronda "botão + estilo Instagram" (pedido do Darwin, com print de
// referência) — SÓ o visual muda aqui: lista plana, ícone simples num
// quadrado com contorno (sem círculo colorido em gradiente), só o
// título (sem subtítulo/seta), separadores finos entre linhas, "Criar"
// centrado no topo — inspirado no print, sem ser uma cópia 1:1 (ex.:
// mantemos o "X" de fechar, discreto, em vez de depender só do gesto
// de arrastar). As 5 opções e os onclick/destinos são exactamente os
// mesmos de sempre — nada de novo foi implementado, só a apresentação.
function openCreateSheet() {
  const item = (iconName, title, onclick) => `
    <button class="cs-item" onclick="${onclick}">
      <div class="cs-item-ico">${icon(iconName, 21, 1.8)}</div>
      <div class="cs-item-title">${title}</div>
    </button>`;

  const to = (dest) => `closeModal();go('${dest}')`;

  openModal(`
    <div class="cs-hd"><h3>Criar</h3><button class="modal-x cs-hd-x" onclick="closeModal()" aria-label="Fechar">${icon('close', 16, 2)}</button></div>
    <div class="cs-list">
      ${item('megaphone', 'Post', to('anuncio.html'))}
      ${item('box', 'Produto', to('novoproduto.html'))}
      ${item('clock', 'História', to('historia.html'))}
      ${item('video', 'Reel', to('newreels.html'))}
      ${item('folder', 'Rascunhos', to('rascunhos.html'))}
    </div>
  `);
}
function renderBottomNav(active = 'home', role = 'BUYER', unread = 0) {
  const item = (key, label, iconName, href) => `
    <button class="bn-item${active === key ? ' active' : ''}" onclick="go('${href}')" aria-label="${label}">
      ${key === 'chat' && unread ? `<span class="badge-dot">${unread}</span>` : ''}
      ${icon(iconName, 21)}<span>${label}</span>
    </button>`;
  return `
    <nav class="bottom-nav">
      ${item('home', 'Início', 'home', 'home.html')}
      ${item('descobrir', 'Explorar', 'compass', 'explorar.html')}
      <button class="bn-item bn-item-main" onclick="_bnGoCenter()" aria-label="Criar">
        <div class="bn-item-main-ico">+</div><span>Criar</span>
      </button>
      ${item('chat', 'Chat', 'chat', 'chat.html')}
      ${item('perfil', 'Perfil', 'user', 'pessoa.html')}
    </nav>`;
}
let _bnRole = 'BUYER';
function _bnGoCenter() { _bnCenterTarget(_bnRole)(); }
// Pedido do Darwin: "Facebook não é lento a trocar de separador" — o
// Facebook faz isto porque já tem as outras abas prontas em memória
// ANTES de tocares nelas. Aqui cada troca de página só começava a
// pedir o HTML seguinte no preciso instante do toque (ver fetchHtml em
// spa-router.js) — mesmo com o SPA a evitar reload, essa primeira
// espera pela rede sente-se sempre, sobretudo em 3G/4G moçambicana.
// Assim que a bottom-nav aparece (ou seja, em toda página com ela),
// aproveita-se o tempo morto do browser (requestIdleCallback — nunca
// compete com o que a própria página ainda esteja a carregar) para
// pedir o HTML das OUTRAS 3 páginas do menu em segundo plano. Ficam em
// htmlCache (ver spa-router.js) prontas — ao tocar a sério, navigate()
// já não espera pela rede, só troca o conteúdo. Só as 4 páginas fixas
// da bottom-nav (sem parâmetros, sempre o mesmo URL para todos) —
// cartões de produto/loja continuam a pedir na hora, cada um tem um
// id diferente e pré-carregar todos seria desperdício de dados.
const BN_DESTS = { home: '/home.html', descobrir: '/explorar.html', chat: '/chat.html', perfil: '/pessoa.html' };
function _prefetchBottomNav(active) {
  if (!window.BazaresRouter || typeof BazaresRouter.prefetch !== 'function') return;
  const run = () => {
    Object.keys(BN_DESTS).forEach((key) => {
      if (key === active) return; // já estamos aqui — nada a pré-carregar
      BazaresRouter.prefetch(BN_DESTS[key]);
    });
  };
  if (window.requestIdleCallback) window.requestIdleCallback(run, { timeout: 2000 });
  else setTimeout(run, 300);
}
function mountBottomNav(active, role, unread = 0) {
  _bnRole = role;
  document.body.classList.add('has-bottom-nav');
  let root = document.getElementById('bottom-nav-root');
  if (!root) { root = document.createElement('div'); root.id = 'bottom-nav-root'; document.body.appendChild(root); }
  root.innerHTML = renderBottomNav(active, role, unread);
  _prefetchBottomNav(active);
}
// A bottom-nav vive fora de #main (é anexada directo ao <body>), por
// isso a navegação SPA — que só troca o innerHTML de #main — nunca a
// limpa sozinha. Sem isto, uma página que NÃO chama mountBottomNav
// (ex.: index.html depois de um logout, login.html, register.html)
// herda a bottom-nav que ficou presa da página anterior, mostrando ao
// mesmo tempo o topo de convidado ("Entrar"/"Criar conta") e a
// navegação de utilizador autenticado por baixo.
function unmountBottomNav() {
  document.body.classList.remove('has-bottom-nav');
  const root = document.getElementById('bottom-nav-root');
  if (root) root.innerHTML = '';
}
// Mesma classe de bug que a bottom-nav: estes overlays (modal, partilha,
// comentários, história, editores de foto/vídeo, visualizador de fotos
// do feed/lightbox) também são anexados direct ao <body> — fora de
// #main — e só se limpam a si próprios quando o utilizador clica em
// fechar. Se a navegação SPA acontecer com um destes ainda aberto
// (ex.: um link dentro do modal, ou go() chamado por código), ficava
// preso por cima da página seguinte tal como acontecia com a
// bottom-nav. Rede de segurança: cada página nova arranca sempre sem
// overlays da página anterior — usa Bazares.History.closeTop() (o
// mesmo mecanismo do botão voltar) em vez de só esvaziar o innerHTML,
// para também correr a limpeza própria de cada um (revogar URLs de
// blob nos editores, repor _cmModal, etc.) e não só a visual.
function unmountStaleOverlays() {
  if (window.Bazares?.History) { while (Bazares.History.closeTop()) {} }
  // reaction-picker-root e modal-root não estão no registo de
  // closeTop() (são transitórios/têm gestão própria) — limpos à parte.
  ['modal-root', 'reaction-picker-root']
    .forEach((id) => { const el = document.getElementById(id); if (el) el.innerHTML = ''; });
  // sticky-cta-mount (checkout/cart/bazar/product/novoproduto.html) e
  // pp-confirm-bar (my-products.html) são inseridos direct no <body>
  // com insertAdjacentHTML/appendChild, não como filho de um root
  // reutilizável — por isso precisam de ser removidos (não só
  // esvaziados) para não deixar uma barra flutuante presa na página
  // seguinte.
  document.getElementById('sticky-cta-mount')?.remove();
  document.getElementById('pp-confirm-bar')?.remove();
  document.body.classList.remove('has-sticky-cta');
  document.body.style.overflow = '';
  // notif-panel (dropdown de notificações do topbar) não é registado como
  // overlay do Bazares.History nem tem fecho ao clicar fora — sem isto
  // ficava "aberto" e visível na página seguinte se o utilizador navegasse
  // sem clicar numa notificação.
  document.getElementById('notif-panel')?.classList.remove('open');
  if (typeof _notifPanelOpen !== 'undefined') window._notifPanelOpen = false;
}

// ─── BRAND MARK (loja/bazar — assinatura visual Sokofy) ────────────────────
// Redesenho premium: toldo de loja (awning) com listras em verde/dourado
// sobre uma fachada simples com porta — lê-se como "loja" mesmo em tamanhos
// pequenos (favicon, avatar de app), mantendo a paleta da marca.
function brandMark(size = 38) {
  return `<svg width="${size}" height="${size}" viewBox="0 0 76 76" xmlns="http://www.w3.org/2000/svg" style="display:block;flex-shrink:0">
    <defs>
      <linearGradient id="bzMarkGrad" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0" style="stop-color:var(--b-400)"/><stop offset="1" style="stop-color:var(--b-600)"/>
      </linearGradient>
      <clipPath id="bzMarkClip"><rect width="76" height="76" rx="19"/></clipPath>
    </defs>
    <rect width="76" height="76" rx="19" fill="url(#bzMarkGrad)"/>
    <!-- toldo capulana (laranja · branco · verde · branco · laranja), simétrico -->
    <path d="M12 30 15 18Q15.8 14.5 19.5 14.5H56.5Q60.2 14.5 61 18L64 30Z" fill="#fff"/>
    <path d="M19 17h7.6l-1.6 13h-9.5z" fill="#F59E0B"/>
    <path d="M34.2 17h7.6l1.5 13h-9z" fill="#00922F"/>
    <path d="M49.4 17H57l3.5 13h-9z" fill="#F59E0B"/>
    <path d="M12 30h52v3.4a2.6 2.6 0 0 1-2.6 2.6H14.6A2.6 2.6 0 0 1 12 33.4z" fill="#fff"/>
    <!-- fachada e porta -->
    <path d="M19 36v20a3 3 0 0 0 3 3h32a3 3 0 0 0 3-3V36" fill="none" stroke="#fff" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/>
    <path d="M32 59V47a3 3 0 0 1 3-3h6a3 3 0 0 1 3 3v12" fill="none" stroke="#fff" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/>
  </svg>`;
}

// Versão compacta do símbolo (sem retângulo de fundo), para uso sobre
// superfícies que já têm a cor de marca — ex. rodapé escuro.
function brandGlyph(size = 24, color = '#fff') {
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="${color}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="display:block;flex-shrink:0">
    <path d="M4 9.5 5 4h14l1 5.5"/>
    <path d="M4 9.5h16v1.3A1.7 1.7 0 0 1 18.3 12.5H5.7A1.7 1.7 0 0 1 4 10.8Z"/>
    <path d="M6 12.5V19a1 1 0 0 0 1 1h10a1 1 0 0 0 1-1v-6.5"/>
    <path d="M10 20v-4a1 1 0 0 1 1-1h2a1 1 0 0 1 1 1v4"/>
  </svg>`;
}

// ─── TOAST ──────────────────────────────────────────────────────
// Banner no topo do ecrã: ícone animado (chip colorido), mensagem clara e
// botão fechar. Comportamento profissional:
//   • mensagem repetida NÃO empilha: o toast existente ganha um contador (×2)
//     e o tempo recomeça — nunca há 5 cópias do mesmo aviso;
//   • no máximo 3 visíveis (o mais antigo sai);
//   • a duração acompanha o tipo (erro fica mais tempo) e o tamanho do texto;
//   • pausa enquanto se toca/segura (ou o rato está por cima) e retoma depois;
//   • botão de acção opcional: toast(msg,'info',null,{action:{label,onClick}});
//   • opts.silent não toca som (para quando já tocou outro, ex.: publicação);
//   • leitores de ecrã: erros/avisos anunciam-se como alerta;
//   • HTML da mensagem é filtrado (só <b>, <i>, <br> e ícones <svg>);
//   • sem animações (movimento reduzido) o toast sai na mesma.
// Devolve { dismiss() } para quem precisar de o fechar por código.
const _TOAST_MAX = 3;
const _TOAST_ALLOWED = /^(B|STRONG|I|EM|BR|SPAN|SVG|PATH|CIRCLE|POLYLINE|POLYGON|LINE|RECT|G|ELLIPSE)$/i;
function _toastSafeHtml(html) {
  try {
    const tpl = document.createElement('template');
    tpl.innerHTML = String(html);
    const walk = (node) => {
      Array.from(node.childNodes).forEach((ch) => {
        if (ch.nodeType === 3) return;
        if (ch.nodeType !== 1) { ch.remove(); return; }
        if (!_TOAST_ALLOWED.test(ch.tagName)) {
          // tag não permitida: mantém só o texto (nunca o elemento nem os seus atributos)
          ch.replaceWith(document.createTextNode(ch.textContent || ''));
          return;
        }
        Array.from(ch.attributes).forEach((at) => {
          const n = at.name.toLowerCase();
          if (n.startsWith('on') || /javascript:/i.test(at.value) || n === 'style' && /url\(|expression/i.test(at.value)) ch.removeAttribute(at.name);
        });
        walk(ch);
      });
    };
    walk(tpl.content);
    return tpl.innerHTML;
  } catch (e) { return String(html).replace(/[<>&]/g, ''); }
}
function toast(msg, type = 'ok', dur = null, opts = null) {
  opts = opts || {};
  if (type === 'success') type = 'ok'; else if (type === 'error') type = 'err'; else if (type === 'warning') type = 'warn';
  if (!['ok', 'err', 'warn', 'info'].includes(type)) type = 'info';
  if (msg && typeof msg === 'object') msg = msg.message || '';
  msg = String(msg == null ? '' : msg);
  if (!msg.trim()) return { dismiss() {} };
  const html = _toastSafeHtml(msg);
  const plain = msg.replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim();

  // Duração: explícita manda; senão depende do tipo + comprimento (tempo de leitura).
  if (dur == null || dur === 3800) {
    const base = { ok: 3200, info: 3600, warn: 4800, err: 5600 }[type];
    dur = Math.min(9000, base + Math.max(0, plain.length - 40) * 35);
  }
  if (opts.action) dur = Math.max(dur, 6000);

  let root = document.getElementById('toast-root');
  if (!root) {
    root = document.createElement('div');
    root.id = 'toast-root';
    root.setAttribute('aria-live', 'polite');
    root.setAttribute('role', 'region');
    root.setAttribute('aria-label', 'Notificações');
    document.body.appendChild(root);
  }

  // Repetida e ainda visível: só reforça o contador, recomeça o tempo e vibra a bolinha.
  const key = type + '|' + plain;
  const dup = Array.from(root.querySelectorAll('.toast-el')).find((t) => t._key === key && !t._dismissed);
  if (dup) {
    dup._count = (dup._count || 1) + 1;
    let badge = dup.querySelector('.t-count');
    if (!badge) { badge = document.createElement('span'); badge.className = 't-count'; dup.querySelector('.t-msg').appendChild(badge); }
    badge.textContent = '×' + dup._count;
    dup.classList.remove('t-bump'); void dup.offsetWidth; dup.classList.add('t-bump');
    dup._restart && dup._restart(dur);
    return { dismiss: () => dup._dismiss && dup._dismiss() };
  }

  // Som + toque (a menos que a página peça silêncio — já tocou outro som a seguir a esta acção).
  if (!opts.silent) {
    try { if (window.BzSfx) BzSfx.play(type === 'ok' ? 'ok' : type === 'err' ? 'err' : type === 'warn' ? 'warn' : 'info'); } catch (e) {}
    try {
      if (window.BazaresWeb) {
        if (type === 'err' && BazaresWeb.hapticError) BazaresWeb.hapticError();
        else if (type === 'warn' && BazaresWeb.hapticWarning) BazaresWeb.hapticWarning();
      }
    } catch (e) {}
  }

  // No máximo _TOAST_MAX visíveis.
  const live = Array.from(root.querySelectorAll('.toast-el')).filter((t) => !t._dismissed);
  while (live.length >= _TOAST_MAX) { const o = live.shift(); o._dismiss && o._dismiss(); }

  const icons = {
    ok:   '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>',
    err:  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>',
    warn: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>',
    info: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><line x1="12" y1="16" x2="12" y2="12"/><line x1="12" y1="8" x2="12.01" y2="8"/></svg>'
  };
  const el = document.createElement('div');
  el.className = `toast t-${type} toast-el`;
  el.setAttribute('role', type === 'err' || type === 'warn' ? 'alert' : 'status');
  el._key = key; el._count = 1;
  el.innerHTML = `<span class="t-ico">${icons[type]}</span><span class="t-msg">${html}</span>` +
    (opts.action && opts.action.label ? `<button type="button" class="t-action"></button>` : '') +
    `<button type="button" class="t-close" aria-label="Fechar"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg></button>`;
  if (opts.action && opts.action.label) el.querySelector('.t-action').textContent = opts.action.label;

  let timer = 0, remaining = dur, startedAt = 0, paused = false;
  const dismiss = (swipeTx) => {
    if (el._dismissed) return;
    el._dismissed = true;
    clearTimeout(timer);
    if (swipeTx != null) {
      el.style.setProperty('--tx', swipeTx > 0 ? '120%' : '-120%');
      el.style.animation = 'toastSwipeOut .22s ease forwards';
    } else {
      el.classList.add('leaving');
    }
    el.addEventListener('animationend', () => el.remove(), { once: true });
    setTimeout(() => el.remove(), 450); // movimento reduzido / sem animação: sai na mesma
  };
  el._dismiss = dismiss;
  const arm = () => { clearTimeout(timer); startedAt = Date.now(); timer = setTimeout(() => dismiss(), remaining); };
  el._restart = (d) => { remaining = d; if (!paused) arm(); };
  const pause = () => { if (paused || el._dismissed) return; paused = true; clearTimeout(timer); remaining = Math.max(1200, remaining - (Date.now() - startedAt)); };
  const resume = () => { if (!paused || el._dismissed) return; paused = false; arm(); };

  // Deslizar na horizontal para dispensar mais depressa.
  let startX = null, curX = 0, dragging = false;
  const onStart = (x) => { startX = x; curX = 0; dragging = true; el.style.transition = 'none'; pause(); };
  const onMove = (x) => {
    if (!dragging || startX == null) return;
    curX = x - startX;
    el.style.transform = `translateX(${curX}px)`;
    el.style.opacity = String(Math.max(1 - Math.abs(curX) / 140, .15));
  };
  const onEnd = () => {
    if (!dragging) return;
    dragging = false;
    if (Math.abs(curX) > 70) { dismiss(curX); return; }
    el.style.transition = '';
    el.style.transform = '';
    el.style.opacity = '';
    resume();
  };
  el.addEventListener('touchstart', (e) => onStart(e.touches[0].clientX), { passive: true });
  el.addEventListener('touchmove',  (e) => onMove(e.touches[0].clientX),  { passive: true });
  el.addEventListener('touchend', onEnd);
  el.addEventListener('touchcancel', onEnd);
  el.addEventListener('mouseenter', pause);
  el.addEventListener('mouseleave', resume);
  el.addEventListener('focusin', pause);
  el.addEventListener('focusout', resume);
  el.addEventListener('click', (e) => { if (!dragging && Math.abs(curX) < 4 && !e.target.closest('.t-close, .t-action')) dismiss(); });
  el.querySelector('.t-close').addEventListener('click', (e) => { e.stopPropagation(); dismiss(); });
  const act = el.querySelector('.t-action');
  if (act) act.addEventListener('click', (e) => {
    e.stopPropagation();
    dismiss();
    try { opts.action.onClick && opts.action.onClick(); } catch (err) { console.error(err); }
  });

  root.appendChild(el);
  arm();
  return { dismiss: () => dismiss() };
}

// ─── MODAL MANAGER ──────────────────────────────────────────────
// Bazares.Modal formaliza o que openModal()/closeModal() já faziam,
// e acrescenta uma coisa que faltava: empilhamento a sério. Antes,
// abrir um confirmDialog() por cima de um modal já aberto SUBSTITUÍA
// o conteúdo desse modal (mesmo <div id="modal-root">) — ao fechar a
// confirmação, o modal original desaparecia com ela, mesmo que o
// utilizador só quisesse confirmar algo e voltar ao formulário.
// Agora confirm() (usado por confirmDialog) abre numa camada própria,
// por cima de tudo o que já estiver aberto — fechar essa camada volta
// a mostrar exactamente o que lá estava antes.
// openModal()/closeModal()/confirmDialog() continuam a existir tal
// como sempre existiram (ver o resto da app, 60+ chamadas) — são só
// invólucros finos à volta disto, para não obrigar a mudar nada mais.
// ─── MODAL / SURFACE MANAGER ────────────────────────────────────
// Bazares.Modal é o motor por baixo de TODAS as superfícies flutuantes
// da app — diálogos centrados (o que já existia), e agora também
// drawers (gaveta lateral) e bottom sheets (folha que sobe de baixo).
// Todas partilham o mesmo empilhamento, fundo escuro e integração com
// o histórico (voltar atrás fecha a de cima) — só mudam a "moldura"
// visual à volta do conteúdo. openModal()/closeModal()/confirmDialog()
// continuam a existir tal como sempre (60+ chamadas na app) — o resto
// desta fase (Bazares.Dialog/Drawer/Sheet, mais abaixo) são só nomes
// mais explícitos para o mesmo motor.
Bazares.Modal = (() => {
  const stack = []; // camadas empilhadas (stack:true) — modal-root não entra aqui
  const PANEL_SEL = '.modal, .drawer-panel, .sheet-panel, .dlg';
  let _uid = 0;
  const FOCUSABLE_SEL = 'a[href],button:not([disabled]),textarea:not([disabled]),input:not([disabled]),select:not([disabled]),[tabindex]:not([tabindex="-1"])';

  // ── Gestão de foco (teclado) ──────────────────────────────────
  // Sem isto, quem navega só por teclado (ou VoiceOver/TalkBack) abre
  // um modal e o foco fica preso na página por trás — invisível e
  // inacessível. Guarda quem tinha o foco antes de abrir (para o
  // devolver ao fechar) e prende o Tab dentro do painel enquanto
  // estiver aberto (padrão "focus trap" de qualquer diálogo modal).
  function _focusables(container) {
    return Array.from(container.querySelectorAll(FOCUSABLE_SEL)).filter(el => el.offsetParent !== null);
  }

  function _focusPanel(container) {
    const panel = container.querySelector(PANEL_SEL);
    if (!panel) return;
    const first = _focusables(panel)[0];
    if (first) { first.focus(); return; }
    // Sem nada focável dentro (raro) — o próprio painel recebe o foco,
    // para o leitor de ecrã pelo menos anunciar que entrou num diálogo.
    panel.setAttribute('tabindex', '-1');
    panel.focus();
  }

  function _onTrapKeydown(e) {
    if (e.key !== 'Tab') return;
    const top = stack.length ? stack[stack.length - 1] : document.getElementById('modal-root');
    if (!top) return;
    const panel = top.querySelector(PANEL_SEL);
    if (!panel) return;
    const items = _focusables(panel);
    if (!items.length) { e.preventDefault(); return; }
    const first = items[0], last = items[items.length - 1];
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  }
  document.addEventListener('keydown', _onTrapKeydown);

  const VARIANTS = {
    dialog: (html, large) => `<div class="modal-bd"><div class="modal${large ? ' modal-lg' : ''}" role="dialog" aria-modal="true">${html}</div></div>`,
    'drawer-left': (html) => `<div class="drawer-bd drawer-left"><div class="drawer-panel" role="dialog" aria-modal="true">${html}</div></div>`,
    'drawer-right': (html) => `<div class="drawer-bd drawer-right"><div class="drawer-panel" role="dialog" aria-modal="true">${html}</div></div>`,
    sheet: (html, large) => `<div class="sheet-bd"><div class="sheet-panel${large ? ' sheet-panel--lg' : ''}" role="dialog" aria-modal="true"><div class="sheet-drag-handle" aria-hidden="true"></div>${html}</div></div>`,
    // Alerta: confirmações e pedidos de valor (substitui confirm()/prompt() nativos)
    alert: (html) => `<div class="modal-bd modal-bd--alert"><div class="dlg" role="alertdialog" aria-modal="true">${html}</div></div>`,
    // Peek: abre só parcialmente (mostra que há mais conteúdo abaixo em
    // vez de ocupar logo o ecrã todo) — arrastar o puxador para cima
    // expande para altura cheia; para baixo fecha, como o sheet normal.
    'sheet-peek': (html) => `<div class="sheet-bd"><div class="sheet-panel sheet-panel--peek" role="dialog" aria-modal="true"><div class="sheet-drag-handle" aria-hidden="true"></div><div class="sheet-peek-scroll">${html}</div><div class="sheet-peek-fade" aria-hidden="true"></div></div></div>`
  };
  const BACKDROP_SEL = '.modal-bd, .drawer-bd, .sheet-bd';

  // ── Estrutura profissional dos modais ─────────────────────────
  // Os ~80 modais da app foram escritos como "cabeçalho + conteúdo solto".
  // Aqui normalizam-se todos de uma vez: cabeçalho fixo no topo, corpo que
  // faz scroll sozinho, e a linha de botões final promovida a rodapé fixo
  // (sempre visível, com a área segura do telemóvel). Só mexe nos que
  // começam por .modal-hd — folhas de opções/peek/cartões ficam como estão.
  function _isActionRow(el) {
    if (el.id) return false; // wrapper com id pode ser re-renderizado por quem o abriu
    const isBtn = (c) => c.matches('button.btn, a.btn');
    if (el.matches('button.btn, a.btn')) return el.matches('.btn-primary, .btn-danger');
    if (!el.matches('div') || !el.children.length) return false;
    const kids = Array.from(el.children);
    return kids.every(isBtn) && kids.some((k) => k.matches('.btn-primary, .btn-danger'));
  }

  function _enhance(panel) {
    if (!panel || !panel.classList.contains('sheet-panel') || panel.classList.contains('sheet-panel--peek')) return;
    const hd = panel.querySelector(':scope > .modal-hd');
    if (!hd || panel.classList.contains('mdl')) return;
    const title = hd.querySelector('h3, h2, h4');
    if (title) {
      if (!title.id) title.id = 'mdl-t' + (++_uid);
      panel.setAttribute('aria-labelledby', title.id);
    }
    panel.classList.add('mdl');
    const body = document.createElement('div');
    body.className = 'mdl-body';
    let n = hd.nextSibling;
    while (n) { const nx = n.nextSibling; body.appendChild(n); n = nx; }
    panel.appendChild(body);
    const last = body.lastElementChild;
    if (last && _isActionRow(last)) {
      const ft = document.createElement('div');
      ft.className = 'mdl-ft';
      if (last.matches('button, a')) ft.appendChild(last);
      else { while (last.firstChild) ft.appendChild(last.firstChild); last.remove(); }
      panel.appendChild(ft);
    }
    // Sombra suave no corpo só quando há mais conteúdo para rolar
    const sync = () => {
      panel.classList.toggle('mdl--more-below', body.scrollHeight - body.scrollTop - body.clientHeight > 4);
      panel.classList.toggle('mdl--scrolled', body.scrollTop > 4);
    };
    body.addEventListener('scroll', sync, { passive: true });
    requestAnimationFrame(sync);
  }

  // Bottom sheets ganham arrastar-para-fechar pelo puxador — gesto
  // mínimo, só para este caso (o Touch Gestures genérico fica para
  // outra fase). Arrastar >90px ou com velocidade alta fecha; menos
  // do que isso volta à posição.
  function _attachSheetDrag(panel, onClose) {
    const handle = panel.querySelector('.sheet-drag-handle');
    if (!handle) return;
    const isPeek = () => panel.classList.contains('sheet-panel--peek');
    const expand = () => { panel.classList.remove('sheet-panel--peek'); panel.querySelector('.sheet-peek-fade')?.remove(); };
    let startY = null, lastY = 0, lastT = 0, velocity = 0;
    const onStart = (y) => { startY = y; lastY = y; lastT = Date.now(); panel.style.transition = 'none'; };
    const onMove = (y) => {
      if (startY == null) return;
      const raw = y - startY; // negativo = a arrastar para cima
      const now = Date.now();
      const dt = now - lastT || 16;
      velocity = (y - lastY) / dt;
      lastY = y; lastT = now;
      if (isPeek() && raw < 0) {
        // No modo peek, arrastar para cima só dá um feedback pequeno
        // (não desloca o painel a sério — só confirma "estou a puxar");
        // a expansão real acontece no fim do gesto, em onEnd.
        panel.style.transform = `translateY(${Math.max(raw, -24)}px)`;
        return;
      }
      panel.style.transform = `translateY(${Math.max(0, raw)}px)`;
    };
    const onEnd = () => {
      if (startY == null) return;
      const raw = lastY - startY;
      panel.style.transition = '';
      panel.style.transform = '';
      if (isPeek() && (raw < -36 || velocity < -0.5)) { expand(); startY = null; return; }
      const dy = Math.max(0, raw);
      if (dy > 90 || velocity > 0.6) onClose();
      startY = null;
    };
    handle.addEventListener('touchstart', (e) => onStart(e.touches[0].clientY), { passive: true });
    handle.addEventListener('touchmove', (e) => onMove(e.touches[0].clientY), { passive: true });
    handle.addEventListener('touchend', onEnd);
    // Toque simples no puxador também expande — não depende só do
    // gesto de arrastar, mais acessível a quem usa toque assistido.
    if (isPeek()) handle.addEventListener('click', expand);
  }

  // Remove só a camada do topo, SEM mexer no histórico — usado pelo
  // "closer" registado no History Manager (chamado depois do browser
  // já ter consumido a entrada de histórico sozinho, ao voltar atrás).
  function _removeTopLayer() {
    let layer, isRoot = false;
    if (stack.length) { layer = stack.pop(); }
    else {
      const r = document.getElementById('modal-root');
      if (r && r.innerHTML.trim()) { layer = r; isRoot = true; }
    }
    if (!layer) return false;
    Bazares.ScrollLock.unlock();
    const prevFocus = layer._bzPrevFocus;
    const onClose = layer._bzOnClose;
    if (isRoot) layer.innerHTML = ''; else layer.remove();
    if (typeof onClose === 'function') { try { onClose(); } catch (_) {} }
    // Devolve o foco a quem o tinha antes de abrir — só se o elemento
    // ainda existir na página (pode ter desaparecido entretanto, ex.
    // o produto que se acabou de apagar); nesse caso o foco fica onde
    // o browser o puser, em vez de apontar para o nada.
    if (prevFocus && document.contains(prevFocus)) prevFocus.focus();
    return true;
  }

  function open(html, opts = {}) {
    const { large = false, stack: doStack = false, variant = 'dialog' } = opts;
    const build = VARIANTS[variant] || VARIANTS.dialog;
    const previousFocus = document.activeElement; // para devolver o foco ao fechar
    if (doStack) {
      const layer = document.createElement('div');
      layer.className = 'modal-root-layer';
      layer.innerHTML = build(html, large);
      layer._bzPrevFocus = previousFocus;
      if (opts.onClose) layer._bzOnClose = opts.onClose;
      const bd = layer.querySelector(BACKDROP_SEL);
      bd.addEventListener('click', (e) => { if (e.target === e.currentTarget) close(); });
      if (variant === 'sheet') _enhance(layer.querySelector('.sheet-panel'));
      if (variant === 'sheet' || variant === 'sheet-peek') _attachSheetDrag(layer.querySelector('.sheet-panel'), close);
      document.body.appendChild(layer);
      stack.push(layer);
      Bazares.History.openOverlay();
      Bazares.ScrollLock.lock();
      _focusPanel(layer);
      return layer;
    }
    let root = document.getElementById('modal-root');
    if (!root) { root = document.createElement('div'); root.id = 'modal-root'; document.body.appendChild(root); }
    const wasEmpty = !root.innerHTML.trim(); // troca de conteúdo com o modal já aberto não deve empilhar outra entrada de histórico
    if (wasEmpty) root._bzPrevFocus = previousFocus; // só guarda no 1º open; substituir conteúdo não deve perder o alvo original
    root.innerHTML = build(html, large);
    root.querySelector(BACKDROP_SEL).addEventListener('click', (e) => { if (e.target === e.currentTarget) close(); });
    if (variant === 'sheet') _enhance(root.querySelector('.sheet-panel'));
    if (variant === 'sheet' || variant === 'sheet-peek') _attachSheetDrag(root.querySelector('.sheet-panel'), close);
    if (wasEmpty) { Bazares.History.openOverlay(); Bazares.ScrollLock.lock(); }
    _focusPanel(root);
  }

  // Fecho explícito (botão, ESC, toque fora) — consome a entrada de
  // histórico que a abertura tinha armado. A restauração do foco fica
  // a cargo de _removeTopLayer (ponto único de remoção do DOM).
  function close() {
    if (_removeTopLayer()) Bazares.History.consumeOverlayGuard();
  }

  function isOpen() {
    return stack.length > 0 || !!document.getElementById('modal-root')?.innerHTML.trim();
  }

  // Substitui o confirm() nativo do browser — devolve Promise<boolean>.
  // Empilha sempre (pode abrir por cima de outro modal sem o perder) e
  // RESOLVE em qualquer saída: botão, toque fora, Esc ou botão voltar
  // (antes, fechar por fora deixava a Promise pendurada para sempre).
  function confirm(message, opts = {}) {
    const {
      title = 'Confirmar ação',
      confirmLabel = 'Confirmar',
      cancelLabel = 'Cancelar',
      danger = false,
    } = opts;
    return new Promise((resolve) => {
      let settled = false;
      const settle = (val) => { if (settled) return; settled = true; resolve(val); };
      const tid = 'dlg-t' + (++_uid), mid = 'dlg-m' + (++_uid);
      const html = `<div class="dlg-ico ${danger ? 'dlg-ico--danger' : ''}">${icon(danger ? 'alertTriangle' : 'helpCircle', 26, 2)}</div>
        <h3 class="dlg-title" id="${tid}">${esc(title)}</h3>
        <p class="dlg-msg" id="${mid}">${esc(message)}</p>
        <div class="dlg-actions">
          <button type="button" class="btn btn-ghost" data-dlg="no">${esc(cancelLabel)}</button>
          <button type="button" class="btn ${danger ? 'btn-danger' : 'btn-primary'}" data-dlg="yes">${esc(confirmLabel)}</button>
        </div>`;
      const layer = open(html, { stack: true, variant: 'alert', onClose: () => settle(false) });
      const panel = layer.querySelector('.dlg');
      panel.setAttribute('aria-labelledby', tid);
      panel.setAttribute('aria-describedby', mid);
      layer.addEventListener('click', (e) => {
        const b = e.target.closest('[data-dlg]');
        if (!b) return;
        settle(b.dataset.dlg === 'yes');
        close();
      });
    });
  }

  // Substitui o prompt() nativo — devolve Promise<string|null> (null =
  // cancelado). Mesmo desenho do confirm(), com um campo; também resolve
  // (com null) ao fechar por fora, e mostra erro junto ao campo se for
  // obrigatório e estiver vazio, em vez de simplesmente não fazer nada.
  function prompt(message, opts = {}) {
    const {
      title = 'Introduzir valor',
      label = '',
      placeholder = '',
      defaultValue = '',
      inputType = 'text',
      confirmLabel = 'Confirmar',
      cancelLabel = 'Cancelar',
      required = false,
    } = opts;
    return new Promise((resolve) => {
      let settled = false;
      const settle = (val) => { if (settled) return; settled = true; resolve(val); };
      const tid = 'dlg-t' + (++_uid), iid = 'dlg-i' + (++_uid);
      const html = `<h3 class="dlg-title dlg-title--left" id="${tid}">${esc(title)}</h3>
        ${message ? `<p class="dlg-msg dlg-msg--left">${esc(message)}</p>` : ''}
        <div class="fg dlg-field">
          ${label ? `<label for="${iid}">${esc(label)}</label>` : ''}
          <input id="${iid}" type="${esc(inputType)}" placeholder="${esc(placeholder)}" value="${esc(String(defaultValue ?? ''))}" autocomplete="off">
          <div class="field-err-msg" data-dlg-err hidden>Preencha este campo.</div>
        </div>
        <div class="dlg-actions">
          <button type="button" class="btn btn-ghost" data-dlg="no">${esc(cancelLabel)}</button>
          <button type="button" class="btn btn-primary" data-dlg="yes">${esc(confirmLabel)}</button>
        </div>`;
      const layer = open(html, { stack: true, variant: 'alert', onClose: () => settle(null) });
      layer.querySelector('.dlg').setAttribute('aria-labelledby', tid);
      const input = layer.querySelector('#' + iid);
      const err = layer.querySelector('[data-dlg-err]');
      const submit = () => {
        const val = input ? input.value : '';
        if (required && !val.trim()) { if (err) err.hidden = false; input?.classList.add('input-err'); input?.focus(); return; }
        settle(val);
        close();
      };
      layer.addEventListener('click', (e) => {
        const b = e.target.closest('[data-dlg]');
        if (!b) return;
        if (b.dataset.dlg === 'yes') submit(); else { settle(null); close(); }
      });
      if (input) {
        input.addEventListener('input', () => { if (err) err.hidden = true; input.classList.remove('input-err'); });
        input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); submit(); } });
        setTimeout(() => { input.focus(); input.select(); }, 0);
      }
    });
  }

  return { open, close, isOpen, confirm, prompt, _removeTopLayer };
})();

// Fecha a camada de modal aberta (a que estiver mais por cima) ao
// premir Escape — não existia antes (só os lightboxes tinham isto).
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && Bazares.Modal.isOpen()) Bazares.Modal.close();
});

// Regista-se no History Manager (runtime.js) para o botão/gesto voltar
// continuar a fechar o modal antes de sair da página — mesmo mecanismo
// dos outros overlays, ver Bazares.History.registerOverlayCloser.
Bazares.History.registerOverlayCloser('modal', () => Bazares.Modal.isOpen(), () => Bazares.Modal._removeTopLayer());

// Pedido do Darwin: todos os modais devem "subir de baixo" como o menu
// de editar/apagar post (Bazares.Sheet), não aparecer centrados no ecrã
// (variant 'dialog' antiga). Um só sítio a mudar — os ~60 sítios que
// chamam openModal() em toda a app ganham o novo comportamento de graça,
// incluindo o arrastar-para-fechar pelo puxador.
function openModal(html, large = false) { Bazares.Modal.open(html, { large, variant: 'sheet' }); }
function closeModal() { Bazares.Modal.close(); }

// ─── DIALOGS / DRAWERS / BOTTOM SHEETS ──────────────────────────
// Nomes explícitos para os três "moldura" que Bazares.Modal sabe
// desenhar — cada um chama-se pelo que É, em vez de tudo continuar a
// aparecer como "modal" no código de quem o usa. Todos herdam
// empilhamento, fundo escuro, Escape e integração com o botão voltar
// do Bazares.Modal — não há nada novo a aprender além do nome.
Bazares.Dialog = {
  open: (html, opts = {}) => Bazares.Modal.open(html, { ...opts, variant: 'dialog' }),
  close: () => Bazares.Modal.close(),
  confirm: (message, opts) => Bazares.Modal.confirm(message, opts),
  prompt: (message, opts) => Bazares.Modal.prompt(message, opts)
};

// side: 'left' (por defeito) ou 'right'. Empilha sempre (stack:true)
// — uma gaveta de navegação normalmente abre por cima do que já lá
// está, nunca o substitui.
Bazares.Drawer = {
  open: (html, opts = {}) => Bazares.Modal.open(html, { ...opts, stack: true, variant: opts.side === 'right' ? 'drawer-right' : 'drawer-left' }),
  close: () => Bazares.Modal.close()
};

// Folha que sobe do fundo do ecrã, com puxador arrastável para
// fechar. Substitui o padrão antigo de meter `.sheet-handle`/`.sheet-
// list` dentro de um modal centrado (ver openFeedKebab mais abaixo,
// já convertido) — visualmente o correcto (ancorado ao fundo, não ao
// centro do ecrã) e ganha o arrastar-para-fechar de borla.
Bazares.Sheet = {
  open: (html, opts = {}) => Bazares.Modal.open(html, { ...opts, stack: true, variant: 'sheet' }),
  // Abre só parcialmente (~42vh) — para pré-visualizações rápidas onde
  // faz sentido sugerir que há mais, sem forçar já o ecrã cheio.
  openPeek: (html, opts = {}) => Bazares.Modal.open(html, { ...opts, stack: true, variant: 'sheet-peek' }),
  close: () => Bazares.Modal.close()
};

// ─── Substitui o popup nativo de qualquer <select> por uma sheet ───
// (Ronda 71) O <select> em si continua real e sem alterações — mesmo
// `.value`, mesmas <option> (mesmo populadas em runtime, ex. CATS.forEach),
// mesmos listeners de 'change' já ligados em cada página. Só se
// intercepta o toque ANTES do picker nativo do SO abrir (a lista cinzenta
// de rádios, sem nada da identidade do Sokofy — ver print que motivou
// isto) e mostra-se a mesma lista em sheet usada no resto da app
// (.sheet-list/.sheet-item, igual ao Bazares.CategoryPicker). Ao
// escolher, aplica-se `select.value=` + despacha-se 'change' (tal como
// o picker nativo faria), para nada mais no código ter de mudar.
// title: obrigatório — nem todos os selects têm um <label> antes a
// adivinhar (ex. pcat/psort em products.html, lado a lado sem label).
Bazares.enhanceSelect = (select, title) => {
  if (!select || select.dataset.bzEnhanced) return;
  select.dataset.bzEnhanced = '1';
  if (!select.id) select.id = 'bz-sel-' + Math.random().toString(36).slice(2, 8);
  const openSheet = (ev) => {
    ev.preventDefault();
    if (select.disabled) return;
    const opts = Array.from(select.options).map(o => ({ value: o.value, label: o.textContent }));
    const html = `
      <div class="modal-hd"><h3>${esc(title)}</h3><button class="modal-x" onclick="Bazares.Sheet.close()">${icon('close', 18, 2)}</button></div>
      <div class="sheet-list">
        ${opts.map(o => `
          <button type="button" class="sheet-item${o.value === select.value ? ' on' : ''}" onclick="Bazares._pickEnhancedSelect('${select.id}','${escJsAttr(o.value)}')">
            <span class="sheet-item-label">${esc(o.label)}</span>
          </button>`).join('')}
      </div>`;
    Bazares.Sheet.open(html);
  };
  select.addEventListener('mousedown', openSheet);
  // Toque: só abre se for um toque a sério (sem arrastar). Antes abria logo no
  // touchstart e bloqueava o scroll sempre que o dedo começava em cima do campo.
  let tx = 0, ty = 0, moved = false;
  select.addEventListener('touchstart', (e) => { tx = e.touches[0].clientX; ty = e.touches[0].clientY; moved = false; }, { passive: true });
  select.addEventListener('touchmove', (e) => { if (Math.abs(e.touches[0].clientX - tx) > 8 || Math.abs(e.touches[0].clientY - ty) > 8) moved = true; }, { passive: true });
  select.addEventListener('touchend', (e) => { if (!moved && e.cancelable) openSheet(e); });
  select.addEventListener('keydown', (ev) => { if (ev.key === 'Enter' || ev.key === ' ') openSheet(ev); });
};
Bazares._pickEnhancedSelect = (id, value) => {
  const select = document.getElementById(id);
  if (!select) return;
  select.value = value;
  select.dispatchEvent(new Event('change', { bubbles: true }));
  Bazares.Sheet.close();
};

// ─── Substitui a roda de cor nativa do sistema por swatches ────────
// <input type="color"> abre o selector de cor do próprio Android —
// interface do sistema, sem nada da identidade do Sokofy. O input
// em si continua real (mesmo `.value`, quem lê no resto do código não
// muda nada) — só fica escondido, substituído por uma paleta rápida
// de swatches + um swatch "Personalizar" que abre o selector nativo
// só para quem quiser mesmo sair da paleta (paleta rápida primeiro,
// personalização à parte — o mesmo padrão dos apps recentes, ex.
// cores de destaque/capa).
// Cor de destaque actual (--b-600) em #RRGGBB — para valores por omissão de campos de cor.
function bzAccentHex() {
  try {
    const v = getComputedStyle(document.documentElement).getPropertyValue('--b-600').trim();
    if (/^#[0-9a-f]{6}$/i.test(v)) return v.toUpperCase();
  } catch (e) {}
  return '#0094E0';
}
Bazares.enhanceColor = (input, presets) => {
  if (!input || input.dataset.bzEnhanced) return;
  input.dataset.bzEnhanced = '1';
  // 1.ª cor = a cor de destaque escolhida pelo utilizador (e não sempre o verde)
  const palette = presets || [bzAccentHex(), '#0EA5E9', '#F59E0B', '#EF4444', '#8B5CF6', '#111827'].filter((c, i, a) => a.findIndex(x => x.toLowerCase() === c.toLowerCase()) === i);
  const wrap = document.createElement('div');
  wrap.className = 'color-swatches';
  const render = () => {
    const cur = (input.value || '').toLowerCase();
    wrap.innerHTML = palette.map((c) => `
      <button type="button" class="color-swatch${c.toLowerCase() === cur ? ' on' : ''}" style="background:${c}" data-color="${c}" aria-label="Cor ${c}"></button>`).join('')
      + `<button type="button" class="color-swatch color-swatch--custom${!palette.some(c => c.toLowerCase() === cur) ? ' on' : ''}" style="${!palette.some(c => c.toLowerCase() === cur) ? `background:${input.value}` : ''}" aria-label="Personalizar cor">${!palette.some(c => c.toLowerCase() === cur) ? '' : icon('plus', 14, 2.5)}</button>`;
  };
  render();
  wrap.addEventListener('click', (ev) => {
    const btn = ev.target.closest('.color-swatch');
    if (!btn) return;
    if (btn.classList.contains('color-swatch--custom')) { input.click(); return; }
    input.value = btn.dataset.color;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
    render();
  });
  input.addEventListener('change', render);
  input.classList.add('color-input-hidden');
  input.insertAdjacentElement('afterend', wrap);
};

// ─── SELECTOR DE CATEGORIA/SUBCATEGORIA (bottom sheet, 2 níveis) ────
// Substitui o <select> nativo de categoria em novoproduto.html/
// my-products.html. 1º nível lista as 14 categorias; se a escolhida
// tiver `subs` (nem todas têm — só as que têm produtos muito
// diferentes entre si, ex. Electrónicos), abre um 2º nível dentro do
// mesmo sheet (fecha e reabre com o novo conteúdo — mais simples do
// que expor os internos do Bazares.Modal só para isto, e a transição
// de fecho/abertura do sheet já é rápida). "Nenhuma em particular" no
// 2º nível deixa a subcategoria por preencher, de propósito — nem
// todas as categorias precisam de uma subcategoria.
// onSelect(cat, subcat) — subcat vem '' se não escolhida/não aplicável.
Bazares.CategoryPicker = {
  open(currentCat, currentSub, onSelect) {
    const step1 = `
      <div class="modal-hd"><h3>Escolha a categoria</h3><button class="modal-x" onclick="Bazares.Sheet.close()">${icon('close', 18, 2)}</button></div>
      <div class="sheet-list">
        ${CATS.map(c => `
          <button type="button" class="sheet-item${c.l === currentCat ? ' on' : ''}" onclick="Bazares.CategoryPicker._pickCat('${escJsAttr(c.l)}')">
            <span class="sheet-item-ico" style="color:${c.color}">${c.ico}</span>
            <span class="sheet-item-label">${esc(c.l)}</span>
            ${c.subs ? icon('chevronRight', 16, 2) : ''}
          </button>`).join('')}
      </div>`;
    Bazares.Sheet.open(step1);
    Bazares.CategoryPicker._onSelect = onSelect;
  },

  // Categoria sem subcategorias — resolve já; com subcategorias — abre o 2º nível.
  _pickCat(catLabel) {
    const cat = CATS.find(c => c.l === catLabel);
    if (!cat) return;
    if (!cat.subs) { Bazares.Sheet.close(); Bazares.CategoryPicker._onSelect?.(cat.l, ''); return; }
    Bazares.Sheet.close();
    setTimeout(() => Bazares.CategoryPicker._openSubs(cat), 0); // deixa o sheet anterior fechar antes de abrir o próximo
  },

  _back() {
    const onSelect = Bazares.CategoryPicker._onSelect;
    Bazares.Sheet.close();
    setTimeout(() => Bazares.CategoryPicker.open('', '', onSelect), 0);
  },

  _openSubs(cat) {
    const step2 = `
      <div class="modal-hd">
        <button class="modal-x" onclick="Bazares.CategoryPicker._back()" aria-label="Voltar às categorias">${icon('chevronLeft', 18, 2)}</button>
        <h3>${esc(cat.l)}</h3>
        <button class="modal-x" onclick="Bazares.Sheet.close()">${icon('close', 18, 2)}</button>
      </div>
      <div class="sheet-list">
        <button type="button" class="sheet-item" onclick="Bazares.Sheet.close();Bazares.CategoryPicker._onSelect?.('${escJsAttr(cat.l)}','')">
          <span class="sheet-item-label" style="color:var(--t3)">Nenhuma em particular</span>
        </button>
        ${cat.subs.map(s => `
          <button type="button" class="sheet-item" onclick="Bazares.Sheet.close();Bazares.CategoryPicker._onSelect?.('${escJsAttr(cat.l)}','${escJsAttr(s)}')">
            <span class="sheet-item-label">${esc(s)}</span>
          </button>`).join('')}
      </div>`;
    Bazares.Sheet.open(step2);
  }
};

// ─── CONFIRMAÇÃO ESTILIZADA ────────────────────────────────────────
// Substitui o confirm() nativo do browser (feio e inconsistente em
// PWA/iOS) por um modal com a identidade visual da app. Devolve uma
// Promise<boolean>, para poder usar-se como `if (!await confirmDialog(...)) return;`
// exactamente como o confirm() nativo.
function confirmDialog(message, opts = {}) { return Bazares.Modal.confirm(message, opts); }
// Substitui prompt() nativo — ver Bazares.Modal.prompt acima.
function promptDialog(message, opts = {}) { return Bazares.Modal.prompt(message, opts); }

// ─── BOTÃO/GESTO VOLTAR DO ANDROID vs. OVERLAYS ────────────────────
// Sem isto, o botão/gesto voltar do telemóvel saía sempre da app,
// mesmo com uma foto/lightbox ou modal aberto por cima da página.
// Truque: sempre que um overlay abre, empurramos uma entrada extra no
// histórico (mesmo URL); o botão voltar consome essa entrada primeiro
// (fechando só o overlay) antes de alguma vez sair da página. Se o
// overlay for fechado pelo próprio botão "X" (não pelo voltar), também
// consumimos essa entrada nós próprios, para não deixar um "voltar
// morto" pendente. Na Home, sem nada aberto, o voltar passa a pedir
// confirmação em vez de sair logo da app.
let _bzSuppressNextPopstate = false;
let _bzExitConfirmed = false;
function _bzOpenOverlay() {
  history.pushState({ bzOverlay: true }, '', location.href);
  if (window.BzSfx) BzSfx.play('pop');
}
function _bzConsumeOverlayGuard() {
  if (window.BzSfx) BzSfx.play('close');
  if (history.state && history.state.bzOverlay) {
    _bzSuppressNextPopstate = true;
    history.back();
  }
}
// Remove o nó do overlay da página E consome a entrada de histórico que
// ele tinha aberto — usar isto em vez de `el.remove()` directo em
// qualquer botão "Fechar"/toque-fora/Escape de um overlay guardado.
function _bzCloseOverlayEl(el) {
  el?.remove();
  _bzConsumeOverlayGuard();
}
// Usado no início de openImageLightbox/openVideoLightbox para limpar uma
// instância anterior (troca directa foto→vídeo, etc.) sem deixar uma
// entrada de histórico órfã por trás — se já existia um destes overlays
// aberto, a entrada que ele tinha armado é consumida aqui também.
function _bzReplaceOverlayRoot(id) {
  const existing = document.getElementById(id);
  if (existing) { existing.remove(); _bzConsumeOverlayGuard(); }
}
// Fecha o overlay visível de maior prioridade (o mais "por cima"),
// sem mexer no histórico — chamado quando é o PRÓPRIO botão voltar a
// disparar o fecho (o browser já geriu o histórico sozinho nesse caso).
// Os "closers" por defeito, um por overlay conhecido, registados no
// Bazares.History (runtime.js) por ordem de prioridade — o mesmo
// comportamento de sempre, só que agora um overlay novo regista-se
// com Bazares.History.registerOverlayCloser(...) em vez de crescer
// este ficheiro. closeTopmostOverlay() fica como alias fino, porque
// é chamada directamente nalguns sítios da app.
Bazares.History.registerOverlayCloser('post-viewer',
  () => !!document.getElementById('post-viewer-root'),
  () => document.getElementById('post-viewer-root').remove());
Bazares.History.registerOverlayCloser('img-lightbox',
  () => !!document.getElementById('img-lightbox-root'),
  () => document.getElementById('img-lightbox-root').remove());
Bazares.History.registerOverlayCloser('share-sheet',
  () => !!document.getElementById('share-sheet-root'),
  () => document.getElementById('share-sheet-root').remove());
Bazares.History.registerOverlayCloser('comments',
  () => !!document.getElementById('cmts-root'),
  () => {
    document.getElementById('cmts-root').remove();
    _cmModal = { targetType: null, targetId: null, replyTo: null, isOwner: false, onCountChange: null, sort: 'top', myReaction: 0 };
  });
Bazares.History.registerOverlayCloser('story-viewer',
  () => !!document.getElementById('story-viewer-root'),
  () => {
    clearTimeout(_storyState?.timer);
    document.getElementById('story-viewer-root').remove();
    renderStoriesBar(_storiesBarId);
  });
Bazares.History.registerOverlayCloser('video-editor',
  () => { const ve = document.getElementById('ve-root'); return !!(ve && !(typeof _veState !== 'undefined' && _veState?.polling)); },
  () => {
    const ve = document.getElementById('ve-root');
    if (typeof _veState !== 'undefined' && _veState?.objUrl) URL.revokeObjectURL(_veState.objUrl);
    const onCancel = typeof _veState !== 'undefined' ? _veState?.onCancel : null;
    ve.remove(); if (typeof _veState !== 'undefined') _veState = null;
    if (onCancel) onCancel();
  });
Bazares.History.registerOverlayCloser('image-editor',
  () => !!document.getElementById('ie-root'),
  () => {
    const ie = document.getElementById('ie-root');
    if (typeof _ieState !== 'undefined' && _ieState?.blobUrl) URL.revokeObjectURL(_ieState.blobUrl);
    const onCancel = typeof _ieState !== 'undefined' ? _ieState?.onCancel : null;
    ie.remove(); if (typeof _ieState !== 'undefined') _ieState = null;
    if (onCancel) onCancel();
  });

function closeTopmostOverlay() {
  return Bazares.History.closeTop();
}
function _bzIsHomePath() {
  const seg = location.pathname.split('/').pop();
  return seg === '' || seg === 'home.html';
}
window.addEventListener('popstate', () => {
  if (_bzSuppressNextPopstate) { _bzSuppressNextPopstate = false; return; }
  if (closeTopmostOverlay()) return;
  if (!_bzIsHomePath() || _bzExitConfirmed) return;
  // Não precisamos de rearmar nós próprios: confirmDialog() abre um modal,
  // e openModal() já arma a sua própria entrada de histórico — o que
  // também tem a vantagem de o voltar fechar só a pergunta (sem sair)
  // se o utilizador voltar a tocar em voltar antes de decidir.
  confirmDialog('Deseja sair do Sokofy?', { title: 'Sair da aplicação', confirmLabel: 'Sair', cancelLabel: 'Cancelar', danger: true })
    .then(ok => {
      if (!ok) return;
      _bzExitConfirmed = true;
      _bzSuppressNextPopstate = true;
      history.back();
      // window.close() só fecha janelas abertas por script — melhor esforço.
      try { window.close(); } catch (e) {}
    });
});
// Garante que, mesmo ao entrar directamente na Home (abrir a app de
// fresco), já há uma entrada extra à espera — sem isto, o 1º toque no
// voltar sairia logo da app em vez de mostrar a confirmação.
if (_bzIsHomePath()) _bzOpenOverlay();

// ─── INTERAÇÃO SOCIAL COMPRADOR-VENDEDOR ──────────────────────────
// Ferramentas reutilizáveis em qualquer página: sugerir a um amigo,
// negociar preço de forma estruturada e prova social partilhável.

function waLink(text, phone) {
  const base = phone ? `https://wa.me/${String(phone).replace(/\D/g, '')}` : 'https://wa.me/';
  return `${base}?text=${encodeURIComponent(text)}`;
}

// Sugerir um produto/loja a um amigo específico — usa o partilhar nativo
// do telefone quando disponível, com fallback directo para o WhatsApp.
async function suggestToFriend(title, url) {
  const text = `Olha o que encontrei no Sokofy: ${title}\n${url}`;
  const shared = await BazaresWeb.share({ title, text, url });
  if (shared === null) BazaresWeb.openExternal(waLink(text));
}

// Guarda um rascunho de mensagem para a próxima vez que o chat com este
// vendedor for aberto (lido por chat.html). Nunca envia nada sozinho —
// o comprador revê e confirma antes de enviar.
function setChatDraft(sellerId, text) {
  try { sessionStorage.setItem('bz_chat_draft_' + sellerId, text); } catch (e) {}
}

async function contactSellerWithDraft(sid, draft) {
  if (!Session.isLoggedIn()) { go('login.html'); return; }
  if (draft) setChatDraft(sid, draft);
  try {
    const r = await api.get(`/chat/with/${sid}`);
    go('chat.html', { with: sid, chatId: r?.data?.chat?.id || '' });
  } catch (e) { toast(apiErrorMessage(e), 'err'); }
}

// ─── Modo Regatear — proposta de preço estruturada, enviada pelo chat ──
function openOfferModal(sellerId, productName, price, productId) {
  if (!Session.isLoggedIn()) { go('login.html'); return; }
  window._offerCtx = { sellerId, productName, price, productId: productId || '' };
  const suggestions = [5, 10, 15];
  openModal(`
    <div class="modal-hd"><h3>Propor um preço</h3><button class="modal-x" onclick="closeModal()"><svg class="ico-inline" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg></button></div>
    <p style="font-size:13px;color:var(--t3);margin-bottom:14px">Preço atual: <strong>${fmtMT(price)}</strong>. Escolha um desconto ou proponha o seu valor — a proposta é enviada ao vendedor pelo chat, para combinarem em conjunto.</p>
    <div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:14px">
      ${suggestions.map(pct => `<button type="button" class="btn btn-soft btn-sm" onclick="pickOfferPct(${pct})">-${pct}%</button>`).join('')}
    </div>
    <div class="fg" style="margin-bottom:14px">
      <label>O seu valor proposto (MT)</label>
      <input type="number" id="offer-val" min="1" value="${Math.round(price * 0.9)}">
    </div>
    <div class="u-flex-g9">
      <button class="btn btn-terra" onclick="sendOffer()"><svg class="ico-inline" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="12" y1="19" x2="12" y2="5"/><polyline points="5 12 12 5 19 12"/></svg> Enviar proposta</button>
      <button class="btn btn-ghost" onclick="closeModal()">Cancelar</button>
    </div>`);
}
function pickOfferPct(pct) {
  const ctx = window._offerCtx; if (!ctx) return;
  const val = document.getElementById('offer-val');
  if (val) val.value = Math.round(ctx.price * (1 - pct / 100));
}
function sendOffer() {
  const ctx = window._offerCtx; if (!ctx) return;
  const val = Math.round(parseFloat(document.getElementById('offer-val')?.value));
  const warn = bzOfferCheck(ctx, val);
  if (warn) { toast(warn, 'warn', 5000); return; }
  if (val < ctx.price * 0.5 && !ctx._lowOk) { ctx._lowOk = true; toast('É menos de metade do preço. Toque em Enviar outra vez se quer mesmo propor este valor.', 'warn', 5000); return; }
  bzSaveOffer(ctx.productId, val);
  const draft = `Olá! Gostava de propor ${fmtMT(val)} por "${ctx.productName}" (preço atual ${fmtMT(ctx.price)}). Podemos combinar?`;
  closeModal();
  contactSellerWithDraft(ctx.sellerId, draft);
}

// ─── Selo partilhável "Compra Feliz" — gerado no dispositivo, sem passar
// pelo servidor. Prova social autêntica que o comprador pode publicar no
// WhatsApp Status depois de uma avaliação 5 estrelas.
async function shareHappyBuyBadge(product, rating, imgUrl) {
  try {
    const W = 1000, H = 1250;
    const canvas = document.createElement('canvas');
    canvas.width = W; canvas.height = H;
    const ctx = canvas.getContext('2d');
    const grad = ctx.createLinearGradient(0, 0, W, H);
    const _cs = getComputedStyle(document.documentElement);
    grad.addColorStop(0, (_cs.getPropertyValue('--b-600') || '#0094E0').trim()); grad.addColorStop(1, (_cs.getPropertyValue('--b-800') || '#004E86').trim());
    ctx.fillStyle = grad; ctx.fillRect(0, 0, W, H);

    if (imgUrl) {
      try {
        const img = await _loadImageCORS(imgUrl);
        const size = 760, x = (W - size) / 2, y = 140;
        ctx.save();
        _roundRectPath(ctx, x, y, size, size, 28);
        ctx.clip();
        _drawImageCover(ctx, img, x, y, size, size);
        ctx.restore();
      } catch (e) {}
    }
    ctx.fillStyle = '#F59E0B'; ctx.font = 'bold 64px sans-serif'; ctx.textAlign = 'center';
    ctx.fillText('★'.repeat(Math.max(1, Math.min(5, rating))), W / 2, 990);
    ctx.fillStyle = '#fff'; ctx.font = 'bold 46px sans-serif';
    _wrapCanvasText(ctx, product.name || '', W / 2, 1060, 860, 54);
    ctx.font = '600 32px sans-serif'; ctx.fillStyle = 'rgba(255,255,255,.92)';
    ctx.fillText('Comprei no Sokofy 🇲🇿', W / 2, H - 55);

    canvas.toBlob(async blob => {
      if (!blob) { toast('Não foi possível gerar o selo agora.', 'err'); return; }
      const shareOpts = { title: 'Compre Feliz no Sokofy', text: 'Comprei no Sokofy!' };
      const file = new File([blob], 'compra-feliz-bazares.png', { type: 'image/png' });
      if (navigator.canShare && navigator.canShare({ files: [file] })) {
        try { await navigator.share({ files: [file], ...shareOpts }); return; } catch (e) {}
      }
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob); a.download = 'compra-feliz-bazares.png'; a.click();
      toast('Imagem guardada — partilhe no seu WhatsApp Status.', 'ok');
    }, 'image/png');
  } catch (e) { toast('Não foi possível gerar o selo agora.', 'err'); }
}
function _loadImageCORS(src) {
  return new Promise((res, rej) => {
    const img = new Image(); img.crossOrigin = 'anonymous';
    img.onload = () => res(img); img.onerror = rej; img.src = src;
  });
}
function _drawImageCover(ctx, img, x, y, w, h) {
  const ir = img.width / img.height, tr = w / h;
  let sw = img.width, sh = img.height, sx = 0, sy = 0;
  if (ir > tr) { sw = img.height * tr; sx = (img.width - sw) / 2; }
  else { sh = img.width / tr; sy = (img.height - sh) / 2; }
  ctx.drawImage(img, sx, sy, sw, sh, x, y, w, h);
}
function _roundRectPath(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}
function _wrapCanvasText(ctx, text, x, y, maxWidth, lineHeight) {
  const words = text.split(' '); let line = '', lines = [];
  for (const w of words) {
    const test = line + w + ' ';
    if (ctx.measureText(test).width > maxWidth && line) { lines.push(line); line = w + ' '; }
    else line = test;
  }
  lines.push(line);
  lines = lines.slice(0, 2);
  const startY = y - (lines.length - 1) * lineHeight / 2;
  lines.forEach((l, i) => ctx.fillText(l.trim(), x, startY + i * lineHeight));
}

// ─── ONBOARDING (pós-registo, qualquer via — email, Google, Facebook, Apple) ──
// Conta única: sem escolha comprar/vender — toda a conta faz as duas coisas.
// Mostra-se sempre que user.onboardedAt vier null do backend. "Agora não"
// também marca onboardedAt (não promove a SELLER), para não voltar a
// aparecer sempre que a pessoa entra.
function showOnboardingModal() {
  window._onboardingState = { hasStore: null, source: '' };
  openModal(`
    <div class="modal-hd"><h3>Bem-vindo ao Sokofy! <svg class="ico-inline" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 11V6a2 2 0 0 0-4 0v5"/><path d="M14 10V4a2 2 0 0 0-4 0v6"/><path d="M10 10.5V6a2 2 0 0 0-4 0v8"/><path d="M6 13.5V11a2 2 0 0 0-4 0c0 4 2 9 8 9h1c4.5 0 7-2.5 7-7v-3"/></svg></h3></div>
    <p style="font-size:13px;color:var(--t3);margin-bottom:18px">Só mais um instante — ajude-nos a conhecê-lo melhor.</p>

    <div id="ob-store-wrap" style="margin-bottom:16px">
      <p style="font-weight:600;margin-bottom:8px;font-size:14px">Já tem uma loja física? <span style="font-weight:500;color:var(--t3)">(opcional)</span></p>
      <div class="u-flex-g9" id="ob-store">
        <button type="button" class="btn btn-ghost u-flex1" onclick="pickOnboardingStore(true, this)">Sim</button>
        <button type="button" class="btn btn-ghost u-flex1" onclick="pickOnboardingStore(false, this)">Não</button>
      </div>
    </div>

    <div style="margin-bottom:20px">
      <p style="font-weight:600;margin-bottom:8px;font-size:14px">Onde ouviu falar do Sokofy?</p>
      <select id="ob-source" style="width:100%;padding:10px;border-radius:10px;border:1px solid var(--b-200,#ccc);font-family:inherit;font-size:14px" onchange="window._onboardingState.source=this.value">
        <option value="">Seleccione (opcional)</option>
        <option value="Facebook">Facebook</option>
        <option value="WhatsApp">WhatsApp</option>
        <option value="Amigo ou familiar">Amigo ou familiar</option>
        <option value="Google">Google</option>
        <option value="Outro">Outro</option>
      </select>
    </div>

    <div class="u-flex-g9">
      <button class="btn btn-primary u-flex1" id="ob-submit" onclick="submitOnboarding()">Concluir</button>
      <button class="btn btn-ghost u-flex1" onclick="skipOnboarding()">Agora não</button>
    </div>`);
}

function pickOnboardingIntent(val, el) {
  window._onboardingState.intent = val;
  document.querySelectorAll('#ob-intent button').forEach(b => b.classList.remove('btn-primary'));
  el.classList.add('btn-primary');
  document.getElementById('ob-store-wrap').style.display = val === 'SELL' ? 'block' : 'none';
}

function pickOnboardingStore(val, el) {
  window._onboardingState.hasStore = val;
  document.querySelectorAll('#ob-store button').forEach(b => b.classList.remove('btn-primary'));
  el.classList.add('btn-primary');
}

async function submitOnboarding() {
  const btn = document.getElementById('ob-submit');
  setLoading(btn, true);
  const { hasStore, source } = window._onboardingState || {};
  const payload = {};
  if (hasStore !== null && hasStore !== undefined) payload.hasPhysicalStore = hasStore;
  if (source) payload.referralSource = source;

  try {
    const res = await api.put('/users/me/onboarding', payload);
    if (res?.data?.user && Session._user) Object.assign(Session._user, res.data.user);
    closeModal();
    toast('Tudo pronto. Bem-vindo ao Sokofy!', 'info');
  } catch (err) {
    setLoading(btn, false);
    toast(apiErrorMessage(err), 'err');
  }
}

async function skipOnboarding() {
  closeModal();
  try {
    const res = await api.put('/users/me/onboarding', {});
    if (res?.data?.user && Session._user) Object.assign(Session._user, res.data.user);
  } catch {}
}

// ─── CONTA ÚNICA ─────────────────────────────────────────────────
// Já não há "tornar-se vendedor": toda a conta compra e vende. Esta função
// fica só porque alguns botões antigos ainda a chamam — leva à gestão da loja.
async function becomeSeller() {
  if (!Session.user) { go('login.html'); return; }
  go('my-bazar.html');
}

// ─── LOADING ────────────────────────────────────────────────────
function setLoading(selector, loading) {
  const el = typeof selector === 'string' ? document.querySelector(selector) : selector;
  if (!el) return;
  if (loading) {
    el._orig = el.innerHTML;
    el.disabled = true;
    el.innerHTML = `<span class="spinner"></span>`;
  } else {
    el.disabled = false;
    if (el._orig !== undefined) { el.innerHTML = el._orig; delete el._orig; }
  }
}

// ─── TOPBAR builder ─────────────────────────────────────────────
// ─── TEMA PREMIUM (dourado/laranja em toda a app) ────────────────────
// Chamado em cada initPage(). A fonte de verdade é o backend
// (premiumService.isActive, já reflectida em user.isPremium a cada
// login/refresh) — aqui só espelhamos isso no atributo do <html> para
// o CSS reagir globalmente (ver bloco [data-premium="true"] no
// style.css).
function applyPremiumTheme(user) {
  if (user && user.isPremium) {
    document.documentElement.setAttribute('data-premium', 'true');
    localStorage.setItem('bz_premium_hint', '1');
  } else {
    document.documentElement.removeAttribute('data-premium');
    // Só remove a "dica" quando já sabemos com certeza (resposta do
    // backend) que a conta não é premium — nunca a remover só por
    // ainda não termos a resposta ainda (isso reintroduziria o flash).
    if (user) localStorage.removeItem('bz_premium_hint');
  }
}

// Fecha a pesquisa expandida do topbar (barra volta ao tamanho normal,
// logo/ícones reaparecem). Chamado ao tocar fora, tocar "‹", ou depois
// de escolher um resultado. Não apaga o texto escrito — só recolhe a
// barra; se a pessoa voltar a tocar nela, retoma de onde ficou.
function collapseGlobalSearch() {
  const topbar = document.getElementById('topbar');
  const si = document.getElementById('gsearch');
  if (topbar) topbar.classList.remove('tb-search-active');
  if (si) si.blur();
}
// Usado pelo prompt "O que procuras hoje?" no feed da home — em vez de
// navegar para outra página, foca directamente a pesquisa do topbar
// (que já está sempre visível, o topbar é sticky), abrindo-a expandida
// com as pesquisas recentes. Só cai para a página de pesquisa se por
// algum motivo a barra do topbar não existir nesta página.
function focusGlobalSearch() {
  const si = document.getElementById('gsearch');
  if (si) si.focus();
  else go('search.html');
}

// Texto do selo do carrinho: 1..9 → número; mais de 9 → "+9"
function cartBadgeText(n) { return n > 9 ? '+9' : String(n); }
function paintCartBadge(n) {
  const el = document.getElementById('tb-cart-count');
  if (!el) return;
  el.textContent = cartBadgeText(n);
  el.style.display = n > 0 ? '' : 'none';
}
const BZ_SUB_TITLES = {
  'menu.html':'Menu',
  'cart.html':'Carrinho','checkout.html':'Finalizar compra','my-orders.html':'Encomendas','order-detail.html':'Encomenda',
  'favorites.html':'Favoritos','amigos.html':'Amigos','pessoa.html':'Perfil pessoal','wallet.html':'Carteira','wallet-history.html':'Movimentos','settings.html':'Definições',
  'notifications.html':'Notificações','search.html':'Pesquisar','products.html':'Produtos','bazars.html':'Lojas','bazar.html':'Loja',
  'product.html':'Produto','category.html':'Categorias','comunidades.html':'Comunidades','comunidade.html':'Comunidade',
  'premium.html':'Premium','support.html':'Suporte','referrals.html':'Convidar amigos','ranking.html':'Ranking',
  'dashboard.html':'Painel','my-bazar.html':'A minha loja','my-products.html':'Os meus produtos','finance.html':'Finanças da loja',
  'anuncios.html':'Os meus posts','rascunhos.html':'Rascunhos','meufeed.html':'O meu feed'
};
// Se a página tem o seu próprio título (h1), usa-o no cabeçalho e esconde o duplicado no corpo.
function syncSubTitle() {
  const tb = document.getElementById('topbar');
  if (!tb || !tb.classList.contains('tb-sub')) return;
  const h = document.querySelector('#main .hm-head h1, #main .pg-hero:not(.pg-hero--dark) h1, #view .hm-head h1, #view .pg-hero:not(.pg-hero--dark) h1');
  const t = document.getElementById('tb-title');
  if (h && t && h.textContent.trim()) {
    const txt = h.textContent.trim();
    if (BZ_SUB_TITLES[tb.dataset.page] || /\/checkout\.html/.test(location.pathname)) h.classList.add('tb-dup');          // título curto do mapa; o h1 do corpo seria repetição
    else if (txt.length <= 26) { t.textContent = txt; h.classList.add('tb-dup'); }
  }
  fitTopbarTitle();
}
// Ronda 177 — título nunca cortado: se não cabe ao lado dos botões, o carrinho (que também
// está no menu ⋮) cede o lugar; só em ecrãs estreitos. Reavalia ao rodar o ecrã e com as fontes.
function fitTopbarTitle() {
  const tb = document.getElementById('topbar'), t = document.getElementById('tb-title');
  if (!tb) return;
  tb.classList.remove('tb-tight');   // sempre: ao voltar a uma página sem cabeçalho interno não pode ficar a marca da anterior
  if (!t || !tb.classList.contains('tb-sub') || tb.classList.contains('tb-center')) return;
  if (t.clientWidth > 0 && t.scrollWidth > t.clientWidth + 1) tb.classList.add('tb-tight');
}
if (!window._bzFitTitleBound) {
  window._bzFitTitleBound = true;
  window.addEventListener('resize', () => requestAnimationFrame(fitTopbarTitle), { passive: true });
  try { document.fonts && document.fonts.ready.then(() => fitTopbarTitle()); } catch (_) {}
}
// Ronda 201 — a lupa do cabeçalho está centrada (style.css, bloco "Ronda 201"); o nome Sokofy, que fica à
// esquerda dela, encolhe o necessário para nunca lhe tocar, e some se nem 44px sobrarem. Mede o espaço real
// (em vez de contas por breakpoint) e repete ao rodar o ecrã e quando as fontes/imagens mudam o layout.
function fitTopbarName() {
  const tb = document.getElementById('topbar');
  if (!tb) return;
  tb.style.removeProperty('--tb-name-w'); tb.classList.remove('tb-noname');
  const nm = tb.querySelector('.tb-logo-name .bz-wm'), s = document.getElementById('tb-search-wrap');
  if (!nm || !s || tb.classList.contains('tb-search-active') || tb.classList.contains('tb-sub')) return;
  if (getComputedStyle(s).position !== 'absolute') return;            // lupa no fluxo normal = caso antigo, nada a fazer
  // Ronda 208 — a lua fica à esquerda da lupa; o nome tem de acabar antes dela (se estiver visível)
  const moon = tb.querySelector('.tb-darkmode'), mr = moon && moon.getBoundingClientRect();
  const stop = (mr && mr.width > 0) ? mr.left : s.getBoundingClientRect().left;
  const room = Math.floor(stop - nm.getBoundingClientRect().left - 8);
  if (room < 44) tb.classList.add('tb-noname');
  else tb.style.setProperty('--tb-name-w', Math.min(84, room) + 'px');
}
if (!window._bzFitNameBound) {
  window._bzFitNameBound = true;
  window.addEventListener('resize', () => requestAnimationFrame(fitTopbarName), { passive: true });
  try { document.fonts && document.fonts.ready.then(() => fitTopbarName()); } catch (_) {}
}
function buildTopbar(activePage = '') {
  const user = Session.user;
  const cartCount = parseInt(sessionStorage.getItem('bz_cart_count') || '0');
  // Na home pública (visitante, ainda sem sessão) o topbar é transparente e
  // faz parte da imagem do hero — ver body.pg-landing no style.css. Nesse
  // caso a caixa de pesquisa dá lugar a um simples botão de lupa, para não
  // pesar visualmente sobre a foto.
  const isLandingHero = activePage === 'index.html' && !user;

  // Setinha de voltar — substitui o ícone de menu em todas as páginas
  // excepto as que são destino directo/"home" de alguma role (Início/
  // Descobrir/Mensagens/Perfil para BUYER/SELLER, Visão Geral para
  // ADMIN — é para lá que home.html manda o ADMIN, é a "home" dele) e a
  // landing pública (index.html): nessas "voltar" não faz sentido, são
  // o destino final de uma aba/sessão, não um passo de um fluxo.
  // Central aqui em vez de em cada página — uma só alteração cobre
  // as 50+ páginas da app.
  const TB_ROOT_PAGES = ['index.html', 'home.html', 'explorar.html', 'chat.html', 'admin.html'];
  const _qsp = new URLSearchParams(location.search);
  const isRootPage = TB_ROOT_PAGES.includes(activePage) || (activePage === 'pessoa.html' && !_qsp.get('id') && !_qsp.get('u'));
  // UX PRO — páginas internas (telemóvel/tablet): cabeçalho simples "‹ Título" em vez de
  // logo + pesquisa repetidos em todas as páginas (padrão WhatsApp/Facebook). Só para sessão
  // iniciada e fora do painel de administração. O CSS só o mostra abaixo de 900px.
  // Ronda 157 — perfil pessoal: cabeçalho com o NOME da pessoa ao centro (o próprio perfil mantém o menu à esquerda)
  const isStoreProfile = /\/bazar\.html(\?|$)/.test(location.pathname + location.search) || /\/bazar\.html$/.test(location.pathname);
  const isProfileHeader = !!user && (activePage === 'pessoa.html' || isStoreProfile);   // ronda 162: a loja segue o cabeçalho da pessoa
  const isSubPage = !!user && (!isRootPage || isProfileHeader) && !isLandingHero && !/^admin/.test(activePage);
  const subTitle = isProfileHeader ? (isStoreProfile ? 'Loja' : ((_qsp.get('id') || _qsp.get('u')) ? 'Perfil' : (user.name || 'Perfil'))) : (/\/checkout\.html/.test(location.pathname) ? 'Finalizar compra' : /\/product\.html/.test(location.pathname) ? 'Produto' : /\/bazar\.html/.test(location.pathname) ? 'Loja' : BZ_SUB_TITLES[activePage] || String(document.title || '').split(' — ')[0] || 'Sokofy');

  const topbar = document.getElementById('topbar');
  if (!topbar) return;
  document.body.classList.toggle('pg-landing', isLandingHero);
  // pg-welcome (ecrã de boas-vindas da app, index.html) esconde topbar/sidebar e põe overflow:hidden —
  // se ficasse preso ao ir para login/produtos, a página seguinte perdia o cabeçalho e o scroll.
  if (activePage !== 'index.html') document.body.classList.remove('pg-welcome');
  // Um topbar acabado de (re)construir arranca sempre com a pesquisa recolhida.
  // `tb-search-active` vive na classe do #topbar (não no innerHTML), por isso
  // sobrevivia à navegação: tocar na pesquisa e sair da página deixava o
  // header preso só com a barra de pesquisa (sem logo, sino nem perfil).
  topbar.classList.remove('tb-search-active');
  topbar.classList.toggle('tb-sub', isSubPage);
  topbar.classList.toggle('tb-center', isProfileHeader);
  topbar.dataset.page = activePage;
  document.body.classList.toggle('has-subbar', isSubPage);
  document.body.classList.toggle('bz-guest', !user);
  document.body.classList.toggle('ui-v2', localStorage.getItem('bz_ui_v1') !== '1');
  // O selo do carrinho tem de reflectir o servidor desde o 1.º ecrã — antes só
  // aparecia depois de adicionar algo nesta sessão (sessionStorage vazio).
  if (bzCanBuy(user) && Date.now() - (window._bzCartAt || 0) > 20000) {
    window._bzCartAt = Date.now(); refreshCartCount();
  }

  topbar.innerHTML = `
    ${isRootPage
      ? `<button class="tb-btn tb-menu-btn" onclick="toggleSidebar()" aria-label="Menu">${icon('menu', 20)}</button>`
      : `<button class="tb-btn tb-menu-btn" onclick="goBack()" aria-label="Voltar"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><line x1="19" y1="12" x2="5" y2="12"/><polyline points="12 19 5 12 12 5"/></svg></button>`}
    <button class="tb-logo" onclick="go('index.html')" aria-label="Sokofy">
      ${brandMark(38)}
      <div class="tb-logo-text">
        <span class="tb-logo-name"><span class="bz-wm bz-wm--tb"><img class="bz-wm-d" src="/icons/brand/sokofy-wordmark-dark.png" alt="Sokofy" width="84" height="34" decoding="async"><img class="bz-wm-l" src="/icons/brand/sokofy-wordmark.png" alt="" aria-hidden="true" width="84" height="34" decoding="async"></span></span>
        <span class="tb-logo-tagline">Compra · Vende · Conecta</span>
      </div>
    </button>
    ${isSubPage ? `<h1 class="tb-title" id="tb-title">${esc(subTitle)}</h1>` : ''}
    ${isLandingHero ? `
    <div class="tb-spacer"></div>
    <button class="tb-btn" onclick="go('search.html')" aria-label="Pesquisar" title="Pesquisar">
      <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><path d="M21 21l-4.3-4.3"/></svg>
    </button>` : `
    <div class="tb-search" id="tb-search-wrap">
      <button type="button" class="tb-search-back" id="tb-search-back" onclick="collapseGlobalSearch()" aria-label="Fechar pesquisa">${icon('chevronLeft', 19, 2.2)}</button>
      <span class="si"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><path d="M21 21l-4.3-4.3"/></svg></span>
      <input id="gsearch" placeholder="" aria-label="Pesquisar" data-ph-long="Pesquisar produtos, lojas e pessoas..." autocomplete="off">
      <div id="search-dd"></div>
    </div>`}
    <div class="tb-actions">
      ${isSubPage ? `<button class="tb-btn tb-sub-search" onclick="go('search.html')" aria-label="Pesquisar" title="Pesquisar"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><path d="M21 21l-4.3-4.3"/></svg></button>` : ''}
      ${user ? `<button class="tb-btn" id="sync-btn" title="A sincronizar" aria-label="A sincronizar" style="display:none" onclick="toast('As alterações feitas offline vão ser enviadas assim que a ligação voltar.','info',4000)">
        ${icon('sync', 18)}<span class="tb-badge" id="sync-count" style="display:none"></span>
      </button>` : ''}
      ${user ? `<button class="tb-btn" id="notif-btn" onclick="toggleNotifPanel()" title="Notificações" aria-label="Notificações">
        ${icon('bell', 19)}<span class="tb-badge" id="notif-count" style="display:none"></span>
      </button>` : ''}
      ${user ? `<button class="tb-btn tb-opt" onclick="go('chat.html')" title="Mensagens" aria-label="Mensagens">
        ${icon('chat', 19)}<span class="tb-badge" id="tb-chat-count" style="display:none"></span>
      </button>` : ''}
      ${bzCanBuy(user) ? `<button class="tb-btn tb-cart-btn" onclick="go('cart.html')" title="Carrinho" aria-label="Carrinho" style="position:relative">
        ${icon('cart', 19)}<span class="tb-badge tb-cart-badge" id="tb-cart-count" style="${cartCount > 0 ? '' : 'display:none'}">${cartBadgeText(cartCount)}</span>
      </button>` : ''}
      <button class="tb-btn tb-darkmode" onclick="toggleDark()" title="Modo escuro" aria-label="Alternar modo escuro">${icon('moon', 18)}</button>
      ${(!isLandingHero && activePage !== 'home.html') ? `<button class="tb-btn tb-more" onclick="openPageMenu()" title="Mais opções" aria-label="Mais opções"><svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" stroke="none" aria-hidden="true"><circle cx="12" cy="5" r="1.9"/><circle cx="12" cy="12" r="1.9"/><circle cx="12" cy="19" r="1.9"/></svg></button>` : ''}
      ${user ? `<span class="tb-div" aria-hidden="true"></span><button class="tb-btn tb-profile-btn" onclick="go('pessoa.html')" title="Perfil" aria-label="Perfil">${user.isPremium ? `<span class="av-premium-ring">${avatar(user.name, 26, userPhoto(user))}</span>` : avatar(user.name, 28, userPhoto(user))}<span class="online-dot"></span></button>` : `
        <button class="btn btn-ghost btn-sm" ${isLandingHero ? `style="color:#fff;border-color:rgba(255,255,255,.3)"` : ''} onclick="go('login.html')">Entrar</button>
        <button class="btn btn-terra btn-sm" onclick="go('register.html')">Criar conta</button>
      `}
    </div>
  `;

  requestAnimationFrame(fitTopbarName);

  // Live search
  const si = document.getElementById('gsearch');
  const dd = document.getElementById('search-dd');
  if (si) {
    si.addEventListener('input', () => {
      const q = si.value.trim();
      if (!q) { BzSuggest.clear(dd); renderRecentSearchesDD(dd); return; }   // vazio → pesquisas recentes
      BzSuggest.run(q, dd);                                                  // a cada letra, na hora
    });
    // Pedido: a pesquisa não deve navegar para uma página à parte —
    // ao tocar/focar a barra, ela cresce até às margens (esconde o
    // logo e os ícones ao lado) e as sugestões/pesquisas recentes
    // aparecem logo ali por baixo, sem sair do ecrã onde já se está.
    si.addEventListener('blur', () => { si.placeholder = ''; }); // em repouso só o símbolo de pesquisa
    si.addEventListener('focus', () => {
      si.placeholder = si.dataset.phLong || si.placeholder;
      topbar.classList.add('tb-search-active');
      if (!si.value.trim()) renderRecentSearchesDD(dd); else BzSuggest.run(si.value.trim(), dd);
    });
    si.addEventListener('keydown', e => {
      if (e.key === 'Enter' && si.value.trim()) { Bazares.RecentSearches.add(si.value.trim()); go('search.html', { q: si.value.trim() }); dd.style.display = 'none'; }
    });
    // Um só listener por documento (buildTopbar corre a cada navegação SPA e
    // também ao voltar atrás) — procura o dropdown actual pelo id.
    if (!window.__bzTbOutsideBound) {
      window.__bzTbOutsideBound = true;
      document.addEventListener('click', e => {
        if (!e.target.closest('#tb-search-wrap')) {
          const d = document.getElementById('search-dd');
          if (d) d.style.display = 'none';
          collapseGlobalSearch();
        }
      });
    }
  }

  // Notifications dot
  if (user) { refreshNotifDot(); refreshChatBadge(); bzBindNotifRealtime(); }
}

// Mostra as últimas pesquisas quando o campo está vazio (foco sem
// texto) — cada chip repete a pesquisa; "x" remove só essa; um botão
// no fundo limpa tudo. Nada aparece se ainda não há histórico.
function renderRecentSearchesDD(dd) {
  const recent = Bazares.RecentSearches.get();
  if (!recent.length) { dd.style.display = 'none'; return; }
  dd.innerHTML = `<div style="padding:7px 12px 3px;font-size:11px;font-weight:700;text-transform:uppercase;color:var(--t4);display:flex;justify-content:space-between;align-items:center">
      <span>Pesquisas recentes</span>
      <button type="button" onclick="event.stopPropagation();Bazares.RecentSearches.clear();document.getElementById('search-dd').style.display='none'" style="background:none;border:none;color:var(--t4);font-size:11px;font-weight:600;cursor:pointer;text-transform:none">Limpar</button>
    </div>
    ${recent.map(term => `<div class="sdd-item" style="justify-content:space-between" onclick="go('search.html',{q:'${escJsAttr(term)}'})">
      <span style="display:flex;align-items:center;gap:9px;font-size:13px">${icon('clock', 14)}${esc(term)}</span>
      <button type="button" onclick="event.stopPropagation();Bazares.RecentSearches.remove('${escJsAttr(term)}');renderRecentSearchesDD(document.getElementById('search-dd'))" aria-label="Remover" style="background:none;border:none;color:var(--t4);cursor:pointer;padding:4px">${icon('close', 12)}</button>
    </div>`).join('')}`;
  dd.style.display = 'block';
}

async function doGlobalSearch(q, dd) { BzSuggest.run(q, dd); }

// ─── SIDEBAR builder ────────────────────────────────────────────
let _sbOpen = false;
function toggleSidebar() {
  // Telemóvel/tablet com sessão: o menu é uma página inteira (menu.html), como no Facebook.
  // No ecrã largo e para visitantes mantém-se o menu lateral.
  if (!_sbOpen && window.innerWidth <= 900 && Session.user) { go('menu.html'); return; }
  _sbOpen = !_sbOpen;
  const sb = document.getElementById('sidebar');
  const ov = document.getElementById('overlay');
  if (sb) sb.classList.toggle('open', _sbOpen);
  if (ov) ov.classList.toggle('show', _sbOpen);
  document.body.classList.toggle('sidebar-open', _sbOpen);
  // Ver Bazares.ScrollLock (core.js) — mesmo bloqueio partilhado do
  // Modal, para o menu lateral também impedir o scroll da página por
  // trás enquanto estiver aberto.
  if (window.Bazares && Bazares.ScrollLock) {
    _sbOpen ? Bazares.ScrollLock.lock() : Bazares.ScrollLock.unlock();
  }
}
function closeSidebar() {
  if (_sbOpen && window.Bazares && Bazares.ScrollLock) Bazares.ScrollLock.unlock();
  _sbOpen = false;
  const sb = document.getElementById('sidebar');
  const ov = document.getElementById('overlay');
  if (sb) sb.classList.remove('open');
  if (ov) ov.classList.remove('show');
  document.body.classList.remove('sidebar-open');
}

function buildSidebar(active = '') {
  const sb = document.getElementById('sidebar');
  if (!sb) return;
  const user = Session.user;

  const sellerLinks = [
    ['home.html', 'home', 'Home'],
    ['explorar.html', 'compass', 'Explorar'],
    ['comunidades.html', 'users', 'Comunidades'],
    ['meufeed.html', 'grid', 'Meu Feed'],
    ['notifications.html', 'bell', 'Notificações'],
    ['dashboard.html', 'pulse', 'Dashboard'],
    ['premium.html', 'star', 'Premium'],
    ['my-bazar.html', 'store', 'Meu Bazar'],
    ['my-products.html', 'box', 'Produtos'],
    ['my-orders.html', 'cart', 'Encomendas'],
    ['cart.html', 'cart', 'Carrinho'],
    ['favorites.html', 'heart', 'Favoritos'],
    ['amigos.html', 'users', 'Amigos'],
    ['pessoa.html', 'user', 'Perfil pessoal'],
    ['chat.html', 'chat', 'Mensagens'],
    ['wallet.html', 'wallet', 'Wallet'],
    ['finance.html', 'bars', 'Financeiro'],
    ['ranking.html', 'trophy', 'Ranking'],
    ['referrals.html', 'link', 'Referências'],
    ['mais.html', 'clipboard', 'Mais funções']
  ];
  const buyerLinks = [
    ['home.html', 'home', 'Home'],
    ['explorar.html', 'compass', 'Explorar'],
    ['comunidades.html', 'users', 'Comunidades'],
    ['notifications.html', 'bell', 'Notificações'],
    ['dashboard.html', 'pulse', 'Dashboard'],
    ['premium.html', 'star', 'Premium'],
    ['my-bazar.html', 'store', 'Quero vender'],
    ['my-orders.html', 'cart', 'Encomendas'],
    ['cart.html', 'cart', 'Carrinho'],
    ['chat.html', 'chat', 'Mensagens'],
    ['favorites.html', 'heart', 'Favoritos'],
    ['amigos.html', 'users', 'Amigos'],
    ['pessoa.html', 'user', 'Perfil pessoal'],
    ['wallet.html', 'wallet', 'Wallet'],
    ['ranking.html', 'trophy', 'Ranking'],
    ['referrals.html', 'link', 'Referências'],
    ['mais.html', 'clipboard', 'Mais funções']
  ];
  const revLinks = [
    ['home.html', 'home', 'Home'],
    ['explorar.html', 'compass', 'Explorar'],
    ['comunidades.html', 'users', 'Comunidades'],
    ['notifications.html', 'bell', 'Notificações'],
    ['dashboard.html', 'pulse', 'Dashboard'],
    ['premium.html', 'star', 'Premium'],
    ['wallet.html', 'wallet', 'Wallet'],
    ['referrals.html', 'link', 'Referências']
  ];
  const adminLinks = [
    ['admin.html', 'pulse', 'Visão Geral'],
    ['admin-users.html', 'user', 'Utilizadores'],
    ['admin-products.html', 'box', 'Produtos'],
    ['admin-orders.html', 'cart', 'Encomendas'],
    ['admin-finance.html', 'bars', 'Financeiro'],
    ['admin-premium.html', 'star', 'Códigos Premium'],
    ['wallet.html', 'wallet', 'A minha Carteira'],
    ['admin-wallet.html', 'wallet', 'Carteiras'],
    ['admin-broadcast.html', 'megaphone', 'Alertas'],
    ['admin-reports.html', 'bars', 'Relatórios'],
    ['admin-logs.html', 'clipboard', 'Auditoria'],
    ['admin-denuncias.html', 'flag', 'Denúncias'],
    ['admin-api.html', 'clipboard', 'API (endpoints)'],
    ['mais.html', 'clipboard', 'Mais funções']
  ];

  // O backend manda: se o manifesto (GET /api/app/bootstrap) já chegou, o menu vem dele;
  // as listas acima são só o fallback offline/arranque.
  const _mfNav = window.Bazares && Bazares.Backend ? Bazares.Backend.navigation() : null;
  const roleLinks = user
    ? (_mfNav ? _mfNav.map((n) => [n.page, n.icon, n.label])
              : ({ SELLER: sellerLinks, BUYER: sellerLinks, REVENDEDOR: revLinks, ADMIN: adminLinks }[user.role] || []))
    : [];

  const link = (href, ico, lbl) =>
    `<button class="sb-lnk${active === href ? ' active' : ''}" onclick="go('${href}')">
      <span class="ico">${icon(ico, 17, 1.7)}</span>${lbl}
    </button>`;

  // Grupos do menu: opções da mesma natureza ficam sob um cabeçalho com seta.
  // Funciona sobre qualquer lista (fallback ou manifesto do backend): quem não
  // pertence a um grupo, ou fica sozinho no seu, aparece como link normal.
  const SB_GROUPS = [
    { id: 'espaco',   label: 'O meu Bazar', ico: 'store',   pages: ['my-bazar.html', 'dashboard.html', 'meufeed.html'] },
    { id: 'descobrir', label: 'Descobrir',  ico: 'compass', pages: ['explorar.html', 'comunidades.html', 'ranking.html'] },
    { id: 'compras',  label: 'Compras',     ico: 'cart',    pages: ['my-orders.html', 'cart.html', 'favorites.html'] },
    { id: 'social',   label: 'Social',      ico: 'chat',    pages: ['chat.html', 'notifications.html', 'amigos.html', 'pessoa.html'] },
    { id: 'dinheiro', label: 'Dinheiro',    ico: 'wallet',  pages: ['wallet.html', 'finance.html', 'referrals.html'] },
    { id: 'a-gestao', label: 'Gestão',      ico: 'pulse',   pages: ['admin.html', 'admin-users.html', 'admin-products.html', 'admin-orders.html'] },
    { id: 'a-dinheiro', label: 'Finanças',  ico: 'wallet',  pages: ['admin-finance.html', 'admin-premium.html', 'wallet.html', 'admin-wallet.html'] },
    { id: 'a-mod',    label: 'Moderação',   ico: 'flag',    pages: ['admin-broadcast.html', 'admin-reports.html', 'admin-logs.html', 'admin-denuncias.html'] }
  ];
  let _sbState = {};
  try { _sbState = JSON.parse(localStorage.getItem('bz_sb_groups') || '{}') || {}; } catch (_) {}
  const _isAdminNav = user && user.role === 'ADMIN';
  const _grpFor = (page) => SB_GROUPS.find((g) => g.pages.includes(page) && (g.id.startsWith('a-') ? _isAdminNav : !_isAdminNav));
  const navHtml = (items) => {
    const done = new Set(); let out = '';
    items.forEach(([h, i, l]) => {
      if (done.has(h)) return;
      const g = _grpFor(h);
      const members = g ? g.pages.map((p) => items.find((it) => it[0] === p)).filter(Boolean) : [];
      if (!g || members.length < 2) { out += link(h, i, l); return; }
      members.forEach(([p]) => done.add(p));
      const hasActive = members.some(([p]) => p === active);
      const open = hasActive || _sbState[g.id] === true;
      out += `<div class="sb-grp${open ? ' open' : ''}" data-grp="${g.id}">
        <button type="button" class="sb-grp-h" aria-expanded="${open}" onclick="toggleSbGroup('${g.id}')">
          <span class="ico">${icon(g.ico, 17, 1.7)}</span><span class="sb-grp-t">${g.label}</span><span class="sb-grp-n">${members.length}</span><span class="sb-grp-chev">${icon('chevronDown', 16, 2)}</span>
        </button>
        <div class="sb-grp-b"><div>${members.map(([p, ic, lb]) => link(p, ic, lb)).join('')}</div></div>
      </div>`;
    });
    return out;
  };

  sb.innerHTML = `
    ${user ? `<div class="sb-user">${user.isPremium ? `<span class="av-premium-ring">${avatar(user.name, 36, userPhoto(user))}</span>` : avatar(user.name, 38, userPhoto(user))}<div><div class="sb-name">${esc(user.name)}${user.isPremium ? `<span class="premium-chip">${icon('star',9,2.5)} PREMIUM</span>` : ''}</div><div class="sb-role">${ROLE_LABEL[user.role] || user.role}</div></div></div>` : ''}
    <nav class="sb-nav">
      ${user ? `
        <div class="sb-sec">${ROLE_LABEL[user.role] || ''}</div>
        ${navHtml(roleLinks)}
        <div class="sb-sec">Conta</div>
        ${link('settings.html', 'settings', 'Definições')}
        ${link('support.html', 'support', 'Suporte')}
        <button class="sb-lnk" style="color:var(--red)" onclick="doLogout()"><span class="ico">${icon('logout', 17, 1.7)}</span>Terminar sessão</button>
      ` : `
        <div class="sb-sec">Navegação</div>
        ${link('index.html', 'home', 'Início')}
        ${link('bazars.html', 'store', 'Sokofy')}
        ${link('products.html', 'box', 'Produtos')}
        ${link('explorar.html', 'compass', 'Explorar')}
        ${link('comunidades.html', 'users', 'Comunidades')}
        ${link('reels.html', 'play', 'Reels')}
        <hr style="margin:8px;border-color:var(--brd)">
        ${link('login.html', 'user', 'Entrar')}
        ${link('register.html', 'sparkle', 'Criar conta')}`}
    </nav>`;
  if (window.Bazares && Bazares.Features) {
    const _p = Bazares.Features.applyToSidebar();
    // grupos cujas opções foram todas escondidas por feature-flags desaparecem também
    const _hideEmpty = () => sb.querySelectorAll('.sb-grp').forEach((g) => {
      g.style.display = [...g.querySelectorAll('.sb-lnk')].every((b) => b.style.display === 'none') ? 'none' : '';
    });
    if (_p && _p.then) _p.then(_hideEmpty); else _hideEmpty();
  }
}
function toggleSbGroup(id) {
  const g = document.querySelector('#sidebar .sb-grp[data-grp="' + id + '"]');
  if (!g) return;
  const open = !g.classList.contains('open');
  g.classList.toggle('open', open);
  const h = g.querySelector('.sb-grp-h'); if (h) h.setAttribute('aria-expanded', open ? 'true' : 'false');
  try { const s = JSON.parse(localStorage.getItem('bz_sb_groups') || '{}') || {}; s[id] = open; localStorage.setItem('bz_sb_groups', JSON.stringify(s)); } catch (_) {}
}
window.toggleSbGroup = toggleSbGroup;

// ─── bzFold: grupo colapsável com seta (Perfil, Definições…). Move os nós para dentro do grupo. ───
function bzFold(o) {
  let st = {}; try { st = JSON.parse(localStorage.getItem(o.store) || '{}') || {}; } catch (_) {}
  const open = (o.id in st) ? !!st[o.id] : !!o.open;
  const w = document.createElement('div');
  w.className = 'bz-fold' + (open ? ' open' : ''); w.dataset.fold = o.id;
  w.innerHTML = `<button type="button" class="bz-fold-h" aria-expanded="${open}"><span class="bz-fold-ico">${icon(o.ico, 18, 1.8)}</span><span class="bz-fold-t"><b>${o.label}</b>${o.sum ? `<small>${o.sum}</small>` : ''}</span>${o.count ? `<span class="bz-fold-n">${o.count}</span>` : ''}<span class="bz-fold-chev">${icon('chevronDown', 16, 2)}</span></button><div class="bz-fold-b"><div class="bz-fold-in"></div></div>`;
  o.before.parentNode.insertBefore(w, o.before);
  const inner = w.querySelector('.bz-fold-in');
  o.bodies.forEach((n) => inner.appendChild(n));
  w.querySelector('.bz-fold-h').addEventListener('click', () => {
    const on = !w.classList.contains('open');
    w.classList.toggle('open', on);
    w.querySelector('.bz-fold-h').setAttribute('aria-expanded', on ? 'true' : 'false');
    try { const s = JSON.parse(localStorage.getItem(o.store) || '{}') || {}; s[o.id] = on; localStorage.setItem(o.store, JSON.stringify(s)); } catch (_) {}
  });
  return w;
}
function bzFoldAll(root, on) {
  (root || document).querySelectorAll('.bz-fold').forEach((w) => {
    if (w.classList.contains('open') === on) return;
    w.querySelector('.bz-fold-h').click();
  });
}
window.bzFold = bzFold; window.bzFoldAll = bzFoldAll;


// ─── FormMemory: lembra dados essenciais de formulários (por conta, neste dispositivo) ───
// Chave = bz_mem:<formulário>:<id do utilizador>. Apagado ao terminar sessão.
window.FormMemory = {
  _k(key){ return 'bz_mem:' + key + ':' + (window.Session?.user?.id || 'anon'); },
  load(key){ try{ return JSON.parse(localStorage.getItem(this._k(key)) || 'null'); }catch(e){ return null; } },
  save(key, obj){ try{ localStorage.setItem(this._k(key), JSON.stringify(obj)); }catch(e){} },
  clear(key){ try{ localStorage.removeItem(this._k(key)); }catch(e){} },
  clearAll(){ try{ Object.keys(localStorage).filter(k => k.startsWith('bz_mem:')).forEach(k => localStorage.removeItem(k)); }catch(e){} },
  // Lê o valor (trim) de uma lista de ids
  read(ids){ const o = {}; ids.forEach(id => { const el = document.getElementById(id); if (el) o[id] = (el.value || '').trim(); }); return o; },
  // Preenche só campos vazios; devolve quantos preencheu
  fill(data){ let n = 0; Object.entries(data || {}).forEach(([id, v]) => { const el = document.getElementById(id); if (el && v && !String(el.value || '').trim()) { el.value = v; el.dispatchEvent(new Event('input', { bubbles:true })); n++; } }); return n; }
};

let _loggingOut = false;
async function doLogout(opts = {}) {
  // Confirmação obrigatória quando é o utilizador a tocar em "Terminar sessão" (evita sair sem querer).
  // Comandos do servidor (logout remoto) passam { confirm: false }.
  if (_loggingOut) return;
  if (typeof closeSidebar === 'function') closeSidebar();
  if (!opts || opts.confirm !== false) {
    const ok = await confirmDialog('Vai terminar a sessão neste dispositivo. Terá de iniciar sessão novamente para voltar a entrar na sua conta.', {
      title: 'Terminar sessão?', confirmLabel: 'Terminar', cancelLabel: 'Ficar na conta', danger: true
    });
    if (!ok) return;
  }
  _loggingOut = true;
  try{ window.FormMemory.clearAll(); }catch(e){}
  // Ronda 73 — se o menu (3 barras) estava aberto ao tocar em
  // "Terminar sessão", ficava visivelmente aberto (mostrando os links
  // de utilizador autenticado) durante os 800ms do toast, só fechando
  // quando a navegação para index.html disparasse o fecho automático.
  // Fecha-o já, sem esperar por essa navegação.
  if (typeof closeSidebar === 'function') closeSidebar();
  if (typeof disablePushNotifications === 'function') { try { await disablePushNotifications(true); } catch {} }
  try { await Session.logout(); } catch (e) { _loggingOut = false; toast(apiErrorMessage(e), 'err'); return; }
  localStorage.removeItem('bz_premium_hint');
  toast('Sessão terminada.', 'info');
  sessionStorage.removeItem('bz_cart_count');
  setTimeout(() => go('index.html'), 800);
}

// Usada em profile.html e settings.html ("Terminar todas as sessões,
// incluindo esta") — antes cada página tinha a sua própria cópia desta
// função, ambas a reimplementar a limpeza à mão (e ambas esquecendo
// clearRefreshToken()/broadcastLogout(), ver Session.logoutAll()).
async function doLogoutAll() {
  if (!await confirmDialog('Isto termina a sessão em todos os dispositivos, incluindo este. Continuar?', { title: 'Terminar todas as sessões', confirmLabel: 'Terminar sessões', danger: true })) return;
  try{ window.FormMemory.clearAll(); }catch(e){}
  if (typeof closeSidebar === 'function') closeSidebar();
  if (typeof disablePushNotifications === 'function') { try { await disablePushNotifications(true); } catch {} }
  try {
    await Session.logoutAll();
    toast('Todas as sessões foram terminadas.', 'info');
    setTimeout(() => go('index.html'), 800);
  } catch (e) { toast(apiErrorMessage(e), 'err'); }
}

// ─── NOTIFICATIONS ──────────────────────────────────────────────
let _notifPanelOpen = false;

// Contagens de por-ler persistidas + sincronizadas entre separadores
// (Bazares.State, ver runtime.js): ao abrir uma página nova já
// pintamos o badge com o último valor conhecido (sem esperar pela
// rede), e se outra aba aberta marcar tudo como lido, esta aba
// actualiza-se sozinha, sem precisar de recarregar nem de sondar.
Bazares.State.sync('unreadNotif');
Bazares.State.sync('unreadChat');

function _paintBadge(elId, unread) {
  const badge = document.getElementById(elId);
  if (badge) { badge.textContent = unread > 99 ? '99+' : unread; badge.style.display = unread > 0 ? '' : 'none'; }
}
Bazares.State.subscribe('unreadNotif', (v) => _paintBadge('notif-count', v || 0));
Bazares.State.subscribe('unreadChat', (v) => _paintBadge('tb-chat-count', v || 0));

// ─── INDICADOR DE SINCRONIZAÇÃO (ações offline pendentes) ────────
// Ao contrário dos badges acima (contagens vindas do servidor), este
// reflecte o estado local do ActionQueue (js/action-queue.js): mostra
// quantas ações feitas offline ainda não saíram. onChange() já entrega
// a contagem actual assim que este ficheiro corre, por isso o botão
// nasce sempre no estado certo, sem precisar de um refresh manual.
if (window.ActionQueue?.onChange) {
  ActionQueue.onChange((count) => {
    const btn = document.getElementById('sync-btn');
    if (btn) btn.style.display = count > 0 ? '' : 'none';
    _paintBadge('sync-count', count || 0);
  });
}

// Ronda 207 — uma notificação conta como lida só se o servidor o disser de forma explícita.
// Aceita os nomes de campo mais comuns (read / isRead / readAt) para um campo diferente no backend
// não fazer TODAS parecerem lidas (e o sino nunca acender).
function bzNotifIsRead(n) {
  if (!n) return true;
  if (typeof n.read === 'boolean') return n.read;
  if (typeof n.isRead === 'boolean') return n.isRead;
  if (n.readAt) return true;
  return false;
}

async function refreshNotifDot() {
  const cached = Bazares.State.get('unreadNotif');
  if (cached !== undefined) _paintBadge('notif-count', cached);
  try {
    // Pede uma página pequena (não 1): se o backend ignorar "unreadOnly", ainda dá para contar as não lidas.
    const res = await api.get('/notifications', { unreadOnly: 'true', limit: 50 });
    const d = res?.data || {};
    const list = Array.isArray(d.notifications) ? d.notifications : [];
    let unread;
    if (d.unreadCount !== undefined && d.unreadCount !== null) unread = Number(d.unreadCount);          // campo oficial
    else {
      const tot = d.meta?.total ?? d.pagination?.total ?? d.total;
      const allUnread = list.length && list.every((n) => !bzNotifIsRead(n));
      unread = (tot !== undefined && allUnread) ? Number(tot) : list.filter((n) => !bzNotifIsRead(n)).length;
    }
    unread = Number(unread) || 0;
    Bazares.State.set('unreadNotif', unread);
    _paintBadge('notif-count', unread); // garante pintura mesmo que o valor não tenha mudado (set() não dispara nesse caso)
  } catch {}
}

// Ronda 207 — chegou uma notificação/push com a app aberta: o servidor já a gravou ANTES de enviar o push,
// por isso pede-se a contagem real logo (e outra vez 1,5 s depois, caso a rede falhe à primeira).
function bzPushArrived() {
  refreshNotifDot(); refreshChatBadge();
  setTimeout(() => { refreshNotifDot(); refreshChatBadge(); }, 1500);
}

// Ronda 207 — o servidor emite "notification" (e "chat:unread") por socket a cada notificação nova, mas a app
// nunca os escutava: o sino só acendia ao abrir uma página, ao voltar à app ou a cada 45 s. Agora acende na hora.
function bzBindNotifRealtime() {
  if (window.__bzNotifRT || !window.Bazares || !Bazares.Realtime || !Session.user) return;
  window.__bzNotifRT = true;
  Bazares.Realtime.on('notification', () => bzPushArrived(), { persist: true });
  Bazares.Realtime.on('chat:unread', () => refreshChatBadge(), { persist: true });
}

// Ronda 203 — os selos (sino e chat) só se actualizavam ao abrir uma página e com push em 1º plano; uma
// notificação que chegasse com a app aberta/em segundo plano ficava sem o "1" vermelho. Agora também
// actualizam ao voltar à app, ao recuperar a ligação e a cada 45 s com a app visível.
let _bzBadgeAt = 0;
function refreshBadges(force) {
  if (!Session.user) return;
  const now = Date.now();
  if (!force && now - _bzBadgeAt < 4000) return;
  _bzBadgeAt = now;
  refreshNotifDot(); refreshChatBadge();
}
if (!window._bzBadgeBound) {
  window._bzBadgeBound = true;
  document.addEventListener('visibilitychange', () => { if (!document.hidden) refreshBadges(true); });
  window.addEventListener('focus', () => refreshBadges());
  window.addEventListener('pageshow', () => refreshBadges());
  window.addEventListener('online', () => refreshBadges(true));
  setInterval(() => { if (!document.hidden) refreshBadges(); }, 45000);
}

async function refreshChatBadge() {
  const cached = Bazares.State.get('unreadChat');
  if (cached !== undefined) { _paintBadge('tb-chat-count', cached); _paintBottomNavChat(cached); }
  try {
    const res = await api.get('/chat/unread-count');
    const unread = res?.data?.count || 0;
    Bazares.State.set('unreadChat', unread);
    _paintBadge('tb-chat-count', unread);
    _paintBottomNavChat(unread);
  } catch {}
}
// Selo de mensagens não lidas no item "Chat" da aba inferior (mesmo
// número do topo) — sem isto só o ícone do topo mostrava a contagem.
function _paintBottomNavChat(n) {
  const btn = document.querySelector('#bottom-nav-root .bn-item[aria-label="Chat"]');
  if (!btn) return;
  let dot = btn.querySelector('.badge-dot');
  if (!n) { if (dot) dot.remove(); return; }
  if (!dot) { dot = document.createElement('span'); dot.className = 'badge-dot'; btn.prepend(dot); }
  dot.textContent = n > 99 ? '99+' : String(n);
}

function toggleNotifPanel() {
  _notifPanelOpen = !_notifPanelOpen;
  let panel = document.getElementById('notif-panel');
  if (!panel) {
    panel = document.createElement('div');
    panel.id = 'notif-panel';
    panel.className = 'notif-panel';
    panel.innerHTML = `
      <div style="padding:14px 16px;border-bottom:1px solid var(--brd);display:flex;justify-content:space-between;align-items:center;position:sticky;top:0;background:var(--surf)">
        <strong style="font-size:14px">Notificações</strong>
        <button class="btn-xs btn-soft" onclick="markAllNotifsRead()">Marcar lidas</button>
      </div>
      <div id="notif-list"><div class="loading-state-sm"><span class="spinner spinner-dark"></span></div></div>
      <div style="padding:10px;text-align:center;border-top:1px solid var(--brd);position:sticky;bottom:0;background:var(--surf)">
        <a href="notifications.html" style="font-size:13px;font-weight:700;color:var(--b-600)">Ver todas as notificações</a>
      </div>`;
    document.body.appendChild(panel);
    loadNotifications();
  }
  panel.classList.toggle('open', _notifPanelOpen);
}

// Detecta o link de destino com base no tipo/título da notificação
function notifDestination(n) {
  const title = (n.title || '').toLowerCase();
  const msg   = (n.message || '').toLowerCase();
  const link  = n.link || '';

  // Link explícito do backend tem prioridade
  if (link && link !== '#') return link;

  // Mensagens <svg class="ico-inline" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="5" y1="12" x2="19" y2="12"/><polyline points="12 5 19 12 12 19"/></svg> chat
  if (title.includes('mensagem') || msg.includes('mensagem'))
    return 'chat.html';

  // Encomendas
  if (title.includes('encomenda') || title.includes('pedido') ||
      msg.includes('encomenda')   || msg.includes('pedido'))
    return 'my-orders.html';

  // Pagamento / financeiro
  if (title.includes('pagamento') || title.includes('taxa') ||
      title.includes('contribui')  || title.includes('financ'))
    return 'finance.html';

  // Verificação / conta
  if (title.includes('verific') || title.includes('conta'))
    return 'pessoa.html';

  // Avaliação / review
  if (title.includes('avaliaç') || title.includes('review'))
    return 'my-orders.html';

  // Produto em destaque
  if (title.includes('destaque') || title.includes('produto'))
    return 'my-products.html';

  // Bazar
  if (title.includes('bazar'))
    return 'my-bazar.html';

  return null; // sem destino <svg class="ico-inline" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="5" y1="12" x2="19" y2="12"/><polyline points="12 5 19 12 12 19"/></svg> só fecha o painel
}

const NOTIF_ICONS = {
  mensagem: '<svg class="ico-inline" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z"/></svg>', encomenda: '<svg class="ico-inline" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="16.5" y1="9.4" x2="7.5" y2="4.21"/><path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"/><polyline points="3.27 6.96 12 12.01 20.73 6.96"/><line x1="12" y1="22.08" x2="12" y2="12"/></svg>', pedido: '<svg class="ico-inline" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="16.5" y1="9.4" x2="7.5" y2="4.21"/><path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"/><polyline points="3.27 6.96 12 12.01 20.73 6.96"/><line x1="12" y1="22.08" x2="12" y2="12"/></svg>',
  pagamento: '<svg class="ico-inline" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="7" width="20" height="13" rx="2"/><path d="M16 7V5a2 2 0 0 0-2-2H8a2 2 0 0 0-2 2v2"/><circle cx="12" cy="13.5" r="2.5"/></svg>', taxa: '<svg class="ico-inline" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="7" width="20" height="13" rx="2"/><path d="M16 7V5a2 2 0 0 0-2-2H8a2 2 0 0 0-2 2v2"/><circle cx="12" cy="13.5" r="2.5"/></svg>', contribui: '<svg class="ico-inline" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="7" width="20" height="13" rx="2"/><path d="M16 7V5a2 2 0 0 0-2-2H8a2 2 0 0 0-2 2v2"/><circle cx="12" cy="13.5" r="2.5"/></svg>',
  verific: '<svg class="ico-inline" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/><polyline points="22 4 12 14.01 9 11.01"/></svg>', conta: '<svg class="ico-inline" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg>', avaliaç: '<svg class="ico-inline" viewBox="0 0 24 24" fill="currentColor" stroke="none"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>',
  destaque: '<svg class="ico-inline" viewBox="0 0 24 24" fill="currentColor" stroke="none"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>', produto: '<svg class="ico-inline" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="16.5" y1="9.4" x2="7.5" y2="4.21"/><path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"/><polyline points="3.27 6.96 12 12.01 20.73 6.96"/><line x1="12" y1="22.08" x2="12" y2="12"/></svg>', bazar: '<svg class="ico-inline" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 9l1-6h16l1 6"/><path d="M3 9a2 2 0 0 0 4 0 2 2 0 0 0 4 0 2 2 0 0 0 4 0 2 2 0 0 0 4 0"/><path d="M4 9v10a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1V9"/><path d="M9 21v-6h6v6"/></svg>',
};
function notifIcon(n) {
  const t = (n.title || '').toLowerCase();
  for (const [k, v] of Object.entries(NOTIF_ICONS)) {
    if (t.includes(k)) return v;
  }
  return '<svg class="ico-inline" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/></svg>';
}

async function loadNotifications() {
  const list = document.getElementById('notif-list');
  if (!list) return;
  try {
    const res = await api.get('/notifications', { limit: 30 });
    const notifs = res?.data?.notifications || [];
    if (!notifs.length) {
      list.innerHTML = `<div class="empty u-pad-40"><div class="empty-ico"><svg class="ico-inline" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/></svg></div><p>Sem notificações</p></div>`;
    } else {
      list.innerHTML = notifs.map(n => {
        const dest = notifDestination(n);
        const ico  = notifIcon(n);
        return `
        <div class="ni${bzNotifIsRead(n) ? '' : ' unread'}" onclick="handleNotifClick('${n.id}','${dest||''}',this)" style="${dest?'cursor:pointer':''}">
          <div class="nl-wrap">${bzNotifLeadHtml(n, 40)}</div>
          <div class="u-flex1-min0">
            <div style="font-weight:600;font-size:13px;display:flex;justify-content:space-between;align-items:center;gap:8px">
              <span>${esc(n.title)}</span>
              ${dest ? `<span style="font-size:16px;color:var(--t4)">›</span>` : ''}
            </div>
            <div style="font-size:13px;color:var(--t2);margin-top:2px">${esc(n.message)}</div>
            <div style="font-size:11px;color:var(--t4);margin-top:4px">${fmtDate(n.createdAt)}</div>
          </div>
          ${!bzNotifIsRead(n) ? `<div style="width:8px;height:8px;border-radius:50%;background:#2563EB;flex-shrink:0;margin-top:6px"></div>` : ''}
        </div>`;
      }).join('');
      bzNotifHydrate(list);
    }
  } catch { list.innerHTML = '<div class="empty u-pad-40"><p>Falha ao carregar notificações.</p></div>'; }
}

async function handleNotifClick(id, dest, el) {
  // Marca como lida
  let _okRead = true;
  try { await api.patch(`/notifications/${id}/read`); } catch { _okRead = false; }
  if (el && _okRead) el.classList.remove('unread');
  refreshNotifDot();
  // Navega se tiver destino
  if (dest) {
    _notifPanelOpen = false;
    const panel = document.getElementById('notif-panel');
    if (panel) panel.classList.remove('open');
    go(dest);
  }
}

async function markNotifRead(id, el) {
  try { await api.patch(`/notifications/${id}/read`); } catch { return; }   // falhou: continua por ler (não finge)
  if (el) el.classList.remove('unread');
  refreshNotifDot();
}

async function markAllNotifsRead() {
  try { await api.patch('/notifications/read-all'); } catch (e) { toast(apiErrorMessage(e), 'err'); return; }
  document.querySelectorAll('.ni.unread').forEach(e => e.classList.remove('unread'));
  // zera também o contador guardado (menu, outros separadores) e não só o selo desta página
  Bazares.State.set('unreadNotif', 0);
  _paintBadge('notif-count', 0);
  toast('Todas as notificações marcadas como lidas.', 'info');
}

// ─── DARK MODE ──────────────────────────────────────────────────
// ─── Micro-animação de sucesso — pequeno "pulso" num botão depois de
// uma acção confirmada (comprar, publicar, adicionar ao carrinho...).
// Uso: pulseSuccess(event.currentTarget)
function pulseSuccess(el) {
  if (!el) return;
  el.classList.remove('pulse-success');
  void el.offsetWidth; // reinicia a animação mesmo em cliques repetidos
  el.classList.add('pulse-success');
  el.addEventListener('animationend', () => el.classList.remove('pulse-success'), { once: true });
}

// ─── Confirmação de sucesso (✓) — complementa pulseSuccess() (que só
// faz o próprio botão saltar) com um selo visual claro por cima do
// elemento, para acções que só se consideram "concluídas" depois do
// servidor confirmar (ex.: adicionar ao carrinho). Curta (~0.6s no
// total, incluindo o desenhar do traço) — confirma e desaparece,
// nunca fica a decorar o ecrã.
// Uso: successCheck(event.currentTarget) DEPOIS do pedido à API ter
// sucesso — não no toque optimista (esse é o pulseSuccess).
function successCheck(el) {
  if (!el) return;
  const rect = el.getBoundingClientRect();
  const badge = document.createElement('div');
  badge.className = 'success-check-badge';
  badge.style.left = (rect.left + rect.width / 2) + 'px';
  badge.style.top = (rect.top + rect.height / 2) + 'px';
  badge.innerHTML = `<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="11" fill="var(--b-500)"/><path d="M7 12.5l3.2 3.2L17 9" fill="none" stroke="#fff" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" class="success-check-path"/></svg>`;
  document.body.appendChild(badge);
  badge.addEventListener('animationend', (e) => { if (e.target === badge) badge.remove(); });
}

function toggleDark() {
  const html = document.documentElement;
  const isDark = html.getAttribute('data-theme') === 'dark';
  const next = isDark ? 'light' : 'dark';
  html.setAttribute('data-theme', next);
  localStorage.setItem('bz_theme', next);
  // Mantém o interruptor de Definições sincronizado, quer o utilizador
  // active o modo escuro pela lua na TopBar quer pelo próprio interruptor.
  const sw = document.getElementById('dark-switch');
  if (sw) sw.checked = (next === 'dark');
}
const BZ_ACCENTS = { green: '#00E043', ocean: '#00A3F5', violet: '#8A44FF', ruby: '#F5224F', amber: '#FFCE00' };
function applyAccent(id) {
  const k = BZ_ACCENTS[id] ? id : 'ocean';   // Azul é a cor oficial/predefinida
  const h = document.documentElement;
  h.setAttribute('data-accent', k);
  const m = document.querySelector('meta[name="theme-color"]');
  if (m) m.setAttribute('content', BZ_ACCENTS[k]);
  document.querySelectorAll('.accent-sw').forEach((b) => b.setAttribute('aria-pressed', b.dataset.accent === k ? 'true' : 'false'));
}
function setAccent(id) {
  try { localStorage.setItem('bz_accent', BZ_ACCENTS[id] ? id : 'ocean'); } catch (_) {}
  applyAccent(id);
  try { window.BazaresWeb && window.BazaresWeb.hapticLight && window.BazaresWeb.hapticLight(); } catch (_) {}
}
try { applyAccent(localStorage.getItem('bz_accent') || 'ocean'); } catch (_) {}
(function initTheme() {
  const saved = localStorage.getItem('bz_theme');
  if (saved) {
    document.documentElement.setAttribute('data-theme', saved);
    return;
  }
  // Sem escolha guardada: respeita a preferência do sistema em vez de
  // assumir sempre claro. Não grava em localStorage — só grava quando o
  // utilizador escolhe explicitamente (toggleDark), para continuar a
  // seguir o SO se ele mudar de tema mais tarde.
  const prefersDark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
  if (prefersDark) document.documentElement.setAttribute('data-theme', 'dark');
})();

// ─── BFCACHE GUARD ────────────────────────────────────────────────
// Antes: qualquer regresso a uma página (botão "voltar") forçava um
// location.reload() completo — o que apagava scroll, listas em cache e
// tudo o resto, mesmo sem motivo (ex: perder de vista um produto na 4ª
// prateleira só porque se voltou atrás). Agora só volta a validar a
// sessão em silêncio; um reload só acontece se a identidade realmente
// mudou entretanto (ex: logout/login noutra aba) — nesse caso concreto
// é mesmo necessário, para nunca mostrar a UI da conta errada. Em
// qualquer outro regresso, a página fica exactamente como estava.
// Actualizar dados fica só a cargo do gesto de puxar para actualizar.
window.addEventListener('pageshow', async (e) => {
  // Corrige o "ecrã trava ao voltar atrás": quando a página anterior foi
  // deixada a meio de um go() (véu de transição ligado), o browser pode
  // guardá-la no bfcache exactamente nesse estado — véu sólido e cliques
  // bloqueados — e restaurá-la assim ao premir "voltar". O véu nunca mais
  // se apagava sozinho. Por isso o desligamos aqui sempre, de imediato e
  // de forma síncrona, antes de qualquer await, independentemente de e.persisted.
  const veil = document.getElementById('pt-veil');
  if (veil) veil.classList.remove('show');

  if (!e.persisted) return;
  const prevUserId = Session.user?.id || null;
  await Session.bootstrap();
  const nowUserId = Session.user?.id || null;
  if (prevUserId !== nowUserId) location.reload();
});

// ─── PAGE INIT HELPER ────────────────────────────────────────────
/**
 * Call at the top of every page script.
 * 1. Bootstraps session (silent token refresh)
 * 2. Enforces role guard if provided
 * 3. Builds shared topbar + sidebar
 * 4. Calls onReady callback
 */
// ─── MEMÓRIA DE SCROLL (universal — qualquer página) ────────────────
// Guarda continuamente a posição de scroll da página actual, associada
// ao URL exacto (caminho + query). Ao voltar a esse mesmo URL (botão
// "voltar" do browser, ou até revisitar a página), a posição é
// restaurada automaticamente depois do conteúdo carregar — sem cada
// página precisar de implementar isto à parte.
try { history.scrollRestoration = 'manual'; } catch (e) {}
function _scrollMemKey() { return 'bz_scrollY_' + location.pathname + location.search; }
let _scrollMemT;
window.addEventListener('scroll', () => {
  clearTimeout(_scrollMemT);
  // Ronda "revisão final" — mesmo padrão do bug #4: `_scrollMemKey()` só é
  // calculada quando o timer DISPARA, não quando o scroll aconteceu. Se
  // uma navegação SPA acontecesse dentro destes 120ms, o timer disparava
  // já com `location.pathname` a apontar para a página NOVA — gravava o
  // scrollY (normalmente 0, da página recém-chegada) na chave de memória
  // da página nova, sobrepondo-se sem sentido a essa gravação. Substituído
  // por Bazares.pageTimeout para ser cancelado ao sair, tal como o
  // clearTimeout normal já cancelava disparos repetidos dentro da mesma
  // página.
  _scrollMemT = Bazares.pageTimeout.set(() => {
    try { sessionStorage.setItem(_scrollMemKey(), String(window.scrollY)); } catch (e) {}
  }, 120);
}, { passive: true });
function _restorePageScroll() {
  try {
    const raw = sessionStorage.getItem(_scrollMemKey());
    if (raw == null) return;
    const y = parseInt(raw, 10) || 0;
    if (!y) return;
    const apply = () => window.scrollTo(0, y);
    requestAnimationFrame(() => requestAnimationFrame(apply));
    // Reforços: cartões/imagens que ainda estão a carregar podem empurrar
    // o layout e desviar o scroll já aplicado, por isso repetimos.
    Bazares.pageTimeout.set(apply, 300);
    Bazares.pageTimeout.set(apply, 800);
  } catch (e) {}
}

// ─── CACHE DE LISTAGEM (voltar sem "reiniciar" a página) ────────────
// Guarda o HTML já renderizado de uma listagem em sessionStorage. Ao
// voltar ao mesmo URL, pinta esse HTML de imediato — sem spinner nem
// pedido novo à API — dando sensação de instantâneo em vez de recarregar.
// Actualizar dados fica a cargo do gesto "puxar para actualizar".
function saveListCache(key, html, meta) {
  try {
    sessionStorage.setItem('bz_cache_' + key, JSON.stringify({
      html, meta, url: location.pathname + location.search, t: Date.now()
    }));
  } catch (e) {}
}
function getListCache(key, maxAgeMs = 10 * 60 * 1000) {
  try {
    const raw = sessionStorage.getItem('bz_cache_' + key);
    if (!raw) return null;
    const st = JSON.parse(raw);
    if (st.url !== location.pathname + location.search) return null;
    if (Date.now() - st.t > maxAgeMs) return null;
    return st;
  } catch (e) { return null; }
}

// ─── PUXAR PARA ACTUALIZAR (pull-to-refresh) ────────────────────────
// Gesto mobile: arrastar para baixo no topo da página actualiza o conteúdo.
// - Corre automaticamente em todas as páginas (ver initPage), excepto nas
//   que usam gestos verticais próprios (reels, chat, editores, formulários).
// - Cada página pode definir `window.onPullRefresh = async () => {...}` ou
//   chamar initPullToRefresh(fn) à mão; sem nenhum dos dois, recarrega a
//   própria página (via router SPA, sem piscar o ecrã).
// - Opt-out numa página: <body data-no-ptr>.
const PTR_SKIP_PAGES = /(^|\/)(newreels|reels|chat|login|register|forgot-password|verify-email|historia|anuncio|novoproduto|checkout|admin-broadcast)(\.html)?$/;
function initPullToRefresh(onRefresh, opts = {}) {
  const auto = !!opts.auto;
  if (auto) {
    if (window._ptrManual) return;                       // a página já tem o seu próprio
    if (document.body.hasAttribute('data-no-ptr')) return;
    if (PTR_SKIP_PAGES.test(location.pathname)) return;
  } else {
    window._ptrManual = true;
  }
  // Remove qualquer instância anterior (elemento + listeners) antes de criar esta.
  window._ptrAbort?.abort();
  const abort = new AbortController();
  window._ptrAbort = abort;
  document.getElementById('ptr-indicator-mount')?.remove();

  const THRESHOLD = 64, MAXPULL = 96;
  const BLOCK = 'input,textarea,select,[contenteditable],canvas,video,.no-ptr,[data-no-ptr],[role=dialog],.sheet-bd,.ve-root,.ie-root';
  let startX = 0, startY = 0, dragging = false, pulling = false, ready = false;

  const el = document.createElement('div');
  el.id = 'ptr-indicator-mount';
  el.className = 'ptr-indicator';
  el.setAttribute('aria-hidden', 'true');
  el.innerHTML = '<svg class="ptr-arrow" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M12 5v14M6 13l6 6 6-6"/></svg><span class="spinner spinner-dark ptr-spin"></span>';
  document.body.appendChild(el);

  const setY = (px, p) => {
    el.style.transform = `translate(-50%, ${-60 + px}px)`;
    el.style.setProperty('--ptr-p', String(Math.max(0, Math.min(1, p == null ? 0 : p))));
  };
  const reset = () => { el.classList.remove('ptr-show', 'ptr-ready'); setY(0, 0); ready = false; pulling = false; };

  const defaultRefresh = async () => {
    if (typeof window.onPullRefresh === 'function') return window.onPullRefresh();
    if (window.BazaresRouter && typeof window.BazaresRouter.navigate === 'function') {
      return window.BazaresRouter.navigate(location.pathname + location.search, { replace: true });
    }
    location.reload();
  };
  const run = onRefresh || defaultRefresh;

  document.addEventListener('touchstart', (e) => {
    dragging = false; pulling = false;
    if (e.touches.length !== 1 || window.scrollY > 0) return;
    if (e.target.closest && e.target.closest(BLOCK)) return;
    if (document.querySelector('[role=dialog]')) return;      // modal/sheet aberto
    // Se o dedo começou dentro de uma lista com scroll próprio já deslocada, não é para actualizar
    for (let n = e.target; n && n !== document.body; n = n.parentElement) {
      if (n.scrollTop > 0) return;
    }
    startX = e.touches[0].clientX; startY = e.touches[0].clientY;
    dragging = true; ready = false;
  }, { passive: true, signal: abort.signal });

  document.addEventListener('touchmove', (e) => {
    if (!dragging) return;
    const dy = e.touches[0].clientY - startY;
    const dx = e.touches[0].clientX - startX;
    if (!pulling && Math.abs(dx) > Math.abs(dy)) { dragging = false; return; }   // gesto horizontal (carrossel)
    if (dy <= 0 || window.scrollY > 0) { if (pulling) reset(); return; }
    pulling = true;
    const dist = Math.min(dy * 0.5, MAXPULL);
    const wasReady = ready;
    ready = dist >= THRESHOLD;
    el.classList.add('ptr-show');
    el.classList.toggle('ptr-ready', ready);
    if (ready && !wasReady) { try { window.BazaresWeb && window.BazaresWeb.hapticLight && window.BazaresWeb.hapticLight(); } catch (_) {} }
    setY(dist, dist / THRESHOLD);
  }, { passive: true, signal: abort.signal });

  const end = async () => {
    if (!dragging) return;
    dragging = false;
    if (!(pulling && ready)) { reset(); return; }
    el.classList.add('ptr-loading');
    setY(54, 1);
    try {
      // Mostra o indicador pelo menos 600ms — feedback visível mesmo quando a resposta é instantânea
      await Promise.all([Promise.resolve().then(run), new Promise(r => setTimeout(r, 600))]);
    } catch (_) {
      if (typeof toast === 'function') toast('Não foi possível actualizar. Tente novamente.', 'warn');
    } finally {
      el.classList.remove('ptr-loading');
      reset();
    }
  };
  document.addEventListener('touchend', end, { signal: abort.signal });
  document.addEventListener('touchcancel', () => { dragging = false; reset(); }, { signal: abort.signal });

  document.addEventListener('bz:spa-leave', () => { abort.abort(); el.remove(); window._ptrManual = false; }, { once: true });
}

// ─── NAVEGAÇÃO DO ADMIN ─────────────────────────────────────────
// Faixa de separadores comum às 13 páginas de administração: antes cada
// uma era uma ilha (só se chegava às outras pelo menu lateral).
Bazares.AdminNav = (() => {
  const ITEMS = [
    ['admin.html', 'pulse', 'Visão geral'],
    ['admin-users.html', 'user', 'Utilizadores'],
    ['admin-products.html', 'box', 'Produtos'],
    ['admin-orders.html', 'cart', 'Encomendas'],
    ['admin-finance.html', 'bars', 'Financeiro'],
    ['admin-wallet.html', 'wallet', 'Carteiras'],
    ['admin-premium.html', 'star', 'Premium'],
    ['admin-denuncias.html', 'flag', 'Denúncias'],
    ['admin-reports.html', 'bars', 'Relatórios'],
    ['admin-logs.html', 'clipboard', 'Auditoria'],
    ['admin-monitoring.html', 'pulse', 'Monitorização'],
    ['admin-broadcast.html', 'megaphone', 'Avisos'],
    ['admin-api.html', 'clipboard', 'API'],
  ];
  function mount(active) {
    const main = document.getElementById('main');
    if (!main || main.querySelector('.adm-nav')) return;
    const nav = document.createElement('nav');
    nav.className = 'adm-nav';
    nav.setAttribute('aria-label', 'Secções de administração');
    nav.innerHTML = ITEMS.map(([page, ic, label]) =>
      `<a href="${page}" class="adm-nav__it${page === active ? ' on' : ''}"${page === active ? ' aria-current="page"' : ''}>${icon(ic, 15, 2)}<span>${label}</span></a>`
    ).join('');
    main.insertBefore(nav, main.firstChild);
    const on = nav.querySelector('.on');
    if (on) nav.scrollLeft = Math.max(0, on.offsetLeft - (nav.clientWidth - on.offsetWidth) / 2);
  }
  return { mount };
})();

async function initPage({ active = '', requireAuth = false, roles = null, guestOnly = false, onReady } = {}) {
  if (['my-orders.html','my-products.html','wallet.html','notifications.html','explorar.html','favorites.html','products.html'].includes(active)) document.documentElement.setAttribute('data-bzband','1');
  // Guarda se esta página exige login — usado se a sessão terminar a meio da utilização (ver 'bazares:unauthorized').
  window.__bzPageAuth = { requireAuth: !!requireAuth };
  // Ciclo de vida desta página: `__ep` identifica a "geração" actual (o router
  // sobe-a sempre que se sai de uma página). Se o utilizador sair ANTES de
  // esta página acabar de arrancar, a continuação assíncrona já não pode
  // construir topbar/menu/aba inferior nem escrever em #view — esses elementos
  // já são os da página nova, e era isto que "partia o body".
  const __ep = window.__bzEpoch || 0;
  const __stale = () => (window.__bzEpoch || 0) !== __ep;
  window.__bzPageReady = false;
  // Bootstrap runs every page load to restore session from cookie
  await Session.bootstrap();
  if (__stale()) return;
  const user = Session.user;
  applyPremiumTheme(user);
  if (user && typeof refreshPushTokenIfGranted === 'function') refreshPushTokenIfGranted().catch(() => {});
  if (user && typeof maybePromptPushPermission === 'function') {
    // Pequeno atraso — deixa a página assentar antes de mostrar o
    // banner, para não competir com o layout a carregar.
    setTimeout(() => maybePromptPushPermission(), 1200);
  }

  // Mesma verificação usada pelo BazaresRouter antes de trocar de página
  // em SPA (ver Bazares.RouteGuard, runtime.js) — um único sítio para
  // esta regra, em vez de duas cópias que podiam divergir com o tempo.
  const guard = Bazares.RouteGuard.check({ requireAuth, roles, guestOnly, user });
  if (!guard.ok) {
    // Tinha sessão mas o servidor não respondeu (sem rede, a acordar, 5xx): NÃO é "não autenticado".
    // Mandar para o login aqui parece um logout; mostra-se o erro com "Tentar outra vez" e a sessão fica intacta.
    if (guard.redirect === 'login.html' && Session._bootNetworkError) {
      const host = document.getElementById('main') || document.body;
      host.innerHTML = errorStateHtml('Sem ligação ao servidor. A sua sessão continua guardada — verifique a internet e tente outra vez.', 'location.reload()');
      return;
    }
    go(guard.redirect, guard.params); return;
  }

  // Em computador (ecrã largo) o menu lateral começa sempre aberto —
  // não faz sentido reservar o espaço dele (como acontecia antes) sem
  // o mostrar, obrigando a clicar no botão de menu só para ele aparecer.
  // Em mobile continua a arrancar fechado, como um menu normal.
  if (window.innerWidth > 900) {
    _sbOpen = true;
    const sb = document.getElementById('sidebar');
    if (sb) sb.classList.add('open');
    document.body.classList.add('sidebar-open');
  }

  // Limpa a bottom-nav e quaisquer overlays presos da página anterior
  // antes de construir esta. A própria página, no onReady, volta a
  // chamar mountBottomNav() se for uma das que a usa — ver comentário
  // em unmountBottomNav()/unmountStaleOverlays().
  unmountBottomNav();
  unmountStaleOverlays();

  buildTopbar(active);
  buildSidebar(active);
  if (window.Bazares?.Breadcrumbs) Bazares.Breadcrumbs.render();
  // O backend comanda: carrega o manifesto uma vez e liga o canal de comandos/eventos.
  // Se o menu vindo do servidor difere do de arranque, reconstrói-o uma única vez.
  if (user && window.Bazares?.Backend) {
    const _hadNav = !!Bazares.Backend.navigation();
    Bazares.Backend.start(user).then(() => {
      if (!_hadNav && Bazares.Backend.navigation()) buildSidebar(active);
    });
  }

  // ── Ripple effect on all .btn clicks + lazy image load ──────────
  // initPage() corre de novo em CADA navegação SPA (é chamado pelo
  // próprio script inline de cada página — ver spa-router.js/
  // runScripts()). Um addEventListener directo em `document` aqui
  // nunca era removido entre navegações, por isso cada troca de
  // página ACUMULAVA mais um listener de ripple e criava mais um
  // IntersectionObserver novo a observar as mesmas imagens — ao fim
  // de algumas navegações o ripple disparava várias vezes por clique
  // e havia vários observers redundantes a fazer o mesmo trabalho.
  // A flag global garante que isto regista uma única vez por sessão
  // de página (documento), não uma vez por chamada a initPage().
  if (!window.__bzGlobalUiBound) {
    window.__bzGlobalUiBound = true;

    // Ronda 72 — closeSidebar() nunca era chamado ao tocar num link
    // dentro do próprio menu, nem ao voltar/avançar (Android back):
    // o menu ficava visualmente aberto por cima da página de destino
    // até o utilizador tocar deliberadamente no véu escuro. Um único
    // listener delegado (nunca duplicado, ao contrário do
    // overlay.addEventListener de antes, que era refeito a cada
    // initPage()) cobre os dois casos: toque no véu fecha o menu, e
    // qualquer navegação SPA (link do menu ou back/forward) fecha-o
    // também, mas só em mobile — em computador o menu é fixo e deve
    // continuar aberto ao navegar.
    document.addEventListener('click', (e) => {
      if (e.target && e.target.id === 'overlay') closeSidebar();
    });
    document.addEventListener('bz:spa-leave', () => {
      if (window.innerWidth <= 900) closeSidebar();
    });

    document.addEventListener('click', (e) => {
      const btn = e.target.closest('.btn');
      if (!btn) return;
      const wave = document.createElement('span');
      wave.className = 'ripple-wave';
      const r = btn.getBoundingClientRect();
      wave.style.left = (e.clientX - r.left) + 'px';
      wave.style.top  = (e.clientY - r.top)  + 'px';
      btn.appendChild(wave);
      wave.addEventListener('animationend', () => wave.remove(), { once: true });
    });

    window.__bzLazyObserver = new IntersectionObserver((entries) => {
      entries.forEach(entry => {
        if (!entry.isIntersecting) return;
        const img = entry.target;
        img.classList.add('img-loading');
        const tmp = new Image();
        tmp.onload  = () => { img.src = tmp.src; img.classList.replace('img-loading','img-loaded'); };
        tmp.onerror = () => img.classList.remove('img-loading');
        tmp.src = img.dataset.src || img.src;
        window.__bzLazyObserver?.unobserve(img);
      });
    }, { rootMargin: '120px' });
  }
  document.querySelectorAll('img[data-src]').forEach(img => window.__bzLazyObserver.observe(img));

  if (user && user.role === 'ADMIN' && /^admin/.test(active || '')) { try { Bazares.AdminNav.mount(active); } catch (_) {} }
  if (onReady) await onReady(user);
  if (__stale()) return; // saiu a meio — não tocar na página que já é outra
  window.__bzPageReady = true;
  syncSubTitle(); setTimeout(syncSubTitle, 350); setTimeout(syncSubTitle, 1200);

  // Puxar para actualizar em todas as páginas (as que têm o seu próprio já o registaram no onReady)
  try { initPullToRefresh(null, { auto: true }); } catch (_) {}

  // Restaura a posição de scroll guardada para este URL exacto (se houver),
  // agora que o conteúdo da página já foi renderizado.
  _restorePageScroll();

  // ── Stagger .anim-item cards that already exist in DOM ─────────
  animateItems(document.getElementById('view') || document.body);

  // ── Scroll reveal for .reveal elements ──────────────────────────
  // Corre DEPOIS do onReady de propósito: a maioria das páginas injecta
  // o HTML da secção dentro do próprio onReady, e um observer registado
  // antes disso nunca encontra os elementos .reveal (ficam sempre a 0
  // opacidade). initReveal() fica exposto para quem injectar conteúdo
  // mais tarde (ex.: cartões que só chegam depois de um fetch).
  initReveal();
}

/**
 * (Re)regista o scroll-reveal para qualquer .reveal ainda não observado
 * dentro de `container`. Chamar depois de injectar HTML novo com secções
 * marcadas `class="reveal"` (ver .reveal em style.css).
 */
function initReveal(container) {
  if (!window._revealObserver) {
    window._revealObserver = new IntersectionObserver((entries) => {
      entries.forEach(e => { if (e.isIntersecting) { e.target.classList.add('in'); window._revealObserver?.unobserve(e.target); } });
    }, { threshold: 0.12, rootMargin: '0px 0px -40px 0px' });
  }
  (container || document).querySelectorAll('.reveal:not(.in)').forEach(el => window._revealObserver.observe(el));
}

// ─── PRODUCT CARD ────────────────────────────────────────────────

/**
 * Stagger-animate .anim-item children inside a container.
 * Call this after injecting new DOM content (product grids, search
 * results, etc.) so each card slides in with a cascade delay.
 */
function animateItems(container) {
  if (!container) return;
  // Progressive enhancement apenas: os .anim-item já ficam visíveis
  // sozinhos via animação CSS (ver style.css). Isto só acrescenta um
  // atraso escalonado para um efeito de cascata quando é chamado a tempo
  // — nunca é exigido para os cartões aparecerem.
  //
  // O atraso é TAMPADO nos primeiros 6 itens: sem isto, uma grelha de
  // 24+ produtos (bazar.html, products.html, explorar) fazia o último
  // cartão só começar a animar mais de 1 segundo depois da página
  // aparecer — é o que dava a sensação de app lenta a abrir páginas
  // com muitos produtos. Agora o atraso máximo é sempre ~240ms, não
  // importa quantos itens existam.
  const items = container.querySelectorAll('.anim-item');
  items.forEach((el, i) => {
    el.style.animationDelay = (Math.min(i, 6) * 40) + 'ms';
  });
}

/**
 * Render N skeleton card placeholders into a container while
 * data is loading — replaces the old spinner-only pattern.
 * Usage: skeletonCards(container, 6)
 */
function skeletonCards(container, n = 6) {
  if (!container) return;
  container.innerHTML = Array.from({ length: n }, () => `
    <div class="skel-card">
      <div class="skel skel-img"></div>
      <div style="padding:10px 0 4px">
        <div class="skel skel-text" style="width:55%"></div>
        <div class="skel skel-title" style="width:80%"></div>
        <div class="skel skel-text" style="width:40%"></div>
      </div>
    </div>`).join('');
}

/**
 * Render N skeleton row placeholders (avatar + duas linhas de texto)
 * para listas horizontais — notificações, conversas, etc.
 * Usage: skeletonRows(container, 5)
 */
function skeletonRows(container, n = 5) {
  if (!container) return;
  container.innerHTML = Array.from({ length: n }, () => `
    <div style="display:flex;gap:12px;align-items:center;padding:12px 4px">
      <div class="skel skel-avatar" style="width:40px;height:40px;flex-shrink:0"></div>
      <div class="u-flex1-min0">
        <div class="skel skel-text" style="width:75%"></div>
        <div class="skel skel-text" style="width:45%;margin-bottom:0"></div>
      </div>
    </div>`).join('');
}

/**
 * Render N skeleton placeholders no formato de cartão de feed/post
 * (avatar+nome, imagem, texto, barra de acções) — para home.html e
 * bazar.html, onde .skel-card (pensado para grelha de produto) não
 * batia certo com o layout de um post.
 */
function skeletonFeedCards(container, n = 2) {
  if (!container) return;
  container.innerHTML = Array.from({ length: n }, () => `
    <div class="skel-post-card">
      <div class="skel-post-hd">
        <div class="skel skel-avatar"></div>
        <div class="skel-lines">
          <div class="skel skel-text" style="width:45%"></div>
          <div class="skel skel-text" style="width:30%;margin-bottom:0"></div>
        </div>
      </div>
      <div class="skel skel-post-img"></div>
      <div class="skel-post-actions">
        <div class="skel"></div><div class="skel"></div><div class="skel"></div>
      </div>
    </div>`).join('');
}

/**
 * Bloco de "falhou ao carregar" com botão de tentar outra vez —
 * diferente do .empty (que é "não há nada") e do toast (acção
 * pontual). `onRetryAttr` é uma string onclick já pronta, ex.
 * "loadProducts(1)".
 */
function errorStateHtml(message, onRetryAttr) {
  // Nunca mostrar texto técnico (ex.: "Cannot read properties of undefined") a quem usa a app.
  const safeMsg = (typeof isTechnicalMessage === 'function' && isTechnicalMessage(message)) ? '' : message;
  return `<div class="error-state" role="alert">
    <div class="error-state-ico">${icon('alertTriangle', 26, 2)}</div>
    <h3>Não foi possível carregar</h3>
    <p>${esc(safeMsg || 'Verifique a sua ligação e tente outra vez.')}</p>
    ${onRetryAttr ? `<button type="button" class="btn btn-soft btn-sm" onclick="${onRetryAttr}">Tentar outra vez</button>` : ''}
  </div>`;
}

/**
 * Liga um par de <input type=range> (min/max) num controlo visual de
 * dois cursores sobre os campos number já existentes (ids passados em
 * `opts.minId`/`maxId`) — não substitui a lógica de filtro já ligada
 * a esses ids, só desenha por cima e mantém os dois sincronizados.
 */
function initRangeSlider(hostId, opts) {
  const host = document.getElementById(hostId);
  if (!host) return;
  const { minId, maxId, floor = 0, ceil = 50000, step = 100, unit = 'MT' } = opts;
  const minInput = document.getElementById(minId), maxInput = document.getElementById(maxId);
  if (!minInput || !maxInput) return;
  host.innerHTML = `
    <div class="range-slider">
      <div class="rs-track"></div><div class="rs-fill" id="${hostId}-fill"></div>
      <input type="range" id="${hostId}-lo" min="${floor}" max="${ceil}" step="${step}" value="${minInput.value || floor}">
      <input type="range" id="${hostId}-hi" min="${floor}" max="${ceil}" step="${step}" value="${maxInput.value || ceil}">
    </div>
    <div class="rs-values"><span id="${hostId}-lo-lbl"></span><span id="${hostId}-hi-lbl"></span></div>`;
  const lo = document.getElementById(`${hostId}-lo`), hi = document.getElementById(`${hostId}-hi`);
  const fill = document.getElementById(`${hostId}-fill`);
  const loLbl = document.getElementById(`${hostId}-lo-lbl`), hiLbl = document.getElementById(`${hostId}-hi-lbl`);
  function paint() {
    let a = Math.min(+lo.value, +hi.value), b = Math.max(+lo.value, +hi.value);
    fill.style.left = `${((a - floor) / (ceil - floor)) * 100}%`;
    fill.style.right = `${100 - ((b - floor) / (ceil - floor)) * 100}%`;
    loLbl.textContent = `${a} ${unit}`;
    hiLbl.textContent = b >= ceil ? `${b}+ ${unit}` : `${b} ${unit}`;
    minInput.value = a > floor ? a : '';
    maxInput.value = b < ceil ? b : '';
  }
  [lo, hi].forEach(el => el.addEventListener('input', paint));
  paint();
}

/**
 * Skeleton no formato do baz-card (cabeçalho + corpo + rodapé) —
 * usado em bazars.html enquanto a lista de lojas carrega.
 */
/**
 * Guarda a posição actual da foto de um cartão de produto mesmo
 * antes de navegar para product.html — usado por playPhotoFlip() lá
 * para "voar" um clone da imagem da posição antiga para a nova
 * (técnica FLIP), dando a sensação de continuidade sem depender da
 * View Transition API nativa (que aqui não funcionaria: a imagem
 * grande de product.html só existe depois de um pedido à API, tarde
 * demais para a "fotografia" que essa API tira do ecrã novo).
 * Falha em silêncio de propósito — na pior hipótese não há animação,
 * nunca deve impedir a navegação em si.
 */
function capturePhotoFlip(cardEl) {
  try {
    const img = cardEl?.querySelector?.('img');
    if (!img || !img.src || !img.classList.contains('loaded')) { window._photoFlip = null; return; }
    const r = img.getBoundingClientRect();
    if (r.width < 10 || r.height < 10) { window._photoFlip = null; return; }
    window._photoFlip = { src: img.src, rect: { top: r.top, left: r.left, width: r.width, height: r.height } };
  } catch (e) { window._photoFlip = null; }
}

function skeletonBazCards(container, n = 6) {
  if (!container) return;
  container.innerHTML = Array.from({ length: n }, () => `
    <div class="baz-card baz-card--compact">
      <div class="skel-baz-head">
        <div class="skel skel-avatar"></div>
        <div class="skel skel-text" style="width:60%;margin-bottom:0"></div>
      </div>
      <div class="skel-baz-body">
        <div class="skel-baz-footer">
          <div class="skel skel-text" style="width:70%"></div>
          <div class="skel skel-text" style="width:45%;margin-bottom:0"></div>
        </div>
      </div>
    </div>`).join('');
}

/**
 * Skeleton no formato do exp-store-card (tira horizontal de lojas)
 * — usado em explorar.html enquanto a tira carrega.
 */
function skeletonExpStoreCards(container, n = 4) {
  if (!container) return;
  container.innerHTML = Array.from({ length: n }, () => `
    <div class="skel-exp-store">
      <div style="display:flex;flex-direction:column;gap:8px">
        <div class="skel skel-avatar"></div>
        <div class="skel skel-text" style="width:70%"></div>
        <div class="skel skel-text" style="width:45%"></div>
        <div class="skel skel-text" style="width:100%;height:34px;margin-bottom:0;border-radius:12px"></div>
      </div>
    </div>`).join('');
}

/**
 * Render N skeleton row placeholders inside a table body.
 */
function skeletonTable(tbody, cols = 5, n = 5) {
  if (!tbody) return;
  tbody.innerHTML = Array.from({ length: n }, () =>
    `<tr>${Array.from({ length: cols }, (_, i) =>
      `<td><div class="skel skel-text" style="width:${[70,90,55,45,60][i] || 70}%"></div></td>`
    ).join('')}</tr>`
  ).join('');
}


/* ─── Cartão de loja (Explorar + Home) — componente único ─────────── */
// Morada curta para cartões: só os 2 primeiros nomes de lugar
// ("Malanga, Distrito Municipal de Nlhamankulu, Cidade de Maputo, …" → "Malanga, Maputo").
function shortLocation(loc){
  const parts = String(loc || '').split(',').map(x => x.trim()).filter(Boolean)
    .filter(x => !/^(distrito|zona|bairro|quarteir)/i.test(x) && !/^[\d\s\-\/]+$/.test(x) && !/^mo[çc]ambique$/i.test(x))
    .map(x => x.replace(/^(cidade|prov[ií]ncia|munic[ií]pio)\s+d[eao]\s+/i, ''));
  const out = [];
  parts.forEach(x => { if (!out.some(o => o.toLowerCase() === x.toLowerCase())) out.push(x); });
  return out.slice(0, 2).join(', ') || String(loc || '');
}
// Cartão de loja (lista de lojas + pesquisa) — componente único.
// Ordem: nome → selo (Premium / Verificado) → avaliação → n.º de produtos.
function bazCardHtml(b) {
  const premium = !!b.seller?.isPremium;
  const verified = !!(b.verified || b.seller?.verifiedSeller);
  const rc = b.seller?.ratingCount || 0;
  const star = '<svg class="ico-inline" width="10" height="10" viewBox="0 0 24 24" fill="currentColor" stroke="none"><path d="M12 2.5l2.9 6.6 7.1.7-5.4 4.7 1.6 7-6.2-3.7-6.2 3.7 1.6-7-5.4-4.7 7.1-.7z"/></svg>';
  return `<div class="baz-card baz-card--compact card-hover anim-item${premium ? ' baz-card--premium' : ''}" onclick="go('bazar.html',{id:'${escJsAttr(b.slug || b.id)}'})">
    <div class="baz-head${premium ? ' baz-head--premium' : ''}">
      ${storeAvatar(b.name, 34, bazarLogo(b), verified, bazarOwner(b))}
      <div class="baz-head-t">
        <div class="baz-name">${esc(b.name)}</div>
        ${premium ? `<span class="baz-seal baz-seal--premium">${star} Premium</span>` : verified ? '<span class="baz-seal">Verificado</span>' : ''}
      </div>
    </div>
    <div class="baz-body">
      <div class="baz-footer">
        <div class="baz-rate">${stars(b.seller?.rating || 0)} <span>${rc ? Number(b.seller.rating).toFixed(1) + ' (' + rc + ')' : 'Sem avaliações'}</span></div>
        <span class="baz-count">${plural(b._count?.products ?? 0, 'produto')}</span>
      </div>
    </div>
  </div>`;
}
function expStoreCardHtml(b){
  const verified = !!(b.seller?.verifiedSeller || b.verified);
  const rating = b.seller?.rating || 0;
  const ratingCount = b.seller?.ratingCount || 0;
  return `
      <div class="exp-store-card" onclick="go('bazar.html',{id:'${escJsAttr(b.slug||b.id)}'})">
        <div class="exp-store-top">
          ${storeAvatar(b.name,42,bazarLogo(b),verified,bazarOwner(b))}
          <div class="exp-store-t">
            <div class="exp-store-name">${esc(b.name)}</div>
            <div class="exp-store-cat">${esc(b.category||'Loja')}</div>
          </div>
        </div>
        <div class="exp-store-rating">${stars(rating)}<span>${ratingCount ? rating.toFixed(1)+' ('+ratingCount+')' : 'Sem avaliações'}</span></div>
        ${b.location ? `<div class="exp-store-loc"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"/><circle cx="12" cy="10" r="3"/></svg><span>${esc(shortLocation(b.location))}</span></div>` : '<div class="exp-store-loc exp-store-loc--empty" aria-hidden="true"></div>'}
        <div class="exp-store-follow" onclick="event.stopPropagation()">${feedFollowBtnHtml(b.id, !!b.isFollowing)}</div>
      </div>`;
}

// Cartão de produto — UM só construtor (grelha e faixa horizontal). Ordem do texto:
// loja → nome → avaliação → local · tempo → preço + stock.
function _productCardHtml(p, compact) {
  const imgUrl = cldImg(p.images?.[0]?.url || '', compact ? 400 : 500);
  const verified = !!(p.bazar?.seller?.verifiedSeller || p.bazar?.verified);
  const premiumSeller = !!(p.bazar?.seller?.isPremium);
  const oldPrice = p.originalPrice || p.oldPrice || p.comparePrice || 0;
  const hasDiscount = oldPrice > p.price;
  const discountPct = hasDiscount ? Math.round((1 - p.price / oldPrice) * 100) : 0;
  const canBuy = bzCanBuy(Session.user);
  const pin = '<svg class="ico-inline" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"/><circle cx="12" cy="10" r="3"/></svg>';
  const heart = (on) => on
    ? '<svg class="ico-inline" viewBox="0 0 24 24" fill="currentColor" stroke="none"><path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"/></svg>'
    : '<svg class="ico-inline" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"/></svg>';
  const loc = p.location ? shortLocation(p.location) : '';
  const ago = p.createdAt ? timeAgo(p.createdAt) : '';
  return `
    <div class="p-card${compact ? ' pc-compact' : ''} anim-item${premiumSeller ? ' p-card--premium' : ''}${p.featured ? ' p-card--featured' : ''}" id="pcard-${p.id}" onclick="capturePhotoFlip(this);go('product.html',{id:'${escJsAttr(p.slug || p.id)}'})">
      <div class="p-img">
        ${(hasDiscount || p.featured || premiumSeller) ? `<div class="p-badges">
          ${hasDiscount ? `<span class="p-badge p-badge-disc">-${discountPct}%</span>` : ''}
          ${p.featured ? `<span class="p-badge p-badge-feat"><svg class="ico-inline" viewBox="0 0 24 24" fill="currentColor" stroke="none"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg> Destaque</span>` : ''}
          ${premiumSeller ? `<span class="p-badge p-badge-premium"><svg class="ico-inline" viewBox="0 0 24 24" fill="currentColor" stroke="none"><path d="M12 2.5l2.9 6.6 7.1.7-5.4 4.7 1.6 7-6.2-3.7-6.2 3.7 1.6-7-5.4-4.7 7.1-.7z"/></svg> Produto Premium</span>` : ''}
        </div>` : ''}
        ${imgUrl ? `<img decoding="async" src="${esc(imgUrl)}" alt="${esc(p.name)}" loading="lazy" onload="this.classList.add('loaded');this.closest('.p-img').classList.add('loaded')" onerror="imgFallback(this)">` : `<span class="p-nophoto"><svg class="ico-inline" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"/><circle cx="12" cy="13" r="4"/></svg> Sem foto</span>`}
        ${canBuy ? `<button class="p-fav" aria-label="Guardar nos favoritos" onclick="event.stopPropagation();toggleFavorite('${p.id}',this)">${heart(!!p.isFavorite)}</button>` : ''}
        <button class="p-more" style="top:${canBuy ? '48px' : '10px'}" onclick="event.stopPropagation();openProductMoreMenu('${p.id}','${p.sellerId || ''}','${escJsAttr(p.slug || '')}','${escJsAttr((p.bazar && p.bazar.id) || p.bazarId || '')}')" aria-label="Mais opções">${icon('more', 16, 2)}</button>
      </div>
      <div class="p-body">
        <div class="p-store">${storeAvatar(p.bazar?.name, 16, bazarLogo(p.bazar), false, bazarOwner(p.bazar, {...(p.seller || {}), id: (p.seller && p.seller.id) || p.sellerId}))}<span class="p-store-name"><span class="p-store-t">${esc(p.bazar?.name || '')}</span>${verified ? `<span class="p-verified" title="Loja verificada"><svg class="ico-inline" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg></span>` : ''}</span></div>
        <div class="p-name">${esc(p.name)}</div>
        ${p.ratingCount ? `<div class="p-rate">${stars(p.rating)} <b>${Number(p.rating || 0).toFixed(1)}</b> <span class="p-rate-n">(${p.ratingCount})</span></div>` : '<div class="p-rate p-rate--none">Sem avaliações</div>'}
        ${(loc || ago) ? `<div class="p-loc${loc ? '' : ' p-loc--ago'}">${loc ? `${pin}<span class="p-loc-t">${esc(loc)}</span>` : ''}${ago ? `<span class="p-ago">${ago}</span>` : ''}</div>` : '<div class="p-loc p-loc--empty" aria-hidden="true"></div>'}
        <div class="p-price-row">
          <div class="p-price-col">${hasDiscount ? `<span class="p-price-old">${fmtMT(oldPrice)}</span>` : ''}<span class="p-price">${fmtMT(p.price)}</span></div>
          <span class="p-stock-wrap">${stockLabelHtml(p.stock)}</span>
        </div>
      </div>
    </div>`;
}
function productCard(p) { return _productCardHtml(p, false); }

// ─── "Produtos para ti" (Home) — mesmo cartão de productCard(), 100%
// igual, só redimensionado para caber na faixa horizontal (ver CSS
// `.reco-strip .pc-compact`). ──────
function productCardCompact(p) { return _productCardHtml(p, true); }

async function reactProductCard(productId, value, event){
  if(event) event.stopPropagation();
  if(!Session.isLoggedIn()){ go('login.html'); return; }
  try{
    const r = await api.post(`/feed/PRODUCT/${productId}/react`, { value });
    const { likeCount, myReaction } = r?.data || {};
    if(event?.currentTarget){
      const el = event.currentTarget;
      el.classList.toggle('active', myReaction===1);
      el.querySelector('svg')?.setAttribute('fill', myReaction===1?'currentColor':'none');
      const countNode = [...el.childNodes].find(n=>n.nodeType===3);
      if(countNode) countNode.textContent = likeCount||'';
    }
  }catch(e){ toast(apiErrorMessage(e),'err'); }
}

// ─── MEDALHAS (Bronze/Prata/Ouro) ───────────────────────────────────
// Espelha getBadgeTier() do backend (src/utils/helpers.js), usado como
// fallback caso a resposta da API ainda não traga o campo `badge`.
function badgeInfo(monthlySales = 0) {
  if (monthlySales > 50) return { tier: 'OURO', label: 'Ouro', icon: '<svg class="ico-inline" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="8" r="7"/><polyline points="8.21 13.89 7 23 12 20 17 23 15.79 13.88"/></svg>' };
  if (monthlySales >= 30) return { tier: 'PRATA', label: 'Prata', icon: '<svg class="ico-inline" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="8" r="7"/><polyline points="8.21 13.89 7 23 12 20 17 23 15.79 13.88"/></svg>' };
  return { tier: 'BRONZE', label: 'Bronze', icon: '<svg class="ico-inline" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="8" r="7"/><polyline points="8.21 13.89 7 23 12 20 17 23 15.79 13.88"/></svg>' };
}
function badgeChip(badge) {
  if (!badge) return '';
  return `<span class="medal-chip medal-${badge.tier.toLowerCase()}">${badge.icon} ${esc(badge.label)}</span>`;
}

// ─── POLEGAR PARA CIMA/BAIXO ─────────────────────────────────────────
// Widget de recomendação rápida do vendedor, independente das estrelas.
function renderThumbs(sellerId, thumbsUp = 0, thumbsDown = 0, myVote = null) {
  if (!sellerId) return '';
  return `
    <div class="thumb-btns" id="thumbs-${sellerId}">
      <button class="thumb-btn${myVote === 'up' ? ' on-up' : ''}" aria-label="Recomendar loja" onclick="sendThumb('${sellerId}','up')"><svg class="ico-inline" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 9V5a3 3 0 0 0-3-3l-4 9v11h11.28a2 2 0 0 0 2-1.7l1.38-9a2 2 0 0 0-2-2.3z"/><path d="M7 22H4a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2h3"/></svg> <span class="tu">${thumbsUp}</span></button>
      <button class="thumb-btn${myVote === 'down' ? ' on-down' : ''}" aria-label="Não recomendar loja" onclick="sendThumb('${sellerId}','down')"><svg class="ico-inline" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M10 15v4a3 3 0 0 0 3 3l4-9V2H5.72a2 2 0 0 0-2 1.7l-1.38 9a2 2 0 0 0 2 2.3z"/><path d="M17 2h3a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2h-3"/></svg> <span class="td">${thumbsDown}</span></button>
    </div>`;
}
async function sendThumb(sellerId, thumb) {
  if (!Session.isLoggedIn()) { go('login.html'); return; }
  if (Session.user?.id === sellerId) { toast('Não pode votar na sua própria loja.', 'warn'); return; }
  try {
    const res = await api.post(`/users/${sellerId}/thumb`, { thumb });
    const wrap = document.getElementById(`thumbs-${sellerId}`);
    if (wrap && res?.data) {
      wrap.querySelector('.tu').textContent = res.data.thumbsUp ?? 0;
      wrap.querySelector('.td').textContent = res.data.thumbsDown ?? 0;
      wrap.querySelectorAll('.thumb-btn').forEach(b => b.classList.remove('on-up', 'on-down'));
      wrap.querySelector(thumb === 'up' ? '.thumb-btn:first-child' : '.thumb-btn:last-child').classList.add(thumb === 'up' ? 'on-up' : 'on-down');
    }
    toast(thumb === 'up' ? 'Obrigado pelo feedback. <svg class="ico-inline" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 9V5a3 3 0 0 0-3-3l-4 9v11h11.28a2 2 0 0 0 2-1.7l1.38-9a2 2 0 0 0-2-2.3z"/><path d="M7 22H4a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2h3"/></svg>' : 'Feedback registado.', 'info');
  } catch (e) { toast(apiErrorMessage(e), 'err'); }
}

async function toggleFavorite(productId, btn) {
  if (!Session.isLoggedIn()) { go('login.html'); return; }
  const heartPath = '<path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"/>';
  const iconHtml = (fav) => fav
    ? `<svg class="ico-inline" viewBox="0 0 24 24" fill="currentColor" stroke="none">${heartPath}</svg>`
    : `<svg class="ico-inline" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${heartPath}</svg>`;
  const wasFav = btn?.querySelector('svg')?.getAttribute('fill') === 'currentColor';

  // Aplica já — sem esperar pela rede.
  if (btn) {
    btn.innerHTML = iconHtml(!wasFav);
    const svg = btn.querySelector('svg');
    if (svg) { svg.classList.remove('icon-pop'); void svg.offsetWidth; svg.classList.add('icon-pop'); }
  }
  BazaresWeb.hapticLight();
  if (window.BzSfx) BzSfx.play(wasFav ? 'tap' : 'like');

  try {
    const res = await api.post(`/products/${productId}/favorite`);
    const isFav = res?.data?.isFavorite;
    if (btn && isFav !== !wasFav) btn.innerHTML = iconHtml(isFav); // reconcilia se o servidor discordar
    toast(isFav ? 'Adicionado aos favoritos. <svg class="ico-inline" viewBox="0 0 24 24" fill="currentColor" stroke="none"><path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"/></svg>' : 'Removido dos favoritos.', isFav ? 'ok' : 'info');
  } catch (e) {
    if (e?.networkError && window.ActionQueue) {
      // Sem rede — mantém o coração já preenchido/vazio no ecrã (não
      // reverte) e fica em fila para reenviar sozinho quando a
      // ligação voltar, tal como acontece com as reacções do feed.
      ActionQueue.enqueue(`favorite:${productId}`, 'favorite', { productId, targetFav: !wasFav }, 'favorito');
      toast('Sem ligação — vai ficar guardado assim que a internet voltar.', 'warn', 4000);
      return;
    }
    if (btn) btn.innerHTML = iconHtml(wasFav); // repõe o estado anterior
    toast(apiErrorMessage(e), 'err');
  }
}

// ─── Menu "..." (pontinhos horizontais) do cartão de produto — fica por
// baixo do coração de favoritos (ou no lugar dele, se não for BUYER).
// Mesmo trio de opções do menu do feed (ver openFeedMoreMenu): ocultar
// o cartão, copiar ligação, denunciar — reaproveitando openQuickReportModal.
function openProductMoreMenu(productId, sellerId, slug, bazarId){
  const link = buildShareUrl('product.html',{id: slug || productId});
  openModal(`<div class="modal-hd"><h3>Mais opções</h3><button class="modal-x" onclick="closeModal()">${icon('close',18,2)}</button></div>
    <div class="u-flex-col-g9">
      <button class="btn btn-ghost btn-block" onclick="closeModal();bzProductNotInterested('${productId}')">${icon('eyeOff',17,1.8)} Não tenho interesse</button>
      ${bazarId?`<button class="btn btn-ghost btn-block" onclick="closeModal();bzMuteFromProduct('${bazarId}','','${productId}')">${icon('bellOff',17,1.8)} Silenciar esta loja</button>`:''}
      <button class="btn btn-ghost btn-block" onclick="copyToClipboard('${link}');closeModal()">${icon('link',17,1.8)} Copiar ligação</button>
      ${sellerId?`<button class="btn btn-ghost btn-block" style="color:var(--r-600)" onclick="closeModal();confirmBlockUser('${sellerId}')">${icon('slash',17,1.8)} Bloquear utilizador</button>`:''}
      <button class="btn btn-danger btn-block" onclick="closeModal();openQuickReportModal('PRODUCT','${productId}')">${icon('flag',17,1.8)} Denunciar produto</button>
    </div>`);
}

// ─── Ícone de guardar (bookmark) na barra de reações do feed — mesmo
// endpoint de favoritos de produto, só muda o botão-alvo (data-fav-btn
// em vez de .p-fav, para não colidir com o botão do cartão de produto). ──

// Guardar publicações/reels (POST /feed/:tipo/:id/save é um toggle). Optimista, como toggleFeedFavorite.
async function toggleFeedSave(targetType, targetId, btn) {
  if (!Session.isLoggedIn()) { go('login.html'); return; }
  const svg = btn?.querySelector('svg');
  const was = svg?.getAttribute('fill') === 'currentColor';
  const apply = (v) => { if (!btn) return; btn.classList.toggle('saved', v); if (svg) svg.setAttribute('fill', v ? 'currentColor' : 'none'); };
  apply(!was);
  try { BazaresWeb.hapticLight(); } catch (e) {}
  try {
    const res = await api.post(`/feed/${targetType}/${targetId}/save`, {});
    const d = res?.data || {};
    const now = d.saved ?? d.isSaved ?? d.isFavorite;
    if (typeof now === 'boolean' && now !== !was) apply(now);
    else if (!was) toast('Guardado. Vê em Favoritos › Publicações.', 'ok');
    if (window.BzSfx) BzSfx.play(was ? 'tap' : 'like');
  } catch (e) {
    apply(was);
    toast(apiErrorMessage(e), 'err');
  }
}
async function toggleFeedFavorite(productId, btn) {
  if (!Session.isLoggedIn()) { go('login.html'); return; }
  const svg = btn?.querySelector('svg');
  const wasFav = svg?.getAttribute('fill') === 'currentColor';
  const apply = (fav) => {
    if (!btn) return;
    btn.classList.toggle('saved', fav);
    if (svg) svg.setAttribute('fill', fav ? 'currentColor' : 'none');
  };

  apply(!wasFav); // aplica já — sem esperar pela rede
  BazaresWeb.hapticLight();

  try {
    const res = await api.post(`/products/${productId}/favorite`);
    const isFav = res?.data?.isFavorite;
    if (isFav !== !wasFav) apply(isFav); // reconcilia se o servidor discordar
  } catch (e) {
    if (e?.networkError && window.ActionQueue) {
      ActionQueue.enqueue(`favorite:${productId}`, 'favorite', { productId }, 'favorito');
      toast('Sem ligação — vai ficar guardado assim que a internet voltar.', 'warn', 4000);
      return;
    }
    apply(wasFav); // repõe o estado anterior
    toast(apiErrorMessage(e), 'err');
  }
}

// ─── CAT STRIP ───────────────────────────────────────────────────
function renderCatStrip(container, activeCat, onSelect) {
  const el = typeof container === 'string' ? document.getElementById(container) : container;
  if (!el) return;
  // NOTA: usamos sempre _catPick (função global fixa) — nunca embutir o
  // código-fonte de uma função dentro de um atributo onclick="...". Isso
  // já causou um bug visível: JSON.stringify(fn.toString()) produz aspas
  // duplas que fecham o atributo demasiado cedo e o resto do código
  // aparece como texto solto na página.
  el.innerHTML = `
    <div class="cat-chip${!activeCat ? ' on' : ''}" onclick="_catPick(this,'')">
      <div class="ci"><svg class="ico-inline" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 2 3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4z"/><line x1="3" y1="6" x2="21" y2="6"/><path d="M16 10a4 4 0 0 1-8 0"/></svg></div><div class="cl">Tudo</div>
    </div>
    ${CATS.map(c => `<div class="cat-chip${activeCat === c.l ? ' on' : ''}" onclick="_catPick(this,'${escJsAttr(c.l)}')">
      <div class="ci" style="color:${c.color||'inherit'}">${c.ico}</div><div class="cl">${c.l.slice(0, 10)}</div>
    </div>`).join('')}`;
  el._onSelect = onSelect;
}
window._catPick = function(el, cat) {
  document.querySelectorAll('.cat-chip').forEach(c => c.classList.remove('on'));
  el.classList.add('on');
  const strip = el.closest('.cat-strip');
  if (strip?._onSelect) strip._onSelect(cat);
};

// ─── STAR PICKER ─────────────────────────────────────────────────
function starPicker(containerId) {
  const el = document.getElementById(containerId);
  if (!el) return 0;
  let val = 0;
  el.innerHTML = [1,2,3,4,5].map(i => `<span data-v="${i}" onclick="_starSet('${containerId}',${i})" style="font-size:26px;cursor:pointer;color:var(--brd2)"><svg class="ico-inline" viewBox="0 0 24 24" fill="currentColor" stroke="none"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg></span>`).join('');
  el._getValue = () => val;
  window._starSet = function(id, v) {
    val = v;
    document.querySelectorAll(`#${id} span`).forEach(s => {
      s.style.color = parseInt(s.dataset.v) <= v ? '#D97706' : 'var(--brd2)';
    });
  };
  return { getValue: () => val };
}

// ─── PAGINATION ──────────────────────────────────────────────────
function renderPagination(container, meta, onPage) {
  const el = typeof container === 'string' ? document.getElementById(container) : container;
  if (!el || !meta || meta.pages <= 1) { if (el) el.innerHTML = ''; return; }
  // NOTA: mesmo cuidado que em renderCatStrip — nunca serializar o código
  // da função no onclick (qualquer aspas dupla dentro dela quebra o atributo
  // e o resto do código aparece como texto na página). Guardamos a função
  // no próprio elemento e usamos um handler global fixo (_pagePick).
  el._onPage = onPage;
  const btns = [];
  for (let p = 1; p <= meta.pages; p++) {
    btns.push(`<button class="btn btn-xs${p === meta.page ? ' btn-primary' : ' btn-ghost'}" onclick="_pagePick(this,${p})">${p}</button>`);
  }
  el.innerHTML = `<div style="display:flex;gap:6px;justify-content:center;margin-top:18px">${btns.join('')}</div>`;
}
window._pagePick = function(el, p) {
  let node = el;
  while (node && !node._onPage) node = node.parentElement;
  if (node && node._onPage) node._onPage(p);
};

// ══════════════════════════════════════════════════════════════════
// MÓDULO SOCIAL PARTILHADO — reações, comentários e histórias.
// Usado por home.html (feed), explorar.html e reels.html, para que
// gostos/comentários/partilhas e o visualizador de histórias sejam
// exactamente os mesmos em qualquer sítio da app onde apareçam.
// ══════════════════════════════════════════════════════════════════

// ─── Reações (like único, ao estilo Instagram — sem "dislike") ─────
// ─── Carrossel de imagens (várias fotos por publicação) — partilhado
// entre a Home e Meus Posts ──────────────────────────────────────
// PERF — salto de layout no feed: o cartão nascia a 4/5 e, quando a foto carregava,
// adaptFeedImgRatio mudava a proporção (1:1, 1.91…) — a altura do cartão saltava e tudo o que vinha
// a seguir deslizava durante o scroll ("o telemóvel a bugar"). Agora a proporção medida fica
// guardada por foto (localStorage) e é aplicada logo na renderização seguinte, sem salto.
const _fcRatio = (() => { try { return JSON.parse(localStorage.getItem('bz_fc_ratio') || '{}') || {}; } catch (_) { return {}; } })();
let _fcRatioT = 0;
function fcRatioStyle(url) {
  const r = _fcRatio[url];
  return r ? ` style="aspect-ratio:${r}"` : '';
}
function _fcRatioSave(url, r) {
  if (!url || _fcRatio[url] === r) return;
  _fcRatio[url] = r;
  const keys = Object.keys(_fcRatio);
  if (keys.length > 500) keys.slice(0, keys.length - 400).forEach((k) => { delete _fcRatio[k]; });
  clearTimeout(_fcRatioT);
  _fcRatioT = setTimeout(() => { try { localStorage.setItem('bz_fc_ratio', JSON.stringify(_fcRatio)); } catch (_) {} }, 800);
}
function imgFrameHtml(url, clickHandler, single, lazy){
  return `<div class="fc-img-frame"${single ? fcRatioStyle(url) : ''}>
    <div class="fc-img-bg" style="background-image:url('${esc(cldImg(url, 120))}')"></div>
    <img decoding="async" ${lazy ? 'data-lazy-src' : 'src'}="${esc(cldImg(url, bzFeedImgW))}" alt="" loading="lazy" class="fc-img-fg" data-rurl="${esc(url)}" onload="adaptFeedImgRatio(this)" onclick="${clickHandler}">
  </div>`;
}
// Ronda 72 — cada imagem do feed passa a ter a proporção que a foto
// realmente tem (em vez de um "tamanho universal" 1/1.4 para todas):
// mede a foto assim que carrega e ajusta a altura do cartão a ela,
// com limites (0.8–1.91, os mesmos do Instagram) para nunca deixar um
// cartão ridiculamente alto/baixo estragar o scroll do feed. Só se
// aplica a fotos únicas (não a carrosséis de várias fotos, que
// precisam de manter todas o mesmo enquadramento para o swipe fazer
// sentido) e só dentro do feed misto — outros usos de .fc-img-frame
// (ex. produto) ficam como estavam.
function adaptFeedImgRatio(img){
  try{
    const frame = img.closest('.fc-img-frame');
    if(!frame || frame.closest('.fc-carousel-track')) return; // carrossel mantém proporção fixa
    if(!frame.closest('.feed-card')) return;
    const w = img.naturalWidth, h = img.naturalHeight;
    if(!w || !h) return;
    const ratio = Math.round(Math.max(0.8, Math.min(1.91, w / h)) * 1000) / 1000;
    _fcRatioSave(img.dataset.rurl, ratio);
    if (frame.style.aspectRatio && Math.abs(parseFloat(frame.style.aspectRatio) - ratio) < 0.004) return; // já está certo: sem reflow
    frame.style.aspectRatio = ratio;
  }catch(e){}
}
// galleryImages, se indicado, faz cada foto abrir a galeria em ecrã
// inteiro (com setas + download) já na foto certa que está a ser vista
// no carrossel — antes disto, tocar em qualquer foto abria sempre a
// primeira, mesmo estando a ver a 2ª ou 3ª.
// ─── FUNDOS DE POST/HISTÓRIA DE TEXTO (estilo Facebook) ───────────
// 8 fundos fixos (gradientes, sem imagem) para posts/histórias só de
// texto. `id` é o que se guarda em `backgroundId` no Post/Story —
// nunca mudar a ordem/remover um id já usado, só acrescentar no fim,
// para não invalidar posts antigos já publicados com um id existente.
const POST_BACKGROUNDS = [
  { id: 1, css: 'linear-gradient(135deg,#16A34A,#0D7A38)', colors: ['#16A34A','#0D7A38'], light: true },
  { id: 2, css: 'linear-gradient(135deg,#D4A017,#B8860B)', colors: ['#D4A017','#B8860B'], light: true },
  { id: 3, css: 'linear-gradient(135deg,#0B8F6A,#065F46)', colors: ['#0B8F6A','#065F46'], light: true },
  { id: 4, css: 'linear-gradient(135deg,#1E3A8A,#1E40AF)', colors: ['#1E3A8A','#1E40AF'], light: true },
  { id: 5, css: 'linear-gradient(135deg,#701A75,#581C87)', colors: ['#701A75','#581C87'], light: true },
  { id: 6, css: 'linear-gradient(135deg,#0F766E,#134E4A)', colors: ['#0F766E','#134E4A'], light: true },
  { id: 7, css: 'linear-gradient(135deg,#BE123C,#881337)', colors: ['#BE123C','#881337'], light: true },
  { id: 8, css: 'linear-gradient(135deg,#334155,#0F172A)', colors: ['#334155','#0F172A'], light: true }
];
const postBgById = (id) => POST_BACKGROUNDS.find(b => b.id === Number(id)) || POST_BACKGROUNDS[0];

// Cartão de texto puro (post ou história), a ocupar o espaço que a
// imagem/carrossel ocuparia. `minHeight` deixa a história (fullscreen)
// e o post no feed (mais baixo) usarem o mesmo helper.
function postBgCardHtml(backgroundId, text, minHeight = 220) {
  const bg = postBgById(backgroundId);
  const safeText = esc(text || '');
  return `<div class="post-bg-card" style="background:${bg.css};min-height:${minHeight}px;display:flex;align-items:center;justify-content:center;padding:28px 22px;text-align:center">
    <p style="color:#fff;font-family:var(--f-strong);font-weight:700;font-size:clamp(18px,5vw,26px);line-height:1.35;white-space:pre-wrap;margin:0;text-shadow:0 1px 3px rgba(0,0,0,.25)">${safeText}</p>
  </div>`;
}

// Selector de fundo usado nos formulários de composição (anuncio.html,
// historia.html) — grelha de 8 swatches, marca o seleccionado com anel.
function postBgPickerHtml(selectedId, onPick = 'onPickPostBg') {
  return `<div class="post-bg-picker" style="display:flex;gap:8px;flex-wrap:wrap;padding:6px 0">
    ${POST_BACKGROUNDS.map(b => `
      <button type="button" class="post-bg-swatch${Number(selectedId)===b.id?' is-selected':''}" data-bg-id="${b.id}"
        onclick="${onPick}(${b.id})"
        style="width:34px;height:34px;border-radius:10px;background:${b.css};border:2px solid ${Number(selectedId)===b.id?'var(--a-500)':'transparent'};box-shadow:${Number(selectedId)===b.id?'0 0 0 2px #fff inset':'none'};cursor:pointer;padding:0"
        aria-label="Fundo ${b.id}"></button>`).join('')}
  </div>`;
}

// ─── Sondagens dentro de um Post (Ronda 72 — redesign) ─────────────
// Esquema inspirado nas sondagens do YouTube (resultados só aparecem
// depois de votares ou quando a sondagem já terminou), mas com
// identidade visual própria: opções em pílula arredondada (em vez dos
// rectângulos genéricos de antes), sem resultados nenhuns à vista
// enquanto não votas — só o texto da opção, limpo — e, depois de
// votar, a pílula preenche-se com a % em verde/dourado (a tua opção
// fica marcada com ✓ + contorno dourado, como um "bilhete" validado).
// Tocar outra vez na tua opção desfaz o voto (mesma interacção do
// resto do app), excepto se a sondagem já tiver escolha múltipla.
function pollHtml(poll, cardId){
  if(!poll) return '';
  const closed = poll.isExpired;
  const voted = poll.myOptionIds.length > 0;
  const reveal = voted || closed; // só mostra barras/percentagens depois de votar (ou já terminada)
  return `<div class="poll-card2" id="${cardId}-poll">
    ${poll.question ? `<div class="poll2-q">${icon('bars',15,2.4)}<span>${esc(poll.question)}</span></div>` : ''}
    <div class="poll2-options">
      ${poll.options.map(o=>{
        const mine = poll.myOptionIds.includes(o.id);
        const canTap = !closed;
        return `<button type="button" class="poll2-opt${mine?' is-mine':''}${reveal?' is-reveal':''}" ${canTap?'':'disabled'} onclick="votePoll('${poll.id}','${o.id}','${cardId}')">
          ${reveal?`<span class="poll2-fill" style="width:${o.pct}%"></span>`:''}
          <span class="poll2-opt-row">
            <span class="poll2-opt-text">${mine?`<span class="poll2-check">${icon('check',11,3.2)}</span>`:''}${esc(o.text)}</span>
            ${reveal?`<span class="poll2-pct">${o.pct}%</span>`:''}
          </span>
        </button>`;
      }).join('')}
    </div>
    <div class="poll2-meta">
      <span>${poll.totalVotes} voto${poll.totalVotes===1?'':'s'}${poll.allowMultiple?' · escolha múltipla':''}</span>
      <span>${closed?'Sondagem terminada':(poll.expiresAt?`Termina ${new Date(poll.expiresAt).toLocaleDateString('pt-PT')}`:'Vota para ver o resultado')}</span>
    </div>
  </div>`;
}
async function votePoll(pollId, optionId, cardId){
  if(!Session.isLoggedIn()){ go('login.html'); return; }
  const box = document.getElementById(`${cardId}-poll`);
  try{
    const r = await api.post(`/polls/${pollId}/vote`, { optionId });
    const poll = r?.data?.poll;
    if(poll && box) box.outerHTML = pollHtml(poll, cardId);
  }catch(e){ toast(apiErrorMessage(e),'err'); }
}

// Barra "preço + Comprar" do produto associado a uma publicação, colocada
// EM BAIXO da media (logo abaixo da foto/vídeo e acima das reacções) — não no
// topo junto à legenda. Usada pelos Reels e posts sem foto (home, perfil pessoal).
function buyBarUnderHtml(prod) {
  if (!prod) return '';
  const go_ = `event.stopPropagation();go('product.html',{id:'${escJsAttr(prod.slug || prod.id)}'})`;
  return `<div class="fc-buy-bar fc-buy-bar--under" onclick="event.stopPropagation()">
    <div class="fcb-info">${prod.name ? `<span class="fcb-name">${esc(prod.name)}</span>` : ''}<span class="fc-buy-price">${fmtMT(prod.price)}</span></div>
    <button type="button" class="fc-buy-btn" onclick="${go_}">${icon('cart', 18, 2.4)}<span>Comprar</span></button>
  </div>`;
}
function carouselHtml(images, clickHandler, galleryImages, postCardId) {
  if (!images.length) return '';
  const galleryJson = galleryImages ? esc(JSON.stringify(galleryImages)) : null;
  const single = images.length === 1;
  const frame = (u, i) => galleryJson
    ? `<div class="fc-img-frame"${single ? fcRatioStyle(u) : ''}>
        <div class="fc-img-bg" style="background-image:url('${esc(cldImg(u, 120))}')"></div>
        <img decoding="async" ${(!single && i > 0) ? 'data-lazy-src' : 'src'}="${esc(cldImg(u, bzFeedImgW))}" alt="" loading="lazy" class="fc-img-fg" data-rurl="${esc(u)}" data-lb-images='${galleryJson}' onload="adaptFeedImgRatio(this)" onclick="${postCardId ? `openFeedPostViewer('${postCardId}',${i})` : `openImageLightboxAt(this,${i})`}">
      </div>`
    : imgFrameHtml(u, clickHandler, single, !single && i > 0);
  // Galeria do feed no mesmo formato da página de produto: foto grande
  // com cantos redondos (margem lateral igual ao cabeçalho do cartão) e,
  // quando há várias fotos, a fila de miniaturas por baixo — a miniatura
  // da foto visível fica com o contorno verde. Deslizar a foto grande
  // continua a funcionar e acompanha as miniaturas (onCarouselScroll).
  if (images.length === 1) {
    return `<div class="fc-gal-main">${frame(images[0], 0)}</div>`;
  }
  return `
    <div class="fc-gal-main">
      <div class="fc-carousel-track">
        ${images.map(frame).join('')}
      </div>
    </div>
    <div class="fc-gal-thumbs">${images.map((u, i) => `<button type="button" class="fc-gal-thumb${i === 0 ? ' on' : ''}" aria-label="Foto ${i + 1} de ${images.length}" onclick="event.stopPropagation();galGoTo(this,${i})"><img src="${esc(cldImg(u, 160))}" alt="" loading="lazy" decoding="async"></button>`).join('')}</div>`;
}
// Ronda 200 — fotos 2..N dos carrosséis do feed só são pedidas/decodificadas quando o utilizador
// desliza (ou toca numa miniatura). Antes, cada cartão com 4 fotos descodificava as 4 fotos grandes
// mal se aproximava do ecrã (ficam lado a lado no mesmo carril, logo o loading="lazy" não as segura),
// ou seja 4x o trabalho de rede/decode/memória antes de qualquer scroll. A foto 1 e as miniaturas
// (160px) continuam a carregar normalmente.
function bzWakeCarousel(root) {
  if (!root || !root.querySelectorAll) return;
  const imgs = root.querySelectorAll('img[data-lazy-src]');
  for (let k = 0; k < imgs.length; k++) { const im = imgs[k]; im.src = im.getAttribute('data-lazy-src'); im.removeAttribute('data-lazy-src'); }
}
if (!window.__bzCarWake) {
  window.__bzCarWake = true;
  // 'scroll' não borbulha, mas em captura apanha-se aqui sem precisar de cada página registar nada.
  document.addEventListener('scroll', (e) => {
    const t = e.target;
    if (t && t.nodeType === 1 && t.classList.contains('fc-carousel-track') && t.scrollLeft > 2) bzWakeCarousel(t);
  }, { capture: true, passive: true });
}
// Toque numa miniatura: leva o carrossel grande para essa foto.
function galGoTo(btn, i) {
  const wrap = btn.closest('.fc-carousel');
  const track = wrap && wrap.querySelector('.fc-carousel-track');
  if (!track) return;
  bzWakeCarousel(wrap);
  track.scrollTo({ left: i * track.clientWidth, behavior: 'smooth' });
  galSyncThumbs(wrap, i);
}
// Marca a miniatura activa e mantém-na visível na fila.
function galSyncThumbs(wrap, idx) {
  // PERF: isto corria a cada evento de scroll (80ms) e chamava strip.scrollTo({smooth}) mesmo com
  // o mesmo índice — reiniciava a animação da fila de miniaturas durante o arrasto. Só age ao mudar.
  if (wrap.__galIdx === idx) return;
  wrap.__galIdx = idx;
  const thumbs = wrap.querySelectorAll('.fc-gal-thumb');
  if (!thumbs.length) return;
  thumbs.forEach((t, j) => t.classList.toggle('on', j === idx));
  const on = thumbs[idx];
  const strip = on && on.parentElement;
  if (strip && strip.scrollWidth > strip.clientWidth) {
    strip.scrollTo({ left: on.offsetLeft - (strip.clientWidth - on.offsetWidth) / 2, behavior: 'smooth' });
  }
}
// Lê a galeria guardada no data-attribute da imagem tocada e abre-a já
// no índice certo — ver nota em carouselHtml.
function openImageLightboxAt(imgEl, index) {
  try {
    const images = JSON.parse(imgEl.dataset.lbImages || '[]');
    openImageLightbox(images, index);
  } catch (e) {
    openImageLightbox(imgEl.src);
  }
}

// ─── Vista de post em ecrã inteiro (ao tocar numa foto do feed) ─────
// Ao contrário de openImageLightbox (genérico — produtos, avatares,
// etc., que continua a ser só a foto + descarregar), tocar numa foto
// de um POST do feed abre isto: fundo preto, a foto grande, e por
// baixo o mesmo cabeçalho/legenda/reações já visíveis no cartão —
// ao estilo do visualizador de fotos do Facebook. Reaproveita os nós
// já renderizados no cartão (clonados) em vez de os reconstruir, para
// nunca desalinhar do que está mesmo a ser mostrado (contagens,
// reacção própria, etc.) — e continuam ligados aos mesmos onclick
// globais, por isso reagir/comentar aqui actualiza o cartão por trás
// também (e vice-versa).
function openFeedPostViewer(cardId, tappedIndex) {
  const card = document.getElementById(cardId);
  if (!card) return;
  _bzReplaceOverlayRoot('post-viewer-root');

  const imgEl = card.querySelector('.fc-img-fg');
  let images = [];
  try { images = JSON.parse(imgEl?.dataset.lbImages || '[]'); } catch { images = []; }
  if (!images.length && imgEl?.src) images = [imgEl.src];
  if (!images.length) return;
  let idx = Math.min(Math.max(tappedIndex || 0, 0), images.length - 1);

  const headerNode = card.querySelector('.fc-post-header');
  const captionNode = card.querySelector('.fc-caption-block');
  const reactNode = card.querySelector('.fc-reactions-wrap');

  const root = document.createElement('div');
  root.id = 'post-viewer-root';
  root.className = 'post-viewer';

  root.innerHTML = `
    <div class="pv-topbar">
      <button type="button" class="pv-icon-btn pv-close" aria-label="Fechar">${icon('close', 19, 2.2)}</button>
      <button type="button" class="pv-icon-btn pv-more" aria-label="Mais opções">${icon('more', 18, 2)}</button>
    </div>
    <div class="pv-stage">
      <div class="pv-track">
        ${images.map(u => `<div class="pv-slide"><img src="${esc(u)}" alt="" loading="lazy" decoding="async"></div>`).join('')}
      </div>
      ${images.length > 1 ? `<div class="pv-count">${idx + 1}/${images.length}</div>` : ''}
    </div>
    <div class="pv-info"><span class="pv-grip" aria-hidden="true"></span></div>
  `;
  // Fundo desfocado com a própria foto — dá profundidade e evita as faixas
  // pretas "secas" à volta de fotos verticais/panorâmicas.
  // PERF: antes isto punha a foto em ALTA RESOLUÇÃO como fundo e o CSS aplicava filter:blur(30px)
  // numa camada do tamanho do ecrã — a cada foto deslizada o WebView descodificava a imagem toda
  // e refazia o desfoque (as "travas" ao trocar fotos). Agora usa uma miniatura de ~96px já
  // desfocada pelo Cloudinary (poucos KB, sem filtro de GPU); só fotos fora do Cloudinary
  // (ex.: pré-visualização local) caem no desfoque por CSS.
  let _pvBgIdx = -1;
  const setPvBg = (i) => {
    if (i === _pvBgIdx) return;
    _pvBgIdx = i;
    const raw = String(images[i]);
    const pre = /res\.cloudinary\.com/.test(raw);
    const src = pre ? cldUrl(raw, 'w_96,e_blur:1000,q_auto:eco,f_auto,c_fill') : raw;
    root.classList.toggle('pv-bg-pre', pre);
    root.style.setProperty('--pv-bg', `url("${String(src).replace(/"/g, '%22')}")`);
  };
  setPvBg(idx);
  const track = root.querySelector('.pv-track');
  const countEl = root.querySelector('.pv-count');
  root.querySelector('.pv-close').onclick = () => _bzCloseOverlayEl(root);
  root.querySelector('.pv-more').onclick = (e) => {
    e.stopPropagation();
    openModal(`<div class="u-flex-col-g9">
      <button class="btn btn-ghost btn-block" onclick="closeModal();downloadImageUrl('${escJsAttr(images[idx])}')"><svg class="ico-inline" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" width="17" height="17"><path d="M12 3v13"/><polyline points="7 12 12 17 17 12"/><path d="M5 21h14"/></svg> Descarregar foto</button>
    </div>`);
  };
  if (images.length > 1) {
    // Arrasta horizontalmente para ver as fotos seguintes (scroll-snap) —
    // aqui só actualizamos o índice/contador ao fim do gesto, sem
    // recriar o DOM, para o arrastar ficar fluido.
    track.addEventListener('scroll', Bazares.Utils.throttle(() => {
      idx = Math.round(track.scrollLeft / track.clientWidth);
      if (countEl) countEl.textContent = `${idx + 1}/${images.length}`;
      setPvBg(idx);
    }, 80), { passive: true });
    // Abre já na foto tocada, sem animação (precisa do layout aplicado
    // para conhecer a largura da faixa).
    requestAnimationFrame(() => { track.scrollLeft = idx * track.clientWidth; });
  }
  const info = root.querySelector('.pv-info');
  if (headerNode) info.appendChild(headerNode.cloneNode(true));
  if (reactNode) info.appendChild(reactNode.cloneNode(true));
  if (captionNode) info.appendChild(captionNode.cloneNode(true));

  document.addEventListener('keydown', function onKey(e) {
    if (!document.body.contains(root)) { document.removeEventListener('keydown', onKey); return; }
    if (e.key === 'Escape') _bzCloseOverlayEl(root);
    else if (e.key === 'ArrowLeft' && images.length > 1) { idx = Math.max(idx - 1, 0); track.scrollTo({ left: idx * track.clientWidth, behavior: 'smooth' }); }
    else if (e.key === 'ArrowRight' && images.length > 1) { idx = Math.min(idx + 1, images.length - 1); track.scrollTo({ left: idx * track.clientWidth, behavior: 'smooth' }); }
  });
  document.body.appendChild(root);
  _bzOpenOverlay();
}
function onCarouselScroll(e) {
  const track = e.target;
  if (!track.classList?.contains('fc-carousel-track')) return;
  const idx = Math.round(track.scrollLeft / track.clientWidth);
  const wrap = track.closest('.fc-carousel') || track.parentElement;
  galSyncThumbs(wrap, idx);
}
function toggleCaption(btn) {
  const p = btn.previousElementSibling;
  const truncated = p.classList.toggle('truncated');
  btn.textContent = truncated ? 'Ver mais' : 'Ver menos';
}

// ─── Cabeçalho de cartão do feed, ao estilo Instagram ────────────────
// Usado por feedCardHtml() (home.html) e por outras listagens que
// mostrem PRODUCT/ANNOUNCEMENT: avatar, nome+selo, e à direita um
// botão "Seguir" (lojas de outros) OU um menu de gerir (a tua própria
// loja) — nunca os dois ao mesmo tempo, como no Instagram.
function feedFollowBtnHtml(bazarId, following){
  return `<button type="button" class="btn ${following?'btn-follow-on':'btn-follow-off'} btn-xs" id="ff-${bazarId}" onclick="event.stopPropagation();feedToggleFollow('${bazarId}',this)" style="border-radius:var(--pill);padding:5px 14px">${following?'A seguir':'Seguir'}</button>`;
}
async function feedToggleFollow(bazarId, btn){
  if(!Session.isLoggedIn()){ go('login.html'); return; }
  const prevLabel = btn.textContent;
  btn.disabled = true;
  btn.innerHTML = `<span class="spinner-inline"></span>`;
  try{
    const r = await api.post(`/bazars/${bazarId}/follow`, {});
    const following = !!r?.data?.following;
    btn.textContent = following ? 'A seguir' : 'Seguir';
    btn.classList.toggle('btn-follow-on', following);
    btn.classList.toggle('btn-follow-off', !following);
    btn.classList.remove('icon-pop'); void btn.offsetWidth; btn.classList.add('icon-pop');
    if (following && window.BzSfx) BzSfx.play('follow');
  }catch(e){ btn.textContent = prevLabel; toast(apiErrorMessage(e),'err'); }
  finally{ btn.disabled = false; }
}
function feedKebabBtnHtml(targetType, targetId, bazarId){
  return `<button type="button" class="btn-kebab" onclick="event.stopPropagation();openFeedKebab('${targetType}','${targetId}','${bazarId}')" aria-label="Mais opções"><svg class="ico-inline" viewBox="0 0 24 24" fill="currentColor" stroke="none" width="18" height="18"><circle cx="12" cy="5" r="1.6"/><circle cx="12" cy="12" r="1.6"/><circle cx="12" cy="19" r="1.6"/></svg></button>`;
}
// Botao "..." (pontinhos horizontais) ao lado do Seguir, para publicacoes
// de OUTRAS lojas — ao contrario do feedKebabBtnHtml acima (Editar/Apagar,
// so para a tua propria loja), este e o menu ao estilo Facebook que
// qualquer visitante ve: deixar de seguir/ocultar/copiar ligacao/
// bloquear/denunciar.
function feedMoreBtnHtml(targetType, targetId, bazarId, sellerId, following){
  return `<button type="button" class="btn-kebab" onclick="event.stopPropagation();openFeedMoreMenu('${targetType}','${targetId}','${bazarId}','${sellerId||''}',${!!following})" aria-label="Mais opções">${icon('more',18,2)}</button>`;
}
// ─── Fotos das encomendas ───────────────────────────────────────────────
// Cada artigo de uma encomenda mostra a FOTO do produto (para o comprador/vendedor terem a certeza
// do que foi pedido). Usa a imagem que a encomenda já traz; se não trouxer, vai buscá-la ao
// produto (uma só vez por produto — fica em memória) e preenche o espaço quando chega.
function bzOrderItemImage(it) {
  if (!it) return '';
  return it.image || it.imageUrl || it.photo || it.thumbnail
    || (it.product && ((it.product.images && it.product.images[0] && (it.product.images[0].url || it.product.images[0])) || it.product.image || it.product.imageUrl))
    || (it.images && it.images[0] && (it.images[0].url || it.images[0])) || '';
}
function bzFetchProductImage(id) {
  if (!id) return Promise.resolve('');
  const cache = window._bzProdImg || (window._bzProdImg = new Map());
  if (!cache.has(id)) {
    cache.set(id, api.get('/products/' + encodeURIComponent(id)).then(r => {
      const p = r && r.data && (r.data.product || r.data);
      const im = p && p.images && p.images[0];
      return (im && (im.url || im)) || '';
    }).catch(() => ''));
  }
  return cache.get(id);
}
function bzOrderThumbHtml(it) {
  const url = bzOrderItemImage(it);
  if (url) {
    return `<button type="button" class="ol-thumb" aria-label="Ver foto de ${esc(it.name || 'produto')}" onclick="event.stopPropagation();openImageLightbox([bzFullImageUrl('${escJsAttr(url)}')],0)"><img loading="lazy" decoding="async" src="${esc(typeof cldImg === 'function' ? cldImg(url, 200) : url)}" alt="${esc(it.name || '')}"></button>`;
  }
  return `<div class="ol-thumb ol-thumb--ph${it.productId ? '' : ' is-none'}" data-pid="${esc(it.productId || '')}" aria-hidden="true">${icon('box', 22, 1.6)}</div>`;
}
function bzHydrateOrderThumbs(root) {
  (root || document).querySelectorAll('.ol-thumb--ph[data-pid]').forEach(async el => {
    const pid = el.dataset.pid;
    if (!pid || el.dataset.tried) return;
    el.dataset.tried = '1';
    const url = await bzFetchProductImage(pid);
    if (!el.isConnected) return;
    if (!url) { el.classList.add('is-none'); el.title = 'Foto indisponível'; return; }
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'ol-thumb';
    btn.setAttribute('aria-label', 'Ver foto do produto');
    btn.onclick = (e) => { e.stopPropagation(); openImageLightbox([bzFullImageUrl(url)], 0); };
    btn.innerHTML = `<img loading="lazy" decoding="async" src="${esc(typeof cldImg === 'function' ? cldImg(url, 200) : url)}" alt="">`;
    el.replaceWith(btn);
  });
}

function bzFullImageUrl(u){
  if (!u) return '';
  if (u.includes('res.cloudinary.com') && u.includes('/upload/')) {
    // troca o segmento de transformações (w_900,c_limit…) por qualidade automática em JPG
    return u.replace(/\/upload\/(?:[a-z]{1,3}_[^/]*\/)+/, '/upload/f_jpg,q_auto:best/');
  }
  return u;
}
function bzCardPhotoUrl(targetType, targetId){
  const card = document.getElementById(`feed-${targetType}-${targetId}`);
  const img = card && card.querySelector('img.fc-img-fg, .fc-img-frame img, .fc-carousel img');
  if (!img) return '';
  let first = '';
  try { const g = JSON.parse(img.getAttribute('data-lb-images') || '[]'); if (Array.isArray(g) && g[0]) first = typeof g[0] === 'string' ? g[0] : (g[0].url || ''); } catch (e) {}
  return bzFullImageUrl(first || img.currentSrc || img.src);
}
function openFeedMoreMenu(targetType, targetId, bazarId, sellerId, following){
  const isProduct = targetType === 'PRODUCT';
  const isReel = targetType === 'REEL';
  // Reels ainda não têm página própria de detalhe — a ligação partilhável
  // aponta para a loja (bazar.html, separador Reels), tal como o resto
  // da app faz para conteúdo sem URL dedicado.
  const link = isProduct ? buildShareUrl('product.html',{id:targetId})
    : isReel ? buildShareUrl('bazar.html',{id:bazarId})
    : buildShareUrl('home.html',{announcement:targetId});
  // Foto do cartão (publicação/produto) para "Guardar foto" — em versão grande (sem as
  // transformações de miniatura do Cloudinary). Reels são vídeo: sem esta opção.
  const photoUrl = isReel ? '' : bzCardPhotoUrl(targetType, targetId);
  const reportType = isProduct ? 'PRODUCT' : 'BAZAR';
  const reportTarget = isProduct ? targetId : bazarId;
  const reportLabel = isProduct ? 'produto' : isReel ? 'reel' : 'publicação';
  Bazares.Sheet.open(`<div class="sheet-list">
      ${following?`<button type="button" class="sheet-item" onclick="closeModal();feedUnfollowFromMenu('${bazarId}')">${icon('userMinus',19,1.8)} Deixar de seguir</button>`:''}
      <button type="button" class="sheet-item" onclick="closeModal();feedHideCard('${targetType}','${targetId}')">${icon('eyeOff',19,1.8)} Não quero ver isto</button>
      ${bazarId?`<button type="button" class="sheet-item" onclick="closeModal();bzMuteBazar('${bazarId}','${targetType}','${targetId}')">${icon('bellOff',19,1.8)} Silenciar esta loja</button>`:''}
      ${photoUrl?`<button type="button" class="sheet-item" onclick="closeModal();downloadImageUrl('${escJsAttr(photoUrl)}')">${icon('image',19,1.8)} Guardar foto</button>`:''}
      <button type="button" class="sheet-item" onclick="copyToClipboard('${link}');closeModal()">${icon('link',19,1.8)} Copiar ligação</button>
      ${sellerId?`<button type="button" class="sheet-item sheet-item--danger" onclick="closeModal();confirmBlockUser('${sellerId}')">${icon('slash',19,1.8)} Bloquear loja</button>`:''}
      <div class="sheet-divider"></div>
      <button type="button" class="sheet-item sheet-item--danger" onclick="closeModal();openQuickReportModal('${reportType}','${reportTarget}')">${icon('flag',19,1.8)} Denunciar ${reportLabel}</button>
    </div>`);
}
async function feedUnfollowFromMenu(bazarId){
  try{
    await api.post(`/bazars/${bazarId}/follow`, {}); // toggle — já sabemos que following=true aqui
    toast('Deixaste de seguir esta loja.','ok');
    document.querySelectorAll(`#ff-${bazarId}`).forEach(btn=>{
      btn.textContent = 'Seguir';
      btn.classList.remove('btn-follow-on');
      btn.classList.add('btn-follow-off');
    });
  }catch(e){ toast(apiErrorMessage(e),'err'); }
}
// Publicações ocultadas pela pessoa ("Não quero ver isto"). Antes só se escondia o cartão na página: ao
// recarregar voltava, apesar da mensagem "Vais ver menos…". Não há endpoint no servidor para isto, por isso
// guarda-se neste dispositivo (últimas 300) e os feeds filtram por aqui — ver bzFeedIsHidden().
const _BZ_HIDE_KEY = 'bz_feed_hidden';
function _bzHiddenList(){ try { return JSON.parse(localStorage.getItem(_BZ_HIDE_KEY) || '[]'); } catch (e) { return []; } }
function bzFeedIsHidden(targetType, targetId){ return _bzHiddenList().includes(`${targetType}:${targetId}`); }
function _bzHiddenSet(key, on){
  try {
    let l = _bzHiddenList().filter(k => k !== key);
    if (on) l.push(key);
    localStorage.setItem(_BZ_HIDE_KEY, JSON.stringify(l.slice(-300)));
  } catch (e) {}
}
function feedHideCard(targetType, targetId){
  const el = document.getElementById(`feed-${targetType}-${targetId}`);
  if (!el) return;
  const key = `${targetType}:${targetId}`;
  el.style.display = 'none'; // esconde já — sem esperar por nada
  Bazares.Undo.perform({
    message: 'Publicação ocultada neste dispositivo.',
    onUndo: () => { el.style.display = ''; },
    onCommit: () => { _bzHiddenSet(key, true); el.remove(); }
  });
}
function buildShareUrl(page, params){
  const pretty = prettyUrl(page, params);
  if (pretty) return `${window.BZ_PUBLIC_ORIGIN}${pretty}`;
  const qs = Object.entries(params).map(([k,v])=>`${k}=${encodeURIComponent(v)}`).join('&');
  return `${window.BZ_PUBLIC_ORIGIN}/${page}${qs?`?${qs}`:''}`;
}
async function copyToClipboard(text){
  try{ const ok = await BazaresWeb.copyToClipboard(text); if(!ok) throw new Error(); toast('Ligação copiada.','ok'); }
  catch(e){ toast('Não foi possível copiar a ligação.','err'); }
}
// ─── Bloquear utilizador ───────────────────────────────────────────
// Usado pelo menu do feed e pelo menu "..." dos cartões de produto.
// Ao bloquear: deixas de ver o conteúdo dele (e ele o teu) no feed,
// deixam de se seguir um ao outro, e fica impedido de vos enviar
// mensagens (tudo aplicado no backend — ver blockController/blockService).
function confirmBlockUser(userId){
  openModal(`<div class="modal-hd"><h3>Bloquear</h3><button class="modal-x" onclick="closeModal()">${icon('close',18,2)}</button></div>
    <p style="font-size:14px;color:var(--t2);margin:0 0 14px">Depois de bloquear, deixam de ver as publicações um do outro e não vos podem enviar mensagens. Pode desbloquear mais tarde em Definições.</p>
    <div class="u-flex-g9"><button class="btn btn-danger u-flex1" onclick="submitBlockUser('${userId}')">Bloquear</button><button class="btn btn-ghost" onclick="closeModal()">Cancelar</button></div>`);
}
async function submitBlockUser(userId){
  if(!Session.isLoggedIn()){ go('login.html'); return; }
  try{
    await api.post(`/users/${userId}/block`, {});
    closeModal();
    toast('Utilizador bloqueado.','ok');
    // remove imediatamente qualquer cartão dessa loja/vendedor visível
    document.querySelectorAll(`[data-seller-id="${userId}"]`).forEach(el=>el.closest('.feed-card,.p-card')?.remove());
  }catch(e){ toast(apiErrorMessage(e),'err'); }
}
// Denuncia rapida e partilhada — usada tanto pelo menu do feed como pelo
// menu "..." dos cartoes de produto, para nao duplicar o mesmo modal em
// varios sitios (ao contrario do openReportModal/openProductReport locais
// de bazar.html/product.html, que ja existiam antes disto).
function openQuickReportModal(type, targetId){
  if(!Session.isLoggedIn()){ go('login.html'); return; }
  openModal(`<div class="modal-hd"><h3>Denunciar</h3><button class="modal-x" onclick="closeModal()">${icon('close',18,2)}</button></div>
    <div class="fg"><label>Motivo</label><select id="qr-r"><option>Comportamento inadequado</option><option>Fraude</option><option>Spam</option><option>Conta falsa</option><option>Outro</option></select></div>
    <div class="fg"><label>Descrição</label><textarea id="qr-d" rows="3" placeholder="Descreva o problema..."></textarea></div>
    <div class="u-flex-g9"><button class="btn btn-danger" onclick="submitQuickReport('${type}','${targetId}')">Enviar</button><button class="btn btn-ghost" onclick="closeModal()">Cancelar</button></div>`);
}
async function submitQuickReport(type, targetId){
  const reason = document.getElementById('qr-r')?.value;
  const description = document.getElementById('qr-d')?.value?.trim();
  if(!description){ toast('Descreva o problema.','warn'); return; }
  try{ await api.post('/reports',{type,targetId,reason,description}); closeModal(); toast('Denúncia enviada.','ok'); }
  catch(e){ toast(apiErrorMessage(e),'err'); }
}
// Menu kebab - so aparece com opcoes reais quando o conteudo e da tua
// propria loja (Editar/Apagar); nos restantes casos nao faz nada (o
// botao Seguir ja cobre a interaccao principal com lojas de terceiros).
function openFeedKebab(targetType, targetId, bazarId){
  const isOwn = window._myBazarId === bazarId;
  if(!isOwn) return;
  const isProduct = targetType === 'PRODUCT';
  const isReel = targetType === 'REEL';
  // Editar leva sempre a uma página igual à de publicar (com as fotos
  // já preenchidas, incluindo dar para trocá-las) — não a um popup
  // só com o texto.
  const editAction = isProduct ? `go('my-products.html',{edit:'${targetId}'})`
    : isReel ? `go('newreels.html',{edit:'${targetId}',bazar:'${bazarId}'})`
    : `go('anuncio.html',{edit:'${targetId}'})`;
  const viewHref = isProduct ? buildShareUrl('product.html',{id:targetId})
    : isReel ? buildShareUrl('bazar.html',{id:bazarId})
    : buildShareUrl('home.html',{announcement:targetId});
  Bazares.Sheet.open(`<div class="sheet-list">
      <button type="button" class="sheet-item" onclick="closeModal();location.href='${viewHref}'">${icon('eye',19,1.8)} Ver publicação</button>
      <button type="button" class="sheet-item" onclick="copyToClipboard('${viewHref}');closeModal()">${icon('link',19,1.8)} Partilhar</button>
      <button type="button" class="sheet-item" onclick="closeModal();${editAction}">${icon('settings',19,1.8)} Editar</button>
      <div class="sheet-divider"></div>
      <button type="button" class="sheet-item sheet-item--danger" onclick="feedDeleteItem('${targetType}','${targetId}','${bazarId}')">${icon('close',19,2)} Apagar</button>
    </div>`);
}
async function feedDeleteItem(targetType, targetId, bazarId){
  try{
    if(targetType === 'PRODUCT') await api.delete(`/products/${targetId}`);
    else if(targetType === 'ANNOUNCEMENT') await api.delete(`/bazars/${bazarId}/announcements/${targetId}`);
    else if(targetType === 'REEL') await api.delete(`/bazars/${bazarId}/reels/${targetId}`);
    closeModal();
    document.getElementById(`feed-${targetType}-${targetId}`)?.remove();
    toast('Removido.','ok');
  }catch(e){ toast(apiErrorMessage(e),'err'); }
}

// ─── Barra de reações (Gostei / Comentar / Partilhar) ─────────────
// Visual ao estilo Facebook: resumo (reacção · comentários) e uma
// fila de 3 botões iguais por baixo. Usa sempre os mesmos handlers —
// reactFeed/shareFeed/toggleFeedComments — e os mesmos atributos
// data-like-btn/data-like-count/data-share-count de que essas funções
// já dependem, para nada deixar de funcionar.
//
// `myReaction` é agora um número (0 = sem reacção; 1-7 = ver REACTIONS).
// Um toque normal alterna "Adoro"; premir e segurar abre o selector com
// as 7 reacções (Adoro/Like/Riso/Uau/Triste/Grr/Aplaudir).
// Os emoji são os nativos do telefone (não SVG desenhado à mão) — para
// ficar exactamente como o Facebook/Instagram em vez de ícones a
// traço demasiado "cartoon". `icon` fica só como recurso de reserva
// (ex: quando o emoji não carrega) e para o estado "sem reacção".
const REACTIONS = [
  { value:1, label:'Adoro',    color:'#E1306C', icon:'heart',    emoji:'❤️' },
  { value:2, label:'Like',     color:'#0866FF', icon:'thumbsUp', emoji:'👍' },
  { value:3, label:'Riso',     color:'#F7B125', icon:'laugh',    emoji:'😆' },
  { value:4, label:'Uau',      color:'#F7B125', icon:'wow',      emoji:'😮' },
  { value:5, label:'Triste',   color:'#8E9CB3', icon:'sad',      emoji:'😢' },
  { value:6, label:'Grr',      color:'#E9710F', icon:'angry',    emoji:'😡' },
  { value:7, label:'Aplaudir', color:'#42B72A', icon:'muscle',   emoji:'👏' },
];
const reactionMeta = Bazares.Utils.memoize((value) => REACTIONS.find(r => r.value === value) || null);
// O "Like" do Facebook não é o polegar 👍 amarelo/tom-de-pele do
// teclado — é sempre um círculo AZUL sólido, para se distinguir bem
// das outras reações (que são mesmo caras/emoji). Por isso só esta
// reação usa um SVG a preencher a cor; as restantes 6 usam o emoji
// nativo do telefone tal e qual.
// Ronda 180 — reacções profissionais: em vez dos emojis nativos (que mudam de
// telefone para telefone e parecem "brinquedo"), cada reacção é um selo
// circular vectorial, de cor própria e traço limpo, igual em todos os aparelhos.
// `emoji` fica só como texto de reserva (ex.: separadores de texto).
const RX_FACE = '#FFC83D';
const RX_INK = '#4A2C00';
const RX_SVG = {
  1: '<circle cx="16" cy="16" r="16" fill="#E8305F"/><path d="M16 24.2s-7.4-4.5-7.4-9.9a4.2 4.2 0 0 1 7.4-2.7 4.2 4.2 0 0 1 7.4 2.7c0 5.4-7.4 9.9-7.4 9.9z" fill="#fff"/>',
  2: '<circle cx="16" cy="16" r="16" fill="#0A66E8"/><g fill="#fff" stroke="#fff" stroke-width="1.4" stroke-linejoin="round"><path d="M9 14.6h3.2v9H9z"/><path d="M13.6 14.6l3.2-6.2a2 2 0 0 1 3.7 1.1l-.6 3.6h4.2a1.9 1.9 0 0 1 1.9 2.2l-1.1 6.4a2.5 2.5 0 0 1-2.4 2H13.6z"/></g>',
  3: '<circle cx="16" cy="16" r="16" fill="'+RX_FACE+'"/><path d="M8.6 13.4q2.3-2.9 4.6 0M18.8 13.4q2.3-2.9 4.6 0" fill="none" stroke="'+RX_INK+'" stroke-width="1.9" stroke-linecap="round"/><path d="M8.6 18h14.8a7.4 7.4 0 0 1-14.8 0z" fill="'+RX_INK+'"/><path d="M11.4 22.6a5.2 3.4 0 0 1 9.2 0 7.4 7.4 0 0 1-9.2 0z" fill="#E8546A"/>',
  4: '<circle cx="16" cy="16" r="16" fill="'+RX_FACE+'"/><path d="M8.4 9.6q2.6-2 5.2-.4M18.4 9.2q2.6-1.6 5.2.4" fill="none" stroke="'+RX_INK+'" stroke-width="1.7" stroke-linecap="round"/><circle cx="11.5" cy="14" r="2" fill="'+RX_INK+'"/><circle cx="20.5" cy="14" r="2" fill="'+RX_INK+'"/><ellipse cx="16" cy="22" rx="3.1" ry="4" fill="'+RX_INK+'"/>',
  5: '<circle cx="16" cy="16" r="16" fill="'+RX_FACE+'"/><path d="M8.6 13.2l5-2M23.4 13.2l-5-2" fill="none" stroke="'+RX_INK+'" stroke-width="1.7" stroke-linecap="round"/><circle cx="11.5" cy="15.6" r="1.9" fill="'+RX_INK+'"/><circle cx="20.5" cy="15.6" r="1.9" fill="'+RX_INK+'"/><path d="M11 23.4q5-4.6 10 0" fill="none" stroke="'+RX_INK+'" stroke-width="1.9" stroke-linecap="round"/><path d="M22.6 17.6c1.5 2 2.3 3.1 2.3 4.2a2.3 2.3 0 0 1-4.6 0c0-1.1.8-2.2 2.3-4.2z" fill="#3FA9F5"/>',
  6: '<circle cx="16" cy="16" r="16" fill="#E8512B"/><path d="M8.4 10.4l5.6 2.6M23.6 10.4L18 13" fill="none" stroke="#fff" stroke-width="1.9" stroke-linecap="round"/><circle cx="11.6" cy="16" r="1.9" fill="#fff"/><circle cx="20.4" cy="16" r="1.9" fill="#fff"/><path d="M10.6 23.4q5.4-4.4 10.8 0" fill="none" stroke="#fff" stroke-width="1.9" stroke-linecap="round"/>',
  7: '<circle cx="16" cy="16" r="16" fill="#1FA55A"/><polygon points="16.00,8.40 18.47,14.20 24.75,14.76 19.99,18.90 21.41,25.04 16.00,21.80 10.59,25.04 12.01,18.90 7.25,14.76 13.53,14.20" fill="#fff" stroke="#fff" stroke-width="1.6" stroke-linejoin="round"/><path d="M7.4 8.4l1.9 1.9M24.6 8.4l-1.9 1.9" fill="none" stroke="#fff" stroke-width="1.7" stroke-linecap="round"/>',
  // só para as respostas rápidas das histórias (🔥)
  fire: '<circle cx="16" cy="16" r="16" fill="#F26B1D"/><path d="M16.4 6.6c.5 3-1.7 4.4-3.2 6.5-1.4 2-1.9 3.4-1.9 5a4.8 4.8 0 0 0 9.6 0c0-1.7-.7-3-1.7-4.2-.2 1-.7 1.8-1.5 2.2.4-2.9-.2-6.8-1.3-9.5z" fill="#fff"/>'
};
function rxBadgeSvg(key, size) {
  const body = RX_SVG[key];
  if (!body) return '';
  return `<svg class="rx-badge" viewBox="0 0 32 32" width="${size}" height="${size}" aria-hidden="true" focusable="false" style="display:block">${body}</svg>`;
}
function reactionGlyphInner(r, size) {
  return rxBadgeSvg(r.value, size) || r.emoji;
}
const STORY_RX_KEY = { '❤️': 1, '😂': 3, '😮': 4, '😢': 5, '🔥': 'fire', '👏': 7 };
function storyReactionGlyph(e, size) { return rxBadgeSvg(STORY_RX_KEY[e], size || 30) || e; }
// `live`: quando true, a animação engraçada da reacção corre logo (2
// voltas e pára) — usado quando a reacção acaba de ser escolhida/mostrada.
// Nos botões do selector (ainda por escolher), a animação só corre ao
// passar o dedo/rato por cima (ver CSS), para o feed não ficar todo a
// mexer sozinho durante o scroll.
function reactionIconSvg(value, size = 20, live = false) {
  const r = reactionMeta(value);
  if (!r) return icon('heart', size, 2);
  return `<span class="rx-emoji rx-anim-${r.value}${live ? ' rx-live' : ''}" style="font-size:${size}px">${reactionGlyphInner(r, size)}</span>`;
}

function feedReactionBar(cardId, targetType, targetId, myReaction, likeCount, shareCount, commentCount, isOwner, isProduct, isFavorite, commentsDisabled) {
  myReaction = myReaction === true ? 1 : (myReaction || 0); // compat: chamadas antigas passavam booleano
  likeCount = likeCount || 0;
  shareCount = shareCount || 0;
  commentCount = commentCount || 0;
  const rMeta = reactionMeta(myReaction);
  // Pedido: sem texto ("Adoro"/"Comentar"/"Partilhar"/"Guardar") nos
  // cartões do feed — só o ícone e o número (ex.: ♡ 12, 💬 5). Também
  // deixa de existir a linha-resumo separada por cima (❤️👍 N · N
  // comentários): a contagem já aparece directamente em cada botão,
  // teria ficado duplicada.
  const saveBtn = isProduct
    ? `<button class="fc-r-item fc-r-save${isFavorite?' saved':''}" data-fav-btn="${cardId}" onclick="event.stopPropagation();toggleFeedFavorite('${targetId}',this)" title="Guardar">
        <svg viewBox="0 0 24 24" fill="${isFavorite?'currentColor':'none'}" stroke="currentColor" stroke-width="2" width="21" height="21">${ICONS.bookmark}</svg>
      </button>`
    : `<button class="fc-r-item fc-r-save${isFavorite?' saved':''}" onclick="event.stopPropagation();toggleFeedSave('${targetType}','${targetId}',this)" title="Guardar">
        <svg viewBox="0 0 24 24" fill="${isFavorite?'currentColor':'none'}" stroke="currentColor" stroke-width="2" width="21" height="21">${ICONS.bookmark}</svg>
      </button>`;
  // Ronda anterior: pedido para tirar texto ("Adoro"/"Comentar"/etc.) dos
  // botões — mantido, os 4 botões abaixo continuam só ícone+número. Mas
  // a fila de resumo (emoji + toque para ver quem reagiu) que existia
  // ANTES dos botões, entre a imagem e as reacções, tinha sido removida
  // nessa altura — e é precisamente essa que faltava para "ver quem
  // reagiu" ser descobrível. Repõe-se aqui, sem repetir o número (só
  // mostra o emoji), para não voltar a ficar duplicada com o botão.
  const summaryHtml = `<button type="button" class="fc-sum-row${likeCount > 0 ? '' : ' is-empty'}" data-like-sumrow="${cardId}" onclick="event.stopPropagation();openReactorsModal('${targetType}','${targetId}')" title="Ver quem reagiu">
      <span class="fc-sum-ico" data-like-sumico="${cardId}">${reactionIconSvg(myReaction || 2, 16)}</span>
      <span class="fc-sum-n" data-like-sum="${cardId}">${likeCount > 0 ? likeCount : ''}</span>
    </button>`;
  return `
    <div class="fc-reactions-wrap">
      ${summaryHtml}
      <div class="fc-reactions-row">
        <button class="fc-r-item feed-like-btn${rMeta?' liked':''}" data-like-btn="${cardId}" data-reaction="${myReaction}"
          style="${rMeta?`color:${rMeta.color}`:''}" title="${rMeta?rMeta.label:'Adoro'}"
          onpointerdown="reactionPressStart(event,'${cardId}','${targetType}','${targetId}')"
          onpointerup="reactionPressEnd()" onpointerleave="reactionPressEnd()" onpointercancel="reactionPressEnd()"
          onclick="reactFeedTap(event,'${targetType}','${targetId}')">
          <span data-like-ico="${cardId}" style="display:inline-flex">${reactionIconSvg(myReaction, 21, true)}</span>
          <span data-like-count="${cardId}" style="cursor:pointer" onpointerdown="event.stopPropagation()" onclick="event.stopPropagation();openReactorsModal('${targetType}','${targetId}')">${likeCount}</span>
          <span data-like-label="${cardId}" style="display:none">${rMeta?rMeta.label:''}</span>
        </button>
        ${commentsDisabled
          ? `<button class="fc-r-item" disabled title="O autor desligou os comentários" style="opacity:.4;cursor:default">${icon('chat',21,2)} <span>0</span></button>`
          : `<button class="fc-r-item" title="Comentar" onclick="openCommentsModal('${targetType}','${targetId}',{isOwner:${!!isOwner}})">${icon('chat',21,2)} <span>${commentCount}</span></button>`}
        <button class="fc-r-item" title="Partilhar" onclick="openShareSheet('${targetType}','${targetId}')">${icon('share',21,2)} <span data-share-count="${cardId}">${shareCount}</span></button>
        ${saveBtn}
      </div>
    </div>`;
}

// ─── Selector de reacções — premir e segurar no botão "Adoro/Gosto/…"
// abre uma fila flutuante com as 7 reacções (estilo Facebook). ───────
let _reactionPressTimer = null, _reactionLongPressed = false;
function reactionPressStart(ev, cardId, targetType, targetId) {
  ev.stopPropagation();
  clearTimeout(_reactionPressTimer);
  _reactionLongPressed = false;
  const btn = ev.currentTarget;
  _reactionPressTimer = setTimeout(() => {
    _reactionLongPressed = true;
    openReactionPicker(cardId, targetType, targetId, btn);
    BazaresWeb.hapticLight();
  }, 420);
}
function reactionPressEnd() { clearTimeout(_reactionPressTimer); }
function reactFeedTap(ev, targetType, targetId) {
  ev.stopPropagation();
  if (_reactionLongPressed) { _reactionLongPressed = false; return; }
  BazaresWeb.hapticLight();
  reactFeed(targetType, targetId, 1);
}
function openReactionPicker(cardId, targetType, targetId, anchorEl) {
  closeReactionPicker();
  const rect = anchorEl.getBoundingClientRect();
  const root = document.createElement('div');
  root.id = 'reaction-picker-root';
  root.className = 'fc-reaction-picker';
  // Cartões +30% (era 40px/opção, âncora 56px acima do botão) —
  // ajustado a par do CSS .fc-reaction-opt/.fc-reaction-picker.
  const width = REACTIONS.length * 52 + 16;
  const left = Math.min(Math.max(8, rect.left - 8), window.innerWidth - width - 8);
  root.style.left = left + 'px';
  root.style.top = Math.max(8, rect.top - 72) + 'px';
  root.innerHTML = REACTIONS.map(r => `
    <button type="button" class="fc-reaction-opt" title="${r.label}" onclick="event.stopPropagation();pickReaction('${cardId}','${targetType}','${targetId}',${r.value})">
      <span class="rx-emoji rx-anim-${r.value}" style="font-size:34px">${reactionGlyphInner(r, 34)}</span>
    </button>`).join('');
  document.body.appendChild(root);
  requestAnimationFrame(() => root.classList.add('on'));
  setTimeout(() => document.addEventListener('click', closeReactionPicker, { once: true }), 0);
  setTimeout(closeReactionPicker, 5000);
}
function closeReactionPicker() { document.getElementById('reaction-picker-root')?.remove(); }
async function pickReaction(cardId, targetType, targetId, value) {
  closeReactionPicker();
  await reactFeed(targetType, targetId, value);
}

// ─── "Quem reagiu" — ao tocar na fila "❤️👍 2" por cima dos botões,
// abre esta folha com separadores por tipo de reação (ao estilo
// Facebook) e a lista de pessoas, com a reação que cada uma deixou.
// Pode haver centenas/milhares de reações — a lista vem paginada (30
// de cada vez) e carrega mais sozinha ao chegar perto do fundo, tal
// como o scroll infinito do feed. ──────────────────────────────────
let _rxModal = { targetType: null, targetId: null, value: null, page: 1, pages: 1, loading: false };
async function openReactorsModal(targetType, targetId, value = null) {
  _rxModal = { targetType, targetId, value, page: 1, pages: 1, loading: false };
  openModal(`
    <div class="modal-hd"><h3>Reações</h3><button class="modal-x" onclick="closeModal()">${icon('close',18,2)}</button></div>
    <div id="rx-tabs" style="display:flex;gap:6px;overflow-x:auto;padding-bottom:10px;margin-bottom:6px;border-bottom:1px solid var(--brd)"></div>
    <div id="rx-list" style="display:flex;flex-direction:column;gap:2px;max-height:60vh;overflow-y:auto">
      <div style="text-align:center;padding:24px;color:var(--t3);font-size:13px">A carregar…</div>
    </div>`, true);
  document.getElementById('rx-list').addEventListener('scroll', Bazares.Utils.throttle(onReactorsScroll, 150));
  await refreshReactorsModal();
}
function onReactorsScroll(e) {
  const el = e.target;
  if (_rxModal.loading || _rxModal.page >= _rxModal.pages) return;
  if (el.scrollTop + el.clientHeight > el.scrollHeight - 120) loadMoreReactors();
}
async function refreshReactorsModal() {
  const { targetType, targetId, value } = _rxModal;
  _rxModal.page = 1;
  try {
    const qs = value ? `?value=${value}&page=1` : '?page=1';
    const r = await api.get(`/feed/${targetType}/${targetId}/reactors${qs}`);
    const { reactors, counts, meta } = r?.data || { reactors: [], counts: {}, meta: {} };
    _rxModal.pages = meta?.pages || 1;
    renderReactorTabs(counts);
    const list = document.getElementById('rx-list');
    if (!list) return;
    if (!reactors.length) { list.innerHTML = `<div style="text-align:center;padding:24px;color:var(--t3);font-size:13px">Ainda ninguém reagiu.</div>`; return; }
    list.innerHTML = reactors.map(reactorRowHtml).join('') + (_rxModal.pages > 1 ? `<div id="rx-load-more" style="text-align:center;padding:14px;color:var(--t3);font-size:13px">A carregar mais…</div>` : '');
    if (_rxModal.pages <= 1) document.getElementById('rx-load-more')?.remove();
  } catch (e) {
    const list = document.getElementById('rx-list');
    if (list) list.innerHTML = `<div style="text-align:center;padding:24px;color:var(--t3);font-size:13px">${esc(apiErrorMessage(e))}</div>`;
  }
}
async function loadMoreReactors() {
  const { targetType, targetId, value, page } = _rxModal;
  _rxModal.loading = true;
  try {
    const nextPage = page + 1;
    const qs = value ? `?value=${value}&page=${nextPage}` : `?page=${nextPage}`;
    const r = await api.get(`/feed/${targetType}/${targetId}/reactors${qs}`);
    const { reactors, meta } = r?.data || { reactors: [], meta: {} };
    _rxModal.page = nextPage;
    _rxModal.pages = meta?.pages || _rxModal.pages;
    const list = document.getElementById('rx-list');
    if (!list) return;
    document.getElementById('rx-load-more')?.remove();
    list.insertAdjacentHTML('beforeend', reactors.map(reactorRowHtml).join('') + (_rxModal.page < _rxModal.pages ? `<div id="rx-load-more" style="text-align:center;padding:14px;color:var(--t3);font-size:13px">A carregar mais…</div>` : ''));
  } catch (e) { toast(apiErrorMessage(e), 'err'); }
  _rxModal.loading = false;
}
function renderReactorTabs(counts) {
  const tabs = document.getElementById('rx-tabs');
  if (!tabs) return;
  const total = Object.values(counts).reduce((a, b) => a + b, 0);
  const allTab = `<button type="button" class="rx-tab${!_rxModal.value?' on':''}" onclick="switchReactorsTab(null)">Todas <b>${total}</b></button>`;
  const valueTabs = REACTIONS.filter(r2 => counts[r2.value] > 0).map(r2 =>
    `<button type="button" class="rx-tab${_rxModal.value===r2.value?' on':''}" onclick="switchReactorsTab(${r2.value})" style="${_rxModal.value===r2.value?`color:${r2.color}`:''}">${rxBadgeSvg(r2.value,18)} <b>${counts[r2.value]}</b></button>`
  ).join('');
  tabs.innerHTML = allTab + valueTabs;
}
function reactorRowHtml(rx) {
  const rMeta = reactionMeta(rx.value);
  return `<div style="display:flex;align-items:center;gap:10px;padding:8px 2px">
    <span style="position:relative;display:flex;flex-shrink:0">
      ${avatar(rx.user.name, 40, rx.user.avatarUrl)}
      <span style="position:absolute;bottom:-3px;right:-3px;font-size:15px;background:var(--surf);border-radius:50%;line-height:1;padding:1px;display:flex">${rMeta ? reactionGlyphInner(rMeta, 15) : '❤️'}</span>
    </span>
    <div class="u-flex1-min0">
      <div style="font-size:14px;font-weight:700;display:flex;align-items:center;gap:4px">${esc(rx.user.name)}${rx.user.isPremium?`<span class="fc-verified" title="Premium"><svg viewBox="0 0 24 24" fill="currentColor" stroke="none" width="12" height="12"><path d="M12 2l2.4 1.2 2.6-.6 1.4 2.3 2.5.9-.2 2.7 1.7 2.1-1.7 2.1.2 2.7-2.5.9-1.4 2.3-2.6-.6L12 22l-2.4-1.2-2.6.6-1.4-2.3-2.5-.9.2-2.7L1.6 13.6l1.7-2.1-.2-2.7 2.5-.9 1.4-2.3 2.6.6z"/><path d="M9 12.5l2 2 4-4.5" stroke="#fff" stroke-width="2" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg></span>`:''}</div>
    </div>
  </div>`;
}
function switchReactorsTab(value) {
  _rxModal.value = value;
  document.getElementById('rx-list').innerHTML = `<div style="text-align:center;padding:24px;color:var(--t3);font-size:13px">A carregar…</div>`;
  refreshReactorsModal();
}

// Lê o estado actual directamente do DOM (em vez de guardar estado
// paralelo em JS que podia desincronizar) para calcular, sem esperar
// pela rede, qual vai ser o próximo estado — e poder repor exactamente
// o anterior se o pedido falhar.
function computeOptimisticReaction(cardId, value) {
  const btn = document.querySelector(`[data-like-btn="${cardId}"]`);
  const current = btn ? (parseInt(btn.dataset.reaction, 10) || 0) : 0;
  const countEl = document.querySelector(`[data-like-count="${cardId}"]`);
  const currentCount = countEl ? (parseInt(countEl.textContent, 10) || 0) : 0;
  // value=0 = remover explicitamente (vem do modal de comentários);
  // valor igual ao actual = alternar (toque normal desliga a mesma reacção).
  const newReaction = value === 0 ? 0 : (current === value ? 0 : value);
  let delta = 0;
  if (current === 0 && newReaction !== 0) delta = 1;       // ninguém reagia, agora reage
  else if (current !== 0 && newReaction === 0) delta = -1; // reagia, agora deixou de reagir
  // trocar de reacção (ex: Adoro → Riso) não muda a contagem de pessoas
  return { current, currentCount, newReaction, newCount: Math.max(0, currentCount + delta) };
}

// Anima a troca do número (curtidas, reacções, etc.) com um pequeno
// "pop" — sobe ao aumentar, desce ao diminuir — em vez do número só
// trocar a seco. Não faz nada se o valor não mudou (evita animação a
// disparar sem necessidade em cada re-render). Pedido: microinteracções
// subtis, nada de longo/decorativo — por isso 0.28s (--dur-base).
function animateNumberChange(el, newValue) {
  if (!el) return;
  const oldText = el.textContent;
  const newText = String(newValue ?? '');
  if (oldText === newText) return;
  el.textContent = newText;
  const increased = (parseInt(newText, 10) || 0) >= (parseInt(oldText, 10) || 0);
  el.classList.remove('num-pop-up', 'num-pop-down');
  void el.offsetWidth; // reinicia a animação mesmo que a classe já lá estivesse
  el.classList.add(increased ? 'num-pop-up' : 'num-pop-down');
}

function applyReactionUI(cardId, myReaction, likeCount) {
  const rMeta = reactionMeta(myReaction);
  document.querySelectorAll(`[data-like-count="${cardId}"]`).forEach(el => animateNumberChange(el, likeCount || ''));
  document.querySelectorAll(`[data-like-sum="${cardId}"]`).forEach(el => animateNumberChange(el, likeCount || ''));
  document.querySelectorAll(`[data-like-sumrow="${cardId}"]`).forEach(el => el.classList.toggle('is-empty', !(likeCount > 0)));
  document.querySelectorAll(`[data-like-sumico="${cardId}"]`).forEach(el => el.innerHTML = reactionIconSvg(myReaction || 2, 16));
  document.querySelectorAll(`[data-like-label="${cardId}"]`).forEach(el => el.textContent = rMeta ? rMeta.label : '');
  document.querySelectorAll(`[data-like-ico="${cardId}"]`).forEach(el => el.innerHTML = reactionIconSvg(myReaction, 20, true));
  document.querySelectorAll(`[data-like-btn="${cardId}"]`).forEach(btn => {
    btn.classList.toggle('liked', !!rMeta);
    btn.dataset.reaction = myReaction || 0;
    btn.style.color = rMeta ? rMeta.color : '';
  });
}

async function reactFeed(targetType, targetId, value = 1) {
  if (!Session.isLoggedIn()) { go('login.html'); return; }
  const cardId = `feed-${targetType}-${targetId}`;
  const { current, currentCount, newReaction, newCount } = computeOptimisticReaction(cardId, value);

  // Aplica já — sem esperar pela rede — para sentir instantâneo, como
  // o Instagram/Facebook. O pedido HTTP só confirma em segundo plano.
  applyReactionUI(cardId, newReaction, newCount);
  if (newReaction) heartBurst(cardId, newReaction);
  if (window.BzSfx) BzSfx.play(newReaction ? 'like' : 'unlike');

  try {
    const { likeCount, myReaction } = await syncReactionToServer({ targetType, targetId, value, cardId });
    return { likeCount, myReaction };
  } catch (e) {
    if (e?.networkError && window.ActionQueue) {
      // Sem rede — mantém a reacção aplicada no ecrã (não reverte) e
      // fica à espera de reenviar sozinha quando a ligação voltar
      // (mesmo que a página seja recarregada entretanto — o payload
      // fica guardado, não uma função em memória).
      ActionQueue.enqueue(`react:${cardId}`, 'react', { targetType, targetId, value, cardId }, 'reacção');
      toast('Sem ligação — a reacção vai ser enviada quando a internet voltar.', 'warn', 4000);
      return;
    }
    // Falhou por outro motivo (não é de rede) — repõe exactamente o
    // estado anterior, para não ficar "presa" numa reacção que nunca
    // chegou a ser guardada no servidor.
    applyReactionUI(cardId, current, currentCount);
    toast(apiErrorMessage(e), 'err');
  }
}

// Só a parte de rede de uma reacção — sem tocar em "qual é o estado
// actual no ecrã" (isso já foi decidido por computeOptimisticReaction
// no momento do toque). Reutilizada pelo replay da ActionQueue, que
// precisa de reenviar exactamente o mesmo pedido sem recalcular nada
// (chamar reactFeed outra vez trocaria a reacção para o lado
// contrário, porque reavaliaria a alternância a partir do estado já
// aplicado no ecrã).
async function syncReactionToServer({ targetType, targetId, value, cardId }) {
  const r = await api.post(`/feed/${targetType}/${targetId}/react`, { value });
  const { likeCount, myReaction } = r?.data || {};
  applyReactionUI(cardId, myReaction, likeCount);
  if (window.ActionQueue) ActionQueue.dequeue(`react:${cardId}`);
  return { likeCount, myReaction };
}
if (window.ActionQueue) ActionQueue.registerHandler('react', syncReactionToServer);

// Reenvio de um favorito marcado offline — mesmo endpoint de toggle
// usado em toggleFavorite(); o ecrã já foi actualizado na hora, isto
// só confirma no servidor quando a ligação voltar.
async function syncFavoriteToServer({ productId }) {
  await api.post(`/products/${productId}/favorite`);
}
if (window.ActionQueue) ActionQueue.registerHandler('favorite', syncFavoriteToServer);

// Duplo-toque na imagem (estilo Instagram) — anima a reacção escolhida
// (ou o coração, por omissão) por cima da foto; nunca faz "unreact" no
// duplo-toque, só confirma ou mostra a animação se já tiver reagido.
function heartBurst(cardId, reaction = 1) {
  const host = document.querySelector(`[data-heart-host="${cardId}"]`);
  if (!host) return;
  const rMeta = reactionMeta(reaction) || REACTIONS[0];
  const hb = document.createElement('div');
  hb.className = 'heart-burst';
  hb.innerHTML = `<span class="rx-emoji rx-anim-${rMeta.value} rx-live" style="font-size:84px">${reactionGlyphInner(rMeta, 84)}</span>`;
  host.appendChild(hb);
  hb.addEventListener('animationend', () => hb.remove(), { once: true });
}
// Duplo-toque (imagem) nunca deve tirar uma reacção já existente — só
// confirmar/animar. O parâmetro `alreadyLiked` vem "cozido" no onclick=""
// desde que o cartão foi desenhado, por isso fica desactualizado assim
// que se gosta pela via do botão "Gostei" sem o cartão voltar a ser
// desenhado — nessa altura, chamar reactFeed(...) outra vez (a pensar
// que ainda não tinha gosto) alternava-o e RETIRAVA o gosto, que é o
// oposto do que um duplo-toque deve fazer (estilo Instagram). Por isso
// lê sempre o estado actual do botão no DOM em vez de confiar no
// parâmetro.
function doubleTapLike(el, targetType, targetId, alreadyLiked) {
  const cardId = `feed-${targetType}-${targetId}`;
  const likeBtn = document.querySelector(`[data-like-btn="${cardId}"]`);
  const isLiked = likeBtn ? !!parseInt(likeBtn.dataset.reaction, 10) : !!alreadyLiked;
  if (!isLiked) reactFeed(targetType, targetId, 1);
  else heartBurst(cardId, 1); // já tem reacção — só mostra a animação, sem alterar
}

async function shareFeed(targetType, targetId) {
  if (!Session.isLoggedIn()) { go('login.html'); return; }
  try {
    const r = await api.post(`/feed/${targetType}/${targetId}/share`, {});
    const { shareCount } = r?.data || {};
    const cardId = `feed-${targetType}-${targetId}`;
    document.querySelectorAll(`[data-share-count="${cardId}"]`).forEach(el => el.textContent = shareCount || '');
    toast('Partilhado no seu feed.', 'ok');
  } catch (e) { toast(apiErrorMessage(e), 'err'); }
}

// ─── FOLHA DE PARTILHA ("Partilhar no feed" + apps externas) ────────
// Estilo Facebook/Instagram: repartilhar dentro do Sokofy no topo, e
// por baixo uma fila de destinos externos (WhatsApp, Messenger, copiar
// ligação, mais opções via partilha nativa do telefone).
function shareTargetUrl(targetType, targetId, extra = {}) {
  const base = window.BZ_PUBLIC_ORIGIN;
  if (targetType === 'PRODUCT') return `${base}/product/${encodeURIComponent(extra.slug || targetId)}`;
  if (targetType === 'ANNOUNCEMENT') return `${base}/home.html?announcement=${targetId}`;
  return `${base}/reels.html?reel=${targetId}`;
}
function openShareSheet(targetType, targetId, opts = {}) {
  const title = opts.title || 'Sokofy';
  const url = opts.url || shareTargetUrl(targetType, targetId, opts);
  const text = opts.text || `${title} — vê no Sokofy!`;
  const canRepost = Session.isLoggedIn() && opts.allowRepost !== false;
  window._bzShareCtx = { title, url };
  let root = document.getElementById('share-sheet-root');
  const wasClosed = !root;
  if (!root) { root = document.createElement('div'); root.id = 'share-sheet-root'; document.body.appendChild(root); }
  root.innerHTML = `
    <div class="cmts-bd" id="share-sheet-bd" onclick="if(event.target===this)closeShareSheet()">
      <div class="cmts-sheet" style="max-height:none">
        <div class="cmts-hd"><b>Partilhar</b><button class="modal-x" onclick="closeShareSheet()">${icon('close', 18, 2)}</button></div>
        <div class="u-pad-16">
          ${Session.isLoggedIn() ? `
          <button class="btn btn-soft btn-block" style="margin-bottom:10px;justify-content:flex-start;gap:10px" onclick="closeShareSheet();setTimeout(()=>bzSendToChats(window._bzShareCtx),90)">
            ${icon('send', 18, 2)} Enviar a um amigo no Sokofy
          </button>` : ''}
          ${canRepost ? `
          <button class="btn btn-soft btn-block" style="margin-bottom:14px;justify-content:flex-start;gap:10px" onclick="shareFeed('${targetType}','${targetId}');closeShareSheet()">
            ${icon('share', 18, 2)} Partilhar no feed do Sokofy
          </button>` : ''}
          <div style="display:flex;gap:18px;overflow-x:auto;padding-bottom:4px">
            <a class="share-ext-btn" href="${waLink(text + '\n' + url)}" target="_blank" rel="noopener">
              <span class="share-ext-ico" style="background:var(--ac-37-211-102)">${icon('chat', 20, 2)}</span><span>WhatsApp</span>
            </a>
            <a class="share-ext-btn" href="fb-messenger://share?link=${encodeURIComponent(url)}" onclick="setTimeout(()=>{window.location='${url}'},600)">
              <span class="share-ext-ico" style="background:#0084FF">${icon('send', 20, 2)}</span><span>Messenger</span>
            </a>
            <button type="button" class="share-ext-btn" onclick="copyShareLink('${url.replace(/'/g, "\\'")}')">
              <span class="share-ext-ico" style="background:var(--t4)">${icon('link', 20, 2)}</span><span>Copiar link</span>
            </button>
            <a class="share-ext-btn" href="https://t.me/share/url?url=${encodeURIComponent(url)}&text=${encodeURIComponent(text)}" target="_blank" rel="noopener">
              <span class="share-ext-ico" style="background:var(--b-600)">${icon('send', 20, 2)}</span><span>Telegram</span>
            </a>
            <a class="share-ext-btn" href="sms:?&body=${encodeURIComponent(text + ' ' + url)}">
              <span class="share-ext-ico" style="background:var(--c-500)">${icon('chat', 20, 2)}</span><span>SMS</span>
            </a>
            <a class="share-ext-btn" href="mailto:?subject=${encodeURIComponent(title)}&body=${encodeURIComponent(text + '\n' + url)}">
              <span class="share-ext-ico" style="background:var(--a-600)">${icon('envelope', 20, 2)}</span><span>E-mail</span>
            </a>
          </div>
        </div>
      </div>
    </div>`;
  if (wasClosed) _bzOpenOverlay();
}
function closeShareSheet() {
  const had = document.getElementById('share-sheet-root');
  had?.remove();
  if (had) _bzConsumeOverlayGuard();
}
async function copyShareLink(url) {
  try { const ok = await BazaresWeb.copyToClipboard(url); if(!ok) throw new Error(); toast('Ligação copiada.', 'ok'); }
  catch { toast('Não foi possível copiar.', 'err'); }
  closeShareSheet();
}
// ═══ Menu ⋮ do cabeçalho — existe em TODAS as páginas ═══════════════════════
// Três camadas, de cima para baixo: (1) acções da própria página, registadas por ela
// (Bazares.PageMenu.register) porque precisam do estado da página; (2) atalhos
// lógicos para a página onde estás (BZ_PM_PAGES); (3) o que serve em qualquer lado
// (início, pesquisar, partilhar, copiar ligação, atualizar, tema, definições).
Bazares.PageMenu = { _reg: {}, register(page, fn) { this._reg[page] = fn; } };
let _bzPmRuns = [];
function _bzPmGo(page, params) { const f = () => go(page, params || {}); f.pg = page; return f; }
function _bzPmMyShop() { const b = Session.user && Session.user.bazar; return b ? { id: b.slug || b.id } : null; }
const BZ_PM_ADMIN = [
  { ico: 'grid', label: 'Painel de administração', run: _bzPmGo('admin.html') },
  { ico: 'users', label: 'Utilizadores', run: _bzPmGo('admin-users.html') },
  { ico: 'flag', label: 'Denúncias', run: _bzPmGo('admin-denuncias.html') },
  { ico: 'box', label: 'Produtos', run: _bzPmGo('admin-products.html') },
  { ico: 'cart', label: 'Encomendas', run: _bzPmGo('admin-orders.html') },
  { ico: 'wallet', label: 'Carteiras e finanças', run: _bzPmGo('admin-finance.html') },
  { ico: 'pulse', label: 'Monitorização', run: _bzPmGo('admin-monitoring.html') }
];
const BZ_PM_LEGAL = [
  { ico: 'support', label: 'Ajuda e suporte', run: _bzPmGo('support.html') },
  { ico: 'clipboard', label: 'Termos de utilização', run: _bzPmGo('terms.html') },
  { ico: 'lock', label: 'Privacidade', run: _bzPmGo('privacy.html') },
  { ico: 'rotateLeft', label: 'Política de reembolsos', run: _bzPmGo('refund-policy.html') }
];
const BZ_PM_SELL = () => [
  { ico: 'box', label: 'Publicar produto', run: _bzPmGo('novoproduto.html') },
  { ico: 'folder', label: 'Os meus rascunhos', run: _bzPmGo('rascunhos.html') },
  ...(_bzPmMyShop() ? [{ ico: 'store', label: 'Ver a minha loja', run: _bzPmGo('bazar.html', _bzPmMyShop()) }] : [{ ico: 'store', label: 'Criar a minha loja', run: _bzPmGo('my-bazar.html') }])
];
const BZ_PM_PAGES = {
  'home.html': () => [
    { ico: 'plus', label: 'Criar publicação', run: _bzPmGo('anuncio.html') },
    { ico: 'camera', label: 'Criar história', run: _bzPmGo('historia.html') },
    { ico: 'video', label: 'Criar reel', run: _bzPmGo('newreels.html') },
    { ico: 'box', label: 'Publicar produto', run: _bzPmGo('novoproduto.html') },
    { ico: 'bookmark', label: 'Guardados', run: _bzPmGo('favorites.html') },
    { ico: 'users', label: 'Amigos', run: _bzPmGo('amigos.html') },
    { ico: 'store', label: 'Descobrir lojas', run: _bzPmGo('bazars.html') },
    { ico: 'compass', label: 'Explorar', run: _bzPmGo('explorar.html') }
  ],
  'explorar.html': () => [
    { ico: 'video', label: 'Ver vídeos', run: _bzPmGo('reels.html') },
    { ico: 'store', label: 'Lojas', run: _bzPmGo('bazars.html') },
    { ico: 'trophy', label: 'Ranking de lojas', run: _bzPmGo('ranking.html') },
    { ico: 'users', label: 'Comunidades', run: _bzPmGo('comunidades.html') },
    { ico: 'sliders', label: 'Comparar produtos', run: _bzPmGo('comparar.html') },
    { ico: 'bookmark', label: 'Guardados', run: _bzPmGo('favorites.html') }
  ],
  'bazars.html': () => [
    { ico: 'trophy', label: 'Ranking de lojas', run: _bzPmGo('ranking.html') },
    { ico: 'box', label: 'Explorar produtos', run: _bzPmGo('products.html') },
    { ico: 'plus', label: 'Criar a minha loja', run: _bzPmGo('my-bazar.html') }
  ],
  'ranking.html': () => [
    { ico: 'store', label: 'Todas as lojas', run: _bzPmGo('bazars.html') },
    { ico: 'box', label: 'Explorar produtos', run: _bzPmGo('products.html') }
  ],
  'category.html': () => [
    { ico: 'box', label: 'Todos os produtos', run: _bzPmGo('products.html') },
    { ico: 'sliders', label: 'Comparar produtos', run: _bzPmGo('comparar.html') },
    { ico: 'heart', label: 'Os meus favoritos', run: _bzPmGo('favorites.html') }
  ],
  'search.html': () => [
    { ico: 'clock', label: 'Limpar pesquisas recentes', run: () => { Bazares.RecentSearches.clear(); toast('Pesquisas recentes limpas.', 'ok'); } },
    { ico: 'box', label: 'Todos os produtos', run: _bzPmGo('products.html') }
  ],
  'hashtag.html': () => [
    { ico: 'compass', label: 'Explorar', run: _bzPmGo('explorar.html') },
    { ico: 'store', label: 'Lojas', run: _bzPmGo('bazars.html') }
  ],
  'favorites.html': () => [
    { ico: 'compass', label: 'Explorar', run: _bzPmGo('explorar.html') },
    { ico: 'box', label: 'Explorar produtos', run: _bzPmGo('products.html') },
    { ico: 'sliders', label: 'Comparar produtos', run: _bzPmGo('comparar.html') },
    { ico: 'cart', label: 'Ver o carrinho', run: _bzPmGo('cart.html') }
  ],
  'comparar.html': () => [
    { ico: 'box', label: 'Explorar produtos', run: _bzPmGo('products.html') },
    { ico: 'heart', label: 'Os meus favoritos', run: _bzPmGo('favorites.html') }
  ],
  'cart.html': () => [
    { ico: 'box', label: 'Continuar a comprar', run: _bzPmGo('products.html') },
    { ico: 'heart', label: 'Os meus favoritos', run: _bzPmGo('favorites.html') },
    { ico: 'clipboard', label: 'As minhas encomendas', run: _bzPmGo('my-orders.html') }
  ],
  'checkout.html': () => [
    { ico: 'cart', label: 'Voltar ao carrinho', run: _bzPmGo('cart.html') },
    { ico: 'support', label: 'Ajuda e suporte', run: _bzPmGo('support.html') }
  ],
  'my-orders.html': () => [
    { ico: 'box', label: 'Continuar a comprar', run: _bzPmGo('products.html') },
    { ico: 'wallet', label: 'Carteira', run: _bzPmGo('wallet.html') },
    { ico: 'support', label: 'Problema com uma encomenda?', run: _bzPmGo('support.html') }
  ],
  'order-detail.html': () => [
    { ico: 'clipboard', label: 'Todas as encomendas', run: _bzPmGo('my-orders.html') },
    { ico: 'support', label: 'Ajuda e suporte', run: _bzPmGo('support.html') }
  ],
  'notifications.html': () => [
    { ico: 'settings', label: 'Definições de notificações', run: _bzPmGo('settings.html') }
  ],
  'chat.html': () => [
    { ico: 'users', label: 'Amigos e pedidos', run: _bzPmGo('amigos.html') },
    { ico: 'settings', label: 'Definições de mensagens', run: _bzPmGo('settings.html') }
  ],
  'amigos.html': () => [
    { ico: 'chat', label: 'Mensagens', run: _bzPmGo('chat.html') },
    { ico: 'search', label: 'Procurar pessoas', run: _bzPmGo('search.html') }
  ],
  'comunidades.html': () => [
    { ico: 'plus', label: 'Criar comunidade', run: _bzPmGo('nova-comunidade.html') },
    { ico: 'compass', label: 'Explorar', run: _bzPmGo('explorar.html') },
    { ico: 'store', label: 'Lojas', run: _bzPmGo('bazars.html') }
  ],
  'comunidade.html': () => [
    { ico: 'users', label: 'Todas as comunidades', run: _bzPmGo('comunidades.html') }
  ],
  'nova-comunidade.html': () => [
    { ico: 'users', label: 'Comunidades', run: _bzPmGo('comunidades.html') }
  ],
  'wallet.html': () => [
    { ico: 'clock', label: 'Histórico de movimentos', run: _bzPmGo('wallet-history.html') },
    { ico: 'pulse', label: 'Finanças', run: _bzPmGo('finance.html') },
    { ico: 'star', label: 'Premium', run: _bzPmGo('premium.html') }
  ],
  'wallet-history.html': () => [
    { ico: 'wallet', label: 'Carteira', run: _bzPmGo('wallet.html') },
    { ico: 'pulse', label: 'Finanças', run: _bzPmGo('finance.html') }
  ],
  'finance.html': () => [
    { ico: 'wallet', label: 'Carteira', run: _bzPmGo('wallet.html') },
    { ico: 'clock', label: 'Histórico de movimentos', run: _bzPmGo('wallet-history.html') }
  ],
  'premium.html': () => [
    { ico: 'wallet', label: 'Carteira', run: _bzPmGo('wallet.html') },
    { ico: 'support', label: 'Ajuda e suporte', run: _bzPmGo('support.html') }
  ],
  'referrals.html': () => [
    { ico: 'wallet', label: 'Carteira', run: _bzPmGo('wallet.html') },
    { ico: 'star', label: 'Premium', run: _bzPmGo('premium.html') }
  ],
  'my-bazar.html': () => [
    { ico: 'box', label: 'Publicar produto', run: _bzPmGo('novoproduto.html') },
    { ico: 'folder', label: 'Os meus produtos', run: _bzPmGo('my-products.html') },
    { ico: 'pulse', label: 'Painel de vendas', run: _bzPmGo('dashboard.html') },
    ...(_bzPmMyShop() ? [{ ico: 'store', label: 'Ver a loja como cliente', run: _bzPmGo('bazar.html', _bzPmMyShop()) }] : [])
  ],
  'my-products.html': BZ_PM_SELL,
  'novoproduto.html': () => [
    { ico: 'folder', label: 'Os meus rascunhos', run: _bzPmGo('rascunhos.html') },
    { ico: 'box', label: 'Os meus produtos', run: _bzPmGo('my-products.html') },
    { ico: 'clipboard', label: 'Regras para vendedores', run: _bzPmGo('seller-guidelines.html') }
  ],
  'anuncio.html': BZ_PM_SELL,
  'anuncios.html': BZ_PM_SELL,
  'newreels.html': BZ_PM_SELL,
  'historia.html': BZ_PM_SELL,
  'rascunhos.html': () => [
    { ico: 'box', label: 'Publicar produto', run: _bzPmGo('novoproduto.html') },
    { ico: 'plus', label: 'Criar publicação', run: _bzPmGo('anuncio.html') }
  ],
  'meufeed.html': () => [
    { ico: 'plus', label: 'Criar publicação', run: _bzPmGo('anuncio.html') },
    { ico: 'pulse', label: 'Painel de vendas', run: _bzPmGo('dashboard.html') },
    ...(_bzPmMyShop() ? [{ ico: 'store', label: 'Ver a loja como cliente', run: _bzPmGo('bazar.html', _bzPmMyShop()) }] : [])
  ],
  'dashboard.html': () => [
    { ico: 'box', label: 'Os meus produtos', run: _bzPmGo('my-products.html') },
    { ico: 'plus', label: 'Publicar produto', run: _bzPmGo('novoproduto.html') },
    { ico: 'wallet', label: 'Carteira', run: _bzPmGo('wallet.html') }
  ],
  'reels.html': () => [
    { ico: 'video', label: 'Criar reel', run: _bzPmGo('newreels.html') },
    { ico: 'bookmark', label: 'Guardados', run: _bzPmGo('favorites.html') },
    { ico: 'store', label: 'Lojas', run: _bzPmGo('bazars.html') }
  ],
  'settings.html': () => [
    { ico: 'support', label: 'Ajuda e suporte', run: _bzPmGo('support.html') },
    { ico: 'lock', label: 'Privacidade', run: _bzPmGo('privacy.html') },
    { ico: 'logout', label: 'Terminar sessão', danger: true, run: () => doLogout() }
  ],
  'menu.html': () => [{ ico: 'support', label: 'Ajuda e suporte', run: _bzPmGo('support.html') }],
  'mais.html': () => [{ ico: 'support', label: 'Ajuda e suporte', run: _bzPmGo('support.html') }],
  'support.html': () => BZ_PM_LEGAL.filter(i => i.label !== 'Ajuda e suporte'),
  'terms.html': () => BZ_PM_LEGAL.filter(i => i.label !== 'Termos de utilização'),
  'privacy.html': () => BZ_PM_LEGAL.filter(i => i.label !== 'Privacidade'),
  'refund-policy.html': () => BZ_PM_LEGAL.filter(i => i.label !== 'Política de reembolsos'),
  'seller-guidelines.html': () => [{ ico: 'box', label: 'Publicar produto', run: _bzPmGo('novoproduto.html') }, ...BZ_PM_LEGAL.slice(0, 2)]
};
// Páginas onde partilhar/copiar a ligação não faz sentido (privadas, de pagamento ou de entrada)
const BZ_PM_NOSHARE = /^(login|register|forgot-password|verify-email|checkout|cart|wallet|wallet-history|finance|settings|order-detail|my-orders|notifications|chat|menu|mais|premium|referrals|dashboard|rascunhos|404)\.html$|^admin/;
function bzPageMenuItems() {
  const page = (location.pathname.split('/').pop() || 'index.html');
  const user = Session.user;
  const params = Object.fromEntries(new URLSearchParams(location.search));
  const specific = [];
  try { const f = Bazares.PageMenu._reg[page]; if (f) specific.push(...(f() || [])); } catch (e) { /* o menu nunca parte a página */ }
  let ctx = [];
  try { const f = /^admin/.test(page) ? () => BZ_PM_ADMIN.filter(i => i.run.pg !== page) : BZ_PM_PAGES[page]; if (f) ctx = f() || []; } catch (e) {}
  const common = [];
  if (!user) {
    common.push({ ico: 'user', label: 'Entrar', run: _bzPmGo('login.html') });
    common.push({ ico: 'userPlus', label: 'Criar conta', run: _bzPmGo('register.html') });
  } else if (page !== 'home.html') {
    common.push({ ico: 'home', label: 'Início', run: _bzPmGo('home.html') });
  }
  if (page !== 'search.html') common.push({ ico: 'search', label: 'Pesquisar', run: _bzPmGo('search.html') });
  if (!BZ_PM_NOSHARE.test(page)) {
    const link = buildShareUrl(page, params);
    const title = String(document.title || 'Sokofy').split(' — ')[0];
    common.push({ ico: 'share', label: 'Partilhar esta página', run: () => openShareSheet('TEXT', null, { title, url: link, allowRepost: false }) });
    common.push({ ico: 'link', label: 'Copiar ligação', run: () => copyToClipboard(link) });
  }
  common.push({ ico: 'refresh', label: 'Atualizar página', run: () => location.reload() });
  const dark = document.documentElement.getAttribute('data-theme') === 'dark';
  common.push({ ico: 'moon', label: dark ? 'Modo claro' : 'Modo escuro', run: () => toggleDark() });
  if (user && page !== 'settings.html') common.push({ ico: 'settings', label: 'Definições', run: _bzPmGo('settings.html') });
  return [specific, ctx, common].filter(g => g.length);
}
function openPageMenu() {
  const groups = bzPageMenuItems();
  _bzPmRuns = [];
  const title = String(document.title || 'Sokofy').split(' — ')[0] || 'Menu';
  const body = groups.map(g => g.map(it => `<button type="button" class="sheet-item${it.danger ? ' sheet-item--danger' : ''}" onclick="_bzPmRun(${_bzPmRuns.push(it.run) - 1})">${icon(it.ico || 'chevronRight', 19, 1.8)} ${esc(it.label)}</button>`).join('')).join('<div class="sheet-divider"></div>');
  Bazares.Sheet.open(`<div class="modal-hd"><h3>${esc(title)}</h3><button class="modal-x" onclick="closeModal()">${icon('close', 18, 2)}</button></div><div class="sheet-list">${body}</div>`);
}
function _bzPmRun(i) {
  const f = _bzPmRuns[i];
  closeModal();
  if (typeof f === 'function') setTimeout(() => { try { f(); } catch (e) { toast('Não foi possível abrir isto agora.', 'err'); } }, 140);
}

function nativeShare(title, text, url) {
  BazaresWeb.share({ title, text, url });
  closeShareSheet();
}

// ─── COMENTÁRIOS — modal partilhado (produtos, posts e reels) ────
// Ecrã cheio ao estilo Facebook: lista com gosto + resposta por
// comentário (thread de 1 nível), apagar (autor ou dono da publicação)
// e um campo de escrita fixo em baixo. Usado por home.html, reels.html,
// newreels.html, anuncios.html e product.html — uma só implementação.
let _cmModal = { targetType: null, targetId: null, replyTo: null, isOwner: false, onCountChange: null, sort: 'top', myReaction: 0 };

function cmtsSkeletonHtml() {
  const row = (w1, w2) => `<div class="cmt-row cmt-skel"><span class="skel cmt-skel-av"></span><div class="cmt-skel-body"><span class="skel" style="width:${w1}%"></span><span class="skel" style="width:${w2}%"></span></div></div>`;
  return row(46, 82) + row(38, 64) + row(52, 74) + row(34, 58);
}
function cmtsReducedMotion() {
  try { return matchMedia('(prefers-reduced-motion:reduce)').matches || document.documentElement.hasAttribute('data-motion-reduced'); } catch (e) { return false; }
}
function openCommentsModal(targetType, targetId, opts = {}) {
  const cardId = `feed-${targetType}-${targetId}`;
  // Se o cartão já estiver na página por trás do modal, lê a reacção
  // actual dele para a barra de "Reações rápidas" abrir já assinalada.
  const existingBtn = document.querySelector(`[data-like-btn="${cardId}"]`);
  const myReaction = opts.myReaction != null ? opts.myReaction : Number(existingBtn?.dataset.reaction || 0);
  _cmModal = { targetType, targetId, replyTo: null, isOwner: !!opts.isOwner, onCountChange: opts.onCountChange || null, sort: 'top', myReaction };
  const loggedIn = Session.isLoggedIn();
  let root = document.getElementById('cmts-root');
  // só arma o botão voltar na abertura real — trocar de publicação com a folha já aberta não deve empilhar outra entrada.
  // Se a folha estava a meio da animação de fecho, a entrada de histórico já foi consumida: conta como abertura nova.
  const wasClosed = !root || root.dataset.closing === '1';
  if (!root) { root = document.createElement('div'); root.id = 'cmts-root'; document.body.appendChild(root); }
  root.dataset.closing = '';
  root.classList.remove('is-closing');
  root.innerHTML = `
    <div class="cmts-bd" id="cmts-bd" onclick="if(event.target===this)closeCommentsModal()">
      <div class="cmts-sheet" role="dialog" aria-modal="true" aria-label="Comentários">
        <div class="cmts-grab" id="cmts-grab">
          <span class="cmts-drag"></span>
          <div class="cmts-hd">
            <b>Comentários</b><span class="cmts-count-badge" id="cmts-count-badge" aria-live="polite">·</span>
            <button class="cmts-close" type="button" aria-label="Fechar comentários" onclick="closeCommentsModal()">${icon('close', 18, 2.2)}</button>
          </div>
        </div>
        <div class="cmts-tabs" role="tablist" aria-label="Ordenar comentários">
          <button type="button" role="tab" class="cmts-tab on" id="cmts-tab-top" onclick="setCommentsSort('top')">Mais relevantes</button>
          <button type="button" role="tab" class="cmts-tab" id="cmts-tab-recent" onclick="setCommentsSort('recent')">Mais recentes</button>
        </div>
        <div id="cmts-list" class="cmts-list" aria-busy="true">${cmtsSkeletonHtml()}</div>
        ${loggedIn ? `
        <div class="cmts-foot">
          <div class="cmts-quick">
            <span class="cmts-quick-label">Reagir</span>
            <div class="cmts-quick-row" id="cmts-quick-row">${reactionQuickRowHtml(targetType, targetId, myReaction)}</div>
          </div>
          <div id="cmts-replyto" class="cmts-replyto" style="display:none"></div>
          <div class="cmts-input-bar">
            ${avatar(Session.user?.name, 34, Session.user?.avatarUrl || null)}
            <div class="cmts-field">
              <input id="cmts-input" placeholder="Escreva um comentário…" maxlength="500" enterkeyhint="send" autocomplete="off"
                oninput="cmtsInputChanged(this)"
                onkeydown="if(event.key==='Enter'){event.preventDefault();submitModalComment();}">
              <span class="cmts-counter" id="cmts-counter" aria-hidden="true"></span>
            </div>
            <button type="button" class="cmts-send" id="cmts-send-btn" title="Enviar" aria-label="Enviar comentário" disabled onclick="submitModalComment()">${icon('send', 19, 2.2)}</button>
          </div>
        </div>` : `
        <div class="cmts-foot cmts-foot--guest">
          <button class="btn btn-primary btn-block" onclick="go('login.html')">Iniciar sessão para comentar</button>
        </div>`}
      </div>
    </div>`;
  if (loggedIn) { const input = document.getElementById('cmts-input'); if (input) attachMentionAutocomplete(input); }
  cmtsInitDrag();
  refreshCommentsModal();
  if (wasClosed) _bzOpenOverlay();
}
// Botão de enviar só activo com texto; contador aparece perto do limite.
function cmtsInputChanged(input) {
  const btn = document.getElementById('cmts-send-btn');
  const n = (input.value || '').trim().length;
  if (btn && !_submittingComment) { btn.disabled = n === 0; btn.classList.toggle('ready', n > 0); }
  const c = document.getElementById('cmts-counter');
  if (c) { const len = input.value.length; c.textContent = len >= 400 ? `${len}/500` : ''; c.classList.toggle('warn', len >= 480); }
}
// Arrastar o cabeçalho para baixo fecha a folha (gesto normal de bottom sheet).
function cmtsInitDrag() {
  const grab = document.getElementById('cmts-grab');
  const sheet = document.querySelector('#cmts-root .cmts-sheet');
  if (!grab || !sheet) return;
  let y0 = 0, dy = 0, t0 = 0, active = false;
  grab.addEventListener('touchstart', e => {
    if (e.touches.length !== 1) return;
    active = true; y0 = e.touches[0].clientY; dy = 0; t0 = Date.now();
    sheet.style.transition = 'none';
  }, { passive: true });
  grab.addEventListener('touchmove', e => {
    if (!active) return;
    dy = Math.max(0, e.touches[0].clientY - y0);
    sheet.style.transform = `translateY(${dy}px)`;
  }, { passive: true });
  const end = () => {
    if (!active) return;
    active = false;
    const fast = dy > 40 && (Date.now() - t0) < 220;
    sheet.style.transition = '';
    if (dy > 110 || fast) { sheet.style.transform = ''; closeCommentsModal(); }
    else sheet.style.transform = '';
  };
  grab.addEventListener('touchend', end, { passive: true });
  grab.addEventListener('touchcancel', end, { passive: true });
}
function closeCommentsModal() {
  const had = document.getElementById('cmts-root');
  _cmModal = { targetType: null, targetId: null, replyTo: null, isOwner: false, onCountChange: null, sort: 'top', myReaction: 0 };
  if (!had) return;
  const finish = () => { if (had.dataset.closing === '1') had.remove(); };
  had.dataset.closing = '1';
  if (cmtsReducedMotion()) finish();
  else { had.classList.add('is-closing'); setTimeout(finish, 200); }
  _bzConsumeOverlayGuard();
}
function setCommentsSort(mode) {
  if (_cmModal.sort === mode) return;
  _cmModal.sort = mode;
  document.getElementById('cmts-tab-top')?.classList.toggle('on', mode === 'top');
  document.getElementById('cmts-tab-recent')?.classList.toggle('on', mode === 'recent');
  refreshCommentsModal();
}
// ─── "Reações rápidas" — as 7 reacções (mesmas de feedReactionBar),
// para reagir à publicação sem sair da folha de comentários. Reutiliza
// reactFeed(), que já actualiza sozinho o cartão por trás do modal.
function reactionQuickRowHtml(targetType, targetId, myReaction) {
  return REACTIONS.map(r => `
    <button type="button" class="cmts-qr-btn${myReaction === r.value ? ' on' : ''}" id="cmts-qr-${r.value}"
      style="background:${r.color}1F" title="${r.label}"
      onclick="modalPickReaction('${targetType}','${targetId}',${r.value})">
      <span class="rx-emoji rx-anim-${r.value}" style="font-size:20px">${reactionGlyphInner(r, 19)}</span>
    </button>`).join('');
}
async function modalPickReaction(targetType, targetId, value) {
  if (!Session.isLoggedIn()) { go('login.html'); return; }
  const already = _cmModal.myReaction === value;
  const res = await reactFeed(targetType, targetId, already ? 0 : value); // toque na já-escolhida remove
  const applied = already ? 0 : (res?.myReaction ?? value);
  _cmModal.myReaction = applied;
  document.querySelectorAll('#cmts-quick-row .cmts-qr-btn').forEach(b => b.classList.remove('on'));
  if (applied) document.getElementById(`cmts-qr-${applied}`)?.classList.add('on');
}
async function refreshCommentsModal() {
  const list = document.getElementById('cmts-list');
  const badge = document.getElementById('cmts-count-badge');
  if (!list || !_cmModal.targetId) return;
  try {
    const r = await api.get(`/feed/${_cmModal.targetType}/${_cmModal.targetId}/comments`, { limit: 50 });
    let comments = r?.data?.comments || [];
    if (_cmModal.sort === 'recent') {
      comments = [...comments].sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0));
    }
    const total = comments.reduce((s, c) => s + 1 + (c.replyCount || 0), 0);
    if (badge) badge.textContent = total;
    list.setAttribute('aria-busy', 'false');
    list.innerHTML = comments.length ? comments.map(c => cmtModalRowHtml(c, false)).join('') : `
      <div class="cmts-empty">
        <div class="cmts-empty-ico">${icon('chat', 28, 1.8)}</div>
        <h3>Ainda sem comentários</h3>
        <p>Comece a conversa — seja o primeiro a comentar.</p>
        ${Session.isLoggedIn() ? `<button type="button" class="btn btn-soft btn-sm" onclick="document.getElementById('cmts-input')?.focus()">Escrever comentário</button>` : ''}
      </div>`;
    if (_cmModal.onCountChange) _cmModal.onCountChange(total);
  } catch {
    list.setAttribute('aria-busy', 'false');
    if (badge) badge.textContent = '·';
    list.innerHTML = `<div class="cmts-empty"><div class="cmts-empty-ico">${icon('chat', 28, 1.8)}</div><h3>Não foi possível carregar</h3><p>Verifique a ligação e tente outra vez.</p><button type="button" class="btn btn-soft btn-sm" onclick="document.getElementById('cmts-list').innerHTML=cmtsSkeletonHtml();refreshCommentsModal()">Tentar de novo</button></div>`;
  }
}
function cmtModalRowHtml(c, isReply) {
  const replies = c.replies || [];
  // String() nos dois lados: se um vier como número e o outro como
  // texto (ou vice-versa), "===" dava sempre falso ou, pior, os dois
  // por acaso vazios/undefined dava "true" por engano — e via-se
  // exactamente o sintoma reportado: o botão "Editar" a aparecer no
  // comentário de outra pessoa. Isto é só a barreira visual; a
  // verdadeira fronteira tem de estar no servidor (ver nota mais
  // abaixo em editModalComment/saveModalComment).
  const isMine = Session.user && String(c.userId) === String(Session.user.id);
  const canDelete = Session.user && (isMine || _cmModal.isOwner);
  const extraReplies = (c.replyCount || 0) - replies.length;
  return `
  <div class="cmt-row${isReply ? ' is-reply' : ''}" id="cmt-${c.id}" data-cmt-owner="${esc(String(c.userId ?? ''))}">
    <div class="cmt-avatar">${avatar(c.user?.name, isReply ? 28 : 36, c.user?.avatarUrl || null)}</div>
    <div class="cmt-body">
      <div class="cmt-bubble">
      <div class="cmt-name-line"><span class="cmt-name">${esc(c.user?.name || '')}</span>${c.user?.role && ROLE_BADGE_ROLES.includes(c.user.role) && ROLE_LABEL[c.user.role] ? `<span class="cmt-role-badge cmt-role-badge--${c.user.role.toLowerCase()}">${ROLE_LABEL[c.user.role]}</span>` : ''}</div>
      <p class="cmt-text" id="cmt-text-${c.id}">${escWithMentions(c.text)}${c.editedAt ? ` <span style="color:var(--t4);font-size:11px">(editado)</span>` : ''}</p>
      </div>
      <div class="cmt-meta">
        <span>${c.createdAt ? timeAgo(c.createdAt) : ''}</span>
        ${Session.isLoggedIn() ? `<button type="button" onclick="replyToModalComment('${isReply ? (c.parentId || c.id) : c.id}','${escJsAttr(c.user?.name || '')}')">Responder</button>` : ''}
        ${isMine ? `<button type="button" onclick="editModalComment('${c.id}')">Editar</button>` : ''}
        ${canDelete ? `<button type="button" onclick="deleteModalComment('${c.id}')">Apagar</button>` : ''}
      </div>
      ${(!isReply && replies.length) ? `
      <div class="cmt-replies" id="cmt-replies-${c.id}">${replies.map(r => cmtModalRowHtml(r, true)).join('')}</div>
      ${extraReplies > 0 ? `<button type="button" class="cmt-replies-toggle" onclick="loadMoreReplies('${c.id}',this)">Ver mais ${extraReplies} resposta${extraReplies === 1 ? '' : 's'}</button>` : ''}
      ` : ''}
    </div>
    <button type="button" class="cmt-like${c.likedByMe ? ' liked' : ''}" data-cmt-like="${c.id}" aria-label="Gostar do comentário" onclick="toggleModalCommentLike('${c.id}')">
      ${c.likedByMe ? `<svg viewBox="0 0 24 24" fill="currentColor" stroke="none" width="15" height="15">${ICONS.heart}</svg>` : `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="15" height="15">${ICONS.heart}</svg>`}
      <span data-cmt-like-count="${c.id}">${c.likeCount || ''}</span>
    </button>
  </div>`;
}
function editModalComment(commentId) {
  const p = document.getElementById(`cmt-text-${commentId}`);
  if (!p) return;
  // Segunda confirmação, mesmo que o botão só devesse aparecer para o
  // dono — se por algum motivo (fila desactualizada, HTML antigo em
  // cache) chegar aqui sem ser o dono, corta já em vez de deixar
  // editar e o servidor rejeitar só mais tarde de forma confusa.
  const row = document.getElementById(`cmt-${commentId}`);
  if (!Session.user || row?.dataset.cmtOwner !== String(Session.user.id)) {
    toast('Só pode editar os seus próprios comentários.', 'err');
    return;
  }
  const current = p.firstChild?.textContent || '';
  p.innerHTML = `<textarea id="cmt-edit-${commentId}" maxlength="500" rows="2" style="width:100%;font:inherit;padding:6px 8px;border:1px solid var(--brd);border-radius:var(--r);resize:vertical">${esc(current)}</textarea>
    <div style="display:flex;gap:8px;margin-top:6px">
      <button type="button" class="btn btn-primary btn-xs" onclick="saveModalComment('${commentId}')">Guardar</button>
      <button type="button" class="btn btn-ghost btn-xs" onclick="refreshCommentsModal()">Cancelar</button>
    </div>`;
  attachMentionAutocomplete(document.getElementById(`cmt-edit-${commentId}`));
}
async function saveModalComment(commentId) {
  const row = document.getElementById(`cmt-${commentId}`);
  if (!Session.user || row?.dataset.cmtOwner !== String(Session.user.id)) {
    toast('Só pode editar os seus próprios comentários.', 'err');
    refreshCommentsModal();
    return;
  }
  const ta = document.getElementById(`cmt-edit-${commentId}`);
  const text = ta?.value?.trim();
  if (!text) { toast('Escreva um comentário.', 'warn'); return; }
  try {
    await api.put(`/feed/comments/${commentId}`, { text });
    await refreshCommentsModal();
    toast('Comentário actualizado.', 'ok');
  } catch (e) { toast(apiErrorMessage(e), 'err'); }
}
async function loadMoreReplies(parentId, btn) {
  btn.textContent = 'A carregar...';
  try {
    const r = await api.get(`/feed/comments/${parentId}/replies`, { limit: 50 });
    const replies = r?.data?.replies || [];
    const wrap = document.getElementById(`cmt-replies-${parentId}`);
    if (wrap) wrap.innerHTML = replies.map(r2 => cmtModalRowHtml(r2, true)).join('');
    btn.remove();
  } catch (e) { toast(apiErrorMessage(e), 'err'); }
}
function replyToModalComment(commentId, name) {
  _cmModal.replyTo = { id: commentId, name };
  const bar = document.getElementById('cmts-replyto');
  const input = document.getElementById('cmts-input');
  if (bar) { bar.style.display = 'flex'; bar.innerHTML = `<span>A responder a <strong>${esc(name)}</strong></span><button type="button" aria-label="Cancelar resposta" onclick="cancelModalReply()">${icon('close', 14, 2.4)}</button>`; }
  if (input) { input.placeholder = `Responder a ${name}…`; input.focus(); }
}
function cancelModalReply() {
  _cmModal.replyTo = null;
  const bar = document.getElementById('cmts-replyto');
  const input = document.getElementById('cmts-input');
  if (bar) bar.style.display = 'none';
  if (input) input.placeholder = 'Escreva um comentário…';
}
async function toggleModalCommentLike(commentId) {
  if (!Session.isLoggedIn()) { go('login.html'); return; }
  const btn = document.querySelector(`[data-cmt-like="${commentId}"]`);
  const countEls = document.querySelectorAll(`[data-cmt-like-count="${commentId}"]`);
  const wasLiked = btn?.classList.contains('liked');
  const wasCount = parseInt(countEls[0]?.textContent, 10) || 0;

  const paint = (liked, count) => {
    if (btn) { btn.classList.toggle('liked', liked); btn.querySelector('svg')?.setAttribute('fill', liked ? 'currentColor' : 'none'); }
    countEls.forEach(el => el.textContent = count || '');
  };
  paint(!wasLiked, Math.max(0, wasCount + (wasLiked ? -1 : 1))); // aplica já — sem esperar pela rede

  try {
    const r = await api.post(`/feed/comments/${commentId}/like`, {});
    const { liked, likeCount } = r?.data || {};
    paint(liked, likeCount); // reconcilia com a resposta real
  } catch (e) {
    paint(wasLiked, wasCount); // repõe o estado anterior
    toast(apiErrorMessage(e), 'err');
  }
}
// IDs com apagar em curso (optimista + prazo de desfazer) — evita que um
// duplo toque no botão "Apagar" (o dedo desliza, o toast ainda não
// tapou o botão a tempo) dispare dois DELETE para o mesmo comentário:
// um imediato (o segundo toque já não encontra a linha original) e
// outro mais tarde quando o prazo de desfazer expira.
const _pendingCommentDeletes = new Set();
async function deleteModalComment(commentId) {
  if (_pendingCommentDeletes.has(commentId)) return;
  const row = document.getElementById(`cmt-${commentId}`);
  if (!row) return; // já removido (ou duplo toque) — nada a fazer
  _pendingCommentDeletes.add(commentId);

  const placeholder = document.createComment(`cmt-placeholder-${commentId}`);
  row.replaceWith(placeholder);

  Bazares.Undo.perform({
    message: 'Comentário removido.',
    onUndo: () => { _pendingCommentDeletes.delete(commentId); refreshCommentsModal(); },
    onCommit: async () => {
      try {
        placeholder.remove();
        await api.delete(`/feed/comments/${commentId}`);
        await refreshCommentsModal(); // actualiza a contagem total no cabeçalho
      } finally {
        _pendingCommentDeletes.delete(commentId);
      }
    }
  });
}
let _submittingComment = false;
async function submitModalComment() {
  if (_submittingComment) return; // protecção contra duplo-clique/Enter repetido — evita comentário duplicado
  const input = document.getElementById('cmts-input');
  const text = input?.value?.trim();
  if (!text || !_cmModal.targetId) return;
  const sendBtn = document.getElementById('cmts-send-btn');
  _submittingComment = true;
  if (input) input.disabled = true;
  if (sendBtn) { sendBtn.disabled = true; sendBtn.innerHTML = `<span class="spinner-inline"></span>`; }
  try {
    const body = { text };
    if (_cmModal.replyTo) body.parentId = _cmModal.replyTo.id;
    await api.post(`/feed/${_cmModal.targetType}/${_cmModal.targetId}/comments`, body);
    if (window.BzSfx) BzSfx.play('send');
    input.value = '';
    cmtsInputChanged(input);
    cancelModalReply();
    await refreshCommentsModal();
    const lst = document.getElementById('cmts-list');
    if (lst && _cmModal.sort === 'recent') lst.scrollTo({ top: 0, behavior: 'smooth' });
  } catch (e) { toast(apiErrorMessage(e), 'err'); } // texto escrito preserva-se no input, nada se perde
  finally {
    _submittingComment = false;
    if (input) { input.disabled = false; }
    if (sendBtn) { sendBtn.innerHTML = icon('send', 19, 2.2); sendBtn.disabled = !(input && input.value.trim()); }
  }
}

// Pré-visualização dos 2 últimos comentários directamente no cartão
// (ao estilo Facebook), sem ser preciso abrir a caixa de comentários.
// Pré-visualização dos 2 últimos comentários sob cada cartão.
// Antes: 1 pedido à API por cartão, todos de uma vez assim que a leva chegava (até 10 pedidos e 10
// escritas no DOM, muitas vezes a meio do scroll infinito). Agora: só pede quando o cartão está a
// ~500px do ecrã, no máximo 2 pedidos ao mesmo tempo, e em tempo livre (fora do caminho do scroll).
async function _cpLoadOne(it) {
    const cardId = `feed-${it.targetType}-${it.targetId}`;
    const el = document.getElementById(`${cardId}-preview`);
    if (!el) return;
    const bazarId = (it.product || it.announcement || it.reel)?.bazar?.id;
    const isOwner = it.isOwner != null ? !!it.isOwner : (bazarId && bazarId === window._myBazarId);
    try {
      const r = await api.get(`/feed/${it.targetType}/${it.targetId}/comments`, { limit: 2 });
      const comments = r?.data?.comments || [];
      if (!comments.length) return;
      el.innerHTML = comments.map(c => `
        <div style="font-size:13px;color:var(--t2);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;cursor:pointer" onclick="openCommentsModal('${it.targetType}','${it.targetId}',{isOwner:${!!isOwner}})">
          <strong style="color:var(--text)">${esc(c.user?.name || '')}</strong> ${escWithMentions(c.text)}
        </div>`).join('') +
        (it.commentCount > 2 ? `<button class="btn-ghost" style="background:none;border:none;padding:0;font-size:12px;color:var(--t4);cursor:pointer;font-weight:600" onclick="openCommentsModal('${it.targetType}','${it.targetId}',{isOwner:${!!isOwner}})">Ver todos os ${it.commentCount} comentários</button>` : '');
    } catch {}
}
const _cpQ = []; let _cpBusy = 0, _cpIO = null; const _cpItem = new WeakMap();
function _cpSchedule() { if (window.requestIdleCallback) requestIdleCallback(_cpPump, { timeout: 600 }); else setTimeout(_cpPump, 120); }
function _cpPump() {
  while (_cpBusy < 2 && _cpQ.length) {
    const it = _cpQ.shift(); _cpBusy++;
    _cpLoadOne(it).catch(() => {}).finally(() => { _cpBusy--; if (_cpQ.length) _cpSchedule(); });
  }
}
async function loadCommentPreviews(items) {
  const withComments = items.filter(it => (it.commentCount || 0) > 0);
  if (!withComments.length) return;
  if (!('IntersectionObserver' in window)) { await Promise.all(withComments.map(_cpLoadOne)); return; }
  if (!_cpIO) {
    _cpIO = new IntersectionObserver((entries) => {
      let any = false;
      entries.forEach((en) => {
        if (!en.isIntersecting) return;
        _cpIO.unobserve(en.target);
        const it = _cpItem.get(en.target);
        if (it) { _cpItem.delete(en.target); _cpQ.push(it); any = true; }
      });
      if (any) _cpSchedule();
    }, { rootMargin: '500px 0px' });
  }
  withComments.forEach((it) => {
    const el = document.getElementById(`feed-${it.targetType}-${it.targetId}-preview`);
    if (!el) return;
    _cpItem.set(el, it); _cpIO.observe(el);
  });
}

// ─── Histórias (24h) — módulo partilhado ───────────────────────────
// Ao estilo Instagram/TikTok: barra de anéis no topo + visualizador
// em ecrã inteiro. Suporta fotos e (quando o backend fornecer
// `videoUrl`) vídeos curtos — ver nota em publishStory().
// A faixa mistura histórias reais com lojas em destaque (para nunca
// ficar vazia): anel transparente por padrão, laranja só quando a
// loja tem uma história nova por ver.
let _storyGroups = [];
let _featuredBazars = [];
let _storyState = { groupIdx: 0, storyIdx: 0, timer: null };
let _storiesBarId = 'stories-bar';
let _storiesCanAdd = false;
function setStoriesCanAdd(v) { _storiesCanAdd = !!v; }

async function loadStories(barId = 'stories-bar') {
  _storiesBarId = barId;
  const bar = document.getElementById(barId);
  if (!bar) return;
  try {
    const r = await api.get('/stories');
    _storyGroups = r?.data?.groups || [];
  } catch { _storyGroups = []; }
  try {
    const rb = await api.get('/bazars', { limit: 12 });
    _featuredBazars = rb?.data?.bazars || [];
  } catch { _featuredBazars = []; }
  renderStoriesBar(barId);
}

function renderStoriesBar(barId = _storiesBarId) {
  const bar = document.getElementById(barId);
  if (!bar) return;

  // O grupo do próprio bazar (se tiver uma história activa) fica
  // representado pelo botão "A tua história", não repetido na lista.
  const myBazarId = window._myBazarId || null;
  const ownIdx = myBazarId ? _storyGroups.findIndex(g => g.bazar?.id === myBazarId) : -1;
  const others = _storyGroups.filter((g, i) => i !== ownIdx);
  const storyBazarIds = new Set(_storyGroups.map(g => g.bazar?.id).filter(Boolean));

  // Lojas em destaque sem história activa — completam a faixa com
  // anel transparente, para nunca deixar o espaço em branco.
  const extraStores = _featuredBazars.filter(b => b.id !== myBazarId && !storyBazarIds.has(b.id));

  // ── Cartões de história (estilo "cartão vertical" do Facebook) ──────
  // Cada loja é um cartão alto: a foto da própria história a toda a
  // largura, avatar com anel no canto (verde = por ver, cinzento = já
  // vista), nome por cima de uma sombra suave em baixo. Lojas sem
  // história activa ficam com um cartão de cor derivada do nome e o
  // logótipo ao centro, para a faixa nunca ficar vazia.
  const ringCls = state => state === 'unseen' ? 'sc-ring--new' : state === 'seen' ? 'sc-ring--seen' : 'sc-ring--none';
  const scHue = (name) => { let h = 0; const n = name || ''; for (let i = 0; i < n.length; i++) h = (h + n.charCodeAt(i) * (i + 3)) % 360; return h; };

  // O círculo mostra a FOTO da própria história (a primeira por ver, senão a
  // mais recente); só cai no logótipo da loja se a história for vídeo/sem foto.
  const storyCover = g => {
    const st = g.stories || [];
    const pick = st.find(x => !x.seen && x.imageUrl) || st.find(x => x.imageUrl) || null;
    return pick ? pick.imageUrl : null;
  };

  const storyCard = ({ name, logoUrl, coverUrl, state, onclick, verified = false, count = 0, sub = '', extra = '', owner = null, person = false }) => {
    if (owner && (owner.id || owner.bazar) && !logoUrl && !(owner.avatarUrl)) bzQueueOwnerAvatars();
    const hue = scHue(name);
    const media = coverUrl
      ? `<img class="sc-img" src="${esc(cldImg(coverUrl, 360))}" alt="" loading="lazy" decoding="async">`
      : `<div class="sc-fallback" style="--sc-h:${hue}">${logoUrl ? `<img class="sc-fallback-logo" src="${esc(cldImg(logoUrl, 200))}" alt="" loading="lazy" decoding="async">` : `<span class="sc-fallback-ico"${bzPhotoRefAttrs(owner, 34, 'sc')}>${icon('store', 34, 1.6)}</span>`}</div>`;
    return `
    <div class="sc-card ${coverUrl ? '' : 'sc-card--plain'} story-tile" onclick="${onclick}" aria-label="${esc(name || 'Loja')}${state === 'unseen' ? ' — história nova' : ''}">
      ${media}
      <span class="sc-scrim" aria-hidden="true"></span>
      <span class="sc-av ${ringCls(state)}"><span class="sc-av-in">${person ? avatar(Session.user?.name || name, 32, logoUrl || null) : storeAvatar(name, 32, logoUrl || null, false, owner)}</span>${verified ? `<i class="sc-tick" aria-label="Verificada">${icon('check', 8, 3.6)}</i>` : ''}</span>
      ${count > 1 ? `<span class="sc-count">${count}</span>` : ''}
      <span class="sc-meta"><span class="sc-name">${esc(name || '')}</span>${sub ? `<span class="sc-sub">${esc(sub)}</span>` : ''}</span>
      ${extra}
    </div>`;
  };

  // Cartão "Criar história" / "A sua história"
  let ownTile = '';
  if (_storiesCanAdd) {
    const myPhoto = userPhoto(Session.user);
    if (ownIdx > -1) {
      const g = _storyGroups[ownIdx];
      ownTile = storyCard({
        name: 'A sua história',
        person: true,
        logoUrl: myPhoto,
        coverUrl: storyCover(g),
        state: g.hasUnseen ? 'unseen' : 'seen',
        onclick: `openStoryViewer(${ownIdx},'${barId}')`,
        count: (g.stories || []).length,
        extra: `<button type="button" class="sc-plus sc-plus--corner" aria-label="Adicionar outra história" onclick="event.stopPropagation();go('historia.html')">${icon('plus', 14, 3)}</button>`
      });
    } else {
      ownTile = `
    <div class="sc-card sc-card--add story-tile" onclick="go('historia.html')" aria-label="Criar história">
      <div class="sc-add-media">
        ${myPhoto
          ? `<img class="sc-img" src="${esc(cldImg(myPhoto, 360))}" alt="" loading="lazy" decoding="async">`
          : `<div class="sc-add-initial">${esc((Session.user?.name || '?').trim().charAt(0).toUpperCase())}</div>`}
      </div>
      <span class="sc-plus" aria-hidden="true">${icon('plus', 18, 3)}</span>
      <span class="sc-add-label">Criar história</span>
    </div>`;
    }
  }

  if (!others.length && !ownTile && !extraStores.length) {
    bar.innerHTML = '';
    bar.style.display = 'none';
    return;
  }
  bar.style.display = 'flex';

  const othersHtml = others.map(g => {
    const i = _storyGroups.indexOf(g);
    const verified = !!(g.bazar?.verified || g.bazar?.seller?.verifiedSeller);
    return storyCard({
      name: g.bazar?.name,
      logoUrl: bazarLogo(g.bazar),
      owner: bazarOwner(g.bazar, g.seller || g.user),
      coverUrl: storyCover(g),
      state: g.hasUnseen ? 'unseen' : 'seen',
      onclick: `openStoryViewer(${i},'${barId}')`,
      verified,
      count: (g.stories || []).length,
      sub: ''
    });
  }).join('');

  const extraHtml = extraStores.map(b => {
    const verified = !!(b.verified || b.seller?.verifiedSeller);
    return storyCard({
      name: b.name,
      logoUrl: bazarLogo(b),
      coverUrl: null,
      state: 'none',
      onclick: `go('bazar.html',{id:'${escJsAttr(b.slug || b.id)}'})`,
      verified,
      sub: 'Ver loja'
    });
  }).join('');

  bar.innerHTML = ownTile + othersHtml + extraHtml;
}

function openStoryViewer(groupIdx, barId = _storiesBarId) {
  _storiesBarId = barId;
  _storyState = { groupIdx, storyIdx: 0, timer: null };
  const g = _storyGroups[groupIdx];
  const firstUnseen = g?.stories.findIndex(s => !s.seen);
  if (firstUnseen > 0) _storyState.storyIdx = firstUnseen;

  let root = document.getElementById('story-viewer-root');
  const wasClosed = !root;
  if (!root) { root = document.createElement('div'); root.id = 'story-viewer-root'; document.body.appendChild(root); }
  root.innerHTML = `
    <div id="story-viewer" data-no-ptr style="touch-action:none;position:fixed;inset:0;background:#000;z-index:999;display:flex;flex-direction:column;animation:storyViewerIn .22s cubic-bezier(.2,.8,.2,1)">
      <div id="story-progress" style="display:flex;gap:4px;padding:10px 10px 0"></div>
      <div style="display:flex;align-items:center;gap:8px;padding:10px 14px">
        <div id="story-avatar-wrap" style="width:30px;height:30px;border-radius:50%;overflow:hidden;cursor:pointer" onclick="storyGoToBazar()"></div>
        <div style="flex:1;display:flex;align-items:center;gap:4px;cursor:pointer;min-width:0" onclick="storyGoToBazar()">
          <strong id="story-bazar-name" style="color:#fff;font-size:13px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap"></strong>
          <svg class="ico-inline" viewBox="0 0 24 24" fill="none" stroke="rgba(255,255,255,.6)" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" width="12" height="12" style="flex-shrink:0"><polyline points="9 18 15 12 9 6"/></svg>
        </div>
        <span id="story-time" style="color:rgba(255,255,255,.7);font-size:11px"></span>
        <button id="story-mute-btn" onclick="toggleStoryMute()" style="display:none;background:none;border:none;color:#fff;padding:4px"></button>
        <button id="story-kebab-btn" aria-label="Mais opções" onclick="openStoryKebab()" class="btn-kebab btn-kebab--light" style="display:none"><svg class="ico-inline" viewBox="0 0 24 24" fill="currentColor" stroke="none" width="18" height="18"><circle cx="12" cy="5" r="1.6"/><circle cx="12" cy="12" r="1.6"/><circle cx="12" cy="19" r="1.6"/></svg></button>
        <button onclick="closeStoryViewer()" aria-label="Fechar" style="background:none;border:none;color:#fff;padding:4px"><svg class="ico-inline" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg></button>
      </div>
      <div style="flex:1;position:relative;display:flex;align-items:center;justify-content:center;overflow:hidden">
        <div id="story-media" style="width:100%;height:100%;display:flex;align-items:center;justify-content:center"></div>
        <div id="story-product-chip"></div>
        <p id="story-caption" style="position:absolute;left:14px;right:14px;bottom:18px;color:#fff;font-size:14px;text-shadow:0 1px 4px rgba(0,0,0,.6);margin:0"></p>
        <div onpointerdown="storyPressStart(event)" onpointerup="storyPressEnd()" onpointerleave="storyPressEnd()" onpointercancel="storyPressEnd()" onclick="storyZoneClick('prev')" style="position:absolute;left:0;top:0;bottom:0;width:35%;cursor:pointer"></div>
        <div onpointerdown="storyPressStart(event)" onpointerup="storyPressEnd()" onpointerleave="storyPressEnd()" onpointercancel="storyPressEnd()" onclick="storyZoneClick('next')" style="position:absolute;right:0;top:0;bottom:0;width:65%;cursor:pointer"></div>
      </div>
      <div id="story-footer" style="padding:10px 14px 16px;flex-shrink:0"></div>
    </div>`;
  renderStoryFrame();
  if (wasClosed) _bzOpenOverlay();
}

function _isMyStory(g) {
  const me = window.Session && Session.user && Session.user.id;
  return !!((g?.bazar?.id && g.bazar.id === window._myBazarId) ||
    (me && (g?.user?.id === me || g?.userId === me || g?.bazar?.ownerId === me || g?.bazar?.userId === me)));
}

// ─── PAUSAR HISTÓRIA (pressionar e segurar) ──────────────────────
// Ao estilo Instagram/WhatsApp: premir e segurar em qualquer zona de
// navegação pausa o vídeo/temporizador; largar retoma. Um toque rápido
// (sem segurar) continua a navegar para trás/frente como antes.
let _storyHoldTimer = null;
let _storyHeld = false;
let _storySuppressClick = false;
function storyPressStart(e) {
  if (e.pointerType === 'mouse' && e.button !== 0) return;
  clearTimeout(_storyHoldTimer);
  _storyHoldTimer = setTimeout(() => { _storyHeld = true; storyPause(); }, 180);
}
function storyPressEnd() {
  clearTimeout(_storyHoldTimer);
  if (_storyHeld) { _storyHeld = false; _storySuppressClick = true; storyResume(); }
}
function storyZoneClick(dir) {
  if (_storySuppressClick) { _storySuppressClick = false; return; }
  dir === 'prev' ? storyPrev() : storyNext();
}
function storyPause() {
  if (_storyState.paused) return;
  _storyState.paused = true;
  clearTimeout(_storyState.timer);
  document.getElementById('story-video')?.pause();
  document.querySelectorAll('.story-fill-bar').forEach(b => b.style.animationPlayState = 'paused');
  document.getElementById('story-viewer')?.classList.add('story-is-paused');
}
function storyResume() {
  if (!_storyState.paused) return;
  _storyState.paused = false;
  const vid = document.getElementById('story-video');
  if (vid) {
    vid.play().catch(() => {});
  } else {
    const bars = document.querySelectorAll('.story-fill-bar');
    const bar = bars[_storyState.storyIdx];
    let remaining = 5000;
    if (bar) {
      const track = bar.parentElement;
      const pct = track?.offsetWidth ? (bar.offsetWidth / track.offsetWidth) : 0;
      remaining = Math.max(300, 5000 * (1 - pct));
    }
    _storyState.timer = setTimeout(() => storyNext(), remaining);
  }
  document.querySelectorAll('.story-fill-bar').forEach(b => b.style.animationPlayState = 'running');
  document.getElementById('story-viewer')?.classList.remove('story-is-paused');
}

// ─── REACÇÕES RÁPIDAS NAS HISTÓRIAS ──────────────────────────────
// Fila de emojis por cima do campo de resposta — um toque envia logo
// a reacção (mesmo endpoint da resposta de texto, com o emoji como
// conteúdo), sem tirar o foco da história como escrever demoraria.
const STORY_QUICK_REACTIONS = ['❤️', '😂', '😮', '😢', '🔥', '👏'];
async function sendStoryQuickReaction(storyId, emoji, btn) {
  clearTimeout(_storyState.timer);
  btn?.classList.add('sent');
  setTimeout(() => btn?.classList.remove('sent'), 550);
  try {
    await api.post(`/stories/${storyId}/reply`, { text: emoji });
    toast('Reação enviada.', 'ok');
  } catch (e) { toast(apiErrorMessage(e), 'err'); }
  if (!_storyState.paused) _storyState.timer = setTimeout(() => storyNext(), 5000);
}

// Som das histórias em vídeo — mesmo padrão do reels.html: começa com
// som ligado, e o botão fica visível só quando a história actual é vídeo.
let _storyMuted = false;
function renderStoryMuteBtn() {
  const btn = document.getElementById('story-mute-btn');
  if (!btn) return;
  btn.innerHTML = icon(_storyMuted ? 'volumeOff' : 'volumeOn', 18, 2);
}
function toggleStoryMute() {
  _storyMuted = !_storyMuted;
  const vid = document.getElementById('story-video');
  if (vid) vid.muted = _storyMuted;
  renderStoryMuteBtn();
}

// Kebab (Editar/Eliminar) da própria história — mesma linguagem visual
// do menu "Gerir publicação" usado no feed (produtos/posts/reels).
// Editar leva à página de criar história com o conteúdo já preenchido
// (legenda, posição, hashtags e a foto/vídeo actual, com opção de
// trocar) — deixou de ser só um popup a editar a legenda.
function openStoryKebab() {
  const g = _storyGroups[_storyState.groupIdx];
  const s = g?.stories[_storyState.storyIdx];
  if (!s) return;
  const mine = _isMyStory(g);
  const slug = g.bazar?.slug || g.bazar?.id || '';
  const isVideo = !!s.videoUrl;
  const photo = !isVideo ? (s.imageUrl || '') : '';
  const shopUrl = slug ? buildShareUrl('bazar.html', { id: slug }) : '';
  const ownerId = g.user?.id || g.userId || g.bazar?.ownerId || g.bazar?.userId || g.bazar?.sellerId || '';
  const row = (ico, label, fn, danger) => ({ ico, label, fn, danger });
  const items = [];
  if (mine) {
    items.push(row('eye', 'Ver visualizações', () => openStoryViewers(s.id)));
    items.push(row('pencil', 'Editar história', () => go('historia.html', { edit: s.id, bazar: g.bazar?.id || '' })));
  } else if (slug) {
    items.push(row('store', 'Ir à loja', () => storyGoToBazar()));
  }
  if (shopUrl) items.push(row('share', mine ? 'Partilhar a minha loja' : 'Partilhar loja', () => openShareSheet('TEXT', null, { title: g.bazar?.name || 'Loja', url: shopUrl, allowRepost: false })));
  if (photo) items.push(row('image', 'Guardar foto', () => downloadImageUrl(bzFullImageUrl(photo))));
  if (shopUrl) items.push(row('link', 'Copiar ligação da loja', () => copyToClipboard(shopUrl)));
  if (isVideo) items.push(row(_storyMuted ? 'volumeOn' : 'volumeOff', _storyMuted ? 'Ligar o som' : 'Silenciar vídeo', () => toggleStoryMute()));
  const danger = [];
  if (mine) {
    danger.push(row('trash', 'Eliminar história', () => deleteStory(s.id), true));
  } else {
    if (g.bazar?.id) danger.push(row('flag', 'Denunciar loja', () => openQuickReportModal('BAZAR', g.bazar.id), true));
    if (ownerId) danger.push(row('slash', 'Bloquear loja', () => confirmBlockUser(ownerId), true));
  }
  storyPause();
  const runs = [];
  const btn = (it) => `<button type="button" class="sheet-item${it.danger ? ' sheet-item--danger' : ''}" onclick="_bzStoryMenuRun(${runs.push(it.fn) - 1})">${icon(it.ico, 19, 1.8)} ${esc(it.label)}</button>`;
  window._bzStoryMenuRun = (i) => { const f = runs[i]; closeModal(); if (typeof f === 'function') setTimeout(() => { try { f(); } catch (e) { toast('Não foi possível fazer isto agora.', 'err'); } }, 140); };
  Bazares.Sheet.open(`<div class="modal-hd"><h3>${mine ? 'Gerir história' : esc(g.bazar?.name || 'História')}</h3><button class="modal-x" onclick="closeModal()">${icon('close', 18, 2)}</button></div>
    <div class="sheet-list">${items.map(btn).join('')}${danger.length ? '<div class="sheet-divider"></div>' + danger.map(btn).join('') : ''}</div>`,
    { onClose: () => storyResume() });
}
async function deleteStory(storyId) {
  storyPause();   // a história pára enquanto se confirma
  if (!await confirmDialog('Eliminar esta história? Esta acção não pode ser desfeita.', { title: 'Eliminar história', confirmLabel: 'Eliminar', danger: true })) { storyResume(); return; }
  try {
    await api.delete(`/stories/${storyId}`);
    _storyState.paused = false; document.getElementById('story-viewer')?.classList.remove('story-is-paused');
    closeModal();
    toast('História eliminada.', 'ok');
    const g = _storyGroups[_storyState.groupIdx];
    g.stories = g.stories.filter(x => x.id !== storyId);
    if (!g.stories.length) {
      _storyGroups.splice(_storyState.groupIdx, 1);
      storyNextGroup();
    } else {
      if (_storyState.storyIdx >= g.stories.length) _storyState.storyIdx = g.stories.length - 1;
      renderStoryFrame();
    }
    renderStoriesBar();
  } catch (e) { toast(apiErrorMessage(e), 'err'); storyResume(); }
}

// Sair da história e ir directo à loja — a forma de "ver o bazar" sem
// perder a história a meio (ex: quando se está só de passagem a ver).
function storyGoToBazar() {
  const g = _storyGroups[_storyState.groupIdx];
  if (!g?.bazar) return;
  closeStoryViewer();
  go('bazar.html', { id: g.bazar.slug || g.bazar.id });
}

function renderStoryFooter(g, s) {
  const footer = document.getElementById('story-footer');
  if (_isMyStory(g)) {
    footer.innerHTML = `<div class="story-own-row">
      <button onclick="openStoryViewers('${s.id}')" style="background:rgba(255,255,255,.12);border:none;color:#fff;padding:10px 14px;border-radius:var(--pill);display:flex;align-items:center;gap:6px;font-size:13px">
        <svg class="ico-inline" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" width="15" height="15"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>
        Ver visualizações
      </button>
    </div>`;
  } else {
    footer.innerHTML = `
      <div class="story-quick-react-row">
        ${STORY_QUICK_REACTIONS.map(e => `<button type="button" class="story-quick-react" onclick="sendStoryQuickReaction('${s.id}','${e}',this)" aria-label="Reagir">${storyReactionGlyph(e, 30)}</button>`).join('')}
      </div>
      <form onsubmit="return submitStoryReply(event,'${s.id}')" style="display:flex;gap:8px;align-items:center">
        <input id="story-reply-input" placeholder="Responder à história..." maxlength="500"
          style="flex:1;background:rgba(255,255,255,.12);border:1px solid rgba(255,255,255,.3);border-radius:var(--pill);color:#fff;padding:10px 16px;font-size:13px"
          onfocus="clearTimeout(_storyState.timer)" onblur="if(!_storyState.paused)_storyState.timer=setTimeout(()=>storyNext(),5000)">
        <button type="submit" style="background:none;border:none;color:#fff;flex-shrink:0"><svg class="ico-inline" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="22" y1="2" x2="11" y2="13"/><polygon points="22 2 15 22 11 13 2 9 22 2"/></svg></button>
      </form>`;
  }
}

async function submitStoryReply(e, storyId) {
  e.preventDefault();
  const input = document.getElementById('story-reply-input');
  const text = input?.value?.trim();
  if (!text) return false;
  clearTimeout(_storyState.timer);
  try {
    await api.post(`/stories/${storyId}/reply`, { text });
    input.value = '';
    toast('Resposta enviada.');
  } catch (e) { toast(apiErrorMessage(e), 'err'); }
  _storyState.timer = setTimeout(() => storyNext(), 5000);
  return false;
}

async function openStoryViewers(storyId) {
  clearTimeout(_storyState.timer);
  try {
    const r = await api.get(`/stories/${storyId}/viewers`);
    const { count, views } = r?.data || { count: 0, views: [] };
    openModal(`
      <div class="modal-hd"><h3>${count} visualiza${count === 1 ? 'ção' : 'ções'}</h3><button class="modal-x" onclick="closeModal()">${icon('close', 18, 2)}</button></div>
      <div style="display:flex;flex-direction:column;gap:10px;max-height:50vh;overflow-y:auto">
        ${views.length ? views.map(v => `
          <div style="display:flex;align-items:center;gap:10px">
            ${avatar(v.user.name, 32, v.user.avatarUrl || null)}
            <div class="u-flex1"><div class="u-label-sm">${esc(v.user.name)}</div></div>
            <span class="u-meta">${timeAgo(v.createdAt)}</span>
          </div>`).join('') : `<p style="color:var(--t4);font-size:13px;text-align:center;padding:20px 0">Ainda ninguém viu esta história.</p>`}
      </div>
    `);
  } catch (e) { toast(apiErrorMessage(e), 'err'); }
}

function renderStoryFrame() {
  const g = _storyGroups[_storyState.groupIdx];
  if (!g) { closeStoryViewer(); return; }
  const s = g.stories[_storyState.storyIdx];
  if (!s) { storyNextGroup(); return; }

  _storyState.paused = false;
  document.getElementById('story-viewer')?.classList.remove('story-is-paused');

  document.getElementById('story-progress').innerHTML = g.stories.map((_, i) => `
    <div style="flex:1;height:2.5px;background:rgba(255,255,255,.35);border-radius:2px;overflow:hidden">
      <div class="story-fill-bar" style="height:100%;background:#fff;width:${i < _storyState.storyIdx ? '100%' : '0%'};${i === _storyState.storyIdx ? 'animation:story-fill 5s linear forwards' : ''}"></div>
    </div>`).join('');
  document.getElementById('story-avatar-wrap').innerHTML = storeAvatar(g.bazar?.name, 30, bazarLogo(g.bazar), false, bazarOwner(g.bazar, g.seller || g.user));
  document.getElementById('story-bazar-name').textContent = g.bazar?.name || '';
  document.getElementById('story-time').textContent = timeAgo(s.createdAt);

  // Suporte a vídeo (quando o backend indicar s.videoUrl) além de foto.
  // Som ligado por padrão (tal como nos reels) — só cai para mudo se o
  // browser bloquear o autoplay com som.
  const media = document.getElementById('story-media');
  const muteBtn = document.getElementById('story-mute-btn');
  clearTimeout(_storyState.timer);
  if (s.videoUrl) {
    media.innerHTML = `<video id="story-video" src="${esc(s.videoUrl)}" autoplay playsinline style="max-width:100%;max-height:100%;object-fit:contain"></video>`;
    const vid = document.getElementById('story-video');
    vid.muted = _storyMuted;
    vid.addEventListener('ended', () => storyNext(), { once: true });
    vid.play().catch(() => {
      if (!vid.muted) { vid.muted = true; _storyMuted = true; vid.play().catch(() => {}); }
      renderStoryMuteBtn();
    });
    muteBtn.style.display = 'flex';
    renderStoryMuteBtn();
  } else {
    media.innerHTML = `<img id="story-img" src="${esc(cldImg(s.imageUrl,1080))}" alt="" decoding="async" style="max-width:100%;max-height:100%;object-fit:contain">`;
    // O tempo da história (5 s) e a barra de progresso só começam quando a foto
    // chega — com internet lenta, a história já não passa sozinha antes de se ver.
    const sImg = document.getElementById('story-img');
    const sBar = document.querySelectorAll('.story-fill-bar')[_storyState.storyIdx];
    const sBegin = () => {
      if (document.getElementById('story-img') !== sImg) return;   // já mudou de história
      if (sBar) sBar.style.animationPlayState = _storyState.paused ? 'paused' : 'running';
      if (_storyState.paused) return;                              // storyResume() trata do temporizador
      clearTimeout(_storyState.timer);
      _storyState.timer = setTimeout(() => storyNext(), 5000);
    };
    if (sImg.complete && sImg.naturalWidth) sBegin();
    else {
      if (sBar) sBar.style.animationPlayState = 'paused';
      sImg.addEventListener('load', sBegin, { once: true });
      sImg.addEventListener('error', sBegin, { once: true });
    }
    muteBtn.style.display = 'none';
  }
  document.getElementById('story-caption').textContent = s.text || '';
  const productChip = document.getElementById('story-product-chip');
  if (s.product) {
    // Preço à esquerda, botão "Comprar" à direita — por cima da legenda,
    // mesma leitura dos Reels e dos Posts com produto associado.
    productChip.innerHTML = `<div class="fc-buy-bar fc-buy-bar--story" style="left:0;right:0;bottom:${s.text ? '46px' : '0'}" onclick="event.stopPropagation()">
      <span class="fc-buy-price">${fmtMT(s.product.price)}</span>
      <button type="button" class="fc-buy-btn" onclick="event.stopPropagation();closeStoryViewer();go('product.html',{id:'${escJsAttr(s.product.slug || s.product.id)}'})">${icon('cart',20,2.4)}<span>Comprar</span></button>
    </div>`;
  } else {
    productChip.innerHTML = '';
  }
  const kebabBtn = document.getElementById('story-kebab-btn');
  if (kebabBtn) kebabBtn.style.display = 'flex';
  renderStoryFooter(g, s);

  api.post(`/stories/${s.id}/view`, {}).catch(() => {});
  s.seen = true;
  g.hasUnseen = g.stories.some(x => !x.seen);
  renderStoriesBar();
  if (typeof window.onStorySeenChange === 'function') window.onStorySeenChange();
}

function storyNext() {
  const g = _storyGroups[_storyState.groupIdx];
  if (_storyState.storyIdx < g.stories.length - 1) {
    _storyState.storyIdx++;
    renderStoryFrame();
  } else {
    storyNextGroup();
  }
}
function storyPrev() {
  if (_storyState.storyIdx > 0) {
    _storyState.storyIdx--;
    renderStoryFrame();
  } else if (_storyState.groupIdx > 0) {
    _storyState.groupIdx--;
    _storyState.storyIdx = _storyGroups[_storyState.groupIdx].stories.length - 1;
    renderStoryFrame();
  }
}
function storyNextGroup() {
  if (_storyState.groupIdx < _storyGroups.length - 1) {
    _storyState.groupIdx++;
    _storyState.storyIdx = 0;
    renderStoryFrame();
  } else {
    closeStoryViewer();
  }
}
function closeStoryViewer() {
  clearTimeout(_storyState.timer);
  const had = document.getElementById('story-viewer-root');
  had?.remove();
  renderStoriesBar(_storiesBarId);
  if (had) _bzConsumeOverlayGuard();
}

// ─── CART COUNT CACHE ────────────────────────────────────────────
async function refreshCartCount() {
  if (!Session.canBuy()) return;
  try {
    const res = await api.get('/cart');
    const count = (res?.data?.items || []).reduce((s, i) => s + i.qty, 0);
    sessionStorage.setItem('bz_cart_count', count);
    paintCartBadge(count);
  } catch {}
}


/* ── Polish v3: topbar ganha sombra ao fazer scroll ─────────────── */
(function () {
  var ticking = false;
  function update() {
    ticking = false;
    var tb = document.getElementById('topbar');
    if (tb) tb.classList.toggle('is-scrolled', (window.scrollY || document.documentElement.scrollTop) > 4);
  }
  window.addEventListener('scroll', function () {
    if (!ticking) { ticking = true; requestAnimationFrame(update); }
  }, { passive: true });
  document.addEventListener('DOMContentLoaded', update);
  update();
})();


/* ── Modernização: tudo o que era do sistema Android passa a ser da app ───── */

// Calendário próprio (substitui o selector de datas nativo do Android)
Bazares._calHtml = function (y, m, sel, min, max, todayIso) {
  const MES = ['Janeiro','Fevereiro','Março','Abril','Maio','Junho','Julho','Agosto','Setembro','Outubro','Novembro','Dezembro'];
  const DIAS = ['D','S','T','Q','Q','S','S'];
  const pad = (n) => String(n).padStart(2, '0');
  const first = new Date(y, m, 1).getDay(), dim = new Date(y, m + 1, 0).getDate();
  let h = `<div class="cal-nav">
    <button type="button" class="modal-x" onclick="Bazares._calGo(-1)" aria-label="Mês anterior">${icon('chevronLeft', 18, 2)}</button>
    <strong>${MES[m]} ${y}</strong>
    <button type="button" class="modal-x" onclick="Bazares._calGo(1)" aria-label="Mês seguinte">${icon('chevronRight', 18, 2)}</button>
  </div><div class="cal-grid">` + DIAS.map(d => `<span class="cal-dow">${d}</span>`).join('');
  for (let i = 0; i < first; i++) h += '<span></span>';
  for (let d = 1; d <= dim; d++) {
    const v = `${y}-${pad(m + 1)}-${pad(d)}`;
    const dis = (min && v < min) || (max && v > max);
    h += `<button type="button" class="cal-day${v === sel ? ' on' : ''}${v === todayIso ? ' today' : ''}"${dis ? ' disabled' : ''} onclick="Bazares._calPick('${v}')">${d}</button>`;
  }
  return h + '</div>';
};
Bazares._cal = { input: null, y: 0, m: 0 };
Bazares._calPaint = function () {
  const c = Bazares._cal, el = document.getElementById('bz-cal-body');
  if (!el || !c.input) return;
  const t = new Date(), pad = (n) => String(n).padStart(2, '0');
  el.innerHTML = Bazares._calHtml(c.y, c.m, c.input.value, c.input.min, c.input.max, `${t.getFullYear()}-${pad(t.getMonth() + 1)}-${pad(t.getDate())}`);
};
Bazares._calGo = function (d) {
  const c = Bazares._cal; c.m += d;
  if (c.m < 0) { c.m = 11; c.y--; } else if (c.m > 11) { c.m = 0; c.y++; }
  Bazares._calPaint();
};
Bazares._calSet = function (v) {
  const i = Bazares._cal.input; if (!i) return;
  i.value = v;
  i.dispatchEvent(new Event('input', { bubbles: true }));
  i.dispatchEvent(new Event('change', { bubbles: true }));
  Bazares.Sheet.close();
};
Bazares._calPick = function (v) { Bazares._calSet(v); };
Bazares._calToday = function () {
  const t = new Date(), pad = (n) => String(n).padStart(2, '0');
  Bazares._calSet(`${t.getFullYear()}-${pad(t.getMonth() + 1)}-${pad(t.getDate())}`);
};
Bazares.enhanceDate = function (input) {
  if (!input || input.dataset.bzEnhanced) return;
  input.dataset.bzEnhanced = '1';
  const btn = document.createElement('button');
  btn.type = 'button'; btn.className = 'date-field';
  input.classList.add('date-input-hidden'); input.tabIndex = -1;
  input.insertAdjacentElement('afterend', btn);
  const fmt = (v) => { const p = v.split('-'); return `${p[2]}/${p[1]}/${p[0]}`; };
  const paint = () => {
    btn.innerHTML = `<span class="${input.value ? '' : 'ph'}">${input.value ? fmt(input.value) : 'Seleccionar data'}</span>${icon('calendar', 18, 2)}`;
    btn.disabled = input.disabled;
  };
  paint();
  input.addEventListener('change', paint);
  btn.addEventListener('click', () => {
    const base = input.value ? new Date(input.value + 'T12:00:00') : new Date();
    Bazares._cal = { input, y: base.getFullYear(), m: base.getMonth() };
    Bazares.Sheet.open(`
      <div class="modal-hd"><h3>Seleccionar data</h3><button class="modal-x" onclick="Bazares.Sheet.close()" aria-label="Fechar">${icon('close', 18, 2)}</button></div>
      <div id="bz-cal-body" class="cal"></div>
      <div class="cal-foot">
        <button type="button" class="btn btn-ghost btn-sm" onclick="Bazares._calSet('')">Limpar</button>
        <button type="button" class="btn btn-primary btn-sm" onclick="Bazares._calToday()">Hoje</button>
      </div>`);
    Bazares._calPaint();
  });
};

// Qualquer <select> e <input type=date> da app (existente ou criado depois) passa a usar a versão própria
(function () {
  const titleFor = (sel) => {
    let lab = sel.id && document.querySelector('label[for="' + sel.id + '"]');
    if (!lab) { const fg = sel.closest('.fg'); lab = fg && fg.querySelector('label'); }
    const t = (sel.getAttribute('aria-label') || (lab && lab.textContent) || '').replace('*', '').trim();
    return t || 'Seleccionar';
  };
  const scan = () => {
    document.querySelectorAll('select:not([data-bz-enhanced]):not([data-native]):not([multiple])').forEach((s) => {
      if (Bazares.enhanceSelect) Bazares.enhanceSelect(s, titleFor(s));
    });
    document.querySelectorAll('input[type=date]:not([data-bz-enhanced])').forEach((i) => {
      if (Bazares.enhanceDate) Bazares.enhanceDate(i);
    });
  };
  // PERF (ronda 198): o BzAdded já entrega por frame; o scan é global, por isso corre uma vez por lote.
  let lastFlush = -1;
  const onAdded = () => { const id = window.BzAdded.flushId; if (id === lastFlush) return; lastFlush = id; scan(); };
  const start = () => { scan(); window.BzAdded.on(onAdded); };
  if (document.body) start(); else document.addEventListener('DOMContentLoaded', start);
})();

// Sem balões de validação do navegador ("Preencha este campo"): o erro aparece no próprio campo
document.addEventListener('invalid', (e) => {
  e.preventDefault();
  const el = e.target; if (!el || !el.closest) return;
  const fg = el.closest('.fg') || el.parentElement;
  fg?.classList.add('has-err');
  el.addEventListener('input', () => fg?.classList.remove('has-err'), { once: true });
  const f = el.form;
  if (!f || f.__bzInvalidShown) return;
  f.__bzInvalidShown = true; setTimeout(() => { f.__bzInvalidShown = false; }, 600);
  const lab = (fg && fg.querySelector('label')?.textContent || el.getAttribute('placeholder') || '').replace('*', '').trim();
  const msg = el.validity && el.validity.typeMismatch ? 'Verifique o formato de ' + (lab || 'este campo') + '.' : (lab ? 'Preencha: ' + lab + '.' : 'Preencha os campos obrigatórios.');
  try { toast(msg, 'warn'); el.focus({ preventScroll: false }); } catch (err) {}
}, true);


// ── Comportamento de app nativa: sem selecção de texto da interface ──────────
// O toque prolongado / duplo toque seleccionava palavras como numa página web.
// Só campos de escrita e elementos .allow-select (códigos, referências) mantêm
// selecção. O CSS (user-select:none) cobre a maioria; estes ouvintes cobrem
// WebViews que ignoram o CSS e limpam qualquer selecção que escape.
(function () {
  const ALLOW = 'input,textarea,[contenteditable="true"],[contenteditable=""],.allow-select,.allow-ctx';
  const inAllowed = (n) => {
    const el = n && (n.nodeType === 1 ? n : n.parentElement);
    return !!(el && el.closest && el.closest(ALLOW));
  };
  document.addEventListener('selectstart', (e) => {
    if (!inAllowed(e.target)) e.preventDefault();
  }, true);
  document.addEventListener('selectionchange', () => {
    const a = document.activeElement;
    if (a && /^(INPUT|TEXTAREA)$/.test(a.tagName)) return;
    const sel = window.getSelection && window.getSelection();
    if (sel && !sel.isCollapsed && !inAllowed(sel.anchorNode)) { try { sel.removeAllRanges(); } catch (_) {} }
  });
  // Arrastar imagens/ligações (fantasma a seguir o dedo) nunca deve começar
  document.addEventListener('dragstart', (e) => {
    if (!inAllowed(e.target)) e.preventDefault();
  }, true);
  // Menu de contexto do Android ("Descarregar imagem", "Copiar link", "Partilhar"...)
  // em qualquer coisa que não seja campo de escrita ou elemento marcado
  document.addEventListener('contextmenu', (e) => {
    if (!inAllowed(e.target)) e.preventDefault();
  }, true);
})();


// Topbar: ganha sombra/profundidade quando a página já deslizou
(function () {
  let on = false, tick = false;
  const root = document.documentElement;
  const upd = () => {
    tick = false;
    const y = window.scrollY || root.scrollTop || 0;
    const v = y > 4;
    if (v !== on) { on = v; root.classList.toggle('tb-scrolled', v); }
  };
  window.addEventListener('scroll', () => { if (!tick) { tick = true; requestAnimationFrame(upd); } }, { passive: true });
  upd();
})();


// ── Mudar foto de capa (perfil pessoal) ──────────────────────────────────────
// Abre o seletor de imagens, valida, comprime (largura 1600) e envia para
// PUT /users/me/cover. Aceita o nome do campo multipart habitual do servidor
// ("cover") e, se este o rejeitar por campo em falta, tenta "image" e "file".
async function changeCoverPhoto(onDone, opts) {
  const inp = document.createElement('input');
  inp.type = 'file';
  inp.accept = 'image/jpeg,image/png,image/webp';
  if (opts && opts.capture) inp.setAttribute('capture', opts.capture);
  inp.style.display = 'none';
  document.body.appendChild(inp);
  const cleanup = () => { try { inp.remove(); } catch (_) {} };
  inp.addEventListener('change', async () => {
    const file = inp.files && inp.files[0];
    cleanup();
    if (!file) return;
    if (!['image/jpeg', 'image/jpg', 'image/png', 'image/webp'].includes(file.type)) { toast('Use uma imagem JPG, PNG ou WEBP.', 'warn'); return; }
    if (file.size > 15 * 1024 * 1024) { toast('A imagem deve ter no máximo 15MB.', 'warn'); return; }
    let blob = file;
    try { if (window.MediaCompress) blob = await MediaCompress.compressImage(file, 1600, 0.85); } catch (_) { blob = file; }
    let lastErr = null;
    for (const field of ['cover', 'image', 'file']) {
      try {
        const fd = new FormData();
        fd.append(field, blob, file.name || 'cover.jpg');
        const res = await uploadWithRing('A actualizar a capa', 'Capa actualizada', (cb) => api.putFormProgress('/users/me/cover', fd, cb));
        const u = res?.data?.user || res?.data || {};
        const url = u.coverUrl || u.cover || res?.data?.coverUrl || '';
        if (Session.user) Session._user = { ...Session.user, coverUrl: url || Session.user.coverUrl };
        toast('Foto de capa actualizada.', 'ok', 3800, { silent: true });
        if (typeof onDone === 'function') onDone(url);
        return;
      } catch (err) {
        lastErr = err;
        const st = err?.status || err?.response?.status;
        if (st && st !== 400 && st !== 422) break;   // erro que não é de campo em falta: não insistir
      }
    }
    toast(apiErrorMessage(lastErr), 'err');
  }, { once: true });
  inp.click();
}
window.changeCoverPhoto = changeCoverPhoto;

// Sem menu de contexto do Android ("Descarregar imagem", "Copiar link"...) nos elementos da interface
document.addEventListener('contextmenu', (e) => {
  const t = e.target;
  if (!t.closest) return;
  if (t.closest('input,textarea,[contenteditable],.allow-ctx')) return;
  if (t.closest('#topbar,.bottom-nav,.btn,button,.p-card,.baz-card,.feed-card,.cat-chip,.sheet-item,[role=button]')) e.preventDefault();
});

// Tocar no separador activo da barra inferior (ou na barra do topo) volta ao início da página
document.addEventListener('click', (e) => {
  const t = e.target;
  if (!t.closest) return;
  const tab = t.closest('.bottom-nav .bn-item.active:not(.bn-item-main)');
  const bar = !tab && t.closest('#topbar') && !t.closest('a,button,input,select,textarea,label,[onclick],[role=button]');
  if (tab || bar) {
    if (tab) { e.preventDefault(); e.stopPropagation(); }
    if ((window.scrollY || 0) > 0) window.scrollTo({ top: 0, behavior: 'smooth' });
  }
}, true);

/* ── Desempenho: pré-carrega a página de destino quando o dedo pousa num link da app ── */
(function () {
  if (navigator.connection && navigator.connection.saveData) return;   // respeita "Poupança de dados"
  var seen = {}, timer = null, count = 0;
  function urlOf(e) {
    var el = e.target && e.target.closest && e.target.closest('[onclick*="go("]');
    if (!el) return null;
    var m = /go\(\s*['"]([^'"]+)['"]/.exec(el.getAttribute('onclick') || '');
    return m ? m[1] : null;
  }
  function hint(u) {
    if (!u || seen[u] || count > 40 || !window.BazaresRouter || !BazaresRouter.prefetch) return;
    seen[u] = 1; count++;
    try { BazaresRouter.prefetch(u); } catch (_) {}
  }
  document.addEventListener('touchstart', function (e) {
    var u = urlOf(e); if (!u) return;
    clearTimeout(timer);
    timer = setTimeout(function () { hint(u); }, 110);        // só se o dedo ficar parado (não é scroll)
  }, { passive: true, capture: true });
  document.addEventListener('touchmove', function () { clearTimeout(timer); }, { passive: true, capture: true });
  document.addEventListener('mouseover', function (e) { hint(urlOf(e)); }, { passive: true });
})();


/* ── Sons da app (Out 2026) — reais, mas moderados ───────────────────────
   Gerados com Web Audio (sem ficheiros, funcionam offline e não pesam no site).
   Volume geral baixo (VOL) + filtro passa-baixo para o timbre ficar suave,
   nunca estridente. Cada som tem um intervalo mínimo (GAP) para não haver
   rajadas e há regras de prioridade (ex.: o "ok" do aviso cala-se se logo
   antes já tocou outro som, como o do carrinho).
     tap      toque discreto em navegação/botões principais
     pop      abrir folha/modal            close   fechar
     like     gostar/reagir/guardar        unlike  retirar
     cart     adicionar ao carrinho
     ok       sucesso (aviso)              warn    atenção       err  erro
     send     mensagem/comentário enviado  msg     mensagem recebida
     notif    notificação                  order   encomenda nova
     follow   começar a seguir             publish publicado com sucesso
     info     aviso informativo            upload  início de uma publicação
     delete   apagar                       undo    desfazer
   O utilizador pode desligar tudo (bz_sfx = '0') ou escolher o volume
   baixo/médio/alto (bz_sfx_vol) em Definições. */
window.BzSfx = (function () {
  var ctx = null, master = null, last = {}, lastAny = 0;
  var VOL = 0.5;                                   // volume geral — moderado
  // nota: [frequência Hz, início s, duração s, ganho, tipo, frequência final (glide)]
  var SEQ = {
    tap:     [[1700, 0, .035, .045, 'sine']],
    pop:     [[520, 0, .07, .09, 'sine', 820]],
    close:   [[700, 0, .07, .07, 'sine', 430]],
    like:    [[640, 0, .08, .13, 'sine', 960], [1280, .07, .15, .09, 'sine']],
    unlike:  [[520, 0, .08, .07, 'sine', 360]],
    cart:    [[880, 0, .07, .12, 'sine'], [1175, .08, .07, .12, 'sine'], [1760, .17, .22, .10, 'sine']],
    ok:      [[784, 0, .10, .11, 'sine'], [1047, .10, .20, .11, 'sine']],
    warn:    [[466, 0, .09, .10, 'triangle'], [466, .13, .10, .10, 'triangle']],
    err:     [[330, 0, .13, .11, 'triangle', 262], [247, .13, .20, .11, 'triangle', 196]],
    send:    [[700, 0, .07, .10, 'sine', 1150]],
    msg:     [[880, 0, .07, .12, 'sine'], [1318, .07, .13, .09, 'sine']],
    notif:   [[988, 0, .09, .11, 'sine'], [1319, .10, .18, .11, 'sine']],
    order:   [[784, 0, .10, .13, 'sine'], [988, .11, .10, .13, 'sine'], [1319, .22, .30, .14, 'sine']],
    follow:  [[587, 0, .08, .11, 'sine'], [880, .08, .08, .11, 'sine'], [1175, .16, .16, .10, 'sine']],
    publish: [[523, 0, .10, .11, 'sine'], [659, .10, .10, .11, 'sine'], [784, .20, .10, .11, 'sine'], [1047, .30, .28, .11, 'sine']],
    info:    [[880, 0, .09, .09, 'sine', 988]],                       // aviso informativo — um toque suave
    upload:  [[440, 0, .06, .08, 'sine', 587], [587, .07, .08, .08, 'sine', 740]],   // começou a publicar
    delete:  [[392, 0, .08, .08, 'triangle', 262]],
    undo:    [[523, 0, .07, .08, 'sine', 392], [392, .07, .10, .07, 'sine']]
  };
  var GAP = { tap: 120, pop: 250, close: 250, like: 160, unlike: 160, cart: 500, ok: 500, warn: 500, err: 500,
              send: 250, msg: 500, notif: 700, order: 1500, follow: 400, publish: 800, info: 500, upload: 600, delete: 300, undo: 300 };
  // Volume em 3 níveis (Definições → Sons): baixo / médio / alto. Médio é o de sempre.
  var LEVELS = { low: 0.28, mid: 0.5, high: 0.85 };
  function level() { try { var v = localStorage.getItem('bz_sfx_vol'); return LEVELS[v] ? v : 'mid'; } catch (e) { return 'mid'; } }
  function on() { try { return localStorage.getItem('bz_sfx') !== '0'; } catch (e) { return true; } }
  function ensure() {
    if (ctx) return ctx;
    var AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    ctx = new AC();
    master = ctx.createGain();
    master.gain.value = LEVELS[level()];
    var lp = ctx.createBiquadFilter();             // suaviza o timbre
    lp.type = 'lowpass'; lp.frequency.value = 5200; lp.Q.value = .5;
    // compressor: sons que se sobrepõem nunca saturam nem estalam nos altifalantes pequenos
    var comp = ctx.createDynamicsCompressor();
    try { comp.threshold.value = -18; comp.knee.value = 24; comp.ratio.value = 4; comp.attack.value = .004; comp.release.value = .18; } catch (e) {}
    master.connect(lp); lp.connect(comp); comp.connect(ctx.destination);
    return ctx;
  }
  // Android/iOS só deixam o áudio arrancar depois de um toque do utilizador:
  // o primeiro toque na app "desbloqueia" o motor (fica pronto para o 1.º som).
  function unlock() {
    try {
      if (!ensure()) return;
      if (ctx.state === 'suspended') ctx.resume();
      if (ctx.state === 'running') {
        ['pointerdown', 'touchend', 'keydown'].forEach(function (ev) { document.removeEventListener(ev, unlock, true); });
      }
    } catch (e) {}
  }
  ['pointerdown', 'touchend', 'keydown'].forEach(function (ev) { document.addEventListener(ev, unlock, true); });
  document.addEventListener('visibilitychange', function () {
    try { if (!document.hidden && ctx && ctx.state === 'suspended') ctx.resume(); } catch (e) {}
  });
  function play(k) {
    if (!SEQ[k] || !on() || document.hidden) return;
    var now = Date.now();
    if (last[k] && now - last[k] < GAP[k]) return;
    // prioridade: o "ok" genérico não se sobrepõe a outro som que acabou de tocar
    if (k === 'ok' && now - lastAny < 700) return;
    // o "tap" é só um tique — se outro som está prestes a tocar, não compete
    if (k === 'tap' && now - lastAny < 300) return;
    try {
      if (!ensure()) return;
      if (ctx.state === 'suspended') ctx.resume();
      last[k] = now; lastAny = now;
      SEQ[k].forEach(function (s) {
        var o = ctx.createOscillator(), g = ctx.createGain(), t = ctx.currentTime + s[1];
        o.type = s[4] || 'sine';
        o.frequency.setValueAtTime(s[0], t);
        if (s[5]) o.frequency.exponentialRampToValueAtTime(s[5], t + s[2]);
        g.gain.setValueAtTime(.0001, t);
        g.gain.exponentialRampToValueAtTime(s[3] || .1, t + .012);
        g.gain.exponentialRampToValueAtTime(.0001, t + s[2]);
        o.connect(g); g.connect(master);
        o.start(t); o.stop(t + s[2] + .03);
        // 2.º parcial discreto (oitava acima, mais curto): timbre redondo, tipo sino — menos "beep" de sistema
        if (s[4] !== 'triangle' && s[0] < 2400) {
          var o2 = ctx.createOscillator(), g2 = ctx.createGain();
          o2.type = 'sine';
          o2.frequency.setValueAtTime(s[0] * 2, t);
          if (s[5]) o2.frequency.exponentialRampToValueAtTime(s[5] * 2, t + s[2]);
          g2.gain.setValueAtTime(.0001, t);
          g2.gain.exponentialRampToValueAtTime((s[3] || .1) * .16, t + .010);
          g2.gain.exponentialRampToValueAtTime(.0001, t + s[2] * .7);
          o2.connect(g2); g2.connect(master);
          o2.start(t); o2.stop(t + s[2] + .03);
        }
      });
    } catch (e) {}
  }
  function set(v) { try { localStorage.setItem('bz_sfx', v ? '1' : '0'); } catch (e) {} if (v) { unlock(); play('notif'); } }
  function setVolume(l) {
    if (!LEVELS[l]) return;
    try { localStorage.setItem('bz_sfx_vol', l); } catch (e) {}
    if (master) master.gain.value = LEVELS[l];
    unlock(); delete last.ok; lastAny = 0; play('ok');   // pré-visualização do nível escolhido
  }
  return { play: play, set: set, isOn: on, setVolume: setVolume, volume: level };
})();

/* Toque discreto (tap) só nos controlos principais — navegação inferior, abas,
   botões primários e itens de folha. Nunca em cada elemento clicável. */
document.addEventListener('click', function (e) {
  try {
    var t = e.target && e.target.closest && e.target.closest('.bn-item, .feed-tab-btn, .btn-primary, .sheet-item, .cs-item, .tb-btn, .cat-chip');
    if (t && !t.disabled && window.BzSfx) BzSfx.play('tap');
  } catch (err) {}
}, true);

/* ── Progresso de publicação (Out 2026) ──────────────────────────────────
   Ao publicar produto, post, reel ou história aparece um círculo com a
   percentagem no meio (ecrã inteiro, bloqueia toques) para a pessoa nunca
   ficar "no vácuo". A percentagem é REAL durante a preparação das imagens e o
   envio (XHR) e avança devagar enquanto o servidor processa; só chega a 100 %
   quando o servidor confirma.
     const pp = PublishProgress.start({ title:'A publicar o produto' });
     pp.to(30,'A preparar imagens…');   // salta (nunca recua) para 30 %
     pp.upload(frac);                    // 0..1 do envio → ocupa 30..92 %
     pp.waitServer();                    // 92 → 99 % devagar, à espera do servidor
     await pp.done('Produto publicado'); // 100 %, visto, som, e só depois resolve
     pp.fail();                          // fecha logo (a página mostra o erro)
   Se a pessoa sair da página a meio, o círculo fecha (a publicação continua). */
window.PublishProgress = (function () {
  var R = 54, C = 2 * Math.PI * R;
  var active = null;
  function reduced() {
    try { return matchMedia('(prefers-reduced-motion:reduce)').matches || document.documentElement.hasAttribute('data-motion-reduced'); } catch (e) { return false; }
  }
  function start(opts) {
    opts = opts || {};
    if (active) active.fail();
    var ov = document.createElement('div');
    ov.className = 'pp-overlay';
    ov.setAttribute('role', 'alertdialog');
    ov.setAttribute('aria-modal', 'true');
    ov.setAttribute('aria-label', opts.title || 'A publicar');
    ov.innerHTML =
      '<div class="pp-card">' +
        '<div class="pp-ring" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0">' +
          '<svg viewBox="0 0 120 120" aria-hidden="true">' +
            '<circle class="pp-track" cx="60" cy="60" r="' + R + '"/>' +
            '<circle class="pp-arc" cx="60" cy="60" r="' + R + '" stroke-dasharray="' + C.toFixed(2) + '" stroke-dashoffset="' + C.toFixed(2) + '"/>' +
          '</svg>' +
          '<span class="pp-pct">0<small>%</small></span>' +
          '<svg class="pp-check" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12"/></svg>' +
        '</div>' +
        '<div class="pp-title"></div>' +
        '<div class="pp-label" aria-live="polite"></div>' +
        '<div class="pp-hint">Não feche a aplicação</div>' +
      '</div>';
    document.body.appendChild(ov);
    document.body.classList.add('pp-open');
    var arc = ov.querySelector('.pp-arc'), pctEl = ov.querySelector('.pp-pct'), ring = ov.querySelector('.pp-ring');
    var titleEl = ov.querySelector('.pp-title'), labelEl = ov.querySelector('.pp-label'), hintEl = ov.querySelector('.pp-hint');
    titleEl.textContent = opts.title || 'A publicar';
    var st = { target: 0, shown: 0, cap: 100, raf: 0, closed: false, finishing: false, creeping: false, resolveDone: null };

    function paint() {
      var v = Math.max(0, Math.min(100, st.shown));
      arc.style.strokeDashoffset = (C * (1 - v / 100)).toFixed(2);
      var r = Math.round(v);
      pctEl.firstChild.nodeValue = String(r);
      ring.setAttribute('aria-valuenow', String(r));
    }
    function frame() {
      st.raf = 0;
      if (st.closed) return;
      if (st.creeping && st.target < st.cap) st.target = Math.min(st.cap, st.target + 0.045); // avança devagar à espera do servidor
      var diff = st.target - st.shown;
      if (reduced()) st.shown = st.target;
      else if (diff > 0.05) st.shown += Math.max(0.12, diff * 0.14);
      else st.shown = st.target;
      paint();
      if (st.shown < st.target || (st.creeping && st.target < st.cap)) st.raf = requestAnimationFrame(frame);
    }
    function kick() { if (!st.raf && !st.closed) st.raf = requestAnimationFrame(frame); }
    function remove(fast) {
      if (st.closed) return;
      st.closed = true;
      if (st.raf) cancelAnimationFrame(st.raf);
      document.removeEventListener('bz:spa-leave', onLeave);
      document.body.classList.remove('pp-open');
      if (active === ctrl) active = null;
      ov.classList.add('pp-out');
      setTimeout(function () { ov.remove(); }, fast ? 0 : 260);
    }
    function onLeave() { remove(true); if (st.resolveDone) st.resolveDone(); }
    document.addEventListener('bz:spa-leave', onLeave);

    var ctrl = {
      to: function (pct, label) {
        if (st.closed) return ctrl;
        st.creeping = false;
        if (pct > st.target) st.target = Math.min(99, pct);   // nunca recua, nunca chega a 100 antes do done()
        if (label) ctrl.label(label);
        kick(); return ctrl;
      },
      // fracção 0..1 do envio real → ocupa o intervalo [from, to] (por omissão 30..92 %)
      upload: function (frac, from, to) {
        from = from == null ? 30 : from; to = to == null ? 92 : to;
        return ctrl.to(from + (to - from) * Math.max(0, Math.min(1, frac || 0)));
      },
      label: function (text) {
        if (st.closed || !text || labelEl.textContent === text) return ctrl;
        labelEl.classList.remove('pp-label--in'); void labelEl.offsetWidth;
        labelEl.textContent = text; labelEl.classList.add('pp-label--in'); return ctrl;
      },
      // o envio acabou, falta a resposta do servidor: sobe devagar até 99 %
      waitServer: function (label) {
        if (st.closed) return ctrl;
        st.target = Math.max(st.target, 92); st.cap = 99; st.creeping = true;
        ctrl.label(label || 'A finalizar…'); kick(); return ctrl;
      },
      done: function (msg) {
        return new Promise(function (resolve) {
          if (st.closed) { resolve(); return; }
          st.resolveDone = resolve;
          st.creeping = false; st.finishing = true; st.target = 100;
          // acelera o último troço para fechar o anel sem esperas
          var t0 = performance.now();
          (function finish() {
            if (st.closed) { resolve(); return; }
            st.shown += Math.max(1.4, (100 - st.shown) * 0.3);
            if (st.shown >= 100 || reduced() || performance.now() - t0 > 700) st.shown = 100;
            paint();
            if (st.shown < 100) { requestAnimationFrame(finish); return; }
            ov.classList.add('pp-done');
            titleEl.textContent = msg || 'Publicado';
            labelEl.textContent = ''; hintEl.textContent = '';
            try { if (window.BazaresWeb && BazaresWeb.hapticSuccess) BazaresWeb.hapticSuccess(); } catch (e) {}
            try { if (window.BzSfx) BzSfx.play('publish'); } catch (e) {}
            setTimeout(function () { remove(false); resolve(); }, reduced() ? 500 : 950);
          })();
        });
      },
      fail: function () { remove(true); if (st.resolveDone) st.resolveDone(); },
      get closed() { return st.closed; }
    };
    active = ctrl;
    if (window.BzSfx) { try { BzSfx.play('upload'); } catch (e) {} }
    kick();
    return ctrl;
  }
  return { start: start, get active() { return active; } };
})();

// Envio de ficheiro com o círculo de progresso: send(onProgress) deve devolver
// a promessa do pedido (api.putFormProgress/postFormProgress). Fecha o círculo
// com o visto quando acaba; em erro fecha logo e deixa o erro seguir para quem chamou.
window.uploadWithRing = async function (title, doneMsg, send) {
  const pp = PublishProgress.start({ title });
  pp.to(8, 'A enviar…');
  try {
    const res = await send((f) => { pp.upload(f, 8, 92); if (f >= 1) pp.waitServer('A guardar…'); });
    await pp.done(doneMsg);
    return res;
  } catch (e) { pp.fail(); throw e; }
};

/* ── Carregamento de media (Out 2026) ─────────────────────────────────────
   Fotos e vídeos de produtos, posts, histórias e reels que demoram a chegar
   mostram um círculo com a percentagem no meio e uma frase que vai mudando
   ("A melhorar imagem", "A afinar as cores", …), em vez de um vazio.
   - Só aparece se a media demorar (> 0,18 s) e o bloco estiver visível — fotos
     que já estão em cache nunca piscam um loader.
   - Vídeo: a percentagem acompanha o estado real do buffer; foto: avança de forma
     suave até ~92 % e fecha nos 100 % quando a foto chega de facto.
   - Se falhar, mostra "Tentar de novo" em vez de ficar em branco para sempre.
   É automático: um observador deteta as imagens/vídeos destas áreas, por isso
   não é preciso mexer em cada ecrã que as desenha. */
window.BzLoader = (function () {
  var R = 26, C = 2 * Math.PI * R;
  var MSG = {
    image: ['A carregar imagem', 'A melhorar imagem', 'A afinar as cores', 'A ajustar a nitidez', 'Quase pronto'],
    video: ['A carregar vídeo', 'A preparar a reprodução', 'A melhorar a qualidade', 'A sincronizar o som', 'Quase pronto']
  };
  var RULES = [
    { sel: '.fc-img-frame > img.fc-img-fg', host: '.fc-img-frame' },
    { sel: '#main-img', host: '.pd-main-img' },
    { sel: '#story-img, #story-video', host: '#story-media', dark: true },
    { sel: '.reel-slide video.reel-fg, .reel-slide img.reel-fg', host: '.reel-slide', dark: true },
    { sel: '.fc-reel-teaser > img', host: '.fc-reel-teaser' }
  ];
  var ALL = RULES.map(function (r) { return r.sel; }).join(',');
  var states = [], raf = 0, io = null;

  function reduced() {
    try { return matchMedia('(prefers-reduced-motion:reduce)').matches || document.documentElement.hasAttribute('data-motion-reduced'); } catch (e) { return false; }
  }
  function isReady(el) {
    if (el.tagName === 'VIDEO') return el.readyState >= 3;
    return el.complete && el.naturalWidth > 0;
  }
  function hasSource(el) {
    return !!(el.currentSrc || el.getAttribute('src'));
  }
  function ruleFor(el) {
    for (var i = 0; i < RULES.length; i++) if (el.matches(RULES[i].sel)) return RULES[i];
    return null;
  }

  function watch(el) {
    if (!el || el._bzl) return;
    var rule = ruleFor(el); if (!rule) return;
    var host = el.closest(rule.host); if (!host) return;
    var st = { el: el, host: host, dark: !!rule.dark, kind: el.tagName === 'VIDEO' ? 'video' : 'image',
               loading: false, shown: false, ov: null, pct: 0, real: 0, t0: 0, shownAt: 0, msgAt: 0, msgI: 0, finishing: false, failed: false, visible: false };
    el._bzl = st;
    var begin = function () {
      if (st.failed) { removeOverlay(st); st.failed = false; }
      if (isReady(el) || !hasSource(el)) return;
      // Foto escondida (display:none, ex.: as outras fotos de um Reel) não carrega nem pinta — nunca mostrar
      // "A melhorar imagem…" por ela. Quando for mostrada, quem a mostra volta a chamar begin().
      if (el.tagName !== 'VIDEO' && !el.getClientRects().length) return;
      if (st.loading) return;
      st.loading = true; st.finishing = false; st.pct = 0; st.real = 0; st.t0 = performance.now();
      if (states.indexOf(st) < 0) states.push(st);
      kick();
    };
    st.begin = begin;
    if (el.tagName === 'VIDEO') {
      el.addEventListener('loadstart', begin);
      el.addEventListener('waiting', function () { if (!isReady(el)) begin(); });
      el.addEventListener('loadedmetadata', function () { st.real = Math.max(st.real, 28); });
      el.addEventListener('loadeddata', function () { st.real = Math.max(st.real, 58); });
      el.addEventListener('progress', function () {
        try {
          var b = el.buffered; if (!b.length) return;
          var ahead = b.end(b.length - 1) - el.currentTime;
          var need = Math.min(3, el.duration || 3);
          st.real = Math.max(st.real, Math.min(90, 58 + 32 * (ahead / need)));
        } catch (e) {}
      });
      el.addEventListener('canplay', function () { finish(st); });
      el.addEventListener('playing', function () { finish(st); });
    } else {
      el.addEventListener('load', function () { finish(st); });
    }
    el.addEventListener('error', function () { fail(st); });
    if (!io && 'IntersectionObserver' in window) {
      io = new IntersectionObserver(function (entries) {
        entries.forEach(function (en) {
          states.forEach(function (x) { if (x.host === en.target) x.visible = en.isIntersecting; });
          (en.target._bzlStates || []).forEach(function (x) { x.visible = en.isIntersecting; });
        });
        kick();
      }, { rootMargin: '60px' });
    }
    (host._bzlStates = host._bzlStates || []).push(st);
    if (io) io.observe(host); else st.visible = true;
    begin();
  }

  function kick() { if (!raf) raf = requestAnimationFrame(tick); }

  function buildOverlay(st) {
    var host = st.host;
    try { if (getComputedStyle(host).position === 'static') host.classList.add('bzl-rel'); } catch (e) {}
    var r = host.getBoundingClientRect();
    var ov = document.createElement('div');
    ov.className = 'bzl' + (st.dark ? ' bzl--dark' : '') + (r.height && r.height < 190 ? ' bzl--sm' : '');
    ov.setAttribute('role', 'status');
    ov.setAttribute('aria-live', 'polite');
    ov.innerHTML =
      '<div class="bzl-card">' +
        '<div class="bzl-ring"><svg viewBox="0 0 60 60" aria-hidden="true">' +
          '<circle class="bzl-track" cx="30" cy="30" r="' + R + '"/>' +
          '<circle class="bzl-arc" cx="30" cy="30" r="' + R + '" stroke-dasharray="' + C.toFixed(2) + '" stroke-dashoffset="' + C.toFixed(2) + '"/>' +
        '</svg><span class="bzl-pct">0%</span></div>' +
        '<div class="bzl-msg"></div>' +
      '</div>';
    host.appendChild(ov);
    st.ov = ov;
    st.arc = ov.querySelector('.bzl-arc');
    st.pctEl = ov.querySelector('.bzl-pct');
    st.msgEl = ov.querySelector('.bzl-msg');
    setMsg(st, MSG[st.kind][0]);
  }
  function setMsg(st, text) {
    if (!st.msgEl) return;
    st.msgEl.innerHTML = '<span class="bzl-m">' + text + '</span>';
  }
  function removeOverlay(st) {
    if (st.ov) { var o = st.ov; st.ov = null; o.classList.add('bzl--out'); setTimeout(function () { o.remove(); }, 220); }
    st.shown = false;
  }

  function tick(now) {
    raf = 0;
    var alive = false;
    for (var i = states.length - 1; i >= 0; i--) {
      var st = states[i];
      if (!st.loading) { states.splice(i, 1); continue; }
      if (!st.el.isConnected) continue;                     // página em cache — fica em pausa
      if (st.el.tagName !== 'VIDEO' && !st.el.getClientRects().length) {   // foto que entretanto ficou escondida: fecha o indicador
        st.loading = false; st.finishing = false; if (st.ov) removeOverlay(st); continue;
      }
      if (!st.shown && !st.visible) continue;                // fora do ecrã — o IntersectionObserver volta a acordar o ciclo
      alive = true;
      if (!st.shown) {
        if (now - st.t0 < 180) continue;                     // só aparece se demorar
        if (isReady(st.el)) { finish(st); continue; }
        buildOverlay(st); st.shown = true; st.shownAt = now; st.msgAt = now;
      }
      var t = (now - st.shownAt) / 1000;
      var sim = 92 * (1 - Math.exp(-t / 1.7));
      var target = st.finishing ? 100 : Math.min(99, Math.max(st.kind === 'video' ? 0 : sim, st.kind === 'video' ? Math.max(st.real, sim * .55) : 0));
      st.pct += (target - st.pct) * (st.finishing ? .35 : .12);
      var shown = Math.min(100, Math.round(st.pct));
      if (st.arc) st.arc.style.strokeDashoffset = (C * (1 - st.pct / 100)).toFixed(2);
      if (st.pctEl) st.pctEl.textContent = shown + '%';
      if (!st.finishing && now - st.msgAt > 1500) {
        st.msgAt = now;
        if (t > 11) setMsg(st, 'A ligação está lenta… a continuar');
        else { st.msgI = Math.min(st.msgI + 1, st.pct > 80 ? MSG[st.kind].length - 1 : MSG[st.kind].length - 2); setMsg(st, MSG[st.kind][st.msgI]); }
      }
      if (st.finishing && st.pct > 99.2) { st.loading = false; removeOverlay(st); }
    }
    if (alive) kick();
  }

  function finish(st) {
    if (!st.loading) { if (st.failed) { st.failed = false; removeOverlay(st); } return; }
    if (!st.shown) { st.loading = false; return; }          // nunca chegou a aparecer — nada a fechar
    st.finishing = true; kick();
    if (!st.el.isConnected) { st.loading = false; removeOverlay(st); }   // cache SPA: limpa já
  }
  function fail(st) {
    st.loading = false; st.finishing = false;
    if (!st.el.getAttribute('src') && !st.el.currentSrc) return;
    if (!st.ov) buildOverlay(st);
    st.shown = true; st.failed = true;
    st.ov.classList.add('bzl--err');
    st.ov.querySelector('.bzl-card').innerHTML =
      '<div class="bzl-ring bzl-ring--err"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><line x1="12" y1="7.5" x2="12" y2="12.5"/><circle cx="12" cy="16.2" r=".6" fill="currentColor"/></svg></div>' +
      '<div class="bzl-msg"><span class="bzl-m">Não foi possível carregar</span></div>' +
      '<button type="button" class="bzl-retry">Tentar de novo</button>';
    st.ov.querySelector('.bzl-retry').addEventListener('click', function (e) {
      e.stopPropagation(); e.preventDefault();
      var el = st.el;
      st.failed = false; removeOverlay(st);
      try {
        if (el.tagName === 'VIDEO') { el.load(); }
        else { var u = el.getAttribute('src'); el.removeAttribute('src'); el.setAttribute('src', u); }
      } catch (err) {}
      st.begin();
    });
  }

  // Imagem cujo src muda depois de já observada (ex.: miniaturas da página de produto)
  function srcChanged(el) {
    var st = el._bzl; if (!st) return;
    st.loading = false; st.finishing = false;
    if (st.ov) { var o = st.ov; st.ov = null; st.shown = false; o.remove(); }
    st.begin();
  }

  function scan(root) {
    if (!root || root.nodeType !== 1) return;
    if (root.matches && root.matches(ALL)) watch(root);
    if (root.querySelectorAll) root.querySelectorAll(ALL).forEach(watch);
  }
  var pending = [], scanRaf = 0;
  function flushScan() {
    scanRaf = 0;
    var list = pending; pending = [];
    list.forEach(function (n) { if (n.isConnected) scan(n); });
  }
  function init() {
    scan(document.body);
    new MutationObserver(function (muts) {
      muts.forEach(function (m) {
        if (m.type === 'attributes') { if (m.target._bzl) srcChanged(m.target); return; }
        m.addedNodes.forEach(function (n) { if (n.nodeType === 1) pending.push(n); });
      });
      if (pending.length && !scanRaf) scanRaf = requestAnimationFrame(flushScan);
    }).observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['src'] });
    // páginas repostas da cache SPA: limpa overlays de media que entretanto já chegou e retoma o resto
    document.addEventListener('bazares:sparestore', function () {
      document.querySelectorAll('.bzl').forEach(function (o) {
        var host = o.parentElement, ok = false;
        (host && host._bzlStates || []).forEach(function (x) { if (isReady(x.el)) ok = true; });
        if (ok) o.remove();
      });
      kick();
    });
    window.addEventListener('pageshow', kick);
  }
  if (document.body) init(); else document.addEventListener('DOMContentLoaded', init);
  return { watch: watch, scan: scan };
})();

function bzCartFly(src) {
  try {
    if (!src || (window.matchMedia && matchMedia('(prefers-reduced-motion:reduce)').matches)) return;
    var tgt = document.querySelector('.tb-cart-btn'); if (!tgt) return;
    var a = src.getBoundingClientRect(), b = tgt.getBoundingClientRect();
    var x0 = a.left + a.width / 2 - 17, y0 = a.top + a.height / 2 - 17;
    var x1 = b.left + b.width / 2 - 17, y1 = b.top + b.height / 2 - 17;
    var d = document.createElement('div');
    d.className = 'bz-fly';
    d.style.transform = 'translate(' + x0 + 'px,' + y0 + 'px)';
    d.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="9" cy="21" r="1"/><circle cx="20" cy="21" r="1"/><path d="M1 1h4l2.68 13.39a2 2 0 0 0 2 1.61h9.72a2 2 0 0 0 2-1.61L23 6H6"/></svg>';
    document.body.appendChild(d);
    d.animate([
      { transform: 'translate(' + x0 + 'px,' + y0 + 'px) scale(1)', opacity: 1 },
      { transform: 'translate(' + (x0 + (x1 - x0) * .5) + 'px,' + (Math.min(y0, y1) - 70) + 'px) scale(1.2)', opacity: 1, offset: .45 },
      { transform: 'translate(' + x1 + 'px,' + y1 + 'px) scale(.3)', opacity: .7 }
    ], { duration: 720, easing: 'cubic-bezier(.4,0,.2,1)' }).onfinish = function () { d.remove(); };
  } catch (e) {}
}
function bzCartBump() {
  var el = document.getElementById('tb-cart-count');
  if (!el) return;
  el.classList.remove('bz-bump'); void el.offsetWidth; el.classList.add('bz-bump');
}
function bzCartCardFx(src) {
  if (window.BzSfx) BzSfx.play('cart');
  try { if (window.BazaresWeb && BazaresWeb.hapticLight) BazaresWeb.hapticLight(); } catch (e) {}
  bzCartFly(src);
  var c = document.getElementById('pd-cart-card');
  if (!c || c.classList.contains('done')) return;
  c.classList.add('done');
  var r = document.createElement('span'); r.className = 'bz-rp'; c.appendChild(r);
  setTimeout(function () { r.remove(); }, 700);
  setTimeout(function () { c.classList.remove('done'); }, 1900);
}
function bzCartCardReset() {
  var c = document.getElementById('pd-cart-card'); if (c) c.classList.remove('done');
  if (window.BzSfx) BzSfx.play('err');
}


// ─── Um só cabeçalho no feed (bzFeedSolo) ───────────────────────────────
// Passado o topo, o #topbar sai e as abas do feed (Para si/Seguindo/…) assumem o lugar;
// nunca podem aparecer as duas empilhadas. Vive aqui (e não no script da home) porque o
// router SPA, ao voltar atrás, repõe o DOM guardado SEM reexecutar o script da página —
// o listener da home já tinha sido removido em 'bz:spa-leave' e o cabeçalho duplicava.
(function () {
  var raf = 0, dirty = true, anchorY = 0, barH = 64, solo = false;
  // PERF (ronda 197): a posição do marcador e a altura do cabeçalho só são lidas do layout
  // quando algo mudou (resize/ResizeObserver/settle) — durante o scroll não há leituras de
  // layout nem escrita na classe do <html> se o valor não mudou.
  function measure(a) {
    var tb = document.getElementById('topbar');
    barH = (tb && tb.offsetHeight) || 64;
    anchorY = a.getBoundingClientRect().top + (window.scrollY || document.documentElement.scrollTop || 0);
    dirty = false;
  }
  function update() {
    raf = 0;
    var root = document.documentElement;
    var a = document.getElementById('feed-tabs-anchor');
    if (!a || !a.isConnected) { if (solo) { solo = false; root.classList.remove('bz-feed-solo'); } dirty = true; return; }
    if (dirty) measure(a);
    var y = window.scrollY || root.scrollTop || 0;
    var want = y > 4 && (anchorY - y) <= barH;
    if (want !== solo) { solo = want; root.classList.toggle('bz-feed-solo', want); }
  }
  function sched() { if (!raf) raf = requestAnimationFrame(update); }
  function markDirty() { dirty = true; sched(); }
  function settle() { dirty = true; update(); setTimeout(function () { dirty = true; update(); }, 60); setTimeout(function () { dirty = true; update(); }, 400); setTimeout(function () { dirty = true; update(); }, 1200); }
  window.bzFeedSoloUpdate = settle;
  window.addEventListener('scroll', sched, { passive: true });
  window.addEventListener('resize', markDirty);
  window.addEventListener('pageshow', settle);
  document.addEventListener('bazares:sparestore', settle);
  document.addEventListener('bazares:spanavigate', settle);
  document.addEventListener('bz:spa-leave', function () { solo = false; dirty = true; document.documentElement.classList.remove('bz-feed-solo'); });
  try {
    new ResizeObserver(markDirty).observe(document.body);
  } catch (_) {}
})();

// ─── Foto de perfil / capa: menu ao tocar (Ver · Trocar · Usar a câmara) ───────────
async function changeAvatarPhoto(onDone, opts) {
  const inp = document.createElement('input');
  inp.type = 'file';
  inp.accept = 'image/jpeg,image/png,image/webp';
  if (opts && opts.capture) inp.setAttribute('capture', opts.capture);
  inp.style.display = 'none';
  document.body.appendChild(inp);
  inp.addEventListener('change', async () => {
    const file = inp.files && inp.files[0];
    try { inp.remove(); } catch (_) {}
    if (!file) return;
    if (!['image/jpeg', 'image/jpg', 'image/png', 'image/webp'].includes(file.type)) { toast('Use uma imagem JPG, PNG ou WEBP.', 'warn'); return; }
    if (file.size > 15 * 1024 * 1024) { toast('A imagem deve ter no máximo 15MB.', 'warn'); return; }
    let blob = file;
    try { if (window.MediaCompress) blob = await MediaCompress.compressImage(file, 800, 0.85); } catch (_) { blob = file; }
    try {
      const fd = new FormData(); fd.append('avatar', blob, file.name || 'avatar.jpg');
      const res = await uploadWithRing('A actualizar a foto', 'Foto actualizada', (cb) => api.putFormProgress('/users/me', fd, cb));
      const u = res?.data?.user || {};
      if (u.avatarUrl && Session.user) Session._user = { ...Session.user, avatarUrl: u.avatarUrl };
      toast('Foto de perfil actualizada.', 'ok', 3800, { silent: true });
      if (typeof onDone === 'function') onDone(u.avatarUrl || '');
    } catch (err) { toast(apiErrorMessage(err), 'err'); }
  }, { once: true });
  inp.click();
}
window.changeAvatarPhoto = changeAvatarPhoto;

// openPhotoMenu({ kind:'avatar'|'cover', url, own, onDone })
function openPhotoMenu(o) {
  o = o || {};
  const isCover = o.kind === 'cover';
  const noun = isCover ? 'foto de capa' : 'foto de perfil';
  const change = o.change || (isCover ? changeCoverPhoto : changeAvatarPhoto);
  const done = o.onDone || (() => location.reload());
  if (!document.getElementById('bz-pm-css')) {
    const st = document.createElement('style'); st.id = 'bz-pm-css';
    st.textContent = '.bz-pm-bd{position:fixed;inset:0;z-index:100200;background:rgba(0,0,0,.5);display:flex;align-items:flex-end;justify-content:center;animation:bzpmf .15s ease}'
      + '.bz-pm{width:100%;max-width:520px;background:var(--surf,#fff);color:var(--text,#111);border-radius:20px 20px 0 0;padding:8px 8px calc(10px + env(safe-area-inset-bottom,0px));animation:bzpmu .2s ease}'
      + '.bz-pm::before{content:"";display:block;width:38px;height:4px;border-radius:4px;background:var(--brd,#d5d9de);margin:2px auto 8px}'
      + '.bz-pm button{display:flex;align-items:center;gap:14px;width:100%;min-height:52px;padding:0 14px;border:0;background:none;color:inherit;font:inherit;font-size:16px;font-weight:600;text-align:left;border-radius:12px;cursor:pointer}'
      + '.bz-pm button:active{background:var(--surf2,#f2f4f5)}.bz-pm button svg{flex:none;color:var(--b-700,#0a7d36)}'
      + '.bz-pm .bz-pm-x{justify-content:center;color:var(--t3,#667);margin-top:4px}'
      + '@keyframes bzpmu{from{transform:translateY(100%)}to{transform:none}}@keyframes bzpmf{from{opacity:0}to{opacity:1}}';
    document.head.appendChild(st);
  }
  const bd = document.createElement('div'); bd.className = 'bz-pm-bd';
  const close = () => { try { bd.remove(); } catch (_) {} Bazares.ScrollLock && Bazares.ScrollLock.unlock(); document.removeEventListener('bz:spa-leave', close); };
  const rows = [];
  if (o.url) rows.push(['eye', 'Ver ' + noun, () => openImageLightbox([typeof cldImg === 'function' ? cldImg(o.url, 1600) : o.url], 0)]);
  if (Array.isArray(o.extraRows)) rows.push(...o.extraRows);
  if (o.own) {
    rows.push(['image', 'Trocar ' + noun, () => change(done)]);
    rows.push(['camera', 'Usar a câmara', () => change(done, { capture: isCover ? 'environment' : 'user' })]);
  }
  if (!rows.length) return;
  const sheet = document.createElement('div'); sheet.className = 'bz-pm'; sheet.setAttribute('role', 'dialog');
  rows.forEach(([ic, label, fn]) => {
    const b = document.createElement('button'); b.type = 'button';
    b.innerHTML = icon(ic, 22, 1.8) + '<span></span>'; b.lastChild.textContent = label;
    b.onclick = () => { close(); fn(); };
    sheet.appendChild(b);
  });
  const x = document.createElement('button'); x.type = 'button'; x.className = 'bz-pm-x'; x.textContent = 'Cancelar'; x.onclick = close;
  sheet.appendChild(x); bd.appendChild(sheet);
  const openedAt = Date.now(); // o toque que abriu o menu (ex.: premir e manter) não o pode fechar ao levantar o dedo
  bd.addEventListener('click', e => { if (e.target === bd && Date.now() - openedAt > 400) close(); });
  document.body.appendChild(bd);
  Bazares.ScrollLock && Bazares.ScrollLock.lock();
  document.addEventListener('bz:spa-leave', close, { once: true });
}
window.openPhotoMenu = openPhotoMenu;


// ─── PERF-1: marca "a deslizar" no <html> ───────────────────────────────
// O CSS (PERF-1 no fim de style.css) usa html.is-scrolling para pausar as
// animações decorativas infinitas durante o scroll. Capture=true apanha
// também contentores com scroll próprio (carrosséis, listas internas).
(function () {
  const root = document.documentElement;
  let on = false, t = 0;
  const off = () => { on = false; root.classList.remove('is-scrolling'); };
  document.addEventListener('scroll', () => {
    if (!on) { on = true; root.classList.add('is-scrolling'); }
    clearTimeout(t);
    t = setTimeout(off, 150);
  }, { passive: true, capture: true });
})();

// Acessibilidade: todo o botão de fechar de janelas/folhas ganha rótulo "Fechar" (leitores de ecrã) sem mexer em cada página.
(function () {
  try {
    const SEL = '.modal-x:not([aria-label])';
    const fix = (r) => { if (r && r.querySelectorAll) r.querySelectorAll(SEL).forEach((b) => b.setAttribute('aria-label', 'Fechar')); };
    const arranca = () => {
      fix(document);
      window.BzAdded.on((n) => {
        if (n.matches && n.matches(SEL)) n.setAttribute('aria-label', 'Fechar');
        fix(n);
      });
    };
    if (document.body) arranca(); else document.addEventListener('DOMContentLoaded', arranca, { once: true });
  } catch (e) { /* nunca pode partir a página */ }
})();


// ═══════════════════════════════════════════════════════════════════
// RONDA 160 — Pesquisa instantânea, fotos nas notificações, vistos
// recentemente. Tudo aditivo; as funções antigas continuam a existir.
// ═══════════════════════════════════════════════════════════════════

// Lê a URL de uma imagem, qualquer que seja a forma como a API a devolve
function bzImgUrl(x) {
  if (!x) return '';
  if (typeof x === 'string') return x;
  return x.url || x.secure_url || x.src || '';
}
function bzPickImage(o) {
  if (!o || typeof o !== 'object') return '';
  const im = Array.isArray(o.images) && o.images[0];
  const md = Array.isArray(o.media) && o.media[0];
  return bzImgUrl(o.imageUrl || o.image || o.photo || o.thumbnail || o.thumb || o.coverUrl || o.cover || im || md)
    || (o.product ? bzPickImage(o.product) : '');
}
function bzPickAvatar(o) {
  if (!o || typeof o !== 'object') return '';
  return bzImgUrl(o.avatarUrl || o.avatar || o.photoUrl || o.profilePhoto || o.photo || o.logoUrl || o.logo || o.imageUrl || o.image);
}

// Miniatura quadrada com foto (ou ícone) — usada nas sugestões, notificações e vistos recentemente
function bzThumb(url, size, shape, iconName, label, ref) {
  const r = shape === 'round' ? '50%' : Math.round(size * 0.24) + 'px';
  if (url) {
    return `<span class="bz-th" style="width:${size}px;height:${size}px;border-radius:${r}"><img src="${esc(cldImg(url, size * 2))}" alt="" loading="lazy" decoding="async"></span>`;
  }
  if (shape === 'round' && label) return avatar(label, size, null);
  const _ref = bzPhotoRefAttrs(ref, size, 'th'); if (_ref) bzQueueOwnerAvatars();
  return `<span class="bz-th bz-th--ph"${_ref} style="width:${size}px;height:${size}px;border-radius:${r}">${icon(iconName || 'box', Math.round(size * 0.46), 1.8)}</span>`;
}

// ─── Sugestões instantâneas (estilo Facebook) ────────────────────────
// A cada letra: 1) linhas de texto locais aparecem NA HORA (pesquisas recentes,
// categorias, títulos já vistos); 2) logo a seguir chegam pessoas, lojas e
// produtos COM foto. Respostas antigas nunca pisam as novas.
const BzSuggest = (() => {
  const nrm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  const memo = new Map();            // q normalizado → { t, people, bazars, products }
  const TTL = 5 * 60 * 1000;
  const gens = new WeakMap();
  const timers = new WeakMap();

  function hl(text, q) {
    const t = String(text || ''), nq = nrm(q).trim();
    if (!nq) return esc(t);
    let norm = '', map = [];
    for (let i = 0; i < t.length; i++) {
      const n = t[i].normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase() || t[i].toLowerCase();
      for (const ch of n) { norm += ch; map.push(i); }
    }
    const at = norm.indexOf(nq);
    if (at < 0) return esc(t);
    const s = map[at], e = map[Math.min(at + nq.length - 1, map.length - 1)] + 1;
    return esc(t.slice(0, s)) + '<b>' + esc(t.slice(s, e)) + '</b>' + esc(t.slice(e));
  }

  function cached(nq) {
    const hit = memo.get(nq);
    if (hit && Date.now() - hit.t < TTL) return hit;
    return null;
  }
  // Resultado mais próximo já conhecido: filtra o de um prefixo mais curto
  function nearest(nq) {
    for (let n = nq.length - 1; n >= 1; n--) {
      const h = cached(nq.slice(0, n));
      if (h) {
        const f = (arr, key) => arr.filter((x) => nrm(key(x)).includes(nq));
        return {
          people: f(h.people, (u) => (u.name || '') + ' ' + (u.username || '')),
          bazars: f(h.bazars, (b) => b.name || b.label || ''),
          products: f(h.products, (p) => p.title || p.name || ''),
          partial: true
        };
      }
    }
    return null;
  }

  function textRows(q, ent) {
    const nq = nrm(q).trim();
    if (!nq) return [];
    const out = [], seen = new Set();
    const add = (s, ico) => { const k = nrm(s); if (!s || k === nq || seen.has(k) || !k.includes(nq)) return; seen.add(k); out.push({ s, ico }); };
    Bazares.RecentSearches.get().forEach((s) => add(s, 'clock'));
    (window.CATS || []).forEach((c) => add(c.l, 'search'));
    (ent && ent.products || []).forEach((p) => add(p.title || p.name, 'search'));
    // as que começam pelo texto ficam primeiro
    out.sort((a, b) => (nrm(b.s).startsWith(nq) ? 1 : 0) - (nrm(a.s).startsWith(nq) ? 1 : 0));
    return out.slice(0, 3);
  }

  const mt = (n) => fmtMT(n);
  function personRow(u, q) {
    return `<div class="sg-row" role="option" data-sg="person" data-id="${esc(u.id)}">${bzThumb(bzPickAvatar(u), 40, 'round', 'user', u.name)}
      <div class="sg-t"><span class="sg-name">${hl(u.name, q)}</span><span class="sg-sub">${u.username ? '@' + esc(u.username) : 'Pessoa'}</span></div><span class="sg-kind">Pessoa</span></div>`;
  }
  function bazarRow(b, q) {
    const nm = b.name || b.label || '';
    const logo = bzImgUrl(bazarLogo(b) || b.logo || b.avatarUrl);
    return `<div class="sg-row" role="option" data-sg="bazar" data-id="${esc(b.slug || b.id)}">${bzThumb(logo, 40, 'sq', 'store', nm, { id: b.sellerId || b.ownerId || null, bazar: b.slug || b.id })}
      <div class="sg-t"><span class="sg-name">${hl(nm, q)}</span><span class="sg-sub">${esc([b.city, b.category].filter(Boolean).join(' · ') || 'Loja')}</span></div><span class="sg-kind">Loja</span></div>`;
  }
  function productRow(p, q) {
    const price = p.salePrice != null && Number(p.salePrice) > 0 ? p.salePrice : p.price;
    return `<div class="sg-row" role="option" data-sg="product" data-id="${esc(p.id)}">${bzThumb(bzPickImage(p), 40, 'sq', 'box')}
      <div class="sg-t"><span class="sg-name">${hl(p.title || p.name, q)}</span><span class="sg-sub sg-price">${price != null ? mt(price) : 'Produto'}</span></div><span class="sg-kind">Produto</span></div>`;
  }

  function paint(dd, q, ent, loading) {
    const rows = textRows(q, ent);
    const people = (ent && ent.people || []).slice(0, 3);
    const bazars = (ent && ent.bazars || []).slice(0, 3);
    const prods = (ent && ent.products || []).slice(0, 4);
    let h = `<div class="sg-list" role="listbox">`;
    const allRow = `<div class="sg-row sg-row--all" role="option" data-sg="q" data-q="${esc(q)}"><span class="sg-qi sg-qi--on">${icon('search', 16, 2.2)}</span><div class="sg-t"><span class="sg-name">Pesquisar “${esc(q)}”</span><span class="sg-sub">Ver todos os resultados</span></div><span class="sg-go">${icon('arrowRight', 14, 2.2)}</span></div>`;
    h += allRow;
    h += rows.map((r) => `<div class="sg-row sg-row--q" role="option" data-sg="q" data-q="${esc(r.s)}"><span class="sg-qi">${icon(r.ico, 16, 2)}</span><div class="sg-t"><span class="sg-name">${hl(r.s, q)}</span></div><span class="sg-go">${icon('arrowRight', 14, 2.2)}</span></div>`).join('');
    h += people.map((u) => personRow(u, q)).join('') + bazars.map((b) => bazarRow(b, q)).join('') + prods.map((p) => productRow(p, q)).join('');
    if (loading && !people.length && !bazars.length && !prods.length) {
      h += '<div class="sg-skel"><i></i><i></i><i></i></div>';
    }
    h += '</div>';
    dd.innerHTML = h;
    dd.classList.add('sg-dd');
    dd.hidden = false; dd.style.display = 'block';
  }

  async function fetchAll(q) {
    const authed = !!(window.Session && Session.user);
    const [pr, bz, pe] = await Promise.allSettled([
      api.get('/products', { q, limit: 4 }),
      api.get('/bazars', { q, limit: 3 }),
      authed ? api.get('/users/search/mentions', { q }) : Promise.resolve(null)
    ]);
    const ok = (r) => r.status === 'fulfilled' ? r.value : null;
    const products = (ok(pr)?.data?.products) || [];
    const bazars = (ok(bz)?.data?.bazars) || [];
    const people = (ok(pe)?.data?.users) || [];
    if (!products.length && !bazars.length && !people.length && !ok(pr) && !ok(bz)) {
      // plano B: endpoint antigo de sugestões
      try {
        const r = await api.get('/search/suggestions', { q });
        const sg = r?.data?.suggestions || [];
        return {
          t: Date.now(), people: [],
          bazars: sg.filter((s) => s.type === 'bazar').map((s) => ({ id: s.id, slug: s.slug, name: s.label, logoUrl: s.logoUrl })),
          products: sg.filter((s) => s.type === 'product').map((s) => ({ id: s.id, title: s.label, price: undefined, imageUrl: bzPickImage(s) }))
        };
      } catch (e) { return { t: Date.now(), people: [], bazars: [], products: [] }; }
    }
    return { t: Date.now(), people: people.slice(0, 3), bazars: bazars.slice(0, 3), products: products.slice(0, 4) };
  }

  // Ponto de entrada: chamado a CADA letra
  function run(q, dd, opts) {
    q = String(q || '').trim();
    if (!dd) return;
    if (!q) { clear(dd); return; }
    const nq = nrm(q);
    const gen = (gens.get(dd) || 0) + 1; gens.set(dd, gen);
    dd._sgOpts = opts || {};
    bind(dd);
    const hit = cached(nq);
    if (hit) { paint(dd, q, hit, false); return; }                 // já conhecido → instantâneo
    paint(dd, q, nearest(nq), true);                                // aproximação imediata (0 ms)
    clearTimeout(timers.get(dd));
    timers.set(dd, setTimeout(async () => {
      const ent = await fetchAll(q);
      if (gens.get(dd) !== gen) return;                             // chegou tarde: já há outra letra
      memo.set(nq, ent);
      if (memo.size > 60) memo.delete(memo.keys().next().value);
      paint(dd, q, ent, false);
    }, 110));
  }

  function clear(dd) {
    if (!dd) return;
    gens.set(dd, (gens.get(dd) || 0) + 1);
    clearTimeout(timers.get(dd));
    dd.hidden = true; dd.style.display = 'none'; dd.innerHTML = '';
  }

  function bind(dd) {
    if (dd._sgBound) return;
    dd._sgBound = true;
    dd.addEventListener('click', (e) => {
      const r = e.target.closest('[data-sg]'); if (!r) return;
      e.stopPropagation();
      const o = dd._sgOpts || {}, kind = r.dataset.sg;
      if (kind === 'q') {
        const term = r.dataset.q || '';
        Bazares.RecentSearches.add(term);
        clear(dd);
        if (o.onQuery) o.onQuery(term); else { try { collapseGlobalSearch(); } catch (_) {} go('search.html', { q: term }); }
        return;
      }
      clear(dd);
      try { collapseGlobalSearch(); } catch (_) {}
      if (kind === 'person') go('pessoa.html', { id: r.dataset.id });
      else if (kind === 'bazar') go('bazar.html', { id: r.dataset.id });
      else if (kind === 'product') go('product.html', { id: r.dataset.id });
    });
  }

  return { run, clear, hl };
})();
window.BzSuggest = BzSuggest;

// ─── Notificações com foto ───────────────────────────────────────────
// Se a notificação é de uma PESSOA (começou a seguir, comentou, pediu amizade…)
// mostra a foto da pessoa; se é de um PRODUTO mostra a foto do produto; senão
// ícone do tipo. Usa o que o servidor já enviar e completa o que faltar.
function bzNotifActor(n) {
  const d = (n && (n.data || n.meta || n.payload)) || {};
  const a = n.actor || n.sender || n.fromUser || n.from || n.user || d.actor || d.sender || d.fromUser || d.user || null;
  const photo = bzPickAvatar(a) || bzImgUrl(n.actorAvatarUrl || n.actorAvatar || n.senderAvatar || d.actorAvatarUrl || d.avatarUrl);
  const name = (a && (a.name || a.username)) || n.actorName || n.senderName || d.actorName || d.name || '';
  const id = (a && a.id) || n.actorId || n.senderId || n.fromUserId || d.actorId || d.userId || '';
  return { photo, name, id };
}
function bzNotifProductImg(n) {
  const d = (n && (n.data || n.meta || n.payload)) || {};
  return bzPickImage(n.product) || bzImgUrl(n.productImage || n.productImageUrl || n.imageUrl || n.image || d.productImage || d.productImageUrl || d.imageUrl || d.image) || bzPickImage(d.product);
}
function bzNotifIds(n) {
  const d = (n && (n.data || n.meta || n.payload)) || {};
  const link = String(n.link || d.link || '');
  let productId = n.productId || d.productId || (n.product && n.product.id) || '';
  let userId = bzNotifActor(n).id || '';
  let m;
  if (!productId && (m = link.match(/product(?:\.html)?[?/].*?(?:id=)?([0-9a-f-]{8,}|[a-z0-9-]{6,})/i)) && /product/i.test(link)) {
    const q = link.match(/[?&]id=([^&#]+)/); productId = q ? decodeURIComponent(q[1]) : '';
  }
  if (!userId && /pessoa/i.test(link)) { const q = link.match(/[?&]id=([^&#]+)/); userId = q ? decodeURIComponent(q[1]) : ''; }
  return { productId, userId };
}
// Tipo da notificação → ícone de selo e cor
function bzNotifKind(n) {
  const s = ((n.type || '') + ' ' + (n.title || '') + ' ' + (n.message || '')).toLowerCase();
  const has = (...w) => w.some((x) => s.includes(x));
  if (has('seguir', 'segue', 'follow', 'seguidor')) return { k: 'follow', ico: 'userPlus', person: true };
  if (has('amizade', 'amigo', 'friend')) return { k: 'friend', ico: 'users', person: true };
  if (has('mensagem', 'message', 'chat')) return { k: 'chat', ico: 'chat', person: true };
  if (has('comentou', 'comentário', 'comentario', 'comment', 'respondeu')) return { k: 'comment', ico: 'chat', person: true };
  if (has('gostou', 'reagiu', 'like', 'reaç', 'reac')) return { k: 'like', ico: 'heart', person: true };
  if (has('mencion')) return { k: 'mention', ico: 'at', person: true };
  if (has('encomenda', 'pedido', 'order', 'compra', 'entrega')) return { k: 'order', ico: 'box', product: true };
  if (has('pagamento', 'levantamento', 'depósito', 'deposito', 'carteira', 'wallet', 'taxa', 'comiss')) return { k: 'pay', ico: 'wallet' };
  if (has('avalia', 'review', 'estrela')) return { k: 'review', ico: 'star', product: true };
  if (has('produto', 'stock', 'preço', 'preco', 'promo', 'oferta', 'destaque')) return { k: 'product', ico: 'box', product: true };
  if (has('verific', 'conta', 'segurança', 'seguranca', 'palavra-passe')) return { k: 'account', ico: 'shield' };
  return { k: 'info', ico: 'bell' };
}
// "Darwin começou a te seguir" → "Darwin" (para as iniciais, quando não há foto)
function bzNameFromMsg(n) {
  const m = String(n.message || n.title || '').match(/^([^\s,:.]+(?:\s[^\s,:.]+)?)\s+(?:começou|comecou|comentou|gostou|reagiu|enviou|pediu|aceitou|mencionou|respondeu|partilhou|segue|te\s)/i);
  return m ? m[1] : '';
}
const _bzNotifCache = new Map();
function bzNotifLeadHtml(n, size) {
  size = size || 46;
  const kind = bzNotifKind(n), act = bzNotifActor(n), pimg = bzNotifProductImg(n), ids = bzNotifIds(n);
  const name = act.name || bzNameFromMsg(n);
  let main;
  if (kind.person && (act.photo || name || ids.userId)) {
    main = bzThumb(act.photo, size, 'round', 'user', name || '?');
  } else if ((kind.product || pimg || ids.productId) && (pimg || ids.productId)) {
    main = bzThumb(pimg, size, 'sq', 'box');
  } else {
    main = `<span class="bz-th bz-th--kind bz-k-${kind.k}" style="width:${size}px;height:${size}px;border-radius:50%">${icon(kind.ico, Math.round(size * 0.44), 2)}</span>`;
  }
  const hydr = (!act.photo && ids.userId && kind.person) ? `data-nu="${esc(ids.userId)}"` : ((!pimg && ids.productId && !kind.person) ? `data-np="${esc(ids.productId)}"` : '');
  const badge = (kind.k !== 'info' && !/bz-th--kind/.test(main)) ? `<span class="nl-badge bz-k-${kind.k}">${icon(kind.ico, 11, 2.4)}</span>` : '';
  return `<span class="nl" style="width:${size}px;height:${size}px" data-nm="${esc(name)}" ${hydr}>${main}${badge}</span>`;
}
// Completa as fotos que o servidor não mandou (uma vez por produto/pessoa)
function bzNotifHydrate(root) {
  (root || document).querySelectorAll('.nl[data-np],.nl[data-nu]').forEach((el) => {
    const pid = el.dataset.np, uid = el.dataset.nu;
    const key = pid ? 'p:' + pid : 'u:' + uid;
    el.removeAttribute('data-np'); el.removeAttribute('data-nu');
    if (!_bzNotifCache.has(key)) {
      _bzNotifCache.set(key, pid
        ? bzFetchProductImage(pid).then((u) => ({ url: u }))
        : api.get('/users/' + encodeURIComponent(uid) + '/view').then((r) => { const d = r?.data || {}; const u = d.user || d; return { url: bzPickAvatar(u), name: u.name }; }).catch(() => ({ url: '' })));
    }
    _bzNotifCache.get(key).then((res) => {
      if (!res || !res.url || !el.isConnected) return;
      const size = parseInt(el.style.width, 10) || 46;
      const th = el.querySelector('.bz-th');
      if (th) th.outerHTML = bzThumb(res.url, size, pid ? 'sq' : 'round', 'box', res.name || el.dataset.nm);
    });
  });
}

// ─── Vistos recentemente ─────────────────────────────────────────────
// Guardado no telemóvel (funciona sempre, mesmo sem rede) e juntado com o do servidor.
const BZ_RV_KEY = 'bz_recently_viewed_v2';
function bzRvLoad() { try { const l = JSON.parse(localStorage.getItem(BZ_RV_KEY) || '[]'); return Array.isArray(l) ? l : []; } catch (_) { return []; } }
function trackRecentlyViewed(p) {
  if (!p || !p.id) return;
  try {
    const slim = { id: p.id, title: p.title || p.name || '', price: p.price, salePrice: p.salePrice, originalPrice: p.originalPrice,
      image: bzPickImage(p), bazarName: (p.bazar && p.bazar.name) || p.bazarName || '', t: Date.now() };
    const l = bzRvLoad().filter((x) => x.id !== p.id);
    l.unshift(slim);
    localStorage.setItem(BZ_RV_KEY, JSON.stringify(l.slice(0, 40)));
  } catch (_) {}
}
function bzRvRemove(id) { try { localStorage.setItem(BZ_RV_KEY, JSON.stringify(bzRvLoad().filter((x) => String(x.id) !== String(id)))); } catch (_) {} }
function bzRvClear() { try { localStorage.removeItem(BZ_RV_KEY); } catch (_) {} }
// Junta local + servidor (sem repetidos, mais recente primeiro)
async function bzRvList() {
  const local = bzRvLoad();
  let remote = [];
  try {
    const r = await Bazares.Endpoints.users.getMeRecentlyViewed({ limit: 30 });
    const d = r && r.data;
    const arr = Array.isArray(d) ? d : (d && (d.items || d.products || d.recentlyViewed || d.list)) || [];
    remote = arr.map((it) => {
      const p = it.product || it;
      return { id: p.id || it.productId, title: p.title || p.name || it.title || '', price: p.price, salePrice: p.salePrice, originalPrice: p.originalPrice,
        image: bzPickImage(p) || bzPickImage(it), bazarName: (p.bazar && p.bazar.name) || p.bazarName || '', t: new Date(it.lastViewedAt || it.viewedAt || it.createdAt || it.updatedAt || 0).getTime() || 0 };
    }).filter((x) => x.id);
  } catch (_) {}
  const map = new Map();
  [...remote, ...local].forEach((x) => { const o = map.get(String(x.id)); if (!o || (x.t || 0) > (o.t || 0)) map.set(String(x.id), Object.assign({}, o || {}, x, { image: x.image || (o && o.image) || '', title: x.title || (o && o.title) || '' })); });
  return Array.from(map.values()).sort((a, b) => (b.t || 0) - (a.t || 0)).slice(0, 40);
}


/* ══════════════════════════════════════════════════════════════════
   RONDA 182 — gestos ao estilo Instagram / TikTok
   · Histórias: deslizar para BAIXO fecha; deslizar para o LADO muda de pessoa.
   · Cartões de produto: toque LONGO abre o menu rápido (ver, favoritar, partilhar, copiar).
   (Duplo toque no produto e gestos do chat vivem em product.html e chat.html.)
   ══════════════════════════════════════════════════════════════════ */
function storyPrevGroup() {
  if (_storyState.groupIdx > 0) { _storyState.groupIdx--; _storyState.storyIdx = 0; renderStoryFrame(); }
  else storyPrev();
}
(function initStoryGestures() {
  let sx = 0, sy = 0, mode = null, live = false, paused = false;
  const viewer = () => document.getElementById('story-viewer');
  document.addEventListener('touchstart', (e) => {
    const v = e.target.closest && e.target.closest('#story-viewer');
    if (!v || e.touches.length !== 1 || e.target.closest('input,textarea,select')) { live = false; return; }
    live = true; mode = null; paused = false;
    sx = e.touches[0].clientX; sy = e.touches[0].clientY;
  }, { passive: true });
  document.addEventListener('touchmove', (e) => {
    if (!live) return;
    const t = e.touches[0], dx = t.clientX - sx, dy = t.clientY - sy;
    if (!mode) {
      if (Math.abs(dx) < 12 && Math.abs(dy) < 12) return;
      mode = (Math.abs(dy) > Math.abs(dx) && dy > 0) ? 'down' : (Math.abs(dx) > Math.abs(dy) ? 'side' : 'none');
      if (mode !== 'none') { _storySuppressClick = true; clearTimeout(_storyHoldTimer); }
    }
    if (mode === 'down') {
      const v = viewer(); if (!v) return;
      if (!paused) { paused = true; storyPause(); }
      v.style.transition = 'none';
      v.style.transform = `translateY(${dy}px) scale(${Math.max(.88, 1 - dy / 1600)})`;
      v.style.opacity = String(Math.max(.35, 1 - dy / 520));
    }
  }, { passive: true });
  const end = (e) => {
    if (!live) return; live = false;
    const t = e.changedTouches && e.changedTouches[0];
    const dx = t ? t.clientX - sx : 0, dy = t ? t.clientY - sy : 0;
    const v = viewer();
    if (mode === 'down' && v) {
      v.style.transition = 'transform .18s ease,opacity .18s ease';
      if (dy > 120) { v.style.transform = 'translateY(100%)'; v.style.opacity = '0'; setTimeout(() => closeStoryViewer(), 170); }
      else { v.style.transform = ''; v.style.opacity = ''; if (paused) storyResume(); }
    } else if (mode === 'side') {
      if (dx < -70) storyNextGroup(); else if (dx > 70) storyPrevGroup();
    }
    if (mode) setTimeout(() => { _storySuppressClick = false; }, 400);   // nunca deixa um toque seguinte "engolido"
    mode = null;
  };
  document.addEventListener('touchend', end, { passive: true });
  document.addEventListener('touchcancel', end, { passive: true });
})();

function bzQuickFav(id) {
  const btn = document.querySelector(`#pcard-${id} [onclick^="toggleFavorite("]`);
  toggleFavorite(id, btn || null);
}
function openProductQuickMenu(card) {
  const id = (card.id || '').replace(/^pcard-/, '');
  const m = /id:'([^']+)'/.exec(card.getAttribute('onclick') || '');
  const ref = m ? m[1] : id;
  if (!id) return;
  const name = (card.querySelector('.p-name')?.textContent || 'Produto').trim();
  const favBtn = card.querySelector('[onclick^="toggleFavorite("]');
  const isFav = favBtn?.querySelector('svg')?.getAttribute('fill') === 'currentColor';
  const link = shareTargetUrl('PRODUCT', id, { slug: ref });
  Bazares.Sheet.open(`<div class="modal-hd"><h3>${esc(name)}</h3><button class="modal-x" onclick="closeModal()" aria-label="Fechar">${icon('close', 18, 2)}</button></div>
    <div class="sheet-list">
      <button type="button" class="sheet-item" onclick="closeModal();go('product.html',{id:'${escJsAttr(ref)}'})">${icon('eye', 19, 1.8)} Ver produto</button>
      ${favBtn ? `<button type="button" class="sheet-item" onclick="closeModal();bzQuickFav('${escJsAttr(id)}')">${icon('heart', 19, 1.8)} ${isFav ? 'Remover dos favoritos' : 'Guardar nos favoritos'}</button>` : ''}
      <button type="button" class="sheet-item" onclick="closeModal();openShareSheet('PRODUCT','${escJsAttr(id)}',{slug:'${escJsAttr(ref)}',title:'${escJsAttr(name)}'})">${icon('share', 19, 1.8)} Partilhar</button>
      <button type="button" class="sheet-item" onclick="copyToClipboard('${escJsAttr(link)}');closeModal()">${icon('link', 19, 1.8)} Copiar ligação</button>
    </div>`);
}
(function initCardLongPress() {
  let tm = null, sx = 0, sy = 0, fired = false;
  const stop = () => { clearTimeout(tm); tm = null; };
  document.addEventListener('touchstart', (e) => {
    fired = false; stop();
    const c = e.target.closest && e.target.closest('.p-card');
    if (!c || e.touches.length !== 1 || e.target.closest('button,a,input,select')) return;
    sx = e.touches[0].clientX; sy = e.touches[0].clientY;
    tm = setTimeout(() => {
      fired = true; tm = null;
      try { (BazaresWeb.hapticMedium || BazaresWeb.hapticLight)?.call(BazaresWeb); } catch (_) {}
      c.__bzLP = Date.now();
      openProductQuickMenu(c);
    }, 480);
  }, { passive: true });
  document.addEventListener('touchmove', (e) => {
    if (!tm) return;
    const t = e.touches[0];
    if (Math.abs(t.clientX - sx) > 10 || Math.abs(t.clientY - sy) > 10) stop();
  }, { passive: true });
  document.addEventListener('touchend', (e) => { stop(); if (fired) { fired = false; if (e.cancelable) e.preventDefault(); } }, { passive: false });
  document.addEventListener('touchcancel', stop, { passive: true });
  // o clique que o Android dispara a seguir ao toque longo não pode abrir o produto por baixo do menu
  document.addEventListener('click', (e) => {
    const c = e.target.closest && e.target.closest('.p-card');
    if (c && c.__bzLP && Date.now() - c.__bzLP < 900) { e.stopPropagation(); e.preventDefault(); c.__bzLP = 0; }
  }, true);
})();


// ═══ RONDA 183 — Enviar a conversas (lógica WhatsApp/Instagram) ═══════════
// Folha para escolher uma ou várias conversas e enviar uma ligação (partilha)
// ou uma mensagem (encaminhar). Usa só rotas existentes: GET /chat e
// POST /chat/:id/messages — não precisa de backend novo.
(function () {
  let ctx = null, sel = new Set(), chats = [], q = '';
  const meId = () => (window.Session && Session.user && Session.user.id) || null;
  const other = (c) => c.other || (c.userAId === meId() ? c.userB : c.userA) || {};
  const rowHtml = (c) => {
    const o = other(c), on = sel.has(c.id);
    return `<button type="button" class="bzsc-row${on ? ' on' : ''}" onclick="bzScToggle('${esc(c.id)}')" aria-pressed="${on}">
      <span class="bzsc-av">${o.avatarUrl ? `<img loading="lazy" decoding="async" src="${esc(o.avatarUrl)}" alt="">` : avatar(o.name || '?', 40)}</span>
      <span class="bzsc-nm">${esc(o.name || 'Utilizador')}</span>
      <span class="bzsc-ck">${on ? icon('check', 16, 2.6) : ''}</span></button>`;
  };
  const paint = () => {
    const box = document.getElementById('bzsc-list'); if (!box) return;
    const f = q.trim().toLowerCase();
    const list = f ? chats.filter((c) => String(other(c).name || '').toLowerCase().includes(f)) : chats;
    box.innerHTML = list.length ? list.map(rowHtml).join('')
      : `<div class="bzsc-empty">${chats.length ? 'Sem resultados.' : 'Ainda não tem conversas. Abra o perfil de alguém e toque em Mensagem.'}</div>`;
    const go = document.getElementById('bzsc-go');
    if (go) { go.disabled = !sel.size; go.textContent = sel.size ? `Enviar (${sel.size})` : 'Enviar'; }
  };
  window.bzScFilter = (v) => { q = v || ''; paint(); };
  window.bzScToggle = (id) => { sel.has(id) ? sel.delete(id) : sel.add(id); paint(); };
  window.bzSendToChats = async function (o) {
    if (!window.Session || !Session.isLoggedIn()) { go('login.html'); return; }
    o = o || {};
    ctx = { title: o.title || '', url: o.url || '', text: o.text || '', forward: !!o.forward };
    sel = new Set(); chats = []; q = '';
    Bazares.Sheet.open(`<div class="bzsc">
      <div class="bzsc-hd"><b>${ctx.forward ? 'Encaminhar para' : 'Enviar a'}</b></div>
      <input class="bzsc-q" type="search" placeholder="Procurar conversa" oninput="bzScFilter(this.value)" aria-label="Procurar conversa">
      <div class="bzsc-list" id="bzsc-list"><div class="bzsc-empty"><span class="spinner spinner-dark"></span></div></div>
      <div class="bzsc-ft"><input class="bzsc-msg" id="bzsc-msg" maxlength="500" placeholder="Escrever uma mensagem (opcional)" aria-label="Mensagem opcional">
      <button type="button" id="bzsc-go" class="btn btn-primary" disabled onclick="bzScSend()">Enviar</button></div></div>`);
    try { const r = await api.get('/chat'); chats = (r && r.data && r.data.chats || []).filter((c) => !other(c).isBazarBot); }
    catch (e) { chats = []; }
    paint();
  };
  window.bzScSend = async function () {
    const btn = document.getElementById('bzsc-go');
    if (!ctx || !sel.size || !btn || btn.disabled) return;
    btn.disabled = true;
    const note = ((document.getElementById('bzsc-msg') || {}).value || '').trim();
    const core = ctx.forward ? ctx.text : [ctx.title, ctx.url].filter(Boolean).join('\n');
    const text = [note, core].filter(Boolean).join('\n');
    if (!text) { btn.disabled = false; return; }
    const ids = [...sel];
    const mk = () => (crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`);
    const res = await Promise.allSettled(ids.map((id) => api.post(`/chat/${id}/messages`, { text, clientMessageId: mk() })));
    const ok = res.filter((r) => r.status === 'fulfilled').length;
    if (window.BzSfx && ok) { try { BzSfx.play('send'); } catch (e) {} }
    Bazares.Sheet.close();
    if (ok === ids.length) toast(ok === 1 ? 'Enviado.' : `Enviado a ${ok} conversas.`, 'ok');
    else if (ok) toast(`Enviado a ${ok} de ${ids.length} conversas.`, 'err');
    else toast('Não foi possível enviar. Tente novamente.', 'err');
  };
})();

// ═══ RONDA 184 — lógica Facebook/Instagram + Marketplace ══════════════════
// Tudo guardado só neste telemóvel (por conta) — não precisa de backend novo.
// 1) "Não tenho interesse" passa a lembrar-se de verdade (antes só escondia o
//    cartão até recarregar). 2) Silenciar loja (como no Instagram): deixa de
//    aparecer no feed e nas grelhas sem bloquear nem deixar de seguir.
// 3) Propostas de preço com regras (como no Marketplace do Facebook).
// 4) Aviso "Baixou de preço" ao voltar a um produto.
(function () {
  const uid = () => (window.Session && Session.user && Session.user.id) || 'anon';
  const rd = (k, d) => { try { const v = JSON.parse(localStorage.getItem(k + ':' + uid())); return v == null ? d : v; } catch (e) { return d; } };
  const wr = (k, v) => { try { localStorage.setItem(k + ':' + uid(), JSON.stringify(v)); } catch (e) {} };

  // ── Silenciar loja ──────────────────────────────────────────────
  const MUTE = 'bz_muted_bazars';
  const muted = () => rd(MUTE, []);
  window.bzIsMuted = (bazarId) => !!bazarId && muted().some((m) => m.id === String(bazarId));
  window.bzMutedList = () => muted();
  window.bzUnmute = (bazarId) => wr(MUTE, muted().filter((m) => m.id !== String(bazarId)));
  window.bzMuteBazar = function (bazarId, targetType, targetId) {
    if (!bazarId) return;
    bazarId = String(bazarId);
    const src = targetId ? document.getElementById(`feed-${targetType}-${targetId}`) : null;
    const nm = ((src && src.querySelector('.fc-name') && src.querySelector('.fc-name').textContent) || '').trim() || 'Loja';
    const cards = [...new Set([...document.querySelectorAll(`[data-fc-avatar="${bazarId}"]`)]
      .map((a) => a.closest('[id^="feed-"]')).filter(Boolean).concat(src ? [src] : []))];
    wr(MUTE, muted().filter((m) => m.id !== bazarId).concat({ id: bazarId, name: nm, t: Date.now() }).slice(-100));
    cards.forEach((c) => { c.style.display = 'none'; });
    Bazares.Undo.perform({
      message: `${nm} silenciada. Deixas de ver as publicações desta loja.`,
      onUndo: () => { window.bzUnmute(bazarId); cards.forEach((c) => { c.style.display = ''; }); },
      onCommit: () => { cards.forEach((c) => c.remove()); }
    });
  };

  // ── Produtos: não tenho interesse (persistente) e filtro das grelhas ──
  window.bzProductNotInterested = function (productId) {
    const key = 'PRODUCT:' + productId;
    const el = document.getElementById('pcard-' + productId);
    _bzHiddenSet(key, true);
    if (el) el.style.display = 'none';
    Bazares.Undo.perform({
      message: 'Não voltará a ver este produto nas listas.',
      onUndo: () => { _bzHiddenSet(key, false); if (el) el.style.display = ''; },
      onCommit: () => { if (el) el.remove(); }
    });
  };
  // Favoritos nunca se escondem (a pessoa guardou-os de propósito).
  window.bzVisibleProducts = (list) => (list || []).filter((p) => p && (p.isFavorite
    || !(bzFeedIsHidden('PRODUCT', p.id) || bzIsMuted((p.bazar && p.bazar.id) || p.bazarId))));

  // ── Propostas de preço ──────────────────────────────────────────
  const OFF = 'bz_offers';
  window.bzLastOffer = (pid) => (pid ? (rd(OFF, {})[pid] || null) : null);
  window.bzSaveOffer = (pid, val) => {
    if (!pid) return;
    const o = rd(OFF, {}); o[pid] = { v: val, t: Date.now() };
    const ks = Object.keys(o); if (ks.length > 80) { ks.sort((a, b) => o[a].t - o[b].t); delete o[ks[0]]; }
    wr(OFF, o);
  };
  // Devolve '' se pode enviar, ou o texto do aviso.
  window.bzOfferCheck = function (ctx, val) {
    if (!(val > 0)) return 'Escreva o valor que quer propor.';
    if (val >= ctx.price) return 'A proposta tem de ser inferior ao preço atual. Se aceitas o preço, usa Comprar.';
    const last = window.bzLastOffer(ctx.productId);
    if (last && Date.now() - last.t < 3600000) {
      const m = Math.max(1, Math.round((Date.now() - last.t) / 60000));
      return `Já propuseste ${fmtMT(last.v)} há ${m} min. Aguarda a resposta do vendedor antes de enviar outra.`;
    }
    return '';
  };

  // ── Aviso "Baixou de preço" ─────────────────────────────────────
  const PW = 'bz_price_watch';
  window.bzPriceWatch = function (p) {
    if (!p || !p.id || !(p.price > 0)) return null;
    const all = rd(PW, {}), r = all[p.id], now = Date.now(); let out = null;
    if (!r) all[p.id] = { last: p.price, t: now };
    else if (p.price < r.last) { all[p.id] = { last: p.price, from: r.last, t: now }; out = { from: r.last, to: p.price }; }
    else if (p.price === r.last && r.from && now - r.t < 7 * 86400000) out = { from: r.from, to: p.price };
    else if (p.price > r.last) all[p.id] = { last: p.price, t: now };
    const ks = Object.keys(all); if (ks.length > 200) { ks.sort((a, b) => all[a].t - all[b].t); delete all[ks[0]]; }
    wr(PW, all);
    return out;
  };
  window.bzPriceDropHtml = function (w) {
    if (!w) return '';
    const pct = Math.max(1, Math.round((1 - w.to / w.from) * 100));
    return `<div class="pd-drop" role="status">${icon('tag', 16, 2)}<span>Baixou de <s>${fmtMT(w.from)}</s> para <b>${fmtMT(w.to)}</b> (-${pct}%) desde a sua última visita.</span></div>`;
  };
})();

// ═══ RONDA 185 — coleções de guardados (Instagram) + silenciar no produto ═══
// Coleções só neste telemóvel (por conta): { nome: [idsDeProdutos] }.
(function () {
  const uid = () => (window.Session && Session.user && Session.user.id) || 'anon';
  const K = () => 'bz_collections:' + uid();
  const rd = () => { try { const v = JSON.parse(localStorage.getItem(K())); return v && typeof v === 'object' ? v : {}; } catch (e) { return {}; } };
  const wr = (v) => { try { localStorage.setItem(K(), JSON.stringify(v)); } catch (e) {} };
  window.bzCols = {
    all: rd,
    names: () => Object.keys(rd()),
    of: (pid) => Object.keys(rd()).filter((n) => rd()[n].includes(pid)),
    create(name) {
      name = String(name || '').trim().slice(0, 30); if (!name) return '';
      const c = rd(); if (Object.keys(c).length >= 20 && !c[name]) return '';
      if (!c[name]) c[name] = []; wr(c); return name;
    },
    toggle(name, pid) { const c = rd(); if (!c[name]) return; const i = c[name].indexOf(pid); i < 0 ? c[name].push(pid) : c[name].splice(i, 1); wr(c); },
    remove(name) { const c = rd(); delete c[name]; wr(c); }
  };

  // Silenciar a loja a partir do ⋯ do cartão de produto.
  window.bzMuteFromProduct = function (bazarId, name, productId) {
    if (!bazarId) return;
    bzMuteBazar(bazarId);
    const el = document.getElementById('pcard-' + productId); if (el) el.style.display = 'none';
  };
})();
