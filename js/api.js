/* ============================================================
   SOKOFY — API Client (vanilla JS, no build needed)
   Mirrors every backend route exactly. Configure API_BASE below.
============================================================ */
'use strict';

// ─── CONFIG ────────────────────────────────────────────────────
// Change this if your backend runs elsewhere. Defaults to localhost:3001
// (the backend's default dev port). For production, replace with your
// deployed backend URL, e.g. 'https://api.bazares.co.mz'.
const API_BASE = (window.BAZARES_API_BASE || 'http://localhost:3001') + '/api';
const SOCKET_BASE = window.BAZARES_API_BASE || 'http://localhost:3001';

// ─── IN-MEMORY ACCESS TOKEN ────────────────────────────────────
// Never persisted to localStorage; restored via silent refresh on load.
let _accessToken = null;
const getAccessToken = () => _accessToken;
const setAccessToken = (t) => { _accessToken = t; };

// ─── REFRESH TOKEN (localStorage fallback) ─────────────────────
// O refresh token normalmente vive num cookie httpOnly — mais seguro,
// porque scripts não conseguem lê-lo. Mas o Safari do iOS bloqueia esse
// cookie por ser "de terceiro" (frontend e backend em domínios
// diferentes), o que deixava o login preso num ciclo de redireccionar
// de volta para login.html. Por isso, além do cookie, guardamos também
// o token aqui e mandamo-lo explicitamente no pedido — funciona em
// qualquer navegador, independentemente da política de cookies dele.
const RT_KEY = 'bazares_rt';
const getRefreshToken = () => { try { return localStorage.getItem(RT_KEY); } catch { return null; } };
const setRefreshToken = (t) => { try { t ? localStorage.setItem(RT_KEY, t) : localStorage.removeItem(RT_KEY); } catch {} };
const clearRefreshToken = () => setRefreshToken(null);

// ─── REFRESH QUEUE (avoid refresh storms on concurrent 401s) ──
let _isRefreshing = false;
let _refreshQueue = [];

function _flushQueue(token, err) {
  _refreshQueue.forEach(({ resolve, reject }) => err ? reject(err) : resolve(token));
  _refreshQueue = [];
}

/**
 * fetch() with a per-attempt timeout and automatic retry on network-level
 * failure (connection dropped, DNS hiccup, or — the most common real-world
 * case here — a Railway free-tier backend that was asleep and is still
 * waking up on the first request). Does NOT retry once a response is
 * actually received (so it never double-submits an order/payment/etc).
 *
 * `perAttemptTimeout` é configurável (default 20s) — pedidos normais
 * (JSON, poucos KB) não precisam de mais do que isso. Uploads grandes
 * (vídeo/áudio) passam um valor maior, calculado a partir do tamanho
 * real do ficheiro — ver `estimateFormDataBytes`/`uploadTimeoutFor` em
 * baixo. Sem isto, um upload de vídeo mais pesado numa rede mais lenta
 * era cortado a meio pelo AbortController antes de terminar de subir,
 * e a ligação fechava sem resposta nenhuma (nem sucesso nem erro claro
 * — só um pedido que nunca chega ao fim).
 */
async function fetchWithRetry(url, options, attempts = 3, perAttemptTimeout = 20000, onAttempt) {
  let lastErr;
  // Um POST/PATCH que estoura o tempo pode JÁ ter sido processado pelo servidor (resposta lenta ou perdida):
  // repeti-lo criaria encomendas/publicações duplicadas. Só se repete após timeout quando é seguro:
  // GET/PUT/DELETE, login/refresh, ou pedidos com idempotencyKey (a carteira já a envia).
  const _m = String((options && options.method) || 'GET').toUpperCase();
  const _repeatAfterTimeout = !(_m === 'POST' || _m === 'PATCH')
    || /\/auth\/(login|refresh)(\?|$)/.test(String(url))
    || (options && typeof options.body === 'string' && options.body.includes('"idempotencyKey"'));
  for (let i = 0; i < attempts; i++) {
    if (typeof onAttempt === 'function') { try { onAttempt(i + 1, attempts); } catch (_) {} }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), perAttemptTimeout);
    try {
      const res = await fetch(url, { ...options, signal: controller.signal });
      clearTimeout(timer);
      return res; // got a real HTTP response — stop here, success or not
    } catch (err) {
      clearTimeout(timer);
      lastErr = err;
      if (!_repeatAfterTimeout && err && err.name === 'AbortError') { err.uncertain = true; break; }
      if (i < attempts - 1) await new Promise(r => setTimeout(r, 700 * (i + 1)));
    }
  }
  throw lastErr;
}

// Soma o tamanho real dos ficheiros num FormData (ignora campos de texto).
function estimateFormDataBytes(fd) {
  let total = 0;
  try {
    for (const [, v] of fd.entries()) {
      if (v instanceof Blob) total += v.size;
    }
  } catch { /* entries() indisponível — segue com 0, cai no mínimo abaixo */ }
  return total;
}

// Timeout por tentativa para uploads (FormData), a escalar com o
// tamanho real do ficheiro em vez de um valor fixo — o vídeo recortado
// no telemóvel agora pode pesar bastante mais (bitrate subido para
// corrigir a qualidade), e um timeout fixo de 20s cortava o envio a
// meio em redes mais lentas antes de terminar de subir. Assume um
// piso conservador de ~40KB/s (rede móvel fraca) + 20s de folga fixa
// para o handshake/latência, com um tecto de 3 min (era 5) para nunca
// deixar o utilizador à espera por tempo indefinido — combinado com o
// número de tentativas em video-editor.js, isto limita a fase de
// envio a ~6 min no total antes de mostrar erro em vez de continuar
// silenciosamente às escuras.
function uploadTimeoutFor(formData) {
  const bytes = estimateFormDataBytes(formData);
  if (!bytes) return 20000; // sem ficheiros a sério (ex.: só campos de texto) — mantém o timeout normal
  return Math.min(180000, Math.max(30000, Math.round(bytes / 40000) * 1000 + 20000));
}

/**
 * Core request helper. Always sends credentials (httpOnly refresh cookie),
 * attaches the Bearer access token, and auto-refreshes once on 401.
 */
async function apiRequest(method, path, { body, isForm, params, _retry } = {}) {
  const _t0 = (window.performance && performance.now) ? performance.now() : Date.now();
  // Só vale a pena alimentar o painel de "rotas com problemas"
  // (AnalyticsEvent api_error / GET /api/analytics/routes-health) com
  // falhas que sejam mesmo sinal de algo avariado: erro de rede, 5xx do
  // servidor, ou 429 (rate limit, útil para ajustar limites). 4xx
  // (400/401/403/404/409...) são, na esmagadora maioria das chamadas
  // desta app, respostas de negócio esperadas e usadas como fluxo de
  // controlo normal — ex.: GET /bazars/me devolve 404 sempre que um
  // comprador (sem loja) visita qualquer página, coisa que acontece em
  // quase todas as páginas da app; GET /wallet/me, /chat/unread-count,
  // /notifications, etc. dão 401 sempre que um visitante não-autenticado
  // passa por elas. Antes disto, cada uma dessas chamadas perfeitamente
  // normais aparecia como "FALHA" no painel, ao lado de problemas a
  // sério (como o /gamification/me que nunca existiu) — tornando
  // impossível distinguir um bug real de um comportamento esperado só
  // pela contagem.
  const _isReportableError = (status) => status == null || status >= 500 || status === 429;
  const _monitor = (ok, status, extra) => {
    const durationMs = Math.round(((window.performance && performance.now) ? performance.now() : Date.now()) - _t0);
    try {
      window.Sentry?.addBreadcrumb?.({
        category: 'api', level: ok ? 'info' : 'error',
        message: `${method} ${path} → ${status ?? 'network-error'}`,
        data: { method, path, status, durationMs, ...extra }
      });
    } catch {}
    // Complementa o Sentry com um registo próprio, consultável em
    // GET /api/analytics/summary sem precisar de abrir o dashboard do
    // Sentry — só regista o que interessa (falhas e chamadas lentas),
    // nunca todas as chamadas (isso seria a Analytics normal, não isto).
    if (!ok && _isReportableError(status)) {
      Bazares.Analytics?.track('api_error', { method, path, status: status ?? null, duration_ms: durationMs, ...extra });
    } else if (durationMs > 3000) {
      Bazares.Analytics?.track('api_slow', { method, path, duration_ms: durationMs });
    }
  };

  let url = API_BASE + path;
  if (params) {
    const qs = new URLSearchParams();
    Object.entries(params).forEach(([k, v]) => { if (v !== undefined && v !== null && v !== '') qs.append(k, v); });
    const qsStr = qs.toString();
    if (qsStr) url += '?' + qsStr;
  }

  const headers = {};
  if (_accessToken) headers['Authorization'] = 'Bearer ' + _accessToken;
  // Cookie pode não chegar (Safari/iOS bloqueia cookie de terceiro) — manda
  // o refresh token guardado também no corpo, como reforço.
  if (path === '/auth/refresh' || path === '/auth/logout') {
    body = { ...(body || {}), refreshToken: getRefreshToken() };
  }
  let fetchBody;
  if (isForm) {
    fetchBody = body; // FormData — browser sets Content-Type with boundary
  } else if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
    fetchBody = JSON.stringify(body);
  }

  let res, _slowId = 0;
  try {
    if (window.Bazares?.Loading) Bazares.Loading.start();
    _slowId = window.Bazares?.NetSlow ? Bazares.NetSlow.begin(path, { upload: isForm && body instanceof FormData }) : 0;
    const timeoutMs = (isForm && body instanceof FormData) ? uploadTimeoutFor(body) : 20000;
    res = await fetchWithRetry(url, { method, headers, body: fetchBody, credentials: 'include' }, 3, timeoutMs, (n, of) => { if (_slowId && n > 1) Bazares.NetSlow.retry(_slowId, n, of); });
  } catch (networkErr) {
    const isUpload = isForm && body instanceof FormData;
    if (networkErr && networkErr.uncertain) {
      _monitor(false, null, { reason: 'timeout-uncertain' });
      throw { ok: false, networkError: true, uncertain: true, message: 'O servidor demorou a responder e não conseguimos confirmar se a operação foi concluída. Verifique antes de repetir (por exemplo em "As minhas encomendas" ou no seu perfil) para não duplicar.' };
    }
    const msg = isUpload
      ? 'Não foi possível concluir o envio. Verifique a sua ligação à internet e tente novamente — se persistir, tente com menos imagens de cada vez.'
      : 'Sem ligação ao servidor. Verifique a sua ligação à internet ou tente novamente em breve.';
    _monitor(false, null, { reason: 'network' });
    throw { ok: false, networkError: true, message: msg };
  } finally {
    if (window.Bazares?.Loading) Bazares.Loading.stop();
    if (_slowId && window.Bazares?.NetSlow) Bazares.NetSlow.end(_slowId);
  }

  let data = null;
  try { data = await res.json(); } catch { /* no body */ }

  // Sempre que o servidor devolver um refreshToken novo (login ou
  // rotação no refresh), actualiza a cópia local — é o que faz este
  // mecanismo funcionar como substituto do cookie no Safari/iOS.
  if (data?.data?.refreshToken) setRefreshToken(data.data.refreshToken);
  if (path === '/auth/logout') clearRefreshToken();

  if (res.status === 401 && !_retry && path !== '/auth/refresh' && path !== '/auth/login') {
    // Try a single silent refresh, queuing concurrent callers.
    if (_isRefreshing) {
      const token = await new Promise((resolve, reject) => _refreshQueue.push({ resolve, reject })).catch(() => null);
      if (token) {
        return apiRequest(method, path, { body, isForm, params, _retry: true });
      }
    } else {
      _isRefreshing = true;
      // Pedido do Darwin: "nem que a sessão jamais deve terminar" — como
      // no Facebook. Antes, QUALQUER falha aqui (incluindo uma simples
      // falha de rede/timeout — sem ligação, backend a acordar do free
      // tier, etc. — nada relacionado com o refresh token em si estar
      // inválido) já disparava bazares:unauthorized e forçava logout +
      // redireccionamento para login.html. Uma pessoa a navegar offline
      // por um instante era assim expulsa da conta sem ter feito nada de
      // errado. Agora só se considera "sessão mesmo inválida" quando o
      // SERVIDOR responde a dizer que sim (r.ok===false com resposta —
      // refresh token revogado/expirado a sério); uma falha de rede
      // (catch) nunca limpa a sessão nem força logout — fica como estava,
      // e a próxima tentativa (próximo pedido, ou o utilizador a tentar
      // de novo) resolve-se sozinha assim que a ligação voltar.
      let refreshed = false;
      try {
        const r = await fetch(API_BASE + '/auth/refresh', {
          method: 'POST', credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ refreshToken: getRefreshToken() })
        });
        const rd = await r.json().catch(() => null);
        if (r.ok && rd?.data?.accessToken) {
          setAccessToken(rd.data.accessToken);
          if (rd.data.refreshToken) setRefreshToken(rd.data.refreshToken);
          _flushQueue(rd.data.accessToken, null);
          refreshed = true;
        } else if (r.status === 401 || r.status === 403) {
          // O servidor respondeu — o refresh token em si é que já não é
          // válido (revogado, expirado a sério, ou nunca existiu). Aqui,
          // e só aqui, é uma sessão mesmo terminada do lado do servidor.
          _flushQueue(null, new Error('refresh failed'));
          setAccessToken(null);
          clearRefreshToken();
          document.dispatchEvent(new CustomEvent('bazares:unauthorized'));
        } else {
          // Resposta do servidor mas nem sucesso nem 401/403 claro (ex.:
          // 500/502 do backend a arrancar) — trata como falha transitória,
          // não como sessão inválida.
          _flushQueue(null, new Error('refresh failed'));
        }
      } catch (e) {
        // Falha de rede/timeout — transitória, nunca limpa a sessão.
        _flushQueue(null, e);
      } finally {
        _isRefreshing = false;
      }
      if (refreshed) return apiRequest(method, path, { body, isForm, params, _retry: true });
    }
  }

  if (!res.ok) {
    // 429 (rate limit) tem uma mensagem própria mais clara — o
    // Retry-After do backend (em segundos) dá um tempo concreto em vez
    // de "tente novamente" genérico, quando o cabeçalho vem presente.
    if (res.status === 429) {
      const retryAfter = parseInt(res.headers.get('Retry-After') || '', 10);
      const wait = Number.isFinite(retryAfter) && retryAfter > 0
        ? (retryAfter >= 60 ? `${Math.ceil(retryAfter / 60)} min` : `${retryAfter}s`)
        : 'momentos';
      const message = data?.message || `Está a ir depressa demais. Espere ${wait} e tente novamente.`;
      _monitor(false, 429, { reason: 'rate_limited' });
      throw { ok: false, status: 429, code: data?.error?.code || data?.code, message, errors: data?.errors, rateLimited: true, retryAfter: Number.isFinite(retryAfter) ? retryAfter : null };
    }
    const message = data?.message || data?.errors?.[0]?.message || friendlyStatusMessage(res.status);
    _monitor(false, res.status, { code: data?.error?.code || data?.code || null });
    throw { ok: false, status: res.status, code: data?.error?.code || data?.code, message, errors: data?.errors };
  }
  _monitor(true, res.status);
  if (method !== 'GET' && window.BazaresRouter) { if (BazaresRouter.invalidateForMutation) BazaresRouter.invalidateForMutation(path); else BazaresRouter.invalidate(); } // Ronda 162: selectivo
  return data; // { success, message, data }
}

// ── Ciclo de vida das páginas SPA ───────────────────────────────
// O router (spa-router.js) sobe `__bzEpoch` sempre que se sai de uma página
// e regista em `__bzDeadEpochs` as gerações que foram abandonadas ANTES de
// acabarem de arrancar (initPage() sem chegar ao fim). Uma resposta GET que
// chega para uma geração morta nunca é entregue: o código dessa página
// (já substituída) ficaria a escrever por cima da página nova — topbar,
// aba inferior, #view — que era a causa de "tudo quebra" ao sair da Home a
// meio do carregamento. A promessa simplesmente nunca resolve, por isso a
// função assíncrona da página abandonada fica suspensa e é coletada.
// `{ global:true }` marca pedidos partilhados/memorizados (config, bootstrap)
// que NUNCA podem ser suspensos.
window.__bzEpoch = window.__bzEpoch || 0;
window.__bzDeadEpochs = window.__bzDeadEpochs || new Set();
function _bzGuardStale(promise, isGlobal) {
  if (isGlobal) return promise;
  const ep = window.__bzEpoch || 0;
  return new Promise((resolve, reject) => {
    promise.then(
      (v) => { if (window.__bzDeadEpochs.has(ep)) return; resolve(v); },
      (e) => { if (window.__bzDeadEpochs.has(ep)) return; reject(e); }
    );
  });
}

const api = {
  get: (path, params, opts) => _bzGuardStale(api._get(path, params), !!(opts && opts.global)),
  _get: (path, params) => {
    // Cache Manager — só os caminhos GET explicitamente listados aqui
    // passam pela cache persistente (localStorage, sobrevive a
    // recarregar/fechar a app); tudo o resto vai sempre à rede, como
    // sempre foi. Nunca se aplica se vierem parâmetros (query diferente
    // = pedido diferente) — mantém a coisa simples e sem risco de
    // devolver dados errados por engano.
    const rule = (!params || !Object.keys(params).length) && CACHEABLE_GET.find((r) => r.test(path));
    const fetcher = () => apiRequest('GET', path, { params });

    // Deduplicação: dois pedidos GET idênticos disparados quase ao
    // mesmo tempo (ex.: dois componentes da mesma página a pedir os
    // mesmos dados) partilham uma única chamada de rede em vez de
    // duas — Bazares.RequestCache já existia em core.js mas nunca
    // tinha sido ligado aqui. TTL só é > 0 para os GETs marcados como
    // "lentos a mudar" (CACHEABLE_GET); para o resto é só deduplicação
    // dos pedidos em voo, sem guardar resultado depois de responder.
    if (window.Bazares?.RequestCache) {
      return Bazares.RequestCache.dedupedGet(path, params, () => {
        if (!rule || !window.Bazares?.Cache) return fetcher();
        const key = 'GET ' + path;
        const cached = Bazares.Cache.get(key);
        if (cached !== null) return Promise.resolve(cached);
        return fetcher().then((data) => { Bazares.Cache.set(key, data, rule.ttl); return data; });
      }, rule ? rule.ttl : 0);
    }

    if (!rule || !window.Bazares?.Cache) return fetcher();
    const key = 'GET ' + path;
    const cached = Bazares.Cache.get(key);
    if (cached !== null) return Promise.resolve(cached);
    return fetcher().then((data) => { Bazares.Cache.set(key, data, rule.ttl); return data; });
  },
  post: (path, body) => apiRequest('POST', path, { body }),
  postForm: (path, formData) => apiRequest('POST', path, { body: formData, isForm: true }),
  // Descarrega um ficheiro (ex.: CSV do extracto) com o token da sessão. O chamador deve ter feito
  // antes um GET autenticado (renova o token se tiver expirado).
  download: async (path, params, filename) => {
    const qs = new URLSearchParams();
    Object.entries(params || {}).forEach(([k, v]) => { if (v !== undefined && v !== null && v !== '') qs.append(k, v); });
    const res = await fetch(API_BASE + path + (qs.toString() ? '?' + qs.toString() : ''), {
      headers: _accessToken ? { Authorization: 'Bearer ' + _accessToken } : {}, credentials: 'include'
    });
    if (!res.ok) {
      let m = null; try { m = (await res.json())?.message; } catch {}
      throw { ok: false, status: res.status, message: m || friendlyStatusMessage(res.status) };
    }
    const blob = await res.blob();
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = filename || 'ficheiro';
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  },
  put: (path, body) => apiRequest('PUT', path, { body }),
  putForm: (path, formData) => apiRequest('PUT', path, { body: formData, isForm: true }),
  patch: (path, body) => apiRequest('PATCH', path, { body }),
  delete: (path, body) => apiRequest('DELETE', path, { body }),
  /**
   * Envio de FormData com progresso real (XMLHttpRequest, não fetch —
   * fetch não expõe progresso de upload). Complementa postForm/putForm,
   * não os substitui: usa-se só onde mostrar uma barra de progresso
   * importa mesmo (publicar produto com várias fotos). Não tem o
   * retry automático nem o refresh de sessão em fila do apiRequest —
   * um único pedido, com timeout calculado da mesma forma. Em caso de
   * 401, quem chamou trata o erro como qualquer outro (a pessoa tenta
   * de novo, o fluxo normal de login trata a sessão expirada).
   *
   * onProgress(fraction 0..1) é chamado repetidamente durante o envio.
   */
  postFormProgress: (path, formData, onProgress, opts) => {
    const send = () => _bzSendFormProgress(path, formData, onProgress, (opts && opts.method) || 'POST');
    // Sessão expirada a meio de uma publicação longa: renova o token UMA vez e
    // reenvia (o FormData pode ser reenviado) em vez de deitar fora o trabalho.
    return send().catch(async (e) => {
      if (e && e.status === 401 && await _bzSilentRefresh()) return send();
      throw e;
    });
  },
  putFormProgress: (path, formData, onProgress) => api.postFormProgress(path, formData, onProgress, { method: 'PUT' })
};

async function _bzSilentRefresh() {
  try {
    const r = await fetch(API_BASE + '/auth/refresh', {
      method: 'POST', credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refreshToken: getRefreshToken() })
    });
    const rd = await r.json().catch(() => null);
    if (r.ok && rd?.data?.accessToken) {
      setAccessToken(rd.data.accessToken);
      if (rd.data.refreshToken) setRefreshToken(rd.data.refreshToken);
      return true;
    }
  } catch (e) { /* falha de rede: não limpa a sessão */ }
  return false;
}

function _bzSendFormProgress(path, formData, onProgress, method) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open(method, API_BASE + path);
    xhr.withCredentials = true;
    if (_accessToken) xhr.setRequestHeader('Authorization', 'Bearer ' + _accessToken);
    xhr.timeout = uploadTimeoutFor(formData);
    if (xhr.upload && onProgress) {
      xhr.upload.onprogress = (e) => { if (e.lengthComputable) onProgress(e.loaded / e.total); };
    }
    xhr.onload = () => {
      let data = null;
      try { data = JSON.parse(xhr.responseText); } catch {}
      if (xhr.status >= 200 && xhr.status < 300) {
        if (data?.data?.refreshToken) setRefreshToken(data.data.refreshToken);
        if (window.BazaresRouter) BazaresRouter.invalidate();
        resolve(data);
      } else {
        const message = data?.message || data?.errors?.[0]?.message || `Erro ${xhr.status}`;
        reject({ ok: false, status: xhr.status, code: data?.error?.code || data?.code, message, errors: data?.errors });
      }
    };
    xhr.onerror = () => reject({ ok: false, networkError: true, message: 'Não foi possível concluir o envio. Verifique a sua ligação à internet e tente novamente.' });
    xhr.ontimeout = () => reject({ ok: false, networkError: true, message: 'O envio demorou demasiado tempo. Verifique a sua ligação e tente novamente.' });
    xhr.send(formData);
  });
}

// Lista curada de GETs "lentos a mudar" — cada entrada nova aqui é uma
// decisão consciente (dados estáticos/quase-estáticos), não uma regra
// automática por padrão de URL. `ttl` em ms.
const CACHEABLE_GET = [
  { test: (p) => p === '/products/categories-overview', ttl: 30 * 60 * 1000 }
];

// Mensagens que vêm do JavaScript/browser (e não do servidor) não dizem nada a quem usa a app.
function isTechnicalMessage(msg) {
  return /cannot read|cannot set|undefined|is not a function|is not defined|is not iterable|typeerror|referenceerror|syntaxerror|unexpected token|failed to fetch|networkerror|load failed|\.js:\d+/i.test(String(msg || ''));
}
function apiErrorMessage(err) {
  if (err?.message && !isTechnicalMessage(err.message)) return err.message;
  if (err?.message && /failed to fetch|networkerror|load failed/i.test(err.message)) return 'Sem ligação ao servidor. Verifique a sua internet e tente novamente.';
  return 'Ocorreu um erro inesperado. Tente novamente.';
}

// Fallback amigável quando o backend não envia uma `message` própria —
// substitui coisas como "Erro 404"/"Erro 500" (que soam a erro de
// programador) por uma frase compreensível em português, mantendo o
// código de status disponível em `err.status` para quem quiser depurar.
function friendlyStatusMessage(status) {
  const map = {
    400: 'Não foi possível concluir o pedido. Verifique os dados e tente novamente.',
    401: 'A sua sessão expirou. Inicie sessão novamente.',
    403: 'Não tem permissão para fazer isto.',
    404: 'Não foi possível encontrar o que procurava.',
    409: 'Este pedido já não pode ser concluído — a informação pode ter mudado entretanto.',
    422: 'Alguns dados não são válidos. Verifique e tente novamente.',
    500: 'Algo correu mal do nosso lado. Tente novamente daqui a pouco.',
    502: 'O serviço está temporariamente indisponível. Tente novamente daqui a pouco.',
    503: 'O serviço está temporariamente indisponível. Tente novamente daqui a pouco.',
    504: 'O pedido demorou demasiado tempo. Tente novamente.'
  };
  return map[status] || 'Ocorreu um erro inesperado. Tente novamente.';
}

// Expõe `api` no window: `const api` de topo NÃO vira window.api, e o mente.js (Mente.encomenda.alterar)
// lê root.api — sem isto o botão "Aceitar encomenda" dizia sempre "Sem ligação ao servidor."
try { if (typeof window !== "undefined" && !window.api) window.api = api; } catch (_) {}
