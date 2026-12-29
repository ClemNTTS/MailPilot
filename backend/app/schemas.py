from datetime import datetime
import re
from typing import Any, Literal
from pydantic import BaseModel, ConfigDict, EmailStr, Field, field_validator

from .answer_shapes import (
    DecisionRulesOut,
    DocumentErrorsOut,
    TextsOut,
    TrialInputOut,
    ValidationRulesOut,
)

# An answer always carries its fields, the defaulted ones too: its contract lists them as
# required, so the screens do not read as « maybe absent » what the server always sends.
# Not for a route that answers with response_model_exclude_unset.
ANSWER = ConfigDict(json_schema_serialization_defaults_required=True)
ANSWER_FROM_ROW = ConfigDict(from_attributes=True, json_schema_serialization_defaults_required=True)

FieldType = Literal[
    "text",
    "long_text",
    "integer",
    "decimal",
    "boolean",
    "date",
    "datetime",
    "email",
    "phone",
    "iban",
    "address",
    "registration_number",
    "enum",
    "document",
    "json",
]
SmtpSecurity = Literal["auto", "ssl", "starttls", "plain"]


class LoginIn(BaseModel):
    email: EmailStr
    password: str = Field(min_length=8)


class PasswordChange(BaseModel):
    current_password: str = Field(min_length=8)
    new_password: str = Field(min_length=12, max_length=200)


class OrganizationUpdate(BaseModel):
    name: str = Field(min_length=2, max_length=200)


# How the screens look: a mode, and the colour worn on each side. « light » and « dark »
# are the base colours; the stylesheet holds one class per other colour.
ThemeMode = Literal["system", "light", "dark"]
LightTheme = Literal[
    "light",
    "theme-ocean",
    "theme-forest",
    "theme-coral",
    "theme-lavender",
    "theme-amber",
    "theme-peony",
]
DarkTheme = Literal["dark", "theme-midnight", "theme-aurora", "theme-emerald", "theme-ember"]


# The languages the screens exist in.
Language = Literal["fr", "en"]


class PreferencesIn(BaseModel):
    """Only what is sent changes."""

    theme: ThemeMode | None = None
    theme_light: LightTheme | None = None
    theme_dark: DarkTheme | None = None
    language: Language | None = None


class UserOut(BaseModel):
    id: str
    email: EmailStr
    full_name: str
    role: str
    # The role as people read it; `role` is its key.
    role_name: str = ""
    is_active: bool
    # The password was chosen by somebody else: the person must choose their own.
    must_change_password: bool = False
    # Invited, no password chosen yet: nobody can sign in to this account.
    invitation_pending: bool = False
    model_config = ANSWER_FROM_ROW


class SessionUser(UserOut):
    """The signed-in account, with what it may do: the screens show or hide from this."""

    permissions: list[str]
    theme: str = "system"
    theme_light: str = "light"
    theme_dark: str = "dark"
    language: str | None = None


class UserPage(BaseModel):
    items: list[UserOut]
    page: int
    page_size: int
    total: int


class UserIn(BaseModel):
    email: EmailStr
    full_name: str
    role: str = Field(min_length=1, max_length=30)
    # Left out: the person receives a link to choose it (needs the application's sending
    # account). Given: a provisional password, to be changed at the first sign-in.
    password: str | None = Field(default=None, min_length=12, max_length=200)


class UserUpdate(BaseModel):
    full_name: str | None = None
    role: str | None = Field(default=None, min_length=1, max_length=30)
    is_active: bool | None = None
    password: str | None = Field(default=None, min_length=12, max_length=200)


class ResponseTemplate(BaseModel):
    subject: str = Field(min_length=1, max_length=300)
    body: str = Field(min_length=1, max_length=10000)


class ResponseTemplateOut(BaseModel):
    """A reply as it is stored: read without the limits of the form, so a row written
    before them still answers."""

    subject: str = ""
    body: str = ""
    model_config = ANSWER


def is_security_rule(rule_key: object) -> bool:
    """Controls whose result no case-type setting may change."""
    key = str(rule_key)
    return key == "malware_detected" or key.startswith("security:")


def settled_result(outcomes: object, rule_key: str, result: str) -> str:
    """The result of a check once the settings of its case type are applied.

    A setting says what a check that found something leads to. It never turns a check that
    passed into a question, and never touches a security control."""
    if result == "pass" or is_security_rule(rule_key) or not isinstance(outcomes, dict):
        return str(result)
    return str(outcomes.get(rule_key, result))


class CaseTypeIn(BaseModel):
    name: str
    description: str = ""
    response_templates: dict[str, ResponseTemplate] = Field(default_factory=dict)
    decision_rules: dict = Field(default_factory=dict)

    @field_validator("response_templates")
    @classmethod
    def valid_response_templates(
        cls,
        value: dict[str, ResponseTemplate],
    ) -> dict[str, ResponseTemplate]:
        import re

        allowed_kinds = {"acknowledgement", "incomplete", "complete", "warning", "off_topic"}
        unknown_kinds = set(value) - allowed_kinds
        if unknown_kinds:
            raise ValueError(f"Types de réponse inconnus : {', '.join(sorted(unknown_kinds))}")
        allowed_variables = {
            "reference",
            "missing_fields",
            "comment",
            "sender_email",
            "case_title",
        }
        for template in value.values():
            variables = set(
                re.findall(r"\{\{\s*([a-z_]+)\s*\}\}", template.subject + template.body)
            )
            unknown_variables = variables - allowed_variables
            if unknown_variables:
                raise ValueError(
                    f"Variables de réponse inconnues : {', '.join(sorted(unknown_variables))}"
                )
        return value

    @field_validator("decision_rules")
    @classmethod
    def valid_decision_rules(cls, value: dict) -> dict:
        allowed = {
            "minimum_completeness",
            "rule_outcomes",
            "warning_risk",
            "review_risk",
            "blocked_risk",
            "off_topic_threshold",
            "off_topic_reply",
        }
        unknown = set(value) - allowed
        if unknown:
            raise ValueError(f"Règles de décision inconnues : {', '.join(sorted(unknown))}")
        minimum = value.get("minimum_completeness", 100)
        if (
            isinstance(minimum, bool)
            or not isinstance(minimum, (int, float))
            or not 0 <= minimum <= 100
        ):
            raise ValueError("minimum_completeness doit être compris entre 0 et 100")
        share = value.get("off_topic_threshold", 40)
        if isinstance(share, bool) or not isinstance(share, (int, float)) or not 0 <= share <= 100:
            raise ValueError("off_topic_threshold doit être compris entre 0 et 100")
        if not isinstance(value.get("off_topic_reply", True), bool):
            raise ValueError("off_topic_reply doit valoir vrai ou faux")
        outcomes = value.get("rule_outcomes", {})
        protected = sorted(key for key in outcomes if is_security_rule(key))
        if isinstance(outcomes, dict) and protected:
            raise ValueError(
                "Un contrôle de sécurité ne peut pas être assoupli : " + ", ".join(protected)
            )
        if not isinstance(outcomes, dict) or any(
            result not in {"pass", "warning", "human_review", "blocked"}
            for result in outcomes.values()
        ):
            raise ValueError("rule_outcomes contient une décision invalide")
        for key in ("warning_risk", "review_risk", "blocked_risk"):
            if value.get(key, "medium") not in {"low", "medium", "high"}:
                raise ValueError(f"{key} doit valoir low, medium ou high")
        return value


class CaseTypeTestIn(BaseModel):
    values: dict[str, str | int | float | bool] = Field(default_factory=dict)


class CaseTypeDuplicate(BaseModel):
    name: str | None = Field(default=None, min_length=2, max_length=200)


class CaseTypeOut(BaseModel):
    id: str
    family_id: str | None = None
    previous_version_id: str | None = None
    name: str
    description: str
    response_templates: dict[str, ResponseTemplateOut] = Field(default_factory=dict)
    decision_rules: DecisionRulesOut = Field(default_factory=dict)
    version: int
    status: str
    published_at: datetime | None = None
    is_active: bool
    # The version of this type that new cases use; none before the first publication.
    active_version: int | None = None
    active_version_id: str | None = None
    catalog_key: str | None = None
    catalog_version: int | None = None
    created_at: datetime
    updated_at: datetime
    model_config = {"from_attributes": True}


class CaseTypePage(BaseModel):
    items: list[CaseTypeOut]
    page: int
    page_size: int
    total: int


class CatalogFieldOut(BaseModel):
    key: str
    label: str
    description: str
    field_type: FieldType
    required: bool
    accepted_sources: list[str]
    allowed_document_types: list[str]
    # Rules by name, each with its own kind of value: the field form reads them.
    validation_rules: ValidationRulesOut


class CatalogTemplateOut(BaseModel):
    name: str
    title: str
    lines: list[str]


class CatalogPresetOut(BaseModel):
    model_config = ANSWER
    key: str
    version: int
    name: str
    summary: str
    icon: str
    fields: list[CatalogFieldOut]
    expected_documents: list[str]
    coherence_rules: list[str]
    thresholds: dict[str, float]
    procedure: str
    demo: list[str]
    template: CatalogTemplateOut | None = None
    installed: bool = False
    installed_case_type_id: str | None = None
    installed_catalog_version: int | None = None
    update_available: bool = False


class CatalogPage(BaseModel):
    items: list[CatalogPresetOut]
    page: int
    page_size: int
    total: int


class EmailPreview(BaseModel):
    subject: str
    sender: str
    body_excerpt: str


class AttachmentPreview(BaseModel):
    filename: str
    declared_mime: str
    detected_mime: str
    size: int
    status: str
    security_reason: str | None = None
    characters: int
    page_count: int | None = None
    text_excerpt: str | None = None


class ValueSource(BaseModel):
    """Where a value was read: the e-mail or one of its attachments."""

    model_config = ANSWER
    type: str
    filename: str | None = None
    excerpt: str | None = None


class ExtractionMetrics(BaseModel):
    """What an extraction cost. Each engine reports what it knows: the rest is null."""

    model_config = ANSWER
    provider: str | None = None
    model: str | None = None
    input_tokens: int | None = None
    output_tokens: int | None = None
    tokens: int | None = None
    estimated_cost: float | None = None
    cost_known: bool | None = None
    duration_ms: float | None = None
    repaired: bool | None = None
    ungrounded_fields: list[str] | None = None


class FieldPreview(BaseModel):
    model_config = ANSWER
    key: str
    label: str
    found: bool
    required: bool
    confidence: float
    result: str
    raw_value: str | None = None
    normalized_value: Any = None
    explanation: str | None = None
    source: ValueSource | None = None


class CaseTypeEmailPreview(BaseModel):
    email: EmailPreview
    attachments: list[AttachmentPreview]
    values: list[FieldPreview]
    missing_fields: list[str]
    prompt_injection_detected: bool
    metrics: ExtractionMetrics


class FieldIn(BaseModel):
    key: str = Field(pattern=r"^[a-z][a-z0-9_]*$")
    label: str
    description: str
    field_type: FieldType = "text"
    required: bool = False
    validation_rules: dict = Field(default_factory=dict)
    accepted_sources: list[str] = Field(default_factory=list)
    allowed_document_types: list[str] = Field(default_factory=list)
    is_active: bool = True
    order_index: int = 0
    ai_optimized_description: str | None = None

    @field_validator("validation_rules")
    @classmethod
    def valid_rules(cls, value: dict) -> dict:
        checks = value.get("cross_checks", [])
        if not isinstance(checks, list):
            raise ValueError("cross_checks doit être une liste")
        for check in checks:
            if not isinstance(check, dict) or not isinstance(check.get("with"), str):
                raise ValueError("Chaque cohérence doit référencer un champ avec « with »")
            if check.get("operator", "equals") not in {
                "equals",
                "not_equals",
                "contains",
                "date_before",
                "date_after",
                "country_matches_iban",
            }:
                raise ValueError("Opérateur de cohérence inconnu")
            if check.get("on_failure", "human_review") not in {
                "warning",
                "human_review",
                "blocked",
            }:
                raise ValueError("Décision d’échec invalide")
        if "regex" in value:
            try:
                re.compile(str(value["regex"]))
            except re.error as exc:
                raise ValueError(f"Expression régulière invalide : {exc}") from exc
        if "allowed_values" in value and not isinstance(value["allowed_values"], list):
            raise ValueError("allowed_values doit être une liste")
        if "min" in value and "max" in value and float(value["min"]) > float(value["max"]):
            raise ValueError("La borne min doit être inférieure à max")
        return value

    @field_validator("accepted_sources")
    @classmethod
    def valid_sources(cls, value: list[str]) -> list[str]:
        allowed = {
            "email_subject",
            "email_body",
            "email",
            "attachment",
            "thread",
            "portal",
            "external_portal",
        }
        unknown = set(value) - allowed
        if unknown:
            raise ValueError(f"Sources inconnues : {', '.join(sorted(unknown))}")
        return list(dict.fromkeys(value))

    @field_validator("allowed_document_types")
    @classmethod
    def valid_document_types(cls, value: list[str]) -> list[str]:
        if any(not re.fullmatch(r"[a-z][a-z0-9_-]{0,59}", item) for item in value):
            raise ValueError("Les types de documents doivent être des identifiants techniques")
        return list(dict.fromkeys(value))


class FieldOut(FieldIn):
    id: str
    # The same rules as on the way in, now with their names: see answer_shapes.
    validation_rules: ValidationRulesOut = Field(default_factory=dict)
    case_type_id: str
    created_at: datetime
    updated_at: datetime
    model_config = ANSWER_FROM_ROW


class FieldPage(BaseModel):
    items: list[FieldOut]
    page: int
    page_size: int
    total: int


class MailboxIn(BaseModel):
    name: str
    email_address: EmailStr
    provider: str = Field(default="custom", min_length=2, max_length=30)
    host: str
    port: int = Field(default=993, ge=1, le=65535)
    smtp_host: str | None = None
    smtp_port: int = Field(default=465, ge=1, le=65535)
    smtp_security: SmtpSecurity = "auto"
    username: str = ""
    password: str | None = None
    use_tls: bool = True
    imap_folder: str = Field(default="INBOX", min_length=1, max_length=250)
    sync_batch_size: int = Field(default=100, ge=1, le=1000)
    sync_enabled: bool = True
    auto_reply_enabled: bool = True
    case_type_id: str | None = None
    # The other case types this mailbox may open, and how sure the automatic choice
    # between them has to be.
    additional_case_type_ids: list[str] = Field(default_factory=list, max_length=9)
    routing_threshold: float = Field(default=0.7, ge=0, le=1)
    auth_mode: Literal["password", "oauth"] = "password"


class MailboxUpdate(BaseModel):
    name: str | None = None
    email_address: EmailStr | None = None
    provider: str | None = Field(default=None, min_length=2, max_length=30)
    host: str | None = None
    port: int | None = Field(default=None, ge=1, le=65535)
    smtp_host: str | None = None
    smtp_port: int | None = Field(default=None, ge=1, le=65535)
    smtp_security: SmtpSecurity | None = None
    username: str | None = None
    password: str | None = Field(default=None, min_length=1)
    use_tls: bool | None = None
    imap_folder: str | None = Field(default=None, min_length=1, max_length=250)
    sync_batch_size: int | None = Field(default=None, ge=1, le=1000)
    sync_enabled: bool | None = None
    auto_reply_enabled: bool | None = None
    case_type_id: str | None = None
    additional_case_type_ids: list[str] | None = Field(default=None, max_length=9)
    routing_threshold: float | None = Field(default=None, ge=0, le=1)
    auth_mode: Literal["password", "oauth"] | None = None


class MailboxOut(BaseModel):
    id: str
    name: str
    email_address: EmailStr
    provider: str
    host: str
    port: int
    smtp_host: str | None
    smtp_port: int
    smtp_security: SmtpSecurity
    username: str
    use_tls: bool
    imap_folder: str
    sync_batch_size: int
    sync_enabled: bool
    status: str
    last_uid_processed: int | None
    last_sync_at: datetime | None
    last_sync_duration_ms: float | None
    last_sync_message_count: int
    last_sync_error: str | None
    auto_reply_enabled: bool
    case_type_id: str | None
    additional_case_type_ids: list[str] = Field(default_factory=list)
    routing_threshold: float = 0.7
    auth_mode: str
    is_example: bool = False

    @field_validator("additional_case_type_ids", mode="before")
    @classmethod
    def no_list_is_an_empty_one(cls, value: list[str] | None) -> list[str]:
        return value or []

    @field_validator("routing_threshold", mode="before")
    @classmethod
    def no_threshold_is_the_usual_one(cls, value: float | None) -> float:
        return 0.7 if value is None else value

    created_at: datetime
    updated_at: datetime
    model_config = ANSWER_FROM_ROW


class IgnoredEmailOut(BaseModel):
    id: str
    mailbox_id: str
    mailbox_name: str
    reason: str
    subject: str
    sender: str | None = None
    received_at: datetime


class MailboxPage(BaseModel):
    items: list[MailboxOut]
    page: int
    page_size: int
    total: int


class MailProviderPreset(BaseModel):
    model_config = ANSWER
    id: str
    label: str
    description: str
    imap_host: str
    imap_port: int
    imap_tls: bool
    smtp_host: str
    smtp_port: int
    smtp_security: SmtpSecurity
    username_hint: str
    credential_hint: str
    help_url: str | None
    requires_app_password: bool
    oauth_ready: bool
    oauth_demo: bool = False
    oauth_provider: str | None = None
    password_supported: bool = True
    setup_steps: list[str] = Field(default_factory=list)
    setup_url: str | None = None
    notice: str | None = None
    domains: list[str]


class MailProviderDetection(BaseModel):
    provider: MailProviderPreset
    confidence: float
    reason: str


class OAuthAuthorizeOut(BaseModel):
    authorization_url: str
    provider: Literal["gmail", "microsoft"]
    expires_in: int


class OAuthStatus(BaseModel):
    mailbox_id: str
    provider: str | None
    status: str
    connected: bool
    account: str | None
    scopes: list[str]
    expires_at: datetime | None
    token_version: int
    last_rotated_at: datetime | None
    last_diagnostic_at: datetime | None


class OAuthDiagnostic(BaseModel):
    ok: bool
    account: str | None
    permissions: list[str]


class OrganizationOut(BaseModel):
    id: str
    name: str
    slug: str
    created_at: datetime
    updated_at: datetime
    model_config = {"from_attributes": True}


class OrganizationSettingsIn(BaseModel):
    high_confidence_threshold: float = Field(default=0.9, ge=0, le=1)
    human_review_threshold: float = Field(default=0.7, ge=0, le=1)
    max_auto_replies_per_case: int = Field(default=1, ge=0, le=10)
    ai_max_cases_per_minute: int = Field(default=5, ge=0, le=600)
    attachment_max_size_mb: int = Field(default=15, ge=1, le=100)
    automatic_responses_enabled: bool = True
    ocr_enabled: bool = True
    ocr_languages: str = Field(default="fra+eng", pattern=r"^[a-z]{3}(?:\+[a-z]{3})*$")
    retention_days: int = Field(default=365, ge=1, le=3650)
    rag_min_score: float = Field(default=0.05, ge=0, le=1)


class OrganizationSettingsOut(BaseModel):
    """The settings as they are stored: every one of them, always."""

    high_confidence_threshold: float
    human_review_threshold: float
    max_auto_replies_per_case: int
    ai_max_cases_per_minute: int
    attachment_max_size_mb: int
    automatic_responses_enabled: bool
    ocr_enabled: bool
    ocr_languages: str
    retention_days: int
    rag_min_score: float
    model_config = {"from_attributes": True}


class CaseOut(BaseModel):
    id: str
    external_reference: str
    title: str
    sender_email: str
    status: str
    completeness_score: float
    risk_level: str
    received_at: datetime


class SavedViewIn(BaseModel):
    name: str = Field(min_length=1, max_length=150)
    filters: dict = Field(default_factory=dict)
    sort_by: str = Field(
        default="updated_at",
        pattern="^(updated_at|received_at|external_reference|status|completeness_score|risk_level)$",
    )
    sort_direction: str = Field(default="desc", pattern="^(asc|desc)$")
    is_shared: bool = False


class ValueCorrection(BaseModel):
    display_value: str
    normalized_value: dict | None = None
    comment: str | None = None


class CaseValueCorrection(ValueCorrection):
    source_type: str = Field(default="human", pattern="^(human|email|attachment|external)$")


class ResolveReview(BaseModel):
    decision: str = Field(pattern="^(approved|rejected)$")
    comment: str = Field(min_length=3, max_length=2000)
    notify_sender: bool = True
    # A refusal needs words a template cannot write: it is announced only with a message
    # the reviewer wrote for the correspondent. The justification above stays internal.
    sender_message: str | None = Field(default=None, max_length=2000)


class DecisionComment(BaseModel):
    comment: str = Field(min_length=3, max_length=2000)
    notify_sender: bool = True


class AssignReview(BaseModel):
    assigned_to: str
    due_at: datetime | None = None


class InformationRequest(BaseModel):
    fields: list[str] = Field(default_factory=list, max_length=30)
    comment: str | None = Field(default=None, max_length=1000)


class EmailIn(BaseModel):
    mailbox_id: str
    provider_message_id: str
    provider_thread_id: str | None = None
    internet_message_id: str | None = None
    in_reply_to: str | None = None
    references_header: str | None = None
    sender: EmailStr
    subject: str
    body_text: str = ""


class LLMField(BaseModel):
    key: str
    found: bool
    raw_value: str | None = None
    normalized_value: str | int | float | bool | dict | None = None
    confidence: float = Field(ge=0, le=1)
    source_excerpt: str | None = None
    reasoning_summary: str | None = None


class LLMExtraction(BaseModel):
    fields: list[LLMField]


class TemplateUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=300)
    description: str | None = Field(default=None, max_length=5000)
    variable_mapping: dict[str, str] = Field(default_factory=dict)


class TemplateTest(BaseModel):
    case_id: str


class PipelineStep(BaseModel):
    id: str
    name: str
    status: str
    attempts: int
    started_at: datetime | None = None
    finished_at: datetime | None = None
    error: str | None = None
    metrics: dict = Field(default_factory=dict)
    ai_cost: float = 0
    model_config = ANSWER_FROM_ROW


class PipelineRun(BaseModel):
    id: str
    status: str
    trigger: str
    requested_steps: list[str] = Field(default_factory=list)
    started_at: datetime | None = None
    finished_at: datetime | None = None
    error: str | None = None
    steps: list[PipelineStep] = Field(default_factory=list)


class PipelineRunPage(BaseModel):
    items: list[PipelineRun]
    page: int
    page_size: int
    total: int


class ExtractionEvidence(BaseModel):
    source_type: str
    source_email_id: str | None = None
    source_attachment_id: str | None = None
    source_page: int | None = None
    source_coordinates: dict | None = None
    source_excerpt: str | None = None
    extraction_method: str
    confidence: float = Field(ge=0, le=1)


class ExtractedValue(ExtractionEvidence):
    id: str
    raw_value: str | None = None
    normalized_value: dict | None = None
    display_value: str | None = None
    status: str
    manually_corrected: bool
    corrected_by: str | None = None
    corrected_at: datetime | None = None
    model_config = {"from_attributes": True}


class CaseFieldValue(BaseModel):
    field_id: str
    key: str
    label: str
    field_type: str
    required: bool
    value: ExtractedValue | None = None
    evidence: ExtractionEvidence | None = None


class ValidationResult(BaseModel):
    id: str
    validation_type: str
    rule_key: str
    result: Literal["pass", "warning", "human_review", "review", "blocked"]
    severity: str
    confidence: float = Field(ge=0, le=1)
    title: str
    explanation: str
    evidence: dict = Field(default_factory=dict)
    procedure_chunk_ids: list[str] = Field(default_factory=list)
    model_config = {"from_attributes": True}


class ProcedureCitation(BaseModel):
    id: str
    procedure_document_id: str | None = None
    procedure_chunk_id: str | None = None
    conclusion_key: str
    conclusion: str
    excerpt: str | None = None
    page: int | None = None
    score: float
    status: str
    procedure_name: str | None = None
    procedure_version: int | None = None
    model_config = {"from_attributes": True}


class ReviewAssignment(BaseModel):
    id: str
    assigned_to: str | None = None
    assigned_name: str | None = None
    status: str


class TemplateVersion(BaseModel):
    id: str
    name: str
    description: str
    file_type: Literal["docx", "pptx", "xlsx"]
    original_filename: str
    detected_variables: list[str] = Field(default_factory=list)
    variable_mapping: dict[str, str] = Field(default_factory=dict)
    version: int
    status: str
    security_status: str
    security_detail: str | None = None
    created_at: datetime
    updated_at: datetime
    model_config = {"from_attributes": True}


class DocumentInputSnapshot(BaseModel):
    """What a document was generated from; empty until the generation has run."""

    template_version: int | None = None
    # Template variable → field it is filled from, then → the value written.
    mapping: dict[str, str] | None = None
    values: TextsOut | None = None


class GeneratedDocument(BaseModel):
    id: str
    case_id: str
    template_id: str
    filename: str
    generation_status: str
    input_snapshot: DocumentInputSnapshot = Field(default_factory=DocumentInputSnapshot)
    errors: DocumentErrorsOut = Field(default_factory=dict)
    status: str | None = None
    download_url: str | None = None
    created_at: datetime
    updated_at: datetime
    model_config = {"from_attributes": True}


class CaseDetailCase(BaseModel):
    id: str
    external_reference: str
    title: str
    sender_email: str
    sender_name: str | None = None
    status: str
    completeness_score: float
    risk_level: str
    current_step: str | None = None
    # "to_choose" while a person has to say which case type this is; "ai" or "human"
    # once chosen; empty when the mailbox opens one type only.
    type_choice: str | None = None
    received_at: datetime
    completed_at: datetime | None = None
    created_at: datetime
    updated_at: datetime
    model_config = {"from_attributes": True}


class EmailMessageOut(BaseModel):
    id: str
    direction: str
    sender: str
    recipients: list[str]
    cc: list[str] = Field(default_factory=list)
    subject: str
    body_text: str
    body_html: str | None = None
    received_at: datetime
    sent_at: datetime | None = None
    processing_status: str
    send_status: str | None = None
    send_error: str | None = None
    model_config = {"from_attributes": True}


class HumanReviewOut(BaseModel):
    id: str
    assigned_to: str | None = None
    status: str
    reason: str
    priority: str
    due_at: datetime | None = None
    decision: str | None = None
    comment: str | None = None
    created_at: datetime
    resolved_at: datetime | None = None
    model_config = {"from_attributes": True}


class AuditEventOut(BaseModel):
    id: str
    event_type: str
    entity_type: str
    entity_id: str
    message: str
    previous_value: dict | None = None
    new_value: dict | None = None
    created_at: datetime
    model_config = {"from_attributes": True}


class CaseDetailAttachment(BaseModel):
    id: str
    filename: str
    mime_type: str
    size: int
    status: str
    document_type: str | None
    page_count: int | None
    security_reason: str | None
    antivirus_status: str | None
    download_url: str


class CaseTypeApplied(BaseModel):
    """The type a case was handled with: a case keeps its version when the type moves on."""

    id: str
    name: str
    version: int
    is_active: bool
    # The version new cases use now, when it is not this one.
    active_version: int | None = None
    model_config = {"from_attributes": True}


class CaseDetail(BaseModel):
    case: CaseDetailCase
    case_type: CaseTypeApplied | None = None
    emails: list[EmailMessageOut]
    attachments: list[CaseDetailAttachment]
    values: list[CaseFieldValue]
    validations: list[ValidationResult]
    procedure_citations: list[ProcedureCitation]
    reviews: list[HumanReviewOut]
    pipeline: list[PipelineRun]
    documents: list[GeneratedDocument]
    templates: list[TemplateVersion]
    audit: list[AuditEventOut]


class SandboxAttachmentIn(BaseModel):
    filename: str = Field(min_length=1, max_length=500)
    mime_type: str = Field(default="text/plain", max_length=150)
    extracted_text: str = Field(default="", max_length=200_000)


class SandboxRunIn(BaseModel):
    case_type_id: str
    name: str = Field(min_length=2, max_length=200)
    sender: EmailStr
    subject: str = Field(min_length=1, max_length=500)
    body: str = Field(min_length=1, max_length=200_000)
    raw_eml: str | None = Field(default=None, max_length=500_000)
    attachments: list[SandboxAttachmentIn] = Field(default_factory=list, max_length=20)
    service_mode: Literal["simulated", "real"] = "simulated"


class SandboxValidation(BaseModel):
    model_config = ANSWER
    key: str
    label: str
    result: str
    explanation: str = ""
    evidence: ValueSource | None = None


class SandboxTimelineStep(BaseModel):
    model_config = ANSWER
    index: int
    step: str
    status: str
    detail: str
    duration_ms: float | None = None
    attempts: int | None = None


class SandboxReplyPreview(BaseModel):
    model_config = ANSWER
    subject: str = ""
    body: str = ""


class SandboxRag(BaseModel):
    model_config = ANSWER
    status: str = ""
    conclusion: str = ""
    # A trial searches no procedure: the list is there for the shape, and stays empty.
    citations: list[Any] = Field(default_factory=list)


class SandboxSafety(BaseModel):
    model_config = ANSWER
    production_writes: int = 0
    emails_sent: int = 0
    files_persisted: int = 0
    prompt_injection_ignored: bool = False


class SandboxExecution(BaseModel):
    model_config = ANSWER
    duration_ms: float = 0
    provider: str | None = None
    model: str | None = None
    tokens: int = 0
    estimated_cost: float = 0


class SandboxResult(BaseModel):
    """The result of a trial, as it was stored when it ran (sandbox/service.py).

    Every part has a default: a trial stored without one of them still answers."""

    model_config = ANSWER
    email: EmailPreview | None = None
    attachments: list[AttachmentPreview] = Field(default_factory=list)
    values: list[FieldPreview] = Field(default_factory=list)
    missing_fields: list[str] = Field(default_factory=list)
    prompt_injection_detected: bool = False
    metrics: ExtractionMetrics = Field(default_factory=ExtractionMetrics)
    validations: list[SandboxValidation] = Field(default_factory=list)
    completeness: float = 0
    decision: str = ""
    reply_preview: SandboxReplyPreview = Field(default_factory=SandboxReplyPreview)
    rag: SandboxRag = Field(default_factory=SandboxRag)
    timeline: list[SandboxTimelineStep] = Field(default_factory=list)
    safety: SandboxSafety = Field(default_factory=SandboxSafety)
    service_mode_requested: str | None = None
    service_mode_used: str | None = None
    execution: SandboxExecution | None = None


class SandboxRunOut(BaseModel):
    id: str
    case_type_id: str
    name: str
    service_mode: str
    status: str
    input_snapshot: TrialInputOut
    result_snapshot: SandboxResult
    created_at: datetime
    model_config = {"from_attributes": True}


class SandboxRunPage(BaseModel):
    items: list[SandboxRunOut]
    page: int
    page_size: int
    total: int


class SandboxChange(BaseModel):
    """A value two trials read differently; null on the side that did not have the field."""

    key: str
    before: FieldPreview | None
    after: FieldPreview | None


class SandboxComparison(BaseModel):
    left: SandboxRunOut
    right: SandboxRunOut
    changes: list[SandboxChange]


class ExceptionCommentIn(BaseModel):
    comment: str = Field(min_length=2, max_length=5000)


class ExceptionCommentOut(BaseModel):
    id: str
    user_id: str
    comment: str
    created_at: datetime
    model_config = {"from_attributes": True}


class EvidenceLine(BaseModel):
    label: str
    value: str


class ExceptionHistoryEvent(BaseModel):
    """A line of the activity log about a problem."""

    id: str
    event_type: str
    message: str
    created_at: str
    user_id: str | None


class OperationalExceptionOut(BaseModel):
    id: str
    case_id: str | None = None
    exception_type: str
    source_key: str
    cause: str
    risk_level: str
    evidence: dict
    evidence_lines: list[EvidenceLine] = Field(default_factory=list)
    recommended_actions: list[str]
    pipeline_step: str | None = None
    status: str
    priority: str
    assigned_to: str | None = None
    locked_by: str | None = None
    locked_at: datetime | None = None
    sla_due_at: datetime | None = None
    resolution: str | None = None
    resolved_by: str | None = None
    resolved_at: datetime | None = None
    created_at: datetime
    updated_at: datetime
    case_reference: str | None = None
    case_title: str | None = None
    comments: list[ExceptionCommentOut] = Field(default_factory=list)
    history: list[ExceptionHistoryEvent] = Field(default_factory=list)
    model_config = {"from_attributes": True}


class OperationalExceptionPage(BaseModel):
    items: list[OperationalExceptionOut]
    page: int
    page_size: int
    total: int


class ExceptionAssignIn(BaseModel):
    user_id: str | None = None


class ExceptionPriorityIn(BaseModel):
    priority: Literal["low", "normal", "high", "urgent"]


class ExceptionResolutionIn(BaseModel):
    resolution: str = Field(min_length=2, max_length=5000)
    recalculate: bool = True


class ExceptionBulkIn(BaseModel):
    ids: list[str] = Field(min_length=1, max_length=100)
    action: Literal["assign", "priority", "resolve"]
    assigned_to: str | None = None
    # Former name of `assigned_to`, still read so an older screen keeps working.
    user_id: str | None = None
    priority: Literal["low", "normal", "high", "urgent"] | None = None
    resolution: str | None = Field(default=None, max_length=5000)


class ExceptionSavedViewIn(BaseModel):
    name: str = Field(min_length=2, max_length=150)
    filters: dict = Field(default_factory=dict)
    sort_by: str = "priority"
    sort_direction: Literal["asc", "desc"] = "desc"
    is_shared: bool = False


class ExceptionSavedViewOut(ExceptionSavedViewIn):
    id: str
    user_id: str
    created_at: datetime
    model_config = ANSWER_FROM_ROW


class PublicPortalLinkIn(BaseModel):
    recipient_email: EmailStr
    allowed_field_keys: list[str] = Field(default_factory=list, max_length=100)
    requested_documents: list[str] = Field(default_factory=list, max_length=20)
    expires_in_hours: int = Field(default=72, ge=1, le=720)
    max_uses: int = Field(default=1, ge=1, le=10)


class PublicPortalLinkOut(BaseModel):
    id: str
    case_id: str
    recipient_email: EmailStr
    allowed_field_keys: list[str]
    requested_documents: list[str]
    expires_at: datetime
    max_uses: int
    use_count: int
    status: str
    revoked_at: datetime | None
    created_at: datetime


class PublicPortalLinkCreated(PublicPortalLinkOut):
    public_url: str


class PublicPortalField(BaseModel):
    key: str
    label: str
    description: str
    field_type: str
    required: bool
    value: str | None


class PublicPortalConstraints(BaseModel):
    max_file_size_mb: int
    accepted_formats: list[str]


class PublicPortalContext(BaseModel):
    model_config = ANSWER
    available: bool = True
    reference: str | None = None
    title: str | None = None
    expires_at: datetime | None = None
    remaining_uses: int = 0
    fields: list[PublicPortalField] = Field(default_factory=list)
    requested_documents: list[str] = Field(default_factory=list)
    # Null when the link is not available: nothing can be sent then.
    constraints: PublicPortalConstraints | None = None


class PublicPortalAttachmentIn(BaseModel):
    filename: str = Field(min_length=1, max_length=180)
    mime_type: str = Field(min_length=1, max_length=150)
    content_base64: str = Field(min_length=4, max_length=140_000_000)


class PublicPortalSubmissionIn(BaseModel):
    fields: dict[str, str] = Field(default_factory=dict)
    attachments: list[PublicPortalAttachmentIn] = Field(default_factory=list, max_length=20)
    confirmed: Literal[True]


class PublicPortalConfirmation(BaseModel):
    submission_id: str
    reference: str
    message: str


class AssignableUser(BaseModel):
    id: str
    full_name: str
    role: str
    role_name: str = ""
    model_config = ANSWER_FROM_ROW


class AssignableUsers(BaseModel):
    items: list[AssignableUser]


class WorkQueueCount(BaseModel):
    open: int


class WorkSummary(BaseModel):
    decisions: WorkQueueCount
    problems: WorkQueueCount


class ReviewPriorityIn(BaseModel):
    priority: Literal["low", "normal", "high", "urgent"]


class CaseTypeChoice(BaseModel):
    case_type_id: str


class CaseTypeOption(BaseModel):
    id: str
    name: str
    description: str
    current: bool
