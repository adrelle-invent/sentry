from collections import Counter
from datetime import UTC, datetime, timedelta, timezone
from uuid import uuid4

import pytest
from pydantic import ValidationError

from modules.telemetry.router import reliability
from modules.telemetry.schemas.event import EventCreate
from modules.telemetry.services.metrics import (
    BURN_WINDOWS,
    burn_signal,
    summarize,
    window,
)


def request(**fields):
    attrs = {
        "http_status_code": 200,
        "http_endpoint": "/pay",
        "http_method": "POST",
        "duration_ms": 1.25,
    }
    return EventCreate(
        workspace_id=uuid4(),
        service_id=uuid4(),
        event_type="http.request.completed",
        occurred_at="2026-12-15T08:30:00+08:00",
        span_id="s1",
        level="info",
        message="completed",
        attributes=attrs | fields,
    )


@pytest.mark.parametrize(
    "fields",
    [
        {"http_status_code": None},
        {"http_status_code": 199},
        {"http_status_code": 600},
        {"http_status_code": "200"},
        {"duration_ms": True},
        {"duration_ms": -1},
        {"http_endpoint": " "},
        {"http_method": None},
    ],
)
def test_invalid_completion(fields):
    with pytest.raises(ValidationError):
        request(**fields)


def test_valid_completion_and_timezone():
    event = request()
    assert event.occurred_at.astimezone(UTC).hour == 0
    assert event.span_id == "s1"
    with pytest.raises(ValidationError):
        EventCreate.model_validate(
            {**event.model_dump(), "occurred_at": "2026-12-15T00:30:00"}
        )


def test_legacy_event():
    event = EventCreate(
        workspace_id=uuid4(), service_id=uuid4(), level="warn", message="test"
    )
    assert event.event_type == "log"
    assert event.occurred_at.tzinfo


def test_objectives_at_threshold():
    result = summarize(
        Counter(requests=1000, failures=1, le_500=950, le_100=550, le_2000=999)
    )
    assert result["slow_requests"] == result["slow_requests_allowed"] == 50
    assert result["latency_budget_used_percent"] == 100
    assert result["budget_used_percent"] == 100
    assert result["success_percent"] == 99.9
    assert result["latency_percent"] == 95
    assert result["success_met"] and result["latency_met"]
    assert (result["p50_ms"], result["p95_ms"], result["p99_ms"]) == (
        100,
        500,
        2000,
    )


def test_objectives_just_below_threshold():
    result = summarize(Counter(requests=999, failures=1, le_500=949))
    assert result["budget_used_percent"] > 100
    assert result["failures_allowed"] == 0
    assert result["slow_requests_allowed"] == 49
    assert result["latency_budget_used_percent"] > 100
    assert not result["success_met"] and not result["latency_met"]
    assert result["p95_ms"] is None


def test_no_eligible_data():
    result = summarize(Counter(events=100, client_errors=100))
    for field in (
        "p50_ms",
        "success_percent",
        "success_met",
        "latency_met",
        "budget_used_percent",
        "slow_requests_allowed",
        "latency_budget_used_percent",
    ):
        assert result[field] is None


def test_rolling_time_windows():
    local = datetime(
        2026, 12, 15, 8, 30, 12, tzinfo=timezone(timedelta(hours=8))
    )
    for period, count, days in [("24h", 24, 1), ("7d", 7, 7), ("30d", 30, 30)]:
        start, end, step, size = window(period, local)
        assert end == datetime(2026, 12, 15, 0, 31, tzinfo=UTC)
        assert size == count
        assert end - start == step * count == timedelta(days=days)


@pytest.mark.parametrize(
    ("failures", "expected"),
    [
        ((144, 144, 144, 144), "critical"),
        ((143, 144, 144, 144), "warning"),
        ((144, 144, 143, 144), "warning"),
        ((0, 60, 60, 60), "warning"),
        ((0, 59, 60, 60), "below_threshold"),
        ((0, 60, 60, 59), "below_threshold"),
    ],
)
def test_burn_requires_both_windows(failures, expected):
    windows = {
        m: Counter(requests=10000, failures=bad, le_500=10000)
        for m, bad in zip(BURN_WINDOWS, failures, strict=True)
    }
    assert burn_signal(windows, latency=False)["state"] == expected
    assert burn_signal(windows, latency=True)["state"] == "below_threshold"


def test_latency_burn_and_missing_traffic():
    assert burn_signal({}, latency=False)["state"] == "unknown"
    windows = {60: Counter(requests=100, le_500=28)}
    signal = burn_signal(windows, latency=True)
    assert signal["rates"]["5"] is None and signal["state"] == "unknown"
    windows[5] = windows[60]
    assert burn_signal(windows, latency=True)["state"] == "critical"


def test_error_free_rate():
    assert reliability(0, 0)["percent"] is None
    assert reliability(0, 0)["meets_target"] is None
    assert reliability(100, 1)["percent"] == 99
