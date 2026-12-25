import asyncio
import os
import sys
import types
import unittest
from unittest.mock import patch

# Scanner tests do not call Supabase; provide an import stub for offline CI.
if "supabase" not in sys.modules:
    supabase_stub = types.ModuleType("supabase")
    class Client:  # pragma: no cover - type-only import stub
        pass
    supabase_stub.Client = Client
    supabase_stub.create_client = lambda *args, **kwargs: None
    sys.modules["supabase"] = supabase_stub

from app.main import build_preview
from app.providers.factory import get_scan_provider, provider_status
from app.providers.mock import MockProvider


class LiveGateTests(unittest.TestCase):
    def test_live_is_disabled_by_default(self):
        with patch.dict(os.environ, {
            "REDDIT_API_APPROVED": "false",
            "REDDIT_LIVE_PROVIDER_ENABLED": "false",
            "REDDIT_CLIENT_ID": "",
            "REDDIT_CLIENT_SECRET": "",
            "REDDIT_USER_AGENT": "",
        }, clear=False):
            status = provider_status()
            provider, mode = get_scan_provider()
            self.assertFalse(status["live_enabled"])
            self.assertEqual(mode, "synthetic_demo")
            self.assertIsInstance(provider, MockProvider)


    def test_live_stays_off_when_credentials_are_missing(self):
        with patch.dict(os.environ, {
            "REDDIT_API_APPROVED": "true",
            "REDDIT_LIVE_PROVIDER_ENABLED": "true",
            "REDDIT_CLIENT_ID": "",
            "REDDIT_CLIENT_SECRET": "",
            "REDDIT_USER_AGENT": "",
        }, clear=False):
            self.assertFalse(provider_status()["live_enabled"])
            provider, mode = get_scan_provider()
            self.assertEqual(mode, "synthetic_demo")
            self.assertIsInstance(provider, MockProvider)

    def test_both_flags_and_credentials_required(self):
        env = {
            "REDDIT_API_APPROVED": "true",
            "REDDIT_LIVE_PROVIDER_ENABLED": "true",
            "REDDIT_CLIENT_ID": "client",
            "REDDIT_CLIENT_SECRET": "secret",
            "REDDIT_USER_AGENT": "web:test:1.0 (by u/test)",
        }
        with patch.dict(os.environ, env, clear=False):
            self.assertTrue(provider_status()["live_enabled"])


class ScanLogicTests(unittest.TestCase):
    def test_duplicate_authors_are_counted_once(self):
        report = asyncio.run(build_preview("example", 10, MockProvider(), "synthetic_demo"))
        self.assertEqual(report["post_count"], 10)
        self.assertEqual(report["statistics"]["unique_authors"], len(report["authors"]))
        self.assertGreater(report["statistics"]["duplicate_author_records_removed"], 0)
        self.assertEqual(len({a["username"].casefold() for a in report["authors"]}), len(report["authors"]))


if __name__ == "__main__":
    unittest.main()
