# M3 离线准备清单：16 个自有插件 × DSH 0.4.0-rc.1（T2 窗口期间；未启动任何 0.4 实例）

生成时间：2026-12-29T15:12Z（Asia 23:12）｜基线 commit `7393b1e`｜目标版本 **仅 0.4.0-rc.1**
状态：**准备完成，等待 T2 验收归还窗口后开工**；T1 已停机（3096 无监听）；本轮未启动/重启任何 0.4 实例，未改任何真实插件 main 工作树/profile。

## 1. 冻结范围（16 个 wth373737 自有插件）

依据 T1 靶子旧版基线（见 `docs/m3-target-0.4.0-rc.1/REPORT.md`、`classification.json`）：

| 类别 | 插件（旧版本） |
|---|---|
| T1 被旧 engines 版本门 skipped（12） | `@local/dsh-plugin-compat-doctor@0.1.0`、`@local/dsh-prompt-studio@0.1.1`、`@local/dsh-ui-spacing@0.1.0`、`dsh-chat-lite@0.11.3`、`dsh-engineering-team@0.3.0`、`dsh-plugin-chat-export@0.2.0`、`dsh-plugin-context-layers@0.5.0`、`dsh-plugin-cookie-whitelist@1.1.1`、`dsh-plugin-explainer@0.1.0`、`dsh-plugin-resource-guard@0.6.1`、`dsh-plugin-sandbox-mode@0.1.4`、`dsh-video-localmodel@0.1.2` |
| T1 无版本门、旧版直接 active（4，需补 engines + 验证） | `@local/dsh-expert-consult@0.1.1`、`@local/windows-desktop-consent@0.1.0`、`dsh-plugin-mail-triage@1.0.2`、`dsh-plugin-ollama-bridge@0.2.2` |

第三方（dshmarket、wallpaper-engine、@linxin666/* 等）**只报告不改**；未做未选版本。

## 2. 版本分支 / worktree 准备（已完成，main 工作树未动）

统一约定：
- **分支名（每个插件自己的仓库）**：`dsh-0.4.0-rc.1`（从各仓库当前 main/master HEAD 拉出；不动 main/master）。
- **工作树根**：`I:\agent\m3-worktrees\0.4.0-rc.1\<slug>`（Git worktree 或独立 clone/快照；不在 main 目录内）。
- 未提交的 main 工作树改动（旧 0.3 engines 等）**原样保留未碰**；version 分支从 clean HEAD 开始，避免把旧 main 的未提交改动带入 0.4 版本。

| # | 插件 | 原仓库根 / 分支 | 原 HEAD（base） | 0.4 工作树（本地） | 分支状态 |
|---|---|---|---|---|---|
| 1 | `@local/dsh-plugin-compat-doctor` | `I:/agent统筹规划/023/dsh-plugin-compat-doctor` main | `7393b1e` | `I:/agent/m3-worktrees/0.4.0-rc.1/dsh-plugin-compat-doctor` | worktree `dsh-0.4.0-rc.1` 已建 |
| 2 | `@local/dsh-prompt-studio` | `I:/agent统筹规划/018/dsh-prompt-studio` main | `a618dc8` | `.../0.4.0-rc.1/dsh-prompt-studio` | worktree 已建 |
| 3 | `dsh-plugin-context-layers` | git root `I:/agent统筹规划/014` main（插件子目录 `dsh-plugin-context-layers/`） | `11414a8` | `.../0.4.0-rc.1/dsh-plugin-context-layers/dsh-plugin-context-layers` | worktree 已建（根仓库含 README） |
| 4 | `dsh-engineering-team` | `I:/agent统筹规划/013/plugin` main | `a8492f3` | `.../0.4.0-rc.1/dsh-engineering-team` | worktree 已建 |
| 5 | `dsh-plugin-explainer` | `I:/agent统筹规划/015/dsh-plugin-explainer` **master** | `b72c875` | `.../0.4.0-rc.1/dsh-plugin-explainer` | worktree 已建（从 master HEAD） |
| 6 | `dsh-chat-lite` | `I:/agent统筹规划/日常交流/测试/dsh-chat-lite` main | `442e511` | `.../0.4.0-rc.1/dsh-chat-lite` | worktree 已建 |
| 7 | `dsh-plugin-cookie-whitelist` | `E:/agent7/dsh-plugin-cookie-whitelist` main（git 需 `-c safe.directory=...`） | `7bf4df6` | `.../0.4.0-rc.1/dsh-plugin-cookie-whitelist` | worktree 已建（已用 safe.directory override） |
| 8 | `dsh-plugin-chat-export` | `E:/agent6/chat-export` main | `98ff39e` | `.../0.4.0-rc.1/dsh-plugin-chat-export` | worktree 已建 |
| 9 | `dsh-plugin-resource-guard` | `I:/agent/dsh-plugins/dsh-resource-guard` main | `1778b30` | `.../0.4.0-rc.1/dsh-resource-guard` | worktree 已建 |
| 10 | `dsh-plugin-sandbox-mode` | `I:/agent8/sandbox-mode` main | `c9fb6ab` | `.../0.4.0-rc.1/dsh-plugin-sandbox-mode` | worktree 已建 |
| 11 | `dsh-video-localmodel` | `I:/agent10/dsh-video-localmodel` main | `f4a985b` | `.../0.4.0-rc.1/dsh-video-localmodel` | worktree 已建 |
| 12 | `dsh-plugin-ollama-bridge` | git-only（无本地镜像） | 新 clone main `c861a55` | `.../0.4.0-rc.1/dsh-plugin-ollama-bridge` | 已 clone，新建并切到 `dsh-0.4.0-rc.1` |
| 13 | `dsh-plugin-mail-triage` | git-only（无本地镜像） | 新 clone main `fd2b8d0` | `.../0.4.0-rc.1/dsh-plugin-mail-triage` | 已 clone，新建并切到 `dsh-0.4.0-rc.1` |
| 14 | `@local/dsh-expert-consult` | `I:/agent统筹规划/009/dsh-expert-consult` **非 git 仓库**、无 GitHub remote | — | `.../0.4.0-rc.1/_local-only-snapshots/dsh-expert-consult` | 快照副本（非 git）；**blocker：无分支/tag/push 去处** |
| 15 | `@local/dsh-ui-spacing` | `I:/agent统筹规划/016/dsh-ui-spacing` **非 git 仓库**、无 GitHub remote | — | `.../0.4.0-rc.1/_local-only-snapshots/dsh-ui-spacing` | 快照副本（非 git）；**同上 blocker** |
| 16 | `@local/windows-desktop-consent` | `I:/agent/plugins/windows-desktop-consent` **非 git 仓库**、无 GitHub remote | — | `.../0.4.0-rc.1/_local-only-snapshots/windows-desktop-consent` | 快照副本（非 git）；**同上 blocker** |

- worktree 创建均 exit=0；两个 git-only 用 GitHub `https://github.com/wth373737/<name>.git` 完整 clone 后 `git switch -c dsh-0.4.0-rc.1`。
- 3 个非 git @local 插件（expert-consult/ui-spacing/windows-desktop-consent）在 GitHub 上也无对应仓库；在 `gh repo list wth373737` 确认不存在。它们可在快照上做 0.4 代码/验证，但**无法 commit/tag/push**；需 leader/用户决定：是否新建 GitHub 仓库发布，或接受仅本地交付（不伪造 branch/tag/commit）。
- 原 main 工作树有未提交改动仅见旧 engines/README 等（例如 prompt-studio package.json、context-layers README/package.json、explainer package.json、chat-lite package.json+patch、chat-export package.json、resource-guard package.json、sandbox-mode package.json、video-localmodel package.json）。**本次未暂存/提交/丢弃它们**；0.4 分支以 clean HEAD 为准，最终 engines 会在 0.4 分支明确更新。

## 3. 版本策略 / tag 方案（草案；最终按实际 diff 确定）

- **对应关系**：一个 DSH 版本 ↔ 该仓库的单独插件版本分支/标签；旧版本保留在 main/master+旧 tag，不强行在 0.3 运行新代码。仅产出 `0.4.0-rc.1` 对应版本，不做其他版本。
- **engines.dsh（所有 16 个 0.4 分支，实测通过后才最终生效）**：`>=0.4.0-rc.1 <0.5.0-0`（0.4 目标线内；分支上替换旧 `>=0.2.2…`/`>=0.3.0… <0.4.0-0`）。不在 main 上放宽。
- **版本号**：若 0.4 适配包含运行时代码/清单变更（expected 多数）→ **minor +1，patch=0**；若实测仅需 engines/README/CHANGELOG 元数据变更 → **patch +1**。最终 bump 以实际 diff 为准并在提交信息记录。
- **Tag（每个通过 live 验证的插件独立仓库）**：轻量/附注 tag 两个：`v<newVersion>`（插件版本）与 `dsh-0.4.0-rc.1`（能看出对应 DSH 版本）；tag 指向 0.4 分支验证通过的 commit；**只在验证通过后创建/push**，不提前打 tag。
- **草案映射（tentative；非最终承诺）**：

| 插件 | base version（worktree HEAD） | 预计 0.4 版本 | 预计 bump 类型 | 草案 engines.dsh（0.4 branch） |
|---|---|---|---|---|
| @local/dsh-plugin-compat-doctor | 0.1.0 | **0.2.0** | minor（自举适配） | >=0.4.0-rc.1 <0.5.0-0 |
| @local/dsh-prompt-studio | 0.1.1 | 0.2.0 | minor | >=0.4.0-rc.1 <0.5.0-0 |
| dsh-plugin-context-layers | 0.5.0 | 0.6.0 | minor | >=0.4.0-rc.1 <0.5.0-0 |
| dsh-engineering-team | 0.3.0 | 0.4.0 | minor | >=0.4.0-rc.1 <0.5.0-0 |
| dsh-plugin-explainer | 0.1.0 | 0.2.0 | minor | >=0.4.0-rc.1 <0.5.0-0 |
| dsh-chat-lite | 0.11.3 | 0.12.0 | minor（含1处codemod候选） | >=0.4.0-rc.1 <0.5.0-0 |
| dsh-plugin-cookie-whitelist | 1.1.1 | 1.2.0 | minor | >=0.4.0-rc.1 <0.5.0-0 |
| dsh-plugin-chat-export | 0.2.0 | 0.3.0 | minor | >=0.4.0-rc.1 <0.5.0-0 |
| dsh-plugin-resource-guard | 0.6.1 | 0.7.0 | minor | >=0.4.0-rc.1 <0.5.0-0 |
| dsh-plugin-sandbox-mode | 0.1.4 | 0.2.0 | minor | >=0.4.0-rc.1 <0.5.0-0 |
| dsh-video-localmodel | 0.1.2 | 0.2.0 | minor | >=0.4.0-rc.1 <0.5.0-0 |
| dsh-plugin-ollama-bridge | 0.2.2 | 0.3.0 | minor | >=0.4.0-rc.1 <0.5.0-0 |
| dsh-plugin-mail-triage | 1.0.2 | 1.1.0 | minor | >=0.4.0-rc.1 <0.5.0-0 |
| @local/dsh-expert-consult | 0.1.1 | 0.1.2（暂定） | 预计 patch（仅元数据；若 live 需改代码则 minor→0.2.0） | >=0.4.0-rc.1 <0.5.0-0 |
| @local/dsh-ui-spacing | 0.1.0 | 0.1.1（暂定） | 预计 patch（仅元数据） | >=0.4.0-rc.1 <0.5.0-0 |
| @local/windows-desktop-consent | 0.1.0 | 0.1.1（暂定） | 预计 patch（仅元数据） | >=0.4.0-rc.1 <0.5.0-0 |

### 3.1 给 4 个无门禁插件的 engines 补丁草案（只在 0.4 分支/快照最终写入；main 不动）
```json
// @local/dsh-expert-consult  package.json → engines
"engines": { "dsh": ">=0.4.0-rc.1 <0.5.0-0" }
// @local/windows-desktop-consent
"engines": { "dsh": ">=0.4.0-rc.1 <0.5.0-0" }
// dsh-plugin-ollama-bridge
"engines": { "dsh": ">=0.4.0-rc.1 <0.5.0-0" }
// dsh-plugin-mail-triage
"engines": { "dsh": ">=0.4.0-rc.1 <0.5.0-0" }
```
- 这四个 base HEAD package.json **目前都没有 engines.dsh**（expert-consult 0.1.1 / windows-consent 0.1.0 / ollama-bridge 0.2.2 / mail-triage 1.0.2）；T1 中它们无门禁直接 active，仅说明旧版注册未报错，不代表 0.4 API 全部兼容；须 live 验证后再定稿并 bump（预计 minor，因为可能需代码适配）。
- 说明：`@local/dsh-expert-consult` 在 T1 用了无 engines 的旧版 0.1.1 active；给 0.4 分支加 engines 应严格收窄为 0.4 线，避免 0.3 profile 误用新分支。

## 4. 0.4.0-rc.1 28 条指南 × 16 插件离线计划核对（只读；工具范围诚实说明）

脚本 `scripts/m3-plan-worktrees.mjs` 对 16 个工作树/快照扫描（maxFiles 300），结果存 `docs/m3-adaptation-plan-0.4.0-rc.1/plan.json`；**只读，未写任何插件文件**。

- **机械 codemod 候选（全部插件合计 1 处）**：`dsh-chat-lite` `client.js:2675` `'remote.workspaceFiles'` → `'remote:workspaceFiles'`（guide `cordis-associate-colon`，源 `upgrade-guide/README.md#L40`；低-中风险）。
- 其余 15 个插件在本引擎三规则（ctx.on/once EventOptions 对象、带引号关联服务键 `.`→`:`、timer→std:timer/ctx.std.timer）下**无确定命中**；`manualReview` 0、`uncertain` 0（已修正引擎把箭头 listener 参数逗号误判为第三参数的问题；另 `lib/checks/readiness.js` 的正则字典字符串不算真实调用，自适配扫描跳过该文件；两处修正后 64/64 tests 仍 pass）。
- **重要限制**：这只证明「28 条指南中已机械化的 3 条规则」的命中，不等于 0.4 兼容通过。其余 25 条指南含高风险/跨文件/API 语义变化（如 agentCarrier→scopeTarget、agentLoop.create→agents.create、parentAgentOptionsForDelegation、MessageSourceMap、Fiber task/signal、压缩策略/checkpoint、React19/slots/theme、工具注册/native/PTC 声明、storage v3、workspaceFiles/controller 等），现有 codemod 未自动改；**须以 0.4 靶子真实启动 + 激活 + 工具/路由/Client/M2 UI 场景逐插件验收为准**，遇到失败或不明确处停下报告，不猜改。

### 4.1 逐插件重点风险/验证提示（T2 归还后开工用）
| 插件 | 运行形态（旧） | 0.4 初判需重点验证 |
|---|---|---|
| **@local/dsh-plugin-compat-doctor**（优先自举） | Host 工具 8 个 + GET/POST 路由 + client.js shell.overlay；T1 skipped | 无机械 codemod；在 0.4 靶子 active 后验：tools 在工具面、GET/POST 路由（含新 queue action 的 Origin/Sec-Fetch-Site/自定义头）、client overlay 真实渲染（0.4 React/slots CSS 变量）、M1/M2/M4 单测+只读场景；若 0.4 tools/webServer/client manifest API 有变，按失败点最小修；自举完成才作为其他插件验证工具。 |
| prompt-studio | client settings.section + configEditor/text | 0.4 settings slot/React19/theme 风险；活 active、panel 渲染、工具/路由如有；只读不保存 persona。 |
| context-layers | ctx.on('session/event', arrow)（2 参正常）；设置面板/摘要 | 0.4 checkpoint/压缩/模型调用 API 变化；先验激活+设置只读面板，补写模型回合需授权。 |
| engineering-team | Host 工具/team hooks `tools/pre-execute`；settings | 指南涉及 agent loop/subagent/tool registry 等；需 live 验 active/tools/路由与只读编制设置页；不可自动猜改。 |
| explainer | client 右侧栏 tab + 读取会话日志 | 0.4 React19/slots/sidePanelActivities 等前端变化；验 tab 渲染/焦点/输入区只读场景。 |
| chat-lite | client 大模块；含 1 处 `remote.workspaceFiles` | 应用关联服务键 codemod；验 client 入表/渲染、remote 服务可解析；只读闲聊列表。 |
| cookie-whitelist | Host 路由/WS + settings | 验 active、settings 只读页、扩展路由（不点令牌/改名单）。 |
| chat-export | settings + 导入/导出/路由 | 验 active/settings 只读页；写/导入不自动做。 |
| resource-guard | `tools/pre-execute`/`post-execute` hooks | 0.4 tools hooks/预算门禁接口变化；验 active、阈值设置只读、工具调用门禁仍工作。 |
| sandbox-mode | tools/result 等 hooks | 验 active、hooks 语义、UI（如适用）。 |
| video-localmodel | Host 工具/路由 | 验 active/tools/路由只读；重模型不主动跑。 |
| ollama-bridge | Host 工具（T1 无门禁 active） | 补 engines；验 active/tools；不实际调用本地模型除非授权。 |
| mail-triage | Host 工具/路由（T1 active） | 补 engines；验 active/tools/路由；不动真实邮箱。 |
| expert-consult | Host hooks/llm/stream/settings；T1 无门禁 active | 补 engines；验 active/settings 只读数值区；不启动 27B。 |
| ui-spacing | 纯 client decor；T1 skipped | 补 engines/元数据即可（预计）；验 client 入表/无报错。 |
| windows-desktop-consent | Host hooks；T1 无门禁 active | 补 engines；验 active/hooks 最小验证。 |

## 5. 真实适配执行设计（与 `docs/DESIGN.md` §11 同步）

**阶段 A：准备（本文件）→ B：分支适配 → C：靶子验证 → D：版本化提交 → E：状态写回/报告**

1. **触发/准入**：仅队列 pending 且用户选中的 `0.4.0-rc.1`；仅自有 16 插件；第三方只报告。
2. **工作区隔离**：每插件只在其 `dsh-0.4.0-rc.1` 工作树（或 clone/快照）改动；不动 main/master、不动真实 0.3 profile/工作树；所有 live 测试只在独立 DSH_HOME 靶子（T1 home 可复用）且任何时刻最多一个 0.4 实例。
3. **备份**：动任何工作树前生成 `backup/<timestamp>-<plugin>-0.4.0-rc.1/`（文件路径+sha256 清单；放本插件数据目录/本地证据，不入公开库）；工作树 clean 状态+HEAD 记录到 journal。
4. **真实 apply**：只对 plan 中 auto=true 且审查过的机械 codemod 自动应用；manual/uncertain 停下报告；每次变更保留 diff（`git diff` / `docs` 外本地证据），不手改第三方、不安装 0.4 到真身。为每个通过插件更新 package.json：version/new engines、README/CHANGELOG 加「适配 DSH 0.4.0-rc.1」。
5. **靶子安装/验证**：靶子 profile 指向版本工作树（link/file 或隔离复制；不污染真身）；重启靶子（一次一个）后验：`pluginManager/listPlugins` active（目标插件行）、Client 入表（compat_check/实时 client graph 或页面无错）、工具面存在、路由按预期鉴权/响应、M2 真实 UI 场景（0.4 适配后的只读场景脚本/手工）截图+manifest 只本地；自测通过后提交**测试部（dept-test）独立验收**，执行部不替测试部下最终结论。
6. **停机/窗口**：每轮靶子用后停进程树、确认端口无监听、保留 home/脱敏日志；绝不并发两个 0.4。
7. **失败/回滚**：任一验证失败→保留日志/diff→`git restore`/丢弃工作树内改动或还原备份（按 sha 校验）；靶子不污染真身；队列不写 adapted；状态记 `failed` 并写明原因/阻断项；S0/启动阻断立即单独上报用户。
8. **版本化提交（仅通过验证的插件）**：在其版本工作树 commit（信息含 "适配 DSH 0.4.0-rc.1"+摘要）；push **仅** `dsh-0.4.0-rc.1` 分支到该插件 GitHub 仓库（不 push main）；创建并 push tags `v<newVersion>` 与 `dsh-0.4.0-rc.1`（tag 指向已验收 commit）；不 force push；不自动提交第三方；3 个无 git 插件待用户决定新建仓库或仅本地交付。
9. **证据写回/队列**：仅在目标版本全部/逐插件验收通过后把 `0.4.0-rc.1` 更新为 adapted（记录每插件版本/commit/tag/证据路径/验收人），写 `$DSH_HOME/dsh-plugin-compat-doctor/` 自己的数据；失败保持 failed 不推进 lastAdapted；真实 0.3 运行环境不升级。
10. **用户报告**：每轮：目标版本、旧版启动阻断、逐插件旧→新版本+commit/tag、测试证据与测试部结论、不确定/需决定项、下一步。

## 6. 需要 leader 确认 / 待决定

1. **3 个无 git 插件**（`@local/dsh-expert-consult`、`@local/dsh-ui-spacing`、`@local/windows-desktop-consent`）：本地无 `.git`、GitHub 也无对应仓库 → 是否新建 GitHub 仓库并发布 0.4 版本？还是接受仅本地快照交付（无 commit/tag/push）？我不擅自创建公开仓库。
2. **原 main 工作树未提交改动**：保留不动（当前 0.3 用户可用），0.4 分支从 clean HEAD 出发；若需把某些未提交 README/engines 改动也并入 0.4 分支，请告知。
3. 版本策略：minor bump 代码改动 / patch bump 仅元数据 + tags `v<newVersion>` + `dsh-0.4.0-rc.1` 是否按本方案执行；compat-doctor 自举优先为第一块。
4. 是否新开执行者分线（team_hire 待批）：建议 T2 归还后先由我自举 compat-doctor（靶子工具/验证依赖它），随后可按插件组并行离线准备版本分支/代码（但靶子 live 验证仍串行、一次一个 0.4）；如需我提交具体岗位可告知。
