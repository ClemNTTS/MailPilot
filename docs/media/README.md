# Captures du README

Images et vidéo produites sur une installation chargée avec la démonstration
(`python -m app.demo`, après avoir choisi un moteur d’IA), depuis `frontend/` :

```bash
MAILPILOT_URL=http://localhost:3000 MAILPILOT_PASSWORD=... node scripts/capture-readme.mjs
```

Le script écrit les PNG et `walkthrough.webm`. La vidéo et son GIF ne sont pas gardés dans
le dépôt (8 Mo). Conversion :

```bash
ffmpeg -y -i walkthrough.webm -c:v libx264 -pix_fmt yuv420p -crf 26 -movflags +faststart walkthrough.mp4
ffmpeg -y -i walkthrough.webm -vf "fps=6,scale=960:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=96[p];[b][p]paletteuse=dither=bayer:bayer_scale=4" walkthrough.gif
```

Le script ajoute un connecteur désactivé si l’installation n’en a aucun, puis crée et
supprime un type de dossier brouillon pour montrer le formulaire d’ajout de champ.

Toutes les données affichées sont fictives.
