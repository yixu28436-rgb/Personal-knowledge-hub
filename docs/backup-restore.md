# 数据备份与恢复（阶段一）

阶段一不提供备份/恢复界面；按已确认方案，在阶段一末尾附带一个无 UI 的备份脚本，完整恢复界面与自动备份留到阶段四。本文件说明当前可用的手工备份/恢复流程。

## 备份什么

知识库的全部用户数据位于数据根（默认 `$DSH_HOME/knowledge-hub`；未设置 `DSH_HOME` 时默认为 `~/.dsh/knowledge-hub`）：

| 路径 | 内容 | 说明 |
| --- | --- | --- |
| `db/knowledge.sqlite` | 元数据、来源、分类/标签关系、修订、审计、搜索索引 | SQLite 数据库；备份时用 `VACUUM INTO` 生成一致快照 |
| `objects/` | 原始文件 | 按 SHA-256 内容寻址，不可变 |
| `derived/` | 文本类资料抽取出的正文 | 可由原件重建；阶段二起放 AI 结果 |
| `manifest.json`（备份包内） | 备份元数据与计数 | 由备份脚本生成 |

`tmp/` 和 `backups/` 不进入备份包；API Key、密码等凭据不在知识库目录，阶段一也不使用任何凭据。

> 备份包含个人资料，请像保护原始文件一样保护备份包。不要把它上传到网盘或第三方服务，除非你明确同意该服务条款。默认备份输出在 `$DSH_HOME/knowledge-hub/backups/`，也可用 `--out` 输出到你选择的本地目录（例如手机上的 `/sdcard/Download/` 或电脑上的 `~/pkh-backups/`）。

## 生成备份

前提：`tar` 可用（Linux/macOS/Android 环境通常自带），Node 24；不需要停止 Harness，脚本使用 SQLite 快照保证数据库一致。为避免“正文已更新而索引尚未落盘”的边界情况，建议在无导入/解析任务运行时备份。

```bash
cd /path/to/personal-knowledge-hub
mkdir -p "$HOME/pkh-backups"
node scripts/backup.mjs --out "$HOME/pkh-backups/personal-knowledge-hub-$(date +%Y%m%d-%H%M%S).tar.gz"
```

不带参数时默认写到 `$DSH_HOME/knowledge-hub/backups/`，文件名带时间戳。命令成功时输出 JSON，包含备份路径、大小、SHA-256 与 manifest 统计。压缩包旁会生成 `<name>.tar.gz.sha256`。

手动校验：

```bash
cd "$HOME/pkh-backups"
sha256sum -c personal-knowledge-hub-XXXX.tar.gz.sha256
tar -tzf personal-knowledge-hub-XXXX.tar.gz | head
```

备份包内应包含 `db/knowledge.sqlite`、`objects/`、`derived/`、`manifest.json`。

## 恢复（手工，阶段一）

恢复会替换数据根，且属于不可逆操作；请先做一次当前数据的备份，并确认要恢复的备份包校验通过。建议由熟悉 DSH 目录的人操作；不确定时先停下来问 Agent。

1. **停止 Harness**（关闭当前 `dsh web`/桌面端，确保插件没有写入）。
2. 将当前数据根改名保留，不要直接删除：

   ```bash
   mv "$DSH_HOME/knowledge-hub" "$DSH_HOME/knowledge-hub.before-restore-$(date +%Y%m%d-%H%M%S)"
   ```

3. 解包到临时目录并检查：

   ```bash
   tmp=$(mktemp -d)
   tar -xzf "$HOME/pkh-backups/personal-knowledge-hub-XXXX.tar.gz" -C "$tmp"
   cat "$tmp/manifest.json"
   ```

4. 恢复目录结构（数据库使用快照文件）：

   ```bash
   mkdir -p "$DSH_HOME/knowledge-hub"
   cp -a "$tmp/db" "$tmp/objects" "$tmp/derived" "$DSH_HOME/knowledge-hub/"
   chmod 700 "$DSH_HOME/knowledge-hub"
   find "$DSH_HOME/knowledge-hub" -type d -exec chmod 700 {} +
   find "$DSH_HOME/knowledge-hub" -type f -exec chmod 600 {} +
   ```

5. 重新启动 Harness，打开“知识中心”，核对资料总数、最近导入与全文搜索。`derived` 缺失时可按阶段一记录重建索引；阶段一先手工检查。
6. 若失败：停止 Harness，删除新数据根（确认路径无误），把第 2 步改名的旧目录改回 `knowledge-hub`，再启动。

### 恢复的已知边界

- 阶段一没有“恢复 UI”，也没有自动回滚；以上步骤需要手工执行。
- 备份时正在上传/解析的文件可能有时间差：`objects/` 不可变，数据库快照与索引可能落后于未完成的正文解析；重启后会按 `contentStatus` 继续/等待处理。建议备份时暂停导入。
- 阶段二的 PDF/Office 解析、AI 结果都在后续数据/派生层；升级后恢复时请同时核对阶段二新增的数据目录与 `manifest.json` 版本。
- 若恢复的是来自不同 DSH/插件版本的备份，先看 `manifest.json` 的 `schema.userVersion` 与插件版本；不兼容时不要强行覆盖当前数据，先保留两份数据并询问 Agent。

## 自动化说明

- 阶段四计划提供：设置页“立即备份/恢复”、可选择备份位置、保留最近 N 份、恢复前自动安全快照、数据库 schema 校验、恢复演练测试。
- 阶段一脚本只做“逻辑备份”，不做增量备份、异地同步、加密或云上传；默认完全本地。
