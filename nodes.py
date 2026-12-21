"""ComfyUI 节点定义。"""

from __future__ import annotations

from comfy_api.latest import io

# 自动增长的多输入插槽名称：连上一条线后自动出现下一个可选插槽
LORA_TRIGGER_NAMES = ["Lora触发词（可选）"] + [
    f"Lora触发词（可选）{i}" for i in range(2, 11)
]


class PromptBox(io.ComfyNode):
    """提示词管理器节点。

    节点内部由前端扩展绘制提示词面板（保存 / 分类 / 缩略图预览），
    分别输出面板中选中的正向与负向提示词文本。
    """

    @classmethod
    def define_schema(cls) -> io.Schema:
        return io.Schema(
            node_id="PromptBox",
            display_name="PromptBox",
            category="PromptBox",
            description="在节点内保存、分类、预览并输出正向与负向提示词。",
            # 以列表方式接收输入：上游输出多个字符串时，全部拿到后统一拼接
            is_input_list=True,
            inputs=[
                io.String.Input(
                    "prompt_text",
                    default="",
                    tooltip="由节点面板写入的提示词内容",
                ),
                io.String.Input(
                    "negative_text",
                    default="",
                    tooltip="由节点面板写入的负向提示词内容",
                ),
                io.Int.Input(
                    "selected_id",
                    default=0,
                    min=0,
                    max=2147483647,
                    tooltip="当前选中的提示词 ID，0 表示未选择",
                ),
                io.Combo.Input(
                    "lora_position",
                    options=["开头", "结尾"],
                    default="开头",
                    tooltip="由节点面板的设置界面控制",
                    advanced=True,
                ),
                io.Boolean.Input(
                    "show_list_outputs",
                    display_name="列表输出",
                    default=True,
                    advanced=True,
                    tooltip="开启后正向/负向提示词输出切换为全部子项列表",
                ),
                io.Autogrow.Input(
                    "lora_triggers",
                    template=io.Autogrow.TemplateNames(
                        io.String.Input("trigger"),
                        names=LORA_TRIGGER_NAMES,
                        min=0,
                    ),
                    tooltip="可选的 LoRA 触发词，可连接多条；多个字符串以空格拼接，按设置的“开头/结尾”拼接到正向提示词",
                ),
            ],
            outputs=[
                io.String.Output(display_name="正向提示词", is_output_list=True),
                io.String.Output(display_name="负向提示词", is_output_list=True),
                io.Int.Output(display_name="list长度"),
            ],
        )

    @staticmethod
    def _unwrap(value, default=""):
        """is_input_list 下所有输入都是列表，取首项还原单值。"""
        if isinstance(value, (list, tuple)):
            return value[0] if value else default
        return default if value is None else value

    @staticmethod
    def _load_variants(selected_id):
        """读取当前选中提示词的全部子项；读取失败或未选中时返回空列表。"""
        try:
            prompt_id = int(selected_id)
        except (TypeError, ValueError):
            return []
        if prompt_id <= 0:
            return []
        try:
            from . import storage

            item = storage.get_prompt(prompt_id)
        except Exception:
            return []
        variants = item.get("variants") if isinstance(item, dict) else None
        return variants if isinstance(variants, list) else []

    @classmethod
    def execute(
        cls,
        prompt_text="",
        negative_text="",
        selected_id=0,
        lora_position="开头",
        show_list_outputs=True,
        lora_triggers=None,
    ) -> io.NodeOutput:
        prompt = str(cls._unwrap(prompt_text, "") or "")
        negative = str(cls._unwrap(negative_text, "") or "")
        position = str(cls._unwrap(lora_position, "开头") or "开头")
        selected = cls._unwrap(selected_id, 0)

        # 全部子项的提示词列表（取当前词条下的所有子项）
        variants = cls._load_variants(selected)
        if variants:
            positive_list = [
                str(variant.get("content") or "") for variant in variants
            ]
            negative_list = [
                str(variant.get("negative_content") or "") for variant in variants
            ]
        else:
            positive_list = [prompt]
            negative_list = [negative]

        # 按插槽顺序收集所有已连接子项的触发词，多个字符串以空格拼接
        pieces: list[str] = []
        if isinstance(lora_triggers, dict):
            order = {name: idx for idx, name in enumerate(LORA_TRIGGER_NAMES)}

            def _ordinal(name: str) -> int:
                if name in order:
                    return order[name]
                # 兜底：按名称末尾数字排序
                digits = ""
                for ch in reversed(name):
                    if ch.isdigit():
                        digits = ch + digits
                    else:
                        break
                return int(digits) if digits else len(order)

            for name in sorted(lora_triggers, key=_ordinal):
                value = lora_triggers[name]
                items = value if isinstance(value, (list, tuple)) else [value]
                for item in items:
                    text = "" if item is None else str(item).strip()
                    if text:
                        pieces.append(text)
        elif lora_triggers:
            items = (
                lora_triggers
                if isinstance(lora_triggers, (list, tuple))
                else [lora_triggers]
            )
            for item in items:
                text = "" if item is None else str(item).strip()
                if text:
                    pieces.append(text)

        trigger = " ".join(pieces)

        def _apply_trigger(text: str) -> str:
            if not trigger:
                return text
            base = text.strip()
            if not base:
                return trigger
            if position == "结尾":
                return f"{base}, {trigger}"
            return f"{trigger}, {base}"

        prompt = _apply_trigger(prompt)
        positive_list = [_apply_trigger(item) for item in positive_list]

        show_lists = cls._unwrap(show_list_outputs, True)
        if isinstance(show_lists, str):
            show_lists = show_lists.strip().lower() not in ("", "0", "false", "off")
        list_length = len(positive_list)
        if show_lists:
            return io.NodeOutput(positive_list, negative_list, list_length)
        return io.NodeOutput([prompt], [negative], list_length)


NODE_CLASS_MAPPINGS = {
    "PromptBox": PromptBox,
}

NODE_DISPLAY_NAME_MAPPINGS = {
    "PromptBox": "PromptBox",
}
