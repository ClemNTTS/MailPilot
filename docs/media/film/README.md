# Film de présentation

Le MP4 et le GIF produits ne sont pas gardés dans le dépôt (12 Mo) : ils se régénèrent
avec les commandes ci-dessous, et se joignent à une version publiée.

Le film de présentation (45 secondes) est une page web : `film.html` dessine la
scène (1920 × 1080) pour n’importe quel instant `t`, grâce à la fonction `seek(t)`. Rien
n’y bouge tout seul ; chaque image se rend donc à l’identique, autant de fois qu’on veut.

| Fichier | Rôle |
|---|---|
| `film.html` | Les sept plans, leurs textes et leur minutage (`SCENES`). |
| `render.cjs` | Rend le storyboard ou les 1 350 images avec Playwright. |
| `music.cjs` | Écrit la musique : un accord par plan, une pulsation, un souffle avant chaque changement de plan. |
| `shots/` | Captures de l’application, prises sur une installation neuve chargée avec la démo. |
| `geist.woff2`, `geist-mono.woff2` | Les polices de l’application. |

## Rendre le film

Depuis la racine du dépôt, avec les dépendances du front installées (`npm ci` dans
`frontend/`) et `ffmpeg` dans le chemin :

```bash
export NODE_PATH="$PWD/frontend/node_modules"

# Une image par plan, pour relire les textes et les cadrages
node docs/media/film/render.cjs storyboard /tmp/film-storyboard

# Toutes les images, la musique, puis le MP4
node docs/media/film/render.cjs frames /tmp/film-frames
node docs/media/film/music.cjs /tmp/film-music.wav
ffmpeg -y -framerate 30 -i /tmp/film-frames/f%05d.jpg -i /tmp/film-music.wav -c:v libx264 \
  -pix_fmt yuv420p -crf 21 -preset slow -c:a aac -b:a 192k -shortest -movflags +faststart \
  docs/media/mailpilot-film.mp4
```

Le GIF du README reprend dix secondes du film : le problème, la lecture d’un e-mail, le
contrôle qui renvoie la décision à une personne, puis la signature.

```bash
ffmpeg -y -i docs/media/mailpilot-film.mp4 -filter_complex \
  "[0:v]trim=3.6:5.6,setpts=PTS-STARTPTS[a];[0:v]trim=8.4:11.4,setpts=PTS-STARTPTS[b];[0:v]trim=18.4:20.4,setpts=PTS-STARTPTS[c];[0:v]trim=42:45,setpts=PTS-STARTPTS[d];[a][b][c][d]concat=n=4,fps=12,scale=900:-1:flags=lanczos,split[x][y];[x]palettegen=max_colors=128[p];[y][p]paletteuse=dither=bayer:bayer_scale=4" \
  docs/media/mailpilot-film.gif
```

La musique est synthétisée par le script, sans échantillon ni morceau tiers : elle suit le
minutage des plans (`CUTS`) et se remplace par n’importe quelle piste de 45 secondes.

## Changer un plan

- **Un texte** : il est dans `film.html`, dans la balise `<p class="caption">` du plan.
- **Un minutage** : la table `SCENES` donne le début et la fin de chaque plan, en secondes ;
  reportez-le dans `CUTS`, dans `music.cjs`.
- **Une capture** : remplacez le fichier dans `shots/` par une image de même taille
  (les fiches dossier font 1600 × 1300 points, capturées en densité 2).

Les captures ne montrent que les données de la démo. Les deux connecteurs du plan
« Livrables » ont été créés pour la prise de vue, vers des adresses en `.example` :
la démo n’en contient pas.
