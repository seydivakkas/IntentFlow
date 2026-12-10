"""FastAPI local-only application. Launch via python -m backend.run."""
from contextlib import asynccontextmanager
from pathlib import Path
import sqlite3
from datetime import datetime,timezone
from uuid import uuid4

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from pydantic import BaseModel, ConfigDict, Field
from acpqe.contracts import PipelineError
from llm import LocalModel, Settings, FoundationError
from llm.offline import install_guard
from llm.ollama import list_ollama_models
from memory.database import Database
from .service import Service


class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)


class Create(Strict):
    consent: bool = False


class Message(Strict):
    query: str = Field(min_length=1,max_length=32000)
    request_key: str = Field(pattern=r"^[0-9a-f]{32}$")


class Execute(Strict):
    request_key: str = Field(pattern=r"^[0-9a-f]{32}$")


class Feedback(Strict):
    conversation_id: str = Field(pattern=r"^[0-9a-f]{32}$")
    suggestion_id: str = Field(pattern=r"^[0-9a-f]{32}$")
    rating: int = Field(ge=-1,le=1)


class Learning(Strict):
    consent: bool | None = None


class RankingWeightsPatch(Strict):
    relevance: float = Field(ge=0)
    intent_affinity: float = Field(ge=0)
    learned: float = Field(ge=0)
    novelty: float = Field(ge=0)


class ConfigPatch(Strict):
    MODEL_PROVIDER: str | None = None
    OLLAMA_MODEL: str | None = None
    suggestion_style: str | None = None
    output_format: str | None = None
    MODEL_PATH: str | None = None
    TEMPERATURE: float | None = Field(default=None, ge=0, le=2)
    TOP_P: float | None = Field(default=None, ge=0.05, le=1)
    SEED: int | None = Field(default=None, ge=0, le=2147483647)
    N_CTX: int | None = Field(default=None, ge=256, le=32768)
    N_THREADS: int | None = Field(default=None, ge=1, le=64)
    N_GPU_LAYERS: int | None = Field(default=None, ge=-1, le=256)
    MAX_CONTEXT_TOKENS: int | None = Field(default=None, ge=1)
    MAX_RESPONSE_TOKENS: int | None = Field(default=None, ge=1)
    MAX_PROMPT_TOKENS: int | None = Field(default=None, ge=1)
    MAX_SUGGESTION_TOKENS: int | None = Field(default=None, ge=1)
    MAX_INPUT_CHARS: int | None = Field(default=None, ge=1)
    intent_threshold: float | None = Field(default=None, ge=0, le=1)
    min_observations: int | None = Field(default=None, ge=1, le=20)
    smoothing: int | None = Field(default=None, ge=1, le=20)
    ranking_weights: RankingWeightsPatch | None = None
    context_strategy: str | None = None
    sliding_window_turns: int | None = Field(default=None, ge=1, le=20)
    compression_level: str | None = None
    compression_threshold_pct: int | None = Field(default=None, ge=30, le=95)
    lock_formulas: bool | None = None
    lock_code: bool | None = None
    lock_pinned: bool | None = None
    budget_mode: str | None = None


class PinMessage(Strict):
    pinned: bool


class FidelityInject(Strict):
    term: str = Field(min_length=1, max_length=200)
    action: str = Field(pattern=r"^(add|remove)$")


class RefreshSuggestions(Strict):
    pinned_ids: list[str] = Field(default_factory=list, max_length=3)
    exclude_intents: list[str] = Field(default_factory=list, max_length=24)
    exclude_labels: list[str] = Field(default_factory=list, max_length=24)
    style: str | None = None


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
        model = LocalModel(settings, root)
        db = Database(root, settings)
        svc = Service(db, model, settings, root=root)
        active = svc._active_settings()
        model.settings = active
        if svc.runtime_cfg.get("MODEL_PROVIDER") == "ollama" and svc.runtime_cfg.get("OLLAMA_MODEL"):
            svc.attach_ollama(svc.runtime_cfg["OLLAMA_MODEL"], persist=False)
        else:
            try:
                strict = active.MODEL_PATH == settings.MODEL_PATH
                model.load(strict_manifest=strict)
            except FoundationError as exc:
                model.load_error = str(exc)
                # If no local GGUF is loaded yet, auto-attach to a downloaded local Ollama model if available.
                ok, o_models = list_ollama_models(timeout=2)
                if ok and o_models:
                    preferred = next((m for m in o_models if "qwen3.5" in m["name"].lower()), o_models[0])
                    svc.attach_ollama(preferred["name"], persist=False)
        app.state.service = svc
        try:
            yield
        finally:
            if svc.model is not model and hasattr(svc.model, "close"):
                svc.model.close()
            model.close()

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
        if request.method in ("POST","PUT","DELETE") and (length is None and request.method in ("POST","PUT") or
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
        cfg_view = app.state.service.get_config()
        return {"status":"ready","system":"ACPQE-2B","model":cfg_view["MODEL_VERSION"],
                "config_hash":cfg_view["config_hash"],"real_acceptance":"pending_local_evidence",
                "runtime":app.state.service.runtime_stats()}

    @app.get("/v1/models")
    def local_models():
        return app.state.service.list_local_models()

    @app.get("/v1/config")
    def get_config():
        return app.state.service.get_config()

    @app.put("/v1/config")
    def put_config(body:ConfigPatch):
        return app.state.service.update_config(body.model_dump(exclude_none=True))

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
        return app.state.service.turn(cid,body.request_key,query=body.query)

    @app.post("/v1/conversations/{cid}/suggestions/{sid}/execute")
    def execute(cid:str,sid:str,body:Execute):
        return app.state.service.turn(cid,body.request_key,suggestion_id=sid)

    @app.get("/v1/conversations/{cid}/suggestions/{sid}/preview")
    def preview(cid:str,sid:str):
        return app.state.service.preview_suggestion(cid,sid)

    @app.post("/v1/conversations/{cid}/messages/{mid}/pin")
    def pin_message(cid:str,mid:str,body:PinMessage):
        return app.state.service.set_message_pin(cid,mid,body.pinned)

    @app.post("/v1/conversations/{cid}/fidelity/inject")
    def fidelity_inject(cid:str,body:FidelityInject):
        return app.state.service.update_fidelity_inject(cid,body.term,body.action)

    @app.get("/v1/conversations/{cid}/context/analysis")
    def context_analysis(cid:str):
        return app.state.service.context_analysis(cid)

    @app.post("/v1/conversations/{cid}/turns/{tid}/suggestions/refresh")
    def refresh(cid:str,tid:str,body:RefreshSuggestions):
        return app.state.service.refresh_suggestions(
            cid,
            tid,
            pinned_ids=body.pinned_ids,
            exclude_intents=body.exclude_intents,
            exclude_labels=body.exclude_labels,
            style=body.style,
        )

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
