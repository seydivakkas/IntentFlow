"""FastAPI local-only application. Launch via python -m backend.run."""
from contextlib import asynccontextmanager
from pathlib import Path
import sqlite3
from datetime import datetime,timezone
from uuid import uuid4
from typing import Literal

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from pydantic import BaseModel, ConfigDict, Field
from acpqe.contracts import PipelineError
from llm import LocalModel, Settings, FoundationError
from llm.offline import install_guard
from memory.database import Database
from .service import Service


class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)


class Create(Strict):
    consent: bool = False


class ContextPolicyInput(Strict):
    strategy: Literal['fast','balanced','fidelity','custom'] | None = None
    mode: Literal['fixed','adaptive'] = 'fixed'
    min_tokens: int = Field(default=256, ge=128, le=1200)
    max_tokens: int = Field(default=1200, ge=128, le=1200)
    priority: Literal['answer','history'] = 'answer'
    history_messages: int = Field(default=12, ge=0, le=12)


class Message(Strict):
    context_policy: ContextPolicyInput | None = None
    query: str = Field(min_length=1,max_length=32000)
    request_key: str = Field(pattern=r"^[0-9a-f]{32}$")


class Execute(Strict):
    context_policy: ContextPolicyInput | None = None
    request_key: str = Field(pattern=r"^[0-9a-f]{32}$")


class Feedback(Strict):
    conversation_id: str = Field(pattern=r"^[0-9a-f]{32}$")
    suggestion_id: str = Field(pattern=r"^[0-9a-f]{32}$")
    rating: int = Field(ge=-1,le=1)


class Learning(Strict):
    consent: bool | None = None


def error(code,status,request):
    return JSONResponse(status_code=status,content={"error_code":code,"message":code,
        "correlation_id":getattr(request.state,"correlation_id",uuid4().hex),
        "timestamp":datetime.now(timezone.utc).isoformat()})


def create_app(config_path: Path):
    settings = Settings.load(config_path)
    root = config_path.absolute().parent

    @asynccontextmanager
    async def lifespan(app):
        install_guard()
        with LocalModel(settings,root) as model:
            app.state.service = Service(Database(root,settings),model,settings)
            yield

    app = FastAPI(title="ACPQE-2B",version="0.1.0",docs_url=None,redoc_url=None,openapi_url=None,lifespan=lifespan)
    allowed_host = f"127.0.0.1:{settings.BIND_PORT}"

    @app.middleware("http")
    async def local_only(request:Request, call_next):
        request.state.correlation_id=uuid4().hex
        if (request.client is None or request.client.host != "127.0.0.1" or
            request.headers.get("host") != allowed_host or
            request.headers.get("x-intentflow-client") != "local" or
            request.headers.get("origin") not in (None,"http://"+allowed_host)):
            return error("LOCAL_CLIENT_REQUIRED",403,request)
        length=request.headers.get("content-length")
        if request.method in ("POST","DELETE") and (length is None and request.method=="POST" or
            length is not None and (not length.isdigit() or int(length)>262144)):
            return error("INVALID_REQUEST_SIZE",413,request)
        response=await call_next(request)
        response.headers["Cache-Control"]="no-store"
        response.headers["X-Content-Type-Options"]="nosniff"
        return response

    @app.exception_handler(RequestValidationError)
    async def validation(request,exc):
        return error("REQUEST_VALIDATION_FAILED",422,request)

    @app.exception_handler(PipelineError)
    @app.exception_handler(FoundationError)
    async def pipeline_error(request,exc):
        code=str(exc)
        if not code or not all(c.isupper() or c.isdigit() or c=="_" for c in code):
            code="LOCAL_PIPELINE_ERROR"
        status=404 if code.endswith("NOT_FOUND") else 409 if code in (
            "STALE_SUGGESTION","IDEMPOTENCY_KEY_CONFLICT","FEEDBACK_ALREADY_RECORDED") else 400
        return error(code,status,request)

    @app.exception_handler(sqlite3.Error)
    async def db_error(request,exc):
        return error("LOCAL_DATABASE_ERROR",503,request)

    @app.exception_handler(Exception)
    async def unexpected(request,exc):
        return error("LOCAL_INTERNAL_ERROR",500,request)

    @app.get("/v1/health")
    def health():
        return {"status":"ready","system":"ACPQE-2B","model":settings.MODEL_VERSION,
                "config_hash":settings.config_hash,"real_acceptance":"pending_local_evidence"}

    @app.get("/v1/conversations")
    def conversations():
        return app.state.service.list_conversations()

    @app.post("/v1/conversations")
    def create(body:Create):
        return app.state.service.create(body.consent)

    @app.get("/v1/conversations/{cid}")
    def get(cid:str):
        return app.state.service.get(cid)

    @app.post("/v1/conversations/{cid}/messages")
    def message(cid:str,body:Message):
        return app.state.service.turn(cid,body.request_key,query=body.query, context_policy=body.context_policy.model_dump(exclude_none=True) if body.context_policy else None)

    @app.post("/v1/conversations/{cid}/suggestions/{sid}/execute")
    def execute(cid:str,sid:str,body:Execute):
        return app.state.service.turn(cid,body.request_key,suggestion_id=sid, context_policy=body.context_policy.model_dump(exclude_none=True) if body.context_policy else None)

    @app.post("/v1/feedback")
    def feedback(body:Feedback):
        if body.rating not in (-1,1):
            raise PipelineError("INVALID_FEEDBACK_RATING")
        return app.state.service.feedback(body.conversation_id,body.suggestion_id,body.rating)

    @app.post("/v1/conversations/{cid}/learning/reset")
    def reset(cid:str,body:Learning):
        return app.state.service.reset(cid,body.consent)

    @app.get("/v1/conversations/{cid}/export")
    def export(cid:str):
        return app.state.service.export(cid)

    @app.delete("/v1/conversations/{cid}")
    def delete(cid:str):
        return app.state.service.delete(cid)
    return app
