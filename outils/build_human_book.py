"""
Fabrique le « livre humain » (data/humanbook.json) à partir des parties classées de Lichess.

Pour chaque tranche d'Elo, on compte les coups réellement joués dans les premiers coups d'une partie.
Chaque coup est rangé selon l'Elo du joueur qui l'a joué.

Installation (une seule fois) :   pip install python-chess zstandard
Utilisation (en lisant en direct, sans tout télécharger) :
    python build_human_book.py
    python build_human_book.py --games 1500000 --min 25
Ou à partir d'un fichier déjà téléchargé (.pgn ou .pgn.zst) :
    python build_human_book.py chemin/vers/lichess_db_standard_rated_2023-01.pgn.zst

Puis déposer data/humanbook.json dans le dossier "data" du dépôt GitHub.
"""
import argparse, io, json, re, sys, time, urllib.request
from collections import defaultdict
import chess

URL = "https://database.lichess.org/standard/lichess_db_standard_rated_2023-01.pgn.zst"
BANDS = list(range(600, 2401, 200))      # centres des tranches (Elo Lichess) : 600, 800, ... 2400
TAG = re.compile(r'^\[(\w+) "(.*)"\]')
MOVENUM = re.compile(r"\d+\.(\.\.)?")


def open_stream(src):
    if src is None:
        print("Lecture en direct :", URL, "(arrêt automatique après le nombre de parties demandé)")
        raw = urllib.request.urlopen(urllib.request.Request(URL, headers={"User-Agent": "chess-pwa-book"}))
    else:
        raw = open(src, "rb")
    if (src or URL).endswith(".zst"):
        import zstandard
        raw = zstandard.ZstdDecompressor().stream_reader(raw)
    return io.TextIOWrapper(raw, encoding="utf-8", errors="replace")


def band_of(elo):
    return min(BANDS, key=lambda b: abs(b - elo)) if 500 <= elo <= 2500 else None


def games(stream):
    """Produit (tags, liste de coups SAN) pour chaque partie."""
    tags, mv = {}, []
    for line in stream:
        line = line.strip()
        if not line:
            continue
        m = TAG.match(line)
        if m:
            if mv:
                yield tags, mv
                tags, mv = {}, []
            tags[m.group(1)] = m.group(2)
        else:
            text = re.sub(r"\{[^}]*\}", " ", line)
            for t in text.split():
                if t in ("1-0", "0-1", "1/2-1/2", "*") or MOVENUM.fullmatch(t) or t.startswith("$"):
                    continue
                t = MOVENUM.sub("", t)
                if t:
                    mv.append(t)
    if mv:
        yield tags, mv


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("fichier", nargs="?")
    ap.add_argument("--games", type=int, default=1500000, help="nombre de parties à lire")
    ap.add_argument("--plies", type=int, default=24, help="nombre de demi-coups gardés (24 = 12 coups)")
    ap.add_argument("--min", type=int, default=25, help="une position doit avoir été vue au moins ce nombre de fois")
    ap.add_argument("--share", type=float, default=0.02, help="on ignore les coups joués dans moins de ce %% des cas")
    ap.add_argument("--out", default="humanbook.json")
    a = ap.parse_args()

    cnt = {b: defaultdict(lambda: defaultdict(int)) for b in BANDS}   # bande -> position -> coup -> n
    n = used = 0
    t0 = time.time()
    for tags, mv in games(open_stream(a.fichier)):
        n += 1
        if n > a.games:
            break
        if n % 20000 == 0:
            print(f"  {n:,} parties lues, {used:,} utilisées ({time.time()-t0:.0f} s)", flush=True)
        ev = tags.get("Event", "")
        if "Bullet" in ev or "Rated" not in ev or "Variant" in tags and tags["Variant"] != "Standard":
            continue
        try:
            we, be = int(tags["WhiteElo"]), int(tags["BlackElo"])
        except (KeyError, ValueError):
            continue
        if abs(we - be) > 300:      # parties très déséquilibrées : peu représentatives
            continue
        bb = chess.Board()
        ok = False
        for i, san in enumerate(mv[: a.plies]):
            who = band_of(we if i % 2 == 0 else be)
            try:
                m = bb.parse_san(san)
            except ValueError:
                break
            if who is not None:
                key = " ".join(bb.fen().split(" ")[:3])
                cnt[who][key][m.uci()] += 1
            bb.push(m)
            ok = True
        used += ok
    book = {}
    total = 0
    for b in BANDS:
        d = {}
        for key, moves in cnt[b].items():
            tot = sum(moves.values())
            if tot < a.min:
                continue
            keep = [(u, c) for u, c in moves.items() if c / tot >= a.share]
            if keep:
                d[key] = " ".join(f"{u}:{c}" for u, c in sorted(keep, key=lambda x: -x[1]))
        book[str(b)] = d
        total += len(d)
        print(f"  tranche {b}: {len(d):,} positions")
    with open(a.out, "w", encoding="utf-8") as f:
        json.dump({"v": 1, "bands": BANDS, "plies": a.plies, "b": book}, f, separators=(",", ":"))
    import os
    print(f"Fichier écrit : {a.out} ({os.path.getsize(a.out)/1e6:.1f} Mo, {total:,} positions)")


if __name__ == "__main__":
    main()
