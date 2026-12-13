/* Comparador de produtos — até 3 produtos, guardados neste dispositivo. */
(function () {
  const KEY = 'bz_compare', MAX = 3;
  const read = () => { try { const a = JSON.parse(localStorage.getItem(KEY) || '[]'); return Array.isArray(a) ? a.filter(x => typeof x === 'string').slice(0, MAX) : []; } catch (e) { return []; } };
  const write = (a) => { try { localStorage.setItem(KEY, JSON.stringify(a.slice(0, MAX))); } catch (e) {} };
  const ICO = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="7" height="16" rx="1.5"/><rect x="14" y="4" width="7" height="16" rx="1.5"/></svg>';
  function css() {
    if (document.getElementById('bz-cmp-css')) return;
    const s = document.createElement('style'); s.id = 'bz-cmp-css';
    s.textContent = '#pd-cmp-bar{position:fixed;left:12px;right:12px;bottom:calc(76px + env(safe-area-inset-bottom,0px));z-index:60;display:flex;align-items:center;gap:10px;padding:10px 12px;border-radius:16px;background:var(--surf);border:1px solid var(--brd);box-shadow:0 12px 28px -12px rgba(17,24,39,.4);animation:cmpIn .25s ease}'
      + '#pd-cmp-bar b{font:700 13px var(--f-display);color:var(--text);flex:1}#pd-cmp-bar small{display:block;font:500 11px var(--f-body);color:var(--t3)}'
      + '@keyframes cmpIn{from{opacity:0;transform:translateY(10px)}to{opacity:1;transform:none}}';
    document.head.appendChild(s);
  }
  const C = window.BzCompare = {
    ids: read, count: () => read().length, has: (id) => read().includes(String(id)),
    toggle(id) {
      id = String(id); let a = read();
      if (a.includes(id)) { write(a.filter(x => x !== id)); return false; }
      if (a.length >= MAX) { window.toast && toast('Pode comparar até ' + MAX + ' produtos. Remova um primeiro.', 'warn'); return null; }
      a.push(id); write(a); return true;
    },
    remove: (id) => write(read().filter(x => x !== String(id))),
    clear: () => write([]),
    mountButton(id) {
      const row = document.getElementById('pd-cta-row'); if (!row || document.getElementById('pd-cmp-btn')) return;
      css();
      row.insertAdjacentHTML('afterend', '<button type="button" class="btn btn-ghost btn-sm btn-block" id="pd-cmp-btn" style="margin-bottom:8px"></button>');
      const btn = document.getElementById('pd-cmp-btn');
      const paint = () => {
        const on = C.has(id), n = C.count();
        btn.innerHTML = ICO + (on ? ' Remover da comparação' : ' Comparar este produto');
        document.getElementById('pd-cmp-bar')?.remove();
        if (n >= 1) {
          const bar = document.createElement('div'); bar.id = 'pd-cmp-bar';
          bar.innerHTML = '<b>Comparação<small>' + n + ' de ' + MAX + ' produtos' + (n < 2 ? ' · adicione mais um' : '') + '</small></b>'
            + (n >= 2 ? '<button type="button" class="btn btn-primary btn-sm" id="pd-cmp-go">Comparar</button>' : '');
          (document.getElementById('view') || document.body).appendChild(bar);
          document.getElementById('pd-cmp-go')?.addEventListener('click', () => go('comparar.html'));
        }
      };
      btn.addEventListener('click', () => { const r = C.toggle(id); if (r !== null) { toast(r ? 'Adicionado à comparação.' : 'Removido da comparação.', 'ok'); paint(); } });
      paint();
    }
  };
})();
