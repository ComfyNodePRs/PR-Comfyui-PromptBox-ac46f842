# PromptBox 开发文档

面向开发与维护，说明代码结构、节点实现、数据库设计和前端机制。

## 文件结构

```text
PromptBox/
├── __init__.py          # 插件入口：注册节点、路由、前端目录，__version__
├── nodes.py             # ComfyUI V3 节点定义与执行逻辑
├── routes.py            # aiohttp HTTP 接口
├── storage.py           # SQLite 存储层
├── prompt_extract.py    # 从图片 EXIF / 内嵌元数据提取提示词
├── import_prompts.py    # 批量导入脚本（独立运行）
├── pyproject.toml       # 插件元数据与版本号
├── web/
│   ├── prompt_box.js    # 节点注册、状态、设置同步、布局与缩略图回填
│   ├── api.js           # 后端接口封装
│   ├── render.js        # 列表、分组、卡片与筛选渲染
│   ├── editor.js        # 新增 / 编辑 / 分组 / 预览 / 设置与统计浮层
│   ├── template.js      # 面板静态结构与 queryElements
│   ├── utils.js         # 常量、DOM 工具与输入建议
│   └── prompt_box.css   # 面板样式（颜色统一走 CSS 变量）
└── example_workflows/   # 示例工作流
```

## 节点实现（nodes.py）

使用 ComfyUI V3 API：`comfy_api.latest.io`，`PromptBox(io.ComfyNode)`，`node_id="PromptBox"`，分类 `PromptBox`。

### 输入

- `prompt_text`、`negative_text`、`selected_id`：由前端面板写入的隐藏控件，分别保存当前激活子项的正向、负向内容与选中提示词 ID。
- `lora_position`：隐藏 Combo，取值 `开头` / `结尾`，由设置面板写入，控制 Lora 触发词拼接位置。
- `show_list_outputs`：常驻布尔开关，显示名「列表输出」，默认 `True`。控制节点输出单条还是全部子项列表；不再使用 `advanced=True`，避免出现高级输入高亮圈。
- `lora_triggers`：`io.Autogrow.Input` + `TemplateNames`，最多 10 个插槽（`LORA_TRIGGER_NAMES`），用于从外部连接多个 Lora 触发词字符串。

`is_input_list=True`：所有输入以列表形式传入，`_unwrap()` 取首项还原单值；触发词则按插槽顺序收集所有连接值，以空格拼接。

### 输出

Schema 固定 3 个输出：

| 索引 | 类型 | 说明 |
|---|---|---|
| 0 | STRING，`is_output_list=True` | 正向提示词 / 正向提示词list |
| 1 | STRING，`is_output_list=True` | 负向提示词 / 负向提示词list |
| 2 | INT | list长度（仅列表输出开启时显示） |

执行逻辑：

1. `_load_variants(selected_id)` 通过 `storage.get_prompt()` 读取全部子项，异常或未选中时返回空列表。
2. 生成 `positive_list`、`negative_list`（无子项时回退为 `[prompt]` / `[negative]`）。
3. 收集 Lora 触发词，`_apply_trigger()` 按 `lora_position` 以 `"{trigger}, {base}"` 或 `"{base}, {trigger}"` 拼接，只处理主正向与正向列表项。
4. `show_list_outputs` 为真时返回全部列表；为假时返回 `[prompt]`、`[negative]` 单元素列表（仍保持 `is_output_list` 类型，下游按单值消费）。`list长度` 始终返回 `len(positive_list)`。

### 前端输出插槽同步（prompt_box.js）

- 前两个输出插槽始终存在，仅动态修改 `label` / `localized_name`：关闭时 `正向提示词` / `负向提示词`，开启时 `正向提示词list` / `负向提示词list`。
- 第三个 `list长度` 插槽在开启时通过 `node.addOutput()` 添加，关闭时通过 `node.removeOutput()` 移除；关闭会断开该插槽上的连线，属预期行为。
- 切换开关后调用 `scheduleVueOffsetSync()`，下一帧重测 `--pb-vue-offset` / `--pb-footer-h`，避免节点底部边距跳变。
- 工作流加载时在 `onConfigure` 中按 `show_list_outputs` 同步插槽状态。

## 数据库设计（storage.py）

数据库位于 `<ComfyUI>/user/PromptBox/prompts.db`，通过 `folder_paths.get_user_directory()` 获取目录，失败时回退到插件目录。使用 SQLite WAL 模式；`storage.get_thumbnail_dir()` 返回 `user/PromptBox/thumbnails`。

### 表结构

`prompts`（卡片主表）：

| 字段 | 说明 |
|---|---|
| `id` | 自增主键 |
| `title` | 标题 |
| `content` | 旧版正向内容（兼容保留，读取时以激活子项为准） |
| `negative_content` | 旧版负向内容（兼容保留） |
| `category` | 分类，默认「未分类」 |
| `thumbnail` | 旧版缩略图（兼容保留） |
| `group_id` | 所属分组 ID，NULL 表示未分组 |
| `active_index` | 当前激活子项序号，越界时回落到最后一个并持久化 |
| `created_at` | 创建时间 |
| `updated_at` | 更新时间 |

`prompt_variants`（子项表，一条卡片多个子项）：

| 字段 | 说明 |
|---|---|
| `id` | 自增主键 |
| `prompt_id` | 所属卡片 ID |
| `position` | 子项序号（按数组顺序重排） |
| `subtitle` | 子标题 |
| `content` | 正向提示词 |
| `negative_content` | 负向提示词 |
| `thumbnail` | 缩略图地址 |

`prompt_groups`（分组表）：

| 字段 | 说明 |
|---|---|
| `id` | 自增主键 |
| `category` | 归属分类 |
| `name` | 分组名，同一分类下唯一 |
| `thumbnail` | 分组缩略图地址 |
| `created_at` | 创建时间 |

`prompt_tags`（标签名，全局唯一）与 `prompt_tag_map`（`prompt_id`、`tag_id`、`position`）：无人使用的标签在保存/删除时自动回收。收藏复用这两张表，使用内部保留标签 `__favorite__`，不新增字段。

### 迁移与兼容

- `init_db()` 使用 `CREATE TABLE IF NOT EXISTS`，并检查缺失列后 `ALTER TABLE` 补齐（`group_id`、`negative_content`、`thumbnail`、`position`、`active_index`、`subtitle` 等）。
- 存量迁移：把旧 `prompts.content` / `negative_content` / `thumbnail` 复制为第 1 个子项。
- 旧 `prompt_type='negative'` 数据迁移为 `negative_content`；旧 `favorite=1` 迁移为 `__favorite__` 标签关联。
- `_compose_item()` 卡片列表返回激活子项内容/缩略图，并附带 `variants`、`variant_count`、`active_index`；`get_prompt()` 返回完整子项列表。
- `set_prompt_thumbnail(prompt_id, thumbnail, variant_index=None)` 支持按子项序号更新缩略图；不传时更新激活子项。
- 缩略图清理逻辑：`_sanitize_thumbnail()` / `_clear_missing_thumbnails()` 在读取时清空指向缺失文件的本地缩略图字段。

## HTTP 接口（routes.py）

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/prompt_box/prompts` | 列表，支持 `category`、`keyword`、`tags`（逗号分隔，多标签 AND；传 `__favorite__` 筛收藏）、`sort`、`group_id` |
| POST | `/prompt_box/prompts` | 新增卡片，支持 `variants` 数组（每项 `content` / `negative_content` / `thumbnail` / `subtitle`）、`active_index`、`group_name`、`tags`；兼容旧 `content` / `negative_content` 单条格式 |
| GET | `/prompt_box/prompts/{id}` | 卡片详情（含全部子项） |
| PUT | `/prompt_box/prompts/{id}` | 更新卡片（共享字段 + 整体替换子项列表） |
| DELETE | `/prompt_box/prompts/{id}` | 删除卡片 |
| PUT | `/prompt_box/prompts/{id}/active` | 设置激活子项序号 |
| PUT | `/prompt_box/prompts/{id}/favorite` | 切换收藏 |
| PUT | `/prompt_box/prompts/{id}/thumbnail` | 设置缩略图，支持可选 `index` 指定子项 |
| GET | `/prompt_box/categories` | 分类及数量 |
| GET | `/prompt_box/groups` | 分组列表，支持 `category` |
| POST | `/prompt_box/groups` | 新建分组 |
| PUT | `/prompt_box/groups/{id}` | 更新分组名称 / 缩略图 |
| DELETE | `/prompt_box/groups/{id}` | 删除分组，组内提示词转为未分组 |
| POST | `/prompt_box/groups/{id}/merge` | 合并分组到目标分组 |
| GET | `/prompt_box/tags` | 标签及使用计数 |
| POST | `/prompt_box/upload` | 上传缩略图（≤10MB，PNG/JPG/JPEG/WEBP/GIF，短边 512 压缩） |
| GET | `/prompt_box/thumbnail/{filename}` | 读取缩略图 |
| POST | `/prompt_box/thumbnails/cleanup` | 清理未引用缩略图及空分组 |
| GET | `/prompt_box/stats` | 统计数据 |
| GET | `/prompt_box/version` | 当前插件版本号（读取 `__version__`） |

## 前端架构（web/）

- `prompt_box.js`：注册 `PromptBox` 节点扩展，挂载 `node.addDOMWidget("pb_panel", ...)`；维护 `state`、`ctx`，负责：
  - 隐藏内部输入控件 `prompt_text` / `negative_text` / `selected_id` / `lora_position`
  - 读取并同步 `show_list_outputs`，动态调整输出插槽名称与 `list长度` 插槽
  - 设置项 localStorage 持久化与多节点同步（`syncSettingsFromStorage` + 800ms 轮询）
  - Vue 节点面板偏移量 `--pb-vue-offset` / `--pb-footer-h` 测量与节点最小高度钳制（跳过隐藏工作流标签下的 0 尺寸测量）
  - 生成图自动回填缩略图：监听 `executed` 事件，普通模式按 `prompt_id` 只处理首次；列表输出模式按事件队列逐项回填，支持循环/子图展开事件（节点 id 如 `43.0.0.0_55`）与下游按列表拆分的多次执行事件
- `render.js`：列表、分组、卡片渲染；`syncSectionCards()` 通过 `insertBefore` 原地重排卡片，保持选择子项后卡片顺序不变；`.pb-list` 设置 `overflow-anchor: none` 避免卡片重建导致滚动跳动；子项切换通过 `activateVariant()` 串行队列同步卡片 / 编辑页 / 预览页。
- `editor.js`：新增、编辑、分组编辑、预览、设置（设置 / 统计 / 关于 Tab）等浮层逻辑；子项编辑用 `variantStructureDirty` 控制切换 tab 时的同步。
- `utils.js`：localStorage 键、`hideWidget()`、`attachSuggestions()`（focus/input/click 打开建议列表）等工具。
- 样式颜色通过 CSS 变量定义在 `.pb-root` 与 `.pb-root.pb-light` 中，跟随 ComfyUI 主题。

## 开发提示

- 修改 `web/` 下文件后，浏览器强制刷新（`Ctrl + F5`）即可生效。
- 修改 Python 文件（`nodes.py`、`routes.py`、`storage.py`）后需要重启 ComfyUI。
- JS 语法检查：`node --input-type=module --check < web/xxx.js`；Python 语法检查：`python -m py_compile nodes.py routes.py storage.py`。
- 版本号同步修改 `pyproject.toml` 与 `__init__.py` 的 `__version__`；「关于」页通过 `/prompt_box/version` 自动读取。
- 批量导入脚本默认保留序号前缀，`--strip-prefix` 去掉；数据库路径与缩略图目录在脚本中显式指向 `user/PromptBox`，避免与 ComfyUI 运行环境的数据目录分裂。
