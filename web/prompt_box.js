import { app } from "../../scripts/app.js";
import { api } from "../../scripts/api.js";

const NODE_TYPE = "PromptBox";
const API_BASE = "/prompt_box";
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
  hideWidget(textWidget);
  hideWidget(idWidget);

  const state = {
    keyword: "",
    category: "",
    prompts: [],
    categories: [],
    selectedId: Number(idWidget?.value || 0) || 0,
    editingId: null,
    thumbUrl: "",
  };

  const datalistId = `pb-category-list-${Math.random().toString(36).slice(2, 8)}`;

  const root = document.createElement("div");
  root.className = "pb-root";
  root.innerHTML = `
    <div class="pb-toolbar">
      <input class="pb-search" type="search" placeholder="搜索标题或内容…" />
      <select class="pb-category-filter"></select>
      <button class="pb-btn pb-refresh" type="button">刷新</button>
      <button class="pb-btn pb-primary pb-add" type="button">+ 新增</button>
    </div>
    <div class="pb-status"></div>
    <div class="pb-list"></div>
    <div class="pb-editor" hidden>
      <div class="pb-editor-head">
        <span class="pb-editor-title">新增提示词</span>
        <button class="pb-btn pb-editor-close" type="button">×</button>
      </div>
      <label class="pb-field">
        <span>标题</span>
        <input class="pb-input-title" type="text" placeholder="留空则自动截取内容" />
      </label>
      <label class="pb-field">
        <span>分类</span>
        <input class="pb-input-category" type="text" placeholder="如：人物 / 风景 / 风格" />
      </label>
      <datalist class="pb-category-list"></datalist>
      <label class="pb-field">
        <span>提示词内容</span>
        <textarea class="pb-input-content" rows="4" placeholder="输入提示词内容…"></textarea>
      </label>
      <label class="pb-field">
        <span>缩略图</span>
        <div class="pb-thumb-edit">
          <div class="pb-thumb-preview"></div>
          <input class="pb-input-thumb-url" type="text" placeholder="图片 URL，或选择下方文件上传" />
        </div>
        <input class="pb-input-thumb-file" type="file" accept="image/png,image/jpeg,image/webp,image/gif" />
      </label>
      <div class="pb-editor-actions">
        <button class="pb-btn pb-primary pb-save" type="button">保存</button>
        <button class="pb-btn pb-cancel" type="button">取消</button>
      </div>
    </div>
  `;

  root.querySelector(".pb-input-category").setAttribute("list", datalistId);
  root.querySelector(".pb-category-list").id = datalistId;

  const els = {
    search: root.querySelector(".pb-search"),
    categoryFilter: root.querySelector(".pb-category-filter"),
    refresh: root.querySelector(".pb-refresh"),
    add: root.querySelector(".pb-add"),
    status: root.querySelector(".pb-status"),
    list: root.querySelector(".pb-list"),
    editor: root.querySelector(".pb-editor"),
    editorTitle: root.querySelector(".pb-editor-title"),
    editorClose: root.querySelector(".pb-editor-close"),
    inputTitle: root.querySelector(".pb-input-title"),
    inputCategory: root.querySelector(".pb-input-category"),
    categoryList: root.querySelector(".pb-category-list"),
    inputContent: root.querySelector(".pb-input-content"),
    inputThumbUrl: root.querySelector(".pb-input-thumb-url"),
    inputThumbFile: root.querySelector(".pb-input-thumb-file"),
    thumbPreview: root.querySelector(".pb-thumb-preview"),
    save: root.querySelector(".pb-save"),
    cancel: root.querySelector(".pb-cancel"),
  };

  function setStatus(message) {
    els.status.textContent = message || "";
  }

  function updateSelectionUI() {
    const selected = Number(state.selectedId) || 0;
    els.list.querySelectorAll(".pb-card").forEach((card) => {
      card.classList.toggle("pb-selected", Number(card.dataset.id) === selected);
    });
  }

  function applySelection(id, content) {
    state.selectedId = id;
    if (textWidget) textWidget.value = content || "";
    if (idWidget) idWidget.value = id;
    updateSelectionUI();
    app.graph?.setDirtyCanvas(true, true);
  }

  function renderCategories() {
    els.categoryFilter.innerHTML = "";

    const all = document.createElement("option");
    all.value = "";
    all.textContent = "全部分类";
    els.categoryFilter.appendChild(all);

    for (const item of state.categories) {
      const option = document.createElement("option");
      option.value = item.category;
      option.textContent = `${item.category} (${item.count})`;
      els.categoryFilter.appendChild(option);
    }
    els.categoryFilter.value = state.category;

    els.categoryList.innerHTML = "";
    for (const item of state.categories) {
      const option = document.createElement("option");
      option.value = item.category;
      els.categoryList.appendChild(option);
    }
  }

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
      thumb.appendChild(img);
    } else {
      thumb.textContent = initial;
    }

    const info = document.createElement("div");
    info.className = "pb-info";

    const title = document.createElement("div");
    title.className = "pb-card-title";
    title.textContent = prompt.title || "(无标题)";
    title.title = prompt.title || "";

    const category = document.createElement("span");
    category.className = "pb-card-cat";
    category.textContent = prompt.category || "未分类";

    const content = document.createElement("div");
    content.className = "pb-card-content";
    content.textContent = prompt.content || "";
    content.title = prompt.content || "";

    info.append(title, category, content);

    card.title = "点击选中";
    card.addEventListener("click", () => applySelection(prompt.id, prompt.content));

    const actions = document.createElement("div");
    actions.className = "pb-card-actions";
    actions.append(
      makeButton("编辑", "", () => openEditor(prompt)),
      makeButton("删除", "pb-danger", () => removePrompt(prompt))
    );

    card.append(thumb, info, actions);
    return card;
  }

  function renderList() {
    els.list.innerHTML = "";

    if (!state.prompts.length) {
      const empty = document.createElement("div");
      empty.className = "pb-empty";
      empty.textContent =
        state.keyword || state.category
          ? "没有匹配的提示词"
          : "还没有提示词，点击右上角「+ 新增」开始保存";
      els.list.appendChild(empty);
      return;
    }

    const fragment = document.createDocumentFragment();
    for (const prompt of state.prompts) {
      fragment.appendChild(buildCard(prompt));
    }
    els.list.appendChild(fragment);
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
    els.inputContent.value = prompt?.content || "";
    els.inputThumbUrl.value = state.thumbUrl;
    els.inputThumbFile.value = "";
    renderThumbPreview();
    setStatus("");
    els.editor.hidden = false;
    els.inputContent.focus();
  }

  function closeEditor() {
    els.editor.hidden = true;
    state.editingId = null;
    state.thumbUrl = "";
    setStatus("");
  }

  async function loadAll() {
    const params = new URLSearchParams();
    if (state.keyword) params.set("keyword", state.keyword);
    if (state.category) params.set("category", state.category);
    const query = params.toString();

    try {
      const [listResult, categoryResult] = await Promise.all([
        requestJson(`${API_BASE}/prompts${query ? `?${query}` : ""}`),
        requestJson(`${API_BASE}/categories`),
      ]);
      state.prompts = listResult.prompts || [];
      state.categories = categoryResult.categories || [];
      setStatus("");
    } catch (error) {
      setStatus(`加载失败：${error.message}`);
      return;
    }

    renderCategories();
    renderList();
  }

  async function saveEditor() {
    const content = els.inputContent.value.trim();
    if (!content) {
      setStatus("提示词内容不能为空");
      return;
    }

    const payload = {
      title: els.inputTitle.value.trim(),
      category: els.inputCategory.value.trim(),
      content,
      thumbnail: state.thumbUrl,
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
      if (saved && state.selectedId === saved.id) {
        applySelection(saved.id, saved.content);
      }
      closeEditor();
      await loadAll();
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

  async function removePrompt(prompt) {
    const name = (prompt.title || prompt.content || "").slice(0, 16);
    if (!window.confirm(`确定删除提示词「${name}」？`)) return;

    try {
      await requestJson(`${API_BASE}/prompts/${prompt.id}`, { method: "DELETE" });
      if (state.selectedId === prompt.id) {
        applySelection(0, "");
      }
      await loadAll();
    } catch (error) {
      setStatus(error.message);
    }
  }

  let searchTimer = null;
  els.search.addEventListener("input", () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      state.keyword = els.search.value.trim();
      loadAll();
    }, 250);
  });

  els.categoryFilter.addEventListener("change", () => {
    state.category = els.categoryFilter.value;
    loadAll();
  });

  els.refresh.addEventListener("click", () => loadAll());
  els.add.addEventListener("click", () => openEditor(null));
  els.editorClose.addEventListener("click", closeEditor);
  els.cancel.addEventListener("click", closeEditor);
  els.save.addEventListener("click", saveEditor);

  els.inputThumbUrl.addEventListener("input", () => {
    state.thumbUrl = els.inputThumbUrl.value.trim();
    renderThumbPreview();
  });

  els.inputThumbFile.addEventListener("change", () => {
    uploadThumbnail(els.inputThumbFile.files?.[0]);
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
    if (event.key === "Escape") closeEditor();
  });

  node.addDOMWidget("pb_panel", "pb_panel", root, {
    serialize: false,
    hideOnZoom: false,
    getMinHeight: () => 380,
    getMaxHeight: () => 100000,
    getHeight: () => Math.max(380, (node.size?.[1] ?? 560) - 96),
  });

  if (!node.size || node.size[0] < 380) {
    node.setSize([440, 560]);
  }

  const originalOnConfigure = node.onConfigure;
  node.onConfigure = function () {
    const result = originalOnConfigure?.apply(this, arguments);
    state.selectedId = Number(idWidget?.value || 0) || 0;
    updateSelectionUI();
    return result;
  };

  renderThumbPreview();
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
