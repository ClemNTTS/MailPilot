# Développer MailPilot

Ce guide décrit le travail à partir des sources. Pour installer une version publiée,
voir [installation.md](installation.md).

## Prérequis

- Docker Desktop avec Docker Compose ;
- Node.js 22 pour le développement frontend hors Docker ;
- [`uv`](https://docs.astral.sh/uv/) pour toute commande Python hors Docker.

Python doit toujours être lancé avec `uv run`. Aucun environnement `pip` manuel n’est nécessaire.

## Démarrage local

1. Copier `.env.example` vers `.env`.
2. Générer des secrets forts :

   ```powershell
   uv run python -c "import secrets; print(secrets.token_urlsafe(48))"
   uv run python -c "from cryptography.fernet import Fernet; print(Fernet.generate_key().decode())"
   ```

3. Renseigner `SECRET_KEY` et `FERNET_KEY`. Le moteur d’IA se choisit ensuite dans l’application.
4. Lancer :

   ```powershell
   docker compose up --build
   ```

5. Ouvrir :

   - application : <http://localhost:3000/login> ;
   - OpenAPI : <http://localhost:8000/docs> ;
   - Mailpit : <http://localhost:8025> ;
   - console MinIO : <http://localhost:9001>.

Le compte de démonstration initial est `admin@demo.mailpilot.fr` / `ChangeMe123!`. Changez ce mot de passe avant tout environnement partagé.

ClamAV est optionnel :

```powershell
docker compose --profile security up --build
```

## Migrations

Depuis `backend` :

```powershell
uv run alembic upgrade head
uv run alembic revision --autogenerate -m "description"
uv run alembic downgrade -1
```

Le conteneur API applique `alembic upgrade head` au démarrage.

La migration `0001` crée les tables à partir des modèles du moment : une installation
neuve reçoit donc d’emblée les colonnes et index des migrations suivantes. Une migration
doit vérifier ce qui existe avant de créer ou de retirer (voir `0047`), sans quoi elle
échoue sur une base neuve. Le test `tests/test_postgres.py` le contrôle : chaîne
complète sur une base vide, retour à zéro, puis comparaison du schéma aux modèles.

## Qualité et tests

Backend :

```powershell
cd backend
uv run --extra dev pytest -q
uv run --extra dev ruff check app tests
uv run --extra dev mypy app
```

Ces tests tournent sur SQLite en mémoire. Toute la suite tourne aussi sur PostgreSQL
quand `TEST_DATABASE_URL` désigne une base jetable : la fixture `database_engine`, seule
façon pour un test d’obtenir une base, donne alors PostgreSQL, au schéma construit par
les migrations (`tests/conftest.py`). La suite se termine sur le nombre de tests qui ont
ouvert une connexion PostgreSQL et échoue s’il en manque un. La CI le fait à chaque
modification. C’est là qu’échoue ce que SQLite laisse passer, une référence vers une
ligne absente par exemple. Comptez vingt minutes sous Docker Desktop :

```powershell
docker run -d --name mailpilot-pgtest -e POSTGRES_PASSWORD=test -p 127.0.0.1:15432:5432 pgvector/pgvector:pg16
$env:TEST_DATABASE_URL = "postgresql+psycopg://postgres:test@127.0.0.1:15432/postgres"
uv run --extra dev pytest -q
```

Les tables de cette base sont vidées avant chaque test : ne visez jamais une vraie base.
`-m postgres` limite la passe aux tests écrits pour PostgreSQL (migrations, recherche
vectorielle).

Frontend :

```powershell
cd frontend
npm ci
npm run lint
npm test
npm run build
npm run test:e2e
```

Playwright attend l’application sur `http://localhost:3000`. La suite vérifie toutes les pages principales, les erreurs console, la création d’un type, l’ajout d’un champ, l’assistant mail, la recherche dossier et le RAG.

## Types de l’API côté interface

`frontend/openapi.json` est le contrat que déclare le serveur, `frontend/lib/api-schema.ts`
les types TypeScript qui en sont générés (`openapi-typescript`). Les deux sont dans le
dépôt et la CI refuse une modification qui les laisse en retard. Après un changement de
route ou de modèle :

```powershell
uv run --directory backend python -m app.openapi_export > frontend/openapi.json
npm --prefix frontend run api:types
```

Sous Windows PowerShell 5, la redirection `>` écrit en UTF-16 : lancez la première
commande depuis Git Bash ou PowerShell 7.

## Appels à l’API

Un écran appelle le serveur par `api.get/post/put/patch/delete` (`frontend/app/api.ts`) :
`api.get("/api/v1/cases/{case_id}", { path: { case_id } })`. La route, ses paramètres, son
corps et sa réponse sont typés par le contrat ; un écran n’écrit donc aucun type de réponse.
Pour nommer un type, un alias suffit : `type Detail = components["schemas"]["CaseDetail"]`.
Si le contrat est trop vague pour l’écran, corrigez le modèle Pydantic de la route, puis
régénérez les types (commandes ci-dessus) ; `npm run api:check` vérifie qu’ils sont à jour.
Un champ de réponse qui a une valeur par défaut porte `model_config = ANSWER`
(`backend/app/schemas.py`), sinon il est généré optionnel.

Aucun appel ne reçoit de type écrit à la main ; cette commande doit afficher `0` :

```bash
grep -rnE "apiJson<|apiList<|api\.(get|post|put|patch|delete)<" frontend/app frontend/components frontend/lib --include=*.ts --include=*.tsx | wc -l
```

## Mise à jour d’une installation existante

Le job `upgrade` de la CI installe la dernière version publiée, y charge les exemples,
puis remplace le fichier Compose et les images par ceux du commit. L’empreinte de
l’installation (`python -m app.fingerprint` : lignes par table, documents relus et
contrôlés, secrets déchiffrés) doit être identique avant et après. Une migration qui perd
ou altère des données existantes fait donc échouer la CI.

## Publier une version

Une étiquette `vX.Y.Z` poussée sur le dépôt publie les images et le fichier d’installation
(`.github/workflows/release.yml`). Rien n’est construit tant que la CI n’est pas verte sur le
commit étiqueté : une CI en cours est attendue, une CI en échec arrête la publication.
Pour le vérifier avant de poser l’étiquette :

```powershell
bash .github/scripts/require-green-ci.sh ClemNTTS/MailPilot (git rev-parse HEAD) 0
```
