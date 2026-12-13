/* ════════════════════════════════════════════════════════════════
   Bazares.Kit — gera, no próprio telemóvel, o material de marca do vendedor
   (cartão da loja, publicação, história e capa) com o QR do bazar.
   Tudo local: nenhum serviço externo, nenhuma imagem inventada.
   Uso: Bazares.Kit.render(canvas, 'post', { name, url, logo })  →  Promise<canvas>
        Bazares.Kit.blob(canvas)                                  →  Promise<Blob>
   ════════════════════════════════════════════════════════════════ */
(function () {
  'use strict';
  window.Bazares = window.Bazares || {};
  if (Bazares.Kit) return;

  // Geometria mestra do símbolo (caixa 76×76, simétrica) — igual a brandMark() e aos ícones.
  const AWN = 'M12 30 15 18Q15.8 14.5 19.5 14.5H56.5Q60.2 14.5 61 18L64 30Z';
  const BAND = 'M12 30H64v3.4a2.6 2.6 0 0 1-2.6 2.6H14.6A2.6 2.6 0 0 1 12 33.4z';
  const FAC = 'M19 36v20a3 3 0 0 0 3 3h32a3 3 0 0 0 3-3V36';
  const DOOR = 'M32 59V47a3 3 0 0 1 3-3h6a3 3 0 0 1 3 3v12';
  const ORANGE = '#F59E0B', GREEN = '#00922F';
  const stripe = (i) => { const a = 19 + 7.6 * i, b = a + 7.6, c = 15.5 + 9 * i, d = c + 9; return `M${a} 17H${b}L${d} 30H${c}Z`; };
  const P = { awn: new Path2D(AWN), band: new Path2D(BAND), fac: new Path2D(FAC), door: new Path2D(DOOR) };

  const FORMATS = {
    cartao:   { label: 'Cartão da loja', w: 1080, h: 1500 },
    post:     { label: 'Publicação',     w: 1080, h: 1080 },
    historia: { label: 'História',       w: 1080, h: 1920 },
    capa:     { label: 'Capa',           w: 1920, h: 1080 }
  };
  // Medidas (em px de uma tela 1080 de largura) de cada formato vertical/quadrado.
  const LAY = {
    post:     { top: 64,  av: 130, name: 60, sub: 32, qs: 330, url: 30, slogan: 0 },
    cartao:   { top: 110, av: 200, name: 72, sub: 36, qs: 500, url: 34, slogan: 34 },
    historia: { top: 190, av: 240, name: 84, sub: 40, qs: 620, url: 36, slogan: 38 }
  };
  const SLOGAN = 'A sua loja, o seu mercado, a sua oportunidade.';
  const FONT = (w, px) => `${w} ${px}px Sora, Poppins, Inter, system-ui, sans-serif`;

  function cssVar(n, fb) { try { return getComputedStyle(document.documentElement).getPropertyValue(n).trim() || fb; } catch (e) { return fb; } }
  function rr(ctx, x, y, w, h, r) { ctx.beginPath(); ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r); ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath(); }

  /** Símbolo da loja. tile=true desenha o quadrado arredondado de fundo. */
  function symbol(ctx, x, y, s, tile) {
    ctx.save(); ctx.translate(x, y); ctx.scale(s / 76, s / 76);
    if (tile) {
      const g = ctx.createLinearGradient(0, 0, 76, 76); g.addColorStop(0, cssVar('--b-400', '#3DC6FF')); g.addColorStop(1, cssVar('--b-600', '#0094E0'));
      rr(ctx, 0, 0, 76, 76, 19); ctx.fillStyle = g; ctx.fill();
    }
    ctx.fillStyle = '#fff'; ctx.fill(P.awn);
    [[0, ORANGE], [2, GREEN], [4, ORANGE]].forEach(([i, c]) => { ctx.fillStyle = c; ctx.fill(new Path2D(stripe(i))); });
    ctx.fillStyle = '#fff'; ctx.fill(P.band);
    ctx.strokeStyle = '#fff'; ctx.lineWidth = 4; ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.stroke(P.fac); ctx.stroke(P.door);
    ctx.restore();
  }

  function wrap(ctx, text, maxW, maxLines) {
    const words = String(text || '').split(/\s+/).filter(Boolean), lines = []; let cur = '';
    for (const w of words) {
      const t = cur ? cur + ' ' + w : w;
      if (ctx.measureText(t).width <= maxW || !cur) cur = t; else { lines.push(cur); cur = w; }
    }
    if (cur) lines.push(cur);
    if (lines.length > maxLines) { lines.length = maxLines; let l = lines[maxLines - 1]; while (l.length > 1 && ctx.measureText(l + '…').width > maxW) l = l.slice(0, -1); lines[maxLines - 1] = l + '…'; }
    return lines;
  }

  function qr(ctx, text, x, y, s) {
    let m = null;
    try { m = Bazares.QR && Bazares.QR.matrix(text); } catch (e) { m = null; }
    if (!m) return false;
    const n = m.length, pad = s * 0.07, cell = (s - pad * 2) / n;
    ctx.fillStyle = '#fff'; rr(ctx, x, y, s, s, s * 0.06); ctx.fill();
    ctx.fillStyle = cssVar('--b-800', '#004E86');
    for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (m[r][c]) ctx.fillRect(x + pad + c * cell, y + pad + r * cell, Math.ceil(cell), Math.ceil(cell));
    return true;
  }

  function wordmark(ctx, cx, y, px, align) {
    ctx.font = FONT(800, px); ctx.textBaseline = 'alphabetic';
    const a = ctx.measureText('BAZ').width, b = ctx.measureText('ARES').width, x0 = align === 'left' ? cx : cx - (a + b) / 2;
    ctx.textAlign = 'left'; ctx.fillStyle = '#fff'; ctx.fillText('BAZ', x0, y); ctx.fillStyle = cssVar('--a-400', '#FFC120'); ctx.fillText('ARES', x0 + a, y);
  }

  function loadImage(src) {
    return new Promise((res) => {
      if (!src) return res(null);
      const im = new Image(); im.crossOrigin = 'anonymous'; im.onload = () => res(im); im.onerror = () => res(null); im.src = src;
    });
  }
  function initials(name) { return String(name || 'B').trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase(); }
  function shortUrl(u) { return String(u || '').replace(/^https?:\/\//, '').replace(/\/$/, ''); }

  function avatar(ctx, img, name, x, y, s) {
    ctx.save(); rr(ctx, x, y, s, s, s * 0.24); ctx.clip();
    if (img) { const r = Math.max(s / img.width, s / img.height), w = img.width * r, h = img.height * r; ctx.drawImage(img, x + (s - w) / 2, y + (s - h) / 2, w, h); }
    else { ctx.fillStyle = '#fff'; ctx.fillRect(x, y, s, s); ctx.fillStyle = cssVar('--b-600', '#0094E0'); ctx.font = FONT(800, s * 0.38); ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(initials(name), x + s / 2, y + s / 2 + s * 0.02); }
    ctx.restore();
    ctx.save(); ctx.lineWidth = Math.max(3, s * 0.03); ctx.strokeStyle = 'rgba(255,255,255,.95)'; rr(ctx, x, y, s, s, s * 0.24); ctx.stroke(); ctx.restore();
  }

  function background(ctx, W, H) {
    const g = ctx.createLinearGradient(0, 0, W * 0.45, H); // ~160°
    g.addColorStop(0, cssVar('--b-600', '#0094E0')); g.addColorStop(0.55, cssVar('--b-500', '#00B4FF')); g.addColorStop(1, cssVar('--b-400', '#3DC6FF'));
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = 'rgba(255,255,255,.08)'; ctx.beginPath(); ctx.arc(W * 0.92, H * 0.06, Math.min(W, H) * 0.32, 0, 7); ctx.fill();
    ctx.fillStyle = 'rgba(255,193,32,.10)'; ctx.beginPath(); ctx.arc(W * 0.05, H * 0.98, Math.min(W, H) * 0.28, 0, 7); ctx.fill();
  }

  function footer(ctx, W, H, mx, scale) {
    const t = 84 * scale, y = H - mx - t;
    symbol(ctx, mx, y, t, true);
    wordmark(ctx, mx + t + 26 * scale, y + t * 0.62, 50 * scale, 'left');
    ctx.font = FONT(500, 24 * scale); ctx.fillStyle = 'rgba(255,255,255,.85)'; ctx.textAlign = 'left'; ctx.fillText('Marketplace moçambicano', mx + t + 26 * scale, y + t * 0.62 + 34 * scale);
  }

  async function render(canvas, fmt, data) {
    const F = FORMATS[fmt] || FORMATS.post, W = F.w, H = F.h;
    canvas.width = W; canvas.height = H;
    const ctx = canvas.getContext('2d');
    try { await Promise.race([document.fonts.load(FONT(800, 40)), new Promise((r) => setTimeout(r, 1200))]); } catch (e) {}
    const img = await loadImage(data.logo);
    background(ctx, W, H);
    const name = data.name || 'A minha loja', url = data.url || '';
    const wide = W > H, mx = Math.round(Math.min(W, H) * 0.08), sc = Math.min(W, H) / 1080;

    if (wide) {                                           // capa 16:9 — nome à esquerda, QR à direita
      const av = 190 * sc * 1.1, qs = 440 * sc * 1.1;
      avatar(ctx, img, name, mx, mx, av);
      ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic'; ctx.fillStyle = '#fff'; ctx.font = FONT(800, 84 * sc * 1.15);
      const lines = wrap(ctx, name, W - mx * 2 - qs - 120 * sc, 2);
      lines.forEach((l, i) => ctx.fillText(l, mx, mx + av + 120 * sc + i * 100 * sc));
      ctx.font = FONT(500, 38 * sc * 1.1); ctx.fillStyle = 'rgba(255,255,255,.92)'; ctx.fillText('Compre diretamente na minha loja.', mx, mx + av + 120 * sc + lines.length * 100 * sc + 20 * sc);
      const qx = W - mx - qs, qy = (H - qs) / 2 - 30 * sc;
      if (qr(ctx, url, qx, qy, qs)) { ctx.textAlign = 'center'; ctx.font = FONT(700, 28 * sc * 1.1); ctx.fillStyle = '#fff'; ctx.fillText('Leia o código e visite', qx + qs / 2, qy + qs + 56 * sc); ctx.font = FONT(600, 24 * sc * 1.1); ctx.fillStyle = 'rgba(255,255,255,.9)'; ctx.fillText(shortUrl(url), qx + qs / 2, qy + qs + 100 * sc); }
      footer(ctx, W, H, mx * 0.7, sc * 0.9);
    } else {
      const L = LAY[fmt] || LAY.post, av = L.av * sc, top = L.top * sc;
      avatar(ctx, img, name, (W - av) / 2, top, av);
      ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic'; ctx.fillStyle = '#fff'; ctx.font = FONT(800, L.name * sc);
      const lines = wrap(ctx, name, W - mx * 2, 2), lh = L.name * 1.15 * sc;
      const nameY = top + av + L.name * 1.25 * sc;
      lines.forEach((l, i) => ctx.fillText(l, W / 2, nameY + i * lh));
      const subY = nameY + (lines.length - 1) * lh + L.sub * 1.9 * sc;
      ctx.font = FONT(500, L.sub * sc); ctx.fillStyle = 'rgba(255,255,255,.92)'; ctx.fillText('Compre diretamente na minha loja', W / 2, subY);
      const qs = L.qs * sc, qy = subY + L.sub * 1.2 * sc, qx = (W - qs) / 2;
      const ok = qr(ctx, url, qx, qy, qs), label = shortUrl(url);
      let fs = L.url * sc; ctx.font = FONT(700, fs); while (ctx.measureText(label).width > W - mx * 2 && fs > 18) { fs -= 2; ctx.font = FONT(700, fs); }
      ctx.fillStyle = '#fff'; const urlY = qy + (ok ? qs : 0) + L.url * 1.9 * sc; ctx.fillText(label, W / 2, urlY);
      if (L.slogan) { ctx.font = FONT(500, L.slogan * sc); ctx.fillStyle = 'rgba(255,255,255,.9)'; ctx.fillText(SLOGAN, W / 2, urlY + L.slogan * 2.2 * sc); }
      footer(ctx, W, H, mx, sc);
    }
    return canvas;
  }

  function blob(canvas) { return new Promise((res, rej) => { try { canvas.toBlob((b) => (b ? res(b) : rej(new Error('vazio'))), 'image/png'); } catch (e) { rej(e); } }); }

  Bazares.Kit = { FORMATS, render, blob, symbol };
})();
