"""Health check endpoints."""

from fastapi import APIRouter

from app.core.config import get_settings

router = APIRouter(tags=["health"])


@router.get("/health")
async def health() -> dict[str, str]:
    """Liveness check without exposing internal environment details."""
    return {"status": "ok"}


@router.get("/api/v1/health")
async def api_health() -> dict[str, str]:
    """Versioned liveness check."""
    settings = get_settings()
    return {"status": "ok", "service": settings.app_name}
