"""API router aggregation."""

from fastapi import APIRouter

from app.api.routes import audit, auth, customer, health, staff

api_router = APIRouter()
api_router.include_router(health.router)
api_router.include_router(auth.router)
api_router.include_router(customer.router)
api_router.include_router(staff.router)
api_router.include_router(audit.router)
