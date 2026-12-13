// Outils autour de chess.js : états de partie, coups UCI, cases pour les pré-coups.
import { Chess } from "../lib/chess.js";
export { Chess };

export const START_FEN = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
export const uciOf = (m) => m.from + m.to + (m.promotion || "");

export function board(fen) {
  try { return new Chess(fen); } catch (_) { return null; }
}

export function state(ch) {
  let result = null;
  if (ch.isCheckmate()) result = "checkmate";
  else if (ch.isStalemate()) result = "stalemate";
  else if (ch.isInsufficientMaterial() || ch.isDrawByFiftyMoves() || ch.isThreefoldRepetition()) result = "draw";
  return {
    fen: ch.fen(), turn: ch.turn() === "w" ? "white" : "black",
    legal: ch.moves({ verbose: true }).map(uciOf), check: ch.inCheck(), result,
  };
}

// Joue un coup donné en UCI ; renvoie le coup (avec .san) ou null s'il est illégal.
export function playUci(ch, uci) {
  const mv = ch.moves({ verbose: true }).find((m) => uciOf(m) === uci);
  if (!mv) return null;
  return ch.move({ from: mv.from, to: mv.to, promotion: mv.promotion });
}

export function sanOf(ch, uci) {
  const mv = ch.moves({ verbose: true }).find((m) => uciOf(m) === uci);
  return mv ? mv.san : null;
}

// ----- Pré-coups : cases atteignables par chaque pièce d'une couleur, comme si c'était son tour -----
const N = [[1, 2], [2, 1], [2, -1], [1, -2], [-1, -2], [-2, -1], [-2, 1], [-1, 2]];
const K = [[1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1]];
const DIAG = [[1, 1], [1, -1], [-1, 1], [-1, -1]], ORTHO = [[1, 0], [-1, 0], [0, 1], [0, -1]];

export function premoves(fen, color) {
  const ch = new Chess(fen), grid = ch.board();   // grid[0] = rang 8
  const at = (f, r) => (f < 0 || f > 7 || r < 0 || r > 7 ? undefined : grid[7 - r][f]);
  const name = (f, r) => "abcdefgh"[f] + (r + 1);
  const out = {}, c = color === "white" ? "w" : "b";
  for (let r = 0; r < 8; r++) for (let f = 0; f < 8; f++) {
    const p = at(f, r);
    if (!p || p.color !== c) continue;
    const t = new Set();
    const step = (df, dr) => { const a = f + df, b = r + dr; if (a >= 0 && a < 8 && b >= 0 && b < 8) t.add(name(a, b)); };
    const slide = (dirs) => { for (const [df, dr] of dirs) { let a = f + df, b = r + dr; while (a >= 0 && a < 8 && b >= 0 && b < 8) { t.add(name(a, b)); if (at(a, b)) break; a += df; b += dr; } } };
    switch (p.type) {
      case "n": N.forEach(([a, b]) => step(a, b)); break;
      case "k": K.forEach(([a, b]) => step(a, b)); if (f === 4 && r === (c === "w" ? 0 : 7)) { t.add(name(6, r)); t.add(name(2, r)); } break;
      case "b": slide(DIAG); break;
      case "r": slide(ORTHO); break;
      case "q": slide(DIAG); slide(ORTHO); break;
      case "p": {
        const d = c === "w" ? 1 : -1;
        step(-1, d); step(1, d); step(0, d);
        if (r === (c === "w" ? 1 : 6)) step(0, 2 * d);
        break;
      }
    }
    t.delete(name(f, r));
    out[name(f, r)] = [...t].sort();
  }
  return out;
}
