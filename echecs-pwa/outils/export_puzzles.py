"""Exporte les problèmes de ton ancienne appli (data.db) vers puzzles.json pour la version téléphone.

Utilisation : copie ce fichier dans le dossier de ton ancienne appli (là où se trouve data.db),
puis lance :  python export_puzzles.py
Il crée puzzles.json à côté : copie-le dans le dossier data/ de la version téléphone.
"""
import json
import sqlite3
from pathlib import Path

db = Path(__file__).parent / "data.db"
if not db.exists():
    raise SystemExit("data.db introuvable : mets ce fichier dans le dossier de l'ancienne appli.")
rows = [list(r) for r in sqlite3.connect(db).execute("SELECT id, fen, moves, rating, themes FROM puzzles")]
out = Path(__file__).parent / "puzzles.json"
out.write_text(json.dumps(rows, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
print(f"{len(rows)} problèmes exportés dans {out} ({out.stat().st_size / 1e6:.1f} Mo)")
