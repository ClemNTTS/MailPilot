"""The shape of the answers that are stored as JSON and were declared as free dictionaries.

Two things are kept apart, on purpose.

What the server sends is the stored value, untouched: ``Described`` gives a field the
type it had (a dictionary of anything) and nothing reads, orders or converts its keys.
A model would add ``null`` for every key a row does not have and drop every key it does
not name; even a ``TypedDict`` writes its named keys first and turns ``true`` into ``1``
where a number is expected. A screen sends some of these values back as it received them
(the decision rules, the rules of a field): they must come back as they left.

What the contract says is the shape below: the names of the keys, and a type for those
the server checks on the way in. A key whose value an administrator types by hand, and
that no validator checks, stays ``JsonValue``: free, and counted as such.

So the contract describes, and does not enforce: a row written outside the API with
another shape is sent as it is, as it was before.
"""

from typing import Annotated, Any, TypedDict

from pydantic import ConfigDict, GetJsonSchemaHandler, JsonValue, TypeAdapter
from pydantic.config import JsonDict
from pydantic.json_schema import JsonSchemaValue
from pydantic_core import CoreSchema


class Described:
    """``Annotated[dict[str, Any], Described(Shape)]``: sent as stored, described as Shape."""

    def __init__(self, shape: Any) -> None:
        self.shape = shape

    def __get_pydantic_json_schema__(
        self, _: CoreSchema, handler: GetJsonSchemaHandler
    ) -> JsonSchemaValue:
        return handler(TypeAdapter(self.shape).core_schema)


# Keys that are not named are kept, as they were when the field was a free dictionary.
# And no key is announced as always there: an answer model that lists its defaulted
# fields as required (schemas.ANSWER) would otherwise say so of these keys too.
def _nothing_required(schema: JsonDict) -> None:
    schema.pop("required", None)


OPEN = ConfigDict(extra="allow", json_schema_extra=_nothing_required)


class DecisionRules(TypedDict, total=False):
    """Checked on the way in by ``CaseTypeIn.valid_decision_rules``."""

    __pydantic_config__ = OPEN  # type: ignore[misc]
    minimum_completeness: int | float
    off_topic_threshold: int | float
    off_topic_reply: bool
    rule_outcomes: dict[str, str]
    warning_risk: str
    review_risk: str
    blocked_risk: str


# Functional form: « with » is a word of the language.
CrossCheck = TypedDict(
    "CrossCheck",
    {"with": str, "operator": str, "on_failure": str, "title": JsonValue},
    total=False,
)
CrossCheck.__pydantic_config__ = OPEN  # type: ignore[attr-defined]


class ValidationRules(TypedDict, total=False):
    """The rules of a field. ``FieldIn.valid_rules`` checks the first three; the others
    are read by the validators but typed by hand in the field form, and kept as typed."""

    __pydantic_config__ = OPEN  # type: ignore[misc]
    cross_checks: list[CrossCheck]
    regex: JsonValue
    allowed_values: list[JsonValue]
    on_failure: JsonValue
    min_length: JsonValue
    max_length: JsonValue
    must_be_past: JsonValue
    must_be_future: JsonValue
    max_age_days: JsonValue
    country: JsonValue
    holder_match_threshold: JsonValue


class DocumentErrors(TypedDict, total=False):
    """Why a document was not generated, and when the retention removed its file."""

    __pydantic_config__ = OPEN  # type: ignore[misc]
    message: str
    retention_deleted_at: str


class TrialAttachment(TypedDict, total=False):
    __pydantic_config__ = OPEN  # type: ignore[misc]
    filename: str
    mime_type: str
    extracted_text: str


class TrialInput(TypedDict, total=False):
    """What a trial was run on: the request, as it was sent."""

    __pydantic_config__ = OPEN  # type: ignore[misc]
    case_type_id: str
    name: str
    sender: str
    subject: str
    body: str
    raw_eml: str | None
    attachments: list[TrialAttachment]
    service_mode: str


class DeliveryBody(TypedDict, total=False):
    """What a connector receives. ``document`` is only there for a document connector."""

    __pydantic_config__ = OPEN  # type: ignore[misc]
    event: str
    test: bool
    data: dict[str, JsonValue]
    document: dict[str, JsonValue]


# The target of a mapping: nested as its dotted paths say, a text or nothing at each end.
type MappingTarget = dict[str, str | None | MappingTarget]

type Stored = dict[str, Any]
DecisionRulesOut = Annotated[Stored, Described(DecisionRules)]
ValidationRulesOut = Annotated[Stored, Described(ValidationRules)]
DocumentErrorsOut = Annotated[Stored, Described(DocumentErrors)]
TrialInputOut = Annotated[Stored, Described(TrialInput)]
DeliveryBodyOut = Annotated[Stored, Described(DeliveryBody)]
MappingTargetOut = Annotated[Stored, Described(MappingTarget)]
# The values a document was filled with, and the lines of the JSON export.
TextsOut = Annotated[Stored, Described(dict[str, str | None])]
ExportLineOut = Annotated[Stored, Described(dict[str, str | int | float | None])]
