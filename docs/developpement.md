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

## Qualité et tests

Backend :

```powershell
cd backend
uv run --extra dev pytest -q
uv run --extra dev ruff check app tests
uv run --extra dev mypy app
```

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
