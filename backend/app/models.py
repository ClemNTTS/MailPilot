from datetime import date, datetime
from sqlalchemy import (
    Boolean,
    Date,
    DateTime,
    Float,
    ForeignKey,
    Index,
    Integer,
    String,
    Text,
    UniqueConstraint,
    event,
    false,
    select,
)
from sqlalchemy.orm import Mapped, mapped_column, object_session
from uuid import uuid4
from sqlalchemy.types import JSON
from pgvector.sqlalchemy import Vector
from .database import Base, Timestamped, utcnow


class Organization(Timestamped, Base):
    __tablename__ = "organizations"
    name: Mapped[str] = mapped_column(String(200))
    slug: Mapped[str] = mapped_column(String(100), unique=True)


class OrganizationSettings(Timestamped, Base):
    __tablename__ = "organization_settings"
    organization_id: Mapped[str] = mapped_column(
        ForeignKey("organizations.id"), unique=True, index=True
    )
    high_confidence_threshold: Mapped[float] = mapped_column(Float, default=0.9)
    human_review_threshold: Mapped[float] = mapped_column(Float, default=0.7)
    max_auto_replies_per_case: Mapped[int] = mapped_column(Integer, default=1)
    attachment_max_size_mb: Mapped[int] = mapped_column(Integer, default=15)
    automatic_responses_enabled: Mapped[bool] = mapped_column(Boolean, default=True)
    ocr_enabled: Mapped[bool] = mapped_column(Boolean, default=True)
    ocr_languages: Mapped[str] = mapped_column(String(80), default="fra+eng")
    retention_days: Mapped[int] = mapped_column(Integer, default=365)
    # Below this relevance, a procedure passage is not offered as a source.
    rag_min_score: Mapped[float] = mapped_column(Float, default=0.05)
    # AI engine chosen in the application; empty means the deployment's environment.
    ai_provider: Mapped[str | None] = mapped_column(String(40))
    ai_base_url: Mapped[str | None] = mapped_column(String(500))
    ai_model: Mapped[str | None] = mapped_column(String(200))
    ai_api_key_encrypted: Mapped[str | None] = mapped_column(Text)
    # Analyses started per minute with a hosted engine, to stay under its quota; 0 = no limit.
    ai_max_cases_per_minute: Mapped[int] = mapped_column(Integer, default=5, server_default="5")
    # The account the application itself writes from (app/sender.py); empty until set.
    sender_host: Mapped[str | None] = mapped_column(String(253))
    sender_port: Mapped[int | None] = mapped_column(Integer)
    sender_security: Mapped[str | None] = mapped_column(String(20))
    sender_username: Mapped[str | None] = mapped_column(String(320))
    sender_password_encrypted: Mapped[str | None] = mapped_column(Text)
    sender_from_address: Mapped[str | None] = mapped_column(String(320))
    sender_from_name: Mapped[str | None] = mapped_column(String(120))
    # When a trial message last left with the account as it is saved; empty: not proven.
    sender_verified_at: Mapped[datetime | None] = mapped_column(DateTime)


# In place of a hash for an invited account: no password matches it.
NO_PASSWORD = "!invited"
# In place of the hash once an administrator asked for a new password: the old one no
# longer opens anything, the link sent does.
PASSWORD_WITHDRAWN = "!withdrawn"


class User(Timestamped, Base):
    __tablename__ = "users"
    organization_id: Mapped[str] = mapped_column(ForeignKey("organizations.id"), index=True)
    email: Mapped[str] = mapped_column(String(320), unique=True)
    full_name: Mapped[str] = mapped_column(String(200))
    password_hash: Mapped[str] = mapped_column(String(500))
    role: Mapped[str] = mapped_column(String(30), default="viewer")
    is_active: Mapped[bool] = mapped_column(Boolean, default=True)
    # Identity behind an API key: never signs in, hidden from user management.
    is_service: Mapped[bool] = mapped_column(Boolean, default=False)
    # The password was chosen by somebody else (an administrator, the server command):
    # the person chooses their own before any other screen and any other route.
    must_change_password: Mapped[bool] = mapped_column(
        Boolean, default=False, server_default=false()
    )
    # When every session of the account was last closed: an access token written before
    # is refused, without waiting for its own quarter of an hour to end.
    sessions_closed_at: Mapped[datetime | None] = mapped_column(DateTime)
    # How the person reads the screens: `theme` is the mode (system, light, dark), and each
    # side keeps its own colour, so that following the system keeps both choices.
    theme: Mapped[str] = mapped_column(String(30), default="system", server_default="system")
    theme_light: Mapped[str] = mapped_column(String(30), default="light", server_default="light")
    theme_dark: Mapped[str] = mapped_column(String(30), default="dark", server_default="dark")
    # Language of the screens: one of `schemas.Language`; empty follows the browser.
    language: Mapped[str | None] = mapped_column(String(5))

    @property
    def invitation_pending(self) -> bool:
        """Invited, and no password chosen yet: nobody can sign in to this account."""
        return self.password_hash == NO_PASSWORD

    @property
    def role_name(self) -> str:
        """The role as people read it; `role` holds its key."""
        from .permissions import role_name

        return role_name(self)


class Role(Timestamped, Base):
    """A role an organization defined itself. The four shipped roles live in the code."""

    __tablename__ = "roles"
    __table_args__ = (UniqueConstraint("organization_id", "key", name="uq_roles_org_key"),)
    organization_id: Mapped[str] = mapped_column(ForeignKey("organizations.id"), index=True)
    # What `users.role` holds for the accounts that carry this role.
    key: Mapped[str] = mapped_column(String(30))
    name: Mapped[str] = mapped_column(String(80))
    description: Mapped[str] = mapped_column(String(300), default="")
    permissions: Mapped[list[str]] = mapped_column(JSON, default=list)


class ApiKey(Timestamped, Base):
    __tablename__ = "api_keys"
    organization_id: Mapped[str] = mapped_column(ForeignKey("organizations.id"), index=True)
    service_user_id: Mapped[str] = mapped_column(ForeignKey("users.id"), index=True)
    created_by_id: Mapped[str | None] = mapped_column(ForeignKey("users.id"))
    name: Mapped[str] = mapped_column(String(120))
    prefix: Mapped[str] = mapped_column(String(20))
    key_hash: Mapped[str] = mapped_column(String(64), unique=True, index=True)
    scope: Mapped[str] = mapped_column(String(20), default="read")
    expires_at: Mapped[datetime | None] = mapped_column(DateTime)
    last_used_at: Mapped[datetime | None] = mapped_column(DateTime)
    revoked_at: Mapped[datetime | None] = mapped_column(DateTime)


class PasswordLink(Timestamped, Base):
    """A link sent by e-mail to choose a password: used once, within its time."""

    __tablename__ = "password_links"
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id"), index=True)
    # "invitation" (a new account, 72 h) or "reset" (a forgotten password, 1 h).
    purpose: Mapped[str] = mapped_column(String(20))
    # The link itself is never kept: only what proves it when it comes back.
    token_hash: Mapped[str] = mapped_column(String(64), unique=True, index=True)
    expires_at: Mapped[datetime] = mapped_column(DateTime)
    used_at: Mapped[datetime | None] = mapped_column(DateTime)
    created_by_id: Mapped[str | None] = mapped_column(ForeignKey("users.id"))


class AuthSession(Timestamped, Base):
    __tablename__ = "auth_sessions"
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id"), index=True)
    refresh_jti_hash: Mapped[str] = mapped_column(String(64), unique=True, index=True)
    expires_at: Mapped[datetime] = mapped_column(DateTime)
    last_used_at: Mapped[datetime | None] = mapped_column(DateTime)
    revoked_at: Mapped[datetime | None] = mapped_column(DateTime)
    replaced_by_id: Mapped[str | None] = mapped_column(ForeignKey("auth_sessions.id"))


class Mailbox(Timestamped, Base):
    __tablename__ = "mailboxes"
    organization_id: Mapped[str] = mapped_column(ForeignKey("organizations.id"), index=True)
    name: Mapped[str] = mapped_column(String(120))
    email_address: Mapped[str] = mapped_column(String(320))
    provider: Mapped[str] = mapped_column(String(30), default="imap")
    host: Mapped[str] = mapped_column(String(250))
    port: Mapped[int] = mapped_column(Integer, default=993)
    smtp_host: Mapped[str | None] = mapped_column(String(250))
    smtp_port: Mapped[int] = mapped_column(Integer, default=465)
    smtp_security: Mapped[str] = mapped_column(String(20), default="auto")
    username: Mapped[str] = mapped_column(String(320))
    encrypted_password: Mapped[str] = mapped_column(Text)
    use_tls: Mapped[bool] = mapped_column(Boolean, default=True)
    imap_folder: Mapped[str] = mapped_column(String(250), default="INBOX")
    sync_batch_size: Mapped[int] = mapped_column(Integer, default=100)
    sync_enabled: Mapped[bool] = mapped_column(Boolean, default=True)
    status: Mapped[str] = mapped_column(String(30), default="pending")
    last_uid_processed: Mapped[int | None] = mapped_column(Integer)
    last_sync_at: Mapped[datetime | None] = mapped_column(DateTime)
    last_sync_duration_ms: Mapped[float | None] = mapped_column(Float)
    last_sync_message_count: Mapped[int] = mapped_column(Integer, default=0)
    last_sync_error: Mapped[str | None] = mapped_column(Text)
    auto_reply_enabled: Mapped[bool] = mapped_column(Boolean, default=True)
    case_type_id: Mapped[str | None] = mapped_column(ForeignKey("case_types.id"))
    # The other case types the mailbox may open, and how sure the choice between them has
    # to be (0.7 when empty). See routing.py.
    additional_case_type_ids: Mapped[list | None] = mapped_column(JSON)
    routing_threshold: Mapped[float | None] = mapped_column(Float)
    auth_mode: Mapped[str] = mapped_column(String(20), default="password")
    # The inbox of the examples: made by the application alone, never by a person.
    is_example: Mapped[bool] = mapped_column(Boolean, default=False, server_default=false())


class CaseType(Timestamped, Base):
    __tablename__ = "case_types"
    __table_args__ = (UniqueConstraint("family_id", "version"),)
    organization_id: Mapped[str] = mapped_column(ForeignKey("organizations.id"), index=True)
    # Never empty in the database: see found_family below.
    family_id: Mapped[str] = mapped_column(String, index=True)
    previous_version_id: Mapped[str | None] = mapped_column(ForeignKey("case_types.id"))
    name: Mapped[str] = mapped_column(String(200))
    description: Mapped[str] = mapped_column(Text, default="")
    response_templates: Mapped[dict] = mapped_column(JSON, default=dict)
    decision_rules: Mapped[dict] = mapped_column(JSON, default=dict)
    version: Mapped[int] = mapped_column(Integer, default=1)
    status: Mapped[str] = mapped_column(String(30), default="draft")
    published_at: Mapped[datetime | None] = mapped_column(DateTime)
    is_active: Mapped[bool] = mapped_column(Boolean, default=False)
    catalog_key: Mapped[str | None] = mapped_column(String(80), index=True)
    catalog_version: Mapped[int | None] = mapped_column(Integer)

    @property
    def in_force(self) -> "CaseType | None":
        """The version of this family that new cases use: this one, another, or none yet."""
        if self.is_active:
            return self
        session = object_session(self)
        if session is None:
            return None
        return session.scalar(
            select(CaseType).where(
                CaseType.family_id == self.family_id, CaseType.is_active.is_(True)
            )
        )

    @property
    def active_version(self) -> int | None:
        current = self.in_force
        return current.version if current else None

    @property
    def active_version_id(self) -> str | None:
        current = self.in_force
        return current.id if current else None


@event.listens_for(CaseType, "before_insert")
def found_family(_mapper: object, _connection: object, target: CaseType) -> None:
    """A type created without a family founds its own: the first version of a lineage."""
    if target.id is None:
        target.id = str(uuid4())
    if not target.family_id:
        target.family_id = target.id


class FieldDefinition(Timestamped, Base):
    __tablename__ = "field_definitions"
    case_type_id: Mapped[str] = mapped_column(ForeignKey("case_types.id"), index=True)
    key: Mapped[str] = mapped_column(String(100))
    label: Mapped[str] = mapped_column(String(200))
    description: Mapped[str] = mapped_column(Text)
    ai_optimized_description: Mapped[str | None] = mapped_column(Text)
    field_type: Mapped[str] = mapped_column(String(30))
    required: Mapped[bool] = mapped_column(Boolean, default=False)
    validation_rules: Mapped[dict] = mapped_column(JSON, default=dict)
    accepted_sources: Mapped[list] = mapped_column(JSON, default=list)
    allowed_document_types: Mapped[list] = mapped_column(JSON, default=list)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True)
    order_index: Mapped[int] = mapped_column(Integer, default=0)


class Case(Timestamped, Base):
    __tablename__ = "cases"
    __table_args__ = (
        UniqueConstraint("organization_id", "external_reference"),
        # The list and the dashboard read an organisation's cases by date.
        Index("ix_cases_organization_created", "organization_id", "created_at"),
        Index("ix_cases_organization_status", "organization_id", "status"),
    )
    organization_id: Mapped[str] = mapped_column(ForeignKey("organizations.id"), index=True)
    case_type_id: Mapped[str] = mapped_column(ForeignKey("case_types.id"))
    mailbox_id: Mapped[str | None] = mapped_column(ForeignKey("mailboxes.id"))
    external_reference: Mapped[str] = mapped_column(String(40))
    title: Mapped[str] = mapped_column(String(300))
    sender_email: Mapped[str] = mapped_column(String(320))
    sender_name: Mapped[str | None] = mapped_column(String(300))
    email_thread_identifier: Mapped[str | None] = mapped_column(String(500), index=True)
    status: Mapped[str] = mapped_column(String(30), default="received")
    completeness_score: Mapped[float] = mapped_column(Float, default=0)
    risk_level: Mapped[str] = mapped_column(String(20), default="low")
    current_step: Mapped[str | None] = mapped_column(String(80))
    completed_at: Mapped[datetime | None] = mapped_column(DateTime)
    auto_reply_count: Mapped[int] = mapped_column(Integer, default=0)
    last_auto_reply_at: Mapped[datetime | None] = mapped_column(DateTime)
    received_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    # "off_topic" while the conversation never held enough of what its case type asks
    # for; "confirmed" once a person said it is a real request. See off_topic.py.
    relevance: Mapped[str | None] = mapped_column(String(20))
    # Where the choice of the case type stands when the mailbox opens several:
    # "to_choose" by a person, chosen by the "ai" engine, or by a "human".
    type_choice: Mapped[str | None] = mapped_column(String(20))


class EmailMessage(Timestamped, Base):
    __tablename__ = "email_messages"
    __table_args__ = (
        UniqueConstraint("mailbox_id", "provider_message_id"),
        UniqueConstraint("mailbox_id", "provider_uid"),
        UniqueConstraint("mailbox_id", "content_hash"),
    )
    case_id: Mapped[str] = mapped_column(ForeignKey("cases.id"), index=True)
    mailbox_id: Mapped[str] = mapped_column(ForeignKey("mailboxes.id"))
    provider_message_id: Mapped[str] = mapped_column(String(500))
    provider_uid: Mapped[int | None] = mapped_column(Integer)
    content_hash: Mapped[str | None] = mapped_column(String(64), index=True)
    provider_thread_id: Mapped[str | None] = mapped_column(String(500))
    internet_message_id: Mapped[str | None] = mapped_column(String(500))
    in_reply_to: Mapped[str | None] = mapped_column(String(500))
    references_header: Mapped[str | None] = mapped_column(Text)
    sender: Mapped[str] = mapped_column(String(320))
    recipients: Mapped[list] = mapped_column(JSON, default=list)
    cc: Mapped[list] = mapped_column(JSON, default=list)
    subject: Mapped[str] = mapped_column(String(500))
    body_text: Mapped[str] = mapped_column(Text, default="")
    body_html: Mapped[str | None] = mapped_column(Text)
    direction: Mapped[str] = mapped_column(String(10))
    received_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    sent_at: Mapped[datetime | None] = mapped_column(DateTime)
    raw_headers: Mapped[dict] = mapped_column(JSON, default=dict)
    processing_status: Mapped[str] = mapped_column(String(30), default="queued")
    send_status: Mapped[str | None] = mapped_column(String(30))
    send_error: Mapped[str | None] = mapped_column(Text)
    idempotency_key: Mapped[str | None] = mapped_column(String(64), unique=True, index=True)


class Attachment(Timestamped, Base):
    __tablename__ = "attachments"
    __table_args__ = (UniqueConstraint("case_id", "sha256"),)
    email_message_id: Mapped[str | None] = mapped_column(ForeignKey("email_messages.id"))
    case_id: Mapped[str] = mapped_column(ForeignKey("cases.id"))
    filename: Mapped[str] = mapped_column(String(500))
    mime_type: Mapped[str] = mapped_column(String(150))
    size: Mapped[int] = mapped_column(Integer)
    storage_key: Mapped[str] = mapped_column(String(500))
    sha256: Mapped[str] = mapped_column(String(64), index=True)
    extracted_text: Mapped[str | None] = mapped_column(Text)
    extraction_status: Mapped[str] = mapped_column(String(30), default="queued")
    document_type: Mapped[str | None] = mapped_column(String(60))
    page_count: Mapped[int | None] = mapped_column(Integer)
    metadata_: Mapped[dict] = mapped_column("metadata", JSON, default=dict)


class ExtractedFieldValue(Timestamped, Base):
    __tablename__ = "extracted_field_values"
    case_id: Mapped[str] = mapped_column(ForeignKey("cases.id"), index=True)
    field_definition_id: Mapped[str] = mapped_column(ForeignKey("field_definitions.id"))
    raw_value: Mapped[str | None] = mapped_column(Text)
    normalized_value: Mapped[dict | None] = mapped_column(JSON)
    display_value: Mapped[str | None] = mapped_column(Text)
    confidence: Mapped[float] = mapped_column(Float, default=0)
    source_type: Mapped[str] = mapped_column(String(30))
    source_email_id: Mapped[str | None] = mapped_column(ForeignKey("email_messages.id"))
    source_attachment_id: Mapped[str | None] = mapped_column(ForeignKey("attachments.id"))
    source_page: Mapped[int | None] = mapped_column(Integer)
    source_coordinates: Mapped[dict | None] = mapped_column(JSON)
    source_excerpt: Mapped[str | None] = mapped_column(Text)
    extraction_method: Mapped[str] = mapped_column(String(50))
    status: Mapped[str] = mapped_column(String(20), default="extracted")
    manually_corrected: Mapped[bool] = mapped_column(Boolean, default=False)
    corrected_by: Mapped[str | None] = mapped_column(ForeignKey("users.id"))
    corrected_at: Mapped[datetime | None] = mapped_column(DateTime)


class ValidationResult(Timestamped, Base):
    __tablename__ = "validation_results"
    case_id: Mapped[str] = mapped_column(ForeignKey("cases.id"), index=True)
    field_definition_id: Mapped[str | None] = mapped_column(ForeignKey("field_definitions.id"))
    validation_type: Mapped[str] = mapped_column(String(50))
    rule_key: Mapped[str] = mapped_column(String(100))
    result: Mapped[str] = mapped_column(String(20))
    severity: Mapped[str] = mapped_column(String(20))
    confidence: Mapped[float] = mapped_column(Float, default=1)
    title: Mapped[str] = mapped_column(String(300))
    explanation: Mapped[str] = mapped_column(Text)
    evidence: Mapped[dict] = mapped_column(JSON, default=dict)
    procedure_chunk_ids: Mapped[list] = mapped_column(JSON, default=list)


class ProcedureDocument(Timestamped, Base):
    __tablename__ = "procedure_documents"
    organization_id: Mapped[str] = mapped_column(ForeignKey("organizations.id"))
    name: Mapped[str] = mapped_column(String(300))
    description: Mapped[str] = mapped_column(Text, default="")
    filename: Mapped[str] = mapped_column(String(500))
    mime_type: Mapped[str | None] = mapped_column(String(150))
    storage_key: Mapped[str] = mapped_column(String(500))
    version: Mapped[int] = mapped_column(Integer, default=1)
    status: Mapped[str] = mapped_column(String(30), default="uploaded")
    security_status: Mapped[str] = mapped_column(String(30), default="pending")
    security_detail: Mapped[str | None] = mapped_column(Text)


class ProcedureChunk(Timestamped, Base):
    __tablename__ = "procedure_chunks"
    __table_args__ = (
        # Nearest passages by cosine distance without reading every vector.
        Index(
            "ix_procedure_chunks_embedding_hnsw",
            "embedding",
            postgresql_using="hnsw",
            postgresql_ops={"embedding": "vector_cosine_ops"},
        ),
    )
    procedure_document_id: Mapped[str] = mapped_column(ForeignKey("procedure_documents.id"))
    content: Mapped[str] = mapped_column(Text)
    page: Mapped[int | None] = mapped_column(Integer)
    section: Mapped[str | None] = mapped_column(String(300))
    chunk_index: Mapped[int] = mapped_column(Integer)
    embedding: Mapped[list[float] | None] = mapped_column(Vector(1024))
    metadata_: Mapped[dict] = mapped_column("metadata", JSON, default=dict)


class ProcedureCitation(Timestamped, Base):
    __tablename__ = "procedure_citations"
    case_id: Mapped[str] = mapped_column(ForeignKey("cases.id"), index=True)
    procedure_document_id: Mapped[str | None] = mapped_column(ForeignKey("procedure_documents.id"))
    procedure_chunk_id: Mapped[str | None] = mapped_column(ForeignKey("procedure_chunks.id"))
    conclusion_key: Mapped[str] = mapped_column(String(100), default="case_analysis")
    conclusion: Mapped[str] = mapped_column(Text)
    excerpt: Mapped[str | None] = mapped_column(Text)
    page: Mapped[int | None] = mapped_column(Integer)
    score: Mapped[float] = mapped_column(Float, default=0)
    status: Mapped[str] = mapped_column(String(30), default="cited")


class HumanReview(Timestamped, Base):
    __tablename__ = "human_reviews"
    case_id: Mapped[str] = mapped_column(ForeignKey("cases.id"), index=True)
    assigned_to: Mapped[str | None] = mapped_column(ForeignKey("users.id"))
    assigned_at: Mapped[datetime | None] = mapped_column(DateTime)
    locked_by: Mapped[str | None] = mapped_column(ForeignKey("users.id"))
    locked_at: Mapped[datetime | None] = mapped_column(DateTime)
    due_at: Mapped[datetime | None] = mapped_column(DateTime)
    status: Mapped[str] = mapped_column(String(30), default="open", index=True)
    reason: Mapped[str] = mapped_column(Text)
    priority: Mapped[str] = mapped_column(String(20), default="normal")
    decision: Mapped[str | None] = mapped_column(String(30))
    comment: Mapped[str | None] = mapped_column(Text)
    resolved_at: Mapped[datetime | None] = mapped_column(DateTime)


class DocumentTemplate(Timestamped, Base):
    __tablename__ = "document_templates"
    organization_id: Mapped[str] = mapped_column(ForeignKey("organizations.id"))
    name: Mapped[str] = mapped_column(String(300))
    description: Mapped[str] = mapped_column(Text, default="")
    file_type: Mapped[str] = mapped_column(String(10))
    original_filename: Mapped[str] = mapped_column(String(500))
    storage_key: Mapped[str] = mapped_column(String(500))
    detected_variables: Mapped[list] = mapped_column(JSON, default=list)
    variable_mapping: Mapped[dict] = mapped_column(JSON, default=dict)
    version: Mapped[int] = mapped_column(Integer, default=1)
    status: Mapped[str] = mapped_column(String(30), default="draft")
    security_status: Mapped[str] = mapped_column(String(30), default="pending")
    security_detail: Mapped[str | None] = mapped_column(Text)


class GeneratedDocument(Timestamped, Base):
    __tablename__ = "generated_documents"
    case_id: Mapped[str] = mapped_column(ForeignKey("cases.id"))
    template_id: Mapped[str] = mapped_column(ForeignKey("document_templates.id"))
    filename: Mapped[str] = mapped_column(String(500))
    storage_key: Mapped[str] = mapped_column(String(500))
    generated_by: Mapped[str | None] = mapped_column(ForeignKey("users.id"))
    generation_status: Mapped[str] = mapped_column(String(30))
    input_snapshot: Mapped[dict] = mapped_column(JSON, default=dict)
    errors: Mapped[dict] = mapped_column(JSON, default=dict)


class IntegrationMapping(Timestamped, Base):
    __tablename__ = "integration_mappings"
    __table_args__ = (UniqueConstraint("family_id", "version"),)
    organization_id: Mapped[str] = mapped_column(ForeignKey("organizations.id"), index=True)
    case_type_id: Mapped[str | None] = mapped_column(ForeignKey("case_types.id"), index=True)
    family_id: Mapped[str] = mapped_column(String(100), index=True)
    previous_version_id: Mapped[str | None] = mapped_column(ForeignKey("integration_mappings.id"))
    name: Mapped[str] = mapped_column(String(200))
    target_system: Mapped[str] = mapped_column(String(60))
    field_mapping: Mapped[dict] = mapped_column(JSON, default=dict)
    version: Mapped[int] = mapped_column(Integer, default=1)
    status: Mapped[str] = mapped_column(String(30), default="draft")
    published_at: Mapped[datetime | None] = mapped_column(DateTime)


class IntegrationConnector(Timestamped, Base):
    __tablename__ = "integration_connectors"
    organization_id: Mapped[str] = mapped_column(ForeignKey("organizations.id"), index=True)
    mapping_id: Mapped[str | None] = mapped_column(ForeignKey("integration_mappings.id"))
    name: Mapped[str] = mapped_column(String(200))
    connector_type: Mapped[str] = mapped_column(String(30), default="generic_http")
    endpoint_url: Mapped[str] = mapped_column(String(2000))
    event_types: Mapped[list] = mapped_column(JSON, default=list)
    encrypted_secret: Mapped[str | None] = mapped_column(Text)
    status: Mapped[str] = mapped_column(String(30), default="disabled")
    last_delivery_at: Mapped[datetime | None] = mapped_column(DateTime)
    last_delivery_error: Mapped[str | None] = mapped_column(Text)
    # What a delivery carries: "case" (the case data) or "document" (the case data plus a
    # document generated from ``template_id``).
    payload_kind: Mapped[str] = mapped_column(String(20), default="case", server_default="case")
    template_id: Mapped[str | None] = mapped_column(ForeignKey("document_templates.id"))
    # A case type is versioned: the family is what stays stable. No foreign key, so that
    # deleting a case type never fails because of a connector.
    case_type_family: Mapped[str | None] = mapped_column(String(100))


class IntegrationDelivery(Timestamped, Base):
    __tablename__ = "integration_deliveries"
    organization_id: Mapped[str] = mapped_column(ForeignKey("organizations.id"), index=True)
    connector_id: Mapped[str] = mapped_column(ForeignKey("integration_connectors.id"), index=True)
    case_id: Mapped[str | None] = mapped_column(ForeignKey("cases.id"), index=True)
    event_type: Mapped[str] = mapped_column(String(100), index=True)
    payload: Mapped[dict] = mapped_column(JSON, default=dict)
    status: Mapped[str] = mapped_column(String(30), default="queued")
    attempt_count: Mapped[int] = mapped_column(Integer, default=0)
    response_status: Mapped[int | None] = mapped_column(Integer)
    response_body: Mapped[str | None] = mapped_column(Text)
    error: Mapped[str | None] = mapped_column(Text)
    delivered_at: Mapped[datetime | None] = mapped_column(DateTime)
    generated_document_id: Mapped[str | None] = mapped_column(ForeignKey("generated_documents.id"))


class AuditEvent(Timestamped, Base):
    __tablename__ = "audit_events"
    __table_args__ = (
        # The journal, newest first; and the history of one item.
        Index("ix_audit_events_organization_created", "organization_id", "created_at"),
        Index("ix_audit_events_entity", "entity_type", "entity_id"),
    )
    organization_id: Mapped[str] = mapped_column(ForeignKey("organizations.id"), index=True)
    case_id: Mapped[str | None] = mapped_column(ForeignKey("cases.id"))
    user_id: Mapped[str | None] = mapped_column(ForeignKey("users.id"))
    event_type: Mapped[str] = mapped_column(String(100))
    entity_type: Mapped[str] = mapped_column(String(80))
    entity_id: Mapped[str] = mapped_column(String(100))
    message: Mapped[str] = mapped_column(Text)
    previous_value: Mapped[dict | None] = mapped_column(JSON)
    new_value: Mapped[dict | None] = mapped_column(JSON)
    metadata_: Mapped[dict] = mapped_column("metadata", JSON, default=dict)


class PipelineRun(Timestamped, Base):
    __tablename__ = "pipeline_runs"
    case_id: Mapped[str] = mapped_column(ForeignKey("cases.id"))
    step: Mapped[str] = mapped_column(String(80))
    status: Mapped[str] = mapped_column(String(30))
    started_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    finished_at: Mapped[datetime | None] = mapped_column(DateTime)
    attempts: Mapped[int] = mapped_column(Integer, default=0)
    error: Mapped[str | None] = mapped_column(Text)
    metrics: Mapped[dict] = mapped_column(JSON, default=dict)
    ai_cost: Mapped[float] = mapped_column(Float, default=0)


class PipelineExecution(Timestamped, Base):
    __tablename__ = "pipeline_executions"
    case_id: Mapped[str] = mapped_column(ForeignKey("cases.id"), index=True)
    status: Mapped[str] = mapped_column(String(30), default="queued")
    trigger: Mapped[str] = mapped_column(String(30), default="automatic")
    requested_by: Mapped[str | None] = mapped_column(ForeignKey("users.id"))
    requested_steps: Mapped[list] = mapped_column(JSON, default=list)
    correlation_id: Mapped[str | None] = mapped_column(String(100))
    started_at: Mapped[datetime | None] = mapped_column(DateTime)
    finished_at: Mapped[datetime | None] = mapped_column(DateTime)
    error: Mapped[str | None] = mapped_column(Text)


class PipelineStep(Timestamped, Base):
    __tablename__ = "pipeline_steps"
    execution_id: Mapped[str] = mapped_column(ForeignKey("pipeline_executions.id"), index=True)
    case_id: Mapped[str] = mapped_column(ForeignKey("cases.id"), index=True)
    name: Mapped[str] = mapped_column(String(80))
    status: Mapped[str] = mapped_column(String(30), default="queued")
    attempts: Mapped[int] = mapped_column(Integer, default=0)
    idempotency_key: Mapped[str] = mapped_column(String(180), unique=True)
    started_at: Mapped[datetime | None] = mapped_column(DateTime)
    finished_at: Mapped[datetime | None] = mapped_column(DateTime)
    error: Mapped[str | None] = mapped_column(Text)
    metrics: Mapped[dict] = mapped_column(JSON, default=dict)
    ai_cost: Mapped[float] = mapped_column(Float, default=0)


class SavedView(Timestamped, Base):
    __tablename__ = "saved_views"
    organization_id: Mapped[str] = mapped_column(ForeignKey("organizations.id"), index=True)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id"), index=True)
    name: Mapped[str] = mapped_column(String(150))
    filters: Mapped[dict] = mapped_column(JSON, default=dict)
    sort_by: Mapped[str] = mapped_column(String(40), default="updated_at")
    sort_direction: Mapped[str] = mapped_column(String(4), default="desc")
    is_shared: Mapped[bool] = mapped_column(Boolean, default=False)


class SandboxRun(Timestamped, Base):
    """Persisted simulation that never references or mutates a production case."""

    __tablename__ = "sandbox_runs"
    organization_id: Mapped[str] = mapped_column(ForeignKey("organizations.id"), index=True)
    created_by: Mapped[str] = mapped_column(ForeignKey("users.id"), index=True)
    case_type_id: Mapped[str] = mapped_column(ForeignKey("case_types.id"), index=True)
    name: Mapped[str] = mapped_column(String(200))
    service_mode: Mapped[str] = mapped_column(String(20), default="simulated")
    status: Mapped[str] = mapped_column(String(30), default="completed")
    input_snapshot: Mapped[dict] = mapped_column(JSON, default=dict)
    result_snapshot: Mapped[dict] = mapped_column(JSON, default=dict)


class OperationalException(Timestamped, Base):
    __tablename__ = "operational_exceptions"
    __table_args__ = (UniqueConstraint("organization_id", "source_key"),)
    organization_id: Mapped[str] = mapped_column(ForeignKey("organizations.id"), index=True)
    case_id: Mapped[str | None] = mapped_column(ForeignKey("cases.id"), index=True)
    exception_type: Mapped[str] = mapped_column(String(60), index=True)
    source_key: Mapped[str] = mapped_column(String(180))
    cause: Mapped[str] = mapped_column(Text)
    risk_level: Mapped[str] = mapped_column(String(20), default="medium")
    evidence: Mapped[dict] = mapped_column(JSON, default=dict)
    recommended_actions: Mapped[list] = mapped_column(JSON, default=list)
    pipeline_step: Mapped[str | None] = mapped_column(String(80))
    status: Mapped[str] = mapped_column(String(30), default="open", index=True)
    priority: Mapped[str] = mapped_column(String(20), default="normal", index=True)
    assigned_to: Mapped[str | None] = mapped_column(ForeignKey("users.id"), index=True)
    locked_by: Mapped[str | None] = mapped_column(ForeignKey("users.id"))
    locked_at: Mapped[datetime | None] = mapped_column(DateTime)
    sla_due_at: Mapped[datetime | None] = mapped_column(DateTime, index=True)
    resolution: Mapped[str | None] = mapped_column(Text)
    resolved_by: Mapped[str | None] = mapped_column(ForeignKey("users.id"))
    resolved_at: Mapped[datetime | None] = mapped_column(DateTime)


class ExceptionComment(Timestamped, Base):
    __tablename__ = "exception_comments"
    exception_id: Mapped[str] = mapped_column(ForeignKey("operational_exceptions.id"), index=True)
    organization_id: Mapped[str] = mapped_column(ForeignKey("organizations.id"), index=True)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id"))
    comment: Mapped[str] = mapped_column(Text)


class ExceptionSavedView(Timestamped, Base):
    __tablename__ = "exception_saved_views"
    organization_id: Mapped[str] = mapped_column(ForeignKey("organizations.id"), index=True)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id"), index=True)
    name: Mapped[str] = mapped_column(String(150))
    filters: Mapped[dict] = mapped_column(JSON, default=dict)
    sort_by: Mapped[str] = mapped_column(String(40), default="priority")
    sort_direction: Mapped[str] = mapped_column(String(4), default="desc")
    is_shared: Mapped[bool] = mapped_column(Boolean, default=False)


class OAuthAppCredential(Timestamped, Base):
    """The application an installation registered with Google or Microsoft."""

    __tablename__ = "oauth_app_credentials"
    __table_args__ = (UniqueConstraint("organization_id", "provider"),)
    organization_id: Mapped[str] = mapped_column(ForeignKey("organizations.id"), index=True)
    provider: Mapped[str] = mapped_column(String(30))
    client_id: Mapped[str] = mapped_column(String(300))
    encrypted_client_secret: Mapped[str] = mapped_column(Text)
    tenant: Mapped[str | None] = mapped_column(String(100))
    # Typed by the administrator: the provider does not tell an application when its
    # secret ends, and every mailbox signed in through it stops on that day.
    secret_expires_on: Mapped[date | None] = mapped_column(Date)


class OAuthConnection(Timestamped, Base):
    __tablename__ = "oauth_connections"
    organization_id: Mapped[str] = mapped_column(ForeignKey("organizations.id"), index=True)
    mailbox_id: Mapped[str] = mapped_column(ForeignKey("mailboxes.id"), unique=True, index=True)
    provider: Mapped[str] = mapped_column(String(30), index=True)
    encrypted_access_token: Mapped[str] = mapped_column(Text)
    encrypted_refresh_token: Mapped[str | None] = mapped_column(Text)
    token_expires_at: Mapped[datetime | None] = mapped_column(DateTime)
    scopes: Mapped[list] = mapped_column(JSON, default=list)
    external_account_id: Mapped[str | None] = mapped_column(String(320))
    status: Mapped[str] = mapped_column(String(30), default="connected")
    token_version: Mapped[int] = mapped_column(Integer, default=1)
    last_rotated_at: Mapped[datetime | None] = mapped_column(DateTime)
    last_diagnostic_at: Mapped[datetime | None] = mapped_column(DateTime)
    revoked_at: Mapped[datetime | None] = mapped_column(DateTime)
    is_simulated: Mapped[bool] = mapped_column(Boolean, default=False)


class OAuthAuthorizationState(Timestamped, Base):
    __tablename__ = "oauth_authorization_states"
    organization_id: Mapped[str] = mapped_column(ForeignKey("organizations.id"), index=True)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id"))
    mailbox_id: Mapped[str] = mapped_column(ForeignKey("mailboxes.id"))
    provider: Mapped[str] = mapped_column(String(30))
    state_hash: Mapped[str] = mapped_column(String(64), unique=True, index=True)
    expires_at: Mapped[datetime] = mapped_column(DateTime)
    used_at: Mapped[datetime | None] = mapped_column(DateTime)


class PublicPortalLink(Timestamped, Base):
    __tablename__ = "public_portal_links"
    organization_id: Mapped[str] = mapped_column(ForeignKey("organizations.id"), index=True)
    case_id: Mapped[str] = mapped_column(ForeignKey("cases.id"), index=True)
    created_by: Mapped[str] = mapped_column(ForeignKey("users.id"))
    token_hash: Mapped[str] = mapped_column(String(64), unique=True, index=True)
    recipient_email: Mapped[str] = mapped_column(String(320))
    allowed_field_keys: Mapped[list] = mapped_column(JSON, default=list)
    requested_documents: Mapped[list] = mapped_column(JSON, default=list)
    expires_at: Mapped[datetime] = mapped_column(DateTime, index=True)
    max_uses: Mapped[int] = mapped_column(Integer, default=1)
    use_count: Mapped[int] = mapped_column(Integer, default=0)
    status: Mapped[str] = mapped_column(String(30), default="active", index=True)
    revoked_at: Mapped[datetime | None] = mapped_column(DateTime)
    last_used_at: Mapped[datetime | None] = mapped_column(DateTime)


class PublicPortalSubmission(Timestamped, Base):
    __tablename__ = "public_portal_submissions"
    organization_id: Mapped[str] = mapped_column(ForeignKey("organizations.id"), index=True)
    case_id: Mapped[str] = mapped_column(ForeignKey("cases.id"), index=True)
    link_id: Mapped[str] = mapped_column(ForeignKey("public_portal_links.id"), index=True)
    submitted_fields: Mapped[dict] = mapped_column(JSON, default=dict)
    attachment_ids: Mapped[list] = mapped_column(JSON, default=list)
    status: Mapped[str] = mapped_column(String(30), default="accepted")
    ip_hash: Mapped[str | None] = mapped_column(String(64))
    user_agent_hash: Mapped[str | None] = mapped_column(String(64))
