from fastapi import FastAPI, HTTPException, Depends, Request, Response
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, HttpUrl
from services.youtube_source import list_playlist
from pydantic import Field
from typing import Literal, Annotated
from fastapi.responses import FileResponse
from services.jobs import jobs, submit
from config.settings import OUTPUT_DIR
from pathlib import Path
from services.deck_media import request_audio, states, lock, CACHE
from services import auth
import logging
import os
VideoId = Annotated[str, Field(pattern=r'^[A-Za-z0-9_-]{11}$')]


class RenderRequest(BaseModel):
    ids: list[Annotated[str, Field(pattern=r'^[A-Za-z0-9_-]{11}$')]] = Field(min_length=1, max_length=25)
    duration: float = Field(default=60, ge=1, le=600)
    aspect: Literal['16:9', '9:16', '1:1'] = '16:9'

_cors_origins = [
    origin.strip()
    for origin in os.environ.get("NEXERA_CORS_ORIGINS", "http://localhost:5173").split(",")
    if origin.strip()
]
app = FastAPI(title="Nexera Video Mixer API")
app.add_middleware(
    CORSMiddleware,
    allow_origins=_cors_origins,
    allow_credentials=True,
    allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allow_headers=["Content-Type"],
)

class PlaylistRequest(BaseModel):
    url: HttpUrl

class LoginRequest(BaseModel):
    username: str = Field(min_length=3, max_length=40)
    password: str = Field(min_length=1, max_length=256)

class CreateUserRequest(BaseModel):
    username: str = Field(min_length=3, max_length=40)
    password: str = Field(min_length=12, max_length=256)
    role: Literal["user", "admin"] = "user"

class UpdateUserStatusRequest(BaseModel):
    active: bool | None = None
    role: Literal["user", "admin"] | None = None

class ResetPasswordRequest(BaseModel):
    password: str = Field(min_length=12, max_length=256)

class LibraryTrack(BaseModel):
    id: str = Field(min_length=1, max_length=64)
    title: str = Field(min_length=1, max_length=300)
    url: str = Field(default="", max_length=500)
    duration: float | None = None
    embeddable: bool | None = None

class LibraryPayload(BaseModel):
    items: list[LibraryTrack] = Field(default_factory=list, max_length=2000)
    sources: list[str] = Field(default_factory=list, max_length=200)

def _client_ip(request: Request) -> str:
    if os.environ.get("NEXERA_TRUST_PROXY", "false").lower() in {"1", "true", "yes"}:
        headers = getattr(request, "headers", None) or {}
        forwarded = headers.get("x-forwarded-for") or headers.get("X-Forwarded-For")
        if forwarded:
            first = forwarded.split(",")[0].strip()
            if first:
                return first
        real_ip = headers.get("x-real-ip") or headers.get("X-Real-IP")
        if real_ip:
            return real_ip.strip()
    return request.client.host if request.client else "unknown"

def authenticated_user(request: Request) -> dict:
    user = auth.user_for_session(request.cookies.get(auth.SESSION_COOKIE))
    if not user:
        raise HTTPException(401, "Inicia sesión para usar Nexera")
    return user

def administrator(user: dict = Depends(authenticated_user)) -> dict:
    if user["role"] != "admin":
        raise HTTPException(403, "Esta acción requiere rol de administrador")
    return user

@app.get("/api/health")
def health(): return {"status": "ok"}

@app.post("/api/auth/login")
def login(request: Request, response: Response, credentials: LoginRequest):
    ip = _client_ip(request)
    if auth.login_is_limited(ip):
        raise HTTPException(429, "Demasiados intentos. Espera 15 minutos antes de volver a probar.")
    user = auth.authenticate(credentials.username, credentials.password)
    if not user:
        auth.record_login_failure(ip)
        raise HTTPException(401, "Usuario o contraseña incorrectos")
    auth.clear_login_failures(ip)
    token = auth.create_session(user["id"])
    response.set_cookie(auth.SESSION_COOKIE, token, max_age=auth.SESSION_TTL_SECONDS,
                        httponly=True, secure=os.environ.get("NEXERA_COOKIE_SECURE", "true").lower() not in {"0", "false", "no"},
                        samesite="lax", path="/")
    return {"user": user}

@app.post("/api/auth/logout")
def logout(request: Request, response: Response):
    token = request.cookies.get(auth.SESSION_COOKIE)
    auth.revoke_session(token)
    secure = os.environ.get("NEXERA_COOKIE_SECURE", "true").lower() not in {"0", "false", "no"}
    response.delete_cookie(auth.SESSION_COOKIE, path="/", httponly=True, secure=secure, samesite="lax")
    return {"status": "ok"}

@app.get("/api/auth/me")
def current_user(user: dict = Depends(authenticated_user)):
    return {"user": user}

@app.get("/api/library")
def get_library(user: dict = Depends(authenticated_user)):
    return auth.get_user_library(user["id"])

@app.put("/api/library")
def save_library(payload: LibraryPayload, user: dict = Depends(authenticated_user)):
    return auth.save_user_library(
        user["id"],
        [item.model_dump() for item in payload.items],
        payload.sources,
    )

@app.get("/api/admin/users")
def users(_: dict = Depends(administrator)):
    return {"users": auth.list_users()}

@app.post("/api/admin/users", status_code=201)
def create_user(request: CreateUserRequest, _: dict = Depends(administrator)):
    try:
        user = auth.create_user(request.username, request.password, request.role)
    except ValueError as exc:
        raise HTTPException(409, str(exc)) from exc
    return {"user": user}

@app.patch("/api/admin/users/{user_id}")
def update_user_status(user_id: int, payload: UpdateUserStatusRequest, admin: dict = Depends(administrator)):
    if payload.active is None and payload.role is None:
        raise HTTPException(400, "Debes indicar un cambio de estado o de rol")
    if user_id == admin["id"] and payload.active is False:
        raise HTTPException(400, "No puedes desactivar tu propia cuenta")
    if user_id == admin["id"] and payload.role == "user":
        raise HTTPException(400, "No puedes quitarte el rol de administrador")
    try:
        user = None
        if payload.role is not None:
            user = auth.set_user_role(user_id, payload.role)
        if payload.active is not None:
            user = auth.set_user_active(user_id, payload.active)
    except LookupError as exc:
        raise HTTPException(404, str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc
    return {"user": user}

@app.post("/api/admin/users/{user_id}/password")
def reset_user_password(user_id: int, payload: ResetPasswordRequest, _: dict = Depends(administrator)):
    try:
        user = auth.reset_user_password(user_id, payload.password)
    except LookupError as exc:
        raise HTTPException(404, str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc
    return {"user": user}

@app.delete("/api/admin/users/{user_id}")
def delete_user(user_id: int, admin: dict = Depends(administrator)):
    if user_id == admin["id"]:
        raise HTTPException(400, "No puedes eliminar tu propia cuenta")
    try:
        auth.delete_user(user_id)
    except LookupError as exc:
        raise HTTPException(404, str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc
    return {"status": "ok"}

@app.post('/api/decks/{video_id}')
def prepare_deck(video_id: VideoId, _: dict = Depends(authenticated_user)):
    return request_audio(video_id)

@app.get('/api/decks/{video_id}')
def deck_status(video_id: VideoId, _: dict = Depends(authenticated_user)):
    if (CACHE/f'{video_id}.mp4').is_file():
        return {'status': 'ready', 'message': 'Video listo'}
    with lock:
        return dict(states.get(video_id, {'status':'failed','message':'Vuelve a cargar la canción'}))

@app.get('/api/decks/{video_id}/video')
@app.get('/api/decks/{video_id}/audio')
def deck_audio(video_id: VideoId, _: dict = Depends(authenticated_user)):
    path = CACHE/f'{video_id}.mp4'
    if not path.is_file():
        raise HTTPException(404, 'Audio todavía no disponible')
    return FileResponse(path, media_type='video/mp4')

@app.post('/api/renders', status_code=202)
def create_render(request: RenderRequest, user: dict = Depends(authenticated_user)):
    if any(j['status'] in ('queued', 'running') for j in jobs.values()):
        raise HTTPException(409, 'Ya hay una mezcla en proceso')
    return submit(request.ids, request.duration, request.aspect, user_id=user["id"])

@app.get('/api/renders/{job_id}')
def render_status(job_id: str, user: dict = Depends(authenticated_user)):
    job = jobs.get(job_id)
    if not job or (job.get('user_id') is not None and job['user_id'] != user['id'] and user['role'] != 'admin'):
        raise HTTPException(404, 'Trabajo no encontrado; pudo reiniciarse el servidor')
    return {k: v for k, v in job.items() if k != 'user_id'}

@app.get('/api/renders/{job_id}/video')
def render_video(job_id: str, user: dict = Depends(authenticated_user)):
    job = render_status(job_id, user)
    if job['status'] != 'complete':
        raise HTTPException(409, 'El video aún no está listo')
    return FileResponse(OUTPUT_DIR / Path(job['file']).name, media_type='video/mp4')

@app.post("/api/youtube/playlist")
def playlist(request: PlaylistRequest, _: dict = Depends(authenticated_user)):
    try:
        return {"items": list_playlist(str(request.url))}
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc
    except Exception as exc:
        logging.exception("Playlist load failed")
        raise HTTPException(422, "No se pudo leer la playlist. Verifica que sea pública y vuelve a intentar.") from exc
