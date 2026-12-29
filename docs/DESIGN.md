# 设计说明（v0.1 · 只读）

## 1. 目标与边界

- 回答四个问题：装了什么/声明对不对 → 是否激活/入表/工具/路由 → 哪些静默失效 → 怎么安全修/验证/回滚。
- v0.1 **只读**：无 profile 写入、无安装/升级/豁免、无自动修、无凭据读取。唯一写：自己的报告目录 `$DSH_HOME/dsh-plugin-compat-doctor/`。
- 不重造官方 `plugin_manager`：本插件是“本地混装兼容的只读体检器 + 升级伴侣”；0.4 起更新候选优先调官方 `listVersions`（适配层留到 0.4 可用后）。

## 2. 架构（数据流）

```
  [DSH Host 进程 内 live 模式]                      [离线只读模式]
  ctx.get('cordisInspect') / pluginManager /       真实 profile 文件 + snapshot.json
  tools / clientModules / webServer                   （snapshot 来自本会话只读 agent 工具观测）
        │                                                    │
        └──────────────┬─────────────────────────────────────┘
                       ▼
        lib/collect.js   collectEnvironment(env)      ← 文件系统只读采集
        lib/live.js      collectLive(ctx,{agent})     ← live 只读采集
                       ▼
        lib/checks/*  纯函数检查（fixtures 可直接驱动）
                       ▼
        lib/report.js buildReport() → JSON；renderMarkdown() → 中文 MD
                       ▼
        lib/store.js  persistReport() → $DSH_HOME/dsh-plugin-compat-doctor/
                       ▼
        index.js：工具 compat_status / compat_check / compat_report
                 路由 GET /compat-doctor/api?mode=…
        scripts/check-offline.mjs：离线只读复现
```

关键点：**检查逻辑是纯函数**（`lib/checks/*`），与运行时/文件采集解耦 → fixture 测试可精确复现历史故障，不必装进真实 profile。

## 3. 模块

| 文件 | 职责 |
|---|---|
| `lib/semver.js` | 零依赖 SemVer/range；**对齐 DSH 版本门**：`satisfies(v, range, {includePrerelease:true})`（源自 dsh-app-boot `unmetRequirements()`）。默认模式仍保留 node-semver 默认语义供测试对照。 |
| `lib/yaml-doc.js` | 复用 DSH 运行时自带纯 JS `yaml` 包（`createRequire(DSH_INSTALL_DIR/package.json)`，回退 argv[1] 包路径探测、`COMPAT_DOCTOR_YAML_PATH`）。提供带行号的 AST 读取：`readPatch` → overrides/insertions/presets（递归 group 行）；`readYamlValue` 读 workspace/lock。找不到 yaml → 相关检查 unknown/skip，不假装通过。 |
| `lib/similarity.js` | Dice 双字母组相似度、Casebook 改名表（dsh-win-bash→web-ui-win-bash、tool-office→tool-document、remote-web-ui→remote-bridge、cordis_inspect_*→cordis_inspect 等）。 |
| `lib/collect.js` | 只读采集：profile 文件、node_modules 安装包 `package.json`（已安装 bundle 声明）、`@linxin666` 子包、profile 内 `@deepseek-ai/dsh*` 副本递归扫描、运行时 `@deepseek-ai/*` 包名、官方 shipped presets 解析、自有 link 插件源码/README、`compat/smoke.json`、resource-guard `lib/estimate.js`、storages 数据域、AGENTS.md、0.4 升级指南、路由目录（builtin+smoke+字面量源码发现）。也提供 `detectInstallDir()`（探针 CLI 无 `DSH_INSTALL_DIR` 时从 argv/安装布局推断）。 |
| `lib/live.js` | live 只读数据：`cordisInspect.query('host','Runtime','getVersion')`、`Config.listConfigs` 分页 100 拉全、`Tool.listTools`（带 agent 可见域；回退 `tools.getAll()`）、`pluginManager.listPlugins()`（回退 `loader.entries()`）、`clientModules.graph()`、`agentPresets.list()`。 |
| `lib/checks/declarations.js` | A4：`evaluateDeclaration` 对齐 `unmetRequirements()` + `checkDeclarations`（engine/peer 规则、workspace peer 特例、无门禁 warn、install-provided 豁免告警、`verifiedEvidence` 留空）。 |
| `lib/checks/versions.js` | A3：核心 pin、profile 副本、overrides/子包/allowBuilds、bundle↔deps↔安装、lockfile 解析版本 vs 声明、git pin 方式、精确豁免台账。 |
| `lib/checks/patch-lint.js` | B1：`lintPatch`（id↔live patchId、同 moduleName 候选、改名表、相似度；name mismatch、duplicate、unknown name、effective 统计、行号）；`lintPresetRefs`（preset 内嵌行 id 唯一性、moduleName 可解析）。 |
| `lib/checks/preset-drift.js` | B2：官方 preset 覆盖 ↔ shipped preset 顶层 id diff（missing/extra/renamed/moduleMissing/duplicate/nameDrift）；自定义 preset 仅列出。 |
| `lib/checks/client.js` | B3：自动断言入表/重复 id/id 归属；`manualChecklist` 列出渲染类人工验收项；文案明确“bundle 入表 ≠ UI 正常”。 |
| `lib/checks/tools.js` | B4：关键工具、旧名、重名、前缀分组；resource-guard heavy 集合源码解析 + 盲区提示；AGENTS.md 点名工具提取/检查。 |
| `lib/checks/routes.js` | B5：`probeRoutes`（无凭据 GET、不跟随重定向、对照未知路径 404）、`checkRoutes`（按运行时版本期望 401/非401；withCookie 标 not-run）、`checkAuthDocClaims`（“无需鉴权”类文档口径）。 |
| `lib/checks/readiness.js` | B6 `checkStorage`（只列数据域 + unknown）、B7 `checkReadiness`（17 类 0.4 变更面文本扫描 + 证据位置 + 严重度）。 |
| `lib/registry.js` | A5：只读 npm metadata（无第三方依赖，Node 全局 fetch，4 并发，4s 超时）：installed/latest/updateAvailable/latestAcceptsRuntime/最高接受候选。 |
| `lib/report.js` | `buildReport` 装配、`renderMarkdown` 中文报告。 |
| `lib/run.js` | 编排：env → collect → live/snapshot → routes probe → 可选 registry → buildReport。 |
| `lib/store.js` | `persistReport`（reports/ 时间戳、latest、history 30 条）；读 latest/history。写入前先把 `outputs` 挂到报告上，落盘 JSON 自带存放位置。 |
| `index.js` | Host 入口：`inject=['tools','webServer']`（webServer 必须在 inject，否则 apply 时取不到 → 路由注册不上，实测踩过）；3 工具 + 1 路由；exclusive 串行化并发检查。 |
| `scripts/check-offline.mjs` | 离线只读 CLI（snapshot/文件、--online、--no-persist、--print-md）。 |
| `scripts/extract-snapshot-from-session.mjs` | 从本会话日志 zstd 解压，抽取 plugin_manager list_plugins / cordis_inspect Runtime+Config+Tool 的只读结果 → snapshot.json（仅本人会话，不读凭据）。 |
| `scripts/probe-verify.mjs` | 隔离探针验证：token→cookie（不打印/不落证据）、RPC rows、无 cookie 401/未知 404、带 cookie health/check/report；写 evidence。 |
| `scripts/run-tests.mjs` | 定位 yaml 后跑 `node --test test/*.test.mjs`。 |

## 4. 状态语义与“不撒谎”原则

- `pass`：自动断言通过；`warn`：风险/线索/信息性差异，非阻断；`fail`：违反不变量（阻断）；`skip`：无输入或未执行（不可当通过）；`unknown`：有输入但无法判定（不可当通过）。
- `summary.status`：有 fail → fail；否则有 warn → warn；否则有 unknown → unknown；否则 pass（skip 中性）。
- 明确区分：**声明被接受 ≠ 行为验证通过**（`verifiedEvidence` 留空并注明）；**bundle 入表 ≠ UI 正常**；**路由 401（无凭据）≠ 带 cookie 可用**（单独标 not-run）；**静态 readiness 命中 ≠ 确定破坏**；**豁免 ≠ 已兼容**。
- 快照模式（`source: real-profile-snapshot`）与 live 模式（`source: live`）在报告里写明；缺项标 unknown/skip。

## 5. 重要对齐细节（踩坑记录）

1. **版本门 prerelease 规则**：0.3.0-rc.5 运行时 `dsh-app-boot` 用 `semver.satisfies(runtime, range, {includePrerelease:true})`。所以 `>=0.1.0-rc.2 <0.4.0-0`、`>=0.2.2-rc.5` 接受 `0.3.0-rc.5`；`^0.3.0` 不接受 rc；`^0.2.0-rc.1` 被拒。最初按 node-semver 默认语义误报 2 个“拒绝”，读运行时源码后修正。**最终 0 rejects**。
2. **无门禁告警范围**：官方 install-provided 的 `@deepseek-ai/dsh-base` 等无 engines 属正常，不计入 warn；非官方 7 个（4 个在既有记录 + 3 个实测新发现）才告警。
3. **webServer 依赖注入**：`inject` 不含 `webServer` 时 apply 阶段 `ctx.get('webServer')` 为 undefined → 路由 404；加入 inject 后 401/200 正常。探针实测发现并修正。
4. **探针环境隔离**：探针进程若继承真实会话的 `DSH_PROFILE_DIR/DSH_WEB_URL/...`，插件会读到真实 profile 并把路由探测打到真身端口。`run-probe.cmd` 启动前清空全部 DSH_* 再设探针自己的值；探针 `detectInstallDir()` 从 argv[1] 推出运行时安装目录，补齐 runtime 包与 shipped preset。
5. **不要扫描自己**：readiness 扫描排除 `@local/dsh-plugin-compat-doctor` 自身，避免正则字面量自我命中噪声。
6. **不依赖 0.4 API**：全部只用 0.3.0-rc.5 已验证的服务面；`ctx.get(...)` 可选探测；0.4-only（官方 `listVersions` 等）不做假设，标为后续适配。

## 6. 回滚台账设计（D4，v0.2 实现；v0.1 只设计不写）

目标：任何对 profile/声明的修改都可审计、可回滚；本插件在 v0.2 只允许：
- `link:`/`file:` 插件的 `engines.dsh`（实测通过后才放宽）；
- 用户确认后的 `cordis.patch.yml` 行 id 改名（保留 config）。

**流水**：`preview → user confirm → backup → atomic apply → verify → journal → rollback`

1. **preview**：只读计算计划（文件、before 文本/哈希、after 文本/哈希、diff、预计 needsRestart、验证步骤）。不落盘修改。
2. **user confirm**：必须显式确认（agent 工具 card / 确认参数）；无确认不写。
3. **backup**：`$DSH_HOME/dsh-plugin-compat-doctor/journal/<opId>/backup/` 保存原文件副本（带时间戳 opId，如 `2026-12-29T06-30-00Z-<seq>`）；记录 mode/大小/sha256。**永不覆盖已有备份**。
4. **atomic apply**：仅白名单文件与最小文本差异（engines 范围字段 / 指定行 id）；写临时文件 + rename；记录 before/after sha256。
5. **verify**：立即只读复检：`compat_check` 全量 + 相关单测（声明 now accepted / patch id now matched / 工具面 `pwsh` 回来）；标 `needsRestart`（请求头 resume、preset 加载等）。
6. **journal（回滚台账）**：`journal/<opId>/entry.json`：
   ```jsonc
   {
     "opId":"...", "kind":"engines.dsh|patch-id-rename",
     "operator":"agent:<name>|user", "at":"ISO8601",
     "confirmedBy":"user:...", "reason":"...",
     "targets":[{"path":"...", "beforeSha256":"...", "afterSha256":"...", "backup":"journal/<id>/backup/..."}],
     "diff":"unified diff 摘要", "verify":{"status":"pass|warn|fail","report":"journal/<id>/verify-report.json"},
     "needsRestart":true, "rolledBack":false
   }
   ```
   另维护 `journal/index.json`（只追加）。`.gitignore` 无关；与报告目录分离。
7. **rollback**：按 opId 读取 entry → 确认 before hash 与当前不同 → 从 backup 原子恢复 → 重新 verify → 记一条 `rollback` 记录（追加不删原 entry）。测试必须在 profile 副本上证明可回滚（v0.2 验收）。
8. **绝不**：改 registry 包在 `node_modules` 的副本、自动 `allow-version`、未 verify 放宽声明、自动 disable 插件；每次操作只允许一个 opId 串行。

## 7. 测试策略（C3）

- 48 个 `node --test` 用例（M1 新增 12 条，见 §8.2）：semver（DSH prerelease 对齐）、declarations（engines/peer/workspace/无门禁/install-provided）、patch-lint（旧 win-bash id→候选、rename、dup、name mismatch、修复后 pass、presetRefs）、preset-drift（缺 tool-cordis + 旧 tool-office → fail；对齐 → pass；自定义仅列出）、tools（缺 pwsh 因果链、legacy cordis_inspect_query、重名、heavy guard 盲区解析、AGENTS 点名）、routes（401 通过/404/200 fail、对照 404、注入 fetch 探针、文档旧口径）、readiness（ctx.on(/timer 文本命中、clean pass、profile 命中）、storage unknown、registry fake metadata、client 入表/重复、report 全绿+历史故障组合+Markdown 渲染）。
- fixtures 在 `fixtures/`；官方 shipped preset 副本在 `fixtures/official-presets/`（来源 0.3.0-rc.5 运行时，仅测试用）。
- 真实 profile 的验证走 `snapshots/real-profile-2026-12-29.json`（只读工具观测），不进单测（避免机器相关）；由 CLI 回归验证。

## 8.1 上线后真实 Host 进程踩坑（2026-12-29，已修）

安装进真实运行的 desktop DSH 后暴露的问题（离线快照/探针/模拟均未触发）：

1. **profileDir 环境变量缺失**：真实 Host 有 `DSH_HOME`，但没有 `DSH_PROFILE_DIR/DSH_PROFILE`。`resolveEnv` 曾只认 env → profileDir null → 38 bundle/lock/patch/docs 全部空转、误报 pass/unknown。修复：`index.js` `detectProfileDirFromCtx(ctx)` 优先 `configEditor.documentPath`（官方 getter：`<profileDir>/cordis.patch.yml`），其次 `profileContext.patchPath`、`profileContext.dir`；作为 envOverrides 传入 runDoctor；webUrl 用 `webServer.getOrigin()` 补。实测恢复 profileDir=`I:\agent\.dsh\profiles\desktop`、39 bundle、24 lock、B1 17/17、B5 5 路由。
2. **checkLock 早期返回形状不一致导致整份报告崩**：`lock` 不可用时 `return makeCheck(...)`，调用方按 `{lockCheck, gitCheck, data}` 解构 → checks 数组混入 undefined → `filter(c=>c.status)` TypeError。修复：早期分支返回同形对象；`buildReport` 增加装配护栏（非法元素隔离成 `internal.checksShape` warn，不整体崩）。用 `last-error.txt` 的 stack 定位（doCheck 失败时写完整 stack 到自己的数据目录）。
3. **工具面 scope 差异（假阴性）**：on-activate 自动体检无 agent，只能 `ctx.tools.getAll()` unscoped root（248 个，缺 agent 作用域注册的 pwsh/cordis_inspect，另含少量 root 专属动态工具）；`compat_check` 工具调用带 agent，用 `Tool.listTools(agent)`（253 个）。修复：`live.js` 输出 `toolsScoped`；unscoped 缺失只标 unknown（未确认）、不触发 needsRestart；报告 `tools.scoped` / `tools.missingUnconfirmed` 如实记录。`runOnActivate` 的自动报告仅作“激活/基础 live 自我检查”，权威结果以 agent-scoped `compat_check` 为准。
4. **“没读到 ≠ pass”加固**：无 installed/workspace/manifest/profileDir 时相关 check 必须 unknown（declarations/client/checks/versions 已加）；报告 `readErrors` 与 `filesSummary.yamlFrom` 用于排障。
5. **陈旧 last-activate-error 清理**：doCheck 成功即删 last-error.txt 与 last-activate-error.txt。
6. **compat_check 的 probeRoutes:false 透传**修复。

回归测试：+4 条（共 36）。

## 8.2 M1：版本元数据与待处理队列（设计）

目标：为 M2/M3/M4 提供「版本事实库 + 持久待处理队列 + 弹窗决策逻辑」，不安装/不升级/不改 profile。

模块：
- `lib/versions/store.js`：路径、原子写（`atomicWriteJson`：临时文件→rename）、`loadBuiltinKB()`（`data/versions/index.json` + 版本 JSON）、queue 归一化/加载/保存、registry 快照与 catalog 读写。
- `lib/versions/registry.js`：`probeHostRegistry()` 只读 GET `https://registry.npmjs.org/@deepseek-ai%2fdsh`，解析 `dist-tags`/`time`/`versions`，超时/HTTP 错误抛出；结果由调用方缓存到 `versions/registry-snapshot.json`。
- `lib/versions/service.js`：纯函数 `channelOf`、`buildCatalogEntries`（KB + registry 合并、semver 排序）、`decorateWithState`、`computePrompt`、`createPromptGate`、`transitionVersion`（状态机）、`buildVersionView`、`findVersionDetail`。
- `scripts/build-version-kb.mjs`：离线生成 KB（release notes 分节/importantChanges、升级指南 28 条 + guideZh 全文 + 出处行号 + affects/templateHint、11 份包文档摘要）。输入 `020/_research`；输出 `data/versions/`，随包发布、可重跑。
- `index.js`：`compat_versions` 工具（只读列出）；激活时初始化 queue/catalog（不联网）。

队列状态机（`TRANSITIONS`）：
```
unknown → seen | pending | skipped | adapting
seen → pending | skipped | adapting
pending ↔ seen/skipped；pending → adapting
skipped → seen | pending | adapting
adapting → adapted | failed
failed → pending | skipped | adapting
adapted → （终态；不可再迁移）
```
`pending` 是 `skipped`/待处理队列别名；`skipped/pending` 都不等于丢弃：仍保留在 queue.json，`prompt.items` 在需要弹窗时一并列出供批量选择。`transitionVersion(state, version, to, extra)` 返回新 state（不改入参），`extra.lastAdapted` 只在 `to='adapted'` 且更大时推进 `lastAdapted`。

弹窗决策：`computePrompt` 的 `eligible = versions > lastAdapted && status !== adapted`；`unseen = eligible.filter(status==='unknown')`；`shouldShow = unseen.length>0`；`items = eligible`（`isNew` 标 unseen）；`skippedCount` 计 skipped/pending。`createPromptGate()` 在 `evaluate(view)` 第一次 `shouldShow=true` 时消费本次机会并返回 `{show:true}`，之后同进程返回 `{show:false, reason:'already-shown-this-process'}`；`shouldShow=false` 不消耗机会。M4 UI 只需在 DSH ready/new-session 时调 `evaluate`，按 `show` 渲染列表与按钮并调 `transitionVersion` + `saveQueueState`。

安全边界：M1 的所有持久化只在 `$DSH_HOME/dsh-plugin-compat-doctor/versions/`；`compat_versions` 只读、只有显式 `refresh:true` 才发起 npm metadata GET；不安装 0.4、不写 profile、不读凭据。

测试（`test/versions.test.mjs`，12 条）：KB 结构（28 指南/11 包文档/scope 分布/source 行号/templateHint）、channelOf、catalog 合并、view/prompt、状态机非法迁移、skipped/pending 待处理与重新选中、adapted 与 lastAdapted 推进、新版本到来一起列出、PromptGate 同进程一次、原子写与损坏 queue 归一化、registry 解析与错误、detail 不带 guideZh 全文、compactVersionList 输出紧凑。

## 8. 版本与兼容

- `engines.dsh: ">=0.3.0-rc.5 <0.4.0-0"`（当前运行时实测通过：探针 active、tools 可调用、路由 401/200）。
- 0.4 未安装：不做安装、不把 0.4 API 当现在可用；`cordisInspect`/`pluginManager`/`tools` 均经能力探测（缺 → unknown/skip）。0.4 升级后适配点：`pluginManager.listVersions` 取代 A5 npm 查询；`cordisInspect` 仍作为 live 数据源；官方 shipped preset 路径可能变化（`collectRuntimePresets` 已做兜底搜索）。
