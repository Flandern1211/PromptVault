# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.

"""Integration test: full TOTP 2FA flow (User Stories 1 and 2).

Exercises the enrollment and login-enforcement endpoints end-to-end against
a real in-memory database, verifying the full lifecycle described in
data-model.md and contracts/totp-api.md §1-2, §5-6:
    - register -> enroll -> confirm -> recovery codes issued exactly once
      -> re-enrollment is blocked while active (US1)
    - password -> challenge -> wrong code retry -> correct code -> tokens
    - recovery-code exchange (single-use)
    - expired challenge
    - code replay (US2)
"""

import importlib.util
import sys
import time
from pathlib import Path

import pyotp
import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy.orm import sessionmaker


@pytest.fixture
def auth_client(test_db_engine, temp_data_dir: str, monkeypatch):
    # get_auth_config() returns the module-level `auth_settings` singleton,
    # which is constructed once at import time — setenv alone won't affect
    # it. Replace the singleton with a config that has the TOTP key set.
    import src.config.auth_config as auth_config_module
    from src.config.auth_config import AuthConfig

    patched_config = AuthConfig(
        **{
            **auth_config_module.auth_settings.model_dump(),
            "totp_encryption_key": "test-server-secret-value-12345",
        }
    )
    monkeypatch.setattr(auth_config_module, "auth_settings", patched_config)

    from src.db import session as session_module

    auth_module_path = (
        Path(__file__).parent.parent.parent / "src" / "web" / "routers" / "auth.py"
    )
    spec = importlib.util.spec_from_file_location(
        "auth_router_module_totp_integration", auth_module_path
    )
    auth_router_module = importlib.util.module_from_spec(spec)
    sys.modules["auth_router_module_totp_integration"] = auth_router_module
    spec.loader.exec_module(auth_router_module)
    auth_router = auth_router_module.router

    original_session_local = session_module.SessionLocal
    TestSessionLocal = sessionmaker(bind=test_db_engine)
    session_module.SessionLocal = TestSessionLocal

    app = FastAPI(title="PromptVault Auth TOTP Integration Test")
    app.include_router(auth_router, prefix="/api")

    client = TestClient(app)

    try:
        yield client
    finally:
        client.close()
        session_module.SessionLocal = original_session_local


@pytest.fixture
def recovery_audit(monkeypatch: pytest.MonkeyPatch):
    """Observe audit events independently of the configured log handlers."""
    from unittest.mock import Mock

    from src.services.logging_service import logging_service

    audit = Mock(wraps=logging_service.log_audit_event)
    monkeypatch.setattr(logging_service, "log_audit_event", audit)
    return audit


def _register(client: TestClient) -> dict:
    response = client.post(
        "/api/auth/register",
        json={
            "username": "integrationuser",
            "email": "integration@example.com",
            "password": "SecureP@ssw0rd123",
            "confirm_password": "SecureP@ssw0rd123",
        },
    )
    assert response.status_code == 201
    return response.json()


class TestFullEnrollmentFlow:
    def test_enroll_confirm_recovery_codes_end_to_end(self, auth_client: TestClient):
        user_data = _register(auth_client)
        headers = {"Authorization": f"Bearer {user_data['access_token']}"}

        # Step 1: user info shows 2FA not yet enabled.
        me_before = auth_client.get("/api/auth/me", headers=headers)
        assert me_before.status_code == 200

        # Step 2: start enrollment.
        enroll_response = auth_client.post("/api/auth/2fa/enroll", headers=headers)
        assert enroll_response.status_code == 201
        enroll_data = enroll_response.json()
        secret = enroll_data["secret"]
        assert enroll_data["provisioning_uri"].startswith("otpauth://totp/")
        assert "<svg" in enroll_data["qr_svg"]

        # Step 3: confirm with a valid TOTP code.
        code = pyotp.totp.TOTP(secret).now()
        confirm_response = auth_client.post(
            "/api/auth/2fa/verify", json={"code": code}, headers=headers
        )
        assert confirm_response.status_code == 200
        confirm_data = confirm_response.json()
        assert confirm_data["enabled"] is True

        recovery_codes = confirm_data["recovery_codes"]
        assert len(recovery_codes) == 10
        assert len(set(recovery_codes)) == 10
        for rc in recovery_codes:
            assert len(rc) == 9
            assert rc[4] == "-"

        # Step 4: re-enrollment is now blocked (2FA already active).
        second_enroll = auth_client.post("/api/auth/2fa/enroll", headers=headers)
        assert second_enroll.status_code == 409

    def test_recovery_codes_are_not_retrievable_again(self, auth_client: TestClient):
        user_data = _register(auth_client)
        headers = {"Authorization": f"Bearer {user_data['access_token']}"}

        enroll_response = auth_client.post("/api/auth/2fa/enroll", headers=headers)
        secret = enroll_response.json()["secret"]
        code = pyotp.totp.TOTP(secret).now()
        first_confirm = auth_client.post(
            "/api/auth/2fa/verify", json={"code": code}, headers=headers
        )
        assert first_confirm.status_code == 200

        # Confirming again (already-confirmed credential) is rejected, so
        # there is no way to re-fetch the recovery codes via this endpoint.
        second_confirm = auth_client.post(
            "/api/auth/2fa/verify", json={"code": code}, headers=headers
        )
        assert second_confirm.status_code == 400

    def test_wrong_code_does_not_advance_enrollment_state(
        self, auth_client: TestClient
    ):
        user_data = _register(auth_client)
        headers = {"Authorization": f"Bearer {user_data['access_token']}"}

        auth_client.post("/api/auth/2fa/enroll", headers=headers)
        wrong_confirm = auth_client.post(
            "/api/auth/2fa/verify", json={"code": "000000"}, headers=headers
        )
        assert wrong_confirm.status_code == 401

        # A fresh enroll attempt is still allowed (2FA was never activated).
        retry_enroll = auth_client.post("/api/auth/2fa/enroll", headers=headers)
        assert retry_enroll.status_code == 201


def _next_window_code(secret: str) -> str:
    """A TOTP code for a step guaranteed later than the one confirm() used."""
    totp = pyotp.totp.TOTP(secret)
    return totp.at(time.time() + totp.interval)


class TestLoginEnforcementFlow:
    """Integration coverage for User Story 2: 2FA-gated login."""

    LOGIN_PASSWORD = "SecureP@ssw0rd123"

    def _register_and_enroll(self, auth_client: TestClient) -> dict:
        user_data = _register(auth_client)
        headers = {"Authorization": f"Bearer {user_data['access_token']}"}

        enroll_response = auth_client.post("/api/auth/2fa/enroll", headers=headers)
        secret = enroll_response.json()["secret"]
        code = pyotp.totp.TOTP(secret).now()
        confirm_response = auth_client.post(
            "/api/auth/2fa/verify", json={"code": code}, headers=headers
        )
        assert confirm_response.status_code == 200

        return {
            "username": "integrationuser",
            "secret": secret,
            "recovery_codes": confirm_response.json()["recovery_codes"],
        }

    @pytest.mark.parametrize("local", [False, True])
    def test_password_recovery_preserves_enrollment_and_codes(
        self, auth_client: TestClient, test_db_engine, local: bool
    ):
        from unittest.mock import patch

        from sqlalchemy.orm import Session

        from src.config.auth_config import auth_settings
        from src.db.repositories.user_repository import UserRepository
        from src.web.routers.auth_shared import get_password_reset_service

        enrolled = self._register_and_enroll(auth_client)
        old_challenge = auth_client.post(
            "/api/auth/login",
            json={
                "username_or_email": enrolled["username"],
                "password": self.LOGIN_PASSWORD,
            },
        ).json()["challenge_token"]
        new_password = "Recovered-Account123!"
        with Session(test_db_engine) as session:
            user = UserRepository(session).get_by_username(enrolled["username"])
            assert user is not None
            service = get_password_reset_service(session=session, config=auth_settings)
            with patch.object(service, "_send_reset_email") as send:
                service.request_password_reset(user.email)
            token = send.call_args.kwargs["token"]
            if local:
                service.reset_locally(user.id, new_password, temporary=False)
                session.commit()
                assert not service.verify_reset_token(token)[0]
            else:
                changed = auth_client.post(
                    "/api/auth/password-reset/confirm",
                    json={
                        "token": token,
                        "new_password": new_password,
                        "confirm_new_password": new_password,
                    },
                )
                assert changed.status_code == 200

        code = enrolled["recovery_codes"][0]
        assert (
            auth_client.post(
                "/api/auth/login/2fa",
                json={"challenge_token": old_challenge, "code": code},
            ).status_code
            == 410
        )
        fresh_challenge = auth_client.post(
            "/api/auth/login",
            json={"username_or_email": enrolled["username"], "password": new_password},
        ).json()["challenge_token"]
        assert (
            auth_client.post(
                "/api/auth/login/2fa",
                json={"challenge_token": fresh_challenge, "code": code},
            ).status_code
            == 200
        )

    @pytest.mark.parametrize("required", [False, True])
    def test_admin_recovers_another_accounts_second_factor(
        self,
        policy_client: TestClient,
        test_db_engine,
        recovery_audit,
        monkeypatch,
        required: bool,
    ):
        import smtplib
        from datetime import UTC, datetime, timedelta
        from unittest.mock import Mock

        import src.config.auth_config as auth_config_module
        from src.config.auth_config import auth_settings
        from src.db.models.user import User
        from src.services.auth.jwt_service import JWTService

        client = policy_client
        actor = _register_named(client, "recoveryadmin", "recoveryadmin@example.com")
        _promote_to_admin(test_db_engine, actor["user"]["id"])
        target = self._register_and_enroll(client)
        relay = Mock()
        monkeypatch.setattr(smtplib, "SMTP", Mock(return_value=relay))
        monkeypatch.setattr(
            auth_config_module,
            "auth_settings",
            auth_settings.model_copy(
                update={
                    "password_reset_email_enabled": True,
                    "app_base_url": "https://promptvault.example.com",
                }
            ),
        )
        password = self.LOGIN_PASSWORD

        def login(username):
            response = client.post(
                "/api/auth/login",
                json={"username_or_email": username, "password": password},
            )
            assert response.status_code == 200, response.text
            return response.json()

        def bearer(token):
            return {"Authorization": f"Bearer {token}"}

        def exchange(challenge, code):
            return client.post(
                "/api/auth/login/2fa",
                json={"challenge_token": challenge, "code": code},
            )

        actor_headers = bearer(login("recoveryadmin")["access_token"])
        old_session = exchange(
            login(target["username"])["challenge_token"], target["recovery_codes"][0]
        ).json()
        target_headers = bearer(old_session["access_token"])
        target_id = old_session["user"]["id"]
        with sessionmaker(bind=test_db_engine)() as session:
            user = session.get(User, target_id)
            user.password_changed_at = datetime.now(UTC) - timedelta(days=1)
            user.email_verified = required
            session.commit()
            legacy_headers = bearer(
                JWTService(auth_settings).generate_access_token(
                    user_id=user.id,
                    username=user.username,
                    email=user.email,
                    role=user.role,
                )
            )
        assert client.get("/api/auth/me", headers=legacy_headers).status_code == 200
        stale_challenge = login(target["username"])["challenge_token"]

        if required:
            assert (
                client.put(
                    "/api/admin/2fa/policy",
                    headers=actor_headers,
                    json={"role": old_session["user"]["role"], "required": True},
                ).status_code
                == 200
            )

        def reset(headers, *, target_id=target_id, csrf=True, **credentials):
            return client.post(
                f"/api/admin/users/{target_id}/reset-2fa",
                headers={
                    **headers,
                    **({"X-PromptVault-Recovery": "1"} if csrf else {}),
                },
                json={"password": password, **credentials},
            )

        assert reset(actor_headers, csrf=False).status_code == 403
        assert reset(target_headers).status_code == 403
        assert reset(actor_headers, target_id=actor["user"]["id"]).status_code == 400
        assert reset(actor_headers, password="wrong-password").status_code == 401

        enrolled = client.post("/api/auth/2fa/enroll", headers=actor_headers).json()
        confirmation = client.post(
            "/api/auth/2fa/verify",
            headers=actor_headers,
            json={"code": pyotp.TOTP(enrolled["secret"]).now()},
        ).json()
        assert reset(actor_headers).status_code == 401
        with sessionmaker(bind=test_db_engine)() as session:
            user = session.get(User, target_id)
            user.failed_login_attempts = 5
            user.locked_until = datetime.now(UTC) + timedelta(minutes=15)
            session.commit()

        reset_result = reset(actor_headers, code=confirmation["recovery_codes"][0])
        assert reset_result.status_code == 200
        assert reset_result.json() == {"notification_sent": required}
        with sessionmaker(bind=test_db_engine)() as session:
            user = session.get(User, target_id)
            assert user.failed_login_attempts == 0
            assert user.locked_until is None
        if required:
            relay.send_message.assert_called_once()
            (notice,) = relay.send_message.call_args.args
            assert notice["To"] == old_session["user"]["email"]
            assert "was reset" in notice.get_content()
            assert password not in notice.get_content()
            assert target["secret"] not in notice.get_content()
        else:
            relay.send_message.assert_not_called()

        assert client.get("/api/auth/me", headers=target_headers).status_code == 401
        assert (
            client.post(
                "/api/auth/refresh",
                json={"refresh_token": old_session["refresh_token"]},
            ).status_code
            == 401
        )
        assert exchange(stale_challenge, target["recovery_codes"][1]).status_code == 410
        fresh = login(target["username"])
        assert fresh.get("enrollment_required", False) is required
        assert client.get("/api/auth/me", headers=legacy_headers).status_code == 401
        fresh_headers = bearer(fresh["access_token"])
        status = client.get("/api/auth/sessions", headers=fresh_headers)
        assert status.status_code == (403 if required else 200)
        if required:
            assert status.headers.get("X-TOTP-Enrollment-Required") == "true"
        replacement = client.post("/api/auth/2fa/enroll", headers=fresh_headers).json()
        assert replacement["secret"] != target["secret"]
        assert (
            client.post(
                "/api/auth/2fa/verify",
                headers=fresh_headers,
                json={"code": pyotp.TOTP(replacement["secret"]).now()},
            ).status_code
            == 200
        )
        assert (
            exchange(
                login(target["username"])["challenge_token"],
                target["recovery_codes"][1],
            ).status_code
            == 401
        )
        event = next(
            call.kwargs
            for call in recovery_audit.call_args_list
            if call.kwargs["action"] == "2fa.admin_reset"
            and call.kwargs.get("status", "success") == "success"
        )
        assert event["actor"] == actor["user"]["id"]
        assert event["resource_id"] == target_id
        assert password not in str(event)
        assert confirmation["recovery_codes"][0] not in str(event)

    @pytest.mark.parametrize("temporary_password", [False, True])
    def test_operator_recovers_sole_administrator(
        self,
        policy_client: TestClient,
        test_db_engine,
        monkeypatch,
        recovery_audit,
        temporary_password: bool,
    ):
        from scripts import recover_account

        client = policy_client
        actor = _register_named(client, "soleadmin", "soleadmin@example.com")
        _promote_to_admin(test_db_engine, actor["user"]["id"])

        def login(password=self.LOGIN_PASSWORD):
            return client.post(
                "/api/auth/login",
                json={
                    "username_or_email": "soleadmin",
                    "password": password,
                },
            ).json()

        headers = {"Authorization": f"Bearer {login()['access_token']}"}
        assert (
            client.put(
                "/api/admin/2fa/policy",
                headers=headers,
                json={"role": "admin", "required": True},
            ).status_code
            == 200
        )
        pending = client.post("/api/auth/2fa/enroll", headers=headers).json()
        if not temporary_password:
            enrolled = client.post(
                "/api/auth/2fa/verify",
                headers=headers,
                json={"code": pyotp.TOTP(pending["secret"]).now()},
            ).json()
            old_challenge = login()["challenge_token"]

        monkeypatch.setattr(
            recover_account, "SessionLocal", sessionmaker(bind=test_db_engine)
        )
        monkeypatch.setattr(
            recover_account.logging_service, "configure_logging", lambda **_: None
        )
        temporary = "TemporaryP@ssw0rd456!"
        if temporary_password:
            monkeypatch.setattr(recover_account.getpass, "getpass", lambda _: temporary)
            monkeypatch.setattr(
                sys, "argv", ["recover_account", "reset-password", "soleadmin"]
            )
            assert recover_account.main() == 0

        monkeypatch.setattr(sys, "argv", ["recover_account", "reset-2fa", "soleadmin"])
        assert recover_account.main() == 0

        assert client.get("/api/auth/me", headers=headers).status_code == 401
        if not temporary_password:
            assert (
                client.post(
                    "/api/auth/login/2fa",
                    json={
                        "challenge_token": old_challenge,
                        "code": enrolled["recovery_codes"][0],
                    },
                ).status_code
                == 410
            )
        result = login(temporary if temporary_password else self.LOGIN_PASSWORD)
        assert result["password_change_required"] is temporary_password
        if temporary_password:
            temporary_headers = {"Authorization": f"Bearer {result['access_token']}"}
            assert (
                client.post(
                    "/api/auth/2fa/enroll", headers=temporary_headers
                ).status_code
                == 403
            )
            assert (
                client.post(
                    "/api/auth/change-password",
                    headers=temporary_headers,
                    json={
                        "old_password": temporary,
                        "new_password": self.LOGIN_PASSWORD,
                        "confirm_new_password": self.LOGIN_PASSWORD,
                    },
                ).status_code
                == 200
            )
            result = login()

        assert result["enrollment_required"] is True
        fresh_headers = {"Authorization": f"Bearer {result['access_token']}"}
        assert (
            client.post(
                "/api/auth/2fa/verify",
                headers=fresh_headers,
                json={"code": pyotp.TOTP(pending["secret"]).now()},
            ).status_code
            == 400
        )
        replacement = client.post("/api/auth/2fa/enroll", headers=fresh_headers).json()
        assert replacement["secret"] != pending["secret"]
        event = next(
            call.kwargs
            for call in recovery_audit.call_args_list
            if call.kwargs["action"] == "2fa.operator_reset"
        )
        assert event["resource_id"] == actor["user"]["id"]
        assert isinstance(event["operator_uid"], int)

    def test_password_challenge_wrong_then_correct_code_then_tokens(
        self, auth_client: TestClient
    ):
        enrolled = self._register_and_enroll(auth_client)

        login_response = auth_client.post(
            "/api/auth/login",
            json={
                "username_or_email": enrolled["username"],
                "password": self.LOGIN_PASSWORD,
            },
        )
        assert login_response.status_code == 200
        login_data = login_response.json()
        assert "challenge_token" in login_data
        assert "access_token" not in login_data
        challenge_token = login_data["challenge_token"]

        # Wrong code first — challenge stays open for retry.
        wrong_response = auth_client.post(
            "/api/auth/login/2fa",
            json={"challenge_token": challenge_token, "code": "000000"},
        )
        assert wrong_response.status_code == 401

        # Correct code on the SAME challenge succeeds.
        correct_code = _next_window_code(enrolled["secret"])
        success_response = auth_client.post(
            "/api/auth/login/2fa",
            json={"challenge_token": challenge_token, "code": correct_code},
        )
        assert success_response.status_code == 200
        success_data = success_response.json()
        assert "access_token" in success_data
        assert "refresh_token" in success_data
        assert success_data["user"]["username"] == enrolled["username"]

    def test_recovery_code_exchange(self, auth_client: TestClient):
        enrolled = self._register_and_enroll(auth_client)

        login_response = auth_client.post(
            "/api/auth/login",
            json={
                "username_or_email": enrolled["username"],
                "password": self.LOGIN_PASSWORD,
            },
        )
        challenge_token = login_response.json()["challenge_token"]

        response = auth_client.post(
            "/api/auth/login/2fa",
            json={
                "challenge_token": challenge_token,
                "code": enrolled["recovery_codes"][0],
            },
        )
        assert response.status_code == 200
        assert "access_token" in response.json()

        # The consumed recovery code cannot be reused on a fresh challenge.
        second_login = auth_client.post(
            "/api/auth/login",
            json={
                "username_or_email": enrolled["username"],
                "password": self.LOGIN_PASSWORD,
            },
        )
        second_challenge = second_login.json()["challenge_token"]
        replay = auth_client.post(
            "/api/auth/login/2fa",
            json={
                "challenge_token": second_challenge,
                "code": enrolled["recovery_codes"][0],
            },
        )
        assert replay.status_code == 401

    def test_expired_challenge_rejected(self, auth_client: TestClient, monkeypatch):
        enrolled = self._register_and_enroll(auth_client)

        # Force newly-issued challenges to already be expired by patching
        # the TTL used at issuance to a negative window.
        import src.services.auth.totp_service as totp_service_module

        monkeypatch.setattr(totp_service_module, "LOGIN_CHALLENGE_TTL_SECONDS", -10)

        login_response = auth_client.post(
            "/api/auth/login",
            json={
                "username_or_email": enrolled["username"],
                "password": self.LOGIN_PASSWORD,
            },
        )
        challenge_token = login_response.json()["challenge_token"]

        code = _next_window_code(enrolled["secret"])
        response = auth_client.post(
            "/api/auth/login/2fa",
            json={"challenge_token": challenge_token, "code": code},
        )
        assert response.status_code == 410

    def test_challenge_replay_after_success_rejected(self, auth_client: TestClient):
        enrolled = self._register_and_enroll(auth_client)

        login_response = auth_client.post(
            "/api/auth/login",
            json={
                "username_or_email": enrolled["username"],
                "password": self.LOGIN_PASSWORD,
            },
        )
        challenge_token = login_response.json()["challenge_token"]

        first_code = _next_window_code(enrolled["secret"])
        first = auth_client.post(
            "/api/auth/login/2fa",
            json={"challenge_token": challenge_token, "code": first_code},
        )
        assert first.status_code == 200

        second_code = pyotp.totp.TOTP(enrolled["secret"]).at(
            time.time() + 2 * pyotp.totp.TOTP(enrolled["secret"]).interval
        )
        replay = auth_client.post(
            "/api/auth/login/2fa",
            json={"challenge_token": challenge_token, "code": second_code},
        )
        assert replay.status_code == 410

    def test_non_enrolled_user_login_unaffected(self, auth_client: TestClient):
        _register(auth_client)
        login_response = auth_client.post(
            "/api/auth/login",
            json={
                "username_or_email": "integrationuser",
                "password": self.LOGIN_PASSWORD,
            },
        )
        assert login_response.status_code == 200
        data = login_response.json()
        assert "access_token" in data
        assert "challenge_token" not in data


class TestDisableAndRegenerateFlow:
    """Integration coverage for User Story 3: disable 2FA and regenerate codes."""

    LOGIN_PASSWORD = "SecureP@ssw0rd123"

    def _register_and_enroll(self, auth_client: TestClient) -> dict:
        user_data = _register(auth_client)
        headers = {"Authorization": f"Bearer {user_data['access_token']}"}

        enroll_response = auth_client.post("/api/auth/2fa/enroll", headers=headers)
        secret = enroll_response.json()["secret"]
        code = pyotp.totp.TOTP(secret).now()
        confirm_response = auth_client.post(
            "/api/auth/2fa/verify", json={"code": code}, headers=headers
        )
        assert confirm_response.status_code == 200

        return {
            "username": "integrationuser",
            "headers": headers,
            "secret": secret,
            "recovery_codes": confirm_response.json()["recovery_codes"],
        }

    @pytest.mark.parametrize(
        ("method", "path", "audit_action", "success_status"),
        [
            ("POST", "/api/auth/2fa/disable", "2fa.disable_failed", 204),
            (
                "POST",
                "/api/auth/2fa/recovery-codes/regenerate",
                "2fa.recovery_codes_regenerate_failed",
                200,
            ),
            (
                "POST",
                "/api/auth/change-password",
                "account.password_change_failed",
                200,
            ),
            ("DELETE", "/api/auth/me", "account.self_delete_failed", 204),
        ],
    )
    def test_each_failed_reauth_counts_once_and_four_failures_allow_success(
        self,
        auth_client,
        test_db_engine,
        monkeypatch,
        method,
        path,
        audit_action,
        success_status,
    ):
        from unittest.mock import Mock

        from sqlalchemy.orm import Session

        from src.db.repositories.user_repository import UserRepository
        from src.services.logging_service import logging_service

        enrolled = self._register_and_enroll(auth_client)
        audit = Mock(wraps=logging_service.log_audit_event)
        monkeypatch.setattr(logging_service, "log_audit_event", audit)

        password_field = "password"
        if path.endswith("/change-password"):
            password_field = "old_password"
            credentials = {
                "new_password": "NewSecureP@ssw0rd456",
                "confirm_new_password": "NewSecureP@ssw0rd456",
            }
        else:
            credentials = {"code": enrolled["recovery_codes"][0]}

        for count in range(1, 5):
            result = auth_client.request(
                method,
                path,
                headers=enrolled["headers"],
                json={**credentials, password_field: "WrongP@ssw0rd123"},
            )
            assert result.status_code == 401, result.text
            with Session(test_db_engine) as session:
                user = UserRepository(session).get_by_email_or_username(
                    enrolled["username"]
                )
                assert user is not None
                assert user.failed_login_attempts == count
                assert user.locked_until is None
            assert len(audit.call_args_list) == count
            assert audit.call_args.kwargs["action"] == audit_action
            assert audit.call_args.kwargs["status"] == "failure"

        result = auth_client.request(
            method,
            path,
            headers=enrolled["headers"],
            json={**credentials, password_field: self.LOGIN_PASSWORD},
        )
        assert result.status_code == success_status, result.text

    def test_enroll_disable_login_shows_no_challenge(self, auth_client: TestClient):
        enrolled = self._register_and_enroll(auth_client)
        code = _next_window_code(enrolled["secret"])

        disable_response = auth_client.post(
            "/api/auth/2fa/disable",
            json={"password": self.LOGIN_PASSWORD, "code": code},
            headers=enrolled["headers"],
        )
        assert disable_response.status_code == 204

        login_response = auth_client.post(
            "/api/auth/login",
            json={
                "username_or_email": enrolled["username"],
                "password": self.LOGIN_PASSWORD,
            },
        )
        assert login_response.status_code == 200
        data = login_response.json()
        assert "access_token" in data
        assert "challenge_token" not in data

    def test_enroll_regenerate_old_code_fails_new_code_works(
        self, auth_client: TestClient
    ):
        enrolled = self._register_and_enroll(auth_client)
        code = _next_window_code(enrolled["secret"])

        regen_response = auth_client.post(
            "/api/auth/2fa/recovery-codes/regenerate",
            json={"password": self.LOGIN_PASSWORD, "code": code},
            headers=enrolled["headers"],
        )
        assert regen_response.status_code == 200
        new_codes = regen_response.json()["recovery_codes"]
        assert set(new_codes).isdisjoint(enrolled["recovery_codes"])

        # Old recovery code no longer works.
        old_login = auth_client.post(
            "/api/auth/login",
            json={
                "username_or_email": enrolled["username"],
                "password": self.LOGIN_PASSWORD,
            },
        )
        old_challenge = old_login.json()["challenge_token"]
        old_exchange = auth_client.post(
            "/api/auth/login/2fa",
            json={
                "challenge_token": old_challenge,
                "code": enrolled["recovery_codes"][0],
            },
        )
        assert old_exchange.status_code == 401

        # New recovery code works.
        new_login = auth_client.post(
            "/api/auth/login",
            json={
                "username_or_email": enrolled["username"],
                "password": self.LOGIN_PASSWORD,
            },
        )
        new_challenge = new_login.json()["challenge_token"]
        new_exchange = auth_client.post(
            "/api/auth/login/2fa",
            json={"challenge_token": new_challenge, "code": new_codes[0]},
        )
        assert new_exchange.status_code == 200


@pytest.fixture
def policy_client(test_db_engine, temp_data_dir: str, monkeypatch):
    """Like auth_client, but also mounts admin_totp_policy_router (US4)."""
    import src.config.auth_config as auth_config_module
    from src.config.auth_config import AuthConfig

    patched_config = AuthConfig(
        **{
            **auth_config_module.auth_settings.model_dump(),
            "totp_encryption_key": "test-server-secret-value-12345",
        }
    )
    monkeypatch.setattr(auth_config_module, "auth_settings", patched_config)

    from src.db import session as session_module

    auth_module_path = (
        Path(__file__).parent.parent.parent / "src" / "web" / "routers" / "auth.py"
    )
    spec = importlib.util.spec_from_file_location(
        "auth_router_module_totp_policy_integration", auth_module_path
    )
    auth_router_module = importlib.util.module_from_spec(spec)
    sys.modules["auth_router_module_totp_policy_integration"] = auth_router_module
    spec.loader.exec_module(auth_router_module)
    auth_router = auth_router_module.router

    from src.web.routers.admin_totp_policy_router import (
        router as admin_totp_policy_router,
    )

    original_session_local = session_module.SessionLocal
    TestSessionLocal = sessionmaker(bind=test_db_engine)
    session_module.SessionLocal = TestSessionLocal

    app = FastAPI(title="PromptVault Auth TOTP Policy Integration Test")
    app.include_router(auth_router, prefix="/api")
    from src.web.routers.admin_users_router import router as admin_users_router

    app.include_router(admin_totp_policy_router, prefix="/api")
    app.include_router(admin_users_router, prefix="/api")

    client = TestClient(app)

    try:
        yield client
    finally:
        client.close()
        session_module.SessionLocal = original_session_local


def _promote_to_admin(test_db_engine, user_id: str) -> None:
    from src.db.models.user import User

    TestSessionLocal = sessionmaker(bind=test_db_engine)
    with TestSessionLocal() as session:
        user = session.get(User, user_id)
        user.role = "admin"
        session.commit()


def _register_named(client: TestClient, username: str, email: str) -> dict:
    response = client.post(
        "/api/auth/register",
        json={
            "username": username,
            "email": email,
            "password": "SecureP@ssw0rd123",
            "confirm_password": "SecureP@ssw0rd123",
        },
    )
    assert response.status_code == 201
    return response.json()


class TestAdminEnforcedPolicyFlow:
    """Integration coverage for User Story 4: admin-enforced 2FA policy."""

    LOGIN_PASSWORD = "SecureP@ssw0rd123"

    def _login(self, client: TestClient, username: str) -> dict:
        response = client.post(
            "/api/auth/login",
            json={
                "username_or_email": username,
                "password": self.LOGIN_PASSWORD,
            },
        )
        assert response.status_code == 200
        return response.json()

    def test_required_role_non_enrolled_user_routed_to_enrollment(
        self, policy_client: TestClient, test_db_engine
    ):
        admin_data = _register_named(
            policy_client, "policyadmin", "policyadmin@example.com"
        )
        _promote_to_admin(test_db_engine, admin_data["user"]["id"])
        admin_headers = {"Authorization": f"Bearer {admin_data['access_token']}"}

        # Re-login to get an admin-scoped token (role changed post-issuance).
        admin_login = self._login(policy_client, "policyadmin")
        admin_headers = {"Authorization": f"Bearer {admin_login['access_token']}"}

        policy_resp = policy_client.put(
            "/api/admin/2fa/policy",
            json={"role": "admin", "required": True},
            headers=admin_headers,
        )
        assert policy_resp.status_code == 200

        # The admin account itself is not yet 2FA-enrolled: next login must
        # flag enrollment_required while still returning a usable session.
        login_data = self._login(policy_client, "policyadmin")
        assert login_data["enrollment_required"] is True
        assert "access_token" in login_data

    def test_enrolled_admin_logs_in_normally(
        self, policy_client: TestClient, test_db_engine
    ):
        admin_data = _register_named(
            policy_client, "policyadmin2", "policyadmin2@example.com"
        )
        _promote_to_admin(test_db_engine, admin_data["user"]["id"])
        admin_login = self._login(policy_client, "policyadmin2")
        admin_headers = {"Authorization": f"Bearer {admin_login['access_token']}"}

        policy_client.put(
            "/api/admin/2fa/policy",
            json={"role": "admin", "required": True},
            headers=admin_headers,
        )

        # Enroll and confirm 2FA for this admin.
        enroll_resp = policy_client.post("/api/auth/2fa/enroll", headers=admin_headers)
        secret = enroll_resp.json()["secret"]
        code = pyotp.totp.TOTP(secret).now()
        confirm_resp = policy_client.post(
            "/api/auth/2fa/verify", json={"code": code}, headers=admin_headers
        )
        assert confirm_resp.status_code == 200

        # Now login issues a challenge (2FA enabled) rather than
        # enrollment_required.
        login_resp = policy_client.post(
            "/api/auth/login",
            json={
                "username_or_email": "policyadmin2",
                "password": self.LOGIN_PASSWORD,
            },
        )
        assert login_resp.status_code == 200
        data = login_resp.json()
        assert "challenge_token" in data
        assert "enrollment_required" not in data or not data.get("enrollment_required")

    def test_non_required_role_unaffected(
        self, policy_client: TestClient, test_db_engine
    ):
        admin_data = _register_named(
            policy_client, "policyadmin3", "policyadmin3@example.com"
        )
        _promote_to_admin(test_db_engine, admin_data["user"]["id"])
        admin_login = self._login(policy_client, "policyadmin3")
        admin_headers = {"Authorization": f"Bearer {admin_login['access_token']}"}

        policy_client.put(
            "/api/admin/2fa/policy",
            json={"role": "admin", "required": True},
            headers=admin_headers,
        )

        _register_named(policy_client, "policyviewer", "policyviewer@example.com")
        viewer_login = self._login(policy_client, "policyviewer")

        assert viewer_login.get("enrollment_required", False) is False
        assert "access_token" in viewer_login

    def test_unenrolled_admin_cannot_disable_enrollment_policy(
        self, policy_client: TestClient, test_db_engine
    ):
        admin_data = _register_named(
            policy_client, "policyadmin4", "policyadmin4@example.com"
        )
        _promote_to_admin(test_db_engine, admin_data["user"]["id"])
        admin_login = self._login(policy_client, "policyadmin4")
        admin_headers = {"Authorization": f"Bearer {admin_login['access_token']}"}

        set_policy = policy_client.put(
            "/api/admin/2fa/policy",
            json={"role": "admin", "required": True},
            headers=admin_headers,
        )
        assert set_policy.status_code == 200
        assert self._login(policy_client, "policyadmin4")["enrollment_required"] is True

        disable_policy = policy_client.put(
            "/api/admin/2fa/policy",
            json={"role": "admin", "required": False},
            headers=admin_headers,
        )
        assert disable_policy.status_code == 403
        assert self._login(policy_client, "policyadmin4")["enrollment_required"] is True

    def test_non_enrolled_required_role_blocked_from_protected_endpoints(
        self, policy_client: TestClient, test_db_engine
    ):
        """The enrollment_required flag must be enforced server-side, not
        just relied on by the client: a non-enrolled user in a
        2FA-required role must not be able to use their access token
        against ordinary protected endpoints.
        """
        admin_data = _register_named(
            policy_client, "policyadmin5", "policyadmin5@example.com"
        )
        _promote_to_admin(test_db_engine, admin_data["user"]["id"])
        admin_login = self._login(policy_client, "policyadmin5")
        admin_headers = {"Authorization": f"Bearer {admin_login['access_token']}"}

        policy_client.put(
            "/api/admin/2fa/policy",
            json={"role": "admin", "required": True},
            headers=admin_headers,
        )

        login_data = self._login(policy_client, "policyadmin5")
        assert login_data["enrollment_required"] is True
        headers = {"Authorization": f"Bearer {login_data['access_token']}"}

        # Ordinary protected endpoints must reject the token until enrolled.
        sessions_resp = policy_client.get("/api/auth/sessions", headers=headers)
        assert sessions_resp.status_code == 403

        # But the self-service paths needed to complete enrollment (or bail
        # out via logout) must remain reachable.
        me_resp = policy_client.get("/api/auth/me", headers=headers)
        assert me_resp.status_code == 200

        enroll_resp = policy_client.post("/api/auth/2fa/enroll", headers=headers)
        assert enroll_resp.status_code == 201
        secret = enroll_resp.json()["secret"]
        code = pyotp.totp.TOTP(secret).now()
        confirm_resp = policy_client.post(
            "/api/auth/2fa/verify", json={"code": code}, headers=headers
        )
        assert confirm_resp.status_code == 200

        # Once enrolled, the same token is no longer restricted.
        sessions_resp_after = policy_client.get("/api/auth/sessions", headers=headers)
        assert sessions_resp_after.status_code == 200
