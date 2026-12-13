/* ============================================================
   SOKOFY — Web Bridge
   ------------------------------------------------------------
   Pequenos helpers de plataforma para o site (browser / PWA).
   Cada um usa a API de Web quando existe e devolve `null`/`false`
   quando não há suporte — quem chama decide o fallback (ex.: link
   do WhatsApp em vez do menu de partilha).

   Uso: BazaresWeb.share({ title, text, url }), BazaresWeb.copyToClipboard(txt),
        BazaresWeb.hapticLight(), BazaresWeb.getCurrentPosition(opts),
        BazaresWeb.openExternal(url)

   Carregar DEPOIS de runtime.js e ANTES de spa-router.js.
   ============================================================ */
(function () {
  'use strict';

  var Bridge = {};
  window.BazaresWeb = Bridge;

  // Partilhar texto/link com o menu de partilha do sistema (Web Share API).
  // Devolve true (partilhado), false (cancelado) ou null (sem suporte).
  Bridge.share = async function share(opts) {
    if (navigator.share) {
      try { await navigator.share({ title: opts.title, text: opts.text, url: opts.url }); return true; }
      catch (e) { return false; } // o utilizador fechou o menu — não é um erro a mostrar
    }
    return null;
  };

  // Partilhar/guardar ficheiros: no site quem chama usa o caminho Web normal
  // (navigator.canShare / <a download>), por isso devolvem sempre null.
  Bridge.shareFile = function shareFile() { return Promise.resolve(null); };
  Bridge.saveFile = function saveFile() { return Promise.resolve(null); };
  Bridge.saveImage = function saveImage() { return Promise.resolve(null); };

  // Copiar para a área de transferência.
  Bridge.copyToClipboard = async function copyToClipboard(text) {
    try { await navigator.clipboard.writeText(text); return true; } catch (e) {}
    try { // fallback para browsers/contextos sem Clipboard API
      var ta = document.createElement('textarea');
      ta.value = text; ta.setAttribute('readonly', '');
      ta.style.cssText = 'position:fixed;top:0;left:0;opacity:0';
      document.body.appendChild(ta); ta.select();
      var ok = document.execCommand('copy');
      ta.remove();
      return !!ok;
    } catch (e) { return false; }
  };

  // Feedback táctil (só em dispositivos/browsers com navigator.vibrate; no resto é silencioso).
  function vibe(pattern) { if (navigator.vibrate) { try { navigator.vibrate(pattern); } catch (e) {} } }
  Bridge.hapticLight   = function hapticLight()   { vibe(12); };
  Bridge.hapticSuccess = function hapticSuccess() { vibe([12, 40, 12]); };
  Bridge.hapticError   = function hapticError()   { vibe([18, 50, 18]); };
  Bridge.hapticWarning = function hapticWarning() { vibe(22); };

  // Localização actual. opts.silent: só devolve a posição se a permissão JÁ tiver sido
  // concedida antes (para usos decorativos — nunca abre o diálogo de permissão sozinho).
  Bridge.getCurrentPosition = function getCurrentPosition(opts) {
    return new Promise(function (resolve, reject) {
      var silent = !!(opts && opts.silent);
      var deny = function () { var err = new Error('permission not granted'); err.code = 1; reject(err); };
      if (!navigator.geolocation) { reject(new Error('unsupported')); return; }
      var ask = function () {
        navigator.geolocation.getCurrentPosition(
          function (pos) { resolve({ lat: pos.coords.latitude, lng: pos.coords.longitude }); },
          reject,
          opts
        );
      };
      if (!silent) { ask(); return; }
      if (navigator.permissions && navigator.permissions.query) {
        navigator.permissions.query({ name: 'geolocation' }).then(function (status) {
          if (status.state === 'granted') ask(); else deny();
        }).catch(ask);
      } else {
        deny(); // sem Permissions API não dá para saber sem perguntar — não arrisca o diálogo
      }
    });
  };

  // Abrir um URL externo (WhatsApp, links externos) num novo separador.
  Bridge.openExternal = function openExternal(url) {
    var w = window.open(url, '_blank', 'noopener');
    if (!w) window.location.href = url; // pop-up bloqueado — navega no próprio separador
  };
})();
