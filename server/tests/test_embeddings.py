import httpx
import pytest

from core.config import settings
from modules.telemetry.services.embeddings import document, embed, space


def test_minimal_embedding_document(monkeypatch):
    assert document(" timeout ", None) == "timeout"
    assert document("timeout", "  pool busy ") == "timeout\npool busy"
    assert len(document("x", "a" * 1200)) == 1002
    monkeypatch.setattr(settings, "ISSUE_EMBEDDING_BASE_URL", None)
    assert space() is None


@pytest.mark.parametrize("invalid", [[1.0], [0] * 1536, ["x"] * 1536])
async def test_reject_bad_vectors(monkeypatch, invalid):
    monkeypatch.setattr(
        settings, "ISSUE_EMBEDDING_BASE_URL", "https://example.invalid"
    )

    def provider(request):
        return httpx.Response(200, json={"data": [{"embedding": invalid}]})

    async with httpx.AsyncClient(
        transport=httpx.MockTransport(provider)
    ) as client:
        with pytest.raises(ValueError):
            await embed(client, "failure")
