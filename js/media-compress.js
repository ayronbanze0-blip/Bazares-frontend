/* ============================================================
   SOKOFY — Media Compress (wrapper do Worker de imagem)
   ------------------------------------------------------------
   Mesma assinatura e comportamento do compressImage() que antes
   estava duplicado em my-products.html e novoproduto.html — só
   que agora, sempre que o browser suporta (OffscreenCanvas +
   createImageBitmap + Worker, a maioria em 2026), o trabalho
   pesado de redimensionar/recodificar corre numa Worker thread,
   sem travar a interface enquanto se publica um produto/post com
   várias fotos grandes. Em navegadores mais antigos que não
   suportam, cai sozinho para a thread principal (mesmo código de
   sempre) — nunca fica sem funcionar, só sem o ganho de fluidez.

   Uso:
     const compressed = await MediaCompress.compressImage(file);

   Carregar DEPOIS de core.js, ANTES de qualquer página que
   publique fotos (my-products.html, novoproduto.html, ...).
============================================================ */
'use strict';

let MediaCompress_forceMain = false;
window.MediaCompress = (() => {
  let worker = null;
  let workerBroken = false;
  let nextId = 1;
  const pending = new Map();

  function supported() {
    return !workerBroken && typeof Worker !== 'undefined' &&
      typeof OffscreenCanvas !== 'undefined' && typeof createImageBitmap !== 'undefined';
  }

  function getWorker() {
    if (worker) return worker;
    try {
      worker = new Worker('/js/image-compress-worker.js?v=1797800001');
      worker.onmessage = (e) => {
        const d = e.data;
        const cb = pending.get(d.id);
        if (!cb) return;
        pending.delete(d.id);
        d.ok ? cb.resolve(d) : cb.reject(new Error(d.error));
      };
      worker.onerror = () => {
        // Worker rebentou de vez (ex.: bloqueado por política de rede) —
        // marca como avariado para as próximas chamadas caírem logo para
        // a thread principal em vez de tentarem e falharem outra vez.
        workerBroken = true;
        pending.forEach(cb => cb.reject(new Error('worker error')));
        pending.clear();
      };
    } catch { worker = null; workerBroken = true; }
    return worker;
  }

  function compressInWorker(file, maxSize, quality, maxBytes) {
    return new Promise((resolve, reject) => {
      const w = getWorker();
      if (!w) { reject(new Error('worker indisponível')); return; }
      const id = nextId++;
      pending.set(id, { resolve, reject });
      w.postMessage({ id, file, maxSize, quality, maxBytes });
    });
  }

  // Fallback na thread principal — mesma lógica do Worker.
  async function compressMainThread(file, maxSize, quality, maxBytes) {
    let src, ow, oh;
    try {
      src = await createImageBitmap(file, { imageOrientation: 'from-image' });
    } catch {
      src = await new Promise((resolve, reject) => {
        const img = new Image(), url = URL.createObjectURL(file);
        img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
        img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('decode')); };
        img.src = url;
      });
    }
    ow = src.width || src.naturalWidth; oh = src.height || src.naturalHeight;
    const scale = Math.min(1, maxSize / Math.max(ow, oh));
    const w = Math.max(1, Math.round(ow * scale)), h = Math.max(1, Math.round(oh * scale));
    let cur = src, sw = ow, sh = oh;
    while (sw > w * 2 && sh > h * 2) {
      const nw = Math.max(w, Math.ceil(sw / 2)), nh = Math.max(h, Math.ceil(sh / 2));
      const c = document.createElement('canvas'); c.width = nw; c.height = nh;
      const x = c.getContext('2d'); x.imageSmoothingEnabled = true; x.imageSmoothingQuality = 'high';
      x.drawImage(cur, 0, 0, nw, nh); cur = c; sw = nw; sh = nh;
    }
    const canvas = document.createElement('canvas'); canvas.width = w; canvas.height = h;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, w, h);
    ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(cur, 0, 0, w, h);
    if (src.close) src.close();
    const toBlob = (q) => new Promise(r => canvas.toBlob(r, 'image/jpeg', q));
    let q = quality, blob = await toBlob(q);
    while (blob && blob.size > maxBytes && q > 0.62) { q = Math.max(0.62, q - 0.06); blob = await toBlob(q); }
    return { blob, ow, oh, w, h };
  }

  let _lastWarn = 0;
  function warnSmall(ow, oh) {
    const now = Date.now();
    if (now - _lastWarn < 4000) return;
    _lastWarn = now;
    try { if (typeof window.toast === 'function') window.toast(`Foto pequena (${ow}×${oh}px) — pode ficar desfocada. Use uma foto maior para melhor qualidade.`, 'info'); } catch {}
  }

  /**
   * Prepara UMA imagem para envio. Mesma assinatura de sempre
   * (file, maxSize, quality) + opts opcionais:
   *   minSide  — abaixo disto avisa que pode ficar desfocada (default 480)
   *   maxBytes — tecto de peso do resultado (default 1,5 MB)
   * Nunca amplia. Se algo falhar devolve o ficheiro original.
   */
  async function compressImage(file, maxSize = 1600, quality = 0.82, opts = {}) {
    if (!file || !/^image\//.test(file.type || 'image/jpeg')) return file;
    const q = Math.max(quality, 0.86);                       // nitidez: nunca abaixo de 0,86 à partida
    const maxBytes = opts.maxBytes || 1.5 * 1024 * 1024;
    const minSide = opts.minSide || 480;
    let r;
    try {
      r = (supported() && !MediaCompress_forceMain) ? await compressInWorker(file, maxSize, q, maxBytes)
                                                    : await compressMainThread(file, maxSize, q, maxBytes);
    } catch {
      try { r = await compressMainThread(file, maxSize, q, maxBytes); } catch { return file; }
    }
    if (!r || !r.blob) return file;
    if (Math.max(r.ow, r.oh) < minSide) warnSmall(r.ow, r.oh);
    const resized = r.w !== r.ow || r.h !== r.oh;
    const lightKnown = /jpe?g|webp/i.test(file.type || '');
    if (!resized && file.size < 350 * 1024) return file;               // já leve e no tamanho certo
    if (!resized && lightKnown && file.size <= maxBytes) return file;  // JPEG/WebP já ok — evita perda de geração
    if (!resized && r.blob.size >= file.size) return file;             // não compensou
    return new File([r.blob], file.name.replace(/\.\w+$/, '') + '.jpg', { type: 'image/jpeg' });
  }

  return { compressImage, _setForceMain(v) { MediaCompress_forceMain = !!v; } };
})();
