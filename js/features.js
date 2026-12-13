/* ============================================================
   SOKOFY — Funções extra (ecrãs para os endpoints que ainda não tinham UI)
   Usado por mais.html. Cada secção liga-se a Bazares.Endpoints.
   Motor declarativo: { id, title, role, load, items?, kv?, name, sub, badge, actions, create, toolbar }
============================================================ */
'use strict';
(function () {
  const E = () => Bazares.Endpoints;
  const mt = (n) => Number(n || 0).toLocaleString('pt-MZ', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' MT';
  const arr = (d) => { if (Array.isArray(d)) return d; for (const k in (d || {})) if (Array.isArray(d[k])) return d[k]; return []; };
  const iso = (v) => (v ? new Date(v).toISOString() : undefined);
  const dt = (v) => (v ? fmtDate(v) + ' ' + fmtTime(v) : '');
  const first = (...v) => v.find((x) => x !== undefined && x !== null && x !== '');
  const num = (v) => (v === '' || v === undefined ? undefined : Number(v));

  // ── Formulário em modal ───────────────────────────────────────
  // fields: [{k,l,t:'text|number|textarea|select|check|date',o:[],req,ph}]
  function form(title, fields, init, run, after) {
    const ERR = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9.5"/><line x1="12" y1="8" x2="12" y2="12.5"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>';
    const isPhone = (x) => /phone|telefone|whatsapp/i.test(x.k);
    // Formulários novos: repõe os campos marcados m:1 (telefone, cidade…) da última vez
    const memKey = 'form:' + title;
    const mem = init ? {} : Object.assign({}, window.Session?.user?.phone ? { phone: window.Session.user.phone } : {}, window.FormMemory?.load(memKey) || {});
    const err = '<div class="fm-err">' + ERR + '<span></span></div>';
    const f = (x) => {
      if (x.sec) return `<div class="fm-sec">${esc(x.sec)}</div>`;
      const v = init?.[x.k] ?? (init ? undefined : mem[x.k]);
      const id = 'ff-' + x.k;
      if (x.t === 'check') return `<label class="fm-check" for="${id}"><span>${esc(x.l)}</span><span class="switch"><input type="checkbox" id="${id}" ${v ? 'checked' : ''}><span class="switch__track"></span><span class="switch__thumb"></span></span></label>`;
      const lab = `<label for="${id}">${esc(x.l)}${x.req ? ' *' : ' <span class="fm-opt">(opcional)</span>'}</label>`;
      const hint = x.h ? `<div class="fm-hint">${esc(x.h)}</div>` : '';
      let ctl;
      if (x.t === 'textarea') ctl = `<textarea class="input" id="${id}" rows="3" ${x.max ? `maxlength="${x.max}"` : ''} placeholder="${esc(x.ph || '')}">${esc(v || '')}</textarea>` + (x.max ? `<div class="fm-count" data-for="${id}">${String(v || '').length}/${x.max}</div>` : '');
      else if (x.t === 'select') ctl = `<select class="input" id="${id}">${x.o.map((o) => `<option value="${esc(o)}" ${o === v ? 'selected' : ''}>${esc(o)}</option>`).join('')}</select>`;
      else if (isPhone(x)) ctl = `<div class="fm-prefix"><span>+258</span><input class="input" id="${id}" type="tel" inputmode="tel" autocomplete="tel" value="${esc(String(v ?? '').replace(/^\+?258\s*/, ''))}" placeholder="${esc(x.ph || '84 676 1897')}"></div>`;
      else {
        if (x.t === 'date') {
          // Data e hora com os componentes da app (calendário próprio + lista de horas), nunca o selector do sistema
          const d = v ? new Date(v) : null, pad = (n) => String(n).padStart(2, '0');
          const dv = d ? d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) : '';
          const tv = d ? pad(d.getHours()) + ':' + (d.getMinutes() >= 30 ? '30' : '00') : '23:30';
          const slots = Array.from({ length: 48 }, (_, i) => pad(Math.floor(i / 2)) + ':' + (i % 2 ? '30' : '00'));
          ctl = `<div class="fm-dt"><input id="${id}" type="date" value="${dv}"><select id="${id}-t" aria-label="Hora">${slots.map((t) => `<option value="${t}" ${t === tv ? 'selected' : ''}>${t}</option>`).join('')}</select></div>`;
        } else {
        const type = x.t === 'number' ? 'number' : 'text';
        ctl = `<input class="input" id="${id}" type="${type}" ${x.t === 'number' ? 'step="any" min="0" inputmode="decimal"' : 'autocomplete="off"'} value="${esc(String(v ?? ''))}" placeholder="${esc(x.ph || '')}">`;
        }
      }
      return `<div class="fg" data-k="${esc(x.k)}">${lab}${ctl}${hint}${err}</div>`;
    };
    const close = '<svg class="ico-inline" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>';
    openModal(`<div class="modal-hd"><h3>${esc(title)}</h3><button class="modal-x" onclick="closeModal()" aria-label="Fechar">${close}</button></div>
      <div class="fm-body" id="ff-body">${fields.map(f).join('')}</div>
      <div class="fm-foot"><button type="button" class="btn btn-ghost" onclick="closeModal()">Cancelar</button><button type="button" class="btn btn-primary u-flex1" id="ff-ok">Guardar</button></div>`);
    const body = document.getElementById('ff-body');
    const setErr = (x, msg) => { const fg = document.getElementById('ff-' + x.k)?.closest('.fg'); if (!fg) return; fg.classList.toggle('has-err', !!msg); fg.querySelector('.fm-err span').textContent = msg || ''; };
    const read = (x) => {
      const el = document.getElementById('ff-' + x.k); if (!el) return undefined;
      if (x.t === 'check') return el.checked;
      if (x.t === 'number') return num(el.value);
      if (x.t === 'date') { if (!el.value) return undefined; const hh = document.getElementById('ff-' + x.k + '-t')?.value || '00:00'; return new Date(el.value + 'T' + hh + ':00').toISOString(); }
      const t = el.value.trim();
      if (isPhone(x)) return t === '' ? undefined : t;
      return t === '' ? undefined : t;
    };
    const check = (x) => {
      if (x.sec || x.t === 'check') return true;
      const v = read(x), empty = v === undefined || v === '' || (x.t === 'number' && (v === null || Number.isNaN(v)));
      if (x.req && empty) { setErr(x, 'Este campo é obrigatório.'); return false; }
      if (!empty && x.t === 'number' && v < 0) { setErr(x, 'Indique um valor igual ou superior a 0.'); return false; }
      if (!empty && x.k === 'code' && (String(v).length < 3 || String(v).length > 24)) { setErr(x, 'Use entre 3 e 24 caracteres.'); return false; }
      if (!empty && isPhone(x) && !/^8\d{8}$/.test(String(v).replace(/\D/g, '').replace(/^258/, ''))) { setErr(x, 'Número inválido. Exemplo: 84 676 1897.'); return false; }
      setErr(x, ''); return true;
    };
    body.addEventListener('input', (e) => {
      const x = fields.find((y) => 'ff-' + y.k === e.target.id); if (!x) return;
      const cnt = body.querySelector(`.fm-count[data-for="${e.target.id}"]`); if (cnt) cnt.textContent = e.target.value.length + '/' + x.max;
      if (e.target.closest('.fg.has-err')) check(x);
    });
    body.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.tagName === 'INPUT' && e.target.type !== 'checkbox') { e.preventDefault(); document.getElementById('ff-ok').click(); } });
    document.getElementById('ff-ok').onclick = async () => {
      const out = {}; let first = null;
      for (const x of fields) { if (!check(x) && !first) first = x; }
      if (first) { document.getElementById('ff-' + first.k)?.focus(); toast('Reveja os campos assinalados.', 'warn'); return; }
      for (const x of fields) { if (x.sec) continue; const v = read(x); if (v !== undefined && !(x.t === 'number' && Number.isNaN(v))) out[x.k] = v; }
      const btn = document.getElementById('ff-ok'); setLoading(btn, true);
      try { const r = await run(out); if (!init) { const m = {}; fields.forEach((x) => { if (x.m && out[x.k] != null) m[x.k] = out[x.k]; }); if (Object.keys(m).length) window.FormMemory?.save(memKey, m); } closeModal(); toast(r?.message || 'Guardado.', 'ok'); after && after(); }
      catch (e) { setLoading(btn, false); toast(apiErrorMessage(e), 'err'); }
    };
    Bazares.pageTimeout.set(() => body.querySelector('input:not([type=hidden]),textarea')?.focus({ preventScroll: true }), 250);
  }

  const A = {   // campos reutilizáveis
    address: [
      { k: 'label', l: 'Nome da morada (ex.: Casa)', req: 1 }, { k: 'recipientName', l: 'Quem recebe', req: 1 },
      { k: 'phone', l: 'Telefone', req: 1, m: 1 }, { k: 'line', l: 'Rua / bairro / referência', req: 1, h: 'Inclua um ponto de referência para o estafeta.' },
      { k: 'city', l: 'Cidade', m: 1 }, { k: 'notes', l: 'Notas para o estafeta' }, { k: 'isDefault', l: 'Usar como predefinida', t: 'check' }
    ],
    coupon: [
      { k: 'code', l: 'Código do cupão', req: 1, h: 'Entre 3 e 24 caracteres, por exemplo BEMVINDO10.' }, { k: 'type', l: 'Tipo', t: 'select', o: ['PERCENT', 'FIXED'], req: 1 },
      { k: 'value', l: 'Valor (% ou MT)', t: 'number', req: 1 }, { k: 'description', l: 'Descrição' },
      { k: 'minOrderAmount', l: 'Compra mínima (MT)', t: 'number' }, { k: 'maxDiscount', l: 'Desconto máximo (só %)', t: 'number' },
      { k: 'usageLimit', l: 'Limite total de usos', t: 'number' }, { k: 'perUserLimit', l: 'Usos por cliente', t: 'number' },
      { k: 'firstOrderOnly', l: 'Só primeira compra', t: 'check' }, { k: 'expiresAt', l: 'Validade', t: 'date' }
    ],
    zone: [
      { k: 'name', l: 'Zona (ex.: Maputo Cidade)', req: 1 }, { k: 'fee', l: 'Taxa de entrega (MT)', t: 'number', req: 1 },
      { k: 'freeAbove', l: 'Grátis acima de (MT)', t: 'number' }, { k: 'etaDays', l: 'Dias de entrega', t: 'number' },
      { k: 'active', l: 'Activa', t: 'check' }
    ],
    banner: [
      { k: 'title', l: 'Título', req: 1 }, { k: 'subtitle', l: 'Subtítulo' }, { k: 'imageUrl', l: 'URL da imagem (https)', req: 1 },
      { k: 'placement', l: 'Onde', t: 'select', o: ['HOME_TOP', 'HOME_MID', 'EXPLORE', 'CHECKOUT'] },
      { k: 'audience', l: 'Para quem', t: 'select', o: ['ALL', 'BUYER', 'SELLER'] },
      { k: 'linkType', l: 'Tipo de link', t: 'select', o: ['NONE', 'PRODUCT', 'BAZAR', 'CATEGORY', 'URL'] }, { k: 'linkValue', l: 'Valor do link' },
      { k: 'position', l: 'Posição', t: 'number' }, { k: 'startsAt', l: 'Início', t: 'date' }, { k: 'endsAt', l: 'Fim', t: 'date' }, { k: 'active', l: 'Activo', t: 'check' }
    ]
  };

  const ask = (msg, fn) => async () => { if (await confirmDialog(msg)) return fn(); };
  const sub = (...p) => p.filter(Boolean).join(' · ');

  // ── Secções ──────────────────────────────────────────────────
  const S = [
    // ═══ COMPRADOR ═══
    { id: 'addr', role: 'any', title: 'Moradas', load: () => E().addresses.list(),
      name: (i) => i.label + (i.isDefault ? ' ★' : ''), sub: (i) => sub(i.recipientName, i.phone, i.line, i.city),
      actions: (i, r) => [
        !i.isDefault && { l: 'Predefinida', fn: () => E().addresses.postDefault(i.id) },
        { l: 'Editar', fn: () => form('Editar morada', A.address, i, (b) => E().addresses.update(i.id, b), r) },
        { l: 'Apagar', danger: 1, fn: ask('Apagar esta morada?', () => E().addresses.remove(i.id)) }],
      create: { l: '+ Nova morada', fields: A.address, run: (b) => E().addresses.create(b) } },

    { id: 'disp', role: 'any', title: 'As minhas disputas', load: () => E().disputes.getMine(),
      name: (i) => `#${String(i.orderId || i.id).slice(0, 8)} — ${i.reason}`, sub: (i) => sub(i.status, dt(i.createdAt), i.sellerResponse && 'Vendedor respondeu'), badge: (i) => i.status,
      actions: (i) => [{ l: 'Detalhe', view: () => E().disputes.getById(i.id) },
        /OPEN|AWAITING|PENDING/.test(i.status || '') && { l: 'Cancelar', danger: 1, fn: ask('Cancelar a disputa?', () => E().disputes.postCancel(i.id)) }],
      toolbar: [{ l: 'Abrir disputa…', fn: (r) => form('Abrir disputa', [
        { k: 'orderId', l: 'ID da encomenda', req: 1 },
        { k: 'reason', l: 'Motivo', t: 'select', o: ['NOT_RECEIVED', 'NOT_AS_DESCRIBED', 'DAMAGED', 'WRONG_ITEM', 'OTHER'], req: 1 },
        { k: 'description', l: 'Descreve o problema (mín. 10)', t: 'textarea', req: 1 }],
        null, (b) => { const { orderId, ...rest } = b; return E().orders.postDispute(orderId, rest); }, r) }] },

    { id: 'inst', role: 'any', title: 'Compras em prestações', load: () => E().installments.list(),
      name: (i) => `Plano #${String(i.id).slice(0, 8)}`, sub: (i) => sub(i.status, i.total != null && mt(i.total), i.autoPay ? 'Débito automático' : ''), badge: (i) => i.status,
      actions: (i, r) => [{ l: 'Detalhe', view: () => E().installments.getById(i.id) },
        { l: 'Pagar', fn: () => form('Pagar parcela', [{ k: 'pin', l: 'PIN da wallet', req: 1 }], null, (b) => E().installments.postPay(i.id, b), r) },
        { l: i.autoPay ? 'Desligar débito auto.' : 'Ligar débito auto.', fn: () => E().installments.putAutopay(i.id, { enabled: !i.autoPay }) },
        { l: 'Repetir reembolso', fn: () => E().installments.postRefundRetry(i.id) }],
      toolbar: [{ l: 'Próximas parcelas', view: () => E().installments.getUpcoming({ days: 60 }) }] },

    { id: 'tick', role: 'any', title: 'Suporte', load: () => E().support.getTickets(),
      name: (i) => i.subject, sub: (i) => sub(i.category, i.status, dt(i.updatedAt || i.createdAt)), badge: (i) => i.status,
      actions: (i, r) => [{ l: 'Abrir conversa', view: () => E().support.getTicketsById(i.id) },
        { l: 'Responder', fn: () => form('Responder', [{ k: 'message', l: 'Mensagem', t: 'textarea', req: 1 }], null, (b) => E().support.postTicketsMessages(i.id, b), r) },
        i.status !== 'CLOSED' && { l: 'Fechar', fn: ask('Fechar este pedido?', () => E().support.postTicketsClose(i.id)) }],
      create: { l: '+ Novo pedido', fields: [{ k: 'subject', l: 'Assunto (mín. 4)', req: 1 },
        { k: 'category', l: 'Categoria', t: 'select', o: ['ORDER', 'PAYMENT', 'ACCOUNT', 'PRODUCT', 'TECHNICAL', 'OTHER'] },
        { k: 'orderId', l: 'ID da encomenda (opcional)' }, { k: 'message', l: 'Mensagem', t: 'textarea', req: 1 }], run: (b) => E().support.postTickets(b) } },

    { id: 'again', role: 'any', title: 'Comprar de novo', load: () => E().orders.getBuyAgain(),
      name: (i) => first(i.title, i.name, i.product?.title, i.id), sub: (i) => sub(i.price != null && mt(i.price), i.bazarName),
      actions: (i) => [{ l: 'Ver produto', go: `product.html?id=${i.productId || i.id}` }] },

    { id: 'deals', role: 'any', title: 'Ofertas e promoções', load: () => E().products.getDeals({ limit: 30 }),
      name: (i) => first(i.title, i.name), sub: (i) => sub(i.salePrice != null && mt(i.salePrice), i.price != null && 'antes ' + mt(i.price)),
      actions: (i) => [{ l: 'Ver', go: `product.html?id=${i.id}` }] },

    { id: 'recent', role: 'any', title: 'Vistos recentemente', note: 'Os produtos que consultou recentemente, para voltar a eles rapidamente.',
      toolbar: [{ l: 'Limpar tudo', fn: async (r) => { if (!(await confirmDialog('Limpar o histórico de produtos vistos?'))) return; bzRvClear(); try { await E().users.delMeRecentlyViewed(); } catch (e) {} toast('Histórico limpo.', 'ok'); r(); } }],
      custom: async (body, reload) => {
        let list = [];
        try { list = await bzRvList(); } catch (e) {}
        if (!list.length) {
          body.innerHTML = emptyHtml('clock', 'Ainda não consultou nenhum produto', 'Quando abrir um produto, ele aparece aqui para poder voltar a consultá-lo.', `<button class="btn btn-primary btn-sm" onclick="go('explorar.html')">Explorar produtos</button>`);
          return;
        }
        body.innerHTML = `<div class="rv-grid">${list.map((p) => {
          const price = p.salePrice != null && Number(p.salePrice) > 0 ? p.salePrice : p.price;
          const was = p.salePrice != null && Number(p.salePrice) > 0 && p.price != null ? p.price : p.originalPrice;
          return `<div class="rv-card" data-id="${esc(p.id)}" role="link" tabindex="0">
            <div class="rv-img">${p.image ? `<img src="${esc(cldImg(p.image, 360))}" alt="" loading="lazy" decoding="async">` : `<span class="rv-ph">${icon('box', 30, 1.5)}</span>`}
              <button type="button" class="rv-x" data-rm="${esc(p.id)}" aria-label="Remover dos vistos">${icon('close', 14, 2.4)}</button></div>
            <div class="rv-b"><div class="rv-t">${esc(p.title || 'Produto')}</div>
              ${p.bazarName ? `<div class="rv-s">${esc(p.bazarName)}</div>` : ''}
              <div class="rv-p">${price != null ? fmtMT(price) : ''}${was != null && Number(was) > Number(price) ? ` <s>${fmtMT(was)}</s>` : ''}</div>
              <div class="rv-w">${p.t ? esc(timeAgo(new Date(p.t).toISOString())) : ''}</div></div></div>`;
        }).join('')}</div>`;
        // fotos em falta: busca-as ao produto (uma vez cada)
        body.querySelectorAll('.rv-card').forEach((c) => {
          const it = list.find((x) => String(x.id) === c.dataset.id);
          if (it && !it.image) bzFetchProductImage(it.id).then((u) => { if (u && c.isConnected) c.querySelector('.rv-img').insertAdjacentHTML('afterbegin', `<img src="${esc(cldImg(u, 360))}" alt="" loading="lazy">`); });
        });
        body.onclick = async (e) => {
          const rm = e.target.closest('[data-rm]');
          if (rm) { e.stopPropagation(); const id = rm.dataset.rm; bzRvRemove(id); try { await E().users.delMeRecentlyViewedByProductId(id); } catch (x) {} rm.closest('.rv-card').remove(); if (!body.querySelector('.rv-card')) reload(); return; }
          const c = e.target.closest('.rv-card'); if (c) go('product.html', { id: c.dataset.id });
        };
      } },

    { id: 'saved', role: 'any', title: 'Guardados', load: () => E().feed.getSaved(),
      name: (i) => first(i.title, i.content, i.targetType + ' ' + String(i.targetId || i.id).slice(0, 8)), sub: (i) => dt(i.createdAt) },

    { id: 'sess', role: 'any', title: 'Sessões iniciadas', load: () => E().auth.getSessions(),
      name: (i) => first(i.device, i.userAgent, 'Dispositivo') + (i.current ? ' (este)' : ''), sub: (i) => sub(i.ip, dt(i.lastUsedAt || i.createdAt)),
      actions: (i) => !i.current && [{ l: 'Terminar', danger: 1, fn: () => E().auth.delSessions(i.id) }],
      toolbar: [{ l: 'Terminar todas', fn: (r) => confirmDialog('Terminar sessão em todos os dispositivos?').then((y) => y && E().auth.postLogoutAll().then(() => { toast('Sessões terminadas.'); setTimeout(() => (location.href = 'login.html'), 800); })) }] },

    { id: 'nprefs', role: 'any', title: 'Preferências de notificações', kv: 'prefs', load: () => E().notifications.getPreferences(),
      prefs: (d) => d.preferences || d, savePref: (k, v) => E().notifications.putPreferences({ [k]: v }) },

    { id: 'dep', role: 'any', title: 'Os meus depósitos', load: () => E().wallet.getDeposits({ limit: 30 }),
      name: (i) => `${mt(i.amount)} — ${first(i.method, 'Depósito')}`, sub: (i) => sub(i.status, i.reference, dt(i.createdAt)), badge: (i) => i.status },

    { id: 'wd', role: 'any', title: 'Os meus levantamentos', load: () => E().wallet.getWithdrawals({ limit: 30 }),
      name: (i) => `${mt(i.amount)} — ${first(i.method, 'Levantamento')}`, sub: (i) => sub(i.status, i.destination, dt(i.createdAt)), badge: (i) => i.status,
      actions: (i) => /PENDING/.test(i.status || '') && [{ l: 'Cancelar', danger: 1, fn: ask('Cancelar este levantamento?', () => E().wallet.postWithdrawCancel(i.id)) }] },

    { id: 'wreq', role: 'any', title: 'Pedidos de dinheiro recebidos', load: () => E().wallet.getRequests({ box: 'received' }),
      name: (i) => `${mt(i.amount)} — ${first(i.requester?.name, i.from?.name, i.requesterName, 'Pedido')}`, sub: (i) => sub(i.status, i.note, dt(i.createdAt)), badge: (i) => i.status,
      actions: (i, r) => /PENDING/.test(i.status || '') && [
        { l: 'Pagar', fn: () => form('Pagar pedido', [{ k: 'pin', l: 'PIN da wallet', req: 1 }], null, (b) => E().wallet.postRequestsPay(i.id, b), r) },
        { l: 'Recusar', danger: 1, fn: ask('Recusar este pedido?', () => E().wallet.postRequestsDecline(i.id)) }] },

    { id: 'wreqs', role: 'any', title: 'Pedidos de dinheiro que fiz', load: () => E().wallet.getRequests({ box: 'sent' }),
      name: (i) => `${mt(i.amount)} — ${first(i.payer?.name, i.to?.name, i.payerName, 'Pedido')}`, sub: (i) => sub(i.status, i.note, dt(i.createdAt)), badge: (i) => i.status,
      actions: (i) => /PENDING/.test(i.status || '') && [{ l: 'Cancelar', danger: 1, fn: ask('Cancelar este pedido?', () => E().wallet.postRequestsCancel(i.id)) }] },

    { id: 'rep', role: 'any', title: 'As minhas denúncias', load: () => E().reports.getMine(),
      name: (i) => first(i.reason, i.type, 'Denúncia'), sub: (i) => sub(i.type, i.status, dt(i.createdAt)), badge: (i) => i.status },

    { id: 'verif', role: 'any', title: 'Verificação da conta', note: 'Pede o selo de loja verificada. A equipa analisa o pedido em alguns dias.',
      toolbar: [{ l: 'Pedir verificação', fn: async () => { if (await confirmDialog('Enviar pedido de verificação?')) { const x = await E().users.postMeRequestVerification({}); toast(x?.message || 'Pedido enviado.', 'ok'); } } }] },

    { id: 'export', role: 'any', title: 'Os meus dados', note: 'Descarrega uma cópia de todos os seus dados (JSON).',
      toolbar: [{ l: 'Exportar os meus dados', fn: () => E().users.getMeExport({}, 'bazares-os-meus-dados.json') }, { l: 'Extracto da carteira', fn: () => E().wallet.getStatementExport({}, 'extracto-carteira.csv') }, { l: 'Bloqueados', view: () => E().users.getBlocked() }] },

    // ═══ VENDEDOR ═══
    { id: 'scoup', role: 'SELLER', title: 'Os meus cupões', load: () => E().seller.getCoupons(),
      name: (i) => `${i.code} — ${i.type === 'PERCENT' ? i.value + '%' : mt(i.value)}`, sub: (i) => sub(i.active ? 'Activo' : 'Inactivo', `${i.usedCount ?? 0}${i.usageLimit ? '/' + i.usageLimit : ''} usos`, i.expiresAt && 'até ' + fmtDate(i.expiresAt)),
      actions: (i, r) => [{ l: 'Usos', view: () => E().seller.getCouponsRedemptions(i.id) },
        { l: 'Editar', fn: () => form('Editar cupão', A.coupon.filter((f) => f.k !== 'code' && f.k !== 'type'), i, (b) => E().seller.patchCoupons(i.id, b), r) },
        { l: i.active ? 'Desactivar' : 'Activar', fn: () => E().seller.patchCoupons(i.id, { active: !i.active }) },
        { l: 'Apagar', danger: 1, fn: ask('Apagar o cupão?', () => E().seller.delCoupons(i.id)) }],
      create: { l: '+ Novo cupão', fields: A.coupon, run: (b) => E().seller.postCoupons(b) } },

    { id: 'promo', role: 'SELLER', title: 'Promoções', load: () => E().seller.getPromotions(),
      name: (i) => first(i.product?.title, i.productId), sub: (i) => sub(mt(i.salePrice), i.label, 'até ' + fmtDate(i.endsAt)),
      actions: (i) => [{ l: 'Terminar', danger: 1, fn: ask('Terminar a promoção?', () => E().seller.delPromotions(i.productId)) }],
      create: { l: '+ Nova promoção', fields: [{ k: 'productId', l: 'ID do produto', req: 1 }, { k: 'salePrice', l: 'Preço promocional (MT)', t: 'number', req: 1 },
        { k: 'endsAt', l: 'Termina em', t: 'date', req: 1 }, { k: 'startsAt', l: 'Começa em', t: 'date' }, { k: 'label', l: 'Etiqueta (ex.: Black Friday)' }],
        run: (b) => { const { productId, ...rest } = b; return E().seller.putPromotions(productId, rest); } } },

    { id: 'isett', role: 'SELLER', title: 'Venda em prestações', kv: 'form', load: () => E().seller.getInstallmentsSettings(),
      prefs: (d) => d.settings || d,
      fields: [{ k: 'enabled', l: 'Aceitar prestações', t: 'check' }, { k: 'maxInstallments', l: 'Máx. de parcelas', t: 'number' },
        { k: 'minOrderAmount', l: 'Compra mínima (MT)', t: 'number' }, { k: 'downPaymentPct', l: 'Entrada (%)', t: 'number' },
        { k: 'interestPct', l: 'Juro (%)', t: 'number' }, { k: 'frequencyDays', l: 'Dias entre parcelas', t: 'number' }],
      save: (b) => E().seller.putInstallmentsSettings(b),
      toolbar: [{ l: 'Planos recebidos', view: () => E().seller.getInstallmentsPlans() }, { l: 'Resumo', view: () => E().seller.getInstallmentsSummary() }] },

    { id: 'zones', role: 'SELLER', title: 'Zonas de entrega', load: () => E().seller.getDeliveryZones(),
      name: (i) => `${i.name} — ${mt(i.fee)}`, sub: (i) => sub(i.freeAbove != null && 'grátis acima de ' + mt(i.freeAbove), i.etaDays != null && i.etaDays + ' dias', i.active === false && 'Inactiva'),
      actions: (i, r) => [{ l: 'Editar', fn: () => form('Editar zona', A.zone, i, (b) => E().seller.patchDeliveryZones(i.id, b), r) },
        { l: 'Apagar', danger: 1, fn: ask('Apagar a zona?', () => E().seller.delDeliveryZones(i.id)) }],
      create: { l: '+ Nova zona', fields: A.zone, run: (b) => E().seller.postDeliveryZones(b) } },

    { id: 'sdisp', role: 'SELLER', title: 'Disputas recebidas', load: () => E().disputes.getReceived(),
      name: (i) => `#${String(i.orderId || i.id).slice(0, 8)} — ${i.reason}`, sub: (i) => sub(i.status, dt(i.createdAt)), badge: (i) => i.status,
      actions: (i, r) => [{ l: 'Detalhe', view: () => E().disputes.getById(i.id) },
        { l: 'Responder', fn: () => form('Responder à disputa', [{ k: 'response', l: 'A sua resposta (mín. 5)', t: 'textarea', req: 1 }], null, (b) => E().disputes.postRespond(i.id, b), r) }] },

    { id: 'sdash', role: 'SELLER', title: 'Painel da loja', kv: 'obj', load: () => E().seller.getDashboard(),
      toolbar: [{ l: 'Visualizações (30d)', view: () => E().seller.getViewsSummary({ days: 30 }) }, { l: 'Saúde dos produtos', view: () => E().seller.getProductsHealth() }] },

    { id: 'rrev', role: 'SELLER', title: 'Avaliações recebidas', load: () => E().reviews.list({ bazarId: 'me', limit: 30 }),
      name: (i) => { const n = Math.max(0, Math.min(5, Math.round(i.rating || 0))); return '★'.repeat(n) + '☆'.repeat(5 - n) + ' ' + first(i.user?.name, i.buyer?.name, ''); },
      sub: (i) => sub(i.comment, i.sellerReply && 'Respondeste: ' + i.sellerReply, dt(i.createdAt)),
      actions: (i, r) => [
        { l: i.sellerReply ? 'Editar resposta' : 'Responder', fn: () => form('Responder à avaliação', [{ k: 'reply', l: 'A sua resposta (mín. 2)', t: 'textarea', req: 1 }], { reply: i.sellerReply }, (b) => E().reviews.postReply(i.id, b), r) },
        i.sellerReply && { l: 'Apagar resposta', danger: 1, fn: ask('Apagar a sua resposta?', () => E().reviews.delReply(i.id)) }] },

    { id: 'pana', role: 'SELLER', title: 'Estatísticas por produto', load: () => E().products.getMine({ limit: 50 }),
      name: (i) => first(i.name, i.title, i.id), sub: (i) => sub(i.price != null && mt(i.price), i.views != null && i.views + ' visitas', i.stock != null && i.stock + ' em stock'),
      actions: (i) => [{ l: 'Ver estatísticas', view: () => E().seller.getProductsAnalytics(i.id) }, { l: 'Abrir', go: `product.html?id=${i.id}` }] },

    // ═══ ADMIN ═══
    { id: 'acoup', role: 'ADMIN', title: 'Cupões (todos)', load: () => E().admin.getCoupons({ limit: 50 }),
      name: (i) => `${i.code} — ${i.seller?.name || ''}`, sub: (i) => sub(i.active ? 'Activo' : 'Desactivado', i.type === 'PERCENT' ? i.value + '%' : mt(i.value)),
      actions: (i) => i.active && [{ l: 'Desactivar', danger: 1, fn: ask('Desactivar o cupão?', () => E().admin.postCouponsDisable(i.id)) }] },

    { id: 'adisp', role: 'ADMIN', title: 'Disputas (admin)', load: () => E().admin.getDisputes(),
      name: (i) => `#${String(i.orderId || i.id).slice(0, 8)} — ${i.reason}`, sub: (i) => sub(i.status, dt(i.createdAt)), badge: (i) => i.status,
      actions: (i, r) => [{ l: 'Detalhe', view: () => E().disputes.getById(i.id) },
        { l: 'Resolver', fn: () => form('Resolver disputa', [{ k: 'decision', l: 'Decisão', t: 'select', o: ['REFUND', 'REJECT'], req: 1 },
          { k: 'resolution', l: 'Justificação (mín. 5)', t: 'textarea', req: 1 }], null, (b) => E().admin.postDisputesResolve(i.id, b), r) }] },

    { id: 'aban', role: 'ADMIN', title: 'Banners', load: () => E().admin.getBanners(),
      name: (i) => i.title, sub: (i) => sub(i.placement, i.audience, i.active ? 'Activo' : 'Inactivo', `${i.impressions ?? 0} vistas / ${i.clicks ?? 0} cliques`),
      actions: (i, r) => [{ l: 'Editar', fn: () => form('Editar banner', A.banner, i, (b) => E().admin.patchBanners(i.id, b), r) },
        { l: i.active ? 'Desactivar' : 'Activar', fn: () => E().admin.patchBanners(i.id, { active: !i.active }) },
        { l: 'Apagar', danger: 1, fn: ask('Apagar o banner?', () => E().admin.delBanners(i.id)) }],
      create: { l: '+ Novo banner', fields: A.banner, run: (b) => E().admin.postBanners(b) } },

    { id: 'atick', role: 'ADMIN', title: 'Suporte (admin)', load: () => E().admin.getSupportTickets(),
      name: (i) => i.subject, sub: (i) => sub(i.category, i.status, i.user?.name), badge: (i) => i.status,
      actions: (i, r) => [{ l: 'Abrir', view: () => E().admin.getSupportTicketsById(i.id) },
        { l: 'Responder', fn: () => form('Responder', [{ k: 'message', l: 'Mensagem', t: 'textarea', req: 1 }], null, (b) => E().admin.postSupportTicketsReply(i.id, b), r) },
        { l: 'Estado', fn: () => form('Mudar estado', [{ k: 'status', l: 'Estado', t: 'select', o: ['OPEN', 'PENDING_USER', 'RESOLVED', 'CLOSED'], req: 1 }], i, (b) => E().admin.patchSupportTicketsStatus(i.id, b), r) }] },

    { id: 'ainst', role: 'ADMIN', title: 'Prestações (visão geral)', kv: 'obj', load: () => E().admin.getInstallmentsOverview() },
    { id: 'aana', role: 'ADMIN', title: 'Analytics', kv: 'obj', load: () => E().admin.getAnalytics(),
      toolbar: [{ l: 'Saúde dos produtos', view: () => E().admin.getProductsHealth() }, { l: 'Relatórios', view: () => E().admin.getAnalyticsReports() }] },

    { id: 'flags', role: 'ADMIN', title: 'Feature flags', load: () => E().admin.getFeatureFlags(),
      name: (i) => i.key, sub: (i) => sub(i.enabled ? 'Ligada' : 'Desligada', i.description),
      actions: (i) => [{ l: i.enabled ? 'Desligar' : 'Ligar', fn: () => E().admin.putFeatureFlags(i.key, { enabled: !i.enabled }) }] },

    { id: 'adep', role: 'ADMIN', title: 'Depósitos pendentes', load: () => E().wallet.getAdminDeposits({ status: 'PENDING' }),
      name: (i) => `${mt(i.amount)} — ${first(i.user?.name, i.userId)}`, sub: (i) => sub(i.method, i.reference, i.status, dt(i.createdAt)),
      actions: (i) => [{ l: 'Aprovar', fn: ask('Aprovar este depósito?', () => E().wallet.postAdminDepositsApprove(i.id)) },
        { l: 'Rejeitar', danger: 1, fn: () => form('Rejeitar', [{ k: 'reason', l: 'Motivo' }], null, (b) => E().wallet.postAdminDepositsReject(i.id, b)) }] },

    { id: 'awd', role: 'ADMIN', title: 'Levantamentos pendentes', load: () => E().wallet.getAdminWithdrawals({ status: 'PENDING' }),
      name: (i) => `${mt(i.amount)} — ${first(i.user?.name, i.userId)}`, sub: (i) => sub(i.method, i.destination, i.status, dt(i.createdAt)),
      actions: (i) => [{ l: 'Marcar pago', fn: ask('Confirmas que já pagaste?', () => E().wallet.postAdminWithdrawalsPay(i.id, {})) },
        { l: 'Rejeitar', danger: 1, fn: () => form('Rejeitar', [{ k: 'reason', l: 'Motivo' }], null, (b) => E().wallet.postAdminWithdrawalsReject(i.id, b)) }] },

    { id: 'asub', role: 'ADMIN', title: 'Subscrições Premium', load: () => E().premium.getAdminSubscriptions(),
      name: (i) => first(i.user?.name, i.userId), sub: (i) => sub(i.plan, i.status, i.endsAt && 'até ' + fmtDate(i.endsAt)),
      actions: (i, r) => [{ l: 'Revogar', danger: 1, fn: ask('Revogar o Premium?', () => E().premium.postAdminRevoke(i.userId, {})) }],
      toolbar: [{ l: 'Conceder a utilizador…', fn: (r) => form('Conceder Premium', [{ k: 'userId', l: 'ID do utilizador', req: 1 }, { k: 'days', l: 'Dias', t: 'number' }], null, (b) => { const { userId, ...rest } = b; return E().premium.postAdminGrant(userId, rest); }, r) }] },

    { id: 'ainv', role: 'ADMIN', title: 'Convites de revendedor', load: () => E().revendedor.getInvites(),
      name: (i) => first(i.email, i.token, i.id), sub: (i) => sub(i.status, dt(i.createdAt), i.expiresAt && 'expira ' + fmtDate(i.expiresAt)),
      actions: (i) => [{ l: 'Apagar', danger: 1, fn: ask('Apagar o convite?', () => E().revendedor.delInvites(i.id)) }],
      create: { l: '+ Novo convite', fields: [{ k: 'email', l: 'Email (opcional)' }, { k: 'note', l: 'Nota' }], run: (b) => E().revendedor.postInvites(b) } },

    { id: 'afee', role: 'ADMIN', title: 'Taxa de comissão por loja', note: 'Define a taxa (%) de uma loja específica.',
      toolbar: [{ l: 'Alterar taxa…', fn: (r) => form('Taxa da loja', [{ k: 'bazarId', l: 'ID da loja', req: 1 }, { k: 'feeRate', l: 'Taxa (%)', t: 'number', req: 1 }], null,
        (b) => { const { bazarId, ...rest } = b; return E().finance.patchAdminFeeRate(bazarId, rest); }, r) }] },

    { id: 'aadj', role: 'ADMIN', title: 'Ajuste manual de carteira', note: 'Valor positivo = crédito, negativo = débito. Fica registado no livro-razão.',
      toolbar: [{ l: 'Novo ajuste…', fn: (r) => form('Ajuste de carteira', [{ k: 'userId', l: 'ID do utilizador', req: 1 }, { k: 'amount', l: 'Valor (MT, +/−)', t: 'number', req: 1 }, { k: 'reason', l: 'Motivo (5–300)', t: 'textarea', req: 1 }], null,
        async (b) => { if (!(await confirmDialog(`Aplicar ${b.amount > 0 ? 'crédito' : 'débito'} de ${mt(Math.abs(b.amount))}?`))) throw { message: 'Ajuste cancelado.' };
          return E().wallet.postAdminLedgerAdjust({ ...b, idempotencyKey: 'adj-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8) }); }, r) }] },

    { id: 'acmd', role: 'ADMIN', title: 'Enviar comando à aplicação', note: 'Atua em tempo real nas apps abertas (todos os utilizadores ou só um).',
      toolbar: [{ l: 'Novo comando…', fn: (r) => form('Comando', [{ k: 'type', l: 'Tipo', t: 'select', o: ['toast', 'refresh', 'invalidate', 'navigate', 'maintenance', 'logout'], req: 1 },
        { k: 'message', l: 'Mensagem (toast / manutenção)' }, { k: 'to', l: 'Página (navigate, ex.: home.html)' }, { k: 'userId', l: 'ID do utilizador (vazio = todos)' }], null,
        async (b) => { const { type, message, to, userId } = b;
          if (type === 'logout' && !(await confirmDialog(userId ? 'Terminar a sessão deste utilizador?' : 'Isto termina a sessão de TODOS os utilizadores. Continuar?'))) throw { message: 'Comando cancelado.' };
          const payload = {}; if (message) payload.message = message; if (to) payload.to = to;
          return E().admin.postAppCommand({ type, payload, userId }); }, r) }] }
  ];

  // ── Renderização (identidade Sokofy) ───────────────────────────
  const ICO = { addr:'pin', disp:'flag', saved:'bookmark', recent:'clock', again:'refresh', deals:'percent', scoup:'tag', promo:'megaphone', zones:'pin', rrev:'star', sess:'lock', export:'folder', verif:'checkCircle',
    inst:'calendar', tick:'support', nprefs:'bell', dep:'wallet', wd:'send', wreq:'wallet', wreqs:'clipboard', rep:'flag',
    isett:'sliders', sdisp:'flag', sdash:'pulse', pana:'pulse',
    acoup:'tag', adisp:'flag', aban:'slash', atick:'support', ainst:'calendar', aana:'pulse', flags:'flame', adep:'wallet', awd:'send', asub:'star', ainv:'envelope', afee:'percent', aadj:'sliders', acmd:'clipboard' };
  const DESC = { addr:'Onde recebes as suas encomendas', disp:'Problemas com encomendas', inst:'Planos e parcelas', tick:'Fala com a equipa Sokofy', again:'Repete compras anteriores', deals:'Preços reduzidos agora',
    recent:'Produtos que consultou recentemente', saved:'Publicações que guardaste', sess:'Dispositivos com a conta aberta', nprefs:'O que pretende receber', dep:'Histórico de depósitos', wd:'Histórico de levantamentos',
    wreq:'Quem te pede dinheiro', wreqs:'Pedidos que enviaste' };
  const STAT = { PENDING:['Pendente','warn'], AWAITING:['Em espera','warn'], PROCESSING:['A processar','info'], APPROVED:['Aprovado','ok'], PAID:['Pago','ok'], ACTIVE:['Activo','ok'], COMPLETED:['Concluído','ok'], DONE:['Concluído','ok'],
    RESOLVED:['Resolvido','ok'], REJECTED:['Rejeitado','bad'], DECLINED:['Recusado','bad'], CANCELLED:['Cancelado','mute'], CANCELED:['Cancelado','mute'], FAILED:['Falhou','bad'], OPEN:['Aberto','info'],
    CLOSED:['Fechado','mute'], EXPIRED:['Expirado','mute'], OVERDUE:['Em atraso','bad'], REFUNDED:['Reembolsado','info'], UPCOMING:['Por pagar','warn'], PARTIAL:['Parcial','info'] };
  const statTag = (v) => { const k = String(v || '').toUpperCase(); const hit = STAT[k] || Object.entries(STAT).find(([x]) => k.includes(x))?.[1]; return hit ? `<span class="bz-tag bz-tag--${hit[1]}">${hit[0]}</span>` : `<span class="bz-tag bz-tag--mute">${esc(String(v))}</span>`; };
  const KEYPT = { id:'Referência', status:'Estado', amount:'Valor', total:'Total', reason:'Motivo', description:'Descrição', subject:'Assunto', category:'Categoria', createdAt:'Criado em', updatedAt:'Actualizado em',
    orderId:'Encomenda', message:'Mensagem', plan:'Plano', method:'Método', reference:'Referência', note:'Nota', destination:'Destino', phone:'Telefone', city:'Cidade', line:'Morada', label:'Nome', recipientName:'Quem recebe',
    sellerResponse:'Resposta do vendedor', dueDate:'Vence em', autoPay:'Débito automático', code:'Código', value:'Valor', type:'Tipo', expiresAt:'Validade', name:'Nome', title:'Título', price:'Preço', fee:'Taxa' };
  const pretty = (k) => KEYPT[k] || String(k).replace(/([A-Z])/g, ' $1').replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase());
  const fmtVal = (k, v) => {
    if (v === null || v === undefined || v === '') return '—';
    if (typeof v === 'boolean') return v ? 'Sim' : 'Não';
    if (/status$/i.test(k)) return statTag(v);
    if (typeof v === 'object') return Array.isArray(v) ? esc(v.map((x) => (typeof x === 'object' ? (x.name || x.title || x.id || '…') : x)).join(', ')) : esc(v.name || v.title || v.label || Object.values(v).filter((x) => typeof x !== 'object').slice(0, 3).join(' · '));
    if (/(At|Date)$/.test(k) && !isNaN(Date.parse(v))) return esc(dt(v));
    if (/^(amount|total|price|fee|value|balance)$/i.test(k) && !isNaN(Number(v))) return esc(mt(v));
    return esc(String(v));
  };
  const emptyHtml = (ico, title, text, cta) => `<div class="bz-empty mx-empty"><span class="mx-empty-ico">${icon(ico || 'sparkle', 28, 1.7)}</span><h3>${esc(title)}</h3><p>${esc(text)}</p>${cta || ''}</div>`;
  const kvHtml = (o) => {
    const rows = Object.entries(o || {}).filter(([k, v]) => v !== undefined && !/^(__|password|token|hash)/i.test(k) && !(v && typeof v === 'object' && !Array.isArray(v) && !Object.keys(v).length));
    return rows.length ? `<div class="mx-kv">${rows.map(([k, v]) => `<div class="mx-kv-r"><span>${esc(pretty(k))}</span><b>${fmtVal(k, v)}</b></div>`).join('')}</div>` : '<div class="u-caption">Sem dados.</div>';
  };
  const showJson = async (p, title) => {
    try {
      const r = await p; const d = r?.data?.ticket || r?.data?.dispute || r?.data?.plan || r?.data || {};
      openModal(`<div class="modal-hd"><h3>${esc(title || 'Detalhe')}</h3><button class="modal-x" onclick="closeModal()" aria-label="Fechar">${icon('close', 16, 2.2)}</button></div>${kvHtml(d)}<div><button type="button" class="btn btn-primary" onclick="closeModal()">Fechar</button></div>`);
    } catch (e) { toast(apiErrorMessage(e), 'err'); }
  };

  async function render(sec, root) {
    const reload = () => render(sec, root);
    const ico = ICO[sec.id] || 'sparkle';
    root.innerHTML = `<div class="mx-sec-hd"><span class="mx-sec-ico">${icon(ico, 20, 2)}</span><div class="mx-sec-t"><h2>${esc(sec.title)}</h2>${sec.note || DESC[sec.id] ? `<p>${esc(sec.note || DESC[sec.id])}</p>` : ''}</div><span class="mx-sec-n" id="fx-n" hidden></span></div>
      <div id="fx-bar" class="mx-bar"></div><div id="fx-body"><div class="mx-skel"><i></i><i></i><i></i></div></div>`;
    const bar = root.querySelector('#fx-bar'), body = root.querySelector('#fx-body');
    const btn = (l, fn, cls = 'btn-soft') => { const b = document.createElement('button'); b.className = 'btn btn-sm ' + cls; b.textContent = l; b.onclick = async () => { try { await fn(); } catch (e) { toast(apiErrorMessage(e), 'err'); } }; return b; };
    if (sec.create) bar.appendChild(btn(sec.create.l.replace('+ ', '＋ '), () => form(sec.create.l.replace('+ ', ''), sec.create.fields, null, sec.create.run, reload), 'btn-primary'));
    (sec.toolbar || []).forEach((t) => bar.appendChild(btn(t.l, () => (t.view ? showJson(t.view(), t.l) : t.fn(reload)))));
    if (!bar.children.length) bar.remove();
    if (sec.custom) { await sec.custom(body, reload); return; }
    if (!sec.load) { body.innerHTML = ''; return; }
    let res;
    try { res = await sec.load(); } catch (e) { body.innerHTML = `<div class="bz-empty mx-empty"><span class="mx-empty-ico mx-empty-ico--warn">${icon('alertTriangle', 28, 1.7)}</span><h3>Não foi possível carregar</h3><p>${esc(apiErrorMessage(e))}</p><button class="btn btn-soft btn-sm" id="fx-retry">Tentar novamente</button></div>`; body.querySelector('#fx-retry').onclick = reload; return; }
    const d = res?.data;
    if (sec.kv === 'obj') { body.innerHTML = `<div class="card mx-card2">${kvHtml(d)}</div>`; return; }
    if (sec.kv === 'prefs') {
      const p = sec.prefs(d) || {};
      body.innerHTML = `<div class="card mx-card2">${Object.entries(p).filter(([, v]) => typeof v === 'boolean').map(([k, v]) => `<label class="mx-pref"><span>${esc(pretty(k))}</span><span class="switch"><input type="checkbox" data-k="${esc(k)}" ${v ? 'checked' : ''}><span class="switch__track"></span><span class="switch__thumb"></span></span></label>`).join('')}</div>`;
      body.onchange = async (ev) => { const k = ev.target.dataset.k; if (!k) return; try { await sec.savePref(k, ev.target.checked); toast('Guardado.', 'ok'); } catch (e) { ev.target.checked = !ev.target.checked; toast(apiErrorMessage(e), 'err'); } };
      return;
    }
    if (sec.kv === 'form') {
      const cur = sec.prefs(d) || {};
      body.innerHTML = '<div class="card mx-card2" id="fx-form"></div>';
      const host = body.querySelector('#fx-form');
      host.innerHTML = sec.fields.map((x) => x.t === 'check'
        ? `<label class="mx-pref"><span>${esc(x.l)}</span><span class="switch"><input type="checkbox" id="fs-${x.k}" ${cur[x.k] ? 'checked' : ''}><span class="switch__track"></span><span class="switch__thumb"></span></span></label>`
        : `<div class="fg"><label for="fs-${x.k}">${esc(x.l)}</label><input class="input" id="fs-${x.k}" type="number" step="any" inputmode="decimal" value="${esc(String(cur[x.k] ?? ''))}"></div>`).join('')
        + '<button class="btn btn-primary btn-block" id="fs-save" style="margin-top:14px">Guardar</button>';
      host.querySelector('#fs-save').onclick = async () => {
        const b = {}; sec.fields.forEach((x) => { const el = host.querySelector('#fs-' + x.k); if (x.t === 'check') b[x.k] = el.checked; else if (el.value !== '') b[x.k] = Number(el.value); });
        try { const r = await sec.save(b); toast(r?.message || 'Guardado.', 'ok'); } catch (e) { toast(apiErrorMessage(e), 'err'); }
      };
      return;
    }
    const items = arr(d);
    if (!sec.name) { body.innerHTML = `<div class="card mx-card2">${kvHtml(d)}</div>`; return; }
    const nEl = root.querySelector('#fx-n'); if (nEl && items.length) { nEl.hidden = false; nEl.textContent = items.length; }
    if (!items.length) { body.innerHTML = emptyHtml(ico, 'Nada por aqui ainda', sec.create ? 'Quando criar o primeiro, ele aparece aqui.' : 'Quando existirem novidades, aparecem aqui.', sec.create ? `<button class="btn btn-primary btn-sm" id="fx-new">${esc(sec.create.l.replace('+ ', '＋ '))}</button>` : ''); const nb = body.querySelector('#fx-new'); if (nb) nb.onclick = () => form(sec.create.l.replace('+ ', ''), sec.create.fields, null, sec.create.run, reload); return; }
    body.innerHTML = '<div class="mx-list"></div>';
    const listEl = body.firstChild;
    items.forEach((i, ix) => {
      const c = document.createElement('div'); c.className = 'mx-item'; c.style.animationDelay = Math.min(ix, 8) * 30 + 'ms';
      const img = bzPickImage(i) || bzPickImage(i.product);
      const lead = img ? bzThumb(img, 44, 'sq', ico) : `<span class="mx-lead">${icon(ico, 20, 1.9)}</span>`;
      const sub = sec.sub ? String(sec.sub(i) || '') : '';
      const parts = sub.split(' · ').filter(Boolean);
      c.innerHTML = `<div class="mx-item-top">${lead}<div class="mx-item-t"><div class="mx-item-name">${esc(String(sec.name(i) ?? ''))}</div>${parts.length ? `<div class="mx-item-sub">${parts.map((x) => `<span>${esc(x)}</span>`).join('')}</div>` : ''}</div>${sec.badge && sec.badge(i) ? statTag(sec.badge(i)) : ''}</div><div class="fx-act mx-act"></div>`;
      const act = c.querySelector('.fx-act');
      ((sec.actions ? sec.actions(i, reload) : []) || []).filter(Boolean).forEach((a) => {
        act.appendChild(btn(a.l, async () => {
          if (a.go) { location.href = a.go; return; }
          if (a.view) return showJson(a.view(), a.l);
          const r = await a.fn(); if (r !== undefined || a.fn) { if (r?.message) toast(r.message, 'ok'); reload(); }
        }, a.danger ? 'btn-danger-soft' : 'btn-soft'));
      });
      if (!act.children.length) act.remove();
      listEl.appendChild(c);
    });
  }

  window.BazaresFeatures = { sections: S, render, ICO, DESC };
})();
