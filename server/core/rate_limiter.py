from slowapi import Limiter
from slowapi.util import get_remote_address

from core.config import settings

# Initialize the limiter
limiter = Limiter(
    key_func=get_remote_address,
    storage_uri=f"redis://{settings.REDIS_HOST}:{settings.REDIS_PORT}/0",
    default_limits=["15/minute", "200/hour", "1000/day"],
)
