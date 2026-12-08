"""Postura de seguridad para despliegue en servidor / cloud.

Local (Windows en LAN) sigue siendo el default: POS_ENV=development.
Cloud debe arrancar con POS_ENV=production y secretos inyectados por el entorno.
"""

from __future__ import annotations

import os
import re
from urllib.parse import parse_qsl, urlencode, urlparse, urlunparse


PRODUCTION = "production"
DEVELOPMENT = "development"
MIN_SECRET_LEN = 32


def runtime_env():
    value = (os.environ.get("POS_ENV") or DEVELOPMENT).strip().casefold()
    if value in ("prod", "production"):
        return PRODUCTION
    return DEVELOPMENT


def is_production():
    return runtime_env() == PRODUCTION


def _truthy(name):
    return (os.environ.get(name) or "").strip() in ("1", "true", "True", "yes", "YES")


def validate_runtime_config():
    """Valida requisitos mínimos. En production falla el arranque si faltan controles."""
    problems = []
    secret = (os.environ.get("POS_SECRET") or "").strip()
    if is_production():
        if not secret or len(secret) < MIN_SECRET_LEN:
            problems.append(
                f"POS_SECRET debe tener al menos {MIN_SECRET_LEN} caracteres en POS_ENV=production."
            )
        if not _truthy("POS_HTTPS"):
            problems.append("POS_HTTPS=1 es obligatorio en POS_ENV=production (HTTPS detrás del proxy).")
        if not (os.environ.get("DATABASE_URL") or "").strip():
            problems.append("DATABASE_URL es obligatorio en POS_ENV=production.")
        # En cloud los secretos deben vivir en el entorno del servicio, no en un .env del árbol de la app.
        if _truthy("POS_REQUIRE_ENV_SECRETS"):
            env_file = os.environ.get("POS_ENV_FILE_LOADED")
            if env_file == "1":
                problems.append(
                    "POS_REQUIRE_ENV_SECRETS=1: no uses pos-nawa.env en el servidor; "
                    "inyectá DATABASE_URL / POS_SECRET como secretos del entorno."
                )
    elif secret and 0 < len(secret) < 12:
        problems.append("POS_SECRET es demasiado corto; usá al menos 12 caracteres.")
    return problems


def harden_database_url(dsn):
    """En production exige TLS a PostgreSQL salvo POS_DB_SSL=disable."""
    if not dsn or not is_production():
        return dsn
    mode = (os.environ.get("POS_DB_SSL") or "require").strip().casefold()
    if mode in ("disable", "off", "0", "false"):
        return dsn
    sslmode = "verify-full" if mode in ("verify-full", "verify_full") else "require"

    text = dsn.strip()
    if text.startswith("postgres://") or text.startswith("postgresql://"):
        parsed = urlparse(text)
        query = dict(parse_qsl(parsed.query, keep_blank_values=True))
        query.setdefault("sslmode", sslmode)
        return urlunparse(parsed._replace(query=urlencode(query)))

    # Formato libpq key=value (el que usa Colossus por defecto).
    if re.search(r"(?i)\bsslmode\s*=", text):
        return text
    return f"{text} sslmode={sslmode}"


def apply_flask_security(app):
    """Cookies, proxy headers y cabeceras HTTP de seguridad."""
    https = _truthy("POS_HTTPS") or is_production()
    app.config.update(
        SESSION_COOKIE_HTTPONLY=True,
        SESSION_COOKIE_SECURE=https,
        SESSION_COOKIE_SAMESITE="Lax",
        REMEMBER_COOKIE_HTTPONLY=True,
        REMEMBER_COOKIE_SECURE=https,
        PREFERRED_URL_SCHEME="https" if https else "http",
    )
    if is_production():
        # Confía en X-Forwarded-* del reverse proxy (nginx, ALB, Cloudflare, etc.).
        from werkzeug.middleware.proxy_fix import ProxyFix

        app.wsgi_app = ProxyFix(app.wsgi_app, x_for=1, x_proto=1, x_host=1, x_prefix=1)

    @app.after_request
    def security_headers(response):
        response.headers.setdefault("X-Content-Type-Options", "nosniff")
        response.headers.setdefault("X-Frame-Options", "SAMEORIGIN")
        response.headers.setdefault("Referrer-Policy", "same-origin")
        response.headers.setdefault("Permissions-Policy", "camera=(), microphone=(), geolocation=()")
        if https:
            response.headers.setdefault(
                "Strict-Transport-Security", "max-age=31536000; includeSubDomains"
            )
        # CSP básica: la UI actual usa scripts/estilos propios; sin CDNs externos.
        response.headers.setdefault(
            "Content-Security-Policy",
            "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; "
            "script-src 'self' 'unsafe-inline'; frame-ancestors 'self'; base-uri 'self'; form-action 'self'",
        )
        return response

    return app
