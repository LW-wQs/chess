// Stockfish (WebAssembly, version "lite" mono-thread) piloté via le protocole UCI dans un Worker.
export const LEVELS = [
  { name: "1 - Débutant", elo: null },
  { name: "2 - Novice (~1350)", elo: 1350 },
  { name: "3 - Amateur (~1500)", elo: 1500 },
  { name: "4 - Club (~1700)", elo: 1700 },
  { name: "5 - Confirmé (~1900)", elo: 1900 },
  { name: "6 - Expert (~2200)", elo: 2200 },
  { name: "7 - Maître (~2600)", elo: 2600 },
  { name: "8 - Maximum", elo: 3190 },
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
        let info = null, info2 = null;
        this.listeners = [(l) => {
          if (!l.startsWith("info") || !/ score (cp|mate) /.test(l)) return;
          if (/ multipv 2 /.test(l)) info2 = l; else if (!/ multipv [3-9]/.test(l)) info = l;
        }];
        const waitBest = this.until((l) => l.startsWith("bestmove"), 30000);
        this.send(go);
        const bm = await waitBest;
        this.listeners = [];
        const best = bm.split(" ")[1];
        const out = { best: best && best !== "(none)" ? best : null, cp: 0 };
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

  botMove(fen, level) {
    const cfg = LEVELS[Math.max(0, Math.min(LEVELS.length - 1, level))];
    if (cfg.elo === null) return this.search(fen, { "Skill Level": 0, "UCI_LimitStrength": "false" }, "go depth 1");
    if (cfg.elo >= 3190) return this.search(fen, FULL, "go movetime 400");
    const elo = Math.max(1320, Math.min(3190, cfg.elo));
    return this.search(fen, { "Skill Level": 20, "UCI_LimitStrength": "true", "UCI_Elo": elo }, "go movetime 400");
  }

  // Évaluation en centipions, du point de vue du camp au trait.
  analyse(fen, ms = 200) { return this.search(fen, { ...FULL, MultiPV: 2 }, `go movetime ${ms}`); }
}

export const stockfish = new Stockfish();
