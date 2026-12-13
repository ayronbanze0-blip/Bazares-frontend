/* ════════════════════════════════════════════════════════════════
   Bazares.QR — gerador de QR Code 100% local (modo byte, correção M, versões 1–6 → até 84 bytes).
   Existe porque o código de entrega é SECRETO: nunca pode ir para um serviço externo de QR.
   Uso: Bazares.QR.svg('texto', { size: 220 })  → string <svg>   |   Bazares.QR.matrix('texto') → boolean[][]
   ════════════════════════════════════════════════════════════════ */
(function () {
  'use strict';
  window.Bazares = window.Bazares || {};
  if (Bazares.QR) return;

  // [ecCodewordsPorBloco, blocos, dataCodewordsPorBloco] — nível M, versões 1..6 (todos os blocos iguais)
  const VER = [null, [10, 1, 16], [16, 1, 28], [26, 1, 44], [18, 2, 32], [24, 2, 43], [16, 4, 27]];
  const ALIGN = [null, [], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34]];

  // ── Galois GF(256) ──
  const EXP = new Array(512), LOG = new Array(256);
  (function () { let x = 1; for (let i = 0; i < 255; i++) { EXP[i] = x; LOG[x] = i; x <<= 1; if (x & 0x100) x ^= 0x11d; } for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255]; })();
  const mul = (a, b) => (a === 0 || b === 0 ? 0 : EXP[LOG[a] + LOG[b]]);
  const rsGen = (n) => { let g = [1]; for (let i = 0; i < n; i++) { const next = new Array(g.length + 1).fill(0); for (let j = 0; j < g.length; j++) { next[j] ^= g[j]; next[j + 1] ^= mul(g[j], EXP[i]); } g = next; } return g; };
  const rsEncode = (data, n) => { const g = rsGen(n), r = new Array(n).fill(0); for (const d of data) { const f = d ^ r[0]; r.shift(); r.push(0); if (f) for (let i = 0; i < n; i++) r[i] ^= mul(g[i + 1], f); } return r; };

  const utf8 = (s) => Array.from(unescape(encodeURIComponent(s)), (c) => c.charCodeAt(0));

  function dataCodewords(bytes, ver) {
    const [, blocks, dc] = VER[ver], cap = blocks * dc, bits = [];
    const put = (v, n) => { for (let i = n - 1; i >= 0; i--) bits.push((v >> i) & 1); };
    put(0b0100, 4); put(bytes.length, 8); bytes.forEach((b) => put(b, 8));
    put(0, Math.min(4, cap * 8 - bits.length));
    while (bits.length % 8) bits.push(0);
    const out = []; for (let i = 0; i < bits.length; i += 8) out.push(parseInt(bits.slice(i, i + 8).join(''), 2));
    for (let p = 0; out.length < cap; p++) out.push(p % 2 ? 0x11 : 0xec);
    return out;
  }

  function interleave(data, ver) {
    const [ec, blocks, dc] = VER[ver], d = [], e = [];
    for (let b = 0; b < blocks; b++) { const blk = data.slice(b * dc, (b + 1) * dc); d.push(blk); e.push(rsEncode(blk, ec)); }
    const out = [];
    for (let i = 0; i < dc; i++) for (let b = 0; b < blocks; b++) out.push(d[b][i]);
    for (let i = 0; i < ec; i++) for (let b = 0; b < blocks; b++) out.push(e[b][i]);
    return out;
  }

  function formatBits(mask) { // nível M = 00
    let d = (0b00 << 3) | mask, r = d << 10;
    for (let i = 14; i >= 10; i--) if ((r >> i) & 1) r ^= 0x537 << (i - 10);
    return ((d << 10) | r) ^ 0x5412;
  }

  function build(text) {
    const bytes = utf8(text);
    let ver = 0;
    for (let v = 1; v <= 6; v++) { if (bytes.length <= VER[v][1] * VER[v][2] - 2) { ver = v; break; } }
    if (!ver) throw new Error('QR: texto demasiado longo');
    const size = 17 + 4 * ver;
    const M = Array.from({ length: size }, () => new Array(size).fill(null)); // null = livre; true/false = módulo
    const reserved = Array.from({ length: size }, () => new Array(size).fill(false));
    const set = (r, c, v) => { if (r >= 0 && c >= 0 && r < size && c < size) { M[r][c] = v; reserved[r][c] = true; } };

    const finder = (r0, c0) => { for (let r = -1; r <= 7; r++) for (let c = -1; c <= 7; c++) { const on = r >= 0 && r <= 6 && c >= 0 && c <= 6 && (r === 0 || r === 6 || c === 0 || c === 6 || (r >= 2 && r <= 4 && c >= 2 && c <= 4)); set(r0 + r, c0 + c, on); } };
    finder(0, 0); finder(0, size - 7); finder(size - 7, 0);
    for (let i = 8; i < size - 8; i++) { set(6, i, i % 2 === 0); set(i, 6, i % 2 === 0); } // timing
    const ap = ALIGN[ver];
    for (const r of ap) for (const c of ap) { if (reserved[r][c]) continue; for (let dr = -2; dr <= 2; dr++) for (let dc = -2; dc <= 2; dc++) set(r + dr, c + dc, Math.max(Math.abs(dr), Math.abs(dc)) !== 1); }
    set(size - 8, 8, true); // módulo escuro
    for (let i = 0; i < 9; i++) { if (!reserved[8][i]) set(8, i, false); if (!reserved[i][8]) set(i, 8, false); }
    for (let i = 0; i < 8; i++) { if (!reserved[8][size - 1 - i]) set(8, size - 1 - i, false); if (!reserved[size - 1 - i][8]) set(size - 1 - i, 8, false); }

    // dados em zigue-zague
    const cw = interleave(dataCodewords(bytes, ver), ver), bits = [];
    cw.forEach((b) => { for (let i = 7; i >= 0; i--) bits.push((b >> i) & 1); });
    while (bits.length < (size * size)) bits.push(0); // bits de resto (zeros)
    let k = 0, up = true;
    const dataPos = [];
    for (let c = size - 1; c > 0; c -= 2) {
      if (c === 6) c--;
      for (let i = 0; i < size; i++) { const r = up ? size - 1 - i : i; for (const cc of [c, c - 1]) if (!reserved[r][cc]) dataPos.push([r, cc]); }
      up = !up;
    }
    const maskFn = [(r, c) => (r + c) % 2 === 0, (r) => r % 2 === 0, (r, c) => c % 3 === 0, (r, c) => (r + c) % 3 === 0, (r, c) => (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0, (r, c) => ((r * c) % 2) + ((r * c) % 3) === 0, (r, c) => (((r * c) % 2) + ((r * c) % 3)) % 2 === 0, (r, c) => (((r + c) % 2) + ((r * c) % 3)) % 2 === 0];

    let best = null;
    for (let m = 0; m < 8; m++) {
      const G = M.map((row) => row.slice());
      dataPos.forEach(([r, c], i) => { const bit = bits[i] === 1; G[r][c] = maskFn[m](r, c) ? !bit : bit; });
      const f = formatBits(m);
      for (let i = 0; i < 15; i++) {
        const bit = ((f >> i) & 1) === 1;
        // cópia 1 (em volta do finder superior esquerdo)
        if (i < 6) G[i][8] = bit; else if (i < 8) G[i + 1][8] = bit; else if (i === 8) G[8][7] = bit; else G[8][14 - i] = bit;
        // cópia 2
        if (i < 8) G[8][size - 1 - i] = bit; else G[size - 15 + i][8] = bit;
      }
      G[size - 8][8] = true;
      const p = penalty(G);
      if (!best || p < best.p) best = { p, G };
    }
    return best.G.map((row) => row.map(Boolean));
  }

  function penalty(G) {
    const n = G.length; let p = 0;
    for (let pass = 0; pass < 2; pass++) {
      for (let a = 0; a < n; a++) {
        let run = 1;
        for (let b = 1; b < n; b++) {
          const cur = pass ? G[b][a] : G[a][b], prev = pass ? G[b - 1][a] : G[a][b - 1];
          if (cur === prev) { run++; if (run === 5) p += 3; else if (run > 5) p++; } else run = 1;
        }
      }
    }
    for (let r = 0; r < n - 1; r++) for (let c = 0; c < n - 1; c++) { const v = G[r][c]; if (v === G[r][c + 1] && v === G[r + 1][c] && v === G[r + 1][c + 1]) p += 3; }
    let dark = 0; for (const row of G) for (const v of row) if (v) dark++;
    p += Math.floor(Math.abs((dark * 100) / (n * n) - 50) / 5) * 10;
    return p;
  }

  Bazares.QR = {
    matrix: build,
    /** <svg> a preto sobre branco, com 4 módulos de margem (zona silenciosa exigida pelos leitores). */
    svg(text, opts) {
      const m = build(text), n = m.length, q = 4, size = (opts && opts.size) || 220;
      let d = '';
      for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (m[r][c]) d += `M${c + q} ${r + q}h1v1h-1z`;
      return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${n + 2 * q} ${n + 2 * q}" width="${size}" height="${size}" shape-rendering="crispEdges" role="img" aria-label="QR do código de entrega"><rect width="100%" height="100%" fill="#fff"/><path d="${d}" fill="#000"/></svg>`;
    }
  };
})();
