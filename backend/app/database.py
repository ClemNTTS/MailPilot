from datetime import UTC, datetime
from uuid import uuid4
from pydantic_settings import BaseSettings, SettingsConfigDict
from sqlalchemy import DateTime, MetaData, create_engine
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column, sessionmaker


class Settings(BaseSettings):
    database_url: str = "sqlite:///./mailpilot.db"
    secret_key: str = "development-only-change-me-at-least-32-bytes"
    fernet_key: str = ""
    mistral_api_key: str = ""
    extraction_provider: str = "auto"
    mistral_model: str = "mistral-small-latest"
    ollama_base_url: str = "http://ollama:11434"
    ollama_model: str = "qwen2.5:7b"
    ollama_context_tokens: int = 8192
    ollama_timeout_seconds: float = 300
    ollama_pull_timeout_seconds: float = 3600
    embedding_model: str = "mistral-embed"
    # 1024 dimensions, multilingual: fits the vector column without a migration.
    ollama_embedding_model: str = "bge-m3"
    update_check_enabled: bool = True
    connector_allow_private_networks: bool = False
    self_update_directory: str = "/run/mailpilot-update"
    backup_state_directory: str = "/run/mailpilot-backups"
    mailpilot_image_tag: str = "latest"
    update_repository: str = "ClemNTTS/MailPilot"
    embedding_dimensions: int = 1024
    redis_url: str = "redis://localhost:6379/0"
    # A background task is told to stop after this long, and killed a minute later.
    task_time_limit_seconds: int = 1800
    # A task lost with its worker is handed to another one after this long. It must
    # exceed the limit above, or a task still running would be started a second time:
    # what is used is task_redelivery_after_seconds, which sees to it.
    task_redelivery_seconds: int = 3600
    # True only when every request reaches the API through a reverse proxy that sets
    # X-Forwarded-For itself (the https profile): the header is then the caller's address.
    trust_forwarded_for: bool = False
    # True in a packaged installation: the web front, the only way in, writes the address
    # of each visitor in a header of its own (see app/visitor.py).
    frontend_reports_peer: bool = False
    s3_endpoint: str = "http://minio:9000"
    s3_public_endpoint: str = "http://localhost:9000"
    s3_access_key: str = "minioadmin"
    s3_secret_key: str = "change-me-minio"
    s3_bucket: str = "mailpilot"
    clamav_enabled: bool = False
    clamav_host: str = "clamav"
    clamav_port: int = 3310
    sentry_dsn: str = ""
    otel_exporter_otlp_endpoint: str = ""
    environment: str = "development"
    log_level: str = "INFO"
    frontend_origin: str = "http://localhost:3000"
    initial_admin_email: str = "admin@demo.mailpilot.fr"
    # Empty: no account is created at start, the first visitor creates it on screen.
    initial_admin_password: str = "ChangeMe123!"
    # When set, the first-run screen asks for it: for a server reachable by strangers
    # before its owner has opened it.
    setup_token: str = ""
    # Where the worker reaches the API to load the examples through the public paths.
    internal_api_url: str = "http://backend:8000/api/v1"
    mistral_input_cost_per_million: float = 0.2
    mistral_output_cost_per_million: float = 0.6
    google_oauth_client_id: str = ""
    google_oauth_client_secret: str = ""
    google_oauth_redirect_uri: str = "http://localhost:8000/api/v1/oauth/gmail/callback"
    microsoft_oauth_client_id: str = ""
    microsoft_oauth_client_secret: str = ""
    microsoft_oauth_tenant: str = "common"
    microsoft_oauth_redirect_uri: str = "http://localhost:8000/api/v1/oauth/microsoft/callback"
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    @property
    def task_redelivery_after_seconds(self) -> int:
        """The redelivery asked for, never sooner than a minute after a task is killed.

        Set shorter than a task may last, it would hand out a treatment still running:
        the second copy would count the step as interrupted and its e-mail as lost.
        """
        killed_after = self.task_time_limit_seconds + 60
        return max(self.task_redelivery_seconds, killed_after + 60)


settings = Settings()

DEVELOPMENT_SECRET_KEY = Settings.model_fields["secret_key"].default
DEVELOPMENT_ADMIN_PASSWORD = Settings.model_fields["initial_admin_password"].default


def unsafe_production_settings(current: Settings) -> list[str]:
    """Settings that must not keep their development value in production."""
    if current.environment != "production":
        return []
    problems = []
    if current.secret_key == DEVELOPMENT_SECRET_KEY or len(current.secret_key) < 32:
        problems.append("SECRET_KEY")
    if not current.fernet_key:
        problems.append("FERNET_KEY")
    if current.initial_admin_password == DEVELOPMENT_ADMIN_PASSWORD:
        problems.append("INITIAL_ADMIN_PASSWORD")
    if current.s3_secret_key == Settings.model_fields["s3_secret_key"].default:
        problems.append("S3_SECRET_KEY")
    return problems


def utcnow() -> datetime:
    return datetime.now(UTC).replace(tzinfo=None)


engine = create_engine(settings.database_url, future=True)
SessionLocal = sessionmaker(engine, expire_on_commit=False)


class Base(DeclarativeBase):
    metadata = MetaData(
        naming_convention={"ix": "ix_%(column_0_label)s", "pk": "pk_%(table_name)s"}
    )


class Timestamped:
    id: Mapped[str] = mapped_column(primary_key=True, default=lambda: str(uuid4()))
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow, onupdate=utcnow)


def get_db():
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()
