"""Postura de seguridad para despliegue cloud / production."""
import os
import unittest
from unittest import mock

import cloud_security


class CloudSecurityUnitTest(unittest.TestCase):
    def test_runtime_env_default_development(self):
        with mock.patch.dict(os.environ, {}, clear=True):
            self.assertEqual(cloud_security.runtime_env(), cloud_security.DEVELOPMENT)

    def test_production_requires_secret_and_https(self):
        with mock.patch.dict(
            os.environ,
            {"POS_ENV": "production", "POS_SECRET": "corta", "DATABASE_URL": "host=x"},
            clear=True,
        ):
            problems = cloud_security.validate_runtime_config()
        self.assertTrue(any("POS_SECRET" in p for p in problems))
        self.assertTrue(any("POS_HTTPS" in p for p in problems))

    def test_production_ok_with_strong_secret(self):
        secret = "a" * 32
        with mock.patch.dict(
            os.environ,
            {
                "POS_ENV": "production",
                "POS_SECRET": secret,
                "POS_HTTPS": "1",
                "DATABASE_URL": "host=localhost dbname=x user=u password=p",
            },
            clear=True,
        ):
            self.assertEqual(cloud_security.validate_runtime_config(), [])

    def test_harden_database_url_adds_sslmode(self):
        with mock.patch.dict(os.environ, {"POS_ENV": "production", "POS_DB_SSL": "require"}, clear=False):
            hardened = cloud_security.harden_database_url(
                'host=localhost port=5432 dbname=pos user=u password=p'
            )
        self.assertIn("sslmode=require", hardened)

    def test_harden_respects_disable(self):
        with mock.patch.dict(os.environ, {"POS_ENV": "production", "POS_DB_SSL": "disable"}, clear=False):
            dsn = "host=localhost dbname=pos user=u password=p"
            self.assertEqual(cloud_security.harden_database_url(dsn), dsn)

    def test_require_env_secrets_blocks_dotenv(self):
        secret = "b" * 32
        with mock.patch.dict(
            os.environ,
            {
                "POS_ENV": "production",
                "POS_SECRET": secret,
                "POS_HTTPS": "1",
                "DATABASE_URL": "host=x",
                "POS_REQUIRE_ENV_SECRETS": "1",
                "POS_ENV_FILE_LOADED": "1",
            },
            clear=True,
        ):
            problems = cloud_security.validate_runtime_config()
        self.assertTrue(any("POS_REQUIRE_ENV_SECRETS" in p for p in problems))


if __name__ == "__main__":
    unittest.main()
