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
                    group_id INTEGER,
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                )
                """
            )
            conn.execute(
                "CREATE INDEX IF NOT EXISTS idx_prompts_category ON prompts(category)"
            )
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS prompt_groups (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    category TEXT NOT NULL,
                    name TEXT NOT NULL,
                    thumbnail TEXT NOT NULL DEFAULT '',
                    created_at TEXT NOT NULL,
                    UNIQUE(category, name)
                )
                """
            )

            # 老数据库缺少 group_id 列时补上
            columns = {
                row["name"]
                for row in conn.execute("PRAGMA table_info(prompts)").fetchall()
            }
            if "group_id" not in columns:
                conn.execute("ALTER TABLE prompts ADD COLUMN group_id INTEGER")

            # 老数据库的分组表缺少 thumbnail 列时补上
            group_columns = {
                row["name"]
                for row in conn.execute("PRAGMA table_info(prompt_groups)").fetchall()
            }
            if "thumbnail" not in group_columns:
                conn.execute(
                    "ALTER TABLE prompt_groups ADD COLUMN thumbnail TEXT NOT NULL DEFAULT ''"
                )

            conn.execute(
                "CREATE INDEX IF NOT EXISTS idx_prompts_group ON prompts(group_id)"
            )
            conn.commit()
        finally:
            conn.close()

        _initialized = True


def _now() -> str:
    return datetime.now().isoformat(timespec="seconds")


def _row_to_dict(row: sqlite3.Row) -> dict:
    return {key: row[key] for key in row.keys()}


def _ensure_group(conn: sqlite3.Connection, category: str, name: str) -> int | None:
    """按「分类 + 组名」查找分组，不存在则创建，返回分组 ID。"""
    name = (name or "").strip()
    if not name:
        return None

    category = category or DEFAULT_CATEGORY
    row = conn.execute(
        "SELECT id FROM prompt_groups WHERE category = ? AND name = ?",
        (category, name),
    ).fetchone()
    if row:
        return row["id"]

    cursor = conn.execute(
        "INSERT INTO prompt_groups (category, name, created_at) VALUES (?, ?, ?)",
        (category, name, _now()),
    )
    return cursor.lastrowid


def list_prompts(category: str | None = None, keyword: str | None = None) -> list[dict]:
    init_db()

    sql = (
        "SELECT p.*, g.name AS group_name "
        "FROM prompts p LEFT JOIN prompt_groups g ON g.id = p.group_id "
        "WHERE 1=1"
    )
    params: list = []

    if category:
        sql += " AND p.category = ?"
        params.append(category)

    if keyword:
        sql += " AND (p.title LIKE ? OR p.content LIKE ?)"
        like = f"%{keyword}%"
        params.extend([like, like])

    sql += " ORDER BY p.updated_at DESC, p.id DESC"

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
        row = conn.execute(
            "SELECT p.*, g.name AS group_name "
            "FROM prompts p LEFT JOIN prompt_groups g ON g.id = p.group_id "
            "WHERE p.id = ?",
            (prompt_id,),
        ).fetchone()
        return _row_to_dict(row) if row else None
    finally:
        conn.close()


def create_prompt(
    title: str,
    content: str,
    category: str,
    thumbnail: str,
    group_name: str = "",
) -> dict:
    init_db()

    now = _now()
    category = category or DEFAULT_CATEGORY
    conn = _connect()
    try:
        group_id = _ensure_group(conn, category, group_name)
        cursor = conn.execute(
            """
            INSERT INTO prompts
                (title, content, category, thumbnail, group_id, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?)
            """,
            (title, content, category, thumbnail or "", group_id, now, now),
        )
        conn.commit()
        row = conn.execute(
            "SELECT p.*, g.name AS group_name "
            "FROM prompts p LEFT JOIN prompt_groups g ON g.id = p.group_id "
            "WHERE p.id = ?",
            (cursor.lastrowid,),
        ).fetchone()
        return _row_to_dict(row)
    finally:
        conn.close()


def update_prompt(
    prompt_id: int,
    title: str,
    content: str,
    category: str,
    thumbnail: str,
    group_name: str = "",
) -> dict | None:
    init_db()

    category = category or DEFAULT_CATEGORY
    conn = _connect()
    try:
        exists = conn.execute(
            "SELECT id FROM prompts WHERE id = ?", (prompt_id,)
        ).fetchone()
        if not exists:
            return None

        group_id = _ensure_group(conn, category, group_name)
        conn.execute(
            """
            UPDATE prompts
            SET title = ?, content = ?, category = ?, thumbnail = ?,
                group_id = ?, updated_at = ?
            WHERE id = ?
            """,
            (title, content, category, thumbnail or "", group_id, _now(), prompt_id),
        )
        conn.commit()
        row = conn.execute(
            "SELECT p.*, g.name AS group_name "
            "FROM prompts p LEFT JOIN prompt_groups g ON g.id = p.group_id "
            "WHERE p.id = ?",
            (prompt_id,),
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


def list_groups(category: str | None = None) -> list[dict]:
    init_db()

    sql = (
        "SELECT g.id, g.category, g.name, g.thumbnail, COUNT(p.id) AS count "
        "FROM prompt_groups g LEFT JOIN prompts p ON p.group_id = g.id"
    )
    params: list = []
    if category:
        sql += " WHERE g.category = ?"
        params.append(category)

    sql += " GROUP BY g.id, g.category, g.name, g.thumbnail ORDER BY g.name COLLATE NOCASE"

    conn = _connect()
    try:
        rows = conn.execute(sql, params).fetchall()
        return [dict(row) for row in rows]
    finally:
        conn.close()


def create_group(category: str, name: str, thumbnail: str = "") -> dict | None:
    """新建分组；同分类下重名时返回 None。"""
    init_db()

    category = category or DEFAULT_CATEGORY
    conn = _connect()
    try:
        try:
            cursor = conn.execute(
                "INSERT INTO prompt_groups (category, name, thumbnail, created_at) "
                "VALUES (?, ?, ?, ?)",
                (category, name, thumbnail or "", _now()),
            )
        except sqlite3.IntegrityError:
            return None
        conn.commit()
        return {
            "id": cursor.lastrowid,
            "category": category,
            "name": name,
            "thumbnail": thumbnail or "",
        }
    finally:
        conn.close()


def update_group(
    group_id: int,
    name: str | None = None,
    thumbnail: str | None = None,
) -> tuple[str, dict | None]:
    """更新分组名称或缩略图，返回 (状态, 分组)，状态为 ok / missing / duplicate。"""
    init_db()

    conn = _connect()
    try:
        row = conn.execute(
            "SELECT id, category, name, thumbnail FROM prompt_groups WHERE id = ?",
            (group_id,),
        ).fetchone()
        if not row:
            return "missing", None

        new_name = row["name"] if name is None else name
        new_thumbnail = row["thumbnail"] if thumbnail is None else thumbnail

        try:
            conn.execute(
                "UPDATE prompt_groups SET name = ?, thumbnail = ? WHERE id = ?",
                (new_name, new_thumbnail, group_id),
            )
        except sqlite3.IntegrityError:
            return "duplicate", None

        conn.commit()
        return "ok", {
            "id": group_id,
            "category": row["category"],
            "name": new_name,
            "thumbnail": new_thumbnail,
        }
    finally:
        conn.close()


def delete_group(group_id: int) -> bool:
    """删除分组，组内提示词转为未分组。"""
    init_db()

    conn = _connect()
    try:
        row = conn.execute(
            "SELECT id FROM prompt_groups WHERE id = ?", (group_id,)
        ).fetchone()
        if not row:
            return False

        conn.execute(
            "UPDATE prompts SET group_id = NULL WHERE group_id = ?", (group_id,)
        )
        conn.execute("DELETE FROM prompt_groups WHERE id = ?", (group_id,))
        conn.commit()
        return True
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
