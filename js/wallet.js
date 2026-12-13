/* ============================================================
   SOKOFY — Wallet (fluxos e ecrãs)
   Depósito (M-Pesa/e-Mola ou comprovativo), levantamento, envio, pedidos de
   dinheiro, PIN, recibos e extracto. Fala com /api/wallet/*.
   Dinheiro nunca é movido aqui: o servidor valida tudo (PIN, limites, saldo).
   Cada operação leva uma idempotencyKey — duplo toque ou repetição de rede
   não duplica o movimento.
============================================================ */
(function () {
  'use strict';

  const W = (window.Wallet = {});
  W.user = null;
  W.onChange = function () {};   // cada página define o que recarregar depois de uma operação

  const $ = (id) => document.getElementById(id);
  const uuid = () => (window.crypto && crypto.randomUUID ? crypto.randomUUID() : 'k' + Date.now().toString(36) + Math.random().toString(36).slice(2, 10));
  const digits = (v) => String(v || '').replace(/\D/g, '');
  const num = (v) => { const n = Number(String(v || '').trim().replace(/\s/g, '').replace(',', '.')); return Number.isFinite(n) ? n : NaN; };
  const money = (n) => fmtMT(n);
  const fullDate = (d) => d ? new Date(d).toLocaleString('pt-MZ', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '';

  // ─── Rótulos ───────────────────────────────────────────────────
  const TX = {
    CREDITO_DEPOSITO: 'Depósito', DEBITO_LEVANTAMENTO: 'Levantamento', TRANSFERENCIA_ENVIADA: 'Enviado',
    TRANSFERENCIA_RECEBIDA: 'Recebido', DEBITO_COMISSAO: 'Comissão paga', CREDITO_COMISSAO: 'Comissão recebida',
    AJUSTE_ADMIN: 'Ajuste', ESTORNO: 'Valor devolvido'
  };
  const TX_STATUS = { PENDENTE: ['Retido', 'b-gld'], REJEITADA: ['Rejeitada', 'b-red'], REVERTIDA: ['Revertida', 'b-blu'] };
  const DEP_STATUS = { PENDENTE: ['Em revisão', 'b-gld'], PROCESSANDO: ['A processar', 'b-blu'], APROVADO: ['Creditado', 'b-grn'], REJEITADO: ['Rejeitado', 'b-red'], FALHADA: ['Falhou', 'b-red'] };
  const WD_STATUS = { PENDENTE: ['À espera de pagamento', 'b-gld'], PAGO: ['Pago', 'b-grn'], REJEITADO: ['Rejeitado', 'b-red'], CANCELADO: ['Cancelado', 'b-blu'] };
  const REQ_STATUS = { PENDENTE: ['Pendente', 'b-gld'], PAGO: ['Pago', 'b-grn'], RECUSADO: ['Recusado', 'b-red'], CANCELADO: ['Cancelado', 'b-blu'], EXPIRADO: ['Expirado', 'b-blu'] };
  // Etiquetas de estado: mesmo sistema `.bz-tag` do resto da app (cores só por tokens)
  const BZ_TAG_OF = { 'b-gld': 'warn', 'b-red': 'bad', 'b-blu': 'info', 'b-grn': 'ok' };
  const badge = (map, s) => { const [l, c] = map[s] || [s, 'b-blu']; return `<span class="bz-tag bz-tag--${BZ_TAG_OF[c] || 'info'}">${esc(l)}</span>`; };
  W.TX_LABELS = TX;

  const ARROW = {
    IN: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><line x1="12" y1="5" x2="12" y2="19"/><polyline points="19 12 12 19 5 12"/></svg>',
    OUT: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><line x1="12" y1="19" x2="12" y2="5"/><polyline points="5 12 12 5 19 12"/></svg>',
    OK: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>',
    BAD: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>'
  };

  W.ARROW = ARROW;

  // ─── Modal ─────────────────────────────────────────────────────
  const head = (title, sub) => `<div class="modal-hd"><div style="min-width:0"><h3 style="margin:0">${title}</h3>${sub ? `<p class="wl-sub">${sub}</p>` : ''}</div><button class="modal-x" onclick="closeModal()" aria-label="Fechar">${icon('close', 18)}</button></div>`;
  const openM = (html) => {
    openModal(`<div id="wl-m">${html}</div>`);
    // Número M-Pesa/e-Mola usado por último (por conta); o perfil serve de reserva.
    try { const t = window.FormMemory?.load('wallet')?.tel; if (t) ['wd-tel', 'ww-tel'].forEach(id => { const el = document.getElementById(id); if (el && t) el.value = t; }); } catch (e) {}
  };
  document.addEventListener('input', (e) => {
    if (e.target?.id === 'wd-tel' || e.target?.id === 'ww-tel') { const t = String(e.target.value || '').replace(/\D/g, ''); if (t.length >= 9) window.FormMemory?.save('wallet', { tel: e.target.value.trim() }); }
  });
  const setM = (html) => { const m = $('wl-m'); if (m) m.innerHTML = html; };
  const mOpen = () => Boolean($('wl-m'));

  const done = (ok, title, text, extra) => `<div class="wl-done"><div class="wl-big ${ok ? 'ok' : 'bad'}">${ok ? ARROW.OK : ARROW.BAD}</div><h3>${esc(title)}</h3><p>${text || ''}</p>${extra || ''}<button class="btn btn-primary btn-block" onclick="closeModal()">Concluir</button></div>`;

  // Executa `fn` com o botão bloqueado (evita duplo toque) e erro → toast.
  async function busy(btn, fn) {
    if (!btn || btn.disabled) return;
    const html = btn.innerHTML;
    btn.disabled = true;
    btn.innerHTML = '<span class="spinner"></span>';
    try { await fn(); } catch (e) { handleErr(e); } finally { if (btn.isConnected) { btn.disabled = false; btn.innerHTML = html; } }
  }
  function handleErr(e) {
    if (e && e.code === 'PIN_NOT_SET') { toast('Defina primeiro o PIN da wallet.', 'warn'); W.openPin(); return; }
    toast(apiErrorMessage(e), 'err', 5000);
  }

  // ─── Resumo ────────────────────────────────────────────────────
  let _sum = null;
  W.summary = async function (force) {
    if (_sum && !force) return _sum;
    const d = (await api.get('/wallet/summary'))?.data;
    // Resposta sem os limites/saldo esperados: erro claro em vez de um TypeError mudo ao abrir Carregar/Levantar/Enviar.
    if (!d || typeof d !== 'object' || !d.limits || typeof d.limits !== 'object') {
      _sum = null;
      throw { ok: false, message: 'Não foi possível carregar os dados da carteira (resposta inesperada do servidor). Tente outra vez.' };
    }
    _sum = d;
    return _sum;
  };
  W.changed = function () { _sum = null; try { W.onChange(); } catch {} };

  // Campo de PIN: teclado numérico, texto escondido.
  const pinField = (id, label) => `<div class="fg"><label for="${id}">${label || 'PIN da wallet'}</label><input id="${id}" class="wl-pin" type="password" inputmode="numeric" pattern="[0-9]*" maxlength="6" autocomplete="off" placeholder="••••"></div>`;
  const onlyDigits = (el) => el && el.addEventListener('input', () => { el.value = digits(el.value).slice(0, 6); });
  const bindPins = (...ids) => ids.forEach((id) => onlyDigits($(id)));

  // Garante PIN definido e não bloqueado antes de operações de dinheiro.
  async function needPin() {
    const s = await W.summary(true);
    if (!s.hasPin) { toast('Defina o PIN da wallet para continuar.', 'info'); W.openPin(); return false; }
    if (s.pinLockedMinutes > 0) { toast(`PIN bloqueado. Tente de novo daqui a ${s.pinLockedMinutes} min.`, 'err', 5000); return false; }
    return true;
  }

  // Uma idempotencyKey por "tentativa": renova-se quando o utilizador muda os dados.
  function keyed(ids) {
    const st = { key: uuid() };
    ids.forEach((id) => { const el = $(id); if (el) el.addEventListener('input', () => { st.key = uuid(); }); });
    return st;
  }

  // ═══ PIN ═══════════════════════════════════════════════════════
  W.openPin = async function (after) {
    let has = false;
    try { has = (await W.summary(true)).hasPin; } catch (e) { return handleErr(e); }
    openM(`${head(has ? 'Alterar PIN' : 'Definir PIN', 'Protege levantamentos, envios e pagamentos')}
      ${has ? pinField('wp-cur', 'PIN actual') : ''}
      ${pinField('wp-new', has ? 'Novo PIN (4 a 6 dígitos)' : 'Escolha um PIN (4 a 6 dígitos)')}
      ${pinField('wp-new2', 'Repete o PIN')}
      <p class="wl-hint">Evita sequências fáceis como 1234 ou 1111. Nunca partilhes o seu PIN — o Sokofy nunca o pede.</p>
      <button class="btn btn-primary btn-block u-mt-16" id="wp-go">${has ? 'Guardar novo PIN' : 'Definir PIN'}</button>
      ${has ? '<button class="wl-link u-mt-16" style="display:block;margin:14px auto 0" onclick="Wallet.openPinReset()">Esqueci o PIN</button>' : ''}`);
    bindPins('wp-cur', 'wp-new', 'wp-new2');
    $('wp-go').onclick = (ev) => busy(ev.currentTarget, async () => {
      const pin = $('wp-new').value;
      if (pin !== $('wp-new2').value) return toast('Os PINs não coincidem.', 'warn');
      await api.post('/wallet/pin', { pin, ...(has && { currentPin: $('wp-cur').value }) });
      _sum = null;
      setM(done(true, has ? 'PIN alterado' : 'PIN definido', 'Já pode levantar, enviar e pagar pedidos.'));
      W.changed();
      if (typeof after === 'function') after();
    });
  };

  W.openPinReset = function () {
    openM(`${head('Repor PIN', 'Confirme com a palavra-passe da sua conta')}
      <div class="fg"><label for="wr-pass">Palavra-passe</label><input id="wr-pass" type="password" autocomplete="current-password"></div>
      ${pinField('wr-new', 'Novo PIN (4 a 6 dígitos)')}${pinField('wr-new2', 'Repete o novo PIN')}
      <button class="btn btn-primary btn-block" id="wr-go">Repor PIN</button>`);
    bindPins('wr-new', 'wr-new2');
    $('wr-go').onclick = (ev) => busy(ev.currentTarget, async () => {
      const pin = $('wr-new').value;
      if (pin !== $('wr-new2').value) return toast('Os PINs não coincidem.', 'warn');
      await api.post('/wallet/pin/reset', { password: $('wr-pass').value, pin });
      _sum = null;
      setM(done(true, 'PIN reposto', 'Use o novo PIN nas próximas operações.'));
      W.changed();
    });
  };

  // ═══ DEPÓSITO ══════════════════════════════════════════════════
  const QUICK = [100, 250, 500, 1000];
  const quickBtns = (target) => `<div class="wl-quick">${QUICK.map((v) => `<button type="button" onclick="document.getElementById('${target}').value=${v};document.getElementById('${target}').dispatchEvent(new Event('input'))">${v}</button>`).join('')}</div>`;
  const methodOf = (n) => { const d = digits(n).slice(-9); if (d.length !== 9) return null; return /^8[45]/.test(d) ? 'MPESA' : /^8[67]/.test(d) ? 'EMOLA' : null; };
  const methodName = (m) => (m === 'MPESA' ? 'M-Pesa' : m === 'EMOLA' ? 'e-Mola' : '');
  const hintMethod = (inputId, hintId) => {
    const upd = () => {
      const v = $(inputId).value, h = $(hintId);
      if (!h) return;
      const m = methodOf(v);
      h.className = 'wl-hint ' + (m ? 'ok' : (digits(v).length >= 9 ? 'err' : ''));
      h.textContent = m ? `Número ${methodName(m)}` : (digits(v).length >= 9 ? 'Use um número M-Pesa (84/85) ou e-Mola (86/87).' : '');
    };
    $(inputId).addEventListener('input', upd); upd();
  };

  W.openDeposit = async function () {
    let s;
    try { s = await W.summary(true); } catch (e) { return handleErr(e); }
    const L = s.limits, auto = s.gatewayAvailable;
    const nums = window.BAZARES_DEPOSIT_NUMBERS || {};
    const phone = digits(W.user?.phone).slice(-9);
    openM(`${head('Carregar wallet', `Mín. ${money(L.minDeposit)} · máx. ${money(L.maxDeposit)} por operação`)}
      <div class="wl-seg">${auto ? '<button class="on" data-t="stk">Automático</button>' : ''}<button class="${auto ? '' : 'on'}" data-t="man">Com comprovativo</button></div>
      ${auto ? `<div id="wd-stk">
        <div class="fg"><label for="wd-amt">Valor (MT)</label><input id="wd-amt" inputmode="decimal" placeholder="0"></div>${quickBtns('wd-amt')}
        <div class="fg"><label for="wd-tel">Número M-Pesa ou e-Mola</label><input id="wd-tel" inputmode="tel" placeholder="84xxxxxxx ou 86xxxxxxx" value="${esc(phone)}"><div id="wd-hint" class="wl-hint"></div></div>
        <button class="btn btn-primary btn-block" id="wd-go">Enviar pedido ao telemóvel</button>
        <p class="wl-hint" style="text-align:center">Vai receber um pedido no telemóvel. Introduza o PIN do M-Pesa/e-Mola para confirmar.</p>
      </div>` : ''}
      <div id="wd-man" style="${auto ? 'display:none' : ''}">
        <p class="wl-hint" style="margin:0 0 12px">${nums.MPESA || nums.EMOLA
          ? `Transfira o valor para ${nums.MPESA ? `M-Pesa <b>${esc(nums.MPESA)}</b>` : ''}${nums.MPESA && nums.EMOLA ? ' ou ' : ''}${nums.EMOLA ? `e-Mola <b>${esc(nums.EMOLA)}</b>` : ''} e depois indica abaixo o ID da transacção.`
          : 'Faça a transferência para a conta Sokofy indicada pelo suporte e depois indica abaixo o ID da transacção.'} Um administrador confirma e o saldo é creditado.</p>
        <div class="fg"><label for="wm-amt">Valor (MT)</label><input id="wm-amt" inputmode="decimal" placeholder="0"></div>
        <div class="fg"><label for="wm-met">Pagaste por</label><select id="wm-met"><option value="MPESA">M-Pesa</option><option value="EMOLA">e-Mola</option></select></div>
        <div class="fg"><label for="wm-ref">ID da transacção</label><input id="wm-ref" placeholder="Ex.: CI12AB34CD" autocapitalize="characters"></div>
        <button class="btn btn-primary btn-block" id="wm-go">Enviar para aprovação</button>
      </div>
      <button class="wl-link" style="display:block;margin:14px auto 0" onclick="Wallet.openList('deposits')">Ver os meus depósitos</button>`);

    document.querySelectorAll('.wl-seg button').forEach((b) => b.onclick = () => {
      document.querySelectorAll('.wl-seg button').forEach((x) => x.classList.toggle('on', x === b));
      if ($('wd-stk')) $('wd-stk').style.display = b.dataset.t === 'stk' ? '' : 'none';
      $('wd-man').style.display = b.dataset.t === 'man' ? '' : 'none';
    });

    if (auto) {
      hintMethod('wd-tel', 'wd-hint');
      const k = keyed(['wd-amt', 'wd-tel']);
      $('wd-go').onclick = (ev) => busy(ev.currentTarget, async () => {
        const amount = num($('wd-amt').value);
        if (!(amount > 0)) return toast('Indique o valor.', 'warn');
        const r = (await api.post('/wallet/deposit/stk', { amount, msisdn: digits($('wd-tel').value), idempotencyKey: k.key }))?.data;
        waitDeposit(r.deposit);
      });
    }
    const km = keyed(['wm-amt', 'wm-met', 'wm-ref']);
    $('wm-go').onclick = (ev) => busy(ev.currentTarget, async () => {
      const amount = num($('wm-amt').value);
      if (!(amount > 0)) return toast('Indique o valor.', 'warn');
      if (!$('wm-ref').value.trim()) return toast('Indique o ID da transacção.', 'warn');
      await api.post('/wallet/deposit/manual', { amount, method: $('wm-met').value, reference: $('wm-ref').value.trim(), idempotencyKey: km.key });
      setM(done(true, 'Enviado para aprovação', 'Vamos confirmar a transferência e creditar o saldo. Recebes uma notificação assim que estiver pronto.'));
      W.changed();
    });
  };

  // Ecrã de espera do STK push: sonda o estado até concluir, falhar ou expirar.
  function waitDeposit(dep) {
    const started = Date.now();
    setM(`<div class="wl-wait" id="wl-wait"><span class="spinner spinner-dark"></span><h3>Confirme no telemóvel</h3>
      <p>Enviámos um pedido de <b>${money(dep.amount)}</b> para o seu ${methodName(dep.method)}${dep.msisdn ? ` (${esc(dep.msisdn)})` : ''}. Introduza o PIN do ${methodName(dep.method)} para concluir.</p>
      <button class="btn btn-ghost btn-block" id="wd-cancel">Cancelar pedido</button></div>`);
    let cancelled = false;
    $('wd-cancel').onclick = (ev) => busy(ev.currentTarget, async () => {
      await api.post(`/wallet/deposit/${dep.id}/cancel`);
      cancelled = true; closeModal(); toast('Pedido cancelado.', 'info'); W.changed();
    });
    (async function poll() {
      while (!cancelled && $('wl-wait') && Date.now() - started < 7 * 60 * 1000) {
        await new Promise((r) => setTimeout(r, 4000));
        if (cancelled || !$('wl-wait')) return;
        let d;
        try { d = (await api.get(`/wallet/deposit/${dep.id}`))?.data?.deposit; } catch { continue; }
        if (!d || d.status === 'PROCESSANDO') continue;
        if (d.status === 'APROVADO') { setM(done(true, 'Saldo carregado', `${money(d.amount)} já estão na sua wallet.`)); W.changed(); }
        else { setM(done(false, 'Carregamento não concluído', esc(d.rejectReason || 'O pagamento não foi confirmado.'))); W.changed(); }
        return;
      }
      if ($('wl-wait')) setM(done(false, 'Sem confirmação', 'Não recebemos a confirmação do operador. Se já pagaste, o saldo entra automaticamente assim que chegar.'));
      W.changed();
    })();
  }

  // ═══ LEVANTAMENTO ══════════════════════════════════════════════
  W.openWithdraw = async function () {
    if (!(await needPin().catch((e) => { handleErr(e); return false; }))) return;
    let s; try { s = await W.summary(); } catch (e) { return handleErr(e); }
    const L = s.limits;
    const maxNow = Math.max(0, Math.min(s.balance, L.maxWithdraw, L.withdrawRemainingToday));
    const phone = digits(W.user?.phone).slice(-9);
    const feePct = Number.isFinite(Number(s.withdrawFeePct)) ? Number(s.withdrawFeePct) : 3;
    const opPct = Number.isFinite(Number(s.withdrawOperatorFeePct)) ? Number(s.withdrawOperatorFeePct) : 1.5;
    const feeOf = (a) => Math.round(a * feePct) / 100, opOf = (a) => Math.round(a * opPct) / 100;
    const netOf = (a) => Math.round((a - feeOf(a) - opOf(a)) * 100) / 100;
    // Tudo à vista: nada escondido. Mostra sempre as 4 linhas (com "—" até haver valor).
    const feeRows = (a) => {
      const row = (l, v, b) => `<div style="display:flex;justify-content:space-between;gap:10px;padding:5px 0;${b ? 'border-top:1px solid var(--border,#0002);margin-top:4px;padding-top:9px;font-weight:800;font-size:15px' : 'font-size:13px;color:var(--t2)'}"><span>${l}</span><span>${v}</span></div>`;
      const has = a > 0;
      return `<div style="background:var(--surf3);border-radius:12px;padding:10px 12px;margin:4px 0 2px">`
        + row('Levantamento', has ? money(a) : '—')
        + row(`Taxa de levantamento (${feePct}%)`, has ? '− ' + money(feeOf(a)) : '—')
        + row(`Taxa da operadora (${opPct}%)`, has ? '− ' + money(opOf(a)) : '—')
        + row('Dinheiro real que recebes', has ? money(netOf(a)) : '—', true) + '</div>';
    };
    openM(`${head('Levantar dinheiro', `Disponível: ${money(s.balance)}`)}
      <div class="fg"><label for="ww-amt">Valor (MT)</label><input id="ww-amt" inputmode="decimal" placeholder="0"><div class="wl-hint">Mín. ${money(L.minWithdraw)} · hoje ainda pode levantar ${money(L.withdrawRemainingToday)}</div></div>
      ${maxNow >= L.minWithdraw ? `<div class="wl-quick"><button type="button" id="ww-all">Máximo (${money(maxNow)})</button></div>` : ''}
      <div class="fg"><label for="ww-tel">Receber em (M-Pesa ou e-Mola)</label><input id="ww-tel" inputmode="tel" placeholder="84xxxxxxx ou 86xxxxxxx" value="${esc(phone)}"><div id="ww-hint" class="wl-hint"></div></div>
      ${pinField('ww-pin')}
      <div id="ww-fee" aria-live="polite"></div>
      <p class="wl-hint">O valor fica retido na wallet até o Sokofy enviar o dinheiro, e pode cancelar enquanto estiver pendente. Se cancelares, não pagas taxa.</p>
      <button class="btn btn-primary btn-block u-mt-16" id="ww-go">Pedir levantamento</button>`);
    bindPins('ww-pin'); hintMethod('ww-tel', 'ww-hint');
    const paintFee = () => { $('ww-fee').innerHTML = feeRows(num($('ww-amt').value)); };
    paintFee(); $('ww-amt').addEventListener('input', paintFee);
    if ($('ww-all')) $('ww-all').onclick = () => { $('ww-amt').value = maxNow; $('ww-amt').dispatchEvent(new Event('input')); };
    const k = keyed(['ww-amt', 'ww-tel']);
    $('ww-go').onclick = (ev) => busy(ev.currentTarget, async () => {
      let amount = num($('ww-amt').value);
      const dest = digits($('ww-tel').value), method = methodOf(dest);
      if (!(amount > 0)) return toast('Indique o valor.', 'warn');
      if (window.Mente) {
        const chk = Mente.valida.levantamento(amount, { saldo: s.balance, minimo: L.minWithdraw, maximo: L.maxWithdraw, restanteHoje: L.withdrawRemainingToday });
        if (!chk.ok) {
          // A Mente pergunta se pode acertar o valor (ex.: "Levantar 300 MT?") em vez de só recusar.
          const r = await Mente.resolver(chk, { titulo: 'Acertar o valor', pergunta: 'Quer levantar este valor?' });
          if (!r.ok) { if (!r.perguntou) toast(chk.razao, 'warn'); return; }
          amount = r.valor; $('ww-amt').value = amount;
        }
      }
      if (!method) return toast('Use um número M-Pesa (84/85) ou e-Mola (86/87).', 'warn');
      let _aviso = '';
      try {
        if (window.Mente) {
          const rk = Mente.risco.levantamento({ valor: amount, saldo: s.balance, levantamentosHoje: (L.maxWithdraw && L.withdrawRemainingToday != null && s.withdrawalsToday != null) ? s.withdrawalsToday : undefined, contaDias: W.user?.createdAt ? (Date.now() - Date.parse(W.user.createdAt)) / 86400000 : undefined });
          if (rk.accao === 'confirmar') _aviso = ' ' + rk.motivos.slice(0, 2).join(' ') + ' Confirme só se foi você a pedir.';
        }
      } catch (_) {}
      if (!(await confirmDialog(`Levantar ${money(amount)} para ${methodName(method)} ${dest}? Taxa de levantamento ${money(feeOf(amount))} + taxa da operadora ${money(opOf(amount))}: recebes ${money(netOf(amount))}.${_aviso}`, { title: 'Confirmar levantamento', confirmLabel: 'Confirmar' }))) return;
      await api.post('/wallet/withdraw', { amount, destination: dest, method, pin: $('ww-pin').value, idempotencyKey: k.key });
      setM(done(true, 'Levantamento pedido', `${money(amount)} ficaram retidos. Taxa de levantamento ${money(feeOf(amount))} + taxa da operadora ${money(opOf(amount))}: recebes ${money(netOf(amount))}, enviados para o ${methodName(method)} ${esc(dest)}. Avisamos-te quando for pago.`));
      W.changed();
    });
  };

  // ═══ DESTINATÁRIOS (envio e pedidos) ═══════════════════════════
  const userRow = (u, cls) => `<button type="button" class="${cls}" data-uid="${esc(u.id)}">${avatar(u.name, 40, u.avatarUrl)}<span class="wl-main"><b>${esc(u.name)}</b><small>${u.username ? '@' + esc(u.username) : ''}${u.phoneMasked ? ` · ${esc(u.phoneMasked)}` : ''}</small></span></button>`;

  // Procura + recentes. Chama onPick(user) quando o utilizador escolhe.
  async function recipientPicker(boxId, onPick) {
    $(boxId).innerHTML = `<div class="fg"><label for="wr-q">Para quem?</label><input id="wr-q" placeholder="@utilizador, email ou telemóvel" autocomplete="off"></div><div id="wr-res"></div><div id="wr-rec"></div>`;
    const cache = new Map();
    const bind = (root) => root.querySelectorAll('[data-uid]').forEach((b) => b.onclick = () => onPick(cache.get(b.dataset.uid)));
    try {
      const rec = (await api.get('/wallet/recipients/recent'))?.data?.users || [];
      if (rec.length && $('wr-rec')) {
        rec.forEach((u) => cache.set(u.id, u));
        $('wr-rec').innerHTML = `<p class="wl-hint" style="margin:6px 0">Recentes</p><div class="wl-recents">${rec.map((u) => `<button type="button" data-uid="${esc(u.id)}">${avatar(u.name, 48, u.avatarUrl)}<small>${esc(u.name.split(' ')[0])}</small></button>`).join('')}</div>`;
        bind($('wr-rec'));
      }
    } catch { /* recentes são opcionais */ }
    let t = null, seq = 0;
    $('wr-q').addEventListener('input', () => {
      clearTimeout(t);
      const q = $('wr-q').value.trim();
      if (q.length < 3) { $('wr-res').innerHTML = ''; return; }
      t = setTimeout(async () => {
        const my = ++seq;
        try {
          const users = (await api.get('/wallet/recipients/search', { q }))?.data?.users || [];
          if (my !== seq || !$('wr-res')) return;
          users.forEach((u) => cache.set(u.id, u));
          $('wr-res').innerHTML = users.length ? users.map((u) => userRow(u, 'wl-recip')).join('') : '<p class="wl-hint">Ninguém encontrado. Pesquisa pelo @utilizador, email completo ou número de telemóvel.</p>';
          bind($('wr-res'));
        } catch (e) { if ($('wr-res')) $('wr-res').innerHTML = `<p class="wl-hint err">${esc(apiErrorMessage(e))}</p>`; }
      }, 350);
    });
  }

  const pickedBox = (u) => `<div class="wl-picked">${avatar(u.name, 40, u.avatarUrl)}<span class="wl-main"><b>${esc(u.name)}</b><small>${u.username ? '@' + esc(u.username) : ''}</small></span><button class="wl-link" id="wp-change">Alterar</button></div>`;

  // ═══ ENVIAR ════════════════════════════════════════════════════
  W.openTransfer = async function (preUser) {
    if (!(await needPin().catch((e) => { handleErr(e); return false; }))) return;
    let s; try { s = await W.summary(); } catch (e) { return handleErr(e); }
    openM(`${head('Enviar dinheiro', `Disponível: ${money(s.balance)}`)}<div id="wt-body"></div>`);
    const step2 = (u) => {
      $('wt-body').innerHTML = `${pickedBox(u)}
        <div class="fg"><label for="wt-amt">Valor (MT)</label><input id="wt-amt" inputmode="decimal" placeholder="0"><div class="wl-hint">Hoje ainda pode enviar ${money(s.limits.transferRemainingToday)}</div></div>
        <div class="fg"><label for="wt-note">Nota (opcional)</label><input id="wt-note" maxlength="80" placeholder="Ex.: almoço"></div>
        ${pinField('wt-pin')}
        <button class="btn btn-primary btn-block" id="wt-go">Enviar</button>`;
      bindPins('wt-pin');
      $('wp-change').onclick = step1;
      const k = keyed(['wt-amt', 'wt-note']);
      $('wt-go').onclick = (ev) => busy(ev.currentTarget, async () => {
        const amount = num($('wt-amt').value);
        if (!(amount > 0)) return toast('Indique o valor.', 'warn');
        if (!(await confirmDialog(`Enviar ${money(amount)} para ${u.name}?`, { title: 'Confirmar envio', confirmLabel: 'Enviar' }))) return;
        const r = (await api.post('/wallet/transfer', { toUserId: u.id, amount, note: $('wt-note').value.trim(), pin: $('wt-pin').value, idempotencyKey: k.key }))?.data;
        setM(done(true, 'Enviado', `Enviaste <b>${money(r.amount)}</b> para ${esc(r.recipient.name)}.<br>Saldo: ${money(r.balance)}`));
        W.changed();
      });
    };
    const step1 = () => recipientPicker('wt-body', step2);
    preUser ? step2(preUser) : step1();
  };

  // ═══ PEDIR DINHEIRO ════════════════════════════════════════════
  W.openRequestMoney = function (preUser) {
    openM(`${head('Pedir dinheiro', 'A pessoa recebe o pedido e decide se paga')}<div id="wq-body"></div>`);
    const step2 = (u) => {
      $('wq-body').innerHTML = `${pickedBox(u)}
        <div class="fg"><label for="wq-amt">Valor (MT)</label><input id="wq-amt" inputmode="decimal" placeholder="0"></div>
        <div class="fg"><label for="wq-note">Para quê? (opcional)</label><input id="wq-note" maxlength="80" placeholder="Ex.: metade da conta"></div>
        <button class="btn btn-primary btn-block" id="wq-go">Enviar pedido</button>`;
      $('wp-change').onclick = step1;
      $('wq-go').onclick = (ev) => busy(ev.currentTarget, async () => {
        const amount = num($('wq-amt').value);
        if (!(amount > 0)) return toast('Indique o valor.', 'warn');
        await api.post('/wallet/requests', { payerId: u.id, amount, note: $('wq-note').value.trim() });
        setM(done(true, 'Pedido enviado', `${esc(u.name)} foi avisado(a). O pedido expira em 72 horas.`));
        W.changed();
      });
    };
    const step1 = () => recipientPicker('wq-body', step2);
    preUser ? step2(preUser) : step1();
  };

  W.payRequest = async function (id) {
    if (!(await needPin().catch((e) => { handleErr(e); return false; }))) return;
    let r;
    try { r = (await api.get('/wallet/requests', { box: 'received', limit: 50 }))?.data?.items?.find((x) => x.id === id); } catch (e) { return handleErr(e); }
    if (!r || r.status !== 'PENDENTE') { toast('Este pedido já não está pendente.', 'info'); return W.changed(); }
    openM(`${head('Pagar pedido', esc(r.requester?.name || ''))}
      <div class="wl-receipt-amt out">${money(r.amount)}</div>
      ${r.note ? `<p class="wl-sub" style="text-align:center">“${esc(r.note)}”</p>` : ''}
      ${pinField('wy-pin')}
      <button class="btn btn-primary btn-block" id="wy-go">Pagar ${money(r.amount)}</button>`);
    bindPins('wy-pin');
    $('wy-go').onclick = (ev) => busy(ev.currentTarget, async () => {
      await api.post(`/wallet/requests/${id}/pay`, { pin: $('wy-pin').value });
      setM(done(true, 'Pedido pago', `Enviaste ${money(r.amount)} para ${esc(r.requester?.name || '')}.`));
      W.changed();
    });
  };

  W.closeRequest = async function (id, mode) {
    const decline = mode === 'decline';
    if (!(await confirmDialog(decline ? 'Recusar este pedido?' : 'Cancelar este pedido?', { title: decline ? 'Recusar' : 'Cancelar', confirmLabel: 'Sim' }))) return;
    try { await api.post(`/wallet/requests/${id}/${decline ? 'decline' : 'cancel'}`); toast(decline ? 'Pedido recusado.' : 'Pedido cancelado.', 'info'); W.changed(); if (mOpen()) W.openList('requests'); } catch (e) { handleErr(e); }
  };

  // ═══ LISTAS (depósitos, levantamentos, pedidos) ════════════════
  W.openList = async function (kind) {
    const titles = { deposits: 'Os meus depósitos', withdrawals: 'Os meus levantamentos', requests: 'Pedidos de dinheiro' };
    openM(`${head(titles[kind])}<div id="wl-list"><div class="loading-state-lg"><span class="spinner spinner-dark"></span></div></div>`);
    try {
      if (kind === 'requests') {
        const [rec, sent] = await Promise.all([api.get('/wallet/requests', { box: 'received', limit: 20 }), api.get('/wallet/requests', { box: 'sent', limit: 20 })]);
        const R = (x, mine) => `<div class="wl-row" style="cursor:default;flex-wrap:wrap">
          <span class="wl-ic ${mine ? 'in' : 'out'}">${mine ? ARROW.IN : ARROW.OUT}</span>
          <span class="wl-main"><b>${mine ? esc(x.payer?.name || '') : esc(x.requester?.name || '')}</b><small>${fullDate(x.createdAt)} · ${badge(REQ_STATUS, x.status)}${x.note ? ` · ${esc(x.note)}` : ''}</small></span>
          <span class="wl-amt ${mine ? 'in' : 'out'}">${money(x.amount)}</span>
          ${x.status === 'PENDENTE' ? `<span style="flex-basis:100%;display:flex;gap:8px;justify-content:flex-end">${mine
            ? `<button class="btn btn-ghost btn-sm" onclick="Wallet.closeRequest('${x.id}','cancel')">Cancelar</button>`
            : `<button class="btn btn-ghost btn-sm" onclick="Wallet.closeRequest('${x.id}','decline')">Recusar</button><button class="btn btn-primary btn-sm" onclick="Wallet.payRequest('${x.id}')">Pagar</button>`}</span>` : ''}</div>`;
        const a = rec.data.items || [], b = sent.data.items || [];
        $('wl-list').innerHTML = (a.length || b.length)
          ? `${a.length ? `<h4 class="u-mb-6">Para pagar</h4><div class="wl-list">${a.map((x) => R(x, false)).join('')}</div>` : ''}${b.length ? `<h4 class="u-mb-6 u-mt-16">Que fiz</h4><div class="wl-list">${b.map((x) => R(x, true)).join('')}</div>` : ''}`
          : '<p class="wl-hint" style="text-align:center;padding:24px 0">Ainda não há pedidos.</p>';
        return;
      }
      const res = (await api.get(kind === 'deposits' ? '/wallet/deposits' : '/wallet/withdrawals', { limit: 30 }))?.data;
      const items = res.items || [];
      $('wl-list').innerHTML = items.length ? `<div class="wl-list">${items.map((x) => {
        const isDep = kind === 'deposits';
        const st = badge(isDep ? DEP_STATUS : WD_STATUS, x.status);
        const canCancel = isDep ? (x.status === 'PENDENTE' || x.status === 'PROCESSANDO') : x.status === 'PENDENTE';
        return `<div class="wl-row" style="cursor:default;flex-wrap:wrap"><span class="wl-ic ${isDep ? 'in' : 'out'}">${isDep ? ARROW.IN : ARROW.OUT}</span>
          <span class="wl-main"><b>${methodName(x.method)}${x.destination ? ' ' + esc(x.destination) : ''}${x.msisdn ? ' ' + esc(x.msisdn) : ''}</b><small>${fullDate(x.createdAt)} · ${st}</small>${x.rejectReason ? `<small style="color:var(--red)">${esc(x.rejectReason)}</small>` : ''}</span>
          <span class="wl-amt ${isDep ? 'in' : 'out'}">${money(x.amount)}</span>
          ${canCancel ? `<span style="flex-basis:100%;text-align:right"><button class="btn btn-ghost btn-sm" onclick="Wallet.cancelItem('${kind}','${x.id}')">Cancelar</button></span>` : ''}</div>`;
      }).join('')}</div>` : '<p class="wl-hint" style="text-align:center;padding:24px 0">Sem registos.</p>';
    } catch (e) { $('wl-list').innerHTML = `<p class="wl-hint err">${esc(apiErrorMessage(e))}</p>`; }
  };

  W.cancelItem = async function (kind, id) {
    const dep = kind === 'deposits';
    if (!(await confirmDialog(dep ? 'Cancelar este depósito?' : 'Cancelar este levantamento? O valor volta ao seu saldo.', { title: 'Cancelar', confirmLabel: 'Cancelar' }))) return;
    try {
      await api.post(dep ? `/wallet/deposit/${id}/cancel` : `/wallet/withdraw/${id}/cancel`);
      toast(dep ? 'Depósito cancelado.' : 'Levantamento cancelado e valor devolvido.', 'ok');
      W.changed();
      if (mOpen() && $('wl-list')) W.openList(kind); else closeModal();
    } catch (e) { handleErr(e); }
  };

  // ═══ MOVIMENTOS, RECIBO ════════════════════════════════════════
  W.txRow = function (t) {
    const dir = t.direction === 'IN' ? 'in' : t.direction === 'OUT' ? 'out' : 'neu';
    const st = TX_STATUS[t.status] ? badge(TX_STATUS, t.status) : '';
    return `<button type="button" class="wl-row" onclick="Wallet.openReceipt('${t.id}')">
      <span class="wl-ic ${dir}">${dir === 'neu' ? icon('wallet', 18) : (dir === 'in' ? ARROW.IN : ARROW.OUT)}</span>
      <span class="wl-main"><b>${esc(t.description)}</b><small>${fmtDate(t.createdAt)} · ${esc(TX[t.type] || t.type)}${st ? ' · ' + st : ''}</small></span>
      <span class="wl-amt ${dir}">${dir === 'out' ? '−' : dir === 'in' ? '+' : ''}${money(t.amount)}<small>${money(t.balanceAfter)}</small></span></button>`;
  };
  W.txList = (txs, empty) => txs && txs.length ? `<div class="wl-list">${txs.map(W.txRow).join('')}</div>` : `<p class="wl-hint" style="text-align:center;padding:28px 0">${empty || 'Sem movimentos ainda.'}</p>`;

  W.openReceipt = async function (id) {
    openM(`${head('Recibo')}<div class="loading-state-lg"><span class="spinner spinner-dark"></span></div>`);
    try {
      const r = (await api.get(`/wallet/transactions/${id}`))?.data;
      const t = r.transaction, dir = t.direction === 'IN' ? 'in' : t.direction === 'OUT' ? 'out' : '';
      const kv = [['Estado', TX_STATUS[t.status] ? TX_STATUS[t.status][0] : 'Concluído'], ['Tipo', TX[t.type] || t.type], ['Data', fullDate(t.createdAt)]];
      if (r.counterparty) kv.push([dir === 'in' ? 'De' : 'Para', esc(r.counterparty.name) + (r.counterparty.username ? ` (@${esc(r.counterparty.username)})` : '')]);
      if (r.deposit) kv.push(['Método', methodName(r.deposit.method)], ['Estado do depósito', (DEP_STATUS[r.deposit.status] || [r.deposit.status])[0]]);
      if (r.withdrawal) kv.push(['Destino', `${methodName(r.withdrawal.method)} ${esc(r.withdrawal.destination || '')}`], ['Estado do levantamento', (WD_STATUS[r.withdrawal.status] || [r.withdrawal.status])[0]]);
      if (r.withdrawal && (r.withdrawal.fee > 0 || r.withdrawal.operatorFee > 0)) kv.push(['Taxa de levantamento', money(r.withdrawal.fee)], ['Taxa da operadora', money(r.withdrawal.operatorFee)], ['Dinheiro real recebido', money(r.withdrawal.netAmount)]);
      kv.push(['Saldo após', money(t.balanceAfter)], ['Código', r.code]);
      const cancelable = r.withdrawal && r.withdrawal.status === 'PENDENTE';
      setM(`${head('Recibo', esc(t.description))}
        <div class="wl-receipt-amt ${dir}">${dir === 'out' ? '−' : dir === 'in' ? '+' : ''}${money(t.amount)}</div>
        <div class="wl-kv">${kv.map(([k, v]) => `<div><span>${k}</span><b>${v}</b></div>`).join('')}</div>
        ${r.withdrawal?.rejectReason ? `<p class="wl-hint err">${esc(r.withdrawal.rejectReason)}</p>` : ''}
        ${cancelable ? `<button class="btn btn-danger btn-block u-mb-8" onclick="Wallet.cancelItem('withdrawals','${r.withdrawal.id}')">Cancelar levantamento</button>` : ''}
        <button class="btn btn-ghost btn-block u-mb-8" id="wrc-copy">Copiar código</button>
        <button class="btn btn-ghost btn-block" id="wrc-share">Partilhar recibo</button>`);
      if ($('wrc-copy')) $('wrc-copy').onclick = async () => {
        try { await navigator.clipboard.writeText(String(r.code)); toast('Código copiado.', 'ok'); }
        catch { toast('Não foi possível copiar. Código: ' + r.code, 'warn', 5000); }
      };
      if ($('wrc-share')) $('wrc-share').onclick = () => { closeModal(); openShareSheet('TEXT', String(r.code), { title: 'Recibo Sokofy', text: `Sokofy — ${TX[t.type] || t.type}: ${dir === 'out' ? '−' : '+'}${t.amount} MT em ${fullDate(t.createdAt)}. Código ${r.code}.`, url: location.origin, allowRepost: false }); };
    } catch (e) { setM(`${head('Recibo')}<p class="wl-hint err">${esc(apiErrorMessage(e))}</p>`); }
  };

  // Extracto em CSV (com os filtros actuais).
  W.exportCsv = async function (filters) {
    try {
      await api.get('/wallet/summary');   // renova o token se tiver expirado
      await api.download('/wallet/statement/export', filters, `extracto-bazares-${new Date().toISOString().slice(0, 10)}.csv`);
      toast('Extracto descarregado.', 'ok');
    } catch (e) { handleErr(e); }
  };
})();
