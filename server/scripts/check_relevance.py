"""Check a configured provider on synthetic titles only. No database access."""

import asyncio
from math import sumprod

import httpx

from modules.telemetry.services.embeddings import MIN_SIMILARITY, embed, space

CASES = (
    (
        "Database pool exhausted",
        "No database connections available",
        "Invalid postal code",
    ),
    (
        "Payment gateway timed out",
        "Card processor exceeded the response deadline",
        "Payment declined due to insufficient funds",
    ),
    (
        "Session token expired",
        "Sign-in session exceeded its lifetime",
        "Image upload too large",
    ),
)


async def main():
    if not space():
        raise SystemExit(
            "Set ISSUE_EMBEDDING_MODEL and ISSUE_EMBEDDING_BASE_URL first"
        )
    passed = 0
    async with httpx.AsyncClient(timeout=25) as client:
        for case in CASES:
            query, similar, unrelated = [
                await embed(client, title) for title in case
            ]
            positive = sumprod(query, similar)
            negative = sumprod(query, unrelated)
            accepted = positive >= MIN_SIMILARITY > negative
            passed += accepted
            print(
                f"{case[0]}  paraphrase={positive:.3f}  distractor={negative:.3f}  {'PASS' if accepted else 'REVIEW'}"
            )
    print(f"{passed}/{len(CASES)} separated at {MIN_SIMILARITY}")
    if passed != len(CASES):
        raise SystemExit(1)


if __name__ == "__main__":
    asyncio.run(main())
