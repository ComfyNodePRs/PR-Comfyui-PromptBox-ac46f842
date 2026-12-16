"""ComfyUI 节点定义。"""

from __future__ import annotations


class PromptBox:
    """提示词管理器节点。

    节点内部由前端扩展绘制提示词面板（保存 / 分类 / 缩略图预览），
    分别输出面板中选中的正向与负向提示词文本。
    """

    @classmethod
    def INPUT_TYPES(cls):
        return {
            "required": {
                "prompt_text": (
                    "STRING",
                    {
                        "default": "",
                        "tooltip": "由节点面板写入的提示词内容",
                    },
                ),
                "negative_text": (
                    "STRING",
                    {
                        "default": "",
                        "tooltip": "由节点面板写入的负向提示词内容",
                    },
                ),
                "selected_id": (
                    "INT",
                    {
                        "default": 0,
                        "min": 0,
                        "max": 2147483647,
                        "tooltip": "当前选中的提示词 ID，0 表示未选择",
                    },
                ),
                "lora_position": (
                    ["开头", "结尾"],
                    {
                        "default": "开头",
                        "tooltip": "由节点面板的设置界面控制",
                    },
                ),
            },
            "optional": {
                "Lora触发词（可选）": (
                    "STRING",
                    {
                        "forceInput": True,
                        "tooltip": "可选的 LoRA 触发词，支持多个字符串（以空格拼接），按设置的“开头/结尾”拼接到正向提示词",
                    },
                ),
            },
        }

    # 以列表方式接收输入：上游输出多个字符串时，全部拿到后统一拼接
    INPUT_IS_LIST = True
    RETURN_TYPES = ("STRING", "STRING")
    RETURN_NAMES = ("prompt", "negative_prompt")
    FUNCTION = "provide_prompt"
    CATEGORY = "PromptBox"
    DESCRIPTION = "在节点内保存、分类、预览并输出正向与负向提示词。"

    @staticmethod
    def _unwrap(value, default=""):
        """INPUT_IS_LIST 下所有输入都是列表，取首项还原单值。"""
        if isinstance(value, (list, tuple)):
            return value[0] if value else default
        return default if value is None else value

    def provide_prompt(
        self,
        prompt_text="",
        negative_text="",
        selected_id=0,
        lora_position="开头",
        **kwargs,
    ):
        prompt = str(self._unwrap(prompt_text, "") or "")
        negative = str(self._unwrap(negative_text, "") or "")
        position = str(self._unwrap(lora_position, "开头") or "开头")

        raw_trigger = kwargs.get("Lora触发词（可选）", [])
        if isinstance(raw_trigger, (list, tuple)):
            # 多个触发词字符串以空格拼接
            trigger = " ".join(
                str(item).strip()
                for item in raw_trigger
                if item is not None and str(item).strip()
            )
        else:
            trigger = str(raw_trigger or "").strip()

        if trigger:
            base = prompt.strip()
            if not base:
                prompt = trigger
            elif position == "结尾":
                prompt = f"{base}, {trigger}"
            else:
                prompt = f"{trigger}, {base}"
        return (prompt, negative)


NODE_CLASS_MAPPINGS = {
    "PromptBox": PromptBox,
}

NODE_DISPLAY_NAME_MAPPINGS = {
    "PromptBox": "PromptBox",
}
