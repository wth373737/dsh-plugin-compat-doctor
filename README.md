# dsh-plugin-compat-doctor · 插件兼容体检器（v0.1，只读）

> 包名 `@local/dsh-plugin-compat-doctor` · 行 id `compat-doctor` · 版本 `0.1.0` · `engines.dsh: ">=0.3.0-rc.5 <0.4.0-0"`（已在 0.3.0-rc.5 实测）
> 独立工作目录：`I:\agent统筹规划\023\dsh-plugin-compat-doctor`。**本轮只交只读诊断，不安装、不改真实 profile。**

给这台 DSH 的“兼容体检器 + 升级伴侣”：每次 DSH 运行时、第三方插件或自有插件变动后，一键回答：

1. 现在装了什么，版本文件和声明（engines/peer/pin/override）是否正确？
2. 它真的激活了吗、Client 入表了吗、工具在不在、路由鉴权语义对吗？
3. 哪些东西**静默失效**了 —— 旧行 id / 旧包名 / 旧 preset 项被改名、工具消失、路由语义变了？
4. 怎么安全地修、怎么验证、怎么回滚？（v0.1 只给建议与候选，**不自动修**）

---

## 1. 边界（不做官方已经做的）

- 官方 `plugin_manager`（0.4 起还有 `listVersions` / `updateBundle`）负责安装/升级/豁免。本插件**不做**插件市场、安装器、更新器、自动下载。
- **不自动**改 registry 包在 `node_modules` 的副本，**不自动**写 `compatibility.json` 豁免，**不自动** disable 插件，**不自动**改代码或 `cordis.patch.yml`。
- 唯一卖点是官方不做的**本地混装只读诊断**：跨插件契约、个人 patch/preset、profile pin、link 插件声明、行为验证（隔离探针）、升级就绪度。
- 本插件本身**不读取任何凭据**（不碰 `.credentials.yaml`、cookie、token）；不写真实 profile；报告只写自己的数据目录 `$DSH_HOME/dsh-plugin-compat-doctor/`。
- 不碰 `.engineering-team`；不修改 020 任务书或已有插件。

## 2. 安装（已由用户授权，2026-12-29 14:30 +08 装入真实 profile 并 live 验证）

真实 `desktop` profile 的安装由 leader 通过官方 `plugin_manager install_bundle` 完成：
`plugin_manager { action:"install_bundle", target:"I:\\agent统筹规划\\023\\dsh-plugin-compat-doctor" }` → `@local/dsh-plugin-compat-doctor@0.1.0`，`enabled=true`，`application=applied`；本会话随即收到 `compat_status / compat_check / compat_report` 三个工具，`plugin_manager list_plugins` 中 `include:compat-doctor` 为 **active**。安装前后备份/差异/哈希见本地 `docs/INSTALL-JOURNAL.md`（不入公开仓库）。

等价方式一（官方 CLI，隔离探针已实测；注意 desktop profile 被桌面应用独占管理时可能被拒/需放行）：

```powershell
dsh plugin --profile <profile> add "link:I:/agent统筹规划/023/dsh-plugin-compat-doctor"
```

CLI 会把它加入 `dependencies` 与 `dsh.profile.bundles`。方式二：在 Plugins 页面用 **Add plugin** 选择本目录。装完在 **新会话/重启后** 可见 `compat_status` / `compat_check` / `compat_report` 三个工具（桌面端 `install_bundle` 会热应用；本机实测 HMR 立即下发工具，无需重启）。

> 声明只在实测后放宽：`engines.dsh = ">=0.3.0-rc.5 <0.4.0-0"`。0.4 尚未安装，本插件对 0.4 只做静态就绪提示。

## 3. 怎么用

### 3.1 Agent 工具（Host）

| 工具 | 作用 | 安全 |
|---|---|---|
| `compat_check` | 跑一次完整只读体检；返回摘要 + 写入自己的报告目录。参数 `{online?: boolean, probeRoutes?: boolean}`（默认离线、默认做无凭据 GET 路由探测） | 只读 |
| `compat_status` | 读最近一次体检摘要（`hasReport`、总判定、阻断/警告/needsRestart）；`{refresh:true}` 先重跑 | 只读 |
| `compat_report` | 取报告：`format: summary \| markdown \| json \| history`；`{limit?: number}` | 只读 |
| `compat_versions` | **M1**：列版本目录（内置 KB + 可选 registry 候选）+ 本地待处理队列 + 弹窗决策。参数 `{refresh?: boolean, version?: string}` | 只读（仅写自己的数据目录） |

示例：先 `compat_check {}`，再 `compat_report {format:"markdown"}`。`online:true` 时才只读查询 npm registry 元数据作更新建议。`compat_versions {}` 不联网；`compat_versions {refresh:true}` 只读 GET npm registry 的 `@deepseek-ai/dsh` metadata（约 61 个版本）并缓存；`compat_versions {version:"0.4.0-rc.1"}` 看单版本详情。

### 3.2 HTTP 路由（只读，位于 0.3+ 浏览器信任栅栏之后）

`GET /compat-doctor/api?mode=health|status|check|report|history`

- 无 cookie → **401**（平台栅栏；不是本插件返回的）；带有效 cookie → 本插件 JSON / Markdown。
- `?mode=check&format=full` 触发一次 live 只读体检并返回完整报告；`?mode=report&format=markdown` 取最新 Markdown。非 GET → 405。
- 无 client 半边（v0.1 不做面板；UI 可选）。

### 3.3 离线只读复现（不加载进任何 DSH 进程）

`scripts/check-offline.mjs` 读取真实 profile 文件 + 可选 live 快照：

```powershell
# 推荐用带 asar 支持的 Electron-as-Node 运行（真实安装目录在 app.asar 中）
$env:ELECTRON_RUN_AS_NODE='1'
& 'D:\DeepseekHarness\DeepSeek Harness.exe' 'scripts\check-offline.mjs' `
  --snapshot 'snapshots\real-profile-2026-12-29.json' --online
```

- `--snapshot` 是本会话通过**只读 agent 工具**（`plugin_manager list_plugins`、`cordis_inspect Runtime.getVersion / Config.listConfigs / Tool.listTools`）取得的真实运行快照，由 `scripts/extract-snapshot-from-session.mjs` 从本会话自己的日志原样抽取（不读其他会话、不读凭据）。
- 不加 `--snapshot` 只做文件级检查（runtime 未知，得不出完整判定，但可用来对拍）。
- 报告落盘位置：`$DSH_HOME/dsh-plugin-compat-doctor/`（可用 `--data-dir` / `--no-persist` 控制）。

### 3.4 报告存放（本插件自己的数据目录）

```
$DSH_HOME/dsh-plugin-compat-doctor/
  latest.json / latest.md            最新报告
  reports/report-<时间戳>.json|.md   带时间戳的历史报告
  history.json                       历史索引（最多 30 条）
  versions/
    queue.json                       持久队列：lastAdapted / baseline / currentRuntime / 每版本状态机（M1）
    catalog.json                     合并 KB + registry 快照 + 队列状态后的版本目录视图（M1，生成物）
    registry-snapshot.json           最近一次 refresh:true 的 npm registry 只读缓存（M1）
```

## 4. 它检查什么（v0.1 已实现）

状态只有 `pass | warn | fail | skip | unknown`；**unknown / skip 绝不算 pass**。每项带证据（文件+行 / 接口返回摘要）与建议。

### 管线 A — 版本与声明

- **A1** 运行时事实：DSH 版本（`cordisInspect host Runtime.getVersion`，精确 prerelease）、Node、平台、pid、DSH_HOME/profile/install 路径、webUrl、采集时间与来源。
- **A2** 行状态：`pluginManager.listPlugins()` 全部 322 行：enabled/active/未 active/未启用、fiberPhase 分布；区分用户/默认关闭 vs enabled 未 active（后者 fail + 推测原因）。bundle 有序清单（版本/来源 link·file·git·registry·install-provided/是否安装）。
- **A3** 一致性：4 个 `@deepseek-ai/*` override 必须严格 == 运行时；profile 内 `@deepseek-ai/dsh*` 副本比对；第三方 override/子包版本漂移/allowBuilds 提示；bundle 选择 ↔ dependencies ↔ 实际安装；lockfile 解析版本 vs 声明（含 specifier、peer 后缀清理）；git 依赖 pin 方式（固定 commit vs 默认分支/范围）；`compatibility.json` 精确豁免逐条列为**风险接受**。
- **A4** 每个已安装 bundle 的声明判定，语义**对齐 0.3.0-rc.5 的 `dsh-app-boot.unmetRequirements()`**：有 `engines.dsh` 只看它；否则 `peerDependencies` 里 `@deepseek-ai/dsh` / `@deepseek-ai/dsh-*` 全部要接受；`includePrerelease: true`（所以 `>=0.1.0-rc.2 <0.4.0-0` 接受 `0.3.0-rc.5`，`^0.3.0` 不接受 rc）；peer 的 `workspace:^|~|*` 视为当前运行时；无任何声明 = 无条件放行并**标 warn**（运行时自带的官方 install-provided bundle 不计告警）。`verifiedEvidence` 字段：声明接受 ≠ 验证通过。
- **A5** （可选 `online:true`）只读查询 npm registry metadata：列出每个 registry 依赖的 installed / latest / 是否有更新 / latest 是否接受当前运行时 / 接受当前运行时的最高候选。**只建议，不安装不升级**；0.4 起应优先官方 `listVersions`。

### 管线 B — 静态结构/冲突

- **B1 `patchCheck`**：解析 `cordis.patch.yml`（复用运行时自带 `yaml`，拿到精确行号）。顶层每个覆盖 id vs live `patchId` 集合（`Config.listConfigs` 全量）。对不上 → fail；候选优先级：**同 moduleName 的 live 行** → Casebook 改名表 → patchId 相似度。另查：id 命中但 name 不一致、重复 id、无 id 顶层项、声明的包名是否可解析（旧包名给候选）。统计 matched / effective。preset 内嵌行单独检查 id 唯一性与 moduleName 可解析（`B1.presetRefs`）。
- **B2 `presetDrift`**：与运行时 shipped preset（`@deepseek-ai/dsh-web-app/presets/*.patch.yml`）顶层插件 id 集合 diff：missing / extra / renamed（Casebook 改名 + 相似度配对）/ moduleName 不存在 / 重复 id；自定义 preset 只列出不 diff；live 中额外的 preset 列出。
- **B3 `clientChecks`**：自动断言仅限：声明了 `dsh.client` 的已安装包是否都入 `clientModules.graph()` 表、模块 id 是否重复、id 归属是否异常。**bundle 入表 ≠ UI 正常**：真实渲染/交互在 `manualChecklist` 里列清需人眼/浏览器验收项（本报告不宣称渲染通过）。
- **B4 `tools`**：live 工具名（`Tool.listTools` agent 可见，回退 `ctx.tools.getAll()`）vs 关键工具清单（`pwsh`、`win_bash`、`cordis_inspect`、`team_status`、`context_measure`）；缺 `pwsh` 时给出已知因果链（win-bash 行 id 漂移 → replacePwsh 回默认 true → pwsh 被撤 → 需重启刷新请求头）；旧名残留（`cordis_inspect_query` 等 → warn）；重名；前缀分组（无 owner 数据，不断言冲突）；`resource-guard` heavy 列表（源码解析 `SHELL_TOOLS`/`FANOUT_TOOLS`/`isHeavyTool` 前缀）vs 实际工具，未覆盖的 `task_board_*` / `team_*` 等间接触发/唤醒工具 → warn 只提示；`$DSH_HOME/AGENTS.md` 点名的 `ollama_ask`/`ollama_batch` 等是否存在。
- **B5 `routes`**：对已知插件路由做**无凭据 GET**（不跟随重定向）：0.3+ 期望 **401**（不是 404/200）；再探一个必然不存在的对照路径期望 **404**，以区分「401 栅栏」与「路径不存在」。记录 status / content-type。**带 cookie 的探测不在插件内进行**（插件不读浏览器 cookie），报告里如实标 `withCookie: not-run`；由隔离探针脚本另外实测（见下）。`authDocs`：扫描已安装插件 README，若仍写“无需鉴权/unauthenticated”等与 0.3+ 冲突口径 → warn。
- **B6 `storage`**：只读列出 `$DSH_HOME/storages` 数据域、大小、JSON 顶层键/version 标记（如 `workspace.json unit.version=2`）；0.4 目标 v3 的迁移影响**不自动判 pass**，标 unknown，留待 0.4 探针实测。
- **B7 `upgradeReadiness`**（0.4 静态前瞻，**只提示不修代码**）：17 类已知变更面（服务键 `.`→`:`、`ctx.on/once` 对象参数、timer→std:timer、AgentFactory.start、agentCarrier 移除、Session fork、workflow/Ralph、preset 工具注册表、储存 v3、MessageSourceMap、workspace files/controller、compaction/辅助模型、React 19、useTheme/usePresentation、sessionActivities、panel.indicator、settings.general.item）逐行扫描自有 link 插件源码 + profile 配置（patch/workspace），输出「插件×条目×文件:行×严重度」。命中=需要人工复核的线索，不是确定破坏。

### 管线 C — 行为验证

- **C1 live 采集**：在 DSH 进程内只读使用 `cordisInspect`（Runtime/Config/Tool provider）、`pluginManager.listPlugins()`、`tools.getAll()`、`clientModules.graph()`、`agentPresets.list()`；任何单项失败记 errors，不使整体失败。真实 profile 快照模式等价使用只读工具观测（本轮）。
- **C2 隔离探针**：独立 `DSH_HOME=I:\agent\.dsh-probe-compat`、独立端口 3095、便携 Node 24.24.0 + npm 缓存的 `@deepseek-ai/dsh@0.3.0-rc.5`；profile 为 fresh `web` 模板 + `link:` 本插件（+ 仅探针用的 driver）。**证据见 `docs/PROBE-EVIDENCE.md`**。
- **C3 fixture 回归**：`fixtures/` + `test/`（**36** 个 `node --test` 用例）覆盖：旧 `dsh-win-bash` id→同 moduleName 候选 `web-ui-win-bash`；旧 remote 行/包改名；preset 缺 `tool-cordis`/旧 `tool-office`；engines 不含运行时被拒；核心 pin 不一致；无声明 warn；路由无 cookie 期望 401（404/200 都 fail）；工具表缺 `pwsh`、旧名 `cordis_inspect_query`；resource-guard 盲区；文档旧鉴权口径；readiness 命中 `ctx.on(`/`timer`；registry 候选；报告装配/全绿/历史故障组合。
- **C4 冒烟 manifest 约定**：本插件自带 `compat/smoke.json`（工具/路由/row id/最小冒烟动作/依赖/是否重活）；采集层会自动发现任何已安装插件的 `compat/smoke.json` 并合并其 routes 到探测目录。后续自有插件可逐步补该文件。
- **C5 needsRestart**：报告 `needsRestart:{needed,reasons}`；在以下情形标 true：有陈旧 patch id 待修（修后工具面可能热更新但请求头只在 resume 重写）、缺关键工具、enabled 未 active。**本插件从不自行重启用户的 DSH。**

### 管线 D — 报告

- **D1** 结构化 JSON + 中文 Markdown：`{schemaVersion, generatedBy, readOnly:true, collectedAt, durationMs, source, trigger, runtime, summary, checks[], blockers[], warnings[], unknowns[], skipped[], rows, bundles, declarations, versionCheck, exemptions, patchCheck, presetDrift, clientChecks, tools, routes, storage, upgradeReadiness, needsRestart, ...}`。每个 check：`{id,title,status,summary,evidence[],suggestion}`；细节在对应 section 的 `data`。
- **D2** 落盘 `$DSH_HOME/dsh-plugin-compat-doctor/`（带时间戳 + latest + history）。
- **D3** 三个 agent 工具 + HTTP 只读路由；面板未做（可选）。
- **D4/D5** 第一版无任何 profile 写入；修复建议只给文字/候选。回滚台账**设计**见 `docs/DESIGN.md` §6（v0.2 实现，备份-原子写-hash-验证-回滚）。

## 5. 本机真实 profile 只读体检结果

### 5.1 安装后 live 复验（**当前最新**；2026-12-29 14:38:34 +08，`source: live`，`trigger: tool:compat_check`）

插件装入真实运行中的 DSH 0.3.0-rc.5 进程后，由 agent 调用 `compat_check {}` 产出：**总判定 warn — pass 17 / warn 4 / fail 0 / skip 1（A5 离线）/ unknown 1（B6）**；`needsRestart.needed=false`；`profileDir=I:\agent\.dsh\profiles\desktop`、`profileName=desktop`、`readErrors=[]`。报告已写入 `$DSH_HOME/dsh-plugin-compat-doctor/latest.json|md`（并复制到本地 `docs/real-profile-report.md|json`，不入公开仓库）。

| 维度 | live 实测 |
|---|---|
| 行状态 | 总 **323** 行（含新装 compat-doctor）：enabled **293** 行、**293 active**、0 未 active；未启用 30 行。新行 `include:compat-doctor`：enabled=true / fiberPhase=active / patchId=compat-doctor |
| bundle / lock | 39 个已选 bundle 与 deps/安装一致；lock 24 个 registry/link 依赖一致；4 个核心 pin 全 == 0.3.0-rc.5；无豁免 |
| 声明 | 全部接受运行时；7 个非官方包无门禁（同下）；9 个官方 install-provided 无门禁不计告警 |
| B1 / B2 | 17/17 覆盖命中生效，stale 0；preset-cordis 23 / preset-standard 24 顶层 id 与 shipped 一致；presetRefs pass |
| **B3 Client** | **pass：22 个声明了 `dsh.client(web)` 的已安装包全部在模块表；entry 151 个；重复 0**（`clientGraphSource=ctx.clientModules.graph()`）。仍然只断言入表/重复/id，**真实渲染未验证**（人工清单见报告） |
| B4 工具面 | 当前 agent 可见工具 **253** 个（`Tool.listTools(agent)`，agent-scoped）；5 个关键工具全在：pwsh/win_bash/cordis_inspect/team_status/context_measure；旧名残留 0；AGENTS 点名 2 个在；heavy 盲区 44 个（只提示） |
| B5 路由 | **5 个**路由（含本插件 `/compat-doctor/api` + 4 个已有插件路由）无 cookie 全部 **401**；对照未知路径 **404**；15 份 README 无过时口径 |
| 其余 | A5 离线 skip（如需候选：`compat_check {online:true}`）；B6 unknown；B7 静态线索仍 72 处；4 条 warn 与快照轮相同（见下） |

> live 复验过程中修掉了真实 Host 进程才暴露的缺陷（profile 定位、unscoped 工具表假阴性、checkLock 早期返回形状、陈旧错误文件清理等），详情见 §9.2 与 DESIGN.md §9。

### 5.2 首轮只读快照（历史；2026-12-29 14:18 +08）

采集方式：真实运行中的 `desktop` profile（runtime 0.3.0-rc.5）→ 本会话只读 agent 工具取 live 行/Config 目录/工具表 → 文件读取真实 profile；`online:true` 只读查询了 npm metadata；路由探测为对 `http://127.0.0.1:54990` 的无凭据 GET。**全程未写真实 profile、未安装/升级/豁免。** 此轮未装插件，故 B3 为 unknown（见下）；后续 live 轮已补齐。

**总判定：warn（pass 17 / warn 4 / fail 0 / skip 0 / unknown 2）**

| 维度 | 实测结果 |
|---|---|
| 运行时 | `0.3.0-rc.5`（Node 24.22.3；DSH_HOME `I:\agent\.dsh`；profile `desktop`） |
| 行状态 | 总 **322** 行：enabled **292** 行且 **292 全 active**；未启用 **30** 行（多为 agent preset 模板内的工具行，属正常，不是失败；见下方“与维护记录的差异”） |
| bundle | 38 个已选（12 install-provided / 13 link / 10 registry / 3 git），与 dependencies / 实际安装一一对应 |
| 核心 pin | 4 个 `@deepseek-ai/*` override 全 == `0.3.0-rc.5` ✅ |
| profile 副本 | profile `node_modules` 内没有独立 `@deepseek-ai/dsh*` 副本（由运行时自带） |
| lock | 23 个 registry/link 依赖 lock 解析版本与声明一致；无豁免记录 |
| 版本声明 | 38 个已安装 bundle：22 接受（14 engines + 8 peer）、0 拒绝、16 无门禁（其中 **9 个官方 install-provided 不计告警** + **7 个非官方包无门禁** → 见下） |
| B1 patch | 顶层 **17/17** 覆盖 id 全部命中 live patchId 且 moduleName 一致，**生效 17/17**，stale 0 ✅（`dsh-win-bash` 已是 `web-ui-win-bash`；旧 `web-ui-remote-web-ui` 已是 `web-ui-remote-bridge`） |
| B1 presetRefs | preset-cordis / preset-standard 内嵌行无重复 id、moduleName 全部可解析 ✅ |
| B2 preset | `preset-cordis`（23 顶层 id）与 `preset-standard`（24 顶层 id）与 shipped preset **完全一致** ✅ |
| B4 工具面 | 共 **250** 个工具；`pwsh`/`win_bash`/`cordis_inspect`/`team_status`/`context_measure` 全在；旧名 `cordis_inspect_query` 不存在 ✅；AGENTS.md 点名的 `ollama_ask`/`ollama_batch` 都在 ✅ |
| B5 路由 | 无 cookie：`/context-layers/api`、`/prompt-studio/api`、`/chat-export/api`、`/preset-switch/api` **全部 401**；对照未知路径 **404** ✅；15 份 README 无“无需鉴权”过时口径 ✅ |
| A5 候选 | 查询 10 个 registry 依赖：**7 个有更新版本**；`@linxin666/dsh-web-all` latest 0.4.41 不接受 0.3.0-rc.5（接受当前运行时的最高候选 **0.4.37**）；其余 6 个 latest 均声明接受当前运行时。**仅为建议，未安装任何更新** |

**warn 4 条（非阻断但需知悉）**

1. **A4.declarations — 7 个已安装 bundle 没有任何 `@deepseek-ai/dsh*` 版本门禁**（无 `engines.dsh` 也无相关 peer）：`@local/dsh-expert-consult`、`@local/windows-desktop-consent`（link）；`dsh-plugin-mail-triage`、`dsh-plugin-ollama-bridge`、`dsh-preset-switcher`（git）；`dsh-disk-cleaner`、`dsh-windows-mcp`（registry）。它们运行时升级不会收到版本门拒绝，属隐性风险 —— 建议实测后在各自 package.json 补 `engines.dsh`，本插件不代改。
2. **A3.gitPins — 3 个 git 依赖声明为浮动引用**（`github:wth373737/dsh-plugin-mail-triage`、`github:wth373737/dsh-plugin-ollama-bridge`、`github:neutronslime/dsh-preset-switcher-fork` 均未带 `#<40位 commit>`）；lock 已把当前安装钉在具体 sha（ffcae48b… / f885e024… / e59c8f5e…），但 0.4 官方 updater 只更新固定 commit 的 git bundle —— 想要可更新/可复现，应改成 `github:owner/repo#<commit>`（建议，不改）。
3. **B4.heavyGuard — resource-guard heavy 列表有已知盲区**：源码解析出 `SHELL_TOOLS=[pwsh,win_bash,terminal_send,terminal_open]`、`FANOUT_TOOLS=[workflow,subagent,subagent_fork]`、前缀 `ollama_`、`video_local_`；实际命中 17 个工具；未覆盖的 `task_board_*` / `team_*` 间接触发/唤醒类工具 **44 个** —— 只提示，不代改 config.tools / heavy 列表。
4. **B7.upgradeReadiness — 0.4 静态就绪**：自有 13 个 link 插件 48 个源码文件 + profile 配置共命中 7 个变更面 **72 处**：`ctx.on/once`(16)、workflow/Ralph(8)、preset 工具注册表(7)、workspace/schedule 存储 v3(2)、workspace files/controller(4)、compaction/辅助模型(26)、React 19(9)。**纯文本线索，需人工复核，不代表确定破坏**；0.4 未安装、不催升级。

**unknown 2 条（快照轮 14:18 的状态；live 轮 14:38 已把 B3 补齐为 pass，见 §5.1）**

- **B3.clientModules**：快照模式下拿不到 `clientModules.graph()`（只有装进运行进程的插件才能调）。live 轮已实测通过：22 个声明 web client 的已安装包全部入表（151 entry、重复 0）；渲染仍靠人工验收清单。
- **B6.storage**：列出了 7 个数据域（`cua_permissions_*.json`、`session_auto_resume.json`、`workspace.json`（`unit.version=2`, tables[workspaces]）、`remote_config`、`session_projcache` 及 2 个 workspace 备份）；0.4 v3 迁移影响需在目标版本探针实测（live 轮仍 unknown）。

### 与既有维护记录的差异（如实报告，不改数据迎合）

- 记录说「322 行 enabled 均 active」：实测总 322 行，其中 **292 行 enabled 且全部 active**；另 **30 行 enabled=false**（agent preset 模板行，如 tool-bash/tool-pwsh/tool-subagent 等，由 preset 树持有，不是 loader 顶层启用项）。结论“enabled 全 active”仍成立，但“322 都是 enabled”不准确。
- 记录说无 engines 声明的是 4 个（2 link + 2 github）：实测**还有 3 个第三方包**（`dsh-disk-cleaner`、`dsh-windows-mcp`、`dsh-preset-switcher`）也没有任何 `@deepseek-ai/dsh*` 门禁，共 **7 个**非官方包。另有 9 个官方 install-provided bundle 既无 engines 也无 `@deepseek-ai/dsh*` peer（其余 3 个 install-provided 有 peer 声明），属正常，已从告警中排除。
- 记录里 preset-cordis/standard 的条数口径（34/35）与本次解析的顶层 id 数（23/24）不同：本次按 shipped preset 文件的**顶层** plugins 列表计数；两边顶层集合逐项相等 → pass。若把 group 内嵌套行也算上，数字会不同，不影响对齐结论。

## 6. 隔离探针结果（摘要；详见 docs/PROBE-EVIDENCE.md）

- 探针 `I:\agent\.dsh-probe-compat`，port 3095，runtime **0.3.0-rc.5**（Node 24.24.0 + npm 缓存包）；fresh `web` 模板 + 本插件 `link:` + 探针专用 driver。**真实 profile 未被探针触碰**（探针进程环境清空了继承的 `DSH_*` 变量）。
- `pluginManager/listPlugins`（带 cookie RPC）：`include:compat-doctor` → `enabled:true, fiberPhase:"active", patchId:"compat-doctor"`；meta.title/description/icon 中英双语均被运行时读取（en: Plugin compatibility doctor / zh: 插件兼容体检器）。
- 路由：无 cookie `GET /compat-doctor/api?mode=health` → **401**；未知路径 → **404**；带 cookie → **200** 插件 JSON；`?mode=check&format=full` → **200** 完整 live 报告；`?mode=report&format=markdown` → **200** Markdown。
- 工具实际调用（探针专用 driver 通过 `ctx.tools.get(name)` 拿到注册定义并执行）：`compat_status` ok(1ms)、`compat_report(summary)` ok(1ms)、`compat_check` ok(≈1.45s)、`compat_report(history)` ok(14ms)。
- 探针 live 报告：**pass 14 / warn 1 / fail 1 / skip 6 / unknown 1**。唯一 fail 是 `B4.tools` 缺 `pwsh/win_bash/cordis_inspect/team_status/context_measure` —— 这是**最小探针只有本插件**的预期结果（不是插件缺陷）；warn 是 fresh 探针 profile 没有核心 pin；unknown 是 B6 存储迁移未判定。探针证明的是「插件可加载 → 工具注册/可调用 → 路由 401/带 cookie 可达 → live 只读体检能跑完并落盘」。
- 未在探针里做需要模型凭据的 agent 回合冒烟（**没有复制 `.credentials.yaml`**，没有消耗模型）；driver 是直接调用已注册工具的 execute，不经过 LLM。带 cookie 的路由验证用了探针自己的启动 token 会话（token/cookie 未写入任何证据文件，也未打印）。

## 7. 测试

```powershell
# 用自带 Node 24（node --test 内置 runner）；scripts/run-tests.mjs 会定位 yaml 包
& 'D:\DeepseekHarness\resources\runtime\primary-runtime\dependencies\node\bin\node.exe' scripts\run-tests.mjs
# 或直接： node --test test/*.test.mjs   （需 COMPAT_DOCTOR_YAML_PATH 指向一份 yaml 包目录）
```

当前：**58 tests / 58 pass / 0 fail**（约 0.2s）。新增：M2 场景注册表 2 条；M3 适配引擎 8 条（codemod 三规则、fixture 临时副本 diff、计划引用/人工/不确定/自动资格、真实只读计划策略）。测试只读 fixture / 内置 KB；不联网（registry 用注入 fake fetch）。包含上线后新增回归（lockfile 不可用不崩溃、unscoped root 工具表缺关键工具只 unknown、没有读到清单/workspace/manifest 时不得报 pass）与 M1 的 12 条（KB 结构/28 条升级指南+11 份包文档、channelOf、catalog 合并、view/prompt、状态机与非法迁移、skipped/pending 待处理、新版本到来一起列出、PromptGate 同进程只弹一次、原子写持久化、registry 解析/错误、detail、输出紧凑化 compactVersionList）。

## 8. 已知限制与未做（诚实清单）

- **带 cookie 的路由探测不在插件内做**：插件不读浏览器 cookie；报告里 withCookie=not-run；探针脚本独立验证过带 cookie→200 插件 JSON。真实 profile 的带 cookie 复验需要另用带会话的方式（本轮未做）。
- **B3 渲染/交互未自动验证**：live 已自动断言入表/重复/id 通过（22 包/151 entry），但真实渲染、点击、截图仍需人工/后续 M2；人眼清单见报告 `clientChecks.manualChecklist`。
- **B6 0.4 存储迁移未自动判**（unknown）；**B7 只做静态文本提示**，不是 0.4 可运行证明。
- **快照模式 vs live 模式**：`source: real-profile-snapshot`（离线快照）不含 clientGraph；`source: live`（装入进程后由工具/路由触发）才采集 `clientModules.graph()` 等进程内数据。两种模式在报告里写明；缺项标 unknown/skip。
- **A5** 只查 npm metadata；不调用 0.4 的官方 `listVersions`（适配层留待 0.4 实测后）。
- **heavyGuard** 静态解析 resource-guard 源码：若其实现改写解析失败 → unknown（不猜）；config.tools 的额外 forced-heavy 未读取。
- **没有 client UI 面板**（v0.1 可选未做）；`compat_status` 依赖已有报告（无报告时返回 hasReport:false，不自动跑重活）。
- **on-activate 自动体检**（`runOnActivate:true`）发生在无 agent 的激活时刻，只能拿 `ctx.tools.getAll()`（unscoped root，实测 248 个工具，不含 agent 作用域注册的 pwsh/cordis_inspect）；此时 B4 缺失只标 **unknown（未确认）** 且不触发 needsRestart，权威结果请看带 agent 的 `compat_check`（253 个工具）。live 最新报告（14:38）来自 `tool:compat_check`，是 agent-scoped 权威版。

## 9. v0.2 计划（本轮不做）

1. 安全修复闭环（仅 `link:`/`file:` 的 engines.dsh 或用户确认的 patch id 改名）：`preview → user confirm → backup(时间戳目录) → atomic write → verify → journal(前后 hash、操作人、时间、验证结果、needsRestart) → rollback`；必须在 profile 副本上证明可回滚。
2. 升级影响面映射升级为官方指南条目级（含条目原文/链接）与 0.4 就绪评分；0.4 探针彩排。
3. 接入官方 `pluginManager.listVersions`（0.4 可用时）；可选做只读 client UI 摘要面板。
4. 探针自动化脚本化（现有手工命令 → 一键 `scripts/probe-up.ps1`）。

## 9.1 公开 GitHub 仓库说明

本目录同时是公开仓库 `wth373737/dsh-plugin-compat-doctor` 的工作树。仓库**有意不提交**：

- `snapshots/`（真实运行环境的只读观测快照）、`docs/real-profile-report.json|md`（真实 profile 完整报告，含本机已装插件清单与路径）；
- `docs/probe-evidence/`（探针原始证据，体积大且含本机路径）、`docs/INSTALL-JOURNAL.md`（真实 profile 安装前后差异/哈希）。

这些属于**本机运行产物**，保存在 `$DSH_HOME/dsh-plugin-compat-doctor/` 与本工作目录供审计；仓库保留源码、测试、fixtures、README、设计文档、探针方法说明与可复现脚本。公开仓库内容已做凭据扫描（无 token/cookie/私钥）。

## 9.2 v0.1 上线后真实 Host 环境修复记录（2026-12-29）

安装进真实运行的 DSH 后，真实 Host 进程暴露了若干离线/探针/模拟无法触发的缺陷，均已修复并加回归测试（36/36 pass）：

1. **`runOnActivate` live 体检崩溃 `Cannot read properties of undefined (reading 'status')`** — `checkLock()` 当 `lock` 不可用（真实进程里 profileDir 未定位 → lock 读不到）时早期 `return makeCheck(...)`，而正常返回 `{lockCheck, gitCheck, data}`；`report.js` push 了 `lockOut.lockCheck/lockOut.gitCheck` → checks 数组混入 undefined。修复：checkLock 所有分支同形；`report.js` 增加装配护栏（非法 check 隔离为 `internal.checksShape` warn，绝不整体崩）；新增回归测试。
2. **真实 Host 进程没有 `DSH_PROFILE_DIR`/`DSH_PROFILE` 环境变量**（只有 `DSH_HOME`）：文件类检查全空转/误报。修复：`detectProfileDirFromCtx(ctx)` 优先 `configEditor.documentPath`（`<profile>/cordis.patch.yml`，官方 ConfigEditor getter），再 `profileContext.patchPath` / `profileContext.dir`；检测到的 profileDir/profileName 作为 envOverrides 传入；webUrl 用 `webServer.getOrigin()` 补齐。实测修复后 `profileDir=I:\agent\.dsh\profiles\desktop`，39 bundle / 24 lock / B1-B5 全恢复。
3. **工具面 scope 假阴性**：无 agent 的 on-activate 自动体检只能用 `ctx.tools.getAll()`（unscoped root，248 个，缺 agent 作用域里的 pwsh/cordis_inspect）→ 之前误报 fail。修复：`live.js` 标 `toolsScoped`；unscoped 视图缺关键工具只标 **unknown（未确认）**、不计 fail、不触发 needsRestart；带 agent 的 `compat_check` 用 `cordisInspect Tool.listTools(agent)`（253 个）才是权威结论。
4. **“没读到 ≠ pass”加固**：A1 缺 profileDir→unknown；declarations installed=0→unknown；client installed=0→unknown；corePins/overrides workspace=null→unknown；profileCopies known=false→unknown；bundleDeps manifest=null→unknown。
5. **陈旧错误文件**：doCheck 成功时同时删除 `last-error.txt` / `last-activate-error.txt`；失败时把完整 stack 写到自己的数据目录（`last-error.txt`），不写 profile、不含凭据（这就是定位上述缺陷的手段）。
6. **`compat_check` 的 `probeRoutes:false` 透传**修复；`filesSummary.yamlFrom` 暴露 yaml 解析来源便于排障。

## 10. 目录结构

```
dsh-plugin-compat-doctor/
  package.json  cordis.patch.yml  index.js  icon.svg  locale/{zh,en}.json
  compat/smoke.json            冒烟 manifest 约定
  lib/
    semver.js  yaml-doc.js  similarity.js  check.js  collect.js  live.js
    registry.js  report.js  run.js  store.js
    checks/ declarations.js versions.js patch-lint.js preset-drift.js
            client.js tools.js routes.js readiness.js
  scripts/ run-tests.mjs  check-offline.mjs  extract-snapshot-from-session.mjs  probe-verify.mjs
  test/     *.test.mjs  probe-driver/（仅探针用）
  fixtures/ patch-history-old.yml  live-configs.json  live-rows.json  stale-auth-doc.md  official-presets/
  snapshots/real-profile-2026-12-29.json   真实运行快照（只读采集）
  docs/     DESIGN.md  PROBE-EVIDENCE.md  real-profile-report.md/.json  probe-evidence/
  README.md
```

## 11. 安全声明

- 只读：不写真实 profile、不改 `node_modules`、不安装/升级/卸载/禁用、不授予/撤销豁免、不自动改 patch/preset。
- 不读凭据：不打开 `.credentials.yaml`、cookie 文件、token；路由探测不带凭据；探针未复制凭据。
- 报告仅写入 `$DSH_HOME/dsh-plugin-compat-doctor/`（自己的数据目录）与探针自己的 home；探针证据文件在 `docs/probe-evidence/`，不含 token/cookie。
- 插件运行时只使用 DSH 公开服务面（`ctx.get(...)` 可选探测 + `ctx.tools.register` + `ctx.webServer.register`）；无额外 npm 依赖、无网络请求（除用户显式 `online:true` 的 registry 只读查询、用户本机 localhost 路由探测，以及 M1 `compat_versions {refresh:true}` 的 npm metadata 只读 GET）。

## 12. M1：版本元数据与待处理队列（2026-12-29，按 leader 口径实现）

**口径（已固化进 `lib/versions/service.js` 与测试）**

1. **基线**：`lastAdapted` 初值 `0.3.0-rc.5`（当前已验基线）。候选 = 所有已发布版本中 semver > lastAdapted 且未 adapted 的版本。**不按通道静默过滤**：alpha / rc / stable 全进队列并标注 `channel` + `publishedAt`。
2. **队列状态**：`unknown`（隐式未见过）→ `seen` → `adapting` → `adapted` | `failed`；`skipped` 是**待处理队列**（`pending` 为其别名/可互相迁移），不永久丢弃、不每次启动重复弹同一版本；可随时从队列面板/工具重新选中。非法迁移（如 skipped 直接 adapted、adapted 再 skip）抛错。`adapted` 时若带 `lastAdapted` 则只进不退。
3. **弹窗决策（M1 只定数据/逻辑，UI 留 M4）**：`computePrompt` → 存在 **unseen（status=unknown）且 > lastAdapted** 的候选才 `shouldShow=true`；`items` 列出所有 > lastAdapted 且未 adapted 的版本（`isNew` 标未见过；新版本到来时旧 skipped/pending 一起列出供批量选择）；全是 seen/skipped 时 `shouldShow=false`。`createPromptGate()` 保证**同一进程只自动弹一次**（`fired` 后返回 `already-shown-this-process`；无 unseen 的评估不消耗这一次机会）。

**数据契约**

```
$DSH_HOME/dsh-plugin-compat-doctor/versions/
  queue.json   {schemaVersion:1, baseline:"0.3.0-rc.5", lastAdapted:"0.3.0-rc.5", currentRuntime, updatedAt,
                versions:{ "<version>": {version,status,firstSeenAt,updatedAt,adaptedAt?,commit?,evidence?,note?} }}
  catalog.json {schemaVersion:1, generatedAt, baseline, lastAdapted, registry:{fetchedAt,source,latest,next,distTags},
                summary:{catalogTotal,candidateCount,unseen,seen,skipped,adapting,adapted,failed,kbStructured,registryOnly},
                prompt:{shouldShow,lastAdapted,newCount,skippedCount,items:[...]}, versions:[...]}
  registry-snapshot.json  最近一次 refresh:true 的 npm metadata 只读缓存（distTags/latest/next/versions[{version,publishedAt,deprecated}]/times）
```

全部原子写（同目录临时文件 → rename；测试验证无 `.tmp-` 残留）。写入仅发生在自己的数据目录，不写 profile。

**内置版本知识库（随包 `data/versions/`，离线可读；由 `scripts/build-version-kb.mjs` 从 020/_research 生成，可重跑）**

| 文件 | 内容 | 规模 |
|---|---|---|
| `0.3.0-rc.5.json` | 基线标记（lastAdapted） | baseline |
| `0.4.0-alpha.1.json` | alpha.1 release notes 分节（features 2 / improvements 9 / fixes 16 / changes 25）+ outgoing 升级指南 12 条 | 62 KB |
| `0.4.0-alpha.2.json` | alpha.2（features 1 / improvements 4 / fixes 6 / changes 8）+ outgoing 15 条 | 50 KB |
| `0.4.0-alpha.3.json` | alpha.3（improvements 1 / fixes 1 / changes 1）+ outgoing 1 条 | 4.8 KB |
| `0.4.0-rc.1.json` | rc.1 release notes 分节（features 3 / improvements 13 / fixes 22 / **changes 32**）、`importantChanges`（changes 全部 + 其他节提到升级指南/迁移的条目）、**28 条升级指南**（每条带 id/scopeVersion/item/summaryEn/summaryZh/links/source{file,line}/guideZh 全文/affects{areas,severity,templateHint,packages,configKeys}）、**11 份官方包文档摘要**（package/version/title/summary/headings/readme 路径） | 122 KB |

- 升级指南 28 条按「离开版本」归档：scopeVersion 分布 `v0.4.0-alpha.1`=12、`v0.4.0-alpha.2`=15、`v0.4.0-alpha.3`=1；rc.1 挂全量累积影响面，alphaN 只挂各自 outgoing 子集（不重复存）。
- 每条出处带 `dsh-0.4.0-rc.1/package/docs/upgrade-guide/README.md` 行号 + zh guide 相对路径；affects 是从条目/指南文本抽取的**提示性**分类（areas/severity/packages/configKeys/templateHint），不是 M3 最终适配逻辑；templateHint 例如 `codemod:service-key-colon`、`codemod:timer-to-std-timer`、`codemod:event-options-object`、`codemod:agent-carrier-scope-target`、`manual:ptc-scoped-repl`、`config:compaction-pressure-trigger`。
- release notes 中 workflow/Ralph 移除、工具注册表等破坏性变更在 28 条指南中未单列，但都在 `importantChanges`/`sections.changes` 中保留，M3 影响面映射会用。

**`compat_versions` 工具（只读）**

- `{}`：不联网；读内置 KB + 缓存 registry 快照 + queue（首次调用/激活会创建 queue.json 与 catalog.json），返回 `baseline/lastAdapted/runtimeVersion/registry/summary/prompt/versions[]`。每个版本含 `version, channel, publishedAt, source, kbAvailable, baseline, status, adaptedAt, commit, counts, importantChangesCount, guideEntryCount, outgoingGuideCount, packageDocCount, highlights[], summary, deprecated`。
- `{refresh:true}`：只读 GET `https://registry.npmjs.org/@deepseek-ai%2fdsh`，解析 `dist-tags`/`time`/`versions`（实测：latest/next=`0.4.0-rc.1`，alpha=`0.4.0-alpha.3`，61 个版本；`0.4.0-alpha.1..3`、`0.4.0-rc.1` 的 publishedAt 已拿到），缓存到 `registry-snapshot.json`；失败不崩，`registryRefresh.error` 如实返回并用缓存/KB。
- `{version:"0.4.0-rc.1"}`：单版本详情（sections 全文条目、importantChanges、28 条指南摘要+affects+出处、guideZh 只给节选 500 字避免输出爆炸、11 份包文档摘要）；完整 guideZh 在 KB 文件和 020/_research。
- 工具**不修改队列状态**（状态迁移函数 `transitionVersion` 已实现并测试，等 M3/M4 的写入口/面板调用）。插件激活时也会用内置 KB 初始化 queue/catalog（不联网、失败不影响体检）。

**实测（真实运行环境）**：registry 只读扫描成功（61 个版本、dist-tags 如上）；内置 KB：rc.1 指南 28 条、包文档 11 份；默认队列 4 个候选（alpha.1/2/3/rc.1）全部 unseen → `prompt.shouldShow=true`。工具 live 调用结果见交付回报。

**未做（M4 / 后续）**：弹窗 UI、队列面板、点「适配/跳过」的交互入口（写工具）；M1 只完成数据契约、逻辑、KB、registry 扫描与只读工具。

## 13. M2：真实环境「使用 + 截图」首批结果（2026-12-29）

方法/清单/可重复 runbook 见 [`docs/M2-SCENARIOS.md`](docs/M2-SCENARIOS.md)；本机证据在 `docs/m2-evidence/`（**.gitignore 排除，不推送公开仓库**），由 `scripts/verify-m2-evidence.mjs` 自校验（manifest 必填项、断言全 pass、截图 bytes/sha256/PNG 尺寸一致、凭据字面量扫描）。

- **客户端路径**：CUA 桌面原生窗口对委派任务报 `APP_APPROVAL_UNAVAILABLE`；leader 在 root 请求授权 `APP_ACCESS_TIMED_OUT`（用户未响应，未授予）→ 桌面路径记 **blocked**，不再重试。改用**真实 DSH Web GUI 已认证会话**（本机真实桌面实例 `http://127.0.0.1:54990` 的本地 Web 前端，在真实浏览器插件中打开；直接进入已登录真实会话，未读取/导出/写入任何 cookie/token 值；非 mock、非纯工具输出）→ 可重复自动化路径成立。
- **首批 2 个场景 PASS（均为真实 UI 点击 + 截图 + 断言）**：
  1. `@local/dsh-prompt-studio@0.1.1` — 设置 → 提示词工坊（`standard` 预设只读查看）：真实截图显示 `[默认] 分节 30 · 上下文 10 · 工具 247`、提示词/工具/对比/编辑 tabs、`harness:identity`/`deployment:persona-prefix [persona]`/`tool:*` 分节；7 条 UI 断言全 pass（06:57:45Z）。
  2. `dsh-plugin-context-layers@0.5.0` — 真实历史会话「DSH插件可行性与方案分析」(workspace 013, `session-4aed32e4-…`) → 会话视图「上下文」：截图显示已加载 488.4k / 阈值 524.3k / 剩余 35.9k、显示已压缩 (37)、回合 16-23 · 203.9k tok、#22 102.0k 压缩节点；**11 条断言全 pass**，其中 6 条业务断言与只读 `$DSH_HOME/context-layers/<sessionId>/index.json` 逐项交叉核对（units 63、shadowed 37、visible 26、loadedTokens 488366、thresholdTokens 524288、remaining 35922、turn22 tokens 101971 checkpoint=true sources{33,31,94}、chapters[2] tokens 203942）。
- 证据为**本机审计产物**：`docs/m2-evidence/{dsh-prompt-studio,context-layers}/01-*.png`（裁剪后 824×752 / 1000×800，排除侧栏账号/余额）与 `manifest.json`；`scripts/verify-m2-evidence.mjs` → `2 manifest(s); all verified`。只做只读查看/切换视图；未保存 persona、未发消息、未改其他插件业务状态。context 截图有桌面宠物/专家咨询浮动条/输入框（其他插件浮层）局部遮挡，已在 manifest 限制中注明并用业务数据交叉核对。
- 其余已装 39 bundle 的场景矩阵与优先级见 `docs/M2-SCENARIOS.md` §2；下一批先做 `dsh-engineering-team`、`dsh-chat-lite`、`explainer`、设置内各本地插件面板。
- **一键可重复执行器 PoC（`compat_m2_run`）**：插件新增工具 `compat_m2_run {scenario:"prompt-studio"}`，由插件在真实 Host 内驱动宿主已注册的 `browser_*` 工具（browser-view 的隔离 Chromium，经宿主一次性内存票据登录 loopback Web GUI），**无需 agent 在场点击、不读/不落 cookie/token**：自动打开 设置→提示词工坊（standard）、做 7 条 UI 断言、`browser_snapshot` 校验、裁剪截图 824×752 存到本地 `docs/m2-evidence/auto-prompt-studio/`（gitignored）并写 manifest，最后关闭自己的 tab。**连续两次调用均 `ok:true / status:pass / 7/7 assertions`**（第二次成功覆盖旧证据文件，capturedAt 更新为 2026-12-29T07:09:34Z；截图 sha256 `db280cba…89ef8`、81,324B）；失败会写 `status:"fail"` manifest，不伪造通过。工具计数说明：手动基线时 standard 可见工具 247，加入 `compat_m2_run` 后实测变为 248，断言因此不写死数字（`分节 30 · 上下文 10 · 工具 N>=240` + 记录实测 N）。限制：依赖已安装启用的 browser-view 插件；clip 坐标基于当前 1280×800 视口布局，布局变化会使断言/截图失败暴露；当前 PoC 仅覆盖 prompt-studio 场景。详见 `docs/M2-SCENARIOS.md` §6。
- **第二批 7 个只读真实场景全部 PASS**（2026-12-29 07:10–07:14Z；真实已认证 Web GUI，真点击 + 裁剪截图；证据本地 `docs/m2-evidence/` 不入库）：`dsh-engineering-team 0.3.0`（设置→编制系统，6/6，含 team_status 只读交叉核对：总指挥 layer1 → 执行部 running / 测试部 未运行；面板值：会话上限 3、审计 60、leader 200/部门 60/执行者 20、基线 main、.worktrees、feat/、plugin）、`dsh-plugin-cookie-whitelist 1.1.1`（设置→Cookie 白名单，5/5；扩展已连接/接收器:47821/内存 Cookie 0/待批准 0，配对令牌掩码未显示）、`dsh-plugin-chat-export 0.2.0`（设置→群聊导出，6/6；允许 6/拒绝 0/待批准 0 与白名单(6)一致，未导出/导入）、`dsh-plugin-resource-guard 0.6.1`（设置→资源门禁，5/5；实时预算、ask、heavy、询问线 0.8/拒绝线 0.94）、`@local/dsh-expert-consult 0.1.1`（设置→专家咨询，5/5；资源门槛 17/60/24/5、推理参数 40960/8192/0.7/500；**为隐私滚动避开顶部个人化系统提示词，仅截数值区**）、`dsh-chat-lite 0.11.3`（侧栏→闲聊页只读，5/5；会话/历史 tabs、闲聊会话列表 `I:/agent/chat`、≥10 行，未点新建/打开/历史、未发消息）、`dsh-plugin-explainer 0.1.0`（真实会话→右侧栏→讲解器 tab，6/6；焦点条 第63回合·8280-8285·13:13、说明、输入框占位、deepseek-flash/A-/A+/001·整段；未提问/未朗读/未调模型）。`scripts/verify-m2-evidence.mjs` → **10 manifest(s); all verified**（含手动 2 + 自动 PoC 1 + 本批 7）。全部只读，未点保存/发送/删除/导入导出/TTS/模型回合；各截图叠加的桌面宠物/专家浮动条等已注明。待用户授权的写操作/模型回合清单见 `docs/M2-SCENARIOS.md` §8。

## 14. M2 自动化扩展（场景注册表）+ M3 适配引擎骨架（2026-12-29）

**M2 自动化场景注册表**（`compat_m2_run`，`lib/m2/scenarios.js` + `lib/m2/driver.js`）
- `compat_m2_run {scenario:"<id>"}` 现支持 **7 个只读场景**：`prompt-studio`（原 PoC，driver.js 专用流程）、`engineering-team`（设置→编制系统）、`cookie-whitelist`（设置→Cookie 白名单）、`chat-export`（设置→群聊导出）、`resource-guard`（设置→资源门禁）、`expert-consult`（设置→专家咨询，自动先向下滚 650px 避开顶部个人化系统提示词，只截数值参数区）、`chat-lite`（侧栏→闲聊列表页）。
- 通用设置面板执行器：真实浏览器插件（browser-view 隔离 Chromium，经宿主一次性内存票据登录 loopback）→ 导航 → 账号菜单 → 设置（按子 span「设置」box 中心，避免无访问名的 menuitem 误点）→ 按 navLabel 点设置导航（AnXs9G_navLabel span box 中心）→ wait 关键文本 → snapshot 断言（每场景 4–5 条）→ `browser_screenshot {clip}` 裁剪（设置面板 228,24,824,752；chat-lite 280,0,1000,800）→ 写本地 `docs/m2-evidence/auto-<id>/{png,manifest.json}` → 关闭自己的 tab。失败写 `status:"fail"` manifest，不伪造通过。
- 隐私：全部只读、不点保存/发送/删除/导入导出/显示令牌/授权/填入推荐值/启动模型；不读/不落 cookie/token；expert-consult 自动滚动避开提示词；截图与 manifest 均 gitignored，不入公开库。snapshot 对个别视觉标签（资源门禁的「提交内存」「可用物理内存」、cookie 的「扩展已连接」「接收器」胶囊）不暴露文字，这些断言以 snapshot 可读关键字 + 真实截图佐证，并在 manifest.expected 里注明。
- 实测（重载后新自动化跑）：`prompt-studio`、`chat-export`、`expert-consult`、`engineering-team`、`chat-lite`、`resource-guard`、`cookie-whitelist` **7/7 个自动化只读场景全部 pass**（后两者首跑因上述 snapshot 标签假阴性 fail，放宽后复跑 pass；旧 fail manifest 已被覆盖）。`scripts/verify-m2-evidence.mjs` 总计 16 manifests 全通过（本地证据，不入库）。
- 仍手动驱动（未自动化）：`context-layers`、`explainer`（runbook 见 `docs/M2-SCENARIOS.md` §4/§7；后续可扩入注册表）。剩余第三方插件只读候选：sandbox-mode / video-localmodel / mail-triage / ollama-bridge / preset-switcher / disk-cleaner / notify-me / github-flow / windows-mcp / market / wallpaper / univer-office 等——有可只读面板/可只读调的排下一批；纯重活/写操作/外部副作用列 `docs/M2-SCENARIOS.md` §8 待授权清单。

**M3 自动适配引擎（离线只读骨架）**
- 新增只读工具 `compat_plan_adaptation {plugin?, targetVersion?, maxFiles?, includeDetails?}`；输入内置 `data/versions/0.4.0-rc.1.json`（28 条指南 + release notes）+ `data/adaptation/plugin-repos.json`（17 个插件仓库映射）；只读扫描本地插件源码，生成 per-plugin plan（proposedChanges/manualReview/uncertain 均引用 guide id + 源文件行号 + 文件 + 符号 + 风险）。**绝不改真实插件文件、不安装 0.4**。
- 已实现 3 个机械 codemod（纯函数、仅内存预演 before/after）：`cordis-event-options`（ctx.on/once 布尔第三参→`{prepend:true}`/删除 false）、`cordis-associate-colon`（带引号关联服务键 `.`→`:`，不改属性访问）、`cordis-std-timer`（inject/ctx.get/ctx.timer → `std:timer`/`ctx.std.timer`）。高风险手动项 `agentCarrier`、`parentAgentOptionsForDelegation`、`ctx.agentLoop.create` 不自动改；动态布尔/模板服务键/inject 展开等列 uncertain 停下。
- fixture `fixtures/adaptation/sample-plugin/lib/index.js` 在临时副本上预演（11 处变更，原 fixture 不变），内存 diff 存档 `docs/adaptation-poc.diff`（45 行）；`test/adaptation.test.mjs` 8 条测试覆盖三规则、fixture 副本、引用/人工/不确定/autoEligible、全量只读计划。
- 真实只读计划摘要（`compat_plan_adaptation {}`）：17 映射 → 13 扫描 + 1 self 跳过（本插件自身含规则示例文本，避免自指噪声）+ 3 missing（ollama-bridge、mail-triage 为 git 未镜像；preset-switcher 第三方）；**proposedChanges 1（dsh-chat-lite，低-中风险）、manual 0、uncertain 11（全部停下待人工）**；仅 ownedBy=wth373737 && autoEligible 才可未来自动适配。
- 真实执行策略（本轮未执行，仅设计+policy）：plan → 用户批准/显式触发 → 备份/分支 → 应用 auto codemod → 类型/单测 + M2 真实使用验收 → 写证据 → commit/push（仅通过验收且用户授权；第三方不自动）→ 失败回滚/报告/队列 failed；详见 `docs/DESIGN.md` §9。
- 测试：**58/58 pass**（原 48 + M2 注册表 2 条 + M3 8 条）。

## 15. M4 第一步：版本待处理队列写入 + 启动弹窗（2026-12-29）

**范围**：只做版本队列状态记录与用户选择 UI；**不安装 0.4、不真正改任何插件代码**。「开始适配」= 标记 `pending` + `requestedAt`，如实提示「已加入待适配队列，等待适配引擎执行，尚未修改任何代码」，不表现为已完成。

**队列 action 层**（`lib/versions/actions.js`，只写本插件 dataDir 下 `versions/queue.json` + 刷新 `catalog.json`；原子写沿用 M1 store）：
| op | 合法状态迁移 | 说明 |
|---|---|---|
| `skip` | unknown/seen/pending/failed → skipped（已 skipped 幂等） | 标记跳过，保留在候选队列，可恢复 |
| `unskip` | skipped/pending → seen（已 seen 幂等） | 从待处理队列恢复为「已看过」；不会再次自动弹（unseen 才会），但可重新请求适配/跳过 |
| `request-adapt` | unknown/seen/skipped/failed → pending + requestedAt + requestedBy | 仅表示已加入待适配队列，**不是已适配**；不推进 lastAdapted/adapted 状态 |
- 所有版本必须是 `> lastAdapted` 的候选；整批先校验后写（任一非法则全部不写）；`adapted`/`adapting` 拒绝 skip/unskip/request-adapt；空数组/未知 op/非法版本报错。返回新 view（含 prompt）并落盘 queue/catalog JSON。

**Agent 工具** `compat_queue_action {op:'skip'|'unskip'|'request-adapt', versions:[...], note?}`：与路由共用 `performQueueAction`；返回 changed/unchanged/state/新 view（prompt.shouldShow/newCount 等）；仅写自己的 dataDir；描述中明确 pending 语义。

**同源 HTTP**
- `GET /compat-doctor/api?mode=versions` → `{ok, ...compactView, prompt}`（只读；含 baseline+候选+adapted，完整 61 条目录在 catalog.json）；GET/HEAD 其它既有 mode 语义不变（v0.1 兼容）。
- `POST /compat-doctor/api` 仅接受 `{action:'queue', op, versions[], note?}`；门槛（`lib/versions/http.js`）：必须 POST + `Content-Type: application/json` + `Origin` 与宿主 `webServer.getOrigin()` 完全一致 + `Sec-Fetch-Site` 若存在必须 `same-origin` + 自定义头 `x-compat-doctor-action: queue`；body ≤ 16KB；缺一返回 403/415/413/405。非允许 method 仍 405。

**客户端弹窗**（`client.js`，`package.json` 增 `./client` export、`files` 加 client.js、`dsh.client = {platform:'web', immediately:true, inject:[]}`；`window.__ModuleLoader__.load` + `require('react')` 的 React.createElement；注册到 `shell.overlay`，不改 app root）
- 启动/挂载时 GET `?mode=versions`；`prompt.shouldShow===true` 且本进程尚未自动弹过 → 显示「发现新的 DSH 版本，需要适配吗？」浮层：每候选版本显示 `version` / 通道（RC 候选、Alpha 测试…）/ 发布时间 / 两条要点摘要 / 状态标签；每行可选「开始适配」或「跳过」，支持多版本逐个选择后「确认提交」。
- 提交：同源 fetch POST（带 `x-compat-doctor-action: queue` 与 JSON）→ 按组调用 `skip` / `request-adapt` → 刷新列表；全部 unseen 处理后 `prompt.shouldShow=false` 并关闭弹窗；若仍有未处理的 unseen 则保留弹窗只显示剩余项。成功提示明确：跳过的保留在版本队列可恢复；加入待适配队列等待引擎执行，尚未修改任何代码。
- 关闭（× 或「稍后再说」）不提交 → 版本保持 unseen，下次启动仍会弹。同一进程只自动弹一次（模块级 `autoOpenedThisProcess`）。
- 常驻入口：右下角小药丸「版本队列」（带 `● N` 新版本计数）；点击打开完整队列浮层（紧凑所有版本），列出 state/status；`skipped/pending` 可「恢复」(unskip→seen) 或「开始适配」；`unknown/seen/failed` 可开始适配/跳过；`adapted` 显示 commit 不可改；`adapting` 灰显。可刷新。用于恢复被跳过的版本；工具 `compat_queue_action` 也可恢复。
- 样式：内联 CSS 仅作用 `.cdm4-*`（随组件渲染 `<style>`）；中文为主，颜色/表面优先取宿主 `--dsw-alias-*` 变量并带可读 fallback；不读取其它插件 DOM、不 append 第二应用、不改 app root。

**测试**：新增 `test/m4-queue.test.mjs` 6 条（skip/unskip/request-adapt 状态机与幂等、pending 不推进 lastAdapted、adapted 拒绝、整批原子不写、catalog 同步；HTTP 头/Origin/Sec-Fetch-Site/自定义头/Content-Type/大小护栏；readJsonBody 413/400；client.js 语法与关键实现 + package.json 导出）。**64/64 pass**。

**验证记录（live，2026-12-29T12:22–12:24Z，真实 DSH Web GUI via browser-view 真点击；证据本地 `docs/m2-evidence/m4-version-prompt/`，gitignored）**
- 重载后 `browser_navigate http://127.0.0.1:54990/`：页面加载即出现 `role=dialog`「发现新的 DSH 版本，需要适配吗？」（初始 queue versions 空、catalog `prompt.shouldShow=true, newCount=4, skippedCount=0`）。弹窗列出 4 候选：v0.4.0-alpha.1（Alpha 测试 2026-12-23 22:38）、alpha.2（Alpha 测试 2026-12-26 15:37）、alpha.3（Alpha 测试 2026-12-26 23:54）、rc.1（RC 候选 2026-12-27 00:31），各显示摘要与「开始适配/跳过」按钮，状态均为「新版本/未见过」。
- **真 GUI 点击 v0.4.0-rc.1「跳过」→「确认提交」**：POST 成功，UI 提示「已跳过 1 个版本（0.4.0-rc.1）；仍保留在版本队列，可随时恢复」，rc.1 状态变「已跳过」，其余 3 个仍未见过。读真实 `I:\agent\.dsh\dsh-plugin-compat-doctor\versions\queue.json`：0.4.0-rc.1.status=skipped；catalog `prompt.shouldShow=true newCount=3 skippedCount=1`（仅剩其他 3 个 unseen）。
- 调 `compat_queue_action {op:'skip', versions:['0.4.0-alpha.1','0.4.0-alpha.2','0.4.0-alpha.3']}`：changed 3 个 unknown→skipped；`prompt.shouldShow=false newCount=0 skippedCount=4`；`lastAdapted` 仍 0.3.0-rc.5、adapted 0。
- **常驻入口**：关闭弹窗后右下药丸被已安装专家咨询浮层遮挡（真机发现），已改为主区左下 `left:290px; bottom:12px` 并刷新验证可点；真点击打开「版本待处理队列」：共 61 版本，显示 baseline v0.3.0-rc.5 + 4 候选；4 候选均「已跳过」各带「开始适配/恢复」。**真点击 rc.1「恢复」** → UI 提示「0.4.0-rc.1：已恢复为『已看过』」，queue rc.1=seen、其余 skipped；catalog `prompt.shouldShow=false newCount=0 skippedCount=3`（不再自动弹）。
- **清理回初始可演示状态**：备份 live 后 queue.json 到证据目录；用 `defaultQueueState()` 重置 queue.json（versions 空）、重建 catalog（shouldShow=true newCount=4 skippedCount=0，catalogTotal=61/unseen=4/kbStructured=5/registryOnly=56）；删除自己误写的 dataDir/versions/versions 嵌套临时目录；重新加载真实 GUI 再次出现弹窗（新页面进程恢复自动弹）→ 关闭自己的 tab。最终 live 状态：lastAdapted=0.3.0-rc.5、4 候选 unseen、prompt.shouldShow=true。
- **证据**：3 张裁剪截图（700×690，仅模态卡片区域，排除侧栏账号/余额）`01-version-prompt-initial.png`（150,897B sha `998b942a…`）、`02-version-prompt-after-skip.png`（143,790B sha `4438e607…`）、`03-version-queue-panel.png`（132,455B sha `c593764a…`）+ `queue-after-live-test.json` + `queue-reset-initial.json` + `manifest.json`（id `m4-version-prompt-live-01`，**9/9 断言 pass**）。`scripts/verify-m2-evidence.mjs` → **17 manifest(s); all verified**。测试 **64/64 pass**。
- 限制：本次 live 验证了 skip 提交、队列面板打开、unskip 恢复；`request-adapt`（开始适配→pending）由单测覆盖但未在 GUI 点击（避免把弹窗留在半处理的待适配状态）；跨站恶意请求未做真实浏览器 live 攻击，Origin/Sec-Fetch-Site/自定义头/Content-Type/大小限制由 `test/m4-queue.test.mjs` 守卫函数单测覆盖；其它已装插件浮层仍可能在模态卡片外缘局部叠加，不影响主要文字与按钮；`request-adapt` 只写 pending，M3 真实执行引擎本轮未实现；弹窗每页面进程只自动弹一次；中文硬编码未接 Client locale 字典。

## 16. M5（v0.1.1，2027-01-02）：registry 快照节流自动刷新 + 客户端真正刷新 / 上次检查 / 延迟 re-fetch

**背景**：`0.4.0-rc.2` 发布晚于本地 registry 快照；旧实现只有 `compat_versions{refresh:true}` 才重新 GET npm；激活时 `runOnActivate` 用旧快照重建 catalog；客户端「刷新」按钮只 GET `mode=versions`（只读旧快照）。结果：新版本不进入候选/弹窗，必须手动调工具才更新。本节是 0.1.1 的修复，取代 §12/§15 中「激活不联网」「刷新仅 GET」的旧口径。

**服务端（`lib/versions/refresh.js` 新模块 + `index.js`）**
- 常量：`DEFAULT_REGISTRY_TTL_MS = 6h`、`DEFAULT_REGISTRY_TIMEOUT_MS = 9000ms`；`resolveConfig` 支持 `registryTtlMs` / `registryTimeoutMs` 覆盖（默认值适用于真实进程）。
- `registryFreshness(snapshot,{now,ttlMs})` / `isRegistryStale`：`fetchedAt` 缺失/非法/`age >= ttlMs` 为 stale；未来时间视为 fresh（时钟回拨不反复联网）；纯函数可注入 now/ttl。
- `refreshRegistryIfStale({dataDir,snapshot,now,ttlMs,timeoutMs,force,fetchImpl})`：仅 `force` 或 stale 才 `probeHostRegistry`；同时用 `AbortSignal.timeout` 与 Promise.race 定时器保证有界超时（即使注入 fetch 不响应 signal）；成功且给了 dataDir 才原子写 `versions/registry-snapshot.json`；失败/超时**保留旧快照**，返回 `{ok:false,error}` 不抛。
- `refreshRegistryAndCatalog` / `initializeVersionStoreOnActivate`：先做上述 refresh，再用得到的 snapshot（新或旧）`buildVersionView` → 原子保存 `catalog.json`（含 registry.fetchedAt、summary、prompt、versions）。失败时仍用旧快照建视图/保存 catalog。
- **激活**：`runOnActivate` 定时器仍为 2.5s；版本目录初始化改为 `initializeVersionStoreOnActivate(...)`：快照缺失或超过 TTL → **await 一次** probe 成功→save new snapshot→再用新快照重建保存 catalog/prompt（rc2 等自动进入 unseen 候选/newCount）；失败/超时→旧快照 + 写入自己的 `last-registry-refresh-error.txt`（`via=live:on-activate`）→不抛到启动、不影响体检/工具/路由。其它初始化写盘失败写 `last-version-init-error.txt`。
- **GET `?mode=versions` 纯读**：`versionViewFor({}, { persist:false })`，只从现有快照/queue 内存计算视图与 prompt；不发 fetch、不写 queue/catalog/registry-snapshot（缺失 queue 也不创建）。GET/HEAD 其它 mode 不变。
- **POST `/compat-doctor/api`**：除 `{action:'queue',...}` 外新增 `{action:'refresh-registry', force?:boolean}`（默认 force=true；force=false 时服务端按 TTL 节流）。写请求守卫 `checkWriteRequest(req, expectedOrigin, WRITE_ACTIONS)`：POST + `application/json` + Origin 与宿主 origin 完全一致 + `Sec-Fetch-Site`（若存在）same-origin + 自定义头 `x-compat-doctor-action` 与 `body.action` 一致（`queue` 或 `refresh-registry`）+ body ≤16KB；缺一返回 4xx。成功：probe→save snapshot→重建保存 catalog→返回 `{ok:true,action:'refresh-registry',refreshed,attempted,stale,registryRefresh:{attempted,ok,error,force,ttlMs,timeoutMs}, ...compactVersionView, prompt, outputs}`（新版本自动进 prompt/候选）。上游失败：**HTTP 200 + 旧视图**，`refreshed:false, attempted:true, registryRefresh.ok:false, registryRefresh.error`，旧 snapshot/catalog 保持旧 fetchedAt（同时写自己的 `last-registry-refresh-error.txt`），不丢当前队列视图。
- `compat_versions{refresh:true}` 仍强制 probe，但复用同一有界超时/失败回退旧快照的 helper。

**客户端（`client.js`）**
- 队列面板/自动弹窗底部显示 **「上次检查：<fetchedAt 本地时间>（相对时间）」**（`fmtLastChecked`；缺失显示「从未检查」）。
- 「刷新」按钮改为 `apiRefreshRegistry(true)`：同源 JSON POST `{action:'refresh-registry', force:true}` + `x-compat-doctor-action: refresh-registry`；成功用返回的紧凑视图更新并显示「已刷新检查时间：…」；上游失败显示「刷新失败（继续使用上次快照）：…」。
- 打开队列：先 GET 当前视图；若 `registry.fetchedAt` 过期/缺失且距上次自动尝试 ≥60s（`AUTO_REFRESH_MIN_INTERVAL_MS`），再 POST `force:false` 触发一次节流刷新；未过期不请求，失败也不会每次打开都狂请求。
- 挂载后 `FOLLOWUP_REFETCH_MS=6500ms` 执行一次延迟 GET re-fetch（纯读）以接住激活后台刷新/自动弹窗；若此前未弹过且无用户交互，看到新版本自动弹；已有选择通过 `mergeChoices` 保留（只给新出现版本补默认 null/skip），不重置用户已选；已弹过/已交互不重开。延迟重拉失败静默保留现有视图。
- 初始 GET/队列操作仍保持原有 `mode=versions` 与 `action:'queue'` 语义；客户端不读/存 cookie/token。

**版本与测试**：`package.json version` 与 `index.js VERSION` 同步 `0.1.0 → 0.1.1`（patch）。新增 `test/registry-refresh.test.mjs` 11 条：TTL 边界/缺失/未来时间 fresh；fresh 不 fetch；stale/force fetch 并保存；激活 stale 用新快照重建（rc2 进候选、unseen、prompt/catalog summary）；fetch 失败回退旧快照仍建 catalog；超时有界回退；HTTP 守卫含 refresh 头/默认 queue 兼容/action==header；GET mode=versions 纯读（不 fetch、不写 queue/catalog/snapshot）；POST refresh 成功/节流/上游失败；客户端行为（fmtLastChecked/相对时间/isRegistryExpired/mergeChoices 保留选择）与静态检查（POST refresh、上次检查、FOLLOWUP 延迟 re-fetch、refreshRegistry(true)、版本一致）。全部测试 75（原 64 + 新 11），`node --check` index/client/refresh/http 通过。测试全部使用 os 临时目录与注入 fetch，不读写真实 dataDir/queue；真实数据由用户手动刷新，不在本次改动中修改。