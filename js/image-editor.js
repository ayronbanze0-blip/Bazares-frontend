/* ============================================================
   SOKOFY — Editor de fotos partilhado (v2 "Sokofy Studio")
   Abre um editor por foto, tudo desenhado em canvas no próprio
   browser — não depende do servidor. Reaproveitado em qualquer
   página que já tenha uma grelha de fotos (my-products,
   novoproduto, anuncio, historia): dá-se-lhe a foto (File local
   ou URL já publicada) e ele devolve, via onDone, um novo File
   JPEG já com as edições aplicadas — pronto para substituir a
   entrada correspondente na grelha existente.

   v2: a foto aparece grande e muda em TEMPO REAL com cada toque
   (filtro, intensidade, ajustes, rodar, espelhar, proporção).
   Enquadrar é directo: arrasta a foto e usa o zoom — o que vês é
   exactamente o recorte guardado. "Comparar" (manter premido)
   mostra o original; Desfazer/Refazer/Repor sempre à mão.
   3 separadores em vez de um formulário comprido: Cortar,
   Filtros, Ajustar. Mesma identidade do editor de vídeo.
============================================================ */
'use strict';

let _ieState = null;
let _ieHistory = null;

// Ronda 42 — mesmo risco do video-editor.js: `#ie-root` vive em
// `document.body`, fora do `#main` que o router substitui.
document.addEventListener('bz:spa-leave', () => {
  if (!_ieState) return;
  ieTeardown();
});

const IE_PRESETS = [
  { key: 'original', label: 'Original', grayscale: 0,   sepia: 0,  hue: 0,   extraSat: 0,   extraCon: 0,   extraBri: 0 },
  { key: 'nitido',   label: 'Nítido',   grayscale: 0,   sepia: 0,  hue: 0,   extraSat: 12,  extraCon: 14,  extraBri: 2 },
  { key: 'vivido',   label: 'Vívido',   grayscale: 0,   sepia: 0,  hue: 0,   extraSat: 35,  extraCon: 12,  extraBri: 0 },
  { key: 'quente',   label: 'Quente',   grayscale: 0,   sepia: 22, hue: 0,   extraSat: 15,  extraCon: 0,   extraBri: 4 },
  { key: 'frio',     label: 'Frio',     grayscale: 0,   sepia: 0,  hue: -10, extraSat: -8,  extraCon: 4,   extraBri: 0 },
  { key: 'suave',    label: 'Suave',    grayscale: 0,   sepia: 0,  hue: 0,   extraSat: -8,  extraCon: -10, extraBri: 5 },
  { key: 'vintage',  label: 'Vintage',  grayscale: 0,   sepia: 38, hue: -8,  extraSat: -10, extraCon: -4,  extraBri: 4 },
  { key: 'pb',       label: 'P&B',      grayscale: 100, sepia: 0,  hue: 0,   extraSat: 0,   extraCon: 6,   extraBri: 0 }
];
const IE_ASPECTS = [
  { id: 'free', label: 'Livre' },
  { id: '1:1',  label: '1:1' },
  { id: '4:5',  label: '4:5' },
  { id: '9:16', label: '9:16' },
  { id: '16:9', label: '16:9' }
];
const IE_TABS = [
  { id: 'cortar',  label: 'Cortar',  ico: 'image',        fb: '▣' },
  { id: 'filtros', label: 'Filtros', ico: 'sparkle',      fb: '✦' },
  { id: 'ajustar', label: 'Ajustar', ico: 'sliders',      fb: '☰' }
];
const IE_MAX_OUT = 1600;   // maior lado, em px — mesmo tecto usado em compressImage()
const IE_WORK_MAX = 1280;  // cópia de trabalho para o preview (rápido mesmo com fotos de 12 MP)
const IE_EXPORT_SRC_MAX = 3200;
const IE_MAX_ZOOM = 3;

function ieIc(name, size, sw, fb) { return typeof icon === 'function' ? icon(name, size, sw) : (fb || ''); }
function ieEl(id) { return document.getElementById(id); }

function ieTeardown() {
  const st = _ieState;
  if (st) {
    if (st.blobUrl) URL.revokeObjectURL(st.blobUrl);
    if (st.raf) cancelAnimationFrame(st.raf);
    if (st.ro) { try { st.ro.disconnect(); } catch (e) {} }
  }
  window.removeEventListener('resize', ieLayout);
  ieEl('ie-root')?.remove();
  _ieState = null;
  _ieHistory = null;
}

/**
 * @param {File|Blob|string} source - ficheiro local ainda não enviado, ou o URL de uma foto já publicada
 * @param {Object} opts
 * @param {Function} opts.onDone - chamado com (file) já editado, em JPEG
 * @param {Function} [opts.onCancel]
 */
function openImageEditor(source, opts) {
  const { onDone, onCancel } = opts || {};
  if (_ieState) ieTeardown();
  _ieState = {
    source, onDone, onCancel,
    img: null, work: null, blobUrl: null, rotCache: null,
    rotation: 0, flip: false, aspect: 'free', zoom: 1, cx: 0.5, cy: 0.5,
    preset: 'original', presetAmt: 100,
    brightness: 0, contrast: 0, saturation: 0,
    tab: null, panelOpen: true, showOriginal: false, raf: 0, cssW: 0, cssH: 0, loaded: false
  };
  // Pilha de undo/redo — só cobre os campos editáveis (não img/blobUrl,
  // que não mudam durante a edição). Bazares.EditHistory vive em core.js.
  _ieHistory = Bazares.EditHistory.create(
    () => ({ rotation: _ieState.rotation, flip: _ieState.flip, aspect: _ieState.aspect, zoom: _ieState.zoom,
             cx: _ieState.cx, cy: _ieState.cy, preset: _ieState.preset, presetAmt: _ieState.presetAmt,
             brightness: _ieState.brightness, contrast: _ieState.contrast, saturation: _ieState.saturation }),
    (snap) => { Object.assign(_ieState, snap); ieSyncControlsFromState(); ieRedraw(); ieUpdateHistoryButtons(); }
  );

  let root = ieEl('ie-root');
  if (!root) { root = document.createElement('div'); root.id = 'ie-root'; document.body.appendChild(root); }
  root.innerHTML = `
    <div class="bze bzi" id="ie-bd" role="dialog" aria-modal="true" aria-label="Editar foto">
      <header class="bze-top">
        <button type="button" class="bze-circle" onclick="cancelImageEditor()" aria-label="Fechar">${ieIc('close', 20, 2.2, '✕')}</button>
        <div class="bze-title"><b>Editar foto</b><small id="ie-sub">Arrasta a foto para enquadrar</small></div>
        <button type="button" class="bze-cta" id="ie-apply-btn" onclick="applyImageEditor()" disabled>Usar foto</button>
      </header>

      <section class="bze-stage" id="ie-stage">
        <div class="bzi-wrap" id="ie-canvas-wrap">
          <canvas id="ie-canvas" aria-label="Pré-visualização da foto"></canvas>
          <span class="bzi-badge" id="ie-badge" hidden>Original</span>
          <span class="bzi-loading" id="ie-loading"><i class="spinner"></i> A abrir a foto…</span>
        </div>
      </section>

      <div class="bzi-bar">
        <div class="bze-inline">
          <button type="button" class="bze-roundbtn sm" id="ie-undo-btn" onclick="ieUndo()" aria-label="Desfazer" title="Desfazer">${ieIc('undo', 18, 2, '↶')}</button>
          <button type="button" class="bze-roundbtn sm" id="ie-redo-btn" onclick="ieRedo()" aria-label="Refazer" title="Refazer">${ieIc('redo', 18, 2, '↷')}</button>
        </div>
        <div class="bze-inline">
          <button type="button" class="bze-pillbtn" id="ie-compare" aria-label="Manter premido para ver o original">${ieIc('eye', 15, 2, '◉')} Original</button>
          <button type="button" class="bze-pillbtn" id="ie-reset" onclick="ieReset()">Repor</button>
        </div>
      </div>

      <section class="bze-panels ve-panels" id="ie-panels">
        <div class="bze-panel" id="ie-panel-cortar" hidden>
          <div class="bze-group">
            <span class="bze-label">Proporção</span>
            <div class="bze-chips" id="ie-aspect-row"></div>
          </div>
          <div class="bze-group bze-group-row">
            <div class="bze-inline">
              <button type="button" class="bze-roundbtn" onclick="ieRotate(-90)" aria-label="Rodar à esquerda">${ieIc('rotateLeft', 20, 2, '⟲')}</button>
              <button type="button" class="bze-roundbtn" onclick="ieRotate(90)" aria-label="Rodar à direita">${ieIc('rotateRight', 20, 2, '⟳')}</button>
              <button type="button" class="bze-pillbtn" id="ie-flip" onclick="ieFlip()">⇋ Espelhar</button>
            </div>
          </div>
          <div class="bze-slider"><label for="ie-zoom">Zoom</label><input type="range" class="bze-range" id="ie-zoom" min="100" max="${IE_MAX_ZOOM * 100}" step="1" value="100"><output id="ie-zoom-lbl">1.0×</output></div>
        </div>

        <div class="bze-panel" id="ie-panel-filtros" hidden>
          <div class="bze-chips bze-filters" id="ie-swatches"></div>
          <div class="bze-slider" id="ie-amt-wrap"><label for="ie-preset-amt">Intensidade</label><input type="range" class="bze-range" id="ie-preset-amt" min="0" max="100" step="1" value="100"><output id="ie-preset-amt-lbl">100%</output></div>
        </div>

        <div class="bze-panel" id="ie-panel-ajustar" hidden>
          <div class="bze-slider"><label for="ie-brightness">Brilho</label><input type="range" class="bze-range" id="ie-brightness" min="-60" max="60" value="0"><output id="ie-brightness-lbl">0</output></div>
          <div class="bze-slider"><label for="ie-contrast">Contraste</label><input type="range" class="bze-range" id="ie-contrast" min="-60" max="60" value="0"><output id="ie-contrast-lbl">0</output></div>
          <div class="bze-slider"><label for="ie-saturation">Cor</label><input type="range" class="bze-range" id="ie-saturation" min="-100" max="100" value="0"><output id="ie-saturation-lbl">0</output></div>
        </div>
      </section>

      <nav class="bze-tabs" id="ie-tabs" role="tablist">
        ${IE_TABS.map(t => `
          <button type="button" class="bze-tab" role="tab" data-tab="${t.id}" onclick="ieSwitchTab('${t.id}')">
            <span class="bze-tab-ico">${ieIc(t.ico, 20, 1.9, t.fb)}</span><span>${t.label}</span>
          </button>`).join('')}
      </nav>
    </div>`;

  ieEl('ie-aspect-row').innerHTML = IE_ASPECTS.map(a =>
    `<button type="button" class="bze-chip${a.id === 'free' ? ' on' : ''}" data-a="${a.id}" onclick="ieSetAspect('${a.id}')">${a.label}</button>`).join('');
  ieEl('ie-swatches').innerHTML = IE_PRESETS.map(p => {
    const css = ieFilterString({ preset: p.key, presetAmt: 100, brightness: 0, contrast: 0, saturation: 0 });
    return `<button type="button" class="bze-fchip${p.key === 'original' ? ' on' : ''}" data-k="${p.key}" onclick="ieSetPreset('${p.key}')">
      <span class="bze-fthumb" style="filter:${css}"></span><span>${esc(p.label)}</span></button>`;
  }).join('');

  // Sliders — 'input' redesenha em tempo real enquanto arrasta (sem tocar
  // no histórico — um snapshot por pixel arrastado não teria utilidade
  // nenhuma como ponto de undo). 'change' só dispara ao soltar — é aí que
  // vale a pena guardar um ponto para poder desfazer.
  [['brightness', 'ie-brightness'], ['contrast', 'ie-contrast'], ['saturation', 'ie-saturation']].forEach(([k, id]) => {
    const el = ieEl(id);
    el.addEventListener('input', (e) => {
      _ieState[k] = Number(e.target.value);
      ieSetOut(`${id}-lbl`, _ieState[k]);
      ieFill(el);
      ieRedraw();
    });
    el.addEventListener('change', ieCommit);
  });
  const amt = ieEl('ie-preset-amt');
  amt.addEventListener('input', (e) => {
    _ieState.presetAmt = Number(e.target.value);
    ieEl('ie-preset-amt-lbl').textContent = `${_ieState.presetAmt}%`;
    ieFill(amt);
    ieRedraw();
  });
  amt.addEventListener('change', ieCommit);
  const zoom = ieEl('ie-zoom');
  zoom.addEventListener('input', (e) => {
    _ieState.zoom = Number(e.target.value) / 100;
    ieEl('ie-zoom-lbl').textContent = `${_ieState.zoom.toFixed(1)}×`;
    ieFill(zoom);
    ieClampCenter();
    ieRedraw();
  });
  zoom.addEventListener('change', ieCommit);

  // Comparar com o original: enquanto estiver premido.
  const cmp = ieEl('ie-compare');
  const cmpOn = (e) => { e.preventDefault(); if (!_ieState) return; _ieState.showOriginal = true; ieEl('ie-badge').hidden = false; ieRedraw(); };
  const cmpOff = () => { if (!_ieState) return; _ieState.showOriginal = false; ieEl('ie-badge').hidden = true; ieRedraw(); };
  cmp.addEventListener('pointerdown', cmpOn);
  ['pointerup', 'pointercancel', 'pointerleave'].forEach(ev => cmp.addEventListener(ev, cmpOff));

  // Enquadrar: arrastar a foto dentro do recorte.
  ieEl('ie-canvas').addEventListener('pointerdown', iePanDown);

  if (typeof ResizeObserver !== 'undefined') {
    _ieState.ro = new ResizeObserver(() => ieLayout());
    _ieState.ro.observe(ieEl('ie-stage'));
  }
  window.addEventListener('resize', ieLayout);

  ieSwitchTab('cortar');
  ieFillAll();
  ieUpdateHistoryButtons();
  ieLoadSource();
}

function ieSetOut(id, v) {
  const el = ieEl(id);
  if (el) el.textContent = v > 0 ? `+${v}` : `${v}`;
}
// Parte já "cheia" da pista do slider (visual).
function ieFill(el) {
  const min = Number(el.min || 0), max = Number(el.max || 100);
  el.style.setProperty('--p', `${((Number(el.value) - min) / (max - min || 1)) * 100}%`);
}
function ieFillAll() { document.querySelectorAll('#ie-root .bze-range').forEach(ieFill); }

function ieSwitchTab(tab) {
  const st = _ieState;
  if (!st) return;
  // Tocar outra vez no separador activo recolhe o painel (foto maior).
  if (tab === st.tab) st.panelOpen = !st.panelOpen; else st.panelOpen = true;
  st.tab = tab;
  ieEl('ie-panels').classList.toggle('is-closed', !st.panelOpen);
  document.querySelectorAll('#ie-tabs .bze-tab').forEach(b => {
    const on = b.dataset.tab === tab;
    b.classList.toggle('active', on);
    b.setAttribute('aria-selected', on ? 'true' : 'false');
  });
  IE_TABS.forEach(t => { const p = ieEl(`ie-panel-${t.id}`); if (p) p.hidden = t.id !== tab; });
}

async function ieLoadSource() {
  const st = _ieState;
  let url;
  if (typeof st.source === 'string') {
    // Foto já publicada (Cloudinary) — descarrega como blob para poder
    // desenhar em canvas e reexportar (o Cloudinary entrega com CORS
    // aberto, por isso isto funciona sem passar pelo backend).
    try {
      const res = await fetch(st.source, { mode: 'cors' });
      if (!res.ok) throw new Error('http');
      const blob = await res.blob();
      url = URL.createObjectURL(blob);
    } catch (e) {
      toast('Não foi possível carregar esta foto para editar.', 'err');
      if (_ieState === st) cancelImageEditor();
      return;
    }
  } else {
    url = URL.createObjectURL(st.source);
  }
  if (_ieState !== st) { URL.revokeObjectURL(url); return; }
  st.blobUrl = url;
  const img = new Image();
  img.onload = () => {
    if (_ieState !== st) return;
    st.img = img;
    // Cópia de trabalho reduzida: o preview redesenha a cada movimento do
    // dedo, e fazê-lo sobre uma foto de 12 MP seria lento em telemóveis
    // modestos. A exportação final usa sempre a foto original.
    const sc = Math.min(1, IE_WORK_MAX / Math.max(img.naturalWidth, img.naturalHeight));
    const w = document.createElement('canvas');
    w.width = Math.max(1, Math.round(img.naturalWidth * sc));
    w.height = Math.max(1, Math.round(img.naturalHeight * sc));
    w.getContext('2d').drawImage(img, 0, 0, w.width, w.height);
    st.work = w;
    st.loaded = true;
    // Miniatura da PRÓPRIA foto para os filtros (cada filtro é aplicado em CSS por cima dela).
    try {
      const t = document.createElement('canvas'); t.width = t.height = 96;
      const k = Math.max(96 / w.width, 96 / w.height);
      t.getContext('2d').drawImage(w, (96 - w.width * k) / 2, (96 - w.height * k) / 2, w.width * k, w.height * k);
      ieEl('ie-swatches')?.style.setProperty('--iethumb', `url(${t.toDataURL('image/jpeg', 0.7)})`);
    } catch (_) {}
    ieEl('ie-loading')?.remove();
    const btn = ieEl('ie-apply-btn');
    if (btn) btn.disabled = false;
    ieLayout();
  };
  img.onerror = () => { toast('Não foi possível abrir esta foto.', 'err'); if (_ieState === st) cancelImageEditor(); };
  img.src = url;
}

/* ─────────────── Filtro (CSS filter com fallback manual) ─────────────── */

function ieFilterValues(st) {
  const preset = IE_PRESETS.find(p => p.key === st.preset) || IE_PRESETS[0];
  const k = (st.presetAmt == null ? 100 : st.presetAmt) / 100;
  return {
    bri: Math.max(0, 100 + st.brightness + preset.extraBri * k),
    con: Math.max(0, 100 + st.contrast + preset.extraCon * k),
    sat: Math.max(0, 100 + st.saturation + preset.extraSat * k),
    gray: preset.grayscale * k, sepia: preset.sepia * k, hue: preset.hue * k
  };
}
function ieFilterString(st) {
  const f = ieFilterValues(st);
  return `brightness(${f.bri.toFixed(1)}%) contrast(${f.con.toFixed(1)}%) saturate(${f.sat.toFixed(1)}%) grayscale(${f.gray.toFixed(1)}%) sepia(${f.sepia.toFixed(1)}%) hue-rotate(${f.hue.toFixed(1)}deg)`;
}

// Desenha (e filtra) uma região de `src` em `ctx`. Usa ctx.filter quando
// existe; senão (Safari antigo) faz as contas pixel a pixel.
function ieDrawFiltered(ctx, src, sx, sy, sw, sh, dw, dh, st, noFilter) {
  const hasFilter = typeof ctx.filter === 'string';
  if (hasFilter) {
    ctx.save();
    ctx.filter = noFilter ? 'none' : ieFilterString(st);
    ctx.drawImage(src, sx, sy, sw, sh, 0, 0, dw, dh);
    ctx.restore();
    return;
  }
  ctx.drawImage(src, sx, sy, sw, sh, 0, 0, dw, dh);
  if (noFilter) return;
  const f = ieFilterValues(st);
  const img = ctx.getImageData(0, 0, dw, dh);
  const d = img.data;
  const b = f.bri / 100, c = f.con / 100, s = f.sat / 100, g = f.gray / 100, se = f.sepia / 100;
  for (let i = 0; i < d.length; i += 4) {
    let r = d[i] * b, gg = d[i + 1] * b, bl = d[i + 2] * b;
    r = (r - 128) * c + 128; gg = (gg - 128) * c + 128; bl = (bl - 128) * c + 128;
    const l = 0.299 * r + 0.587 * gg + 0.114 * bl;
    r = l + (r - l) * s; gg = l + (gg - l) * s; bl = l + (bl - l) * s;
    if (g) { const l2 = 0.299 * r + 0.587 * gg + 0.114 * bl; r += (l2 - r) * g; gg += (l2 - gg) * g; bl += (l2 - bl) * g; }
    if (se) {
      const tr = 0.393 * r + 0.769 * gg + 0.189 * bl, tg = 0.349 * r + 0.686 * gg + 0.168 * bl, tb = 0.272 * r + 0.534 * gg + 0.131 * bl;
      r += (tr - r) * se; gg += (tg - gg) * se; bl += (tb - bl) * se;
    }
    d[i] = r < 0 ? 0 : r > 255 ? 255 : r; d[i + 1] = gg < 0 ? 0 : gg > 255 ? 255 : gg; d[i + 2] = bl < 0 ? 0 : bl > 255 ? 255 : bl;
  }
  ctx.putImageData(img, 0, 0);
}

/* ─────────────── Geometria: rodar / espelhar / recortar ─────────────── */

// Canvas com a imagem já rodada e espelhada (sem corte nem filtro).
function ieRotatedCanvas(src, st) {
  const sw = src.naturalWidth || src.width, sh = src.naturalHeight || src.height;
  const rotated90 = st.rotation % 180 !== 0;
  const w = rotated90 ? sh : sw, h = rotated90 ? sw : sh;
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const ctx = c.getContext('2d');
  ctx.translate(w / 2, h / 2);
  ctx.rotate(st.rotation * Math.PI / 180);
  if (st.flip) ctx.scale(-1, 1);
  ctx.drawImage(src, -sw / 2, -sh / 2);
  return c;
}
function ieWorkRotated() {
  const st = _ieState;
  const key = `${st.rotation}|${st.flip}`;
  if (!st.rotCache || st.rotCache.key !== key) st.rotCache = { key, canvas: ieRotatedCanvas(st.work, st) };
  return st.rotCache.canvas;
}

// Rectângulo de corte em coordenadas da imagem rodada (de `iw`×`ih`),
// respeitando proporção, zoom e o centro escolhido ao arrastar.
function ieCropRect(st, iw, ih) {
  let bw = iw, bh = ih;
  if (st.aspect !== 'free') {
    const [aw, ah] = st.aspect.split(':').map(Number);
    const r = aw / ah;
    bw = iw; bh = iw / r;
    if (bh > ih) { bh = ih; bw = ih * r; }
  }
  const w = bw / st.zoom, h = bh / st.zoom;
  const x = Math.max(0, Math.min(iw - w, st.cx * iw - w / 2));
  const y = Math.max(0, Math.min(ih - h, st.cy * ih - h / 2));
  return { x, y, w, h };
}
// Mantém o centro dentro dos limites possíveis (evita "buracos" ao dar zoom out).
function ieClampCenter() {
  const st = _ieState;
  if (!st || !st.work) return;
  const rot = ieWorkRotated();
  const r = ieCropRect(st, rot.width, rot.height);
  st.cx = (r.x + r.w / 2) / rot.width;
  st.cy = (r.y + r.h / 2) / rot.height;
}

function ieLayout() {
  const st = _ieState;
  const stage = ieEl('ie-stage'), canvas = ieEl('ie-canvas'), wrap = ieEl('ie-canvas-wrap');
  if (!st || !stage || !canvas || !wrap || !st.loaded) return;
  const sw = stage.clientWidth - 24, sh = stage.clientHeight - 12;
  if (sw <= 0 || sh <= 0) return;
  const rot = ieWorkRotated();
  const r = ieCropRect(st, rot.width, rot.height);
  const ar = r.w / r.h;
  let w = sw, h = w / ar;
  if (h > sh) { h = sh; w = h * ar; }
  st.cssW = Math.max(40, Math.floor(w));
  st.cssH = Math.max(40, Math.floor(h));
  canvas.style.width = `${st.cssW}px`;
  canvas.style.height = `${st.cssH}px`;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = Math.max(1, Math.round(st.cssW * dpr));
  canvas.height = Math.max(1, Math.round(st.cssH * dpr));
  ieDraw();
}

function ieRedraw() {
  const st = _ieState;
  if (!st || !st.loaded) return;
  // A proporção/rotação mudam o tamanho do canvas; o resto só repinta.
  const rot = ieWorkRotated();
  const r = ieCropRect(st, rot.width, rot.height);
  const ar = r.w / r.h;
  if (!st.cssW || Math.abs(st.cssW / st.cssH - ar) > 0.003) { ieLayout(); return; }
  if (st.raf) return;
  st.raf = requestAnimationFrame(() => { st.raf = 0; ieDraw(); });
}

function ieDraw() {
  const st = _ieState;
  const canvas = ieEl('ie-canvas');
  if (!st || !canvas || !st.work) return;
  const rot = ieWorkRotated();
  const r = ieCropRect(st, rot.width, rot.height);
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
  ieDrawFiltered(ctx, rot, r.x, r.y, r.w, r.h, canvas.width, canvas.height, st, st.showOriginal);
}

// Arrastar a foto: o recorte acompanha o dedo (a foto "anda" com ele).
function iePanDown(e) {
  const st = _ieState;
  if (!st || !st.loaded) return;
  const rot = ieWorkRotated();
  const start = ieCropRect(st, rot.width, rot.height);
  const canPan = start.w < rot.width - 0.5 || start.h < rot.height - 0.5;
  if (!canPan) return;
  e.preventDefault();
  const canvas = e.currentTarget;
  try { canvas.setPointerCapture(e.pointerId); } catch (_) {}
  const x0 = e.clientX, y0 = e.clientY;
  const cx0 = st.cx, cy0 = st.cy;
  const kx = start.w / st.cssW, ky = start.h / st.cssH; // px do ecrã → px da imagem
  let moved = false;
  canvas.classList.add('is-panning');
  const move = (ev) => {
    moved = true;
    st.cx = cx0 - ((ev.clientX - x0) * kx) / rot.width;
    st.cy = cy0 - ((ev.clientY - y0) * ky) / rot.height;
    ieClampCenter();
    ieRedraw();
  };
  const up = () => {
    canvas.classList.remove('is-panning');
    canvas.removeEventListener('pointermove', move);
    canvas.removeEventListener('pointerup', up);
    canvas.removeEventListener('pointercancel', up);
    if (moved) ieCommit();
  };
  canvas.addEventListener('pointermove', move);
  canvas.addEventListener('pointerup', up);
  canvas.addEventListener('pointercancel', up);
}

/* ─────────────────────────── Acções ─────────────────────────── */

function ieCommit() { _ieHistory?.push(); ieUpdateHistoryButtons(); }

function ieRotate(delta) {
  const st = _ieState;
  if (!st) return;
  st.rotation = (((st.rotation + (delta || 90)) % 360) + 360) % 360;
  st.cx = 0.5; st.cy = 0.5;
  st.rotCache = null;
  ieLayout();
  ieCommit();
}
function ieFlip() {
  const st = _ieState;
  if (!st) return;
  st.flip = !st.flip;
  st.rotCache = null;
  ieSyncControlsFromState();
  ieRedraw();
  ieCommit();
}
function ieSetAspect(a) {
  const st = _ieState;
  if (!st) return;
  st.aspect = a;
  st.cx = 0.5; st.cy = 0.5;
  ieSyncControlsFromState();
  ieLayout();
  ieCommit();
}
function ieSetPreset(k) {
  const st = _ieState;
  if (!st) return;
  st.preset = k;
  st.presetAmt = 100;
  ieSyncControlsFromState();
  ieRedraw();
  ieCommit();
}
function ieReset() {
  const st = _ieState;
  if (!st) return;
  Object.assign(st, { rotation: 0, flip: false, aspect: 'free', zoom: 1, cx: 0.5, cy: 0.5, preset: 'original', presetAmt: 100, brightness: 0, contrast: 0, saturation: 0, rotCache: null });
  ieSyncControlsFromState();
  ieLayout();
  ieCommit();
  toast('Foto reposta.', 'info', 1200);
}

// Repõe os controlos visíveis a partir de _ieState — chamado depois de um
// undo()/redo() (que só mexe nos dados, não no DOM) e a seguir às acções.
function ieSyncControlsFromState() {
  const st = _ieState;
  if (!st) return;
  st.rotCache = null;
  document.querySelectorAll('#ie-aspect-row .bze-chip').forEach(b => b.classList.toggle('on', b.dataset.a === st.aspect));
  document.querySelectorAll('#ie-swatches .bze-fchip').forEach(b => b.classList.toggle('on', b.dataset.k === st.preset));
  ieEl('ie-flip')?.classList.toggle('on', st.flip);
  const set = (id, v) => { const el = ieEl(id); if (el) { el.value = v; ieFill(el); } };
  set('ie-brightness', st.brightness); ieSetOut('ie-brightness-lbl', st.brightness);
  set('ie-contrast', st.contrast);     ieSetOut('ie-contrast-lbl', st.contrast);
  set('ie-saturation', st.saturation); ieSetOut('ie-saturation-lbl', st.saturation);
  set('ie-preset-amt', st.presetAmt);  ieEl('ie-preset-amt-lbl').textContent = `${st.presetAmt}%`;
  set('ie-zoom', Math.round(st.zoom * 100)); ieEl('ie-zoom-lbl').textContent = `${st.zoom.toFixed(1)}×`;
  ieEl('ie-amt-wrap')?.classList.toggle('is-off', st.preset === 'original');
  if (st.loaded) ieLayout();
}

function ieUpdateHistoryButtons() {
  const u = ieEl('ie-undo-btn'), r = ieEl('ie-redo-btn');
  if (u) u.disabled = !_ieHistory?.canUndo();
  if (r) r.disabled = !_ieHistory?.canRedo();
}

function ieUndo() { if (_ieHistory?.undo()) toast('Desfeito.', 'info', 1000); }
function ieRedo() { if (_ieHistory?.redo()) toast('Refeito.', 'info', 1000); }

function cancelImageEditor() {
  const onCancel = _ieState?.onCancel;
  ieTeardown();
  if (onCancel) onCancel();
}

function applyImageEditor() {
  const st = _ieState;
  if (!st || !st.img) return;
  const btn = ieEl('ie-apply-btn');
  setLoading(btn, true);
  // Pequena pausa para o botão mostrar o "a processar" antes do trabalho pesado.
  setTimeout(() => {
    if (_ieState !== st) return;
    try {
      // Exportação a partir da foto ORIGINAL (não da cópia de trabalho),
      // limitada a um tamanho de segurança para telemóveis com pouca memória.
      const srcScale = Math.min(1, IE_EXPORT_SRC_MAX / Math.max(st.img.naturalWidth, st.img.naturalHeight));
      let src = st.img;
      if (srcScale < 1) {
        const c = document.createElement('canvas');
        c.width = Math.round(st.img.naturalWidth * srcScale);
        c.height = Math.round(st.img.naturalHeight * srcScale);
        c.getContext('2d').drawImage(st.img, 0, 0, c.width, c.height);
        src = c;
      }
      const rot = ieRotatedCanvas(src, st);
      const crop = ieCropRect(st, rot.width, rot.height);
      const scale = Math.min(1, IE_MAX_OUT / Math.max(crop.w, crop.h));
      const out = document.createElement('canvas');
      out.width = Math.max(1, Math.round(crop.w * scale));
      out.height = Math.max(1, Math.round(crop.h * scale));
      const ctx = out.getContext('2d');
      ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
      ieDrawFiltered(ctx, rot, crop.x, crop.y, crop.w, crop.h, out.width, out.height, st, false);
      out.toBlob(blob => {
        if (_ieState !== st) return;
        setLoading(btn, false);
        if (!blob) { toast('Não foi possível gerar a foto editada.', 'err'); return; }
        const file = new File([blob], 'foto-editada.jpg', { type: 'image/jpeg' });
        const onDone = st.onDone;
        ieTeardown();
        if (onDone) onDone(file);
      }, 'image/jpeg', 0.9);
    } catch (e) {
      setLoading(btn, false);
      toast('Não foi possível gerar a foto editada.', 'err');
    }
  }, 30);
}
