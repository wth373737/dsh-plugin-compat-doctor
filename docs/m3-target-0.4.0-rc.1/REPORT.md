# M3 T1：0.4.0-rc.1 隔离 Web 靶子启动 + 旧版插件启动阻断基线（G1 交付包）

- 生成时间：2026-12-29T15:09:59.343Z
- **目标版本**：0.4.0-rc.1（仅此版本；不安装到真实日常 profile）
- **独立 DSH_HOME**：`I:/agent/.dsh-probes/compat-0.4.0-rc.1`（未使用 `I:\agent\.dsh`；未复制凭据、未复制 cordis.patch.yml/会话；只从真身 manifest 同步 dependencies(27) + dsh.profile.bundles(39) 清单）
- **独立端口**：3096（真实日常 54990 未动；旧探针未复用）
- **Node**：v24.24.0 便携版（`I:\agent\node-24.24.0\node-v24.24.0-win-x64`）
- **启动命令（关键）**：`$env:DSH_HOME='I:/agent/.dsh-probes/compat-0.4.0-rc.1'; npx -y @deepseek-ai/dsh@0.4.0-rc.1 web --no-open --port 3096`（先在独立 home 以 0.4 CLI 执行 `plugin --profile web install` 安装旧插件，exit=0；安装/启动均产生版本门 warning，不中断启动）

## 1. 版本自证 / 状态
- 真实首页 HTML（带一次性登录 cookie，仅探针脚本内存中）：HTTP 200，title `DeepSeek Harness`，`__DSH_BOOT__.release = {"version":"0.4.0-rc.1","commit":"ffc697b"}`
- `npx @deepseek-ai/dsh@0.4.0-rc.1 -V` → **0.4.0-rc.1**；npx 缓存实际加载包版本 **0.4.0-rc.1**（`...\_npx\e4ffd17752085054\...\@deepseek-ai\dsh\package.json`）；进程命令行含 `@deepseek-ai/dsh@0.4.0-rc.1 web --no-open --port 3096`
- 监听：127.0.0.1:3096（本次 PID：node dsh server **40112**，父 npx wrapper **40512**；已停机，见 §9）
- RPC `pluginManager/listPlugins` → HTTP 200，**304 行：273 active / 31 disabled(enabled=false, fiberPhase=null)**；无 failed/error phase 行
- 说明：本版 0.4 的 cordis inspect 未暴露简单 HTTP RPC（尝试 `cordisInspect/query` 等 404），故版本自证用「真实首页 `__DSH_BOOT__.release.version` + CLI -V + 实际缓存包版本 + 进程命令行」四重；页面 boot release 即 Host 注入的运行时版本（0.4.0-rc.1, commit ffc697b）。

## 2. 启动阻断结论（S0）
- **S0 boot-blocking：本次未成立 / 未观察到**。旧插件原样未改声明时，0.4.0-rc.1 真实 Web 靶子正常启动、首页 HTTP 200、RPC listPlugins 正常返回 304 行；被版本门拒绝的插件是 **bundle 级跳过（skipping profile bundle）**，不阻断启动，也不导致主界面打不开。
- 安装阶段发现不兼容的 warning 行数（install2.log 中 "is incompatible with dsh" 出现次数）：27（安装仍 exit=0）；启动阶段 skip bundle：15 个。
- 观察到的失败仅来自探针未复制凭据/未安装可选外部二进制（如 CODEX/CLAUDE/PI/ANTIGRAVITY 不可用、ACCOUNT_AUTH_REQUIRED），属预期噪音，不代表旧插件导致 boot-blocking；未做模型回合，因此这些子能力未验执行层。

## 3. skip 清单（15 个 bundle）
| bundle | 类型 | 原因摘要 |
|---|---|---|
| `@deepseek-ai/dsh-desktop-host` | 官方 desktop-only（web 不提供，not a plugin regression） | dsh: cannot resolve profile bundle "@deepseek-ai/dsh-desktop-host" from the dsh installation or I:\agent\.dsh-probes\compat-0.4.0-rc.1\profiles\web; run 'dsh plugin --profile web install' if its dependency is not installed |
| `dshmarket` | 第三方（只报告） | Plugin dshmarket@1.88.1 is incompatible with dsh 0.4.0-rc.1: requirements {"@deepseek-ai/dsh-settings":"^0.1.0-rc.7 \|\| ^0.1.1-rc.2 \|\| ^0.1.2-alpha.2 \|\| ^0.2.0-rc.1 \|\| ^0.2.1-alpha.3 \|\| ^0.2.1-rc.1 \|\| ^0.2.2-rc.1 \|\| ^0.2.3-alpha.1 \|\| ^0.3.0-alpha.1"}. Running i |
| `dsh-plugin-wallpaper-engine` | 第三方（只报告） | Plugin dsh-plugin-wallpaper-engine@1.5.4 is incompatible with dsh 0.4.0-rc.1: requirements {"engines.dsh":"^0.2.0-rc.1 \|\| ^0.3.0-rc.1"}. Running it may cause crashes or data loss. Update the plugin or install a plugin version compatible with this dsh runtime.  |
| `dsh-plugin-cookie-whitelist` | 自有插件（旧版声明，待 0.4 适配） | Plugin dsh-plugin-cookie-whitelist@1.1.1 is incompatible with dsh 0.4.0-rc.1: requirements {"engines.dsh":">=0.3.0-rc.5 <0.4.0-0"}. Running it may cause crashes or data loss. Update the plugin or install a plugin version compatible with this dsh runtime. To ac |
| `dsh-plugin-sandbox-mode` | 自有插件（旧版声明，待 0.4 适配） | Plugin dsh-plugin-sandbox-mode@0.1.4 is incompatible with dsh 0.4.0-rc.1: requirements {"engines.dsh":">=0.3.0-rc.5 <0.4.0-0"}. Running it may cause crashes or data loss. Update the plugin or install a plugin version compatible with this dsh runtime. To accept |
| `dsh-video-localmodel` | 自有插件（旧版声明，待 0.4 适配） | Plugin dsh-video-localmodel@0.1.2 is incompatible with dsh 0.4.0-rc.1: requirements {"engines.dsh":">=0.3.0-rc.5 <0.4.0-0"}. Running it may cause crashes or data loss. Update the plugin or install a plugin version compatible with this dsh runtime. To accept th |
| `dsh-plugin-chat-export` | 自有插件（旧版声明，待 0.4 适配） | Plugin dsh-plugin-chat-export@0.2.0 is incompatible with dsh 0.4.0-rc.1: requirements {"engines.dsh":">=0.3.0-rc.5 <0.4.0-0"}. Running it may cause crashes or data loss. Update the plugin or install a plugin version compatible with this dsh runtime. To accept  |
| `dsh-chat-lite` | 自有插件（旧版声明，待 0.4 适配） | Plugin dsh-chat-lite@0.11.3 is incompatible with dsh 0.4.0-rc.1: requirements {"engines.dsh":">=0.3.0-rc.5 <0.4.0-0"}. Running it may cause crashes or data loss. Update the plugin or install a plugin version compatible with this dsh runtime. To accept this ris |
| `dsh-engineering-team` | 自有插件（旧版声明，待 0.4 适配） | Plugin dsh-engineering-team@0.3.0 is incompatible with dsh 0.4.0-rc.1: requirements {"engines.dsh":"^0.3.0-rc.5"}. Running it may cause crashes or data loss. Update the plugin or install a plugin version compatible with this dsh runtime. To accept this risk ex |
| `dsh-plugin-context-layers` | 自有插件（旧版声明，待 0.4 适配） | Plugin dsh-plugin-context-layers@0.5.0 is incompatible with dsh 0.4.0-rc.1: requirements {"engines.dsh":">=0.3.0-rc.5 <0.4.0-0"}. Running it may cause crashes or data loss. Update the plugin or install a plugin version compatible with this dsh runtime. To acce |
| `dsh-plugin-explainer` | 自有插件（旧版声明，待 0.4 适配） | Plugin dsh-plugin-explainer@0.1.0 is incompatible with dsh 0.4.0-rc.1: requirements {"engines.dsh":">=0.3.0-rc.5 <0.4.0-0"}. Running it may cause crashes or data loss. Update the plugin or install a plugin version compatible with this dsh runtime. To accept th |
| `@local/dsh-prompt-studio` | 自有插件（旧版声明，待 0.4 适配） | Plugin @local/dsh-prompt-studio@0.1.1 is incompatible with dsh 0.4.0-rc.1: requirements {"engines.dsh":">=0.3.0-rc.5 <0.4.0-0"}. Running it may cause crashes or data loss. Update the plugin or install a plugin version compatible with this dsh runtime. To accep |
| `@local/dsh-ui-spacing` | 自有插件（旧版声明，待 0.4 适配） | Plugin @local/dsh-ui-spacing@0.1.0 is incompatible with dsh 0.4.0-rc.1: requirements {"engines.dsh":">=0.3.0-rc.5 <0.4.0-0"}. Running it may cause crashes or data loss. Update the plugin or install a plugin version compatible with this dsh runtime. To accept t |
| `dsh-plugin-resource-guard` | 自有插件（旧版声明，待 0.4 适配） | Plugin dsh-plugin-resource-guard@0.6.1 is incompatible with dsh 0.4.0-rc.1: requirements {"engines.dsh":">=0.3.0-rc.5 <0.4.0-0"}. Running it may cause crashes or data loss. Update the plugin or install a plugin version compatible with this dsh runtime. To acce |
| `@local/dsh-plugin-compat-doctor` | 自有插件（旧版声明，待 0.4 适配） | Plugin @local/dsh-plugin-compat-doctor@0.1.0 is incompatible with dsh 0.4.0-rc.1: requirements {"engines.dsh":">=0.3.0-rc.5 <0.4.0-0"}. Running it may cause crashes or data loss. Update the plugin or install a plugin version compatible with this dsh runtime. T |

## 4. 旧依赖清单 + 声明 + 分类（profile.dependencies 27 项）
| 依赖 | 安装版本 | engines.dsh 旧声明 | DSH peers? | 分类 | 证据/备注 |
|---|---|---|---|---|---|
| `@linxin666/dsh-web-all` | 0.4.36 | （无 engines.dsh） | {"@deepseek-ai/dsh":">=0.3.0-rc.4"} | **active** | 1 active row(s) |
| `@local/dsh-expert-consult` | 0.1.1 | （无 engines.dsh） | — | **active** | 1 active row(s) |
| `@local/dsh-plugin-compat-doctor` | 0.1.0 | >=0.3.0-rc.5 <0.4.0-0 | — | **skipped-version-gate** | Plugin @local/dsh-plugin-compat-doctor@0.1.0 is incompatible with dsh 0.4.0-rc.1: requirements {"engines.dsh":">=0.3.0-rc.5 <0.4.0-0"}. Running it may cause crashes or data loss. Update the plugin or install a plugin ver |
| `@local/dsh-prompt-studio` | 0.1.1 | >=0.3.0-rc.5 <0.4.0-0 | — | **skipped-version-gate** | Plugin @local/dsh-prompt-studio@0.1.1 is incompatible with dsh 0.4.0-rc.1: requirements {"engines.dsh":">=0.3.0-rc.5 <0.4.0-0"}. Running it may cause crashes or data loss. Update the plugin or install a plugin version co |
| `@local/dsh-ui-spacing` | 0.1.0 | >=0.3.0-rc.5 <0.4.0-0 | — | **skipped-version-gate** | Plugin @local/dsh-ui-spacing@0.1.0 is incompatible with dsh 0.4.0-rc.1: requirements {"engines.dsh":">=0.3.0-rc.5 <0.4.0-0"}. Running it may cause crashes or data loss. Update the plugin or install a plugin version compa |
| `@local/windows-desktop-consent` | 0.1.0 | （无 engines.dsh） | — | **active** | 1 active row(s) |
| `ds-harness-remote` | 0.6.10 | （无 engines.dsh） | {"@deepseek-ai/cordis":">=4.0.1 <5 \|\| >=4.0.5-alpha.1 <4.0.6-0 \|\| 4.2.0-alpha.1 \|\| 4.2.0-alpha.2 \|\| 4.2.0-alpha.3 \|\| 4.2.0-alpha.4 | **active** | 1 active row(s) |
| `dsh-chat-lite` | 0.11.3 | >=0.3.0-rc.5 <0.4.0-0 | — | **skipped-version-gate** | Plugin dsh-chat-lite@0.11.3 is incompatible with dsh 0.4.0-rc.1: requirements {"engines.dsh":">=0.3.0-rc.5 <0.4.0-0"}. Running it may cause crashes or data loss. Update the plugin or install a plugin version compatible w |
| `dsh-cookie-cleaner` | 0.8.26 | >=0.1.0-rc.2 <0.5.0-0 | {"@deepseek-ai/cordis":">=4.0.1 <5","@deepseek-ai/dsh-client-locale":">=0.1.0-rc.2 <0.5.0-0","@deepseek-ai/dsh-client-ui-slots":">=0.1.0-rc. | **active** | 1 active row(s) |
| `dsh-disk-cleaner` | 1.6.14 | （无 engines.dsh） | — | **active** | 1 active row(s) |
| `dsh-engineering-team` | 0.3.0 | ^0.3.0-rc.5 | {"@deepseek-ai/dsh":"^0.3.0-rc.5"} | **skipped-version-gate** | Plugin dsh-engineering-team@0.3.0 is incompatible with dsh 0.4.0-rc.1: requirements {"engines.dsh":"^0.3.0-rc.5"}. Running it may cause crashes or data loss. Update the plugin or install a plugin version compatible with  |
| `dsh-github-flow` | 0.9.0 | >=0.2.2-rc.5 | {"@deepseek-ai/cordis":"^4.0.4"} | **active** | 1 active row(s) |
| `dsh-notify-me` | 1.28.19 | （无 engines.dsh） | {"@deepseek-ai/dsh-client-locale":"^0.1.0-rc.6 \|\| ^0.1.1-rc.2 \|\| ^0.1.2-rc.1 \|\| ^0.1.5-rc.1 \|\| >=0.1.6-alpha.2 <0.2.0-0 \|\| >=0.2.0 | **active** | 1 active row(s) |
| `dsh-plugin-chat-export` | 0.2.0 | >=0.3.0-rc.5 <0.4.0-0 | — | **skipped-version-gate** | Plugin dsh-plugin-chat-export@0.2.0 is incompatible with dsh 0.4.0-rc.1: requirements {"engines.dsh":">=0.3.0-rc.5 <0.4.0-0"}. Running it may cause crashes or data loss. Update the plugin or install a plugin version comp |
| `dsh-plugin-context-layers` | 0.5.0 | >=0.3.0-rc.5 <0.4.0-0 | — | **skipped-version-gate** | Plugin dsh-plugin-context-layers@0.5.0 is incompatible with dsh 0.4.0-rc.1: requirements {"engines.dsh":">=0.3.0-rc.5 <0.4.0-0"}. Running it may cause crashes or data loss. Update the plugin or install a plugin version c |
| `dsh-plugin-cookie-whitelist` | 1.1.1 | >=0.3.0-rc.5 <0.4.0-0 | — | **skipped-version-gate** | Plugin dsh-plugin-cookie-whitelist@1.1.1 is incompatible with dsh 0.4.0-rc.1: requirements {"engines.dsh":">=0.3.0-rc.5 <0.4.0-0"}. Running it may cause crashes or data loss. Update the plugin or install a plugin version |
| `dsh-plugin-explainer` | 0.1.0 | >=0.3.0-rc.5 <0.4.0-0 | — | **skipped-version-gate** | Plugin dsh-plugin-explainer@0.1.0 is incompatible with dsh 0.4.0-rc.1: requirements {"engines.dsh":">=0.3.0-rc.5 <0.4.0-0"}. Running it may cause crashes or data loss. Update the plugin or install a plugin version compat |
| `dsh-plugin-mail-triage` | 1.0.2 | （无 engines.dsh） | — | **active** | 1 active row(s) |
| `dsh-plugin-ollama-bridge` | 0.2.2 | （无 engines.dsh） | — | **active** | 1 active row(s) |
| `dsh-plugin-resource-guard` | 0.6.1 | >=0.3.0-rc.5 <0.4.0-0 | — | **skipped-version-gate** | Plugin dsh-plugin-resource-guard@0.6.1 is incompatible with dsh 0.4.0-rc.1: requirements {"engines.dsh":">=0.3.0-rc.5 <0.4.0-0"}. Running it may cause crashes or data loss. Update the plugin or install a plugin version c |
| `dsh-plugin-sandbox-mode` | 0.1.4 | >=0.3.0-rc.5 <0.4.0-0 | — | **skipped-version-gate** | Plugin dsh-plugin-sandbox-mode@0.1.4 is incompatible with dsh 0.4.0-rc.1: requirements {"engines.dsh":">=0.3.0-rc.5 <0.4.0-0"}. Running it may cause crashes or data loss. Update the plugin or install a plugin version com |
| `dsh-plugin-wallpaper-engine` | 1.5.4 | ^0.2.0-rc.1 \|\| ^0.3.0-rc.1 | {"@deepseek-ai/cordis":"^4.0.4","@deepseek-ai/dsh-client-runtime":">=0.1.5-rc.1","@deepseek-ai/dsh-client-ui-slots":">=0.1.5-rc.1","@deepsee | **skipped-version-gate** | Plugin dsh-plugin-wallpaper-engine@1.5.4 is incompatible with dsh 0.4.0-rc.1: requirements {"engines.dsh":"^0.2.0-rc.1 \|\| ^0.3.0-rc.1"}. Running it may cause crashes or data loss. Update the plugin or install a plugin  |
| `dsh-preset-switcher` | 0.1.5 | （无 engines.dsh） | — | **active** | 1 active row(s) |
| `dsh-univer-office` | 0.8.3 | （无 engines.dsh） | {"@deepseek-ai/cordis":"^4.2.0","@deepseek-ai/dsh-attachment":"^0.3.0-rc.1 \|\| ^0.4.0-alpha.1","@deepseek-ai/dsh-host-webserver":"^0.3.0-rc | **active** | 1 active row(s) |
| `dsh-video-localmodel` | 0.1.2 | >=0.3.0-rc.5 <0.4.0-0 | — | **skipped-version-gate** | Plugin dsh-video-localmodel@0.1.2 is incompatible with dsh 0.4.0-rc.1: requirements {"engines.dsh":">=0.3.0-rc.5 <0.4.0-0"}. Running it may cause crashes or data loss. Update the plugin or install a plugin version compat |
| `dsh-windows-mcp` | 0.2.26 | （无 engines.dsh） | — | **active** | 1 active row(s) |
| `dshmarket` | 1.88.1 | （无 engines.dsh） | {"@deepseek-ai/cordis":"^4.0.1","@deepseek-ai/dsh-settings":"^0.1.0-rc.7 \|\| ^0.1.1-rc.2 \|\| ^0.1.2-alpha.2 \|\| ^0.2.0-rc.1 \|\| ^0.2.1-a | **skipped-version-gate** | Plugin dshmarket@1.88.1 is incompatible with dsh 0.4.0-rc.1: requirements {"@deepseek-ai/dsh-settings":"^0.1.0-rc.7 \|\| ^0.1.1-rc.2 \|\| ^0.1.2-alpha.2 \|\| ^0.2.0-rc.1 \|\| ^0.2.1-alpha.3 \|\| ^0.2.1-rc.1 \|\| ^0.2.2-r |

## 5. 自有插件分类摘要（16 个 wth 仓库/映射项）
| 自有插件 | 旧版本 | 旧 engines.dsh | 状态 | 说明 |
|---|---|---|---|---|
| `@local/dsh-expert-consult` | 0.1.1 | （无） | **active** | 1 active row(s) |
| `@local/dsh-plugin-compat-doctor` | 0.1.0 | >=0.3.0-rc.5 <0.4.0-0 | **skipped-version-gate** | Plugin @local/dsh-plugin-compat-doctor@0.1.0 is incompatible with dsh 0.4.0-rc.1: requirements {"engines.dsh":">=0.3.0-rc.5 <0.4.0-0"}. Running it may cause crashes or data loss. U |
| `@local/dsh-prompt-studio` | 0.1.1 | >=0.3.0-rc.5 <0.4.0-0 | **skipped-version-gate** | Plugin @local/dsh-prompt-studio@0.1.1 is incompatible with dsh 0.4.0-rc.1: requirements {"engines.dsh":">=0.3.0-rc.5 <0.4.0-0"}. Running it may cause crashes or data loss. Update t |
| `@local/dsh-ui-spacing` | 0.1.0 | >=0.3.0-rc.5 <0.4.0-0 | **skipped-version-gate** | Plugin @local/dsh-ui-spacing@0.1.0 is incompatible with dsh 0.4.0-rc.1: requirements {"engines.dsh":">=0.3.0-rc.5 <0.4.0-0"}. Running it may cause crashes or data loss. Update the  |
| `@local/windows-desktop-consent` | 0.1.0 | （无） | **active** | 1 active row(s) |
| `dsh-chat-lite` | 0.11.3 | >=0.3.0-rc.5 <0.4.0-0 | **skipped-version-gate** | Plugin dsh-chat-lite@0.11.3 is incompatible with dsh 0.4.0-rc.1: requirements {"engines.dsh":">=0.3.0-rc.5 <0.4.0-0"}. Running it may cause crashes or data loss. Update the plugin  |
| `dsh-engineering-team` | 0.3.0 | ^0.3.0-rc.5 | **skipped-version-gate** | Plugin dsh-engineering-team@0.3.0 is incompatible with dsh 0.4.0-rc.1: requirements {"engines.dsh":"^0.3.0-rc.5"}. Running it may cause crashes or data loss. Update the plugin or i |
| `dsh-plugin-chat-export` | 0.2.0 | >=0.3.0-rc.5 <0.4.0-0 | **skipped-version-gate** | Plugin dsh-plugin-chat-export@0.2.0 is incompatible with dsh 0.4.0-rc.1: requirements {"engines.dsh":">=0.3.0-rc.5 <0.4.0-0"}. Running it may cause crashes or data loss. Update the |
| `dsh-plugin-context-layers` | 0.5.0 | >=0.3.0-rc.5 <0.4.0-0 | **skipped-version-gate** | Plugin dsh-plugin-context-layers@0.5.0 is incompatible with dsh 0.4.0-rc.1: requirements {"engines.dsh":">=0.3.0-rc.5 <0.4.0-0"}. Running it may cause crashes or data loss. Update  |
| `dsh-plugin-cookie-whitelist` | 1.1.1 | >=0.3.0-rc.5 <0.4.0-0 | **skipped-version-gate** | Plugin dsh-plugin-cookie-whitelist@1.1.1 is incompatible with dsh 0.4.0-rc.1: requirements {"engines.dsh":">=0.3.0-rc.5 <0.4.0-0"}. Running it may cause crashes or data loss. Updat |
| `dsh-plugin-explainer` | 0.1.0 | >=0.3.0-rc.5 <0.4.0-0 | **skipped-version-gate** | Plugin dsh-plugin-explainer@0.1.0 is incompatible with dsh 0.4.0-rc.1: requirements {"engines.dsh":">=0.3.0-rc.5 <0.4.0-0"}. Running it may cause crashes or data loss. Update the p |
| `dsh-plugin-mail-triage` | 1.0.2 | （无） | **active** | 1 active row(s) |
| `dsh-plugin-ollama-bridge` | 0.2.2 | （无） | **active** | 1 active row(s) |
| `dsh-plugin-resource-guard` | 0.6.1 | >=0.3.0-rc.5 <0.4.0-0 | **skipped-version-gate** | Plugin dsh-plugin-resource-guard@0.6.1 is incompatible with dsh 0.4.0-rc.1: requirements {"engines.dsh":">=0.3.0-rc.5 <0.4.0-0"}. Running it may cause crashes or data loss. Update  |
| `dsh-plugin-sandbox-mode` | 0.1.4 | >=0.3.0-rc.5 <0.4.0-0 | **skipped-version-gate** | Plugin dsh-plugin-sandbox-mode@0.1.4 is incompatible with dsh 0.4.0-rc.1: requirements {"engines.dsh":">=0.3.0-rc.5 <0.4.0-0"}. Running it may cause crashes or data loss. Update th |
| `dsh-video-localmodel` | 0.1.2 | >=0.3.0-rc.5 <0.4.0-0 | **skipped-version-gate** | Plugin dsh-video-localmodel@0.1.2 is incompatible with dsh 0.4.0-rc.1: requirements {"engines.dsh":">=0.3.0-rc.5 <0.4.0-0"}. Running it may cause crashes or data loss. Update the p |

## 6. 非 dependency 的 profile bundles（官方运行时）
| bundle | 状态 | 备注 |
|---|---|---|
| `@deepseek-ai/dsh-base` | runtime-provided | not in profile dependencies (runtime-provided / sub-bundle) |
| `@deepseek-ai/dsh-web-app` | runtime-provided | not in profile dependencies (runtime-provided / sub-bundle) |
| `@deepseek-ai/dsh-desktop-host` | skipped-missing-bundle | dsh: cannot resolve profile bundle "@deepseek-ai/dsh-desktop-host" from the dsh installation or I:\agent\.dsh-probes\compat-0.4.0-rc.1\profiles\web; run 'dsh plugin --profile web i |
| `@deepseek-ai/dsh-experimental-inspector-profile` | runtime-provided | not in profile dependencies (runtime-provided / sub-bundle) |
| `@deepseek-ai/dsh-experimental-session-search` | runtime-provided | not in profile dependencies (runtime-provided / sub-bundle) |
| `@deepseek-ai/dsh-experimental-tool-worktree` | runtime-provided | not in profile dependencies (runtime-provided / sub-bundle) |
| `@deepseek-ai/dsh-experimental-terminal-bundle` | runtime-provided | not in profile dependencies (runtime-provided / sub-bundle) |
| `@deepseek-ai/dsh-experimental-auto-review` | runtime-provided | not in profile dependencies (runtime-provided / sub-bundle) |
| `@deepseek-ai/dsh-experimental-session-titles-bundle` | runtime-provided | not in profile dependencies (runtime-provided / sub-bundle) |
| `@deepseek-ai/dsh-experimental-plugin-market-bundle` | runtime-provided | not in profile dependencies (runtime-provided / sub-bundle) |
| `@deepseek-ai/dsh-experimental-cot-translation-bundle` | runtime-provided | not in profile dependencies (runtime-provided / sub-bundle) |
| `@deepseek-ai/dsh-session-auto-resume` | runtime-provided | not in profile dependencies (runtime-provided / sub-bundle) |

## 7. 证据文件（本地；公开库只放脱敏/无凭据证据）
- `docs/m3-target-0.4.0-rc.1/inspect-summary.json`（登录状态/token 不落；目标端口、RPC 摘要、版本自证、行统计、skip 行）
- `docs/m3-target-0.4.0-rc.1/listPlugins.full.json`（304 行全量 rows）、`listPlugins.response.json`、`listPlugins.nonActive.json`
- `docs/m3-target-0.4.0-rc.1/classification.json`（逐依赖声明+分类）、`startup-skip-lines.json`
- 原始启动/安装日志保留在探针 home 供审计（含一次性 token URL，不入库/不贴报告）：`I:/agent/.dsh-probes/compat-0.4.0-rc.1\work\web.stdout.log`、`install.log`、`install2.log`、`probe-info.json`

## 8. 限制 / 待后续
- 本轮仅 A/B 基线（靶子启动 + 旧版启动阻断）。未对自有插件做 0.4 适配修改、未建版本分支、未安装 0.4 到真实 profile、未跑模型回合（无凭据复制）。
- listPlugins 的 31 个 disabled 行均为 enabled=false/fiberPhase=null（默认关闭/未启用），无 failed/error phase；逐包映射见 classification.json。
- `@deepseek-ai/dsh-desktop-host` 是桌面专用官方 bundle，在纯 web 靶子不可解析（启动日志明确 skipping）；不是我们旧插件阻断，不应豁免/修改。
- 靶子 home 保留可复用；**T1 进程将按要求在 G1 交付后停机并确认 3096 无监听；T2 验收窗口期间不重启 T1**。

## 9. T1 停机确认（G1 交付后，按要求让出 T2 窗口）
- 停机时间：2026-12-29T15:10:31.374Z；方式：结束 T1 后台任务（job_kill），随后实测确认。
- 停机前：127.0.0.1:3096 监听，PID 40112（dsh server）/40512（npx wrapper）；listPlugins 304 行（273 active / 31 disabled）。
- 停机后实测：**port 3096 listening = 0；port 3097 listening = 0；node 进程 = 0；PID 40112/40512 均不存在**。
- 保留：T1 home `I:/agent/.dsh-probes/compat-0.4.0-rc.1`、work 日志（web.stdout.log/install.log/install2.log/probe-info.json）供审计；未删除。未启动第二个 0.4 实例；T2 窗口期间我部不重启 T1。
- job 状态：killed before exit（主动停机，非启动失败）；进程首次启动成功与 HTTP/版本证据见 §1。
