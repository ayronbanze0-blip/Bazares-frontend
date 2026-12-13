# Mente v3 (js/mente.js) — resumo

Aditivo: tudo da v2 (máquina de encomendas, regras, validações, análises, sugestões, contexto) continua igual.
Teste no telemóvel/consola: `Mente.autoteste()` → `{ok:true,total:31}`.

| Peça | O que faz |
|---|---|
| `Mente.util` | acentos, slug, hashtags/menções, `&gt;`→`>`, resumo, tempo relativo ("há 5 min"), mediana, distância de edição |
| `valida.*` novos | url, username, data (futura/máx. dias), intervalo, NUIT, senha (força + dicas), nomeLoja (sem telefone/link), imagem, percentagem |
| `Mente.promocao` | percentagem, preço por %, `validar` (com razão e aviso >70%), `estado` (termina hoje…), `sugestoes` (-10/-20/-30/-50%) |
| `Mente.completude` | loja / perfil / produto: % completo, o que falta, próximo passo; `definir()` para novos tipos |
| `Mente.confianca` | pontuação do vendedor (novo / a crescer / confiança / excelente) com razões |
| `Mente.risco` | `mensagem` (pagar fora, sinal, códigos, prémios), `encomenda`, `levantamento` |
| `Mente.busca` | pesquisa sem acentos, tolerante a erros, com sinónimos pt-MZ; "Quis dizer…?" |
| `Mente.interesses` | aprende no telemóvel (localStorage, meia-vida 14 dias); `config.aprender=false` desliga |
| `Mente.recomendar` | ordena com razão; máx. 2 produtos seguidos do mesmo vendedor; dá espaço a vendedores novos |
| `Mente.rede` | offline / lenta / boa + poupar dados |
| `Mente.hoje` | "o que fazer agora" (encomendas, produtos, loja, perfil, carrinho, sugestões) |
| Máquinas novas | levantamento, deposito, denuncia, premium-codigo, promocao |
| Análises novas | loja, perfil, carrinho; produto: descrição curta, poucas fotos, preço fora da média, promoção a terminar/expirada |

## Já ligado a ecrãs
- **Os meus produtos → Promoção**: validação e descontos rápidos vêm da Mente.
- **Loja (dono)**: cartão "Loja X% completa" com o próximo passo.
- **Chat**: aviso amarelo/vermelho em mensagens recebidas que pedem pagamento fora da app, sinal, códigos.
- **Produto**: regista a categoria vista (só no telemóvel) para recomendações.

- **Pesquisa**: sem resultados, repete com erros corrigidos e sinónimos (celular→telemóvel) e diz "A mostrar resultados para…".
- **Produto**: selo de confiança do vendedor ao lado de "Ver loja".
- **Início**: cartão "O que fazer agora" (até 3 itens) e produtos recomendados ordenados pela Mente.

## Ainda sem ecrã (pronto a usar)
`risco.encomenda/levantamento` (checkout/carteira), `rede` (vídeos em ligação lenta).

---

## v3.1 — checkout seguro (acrescentado por cima da v3, sem a substituir)
`Mente.revisao === 1`. Testes: `node --test tests/mente.test.js tests/checkout-submit.test.js`.

| Peça | O que faz |
|---|---|
| `Mente.checkout.diagnosticar(ctx)` | avisa ANTES de enviar a compra (stock, zona de entrega, cupão, saldo, PIN, morada, telefone) com os mesmos códigos do servidor; `corrigir(itens, diag)` ajusta/remove |
| `Mente.erros.explicar(err)` / `.tratar(err, {verificar, repetir, ir})` | traduz o código do servidor em "o que fazer"; se o resultado é **incerto** (timeout, 5xx) vê primeiro se a operação já foi feita |
| `Mente.encomenda.jaCriada(minhas, {itens})` | compara as encomendas recentes com os artigos pedidos (anti-duplicado) |
| `Mente.disputa` | `podeAbrir` (7 dias após a entrega; "não recebida" só após 3 dias em entrega), `validar`, máquina da disputa |
| Máquinas | + `disputa`, `parcela`; `deposito` ganhou o cancelamento pelo utilizador |
| `valida.*` | + pin, cupao, deposito, transferencia, parcelas, avaliacao, coordenadas, ficheiro, disputa, valor |
| `analisar.*` | + carteira, parcelas, disputa, checkout, `resumo(dados)` |
| Sugestões | + parcelas em atraso/a vencer, disputas por responder, stock esgotado/baixo, PIN, email, criar bazar, levantar saldo |
| `Mente.formatar` / `.tentar` / `.saude()` | texto pronto ("há 3 horas"), repetição segura de pedidos, verificação das próprias regras |

**Já ligado:** `checkout.html` (`submitOrder`) usa `Mente.erros.tratar` — se a compra falha com erro incerto, confirma em `/orders/mine` se a encomenda já existe antes de deixar repetir.
**Ainda sem ecrã:** `Mente.checkout.diagnosticar` antes do botão "Finalizar".
