// 面板静态结构
export const PANEL_HTML = `
    <div class="pb-toolbar">
      <div class="pb-search-box">
        <input class="pb-search" type="search" placeholder="搜索标题或内容…" />
      </div>
      <div class="pb-group-filter pb-filter">
        <button class="pb-filter-btn pb-group-filter-btn" type="button">
          <span class="pb-group-filter-label">全部分组</span>
          <span class="pb-filter-arrow">▾</span>
        </button>
        <div class="pb-filter-menu pb-group-filter-menu" hidden></div>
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
      <button class="pb-btn pb-stats-open" type="button">设置</button>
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
      <div class="pb-variant-bar">
        <div class="pb-variant-tabs"></div>
        <button class="pb-btn pb-variant-add" type="button" title="添加一个提示词子项">+ 子项</button>
      </div>
      <label class="pb-field">
        <span>子标题</span>
        <input class="pb-input-subtitle" type="text" placeholder="当前子项的标题（可空）…" />
      </label>
      <label class="pb-field">
        <span>正向提示词<span class="pb-required">*</span></span>
        <textarea class="pb-input-content pb-input-positive" rows="4" placeholder="填写正向提示词…"></textarea>
      </label>
      <label class="pb-field">
        <span>负向提示词</span>
        <textarea class="pb-input-content pb-input-negative" rows="2" placeholder="填写负向提示词…"></textarea>
      </label>
      <div class="pb-field">
        <span>缩略图（支持从图片中解析内嵌提示词）</span>
        <div class="pb-thumb-edit" tabindex="0" title="点击缩略图区域后可按 Ctrl+V 粘贴剪贴板图片；图片含内嵌提示词时自动回填正/负向">
          <div class="pb-thumb-box">
            <div class="pb-thumb-preview"></div>
            <button class="pb-thumb-clear" type="button" title="移除缩略图" hidden>×</button>
          </div>
          <input class="pb-input-thumb-url" type="text" placeholder="图片 URL，或选择下方文件上传" />
        </div>
        <input class="pb-input-thumb-file" type="file" accept="image/png,image/jpeg,image/webp,image/gif" />
      </div>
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
      <div class="pb-field-row">
        <label class="pb-field pb-field-inline">
          <span>分类</span>
          <input class="pb-group-category-input" type="text" placeholder="文生图 / 图片编辑" />
        </label>
        <label class="pb-field pb-field-inline">
          <span>分组名称</span>
          <input class="pb-group-name-input" type="text" placeholder="输入新名称，或选已有分组合并" />
        </label>
      </div>
      <div class="pb-field">
        <span>缩略图</span>
        <div class="pb-thumb-edit pb-group-thumb-edit" tabindex="0" title="点击缩略图区域后可按 Ctrl+V 粘贴剪贴板图片">
          <div class="pb-thumb-box">
            <div class="pb-group-thumb-preview pb-thumb-preview"></div>
            <button class="pb-thumb-clear pb-group-thumb-clear" type="button" title="移除缩略图" hidden>×</button>
          </div>
          <input class="pb-group-thumb-url pb-input-thumb-url" type="text" placeholder="图片 URL，或选择下方文件上传" />
        </div>
        <input class="pb-group-thumb-file pb-input-thumb-file" type="file" accept="image/png,image/jpeg,image/webp,image/gif" />
      </div>
      </div>
    </div>
    <div class="pb-editor pb-stats" hidden>
      <div class="pb-editor-head">
        <span class="pb-editor-title pb-stats-title">设置</span>
        <div class="pb-editor-head-actions">
          <span class="pb-stats-message"></span>
          <button class="pb-btn pb-stats-clean" type="button">数据清理</button>
          <button class="pb-btn pb-stats-close" type="button">关闭</button>
        </div>
      </div>
      <div class="pb-tabs">
        <button class="pb-tab pb-tab-settings pb-tab-active" type="button">设置</button>
        <button class="pb-tab pb-tab-stats" type="button">统计</button>
        <button class="pb-tab pb-tab-about" type="button">关于</button>
      </div>
      <div class="pb-settings-body pb-tab-panel">
        <div class="pb-settings-row">
          <div class="pb-settings-info">
            <span class="pb-settings-label">全局字体大小</span>
            <span class="pb-settings-desc">调整面板内文字的整体大小</span>
          </div>
          <div class="pb-seg">
            <button class="pb-seg-btn pb-font-default" type="button">默认</button>
            <button class="pb-seg-btn pb-font-md" type="button">中</button>
            <button class="pb-seg-btn pb-font-lg" type="button">大</button>
            <button class="pb-seg-btn pb-font-xl" type="button">特大</button>
          </div>
        </div>
        <div class="pb-settings-row">
          <div class="pb-settings-info">
            <span class="pb-settings-label">缩略图比例</span>
            <span class="pb-settings-desc">列表卡片缩略图的比例，不影响分组</span>
          </div>
          <div class="pb-seg">
            <button class="pb-seg-btn pb-ratio-11" type="button">1:1</button>
            <button class="pb-seg-btn pb-ratio-43" type="button">4:3</button>
            <button class="pb-seg-btn pb-ratio-32" type="button">3:2</button>
          </div>
        </div>
        <div class="pb-settings-row">
          <div class="pb-settings-info">
            <span class="pb-settings-label">生成图自动回填缩略图</span>
            <span class="pb-settings-desc">当前提示词没有缩略图时，自动用新生成的图片作为其缩略图</span>
          </div>
          <div class="pb-seg">
            <button class="pb-seg-btn pb-seg-btn-neutral pb-auto-thumb-off" type="button">关</button>
            <button class="pb-seg-btn pb-auto-thumb-on" type="button">开</button>
          </div>
        </div>
        <div class="pb-settings-row">
          <div class="pb-settings-info">
            <span class="pb-settings-label">Lora触发词位置</span>
            <span class="pb-settings-desc">将节点上的 Lora 触发词拼接到正向提示词的开头或结尾后输出</span>
          </div>
          <div class="pb-seg">
            <button class="pb-seg-btn pb-lora-start" type="button">开头</button>
            <button class="pb-seg-btn pb-lora-end" type="button">结尾</button>
          </div>
        </div>
      </div>
      <div class="pb-about-body pb-settings-body pb-tab-panel" hidden>
        <div class="pb-settings-row">
          <div class="pb-settings-info">
            <span class="pb-settings-label">PromptBox 版本</span>
            <span class="pb-settings-desc">当前版本号</span>
          </div>
          <span class="pb-about-version">-</span>
        </div>
        <div class="pb-settings-row">
          <div class="pb-settings-info">
            <span class="pb-settings-label">GitHub</span>
            <span class="pb-settings-desc">项目主页与最新更新</span>
          </div>
          <a class="pb-about-link" href="https://github.com/Baby518-Comfyui/Comfyui-PromptBox" target="_blank" rel="noopener noreferrer">Baby518-Comfyui/Comfyui-PromptBox</a>
        </div>
      </div>
      <div class="pb-stats-body pb-tab-panel" hidden>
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
        <div class="pb-variant-bar pb-preview-variant-bar">
          <div class="pb-variant-tabs pb-preview-variant-tabs"></div>
        </div>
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

export function queryElements(root) {
  return {
    search: root.querySelector(".pb-search"),
    groupFilterBtn: root.querySelector(".pb-group-filter-btn"),
    groupFilterLabel: root.querySelector(".pb-group-filter-label"),
    groupFilterMenu: root.querySelector(".pb-group-filter-menu"),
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
    variantTabs: root.querySelector(".pb-variant-tabs"),
    variantAdd: root.querySelector(".pb-variant-add"),
    inputSubtitle: root.querySelector(".pb-input-subtitle"),
    inputThumbUrl: root.querySelector(".pb-input-thumb-url"),
    inputThumbFile: root.querySelector(".pb-input-thumb-file"),
    thumbEdit: root.querySelector(".pb-thumb-edit"),
    thumbPreview: root.querySelector(".pb-thumb-preview"),
    thumbClear: root.querySelector(".pb-thumb-clear"),
    save: root.querySelector(".pb-save"),
    cancel: root.querySelector(".pb-cancel"),
    groupEditor: root.querySelector(".pb-group-editor"),
    groupMessage: root.querySelector(".pb-group-editor .pb-editor-message"),
    groupNameInput: root.querySelector(".pb-group-name-input"),
    groupCategoryInput: root.querySelector(".pb-group-category-input"),
    groupThumbUrl: root.querySelector(".pb-group-thumb-url"),
    groupThumbFile: root.querySelector(".pb-group-thumb-file"),
    groupThumbEdit: root.querySelector(".pb-group-thumb-edit"),
    groupThumbPreview: root.querySelector(".pb-group-thumb-preview"),
    groupThumbClear: root.querySelector(".pb-group-thumb-clear"),
    groupSave: root.querySelector(".pb-group-save"),
    groupCancel: root.querySelector(".pb-group-cancel"),
    stats: root.querySelector(".pb-stats"),
    statsClose: root.querySelector(".pb-stats-close"),
    statsTitle: root.querySelector(".pb-stats-title"),
    tabSettings: root.querySelector(".pb-tab-settings"),
    tabStats: root.querySelector(".pb-tab-stats"),
    tabAbout: root.querySelector(".pb-tab-about"),
    settingsBody: root.querySelector(".pb-settings-body"),
    aboutBody: root.querySelector(".pb-about-body"),
    aboutVersion: root.querySelector(".pb-about-version"),
    statsBody: root.querySelector(".pb-stats-body"),
    fontDefault: root.querySelector(".pb-font-default"),
    fontMd: root.querySelector(".pb-font-md"),
    fontLg: root.querySelector(".pb-font-lg"),
    fontXl: root.querySelector(".pb-font-xl"),
    ratio11: root.querySelector(".pb-ratio-11"),
    ratio43: root.querySelector(".pb-ratio-43"),
    ratio32: root.querySelector(".pb-ratio-32"),
    autoThumbOn: root.querySelector(".pb-auto-thumb-on"),
    autoThumbOff: root.querySelector(".pb-auto-thumb-off"),
    loraStart: root.querySelector(".pb-lora-start"),
    loraEnd: root.querySelector(".pb-lora-end"),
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
    previewVariantBar: root.querySelector(".pb-preview-variant-bar"),
    previewVariantTabs: root.querySelector(".pb-preview-variant-tabs"),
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
}
