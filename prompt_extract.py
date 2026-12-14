"""从图片字节中提取内嵌的提示词元数据。

支持的来源（按优先级）：
1. ComfyUI API 格式 prompt（PNG tEXt 块 "prompt"）
2. ComfyUI UI 格式 workflow（PNG tEXt 块 "workflow"）
3. A1111 风格 parameters（PNG tEXt 块 "parameters"）
4. EXIF UserComment（JPEG / WebP，A1111 文本或 JSON）

统一返回 {"content": 正向, "negative_content": 负向}，提取失败返回 None。
"""

from __future__ import annotations

import io
import json
import re

from PIL import Image

# 编码类节点的文本输入字段，按优先级取第一个非空字符串
_TEXT_KEYS = (
    "text",
    "text_g",
    "prompt",
    "positive_prompt",
    "clip_l",
    "t5xxl",
    "wildcard_text",
)


def _loads_json(raw) -> object | None:
    if not isinstance(raw, str) or not raw.strip():
        return None
    text = raw.strip()
    # EXIF 注释等来源可能在 JSON 前带前缀，截到第一个 "{"
    start = text.find("{")
    if start > 0:
        text = text[start:]
    try:
        return json.loads(text)
    except Exception:
        return None


def _read_exif_comment(img: Image.Image) -> str:
    """读取 EXIF UserComment（0x9286），兼容 ASCII/UNICODE 前缀。"""
    try:
        exif = img.getexif()
    except Exception:
        return ""
    if not exif:
        return ""

    raw = exif.get(0x9286)
    if isinstance(raw, bytes):
        head = raw[:8].rstrip(b"\x00")
        if head in (b"ASCII", b"UNICODE", b"JIS", b""):
            raw = raw[8:]
        return raw.decode("utf-8", "ignore").strip()
    if raw:
        return str(raw).strip()
    return ""


def _node_input_text(node: dict) -> str:
    """从 API 格式节点的 inputs 中提取提示词文本。"""
    inputs = node.get("inputs")
    if not isinstance(inputs, dict):
        return ""
    for key in _TEXT_KEYS:
        value = inputs.get(key)
        if isinstance(value, str) and value.strip():
            return value.strip()
    # 兜底：取最长的字符串输入（兼容自定义编码节点）
    best = ""
    for value in inputs.values():
        if isinstance(value, str) and len(value.strip()) > len(best):
            best = value.strip()
    return best


def _is_sampler(class_type: str, has_positive: bool) -> bool:
    return "sampl" in class_type.lower() and has_positive


def _is_text_encoder(class_type: str) -> bool:
    return "textencode" in class_type.lower().replace("_", "")


def _extract_from_api_prompt(data) -> dict | None:
    """ComfyUI API 格式：{节点ID: {class_type, inputs}}，沿采样器正/负向连接取文本。"""
    if not isinstance(data, dict):
        return None
    nodes = {
        str(key): value
        for key, value in data.items()
        if isinstance(value, dict) and isinstance(value.get("inputs"), dict)
    }
    if not nodes:
        return None

    def follow(link) -> str:
        # inputs 中的连接形如 ["节点ID", 输出槽位]
        if isinstance(link, (list, tuple)) and link:
            node = nodes.get(str(link[0]))
            if node:
                return _node_input_text(node)
        return ""

    positive = ""
    negative = ""
    for node in nodes.values():
        inputs = node["inputs"]
        if not _is_sampler(str(node.get("class_type") or ""), "positive" in inputs):
            continue
        positive = follow(inputs.get("positive")) or positive
        negative = follow(inputs.get("negative")) or negative
        if positive or negative:
            break

    # 没找到采样器时兜底：取第一个文本编码节点作为正向
    if not positive:
        for node in nodes.values():
            if _is_text_encoder(str(node.get("class_type") or "")):
                positive = _node_input_text(node)
                if positive:
                    break

    if not (positive or negative):
        return None
    return {"content": positive, "negative_content": negative}


def _extract_from_workflow(data) -> dict | None:
    """ComfyUI UI 格式：nodes + links，沿采样器正/负向输入的 link 取源节点文本。"""
    if not isinstance(data, dict):
        return None
    raw_nodes = data.get("nodes")
    raw_links = data.get("links")
    if not isinstance(raw_nodes, list) or not isinstance(raw_links, list):
        return None

    node_by_id = {
        node["id"]: node
        for node in raw_nodes
        if isinstance(node, dict) and node.get("id") is not None
    }
    # link 形如 [link_id, 源节点ID, 源槽位, 目标节点ID, 目标槽位, 类型]
    link_src = {
        link[0]: link[1]
        for link in raw_links
        if isinstance(link, (list, tuple)) and len(link) >= 2
    }

    def widget_text(node: dict) -> str:
        values = node.get("widgets_values")
        if isinstance(values, list):
            for value in values:
                if isinstance(value, str) and value.strip():
                    return value.strip()
        return ""

    def follow(link_id) -> str:
        node = node_by_id.get(link_src.get(link_id))
        return widget_text(node) if node else ""

    positive = ""
    negative = ""
    for node in raw_nodes:
        if not isinstance(node, dict):
            continue
        inputs = node.get("inputs")
        if not isinstance(inputs, list):
            continue
        by_name = {
            item["name"]: item.get("link")
            for item in inputs
            if isinstance(item, dict) and item.get("name")
        }
        if not _is_sampler(str(node.get("type") or ""), "positive" in by_name):
            continue
        positive = follow(by_name.get("positive")) or positive
        negative = follow(by_name.get("negative")) or negative
        if positive or negative:
            break

    if not positive:
        for node in raw_nodes:
            if isinstance(node, dict) and _is_text_encoder(str(node.get("type") or "")):
                positive = widget_text(node)
                if positive:
                    break

    if not (positive or negative):
        return None
    return {"content": positive, "negative_content": negative}


def _parse_a1111_parameters(text) -> dict | None:
    """A1111 风格：<正向>\\nNegative prompt: <负向>\\nSteps: ..., Sampler: ..."""
    if not isinstance(text, str):
        return None
    text = text.strip()
    if not text:
        return None

    # 参数行（Steps: ...）之前是提示词部分
    steps = re.search(r"(?:^|\n)\s*Steps: ", text)
    head = text[: steps.start()].rstrip() if steps else text

    marker = re.search(r"(?:^|\n)\s*Negative prompt:\s*", head)
    if not steps and not marker:
        return None  # 两个特征都没有，不像 A1111 格式，避免误吞普通文本

    if marker:
        positive = head[: marker.start()].strip()
        negative = head[marker.end() :].strip()
    else:
        positive, negative = head, ""

    if not (positive or negative):
        return None
    return {"content": positive, "negative_content": negative}


def extract_prompt(raw: bytes) -> dict | None:
    """从图片字节中提取内嵌提示词，提取失败返回 None。"""
    try:
        with Image.open(io.BytesIO(raw)) as img:
            info = dict(img.info or {})
            exif_comment = _read_exif_comment(img)
    except Exception:
        return None

    # 1. ComfyUI API prompt
    result = _extract_from_api_prompt(_loads_json(info.get("prompt")))
    if result:
        return result

    # 2. ComfyUI workflow
    result = _extract_from_workflow(_loads_json(info.get("workflow")))
    if result:
        return result

    # 3. A1111 parameters（PNG）
    result = _parse_a1111_parameters(info.get("parameters"))
    if result:
        return result

    # 4. EXIF UserComment（JPEG / WebP）：先按 A1111 文本解析，再按 JSON 解析
    if exif_comment:
        result = _parse_a1111_parameters(exif_comment)
        if result:
            return result
        data = _loads_json(exif_comment)
        result = _extract_from_api_prompt(data) or _extract_from_workflow(data)
        if result:
            return result

    return None
