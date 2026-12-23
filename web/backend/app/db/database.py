from __future__ import annotations

import sqlite3
from contextlib import contextmanager
from pathlib import Path
from typing import Any, Iterator, Literal, Protocol, Sequence


def translate_qmark_to_percent(sql: str) -> str:
    """Translate SQLite '?' placeholders to psycopg '%s' outside single-quoted literals."""
    out: list[str] = []
    in_single = False
    i = 0
    n = len(sql)
    while i < n:
        ch = sql[i]
        if ch == "'":
            in_single = not in_single
            out.append(ch)
            # Handle escaped '' inside string literals cleanly: toggling twice preserves state
        elif ch == "%" and not in_single:
            out.append("%%")
        elif ch == "?" and not in_single:
            out.append("%s")
        else:
            out.append(ch)
        i += 1
    return "".join(out)


class CursorResult(Protocol):
    def fetchone(self) -> Any: ...
    def fetchall(self) -> list[Any]: ...


class DBConnection(Protocol):
    dialect: Literal["postgres", "sqlite"]

    def execute(self, sql: str, params: Sequence[Any] = ()) -> CursorResult: ...


class DatabaseAdapter(Protocol):
    dialect: Literal["postgres", "sqlite"]

    @contextmanager
    def connect(self) -> Iterator[DBConnection]: ...

    def initialize(self) -> None: ...

    def health_check(self) -> bool: ...

    def close(self) -> None: ...


class _SQLiteConnWrapper:
    dialect: Literal["sqlite"] = "sqlite"

    def __init__(self, conn: sqlite3.Connection) -> None:
        self._conn = conn

    def execute(self, sql: str, params: Sequence[Any] = ()) -> sqlite3.Cursor:
        return self._conn.execute(sql, tuple(params))


class SQLiteDatabase:
    """Local dev & pytest SQLite database adapter matching the multi-tenant web schema."""

    dialect: Literal["sqlite"] = "sqlite"

    def __init__(self, db_path: Path) -> None:
        self.db_path = db_path
        self._schema_path = Path(__file__).resolve().parent / "schema_sqlite.sql"

    @contextmanager
    def connect(self) -> Iterator[_SQLiteConnWrapper]:
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        conn = sqlite3.connect(str(self.db_path), timeout=10.0, check_same_thread=False)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA foreign_keys = ON;")
        conn.execute("PRAGMA journal_mode = WAL;")
        conn.execute("PRAGMA busy_timeout = 5000;")
        try:
            yield _SQLiteConnWrapper(conn)
            conn.commit()
        except Exception:
            conn.rollback()
            raise
        finally:
            conn.close()

    def initialize(self) -> None:
        ddl = self._schema_path.read_text(encoding="utf-8")
        with self.connect() as wrapper:
            wrapper._conn.executescript(ddl)

    def health_check(self) -> bool:
        try:
            with self.connect() as conn:
                row = conn.execute(
                    "SELECT count(*) AS cnt FROM sqlite_master WHERE type='table' AND name='papers'"
                ).fetchone()
                return bool(row and row["cnt"] == 1)
        except Exception:
            return False

    def close(self) -> None:
        return None


class _PostgresConnWrapper:
    dialect: Literal["postgres"] = "postgres"

    def __init__(self, conn: Any) -> None:
        self._conn = conn

    def execute(self, sql: str, params: Sequence[Any] = ()) -> Any:
        pg_sql = translate_qmark_to_percent(sql)
        return self._conn.execute(pg_sql, tuple(params))


class PostgresDatabase:
    """Supabase PostgreSQL + pgvector database adapter using psycopg_pool."""

    dialect: Literal["postgres"] = "postgres"

    def __init__(self, database_url: str) -> None:
        self.database_url = database_url
        self._schema_path = Path(__file__).resolve().parent / "schema_postgres.sql"
        self._pool: Any = None

    def _get_pool(self) -> Any:
        if self._pool is None:
            from psycopg.rows import dict_row
            from psycopg_pool import ConnectionPool

            # Supabase transaction pooler (pgbouncer port 6543) requires prepare_threshold=None
            self._pool = ConnectionPool(
                conninfo=self.database_url,
                min_size=1,
                max_size=5,
                kwargs={"row_factory": dict_row, "prepare_threshold": None},
                open=True,
            )
        return self._pool

    @contextmanager
    def connect(self) -> Iterator[_PostgresConnWrapper]:
        pool = self._get_pool()
        with pool.connection() as conn:
            try:
                yield _PostgresConnWrapper(conn)
                conn.commit()
            except Exception:
                conn.rollback()
                raise

    def initialize(self) -> None:
        ddl = self._schema_path.read_text(encoding="utf-8")
        with self.connect() as wrapper:
            # Execute statement-by-statement cleanly or full DDL
            wrapper._conn.execute(ddl)

    def health_check(self) -> bool:
        try:
            with self.connect() as conn:
                row = conn.execute(
                    "SELECT COUNT(*) AS cnt FROM information_schema.tables WHERE table_name = 'papers'"
                ).fetchone()
                return bool(row and int(row["cnt"]) >= 1)
        except Exception:
            return False

    def close(self) -> None:
        if self._pool is not None:
            try:
                self._pool.close()
            finally:
                self._pool = None
