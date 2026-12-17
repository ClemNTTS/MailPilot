from typing import Any

import pytest

from app.classification import UNCLASSIFIED, classify_by_rules, classify_document
from app.evals.tasks import run_classification, run_conclusions
from app.llm import ChatResult, is_quoted_from, structured_chat
from app.procedure_conclusions import conclude

RIB = "Relevé d'identité bancaire\nTitulaire : ACME SARL\nIBAN FR76 3000 6000 0112 3456 7890 189"
PROCEDURE = (
    "Si le titulaire diffère de la raison sociale, la direction financière valide le dossier."
)


class FakeChat:
    def __init__(self, data: dict[str, Any] | Exception) -> None:
        self.data = data
        self.calls = 0

    def complete(self, system: str, user: str, schema: dict[str, Any]) -> ChatResult:
        self.calls += 1
        if isinstance(self.data, Exception):
            raise self.data
        return ChatResult(self.data)


def test_quotes_are_matched_without_case_accents_or_spacing() -> None:
    assert is_quoted_from("releve d'identite  BANCAIRE", RIB)
    assert not is_quoted_from("attestation d'assurance", RIB)
    assert not is_quoted_from("IBAN", RIB)  # too short to prove anything


def test_deterministic_mode_never_builds_a_model(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr("app.llm.settings.extraction_provider", "deterministic")
    monkeypatch.setattr("app.llm.settings.mistral_api_key", "configured")
    assert structured_chat() is None


def test_classification_uses_the_model_and_keeps_grounded_evidence() -> None:
    chat = FakeChat(
        {
            "evidence": "Relevé d'identité bancaire",
            "document_type": "bank_details",
            "confidence": 0.93,
        }
    )
    result = classify_document("scan.pdf", RIB, chat)
    assert (result.document_type, result.method, result.confidence) == ("bank_details", "llm", 0.93)
    assert result.evidence == "Relevé d'identité bancaire"


def test_classification_distrusts_evidence_absent_from_the_document() -> None:
    chat = FakeChat(
        {"evidence": "Extrait Kbis", "document_type": "registration_proof", "confidence": 1}
    )
    result = classify_document("scan.pdf", RIB, chat)
    assert result.confidence <= 0.4 and result.evidence is None


@pytest.mark.parametrize(
    "answer",
    [
        RuntimeError("serveur indisponible"),
        {"evidence": "x", "document_type": "not_a_type", "confidence": 1},
        {"document_type": "invoice"},
    ],
)
def test_classification_falls_back_to_rules_when_the_model_fails(answer: Any) -> None:
    result = classify_document("scan.pdf", RIB, FakeChat(answer))
    assert (result.document_type, result.method) == ("bank_details", "rules_fallback")
    assert result.error


def test_classification_does_not_ask_the_model_about_an_unreadable_file() -> None:
    chat = FakeChat({"evidence": "", "document_type": "invoice", "confidence": 1})
    assert classify_document("rib.pdf", "", chat).document_type == "bank_details"
    assert classify_document("scan.pdf", None, chat).document_type == UNCLASSIFIED
    assert chat.calls == 0


def test_rules_are_fooled_by_keywords_which_is_why_they_are_only_a_baseline() -> None:
    invoice = "Facture F-1. Net à payer 100 €. Coordonnées bancaires : IBAN FR76 3000"
    assert classify_by_rules("F-1.pdf", invoice).document_type == "bank_details"


def test_conclusion_keeps_a_grounded_answer_and_its_source() -> None:
    chat = FakeChat(
        {
            "analysis": "L'extrait 2 décrit la situation.",
            "quote": "la direction financière valide le dossier",
            "source": 2,
            "covered": True,
            "conclusion": "La direction financière doit valider le dossier.",
        }
    )
    result = conclude(
        "Titulaire incohérent", "Les noms diffèrent.", ["Autre sujet.", PROCEDURE], chat
    )
    assert result.covered and result.method == "llm" and result.source == 1
    assert result.quote == "la direction financière valide le dossier"


def test_conclusion_is_discarded_when_the_quote_is_not_in_the_cited_passage() -> None:
    chat = FakeChat(
        {
            "quote": "le paiement est suspendu trente jours",
            "source": 1,
            "covered": True,
            "conclusion": "Le paiement est suspendu trente jours.",
        }
    )
    result = conclude("Titulaire incohérent", "Les noms diffèrent.", [PROCEDURE], chat)
    assert not result.covered and result.method == "llm_ungrounded"
    assert result.text.startswith("Source insuffisante")


def test_conclusion_stays_silent_when_the_model_finds_nothing_or_nothing_was_retrieved() -> None:
    silent = FakeChat({"quote": "", "source": 0, "covered": False, "conclusion": ""})
    assert not conclude("TVA absente", "Numéro manquant.", [PROCEDURE], silent).covered
    assert conclude("TVA absente", "Numéro manquant.", [], silent).method == "no_source"
    assert silent.calls == 1


def test_conclusion_without_a_model_shows_the_passage_and_decides_nothing() -> None:
    result = conclude("Titulaire incohérent", "Les noms diffèrent.", [PROCEDURE])
    assert result.covered and result.method == "template" and result.source is None
    failed = conclude("Titulaire incohérent", "x", [PROCEDURE], FakeChat(RuntimeError("panne")))
    assert failed.method == "template_fallback" and failed.error == "panne"


def test_baseline_reports_are_stable_and_expose_the_template_weakness() -> None:
    classification = run_classification(None)
    assert classification.cases_count == 26 and classification.methods == {"rules": 26}
    assert 0.25 <= classification.accuracy <= 0.5
    conclusions = run_conclusions(None)
    assert conclusions.cases_count == 16
    # The template concludes on every alert, including those no procedure covers.
    assert conclusions.unsupported_rate == 1.0
