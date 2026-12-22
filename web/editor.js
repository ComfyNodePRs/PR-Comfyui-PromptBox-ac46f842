// 编辑器、预览、统计等浮层
import {
  cleanupThumbnails,
  createPrompt,
  deleteGroup,
  deletePrompt,
  getPrompt,
  getStats,
  getVersion,
  mergeGroup,
  updateGroup,
  updatePrompt,
  uploadImage,
} from "./api.js";
import {
  DEFAULT_CATEGORY,
  attachSuggestions,
  buildTagChip,
  formatSize,
  imageFileFromPaste,
  resolveThumb,
} from "./utils.js";

export function createEditor(ctx) {
  const { state, els } = ctx;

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

  // ---- 标签编辑 ----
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

  function renderImagePreview(container, url, alt) {
    container.innerHTML = "";
    // 空态统一标记，保证无图/失效时和“有图”一样占据 64×64 的可见区域
    const setEmpty = (text) => {
      container.classList.add("pb-thumb-empty");
      container.textContent = text;
    };
    if (!url) {
      setEmpty("无图");
      return;
    }
    container.classList.remove("pb-thumb-empty");
    const img = document.createElement("img");
    img.src = url;
    img.alt = alt;
    img.addEventListener("error", () => {
      container.classList.add("pb-thumb-empty");
      container.textContent = "失效";
    });
    container.appendChild(img);
  }

  // ---- 子项：一张卡片内的多组「子标题+正向+负向+缩略图」，共享标题/分类/分组/标签 ----
  const MAX_VARIANTS = 20;
  // 编辑中是否增删过子项：结构变了序号与已保存数据不再对应，切换选项卡时不立即同步卡片激活项
  let variantStructureDirty = false;

  // 把输入区当前内容写回正在编辑的子项（切 tab / 保存前调用）
  function flushVariantEdit() {
    const variant = state.editingVariants[state.editingVariantIndex];
    if (!variant) return;
    variant.subtitle = els.inputSubtitle.value;
    variant.content = els.inputPositive.value;
    variant.negative = els.inputNegative.value;
    variant.thumbnail = state.thumbUrl;
  }

  function loadVariantEdit() {
    const variant = state.editingVariants[state.editingVariantIndex];
    els.inputSubtitle.value = variant?.subtitle || "";
    els.inputPositive.value = variant?.content || "";
    els.inputNegative.value = variant?.negative || "";
    state.thumbUrl = variant?.thumbnail || "";
    els.inputThumbUrl.value = state.thumbUrl;
    els.inputThumbFile.value = "";
    renderThumbPreview();
  }

  // 子项标签文字：有子标题显示子标题，否则退化为序号
  function variantTabLabel(variant, index) {
    return (variant.subtitle || "").trim() || String(index + 1);
  }

  function variantTabTitle(variant, index) {
    const subtitle = (variant.subtitle || "").trim();
    const snippet = (variant.content || "").trim().slice(0, 50);
    if (subtitle && snippet) return `${subtitle}\n${snippet}`;
    return subtitle || snippet || `子项 ${index + 1}`;
  }

  function renderVariantTabs() {
    els.variantTabs.innerHTML = "";
    state.editingVariants.forEach((variant, index) => {
      const tab = document.createElement("button");
      tab.type = "button";
      tab.className = "pb-variant-tab";
      if (index === state.editingVariantIndex) {
        tab.classList.add("pb-variant-tab-active");
      }
      const tabLabel = document.createElement("span");
      tabLabel.className = "pb-variant-tab-label";
      tabLabel.textContent = variantTabLabel(variant, index);
      tab.appendChild(tabLabel);
      tab.title = variantTabTitle(variant, index);
      tab.addEventListener("click", () => switchVariant(index));
      // 只剩一个子项时不可删
      if (state.editingVariants.length > 1) {
        const close = document.createElement("span");
        close.className = "pb-variant-tab-close";
        close.textContent = "×";
        close.title = "删除此子项";
        close.addEventListener("click", (event) => {
          event.stopPropagation();
          removeVariant(index);
        });
        tab.appendChild(close);
      }
      els.variantTabs.appendChild(tab);
    });
    els.variantAdd.hidden = state.editingVariants.length >= MAX_VARIANTS;
  }

  function switchVariant(index) {
    if (index === state.editingVariantIndex) return;
    flushVariantEdit();
    state.editingVariantIndex = index;
    loadVariantEdit();
    renderVariantTabs();
    // 未改动子项结构时，编辑页选项卡切换同步为卡片的子项选项
    if (state.editingId && !variantStructureDirty) {
      ctx.activateVariant?.(state.editingId, index, "editor");
    }
  }

  // 卡片/预览切换激活子项时，同步编辑页选项卡
  function syncEditorVariant(promptId, index) {
    if (els.editor.hidden) return;
    if (Number(state.editingId) !== Number(promptId)) return;
    if (index === state.editingVariantIndex) return;
    if (index < 0 || index >= state.editingVariants.length) return;
    flushVariantEdit();
    state.editingVariantIndex = index;
    loadVariantEdit();
    renderVariantTabs();
  }

  function addVariant() {
    if (state.editingVariants.length >= MAX_VARIANTS) return;
    flushVariantEdit();
    state.editingVariants.push({
      subtitle: "",
      content: "",
      negative: "",
      thumbnail: "",
    });
    variantStructureDirty = true;
    state.editingVariantIndex = state.editingVariants.length - 1;
    loadVariantEdit();
    renderVariantTabs();
    els.inputSubtitle.focus();
  }

  async function removeVariant(index) {
    if (state.editingVariants.length <= 1) return;
    const label = variantTabLabel(state.editingVariants[index], index);
    const ok = await confirmDialog(`确定删除子项「${label}」？`, "删除");
    if (!ok) return;
    flushVariantEdit();
    state.editingVariants.splice(index, 1);
    variantStructureDirty = true;
    if (state.editingVariantIndex > index) {
      state.editingVariantIndex -= 1;
    } else if (state.editingVariantIndex >= state.editingVariants.length) {
      state.editingVariantIndex = state.editingVariants.length - 1;
    }
    loadVariantEdit();
    renderVariantTabs();
  }

  // ---- 提示词编辑器 ----
  function renderThumbPreview() {
    renderImagePreview(els.thumbPreview, state.thumbUrl, "缩略图预览");
    // 有图才显示移除按钮
    els.thumbClear.hidden = !state.thumbUrl;
  }

  function clearThumb() {
    state.thumbUrl = "";
    els.inputThumbUrl.value = "";
    els.inputThumbFile.value = "";
    renderThumbPreview();
  }

  async function openEditor(prompt) {
    state.editingId = prompt ? prompt.id : null;
    els.editorTitle.textContent = prompt ? "编辑提示词" : "新增提示词";
    els.inputTitle.value = prompt?.title || "";
    els.inputCategory.value = prompt?.category || "";
    els.inputGroup.value = prompt?.group_name || "";
    state.editingTags = [...(prompt?.tags || [])];
    els.inputTags.value = "";
    renderEditingTags();

    // 列表项只携带激活子项，编辑需要全量子项，拉详情；
    // 拉取失败时中止打开——若用单子项兜底，保存会把其他子项覆盖掉
    let detail = null;
    if (prompt) {
      try {
        detail = (await getPrompt(prompt.id)).prompt;
      } catch (error) {
        ctx.setStatus(`加载失败：${error.message}`);
        return;
      }
      if (!detail) {
        ctx.setStatus("提示词不存在");
        return;
      }
    }
    const variants = detail?.variants?.length
      ? detail.variants
      : [{ subtitle: "", content: "", negative_content: "", thumbnail: "" }];
    state.editingVariants = variants.map((item) => ({
      subtitle: item.subtitle || "",
      content: item.content || "",
      negative: item.negative_content || "",
      thumbnail: item.thumbnail || "",
    }));
    state.editingVariantIndex = Math.min(
      Math.max(0, detail?.active_index || 0),
      state.editingVariants.length - 1
    );
    variantStructureDirty = false;
    renderVariantTabs();
    loadVariantEdit();
    ctx.setStatus("");
    els.editor.hidden = false;
    els.inputPositive.focus();
  }

  function closeEditor() {
    els.editor.hidden = true;
    state.editingId = null;
    state.thumbUrl = "";
    state.editingTags = [];
    state.editingVariants = [];
    state.editingVariantIndex = 0;
    variantStructureDirty = false;
    renderEditingTags();
    ctx.setStatus("");
  }

  async function saveEditor() {
    flushVariantEdit();
    const variants = state.editingVariants.map((variant) => ({
      subtitle: variant.subtitle.trim(),
      content: variant.content.trim(),
      negative_content: variant.negative.trim(),
      thumbnail: variant.thumbnail,
    }));
    const emptyIndex = variants.findIndex((variant) => !variant.content);
    if (emptyIndex >= 0) {
      // 定位到缺内容的子项，让用户马上看到要补哪里
      state.editingVariantIndex = emptyIndex;
      loadVariantEdit();
      renderVariantTabs();
      ctx.setStatus(
        `子项「${variantTabLabel(variants[emptyIndex], emptyIndex)}」的正向提示词不能为空`
      );
      return;
    }

    const payload = {
      title: els.inputTitle.value.trim(),
      category: els.inputCategory.value.trim(),
      group_name: els.inputGroup.value.trim(),
      tags: [...state.editingTags],
      variants,
      active_index: state.editingVariantIndex,
    };

    const editingId = state.editingId;

    els.save.disabled = true;
    try {
      const result = editingId
        ? await updatePrompt(editingId, payload)
        : await createPrompt(payload);
      const saved = result.prompt;
      if (saved) {
        // 新增后自动选中该条目；编辑当前选中项时同步刷新输出（取激活子项内容）
        if (!editingId || state.selectedId === saved.id) {
          ctx.applySelection(saved.id, saved.content, saved.negative_content);
        }
      }
      closeEditor();
      await ctx.loadAll();
      if (!editingId) ctx.locateSelected();
    } catch (error) {
      ctx.setStatus(error.message);
    } finally {
      els.save.disabled = false;
    }
  }

  async function uploadThumb(file, apply) {
    if (!file) return;

    ctx.setStatus("上传中…");
    try {
      const result = await uploadImage(file);
      // apply 返回 true 表示它已自行处理状态提示（如回填了内嵌提示词）
      const handled = await apply(result.url || "", result);
      if (!handled) ctx.setStatus("");
    } catch (error) {
      ctx.setStatus(error.message);
    }
  }

  // 图片含内嵌提示词时回填正/负向内容；字段已有不同内容时先确认，避免静默覆盖
  async function applyEmbeddedPrompt(embedded) {
    if (!embedded) return false;
    const content = String(embedded.content || "").trim();
    const negative = String(embedded.negative_content || "").trim();
    if (!content && !negative) return false;

    const currentPositive = els.inputPositive.value.trim();
    const currentNegative = els.inputNegative.value.trim();
    const conflicts =
      (currentPositive && currentPositive !== content) ||
      (currentNegative && currentNegative !== negative);
    if (conflicts) {
      const ok = await confirmDialog(
        "图片中检测到内嵌提示词，是否覆盖当前正向/负向内容？",
        "覆盖"
      );
      if (!ok) {
        ctx.setStatus("");
        return true;
      }
    }
    els.inputPositive.value = content;
    els.inputNegative.value = negative;
    ctx.setStatus("");
    return true;
  }

  async function uploadThumbnail(file) {
    await uploadThumb(file, async (url, result) => {
      state.thumbUrl = url;
      els.inputThumbUrl.value = url;
      renderThumbPreview();
      return applyEmbeddedPrompt(result?.prompt);
    });
  }

  async function removePrompt(prompt) {
    const name = (prompt.title || prompt.content || "").slice(0, 16);
    const ok = await confirmDialog(`确定删除提示词「${name}」？`, "删除");
    if (!ok) return;

    try {
      await deletePrompt(prompt.id);
      if (state.selectedId === prompt.id) ctx.applySelection(0, "", "");
      await ctx.loadAll();
    } catch (error) {
      ctx.setStatus(error.message);
    }
  }

  // ---- 分组编辑器 ----
  function renderGroupThumbPreview() {
    renderImagePreview(els.groupThumbPreview, state.groupThumbUrl, "分组缩略图预览");
    // 有图才显示移除按钮
    els.groupThumbClear.hidden = !state.groupThumbUrl;
  }

  function clearGroupThumb() {
    state.groupThumbUrl = "";
    els.groupThumbUrl.value = "";
    els.groupThumbFile.value = "";
    renderGroupThumbPreview();
  }

  function openGroupEditor(section) {
    const group = state.groups.find((item) => item.id === section.groupId);
    state.editingGroupId = section.groupId;
    state.mergeTargetId = null;
    state.groupThumbUrl = resolveThumb(group?.thumbnail);
    els.groupCategoryInput.value = group?.category || section.category || "";
    els.groupNameInput.value = group?.name || section.title;
    els.groupThumbUrl.value = state.groupThumbUrl;
    els.groupThumbFile.value = "";
    renderGroupThumbPreview();
    ctx.setStatus("");
    els.groupEditor.hidden = false;
    els.groupNameInput.focus();
  }

  function closeGroupEditor() {
    els.groupEditor.hidden = true;
    state.editingGroupId = null;
    state.mergeTargetId = null;
    state.groupThumbUrl = "";
    ctx.setStatus("");
  }

  async function uploadGroupThumbnail(file) {
    await uploadThumb(file, (url) => {
      state.groupThumbUrl = url;
      els.groupThumbUrl.value = url;
      renderGroupThumbPreview();
    });
  }

  async function commitGroupEdit(action) {
    els.groupSave.disabled = true;
    try {
      await action();
      closeGroupEditor();
      await ctx.loadAll();
    } catch (error) {
      ctx.setStatus(error.message);
    } finally {
      els.groupSave.disabled = false;
    }
  }

  async function saveGroupEditor() {
    const groupId = state.editingGroupId;
    if (!groupId) return;

    const targetId = state.mergeTargetId;
    if (targetId && targetId !== groupId) {
      const source = state.groups.find((item) => item.id === groupId);
      const target = state.groups.find((item) => item.id === targetId);
      if (target) {
        const ok = await confirmDialog(
          `确定将分组「${source?.name || ""}」合并到「${target.name}」？` +
            "组内提示词会全部移到目标分组，原分组将被删除。",
          "合并"
        );
        if (!ok) return;
        await commitGroupEdit(() => mergeGroup(groupId, targetId));
        return;
      }
    }

    const name = els.groupNameInput.value.trim();
    if (!name) {
      ctx.setStatus("分组名称不能为空");
      return;
    }
    const category = els.groupCategoryInput.value.trim() || DEFAULT_CATEGORY;
    await commitGroupEdit(() =>
      updateGroup(groupId, { name, category, thumbnail: state.groupThumbUrl })
    );
  }

  async function removeGroup(section) {
    const ok = await confirmDialog(
      `确定删除分组「${section.title}」？组内提示词会保留，但变为未分组。`,
      "删除"
    );
    if (!ok) return;

    try {
      await deleteGroup(section.groupId);
      await ctx.loadAll();
    } catch (error) {
      ctx.setStatus(error.message);
    }
  }

  // ---- 预览 ----
  function showPreviewMessage(message, isError = false) {
    els.previewMessage.textContent = message || "";
    els.previewMessage.title = message || "";
    els.previewMessage.classList.toggle("pb-error", Boolean(message) && isError);
  }

  async function openPreview(prompt) {
    state.previewPrompt = prompt;
    els.previewTitle.textContent = prompt.title || "(无标题)";
    els.previewTags.innerHTML = "";
    for (const tag of prompt.tags || []) {
      els.previewTags.appendChild(buildTagChip(tag));
    }

    // 同编辑器：预览保存会全量覆盖子项，必须先拿到全量；失败则中止打开
    let detail = null;
    try {
      detail = (await getPrompt(prompt.id)).prompt;
    } catch (error) {
      showPreviewMessage(`加载失败：${error.message}`, true);
      return;
    }
    if (!detail?.variants?.length) {
      showPreviewMessage("提示词不存在", true);
      return;
    }
    state.previewVariants = detail.variants.map((item) => ({
      subtitle: item.subtitle || "",
      content: item.content || "",
      negative: item.negative_content || "",
      thumbnail: item.thumbnail || "",
    }));
    state.previewVariantIndex = Math.min(
      Math.max(0, detail.active_index || 0),
      state.previewVariants.length - 1
    );
    renderPreviewVariantTabs();
    loadPreviewVariant();
    showPreviewMessage("");
    els.preview.hidden = false;
  }

  function renderPreviewVariantTabs() {
    // 只有一个子项时不显示标签页，减少视觉噪音
    els.previewVariantBar.hidden = state.previewVariants.length <= 1;
    els.previewVariantTabs.innerHTML = "";
    state.previewVariants.forEach((variant, index) => {
      const tab = document.createElement("button");
      tab.type = "button";
      tab.className = "pb-variant-tab";
      if (index === state.previewVariantIndex) {
        tab.classList.add("pb-variant-tab-active");
      }
      const tabLabel = document.createElement("span");
      tabLabel.className = "pb-variant-tab-label";
      tabLabel.textContent = variantTabLabel(variant, index);
      tab.appendChild(tabLabel);
      tab.title = variantTabTitle(variant, index);
      tab.addEventListener("click", () => switchPreviewVariant(index));
      els.previewVariantTabs.appendChild(tab);
    });
  }

  function flushPreviewVariant() {
    const variant = state.previewVariants[state.previewVariantIndex];
    if (!variant) return;
    variant.content = els.previewPositive.value;
    variant.negative = els.previewNegative.value;
  }

  function loadPreviewVariant() {
    const variant = state.previewVariants[state.previewVariantIndex];
    els.previewPositive.value = variant?.content || "";
    els.previewNegative.value = variant?.negative || "";
  }

  function switchPreviewVariant(index) {
    if (index === state.previewVariantIndex) return;
    flushPreviewVariant();
    state.previewVariantIndex = index;
    loadPreviewVariant();
    renderPreviewVariantTabs();
    // 预览页选项卡切换同步为卡片的子项选项
    const prompt = state.previewPrompt;
    if (prompt?.id) ctx.activateVariant?.(prompt.id, index, "preview");
  }

  // 卡片/编辑页切换激活子项时，同步预览页选项卡
  function syncPreviewVariant(promptId, index) {
    if (els.preview.hidden) return;
    if (Number(state.previewPrompt?.id) !== Number(promptId)) return;
    if (index === state.previewVariantIndex) return;
    if (index < 0 || index >= state.previewVariants.length) return;
    flushPreviewVariant();
    state.previewVariantIndex = index;
    loadPreviewVariant();
    renderPreviewVariantTabs();
  }

  function closePreview() {
    els.preview.hidden = true;
    state.previewPrompt = null;
    state.previewVariants = [];
    state.previewVariantIndex = 0;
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
    if (!prompt || !state.previewVariants.length) return;

    flushPreviewVariant();
    const variants = state.previewVariants.map((variant) => ({
      subtitle: variant.subtitle.trim(),
      content: variant.content.trim(),
      negative_content: variant.negative.trim(),
      thumbnail: variant.thumbnail,
    }));
    const emptyIndex = variants.findIndex((variant) => !variant.content);
    if (emptyIndex >= 0) {
      state.previewVariantIndex = emptyIndex;
      loadPreviewVariant();
      renderPreviewVariantTabs();
      showPreviewMessage(
        `子项「${variantTabLabel(variants[emptyIndex], emptyIndex)}」的正向提示词不能为空`,
        true
      );
      return;
    }

    els.previewSave.disabled = true;
    try {
      // 预览打开期间列表可能已刷新（分组改名、缩略图自动回填等），state.prompts
      // 里的对象已是新引用；共享字段以最新数据为准，子项内容用编辑值
      const current =
        state.prompts.find((item) => Number(item.id) === Number(prompt.id)) ||
        prompt;
      const result = await updatePrompt(prompt.id, {
        title: current.title,
        category: current.category,
        group_name: current.group_name || "",
        tags: current.tags || [],
        variants,
        active_index: state.previewVariantIndex,
      });
      const saved = result.prompt;
      state.previewPrompt = saved;
      els.previewTitle.textContent = saved.title || "(无标题)";
      if (Number(state.selectedId) === saved.id) {
        ctx.applySelection(saved.id, saved.content, saved.negative_content);
      }
      showPreviewMessage("已保存");
      await ctx.loadAll();
    } catch (error) {
      showPreviewMessage(error.message, true);
    } finally {
      els.previewSave.disabled = false;
    }
  }

  // ---- 统计 ----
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
    const stats = await getStats();
    renderStats(stats);
    return stats;
  }

  function syncFontButtons() {
    const current = ctx.state.fontSize || "default";
    els.fontDefault.classList.toggle("pb-seg-btn-active", current === "default");
    els.fontMd.classList.toggle("pb-seg-btn-active", current === "md");
    els.fontLg.classList.toggle("pb-seg-btn-active", current === "lg");
    els.fontXl.classList.toggle("pb-seg-btn-active", current === "xl");
  }

  function syncThumbButtons() {
    const current = ctx.state.thumbRatio || "1:1";
    els.ratio11.classList.toggle("pb-seg-btn-active", current === "1:1");
    els.ratio43.classList.toggle("pb-seg-btn-active", current === "4:3");
    els.ratio32.classList.toggle("pb-seg-btn-active", current === "3:2");
  }

  function syncAutoThumbButtons() {
    const on = Boolean(ctx.state.autoThumb);
    els.autoThumbOn.classList.toggle("pb-seg-btn-active", on);
    els.autoThumbOff.classList.toggle("pb-seg-btn-active", !on);
  }

  function syncLoraButtons() {
    const current = ctx.state.loraPosition || "开头";
    els.loraStart.classList.toggle("pb-seg-btn-active", current === "开头");
    els.loraEnd.classList.toggle("pb-seg-btn-active", current === "结尾");
  }

  let aboutVersion = "";

  async function loadAboutVersion() {
    if (aboutVersion) return;
    try {
      const data = await getVersion();
      aboutVersion = data.version || "-";
      els.aboutVersion.textContent = aboutVersion;
    } catch {
      els.aboutVersion.textContent = "获取失败";
    }
  }

  function switchSettingsTab(tab) {
    const isStats = tab === "stats";
    const isAbout = tab === "about";
    els.statsTitle.textContent = isStats ? "统计" : isAbout ? "关于" : "设置";
    els.tabSettings.classList.toggle("pb-tab-active", tab === "settings");
    els.tabStats.classList.toggle("pb-tab-active", isStats);
    els.tabAbout.classList.toggle("pb-tab-active", isAbout);
    els.settingsBody.hidden = tab !== "settings";
    els.statsBody.hidden = !isStats;
    els.aboutBody.hidden = !isAbout;
    els.statsClean.hidden = !isStats;
    syncFontButtons();
    syncThumbButtons();
    syncAutoThumbButtons();
    syncLoraButtons();
    showStatsMessage("");
    if (isAbout) loadAboutVersion();
  }

  function openStats() {
    els.stats.hidden = false;
    switchSettingsTab("settings");
  }

  async function showStatsTab() {
    switchSettingsTab("stats");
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

  function categoryOptions() {
    return state.categories.map((item) => item.category);
  }

  function groupSuggestionOptions(typedCategory, { excludeId = 0, onPick } = {}) {
    const groups = typedCategory
      ? state.groups.filter((group) => group.category === typedCategory)
      : state.groups;
    return groups
      .filter((group) => group.id !== excludeId)
      .map((group) => ({
        value: group.name,
        label: typedCategory ? group.name : `${group.category} / ${group.name}`,
        onPick: onPick ? () => onPick(group) : undefined,
      }));
  }

  // ---- 事件绑定 ----
  function bindEvents() {
    attachSuggestions(els.inputCategory, categoryOptions);
    attachSuggestions(els.inputGroup, () =>
      groupSuggestionOptions(els.inputCategory.value.trim(), {
        onPick: (group) => {
          els.inputCategory.value = group.category;
          els.inputGroup.value = group.name;
        },
      })
    );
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

    els.statsOpen.addEventListener("click", () => openStats());
    els.statsClose.addEventListener("click", closeStats);
    els.tabSettings.addEventListener("click", () => switchSettingsTab("settings"));
    els.tabStats.addEventListener("click", () => showStatsTab());
    els.tabAbout.addEventListener("click", () => switchSettingsTab("about"));

    for (const [button, value] of [
      [els.fontDefault, "default"],
      [els.fontMd, "md"],
      [els.fontLg, "lg"],
      [els.fontXl, "xl"],
    ]) {
      button.addEventListener("click", () => {
        ctx.applyFontSize(value);
        syncFontButtons();
      });
    }

    for (const [button, value] of [
      [els.ratio11, "1:1"],
      [els.ratio43, "4:3"],
      [els.ratio32, "3:2"],
    ]) {
      button.addEventListener("click", () => {
        ctx.applyThumbRatio(value);
        syncThumbButtons();
      });
    }

    for (const [button, value] of [
      [els.autoThumbOn, true],
      [els.autoThumbOff, false],
    ]) {
      button.addEventListener("click", () => {
        ctx.applyAutoThumb(value);
        syncAutoThumbButtons();
      });
    }

    for (const [button, value] of [
      [els.loraStart, "开头"],
      [els.loraEnd, "结尾"],
    ]) {
      button.addEventListener("click", () => {
        ctx.applyLoraPosition(value);
        syncLoraButtons();
      });
    }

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
        const result = await cleanupThumbnails();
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
    els.variantAdd.addEventListener("click", addVariant);
    // 子标题输入时实时刷新当前标签页文字（无需等切换/保存）
    els.inputSubtitle.addEventListener("input", () => {
      const variant = state.editingVariants[state.editingVariantIndex];
      if (!variant) return;
      variant.subtitle = els.inputSubtitle.value;
      renderVariantTabs();
    });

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

    els.thumbClear.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      clearThumb();
    });

    attachSuggestions(els.groupCategoryInput, categoryOptions);
    attachSuggestions(els.groupNameInput, () =>
      groupSuggestionOptions(els.groupCategoryInput.value.trim(), {
        excludeId: state.editingGroupId,
        onPick: (group) => {
          state.mergeTargetId = group.id;
          els.groupCategoryInput.value = group.category;
          els.groupNameInput.value = group.name;
        },
      })
    );
    // 选中合并目标后，任一字段内容与目标不一致即取消合并意图；
    // 用值比较而不是标志位，避免吞掉用户拣选后的第一次真实输入
    [els.groupCategoryInput, els.groupNameInput].forEach((el) => {
      el.addEventListener("input", () => {
        const target = state.groups.find((g) => g.id === state.mergeTargetId);
        if (!target) {
          state.mergeTargetId = null;
          return;
        }
        if (
          els.groupNameInput.value.trim() !== target.name ||
          els.groupCategoryInput.value.trim() !== target.category
        ) {
          state.mergeTargetId = null;
        }
      });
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

    els.groupThumbClear.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      clearGroupThumb();
    });
  }

  return {
    confirmDialog,
    closeConfirm,
    openEditor,
    closeEditor,
    saveEditor,
    syncEditorVariant,
    uploadThumbnail,
    removePrompt,
    openGroupEditor,
    closeGroupEditor,
    saveGroupEditor,
    removeGroup,
    openPreview,
    closePreview,
    syncPreviewVariant,
    openStats,
    closeStats,
    bindEvents,
  };
}
