# -*- coding: utf-8 -*-
r"""批量导入提示词到 PromptBox 数据库。

目录约定（每个提示词一个文件夹）：

    源目录/
        <卡片标题>/             每个子文件夹 = 一张卡片，标题 = 文件夹名
            <子项名>.md         每个 md = 一个子项，内容 = 正向提示词
            <子项名>.jpg        与 md 同名的图片 = 该子项的缩略图（可选）

规则：
- 文件夹/文件名开头的数字排序前缀（如 001_、01_）默认保留，--strip-prefix 去掉
- 只有一个 md 的文件夹：单个子项，子标题留空；多个 md 时子标题 = 文件名
- 图片按短边 512 压缩后存入 PromptBox 缩略图目录（与面板上传同一规则）
- 同分类下标题已存在的卡片默认跳过，--force 强制导入（允许重名）
- --dry-run 只打印导入计划，不写入任何数据
- 正式导入前自动把数据库备份到 user/PromptBox/backups/（--no-backup 关闭）

用法（在 ComfyUI\custom_nodes\PromptBox 路径下执行）：
    python import_prompts.py "E:\\Workspace\\ComfyUI\\TestData" --category 导入
    python import_prompts.py "E:\\Workspace\\ComfyUI\\TestData" --category 文生图 --group 人物
    python import_prompts.py "E:\\Workspace\\ComfyUI\\TestData" --dry-run

可在 ComfyUI 运行中执行（SQLite WAL 支持并发读写），导入后刷新页面即可看到。
"""

from __future__ import annotations

import argparse
import hashlib
import io
import os
import re
import sqlite3
import sys
from datetime import datetime

PLUGIN_DIR = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, PLUGIN_DIR)

# ComfyUI 根目录 = 插件目录上两级（custom_nodes/PromptBox -> custom_nodes -> ComfyUI）
COMFY_ROOT = os.path.abspath(os.path.join(PLUGIN_DIR, "..", ".."))
USER_DATA_DIR = os.path.join(COMFY_ROOT, "user", "PromptBox")
DB_PATH = os.path.join(USER_DATA_DIR, "prompts.db")
THUMB_DIR = os.path.join(USER_DATA_DIR, "thumbnails")
BACKUP_DIR = os.path.join(USER_DATA_DIR, "backups")

IMAGE_EXTS = {".png", ".jpg", ".jpeg", ".webp", ".gif"}
TARGET_SHORT_SIDE = 512
PREFIX_RE = re.compile(r"^\d+_")

import storage  # noqa: E402


def natural_key(name: str):
    """自然排序键：让 02 排在 10 前面。"""
    return [int(part) if part.isdigit() else part for part in re.split(r"(\d+)", name)]


def strip_prefix(name: str, keep: bool) -> str:
    return name if keep else PREFIX_RE.sub("", name)


def read_text(path: str) -> str:
    """读取 md 文本：优先 UTF-8（含 BOM），失败回退 GBK。"""
    with open(path, "rb") as handle:
        raw = handle.read()
    for encoding in ("utf-8-sig", "gbk"):
        try:
            return raw.decode(encoding).strip()
        except UnicodeDecodeError:
            continue
    return raw.decode("utf-8", errors="replace").strip()


def compress_image(raw: bytes, ext: str) -> bytes:
    """与面板上传统一：按短边 512 压缩（仅缩小），按原格式输出。"""
    from PIL import Image, ImageOps

    with Image.open(io.BytesIO(raw)) as img:
        img = ImageOps.exif_transpose(img)
        if getattr(img, "n_frames", 1) > 1:
            img.seek(0)

        width, height = img.size
        short_side = min(width, height)
        if short_side > TARGET_SHORT_SIDE:
            ratio = TARGET_SHORT_SIDE / short_side
            size = (max(1, round(width * ratio)), max(1, round(height * ratio)))
            img = img.resize(size, Image.LANCZOS)

        output = io.BytesIO()
        if ext in {".jpg", ".jpeg"}:
            img.convert("RGB").save(output, format="JPEG", quality=88, optimize=True)
        elif ext == ".webp":
            img.save(output, format="WEBP", quality=85)
        elif ext == ".gif":
            img.convert("RGB").save(output, format="GIF", optimize=True)
        else:
            img.save(output, format="PNG", optimize=True)
        return output.getvalue()


def backup_database() -> str:
    """把数据库备份到 backups/ 目录，返回备份文件路径。

    WAL 模式下直接拷贝 prompts.db 可能丢掉 wal 文件里的新写入，
    用 SQLite 备份 API 生成一致性副本，ComfyUI 运行中也安全。
    """
    os.makedirs(BACKUP_DIR, exist_ok=True)
    dest = os.path.join(
        BACKUP_DIR, f"prompts_{datetime.now():%Y%m%d_%H%M%S}.db"
    )
    src = sqlite3.connect(DB_PATH)
    try:
        dst = sqlite3.connect(dest)
        try:
            src.backup(dst)
        finally:
            dst.close()
    finally:
        src.close()
    return dest


def import_thumbnail(src_path: str) -> str:
    """压缩并写入缩略图目录，返回 /prompt_box/thumbnail/ 形式的 URL。"""
    ext = os.path.splitext(src_path)[1].lower()
    # 文件名用源路径哈希：ASCII 安全（服务端对文件名有安全校验），且同源重复导入得到同名文件
    digest = hashlib.md5(os.path.abspath(src_path).encode("utf-8")).hexdigest()[:12]
    name = f"imp_{digest}{ext}"
    dest = os.path.join(THUMB_DIR, name)
    if not os.path.isfile(dest):
        with open(src_path, "rb") as handle:
            data = compress_image(handle.read(), ext)
        with open(dest, "wb") as handle:
            handle.write(data)
    return storage.THUMBNAIL_PREFIX + name


def collect_cards(source: str, keep_prefix: bool):
    """扫描源目录，返回 [(title, [(content, thumb_path, subtitle), ...]), ...] 与警告。"""
    cards = []
    warnings = []

    entries = sorted(os.listdir(source), key=natural_key)
    for entry in entries:
        folder = os.path.join(source, entry)
        if not os.path.isdir(folder):
            if entry.lower().endswith(".md"):
                warnings.append(f"跳过顶层文件（需放在文件夹里）：{entry}")
            continue

        md_files = sorted(
            (f for f in os.listdir(folder) if f.lower().endswith(".md")),
            key=natural_key,
        )
        if not md_files:
            warnings.append(f"跳过空文件夹（无 md 文件）：{entry}")
            continue

        variants = []
        for md in md_files:
            stem = os.path.splitext(md)[0]
            content = read_text(os.path.join(folder, md))
            if not content:
                warnings.append(f"跳过空内容文件：{entry}/{md}")
                continue
            # 同名图片作为该子项的缩略图
            thumb_path = ""
            for ext in IMAGE_EXTS:
                candidate = os.path.join(folder, stem + ext)
                if os.path.isfile(candidate):
                    thumb_path = candidate
                    break
            subtitle = (
                strip_prefix(stem, keep_prefix) if len(md_files) > 1 else ""
            )
            variants.append((content, thumb_path, subtitle))

        if variants:
            cards.append((strip_prefix(entry, keep_prefix), variants))

    return cards, warnings


def main() -> int:
    parser = argparse.ArgumentParser(description="批量导入提示词到 PromptBox 数据库")
    parser.add_argument("source", help="源目录（每个子文件夹是一张卡片）")
    parser.add_argument("--category", default="导入", help="统一分类名（默认：导入）")
    parser.add_argument("--group", default="", help="统一分组名（默认：不分组；不存在会自动创建）")
    parser.add_argument(
        "--strip-prefix",
        action="store_true",
        help="去掉名称开头的数字前缀（默认保留）",
    )
    parser.add_argument("--keep-prefix", action="store_true", help=argparse.SUPPRESS)
    parser.add_argument("--force", action="store_true", help="同分类同名卡片也导入（默认跳过）")
    parser.add_argument("--dry-run", action="store_true", help="只打印导入计划，不写入")
    parser.add_argument("--no-backup", action="store_true", help="跳过导入前的数据库备份")
    args = parser.parse_args()

    source = os.path.abspath(args.source)
    if not os.path.isdir(source):
        print(f"源目录不存在：{source}")
        return 1
    if not os.path.isfile(DB_PATH):
        print(f"找不到 PromptBox 数据库：{DB_PATH}")
        print("请确认脚本位于 custom_nodes/PromptBox 目录内，且 ComfyUI 至少运行过一次。")
        return 1

    # 脚本独立于 ComfyUI 运行，folder_paths 不可用；显式指定数据库与缩略图目录，
    # 否则 storage 会回退到插件目录造成数据分裂/缩略图被误判失效
    storage._cached_db_path = DB_PATH
    os.makedirs(THUMB_DIR, exist_ok=True)
    storage.get_thumbnail_dir = lambda: THUMB_DIR

    cards, warnings = collect_cards(source, not args.strip_prefix)
    for warning in warnings:
        print(f"  [警告] {warning}")
    if not cards:
        print("没有可导入的卡片。")
        return 0

    existing = {
        item["title"] for item in storage.list_prompts(category=args.category)
    }

    print(f"\n源目录：{source}")
    group_info = args.group or "(不分组)"
    print(f"目标分类：{args.category}    目标分组：{group_info}    卡片数：{len(cards)}\n")

    todo = [
        (title, variants)
        for title, variants in cards
        if args.force or title not in existing
    ]
    skipped = len(cards) - len(todo)

    if args.dry_run:
        for title, variants in todo:
            print(f"[计划] {title} —— {len(variants)} 个子项")
            for content, thumb_path, subtitle in variants:
                label = subtitle or "(无子标题)"
                mark = "有图" if thumb_path else "无图"
                print(f"        - {label} [{mark}] {content[:30]}")
        print(f"\n计划：导入 {len(todo)} 张卡片，跳过 {skipped} 张。")
        return 0

    if not todo:
        print(f"没有需要导入的卡片（跳过 {skipped} 张）。")
        return 0

    # 写入前先备份数据库；缩略图导入只增不改，无需备份
    if not args.no_backup:
        backup_path = backup_database()
        print(f"数据库已备份：{backup_path}\n")

    imported = 0
    thumb_count = 0
    for title, variants in todo:
        variant_rows = []
        for content, thumb_path, subtitle in variants:
            thumb_url = ""
            if thumb_path:
                try:
                    thumb_url = import_thumbnail(thumb_path)
                    thumb_count += 1
                except Exception as error:  # 单张图失败不阻塞整张卡
                    print(f"  [警告] {title} 缩略图处理失败：{error}")
            variant_rows.append((content, "", thumb_url, subtitle))

        storage.create_prompt(
            title,
            args.category,
            group_name=args.group,
            tags=[],
            variants=variant_rows,
        )
        imported += 1
        print(f"[导入] {title} —— {len(variant_rows)} 个子项")

    print(f"\n完成：导入 {imported} 张卡片，跳过 {skipped} 张，处理缩略图 {thumb_count} 张。")
    if imported:
        print("刷新 ComfyUI 页面即可在面板中看到。")
    return 0


if __name__ == "__main__":
    sys.exit(main())
