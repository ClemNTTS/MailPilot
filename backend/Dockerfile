FROM python:3.12-slim
COPY --from=ghcr.io/astral-sh/uv:0.7.9 /uv /uvx /bin/
ENV UV_HTTP_TIMEOUT=120
RUN apt-get update && apt-get install -y --no-install-recommends tesseract-ocr tesseract-ocr-fra && rm -rf /var/lib/apt/lists/*
WORKDIR /app
ENV UV_COMPILE_BYTECODE=1 UV_LINK_MODE=copy PATH="/app/.venv/bin:$PATH" PYTHONUNBUFFERED=1
COPY pyproject.toml uv.lock ./
RUN uv sync --frozen --no-dev --no-install-project
COPY app ./app
RUN uv sync --frozen --no-dev
COPY alembic ./alembic
COPY alembic.ini ./
# /run/mailpilot reçoit le volume des secrets : un volume vide hérite de ce propriétaire.
# Sauvegarde, restauration, mise à jour : les scripts que lancent les services « backup »,
# « restore » et « updater » de l'installation. « init » les dépose dans le volume
# « tools » (/tools), qui hérite lui aussi de ce propriétaire.
COPY tools /opt/mailpilot/tools
RUN useradd --create-home --uid 10001 mailpilot \
    && mkdir -p /run/mailpilot /tools \
    && chown -R mailpilot:mailpilot /app /run/mailpilot /tools
USER mailpilot
ARG MAILPILOT_VERSION=dev
ENV MAILPILOT_VERSION=$MAILPILOT_VERSION
# « run » complète l'environnement avec les secrets générés au premier démarrage.
ENTRYPOINT ["python", "-m", "app.first_boot", "run"]
CMD ["sh", "-c", "alembic upgrade head && uvicorn app.main:app --host 0.0.0.0 --port 8000"]
