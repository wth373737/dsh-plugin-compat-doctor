/**
 * compat-doctor 的客户端半边（M4 第一步）：
 * - 挂载点：shell.overlay（只加自己的弹窗/队列浮层，不动 app root）。
 * - 启动后 GET /compat-doctor/api?mode=versions（纯读，不联网）；prompt.shouldShow===true 且本进程尚未弹过 → 显示“发现新的 DSH 版本”弹窗。
 * - 每个候选版本可选「开始适配」（仅加入待适配队列 pending，等待 M3 引擎执行，不代表已开始/完成改代码）或「跳过」（进入待处理队列 skipped，可恢复）。
 * - 提交走同源 JSON POST /compat-doctor/api {action:'queue', op, versions} + 自定义头 x-compat-doctor-action: queue；不读/不存 cookie 或 token。
 * - M5：刷新走同源 POST {action:'refresh-registry', force} + 自定义头 x-compat-doctor-action: refresh-registry（服务端再校验 Origin/SFS/JSON/体积）。
 *   队列面板显示「上次检查」= registry.fetchedAt；过期快照打开队列时节流自动刷新（不每次打开都请求）；挂载后延迟 re-fetch 一次看激活刷新结果，且不重置已有选择。
 * - 常驻「版本队列」小入口可随时打开队列；skipped/pending 可恢复为 seen（不会再自动弹，但可重新开始适配/跳过）。
 * - 同一进程只自动弹一次；用户关掉不选 → 版本保持 unseen，下次启动仍会提示。
 * - React 来自浏览器模块表（require('react')），不安装重复 React。
 */
window.__ModuleLoader__.load({
  id: '@local/dsh-plugin-compat-doctor',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useState, useEffect, useCallback, useRef } = React

    const API = '/compat-doctor/api'
    const NS = 'compat-doctor'
    const REGISTRY_TTL_MS = 6 * 60 * 60 * 1000 // 与服务端 DEFAULT_REGISTRY_TTL_MS 一致：6h
    const AUTO_REFRESH_MIN_INTERVAL_MS = 60 * 1000 // 打开队列触发过期刷新时至少间隔 60s，失败也不会每次打开都狂请求
    const FOLLOWUP_REFETCH_MS = 6500 // 挂载后延迟 re-fetch 一次（5–8s），等激活后台刷新落盘
    let autoOpenedThisProcess = false
    let lastAutoRefreshAttemptAt = 0

    const T = {
      pill: '版本队列',
      title: '发现新的 DSH 版本，需要适配吗？',
      queueTitle: '版本待处理队列',
      sub: '只读基线之外的候选版本会列在这里。开始适配只是加入待适配队列；适配引擎执行前不会改动任何代码。',
      start: '开始适配',
      skip: '跳过',
      restore: '恢复',
      confirm: '确认提交',
      later: '稍后再说',
      close: '关闭',
      refresh: '刷新',
      refreshing: '刷新中…',
      lastChecked: '上次检查：',
      neverChecked: '从未检查',
      refreshOk: '已刷新检查时间：',
      refreshFail: '刷新失败（继续使用上次快照）：',
      loading: '正在读取版本队列…',
      noQueue: '当前没有待处理的候选版本。',
      pendingNote: '已加入待适配队列（等待适配引擎执行，尚未修改任何代码）',
      skippedNote: '已跳过（保留在待处理队列，可随时恢复）',
      restoreNote: '已恢复为「已看过」（可重新选择开始适配或跳过）',
      chooseHint: '请为版本选择「开始适配」或「跳过」后再确认。',
      submitFail: '提交失败：',
      emptyList: '当前没有需要展示的版本。',
    }
    const STATUS_LABEL = { unknown: '新版本', seen: '已看过', pending: '待适配', adapting: '适配中', adapted: '已适配', failed: '适配失败', skipped: '已跳过', baseline: '当前基线' }
    const STATUS_BG = { unknown: '#e8f1ff', seen: '#eef2f7', pending: '#fff4d6', adapting: '#e8f1ff', adapted: '#e6f6ea', failed: '#ffe9e6', skipped: '#f0f0f0', baseline: '#f0f0f0' }
    const STATUS_FG = { unknown: '#0b57d0', seen: '#44546a', pending: '#8a5a00', adapting: '#0b57d0', adapted: '#176b2c', failed: '#b42318', skipped: '#5f6368', baseline: '#5f6368' }

    function fmtDate(s) {
      if (!s) return '发布时间未知'
      const d = new Date(s)
      if (Number.isNaN(d.getTime())) return String(s)
      const p = (n) => String(n).padStart(2, '0')
      return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`
    }
    function channelLabel(c) {
      if (c === 'rc') return 'RC 候选'
      if (c === 'alpha') return 'Alpha 测试'
      if (c === 'beta') return 'Beta'
      if (c === 'stable') return '稳定版'
      return String(c || '未知通道')
    }
    function parseFetchedMs(s) {
      if (!s) return null
      const t = Date.parse(s)
      return Number.isFinite(t) ? t : null
    }
    function fmtRelative(s, nowMs) {
      const t = parseFetchedMs(s)
      if (t === null) return T.neverChecked
      const now = typeof nowMs === 'number' ? nowMs : Date.now()
      const diff = Math.max(0, now - t)
      if (diff < 60 * 1000) return '刚刚'
      if (diff < 60 * 60 * 1000) return `${Math.floor(diff / (60 * 1000))} 分钟前`
      if (diff < 24 * 60 * 60 * 1000) return `${Math.floor(diff / (60 * 60 * 1000))} 小时前`
      return `${Math.floor(diff / (24 * 60 * 60 * 1000))} 天前`
    }
    function fmtLastChecked(s, nowMs) {
      if (parseFetchedMs(s) === null) return T.neverChecked
      return `${fmtDate(s)}（${fmtRelative(s, nowMs)}）`
    }
    function isRegistryExpired(s, nowMs) {
      const t = parseFetchedMs(s)
      if (t === null) return true
      const now = typeof nowMs === 'number' ? nowMs : Date.now()
      const age = now - t
      if (age < 0) return false
      return age >= REGISTRY_TTL_MS
    }
    /** 合并新数据的版本选择：保留已有选择，只给新出现的版本补默认值（不重置用户选择）。 */
    function mergeChoices(prev, data) {
      const next = Object.assign({}, prev || {})
      let changed = false
      for (const it of (data && data.prompt && data.prompt.items) || []) {
        if (!(it.version in next)) {
          next[it.version] = (it.status === 'skipped' || it.status === 'pending') ? 'skip' : null
          changed = true
        }
      }
      return changed ? next : (prev || {})
    }
    async function apiGet() {
      const r = await fetch(API + '?mode=versions', { method: 'GET', headers: { accept: 'application/json' }, credentials: 'same-origin', cache: 'no-store' })
      const j = await r.json()
      if (!r.ok || !j.ok) throw new Error((j && j.error) || ('HTTP ' + r.status))
      return j
    }
    async function apiAction(op, versions, note) {
      // 与 http.js checkWriteRequest 匹配：同源 JSON + 自定义头；同源 fetch 自动带 Origin/Sec-Fetch-Site。
      const r = await fetch(API, { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json', 'x-compat-doctor-action': 'queue' }, body: JSON.stringify({ action: 'queue', op, versions, ...(note ? { note } : {}) }) })
      const j = await r.json()
      if (!r.ok || !j.ok) throw new Error((j && j.error) || ('HTTP ' + r.status))
      return j
    }
    async function apiRefreshRegistry(force) {
      // M5：同源 JSON POST 刷新 registry 快照；与队列写同一套 Origin/Sec-Fetch-Site/自定义头/Content-Type 守卫。
      const r = await fetch(API, { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json', 'x-compat-doctor-action': 'refresh-registry' }, body: JSON.stringify({ action: 'refresh-registry', force: force === true }) })
      const j = await r.json()
      if (!r.ok || !j.ok) throw new Error((j && j.error) || ('HTTP ' + r.status))
      return j
    }
    function initialChoices(data) {
      const out = {}
      for (const it of (data && data.prompt && data.prompt.items) || []) {
        out[it.version] = (it.status === 'skipped' || it.status === 'pending') ? 'skip' : null
      }
      return out
    }

    const CSS = `
.cdm4-root{position:fixed;inset:0;z-index:2147483000;display:flex;align-items:center;justify-content:center;background:rgba(15,23,42,.42);padding:16px;box-sizing:border-box;font-family:system-ui,-apple-system,"Segoe UI","Microsoft YaHei",sans-serif}
.cdm4-card{width:min(680px,calc(100vw - 32px));max-height:84vh;display:flex;flex-direction:column;background:var(--dsw-alias-bg-layer-1,#ffffff);color:var(--dsw-alias-label-primary,#1f2328);border:1px solid var(--dsw-alias-border-1,#d0d7de);border-radius:14px;box-shadow:0 18px 60px rgba(0,0,0,.35);overflow:hidden}
.cdm4-head{display:flex;align-items:flex-start;gap:10px;padding:16px 18px 10px;border-bottom:1px solid var(--dsw-alias-border-1,#e5e7eb)}
.cdm4-title{font-size:17px;font-weight:650;line-height:1.35;flex:1 1 auto}
.cdm4-x{border:none;background:transparent;color:var(--dsw-alias-label-secondary,#57606a);font-size:20px;line-height:1;cursor:pointer;padding:2px 6px;border-radius:6px}
.cdm4-sub{font-size:12.5px;line-height:1.6;color:var(--dsw-alias-label-secondary,#57606a);padding:9px 18px 2px}
.cdm4-body{padding:10px 18px 12px;overflow-y:auto;flex:1 1 auto}
.cdm4-row{border:1px solid var(--dsw-alias-border-1,#d8dee4);border-radius:11px;padding:11px 12px;margin:0 0 10px;background:var(--dsw-alias-bg-layer-2,#f6f8fa)}
.cdm4-rowtop{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.cdm4-ver{font-weight:700;font-size:14.5px;font-variant-numeric:tabular-nums}
.cdm4-badge{font-size:11.5px;line-height:1;padding:4px 8px;border-radius:999px;background:#eef2f7;color:#44546a;white-space:nowrap}
.cdm4-date{font-size:11.5px;color:var(--dsw-alias-label-secondary,#57606a);margin-left:auto}
.cdm4-sum{font-size:12px;line-height:1.55;color:var(--dsw-alias-label-secondary,#4b5563);margin-top:6px;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;word-break:break-word}
.cdm4-actions{display:flex;gap:8px;margin-top:9px;flex-wrap:wrap;align-items:center}
.cdm4-btn{border:1px solid var(--dsw-alias-border-1,#c7ced6);background:var(--dsw-alias-bg-layer-1,#ffffff);color:var(--dsw-alias-label-primary,#1f2328);border-radius:8px;padding:5px 11px;font-size:12.5px;cursor:pointer;line-height:1.4}
.cdm4-btn:disabled{opacity:.45;cursor:not-allowed}
.cdm4-btn.adapt[data-on="1"]{background:#1f6feb;border-color:#1f6feb;color:#fff}
.cdm4-btn.skip[data-on="1"]{background:#57606a;border-color:#57606a;color:#fff}
.cdm4-msg{margin:0 18px 8px;padding:8px 10px;border-radius:8px;font-size:12.5px;line-height:1.5;background:#fff4d6;color:#6b4700;white-space:pre-wrap;word-break:break-word}
.cdm4-err{margin:10px 18px 8px;padding:8px 10px;border-radius:8px;font-size:12.5px;line-height:1.5;background:#ffe9e6;color:#9b1c13;white-space:pre-wrap;word-break:break-word}
.cdm4-foot{display:flex;align-items:center;gap:8px;flex-wrap:wrap;padding:10px 18px 14px;border-top:1px solid var(--dsw-alias-border-1,#e5e7eb)}
.cdm4-foot .grow{flex:1 1 auto}
.cdm4-meta{font-size:11.5px;color:var(--dsw-alias-label-secondary,#6b7280);line-height:1.5;padding:2px 18px 10px}
.cdm4-checked{font-size:11.5px;color:var(--dsw-alias-label-secondary,#6b7280);line-height:1.5}
.cdm4-pill{position:fixed;left:290px;bottom:12px;z-index:2147482000;display:inline-flex;align-items:center;gap:6px;padding:6px 11px;border-radius:999px;border:1px solid var(--dsw-alias-border-1,#c7ced6);background:var(--dsw-alias-bg-layer-1,#ffffff);color:var(--dsw-alias-label-primary,#1f2328);box-shadow:0 4px 16px rgba(0,0,0,.18);font-size:12px;line-height:1.3;cursor:pointer;font-family:system-ui,-apple-system,"Segoe UI","Microsoft YaHei",sans-serif}
.cdm4-pillnum{font-weight:700;color:#0b57d0}
.cdm4-status{font-size:11.5px;padding:3px 7px;border-radius:999px;white-space:nowrap}
.cdm4-empty{font-size:13px;color:var(--dsw-alias-label-secondary,#57606a);padding:12px 2px}
.cdm4-primary{background:#1f6feb;border-color:#1f6feb;color:#fff;font-weight:600}
`

    function VersionQueueOverlay() {
      const [data, setData] = useState(null)
      const [err, setErr] = useState(null)
      const [open, setOpen] = useState(false)
      const [mode, setMode] = useState('auto') // 'auto' | 'queue'
      const [choices, setChoices] = useState({})
      const [busy, setBusy] = useState(false)
      const [message, setMessage] = useState(null)
      const [refreshing, setRefreshing] = useState(false)
      const interactedRef = useRef(false)
      const refreshingRef = useRef(false)

      const load = useCallback(async () => {
        try {
          const d = await apiGet()
          setData(d); setErr(null)
          return d
        } catch (e) { setErr(String((e && e.message) || e)); return null }
      }, [])

      // M5：真正刷新 registry 快照（POST action:'refresh-registry'）。force=true 手动刷新；force=false 服务端按 TTL 节流。
      const refreshRegistry = useCallback(async (force, opts) => {
        const silent = Boolean(opts && opts.silent)
        if (refreshingRef.current) return null
        refreshingRef.current = true
        setRefreshing(true)
        if (!silent) setMessage(null)
        try {
          const d = await apiRefreshRegistry(force)
          setData(d); setErr(null)
          // 合并选择：保留用户已做的选择，只为新出现的版本补默认；绝不重置已有选择。
          setChoices((prev) => mergeChoices(prev, d))
          const info = d && d.registryRefresh
          if (info && info.ok === false) {
            setMessage(T.refreshFail + String(info.error || 'unknown'))
          } else if (!silent) {
            setMessage(T.refreshOk + fmtLastChecked(d && d.registry && d.registry.fetchedAt))
          }
          lastAutoRefreshAttemptAt = Date.now()
          return d
        } catch (e) {
          if (!silent) setMessage(T.refreshFail + String((e && e.message) || e))
          return null
        } finally {
          refreshingRef.current = false
          setRefreshing(false)
        }
      }, [])

      useEffect(() => {
        let alive = true
        apiGet().then((d) => {
          if (!alive || !d) return
          setData(d); setErr(null)
          if (!autoOpenedThisProcess && d && d.prompt && d.prompt.shouldShow === true) {
            autoOpenedThisProcess = true
            setChoices(initialChoices(d)); setMode('auto'); setMessage(null); setOpen(true)
          } else {
            setChoices((prev) => mergeChoices(prev, d))
          }
        }).catch((e) => { if (alive) setErr(String((e && e.message) || e)) })
        // 挂载后延迟 re-fetch 一次（仅 GET，纯读）：激活后台刷新落盘后及时看到新版本/触发自动弹窗。
        // 若用户已有交互或自动弹窗已弹过，不重开、不重置选择；只合并新版本并保留已有 choices。
        const followup = setTimeout(() => {
          apiGet().then((d) => {
            if (!alive || !d) return
            setData(d); setErr(null)
            if (!autoOpenedThisProcess && !interactedRef.current && d && d.prompt && d.prompt.shouldShow === true) {
              autoOpenedThisProcess = true
              setChoices(initialChoices(d)); setMode('auto'); setMessage(null); setOpen(true)
            } else {
              setChoices((prev) => mergeChoices(prev, d))
            }
          }).catch(() => { /* 延迟重拉失败静默：保留已有视图/错误状态 */ })
        }, FOLLOWUP_REFETCH_MS)
        return () => { alive = false; clearTimeout(followup) }
      }, [])

      const openQueue = useCallback(async () => {
        interactedRef.current = true
        setMessage(null); setMode('queue'); setOpen(true)
        const d = await load()
        const fetchedAt = d && d.registry && d.registry.fetchedAt
        // 打开队列时若快照过期/缺失 → 节流触发一次 POST refresh（默认 60s 内最多一次）；未过期不发请求。
        if (isRegistryExpired(fetchedAt) && Date.now() - lastAutoRefreshAttemptAt >= AUTO_REFRESH_MIN_INTERVAL_MS) {
          lastAutoRefreshAttemptAt = Date.now()
          await refreshRegistry(false, { silent: true })
        }
      }, [load, refreshRegistry])

      const choose = (version, value) => {
        interactedRef.current = true
        setChoices((prev) => Object.assign({}, prev, { [version]: prev[version] === value ? null : value }))
      }

      const submitAuto = useCallback(async () => {
        if (!data) return
        const items = (data.prompt && data.prompt.items) || []
        const skips = [], adapts = []
        for (const it of items) {
          if (choices[it.version] === 'skip') skips.push(it.version)
          else if (choices[it.version] === 'adapt') adapts.push(it.version)
        }
        if (skips.length === 0 && adapts.length === 0) { setMessage(T.chooseHint); return }
        setBusy(true); setMessage(null)
        try {
          const notes = []
          if (skips.length > 0) { await apiAction('skip', skips); notes.push(`已跳过 ${skips.length} 个版本（${skips.join('、')}）；仍保留在版本队列，可随时恢复`) }
          if (adapts.length > 0) { await apiAction('request-adapt', adapts); notes.push(`已加入待适配队列 ${adapts.length} 个（${adapts.join('、')}）；等待适配引擎执行，尚未修改任何代码`) }
          const d = await apiGet(); setData(d)
          setMessage(notes.join('\n'))
          if (d && d.prompt && d.prompt.shouldShow === true) { setMode('auto'); setChoices(initialChoices(d)) }
          else { setOpen(false) }
        } catch (e) { setMessage(T.submitFail + String((e && e.message) || e)) } finally { setBusy(false) }
      }, [data, choices])

      const opOnVersion = useCallback(async (op, version) => {
        setBusy(true); setMessage(null)
        try {
          await apiAction(op, [version])
          const note = op === 'request-adapt' ? T.pendingNote : op === 'skip' ? T.skippedNote : T.restoreNote
          setMessage(`${version}：${note}`)
          await load()
        } catch (e) { setMessage(T.submitFail + String((e && e.message) || e)) } finally { setBusy(false) }
      }, [load])

      const pill = open ? null : h('button', { type: 'button', className: 'cdm4-pill', onClick: openQueue, title: '打开版本待处理队列（可恢复已跳过的版本）' },
        h('span', null, T.pill),
        data && data.prompt && data.prompt.newCount > 0 ? h('span', { className: 'cdm4-pillnum' }, `● ${data.prompt.newCount}`) : null,
      )

      if (!open) return h(React.Fragment, null, h('style', null, CSS), pill)

      const items = (data && data.prompt && data.prompt.items) || []
      const versions = (data && data.versions) || []
      const head = mode === 'auto' ? T.title : T.queueTitle
      const sub = mode === 'auto'
        ? `当前运行时 ${data && data.runtimeVersion ? data.runtimeVersion : '未知'}；已适配基线（lastAdapted）${data && data.lastAdapted ? data.lastAdapted : '未知'}。${T.sub}`
        : `当前运行时 ${data && data.runtimeVersion ? data.runtimeVersion : '未知'}；lastAdapted ${data && data.lastAdapted ? data.lastAdapted : '未知'}。共 ${data && data.allVersionsCount ? data.allVersionsCount : versions.length} 个版本，显示 baseline + 候选/已适配。`
      const lastCheckedText = T.lastChecked + fmtLastChecked(data && data.registry && data.registry.fetchedAt)
      return h(React.Fragment, null,
        h('style', null, CSS),
        h('div', { className: 'cdm4-root', role: 'dialog', 'aria-modal': 'true', 'aria-label': head },
          h('div', { className: 'cdm4-card' },
            h('div', { className: 'cdm4-head' },
              h('div', { className: 'cdm4-title' }, head),
              h('button', { type: 'button', className: 'cdm4-x', 'aria-label': T.close, onClick: () => { setOpen(false); setMessage(null) } }, '×'),
            ),
            h('div', { className: 'cdm4-sub' }, sub),
            err ? h('div', { className: 'cdm4-err', role: 'alert' }, `无法读取版本队列：${err}`) : null,
            message ? h('div', { className: 'cdm4-msg', role: 'status' }, message) : null,
            h('div', { className: 'cdm4-body' },
              !data ? h('div', { className: 'cdm4-empty' }, T.loading) : null,
              mode === 'auto'
                ? (items.length === 0 ? h('div', { className: 'cdm4-empty' }, T.emptyList) : items.map((it) => {
                  const status = it.status || 'unknown'
                  const sel = choices[it.version]
                  const hl = Array.isArray(it.highlights) ? it.highlights : []
                  const summary = hl.length > 0 ? hl.slice(0, 2).join('；') : (it.summary || '')
                  return h('div', { className: 'cdm4-row', key: it.version, 'data-version': it.version },
                    h('div', { className: 'cdm4-rowtop' },
                      h('span', { className: 'cdm4-ver' }, 'v' + it.version),
                      h('span', { className: 'cdm4-badge', style: { background: '#e8f1ff', color: '#0b57d0' } }, channelLabel(it.channel)),
                      h('span', { className: 'cdm4-status', style: { background: STATUS_BG[status] || '#eef2f7', color: STATUS_FG[status] || '#44546a' } }, STATUS_LABEL[status] || status),
                      it.isNew ? h('span', { className: 'cdm4-badge', style: { background: '#fff4d6', color: '#8a5a00' } }, '未见过') : null,
                      h('span', { className: 'cdm4-date' }, fmtDate(it.publishedAt)),
                    ),
                    summary ? h('div', { className: 'cdm4-sum', title: summary }, summary) : null,
                    h('div', { className: 'cdm4-actions' },
                      h('button', { type: 'button', className: 'cdm4-btn adapt', 'data-on': sel === 'adapt' ? '1' : '0', 'aria-pressed': sel === 'adapt', disabled: busy, onClick: () => choose(it.version, 'adapt') }, T.start),
                      h('button', { type: 'button', className: 'cdm4-btn skip', 'data-on': sel === 'skip' ? '1' : '0', 'aria-pressed': sel === 'skip', disabled: busy, onClick: () => choose(it.version, 'skip') }, T.skip),
                      sel === 'adapt' ? h('span', { className: 'cdm4-date' }, '将加入待适配队列，尚未改代码') : null,
                    ),
                  )
                }))
                : (versions.length === 0 ? h('div', { className: 'cdm4-empty' }, T.noQueue) : versions.map((v) => {
                  const status = v.status || 'unknown'
                  const canAdapt = ['unknown', 'seen', 'failed', 'skipped', 'pending'].includes(status)
                  const canSkip = ['unknown', 'seen', 'failed'].includes(status)
                  const canRestore = ['skipped', 'pending'].includes(status)
                  return h('div', { className: 'cdm4-row', key: v.version },
                    h('div', { className: 'cdm4-rowtop' },
                      h('span', { className: 'cdm4-ver' }, 'v' + v.version),
                      h('span', { className: 'cdm4-badge', style: { background: '#e8f1ff', color: '#0b57d0' } }, channelLabel(v.channel)),
                      h('span', { className: 'cdm4-status', style: { background: STATUS_BG[status] || '#eef2f7', color: STATUS_FG[status] || '#44546a' } }, STATUS_LABEL[status] || status),
                      h('span', { className: 'cdm4-date' }, fmtDate(v.publishedAt)),
                    ),
                    v.summary ? h('div', { className: 'cdm4-sum', title: v.summary }, v.summary) : null,
                    (canAdapt || canSkip || canRestore) ? h('div', { className: 'cdm4-actions' },
                      canAdapt && status !== 'pending' ? h('button', { type: 'button', className: 'cdm4-btn adapt', disabled: busy, onClick: () => opOnVersion('request-adapt', v.version) }, T.start) : null,
                      status === 'pending' ? h('span', { className: 'cdm4-date' }, T.pendingNote) : null,
                      canSkip ? h('button', { type: 'button', className: 'cdm4-btn skip', disabled: busy, onClick: () => opOnVersion('skip', v.version) }, T.skip) : null,
                      canRestore ? h('button', { type: 'button', className: 'cdm4-btn', disabled: busy, onClick: () => opOnVersion('unskip', v.version) }, T.restore) : null,
                    ) : (status === 'adapted' && v.commit ? h('div', { className: 'cdm4-sum' }, 'commit ' + v.commit) : null),
                  )
                })),
            ),
            h('div', { className: 'cdm4-foot' },
              mode === 'auto'
                ? h(React.Fragment, null,
                  h('button', { type: 'button', className: 'cdm4-btn', disabled: busy, onClick: () => { setOpen(false); setMessage(null) } }, T.later),
                  h('span', { className: 'cdm4-checked', title: 'registry 快照的 fetchedAt（本地时间）' }, lastCheckedText),
                  h('span', { className: 'grow' }),
                  h('button', { type: 'button', className: 'cdm4-btn', disabled: busy, onClick: openQueue }, T.pill),
                  h('button', { type: 'button', className: 'cdm4-btn cdm4-primary', disabled: busy, onClick: submitAuto }, busy ? '提交中…' : T.confirm),
                )
                : h(React.Fragment, null,
                  h('button', { type: 'button', className: 'cdm4-btn', disabled: busy || refreshing, onClick: () => { interactedRef.current = true; void refreshRegistry(true) } }, refreshing ? T.refreshing : T.refresh),
                  h('span', { className: 'cdm4-checked', title: 'registry 快照的 fetchedAt（本地时间）' }, lastCheckedText),
                  h('span', { className: 'grow' }),
                  h('button', { type: 'button', className: 'cdm4-btn', onClick: () => { setOpen(false); setMessage(null) } }, T.close),
                ),
            ),
            h('div', { className: 'cdm4-meta' },
              '只读基线：开始适配仅写入待适配请求（pending），不会自动安装 0.4 或修改插件代码；跳过（skipped）保留在队列，可从「版本队列」恢复。关闭窗口不选择 → 保持未见过，下次启动仍会提示。本进程只自动弹一次。',
            ),
          ),
        ),
      )
    }

    function apply(ctx) {
      const register = () => ctx.slots.register(
        { name: 'shell.overlay', id: 'compat-doctor-version-queue', order: 70, label: () => '版本适配队列' },
        VersionQueueOverlay,
      )
      if (typeof ctx.effect === 'function') {
        ctx.effect(() => ctx.slots.inject('shell.overlay', register), 'compat-doctor: version queue overlay')
      } else {
        ctx.slots.inject('shell.overlay', register)
      }
    }

    return { inject: ['slots'], apply, T, VersionQueueOverlay, initialChoices, mergeChoices, fmtDate, fmtRelative, fmtLastChecked, isRegistryExpired, channelLabel }
  },
})
