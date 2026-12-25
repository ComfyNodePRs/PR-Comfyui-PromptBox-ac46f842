// 列表与筛选渲染
import { setPromptActive, setPromptFavorite } from "./api.js";
import {
  DEFAULT_CATEGORY,
  DEFAULT_SORT,
  SORT_KEY,
  SORT_OPTIONS,
  buildTagChip,
  makeButton,
  resolveThumb,
  sectionKeyOf,
} from "./utils.js";

export function createRenderer(ctx) {
  const { state, els } = ctx;

  const sectionCache = new Map();

  // Canvas 文本测量 + pb-root 变量缓存（不依赖 measureEl，不会被 body 上缺失的 CSS 变量坑）
  const _canvas = document.createElement("canvas");
  const _mctx = _canvas.getContext("2d");

  let _fontScale = 1;
  let _thumbW = 100;
  let _actionsWidth = 80;

  // 读 computed style 有开销，只在渲染入口（renderList / relayoutTags）调用一次，
  // 构建卡片时直接用缓存值，避免每张卡片都 getComputedStyle
  function refreshMetrics() {
    const root = els.list.closest(".pb-root") || document.querySelector(".pb-root");
    if (!root) return;
    const cs = getComputedStyle(root);
    // chipWidth 只用于卡片标签，读卡片专属比例（特大档位下与全局比例不同）
    _fontScale =
      parseFloat(cs.getPropertyValue("--pb-card-font-scale")) ||
      parseFloat(cs.getPropertyValue("--pb-font-scale")) ||
      1;
    const tw = cs.getPropertyValue("--pb-thumb-w");
    _thumbW = parseInt(tw, 10) || 100;
  }

  function textWidth(text, fontSize = 12) {
    _mctx.font = `${fontSize}px system-ui, -apple-system, "Segoe UI", sans-serif`;
    return _mctx.measureText(String(text)).width;
  }

  // 标签会跨卡片重复出现，按 字号|文本 缓存宽度，拖动 resize 高频重排时避免重复测量
  const _chipWidthCache = new Map();

  function chipWidth(name) {
    // .pb-chip padding: 1px 6px → 左右各 6px = +12
    const key = `${_fontScale}|${name}`;
    let width = _chipWidthCache.get(key);
    if (width === undefined) {
      width = textWidth(name, 12 * _fontScale) + 12;
      _chipWidthCache.set(key, width);
    }
    return width;
  }

  function getInfoWidth() {
    const sampleCard = els.list.querySelector(".pb-card");
    if (sampleCard) {
      const info = sampleCard.querySelector(".pb-info");
      if (info && info.clientWidth > 0) return info.clientWidth;
    }
    // 没已渲染 card 时估算：pb-root padding 10*2 + card padding 6*2 + thumb + grid gap(8+12) + actions 80
    const listW = els.list.clientWidth || 600;
    const thumb = _thumbW;
    return listW - 12 - (listW >= 600 ? 80 : 60) - thumb;
  }

  // 按可用宽度给一行标签排布 chip，放不下的折叠为 +N
  function layoutTagRow(tagRow, tags, infoW) {
    const GAP = 4;

    // 先算：不放 plus 的情况下，所有 chip 能不能一行放下
    let totalAll = 0;
    for (const tag of tags) {
      totalAll += chipWidth(tag);
    }
    totalAll += (tags.length - 1) * GAP; // N 个 chip 有 (N-1) 个 gap

    let shownCount = tags.length;
    let hiddenCount = 0;

    if (totalAll > infoW) {
      // 必须截断。先保守用 "+88" 预留空间算 shownCount
      const plusMaxW = chipWidth("+88");
      shownCount = 0;
      let sumW = 0;
      for (const tag of tags) {
        const w = chipWidth(tag);
        const nextCount = shownCount + 1;
        // 占位 = ΣchipW + nextCount*gap(chip间) + gap(chip-plus) + plusW
        const need = sumW + w + nextCount * GAP + plusMaxW;
        if (need > infoW) break;
        sumW += w;
        shownCount = nextCount;
      }

      // 真实 "+N" 可能比 "+88" 窄，再试能不能多塞一个
      const realPlusW = chipWidth(`+${tags.length - shownCount}`);
      if (realPlusW < plusMaxW) {
        for (let i = shownCount; i < tags.length; i++) {
          const w = chipWidth(tags[i]);
          const nextCount = shownCount + 1;
          const need = sumW + w + nextCount * GAP + realPlusW;
          if (need > infoW) break;
          sumW += w;
          shownCount = nextCount;
        }
      }
      hiddenCount = tags.length - shownCount;
    }

    // 排布结果没变就不碰 DOM，拖动 resize 高频调用时保持轻量
    const layoutKey = `${shownCount}/${hiddenCount}`;
    if (tagRow._pbLayoutKey === layoutKey) return;
    tagRow._pbLayoutKey = layoutKey;

    tagRow.innerHTML = "";
    for (let i = 0; i < shownCount; i++) {
      tagRow.appendChild(buildTagChip(tags[i]));
    }
    if (hiddenCount > 0) {
      const plusChip = document.createElement("span");
      plusChip.className = "pb-chip pb-chip-more";
      plusChip.textContent = `+${hiddenCount}`;
      plusChip.title = tags.slice(shownCount).join("、");
      tagRow.appendChild(plusChip);
    }
  }

  // 节点宽度变化后，按真实宽度重排所有可见卡片的标签行（+N 随宽度动态调整）
  function relayoutTags() {
    refreshMetrics();
    let sharedW = -1;
    for (const row of els.list.querySelectorAll(".pb-card-tags")) {
      // 折叠分组内的行不可见，等分组展开时再排
      if (!row._pbTags || row.offsetParent === null) continue;
      // 所有卡片等宽，标签行被拉伸铺满 .pb-info，量一次即可复用
      if (sharedW < 0) sharedW = row.clientWidth || getInfoWidth();
      layoutTagRow(row, row._pbTags, sharedW);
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

  function favoriteTagName() {
    return state.tags.find((tag) => tag.favorite)?.name || "";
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
    state.collapsed = new Set([...keys].filter((key) => key !== selectedKey));
  }

  function updateSelectionUI() {
    const selected = Number(state.selectedId) || 0;
    // 只算一次选中项所在分组，避免每个分组都全量扫描 prompts（O(G×P) → O(P+G)）
    const selectedPrompt = selected
      ? state.prompts.find((prompt) => Number(prompt.id) === selected)
      : null;
    const selectedKey = selectedPrompt ? sectionKeyOf(selectedPrompt) : "";

    els.list.querySelectorAll(".pb-card").forEach((card) => {
      card.classList.toggle("pb-selected", Number(card.dataset.id) === selected);
    });
    els.list.querySelectorAll(".pb-group").forEach((group) => {
      group.classList.toggle("pb-selected", group.dataset.key === selectedKey);
    });
  }

  function expandSelectedSection() {
    const id = Number(state.selectedId) || 0;
    if (!id) return;
    const prompt = state.prompts.find((item) => Number(item.id) === id);
    if (!prompt) return;
    const key = sectionKeyOf(prompt);
    if (!state.collapsed.has(key)) return;
    const group = [...els.list.querySelectorAll(".pb-group")].find(
      (item) => item.dataset.key === key
    );
    const head = group?.querySelector(".pb-group-head");
    if (head) {
      head.click();
    } else {
      state.collapsed.delete(key);
      ctx.renderList();
    }
  }

  function renderFilterMenu(menu, options, activeValue, onPick) {
    menu.innerHTML = "";
    for (const option of options) {
      const item = document.createElement("div");
      item.className = "pb-filter-item";
      if (option.value === activeValue) item.classList.add("pb-filter-item-active");
      const text = option.text || option.label;
      item.textContent = text;
      item.title = text;
      item.addEventListener("click", () => {
        onPick(option);
        menu.hidden = true;
      });
      menu.appendChild(item);
    }
  }

  function renderGroupFilter() {
    const groupId = Number(state.groupFilter) || 0;
    const selectedGroup = state.groups.find((group) => group.id === groupId);
    // 原分组已被删除/合并时自动回到全部分组
    if (groupId && !selectedGroup) {
      state.groupFilter = 0;
      ctx.loadAll();
      return;
    }

    // 按分类归组，分类顺序跟随后端分类列表，其余分类排在最后
    const groupsByCategory = new Map();
    for (const group of state.groups) {
      if (!groupsByCategory.has(group.category)) {
        groupsByCategory.set(group.category, []);
      }
      groupsByCategory.get(group.category).push(group);
    }
    const categoryOrder = state.categories.map((item) => item.category);
    for (const category of groupsByCategory.keys()) {
      if (!categoryOrder.includes(category)) categoryOrder.push(category);
    }

    const options = [{ value: "all", text: "全部分组" }];
    for (const category of categoryOrder) {
      options.push({ value: `c:${category}`, text: `${category} / 全部` });
      for (const group of groupsByCategory.get(category) || []) {
        options.push({
          value: `g:${group.id}`,
          text: `${category} / ${group.name} (${group.count})`,
        });
      }
    }

    // 仅按分类筛选时，分类已不存在则回到全部
    if (state.category && !categoryOrder.includes(state.category)) {
      state.category = "";
      ctx.loadAll();
      return;
    }

    const current = selectedGroup
      ? `g:${selectedGroup.id}`
      : state.category
        ? `c:${state.category}`
        : "all";
    const active =
      options.find((option) => option.value === current) || options[0];
    els.groupFilterLabel.textContent = active.text;

    renderFilterMenu(els.groupFilterMenu, options, current, (option) => {
      const value = String(option.value);
      if (value.startsWith("c:")) {
        state.category = value.slice(2);
        state.groupFilter = 0;
      } else if (value.startsWith("g:")) {
        const group = state.groups.find(
          (item) => item.id === Number(value.slice(2))
        );
        state.groupFilter = group ? group.id : 0;
        state.category = group ? group.category : "";
      } else {
        state.category = "";
        state.groupFilter = 0;
      }
      ctx.loadAll();
    });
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
        ctx.loadAll();
      });
      els.tagMenu.appendChild(item);
    };

    const clear = document.createElement("div");
    clear.className = "pb-filter-item";
    clear.textContent = "全部标签";
    clear.addEventListener("click", () => {
      state.selectedTags = [];
      els.tagMenu.hidden = true;
      renderTagFilter();
      ctx.loadAll();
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
      SORT_OPTIONS.find((option) => option.value === DEFAULT_SORT);
    els.sortBtn.title = `排序：${current.label}`;

    renderFilterMenu(els.sortMenu, SORT_OPTIONS, state.sort, (option) => {
      state.sort = option.value;
      window.localStorage.setItem(SORT_KEY, option.value);
      renderSort();
      ctx.loadAll();
    });
  }

  function promptSignature(prompt) {
    return JSON.stringify([
      prompt.title,
      prompt.subtitle,
      prompt.content,
      prompt.negative_content,
      prompt.thumbnail,
      prompt.favorite ? 1 : 0,
      prompt.group_id,
      prompt.category,
      prompt.group_name,
      prompt.tags,
      prompt.variant_count || 1,
      prompt.active_index || 0,
      prompt.variant_subtitles,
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

  function buildInitialBadge(text) {
    const badge = document.createElement("span");
    badge.className = "pb-thumb-initial";
    badge.textContent = text;
    return badge;
  }

  function fillThumb(container, { src, initial, alt }) {
    if (src) {
      const img = document.createElement("img");
      img.src = src;
      img.alt = alt;
      img.loading = "lazy";
      img.addEventListener("error", () => {
        img.remove();
        container.appendChild(buildInitialBadge(initial));
      });
      attachThumbHover(img, src);
      container.appendChild(img);
    } else {
      container.appendChild(buildInitialBadge(initial));
    }
  }

  // 卡片上的子项下拉选择器，直接显示当前子标题；单子项卡片不显示
  function buildVariantSwitch(prompt) {
    const count = prompt.variant_count || 1;
    if (count <= 1) return null;
    const active = prompt.active_index || 0;
    const subtitles = String(prompt.variant_subtitles || "").split("\x01");
    const labelOf = (i) => (subtitles[i] || "").trim() || `子项 ${i + 1}`;

    const wrap = document.createElement("div");
    wrap.className = "pb-variant-select";

    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "pb-variant-select-btn";
    btn.title = "选择子项";

    const label = document.createElement("span");
    label.className = "pb-variant-select-label";
    label.textContent = labelOf(active);

    const arrow = document.createElement("span");
    arrow.className = "pb-filter-arrow";
    arrow.textContent = "▾";
    btn.append(label, arrow);

    const menu = document.createElement("div");
    menu.className = "pb-variant-menu";
    menu.hidden = true;
    let activeItem = null;
    for (let i = 0; i < count; i++) {
      const item = document.createElement("div");
      item.className = "pb-filter-item";
      if (i === active) {
        item.classList.add("pb-filter-item-active");
        activeItem = item;
      }
      item.textContent = labelOf(i);
      item.title = labelOf(i);
      item.addEventListener("click", (event) => {
        event.stopPropagation();
        close();
        if (i !== (prompt.active_index || 0)) activateVariant(prompt.id, i);
      });
      menu.appendChild(item);
    }

    const close = () => {
      menu.hidden = true;
      document.removeEventListener("click", onDocClick, true);
    };
    function onDocClick(event) {
      // 卡片重渲染后 wrap 可能已脱离文档，顺手移除监听防泄漏
      if (!wrap.isConnected || !wrap.contains(event.target)) close();
    }
    btn.addEventListener("click", (event) => {
      event.stopPropagation();
      if (menu.hidden) {
        menu.hidden = false;
        // 按实际行高精确限制为 10 项（菜单上下内边距 8px + 边框 2px）
        const first = menu.firstElementChild;
        if (first) {
          menu.style.maxHeight = `${first.offsetHeight * 10 + 10}px`;
        }
        // 展开时把当前选中项滚动到可视区域中间
        if (activeItem) {
          menu.scrollTop =
            activeItem.offsetTop -
            (menu.clientHeight - activeItem.offsetHeight) / 2;
        }
        document.addEventListener("click", onDocClick, true);
      } else {
        close();
      }
    });

    wrap.append(btn, menu);
    return wrap;
  }

  // 切换激活子项：持久化到库，选中项同步刷新节点输出，并同步编辑/预览选项卡；
  // 同一提示词的请求按顺序串行，避免快速切换时旧响应覆盖新选择
  const activeSyncChain = new Map();

  function activateVariant(promptId, index, source = "card") {
    const id = Number(promptId);
    const prev = activeSyncChain.get(id) || Promise.resolve();
    const task = prev
      .catch(() => {})
      .then(() => syncActiveVariant(id, index, source));
    activeSyncChain.set(id, task);
    return task.finally(() => {
      if (activeSyncChain.get(id) === task) activeSyncChain.delete(id);
    });
  }

  async function syncActiveVariant(promptId, index, source = "card") {
    const prompt = state.prompts.find(
      (item) => Number(item.id) === Number(promptId)
    );
    if (!prompt) return null;
    if (index === (prompt.active_index || 0)) return prompt;
    try {
      const result = await setPromptActive(prompt.id, index);
      const updated = result.prompt;
      if (!updated) return null;
      // 就地更新列表数据（位置不变，保持滚动与展开状态）
      Object.assign(prompt, {
        active_index: updated.active_index,
        subtitle: updated.subtitle,
        content: updated.content,
        negative_content: updated.negative_content,
        thumbnail: updated.thumbnail,
        variant_count: updated.variant_count,
      });
      if (Number(state.selectedId) === Number(prompt.id)) {
        ctx.applySelection(prompt.id, updated.content, updated.negative_content);
      }
      // 编辑/预览界面若正打开该提示词，同步其选项卡选中状态（忽略来源自身，避免异步回写打架）
      if (source !== "editor") {
        ctx.syncEditorVariant?.(prompt.id, updated.active_index);
      }
      if (source !== "preview") {
        ctx.syncPreviewVariant?.(prompt.id, updated.active_index);
      }
      renderList();
      return updated;
    } catch (error) {
      ctx.setStatus(error.message);
      return null;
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
    fillThumb(thumb, { src: thumbSrc, initial, alt: prompt.title || "" });

    const info = document.createElement("div");
    info.className = "pb-info";

    const titleRow = document.createElement("div");
    titleRow.className = "pb-card-title-row";

    const title = document.createElement("div");
    title.className = "pb-card-title";
    title.textContent = prompt.title || "(无标题)";
    titleRow.appendChild(title);

    const variantSwitch = buildVariantSwitch(prompt);
    if (variantSwitch) titleRow.appendChild(variantSwitch);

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
        await setPromptFavorite(prompt.id, next);
      } catch (error) {
        ctx.setStatus(`收藏失败：${error.message}`);
        return;
      }
      prompt.favorite = next;
      const favName = favoriteTagName();
      if (favName && state.selectedTags.includes(favName)) {
        await ctx.loadAll();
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

    info.append(content);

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
      // 存下完整标签，节点宽度变化时由 relayoutTags 按新宽度重排
      tagRow._pbTags = tags.slice();
      layoutTagRow(tagRow, tagRow._pbTags, getInfoWidth());
      info.appendChild(tagRow);
    }

    card.addEventListener("click", () =>
      ctx.applySelection(prompt.id, prompt.content, prompt.negative_content)
    );

    const actions = document.createElement("div");
    actions.className = "pb-card-actions";
    actions.append(
      makeButton("预览", "", () => ctx.openPreview(prompt)),
      makeButton("编辑", "", () => ctx.openEditor(prompt)),
      makeButton("删除", "pb-danger", () => ctx.removePrompt(prompt))
    );

    card.append(titleRow, thumb, info, actions);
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
    arrow.classList.toggle("pb-collapsed", state.collapsed.has(section.key));
    arrow.innerHTML =
      '<svg viewBox="0 0 10 10" aria-hidden="true"><path d="M2.6 1.8 L7.4 5 L2.6 8.2 Z" /></svg>';

    const groupThumb = document.createElement("span");
    groupThumb.className = "pb-group-thumb";
    const group = state.groups.find((item) => item.id === section.groupId);
    const groupThumbSrc = resolveThumb(group?.thumbnail);
    const groupInitial = (section.title || "组").slice(0, 1);
    fillThumb(groupThumb, {
      src: groupThumbSrc,
      initial: groupInitial,
      alt: section.title,
    });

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
        makeButton("编辑", "", () => ctx.openGroupEditor(section)),
        makeButton("删除", "pb-danger", () => ctx.removeGroup(section))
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
      arrow.classList.toggle("pb-collapsed", !collapsed);
      // 折叠期间节点宽度可能已变化，展开时按真实宽度重排标签
      if (collapsed) relayoutTags();
    });

    wrap.append(head, body);
    return wrap;
  }

  function syncSectionCards(body, prompts) {
    const existing = new Map();
    body.querySelectorAll(".pb-card").forEach((card) => {
      existing.set(Number(card.dataset.id), card);
    });

    const desired = [];
    for (const prompt of prompts) {
      const id = Number(prompt.id);
      const signature = promptSignature(prompt);
      const card = existing.get(id);
      existing.delete(id);
      if (card && card.dataset.signature === signature) {
        desired.push(card);
      } else {
        // 内容/激活子项变化时需要重建卡片，先移除旧节点，稍后按目标顺序插入
        card?.remove();
        desired.push(buildCard(prompt));
      }
    }

    existing.forEach((card) => card.remove());

    // 按目标顺序就地重排：之前逐个 appendChild 会把未变化的卡片先移到末尾，
    // 导致被替换的新卡片留在开头，切换子项后条目跳到列表第一位
    let cursor = body.firstElementChild;
    for (const card of desired) {
      if (card === cursor) {
        cursor = cursor.nextElementSibling;
      } else {
        body.insertBefore(card, cursor);
      }
    }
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
      const key = sectionKeyOf(prompt);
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

    // 一次渲染只读一次 computed style，供本轮所有 buildCard 复用
    refreshMetrics();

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
    // 列表为空时构建的卡片用的是估算宽度，渲染完成后用实测宽度统一校正
    relayoutTags();
  }

  return {
    hoverPreview,
    applyDefaultCollapse,
    expandSelectedSection,
    updateSelectionUI,
    renderGroupFilter,
    renderTagFilter,
    renderSort,
    renderList,
    relayoutTags,
    activateVariant,
  };
}
