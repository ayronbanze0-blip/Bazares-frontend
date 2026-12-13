/* ============================================================
   SOKOFY — Editor de vídeo partilhado (v2 "Sokofy Studio")
   O backend já não aceita o campo multipart "video" directo em
   POST /bazars/:id/stories ou /bazars/:id/reels — exige um
   `processedVideoJobId` obtido em POST /api/media/video/process
   (corte + capa + ajustes + áudio opcional, processado em FFmpeg
   no servidor) e confirmado via polling em
   GET /api/media/video/process/:jobId até status=DONE. Este
   módulo isola esse fluxo para ser reaproveitado em qualquer
   página (histórias, Reels).

   v2 — o que mudou face ao editor anterior:
   • PRÉ-VISUALIZAÇÃO EM TEMPO REAL de tudo o que vai para o
     servidor: corte, velocidade, rotação, proporção (o quadro
     mostra exactamente o recorte final), filtro/brilho/contraste/
     saturação, texto e autocolantes (tamanho e posição relativos
     ao quadro final, como o backend os recebe) e a MÚSICA (toca em
     sincronia com o vídeo, no troço escolhido, com o volume certo
     e o som original silenciado quando não é para manter).
   • Menos ecrãs, mais clareza: 4 separadores (Vídeo, Filtros,
     Texto, Música), linha do tempo com miniaturas e pegas de corte,
     filtros com miniatura do próprio vídeo, tudo na identidade
     Sokofy (verde da marca, cantos redondos).
   • O envio/processamento (recorte no telemóvel, upload, polling,
     "Tentar novamente") mantém-se exactamente como estava.

   Áudio: em vez de reenviar sempre o ficheiro bruto, um áudio
   novo sobe uma única vez para /media/audio (biblioteca pessoal
   do utilizador) e fica disponível para reutilizar em qualquer
   publicação futura sem novo upload — só envia o `audioId`.
============================================================ */
'use strict';

let _veState = null;
const VE_AUDIO_MAX_TRIM = 60; // segundos — limite pedido: nunca mais do que isto por corte
const VE_MIN_CLIP = 0.5;      // corte mínimo aceite pelo backend

// Presets: só combinam brilho/contraste/saturação — os 3 parâmetros que
// já vão no FormData e o backend já sabe aplicar em FFmpeg — por isso
// funcionam sem qualquer alteração no servidor.
const VE_FILTERS = [
  { id: 'original', label: 'Original', brightness: 0,  contrast: 0,   saturation: 0 },
  { id: 'vivid',    label: 'Vívido',   brightness: 5,  contrast: 15,  saturation: 25 },
  { id: 'bw',       label: 'P&B',      brightness: 0,  contrast: 10,  saturation: -50 },
  { id: 'warm',     label: 'Quente',   brightness: 8,  contrast: 5,   saturation: 15 },
  { id: 'cool',     label: 'Frio',     brightness: 2,  contrast: 8,   saturation: -10 },
  { id: 'fade',     label: 'Suave',    brightness: 12, contrast: -15, saturation: -20 }
];
const VE_STICKERS = ['🔥', '❤️', '😂', '🎉', '👍', '⭐', '💯', '😍', '👏', '✨'];
const VE_TEXT_COLORS = ['#ffffff', '#000000', '#00B4FF', '#F5B800', '#FF3B30', '#0866FF'];
// Fundo atrás do texto (legibilidade em qualquer vídeo) — hex + opacidade são o que o servidor recebe.
const VE_TEXT_BGS = [
  { id: 'none',  label: 'Sem',    hex: null,      op: 0 },
  { id: 'dark',  label: 'Escuro', hex: '#000000', op: 0.6 },
  { id: 'light', label: 'Claro',  hex: '#ffffff', op: 0.88 },
  { id: 'brand', label: 'Marca',  hex: (typeof bzAccentHex === 'function' ? bzAccentHex() : '#0094E0'), op: 0.92 }
];
// Zonas do ecrã que a própria app tapa por cima do vídeo (em % do quadro): [esq, topo, larg, alt, rótulo].
const VE_SAFE_ZONES = {
  reels:   [[0, 0, 100, 9, 'Topo'], [82, 46, 18, 44, 'Botões'], [0, 76, 82, 24, 'Legenda']],
  stories: [[0, 0, 100, 12, 'Topo'], [0, 88, 100, 12, 'Responder']]
};
const VE_DRAFT_KEY = 'bz_ve_drafts';
const VE_SPEEDS = [50, 75, 100, 150, 200];
const VE_ASPECTS = [
  { id: 'original', label: 'Original', ratio: null },
  { id: '9:16', label: '9:16', ratio: 9 / 16 },
  { id: '1:1',  label: '1:1',  ratio: 1 },
  { id: '4:5',  label: '4:5',  ratio: 4 / 5 },
  { id: '16:9', label: '16:9', ratio: 16 / 9 }
];
const VE_TOOLS = [
  { id: 'formato',      label: 'Formato',      ico: 'video',   fb: '▣' },
  { id: 'velocidade',   label: 'Velocidade',   ico: 'clock',   fb: '⏱' },
  { id: 'filtros',      label: 'Filtros',      ico: 'sparkle', fb: '✦' },
  { id: 'ajustes',      label: 'Ajustes',      ico: 'sliders', fb: '☰' },
  { id: 'texto',        label: 'Texto',        ico: 'type',    fb: 'Aa' },
  { id: 'autocolantes', label: 'Autocolantes', ico: 'star',    fb: '★' },
  { id: 'musica',       label: 'Música',       ico: 'music',   fb: '♪' },
  { id: 'capa',         label: 'Capa',         ico: 'image',   fb: '▤' }
];

function veIc(name, size, sw, fallback) {
  return typeof icon === 'function' ? icon(name, size, sw) : (fallback || '');
}
function veEl(id) { return document.getElementById(id); }
function veFmt(t) { return `${(Number(t) || 0).toFixed(1)}s`; }
// Parte já "cheia" da pista de um slider (visual).
function veFill(el) {
  const min = Number(el.min || 0), max = Number(el.max || 100);
  el.style.setProperty('--p', `${((Number(el.value) - min) / ((max - min) || 1)) * 100}%`);
}
function veFillAll() { document.querySelectorAll('#ve-root .bze-range').forEach(veFill); }


// Remove o editor e liberta tudo o que é memória (objectURLs, rAF, áudio).
// Não chama `onCancel` nem mexe num job já em polling no servidor.
function veTeardown() {
  const st = _veState;
  if (st && st.ready) {
    // Edição concluída → apaga o rascunho; interrompida (voltar, sair, app fechada) → guarda-o.
    if (st.completed) veDraftDelete(st.file); else veSaveDraft();
  }
  if (st) {
    if (st.raf) cancelAnimationFrame(st.raf);
    st.raf = 0;
    st.stripAbort = true;
    if (st.ro) { try { st.ro.disconnect(); } catch (e) {} }
    if (st.objUrl) URL.revokeObjectURL(st.objUrl);
    if (st.audioObjUrl) URL.revokeObjectURL(st.audioObjUrl);
  }
  const a = veEl('ve-audio-preview');
  if (a) { try { a.pause(); a.removeAttribute('src'); } catch (e) {} }
  window.removeEventListener('resize', veLayoutFrame);
  veEl('ve-root')?.remove();
  _veState = null;
}

// Ronda 42 — o editor de vídeo cria o seu `#ve-root` directamente em
// `document.body` (fora do `#main` que o router substitui), por isso
// uma navegação SPA a meio de uma edição deixava o modal preso no
// ecrã por cima da página nova, com o objectURL nunca revogado. Isto
// não chama `onCancel` (evita efeitos-secundários de uma navegação
// involuntária) nem mexe num job já em polling no servidor.
document.addEventListener('bz:spa-leave', () => { if (_veState) veTeardown(); });

/**
 * Abre o editor de vídeo para `file` (um File bruto escolhido pelo
 * utilizador) e devolve, via `onDone`, o resultado processado:
 * { jobId, resultUrl, thumbnailUrl, durationSec }.
 *
 * @param {File} file
 * @param {Object} opts
 * @param {'stories'|'reels'} opts.target
 * @param {number} opts.maxSeconds - duração máxima do corte final
 * @param {Function} opts.onDone
 * @param {Function} [opts.onCancel]
 */
function openVideoEditor(file, opts) {
  const { target, maxSeconds, onDone, onCancel } = opts;
  if (_veState) veTeardown();
  const objUrl = URL.createObjectURL(file);
  _veState = {
    file, target, maxSeconds, onDone, onCancel, objUrl,
    duration: 0, start: 0, end: 0, cover: 0, vw: 0, vh: 0,
    // Ajustes visuais — `brightness/contrast/saturation` são os valores
    // FINAIS enviados ao servidor (filtro × intensidade + afinação manual).
    rotation: 0, aspect: 'original', speed: 100,
    filterId: 'original', filterAmt: 100, adjB: 0, adjC: 0, adjS: 0,
    brightness: 0, contrast: 0, saturation: 0,
    // Texto/autocolantes sobrepostos — posição em % (0–100) relativa ao
    // quadro FINAL do vídeo (já com rotação/proporção aplicadas), para o
    // backend recalcular em pixels seja qual for a resolução de saída.
    textOverlays: [], overlaySelId: null,
    // Som: ou mantém o original, ou usa uma música (nunca as duas — é o
    // que o servidor espera; ver correcção do "keepOriginalAudio").
    keepOriginal: true,
    audioMode: null, // 'library' | 'upload'
    audioId: null, audioFile: null, audioObjUrl: null, audioSourceUrl: null,
    audioTitle: '', audioDuration: 0, audioTrimStart: 0, audioTrimEnd: 0, audioVolume: 80,
    libraryAudios: null, libraryLoading: false, audioTab: 'library',
    // UI
    tool: null, panelOpen: true, thumbUrl: null, coverThumb: null, raf: 0, stripAbort: false,
    jobId: null, polling: false, ready: false, completed: false, restored: false, safeOn: false
  };

  let root = veEl('ve-root');
  if (!root) { root = document.createElement('div'); root.id = 've-root'; document.body.appendChild(root); }

  root.innerHTML = `
    <div class="bze" id="ve-bd" role="dialog" aria-modal="true" aria-label="Editar vídeo">
      <header class="bze-top">
        <button type="button" class="bze-circle" onclick="cancelVideoEditor()" aria-label="Voltar">${veIc('chevronLeft', 22, 2.2, '‹')}</button>
        <div class="bze-title"><b>Editar vídeo</b><small id="ve-dur-lbl">A carregar…</small></div>
        <button type="button" class="bze-cta" id="ve-apply-btn" onclick="applyVideoEditor()">Avançar</button>
      </header>

      <section class="bze-stage" id="ve-stage">
        <div class="bze-frame" id="ve-frame">
          <div class="bze-vwrap" id="ve-vwrap"><video id="ve-video" src="${objUrl}" playsinline webkit-playsinline preload="auto" disablepictureinpicture></video></div>
          <div class="bze-ovl" id="ve-overlay-layer"></div>
          <div class="bze-safe" id="ve-safe" hidden></div>
          <button type="button" class="bze-safebtn" id="ve-safe-btn" data-act="safe" aria-pressed="false" aria-label="Mostrar zonas tapadas pela aplicação">Zonas</button>
          <button type="button" class="bze-play" id="ve-preview-play" aria-label="Reproduzir pré-visualização">${veIc('play', 28, 2, '▶')}</button>
          <div class="bze-noprev" id="ve-noprev" hidden>Não conseguimos mostrar a pré-visualização deste formato, mas pode continuar — o vídeo é processado na mesma.</div>
        </div>
      </section>

      <section class="bze-timeline" id="ve-timeline">
        <div class="bze-tl-row">
          <span id="ve-start-lbl">0.0s</span>
          <span class="bze-len" id="ve-len-lbl">0.0s</span>
          <span id="ve-end-lbl">0.0s</span>
        </div>
        <div class="bze-trim" id="ve-trim" aria-label="Cortar o vídeo">
          <div class="bze-strip" id="ve-strip"></div>
          <div class="bze-dim bze-dim-l" id="ve-dim-l"></div>
          <div class="bze-dim bze-dim-r" id="ve-dim-r"></div>
          <div class="bze-sel" id="ve-sel"></div>
          <div class="bze-handle bze-handle-l" id="ve-h-start" data-h="start" role="slider" aria-label="Início do corte"></div>
          <div class="bze-handle bze-handle-r" id="ve-h-end" data-h="end" role="slider" aria-label="Fim do corte"></div>
          <div class="bze-head" id="ve-playhead"></div>
        </div>
      </section>

      <section class="bze-panels" id="ve-panels">
        <div class="bze-panel" id="ve-panel-formato" hidden>
          <div class="bze-group">
            <span class="bze-label">Proporção</span>
            <div class="bze-chips" id="ve-aspect-row"></div>
          </div>
          <div class="bze-group bze-group-row">
            <div class="bze-inline">
              <button type="button" class="bze-roundbtn" data-act="rot" data-v="-90" aria-label="Rodar à esquerda">${veIc('rotateLeft', 20, 2, '⟲')}</button>
              <button type="button" class="bze-roundbtn" data-act="rot" data-v="90" aria-label="Rodar à direita">${veIc('rotateRight', 20, 2, '⟳')}</button>
              <span class="bze-hint" id="ve-rot-lbl">0°</span>
            </div>
          </div>
        <button type="button" class="bze-link" id="ve-draft-reset" data-act="draftreset" hidden>Recomeçar do zero</button>
        </div>

        <div class="bze-panel" id="ve-panel-velocidade" hidden>
          <div class="bze-group">
            <span class="bze-label">Velocidade</span>
            <div class="bze-chips" id="ve-speed-row"></div>
          </div>
          <p class="bze-hint">Mais lento ou mais rápido — a duração final e a música ajustam-se sozinhas.</p>
        </div>

        <div class="bze-panel" id="ve-panel-filtros" hidden>
          <div class="bze-chips bze-filters" id="ve-filter-row"></div>
          <div class="bze-slider" id="ve-amt-wrap">
            <label for="ve-filter-amt">Intensidade</label>
            <input type="range" class="bze-range" id="ve-filter-amt" min="0" max="100" step="1" value="100">
            <output id="ve-filter-amt-lbl">100%</output>
          </div>
        </div>

        <div class="bze-panel" id="ve-panel-ajustes" hidden>
          <div class="bze-slider"><label for="ve-brightness">Brilho</label><input type="range" class="bze-range" id="ve-brightness" min="-50" max="50" step="1" value="0"><output id="ve-brightness-lbl">0</output></div>
          <div class="bze-slider"><label for="ve-contrast">Contraste</label><input type="range" class="bze-range" id="ve-contrast" min="-50" max="50" step="1" value="0"><output id="ve-contrast-lbl">0</output></div>
          <div class="bze-slider"><label for="ve-saturation">Cor</label><input type="range" class="bze-range" id="ve-saturation" min="-50" max="50" step="1" value="0"><output id="ve-saturation-lbl">0</output></div>
          <button type="button" class="bze-link" data-act="adjreset">Repor ajustes</button>
        </div>

        <div class="bze-panel" id="ve-panel-texto" hidden>
          <div class="bze-group bze-group-row">
            <button type="button" class="bze-add" data-act="addtext">${veIc('plus', 16, 2.4, '+')} Novo texto</button>
          </div>
          <div id="ve-ovhost-texto"><div class="bze-ovctl" id="ve-ov-ctl"></div></div>
        </div>

        <div class="bze-panel" id="ve-panel-autocolantes" hidden>
          <div class="bze-stickers" id="ve-sticker-picker"></div>
          <div id="ve-ovhost-autocolantes"></div>
        </div>

        <div class="bze-panel" id="ve-panel-capa" hidden>
          <div class="bze-group bze-group-row">
            <button type="button" class="bze-cover" data-act="cover" aria-label="Usar este fotograma como capa">
              <span class="bze-cover-img" id="ve-cover-img"></span>
              <span class="bze-cover-txt"><b>Capa</b><small id="ve-cover-lbl">Usar este fotograma</small></span>
            </button>
          </div>
          <p class="bze-hint">Leva o vídeo até ao momento que quiser e toque em Capa.</p>
        </div>

        <div class="bze-panel" id="ve-panel-musica" hidden>
          <div class="bze-switchrow">
            <span><b>Som original</b><small id="ve-keep-sub">O som do vídeo mantém-se</small></span>
            <button type="button" class="bze-switch on" id="ve-keep-audio" role="switch" aria-checked="true" aria-label="Manter o som original" data-act="keep"><i></i></button>
          </div>
          <div id="ve-audio-pick">
            <div class="bze-seg">
              <button type="button" class="on" id="ve-tab-lib" data-act="audiotab" data-v="library">Minha biblioteca</button>
              <button type="button" id="ve-tab-new" data-act="audiotab" data-v="upload">Novo áudio</button>
            </div>
            <div id="ve-audio-lib-wrap"><div class="bze-list" id="ve-audio-lib-list"></div></div>
            <div id="ve-audio-upload-wrap" hidden>
              <button type="button" class="bze-drop" id="ve-audio-drop" data-act="audiopick">
                ${veIc('music', 22, 1.8, '♪')}
                <b id="ve-audio-name">Escolher um áudio do telemóvel</b>
                <small>MP3, M4A, WAV ou AAC</small>
              </button>
              <input type="file" id="ve-audio-input" accept="audio/mpeg,audio/wav,audio/m4a,audio/aac,.mp3,.m4a,.wav,.aac" hidden>
            </div>
          </div>
          <div class="bze-audiocard" id="ve-audio-panel" hidden>
            <div class="bze-audiohead">
              <span class="bze-audioico">${veIc('music', 18, 2, '♪')}</span>
              <span class="bze-audiometa"><b id="ve-audio-fname"></b><small id="ve-audio-dur"></small></span>
              <button type="button" class="bze-roundbtn sm" data-act="audioclear" aria-label="Remover a música">${veIc('close', 16, 2.2, '✕')}</button>
            </div>
            <div class="bze-slider"><label for="ve-audio-start">Início</label><input type="range" class="bze-range" id="ve-audio-start" min="0" max="0" step="0.1" value="0"><output id="ve-audio-start-lbl">0.0s</output></div>
            <div class="bze-slider"><label for="ve-audio-volume">Volume</label><input type="range" class="bze-range" id="ve-audio-volume" min="0" max="100" step="5" value="80"><output id="ve-audio-volume-lbl">80%</output></div>
            <p class="bze-hint" id="ve-audio-note"></p>
          </div>
          <audio id="ve-audio-preview" preload="auto" hidden></audio>
        </div>
      </section>

      <div class="bze-progress" id="ve-progress-wrap" style="display:none">
        <div class="bze-prog-bar"><div class="bze-prog-fill" id="ve-progress-fill"></div></div>
        <p id="ve-progress-txt" class="bze-prog-txt">A processar…</p>
        <p class="bze-prog-sub">Isto pode demorar um pouco dependendo da sua ligação — não feches esta página.</p>
      </div>

      <nav class="bze-tabs" id="ve-toolbar" role="tablist">
        ${VE_TOOLS.map(t => `
          <button type="button" class="bze-tab" role="tab" data-act="tool" data-v="${t.id}">
            <span class="bze-tab-ico">${veIc(t.ico, 20, 1.9, t.fb)}</span><span>${t.label}</span>
          </button>`).join('')}
      </nav>
    </div>`;

  veBindEditor();
  veRenderChips();
  veRenderStickers();
  veSwitchTool('filtros');
  veApplyLook();
  veRenderOverlayControls();
  veRenderAudioPanel();
  veLoadAudioLibrary();
}

/* ───────────────────────── Ligações de eventos ───────────────────────── */

function veBindEditor() {
  const root = veEl('ve-root');
  const video = veEl('ve-video');
  const st = _veState;

  // Um só ouvinte de cliques para tudo o que tem data-act.
  root.addEventListener('click', veOnClick);
  root.addEventListener('input', (e) => { if (e.target.classList?.contains('bze-range')) veFill(e.target); });

  video.addEventListener('loadedmetadata', () => {
    if (!_veState) return;
    const dur = video.duration || 0;
    st.duration = dur;
    st.vw = video.videoWidth || 0;
    st.vh = video.videoHeight || 0;
    st.start = 0;
    st.end = Math.min(dur, st.maxSeconds);
    st.cover = 0;
    veEl('ve-dur-lbl').textContent = `Total ${veFmt(dur)}`;
    veRestoreDraft();
    st.ready = true;
    veLayoutFrame();
    veRenderTrim();
    veRefreshAudioWindow();
    setTimeout(() => veBuildFilmstrip(), 350); // depois do primeiro desenho, para não competir com a descodificação do vídeo principal
  });
  video.addEventListener('loadeddata', () => { if (_veState) { veCaptureThumbs(); veLayoutFrame(); } });
  video.addEventListener('error', () => { veEl('ve-noprev')?.removeAttribute('hidden'); });

  video.addEventListener('play', () => {
    const btn = veEl('ve-preview-play');
    if (btn) { btn.innerHTML = veIc('pause', 28, 2, '❚❚'); }
    veEl('ve-frame')?.classList.add('is-playing');
    veApplyMute();
    video.playbackRate = st.speed / 100;
    veSyncAudio(true);
    if (!st.raf) st.raf = requestAnimationFrame(veTick);
  });
  video.addEventListener('pause', () => {
    const btn = veEl('ve-preview-play');
    if (btn) { btn.innerHTML = veIc('play', 28, 2, '▶'); }
    veEl('ve-frame')?.classList.remove('is-playing');
    veEl('ve-audio-preview')?.pause();
    veRenderPlayhead();
  });
  video.addEventListener('seeked', () => {
    veRenderPlayhead();
    if (st.coverPending) { st.coverPending = false; veCaptureThumbs(true); }
  });

  // Tocar no quadro (fora de um texto) alterna reprodução.
  veEl('ve-frame').addEventListener('pointerdown', (e) => {
    if (e.target.closest('.bze-ov')) return;
    if (st.overlaySelId) { st.overlaySelId = null; veRefreshOverlaySelection(); }
  });
  veEl('ve-frame').addEventListener('click', (e) => {
    if (e.target.closest('.bze-ov') || e.target.closest('.bze-noprev')) return;
    veTogglePlay();
  });

  // Corte: pegas + toque na pista para saltar para um ponto.
  const trim = veEl('ve-trim');
  trim.addEventListener('pointerdown', veTrimDown);

  // Afinar / intensidade
  veEl('ve-filter-amt').addEventListener('input', (e) => {
    st.filterAmt = Number(e.target.value);
    veEl('ve-filter-amt-lbl').textContent = `${st.filterAmt}%`;
    veApplyLook();
  });
  [['ve-brightness', 'adjB'], ['ve-contrast', 'adjC'], ['ve-saturation', 'adjS']].forEach(([id, key]) => {
    veEl(id).addEventListener('input', (e) => { st[key] = Number(e.target.value); veApplyLook(); });
  });

  // Música
  veEl('ve-audio-input').addEventListener('change', (e) => {
    const f = e.target.files?.[0];
    if (!f) return;
    veChooseAudio({ mode: 'upload', file: f });
  });
  veEl('ve-audio-start').addEventListener('input', (e) => {
    st.audioTrimStart = Number(e.target.value);
    veRefreshAudioWindow();
    veSyncAudio(true);
  });
  veEl('ve-audio-volume').addEventListener('input', (e) => {
    st.audioVolume = Number(e.target.value);
    veEl('ve-audio-volume-lbl').textContent = `${st.audioVolume}%`;
    const a = veEl('ve-audio-preview');
    if (a) a.volume = st.audioVolume / 100;
  });

  // O quadro ocupa sempre o máximo do espaço livre, mesmo quando o painel
  // abre/fecha ou o telemóvel roda.
  if (typeof ResizeObserver !== 'undefined') {
    st.ro = new ResizeObserver(() => veLayoutFrame());
    st.ro.observe(veEl('ve-stage'));
  }
  window.addEventListener('resize', veLayoutFrame);
}

function veOnClick(e) {
  const st = _veState;
  if (!st) return;
  const b = e.target.closest('[data-act]');
  if (!b) return;
  const act = b.dataset.act, v = b.dataset.v;
  switch (act) {
    case 'tool': veSwitchTool(v); break;
    case 'speed': veSetSpeed(Number(v)); break;
    case 'aspect': veSetAspect(v); break;
    case 'rot': veRotate(Number(v)); break;
    case 'cover': veSetCover(); break;
    case 'filter': veSetFilter(v); break;
    case 'adjreset':
      st.adjB = st.adjC = st.adjS = 0;
      veApplyLook();
      break;
    case 'addtext': veAddText(); break;
    case 'sticker': veAddOverlay({ type: 'sticker', text: v, color: '#ffffff', fontSize: 34 }); break;
    case 'ovcolor': veSetOverlayColor(v); break;
    case 'ovedit': veEditOverlayText(st.overlaySelId); break;
    case 'ovdel': veRemoveOverlay(st.overlaySelId); break;
    case 'keep': veToggleKeepOriginal(); break;
    case 'audiotab': veSwitchAudioTab(v); break;
    case 'audiopick': veEl('ve-audio-input')?.click(); break;
    case 'audiolib': {
      const item = st.libraryAudios?.[Number(v)];
      if (item) veChooseAudio({ mode: 'library', item });
      break;
    }
    case 'audioclear': veClearAudio(); break;
    case 'audioplay': veTogglePlay(); break;
    case 'ovbg': veSetOverlayBg(v); break;
    case 'ovoutline': veToggleOverlayOutline(); break;
    case 'safe': veToggleSafe(); break;
    case 'draftreset': veResetAll(); break;
  }
}

/* ───────────────────── Separadores / painéis ───────────────────── */

function veSwitchTool(tool) {
  const st = _veState;
  if (!st) return;
  // Tocar outra vez no separador activo recolhe o painel — o vídeo ganha
  // o ecrã todo para ver o resultado sem nada por cima.
  if (tool === st.tool) st.panelOpen = !st.panelOpen;
  else st.panelOpen = true;
  st.tool = tool;
  veEl('ve-panels').classList.toggle('is-closed', !st.panelOpen);
  document.querySelectorAll('#ve-toolbar .bze-tab').forEach(b => {
    const on = b.dataset.v === tool;
    b.classList.toggle('active', on);
    b.setAttribute('aria-selected', on ? 'true' : 'false');
  });
  VE_TOOLS.forEach(t => {
    const p = veEl(`ve-panel-${t.id}`);
    if (p) p.hidden = t.id !== tool;
  });
  // Os controlos do elemento seleccionado (cor/tamanho/apagar) servem
  // Texto e Autocolantes — passam para o painel activo.
  const host = veEl(`ve-ovhost-${tool}`), ctl = veEl('ve-ov-ctl');
  if (host && ctl && ctl.parentNode !== host) host.appendChild(ctl);
  const bar = veEl('ve-toolbar'), act = bar?.querySelector('.bze-tab.active');
  if (bar && act) bar.scrollTo({ left: act.offsetLeft - (bar.clientWidth - act.offsetWidth) / 2, behavior: 'smooth' });
}

function veRenderChips() {
  const st = _veState;
  veEl('ve-speed-row').innerHTML = VE_SPEEDS.map(s =>
    `<button type="button" class="bze-chip${st.speed === s ? ' on' : ''}" data-act="speed" data-v="${s}">${(s / 100).toString().replace(/0$/, '')}×</button>`).join('');
  veEl('ve-aspect-row').innerHTML = VE_ASPECTS.map(a =>
    `<button type="button" class="bze-chip${st.aspect === a.id ? ' on' : ''}" data-act="aspect" data-v="${a.id}">${a.label}</button>`).join('');
  veEl('ve-filter-row').innerHTML = VE_FILTERS.map(f => {
    const css = veFilterCss(f.brightness, f.contrast, f.saturation);
    return `<button type="button" class="bze-fchip${st.filterId === f.id ? ' on' : ''}" data-act="filter" data-v="${f.id}">
      <span class="bze-fthumb" style="filter:${css}"></span><span>${esc(f.label)}</span></button>`;
  }).join('');
}

function veSetSpeed(s) {
  const st = _veState;
  st.speed = s;
  const video = veEl('ve-video');
  video.playbackRate = s / 100;
  veRenderChips();
  veRenderTrim();
  veRefreshAudioWindow();
  if (!video.paused) veSyncAudio(true);
  veDirty();
}

function veSetAspect(id) {
  _veState.aspect = id;
  veRenderChips();
  veLayoutFrame();
  veDirty();
}

function veRotate(delta) {
  const st = _veState;
  st.rotation = ((st.rotation + delta) % 360 + 360) % 360;
  veEl('ve-rot-lbl').textContent = `${st.rotation}°`;
  veLayoutFrame();
  veDirty();
}

function veSetCover() {
  const st = _veState, video = veEl('ve-video');
  let t = video.currentTime;
  t = Math.max(st.start, Math.min(st.end, t));
  st.cover = t;
  veCaptureThumbs(true);
  veEl('ve-cover-lbl').textContent = `Capa em ${veFmt(t)}`;
  toast('Capa escolhida.', 'ok', 1400);
  veDirty();
}

/* ───────────────────────── Filtros / aspecto ───────────────────────── */

function veFilterCss(b, c, s) {
  return `brightness(${1 + b / 100}) contrast(${1 + c / 100}) saturate(${1 + s / 100})`;
}

function veSetFilter(id) {
  const st = _veState;
  st.filterId = id;
  st.filterAmt = 100;
  st.adjB = st.adjC = st.adjS = 0;
  veEl('ve-filter-amt').value = 100;
  veEl('ve-filter-amt-lbl').textContent = '100%';
  veRenderChips();
  veApplyLook();
}

// Junta filtro × intensidade + afinação manual → valores finais (-50…50),
// os mesmos que o backend recebe, e aplica-os já no vídeo e nos números.
function veApplyLook() {
  const st = _veState;
  if (!st) return;
  const f = VE_FILTERS.find(x => x.id === st.filterId) || VE_FILTERS[0];
  const k = st.filterAmt / 100;
  const cl = (v) => Math.max(-50, Math.min(50, Math.round(v)));
  st.brightness = cl(f.brightness * k + st.adjB);
  st.contrast = cl(f.contrast * k + st.adjC);
  st.saturation = cl(f.saturation * k + st.adjS);
  // Sliders de afinação reflectem só o ajuste manual; mostram o valor final.
  const lbl = (id, v) => { const el = veEl(id); if (el) el.textContent = v > 0 ? `+${v}` : `${v}`; };
  veEl('ve-brightness').value = st.adjB; lbl('ve-brightness-lbl', st.adjB);
  veEl('ve-contrast').value = st.adjC;   lbl('ve-contrast-lbl', st.adjC);
  veEl('ve-saturation').value = st.adjS; lbl('ve-saturation-lbl', st.adjS);
  veEl('ve-amt-wrap').classList.toggle('is-off', st.filterId === 'original');
  // O filtro vai no contentor do vídeo (não no <video>): em vários
  // WebViews Android o filtro directo no <video> parado só repinta
  // quando chega um fotograma novo — daí as alterações só aparecerem
  // depois de editar. Num contentor, repinta logo a cada movimento.
  const wrap = veEl('ve-vwrap');
  const css = veFilterCss(st.brightness, st.contrast, st.saturation);
  if (wrap) { wrap.style.webkitFilter = css; wrap.style.filter = css; }
  const video = veEl('ve-video');
  if (video) { video.style.filter = ''; }
  veFillAll();
  veDirty();
}

function veOutputAspect() {
  const st = _veState;
  const rot90 = st.rotation % 180 !== 0;
  const vw = st.vw || 9, vh = st.vh || 16;
  const rw = rot90 ? vh : vw, rh = rot90 ? vw : vh;
  const a = VE_ASPECTS.find(x => x.id === st.aspect);
  return (a && a.ratio) || (rw / rh);
}

// Dimensiona o quadro (proporção FINAL do vídeo exportado) dentro do
// espaço livre e posiciona o vídeo dentro dele como "cover" já rodado —
// o que se vê é exactamente o recorte que o servidor vai fazer. Os
// textos usam este mesmo quadro como referência (percentagens).
function veLayoutFrame() {
  const st = _veState;
  const stage = veEl('ve-stage'), frame = veEl('ve-frame'), video = veEl('ve-video');
  if (!st || !stage || !frame || !video) return;
  const sw = stage.clientWidth - 24, sh = stage.clientHeight - 12;
  if (sw <= 0 || sh <= 0) return;
  const ar = veOutputAspect();
  let fw = sw, fh = fw / ar;
  if (fh > sh) { fh = sh; fw = fh * ar; }
  fw = Math.max(40, Math.floor(fw)); fh = Math.max(40, Math.floor(fh));
  frame.style.width = `${fw}px`;
  frame.style.height = `${fh}px`;
  st.frameW = fw; st.frameH = fh;
  if (st.vw && st.vh) {
    const rot90 = st.rotation % 180 !== 0;
    const rw = rot90 ? st.vh : st.vw, rh = rot90 ? st.vw : st.vh;
    const s = Math.max(fw / rw, fh / rh);
    video.style.width = `${st.vw * s}px`;
    video.style.height = `${st.vh * s}px`;
  }
  video.style.transform = `translate(-50%,-50%) rotate(${st.rotation}deg)`;
  veRenderOverlays();
}

/* ───────────────────────── Corte (linha do tempo) ───────────────────────── */

function veRenderTrim() {
  const st = _veState;
  if (!st || !st.duration) return;
  veDirty();
  const D = st.duration;
  const l = (st.start / D) * 100, r = (st.end / D) * 100;
  veEl('ve-sel').style.cssText = `left:${l}%;width:${r - l}%`;
  veEl('ve-dim-l').style.width = `${l}%`;
  veEl('ve-dim-r').style.width = `${100 - r}%`;
  veEl('ve-h-start').style.left = `${l}%`;
  veEl('ve-h-end').style.left = `${r}%`;
  veEl('ve-start-lbl').textContent = veFmt(st.start);
  veEl('ve-end-lbl').textContent = veFmt(st.end);
  const out = (st.end - st.start) / (st.speed / 100);
  const atMax = st.end - st.start >= st.maxSeconds - 0.05 && st.duration > st.maxSeconds;
  const len = veEl('ve-len-lbl');
  len.textContent = `${veFmt(out)}${st.speed !== 100 ? ` · ${(st.speed / 100).toString().replace(/0$/, '')}×` : ''}${atMax ? ' · máx.' : ''}`;
  len.classList.toggle('is-max', atMax);
  veRenderPlayhead();
}

function veRenderPlayhead() {
  const st = _veState, video = veEl('ve-video');
  if (!st || !st.duration || !video) return;
  const t = Math.max(st.start, Math.min(st.end, video.currentTime));
  const ph = veEl('ve-playhead');
  if (ph) ph.style.left = `${(t / st.duration) * 100}%`;
  const out = (st.end - st.start) / (st.speed / 100);
  const cur = Math.max(0, (t - st.start) / (st.speed / 100));
  const lbl = veEl('ve-dur-lbl');
  if (lbl) lbl.textContent = `${veFmt(cur)} / ${veFmt(out)}`;
}

function veTrimTimeFromX(clientX) {
  const rect = veEl('ve-trim').getBoundingClientRect();
  const p = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
  return p * _veState.duration;
}

function veSetTrim(which, t) {
  const st = _veState;
  const D = st.duration;
  if (!D) return;
  const minClip = Math.min(VE_MIN_CLIP, D);
  let s = st.start, e = st.end;
  if (which === 'start') {
    s = Math.max(0, Math.min(t, e - minClip));
    // Mantém a janela dentro do limite, empurrando o outro lado.
    if (e - s > st.maxSeconds) e = s + st.maxSeconds;
  } else {
    e = Math.min(D, Math.max(t, s + minClip));
    if (e - s > st.maxSeconds) s = e - st.maxSeconds;
  }
  st.start = Math.max(0, s);
  st.end = Math.min(D, e);
  if (st.cover < st.start || st.cover > st.end) {
    st.cover = st.start;
    veEl('ve-cover-lbl').textContent = 'Usar este fotograma';
    st.coverPending = true; // a miniatura é tirada quando o vídeo chegar ao novo fotograma
  }
  const video = veEl('ve-video');
  video.currentTime = which === 'start' ? st.start : Math.max(st.start, st.end - 0.05);
  veRenderTrim();
  veRefreshAudioWindow();
}

function veTrimDown(e) {
  const st = _veState;
  if (!st || !st.duration || st.polling) return;
  const video = veEl('ve-video');
  const handle = e.target.closest('.bze-handle');
  const trim = veEl('ve-trim');
  if (video && !video.paused) video.pause(); // arrastar o corte a meio da reprodução dava um resultado confuso
  e.preventDefault();
  try { trim.setPointerCapture(e.pointerId); } catch (_) {}
  const which = handle ? handle.dataset.h : null;
  // Tocar na pista (fora das pegas) só salta o cursor para esse ponto.
  const seekTo = (x) => {
    const t = Math.max(st.start, Math.min(st.end, veTrimTimeFromX(x)));
    video.currentTime = t;
    veRenderPlayhead();
  };
  if (!which) seekTo(e.clientX);
  const move = (ev) => {
    if (!_veState) return;
    if (which) veSetTrim(which, veTrimTimeFromX(ev.clientX));
    else seekTo(ev.clientX);
  };
  const up = () => {
    trim.removeEventListener('pointermove', move);
    trim.removeEventListener('pointerup', up);
    trim.removeEventListener('pointercancel', up);
  };
  trim.addEventListener('pointermove', move);
  trim.addEventListener('pointerup', up);
  trim.addEventListener('pointercancel', up);
}

// Miniaturas ao longo da linha do tempo — só estética; se o vídeo não
// puder ser lido num segundo elemento, a pista fica com o fundo neutro.
async function veBuildFilmstrip() {
  const st = _veState;
  const strip = veEl('ve-strip');
  if (!st || !strip || !st.duration || st.stripBuilt) return;
  st.stripBuilt = true;
  const N = Math.max(6, Math.min(14, Math.round(strip.clientWidth / 38) || 8));
  strip.innerHTML = Array.from({ length: N }, () => '<i></i>').join('');
  const cells = strip.children;
  const v = document.createElement('video');
  v.muted = true; v.playsInline = true; v.preload = 'auto'; v.src = st.objUrl;
  const cvs = document.createElement('canvas');
  const ch = 64, cw = 48;
  cvs.width = cw; cvs.height = ch;
  const ctx = cvs.getContext('2d');
  const waitSeek = (t) => new Promise((resolve) => {
    let done = false;
    const fin = (ok) => { if (done) return; done = true; v.removeEventListener('seeked', onS); clearTimeout(to); resolve(ok); };
    const onS = () => fin(true);
    const to = setTimeout(() => fin(false), 1800);
    v.addEventListener('seeked', onS);
    try { v.currentTime = t; } catch (_) { fin(false); }
  });
  try {
    await new Promise((res) => { v.addEventListener('loadeddata', res, { once: true }); v.addEventListener('error', res, { once: true }); setTimeout(res, 2500); });
    if (!v.videoWidth) throw new Error('sem-quadro');
    for (let i = 0; i < N; i++) {
      if (st.stripAbort || _veState !== st) break;
      const ok = await waitSeek(((i + 0.5) / N) * st.duration);
      if (!ok) break;
      const sc = Math.max(cw / v.videoWidth, ch / v.videoHeight);
      const dw = v.videoWidth * sc, dh = v.videoHeight * sc;
      ctx.drawImage(v, (cw - dw) / 2, (ch - dh) / 2, dw, dh);
      cells[i].style.backgroundImage = `url(${cvs.toDataURL('image/jpeg', 0.55)})`;
    }
  } catch (_) { /* a pista fica neutra */ }
  try { v.removeAttribute('src'); v.load(); } catch (_) {}
}

// Miniatura do fotograma actual (usada nos filtros e na capa).
function veCaptureThumbs(coverOnly) {
  const st = _veState, video = veEl('ve-video');
  if (!st || !video || !video.videoWidth) return;
  try {
    const size = 96;
    const c = document.createElement('canvas');
    c.width = size; c.height = size;
    const ctx = c.getContext('2d');
    const sc = Math.max(size / video.videoWidth, size / video.videoHeight);
    const dw = video.videoWidth * sc, dh = video.videoHeight * sc;
    ctx.drawImage(video, (size - dw) / 2, (size - dh) / 2, dw, dh);
    const url = c.toDataURL('image/jpeg', 0.7);
    st.coverThumb = url;
    veEl('ve-cover-img').style.backgroundImage = `url(${url})`;
    if (!coverOnly || !st.thumbUrl) {
      st.thumbUrl = url;
      veEl('ve-filter-row')?.style.setProperty('--vethumb', `url(${url})`);
    }
  } catch (_) { /* vídeo protegido/sem quadro — sem miniaturas */ }
}

/* ───────────────────────── Reprodução ───────────────────────── */

function veTogglePlay() {
  const st = _veState, video = veEl('ve-video');
  if (!st || !video || st.polling) return;
  if (video.paused) {
    if (video.currentTime < st.start || video.currentTime >= st.end - 0.05) video.currentTime = st.start;
    video.play().catch(() => {});
  } else {
    video.pause();
  }
}
// Compatibilidade com o nome antigo.
function toggleVePreviewPlay() { veTogglePlay(); }

// O que se ouve na pré-visualização é o que vai no vídeo final: com
// música escolhida (ou "som original" desligado) o vídeo fica mudo.
function veApplyMute() {
  const st = _veState, video = veEl('ve-video');
  if (!st || !video) return;
  video.muted = !!st.audioMode || !st.keepOriginal;
}

// Mantém a música em sincronia com o vídeo: posição = início da música +
// tempo de SAÍDA decorrido (já com a velocidade), e silêncio quando o
// troço da música acaba — tal como o servidor a vai misturar.
function veSyncAudio(restart) {
  const st = _veState, video = veEl('ve-video'), a = veEl('ve-audio-preview');
  if (!st || !video || !a || !st.audioMode || !st.audioSourceUrl) return;
  if (video.paused) { a.pause(); return; }
  const outT = Math.max(0, (video.currentTime - st.start) / (st.speed / 100));
  const pos = st.audioTrimStart + outT;
  a.volume = st.audioVolume / 100;
  if (pos >= st.audioTrimEnd - 0.05 || pos >= (a.duration || st.audioDuration || Infinity)) { if (!a.paused) a.pause(); return; }
  if (restart || Math.abs(a.currentTime - pos) > 0.4) { try { a.currentTime = pos; } catch (_) {} }
  if (a.paused) a.play().catch(() => {});
}

function veTick() {
  const st = _veState, video = veEl('ve-video');
  if (!st || !video || !veEl('ve-root')) return;
  st.raf = 0;
  if (video.paused) return;
  if (video.currentTime >= st.end - 0.04 || video.ended) {
    video.currentTime = st.start; // em ciclo dentro do troço escolhido — o mesmo que sai exportado
    veSyncAudio(true);
  } else if (st.audioMode) {
    st.tickN = ((st.tickN || 0) + 1) % 20;
    if (st.tickN === 0) veSyncAudio(false);
  }
  veRenderPlayhead();
  st.raf = requestAnimationFrame(veTick);
}

/* ───────────────────── Texto e autocolantes sobrepostos ───────────────────── */

function veRenderStickers() {
  veEl('ve-sticker-picker').innerHTML = VE_STICKERS.map(s =>
    `<button type="button" class="bze-sticker" data-act="sticker" data-v="${s}" aria-label="Autocolante ${s}">${s}</button>`).join('');
}

async function veAddText() {
  const text = await promptDialog('', { title: 'Novo texto', placeholder: 'Escreva aqui…' });
  if (text === null || !String(text).trim()) return;
  veAddOverlay({ type: 'text', text: String(text).trim().slice(0, 80), color: '#ffffff', fontSize: 22 });
}

function veAddOverlay(partial) {
  const st = _veState;
  if (!st) return;
  if (st.textOverlays.length >= 12) { toast('Máximo de 12 elementos por vídeo.', 'warn'); return; }
  const id = 'ov' + Date.now() + Math.floor(Math.random() * 1000);
  // Cada novo elemento nasce um pouco abaixo do anterior para não ficar tudo empilhado.
  const y = Math.min(80, 40 + st.textOverlays.length * 9);
  st.textOverlays.push({ id, x: 50, y, align: 'center', ...partial });
  st.overlaySelId = id;
  veRenderOverlays();
}

// Tamanho em píxeis do texto no preview = percentagem enviada ao servidor
// (fontSize/360 da largura) aplicada à largura REAL do quadro — por isso o
// texto tem no preview a mesma proporção que terá no vídeo final.
function veOverlayPx(ov) {
  const w = _veState.frameW || 360;
  return Math.max(8, (ov.fontSize / 360) * w);
}

// Estilo inline de um elemento sobreposto (tamanho, cor, fundo e contorno).
function veOverlayStyle(ov) {
  const bg = VE_TEXT_BGS.find(b => b.id === (ov.bg || 'none'));
  let css = `left:${ov.x}%;top:${ov.y}%;color:${ov.color};font-size:${veOverlayPx(ov).toFixed(1)}px;`;
  if (ov.type === 'text' && bg && bg.hex) {
    const r = parseInt(bg.hex.slice(1, 3), 16), g = parseInt(bg.hex.slice(3, 5), 16), b = parseInt(bg.hex.slice(5, 7), 16);
    css += `background:rgba(${r},${g},${b},${bg.op});padding:.28em .55em;border-radius:.32em;text-shadow:none;`;
  }
  if (ov.type === 'text' && ov.outline) {
    css += '-webkit-text-stroke:.07em #000;paint-order:stroke fill;';
  }
  return css;
}

function veRenderOverlays() {
  const st = _veState;
  const layer = veEl('ve-overlay-layer');
  if (!layer || !st) return;
  layer.innerHTML = st.textOverlays.map(ov => `
    <div class="bze-ov${st.overlaySelId === ov.id ? ' sel' : ''}" data-ov-id="${ov.id}"
      style="${veOverlayStyle(ov)}">${ov.type === 'text' ? esc(ov.text) : ov.text}</div>`).join('');
  layer.querySelectorAll('.bze-ov').forEach(el => el.addEventListener('pointerdown', (e) => veOverlayDown(e, el.dataset.ovId)));
  veRenderOverlayControls();
  veDirty();
}

function veRefreshOverlaySelection() {
  const st = _veState;
  document.querySelectorAll('#ve-overlay-layer .bze-ov').forEach(el => el.classList.toggle('sel', el.dataset.ovId === st.overlaySelId));
  veRenderOverlayControls();
}

function veRenderOverlayControls() {
  const st = _veState;
  const box = veEl('ve-ov-ctl');
  if (!st || !box) return;
  const ov = st.textOverlays.find(o => o.id === st.overlaySelId);
  if (!ov) {
    box.innerHTML = `<p class="bze-hint">${st.textOverlays.length ? 'Toque num elemento do vídeo para o editar. Arraste para o mover.' : 'Adiciona um texto ou um autocolante — fica já no vídeo e pode arrastá-lo para onde quiser.'}</p>`;
    return;
  }
  box.innerHTML = `
    ${veOverlayInUnsafe(ov) ? `<p class="bze-warn">Aqui a aplicação tapa o vídeo com ${veOverlayInUnsafe(ov)}. Suba ou desça o texto.</p>` : ''}
    ${ov.type === 'text' ? `<div class="bze-colors">${VE_TEXT_COLORS.map(c => `<button type="button" class="bze-color${ov.color === c ? ' on' : ''}" style="background:${c}" data-act="ovcolor" data-v="${c}" aria-label="Cor ${c}"></button>`).join('')}</div>` : ''}
    ${ov.type === 'text' ? `<div class="bze-chips bze-chips-sm">
      ${VE_TEXT_BGS.map(b => `<button type="button" class="bze-chip${(ov.bg || 'none') === b.id ? ' on' : ''}" data-act="ovbg" data-v="${b.id}">${b.id === 'none' ? 'Sem fundo' : 'Fundo ' + b.label.toLowerCase()}</button>`).join('')}
      <button type="button" class="bze-chip${ov.outline ? ' on' : ''}" data-act="ovoutline">Contorno</button>
    </div>` : ''}
    <div class="bze-slider"><label for="ve-ov-size">Tamanho</label><input type="range" class="bze-range" id="ve-ov-size" min="10" max="80" step="1" value="${ov.fontSize}"><output>${Math.round(ov.fontSize)}</output></div>
    <div class="bze-inline">
      ${ov.type === 'text' ? `<button type="button" class="bze-pillbtn" data-act="ovedit">${veIc('pencil', 15, 2, '✎')} Editar texto</button>` : ''}
      <button type="button" class="bze-pillbtn danger" data-act="ovdel">${veIc('trash', 15, 2, '✕')} Apagar</button>
    </div>`;
  const size = veEl('ve-ov-size');
  veFill(size);
  size.addEventListener('input', (e) => {
    ov.fontSize = Number(e.target.value);
    e.target.nextElementSibling.textContent = Math.round(ov.fontSize);
    veFill(e.target);
    const el = document.querySelector(`#ve-overlay-layer [data-ov-id="${ov.id}"]`);
    if (el) el.style.fontSize = `${veOverlayPx(ov).toFixed(1)}px`;
    veDirty();
  });
}

function veSelectedOverlay() { return _veState?.textOverlays.find(o => o.id === _veState.overlaySelId); }
function veRestyleOverlayEl(ov) {
  const el = document.querySelector(`#ve-overlay-layer [data-ov-id="${ov.id}"]`);
  if (el) el.style.cssText = veOverlayStyle(ov);
  veRenderOverlayControls();
  veDirty();
}
function veSetOverlayBg(id) {
  const ov = veSelectedOverlay();
  if (!ov) return;
  ov.bg = id;
  // texto branco sobre fundo claro não se lê: troca para preto automaticamente
  if (id === 'light' && ov.color.toLowerCase() === '#ffffff') ov.color = '#000000';
  veRestyleOverlayEl(ov);
}
function veToggleOverlayOutline() {
  const ov = veSelectedOverlay();
  if (!ov) return;
  ov.outline = !ov.outline;
  veRestyleOverlayEl(ov);
}

// Zona tapada pela app onde o CENTRO do elemento cai (ou '' se estiver livre).
function veOverlayInUnsafe(ov) {
  const st = _veState;
  const zones = VE_SAFE_ZONES[st?.target] || [];
  const hit = zones.find(z => ov.x >= z[0] && ov.x <= z[0] + z[2] && ov.y >= z[1] && ov.y <= z[1] + z[3]);
  if (!hit) return '';
  return hit[4] === 'Botões' ? 'os botões' : hit[4] === 'Legenda' ? 'a legenda' : hit[4] === 'Responder' ? 'a caixa de resposta' : 'a barra do topo';
}
function veToggleSafe() {
  const st = _veState;
  st.safeOn = !st.safeOn;
  const box = veEl('ve-safe');
  const zones = VE_SAFE_ZONES[st.target] || [];
  box.innerHTML = zones.map(z => `<i style="left:${z[0]}%;top:${z[1]}%;width:${z[2]}%;height:${z[3]}%"><b>${z[4]}</b></i>`).join('');
  box.hidden = !st.safeOn;
  const btn = veEl('ve-safe-btn');
  btn.classList.toggle('on', st.safeOn);
  btn.setAttribute('aria-pressed', st.safeOn ? 'true' : 'false');
  if (st.safeOn && st.aspect !== '9:16') toast('Dica: escolhe o formato 9:16 para as zonas ficarem certas.', 'info', 2600);
}

function veSetOverlayColor(color) {
  const ov = _veState.textOverlays.find(o => o.id === _veState.overlaySelId);
  if (!ov) return;
  ov.color = color;
  const el = document.querySelector(`#ve-overlay-layer [data-ov-id="${ov.id}"]`);
  if (el) el.style.color = color;
  veRenderOverlayControls();
  veDirty();
}

function veRemoveOverlay(id) {
  const st = _veState;
  if (!st || !id) return;
  st.textOverlays = st.textOverlays.filter(o => o.id !== id);
  if (st.overlaySelId === id) st.overlaySelId = null;
  veRenderOverlays();
}

async function veEditOverlayText(id) {
  const ov = _veState?.textOverlays.find(o => o.id === id);
  if (!ov || ov.type !== 'text') return;
  const next = await promptDialog('', { title: 'Editar texto', defaultValue: ov.text });
  if (_veState && next !== null && String(next).trim()) { ov.text = String(next).trim().slice(0, 80); veRenderOverlays(); }
}

// Arrastar: posição guardada em % do quadro final. Durante o arrasto só se
// mexe no estilo do elemento (sem recriar o DOM) — recriá-lo a meio do
// toque fazia o navegador largar o gesto em alguns telemóveis. Um toque
// curto num elemento já seleccionado abre a edição do texto.
function veOverlayDown(e, id) {
  const st = _veState;
  if (!st || st.polling) return;
  e.stopPropagation();
  e.preventDefault();
  const wasSelected = st.overlaySelId === id;
  st.overlaySelId = id;
  veRefreshOverlaySelection();
  const frame = veEl('ve-frame');
  const rect = frame.getBoundingClientRect();
  const el = e.currentTarget;
  const ov = st.textOverlays.find(o => o.id === id);
  const x0 = e.clientX, y0 = e.clientY;
  let moved = false;
  try { el.setPointerCapture(e.pointerId); } catch (_) {}
  const move = (ev) => {
    if (Math.abs(ev.clientX - x0) + Math.abs(ev.clientY - y0) > 5) moved = true;
    if (!moved) return;
    ov.x = Math.max(3, Math.min(97, ((ev.clientX - rect.left) / rect.width) * 100));
    ov.y = Math.max(3, Math.min(97, ((ev.clientY - rect.top) / rect.height) * 100));
    el.style.left = `${ov.x}%`;
    el.style.top = `${ov.y}%`;
  };
  const up = () => {
    el.removeEventListener('pointermove', move);
    el.removeEventListener('pointerup', up);
    el.removeEventListener('pointercancel', up);
    if (moved) { veRenderOverlayControls(); veDirty(); }
    if (!moved && wasSelected && ov.type === 'text') veEditOverlayText(id);
  };
  el.addEventListener('pointermove', move);
  el.addEventListener('pointerup', up);
  el.addEventListener('pointercancel', up);
}

/* ───────────────────── Rascunho automático ─────────────────────
   Cada edição é guardada neste telemóvel (por vídeo: nome+tamanho+data) e
   recuperada quando o mesmo vídeo é aberto outra vez — corte, capa, formato,
   velocidade, filtro, textos e música da biblioteca. O vídeo em si não é
   guardado (é grande): se a app fechar, basta escolher o mesmo vídeo. Guardam-se
   os últimos 5, durante 7 dias; ao concluir a edição, o rascunho é apagado. */

function veDraftSig(file) { return `${file.name}|${file.size}|${file.lastModified}`; }
function veDraftAll() {
  try {
    const all = JSON.parse(localStorage.getItem(VE_DRAFT_KEY) || '{}');
    const now = Date.now();
    Object.keys(all).forEach(k => { if (!all[k] || now - all[k].t > 7 * 864e5) delete all[k]; });
    return all;
  } catch (e) { return {}; }
}
function veDraftWrite(all) {
  try {
    const keys = Object.keys(all).sort((a, b) => all[b].t - all[a].t).slice(0, 5);
    const out = {};
    keys.forEach(k => { out[k] = all[k]; });
    localStorage.setItem(VE_DRAFT_KEY, JSON.stringify(out));
  } catch (e) { /* armazenamento cheio/bloqueado — sem rascunho, a edição segue normal */ }
}
function veDraftDelete(file) {
  try { const all = veDraftAll(); delete all[veDraftSig(file)]; veDraftWrite(all); } catch (e) {}
}
function veDirty() {
  const st = _veState;
  if (!st || !st.ready || st.completed) return;
  clearTimeout(st.draftT);
  st.draftT = setTimeout(veSaveDraft, 500);
}
function veSaveDraft() {
  const st = _veState;
  if (!st || !st.ready || st.completed || !st.duration) return;
  clearTimeout(st.draftT);
  const all = veDraftAll();
  all[veDraftSig(st.file)] = { t: Date.now(), s: {
    start: st.start, end: st.end, cover: st.cover, rotation: st.rotation, aspect: st.aspect, speed: st.speed,
    filterId: st.filterId, filterAmt: st.filterAmt, adjB: st.adjB, adjC: st.adjC, adjS: st.adjS,
    keepOriginal: st.keepOriginal, textOverlays: st.textOverlays,
    // Só músicas da biblioteca (têm URL permanente); um áudio acabado de carregar não sobrevive ao fecho.
    audio: st.audioMode === 'library' ? { id: st.audioId, url: st.audioSourceUrl, title: st.audioTitle, dur: st.audioDuration, trimStart: st.audioTrimStart, vol: st.audioVolume } : null
  } };
  veDraftWrite(all);
}

// Repõe nos controlos visíveis o que está em `st` (depois de restaurar ou recomeçar).
function veSyncControls() {
  const st = _veState;
  veEl('ve-filter-amt').value = st.filterAmt;
  veEl('ve-filter-amt-lbl').textContent = `${st.filterAmt}%`;
  veEl('ve-rot-lbl').textContent = `${st.rotation}°`;
  veEl('ve-cover-lbl').textContent = st.cover > st.start + 0.05 ? `Capa em ${veFmt(st.cover)}` : 'Usar este fotograma';
  veRenderChips();
  veApplyLook();
  veRenderOverlays();
  veRenderAudioPanel();
  veRenderTrim();
  veRefreshAudioWindow();
  const video = veEl('ve-video');
  if (video && st.duration) { st.coverPending = true; video.currentTime = Math.min(st.cover || st.start, st.duration); }
}

function veRestoreDraft() {
  const st = _veState;
  const d = veDraftAll()[veDraftSig(st.file)];
  if (!d || !d.s) return false;
  const x = d.s, D = st.duration, minClip = Math.min(VE_MIN_CLIP, D);
  st.start = Math.max(0, Math.min(Number(x.start) || 0, D - minClip));
  st.end = Math.min(D, Math.max(st.start + minClip, Number(x.end) || D));
  if (st.end - st.start > st.maxSeconds) st.end = st.start + st.maxSeconds;
  st.cover = Math.max(st.start, Math.min(st.end, Number(x.cover) || st.start));
  st.rotation = [0, 90, 180, 270].includes(x.rotation) ? x.rotation : 0;
  st.aspect = VE_ASPECTS.some(a => a.id === x.aspect) ? x.aspect : 'original';
  st.speed = VE_SPEEDS.includes(x.speed) ? x.speed : 100;
  st.filterId = VE_FILTERS.some(f => f.id === x.filterId) ? x.filterId : 'original';
  st.filterAmt = Number.isFinite(x.filterAmt) ? x.filterAmt : 100;
  st.adjB = Number(x.adjB) || 0; st.adjC = Number(x.adjC) || 0; st.adjS = Number(x.adjS) || 0;
  st.keepOriginal = x.keepOriginal !== false;
  st.textOverlays = Array.isArray(x.textOverlays) ? x.textOverlays.slice(0, 12).filter(o => o && o.id && typeof o.x === 'number') : [];
  st.overlaySelId = null;
  if (x.audio && x.audio.url) {
    veChooseAudio({ mode: 'library', item: { id: x.audio.id, audioUrl: x.audio.url, title: x.audio.title, durationSec: x.audio.dur } }, true);
    st.audioTrimStart = Number(x.audio.trimStart) || 0;
    st.audioVolume = Number.isFinite(x.audio.vol) ? x.audio.vol : 80;
  }
  st.restored = true;
  veEl('ve-draft-reset')?.removeAttribute('hidden');
  veSyncControls();
  toast('Retomámos a sua edição anterior deste vídeo.', 'info', 2600);
  return true;
}

function veResetAll() {
  const st = _veState;
  if (!st) return;
  if (st.audioMode) veClearAudio(true);
  Object.assign(st, {
    start: 0, end: Math.min(st.duration, st.maxSeconds), cover: 0, rotation: 0, aspect: 'original', speed: 100,
    filterId: 'original', filterAmt: 100, adjB: 0, adjC: 0, adjS: 0, keepOriginal: true, textOverlays: [], overlaySelId: null, restored: false
  });
  veEl('ve-draft-reset')?.setAttribute('hidden', '');
  veDraftDelete(st.file);
  veApplyMute();
  veLayoutFrame();
  veSyncControls();
  toast('Edição reposta.', 'info', 1400);
}

/* ───────────────────── Música (biblioteca pessoal) ─────────────────────
   Guarda cada áudio novo uma única vez em /media/audio (Cloudinary do
   lado do servidor) e deixa reutilizá-lo depois sem novo upload — só
   envia o `audioId` guardado. */

function veSwitchAudioTab(mode) {
  const st = _veState;
  st.audioTab = mode;
  veEl('ve-tab-lib').classList.toggle('on', mode === 'library');
  veEl('ve-tab-new').classList.toggle('on', mode === 'upload');
  veEl('ve-audio-lib-wrap').hidden = mode !== 'library';
  veEl('ve-audio-upload-wrap').hidden = mode !== 'upload';
  if (mode === 'library' && st.libraryAudios === null) veLoadAudioLibrary();
}

async function veLoadAudioLibrary() {
  const st = _veState;
  const list = veEl('ve-audio-lib-list');
  if (!st || !list || st.libraryLoading || st.libraryAudios !== null) return;
  st.libraryLoading = true;
  list.innerHTML = `<p class="bze-hint">A carregar…</p>`;
  try {
    const r = await api.get('/media/audio');
    if (_veState !== st) return;
    st.libraryAudios = r?.data?.audios || [];
    veRenderAudioLibrary();
  } catch (e) {
    if (_veState === st) list.innerHTML = `<p class="bze-hint">Não foi possível carregar a sua biblioteca agora.</p>`;
  } finally {
    st.libraryLoading = false;
  }
}

function veRenderAudioLibrary() {
  const st = _veState;
  const list = veEl('ve-audio-lib-list');
  if (!list || !st) return;
  const items = st.libraryAudios || [];
  if (!items.length) {
    list.innerHTML = `<p class="bze-hint">Ainda não tem áudios guardados. Carregue um em "Novo áudio" — fica aqui automaticamente para usar depois sem subir outra vez.</p>`;
    return;
  }
  // Sugestão: as músicas que cobrem todo o vídeo (já com a velocidade) vêm primeiro.
  const outLen = Math.max(VE_MIN_CLIP, (st.end - st.start) / (st.speed / 100));
  const fits = (a) => (a.durationSec || 0) >= outLen - 0.2;
  const ordered = items.map((a, i) => ({ a, i })).sort((x, y) => Number(fits(y.a)) - Number(fits(x.a)));
  list.innerHTML = `<p class="bze-hint bze-hint-top">Sugeridas para o seu vídeo (${veFmt(outLen)})</p>` + ordered.map(({ a, i }) => `
    <button type="button" class="bze-track" data-act="audiolib" data-v="${i}">
      <span class="bze-audioico">${veIc('music', 18, 2, '♪')}</span>
      <span class="bze-audiometa"><b>${esc(a.title || 'Áudio')}</b><small>${(a.durationSec || 0).toFixed(0)}s</small></span>
      <em class="bze-badge ${fits(a) ? 'ok' : 'warn'}">${fits(a) ? 'Cobre o vídeo' : 'Mais curta'}</em>
    </button>`).join('');
}

function veToggleKeepOriginal() {
  const st = _veState;
  const next = !st.keepOriginal;
  // Voltar a ligar "som original" só faz sentido sem música escolhida.
  if (next && st.audioMode) veClearAudio(true);
  st.keepOriginal = next;
  veRenderAudioPanel();
  veApplyMute();
  veDirty();
}

function veChooseAudio({ mode, file, item }, silent) {
  const st = _veState;
  const a = veEl('ve-audio-preview');
  if (st.audioObjUrl) { URL.revokeObjectURL(st.audioObjUrl); st.audioObjUrl = null; }
  st.audioMode = mode;
  st.keepOriginal = false; // escolher música desliga o som original
  if (mode === 'upload') {
    st.audioId = null; // ainda não subiu — só sobe quando aplicar
    st.audioFile = file;
    st.audioObjUrl = URL.createObjectURL(file);
    st.audioSourceUrl = st.audioObjUrl;
    st.audioTitle = file.name.replace(/\.[a-z0-9]+$/i, '');
    veEl('ve-audio-name').textContent = file.name;
  } else {
    st.audioId = item.id;
    st.audioFile = null;
    st.audioSourceUrl = item.audioUrl;
    st.audioTitle = item.title || 'Áudio';
  }
  st.audioTrimStart = 0;
  st.audioDuration = (mode === 'library' && item.durationSec) ? item.durationSec : 0;
  veEl('ve-audio-fname').textContent = st.audioTitle;
  a.pause();
  a.src = st.audioSourceUrl;
  a.volume = st.audioVolume / 100;
  const ready = () => { st.audioDuration = a.duration || st.audioDuration || 0; veRefreshAudioWindow(); veRenderAudioPanel(); };
  if (st.audioDuration) ready(); else a.addEventListener('loadedmetadata', ready, { once: true });
  veRenderAudioPanel();
  veApplyMute();
  veRefreshAudioWindow();
  if (!silent) toast('Música escolhida — toque em ▶ para ouvir com o vídeo.', 'ok', 2200);
  veDirty();
}

// Troço da música que acompanha o vídeo: começa onde o utilizador escolher
// e dura o mesmo que o vídeo final (já com a velocidade), até ao tecto.
function veRefreshAudioWindow() {
  const st = _veState;
  if (!st) return;
  if (!st.audioMode) { st.audioTrimEnd = 0; if (st.libraryAudios) veRenderAudioLibrary(); return; }
  const outLen = Math.max(VE_MIN_CLIP, (st.end - st.start) / (st.speed / 100));
  const maxStart = Math.max(0, (st.audioDuration || 0) - VE_MIN_CLIP);
  st.audioTrimStart = Math.max(0, Math.min(st.audioTrimStart, maxStart));
  st.audioTrimEnd = Math.min(st.audioDuration || (st.audioTrimStart + outLen), st.audioTrimStart + Math.min(outLen, VE_AUDIO_MAX_TRIM));
  const slider = veEl('ve-audio-start');
  if (slider) { slider.max = maxStart; slider.value = st.audioTrimStart; }
  const lbl = veEl('ve-audio-start-lbl');
  if (lbl) lbl.textContent = veFmt(st.audioTrimStart);
  const note = veEl('ve-audio-note');
  if (note) {
    const avail = st.audioTrimEnd - st.audioTrimStart;
    note.textContent = avail + 0.15 < outLen
      ? `A música dura mais ${veFmt(avail)} a partir daqui — depois o vídeo segue em silêncio.`
      : `A música acompanha todo o vídeo (${veFmt(Math.min(outLen, avail))}).`;
  }
  veFillAll();
}

function veRenderAudioPanel() {
  const st = _veState;
  if (!st) return;
  const has = !!st.audioMode;
  veEl('ve-audio-pick').hidden = has;
  veEl('ve-audio-panel').hidden = !has;
  const sw = veEl('ve-keep-audio');
  sw.classList.toggle('on', st.keepOriginal);
  sw.setAttribute('aria-checked', st.keepOriginal ? 'true' : 'false');
  veEl('ve-keep-sub').textContent = st.keepOriginal ? 'O som do vídeo mantém-se' : (has ? 'Desligado — a música substitui o som' : 'Desligado — o vídeo fica sem som');
  if (has) {
    veEl('ve-audio-dur').textContent = st.audioDuration ? `${veFmt(st.audioDuration)} no total` : '';
    veEl('ve-audio-volume').value = st.audioVolume;
    veEl('ve-audio-volume-lbl').textContent = `${st.audioVolume}%`;
  }
  veFillAll();
}

function veClearAudio(silent) {
  const st = _veState;
  const a = veEl('ve-audio-preview');
  if (a) { a.pause(); a.removeAttribute('src'); }
  if (st.audioObjUrl) URL.revokeObjectURL(st.audioObjUrl);
  st.audioMode = null;
  st.audioId = null;
  st.audioFile = null;
  st.audioObjUrl = null;
  st.audioSourceUrl = null;
  st.audioDuration = 0;
  st.audioTrimStart = 0;
  st.audioTrimEnd = 0;
  const input = veEl('ve-audio-input');
  if (input) input.value = '';
  const nameEl = veEl('ve-audio-name');
  if (nameEl) nameEl.textContent = 'Escolher um áudio do telemóvel';
  if (!silent) { st.keepOriginal = true; }
  veRenderAudioPanel();
  veApplyMute();
  veDirty();
}


// Sobe o áudio novo uma única vez para a biblioteca pessoal do
// utilizador, só no momento de aplicar (evita ficar com áudios órfãos
// na biblioteca se o utilizador cancelar o editor a meio).
async function ensureVeAudioUploaded() {
  if (_veState.audioMode !== 'upload' || _veState.audioId || !_veState.audioFile) return;
  const txt = document.getElementById('ve-progress-txt');
  if (txt) txt.textContent = 'A guardar o áudio na sua biblioteca…';
  const fd = new FormData();
  fd.append('audio', _veState.audioFile);
  fd.append('title', _veState.audioTitle || _veState.audioFile.name);
  const r = await withNetworkRetry(() => api.postForm('/media/audio', fd), 2);
  const saved = r?.data?.audio;
  if (!saved?.id) throw { message: 'Não foi possível guardar o áudio.' };
  _veState.audioId = saved.id;
}

function cancelVideoEditor() {
  if (_veState?.polling) return; // não cancela a meio do processamento — evita job órfão sem feedback
  const onCancel = _veState?.onCancel;
  veTeardown();
  if (onCancel) onCancel();
}

async function applyVideoEditor() {
  const st = _veState;
  if (!st) return;
  if (st.end - st.start < 0.5) { toast('O corte tem de ter pelo menos meio segundo.', 'warn'); return; }

  const video = document.getElementById('ve-video');
  if (video && !video.paused) video.pause();

  const btn = document.getElementById('ve-apply-btn');
  setLoading(btn, true);
  document.getElementById('ve-progress-wrap').style.display = '';
  // Esconde a barra de ferramentas e qualquer painel aberto enquanto
  // processa — tê-los visíveis ao mesmo tempo que a barra de progresso
  // (num ecrã já apertado) dava sensação de sobreposição/confusão
  // ("editor bugado"), como se ainda se pudesse mexer em algo a meio
  // do envio.
  document.getElementById('ve-bd')?.classList.add('is-busy');
  st.polling = true;

  try {
    if (st.audioMode === 'upload' && !st.audioId) {
      await ensureVeAudioUploaded();
    }

    // ─── Recorte já no telemóvel, antes de subir ───────────────────
    // Antes disto, enviávamos sempre o ficheiro BRUTO inteiro (st.file)
    // ao servidor, mesmo que o utilizador só quisesse guardar 8s de um
    // vídeo de 2 minutos — a parte lenta da publicação (1-3 minutos)
    // era sobretudo o envio desse ficheiro grande pela rede móvel, não
    // o processamento em si. Se o browser suportar captureStream()+
    // MediaRecorder, recortamos aqui mesmo (só o troço escolhido) antes
    // de enviar; o ficheiro que sobe fica muito mais pequeno. Se o
    // browser não suportar, seguimos como antes (ficheiro bruto,
    // recorte só no servidor) — nunca bloqueia a publicação.
    const isTrimmed = st.start > 0.05 || st.end < st.duration - 0.05;
    let videoToUpload = st.file;
    let sendTrimStart = st.start, sendTrimEnd = st.end;

    if (isTrimmed) {
      const txt = document.getElementById('ve-progress-txt');
      if (txt) txt.textContent = 'A recortar no telemóvel…';
      const trimmed = await clientTrimVideo(st.file, st.start, st.end);
      if (trimmed) {
        videoToUpload = trimmed;
        sendTrimStart = 0;
        sendTrimEnd = st.end - st.start; // o ficheiro enviado já começa no ponto certo
      }
    }

    // Guarda o vídeo já recortado (o trabalho pesado e único que não
    // se pode perder) — se o envio falhar por rede, "Tentar novamente"
    // reusa isto directamente, sem recortar outra vez nem pedir para
    // escolher o ficheiro de novo.
    st.preparedBlob = videoToUpload;
    st.preparedTrimStart = sendTrimStart;
    st.preparedTrimEnd = sendTrimEnd;
    st.preparedIsTrimmedFile = videoToUpload !== st.file;

    await uploadAndProcessVideo(st, btn);
  } catch (e) {
    st.polling = false;
    setLoading(btn, false);
    document.getElementById('ve-progress-wrap').style.display = 'none';
    document.getElementById('ve-bd')?.classList.remove('is-busy');
    toast(apiErrorMessage(e), 'err');
  }
}

// Envia o vídeo já preparado (st.preparedBlob) e acompanha o
// processamento. Duas coisas que antes faziam perder os 1-3 minutos
// já gastos ao primeiro soluço de rede, corrigidas aqui:
//  1. Um único pedido falhado (envio OU verificação de estado) já
//     chumbava tudo — agora tenta sozinho mais 2 vezes (só para erros
//     de REDE, nunca para um erro "de negócio" do servidor, esse não
//     se resolve repetindo) antes de mostrar qualquer erro.
//  2. Se mesmo assim falhar, e o envio já tinha criado um job no
//     servidor (o vídeo já lá está, só a verificação de estado é que
//     falhou), "Tentar novamente" retoma esse job em vez de reenviar
//     o vídeo do zero — o envio grande só volta a acontecer se tiver
//     mesmo falhado antes de o job chegar a existir.
async function uploadAndProcessVideo(st, btn) {
  const txt = document.getElementById('ve-progress-txt');
  try {
    if (!st.jobId) {
      if (txt) txt.textContent = 'A enviar o vídeo…';
      const fd = new FormData();
      const blob = st.preparedBlob || st.file;
      fd.append('video', blob, blob.name || `recorte.${(blob.type||'').includes('mp4')?'mp4':'webm'}`);
      fd.append('target', st.target);
      fd.append('trimStart', st.preparedTrimStart.toFixed(2));
      fd.append('trimEnd', st.preparedTrimEnd.toFixed(2));
      fd.append('coverTime', Math.max(0, st.cover - (st.preparedIsTrimmedFile ? st.start : 0)).toFixed(2));
      fd.append('keepOriginalAudio', st.keepOriginal ? 'true' : 'false');
      fd.append('rotation', String(st.rotation || 0));
      fd.append('brightness', String((st.brightness || 0) / 100));
      fd.append('contrast', String((st.contrast || 0) / 100));
      fd.append('saturation', String((st.saturation || 0) / 100));
      fd.append('speed', String((st.speed || 100) / 100));
      fd.append('aspect', st.aspect || 'original');
      if (st.textOverlays && st.textOverlays.length) {
        // xPct/yPct: 0–100 relativo ao frame de saída — o backend
        // multiplica pela resolução final (depois de aspect/crop) para
        // saber onde desenhar cada drawtext/overlay em FFmpeg.
        fd.append('textOverlays', JSON.stringify(st.textOverlays.map(o => ({
          type: o.type, text: o.text, xPct: o.x, yPct: o.y,
          fontSizePct: Number((o.fontSize / 360 * 100).toFixed(2)), // 360px = largura de referência do preview
          color: o.color, align: o.align,
          // Estilo do texto (fundo/contorno) — o backend desenha com drawtext box/border.
          ...(o.type === 'text' && o.bg && o.bg !== 'none' ? (() => { const b = VE_TEXT_BGS.find(x => x.id === o.bg); return { bgColor: b.hex, bgOpacity: b.op }; })() : {}),
          ...(o.type === 'text' && o.outline ? { outline: true, outlineColor: '#000000' } : {})
        }))));
      }
      if (st.audioId) {
        fd.append('audioId', st.audioId);
        fd.append('musicVolume', String((st.audioVolume ?? 80) / 100));
        fd.append('musicStart', (st.audioTrimStart || 0).toFixed(2));
        fd.append('musicEnd', (st.audioTrimEnd || 0).toFixed(2));
      }

      // Uma só repetição (era 2): com o tecto de 3 min por tentativa
      // em uploadTimeoutFor (js/api.js), isto limita o envio a no
      // máximo ~6 min de espera antes de mostrar erro — pedido
      // explícito para nunca deixar o utilizador pendurado à espera
      // de uma resposta que pode nunca chegar.
      const startRes = await withNetworkRetry(() => api.postForm('/media/video/process', fd), 1);
      const jobId = startRes?.data?.jobId;
      if (!jobId) throw { message: 'Não foi possível iniciar o processamento do vídeo.' };
      st.jobId = jobId;
    }

    await pollVeJob(st.jobId);
  } catch (e) {
    st.polling = false;
    setLoading(btn, false);
    showVeRetry(st.jobId
      ? 'A ligação falhou a meio da verificação — o seu vídeo já está no servidor, não precisa de o enviar outra vez.'
      : apiErrorMessage(e));
  }
}

// Repete `fn` até `maxRetries` vezes, só quando o erro é de rede
// (networkError) — um erro "de negócio" (ex.: vídeo demasiado longo,
// 413 payload too large) nunca se resolve tentando outra vez, por
// isso propaga-se de imediato. Pausa curta entre tentativas para dar
// tempo à ligação de estabilizar.
async function withNetworkRetry(fn, maxRetries) {
  let lastErr;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try { return await fn(); }
    catch (e) {
      lastErr = e;
      if (!e?.networkError || attempt === maxRetries) throw e;
      await new Promise((r) => setTimeout(r, 1500 * (attempt + 1)));
    }
  }
  throw lastErr;
}

// Mostra o botão "Tentar novamente" na área de progresso, em vez de
// só um toast que obriga a recomeçar tudo do zero.
function showVeRetry(message) {
  const wrap = document.getElementById('ve-progress-wrap');
  if (!wrap) { toast(message, 'err'); return; }
  wrap.style.display = '';
  wrap.innerHTML = `
    <p class="bze-prog-txt">${esc(message)}</p>
    <button type="button" class="bze-cta bze-cta-block" onclick="retryVideoEditor()">Tentar novamente</button>`;
}

// Chamado pelo botão "Tentar novamente". Nunca recorta nem pede o
// ficheiro outra vez — reusa exactamente o que já foi preparado.
async function retryVideoEditor() {
  const st = _veState;
  if (!st) return;
  const wrap = document.getElementById('ve-progress-wrap');
  if (wrap) wrap.innerHTML = `
    <div class="bze-prog-bar"><div class="bze-prog-fill" id="ve-progress-fill"></div></div>
    <p id="ve-progress-txt" class="bze-prog-txt">A tentar de novo…</p>`;
  const btn = document.getElementById('ve-apply-btn');
  setLoading(btn, true);
  st.polling = true;
  await uploadAndProcessVideo(st, btn);
}


// video.captureStream() + MediaRecorder (suportado no Chrome/Android
// e no Safari/iOS recente). Devolve um Blob já recortado, ou `null`
// se o browser não suportar — nesse caso o chamador usa o ficheiro
// bruto como sempre fez, sem quebrar nada.
function clientTrimVideo(file, start, end) {
  return new Promise((resolve) => {
    let actx = null, done = false;
    const video = document.createElement('video');
    const finish = (blob) => {
      if (done) return;
      done = true;
      try { URL.revokeObjectURL(video.src); } catch (e) {}
      try { video.pause(); video.removeAttribute('src'); video.load(); } catch (e) {}
      if (actx) { try { actx.close(); } catch (e) {} }
      // Um ficheiro minúsculo é gravação vazia — usa o original.
      resolve(blob && blob.size > 4096 ? blob : null);
    };
    try {
      if (typeof MediaRecorder === 'undefined') return resolve(null);
      video.playsInline = true;
      video.preload = 'auto';
      video.src = URL.createObjectURL(file);

      video.addEventListener('error', () => finish(null));
      video.addEventListener('loadedmetadata', () => {
        const captureFn = video.captureStream || video.mozCaptureStream;
        if (typeof captureFn !== 'function') return finish(null);
        video.currentTime = start;
        video.addEventListener('seeked', async function onSeeked() {
          video.removeEventListener('seeked', onSeeked);
          try {
            // ÁUDIO: captureStream() directo do <video> só leva som se o
            // vídeo tocar alto e sem bloqueio de autoplay — no Android
            // isso falhava em silêncio (gravação sem som, ou vazia) e o
            // som saía pelo altifalante durante o corte. Em vez disso o
            // som passa pelo WebAudio para um destino de gravação:
            // vai para o ficheiro e NÃO sai pelo altifalante.
            const vStream = captureFn.call(video);
            const tracks = [...vStream.getVideoTracks()];
            const AC = window.AudioContext || window.webkitAudioContext;
            let audioOk = false;
            if (AC) {
              try {
                actx = new AC();
                if (actx.state === 'suspended') await actx.resume();
                const src = actx.createMediaElementSource(video);
                const dest = actx.createMediaStreamDestination();
                src.connect(dest);
                dest.stream.getAudioTracks().forEach(t => { tracks.push(t); audioOk = true; });
              } catch (e) { audioOk = false; }
            }
            if (!audioOk) vStream.getAudioTracks().forEach(t => tracks.push(t)); // plano B: como antes
            const stream = new MediaStream(tracks);

            // vp8 primeiro: é o que o MediaRecorder do Android grava de
            // forma mais fiável (vp9 falha/é lento em muitos telemóveis).
            const candidates = ['video/webm;codecs=vp8,opus', 'video/webm;codecs=vp9,opus', 'video/webm', 'video/mp4'];
            const mime = candidates.find(m => MediaRecorder.isTypeSupported && MediaRecorder.isTypeSupported(m)) || '';
            // Bitrate escalado à resolução (o por omissão do MediaRecorder
            // dá imagem em blocos); valores moderados para redes móveis
            // lentas em Moçambique.
            const w = video.videoWidth || 720, h = video.videoHeight || 1280;
            const area = w * h;
            const videoBitsPerSecond = area >= 1920 * 1080 ? 4_000_000
              : area >= 1280 * 720 ? 2_500_000
              : 1_500_000;
            const recorder = new MediaRecorder(stream, {
              ...(mime ? { mimeType: mime } : {}),
              videoBitsPerSecond,
              audioBitsPerSecond: 128000
            });
            const chunks = [];
            recorder.ondataavailable = (e) => { if (e.data && e.data.size) chunks.push(e.data); };
            recorder.onstop = () => finish(chunks.length ? new Blob(chunks, { type: (mime || 'video/webm').split(';')[0] }) : null);
            recorder.onerror = () => finish(null);
            recorder.start(500);

            // Se o telemóvel bloquear o play() com som, tenta mudo — é
            // melhor um recorte sem som do que uma gravação vazia
            // (o servidor volta a pôr o som certo só quando é para o
            // manter; sem faixa de áudio nunca falha).
            try { await video.play(); }
            catch (e) { video.muted = true; try { await video.play(); } catch (e2) { try { recorder.stop(); } catch (e3) { finish(null); } return; } }

            const durationTarget = end - start;
            const startedAt = performance.now();
            const check = () => {
              if (done) return;
              if (!_veState) { try { recorder.stop(); } catch (e) { finish(null); } return; } // editor cancelado a meio
              const elapsed = (performance.now() - startedAt) / 1000;
              if (video.currentTime - start >= durationTarget || video.ended || elapsed >= durationTarget + 1.5) {
                video.pause();
                try { recorder.stop(); } catch (e) { finish(null); }
              } else {
                requestAnimationFrame(check);
              }
            };
            requestAnimationFrame(check);
          } catch (e) {
            finish(null);
          }
        });
      }, { once: true });
    } catch (e) {
      finish(null);
    }
  });
}

function pollVeJob(jobId) {
  return new Promise((resolve, reject) => {
    const fill = document.getElementById('ve-progress-fill');
    const txt = document.getElementById('ve-progress-txt');
    let consecutiveNetworkFails = 0;
    // Subiu de 10 para 16 (~40s de backoff, mais o próprio tempo de
    // rede de cada tentativa) porque o Render (plano gratuito) por
    // vezes demora mais do que isso a "acordar" — 10 tentativas
    // desistia cedo demais e mostrava "Tentar novamente" quando o
    // processamento ia continuar perfeitamente se esperasse mais.
    const MAX_CONSECUTIVE_FAILS = 16;
    // Tecto de tempo TOTAL de espera, independente de as verificações
    // continuarem a responder normalmente (200 OK, status
    // "PROCESSING"). Sem isto, se o job ficar preso no servidor (ex.:
    // ffmpeg trancado, fila infinita) isto ficava a perguntar "ainda
    // está a processar?" para sempre — o utilizador via a barra de
    // progresso parada e não sabia se devia continuar à espera ou
    // desistir. 6 minutos dá folga de sobra até para vídeos grandes
    // num Render de plano gratuito; passado isso, mostra erro (com
    // "Tentar novamente", que retoma o MESMO job em vez de reenviar o
    // vídeo do zero) em vez de deixar o ecrã preso indefinidamente.
    const POLL_WALL_CLOCK_LIMIT_MS = 6 * 60 * 1000;
    const startedAt = Date.now();
    const tick = async () => {
      if (!_veState || _veState.jobId !== jobId) return; // editor foi fechado/substituído entretanto
      if (Date.now() - startedAt > POLL_WALL_CLOCK_LIMIT_MS) {
        reject({ message: 'O processamento está a demorar muito mais do que o normal. O seu vídeo continua guardado no servidor — toca em "Tentar novamente" para continuar a verificar, ou tenta mais tarde.' });
        return;
      }
      try {
        const r = await api.get(`/media/video/process/${jobId}`);
        consecutiveNetworkFails = 0;
        const d = r?.data || {};
        if (fill) fill.style.width = `${Math.max(5, d.progress || 0)}%`;
        if (txt) txt.textContent = d.status === 'PROCESSING' ? `A processar… ${d.progress || 0}%` : 'A preparar…';
        if (d.status === 'DONE') {
          const result = { jobId, resultUrl: d.resultUrl, thumbnailUrl: d.thumbnailUrl, durationSec: d.durationSec };
          const onDone = _veState.onDone;
          _veState.polling = false;
          _veState.completed = true;
          veTeardown();
          onDone(result);
          resolve();
        } else if (d.status === 'FAILED') {
          // Falha real reportada pelo servidor (ex.: ficheiro corrompido) —
          // repetir a verificação não ia mudar nada, propaga já.
          reject({ message: d.error || 'O processamento do vídeo falhou. Tente um corte mais curto.' });
        } else {
          setTimeout(tick, 1500);
        }
      } catch (e) {
        // O job já está a processar no servidor — um pedido de
        // verificação falhado (rede instável) não deita tudo fora,
        // só tenta a verificação outra vez com um intervalo maior.
        // Só desiste ao fim de várias falhas seguidas.
        if (e?.networkError && consecutiveNetworkFails < MAX_CONSECUTIVE_FAILS) {
          consecutiveNetworkFails++;
          if (txt) txt.textContent = 'Ligação instável — a continuar a verificar…';
          setTimeout(tick, 2500);
          return;
        }
        reject(e);
      }
    };
    tick();
  });
}
