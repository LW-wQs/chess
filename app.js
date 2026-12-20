"use strict";
const FILES = "abcdefgh";
const START_FEN = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
const $ = (s) => document.querySelector(s);
const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const msg = (text, cls = "") => {
  const m = $("#msg"); m.textContent = text; m.className = "msg " + cls;
  const cb = $("#coach-bubble");
  if (cb && text && tab === "puzzle") {
    restart(cb, "bump");
    $("#coach-text").textContent = text;
    if (cls === "good") $("#coach-title").innerHTML = '<span class="ic2 good">✓</span>Correct';
    if (cls === "bad") $("#coach-title").innerHTML = '<span class="ic2 bad">✕</span>Incorrect';
  }
};

/* ---------- Réglages (sauvegardés dans le navigateur) ---------- */
const DEFAULTS = { legal: true, coords: true, lastMove: true, autoQueen: false, bestArrows: false, theme: "green" };
const THEMES = { green: ["#eeeed2", "#769656"], brown: ["#f0d9b5", "#b58863"], blue: ["#dee3e6", "#8ca2ad"] };
let settings = { ...DEFAULTS };
try { settings = { ...DEFAULTS, ...JSON.parse(localStorage.getItem("settings") || "{}") }; } catch (_) {}
function applyTheme() {
  const [l, d] = THEMES[settings.theme] || THEMES.green, st = document.documentElement.style;
  st.setProperty("--light", l); st.setProperty("--dark", d);
}
applyTheme();

const BADGE = {
  win: '<svg viewBox="0 0 20 20"><circle cx="10" cy="10" r="10" fill="#6aa84f"/><path d="M4.5 14.5l-1-7 3.5 3 3-5 3 5 3.5-3-1 7z" fill="#fff"/></svg>',
  lose: '<svg viewBox="0 0 20 20"><circle cx="10" cy="10" r="10" fill="#d93025"/><path d="M6.5 6.5l7 7M13.5 6.5l-7 7" stroke="#fff" stroke-width="2.2" stroke-linecap="round"/></svg>',
  ok: '<svg viewBox="0 0 20 20"><circle cx="10" cy="10" r="10" fill="#6aa84f"/><path d="M5.5 10.5l3 3 6-6.5" fill="none" stroke="#fff" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  draw: '<svg viewBox="0 0 20 20"><circle cx="10" cy="10" r="10" fill="#8a8680"/><path d="M5.5 7.8h9M5.5 12.2h9" stroke="#fff" stroke-width="2.2" stroke-linecap="round"/></svg>',
};

async function api(path, body) {   // plus de serveur : tout est calculé dans l'appareil (js/backend.js)
  const backend = await window.backendReady;
  return backend.call(path, body);
}

function parseFen(fen) {
  const map = {};
  fen.split(" ")[0].split("/").forEach((row, i) => {
    let f = 0;
    for (const ch of row) {
      if (/\d/.test(ch)) f += +ch;
      else { map[FILES[f] + (8 - i)] = ch; f++; }
    }
  });
  return map;
}

const pieceSvg = (p, cls = "pc") =>
  `<svg class="${cls}" viewBox="0 0 45 45"><use href="#${p === p.toUpperCase() ? "w" : "b"}${p.toUpperCase()}"/></svg>`;

/* ---------- Plateau (clic + glisser-déposer) ---------- */
const APP_VERSION = 31;
window.APP_VERSION = APP_VERSION;
const REDUCED = matchMedia("(prefers-reduced-motion: reduce)").matches;
const ANIM_MS = 190;
function restart(el, cls) { if (!el) return; el.classList.remove(cls); void el.offsetWidth; el.classList.add(cls); }

class Board {
  constructor(root, onMove) {
    this.root = root; this.onMove = onMove;
    this.data = null; this.sel = null; this.last = null; this.promo = null; this.arrow = null;
    this.interactive = false; this.orientation = "white"; this.pieces = {}; this.suppress = false; this.badges = {};
    this.pre = null; this.preMode = false; this.preDests = {}; this.userColor = "white"; this.onPremove = null; this.onPremoveCancel = null;
    root.addEventListener("pointerdown", (e) => this.down(e));
    root.addEventListener("contextmenu", (e) => {  // clic droit : annule le pré-coup
      if (!this.preMode && !this.pre) return;
      e.preventDefault(); this.sel = null;
      if (this.pre && this.onPremoveCancel) this.onPremoveCancel(); else this.render();
    });
    root.addEventListener("click", (e) => {
      if (this.suppress) { this.suppress = false; return; }
      const el = e.target.closest(".sq"); if (el) this.click(el.dataset.sq);
    });
  }
  set(data, opts = {}) {
    this.data = data; this.last = opts.last || null; this.sel = null; this.promo = null;
    this.hintSq = opts.hintSq || null; this.arrow = opts.arrow || null; this.interactive = !!opts.interactive; this.badges = opts.badges || {}; this.tint = opts.tint || null;
    this.pre = opts.premove || null; this.preMode = !!opts.preMode; this.preDests = opts.preDests || {}; this.userColor = opts.userColor || "white";
    if (opts.orientation) this.orientation = opts.orientation;
    this.render();
  }
  select(sq) { this.sel = sq; this.render(); }
  mine(p) {
    const white = this.preMode ? this.userColor === "white" : this.data.turn === "white";
    return !!p && (p === p.toUpperCase()) === white;
  }
  legalFrom(sq) {  // cases d'arrivée possibles (coups légaux, ou pré-coups)
    if (this.preMode) return this.preDests[sq] || [];
    return this.data.legal.filter((u) => u.startsWith(sq)).map((u) => u.slice(2, 4));
  }
  movable(sq) { return this.mine(this.pieces[sq]) && this.legalFrom(sq).length > 0; }

  build() {   // crée les 64 cases une seule fois (et si l'orientation / les coordonnées changent)
    const white = this.orientation === "white";
    this.root.innerHTML = ""; this.cells = {};
    for (let r = 0; r < 8; r++) for (let c = 0; c < 8; c++) {
      const file = white ? c : 7 - c, rank = white ? 7 - r : r, sq = FILES[file] + (rank + 1);
      const el = document.createElement("div");
      el.dataset.sq = sq; el._base = "sq " + ((file + rank) % 2 === 0 ? "dark" : "light"); el.className = el._base; el._cls = el._base;
      if (settings.coords && c === 0) el.insertAdjacentHTML("beforeend", `<span class="coord r">${rank + 1}</span>`);
      if (settings.coords && r === 7) el.insertAdjacentHTML("beforeend", `<span class="coord f">${FILES[file]}</span>`);
      this.cells[sq] = el; this.root.appendChild(el);
    }
    this.built = this.orientation + "|" + settings.coords;
  }
  render() {
    const d = this.data; if (!d) return;
    const rebuilt = this.built !== this.orientation + "|" + settings.coords;
    if (rebuilt) this.build();
    const prev = this.pieces || {};
    const pieces = this.pieces = parseFen(d.fen);
    const slides = rebuilt || REDUCED || performance.now() < (this.skipUntil || 0) ? {} : this.diffMoves(prev, pieces);
    const dests = this.sel && settings.legal ? this.legalFrom(this.sel) : [];
    let kingSq = null;
    if (d.check) for (const [sq, p] of Object.entries(pieces))
      if (p.toLowerCase() === "k" && (p === p.toUpperCase()) === (d.turn === "white")) kingSq = sq;
    this.root.querySelectorAll(".arrow, .promo").forEach((n) => n.remove());
    for (const sq in this.cells) {
      const el = this.cells[sq], p = pieces[sq] || "";
      let cls = el._base;
      if (settings.lastMove && this.last && (this.last.slice(0, 2) === sq || this.last.slice(2, 4) === sq)) cls += " last";
      if (this.sel === sq) cls += " sel";
      if (this.hintSq === sq) cls += " hintsq";
      const tn = this.tint && this.tint.sqs.includes(sq) ? this.tint.color : "";
      if (tn) cls += " tint";
      if (el._tn !== tn) { el.style.setProperty("--tint", tn || "transparent"); el._tn = tn; }
      if (this.pre && (this.pre.from === sq || this.pre.to === sq)) cls += " premove";
      if (sq === kingSq) cls += " check";
      if (dests.includes(sq)) cls += " dest" + (p ? " cap" : "") + (this.preMode ? " pre" : "");
      if (el._cls !== cls) { el.className = cls; el._cls = cls; }
      if (el._p !== p) {   // on ne touche à la pièce que si elle a changé
        const old = el.querySelector(".piece");
        if (old && slides[sq] && el._p) {   // pièce capturée : elle s'efface sous la pièce qui arrive
          old.classList.remove("piece"); old.classList.add("dying");
          old.animate([{ opacity: 1, transform: "scale(1)" }, { opacity: 0, transform: "scale(.55)" }], { duration: ANIM_MS, easing: "ease-in" }).onfinish = () => old.remove();
        } else if (old) old.remove();
        if (p) {
          el.insertAdjacentHTML("afterbegin", pieceSvg(p, "pc piece"));
          if (slides[sq]) this.slide(el.firstElementChild, slides[sq], sq);
        }
        el._p = p;
      }
      const bd = this.badges[sq] || "";
      if (el._b !== bd) {
        const ob = el.querySelector(".badge"); if (ob) ob.remove();
        if (bd) el.insertAdjacentHTML("beforeend", `<span class="badge">${BADGE[bd]}</span>`);
        el._b = bd;
      }
    }
    if (this.promo) this.showPromo();
    if (this.arrow) this.drawArrow();
  }
  xy(sq) {   // colonne / ligne affichées de la case
    const white = this.orientation === "white", f = FILES.indexOf(sq[0]), r = +sq[1] - 1;
    return [white ? f : 7 - f, white ? 7 - r : r];
  }
  diffMoves(prev, next) {   // { case d'arrivée: case de départ } pour animer le dernier coup (roque compris)
    const to = [];
    for (const sq in next) if (next[sq] !== prev[sq]) to.push(sq);
    if (!to.length || to.length > 2) return {};
    const out = {}, lf = this.last && this.last.slice(0, 2), lt = this.last && this.last.slice(2, 4);
    for (const t of to) {
      if (t === lt && prev[lf] && next[lf] !== prev[lf]) { out[t] = lf; continue; }   // coup normal ou promotion
      let best = null, bd = 9;
      for (const s in prev) {
        if (prev[s] !== next[t] || next[s] === prev[s]) continue;
        const [a, b] = this.xy(s), [c, d] = this.xy(t), dist = Math.max(Math.abs(a - c), Math.abs(b - d));
        if (dist < bd) { bd = dist; best = s; }
      }
      if (best) out[t] = best;
    }
    return out;
  }
  slide(pc, from, to) {
    const [a, b] = this.xy(from), [c, d] = this.xy(to);
    pc.style.zIndex = 5;
    pc.animate([{ transform: `translate(${(a - c) * 100}%,${(b - d) * 100}%)` }, { transform: "none" }],
      { duration: ANIM_MS, easing: "cubic-bezier(.25,.8,.3,1)" }).onfinish = () => { pc.style.zIndex = ""; };
  }
  click(sq) {
    if (this.downSel === sq) { this.downSel = null; return; }   // la pièce vient d'être sélectionnée au toucher
    if (!this.interactive || !this.data) return;
    if (this.sel && this.sel !== sq && this.legalFrom(this.sel).includes(sq)) return this.tryMove(this.sel, sq);
    const wasSel = this.sel;
    this.sel = this.mine(this.pieces[sq]) && this.sel !== sq ? sq : null;   // même une pièce bloquée peut être sélectionnée
    if (this.preMode && this.pre && !this.sel && !wasSel && this.onPremoveCancel) return this.onPremoveCancel();
    this.render();
  }
  tryMove(from, to) {
    if (this.preMode) {
      if (!this.legalFrom(from).includes(to)) { this.sel = from; return this.render(); }
      this.sel = null;
      if (this.onPremove) this.onPremove(from, to);
      return;
    }
    const c = this.data.legal.filter((u) => u.startsWith(from + to));
    if (c.length > 1) {
      if (settings.autoQueen) return this.onMove(c.find((u) => u.endsWith("q")));
      this.sel = from; this.promo = from + to; return this.render();
    }
    if (c.length === 1) return this.onMove(c[0]);
    this.sel = from; this.render();
  }
  down(e) {
    this.downSel = null;
    if (!this.interactive || e.button > 0) return;
    const el = e.target.closest(".sq"); if (!el) return;
    const sq = el.dataset.sq;
    if (!this.mine(this.pieces[sq])) return;
    if (this.sel && this.sel !== sq && this.legalFrom(this.sel).includes(sq)) return;   // case d'arrivée : géré par le clic
    try { el.releasePointerCapture(e.pointerId); } catch (_) {}
    const p = this.pieces[sq], sx = e.clientX, sy = e.clientY;
    if (this.sel !== sq) { this.sel = sq; this.downSel = sq; this.render(); }   // réaction immédiate au toucher
    if (!this.legalFrom(sq).length) return;   // pièce bloquée : sélection seulement, pas de glisser
    let ghost = null, size = this.root.clientWidth / 8;
    const place = (x, y) => { ghost.style.transform = `translate3d(${x}px,${y}px,0) translate(-50%,-50%) scale(1.12)`; };
    const move = (ev) => {
      if (!ghost) {
        if (Math.hypot(ev.clientX - sx, ev.clientY - sy) < 5) return;
        const o = el.querySelector(".piece"); if (o) o.classList.add("ghosted");
        ghost = document.createElement("div");
        ghost.className = "ghost";
        ghost.style.width = ghost.style.height = size + "px";
        ghost.innerHTML = pieceSvg(p);
        document.body.appendChild(ghost);
      }
      place(ev.clientX, ev.clientY);
    };
    const up = (ev) => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
      setTimeout(() => { this.downSel = null; }, 300);
      if (!ghost) return;  // simple toucher : géré par l'évènement click
      ghost.remove(); this.downSel = null;
      const o = el.querySelector(".piece"); if (o) o.classList.remove("ghosted");
      this.suppress = true; setTimeout(() => { this.suppress = false; }, 0);
      this.skipUntil = performance.now() + 250;   // pièce déjà posée au doigt : pas de glissement
      const t = document.elementFromPoint(ev.clientX, ev.clientY);
      const target = t && t.closest(".sq");
      if (ev.type !== "pointercancel" && target && target.dataset.sq !== sq) this.tryMove(sq, target.dataset.sq);
      else { this.sel = sq; this.render(); }
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
  }
  showPromo() {
    const box = document.createElement("div");
    box.className = "promo";
    const whiteMoves = this.data.turn === "white";
    for (const k of ["q", "r", "b", "n"]) {
      const b = document.createElement("button");
      b.innerHTML = pieceSvg(whiteMoves ? k.toUpperCase() : k);
      b.onclick = (e) => { e.stopPropagation(); const u = this.promo + k; this.promo = null; this.onMove(u); };
      box.appendChild(b);
    }
    this.root.appendChild(box);
  }
  drawArrow() {
    const white = this.orientation === "white";
    const pt = (sq) => {
      const f = FILES.indexOf(sq[0]), r = +sq[1] - 1;
      return [(white ? f : 7 - f) + 0.5, (white ? 7 - r : r) + 0.5];
    };
    const [x1, y1] = pt(this.arrow.slice(0, 2)), [x2, y2] = pt(this.arrow.slice(2, 4));
    const dx = x2 - x1, dy = y2 - y1, knight = Math.min(Math.abs(dx), Math.abs(dy)) > .4 && Math.abs(Math.abs(dx) - Math.abs(dy)) > .4 && Math.max(Math.abs(dx), Math.abs(dy)) < 2.6;
    // flèche fine à pointe triangulaire (forme pleine, une seule opacité : pas de zone plus foncée au croisement) ; cavalier : flèche en L
    const W = .13, HL = .34, HW = .24, GAP0 = .2, GAP1 = .1;
    const pts = knight ? [[x1, y1], Math.abs(dy) > Math.abs(dx) ? [x1, y2] : [x2, y1], [x2, y2]] : [[x1, y1], [x2, y2]];
    const unit = (a, b) => { const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; return [(b[0] - a[0]) / l, (b[1] - a[1]) / l]; };
    const u0 = unit(pts[0], pts[1]), n = pts.length, uN = unit(pts[n - 2], pts[n - 1]);
    const start = [pts[0][0] + u0[0] * GAP0, pts[0][1] + u0[1] * GAP0];
    const tip = [pts[n - 1][0] - uN[0] * GAP1, pts[n - 1][1] - uN[1] * GAP1];
    const base = [tip[0] - uN[0] * HL, tip[1] - uN[1] * HL];
    const path = [start, ...pts.slice(1, n - 1), base].map((p, k) => (k ? "L" : "M") + p[0].toFixed(3) + "," + p[1].toFixed(3)).join(" ");
    const nx = -uN[1], ny = uN[0];
    const head = [tip, [base[0] + nx * HW, base[1] + ny * HW], [base[0] - nx * HW, base[1] - ny * HW]].map((p) => p[0].toFixed(3) + "," + p[1].toFixed(3)).join(" ");
    this.root.insertAdjacentHTML("beforeend",
      `<svg class="arrow" viewBox="0 0 8 8"><g opacity=".82" fill="#2f9e5b" stroke="none">` +
      `<path d="${path}" fill="none" stroke="#2f9e5b" stroke-width="${W}" stroke-linejoin="round" stroke-linecap="butt"/>` +
      `<polygon points="${head}"/></g></svg>`);
  }
}

/* ---------- Barres joueurs (pièces capturées, avantage) ---------- */
const VAL = { p: 1, n: 3, b: 3, r: 5, q: 9 }, START = { p: 8, n: 2, b: 2, r: 2, q: 1 };
function material(fen) {
  const cnt = {};
  for (const ch of fen.split(" ")[0]) if (/[pnbrqPNBRQ]/.test(ch)) cnt[ch] = (cnt[ch] || 0) + 1;
  const byWhite = [], byBlack = []; let diff = 0;
  for (const t of "qrbnp") {
    const w = cnt[t.toUpperCase()] || 0, b = cnt[t] || 0;
    diff += (w - b) * VAL[t];
    for (let i = 0; i < Math.max(0, START[t] - b); i++) byWhite.push(t);
    for (let i = 0; i < Math.max(0, START[t] - w); i++) byBlack.push(t.toUpperCase());
  }
  return { byWhite, byBlack, diff };
}
function setBar(el, color, info, fen) {
  const [name, sub, avatar] = info;
  const m = fen ? material(fen) : { byWhite: [], byBlack: [], diff: 0 };
  const caps = color === "white" ? m.byWhite : m.byBlack;
  const adv = color === "white" ? m.diff : -m.diff;
  el.innerHTML = `<div class="avatar${avatar ? " face" : ""}">${avatar || pieceSvg(color === "white" ? "K" : "k")}</div>
    <div><div class="pname">${esc(name)} <span class="psub">${esc(sub || "")}</span></div>
    <div class="pcap">${caps.length ? `<span class="capwrap">${caps.map((p) => pieceSvg(p)).join("")}</span>` : ""}${adv > 0 ? `<span class="pdiff">+${adv}</span>` : ""}</div></div>`;
}
function setBars(orientation, names, fen) {  // names = { white: [nom, sous-titre], black: [...] }
  const top = orientation === "white" ? "black" : "white";
  setBar($("#bar-top"), top, names[top], fen);
  setBar($("#bar-bot"), orientation, names[orientation], fen);
}

/* ---------- Liste de coups ---------- */
// Classification des coups, comme sur chess.com : [nom, suffixe, « X est … », couleur, pictogramme]
const THUMB = "M2 21h4V10H2v11zM22 11c0-1.1-.9-2-2-2h-5.3l.8-3.8v-.3c0-.4-.2-.8-.4-1L14 3 8 9v10c0 1.1.9 2 2 2h8c.8 0 1.4-.5 1.8-1.2l2.9-6.6c.2-.3.3-.6.3-1V11z";
const glyph = (t, size = 11) => `<text x="10" y="${size === 11 ? 14.2 : 13.6}" text-anchor="middle" font-family="-apple-system,Helvetica,Arial,sans-serif" font-weight="900" font-size="${size}" fill="#fff">${t}</text>`;
const CIRC = (col, inner) => `<svg viewBox="0 0 20 20"><circle cx="10" cy="10" r="10" fill="${col}"/>${inner}</svg>`;
const CLSDEF = {
  brilliant: ["Brillant", "!!", "brillant", "#26c2a3", glyph("!!", 11)],
  great: ["Génial", "!", "génial", "#749bbf", glyph("!", 13)],
  best: ["Meilleur coup", "", "le meilleur coup", "#81b64c", '<path d="M10 3.6l1.9 4 4.4.5-3.3 3 .9 4.3L10 13.1l-3.9 2.3.9-4.3-3.3-3 4.4-.5z" fill="#fff"/>'],
  excellent: ["Excellent", "", "un excellent coup", "#96bc4b", `<g transform="translate(3.6 3.4) scale(.55)"><path d="${THUMB}" fill="#fff"/></g>`],
  good: ["Bon coup", "", "un bon coup", "#759b5f", '<path d="M5.4 10.4l3 3 6-6.4" fill="none" stroke="#fff" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>'],
  book: ["Coup du livre", "", "un coup du livre", "#a88865", '<path d="M10 6.2c-1.3-.9-3-1.2-4.8-1v8.4c1.8-.2 3.5.1 4.8 1 1.3-.9 3-1.2 4.8-1V5.2c-1.8-.2-3.5.1-4.8 1zM10 6.2v8.4" fill="none" stroke="#fff" stroke-width="1.5" stroke-linejoin="round"/>'],
  inaccuracy: ["Coup douteux", "?!", "un coup douteux", "#f7c631", glyph("?!", 10.5)],
  mistake: ["Erreur", "?", "une erreur", "#ffa459", glyph("?", 13)],
  miss: ["Gain manqué", "", "un gain manqué", "#ff7769", '<path d="M6.3 6.3l7.4 7.4M13.7 6.3l-7.4 7.4" stroke="#fff" stroke-width="2.6" stroke-linecap="round"/>'],
  blunder: ["Gaffe", "??", "une gaffe", "#ca3431", glyph("??", 11)],
};
const CLS = Object.fromEntries(Object.entries(CLSDEF).map(([k, v]) => [k, [v[0], v[1], v[2], v[3]]]));
const clsIcon = (k) => CIRC(CLSDEF[k][3], CLSDEF[k][4]);
for (const k in CLSDEF) BADGE[k] = clsIcon(k);
const ICONED = new Set(["brilliant", "great", "inaccuracy", "mistake", "miss", "blunder", "book"]);
function renderMoveList(el, items, cur) {
  if (!items.length) { el.innerHTML = '<div class="empty">Les coups apparaîtront ici.</div>'; return; }
  const cell = (i) => {
    const m = items[i];
    return `<span class="mv ${m.cls || ""}${i + 1 === cur ? " cur" : ""}" data-ply="${i + 1}">${m.cls && ICONED.has(m.cls) ? `<i class="ci">${BADGE[m.cls]}</i>` : ""}${esc(m.san)}</span>`;
  };
  let html = "";
  for (let i = 0; i < items.length; i += 2)
    html += `<div class="mrow"><span class="mn">${i / 2 + 1}</span>${cell(i)}${items[i + 1] ? cell(i + 1) : "<span></span>"}</div>`;
  el.innerHTML = html;
  const c = el.querySelector(".cur");
  if (c) el.scrollTop = c.offsetTop - el.clientHeight / 2;
  else el.scrollTop = el.scrollHeight;
}

/* ---------- Onglets ---------- */
let tab = "play";
document.querySelectorAll("#nav button").forEach((b) => b.onclick = () => showTab(b.dataset.tab));
function layout() {
  const review = tab === "analysis" && analysis.reviewing;
  $("#main").classList.toggle("wide", tab === "stats" || (tab === "analysis" && !review) || (tab === "blind" && !blind.showBoard));
  $("#evalbar").hidden = !review;
  $("#main").classList.toggle("setup", tab === "play" && !game.inGame);
  const inG = tab === "play" && game.inGame;
  document.body.classList.toggle("ingame", inG);
  document.body.classList.toggle("inpuzzle", tab === "puzzle");
  document.body.classList.toggle("fixedtab", (tab === "play" && inG) || tab === "puzzle");   // téléphone : écran qui ne défile pas
  document.body.classList.toggle("inreview", review);
  if (!review) { document.body.classList.remove("sumopen"); $("#an-sumbg").hidden = true; }
  $("#mh-title").textContent = inG ? `Contre ${game.bot.name}` : review ? "Analyse" : "Problèmes";
  $("#mstrip").hidden = !inG;   // téléphone : choix du bot avant l'échiquier
  const mode = inG ? "game" : tab === "puzzle" ? "puzzle" : review ? "review" : "menu", key = mode + "|" + tab;
  if (layout.key && layout.key !== key && !REDUCED) {   // transition d'écran
    const back = mode === "menu" && layout.mode !== "menu", fwd = mode !== "menu" && layout.mode === "menu";
    const m = $("#main"); m.dataset.dir = back ? "back" : fwd ? "fwd" : "fade"; restart(m, "enter");
  }
  layout.key = key; layout.mode = mode;
}
function showTab(t) {
  tab = t; window.scrollTo(0, 0);
  document.querySelectorAll("#nav button").forEach((b) => b.classList.toggle("active", b.dataset.tab === t));
  for (const id of ["play", "puzzle", "blind", "analysis", "stats"]) $("#tab-" + id).hidden = id !== t;
  layout();
  msg("");
  if (t !== "play") $("#endmodal").hidden = true;
  if (t === "play") game.resume();
  if (t === "puzzle") puzzle.resume();
  if (t === "blind") blind.resume();
  if (t === "analysis") analysis.resume();
  if (t === "stats") loadStats();
}

/* ---------- Partie contre le bot ---------- */
/* ---------- Adversaires et avatars (dessins originaux) ---------- */
const BOTS = [
  { name: "Lila", elo: "400", tag: "Euh… les cavaliers, ça saute, c'est ça ? On essaie !",
    av: { bg: "#e4d4f8", skin: "#f6d3b5", hair: "#6a4c93", style: "bob", shirt: "#8ecae6", mood: "smile", eye: "#5a7fb0" } },
  { name: "Pierrot", elo: "800", tag: "Salut ! Je viens d'apprendre à jouer, sois indulgent avec moi.",
    av: { bg: "#ffd166", skin: "#f2c9a0", hair: "#c0392b", style: "cap", shirt: "#e4572e", mood: "smile" } },
  { name: "Théo", elo: "1000", tag: "J'aime bien les échecs, mais les clouages me font encore peur.",
    av: { bg: "#caf0f8", skin: "#c68a5c", hair: "#0077b6", style: "cap", shirt: "#ffb703", mood: "smirk" } },
  { name: "Élise", elo: "1200", tag: "Mon grand-père m'a appris à jouer… et il trichait un peu.",
    av: { bg: "#fde2e4", skin: "#e8b896", hair: "#b5461b", style: "short", shirt: "#5f8f7c", mood: "smile", eye: "#4a7c59" } },
  { name: "Camille", elo: "1350", tag: "Je joue vite et sans trop réfléchir… on y va ?",
    av: { bg: "#cdeac0", skin: "#f6d3b5", hair: "#3b2a20", style: "long", shirt: "#3a86ff", eye: "#4a7c59" } },
  { name: "Hugo", elo: "1500", tag: "Je connais quelques pièges d'ouverture. Attention !",
    av: { bg: "#bde0fe", skin: "#e0ac82", hair: "#2b2118", style: "short", shirt: "#2a9d8f", glasses: "#23394a", mood: "smirk" } },
  { name: "Inès", elo: "1700", tag: "J'adore attaquer le roi adverse. Prépare-toi !",
    av: { bg: "#ffc8dd", skin: "#c68a5c", hair: "#1a1210", style: "curly", shirt: "#e9a23b", mood: "smirk", scarf: "#c1121f" } },
  { name: "Marc", elo: "1900", tag: "Je prends mon temps : la patience gagne les parties.",
    av: { bg: "#ffe5b4", skin: "#f0c7a0", hair: "#8d8d8d", style: "short", shirt: "#6d597a", beard: "#9a9a9a", mood: "calm" } },
  { name: "Sofia", elo: "2200", tag: "Les finales sont mon terrain de jeu préféré.",
    av: { bg: "#d8f3dc", skin: "#f6d3b5", hair: "#7b3f1d", style: "bob", shirt: "#e76f51", glasses: "#b5446e" } },
  { name: "Victor", elo: "2400", tag: "Une partie sérieuse ? Je suis ton homme.",
    av: { bg: "#e0e7ff", skin: "#e0ac82", hair: "#2b2118", style: "short", shirt: "#1d3557", glasses: "#222", beard: "#3a2d22", mood: "calm" } },
  { name: "Maître Yann", elo: "2600", tag: "J'ai vu bien des parties… montre-moi ce que tu vaux.",
    av: { bg: "#f4d6cc", skin: "#d9a37a", style: "bald", shirt: "#264653", beard: "#f2f2f2", glasses: "#c9a227", mood: "calm" } },
  { name: "Stockfish", elo: "3000+", tag: "Bip boup. Je ne fais jamais d'erreur. Bonne chance !", av: { robot: true } },
  // Bot « Humain » : toujours en DERNIER (les niveaux du moteur suivent l'ordre des autres bots). Son Elo se règle au curseur.
  { name: "Humain", elo: "1200", human: true, tag: "Je joue comme les vrais joueurs de ton niveau. Règle mon Elo avec le curseur !",
    av: { bg: "#e3e6ff", skin: "#ecc3a0", hair: "#4a3b32", style: "short", shirt: "#6c63d9", mood: "smile", eye: "#5b6fb5" } },
];
const HUMAN = BOTS.length - 1, HUMAN_MIN = 600, HUMAN_MAX = 2200;
const humanElo = () => { try { const v = parseInt(localStorage.getItem("humanelo"), 10); if (v >= HUMAN_MIN && v <= HUMAN_MAX) return v; } catch (_) {} return 1200; };
const setHumanElo = (v) => { v = Math.max(HUMAN_MIN, Math.min(HUMAN_MAX, Math.round(v / 100) * 100)); BOTS[HUMAN].elo = String(v); try { localStorage.setItem("humanelo", String(v)); } catch (_) {} };
setHumanElo(humanElo());
// Arguments envoyés au moteur : pour « Humain », livre d'ouvertures (Elo Lichess ≈ Elo + 150) puis moteur au niveau le plus proche.
function botArgs(i) {
  if (i !== HUMAN) return { level: i };
  const elo = +BOTS[HUMAN].elo; let best = 0, gap = 1e9;
  BOTS.forEach((b, j) => { if (b.human) return; const g = Math.abs(parseInt(b.elo, 10) - elo); if (g < gap) { gap = g; best = j; } });
  return { level: best, book: elo + 150 };
}
const USER_AV = { bg: "#d9d7cf", skin: "#e8b98f", hair: "#5a3825", style: "short", shirt: "#81b64c" };
const COACH_AV = { bg: "#ffe0b2", skin: "#e8b98f", hair: "#d9d7cf", style: "short", shirt: "#81b64c", beard: "#d9d7cf", glasses: true };

function shade(hex, k) {   // éclaircit (k>0) ou assombrit (k<0) une couleur #rrggbb
  const n = parseInt(hex.slice(1), 16), f = (v) => Math.max(0, Math.min(255, Math.round(k > 0 ? v + (255 - v) * k : v * (1 + k))));
  return "#" + [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => f(v).toString(16).padStart(2, "0")).join("");
}
let avUid = 0;
function avatarSvg(a) {
  const u = "av" + (++avUid);
  if (a.robot) return `<svg viewBox="0 0 100 100"><defs><linearGradient id="${u}b" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#e3eaee"/><stop offset="1" stop-color="#b8c4cb"/></linearGradient><linearGradient id="${u}h" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#b0bec5"/><stop offset="1" stop-color="#78909c"/></linearGradient></defs>
    <rect width="100" height="100" fill="url(#${u}b)"/><rect x="48" y="9" width="4" height="14" rx="2" fill="#607d8b"/><circle cx="50" cy="9" r="5" fill="#ef5350"/><circle cx="48.5" cy="7.5" r="1.6" fill="#fff" opacity=".6"/>
    <rect x="14" y="40" width="7" height="18" rx="3.5" fill="#607d8b"/><rect x="79" y="40" width="7" height="18" rx="3.5" fill="#607d8b"/>
    <rect x="20" y="22" width="60" height="52" rx="16" fill="url(#${u}h)"/><rect x="28" y="33" width="44" height="26" rx="10" fill="#22303a"/>
    <rect x="35" y="40" width="9" height="11" rx="4.5" fill="#7fe6f2"/><rect x="56" y="40" width="9" height="11" rx="4.5" fill="#7fe6f2"/>
    <rect x="38" y="65" width="24" height="4" rx="2" fill="#546e7a"/><path d="M30 102c0-14 8-22 20-22s20 8 20 22z" fill="#78909c"/><circle cx="50" cy="90" r="3" fill="#7fe6f2"/></svg>`;
  const h = a.hair || "#333", hl = shade(h, .22), sk = a.skin, sd = shade(sk, -.13), sh = a.shirt;
  let back = "", front = "";
  switch (a.style) {
    case "long": back = `<path d="M24 50c0-24 11-37 26-37s26 13 26 37v26c0 5-6 7-10 3V52H34v27c-4 4-10 2-10-3z" fill="${h}"/>`;
      front = `<path d="M28 44c1-17 10-24 22-24s21 7 22 24c-6-1-13-9-22-9s-16 8-22 9z" fill="${h}"/><path d="M36 26c5-4 12-5 18-3" stroke="${hl}" stroke-width="2.4" stroke-linecap="round" fill="none"/>`; break;
    case "short": front = `<path d="M29 45c-3-20 7-30 21-30s24 10 21 30c-2-8-6-14-14-15-9 2-18 1-22 2-3 3-4 8-6 13z" fill="${h}"/><path d="M38 21c5-3 12-3 17-1" stroke="${hl}" stroke-width="2.4" stroke-linecap="round" fill="none"/>`; break;
    case "curly": front = `<g fill="${h}"><circle cx="34" cy="31" r="10"/><circle cx="50" cy="23" r="12"/><circle cx="66" cy="31" r="10"/><circle cx="28" cy="43" r="7"/><circle cx="72" cy="43" r="7"/><circle cx="41" cy="25" r="8"/><circle cx="60" cy="25" r="8"/></g><g fill="${hl}" opacity=".55"><circle cx="45" cy="20" r="3"/><circle cx="58" cy="22" r="2.4"/></g>`; break;
    case "bob": back = `<path d="M24 54c0-25 10-39 26-39s26 14 26 39v10c0 4-4 5-7 3H31c-3 2-7 1-7-3z" fill="${h}"/>`;
      front = `<path d="M27 44c3-14 11-20 23-20s20 6 23 20c-9-1-15-9-23-9s-14 8-23 9z" fill="${h}"/><path d="M36 27c6-4 14-4 20-1" stroke="${hl}" stroke-width="2.4" stroke-linecap="round" fill="none"/>`; break;
    case "cap": front = `<path d="M27 38c0-16 10-25 23-25s23 9 23 25z" fill="${h}"/><path d="M20 38h60c0 5-5 7-11 7H20z" fill="${shade(h, -.15)}"/><circle cx="50" cy="13.5" r="2.6" fill="${shade(h, -.25)}"/><path d="M36 21c4-3 10-4 15-3" stroke="${shade(h, .3)}" stroke-width="2.2" stroke-linecap="round" fill="none"/>`; break;
    case "bald": front = `<path d="M33 24c4-6 10-8 17-8s13 2 17 8" stroke="${shade(sk, .35)}" stroke-width="3" stroke-linecap="round" fill="none" opacity=".7"/>`; break;
  }
  const mouth = a.mood === "smirk" ? `<path d="M43 59q6 4 14-1" stroke="#7a3b2b" stroke-width="2.2" fill="none" stroke-linecap="round"/>`
    : a.mood === "calm" ? `<path d="M44 59h12" stroke="#7a3b2b" stroke-width="2.2" stroke-linecap="round"/>`
    : `<path d="M42 56q8 8 16 0" stroke="#8a3b2b" stroke-width="2.5" fill="none" stroke-linecap="round"/>`;
  const brow = a.mood === "smirk" ? `<path d="M35 39l11-2M54 37l11 2" stroke="${h}" stroke-width="2.4" stroke-linecap="round"/>`
    : `<path d="M35 38q6-3 11-1M54 37q5-2 11 1" stroke="${h === "#8d8d8d" ? "#777" : h}" stroke-width="2.3" stroke-linecap="round" fill="none"/>`;
  return `<svg viewBox="0 0 100 100"><defs><radialGradient id="${u}g" cx=".5" cy=".3" r=".9"><stop offset="0" stop-color="${shade(a.bg, .35)}"/><stop offset="1" stop-color="${a.bg}"/></radialGradient></defs>
    <rect width="100" height="100" fill="url(#${u}g)"/>${back}
    <path d="M10 102c2-19 16-29 40-29s38 10 40 29z" fill="${sh}"/><path d="M38 73l12 12 12-12" fill="${shade(sh, .22)}"/><path d="M38 73l12 12 12-12" fill="none" stroke="${shade(sh, -.2)}" stroke-width="1.2"/>
    <path d="M42 58h16v17c-3 5-13 5-16 0z" fill="${sd}"/>
    <ellipse cx="31" cy="49" rx="4.2" ry="5.4" fill="${sk}"/><ellipse cx="69" cy="49" rx="4.2" ry="5.4" fill="${sk}"/>
    <path d="M30 14 " fill="none"/><ellipse cx="50" cy="46" rx="19" ry="22.5" fill="${sk}"/>
    <path d="M69 46c0 12-8 22-19 22 11 3 21-6 22-20 0-3-1-5-3-2z" fill="${sd}" opacity=".35"/>
    ${a.beard ? `<path d="M31 50c0 18 8 24 19 24s19-6 19-24c-4 8-10 11-19 11s-15-3-19-11z" fill="${a.beard}"/><path d="M42 59c5 2 11 2 16 0" stroke="${shade(a.beard, -.2)}" stroke-width="1" fill="none"/>` : ""}
    <circle cx="37" cy="54" r="3.8" fill="#ff8a80" opacity=".28"/><circle cx="63" cy="54" r="3.8" fill="#ff8a80" opacity=".28"/>
    <ellipse cx="42" cy="46" rx="4" ry="3.6" fill="#fff"/><ellipse cx="58" cy="46" rx="4" ry="3.6" fill="#fff"/>
    <circle cx="42.5" cy="46.3" r="2.5" fill="${a.eye || "#3a2a20"}"/><circle cx="58.5" cy="46.3" r="2.5" fill="${a.eye || "#3a2a20"}"/>
    <circle cx="43.3" cy="45.4" r=".9" fill="#fff"/><circle cx="59.3" cy="45.4" r=".9" fill="#fff"/>
    ${brow}<path d="M50 48c-1 3-2 5 0 6 1 .4 2 0 3-.5" stroke="${sd}" stroke-width="1.6" fill="none" stroke-linecap="round"/>
    ${a.glasses ? `<g fill="none" stroke="${a.glasses === true ? "#2b2118" : a.glasses}" stroke-width="1.8"><rect x="34" y="40" width="15" height="12" rx="5"/><rect x="51" y="40" width="15" height="12" rx="5"/><path d="M49 45h2"/></g>` : ""}
    ${mouth}${front}
    ${a.scarf ? `<path d="M36 70c8 6 20 6 28 0l3 8c-10 7-24 7-34 0z" fill="${a.scarf}"/>` : ""}</svg>`;
}

/* ---------- Étoiles contre les bots ---------- */
const starsOf = (aids) => (aids === 0 ? 3 : aids < 3 ? 2 : 1);   // 0 avantage = 3 étoiles, 1-2 = 2 étoiles, 3 ou plus = 1 étoile
const starSvg = (on) => `<svg viewBox="0 0 24 24" class="star${on ? " on" : ""}"><path d="M12 2.6l2.9 6.1 6.6.8-4.9 4.6 1.3 6.6L12 17.4l-5.9 3.3 1.3-6.6L2.5 9.5l6.6-.8z"/></svg>`;
const starsHtml = (n) => [1, 2, 3].map((i) => starSvg(i <= n)).join("");
const botStars = () => { try { return JSON.parse(localStorage.getItem("botstars") || "{}"); } catch (_) { return {}; } };

const game = {
  aids: 0, earned: 0, newRecord: false,
  user: "white", level: 5, states: [], sans: [], ucis: [], view: 0, gid: 0,
  saved: true, over: true, busy: false, hint: null, resigned: false,
  endModal: false, savedId: null, savePromise: null,
  inGame: false, botIdx: BOTS.findIndex((b) => b.name === "Hugo"), colorChoice: "white", initial: null, premove: null, preDests: null,
  get bot() { return BOTS[this.level]; },
  loadPrefs() {
    try {
      const p = JSON.parse(localStorage.getItem("play") || "{}");
      { const k = BOTS.findIndex((b) => b.name === p.botName); if (k >= 0) this.botIdx = k; }
      if (["white", "black", "random"].includes(p.color)) this.colorChoice = p.color;
    } catch (_) {}
  },
  savePrefs() { try { localStorage.setItem("play", JSON.stringify({ botName: BOTS[this.botIdx].name, color: this.colorChoice })); } catch (_) {} },
  showPanel() { $("#play-setup").hidden = this.inGame; $("#play-game").hidden = !this.inGame; layout(); window.scrollTo(0, 0); },
  setBubble(t) { $("#opp-bubble").textContent = t; },
  renderPicker() {
    const b = BOTS[this.botIdx];
    $("#bot-big").innerHTML = avatarSvg(b.av);
    $("#bot-bubble").textContent = b.tag;
    const st = botStars();
    $("#bot-name").innerHTML = `<b>${esc(b.name)}</b><span>${esc(b.elo)}</span>` + (b.human ? "" : `<span class="stars">${starsHtml(st[b.name] || 0)}</span>`);
    $("#human-ctl").hidden = !b.human;
    if (b.human) { $("#human-elo").value = b.elo; $("#human-val").textContent = b.elo; }
    $("#bot-grid").innerHTML = BOTS.map((x, i) => x.human
      ? `<button class="botbtn human${i === this.botIdx ? " sel" : ""}" data-bot="${i}" title="${esc(x.name)}"><span class="botav">${avatarSvg(x.av)}</span><span class="hname"><b>${esc(x.name)}</b><small>Joue comme un vrai joueur · Elo réglable</small></span><span class="botelo">${esc(x.elo)}</span></button>`
      : `<button class="botbtn${i === this.botIdx ? " sel" : ""}" data-bot="${i}" title="${esc(x.name)}"><span class="botav">${avatarSvg(x.av)}</span><span class="botelo">${esc(x.elo)}</span><span class="stars sm">${starsHtml(st[x.name] || 0)}</span></button>`).join("");
    document.querySelectorAll("#color-seg button").forEach((btn) => btn.classList.toggle("sel", btn.dataset.c === this.colorChoice));
  },
  async preview() {  // plateau de départ visible pendant le choix de l'adversaire
    if (this.inGame) return;
    if (!this.initial) this.initial = await api("/api/state", { fen: START_FEN });
    const o = this.colorChoice === "black" ? "black" : "white", opp = o === "white" ? "black" : "white", b = BOTS[this.botIdx];
    board.set(this.initial, { orientation: o });
    setBars(o, { [o]: ["Toi", "", avatarSvg(USER_AV)], [opp]: [b.name, `(${b.elo})`, avatarSvg(b.av)] }, START_FEN);
    msg("Choisis ton adversaire, puis clique sur Jouer.");
  },
  async leave() {  // retour au choix de l'adversaire
    await this.save();
    this.gid++; this.inGame = false; this.over = true; this.busy = false; this.endModal = false;
    this.premove = null; this.preDests = null;
    $("#endmodal").hidden = true; this.showPanel(); this.renderPicker(); this.preview();
  },
  get cur() { return this.states[this.states.length - 1]; },
  save(resigned = false) {
    if (this.saved || this.ucis.length < 2) return this.savePromise || Promise.resolve();
    this.saved = true;
    this.savePromise = api("/api/games/save", { ucis: this.ucis, user_color: this.user, level: this.level, resigned, bot: `${this.bot.name} (${this.bot.elo})` })
      .then((r) => { this.savedId = r.id || null; return r; }).catch(() => null);
    return this.savePromise;
  },
  async start() {
    await this.save();  // enregistre la partie précédente si elle était en cours
    const gid = ++this.gid;
    let color = this.colorChoice;
    if (color === "random") color = Math.random() < 0.5 ? "white" : "black";
    this.user = color; this.level = this.botIdx; this.inGame = true; this.showPanel();
    $("#opp-avatar").innerHTML = avatarSvg(this.bot.av); this.setBubble(this.bot.tag);
    $("#opp-name").innerHTML = `${esc(this.bot.name)}<span>(${esc(this.bot.elo)})</span>`;
    this.aids = 0; this.earned = 0; this.newRecord = false;
    this.saved = false; this.over = false; this.busy = false; this.hint = null;
    this.resigned = false; this.endModal = false; this.savedId = null; this.savePromise = null;
    this.premove = null; this.preDests = null;
    this.sans = []; this.ucis = []; this.view = 0;
    this.states = [await api("/api/state", { fen: START_FEN })];
    if (gid !== this.gid) return;
    this.render();
    if (this.cur.turn !== this.user) await this.botTurn();
  },
  resume() { this.showPanel(); if (this.inGame && this.states.length) this.render(); else this.preview(); },
  outcome() {  // null tant que la partie est en cours
    if (!this.over) return null;
    const opp = this.user === "white" ? "black" : "white", s = this.cur;
    let winner = null, sub = "Partie nulle";
    if (this.resigned) { winner = opp; sub = "Par abandon"; }
    else if (s.result === "checkmate") { winner = s.turn === "white" ? "black" : "white"; sub = "Par échec et mat"; }
    else if (s.result === "stalemate") sub = "Par pat";
    const title = winner === this.user ? "Vous avez gagné !" : winner ? "Vous avez perdu" : "Partie nulle";
    return { winner, title, sub, kind: winner === this.user ? "win" : winner ? "lose" : "draw" };
  },
  badges() {
    const o = this.outcome(); if (!o) return {};
    const pcs = parseFen(this.cur.fen), find = (ch) => Object.keys(pcs).find((k) => pcs[k] === ch);
    const wk = find("K"), bk = find("k"), b = {};
    if (!o.winner) { b[wk] = "draw"; b[bk] = "draw"; }
    else { b[o.winner === "white" ? wk : bk] = "win"; b[o.winner === "white" ? bk : wk] = "lose"; }
    return b;
  },
  renderModal(atEnd) {
    const m = $("#endmodal"), o = this.outcome();
    m.hidden = !(o && this.endModal && atEnd && tab === "play");
    if (m.hidden) return;
    m.className = "endmodal " + o.kind;
    m.innerHTML = `<div class="endcard ${o.kind}"><button class="endx" id="end-close" title="Fermer">×</button>
      <div class="endicon">${BADGE[o.kind]}</div><h2>${o.title}</h2><div class="small">${o.sub}</div>
      ${o.kind === "lose" ? `<div class="small cheer">${this.resigned ? "Pas grave, on se refait !" : "Pas de souci : analyse la partie pour voir où ça a basculé."}</div>` : ""}
      ${o.kind === "win" ? `<div class="endstars">${starsHtml(this.earned)}</div><div class="small">${this.earned === 3 ? "Sans aucune aide !" : `${this.aids} aide${this.aids > 1 ? "s" : ""} utilisée${this.aids > 1 ? "s" : ""}`}${this.newRecord ? " · nouveau record contre " + esc(this.bot.name) : ""}</div>` : ""}
      ${this.ucis.length >= 2 ? '<button id="end-analyse" class="btn primary big">Analyser la partie</button>' : ""}
      <button id="end-replay" class="btn big">${o.kind === "lose" ? "Revanche" : "Rejouer"}</button></div>`;
    $("#end-close").onclick = () => { this.endModal = false; this.render(); };
    $("#end-replay").onclick = () => game.start().catch((e) => msg(e.message, "bad"));
    const a = $("#end-analyse");
    if (a) a.onclick = async () => {
      a.disabled = true;
      await this.save();
      if (this.savedId) analysis.openGame(this.savedId); else { a.disabled = false; msg("Partie non sauvegardée.", "bad"); }
    };
  },
  render() {
    if (!this.states.length) return;
    const n = this.states.length, s = this.states[this.view], atEnd = this.view === n - 1;
    const waiting = atEnd && this.inGame && !this.over && s.turn !== this.user && !!this.preDests;
    board.set(s, {
      last: this.view > 0 ? this.ucis[this.view - 1] : null, orientation: this.user,
      interactive: (atEnd && !this.over && !this.busy && s.turn === this.user) || waiting,
      arrow: atEnd ? this.hint : null, badges: atEnd ? this.badges() : {},
      preMode: waiting, preDests: this.preDests, userColor: this.user, premove: atEnd ? this.premove : null,
    });
    const opp = this.user === "white" ? "black" : "white";
    const b = this.bot;
    setBars(this.user, { [this.user]: ["Toi", "", avatarSvg(USER_AV)], [opp]: [b.name, `(${b.elo})`, avatarSvg(b.av)] }, s.fen);
    if (this.inGame) $("#bar-bot").insertAdjacentHTML("beforeend", `<div class="gstars" title="Étoiles possibles : indices et coups repris les réduisent">${starsHtml(this.over ? this.earned : starsOf(this.aids))}</div>`);
    renderMoveList($("#moves"), this.sans.map((san) => ({ san })), this.view);
    this.renderStrip();
    document.body.classList.toggle("gameover", !!this.over);
    if (!atEnd) msg(this.view === 0 ? "Position de départ." : `Position après le coup ${this.view}.`);
    else if (this.over) {
      const o = this.outcome(); msg(`${o.title} ${o.sub.toLowerCase()}.`.replace("  ", " "), o.kind === "win" ? "good" : "");
      this.setBubble(this.resigned ? "Merci pour la partie, à bientôt !" : {
        win: "Bravo, tu m'as battu ! Une revanche ?", lose: "Belle partie ! J'ai gagné cette fois. On remet ça ?",
        draw: "Match nul, c'est honorable. Une revanche ?" }[o.kind]);
    }
    else if (this.premove && s.turn !== this.user)
      msg(`Pré-coup : ${this.premove.from} → ${this.premove.to} (touche ailleurs pour annuler)`);
    else msg(s.turn === this.user ? "À toi de jouer." : "L'ordinateur réfléchit…");
    this.renderModal(atEnd);
  },
  push(r) {
    this.sans.push(r.san); this.ucis.push(r.uci); this.states.push(r);
    this.view = this.states.length - 1; this.hint = null;
    if (r.result) {
      this.over = true; this.premove = null; this.save();
      const o = this.outcome();
      if (o && o.kind === "win") {
        this.earned = starsOf(this.aids);
        const all = botStars(), key = this.bot.human ? `Humain ${this.bot.elo}` : this.bot.name, prev = all[key] || 0;
        this.newRecord = this.earned > prev;
        if (this.newRecord) { all[key] = this.earned; try { localStorage.setItem("botstars", JSON.stringify(all)); } catch (_) {} }
      }
      const gid = this.gid;
      this.render();
      if (o) restart($("#board"), o.kind === "win" ? "solved" : o.kind === "lose" ? "lost" : "drawn");   // l'échiquier réagit tout de suite
      setTimeout(() => { if (gid === this.gid) { this.endModal = true; this.render(); } }, o && o.kind === "lose" ? 1100 : 700);
    }
  },
  async onMove(uci) {
    if (this.busy || this.over || this.view !== this.states.length - 1) return;
    const gid = this.gid; this.busy = true;
    try {
      const r = await api("/api/play", { fen: this.cur.fen, uci });
      if (gid !== this.gid) return;
      this.push(r);
      if (!this.over) await this.botTurn();
    } catch (e) { if (gid === this.gid) msg(e.message, "bad"); }
    if (gid === this.gid) { this.busy = false; this.render(); }
  },
  async loadPre() {  // cases possibles pour un pré-coup pendant que le bot réfléchit
    const gid = this.gid, fen = this.cur.fen;
    this.preDests = null;
    try {
      const d = await api("/api/premoves", { fen, color: this.user });
      if (gid !== this.gid || this.cur.fen !== fen || this.over) return;
      this.preDests = d; this.render();
    } catch (_) {}
  },
  setPremove(from, to) { this.premove = { from, to }; this.render(); },
  clearPremove() { this.premove = null; this.render(); },
  async botTurn() {
    const gid = this.gid; this.busy = true; this.premove = null; this.render();
    this.loadPre();
    await sleep(250);
    const r = await api("/api/bot_move", { fen: this.cur.fen, ...botArgs(this.level) });
    if (gid !== this.gid) return;
    this.push(r); this.busy = false; this.preDests = null;
    // exécute le pré-coup s'il est toujours possible
    let pre = null, cancelled = false;
    if (this.premove && !this.over) {
      const c = this.cur.legal.filter((u) => u.startsWith(this.premove.from + this.premove.to));
      pre = c.find((u) => u.endsWith("q")) || c[0] || null;
      cancelled = !pre;
    }
    this.premove = null; this.render();
    if (pre) {
      const fen = this.cur.fen;
      setTimeout(() => { if (gid === this.gid && !this.over && !this.busy && this.cur.fen === fen) this.onMove(pre); }, 80);
    } else if (cancelled) msg("Pré-coup annulé : il n'est plus possible.");
  },
  fig(san, i) {   // « Cf3 » -> pièce dessinée + « f3 » (comme dans l'appli chess.com)
    const m = /^([KQRBN])(.*)$/.exec(san);
    return m ? pieceSvg(i % 2 === 0 ? m[1] : m[1].toLowerCase(), "fig") + esc(m[2]) : esc(san);
  },
  renderStrip() {
    const el = $("#ms-moves");
    el.innerHTML = this.sans.map((san, i) =>
      (i % 2 === 0 ? `<span class="sn">${i / 2 + 1}.</span>` : "") +
      `<span class="sm${i + 1 === this.view ? " cur" : ""}" data-ply="${i + 1}">${this.fig(san, i)}</span>`).join("")
      || '<span class="sn">Les coups apparaîtront ici</span>';
    const c = el.querySelector(".cur");
    if (c) el.scrollLeft = c.offsetLeft - el.clientWidth / 2 + c.offsetWidth / 2; else el.scrollLeft = el.scrollWidth;
  },
  async undo() {   // reprendre son dernier coup (annule aussi la réponse du bot) ; compte comme une aide
    if (this.over || !this.inGame) return msg("Rien à annuler pour l'instant.");
    if (this.busy && this.cur.turn !== this.user && this.ucis.length >= (this.user === "white" ? 1 : 2)) {
      this.gid++; this.busy = false;   // le bot réfléchit encore : on reprend directement mon coup
      this.ucis.pop(); this.sans.pop(); this.states.pop();
    } else if (!this.busy && this.cur.turn === this.user && this.ucis.length >= 2) {
      this.ucis.splice(-2); this.sans.splice(-2); this.states.splice(-2);
    } else return msg("Rien à annuler pour l'instant.");
    this.aids++;
    this.view = this.states.length - 1; this.hint = null; this.premove = null; this.preDests = null;
    this.render();
    msg(`Coup repris. Étoiles possibles : ${starsOf(this.aids)}.`);
  },
  go(p) {
    if (!this.states.length) return;
    this.view = Math.max(0, Math.min(this.states.length - 1, p)); this.render();
  },
  async getHint() {
    if (this.over || this.busy || this.view !== this.states.length - 1 || this.cur.turn !== this.user)
      return msg("L'indice est disponible quand c'est ton tour.");
    msg("Stockfish réfléchit…");
    const gid = this.gid, fresh = !this.hint;
    const r = await api("/api/hint", { fen: this.cur.fen });
    if (gid !== this.gid) return;
    if (fresh) this.aids++;
    this.hint = r.uci; this.render();
    msg(`Indice : ${r.san}` + (r.weak ? " (moteur de secours, peu fiable)" : "") + ` · étoiles possibles : ${starsOf(this.aids)}`);
  },
  async resign() {
    if (this.over || !this.ucis.length) return msg("Aucune partie en cours à abandonner.");
    if (!confirm("Abandonner la partie ?")) return;
    this.over = true; this.resigned = true; this.endModal = true;
    this.render();
    await this.save(true);
  },
};
$("#new-game").onclick = () => game.start().catch((e) => msg(e.message, "bad"));
$("#new-from-game").onclick = () => game.leave().catch((e) => msg(e.message, "bad"));
$("#human-elo").oninput = (e) => {
  setHumanElo(+e.target.value); game.renderPicker(); game.preview();
};
$("#bot-grid").onclick = (e) => {
  const t = e.target.closest(".botbtn"); if (!t) return;
  game.botIdx = +t.dataset.bot; game.savePrefs(); game.renderPicker(); game.preview();
};
$("#color-seg").onclick = (e) => {
  const t = e.target.closest("button"); if (!t) return;
  game.colorChoice = t.dataset.c; game.savePrefs(); game.renderPicker(); game.preview();
};
$("#copy-pgn").onclick = async () => {
  let out = "";
  game.sans.forEach((m, i) => { out += (i % 2 === 0 ? `${i / 2 + 1}. ` : "") + m + " "; });
  await navigator.clipboard.writeText(out.trim()); msg("PGN copié.", "good");
};
$("#ms-moves").onclick = (e) => { const t = e.target.closest(".sm"); if (t) game.go(+t.dataset.ply); };
$("#ms-prev").onclick = () => game.go(game.view - 1);
$("#ms-next").onclick = () => game.go(game.view + 1);
function backToMenu() {   // flèche en haut à gauche
  if (tab === "analysis" && analysis.reviewing) analysis.back();
  else if (tab === "play" && game.inGame) {
    game.leave().catch((e) => msg(e.message, "bad"));
  } else showTab("play");
}
$("#mh-back").onclick = backToMenu;
$("#mh-gear").onclick = () => openSettings();
$("#mp-hint").onclick = () => $("#hint").click();
$("#mp-skip").onclick = () => $(puzzle.finished ? "#next" : "#skip").click();
$("#mp-opts").onclick = () => { $("#ps-sol").hidden = !puzzle.p || puzzle.finished || puzzle.revealed; $("#psheet").hidden = false; };
$("#ps-sol").onclick = () => { closePSheet(); puzzle.solution(); };
const closePSheet = () => { $("#psheet").hidden = true; };
$("#ps-close").onclick = closePSheet;
$("#psheet").onclick = (e) => { if (e.target.id === "psheet") closePSheet(); };
$("#ps-settings").onclick = () => { closePSheet(); openSettings(); };
$("#ps-home").onclick = () => { closePSheet(); backToMenu(); };
$("#m-resign").onclick = () => $("#resign").click();
$("#m-hint").onclick = () => $("#hint-play").click();
$("#m-undo").onclick = () => game.undo().catch((e) => msg(e.message, "bad"));
$("#m-opts").onclick = () => { $("#msheet").hidden = false; };
const closeSheet = () => { $("#msheet").hidden = true; };
$("#sh-close").onclick = closeSheet;
$("#msheet").onclick = (e) => { if (e.target.id === "msheet") closeSheet(); };
$("#sh-new").onclick = () => { closeSheet(); $("#new-from-game").click(); };
$("#sh-settings").onclick = () => { closeSheet(); $("#open-settings").click(); };
$("#sh-pgn").onclick = () => { closeSheet(); $("#copy-pgn").click(); };
$("#moves").onclick = (e) => { const t = e.target.closest(".mv"); if (t) game.go(+t.dataset.ply); };
$("#g-first").onclick = () => game.go(0);
$("#g-prev").onclick = () => game.go(game.view - 1);
$("#g-next").onclick = () => game.go(game.view + 1);
$("#g-last").onclick = () => game.go(1e9);
$("#hint-play").onclick = () => game.getHint().catch((e) => msg(e.message, "bad"));
$("#resign").onclick = () => game.resign().catch((e) => msg(e.message, "bad"));

/* ---------- Problèmes ---------- */
const puzzle = {
  p: null, ply: 1, mistake: false, reveal: false, wrong: null, hist: [], view: 0, revealed: false, branch: null, evals: new Map(), streak: 0, t0: 0, tmr: null, rating: 0, delta: null, finished: false, busy: false, state: null, lastMove: null,
  names() {
    const o = this.p.orientation, opp = o === "white" ? "black" : "white";
    return { [o]: ["Toi", `Niveau ${this.p.user_rating}`], [opp]: ["Problème", `Difficulté ${this.p.rating}`] };
  },
  draw(d, opts = {}) {
    board.set(d, { orientation: this.p.orientation, ...opts });
    setBars(this.p.orientation, this.names(), d.fen);
  },
  redraw() { this.view = this.hist.length - 1; this.show(); },
  show() {   // affiche la position « view » de l'historique (la dernière est jouable)
    const h = this.hist, w = this.wrong;
    if (!h.length) return;
    if (w && this.view === h.length) {
      this.draw(w.after, { last: w.uci, premove: { from: w.uci.slice(0, 2), to: w.uci.slice(2, 4) }, badges: { [w.uci.slice(2, 4)]: "lose" } });
    } else {
      this.view = Math.max(0, Math.min(h.length - 1, this.view));
      const e = h[this.view];
      const live = this.view === h.length - 1;
      const ex = this.canExplore();
      const hv = this.hintInfo && this.hintInfo.fen === e.d.fen ? this.hintInfo : null;   // indice en cours sur cette position
      this.draw(e.d, { last: e.last, arrow: e.arrow || (hv && hv.arrow ? hv.uci : null), hintSq: hv ? hv.uci.slice(0, 2) : null, interactive: !this.busy && (ex || (live && !this.finished)),
        badges: e.cls && e.last ? { [e.last.slice(2, 4)]: e.cls } : (this.finished && live && !this.branch && e.last ? { [e.last.slice(2, 4)]: "ok" } : undefined),
        tint: e.cls && e.last ? { sqs: [e.last.slice(0, 2), e.last.slice(2, 4)], color: CLSDEF[e.cls][3] } : null });
      if (hv) board.select(hv.uci.slice(0, 2));
    }
    document.body.classList.toggle("pz-wrong", !!w && this.view === h.length);   // barre « erreur » seulement sur le mauvais coup ; sinon barre normale (Indice…)
    const max = h.length - 1 + (w ? 1 : 0);
    document.querySelectorAll(".pprev").forEach((b) => (b.disabled = this.view <= 0));
    document.querySelectorAll(".pnext").forEach((b) => (b.disabled = this.view >= max));
  },
  go(v) {   // flèches ‹ › : revoir les coups, y compris le premier coup de l'adversaire
    if (this.busy || !this.p) return;
    const h = this.hist, w = this.wrong, max = h.length - 1 + (w ? 1 : 0);
    this.hintInfo = null;
    this.view = Math.max(0, Math.min(max, v)); this.show();
    if (w && this.view === h.length) msg("Ce n'est pas le meilleur coup.", "bad");
    else if (w && this.view === h.length - 1) { this.setTrait(); msg("Essaie un autre coup."); }
  },
  canExplore() { return !!this.p && (this.finished || this.revealed); },   // problème fini ou solution vue : on peut tester d'autres coups
  async evalOf(fen) {
    if (!this.evals.has(fen)) this.evals.set(fen, await api("/api/eval", { fen }));
    return this.evals.get(fen);
  },
  fmtEval(cp) {
    if (Math.abs(cp) >= 9000) return (cp > 0 ? "Mat blanc en " : "Mat noir en ") + (10000 - Math.abs(cp));
    return (cp > 0 ? "+" : "") + (cp / 100).toFixed(1);
  },
  setBranch(on) { $("#back-main").hidden = !on; },
  backToMain() {
    if (!this.branch) return;
    this.hintInfo = null;
    this.hist = this.branch.main; this.view = this.branch.base; this.branch = null;
    this.setBranch(false); this.show(); this.setTrait(); msg("Retour à la solution du problème.");
  },
  async explore(uci) {   // jouer un autre coup depuis une position du problème, sans toucher aux points
    if (this.busy) return;
    this.busy = true;
    try {
      const cur = this.hist[this.view].d, white = cur.turn === "white";
      const r = await api("/api/play", { fen: cur.fen, uci });
      if (!this.branch) this.branch = { main: this.hist, base: this.view };
      this.hist = this.hist.slice(0, this.view + 1);
      const e = { d: r, last: uci };
      this.hist.push(e); this.view = this.hist.length - 1;
      this.setBranch(true); this.show();
      msg("Stockfish réfléchit…");
      const [before, after] = [await this.evalOf(cur.fen), await this.evalOf(r.fen)];
      let w0 = winPct(before.cp), w1 = winPct(after.cp);
      if (!white) { w0 = 100 - w0; w1 = 100 - w1; }
      const isBest = before.best === uci, loss = isBest ? 0 : Math.max(0, w0 - w1);
      e.cls = isBest ? "best" : loss >= 15 ? "blunder" : loss >= 10 ? "mistake" : loss >= 5 ? "inaccuracy" : loss >= 2 ? "good" : "excellent";
      e.arrow = after.best || undefined;
      let txt = `Évaluation : ${this.fmtEval(after.cp)}`;
      if (!isBest && before.san) txt += ` · le meilleur coup était ${before.san} (${this.fmtEval(before.cp)}).`;
      if (loss >= 5) txt += ` Ce coup te fait perdre ${Math.round(loss)} % de chances.`;
      if (after.san) txt += ` Réponse du moteur : ${after.san}.`;
      if (after.over) txt = after.over === "mat" ? "Échec et mat." : "Partie nulle.";
      msg(txt);
      $("#coach-title").innerHTML = `<i class="ci">${BADGE[e.cls]}</i>${esc(r.san)} est ${CLSDEF[e.cls][2]}`;
    } catch (err) { msg(err.message, "bad"); }
    this.busy = false; this.show();
  },
  async exploreHint() {
    if (this.busy) return;
    this.busy = true;
    try {
      const e = this.hist[this.view], ev = await this.evalOf(e.d.fen);
      if (ev.best) {   // même principe que l'indice normal : 1er clic = la pièce, 2e clic = + la flèche, 3e = la pièce seule…
        const fen = e.d.fen, step = this.hintInfo && this.hintInfo.fen === fen ? this.hintInfo.step + 1 : 0;
        this.hintInfo = { fen, uci: ev.best, step, arrow: step % 2 === 1 };
        msg(this.hintInfo.arrow ? `Meilleur coup : ${ev.san} (évaluation ${this.fmtEval(ev.cp)})` : "Indice : joue cette pièce.");
      }
      else msg(ev.over === "mat" ? "Échec et mat." : "Partie terminée.");
    } catch (err) { msg(err.message, "bad"); }
    this.busy = false; this.show();
  },
  setTrait() {
    const o = this.p.orientation;
    $("#coach-title").innerHTML = `<span class="tsq ${o}"></span>Trait aux ${o === "white" ? "Blancs" : "Noirs"}`;
  },
  syncWrong() { document.body.classList.toggle("pz-wrong", !!this.wrong && this.view === this.hist.length); $("#retry").hidden = !this.wrong; },
  retry() {   // recommence depuis la position avant l'erreur
    if (!this.wrong) return;
    this.hintInfo = null;
    this.wrong = null; this.syncWrong(); this.redraw(); this.setTrait(); msg("Trouve le meilleur coup.");
  },
  async solution() {
    if (!this.p || this.finished || this.busy) return;
    this.busy = true;
    try {
      this.wrong = null; this.syncWrong(); this.hintInfo = null;
      const h = await api("/api/puzzle/hint", { id: this.p.id, ply: this.ply });
      const pl = await api("/api/play", { fen: this.state.fen, uci: h.uci });
      await this.fail();
      this.revealed = true; this.stopTimer(); this.renderInfo();
      this.view = this.hist.length - 1;
      this.hist[this.view].arrow = h.uci;
      this.show();
      msg(`Solution : ${pl.san}. Tu peux tester d'autres coups pour comprendre.`);
    } finally { this.busy = false; }
  },
  setRating(r, delta) {   // niveau + gain/perte + barre de progression (400 → 3000)
    this.rating = r; this.delta = delta ?? null;
    $("#pz-rating").textContent = r;
    const d = $("#pz-delta");
    d.textContent = delta == null ? "" : (delta > 0 ? "+" : "") + delta;
    d.className = "pz-delta" + (delta == null ? "" : delta >= 0 ? " up" : " down");
    $("#pz-fill").style.width = Math.max(4, Math.min(100, ((r - 400) / (3000 - 400)) * 100)) + "%";
    const s = $("#pz-streak"); s.hidden = this.streak < 1; s.textContent = "🔥" + this.streak;
  },
  tick() { const s = Math.floor((Date.now() - this.t0) / 1000); $("#pz-timer").textContent = String(Math.floor(s / 60)).padStart(2, "0") + ":" + String(s % 60).padStart(2, "0"); },
  startTimer() { clearInterval(this.tmr); this.t0 = Date.now(); this.tick(); this.tmr = setInterval(() => this.tick(), 1000); },
  stopTimer() { clearInterval(this.tmr); this.tmr = null; },
  renderInfo() {  // difficulté toujours visible ; nombre de coups masqué jusqu'au clic
    const el = $("#puzzle-info");
    const sk = $("#mp-skip");   // barre du bas (téléphone) : « Passer » devient « Suivant » une fois résolu
    sk.querySelector("span").textContent = this.finished || this.revealed ? "Suivant" : "Passer";
    sk.classList.toggle("go", !!(this.finished || this.revealed));
    if (this.finished) { el.innerHTML = ""; const t = document.createElement("div"); t.className = "pthemes"; t.textContent = "Thèmes : " + this.p.themes; el.append(t); return; }
    const n = this.p.n_user_moves;
    el.innerHTML = `<div class="chip"><span class="k">Difficulté</span><b>${this.p.rating}</b></div>` +
      (this.reveal
        ? `<div class="chip hl"><span class="k">À trouver</span><b>${n} coup${n > 1 ? "s" : ""}</b></div>`
        : `<button type="button" id="reveal" class="reveal"><svg class="ic"><use href="#i-eyeoff"/></svg><span>Nombre de coups à trouver<small>Cliquer pour afficher</small></span></button>`);
    const b = $("#reveal"); if (b) b.onclick = () => { this.reveal = true; this.renderInfo(); };
  },
  resume() { if (this.p) this.redraw(); else this.load(); },
  async load() {
    $("#next").hidden = true; this.finished = false; this.mistake = false; this.hintInfo = null; this.busy = true; this.reveal = false; this.wrong = null; this.syncWrong(); this.hist = [];
    this.revealed = false; this.branch = null; this.setBranch(false); this.evals.clear();
    try {
      const p = await api("/api/puzzle/next?theme=" + encodeURIComponent($("#theme").value));
      this.p = p; this.ply = 1;
      if (!this.streakLoaded) { this.streakLoaded = true; try { this.streak = (await api("/api/stats")).streak || 0; } catch {} }
      this.setRating(p.user_rating, null); this.startTimer();
      this.renderInfo();
      const before = await api("/api/state", { fen: p.start_fen });  // avant le coup de l'adversaire
      board.skipUntil = performance.now() + 120;   // pose directement la position de départ (pas de glissement depuis l'ancienne position)
      this.hist = [{ d: before, last: null }]; this.view = 0; this.show(); msg("");
      await sleep(600);
      this.state = p; this.lastMove = p.opp_move; this.busy = false;
      this.hist.push({ d: p, last: p.opp_move });
      this.redraw();
      this.setTrait();
      msg("Trouve le meilleur coup.");
    } catch (e) { msg(e.message, "bad"); this.busy = false; }
  },
  async onMove(uci) {
    this.hintInfo = null;   // un coup joué : l'indice repart de zéro
    if (this.canExplore()) return this.explore(uci);
    if (this.busy || this.view !== this.hist.length - 1) return;
    this.busy = true;
    try {
      const r = await api("/api/puzzle/move", { id: this.p.id, ply: this.ply, uci });
      if (!r.correct) {   // le mauvais coup reste affiché en rouge, avec « Réessayer »
        const after = await api("/api/play", { fen: this.state.fen, uci });
        this.wrong = { uci, expected: r.expected, after };
        this.view = this.hist.length; this.show();
        this.syncWrong();
        msg("Ce n'est pas le meilleur coup.", "bad");
        await this.fail();
      } else if (r.done) {
        this.hist.push({ d: r, last: uci }); this.view = this.hist.length - 1; this.state = r; this.show(); await this.win(); return;
      } else {
        if (this.wrong) { this.wrong = null; this.syncWrong(); }
        this.draw(r.after_move, { last: uci });
        this.hist.push({ d: r.after_move, last: uci });
        await sleep(450);
        this.hist.push({ d: r, last: r.reply });
        this.state = r; this.ply = r.next_ply; this.lastMove = r.reply;
        msg("Bien joué, continue !", "good");
      }
    } catch (e) { msg(e.message, "bad"); }
    this.busy = false;
    if (!this.wrong || this.view === this.hist.length - 1) this.redraw(); else this.show();
  },
  async fail() {
    if (this.mistake) return;
    this.mistake = true;
    const r = await api("/api/puzzle/finish", { id: this.p.id, solved: false });
    this.streak = 0; this.setRating(r.user_rating, r.delta);
  },
  async win() {
    this.finished = true; this.busy = false; this.stopTimer();
    this.show(); restart($("#board"), "solved");
    let extra = "";
    if (!this.mistake) {
      const r = await api("/api/puzzle/finish", { id: this.p.id, solved: true });
      this.streak++; this.setRating(r.user_rating, r.delta);
      extra = ` +${r.delta}`;
    }
    msg("Problème résolu ✓" + extra + " Remonte les coups pour tester d'autres lignes.", "good");
    this.renderInfo();
    $("#next").hidden = false;
  },
  async hint() {
    if (this.canExplore()) return this.exploreHint();
    if (!this.p || this.busy || this.view !== this.hist.length - 1) return;
    const r = await api("/api/puzzle/hint", { id: this.p.id, ply: this.ply });
    await this.fail();
    // 1er clic : la pièce à jouer ; 2e clic (même position) : + la flèche ; 3e : retour à la pièce seule ; etc.
    const fen = this.state.fen, step = this.hintInfo && this.hintInfo.fen === fen ? this.hintInfo.step + 1 : 0;
    this.hintInfo = { fen, uci: r.uci, step, arrow: step % 2 === 1 };
    this.show();
    msg(this.hintInfo.arrow ? "Indice : voici le coup à jouer (flèche)." : "Indice : joue cette pièce (le problème compte comme raté).");
  },
  async skip() {
    if (this.p && !this.finished) await this.fail();
    this.load();
  },
};
document.querySelectorAll(".pprev").forEach((b) => (b.onclick = () => puzzle.go(puzzle.view - 1)));
document.querySelectorAll(".pnext").forEach((b) => (b.onclick = () => puzzle.go(puzzle.view + 1)));
$("#back-main").onclick = () => puzzle.backToMain();
$("#retry").onclick = () => puzzle.retry();
$("#mp-retry").onclick = () => puzzle.retry();
$("#mp-sol").onclick = () => puzzle.solution().catch((e) => msg(e.message, "bad"));
$("#mp-next").onclick = () => $("#skip").click();
$("#hint").onclick = () => puzzle.hint().catch((e) => msg(e.message, "bad"));
$("#skip").onclick = () => puzzle.skip().catch((e) => msg(e.message, "bad"));
$("#next").onclick = () => puzzle.load();
$("#theme").onchange = () => { $("#theme-m").value = $("#theme").value; puzzle.load(); };
$("#theme-m").innerHTML = $("#theme").innerHTML;
$("#theme-m").onchange = () => { $("#theme").value = $("#theme-m").value; closePSheet(); puzzle.load(); };

/* ---------- Analyse ---------- */
const winPct = (cp) => 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * cp)) - 1);

const analysis = {
  reviewing: false, d: null, ply: 0, showBest: false, orient: "white",
  br: null, cache: new Map(), busy: false,   // br = variante en cours : { base, items:[{st,san,uci,cp,best,bestSan,cls,loss}], idx }
  async stateOf(fen) { if (!this.cache.has(fen)) this.cache.set(fen, await api("/api/state", { fen })); return this.cache.get(fen); },
  nav(delta) {   // précédent / suivant, dans la partie ou dans la variante
    if (!this.br) return this.go(this.ply + delta);
    const i = this.br.idx + delta;
    if (i < 0) return this.go(this.br.base);   // retour à la position de départ de la variante
    this.br.idx = Math.min(i, this.br.items.length - 1); this.render();
  },
  exitBranch() { if (this.br) this.go(this.br.base); },
  async onMove(uci) {   // le joueur joue un autre coup : on ouvre (ou on prolonge) une variante, évaluée par le moteur
    if (this.busy || !this.reviewing) return;
    const d = this.d, br = this.br;
    if (!br && d.moves[this.ply] && d.moves[this.ply].uci === uci) return this.go(this.ply + 1);   // c'est le coup de la partie
    this.busy = true;
    try {
      const cur = br ? br.items[br.idx].st : await this.stateOf(d.positions[this.ply].fen);
      const before = br ? { cp: br.items[br.idx].cp, best: br.items[br.idx].best, bestSan: br.items[br.idx].bestSan } : { cp: d.evals[this.ply], best: (this.bestAt(this.ply) || {}).uci, bestSan: (this.bestAt(this.ply) || {}).san };
      const r = await api("/api/play", { fen: cur.fen, uci });
      const ev = await api("/api/eval", { fen: r.fen, ms: 400 });
      const white = cur.turn === "white", pb = winPct(before.cp), pa = winPct(ev.cp);
      const loss = Math.max(0, white ? pb - pa : pa - pb), isBest = !!before.best && before.best === uci;
      const cls = isBest ? "best" : loss >= 15 ? "blunder" : loss >= 10 ? "mistake" : loss >= 5 ? "inaccuracy" : loss >= 2 ? "good" : "excellent";
      const nb = this.br || (this.br = { base: this.ply, items: [], idx: -1 });
      nb.items = nb.items.slice(0, nb.idx + 1);
      nb.items.push({ st: r, san: r.san, uci, cp: ev.cp, over: ev.over, best: ev.best, bestSan: ev.san, cls, loss, before });
      nb.idx = nb.items.length - 1;
    } catch (e) { msg(e.message, "bad"); }
    this.busy = false; this.render();
  },
  setEval(cp, over) {   // barre d'évaluation : fond clair = Blancs, fond sombre = Noirs ; le texte se place du côté qui mène
    const bar = $("#evalbar"), a = Math.abs(cp), mate = a >= 9000;
    $("#evalfill").style.width = winPct(cp).toFixed(1) + "%";
    const side = a < 25 ? "eq" : cp > 0 ? "w" : "b", who = cp > 0 ? "Blancs" : "Noirs";
    const num = mate ? (over ? "#" : "M" + (10000 - a)) : (cp >= 0 ? "+" : "−") + (a / 100).toFixed(1);
    const word = mate ? (over ? `Mat · ${who} gagnent` : `Mat en ${10000 - a} pour les ${who}`)
      : side === "eq" ? "Égalité" : `${who} ${a < 80 ? "légèrement mieux" : a < 200 ? "mieux" : a < 500 ? "nettement mieux" : "gagnants"}`;
    bar.className = "evalbar " + side;
    $("#evaltxt").innerHTML = `<b>${num}</b><span>${word}</span>`;
  },
  bestAt(p) { const n = this.d.moves[p]; return n ? { uci: n.best_uci || n.uci, san: n.best_san || n.san } : null; },   // meilleur coup depuis la position p
  resume() { if (this.reviewing) this.render(); else this.loadList().catch((e) => msg(e.message, "bad")); },
  async loadList() {
    const gs = await api("/api/games");
    $("#games").innerHTML = gs.length ? gs.map((g) => `<div class="game" data-id="${g.id}">
      <div class="gtitle">${esc(g.title)}</div>
      <div class="small">${g.date} • ${esc(g.result)} • ${Math.ceil(g.n_plies / 2)} coups • tu jouais les ${g.user_color === "white" ? "blancs" : "noirs"}${g.accuracy != null ? ` • précision ${g.accuracy} %` : ""}</div>
      <div class="ctrlbar noborder"><button data-act="open" class="btn ${g.analyzed ? "" : "primary"}">${g.analyzed ? "Revoir" : "Analyser"}</button>
      <button data-act="del" class="btn">Supprimer</button></div></div>`).join("")
      : '<p class="small">Aucune partie pour l\'instant. Joue contre le bot (tes parties sont sauvegardées automatiquement) ou importe un PGN.</p>';
  },
  async openGame(id) {
    this.reviewing = false; $("#an-list").hidden = false; $("#an-review").hidden = true;
    showTab("analysis");
    try { await this.open(id); } catch (e) { $("#an-status").textContent = e.message; }
  },
  async open(id) {
    msg("");
    const st = $("#an-status");
    st.textContent = "";
    let d = await api("/api/games/" + id);
    if (!d.analyzed) {
      const bz = $("#anbusy"), fill = $("#an-busy-fill"), sub = $("#an-busy-sub"), cl = $("#an-busy-close");
      $("#an-busy-title").textContent = "Analyse en cours…"; fill.style.width = "0%"; sub.textContent = "Préparation du moteur…"; cl.hidden = true; bz.hidden = false;
      globalThis.analysisProgress = (i, n) => { fill.style.width = Math.round((100 * i) / n) + "%"; sub.textContent = `Position ${i} sur ${n}`; };
      cl.onclick = () => { bz.hidden = true; };
      try { d = await api("/api/games/" + id + "/analyze", {}); }
      catch (e) {
        $("#an-busy-title").textContent = "L'analyse a échoué"; sub.textContent = String((e && e.message) || e); cl.hidden = false;
        throw e;
      } finally { globalThis.analysisProgress = null; }
      bz.hidden = true;
      st.textContent = "";
    }
    this.d = d; this.ply = 0; this.showBest = false; this.br = null; this.cache = new Map(); this.orient = d.user_color;
    this.reviewing = true;
    $("#an-list").hidden = true; $("#an-review").hidden = false;
    layout(); this.renderSummary(); this.render();
  },
  back() {
    this.reviewing = false;
    $("#an-list").hidden = false; $("#an-review").hidden = true;
    layout(); msg(""); this.loadList();
  },
  go(p) { this.br = null; this.ply = Math.max(0, Math.min(this.d.moves.length, p)); this.showBest = false; this.render(); },
  renderBranch() {
    const d = this.d, br = this.br, it = br.items[br.idx], st = it.st;
    const fin = !!st.result;
    board.set(st, { last: it.uci, orientation: this.orient, interactive: !fin,
      arrow: settings.bestArrows && it.best ? it.best : null,
      badges: { [it.uci.slice(2, 4)]: it.cls }, tint: { sqs: [it.uci.slice(0, 2), it.uci.slice(2, 4)], color: CLSDEF[it.cls][3] } });
    const tag = (c) => (c === d.user_color ? "toi" : "");
    setBars(this.orient, { white: [d.white, tag("white")], black: [d.black, tag("black")] }, st.fen);
    this.setEval(it.cp, it.over);
    const lab = (k) => { const pl = br.base + k + 1; return `${Math.floor((pl - 1) / 2) + 1}${(pl - 1) % 2 === 0 ? "." : "..."}`; };
    const line = br.items.map((x, k) => `<span class="vmv${k === br.idx ? " cur" : ""}" data-vi="${k}">${(k === 0 || (br.base + k) % 2 === 0) ? lab(k) + " " : ""}${esc(x.san)}</span>`).join(" ");
    let html = `<div class="varhead"><span class="vtag">Variante</span><button id="an-varexit" class="btn small">↩ Retour à la partie</button></div><div class="varline">${line}</div>`
      + `<i class="ci big">${BADGE[it.cls]}</i><b>${lab(br.idx)} ${esc(it.san)}</b> est ${CLS[it.cls][2]}` + (it.loss >= 5 ? ` <span class="dim">(−${Math.round(it.loss)} % de chances)</span>` : "");
    if (it.before.best && it.before.best !== it.uci && !["best", "good", "excellent"].includes(it.cls)) html += `<br>Meilleur coup : <b>${esc(it.before.bestSan || "")}</b>`;
    if (settings.bestArrows && it.bestSan && !fin) html += `<br><span class="dim">Meilleur coup ici :</span> <b>${esc(it.bestSan)}</b>`;
    $("#an-comment").innerHTML = html;
    $("#an-varexit").onclick = () => this.exitBranch();
    $("#an-comment").querySelectorAll(".vmv").forEach((n) => (n.onclick = () => { br.idx = +n.dataset.vi; this.render(); }));
    $("#ma-best").disabled = true; $("#ma-best").classList.remove("on");
    $("#ma-prev").disabled = false; $("#ma-next").disabled = br.idx >= br.items.length - 1;
    renderMoveList($("#an-moves"), d.moves, br.base);
  },
  render() {
    if (this.br) return this.renderBranch();
    const d = this.d, p = this.ply, m = p > 0 ? d.moves[p - 1] : null;
    let pos = d.positions[p], last = m ? m.uci : null, arrow = null, evalIdx = p;
    if (this.showBest && m && m.best_uci) { pos = d.positions[p - 1]; last = null; arrow = m.best_uci; evalIdx = p - 1; }
    else if (settings.bestArrows && this.bestAt(p)) arrow = this.bestAt(p).uci;
    const stt = this.cache.get(pos.fen), canPlay = !!stt && !(this.showBest && m && m.best_uci);
    board.set(stt || { fen: pos.fen, turn: pos.turn, check: pos.check, legal: [] },
              { last, arrow, orientation: this.orient, interactive: canPlay,
                badges: m && m.cls && !(this.showBest && m.best_uci) ? { [m.uci.slice(2, 4)]: m.cls } : {},
                tint: m && m.cls && last ? { sqs: [m.uci.slice(0, 2), m.uci.slice(2, 4)], color: CLSDEF[m.cls][3] } : null });
    const tag = (c) => (c === d.user_color ? "toi" : "");
    setBars(this.orient, { white: [d.white, tag("white")], black: [d.black, tag("black")] }, pos.fen);
    this.setEval(d.evals[evalIdx], evalIdx === d.moves.length && Math.abs(d.evals[evalIdx]) >= 9999);
    if (!stt) this.stateOf(pos.fen).then(() => { if (!this.br && this.reviewing && this.d === d && this.ply === p) this.render(); }).catch(() => {});
    let html = "Position de départ.";
    if (m) {
      const label = `${Math.floor((p - 1) / 2) + 1}${(p - 1) % 2 === 0 ? "." : "..."} ${esc(m.san)}`;
      html = `<i class="ci big">${BADGE[m.cls]}</i><b>${label}</b> est ${CLS[m.cls][2]}` + (m.loss >= 5 ? ` <span class="dim">(−${Math.round(m.loss)} % de chances)</span>` : "");
      if (m.best_san && !["best", "good"].includes(m.cls))
        html += `<br>Meilleur coup : <b>${esc(m.best_san)}</b> <button id="an-showbest">${this.showBest ? "Revenir" : "Voir sur le plateau"}</button>`;
    }
    if (settings.bestArrows && !(this.showBest && m && m.best_uci)) { const b = this.bestAt(p); if (b) html += `<br><span class="dim">Meilleur coup ici :</span> <b>${esc(b.san)}</b>`; }
    $("#an-comment").innerHTML = html;
    const canBest = !!(m && m.best_san && !["best", "good"].includes(m.cls));
    $("#ma-best").disabled = !canBest; $("#ma-best").classList.toggle("on", canBest && this.showBest);
    $("#ma-prev").disabled = p <= 0; $("#ma-next").disabled = p >= d.moves.length;
    const sb = $("#an-showbest");
    if (sb) sb.onclick = () => { this.showBest = !this.showBest; this.render(); };
    renderMoveList($("#an-moves"), d.moves, p);
  },
  renderSummary() {
    const d = this.d, s = d.summary, me = d.user_color, op = me === "white" ? "black" : "white";
    const row = (label, f) => `<tr><td>${label}</td><td>${f(s[me])}</td><td>${f(s[op])}</td></tr>`;
    $("#an-summary").innerHTML = `<table>
      <tr><td></td><td><b>Toi</b></td><td><b>Adversaire</b></td></tr>
      ${row("Précision", (x) => (x.accuracy != null ? x.accuracy + " %" : "—"))}
      ${[["brilliant", "Brillants"], ["great", "Géniaux"], ["best", "Meilleurs"], ["book", "Livre"], ["inaccuracy", "Douteux"], ["mistake", "Erreurs"], ["miss", "Gains manqués"], ["blunder", "Gaffes"]]
        .map(([k, n]) => row(`<i class="ci">${BADGE[k]}</i>${n}`, (x) => x.counts[k] || 0)).join("")}</table>` +
      (s.key ? `<button id="an-key" class="btn">Aller à ton pire coup (${esc(s.key.san)}, −${Math.round(s.key.loss)} %)</button>` : "") +
      (d.engine_weak ? '<div class="warn">⚠ Analyse faite avec le moteur de secours : peu fiable. Installe Stockfish pour une vraie analyse.</div>' : "");
    const k = $("#an-key"); if (k) k.onclick = () => { this.go(s.key.ply); closeSum(); };
  },
};
$("#games").onclick = async (e) => {
  const btn = e.target.closest("button"); if (!btn) return;
  const id = btn.closest(".game").dataset.id;
  try {
    if (btn.dataset.act === "open") { btn.disabled = true; await analysis.open(id); }
    if (btn.dataset.act === "del" && confirm("Supprimer cette partie ?")) {
      await api(`/api/games/${id}/delete`, {}); analysis.loadList();
    }
  } catch (err) { msg(err.message, "bad"); btn.disabled = false; }
};
$("#an-moves").onclick = (e) => { const t = e.target.closest(".mv"); if (t) analysis.go(+t.dataset.ply); };
$("#an-back").onclick = () => analysis.back();
function closeSum() { document.body.classList.remove("sumopen"); $("#an-sumbg").hidden = true; }
const verEl = $("#app-version"); if (verEl) verEl.textContent = "Version de l'appli : " + APP_VERSION;
$("#ma-sum").onclick = () => { document.body.classList.add("sumopen"); $("#an-sumbg").hidden = false; };
$("#an-sumbg").onclick = closeSum;
$("#ma-flip").onclick = () => $("#an-flip").click();
$("#ma-prev").onclick = () => analysis.nav(-1);
$("#ma-next").onclick = () => analysis.nav(1);
$("#ma-best").onclick = () => { analysis.showBest = !analysis.showBest; analysis.render(); };
$("#an-first").onclick = () => analysis.go(0);
$("#an-prev").onclick = () => analysis.nav(-1);
$("#an-next").onclick = () => analysis.nav(1);
$("#an-last").onclick = () => analysis.go(1e9);
$("#an-flip").onclick = () => { analysis.orient = analysis.orient === "white" ? "black" : "white"; analysis.render(); };
$("#an-import-toggle").onclick = () => { const b = $("#an-import"); b.hidden = !b.hidden; };
try { $("#username").value = localStorage.getItem("username") || ""; } catch (e) {}
$("#an-import-go").onclick = async () => {
  const username = $("#username").value;
  try { localStorage.setItem("username", username); } catch (e) {}
  try {
    const r = await api("/api/games/import", { pgn: $("#pgn-text").value, username, color: $("#imp-color").value });
    msg(r.count ? `${r.count} partie(s) importée(s).` : "Aucune partie valide trouvée dans ce texte.", r.count ? "good" : "bad");
    if (r.count) { $("#pgn-text").value = ""; $("#an-import").hidden = true; analysis.loadList(); }
  } catch (e) { msg(e.message, "bad"); }
};

/* ---------- Jeu à l'aveugle ---------- */
const FR_PIECE = { N: "C", B: "F", R: "T", Q: "D", K: "R" };
const SPOKEN = { N: "cavalier", B: "fou", R: "tour", Q: "dame", K: "roi" };
const GROUPS = [["P", "Pions"], ["N", "Cavaliers"], ["B", "Fous"], ["R", "Tours"], ["Q", "Dame"], ["K", "Roi"]];

const blind = {
  botIdx: BOTS.findIndex((b) => b.name === "Hugo"), colorChoice: "white", voice: false, french: true, user: "white", level: 5,
  states: [], sans: [], ucis: [], legal: [], gid: 0, inGame: false, over: true, busy: false,
  resigned: false, showBoard: false, showHist: false, saved: true, savedId: null, savePromise: null,
  get cur() { return this.states[this.states.length - 1]; },
  get bot() { return BOTS[this.level]; },
  fmt(san) {  // notation affichée
    if (!this.french) return san;
    return san.replace(/^[NBRQK]/, (c) => FR_PIECE[c]).replace(/=([NBRQ])/, (_, c) => "=" + FR_PIECE[c]);
  },
  spoken(san) {
    if (san.startsWith("O-O-O")) return "grand roque" + (san.includes("#") ? ", échec et mat" : san.includes("+") ? ", échec" : "");
    if (san.startsWith("O-O")) return "petit roque" + (san.includes("#") ? ", échec et mat" : san.includes("+") ? ", échec" : "");
    const m = san.match(/^([NBRQK])?([a-h])?([1-8])?(x)?([a-h])([1-8])(=([NBRQ]))?([+#])?/);
    if (!m) return san;
    let t = SPOKEN[m[1]] || "pion";
    if (m[2] || m[3]) t += " " + (m[2] || "") + " " + (m[3] || "");
    t += (m[4] ? " prend en " : " en ") + m[5] + " " + m[6];
    if (m[8]) t += ", promotion en " + SPOKEN[m[8]];
    if (m[9] === "+") t += ", échec"; if (m[9] === "#") t += ", échec et mat";
    return t;
  },
  speak(text) {
    if (!this.voice || !("speechSynthesis" in window)) return;
    speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text); u.lang = "fr-FR"; speechSynthesis.speak(u);
  },
  loadPrefs() {
    try {
      const p = JSON.parse(localStorage.getItem("blind") || "{}");
      { const k = BOTS.findIndex((b) => b.name === p.botName && !b.human); if (k >= 0) this.botIdx = k; }
      if (["white", "black", "random"].includes(p.color)) this.colorChoice = p.color;
      if (typeof p.voice === "boolean") this.voice = p.voice;
      if (typeof p.french === "boolean") this.french = p.french;
    } catch (_) {}
  },
  savePrefs() {
    try { localStorage.setItem("blind", JSON.stringify({ botName: BOTS[this.botIdx].name, color: this.colorChoice, voice: this.voice, french: this.french })); } catch (_) {}
  },
  renderPicker() {
    const b = BOTS[this.botIdx];
    $("#bl-big").innerHTML = avatarSvg(b.av);
    $("#bl-bubble").textContent = b.tag;
    $("#bl-name").innerHTML = `<b>${esc(b.name)}</b><span>${esc(b.elo)}</span>`;
    $("#bl-grid").innerHTML = BOTS.map((x, i) => x.human ? "" : `<button class="botbtn${i === this.botIdx ? " sel" : ""}" data-bot="${i}" title="${esc(x.name)}"><span class="botav">${avatarSvg(x.av)}</span><span class="botelo">${esc(x.elo)}</span></button>`).join("");
    document.querySelectorAll("#bl-seg button").forEach((btn) => btn.classList.toggle("sel", btn.dataset.c === this.colorChoice));
    $("#bl-voice").checked = this.voice; $("#bl-fr").checked = this.french;
  },
  showPanel() { $("#bl-setup").hidden = this.inGame; $("#bl-game").hidden = !this.inGame; },
  resume() { this.showPanel(); layout(); if (this.inGame) this.render(); },
  say(html) { $("#bl-say").innerHTML = html; },
  save(resigned = false) {
    if (this.saved || this.ucis.length < 2) return this.savePromise || Promise.resolve();
    this.saved = true;
    this.savePromise = api("/api/games/save", { ucis: this.ucis, user_color: this.user, level: this.level, resigned, bot: `${this.bot.name} (${this.bot.elo})` })
      .then((r) => { this.savedId = r.id || null; return r; }).catch(() => null);
    return this.savePromise;
  },
  async start() {
    await this.save();
    const gid = ++this.gid;
    let color = this.colorChoice;
    if (color === "random") color = Math.random() < 0.5 ? "white" : "black";
    this.user = color; this.level = this.botIdx; this.inGame = true; this.over = false; this.busy = false;
    this.resigned = false; this.saved = false; this.savedId = null; this.savePromise = null;
    this.sans = []; this.ucis = []; this.legal = []; this.showBoard = false; this.showHist = false; this.mineHtml = "";
    this.states = [await api("/api/state", { fen: START_FEN })];
    if (gid !== this.gid) return;
    $("#bl-opp").innerHTML = avatarSvg(this.bot.av);
    this.showPanel(); layout();
    this.say(`${esc(this.bot.tag)}<br><small>Tu joues les ${color === "white" ? "blancs" : "noirs"}.</small>`);
    this.speak(`La partie commence. Vous jouez les ${color === "white" ? "blancs" : "noirs"}.`);
    if (this.cur.turn !== this.user) await this.botTurn(); else { await this.loadLegal(); this.render(); }
  },
  async loadLegal() {
    const r = await api("/api/blind/legal", { fen: this.cur.fen });
    this.legal = r.moves;
  },
  push(r) {
    this.sans.push(r.san); this.ucis.push(r.uci); this.states.push(r);
    if (r.result) { this.over = true; this.save(); }
  },
  async play(uci) {
    if (this.busy || this.over) return;
    const gid = this.gid; this.busy = true; this.render();
    try {
      const r = await api("/api/play", { fen: this.cur.fen, uci });
      if (gid !== this.gid) return;
      this.push(r);
      this.mineHtml = `Vous avez joué <b>${esc(this.fmt(r.san))}</b>${r.check ? " — échec !" : ""}`;
      if (!this.over) await this.botTurn(); else { this.busy = false; this.finish(this.mineHtml); }
    } catch (e) { if (gid === this.gid) { this.busy = false; msg(e.message, "bad"); this.render(); } }
  },
  async botTurn() {
    const gid = this.gid; this.busy = true; this.render();
    await sleep(350);
    const r = await api("/api/bot_move", { fen: this.cur.fen, ...botArgs(this.level) });
    if (gid !== this.gid) return;
    this.push(r);
    const san = this.fmt(r.san);
    const prefix = (this.mineHtml ? this.mineHtml + "<br>" : "") + `Votre adversaire a joué <b>${esc(san)}</b>${r.check ? " — <b>échec !</b>" : ""}`;
    if (this.over) { this.busy = false; this.finish(prefix, this.spoken(r.san)); return; }
    await this.loadLegal();
    if (gid !== this.gid) return;
    this.busy = false;
    this.say(prefix);
    this.speak(`Votre adversaire a joué ${this.spoken(r.san)}`);
    this.render();
  },
  outcome() {
    if (!this.over) return null;
    const opp = this.user === "white" ? "black" : "white", s = this.cur;
    let winner = null, sub = "Partie nulle";
    if (this.resigned) { winner = opp; sub = "Par abandon"; }
    else if (s.result === "checkmate") { winner = s.turn === "white" ? "black" : "white"; sub = "Par échec et mat"; }
    else if (s.result === "stalemate") sub = "Par pat";
    const title = winner === this.user ? "Vous avez gagné !" : winner ? "Vous avez perdu" : "Partie nulle";
    return { winner, title, sub, kind: winner === this.user ? "win" : winner ? "lose" : "draw" };
  },
  badges() {
    const o = this.outcome(); if (!o) return {};
    const pcs = parseFen(this.cur.fen), find = (ch) => Object.keys(pcs).find((k) => pcs[k] === ch);
    const wk = find("K"), bk = find("k"), b = {};
    if (!o.winner) { b[wk] = "draw"; b[bk] = "draw"; }
    else { b[o.winner === "white" ? wk : bk] = "win"; b[o.winner === "white" ? bk : wk] = "lose"; }
    return b;
  },
  finish(prefix = "", spokenPrefix = "") {
    const o = this.outcome();
    const line = this.resigned ? "Merci pour la partie, à bientôt !" : {
      win: "Bravo, tu m'as battu ! Une revanche ?", lose: "Belle partie ! J'ai gagné cette fois. On remet ça ?",
      draw: "Match nul, c'est honorable. Une revanche ?" }[o.kind];
    this.say((prefix ? prefix + "<br>" : "") + esc(line));
    this.speak((spokenPrefix ? "Votre adversaire a joué " + spokenPrefix + ". " : "") + o.title);
    this.render();
  },
  async resign() {
    if (this.over) return;
    if (!confirm("Terminer la partie ? Elle comptera comme un abandon.")) return;
    this.over = true; this.resigned = true; this.busy = false;
    this.finish(); await this.save(true);
  },
  toggleBoard() { this.showBoard = !this.showBoard; layout(); this.render(); },
  toggleHist() { this.showHist = !this.showHist; this.render(); },
  render() {
    if (!this.inGame || !this.states.length) return;
    // dernier échange
    const n = this.sans.length, mine = (i) => (this.user === "white") === (i % 2 === 0);
    let lu = null, lo = null;
    for (let i = n - 1; i >= 0 && (lu === null || lo === null); i--) {
      if (mine(i) && lu === null) lu = this.sans[i];
      if (!mine(i) && lo === null) lo = this.sans[i];
    }
    $("#bl-recap").innerHTML = n ? `Coup <b>${Math.floor(n / 2) + 1}</b>${lu ? ` · Toi : <b>${esc(this.fmt(lu))}</b>` : ""}${lo ? ` · Adversaire : <b>${esc(this.fmt(lo))}</b>` : ""}` : "Aucun coup joué pour l'instant.";
    // liste des coups possibles / résultat
    const box = $("#bl-moves");
    if (this.over) {
      const o = this.outcome();
      box.innerHTML = `<div class="blresult"><div class="endicon">${BADGE[o.kind]}</div><h2>${o.title}</h2><div class="small">${o.sub}</div>
        ${this.ucis.length >= 2 ? '<button id="bl-analyse" class="btn primary">Analyser la partie</button>' : ""}
        <button id="bl-replay" class="btn">Rejouer</button></div>`;
    } else if (this.busy) {
      box.innerHTML = '<div class="empty">L\'adversaire réfléchit…</div>';
    } else {
      const groups = GROUPS.map(([k, label]) => {
        const ms = this.legal.filter((m) => m.piece === k).sort((a, b) => a.san.localeCompare(b.san));
        if (!ms.length) return "";
        return `<div class="mgroup"><div class="mglabel">${label} <span>(${ms.length})</span></div><div class="mbtns">${ms.map((m) =>
          `<button class="mbtn${m.castle ? " castle" : ""}" data-uci="${m.uci}">${esc(this.fmt(m.san))}${m.castle ? `<small>${m.san === "O-O" || m.san.startsWith("O-O+") || m.san.startsWith("O-O#") ? "petit roque" : "grand roque"}</small>` : ""}</button>`).join("")}</div></div>`;
      }).join("");
      box.innerHTML = (this.cur.check ? '<div class="checkbanner">Vous êtes en échec !</div>' : "") + groups;
    }
    // boutons
    $("#bl-hist").hidden = !this.showHist;
    $("#bl-hist-btn").textContent = this.showHist ? "Masquer les coups" : "Derniers coups";
    $("#bl-board-btn").textContent = this.showBoard ? "Cacher l'échiquier" : "Afficher l'échiquier";
    $("#bl-voice-btn").textContent = this.voice ? "Voix : oui" : "Voix : non";
    $("#bl-end-btn").textContent = this.over ? "Nouvelle partie" : "Terminer la partie";
    if (this.showHist) renderMoveList($("#bl-histlist"), this.sans.map((san) => ({ san: this.fmt(san) })), n);
    // échiquier (uniquement si l'utilisateur le demande)
    if (this.showBoard) {
      const opp = this.user === "white" ? "black" : "white", b = this.bot, s = this.cur;
      board.set(s, { last: this.ucis.length ? this.ucis[this.ucis.length - 1] : null, orientation: this.user,
        interactive: false, badges: this.over ? this.badges() : {} });
      setBars(this.user, { [this.user]: ["Toi", "", avatarSvg(USER_AV)], [opp]: [b.name, `(${b.elo})`, avatarSvg(b.av)] }, s.fen);
      msg("Échiquier affiché (lecture seule).");
    }
  },
  async leave() {
    await this.save();
    this.gid++; this.inGame = false; this.over = true; this.busy = false; this.showBoard = false;
    this.showPanel(); layout(); this.renderPicker();
  },
};
$("#bl-grid").onclick = (e) => {
  const t = e.target.closest(".botbtn"); if (!t) return;
  blind.botIdx = +t.dataset.bot; blind.savePrefs(); blind.renderPicker();
};
$("#bl-seg").onclick = (e) => {
  const t = e.target.closest("button"); if (!t) return;
  blind.colorChoice = t.dataset.c; blind.savePrefs(); blind.renderPicker();
};
$("#bl-voice").onchange = (e) => { blind.voice = e.target.checked; blind.savePrefs(); };
$("#bl-fr").onchange = (e) => { blind.french = e.target.checked; blind.savePrefs(); };
$("#bl-play").onclick = () => blind.start().catch((e) => msg(e.message, "bad"));
$("#bl-moves").onclick = (e) => {
  const mv = e.target.closest(".mbtn");
  if (mv) return blind.play(mv.dataset.uci);
  if (e.target.id === "bl-analyse") {
    e.target.disabled = true;
    blind.save().then(() => { if (blind.savedId) analysis.openGame(blind.savedId); else e.target.disabled = false; });
  }
  if (e.target.id === "bl-replay") blind.start().catch((er) => msg(er.message, "bad"));
};
$("#bl-hist-btn").onclick = () => blind.toggleHist();
$("#bl-board-btn").onclick = () => blind.toggleBoard();
$("#bl-voice-btn").onclick = () => { blind.voice = !blind.voice; blind.savePrefs(); if (!blind.voice && "speechSynthesis" in window) speechSynthesis.cancel(); blind.render(); };
$("#bl-end-btn").onclick = () => (blind.over ? blind.leave() : blind.resign()).catch((e) => msg(e.message, "bad"));

/* ---------- Fenêtre des réglages ---------- */
function openSettings() {
  document.querySelectorAll("[data-set]").forEach((el) => {
    if (el.type === "checkbox") el.checked = !!settings[el.dataset.set]; else el.value = settings[el.dataset.set];
  });
  $("#settings").hidden = false;
}
document.querySelectorAll("[data-set]").forEach((el) => el.onchange = () => {
  settings[el.dataset.set] = el.type === "checkbox" ? el.checked : el.value;
  try { localStorage.setItem("settings", JSON.stringify(settings)); } catch (_) {}
  applyTheme(); board.render();
  if (typeof analysis !== "undefined" && analysis.reviewing) analysis.render();   // flèches du meilleur coup : effet immédiat dans l'analyse
});
$("#open-settings").onclick = openSettings;
$("#settings-close").onclick = () => { $("#settings").hidden = true; };
$("#settings").onclick = (e) => { if (e.target.id === "settings") $("#settings").hidden = true; };

/* ---------- Clavier ---------- */
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") $("#settings").hidden = true;
  if (/^(SELECT|INPUT|TEXTAREA)$/.test(e.target.tagName)) return;
  const dir = e.key === "ArrowLeft" ? -1 : e.key === "ArrowRight" ? 1 : 0;
  if (!dir) return;
  if (tab === "play") game.go(game.view + dir);
  if (tab === "analysis" && analysis.reviewing) analysis.nav(dir);
});

/* ---------- Stats ---------- */
let statsRange = 50;
const monthFr = (ts) => new Date(ts).toLocaleDateString("fr-FR", { day: "numeric", month: "short" });
function smoothPath(pts) {   // courbe lissée (Catmull-Rom → Bézier)
  let d = `M${pts[0][0].toFixed(1)},${pts[0][1].toFixed(1)}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[i - 1] || pts[i], p1 = pts[i], p2 = pts[i + 1], p3 = pts[i + 2] || p2;
    d += `C${(p1[0] + (p2[0] - p0[0]) / 6).toFixed(1)},${(p1[1] + (p2[1] - p0[1]) / 6).toFixed(1)} ${(p2[0] - (p3[0] - p1[0]) / 6).toFixed(1)},${(p2[1] - (p3[1] - p1[1]) / 6).toFixed(1)} ${p2[0].toFixed(1)},${p2[1].toFixed(1)}`;
  }
  return d;
}
function ratingChart(points) {
  const W = 340, H = 168, L = 38, R = 12, T = 14, B = 24, n = points.length;
  if (n < 2) return `<div class="nochart">Résous quelques problèmes pour voir ta courbe.</div>`;
  const vals = points.map((p) => p.r), span = Math.max(80, Math.max(...vals) - Math.min(...vals));
  const lo = Math.min(...vals) - span * 0.18, hi = Math.max(...vals) + span * 0.18;
  const x = (i) => L + (i / (n - 1)) * (W - L - R), y = (v) => T + (1 - (v - lo) / (hi - lo)) * (H - T - B);
  const pts = vals.map((v, i) => [x(i), y(v)]), line = smoothPath(pts);
  const grid = [0.15, 0.5, 0.85].map((f) => { const v = lo + (hi - lo) * f; return `<line x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}" class="cg"/><text x="${L - 6}" y="${y(v) + 4}" class="ct" text-anchor="end">${Math.round(v / 10) * 10}</text>`; }).join("");
  const last = pts[n - 1];
  return `<svg id="rc" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none">
    <defs><linearGradient id="rcg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#81b64c" stop-opacity=".42"/><stop offset="1" stop-color="#81b64c" stop-opacity="0"/></linearGradient></defs>
    ${grid}<path d="${line}L${x(n - 1)},${H - B}L${x(0)},${H - B}Z" fill="url(#rcg)"/>
    <path d="${line}" fill="none" stroke="#9bd35a" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>
    <text x="${L}" y="${H - 5}" class="ct">il y a ${n - 1}</text><text x="${W - R}" y="${H - 5}" class="ct" text-anchor="end">maintenant</text>
    <g id="rc-cur"><line id="rc-v" x1="${last[0]}" x2="${last[0]}" y1="${T}" y2="${H - B}" class="cv"/><circle id="rc-h" cx="${last[0]}" cy="${last[1]}" r="9" fill="#9bd35a" opacity=".25"/><circle id="rc-d" cx="${last[0]}" cy="${last[1]}" r="4.6" fill="#fff" stroke="#81b64c" stroke-width="2.4"/></g></svg>`;
}
function ring(pct, label) {
  const r = 26, c = 2 * Math.PI * r;
  return `<svg viewBox="0 0 64 64" class="ring"><circle cx="32" cy="32" r="${r}" fill="none" stroke="rgba(255,255,255,.1)" stroke-width="7"/><circle cx="32" cy="32" r="${r}" fill="none" stroke="#9bd35a" stroke-width="7" stroke-linecap="round" stroke-dasharray="${(c * pct) / 100} ${c}" transform="rotate(-90 32 32)"/><text x="32" y="37" text-anchor="middle" class="rt">${label}</text></svg>`;
}
async function loadStats() {
  const s = await api("/api/stats");
  const pct = s.attempts ? Math.round((100 * s.solved) / s.attempts) : 0;
  const pts = (s.points || []).slice(statsRange ? -statsRange : 0);
  const d = pts.length > 1 ? pts[pts.length - 1].r - pts[0].r : 0;
  const rated = (s.themes || []).map((g) => `<div class="tgroup"><div class="tg-title">${esc(g.group)}</div>${g.items.map((t) => {
    const w = Math.max(3, Math.min(100, ((t.rating - 400) / 2600) * 100)), diff = t.rating - s.rating;
    return `<div class="trow${t.n < 8 ? " weak" : ""}"><div class="tr-top"><span>${esc(t.label)}</span><b>${t.rating}</b></div>
      <div class="tbar"><i style="width:${w}%"></i><u style="left:${Math.max(0, Math.min(100, ((s.rating - 400) / 2600) * 100))}%"></u></div>
      <div class="tr-sub">${t.n} problème${t.n > 1 ? "s" : ""} · ${t.pct} % réussis du 1er coup · <em class="${diff >= 0 ? "up" : "down"}">${diff >= 0 ? "+" : ""}${diff} vs ton niveau</em></div></div>`; }).join("")}</div>`).join("");
  const stars = botStars(), totalStars = BOTS.filter((b) => !b.human).reduce((a, b) => a + (stars[b.name] || 0), 0);
  $("#stats").innerHTML = `
    <div class="card stcard hero2">
      <div class="st-label">Niveau aux problèmes</div>
      <div class="st-big"><span id="st-val">${s.rating}</span><span class="st-delta ${d >= 0 ? "up" : "down"}" id="st-delta">${pts.length > 1 ? (d >= 0 ? "▲ " : "▼ ") + Math.abs(d) : ""}</span></div>
      <div class="st-sub" id="st-sub">${pts.length > 1 ? `sur les ${pts.length - 1} derniers problèmes` : ""}</div>
      <div class="chartbox">${ratingChart(pts)}</div>
      <div class="seg3" id="st-range">${[[20, "20"], [50, "50"], [0, "Tout"]].map(([v, l]) => `<button data-n="${v}" class="${statsRange === v ? "sel" : ""}">${l}</button>`).join("")}</div>
    </div>
    <div class="kpis">
      <div class="card kpi">${ring(pct, pct + "%")}<div><b>${s.solved}/${s.attempts}</b><span>réussis du premier coup</span></div></div>
      <div class="card kpi"><div class="kico">🔥</div><div><b>${s.best_streak || 0}</b><span>meilleure série<br>(actuelle : ${s.streak || 0})</span></div></div>
      <div class="card kpi"><div class="kico">🏆</div><div><b>${s.best_rating || s.rating}</b><span>meilleur niveau</span></div></div>
      <div class="card kpi"><div class="kico">🧩</div><div><b>${s.puzzles_in_db}</b><span>problèmes en base</span></div></div>
    </div>
    <div class="card stcard"><div class="st-label">Niveau par type de problème</div>
      ${rated || `<div class="nochart">Pas encore assez de données : il faut au moins 3 problèmes d'un même type.</div>`}
      <div class="st-note">Estimation d'après tes résultats, avec les thèmes de Lichess. Fiable à partir d'une dizaine de problèmes par type (lignes grisées : peu de données). Le trait blanc marque ton niveau global.</div></div>
    <div class="card stcard"><div class="st-label">Mes étoiles contre les bots <span class="st-pill">${totalStars}/${(BOTS.length - 1) * 3}</span></div>
      <div class="botstats">${BOTS.filter((b) => !b.human).map((b) => `<div class="bs"><div class="bs-av">${avatarSvg(b.av)}</div><b>${esc(b.name)}</b><small>${esc(b.elo)}</small><span class="stars sm">${starsHtml(stars[b.name] || 0)}</span></div>`).join("")}</div></div>`;
  $("#st-range").onclick = (e) => { const b = e.target.closest("button"); if (!b) return; statsRange = +b.dataset.n; loadStats(); };
  const svg = $("#rc");
  if (svg && pts.length > 1) {
    const upd = (cx) => {
      const r = svg.getBoundingClientRect(), W = 340, L = 38, Rr = 12, f = Math.max(0, Math.min(1, ((cx - r.left) / r.width) * W - L) / (W - L - Rr));
      const i = Math.round(f * (pts.length - 1)), lo = Math.min(...pts.map((p) => p.r)), hi = Math.max(...pts.map((p) => p.r));
      const span = Math.max(80, hi - lo), a = lo - span * 0.18, b = hi + span * 0.18, px = L + (i / (pts.length - 1)) * (W - L - Rr), py = 14 + (1 - (pts[i].r - a) / (b - a)) * (168 - 14 - 24);
      for (const id of ["rc-h", "rc-d"]) { $("#" + id).setAttribute("cx", px); $("#" + id).setAttribute("cy", py); }
      $("#rc-v").setAttribute("x1", px); $("#rc-v").setAttribute("x2", px);
      $("#st-val").textContent = pts[i].r; $("#st-delta").textContent = ""; $("#st-sub").textContent = pts[i].ts ? monthFr(pts[i].ts) + (pts[i].s ? " · réussi" : " · raté") : "";
    };
    svg.addEventListener("pointerdown", (e) => { svg.setPointerCapture(e.pointerId); upd(e.clientX); });
    svg.addEventListener("pointermove", (e) => { if (e.buttons || e.pointerType === "touch") upd(e.clientX); });
    svg.addEventListener("pointerup", () => loadStats());
  }
}

/* ---------- Init ---------- */
const board = new Board($("#board"), (uci) => (tab === "play" ? game.onMove(uci) : tab === "analysis" ? analysis.onMove(uci) : puzzle.onMove(uci)));
board.onPremove = (from, to) => { if (tab === "play") game.setPremove(from, to); };
board.onPremoveCancel = () => { if (tab === "play") game.clearPremove(); };
$("#coach-av").innerHTML = avatarSvg(COACH_AV);
$("#seg-white").innerHTML = pieceSvg("K"); $("#seg-black").innerHTML = pieceSvg("k");
$("#seg-random").innerHTML = '<svg viewBox="0 0 45 45"><circle cx="22.5" cy="22.5" r="16" fill="#fff"/><path d="M22.5 6.5a16 16 0 0 1 0 32z" fill="#222"/><circle cx="22.5" cy="22.5" r="16" fill="none" stroke="#777" stroke-width="2"/></svg>';
$("#bl-seg-white").innerHTML = pieceSvg("K"); $("#bl-seg-black").innerHTML = pieceSvg("k");
$("#bl-seg-random").innerHTML = $("#seg-random").innerHTML;
game.loadPrefs(); game.renderPicker(); game.showPanel();
blind.loadPrefs(); blind.renderPicker();
api("/api/info").then((i) => { $("#engine-info").textContent = "Moteur : " + i.engine; });
game.preview().catch((e) => msg(e.message, "bad"));
