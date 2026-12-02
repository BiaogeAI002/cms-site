"""契约层的并发、错误码、URL 白名单与幂等约束测试。"""

from __future__ import annotations

import json
import re
from pathlib import Path
from typing import Any, cast

ROOT = Path(__file__).resolve().parents[2]
LOCK_PATH = ROOT / "contracts" / "openapi.lock.json"


def _contract() -> dict[str, Any]:
    return cast(dict[str, Any], json.loads(LOCK_PATH.read_text(encoding="utf-8")))


def _schemas(contract: dict[str, Any]) -> dict[str, Any]:
    return cast(dict[str, Any], contract["components"]["schemas"])


def _operation(contract: dict[str, Any], path: str, method: str) -> dict[str, Any]:
    return cast(dict[str, Any], contract["paths"][path][method])


def test_all_update_requests_require_revision() -> None:
    schemas = _schemas(_contract())
    update_requests = [
        name
        for name in schemas
        if name.endswith("UpdateRequest") and name != "NavigationUpdateRequest"
    ]
    update_requests.append("ChannelMoveRequest")

    for name in update_requests:
        required = schemas[name].get("required")
        assert isinstance(required, list) and "revision" in required, name
        assert "revision" in schemas[name]["properties"], name


def test_navigation_update_reuses_navigation_revision_contract() -> None:
    schemas = _schemas(_contract())

    assert schemas["NavigationUpdateRequest"] == {"$ref": "#/components/schemas/Navigation"}
    assert "revision" in schemas["Navigation"]["required"]


def test_all_mutable_resources_expose_revision() -> None:
    schemas = _schemas(_contract())

    for name in ("Site", "Navigation", "Channel", "Tag", "Media", "PageSummary", "ArticleSummary"):
        assert "revision" in schemas[name]["properties"], name
        assert "revision" in schemas[name]["required"], name


def test_page_and_article_metadata_updates_declare_conflict() -> None:
    contract = _contract()

    for path, method in (
        ("/api/v1/pages/{page_id}", "patch"),
        ("/api/v1/articles/{article_id}", "patch"),
        ("/api/v1/site", "patch"),
        ("/api/v1/navigation", "put"),
        ("/api/v1/channels/{channel_id}", "patch"),
        ("/api/v1/tags/{tag_id}", "patch"),
        ("/api/v1/media/{media_id}", "patch"),
    ):
        responses = _operation(contract, path, method)["responses"]
        assert "409" in responses, (path, method)
        assert responses["409"] == {"$ref": "#/components/responses/Conflict"}


def test_channel_parent_and_sort_are_move_only() -> None:
    schemas = _schemas(_contract())

    assert "parent_id" not in schemas["ChannelUpdateRequest"]["properties"]
    assert "sort_order" not in schemas["ChannelUpdateRequest"]["properties"]
    assert {"parent_id", "sort_order", "revision"} <= set(schemas["ChannelMoveRequest"]["required"])


def test_navigation_url_whitelist_pattern() -> None:
    pattern = _schemas(_contract())["NavItem"]["properties"]["url"]["pattern"]

    for allowed in (
        "/",
        "/about",
        "/news/2026/hello-world",
        "https://example.com",
        "https://example.com/a/b",
    ):
        assert re.fullmatch(pattern, allowed), allowed
    for rejected in (
        "javascript:alert(1)",
        "data:text/html,<script>alert(1)</script>",
        "http://example.com",
        "//evil.example.com",
        "about",
    ):
        assert not re.fullmatch(pattern, rejected), rejected


def test_seo_urls_reject_non_http_schemes() -> None:
    schemas = _schemas(_contract())

    for schema_name, prop in (
        ("SeoMeta", "canonical_url"),
        ("SeoMeta", "og_image_url"),
        ("SeoDefaults", "default_og_image_url"),
        ("OrganizationJsonLd", "url"),
        ("OrganizationJsonLd", "logo_url"),
    ):
        pattern = schemas[schema_name]["properties"][prop]["pattern"]
        assert re.fullmatch(pattern, "https://example.com/a"), (schema_name, prop)
        assert not re.fullmatch(pattern, "javascript:alert(1)"), (schema_name, prop)
        assert not re.fullmatch(pattern, "data:text/html,x"), (schema_name, prop)


def test_login_declares_auth_validation_and_rate_limit_errors() -> None:
    responses = _operation(_contract(), "/api/v1/auth/login", "post")["responses"]

    assert {"401", "422", "429"} <= set(responses)
    assert responses["401"] == {"$ref": "#/components/responses/Unauthorized"}
    assert responses["429"] == {"$ref": "#/components/responses/RateLimited"}


def test_release_and_rollback_idempotency_key_is_required() -> None:
    contract = _contract()

    for path in ("/api/v1/publishing/releases", "/api/v1/publishing/rollback"):
        parameters = _operation(contract, path, "post")["parameters"]
        idempotency = next(
            parameter for parameter in parameters if parameter.get("name") == "Idempotency-Key"
        )
        assert idempotency["required"] is True, path
        assert idempotency["in"] == "header", path


def test_withdraw_and_retry_endpoints_are_declared() -> None:
    contract = _contract()

    assert "post" in contract["paths"]["/api/v1/pages/{page_id}/withdraw"]
    assert "post" in contract["paths"]["/api/v1/articles/{article_id}/withdraw"]
    retry = _operation(contract, "/api/v1/publishing/releases/{release_id}/retry", "post")
    assert retry["x-trace-id"] == "API-061"
    assert "409" in retry["responses"]


def test_upload_declares_media_and_size_errors() -> None:
    responses = _operation(_contract(), "/api/v1/media", "post")["responses"]

    assert responses["413"] == {"$ref": "#/components/responses/PayloadTooLarge"}
    assert responses["415"] == {"$ref": "#/components/responses/UnsupportedMediaType"}


def test_site_output_includes_created_at_and_public_article_body_is_bounded() -> None:
    schemas = _schemas(_contract())

    assert "created_at" in schemas["Site"]["required"]
    body = schemas["PublicArticle"]["allOf"][1]["properties"]["body_html"]
    assert body["maxLength"] == 200_000


def test_block_schema_contract_includes_data_and_slot_constraints() -> None:
    schemas = _schemas(_contract())
    block_schema = schemas["BlockSchema"]
    slot_schema = schemas["BlockSlotSchema"]
    data_requirement = schemas["BlockDataRequirement"]

    assert "data_requirement" in block_schema["required"]
    assert block_schema["properties"]["data_requirement"]["nullable"] is True
    assert {"min_items", "max_items", "unique_items"} <= set(slot_schema["required"])
    assert {"source", "params"} <= set(data_requirement["required"])
    assert data_requirement["properties"]["source"]["enum"] == ["collection"]
