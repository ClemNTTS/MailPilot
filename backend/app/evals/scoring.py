"""Field-level comparison between an extracted value and its reference."""

import re
import unicodedata
from datetime import date
from decimal import Decimal, InvalidOperation
from enum import StrEnum

from ..schemas import LLMField

TEXT_MATCH_THRESHOLD = 0.8

MONTHS = {
    "janvier": 1,
    "fevrier": 2,
    "mars": 3,
    "avril": 4,
    "mai": 5,
    "juin": 6,
    "juillet": 7,
    "aout": 8,
    "septembre": 9,
    "octobre": 10,
    "novembre": 11,
    "decembre": 12,
}


class Outcome(StrEnum):
    CORRECT = "correct"  # expected a value, got the right one
    WRONG = "wrong"  # expected a value, got another one
    MISSED = "missed"  # expected a value, got nothing
    HALLUCINATED = "hallucinated"  # expected nothing, got a value
    ABSENT_OK = "absent_ok"  # expected nothing, got nothing


def _fold(value: str) -> str:
    decomposed = unicodedata.normalize("NFKD", value)
    return "".join(char for char in decomposed if not unicodedata.combining(char)).casefold()


def _tokens(value: str) -> list[str]:
    return re.findall(r"[a-z0-9]+", _fold(value))


def _date(value: str) -> str | None:
    folded = _fold(value).strip()
    if match := re.search(r"(\d{4})-(\d{1,2})-(\d{1,2})", folded):
        year, month, day = (int(part) for part in match.groups())
    elif match := re.search(r"(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})", folded):
        day, month, year = (int(part) for part in match.groups())
    elif match := re.fullmatch(r"(\d{1,2})[/.-](\d{1,2})[/.-](\d{2})", folded):
        day, month, year = (int(part) for part in match.groups())
        year += 2000
    elif match := re.search(r"(\d{1,2})(?:er)?\s+([a-z]+)\s+(\d{4})", folded):
        month_number = MONTHS.get(match.group(2))
        if month_number is None:
            return None
        day, month, year = int(match.group(1)), month_number, int(match.group(3))
    else:
        return None
    try:
        return date(year, month, day).isoformat()
    except ValueError:
        return None


def _decimal(value: str) -> Decimal | None:
    cleaned = re.sub(r"[^\d,.-]", "", value.replace(" ", "").replace(" ", ""))
    if not cleaned:
        return None
    if "," in cleaned and "." in cleaned:
        # The last separator is the decimal one: "1.250,50" or "1,250.50".
        decimal_separator = "," if cleaned.rfind(",") > cleaned.rfind(".") else "."
        thousands = "." if decimal_separator == "," else ","
        cleaned = cleaned.replace(thousands, "").replace(decimal_separator, ".")
    else:
        cleaned = cleaned.replace(",", ".")
    try:
        return Decimal(cleaned)
    except InvalidOperation:
        return None


def values_match(field_type: str, expected: str, actual: str) -> bool:
    if field_type == "iban":
        return re.sub(r"[\s-]", "", expected).upper() == re.sub(r"[\s-]", "", actual).upper()
    if field_type == "email":
        return expected.strip().casefold() == actual.strip().casefold()
    if field_type == "registration_number":
        left, right = re.sub(r"\D", "", expected), re.sub(r"\D", "", actual)
        if not left or not right:
            return False
        # A 9-digit SIREN is the prefix of the 14-digit SIRET of the same company.
        short, long = sorted((left, right), key=len)
        return left == right or (len(short) == 9 and len(long) == 14 and long.startswith(short))
    if field_type in {"date", "datetime"}:
        left_date, right_date = _date(expected), _date(actual)
        return left_date is not None and left_date == right_date
    if field_type in {"decimal", "integer", "number"}:
        left_number, right_number = _decimal(expected), _decimal(actual)
        return left_number is not None and left_number == right_number
    left_tokens, right_tokens = _tokens(expected), _tokens(actual)
    if not left_tokens or not right_tokens:
        return False
    if left_tokens == right_tokens:
        return True
    common = len(set(left_tokens) & set(right_tokens))
    if not common:
        return False
    precision, recall = common / len(set(right_tokens)), common / len(set(left_tokens))
    return 2 * precision * recall / (precision + recall) >= TEXT_MATCH_THRESHOLD


def _candidates(prediction: LLMField) -> list[str]:
    values = []
    for value in (prediction.normalized_value, prediction.raw_value):
        if value is None or isinstance(value, dict | bool):
            continue
        text = str(value).strip()
        if text:
            values.append(text)
    return values


def score_field(field_type: str, expected: str | None, prediction: LLMField | None) -> Outcome:
    candidates = _candidates(prediction) if prediction and prediction.found else []
    if expected is None:
        return Outcome.HALLUCINATED if candidates else Outcome.ABSENT_OK
    if not candidates:
        return Outcome.MISSED
    if any(values_match(field_type, expected, candidate) for candidate in candidates):
        return Outcome.CORRECT
    return Outcome.WRONG
