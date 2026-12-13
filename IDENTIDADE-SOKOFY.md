# Identidade Sokofy — regras inquebráveis

Cada regra abaixo é verificada por `node tests/identity-guard.test.js` (e `node tests/layout-guard.test.js`).
Antes de enviar qualquer versão: correr os dois. Se falharem, a versão não sai.

## Marca
- Nome: **Sokofy** (feito pela Lynxo). "Bazares" só existe como nome comum das lojas (ex.: "Todos os Bazares").
- Cor primária: **azul #00B4FF** (rampa `--b-50…900`; o prefixo `b` é herança da fase verde — os valores são azuis).
- Destaque: **laranja #FFA101** (`--a-500`). Vermelho só para avisos/selos (`--r-500`).
- Tipografia: **Sora** nos títulos, **Inter** no texto. Escala fixa por tokens (`--text-12…32`, `--fs-*`).
- Ícones: **só SVG**, nunca emojis em texto visível.
- Tema do navegador: `#00A3F5` (manifest + `<meta theme-color>`), `#000000` só no Reels.

## Cabeçalho (telemóvel, 340–640 px, sessão iniciada, páginas principais)
Ordem: menu · símbolo (+ nome se couber) · **lua · lupa** (par centrado) · sino · carrinho · ⋮ · perfil.
1. A **lupa fica no centro exacto** do ecrã (`left:50%`). Nenhum botão a desloca.
2. A **lua fica sempre à esquerda da lupa** (`left:calc(50% - 60px)`), nunca à direita.
3. O **nome Sokofy cede** (encolhe ou desaparece, o símbolo fica) — nunca a lupa nem a lua.
4. Botões do cabeçalho: 32–36 px de largura, 0 de intervalo entre eles. Nenhum se sobrepõe a outro.
5. Visitante e páginas internas (“‹ Título”) têm o seu próprio cabeçalho e não mostram a lua ao centro.

## Body nunca partido
1. `html,body{max-width:100%;overflow-x:clip}` fica sempre (rede de segurança contra scroll lateral).
2. Nunca `position:fixed` nem `width:100vw` no `html`/`body`.
3. Grelhas com `minmax(0,Nfr)`, nunca `fr` solto; tiras que rolam nunca com `justify-content:center`.
4. Todo o overlay (modal, gaveta, folha, menu) bloqueia o scroll por `Bazares.ScrollLock` e liberta-o ao fechar.
5. `Bazares.BodyGuard` (core.js) cura o body preso ao navegar, ao voltar do fundo e ao restaurar da cache —
   só quando NÃO há modal/gaveta/menu/Reels abertos.
6. Se uma página ficar mais larga que o ecrã, o BodyGuard regista o elemento culpado em `window.__bzWide`
   (consola + Sentry). Corrige-se o elemento; **não** se esconde com mais `overflow`.
7. Cada `<div>` aberto tem o seu fechado (o guarda conta-os em todas as páginas).

## Páginas
- Toda a página: `viewport-fit=cover` (sem bloquear zoom), `lang="pt"`, `theme-color`, manifesto, `<link rel="icon">`,
  `<title>` com “Sokofy”, `css/style.css?v=`, `#topbar` e `<main id="main">` (excepto login, registo, recuperar
  palavra-passe, verificar email e 404, que são ecrãs de entrada).
- Toda a `<img>` tem `alt`.

## Versões e cache
- O **mesmo ficheiro tem o mesmo `?v=`** em todas as páginas e no `sw.js` (precache). Ao mudar um ficheiro:
  subir o `?v=` em todo o lado **e** o `CACHE_NAME` (`sokofy-vNNN`) no `sw.js`.
- Estilos vivem em `css/`; nunca CSS dentro de `js/`. `tests/` só tem `*.test.js`.

## O que NÃO se mexe sem pedido
- Splash (js/splash.js, css/splash.css) · a Home · lógica de negócio, dados e fluxos.
