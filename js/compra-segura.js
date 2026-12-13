/* ════════════════════════════════════════════════════════════════
   COMPRA SEGURA COM CÓDIGO — Bazares.Escrow
   Pedido → vendedor aceita → comprador paga com PIN (dinheiro RETIDO) → na troca
   cara a cara o comprador mostra o código de 6 dígitos → o vendedor introduz → dinheiro libertado.
   Backend: POST /orders/:id/accept|reject|pay|release · GET /orders/:id/delivery-code · POST /orders/:id/dispute
   Só encomendas com paymentMode === 'SEGURA'. As antigas continuam como estavam.
   ════════════════════════════════════════════════════════════════ */
(function () {
  'use strict';
  window.Bazares = window.Bazares || {};
  if (Bazares.Escrow) return;
  const S = Bazares.Escrow = {};
  let _onChange = null;
  S.onChange = (fn) => { _onChange = fn; };
  const changed = (o) => { try { _onChange && _onChange(o); } catch (e) { /* a página decide */ } };

  // ── estilos (injectados uma vez; usam as variáveis do tema) ──
  if (!document.getElementById('escrow-css')) {
    const st = document.createElement('style');
    st.id = 'escrow-css';
    st.textContent = `
.es-card{border:1px solid var(--grn-bd,var(--b-200,#cfe9d8));background:var(--grn-bg,#f1faf4);border-radius:14px;padding:12px 13px;margin:0}
.es-card.es-warn{background:var(--amb-bg);border-color:transparent}
.es-card.es-bad{background:var(--red-bg);border-color:transparent}
.es-card.es-neutral{background:var(--surf3);border-color:transparent}
.es-hd{display:flex;align-items:center;gap:8px;font-weight:700;font-size:14px;color:var(--t1)}
.es-hd svg{flex:none;color:var(--b-600)}
.es-tx{font-size:13px;line-height:1.45;color:var(--t2);margin-top:5px}
.es-kv{display:flex;justify-content:space-between;gap:10px;font-size:13px;color:var(--t2);margin-top:6px}
.es-kv b{color:var(--t1);font-weight:700}
.es-acts{display:flex;flex-wrap:wrap;gap:8px;margin-top:10px}
.es-sheet{padding:16px 16px 18px}
.es-sheet h3{margin:0 0 4px;font-size:18px}
.es-sheet .es-sub{font-size:13px;color:var(--t3);line-height:1.45;margin:0 0 12px}
.es-code{display:flex;justify-content:center;gap:7px;margin:14px 0 10px}
.es-code span{width:42px;height:54px;border-radius:12px;background:var(--surf3);display:flex;align-items:center;justify-content:center;font-size:26px;font-weight:800;font-variant-numeric:tabular-nums;color:var(--t1)}
.es-in{width:100%;box-sizing:border-box;text-align:center;font-size:24px;letter-spacing:.35em;font-weight:700;padding:12px;border-radius:12px;border:1.5px solid var(--border,#0002);background:var(--surf);color:var(--t1)}
.es-in--pin{font-size:22px}
.es-err{color:var(--r-500);font-size:13px;margin-top:8px;min-height:16px;text-align:center}
.es-note{display:flex;gap:8px;align-items:flex-start;padding:10px 12px;border-radius:12px;background:var(--amb-bg);color:var(--amb);font-size:13px;line-height:1.4;margin:10px 0}
.es-note svg{flex:none;margin-top:1px}
.es-opt{display:flex;align-items:center;justify-content:space-between;gap:10px;width:100%;text-align:left;padding:13px 12px;border:0;border-bottom:1px solid var(--border,#0001);background:none;color:var(--t1);font-size:14px;cursor:pointer}
.es-opt[aria-pressed=true]{color:var(--b-600);font-weight:700}
.es-ok{display:flex;flex-direction:column;align-items:center;text-align:center;padding:10px 0 4px}
.es-ok i{width:56px;height:56px;border-radius:50%;background:var(--grn-bg);color:var(--b-600);display:flex;align-items:center;justify-content:center;margin-bottom:10px}`;
    document.head.appendChild(st);
  }

  // ── estado ──
  S.isSecure = (o) => !!o && o.paymentMode === 'SEGURA';
  const ico = (n, s = 16, w = 2) => (typeof icon === 'function' ? icon(n, s, w) : '');
  const money = (n) => (typeof fmtMT === 'function' ? fmtMT(n) : n + ' MT');
  const dt = (d) => d ? new Date(d).toLocaleString('pt-MZ', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : '';

  /** { key, label, tone, sub } — o mesmo vocabulário nas listas, no detalhe e nas notificações. */
  S.stage = (o) => {
    const es = o.escrowState || null;
    if (o.status === 'CANCELADA') {
      const refunded = es === 'REEMBOLSADO';
      if (o.closedKind === 'RECUSADO') return { key: 'recusado', label: 'Recusado', tone: 'red', sub: 'O vendedor recusou o pedido.' };
      if (o.closedKind === 'EXPIRADO') return { key: 'expirado', label: 'Expirado', tone: 'red', sub: refunded ? 'O prazo terminou e o dinheiro foi devolvido.' : 'O prazo terminou.' };
      return { key: 'cancelado', label: refunded ? 'Reembolsado' : 'Cancelado', tone: 'red', sub: refunded ? 'O dinheiro voltou à carteira do comprador.' : '' };
    }
    if (o.status === 'ENTREGUE') return { key: 'concluido', label: 'Concluído', tone: 'grn', sub: 'Código validado. Dinheiro libertado ao vendedor.' };
    if (es === 'CONGELADO') return { key: 'disputa', label: 'Em disputa', tone: 'red', sub: 'Dinheiro congelado até o Sokofy decidir.' };
    if (es === 'RETIDO') return { key: 'retido', label: 'Pago e retido', tone: 'blu', sub: 'O vendedor só recebe com o código de entrega.' };
    if (o.status === 'ACEITE') return { key: 'por-pagar', label: 'Aceite · por pagar', tone: 'amb', sub: 'À espera do pagamento do comprador.' };
    return { key: 'pendente', label: 'Pendente', tone: 'amb', sub: 'À espera de resposta do vendedor.' };
  };
  const TAGV = { grn: 'ok', blu: 'info', amb: 'warn', red: 'bad' };
  S.badge = (o) => { const s = S.stage(o); return `<span class="bz-tag bz-tag--${TAGV[s.tone] || 'mute'}">${s.label}</span>`; };
  S.steps = [
    { key: 'pendente', label: 'Pedido enviado', icon: 'clipboard' },
    { key: 'por-pagar', label: 'Aceite pelo vendedor', icon: 'check' },
    { key: 'retido', label: 'Pago e retido', icon: 'lock' },
    { key: 'concluido', label: 'Concluído com o código', icon: 'check' }
  ];
  S.stepIndex = (o) => { const k = S.stage(o).key; return k === 'disputa' ? 2 : Math.max(0, S.steps.findIndex((s) => s.key === k)); };
  S.timelineHtml = (o) => {
    const idx = S.stepIndex(o);
    return `<div class="od-timeline">${S.steps.map((s, i) => {
      const done = i < idx || (i === idx && s.key === 'concluido'), cur = i === idx && !done;
      return `<div class="od-tl-item ${done ? 'done' : ''} ${cur ? 'current' : ''}"><div class="od-tl-dot">${done ? ico('check', 12) : ico(s.icon, 11)}</div><div><div class="od-tl-label">${s.label}</div>${cur ? '<div style="font-size:12px;color:var(--t3)">Neste momento</div>' : ''}</div></div>`;
    }).join('')}</div>`;
  };

  /** Botões que fazem sentido AGORA para este papel. */
  S.actions = (o, role) => {
    const a = [], id = o.id, k = S.stage(o).key;
    const B = (act, label, cls = 'btn-soft') => a.push({ act, label, cls, id });
    if (role === 'SELLER') {
      if (k === 'pendente') { B('accept', 'Aceitar pedido', 'btn-primary'); B('reject', 'Recusar', 'btn-danger'); }
      if (k === 'por-pagar') B('reject', 'Cancelar pedido', 'btn-danger');
      if (k === 'retido') { B('release', 'Introduzir código', 'btn-primary'); B('dispute', 'Abrir disputa'); B('cancel', 'Cancelar e reembolsar', 'btn-danger'); }
      if (k === 'disputa') { /* só o admin decide */ }
    } else if (role === 'BUYER') {
      if (k === 'pendente') B('cancel', 'Cancelar pedido', 'btn-danger');
      if (k === 'por-pagar') { B('pay', 'Pagar ' + money(o.total), 'btn-primary'); B('cancel', 'Cancelar', 'btn-danger'); }
      if (k === 'retido') { B('code', 'Ver o meu código', 'btn-primary'); B('dispute', 'Não corresponde · disputa'); B('cancel', 'Cancelar e reembolsar', 'btn-danger'); }
      if (k === 'disputa') B('code', 'Ver o meu código');
    }
    return a;
  };
  S.actionsHtml = (o, role, small = true) => S.actions(o, role).map((x) =>
    `<button class="btn ${small ? 'btn-sm ' : ''}${x.cls}" onclick="event.stopPropagation();Bazares.Escrow.run('${x.act}','${x.id}','${role}')">${x.label}</button>`).join('');

  /** Cartão explicativo para o detalhe da encomenda. */
  S.panelHtml = (o, role) => {
    const s = S.stage(o);
    const warn = s.key === 'disputa' ? 'es-bad' : (s.key === 'por-pagar' || s.key === 'pendente') ? 'es-warn' : (s.key === 'cancelado' || s.key === 'expirado' || s.key === 'recusado') ? 'es-neutral' : '';
    const buyer = role === 'BUYER';
    const txt = {
      pendente: buyer ? 'Enviou o pedido. Ainda não paga nada: só paga depois de o vendedor aceitar.' : 'Aceita para o comprador poder pagar. O produto continua em stock.',
      'por-pagar': buyer ? 'Pedido aceite. Pague dentro da aplicação: o dinheiro fica retido e o vendedor só o recebe na entrega.' : 'À espera de o comprador pagar. Quando pagar, o dinheiro fica retido.',
      retido: buyer ? 'Confere o produto na mão. Só depois mostra o código ao vendedor — é ele que liberta o dinheiro.' : 'O dinheiro já está retido. Na entrega, o comprador mostra-te o código de 6 dígitos: introduz para receber.',
      disputa: 'Há uma disputa aberta. O dinheiro fica congelado e o Sokofy decide.',
      concluido: buyer ? 'Compra concluída.' : 'Venda concluída: o dinheiro está na sua carteira.'
    }[s.key] || s.sub;
    const kv = [];
    if (o.escrowState === 'RETIDO' || o.escrowState === 'CONGELADO') kv.push(['Dinheiro retido', money(o.escrowAmount)]);
    if (s.key === 'por-pagar' && o.payDeadline) kv.push(['Pagar até', dt(o.payDeadline)]);
    if (s.key === 'retido' && o.deliveryDeadline) kv.push(['Entrega até', dt(o.deliveryDeadline)]);
    if (s.key === 'retido' && role === 'SELLER' && o.codeLockedUntil && new Date(o.codeLockedUntil) > new Date()) kv.push(['Código bloqueado até', dt(o.codeLockedUntil)]);
    const list = S.actions(o, role);
    const btn = (x) => {
      const cls = x.cls === 'btn-primary' ? 'btn btn-primary btn-block' : x.cls === 'btn-danger' ? 'es-quiet' : 'btn btn-soft btn-block';
      return `<button class="${cls}" onclick="event.stopPropagation();Bazares.Escrow.run('${x.act}','${x.id}','${role}')">${x.label}</button>`;
    };
    const tone = s.key === 'disputa' ? 'bad' : (s.key === 'cancelado' || s.key === 'expirado' || s.key === 'recusado') ? 'mute' : 'brand';
    const big = (o.escrowState === 'RETIDO' || o.escrowState === 'CONGELADO') && Number(o.escrowAmount) > 0 ? `<div class="es-amt"><b>${money(o.escrowAmount)}</b><span>${o.escrowState === 'CONGELADO' ? 'congelado' : 'retido em segurança'}</span></div>` : '';
    const rest = kv.filter(([k]) => k !== 'Dinheiro retido' || !big);
    return `<section class="es-hero es-hero--${tone}">
      <div class="es-hero-h"><span class="es-hero-i">${ico(s.key === 'disputa' ? 'alertTriangle' : s.key === 'concluido' ? 'check' : 'lock', 18)}</span><div><small>Compra segura</small><b>${s.label}</b></div></div>
      ${big}
      <p class="es-hero-t">${txt}</p>
      ${rest.length ? `<div class="es-hero-kv">${rest.map(([k, v]) => `<div><span>${k}</span><b>${v}</b></div>`).join('')}</div>` : ''}
      ${list.length ? `<div class="es-hero-a">${list.map(btn).join('')}</div>` : ''}
    </section>`;
  };

  // ── QR do código ──
  // Conteúdo: BZ1|<id da encomenda>|<código>. É gerado NO TELEMÓVEL (Bazares.QR) — nunca por serviço externo.
  const qrPayload = (o, code) => `BZ1|${o.id}|${code}`;
  const parsePayload = (txt) => { const m = /^BZ1\|([0-9a-f-]{36})\|(\d{6})$/i.exec(String(txt || '').trim()); return m ? { orderId: m[1], code: m[2] } : null; };

  /** Lê um QR com o BarcodeDetector do browser → null (cai para os 6 dígitos). Devolve o texto ou null. */
  async function scanQR() {
    if ('BarcodeDetector' in window && navigator.mediaDevices && navigator.mediaDevices.getUserMedia) return scanWithCamera();
    toast('Este telemóvel não lê QR aqui. Pede ao comprador os 6 dígitos.', 'warn');
    return null;
  }
  function scanWithCamera() {
    return new Promise(async (resolve) => {
      let stream, done = false, timer;
      const wrap = document.createElement('div');
      wrap.style.cssText = 'position:fixed;inset:0;z-index:99999;background:#000;display:flex;flex-direction:column;align-items:center;justify-content:center';
      wrap.innerHTML = `<video playsinline muted style="width:100%;max-height:75%;object-fit:cover"></video><div style="color:#fff;font-size:14px;margin:14px 20px;text-align:center">Aponta para o QR do comprador</div><button class="btn btn-soft" style="margin-bottom:24px">Cancelar</button>`;
      document.body.appendChild(wrap);
      const end = (v) => { if (done) return; done = true; clearInterval(timer); try { stream && stream.getTracks().forEach((t) => t.stop()); } catch (e) {} wrap.remove(); resolve(v); };
      wrap.querySelector('button').onclick = () => end(null);
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false });
        const video = wrap.querySelector('video'); video.srcObject = stream; await video.play();
        const det = new BarcodeDetector({ formats: ['qr_code'] });
        timer = setInterval(async () => { try { const f = await det.detect(video); if (f && f[0] && f[0].rawValue) end(f[0].rawValue); } catch (e) {} }, 250);
      } catch (e) { toast('Não consegui abrir a câmara. Use os 6 dígitos.', 'warn'); end(null); }
    });
  }

  // ── chamadas ──
  const post = (path, body) => api.post(path, body || {});
  const errMsg = (e) => (typeof apiErrorMessage === 'function' ? apiErrorMessage(e) : (e && e.message) || 'Erro.');
  const errCode = (e) => (e && (e.code || (e.data && e.data.code) || (e.response && e.response.data && e.response.data.code))) || '';
    const idem = () => 'pay-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
  let busy = false;
  const guard = async (fn) => { if (busy) return; busy = true; try { return await fn(); } finally { busy = false; } };
  const load = async (id) => { const r = await api.get('/orders/' + id); return r?.data?.order || r?.data; };

  S.run = (act, id, role) => guard(async () => {
    try {
      const o = await load(id);
      if (!o) return;
      if (act === 'accept') { await post(`/orders/${id}/accept`); toast('Pedido aceite. O comprador foi avisado.'); return changed(); }
      if (act === 'reject') return rejectSheet(o);
      if (act === 'pay') return paySheet(o);
      if (act === 'code') return codeSheet(o);
      if (act === 'release') return releaseSheet(o);
      if (act === 'dispute') return disputeSheet(o);
      if (act === 'cancel') return cancelSheet(o, role);
    } catch (e) { toast(errMsg(e), 'err'); }
  });

  const sheet = (html) => openModal(`<div class="es-sheet">${html}</div>`);
  const close = () => closeModal();

  // ── Pagar (PIN) ──
  async function paySheet(o) {
    let bal = null;
    try { const w = await api.get('/wallet/summary'); bal = Number(w?.data?.balance ?? w?.data?.summary?.balance); if (!Number.isFinite(bal)) bal = null; } catch (e) { /* mostra sem saldo */ }
    const short = bal !== null && bal < o.total;
    sheet(`<h3>Pagar ${money(o.total)}</h3>
      <p class="es-sub">O dinheiro sai da sua carteira e fica <b>retido</b>. O vendedor só o recebe quando introduzir o seu código, na entrega.</p>
      ${bal !== null ? `<div class="es-kv"><span>Saldo disponível</span><b>${money(bal)}</b></div>` : ''}
      ${short ? `<div class="es-note">${ico('alertTriangle', 16)}<span>Saldo insuficiente. Carregue a carteira para pagar.</span></div>
        <button class="btn btn-primary btn-block" onclick="closeModal();go('wallet.html')">Ir para a carteira</button>`
      : `<div style="margin-top:12px"><input id="es-pin" class="es-in es-in--pin" type="password" inputmode="numeric" autocomplete="off" maxlength="6" placeholder="PIN da carteira" aria-label="PIN da carteira"></div>
        <div class="es-err" id="es-err" role="alert"></div>
        <button class="btn btn-primary btn-block" id="es-go">Pagar e reter ${money(o.total)}</button>`}`);
    const go_ = document.getElementById('es-go'); if (!go_) return;
    const key = idem(); // o mesmo pedido repetido (duplo toque / rede lenta) nunca cobra duas vezes
    go_.onclick = async () => {
      const pin = document.getElementById('es-pin').value.trim(), err = document.getElementById('es-err');
      if (!/^\d{4,6}$/.test(pin)) { err.textContent = 'Introduza o seu PIN (4 a 6 dígitos).'; return; }
      go_.disabled = true; err.textContent = '';
      try {
        const r = await api.post(`/orders/${o.id}/pay`, { pin, idempotencyKey: key });
        const code = r?.data?.deliveryCode;
        changed();
        showCode(code, 'Pago. Dinheiro retido.', { ...o, escrowState: 'RETIDO' });
      } catch (e) {
        go_.disabled = false;
        const c = errCode(e);
        err.textContent = c === 'PIN_NOT_SET' ? 'Ainda não definiu o PIN da carteira. Defina-o na Carteira.' : errMsg(e);
        if (c === 'PAY_WINDOW_EXPIRED') { changed(); }
      }
    };
    setTimeout(() => { const i = document.getElementById('es-pin'); i && i.focus(); }, 120);
  }

  // ── Código do comprador ──
  async function codeSheet(o) {
    const r = await api.get(`/orders/${o.id}/delivery-code`);
    showCode(r?.data?.code, 'O seu código de entrega', o, r?.data?.deliveryDeadline);
  }
  function showCode(code, title, o, deadline) {
    const d = deadline || o.deliveryDeadline;
    // Passo deliberado: o QR/código só aparece depois de o comprador confirmar que conferiu o produto.
    // (Quem pede o código "à distância" a pretexto de confirmar está a tentar um golpe.)
    sheet(`<div class="es-ok"><i>${ico('lock', 26)}</i></div>
      <h3 style="text-align:center">${title}</h3>
      <div class="es-note">${ico('alertTriangle', 16)}<span><b>Só mostre o QR ou o código com o vendedor à sua frente e depois de conferir o produto na mão.</b> Quem o tem liberta o seu dinheiro. Nunca o envie por mensagem nem por foto.</span></div>
      ${d ? `<div class="es-kv"><span>Prazo para a entrega</span><b>${dt(d)}</b></div>` : ''}
      <button class="btn btn-primary btn-block" style="margin-top:12px" id="es-reveal">Já conferi o produto — mostrar QR</button>
      <button class="btn btn-soft btn-block" style="margin-top:8px" onclick="Bazares.Escrow.run('dispute','${o.id}','BUYER')">O produto não corresponde</button>`);
    document.getElementById('es-reveal').onclick = () => {
      let qr = ''; try { qr = window.Bazares.QR ? Bazares.QR.svg(qrPayload(o, code), { size: 230 }) : ''; } catch (e) { qr = ''; }
      sheet(`<h3 style="text-align:center">O seu código de entrega</h3>
        ${qr ? `<div style="display:flex;justify-content:center;margin:10px 0"><div style="padding:6px;background:#fff;border-radius:14px;line-height:0">${qr}</div></div><p class="es-sub" style="text-align:center">O vendedor lê este QR com a câmara da aplicação. Se não conseguir, dite-lhe os 6 dígitos:</p>` : ''}
        <div class="es-code" aria-label="Código ${String(code || '').split('').join(' ')}">${String(code || '------').split('').map((c) => `<span>${c}</span>`).join('')}</div>
        <button class="btn btn-primary btn-block" onclick="closeModal()">Fechar</button>`);
    };
  }

  // ── Vendedor introduz o código ──
  function releaseSheet(o) {
    const amt = money(o.escrowAmount || o.total);
    sheet(`<h3>Receber o dinheiro</h3>
      <p class="es-sub">Com o comprador à sua frente, <b>leia o QR dele</b> com a câmara. Ao confirmar, recebe ${amt}.</p>
      <button class="btn btn-primary btn-block" id="es-scan">${ico('qrcode', 18)} Escanear QR do comprador</button>
      <div style="text-align:center;font-size:13px;color:var(--t3);margin:14px 0 8px">ou escreve os 6 dígitos</div>
      <input id="es-code" class="es-in" inputmode="numeric" autocomplete="one-time-code" maxlength="7" placeholder="000000" aria-label="Código de 6 dígitos">
      <div class="es-err" id="es-err" role="alert"></div>
      <button class="btn btn-soft btn-block" id="es-go">Confirmar com os 6 dígitos</button>`);
    const b = document.getElementById('es-go'), inp = document.getElementById('es-code'), err = document.getElementById('es-err'), sc = document.getElementById('es-scan');
    inp.oninput = () => { inp.value = inp.value.replace(/\D/g, '').slice(0, 6); };
    const finish = async (code, btn) => {
      btn.disabled = true; err.textContent = '';
      try {
        await api.post(`/orders/${o.id}/release`, { code });
        changed();
        sheet(`<div class="es-ok"><i>${ico('check', 28, 2.6)}</i><h3>Dinheiro libertado</h3><p class="es-sub">${amt} já estão na sua carteira.</p></div><button class="btn btn-primary btn-block" onclick="closeModal()">Fechar</button>`);
      } catch (e) {
        btn.disabled = false; inp.value = '';
        const c = errCode(e);
        err.textContent = errMsg(e); // o servidor já diz as tentativas que restam / os minutos de bloqueio
        if (c === 'CODE_LOCKED' || c === 'DELIVERY_WINDOW_EXPIRED' || c === 'ORDER_IN_DISPUTE') changed();
      }
    };
    b.onclick = () => { if (inp.value.length !== 6) { err.textContent = 'O código tem 6 dígitos.'; return; } finish(inp.value, b); };
    sc.onclick = async () => {
      err.textContent = '';
      const raw = await scanQR();
      if (!raw) return;
      const p = parsePayload(raw);
      if (!p) { err.textContent = 'Este QR não é um código de entrega do Sokofy.'; return; }
      if (p.orderId !== o.id) { err.textContent = 'Este QR é de outra encomenda.'; return; }
      // Ler não liberta logo: o vendedor confirma o valor (evita libertar por engano antes de o comprador conferir).
      sheet(`<div class="es-ok"><i>${ico('qrcode', 26)}</i></div><h3 style="text-align:center">QR lido</h3>
        <p class="es-sub" style="text-align:center">Receber <b>${amt}</b> desta encomenda?<br>Confirma só se o comprador já conferiu o produto.</p>
        <div class="es-err" id="es-err" role="alert"></div>
        <button class="btn btn-primary btn-block" id="es-ok">Confirmar e receber ${amt}</button>
        <button class="btn btn-soft btn-block" style="margin-top:8px" onclick="closeModal()">Ainda não</button>`);
      const ok = document.getElementById('es-ok'), e2 = document.getElementById('es-err');
      ok.onclick = async () => {
        ok.disabled = true;
        try {
          await api.post(`/orders/${o.id}/release`, { code: p.code });
          changed();
          sheet(`<div class="es-ok"><i>${ico('check', 28, 2.6)}</i><h3>Dinheiro libertado</h3><p class="es-sub">${amt} já estão na sua carteira.</p></div><button class="btn btn-primary btn-block" onclick="closeModal()">Fechar</button>`);
        } catch (e) { ok.disabled = false; e2.textContent = errMsg(e); const c = errCode(e); if (c === 'CODE_LOCKED' || c === 'DELIVERY_WINDOW_EXPIRED' || c === 'ORDER_IN_DISPUTE') changed(); }
      };
    };
  }

  // ── listas de opções (mín. 4, como pediste para modais/menus) ──
  const optionsSheet = (title, sub, options, submitLabel, onSubmit, withText) => {
    let sel = null;
    sheet(`<h3>${title}</h3><p class="es-sub">${sub}</p>
      <div role="radiogroup">${options.map((o, i) => `<button type="button" class="es-opt" role="radio" aria-pressed="false" data-i="${i}"><span>${o[1]}</span>${ico('check', 16, 2.4)}</button>`).join('')}</div>
      ${withText ? `<textarea id="es-txt" rows="3" maxlength="1500" placeholder="${withText}" style="width:100%;box-sizing:border-box;margin-top:10px;padding:10px;border-radius:12px;border:1.5px solid var(--border,#0002);background:var(--surf);color:var(--t1)"></textarea>` : ''}
      <div class="es-err" id="es-err" role="alert"></div>
      <button class="btn btn-danger btn-block" id="es-go" disabled>${submitLabel}</button>`);
    const root = document.querySelector('.es-sheet'), go_ = document.getElementById('es-go');
    root.querySelectorAll('.es-opt').forEach((b) => {
      b.querySelector('svg').style.visibility = 'hidden';
      b.onclick = () => { sel = options[+b.dataset.i][0]; root.querySelectorAll('.es-opt').forEach((x) => { x.setAttribute('aria-pressed', 'false'); x.querySelector('svg').style.visibility = 'hidden'; }); b.setAttribute('aria-pressed', 'true'); b.querySelector('svg').style.visibility = 'visible'; go_.disabled = false; };
    });
    go_.onclick = async () => {
      const txt = withText ? document.getElementById('es-txt').value.trim() : '';
      const err = document.getElementById('es-err');
      if (withText && txt.length < 10) { err.textContent = 'Descreve o que aconteceu (mín. 10 caracteres).'; return; }
      go_.disabled = true; err.textContent = '';
      try { await onSubmit(sel, txt); } catch (e) { go_.disabled = false; err.textContent = errMsg(e); }
    };
  };

  function rejectSheet(o) {
    const opts = [['Produto esgotado', 'Produto esgotado'], ['Já vendi a outra pessoa', 'Já vendi a outra pessoa'], ['Não entrego nessa zona', 'Não entrego nessa zona'], ['Preço ou produto mudou', 'Preço ou produto mudou'], ['Outro motivo', 'Outro motivo']];
    optionsSheet('Recusar pedido', 'O comprador é avisado e o stock volta a ficar disponível.', opts, 'Recusar pedido', async (reason) => {
      await post(`/orders/${o.id}/reject`, { reason }); close(); toast('Pedido recusado.'); changed();
    });
  }

  function disputeSheet(o) {
    const opts = [['NOT_AS_DESCRIBED', 'Não é como no anúncio'], ['DAMAGED', 'Está danificado'], ['WRONG_ITEM', 'Produto errado'], ['NOT_RECEIVED', 'A outra pessoa não apareceu'], ['OTHER', 'Outro motivo']];
    optionsSheet('Abrir disputa', 'O dinheiro fica congelado até o Sokofy decidir. Ninguém o recebe entretanto.', opts, 'Abrir disputa', async (reason, description) => {
      await post(`/orders/${o.id}/dispute`, { reason, description }); close(); toast('Disputa aberta. Dinheiro congelado.'); changed();
    }, 'Explica o que aconteceu (mín. 10 caracteres)');
  }

  function cancelSheet(o, role) {
    const buyer = role === 'BUYER';
    const held = o.escrowState === 'RETIDO';
    const opts = buyer
      ? [['O produto não corresponde', 'O produto não corresponde'], ['Mudei de ideias', 'Mudei de ideias'], ['Não consigo encontrar-me com o vendedor', 'Não consigo encontrar-me'], ['Outro motivo', 'Outro motivo']]
      : [['Produto esgotado', 'Produto esgotado'], ['Não consigo encontrar-me com o comprador', 'Não consigo encontrar-me'], ['Comprador não aparece', 'Comprador não aparece'], ['Outro motivo', 'Outro motivo']];
    optionsSheet('Cancelar encomenda', held ? `O dinheiro retido (${money(o.escrowAmount)}) volta de imediato à carteira do comprador.` : 'Ainda não há dinheiro retido.', opts, 'Cancelar encomenda', async (reason) => {
      await api.patch(`/orders/${o.id}/status`, { status: 'CANCELADA', cancelReason: reason }); close(); toast(held ? 'Cancelada. Dinheiro devolvido ao comprador.' : 'Encomenda cancelada.'); changed();
    });
  }
})();
