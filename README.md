# PromptBox

ComfyUI 提示词管理节点：把提示词管理面板直接嵌入节点内部，支持保存、分类、缩略图预览，并将选中的提示词作为节点输出。

## 功能

- 节点内嵌面板，非侧边栏式
- 新增 / 编辑 / 删除提示词
- 分类管理与分类筛选
- 按标题或内容搜索
- 缩略图支持手动填写 URL 或本地上传
- 点击卡片即选中该提示词，节点输出其文本

## 节点说明

- 节点名：`PromptBox`
- 分类：`PromptBox`
- 输入：`prompt_text`（由面板写入）、`selected_id`（当前选中提示词 ID，0 表示未选择）
- 输出：`prompt`（STRING），内容为当前选中的提示词文本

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
| `content` | 提示词内容 |
| `category` | 分类，默认「未分类」 |
| `thumbnail` | 缩略图地址 |
| `created_at` | 创建时间 |
| `updated_at` | 更新时间 |

备份时只需复制整个 `user\PromptBox\` 文件夹。

## HTTP 接口

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/prompt_box/prompts` | 列表，支持 `category`、`keyword` 参数 |
| POST | `/prompt_box/prompts` | 新增提示词 |
| PUT | `/prompt_box/prompts/{id}` | 更新提示词 |
| DELETE | `/prompt_box/prompts/{id}` | 删除提示词 |
| GET | `/prompt_box/categories` | 分类及数量统计 |
| POST | `/prompt_box/upload` | 上传缩略图（≤10MB，支持 PNG/JPG/JPEG/WEBP/GIF） |
| GET | `/prompt_box/thumbnail/{filename}` | 读取缩略图 |

## 文件结构

```
PromptBox/
├── __init__.py        # 插件入口，注册节点与前端目录
├── nodes.py           # 节点定义
├── routes.py          # HTTP 接口
├── storage.py         # SQLite 存储层
└── web/
    ├── prompt_box.js  # 节点内嵌面板
    └── prompt_box.css # 面板样式
```

## 开发提示

- 修改前端 `web/` 下的文件后，浏览器强制刷新（`Ctrl + F5`）即可生效
- 修改 Python 文件（`nodes.py`、`routes.py`、`storage.py`）后需要重启 ComfyUI
