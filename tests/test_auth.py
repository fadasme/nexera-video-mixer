from http.cookies import SimpleCookie
from types import SimpleNamespace

import pytest
from fastapi import HTTPException
from starlette.responses import Response

import api
from services import auth


def test_password_hash_session_and_revocation(tmp_path, monkeypatch):
    monkeypatch.setenv("NEXERA_AUTH_DB", str(tmp_path / "auth.sqlite3"))
    account = auth.create_user("dj.admin", "a-very-long-test-password", "admin")
    assert auth.authenticate("DJ.ADMIN", "a-very-long-test-password")["id"] == account["id"]
    assert auth.authenticate("dj.admin", "wrong-password") is None

    token = auth.create_session(account["id"])
    assert auth.user_for_session(token)["role"] == "admin"
    auth.revoke_session(token)
    assert auth.user_for_session(token) is None


def test_auth_endpoints_and_admin_can_create_user(tmp_path, monkeypatch):
    monkeypatch.setenv("NEXERA_AUTH_DB", str(tmp_path / "auth.sqlite3"))
    monkeypatch.setenv("NEXERA_COOKIE_SECURE", "false")
    auth.create_user("admin", "initial-admin-password", "admin")
    user = auth.create_user("regular", "initial-user-password", "user")

    request = SimpleNamespace(client=SimpleNamespace(host="127.0.0.1"), cookies={})
    with pytest.raises(HTTPException) as unauthenticated:
        api.authenticated_user(request)
    assert unauthenticated.value.status_code == 401

    response = Response()
    result = api.login(request, response, api.LoginRequest(username="regular", password="initial-user-password"))
    assert result["user"]["id"] == user["id"]
    cookie = SimpleCookie()
    cookie.load(response.headers["set-cookie"])
    token = cookie[auth.SESSION_COOKIE].value
    logged_in_user = auth.user_for_session(token)
    assert logged_in_user["role"] == "user"
    with pytest.raises(HTTPException) as forbidden:
        api.administrator(logged_in_user)
    assert forbidden.value.status_code == 403

    admin_response = Response()
    admin_login = api.login(request, admin_response, api.LoginRequest(username="admin", password="initial-admin-password"))
    admin_user = auth.user_for_session(SimpleCookie(admin_response.headers["set-cookie"])[auth.SESSION_COOKIE].value)
    assert admin_login["user"]["role"] == "admin"
    created = api.create_user(api.CreateUserRequest(username="second.user", password="another-long-password"), admin_user)
    assert created["user"]["role"] == "user"
    assert len(api.users(admin_user)["users"]) == 3


def test_protected_api_routes_require_a_session():
    protected_paths = {
        "/api/decks/{video_id}", "/api/decks/{video_id}/audio", "/api/renders",
        "/api/renders/{job_id}", "/api/renders/{job_id}/video", "/api/youtube/playlist",
        "/api/admin/users", "/api/admin/users/{user_id}", "/api/admin/users/{user_id}/password",
        "/api/library",
    }
    for route in api.app.routes:
        if getattr(route, "path", None) in protected_paths and hasattr(route, "dependant"):
            assert route.dependant.dependencies, route.path


def test_auth_database_file_is_private(tmp_path, monkeypatch):
    db_path = tmp_path / "auth.sqlite3"
    monkeypatch.setenv("NEXERA_AUTH_DB", str(db_path))
    auth.create_user("admin", "initial-admin-password", "admin")
    assert db_path.stat().st_mode & 0o777 == 0o600


def test_deactivate_user_revokes_sessions_and_protects_last_admin(tmp_path, monkeypatch):
    monkeypatch.setenv("NEXERA_AUTH_DB", str(tmp_path / "auth.sqlite3"))
    admin = auth.create_user("admin", "initial-admin-password", "admin")
    user = auth.create_user("dj.guest", "initial-guest-password", "user")
    token = auth.create_session(user["id"])
    assert auth.user_for_session(token)["id"] == user["id"]

    updated = api.update_user_status(user["id"], api.UpdateUserStatusRequest(active=False), admin)
    assert updated["user"]["active"] == 0
    assert auth.user_for_session(token) is None

    with pytest.raises(HTTPException) as self_deactivate:
        api.update_user_status(admin["id"], api.UpdateUserStatusRequest(active=False), admin)
    assert self_deactivate.value.status_code == 400

    with pytest.raises(ValueError):
        auth.set_user_active(admin["id"], False)


def test_render_jobs_are_isolated_per_user(monkeypatch):
    from services import jobs as jobs_mod
    monkeypatch.setitem(jobs_mod.jobs, "job-owner-1", {
        "id": "job-owner-1", "status": "complete", "message": "Listo", "file": "x.mp4", "user_id": 10
    })
    owner = {"id": 10, "username": "u1", "role": "user"}
    other = {"id": 20, "username": "u2", "role": "user"}
    admin = {"id": 1, "username": "admin", "role": "admin"}

    assert "user_id" not in api.render_status("job-owner-1", owner)
    assert api.render_status("job-owner-1", admin)["id"] == "job-owner-1"
    with pytest.raises(HTTPException) as forbidden:
        api.render_status("job-owner-1", other)
    assert forbidden.value.status_code == 404


def test_client_ip_respects_trust_proxy_flag(monkeypatch):
    req = SimpleNamespace(client=SimpleNamespace(host="127.0.0.1"), headers={"x-forwarded-for": "203.0.113.9, 10.0.0.1"})
    monkeypatch.setenv("NEXERA_TRUST_PROXY", "false")
    assert api._client_ip(req) == "127.0.0.1"
    monkeypatch.setenv("NEXERA_TRUST_PROXY", "true")
    assert api._client_ip(req) == "203.0.113.9"


def test_admin_can_change_role_reset_password_and_delete_user(tmp_path, monkeypatch):
    monkeypatch.setenv("NEXERA_AUTH_DB", str(tmp_path / "auth.sqlite3"))
    admin = auth.create_user("admin", "initial-admin-password", "admin")
    created = api.create_user(api.CreateUserRequest(username="co.admin", password="first-long-password", role="user"), admin)["user"]
    assert created["role"] == "user"

    promoted = api.update_user_status(created["id"], api.UpdateUserStatusRequest(role="admin"), admin)["user"]
    assert promoted["role"] == "admin"

    with pytest.raises(HTTPException) as self_demote:
        api.update_user_status(admin["id"], api.UpdateUserStatusRequest(role="user"), admin)
    assert self_demote.value.status_code == 400

    token = auth.create_session(created["id"])
    assert auth.user_for_session(token)["id"] == created["id"]
    api.reset_user_password(created["id"], api.ResetPasswordRequest(password="second-long-password"), admin)
    assert auth.user_for_session(token) is None
    assert auth.authenticate("co.admin", "second-long-password")["id"] == created["id"]

    with pytest.raises(HTTPException) as self_delete:
        api.delete_user(admin["id"], admin)
    assert self_delete.value.status_code == 400

    api.delete_user(created["id"], admin)
    assert [u["username"] for u in api.users(admin)["users"]] == ["admin"]


def test_user_library_is_persisted_and_isolated(tmp_path, monkeypatch):
    monkeypatch.setenv("NEXERA_AUTH_DB", str(tmp_path / "auth.sqlite3"))
    u1 = auth.create_user("dj.one", "first-long-password", "user")
    u2 = auth.create_user("dj.two", "second-long-password", "user")

    assert api.get_library(u1) == {"items": [], "sources": []}
    payload = api.LibraryPayload(
        items=[api.LibraryTrack(id="abcDEF12345", title="House Set", url="https://www.youtube.com/watch?v=abcDEF12345", duration=320)],
        sources=["https://www.youtube.com/playlist?list=PL123"],
    )
    saved = api.save_library(payload, u1)
    assert len(saved["items"]) == 1
    assert api.get_library(u1)["items"][0]["title"] == "House Set"
    assert api.get_library(u2) == {"items": [], "sources": []}
