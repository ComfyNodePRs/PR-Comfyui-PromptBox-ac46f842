// 通用常量与 DOM 工具
export const DEFAULT_CATEGORY = "未分类";

export const SORT_OPTIONS = [
  { value: "updated_asc", label: "更新时间升序" },
  { value: "updated_desc", label: "更新时间降序" },
  { value: "title_asc", label: "标题升序" },
  { value: "title_desc", label: "标题降序" },
];

export const SORT_KEY = "promptbox_sort";

export const DEFAULT_SORT = "updated_desc";

export const FONT_SIZE_KEY = "promptbox_font_size";

export const THUMB_RATIO_KEY = "promptbox_thumb_ratio";

export const AUTO_THUMB_KEY = "promptbox_auto_thumb";

export const LORA_POSITION_KEY = "promptbox_lora_position";

const CSS_HREF = new URL("./prompt_box.css", import.meta.url).href;

export function ensureStyles() {
  if (document.querySelector('link[data-pb-style="1"]')) return;
  const link = document.createElement("link");
  link.rel = "stylesheet";
  link.href = CSS_HREF;
  link.dataset.pbStyle = "1";
  document.head.appendChild(link);
}

export function resolveThumb(raw) {
  return String(raw || "").trim();
}

export function hideWidget(widget) {
  if (!widget) return;
  widget.hidden = true;
  widget.computeSize = () => [0, -4];
  widget.computeLayoutSize = () => ({ minHeight: 0, maxHeight: 0, minWidth: 0 });
  widget.draw = () => {};
  if (widget.element) {
    widget.element.style.display = "none";
  }
}

export function makeButton(label, className, onClick) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = `pb-btn ${className}`;
  button.textContent = label;
  button.addEventListener("click", (event) => {
    event.stopPropagation();
    onClick();
  });
  return button;
}

export function sectionKeyOf(prompt) {
  return prompt.group_id
    ? `g${prompt.group_id}`
    : `u:${prompt.category || DEFAULT_CATEGORY}`;
}

export function buildTagChip(name, onRemove, draggable = false) {
  const chip = document.createElement("span");
  chip.className = "pb-chip";
  if (draggable) chip.draggable = true;
  const text = document.createElement("span");
  text.textContent = name;
  chip.appendChild(text);
  if (onRemove) {
    const close = document.createElement("span");
    close.className = "pb-chip-close";
    close.textContent = "×";
    close.addEventListener("click", (event) => {
      event.stopPropagation();
      onRemove(name);
    });
    chip.appendChild(close);
  }
  return chip;
}

export function attachSuggestions(input, getOptions) {
  const box = document.createElement("div");
  box.className = "pb-suggest";
  box.hidden = true;
  input.parentElement.classList.add("pb-field-suggest");
  input.parentElement.appendChild(box);

  const render = () => {
    const keyword = input.value.trim().toLowerCase();
    const options = getOptions().filter((raw) => {
      const label = typeof raw === "string" ? raw : raw.label;
      const value = typeof raw === "string" ? raw : raw.value;
      if (!keyword) return true;
      return (
        label.toLowerCase().includes(keyword) ||
        value.toLowerCase().includes(keyword)
      );
    });

    box.innerHTML = "";
    if (!options.length) {
      box.hidden = true;
      return;
    }

    for (const raw of options.slice(0, 50)) {
      const option =
        typeof raw === "string" ? { value: raw, label: raw } : raw;
      const item = document.createElement("div");
      item.className = "pb-suggest-item";
      item.textContent = option.label;
      item.title = option.label;
      item.addEventListener("mousedown", (event) => {
        event.preventDefault();
        if (option.onPick) {
          option.onPick();
        } else {
          input.value = option.value;
        }
        input.dispatchEvent(new Event("input", { bubbles: true }));
        box.hidden = true;
      });
      item.addEventListener("click", (event) => event.preventDefault());
      box.appendChild(item);
    }
    box.hidden = false;
  };

  let blurTimer = 0;
  input.addEventListener("focus", () => {
    // 快速失焦又聚焦时，取消待执行的隐藏，避免建议框被旧定时器误关
    window.clearTimeout(blurTimer);
    render();
  });
  // 选中建议后输入框保持焦点、建议框已隐藏，再次点击不会触发 focus，
  // 需要在 click 时重新打开建议列表
  input.addEventListener("click", render);
  input.addEventListener("input", render);
  input.addEventListener("blur", () => {
    blurTimer = window.setTimeout(() => {
      box.hidden = true;
    }, 100);
  });
}

export function formatSize(bytes) {
  const value = Number(bytes) || 0;
  if (value >= 1024 * 1024) {
    return `${(value / 1024 / 1024).toFixed(2)} MB`;
  }
  return `${(value / 1024).toFixed(1)} KB`;
}

const CLIPBOARD_IMAGE_EXTS = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
  "image/gif": "gif",
};

function clipboardImageFile(file, type) {
  const ext = CLIPBOARD_IMAGE_EXTS[type] || "png";
  const name = /\.[a-z0-9]+$/i.test(file.name || "")
    ? file.name
    : `clipboard.${ext}`;
  return new File([file], name, { type: file.type || type });
}

export function imageFileFromPaste(event) {
  for (const item of event.clipboardData?.items || []) {
    if (item.kind !== "file" || !item.type.startsWith("image/")) continue;
    const file = item.getAsFile();
    if (file) return clipboardImageFile(file, item.type);
  }
  return null;
}
