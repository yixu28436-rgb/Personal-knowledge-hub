# Personal Knowledge Hub（个人知识管理中心）

运行在 **DeepSeek Harness Web GUI** 内的本地优先 Cordis 插件，用于长期管理个人学习资料与工作资料：归档原件、整理文件夹/分类/标签、维护来源与版本元数据、建立中文全文检索，并预留后续阶段的 AI 知识提取、语义检索、知识图谱与学习复习能力。

当前状态：**阶段一（基础系统）已实现**；阶段二/三/四仍是规划项（相关页面为明确标注的占位页）。阶段一插件运行时与正式自动化测试完全离线：不调用 AI、不访问外部网络、不产生遥测。

- 验证环境：DeepSeek Harness `0.2.2-rc.1` / Node `24.22.1` / SQLite `3.53.4`；自动化与实机检查结果见 [docs/test-report.md](docs/test-report.md)
- 插件包：`@local/personal-knowledge-hub`（本地 link 安装，不发布到 npm）
- 安装：通过 Harness 的 `plugin_manager` 本地 link 安装，详见 [docs/installation.md](docs/installation.md)
- 数据根：`$DSH_HOME/knowledge-hub`（默认 `~/.dsh/knowledge-hub`）

> 本项目是社区/个人项目，不是 DeepSeek 官方插件，也不代表 DeepSeek 的立场。它依赖 Harness `0.2.x` 的插件与 Connection 接口；升级 DSH 前请先跑测试并做页面验收。

> 真实浏览器里的视觉、主题、键盘焦点与真实点击交互需要使用者确认；自动化测试不把未执行的视觉检查写成通过。详见 [docs/test-report.md](docs/test-report.md)。

## 一、阶段一功能

| 模块 | 已实现 |
| --- | --- |
| 资料导入 | PDF、DOCX、XLSX、PPTX、TXT、MD、PNG、JPG、CSV；浏览器多选/拖拽上传，单个文件或批次限额校验；扩展名 + 文件头/文本特征校验；流式写入临时区；SHA-256 去重；原子落盘；记录来源、原文件名、导入时间与浏览器文件时间 |
| 原件保护 | 原件按 SHA-256 存放于 `objects/`，应用层无修改路径；重命名/移动只改元数据；重复导入不重复保存；处理失败不损坏原件 |
| 文件夹 | 多级虚拟文件夹；新建、重命名、移动、删除（仅空文件夹）；左侧文件夹树与计数；按文件夹筛选 |
| 知识分类 | 预置 5 个一级分类与 19 个子分类（可自定义）；多级树；一份资料可属于多个分类；增删改、移动、防环与深度限制；用户确认的分类关系带 `origin/confirmed` 保护 |
| 标签/关键词 | 多标签、手动关键词；自动创建、去重、重命名、删除；标签计数；关键词用于搜索 |
| 元数据 | 标题、原文件名、类型、MIME、大小、SHA-256、来源、导入/文件创建/更新时间、修订号、回收时间、正文解析状态；修订快照与审计日志 |
| 搜索 | 统一搜索入口（“全部资料” + 首页快捷搜索）：文件名/标题、标签、分类、关键词、TXT/MD/CSV 正文；按类型、分类（含子分类）、标签、导入日期、未分类、回收站筛选；相关度/导入/更新/标题排序；分页；FTS5 trigram + 短词回退；索引重建 |
| 回收站 | 软删除与恢复；彻底删除需 UI 二次确认 + Host 一次性票据；无引用原件才清理；保留审计墓碑与导入历史 |
| 界面 | 页面内八项导航：知识库首页、全部资料、知识分类、标签管理、知识图谱、AI 知识助手、学习与复习、系统设置；三栏布局（左导航 + 主内容 + 右详情）；桌面为主，768–1279 折叠导航/详情抽屉；中文优先，en 回退；Harness 主题 token；键盘/对话框/aria 基础支持 |
| 数据备份 | 无 UI 备份脚本 `scripts/backup.mjs`（SQLite 一致快照 + 原件/派生文件 + manifest + SHA-256）；完整恢复 UI 与自动备份留到阶段四 |
| 系统设置 | 数据根、版本/阶段、导入限额、搜索状态、各功能阶段状态（AI/图谱/复习/备份均为只读状态）、重建索引 |

### 阶段一明确不做（后续阶段，不伪造）

- **阶段二**：PDF/DOCX/XLSX/PPTX/图片正文解析或 OCR；AI 摘要、观点、概念、知识卡片、自动分类建议、AI 问答。
- **阶段三**：自然语言/语义向量检索、知识关联与图谱、学习复习与复习问题。
- **阶段四**：备份/恢复界面、自动备份、完整错误处理/性能优化与全量回归。

阶段一“知识图谱”“AI 知识助手”“学习与复习”页面仅显示阶段与能力说明，不提供假数据、假按钮或假聊天框。PDF/Office/图片类型当前只归档 + 元数据，正文状态为“阶段二解析”；TXT/MD/CSV 才建立全文索引。

## 二、快速开始

安装并启用后，**刷新 Harness Web 页面**（或重新打开 `dsh web` 打印的登录地址），左侧全局侧栏应出现 **知识中心**；点击后：

1. 首页查看统计与快捷搜索；点“导入”选择一个 TXT/MD/CSV 文件，确认状态从“解析中”变为“已索引”。
2. 在“全部资料”尝试搜索正文（例如 2 字中文如“资产”、3 字以上如“ETF”“资产配置”），打开右侧详情。
3. 编辑标题、文件夹、分类、标签、关键词，查看修订/审计；把资料移入回收站，再从回收站恢复或彻底删除。
4. 在“知识分类/标签管理”创建、改名或删除；在“系统设置”查看数据根、限额并重建索引。

详细安装/更新/卸载步骤：[docs/installation.md](docs/installation.md)。完整环境需求、实际验证记录与未验证项：[docs/test-report.md](docs/test-report.md)。

> 重要：如果页面在插件升级前已经打开，浏览器可能仍持有旧客户端模块；刷新页面即可。若侧栏没有入口，先确认安装/启用成功、查看插件管理页与 Host 日志，再按 [docs/faq.md](docs/faq.md) 排查。

## 三、开发与测试

```bash
cd personal-knowledge-hub

# 重新生成客户端（零 npm 依赖）
node scripts/build-client.mjs
node scripts/check.mjs                # 23 项静态/安全/构建一致性检查

# 自动化测试（临时数据根，不触碰真实知识库）
npm test                              # 等价于 node --test test/*.test.js
node --test test/*.test.js
```

- 测试覆盖：迁移/重开、预置分类只播种一次、九类导入与签名、限额、去重、并发、正文解析/编码、搜索（中文 1/2/3 字、多词、特殊字符、筛选、回收站）、分类/标签/文件夹守卫、修订冲突、回收站/恢复/彻底删除票据、重建索引、HTTP/RPC 路由与 owner 校验、备份脚本。
- 测试使用独立临时目录；不会写入 `$DSH_HOME/knowledge-hub`。
- 当前实际结果：`npm test` → **67 tests / 66 pass / 0 fail / 1 skipped**（跳过项是需显式开启的 live-broker）；`PKH_LIVE_URL=http://127.0.0.1:3080 npm test` → **67/67 pass**；`node scripts/check.mjs` → **23/23**。详见 [docs/test-report.md](docs/test-report.md)。
- 客户端由 `client-src/*.js` 拼接为单文件 `client.js`；不要直接改 `client.js`（`scripts/check.mjs` 会检查它与源码的确定性构建一致）。

- 修改 Host 代码后，重新加载插件或重启 DSH（HMR 会替换 linked package 的模块；若未生效则重启）。修改客户端后刷新页面。
- 开发期为补充客户端 UI 冒烟曾临时使用 `jsdom`/`react` 测试工具（未加入项目依赖或运行时）；正式测试不依赖它们。相关过程与限制见 [docs/test-report.md](docs/test-report.md) 与 [CONTRIBUTING.md](CONTRIBUTING.md)。

### 验证摘要

- 开发机安装：`application: applied`；`sidebar.panellist` 与 `main` 均可见 `personal-knowledge-hub` 且 `active`。
- 数据根初始化：`db/knowledge.sqlite`（WAL）、`objects/`、`derived/`、`tmp/`、`backups/`；初始 24 个预置分类。
- 未认证访问 `/api/pkh/rpc`、`/api/pkh/import`、`/api/pkh/file` → 401；伪造跨域 Origin → 403（由 Harness `/api` 桥拦截）。
- 真实浏览器视觉与点击验收未自动化；由使用者在自己的 Harness Web 页面完成。
- 阶段二/三仍需的 PDF/OCR/embedding 依赖**未安装**；这是明确的阶段边界，不是隐藏缺失。

## 四、数据与安全

- 数据根默认 `$DSH_HOME/knowledge-hub`（`0700`）；原件 `objects/<sha2>/<sha>`、处理正文 `derived/<docId>/text.txt`、数据库 `db/knowledge.sqlite`。元数据/审计/索引与原件/正文分离；FTS 索引可重建。
- 原件不可由 AI 修改或删除；阶段一没有任何 AI。未来 AI 只能写派生层与未确认建议；用户确认的分类不会被自动改写。删除仅通过回收站 + 二次确认 + Host 票据；彻底删除保留最小墓碑审计。
- 阶段一插件运行时零网络、零遥测、零外部服务；数据传输仅同源 `/api/pkh/*`，页面不加载 CDN、外部字体或图标。开发期可选 UI 冒烟测试工具的外部下载见测试报告，不进入运行路径。
- 凭据不使用、不保存；阶段二若接入外部模型，密钥走 Harness `ctx.credentials`，外部调用须逐次明确同意。详见 [docs/architecture.md](docs/architecture.md) 与 [docs/faq.md](docs/faq.md)。
- 备份脚本含个人资料，请本地保护；备份/恢复步骤见 [docs/backup-restore.md](docs/backup-restore.md)。

## 五、项目结构

```
personal-knowledge-hub/
  package.json                 Cordis bundle / Client 清单，零 npm 依赖
  cordis.patch.yml             Host 插件行
  index.js                     Host 入口（转调 lib/host/plugin.js）
  client.js                    浏览器模块（由 client-src 生成）
  client-src/
    00-base.js                 常量、hooks、纯工具
    01-i18n.js                 中文/英文词典（503 keys）
    02-icons.js                内联原创 SVG 图标
    03-api.js                  同源 RPC/上传/下载接口
    04-ui.js                   Button/Modal/Select/Toast 等基础控件
    05-detail.js               右侧详情、编辑、回收站/purge 对话框
    06-import.js               多文件导入与解析轮询
    07-overview.js             首页
    08-library.js              全部资料、搜索、筛选、分页、文件夹
    09-taxonomy.js             分类/标签页面
    10-settings.js             系统设置
    11-placeholder.js          未来模块占位页
    12-app.js                  三栏壳、八项导航、抽屉、状态
    13-styles.js               作用域 CSS（宿主主题 token）
    14-apply.js                slot/locale 注册与 factory 导出
  lib/host/
    util.js                    错误类型、校验、时钟、路径/限额解析
    db.js                      schema/迁移/种子
    text.js                    解码、二进制检测、分块、片段、FTS 辅助
    core.js                    全部业务：导入提交、提取队列、元数据、树、回收站、搜索、审计
    rpc.js                     RPC 端点分发与 owner 校验
    http.js                    上传/下载 Fetch 处理（流式、消费 body、下载 containment）
    app.js                     createApp：装配、状态、whenIdle/stop
    plugin.js                  Cordis apply/inject；注册 /api/pkh/{rpc,import,file}
  scripts/
    build-client.mjs           零依赖客户端拼接（支持 --check）
    check.mjs                  静态/安全/构建一致性检查
    backup.mjs                 无 UI 备份（tar.gz + SHA-256 + manifest）
  test/                        node:test 测试与 helpers/夹具
  docs/
    architecture.md            架构、模块边界、安全模型、阶段扩展点
    database.md                数据模型、初始化、事务与索引
    installation.md            安装/启动/更新/卸载
    backup-restore.md          备份与手工恢复
    faq.md                     常见问题/排错
    phase1-contract.md         阶段一实现契约与接口细节
    test-report.md             实际测试结果
  locale/                      插件元数据（zh/en）
  icon.svg                     插件图标
  README.md
```

## 六、已知限制（阶段一）

- PDF/Office/图片无正文提取、无 OCR；全文搜索仅覆盖 TXT/MD/CSV 与元数据。
- 无 AI、无 embedding 服务；阶段三语义检索需本地模型（联网下载）或外部 embedding（需批准）；否则保持关键词/全文检索。
- 浏览器上传无法获取本机源路径；记录来源方式、原文件名、文件时间与可编辑来源说明。整目录/本机路径导入未实现。
- 阶段一没有备份/恢复 UI；只有脚本与手工恢复说明。自动备份、恢复演练在阶段四。
- 中文 1–2 字搜索走 LIKE 回退；结果正确，大数据量下性能需基准测试；后续可加 bigram/分词。
- 仅目标 Harness Web GUI；dsh-go 手机原生界面不显示 Cordis 插件。
- 真实浏览器 UI 视觉与真实点击导入/搜索/删除需使用者验收（自动化测试不替代视觉验收）。
- 依赖 Harness 0.2.x 的 slots/`/api` Fetch/owner 安全模型；升级前需回归。
- 全量数据备份前请先看备份文档的并发/一致性说明；阶段一没有自动恢复回滚。

## 七、文档索引

- [架构设计](docs/architecture.md)
- [数据库结构与初始化](docs/database.md)
- [安装、启动与卸载](docs/installation.md)
- [备份与恢复](docs/backup-restore.md)
- [常见问题与排错](docs/faq.md)
- [阶段一实现契约](docs/phase1-contract.md)
- [实际测试报告](docs/test-report.md)

## 八、下一阶段前置条件

阶段二开始前需要确认并允许（当前未做、未联网）：

- PDF 解析（例如 poppler-utils / pypdf / pdfjs-dist）、DOCX/PPTX 解析、ZIP/OOXML 读取、图片 OCR（tesseract 或经同意的视觉模型）；当前开发环境没有这些包，离线缓存也没有。
- 外部 AI 服务调用与 provider/model 选择；默认关闭、逐次同意，资料仅在明确同意后发送；密钥使用 Harness `ctx.credentials`。
- 阶段三还需选择本地 embedding 模型（需下载）或外部 embedding 服务；当前 Harness 没有内置 embedding。

确认阶段二清单后再安装依赖；阶段一插件不会擅自联网或上传资料。

## 九、许可证与参与

- 代码与文档采用 [MIT License](LICENSE)，Copyright (c) 2026 Personal Knowledge Hub contributors。
- 安全问题请按 [SECURITY.md](SECURITY.md) 私下报告；不要在 issue 里贴个人文档、备份或凭据。
- 参与开发请先读 [CONTRIBUTING.md](CONTRIBUTING.md)；测试与检查命令见上。
- 本项目不是 DeepSeek 官方项目；DeepSeek Harness 的名称与权利归其权利人所有。
