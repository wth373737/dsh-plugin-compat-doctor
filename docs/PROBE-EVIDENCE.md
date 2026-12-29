# 隔离探针证据（2026-12-29）

> 目标：在**不触碰真实 profile** 的前提下，证明 `@local/dsh-plugin-compat-doctor` 能安装、激活、注册工具并实际调用、路由受 401 栅栏保护且带 cookie 可达、live 只读体检能跑完并落盘。

## 1. 探针环境

| 项 | 值 |
|---|---|
| 探针 DSH_HOME | `I:\agent\.dsh-probe-compat`（独立；与真实 `I:\agent\.dsh` 无关） |
| profile | `probe`（`dsh --profile probe --from-default-profile web --dump-config` 生成的 fresh web 模板，仅 base+web-app + 本插件；不是真实 profile 的复制） |
| DSH | npm 缓存 `@deepseek-ai/dsh@0.3.0-rc.5`（`%LOCALAPPDATA%\npm-cache\_npx\<hash>\node_modules\@deepseek-ai\dsh`） |
| Node | 便携 `I:\agent\node-24.24.0\node-v24.24.0-win-x64\node.exe`（24.24.0） |
| 端口 | `127.0.0.1:3095`（真实桌面 DSH 是 54990，未触碰） |
| 启动脚本 | `I:\agent\.dsh-probe-compat\run-probe.cmd` — 启动前 **清空全部继承的 `DSH_*` 环境变量**，再设探针自己的 `DSH_HOME/DSH_PROFILE/DSH_PROFILE_DIR` |
| 安装命令 | `dsh plugin --profile probe add "link:I:/agent统筹规划/023/dsh-plugin-compat-doctor"`（同时把 bundle 加入 `dsh.profile.bundles`） |
| 探针专用 driver | `test/probe-driver/`（`@local/compat-probe-driver`，仅探针安装，不随交付；`engines.dsh` 已声明） |
| 凭据 | **未复制 `.credentials.yaml`**；未运行任何模型回合；未消耗模型 token |

## 2. 验证脚本与结果（`scripts/probe-verify.mjs` → `docs/probe-evidence/probe-summary.json`）

脚本从探针启动日志读自己的 token URL 换取会话 cookie（**token/cookie 不打印、不写入证据**），执行：

| 检查 | 结果 |
|---|---|
| 探针启动 | `dsh web: http://127.0.0.1:3095/?token=***`（token 仅写探针 home 的启动日志，证据中已屏蔽） |
| 登录取 cookie | HTTP 303，gotCookie=true |
| RPC `POST /api/pluginManager/listPlugins`（带 cookie） | HTTP 200，rpcId 匹配；共 **241** 行（含 driver），active 210 |
| 本插件行 | `{entryId:"include:compat-doctor", moduleName:"@local/dsh-plugin-compat-doctor", enabled:true, fiberPhase:"active", patchId:"compat-doctor"}`；`meta.title` 中英（Plugin compatibility doctor / 插件兼容体检器）、`meta.description` 中英、`meta.icon` data:image/svg+xml 均被运行时读取 ✅ |
| 无 cookie `GET /compat-doctor/api?mode=health` | **401**（期望 401）✅ |
| 无 cookie 未知路径 | **404**（期望 404）✅ |
| 带 cookie `GET /compat-doctor/api?mode=health` | **200** `{ok:true, plugin:"@local/dsh-plugin-compat-doctor", version:"0.1.0", readOnly:true, modes:[health,status,check,report,history]}` ✅ |
| 带 cookie `GET /compat-doctor/api?mode=check&format=full` | **200**，`application/json`，返回完整 live 报告（该次响应 31,377 B；`ok:true`）✅ |
| 带 cookie `GET /compat-doctor/api?mode=report&format=markdown` | **200** `text/markdown; charset=utf-8`（8,264 B，头部 `# DSH 插件兼容体检报告`）✅ |

## 3. 工具确实被调用（`docs/probe-evidence/probe-tool-calls.json`）

探针 driver 在 Host 稳定后通过 `ctx.get('tools').get(name)` 取出**已注册的工具定义**（keys: `["name","description","parameters","output","execute"]`，`compat_check` 另有 `isConcurrencySafe`）并执行：

| 调用 | 结果 | 耗时 | 返回 |
|---|---|---|---|
| `compat_status {}` | ok=true | 1 ms | 业务 JSON：`ok:true, hasReport:true, status, counts, runtime, …` |
| `compat_report {format:"summary"}` | ok=true | 1 ms | 最近报告摘要（dataDir=探针 home 自己的目录） |
| `compat_check {}` | ok=true | **≈1.45 s** | 只读体检摘要（status/counts/checks/outputs），并落盘新的时间戳报告 |
| `compat_report {format:"history"}` | ok=true | 14 ms | 历史索引（total 4 条） |

这证明：**注册 → 可见 → execute 可调用 → 返回业务 JSON → 落盘** 全链路在隔离探针里成立。（直接调用注册表里的 `execute`，不经过 LLM/凭据；真实 agent 回合冒烟未做，因为那需要模型凭据，未经用户同意不复制。）

## 4. 探针 live 报告摘要（`docs/probe-evidence/probe-report.json`）

- `source: live`，runtime `0.3.0-rc.5`，profileDir `I:\agent\.dsh-probe-compat\profiles\probe`，installDir 由 `detectInstallDir()` 从 argv 推出。
- 行：241 总（含 driver），210 enabled 全 active，31 未启用。工具表：7 个（`compat_status/compat_check/compat_report` + DSH 自带 4 个 `team_task_*`），**三个 compat 工具都在**。
- patch：探针 profile patch 为空（0 覆盖 → pass）；B2 skip（无 preset 覆盖）；clientChecks **pass**（97 个前端 entry、0 个 pending、0 重复）；routes pass（`/compat-doctor/api` 无 cookie 401、对照 404）。
- **总判定：fail（pass 14 / warn 1 / fail 1 / skip 6 / unknown 1）** —— 唯一 fail 是 `B4.tools` 缺 `pwsh/win_bash/cordis_inspect/team_status/context_measure`：**这是最小探针里本来就没装 shell/team/context-layers/cordis 工具插件的预期结果，不是本插件缺陷**；warn 是 fresh 探针 profile 没有核心 pin；unknown 是 B6 存储迁移未判定；其余 skip 都是“最小环境没有对应输入”。
- 说明：探针是 fresh 模板 + 本插件，不是真实 profile 的复制，所以不能用探针报告代表真实环境健康度；真实环境见 `docs/real-profile-report.md`。

## 5. 证据文件（本地留存；**不随公开 GitHub 仓库提交** —— 含本机路径/环境清单且体积大）

| 文件 | 内容 |
|---|---|
| `docs/probe-evidence/probe-summary.json` | 上述所有检查的机读摘要（已脱敏，无 token/cookie） |
| `docs/probe-evidence/probe-rows.json` | 探针 `pluginManager/listPlugins` 全量行（241） |
| `docs/probe-evidence/probe-report.json` | 探针 live 完整体检报告（31KB+） |
| `docs/probe-evidence/probe-tool-calls.json` | 探针 driver 的 4 次工具实际调用结果（含结果预览） |

## 6. 复现步骤

```powershell
# 1) 新建探针 home + fresh profile（只要 probe 存在可跳过）
$env:DSH_HOME='I:\agent\.dsh-probe-compat'
& 'I:\agent\node-24.24.0\node-v24.24.0-win-x64\node.exe' "$env:LOCALAPPDATA\npm-cache\_npx\c1dfc384694f651a\node_modules\@deepseek-ai\dsh\lib\bin.js" --profile probe --from-default-profile web --dump-config | Out-Null
# 2) 装本插件（+ 可选探针 driver）
& '...\node.exe' '...\dsh\lib\bin.js' plugin --profile probe add 'link:I:/agent统筹规划/023/dsh-plugin-compat-doctor'
& '...\node.exe' '...\dsh\lib\bin.js' plugin --profile probe add 'link:I:/agent统筹规划/023/dsh-plugin-compat-doctor/test/probe-driver'
# 3) 用 run-probe.cmd 启动（清空继承的 DSH_*；等 ~10s 直到端口 3095 在听）
# 4) 验证
& 'D:\DeepseekHarness\resources\runtime\primary-runtime\dependencies\node\bin\node.exe' scripts\probe-verify.mjs --home 'I:\agent\.dsh-probe-compat' --base http://127.0.0.1:3095 --out docs\probe-evidence
```

## 7. 踩坑与清理

- 第一次探针启动时直接 `Start-Process node ...` 继承了真实会话的 `DSH_PROFILE_DIR=I:\agent\.dsh\profiles\desktop` 与 `DSH_WEB_URL=http://127.0.0.1:54990`，导致插件在探针里却读到了真实 profile 文件并把路由探测打到真身端口。发现后改为 `run-probe.cmd` 清空全部 `DSH_*` 再启动探针，**最终证据全部来自干净探针**（profileDir 指向探针 home、路由 401/200 均在 3095）。
- 第一次 `inject` 只有 `['tools']` 时，apply 阶段 webServer 尚未就绪 → 路由 404；加入 `webServer` 后 401/200 正常。这是真实缺陷，已修复并写进 README/DESIGN。
- 探针进程已停止；探针 home 保留在 `I:\agent\.dsh-probe-compat` 供复查（其中 `probe-web.out.log` 含探针自己的临时 token —— 未写入任何交付证据；它是探针 home 内的一次性启动信息，可在复查后删除整个探针 home）。真实 profile、真实桌面进程未被修改或重启。
