/* ============================================================
   SOKOFY — Autocomplete de menções (@utilizador)
   Liga qualquer <input>/<textarea> a GET /api/users/search/mentions.
   O backend já sincroniza menções (Fase 2) em comentários e
   anúncios via mentionService — isto é só o lado do frontend que
   fazia falta: sugerir handles enquanto o utilizador escreve "@".
============================================================ */
'use strict';

let _mnActiveEl = null;
let _mnResults = [];
let _mnActiveIdx = -1;
// Mesmo problema do search.html: o debounce evita pedidos a mais, mas
// não garante a ORDEM das respostas — escrever "j", esperar o pedido
// arrancar, e logo a seguir escrever "jo" podia, com azar na rede,
// mostrar sugestões de "j" por cima das de "jo" se a resposta de "j"
// chegasse depois. `_mnActiveEl !== el` só protegia a troca de campo,
// não a troca de texto dentro do mesmo campo.
let _mnGen = 0;

/**
 * Liga o autocomplete de menções a um <input> ou <textarea>.
 * Precisa que o elemento esteja dentro de um contentor com
 * position:relative (ou envolve-o automaticamente com .mn-wrap
 * se `wrap` !== false).
 */
function attachMentionAutocomplete(el, { wrap = true } = {}) {
  if (!el || el._mnAttached) return;
  el._mnAttached = true;

  if (wrap && el.parentElement && !el.parentElement.classList.contains('mn-wrap')) {
    const w = document.createElement('div');
    w.className = 'mn-wrap';
    el.parentElement.insertBefore(w, el);
    w.appendChild(el);
  }

  el.addEventListener('input', () => onMentionInput(el));
  el.addEventListener('keydown', e => onMentionKeydown(el, e));
  el.addEventListener('blur', () => setTimeout(closeMentionList, 150)); // delay para o clique no item registar primeiro
}

function currentMentionQuery(el) {
  const pos = el.selectionStart ?? el.value.length;
  const upToCursor = el.value.slice(0, pos);
  const m = upToCursor.match(/(^|[\s])@([a-z0-9_.]{0,30})$/i);
  return m ? m[2] : null;
}

function onMentionInput(el) {
  const q = currentMentionQuery(el);
  if (q === null) { closeMentionList(); return; }
  _mnActiveEl = el;
  _mnSearchDebounced.cancel();
  if (q.length === 0) { closeMentionList(); return; }
  _mnSearchDebounced(el, q);
}

const _mnSearchDebounced = Bazares.Utils.debounce(async (el, q) => {
  const myGen = ++_mnGen;
  try {
    const r = await api.get('/users/search/mentions', { q });
    if (_mnActiveEl !== el || myGen !== _mnGen) return; // campo trocado, ou já há um pedido mais recente para este
    _mnResults = r?.data?.users || [];
    _mnActiveIdx = _mnResults.length ? 0 : -1;
    renderMentionList(el);
  } catch { if (myGen === _mnGen) closeMentionList(); }
}, 220);

function renderMentionList(el) {
  let list = el.parentElement.querySelector('.mn-list');
  if (!_mnResults.length) { closeMentionList(); return; }
  if (!list) {
    list = document.createElement('div');
    list.className = 'mn-list';
    el.parentElement.appendChild(list);
  }
  list.innerHTML = _mnResults.map((u, i) => `
    <div class="mn-item${i === _mnActiveIdx ? ' active' : ''}" onmousedown="event.preventDefault();pickMention(${i})">
      ${avatar(u.name, 26, u.avatarUrl || null)}
      <div><b>${esc(u.name)}</b><br><span>@${esc(u.username)}</span></div>
    </div>`).join('');
}

function onMentionKeydown(el, e) {
  if (!_mnResults.length || !document.querySelector('.mn-list')) return;
  if (e.key === 'ArrowDown') { e.preventDefault(); _mnActiveIdx = Math.min(_mnActiveIdx + 1, _mnResults.length - 1); renderMentionList(el); }
  else if (e.key === 'ArrowUp') { e.preventDefault(); _mnActiveIdx = Math.max(_mnActiveIdx - 1, 0); renderMentionList(el); }
  else if (e.key === 'Enter' || e.key === 'Tab') { if (_mnActiveIdx >= 0) { e.preventDefault(); pickMention(_mnActiveIdx); } }
  else if (e.key === 'Escape') { closeMentionList(); }
}

function pickMention(i) {
  const el = _mnActiveEl;
  const u = _mnResults[i];
  if (!el || !u) return;
  const pos = el.selectionStart ?? el.value.length;
  const before = el.value.slice(0, pos);
  const after = el.value.slice(pos);
  const newBefore = before.replace(/(^|[\s])@([a-z0-9_.]{0,30})$/i, `$1@${u.username} `);
  el.value = newBefore + after;
  const newPos = newBefore.length;
  el.focus();
  el.setSelectionRange(newPos, newPos);
  el.dispatchEvent(new Event('input', { bubbles: true }));
  closeMentionList();
}

function closeMentionList() {
  document.querySelectorAll('.mn-list').forEach(l => l.remove());
  _mnResults = [];
  _mnActiveIdx = -1;
}

/**
 * Devolve `text` já escapado (esc()) com "@username" e "#hashtag"
 * realçados e clicáveis — usar em vez de esc() simples ao renderizar
 * comentários/anúncios. @menção abre o perfil da pessoa (openMentionProfile);
 * #hashtag abre hashtag.html, uma espécie de comunidade automática à
 * volta do termo (Ronda 72).
 */
function escWithMentions(text) {
  const escaped = esc(text || '');
  return escaped
    .replace(/(^|[\s])@([a-z0-9_.]{2,30})/gi, (m, pre, uname) => `${pre}<span class="mn-highlight" onclick="event.stopPropagation();openMentionProfile('${uname.replace(/'/g,"")}')">@${uname}</span>`)
    .replace(/(^|[\s])#([a-zA-Z0-9_À-ÿ]{2,40})/g, (m, pre, tag) => `${pre}<span class="mn-hashtag" onclick="event.stopPropagation();go('hashtag.html',{tag:'${tag.replace(/'/g,"")}'})">#${tag}</span>`);
}

// ─── Abrir "perfil" de uma @menção ──────────────────────────────────
// O Sokofy não tem uma página de perfil público genérica (só
// bazar.html, que é a loja de um vendedor) — por isso: se a pessoa
// mencionada tiver uma loja, vai directo para lá; senão mostra um
// cartão simples com nome/foto (pedido a GET /api/users/username/:u,
// já existe no backend: userController.byUsername).
async function openMentionProfile(username) {
  if (!username) return;
  try {
    const r = await api.get(`/users/username/${encodeURIComponent(username)}`);
    const u = r?.data?.user;
    if (!u) throw new Error('not found');
    if (u.bazar?.id) { go('bazar.html', { id: u.bazar.slug || u.bazar.id }); return; }
    openModal(`
      <div class="modal-hd"><h3>Perfil</h3><button class="modal-x" onclick="closeModal()">${icon('close', 18, 2)}</button></div>
      <div style="display:flex;flex-direction:column;align-items:center;gap:10px;padding:10px 0 4px">
        ${avatar(u.name || username, 64, u.avatarUrl || null)}
        <div style="font-weight:800;font-size:15px">${esc(u.name || '@' + username)}</div>
        <div style="font-size:13px;color:var(--t4)">@${esc(username)}</div>
      </div>`);
  } catch (e) {
    // Utilizador não encontrado/bloqueado ou falha de rede — evita rebentar, mostra o
    // que já se sabe pelo próprio texto da menção.
    toast(`@${username}`, 'info');
  }
}

// ─── Etiquetas rápidas de anúncio ("Promoção", "Novidade"...) ────────
// anuncio.html guarda-as como prefixo "[Promoção · Novidade]\n" dentro
// do próprio texto do anúncio. parseQuickTags() separa esse prefixo do
// resto do texto para poder mostrar as etiquetas como selos com ícone
// por baixo do nome da loja, em vez de aparecerem entre parênteses
// rectos dentro do parágrafo. Funciona também nos anúncios antigos já
// publicados (não precisa de alterar nada no backend).
// Etiquetas: variante do sistema `.bz-tag` (cores só por tokens, definidas em style.css)
const QUICK_TAG_STYLES = {
  'Promoção':          { ic: 'percent',  v: 'promo' },
  'Novidade':          { ic: 'sparkle',  v: 'brand' },
  'Stock disponível':  { ic: 'box',      v: 'info' },
  'Evento':            { ic: 'calendar', v: 'event' },
};
const QUICK_TAG_DEFAULT_STYLE = { ic: 'tag', v: 'mute' };

function parseQuickTags(rawText) {
  const m = /^\[([^\]]+)\]\n?/.exec(rawText || '');
  if (!m) return { tags: [], text: rawText || '' };
  const tags = m[1].split('·').map(s => s.trim()).filter(Boolean);
  return { tags, text: (rawText || '').slice(m[0].length) };
}

// Etiquetas por cima da publicação: no máximo 3 numa só linha; o resto vira "+N".
function quickTagBadgesHtml(tags) {
  if (!tags || !tags.length) return '';
  const MAX = 3, shown = tags.slice(0, MAX), extra = tags.length - shown.length;
  return `<div class="fc-tag-badges">${shown.map(t => {
    const st = QUICK_TAG_STYLES[t] || QUICK_TAG_DEFAULT_STYLE;
    return `<span class="bz-tag bz-tag--${st.v}">${icon(st.ic, 12, 2.2)}${esc(t)}</span>`;
  }).join('')}${extra > 0 ? `<span class="bz-tag bz-tag--mute" title="${esc(tags.slice(MAX).join(', '))}">+${extra}</span>` : ''}</div>`;
}

// ─── Legenda organizada: hashtags do FIM da legenda saem para uma linha de chips ───
// Funciona em todas as páginas que desenham `.fc-caption` (feed, bazar, pessoa,
// comunidade, hashtag, meu feed, anúncios) sem mexer em cada uma: um observador
// pega nas #hashtags que fecham a legenda e põe-nas por baixo, como chips
// tocáveis (máx. 4 + "+N"). Hashtags a meio do texto continuam em linha.
(function bzCaptionTags() {
  const MAXTAGS = 4;
  function organise(p) {
    if (!p || p.dataset.capDone) return;
    p.dataset.capDone = '1';
    const nodes = Array.from(p.childNodes);
    const tags = [];
    let k = nodes.length - 1;
    while (k >= 0) {
      const n = nodes[k];
      if (n.nodeType === 3 && !n.textContent.trim()) { k--; continue; }
      if (n.nodeType === 1 && n.classList.contains('mn-hashtag')) { tags.unshift(n); k--; continue; }
      break;
    }
    if (!tags.length) return;
    tags.forEach(t => {
      const prev = t.previousSibling;
      if (prev && prev.nodeType === 3 && !prev.textContent.trim()) prev.remove();
    });
    const row = document.createElement('div');
    row.className = 'cap-tags';
    const mk = (t, hidden) => {
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'cap-tag'; b.textContent = t.textContent;
      if (hidden) b.hidden = true;
      b.addEventListener('click', (e) => { e.stopPropagation(); t.click(); });
      return b;
    };
    tags.forEach((t, i) => { row.appendChild(mk(t, i >= MAXTAGS)); t.remove(); });
    if (tags.length > MAXTAGS) {
      const more = document.createElement('button');
      more.type = 'button'; more.className = 'cap-tag cap-tag--more'; more.textContent = '+' + (tags.length - MAXTAGS);
      more.addEventListener('click', (e) => { e.stopPropagation(); row.querySelectorAll('.cap-tag[hidden]').forEach(b => { b.hidden = false; }); more.remove(); });
      row.appendChild(more);
    }
    // legenda só com hashtags: sem parágrafo vazio nem "Ver mais" sem sentido
    const onlyTags = !p.textContent.trim();
    const block = p.closest('.fc-caption-block') || p.parentNode;
    if (onlyTags) { p.hidden = true; const more = p.nextElementSibling; if (more && more.classList.contains('fc-caption-more')) more.remove(); }
    const anchor = (p.nextElementSibling && p.nextElementSibling.classList.contains('fc-caption-more')) ? p.nextElementSibling : p;
    anchor.insertAdjacentElement('afterend', row);
  }
  function scan(root) { (root || document).querySelectorAll('p.fc-caption:not([data-cap-done])').forEach(organise); }
  function start() {
    scan();
    let q = false;
    new MutationObserver(() => { if (q) return; q = true; requestAnimationFrame(() => { q = false; scan(); }); })
      .observe(document.body, { childList: true, subtree: true });
  }
  if (typeof document !== 'undefined') { if (document.body) start(); else document.addEventListener('DOMContentLoaded', start); }
})();
