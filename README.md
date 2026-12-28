# MailPilot

**Chaque e-mail devient un dossier contrôlé, sans ressaisie.** MailPilot lit les e-mails
entrants et leurs pièces jointes, en extrait les champs attendus avec leur source, les
contrôle, relance l’expéditeur s’il manque une pièce, et rend la décision à une personne
dès qu’un doute subsiste.

[Read this in English](README.en.md)

![Au premier lancement, MailPilot propose deux étapes et un essai facultatif : choisir le moteur d’IA, voir des exemples, connecter une boîte e-mail](docs/media/getting-started.png)

## Ce que fait le produit

Le parcours de référence est le référencement d’un fournisseur ; quatorze parcours
sont fournis dans un catalogue (factures, notes de frais, sinistres, candidatures…).

1. **Réception.** Une boîte IMAP, Gmail ou Microsoft 365 est relevée toutes les cinq
   minutes. Une réponse rejoint le dossier déjà ouvert, jamais un nouveau. Une boîte
   peut ouvrir plusieurs types de dossier : le moteur d’IA choisit, et s’il n’est pas
   assez sûr, une personne choisit avant toute lecture.
2. **Lecture.** Le moteur d’IA de votre choix extrait les champs du type de dossier.
   Chaque valeur garde son origine : e-mail ou pièce jointe, page, extrait, confiance.
3. **Contrôle.** Des règles déterministes (IBAN, SIREN, cohérence entre champs) passent
   avant le modèle. Un contrôle en alerte arrête le dossier dans « À traiter ».
4. **Échange.** S’il manque une information, MailPilot la demande à l’expéditeur et
   complète le dossier à sa réponse. Un premier e-mail sans rapport avec le type est
   classé « Hors sujet » ; au cinquième e-mail reçu sans décision humaine, MailPilot
   cesse de répondre et confie la conversation à une personne.
5. **Sortie.** Le dossier remplit vos modèles Word, Excel et PowerPoint, et part vers
   vos autres outils par des connecteurs signés.

Tout est tracé dans un journal d’activité, et un administrateur règle lui-même qui voit,
qui corrige et qui décide (34 permissions, rôles personnalisés). Les comptes se créent
par invitation ou avec un mot de passe provisoire à changer dès la première connexion.

| Fiche dossier | Rôles et permissions |
|---|---|
| ![Fiche dossier](docs/media/case.png) | ![Droits d’un rôle](docs/media/roles.png) |
| **Interface en anglais** | **Liste des dossiers** |
| ![Fiche dossier en anglais](docs/media/case-english.png) | ![Liste des dossiers](docs/media/cases.png) |

## Essayer

Il faut Docker avec Compose 2.24 ou plus récent. Téléchargez `docker-compose.yml`
depuis la [dernière version](https://github.com/ClemNTTS/MailPilot/releases/latest),
puis, dans son dossier :

```bash
docker compose up -d
```

Ouvrez ensuite <http://localhost:3000>. Tout le reste se fait à l’écran : créer votre
compte, choisir le moteur d’IA, charger cinq dossiers d’exemple d’un bouton, connecter
votre boîte e-mail.

Sans moteur d’IA, MailPilot ne traite aucun de vos e-mails et le dit dans un bandeau.
Les exemples, eux, se voient sans moteur ni clé : le bouton « Voir les exemples sans IA »
les fait lire par des règles fixes, écrites pour ces six e-mails.

HTTPS, moteur local, sauvegarde, mise à jour et limites :
[docs/installation.md](docs/installation.md).

## Architecture

```text
Navigateur ── Next.js ──┐
                        ├── FastAPI ── PostgreSQL + pgvector
IMAP / SMTP / OAuth ────┘      │
                               ├── Redis ── worker et planificateur Celery
                               ├── MinIO ou stockage S3
                               ├── moteur d’IA : service hébergé ou Ollama local
                               └── ClamAV (optionnel)
```

| Partie | Technologies |
|---|---|
| Serveur | Python 3.12, FastAPI, SQLAlchemy, Alembic, Celery |
| Interface | Next.js 15, React 19, Tailwind 4, TanStack Query, shadcn/ui |
| Données | PostgreSQL 16 avec pgvector, Redis, stockage S3 |
| Livraison | deux images publiées, un seul fichier Compose, secrets générés au premier démarrage |

## Choix techniques

- **Un monolithe modulaire.** L’API et les workers partagent modèles et services ; les
  traitements longs sortent des requêtes HTTP. Un seul déploiement à comprendre.
- **Les règles avant le modèle.** Un IBAN se vérifie par calcul. Le modèle propose, les
  validateurs tranchent, et sa sortie JSON est validée avant d’être enregistrée.
- **Un pipeline persistant.** Chaque étape a sa clé d’idempotence et se relance seule,
  sans rejouer les précédentes.
- **Le contenu reçu n’est jamais une instruction.** Le texte d’un e-mail est transmis
  au modèle comme une donnée délimitée ; une tentative d’injection est signalée.
- **Une qualité mesurée.** L’extraction est évaluée sur des cas annotés, et la CI
  impose un plancher. Sur le parcours fournisseur, `qwen2.5:7b` en local atteint un
  F1 de 98,3 % ; `qwen2.5:3b` tombe à 65,4 % et accepte à tort 26,8 % des valeurs.
  Méthode et chiffres : [docs/evaluation.md](docs/evaluation.md).
- **Le français comme langue source.** Les écrans sont traduits par fichiers de
  messages ; les phrases du serveur le sont côté interface, sans changer l’API.
  Détail et limites : [docs/traduction.md](docs/traduction.md).

## Qualité

- 1 329 tests du serveur, lancés sur SQLite puis en entier sur PostgreSQL ; 260 tests
  unitaires de l’interface ; 21 scénarios Playwright, dont le premier lancement sur une
  installation neuve. Ces chiffres se retrouvent ainsi :

  ```bash
  uv run --directory backend --extra dev pytest --collect-only -q | tail -1
  cd frontend && npm test
  npx playwright test --list && npx playwright test --list --config playwright.first-run.config.ts
  ```
- La CI lance aussi l’analyse statique, l’audit des dépendances et une installation
  complète à partir du seul fichier Compose publié : premier compte, exemples, puis
  sauvegarde, suppression de tous les volumes et restauration comparée à l’original.

Commandes et conventions : [docs/developpement.md](docs/developpement.md).

## Limites

- **Une organisation par installation.** Les données sont cloisonnées par organisation
  dans le code et dans les tests, mais aucun écran ne crée une seconde organisation.
- **Sans moteur d’IA, seuls les exemples sont lus**, par des règles fixes qui ne savent
  lire qu’eux. Ce que vous voyez alors montre le parcours, pas la qualité de lecture
  d’un modèle sur votre courrier.
- **Mesuré pour un utilisateur, pas sous charge.** Sur 50 000 dossiers, le tableau de
  bord répond en 0,8 s et les listes en moins de 0,2 s
  ([docs/performance.md](docs/performance.md)) ; les appels simultanés ne sont pas mesurés.
- **Le choix du type par l’IA n’est pas mesuré.** Sur une boîte à plusieurs types, il
  est testé avec un moteur simulé, pas évalué sur des cas annotés comme l’extraction.
- **Seuls Gmail et Mailpit sont vérifiés de bout en bout.** Microsoft 365 est codé,
  pas éprouvé sur un vrai locataire.

## Documentation

| Document | Contenu |
|---|---|
| [docs/installation.md](docs/installation.md) | Installer, régler, mettre à jour, sauvegarder |
| [docs/feuille-de-route.md](docs/feuille-de-route.md) | Ce qui sépare cette version d’une 1.0.0, critère par critère |
| [docs/guide.md](docs/guide.md) | Chaque fonction : boîtes, OAuth, portail, bac à sable, catalogue, sécurité |
| [docs/architecture.md](docs/architecture.md) | Modèle de données, pipeline, ingestion, recherche dans les procédures |
| [docs/evaluation.md](docs/evaluation.md) | Mesure de l’extraction, jeux de cas, résultats par modèle |
| [docs/developpement.md](docs/developpement.md) | Lancer les sources, tests, migrations |
| [docs/performance.md](docs/performance.md) | Temps de réponse mesurés sur 50 000 dossiers |
| [docs/traduction.md](docs/traduction.md) | Fonctionnement des deux langues |
| [docs/adr/](docs/adr/README.md) | Trois décisions de conception : ce qui a été choisi, écarté, et ce que cela coûte |

## Licence

MailPilot est publié sous [licence MIT](LICENSE).
