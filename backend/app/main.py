import json
import logging
import secrets
import time
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from importlib import metadata
from uuid import uuid4

from fastapi import Depends, FastAPI, HTTPException, Request
from fastapi.encoders import jsonable_encoder
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from pydantic import BaseModel
from redis import Redis
from sqlalchemy import select
from sqlalchemy.orm import Session

from . import models
from .ai import real_provider
from .api.dependencies import bearer_api_key
from .api_keys.router import router as api_keys_router
from .audit.router import router as audit_router
from .auth.password_router import router as password_router
from .auth.router import router as auth_router
from .case_types.router import router as case_types_router
from .catalog.router import router as catalog_router
from .cases.router import router as cases_router
from .config.ai_router import router as ai_settings_router
from .oauth.setup_router import router as oauth_setup_router
from .backups import router as backups_router
from .updates import router as updates_router
from .config.router import router as config_router
from .config.sender_router import router as sender_router
from .database import get_db, settings, unsafe_production_settings, utcnow
from .emails.router import router as emails_router
from .exceptions.router import router as exceptions_router
from .integrations.router import router as integrations_router
from .mailboxes.router import router as mailboxes_router
from .metrics.router import router as metrics_router
from .observability import configure_observability
from .organizations.router import router as organizations_router
from .oauth.router import router as oauth_router
from .procedures.router import router as procedures_router
from .portal.router import router as portal_router
from .setup.router import router as setup_router
from .visitor import visitor_address
from .rate_limit import FailureDelay, FixedWindowRateLimiter, RateLimitResult, RedisCounterStore
from .reviews.router import router as reviews_router
from .roles.router import router as roles_router
from .sandbox.router import router as sandbox_router
from .security import decode, hash_password
from .services import audit
from .storage import client as storage_client
from .templates.router import router as templates_router
from .users.router import router as users_router
from .work.router import router as work_router


try:
    APP_VERSION = metadata.version("mailpilot-api")
except metadata.PackageNotFoundError:  # sources run without installing the project
    APP_VERSION = "0.0.0"


def bootstrap() -> None:
    db = next(get_db())
    try:
        if db.scalar(select(models.Organization).limit(1)):
            return
        organization = models.Organization(
            name="MailPilot Démonstration",
            slug="demo",
        )
        db.add(organization)
        db.flush()
        # Without a configured password the first visitor creates the account on screen.
        if settings.initial_admin_password:
            db.add(
                models.User(
                    organization_id=organization.id,
                    email=settings.initial_admin_email,
                    full_name="Administrateur",
                    password_hash=hash_password(settings.initial_admin_password),
                    role="admin",
                )
            )
        case_type_id = str(uuid4())
        case_type = models.CaseType(
            id=case_type_id,
            family_id=case_type_id,
            organization_id=organization.id,
            name="Onboarding fournisseur",
            description="Collecte et contrôle des informations fournisseur",
            status="published",
            is_active=True,
            published_at=utcnow(),
        )
        db.add(case_type)
        db.flush()
        fields = [
            ("company_name", "Raison sociale", "text"),
            ("registration_number", "Numéro d’immatriculation", "registration_number"),
            ("iban", "IBAN", "iban"),
            ("address", "Adresse", "address"),
            ("contact_email", "E-mail du contact", "email"),
        ]
        for index, (key, label, field_type) in enumerate(fields):
            db.add(
                models.FieldDefinition(
                    case_type_id=case_type.id,
                    key=key,
                    label=label,
                    description=label,
                    field_type=field_type,
                    required=True,
                    order_index=index,
                )
            )
        audit(
            db,
            organization.id,
            "bootstrap",
            "organization",
            organization.id,
            "Organisation de démonstration créée",
        )
        db.commit()
    finally:
        db.close()


@asynccontextmanager
async def lifespan(_app: FastAPI) -> AsyncIterator[None]:
    unsafe = unsafe_production_settings(settings)
    if unsafe:
        raise RuntimeError(
            "Démarrage refusé en production, valeurs de développement : " + ", ".join(unsafe)
        )
    bootstrap()
    yield


app = FastAPI(
    title="MailPilot API",
    version=APP_VERSION,
    openapi_url="/api/v1/openapi.json",
    lifespan=lifespan,
)
configure_observability(app)
app.add_middleware(
    CORSMiddleware,
    allow_origins=[settings.frontend_origin],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

for router in (
    auth_router,
    password_router,
    organizations_router,
    users_router,
    roles_router,
    case_types_router,
    catalog_router,
    mailboxes_router,
    config_router,
    sender_router,
    oauth_setup_router,
    ai_settings_router,
    api_keys_router,
    updates_router,
    backups_router,
    reviews_router,
    work_router,
    audit_router,
    metrics_router,
    procedures_router,
    templates_router,
    emails_router,
    exceptions_router,
    integrations_router,
    cases_router,
    sandbox_router,
    oauth_router,
    portal_router,
    setup_router,
):
    app.include_router(router)

logger = logging.getLogger("mailpilot.api")
# Reached before any cookie exists: sign-in, first run, and the password links.
CSRF_EXEMPT = {
    "/api/v1/auth/login",
    "/api/v1/auth/refresh",
    "/api/v1/setup",
    "/api/v1/auth/password/forgot",
    "/api/v1/auth/password/link",
    "/api/v1/auth/password/reset",
}
rate_limiter = FixedWindowRateLimiter(RedisCounterStore(settings.redis_url))
RATE_LIMITS = {
    # Per visitor address (app/visitor.py). Where that address is hidden (Docker Desktop,
    # a proxy that is not trusted) every visitor shares one, and this is a ceiling for
    # the whole install. Someone who changes address at will is not held by it: what
    # protects an account is LOGIN_ACCOUNT_LIMIT below.
    "/api/v1/auth/login": (30, 60),
    "/api/v1/auth/refresh": (30, 60),
    "/api/v1/setup": (10, 60),
    "/api/v1/emails/import": (20, 60),
    # Each trial is a message sent to an address typed on the screen.
    "/api/v1/settings/sender/test": (5, 60),
    # Each request may send a message to somebody; each link tried is a guess.
    "/api/v1/auth/password/forgot": (5, 60),
    "/api/v1/auth/password/link": (20, 60),
    "/api/v1/auth/password/reset": (10, 60),
}


# Wrong passwords on one account from one visitor: four cost nothing, the fifth asks to
# wait five seconds, each one after doubles that, up to ten minutes. Someone else's
# failures do not close the account to its owner, and a right password is never counted.
login_delay = FailureDelay(
    lambda: rate_limiter.store, "login-visitor", free=4, first=5, longest=600, memory=900
)
# Wrong passwords on one account from everywhere at once: many addresses, one target.
# This one does hold the owner back too, which is the price of stopping such a search.
account_delay = FailureDelay(
    lambda: rate_limiter.store, "login-account", free=30, first=30, longest=600, memory=600
)
# Reached before anyone is signed in: a cookie or a key sent here proves nothing.
PRE_AUTH_SCOPES = {"login", "refresh", "public-portal", "setup", "forgot", "link", "reset"}


def client_address(request: Request) -> str:
    """The caller's address, as far as this installation can know it."""
    return visitor_address(request)


def caller_identity(request: Request, scope: str) -> str:
    """Who a request counts against. Never a credential nobody has checked."""
    address = client_address(request)
    if scope in PRE_AUTH_SCOPES:
        return address
    api_key = bearer_api_key(request.headers.get("authorization"))
    if api_key:
        # A forged key gets its own counter, then a 401 from the route: nothing to gain.
        return api_key
    try:
        return "user:" + decode(request.cookies.get("access_token") or "", "access")
    except Exception:
        return address


async def login_account(request: Request) -> str | None:
    """The e-mail address a sign-in attempt targets, when the body says one."""
    try:
        email = json.loads(await request.body()).get("email")
    except Exception:
        return None
    return email.strip().casefold() if isinstance(email, str) and email.strip() else None


def too_many_requests(
    request: Request,
    result,
    headers: dict[str, str],
    code: str = "rate_limit_exceeded",
    message: str = "Trop de requêtes. Réessayez dans quelques instants.",
) -> JSONResponse:
    correlation_id = request.headers.get("x-correlation-id", str(uuid4()))
    headers.update({"Retry-After": str(result.retry_after), "x-correlation-id": correlation_id})
    return JSONResponse(
        status_code=429,
        content={
            "code": code,
            "message": message,
            "detail": {"retry_after": result.retry_after},
            "correlation_id": correlation_id,
        },
        headers=headers,
    )


def rate_limit_policy(path: str, method: str) -> tuple[str, int, int] | None:
    if path.startswith("/api/v1/public/portal/"):
        return "public-portal", 15 if method == "GET" else 5, 60
    if path in RATE_LIMITS and method == "POST":
        limit, window = RATE_LIMITS[path]
        return path.rsplit("/", 1)[-1], limit, window
    if method == "POST" and path.endswith("/test-email"):
        return "case-type-email-test", 10, 60
    if method == "POST" and "/generate/" in path:
        return "document-generation", 30, 60
    if method in {"POST", "PUT", "PATCH", "DELETE"}:
        return "authenticated-mutations", 120, 60
    return None


@app.middleware("http")
async def rate_limit_requests(request: Request, call_next):
    policy = rate_limit_policy(request.url.path, request.method)
    if not policy:
        return await call_next(request)
    scope, limit, window = policy
    result = rate_limiter.check(
        caller_identity(request, scope),
        scope,
        limit=limit,
        window_seconds=window,
    )
    headers = {
        "X-RateLimit-Limit": str(result.limit),
        "X-RateLimit-Remaining": str(result.remaining),
    }
    if not result.allowed:
        return too_many_requests(request, result, headers)
    account = await login_account(request) if scope == "login" else None
    if account:
        visitor = f"{account}|{client_address(request)}"
        wait = max(login_delay.wait(visitor), account_delay.wait(account))
        if wait:
            # Refused before the password is looked at: neither a failure nor a success.
            return too_many_requests(
                request,
                RateLimitResult(False, 0, 0, wait),
                {},
                code="login_attempts_exceeded",
                message="Trop de tentatives de connexion. Patientez avant de réessayer.",
            )
    response = await call_next(request)
    if account and response.status_code == 401:
        login_delay.failed(visitor)
        account_delay.failed(account)
    elif account and response.status_code == 200:
        login_delay.succeeded(visitor)
    response.headers.update(headers)
    return response


@app.middleware("http")
async def security_headers(request: Request, call_next):
    response = await call_next(request)
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["X-Frame-Options"] = "DENY"
    response.headers["Referrer-Policy"] = "strict-origin-when-cross-origin"
    response.headers["Permissions-Policy"] = "camera=(), microphone=(), geolocation=()"
    response.headers["Content-Security-Policy"] = (
        "default-src 'self'; frame-ancestors 'none'; base-uri 'self'; "
        "form-action 'self'; object-src 'none'"
    )
    if settings.environment == "production":
        response.headers["Strict-Transport-Security"] = "max-age=31536000; includeSubDomains"
    return response


@app.middleware("http")
async def correlation(request: Request, call_next):
    correlation_id = request.headers.get("x-correlation-id", str(uuid4()))
    request.state.correlation_id = correlation_id
    started = time.perf_counter()
    response = await call_next(request)
    response.headers["x-correlation-id"] = correlation_id
    logger.info(
        "request_completed",
        extra={
            "correlation_id": correlation_id,
            "method": request.method,
            "path": request.url.path,
            "status_code": response.status_code,
            "duration_ms": round((time.perf_counter() - started) * 1000, 2),
        },
    )
    return response


@app.middleware("http")
async def csrf_protection(request: Request, call_next):
    public_portal = request.url.path.startswith("/api/v1/public/portal/")
    if (
        request.method not in {"GET", "HEAD", "OPTIONS"}
        and request.url.path not in CSRF_EXEMPT
        and not public_portal
        # CSRF abuses cookies the browser sends by itself; a key in a header is not one.
        and not bearer_api_key(request.headers.get("authorization"))
    ):
        cookie = request.cookies.get("csrf_token")
        header = request.headers.get("x-csrf-token")
        if not cookie or not header or not secrets.compare_digest(cookie, header):
            correlation_id = request.headers.get("x-correlation-id", str(uuid4()))
            return JSONResponse(
                status_code=403,
                content={
                    "code": "csrf_failed",
                    "message": "Jeton de sécurité absent ou invalide.",
                    "correlation_id": correlation_id,
                },
                headers={"x-correlation-id": correlation_id},
            )
    return await call_next(request)


@app.exception_handler(HTTPException)
async def normalized_error(request: Request, exc: HTTPException):
    detail = exc.detail if isinstance(exc.detail, dict) else {"message": str(exc.detail)}
    return JSONResponse(
        status_code=exc.status_code,
        content={
            "code": detail.get("code", "http_error"),
            "message": detail.get("message", "Erreur"),
            "detail": detail.get("detail"),
            "correlation_id": getattr(
                request.state,
                "correlation_id",
                str(uuid4()),
            ),
        },
    )


def validation_details(exc: RequestValidationError) -> list[dict]:
    """Where each refused value is and why. Never the value itself: what was typed may be
    a password, and a rule of ours that refuses it carries its exception, said as text."""
    return [
        jsonable_encoder(
            {key: value for key, value in problem.items() if key != "input"},
            custom_encoder={Exception: str},
        )
        for problem in exc.errors()
    ]


@app.exception_handler(RequestValidationError)
async def normalized_validation_error(
    request: Request,
    exc: RequestValidationError,
):
    return JSONResponse(
        status_code=422,
        content={
            "code": "validation_error",
            "message": "Les données envoyées sont invalides.",
            "detail": validation_details(exc),
            "correlation_id": getattr(
                request.state,
                "correlation_id",
                str(uuid4()),
            ),
        },
    )


@app.exception_handler(Exception)
async def unexpected_error(request: Request, exc: Exception):
    correlation_id = getattr(request.state, "correlation_id", str(uuid4()))
    logger.exception(
        "unexpected_error",
        extra={
            "correlation_id": correlation_id,
            "method": request.method,
            "path": request.url.path,
        },
    )
    return JSONResponse(
        status_code=500,
        content={
            "code": "internal_error",
            "message": "Une erreur interne est survenue.",
            "correlation_id": correlation_id,
        },
    )


class LivenessOut(BaseModel):
    status: str
    service: str


class HealthCheckOut(BaseModel):
    ok: bool
    error: str | None = None  # the exception's class name, on a failed check
    required: bool | None = None  # absent means required
    provider: str | None = None  # extraction only


class ReadinessOut(BaseModel):
    status: str  # ready, or degraded with a 503
    checks: dict[str, HealthCheckOut]


@app.get("/api/v1/health/live", response_model=LivenessOut)
def health_live():
    return {"status": "ok", "service": "mailpilot-api"}


# exclude_unset: each check keeps only the keys it was given.
@app.get(
    "/api/v1/health/ready",
    response_model=ReadinessOut,
    response_model_exclude_unset=True,
    responses={503: {"model": ReadinessOut}},
)
def health_ready(db: Session = Depends(get_db)):
    checks: dict[str, dict[str, object]] = {}
    try:
        db.execute(select(1))
        checks["postgres"] = {"ok": True}
    except Exception as exc:
        checks["postgres"] = {"ok": False, "error": type(exc).__name__}
    try:
        checks["redis"] = {"ok": bool(Redis.from_url(settings.redis_url).ping())}
    except Exception as exc:
        checks["redis"] = {"ok": False, "error": type(exc).__name__}
    try:
        storage_client().list_buckets()
        checks["storage"] = {"ok": True}
    except Exception as exc:
        checks["storage"] = {"ok": False, "error": type(exc).__name__}
    checks["mistral"] = {
        "ok": bool(settings.mistral_api_key),
        "required": False,
    }
    checks["extraction"] = {
        "ok": real_provider() is not None,
        "provider": settings.extraction_provider,
        "required": False,
    }
    checks["clamav"] = {
        "ok": settings.clamav_enabled,
        "required": False,
    }
    ready = all(bool(value["ok"]) for value in checks.values() if value.get("required", True))
    if not ready:
        return JSONResponse(
            status_code=503,
            content={"status": "degraded", "checks": checks},
        )
    return {"status": "ready", "checks": checks}
