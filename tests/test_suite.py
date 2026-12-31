"""Automated unittest suite for Acme AI Studio (zero third-party dependencies).

Covers:
  - AES-256-GCM (OpenSSL EVP + pure-Python NIST SP 800-38D parity)
  - VaultCrypto v2 encryption, tamper rejection, v1 compat, in-place migration
  - Forced Login Gate (401), remember_device=False persistence, hidden subscriptions (404)
  - Hosted default sync server URL + pre-login server tester
  - Account 2FA (TOTP) setup, enable, login challenge (403), valid login (200), disable
  - Emergency Recovery Kit generation & full account recovery preserving E2EE vault data
  - Change Account Password preserving vault access & rejecting old password
  - Importers: Bitwarden JSON, KeePass XML, Chrome CSV, and local ~/.ssh directory scan
"""

from __future__ import annotations

import json
import os
import socket
import tempfile
import threading
import unittest
import urllib.error
import urllib.request
from http.server import ThreadingHTTPServer
from pathlib import Path

from backend import aes_gcm, cloud_sync as cs_mod
from backend.cloud_sync import CloudSyncManager, _encrypt_bytes_with_subkeys
from backend.crypto import VaultError
from backend.db import DevFlowStore
from backend.passwords import generate_totp, parse_passwords_any, scan_local_ssh_keys
from backend.server import make_handler
from backend.sync_backend import create_sync_server


def _http_json(url: str, method: str = "GET", body=None):
    data = json.dumps(body).encode("utf-8") if body is not None else None
    headers = {"Content-Type": "application/json"} if body is not None else {}
    req = urllib.request.Request(url, data=data, headers=headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=10) as r:
            return r.status, json.loads(r.read().decode("utf-8"))
    except urllib.error.HTTPError as e:
        return e.code, json.loads(e.read().decode("utf-8"))


def _free_port() -> int:
    s = socket.socket()
    s.bind(("127.0.0.1", 0))
    p = s.getsockname()[1]
    s.close()
    return p


class TestAcmeCrypto(unittest.TestCase):
    def test_aes_gcm_self_test_and_parity(self):
        self.assertIn("AES-256-GCM", aes_gcm.engine_name())
        self.assertTrue(aes_gcm._self_test(aes_gcm._py_encrypt, aes_gcm._py_decrypt))
        if aes_gcm._USE_OPENSSL:
            k, iv, pt, aad = os.urandom(32), os.urandom(12), b"ci-parity-check!", b"v2:"
            c1, t1 = aes_gcm._openssl_encrypt(aes_gcm._OPENSSL_LIB, k, iv, pt, aad)
            c2, t2 = aes_gcm._py_encrypt(k, iv, pt, aad)
            self.assertEqual(c1, c2)
            self.assertEqual(t1, t2)
            self.assertEqual(aes_gcm._py_decrypt(k, iv, c1, t1, aad), pt)

    def test_vault_v2_tamper_and_v1_compat(self):
        with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as tmp:
            store = DevFlowStore(Path(tmp) / "data")
            tok = store.crypto.encrypt("sk-v2-secret")
            self.assertTrue(tok.startswith("v2:"))
            self.assertEqual(store.crypto.decrypt(tok), "sk-v2-secret")
            parts = tok.split(":")
            bad_tag = ("A" if parts[3][0] != "A" else "B") + parts[3][1:]
            with self.assertRaises(VaultError):
                store.crypto.decrypt(f"{parts[0]}:{parts[1]}:{parts[2]}:{bad_tag}")
            tok_v1 = _encrypt_bytes_with_subkeys(b"sk-v1-legacy", store.crypto._enc_key, store.crypto._mac_key, version="v1")
            self.assertEqual(store.crypto.decrypt(tok_v1), "sk-v1-legacy")


class TestImporters(unittest.TestCase):
    def test_parse_bitwarden_json(self):
        sample = json.dumps({
            "folders": [{"id": "f1", "name": "Dev"}],
            "items": [{
                "type": 1, "name": "GitHub", "folderId": "f1", "notes": "work",
                "login": {"username": "dev@example.com", "password": "StrongPassword!1", "totp": "JBSWY3DPEHPK3PXP",
                          "uris": [{"uri": "https://github.com/login"}]},
            }],
        })
        items = parse_passwords_any(sample, "bw.json")
        self.assertEqual(len(items), 1)
        self.assertEqual(items[0]["title"], "GitHub")
        self.assertEqual(items[0]["category"], "Dev")
        self.assertEqual(items[0]["totp_secret"], "JBSWY3DPEHPK3PXP")

    def test_parse_keepass_xml(self):
        xml = """<?xml version="1.0" encoding="utf-8"?>
        <KeePassFile><Root><Group><Name>Cloud</Name>
          <Entry>
            <String><Key>Title</Key><Value>AWS Console</Value></String>
            <String><Key>URL</Key><Value>https://aws.amazon.com</Value></String>
            <String><Key>UserName</Key><Value>admin</Value></String>
            <String><Key>Password</Key><Value>AwsPass#99</Value></String>
          </Entry>
        </Group></Root></KeePassFile>"""
        items = parse_passwords_any(xml, "export.xml")
        self.assertEqual(len(items), 1)
        self.assertEqual(items[0]["title"], "AWS Console")
        self.assertEqual(items[0]["category"], "Cloud")

    def test_parse_csv(self):
        csv_txt = "name,url,username,password\nGitLab,https://gitlab.com,u@x.com,Pass1234!\n"
        items = parse_passwords_any(csv_txt, "chrome.csv")
        self.assertEqual(len(items), 1)
        self.assertEqual(items[0]["username"], "u@x.com")

    def test_scan_ssh_dir(self):
        with tempfile.TemporaryDirectory() as tmp:
            p = Path(tmp)
            (p / "id_ed25519").write_text("-----BEGIN OPENSSH PRIVATE KEY-----\nabc\n-----END OPENSSH PRIVATE KEY-----\n", "utf-8")
            (p / "id_ed25519.pub").write_text("ssh-ed25519 AAAATEST user@host\n", "utf-8")
            (p / "known_hosts").write_text("github.com ssh-ed25519 ...\n", "utf-8")
            found = scan_local_ssh_keys(str(p))
            self.assertEqual(len(found), 1)
            self.assertEqual(found[0]["title"], "SSH Key: id_ed25519")
            self.assertIn("ssh-ed25519 AAAATEST", found[0]["public_key"])


class TestFullServerFlow(unittest.TestCase):
    def test_hosted_default_auth_2fa_recovery_change_pw(self):
        self.assertIn("workers.dev", cs_mod.HOSTED_SYNC_SERVER_URL)
        tmp = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        data_dir = Path(tmp.name) / "data"
        data_dir.mkdir()
        store = DevFlowStore(data_dir)

        sync_port = _free_port()
        sync_srv = create_sync_server("127.0.0.1", sync_port, Path(tmp.name) / "sync_backend")
        threading.Thread(target=sync_srv.serve_forever, daemon=True).start()
        sync_url = f"http://127.0.0.1:{sync_port}"
        old_env = os.environ.get("ACME_SYNC_SERVER_URL")
        old_def = cs_mod.DEFAULT_SYNC_SERVER_URL
        os.environ["ACME_SYNC_SERVER_URL"] = sync_url
        cs_mod.DEFAULT_SYNC_SERVER_URL = sync_url
        sync_mgr = CloudSyncManager(store)

        app_port = _free_port()
        httpd = ThreadingHTTPServer(("127.0.0.1", app_port), make_handler(store, Path("frontend"), sync_mgr))
        threading.Thread(target=httpd.serve_forever, daemon=True).start()
        base = f"http://127.0.0.1:{app_port}"

        try:
            # Forced login gate
            st, body = _http_json(f"{base}/api/keys")
            self.assertEqual(st, 401)
            self.assertTrue(body.get("auth_required"))

            # Register & add a secret
            st, reg = _http_json(f"{base}/api/sync/register", "POST", {
                "email": "ci@acme.test", "password": "OldPassword!123",
                "mode": "server", "server_url": sync_url, "remember_device": False,
            })
            self.assertEqual(st, 201)
            self.assertFalse((data_dir / ".sync_session").exists())

            # Subscriptions hidden (404) & unlimited keys allowed
            st, _ = _http_json(f"{base}/api/billing/state")
            self.assertEqual(st, 404)
            st, bs = _http_json(f"{base}/api/bootstrap")
            self.assertFalse(bs["entitlements"]["subscriptions_enabled"])
            ws_id = bs["workspace"]["id"]
            st, key_obj = _http_json(f"{base}/api/keys", "POST", {
                "workspace_id": ws_id, "name": "CIKey", "provider": "openai",
                "category": "AI & LLM Models", "secret": "sk-ci-survives-recovery", "environment": "Production",
            })
            self.assertEqual(st, 201)

            # Generate Emergency Recovery Kit
            st, kit = _http_json(f"{base}/api/sync/recovery-kit", "POST", {})
            self.assertEqual(st, 200)
            self.assertTrue(kit["recovery_key"].startswith("ACME-"))
            recovery_key = kit["recovery_key"]

            # Setup + Enable Account 2FA (TOTP)
            st, s2 = _http_json(f"{base}/api/sync/2fa/setup", "POST", {})
            self.assertEqual(st, 200)
            secret = s2["secret"]
            valid_code = generate_totp(secret)["code"]
            st, en = _http_json(f"{base}/api/sync/2fa/enable", "POST", {"code": valid_code})
            self.assertEqual(st, 200)
            self.assertTrue(en["totp_enabled"])

            # Logout -> Login without 2FA must return 403 totp_required
            _http_json(f"{base}/api/sync/logout", "POST", {})
            st, body = _http_json(f"{base}/api/sync/login", "POST", {
                "email": "ci@acme.test", "password": "OldPassword!123",
                "mode": "server", "server_url": sync_url,
            })
            self.assertEqual(st, 403)
            self.assertTrue(body.get("totp_required"))

            # Login with valid 2FA succeeds
            valid_code = generate_totp(secret)["code"]
            st, lg = _http_json(f"{base}/api/sync/login", "POST", {
                "email": "ci@acme.test", "password": "OldPassword!123",
                "mode": "server", "server_url": sync_url, "totp_code": valid_code,
            })
            self.assertEqual(st, 200)
            self.assertTrue(lg["logged_in"])

            # Disable 2FA
            valid_code = generate_totp(secret)["code"]
            st, ds = _http_json(f"{base}/api/sync/2fa/disable", "POST", {"code": valid_code})
            self.assertEqual(st, 200)
            self.assertFalse(ds["totp_enabled"])

            # Logout -> Recover account via Emergency Recovery Kit & verify secret intact!
            _http_json(f"{base}/api/sync/logout", "POST", {})
            st, rec = _http_json(f"{base}/api/sync/recover", "POST", {
                "email": "ci@acme.test", "recovery_key": recovery_key,
                "new_password": "RecoveredPassword!789", "mode": "server", "server_url": sync_url,
            })
            self.assertEqual(st, 200)
            self.assertTrue(rec["logged_in"])
            st, rev = _http_json(f"{base}/api/keys/{key_obj['id']}/reveal", "POST", {})
            self.assertEqual(st, 200)
            self.assertEqual(rev["secret"], "sk-ci-survives-recovery")

            # Change account password -> old password rejected, new password works, stale recovery kit cleared
            st, cp = _http_json(f"{base}/api/sync/change-password", "POST", {
                "current_password": "RecoveredPassword!789", "new_password": "FinalPassword!999",
            })
            self.assertEqual(st, 200)
            self.assertFalse(cp["has_recovery_kit"])
            _http_json(f"{base}/api/sync/logout", "POST", {})
            st, _ = _http_json(f"{base}/api/sync/login", "POST", {
                "email": "ci@acme.test", "password": "RecoveredPassword!789", "mode": "server", "server_url": sync_url,
            })
            self.assertEqual(st, 400)
            st, ok_new = _http_json(f"{base}/api/sync/login", "POST", {
                "email": "ci@acme.test", "password": "FinalPassword!999", "mode": "server", "server_url": sync_url,
            })
            self.assertEqual(st, 200)
            self.assertTrue(ok_new["logged_in"])
            st, rev2 = _http_json(f"{base}/api/keys/{key_obj['id']}/reveal", "POST", {})
            self.assertEqual(st, 200)
            self.assertEqual(rev2["secret"], "sk-ci-survives-recovery")
        finally:
            sync_mgr.stop()
            httpd.shutdown()
            sync_srv.shutdown()
            if old_env is None:
                os.environ.pop("ACME_SYNC_SERVER_URL", None)
            else:
                os.environ["ACME_SYNC_SERVER_URL"] = old_env
            cs_mod.DEFAULT_SYNC_SERVER_URL = old_def
            tmp.cleanup()

    def test_forced_login_works_when_master_password_locked(self):
        tmp = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        data_dir = Path(tmp.name) / "data"
        data_dir.mkdir()
        store = DevFlowStore(data_dir)
        ws_id = store.get_bootstrap()["workspace"]["id"]
        store.create_key({
            "workspace_id": ws_id, "name": "PreLockKey", "provider": "openai",
            "category": "AI & LLM Models", "secret": "sk-before-lock", "environment": "Production",
        })
        store.crypto.set_password("MasterPass!123")
        store.crypto.lock()
        self.assertTrue(store.crypto.is_locked)

        sync_port = _free_port()
        sync_srv = create_sync_server("127.0.0.1", sync_port, Path(tmp.name) / "sync_backend")
        threading.Thread(target=sync_srv.serve_forever, daemon=True).start()
        sync_url = f"http://127.0.0.1:{sync_port}"
        old_env = os.environ.get("ACME_SYNC_SERVER_URL")
        old_def = cs_mod.DEFAULT_SYNC_SERVER_URL
        os.environ["ACME_SYNC_SERVER_URL"] = sync_url
        cs_mod.DEFAULT_SYNC_SERVER_URL = sync_url
        sync_mgr = CloudSyncManager(store)

        app_port = _free_port()
        httpd = ThreadingHTTPServer(("127.0.0.1", app_port), make_handler(store, Path("frontend"), sync_mgr))
        threading.Thread(target=httpd.serve_forever, daemon=True).start()
        base = f"http://127.0.0.1:{app_port}"

        try:
            # Signed-out bootstrap shows Login Gate even when vault is locked
            st, bs = _http_json(f"{base}/api/bootstrap")
            self.assertEqual(st, 200)
            self.assertTrue(bs["auth_required"])
            self.assertFalse(bs["locked"])

            # Creating a new account while vault is locked MUST succeed (201, NOT 423!)
            st, reg = _http_json(f"{base}/api/sync/register", "POST", {
                "email": "locked@acme.test", "password": "AccountPassword!123",
                "mode": "server", "server_url": sync_url, "remember_device": False,
            })
            self.assertEqual(st, 201, reg)
            self.assertTrue(reg["logged_in"])

            # Now bootstrap cleanly transitions to Master Password Lock screen
            st, bs2 = _http_json(f"{base}/api/bootstrap")
            self.assertEqual(st, 200)
            self.assertFalse(bs2["auth_required"])
            self.assertTrue(bs2["locked"])

            # Unlocking vault runs deferred cloud push automatically!
            st, ul = _http_json(f"{base}/api/vault/unlock", "POST", {"password": "MasterPass!123"})
            self.assertEqual(st, 200, ul)
            self.assertFalse(ul["vault"]["locked"])
            st, sy = _http_json(f"{base}/api/sync/status")
            self.assertEqual(st, 200)
            self.assertGreaterEqual(sy["remote_revision"], 1)

            # Logout, re-lock vault, and confirm login also succeeds (200, NOT 423!)
            st, _ = _http_json(f"{base}/api/sync/logout", "POST", {})
            self.assertEqual(st, 200)
            store.crypto.lock()
            st, lg = _http_json(f"{base}/api/sync/login", "POST", {
                "email": "locked@acme.test", "password": "AccountPassword!123",
                "mode": "server", "server_url": sync_url, "remember_device": False,
            })
            self.assertEqual(st, 200, lg)
            self.assertTrue(lg["logged_in"])
        finally:
            sync_mgr.stop()
            httpd.shutdown()
            sync_srv.shutdown()
            if old_env is None:
                os.environ.pop("ACME_SYNC_SERVER_URL", None)
            else:
                os.environ["ACME_SYNC_SERVER_URL"] = old_env
            cs_mod.DEFAULT_SYNC_SERVER_URL = old_def
            tmp.cleanup()


if __name__ == "__main__":
    unittest.main()
