/* ============================================================
   SOKOFY — Worker de compressão de imagem (v2)
   ------------------------------------------------------------
   Corre fora da thread principal. Regras:
   - respeita a orientação EXIF (foto de telemóvel nunca fica de lado);
   - lado maior limitado a `maxSize` (nunca "gigante"), NUNCA amplia
     (ampliar só dá borrão);
   - redução em passos de metade + suavização alta (nítida, sem serrilhado);
   - fundo branco antes de desenhar (PNG transparente não vira preto em JPEG);
   - qualidade adaptativa: sobe o mínimo para manter nitidez e só baixa
     se o ficheiro passar de `maxBytes`.
============================================================ */
self.onmessage = async (e) => {
  const { id, file, maxSize, quality, maxBytes } = e.data;
  try {
    let bitmap;
    try { bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' }); }
    catch { bitmap = await createImageBitmap(file); }
    const ow = bitmap.width, oh = bitmap.height;
    const scale = Math.min(1, maxSize / Math.max(ow, oh));
    const w = Math.max(1, Math.round(ow * scale)), h = Math.max(1, Math.round(oh * scale));

    let src = bitmap, sw = ow, sh = oh;
    while (sw > w * 2 && sh > h * 2) {            // passos de metade
      const nw = Math.max(w, Math.ceil(sw / 2)), nh = Math.max(h, Math.ceil(sh / 2));
      const step = new OffscreenCanvas(nw, nh);
      const sctx = step.getContext('2d');
      sctx.imageSmoothingEnabled = true; sctx.imageSmoothingQuality = 'high';
      sctx.drawImage(src, 0, 0, nw, nh);
      if (src !== bitmap) { /* canvas anterior é largado ao GC */ }
      src = step; sw = nw; sh = nh;
    }
    const canvas = new OffscreenCanvas(w, h);
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, w, h);
    ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(src, 0, 0, w, h);
    bitmap.close();

    let q = quality, blob = await canvas.convertToBlob({ type: 'image/jpeg', quality: q });
    while (blob.size > maxBytes && q > 0.62) {
      q = Math.max(0.62, q - 0.06);
      blob = await canvas.convertToBlob({ type: 'image/jpeg', quality: q });
    }
    self.postMessage({ id, ok: true, blob, ow, oh, w, h });
  } catch (err) {
    self.postMessage({ id, ok: false, error: String(err && err.message || err) });
  }
};
