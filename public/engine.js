// Shashka (rus shashkasi) qoidalari. Server ham, brauzer ham shu faylni ishlatadi.
// Taxta: 64 belgili satr. 'w','b' – oddiy dona, 'W','B' – dama, '.' – bo'sh.
// Qora kataklar: (qator+ustun) toq. Oq donalar pastda (7-5 qatorlar), yuqoriga yuradi.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Shashka = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const DIRS = [[-1, -1], [-1, 1], [1, -1], [1, 1]];
  const inb = (r, c) => r >= 0 && r < 8 && c >= 0 && c < 8;
  const sideOf = (ch) => (ch === '.' ? null : ch.toLowerCase());
  const isKing = (ch) => ch === 'W' || ch === 'B';
  const other = (s) => (s === 'w' ? 'b' : 'w');
  const lastRow = (s) => (s === 'w' ? 0 : 7);

  function initialBoard() {
    let s = '';
    for (let r = 0; r < 8; r++) for (let c = 0; c < 8; c++) {
      const dark = (r + c) % 2 === 1;
      s += dark && r < 3 ? 'b' : dark && r > 4 ? 'w' : '.';
    }
    return s;
  }

  // Bitta donadan boshlanadigan to'liq urish ketma-ketliklari.
  // Qoidalar: orqaga urish mumkin; dama uzoqdan uradi; urilgan dona yurish tugaguncha
  // taxtada qoladi (turk zarbasi) va ikki marta urilmaydi; oddiy dona urish paytida
  // oxirgi qatorga yetsa dama bo'lib davom etadi; urish boshlangan bo'lsa oxirigacha davom etadi.
  function captureSeqs(board, from) {
    const side = sideOf(board[from]);
    const b = board.split('');
    b[from] = '.';
    function dfs(pos, king, captured, path) {
      const res = [];
      const r0 = pos >> 3, c0 = pos & 7;
      for (const [dr, dc] of DIRS) {
        let r = r0 + dr, c = c0 + dc;
        if (king) while (inb(r, c) && b[r * 8 + c] === '.') { r += dr; c += dc; }
        if (!inb(r, c)) continue;
        const ci = r * 8 + c, q = b[ci];
        if (q === '.' || sideOf(q) === side || captured.includes(ci)) continue;
        const lands = [];
        let lr = r + dr, lc = c + dc;
        while (inb(lr, lc) && b[lr * 8 + lc] === '.') {
          lands.push(lr * 8 + lc);
          if (!king) break;
          lr += dr; lc += dc;
        }
        const caps = captured.concat(ci);
        const cont = [], term = [];
        for (const l of lands) {
          const k2 = king || (l >> 3) === lastRow(side);
          const np = path.concat(l);
          const sub = dfs(l, k2, caps, np);
          if (sub.length) cont.push(...sub);
          else term.push({ path: np, caps, king: k2 });
        }
        // Dama urgandan keyin davomi bor katakka qo'nishi shart
        res.push(...(cont.length ? cont : term));
      }
      return res;
    }
    return dfs(from, isKing(board[from]), [], [from]);
  }

  // Yurish: { path:[boshlanish,...,tugash], caps:[urilgan kataklar], king:boolean }
  function legalMoves(board, side) {
    const caps = [];
    for (let i = 0; i < 64; i++) if (sideOf(board[i]) === side) caps.push(...captureSeqs(board, i));
    if (caps.length) return caps; // urish majburiy (ixtiyoriy urish yo'lini tanlash mumkin)
    const quiet = [];
    for (let i = 0; i < 64; i++) {
      const p = board[i];
      if (sideOf(p) !== side) continue;
      const king = isKing(p);
      for (const [dr, dc] of DIRS) {
        if (!king && dr !== (side === 'w' ? -1 : 1)) continue;
        let r = (i >> 3) + dr, c = (i & 7) + dc;
        while (inb(r, c) && board[r * 8 + c] === '.') {
          quiet.push({ path: [i, r * 8 + c], caps: [], king: king || r === lastRow(side) });
          if (!king) break;
          r += dr; c += dc;
        }
      }
    }
    return quiet;
  }

  function applyMove(board, mv) {
    const b = board.split('');
    const from = mv.path[0], to = mv.path[mv.path.length - 1];
    const p = b[from];
    b[from] = '.';
    for (const c of mv.caps) b[c] = '.';
    b[to] = mv.king ? sideOf(p).toUpperCase() : p;
    return b.join('');
  }

  function findMove(board, side, path) {
    return legalMoves(board, side).find((m) => m.path.length === path.length && m.path.every((x, i) => x === path[i]));
  }

  // 3 va undan ko'p dama 1 ta damaga qarshi, yolg'iz dama bosh yo'lda (a1–h8)
  function threeVsOne(board) {
    let wk = 0, bk = 0;
    for (let i = 0; i < 64; i++) {
      const p = board[i];
      if (p === 'w' || p === 'b') return false;
      if (p === 'W') wk++; else if (p === 'B') bk++;
    }
    const lone = wk >= 3 && bk === 1 ? 'B' : bk >= 3 && wk === 1 ? 'W' : null;
    if (!lone) return false;
    const i = board.indexOf(lone);
    return (i >> 3) + (i & 7) === 7;
  }

  function newGame() {
    const board = initialBoard();
    return { board, turn: 'w', ply: 0, reps: { ['w' + board]: 1 }, idle: 0, three: 0, result: null };
  }

  // Yurishni bajaradi va natijani (g.result) aniqlaydi
  function playMove(g, mv) {
    const mover = g.turn;
    const man = !isKing(g.board[mv.path[0]]);
    g.board = applyMove(g.board, mv);
    g.turn = other(mover);
    g.ply++;
    const irreversible = man || mv.caps.length > 0;
    g.idle = irreversible ? 0 : g.idle + 1;
    if (irreversible) g.reps = {};
    const key = g.turn + g.board;
    g.reps[key] = (g.reps[key] || 0) + 1;
    g.three = threeVsOne(g.board) ? g.three + 1 : 0;
    if (!legalMoves(g.board, g.turn).length) g.result = { winner: mover, reason: 'nomove' };
    else if (g.reps[key] >= 3) g.result = { winner: null, reason: 'repetition' };
    else if (g.idle >= 30) g.result = { winner: null, reason: 'kings15' };
    else if (g.three >= 30) g.result = { winner: null, reason: 'three_kings' };
    return g;
  }

  return { initialBoard, legalMoves, applyMove, findMove, newGame, playMove, sideOf, isKing, other };
});
