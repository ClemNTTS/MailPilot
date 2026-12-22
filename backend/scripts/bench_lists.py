"""Measure the lists and the dashboard on a large installation.

Seeds one organisation with N cases and what a real case leaves behind (one run of
fourteen steps, one attachment, two activity lines; a review for one case in ten, an
incident for one in fifty), then times the routes a user opens all day. Run it against
a throwaway PostgreSQL database, never a real one:

    DATABASE_URL=postgresql+psycopg://... uv run python scripts/bench_lists.py --cases 50000

The figures it prints are the ones quoted in docs/performance.md.
"""

from __future__ import annotations

import argparse
import statistics
import sys
import time
import uuid
from datetime import timedelta
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from fastapi.testclient import TestClient  # noqa: E402
from sqlalchemy import func, insert, select  # noqa: E402

from app import models  # noqa: E402
from app.database import Base, SessionLocal, engine, utcnow  # noqa: E402
from app.security import hash_password, token  # noqa: E402

STATUSES = ["complete"] * 5 + ["approved"] * 2 + ["human_review", "incomplete", "blocked"]
STEPS = [
    "ingestion",
    "security",
    "antivirus",
    "text_extraction",
    "classification",
    "structured_extraction",
    "normalization",
    "validation",
    "completeness",
    "decision",
    "automatic_response",
    "rag",
    "review",
    "indexing",
]
ROUTES = [
    ("Tableau de bord", "/api/v1/metrics"),
    ("Dossiers, page 1", "/api/v1/cases?page=1&page_size=25"),
    ("Dossiers, dernière page", "/api/v1/cases?page={last}&page_size=25"),
    ("Dossiers, recherche", "/api/v1/cases?q=000123"),
    ("À traiter : compteurs", "/api/v1/work/summary"),
    ("Décisions à prendre", "/api/v1/reviews?status=todo"),
    ("Incidents ouverts", "/api/v1/exceptions?status=open"),
    ("Journal d’activité", "/api/v1/audit"),
]


def new_id() -> str:
    return str(uuid.uuid4())


def seed(count: int) -> str:
    Base.metadata.create_all(engine)
    now = utcnow()
    with SessionLocal() as db:
        organization = models.Organization(name="Banc", slug=f"bench-{new_id()[:8]}")
        db.add(organization)
        db.flush()
        user = models.User(
            organization_id=organization.id,
            email=f"bench-{new_id()[:8]}@bench.example",
            full_name="Banc",
            role="admin",
            password_hash=hash_password(new_id()),
        )
        case_type = models.CaseType(
            organization_id=organization.id, name="Onboarding fournisseur", status="published"
        )
        db.add_all([user, case_type])
        db.commit()
        organization_id, user_id, type_id = organization.id, user.id, case_type.id

    started = time.perf_counter()
    batch = 2000
    with engine.begin() as connection:
        for offset in range(0, count, batch):
            cases, runs, steps, files, reviews, incidents, events = [], [], [], [], [], [], []
            for index in range(offset, min(offset + batch, count)):
                case_id, run_id = new_id(), new_id()
                status = STATUSES[index % len(STATUSES)]
                created = now - timedelta(minutes=index * 7)
                reference = f"SUP-2026-{index:06d}"
                cases.append(
                    {
                        "id": case_id,
                        "organization_id": organization_id,
                        "case_type_id": type_id,
                        "external_reference": reference,
                        "title": f"Référencement fournisseur {index}",
                        "sender_email": f"contact{index}@fournisseur{index % 900}.example",
                        "status": status,
                        "completeness_score": (index % 11) / 10,
                        "created_at": created,
                        "updated_at": created,
                        "received_at": created,
                    }
                )
                runs.append(
                    {"id": run_id, "case_id": case_id, "status": "completed", "created_at": created}
                )
                for position, name in enumerate(STEPS):
                    steps.append(
                        {
                            "id": new_id(),
                            "execution_id": run_id,
                            "case_id": case_id,
                            "name": name,
                            "idempotency_key": f"{run_id}:{name}",
                            "status": "failed" if (index + position) % 97 == 0 else "completed",
                            "metrics": {"duration_ms": 40 + position * 13, "tokens": 310},
                            "ai_cost": 0.0004 if name == "structured_extraction" else 0,
                            "created_at": created,
                        }
                    )
                files.append(
                    {
                        "id": new_id(),
                        "case_id": case_id,
                        "filename": "rib.pdf",
                        "mime_type": "application/pdf",
                        "size": 48_000 + index % 9000,
                        "storage_key": f"bench/{case_id}/rib.pdf",
                        "sha256": uuid.uuid4().hex * 2,
                        "created_at": created,
                    }
                )
                if index % 10 == 7:
                    reviews.append(
                        {
                            "id": new_id(),
                            "case_id": case_id,
                            "reason": "Titulaire du RIB différent de la raison sociale",
                            "status": "open" if index % 20 == 7 else "resolved",
                            "created_at": created,
                        }
                    )
                if index % 50 == 9:
                    incidents.append(
                        {
                            "id": new_id(),
                            "organization_id": organization_id,
                            "case_id": case_id,
                            "exception_type": "pipeline_failed",
                            "source_key": f"bench:{case_id}",
                            "cause": f"Le traitement de {reference} a échoué",
                            "status": "open" if index % 100 == 9 else "resolved",
                            "created_at": created,
                        }
                    )
                for event in ("case_created", "pipeline_completed"):
                    events.append(
                        {
                            "id": new_id(),
                            "organization_id": organization_id,
                            "case_id": case_id,
                            "event_type": event,
                            "entity_type": "case",
                            "entity_id": case_id,
                            "message": f"{reference} : {event}",
                            "created_at": created,
                        }
                    )
            for model, rows in (
                (models.Case, cases),
                (models.PipelineExecution, runs),
                (models.PipelineStep, steps),
                (models.Attachment, files),
                (models.HumanReview, reviews),
                (models.OperationalException, incidents),
                (models.AuditEvent, events),
            ):
                if rows:
                    connection.execute(insert(model.__table__), rows)
            print(f"  {min(offset + batch, count)} dossiers", end="\r", flush=True)
    print(f"Jeu créé en {time.perf_counter() - started:.0f} s : {count} dossiers.")
    return user_id


def measure(user_id: str, runs: int) -> None:
    from app import main

    # The limiter needs Redis; a bench of the database must not depend on it.
    main.rate_limit_policy = lambda path, method: None  # type: ignore[assignment]
    with SessionLocal() as db:
        organization_id = db.scalar(
            select(models.User.organization_id).where(models.User.id == user_id)
        )
        total = db.scalar(
            select(func.count(models.Case.id)).where(models.Case.organization_id == organization_id)
        )
    client = TestClient(main.app)
    client.cookies.set("access_token", token(user_id, "access", 60))
    print(f"\n{total} dossiers, {runs} mesures par route, médiane.")
    print("| Route | Temps | Réponse |")
    print("|---|---|---|")
    for label, url in ROUTES:
        url = url.format(last=max(total // 25, 1))
        timings, size, status = [], 0, 0
        for _ in range(runs):
            start = time.perf_counter()
            response = client.get(url)
            timings.append((time.perf_counter() - start) * 1000)
            size, status = len(response.content), response.status_code
        flag = "" if status == 200 else f" (HTTP {status})"
        print(f"| {label}{flag} | {statistics.median(timings):,.0f} ms | {size / 1024:,.0f} ko |")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--cases", type=int, default=50_000)
    parser.add_argument("--runs", type=int, default=5)
    parser.add_argument("--user", help="Mesurer un jeu déjà créé : identifiant de son compte")
    arguments = parser.parse_args()
    measure(arguments.user or seed(arguments.cases), arguments.runs)
