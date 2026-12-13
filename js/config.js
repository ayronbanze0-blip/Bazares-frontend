/* ============================================================
   SOKOFY — Configuração da ligação ao backend
   Altere BAZARES_API_BASE se o seu backend correr noutro endereço.
   Por defeito assume http://localhost:3001 (porta padrão do backend).
============================================================ */
window.BAZARES_API_BASE = 'https://bazare-s.onrender.com';

/* Wallet — depósito manual (com comprovativo): números do Sokofy para onde o utilizador
   transfere. Deixa vazio para mostrar só "indicada pelo suporte". Públicos por natureza. */
window.BAZARES_DEPOSIT_NUMBERS = { MPESA: '', EMOLA: '' };

/* ============================================================
   Login social — coloca aqui os IDs que obténs em cada consola.
   Nenhum destes é secreto (são todos públicos, usados no browser);
   os segredos verdadeiros ficam só no backend, como variável de ambiente.
============================================================ */
// Google Cloud Console → Credentials → OAuth 2.0 Client ID (tipo "Web application")
window.GOOGLE_CLIENT_ID = '136198066692-33ulnbm68aa8qu1qngs7sgrj25ufrna2.apps.googleusercontent.com';

// Facebook Developers → Your App → App ID (painel principal da app)
window.FACEBOOK_APP_ID = '4431413040511436';

// Apple Developer → Certificates, Identifiers & Profiles → Service ID
window.APPLE_CLIENT_ID = '';        // ex: 'com.bazares.web' — só depois de teres a Apple Developer Program

/* ============================================================
   Notificações push (Firebase Cloud Messaging) — para Web Push.
   Firebase Console → Definições do projecto → Geral → "As tuas apps"
   → app Web → Configuração do SDK. Nenhum destes valores é secreto
   (são todos públicos, usados no browser); o segredo verdadeiro
   (a chave privada da conta de serviço) fica só no backend.

   IMPORTANTE: estes MESMOS valores têm de ser copiados também para
   firebase-messaging-sw.js (o service worker não consegue ler
   window.FIREBASE_CONFIG — corre à parte, sem acesso a `window`).
============================================================ */
window.FIREBASE_CONFIG = {
  apiKey: 'AIzaSyAnUCz7BG2ixTWrbWHjAyiE191DcgRgmiI',
  authDomain: 'bazares-f1de9.firebaseapp.com',
  projectId: 'bazares-f1de9',
  storageBucket: 'bazares-f1de9.firebasestorage.app',
  messagingSenderId: '136198066692',
  appId: '1:136198066692:web:48ceabcb36395d0d565b51'
};

/* ============================================================
   Mapas — checkout (morada com pin), página do bazar (localização
   da banca) e "perto de mim". Usa MapLibre GL + OpenFreeMap (tiles)
   + Nominatim (moradas) — tudo gratuito, sem chave de API e sem
   cartão de crédito associado. Ver js/maps.js.

   Opcional: identifica a app nos pedidos ao Nominatim (boa prática
   da política de uso deles, não é obrigatório).
============================================================ */
window.NOMINATIM_CONTACT_EMAIL = ''; // ex: 'suporte@bazares.co.mz'

// Firebase Console → Definições do projecto → Cloud Messaging →
// "Certificados push da Web" → gerar par de chaves (chave VAPID).
window.FIREBASE_VAPID_KEY = 'BB6XsbrriV_7a1_7OyPwbqMeTzvEbBHh7_jOPmNkOFAtF-HwdhlZozKqW8HoIB8fH_49nrQbdr1URYfVJSa3W5c';


/* ============================================================
   Sentry (rastreamento de erros no browser) — opcional.
   sentry.io → New Project (Browser JavaScript) → copia o DSN daqui.
   Com o campo vazio, nada é carregado — zero impacto.

   NOTA (Ronda 52): trocado o bundle "base" pelo bundle "tracing" —
   o anterior (bundle.min.js) só apanhava erros/crashes, não tinha
   performance monitoring nem Web Vitals (LCP/CLS/INP), mesmo com
   tracesSampleRate definido. browserTracingIntegration() é o que
   liga isso, e tracePropagationTargets junta os traces do frontend
   aos do backend (mesmo pedido, ponta a ponta) quando bate com o
   domínio da API.
============================================================ */
window.SENTRY_DSN = 'https://8b162bd61407b497da6d19827cdf1a84@o4511794985566208.ingest.us.sentry.io/4511794990481408';

if (window.SENTRY_DSN) {
  const sentryScript = document.createElement('script');
  sentryScript.src = 'https://browser.sentry-cdn.com/8.45.0/bundle.tracing.min.js';
  sentryScript.crossOrigin = 'anonymous';
  sentryScript.onload = () => {
    window.Sentry.init({
      dsn: window.SENTRY_DSN,
      environment: location.hostname === 'localhost' ? 'development' : 'production',
      integrations: [
        Sentry.browserTracingIntegration()
      ],
      tracesSampleRate: 0.1,
      tracePropagationTargets: [window.BAZARES_API_BASE || 'http://localhost:3001'],
      // Amostra de sessões: 0 em uso normal, 100% assim que um erro
      // acontece — dá para ver o replay só de quem apanhou o bug, sem
      // gravar toda a gente à toa (fica só activo se um dia se instalar
      // o integrations Replay; sem essa integration este campo é inofensivo).
      replaysSessionSampleRate: 0,
      replaysOnErrorSampleRate: 0
    });

    // Teste manual: abre qualquer página do site com ?sentry-test=1
    // no final do endereço (ex: bazares.pages.dev/index.html?sentry-test=1)
    // para disparar um erro de propósito e confirmar que aparece no
    // Sentry. Não faz nada em uso normal — só ativa com esse parâmetro.
    if (new URLSearchParams(location.search).get('sentry-test') === '1') {
      window.Sentry.captureException(new Error('Sokofy — teste manual do Sentry (frontend)'));
      // Nada de alert() nativo (caixa cinzenta do sistema) — usa o
      // toast da própria app; por este script correr antes de app.js,
      // cai num console.info se ainda não estiver pronto (só acontece
      // em testes manuais com ?sentry-test=1, nunca em uso normal).
      if (typeof window.toast === 'function') {
        window.toast('Erro de teste enviado para o Sentry. Verifica a dashboard dentro de 1 minuto.');
      } else {
        console.info('[Sokofy] Erro de teste enviado para o Sentry. Verifica a dashboard dentro de 1 minuto.');
      }
    }
  };
  document.head.appendChild(sentryScript);
}

/* Regista o Service Worker — necessário para o site ser instalável como PWA e funcionar offline. */
(function () {
  if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('/sw.js').then((reg) => {
        // PWA Update UX (auditoria, item 41/120): uma versão nova nunca deve
        // assumir controlo silenciosamente a meio de uma sessão — só depois
        // de o utilizador confirmar num diálogo (mesmo padrão de confirmação
        // já usado no resto da app).
        function promptUpdate(worker) {
          const ask = () => {
            if (window.Bazares?.Dialog?.confirm) {
              Bazares.Dialog.confirm(
                'Há uma atualização do Sokofy pronta a instalar.',
                { title: 'Nova versão disponível', confirmLabel: 'Atualizar', cancelLabel: 'Mais tarde' }
              ).then((ok) => { if (ok) worker.postMessage('SKIP_WAITING'); });
            } else {
              // app.js ainda não carregou (muito raro, o registo só corre
              // depois do 'load') — tenta de novo em breve em vez de perder
              // o aviso.
              setTimeout(ask, 1000);
            }
          };
          ask();
        }
        if (reg.waiting) promptUpdate(reg.waiting);
        reg.addEventListener('updatefound', () => {
          const newWorker = reg.installing;
          if (!newWorker) return;
          newWorker.addEventListener('statechange', () => {
            // 'installed' + já havia um controller activo = é mesmo uma
            // actualização (não a primeira instalação, que não precisa
            // de perguntar nada a ninguém).
            if (newWorker.state === 'installed' && navigator.serviceWorker.controller) {
              promptUpdate(newWorker);
            }
          });
        });
      }).catch((err) => {
        console.warn('Falha ao registar o service worker:', err);
      });
      let swRefreshed = false;
      navigator.serviceWorker.addEventListener('controllerchange', () => {
        if (swRefreshed) return; // o browser pode disparar isto mais que uma vez
        swRefreshed = true;
        location.reload();
      });
    });
  }
})();

/* ============================================================
   Rede de segurança para a app instalada (standalone/PWA).
   Se algum erro não tratado acontecer — ex: uma versão antiga em cache
   do JS a chamar uma função que só existe numa versão mais nova do
   HTML, depois de um deploy — em vez de a app simplesmente fechar sem
   explicação (o que parece avariada/suspeita), mostra um aviso simples
   com um botão para limpar a cache e recarregar. Só na app instalada:
   num separador normal do navegador, um F5 já resolve isto sozinho.
============================================================ */
(function () {
  const isStandalone = window.matchMedia && window.matchMedia('(display-mode: standalone)').matches;
  if (!isStandalone) return;

  let shown = false;
  function showRecovery() {
    if (shown || document.getElementById('bz-recovery')) return;
    shown = true;
    const el = document.createElement('div');
    el.id = 'bz-recovery';
    el.style.cssText = 'position:fixed;inset:0;z-index:99999;background:#18181B;color:#fff;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:14px;padding:24px;text-align:center;font-family:sans-serif';
    el.innerHTML = '<div style="font-size:15px;font-weight:600">Algo correu mal a carregar a aplicação.</div>' +
      '<div style="font-size:13px;color:#A1A1AA;max-width:280px">Isto costuma resolver-se limpando os dados guardados desta versão.</div>' +
      '<button id="bz-recovery-btn" style="background:var(--b-600,#0094E0);color:#fff;border:none;border-radius:10px;padding:10px 20px;font-size:14px;font-weight:700;cursor:pointer">Recarregar app</button>';
    document.body.appendChild(el);
    document.getElementById('bz-recovery-btn').addEventListener('click', async () => {
      try {
        const regs = await navigator.serviceWorker.getRegistrations();
        await Promise.all(regs.map((r) => r.unregister()));
        const keys = await caches.keys();
        await Promise.all(keys.map((k) => caches.delete(k)));
      } catch (e) { /* melhor esforço */ }
      location.reload();
    });
  }

  window.addEventListener('error', showRecovery);
  window.addEventListener('unhandledrejection', showRecovery);
})();

/* Pede armazenamento persistente ao navegador — sem isto, o cache do
   Service Worker pode ser apagado automaticamente se o dispositivo
   ficar com pouco espaço, mesmo sem o utilizador desinstalar nada.
   Com persistência concedida, o cache da app fica protegido dessa
   limpeza automática (a concessão depende de critérios do navegador,
   ex: app instalada e usada com alguma frequência — não é garantida
   de imediato, mas não faz mal pedir sempre).*/
if (navigator.storage && navigator.storage.persist) {
  navigator.storage.persist().catch(() => {});
}

/* Origem pública para links que se partilham (loja, produto, perfil, convite).
   Em desenvolvimento local (localhost / IP da rede) usa-se o endereço público do Sokofy,
   para os links partilhados serem sempre abríveis por outras pessoas. */
(function(){
  var o = '';
  try { o = location.origin; } catch (e) {}
  var local = !o || /^(https?:\/\/)(localhost|127\.0\.0\.1|10\.|192\.168\.)/.test(o) || !/^https?:/.test(o);
  window.BZ_PUBLIC_ORIGIN = local ? 'https://bazares.pages.dev' : o;
})();
