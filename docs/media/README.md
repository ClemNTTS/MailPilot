# Captures du README

Images et vidéo produites sur une installation chargée avec la démonstration
(`python -m app.demo`), depuis `frontend/` :

```bash
MAILPILOT_URL=http://localhost:3000 MAILPILOT_PASSWORD=... node scripts/capture-readme.mjs
```

Le script écrit les PNG et `walkthrough.webm`. Conversion :

```bash
ffmpeg -y -i walkthrough.webm -c:v libx264 -pix_fmt yuv420p -crf 26 -movflags +faststart walkthrough.mp4
ffmpeg -y -i walkthrough.webm -vf "fps=8,scale=960:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=96[p];[b][p]paletteuse=dither=bayer:bayer_scale=4" walkthrough.gif
```

Toutes les données affichées sont fictives.
