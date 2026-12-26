# 数据库结构与初始化

阶段一使用 Node 内置 `node:sqlite`（`DatabaseSync`），数据库文件固定为数据根下的 `db/knowledge.sqlite`。没有数据库服务、没有 ORM、没有 npm 依赖。初始化与迁移代码在 `lib/host/db.js`，启动时自动执行，无需手工建表。

## 1. 数据根

默认：`$DSH_HOME/knowledge-hub`（未设置 `DSH_HOME` 时为 `~/.dsh/knowledge-hub`），可用插件配置 `dataDir` 覆盖；必须是绝对路径。

```
knowledge-hub/
  db/knowledge.sqlite
  objects/<sha256 前两位>/<sha256>
  derived/<documentId>/text.txt
  tmp/
  backups/
```

目录权限 `0700`，文件权限 `0600`。原件按 SHA-256 内容寻址，导入后不做修改；`search_chunks` 与 `derived/` 是派生数据，可重建。

## 2. 连接初始化

`openDatabase(dbPath)` 执行：

1. 打开 SQLite；设置 `journal_mode=WAL`、`synchronous=NORMAL`、`busy_timeout=5000`、`foreign_keys=ON`。
2. 确保 `schema_migrations` 表存在；按顺序执行尚未应用的迁移，每个迁移一个事务。
3. `schema_version` 当前为 1。
4. 若 `settings.categories_seeded` 不存在：仅当 `categories` 为空时写入五个预置分类树（稳定 ID，`preset=1`），然后写入 `categories_seeded=true`。此后用户改名/删除/移动分类都不会被重新播种。

启动/停止由 `lib/host/app.js` 管理；`stop()` 会停止提取队列并关闭连接。插件卸载不删除数据根。

## 3. 表结构（迁移 1）

### 资料与原件

**documents** — 当前资料元数据；`sha256` 唯一（同内容只保留一份资料，含回收站）。
- `id` TEXT PK，`title`，`original_name`，`ext`，`mime`，`size_bytes`，`sha256`
- `folder_id` → `folders(id)`（删除受限）
- `source_kind`（阶段一 `import`），`source_label`，`source_note`
- `file_created_at`（浏览器 `lastModified`，可为空），`imported_at`，`updated_at`，`trashed_at`
- `revision`（乐观锁/修订号），`content_status`（`pending|processing|ready|failed|deferred|empty`），`content_error`
- `current_file_id`（当前版本；阶段一指向 `files` 的 v1）

**files** — 原件版本；阶段一只有 v1，为阶段二“上传新版本”预留。
- `id`，`document_id` → `documents` CASCADE，`version_no`，`blob_path`（相对数据根），`size_bytes`，`sha256`，`created_at`，`note`

**imports** — 导入尝试历史（含重复/拒绝），不随资料级联删除；`document_id` 置空。
- `id`，`document_id`，`original_name`，`size_bytes`，`sha256`，`source_kind`，`source_label`，`source_note`，`folder_id`，`file_created_at`，`result`，`error_code`，`created_at`

### 组织与分类

**folders** — 虚拟多级文件夹；不映射真实文件系统目录。
- `id`，`name`，`parent_id`，`sort`，`created_at`，`updated_at`
- 同级名称唯一（`lower(name)` + 父级）；防环、深度限制在服务层实现。

**categories** — 多级知识分类；预置 + 自定义。
- `id`，`name`，`parent_id`，`sort`，`preset`，`created_at`，`updated_at`
- 预置 ID 稳定：`cat:investment` 等；同级名称唯一；只播种一次。

**tags** — 标签。
- `id`，`name`，`name_norm` UNIQUE（规范化名），`created_at`，`updated_at`

### 多值关系

**doc_categories** — 资料可属于多个分类。
- `document_id` CASCADE，`category_id` RESTRICT，`origin`（`user`/未来 `ai`），`confirmed`（0/1），`created_at`，`ord`
- 主键 `(document_id, category_id)`；阶段一均写入 `origin='user', confirmed=1`；未来 AI 建议必须走未确认行，不能覆盖已确认行。

**doc_tags** — 资料多标签；字段同上，`tag_id`。

**document_keywords** — 资料关键词；`keyword` 保留原样，`keyword_norm` 去重；`origin`，`confirmed`，`created_at`。

### 版本与审计

**document_revisions** — 元数据修订快照。
- `id`，`document_id` CASCADE，`revision`，`action`（`import|update|trash|restore`），`changed_fields_json`，`snapshot_json`，`actor`，`created_at`

**audit_log** — 重要操作审计；只追加。
- `id`，`at`，`actor`，`action`，`entity_type`，`entity_id`，`detail_json`
- 只记录动作、实体 ID、字段名、结果/错误码等最小信息；不记录正文、密码、API Key。彻底删除保留墓碑审计。

### 设置与搜索

**settings** — 内部设置/未来偏好。
- `key` PK，`value_json`，`updated_at`；阶段一使用 `categories_seeded`。

**search_chunks** — FTS5 虚拟表：
```sql
CREATE VIRTUAL TABLE search_chunks USING fts5(
  doc_id UNINDEXED,
  chunk_no UNINDEXED,
  line_start UNINDEXED,
  line_end UNINDEXED,
  text,
  tokenize='trigram'
);
```
- 正文分块（约 1800 字符、尽量按行）写入；每个块带 1-based 行号范围。
- 没有 `chunks` 普通表：完整正文在 `derived/<docId>/text.txt`，FTS 是可重建索引。
- 两字以下中文查询用 `instr(lower(text), lower(?))` 回退；三字及以上用 trigram 短语匹配。
- 重建：`maintenance.rebuildIndex` 从 `derived/` 重新分块写入；不改原件。
- 搜索绝不以 FTS 为唯一事实来源；索引损坏可由 derived 恢复。

### 索引与约束

- 文件夹/分类同级名称唯一索引；`documents.sha256` 唯一；`tags.name_norm` 唯一。
- `documents.trashed_at`、`folder_id`、`imported_at`、`updated_at`、`content_status` 索引。
- `files.document_id`、`files.sha256`、关系表外键列、修订/审计、导入历史均有索引。
- 外键：资料 → 分类/标签/关键词/修订级联删除；分类/文件夹对资料/子级删除受限；`imports.document_id` 置空；`files` 随资料级联。

## 4. 事务与并发

- 所有多行写操作使用 `BEGIN IMMEDIATE ... COMMIT`；失败回滚。
- 单 Host 进程串行写；SQLite WAL 支持读并发。`node:sqlite` 是同步 API，阶段一数据规模为个人知识库，写事务保持小。
- 资料修改使用 `expectedRevision` 乐观锁；分类/标签/文件夹删除前检查引用；彻底删除需一次性票据。
- 后台正文提取在独立队列中逐份处理；不阻塞导入响应；插件启动恢复未完成的 `pending/processing`。
- 进程异常不会损坏原件：原件原子落盘后只读；提取失败仅更新状态/派生文件。

## 5. 初始化/测试

- 真实启动：安装插件后打开 Web UI；Host 自动创建数据根/数据库/预置分类。无需手工 SQL。
- 自动化：测试用临时 `dataDir` 调 `createApp({config:{dataDir}})`；不触碰真实数据根。运行方式见 [test-report.md](test-report.md)。
- 已有数据库升级：迁移按版本顺序执行；不要删除 `schema_migrations`。阶段一只有 v1；后续迁移必须向后兼容，保留用户分类/确认关系。
- 手工只读检查（无需 sqlite3 命令）：可用 Node 一行脚本连接 `node:sqlite` 执行只读查询；不要直接编辑数据库文件。

## 6. 数据安全提示

- 数据库含来源路径、标题、正文索引；按个人资料保护。备份包同样敏感。
- 不要把数据根或 SQLite/WAL 放在手机 FUSE 存储（如 `/sdcard`）：锁、fsync 不可靠；备份导出到普通本地目录或手机下载目录即可。
- 导入原件不可由 AI 修改或删除；阶段二 AI 只写派生层与未确认建议。彻底删除只通过 UI 两次确认 + Host 票据；不要手工删 `objects/` 文件，否则数据库记录将缺失原件。
