from __future__ import annotations

import hashlib
import json
import math
from typing import Protocol

import httpx

from app.core.errors import ServiceUnavailableError
from app.db.database import DatabaseAdapter
from app.pipeline.pdf_extractor import DocumentChunk


class EmbeddingProvider(Protocol):
    dim: int

    def embed_texts(self, texts: list[str]) -> list[list[float]]: ...


class LocalHashEmbedder:
    """Deterministic local feature-hashing embedder for zero-cost / fallback indexing."""

    def __init__(self, dim: int = 384) -> None:
        self.dim = dim

    def embed_texts(self, texts: list[str]) -> list[list[float]]:
        vectors: list[list[float]] = []
        for text in texts:
            vec = [0.0] * self.dim
            tokens = [tok for tok in text.lower().split() if tok]
            if not tokens:
                vec[0] = 1.0
                vectors.append(vec)
                continue
            for token in tokens:
                digest = hashlib.blake2b(token.encode("utf-8"), digest_size=8).digest()
                idx = int.from_bytes(digest[:4], "little") % self.dim
                sign = 1.0 if (digest[4] & 1) == 0 else -1.0
                vec[idx] += sign
            norm = math.sqrt(sum(v * v for v in vec)) or 1.0
            vectors.append([v / norm for v in vec])
        return vectors


class OpenAICompatibleEmbedder:
    """Calls an OpenAI-compatible /embeddings endpoint."""

    def __init__(
        self,
        *,
        base_url: str,
        model: str,
        api_key: str = "",
        dim: int = 384,
        timeout_seconds: float = 30.0,
    ) -> None:
        self.base_url = base_url.rstrip("/")
        self.model = model
        self.api_key = api_key
        self.dim = dim
        self.timeout_seconds = timeout_seconds

    def embed_texts(self, texts: list[str]) -> list[list[float]]:
        if not texts:
            return []
        headers = {"Content-Type": "application/json"}
        if self.api_key:
            headers["Authorization"] = f"Bearer {self.api_key}"
        url = f"{self.base_url}/embeddings"
        try:
            with httpx.Client(timeout=self.timeout_seconds) as client:
                response = client.post(
                    url,
                    headers=headers,
                    json={"model": self.model, "input": texts, "dimensions": self.dim},
                )
                response.raise_for_status()
                payload = response.json()
        except httpx.HTTPError as exc:
            raise ServiceUnavailableError(
                error_code="EMBEDDING_SERVICE_UNAVAILABLE",
                message="Could not reach embedding service.",
                details={"url": url, "model": self.model, "error": str(exc)},
            ) from exc

        data = payload.get("data")
        if not isinstance(data, list) or len(data) != len(texts):
            raise ServiceUnavailableError(
                error_code="EMBEDDING_INVALID_RESPONSE",
                message="Embedding service returned unexpected vector count.",
                details={"expected": len(texts), "received": len(data) if isinstance(data, list) else None},
            )

        ordered = sorted(data, key=lambda item: item.get("index", 0))
        vectors: list[list[float]] = []
        for item in ordered:
            vec = item.get("embedding")
            if not isinstance(vec, list) or len(vec) != self.dim:
                raise ServiceUnavailableError(
                    error_code="EMBEDDING_DIMENSION_MISMATCH",
                    message="Embedding vector dimension does not match schema.",
                    details={"expected_dim": self.dim, "actual_dim": len(vec) if isinstance(vec, list) else None},
                )
            vectors.append([float(x) for x in vec])
        return vectors


def _cosine_distance(a: list[float], b: list[float]) -> float:
    dot = sum(x * y for x, y in zip(a, b))
    na = math.sqrt(sum(x * x for x in a))
    nb = math.sqrt(sum(y * y for y in b))
    if na == 0.0 or nb == 0.0:
        return 1.0
    sim = max(-1.0, min(1.0, dot / (na * nb)))
    return 1.0 - sim


def _format_pgvector(vec: list[float]) -> str:
    return "[" + ",".join(f"{float(x):.6f}" for x in vec) + "]"


def _parse_pgvector_or_json(raw: object) -> list[float]:
    if isinstance(raw, list):
        return [float(x) for x in raw]
    if isinstance(raw, str):
        text = raw.strip()
        if text.startswith("[") and text.endswith("]"):
            try:
                parsed = json.loads(text)
                if isinstance(parsed, list):
                    return [float(x) for x in parsed]
            except json.JSONDecodeError:
                pass
    return []


class WebVectorStore:
    """User-scoped vector store backed by pgvector (Postgres) or JSON vectors (SQLite dev)."""

    def __init__(self, db: DatabaseAdapter, user_id: str, embedding_dim: int = 384) -> None:
        self.db = db
        self.user_id = user_id
        self.embedding_dim = embedding_dim

    def initialize(self) -> None:
        # Tables are created by DatabaseAdapter.initialize()
        return None

    def health_check(self) -> bool:
        try:
            with self.db.connect() as conn:
                if self.db.dialect == "postgres":
                    row = conn.execute(
                        "SELECT COUNT(*) AS cnt FROM information_schema.tables "
                        "WHERE table_name IN ('paper_chunks', 'style_chunks')"
                    ).fetchone()
                    return bool(row and int(row["cnt"]) == 2)
                row = conn.execute(
                    "SELECT COUNT(*) AS cnt FROM sqlite_master "
                    "WHERE type='table' AND name IN ('paper_chunks', 'style_chunks')"
                ).fetchone()
                return bool(row and int(row["cnt"]) == 2)
        except Exception:
            return False

    def upsert_paper_chunks(
        self,
        paper_id: str,
        chunks: list[DocumentChunk],
        vectors: list[list[float]],
    ) -> int:
        if len(chunks) != len(vectors):
            raise ValueError("Chunk count does not match vector count.")
        with self.db.connect() as conn:
            conn.execute(
                "DELETE FROM paper_chunks WHERE user_id = ? AND paper_id = ?",
                (self.user_id, paper_id),
            )
            if not chunks:
                return 0
            for c, vec in zip(chunks, vectors, strict=True):
                if self.db.dialect == "postgres":
                    conn.execute(
                        """
                        INSERT INTO paper_chunks
                            (chunk_id, user_id, paper_id, page_number, section_name, chunk_index, text, embedding)
                        VALUES (?, ?, ?, ?, ?, ?, ?, ?::vector)
                        """,
                        (
                            c.chunk_id,
                            self.user_id,
                            c.paper_id,
                            int(c.page_number),
                            c.section_name or "",
                            int(c.chunk_index),
                            c.text,
                            _format_pgvector(vec),
                        ),
                    )
                else:
                    conn.execute(
                        """
                        INSERT INTO paper_chunks
                            (chunk_id, user_id, paper_id, page_number, section_name, chunk_index, text, embedding_json)
                        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                        """,
                        (
                            c.chunk_id,
                            self.user_id,
                            c.paper_id,
                            int(c.page_number),
                            c.section_name or "",
                            int(c.chunk_index),
                            c.text,
                            json.dumps([float(x) for x in vec]),
                        ),
                    )
        return len(chunks)

    def delete_paper_chunks(self, paper_id: str) -> None:
        with self.db.connect() as conn:
            conn.execute(
                "DELETE FROM paper_chunks WHERE user_id = ? AND paper_id = ?",
                (self.user_id, paper_id),
            )

    def search_paper_chunks(
        self,
        query_vector: list[float],
        limit: int = 8,
        paper_id: str | None = None,
    ) -> list[dict[str, object]]:
        with self.db.connect() as conn:
            if self.db.dialect == "postgres":
                vec_lit = _format_pgvector(query_vector)
                if paper_id:
                    rows = conn.execute(
                        """
                        SELECT chunk_id, paper_id, page_number, section_name, chunk_index, text,
                               (embedding <=> ?::vector) AS distance
                        FROM paper_chunks
                        WHERE user_id = ? AND paper_id = ?
                        ORDER BY embedding <=> ?::vector
                        LIMIT ?
                        """,
                        (vec_lit, self.user_id, paper_id, vec_lit, int(limit)),
                    ).fetchall()
                else:
                    rows = conn.execute(
                        """
                        SELECT chunk_id, paper_id, page_number, section_name, chunk_index, text,
                               (embedding <=> ?::vector) AS distance
                        FROM paper_chunks
                        WHERE user_id = ?
                        ORDER BY embedding <=> ?::vector
                        LIMIT ?
                        """,
                        (vec_lit, self.user_id, vec_lit, int(limit)),
                    ).fetchall()
                return [
                    {
                        "chunk_id": r["chunk_id"],
                        "paper_id": r["paper_id"],
                        "page_number": int(r["page_number"]),
                        "section_name": r["section_name"],
                        "chunk_index": int(r["chunk_index"]),
                        "text": r["text"],
                        "_distance": float(r["distance"] or 0.0),
                    }
                    for r in rows
                ]

            if paper_id:
                rows = conn.execute(
                    """
                    SELECT chunk_id, paper_id, page_number, section_name, chunk_index, text, embedding_json
                    FROM paper_chunks
                    WHERE user_id = ? AND paper_id = ?
                    """,
                    (self.user_id, paper_id),
                ).fetchall()
            else:
                rows = conn.execute(
                    """
                    SELECT chunk_id, paper_id, page_number, section_name, chunk_index, text, embedding_json
                    FROM paper_chunks
                    WHERE user_id = ?
                    """,
                    (self.user_id,),
                ).fetchall()

        scored: list[dict[str, object]] = []
        for r in rows:
            vec = _parse_pgvector_or_json(r["embedding_json"])
            dist = _cosine_distance(query_vector, vec) if vec else 1.0
            scored.append(
                {
                    "chunk_id": r["chunk_id"],
                    "paper_id": r["paper_id"],
                    "page_number": int(r["page_number"]),
                    "section_name": r["section_name"],
                    "chunk_index": int(r["chunk_index"]),
                    "text": r["text"],
                    "_distance": dist,
                }
            )
        scored.sort(key=lambda item: float(item["_distance"]))  # type: ignore[arg-type]
        return scored[:limit]

    def compute_paper_centroids(
        self, paper_ids: set[str] | None = None
    ) -> dict[str, list[float]]:
        try:
            with self.db.connect() as conn:
                if self.db.dialect == "postgres":
                    rows = conn.execute(
                        "SELECT paper_id, embedding::text AS vec_raw FROM paper_chunks WHERE user_id = ?",
                        (self.user_id,),
                    ).fetchall()
                else:
                    rows = conn.execute(
                        "SELECT paper_id, embedding_json AS vec_raw FROM paper_chunks WHERE user_id = ?",
                        (self.user_id,),
                    ).fetchall()
        except Exception:
            return {}

        sums: dict[str, list[float]] = {}
        counts: dict[str, int] = {}
        for row in rows:
            pid = str(row["paper_id"] or "")
            if not pid or (paper_ids is not None and pid not in paper_ids):
                continue
            vec = _parse_pgvector_or_json(row["vec_raw"])
            if not vec:
                continue
            if pid not in sums:
                sums[pid] = vec
                counts[pid] = 1
            else:
                acc = sums[pid]
                for i, val in enumerate(vec):
                    if i < len(acc):
                        acc[i] += val
                counts[pid] += 1

        centroids: dict[str, list[float]] = {}
        for pid, acc in sums.items():
            cnt = max(1, counts[pid])
            avg = [v / cnt for v in acc]
            norm = math.sqrt(sum(v * v for v in avg)) or 1.0
            centroids[pid] = [v / norm for v in avg]
        return centroids

    def upsert_style_chunks(
        self,
        style_profile_id: str,
        chunks: list[dict[str, str]],
        vectors: list[list[float]],
    ) -> int:
        if len(chunks) != len(vectors):
            raise ValueError("Style chunk count does not match vector count.")
        with self.db.connect() as conn:
            conn.execute(
                "DELETE FROM style_chunks WHERE user_id = ? AND style_profile_id = ?",
                (self.user_id, style_profile_id),
            )
            if not chunks:
                return 0
            for c, vec in zip(chunks, vectors, strict=True):
                if self.db.dialect == "postgres":
                    conn.execute(
                        """
                        INSERT INTO style_chunks
                            (chunk_id, user_id, style_profile_id, source_file, text, embedding)
                        VALUES (?, ?, ?, ?, ?, ?::vector)
                        """,
                        (
                            c["chunk_id"],
                            self.user_id,
                            style_profile_id,
                            c["source_file"],
                            c["text"],
                            _format_pgvector(vec),
                        ),
                    )
                else:
                    conn.execute(
                        """
                        INSERT INTO style_chunks
                            (chunk_id, user_id, style_profile_id, source_file, text, embedding_json)
                        VALUES (?, ?, ?, ?, ?, ?)
                        """,
                        (
                            c["chunk_id"],
                            self.user_id,
                            style_profile_id,
                            c["source_file"],
                            c["text"],
                            json.dumps([float(x) for x in vec]),
                        ),
                    )
        return len(chunks)

    def delete_style_chunks(self, style_profile_id: str) -> None:
        with self.db.connect() as conn:
            conn.execute(
                "DELETE FROM style_chunks WHERE user_id = ? AND style_profile_id = ?",
                (self.user_id, style_profile_id),
            )

    def search_style_chunks(
        self,
        query_vector: list[float],
        style_profile_id: str | None = None,
        limit: int = 5,
    ) -> list[dict[str, object]]:
        with self.db.connect() as conn:
            if self.db.dialect == "postgres":
                vec_lit = _format_pgvector(query_vector)
                if style_profile_id:
                    rows = conn.execute(
                        """
                        SELECT chunk_id, style_profile_id, source_file, text,
                               (embedding <=> ?::vector) AS distance
                        FROM style_chunks
                        WHERE user_id = ? AND style_profile_id = ?
                        ORDER BY embedding <=> ?::vector
                        LIMIT ?
                        """,
                        (vec_lit, self.user_id, style_profile_id, vec_lit, int(limit)),
                    ).fetchall()
                else:
                    rows = conn.execute(
                        """
                        SELECT chunk_id, style_profile_id, source_file, text,
                               (embedding <=> ?::vector) AS distance
                        FROM style_chunks
                        WHERE user_id = ?
                        ORDER BY embedding <=> ?::vector
                        LIMIT ?
                        """,
                        (vec_lit, self.user_id, vec_lit, int(limit)),
                    ).fetchall()
                return [
                    {
                        "chunk_id": r["chunk_id"],
                        "style_profile_id": r["style_profile_id"],
                        "source_file": r["source_file"],
                        "text": r["text"],
                        "_distance": float(r["distance"] or 0.0),
                    }
                    for r in rows
                ]

            if style_profile_id:
                rows = conn.execute(
                    """
                    SELECT chunk_id, style_profile_id, source_file, text, embedding_json
                    FROM style_chunks
                    WHERE user_id = ? AND style_profile_id = ?
                    """,
                    (self.user_id, style_profile_id),
                ).fetchall()
            else:
                rows = conn.execute(
                    """
                    SELECT chunk_id, style_profile_id, source_file, text, embedding_json
                    FROM style_chunks
                    WHERE user_id = ?
                    """,
                    (self.user_id,),
                ).fetchall()

        scored: list[dict[str, object]] = []
        for r in rows:
            vec = _parse_pgvector_or_json(r["embedding_json"])
            dist = _cosine_distance(query_vector, vec) if vec else 1.0
            scored.append(
                {
                    "chunk_id": r["chunk_id"],
                    "style_profile_id": r["style_profile_id"],
                    "source_file": r["source_file"],
                    "text": r["text"],
                    "_distance": dist,
                }
            )
        scored.sort(key=lambda item: float(item["_distance"]))  # type: ignore[arg-type]
        return scored[:limit]
