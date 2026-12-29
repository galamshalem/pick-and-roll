# syntax=docker/dockerfile:1

# ---- The packages, exactly as in uv.lock ----
# The same Python and Debian as below, because the packages are copied over.
FROM ghcr.io/astral-sh/uv:0.13-python3.12-trixie-slim AS builder

ENV UV_LINK_MODE=copy \
    UV_COMPILE_BYTECODE=1 \
    UV_PYTHON_DOWNLOADS=never

WORKDIR /app
COPY pyproject.toml uv.lock ./
RUN --mount=type=cache,target=/root/.cache/uv \
    uv sync --frozen --no-dev

# ---- The app ----
FROM python:3.12-slim-trixie

# TRUST_FORWARDED_FOR: only Caddy can reach this port. See "Limits on guessing" in README.md.
ENV PATH="/app/.venv/bin:$PATH" \
    PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    DATABASE_DIR=/data \
    TRUST_FORWARDED_FOR=true

# Fixed numbers, so the files in the volume keep their owner in every new version. A new volume
# takes over the owner of /data.
RUN groupadd --gid 10001 app \
    && useradd --uid 10001 --gid app --no-create-home --shell /usr/sbin/nologin app \
    && install --directory --owner=app --group=app --mode=700 /data

WORKDIR /app
COPY --from=builder /app/.venv ./.venv
# Readable for the user below, whatever the permissions of the checkout. .dockerignore decides
# which files exist here.
COPY --chmod=u=rwX,go=rX app/ ./app/
COPY --chmod=u=rwX,go=rX data/ ./data/

USER 10001:10001
EXPOSE 8200

# Without a proxy from the environment, which urllib would use.
HEALTHCHECK --interval=10s --timeout=5s --start-period=30s --start-interval=1s --retries=3 \
    CMD ["python", "-c", "import http.client as h; c = h.HTTPConnection('127.0.0.1', 8200, timeout=4); c.request('GET', '/api/health'); raise SystemExit(c.getresponse().status != 200)"]

# One process: the refresh and the bot run inside it. The exec form makes it the first process, so
# it gets the stop signal itself. Stopping takes up to 7 seconds; see "Container" in README.md.
# --no-proxy-headers: uvicorn would log the visitors' addresses. app/limits.py reads the header.
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8200", "--timeout-graceful-shutdown", "3", "--no-proxy-headers"]
