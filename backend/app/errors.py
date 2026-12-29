"""Errors in the contract's `Error` shape: {"code": ..., "message": ...}."""

import logging

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from sqlalchemy.exc import OperationalError
from starlette.exceptions import HTTPException

from app.schemas import Error

logger = logging.getLogger(__name__)

HTTP_CODES = {404: "not_found", 405: "method_not_allowed"}


class ApiError(Exception):
    def __init__(
        self, status: int, code: str, message: str, headers: dict[str, str] | None = None
    ) -> None:
        super().__init__(message)
        self.status = status
        self.code = code
        self.message = message
        self.headers = headers


def documented(*statuses: int) -> dict[int | str, dict[str, object]]:
    """The `responses=` argument for routes that can answer with these errors."""
    return {status: {"model": Error} for status in statuses}


def _body(code: str, message: str) -> dict[str, str]:
    return {"code": code, "message": message}


def add_error_handlers(app: FastAPI) -> None:
    @app.exception_handler(ApiError)
    async def api_error(_request: Request, error: ApiError) -> JSONResponse:
        return JSONResponse(_body(error.code, error.message), error.status, error.headers)

    @app.exception_handler(HTTPException)
    async def http_error(_request: Request, error: HTTPException) -> JSONResponse:
        code = HTTP_CODES.get(error.status_code, "http_error")
        return JSONResponse(
            _body(code, str(error.detail)), error.status_code, headers=error.headers
        )

    @app.exception_handler(RequestValidationError)
    async def invalid(_request: Request, error: RequestValidationError) -> JSONResponse:
        # FastAPI's default shape, without `input`: that would send a password back.
        detail = [{key: issue[key] for key in ("loc", "msg", "type")} for issue in error.errors()]
        return JSONResponse({"detail": detail}, 422)

    @app.exception_handler(OperationalError)
    async def database_error(request: Request, error: OperationalError) -> JSONResponse:
        # Somebody else held the write lock for 10 seconds. Nothing of this request was saved.
        if getattr(error.orig, "sqlite_errorname", "").startswith("SQLITE_BUSY"):
            logger.warning("Gave up waiting to write to the database")
            message = "We're very busy. Try again in a moment."
            return JSONResponse(_body("backend_unavailable", message), 503)
        return await unexpected(request, error)

    @app.exception_handler(Exception)
    async def unexpected(_request: Request, error: Exception) -> JSONResponse:
        logger.error("Unexpected error", exc_info=error)
        return JSONResponse(_body("internal_error", "Something went wrong on our side."), 500)
