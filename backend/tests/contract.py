"""Checks responses against ../openapi.yaml, the contract shared with the frontend."""

import copy
import re
from pathlib import Path
from typing import Any

import httpx2 as httpx
import yaml
from jsonschema import Draft202012Validator, FormatChecker

CONTRACT_PATH = Path(__file__).resolve().parents[2] / "openapi.yaml"
CONTRACT: dict[str, Any] = yaml.safe_load(CONTRACT_PATH.read_text())
METHODS = {"get", "post", "put", "patch", "delete"}


def resolve(node: dict[str, Any]) -> dict[str, Any]:
    while "$ref" in node:
        target: Any = CONTRACT
        for part in node["$ref"].removeprefix("#/").split("/"):
            target = target[part]
        node = target
    return node


def _forbid_extra_fields(node: Any) -> Any:
    """The contract lists every field, so a field it doesn't know is a mistake too."""
    if isinstance(node, list):
        return [_forbid_extra_fields(item) for item in node]
    if not isinstance(node, dict):
        return node
    strict = {key: _forbid_extra_fields(value) for key, value in node.items()}
    if node.get("type") == "object" and "properties" in node:
        strict["additionalProperties"] = False
    return strict


_STRICT_COMPONENTS = _forbid_extra_fields(copy.deepcopy(CONTRACT["components"]))


def _operation(method: str, path: str) -> dict[str, Any]:
    # Exact paths first, so /leagues/join is not read as /leagues/{league_id}.
    for template in sorted(CONTRACT["paths"], key=lambda template: template.count("{")):
        pattern = re.sub(r"\{[^}]+\}", "[^/]+", template)
        if re.fullmatch(pattern, path) and method in CONTRACT["paths"][template]:
            return CONTRACT["paths"][template][method]
    raise AssertionError(f"{method.upper()} {path} is not in the contract")


def check_response(response: httpx.Response) -> None:
    method = response.request.method.lower()
    path = response.request.url.path.removeprefix("/api")
    responses = _operation(method, path)["responses"]
    status = str(response.status_code)
    if status == "503":  # any request can get it, says the contract at the top
        assert response.json().keys() == {"code", "message"}
        assert response.json()["code"] == "backend_unavailable"
        return
    assert status in responses, f"{method.upper()} {path} may not answer {status}"
    if "Retry-After" in resolve(responses[status]).get("headers", {}):
        assert int(response.headers["Retry-After"]) >= 1
    content = resolve(responses[status]).get("content")
    if content is None:
        assert response.content == b""
        return
    assert response.headers["content-type"] in content
    if "image/webp" in content:
        return
    schema = {
        **_forbid_extra_fields(content["application/json"]["schema"]),
        "components": _STRICT_COMPONENTS,
    }
    Draft202012Validator(schema, format_checker=FormatChecker()).validate(response.json())
