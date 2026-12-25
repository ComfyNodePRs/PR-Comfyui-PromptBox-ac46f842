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
            }
        }

    RETURN_TYPES = ("STRING", "STRING")
    RETURN_NAMES = ("prompt", "negative_prompt")
    FUNCTION = "provide_prompt"
    CATEGORY = "PromptBox"
    DESCRIPTION = "在节点内保存、分类、预览并输出正向与负向提示词。"

    def provide_prompt(
        self,
        prompt_text: str,
        negative_text: str = "",
        selected_id: int = 0,
    ):
        return (prompt_text or "", negative_text or "")


NODE_CLASS_MAPPINGS = {
    "PromptBox": PromptBox,
}

NODE_DISPLAY_NAME_MAPPINGS = {
    "PromptBox": "PromptBox",
}
