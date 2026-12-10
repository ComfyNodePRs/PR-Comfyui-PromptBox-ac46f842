# PromptBox

ComfyUI 提示词管理节点：把提示词管理面板直接嵌入节点内部，支持保存、分类、分组、缩略图预览，并将选中的提示词作为节点输出。

## 功能

- 节点内嵌面板，非侧边栏式
- 新增 / 编辑 / 删除提示词
- 分类管理与分类筛选
- 分组管理：分类下的二级分组，列表按分组折叠展示
- 自定义标签：一条提示词可挂多个标签，支持标签筛选（单选互斥）；编辑面板中可左右拖动调整标签顺序，顺序会保存
- 分组缩略图：分组头显示缩略图，可在分组编辑面板设置
- 按标题或内容搜索
- 排序设置：更新时间升/降序、标题升/降序，选择会记住
- 缩略图支持手动填写 URL、本地上传，点击缩略图区域后可按 Ctrl+V 粘贴剪贴板图片（自动压缩至短边 512）
- 主题适配：跟随 ComfyUI 亮色 / 暗色主题自动切换配色
- 一键清理空分组及其缩略图，并清理未被任何提示词或分组引用的缩略图
- 加载列表时若缩略图文件已丢失，自动清空对应字段
- 统计界面：提示词数量、收藏数量、分类/分组分布、缩略图与数据库体积占用，并提供清理按钮
- 点击卡片即选中该提示词，节点同时输出其正向与负向文本
- 收藏：卡片标题右侧星标可切换收藏；标签筛选下拉菜单第一项为「清除标签筛选」，第二项为「收藏☆」，与其他标签选项一样单选互斥（复用标签表实现，不新增数据库字段）
- 每个条目可同时保存正向提示词与负向提示词，二者互不排斥
- 卡片上会附带显示负向提示词预览
- 节点双输出：`prompt`（正向）与 `negative_prompt`（负向）
- 「预览」按钮：弹出面板查看、修改并保存完整提示词内容
- 「定位」按钮：展开所在分组并滚动到当前选中的提示词

## 节点说明

- 节点名：`PromptBox`
- 分类：`PromptBox`
- 输入：`prompt_text`（正向内容，由面板写入）、`negative_text`（负向内容，由面板写入）、`selected_id`（当前选中的提示词 ID，0 表示未选择）
- 输出：`prompt`（STRING，正向提示词文本）、`negative_prompt`（STRING，负向提示词文本）

点击任意条目会同时更新 `prompt` 与 `negative_prompt` 两个输出；条目中未填写的方向输出空字符串。

## 数据存储位置

提示词保存在 SQLite 数据库中，位于 ComfyUI 用户目录下，不在插件目录内，覆盖或升级插件不会丢失数据。

本机实际路径：

```
D:\Comfy-Desktop\ComfyUI-Installs\ComfyUI\ComfyUI\user\PromptBox\
├── prompts.db          # SQLite 数据库
└── thumbnails\         # 上传的缩略图原文件
```

路径生成逻辑见 `storage.py`：优先使用 ComfyUI 的 `folder_paths.get_user_directory()`，失败时退回插件所在目录，再拼接 `PromptBox/`。

数据表 `prompts` 字段：

| 字段 | 说明 |
|---|---|
| `id` | 自增主键 |
| `title` | 标题 |
| `content` | 正向提示词内容 |
| `negative_content` | 负向提示词内容 |
| `category` | 分类，默认「未分类」 |
| `thumbnail` | 缩略图地址 |
| `group_id` | 所属分组 ID，NULL 表示未分组 |
| `created_at` | 创建时间 |
| `updated_at` | 更新时间 |

分组表 `prompt_groups` 字段：

| 字段 | 说明 |
|---|---|
| `id` | 自增主键 |
| `category` | 归属分类 |
| `name` | 分组名，同一分类下唯一 |
| `thumbnail` | 分组缩略图地址 |
| `created_at` | 创建时间 |

删除分组不会删除提示词，组内提示词会变为未分组。备份时只需复制整个 `user\PromptBox\` 文件夹。

标签使用 `prompt_tags`（标签名，全局唯一）与 `prompt_tag_map`（提示词-标签关联）两张表；无人使用的标签会在保存、删除提示词时自动回收。收藏功能复用这两张表，使用内部保留标签 `__favorite__` 标记：它会作为标签筛选菜单的第一项显示，但不会出现在卡片标签和统计中，也不能作为普通标签添加或编辑。

## HTTP 接口

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/prompt_box/prompts` | 列表，支持 `category`、`keyword`、`tags`（逗号分隔，多标签按 AND 匹配；传 `__favorite__` 可筛选收藏）、`sort`（如 `updated_desc`）参数，返回含 `group_id`、`group_name`、`tags`、`favorite` |
| POST | `/prompt_box/prompts` | 新增提示词，`content`（正向提示词）必填；payload 支持 `group_name`（不存在时自动创建分组）、`tags` 数组、`negative_content`（负向提示词） |
| PUT | `/prompt_box/prompts/{id}` | 更新提示词，`content` 必填；payload 支持 `group_name`、`tags`、`negative_content` |
| PUT | `/prompt_box/prompts/{id}/favorite` | 切换收藏状态，payload 为 `{"favorite": true}` |
| DELETE | `/prompt_box/prompts/{id}` | 删除提示词 |
| GET | `/prompt_box/tags` | 标签列表及使用计数 |
| GET | `/prompt_box/categories` | 分类及数量统计 |
| GET | `/prompt_box/groups` | 分组列表及数量，支持 `category` 参数 |
| POST | `/prompt_box/groups` | 新建分组（`category` + `name`，可选 `thumbnail`） |
| PUT | `/prompt_box/groups/{id}` | 更新分组名称或缩略图（`name` / `thumbnail` 可只传其一） |
| DELETE | `/prompt_box/groups/{id}` | 删除分组，组内提示词转为未分组 |
| POST | `/prompt_box/upload` | 上传缩略图（≤10MB，支持 PNG/JPG/JPEG/WEBP/GIF，自动压缩至短边 512） |
| GET | `/prompt_box/thumbnail/{filename}` | 读取缩略图 |
| POST | `/prompt_box/thumbnails/cleanup` | 删除未被引用的缩略图，并清空指向缺失文件的字段 |
| GET | `/prompt_box/stats` | 提示词/分类/分组数量、缩略图与数据库占用统计 |

## 文件结构

```
PromptBox/
├── __init__.py        # 插件入口，注册节点与前端目录
├── nodes.py           # 节点定义
├── routes.py          # HTTP 接口
├── storage.py         # SQLite 存储层
└── web/
    ├── prompt_box.js  # 节点注册、状态与工具栏事件
    ├── api.js         # 后端接口封装
    ├── render.js      # 列表、分组、卡片与筛选渲染
    ├── editor.js      # 新增/编辑/预览/统计等浮层
    ├── template.js    # 面板静态结构
    ├── utils.js       # 通用常量与 DOM 工具
    └── prompt_box.css # 面板样式（颜色统一走 CSS 变量）
```

## 开发提示

- 修改前端 `web/` 下的文件后，浏览器强制刷新（`Ctrl + F5`）即可生效
- 修改 Python 文件（`nodes.py`、`routes.py`、`storage.py`）后需要重启 ComfyUI
