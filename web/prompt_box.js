import { app } from "../../scripts/app.js";
import { api } from "../../scripts/api.js";

const NODE_TYPE = "PromptBox";
const API_BASE = "/prompt_box";
const DEFAULT_CATEGORY = "未分类";
const CSS_HREF = new URL("./prompt_box.css", import.meta.url).href;

function ensureStyles() {
  if (document.querySelector('link[data-pb-style="1"]')) return;
  const link = document.createElement("link");
  link.rel = "stylesheet";
  link.href = CSS_HREF;
  link.dataset.pbStyle = "1";
  document.head.appendChild(link);
}

async function requestJson(url, options) {
  const response = await api.fetchApi(url, options);
  const text = await response.text();
  let data = {};
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = {};
    }
  }
  if (!response.ok) {
    throw new Error(data.error || `请求失败 (${response.status})`);
  }
  return data;
}

function resolveThumb(raw) {
  return String(raw || "").trim();
}

function hideWidget(widget) {
  if (!widget) return;
  widget.hidden = true;
  widget.computeSize = () => [0, -4];
  widget.computeLayoutSize = () => ({ minHeight: 0, maxHeight: 0, minWidth: 0 });
  widget.draw = () => {};
  if (widget.element) {
    widget.element.style.display = "none";
  }
}

function makeButton(label, className, onClick) {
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

function setupNode(node) {
  ensureStyles();

  const textWidget = node.widgets?.find((w) => w.name === "prompt_text");
  const idWidget = node.widgets?.find((w) => w.name === "selected_id");
  const negativeTextWidget = node.widgets?.find((w) => w.name === "negative_text");
  hideWidget(textWidget);
  hideWidget(idWidget);
  hideWidget(negativeTextWidget);

  const SORT_OPTIONS = [
    { value: "updated_asc", label: "更新时间升序" },
    { value: "updated_desc", label: "更新时间降序" },
    { value: "title_asc", label: "标题升序" },
    { value: "title_desc", label: "标题降序" },
  ];
  const SORT_KEY = "promptbox_sort";
  const savedSort = window.localStorage.getItem(SORT_KEY);

  const state = {
    keyword: "",
    category: "",
    sort: SORT_OPTIONS.some((option) => option.value === savedSort)
      ? savedSort
      : "updated_desc",
    prompts: [],
    categories: [],
    groups: [],
    tags: [],
    selectedTags: [],
    collapsed: new Set(),
    collapsedInitialized: false,
    collapsedSelectedId: 0,
    selectedId: Number(idWidget?.value || 0) || 0,
    editingId: null,
    thumbUrl: "",
    editingGroupId: null,
    groupThumbUrl: "",
    editingTags: [],
    previewPrompt: null,
  };

  const root = document.createElement("div");
  root.className = "pb-root";
  root.innerHTML = `
    <div class="pb-toolbar">
      <input class="pb-search" type="search" placeholder="搜索标题或内容…" />
      <div class="pb-category-filter pb-filter">
        <button class="pb-filter-btn pb-category-btn" type="button">
          <span class="pb-filter-label">全部分类</span>
          <span class="pb-filter-arrow">▾</span>
        </button>
        <div class="pb-filter-menu" hidden></div>
      </div>
      <div class="pb-tag-filter pb-filter">
        <button class="pb-filter-btn pb-tag-btn" type="button">
          <span class="pb-tag-filter-label">全部标签</span>
          <span class="pb-filter-arrow">▾</span>
        </button>
        <div class="pb-filter-menu pb-tag-menu" hidden></div>
      </div>
      <button class="pb-btn pb-icon-btn pb-locate-btn" type="button" title="定位当前选中的提示词">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          <circle cx="12" cy="12" r="7" />
          <circle cx="12" cy="12" r="2" />
          <path d="M12 2v3M12 19v3M2 12h3M19 12h3" />
        </svg>
      </button>
      <div class="pb-sort-filter">
        <button class="pb-btn pb-icon-btn pb-sort-btn" type="button" title="排序">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <path d="M4 6h11M4 12h7M4 18h4" />
            <path d="M17 10v9M14 16l3 3 3-3" />
          </svg>
        </button>
        <div class="pb-filter-menu pb-sort-menu" hidden></div>
      </div>
      <button class="pb-btn pb-stats-open" type="button">统计</button>
      <button class="pb-btn pb-primary pb-add" type="button">+ 新增</button>
    </div>
    <div class="pb-status"></div>
    <div class="pb-list"></div>
    <div class="pb-editor" hidden>
      <div class="pb-editor-head">
        <span class="pb-editor-title">新增提示词</span>
        <div class="pb-editor-head-actions">
          <span class="pb-editor-message"></span>
          <button class="pb-btn pb-primary pb-save" type="button">保存</button>
          <button class="pb-btn pb-cancel" type="button">取消</button>
        </div>
      </div>
      <div class="pb-editor-body">
      <label class="pb-field pb-field-inline">
        <span>标题</span>
        <input class="pb-input-title" type="text" placeholder="留空则自动截取内容" />
      </label>
      <div class="pb-field-row">
        <label class="pb-field pb-field-inline">
          <span>分类</span>
          <input class="pb-input-category" type="text" placeholder="文生图 / 图片编辑 / 文生视频" />
        </label>
        <label class="pb-field pb-field-inline">
          <span>分组</span>
          <input class="pb-input-group" type="text" placeholder="人物 / 风景 / 风格" />
        </label>
      </div>
      <div class="pb-field">
        <label class="pb-field pb-field-inline">
          <span>标签</span>
          <div class="pb-tag-edit">
            <input class="pb-input-tags" type="text" placeholder="输入后回车添加，可多个" />
          </div>
        </label>
        <div class="pb-tag-chips"></div>
      </div>
      <label class="pb-field">
        <span>正向提示词<span class="pb-required">*</span></span>
        <textarea class="pb-input-content pb-input-positive" rows="4" placeholder="填写正向提示词…"></textarea>
      </label>
      <label class="pb-field">
        <span>负向提示词</span>
        <textarea class="pb-input-content pb-input-negative" rows="2" placeholder="填写负向提示词…"></textarea>
      </label>
      <label class="pb-field">
        <span>缩略图</span>
        <div class="pb-thumb-edit" tabindex="0" title="点击缩略图区域后可按 Ctrl+V 粘贴剪贴板图片">
          <div class="pb-thumb-preview"></div>
          <input class="pb-input-thumb-url" type="text" placeholder="图片 URL，或选择下方文件上传" />
        </div>
        <input class="pb-input-thumb-file" type="file" accept="image/png,image/jpeg,image/webp,image/gif" />
      </label>
      </div>
    </div>
    <div class="pb-editor pb-group-editor" hidden>
      <div class="pb-editor-head">
        <span class="pb-editor-title">编辑分组</span>
        <div class="pb-editor-head-actions">
          <span class="pb-editor-message"></span>
          <button class="pb-btn pb-primary pb-group-save" type="button">保存</button>
          <button class="pb-btn pb-group-cancel" type="button">取消</button>
        </div>
      </div>
      <div class="pb-editor-body">
      <label class="pb-field">
        <span>分组名称</span>
        <input class="pb-group-name-input" type="text" placeholder="分组名称" />
      </label>
      <label class="pb-field">
        <span>缩略图</span>
        <div class="pb-thumb-edit pb-group-thumb-edit" tabindex="0" title="点击缩略图区域后可按 Ctrl+V 粘贴剪贴板图片">
          <div class="pb-group-thumb-preview pb-thumb-preview"></div>
          <input class="pb-group-thumb-url pb-input-thumb-url" type="text" placeholder="图片 URL，或选择下方文件上传" />
        </div>
        <input class="pb-group-thumb-file pb-input-thumb-file" type="file" accept="image/png,image/jpeg,image/webp,image/gif" />
      </label>
      </div>
    </div>
    <div class="pb-editor pb-stats" hidden>
      <div class="pb-editor-head">
        <span class="pb-editor-title">统计信息</span>
        <div class="pb-editor-head-actions">
          <span class="pb-stats-message"></span>
          <button class="pb-btn pb-stats-clean" type="button">数据清理</button>
          <button class="pb-btn pb-stats-close" type="button">关闭</button>
        </div>
      </div>
      <div class="pb-stats-body">
        <div class="pb-stat-grid">
          <div class="pb-stat"><span class="pb-stat-label">提示词</span><span class="pb-stat-value pb-stat-prompts">-</span></div>
          <div class="pb-stat"><span class="pb-stat-label">分类</span><span class="pb-stat-value pb-stat-categories">-</span></div>
          <div class="pb-stat"><span class="pb-stat-label">分组</span><span class="pb-stat-value pb-stat-groups">-</span></div>
          <div class="pb-stat"><span class="pb-stat-label">标签</span><span class="pb-stat-value pb-stat-tags">-</span></div>
          <div class="pb-stat"><span class="pb-stat-label">收藏</span><span class="pb-stat-value pb-stat-favorites">-</span></div>
          <div class="pb-stat"><span class="pb-stat-label">缩略图</span><span class="pb-stat-value pb-stat-thumbs">-</span></div>
          <div class="pb-stat"><span class="pb-stat-label">数据库</span><span class="pb-stat-value pb-stat-db">-</span></div>
          <div class="pb-stat"><span class="pb-stat-label">可清理</span><span class="pb-stat-value pb-stat-orphans">-</span></div>
        </div>
        <div class="pb-stats-section">
          <div class="pb-stats-title">分类分布</div>
          <div class="pb-stats-list pb-stats-cats"></div>
        </div>
        <div class="pb-stats-section">
          <div class="pb-stats-title">分组分布</div>
          <div class="pb-stats-list pb-stats-groups-list"></div>
        </div>
        <div class="pb-stats-section">
          <div class="pb-stats-title">标签分布</div>
          <div class="pb-stats-list pb-stats-tags-list"></div>
        </div>
      </div>
    </div>
    <div class="pb-editor pb-preview" hidden>
      <div class="pb-editor-head">
        <span class="pb-editor-title pb-preview-title">预览提示词</span>
        <div class="pb-editor-head-actions">
          <span class="pb-preview-message"></span>
          <button class="pb-btn pb-primary pb-preview-save" type="button">保存</button>
          <button class="pb-btn pb-preview-close" type="button">关闭</button>
        </div>
      </div>
      <div class="pb-editor-body">
        <div class="pb-preview-tags"></div>
        <div class="pb-field">
          <div class="pb-preview-field-head">
            <span>正向提示词<span class="pb-required">*</span></span>
            <button class="pb-btn pb-preview-copy-positive" type="button">复制</button>
          </div>
          <textarea class="pb-preview-content pb-preview-positive" placeholder="正向提示词内容"></textarea>
        </div>
        <div class="pb-field">
          <div class="pb-preview-field-head">
            <span>负向提示词</span>
            <button class="pb-btn pb-preview-copy-negative" type="button">复制</button>
          </div>
          <textarea class="pb-preview-content pb-preview-negative" rows="2" placeholder="负向提示词内容"></textarea>
        </div>
      </div>
    </div>
    <div class="pb-confirm" hidden>
      <div class="pb-confirm-box">
        <div class="pb-confirm-message"></div>
        <div class="pb-confirm-actions">
          <button class="pb-btn pb-confirm-cancel" type="button">取消</button>
          <button class="pb-btn pb-confirm-ok" type="button">确定</button>
        </div>
      </div>
    </div>
  `;

  const els = {
    search: root.querySelector(".pb-search"),
    categoryBtn: root.querySelector(".pb-category-btn"),
    categoryLabel: root.querySelector(".pb-filter-label"),
    categoryMenu: root.querySelector(".pb-filter-menu"),
    tagBtn: root.querySelector(".pb-tag-btn"),
    tagLabel: root.querySelector(".pb-tag-filter-label"),
    tagMenu: root.querySelector(".pb-tag-menu"),
    sortBtn: root.querySelector(".pb-sort-btn"),
    sortMenu: root.querySelector(".pb-sort-menu"),
    locate: root.querySelector(".pb-locate-btn"),
    statsOpen: root.querySelector(".pb-stats-open"),
    add: root.querySelector(".pb-add"),
    status: root.querySelector(".pb-status"),
    list: root.querySelector(".pb-list"),
    editor: root.querySelector(".pb-editor"),
    editorTitle: root.querySelector(".pb-editor-title"),
    editorMessage: root.querySelector(".pb-editor-message"),
    inputTitle: root.querySelector(".pb-input-title"),
    inputPositive: root.querySelector(".pb-input-positive"),
    inputNegative: root.querySelector(".pb-input-negative"),
    inputCategory: root.querySelector(".pb-input-category"),
    inputGroup: root.querySelector(".pb-input-group"),
    tagChips: root.querySelector(".pb-tag-chips"),
    inputTags: root.querySelector(".pb-input-tags"),
    inputThumbUrl: root.querySelector(".pb-input-thumb-url"),
    inputThumbFile: root.querySelector(".pb-input-thumb-file"),
    thumbEdit: root.querySelector(".pb-thumb-edit"),
    thumbPreview: root.querySelector(".pb-thumb-preview"),
    save: root.querySelector(".pb-save"),
    cancel: root.querySelector(".pb-cancel"),
    groupEditor: root.querySelector(".pb-group-editor"),
    groupMessage: root.querySelector(".pb-group-editor .pb-editor-message"),
    groupNameInput: root.querySelector(".pb-group-name-input"),
    groupThumbUrl: root.querySelector(".pb-group-thumb-url"),
    groupThumbFile: root.querySelector(".pb-group-thumb-file"),
    groupThumbEdit: root.querySelector(".pb-group-thumb-edit"),
    groupThumbPreview: root.querySelector(".pb-group-thumb-preview"),
    groupSave: root.querySelector(".pb-group-save"),
    groupCancel: root.querySelector(".pb-group-cancel"),
    stats: root.querySelector(".pb-stats"),
    statsClose: root.querySelector(".pb-stats-close"),
    confirm: root.querySelector(".pb-confirm"),
    confirmMessage: root.querySelector(".pb-confirm-message"),
    confirmOk: root.querySelector(".pb-confirm-ok"),
    confirmCancel: root.querySelector(".pb-confirm-cancel"),
    statsClean: root.querySelector(".pb-stats-clean"),
    statsMessage: root.querySelector(".pb-stats-message"),
    statsPrompts: root.querySelector(".pb-stat-prompts"),
    statsCategories: root.querySelector(".pb-stat-categories"),
    statsGroups: root.querySelector(".pb-stat-groups"),
    statsTags: root.querySelector(".pb-stat-tags"),
    statsFavorites: root.querySelector(".pb-stat-favorites"),
    statsThumbs: root.querySelector(".pb-stat-thumbs"),
    statsDb: root.querySelector(".pb-stat-db"),
    statsOrphans: root.querySelector(".pb-stat-orphans"),
    statsCatsList: root.querySelector(".pb-stats-cats"),
    statsGroupsList: root.querySelector(".pb-stats-groups-list"),
    statsTagsList: root.querySelector(".pb-stats-tags-list"),
    previewTags: root.querySelector(".pb-preview-tags"),
    preview: root.querySelector(".pb-preview"),
    previewTitle: root.querySelector(".pb-preview-title"),
    previewPositive: root.querySelector(".pb-preview-positive"),
    previewNegative: root.querySelector(".pb-preview-negative"),
    previewCopyPositive: root.querySelector(".pb-preview-copy-positive"),
    previewCopyNegative: root.querySelector(".pb-preview-copy-negative"),
    previewSave: root.querySelector(".pb-preview-save"),
    previewMessage: root.querySelector(".pb-preview-message"),
    previewClose: root.querySelector(".pb-preview-close"),
  };

  let confirmResolve = null;

  function confirmDialog(message, okLabel = "确定") {
    els.confirmMessage.textContent = message;
    els.confirmOk.textContent = okLabel;
    els.confirm.hidden = false;
    return new Promise((resolve) => {
      confirmResolve = resolve;
    });
  }

  function closeConfirm(result) {
    if (els.confirm.hidden) return;
    els.confirm.hidden = true;
    const resolve = confirmResolve;
    confirmResolve = null;
    resolve?.(result);
  }

  function setStatus(message, ok = false) {
    els.status.textContent = message || "";
    els.status.classList.toggle("pb-status-ok", Boolean(ok) && Boolean(message));
    // 编辑面板是覆盖层，错误提示同时显示在对应面板头部
    for (const element of [els.editorMessage, els.groupMessage]) {
      if (!element) continue;
      element.textContent = message || "";
      element.title = message || "";
      element.classList.toggle(
        "pb-status-ok",
        Boolean(ok) && Boolean(message)
      );
    }
  }

  // 节点被禁用（2）或旁路（4）时，面板跟随变暗
  const DISABLED_MODES = new Set([2, 4]);
  let lastNodeMode;

  function syncDisabledState() {
    const mode = Number(node.mode) || 0;
    if (mode === lastNodeMode) return;
    lastNodeMode = mode;
    // Nodes 2.0 下 ComfyUI 会给整个节点统一降低不透明度，这里不再重复处理
    root.classList.toggle(
      "pb-disabled",
      !isVueNodesMode() && DISABLED_MODES.has(mode)
    );
  }

  // Nodes 2.0（Vue 节点）下节点高度由内容撑开，需要把面板高度限制在节点高度内
  let lastVueMode;

  function isVueNodesMode() {
    if (root.closest("[data-node-id]")) return true;
    try {
      const value = app.extensionManager?.setting?.get?.("Comfy.VueNodes.Enabled");
      if (typeof value === "boolean") return value;
    } catch {
      // 忽略旧版本不支持该 API 的情况
    }
    try {
      return Boolean(
        app.ui?.settings?.getSettingValue?.("Comfy.VueNodes.Enabled")
      );
    } catch {
      return false;
    }
  }

  function detectLightTheme() {
    const values = [];
    try {
      values.push(app.extensionManager?.setting?.get?.("Comfy.ColorPalette"));
    } catch {}
    try {
      values.push(app.ui?.settings?.getSettingValue?.("Comfy.ColorPalette"));
    } catch {}
    for (const value of values) {
      const text = String(value || "").toLowerCase();
      if (!text) continue;
      if (text.includes("light")) return true;
      if (text.includes("dark")) return false;
    }

    const style = getComputedStyle(document.documentElement);
    for (const name of ["--comfy-menu-bg", "--bg-color"]) {
      const raw = style.getPropertyValue(name).trim();
      const match = raw.match(/rgba?\((\d+)[,\s]+(\d+)[,\s]+(\d+)/);
      if (match) {
        const r = Number(match[1]);
        const g = Number(match[2]);
        const b = Number(match[3]);
        return (r * 299 + g * 587 + b * 114) / 1000 > 140;
      }
    }
    return false;
  }

  function syncTheme() {
    const light = detectLightTheme();
    root.classList.toggle("pb-light", light);
    hoverPreview.classList.toggle("pb-light", light);
  }

  function syncPanelLayout() {
    const vue = isVueNodesMode();
    if (vue === lastVueMode) return;
    lastVueMode = vue;
    root.classList.toggle("pb-vue-node", vue);
    // 渲染模式切换后重新评估禁用样式
    lastNodeMode = undefined;
    syncVueOffset();
  }

  function syncVueOffset() {
    if (!root.classList.contains("pb-vue-node")) return;

    const nodeEl = root.closest("[data-node-id]");
    if (!nodeEl) return;

    const nodeRect = nodeEl.getBoundingClientRect();
    const rootRect = root.getBoundingClientRect();
    if (!nodeRect.height || !rootRect.height) return;

    // 面板顶部到节点顶部的距离包含标题栏、内边距和隐藏控件行，
    // 除以缩放比例后换算为 CSS 像素，避免画布缩放时偏移失准
    const scale = nodeEl.offsetHeight
      ? nodeRect.height / nodeEl.offsetHeight
      : 1;
    const topDelta = (rootRect.top - nodeRect.top) / (scale || 1);
    const offset = Math.min(200, Math.max(24, Math.round(topDelta + 6)));
    root.style.setProperty("--pb-vue-offset", `${offset}px`);
  }

  function sectionKeyOf(prompt) {
    return prompt.group_id
      ? `g${prompt.group_id}`
      : `u:${prompt.category || DEFAULT_CATEGORY}`;
  }

  function applyDefaultCollapse() {
    if (state.collapsedInitialized) return;
    state.collapsedInitialized = true;
    state.collapsedSelectedId = Number(state.selectedId) || 0;

    const selected = state.prompts.find(
      (prompt) => Number(prompt.id) === Number(state.selectedId)
    );
    if (!selected) {
      state.collapsed.clear();
      return;
    }

    const selectedKey = sectionKeyOf(selected);
    const keys = new Set(state.prompts.map((prompt) => sectionKeyOf(prompt)));
    state.collapsed = new Set(
      [...keys].filter((key) => key !== selectedKey)
    );
  }

  function updateSelectionUI() {
    const selected = Number(state.selectedId) || 0;
    els.list.querySelectorAll(".pb-card").forEach((card) => {
      card.classList.toggle("pb-selected", Number(card.dataset.id) === selected);
    });
    els.list.querySelectorAll(".pb-group").forEach((group) => {
      const key = group.dataset.key;
      const hasSelected = state.prompts.some(
        (prompt) => Number(prompt.id) === selected && sectionKeyOf(prompt) === key
      );
      group.classList.toggle("pb-selected", hasSelected);
    });
  }

  function applySelection(id, content, negativeContent) {
    state.selectedId = id;
    if (textWidget) textWidget.value = content || "";
    if (negativeTextWidget) negativeTextWidget.value = negativeContent || "";
    if (idWidget) idWidget.value = id;
    updateSelectionUI();
    app.graph?.setDirtyCanvas(true, true);
  }

  function renderCategories() {
    const current = state.category || "";
    els.categoryLabel.textContent = current || "全部分类";

    const options = [
      { value: "", text: "全部分类" },
      ...state.categories.map((item) => ({
        value: item.category,
        text: `${item.category} (${item.count})`,
      })),
    ];

    els.categoryMenu.innerHTML = "";
    for (const option of options) {
      const item = document.createElement("div");
      item.className = "pb-filter-item";
      if (option.value === current) item.classList.add("pb-filter-item-active");
      item.textContent = option.text;
      item.title = option.text;
      item.addEventListener("click", () => {
        state.category = option.value;
        els.categoryMenu.hidden = true;
        loadAll();
      });
      els.categoryMenu.appendChild(item);
    }
  }

  const hoverPreview = document.createElement("div");
  hoverPreview.className = "pb-hover-preview";
  hoverPreview.hidden = true;
  document.body.appendChild(hoverPreview);

  function positionHoverPreview(event) {
    const pad = 16;
    const rect = hoverPreview.getBoundingClientRect();
    let left = event.clientX + pad;
    let top = event.clientY + pad;
    if (left + rect.width > window.innerWidth - 8) {
      left = event.clientX - rect.width - pad;
    }
    if (top + rect.height > window.innerHeight - 8) {
      top = event.clientY - rect.height - pad;
    }
    hoverPreview.style.left = `${Math.max(8, left)}px`;
    hoverPreview.style.top = `${Math.max(8, top)}px`;
  }

  function showHoverPreview(event, src) {
    if (!src) return;
    hoverPreview.innerHTML = "";
    const big = document.createElement("img");
    big.src = src;
    big.alt = "缩略图大图";
    hoverPreview.appendChild(big);
    hoverPreview.hidden = false;
    positionHoverPreview(event);
  }

  function hideHoverPreview() {
    hoverPreview.hidden = true;
  }

  function attachThumbHover(img, src) {
    img.addEventListener("mouseenter", (event) => showHoverPreview(event, src));
    img.addEventListener("mousemove", positionHoverPreview);
    img.addEventListener("mouseleave", hideHoverPreview);
  }

  function buildTagChip(name, onRemove, draggable = false) {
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

  function favoriteTagName() {
    return state.tags.find((tag) => tag.favorite)?.name || "";
  }

  function renderTagFilter() {
    const selectedName = state.selectedTags[0] || "";
    els.tagLabel.textContent = selectedName
      ? selectedName === favoriteTagName()
        ? "收藏☆"
        : selectedName
      : "全部标签";

    els.tagMenu.innerHTML = "";
    if (!state.tags.length) {
      const empty = document.createElement("div");
      empty.className = "pb-filter-empty";
      empty.textContent = "暂无标签";
      els.tagMenu.appendChild(empty);
      return;
    }

    const favoriteTag = state.tags.find((tag) => tag.favorite);
    const normalTags = state.tags.filter((tag) => !tag.favorite);

    const appendItem = (tag) => {
      const item = document.createElement("div");
      item.className = "pb-filter-item";
      const active = state.selectedTags.includes(tag.name);
      if (active) {
        item.classList.add("pb-filter-item-active");
      }
      const label = tag.favorite ? "收藏☆" : tag.name;
      item.textContent = `${label} (${tag.count})`;
      item.title = item.textContent;
      item.addEventListener("click", (event) => {
        event.stopPropagation();
        state.selectedTags = active ? [] : [tag.name];
        els.tagMenu.hidden = true;
        renderTagFilter();
        loadAll();
      });
      els.tagMenu.appendChild(item);
    };

    const clear = document.createElement("div");
    clear.className = "pb-filter-item";
    clear.textContent = "清除标签筛选";
    clear.addEventListener("click", () => {
      state.selectedTags = [];
      els.tagMenu.hidden = true;
      renderTagFilter();
      loadAll();
    });
    els.tagMenu.appendChild(clear);

    if (favoriteTag) {
      appendItem(favoriteTag);
    }

    if (normalTags.length) {
      const separator = document.createElement("div");
      separator.className = "pb-filter-sep";
      els.tagMenu.appendChild(separator);

      for (const tag of normalTags) {
        appendItem(tag);
      }
    }
  }

  function renderSort() {
    const current =
      SORT_OPTIONS.find((option) => option.value === state.sort) ||
      SORT_OPTIONS[0];
    els.sortBtn.title = `排序：${current.label}`;

    els.sortMenu.innerHTML = "";
    for (const option of SORT_OPTIONS) {
      const item = document.createElement("div");
      item.className = "pb-filter-item";
      if (option.value === state.sort) item.classList.add("pb-filter-item-active");
      item.textContent = option.label;
      item.addEventListener("click", () => {
        state.sort = option.value;
        window.localStorage.setItem(SORT_KEY, option.value);
        els.sortMenu.hidden = true;
        renderSort();
        loadAll();
      });
      els.sortMenu.appendChild(item);
    }
  }

  function renderEditingTags() {
    els.tagChips.innerHTML = "";
    let draggingTag = null;

    for (const tag of state.editingTags) {
      const chip = buildTagChip(
        tag,
        (name) => {
          state.editingTags = state.editingTags.filter((item) => item !== name);
          renderEditingTags();
        },
        true
      );

      chip.addEventListener("dragstart", (event) => {
        draggingTag = tag;
        chip.classList.add("pb-chip-dragging");
        event.dataTransfer?.setData("text/plain", tag);
        if (event.dataTransfer) event.dataTransfer.effectAllowed = "move";
      });

      chip.addEventListener("dragend", () => {
        draggingTag = null;
        chip.classList.remove("pb-chip-dragging");
        els.tagChips
          .querySelectorAll(".pb-chip-drop")
          .forEach((item) => item.classList.remove("pb-chip-drop"));
      });

      chip.addEventListener("dragover", (event) => {
        if (!draggingTag || draggingTag === tag) return;
        event.preventDefault();
        if (event.dataTransfer) event.dataTransfer.dropEffect = "move";
        chip.classList.add("pb-chip-drop");
      });

      chip.addEventListener("dragleave", () => {
        chip.classList.remove("pb-chip-drop");
      });

      chip.addEventListener("drop", (event) => {
        chip.classList.remove("pb-chip-drop");
        if (!draggingTag || draggingTag === tag) return;
        event.preventDefault();
        const from = state.editingTags.indexOf(draggingTag);
        const to = state.editingTags.indexOf(tag);
        if (from < 0 || to < 0 || from === to) return;
        const [moved] = state.editingTags.splice(from, 1);
        state.editingTags.splice(to, 0, moved);
        draggingTag = null;
        renderEditingTags();
      });

      els.tagChips.appendChild(chip);
    }
  }

  function addEditingTag(raw) {
    const name = String(raw || "").trim().slice(0, 32);
    if (!name) return;
    if (!state.editingTags.some((tag) => tag.toLowerCase() === name.toLowerCase())) {
      state.editingTags.push(name);
    }
    els.inputTags.value = "";
    renderEditingTags();
  }

  function attachSuggestions(input, getOptions) {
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

    input.addEventListener("focus", render);
    input.addEventListener("input", render);
    input.addEventListener("blur", () => {
      window.setTimeout(() => {
        box.hidden = true;
      }, 100);
    });
  }

  attachSuggestions(els.inputCategory, () =>
    state.categories.map((item) => item.category)
  );
  attachSuggestions(els.inputGroup, () => {
    const typedCategory = els.inputCategory.value.trim();
    const groups = typedCategory
      ? state.groups.filter((group) => group.category === typedCategory)
      : state.groups;
    return groups.map((group) => ({
      value: group.name,
      label: typedCategory ? group.name : `${group.category} / ${group.name}`,
      onPick: () => {
        els.inputCategory.value = group.category;
        els.inputGroup.value = group.name;
      },
    }));
  });
  attachSuggestions(els.inputTags, () =>
    state.tags
      .filter((tag) => !tag.favorite)
      .map((tag) => ({
        value: tag.name,
        label: `${tag.name} (${tag.count})`,
        onPick: () => addEditingTag(tag.name),
      }))
  );

  els.inputTags.addEventListener("keydown", (event) => {
    if (event.key === "Enter" || event.key === "," || event.key === "，") {
      event.preventDefault();
      addEditingTag(els.inputTags.value);
      return;
    }
    if (event.key === "Backspace" && !els.inputTags.value && state.editingTags.length) {
      state.editingTags.pop();
      renderEditingTags();
    }
  });

  function buildCard(prompt) {
    const card = document.createElement("div");
    card.className = "pb-card";
    card.dataset.id = String(prompt.id);

    const thumb = document.createElement("div");
    thumb.className = "pb-thumb";
    const thumbSrc = resolveThumb(prompt.thumbnail);
    const initial = (prompt.title || prompt.content || "?").slice(0, 1);
    if (thumbSrc) {
      const img = document.createElement("img");
      img.src = thumbSrc;
      img.alt = prompt.title || "";
      img.loading = "lazy";
      img.addEventListener("error", () => {
        img.remove();
        thumb.textContent = initial;
      });
      attachThumbHover(img, thumbSrc);
      thumb.appendChild(img);
    } else {
      thumb.textContent = initial;
    }

    const info = document.createElement("div");
    info.className = "pb-info";

    const titleRow = document.createElement("div");
    titleRow.className = "pb-card-title-row";

    const title = document.createElement("div");
    title.className = "pb-card-title";
    title.textContent = prompt.title || "(无标题)";
    titleRow.appendChild(title);

    const favorite = Boolean(prompt.favorite);
    const favBtn = document.createElement("button");
    favBtn.type = "button";
    favBtn.className = `pb-fav-btn${favorite ? " pb-fav-active" : ""}`;
    favBtn.title = favorite ? "取消收藏" : "收藏";
    favBtn.textContent = favorite ? "★" : "☆";
    favBtn.addEventListener("click", async (event) => {
      event.stopPropagation();
      const next = !prompt.favorite;
      try {
        await requestJson(`${API_BASE}/prompts/${prompt.id}/favorite`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ favorite: next }),
        });
      } catch (error) {
        setStatus(`收藏失败：${error.message}`);
        return;
      }
      prompt.favorite = next;
      const favName = favoriteTagName();
      if (favName && state.selectedTags.includes(favName)) {
        await loadAll();
        return;
      }
      const favTag = state.tags.find((tag) => tag.favorite);
      if (favTag) {
        favTag.count = Math.max(
          0,
          (Number(favTag.count) || 0) + (next ? 1 : -1)
        );
        renderTagFilter();
      }
      favBtn.textContent = next ? "★" : "☆";
      favBtn.classList.toggle("pb-fav-active", next);
      favBtn.title = next ? "取消收藏" : "收藏";
    });
    titleRow.appendChild(favBtn);

    const content = document.createElement("div");
    content.className = "pb-card-content";
    content.textContent = prompt.content || "";

    info.append(titleRow, content);

    const negativeContent = String(prompt.negative_content || "").trim();
    if (negativeContent) {
      card.classList.add("pb-has-negative");
      const negative = document.createElement("div");
      negative.className = "pb-card-negative";
      negative.textContent = `负向：${negativeContent}`;
      info.appendChild(negative);
    }

    const tags = prompt.tags || [];
    if (tags.length) {
      const tagRow = document.createElement("div");
      tagRow.className = "pb-card-tags";
      for (const tag of tags.slice(0, 3)) {
        tagRow.appendChild(buildTagChip(tag));
      }
      if (tags.length > 3) {
        const more = document.createElement("span");
        more.className = "pb-chip pb-chip-more";
        more.textContent = `+${tags.length - 3}`;
        more.title = tags.slice(3).join("、");
        tagRow.appendChild(more);
      }
      info.appendChild(tagRow);
    }

    card.addEventListener("click", () =>
      applySelection(prompt.id, prompt.content, prompt.negative_content)
    );

    const actions = document.createElement("div");
    actions.className = "pb-card-actions";
    actions.append(
      makeButton("预览", "", () => openPreview(prompt)),
      makeButton("编辑", "", () => openEditor(prompt)),
      makeButton("删除", "pb-danger", () => removePrompt(prompt))
    );

    card.append(thumb, info, actions);
    card.dataset.signature = promptSignature(prompt);
    return card;
  }

  function buildSection(section) {
    const wrap = document.createElement("div");
    wrap.className = "pb-group";
    wrap.dataset.key = section.key;
    wrap._pbSection = section;

    const head = document.createElement("div");
    head.className = "pb-group-head";

    const arrow = document.createElement("span");
    arrow.className = "pb-group-arrow";
    arrow.textContent = state.collapsed.has(section.key) ? "▸" : "▾";

    const groupThumb = document.createElement("span");
    groupThumb.className = "pb-group-thumb";
    const group = state.groups.find((item) => item.id === section.groupId);
    const groupThumbSrc = resolveThumb(group?.thumbnail);
    const groupInitial = (section.title || "组").slice(0, 1);
    if (groupThumbSrc) {
      const img = document.createElement("img");
      img.src = groupThumbSrc;
      img.alt = section.title;
      img.loading = "lazy";
      img.addEventListener("error", () => {
        img.remove();
        groupThumb.textContent = groupInitial;
      });
      attachThumbHover(img, groupThumbSrc);
      groupThumb.appendChild(img);
    } else {
      groupThumb.textContent = groupInitial;
    }

    const name = document.createElement("span");
    name.className = "pb-group-name";
    name.textContent = section.title;

    const category = document.createElement("span");
    category.className = "pb-group-cat";
    category.textContent = section.category;

    const count = document.createElement("span");
    count.className = "pb-group-count";
    count.textContent = String(section.prompts.length);

    head.append(arrow, groupThumb, name, category, count);

    if (section.groupId) {
      const groupActions = document.createElement("div");
      groupActions.className = "pb-group-actions";
      groupActions.append(
        makeButton("编辑", "", () => openGroupEditor(section)),
        makeButton("删除", "pb-danger", () => removeGroup(section))
      );
      head.appendChild(groupActions);
    }

    const body = document.createElement("div");
    body.className = "pb-group-body";
    body.hidden = state.collapsed.has(section.key);

    const fillBody = () => {
      if (body.dataset.filled === "1") return;
      body.dataset.filled = "1";
      for (const prompt of wrap._pbSection.prompts) {
        body.appendChild(buildCard(prompt));
      }
    };

    if (!body.hidden) {
      fillBody();
    }

    head.addEventListener("click", () => {
      const collapsed = state.collapsed.has(section.key);
      if (collapsed) {
        state.collapsed.delete(section.key);
        fillBody();
      } else {
        state.collapsed.add(section.key);
      }
      body.hidden = !collapsed;
      arrow.textContent = collapsed ? "▾" : "▸";
    });

    wrap.append(head, body);
    return wrap;
  }

  function renderGroupThumbPreview() {
    els.groupThumbPreview.innerHTML = "";
    if (!state.groupThumbUrl) {
      els.groupThumbPreview.textContent = "无图";
      return;
    }
    const img = document.createElement("img");
    img.src = state.groupThumbUrl;
    img.alt = "分组缩略图预览";
    img.addEventListener("error", () => {
      els.groupThumbPreview.textContent = "失效";
    });
    els.groupThumbPreview.appendChild(img);
  }

  function openGroupEditor(section) {
    const group = state.groups.find((item) => item.id === section.groupId);
    state.editingGroupId = section.groupId;
    state.groupThumbUrl = resolveThumb(group?.thumbnail);
    els.groupNameInput.value = section.title;
    els.groupThumbUrl.value = state.groupThumbUrl;
    els.groupThumbFile.value = "";
    renderGroupThumbPreview();
    setStatus("");
    els.groupEditor.hidden = false;
    els.groupNameInput.focus();
  }

  function closeGroupEditor() {
    els.groupEditor.hidden = true;
    state.editingGroupId = null;
    state.groupThumbUrl = "";
    setStatus("");
  }

  async function uploadGroupThumbnail(file) {
    if (!file) return;

    const form = new FormData();
    form.append("file", file);
    setStatus("上传中…");

    try {
      const result = await requestJson(`${API_BASE}/upload`, {
        method: "POST",
        body: form,
      });
      state.groupThumbUrl = result.url || "";
      els.groupThumbUrl.value = state.groupThumbUrl;
      renderGroupThumbPreview();
      setStatus("");
    } catch (error) {
      setStatus(error.message);
    }
  }

  async function saveGroupEditor() {
    const name = els.groupNameInput.value.trim();
    if (!name) {
      setStatus("分组名称不能为空");
      return;
    }

    const groupId = state.editingGroupId;
    if (!groupId) return;

    els.groupSave.disabled = true;
    try {
      await requestJson(`${API_BASE}/groups/${groupId}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, thumbnail: state.groupThumbUrl }),
      });
      closeGroupEditor();
      await loadAll();
    } catch (error) {
      setStatus(error.message);
    } finally {
      els.groupSave.disabled = false;
    }
  }

  async function removeGroup(section) {
    const ok = await confirmDialog(
      `确定删除分组「${section.title}」？组内提示词会保留，但变为未分组。`,
      "删除"
    );
    if (!ok) return;

    try {
      await requestJson(`${API_BASE}/groups/${section.groupId}`, {
        method: "DELETE",
      });
      await loadAll();
    } catch (error) {
      setStatus(error.message);
    }
  }

  const sectionCache = new Map();

  function promptSignature(prompt) {
    return JSON.stringify([
      prompt.title,
      prompt.content,
      prompt.negative_content,
      prompt.thumbnail,
      prompt.favorite ? 1 : 0,
      prompt.group_id,
      prompt.category,
      prompt.group_name,
      prompt.tags,
    ]);
  }

  function sectionSignature(section) {
    const group = state.groups.find((item) => item.id === section.groupId);
    return [
      section.groupId,
      section.title,
      section.category,
      group?.thumbnail || "",
      section.prompts.map((prompt) => prompt.id).join(","),
    ].join("|");
  }

  function syncSectionCards(body, prompts) {
    const existing = new Map();
    body.querySelectorAll(".pb-card").forEach((card) => {
      existing.set(Number(card.dataset.id), card);
    });

    for (const prompt of prompts) {
      const signature = promptSignature(prompt);
      const card = existing.get(Number(prompt.id));
      if (card && card.dataset.signature === signature) {
        body.appendChild(card);
        existing.delete(Number(prompt.id));
        continue;
      }
      const next = buildCard(prompt);
      if (card) {
        card.replaceWith(next);
      } else {
        body.appendChild(next);
      }
      existing.delete(Number(prompt.id));
    }

    existing.forEach((card) => card.remove());
  }

  function updateSectionEntry(el, section) {
    const count = el.querySelector(".pb-group-count");
    if (count) count.textContent = String(section.prompts.length);

    const body = el.querySelector(".pb-group-body");
    if (!body || body.hidden || body.dataset.filled !== "1") return;
    syncSectionCards(body, section.prompts);
  }

  function renderList() {
    if (!state.prompts.length) {
      sectionCache.clear();
      els.list.innerHTML = "";
      const empty = document.createElement("div");
      empty.className = "pb-empty";
      empty.textContent =
        state.keyword || state.category || state.selectedTags.length
          ? "没有匹配的提示词"
          : "还没有提示词，点击右上角「+ 新增」开始保存";
      els.list.appendChild(empty);
      return;
    }

    const sections = new Map();
    for (const prompt of state.prompts) {
      const key = prompt.group_id
        ? `g${prompt.group_id}`
        : `u:${prompt.category || DEFAULT_CATEGORY}`;
      let section = sections.get(key);
      if (!section) {
        section = {
          key,
          groupId: prompt.group_id || 0,
          title: prompt.group_name || "未分组",
          category: prompt.category || DEFAULT_CATEGORY,
          prompts: [],
        };
        sections.set(key, section);
      }
      section.prompts.push(prompt);
    }

    const ordered = [...sections.values()];
    ordered.sort((a, b) => (a.groupId ? 0 : 1) - (b.groupId ? 0 : 1));

    const empty = els.list.querySelector(".pb-empty");
    if (empty) empty.remove();

    const keys = new Set(ordered.map((section) => section.key));
    for (const [key, entry] of sectionCache) {
      if (!keys.has(key)) {
        entry.el.remove();
        sectionCache.delete(key);
      }
    }

    for (const section of ordered) {
      const signature = sectionSignature(section);
      const entry = sectionCache.get(section.key);
      if (entry && entry.signature === signature) {
        entry.el._pbSection = section;
        updateSectionEntry(entry.el, section);
        els.list.appendChild(entry.el);
        continue;
      }

      const el = buildSection(section);
      if (entry) {
        entry.el.replaceWith(el);
      }
      sectionCache.set(section.key, { el, signature });
      els.list.appendChild(el);
    }

    updateSelectionUI();
  }

  function renderThumbPreview() {
    els.thumbPreview.innerHTML = "";
    if (!state.thumbUrl) {
      els.thumbPreview.textContent = "无图";
      return;
    }
    const img = document.createElement("img");
    img.src = state.thumbUrl;
    img.alt = "缩略图预览";
    img.addEventListener("error", () => {
      els.thumbPreview.textContent = "失效";
    });
    els.thumbPreview.appendChild(img);
  }

  function openEditor(prompt) {
    state.editingId = prompt ? prompt.id : null;
    state.thumbUrl = prompt ? resolveThumb(prompt.thumbnail) : "";
    els.editorTitle.textContent = prompt ? "编辑提示词" : "新增提示词";
    els.inputTitle.value = prompt?.title || "";
    els.inputCategory.value = prompt?.category || "";
    els.inputGroup.value = prompt?.group_name || "";
    state.editingTags = [...(prompt?.tags || [])];
    els.inputTags.value = "";
    renderEditingTags();
    els.inputPositive.value = prompt?.content || "";
    els.inputNegative.value = prompt?.negative_content || "";
    els.inputThumbUrl.value = state.thumbUrl;
    els.inputThumbFile.value = "";
    renderThumbPreview();
    setStatus("");
    els.editor.hidden = false;
    els.inputPositive.focus();
  }

  function closeEditor() {
    els.editor.hidden = true;
    state.editingId = null;
    state.thumbUrl = "";
    state.editingTags = [];
    renderEditingTags();
    setStatus("");
  }

  async function loadAll() {
    const params = new URLSearchParams();
    if (state.keyword) params.set("keyword", state.keyword);
    if (state.category) params.set("category", state.category);
    if (state.selectedTags.length) params.set("tags", state.selectedTags.join(","));
    if (state.sort) params.set("sort", state.sort);
    const query = params.toString();

    try {
      const [listResult, categoryResult, groupResult, tagResult] = await Promise.all([
        requestJson(`${API_BASE}/prompts${query ? `?${query}` : ""}`),
        requestJson(`${API_BASE}/categories`),
        requestJson(`${API_BASE}/groups`),
        requestJson(`${API_BASE}/tags`),
      ]);
      state.prompts = listResult.prompts || [];
      state.categories = categoryResult.categories || [];
      state.groups = groupResult.groups || [];
      state.tags = tagResult.tags || [];
      applyDefaultCollapse();
      setStatus("");
    } catch (error) {
      setStatus(`加载失败：${error.message}`);
      return;
    }

    renderCategories();
    renderTagFilter();
    renderList();
  }

  async function saveEditor() {
    const positive = els.inputPositive.value.trim();
    const negative = els.inputNegative.value.trim();
    if (!positive) {
      setStatus("正向提示词不能为空");
      return;
    }

    const payload = {
      title: els.inputTitle.value.trim(),
      category: els.inputCategory.value.trim(),
      group_name: els.inputGroup.value.trim(),
      content: positive,
      negative_content: negative,
      thumbnail: state.thumbUrl,
      tags: [...state.editingTags],
    };

    const editingId = state.editingId;
    const url = editingId ? `${API_BASE}/prompts/${editingId}` : `${API_BASE}/prompts`;
    const method = editingId ? "PUT" : "POST";

    els.save.disabled = true;
    try {
      const result = await requestJson(url, {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const saved = result.prompt;
      if (saved) {
        // 新增后自动选中该条目；编辑当前选中项时同步刷新输出
        if (!editingId || state.selectedId === saved.id) {
          applySelection(saved.id, saved.content, saved.negative_content);
        }
      }
      closeEditor();
      await loadAll();
      if (!editingId) locateSelected();
    } catch (error) {
      setStatus(error.message);
    } finally {
      els.save.disabled = false;
    }
  }

  async function uploadThumbnail(file) {
    if (!file) return;

    const form = new FormData();
    form.append("file", file);
    setStatus("上传中…");

    try {
      const result = await requestJson(`${API_BASE}/upload`, {
        method: "POST",
        body: form,
      });
      state.thumbUrl = result.url || "";
      els.inputThumbUrl.value = state.thumbUrl;
      renderThumbPreview();
      setStatus("");
    } catch (error) {
      setStatus(error.message);
    }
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

  function imageFileFromPaste(event) {
    for (const item of event.clipboardData?.items || []) {
      if (item.kind !== "file" || !item.type.startsWith("image/")) continue;
      const file = item.getAsFile();
      if (file) return clipboardImageFile(file, item.type);
    }
    return null;
  }

  async function removePrompt(prompt) {
    const name = (prompt.title || prompt.content || "").slice(0, 16);
    const ok = await confirmDialog(`确定删除提示词「${name}」？`, "删除");
    if (!ok) return;

    try {
      await requestJson(`${API_BASE}/prompts/${prompt.id}`, { method: "DELETE" });
      if (state.selectedId === prompt.id) applySelection(0, "", "");
      await loadAll();
    } catch (error) {
      setStatus(error.message);
    }
  }

  function formatSize(bytes) {
    const value = Number(bytes) || 0;
    if (value >= 1024 * 1024) {
      return `${(value / 1024 / 1024).toFixed(2)} MB`;
    }
    return `${(value / 1024).toFixed(1)} KB`;
  }

  function fillStatRows(container, rows) {
    container.innerHTML = "";
    if (!rows.length) {
      const empty = document.createElement("div");
      empty.className = "pb-stats-empty";
      empty.textContent = "暂无";
      container.appendChild(empty);
      return;
    }

    for (const row of rows) {
      const item = document.createElement("div");
      item.className = "pb-stat-row";
      const label = document.createElement("span");
      label.textContent = row.label;
      label.title = row.label;
      const value = document.createElement("span");
      value.textContent = row.value;
      item.append(label, value);
      container.appendChild(item);
    }
  }

  function renderStats(stats) {
    els.statsPrompts.textContent = String(stats.prompt_count ?? 0);
    els.statsCategories.textContent = String(stats.category_count ?? 0);
    els.statsGroups.textContent = String(stats.group_count ?? 0);
    els.statsTags.textContent = String(stats.tag_count ?? 0);
    els.statsFavorites.textContent = String(stats.favorite_count ?? 0);
    els.statsThumbs.textContent = `${stats.thumbnail_count ?? 0} 张 / ${formatSize(
      stats.thumbnail_bytes
    )}`;
    els.statsDb.textContent = formatSize(stats.db_bytes);
    els.statsOrphans.textContent = `${stats.orphan_count ?? 0} 张 / ${formatSize(
      stats.orphan_bytes
    )}`;

    fillStatRows(
      els.statsCatsList,
      (stats.categories || []).map((item) => ({
        label: item.category,
        value: String(item.count),
      }))
    );
    fillStatRows(
      els.statsGroupsList,
      (stats.groups || []).map((item) => ({
        label: `${item.category} / ${item.name}`,
        value: String(item.count),
      }))
    );
    fillStatRows(
      els.statsTagsList,
      (stats.tags || []).map((item) => ({
        label: item.name,
        value: String(item.count),
      }))
    );
  }

  function showStatsMessage(message, isError = false) {
    els.statsMessage.textContent = message || "";
    els.statsMessage.title = message || "";
    els.statsMessage.classList.toggle("pb-error", Boolean(message) && isError);
  }

  async function loadStats() {
    const stats = await requestJson(`${API_BASE}/stats`);
    renderStats(stats);
    return stats;
  }

  async function openStats() {
    els.stats.hidden = false;
    showStatsMessage("");
    try {
      await loadStats();
    } catch (error) {
      showStatsMessage(`加载失败：${error.message}`, true);
    }
  }

  function closeStats() {
    els.stats.hidden = true;
    showStatsMessage("");
  }

  function showPreviewMessage(message, isError = false) {
    els.previewMessage.textContent = message || "";
    els.previewMessage.title = message || "";
    els.previewMessage.classList.toggle("pb-error", Boolean(message) && isError);
  }

  function openPreview(prompt) {
    state.previewPrompt = prompt;
    els.previewTitle.textContent = prompt.title || "(无标题)";
    els.previewTags.innerHTML = "";
    for (const tag of prompt.tags || []) {
      els.previewTags.appendChild(buildTagChip(tag));
    }
    els.previewPositive.value = prompt.content || "";
    els.previewNegative.value = prompt.negative_content || "";
    showPreviewMessage("");
    els.preview.hidden = false;
  }

  function closePreview() {
    els.preview.hidden = true;
    state.previewPrompt = null;
    showPreviewMessage("");
  }

  async function copyPreviewText(element, label) {
    const text = element.value;
    if (!text.trim()) {
      showPreviewMessage(`${label}没有内容`, true);
      return;
    }

    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
      } else {
        element.select();
        document.execCommand("copy");
      }
      showPreviewMessage(`已复制${label}`);
    } catch (error) {
      showPreviewMessage("复制失败", true);
    }
  }

  async function savePreview() {
    const prompt = state.previewPrompt;
    if (!prompt) return;

    const positive = els.previewPositive.value.trim();
    const negative = els.previewNegative.value.trim();
    if (!positive) {
      showPreviewMessage("正向提示词不能为空", true);
      return;
    }

    els.previewSave.disabled = true;
    try {
      const result = await requestJson(`${API_BASE}/prompts/${prompt.id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: prompt.title,
          category: prompt.category,
          group_name: prompt.group_name || "",
          content: positive,
          negative_content: negative,
          thumbnail: prompt.thumbnail,
          tags: prompt.tags || [],
        }),
      });
      const saved = result.prompt;
      state.previewPrompt = saved;
      els.previewTitle.textContent = saved.title || "(无标题)";
      if (Number(state.selectedId) === saved.id) {
        applySelection(saved.id, saved.content, saved.negative_content);
      }
      showPreviewMessage("已保存");
      await loadAll();
    } catch (error) {
      showPreviewMessage(error.message, true);
    } finally {
      els.previewSave.disabled = false;
    }
  }

  function findSelectedCard() {
    const id = Number(state.selectedId) || 0;
    if (!id) return null;
    return els.list.querySelector(`.pb-card[data-id="${id}"]`);
  }

  async function locateSelected() {
    const id = Number(state.selectedId) || 0;
    if (!id) {
      return;
    }

    let prompt = state.prompts.find((item) => Number(item.id) === id);
    if (
      !prompt &&
      (state.keyword || state.category || state.selectedTags.length)
    ) {
      state.keyword = "";
      state.category = "";
      state.selectedTags = [];
      els.search.value = "";
      await loadAll();
      prompt = state.prompts.find((item) => Number(item.id) === id);
    }

    if (!prompt) {
      setStatus("当前提示词不在列表中");
      return;
    }

    if (state.collapsed.has(sectionKeyOf(prompt))) {
      const key = sectionKeyOf(prompt);
      const group = [...els.list.querySelectorAll(".pb-group")].find(
        (item) => item.dataset.key === key
      );
      const head = group?.querySelector(".pb-group-head");
      if (head) {
        head.click();
      } else {
        state.collapsed.delete(key);
        renderList();
      }
    }

    const card = findSelectedCard();
    if (!card) {
      setStatus("当前提示词不在列表中");
      return;
    }

    setStatus("");

    const listRect = els.list.getBoundingClientRect();
    const cardRect = card.getBoundingClientRect();
    els.list.scrollTop +=
      cardRect.top -
      listRect.top -
      (els.list.clientHeight - cardRect.height) / 2;

    card.classList.add("pb-locate");
    window.setTimeout(() => card.classList.remove("pb-locate"), 1200);
  }

  let searchTimer = null;
  els.search.addEventListener("input", () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      state.keyword = els.search.value.trim();
      loadAll();
    }, 250);
  });

  function closeFilterMenus(except = null) {
    for (const menu of [els.categoryMenu, els.tagMenu, els.sortMenu]) {
      if (menu !== except) menu.hidden = true;
    }
  }

  els.categoryBtn.addEventListener("click", (event) => {
    event.stopPropagation();
    closeFilterMenus(els.categoryMenu);
    els.categoryMenu.hidden = !els.categoryMenu.hidden;
  });

  els.tagBtn.addEventListener("click", (event) => {
    event.stopPropagation();
    closeFilterMenus(els.tagMenu);
    els.tagMenu.hidden = !els.tagMenu.hidden;
  });

  els.sortBtn.addEventListener("click", (event) => {
    event.stopPropagation();
    closeFilterMenus(els.sortMenu);
    els.sortMenu.hidden = !els.sortMenu.hidden;
  });

  document.addEventListener("click", (event) => {
    const filters = [
      [els.categoryBtn, els.categoryMenu],
      [els.tagBtn, els.tagMenu],
      [els.sortBtn, els.sortMenu],
    ];
    for (const [button, menu] of filters) {
      if (
        !menu.hidden &&
        !button.contains(event.target) &&
        !menu.contains(event.target)
      ) {
        menu.hidden = true;
      }
    }
  });

  root.addEventListener("click", (event) => {
    if (
      !els.categoryMenu.hidden &&
      !els.categoryBtn.contains(event.target) &&
      !els.categoryMenu.contains(event.target)
    ) {
      els.categoryMenu.hidden = true;
    }
    if (
      !els.tagMenu.hidden &&
      !els.tagBtn.contains(event.target) &&
      !els.tagMenu.contains(event.target)
    ) {
      els.tagMenu.hidden = true;
    }
    if (
      !els.sortMenu.hidden &&
      !els.sortBtn.contains(event.target) &&
      !els.sortMenu.contains(event.target)
    ) {
      els.sortMenu.hidden = true;
    }
  });

  els.inputCategory.addEventListener("input", () => {
    const value = els.inputGroup.value.trim();
    if (!value) return;
    const category = els.inputCategory.value.trim() || DEFAULT_CATEGORY;
    const matched = state.groups.some(
      (group) => group.name === value && group.category === category
    );
    const belongsOther = state.groups.some(
      (group) => group.name === value && group.category !== category
    );
    if (!matched && belongsOther) els.inputGroup.value = "";
  });

  els.locate.addEventListener("click", () => locateSelected());
  els.statsOpen.addEventListener("click", () => openStats());
  els.statsClose.addEventListener("click", closeStats);
  els.confirmCancel.addEventListener("click", () => closeConfirm(false));
  els.confirmOk.addEventListener("click", () => closeConfirm(true));
  els.confirm.addEventListener("click", (event) => {
    if (event.target === els.confirm) closeConfirm(false);
  });
  els.previewClose.addEventListener("click", closePreview);
  els.previewCopyPositive.addEventListener("click", () =>
    copyPreviewText(els.previewPositive, "正向提示词")
  );
  els.previewCopyNegative.addEventListener("click", () =>
    copyPreviewText(els.previewNegative, "负向提示词")
  );
  els.previewSave.addEventListener("click", () => savePreview());

  els.statsClean.addEventListener("click", async () => {
    const ok = await confirmDialog(
      "确定清理未被任何提示词或分组引用的缩略图？此操作不可撤销。",
      "清理"
    );
    if (!ok) return;

    els.statsClean.disabled = true;
    try {
      const result = await requestJson(`${API_BASE}/thumbnails/cleanup`, {
        method: "POST",
      });
      await loadStats();
      const parts = [];
      if (result.removed) {
        parts.push(
          `已清理 ${result.removed} 张图片，释放 ${formatSize(result.freed_bytes)}`
        );
      }
      if (result.deleted_groups) {
        parts.push(`删除 ${result.deleted_groups} 个空分组`);
      }
      if (result.cleared) {
        parts.push(`清空 ${result.cleared} 条失效引用`);
      }
      showStatsMessage(parts.length ? parts.join("；") : "没有需要清理的内容");
    } catch (error) {
      showStatsMessage(error.message, true);
    } finally {
      els.statsClean.disabled = false;
    }
  });
  els.add.addEventListener("click", () => openEditor(null));
  els.cancel.addEventListener("click", closeEditor);
  els.save.addEventListener("click", saveEditor);

  els.inputThumbUrl.addEventListener("input", () => {
    state.thumbUrl = els.inputThumbUrl.value.trim();
    renderThumbPreview();
  });

  els.inputThumbFile.addEventListener("change", () => {
    uploadThumbnail(els.inputThumbFile.files?.[0]);
  });

  els.thumbEdit.addEventListener("paste", (event) => {
    const file = imageFileFromPaste(event);
    if (!file) return;
    event.preventDefault();
    event.stopPropagation();
    uploadThumbnail(file);
  });

  els.groupCancel.addEventListener("click", closeGroupEditor);
  els.groupSave.addEventListener("click", saveGroupEditor);

  els.groupThumbUrl.addEventListener("input", () => {
    state.groupThumbUrl = els.groupThumbUrl.value.trim();
    renderGroupThumbPreview();
  });

  els.groupThumbFile.addEventListener("change", () => {
    uploadGroupThumbnail(els.groupThumbFile.files?.[0]);
  });

  els.groupThumbEdit.addEventListener("paste", (event) => {
    const file = imageFileFromPaste(event);
    if (!file) return;
    event.preventDefault();
    event.stopPropagation();
    uploadGroupThumbnail(file);
  });

  for (const eventName of [
    "wheel",
    "pointerdown",
    "mousedown",
    "dblclick",
    "contextmenu",
  ]) {
    root.addEventListener(eventName, (event) => event.stopPropagation());
  }

  root.addEventListener("keydown", (event) => {
    event.stopPropagation();
    if (event.key === "Escape") {
      if (!els.preview.hidden) {
        closePreview();
      } else if (!els.stats.hidden) {
        closeStats();
      } else if (!els.groupEditor.hidden) {
        closeGroupEditor();
      } else {
        closeEditor();
      }
    }
  });

  node.addDOMWidget("pb_panel", "pb_panel", root, {
    serialize: false,
    hideOnZoom: false,
    getMinHeight: () => 380,
    getMaxHeight: () => 100000,
    getHeight: () => Math.max(380, (node.size?.[1] ?? 560) - 96),
  });

  // 鼠标位于节点范围内时拦截滚轮，避免触发 ComfyUI 画布缩放，同时保留内部列表滚动
  function isPointerInsideNode(event) {
    const vueNode = root.closest("[data-node-id]");
    if (vueNode) {
      const rect = vueNode.getBoundingClientRect();
      return (
        event.clientX >= rect.left &&
        event.clientX <= rect.right &&
        event.clientY >= rect.top &&
        event.clientY <= rect.bottom
      );
    }
    const rect = root.getBoundingClientRect();
    const pad = 8;
    return (
      event.clientX >= rect.left - pad &&
      event.clientX <= rect.right + pad &&
      event.clientY >= rect.top - 40 &&
      event.clientY <= rect.bottom + pad
    );
  }

  function handleWheelCapture(event) {
    if (isPointerInsideNode(event)) {
      event.stopPropagation();
    }
  }

  window.addEventListener("wheel", handleWheelCapture, {
    capture: true,
    passive: true,
  });

  // 切换 Nodes 2.0 开关不会重建节点，用轻量轮询确保样式能及时切换
  syncPanelLayout();
  syncTheme();
  syncVueOffset();
  const layoutTimer = window.setInterval(() => {
    syncPanelLayout();
    syncDisabledState();
    syncTheme();
    syncVueOffset();
  }, 800);

  const originalOnRemoved = node.onRemoved;
  node.onRemoved = function () {
    window.removeEventListener("wheel", handleWheelCapture, true);
    window.clearInterval(layoutTimer);
    return originalOnRemoved?.apply(this, arguments);
  };

  const MIN_WIDTH = 640;

  if (!node.size || node.size[0] < MIN_WIDTH) {
    node.setSize([MIN_WIDTH, 560]);
  }

  node.onResize = function (size) {
    if (size[0] < MIN_WIDTH) size[0] = MIN_WIDTH;
  };

  const originalOnConfigure = node.onConfigure;
  node.onConfigure = function () {
    const result = originalOnConfigure?.apply(this, arguments);
    if (node.size && node.size[0] < MIN_WIDTH) {
      node.size[0] = MIN_WIDTH;
    }
    state.selectedId = Number(idWidget?.value || 0) || 0;
    if (
      state.prompts.length &&
      state.collapsedInitialized &&
      Number(state.selectedId) !== state.collapsedSelectedId
    ) {
      state.collapsedInitialized = false;
      applyDefaultCollapse();
      renderList();
    }
    updateSelectionUI();
    syncDisabledState();
    syncPanelLayout();
    return result;
  };

  const originalOnDrawForeground = node.onDrawForeground;
  node.onDrawForeground = function () {
    const result = originalOnDrawForeground?.apply(this, arguments);
    syncDisabledState();
    syncPanelLayout();
    return result;
  };

  renderThumbPreview();
  renderSort();
  syncDisabledState();
  syncPanelLayout();
  loadAll();
}

app.registerExtension({
  name: "PromptBox.Panel",
  async beforeRegisterNodeDef(nodeType, nodeData) {
    if (nodeData.name !== NODE_TYPE) return;

    const onNodeCreated = nodeType.prototype.onNodeCreated;
    nodeType.prototype.onNodeCreated = function () {
      const result = onNodeCreated?.apply(this, arguments);
      if (!this.__pbPanelReady) {
        this.__pbPanelReady = true;
        setupNode(this);
      }
      return result;
    };
  },
});
