// Stockfish (WebAssembly, version "lite" mono-thread) piloté via le protocole UCI dans un Worker.
// Niveaux des bots. Sous ~2000, Stockfish seul est trop fort même « bridé » : on le fait chercher peu profondément sur
// plusieurs lignes (MultiPV) puis on choisit un coup au hasard pondéré par sa qualité (temp = tolérance en centipions),
// avec une probabilité rnd de jouer un coup totalement aléatoire. Au-dessus, on utilise le mode « UCI_Elo ».
export const LEVELS = [
  { name: "1 - Bébé (~400)", elo: 400, depth: 1, mpv: 10, temp: 700, rnd: 0.55 },
  { name: "2 - Débutant (~800)", elo: 800, depth: 1, mpv: 8, temp: 300, rnd: 0.3 },
  { name: "3 - Novice (~1000)", elo: 1000, depth: 2, mpv: 7, temp: 180, rnd: 0.15 },
  { name: "4 - Intermédiaire (~1200)", elo: 1200, depth: 3, mpv: 6, temp: 135, rnd: 0.1 },
  { name: "5 - Joueur occasionnel (~1350)", elo: 1350, depth: 3, mpv: 6, temp: 105, rnd: 0.07 },
  { name: "6 - Amateur (~1500)", elo: 1500, depth: 4, mpv: 5, temp: 75, rnd: 0.03 },
  { name: "7 - Club (~1700)", elo: 1700, depth: 5, mpv: 4, temp: 45, rnd: 0 },
  { name: "8 - Confirmé (~1900)", elo: 1900, depth: 6, mpv: 3, temp: 38, rnd: 0 },
  { name: "9 - Expert (~2200)", elo: 2200 },
  { name: "10 - Candidat (~2400)", elo: 2400 },
  { name: "11 - Maître (~2600)", elo: 2600 },
  { name: "12 - Maximum", elo: 3190 },
];

const FULL = { "UCI_LimitStrength": "false", "Skill Level": 20 };

class Stockfish {
  constructor() { this.worker = null; this.ready = null; this.queue = Promise.resolve(); this.waiters = []; }

  start() {
    if (this.ready) return this.ready;
    this.ready = new Promise((resolve, reject) => {
      let w;
      try { w = new Worker(new URL("../lib/stockfish-19-lite-single.js", import.meta.url)); }
      catch (e) { return reject(e); }
      this.worker = w;
      w.onmessage = (e) => this.onLine(String(e.data));
      w.onerror = () => { this.reset(); reject(new Error("Stockfish n'a pas pu démarrer")); };
      w.postMessage("uci");
      this.until((l) => l === "uciok", 20000).then(() => {
        w.postMessage("setoption name Threads value 1");
        w.postMessage("setoption name Hash value 16");
        resolve();
      }, reject);
    });
    this.ready.catch(() => this.reset());
    return this.ready;
  }

  reset() {
    try { this.worker && this.worker.terminate(); } catch (_) {}
    this.worker = null; this.ready = null; this.waiters = [];
  }

  onLine(line) {
    for (const w of [...this.waiters]) if (w.pred(line)) { this.waiters.splice(this.waiters.indexOf(w), 1); clearTimeout(w.t); w.res(line); }
    for (const l of this.listeners || []) l(line);
  }

  until(pred, ms = 15000) {
    return new Promise((res, rej) => {
      const w = { pred, res, t: setTimeout(() => { this.waiters = this.waiters.filter((x) => x !== w); rej(new Error("Stockfish ne répond pas")); }, ms) };
      this.waiters.push(w);
    });
  }

  send(cmd) { this.worker.postMessage(cmd); }

  // Une recherche à la fois : (fen, options UCI, commande "go ...") -> { best, cp (point de vue du trait), mate }
  search(fen, options, go) {
    const job = this.queue.then(() => this.start()).then(async () => {
      try {
        for (const [k, v] of Object.entries({ MultiPV: 1, ...options })) this.send(`setoption name ${k} value ${v}`);
        this.send("ucinewgame");
        this.send("isready");
        await this.until((l) => l === "readyok");
        this.send("position fen " + fen);
        let info = null, info2 = null; const lines = new Map();
        this.listeners = [(l) => {
          if (!l.startsWith("info") || !/ score (cp|mate) /.test(l)) return;
          if (/ multipv 2 /.test(l)) info2 = l; else if (!/ multipv [3-9]/.test(l)) info = l;
          const k = +((l.match(/ multipv (\d+)/) || [])[1] || 1), mv = (l.match(/ pv (\S+)/) || [])[1], m = l.match(/score (cp|mate) (-?\d+)/);
          if (mv && m) { const n = parseInt(m[2], 10); lines.set(k, { move: mv, cp: m[1] === "cp" ? n : (n > 0 ? 10000 - n : -10000 - n) }); }
        }];
        const waitBest = this.until((l) => l.startsWith("bestmove"), 30000);
        this.send(go);
        const bm = await waitBest;
        this.listeners = [];
        const best = bm.split(" ")[1];
        const out = { best: best && best !== "(none)" ? best : null, cp: 0, lines: [...lines.values()] };
        if (info) {
          const m = info.match(/score (cp|mate) (-?\d+)/);
          const n = parseInt(m[2], 10);
          out.cp = m[1] === "cp" ? n : (n > 0 ? 10000 - n : -10000 - n);
          const pv = info.match(/ pv (\S+)/);
          out.pv = pv ? pv[1] : null;
        }
        if (info2) {
          const m2 = info2.match(/score (cp|mate) (-?\d+)/), n2 = parseInt(m2[2], 10);
          out.cp2 = m2[1] === "cp" ? n2 : (n2 > 0 ? 10000 - n2 : -10000 - n2);
        }
        return out;
      } catch (e) { this.reset(); throw e; }
    });
    this.queue = job.catch(() => {});
    return job;
  }

  async botMove(fen, level, legal = []) {
    const cfg = LEVELS[Math.max(0, Math.min(LEVELS.length - 1, level))];
    if (cfg.depth) {   // niveaux faibles : recherche courte + choix pondéré
      if (legal.length && Math.random() < cfg.rnd) return { best: legal[Math.floor(Math.random() * legal.length)], cp: 0 };
      const r = await this.search(fen, { "Skill Level": 20, "UCI_LimitStrength": "false", MultiPV: cfg.mpv }, `go depth ${cfg.depth}`);
      const ls = (r.lines || []).filter((x) => x.move);
      if (ls.length < 2) return r;
      const top = Math.max(...ls.map((x) => x.cp));
      const w = ls.map((x) => Math.exp(-Math.min(1500, top - x.cp) / cfg.temp));
      let u = Math.random() * w.reduce((a, b) => a + b, 0), k = 0;
      while (k < w.length - 1 && (u -= w[k]) > 0) k++;
      return { best: ls[k].move, cp: ls[k].cp };
    }
    if (cfg.elo >= 3190) return this.search(fen, FULL, "go movetime 400");
    const elo = Math.max(1320, Math.min(3190, cfg.elo));
    return this.search(fen, { "Skill Level": 20, "UCI_LimitStrength": "true", "UCI_Elo": elo }, "go movetime 400");
  }

  // Évaluation en centipions, du point de vue du camp au trait.
  analyse(fen, ms = 200) { return this.search(fen, { ...FULL, MultiPV: 2 }, `go movetime ${ms}`); }
}

export const stockfish = new Stockfish();
