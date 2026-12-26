# Personal Knowledge Hub — 架构设计（阶段一）

> 本文描述阶段一已经落地和后续阶段预留的架构。阶段一范围、验收与接口细节见 [phase1-contract.md](phase1-contract.md)。当前实际状态以仓库源码与 [test-report.md](test-report.md) 为准。

## 1. 目标与边界

Personal Knowledge Hub 是运行在 DeepSeek Harness Web GUI 内的 Cordis 插件，面向长期个人知识管理：

- 阶段一：资料归档、文件夹、多级分类、多标签、关键词、来源/时间元数据、正文提取（仅 TXT/MD/CSV）、全文检索、回收站、版本/审计基础、中文三栏界面。
- 阶段二：PDF、DOCX、XLSX、PPTX、PNG/JPG 的解析/OCR，AI 摘要、观点、概念、关键词、分类建议、知识卡片和知识问答。AI 只写派生层，默认关闭，外部模型调用须逐次同意。
- 阶段三：语义向量检索、知识关联/图谱、学习与复习、周报/复习问题。
- 阶段四：备份恢复 UI、自动备份、完整错误处理/性能与回归测试。

阶段一明确**不**做：AI 调用、外部网络请求、PDF/Office/图片正文解析、语义检索、知识图谱、AI 助手、学习复习、备份/恢复界面、Agent 工具。界面中的不可用页面明确标注阶段，不展示伪造数据或假开关。

## 2. 运行载体与约束（已核实）

- Harness `0.2.2-rc.1`，当前 `profile=web`。插件目标载体是 **Harness Web UI**；dsh-go 手机原生 Flutter 界面不承载 Cordis 页面。
- Host 与 Client 在同一个 Cordis bundle 中；Host 入口为 `index.js`（转调 `lib/host/plugin.js`），Client 为 `client.js`。安装经 `plugin_manager install_bundle`，不手工编辑 profile。
- 工作区 link 插件无法解析 `@deepseek-ai/*`、`zod`、`schemastery` 等包，因此阶段一 **零 npm 依赖**：Host 只用 Node 内置模块与 `ctx`；Client 只 `require('react')`，不引入 Harness Client UI 包或外部图标/字体/CDN。
- Host 数据访问不使用 `ctx.fs`：本 profile 的 `ctx.fs` 是沙箱文件系统，写 `$DSH_HOME` 会被 `FS_SANDBOX_DENIED`；知识库根必须用 `node:fs`。
- 数据接口不能使用裸 `webServer.register`（无鉴权）：元数据、上传、下载都走 `ctx.connection.fetch.register('/api/pkh/...')`，由 `/api` 桥完成 Cookie、Host/Origin 与 owner 校验。元数据端点 `POST /api/pkh/rpc` 使用 JSON 信封；上传是 streaming；下载是 GET。
- 运行环境能力：Node `v24.22.1`、SQLite `3.53.4`、FTS5 trigram/unicode61、JSON1、WAL、`TextDecoder` GB18030、`Intl.Segmenter` 可用；没有内置 PDF/Office/OCR/embedding 能力，相关事项在后续阶段单独决策。

## 3. 总体架构

```
┌──────────────────────────── Harness Web GUI ────────────────────────────┐
│  sidebar.panellist  ──►  “知识中心”入口                                  │
│  main[key=personal-knowledge-hub]  ──►  React 页面（三栏）                │
│      ├─ 页面内八项导航 / 文件夹树                                        │
│      ├─ 内容区（首页 / 全部资料 / 分类 / 标签 / 设置 / 占位）              │
│      └─ 右侧详情面板                                                     │
└───────────────┬─────────────────────────────────────────────────────────┘
                │ 元数据: POST api/pkh/rpc（JSON 信封）
                │ 上传/下载: 相对 api/pkh/import、api/pkh/file（同源 Cookie）
┌───────────────▼─────────────────────────────────────────────────────────┐
│ Cordis Host 插件                                                         │
│  plugin.js       生命周期、inject、路由注册、清理                         │
│  app.js          createApp：装配服务、调度提取队列、提供给 RPC/Fetch 的入口 │
│  rpc.js          业务端点分发、owner 校验、错误包                         │
│  http.js         import/file Fetch 路由（流式上传、回收请求体、下载校验）   │
│  core.js         文档/分类/标签/文件夹/回收站/审计业务                   │
│  db.js           SQLite 迁移、连接、种子、事务                            │
│  text.js         解码/分块/编码检测/FTS 查询辅助                          │
│  util.js         错误类型、校验、时钟、通用工具                           │
└───────────────┬─────────────────────────────────────────────────────────┘
                │ node:fs（仅插件数据根，0700/0600）
┌───────────────▼─────────────────────────────────────────────────────────┐
│ 数据根（默认 $DSH_HOME/knowledge-hub）                                    │
│  db/knowledge.sqlite  元数据、来源、修订、审计、FTS 索引                   │
│  objects/<sha2>/<sha> 不可变原件                                          │
│  derived/<docId>/text.txt 文本类正文（可由原件重建）                       │
│  tmp/ 上传临时区   backups/ 备份（阶段四 UI，本阶段脚本落地）                │
└─────────────────────────────────────────────────────────────────────────┘
```

### Host 与 Client 的边界

- Host 是唯一的数据写入口，所有校验、事务、权限、审计都在 Host；Client 只发送业务 ID/值，不发送路径、SQL 或文件系统指令。
- 全部数据端点都在 `/api` 桥内；精确 Fetch 路由自动 owner-only。业务 handler 仍保留 owner 校验，便于直接调用测试。
- Client 不读本地文件路径、不写数据根，只调用同源 API；文件下载通过认证 Fetch 路由。
- 业务逻辑不依赖 Cordis，`createApp({ctx, config})` 可脱离真实 Host 用临时数据根测试。

### 与 Harness 插件机制的对应

| 需求 | 使用机制 | 说明 |
| --- | --- | --- |
| 全局入口与页面 | `sidebar.panellist` + `main` | 同一个 `id/key`；不替换应用根、不用 iframe |
| 页面内导航与右侧详情 | React 组件 | Harness 右侧栏是会话级的，知识库详情固定为页面内第三栏 |
| 元数据读写 | Connection 精确 Fetch 路由 `POST /api/pkh/rpc` | JSON 信封；`/api` 桥 owner-only；逐端点校验 |
| 大文件上传/下载 | Connection 精确 Fetch 路由 `/api/pkh/*` | 上传 streaming，不经过 JSON/base64；先消费 body 再响应 |
| 下一阶段外部 AI | `ctx.llm` | 阶段一不加载/不调用；阶段二显式同意后使用已配置 provider |
| 凭据 | `ctx.credentials` | 阶段一不使用；未来不把 API Key 写入 DB/日志/配置 |
| 后台解析 | 插件内 FIFO 队列 | 阶段一仅文本；不暴露给 Agent，不依赖 `ctx.jobs` 的会话归属 |

## 4. 十个技术模块的阶段落点

| 模块 | 阶段一 | 后续 |
| --- | --- | --- |
| 1 文件管理 | 九类文件导入归档、标识/魔数校验、去重、文件夹、元数据重命名/移动、回收站 | 本机目录导入、新原件版本、批量移动等增强 |
| 2 文档解析 | TXT/MD/CSV 流式解码分块；其他类型仅归档并标记 `deferred` | 阶段二：PDF/DOCX/XLSX/PPTX/图片 OCR；需新增依赖并获批准 |
| 3 知识提取 | 不执行 AI；保留 `derived/` 与状态字段 | 阶段二：摘要、观点、概念、关键词、分类建议、卡片、证据定位 |
| 4 元数据管理 | 资料/来源/时间/哈希、文件夹、分类、标签、关键词、确认标记、修订快照、审计 | 阶段二 AI 建议与用户确认流转；不覆盖已确认分类 |
| 5 搜索引擎 | 基础全文 + 元数据搜索 + 筛选 + 分页；FTS5 trigram + 短词 LIKE 回退 | 阶段三自然语言/语义/混合检索 |
| 6 向量检索 | 接口/数据布局预留；阶段一不实现 | 阶段三：本地 embedding 模型或经批准的外部 embedding |
| 7 知识关系 | 不实现；阶段三导航占位 | 阶段三：重复概念、主题关联、图谱、手动编辑、关联跳转 |
| 8 AI 问答 | 不实现；占位页说明 | 阶段二：RAG 问答、来源引用、事实/推论/外部信息标注、证据校验 |
| 9 用户界面 | 八项导航、三栏页面、导入、搜索、分类/标签、设置、回收站、详情编辑 | 阶段二/三逐步开放图谱、助手、复习页面 |
| 10 数据备份 | 数据布局、说明、无 UI 的备份脚本（可选项已落地） | 阶段四：备份/恢复 UI、自动备份、版本兼容校验与恢复演练 |

## 5. 数据模型

完整 DDL 与迁移在 `lib/host/db.js`；数据库结构说明见 [database.md](database.md)。阶段一关键表：

- `documents`：当前资料元数据（标题、原名、类型、大小、SHA-256、文件夹、来源、时间、状态、修订号、回收时间）。
- `files`：原件版本记录；阶段一 v1，原件位于 `objects/<sha2>/<sha>`。
- `imports`：导入尝试历史（含重复/拒绝），记录来源与结果。
- `folders`、`categories`：单亲多级树；预置分类稳定 ID、只播种一次。
- `doc_categories`、`doc_tags`、`document_keywords`：资料的多值关系；`origin`/`confirmed` 预留未来 AI 建议；阶段一均为用户确认值。
- `document_revisions`：资料元数据修订快照；`audit_log`：重要操作审计。
- `settings`：`categories_seeded` 等内部标志与未来设置。
- `search_chunks`：FTS5 trigram 分块索引（可重建）；正文源文件在 `derived/`。

时间统一存储 UTC ISO-8601；界面按本地时区展示。ID 使用 `crypto.randomUUID()`；预置分类使用稳定 slug ID。

## 6. 核心数据流

### 6.1 导入

1. Client 预检批量/单文件限制，POST 原始字节到 `api/pkh/import?name=...&folderId=...&lastModified=...`；`fetch` 以流式进入 Host。
2. Host 校验 query、文件扩展名允许列表和大小限制；流式写 `tmp/`，同时计算 SHA-256、检查大小；不完整或错误时清理临时文件。
3. 校验文件魔数/文本特征；重复 SHA-256 返回已有资料状态（含回收站中的资料），记录导入历史与审计，不建新资料。
4. 合法新文件：在数据根内原子 rename 到 `objects/`；事务写入 `documents`、`files`、`imports`、修订/审计；关闭文件后返回 `contentStatus='pending'`。
5. （仅 TXT/MD/CSV）后台队列提取：解码 → 校验文本 → 分块 → 写 `derived/<docId>/text.txt` → 事务重建该资料的 `search_chunks` → 状态 `ready`/`empty`；失败只置 `failed`/记录错误，原件和已落盘派生数据不被破坏。
6. 启动时清理 `tmp/`、将未完成的 `processing` 重置为 `pending` 并恢复队列；失败资料只能经显式重试或重建索引处理。

### 6.2 搜索

- 查询按空白切词（最多 8 个、每词 80 码点），全部词必须匹配（AND）。
- 元数据：标题、原文件名、关键词、标签名、分类名用参数化 `LIKE`（转义 `%`、`_`、`\`）；正文：≥3 码点词用 FTS5 trigram 短语匹配（转义引号），<3 码点词用 `instr(lower(text), lower(?))` 回退。
- 查询时关联 `documents` 过滤 active/trash、文件夹、分类（含后代）、标签、类型、导入日期本地日、未分类；按标题/文件名命中、正文 BM25、时间排序；分页。
- 命中正文时返回最佳 chunk 的 snippet（`[[`/`]]` 标记）和 1-based 行号；元数据命中可只返回标题/文件名。
- 搜索索引可由 `maintenance.rebuildIndex` 从 `derived/` 重建；索引与元数据分离，索引损坏不致命。
- 阶段一不提供：自然语言解析、同义词、向量/语义相似度、跨语言检索。

### 6.3 元数据编辑与分类保护

- Client 的修改请求必须带 `expectedRevision`。事务内校验并更新，递增 `revision`，写修订快照与审计；冲突返回 `revision_conflict` 及当前 revision。
- 分类/标签/关键词替换采用“全量集合”语义；阶段一写入 `origin='user', confirmed=1`。未来 AI 只能新增 `confirmed=0` 建议；已确认记录永不被 AI 覆盖（服务层约束 + 测试）。
- 文件夹/分类树更新防止自环、父级环、深度超限、同级重名；删除非空节点返回明确错误。
- 标签可新建、改名、删除；改名会影响全部资料上的显示，删除会解除关联（需确认）。分类删除仅允许空节点，避免误删用户确认的分类归属。

### 6.4 删除、恢复与彻底删除

- 移入回收站是软删除：资料仍可恢复，元数据、分类、标签、原件、正文索引保留；active 视图与首页统计/搜索排除。
- 从回收站恢复需要 `expectedRevision`；`contentStatus` 仍 pending 的文本可重新入队。
- 彻底删除仅允许回收站资料，分两步：
  1. `documents.purge.request` 校验 revision，发放一次性、10 分钟有效、内存态的票据；
  2. `documents.purge.confirm` 校验票据、资料仍在回收站且 revision 未变，再在事务/文件系统中清理资料、关联、修订、FTS、派生目录；无引用时清理原件；保留审计墓碑与导入历史。
- Client 侧要求再次明确确认（输入资料标题/删除词或明确勾选），但服务端票据是最终约束；绕过 UI 也不能直接删除。

## 7. 安全模型

- **本地优先**：阶段一零网络、零遥测、无外部 AI。页面只访问同源 `api/pkh/*`（含 `api/pkh/rpc`）。外部依赖/网络调用需在后续阶段单独批准。
- **最小权限**：插件仅在自身数据根内读写；不执行 shell、不跟随导入路径、不暴露通用文件读写；原始文件只读；Client 不接触真实路径/SQL。
- **认证与授权**：`/api` 桥自动校验 Cookie、Host/Origin、owner；`app.rpcHandler` 另保留 owner 检查，直接调用/测试也拒绝非 owner。只允许当前 owner，无匿名/跨用户接口。
- **原件保护**：原件按内容哈希命名，导入后应用层不提供修改路径；重命名/移动只改元数据；AI（后续）只读派生层。删除只走回收站 + 票据 + 双重确认。
- **输入校验**：扩展名 + 魔数/文本特征、文件名清洗、路径穿越拒绝、大小限制、请求体完整消费、JSON 字段逐项校验、FTS/LIKE 参数化与转义、`revision` 乐观锁。
- **数据完整性**：下载做对象路径 containment；导入 DB 失败不留半记录；处理失败不破坏原件；索引可重建；启动对账/清理临时文件；审计不写正文/密钥。
- **提示注入（阶段二）**：文档内容永远作为不可信数据；未来 AI 通过 `ctx.llm` 调用、无工具执行权限、无原件/用户元数据写权限；输出证据须与原文验证，找不到来源时明确说明；外部信息单独标注，需显式同意才发送。
- **凭据（阶段二起）**：API Key 只用 `ctx.credentials`，不进入数据库、配置、日志或客户端；备份不含凭据。
- **备份**：包含个人资料，建议本地保存并限制权限；默认输出在数据根 `backups/`，可显式导出到用户选择的本地目录；不自动上传。

## 8. 关键设计决策

1. **使用 Harness Connection 的 `/api` 路由而不是裸 HTTP 路由**：自建 webServer 路由无鉴权，不能用于数据接口；Connection 的 `/api` 桥已有 Cookie/Host/Origin 校验与 owner 约束。元数据 RPC 曾尝试自定义 `connection.rpc.handle('/pkh')`，但其注册依赖 caller shadow context 注入 `webServer`，在本地 linked 插件上不稳定；改为 `POST /api/pkh/rpc` JSON 端点后实机激活成功。
2. **使用 Node 内置 SQLite 而不是 npm SQLite 包**：环境无 `better-sqlite3`，离线无法安装；`node:sqlite` 在当前 Node 24 可用且 DSH 自身使用；阶段一不需要原生编译依赖。
3. **不把 SQLite/WAL 放 `/sdcard`**：FUSE 上锁与 fsync 不可靠；数据根放 ext4 的 `$DSH_HOME`，备份再导出。
4. **一个全局入口 + 页面内八项导航**：避免污染 Harness 全局侧栏并保持右侧详情联动；Harness 右侧栏是会话级，无法承载知识库详情。
5. **单数据库 + 文件层分离**：元数据/审计/FTS 在 SQLite；原件在 `objects/`；正文在 `derived/`。FTS 是派生索引，可重建。
6. **分块 FTS**：正文按约 1800 字符/行边界分块，行号可回溯；长文本流式处理，避免整文件驻留内存；为阶段二引用定位打基础。
7. **零 npm 依赖 + 零构建工具客户端**：客户端源码模块化，由自写构建脚本拼成单文件；避免离线安装/网络问题。代价是 UI 需用 `React.createElement` 编写。
8. **阶段一不引入解析依赖**：PDF/OCR/Office 依赖缺失且离线不可安装；阶段一先保证归档、分类、元数据与文本搜索闭环，后续阶段明确依赖清单后再引入。

## 9. 已知限制与替代方案

| 限制 | 阶段一处理 | 后续/替代 |
| --- | --- | --- |
| PDF/Office/图片正文不可搜索 | 归档 + 元数据；状态 `deferred` | 阶段二安装解析/OCR 依赖后重跑提取；无 PDF 本地路径时需安装 poppler/pypdf/pdfjs 等 |
| 无 embedding 服务 | 仅关键词/全文搜索 | 阶段三本地模型（需下载）或外部 embedding（需同意）；否则保持关键词/混合降级 |
| 中文 1–2 字查询走 LIKE | 结果正确，性能随数据量增加 | 基准测试；阶段二可加 bigram 索引或分词 |
| 浏览器上传没有源路径 | 记录上传方式、原文件名、文件修改时间、导入时间，可补来源说明 | 本机路径/目录导入留待后续，需重新评估权限 |
| 无浏览器自动化 | 本阶段主要用 host 自动化、静态检查、安装/槽位核验；视觉/交互由用户在页面验收 | 阶段后续可加浏览器回归；当前不伪造截图 |
| Harness API 为 0.2.x | 仅依赖已验证的 `slots`、Connection 的 `/api` Fetch 路由、`locale` | 升级 DSH 时回归本插件；传输层保持薄 |
| 无备份/恢复 UI | 数据根布局 + 无 UI 备份脚本 + 手工恢复文档 | 阶段四完整实现 |
| 页面内三栏 + Harness 全局侧栏 | 桌面宽屏可同时显示；平板折叠内部导航/详情抽屉 | 不替换应用根；如要独立全屏应用需另行实现独立页面（不在当前插件目标内） |

## 10. 后续阶段扩展点

- **解析/AI**：`derived/` 已有按资料目录；阶段二可在 `documents` 旁新增提取结果版本表/文件，仅读 `objects/`，永不改原件。AI 只接受派生文本分块，输出结构化 JSON + 证据 quote/locator，经服务端验证后写入派生层；分类/标签/关键词建议以 `confirmed=0` 写入，用户确认后才转为 `confirmed=1`。
- **向量**：阶段三新增 embedding 表（doc/chunk id、模型、维度、向量、版本）与混合检索服务，不改变阶段一元数据契约；索引可重建。
- **图谱/关系**：阶段三新增关系表（来源、目标、类型、证据、用户确认），基于已提取概念/标签生成建议，UI 画布与右侧详情联动；用户可手动编辑。
- **复习/周报**：阶段三/四以插件内定时器生成，默认关闭、可配置；Host 未运行时下次启动补跑；不自动创建 Harness 会话。需要明确用户确认后才启用的自动任务。
- **备份/恢复**：阶段四在现有数据根布局上增加 SQLite 快照、manifest/schema 校验、恢复 UI、自动备份与恢复演练；阶段一脚本 `scripts/backup.mjs` 提供基础快照能力。
- **Agent 工具**：阶段二起可提供只读检索/引用工具；删除、原件修改、分类确认等用户动作永不暴露给 Agent。所有工具与 UI 复用同一 Host 服务，不重复实现业务逻辑。

## 11. 阶段一文件结构

```
personal-knowledge-hub/
  package.json                 Cordis bundle / Client 清单
  cordis.patch.yml             Host 插件行
  index.js                     Host 入口（转调 lib/host/plugin.js）
  client.js                    构建后的浏览器模块（由 client-src 生成）
  client-src/                  模块化 UI 源码：i18n、样式、api、组件、页面
  lib/host/
    util.js                    错误类型、校验、时钟/ID 等
    db.js                      SQLite schema/迁移/种子
    text.js                    文本解码、分块、检索辅助
    core.js                    资料/分类/标签/文件夹/回收站/审计业务
    rpc.js                     RPC 业务分发与 owner 校验
    http.js                    上传/下载 Fetch 路由处理
    app.js                     createApp：装配与队列
    plugin.js                  Cordis apply/inject、路由注册、清理
  scripts/
    build-client.mjs           零依赖客户端拼接构建（支持 --check）
    check.mjs                  静态与安全检查
    backup.mjs                 无 UI 逻辑备份（tar.gz + SHA-256）
  test/                        node:test 自动化、fixtures、helpers
  docs/                        本架构文档、DB 结构、安装、备份恢复、FAQ、测试报告
  locale/                      Plugins 元数据（zh/en）
  icon.svg                     原创图标
  README.md
```

阶段一实际文件名/实现以源码为准；如与本文的预留结构有差异，以源码和测试报告为准。
