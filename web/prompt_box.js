import { app } from "../../scripts/app.js";
import { api as comfyApi } from "../../scripts/api.js";
import {
  getCategories,
  getGroups,
  getPrompt,
  getTags,
  listPrompts,
  setPromptThumbnail,
  uploadImage,
} from "./api.js";
import { createEditor } from "./editor.js";
import { createRenderer } from "./render.js";
import { PANEL_HTML, queryElements } from "./template.js";
import {
  DEFAULT_SORT,
  FONT_SIZE_KEY,
  LORA_POSITION_KEY,
  SORT_KEY,
  SORT_OPTIONS,
  THUMB_RATIO_KEY,
  AUTO_THUMB_KEY,
  ensureStyles,
  hideWidget,
} from "./utils.js";

const NODE_TYPE = "PromptBox";

const LIST_OUTPUT_NAMES = ["正向提示词list", "负向提示词list", "list长度"];

function isListOutputSlot(slot) {
  if (!slot) return false;
  const text = `${slot.name || ""} ${slot.label || ""} ${slot.localized_name || ""}`;
  return LIST_OUTPUT_NAMES.some((name) => text.includes(name)) || /list/i.test(text);
}

function snapshotOutputDef(slot) {
  const extra = {};
  for (const key of [
    "label",
    "localized_name",
    "tooltip",
    "shape",
    "color",
    "color_on",
    "color_off",
    "dir",
    "nameLocked",
  ]) {
    if (slot[key] !== undefined) extra[key] = slot[key];
  }
  return { name: slot.name, type: slot.type, extra };
}

// 所有节点实例共享一个布局同步定时器：轮询全局只有一个，主题探测每轮也只做一次
const layoutSyncTasks = new Set();
let layoutSyncTimer = 0;

function registerLayoutSync(task) {
  layoutSyncTasks.add(task);
  if (!layoutSyncTimer) {
    layoutSyncTimer = window.setInterval(() => {
      const light = detectLightTheme();
      for (const task of layoutSyncTasks) task(light);
    }, 800);
  }
}

function unregisterLayoutSync(task) {
  layoutSyncTasks.delete(task);
  if (!layoutSyncTasks.size && layoutSyncTimer) {
    window.clearInterval(layoutSyncTimer);
    layoutSyncTimer = 0;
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

function setupNode(node) {
  ensureStyles();

  const textWidget = node.widgets?.find((w) => w.name === "prompt_text");
  const idWidget = node.widgets?.find((w) => w.name === "selected_id");
  const negativeTextWidget = node.widgets?.find((w) => w.name === "negative_text");
  const loraPositionWidget = node.widgets?.find((w) => w.name === "lora_position");
  const listOutputsWidget = node.widgets?.find(
    (w) => w.name === "show_list_outputs"
  );
  hideWidget(textWidget);
  hideWidget(idWidget);
  hideWidget(negativeTextWidget);
  hideWidget(loraPositionWidget);
  // 借助 ComfyUI 原生“高级输入”开关控制 list 输出显隐：
  // 把一个始终隐藏的控件标为高级，Vue 节点底部会出现“显示高级输入”按钮，
  // 经典画布模式则在节点右键菜单出现“Show Advanced”项
  const advancedAnchor =
    loraPositionWidget || textWidget || idWidget || negativeTextWidget;
  if (advancedAnchor) advancedAnchor.advanced = true;

  const savedSort = window.localStorage.getItem(SORT_KEY);
  const savedFontSize = window.localStorage.getItem(FONT_SIZE_KEY) || "default";
  const savedThumbRatio = window.localStorage.getItem(THUMB_RATIO_KEY) || "1:1";
  // 默认开启：未显式设置过（null）视为开
  const savedAutoThumb = window.localStorage.getItem(AUTO_THUMB_KEY);
  const savedLoraPosition = window.localStorage.getItem(LORA_POSITION_KEY) || "开头";

  const state = {
    keyword: "",
    category: "",
    groupFilter: 0,
    sort: SORT_OPTIONS.some((option) => option.value === savedSort)
      ? savedSort
      : DEFAULT_SORT,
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
    mergeTargetId: null,
    editingTags: [],
    editingVariants: [],
    editingVariantIndex: 0,
    previewPrompt: null,
    previewVariants: [],
    previewVariantIndex: 0,
    fontSize: ["default", "md", "lg", "xl"].includes(savedFontSize)
      ? savedFontSize
      : "default",
    thumbRatio: ["1:1", "4:3", "3:2"].includes(savedThumbRatio)
      ? savedThumbRatio
      : "1:1",
    autoThumb: savedAutoThumb === null ? true : savedAutoThumb === "1",
    loraPosition: ["开头", "结尾"].includes(savedLoraPosition)
      ? savedLoraPosition
      : "开头",
  };

  // 记录两个 list 输出的原始定义，隐藏后可按原样恢复（保留显示名与列表形状）
  const currentOutputs = Array.isArray(node.outputs) ? node.outputs : [];
  const matchedListDefs = currentOutputs
    .filter(isListOutputSlot)
    .map(snapshotOutputDef);
  const listOutputDefs = matchedListDefs.length
    ? matchedListDefs
    : LIST_OUTPUT_NAMES.map((name) => ({
        name,
        type: name === "list长度" ? "INT" : "STRING",
        extra: { localized_name: name },
      }));

  const root = document.createElement("div");
  root.className = "pb-root";
  root.innerHTML = PANEL_HTML;

  const els = queryElements(root);

  // 拖动节点改变宽度（或字号/缩略图比例变化）时，按新宽度动态重排卡片标签；
  // rAF 节流，拖拽过程中每帧最多重排一次
  let tagRelayoutFrame = 0;
  function scheduleTagRelayout() {
    if (tagRelayoutFrame) return;
    tagRelayoutFrame = window.requestAnimationFrame(() => {
      tagRelayoutFrame = 0;
      ctx.relayoutTags?.();
    });
  }

  function applyFontSize(value) {
    const size = ["default", "md", "lg", "xl"].includes(value) ? value : "default";
    state.fontSize = size;
    root.classList.toggle("pb-font-md", size === "md");
    root.classList.toggle("pb-font-lg", size === "lg");
    root.classList.toggle("pb-font-xl", size === "xl");
    window.localStorage.setItem(FONT_SIZE_KEY, size);
    // 字号变了 chip 宽度跟着变，需要重排标签
    scheduleTagRelayout();
  }

  function applyThumbRatio(value) {
    const ratio = value === "4:3" || value === "3:2" ? value : "1:1";
    state.thumbRatio = ratio;
    root.classList.toggle("pb-thumb-43", ratio === "4:3");
    root.classList.toggle("pb-thumb-32", ratio === "3:2");
    window.localStorage.setItem(THUMB_RATIO_KEY, ratio);
    // 缩略图宽度变了信息区宽度跟着变，需要重排标签
    scheduleTagRelayout();
  }

  function applyAutoThumb(value) {
    state.autoThumb = Boolean(value);
    window.localStorage.setItem(AUTO_THUMB_KEY, state.autoThumb ? "1" : "0");
  }

  function applyLoraPosition(value) {
    const position = value === "结尾" ? "结尾" : "开头";
    state.loraPosition = position;
    window.localStorage.setItem(LORA_POSITION_KEY, position);
    // 位置通过隐藏控件传给后端节点执行时拼接
    if (loraPositionWidget) loraPositionWidget.value = position;
  }

  function isAlwaysShowAdvanced() {
    try {
      if (
        app.extensionManager?.setting?.get?.(
          "Comfy.Node.AlwaysShowAdvancedWidgets"
        )
      ) {
        return true;
      }
    } catch {}
    try {
      return Boolean(
        app.ui?.settings?.getSettingValue?.(
          "Comfy.Node.AlwaysShowAdvancedWidgets"
        )
      );
    } catch {
      return false;
    }
  }

  function readListOutputsEnabled() {
    if (!listOutputsWidget) return true;
    const value = listOutputsWidget.value;
    if (typeof value === "boolean") return value;
    if (value === "true" || value === "1") return true;
    if (value === "false" || value === "0") return false;
    return true;
  }

  function shouldShowListOutputs() {
    return readListOutputsEnabled();
  }

  // 切换“显示高级输入”会增删 list 输出插槽，插槽行高把面板顶边往下/往上推，
  // --pb-vue-offset 若等 800ms 轮询才刷新，底部会先错位再跳回（跳变）。
  // 插槽变更后预约一帧重测：rAF 时 Vue 已 flush、布局已稳定，量到的才是新位置。
  // 注意：下方 syncListOutputs 的初始调用发生得很早，此声明必须保持在它之前。
  let vueOffsetRaf = 0;
  function scheduleVueOffsetSync() {
    if (vueOffsetRaf) return;
    vueOffsetRaf = requestAnimationFrame(() => {
      vueOffsetRaf = 0;
      syncVueOffset();
    });
  }

  let graphEvents = null;

  function onGraphNodePropertyChanged(event) {
    const detail = event?.detail;
    if (!detail || detail.property !== "showAdvanced") return;
    if (String(detail.nodeId) !== String(node.id)) return;
    scheduleVueOffsetSync();
  }

  function syncGraphListener() {
    const events = node.graph?.events || null;
    if (events === graphEvents) return;
    if (graphEvents?.removeEventListener) {
      graphEvents.removeEventListener(
        "node:property:changed",
        onGraphNodePropertyChanged
      );
    }
    graphEvents = events;
    if (graphEvents?.addEventListener) {
      graphEvents.addEventListener(
        "node:property:changed",
        onGraphNodePropertyChanged
      );
    }
  }

  function syncListOutputs() {
    const outputs = Array.isArray(node.outputs) ? node.outputs : [];
    if (shouldShowListOutputs()) {
      const presentNames = new Set(
        outputs.filter(isListOutputSlot).map((slot) => slot.name)
      );
      let changed = false;
      for (const def of listOutputDefs) {
        if (presentNames.has(def.name)) continue;
        if (typeof node.addOutput === "function") {
          node.addOutput(def.name, def.type, { ...def.extra });
        } else {
          outputs.push({ name: def.name, type: def.type, ...def.extra });
        }
        changed = true;
      }
      if (changed) {
        node.setDirtyCanvas?.(true, true);
        app.graph?.setDirtyCanvas?.(true, true);
        scheduleVueOffsetSync();
      }
      return;
    }

    let changed = false;
    for (let i = outputs.length - 1; i >= 0; i -= 1) {
      if (!isListOutputSlot(outputs[i])) continue;
      if (typeof node.removeOutput === "function") {
        node.removeOutput(i);
      } else {
        outputs.splice(i, 1);
      }
      changed = true;
    }
    if (changed) {
      node.setDirtyCanvas?.(true, true);
      app.graph?.setDirtyCanvas?.(true, true);
      scheduleVueOffsetSync();
    }
  }

  // “列表输出”高级开关变化时同步输出插槽显隐
  if (listOutputsWidget) {
    const originalListOutputsCallback = listOutputsWidget.callback;
    listOutputsWidget.callback = function (...args) {
      const result = originalListOutputsCallback?.apply(this, args);
      syncListOutputs();
      return result;
    };
  }

  // 设置存在 localStorage 且按节点实例读入：一个节点改了设置，其余节点
  // 随共享布局轮询（800ms）跟随，无需刷新页面
  function syncSettingsFromStorage() {
    const font = window.localStorage.getItem(FONT_SIZE_KEY) || "default";
    if (font !== state.fontSize) applyFontSize(font);
    const ratio = window.localStorage.getItem(THUMB_RATIO_KEY) || "1:1";
    if (ratio !== state.thumbRatio) applyThumbRatio(ratio);
    const auto = window.localStorage.getItem(AUTO_THUMB_KEY);
    const autoThumb = auto === null ? true : auto === "1";
    if (autoThumb !== state.autoThumb) state.autoThumb = autoThumb;
    const lora = window.localStorage.getItem(LORA_POSITION_KEY) || "开头";
    if (lora !== state.loraPosition) applyLoraPosition(lora);
  }

  applyFontSize(state.fontSize);
  applyThumbRatio(state.thumbRatio);
  applyLoraPosition(state.loraPosition);
  syncListOutputs();

  const ctx = { state, els, root };
  const renderer = createRenderer(ctx);
  const editor = createEditor(ctx);
  Object.assign(ctx, renderer, editor);
  Object.assign(ctx, {
    setStatus,
    applySelection,
    loadAll,
    locateSelected,
    applyFontSize,
    applyThumbRatio,
    applyAutoThumb,
    applyLoraPosition,
  });

  // 观察列表宽度：拖动节点改变宽度时动态重排标签，
  // 观察 DOM 元素而非依赖 node.onResize，可同时覆盖经典画布与 Vue Nodes 两种模式
  const listResizeObserver = new ResizeObserver(scheduleTagRelayout);
  listResizeObserver.observe(els.list);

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

  function applySelection(id, content, negativeContent) {
    state.selectedId = id;
    if (textWidget) textWidget.value = content || "";
    if (negativeTextWidget) negativeTextWidget.value = negativeContent || "";
    if (idWidget) idWidget.value = id;
    ctx.updateSelectionUI();
    app.graph?.setDirtyCanvas(true, true);
  }

  // 并发触发的 loadAll 只认最后一次：旧请求的响应到达时直接丢弃，避免覆盖新数据
  let loadAllSeq = 0;

  async function loadAll() {
    const seq = ++loadAllSeq;
    let results;
    try {
      results = await Promise.all([
        listPrompts({
          keyword: state.keyword,
          category: state.category,
          tags: state.selectedTags,
          sort: state.sort,
          groupId: state.groupFilter,
        }),
        getCategories(),
        getGroups(),
        getTags(),
      ]);
    } catch (error) {
      if (seq === loadAllSeq) setStatus(`加载失败：${error.message}`);
      return;
    }
    if (seq !== loadAllSeq) return;

    const [listResult, categoryResult, groupResult, tagResult] = results;
    state.prompts = listResult.prompts || [];
    state.categories = categoryResult.categories || [];
    state.groups = groupResult.groups || [];
    state.tags = tagResult.tags || [];
    ctx.applyDefaultCollapse();
    setStatus("");

    ctx.renderGroupFilter();
    ctx.renderTagFilter();
    ctx.renderList();
    ctx.expandSelectedSection();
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

    ctx.expandSelectedSection();

    const card = findSelectedCard();
    if (!card) {
      setStatus("当前提示词不在列表中");
      return;
    }

    setStatus("");

    const listRect = els.list.getBoundingClientRect();
    const cardRect = card.getBoundingClientRect();
    // rect 是屏幕像素，随画布缩放失真；scrollTop 是布局像素。
    // 用 offsetHeight（不受 transform 影响）反推缩放比做校正，否则缩放级别下要点多次才能收敛到位
    const scale =
      (els.list.offsetHeight && listRect.height / els.list.offsetHeight) || 1;
    const delta = (cardRect.top - listRect.top) / scale;
    els.list.scrollTop +=
      delta - (els.list.clientHeight - card.offsetHeight) / 2;

    card.classList.add("pb-locate");
    window.setTimeout(() => card.classList.remove("pb-locate"), 1200);
  }

  // ---- 生成图自动回填缩略图 ----
  // 监听 ComfyUI 的 executed 事件：一批图生成完后自动回填缩略图
  // 普通输出模式只回填当前激活子项；连接了 list 输出时按子项顺序逐个回填
  const handledPromptIds = new Set();
  let backfillQueue = Promise.resolve();
  // list 模式下同一轮运行可能由循环/子图逐项触发多次 executed，
  // 只认首个保存节点（display_node 相同）的事件，避免多个保存节点重复回填
  let listRunPromptId = null;
  let listRunBaseNode = null;
  let listRunEventIndex = 0;

  function enqueueBackfill(task) {
    backfillQueue = backfillQueue.then(task).catch(() => {});
  }

  function slotHasConnection(slot, slotIndex) {
    if (typeof node.isOutputConnected === "function") {
      return node.isOutputConnected(slotIndex);
    }
    if (!slot) return false;
    const links = slot.links;
    if (Array.isArray(links)) return links.length > 0;
    if (links && typeof links === "object") {
      if (typeof links.size === "number") return links.size > 0;
      if (Object.keys(links).length > 0) return true;
    }
    if (slot.link != null) return true;
    const graphLinks = node.graph?.links;
    if (graphLinks && typeof graphLinks.values === "function") {
      for (const link of graphLinks.values()) {
        if (
          link &&
          Number(link.origin_id) === Number(node.id) &&
          Number(link.origin_slot) === slotIndex
        ) {
          return true;
        }
      }
    }
    return false;
  }

  function hasListOutputConnected() {
    const outputs = Array.isArray(node.outputs) ? node.outputs : [];
    for (let i = 0; i < outputs.length; i += 1) {
      if (isListOutputSlot(outputs[i]) && slotHasConnection(outputs[i], i)) {
        return true;
      }
    }
    return false;
  }

  async function uploadGeneratedImage(info) {
    const params = new URLSearchParams({
      filename: info.filename,
      subfolder: info.subfolder || "",
      type: info.type || "output",
    });
    const response = await comfyApi.fetchApi(`/view?${params}`);
    if (!response.ok) return "";
    const blob = await response.blob();
    const file = new File([blob], info.filename, {
      type: blob.type || "image/png",
    });
    const result = await uploadImage(file);
    return String(result?.url || "").trim();
  }

  async function backfillListThumbnails(
    targetId,
    prompt,
    images,
    expanded,
    eventIndex
  ) {
    const detail = (await getPrompt(targetId)).prompt;
    const variants = Array.isArray(detail?.variants) ? detail.variants : [];
    if (!variants.length) return;

    let activeChanged = false;
    if (expanded) {
      // 循环/子图展开时每个子项单独发一次 executed，事件顺序对应子项顺序；
      // 已有缩略图的子项直接跳过，不能把后面的图错填到它上面
      const index = eventIndex;
      if (index < 0 || index >= variants.length) return;
      if (String(variants[index]?.thumbnail || "").trim()) return;
      const url = await uploadGeneratedImage(images[0]);
      if (!url) return;
      const updated = await setPromptThumbnail(targetId, url, index);
      if (index === Number(prompt.active_index || 0)) {
        prompt.thumbnail = updated?.prompt?.thumbnail || url;
        activeChanged = true;
      }
    } else {
      // 单次 executed 包含整个列表的生成图，每个子项取对应批次的第 1 张；
      // 列表输出包含所有子项，映射按完整子项顺序计算，已有缩略图的跳过
      const step = Math.max(1, Math.floor(images.length / variants.length));
      for (let index = 0; index < variants.length; index += 1) {
        if (String(variants[index]?.thumbnail || "").trim()) continue;
        const info = images[index * step];
        if (!info) continue;
        const url = await uploadGeneratedImage(info);
        if (!url) continue;
        const updated = await setPromptThumbnail(targetId, url, index);
        if (index === Number(prompt.active_index || 0)) {
          prompt.thumbnail = updated?.prompt?.thumbnail || url;
          activeChanged = true;
        }
      }
    }
    if (activeChanged) ctx.renderList();
  }

  async function backfillSingleThumbnail(targetId, prompt, images) {
    if (String(prompt.thumbnail || "").trim()) return;
    const url = await uploadGeneratedImage(images[0]);
    if (!url) return;
    // 异步等待期间用户可能已手动设置了缩略图，回填前再确认一次
    if (String(prompt.thumbnail || "").trim()) return;

    const updated = await setPromptThumbnail(targetId, url);
    prompt.thumbnail = updated?.prompt?.thumbnail || url;
    ctx.renderList();
  }

  async function backfillThumbnail(images, info) {
    const targetId = Number(info.targetId) || 0;
    if (!targetId) return;
    // 本地列表里找不到（被筛选条件排除）时无法判断它有没有缩略图，保守跳过
    const prompt = state.prompts.find((item) => Number(item.id) === targetId);
    if (!prompt) return;
    const validImages = images.filter((item) => item && item.filename);
    if (!validImages.length) return;

    if (!info.listMode) {
      await backfillSingleThumbnail(targetId, prompt, validImages);
      return;
    }

    const promptId = info.promptId || "__default__";
    const rawNode = String(info.node || "");
    let baseNode = String(info.displayNode || rawNode);
    // 循环/子图展开节点形如 43.0.0.0_55，其基础保存节点是末尾的 55
    if (/^\d+(?:\.\d+)+_\d+$/.test(rawNode)) {
      baseNode = rawNode.slice(rawNode.lastIndexOf("_") + 1);
    }
    if (promptId !== listRunPromptId) {
      listRunPromptId = promptId;
      listRunBaseNode = baseNode;
      listRunEventIndex = 0;
    } else if (baseNode && listRunBaseNode && baseNode !== listRunBaseNode) {
      return;
    }
    let eventIndex = 0;
    if (info.expanded) {
      eventIndex = listRunEventIndex;
      listRunEventIndex += 1;
    }
    await backfillListThumbnails(
      targetId,
      prompt,
      validImages,
      info.expanded,
      eventIndex
    );
  }

  function onExecuted(event) {
    if (!state.autoThumb) return;
    // 节点被禁用或旁路时，其选中的提示词并未参与本次生成，不回填
    if (DISABLED_MODES.has(Number(node.mode) || 0)) return;
    const detail = event?.detail;
    // 动画类保存节点（如 VHS）的产物在 gifs 键下，结构同为 {filename, subfolder, type}
    const output = detail?.output || {};
    const images = output.images || output.gifs;
    if (!Array.isArray(images) || !images.length) return;
    const targetId = Number(state.selectedId) || 0;
    if (!targetId) return;
    const listMode = hasListOutputConnected();
    const promptId = detail.prompt_id;
    // 普通输出模式下同一次队列运行里多个保存节点会各发一次 executed，
    // 按 prompt_id 只处理首次；list 模式下循环/子图每项都会发一次，需要逐次处理
    if (!listMode && promptId) {
      if (handledPromptIds.has(promptId)) return;
      // 集合定期修剪，避免长时间运行无限增长
      if (handledPromptIds.size > 50) handledPromptIds.clear();
      handledPromptIds.add(promptId);
    }
    const nodeText = String(detail.node || "");
    const info = {
      listMode,
      targetId,
      promptId,
      node: detail.node,
      displayNode: detail.display_node,
      expanded: Boolean(
        nodeText &&
          ((detail.display_node &&
            nodeText !== String(detail.display_node)) ||
            /^\d+(?:\.\d+)+_\d+$/.test(nodeText))
      ),
    };
    enqueueBackfill(() => backfillThumbnail(images, info));
  }

  comfyApi.addEventListener("executed", onExecuted);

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

  function applyTheme(light) {
    root.classList.toggle("pb-light", light);
    renderer.hoverPreview.classList.toggle("pb-light", light);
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

  // 测量缓存：切换工作流标签时 Vue 节点会销毁重建（重挂载），新元素内部的
  // 底部按钮、插槽行、面板位置是分帧稳定的。若在未稳定的一帧测量并写回
  // （典型：按钮尚未渲染，offsetHeight 为 0），底部边距会先错后跳回。
  // lastFooterH 做粘性缓存——本节点的底部按钮常驻，没理由突然变 0；
  // lastNodeEl 用于识别重挂载，元素更换后预约两帧再重测，等布局稳定。
  let lastNodeEl = null;
  let lastFooterH = 0;
  let lastOffsetPx = 0;
  // --pb-node-h 只是首帧兜底（前端尚未提供 --node-height 时避免面板闪缩）。
  // 内联的 --pb-node-h 优先级高于样式表里的 var(--node-height) 缺省值，
  // 若在标签页隐藏期间（读不到 --node-height）写下它，切回时会盖住真实高度，
  // 面板矮一截、底部边距跳变，要等下次同步移除才恢复。
  // 所以一旦见过真实的 --node-height，就永远不再写兜底值。
  let sawComfyHeight = false;

  // 前端重挂载（切换工作流标签）时会重写面板元素的行内样式，实测
  // --pb-vue-offset / --pb-footer-h 被一并清掉，面板在下次重测前失去
  // 顶部/底部预留，表现为底部边距跳一下。MutationObserver 在同一任务的
  // 微任务阶段（浏览器下一次绘制之前）用缓存值补回，再预约完整重测兜底。
  // 我们自己写入变量也会触发回调，此时变量仍在，直接返回，不会循环。
  const styleObserver = new MutationObserver(() => {
    if (!root.classList.contains("pb-vue-node")) return;
    if (root.style.getPropertyValue("--pb-vue-offset")) return;
    if (lastOffsetPx) {
      root.style.setProperty("--pb-vue-offset", `${lastOffsetPx}px`);
    }
    root.style.setProperty("--pb-footer-h", `${lastFooterH}px`);
    scheduleVueOffsetSync();
  });
  styleObserver.observe(root, { attributes: true, attributeFilter: ["style"] });

  function syncVueOffset() {
    if (!root.classList.contains("pb-vue-node")) {
      root.style.removeProperty("--pb-node-h");
      root.style.removeProperty("--pb-footer-h");
      return;
    }

    const nodeEl = root.closest("[data-node-id]");

    // 首帧 ComfyUI 尚未提供 --node-height，先用节点实际高度兜底，避免面板先按最小高度绘制露出灰块
    const comfyHeight = nodeEl
      ? getComputedStyle(nodeEl).getPropertyValue("--node-height").trim()
      : "";
    if (comfyHeight) {
      sawComfyHeight = true;
      root.style.removeProperty("--pb-node-h");
    } else if (!sawComfyHeight && node.size?.[1]) {
      root.style.setProperty("--pb-node-h", `${node.size[1]}px`);
    }

    if (!nodeEl) return;

    // 节点元素更换 = 发生了重挂载（如切回工作流标签）：首帧布局未稳，
    // 预约两帧后重测；rAF 回调里元素已相同，不会重复预约
    if (nodeEl !== lastNodeEl) {
      lastNodeEl = nodeEl;
      requestAnimationFrame(() => requestAnimationFrame(() => syncVueOffset()));
    }

    // 原生“显示高级输入”按钮渲染在节点底部且 z-index 为负，
    // 按其高度给面板底部预留空间；旧版前端没有该按钮时保持 0。
    // 按钮暂时缺失/未渲染时沿用上次实测值，避免边距跳变
    const footer = nodeEl.querySelector('[data-part="node-footer"]');
    if (footer && footer.offsetHeight) lastFooterH = footer.offsetHeight;
    root.style.setProperty("--pb-footer-h", `${lastFooterH}px`);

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
    lastOffsetPx = offset;
    // 顶部偏移或底部按钮高度变化（含首次挂载、字号切换、高级输出切换）后，
    // 同步把节点高度补到新下限，避免面板 CSS min-height 向下侵入按钮区
    clampVueNodeHeight();
  }

  // 节点整体最小高度 = 面板顶部偏移 + 面板最小可用高(380，与 CSS
  // min-height 一致) + 底部按钮高。让节点下限与面板布局约束保持一致：
  // 手动拖到最小高度时，面板恰好 380、底部边距恰好一个按钮高；切换高级
  // 输入增删插槽后偏移增大，下限同步增大，节点被顶到新下限，底部边距
  // 两态一致。
  function vueMinNodeHeight() {
    if (!root.classList.contains("pb-vue-node")) return 0;
    const offset = parseFloat(root.style.getPropertyValue("--pb-vue-offset")) || 0;
    const footerH = parseFloat(root.style.getPropertyValue("--pb-footer-h")) || 0;
    // 首次测量完成前不施加限制，避免用错误初值钳制节点
    if (!offset) return 0;
    return offset + 380 + footerH;
  }

  // 插槽增删导致布局变化后（rAF 重测完偏移），把节点顶到新下限。
  // 只增不减：用户手动拖大的尺寸不受影响。
  function clampVueNodeHeight() {
    const minH = vueMinNodeHeight();
    if (!minH || !node.size || typeof node.setSize !== "function") return;
    if (node.size[1] < minH) {
      node.setSize([node.size[0], minH]);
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

  // 收起状态下用鼠标点击（典型场景：点原生 X 清空）时，若 focus 同步展开会把 X
  // 从鼠标下挪走导致清空点不中；先记 pending，等本次点击完成后再展开
  let searchExpandPending = false;
  // 自己跟踪焦点状态，不用 document.activeElement（Shadow DOM 下拿到的是宿主元素）
  let searchFocused = false;
  // 收起动画进行中若重新聚焦，用 token 作废挂起的收尾，避免展开态被误摘除
  let searchCollapseToken = 0;

  // 展开搜索框，右边缘刚好对齐排序按钮（随字号与节点宽度自适应）；
  // 展开态由 pb-expanded 类驱动，宽度从当前像素值平滑过渡到目标值
  function expandSearch() {
    searchCollapseToken += 1;
    const box = els.search.parentElement;
    const input = els.search;
    // 过渡起点：当前实际宽度（收起宽，或收起动画进行到一半的中间值）
    const from = input.offsetWidth || box.offsetWidth;
    box.classList.add("pb-expanded");
    const rootRect = root.getBoundingClientRect();
    const scale = root.offsetWidth ? rootRect.width / root.offsetWidth : 0;
    if (!scale) return;
    const boxRect = box.getBoundingClientRect();
    const sortRect = els.sortBtn.getBoundingClientRect();
    const target = Math.max((sortRect.right - boxRect.left) / scale, box.offsetWidth);
    if (Math.abs(target - from) < 1) {
      input.style.width = `${target}px`;
      return;
    }
    // 先固定到当前像素宽，强制 reflow 后再设目标宽，让 transition 接管中间过程
    input.style.width = `${from}px`;
    void input.offsetWidth;
    input.style.width = `${target}px`;
  }

  function collapseSearch() {
    searchExpandPending = false;
    const box = els.search.parentElement;
    const input = els.search;
    if (!box.classList.contains("pb-expanded")) return;
    const token = ++searchCollapseToken;
    // 先过渡到收起槽位的像素宽；结束后再摘除展开态，交还 CSS 的 100% 宽度
    input.style.width = `${box.offsetWidth}px`;
    const finish = () => {
      input.removeEventListener("transitionend", onEnd);
      if (token !== searchCollapseToken) return;
      box.classList.remove("pb-expanded");
      input.style.width = "";
    };
    const onEnd = (event) => {
      if (event.propertyName === "width") finish();
    };
    input.addEventListener("transitionend", onEnd);
    // 宽度没变化时不会触发 transitionend，用超时兜底
    window.setTimeout(finish, 260);
  }

  els.search.addEventListener("pointerdown", () => {
    if (!els.search.parentElement.classList.contains("pb-expanded")) {
      searchExpandPending = true;
    }
  });

  function finishSearchExpand() {
    if (!searchExpandPending) return;
    searchExpandPending = false;
    if (searchFocused) expandSearch();
  }

  // 多个事件兜底，任何一条事件链通路都能完成"点击结束后展开"
  window.addEventListener("pointerup", finishSearchExpand);
  window.addEventListener("pointercancel", finishSearchExpand);
  window.addEventListener("mouseup", finishSearchExpand);
  els.search.addEventListener("click", finishSearchExpand);

  els.search.addEventListener("focus", () => {
    searchFocused = true;
    // 键盘 Tab 聚焦立即展开；鼠标点击等本次点击完成后再展开
    if (!searchExpandPending) expandSearch();
  });
  els.search.addEventListener("blur", () => {
    searchFocused = false;
    collapseSearch();
  });

  function closeFilterMenus(except = null) {
    for (const menu of [els.groupFilterMenu, els.tagMenu, els.sortMenu]) {
      if (menu !== except) menu.hidden = true;
    }
  }

  const FILTERS = [
    [els.groupFilterBtn, els.groupFilterMenu],
    [els.tagBtn, els.tagMenu],
    [els.sortBtn, els.sortMenu],
  ];

  for (const [button, menu] of FILTERS) {
    button.addEventListener("click", (event) => {
      event.stopPropagation();
      closeFilterMenus(menu);
      menu.hidden = !menu.hidden;
    });
  }

  document.addEventListener("click", (event) => {
    for (const [button, menu] of FILTERS) {
      if (
        !menu.hidden &&
        !button.contains(event.target) &&
        !menu.contains(event.target)
      ) {
        menu.hidden = true;
      }
    }
  });

  editor.bindEvents();

  els.locate.addEventListener("click", () => locateSelected());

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
      // 确认框在最上层，优先关闭并视为取消，避免其 Promise 悬挂、下层面板先被关掉
      if (!els.confirm.hidden) {
        ctx.closeConfirm(false);
      } else if (!els.preview.hidden) {
        ctx.closePreview();
      } else if (!els.stats.hidden) {
        ctx.closeStats();
      } else if (!els.groupEditor.hidden) {
        ctx.closeGroupEditor();
      } else {
        ctx.closeEditor();
      }
    }
  });

  node.addDOMWidget("pb_panel", "pb_panel", root, {
    serialize: false,
    hideOnZoom: false,
    getMinHeight: () => 380,
    getMaxHeight: () => 100000,
    // 节点尺寸未知时先按最小高度绘制，避免刷新恢复工作流时先撑高再缩回
    getHeight: () => Math.max(380, (node.size?.[1] ?? 0) - 96),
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

  // 切换 Nodes 2.0 开关不会重建节点，用轻量轮询确保样式能及时切换；
  // 多个节点实例共享同一个定时器，主题探测由调度器统一提供
  syncPanelLayout();
  applyTheme(detectLightTheme());
  syncVueOffset();
  // 控件挂载后标题栏高度才可测量，启动阶段逐帧校正，把首帧尺寸偏差压缩到 1~2 帧
  let vueSyncFrames = 0;
  function vueSyncBurst() {
    syncVueOffset();
    vueSyncFrames += 1;
    if (vueSyncFrames < 90) window.requestAnimationFrame(vueSyncBurst);
  }
  window.requestAnimationFrame(vueSyncBurst);
  const syncLayout = (light) => {
    syncPanelLayout();
    syncDisabledState();
    applyTheme(light);
    syncVueOffset();
    syncSettingsFromStorage();
    syncGraphListener();
    syncListOutputs();
  };
  registerLayoutSync(syncLayout);

  const originalOnRemoved = node.onRemoved;
  node.onRemoved = function () {
    comfyApi.removeEventListener("executed", onExecuted);
    window.removeEventListener("wheel", handleWheelCapture, true);
    window.removeEventListener("pointerup", finishSearchExpand);
    window.removeEventListener("pointercancel", finishSearchExpand);
    window.removeEventListener("mouseup", finishSearchExpand);
    if (graphEvents?.removeEventListener) {
      graphEvents.removeEventListener(
        "node:property:changed",
        onGraphNodePropertyChanged
      );
    }
    graphEvents = null;
    if (vueOffsetRaf) {
      cancelAnimationFrame(vueOffsetRaf);
      vueOffsetRaf = 0;
    }
    styleObserver.disconnect();
    unregisterLayoutSync(syncLayout);
    listResizeObserver.disconnect();
    // hoverPreview 挂在 document.body 上，不随节点一起移除，需要手动清理
    renderer.hoverPreview.remove();
    if (tagRelayoutFrame) {
      window.cancelAnimationFrame(tagRelayoutFrame);
      tagRelayoutFrame = 0;
    }
    return originalOnRemoved?.apply(this, arguments);
  };

  const MIN_WIDTH = 600;

  if (!node.size || node.size[0] < MIN_WIDTH) {
    node.setSize([MIN_WIDTH, 560]);
  }

  node.onResize = function (size) {
    if (size[0] < MIN_WIDTH) size[0] = MIN_WIDTH;
    // 高度下限与面板布局约束同步钳制：拖到最小高度时节点直接停住，
    // 不会出现先到位、随后又被撑高的跳变
    const minH = vueMinNodeHeight();
    if (minH && size[1] < minH) size[1] = minH;
  };

  const originalOnAdded = node.onAdded;
  node.onAdded = function () {
    const result = originalOnAdded?.apply(this, arguments);
    syncGraphListener();
    syncListOutputs();
    return result;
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
      ctx.applyDefaultCollapse();
      ctx.renderList();
    }
    ctx.updateSelectionUI();
    syncDisabledState();
    syncPanelLayout();
    syncVueOffset();
    syncGraphListener();
    syncListOutputs();
    return result;
  };

  const originalOnDrawForeground = node.onDrawForeground;
  node.onDrawForeground = function () {
    const result = originalOnDrawForeground?.apply(this, arguments);
    syncDisabledState();
    syncPanelLayout();
    return result;
  };

  ctx.renderSort();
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
