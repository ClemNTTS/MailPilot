from fastapi import APIRouter, Depends, Response
from sqlalchemy import select
from sqlalchemy.orm import Session

from .. import ai_config, models, schemas
from ..api.dependencies import require, error, paginated, tenant_item
from ..database import get_db
from ..services import audit
from .service import RealSandboxProviderUnavailable, simulate

router = APIRouter(prefix="/api/v1/sandbox", tags=["sandbox"])


@router.get("/runs", response_model=schemas.SandboxRunPage)
def list_runs(
    page: int = 1,
    page_size: int = 25,
    user: models.User = Depends(require("sandbox.view")),
    db: Session = Depends(get_db),
) -> dict:
    items = db.scalars(
        select(models.SandboxRun)
        .where(models.SandboxRun.organization_id == user.organization_id)
        .order_by(models.SandboxRun.created_at.desc())
    ).all()
    return paginated(list(items), page, page_size)


@router.post("/runs", response_model=schemas.SandboxRunOut)
def create_run(
    body: schemas.SandboxRunIn,
    user: models.User = Depends(require("sandbox.run")),
    db: Session = Depends(get_db),
) -> models.SandboxRun:
    case_type = tenant_item(db, models.CaseType, body.case_type_id, user)
    fields = db.scalars(
        select(models.FieldDefinition)
        .where(models.FieldDefinition.case_type_id == case_type.id)
        .order_by(models.FieldDefinition.order_index)
    ).all()
    if not fields:
        error("sandbox_case_type_empty", "Ce type de dossier ne contient aucun champ.")
    settings_row = db.scalar(
        select(models.OrganizationSettings).where(
            models.OrganizationSettings.organization_id == user.organization_id
        )
    )
    try:
        with ai_config.use(ai_config.for_organization(db, user.organization_id)):
            result = simulate(
                body,
                list(fields),
                maximum_attachment_bytes=(
                    (settings_row.attachment_max_size_mb if settings_row else 15) * 1024 * 1024
                ),
                ocr_enabled=settings_row.ocr_enabled if settings_row else True,
                ocr_languages=settings_row.ocr_languages if settings_row else "fra+eng",
            )
    except RealSandboxProviderUnavailable as exc:
        error(
            "sandbox_real_provider_unavailable",
            str(exc),
            503,
            {
                "requested_mode": "real",
                "fallback_used": False,
                "configuration": "settings.ai",
            },
        )
    item = models.SandboxRun(
        organization_id=user.organization_id,
        created_by=user.id,
        case_type_id=case_type.id,
        name=body.name,
        service_mode=body.service_mode,
        status="completed",
        input_snapshot=body.model_dump(mode="json"),
        result_snapshot=result,
    )
    db.add(item)
    db.flush()
    audit(
        db,
        user.organization_id,
        "sandbox_run_created",
        "sandbox_run",
        item.id,
        "Simulation isolée exécutée",
        user_id=user.id,
        after={"case_type_id": case_type.id, "service_mode": body.service_mode},
    )
    db.commit()
    return item


@router.get("/runs/{run_id}", response_model=schemas.SandboxRunOut)
def get_run(
    run_id: str,
    user: models.User = Depends(require("sandbox.view")),
    db: Session = Depends(get_db),
) -> models.SandboxRun:
    return tenant_item(db, models.SandboxRun, run_id, user)


@router.delete("/runs/{run_id}", status_code=204)
def delete_run(
    run_id: str,
    user: models.User = Depends(require("sandbox.run")),
    db: Session = Depends(get_db),
) -> Response:
    item = tenant_item(db, models.SandboxRun, run_id, user)
    audit(
        db,
        user.organization_id,
        "sandbox_run_deleted",
        "sandbox_run",
        item.id,
        "Simulation supprimée",
        user_id=user.id,
    )
    db.delete(item)
    db.commit()
    return Response(status_code=204)


@router.get(
    "/compare/{left_id}/{right_id}",
    response_model=schemas.SandboxComparison,
)
def compare_runs(
    left_id: str,
    right_id: str,
    user: models.User = Depends(require("sandbox.view")),
    db: Session = Depends(get_db),
) -> dict:
    left = tenant_item(db, models.SandboxRun, left_id, user)
    right = tenant_item(db, models.SandboxRun, right_id, user)
    left_values = {item["key"]: item for item in left.result_snapshot.get("values", [])}
    right_values = {item["key"]: item for item in right.result_snapshot.get("values", [])}
    changes = [
        {"key": key, "before": left_values.get(key), "after": right_values.get(key)}
        for key in sorted(left_values.keys() | right_values.keys())
        if left_values.get(key) != right_values.get(key)
    ]
    return {"left": left, "right": right, "changes": changes}
