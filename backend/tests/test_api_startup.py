from app.main import app
from fastapi.testclient import TestClient


def test_application_registers_each_route_once() -> None:
    openapi = app.openapi()
    paths = openapi["paths"]
    operations = [
        (method, path)
        for path, methods in paths.items()
        for method in methods
        if method in {"get", "post", "put", "patch", "delete"}
    ]
    assert len(operations) == len(set(operations))
    assert ("post", "/api/v1/auth/login") in operations
    assert ("get", "/api/v1/users") in operations
    assert ("get", "/api/v1/organization") in operations
    assert ("post", "/api/v1/case-types") in operations
    assert ("post", "/api/v1/mailboxes/{mailbox_id}/sync") in operations
    assert ("get", "/api/v1/mailboxes/providers") in operations
    assert ("get", "/api/v1/mailboxes/providers/detect") in operations
    assert ("post", "/api/v1/oauth/{provider_id}/authorize/{mailbox_id}") in operations
    assert ("post", "/api/v1/oauth/{mailbox_id}/refresh") in operations
    assert ("post", "/api/v1/cases/{case_id}/reprocess") in operations
    assert ("patch", "/api/v1/settings") in operations
    schemas = openapi["components"]["schemas"]
    assert "PipelineRun" in schemas
    assert "PipelineStep" in schemas
    assert "ReviewAssignment" in schemas
    assert "TemplateVersion" in schemas
    assert "ExtractionEvidence" in schemas
    assert "ValidationResult" in schemas
    assert "ProcedureCitation" in schemas
    assert "GeneratedDocument" in schemas


def test_validation_errors_follow_the_public_error_contract() -> None:
    response = TestClient(app).post(
        "/api/v1/auth/login",
        json={"email": "invalid", "password": "short"},
    )

    payload = response.json()
    assert response.status_code == 422
    assert payload["code"] == "validation_error"
    assert payload["message"]
    assert isinstance(payload["detail"], list)
    assert payload["correlation_id"]
