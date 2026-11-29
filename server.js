'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { WebSocketServer } = require('ws');
const E = require('./public/engine.js');

const PORT = process.env.PORT || 3000;
const BOT_TOKEN = process.env.BOT_TOKEN || '';
const WEB_URL = process.env.WEB_URL || ''; // https://sizning-domen.uz
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const PUB = path.join(__dirname, 'public') + path.sep;
const INC = { 3: 2, 5: 3, 10: 5 }; // daqiqa -> har yurishga qo'shiladigan soniya
let botUsername = '';

// ---------- O'yinchilar bazasi (JSON fayl) ----------
fs.mkdirSync(DATA_DIR, { recursive: true });
const FILE = path.join(DATA_DIR, 'players.json');
let players = {};
try { players = JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch (e) { /* yangi baza */ }
let dirty = false;
setInterval(() => { if (dirty) { dirty = false; fs.writeFile(FILE, JSON.stringify(players), () => {}); } }, 5000);
// Har bir vaqt nazorati (3, 5, 10) uchun alohida Elo reyting: p.r[daqiqa], o'yinlar soni: p.n[daqiqa]
function getPlayer(id, name) {
  let p = players[id];
  if (!p) { p = players[id] = { name, games: 0, wins: 0, losses: 0, draws: 0 }; dirty = true; }
  if (!p.r) { // eski bazadan o'tkazish
    const old = p.rating || 1200;
    p.r = { 3: old, 5: old, 10: old }; p.n = { 3: p.games || 0, 5: p.games || 0, 10: p.games || 0 }; dirty = true;
  }
  if (!p.pid) { p.pid = crypto.randomBytes(4).toString('hex'); dirty = true; } // ommaviy ID (maxfiy emas)
  if (!p.h) { p.h = { 3: [], 5: [], 10: [] }; dirty = true; }               // reyting tarixi
  if (name && p.name !== name) { p.name = name; dirty = true; }
  return p;
}
for (const id in players) getPlayer(id);
const byPid = (pid) => Object.values(players).find((p) => p.pid === pid);
const PROV = 10; // dastlabki 10 o'yin: taxminiy reyting (belgisi \u00ab?\u00bb), K katta
const getTop = (m = 5) => Object.values(players).filter((p) => p.r && p.n[m] > 0)
  .sort((a, b) => b.r[m] - a.r[m]).slice(0, 10).map((p) => ({ name: p.name, rating: p.r[m], pid: p.pid }));
const cleanName = (s) => String(s || '').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 20);

// ---------- Telegram Mini App autentifikatsiyasi ----------
function checkTg(initData) {
  try {
    const p = new URLSearchParams(initData);
    const hash = p.get('hash');
    if (!hash) return null;
    p.delete('hash');
    const str = [...p.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, v]) => `${k}=${v}`).join('\n');
    const secret = crypto.createHmac('sha256', 'WebAppData').update(BOT_TOKEN).digest();
    const h = crypto.createHmac('sha256', secret).update(str).digest('hex');
    if (h.length !== hash.length || !crypto.timingSafeEqual(Buffer.from(h), Buffer.from(hash))) return null;
    if (Date.now() / 1000 - Number(p.get('auth_date')) > 86400) return null;
    return JSON.parse(p.get('user'));
  } catch (e) { return null; }
}

// ---------- HTTP (statik fayllar) ----------
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml', '.css': 'text/css' };
const server = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x');
  if (u.pathname === '/config') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ bot: botUsername }));
  }
  const full = path.join(PUB, path.normalize(u.pathname === '/' ? '/index.html' : u.pathname));
  if (!full.startsWith(PUB)) { res.writeHead(403); return res.end(); }
  fs.readFile(full, (err, data) => {
    if (err) { res.writeHead(404); return res.end('Topilmadi'); }
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(full)] || 'application/octet-stream' });
    res.end(data);
  });
});

// ---------- O'yin holati ----------
const wss = new WebSocketServer({ server, maxPayload: 4096 });
const conns = new Map();      // userId -> ws
const queues = { 3: [], 5: [], 10: [] };
const rooms = new Map();      // kod -> { host, mins }
const games = new Map();
const userGame = new Map();   // userId -> gameId

const send = (ws, o) => { if (ws && ws.readyState === 1) ws.send(JSON.stringify(o)); };
const sendTo = (uid, o) => send(conns.get(uid), o);
const colorOf = (G, uid) => (G.white === uid ? 'w' : G.black === uid ? 'b' : null);
const gameOf = (uid) => games.get(userGame.get(uid));
const leaveQueues = (uid) => { for (const k in queues) queues[k] = queues[k].filter((e) => e.uid !== uid); };
const dropRoom = (uid) => { for (const [c, r] of rooms) if (r.host === uid) rooms.delete(c); };
function genCode() {
  const A = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let c;
  do { c = Array.from({ length: 5 }, () => A[crypto.randomInt(A.length)]).join(''); } while (rooms.has(c));
  return c;
}

function view(G, uid) {
  const color = colorOf(G, uid);
  const now = Date.now();
  const clock = { w: G.clock.w, b: G.clock.b };
  if (!G.over) clock[G.g.turn] -= now - G.last;
  const pw = players[G.white], pb = players[G.black];
  return {
    type: 'game', id: G.id, color, board: G.g.board, turn: G.g.turn, ply: G.g.ply,
    mins: G.mins, inc: G.inc / 1000,
    clock: { w: Math.max(0, Math.round(clock.w)), b: Math.max(0, Math.round(clock.b)) },
    white: { name: pw.name, rating: pw.r[G.mins], prov: pw.n[G.mins] < PROV, pid: pw.pid },
    black: { name: pb.name, rating: pb.r[G.mins], prov: pb.n[G.mins] < PROV, pid: pb.pid },
    lastMove: G.lastMove, drawOffer: G.drawOffer,
    oppDisc: color ? !!G.disc[E.other(color)] : false,
    over: G.over ? G.result : null,
  };
}
const push = (G) => { sendTo(G.white, view(G, G.white)); sendTo(G.black, view(G, G.black)); };

function startGame(a, b, mins) {
  const [white, black] = Math.random() < 0.5 ? [a, b] : [b, a];
  const G = {
    id: crypto.randomBytes(6).toString('hex'), white, black, mins, inc: (INC[mins] || 0) * 1000,
    clock: { w: mins * 60000, b: mins * 60000 }, last: Date.now(), g: E.newGame(), lastMove: null,
    drawOffer: null, offerPly: { w: -99, b: -99 }, disc: { w: null, b: null }, over: false, result: null,
  };
  games.set(G.id, G);
  userGame.set(white, G.id); userGame.set(black, G.id);
  for (const u of [white, black]) { leaveQueues(u); dropRoom(u); }
  push(G);
}

function finish(G, winner, reason) {
  if (G.over) return;
  G.over = true;
  const w = players[G.white], b = players[G.black];
  let dw = 0, db = 0;
  if (G.g.ply >= 4) { // juda qisqa o'yinlar reytingga ta'sir qilmaydi
    const m = G.mins, ra = w.r[m], rb = b.r[m];
    const ew = 1 / (1 + Math.pow(10, (rb - ra) / 400));
    const sw = winner === 'w' ? 1 : winner === 'b' ? 0 : 0.5;
    const kw = w.n[m] < PROV ? 40 : 24, kb = b.n[m] < PROV ? 40 : 24;
    dw = Math.round(kw * (sw - ew)); db = Math.round(kb * ((1 - sw) - (1 - ew)));
    w.r[m] = Math.max(100, ra + dw); b.r[m] = Math.max(100, rb + db);
    dw = w.r[m] - ra; db = b.r[m] - rb;
    w.n[m]++; b.n[m]++; w.games++; b.games++;
    for (const [p, x] of [[w, w.r[m]], [b, b.r[m]]]) { p.h[m].push(x); if (p.h[m].length > 60) p.h[m].shift(); }
    if (winner === 'w') { w.wins++; b.losses++; } else if (winner === 'b') { b.wins++; w.losses++; } else { w.draws++; b.draws++; }
    dirty = true;
  }
  G.result = { winner, reason, delta: { w: dw, b: db } };
  push(G);
  userGame.delete(G.white); userGame.delete(G.black); games.delete(G.id);
}

// Kutish oralig'i: ±100 dan boshlanadi, har 5 soniyada +50 (taxminan 1 daqiqada hamma bilan)
const rangeOf = (e) => 100 + Math.floor((Date.now() - e.t) / 5000) * 50;
function tryMatch(mins) {
  for (;;) {
    const q = queues[mins];
    let pair = null, best = Infinity;
    for (let i = 0; i < q.length; i++) {
      for (let k = i + 1; k < q.length; k++) {
        const d = Math.abs(players[q[i].uid].r[mins] - players[q[k].uid].r[mins]);
        if (d <= Math.max(rangeOf(q[i]), rangeOf(q[k])) && d < best) { best = d; pair = [q[i], q[k]]; }
      }
    }
    if (!pair) return;
    queues[mins] = q.filter((e) => e !== pair[0] && e !== pair[1]);
    startGame(pair[0].uid, pair[1].uid, mins);
  }
}
setInterval(() => [3, 5, 10].forEach(tryMatch), 2000);

function handle(ws, m) {
  if (m.type === 'hello') {
    let id, name;
    if (m.tg && BOT_TOKEN) {
      const u = checkTg(String(m.tg));
      if (!u) return send(ws, { type: 'error', msg: 'Telegram orqali kirish tasdiqlanmadi' });
      id = 't_' + u.id; name = cleanName([u.first_name, u.last_name].filter(Boolean).join(' ')) || 'Telegram';
    } else if (typeof m.guest === 'string' && /^[a-f0-9]{16,64}$/.test(m.guest)) {
      id = 'g_' + m.guest; name = cleanName(m.name) || 'Mehmon';
    } else return send(ws, { type: 'error', msg: 'Kirish ma’lumoti noto’g’ri' });
    const old = conns.get(id);
    if (old && old !== ws) { old.uid = null; send(old, { type: 'replaced' }); old.close(); }
    conns.set(id, ws); ws.uid = id;
    const p = getPlayer(id, name);
    send(ws, { type: 'hello_ok', pid: p.pid, name: p.name, r: p.r, n: p.n, games: p.games, wins: p.wins });
    const G = gameOf(id);
    if (G) { G.disc[colorOf(G, id)] = null; push(G); }
    return;
  }
  const uid = ws.uid;
  if (!uid) return;
  const G = gameOf(uid);
  switch (m.type) {
    case 'profile': {
      const p = m.pid ? byPid(String(m.pid)) : players[uid];
      if (!p) return send(ws, { type: 'error', msg: 'Profil topilmadi' });
      return send(ws, { type: 'profile', name: p.name, pid: p.pid, r: p.r, n: p.n, h: p.h, games: p.games, wins: p.wins, losses: p.losses, draws: p.draws });
    }
    case 'top': { const mm = [3, 5, 10].includes(+m.mins) ? +m.mins : 5; return send(ws, { type: 'top', mins: mm, list: getTop(mm) }); }
    case 'find': {
      if (G) return send(ws, view(G, uid));
      const mins = [3, 5, 10].includes(+m.mins) ? +m.mins : 5;
      leaveQueues(uid); dropRoom(uid);
      queues[mins].push({ uid, t: Date.now() });
      send(ws, { type: 'queue' });
      return tryMatch(mins);
    }
    case 'cancel': leaveQueues(uid); dropRoom(uid); return send(ws, { type: 'idle' });
    case 'create': {
      if (G) return send(ws, view(G, uid));
      const mins = [3, 5, 10].includes(+m.mins) ? +m.mins : 5;
      leaveQueues(uid); dropRoom(uid);
      const code = genCode();
      rooms.set(code, { host: uid, mins });
      return send(ws, { type: 'room', code, mins });
    }
    case 'join': {
      if (G) return send(ws, view(G, uid));
      const code = String(m.code || '').toUpperCase().slice(0, 8);
      const r = rooms.get(code);
      if (!r || r.host === uid || !conns.has(r.host)) return send(ws, { type: 'error', msg: 'Xona topilmadi yoki yopilgan' });
      rooms.delete(code);
      return startGame(r.host, uid, r.mins);
    }
  }
  if (!G || G.over) return;
  const color = colorOf(G, uid);
  switch (m.type) {
    case 'move': {
      if (G.g.turn !== color) return;
      if (!Array.isArray(m.path) || m.path.length > 40 || !m.path.every(Number.isInteger)) return;
      const mv = E.findMove(G.g.board, color, m.path);
      if (!mv) return send(ws, view(G, uid)); // sinxronlash
      const now = Date.now();
      G.clock[color] -= now - G.last;
      if (G.clock[color] <= 0) { G.clock[color] = 0; return finish(G, E.other(color), 'timeout'); }
      if (G.g.ply >= 2) G.clock[color] += G.inc;
      G.last = now;
      E.playMove(G.g, mv);
      G.lastMove = mv.path; G.drawOffer = null;
      if (G.g.result) return finish(G, G.g.result.winner, G.g.result.reason);
      return push(G);
    }
    case 'resign': return finish(G, E.other(color), 'resign');
    case 'draw_offer':
      if (G.drawOffer || G.g.ply - G.offerPly[color] < 10) return;
      G.drawOffer = color; G.offerPly[color] = G.g.ply; return push(G);
    case 'draw_accept':
      if (G.drawOffer && G.drawOffer !== color) return finish(G, null, 'agreement');
      return;
    case 'draw_decline':
      if (G.drawOffer && G.drawOffer !== color) { G.drawOffer = null; push(G); }
  }
}

wss.on('connection', (ws) => {
  ws.isAlive = true; ws.cnt = 0;
  ws.on('pong', () => { ws.isAlive = true; });
  ws.on('message', (raw) => {
    if (++ws.cnt > 40) return ws.close();
    let m;
    try { m = JSON.parse(raw); } catch (e) { return; }
    if (m && typeof m.type === 'string') { try { handle(ws, m); } catch (e) { console.error(e); } }
  });
  ws.on('close', () => {
    const uid = ws.uid;
    if (!uid || conns.get(uid) !== ws) return;
    conns.delete(uid); leaveQueues(uid); dropRoom(uid);
    const G = gameOf(uid);
    if (G && !G.over) { G.disc[colorOf(G, uid)] = Date.now(); push(G); }
  });
});

setInterval(() => { // 1 soniyalik tekshiruv: vaqt va aloqa uzilishi
  const now = Date.now();
  for (const G of [...games.values()]) {
    if (G.over) continue;
    const t = G.g.turn;
    if (now - G.last >= G.clock[t]) { G.clock[t] = 0; finish(G, E.other(t), 'timeout'); continue; }
    const dw = G.disc.w && now - G.disc.w > 60000, db = G.disc.b && now - G.disc.b > 60000;
    if (dw && db) finish(G, null, 'abandoned');
    else if (dw) finish(G, 'b', 'disconnect');
    else if (db) finish(G, 'w', 'disconnect');
  }
  for (const ws of wss.clients) ws.cnt = 0;
}, 1000);
setInterval(() => {
  for (const ws of wss.clients) { if (!ws.isAlive) { ws.terminate(); continue; } ws.isAlive = false; ws.ping(); }
}, 30000);

server.listen(PORT, async () => {
  console.log('Shashka server: http://localhost:' + PORT);
  if (BOT_TOKEN && WEB_URL) {
    try { botUsername = await require('./bot.js')({ token: BOT_TOKEN, webUrl: WEB_URL, getTop }); console.log('Telegram bot: @' + botUsername); }
    catch (e) { console.error('Bot ishga tushmadi:', e.message); }
  } else console.log('BOT_TOKEN va WEB_URL berilmagan: Telegram bot o’chiq, sayt ishlaydi.');
});
