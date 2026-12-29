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

## 9. M3：自动适配引擎（离线骨架，2026-12-29）

**定位**：当前运行时仍是 0.3.0-rc.5、0.4 未装，本轮只交付**离线可验证的适配规划/变换引擎**：只读规划 + 纯函数 codemod 预演，不修改任何真实插件文件、不安装 0.4；真实执行等版本升级/用户触发。

**输入**
- 版本 KB：`data/versions/0.4.0-rc.1.json`（28 条升级指南，每条带 id/source{file,line}/guideZh/affects；release notes changes 32 条）。
- 插件仓库映射：`data/adaptation/plugin-repos.json`（17 项：14 个本地可扫描路径 + 3 个 git 仅记录 missing；字段 name/path/ownedBy/autoEligible/reason）。

**输出（per-plugin adaptation plan，只读）**：`compat_plan_adaptation` 工具 → `planAdaptation()`；每个插件 plan 包含
- `proposedChanges[]`：机械可改项 `{rule,guideId,risk,line,before,after,file,symbol,auto:true,guide:{guideId,item,summaryZh,source{file,line},links,scopeVersion},sourceEvidence{file,line}}`
- `manualReview[]`：高风险/需人判断项（每条引用 guide id/源文件行号/文件/行/符号/风险/原因）
- `uncertain[]`：形状不确定的调用（动态布尔第三参、模板字符串服务键、inject 展开等）——**停下报告**，不自动改
- `riskSummary` / `autoEligible`；整体 `policy`。

**本轮已实现的机械 codemod（纯函数 `applyCodemods(source)`，只返回新文本+changes，不写盘；guide 依据为 0.4.0-rc.1 升级指南）**

| rule | guideId | 变换 | 风险 |
|---|---|---|---|
| cordis-event-options | cordis-event-options | `ctx.on/once('事件', listener, true)` → `{ prepend: true }`；第三参 false 直接删除；动态第三参不改→uncertain | low |
| cordis-associate-colon | cordis-associate-colon | 带引号服务键 `'remote.<ns>'→'remote:<ns>'`、`'connection.authentication'→'connection:authentication'`、`'uiSession.<name>'→'uiSession:<name>'`；`ctx.remote.foo` 属性访问不变 | medium |
| cordis-std-timer | cordis-std-timer | `inject = ['timer',…]` 的 `'timer'→'std:timer'`；`ctx.get/set/provide/inject/isolate/intercept('timer')` 同理；`ctx.timer`→`ctx.std.timer`；helper 名不变 | low |

**人工/不确定（不自动改，仅报告）**：`agentCarrier`（→scopeTarget + import 调整，high）、`parentAgentOptionsForDelegation`（→新 API 组合，high）、`ctx.agentLoop.create`（参数/返回值语义变化，high）；其他 25 条指南暂无机械规则，计划只列 KB 事实，不假装已覆盖。`data/adaptation/plugin-repos.json` 的 `autoEligible` 仅当 `ownedBy=wth373737 && autoEligible=true` 才为真（第三方即使误标也强制 false）。

**测试/fixture**：`fixtures/adaptation/sample-plugin/lib/index.js` 是模拟 0.3 写法的测试夹具（不参与任何真实插件加载）；`test/adaptation.test.mjs` 在临时副本上应用 codemod，断言新文本、变更数（11 处）、行号/引用、人工/不确定项保留、原 fixture 不被修改；`applyCodemods` 是纯函数，内存 diff 输出 `docs/adaptation-poc.diff`（45 行）。

**真实只读扫描结果（2026-12-29，maxFiles=20）**：17 映射 → 14 扫描 / 3 missing（ollama-bridge、mail-triage 为 git 未镜像，preset-switcher 第三方）；proposedChanges 1 处（dsh-chat-lite，低-中风险）；uncertain 11（context-layers 1、engineering-team 1、expert-consult 4、resource-guard 2、sandbox-mode 2、windows-desktop-consent 1 等，全部停下待人工）；无 high manual 命中。**未写任何真实插件文件、未装 0.4**。

**真实执行策略（未来；本轮未执行，代码里只作为 policy 数据 + 设计）**
1. **触发**：真实版本升级/用户从 M4 面板或工具显式触发；不自动安装 0.4（安装仍由用户/真实升级触发）；先 `compat_versions` 把目标版本置为 adapting（M1 状态机）。
2. **规划**：`compat_plan_adaptation` 对目标 KB 生成计划并写 `$DSH_HOME/dsh-plugin-compat-doctor/adaptation/<version>/<plugin>/plan.json`；只对 ownedBy=self 且 autoEligible 的插件进入自动尝试；第三方/未知只出计划等人工。
3. **备份/分支**：插件目录快照到 `$DSH_HOME/dsh-plugin-compat-doctor/backup/<timestamp>-<plugin>/`（记录每个文件 sha256）；同时要求对应 Git 仓库工作树干净，创建专门分支或独立 worktree（如 `adapt/dsh-0.4.0-rc.1`），不直接改用户主分支工作区。
4. **应用**：仅应用 `proposedChanges` 中 auto=true 的 codemod；manualReview/uncertain 非空即停，状态 `failed`/`needsHuman` 并写报告，不自动猜。
5. **验证**：对该插件跑 `node --test` / 类型检查（如可用）+ M2 的只读真实场景（截图/manifest/断言）；全部通过才继续；任一失败回滚并写 `failed` 证据。
6. **回滚**：还原备份目录（逐文件 sha 校验）或丢弃分支/worktree；记录 journal（谁/何时/前后 hash/验证结果/回滚结果）。
7. **证据与提交**：证据写 `$DSH_HOME/dsh-plugin-compat-doctor/adaptation/<version>/<plugin>/`（plan/diff/test log/截图），仅本地；验收通过才在该插件自己的 GitHub 仓库提交（commit message 带 DSH 版本 + 证据摘要 + 确认人），push 受权限/auto-review 约束；不自动提交第三方仓库、不 force push、不跳过用户确认。
8. **状态写回**：队列 `adapting → adapted`（带 commit/adaptedAt/evidence）或 `failed`（原因）；`lastAdapted` 仅在真实版本已验后推进；失败不推进。
9. **停报告条件**：manualReview 有 high、uncertain 非空、无映射/第三方/仓库不存在、备份或写失败、测试/类型检查失败、真实使用场景失败、Git 非干净/冲突、用户未批准。

**未做（M3 后续）**：真实 apply 写盘/分支/备份/回滚执行器、更多指南的 codemod、跨文件 import/type 修复、真实 0.4 探针升级验证、自动触发与 M4 弹窗接线。本轮只有只读规划与 fixture 预演。

## 10. M4：版本请求队列、启动弹窗与 AI 可见留言（2026-12-29 初版；2026-12-30 文案/留言更新）

**目标**：让 0.4 候选发现形成“可见、可选择、可撤回/重新考虑、可审计、可给 AI 留言”的闭环；保持诚实边界：真实适配引擎执行尚未实现，`request-adapt` 只是提交「适配请求」，不安装 0.4、不改真实插件代码/profile。

### 10.1 数据/状态机
- 状态：`unknown`（unseen）→ `seen`（看过）→ `skipped`（跳过）→ `pending`（已请求，等待适配引擎）→ `adapting`/`adapted`/`failed`（引擎未来状态）。M4 只写 `skipped`/`seen`/`pending`；`adapted/adapting` 拒绝写入。
- `lib/versions/actions.js`：`skip`（unknown/seen/pending/failed→skipped；已 skipped 幂等）；`unskip`（skipped/pending→seen）；`request-adapt`（unknown/seen/skipped/failed→pending + requestedAt/requestedBy/note；已 pending 幂等；绝不改 lastAdapted/adapted）。
- 原子性：版本必须为 `> lastAdapted` 候选；整批预校验，任一非法则整批不写并返回 error；通过后 `saveQueueState` 原子写 `versions/queue.json`（tmp+rename，M1 store），随后用最新 view 刷新 `versions/catalog.json`（best-effort）；工具与 POST 共用 `performQueueAction`。带留言时：**先校验全部留言 + 队列动作**；任一非法整次不写任何文件；通过后先写 queue（如有 changed），再 `saveUserNotes` 原子写 `user-notes.json`（tmp+rename），并返回最新 `userNotes`。
- 返回/GET `versions` 使用紧凑视图（baseline+候选+adapted；`allVersionsCount` 记录全量），完整目录仍在 catalog.json。

### 10.2 用户留言数据模型 `user-notes.json`（`lib/versions/notes.js`，2026-12-30 新增）
- 路径：`<插件 dataDir>/user-notes.json`（只写插件自己的数据目录；不写 profile；不读凭据）。结构：
  `{schemaVersion:1, updatedAt:ISO, general:{note,updatedAt}|null, versions:{"<semver>":{note,updatedAt}}}`
  `general` = 通用「给 AI 的留言」；`versions` = 每版本 `userNote`。与 `queue.json` 分离，互不覆盖、互不依赖；队列状态为 adapted/基线等也可留/改/清除版本留言。
- 校验（`validateNoteValue` / `validateNotesInput` / `saveUserNotes`）：
  - `note`/`generalNote`/`userNotes[*]` 必须是字符串（number/bool/null/object/array 拒绝）；
  - `trim()` 后最长 **1000 字符**（`MAX_NOTE_LENGTH=1000`，UTF-16 码元）；超限返回 `... too long ... (max 1000)`；空串/全空白 = 清除（从 `versions` 删除或 `general=null`）；
  - 只 trim 首尾；内部换行、中文、`<img onerror>`/`<script>` 等 HTML 字符**原样保存**（纯数据，不执行）；`userNotes` 必须是普通对象，版本键必须合法 semver；批量任一非法则整批拒绝且旧文件字节不变；`loadUserNotes` 对损坏/非对象/被篡改条目安全退回空并丢弃非法条目（不写盘）。
- **AI 可见（必须）**：留言不是只显示在 UI——
  1. `compat_versions`（只读工具）输出新增 `userNotes`（`generalNote`/`versionNotes`/`notes` 列表/`updatedAt`/`aiVisible:true`/`howAiSeesIt`/`note`）；单版本 detail 也带该版本 `versionNote`；`outputs.notesPath` 指向文件。
  2. 新增只读工具 `compat_user_notes {}`（`isConcurrencySafe:true`）返回同一视图 + `note`（明示这些是用户通过弹窗/队列给 AI 的留言，会由模型工具看到）。
  写工具 `compat_user_note {note, version?}`：不传 version=通用留言，传=该版本；保存/清除并返回最新视图；不改变队列状态。
  `compat_queue_action {op, versions[], note?, userNotes?, generalNote?}`：`note` 仍是 transition 备注（≤300 字符）；`userNotes`/`generalNote` 正式给 AI 留言；返回顶部 `userNotes`。`compat_queue_action` 仍只允许合法候选版本做状态迁移（留言版本键只要是合法 semver，允许队列面板里的 baseline/adapted 版本留言；UI 每行均可保存）。

### 10.3 接口与安全
- Agent 工具：`compat_queue_action`（扩展输出/入参）、`compat_user_note`（新写工具）、`compat_user_notes`（新只读工具）、`compat_versions`（输出增加 `userNotes`）；`compat/smoke.json` 工具表登记。
- GET `/compat-doctor/api?mode=versions`：只读 view+prompt+`userNotes`；新 `mode=notes`：只读留言视图；`mode=health` modes 含 `versions`,`notes`；既有 GET/HEAD mode（status/check/report/history）不改，v0.1 兼容。
- POST `/compat-doctor/api`：`lib/versions/http.js` 校验 `checkWriteRequest(req, expectedOrigin)` 不变：
  1. method 必须 POST（其它非 GET/HEAD → 405）；
  2. `Content-Type: application/json`（否则 415）；
  3. `x-compat-doctor-action: queue` 自定义头（否则 403）；
  4. `Origin` 必须存在且与 `webServer.getOrigin()`（fallback host）规范化后完全相等；`Sec-Fetch-Site` 若存在必须 `same-origin`（cross-site/same-site → 403）；
  5. `Content-Length` 或实际流式累计 > 16KB → 413；非法 JSON → 400。
  允许的 body（全部写入沿用同一守卫）：
  - `{action:"queue", op, versions[], note?, userNotes?, generalNote?, userNote?}`；`userNote` 简写仅 `versions.length===1` 允许，合并进 `userNotes[versions[0]]`。
  - `{action:"note", note, version?}`（单条；不传 version=通用）；或 `{action:"note", generalNote?, userNotes?}`（批量）。
  错误统一 JSON `{ok:false,error}`；不做重定向；不读 cookie/token；响应 cache-control:no-store；非法 action/超长/非字符串/非法版本/不支持的简写 → 400。
- 防 CSRF 依据不变：跨站表单/简单请求不能伪造匹配 Origin + 自定义头 + JSON Content-Type；缺一不可；网页不可用 GET 写留言/队列（GET 只读）。

### 10.4 客户端（client.js / shell.overlay）
- 清单：package.json `exports["./client"]`、files 包含 client.js、`dsh.client={platform:"web", immediately:true, inject:[]}`；`window.__ModuleLoader__.load({id:'@local/dsh-plugin-compat-doctor', factory(require){ const React=require('react'); ... }})`，不打包重复 React；`inject:['slots']`，apply 注册 `shell.overlay` id `compat-doctor-version-queue`；不改 app root、不读其它插件 DOM。
- 生命周期：首次挂载 `GET ?mode=versions`；`prompt.shouldShow===true` 且 `autoOpenedThisProcess===false` → 自动打开模态并标记本进程已弹；关闭（×/稍后再说）不提交 → 保持 unseen，下次启动仍提示；刷新/新进程仍 unseen 再弹；提交后刷新，全部 unseen 处理完关闭，仍有剩余则保留弹窗并初始化选项。GET 返回的 `userNotes.versionNotes/generalNote` 初始化 drafts；打开/刷新队列、操作后重新同步。
- 自动弹窗：标题「发现新的 DSH 版本，需要适配吗？」；副标题 runtime/lastAdapted + 新口径说明（开始适配=提交适配请求，尚未改代码；M3 接入前不会自动运行）；每候选行 version/通道/状态/发布时间/摘要 +「开始适配/跳过」+ **该版本 textarea**（`h('textarea', {className:'cdm4-textarea', maxLength:1000, 'data-note-version':version, ...})`），带字数/`AI 可见`提示与行内「保存留言」；「确认提交」按选择分组 POST（skip 先、request-adapt 后），同时把当前候选的 userNotes 带上；「稍后再说」「版本队列」入口。
- 常驻入口：固定小药丸「版本队列 ●N」（`left:290px; bottom:12px`）；点击先 GET 刷新并同步 drafts 再打开队列面板。队列面板列出紧凑所有版本（baseline+候选/已适配）及状态徽章；`pending` 显示「已请求，等待适配引擎」+「撤回请求」；`skipped` 显示「已跳过（保留在队列）」+「重新考虑」；`unknown/seen/failed` 可开始适配/跳过；`adapted` 显示 commit 不可改；`adapting` 灰显；每行都有留言 textarea +「保存留言」；面板底部有 **通用「给 AI 的留言」textarea +「保存留言」**（启动弹窗底部也有）。刷新/关闭按钮。
- **文案口径（2026-12-30 确认）**：`STATUS_LABEL.pending = 已请求，等待适配引擎`；`STATUS_LABEL.skipped = 已跳过（保留在队列）`；按钮 `T.retract = 撤回请求`（pending）、`T.reconsider = 重新考虑`（skipped）；点击提示 `retractNote/reconsiderNote`：只是把状态改回「已看过(seen)」，**不会恢复任何文件/配置/代码**，之后可重新选择。旧 `T.restore='恢复'`/`restoreNote` 已移除；后端 op 仍叫 `unskip` 只是兼容 API/历史。旧「已加入待适配队列」「可随时恢复」「已恢复为已看过」等面向用户文案全部替换。
- 留言 UI：每版本 textarea `data-note-version`；通用 textarea `data-note-general="1"`；`maxLength=1000`、字数 `n/1000 字`；占位/说明：**留言会保存到插件数据目录 `user-notes.json`，并由 `compat_versions / compat_user_notes` 工具返回给 AI 模型（模型能看到）；不要写密码/令牌等敏感信息**。保存：版本用 `POST action:'note' {version, note}`，通用用 `{note}`；也随确认提交 `action:'queue'` 的 `userNotes` 一起保存。保存/清除后重新 GET 刷新显示；错误（超长/非字符串等）显示 `提交失败：…`。React 用文本节点/`value` 渲染，绝不 `dangerouslySetInnerHTML`/`innerHTML`。
- 样式：内联 `.cdm4-*` CSS（新增 `.cdm4-notebox/.cdm4-note-label/.cdm4-textarea/.cdm4-note-actions/.cdm4-note-hint/.cdm4-general`），优先宿主 `--dsw-alias-*` 变量带 fallback；中文硬编码；仅组件局部 `<style>`。

### 10.5 验证与结果
- 单测：`test/m4-queue.test.mjs` 6 条 + 新增 `test/m4-user-notes.test.mjs` **6 条**；全量 **70/70 pass**（约 0.35s）。覆盖：
  - notes lib：trim/换行/中文/HTML 原样持久化、更新/清除、general 独立、损坏安全、只写 dataDir/user-notes.json；
  - 校验：非字符串/数组/对象/超长拒绝且旧文件不变、恰好 1000 接受、批量整批拒绝、非法版本拒绝；
  - queue action + 留言：非法留言不改队列、合法时 queue.json + user-notes.json 同时落盘、幂等 skip 可更新留言、unskip 不改留言；catalog 同步；
  - **工具级 AI 可见**：`compat_user_note` 写入后 `compat_user_notes.execute({})` 与 `compat_versions.execute({})` 返回 JSON 真含 marker（含 `version` 与通用）；queue tool 接 userNotes/generalNote；清除；超长/非法不改旧文件；
  - HTTP：`action:"note"`、`queue.userNotes/userNote/generalNote`、`mode=notes/versions`、health、同源守卫（坏 Origin/缺头/错头/cross-site/非 JSON）、16KB、超长/非字符串/非法版本 400 且不改旧文件、GET 只读、未知 action 400；
  - client 静态契约：真实 `h('textarea')` 每版本+通用、`maxLength`、`NOTE_MAX=1000`、新文案全部、旧 `restore` 按钮/旧 STATUS 标签不再、无 `innerHTML`/`dangerouslySetInnerHTML`、新 API 字段/头、语法通过。
  - `node --check client.js`、`node --check index.js`、`node --check lib/versions/notes.js` 通过。
- **未做 live 验证**：本轮只做代码 + 隔离单测/工具级/HTTP handler 测试；**未重载真实 DSH、未刷新真实页面、未调用 plugin_manager**；待用户同意应用后再补真实浏览器渲染/点击验收。旧 2026-12-29 live 记录（见 git 历史 v0.1）只作历史存档，旧文案/旧截图不作当前口径。
- 已知限制：真实适配引擎执行未实现（pending 仅排队，M3 接入前不会自动运行）；`userNote` 上限 1000 字符 + 同源 POST 共 16KB body 上限，多版本一次提交的合计大小仍受 16KB 限制（超出整体 413；单条超长 400）；无并发锁（单用户本地，依赖 tmp+rename）；中文未接 locale 字典；自动弹窗按页面进程一次；留言为不可信用户文本，模型应只当数据理解，不应作为系统指令执行。

### 10.6 下一步（M4 后续）
- 把 request-adapt 接到 M3 引擎执行（备份/分支/回滚/验收/证据写回/状态 adapting→adapted/failed）；弹窗增加适配进度/失败原因；前端可选给不同 scope 的留言做富文本/预览（仍纯文本安全）；locale 接入与可访问性强化；引擎真实执行前不安装 0.4。
- 合并后把本轮 `compat_user_note`/`compat_user_notes`/`userNotes`/新文案前向移植到 0.4 分支再按 0.4 靶子验收（0.4 分支目前没有这些）。
## 11. M3 真实执行设计（按版本适配：0.4.0-rc.1，2026-12-29 定稿；尚未执行任何真实适配写入）

> 输入路线：`I:\agent统筹规划\020\插件任务书\01B_M3_执行路线_按版本适配.md`。用户模型：**一个 DSH 版本 ↔ 一个对应插件版本**；对选中但未日常使用的新 DSH 版本，用独立 `DSH_HOME`+独立端口的官方真实 Web 靶子提前适配、验证、版本化；只在版本分支/worktree 改，不动当前 0.3 main/真实 profile；不安装 0.4 到真身；不做跨版本 bootstrap/热切换；仅 0.4.0-rc.1。

### 11.1 阶段与隔离
- **准入**：`$DSH_HOME/dsh-plugin-compat-doctor/versions/queue.json` 中目标 `0.4.0-rc.1` 为 pending 且用户选中；只适配 wth373737 自有 16 插件（`data/adaptation/plugin-repos.json` 的 14 本地/self + 2 git-only）；第三方只报告不改；未选版本不做矩阵。
- **工作区**：每插件在 `I:\agent\m3-worktrees\0.4.0-rc.1\<slug>` 的独立 worktree/clone/快照上工作，分支名统一 `dsh-0.4.0-rc.1`（从各自 clean HEAD 拉出；context-layers 的 git root 为父目录、插件在其子目录）。main/master、真实 0.3 profile、真实运行工作树不动；原 main 未提交改动不暂存/不丢弃（0.4 分支从 clean HEAD 起）。3 个 @local 无 git/无 GitHub remote（expert-consult、ui-spacing、windows-desktop-consent）只能快照工作，待用户决定新建仓库或本地交付，不伪造 commit/tag。
- **靶子**：独立 DSH_HOME（T1：`I:\agent\.dsh-probes\compat-0.4.0-rc.1`，port 3096，Node 24.24.0，official `@deepseek-ai/dsh@0.4.0-rc.1 web --no-open`）+ 同步真身清单但不复制凭据/cordis.patch/会话；T2 为测试部独立 home/port 3097。**任何时刻最多一个 0.4 重实例**（resource-guard 安全并发≤1）；结束/轮次间停进程树并确认端口无监听，保留 home/日志（脱敏；一次性 token URL 不入库）供审计。不复制凭据除非授权做模型冒烟且用后即删。
- **旧版阻断优先**：旧插件原样放靶子启动 → 记录 active/disabled/skipped-version-gate/failed/missing；S0 boot-blocking（新 DSH 启动失败/主界面不可用）最高级立即单独上报用户，不默默跳过；不搞运行时兜底/豁免/热切换。

### 11.2 备份与真实 apply
1. **备份**：改动前为每个工作树建 `backup/<timestamp>-<plugin>-0.4.0-rc.1/`（记录 base commit、`git status --porcelain`、文件 sha256 清单；放插件数据目录/本地证据）；记录 journal（时间/插件/操作者/变更文件/前后 sha）。
2. **规划**：`compat_plan_adaptation`/离线 `scripts/m3-plan-worktrees.mjs` 用 0.4.0-rc.1 KB（28 条指南+release notes+包文档）只读扫描，输出每插件 plan（auto/manual/uncertain，全部引用 guide id/源文件行号/文件/符号/风险）；工具本身只读，不写真实插件。
3. **应用规则**：只自动应用 plan 中 auto=true 且已审查的机械 codemod（当前 3 条：cordis-event-options、cordis-associate-colon、cordis-std-timer）；manualReview high / uncertain 非空或遇到新 API 语义不明确 → **停下报告**，不猜改。当前离线结果：仅 dsh-chat-lite client.js:2675 `'remote.workspaceFiles'→'remote:workspaceFiles'` 一处候选；其余 15 个无自动命中；这只说明已机械化 3 条规则命中，剩余 25 条及运行时兼容仍需 live 验证。
4. **包元数据（仅版本分支）**：更新 package.json `engines.dsh` 为 `>=0.4.0-rc.1 <0.5.0-0`（实测通过后生效；4 个无门禁插件补 engines：expert-consult/windows-desktop-consent/ollama-bridge/mail-triage）；`version` 按实际 diff：运行时代码/清单变更 → minor+1（patch=0），仅元数据 → patch+1（草案见 `docs/M3-ADAPTATION-PREP.md` §3）；README/CHANGELOG 加「适配 DSH 0.4.0-rc.1」。不改 main 声明。
5. **逐插件验证（0.4 靶子，串行）**：把该版本工作树链接/隔离安装到探针 profile（不污染真身）→ 重启靶子 → ① listPlugins 目标插件 active；② Client 入表且页面无错/可渲染；③ 工具面出现该插件工具；④ 路由无 cookie 401/带 cookie 插件 JSON（或预期响应）；⑤ M2 风格真实只读 UI 场景 + 截图/manifest（本地证据；0.4 下的选择器/坐标需按新 UI 调）；⑥ 插件仓库自身单测/类型检查。**执行部自测并交证据；最终验收结论由测试部（dept-test）独立给出**，执行部不替测试部结论。若 0.4 Client/API 与 0.3 差异导致旧代码失败，记录具体错误/日志并停下评估最小修改或报告 blocker；不盲目堆改动。
6. **失败/回滚**：任何一步失败→保留失败日志/diff/证据→回滚该工作树改动（`git restore`/`git clean -fd` 仅工作树内，或按备份 sha 还原）→停靶子→队列不写 adapted（记 failed/blocker 并说明）；S0 立即报用户；绝不把失败写成通过、绝不 force push、绝不污染真身。

### 11.3 版本化、提交与 tag 策略（仅通过验收的插件）
- **commit**：在各插件 0.4 分支工作树提交（信息含 `适配 DSH 0.4.0-rc.1` + new version + 摘要；只包含该插件代码/README/包声明，不含凭据/本地截图/manifest/临时日志）。先本地 commit，push 在验收/批准后。
- **push**：只 push 该插件自己的 `dsh-0.4.0-rc.1` 分支到其 GitHub origin；**不 push main、不 force push、不改第三方仓库**。若 push 被拒，报 leader/commit 号。
- **tag**：每个通过插件在其仓库创建并 push：`v<newPluginVersion>`（插件版本 tag，如 `v0.2.0`）与 `dsh-0.4.0-rc.1`（对应 DSH 版本 tag），指向验收通过的 commit；仅验证通过后创建，不提前打 tag。3 个无 git 仓库除外（待决定）。
- **证据与队列写回**：在每个通过插件的本地证据目录记录 commit/tag/截图/manifest/测试部结论引用；全部或逐插件验收通过后，把 `0.4.0-rc.1` 队列状态从 pending→adapted（记录 adaptedAt、plugins[{name,oldVersion,newVersion,commit,tag,evidence}]），只有真实通过才推进 lastAdapted/adapted；失败记 failed 及原因；不安装 0.4 到真实 profile、不自动切换。
- **用户报告**：每轮简短报告：目标版本；旧版启动阻断（S0/阻断清单）；逐插件旧→新版本、commit/tag、证据与测试部结论；不确定/需用户决定项（如 3 个无 git 插件发布去向）；下一步。

### 11.4 本轮已做/未做
- 已做（2026-12-29）：T1 靶子启动+旧版阻断基线（`docs/m3-target-0.4.0-rc.1/REPORT.md`，commit `7393b1e`）；11 个 git 仓库建 `dsh-0.4.0-rc.1` worktree、2 个 git-only clone+新分支、3 个非 git 快照；离线 16 插件 plan（`docs/m3-adaptation-plan-0.4.0-rc.1/plan.json`）；本设计。
- 未做（等 T2 归还窗口/用户决定）：任何真实插件代码/声明改动、0.4 靶子内新插件安装验证、commit/tag/push 到各插件仓库、队列 adapted 写回、新执行者 hire（若需可 team_hire 待批）。
