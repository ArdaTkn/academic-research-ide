FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1

WORKDIR /app

# Install system dependencies for psycopg and PyMuPDF runtime
RUN apt-get update && apt-get install -y --no-install-recommends \
    ca-certificates \
    curl \
    libmupdf-dev \
    && rm -rf /var/lib/apt/lists/*

# Install uv for fast deterministic lock/dependency installation
RUN pip install --no-cache-dir uv

COPY pyproject.toml ./
COPY uv.lock* ./
RUN uv sync --no-dev --no-install-project || uv pip install --system .

COPY app ./app

RUN useradd --create-home --shell /bin/sh appuser \
    && mkdir -p /tmp/pdfs \
    && chown -R appuser:appuser /app /tmp/pdfs

ENV PATH="/app/.venv/bin:$PATH"

USER appuser

EXPOSE 8000

CMD ["sh", "-c", "uvicorn app.main:app --host 0.0.0.0 --port ${PORT:-8000}"]
