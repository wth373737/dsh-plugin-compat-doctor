# M2：真实环境「使用 + 截图」场景清单与首批结果

> 口径（leader 2026-12-29 决定）：必须真实环境真实界面/真实使用；先做清单 + 1–2 个跑通的真实场景截图，再复制到其余插件。截图与交互优先真实 DSH 桌面客户端；若桌面自动化不可用/被拒，则用**真实 DSH Web GUI 的已认证会话**（真浏览器，复用当前已登录会话；token/cookie 绝不进报告/截图/仓库），并在报告写明客户端类型。不得用静态 mock 或仅工具输出冒充截图。业务层尽量走真实 agent 回合或真实 UI 点击并断言业务结果；每图带 plugin/scenario/version/time + 断言。若被拒/不可用，如实记 blocked 并换下一个。
>
> 证据文件（截图 + manifest + 业务数据摘录）为**本机审计产物**：`docs/m2-evidence/`（`.gitignore` 排除，不推送公开仓库）；公开仓库保留本方法/清单文档与 `scripts/verify-m2-evidence.mjs` 自校验脚本。

## 1. 客户端路径（实测结论）

| 路径 | 结果 | 说明 |
|---|---|---|
| CUA 桌面客户端（`D:\DeepseekHarness\DeepSeek Harness.exe`） | **blocked（授权超时）** | 我读完了 computer-use skill，`cua.getCapabilities()` 正常（Windows、sessionLocked=false、systemInput=false、window 键盘）；`cua.getApp(DeepSeek Harness.exe)` 报 `APP_APPROVAL_UNAVAILABLE`（委派任务不能弹应用授权）。leader 在 root 会话按流程调用 `cua.getApp`，用户未在时限内响应 → `APP_ACCESS_TIMED_OUT`，access 未授予。按规则未再重试该应用。 |
| **真实 DSH Web GUI（已认证会话，真浏览器插件）** | **可用（首批证据采用）** | 本会话的 `browser_*` 插件打开 `http://127.0.0.1:54990/`（真实桌面 DSH 实例的本地 Web GUI）直接进入**已登录的真实会话**（页面可见工作区、会话列表、设置、提示词工坊、上下文视图等）。全程只读页面；未读取/导出/写入 cookie/token 值；截图裁剪后存本地。 |

结论：M2 首批证据使用**真实 DSH Web GUI（桌面实例的本地 Web 前端 + 真实已认证会话），在真实浏览器中操作与截图**；不是桌面原生窗口截图、不是 mock、不是纯工具输出。

## 2. 已装 bundle 清单（39 个，来自 live 体检 `latest.json`）与场景矩阵

已装（按来源）：官方 install-provided 9+；registry 10：`@linxin666/dsh-web-all 0.4.36`、`dshmarket 1.88.1`、`dsh-plugin-wallpaper-engine 1.5.4`、`dsh-univer-office 0.8.3`、`dsh-disk-cleaner 1.6.14`、`ds-harness-remote 0.6.10`、`dsh-notify-me 1.28.11`、`dsh-cookie-cleaner 0.8.3`、`dsh-github-flow 0.9.0`、`dsh-windows-mcp 0.2.20`；git 3：`dsh-preset-switcher 0.1.5`、`dsh-plugin-ollama-bridge 0.2.1`、`dsh-plugin-mail-triage 1.0.1`；link 14：`dsh-plugin-cookie-whitelist 1.1.1`、`dsh-plugin-sandbox-mode 0.1.4`、`dsh-video-localmodel 0.1.2`、`dsh-plugin-chat-export 0.2.0`、`dsh-chat-lite 0.11.3`、`dsh-engineering-team 0.3.0`、`@local/windows-desktop-consent 0.1.0`、`@local/dsh-prompt-studio 0.1.1`、`@local/dsh-ui-spacing 0.1.0`、`dsh-plugin-resource-guard 0.6.1`、`@local/dsh-expert-consult 0.1.1`、`@local/dsh-plugin-compat-doctor 0.1.0`（+官方实验 bundle 等）。

**首批重点（自研/本地 link 插件，优先；只做安全只读或低风险交互）**

| # | 插件（版本） | 真实使用场景（最小但真实） | 界面/入口 | 业务断言 | 状态 |
|---|---|---|---|---|---|
| 1 | `@local/dsh-prompt-studio` 0.1.1 | 设置 → 提示词工坊，查看 `standard` 预设的渲染后系统提示词、分节、上下文/工具计数 | settings.section → 提示词工坊（navCell） | 分节 30 · 上下文 10 · 工具 247；preset=standard；提示词 tab selected；可见 harness:identity / deployment:persona-prefix[persona] / tool:* 分节；数据来自宿主 `/prompt-studio/api`（presets/prompt） | **PASS**（06:57:45Z，截图+manifest） |
| 2 | `dsh-plugin-context-layers` 0.5.0 | 真实历史会话（workspace 013「DSH插件可行性与方案分析」）→ 会话视图「上下文」→ 查看分层目录、压缩标记、加载量计量 | conversation.view → 上下文 tab | 已加载 488.4k / 阈值 524.3k / 剩余 35.9k；显示已压缩 (37)；回合 16-23 · 203.9k tok；#22 102.0k 压缩节点（用户33·模型31·工具94）；与磁盘 `index.json` 逐项一致（units 63、shadowed 37、visible 26、loadedTokens 488366、thresholdTokens 524288、remaining 35922、unit22 tokens 101971 checkpoint=true、chapter[2] tokens 203942） | **PASS**（06:59:09Z，截图+manifest+业务断言 11 条） |
| 3 | `dsh-engineering-team` 0.3.0 | 打开编制系统面板 / 真实 `team_status` 业务查询；核对团队/职位/边状态 | 设置→编制系统 或 `team_status` | 面板渲染与 `team_status` 返回一致（职位、会话、未读） | planned（下一批） |
| 4 | `dsh-chat-lite` 0.11.3 | 打开「闲聊」页（侧栏 闲聊）发/看一条真实消息或只读查看已有对话 | 侧栏 → 闲聊（全局面板） | 页面真实渲染、消息列表、可交互；不冒用账号发消息（先只读/本地测试） | planned |
| 5 | `dsh-plugin-explainer` 0.1.0 | 触发 explainer 视图/面板（只读解释当前会话） | 会话视图/侧栏入口 | 渲染条目与来源会话一致 | planned |
| 6 | `dsh-plugin-cookie-whitelist` 1.1.1 | 设置 → Cookie 白名单 面板只读查看 | 设置 navCell（已见可见） | 列表/状态渲染正常 | planned |
| 7 | `dsh-plugin-chat-export` 0.2.0 | 设置 → 群聊导出 面板只读查看 | 设置 navCell（已见可见） | 导出面板/状态渲染正常（不执行导出写文件） | planned |
| 8 | `@local/dsh-expert-consult` 0.1.1 | 设置 → 专家咨询页/浮动状态只读 | 设置 navCell（已见可见）；会话中浮动条可见 | 配置读取/状态渲染正常 | planned |
| 9 | `dsh-plugin-resource-guard` 0.6.1 | 设置 → 资源门禁 面板只读；真实调用已被该插件估算/限制（本任务多轮调用已真实经过） | 设置 navCell（已见可见） | 面板预算/黑白名单渲染 | planned |
| 10 | `@local/dsh-ui-spacing` 0.1.0 | 真实界面间距/密度视觉回归截图（像素级布局断言） | 全局 UI | 间距变量生效、关键控件不重叠 | planned |
| 11 | `@local/dsh-plugin-compat-doctor` 0.1.0 | `compat_versions` 工具只读调用 + 设置/面板入口（若有） | agent 工具（无 client UI） | 工具返回/落盘（见 README §12） | M1 live 已验（非截图场景） |
| 12 | 其余官方/registry/git 插件（disk-cleaner、mail-triage、ollama-bridge、windows-mcp、preset-switcher、sandbox-mode、video-localmodel、windows-desktop-consent…） | 按风险选择只读面板或真实低风险调用；涉及删除/发邮件/外部模型/改系统权限的只做只读或记 blocked | — | — | backlog（风险分级后） |

> 只做「看/读/切换视图」优先；涉及保存、发送、删除、安装、授权、外部模型的步骤不在首批执行。

## 3. 首批结果（均 PASS；证据在本地 `docs/m2-evidence/`，已 `.gitignore`）

### 3.1 `@local/dsh-prompt-studio` 0.1.1 — 设置 → 提示词工坊（standard）

- **时间/客户端**：2026-12-29T06:57:45Z；真实 DSH Web GUI（`http://127.0.0.1:54990`，真实已登录会话，真实浏览器插件）。
- **证据**：`docs/m2-evidence/dsh-prompt-studio/01-settings-prompt-studio-standard.png`（824×752，300,115 B，sha256 `e0629408…33fd10`）+ `manifest.json`。
- **操作**：账号菜单 → 设置 → 提示词工坊（真实点击，7 次 UI 交互）；保持 提示词 tab；截图。
- **断言（7 条 UI，全 pass）**：设置 dialog 打开且「提示词工坊」高亮；头部 `[默认] 分节 30 · 上下文 10 · 工具 247`；预设 select = `standard（默认）`；tabs 提示词(selected)/工具/对比/编辑；提示条说明默认模型路由（deepseek-account / deepseek-flash）与真实会话覆盖；分节列表含 `harness:identity`、`deployment:persona-prefix [persona]`、`cookie-whitelist`、`plan:policy`、`team:policy`、`tool:pwsh/read/write/edit/glob` 等；`展开全部/折叠全部` 可见。
- **业务断言**：页面由宿主 `/prompt-studio/api`（presets/prompt）供数，挂载 settings.section；真实实例 standard 的完整系统提示词 = 30 分节 / 10 上下文 / 247 工具（只读）。
- **限制**：只读查看，未点编辑/保存/还原（不改真实 persona）；未做模型回合（此页只读展示不需要）；非桌面原生窗口截图。

### 3.2 `dsh-plugin-context-layers` 0.5.0 — 会话视图「上下文」

- **时间/客户端**：2026-12-29T06:59:09Z；同一真实 DSH 已认证 Web GUI/真实浏览器。
- **真实会话**：workspace `013`「DSH插件可行性与方案分析」`session-4aed32e4-e68b-4f0b-970a-e0999da58ac9`（只打开查看，未发消息）。
- **证据**：`docs/m2-evidence/context-layers/01-session-context-view.png`（1000×800，418,523 B，sha256 `8926a878…05a9`）+ `manifest.json`。
- **操作**：关闭设置 → 滚动侧栏展开工作区 013 → 点开会话 → 顶部视图 Tab 点「上下文」（conversation.view）→ 等 `/context-layers/api` 的 catalog/measure 渲染 → 截图。
- **UI 断言（5 条，全 pass）**：tabs 对话/轨迹/**上下文（选中）**/统计；顶部 `已加载 488.4k`、`524.3k · 剩余 35.9k`；`搜索标题或摘要`、`显示已压缩 (37)`、`设置`、`刷新`；分章 `回合 16-23 · 203.9k tok`、`回合 32-39 · 203.9k tok`、`回合 40-47 · 147.3k tok`、`回合 48-55 · 147.8k tok`；`#22 12-05 23:39 102.0k [压缩节点] 未概括` 来源条 用户 33·模型 31·工具 94，及多条未概括回合。
- **业务断言（6 条，全 pass；只读磁盘索引交叉核对）**：`I:/agent/.dsh/context-layers/session-4aed…/index.json`：model=deepseek-flash / provider=deepseek-account / contextWindow=1048576 / basis=token-meter / savedAt=2026-12-29T05:13:38.895Z；`loadedTokens=488366→488.4k`；`thresholdTokens=524288→524.3k`；`remaining=524288−488366=35922→35.9k`；units 63、shadowed 37、visible 26、checkpoints 2↔UI「显示已压缩 (37)」；`chapters[2] {unitFrom:16,unitTo:23,tokens:203942}`↔UI「回合 16-23 · 203.9k tok」；`turn 22 {tokens:101971,checkpoint:true,sources:{user:33,model:31,tool:94}}`↔UI `#22 102.0k 压缩节点`。
- **限制/叠加**：只点了视图 Tab；未点 `设置/保存/补写可见段/刷新` 写路径。画面中桌面宠物（皮肤）、专家咨询浮动条、输入框遮挡了顶部「阈值」字样与中段少数行（#46/#47 等）；均属其他已装插件浮层；被遮挡数值用 index.json 业务断言交叉核对。不影响核心断言。

## 4. 可重复自动化 Runbook（真实已认证 Web GUI）

1. 用真实浏览器插件 `browser_navigate → http://127.0.0.1:54990/`；确认 `browser_tabs` 标题是真实 DSH 会话页（非登录页/非空白）。该路径复用当前已登录桌面 Web 会话，不读取 cookie 值。
2. 选择场景：
   - **Prompt Studio**：点左下账号菜单（约 x=120,y=768）→ 菜单项「设置」（Ctrl+Alt+,）→ 设置 dialog 内按钮「提示词工坊」→ 断言顶部计数/预设/Tab/分节文本。
   - **context-layers**（或任意会话视图）：Escape 关闭设置；`browser_scroll` 侧栏至目标工作区（如 013 在 y≈450 可见时点它）→ 展开后点目标会话行（synthesized `treeitem`，标题来自真实会话）→ 点视图 Tab「上下文」→ 断言顶部计量/显示已压缩/分章与单元行。选会话前可只读 `$DSH_HOME/context-layers/<sessionId>/index.json` 确认有索引（units/chapters/loadedTokens/savedAt）。
3. `browser_screenshot` 得到原始视口 PNG（工具输出给出 normalized copy 路径，只读附件）；复制后**按内容区裁剪**（Prompt Studio: 228,24,824,752；会话主区: 280,0,1000,800），排除侧栏账号/余额/工作区；重新算 sha256/bytes/尺寸。
4. 写 `docs/m2-evidence/<slug>/manifest.json`（§证据格式）：plugin/version/scenario/client/capturedAt/steps/assertions/businessAssertion/limitations；`capturedAt` 取截图附件 mtime（UTC）。
5. 运行 `node scripts/verify-m2-evidence.mjs`：校验 manifest 必填项、断言全 pass、截图 bytes/sha256/PNG 尺寸一致、凭据字面量扫描；退出码 0 才纳入结果。
6. 记录限制：CUA 桌面原生窗口授权超时（lead 已向用户请求，未授予）；不重试被拒应用。真实浏览器插件路径当前可用且可重复。

> 自动化边界：本仓库不保存浏览器 cookie/token，不内嵌账号会话；runbook 依赖操作者本机已登录的真实 DSH Web 会话（或等价的用户授权会话）。没有已登录会话时步骤 1 会落到登录页 → 该场景记 `blocked`（不绕过登录）。

## 5. 下一步（M2 第二批，待 leader 确认优先级）

- 按 §2 矩阵顺序做 #3 `dsh-engineering-team`（只读 `team_status` + 编制系统面板）、#4 `dsh-chat-lite`（只读打开闲聊页）、#5 explainer、#6 cookie-whitelist、#7 chat-export、#8 expert-consult、#9 resource-guard（均为设置 navCell 可见项，可复用 runbook）。
- 需要真实写操作/模型回合的低风险场景（如新建测试会话发一条消息）另行获授权；涉及删除/发邮件/外部模型/系统权限的仅做只读或记 blocked。
- 等桌面 CUA 授权恢复后，可对同一两个场景补桌面原生窗口截图，与 Web GUI 证据并列（不替换）。

## 6. 一键可重复执行器 PoC（`compat_m2_run`，2026-12-29）

**目的**：把「当次由 agent 通过真实 Web GUI 手动跑通」沉淀为**插件自身可一键重跑**的场景执行器（leader seq13(1) 要求先做 1 个 PoC）。

**实现**：`lib/m2/driver.js`（`runPromptStudioScenario`）+ `index.js` 注册工具 `compat_m2_run`（`{scenario:"prompt-studio", outDir?:string}`）。driver 在真实 Host 内通过 `ctx.tools.get(name).execute(args, exec)` 调用宿主已注册的 `browser_*` 工具（本机来自 `@linxin666/dsh-client-ui-browser-view` 0.4.36 的**隔离 Chromium/CDP**）：
- 它导航 loopback `http://127.0.0.1:54990/` 时，由 browser-view 经宿主 `webserver/entry-url` 事件在**内存里取一次性票据**完成本机登录（browser-view README：令牌每次导航现取、从不落盘）；driver 不读取/导出/保存任何 cookie/token 值。
- 自动步骤：`browser_navigate` → wait「新会话」→ `browser_find` 找账号菜单并点击 → 菜单展开后按子 span「设置」的 box 中心（61,653）点击（注意：menuitem 按钮无可访问名，不能按按钮名匹配，曾误点背后的「打开使用统计设置」→ 已修正）→ wait「提示词工坊」→ 点 navCell → wait `#prompt-studio-panel-prompt` visible + `harness:identity` → `browser_snapshot`（约 1007–1010 节点）做 7 条断言 → `browser_screenshot {clip:{x:228,y:24,width:824,height:752},scale:1,format:'png'}` 直接得到裁剪后 824×752 图（排除侧栏账号/余额/工作区）→ `attachments.imageHostPath` 取附件路径读 buffer，先 chmod/rm 自己的旧证据文件再 `writeFileSync`（可重复覆盖；曾因 copyFileSync 保留只读属性 EPERM，已修）→ 写 `manifest.json`（generatedBy/repeatable/client/authenticated/authNote/notMock/driver/capturedAt/steps/assertions/businessAssertion/limitations）→ finally `browser_close {}` 关闭本会话自己的 tab。
- 验证路径：`docs/m2-evidence/auto-prompt-studio/{manifest.json, 01-settings-prompt-studio-standard.png}`（本地、gitignored）；`scripts/verify-m2-evidence.mjs` 覆盖校验（manifest 字段、断言全 pass、bytes/sha256/PNG 尺寸、凭据字面量扫描）。

**实测（真机、连续两次）**
- 第 1 次（重载后）：`ok:true, status:"pass", 7/7 assertions`，截图 824×752、81,324B、sha256 `db280cba005bf911391986a0874362453088fc4c52294fcc95a2ab755a889ef8`。
- 第 2 次（紧接着，未人工干预）：`ok:true, status:"pass", 7/7 assertions`，成功覆盖旧证据文件（只读问题已不再），最终 manifest `capturedAt=2026-12-29T07:09:34.501Z`（第二次），截图字节/sha 与第 1 次一致（同 UI 状态像素确定性），steps 重新记录 9 步；`verify-m2-evidence` → `3 manifest(s); all verified`（含手动 2 份 + auto 1 份）。
- 断言（7 条）：A1 设置对话框/提示词工坊选中；A2 `分节 30 · 上下文 10 · 工具 N>=240`（**手动基线 247 → 加入 compat_m2_run 后实测 248**，不写死会漂移的数字）；A3 select value=standard；A4 tabs 提示词/工具/对比/编辑；A5 提示 model/provider 默认路由 deepseek-account/deepseek-flash；A6 分节 harness:identity、deployment:persona-prefix、persona、tool:pwsh；A7 展开全部/折叠全部。

**限制（如实）**
1. 依赖宿主已安装并启用的 browser-view 插件（提供 `browser_*` 工具与隔离 Chromium）；缺失时 driver 抛错并写 `status:"fail"` manifest，不降级 mock。
2. 仍由 agent 调用 `compat_m2_run` 触发（不是外部 CI 自动定时）；但点击/等待/断言/截图/manifest 全由插件执行，无需 agent 逐步操作。
3. 截图 clip 基于当前固定视口 1280×800 的对话框布局（x228,y24,w824,h752）；布局变化会导致断言/截图尺寸失败并暴露，需要更新 clip。
4. 只读查看，未点编辑/保存/还原、不调用 savePersona；未发消息；未改其他插件真实状态。
5. 当前 PoC 只自动化 prompt-studio；context-layers 等场景仍按 §4 runbook 由 agent 用真实 GUI 操作（后续可照此模式扩场景）。

**历史注释**：§3.1 手动首跑截图显示「工具 247」是加入 `compat_m2_run` 之前的基线；加入该工具后 standard 可见工具数漂移为 248（不是故障）。
