# O que o frontend assume do backend (para verificar no servidor)

O zip só tem o `www` (frontend). Não vi o código do servidor, por isso isto é uma lista para conferir, não uma alteração.

## Capa e logo da loja
- `GET /bazars/:slug` deve devolver `bannerUrl` (e `logoUrl`) com URL completo do Cloudinary. A capa só aparece se vier um destes campos: `bannerUrl`, `coverUrl`, `cover`, `banner`.
- `PUT /bazars/me` (multipart) aceita os campos `banner` e `logo`, e responde `data.bazar.bannerUrl`.

## Promoções (novo ecrã em Os meus produtos)
- `PUT /seller/promotions/:productId` com `{ salePrice, endsAt (ISO), label? }`.
- `DELETE /seller/promotions/:productId`.
- `GET /products/mine` e `GET /products/:id` devem devolver `onSale`, `originalPrice`, `discountPercent` e `promotion { endsAt, label }`. Sem isto o cartão não mostra preço riscado nem "Gerir promoção".
- Validar no servidor: `salePrice < preço normal`, `endsAt` futuro e máximo 365 dias (o cliente já faz isto, mas o servidor manda).
- Expirar a promoção quando `endsAt` passar (o preço volta ao normal e `onSale=false`).

## Lojas: listas novas
- `GET /bazars/:slug/reviews` → `{ data: { items|reviews: [{ rating, comment, createdAt, user|buyer: { name, avatarUrl } }] } }`.
- `GET /bazars/:slug/followers` → `{ data: { items|followers: [{ name, avatarUrl }] } }`.

## Texto das publicações
- O servidor guarda `-->` como `--&gt;` (escape de HTML). O cliente já não duplica o escape, mas o ideal é guardar texto puro e escapar só ao mostrar.

## Mente v3
- `risco.levantamento` usa `s.withdrawalsToday` (nº de levantamentos hoje) se existir em `GET /wallet/summary`; sem o campo, só avalia saldo e idade da conta.
- Vendedor (`bazar.seller`) deve incluir `rating`, `ratingCount`, `thumbsUp`, `thumbsDown`, `sales`, `verifiedSeller`, `isPremium`, `createdAt` para o selo de confiança ficar certo (hoje cai em "Vendedor novo" se faltar).
- `GET /chat/unread-count` → `{ data: { count } }` (usado no cartão "O que fazer agora").
- Estados das máquinas novas (confirmar com o servidor): levantamento `PENDENTE/PAGO/REJEITADO/CANCELADO`; depósito `PENDENTE/PROCESSANDO/APROVADO/REJEITADO/FALHADA`; denúncia `PENDENTE/EM_ANALISE/RESOLVIDA/ARQUIVADA`.

## Rotas sem ecrã (17)
`checkout/payment-options`, `coupons/validate`, `disputes/reasons`, `views/batch`, `app/version`, `auth/apple`, `finance/payments`, `finance/me/submit-payment`, `revendedor/invites/:token/validate`, `revendedor/me/sellers`, `revendedor/me/finance`, `wallet/commission/pay`, `wallet/commission/:id` (+ cancel), `me/permissions`, `health/live`, `health/ready`.

Se quiser que eu altere o servidor, envie a pasta dele (zip) e faço o mesmo trabalho lá.


## Ronda 183 — lógica WhatsApp/Instagram: o que é só local e o que o servidor deve passar a ter
Funciona hoje só com `GET /chat` e `POST /chat/:id/messages`. Guardado **só neste telemóvel** (localStorage, por conta): fixar (máx. 3), silenciar sons, arquivar, "marcar como não lida", "apagar para mim". Citação de resposta = primeira linha `↪ texto` da mensagem (o ecrã mostra-a como citação).
Backend a criar para isto passar a sincronizar entre aparelhos:
- `PATCH /chat/:id/prefs` `{pinned, muted, archived, markedUnread}` e devolver estes campos em `GET /chat`.
- `POST /chat/:id/messages` aceitar `replyToId` (citação a sério) e `GET` devolver `replyTo {id,text,senderId}`.
- `DELETE /chat/:id/messages/:msgId?scope=me|all` (apagar para todos, com limite de tempo).
- Estado "entregue" (✓✓ cinzento) além de `read`; `lastSeenAt` no utilizador; notas de voz (`audio` multipart); reacções a mensagens.

## Ronda 184 — o que é só local e o que o servidor deve passar a ter
Guardado só neste telemóvel (localStorage, por conta): produtos "não tenho interesse" (`bz_feed_hidden`), lojas silenciadas (`bz_muted_bazars`), última proposta por produto (`bz_offers`), preço visto por produto (`bz_price_watch`).
Para sincronizar entre aparelhos e permitir alertas reais:
- `POST/DELETE /bazars/:id/mute` + `GET /users/muted` (e o feed `GET /feed` já filtrar as silenciadas, como faz com bloqueadas).
- `POST /products/:id/hide` (não tenho interesse) para o feed/recomendações deixarem de o sugerir.
- `POST /products/:id/offers` `{amount}` (proposta a sério, com estado PENDENTE/ACEITE/RECUSADA e limite por hora) em vez de só mensagem no chat.
- `POST /products/:id/watch` + notificação push quando `price` desce (hoje o aviso só aparece quando a pessoa volta ao produto).
