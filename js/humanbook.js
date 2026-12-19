// Livre d'ouvertures « humain » : coups réellement joués par des joueurs de chaque tranche d'Elo (parties Lichess).
// Fichier data/humanbook.json, produit par outils/build_human_book.py. S'il est absent, le bot utilise seulement le moteur.
let bookP = null;
const load = () => bookP || (bookP = fetch(new URL("../data/humanbook.json", import.meta.url))
  .then((r) => (r.ok ? r.json() : null)).catch(() => null));

// Clé de position : placement, trait, roques (sans la case en passant).
export const keyOf = (fen) => fen.split(" ").slice(0, 3).join(" ");

// Renvoie un coup UCI tiré au sort selon la fréquence chez les joueurs de ce niveau, ou null si la position n'est plus dans le livre.
export async function bookMove(fen, lichessElo, legal) {
  const d = await load();
  if (!d || !d.bands || !d.b) return null;
  let band = d.bands[0];
  for (const b of d.bands) if (Math.abs(b - lichessElo) < Math.abs(band - lichessElo)) band = b;
  const e = d.b[band] && d.b[band][keyOf(fen)];
  if (!e) return null;
  const opts = e.split(" ").map((t) => { const [u, n] = t.split(":"); return [u, +n]; }).filter(([u]) => legal.includes(u));
  if (!opts.length) return null;
  let r = Math.random() * opts.reduce((a, [, n]) => a + n, 0);
  for (const [u, n] of opts) if ((r -= n) <= 0) return u;
  return opts[opts.length - 1][0];
}
