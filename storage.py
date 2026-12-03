"""提示词存储层：基于 SQLite 的增删改查。

数据库文件默认保存在 ComfyUI 的用户目录下，避免升级/覆盖插件时丢失数据。
"""

from __future__ import annotations

import os
import sqlite3
import threading
from datetime import datetime

DEFAULT_CATEGORY = "未分类"

_LOCK = threading.Lock()
_initialized = False
_cached_db_path = None


def get_data_dir() -> str:
    """返回插件的数据目录（优先使用 ComfyUI 用户目录）。"""
    try:
        import folder_paths

        base = folder_paths.get_user_directory()
    except Exception:
        base = os.path.dirname(os.path.abspath(__file__))

    path = os.path.join(base, "PromptBox")
    os.makedirs(path, exist_ok=True)
    return path


def get_thumbnail_dir() -> str:
    path = os.path.join(get_data_dir(), "thumbnails")
    os.makedirs(path, exist_ok=True)
    return path


def get_db_path() -> str:
    global _cached_db_path
    if _cached_db_path is None:
        _cached_db_path = os.path.join(get_data_dir(), "prompts.db")
    return _cached_db_path


def _connect() -> sqlite3.Connection:
    conn = sqlite3.connect(get_db_path(), timeout=15)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode=WAL")
    conn.execute("PRAGMA synchronous=NORMAL")
    return conn


def init_db() -> None:
    global _initialized
    with _LOCK:
        if _initialized:
            return

        conn = _connect()
        try:
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS prompts (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    title TEXT NOT NULL DEFAULT '',
                    content TEXT NOT NULL DEFAULT '',
                    category TEXT NOT NULL DEFAULT '未分类',
                    thumbnail TEXT NOT NULL DEFAULT '',
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                )
                """
            )
            conn.execute(
                "CREATE INDEX IF NOT EXISTS idx_prompts_category ON prompts(category)"
            )
            conn.commit()
        finally:
            conn.close()

        _initialized = True


def _now() -> str:
    return datetime.now().isoformat(timespec="seconds")


def _row_to_dict(row: sqlite3.Row) -> dict:
    return {key: row[key] for key in row.keys()}


def list_prompts(category: str | None = None, keyword: str | None = None) -> list[dict]:
    init_db()

    sql = "SELECT * FROM prompts WHERE 1=1"
    params: list = []

    if category:
        sql += " AND category = ?"
        params.append(category)

    if keyword:
        sql += " AND (title LIKE ? OR content LIKE ?)"
        like = f"%{keyword}%"
        params.extend([like, like])

    sql += " ORDER BY updated_at DESC, id DESC"

    conn = _connect()
    try:
        rows = conn.execute(sql, params).fetchall()
        return [_row_to_dict(row) for row in rows]
    finally:
        conn.close()


def get_prompt(prompt_id: int) -> dict | None:
    init_db()

    conn = _connect()
    try:
        row = conn.execute("SELECT * FROM prompts WHERE id = ?", (prompt_id,)).fetchone()
        return _row_to_dict(row) if row else None
    finally:
        conn.close()


def create_prompt(title: str, content: str, category: str, thumbnail: str) -> dict:
    init_db()

    now = _now()
    conn = _connect()
    try:
        cursor = conn.execute(
            """
            INSERT INTO prompts (title, content, category, thumbnail, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?)
            """,
            (title, content, category or DEFAULT_CATEGORY, thumbnail or "", now, now),
        )
        conn.commit()
        row = conn.execute(
            "SELECT * FROM prompts WHERE id = ?", (cursor.lastrowid,)
        ).fetchone()
        return _row_to_dict(row)
    finally:
        conn.close()


def update_prompt(
    prompt_id: int, title: str, content: str, category: str, thumbnail: str
) -> dict | None:
    init_db()

    conn = _connect()
    try:
        exists = conn.execute(
            "SELECT id FROM prompts WHERE id = ?", (prompt_id,)
        ).fetchone()
        if not exists:
            return None

        conn.execute(
            """
            UPDATE prompts
            SET title = ?, content = ?, category = ?, thumbnail = ?, updated_at = ?
            WHERE id = ?
            """,
            (
                title,
                content,
                category or DEFAULT_CATEGORY,
                thumbnail or "",
                _now(),
                prompt_id,
            ),
        )
        conn.commit()
        row = conn.execute(
            "SELECT * FROM prompts WHERE id = ?", (prompt_id,)
        ).fetchone()
        return _row_to_dict(row)
    finally:
        conn.close()


def delete_prompt(prompt_id: int) -> bool:
    init_db()

    conn = _connect()
    try:
        cursor = conn.execute("DELETE FROM prompts WHERE id = ?", (prompt_id,))
        conn.commit()
        return cursor.rowcount > 0
    finally:
        conn.close()


def list_categories() -> list[dict]:
    init_db()

    conn = _connect()
    try:
        rows = conn.execute(
            """
            SELECT category, COUNT(*) AS count
            FROM prompts
            GROUP BY category
            ORDER BY category
            """
        ).fetchall()
        return [{"category": row["category"], "count": row["count"]} for row in rows]
    finally:
        conn.close()
