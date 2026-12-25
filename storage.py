"""提示词存储层：基于 SQLite 的增删改查。

数据库文件默认保存在 ComfyUI 的用户目录下，避免升级/覆盖节点时丢失数据。
"""

from __future__ import annotations

import json
import os
import shutil
import sqlite3
import threading
from datetime import datetime

DEFAULT_CATEGORY = "未分类"
FAVORITE_TAG = "__favorite__"
THUMBNAIL_PREFIX = "/prompt_box/thumbnail/"
DEFAULT_DATA_DIR = os.path.join(
    os.path.dirname(os.path.abspath(__file__)), "example_prompts"
)
DEFAULT_THUMBNAIL_DIR = os.path.join(DEFAULT_DATA_DIR, "thumbnails")
DEFAULT_PROMPTS_FILE = os.path.join(DEFAULT_DATA_DIR, "prompts.json")


def _load_default_prompts() -> list[dict]:
    try:
        with open(DEFAULT_PROMPTS_FILE, "r", encoding="utf-8") as handle:
            data = json.load(handle)
    except (OSError, ValueError) as exc:
        print(f"[PromptBox] 默认提示词文件加载失败（{DEFAULT_PROMPTS_FILE}）：{exc}")
        return []
    return data if isinstance(data, list) else []


DEFAULT_PROMPTS = _load_default_prompts()
SORT_ORDERS = {
    "updated_desc": "p.updated_at DESC, p.id DESC",
    "updated_asc": "p.updated_at ASC, p.id ASC",
    "created_desc": "p.created_at DESC, p.id DESC",
    "created_asc": "p.created_at ASC, p.id ASC",
    "title_asc": "p.title COLLATE NOCASE ASC, p.id ASC",
    "title_desc": "p.title COLLATE NOCASE DESC, p.id DESC",
}

_LOCK = threading.Lock()
_initialized = False
_cached_db_path = None


def get_data_dir() -> str:
    """返回节点的数据目录（优先使用 ComfyUI 用户目录）。"""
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
            existing_tables = {
                row["name"]
                for row in conn.execute(
                    "SELECT name FROM sqlite_master WHERE type = 'table'"
                ).fetchall()
            }
            is_new_db = "prompts" not in existing_tables
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS prompts (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    title TEXT NOT NULL DEFAULT '',
                    content TEXT NOT NULL DEFAULT '',
                    negative_content TEXT NOT NULL DEFAULT '',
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

            # 老数据库缺少 negative_content 列时补上
            if "negative_content" not in columns:
                conn.execute(
                    "ALTER TABLE prompts ADD COLUMN negative_content TEXT NOT NULL "
                    "DEFAULT ''"
                )
                # 之前用 prompt_type 标记为负向的条目，迁移到 negative_content
                if "prompt_type" in columns:
                    conn.execute(
                        "UPDATE prompts SET negative_content = content, content = '' "
                        "WHERE prompt_type = 'negative'"
                    )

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
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS prompt_tags (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    name TEXT NOT NULL UNIQUE COLLATE NOCASE
                )
                """
            )
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS prompt_tag_map (
                    prompt_id INTEGER NOT NULL,
                    tag_id INTEGER NOT NULL,
                    position INTEGER NOT NULL DEFAULT 0,
                    PRIMARY KEY (prompt_id, tag_id)
                )
                """
            )
            conn.execute(
                "CREATE INDEX IF NOT EXISTS idx_prompt_tag_map_tag "
                "ON prompt_tag_map(tag_id)"
            )
            # 老数据库的标签关联表缺少 position 列时补上（用于保存标签顺序）
            tag_map_columns = {
                row["name"]
                for row in conn.execute("PRAGMA table_info(prompt_tag_map)").fetchall()
            }
            if "position" not in tag_map_columns:
                conn.execute(
                    "ALTER TABLE prompt_tag_map ADD COLUMN position INTEGER "
                    "NOT NULL DEFAULT 0"
                )

            # 子项表：一条提示词（卡片）可有多个子项，各自持有子标题、正/负向内容
            # 与缩略图；标题/分类/分组/标签仍为卡片级共享
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS prompt_variants (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    prompt_id INTEGER NOT NULL,
                    position INTEGER NOT NULL DEFAULT 0,
                    subtitle TEXT NOT NULL DEFAULT '',
                    content TEXT NOT NULL DEFAULT '',
                    negative_content TEXT NOT NULL DEFAULT '',
                    thumbnail TEXT NOT NULL DEFAULT '',
                    UNIQUE(prompt_id, position)
                )
                """
            )
            # 早期版本的子项表缺少 subtitle 列时补上
            variant_columns = {
                row["name"]
                for row in conn.execute(
                    "PRAGMA table_info(prompt_variants)"
                ).fetchall()
            }
            if "subtitle" not in variant_columns:
                conn.execute(
                    "ALTER TABLE prompt_variants ADD COLUMN subtitle TEXT "
                    "NOT NULL DEFAULT ''"
                )
            # 卡片记录当前激活的子项序号（节点输出跟随它）
            if "active_index" not in columns:
                conn.execute(
                    "ALTER TABLE prompts ADD COLUMN active_index INTEGER "
                    "NOT NULL DEFAULT 0"
                )
            # 存量迁移：旧的 content/negative/thumbnail 字段变成第 1 个子项
            conn.execute(
                "INSERT INTO prompt_variants "
                "(prompt_id, position, content, negative_content, thumbnail) "
                "SELECT p.id, 0, p.content, p.negative_content, p.thumbnail "
                "FROM prompts p "
                "WHERE NOT EXISTS ("
                "  SELECT 1 FROM prompt_variants v WHERE v.prompt_id = p.id"
                ")"
            )

            # 兼容曾用 favorite 列存储收藏的版本：迁移为保留标签
            if "favorite" in columns:
                conn.execute(
                    "INSERT OR IGNORE INTO prompt_tags (name) VALUES (?)",
                    (FAVORITE_TAG,),
                )
                conn.execute(
                    "INSERT OR IGNORE INTO prompt_tag_map "
                    "(prompt_id, tag_id, position) "
                    "SELECT p.id, t.id, 0 FROM prompts p "
                    "JOIN prompt_tags t ON t.name = ? WHERE p.favorite = 1",
                    (FAVORITE_TAG,),
                )
                conn.execute("UPDATE prompts SET favorite = 0 WHERE favorite = 1")
            if is_new_db:
                _seed_default_prompts(conn)
            conn.commit()
        finally:
            conn.close()

        _initialized = True


def _now() -> str:
    return datetime.now().isoformat(timespec="seconds")


def _install_default_thumbnail(filename: str) -> str:
    """把节点内置的默认缩略图复制到用户缩略图目录，返回可访问 URL。"""
    name = os.path.basename(str(filename or "").strip())
    if not name:
        return ""
    source = os.path.join(DEFAULT_THUMBNAIL_DIR, name)
    if not os.path.isfile(source):
        return ""
    target = os.path.join(get_thumbnail_dir(), name)
    try:
        if not os.path.isfile(target):
            shutil.copyfile(source, target)
    except OSError:
        return ""
    return f"{THUMBNAIL_PREFIX}{name}" if os.path.isfile(target) else ""


def _seed_default_prompts(conn: sqlite3.Connection) -> None:
    """首次创建数据库时写入示例提示词；之后删除或编辑不会被重置。"""
    now = _now()
    for item in DEFAULT_PROMPTS:
        category = item.get("category") or DEFAULT_CATEGORY
        group_id = _ensure_group(conn, category, item.get("group_name", ""))
        thumbnail_url = _install_default_thumbnail(item.get("thumbnail", ""))
        if group_id and thumbnail_url:
            conn.execute(
                "UPDATE prompt_groups SET thumbnail = ? "
                "WHERE id = ? AND (thumbnail IS NULL OR thumbnail = '')",
                (thumbnail_url, group_id),
            )
        cursor = conn.execute(
            """
            INSERT INTO prompts
            (title, category, group_id, active_index, created_at, updated_at)
            VALUES (?, ?, ?, 0, ?, ?)
            """,
            (item["title"], category, group_id, now, now),
        )
        prompt_id = cursor.lastrowid
        for position, (
            content,
            negative_content,
            thumbnail,
            subtitle,
        ) in enumerate(item.get("variants") or []):
            conn.execute(
                "INSERT INTO prompt_variants "
                "(prompt_id, position, subtitle, content, negative_content, "
                "thumbnail) VALUES (?, ?, ?, ?, ?, ?)",
                (
                    prompt_id,
                    position,
                    subtitle or "",
                    content,
                    negative_content,
                    thumbnail or thumbnail_url,
                ),
            )
        _sync_prompt_tags(conn, prompt_id, item.get("tags"))


def _row_to_dict(row: sqlite3.Row) -> dict:
    return {key: row[key] for key in row.keys()}


def _sanitize_thumbnail(url: str) -> str:
    """本地缩略图文件不存在时返回空字符串；外部 URL 原样保留。"""
    url = (url or "").strip()
    if not url.startswith(THUMBNAIL_PREFIX):
        return url

    name = url[len(THUMBNAIL_PREFIX):]
    if not name or os.path.basename(name) != name:
        return ""

    path = os.path.join(get_thumbnail_dir(), name)
    return url if os.path.isfile(path) else ""


def _clear_missing_thumbnails(
    conn: sqlite3.Connection, table: str, items: list[dict], id_key: str = "id"
) -> None:
    """把缩略图文件已丢失的记录字段清空。id_key 指定条目里保存目标表主键的字段。"""
    local_items = [
        item
        for item in items
        if str(item.get("thumbnail") or "").startswith(THUMBNAIL_PREFIX)
        and item.get(id_key) is not None
    ]
    if not local_items:
        return

    # 按引用的文件名逐个检查，避免每次列表查询都 listdir 整个缩略图目录
    thumb_dir = get_thumbnail_dir()
    stale_ids = []
    for item in local_items:
        url = str(item.get("thumbnail") or "")
        name = url[len(THUMBNAIL_PREFIX):]
        if (
            name
            and os.path.basename(name) == name
            and os.path.isfile(os.path.join(thumb_dir, name))
        ):
            continue
        item["thumbnail"] = ""
        stale_ids.append(item[id_key])

    if not stale_ids:
        return

    placeholders = ",".join("?" for _ in stale_ids)
    conn.execute(
        f"UPDATE {table} SET thumbnail = '' WHERE id IN ({placeholders})",
        stale_ids,
    )
    conn.commit()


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


def _normalize_tags(
    tags: list[str] | None, allow_reserved: bool = False
) -> list[str]:
    """去空格、去重（忽略大小写）、限制长度与数量。"""
    result: list[str] = []
    seen: set[str] = set()
    for raw in tags or []:
        name = str(raw or "").strip()[:32]
        if not name:
            continue
        key = name.lower()
        if key == FAVORITE_TAG.lower() and not allow_reserved:
            continue
        if key in seen:
            continue
        seen.add(key)
        result.append(name)
        if len(result) >= 50:
            break
    return result


def _has_favorite_tag(conn: sqlite3.Connection, prompt_id: int) -> bool:
    row = conn.execute(
        "SELECT 1 FROM prompt_tag_map m JOIN prompt_tags t ON t.id = m.tag_id "
        "WHERE m.prompt_id = ? AND t.name = ?",
        (prompt_id, FAVORITE_TAG),
    ).fetchone()
    return bool(row)


def _add_favorite_tag(conn: sqlite3.Connection, prompt_id: int) -> None:
    conn.execute("INSERT OR IGNORE INTO prompt_tags (name) VALUES (?)", (FAVORITE_TAG,))
    row = conn.execute(
        "SELECT id FROM prompt_tags WHERE name = ?", (FAVORITE_TAG,)
    ).fetchone()
    if row:
        conn.execute(
            "INSERT OR IGNORE INTO prompt_tag_map "
            "(prompt_id, tag_id, position) VALUES (?, ?, 0)",
            (prompt_id, row["id"]),
        )


def _sync_prompt_tags(
    conn: sqlite3.Connection, prompt_id: int, tags: list[str] | None
) -> None:
    """用给定标签替换提示词的标签关联，并清理无引用的标签。"""
    favorite = _has_favorite_tag(conn, prompt_id)
    conn.execute("DELETE FROM prompt_tag_map WHERE prompt_id = ?", (prompt_id,))
    for position, name in enumerate(_normalize_tags(tags)):
        conn.execute("INSERT OR IGNORE INTO prompt_tags (name) VALUES (?)", (name,))
        row = conn.execute(
            "SELECT id FROM prompt_tags WHERE name = ?", (name,)
        ).fetchone()
        if row:
            conn.execute(
                "INSERT OR IGNORE INTO prompt_tag_map "
                "(prompt_id, tag_id, position) VALUES (?, ?, ?)",
                (prompt_id, row["id"], position),
            )
    if favorite:
        _add_favorite_tag(conn, prompt_id)
    conn.execute(
        "DELETE FROM prompt_tags WHERE id NOT IN "
        "(SELECT tag_id FROM prompt_tag_map)"
    )


def _attach_tags(conn: sqlite3.Connection, items: list[dict]) -> None:
    """为提示词列表补充 tags 字段（按名称排序）。"""
    if not items:
        return

    ids = [item["id"] for item in items]
    placeholders = ",".join("?" for _ in ids)
    rows = conn.execute(
        "SELECT m.prompt_id, t.name FROM prompt_tag_map m "
        "JOIN prompt_tags t ON t.id = m.tag_id "
        f"WHERE m.prompt_id IN ({placeholders}) "
        "ORDER BY m.position, t.name",
        ids,
    ).fetchall()

    mapping: dict[int, list[str]] = {}
    favorite_ids: set[int] = set()
    for row in rows:
        if row["name"] == FAVORITE_TAG:
            favorite_ids.add(row["prompt_id"])
            continue
        mapping.setdefault(row["prompt_id"], []).append(row["name"])

    for item in items:
        item["tags"] = mapping.get(item["id"], [])
        item["favorite"] = item["id"] in favorite_ids


def list_tags() -> list[dict]:
    """标签列表及使用计数。"""
    init_db()

    conn = _connect()
    try:
        rows = conn.execute(
            "SELECT t.id, t.name, COUNT(m.prompt_id) AS count "
            "FROM prompt_tags t LEFT JOIN prompt_tag_map m ON m.tag_id = t.id "
            "WHERE t.name != ? "
            "GROUP BY t.id, t.name ORDER BY count DESC, t.name",
            (FAVORITE_TAG,),
        ).fetchall()
        favorite_count = conn.execute(
            "SELECT COUNT(*) FROM prompt_tag_map m "
            "JOIN prompt_tags t ON t.id = m.tag_id WHERE t.name = ?",
            (FAVORITE_TAG,),
        ).fetchone()[0]
        result = [dict(row) for row in rows]
        result.insert(
            0,
            {"name": FAVORITE_TAG, "count": favorite_count, "favorite": True},
        )
        return result
    finally:
        conn.close()


def list_prompts(
    category: str | None = None,
    keyword: str | None = None,
    tags: list[str] | None = None,
    sort: str | None = None,
    group_id: int | None = None,
) -> list[dict]:
    """卡片列表：content/negative/thumbnail 取激活子项，附子项数与激活序号。"""
    init_db()

    sql = (
        "SELECT p.id, p.title, p.category, p.group_id, p.created_at, p.updated_at, "
        "p.active_index, g.name AS group_name, "
        "v.id AS active_variant_id, v.subtitle, v.content, v.negative_content, "
        "v.thumbnail, "
        "(SELECT COUNT(*) FROM prompt_variants c WHERE c.prompt_id = p.id) "
        "AS variant_count, "
        # 全部子项的子标题（\x01 分隔，按序号排序），卡片下拉选择器用
        "(SELECT GROUP_CONCAT(s.subtitle, char(1)) FROM ("
        "SELECT subtitle FROM prompt_variants WHERE prompt_id = p.id "
        "ORDER BY position) s) AS variant_subtitles "
        "FROM prompts p "
        "LEFT JOIN prompt_groups g ON g.id = p.group_id "
        "LEFT JOIN prompt_variants v "
        "ON v.prompt_id = p.id AND v.position = p.active_index "
        "WHERE 1=1"
    )
    params: list = []

    if category:
        sql += " AND p.category = ?"
        params.append(category)

    if group_id:
        sql += " AND p.group_id = ?"
        params.append(group_id)

    if keyword:
        # 命中任一子项的子标题或正/负向内容即算命中
        sql += (
            " AND (p.title LIKE ? OR EXISTS ("
            "SELECT 1 FROM prompt_variants kw WHERE kw.prompt_id = p.id "
            "AND (kw.subtitle LIKE ? OR kw.content LIKE ? "
            "OR kw.negative_content LIKE ?)))"
        )
        like = f"%{keyword}%"
        params.extend([like, like, like, like])

    names = _normalize_tags(tags, allow_reserved=True)
    if names:
        placeholders = ",".join("?" for _ in names)
        sql += (
            " AND (SELECT COUNT(DISTINCT t.id) FROM prompt_tag_map m "
            "JOIN prompt_tags t ON t.id = m.tag_id "
            f"WHERE m.prompt_id = p.id AND t.name IN ({placeholders})) = ?"
        )
        params.extend(names)
        params.append(len(names))

    order = SORT_ORDERS.get(sort or "", SORT_ORDERS["updated_desc"])
    sql += f" ORDER BY {order}"

    conn = _connect()
    try:
        rows = conn.execute(sql, params).fetchall()
        items = [_row_to_dict(row) for row in rows]
        _attach_tags(conn, items)
        # 缩略图挂在子项上，清失效引用要落到子项表（主键是子项 id）
        _clear_missing_thumbnails(
            conn, "prompt_variants", items, id_key="active_variant_id"
        )
        return items
    finally:
        conn.close()


def _compose_item(conn: sqlite3.Connection, item: dict) -> dict:
    """组装提示词详情：子项列表 + 激活子项字段铺到顶层（卡片/编辑器直接用）。"""
    variants = [
        _row_to_dict(row)
        for row in conn.execute(
            "SELECT id, position, subtitle, content, negative_content, thumbnail "
            "FROM prompt_variants WHERE prompt_id = ? ORDER BY position",
            (item["id"],),
        ).fetchall()
    ]
    _clear_missing_thumbnails(conn, "prompt_variants", variants)

    # 激活序号越界（子项被删到更少）时回落到最后一个，并顺手持久化
    count = len(variants)
    active = item.get("active_index") or 0
    if count and active >= count:
        active = count - 1
        conn.execute(
            "UPDATE prompts SET active_index = ? WHERE id = ?",
            (active, item["id"]),
        )
        conn.commit()
    item["active_index"] = active

    item["variants"] = [
        {
            "subtitle": v["subtitle"],
            "content": v["content"],
            "negative_content": v["negative_content"],
            "thumbnail": v["thumbnail"],
        }
        for v in variants
    ]
    item["variant_count"] = count
    if count:
        current = variants[active]
        item["subtitle"] = current["subtitle"]
        item["content"] = current["content"]
        item["negative_content"] = current["negative_content"]
        item["thumbnail"] = current["thumbnail"]
    else:
        item["subtitle"] = ""
        item["content"] = ""
        item["negative_content"] = ""
        item["thumbnail"] = ""
    _attach_tags(conn, [item])
    return item


def get_prompt(prompt_id: int) -> dict | None:
    init_db()

    conn = _connect()
    try:
        row = conn.execute(
            "SELECT p.id, p.title, p.category, p.group_id, p.created_at, "
            "p.updated_at, p.active_index, g.name AS group_name "
            "FROM prompts p LEFT JOIN prompt_groups g ON g.id = p.group_id "
            "WHERE p.id = ?",
            (prompt_id,),
        ).fetchone()
        if not row:
            return None

        return _compose_item(conn, _row_to_dict(row))
    finally:
        conn.close()


def create_prompt(
    title: str,
    category: str,
    group_name: str = "",
    tags: list[str] | None = None,
    variants: list[tuple[str, str, str, str]] | None = None,
    active_index: int | None = None,
) -> dict:
    """新建提示词卡片。variants 为 [(content, negative_content, thumbnail, subtitle), ...]。"""
    init_db()

    now = _now()
    category = category or DEFAULT_CATEGORY
    variants = variants or [("", "", "", "")]
    active = 0 if active_index is None else max(0, int(active_index))
    active = min(active, len(variants) - 1)
    conn = _connect()
    try:
        group_id = _ensure_group(conn, category, group_name)
        cursor = conn.execute(
            """
            INSERT INTO prompts
            (title, category, group_id, active_index, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?)
            """,
            (title, category, group_id, active, now, now),
        )
        prompt_id = cursor.lastrowid
        for position, (content, negative_content, thumbnail, subtitle) in enumerate(
            variants
        ):
            conn.execute(
                "INSERT INTO prompt_variants "
                "(prompt_id, position, subtitle, content, negative_content, "
                "thumbnail) VALUES (?, ?, ?, ?, ?, ?)",
                (
                    prompt_id,
                    position,
                    subtitle or "",
                    content,
                    negative_content,
                    thumbnail or "",
                ),
            )
        _sync_prompt_tags(conn, prompt_id, tags)
        conn.commit()
    finally:
        conn.close()

    return get_prompt(prompt_id)


def update_prompt(
    prompt_id: int,
    title: str,
    category: str,
    group_name: str = "",
    tags: list[str] | None = None,
    variants: list[tuple[str, str, str, str]] | None = None,
    active_index: int | None = None,
) -> dict | None:
    """全量更新卡片：共享字段 + 整体替换子项列表（序号按数组顺序重排）。"""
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
            SET title = ?, category = ?, group_id = ?, updated_at = ?
            WHERE id = ?
            """,
            (title, category, group_id, _now(), prompt_id),
        )
        if variants:
            conn.execute(
                "DELETE FROM prompt_variants WHERE prompt_id = ?", (prompt_id,)
            )
            for position, (
                content,
                negative_content,
                thumbnail,
                subtitle,
            ) in enumerate(variants):
                conn.execute(
                    "INSERT INTO prompt_variants "
                    "(prompt_id, position, subtitle, content, negative_content, "
                    "thumbnail) VALUES (?, ?, ?, ?, ?, ?)",
                    (
                        prompt_id,
                        position,
                        subtitle or "",
                        content,
                        negative_content,
                        thumbnail or "",
                    ),
                )
            if active_index is None:
                # 子项变少时激活序号可能越界，收敛到最后一个
                conn.execute(
                    "UPDATE prompts SET active_index = MIN(active_index, ?) "
                    "WHERE id = ?",
                    (len(variants) - 1, prompt_id),
                )
            else:
                active = max(0, min(int(active_index), len(variants) - 1))
                conn.execute(
                    "UPDATE prompts SET active_index = ? WHERE id = ?",
                    (active, prompt_id),
                )
        _sync_prompt_tags(conn, prompt_id, tags)
        conn.commit()
    finally:
        conn.close()

    return get_prompt(prompt_id)


def set_prompt_active_index(
    prompt_id: int, index: int
) -> tuple[str, dict | None]:
    """切换激活子项（节点输出跟随）。不触碰 updated_at，避免打乱列表排序。"""
    init_db()

    conn = _connect()
    try:
        exists = conn.execute(
            "SELECT id FROM prompts WHERE id = ?", (prompt_id,)
        ).fetchone()
        if not exists:
            return "missing", None
        count = conn.execute(
            "SELECT COUNT(*) FROM prompt_variants WHERE prompt_id = ?",
            (prompt_id,),
        ).fetchone()[0]
        if not 0 <= index < count:
            return "invalid", None
        conn.execute(
            "UPDATE prompts SET active_index = ? WHERE id = ?",
            (index, prompt_id),
        )
        conn.commit()
    finally:
        conn.close()

    return "ok", get_prompt(prompt_id)


def set_prompt_thumbnail(
    prompt_id: int, thumbnail: str, variant_index: int | None = None
) -> dict | None:
    """更新子项缩略图（不传 variant_index 时更新激活子项），不触碰 updated_at。"""
    init_db()

    thumbnail = (thumbnail or "").strip()[:2048]
    conn = _connect()
    try:
        if variant_index is None:
            cursor = conn.execute(
                "UPDATE prompt_variants SET thumbnail = ? "
                "WHERE prompt_id = ? AND position = "
                "(SELECT active_index FROM prompts WHERE id = ?)",
                (thumbnail, prompt_id, prompt_id),
            )
        else:
            cursor = conn.execute(
                "UPDATE prompt_variants SET thumbnail = ? "
                "WHERE prompt_id = ? AND position = ?",
                (thumbnail, prompt_id, int(variant_index)),
            )
        if not cursor.rowcount:
            return None
        conn.commit()
    finally:
        conn.close()

    return get_prompt(prompt_id)


def set_prompt_favorite(prompt_id: int, favorite: bool) -> dict | None:
    init_db()

    conn = _connect()
    try:
        exists = conn.execute(
            "SELECT id FROM prompts WHERE id = ?", (prompt_id,)
        ).fetchone()
        if not exists:
            return None

        if favorite:
            _add_favorite_tag(conn, prompt_id)
        else:
            conn.execute(
                "DELETE FROM prompt_tag_map WHERE prompt_id = ? AND tag_id IN "
                "(SELECT id FROM prompt_tags WHERE name = ?)",
                (prompt_id, FAVORITE_TAG),
            )
            conn.execute(
                "DELETE FROM prompt_tags WHERE name = ? AND id NOT IN "
                "(SELECT tag_id FROM prompt_tag_map)",
                (FAVORITE_TAG,),
            )
        conn.commit()
    finally:
        conn.close()

    return get_prompt(prompt_id)


def delete_prompt(prompt_id: int) -> bool:
    init_db()

    conn = _connect()
    try:
        cursor = conn.execute("DELETE FROM prompts WHERE id = ?", (prompt_id,))
        if cursor.rowcount > 0:
            conn.execute(
                "DELETE FROM prompt_variants WHERE prompt_id = ?", (prompt_id,)
            )
            conn.execute(
                "DELETE FROM prompt_tag_map WHERE prompt_id = ?", (prompt_id,)
            )
            conn.execute(
                "DELETE FROM prompt_tags WHERE id NOT IN "
                "(SELECT tag_id FROM prompt_tag_map)"
            )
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
        items = [dict(row) for row in rows]
        _clear_missing_thumbnails(conn, "prompt_groups", items)
        return items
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
    category: str | None = None,
) -> tuple[str, dict | None]:
    """更新分组名称、缩略图或分类，返回 (状态, 分组)，状态为 ok / missing / duplicate。

    分类变更时，组内提示词的分类会同步更新，保持一致。
    """
    init_db()

    conn = _connect()
    try:
        row = conn.execute(
            "SELECT id, category, name, thumbnail FROM prompt_groups WHERE id = ?",
            (group_id,),
        ).fetchone()
        if not row:
            return "missing", None

        old_category = row["category"]
        new_name = row["name"] if name is None else name
        new_thumbnail = row["thumbnail"] if thumbnail is None else thumbnail
        new_category = old_category if category is None else category

        try:
            conn.execute(
                "UPDATE prompt_groups SET name = ?, thumbnail = ?, category = ? WHERE id = ?",
                (new_name, new_thumbnail, new_category, group_id),
            )
            if new_category != old_category:
                conn.execute(
                    "UPDATE prompts SET category = ? WHERE group_id = ?",
                    (new_category, group_id),
                )
        except sqlite3.IntegrityError:
            return "duplicate", None

        conn.commit()
        return "ok", {
            "id": group_id,
            "category": new_category,
            "name": new_name,
            "thumbnail": new_thumbnail,
        }
    finally:
        conn.close()


def merge_group(source_id: int, target_id: int) -> tuple[str, dict | None]:
    """将 source 分组合并到 target：提示词迁移到 target，删除 source。

    返回 (状态, target 分组)，状态为 ok / missing / same。
    若 target 没有缩略图而 source 有，则沿用 source 的缩略图。
    """
    init_db()

    if source_id == target_id:
        return "same", None

    conn = _connect()
    try:
        source = conn.execute(
            "SELECT id, category, name, thumbnail FROM prompt_groups WHERE id = ?",
            (source_id,),
        ).fetchone()
        target = conn.execute(
            "SELECT id, category, name, thumbnail FROM prompt_groups WHERE id = ?",
            (target_id,),
        ).fetchone()
        if not source or not target:
            return "missing", None

        target_thumb = target["thumbnail"] or source["thumbnail"] or ""
        # 提示词随组迁移时同步分类，保持与目标组一致（与 update_group 的行为对齐），
        # 否则按「分类 + 分组」筛选时这些提示词会被过滤掉
        conn.execute(
            "UPDATE prompts SET group_id = ?, category = ? WHERE group_id = ?",
            (target_id, target["category"], source_id),
        )
        conn.execute(
            "UPDATE prompt_groups SET thumbnail = ? WHERE id = ?",
            (target_thumb, target_id),
        )
        conn.execute("DELETE FROM prompt_groups WHERE id = ?", (source_id,))
        conn.commit()
        return "ok", {
            "id": target_id,
            "category": target["category"],
            "name": target["name"],
            "thumbnail": target_thumb,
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


def _referenced_thumbnail_names(conn: sqlite3.Connection) -> set[str]:
    """收集数据库中被引用的本地缩略图文件名。"""
    names: set[str] = set()
    for table in ("prompt_variants", "prompt_groups"):
        try:
            rows = conn.execute(f"SELECT thumbnail FROM {table}").fetchall()
        except sqlite3.OperationalError:
            continue
        for row in rows:
            url = (row["thumbnail"] or "").strip()
            if url.startswith(THUMBNAIL_PREFIX):
                names.add(os.path.basename(url))
    return names


def get_stats() -> dict:
    """统计提示词、分类、分组、缩略图与数据库占用。"""
    init_db()

    conn = _connect()
    try:
        prompt_count = conn.execute("SELECT COUNT(*) FROM prompts").fetchone()[0]
        categories = [
            dict(row)
            for row in conn.execute(
                "SELECT category, COUNT(*) AS count FROM prompts "
                "GROUP BY category ORDER BY count DESC, category"
            ).fetchall()
        ]
        groups = [
            dict(row)
            for row in conn.execute(
                "SELECT g.category, g.name, COUNT(p.id) AS count "
                "FROM prompt_groups g LEFT JOIN prompts p ON p.group_id = g.id "
                "GROUP BY g.id, g.category, g.name "
                "ORDER BY count DESC, g.name"
            ).fetchall()
        ]
        referenced = _referenced_thumbnail_names(conn)
        tags = [
            dict(row)
            for row in conn.execute(
                "SELECT t.name, COUNT(m.prompt_id) AS count FROM prompt_tags t "
                "LEFT JOIN prompt_tag_map m ON m.tag_id = t.id "
                "WHERE t.name != ? "
                "GROUP BY t.id, t.name ORDER BY count DESC, t.name",
                (FAVORITE_TAG,),
            ).fetchall()
        ]
        favorite_count = conn.execute(
            "SELECT COUNT(*) FROM prompt_tag_map m "
            "JOIN prompt_tags t ON t.id = m.tag_id WHERE t.name = ?",
            (FAVORITE_TAG,),
        ).fetchone()[0]
    finally:
        conn.close()

    thumb_dir = get_thumbnail_dir()
    thumbnail_count = 0
    thumbnail_bytes = 0
    orphan_count = 0
    orphan_bytes = 0

    for name in os.listdir(thumb_dir):
        path = os.path.join(thumb_dir, name)
        if not os.path.isfile(path):
            continue
        size = os.path.getsize(path)
        thumbnail_count += 1
        thumbnail_bytes += size
        if name not in referenced:
            orphan_count += 1
            orphan_bytes += size

    db_bytes = 0
    for suffix in ("", "-wal", "-shm"):
        path = get_db_path() + suffix
        if os.path.isfile(path):
            db_bytes += os.path.getsize(path)

    return {
        "prompt_count": prompt_count,
        "favorite_count": favorite_count,
        "category_count": len(categories),
        "group_count": len(groups),
        "categories": categories,
        "groups": groups,
        "tag_count": len(tags),
        "tags": tags,
        "thumbnail_count": thumbnail_count,
        "thumbnail_bytes": thumbnail_bytes,
        "orphan_count": orphan_count,
        "orphan_bytes": orphan_bytes,
        "db_bytes": db_bytes,
    }


def cleanup_thumbnails() -> dict:
    """删除未被引用的缩略图文件，并清空指向缺失文件的数据库字段。"""
    init_db()

    conn = _connect()
    try:
        empty_groups = [
            row["id"]
            for row in conn.execute(
                "SELECT g.id FROM prompt_groups g "
                "LEFT JOIN prompts p ON p.group_id = g.id "
                "GROUP BY g.id HAVING COUNT(p.id) = 0"
            ).fetchall()
        ]
        deleted_groups = 0
        if empty_groups:
            placeholders = ",".join("?" for _ in empty_groups)
            conn.execute(
                f"DELETE FROM prompt_groups WHERE id IN ({placeholders})",
                empty_groups,
            )
            deleted_groups = len(empty_groups)

        referenced = _referenced_thumbnail_names(conn)

        cleared = 0
        for table in ("prompt_variants", "prompt_groups"):
            try:
                rows = conn.execute(
                    f"SELECT id, thumbnail FROM {table}"
                ).fetchall()
            except sqlite3.OperationalError:
                continue

            stale_ids = [
                row["id"]
                for row in rows
                if (row["thumbnail"] or "").strip()
                and not _sanitize_thumbnail(row["thumbnail"])
            ]
            if not stale_ids:
                continue

            placeholders = ",".join("?" for _ in stale_ids)
            conn.execute(
                f"UPDATE {table} SET thumbnail = '' WHERE id IN ({placeholders})",
                stale_ids,
            )
            cleared += len(stale_ids)

        conn.commit()
    finally:
        conn.close()

    removed = 0
    freed_bytes = 0
    thumb_dir = get_thumbnail_dir()
    for name in os.listdir(thumb_dir):
        path = os.path.join(thumb_dir, name)
        if not os.path.isfile(path) or name in referenced:
            continue
        try:
            size = os.path.getsize(path)
            os.remove(path)
        except OSError:
            continue
        removed += 1
        freed_bytes += size

    return {
        "removed": removed,
        "freed_bytes": freed_bytes,
        "cleared": cleared,
        "deleted_groups": deleted_groups,
    }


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
