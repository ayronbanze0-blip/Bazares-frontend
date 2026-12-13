// Sokofy — Service Worker (v15)
// v388 (corrige requestIdleCallback do BodyGuard: o 2.º argumento tem de ser um objeto {timeout}, não um número)
// v387 (ronda 208b: luazinha de volta ao cabeçalho (à esquerda da lupa, que continua no centro exacto); BodyGuard em core.js (limpa body preso ao voltar do fundo e regista o elemento que alarga a página); identidade com regras testadas (tests/identity-guard.test.js + IDENTIDADE-SOKOFY.md); style.css/app.js/core.js ?v= e CACHE_NAME subidos juntos; precache do sw.js alinhado com as versões que as páginas realmente pedem (page-life, spa-router, splash))
// v386 (ronda 208: amigos.html com o <div> do corpo fechado; removidos 4 CSS duplicados e mortos de js/ (~690 KB) e um ficheiro solto de tests/; CACHE_NAME passa a "sokofy-vNNN" — a limpeza do activate apaga as caches antigas)
// v385 (ronda 207: perfil de volta ao cabeçalho no telemóvel; selo do sino/mensagens vermelho e actualizado na hora por socket ("notification", "chat:unread") e ao chegar um push; leitura das não lidas aceita read/isRead/readAt; style.css/app.js/push-notifications.js ?v= e CACHE_NAME subidos juntos)
// v382 (ronda 206: polimento — textos em tratamento formal (carteira, compra segura, editor de vídeo, mapas, mente), perfil com page-life.js como as outras páginas; ?v= dos scripts alterados e CACHE_NAME subidos juntos)
// v381 (ronda 203: selo do sino/chat actualiza ao voltar à app, ao recuperar ligação e a cada 45 s; app.js ?v= e CACHE_NAME subidos juntos)
// v381 (ronda 205: nomes nunca cortados em cartões de produto, lojas, carrinho e listas (repõe a regra v53); style.css ?v= e CACHE_NAME subidos juntos)
// v380 (ronda 202: painel de FPS/scroll retirado de page-life.js; ?v= e CACHE_NAME subidos juntos)
// v380 (ronda 204: sino zera o contador ao "Marcar lidas"; fundos cinzentos (surf2/surf3) e bordas mais claros — branco mais branco; style.css/app.js ?v= e CACHE_NAME subidos juntos)
// v379 (ronda 201: lupa do cabeçalho centrada (app.js fitTopbarName + style.css), splash de 6,6 s com a logo Sokofy 3 s visível (splash.js/splash.css), push-notifications.js com os listeners nativos ligados em cada abertura; ?v= e CACHE_NAME subidos juntos)
// v372 (ronda 196: splash v10 como o modelo enviado — logótipo Sokofy, fita capulana de 5 cores, slogan a branco e marca Lynxo (símbolo + nome) em WebP embutido no splash.js; ficheiros em icons/brand/; splash ?v= e CACHE_NAME subidos juntos). // v371 (ronda 195: splash com a assinatura \"por LYNXO\" (surge aos 1,6 s, o splash continua a durar ~3,1 s); splash.js/css ?v= e CACHE_NAME subidos juntos). // v370 (ronda 194: regras úteis do CSS morto passam aos componentes vivos (números tabulares, nomes de produto sem rebentar, erro de campo); style.css ?v= e CACHE_NAME subidos juntos). // v369 (ronda 193: estados vazios (.empty) com o desenho do .state-box; chat com esqueletos em vez de texto; style.css ?v= e CACHE_NAME subidos juntos). // v368 (ronda 192: tratamento formal ("o seu", "paga") e "aplicação" em vez de "app" no checkout, produto, compra segura, login e propostas; app.js ?v= e CACHE_NAME subidos juntos). // v367 (ronda 191: acessibilidade (h1 no 404 e nos Reels, rótulo na pesquisa do 404) e vocabulário ("alertas" em vez de "avisos" em notificações, definições e admin); app.js ?v= e CACHE_NAME subidos juntos). // v366 (ronda 190: config.js/api.js/core.js/mentions.js com o mesmo ?v= em todas as páginas; CACHE_NAME subido). // v365 (ronda 189: ícones azuis da loja repostos em www/icons (192/512/maskable/apple-touch), favicon.svg e og-image.png criados; precache do style.css alinhado com ?v=1800200027; CACHE_NAME subido). // v364 (ronda 188: body já não "parte" ao voltar aos Reels (spa-router guarda o estado antes da limpeza; reels.html repõe-no em bz:page-thaw); barra inferior/tb-tight herdados corrigidos; Reels sem animação reelPeek e a arrancar aos 60%; imagens sem filtro global; botão "topo" por rAF; ?v= 1800200027)
// v363 (ronda 187: push — re-registo silencioso após terminar/iniciar sessão, "Agora não" cala 3 dias, respeita desactivar de propósito; push-notifications.js ?v= e CACHE_NAME subidos juntos). // v362 (ronda 186: cabeçalho sem sobreposição do sino sobre a lupa entre 400 e 640 px; imagens hero em falta criadas; style.css ?v= e CACHE_NAME subidos juntos). // v361 (ronda 185: coleções nos favoritos, silenciar loja no ⋯ do produto; app.js/style.css ?v= e CACHE_NAME subidos juntos). // v360 (ronda 184: lógica Facebook/Instagram + Marketplace — "Não tenho interesse" persistente, silenciar loja, regras nas propostas de preço, aviso "Baixou de preço"; app.js/style.css ?v= e CACHE_NAME subidos juntos). // v357 (ronda 182: gestos — histórias (deslizar baixo fecha, lado muda de pessoa), toque longo no cartão de produto, foto do produto (deslizar + duplo toque favorita), chat (toque longo + deslizar para responder); app.js/style.css ?v= e CACHE_NAME subidos juntos). // v356 (ronda 181: indicador de carregamento em vez de ecrã em branco enquanto a página não pinta; checkout nunca repete o pedido se falhar um passo DEPOIS de a encomenda existir; style.css ?v= e CACHE_NAME subidos juntos). // v355 (ronda 180: menu com cor por tipo de atalho; Catálogo (products.html) com cabeçalho, categorias, ordenação e grelha do Explorar; Definições na tipografia da app (Sora nos títulos, escala 14/12); reacções com selos vectoriais em vez de emojis; splash v9 mais sóbrio; style.css/app.js/splash ?v= e CACHE_NAME subidos juntos). // v351 (ronda 179f: Home e Explorar — estrutura em vez de cor: pesquisa do cabeçalho em ícone ≤400px, grelha a 2 colunas ≤400px, zonas de toque, textos sem cortes, um só h1, aviso do perfil sem repetição; cores de 179e revertidas). v350 (ronda 179e: Home, Explorar, Mensagens e Catálogo com ícones na cor da marca e cabeçalho do chat arrumado). v349 (ronda 179d: Definições com ícones na cor da marca e rodapé, Perfil com capa de marca, barra de estado azul durante o splash). v348 (ronda 179c: splash com brilho, vibração e som de aterragem (respeita bz_sfx) e toque para saltar; arranque nativo sem símbolo para a queda começar limpa). v347 (ronda 179b: splash com queda e squash, toldo que se desenrola, brilho, letras que saltam e faíscas). v346 (ronda 179: símbolo simétrico em todo o lado, favicon SVG, azul por omissão no CSS, kit do vendedor (kit-vendedor.html + js/brand-kit.js), splash sóbrio de ~2,6 s, estados vazios e 404 com a marca, ícones Android adaptativo e monocromático). v345 (ronda 178: identidade completa — imagens de arranque iOS/Android e imagem de partilha (og-image) no azul da marca com o símbolo da loja; guia IDENTIDADE-BAZARES.md; fundo do splash nativo alinhado com o splash da app). v344 (ronda 177: polimento final — títulos do cabeçalho nunca cortados em 360px (sino/carrinho saem das páginas de formulário e pagamento, carrinho cede se faltar espaço), vibração ao confirmar encomenda; identidade: ícones do app (192/512/maskable/apple-touch) redesenhados a partir do logótipo da loja usado dentro da app, em vez de 4 desenhos verdes diferentes; style.css/app.js ?v= e CACHE_NAME subidos juntos)
// v343 (ronda 176: união do www da ronda 170 com os ficheiros alterados da ronda 175; style.css ?v= e CACHE_NAME subidos juntos)
// v342 (ronda 175: Definições redesenhadas — pesquisa no topo, títulos de grupo discretos, linhas de uma linha com separador recuado, cartões leves; banner da conta intacto; style.css ?v= e CACHE_NAME subidos juntos)
// v341 (ronda 174: perfil — seguidores e amigos numa linha sob o @utilizador (como no Facebook) em vez de cartões grandes; sem chip Verificado repetido nem duplicados no Intro; cartões mais compactos; CACHE_NAME subido)
// v340 (ronda 173: histórias com 2 cartões lado a lado (Enviar mensagem + reacções) como no Facebook; reacções com ícones desenhados ao estilo Facebook (Gosto, Adoro, Força, Haha, Uau, Triste, Revolta); app.js/style.css ?v= e CACHE_NAME subidos juntos)
// v339 (ronda 172: reacções às histórias ao estilo Facebook (Gosto/Adoro/Haha/Uau/Triste/Revolta) por POST/DELETE /stories/:id/react, sem passar pelo chat e sem resposta por mensagem; "Ver visualizações" mais pequeno e só na própria história; app.js/style.css ?v= e CACHE_NAME subidos juntos)
// v338 (ronda 171: sem ⋮ na Home e no Explorar (o que ofereciam já está visível); "Ver visualizações" voltou a ser botão visível no rodapé das histórias e saiu do ⋮; app.js/style.css ?v= e CACHE_NAME subidos juntos)
// v337 (ronda 170: ⋮ também no Chat, Notificações e Reels; menus da Home/Explorar/Lojas/Comunidades/Reels ao estilo Facebook (Criar · feed · atalhos); app.js ?v= e CACHE_NAME subidos juntos)
// v336 (ronda 169: menu ⋮ em todas as páginas (acções da página + atalhos + comuns), Eliminar das histórias passou para o ⋮ com mais acções; app.js/style.css ?v= e CACHE_NAME subidos juntos)
// v335 (ronda 168: foto de perfil/loja completada em TODOS os avatares de reserva (cartões de loja, produto, histórias, sugestões de pesquisa, ranking) por dono ou por loja; app.js ?v= e CACHE_NAME subidos juntos)
// v334 (ronda 167: cartão da loja na página do produto (e reels/cartões) mostra a foto de perfil do dono mesmo quando o produto só traz sellerId; app.js ?v= e CACHE_NAME subidos juntos)
// v333 (ronda 166: foto de perfil do dono completada quando a loja não traz foto (data-st-owner), cabeçalho da loja com o nome ao centro, toast claro no modo claro e preto no escuro, página Produtos reorganizada com cartões de linhas fixas; style.css/app.js ?v= e CACHE_NAME subidos juntos)
// v332 (ronda 165: cabeçalho do produto mostra o nome do produto, como o da Pessoa mostra o nome; CACHE_NAME subido)
// v331 (ronda 164: Definições reorganizadas em páginas por tema (perfil, palavra-passe e sessões, privacidade, aparência, sons, notificações, mensagens, comunidades, pedidos e moradas, dados) com textos revistos; botão de Definições no Menu; style.css/features.js ?v= e CACHE_NAME subidos juntos)
// v330 (ronda 163: loja sem logótipo mostra a foto de perfil do dono em vez do ícone de loja — bazarLogo(); app.js ?v= e CACHE_NAME subidos juntos)
// v328 (ronda 161: vistos recentemente lê lastViewedAt do servidor; app.js ?v= e CACHE_NAME subidos juntos)
// v327 (ronda 160: pesquisa com sugestões instantâneas (pessoas, lojas e produtos com foto), notificações com foto da pessoa/produto, Mais funções e Vistos recentemente redesenhados, modais com um só estilo, Comunidades — style.css/app.js/features.js ?v= e CACHE_NAME subidos juntos)
// v326 (ronda 159: capa da Pessoa 25% mais baixa; capa + foto de perfil da Loja com o estilo da Pessoa; "Os meus produtos" profissionalizado — cabeçalho, filtros em chips, acções discretas; CACHE_NAME subido)
// v325 (ronda 158d: escala exacta da app — Definições, detalhe de produto/encomenda, formulários, botões, tokens --ui-*; tamanhos .5 normalizados; style.css ?v= e CACHE_NAME subidos)
// v324 (ronda 158c: escala exacta do texto dos cartões, tokens --ct-*; style.css ?v= e CACHE_NAME subidos)
// v323 (ronda 158b: títulos por extenso em Rascunhos/Amigos/Missões/Dashboard/Loja/Perfil; style.css ?v= e CACHE_NAME subidos)
// v322 (ronda 158: organização do texto dos cartões — ordem única loja/nome/avaliação/local/preço, plurais, separadores; style.css/app.js/wallet.js ?v= e CACHE_NAME subidos juntos)
// v321 (ronda 157b: toast em pílula escura centrada no topo (opção B) — style.css ?v= e CACHE_NAME subidos juntos)
// v320 (ronda 157: cabeçalho do perfil com o nome ao centro; botão Eliminar nas histórias; Promoção à vista nos produtos; push nativo só diz "activadas" depois de haver token de verdade; toast sóbrio; Definições em páginas (Conta, Aparência e sons, Notificações, Mensagens, Comunidades, Privacidade, Segurança, Ajuda) — app.js/style.css/push-notifications.js ?v= e CACHE_NAME subidos juntos)
// v319 (ronda 156: gesto de voltar como o Facebook — a página segue o dedo a partir do bordo esquerdo e termina o deslize ao largar a mais de 1/3 do ecrã; sem 2.ª animação do router — app.js e spa-router.js ?v= e CACHE_NAME subidos juntos)
// v318 (ronda 155: transições como o Facebook — entrar com deslize+paralaxe, voltar inverso, separadores com fade; 'voltar'/separador instantâneo (cache) agora também animam; pré-carrega a página ao tocar (touchstart) e realça o toque na hora — style.css e spa-router.js ?v= e CACHE_NAME subidos juntos)
// v317 (ronda 154: feed sem saltos — proporção das fotos guardada e aplicada à partida (antes o cartão mudava de altura ao carregar a foto); 47 regras `transition:all` passam a animar só propriedades visuais (--tr-vis) — style.css/app.js ?v= e CACHE_NAME subidos juntos)
// v316 (ronda 153: travas ao trocar fotos — fundo do visualizador de fotos passa de filter:blur(30px) sobre a foto inteira para miniatura já desfocada; miniaturas do carrossel do feed só mexem quando o índice muda (antes reiniciavam um scroll suave a cada evento); faixas do carrossel isoladas (contain); will-change só nos reels perto do ecrã — style.css/app.js ?v= e CACHE_NAME subidos juntos)
// v315 (ronda 152: splash reposto exactamente como estava — js/splash.js original e index.html sem a chamada de skip)
// v314 (ronda 151: app mais fluida — splash NÃO alterado (pedido do Darwin); página nova já não 'desliza' até ao topo; scripts da página arrancam sem esperar pela animação; transição 0,2s; toque sem atraso; letra de Definições e Perfil na escala da identidade — style.css/spa-router/splash ?v= e CACHE_NAME subidos juntos)
// v313 (ronda 150: perfil (pessoa.html) redesenhado só em CSS — capa com cantos suaves, estatísticas em cápsulas, separadores tipo pílula, cartões arredondados, entrada suave — pessoa.html e CACHE_NAME subidos juntos)
// v312 (ronda 149: polish visual — avatar do perfil com anel/sombra e toque; miniatura activa do produto centrada ao mudar de foto — product.html e pessoa.html e CACHE_NAME subidos juntos)
// v311 (ronda 148: polish — foto de perfil nítida (360px) em pessoa.html; ao fechar o visualizador a foto principal e a miniatura do produto acompanham a última foto vista — app.js?v= e CACHE_NAME subidos juntos)
// v310 (ronda 147: Reels de fotos sem as 2 barras laterais — fundo desfocado da foto vizinha já não espreita (reel-bg 100% em vez de 116%) — style.css?v= e CACHE_NAME subidos juntos)
// v309 (ronda 146: hero sem estilo depois de terminar sessão — o router SPA agora carrega os <link rel=stylesheet> que só a página de destino tem; pg-welcome já não fica preso no body; foto de perfil em pessoa.html ×2; visualizador de fotos do produto com galeria completa + roda do rato; app.js?v= e spa-router.js?v= e CACHE_NAME subidos juntos)
// v307 (ronda 141: hero da landing redesenhado — fundo branco-escuro, tipografia clara, sem bolhas nos ícones, ecrã de boas-vindas tipo app (Capacitor/PWA) com texto disperso, logo marketplace+rede social e animações sociais, sem secções de site; landing compacta no browser; css/hero-landing.css e images/hero/ novos — index.html, hero-landing.css?v= e CACHE_NAME subidos juntos)
// v306 (ronda 140: tipografia única — cabeçalho de página 20px Sora em todas as páginas, escala 11–24, texto e cartões equilibrados, hero da página inicial sem foto (hero-market.jpg removida) — style.css?v=, app.js?v= e CACHE_NAME subidos juntos)
// v305 (ronda 139: cartões do Início voltam ao desenho original — style.css?v= e CACHE_NAME subidos juntos)
// v304 (ronda 138: Início e O meu Bazar na cor de destaque, faixa capulana no fim das listas — style.css?v=, app.js?v= e CACHE_NAME subidos juntos)
// v303 (ronda 137: identidade Sokofy em toda a app — estados vazios com capulana, títulos com losango, etiquetas na mesma altura, splash/login/home sem verdes soltos — style.css?v=, splash.css?v=, splash.js?v=, video-editor.js?v= e CACHE_NAME subidos juntos)
// v302 (ronda 136: menu em grupos com pesquisa, produto com descrição primeiro e sem pagamento fora da app, eliminar conta com campo de senha, link público sem localhost, botões e logo seguem o acento, contadores sem zeros inventados — style.css?v=, config.js?v=, app.js?v= e CACHE_NAME subidos juntos)
// v301 (ronda 135: checkout/compra segura com resumo, linha do tempo e total; detalhe da encomenda com painel de compra segura; cartão de segurança no produto — style.css?v=, compra-segura.js?v= e CACHE_NAME subidos juntos)
// v300 (ronda 134: Definições reorganizadas, Carteira com marca, legendas/hashtags/etiquetas num sistema, vídeo e partilha sem componentes do sistema — style.css?v=, app.js?v=, mentions.js?v=, wallet.js?v= e CACHE_NAME subidos juntos)
// v294 (fusão com a ronda 127: Reels com fotos arrastáveis e aba escura, cinzentos que seguem o acento, fotos nas encomendas, rascunho/estilo de texto/zonas/músicas sugeridas no editor, Produto/Produtos/Definições polidos — style.css?v=, app.js?v=, video-editor.js?v= e CACHE_NAME subidos juntos)
// v289 (sliders do editor de vídeo com minmax(0,1fr) — layout-guard volta a passar; style.css?v= e CACHE_NAME subidos juntos)
// v288 (editor de vídeo: pré-visualização ao vivo dos ajustes, 8 separadores, som fiável no corte; style.css?v=, video-editor.js?v= e CACHE_NAME subidos juntos)
// v287 (guardar foto na galeria como o Facebook: botão + premir e manter na foto; native-bridge.js?v=, app.js?v= e CACHE_NAME subidos juntos)
// v286 (cartões de loja compactos + morada curta "Malanga, Maputo" — style.css?v=, app.js?v= e CACHE_NAME subidos juntos)
// v285 (Explorar: aba inferior sólida, cartões de loja com altura igual e morada numa linha, topo sem slogan — style.css?v=, app.js?v= e CACHE_NAME subidos juntos)
// v284 (Sokofy Studio: editores de vídeo e foto redesenhados, pré-visualização em tempo real — style.css?v=, editores e CACHE_NAME subidos juntos)
// v275 (produto: só os detalhes (local, estado, entrega…) em cartões com ícone; resto da página como estava — style.css?v= e CACHE_NAME subidos juntos)
// v272 (anti-quebra do body: html/body nunca rolam na horizontal, filhos encolhem, todas as grelhas com minmax(0,Nfr) e teste tests/layout-guard.test.js — style.css?v= e CACHE_NAME subidos juntos)
// v271 (body já não parte com mais de 6 fotos: tira de miniaturas das Histórias/Reel rola dentro de si e o palco de fotos do Reel ocupa o ecrã todo; botões Foto/Reel/Produto da Home brancos como os atalhos; detalhes do produto em cartões com ícone e rótulo — style.css?v= e CACHE_NAME subidos juntos)
// v270 (Criar Reel: fotos em carrossel como no feed/produto; reels de fotos já não ficam presos em "A melhorar imagem…" — fotos escondidas só carregam quando vão ser vistas, deslizar para o lado troca de foto, BzLoader ignora fotos escondidas — app.js ?v= e CACHE_NAME subidos juntos)
// v269 (limite de 20 fotos em posts, reels, histórias (slides) e publicações de comunidade; mente.js v3.1: checkout confirma se a encomenda já existe antes de repetir, erros explicados, novas validações/análises/sugestões — mente.js ?v= e CACHE_NAME subidos juntos)
// v268 (consistência: sw pré-cacheava home-identity.css numa versão antiga; "Mais opções" com acento; botões de fechar com rótulo para leitores de ecrã; cores do cartão do Início/aviso de burla/capa com os tokens da marca; capa actualizada também em coverUrl — app.js?v= e CACHE_NAME subidos juntos)
// v267 (carteira: aviso de risco no levantamento; poupança de dados considera ligação lenta/offline; wallet.js tinha 2 versões diferentes nas páginas — unificado; app.js?v= wallet.js?v= e CACHE_NAME subidos juntos)
// v266 (Mente v3 ligada: pesquisa com alternativas/sinónimos, selo de confiança do vendedor, cartão "O que fazer agora" e recomendar no Início — mente.js?v= e CACHE_NAME subidos juntos)
// v265 (Mente v3: util, valida+, promocao, completude, confianca, risco/burlas, busca tolerante, interesses, recomendar, rede, hoje, autoteste; ligada a Os meus produtos, loja, chat e produto — mente.js?v= e CACHE_NAME subidos juntos)
// v264 (capa da loja: URL Cloudinary errado deixava-a em branco — corrigido + toque abre Ver/Trocar; logo da loja com o mesmo menu; Avaliações/Seguidores/Produtos da loja clicáveis; promoção por produto em Os meus produtos; removidos chips sem estilo do feed; esc() deixa de duplicar entidades (&gt;) — app.js?v= e CACHE_NAME subidos juntos)
// v263 (capa do perfil pessoal e da loja com o dobro da altura; visualizador de fotos estilo Instagram/TikTok (gestos, pontos, zoom) — style.css/app.js ?v= e CACHE_NAME subidos juntos)
// v262 (checkout: a Mente apanha número não moçambicano e zona de entrega por escolher antes de enviar)
// v261 (Mente.analisar: o app conclui sozinho — encomenda parada/sem resposta/entrega longa, stock a acabar, desconto incoerente — sempre com o porquê)
// v260 (a Mente pergunta quando algo falha: ajusta quantidade ao stock, acerta valor do levantamento, oferece outra acção se a encomenda mudou)
// v259 (novoproduto: regras do produto na Mente — preço válido, stock não negativo, confirmação com stock a zero)
// v258 (mente.js v2: máquinas de estado reutilizáveis, regras por domínio, validação de campos, sugestões e destinos extensíveis, stock no carrinho)
// v257 (mente.js: regras das encomendas num só sítio, estado real confirmado antes de alterar, validação de levantamento, destino pós-publicar)
// v256 (auditoria visual: alvos de toque, letras mínimas)
// v255 (reels: sem backdrop-filter sobre o vídeo; vídeo só arranca com o reel assente)
// v254 (reels: scroll NATIVO com snap, como TikTok — sem mudar o design)
// v253 (reels: scroll estilo TikTok — arrasto por velocidade, apanhar a meio da animação, só ±2 reels pintados, carga pesada depois da animação)
// v252 (reels: vídeo mais leve/fluido — qualidade adaptada à rede, preload só do próximo, sem filtro no <video>, indicador de carregamento)
// v251 (feed: guardar posts/reels, filtros por tipo, botão ao topo, separador Publicações nos Favoritos)
// v250 (escala única; + bazar.html: <style> passou para o <head> — o router SPA só aplica CSS do head): Perfil pessoal e Loja voltam à escala original da app (mockups tinham inflado fontes/botões/cartões; acções da loja já não rebentam a largura) — só pessoa.html e bazar.html + CACHE_NAME.
// v249: círculo de progresso também em foto de perfil/capa/loja e criar comunidade; "Alterar capa" da Loja envia a capa directamente — ?v e CACHE_NAME subidos juntos.
// v248: bug do body ao sair da Home a meio (ciclo de vida das páginas), círculo de progresso de publicação, skeleton do login Google/Facebook, toasts e sons profissionais, mockups Loja e Perfil pessoal — ?v e CACHE_NAME subidos juntos.
// v247: Web Client ID do Google corrigido (cliente tipo Aplicativo da Web) — config.js?v=1798000003 e CACHE_NAME subidos juntos.
// v246: PERF-1 fluidez — sem backdrop-filter em elementos persistentes/repetidos, animações decorativas pausadas durante o scroll (app.js + style.css) — ?v e CACHE_NAME subidos juntos.
// v245: login Google com o Web Client ID do projecto certo (config.js?v=1798000003); pessoa.html com cabeçalho de sub-página; login Facebook nativo — ?v e CACHE_NAME subidos juntos.
// v223: cartões de história verticais, scroll guardado ao voltar (spa-router), polish estilo Facebook (style.css) — ?v e CACHE_NAME subidos juntos.
// v47: subiu a versão do cache — nova página admin-monitoring.html
// (painel de "Rotas com problemas" a partir de /api/analytics/*)
// adicionada ao APP_SHELL; registo do router (BazaresRouter.register)
// actualizado nas 55 páginas para incluir a nova.
// v46: subiu a versão do cache — config.js (Sentry: bundle com
// tracing/Web Vitals em vez do bundle base), api.js (mede duração de
// cada chamada e reporta api_error/api_slow) e core.js (Bazares.Error
// agora também alimenta a analytics própria, além do Sentry) mudaram
// de conteúdo.
// v45: subiu a versão do cache — novo js/analytics.js (tracking de
// eventos centralizado: product_viewed, product_published,
// checkout_started, order_created, search_performed, page_view,
// funnel_step, feature_used) adicionado ao APP_SHELL e a todas as
// páginas; sem isto, quem já tinha a app em cache nunca ia buscar o
// ficheiro novo.
// v44: subiu a versão do cache — js/spa-router.js mudou de conteúdo
// (fase "client-side routing": rotas bonitas /product/:slug e
// /bazar/:slug passaram a resolver para o ficheiro SPA real, entrando
// e saindo dessas páginas sem reload completo — antes caíam sempre em
// navegação normal por o router comparar o slug com a lista de
// páginas registadas em vez do nome do ficheiro).
// v9: subiu a versão do cache outra vez — mesmo problema documentado
// abaixo (v4 a v8): o js/app.js mudou de conteúdo (produto associado
// a Post/História passou a mostrar um cartão "Comprar" no feed) mas
// o "?v=" nas páginas continuou o mesmo, por isso quem já tinha a app
// em cache continuava preso na versão antiga sem o cartão. Também
// actualizei o "?v=" do js/app.js em todas as páginas E no APP_SHELL
// abaixo (que estava sem "?v=" nenhum — nunca batia com o URL real
// pedido pelas páginas, por isso essa entrada pré-cacheada nunca
// chegava a ser usada). Isto limpa a cache antiga em todos os
// dispositivos.
// v8: subiu a versão do cache — nova folha "Quem reagiu" (separadores
// por tipo de reação + lista de pessoas) no app.js/style.css.
// v7: subiu a versão do cache — app.js e style.css mudaram (reações
// com emoji nativo + animações, e vista de post em ecrã inteiro ao
// tocar numa foto do feed). Mesmo motivo do v6: sem isto, quem já
// tinha o site em cache ficava preso na versão anterior.
// v6: subiu a versão do cache — o js/app.js mudou de conteúdo (edição
// de posts/reels a abrir já com o conteúdo preenchido) mas o "?v=" nas
// páginas tinha ficado por actualizar — exactamente o mesmo problema
// do v5: quem já tinha o site em cache continuava a receber o app.js
// antigo (stale-while-revalidate só troca de versão quando a URL
// muda). Isto limpa essa cache antiga em todos os dispositivos.
// v5: subiu a versão do cache outra vez — install-prompt.js e
// push-notifications.js foram corrigidos (deixaram de guardar a
// recusa em localStorage), mas o "?v=" nas páginas ficou por
// actualizar, por isso quem já tinha o site em cache continuava a
// receber o ficheiro antigo (com o "nunca mais aparece" de volta).
// Isto limpa essa cache antiga em todos os dispositivos.
// v4: subiu a versão do cache de novo — o js/splash.js estava a ser
// pré-cacheado sem "?v=" (ao contrário de todos os outros scripts),
// por isso quem já tinha visitado o site ficava preso numa cópia
// antiga do splash para sempre (stale-while-revalidate nunca troca de
// URL). Isto limpa essa cache antiga em todos os dispositivos.
// v3: subiu a versão do cache de propósito — limpa qualquer cache antigo
// e inconsistente de deploys anteriores em todos os dispositivos já
// instalados (isto é o que resolve apps já instaladas que ficaram presas
// num estado misto/corrompido de uma versão antiga do site — sintoma
// típico: "funciona no navegador, mas a app instalada fecha sozinha").
// Antes: só ficava em cache o que o utilizador já tinha visitado, e cada
// pedido esperava sempre pela rede primeiro (mesmo com o backend gratuito
// do Render "a dormir"). Agora:
//   1. Pré-carrega a app inteira (todas as páginas, CSS, JS, ícones) logo
//      na instalação — mais coisas ficam acessíveis em cache desde a
//      primeira abertura, não só depois de se visitar cada página.
//   2. Páginas (HTML) continuam "network-first": tenta sempre a rede
//      primeiro, para nunca mostrar uma versão desatualizada do site,
//      e só cai para o cache se a rede falhar.
//   3. Ficheiros estáticos (CSS/JS/ícones/imagens) passam a
//      "stale-while-revalidate": respondem do cache na hora (app abre
//      instantaneamente) e actualizam-se em segundo plano — como já têm
//      "?v=" no nome para invalidar cache quando mudam, isto é seguro.
//   4. Pedidos à API (domínio do backend) não passam por aqui — nunca
//      servimos dados desatualizados por engano.

// v27: subiu a versão do cache — js/app.js mudou (go() agora delega no
// BazaresRouter quando presente, Ronda 29) e o novo js/spa-router.js foi
// pré-cacheado (ainda não referenciado em nenhuma página — entra em uso
// só quando as páginas forem convertidas, fase 2). Regra da v9/v24: todo
// JS partilhado editado ou adicionado tem de subir aqui, ou quem já tem
// a app instalada fica preso na versão antiga.
// v28: spa-router.js mudou de conteúdo (isolamento em IIFE + exposição ao
// window, corrige redeclaração de let/const ao repetir/voltar a uma
// página) e passou a ser mesmo referenciado — home.html e
// notifications.html foram convertidas ao SPA Router (Ronda 30, 1º par).
// v34: dois ficheiros JS partilhados novos (js/seo.js — SEO dinâmico
// de produto/loja; js/action-queue.js — fila de acções offline) têm
// de entrar na app shell, ou quem já tem a app instalada nunca os
// chega a pré-cachear.
// v38 (Ronda 31): js/app.js, js/seo.js e product.html mudaram (rota de
// produto passou de /produto/:slug para /product/:slug) sem subir a
// versão — quem já tinha o site em cache continuou preso na lógica
// antiga (mesmo bug da v9/v18/v27, mesma causa: esquecimento). Corrigido
// aqui + subida a mesma "?v=" partilhada nas 55 páginas (estava
// 1787482456 nas páginas, dessincronizada da lista abaixo há várias
// rondas — alinhadas as duas agora, para nunca mais haver este desfasamento
// silencioso). Aproveitado para tirar o sufixo "-debug" do nome da cache,
// que já não correspondia a nada (o debug que o justificava foi removido).
// v42: subiu a versão do cache — nenhum JS partilhado mudou desta vez,
// mas várias apps instaladas ficaram presas num estado misto depois dos
// últimos deploys (ecrã "Algo correu mal a carregar a app" a aparecer em
// interações normais, ex: "Ver mais" numa legenda). Sobe-se na mesma para
// forçar todos os dispositivos já instalados a largar a cache antiga e
// buscar tudo de novo, por segurança — mesmo raciocínio da v3.
// v48: fusão de duas branches paralelas do frontend — a de monitorização
// (v45-v47, acima) com a que fechou a "memória de listagem" (scroll/filtros
// ao voltar) em bazars/home/search/meufeed/favorites/category, a navegação
// com véu em login.html, e o helper Bazares.Utils.debounce em vários
// formulários. products.html ganhou a memória de listagem nesta fusão
// (só tinha em metade das páginas antes). Nenhum ficheiro JS partilhado
// novo — sobe-se na mesma por precaução (mistura de páginas HTML mudadas).
// v62: subiu a versão do cache — css/style.css mudou de conteúdo (hero
// mobile a ocupar o ecrã todo/saudação maior/título mais abaixo, cartões
// do feed 40% mais altos com espaço para reações mesmo sem interações
// ainda, filtros e overlay de texto/autocolantes do editor de vídeo) e
// js/video-editor.js também (filtros/presets, texto e autocolantes,
// retry mais tolerante) — login.html mudou (ícone da cesta, sem a cena
// do pôr-do-sol) mas não está no APP_SHELL por "?v=", é só HTML
// (network-first já trata disso). Mesmo motivo do v9/v24/v44/v45:
// actualizei o "?v=" do style.css aqui E em todas as páginas — sem
// subir aqui também, o cache pré-instalado ficava com o CSS antigo.
// v119: subiu a versão do cache — css/style.css mudou (compactação mobile v41–v47,
// sistema de 3 tipografias) e js/app.js (formato de preços); "?v=" do style.css
// actualizado aqui e em todas as páginas.
// v122: nada cortado (v53); v121: fonte Sora (títulos e preços), só Inter + Sora + Instrument Sans; foto do produto com cantos redondos; cartão Reels da Home à altura do banner.
// v143: preço riscado (originalPrice) nos cartões/produto/carrinho; checkout com moradas guardadas, zonas, cupão e resumo via /checkout/quote
// v142: js/features.js + mais.html — ecrãs para os endpoints sem UI (moradas, disputas, prestações, suporte, cupões, zonas, banners…)
// v141: js/endpoints.js novo — cliente completo da API (352 endpoints do backend em Bazares.Endpoints)
// v123: wallet completa (js/wallet.js novo; api.js com download; config.js com BAZARES_DEPOSIT_NUMBERS) e cartões sempre da mesma largura
// (css/style.css — "?v=" actualizado aqui e em todas as páginas).
// v162: fusão v21 + mockup Explorar — explorar.html redesenhado, home.html (?tab=following),
// products.html (?sort=), js/app.js (selo do Chat na aba inferior, placeholder da pesquisa) e
// banners novos; app.js?v= e CACHE_NAME subidos juntos; pre-cache do style.css realinhado.
// v163: Home sem saudação + cabeçalho único no feed (topbar sai ao descer), foto da história no círculo,
// Painel/Carteira compactos com fotos nas encomendas; app.js?v e CACHE_NAME subidos juntos.
// v183: polish final — Home com cache alinhado, carteira sem código morto, ícone maskable do PWA, manifest com atalhos, HSTS.
// v169: polish V19 (style.css) — só acabamento visual; ?v= e CACHE_NAME subidos juntos.
// v168: header preso em pesquisa expandida + header partido ao voltar atrás — spa-router.js e app.js mudaram; ?v= e CACHE_NAME subidos juntos.
// v201: comunidade mais profissional — chips de privacidade/categoria, estatísticas, pilha de avatares com contador, editar capa, publicação fixada com destaque.
// v200: acerto de larguras na página da comunidade (pesquisa, barra de reacções).
// v199: página da comunidade com aparência de grupo do Facebook (capa larga, nome, pilha de avatares, botões, separadores sublinhados, cartões de largura total).
// v198: comunidades — regras, entrada com aprovação (aba Pedidos para a administração), regras mostradas antes de entrar.
// v197: comunidades com funções de grupo (editar, funções admin/moderador, fixar, editar posts, fotos, pesquisa, convidar, sair/apagar).
// v193: saldo da Home no mesmo formato da Carteira (12 450 MT); "Ver tudo" uniforme; aviso offline mais curto; texto legível no cartão da Carteira.
// v213: fusão — overlay "ligação total frontend↔backend" (amigos em comum, hashtag/announcement, @menção por username, banners EXPLORE, vista de produto, +5 rotas) + cores claras/saturadas, menu agrupado, Perfil e Definições novos.
// (ligação total) comunidades (regras, aprovação de entrada, pedidos), hashtag, @menção por username, amigos em comum; endpoints.js/mentions.js ?v= subidos juntos.
// v212: cores de destaque claras E saturadas (mesma vivacidade do verde); verde intacto.
// v210: cores de destaque claras (sol/oceano/violeta/rubi) com texto escuro; verde intacto.
// v209: sucesso fixo em verde (não muda com o acento); rubi/sol/oceano redesenhados.
// v208: atalhos do Perfil num só tom (identidade), sem cores soltas.
// v207: contraste em tema escuro nas peças novas (perfil, grupos, landing social).
// v206: Definições robustas (poupar dados corrigido, avisos, eliminar conta com confirmação, sincronização pendente, repor definições).
// v205: landing com mercado + rede social em pé de igualdade; Perfil e Definições com grupos (seta).
// v204: menu lateral com grupos colapsáveis (seta) + polish do Perfil.
// v203: cores de destaque com essência própria (oceano/violeta/rubi redesenhados, não só matiz rodado) + novo amarelo sol, no mesmo degrau de tom do verde.
// v192: contraste WCAG AA (verde de texto/preços, cinzento secundário, vermelho, selos, botão +).
// v191: Carteira/Painel/Explorar profissionalizados; todas as cores de acção seguem o tema (variáveis --ac-*); tratamento formal uniforme; "Carteira" em vez de "wallet".
// v190: personalização — cor de destaque (verde/oceano/violeta/rubi) em Definições → Aparência (data-accent + bz_accent; meta theme-color sincronizada).
// v189: auditoria — esc() passa a escapar aspas; APP_SHELL alinhado com os ?v= reais das páginas (style/core/app) e com TODAS as páginas HTML; comparar/lista com cache-bust em dia.
// v170: identidade única — css/home-identity.css passou a carregar em TODAS as páginas (pre-cache + ?v=3).
// v182: Perfil/Carteira/Painel/Meu Bazar num só tom (sem arco-íris); home-identity.css?v=4 e CACHE_NAME subidos juntos.
// v181: reações, passos e splash em SVG (sem emoji/glifos) — app.js, core.js, features.js, splash.js, style.css ?v e CACHE_NAME subidos juntos.
// v180: identidade — profile/my-bazar passam a carregar home-identity.css; login/registo sem animações perpétuas; emojis removidos (seo/historia). CACHE_NAME e seo.js?v subidos juntos.
// v176: amigos.html adicionado ao pre-cache (funciona offline); CACHE_NAME subido.
// v222: js/spa-router.js — tocar em Início/Explorar na barra inferior repõe o separador como estava (feed e posição), até 30 min.
// v221: comunidades (cartões com capa) e comunidade (cartão Atividade em Sobre).
// v220: amigos.html estilo Facebook (cartões grandes em Pedidos/Sugestões, ordenar, menu ⋯, esconder sugestão).
// v219: pessoa.html redesenhado ao estilo Facebook (capa, avatar grande, Detalhes, Amigos, Fotos, publicações com galeria).
// v218: profile.html (correcção: guardar perfil/endereço não recarregava a página).
// v217: comunidade.html (filtros de publicações, rascunho automático do composer).
// v216: pessoa.html (Enviar dinheiro, Ver loja, Partilhar, confirmar remoção, botões em 2 colunas).
// v215: wallet (período rápido, Enviar a, copiar código), amigos (Enviar), comunidades (ordenar/só públicas).
// v177: amigos.html polish (selos, loja, nomes longos em 2 linhas) + rota /friends/mutual no endpoints.js; ?v= e CACHE_NAME subidos juntos.
// v178: polish V21 (style.css) + onboarding sem Comprar/Vender (app.js); style.css?v, app.js?v e CACHE_NAME subidos juntos.
// v179: conta única "autêntica" — textos sem comprador/vendedor como tipos de conta (app/core/features); ?v= e CACHE_NAME subidos juntos.
// v188: modais profissionais (cabeçalho/rodapé fixos, confirm/prompt que resolvem sempre), navegação e cabeçalhos do admin, variáveis CSS em falta; ?v= e CACHE_NAME subidos juntos.
// v214: perfil pessoal (pessoa.html), cartão de identidade do Perfil e camada profissional (home-identity.css); ?v= e CACHE_NAME subidos juntos.
// v232: mudar foto de capa (botão no Perfil e na página pessoal, changeCoverPhoto em app.js); ?v= e CACHE_NAME subidos juntos.
// v231: ritmo vertical único Home/Explorar (V30), topbar sempre visível no topo da Home; ?v= e CACHE_NAME subidos juntos.
// v230: carrinho e notificações polidos, seletor de quantidade do produto isolado (.pd-qty), btn-xs corrigido; ?v= e CACHE_NAME subidos juntos.
// v229: página de produto (seletor de quantidade, tipografia), V28; ?v= e CACHE_NAME subidos juntos.
// v228: V27 design/UX (elevação, movimento, formulários, topbar com profundidade), hover só em dispositivos com rato (CSS+inline), Home sem títulos soltos; ?v= e CACHE_NAME subidos juntos.
// v227: V26 acabamento final (chat, filtros, Mais funções com ícones próprios); ?v= e CACHE_NAME subidos juntos.
// v226: V25 sem selecção de texto/menus de site (app.js, style.css), sem seta de voltar em profile.html; ?v= e CACHE_NAME subidos juntos.
// v225: polish V24 estilo Facebook (style.css), bolhas de comentário (app.js), abas do feed; ?v= e CACHE_NAME subidos juntos.
const CACHE_NAME = "sokofy-v389";

const APP_SHELL = [
  "/", "/index.html", "/home.html", "/notifications.html", "/dashboard.html", "/products.html", "/product.html",
  "/bazars.html", "/bazar.html", "/cart.html", "/checkout.html", "/chat.html",
  "/settings.html", "/login.html", "/register.html",
  "/forgot-password.html", "/verify-email.html", "/wallet.html",
  "/wallet-history.html", "/amigos.html", "/pessoa.html", "/finance.html", "/favorites.html", "/my-orders.html",
  "/my-products.html", "/my-bazar.html", "/referrals.html", "/ranking.html",
  "/support.html", "/admin.html", "/admin-users.html", "/admin-orders.html",
  "/admin-products.html", "/admin-finance.html", "/admin-wallet.html",
  "/admin-reports.html", "/admin-logs.html", "/admin-monitoring.html", "/admin-broadcast.html",
  "/admin-denuncias.html", "/hashtag.html",
  "/css/style.css?v=1800200071", "/css/home-identity.css?v=1797400001", "/css/hero-landing.css?v=1800000001", "/images/hero/s-beleza.jpg", "/images/hero/s-tech.jpg", "/js/form-kit.js?v=1800200040", "/css/splash.css?v=1800200050",
  "/js/config.js?v=1800200043", "/js/seo.js?v=1800200040", "/js/action-queue.js?v=1788780000", "/js/api.js?v=1800100005", "/js/endpoints.js?v=1797200001", "/js/features.js?v=1800200043", "/js/analytics.js?v=1788730000", "/js/page-life.js?v=1800200051", "/js/core.js?v=1800200073", "/js/runtime.js?v=1796300002", "/js/mente.js?v=1800200062", "/js/offline-store.js?v=1788700000", "/js/virtual-feed.js?v=1788700000", "/js/spa-router.js?v=1800200027", "/js/app.js?v=1800200071", "/js/wallet.js?v=1800200061", "/js/qr-local.js?v=1799100004", "/js/compra-segura.js?v=1800200064", "/js/splash.js?v=1800200050",
  "/js/install-prompt.js?v=1800200040", "/js/push-notifications.js?v=1800200070",
  "/manifest.json",
  "/icons/icon-192.png", "/icons/icon-512.png", "/icons/og-image.png", "/icons/favicon.svg", "/icons/icon-512-maskable.png",
  "/js/web-bridge.js?v=1800300001", "/js/mentions.js?v=1800200040", "/js/media-compress.js?v=1800200066", "/js/image-editor.js?v=1800200040", "/js/maps.js?v=1800200065", "/js/compare.js?v=1", "/js/video-editor.js?v=1800200063", "/admin-api.html", "/admin-premium.html", "/anuncio.html", "/anuncios.html", "/category.html", "/comparar.html", "/comunidade.html", "/comunidades.html", "/explorar.html", "/historia.html", "/lista.html", "/mais.html", "/menu.html", "/meufeed.html", "/newreels.html", "/nova-comunidade.html", "/novoproduto.html", "/order-detail.html", "/premium.html", "/privacy.html", "/rascunhos.html", "/reels.html", "/refund-policy.html", "/search.html", "/seller-guidelines.html", "/terms.html"
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) =>
      // allSettled em vez de addAll: se um ficheiro falhar (ex: ainda não
      // existe nesse deploy), os restantes continuam a ficar em cache em
      // vez de a instalação inteira falhar por causa de um só ficheiro.
      Promise.allSettled(APP_SHELL.map((url) => cache.add(url)))
    )
  );
  // NÃO chama self.skipWaiting() aqui — isso tomaria conta de todas as
  // abas/sessões abertas na hora, a meio do que a pessoa estiver a fazer
  // (ex.: a meio de um formulário), exactamente o que a auditoria pede
  // para evitar (item 41/120). O novo SW fica "waiting" até a página
  // (config.js) pedir explicitamente via postMessage, depois de o
  // utilizador confirmar num diálogo "Nova versão disponível".
});

// Só actualiza de verdade quando a página pede — ver config.js.
self.addEventListener("message", (event) => {
  if (event.data === "SKIP_WAITING" || event.data?.type === "SKIP_WAITING") {
    self.skipWaiting();
  }
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key))
      )
    )
  );
  self.clients.claim();
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return; // deixa a API intocada

  const isNavigation =
    req.mode === "navigate" || (req.headers.get("accept") || "").includes("text/html");

  if (isNavigation) {
    event.respondWith(
      fetch(req)
        .then((res) => {
          const clone = res.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(req, clone));
          return res;
        })
        .catch(() => caches.match(req).then((cached) => cached || caches.match("/index.html")))
    );
    return;
  }

  event.respondWith(
    caches.match(req).then((cached) => {
      const network = fetch(req)
        .then((res) => {
          if (res && res.ok) {
            const clone = res.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(req, clone));
          }
          return res;
        })
        .catch(() => cached);
      return cached || network;
    })
  );
});

// Background Sync — só existe no Chrome/Edge/Android (não no iOS
// Safari, que já está coberto pelo fallback 'online'/visibilitychange
// dentro de js/action-queue.js). O Service Worker não tem o token de
// acesso da sessão (vive só em memória na página, nunca chega aqui),
// por isso não repete o pedido sozinho — só avisa as páginas abertas
// para tentarem esvaziar a fila com a sua própria sessão autenticada.
self.addEventListener("sync", (event) => {
  if (event.tag !== "bz-flush-actions") return;
  event.waitUntil(
    self.clients.matchAll({ type: "window" }).then((clients) => {
      clients.forEach((c) => c.postMessage({ type: "bz-flush-actions" }));
    })
  );
});
