# 安装、启动与卸载（阶段一）

## 1. 环境要求

- DeepSeek Harness Web：本机验证版本 `0.2.2-rc.1`，`profile=web`。更低/更高版本未验证；升级 DSH 后请先跑测试与页面验收。
- Node：需要支持 `node:sqlite` 的 Node（≥ 22.5）；本机实测 `24.22.1`，SQLite `3.53.4`，FTS5 trigram 可用。DSH Host 进程使用的 Node 与项目测试 Node 版本应一致。
- 无需数据库服务、无需 npm 安装依赖、无需联网。首次安装只使用本地工作区包和已有 profile。
- 可选：`tar`（备份脚本使用；本机已具备）。没有 tar 不影响插件使用，只影响 `scripts/backup.mjs`。
- 浏览器：支持现代 Chromium/WebView 的桌面 Web 界面；768px 以上可用；不做手机原生 App 适配。

## 2. 安装

项目目录：`<project-dir>`（例如 `~/personal-knowledge-hub`）。它已经是 Cordis bundle（含 `package.json`、`cordis.patch.yml`、`index.js`、`client.js`）。

### 推荐方式：由 Harness Agent 通过插件管理安装

在当前/任意 Harness 会话中，让 Agent 执行插件管理工具的 `install_bundle`，目标为项目绝对路径：

- 工具：`plugin_manager`
- action：`install_bundle`
- target：`<absolute-path-to-project>`（项目目录的绝对路径）

安装会：
1. 以 `link:` 方式把包加入 `web` profile（不复制源码，方便后续开发）；
2. 在 profile 的 bundle 列表追加 `@local/personal-knowledge-hub` 并启用；
3. 尝试热应用 Host 插件（结果里的 `application` 决定是否已生效）。

安装前不要手工编辑 `cordis.patch.yml` / profile `package.json`；安装结果若出现 `pendingBuilds`、失败或 `restart-required`，按提示处理/重启 DSH。

### 手动方式（不推荐，仅作排查）

若无法使用 Agent 工具，可让 Harness 的插件管理页面或 `dsh plugin` 相关命令安装本地包；不要自己拼接 profile 的 YAML/依赖。无论哪种方式，安装目标都是上述绝对路径。若工具报告“already-installed”，说明 profile 已链接该包；重启/重载 Host 后再验证。

### 安装后核验

1. 安装工具结果应为 `application: applied`（或按提示重启后生效）；`plugin_manager`/插件管理页面能看到 `@local/personal-knowledge-hub` 已启用。
2. 刷新 Harness Web 页面，左侧全局侧栏出现 **知识中心** 入口。
3. 打开后应看到八项页面内导航：知识库首页、全部资料、知识分类、标签管理、知识图谱、AI 知识助手、学习与复习、系统设置。
4. 数据根自动创建为 `$DSH_HOME/knowledge-hub`（未设置 `DSH_HOME` 时为 `~/.dsh/knowledge-hub`），包含 `db/`、`objects/`、`derived/`、`tmp/`、`backups/`。
5. 打开“系统设置”确认版本、数据根、限额、搜索状态；打开“全部资料”导入一个 TXT/MD/CSV 文件，确认状态变为已索引并可搜索。
6. 不登录的外部请求访问 `http://127.0.0.1:3080/api/pkh/import` 应返回 401；在 Harness 内页面操作才携带登录 Cookie。

> 自动验证方式：Host 通过 `node:test` 临时数据根测试；安装后检查插件启用/路由和 Client 注册。真实浏览器里的视觉效果与鼠标/键盘交互需你在 Web 页面确认；详见 [test-report.md](test-report.md)。

## 3. 启动/停止

- 插件不是独立服务：DSH Web 启动时按 profile 组合自动加载 Host 插件；浏览器打开 Web UI 时加载 Client 模块。无需执行单独的 `npm start`。
- Host 启动时自动创建/迁移数据库，清理 `tmp/`，恢复未完成的文本提取。数据根不存在时会创建；若创建失败，插件启动报错，数据不会被悄悄写到别处。
- 停止 DSH Web/桌面端即停止插件。建议正常退出；不要在提取/导入过程中强杀进程（数据库 WAL + 原子落盘可降低风险，但可能留下 `tmp/` 待下次清理）。
- 重启后数据仍在；未完成文本解析会继续。分类、标签、回收站、审计、搜索索引均在数据根内。

## 4. 更新

- 项目通过 `link:` 安装，修改本目录源码后：
  1. `node scripts/build-client.mjs` 重建 `client.js`；
  2. `node scripts/check.mjs` 与 `npm test` 通过；
  3. 重新加载/重启 DSH Host，让新的 Host JS 模块生效；刷新 Web 页面加载新的 Client 模块。
- 替换正在运行的已安装 Host 包通常需要重启；只刷新浏览器不保证 Host 代码更新。仅安装新 bundle 时可能可热应用，但本阶段开发建议重启后验收。
- 更新前先备份数据根（见 [backup-restore.md](backup-restore.md)）；阶段一没有 schema 之外的数据迁移，但未来版本可能升级 schema。

## 5. 禁用/卸载

- 禁用：插件管理页面关闭 `@local/personal-knowledge-hub`，或让 Agent 设置禁用；Host 路由/Client 入口停止。数据根保留。
- 卸载：插件管理页面移除，或让 Agent 执行 `remove_bundle`。**卸载不会删除 `$DSH_HOME/knowledge-hub`**；需要保留数据时先备份，需要清理时在确认不再需要后自行移走数据根（不要在插件仍写入时手工删文件）。
- 禁用/卸载后重新启用：数据根仍在，分类/标签/资料/索引保留。若数据根被移动，需要把目录放回或修改插件数据目录配置（见下）。

## 6. 配置（高级）

阶段一使用默认值，不需要配置：

- 默认数据根：`$DSH_HOME/knowledge-hub`。插件配置 `dataDir` 可覆盖，必须是绝对路径。
- 默认限制：单文件 100 MiB，图片 30 MiB，单批 50 个 / 500 MiB（批量限制在客户端；Host 强制单文件限制）。插件配置 `limits.maxFileBytes`、`limits.maxImageBytes` 可覆盖 Host 单文件限制。
- 修改配置属于 profile 变更：通过插件配置界面/配置编辑器或由 Agent 操作，不要手工改 profile 文件；修改数据目录前先备份，并确认旧目录已停止写入。
- 阶段一不提供数据目录迁移 UI。若要迁移：停 DSH → 移走旧数据根 → 修改 `dataDir` → 启动并验收；失败时改回并恢复目录。

## 7. 常见安装问题

- **插件列表有但页面没出现**：刷新页面；检查 Host 是否已加载新模块（必要时重启）；确认不是 dsh-go 原生界面；见 [faq.md](faq.md)。
- **Host 启动失败**：查看日志；常见原因是 Node 无 `node:sqlite`/FTS5、数据目录无写权限、旧版本数据库迁移失败。不要删除原数据；先备份并保留错误日志。
- **403/401**：Web 登录会话过期或不是 owner。重新从 `dsh web` 地址打开并刷新；不要抓取/硬编码 token。
- **安装结果 `restart-required`/未生效**：正常重启 DSH Web，再刷新页面。
- **修改源码后仍是旧界面**：浏览器缓存/旧 bundle；重启 Host 并刷新。运行 `node scripts/build-client.mjs --check` 确认 `client.js` 与源码一致。
