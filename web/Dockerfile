# Stage 1: Build React + Vite Web Frontend
FROM node:22-slim AS frontend-builder
WORKDIR /build
COPY frontend/package.json frontend/package-lock.json* ./
RUN npm ci || npm install
COPY frontend/ ./
RUN npm run build

# Stage 2: Python 3.12 FastAPI Backend + Static SPA
FROM python:3.12-slim AS runtime

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1

WORKDIR /app

RUN apt-get update && apt-get install -y --no-install-recommends \
    ca-certificates \
    curl \
    libmupdf-dev \
    && rm -rf /var/lib/apt/lists/*

RUN pip install --no-cache-dir uv

COPY backend/pyproject.toml ./
COPY backend/uv.lock* ./
RUN uv sync --no-dev --no-install-project || uv pip install --system .

COPY backend/app ./app
COPY --from=frontend-builder /build/dist ./static_frontend

RUN mkdir -p /app/data/pdfs

ENV PATH="/app/.venv/bin:$PATH" \
    WEB_STATIC_DIR=/app/static_frontend \
    PORT=8000

EXPOSE 8000

CMD ["sh", "-c", "uvicorn app.main:app --host 0.0.0.0 --port ${PORT:-8000}"]
