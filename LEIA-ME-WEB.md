# Sokofy — frontend web (www)

Versão **só web** (site + PWA) do projecto Sokofy APK: sem Capacitor, sem plugins nativos.
Deploy: Cloudflare Pages, pasta de saída = esta pasta (`www`), sem build.

## O que mudou face à versão APK
- `js/native-bridge.js` e `js/native-shell.js` removidos. Entrou `js/web-bridge.js` (global `BazaresWeb`):
  partilhar, copiar, vibração, localização e abrir links, só com APIs de Web.
- Login Google/Facebook: só o fluxo web (Google Identity Services e Facebook JS SDK).
- Push: só Web Push (Firebase + `firebase-messaging-sw.js`).
- Service worker registado sempre (antes era desligado dentro do APK). `CACHE_NAME` = `sokofy-v389`.
- Leitor de QR (compra segura): BarcodeDetector do browser; se não existir, usa os 6 dígitos.
- Splash só na PWA instalada.

## Backend
Confirma no backend (CORS / `FRONTEND_URL`) que o domínio do site está permitido.
Em `js/config.js`: `BAZARES_API_BASE` já aponta para o Render.
