# Échecs local — version téléphone (PWA)

Appli 100 % autonome : bots (Stockfish intégré), problèmes, analyse, jeu à l'aveugle, pré-coups.
Une fois installée sur l'iPhone, elle marche sans internet, et tes données restent dans le téléphone.

## 1. Mettre tes 50 000 problèmes (1 minute)
Le dossier `data/` contient seulement 80 problèmes d'exemple.
1. Copie `outils/export_puzzles.py` dans le dossier de ton ancienne appli (à côté de `data.db`).
2. Lance `python export_puzzles.py` : il crée `puzzles.json`.
3. Remplace `data/puzzles.json` de ce dossier par ce nouveau fichier.

## 2. Mettre le dossier sur GitHub
1. Sur github.com : **New repository**, nom `echecs`, **Public**, puis Create.
2. **uploading an existing file** : glisse TOUT le contenu de ce dossier (fichiers ET dossiers `icons`, `js`, `lib`, `data`) dans la page, puis **Commit changes**.
   Vérifie que `index.html` est bien à la racine du dépôt (pas dans un sous-dossier).
3. **Settings → Pages → Build and deployment** : Source = *Deploy from a branch*, Branch = `main` / `(root)`, **Save**.
4. Attends 1 à 2 minutes : l'adresse `https://TON-PSEUDO.github.io/echecs/` s'affiche en haut de la page.

## 3. Installer sur l'iPhone
1. Ouvre cette adresse dans **Safari** (pas Chrome).
2. Bouton **Partager** → **Sur l'écran d'accueil** → Ajouter.
3. Lance l'appli depuis l'icône (1re ouverture avec internet : ~10 Mo à télécharger, ensuite plus besoin).

Important : joue toujours depuis l'icône. Safari et l'icône ont chacun leur propre mémoire (parties, niveau).

## Mises à jour
Remplace les fichiers modifiés sur GitHub. L'appli se met à jour en arrière-plan : ferme-la complètement et rouvre-la (parfois deux fois).

## Notes
- Moteur : Stockfish 19 « lite » (GPLv3), fichiers dans `lib/`. Pièces : cburnett (Lichess).
- Les niveaux des bots (800, 1350…) sont des estimations, pas les Elo de chess.com.
- Données (niveau aux problèmes, parties) : locales à l'appareil ; l'export/import vers le PC viendra ensuite.
