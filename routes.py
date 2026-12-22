"""HTTP 接口：供节点内嵌面板调用的提示词管理 API。"""

from __future__ import annotations

import asyncio
import io
import os
import re
import uuid

from aiohttp import web
from PIL import Image, ImageOps
from server import PromptServer

from . import storage
from .prompt_extract import extract_prompt

MAX_UPLOAD_BYTES = 10 * 1024 * 1024
MAX_VARIANTS = 20
TARGET_SHORT_SIDE = 512
ALLOWED_THUMB_EXTS = {".png", ".jpg", ".jpeg", ".webp", ".gif"}
_SAFE_NAME = re.compile(r"^[A-Za-z0-9._-]+$")

routes = PromptServer.instance.routes


def _compress_image(raw: bytes, ext: str) -> bytes:
    """按短边 512 压缩图片（仅缩小，不放大），并按原格式输出。"""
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
            img.convert("RGB").save(
                output, format="JPEG", quality=88, optimize=True
            )
        elif ext == ".webp":
            img.save(output, format="WEBP", quality=85)
        elif ext == ".gif":
            img.convert("RGB").save(output, format="GIF", optimize=True)
        else:
            img.save(output, format="PNG", optimize=True)

        return output.getvalue()


def _error(message: str, status: int = 400) -> web.Response:
    return web.json_response({"error": message}, status=status)


def _write_bytes(path: str, data: bytes) -> None:
    with open(path, "wb") as handle:
        handle.write(data)


def _parse_prompt_payload(
    data: dict,
) -> (
    tuple[str, str, str, list[str], list[tuple[str, str, str, str]], int | None]
    | None
):
    """解析卡片 payload：标题/分类/分组/标签共享，子项携带子标题/正/负向/缩略图。"""
    variants: list[tuple[str, str, str, str]] = []
    raw_variants = data.get("variants")
    if isinstance(raw_variants, list):
        for raw in raw_variants:
            if not isinstance(raw, dict):
                continue
            variants.append(
                (
                    str(raw.get("content") or "").strip(),
                    str(raw.get("negative_content") or "").strip(),
                    str(raw.get("thumbnail") or "").strip()[:2048],
                    str(raw.get("subtitle") or "").strip()[:128],
                )
            )
            if len(variants) >= MAX_VARIANTS:
                break
    else:
        # 兼容旧调用方（无 variants 字段）：单条正/负向视为唯一子项
        legacy_content = str(data.get("content") or "").strip()
        if legacy_content:
            variants.append(
                (
                    legacy_content,
                    str(data.get("negative_content") or "").strip(),
                    str(data.get("thumbnail") or "").strip()[:2048],
                    "",
                )
            )

    if not variants or any(not content for content, _, _, _ in variants):
        return None

    title = str(data.get("title") or "").strip()
    if not title:
        title = variants[0][0][:24]

    category = str(data.get("category") or "").strip() or storage.DEFAULT_CATEGORY
    group_name = str(data.get("group_name") or "").strip()[:64]

    raw_tags = data.get("tags") or []
    if not isinstance(raw_tags, (list, tuple)):
        raw_tags = []
    tags = [str(tag or "").strip()[:32] for tag in raw_tags]
    tags = [tag for tag in tags if tag]

    active_index = None
    raw_active = data.get("active_index")
    if raw_active is not None:
        try:
            active_index = max(0, int(raw_active))
        except (TypeError, ValueError):
            active_index = None

    return title, category, group_name, tags, variants, active_index


@routes.get("/prompt_box/prompts")
async def list_prompts(request: web.Request) -> web.Response:
    category = request.query.get("category") or None
    keyword = request.query.get("keyword") or None
    raw_tags = request.query.get("tags") or ""
    tags = [tag.strip() for tag in raw_tags.split(",") if tag.strip()]
    sort = request.query.get("sort") or None
    raw_group_id = request.query.get("group_id") or ""
    try:
        group_id = int(raw_group_id) or None
    except (TypeError, ValueError):
        group_id = None

    items = storage.list_prompts(
        category=category, keyword=keyword, tags=tags, sort=sort, group_id=group_id
    )
    return web.json_response({"prompts": items})


@routes.get("/prompt_box/tags")
async def list_tags(request: web.Request) -> web.Response:
    return web.json_response({"tags": storage.list_tags()})


@routes.get("/prompt_box/prompts/{prompt_id}")
async def get_prompt_detail(request: web.Request) -> web.Response:
    try:
        prompt_id = int(request.match_info["prompt_id"])
    except (KeyError, ValueError):
        return _error("无效的提示词 ID")

    item = storage.get_prompt(prompt_id)
    if item is None:
        return _error("提示词不存在", status=404)

    return web.json_response({"prompt": item})


@routes.put("/prompt_box/prompts/{prompt_id}/active")
async def set_prompt_active(request: web.Request) -> web.Response:
    try:
        prompt_id = int(request.match_info["prompt_id"])
    except (KeyError, ValueError):
        return _error("无效的提示词 ID")

    try:
        data = await request.json()
    except Exception:
        return _error("请求体必须是 JSON")

    try:
        index = int(data.get("index"))
    except (TypeError, ValueError):
        return _error("无效的子项序号")

    status, item = storage.set_prompt_active_index(prompt_id, index)
    if status == "missing":
        return _error("提示词不存在", status=404)
    if status == "invalid":
        return _error("无效的子项序号", status=400)

    return web.json_response({"prompt": item})


@routes.post("/prompt_box/prompts")
async def create_prompt(request: web.Request) -> web.Response:
    try:
        data = await request.json()
    except Exception:
        return _error("请求体必须是 JSON")

    payload = _parse_prompt_payload(data)
    if payload is None:
        return _error("正向提示词内容不能为空")

    item = storage.create_prompt(*payload)
    return web.json_response({"prompt": item}, status=201)


@routes.put("/prompt_box/prompts/{prompt_id}")
async def update_prompt(request: web.Request) -> web.Response:
    try:
        prompt_id = int(request.match_info["prompt_id"])
    except (KeyError, ValueError):
        return _error("无效的提示词 ID")

    try:
        data = await request.json()
    except Exception:
        return _error("请求体必须是 JSON")

    payload = _parse_prompt_payload(data)
    if payload is None:
        return _error("正向提示词内容不能为空")

    item = storage.update_prompt(prompt_id, *payload)
    if item is None:
        return _error("提示词不存在", status=404)

    return web.json_response({"prompt": item})


@routes.put("/prompt_box/prompts/{prompt_id}/favorite")
async def set_prompt_favorite(request: web.Request) -> web.Response:
    try:
        prompt_id = int(request.match_info["prompt_id"])
    except (KeyError, ValueError):
        return _error("无效的提示词 ID")

    try:
        data = await request.json()
    except Exception:
        return _error("请求体必须是 JSON")

    value = data.get("favorite")
    if isinstance(value, bool):
        favorite = value
    else:
        favorite = str(value or "").lower() in ("1", "true", "yes")

    item = storage.set_prompt_favorite(prompt_id, favorite)
    if item is None:
        return _error("提示词不存在", status=404)

    return web.json_response({"prompt": item})


@routes.put("/prompt_box/prompts/{prompt_id}/thumbnail")
async def set_prompt_thumbnail(request: web.Request) -> web.Response:
    try:
        prompt_id = int(request.match_info["prompt_id"])
    except (KeyError, ValueError):
        return _error("无效的提示词 ID")

    try:
        data = await request.json()
    except Exception:
        return _error("请求体必须是 JSON")

    thumbnail = str(data.get("thumbnail") or "").strip()
    raw_index = data.get("index")
    variant_index = None
    if raw_index is not None:
        try:
            variant_index = int(raw_index)
        except (TypeError, ValueError):
            return _error("无效的子项序号")
        if variant_index < 0:
            return _error("无效的子项序号")
    item = storage.set_prompt_thumbnail(prompt_id, thumbnail, variant_index)
    if item is None:
        return _error("提示词不存在", status=404)

    return web.json_response({"prompt": item})


@routes.delete("/prompt_box/prompts/{prompt_id}")
async def delete_prompt(request: web.Request) -> web.Response:
    try:
        prompt_id = int(request.match_info["prompt_id"])
    except (KeyError, ValueError):
        return _error("无效的提示词 ID")

    if not storage.delete_prompt(prompt_id):
        return _error("提示词不存在", status=404)

    return web.json_response({"deleted": prompt_id})


@routes.get("/prompt_box/categories")
async def list_categories(request: web.Request) -> web.Response:
    return web.json_response({"categories": storage.list_categories()})


@routes.get("/prompt_box/groups")
async def list_groups(request: web.Request) -> web.Response:
    category = request.query.get("category") or None
    return web.json_response({"groups": storage.list_groups(category=category)})


@routes.post("/prompt_box/groups")
async def create_group(request: web.Request) -> web.Response:
    try:
        data = await request.json()
    except Exception:
        return _error("请求体必须是 JSON")

    name = str(data.get("name") or "").strip()[:64]
    if not name:
        return _error("分组名称不能为空")

    category = str(data.get("category") or "").strip() or storage.DEFAULT_CATEGORY
    thumbnail = str(data.get("thumbnail") or "").strip()[:2048]
    item = storage.create_group(category, name, thumbnail)
    if item is None:
        return _error("该分类下已存在同名分组", status=409)

    return web.json_response({"group": item}, status=201)


@routes.put("/prompt_box/groups/{group_id}")
async def update_group(request: web.Request) -> web.Response:
    try:
        group_id = int(request.match_info["group_id"])
    except (KeyError, ValueError):
        return _error("无效的分组 ID")

    try:
        data = await request.json()
    except Exception:
        return _error("请求体必须是 JSON")

    raw_name = data.get("name")
    raw_thumbnail = data.get("thumbnail")
    raw_category = data.get("category")
    if raw_name is None and raw_thumbnail is None and raw_category is None:
        return _error("没有需要更新的内容")

    name = None
    if raw_name is not None:
        name = str(raw_name).strip()[:64]
        if not name:
            return _error("分组名称不能为空")

    thumbnail = None
    if raw_thumbnail is not None:
        thumbnail = str(raw_thumbnail).strip()[:2048]

    category = None
    if raw_category is not None:
        category = str(raw_category).strip()[:64]
        if not category:
            return _error("分类不能为空")

    status, item = storage.update_group(
        group_id, name=name, thumbnail=thumbnail, category=category
    )
    if status == "missing":
        return _error("分组不存在", status=404)
    if status == "duplicate":
        return _error("该分类下已存在同名分组", status=409)

    return web.json_response({"group": item})


@routes.post("/prompt_box/groups/{group_id}/merge")
async def merge_group(request: web.Request) -> web.Response:
    try:
        group_id = int(request.match_info["group_id"])
    except (KeyError, ValueError):
        return _error("无效的分组 ID")

    try:
        data = await request.json()
    except Exception:
        return _error("请求体必须是 JSON")

    try:
        target_id = int(data.get("target_id"))
    except (TypeError, ValueError):
        return _error("无效的目标分组 ID")

    status, item = storage.merge_group(group_id, target_id)
    if status == "missing":
        return _error("分组不存在", status=404)
    if status == "same":
        return _error("不能合并到自身", status=400)

    return web.json_response({"group": item})


@routes.delete("/prompt_box/groups/{group_id}")
async def delete_group(request: web.Request) -> web.Response:
    try:
        group_id = int(request.match_info["group_id"])
    except (KeyError, ValueError):
        return _error("无效的分组 ID")

    if not storage.delete_group(group_id):
        return _error("分组不存在", status=404)

    return web.json_response({"deleted": group_id})


@routes.post("/prompt_box/thumbnails/cleanup")
async def cleanup_thumbnails(request: web.Request) -> web.Response:
    return web.json_response(storage.cleanup_thumbnails())


@routes.get("/prompt_box/version")
async def get_version(request):
    from . import __version__

    return web.json_response({"version": __version__})


@routes.get("/prompt_box/stats")
async def get_stats(request: web.Request) -> web.Response:
    return web.json_response(storage.get_stats())


@routes.post("/prompt_box/upload")
async def upload_thumbnail(request: web.Request) -> web.Response:
    try:
        form = await request.post()
    except Exception as exc:
        return _error(f"解析上传内容失败: {exc}")

    file_field = form.get("file")
    filename = getattr(file_field, "filename", None)
    if not file_field or not filename:
        return _error("缺少上传文件")

    ext = os.path.splitext(filename)[1].lower()
    if ext not in ALLOWED_THUMB_EXTS:
        return _error("仅支持 PNG / JPG / JPEG / WEBP / GIF 图片")

    # aiohttp 已把上传落盘，这里 read/write 都是阻塞 IO，挪到线程避免卡住事件循环
    raw = await asyncio.to_thread(file_field.file.read)
    if len(raw) > MAX_UPLOAD_BYTES:
        return _error("图片不能超过 10MB", status=413)

    # 压缩会丢弃内嵌元数据，先从原始字节解析提示词（ComfyUI workflow / A1111 parameters）
    embedded = await asyncio.to_thread(extract_prompt, raw)

    try:
        raw = await asyncio.to_thread(_compress_image, raw, ext)
    except Exception:
        return _error("图片解析失败，请更换图片后重试")

    name = f"{uuid.uuid4().hex}{ext}"
    target = os.path.join(storage.get_thumbnail_dir(), name)
    await asyncio.to_thread(_write_bytes, target, raw)

    return web.json_response(
        {"url": f"/prompt_box/thumbnail/{name}", "prompt": embedded}
    )


@routes.get("/prompt_box/thumbnail/{filename}")
async def get_thumbnail(request: web.Request) -> web.Response:
    filename = request.match_info["filename"]
    if not _SAFE_NAME.match(filename):
        return _error("非法的文件名", status=400)

    path = os.path.join(storage.get_thumbnail_dir(), filename)
    if not os.path.isfile(path):
        return _error("图片不存在", status=404)

    return web.FileResponse(path)
