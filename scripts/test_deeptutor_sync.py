#!/usr/bin/env python3
"""Unit tests for scripts/deeptutor_sync.py RAG Manager pointer sync & discovery."""

from __future__ import annotations

import json
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

import httpx

SCRIPTS_DIR = Path(__file__).resolve().parent
if str(SCRIPTS_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPTS_DIR))

import deeptutor_sync as sync  # noqa: E402


class DeepTutorSyncTests(unittest.TestCase):
    def test_discovery_from_registry_secrets_and_vaults(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            vault_dir = root / "Nihon"
            vault_dir.mkdir()

            reg_path = root / "ecosystem-registry.json"
            reg_path.write_text(
                json.dumps(
                    {
                        "apps": {
                            "obsidian": {"vaultPath": str(vault_dir)},
                            "ragManager": {"url": "http://127.0.0.1:27999/"},
                        }
                    }
                ),
                encoding="utf-8",
            )
            secrets_path = root / "ecosystem-secrets.json"
            secrets_path.write_text(
                json.dumps(
                    {
                        "tokens": {
                            "obsidianAgentManager": "obs-secret-123",
                            "ragManager": "rag-secret-456",
                        }
                    }
                ),
                encoding="utf-8",
            )

            home_dir = root / "home"
            vaults_dir = home_dir / ".obsidian-agent-manager"
            vaults_dir.mkdir(parents=True)
            (vaults_dir / "vaults.json").write_text(
                json.dumps({str(vault_dir): {"url": "http://127.0.0.1:27129/"}}),
                encoding="utf-8",
            )

            env = {
                "LOCAL_ECOSYSTEM_REGISTRY": str(reg_path),
                "LOCAL_ECOSYSTEM_SECRETS": str(secrets_path),
                "OBSIDIAN_AGENT_MANAGER_TOKEN": "",
                "OBSIDIAN_BRIDGE_TOKEN": "",
                "RAG_MANAGER_TOKEN": "",
            }
            with mock.patch.dict("os.environ", env, clear=False), mock.patch.object(Path, "home", return_value=home_dir):
                self.assertEqual(sync.discover_obsidian_vault_path(), vault_dir)
                self.assertEqual(sync.discover_default_manager_url(), "http://127.0.0.1:27129")
                self.assertEqual(sync.discover_manager_token(), "obs-secret-123")
                self.assertEqual(sync.discover_rag_manager(), ("http://127.0.0.1:27999", "rag-secret-456"))

    def test_extract_xref_id_and_push_pointer_events(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            note = root / "KVL.md"
            note.write_text(
                '---\ntitle: "KVL"\nxref_id: "xref_ee_kvl_01"\nsource_app: obsidian\n---\n\n# KVL\nBody\n',
                encoding="utf-8",
            )
            pdf = root / "Circuits.pdf"
            pdf.write_bytes(b"%PDF-1.4")

            self.assertEqual(sync.extract_xref_id(note), "xref_ee_kvl_01")
            self.assertIsNone(sync.extract_xref_id(pdf))

            captured: list[tuple[str, dict[str, str], dict[str, object]]] = []

            def handler(request: httpx.Request) -> httpx.Response:
                captured.append(
                    (
                        str(request.url),
                        dict(request.headers),
                        json.loads(request.content.decode("utf-8")),
                    )
                )
                return httpx.Response(200, json={"ok": True, "status": "indexed"})

            with httpx.Client(transport=httpx.MockTransport(handler)) as client:
                res = sync.push_pointer_events(
                    "http://127.0.0.1:27130",
                    "rag-tok-789",
                    [note, pdf],
                    event_type="updated",
                    client=client,
                )

            self.assertTrue(res["ok"])
            self.assertFalse(res["offline"])
            self.assertEqual(res["pushed"], 2)
            self.assertEqual(len(captured), 2)

            url0, headers0, body0 = captured[0]
            self.assertEqual(url0, "http://127.0.0.1:27130/v1/ingest/event")
            self.assertEqual(headers0.get("authorization"), "Bearer rag-tok-789")
            self.assertNotIn("origin", headers0)
            self.assertEqual(body0["source_app"], "obsidian")
            self.assertEqual(body0["file_path"], str(note.resolve()))
            self.assertEqual(body0["xref_id"], "xref_ee_kvl_01")
            self.assertEqual(body0["event_type"], "updated")

            _, _, body1 = captured[1]
            self.assertEqual(body1["file_path"], str(pdf.resolve()))
            self.assertNotIn("xref_id", body1)

    def test_push_pointer_events_offline_graceful_fallback(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            note = Path(tmp) / "Offline.md"
            note.write_text("# Offline\n", encoding="utf-8")

            def fail_connect(request: httpx.Request) -> httpx.Response:
                raise httpx.ConnectError("Connection refused", request=request)

            with httpx.Client(transport=httpx.MockTransport(fail_connect)) as client:
                res = sync.push_pointer_events(
                    "http://127.0.0.1:27130",
                    "tok",
                    [note],
                    client=client,
                )

            self.assertFalse(res["ok"])
            self.assertTrue(res["offline"])
            self.assertEqual(res["pushed"], 0)
            self.assertEqual(res["failed"], 1)
            self.assertEqual(res["results"][0]["status"], "offline")


if __name__ == "__main__":
    unittest.main()
