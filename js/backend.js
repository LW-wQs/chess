// Remplace le serveur Flask : mêmes « routes », mais tout est calculé dans le navigateur.
import { isBook } from "./book.js";
import { bookMove } from "./humanbook.js";
import { Chess, START_FEN, uciOf, board, state, playUci, sanOf, premoves } from "./rules.js";
import { LEVELS, stockfish } from "./engine.js";
import * as store from "./store.js";

const bad = (m) => { throw new Error(m); };
const round1 = (x) => Math.round(x * 10) / 10;

// ---------- Problèmes (fichier data/puzzles.json : [[id, fen, coups, difficulté, thèmes], ...]) ----------
let puzzlesP = null;
function puzzles() {
  if (!puzzlesP) puzzlesP = fetch(new URL("../data/puzzles.json", import.meta.url)).then((r) => r.json())
    .then((rows) => rows.map(([id, fen, moves, rating, themes]) => ({ id, fen, moves, rating, themes })));
  return puzzlesP;
}
// ----- Niveau estimé par type de problème (thèmes Lichess) : estimation de type « performance » avec 3 problèmes fictifs au niveau global
const THEME_GROUPS = [
  ["Phase de jeu", [["opening", "Ouverture"], ["middlegame", "Milieu de partie"], ["endgame", "Finale"]]],
  ["Tactiques", [["fork", "Fourchette"], ["pin", "Clouage"], ["skewer", "Enfilade"], ["discoveredAttack", "Attaque à la découverte"],
    ["hangingPiece", "Pièce en prise"], ["sacrifice", "Sacrifice"], ["deflection", "Déviation"], ["attraction", "Attraction"],
    ["trappedPiece", "Pièce piégée"], ["quietMove", "Coup tranquille"], ["defensiveMove", "Coup défensif"], ["clearance", "Dégagement"],
    ["interference", "Interférence"], ["intermezzo", "Coup intermédiaire"], ["xRayAttack", "Rayons X"], ["zugzwang", "Zugzwang"],
    ["exposedKing", "Roi exposé"], ["capturingDefender", "Capture du défenseur"], ["doubleCheck", "Échec double"], ["promotion", "Promotion"]]],
  ["Mats", [["mate", "Tous les mats"], ["mateIn1", "Mat en 1"], ["mateIn2", "Mat en 2"], ["mateIn3", "Mat en 3"], ["backRankMate", "Mat du couloir"],
    ["smotheredMate", "Mat étouffé"], ["anastasiaMate", "Mat d'Anastasie"], ["arabianMate", "Mat arabe"], ["hookMate", "Mat du crochet"],
    ["bodenMate", "Mat de Boden"], ["dovetailMate", "Mat en queue d'aronde"], ["doubleBishopMate", "Mat des deux fous"]]],
  ["Finales", [["pawnEndgame", "Finales de pions"], ["rookEndgame", "Finales de tours"], ["bishopEndgame", "Finales de fous"],
    ["knightEndgame", "Finales de cavaliers"], ["queenEndgame", "Finales de dames"], ["queenRookEndgame", "Dame et tour"]]],
  ["Objectif", [["advantage", "Prendre l'avantage"], ["crushing", "Écraser"], ["equality", "Égaliser"], ["defensiveMove", "Se défendre"]]],
];
function themeRatings(prof, all) {
  const byId = new Map(all.map((p) => [p.id, p])), per = new Map();
  for (const a of prof.recent) {
    const p = byId.get(a.id);
    if (!p || !p.themes) continue;
    for (const t of new Set(p.themes.split(/\s+/))) { if (!per.has(t)) per.set(t, []); per.get(t).push({ p: p.rating, s: a.solved }); }
  }
  const est = (list) => {
    const items = [...list, ...[0, 1, 2].map(() => ({ p: prof.rating, s: 0.5 }))], tot = items.reduce((x, i) => x + i.s, 0);
    let lo = 0, hi = 3500;
    for (let k = 0; k < 40; k++) {
      const mid = (lo + hi) / 2, e = items.reduce((x, i) => x + 1 / (1 + 10 ** ((i.p - mid) / 400)), 0);
      if (e < tot) lo = mid; else hi = mid;
    }
    return Math.round((lo + hi) / 2);
  };
  const out = [];
  for (const [group, defs] of THEME_GROUPS) {
    const items = [];
    for (const [key, label] of defs) {
      const list = per.get(key);
      if (!list || list.length < 3 || (group === "Objectif" && key === "defensiveMove")) continue;
      items.push({ key, label, rating: est(list), n: list.length, pct: Math.round((100 * list.reduce((x, i) => x + i.s, 0)) / list.length) });
    }
    if (group === "Tactiques") items.sort((a, b) => b.n - a.n).splice(10);
    if (items.length) out.push({ group, items });
  }
  return out;
}
const loadProfile = () => store.get("profile", { rating: 1000, total: 0, solved: 0, recent: [] });

function puzzlePayload(row, rating) {
  const ch = new Chess(row.fen), moves = row.moves.split(" ");
  playUci(ch, moves[0]);
  return {
    id: row.id, rating: row.rating, themes: row.themes, user_rating: Math.round(rating), start_fen: row.fen,
    opp_move: moves[0], orientation: ch.turn() === "w" ? "white" : "black",
    n_user_moves: Math.floor(moves.length / 2), ...state(ch),
  };
}

async function puzzleNext(q) {
  const theme = (q.get("theme") || "").trim();
  const [all, prof] = await Promise.all([puzzles(), loadProfile()]);
  if (!all.length) bad("Aucun problème dans data/puzzles.json");
  const seen = new Set(prof.recent.slice(-50).map((a) => a.id));
  const byTheme = theme ? all.filter((p) => p.themes.includes(theme)) : all;
  let rows = [];
  for (const w of [100, 200, 400, 100000]) {
    rows = byTheme.filter((p) => Math.abs(p.rating - prof.rating) <= w && !seen.has(p.id));
    if (rows.length) break;
  }
  if (!rows.length) rows = byTheme;
  if (!rows.length) bad("Aucun problème pour ce thème");
  return puzzlePayload(rows[Math.floor(Math.random() * rows.length)], prof.rating);
}

async function puzzleRow(id) {
  const row = (await puzzles()).find((p) => p.id === id);
  return row || bad("Problème inconnu");
}

async function puzzleMove({ id, ply, uci }) {
  const row = await puzzleRow(id), moves = row.moves.split(" ");
  const ch = new Chess(row.fen);
  for (const m of moves.slice(0, ply)) playUci(ch, m);
  const san = sanOf(ch, uci);
  if (!san) bad("Coup illégal");
  const expected = moves[ply];
  playUci(ch, uci);
  if (uci !== expected && !ch.isCheckmate()) return { correct: false, expected };
  if (ch.isCheckmate() || ply + 1 >= moves.length) return { correct: true, done: true, san, ...state(ch) };
  const afterMove = state(ch), reply = moves[ply + 1], replySan = sanOf(ch, reply);
  playUci(ch, reply);
  return { correct: true, done: false, san, reply, reply_san: replySan, next_ply: ply + 2, after_move: afterMove, ...state(ch) };
}

async function puzzleFinish({ id, solved }) {
  const row = await puzzleRow(id), prof = await loadProfile(), s = solved ? 1 : 0;
  const expected = 1 / (1 + 10 ** ((row.rating - prof.rating) / 400));
  const rNew = prof.rating + 32 * (s - expected), delta = rNew - prof.rating;
  prof.rating = rNew; prof.total += 1; prof.solved += s;
  prof.recent.push({ id, solved: s, ts: Date.now(), ra: rNew });
  prof.recent = prof.recent.slice(-1000);
  await store.set("profile", prof);
  return { user_rating: Math.round(rNew), delta: round1(delta) };
}

async function stats() {
  const [prof, all] = await Promise.all([loadProfile(), puzzles().catch(() => [])]);
  let streak = 0;
  for (let i = prof.recent.length - 1; i >= 0 && prof.recent[i].solved; i--) streak++;
  let best = 0, run = 0;
  for (const a of prof.recent) { run = a.solved ? run + 1 : 0; best = Math.max(best, run); }
  return { rating: Math.round(prof.rating), attempts: prof.total, solved: prof.solved, streak, best_streak: best,
           best_rating: Math.round(Math.max(1000, ...prof.recent.map((a) => a.ra))),
           puzzles_in_db: all.length, history: prof.recent.slice(-50).map((a) => Math.round(a.ra)),
           points: prof.recent.map((a) => ({ r: Math.round(a.ra), s: a.solved, ts: a.ts })),
           themes: themeRatings(prof, all) };
}

// ---------- Analyse ----------
const winPct = (cp) => 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * cp)) - 1);
const moveAccuracy = (loss) => Math.max(0, Math.min(100, 103.1668 * Math.exp(-0.04354 * loss) - 3.1669));
const PV = { p: 1, n: 3, b: 3, r: 5, q: 9 };
function material(fen, color) {   // pions/pièces du camp `color` moins ceux de l'adversaire
  let s = 0;
  for (const row of new Chess(fen).board()) for (const c of row) if (c && PV[c.type]) s += (c.color === color ? 1 : -1) * PV[c.type];
  return s;
}
function classify(loss, isBest) {
  if (isBest) return "best";
  if (loss >= 15) return "blunder";
  if (loss >= 10) return "mistake";
  if (loss >= 5) return "inaccuracy";
  return loss >= 2 ? "good" : "excellent";
}

function loadGame(pgn) {
  const ch = new Chess();
  ch.loadPgn(pgn);
  const hist = ch.history({ verbose: true });
  const fens = hist.length ? [hist[0].before, ...hist.map((m) => m.after)] : [ch.fen()];
  return { ch, hist, fens, headers: cleanHeaders(ch.header()) };
}
function cleanHeaders(h) { const o = {}; for (const [k, v] of Object.entries(h)) if (v != null) o[k] = v; return o; }

async function runAnalysis(pgn, onProgress) {
  const { fens } = loadGame(pgn), out = [];
  for (let i = 0; i < fens.length; i++) {
    const ch = new Chess(fens[i]);
    if (ch.isCheckmate()) out.push([ch.turn() === "w" ? -10000 : 10000, null]);
    else if (ch.isGameOver()) out.push([0, null]);
    else {
      let r;
      try { r = await stockfish.analyse(fens[i], 200); }
      catch (_) { r = await stockfish.analyse(fens[i], 200); }   // un seul nouvel essai si le moteur a été relancé
      const cp = Math.max(-10000, Math.min(10000, ch.turn() === "w" ? r.cp : -r.cp));
      const cp2 = r.cp2 == null ? null : Math.max(-10000, Math.min(10000, ch.turn() === "w" ? r.cp2 : -r.cp2));
      out.push([cp, r.best, cp2]);
    }
    if (onProgress) onProgress(i + 1, fens.length);
  }
  return out;
}

function buildPayload(pgn, evals, userColor, engineLabel) {
  const { hist, fens, headers } = loadGame(pgn);
  const sans = hist.map((m) => m.san);
  const moves = [];
  hist.forEach((m, i) => {
    const whiteMoved = m.color === "w";
    let w0 = winPct(evals[i][0]), w1 = winPct(evals[i + 1][0]);
    if (!whiteMoved) { w0 = 100 - w0; w1 = 100 - w1; }
    const bestUci = evals[i][1], isBest = bestUci === uciOf(m);
    const loss = isBest ? 0 : Math.max(0, w0 - w1);
    const bestSan = bestUci && !isBest ? sanOf(new Chess(m.before), bestUci) : null;
    let cls = classify(loss, isBest);
    const prevLoss = i > 0 ? moves[i - 1].loss : 0;
    if (cls === "best" || cls === "excellent") {
      // sacrifice de matériel qui ne coûte rien : brillant
      const reply = evals[i + 1] && evals[i + 1][1];
      // vrai sacrifice : la pièce qui vient de jouer (pas le roi, pas un roque) se fait prendre, pour un gain net d'au moins 3 points perdus
      if (reply && loss < 2 && w1 >= 45 && w0 < 85 && !m.promotion && m.piece !== "k" && reply.slice(2, 4) === m.to) {
        try {
          const ch2 = new Chess(m.after);
          ch2.move({ from: reply.slice(0, 2), to: reply.slice(2, 4), promotion: reply[4] });
          const sac = material(m.before, m.color) - material(ch2.fen(), m.color);
          if (sac >= 3) cls = "brilliant";
        } catch (_) {}
      }
      // seul bon coup (le 2e meilleur est nettement moins bon) : génial
      if (cls === "best" && evals[i][2] != null) {
        let w2 = winPct(evals[i][2]); if (!whiteMoved) w2 = 100 - w2;
        if (w0 - w2 >= 0 && w1 - w2 >= 25 && w1 >= 40 && w1 < 97) cls = "great";
      }
    }
    // gain manqué : l'adversaire vient de se tromper, tu avais l'avantage et tu le laisses filer (sans te retrouver perdu)
    if (["inaccuracy", "mistake", "blunder"].includes(cls) && prevLoss >= 8 && w0 >= 60 && (cls !== "blunder" || w1 >= 35)) cls = "miss";
    if (isBook(sans, i) && !["brilliant", "blunder", "mistake", "miss"].includes(cls) && loss < 10) cls = "book";
    moves.push({ san: m.san, uci: uciOf(m), color: whiteMoved ? "white" : "black", cls,
             loss: round1(loss), acc: round1(moveAccuracy(loss)), best_uci: isBest ? null : bestUci, best_san: bestSan });
  });
  const side = (color) => {
    const ms = moves.filter((m) => m.color === color);
    const counts = {};
    for (const c of ["brilliant", "great", "best", "excellent", "good", "book", "inaccuracy", "mistake", "miss", "blunder"]) counts[c] = ms.filter((m) => m.cls === c).length;
    return { accuracy: ms.length ? round1(ms.reduce((a, m) => a + m.acc, 0) / ms.length) : null, counts };
  };
  let key = null, worst = null;
  moves.forEach((m, i) => { if (m.color === userColor && (!worst || m.loss > worst.m.loss)) worst = { i, m }; });
  if (worst && worst.m.loss >= 10) key = { ply: worst.i + 1, san: worst.m.san, loss: worst.m.loss };
  return {
    analyzed: true, user_color: userColor,
    title: (headers.White || "?") + " vs " + (headers.Black || "?"),
    white: headers.White || "Blancs", black: headers.Black || "Noirs", result: headers.Result || "*",
    engine: engineLabel, engine_weak: false,
    positions: fens.map((f) => { const c = new Chess(f); return { fen: f, turn: c.turn() === "w" ? "white" : "black", check: c.inCheck() }; }),
    evals: evals.map((e) => e[0]), moves, summary: { white: side("white"), black: side("black"), key },
  };
}

// ---------- Parties sauvegardées ----------
const loadGames = () => store.get("games", { next: 1, list: [] });
const pad = (n) => String(n).padStart(2, "0");
const today = () => { const d = new Date(); return `${d.getFullYear()}.${pad(d.getMonth() + 1)}.${pad(d.getDate())}`; };

function addGame(g, ch, userColor) {
  ch.deleteComments();
  const h = cleanHeaders(ch.header());
  let title = `${h.White || "?"} vs ${h.Black || "?"}`;
  const d = h.Date || "????.??.??";
  if (!d.includes("?")) title += ` (${d})`;
  const id = g.next++;
  g.list.push({ id, ts: Date.now(), title, pgn: ch.pgn(), user_color: userColor, result: h.Result || "*",
                n_plies: ch.history().length, analysis: null, accuracy: null });
  return id;
}

async function gamesSave(d) {
  const ch = new Chess();
  for (const u of d.ucis || []) if (!playUci(ch, u)) bad("Coups invalides");
  if (ch.history().length < 2) return { saved: false };
  const color = d.user_color || "white", level = (parseInt(d.level, 10) || 0) + 1;
  const bot = (d.bot || `Bot niveau ${level}`).slice(0, 60);
  let result = "*";
  if (ch.isCheckmate()) result = ch.turn() === "w" ? "0-1" : "1-0";
  else if (ch.isDraw()) result = "1/2-1/2";
  if (d.resigned) result = color === "white" ? "0-1" : "1-0";
  for (const [k, v] of Object.entries({ Event: "Partie locale", Site: "?", Date: today(), Round: "?",
    White: color === "white" ? "Moi" : bot, Black: color === "black" ? "Moi" : bot, Result: result })) ch.setHeader(k, v);
  const g = await loadGames(), id = addGame(g, ch, color);
  await store.set("games", g);
  return { saved: true, id };
}

function splitPgn(text) {
  const games = []; let cur = [], seenMoves = false;
  for (const line of text.replace(/\r/g, "").split("\n")) {
    const t = line.trim();
    if (t.startsWith("[") && seenMoves) { games.push(cur.join("\n")); cur = []; seenMoves = false; }
    if (t && !t.startsWith("[")) seenMoves = true;
    cur.push(line);
  }
  if (cur.join("").trim()) games.push(cur.join("\n"));
  return games;
}

async function gamesImport({ pgn = "", username = "", color = "auto" }) {
  const g = await loadGames(), user = username.trim().toLowerCase();
  let count = 0;
  for (const text of splitPgn(pgn)) {
    if (count >= 30) break;
    const ch = new Chess();
    try { ch.loadPgn(text); } catch (_) { continue; }
    const h = cleanHeaders(ch.header());
    if (!["standard", "chess"].includes((h.Variant || "Standard").toLowerCase())) continue;
    if (ch.history().length < 2) continue;
    let c = "white";
    if (color === "white" || color === "black") c = color;
    else if (user && user === (h.Black || "").toLowerCase()) c = "black";
    addGame(g, ch, c); count++;
  }
  await store.set("games", g);
  return { count };
}

async function gamesList() {
  const g = await loadGames();
  return [...g.list].reverse().slice(0, 200).map((r) => {
    const d = new Date(r.ts);
    return { id: r.id, title: r.title, result: r.result, date: `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()}`,
             n_plies: r.n_plies, analyzed: r.analysis != null, accuracy: r.accuracy, user_color: r.user_color };
  });
}

async function findGame(id) {
  const g = await loadGames(), row = g.list.find((r) => r.id === id);
  if (!row) bad("Partie introuvable");
  return { g, row };
}

async function gamesGet(id) {
  const { row } = await findGame(id);
  if (!row.analysis) return { id, analyzed: false };
  return { id, ...buildPayload(row.pgn, row.analysis.evals, row.user_color, row.analysis.engine) };
}

async function gamesAnalyze(id) {
  const { g, row } = await findGame(id);
  const evals = await runAnalysis(row.pgn, (i, n) => { if (globalThis.analysisProgress) globalThis.analysisProgress(i, n); }), label = "Stockfish";
  const payload = buildPayload(row.pgn, evals, row.user_color, label);
  row.analysis = { evals, engine: label };
  row.accuracy = payload.summary[row.user_color].accuracy;
  await store.set("games", g);
  return { id, ...payload };
}

async function gamesDelete(id) {
  const g = await loadGames();
  g.list = g.list.filter((r) => r.id !== id);
  await store.set("games", g);
  return { ok: true };
}

// ---------- Routes ----------
const needBoard = (fen) => board(fen || START_FEN) || bad("FEN invalide");

const ROUTES = [
  ["GET", /^\/api\/info$/, async () => ({ engine: "Stockfish (intégré)", levels: LEVELS.map((l) => l.name) })],
  ["POST", /^\/api\/state$/, async (_, b) => state(needBoard(b.fen))],
  ["POST", /^\/api\/play$/, async (_, b) => {
    const ch = needBoard(b.fen), san = sanOf(ch, b.uci) || bad("Coup illégal");
    playUci(ch, b.uci);
    return { san, uci: b.uci, ...state(ch) };
  }],
  ["POST", /^\/api\/bot_move$/, async (_, b) => {
    const ch = needBoard(b.fen);
    if (ch.isGameOver()) bad("Partie terminée");
    const legal = ch.moves({ verbose: true }).map(uciOf);
    let r = null;
    if (b.book) { const u = await bookMove(ch.fen(), +b.book, legal); if (u) r = { best: u, cp: 0 }; }   // bot « Humain » : livre d'abord
    if (!r) r = await stockfish.botMove(ch.fen(), parseInt(b.level ?? 5, 10), legal);
    const uci = r.best || bad("Pas de coup");
    const san = sanOf(ch, uci); playUci(ch, uci);
    return { san, uci, ...state(ch) };
  }],
  ["POST", /^\/api\/premoves$/, async (_, b) => premoves(needBoard(b.fen).fen(), b.color === "white" ? "white" : "black")],
  ["POST", /^\/api\/blind\/legal$/, async (_, b) => {
    const ch = needBoard(b.fen);
    return { moves: ch.moves({ verbose: true }).map((m) => ({ uci: uciOf(m), san: m.san, piece: m.piece.toUpperCase(),
             castle: m.flags.includes("k") || m.flags.includes("q") })), check: ch.inCheck() };
  }],
  ["POST", /^\/api\/hint$/, async (_, b) => {
    const ch = needBoard(b.fen);
    if (ch.isGameOver()) bad("Partie terminée");
    const r = await stockfish.analyse(ch.fen(), 700);
    if (!r.best) bad("Pas d'indice disponible");
    return { uci: r.best, san: sanOf(ch, r.best), weak: false };
  }],
  ["POST", /^\/api\/eval$/, async (_, b) => {   // évaluation + meilleur coup d'une position (exploration des problèmes)
    const ch = needBoard(b.fen);
    if (ch.isCheckmate()) return { cp: ch.turn() === "w" ? -10000 : 10000, best: null, san: null, over: "mat" };
    if (ch.isGameOver()) return { cp: 0, best: null, san: null, over: "nulle" };
    const r = await stockfish.analyse(ch.fen(), parseInt(b.ms ?? 350, 10));
    const cp = Math.max(-10000, Math.min(10000, ch.turn() === "w" ? r.cp : -r.cp));
    return { cp, best: r.best, san: r.best ? sanOf(ch, r.best) : null };
  }],
  ["GET", /^\/api\/puzzle\/next$/, (q) => puzzleNext(q)],
  ["POST", /^\/api\/puzzle\/move$/, (_, b) => puzzleMove(b)],
  ["POST", /^\/api\/puzzle\/hint$/, async (_, b) => ({ uci: (await puzzleRow(b.id)).moves.split(" ")[parseInt(b.ply, 10)] })],
  ["POST", /^\/api\/puzzle\/finish$/, (_, b) => puzzleFinish(b)],
  ["GET", /^\/api\/stats$/, () => stats()],
  ["POST", /^\/api\/games\/save$/, (_, b) => gamesSave(b)],
  ["POST", /^\/api\/games\/import$/, (_, b) => gamesImport(b)],
  ["GET", /^\/api\/games$/, () => gamesList()],
  ["GET", /^\/api\/games\/(\d+)$/, (_, __, m) => gamesGet(+m[1])],
  ["POST", /^\/api\/games\/(\d+)\/analyze$/, (_, __, m) => gamesAnalyze(+m[1])],
  ["POST", /^\/api\/games\/(\d+)\/delete$/, (_, __, m) => gamesDelete(+m[1])],
];

export async function call(path, body) {
  const [p, qs] = path.split("?"), method = body === undefined ? "GET" : "POST";
  for (const [meth, re, fn] of ROUTES) {
    const m = re.exec(p);
    if (meth === method && m) return fn(new URLSearchParams(qs || ""), body || {}, m);
  }
  throw new Error("Route inconnue : " + path);
}

store.persist();
stockfish.start().catch(() => {});   // chauffe le moteur en arrière-plan
