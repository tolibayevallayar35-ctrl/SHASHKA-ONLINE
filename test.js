const assert = require('assert');
const E = require('./public/engine.js');
const at = (r, c) => r * 8 + c;
const mk = (pieces) => { const a = Array(64).fill('.'); for (const [r, c, ch] of pieces) a[at(r, c)] = ch; return a.join(''); };

// 1. Boshlang'ich holatda oqlarda 7 ta yurish bor
assert.strictEqual(E.legalMoves(E.initialBoard(), 'w').length, 7);
assert.strictEqual(E.legalMoves(E.initialBoard(), 'b').length, 7);

// 2. Urish majburiy
let b = mk([[5, 2, 'w'], [4, 3, 'b'], [7, 0, 'w']]);
let m = E.legalMoves(b, 'w');
assert.ok(m.length === 1 && m[0].caps.length === 1 && m[0].path[1] === at(3, 4));

// 3. Orqaga urish (oddiy dona)
b = mk([[3, 4, 'w'], [4, 3, 'b']]);
m = E.legalMoves(b, 'w');
assert.ok(m.some((x) => x.caps[0] === at(4, 3) && x.path[1] === at(5, 2)));

// 4. Dama uzoqdan uradi
b = mk([[7, 0, 'W'], [4, 3, 'b']]);
m = E.legalMoves(b, 'w');
assert.ok(m.length >= 1 && m.every((x) => x.caps[0] === at(4, 3)));

// 5. Ko'p urish: ikkita dona ketma-ket
b = mk([[7, 0, 'w'], [6, 1, 'b'], [4, 3, 'b']]); // w a1 -> uradi (6,1)->(5,2)... 
m = E.legalMoves(b, 'w');
assert.ok(m.some((x) => x.caps.length === 2));

// 6. Turk zarbasi: bitta donani ikki marta urib bo'lmaydi
b = mk([[7, 2, 'W'], [5, 4, 'b'], [4, 3, 'b'], [2, 1, 'b'], [2, 5, 'b']]);
m = E.legalMoves(b, 'w');
for (const x of m) assert.strictEqual(new Set(x.caps).size, x.caps.length);

// 7. Urish paytida damaga aylangan dona dama kabi davom etadi
b = mk([[2, 1, 'w'], [1, 2, 'b'], [2, 5, 'b'], [5, 6, 'b']]);
m = E.legalMoves(b, 'w');
assert.ok(m.some((x) => x.king && x.caps.length >= 2));

// 8. Yurishi qolmagan tomon yutqazadi
const g = E.newGame();
g.board = mk([[6, 1, 'b'], [7, 0, 'w'], [7, 2, 'w']]);
g.turn = 'b';
assert.strictEqual(E.legalMoves(g.board, 'b').length, 0);

console.log('Barcha testlar o‘tdi');
