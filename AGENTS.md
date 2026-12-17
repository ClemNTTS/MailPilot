# Repository Guidelines

## Project Structure & Module Organization

- `backend/app/`: API routers, domain services, workers, persistence, and security logic.
- `backend/tests/`: pytest suite; migrations are in `backend/alembic/versions/`.
- `frontend/app/`: App Router pages and layouts; reusable components are in `frontend/components/` and helpers in `frontend/lib/`.
- `frontend/e2e/`: Playwright end-to-end scenarios. Unit tests sit beside code as `*.test.ts` or `*.test.tsx`.
- `docs/`: architecture and feature documentation.
- `backend/app/demo/data/`: deterministic demo emails, attachments, and Office templates, shipped in the image; `sample-data/` describes the scenarios.

User-facing interface text is French. Keep source identifiers, data models, and API contracts in English.

## Build, Test, and Development Commands

Copy `.env.example` to `.env`, replace demo secrets, then run `docker compose up --build` for the full stack.

From `backend/`:

- `uv run --extra dev pytest -q`: run backend tests.
- `uv run --extra dev ruff check app tests`: lint Python.
- `uv run --extra dev mypy app`: type-check application code.
- `uv run alembic upgrade head`: apply database migrations.

From `frontend/`:

- `npm ci`: install the locked dependency set.
- `npm run dev`: start Next.js locally.
- `npm run lint`, `npm run format:check`, `npm test`: run lint, format, and unit checks.
- `npm run build`: create the production build.
- `npm run test:e2e`: run Playwright against `http://localhost:3000`.

## Coding Style & Naming Conventions

Python targets 3.12, uses four-space indentation, type hints, Ruff formatting, and a 100-character line limit. Use `snake_case` for modules/functions and `PascalCase` for classes. TypeScript uses two-space indentation and Prettier; React components use `PascalCase`, hooks start with `use`, and route folders remain lowercase. Run the configured pre-commit hooks before pushing.

## Testing Guidelines

Name backend tests `test_<behavior>.py` and frontend tests `*.test.ts(x)`. Keep tests deterministic: CI uses `EXTRACTION_PROVIDER=deterministic` and must not call real mail or AI providers. Add unit tests for changed behavior and Playwright tests for critical cross-page flows. No numeric coverage threshold is enforced.

## Commit & Pull Request Guidelines

History uses Conventional Commit prefixes such as `feat:` and `fix:`; write concise, imperative subjects. Keep commits focused and include migrations with model changes. Pull requests should explain user impact, list verification commands, link issues, and include screenshots for UI changes. Call out configuration, migration, security, or API compatibility effects; all CI checks must pass.

## Security & Configuration

Never commit `.env`, credentials, OAuth tokens, customer mail, or production documents. Preserve tenant isolation, CSRF protections, attachment validation, and audit behavior when changing data-access or ingestion paths.
