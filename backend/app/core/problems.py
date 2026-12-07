import logging

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from starlette.exceptions import HTTPException as StarletteHTTPException

PROBLEM_JSON = "application/problem+json"
logger = logging.getLogger(__name__)


class ProblemError(Exception):
    """An error rendered as an RFC 9457 problem document."""

    status = 500
    title = "Internal Server Error"

    def __init__(self, detail: str | None = None, *, status: int | None = None, title: str | None = None) -> None:
        super().__init__(detail)
        self.detail = detail
        self.status = status or self.status
        self.title = title or self.title


class BadRequest(ProblemError):
    status, title = 400, "Bad Request"


class Unauthorized(ProblemError):
    status, title = 401, "Unauthorized"


class Forbidden(ProblemError):
    status, title = 403, "Forbidden"


class NotFound(ProblemError):
    status, title = 404, "Not Found"


class Conflict(ProblemError):
    status, title = 409, "Conflict"


class Unprocessable(ProblemError):
    status, title = 422, "Unprocessable Content"


class ServiceUnavailable(ProblemError):
    status, title = 503, "Service Unavailable"


def problem(status: int, title: str, detail=None, headers=None, instance: str | None = None, **extra) -> JSONResponse:
    body = {"type": "about:blank", "title": title, "status": status} | ({"detail": detail} if detail else {})
    body |= ({"instance": instance} if instance else {}) | extra
    return JSONResponse(body, status_code=status, media_type=PROBLEM_JSON, headers=headers)


def install_problem_handlers(app: FastAPI) -> None:
    @app.exception_handler(ProblemError)
    async def _problem(request: Request, error: ProblemError):
        headers = {"WWW-Authenticate": "Bearer"} if error.status == 401 else None
        return problem(error.status, error.title, error.detail, headers, request.url.path)

    @app.exception_handler(StarletteHTTPException)
    async def _http(request: Request, error: StarletteHTTPException):
        from http import HTTPStatus

        title = HTTPStatus(error.status_code).phrase
        detail = error.detail if error.detail != title else None
        return problem(error.status_code, title, detail, getattr(error, "headers", None), request.url.path)

    @app.exception_handler(RequestValidationError)
    async def _validation(request: Request, error: RequestValidationError):
        # input and ctx are left out: they would echo submitted values, RTSP credentials included.
        errors = [{"field": ".".join(map(str, e["loc"])), "rule": e["type"], "message": e["msg"]} for e in error.errors()]
        return problem(422, "Unprocessable Content", "request validation failed", instance=request.url.path, errors=errors)

    @app.exception_handler(Exception)
    async def _unexpected(request: Request, error: Exception):
        logger.error("unhandled %s on %s %s", type(error).__name__, request.method, request.url.path, exc_info=error)
        return problem(500, "Internal Server Error", instance=request.url.path)
