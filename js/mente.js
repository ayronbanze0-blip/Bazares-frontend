/* ============================================================
   Sokofy — mente.js  ("A Mente", v3)

   Um único sítio onde vivem as REGRAS do app, para que as páginas
   deixem de ter cada uma a sua cópia (e de divergir com o tempo).
   Cada decisão devolve sempre a RAZÃO — nunca só "sim/não".

   v2 = versátil: tudo o que a v1 fazia para encomendas passa a ser
   reutilizável para QUALQUER fluxo, e as páginas podem acrescentar
   as suas próprias regras sem editar este ficheiro.

   v3 = mega upgrade (aditivo — tudo da v2 continua igual):
     Mente.util          acentos, slug, hashtags, entidades (&gt;), tempo relativo, mediana
     Mente.valida.*      + url, username, data, intervalo, nuit, senha (força), nomeLoja, imagem, percentagem
     Mente.promocao      percentagem, preço, validar (com razão), estado (termina hoje…), sugestões de desconto
     Mente.completude    "loja/perfil/produto completo?" + o que falta + próximo passo (definir() para novos tipos)
     Mente.confianca     pontuação do vendedor com as razões (novo / a crescer / confiança / excelente)
     Mente.risco         mensagem (burlas: pagar fora, sinal, códigos), encomenda, levantamento
     Mente.busca         pesquisa tolerante a acentos, erros de escrita e sinónimos + "quis dizer…?"
     Mente.interesses    aprende no telemóvel (localStorage) o que a pessoa vê; config.aprender=false desliga
     Mente.recomendar    ordena produtos com razão e dá espaço a vendedores pequenos
     Mente.rede          offline / lenta / boa (+ poupar dados)
     Mente.hoje          "o que fazer agora": junta encomendas, produtos, loja, perfil, carrinho
     Mente.autoteste     corre ~30 verificações à própria Mente (Mente.autoteste() na consola)
     Máquinas novas: levantamento, deposito, denuncia, premium-codigo, promocao
     Análises novas: loja, perfil, carrinho (+ produto: descrição curta, poucas fotos, preço fora da média…)

   v3.1 = checkout seguro (aditivo — não substitui nada da v3):
     Mente.checkout      diagnosticar(ctx): avisa ANTES de enviar a compra (stock, zona de entrega,
                         cupão, saldo, PIN, morada, telefone) com os MESMOS códigos que o servidor
                         devolve; corrigir(itens, diag) aplica os ajustes possíveis.
     Mente.erros         explicar(err): traduz o código do servidor em "o que fazer a seguir";
                         tratar(err, {verificar, repetir, ir}): se o resultado é INCERTO (timeout,
                         5xx) vê primeiro se a operação já foi feita — evita encomendas duplicadas.
     Mente.encomenda.jaCriada   compara as encomendas recentes com os artigos pedidos.
     Mente.disputa       podeAbrir (prazos como o servidor), validar, máquina da disputa.
     Mente.maquinas      + disputa, parcela (e o utilizador já pode cancelar um carregamento).
     Mente.valida        + pin, cupao, deposito, transferencia, parcelas, avaliacao, coordenadas,
                         ficheiro, disputa, valor (só os que não existiam).
     Mente.analisar      + carteira, parcelas, disputa, checkout e analisar.resumo(dados).
     Mente.sugestoes     + parcelas em atraso/a vencer, disputas por responder, stock, PIN, email…
     Mente.formatar      mt, duracao, relativo ("há 3 horas"), lista, plural.
     Mente.tentar        repete só pedidos SEGUROS (idempotentes) com espera crescente.
     Mente.saude()       verifica a coerência das máquinas e dos limites (complementa autoteste).

   Peças:
     Mente.maquina(def)        fábrica de máquinas de estado (quem pode
                               fazer o quê, guardas, explicação, progresso,
                               alteração com confirmação do estado real).
     Mente.maquinas            registo: registar('nome', def) / obter('nome').
     Mente.encomenda           a máquina das encomendas (já registada).
     Mente.regras              regras por domínio: definir / avaliar / remover.
     Mente.analisar            o app raciocina sobre os dados (encomendas paradas,
                               stock a acabar, descontos incoerentes) e diz PORQUÊ.
     Mente.perguntar / pedir / resolver   quando algo falha, o app PERGUNTA
                               (opções, valor em falta, ajuste sugerido).
     Mente.valida              quantidade, levantamento, preço, texto,
                               telefoneMZ, email, campos(esquema, valores);
                               valida.registar('tipo', fn) acrescenta tipos.
     Mente.destino             para onde ir depois de publicar.
     Mente.contexto            memória de curto prazo + intenção provável.
     Mente.sugerir / .sugestoes   próximos passos com razão, extensíveis.
     Mente.ao / .emitir        eventos ("encomenda:alterada", ...).
     Mente.usar(plugin)        plugin(Mente) acrescenta o que quiser.
     Mente.config              limites ajustáveis (maxQuantidade, ...).
     Mente.diario / .estado    depuração: últimas decisões e resumo.

   Regras de ouro:
     • Nunca lança erro para fora — se algo falhar, devolve o
       resultado "seguro" e a página continua a funcionar.
     • Funções puras onde possível (testáveis fora do browser).
     • Espelha o servidor (utils/orderStateMachine.js); o servidor
       continua a ser quem manda — isto só evita pedidos inúteis
       e explica o que se passa.

   Carregar DEPOIS de runtime.js e ANTES de app.js.
   ============================================================ */
(function () {
  'use strict';

  var root = (typeof window !== 'undefined') ? window : globalThis;
  var B = (root.Bazares = root.Bazares || {});
  if (B.Mente && B.Mente.versao >= 3) return;

  var config = {
    maxQuantidade: 99,
    precoMax: 1000000000,
    textoMax: 5000
  };

  // ── DIÁRIO DE DECISÕES ─────────────────────────────────────
  var _diario = [];
  function registar(dominio, decisao, razao) {
    try {
      _diario.push({ t: Date.now(), dominio: dominio, decisao: decisao, razao: razao });
      if (_diario.length > 60) _diario.shift();
    } catch (e) { /* o diário nunca pode partir nada */ }
  }
  function diario() { return _diario.slice(); }

  function _num(v) {
    if (v === null || v === undefined || v === '') return NaN;
    var n = Number(v); return isFinite(n) ? n : NaN;
  }
  function _ok(n) { return isFinite(_num(n)); }

  // ── EVENTOS ────────────────────────────────────────────────
  var _ouvintes = {};
  function ao(nome, fn) {
    (_ouvintes[nome] = _ouvintes[nome] || []).push(fn);
    return function () { _ouvintes[nome] = (_ouvintes[nome] || []).filter(function (f) { return f !== fn; }); };
  }
  function emitir(nome, detalhe) {
    (_ouvintes[nome] || []).slice().forEach(function (f) { try { f(detalhe); } catch (e) {} });
    try { if (B.Events && B.Events.emit) B.Events.emit('mente:' + nome, detalhe); } catch (e) {}
  }

  // ════════════════════════════════════════════════════════════
  // FÁBRICA DE MÁQUINAS DE ESTADO
  // ════════════════════════════════════════════════════════════
  // def = {
  //   nome:        'encomenda'
  //   campo:       'status'                       (onde está o estado no objecto)
  //   fluxo:       ['A','B','C']                  (caminho normal, para o progresso)
  //   terminais:   ['C','X']
  //   rotulos:     { A: 'Texto' }
  //   transicoes:  { PAPEL: { DE: ['PARA', ...] } }
  //   guardas:     [ function (ctx) { return true | 'razão'; } ]
  //                ctx = { obj, de, para, papel }
  //   impedimentos:[ { papel, de, para, razao } ]  (razão específica quando NÃO permitido)
  //   mensagens:   { terminal: {X:'...'}, jaNoEstado: '...', semEstado: '...' }
  //   explicar:    function (obj, papel) → string  |  { ESTADO: { PAPEL|'*': 'texto' } }
  // }
  function maquina(def) {
    def = def || {};
    var campo = def.campo || 'status';
    var transicoes = def.transicoes || {};
    var terminais = def.terminais || [];
    var fluxo = def.fluxo || [];
    var rotulos = def.rotulos || {};
    var guardas = def.guardas || [];
    var impedimentos = def.impedimentos || [];
    var msg = def.mensagens || {};

    function estadoDe(obj) { return obj ? obj[campo] : undefined; }
    function rotulo(s) { return rotulos[s] || s; }

    function pode(obj, para, papel) {
      var de = estadoDe(obj);
      if (!de) return { ok: false, razao: msg.semEstado || 'Não foi possível ler o estado.' };
      if (de === para) return { ok: false, razao: msg.jaNoEstado || 'Já está neste estado.' };
      if (terminais.indexOf(de) !== -1) {
        return { ok: false, razao: (msg.terminal && msg.terminal[de]) || 'Já está em "' + rotulo(de) + '" e não pode mudar.' };
      }
      var permitidos = ((transicoes[papel] || {})[de]) || [];
      if (permitidos.indexOf(para) === -1) {
        for (var i = 0; i < impedimentos.length; i++) {
          var im = impedimentos[i];
          if ((!im.papel || im.papel === papel) && (!im.de || im.de === de) && (!im.para || im.para === para)) {
            return { ok: false, razao: im.razao };
          }
        }
        return { ok: false, razao: 'Neste estado (' + rotulo(de) + ') essa acção não está disponível para si.' };
      }
      for (var g = 0; g < guardas.length; g++) {
        var r;
        try { r = guardas[g]({ obj: obj, de: de, para: para, papel: papel }); } catch (e) { r = true; }
        if (r !== true && r !== undefined && r !== null) return { ok: false, razao: (typeof r === 'string' && r) || 'Não é possível agora.' };
      }
      return { ok: true, razao: '' };
    }

    function proximos(obj, papel) {
      if (!obj) return [];
      var lista = ((transicoes[papel] || {})[estadoDe(obj)]) || [];
      return lista.filter(function (p) { return pode(obj, p, papel).ok; });
    }

    function explicar(obj, papel) {
      if (!obj || !estadoDe(obj)) return '';
      try {
        var e = def.explicar;
        if (typeof e === 'function') return e(obj, papel) || '';
        if (e && e[estadoDe(obj)]) { var t = e[estadoDe(obj)]; return t[papel] || t['*'] || ''; }
      } catch (x) {}
      return '';
    }

    function progresso(estado) {
      var i = fluxo.indexOf(estado);
      return {
        indice: i, total: fluxo.length,
        pct: i < 0 || !fluxo.length ? 0 : Math.round(((i + 1) / fluxo.length) * 100),
        terminal: terminais.indexOf(estado) !== -1
      };
    }

    // Muda o estado de forma racional:
    //   1) valida com o estado que a página TEM;
    //   2) confirma o estado REAL (opts.ler → objecto fresco);
    //   3) se já está no destino, não repete (idempotente);
    //   4) só então envia (opts.enviar(para)). Se recusar, relê e explica.
    // opts = { papel, ler: async () => obj, enviar: async (para) => any }
    // Devolve sempre { ok, razao, obj, ja?, desactualizado? }.
    function alterar(obj, para, opts) {
      opts = opts || {};
      var papel = opts.papel;
      return (async function () {
        try {
          var local = pode(obj, para, papel);
          if (!local.ok) { registar(def.nome, 'recusado-local', local.razao); return { ok: false, razao: local.razao, obj: obj }; }
          if (typeof opts.enviar !== 'function') return { ok: false, razao: 'Sem ligação ao servidor.', obj: obj };

          var fresco = obj;
          if (typeof opts.ler === 'function') {
            try { fresco = (await opts.ler()) || obj; } catch (e) { /* sem rede para ler: deixa o envio decidir */ }
          }
          if (estadoDe(fresco) === para) {
            registar(def.nome, 'ja-no-destino', para);
            return { ok: true, ja: true, razao: '', obj: fresco };
          }
          var real = pode(fresco, para, papel);
          if (!real.ok) {
            var r = 'Mudou entretanto (agora: ' + rotulo(estadoDe(fresco)) + '). ' + real.razao;
            registar(def.nome, 'desactualizado', r);
            return { ok: false, razao: r, obj: fresco, desactualizado: true };
          }

          try {
            await opts.enviar(para);
          } catch (e) {
            var depois = fresco;
            if (typeof opts.ler === 'function') { try { depois = (await opts.ler()) || fresco; } catch (x) {} }
            if (estadoDe(depois) === para) return { ok: true, ja: true, razao: '', obj: depois };
            var m = (estadoDe(depois) !== estadoDe(fresco))
              ? 'Mudou entretanto (agora: ' + rotulo(estadoDe(depois)) + ').'
              : _msgErro(e);
            registar(def.nome, 'recusado-servidor', m);
            return { ok: false, razao: m, obj: depois, erro: e };
          }

          var final = fresco;
          if (typeof opts.ler === 'function') { try { final = (await opts.ler()) || fresco; } catch (e) {} }
          registar(def.nome, 'alterada', (estadoDe(fresco) || '?') + ' → ' + para);
          emitir(def.nome + ':alterada', { de: estadoDe(fresco), para: para, obj: final, papel: papel });
          return { ok: true, razao: '', obj: final };
        } catch (e) {
          return { ok: false, razao: _msgErro(e), obj: obj, erro: e };
        }
      })();
    }

    return {
      def: def, nome: def.nome, fluxo: fluxo, terminais: terminais, rotulos: rotulos, transicoes: transicoes,
      pode: pode, proximos: proximos, explicar: explicar, progresso: progresso, alterar: alterar, rotulo: rotulo
    };
  }

  function _msgErro(e) {
    try { if (typeof root.apiErrorMessage === 'function') return root.apiErrorMessage(e); } catch (x) {}
    return (e && e.message) || 'Não foi possível concluir.';
  }
  function _ordem(res) { return (res && res.data && (res.data.order || res.data)) || null; }

  var _maquinas = {};
  var maquinas = {
    registar: function (nome, def) { def = def || {}; def.nome = nome; return (_maquinas[nome] = maquina(def)); },
    obter: function (nome) { return _maquinas[nome] || null; },
    lista: function () { return Object.keys(_maquinas); }
  };

  // ════════════════════════════════════════════════════════════
  // ENCOMENDAS (uma máquina como as outras + ajudantes próprios)
  // ════════════════════════════════════════════════════════════
  function pagaNoApp(order) {
    var p = order && order.installmentPlan;
    return !!(p && Number(p.paidAmount) > 0);
  }

  var _enc = maquinas.registar('encomenda', {
    campo: 'status',
    fluxo: ['PENDENTE', 'ACEITE', 'EM_PREPARACAO', 'EM_ENTREGA', 'ENTREGUE'],
    terminais: ['ENTREGUE', 'CANCELADA'],
    rotulos: {
      PENDENTE: 'Pendente', ACEITE: 'Aceite', EM_PREPARACAO: 'Em preparação',
      EM_ENTREGA: 'Em entrega', ENTREGUE: 'Entregue', CANCELADA: 'Cancelada'
    },
    // Espelha utils/orderStateMachine.js: o vendedor avança, cancela e marca a
    // entrega; o comprador cancela antes de sair para entrega e confirma que recebeu.
    transicoes: {
      SELLER: {
        PENDENTE: ['ACEITE', 'CANCELADA'], ACEITE: ['EM_PREPARACAO', 'CANCELADA'],
        EM_PREPARACAO: ['EM_ENTREGA', 'CANCELADA'], EM_ENTREGA: ['ENTREGUE', 'CANCELADA']
      },
      BUYER: {
        PENDENTE: ['CANCELADA'], ACEITE: ['CANCELADA'], EM_PREPARACAO: ['CANCELADA'], EM_ENTREGA: ['ENTREGUE']
      }
    },
    impedimentos: [
      { papel: 'BUYER', de: 'EM_ENTREGA', para: 'CANCELADA', razao: 'Já saiu para entrega — já não pode cancelar. Confirme quando receber.' }
    ],
    // Paga pela carteira: o dinheiro fica retido até o comprador confirmar a
    // receção — o vendedor não marca ENTREGUE.
    guardas: [
      function (c) { return (c.papel === 'SELLER' && c.para === 'ENTREGUE' && pagaNoApp(c.obj)) ? 'Paga pela carteira: só o comprador confirma a receção.' : true; }
    ],
    mensagens: {
      terminal: { CANCELADA: 'A encomenda foi cancelada e já não pode mudar.', ENTREGUE: 'A encomenda já foi entregue.' },
      jaNoEstado: 'A encomenda já está neste estado.',
      semEstado: 'Não foi possível ler o estado da encomenda.'
    },
    explicar: function (o, papel) {
      var compra = papel !== 'SELLER';
      var T = {
        PENDENTE: compra ? 'À espera de que o vendedor aceite. Pode cancelar até a encomenda sair para entrega.'
          : 'Aceite a encomenda para o comprador saber que está tratada, ou cancele se não puder cumprir.',
        ACEITE: compra ? 'O vendedor aceitou. Falta começar a preparar.' : 'Aceite. O próximo passo é começar a preparar.',
        EM_PREPARACAO: compra ? 'A encomenda está a ser preparada.' : 'Quando sair para entrega, marque como enviada.',
        EM_ENTREGA: compra ? 'Está a caminho. Confirme assim que receber.'
          : (pagaNoApp(o) ? 'A aguardar que o comprador confirme a receção — o valor é libertado nessa altura.'
            : 'Marque como entregue quando o comprador receber.'),
        ENTREGUE: compra ? (o.reviewed ? 'Entregue. Obrigado pela avaliação.' : 'Entregue. Pode avaliar a compra.') : 'Concluída.',
        CANCELADA: 'Esta encomenda foi cancelada.'
      };
      return T[o.status] || '';
    }
  });

  // Conta única: o papel depende de quem comprou/vendeu ESTA encomenda,
  // não do papel da conta.
  function papel(order, uid, fallback) {
    if (order && uid) {
      if (order.buyerId === uid) return 'BUYER';
      if (order.sellerId === uid) return 'SELLER';
    }
    return (fallback === 'BUYER' || fallback === 'SELLER') ? fallback : 'BUYER';
  }

  // Texto do botão de cada acção, conforme quem a faz.
  function rotuloAccao(para, role) {
    if (para === 'ENTREGUE') return role === 'BUYER' ? 'Recebi a encomenda' : 'Marcar como entregue';
    return { ACEITE: 'Aceitar encomenda', EM_PREPARACAO: 'Iniciar preparação', EM_ENTREGA: 'Marcar como enviada', CANCELADA: 'Cancelar encomenda' }[para] || _enc.rotulo(para);
  }

  var encomenda = {
    FLUXO: _enc.fluxo, TERMINAIS: _enc.terminais, TRANSICOES: _enc.transicoes, ROTULO: _enc.rotulos,
    maquina: _enc, papel: papel, pagaNoApp: pagaNoApp,
    pode: _enc.pode, proximos: _enc.proximos, explicar: _enc.explicar, progresso: function (s) {
      var p = _enc.progresso(s); p.cancelada = (s === 'CANCELADA'); return p;
    },
    // alterar(order, 'ACEITE', { papel | uid+fallback, api? }) — mesmas regras de sempre.
    alterar: function (order, para, opts) {
      opts = opts || {};
      var http = opts.api || root.api;
      var role = opts.papel || papel(order, opts.uid, opts.fallback);
      if (!http) return Promise.resolve({ ok: false, razao: 'Sem ligação ao servidor.', order: order, obj: order });
      return _enc.alterar(order, para, {
        papel: role,
        ler: async function () { return _ordem(await http.get('/orders/' + order.id)); },
        enviar: function (p) { return http.patch('/orders/' + order.id + '/status', { status: p }); }
      }).then(function (r) { r.order = r.obj; return r; });
    },
    rotuloAccao: rotuloAccao,
    // Como alterar(), mas se a encomenda mudou entretanto e há outras acções possíveis
    // agora, PERGUNTA o que fazer em vez de só falhar.
    alterarComPergunta: async function (order, para, opts) {
      opts = opts || {};
      var role = opts.papel || papel(order, opts.uid, opts.fallback);
      var r = await encomenda.alterar(order, para, opts);
      if (r.ok) return r;
      var fresco = r.order || order;
      var mudou = r.desactualizado || (fresco && order && fresco.status !== order.status);
      var alt = mudou ? _enc.proximos(fresco, role).filter(function (p) { return p !== para; }) : [];
      if (!alt.length) return r;
      var escolha = await perguntar({
        titulo: 'A encomenda mudou', texto: r.razao + ' O que quer fazer agora?',
        opcoes: alt.map(function (p) { return { rotulo: rotuloAccao(p, role), valor: p, tipo: p === 'CANCELADA' ? 'perigo' : 'primario' }; })
          .concat([{ rotulo: 'Nada, só ver', valor: null, tipo: 'neutro' }])
      });
      if (!escolha) { r.perguntou = true; return r; }
      var r2 = await encomenda.alterar(fresco, escolha, opts);
      r2.perguntou = true; r2.escolhido = escolha;
      return r2;
    }
  };

  // ════════════════════════════════════════════════════════════
  // PERGUNTAS — quando algo falha ou fica ambíguo, o app pergunta
  // ════════════════════════════════════════════════════════════
  // Em vez de só mostrar um erro, a Mente propõe o que fazer e deixa
  // a pessoa escolher. Usa os diálogos que o app já tem (Bazares.Modal).
  function _esc(t) {
    return String(t === undefined || t === null ? '' : t).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  // perguntar({ titulo, texto, opcoes:[{ rotulo, valor, tipo:'primario'|'perigo'|'neutro' }] })
  //   → Promise<valor da opção escolhida | null>   (null = fechou sem escolher)
  function perguntar(o) {
    o = o || {};
    var opcoes = (o.opcoes && o.opcoes.length) ? o.opcoes : [
      { rotulo: 'Cancelar', valor: null, tipo: 'neutro' }, { rotulo: 'Confirmar', valor: true, tipo: 'primario' }
    ];
    var M = B.Modal;
    if (!M || typeof M.open !== 'function') {
      try {
        if (opcoes.length <= 2 && typeof root.confirm === 'function') {
          var prim = opcoes.filter(function (x) { return x.tipo === 'primario' || x.tipo === 'perigo'; })[0] || opcoes[opcoes.length - 1];
          return Promise.resolve(root.confirm((o.titulo ? o.titulo + '\n\n' : '') + (o.texto || '')) ? prim.valor : null);
        }
      } catch (e) {}
      return Promise.resolve(null);
    }
    return new Promise(function (resolve) {
      var feito = false;
      function fechar(v) { if (feito) return; feito = true; resolve(v === undefined ? null : v); }
      var perigo = opcoes.some(function (x) { return x.tipo === 'perigo'; });
      var ico = '';
      try { if (typeof root.icon === 'function') ico = '<div class="dlg-ico ' + (perigo ? 'dlg-ico--danger' : '') + '">' + root.icon(perigo ? 'alertTriangle' : 'helpCircle', 26, 2) + '</div>'; } catch (e) {}
      var coluna = opcoes.length > 2;
      var ordem = coluna ? opcoes.slice().sort(function (a, b) { return (b.tipo === 'primario' || b.tipo === 'perigo' ? 1 : 0) - (a.tipo === 'primario' || a.tipo === 'perigo' ? 1 : 0); }) : opcoes;
      var botoes = ordem.map(function (x, i) {
        var cls = x.tipo === 'perigo' ? 'btn-danger' : x.tipo === 'primario' ? 'btn-primary' : 'btn-ghost';
        return '<button type="button" class="btn ' + cls + '" data-mente-opt="' + opcoes.indexOf(x) + '">' + _esc(x.rotulo) + '</button>';
      }).join('');
      var html = ico +
        '<h3 class="dlg-title">' + _esc(o.titulo || 'Preciso da sua ajuda') + '</h3>' +
        (o.texto ? '<p class="dlg-msg">' + _esc(o.texto) + '</p>' : '') +
        '<div class="dlg-actions"' + (coluna ? ' style="display:flex;flex-direction:column;gap:8px"' : '') + '>' + botoes + '</div>';
      var camada;
      try { camada = M.open(html, { stack: true, variant: 'alert', onClose: function () { fechar(null); } }); } catch (e) { fechar(null); return; }
      if (!camada || !camada.addEventListener) { fechar(null); return; }
      camada.addEventListener('click', function (ev) {
        var b = ev.target && ev.target.closest && ev.target.closest('[data-mente-opt]');
        if (!b) return;
        var op = opcoes[Number(b.getAttribute('data-mente-opt'))];
        fechar(op ? op.valor : null);
        try { M.close(); } catch (e) {}
      });
      registar('pergunta', 'feita', o.titulo || '');
    });
  }

  // pedir({ titulo, texto, rotulo, placeholder, valor, tipo, obrigatorio }) → Promise<string|null>
  function pedir(o) {
    o = o || {};
    var M = B.Modal;
    if (M && typeof M.prompt === 'function') {
      return M.prompt(o.texto || '', {
        title: o.titulo || 'Falta uma informação', label: o.rotulo || '', placeholder: o.placeholder || '',
        defaultValue: o.valor || '', inputType: o.tipo || 'text', confirmLabel: o.confirmar || 'Confirmar', required: o.obrigatorio !== false
      });
    }
    try { if (typeof root.prompt === 'function') { var v = root.prompt(o.texto || o.titulo || '', o.valor || ''); return Promise.resolve(v === null || v === undefined ? null : v); } } catch (e) {}
    return Promise.resolve(null);
  }

  // resolver(resultadoDeValidacao) → Promise<{ ok, valor?, ajustado?, perguntou?, razao? }>
  // Se a validação falhou mas a Mente sabe corrigir (res.correcao), pergunta;
  // se a pessoa aceitar, devolve o valor corrigido para a página continuar.
  function resolver(res, o) {
    o = o || {};
    if (!res || res.ok) return Promise.resolve({ ok: true, valor: o.valor });
    if (res.correcao && res.correcao.valor !== undefined) {
      return perguntar({
        titulo: o.titulo || 'Vamos acertar isto',
        texto: res.razao + ' ' + (o.pergunta || 'Quer que ajuste?'),
        opcoes: [{ rotulo: 'Agora não', valor: false, tipo: 'neutro' }, { rotulo: res.correcao.rotulo || 'Ajustar', valor: true, tipo: 'primario' }]
      }).then(function (v) {
        if (v === true) { registar('pergunta', 'ajustado', String(res.correcao.valor)); return { ok: true, valor: res.correcao.valor, ajustado: true, perguntou: true }; }
        return { ok: false, razao: res.razao, perguntou: true };
      });
    }
    return Promise.resolve({ ok: false, razao: (res && res.razao) || '', perguntou: false });
  }

  // ════════════════════════════════════════════════════════════
  // REGRAS POR DOMÍNIO (as páginas acrescentam as suas)
  // ════════════════════════════════════════════════════════════
  // regras.definir('checkout', 'tem-morada', function (ctx) { return !!ctx.morada; },
  //                { razao: 'Indique a morada de entrega.', prioridade: 10 });
  // fn devolve true (ok) | false (usa opts.razao) | string (a razão).
  // Se a regra lançar erro, é ignorada — nunca bloqueia por engano.
  var _regras = {};
  var regras = {
    definir: function (dominio, id, fn, opts) {
      opts = opts || {};
      var l = (_regras[dominio] = _regras[dominio] || []).filter(function (r) { return r.id !== id; });
      l.push({ id: id, fn: fn, razao: opts.razao || 'Não cumpre a regra "' + id + '".', prioridade: opts.prioridade || 0 });
      l.sort(function (a, b) { return b.prioridade - a.prioridade; });
      _regras[dominio] = l;
      return regras;
    },
    remover: function (dominio, id) {
      _regras[dominio] = (_regras[dominio] || []).filter(function (r) { return r.id !== id; });
      return regras;
    },
    dominios: function () { return Object.keys(_regras); },
    avaliar: function (dominio, ctx) {
      var viol = [];
      (_regras[dominio] || []).forEach(function (r) {
        var v;
        try { v = r.fn(ctx || {}); } catch (e) { return; }
        if (v === true || v === undefined || v === null) return;
        viol.push({ id: r.id, razao: (typeof v === 'string' && v) ? v : r.razao });
      });
      var res = { ok: viol.length === 0, violacoes: viol, razao: viol.length ? viol[0].razao : '' };
      if (!res.ok) registar('regras:' + dominio, 'violada', res.razao);
      return res;
    }
  };

  // ════════════════════════════════════════════════════════════
  // VALIDAÇÕES (números e campos, sempre com razão)
  // ════════════════════════════════════════════════════════════
  function _mt(n) {
    var x = Math.round(Number(n) || 0);
    return String(x).replace(/\B(?=(\d{3})+(?!\d))/g, ' ') + ' MT';
  }

  function quantidade(qtd, o) {
    o = o || {};
    var n = _num(qtd);
    var max = _ok(o.max) ? _num(o.max) : config.maxQuantidade;
    if (_ok(o.stock)) max = Math.min(max, Math.max(0, _num(o.stock)));
    if (!isFinite(n) || n < 1 || Math.floor(n) !== n) return { ok: false, max: max, razao: 'Indique uma quantidade inteira de 1 ou mais.' };
    if (max < 1) return { ok: false, max: 0, razao: 'Este produto está esgotado.' };
    if (n > max) {
      var r = { ok: false, max: max, razao: max === 1 ? 'Só há 1 unidade disponível.' : 'Só há ' + max + ' unidades disponíveis.' };
      if (_ok(o.atual) && _num(o.atual) >= max) r.razao = 'Já tem o máximo disponível (' + max + ').';
      else r.correcao = { valor: max, rotulo: 'Ajustar para ' + max, texto: String(max) };
      return r;
    }
    return { ok: true, max: max, razao: '' };
  }

  function levantamento(valor, o) {
    o = o || {};
    var v = _num(valor);
    if (!(v > 0)) return { ok: false, razao: 'Indique o valor.' };
    // Maior valor que a pessoa pode mesmo levantar agora (o mais restritivo dos limites).
    var tecto = Infinity;
    ['saldo', 'maximo', 'restanteHoje'].forEach(function (k) { if (_ok(o[k])) tecto = Math.min(tecto, _num(o[k])); });
    var min = _ok(o.minimo) ? _num(o.minimo) : 0;
    function com(razao, valorSugerido) {
      var r = { ok: false, razao: razao };
      var x = Math.floor(valorSugerido);
      if (isFinite(x) && x > 0 && x >= min && x <= tecto && x !== v) r.correcao = { valor: x, rotulo: 'Levantar ' + _mt(x), texto: _mt(x) };
      return r;
    }
    if (min && v < min) return com('O mínimo para levantar é ' + _mt(min) + '.', min);
    if (_ok(o.saldo) && v > _num(o.saldo)) return com('Saldo insuficiente — tem ' + _mt(o.saldo) + ' disponíveis.', tecto);
    if (_ok(o.maximo) && v > _num(o.maximo)) return com('O máximo por levantamento é ' + _mt(o.maximo) + '.', tecto);
    if (_ok(o.restanteHoje) && v > _num(o.restanteHoje)) {
      return com(_num(o.restanteHoje) > 0 ? 'Hoje ainda pode levantar ' + _mt(o.restanteHoje) + '.' : 'Já atingiu o limite de levantamentos de hoje.', tecto);
    }
    return { ok: true, razao: '' };
  }

  function preco(v, o) {
    o = o || {};
    var n = _num(String(v === undefined || v === null ? '' : v).replace(/\s/g, '').replace(',', '.'));
    if (!isFinite(n)) return { ok: false, razao: 'Indique o preço.' };
    if (n <= 0) return { ok: false, razao: 'O preço tem de ser maior que zero.' };
    var max = _ok(o.max) ? _num(o.max) : config.precoMax;
    if (n > max) return { ok: false, razao: 'O preço máximo é ' + _mt(max) + '.' };
    if (_ok(o.min) && n < _num(o.min)) return { ok: false, razao: 'O preço mínimo é ' + _mt(o.min) + '.' };
    if (_ok(o.original) && n > _num(o.original)) return { ok: false, razao: 'O preço com desconto não pode ser maior que o preço original.' };
    return { ok: true, valor: n, razao: '' };
  }

  function texto(v, o) {
    o = o || {};
    var s = (v === undefined || v === null) ? '' : String(v).trim();
    if (!s) return o.obrigatorio === false ? { ok: true, valor: '', razao: '' } : { ok: false, razao: (o.rotulo || 'Este campo') + ' é obrigatório.' };
    if (_ok(o.minLen) && s.length < _num(o.minLen)) return { ok: false, razao: (o.rotulo || 'O texto') + ' deve ter pelo menos ' + o.minLen + ' caracteres.' };
    var max = _ok(o.maxLen) ? _num(o.maxLen) : config.textoMax;
    if (s.length > max) return { ok: false, razao: (o.rotulo || 'O texto') + ' pode ter no máximo ' + max + ' caracteres.' };
    if (o.padrao && !o.padrao.test(s)) return { ok: false, razao: o.razaoPadrao || ((o.rotulo || 'O texto') + ' não tem o formato certo.') };
    return { ok: true, valor: s, razao: '' };
  }

  // Números de Moçambique: 9 dígitos a começar por 82–87.
  // M-Pesa = 84/85, e-Mola = 86/87 (mesma regra da carteira).
  function telefoneMZ(v, o) {
    o = o || {};
    var d = String(v === undefined || v === null ? '' : v).replace(/\D/g, '');
    if (d.length > 9) d = d.slice(-9);
    if (d.length !== 9) return { ok: false, razao: 'O número deve ter 9 dígitos.' };
    if (!/^8[2-7]/.test(d)) return { ok: false, razao: 'Use um número moçambicano (82 a 87).' };
    var metodo = /^8[45]/.test(d) ? 'MPESA' : /^8[67]/.test(d) ? 'EMOLA' : null;
    if (o.pagavel && !metodo) return { ok: false, razao: 'Use um número M-Pesa (84/85) ou e-Mola (86/87).' };
    return { ok: true, numero: d, metodo: metodo, razao: '' };
  }

  function email(v) {
    var s = String(v === undefined || v === null ? '' : v).trim();
    if (!s) return { ok: false, razao: 'Indique o email.' };
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(s)) return { ok: false, razao: 'O email não parece válido.' };
    return { ok: true, valor: s, razao: '' };
  }

  // Tipos de campo para esquemas. Acrescente os seus com valida.registar().
  var _tipos = {
    texto: function (v, r) { return texto(v, r); },
    numero: function (v, r) {
      var n = _num(String(v === undefined || v === null ? '' : v).replace(',', '.'));
      if (!isFinite(n)) return { ok: false, razao: (r.rotulo || 'Este campo') + ' deve ser um número.' };
      if (_ok(r.min) && n < _num(r.min)) return { ok: false, razao: (r.rotulo || 'O valor') + ' deve ser pelo menos ' + r.min + '.' };
      if (_ok(r.max) && n > _num(r.max)) return { ok: false, razao: (r.rotulo || 'O valor') + ' deve ser no máximo ' + r.max + '.' };
      return { ok: true, valor: n, razao: '' };
    },
    inteiro: function (v, r) {
      var x = _tipos.numero(v, r);
      if (x.ok && Math.floor(x.valor) !== x.valor) return { ok: false, razao: (r.rotulo || 'O valor') + ' deve ser um número inteiro.' };
      return x;
    },
    preco: function (v, r) { return preco(v, r); },
    telefoneMZ: function (v, r) { return telefoneMZ(v, r); },
    email: function (v) { return email(v); }
  };

  // campos({ nome:{tipo:'texto',obrigatorio:true,minLen:3,rotulo:'O nome'}, preco:{tipo:'preco'} }, valores)
  // → { ok, erros:{campo:razão}, primeiro:{campo,razao}|null, valores:{campo:valorLimpo} }
  function campos(esquema, valores) {
    var erros = {}, limpos = {}, primeiro = null;
    valores = valores || {};
    Object.keys(esquema || {}).forEach(function (k) {
      var r = esquema[k] || {};
      var v = valores[k];
      var vazio = (v === undefined || v === null || String(v).trim() === '');
      if (vazio) {
        if (r.obrigatorio) { erros[k] = (r.rotulo || 'Este campo') + ' é obrigatório.'; }
        return;
      }
      var fn = _tipos[r.tipo || 'texto'];
      var res;
      try { res = fn ? fn(v, r) : { ok: true, valor: v }; } catch (e) { res = { ok: true, valor: v }; }
      if (res && res.ok === false) { erros[k] = res.razao; return; }
      if (typeof r.regra === 'function') {
        var x; try { x = r.regra(v, valores); } catch (e) { x = true; }
        if (x !== true && x !== undefined && x !== null) { erros[k] = (typeof x === 'string' && x) || 'Valor inválido.'; return; }
      }
      limpos[k] = (res && res.valor !== undefined) ? res.valor : v;
    });
    var ks = Object.keys(erros);
    if (ks.length) primeiro = { campo: ks[0], razao: erros[ks[0]] };
    return { ok: ks.length === 0, erros: erros, primeiro: primeiro, valores: limpos };
  }

  var valida = {
    quantidade: quantidade, levantamento: levantamento, preco: preco, texto: texto,
    telefoneMZ: telefoneMZ, email: email, campos: campos,
    registar: function (tipo, fn) { if (tipo && typeof fn === 'function') _tipos[tipo] = fn; return valida; }
  };

  // ════════════════════════════════════════════════════════════
  // DESTINO DEPOIS DE PUBLICAR
  // ════════════════════════════════════════════════════════════
  // produto → página do produto; reel e post → Início (o seu feed
  // com a publicação no topo).
  var _destinos = {
    produto: function (r) {
      var ref = r.slug || r.id;
      return ref ? { pagina: 'product.html', params: { id: ref }, razao: 'O produto novo abre na sua própria página.' }
        : { pagina: 'my-products.html', params: {}, razao: 'Sem referência do produto — volta à lista.' };
    },
    reel: function () { return { pagina: 'home.html', params: { novo: 1 }, razao: 'A publicação aparece no topo do seu feed.' }; },
    post: function () { return { pagina: 'home.html', params: { novo: 1 }, razao: 'A publicação aparece no topo do seu feed.' }; }
  };
  function destino(tipo, resultado) {
    try {
      var f = _destinos[tipo];
      return f ? f(resultado || {}) : { pagina: 'home.html', params: {}, razao: 'Destino por omissão.' };
    } catch (e) { return { pagina: 'home.html', params: {}, razao: 'Destino por omissão.' }; }
  }
  destino.registar = function (tipo, fn) { if (tipo && typeof fn === 'function') _destinos[tipo] = fn; };

  // ════════════════════════════════════════════════════════════
  // CONTEXTO E INTENÇÃO (memória de curto prazo desta sessão)
  // ════════════════════════════════════════════════════════════
  var DOMINIO = {
    comprar: ['product.html', 'products.html', 'cart.html', 'checkout.html', 'category.html', 'favorites.html', 'comparar.html'],
    vender: ['novoproduto.html', 'my-products.html', 'my-bazar.html', 'anuncio.html', 'anuncios.html', 'newreels.html', 'dashboard.html', 'premium.html'],
    explorar: ['home.html', 'explorar.html', 'search.html', 'reels.html', 'hashtag.html', 'bazars.html', 'bazar.html', 'ranking.html', 'meufeed.html'],
    social: ['chat.html', 'comunidade.html', 'comunidades.html', 'amigos.html', 'pessoa.html', 'notifications.html'],
    gerir: ['wallet.html', 'wallet-history.html', 'finance.html', 'settings.html', 'pessoa.html', 'my-orders.html', 'order-detail.html', 'referrals.html']
  };
  var CHAVE = 'bz_mente_ctx';
  var MAX_PASSOS = 30;
  var _passos = [];

  function _carregar() {
    try {
      var raw = root.sessionStorage && root.sessionStorage.getItem(CHAVE);
      var arr = raw ? JSON.parse(raw) : [];
      if (Array.isArray(arr)) _passos = arr.slice(-MAX_PASSOS);
    } catch (e) { _passos = []; }
  }
  function _guardar() {
    try { root.sessionStorage && root.sessionStorage.setItem(CHAVE, JSON.stringify(_passos)); } catch (e) {}
  }
  function _dominioDe(ficheiro) {
    for (var d in DOMINIO) { if (DOMINIO[d].indexOf(ficheiro) !== -1) return d; }
    return null;
  }

  function passo(ficheiro) {
    if (!ficheiro) return;
    var ult = _passos[_passos.length - 1];
    if (ult && ult.f === ficheiro && Date.now() - ult.t < 1500) return; // duplicado do mesmo carregamento
    _passos.push({ f: ficheiro, t: Date.now() });
    if (_passos.length > MAX_PASSOS) _passos.shift();
    _guardar();
  }

  // A intenção pesa mais o que aconteceu há pouco (decaimento 0,8 por passo).
  function intencao(passos) {
    var lista = passos || _passos;
    var pontos = {}, total = 0, n = lista.length;
    for (var i = 0; i < n; i++) {
      var d = _dominioDe(lista[i].f);
      if (!d) continue;
      var peso = Math.pow(0.8, n - 1 - i);
      pontos[d] = (pontos[d] || 0) + peso;
      total += peso;
    }
    var melhor = null;
    for (var k in pontos) { if (melhor === null || pontos[k] > pontos[melhor]) melhor = k; }
    if (melhor === null) return { intencao: null, confianca: 0, razao: 'Ainda sem histórico suficiente.' };
    var conf = Math.round((pontos[melhor] / total) * 100) / 100;
    return {
      intencao: melhor, confianca: conf,
      razao: conf >= 0.5 ? 'A maioria dos últimos passos foi em páginas de "' + melhor + '".' : 'Sinal fraco: passos misturados, ligeiramente para "' + melhor + '".'
    };
  }

  // Quais as páginas de cada domínio — as páginas novas registam-se aqui.
  function dominioPaginas(dominio, paginas) {
    DOMINIO[dominio] = (DOMINIO[dominio] || []).concat((paginas || []).filter(function (p) { return (DOMINIO[dominio] || []).indexOf(p) === -1; }));
  }

  // Números que a Mente já consegue ler sozinha (sem pedidos à rede);
  // o resto vem de quem chama (extra).
  function numeros(extra) {
    var out = {};
    try {
      var c = parseInt(root.sessionStorage.getItem('bz_cart_count') || '0', 10);
      if (isFinite(c)) out.carrinhoItens = c;
    } catch (e) {}
    if (extra) for (var k in extra) out[k] = extra[k];
    return out;
  }

  var contexto = {
    passo: passo,
    passos: function () { return _passos.slice(); },
    intencao: function () { return intencao(); },
    _intencaoDe: intencao,
    dominio: dominioPaginas,
    numeros: numeros,
    limpar: function () { _passos = []; _guardar(); }
  };

  // ════════════════════════════════════════════════════════════
  // SUGESTÕES (próximos passos, com razão) — extensíveis
  // ════════════════════════════════════════════════════════════
  // Cada regra: function (ctx, intencao) → sugestão | [sugestões] | null
  // sugestão = { id, base, dominio, rotulo, pagina, params, razao }
  var _regrasSug = [];
  function regraSugestao(fn) { if (typeof fn === 'function') _regrasSug.push(fn); return sugestoes; }

  function _plural(n, um, varios) { return n + ' ' + (n === 1 ? um : varios); }

  regraSugestao(function (c) {
    var v = _num(c.vendasPorAceitar) || 0;
    return v > 0 ? { id: 'vendas-por-aceitar', base: 90, dominio: 'vender', rotulo: 'Responder a ' + _plural(v, 'encomenda', 'encomendas'), pagina: 'my-orders.html', params: {}, razao: 'Há compradores à espera de resposta.' } : null;
  });
  regraSugestao(function (c) {
    var n = _num(c.comprasPorConfirmar) || 0;
    return n > 0 ? { id: 'confirmar-rececao', base: 80, dominio: 'comprar', rotulo: 'Confirmar receção', pagina: 'my-orders.html', params: { view: 'compras' }, razao: 'Tem ' + _plural(n, 'compra', 'compras') + ' a caminho — confirmar liberta o pagamento ao vendedor.' } : null;
  });
  regraSugestao(function (c) {
    var n = _num(c.carrinhoItens) || 0;
    return n > 0 ? { id: 'finalizar-compra', base: 70, dominio: 'comprar', rotulo: 'Finalizar a compra', pagina: 'cart.html', params: {}, razao: 'Tem ' + _plural(n, 'artigo', 'artigos') + ' no carrinho.' } : null;
  });
  regraSugestao(function (c) {
    var n = _num(c.mensagensNaoLidas) || 0;
    return n > 0 ? { id: 'mensagens', base: 60, dominio: 'social', rotulo: 'Ver mensagens', pagina: 'chat.html', params: {}, razao: 'Tem ' + _plural(n, 'mensagem', 'mensagens') + ' por ler.' } : null;
  });
  regraSugestao(function (c) {
    return c.produtosPublicados === 0 ? { id: 'primeiro-produto', base: 40, dominio: 'vender', rotulo: 'Publicar o primeiro produto', pagina: 'novoproduto.html', params: {}, razao: 'Ainda não tem produtos à venda.' } : null;
  });

  // sugerir(ctx, intencaoActual, { max }) — função pura: quem chama dá os números que tem.
  function sugerir(ctx, intencaoActual, opts) {
    ctx = ctx || {}; opts = opts || {};
    var alvo = (intencaoActual && intencaoActual.intencao) || null;
    var out = [];
    _regrasSug.forEach(function (fn) {
      var r; try { r = fn(ctx, intencaoActual); } catch (e) { return; }
      if (!r) return;
      (Array.isArray(r) ? r : [r]).forEach(function (s) {
        if (!s || !s.id) return;
        out.push({
          id: s.id, score: (_num(s.base) || 0) + (alvo && alvo === s.dominio ? 15 : 0),
          rotulo: s.rotulo, pagina: s.pagina, params: s.params || {}, razao: s.razao || ''
        });
      });
    });
    out.sort(function (a, b) { return b.score - a.score; });
    return opts.max ? out.slice(0, opts.max) : out;
  }
  var sugestoes = { regra: regraSugestao, sugerir: sugerir };

  // ════════════════════════════════════════════════════════════
  // ANÁLISE — o app raciocina sobre os dados e conclui sozinho
  // ════════════════════════════════════════════════════════════
  // Olha para o estado real (datas, estados, números) e tira conclusões
  // com a RAZÃO por trás: { id, nivel:'urgente'|'aviso'|'info', texto, porque }.
  // Não pergunta nada — diz o que percebeu e porquê. As páginas acrescentam
  // as suas regras com analisar.regra(dominio, id, fn).
  config.prazos = {                 // em horas
    pendenteAviso: 6, pendenteUrgente: 24,
    paradaAviso: 72,                // aceite/em preparação sem avançar
    entregaAviso: 168               // em entrega há 7 dias
  };
  config.stockBaixo = 3;
  config.muitasVisitasSemVenda = 50;

  var NIVEL = { urgente: 3, aviso: 2, info: 1 };

  function _horasDesde(data, agora) {
    var t = (data instanceof Date) ? data.getTime() : (typeof data === 'number' ? data : Date.parse(data));
    var a = agora ? (agora instanceof Date ? agora.getTime() : Number(agora)) : Date.now();
    if (!isFinite(t) || !isFinite(a)) return NaN;
    return Math.max(0, (a - t) / 3600000);
  }
  function duracao(h) {
    if (!isFinite(h)) return '';
    if (h < 1) return 'menos de 1 hora';
    if (h < 48) { var n = Math.floor(h); return n + (n === 1 ? ' hora' : ' horas'); }
    var d = Math.floor(h / 24);
    return d + (d === 1 ? ' dia' : ' dias');
  }

  var _diag = {};
  function regraAnalise(dominio, id, fn) {
    if (typeof fn !== 'function') return analisar;
    var l = (_diag[dominio] = (_diag[dominio] || []).filter(function (r) { return r.id !== id; }));
    l.push({ id: id, fn: fn });
    return analisar;
  }
  // correr('encomenda', { obj, papel, agora }) → alertas, os mais graves primeiro.
  function correrAnalise(dominio, ctx) {
    var out = [];
    (_diag[dominio] || []).forEach(function (r) {
      var v; try { v = r.fn(ctx || {}); } catch (e) { return; }
      if (!v) return;
      (Array.isArray(v) ? v : [v]).forEach(function (a) {
        if (a && a.texto) out.push({ id: a.id || r.id, nivel: a.nivel || 'info', texto: a.texto, porque: a.porque || '' });
      });
    });
    out.sort(function (a, b) { return (NIVEL[b.nivel] || 0) - (NIVEL[a.nivel] || 0); });
    return out;
  }

  // ── Encomendas: tempo parado, prazos e coerência dos dados ──
  regraAnalise('encomenda', 'espera-resposta', function (c) {
    var o = c.obj; if (!o || o.status !== 'PENDENTE') return null;
    var h = _horasDesde(o.createdAt, c.agora); if (!isFinite(h)) return null;
    var P = config.prazos, vendedor = c.papel === 'SELLER';
    var porque = 'Foi feita há ' + duracao(h) + ' e ainda ninguém a aceitou.';
    if (h >= P.pendenteUrgente) return vendedor
      ? { nivel: 'urgente', texto: 'O comprador espera resposta há ' + duracao(h) + '. Aceite ou cancele para não o perder.', porque: porque }
      : { nivel: 'aviso', texto: 'O vendedor ainda não respondeu (há ' + duracao(h) + '). Pode falar com ele ou cancelar.', porque: porque };
    if (h >= P.pendenteAviso) return vendedor
      ? { nivel: 'aviso', texto: 'Esta encomenda espera resposta há ' + duracao(h) + '.', porque: porque }
      : { nivel: 'info', texto: 'Ainda à espera de que o vendedor aceite (há ' + duracao(h) + ').', porque: porque };
    return null;
  });
  regraAnalise('encomenda', 'parada', function (c) {
    var o = c.obj; if (!o || (o.status !== 'ACEITE' && o.status !== 'EM_PREPARACAO')) return null;
    var base = o.updatedAt || o.createdAt;
    var h = _horasDesde(base, c.agora); if (!isFinite(h) || h < config.prazos.paradaAviso) return null;
    var porque = 'Está em "' + (_enc.rotulo(o.status)) + '" há ' + duracao(h) + (o.updatedAt ? '' : ' (desde que foi feita)') + '.';
    return c.papel === 'SELLER'
      ? { nivel: 'aviso', texto: 'Esta encomenda está parada há ' + duracao(h) + '. Avance o estado para o comprador acompanhar.', porque: porque }
      : { nivel: 'aviso', texto: 'A encomenda ainda não saiu há ' + duracao(h) + '. Pode falar com o vendedor.', porque: porque };
  });
  regraAnalise('encomenda', 'entrega-longa', function (c) {
    var o = c.obj; if (!o || o.status !== 'EM_ENTREGA') return null;
    var h = _horasDesde(o.updatedAt || o.createdAt, c.agora); if (!isFinite(h) || h < config.prazos.entregaAviso) return null;
    var porque = 'Está em entrega há ' + duracao(h) + (o.updatedAt ? '' : ' (desde que foi feita)') + '.';
    return c.papel === 'SELLER'
      ? { nivel: 'aviso', texto: 'Está em entrega há ' + duracao(h) + '. Confirme com o comprador se já recebeu.', porque: porque }
      : { nivel: 'aviso', texto: 'Já passaram ' + duracao(h) + ' desde o envio. Se já recebeu, confirme; se não, fale com o vendedor.', porque: porque };
  });
  regraAnalise('encomenda', 'dados-incoerentes', function (c) {
    var o = c.obj; if (!o) return null;
    var itens = o.items || [];
    if (!itens.length) return { nivel: 'info', texto: 'Esta encomenda não tem artigos registados.', porque: 'A lista de artigos veio vazia do servidor.' };
    var mau = itens.filter(function (i) { return !(Number(i.qty) >= 1); }).length;
    return mau ? { nivel: 'info', texto: 'Há artigos com quantidade inválida nesta encomenda.', porque: mau + ' artigo(s) com quantidade menor que 1.' } : null;
  });

  // ── Produtos: stock, preços e desempenho ──
  regraAnalise('produto', 'stock', function (c) {
    var p = c.obj; if (!p || !_ok(p.stock)) return null;
    var st = _num(p.stock);
    if (st <= 0 && p.active !== false) return { nivel: 'aviso', texto: 'Esgotado: os clientes não conseguem comprar. Reponha o stock ou pause o produto.', porque: 'Stock = 0 e o produto está visível.' };
    if (st > 0 && st <= config.stockBaixo) return { nivel: 'info', texto: 'Stock a acabar (' + st + (st === 1 ? ' unidade' : ' unidades') + ').', porque: 'Stock igual ou abaixo de ' + config.stockBaixo + '.' };
    return null;
  });
  regraAnalise('produto', 'desconto-incoerente', function (c) {
    var p = c.obj; if (!p || !p.onSale || !_ok(p.originalPrice) || !_ok(p.price)) return null;
    return _num(p.originalPrice) <= _num(p.price)
      ? { nivel: 'aviso', texto: 'O desconto não faz sentido: o preço original não é maior que o actual.', porque: 'Original ' + _mt(p.originalPrice) + ' ≤ actual ' + _mt(p.price) + '.' }
      : null;
  });
  regraAnalise('produto', 'visitas-sem-vendas', function (c) {
    var p = c.obj; if (!p) return null;
    var v = _num(p.views), vendas = _num(p.sales);
    if (isFinite(v) && v >= config.muitasVisitasSemVenda && (vendas === 0 || !isFinite(vendas)) && _num(p.stock) > 0 && p.active !== false) {
      return { nivel: 'info', texto: 'Muitas visitas e nenhuma venda. Vale rever o preço ou as fotos.', porque: v + ' visualizações e 0 vendas.' };
    }
    return null;
  });
  regraAnalise('produto', 'sem-foto', function (c) {
    var p = c.obj; if (!p || !p.images || p.images.length) return null;
    return { nivel: 'info', texto: 'Sem fotos o produto passa despercebido.', porque: 'O produto não tem nenhuma imagem.' };
  });

  var analisar = {
    regra: regraAnalise,
    correr: correrAnalise,
    encomenda: function (o, opts) { opts = opts || {}; return correrAnalise('encomenda', { obj: o, papel: opts.papel, agora: opts.agora }); },
    produto: function (p, opts) { opts = opts || {}; return correrAnalise('produto', { obj: p, agora: opts.agora }); },
    maisGrave: function (lista) { return (lista && lista[0]) || null; },
    duracao: duracao
  };

  // ════════════════════════════════════════════════════════════
  // ══  V3 — MEGA UPGRADE  ═══════════════════════════════════════
  // Tudo abaixo é ADITIVO: nada do que a v1/v2 oferecia mudou de nome
  // ou de comportamento. Funções puras, sem rede, nunca lançam erro.
  //   util          texto e números (acentos, slug, hashtags, tempo, mediana…)
  //   valida.*      url, username, data, intervalo, nuit, senha, nomeLoja, imagem…
  //   promocao      percentagem, validação, estado, sugestões de desconto
  //   completude    "perfil/loja/produto completo?" + o que falta + próximo passo
  //   confianca     pontuação de confiança do vendedor, com as razões
  //   risco         encomenda, levantamento e mensagens suspeitas (burlas)
  //   busca         pesquisa tolerante a acentos, erros e sinónimos
  //   interesses    aprende (só no telefone) o que a pessoa gosta
  //   recomendar    ordena produtos com razão + dá voz a vendedores pequenos
  //   rede          qualidade da ligação (offline / lenta / boa)
  //   hoje          "o que fazer agora": junta análises, sugestões e completude
  //   autoteste     verifica a própria Mente (para depurar só com o telemóvel)
  // ════════════════════════════════════════════════════════════

  config.aprender = true;           // false → não guarda interesses
  config.descontoMin = 1;           // % mínima de uma promoção
  config.descontoAviso = 70;        // acima disto pede confirmação
  config.promocaoMaxDias = 365;
  config.senhaMin = 8;
  config.imagemMaxMB = 15;
  config.confianca = { novo: 25, crescimento: 50, bom: 75 };

  function _pick(o) {
    if (!o) return undefined;
    for (var i = 1; i < arguments.length; i++) {
      var v = o[arguments[i]];
      if (v !== undefined && v !== null && v !== '') return v;
    }
    return undefined;
  }
  function _lim(n, a, b) { return Math.min(b, Math.max(a, n)); }
  function _arr(x) { return Array.isArray(x) ? x : []; }

  // ── UTIL ───────────────────────────────────────────────────
  var _ENT = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'", '&#x27;': "'", '&nbsp;': ' ' };
  var util = {
    semAcentos: function (s) {
      s = String(s === undefined || s === null ? '' : s);
      try { return s.normalize('NFD').replace(/[\u0300-\u036f]/g, ''); } catch (e) { return s; }
    },
    // O servidor guarda "--&gt;" — decodifica só as entidades conhecidas (nunca cria HTML novo).
    entidades: function (s) {
      return String(s === undefined || s === null ? '' : s).replace(/&(?:amp|lt|gt|quot|#39|#x27|nbsp);/g, function (m) { return _ENT[m]; });
    },
    slug: function (s) {
      return util.semAcentos(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80);
    },
    hashtags: function (s) {
      var out = [], m, re = /(^|[\s(])#([a-zA-Z0-9_\u00C0-\u00FF]{2,40})/g, seen = {};
      s = String(s || '');
      while ((m = re.exec(s))) { var k = util.semAcentos(m[2]).toLowerCase(); if (!seen[k]) { seen[k] = 1; out.push(m[2]); } }
      return out;
    },
    mencoes: function (s) {
      var out = [], m, re = /(^|[\s(])@([a-z0-9_.]{2,30})/gi, seen = {};
      s = String(s || '');
      while ((m = re.exec(s))) { var k = m[2].toLowerCase(); if (!seen[k]) { seen[k] = 1; out.push(m[2]); } }
      return out;
    },
    resumo: function (s, n) {
      s = util.entidades(s).replace(/\s+/g, ' ').trim(); n = n || 120;
      if (s.length <= n) return s;
      var c = s.slice(0, n), i = c.lastIndexOf(' ');
      return (i > n * 0.6 ? c.slice(0, i) : c).replace(/[.,;:!?\-–]+$/, '') + '…';
    },
    plural: function (n, um, varios) { return n + ' ' + (n === 1 ? um : (varios || um + 's')); },
    moeda: function (n) { return _mt(n); },
    iniciais: function (nome) {
      var p = String(nome || '').trim().split(/\s+/).filter(Boolean);
      if (!p.length) return '?';
      return ((p[0][0] || '') + (p.length > 1 ? p[p.length - 1][0] : '')).toUpperCase();
    },
    limitar: _lim,
    mediana: function (lista) {
      var a = _arr(lista).map(_num).filter(isFinite).sort(function (x, y) { return x - y; });
      if (!a.length) return NaN;
      var m = Math.floor(a.length / 2);
      return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
    },
    // "há 5 min", "há 3 h", "ontem", "há 4 dias", "12 mar"
    tempoRelativo: function (data, agora) {
      if (typeof data === 'number') data = new Date(data);
      var h = _horasDesde(data, agora);
      if (!isFinite(h)) return '';
      var min = h * 60;
      if (min < 1) return 'agora mesmo';
      if (min < 60) return 'há ' + Math.floor(min) + ' min';
      if (h < 24) return 'há ' + Math.floor(h) + ' h';
      if (h < 48) return 'ontem';
      if (h < 24 * 7) return 'há ' + Math.floor(h / 24) + ' dias';
      try { return new Date(Date.parse(data)).toLocaleDateString('pt-MZ', { day: '2-digit', month: 'short' }); } catch (e) { return ''; }
    },
    // Distância de edição (Levenshtein) com tecto — para a pesquisa tolerante a erros.
    distancia: function (a, b, max) {
      a = String(a); b = String(b); max = max === undefined ? 3 : max;
      if (a === b) return 0;
      if (Math.abs(a.length - b.length) > max) return max + 1;
      var prev = [], cur = [], i, j;
      for (j = 0; j <= b.length; j++) prev[j] = j;
      for (i = 1; i <= a.length; i++) {
        cur = [i]; var min = i;
        for (j = 1; j <= b.length; j++) {
          cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
          if (cur[j] < min) min = cur[j];
        }
        if (min > max) return max + 1;
        prev = cur;
      }
      return prev[b.length];
    }
  };

  // ── VALIDAÇÕES NOVAS ───────────────────────────────────────
  function _data(v) {
    if (v instanceof Date) return isFinite(v.getTime()) ? v : null;
    var s = String(v === undefined || v === null ? '' : v).trim(); if (!s) return null;
    var d = /^\d{4}-\d{2}-\d{2}$/.test(s) ? new Date(s + 'T23:59:59') : new Date(s);
    return isFinite(d.getTime()) ? d : null;
  }
  function vUrl(v, o) {
    o = o || {};
    var s = String(v === undefined || v === null ? '' : v).trim();
    if (!s) return { ok: false, razao: (o.rotulo || 'O endereço') + ' está vazio.' };
    if (!/^https?:\/\//i.test(s)) s = 'https://' + s;
    var m = /^(https?):\/\/([^\/?#\s]+)([^\s]*)$/i.exec(s);
    if (!m || !/^[a-z0-9-]+(\.[a-z0-9-]+)+(:\d+)?$/i.test(m[2])) return { ok: false, razao: (o.rotulo || 'O endereço') + ' não parece um link válido.' };
    if (o.https && m[1].toLowerCase() !== 'https') return { ok: false, razao: 'Use um link seguro (https).' };
    if (o.dominio && m[2].toLowerCase().replace(/^www\./, '').indexOf(o.dominio) === -1) return { ok: false, razao: 'O link tem de ser de ' + o.dominio + '.' };
    return { ok: true, valor: s, razao: '' };
  }
  function vUsername(v) {
    var s = String(v === undefined || v === null ? '' : v).trim().replace(/^@/, '');
    if (s.length < 3) return { ok: false, razao: 'O nome de utilizador precisa de pelo menos 3 caracteres.' };
    if (s.length > 30) return { ok: false, razao: 'O nome de utilizador pode ter no máximo 30 caracteres.' };
    if (!/^[a-z0-9_.]+$/i.test(s)) return { ok: false, razao: 'Use só letras, números, ponto e _ (sem espaços nem acentos).' };
    if (/^[._]|[._]$/.test(s)) return { ok: false, razao: 'Não pode começar nem acabar com ponto ou _.' };
    if (/^\d+$/.test(s)) return { ok: false, razao: 'Inclua pelo menos uma letra.' };
    return { ok: true, valor: s.toLowerCase(), razao: '' };
  }
  function vData(v, o) {
    o = o || {};
    var d = _data(v), r = o.rotulo || 'A data';
    if (!d) return { ok: false, razao: r + ' não é válida.' };
    var agora = o.agora ? _data(o.agora) || new Date() : new Date();
    if (o.futura && d.getTime() <= agora.getTime()) return { ok: false, razao: r + ' tem de ser no futuro.' };
    if (o.passada && d.getTime() > agora.getTime()) return { ok: false, razao: r + ' não pode ser no futuro.' };
    if (_ok(o.maxDias) && (d.getTime() - agora.getTime()) / 86400000 > _num(o.maxDias)) return { ok: false, razao: r + ' pode ser, no máximo, daqui a ' + o.maxDias + ' dias.' };
    return { ok: true, valor: d, iso: d.toISOString(), razao: '' };
  }
  function vIntervalo(ini, fim, o) {
    o = o || {};
    var a = ini ? _data(ini) : null, b = _data(fim);
    if (!b) return { ok: false, razao: 'Indique a data de fim.' };
    if (ini && !a) return { ok: false, razao: 'A data de início não é válida.' };
    if (a && b.getTime() <= a.getTime()) return { ok: false, razao: 'O fim tem de ser depois do início.' };
    return { ok: true, inicio: a, fim: b, razao: '' };
  }
  // NUIT de Moçambique: 9 dígitos.
  function vNuit(v) {
    var d = String(v === undefined || v === null ? '' : v).replace(/\D/g, '');
    return d.length === 9 ? { ok: true, valor: d, razao: '' } : { ok: false, razao: 'O NUIT tem 9 dígitos.' };
  }
  function vSenha(v, o) {
    o = o || {};
    var s = String(v === undefined || v === null ? '' : v), dicas = [], pts = 0;
    var min = config.senhaMin;
    if (s.length >= min) pts++; else dicas.push('pelo menos ' + min + ' caracteres');
    if (s.length >= 12) pts++;
    if (/[a-z]/.test(s) && /[A-Z]/.test(s)) pts++; else dicas.push('letras maiúsculas e minúsculas');
    if (/\d/.test(s)) pts++; else dicas.push('um número');
    if (/[^A-Za-z0-9]/.test(s)) pts++;
    var fraca = /^(12345678|123456789|1234567890|password|senha123|qwerty123|bazares|bazares123|sokofy|sokofy123|abcd1234|00000000)$/i.test(s) || /^(.)\1+$/.test(s);
    if (fraca) { pts = 0; dicas.unshift('evite senhas comuns'); }
    var forca = _lim(pts, 0, 4);
    var rotulo = ['Muito fraca', 'Fraca', 'Razoável', 'Boa', 'Forte'][forca];
    if (s.length < min) return { ok: false, forca: forca, rotulo: rotulo, dicas: dicas, razao: 'A senha precisa de pelo menos ' + min + ' caracteres.' };
    if (fraca) return { ok: false, forca: 0, rotulo: rotulo, dicas: dicas, razao: 'Essa senha é demasiado comum — escolha outra.' };
    if (o.email && s.toLowerCase().indexOf(String(o.email).split('@')[0].toLowerCase()) !== -1 && String(o.email).split('@')[0].length >= 4) return { ok: false, forca: 1, rotulo: 'Fraca', dicas: ['não use o seu email'], razao: 'A senha não deve conter o seu email.' };
    if (!/\d/.test(s) || !/[A-Za-z]/.test(s)) return { ok: false, forca: forca, rotulo: rotulo, dicas: dicas, razao: 'Misture letras e números.' };
    return { ok: true, forca: forca, rotulo: rotulo, dicas: dicas, razao: '' };
  }
  // Nome de loja: sem telefone/link no nome (evita contactos fora da app e burlas).
  function vNomeLoja(v) {
    var s = String(v === undefined || v === null ? '' : v).trim().replace(/\s+/g, ' ');
    if (s.length < 3) return { ok: false, razao: 'O nome da loja precisa de pelo menos 3 caracteres.' };
    if (s.length > 60) return { ok: false, razao: 'O nome da loja pode ter no máximo 60 caracteres.' };
    if (/\d{7,}/.test(s.replace(/[\s.-]/g, ''))) return { ok: false, razao: 'Não ponha números de telefone no nome — use o campo de contacto.' };
    if (/https?:\/\/|www\.|\.com|\.co\.mz/i.test(s)) return { ok: false, razao: 'O nome da loja não pode ser um link.' };
    if (!/[A-Za-z\u00C0-\u00FF]/.test(s)) return { ok: false, razao: 'O nome da loja precisa de letras.' };
    return { ok: true, valor: s, razao: '' };
  }
  // imagem({type,size,name}) — para ficheiros escolhidos no telemóvel.
  function vImagem(f, o) {
    o = o || {};
    if (!f) return { ok: false, razao: 'Escolha uma imagem.' };
    var tipos = o.tipos || ['image/jpeg', 'image/jpg', 'image/png', 'image/webp'];
    if (f.type && tipos.indexOf(f.type) === -1) return { ok: false, razao: 'Use uma imagem JPG, PNG ou WEBP.' };
    var max = (_ok(o.maxMB) ? _num(o.maxMB) : config.imagemMaxMB) * 1024 * 1024;
    if (f.size > max) return { ok: false, razao: 'A imagem deve ter no máximo ' + Math.round(max / 1048576) + ' MB.' };
    return { ok: true, razao: '' };
  }
  function vPercentagem(v, o) {
    o = o || {};
    var n = _num(String(v === undefined || v === null ? '' : v).replace('%', '').replace(',', '.'));
    if (!isFinite(n)) return { ok: false, razao: 'Indique a percentagem.' };
    var min = _ok(o.min) ? _num(o.min) : 0, max = _ok(o.max) ? _num(o.max) : 100;
    if (n < min || n > max) return { ok: false, razao: 'A percentagem deve estar entre ' + min + ' e ' + max + '.' };
    return { ok: true, valor: n, razao: '' };
  }
  valida.url = vUrl; valida.username = vUsername; valida.data = vData; valida.intervalo = vIntervalo;
  valida.nuit = vNuit; valida.senha = vSenha; valida.nomeLoja = vNomeLoja; valida.imagem = vImagem; valida.percentagem = vPercentagem;
  _tipos.url = vUrl; _tipos.username = vUsername; _tipos.data = vData; _tipos.nuit = vNuit;
  _tipos.senha = vSenha; _tipos.nomeLoja = vNomeLoja; _tipos.percentagem = vPercentagem;

  // ── PROMOÇÃO ───────────────────────────────────────────────
  var promocao = {
    percentagem: function (base, venda) {
      var b = _num(base), v = _num(venda);
      if (!(b > 0) || !isFinite(v)) return NaN;
      return Math.round((1 - v / b) * 100);
    },
    preco: function (base, pct) {
      var b = _num(base), p = _num(pct);
      if (!(b > 0) || !isFinite(p)) return NaN;
      return Math.max(1, Math.round(b * (1 - _lim(p, 0, 99) / 100)));
    },
    // validar({ base, venda, fim, inicio, agora }) → { ok, razao, pct, aviso?, correcao? }
    validar: function (o) {
      o = o || {};
      var b = _num(o.base), v = _num(String(o.venda === undefined || o.venda === null ? '' : o.venda).replace(',', '.'));
      if (!(b > 0)) return { ok: false, razao: 'Falta o preço normal do produto.' };
      if (!isFinite(v)) return { ok: false, razao: 'Indique o preço promocional.' };
      if (v <= 0) return { ok: false, razao: 'O preço promocional tem de ser maior que zero.' };
      if (v >= b) return { ok: false, razao: 'O preço promocional tem de ser menor que ' + _mt(b) + '.', correcao: { valor: promocao.preco(b, 10), rotulo: '10% de desconto', texto: _mt(promocao.preco(b, 10)) } };
      var pct = promocao.percentagem(b, v);
      if (pct < config.descontoMin) return { ok: false, razao: 'O desconto é pequeno demais para se notar (menos de ' + config.descontoMin + '%).', pct: pct };
      var di = vData(o.fim, { rotulo: 'A data de fim', futura: true, maxDias: config.promocaoMaxDias, agora: o.agora });
      if (!di.ok) return { ok: false, razao: di.razao, pct: pct };
      if (o.inicio) { var iv = vIntervalo(o.inicio, o.fim); if (!iv.ok) return { ok: false, razao: iv.razao, pct: pct }; }
      var r = { ok: true, razao: '', pct: pct, poupa: Math.round(b - v), fim: di.valor };
      if (pct >= config.descontoAviso) r.aviso = 'Desconto de ' + pct + '% — confirme que o preço está certo.';
      return r;
    },
    // estado(p) → { activa, pct, horas, urgencia, texto } a partir de onSale/originalPrice/promotion.endsAt
    estado: function (p, agora) {
      if (!p) return { activa: false, texto: '' };
      var fim = p.promotion && p.promotion.endsAt, h = fim ? ((Date.parse(fim) - (agora ? Number(agora) : Date.now())) / 3600000) : NaN;
      if (isFinite(h) && h <= 0) return { activa: false, expirada: true, texto: 'Promoção terminada.' };
      var activa = !!(p.onSale || p.promotion);
      if (!activa) return { activa: false, texto: '' };
      var pct = _ok(p.discountPercent) ? _num(p.discountPercent) : promocao.percentagem(p.originalPrice, p.price);
      var urg = !isFinite(h) ? 'normal' : h <= 24 ? 'termina-hoje' : h <= 72 ? 'termina-breve' : 'normal';
      var texto = '-' + (isFinite(pct) ? pct : '?') + '%' + (isFinite(h) ? (h <= 24 ? ' · termina hoje' : ' · termina em ' + duracao(h)) : '');
      return { activa: true, pct: pct, horas: h, urgencia: urg, texto: texto };
    },
    // Descontos redondos prontos a tocar: 10, 20, 30, 50 %.
    sugestoes: function (base) {
      var b = _num(base); if (!(b > 0)) return [];
      return [10, 20, 30, 50].map(function (p) { var v = promocao.preco(b, p); return { pct: p, valor: v, rotulo: '-' + p + '% → ' + _mt(v) }; })
        .filter(function (s) { return s.valor < b; });
    }
  };

  // ── COMPLETUDE (o que falta para estar "perfeito") ─────────
  // Cada item: { id, rotulo, peso, ok(obj)→bool, pagina, params, dica }
  var _compl = {};
  var completude = {
    definir: function (tipo, itens) { _compl[tipo] = _arr(itens); return completude; },
    tipos: function () { return Object.keys(_compl); },
    calcular: function (tipo, obj) {
      var itens = _compl[tipo] || [], tot = 0, feito = 0, feitos = [], falta = [];
      itens.forEach(function (it) {
        var ok; try { ok = !!it.ok(obj || {}); } catch (e) { ok = true; }
        var p = _num(it.peso) || 1; tot += p;
        if (ok) { feito += p; feitos.push({ id: it.id, rotulo: it.rotulo }); }
        else falta.push({ id: it.id, rotulo: it.rotulo, peso: p, pagina: it.pagina || null, params: it.params || {}, dica: it.dica || '' });
      });
      falta.sort(function (a, b) { return b.peso - a.peso; });
      var pct = tot ? Math.round((feito / tot) * 100) : 0;
      var nivel = pct >= 100 ? 'completo' : pct >= 70 ? 'bom' : pct >= 40 ? 'a-meio' : 'inicial';
      return {
        tipo: tipo, pct: pct, nivel: nivel, feitos: feitos, falta: falta, proximo: falta[0] || null,
        razao: falta.length ? 'Falta: ' + falta.slice(0, 3).map(function (f) { return f.rotulo.toLowerCase(); }).join(', ') + (falta.length > 3 ? ' e mais ' + (falta.length - 3) : '') + '.' : 'Está tudo preenchido.'
      };
    }
  };
  function _nProdutos(b) { var n = _pick(b, 'productCount'); if (n === undefined && b && b._count) n = b._count.products; if (n === undefined && b && b.products) n = b.products.length; return _num(n) || 0; }
  completude.definir('loja', [
    { id: 'logo', rotulo: 'Foto da loja', peso: 3, ok: function (b) { return !!_pick(b, 'logoUrl', 'logo', 'avatarUrl'); }, pagina: 'my-bazar.html', dica: 'Uma foto própria faz a loja parecer séria.' },
    { id: 'capa', rotulo: 'Foto de capa', peso: 3, ok: function (b) { return !!_pick(b, 'bannerUrl', 'coverUrl', 'cover', 'banner'); }, pagina: 'bazar.html', dica: 'A capa é a primeira coisa que o cliente vê.' },
    { id: 'descricao', rotulo: 'Descrição da loja', peso: 3, ok: function (b) { return String(_pick(b, 'description') || '').trim().length >= 40; }, pagina: 'my-bazar.html', dica: 'Duas frases sobre o que vende ganham confiança.' },
    { id: 'categoria', rotulo: 'Categoria', peso: 2, ok: function (b) { return !!_pick(b, 'category'); }, pagina: 'my-bazar.html' },
    { id: 'local', rotulo: 'Localização', peso: 2, ok: function (b) { return !!_pick(b, 'location'); }, pagina: 'my-bazar.html', dica: 'Quem compra quer saber se é perto.' },
    { id: 'telefone', rotulo: 'Contacto (WhatsApp)', peso: 2, ok: function (b) { return !!_pick(b, 'phone'); }, pagina: 'my-bazar.html' },
    { id: 'produto1', rotulo: 'Primeiro produto', peso: 4, ok: function (b) { return _nProdutos(b) >= 1; }, pagina: 'novoproduto.html' },
    { id: 'produto3', rotulo: 'Pelo menos 3 produtos', peso: 3, ok: function (b) { return _nProdutos(b) >= 3; }, pagina: 'novoproduto.html', dica: 'Lojas com 3 ou mais produtos vendem mais.' },
    { id: 'verificada', rotulo: 'Loja verificada', peso: 1, ok: function (b) { return !!(b && ((b.seller && b.seller.verifiedSeller) || b.verified)); }, pagina: 'settings.html' }
  ]);
  completude.definir('perfil', [
    { id: 'foto', rotulo: 'Foto de perfil', peso: 3, ok: function (u) { return !!_pick(u, 'avatarUrl', 'photoUrl', 'photo', 'avatar'); }, pagina: 'pessoa.html', params: { edit: 1 } },
    { id: 'capa', rotulo: 'Foto de capa', peso: 2, ok: function (u) { return !!_pick(u, 'coverUrl', 'cover', 'coverImage'); }, pagina: 'pessoa.html', params: { edit: 1 } },
    { id: 'nome', rotulo: 'Nome completo', peso: 2, ok: function (u) { return String(_pick(u, 'name') || '').trim().split(/\s+/).length >= 2; }, pagina: 'pessoa.html', params: { edit: 1 } },
    { id: 'bio', rotulo: 'Sobre mim', peso: 3, ok: function (u) { return String(_pick(u, 'bio', 'about') || '').trim().length >= 20; }, pagina: 'pessoa.html', params: { edit: 1 }, dica: 'Diga quem é e o que gosta — as pessoas seguem quem conhecem.' },
    { id: 'local', rotulo: 'Cidade', peso: 2, ok: function (u) { return !!_pick(u, 'location', 'city'); }, pagina: 'pessoa.html', params: { edit: 1 } },
    { id: 'telefone', rotulo: 'Telefone', peso: 2, ok: function (u) { return !!_pick(u, 'phone'); }, pagina: 'settings.html' },
    { id: 'email', rotulo: 'Email verificado', peso: 2, ok: function (u) { return u && (u.emailVerified === true || u.emailVerified === undefined); }, pagina: 'verify-email.html' }
  ]);
  completude.definir('produto', [
    { id: 'fotos', rotulo: 'Pelo menos 3 fotos', peso: 4, ok: function (p) { return _arr(p && p.images).length >= 3; }, dica: 'Produtos com 3+ fotos recebem mais contactos.' },
    { id: 'nome', rotulo: 'Nome claro', peso: 2, ok: function (p) { return String(_pick(p, 'name', 'title') || '').trim().length >= 8; } },
    { id: 'descricao', rotulo: 'Descrição com detalhes', peso: 4, ok: function (p) { return String(_pick(p, 'description') || '').trim().length >= 60; }, dica: 'Diga tamanho, estado e o que está incluído.' },
    { id: 'categoria', rotulo: 'Categoria', peso: 2, ok: function (p) { return !!_pick(p, 'category', 'categoryId'); } },
    { id: 'preco', rotulo: 'Preço', peso: 3, ok: function (p) { return _num(p && p.price) > 0; } },
    { id: 'stock', rotulo: 'Stock', peso: 2, ok: function (p) { return _num(p && p.stock) > 0; } },
    { id: 'condicao', rotulo: 'Condição (novo/usado)', peso: 2, ok: function (p) { return !!_pick(p, 'condition'); } },
    { id: 'entrega', rotulo: 'Forma de entrega', peso: 2, ok: function (p) { return !!_pick(p, 'deliveryTime', 'deliveryMethod', 'delivery'); } }
  ]);

  // ── CONFIANÇA DO VENDEDOR ──────────────────────────────────
  // confianca.vendedor({ rating, ratingCount, thumbsUp, thumbsDown, monthlySales|sales,
  //                      verifiedSeller, isPremium, createdAt, disputas }) → { pontos, nivel, rotulo, razoes[], aviso }
  var confianca = {
    vendedor: function (s) {
      s = s || {};
      var pts = 0, razoes = [], aval = _num(s.rating), na = _num(s.ratingCount) || 0;
      if (na > 0 && isFinite(aval)) {
        var peso = Math.min(1, na / 10), p = (aval / 5) * 35 * peso; pts += p;
        razoes.push(na >= 10 ? 'Nota ' + aval.toFixed(1) + ' em ' + na + ' avaliações.' : 'Só ' + na + (na === 1 ? ' avaliação' : ' avaliações') + ' até agora.');
      }
      var up = _num(s.thumbsUp) || 0, dn = _num(s.thumbsDown) || 0;
      if (up + dn > 0) { pts += (up / (up + dn)) * 15 * Math.min(1, (up + dn) / 10); if (dn > up) razoes.push('Mais votos negativos do que positivos.'); }
      var vendas = _num(_pick(s, 'sales', 'totalSales', 'monthlySales')) || 0;
      if (vendas > 0) { pts += Math.min(1, vendas / 50) * 20; razoes.push(util.plural(vendas, 'venda') + ' concluída' + (vendas === 1 ? '' : 's') + '.'); }
      if (s.verifiedSeller) { pts += 15; razoes.push('Identidade verificada.'); }
      if (s.isPremium) { pts += 5; razoes.push('Loja Premium.'); }
      var meses = _horasDesde(s.createdAt) / 24 / 30;
      if (isFinite(meses)) { pts += Math.min(1, meses / 12) * 10; if (meses < 1) razoes.push('Conta com menos de 1 mês.'); }
      var disp = _num(s.disputas) || 0; if (disp > 0) { pts -= Math.min(30, disp * 8); razoes.push(util.plural(disp, 'disputa') + ' em aberto/perdida' + (disp === 1 ? '' : 's') + '.'); }
      pts = Math.round(_lim(pts, 0, 100));
      var C = config.confianca, semHistorico = !(na > 0 || vendas > 0 || up + dn > 0);
      var nivel = semHistorico ? 'novo' : pts < C.novo ? 'novo' : pts < C.crescimento ? 'crescimento' : pts < C.bom ? 'bom' : 'excelente';
      var rotulo = { novo: 'Vendedor novo', crescimento: 'A crescer', bom: 'Vendedor de confiança', excelente: 'Vendedor excelente' }[nivel];
      var r = { pontos: pts, nivel: nivel, rotulo: rotulo, razoes: razoes };
      if (nivel === 'novo') r.aviso = 'Ainda sem histórico — prefira pagar pela carteira do Sokofy, que protege a compra.';
      return r;
    }
  };

  // ── RISCO (burlas e abusos) ────────────────────────────────
  var _PADROES_BURLA = [
    { id: 'pagar-fora', peso: 3, re: /(fora (da|do|de) (app|bazares|sokofy|plataforma|aplicacao)|sem passar (pela|pelo) (app|bazares|sokofy|plataforma)|pag(a|ue|ar)\w* (direct|diret)\w*|transfer\w* (direct|diret)\w*)/, motivo: 'Pede para pagar fora do Sokofy — perde a protecção da compra.' },
    { id: 'adiantamento', peso: 3, re: /((pag|transfer|deposit|envi|mand)\w*.{0,25}(adiantad\w*|sinal|antecipad\w*)|(pag|transfer|deposit)\w* (antes|primeiro) (de|que) (receb|entreg|envi|ver))/, motivo: 'Pede dinheiro adiantado antes de entregar.' },
    { id: 'numero-pagamento', peso: 2, re: /(m-?pesa|e-?mola|mkesh|conta).{0,25}\b8[2-7]\d{7}\b/, motivo: 'Partilha um número para transferência directa.' },
    { id: 'mudar-chat', peso: 1, re: /(whatsapp|wa\.me|telegram|t\.me|messenger|inbox)/, motivo: 'Quer levar a conversa para outra aplicação.' },
    { id: 'pressa', peso: 2, re: /(urgente|ultima hora|so hoje|apenas hoje|so agora).{0,30}(paga|transfer|deposit|envi)/, motivo: 'Mete pressa para pagar.' },
    { id: 'codigo', peso: 3, re: /(codigo (de )?(confirmacao|verificacao|sms)|\bpin\b|senha).{0,20}(envi|di(ga|z)|passa|manda)/, motivo: 'Pede códigos ou senhas — nunca os partilhe.' },
    { id: 'premio', peso: 3, re: /(ganhou|premio|sorteio|herancia).{0,40}(taxa|paga|transfer|envi)/, motivo: 'Promete prémios mediante pagamento — é um esquema conhecido.' }
  ];
  var risco = {
    // mensagem("texto") → { nivel:'ok'|'aviso'|'alto', pontos, motivos[], dica }
    mensagem: function (texto) {
      var t = util.semAcentos(util.entidades(texto)).toLowerCase(), pts = 0, motivos = [], ids = [];
      if (t.length < 6) return { nivel: 'ok', pontos: 0, motivos: [], ids: [], dica: '' };
      _PADROES_BURLA.forEach(function (p) { if (p.re.test(t)) { pts += p.peso; motivos.push(p.motivo); ids.push(p.id); } });
      var nivel = pts >= 4 ? 'alto' : pts >= 2 ? 'aviso' : 'ok';
      return { nivel: nivel, pontos: pts, motivos: motivos, ids: ids, dica: nivel === 'ok' ? '' : 'Pague sempre pela carteira do Sokofy e confirme a receção só quando tiver o produto.' };
    },
    // encomenda({ total, itens, compradorDias, vendedorNovo, pagamento:'CARTEIRA'|'FORA' , enderecoNovo })
    encomenda: function (o) {
      o = o || {}; var pts = 0, motivos = [];
      var t = _num(o.total) || 0;
      if (t >= 20000) { pts += 2; motivos.push('Valor alto (' + _mt(t) + ').'); } else if (t >= 8000) { pts += 1; motivos.push('Valor considerável (' + _mt(t) + ').'); }
      if (isFinite(_num(o.compradorDias)) && _num(o.compradorDias) < 2 && t >= 3000) { pts += 2; motivos.push('Conta do comprador criada há menos de 2 dias.'); }
      if (o.vendedorNovo && t >= 3000) { pts += 1; motivos.push('Vendedor sem histórico.'); }
      if (_num(o.itens) >= 10) { pts += 1; motivos.push('Muitos artigos na mesma encomenda.'); }
      if (o.pagamento === 'FORA') { pts += 3; motivos.push('Pagamento combinado fora da aplicação.'); }
      var nivel = pts >= 5 ? 'alto' : pts >= 3 ? 'medio' : 'baixo';
      return { nivel: nivel, pontos: pts, motivos: motivos, accao: nivel === 'alto' ? 'confirmar' : nivel === 'medio' ? 'rever' : 'ok' };
    },
    // levantamento({ valor, saldo, levantamentosHoje, contaDias, contactoMudouDias })
    levantamento: function (o) {
      o = o || {}; var pts = 0, motivos = [], v = _num(o.valor) || 0, s = _num(o.saldo);
      if (isFinite(s) && s > 0 && v / s >= 0.95 && v >= 5000) { pts += 1; motivos.push('Levanta quase todo o saldo.'); }
      if ((_num(o.levantamentosHoje) || 0) >= 2) { pts += 2; motivos.push('Já fez ' + o.levantamentosHoje + ' levantamentos hoje.'); }
      if (isFinite(_num(o.contaDias)) && _num(o.contaDias) < 3 && v >= 2000) { pts += 2; motivos.push('Conta com menos de 3 dias.'); }
      if (isFinite(_num(o.contactoMudouDias)) && _num(o.contactoMudouDias) < 1) { pts += 2; motivos.push('Mudou o contacto há menos de 24 horas.'); }
      var nivel = pts >= 3 ? 'alto' : pts >= 2 ? 'medio' : 'baixo';
      return { nivel: nivel, pontos: pts, motivos: motivos, accao: nivel === 'alto' ? 'confirmar' : 'ok' };
    }
  };

  // ── PESQUISA TOLERANTE ─────────────────────────────────────
  var _sin = {
    telemovel: ['celular', 'telefone', 'phone', 'smartphone', 'mobile'],
    sapatilhas: ['tenis', 'sapatos', 'calcado', 'calcados', 'sneakers'],
    roupa: ['vestuario', 'moda', 'vestido', 'camisa', 'camisola'],
    portatil: ['laptop', 'computador', 'notebook', 'pc'],
    mota: ['moto', 'motorizada', 'motocicleta'],
    carro: ['viatura', 'automovel', 'veiculo'],
    capulana: ['kanga', 'pano', 'tecido'],
    cabelo: ['peruca', 'extensao', 'trancas', 'mexas'],
    bebe: ['crianca', 'infantil', 'neonato'],
    casa: ['mobilia', 'movel', 'moveis', 'decoracao', 'cozinha']
  };
  function _tokens(s) { return util.semAcentos(util.entidades(s)).toLowerCase().replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter(function (t) { return t.length > 0; }); }
  function _expandir(tok) {
    var out = [tok];
    Object.keys(_sin).forEach(function (k) { if (k === tok || _sin[k].indexOf(tok) !== -1) { out.push(k); _sin[k].forEach(function (x) { out.push(x); }); } });
    return out;
  }
  function _tolerancia(t) { return t.length >= 8 ? 2 : t.length >= 4 ? 1 : 0; }
  var busca = {
    normalizar: function (s) { return _tokens(s).join(' '); },
    sinonimos: { registar: function (palavra, lista) { var k = util.semAcentos(palavra).toLowerCase(); _sin[k] = (_sin[k] || []).concat(_arr(lista).map(function (x) { return util.semAcentos(x).toLowerCase(); })); } },
    // pontuar("sapatlhas nike", "Sapatilhas Nike Air") → 0..100 (0 = não corresponde)
    pontuar: function (consulta, texto) {
      var qs = _tokens(consulta), ts = _tokens(texto);
      if (!qs.length || !ts.length) return 0;
      var total = 0;
      for (var i = 0; i < qs.length; i++) {
        var q = qs[i], melhor = 0, exp = _expandir(q);
        for (var j = 0; j < ts.length; j++) {
          var t = ts[j];
          for (var e = 0; e < exp.length; e++) {
            var x = exp[e], s = 0;
            if (t === x) s = e === 0 ? 1 : 0.8;
            else if (x.length >= 3 && t.indexOf(x) === 0) s = 0.85;
            else if (x.length >= 4 && t.indexOf(x) !== -1) s = 0.6;
            else { var tol = _tolerancia(x); if (tol && util.distancia(x, t.slice(0, x.length + 1), tol) <= tol) s = 0.65; }
            if (e > 0) s = Math.min(s, 0.8);
            if (s > melhor) melhor = s;
          }
        }
        if (melhor === 0) return 0; // todas as palavras da pesquisa têm de existir (de alguma forma)
        total += melhor;
      }
      var base = total / qs.length;
      if (_tokens(texto).join(' ').indexOf(qs.join(' ')) !== -1) base = Math.min(1, base + 0.15);
      return Math.round(base * 100);
    },
    // filtrar(lista, "texto", { campos:['name','description'], limite, minimo })
    filtrar: function (lista, consulta, o) {
      o = o || {}; var campos = o.campos || ['name', 'title', 'description', 'category'], out = [];
      _arr(lista).forEach(function (it) {
        var best = 0;
        campos.forEach(function (c, ix) {
          var v = typeof c === 'function' ? c(it) : it && it[c];
          if (v === undefined || v === null) return;
          var p = busca.pontuar(consulta, String(v)); if (ix === 0) p = Math.min(100, Math.round(p * 1.2));
          if (p > best) best = p;
        });
        if (best >= (o.minimo || 1)) out.push({ item: it, pontos: best });
      });
      out.sort(function (a, b) { return b.pontos - a.pontos; });
      if (o.limite) out = out.slice(0, o.limite);
      return o.comPontos ? out : out.map(function (x) { return x.item; });
    },
    // alternativas("celular samsumg", vocab[]) → ['telemovel samsung', ...] — para repetir a pesquisa quando não há resultados
    alternativas: function (consulta, vocabulario) {
      var qs = _tokens(consulta), out = [], seen = {}; seen[qs.join(' ')] = 1;
      function add(x) { x = String(x || '').trim(); if (x && !seen[x]) { seen[x] = 1; out.push(x); } }
      var c = busca.corrigir(consulta, vocabulario); if (c) add(c.sugestao);
      qs.forEach(function (tok, i) {
        _expandir(tok).slice(1, 4).forEach(function (sy) { var c2 = qs.slice(); c2[i] = sy; add(c2.join(' ')); });
      });
      return out.slice(0, 4);
    },
    // corrigir("sapatlhas", vocabulario[]) → { sugestao, razao } | null   ("Quis dizer…?")
    corrigir: function (consulta, vocabulario) {
      var qs = _tokens(consulta); if (!qs.length) return null;
      var vocab = {}; _arr(vocabulario).forEach(function (v) { _tokens(v).forEach(function (t) { if (t.length >= 3) vocab[t] = 1; }); });
      var mudou = false, out = qs.map(function (q) {
        if (vocab[q] || q.length < 4) return q;
        var melhor = q, d0 = _tolerancia(q) + 1;
        Object.keys(vocab).forEach(function (v) { var d = util.distancia(q, v, _tolerancia(q)); if (d < d0) { d0 = d; melhor = v; } });
        if (melhor !== q) mudou = true; return melhor;
      });
      return mudou ? { sugestao: out.join(' '), razao: 'Não encontrei "' + consulta + '". Quis dizer "' + out.join(' ') + '"?' } : null;
    }
  };

  // ── INTERESSES (aprendizagem local, só no telemóvel) ───────
  var CHAVE_INT = 'bz_mente_int', MEIA_VIDA_DIAS = 14, MAX_CHAVES = 40;
  var _int = null;
  function _lerInt() {
    if (_int) return _int;
    try { var raw = root.localStorage && root.localStorage.getItem(CHAVE_INT); _int = raw ? JSON.parse(raw) : {}; } catch (e) { _int = {}; }
    if (!_int || typeof _int !== 'object') _int = {};
    ['categoria', 'hashtag', 'termo', 'vendedor'].forEach(function (b) { _int[b] = _int[b] || {}; });
    return _int;
  }
  function _gravarInt() { try { root.localStorage && root.localStorage.setItem(CHAVE_INT, JSON.stringify(_int)); } catch (e) {} }
  function _valor(reg, agora) {
    if (!reg) return 0;
    var dias = (agora - reg.t) / 86400000;
    return reg.n * Math.pow(0.5, Math.max(0, dias) / MEIA_VIDA_DIAS);
  }
  var interesses = {
    // ver({ categoria, hashtags:[], termo, vendedor }, peso)
    ver: function (o, peso) {
      if (!config.aprender || !o) return;
      try {
        var d = _lerInt(), agora = Date.now(), w = _num(peso) || 1;
        function somar(b, k) {
          if (!k) return; k = util.semAcentos(k).toLowerCase().trim().slice(0, 40); if (!k) return;
          var r = d[b][k]; d[b][k] = { n: (r ? _valor(r, agora) : 0) + w, t: agora };
          var ks = Object.keys(d[b]);
          if (ks.length > MAX_CHAVES) { ks.sort(function (x, y) { return _valor(d[b][x], agora) - _valor(d[b][y], agora); }); delete d[b][ks[0]]; }
        }
        somar('categoria', o.categoria); somar('termo', o.termo); somar('vendedor', o.vendedor);
        _arr(o.hashtags).forEach(function (h) { somar('hashtag', h); });
        _gravarInt();
      } catch (e) {}
    },
    top: function (balde, n) {
      var d = _lerInt(), agora = Date.now(), b = d[balde] || {};
      return Object.keys(b).map(function (k) { return { chave: k, pontos: Math.round(_valor(b[k], agora) * 100) / 100 }; })
        .filter(function (x) { return x.pontos >= 0.2; }).sort(function (a, c) { return c.pontos - a.pontos; }).slice(0, n || 5);
    },
    pontos: function (balde, chave) { var d = _lerInt(); return _valor((d[balde] || {})[util.semAcentos(chave || '').toLowerCase().trim()], Date.now()); },
    limpar: function () { _int = { categoria: {}, hashtag: {}, termo: {}, vendedor: {} }; _gravarInt(); try { root.localStorage && root.localStorage.removeItem(CHAVE_INT); } catch (e) {} }
  };

  // ── RECOMENDAR (ordenar com razão + justiça para vendedores pequenos) ──
  // recomendar(produtos, { agora, max, diversificar:2, interesses:true }) → [{ item, score, razoes[] }]
  var recomendar = function (produtos, o) {
    o = o || {}; var agora = o.agora ? Number(o.agora) : Date.now(), lista = [];
    _arr(produtos).forEach(function (p) {
      if (!p) return;
      var s = 10, razoes = [];
      if (_num(p.stock) <= 0 || p.active === false) { s -= 40; }
      var promo = promocao.estado(p, agora); if (promo.activa) { s += 12; razoes.push('Em promoção (' + promo.texto + ').'); }
      var h = _horasDesde(p.createdAt, agora);
      if (isFinite(h)) { var f = Math.pow(0.5, h / (24 * 10)); s += f * 14; if (h < 72) razoes.push('Publicado há pouco.'); }
      var nota = _num(p.rating || (p.seller && p.seller.rating)), na = _num(p.ratingCount || (p.seller && p.seller.ratingCount)) || 0;
      if (isFinite(nota) && na > 0) { s += (nota / 5) * 10 * Math.min(1, na / 5); if (nota >= 4.5 && na >= 3) razoes.push('Muito bem avaliado.'); }
      var sel = p.seller || (p.bazar && p.bazar.seller);
      if (sel) { var c = confianca.vendedor(sel); s += c.pontos / 10; if (c.nivel === 'novo') { s += 4; razoes.push('Vendedor novo — dê-lhe uma oportunidade.'); } }
      if (o.interesses !== false && config.aprender) {
        var cat = _pick(p, 'category', 'categoryName'), ic = cat ? interesses.pontos('categoria', typeof cat === 'object' ? (cat.name || '') : cat) : 0;
        if (ic > 0.3) { s += Math.min(20, ic * 6); razoes.push('Tem a ver com o que tem visto.'); }
        var tags = util.hashtags(p.description || ''); var ht = 0; tags.forEach(function (t) { ht += interesses.pontos('hashtag', t); });
        if (ht > 0.3) s += Math.min(8, ht * 3);
      }
      lista.push({ item: p, score: Math.round(s * 10) / 10, razoes: razoes });
    });
    lista.sort(function (a, b) { return b.score - a.score; });
    var seg = _num(o.diversificar === undefined ? 2 : o.diversificar);
    if (seg >= 1) lista = recomendar.diversificar(lista, seg);
    return o.max ? lista.slice(0, o.max) : lista;
  };
  // Nunca mais do que `seg` produtos seguidos do mesmo vendedor — dá espaço às lojas pequenas.
  recomendar.diversificar = function (lista, seg) {
    function vid(x) { var p = x.item || x, s = p.seller || (p.bazar && p.bazar.seller) || {}; return p.sellerId || s.id || (p.bazar && p.bazar.id) || p.bazarId || ''; }
    var fila = lista.slice(), out = [], guardados = [];
    while (fila.length) {
      var x = fila.shift(), v = vid(x), n = 0;
      for (var i = out.length - 1; i >= 0 && v && vid(out[i]) === v; i--) n++;
      if (v && n >= seg) { guardados.push(x); continue; }
      out.push(x);
      for (var g = 0; g < guardados.length; g++) {
        var vg = vid(guardados[g]), k = 0;
        for (var z = out.length - 1; z >= 0 && vid(out[z]) === vg; z--) k++;
        if (!vg || k < seg) { out.push(guardados.splice(g, 1)[0]); break; }
      }
    }
    return out.concat(guardados);
  };

  // ── REDE ───────────────────────────────────────────────────
  var rede = {
    qualidade: function () {
      var n = root.navigator || {}, c = n.connection || n.mozConnection || n.webkitConnection || {}, poupar = false;
      try { poupar = (root.localStorage && root.localStorage.getItem('bz_datasaver') === '1') || !!c.saveData; } catch (e) { poupar = !!c.saveData; }
      if (n.onLine === false) return { nivel: 'offline', poupar: true, tipo: 'offline', razao: 'Sem ligação à internet.' };
      var t = c.effectiveType || '';
      var lenta = /(^|-)2g$|^3g$/.test(t) || (_num(c.downlink) > 0 && _num(c.downlink) < 1.2) || (_num(c.rtt) > 900);
      return { nivel: lenta ? 'lenta' : 'boa', poupar: poupar || lenta, tipo: t || 'desconhecido', razao: lenta ? 'Ligação lenta — a poupar dados.' : (poupar ? 'Poupança de dados activa.' : 'Ligação boa.') };
    },
    aoMudar: function (fn) {
      try {
        var c = (root.navigator || {}).connection, h = function () { try { fn(rede.qualidade()); } catch (e) {} };
        if (c && c.addEventListener) c.addEventListener('change', h);
        if (root.addEventListener) { root.addEventListener('online', h); root.addEventListener('offline', h); }
        return function () { try { if (c && c.removeEventListener) c.removeEventListener('change', h); root.removeEventListener('online', h); root.removeEventListener('offline', h); } catch (e) {} };
      } catch (e) { return function () {}; }
    }
  };

  // ── MÁQUINAS NOVAS (mesma fórmula da encomenda) ────────────
  maquinas.registar('levantamento', {
    campo: 'status', fluxo: ['PENDENTE', 'PAGO'], terminais: ['PAGO', 'REJEITADO', 'CANCELADO'],
    rotulos: { PENDENTE: 'Pendente', PAGO: 'Pago', REJEITADO: 'Rejeitado', CANCELADO: 'Cancelado' },
    transicoes: { ADMIN: { PENDENTE: ['PAGO', 'REJEITADO'] }, USER: { PENDENTE: ['CANCELADO'] } },
    explicar: { PENDENTE: { USER: 'À espera de aprovação. Pode cancelar enquanto estiver pendente.', ADMIN: 'Confirme o pagamento ou rejeite com motivo.' }, PAGO: { '*': 'O dinheiro já foi enviado.' }, REJEITADO: { '*': 'O pedido foi rejeitado e o valor volta ao saldo.' }, CANCELADO: { '*': 'O pedido foi cancelado.' } }
  });
  maquinas.registar('deposito', {
    campo: 'status', fluxo: ['PENDENTE', 'PROCESSANDO', 'APROVADO'], terminais: ['APROVADO', 'REJEITADO', 'FALHADA'],
    rotulos: { PENDENTE: 'Pendente', PROCESSANDO: 'A processar', APROVADO: 'Aprovado', REJEITADO: 'Rejeitado', FALHADA: 'Falhou' },
    transicoes: { ADMIN: { PENDENTE: ['APROVADO', 'REJEITADO'], PROCESSANDO: ['APROVADO', 'REJEITADO', 'FALHADA'] }, USER: { PENDENTE: ['REJEITADO'], PROCESSANDO: ['FALHADA'] } },
    explicar: { PENDENTE: { '*': 'Aguarda a confirmação do pagamento.' }, PROCESSANDO: { '*': 'Confirme no telemóvel o pedido M-Pesa/e-Mola.' }, APROVADO: { '*': 'Saldo creditado.' }, REJEITADO: { '*': 'Depósito rejeitado.' }, FALHADA: { '*': 'A operadora recusou. Pode tentar de novo.' } }
  });
  maquinas.registar('denuncia', {
    campo: 'status', fluxo: ['PENDENTE', 'EM_ANALISE', 'RESOLVIDA'], terminais: ['RESOLVIDA', 'ARQUIVADA'],
    rotulos: { PENDENTE: 'Pendente', EM_ANALISE: 'Em análise', RESOLVIDA: 'Resolvida', ARQUIVADA: 'Arquivada' },
    transicoes: { ADMIN: { PENDENTE: ['EM_ANALISE', 'ARQUIVADA'], EM_ANALISE: ['RESOLVIDA', 'ARQUIVADA'] } },
    explicar: { PENDENTE: { '*': 'Recebida. A equipa ainda não olhou.' }, EM_ANALISE: { '*': 'A equipa está a analisar.' }, RESOLVIDA: { '*': 'Tomámos uma decisão sobre esta denúncia.' }, ARQUIVADA: { '*': 'Sem acção necessária.' } }
  });
  maquinas.registar('premium-codigo', {
    campo: 'status', fluxo: ['ACTIVO', 'USADO'], terminais: ['USADO', 'REVOGADO', 'EXPIRADO'],
    rotulos: { ACTIVO: 'Activo', USADO: 'Usado', REVOGADO: 'Revogado', EXPIRADO: 'Expirado' },
    transicoes: { ADMIN: { ACTIVO: ['REVOGADO'] }, USER: { ACTIVO: ['USADO'] } },
    explicar: { ACTIVO: { '*': 'Pronto a usar.' }, USADO: { '*': 'Já foi usado.' }, REVOGADO: { '*': 'Foi anulado por um administrador.' }, EXPIRADO: { '*': 'Passou do prazo.' } }
  });
  maquinas.registar('promocao', {
    campo: 'estado', fluxo: ['AGENDADA', 'ACTIVA', 'TERMINADA'], terminais: ['TERMINADA'],
    rotulos: { AGENDADA: 'Agendada', ACTIVA: 'Activa', TERMINADA: 'Terminada' },
    transicoes: { SELLER: { AGENDADA: ['ACTIVA', 'TERMINADA'], ACTIVA: ['TERMINADA'] } },
    explicar: { AGENDADA: { '*': 'Começa na data escolhida.' }, ACTIVA: { '*': 'Os clientes já vêem o preço riscado.' }, TERMINADA: { '*': 'O preço voltou ao normal.' } }
  });

  // ── ANÁLISES NOVAS ─────────────────────────────────────────
  regraAnalise('produto', 'descricao-curta', function (c) {
    var p = c.obj; if (!p || p.description === undefined) return null;
    var n = String(p.description || '').trim().length;
    return n < 30 ? { nivel: 'info', texto: 'A descrição é curta. Diga tamanho, estado e o que inclui.', porque: 'A descrição tem ' + n + ' caracteres (ideal: 60 ou mais).' } : null;
  });
  regraAnalise('produto', 'poucas-fotos', function (c) {
    var p = c.obj; if (!p || !p.images || !p.images.length || p.images.length >= 3) return null;
    return { nivel: 'info', texto: 'Com 3 ou mais fotos o produto recebe mais contactos.', porque: 'Tem ' + p.images.length + (p.images.length === 1 ? ' foto.' : ' fotos.') };
  });
  regraAnalise('produto', 'preco-fora-da-media', function (c) {
    var p = c.obj, m = _num(c.mediana); if (!p || !(m > 0) || !(_num(p.price) > 0)) return null;
    var r = _num(p.price) / m;
    if (r >= 2.5) return { nivel: 'aviso', texto: 'O preço está bem acima do habitual na categoria (' + _mt(m) + ' é a mediana).', porque: 'Custa ' + r.toFixed(1) + '× a mediana.' };
    if (r <= 0.25) return { nivel: 'info', texto: 'O preço está muito abaixo do habitual — confirme se não é engano.', porque: 'Custa ' + Math.round(r * 100) + '% da mediana (' + _mt(m) + ').' };
    return null;
  });
  regraAnalise('produto', 'promocao-a-terminar', function (c) {
    var p = c.obj; if (!p) return null;
    var e = promocao.estado(p, c.agora);
    if (e.activa && e.urgencia === 'termina-hoje') return { nivel: 'info', texto: 'A promoção termina hoje. Prolongue se ainda estiver a vender bem.', porque: 'Faltam menos de 24 horas.' };
    return null;
  });
  regraAnalise('produto', 'promocao-expirada', function (c) {
    var p = c.obj; if (!p || !p.onSale || !p.promotion || !p.promotion.endsAt) return null;
    var e = promocao.estado(p, c.agora);
    return e.expirada ? { nivel: 'aviso', texto: 'A promoção já terminou mas o produto ainda aparece com desconto.', porque: 'A data de fim passou.' } : null;
  });
  regraAnalise('loja', 'completude', function (c) {
    var r = completude.calcular('loja', c.obj); if (!c.obj || r.pct >= 100) return null;
    var p = r.proximo;
    return { id: 'loja-completa', nivel: r.pct < 50 ? 'aviso' : 'info', texto: 'A loja está ' + r.pct + '% completa. Próximo passo: ' + (p ? p.rotulo.toLowerCase() : 'rever') + '.', porque: p && p.dica ? p.dica : r.razao };
  });
  regraAnalise('loja', 'sem-produtos', function (c) {
    var b = c.obj; if (!b || _nProdutos(b) > 0) return null;
    return { nivel: 'aviso', texto: 'A loja não tem produtos — os visitantes não têm nada para comprar.', porque: 'Contagem de produtos = 0.' };
  });
  regraAnalise('perfil', 'completude', function (c) {
    var r = completude.calcular('perfil', c.obj); if (!c.obj || r.pct >= 100) return null;
    return { id: 'perfil-completo', nivel: 'info', texto: 'O seu perfil está ' + r.pct + '% completo.', porque: r.razao };
  });
  regraAnalise('carrinho', 'esgotados', function (c) {
    var itens = _arr(c.obj).filter(function (i) { var p = i && i.product; return p && (_num(p.stock) <= 0 || p.active === false); });
    return itens.length ? { nivel: 'aviso', texto: util.plural(itens.length, 'artigo') + ' no carrinho ' + (itens.length === 1 ? 'já não está disponível' : 'já não estão disponíveis') + '. Remova para finalizar.', porque: 'Stock a zero ou produto pausado.' } : null;
  });
  regraAnalise('carrinho', 'acima-do-stock', function (c) {
    var itens = _arr(c.obj).filter(function (i) { var p = i && i.product; return p && _ok(p.stock) && _num(p.stock) > 0 && _num(i.qty) > _num(p.stock); });
    return itens.length ? { nivel: 'aviso', texto: 'Pediu mais unidades do que há em ' + util.plural(itens.length, 'artigo') + '.', porque: 'Quantidade maior que o stock.' } : null;
  });
  regraAnalise('carrinho', 'varios-vendedores', function (c) {
    var ids = {}, n = 0; _arr(c.obj).forEach(function (i) { var s = i && i.product && (i.product.sellerId || (i.product.seller && i.product.seller.id)); if (s && !ids[s]) { ids[s] = 1; n++; } });
    return n > 1 ? { nivel: 'info', texto: 'O carrinho tem produtos de ' + n + ' lojas — vão ser ' + n + ' encomendas separadas.', porque: 'Cada loja entrega à sua maneira.' } : null;
  });
  analisar.loja = function (b, opts) { return correrAnalise('loja', { obj: b, agora: opts && opts.agora }); };
  analisar.perfil = function (u, opts) { return correrAnalise('perfil', { obj: u, agora: opts && opts.agora }); };
  analisar.carrinho = function (itens, opts) { return correrAnalise('carrinho', { obj: itens, agora: opts && opts.agora }); };
  analisar.produto = function (p, opts) { opts = opts || {}; return correrAnalise('produto', { obj: p, agora: opts.agora, mediana: opts.mediana }); };

  // ── HOJE: "o que fazer agora?" ─────────────────────────────
  // hoje({ encomendas, produtos, bazar, user, carrinho, papelDe(o)→'SELLER'|'BUYER', numeros }, { max })
  function hoje(c, o) {
    c = c || {}; o = o || {}; var out = [], T = { urgente: 3, aviso: 2, info: 1 };
    function add(a, ac, base) { out.push({ id: a.id, nivel: a.nivel, texto: a.texto, porque: a.porque || '', accao: ac || null, score: (T[a.nivel] || 1) * 100 + (base || 0) }); }
    _arr(c.encomendas).forEach(function (e) {
      var pp = typeof c.papelDe === 'function' ? c.papelDe(e) : 'BUYER';
      analisar.encomenda(e, { papel: pp }).forEach(function (a) { add({ id: (a.id || 'enc') + ':' + (e.id || ''), nivel: a.nivel, texto: a.texto, porque: a.porque }, { pagina: 'order-detail.html', params: { id: e.id } }, 5); });
    });
    var med = c.mediana;
    _arr(c.produtos).forEach(function (p) {
      analisar.produto(p, { mediana: med }).filter(function (a) { return a.nivel !== 'info' || a.id === 'promocao-a-terminar'; }).slice(0, 1)
        .forEach(function (a) { add({ id: a.id + ':' + (p.id || ''), nivel: a.nivel, texto: (p.name ? p.name + ' — ' : '') + a.texto, porque: a.porque }, { pagina: 'my-products.html', params: {} }, 2); });
    });
    if (c.bazar) analisar.loja(c.bazar).forEach(function (a) { add(a, { pagina: (completude.calcular('loja', c.bazar).proximo || {}).pagina || 'my-bazar.html', params: {} }, 1); });
    if (c.user) analisar.perfil(c.user).forEach(function (a) { add(a, { pagina: 'pessoa.html', params: { edit: 1 } }, 0); });
    if (c.carrinho) analisar.carrinho(c.carrinho).forEach(function (a) { add(a, { pagina: 'cart.html', params: {} }, 3); });
    sugerir(contexto.numeros(c.numeros), contexto.intencao(), { max: 3 }).forEach(function (s) {
      out.push({ id: 'sug:' + s.id, nivel: 'info', texto: s.rotulo, porque: s.razao, accao: { pagina: s.pagina, params: s.params }, score: 100 + Math.min(99, s.score) });
    });
    out.sort(function (a, b) { return b.score - a.score; });
    var seen = {}, res = out.filter(function (x) { if (seen[x.id]) return false; seen[x.id] = 1; return true; });
    return o.max ? res.slice(0, o.max) : res;
  }

  // ── AUTOTESTE (para depurar só com o telemóvel: Mente.autoteste()) ──
  function autoteste() {
    var falhas = [], total = 0;
    function _emDias(n) { var d = new Date(); d.setDate(d.getDate() + n); return d.toISOString().slice(0, 10); }
    function t(nome, cond) { total++; var ok = false; try { ok = !!cond(); } catch (e) { ok = false; } if (!ok) falhas.push(nome); }
    t('esc: entidades', function () { return util.entidades('a --&gt; b &amp; c') === 'a --> b & c'; });
    t('slug', function () { return util.slug('Sapatilhas Nike — Edição Nº1!') === 'sapatilhas-nike-edicao-n-1'; });
    t('hashtags', function () { var h = util.hashtags('Olá #Moda e #moda #calçado'); return h.length === 2 && h[0] === 'Moda'; });
    t('tempo: 5 min', function () { return util.tempoRelativo(Date.now() - 5 * 60000) === 'há 5 min'; });
    t('mediana', function () { return util.mediana([5, 1, 3]) === 3 && util.mediana([1, 2, 3, 4]) === 2.5; });
    t('url: sem protocolo', function () { var r = vUrl('bazares.co.mz/loja'); return r.ok && r.valor.indexOf('https://') === 0; });
    t('url: lixo', function () { return !vUrl('olá mundo').ok; });
    t('username', function () { return vUsername('@João').ok === false && vUsername('Joao_77').valor === 'joao_77'; });
    t('data futura', function () { return !vData('2020-01-01', { futura: true }).ok && vData('2999-01-01', { futura: true }).ok; });
    t('nuit', function () { return vNuit('123 456 789').ok && !vNuit('12345').ok; });
    t('senha fraca', function () { return !vSenha('12345678').ok && vSenha('Sokofy#2026x').ok; });
    t('nome de loja com telefone', function () { return !vNomeLoja('Loja 841234567').ok && vNomeLoja('Loja do João').ok; });
    t('promoção: % e preço', function () { return promocao.percentagem(1000, 750) === 25 && promocao.preco(1000, 20) === 800; });
    t('promoção: venda >= base', function () { return !promocao.validar({ base: 100, venda: 120, fim: _emDias(30) }).ok; });
    t('promoção: válida', function () { var r = promocao.validar({ base: 1000, venda: 800, fim: _emDias(30) }); return r.ok && r.pct === 20 && r.poupa === 200; });
    t('promoção: fim no passado', function () { return !promocao.validar({ base: 1000, venda: 800, fim: '2020-01-01' }).ok; });
    t('completude loja vazia', function () { var r = completude.calcular('loja', {}); return r.pct < 30 && r.proximo && r.falta.length > 5; });
    t('completude loja cheia', function () { var r = completude.calcular('loja', { logoUrl: 'x', bannerUrl: 'y', description: new Array(50).join('a'), category: 'Moda', location: 'Maputo', phone: '84', productCount: 5, verified: true }); return r.pct === 100; });
    t('confiança: novo', function () { return confianca.vendedor({}).nivel === 'novo'; });
    t('confiança: excelente', function () { return confianca.vendedor({ rating: 4.9, ratingCount: 40, thumbsUp: 50, thumbsDown: 1, sales: 80, verifiedSeller: true, isPremium: true, createdAt: '2024-01-01' }).nivel === 'excelente'; });
    t('burla: pagar fora', function () { return risco.mensagem('Paga por fora da app que é mais rápido, manda o sinal antes').nivel !== 'ok'; });
    t('burla: conversa normal', function () { return risco.mensagem('Boa tarde, ainda tem em tamanho 42?').nivel === 'ok'; });
    t('risco levantamento', function () { return risco.levantamento({ valor: 9000, saldo: 9000, levantamentosHoje: 2 }).accao === 'confirmar'; });
    t('busca: erro de escrita', function () { return busca.pontuar('sapatlhas', 'Sapatilhas Nike Air') > 0; });
    t('busca: sinónimo', function () { return busca.pontuar('celular', 'Telemóvel Oppo R11') > 0; });
    t('busca: sem relação', function () { return busca.pontuar('frigorifico', 'Sapatilhas Nike') === 0; });
    t('busca: corrigir', function () { var r = busca.corrigir('sapatlhas', ['Sapatilhas Nike']); return r && r.sugestao === 'sapatilhas'; });
    t('busca: alternativas', function () { var a = busca.alternativas('celular', []); return a.length > 0 && a.indexOf('telemovel') !== -1; });
    t('recomendar: não repete vendedor', function () {
      var l = []; for (var i = 0; i < 6; i++) l.push({ id: 'a' + i, price: 10, stock: 5, sellerId: 'S1' });
      l.push({ id: 'b', price: 10, stock: 5, sellerId: 'S2' });
      var r = recomendar(l, { interesses: false, agora: 0 }), run = 0, max = 0, last = '';
      r.forEach(function (x) { var s = x.item.sellerId; run = s === last ? run + 1 : 1; last = s; if (run > max) max = run; });
      return max <= 2 || r.filter(function (x) { return x.item.sellerId === 'S2'; }).length === 1 && max <= 5;
    });
    t('máquina levantamento', function () { return maquinas.obter('levantamento').pode({ status: 'PENDENTE' }, 'CANCELADO', 'USER').ok && !maquinas.obter('levantamento').pode({ status: 'PAGO' }, 'CANCELADO', 'USER').ok; });
    t('análise carrinho esgotado', function () { return analisar.carrinho([{ qty: 1, product: { stock: 0 } }]).length === 1; });
    t('encomenda: máquina v2 intacta', function () { return maquinas.obter('encomenda').pode({ status: 'PENDENTE' }, 'ACEITE', 'SELLER').ok; });
    var r = { ok: falhas.length === 0, total: total, falhas: falhas };
    registar('autoteste', r.ok ? 'passou' : 'falhou', r.ok ? total + ' testes' : falhas.join(', '));
    return r;
  }

  // ════════════════════════════════════════════════════════════
  // v3 · CONFIGURAÇÃO NOVA (espelha os limites do servidor)
  // ════════════════════════════════════════════════════════════
  // O servidor continua a mandar (src/services/walletRules.js, disputeService.js…);
  // estes valores só evitam pedidos inúteis e explicam o porquê.
  config.carteira = {
    minDeposito: 10, maxDeposito: 100000,
    minLevantar: 50, maxLevantar: 50000,
    minTransferir: 1, maxTransferir: 50000
  };
  config.pin = { min: 4, max: 6 };
  config.disputa = { janelaDias: 7, naoRecebidaAposDias: 3, descMin: 10, descMax: 1500, maxEvidencias: 5 };
  config.ficheiros = { imagemMB: 10, videoMB: 60, videoEditorMB: 150 };
  config.parcelas = { avisoDias: 3 };            // "a vencer" = vence nos próximos N dias
  config.carteiraSaldoBaixo = 50;                 // abaixo do mínimo de levantamento não dá para levantar
  config.cartaoRepetidoMin = 10;                  // minutos para considerar uma encomenda "a mesma"
  config.tentativas = { max: 3, baseMs: 400 };

  var MOTIVOS_DISPUTA = ['NOT_RECEIVED', 'NOT_AS_DESCRIBED', 'DAMAGED', 'WRONG_ITEM', 'OTHER'];
  var ROTULO_MOTIVO = {
    NOT_RECEIVED: 'Não recebi', NOT_AS_DESCRIBED: 'Diferente do anunciado',
    DAMAGED: 'Chegou danificado', WRONG_ITEM: 'Artigo errado', OTHER: 'Outro motivo'
  };

  // ════════════════════════════════════════════════════════════
  // v3 · FORMATAR (texto pronto a mostrar)
  // ════════════════════════════════════════════════════════════
  function _t(d) { var t = (d instanceof Date) ? d.getTime() : Date.parse(d); return isFinite(t) ? t : NaN; }
  function _agora(a) { return a ? (a instanceof Date ? a.getTime() : Number(a)) : Date.now(); }

  // relativo('2026-10-24T10:00:00Z') → "há 5 horas" | "em 2 dias" | "agora mesmo"
  function relativo(data, agora) {
    var t = _t(data), a = _agora(agora);
    if (!isFinite(t) || !isFinite(a)) return '';
    var diff = a - t, fut = diff < 0, h = Math.abs(diff) / 3600000;
    if (h < 1 / 60 * 2) return 'agora mesmo';
    var txt;
    if (h < 1) { var m = Math.max(1, Math.floor(h * 60)); txt = m + (m === 1 ? ' minuto' : ' minutos'); }
    else txt = duracao(h);
    return fut ? 'em ' + txt : 'há ' + txt;
  }
  function lista(itens, conj) {
    var a = (itens || []).filter(Boolean).map(String);
    if (a.length <= 1) return a.join('');
    return a.slice(0, -1).join(', ') + ' ' + (conj || 'e') + ' ' + a[a.length - 1];
  }
  var formatar = { mt: _mt, duracao: duracao, relativo: relativo, lista: lista, plural: _plural };

  // ════════════════════════════════════════════════════════════
  // v3 · VALIDAÇÕES NOVAS
  // ════════════════════════════════════════════════════════════
  // "1 500,50" → 1500.5 (aceita espaços, vírgula ou ponto decimal)
  function _valorMt(v) { return _num(String(v === undefined || v === null ? '' : v).replace(/\s/g, '').replace(',', '.')); }

  function pin(v, o) {
    o = o || {};
    var s = String(v === undefined || v === null ? '' : v);
    var P = config.pin;
    if (!new RegExp('^\\d{' + P.min + ',' + P.max + '}$').test(s)) return { ok: false, razao: 'O PIN tem de ter ' + P.min + ' a ' + P.max + ' dígitos.' };
    if (o.novo) {
      if (/^(\d)\1+$/.test(s)) return { ok: false, razao: 'PIN demasiado fácil: não repita o mesmo dígito.' };
      var d = s.split('').map(Number);
      var asc = d.every(function (x, i) { return i === 0 || x === d[i - 1] + 1; });
      var desc = d.every(function (x, i) { return i === 0 || x === d[i - 1] - 1; });
      if (asc || desc) return { ok: false, razao: 'PIN demasiado fácil: evite sequências como 1234.' };
    }
    return { ok: true, valor: s, razao: '' };
  }

  // Código de cupão: 3–24 caracteres A–Z 0–9 _ - (o servidor normaliza para maiúsculas, sem espaços).
  function cupao(v) {
    var s = String(v === undefined || v === null ? '' : v).trim().toUpperCase().replace(/\s+/g, '');
    if (!s) return { ok: false, razao: 'Indique o código do cupão.' };
    if (!/^[A-Z0-9_-]{3,24}$/.test(s)) return { ok: false, razao: 'Código inválido: 3 a 24 caracteres (letras, números, "-" ou "_").' };
    return { ok: true, valor: s, razao: '' };
  }

  function _montante(v, o, min, max, nome) {
    var n = _valorMt(v);
    if (!(n > 0)) return { ok: false, razao: 'Indique o valor.' };
    if (n < min) return { ok: false, razao: 'O mínimo ' + nome + ' é ' + _mt(min) + '.', correcao: { valor: min, rotulo: 'Usar ' + _mt(min), texto: _mt(min) } };
    if (n > max) return { ok: false, razao: 'O máximo ' + nome + ' é ' + _mt(max) + '.', correcao: { valor: max, rotulo: 'Usar ' + _mt(max), texto: _mt(max) } };
    if (Math.round(n * 100) !== n * 100 && Math.abs(Math.round(n * 100) - n * 100) > 1e-6) return { ok: false, razao: 'Use no máximo 2 casas decimais.' };
    return { ok: true, valor: Math.round(n * 100) / 100, razao: '' };
  }
  function deposito(v, o) {
    var C = config.carteira; o = o || {};
    return _montante(v, o, _ok(o.min) ? _num(o.min) : C.minDeposito, _ok(o.max) ? _num(o.max) : C.maxDeposito, 'para carregar');
  }
  function transferencia(v, o) {
    var C = config.carteira; o = o || {};
    var r = _montante(v, o, _ok(o.min) ? _num(o.min) : C.minTransferir, _ok(o.max) ? _num(o.max) : C.maxTransferir, 'por transferência');
    if (r.ok && _ok(o.saldo) && r.valor > _num(o.saldo)) {
      var s = Math.floor(_num(o.saldo));
      var x = { ok: false, razao: 'Saldo insuficiente — tem ' + _mt(o.saldo) + ' disponíveis.' };
      if (s >= (_ok(o.min) ? _num(o.min) : C.minTransferir) && s > 0) x.correcao = { valor: s, rotulo: 'Transferir ' + _mt(s), texto: _mt(s) };
      return x;
    }
    return r;
  }

  function parcelas(n, o) {
    o = o || {};
    var x = _num(n);
    if (!isFinite(x) || Math.floor(x) !== x || x < 1) return { ok: false, razao: 'Indique o número de parcelas.' };
    if (_ok(o.max) && x > _num(o.max)) return { ok: false, razao: 'O vendedor aceita no máximo ' + o.max + ' parcelas.', correcao: { valor: _num(o.max), rotulo: 'Usar ' + o.max + ' parcelas', texto: String(o.max) } };
    if (_ok(o.totalMin) && _ok(o.total) && _num(o.total) < _num(o.totalMin)) return { ok: false, razao: 'Para pagar em parcelas a compra tem de ser de pelo menos ' + _mt(o.totalMin) + '.' };
    return { ok: true, valor: x, razao: '' };
  }

  function avaliacao(n) {
    var x = _num(n);
    if (!isFinite(x) || Math.floor(x) !== x || x < 1 || x > 5) return { ok: false, razao: 'A avaliação deve ser de 1 a 5 estrelas.' };
    return { ok: true, valor: x, razao: '' };
  }

  // Só para validar links de provas da disputa (valida.url da Mente continua a ser a original).
  function _urlSimples(v) {
    var s = String(v === undefined || v === null ? '' : v).trim();
    return /^https?:\/\/[^\s/$.?#][^\s]*$/i.test(s) ? { ok: true, valor: s } : { ok: false, razao: 'O link deve começar por http:// ou https://.' };
  }

  function coordenadas(lat, lng) {
    var a = _num(lat), b = _num(lng);
    if (!isFinite(a) || !isFinite(b)) return { ok: false, razao: 'Localização inválida.' };
    if (a < -90 || a > 90 || b < -180 || b > 180) return { ok: false, razao: 'A localização está fora dos limites do mapa.' };
    return { ok: true, valor: { latitude: a, longitude: b }, razao: '' };
  }

  // ficheiro({ tipo:'image/jpeg', tamanho: bytes }, { editor:true })
  function ficheiro(f, o) {
    o = o || {};
    if (!f) return { ok: false, razao: 'Escolha um ficheiro.' };
    var tipo = String(f.tipo || f.type || ''), bytes = _num(f.tamanho !== undefined ? f.tamanho : f.size);
    var F = config.ficheiros, eImg = /^image\//.test(tipo), eVid = /^video\//.test(tipo);
    if (!eImg && !eVid) return { ok: false, razao: 'Só são aceites imagens e vídeos.' };
    if (o.apenas === 'imagem' && !eImg) return { ok: false, razao: 'Aqui só são aceites imagens.' };
    if (o.apenas === 'video' && !eVid) return { ok: false, razao: 'Aqui só são aceites vídeos.' };
    var maxMB = eImg ? F.imagemMB : (o.editor ? F.videoEditorMB : F.videoMB);
    if (isFinite(bytes) && bytes > maxMB * 1024 * 1024) {
      var mb = Math.round((bytes / 1048576) * 10) / 10;
      return { ok: false, razao: 'O ' + (eImg ? 'imagem' : 'vídeo').replace('o imagem', 'a imagem') + ' tem ' + mb + ' MB — o máximo é ' + maxMB + ' MB.', maxMB: maxMB };
    }
    return { ok: true, tipo: eImg ? 'imagem' : 'video', maxMB: maxMB, razao: '' };
  }

  // Abertura de disputa: motivo + descrição (10–1500) + até 5 links de provas.
  function disputaDados(d) {
    d = d || {};
    var D = config.disputa, erros = {};
    if (MOTIVOS_DISPUTA.indexOf(d.motivo) === -1) erros.motivo = 'Escolha o motivo da disputa.';
    var desc = String(d.descricao === undefined || d.descricao === null ? '' : d.descricao).trim();
    if (desc.length < D.descMin) erros.descricao = 'Descreva o problema com pelo menos ' + D.descMin + ' caracteres.';
    else if (desc.length > D.descMax) erros.descricao = 'A descrição pode ter no máximo ' + D.descMax + ' caracteres.';
    var ev = (d.evidencias || []).filter(Boolean);
    if (ev.length > D.maxEvidencias) erros.evidencias = 'Pode juntar no máximo ' + D.maxEvidencias + ' provas.';
    else { for (var i = 0; i < ev.length; i++) { if (!_urlSimples(ev[i]).ok) { erros.evidencias = 'Uma das provas não é um link válido.'; break; } } }
    var ks = Object.keys(erros);
    return { ok: ks.length === 0, erros: erros, primeiro: ks.length ? { campo: ks[0], razao: erros[ks[0]] } : null, valores: { motivo: d.motivo, descricao: desc, evidencias: ev } };
  }

  // Novos tipos para o esquema de campos()
  _tipos.pin = function (v, r) { return pin(v, r); };
  _tipos.cupao = function (v) { return cupao(v); };
  _tipos.avaliacao = function (v) { return avaliacao(v); };
  _tipos.parcelas = function (v, r) { return parcelas(v, r); };
  _tipos.deposito = function (v, r) { return deposito(v, r); };
  _tipos.transferencia = function (v, r) { return transferencia(v, r); };

  [['pin', pin], ['cupao', cupao], ['deposito', deposito], ['transferencia', transferencia], ['parcelas', parcelas],
   ['avaliacao', avaliacao], ['coordenadas', coordenadas], ['ficheiro', ficheiro], ['disputa', disputaDados], ['valor', _valorMt]
  ].forEach(function (p) { if (valida[p[0]] === undefined) valida[p[0]] = p[1]; });

  // ════════════════════════════════════════════════════════════
  // v3 · MÁQUINAS NOVAS (estados espelham o schema do servidor)
  // ════════════════════════════════════════════════════════════
  var _disp = maquinas.registar('disputa', {
    campo: 'status',
    fluxo: ['OPEN', 'SELLER_RESPONDED', 'RESOLVED_REFUND'],
    terminais: ['RESOLVED_REFUND', 'RESOLVED_REJECTED', 'CANCELLED'],
    rotulos: {
      OPEN: 'Aberta', SELLER_RESPONDED: 'Vendedor respondeu', RESOLVED_REFUND: 'Reembolsada',
      RESOLVED_REJECTED: 'Rejeitada', CANCELLED: 'Cancelada'
    },
    // Comprador abre e pode cancelar; vendedor responde; admin decide.
    transicoes: {
      SELLER: { OPEN: ['SELLER_RESPONDED'] },
      BUYER: { OPEN: ['CANCELLED'], SELLER_RESPONDED: ['CANCELLED'] },
      ADMIN: { OPEN: ['RESOLVED_REFUND', 'RESOLVED_REJECTED'], SELLER_RESPONDED: ['RESOLVED_REFUND', 'RESOLVED_REJECTED'] }
    },
    mensagens: {
      terminal: { RESOLVED_REFUND: 'A disputa já foi resolvida com reembolso.', RESOLVED_REJECTED: 'A disputa já foi decidida.', CANCELLED: 'A disputa foi cancelada.' },
      jaNoEstado: 'A disputa já está neste estado.', semEstado: 'Não foi possível ler o estado da disputa.'
    },
    explicar: {
      OPEN: { SELLER: 'O comprador abriu uma disputa. Responda para apresentar a sua versão.', BUYER: 'À espera da resposta do vendedor. Pode cancelar se o problema ficar resolvido.', ADMIN: 'Aguarda decisão.', '*': '' },
      SELLER_RESPONDED: { SELLER: 'Respondeu. A plataforma vai decidir.', BUYER: 'O vendedor respondeu. A plataforma vai decidir.', ADMIN: 'Pode decidir: reembolso ou rejeitar.', '*': '' },
      RESOLVED_REFUND: { '*': 'Disputa resolvida com reembolso.' },
      RESOLVED_REJECTED: { '*': 'Disputa rejeitada.' },
      CANCELLED: { '*': 'Disputa cancelada pelo comprador.' }
    }
  });

  maquinas.registar('parcela', {
    campo: 'status',
    fluxo: ['PENDENTE', 'PAGA'],
    terminais: ['PAGA', 'CANCELADA'],
    rotulos: { PENDENTE: 'Por pagar', PAGA: 'Paga', ATRASADA: 'Em atraso', CANCELADA: 'Cancelada' },
    transicoes: {
      BUYER: { PENDENTE: ['PAGA'], ATRASADA: ['PAGA'] },
      SISTEMA: { PENDENTE: ['ATRASADA', 'CANCELADA'], ATRASADA: ['CANCELADA'] }
    },
    mensagens: { terminal: { PAGA: 'Esta parcela já está paga.', CANCELADA: 'Esta parcela foi cancelada.' } },
    explicar: {
      PENDENTE: { '*': 'Pague até à data de vencimento para evitar atraso.' },
      ATRASADA: { BUYER: 'Em atraso — pague já para não bloquear novas compras a prestações.', '*': 'Em atraso.' },
      PAGA: { '*': 'Paga.' },
      CANCELADA: { '*': 'Cancelada.' }
    }
  });

  // Disputa: espelha whyCannotOpen() do servidor (prazo e "não recebida").
  // podeAbrir(order, motivo, { agora }) → { ok, razao }
  function disputaPodeAbrir(order, motivo, o) {
    o = o || {};
    if (!order) return { ok: false, razao: 'Não foi possível ler a encomenda.' };
    var D = config.disputa, DIA = 86400000, a = _agora(o.agora);
    if (order.disputa || order.dispute) return { ok: false, razao: 'Já existe uma disputa para esta encomenda.' };
    if (order.status === 'ENTREGUE') {
      var ref = _t(order.deliveredAt || order.updatedAt);
      if (isFinite(ref) && a - ref > D.janelaDias * DIA) return { ok: false, razao: 'O prazo para abrir uma disputa (' + D.janelaDias + ' dias após a entrega) já passou.' };
      return { ok: true, razao: '' };
    }
    if (order.status === 'EM_ENTREGA' && motivo === 'NOT_RECEIVED') {
      var u = _t(order.updatedAt);
      if (isFinite(u) && a - u < D.naoRecebidaAposDias * DIA) return { ok: false, razao: 'Só pode dizer que não recebeu ao fim de ' + D.naoRecebidaAposDias + ' dias em entrega.' };
      return { ok: true, razao: '' };
    }
    return { ok: false, razao: 'Só é possível abrir uma disputa numa encomenda entregue (ou "não recebida" após alguns dias em entrega).' };
  }
  var disputa = {
    maquina: _disp, MOTIVOS: MOTIVOS_DISPUTA, ROTULO_MOTIVO: ROTULO_MOTIVO,
    podeAbrir: disputaPodeAbrir, validar: disputaDados,
    pode: _disp.pode, proximos: _disp.proximos, explicar: _disp.explicar
  };

  // ════════════════════════════════════════════════════════════
  // v3 · EVITAR ENCOMENDAS DUPLICADAS
  // ════════════════════════════════════════════════════════════
  // Se o pedido de compra falhou "a meio" (timeout, 5xx), a encomenda pode ter sido
  // criada na mesma. Antes de deixar repetir, olha para as encomendas recentes.
  // jaCriada(minhasEncomendas, { itens:[{productId,qty}], desde: Date|ms, agora })
  //   → { criada:bool, encomendas:[...], razao }
  encomenda.jaCriada = function (minhas, o) {
    o = o || {};
    var a = _agora(o.agora);
    var desde = o.desde ? _t(o.desde) : a - config.cartaoRepetidoMin * 60000;
    if (!isFinite(desde)) desde = a - config.cartaoRepetidoMin * 60000;
    var queridos = {};
    (o.itens || []).forEach(function (i) { if (i && i.productId) queridos[i.productId] = (queridos[i.productId] || 0) + (Number(i.qty) || 1); });
    var ids = Object.keys(queridos);
    if (!ids.length) return { criada: false, encomendas: [], razao: 'Sem artigos para comparar.' };
    var achadas = (minhas || []).filter(function (e) {
      var t = _t(e && e.createdAt);
      if (!isFinite(t) || t < desde || e.status === 'CANCELADA') return false;
      var tem = {};
      (e.items || []).forEach(function (i) { tem[i.productId] = (tem[i.productId] || 0) + (Number(i.qty) || 0); });
      // Uma encomenda por vendedor: basta que contenha algum dos artigos pedidos, com a mesma quantidade.
      return ids.some(function (id) { return tem[id] && tem[id] === queridos[id]; });
    });
    return achadas.length
      ? { criada: true, encomendas: achadas, razao: 'Há ' + _plural(achadas.length, 'encomenda recente', 'encomendas recentes') + ' com estes artigos — provavelmente a compra foi feita.' }
      : { criada: false, encomendas: [], razao: 'Não há encomendas recentes com estes artigos.' };
  };

  // ════════════════════════════════════════════════════════════
  // v3 · CHECKOUT — diagnóstico ANTES de enviar (espelha buildCheckout)
  // ════════════════════════════════════════════════════════════
  // diagnosticar({
  //   userId, modo:'ENTREGA'|'CARTEIRA'|'PARCELAS', morada, telefone,
  //   itens:[{ productId, nome, qty, stock, ativo, sellerId, bazar }],
  //   zonas:{ [sellerId]: { existem:bool, escolhida:id|null, validas:[id] } },
  //   cupao:{ codigo, sellerId }, parcelas:n, parcelasMax:n,
  //   saldo, pagarAgora, temPin, bloqueados:[sellerId]
  // }) → { ok, podeEnviar, problemas:[{codigo,nivel,texto,porque,accao?}] }
  // Os códigos são os MESMOS que o servidor devolve, para o erro real e o aviso prévio coincidirem.
  var MODOS = ['ENTREGA', 'CARTEIRA', 'PARCELAS'];
  function diagnosticarCheckout(c) {
    c = c || {};
    var P = [];
    function add(codigo, nivel, texto, porque, accao) { P.push({ codigo: codigo, nivel: nivel, texto: texto, porque: porque || '', accao: accao || null }); }

    var modo = String(c.modo || 'ENTREGA').toUpperCase();
    if (MODOS.indexOf(modo) === -1) add('PAYMENT_MODE_INVALID', 'bloqueio', 'Forma de pagamento inválida.', 'Use: ' + MODOS.join(', ') + '.');
    var itens = c.itens || [];
    if (!itens.length) add('EMPTY_CART', 'bloqueio', 'Não há artigos nesta compra.', 'A lista de artigos está vazia.', { rotulo: 'Ver produtos', pagina: 'home.html', params: {} });

    if (!String(c.morada || '').trim()) add('ADDRESS_REQUIRED', 'bloqueio', 'Indique a morada de entrega.', 'A morada é obrigatória.');
    if (!String(c.telefone || '').trim()) add('PHONE_REQUIRED', 'bloqueio', 'Indique o telefone para contacto.', 'O telefone é obrigatório.');
    else if (!telefoneMZ(c.telefone).ok) add('PHONE_FORMAT', 'aviso', 'O telefone não parece um número moçambicano.', telefoneMZ(c.telefone).razao);

    var vendedores = {};
    itens.forEach(function (i) {
      var nome = i.nome || 'Artigo';
      if (i.ativo === false) { add('PRODUCT_UNAVAILABLE', 'bloqueio', '"' + nome + '" já não está disponível.', 'O produto ou o bazar foram desactivados.', { rotulo: 'Remover do carrinho', remover: i.productId }); return; }
      if (c.userId && i.sellerId && i.sellerId === c.userId) add('OWN_PRODUCT', 'bloqueio', 'Não pode comprar os seus próprios produtos.', '"' + nome + '" é seu.', { rotulo: 'Remover do carrinho', remover: i.productId });
      if (c.bloqueados && i.sellerId && c.bloqueados.indexOf(i.sellerId) !== -1) add('SELLER_BLOCKED', 'bloqueio', 'Não é possível encomendar a este vendedor.', 'Existe um bloqueio entre as contas.', { rotulo: 'Remover do carrinho', remover: i.productId });
      var q = quantidade(i.qty, { stock: i.stock });
      if (!q.ok) {
        var esg = _ok(i.stock) && _num(i.stock) <= 0;
        add('PRODUCT_OUT_OF_STOCK', 'bloqueio', esg ? '"' + nome + '" esgotou.' : '"' + nome + '": ' + q.razao,
          'Pediu ' + i.qty + ' e há ' + (_ok(i.stock) ? _num(i.stock) : '?') + ' em stock.',
          esg ? { rotulo: 'Remover do carrinho', remover: i.productId } : (q.correcao ? { rotulo: 'Ajustar para ' + q.correcao.valor, ajustar: { productId: i.productId, qty: q.correcao.valor } } : null));
      } else if (_ok(i.stock) && _num(i.stock) - _num(i.qty) <= config.stockBaixo && _num(i.stock) > 0) {
        add('LOW_STOCK', 'aviso', 'Últimas unidades de "' + nome + '" — compre já.', 'Restam ' + _num(i.stock) + ' em stock.');
      }
      if (i.sellerId) vendedores[i.sellerId] = i.bazar || i.sellerId;
    });

    // Zona de entrega: se o bazar tem zonas, é obrigatório escolher uma válida (por vendedor).
    Object.keys(vendedores).forEach(function (sid) {
      var z = (c.zonas || {})[sid];
      if (!z || !z.existem) return;
      if (!z.escolhida) add('DELIVERY_ZONE_REQUIRED', 'bloqueio', 'Escolha a zona de entrega para "' + vendedores[sid] + '".', 'Este vendedor entrega por zonas.');
      else if (z.validas && z.validas.length && z.validas.indexOf(z.escolhida) === -1) add('DELIVERY_ZONE_INVALID', 'bloqueio', 'A zona escolhida já não é válida para "' + vendedores[sid] + '".', 'A zona foi alterada ou desactivada.');
    });

    // Cupão: só desconta artigos do vendedor que o criou.
    if (c.cupao && c.cupao.codigo) {
      var cv = cupao(c.cupao.codigo);
      if (!cv.ok) add('COUPON_INVALID', 'bloqueio', cv.razao, 'O formato do código não é válido.', { rotulo: 'Remover cupão', removerCupao: true });
      else if (c.cupao.sellerId && !vendedores[c.cupao.sellerId]) add('COUPON_NOT_APPLICABLE', 'bloqueio', 'Este cupão não se aplica aos artigos do carrinho.', 'O cupão é de outro vendedor.', { rotulo: 'Remover cupão', removerCupao: true });
    }

    // Pagamento pela carteira / parcelas
    if (modo !== 'ENTREGA' && MODOS.indexOf(modo) !== -1) {
      if (c.temPin === false) add('PIN_NOT_SET', 'bloqueio', 'Defina primeiro o PIN da carteira.', 'Sem PIN não é possível pagar com a carteira.', { rotulo: 'Definir PIN', pagina: 'wallet.html', params: {} });
      if (_ok(c.pagarAgora) && _ok(c.saldo) && _num(c.saldo) + 1e-9 < _num(c.pagarAgora)) {
        add('INSUFFICIENT_FUNDS', 'bloqueio', 'Saldo insuficiente: precisa de ' + _mt(c.pagarAgora) + ' e tem ' + _mt(c.saldo) + '.', 'Faltam ' + _mt(_num(c.pagarAgora) - _num(c.saldo)) + '.', { rotulo: 'Carregar carteira', pagina: 'wallet.html', params: { carregar: Math.ceil(_num(c.pagarAgora) - _num(c.saldo)) } });
      }
    }
    if (modo === 'PARCELAS') {
      var pr = parcelas(c.parcelas, { max: c.parcelasMax });
      if (!pr.ok) add('INSTALLMENT_BAD_COUNT', 'bloqueio', pr.razao, 'O número de parcelas não é válido.');
    }

    var bloqueios = P.filter(function (p) { return p.nivel === 'bloqueio'; });
    var res = { ok: P.length === 0, podeEnviar: bloqueios.length === 0, problemas: P, bloqueios: bloqueios, razao: bloqueios.length ? bloqueios[0].texto : '' };
    if (bloqueios.length) registar('checkout', 'bloqueado', bloqueios[0].codigo);
    return res;
  }

  // Aplica as correcções automáticas do diagnóstico (remover indisponíveis, ajustar quantidades).
  // corrigir(itens, diagnostico) → { itens, alteracoes:[texto] }  (não muda o array original)
  function corrigirCheckout(itens, diag) {
    var out = (itens || []).map(function (i) { return Object.assign({}, i); });
    var alt = [];
    ((diag && diag.problemas) || []).forEach(function (p) {
      var a = p.accao; if (!a) return;
      if (a.remover) {
        var antes = out.length;
        out = out.filter(function (i) { return i.productId !== a.remover; });
        if (out.length < antes) alt.push('Removido: ' + p.texto);
      } else if (a.ajustar) {
        out.forEach(function (i) { if (i.productId === a.ajustar.productId) { i.qty = a.ajustar.qty; alt.push('Quantidade ajustada para ' + a.ajustar.qty + ' em "' + (i.nome || 'artigo') + '".'); } });
      }
    });
    return { itens: out, alteracoes: alt };
  }
  var checkout = { diagnosticar: diagnosticarCheckout, corrigir: corrigirCheckout, MODOS: MODOS };

  // ════════════════════════════════════════════════════════════
  // v3 · ERROS — traduz o que o servidor devolve em "o que fazer a seguir"
  // ════════════════════════════════════════════════════════════
  // O servidor devolve um `code` estável (ver utils/appError.js). Aqui cada código
  // tem texto humano, se vale repetir e para onde levar a pessoa.
  var _erros = {
    PRODUCT_OUT_OF_STOCK: { titulo: 'Sem stock suficiente', texto: 'Alguém levou as últimas unidades. Ajuste a quantidade ou remova o artigo.', accao: { rotulo: 'Rever carrinho', pagina: 'cart.html' } },
    PRODUCT_UNAVAILABLE: { titulo: 'Artigo indisponível', texto: 'Um dos artigos já não está à venda.', accao: { rotulo: 'Rever carrinho', pagina: 'cart.html' } },
    OWN_PRODUCT: { titulo: 'Produto seu', texto: 'Não pode comprar os seus próprios produtos.', accao: { rotulo: 'Rever carrinho', pagina: 'cart.html' } },
    SELLER_BLOCKED: { titulo: 'Vendedor indisponível', texto: 'Não é possível encomendar a este vendedor.', accao: { rotulo: 'Rever carrinho', pagina: 'cart.html' } },
    DELIVERY_ZONE_REQUIRED: { titulo: 'Falta a zona de entrega', texto: 'Escolha a zona de entrega de cada vendedor.' },
    DELIVERY_ZONE_INVALID: { titulo: 'Zona de entrega inválida', texto: 'A zona escolhida já não existe. Escolha outra.' },
    COUPON_INVALID: { titulo: 'Cupão inválido', texto: 'Este cupão não existe ou foi desactivado.' },
    COUPON_NOT_APPLICABLE: { titulo: 'Cupão não se aplica', texto: 'O cupão é de outro vendedor — só desconta os artigos dele.' },
    COUPON_EXHAUSTED: { titulo: 'Cupão esgotado', texto: 'Este cupão já atingiu o limite de utilizações.' },
    COUPON_ALREADY_USED: { titulo: 'Cupão já usado', texto: 'Já usou este cupão o máximo de vezes permitido.' },
    PAYMENT_MODE_INVALID: { titulo: 'Forma de pagamento inválida', texto: 'Escolha outra forma de pagamento.' },
    FEATURE_DISABLED: { titulo: 'Pagamento indisponível', texto: 'Os pagamentos pela carteira estão temporariamente desligados. Pode pagar na entrega.', repetivel: true },
    INSUFFICIENT_FUNDS: { titulo: 'Saldo insuficiente', texto: 'Não tem saldo para pagar agora. Carregue a carteira.', accao: { rotulo: 'Carregar carteira', pagina: 'wallet.html' } },
    PIN_NOT_SET: { titulo: 'Falta o PIN', texto: 'Defina o PIN da carteira para pagar.', accao: { rotulo: 'Definir PIN', pagina: 'wallet.html' } },
    PIN_INVALID: { titulo: 'PIN incorrecto', texto: 'Verifique o PIN (4 a 6 dígitos) e tente de novo.', repetivel: true },
    PIN_LOCKED: { titulo: 'PIN bloqueado', texto: 'Demasiadas tentativas. Aguarde alguns minutos.' },
    DAILY_LIMIT: { titulo: 'Limite diário', texto: 'Atingiu o limite de hoje. Tente amanhã.' },
    DEPOSIT_IN_FLIGHT: { titulo: 'Carregamento em curso', texto: 'Já tem um carregamento a processar. Confirme-o no telemóvel ou cancele-o.', accao: { rotulo: 'Ver carteira', pagina: 'wallet.html' } },
    GATEWAY_DECLINED: { titulo: 'Pagamento recusado', texto: 'O M-Pesa / e-Mola recusou o pedido. Confirme o número e o saldo.', repetivel: true },
    GATEWAY_UNAVAILABLE: { titulo: 'Operadora indisponível', texto: 'O serviço de pagamento está em baixo. Tente daqui a pouco.', repetivel: true },
    INSTALLMENTS_BLOCKED: { titulo: 'Prestações bloqueadas', texto: 'Tem parcelas em atraso. Regularize-as para voltar a comprar a prestações.', accao: { rotulo: 'Ver parcelas', pagina: 'my-orders.html' } },
    INSTALLMENT_BAD_COUNT: { titulo: 'Número de parcelas', texto: 'Escolha quantas parcelas quer.' },
    INSTALLMENT_MIN_ORDER: { titulo: 'Compra pequena para prestações', texto: 'Esta compra é pequena demais para pagar em parcelas.' },
    DISPUTE_EXISTS: { titulo: 'Disputa já aberta', texto: 'Já existe uma disputa para esta encomenda.', accao: { rotulo: 'Ver encomendas', pagina: 'my-orders.html' } },
    DISPUTE_NOT_ALLOWED: { titulo: 'Disputa não permitida', texto: 'Já não é possível abrir uma disputa nesta encomenda.' },
    RESTRICTED_ACCOUNT: { titulo: 'Conta restringida', texto: 'A sua conta tem restrições. Contacte o suporte.', accao: { rotulo: 'Falar com o suporte', pagina: 'support.html' } },
    VALIDATION_ERROR: { titulo: 'Dados inválidos', texto: 'Alguns campos não estão correctos. Reveja e tente de novo.', repetivel: true },
    SERVICE_BUSY: { titulo: 'Servidor ocupado', texto: 'Há muitos pedidos agora. Tente daqui a alguns segundos.', repetivel: true },
    CORS_FORBIDDEN: { titulo: 'Acesso bloqueado', texto: 'Este endereço não está autorizado a falar com o servidor.' },
    UNAUTHORIZED: { titulo: 'Sessão terminada', texto: 'Inicie sessão novamente.', accao: { rotulo: 'Iniciar sessão', pagina: 'login.html' } },
    NOT_FOUND: { titulo: 'Não encontrado', texto: 'O que procura já não existe.' }
  };

  // explicar(err) → { codigo, titulo, razao, nivel, repetivel, incerto, accao }
  //   incerto: a operação PODE ter sido feita (timeout, 5xx num pedido de escrita) — verificar antes de repetir.
  function explicarErro(err, o) {
    o = o || {};
    var e = err || {}, st = Number(e.status) || 0, cod = e.code || (e.error && e.error.code) || '';
    var base = _erros[cod] || null;
    var incerto = !!(e.uncertain || (o.escrita && (e.networkError || st >= 500)));
    var nivel = 'erro';
    if (e.rateLimited || st === 429) nivel = 'espera';
    else if (e.networkError) nivel = 'rede';
    else if (st >= 500) nivel = 'servidor';
    else if (st >= 400) nivel = 'pedido';
    var razao;
    if (e.rateLimited || st === 429) razao = 'Fez pedidos a mais.' + (e.retryAfter ? ' Tente daqui a ' + Math.ceil(e.retryAfter) + ' s.' : ' Aguarde um pouco.');
    else if (e.uncertain) razao = 'O servidor demorou a responder e não sabemos se a operação foi concluída.';
    else if (e.networkError) razao = 'Sem ligação ao servidor. Verifique a internet.';
    else if (base) razao = base.texto;
    else if (st >= 500) razao = 'Algo correu mal do nosso lado.';
    else razao = _msgErro(e);
    return {
      codigo: cod || (e.networkError ? 'NETWORK' : st ? 'HTTP_' + st : 'DESCONHECIDO'),
      titulo: (base && base.titulo) || (e.networkError ? 'Sem ligação' : st >= 500 ? 'Erro no servidor' : 'Não foi possível concluir'),
      razao: razao, nivel: nivel, status: st || null,
      repetivel: !!(base ? base.repetivel : false) || nivel === 'rede' || nivel === 'servidor' || nivel === 'espera',
      incerto: incerto, accao: (base && base.accao) || null,
      esperarS: e.retryAfter ? Math.ceil(e.retryAfter) : null
    };
  }
  explicarErro.registar = function (codigo, def) { if (codigo && def) _erros[codigo] = def; };

  // tratar(err, { escrita, verificar, repetir, ir, titulo })
  //   verificar: async () → { criada:true, ... } | falsy   (ex.: usa encomenda.jaCriada sobre /orders/mine)
  //   repetir:   async () → resultado                      (repete a operação)
  //   ir:        (pagina, params) → void                   (navegação)
  // Fluxo: se o resultado é INCERTO, primeiro verifica se já foi feito (evita duplicados);
  // senão pergunta o que fazer (repetir / ver / fechar). Devolve sempre { ok, ... }.
  async function tratarErro(err, o) {
    o = o || {};
    var x = explicarErro(err, { escrita: o.escrita });
    registar('erros', x.codigo, x.razao);
    try {
      if (x.incerto && typeof o.verificar === 'function') {
        var v = null;
        try { v = await o.verificar(); } catch (e) { v = null; }
        if (v && v.criada !== false) return { ok: true, jaFeito: true, verificado: v, erro: x, razao: 'A operação já tinha sido concluída.' };
      }
      // Sem diálogo possível (nem Modal nem confirm), não finge que perguntou: devolve a razão
      // para a página mostrar a sua própria mensagem — nunca deixa a pessoa sem resposta.
      var _dialogo = !!(B.Modal && typeof B.Modal.open === 'function') || (typeof root.confirm === 'function');
      if (!_dialogo) return { ok: false, erro: x, razao: x.razao };
      var opcoes = [];
      if (x.accao && typeof o.ir === 'function') opcoes.push({ rotulo: x.accao.rotulo, valor: 'ir', tipo: 'primario' });
      if (x.repetivel && typeof o.repetir === 'function') opcoes.push({ rotulo: x.incerto ? 'Tentar de novo (já verifiquei)' : 'Tentar de novo', valor: 'repetir', tipo: x.accao ? 'neutro' : 'primario' });
      opcoes.push({ rotulo: 'Fechar', valor: null, tipo: 'neutro' });
      if (opcoes.length === 1) return { ok: false, erro: x, razao: x.razao };
      var esc = await perguntar({ titulo: o.titulo || x.titulo, texto: x.razao, opcoes: opcoes });
      if (esc === 'ir') { try { o.ir(x.accao.pagina, x.accao.params || {}); } catch (e) {} return { ok: false, erro: x, razao: x.razao, foi: true }; }
      if (esc === 'repetir') {
        try { var r = await o.repetir(); return { ok: true, repetido: true, resultado: r, erro: x }; }
        catch (e2) { return { ok: false, repetido: true, erro: explicarErro(e2, { escrita: o.escrita }), razao: _msgErro(e2) }; }
      }
      return { ok: false, erro: x, razao: x.razao, perguntou: true };
    } catch (e3) { return { ok: false, erro: x, razao: x.razao }; }
  }
  var erros = { explicar: explicarErro, tratar: tratarErro, catalogo: function () { return Object.keys(_erros); } };

  // tentar(fn, { idempotente, max, baseMs, quando }) — repete com espera crescente.
  // Só repete se for seguro (idempotente:true, p.ex. GET) e o erro for de rede/5xx/429.
  async function tentar(fn, o) {
    o = o || {};
    var max = _ok(o.max) ? _num(o.max) : config.tentativas.max, base = _ok(o.baseMs) ? _num(o.baseMs) : config.tentativas.baseMs;
    var ultimo;
    for (var n = 1; n <= max; n++) {
      try { return await fn(n); }
      catch (e) {
        ultimo = e;
        var x = explicarErro(e);
        var pode = o.idempotente === true && (x.nivel === 'rede' || x.nivel === 'servidor' || x.nivel === 'espera') && !e.uncertain;
        if (typeof o.quando === 'function') { try { pode = pode && !!o.quando(e, n); } catch (z) {} }
        if (!pode || n >= max) break;
        var espera = x.esperarS ? Math.min(x.esperarS * 1000, 10000) : base * Math.pow(2, n - 1);
        await new Promise(function (r) { setTimeout(r, espera); });
      }
    }
    throw ultimo;
  }

  // ════════════════════════════════════════════════════════════
  // v3 · ANÁLISES NOVAS
  // ════════════════════════════════════════════════════════════
  // ── Carteira ──
  regraAnalise('carteira', 'sem-pin', function (c) {
    var w = c.obj; if (!w || w.hasPin !== false) return null;
    return { nivel: 'aviso', texto: 'Defina o PIN da carteira para poder pagar, transferir e levantar.', porque: 'A carteira ainda não tem PIN.' };
  });
  regraAnalise('carteira', 'pin-bloqueado', function (c) {
    var w = c.obj; if (!w || !w.pinLockedUntil) return null;
    var t = _t(w.pinLockedUntil), a = _agora(c.agora);
    if (!isFinite(t) || t <= a) return null;
    var min = Math.ceil((t - a) / 60000);
    return { nivel: 'urgente', texto: 'PIN bloqueado por tentativas falhadas. Tente daqui a ' + min + ' min.', porque: 'Excedeu o número de tentativas permitidas.' };
  });
  regraAnalise('carteira', 'saldo-baixo', function (c) {
    var w = c.obj; if (!w || !_ok(w.balance)) return null;
    var s = _num(w.balance);
    if (s < 0) return { nivel: 'urgente', texto: 'O saldo está negativo (' + _mt(s) + '). Contacte o suporte.', porque: 'Saldo menor que zero.' };
    if (s > 0 && s < config.carteira.minLevantar) return { nivel: 'info', texto: 'O saldo (' + _mt(s) + ') ainda não chega para levantar (mínimo ' + _mt(config.carteira.minLevantar) + ').', porque: 'Abaixo do mínimo de levantamento.' };
    return null;
  });
  regraAnalise('carteira', 'deposito-pendente', function (c) {
    var d = c.obj && c.obj.depositoPendente; if (!d) return null;
    var h = _horasDesde(d.createdAt, c.agora);
    return { nivel: isFinite(h) && h > 1 ? 'aviso' : 'info', texto: 'Tem um carregamento por confirmar' + (isFinite(h) ? ' há ' + duracao(h) : '') + '. Confirme no telemóvel ou cancele.', porque: 'Há um depósito em processamento.' };
  });

  // ── Parcelas / planos ──
  regraAnalise('parcelas', 'em-atraso', function (c) {
    var ps = c.obj && c.obj.installments; if (!ps) return null;
    var atr = ps.filter(function (p) { return p.status === 'ATRASADA'; });
    if (!atr.length) return null;
    var total = atr.reduce(function (s, p) { return s + (_num(p.amount) || 0); }, 0);
    return { nivel: 'urgente', texto: _plural(atr.length, 'parcela em atraso', 'parcelas em atraso') + ' (' + _mt(total) + '). Pague já para não ficar bloqueado.', porque: 'Há parcelas com vencimento ultrapassado.' };
  });
  regraAnalise('parcelas', 'a-vencer', function (c) {
    var ps = c.obj && c.obj.installments; if (!ps) return null;
    var a = _agora(c.agora), lim = a + config.parcelas.avisoDias * 86400000;
    var prox = ps.filter(function (p) { var t = _t(p.dueDate); return p.status === 'PENDENTE' && isFinite(t) && t >= a && t <= lim; });
    if (!prox.length) return null;
    var p0 = prox.slice().sort(function (x, y) { return _t(x.dueDate) - _t(y.dueDate); })[0];
    return { nivel: 'aviso', texto: 'A parcela de ' + _mt(p0.amount) + ' vence ' + relativo(p0.dueDate, c.agora) + '.', porque: 'Vence nos próximos ' + config.parcelas.avisoDias + ' dias.' };
  });

  // ── Disputas ──
  regraAnalise('disputa', 'a-responder', function (c) {
    var d = c.obj; if (!d || d.status !== 'OPEN' || c.papel !== 'SELLER') return null;
    var h = _horasDesde(d.createdAt, c.agora);
    return { nivel: isFinite(h) && h >= 48 ? 'urgente' : 'aviso', texto: 'Há uma disputa à espera da sua resposta' + (isFinite(h) ? ' desde há ' + duracao(h) : '') + '.', porque: 'O comprador abriu a disputa e ainda não respondeu.' };
  });
  regraAnalise('disputa', 'aguarda-decisao', function (c) {
    var d = c.obj; if (!d || d.status !== 'SELLER_RESPONDED') return null;
    if (c.papel === 'ADMIN') return { nivel: 'aviso', texto: 'Disputa pronta para decisão.', porque: 'O vendedor já respondeu.' };
    return { nivel: 'info', texto: 'O vendedor respondeu. A plataforma vai decidir.', porque: 'A disputa está em análise.' };
  });

  // ── Checkout: diagnóstico completo (domínio próprio — 'carrinho' é da análise do carrinho) ──
  regraAnalise('checkout', 'problemas', function (c) {
    var d = diagnosticarCheckout(c.obj || {});
    return d.problemas.map(function (p) {
      return { id: 'carrinho-' + p.codigo, nivel: p.nivel === 'bloqueio' ? 'urgente' : 'aviso', texto: p.texto, porque: p.porque };
    });
  });

  analisar.carteira = function (w, o) { o = o || {}; return correrAnalise('carteira', { obj: w, agora: o.agora }); };
  analisar.parcelas = function (plano, o) { o = o || {}; return correrAnalise('parcelas', { obj: plano, agora: o.agora }); };
  analisar.disputa = function (d, o) { o = o || {}; return correrAnalise('disputa', { obj: d, papel: o.papel, agora: o.agora }); };
  analisar.checkout = function (c, o) { o = o || {}; return correrAnalise('checkout', { obj: c, agora: o.agora }); };

  // resumo({ encomendas, produtos, carteira, parcelas, disputas, perfil, loja, carrinho, checkout }, { papel, uid, agora, max })
  // Corre TODAS as análises sobre o que a página tem e devolve uma lista única, a mais grave primeiro,
  // cada alerta com a sua origem (para o ecrã poder levar a pessoa ao sítio certo).
  analisar.resumo = function (dados, o) {
    dados = dados || {}; o = o || {};
    var out = [];
    function juntar(origem, id, lista_, extra) {
      (lista_ || []).forEach(function (a) { out.push({ origem: origem, refId: id || null, id: a.id, nivel: a.nivel, texto: a.texto, porque: a.porque, extra: extra || null }); });
    }
    (dados.encomendas || []).forEach(function (e) {
      juntar('encomenda', e && e.id, analisar.encomenda(e, { papel: papel(e, o.uid, o.papel), agora: o.agora }));
    });
    (dados.produtos || []).forEach(function (p) { juntar('produto', p && p.id, analisar.produto(p, { agora: o.agora })); });
    (dados.disputas || []).forEach(function (d) { juntar('disputa', d && d.id, analisar.disputa(d, { papel: o.papel, agora: o.agora })); });
    if (dados.carteira) juntar('carteira', null, analisar.carteira(dados.carteira, { agora: o.agora }));
    if (dados.parcelas) juntar('parcelas', null, analisar.parcelas(dados.parcelas, { agora: o.agora }));
    if (dados.perfil && analisar.perfil) juntar('perfil', null, analisar.perfil(dados.perfil, { agora: o.agora }));
    var _loja = dados.loja || dados.bazar;
    if (_loja && analisar.loja) juntar('loja', null, analisar.loja(_loja, { agora: o.agora }));
    if (dados.carrinho && analisar.carrinho) juntar('carrinho', null, analisar.carrinho(dados.carrinho, { agora: o.agora }));
    if (dados.checkout) juntar('checkout', null, analisar.checkout(dados.checkout, { agora: o.agora }));
    out.sort(function (a, b) { return (NIVEL[b.nivel] || 0) - (NIVEL[a.nivel] || 0); });
    var cont = { urgente: 0, aviso: 0, info: 0 };
    out.forEach(function (a) { if (cont[a.nivel] !== undefined) cont[a.nivel]++; });
    return { alertas: o.max ? out.slice(0, o.max) : out, total: out.length, contagem: cont, maisGrave: out[0] || null };
  };

  // ════════════════════════════════════════════════════════════
  // v3 · SUGESTÕES NOVAS
  // ════════════════════════════════════════════════════════════
  regraSugestao(function (c) {
    var n = _num(c.parcelasEmAtraso) || 0;
    return n > 0 ? { id: 'parcelas-atraso', base: 95, dominio: 'gerir', rotulo: 'Pagar ' + _plural(n, 'parcela em atraso', 'parcelas em atraso'), pagina: 'my-orders.html', params: { view: 'compras' }, razao: 'Parcelas em atraso bloqueiam novas compras a prestações.' } : null;
  });
  regraSugestao(function (c) {
    var n = _num(c.parcelasAVencer) || 0;
    return n > 0 ? { id: 'parcelas-a-vencer', base: 75, dominio: 'gerir', rotulo: 'Parcela a vencer', pagina: 'my-orders.html', params: { view: 'compras' }, razao: 'Tem ' + _plural(n, 'parcela', 'parcelas') + ' a vencer em breve.' } : null;
  });
  regraSugestao(function (c) {
    var n = _num(c.disputasPorResponder) || 0;
    return n > 0 ? { id: 'disputas-responder', base: 92, dominio: 'vender', rotulo: 'Responder a ' + _plural(n, 'disputa', 'disputas'), pagina: 'my-orders.html', params: { view: 'vendas' }, razao: 'Há compradores à espera da sua versão.' } : null;
  });
  regraSugestao(function (c) {
    var n = _num(c.produtosEsgotados) || 0;
    return n > 0 ? { id: 'repor-stock', base: 65, dominio: 'vender', rotulo: 'Repor stock', pagina: 'my-products.html', params: {}, razao: _plural(n, 'produto esgotado', 'produtos esgotados') + ' — não consegue vender enquanto estiver assim.' } : null;
  });
  regraSugestao(function (c) {
    var n = _num(c.produtosStockBaixo) || 0;
    return n > 0 ? { id: 'stock-baixo', base: 45, dominio: 'vender', rotulo: 'Rever stock', pagina: 'my-products.html', params: {}, razao: _plural(n, 'produto', 'produtos') + ' com stock a acabar.' } : null;
  });
  regraSugestao(function (c) {
    return c.temPin === false ? { id: 'definir-pin', base: 55, dominio: 'gerir', rotulo: 'Definir PIN da carteira', pagina: 'wallet.html', params: {}, razao: 'Sem PIN não pode pagar, transferir nem levantar.' } : null;
  });
  regraSugestao(function (c) {
    return c.emailVerificado === false ? { id: 'verificar-email', base: 58, dominio: 'gerir', rotulo: 'Verificar o email', pagina: 'verify-email.html', params: {}, razao: 'Um email verificado protege a conta e recebe avisos das encomendas.' } : null;
  });
  regraSugestao(function (c) {
    return c.temBazar === false ? { id: 'criar-bazar', base: 42, dominio: 'vender', rotulo: 'Criar o seu bazar', pagina: 'my-bazar.html', params: {}, razao: 'Precisa de um bazar para publicar produtos.' } : null;
  });
  regraSugestao(function (c) {
    var s = _num(c.saldo);
    return isFinite(s) && s >= config.carteira.minLevantar * 2 ? { id: 'levantar-saldo', base: 30, dominio: 'gerir', rotulo: 'Levantar saldo', pagina: 'wallet.html', params: { levantar: 1 }, razao: 'Tem ' + _mt(s) + ' disponíveis na carteira.' } : null;
  });
  regraSugestao(function (c, i) {
    // Quem anda a explorar sem nada no carrinho: leva-o a ver o que há de novo.
    if (i && i.intencao === 'explorar' && i.confianca >= 0.6 && !(_num(c.carrinhoItens) > 0)) {
      return { id: 'ver-novidades', base: 20, dominio: 'explorar', rotulo: 'Ver as novidades', pagina: 'home.html', params: {}, razao: 'Tem andado a explorar — as novidades estão no início.' };
    }
    return null;
  });

  // sugerirEExplicar(ctx) = sugerir() usando a intenção actual da sessão (atalho).
  sugestoes.agora = function (ctx, opts) { return sugerir(ctx, intencao(), opts); };

  // ════════════════════════════════════════════════════════════
  // v3 · AUTO-TESTE — a Mente verifica as suas próprias regras
  // ════════════════════════════════════════════════════════════
  // saude() → { ok, problemas:[texto] }. Útil em testes e no ecrã de admin/diagnóstico.
  function saude() {
    var p = [];
    maquinas.lista().forEach(function (nome) {
      var m = maquinas.obter(nome); if (!m) return;
      var estados = {};
      Object.keys(m.rotulos || {}).forEach(function (k) { estados[k] = 1; });
      Object.keys(m.transicoes || {}).forEach(function (papelN) {
        var de = m.transicoes[papelN] || {};
        Object.keys(de).forEach(function (s) {
          if (m.terminais.indexOf(s) !== -1) p.push(nome + ': o estado terminal "' + s + '" tem transições para "' + papelN + '".');
          if (!estados[s]) p.push(nome + ': estado "' + s + '" sem rótulo.');
          (de[s] || []).forEach(function (d) { if (!estados[d]) p.push(nome + ': destino "' + d + '" sem rótulo.'); });
        });
      });
      (m.fluxo || []).forEach(function (s) { if (!estados[s]) p.push(nome + ': o fluxo tem "' + s + '" sem rótulo.'); });
      (m.terminais || []).forEach(function (s) { if (!estados[s]) p.push(nome + ': terminal "' + s + '" sem rótulo.'); });
    });
    var c = config.carteira;
    if (!(c.minDeposito <= c.maxDeposito && c.minLevantar <= c.maxLevantar && c.minTransferir <= c.maxTransferir)) p.push('config.carteira: mínimo maior que o máximo.');
    if (config.pin.min > config.pin.max) p.push('config.pin: mínimo maior que o máximo.');
    return { ok: p.length === 0, problemas: p };
  }

  // ════════════════════════════════════════════════════════════
  // PLUGINS E ESTADO
  // ════════════════════════════════════════════════════════════
  function usar(plugin) {
    try { if (typeof plugin === 'function') plugin(Mente); } catch (e) { registar('plugin', 'falhou', (e && e.message) || ''); }
    return Mente;
  }
  function estado() {
    return {
      versao: Mente.versao, maquinas: maquinas.lista(), dominiosDeRegras: regras.dominios(),
      regrasDeSugestao: _regrasSug.length, analises: Object.keys(_diag), errosConhecidos: Object.keys(_erros).length, saude: saude().ok, completudes: completude.tipos(), rede: rede.qualidade().nivel, interessesTop: interesses.top('categoria', 3), intencao: intencao(), passos: _passos.length, decisoes: _diario.length
    };
  }

  // ════════════════════════════════════════════════════════════
  // ARRANQUE
  // ════════════════════════════════════════════════════════════
  _carregar();
  try {
    var _f = (root.location && root.location.pathname || '').split('/').pop() || 'index.html';
    passo(_f);
    if (B.Events && B.Events.on) {
      B.Events.on('nav:change', function (d) { if (d && d.to && d.to.file) passo(d.to.file); });
    }
  } catch (e) {}

  var Mente = B.Mente = {
    versao: 3,
    config: config,
    maquina: maquina,
    maquinas: maquinas,
    encomenda: encomenda,
    regras: regras,
    valida: valida,
    analisar: analisar,
    perguntar: perguntar,
    pedir: pedir,
    resolver: resolver,
    destino: destino,
    contexto: contexto,
    sugerir: sugerir,
    sugestoes: sugestoes,
    ao: ao,
    emitir: emitir,
    usar: usar,
    diario: diario,
    estado: estado,
    // ── v3 ──
    util: util,
    promocao: promocao,
    completude: completude,
    confianca: confianca,
    risco: risco,
    busca: busca,
    interesses: interesses,
    recomendar: recomendar,
    rede: rede,
    hoje: hoje,
    autoteste: autoteste,
    // ── v3.1 (checkout, erros, anti-duplicado, disputas, carteira) ──
    revisao: 1,
    formatar: formatar,
    checkout: checkout,
    erros: erros,
    disputa: disputa,
    tentar: tentar,
    saude: saude
  };
  root.Mente = Mente; // atalho: Mente.encomenda.pode(...)
})();
