/**
 * compat-doctor 的客户端半边（M4 第一步）：
 * - 挂载点：shell.overlay（只加自己的弹窗/队列浮层，不动 app root）。
 * - 启动后 GET /compat-doctor/api?mode=versions；prompt.shouldShow===true 且本进程尚未弹过 → 显示“发现新的 DSH 版本”弹窗。
 * - 每个候选版本可选「开始适配」（仅提交适配请求 pending：已请求，等待适配引擎；M3 引擎接入前不会自动运行/尚未改任何代码）或「跳过」（skipped：已跳过，保留在队列）。
 * - 提交走同源 JSON POST /compat-doctor/api {action:'queue', op, versions, userNotes?, generalNote?} + 自定义头 x-compat-doctor-action: queue；不读/不存 cookie 或 token。
 * - 常驻「版本队列」小入口可随时打开队列；skipped/pending 可「重新考虑」/「撤回请求」→ 状态改回 seen（只是改状态，不会恢复任何文件/配置/代码；不会再自动弹，但可重新选择开始适配/跳过）。
 * - **真正的 textarea 留言**：每个版本可填 userNote；另有通用「给 AI 的留言」。留言通过同源 POST action:'note' 或 queue 一起保存到插件数据目录 user-notes.json；会由 compat_versions().userNotes 与 compat_user_notes 工具返回给 AI 模型（AI 可见）。不要写密码/令牌。
 * - 同一进程只自动弹一次；用户关掉不选 → 版本保持 unseen，下次启动仍会提示。
 * - React 来自浏览器模块表（require('react')），不安装重复 React。
 */
window.__ModuleLoader__.load({
  id: '@local/dsh-plugin-compat-doctor',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useState, useEffect, useCallback } = React

    const API = '/compat-doctor/api'
    const NS = 'compat-doctor'
    let autoOpenedThisProcess = false

    const NOTE_MAX = 1000
    const T = {
      pill: '版本队列',
      title: '发现新的 DSH 版本，需要适配吗？',
      queueTitle: '版本待处理队列',
      sub: '只读基线之外的候选版本会列在这里。开始适配只是提交「适配请求」，尚未改任何代码；M3 适配引擎接入前不会自动运行，也不会自动改任何东西。',
      start: '开始适配',
      skip: '跳过',
      retract: '撤回请求',
      reconsider: '重新考虑',
      confirm: '确认提交',
      later: '稍后再说',
      close: '关闭',
      refresh: '刷新',
      loading: '正在读取版本队列…',
      noQueue: '当前没有待处理的候选版本。',
      pendingNote: '已请求，等待适配引擎（已提交适配请求，尚未改任何代码；M3 引擎接入前不会自动运行）',
      skippedNote: '已跳过（保留在队列）',
      retractNote: '已撤回请求：只是把状态改回「已看过(seen)」，不会恢复任何文件/配置/代码；之后可重新选择。',
      reconsiderNote: '已重新考虑：只是把状态改回「已看过(seen)」，不会恢复任何文件/配置/代码；之后可重新选择开始适配或跳过。',
      chooseHint: '请为版本选择「开始适配」或「跳过」后再确认。',
      submitFail: '提交失败：',
      emptyList: '当前没有需要展示的版本。',
      versionNoteLabel: '给该版本的留言（可选，AI 可见）',
      generalLabel: '给 AI 的留言（不绑定版本）',
      notePlaceholder: '想对 AI 说的话…（会保存并由 compat_versions / compat_user_notes 工具返回给模型；不要写密码/令牌）',
      noteShortHint: 'AI 可见：会由 compat_versions / compat_user_notes 工具返回给模型；不要写密码/令牌等敏感信息。',
      noteHint: '这条留言会保存到插件数据目录的 user-notes.json，并由 compat_versions / compat_user_notes 工具返回给 AI 模型（模型能看到）。不要写密码/令牌等敏感信息。',
      saveNote: '保存留言',
      savingNote: '保存中…',
      noteSaved: '留言已保存（AI 可通过 compat_versions / compat_user_notes 工具看到）',
      noteCleared: '留言已清除',
      noteSavedVersion: '版本留言已保存（AI 可见）',
      noteSavedGeneral: '给 AI 的留言已保存（AI 可见）',
      noteCharUnit: '字',
    }
    const STATUS_LABEL = { unknown: '新版本', seen: '已看过', pending: '已请求，等待适配引擎', adapting: '适配中', adapted: '已适配', failed: '适配失败', skipped: '已跳过（保留在队列）', baseline: '当前基线' }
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
    async function apiGet() {
      const r = await fetch(API + '?mode=versions', { method: 'GET', headers: { accept: 'application/json' }, credentials: 'same-origin', cache: 'no-store' })
      const j = await r.json()
      if (!r.ok || !j.ok) throw new Error((j && j.error) || ('HTTP ' + r.status))
      return j
    }
    async function apiPost(body) {
      // 与 http.js checkWriteRequest 匹配：同源 JSON + 自定义头；同源 fetch 自动带 Origin/Sec-Fetch-Site。
      const r = await fetch(API, { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json', 'x-compat-doctor-action': 'queue' }, body: JSON.stringify(body) })
      const j = await r.json()
      if (!r.ok || !j.ok) throw new Error((j && j.error) || ('HTTP ' + r.status))
      return j
    }
    async function apiAction(op, versions, note, extra) {
      const payload = { action: 'queue', op, versions, ...(note ? { note } : {}) }
      if (extra && extra.userNotes && Object.keys(extra.userNotes).length > 0) payload.userNotes = extra.userNotes
      if (extra && typeof extra.generalNote === 'string') payload.generalNote = extra.generalNote
      return apiPost(payload)
    }
    async function apiNote(payload) { return apiPost({ action: 'note', ...payload }) }
    function initialChoices(data) {
      const out = {}
      for (const it of (data && data.prompt && data.prompt.items) || []) {
        out[it.version] = (it.status === 'skipped' || it.status === 'pending') ? 'skip' : null
      }
      return out
    }
    function initialNoteDrafts(data) {
      const out = {}
      const saved = (data && data.userNotes && data.userNotes.versionNotes) || {}
      for (const it of (data && data.prompt && data.prompt.items) || []) out[it.version] = saved[it.version] || ''
      for (const v of (data && data.versions) || []) if (out[v.version] === undefined) out[v.version] = saved[v.version] || ''
      return out
    }
    function savedGeneralNote(data) { return (data && data.userNotes && data.userNotes.generalNote) || '' }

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
.cdm4-pill{position:fixed;left:290px;bottom:12px;z-index:2147482000;display:inline-flex;align-items:center;gap:6px;padding:6px 11px;border-radius:999px;border:1px solid var(--dsw-alias-border-1,#c7ced6);background:var(--dsw-alias-bg-layer-1,#ffffff);color:var(--dsw-alias-label-primary,#1f2328);box-shadow:0 4px 16px rgba(0,0,0,.18);font-size:12px;line-height:1.3;cursor:pointer;font-family:system-ui,-apple-system,"Segoe UI","Microsoft YaHei",sans-serif}
.cdm4-pillnum{font-weight:700;color:#0b57d0}
.cdm4-status{font-size:11.5px;padding:3px 7px;border-radius:999px;white-space:nowrap}
.cdm4-empty{font-size:13px;color:var(--dsw-alias-label-secondary,#57606a);padding:12px 2px}
.cdm4-primary{background:#1f6feb;border-color:#1f6feb;color:#fff;font-weight:600}
.cdm4-notebox{margin-top:9px;padding-top:8px;border-top:1px dashed var(--dsw-alias-border-1,#d0d7de)}
.cdm4-note-label{display:block;font-size:12px;font-weight:600;color:var(--dsw-alias-label-secondary,#44546a);margin-bottom:4px}
.cdm4-textarea{width:100%;box-sizing:border-box;resize:vertical;min-height:44px;font:12.5px/1.55 system-ui,-apple-system,"Segoe UI","Microsoft YaHei",sans-serif;color:var(--dsw-alias-label-primary,#1f2328);background:var(--dsw-alias-bg-layer-1,#ffffff);border:1px solid var(--dsw-alias-border-1,#c7ced6);border-radius:8px;padding:7px 9px}
.cdm4-note-actions{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-top:5px}
.cdm4-note-hint{font-size:11.5px;line-height:1.5;color:var(--dsw-alias-label-secondary,#6b7280);flex:1 1 auto}
.cdm4-general{margin-top:12px;padding:10px 12px;border:1px solid var(--dsw-alias-border-1,#d8dee4);border-radius:11px;background:var(--dsw-alias-bg-layer-2,#f6f8fa)}
.cdm4-general .cdm4-note-label{font-size:12.5px}
.cdm4-counter{font-size:11px;color:var(--dsw-alias-label-secondary,#6b7280);margin-left:4px;font-variant-numeric:tabular-nums}
`

    function VersionQueueOverlay() {
      const [data, setData] = useState(null)
      const [err, setErr] = useState(null)
      const [open, setOpen] = useState(false)
      const [mode, setMode] = useState('auto') // 'auto' | 'queue'
      const [choices, setChoices] = useState({})
      const [busy, setBusy] = useState(false)
      const [message, setMessage] = useState(null)
      const [noteDrafts, setNoteDrafts] = useState({})
      const [generalDraft, setGeneralDraft] = useState('')
      const [noteBusy, setNoteBusy] = useState(null)

      const hydrateDrafts = useCallback((d) => {
        setNoteDrafts(initialNoteDrafts(d)); setGeneralDraft(savedGeneralNote(d))
      }, [])

      const load = useCallback(async () => {
        try {
          const d = await apiGet()
          setData(d); setErr(null)
          return d
        } catch (e) { setErr(String((e && e.message) || e)); return null }
      }, [])

      useEffect(() => {
        let alive = true
        apiGet().then((d) => {
          if (!alive) return
          setData(d); setErr(null)
          setNoteDrafts(initialNoteDrafts(d)); setGeneralDraft(savedGeneralNote(d))
          if (!autoOpenedThisProcess && d && d.prompt && d.prompt.shouldShow === true) {
            autoOpenedThisProcess = true
            setChoices(initialChoices(d)); setMode('auto'); setMessage(null); setOpen(true)
          }
        }).catch((e) => { if (alive) setErr(String((e && e.message) || e)) })
        return () => { alive = false }
      }, [])

      const openQueue = useCallback(async () => {
        setMessage(null); setMode('queue'); setOpen(true)
        const d = await load()
        if (d) hydrateDrafts(d)
      }, [load, hydrateDrafts])

      const refreshQueue = useCallback(async () => {
        const d = await load()
        if (d) hydrateDrafts(d)
        if (mode === 'auto' && d) setChoices(initialChoices(d))
      }, [load, mode, hydrateDrafts])

      const choose = (version, value) => setChoices((prev) => Object.assign({}, prev, { [version]: prev[version] === value ? null : value }))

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
          // 随本次确认一起保存每个候选版本的 userNote（trim 由后端做；空串=清除；超长会整次拒绝）
          const userNotes = {}
          for (const it of items) { if (typeof noteDrafts[it.version] === 'string') userNotes[it.version] = noteDrafts[it.version] }
          const extra = Object.keys(userNotes).length > 0 ? { userNotes } : {}
          if (skips.length > 0) { await apiAction('skip', skips, undefined, extra); notes.push(`已跳过 ${skips.length} 个版本（${skips.join('、')}）；已跳过（保留在队列），可随时重新考虑`) }
          if (adapts.length > 0) { await apiAction('request-adapt', adapts, undefined, extra); notes.push(`已提交适配请求 ${adapts.length} 个（${adapts.join('、')}）；已请求，等待适配引擎，尚未修改任何代码`) }
          const d = await apiGet(); setData(d); hydrateDrafts(d)
          setMessage(notes.join('\n'))
          if (d && d.prompt && d.prompt.shouldShow === true) { setMode('auto'); setChoices(initialChoices(d)) }
          else { setOpen(false) }
        } catch (e) { setMessage(T.submitFail + String((e && e.message) || e)) } finally { setBusy(false) }
      }, [data, choices, noteDrafts, hydrateDrafts])

      const opOnVersion = useCallback(async (op, version, fromStatus) => {
        setBusy(true); setMessage(null)
        try {
          await apiAction(op, [version])
          const note = op === 'request-adapt' ? T.pendingNote : op === 'skip' ? T.skippedNote : (fromStatus === 'pending' ? T.retractNote : T.reconsiderNote)
          setMessage(`${version}：${note}`)
          const d = await load()
          if (d) hydrateDrafts(d)
        } catch (e) { setMessage(T.submitFail + String((e && e.message) || e)) } finally { setBusy(false) }
      }, [load, hydrateDrafts])

      const saveVersionNote = useCallback(async (version) => {
        setNoteBusy(version); setMessage(null)
        try {
          const j = await apiNote({ version, note: typeof noteDrafts[version] === 'string' ? noteDrafts[version] : '' })
          const d = await apiGet(); setData(d)
          setNoteDrafts((prev) => Object.assign({}, prev, { [version]: (d.userNotes && d.userNotes.versionNotes && d.userNotes.versionNotes[version]) || '' }))
          setMessage((j.cleared && j.cleared.indexOf(version) >= 0) ? `${version}：${T.noteCleared}` : `${version}：${T.noteSavedVersion}`)
        } catch (e) { setMessage(T.submitFail + String((e && e.message) || e)) } finally { setNoteBusy(null) }
      }, [noteDrafts])

      const saveGeneralNote = useCallback(async () => {
        setNoteBusy('general'); setMessage(null)
        try {
          const j = await apiNote({ note: generalDraft })
          const d = await apiGet(); setData(d); setGeneralDraft(savedGeneralNote(d))
          setMessage((j.cleared && j.cleared.indexOf('general') >= 0) ? T.noteCleared : T.noteSavedGeneral)
        } catch (e) { setMessage(T.submitFail + String((e && e.message) || e)) } finally { setNoteBusy(null) }
      }, [generalDraft])

      const pill = open ? null : h('button', { type: 'button', className: 'cdm4-pill', onClick: openQueue, title: '打开版本队列（可查看/撤回请求或重新考虑，并可给 AI 留言）' },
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
                      sel === 'adapt' ? h('span', { className: 'cdm4-date' }, '将提交适配请求（已请求，等待适配引擎），尚未改代码') : null,
                    ),
                    h('div', { className: 'cdm4-notebox' },
                      h('label', { className: 'cdm4-note-label', htmlFor: 'cdm4-note-' + it.version }, T.versionNoteLabel + ' ' + ((noteDrafts[it.version] || '').length) + '/' + NOTE_MAX + T.noteCharUnit),
                      h('textarea', { id: 'cdm4-note-' + it.version, className: 'cdm4-textarea', rows: 2, maxLength: NOTE_MAX, value: noteDrafts[it.version] || '', placeholder: T.notePlaceholder, disabled: busy || noteBusy === it.version, 'data-note-version': it.version, 'aria-label': '给版本 ' + it.version + ' 的留言（AI 可见）', onChange: (e) => setNoteDrafts((prev) => Object.assign({}, prev, { [it.version]: e.target.value })) }),
                      h('div', { className: 'cdm4-note-actions' },
                        h('button', { type: 'button', className: 'cdm4-btn', disabled: busy || noteBusy === it.version, onClick: () => saveVersionNote(it.version) }, noteBusy === it.version ? T.savingNote : T.saveNote),
                        h('span', { className: 'cdm4-note-hint' }, T.noteShortHint),
                      ),
                    ),
                  )
                }))
                : (versions.length === 0 ? h('div', { className: 'cdm4-empty' }, T.noQueue) : versions.map((v) => {
                  const status = v.status || 'unknown'
                  const canAdapt = ['unknown', 'seen', 'failed', 'skipped', 'pending'].includes(status)
                  const canSkip = ['unknown', 'seen', 'failed'].includes(status)
                  const canRetract = ['skipped', 'pending'].includes(status)
                  return h('div', { className: 'cdm4-row', key: v.version, 'data-version': v.version },
                    h('div', { className: 'cdm4-rowtop' },
                      h('span', { className: 'cdm4-ver' }, 'v' + v.version),
                      h('span', { className: 'cdm4-badge', style: { background: '#e8f1ff', color: '#0b57d0' } }, channelLabel(v.channel)),
                      h('span', { className: 'cdm4-status', style: { background: STATUS_BG[status] || '#eef2f7', color: STATUS_FG[status] || '#44546a' } }, STATUS_LABEL[status] || status),
                      h('span', { className: 'cdm4-date' }, fmtDate(v.publishedAt)),
                    ),
                    v.summary ? h('div', { className: 'cdm4-sum', title: v.summary }, v.summary) : null,
                    (canAdapt || canSkip || canRetract) ? h('div', { className: 'cdm4-actions' },
                      canAdapt && status !== 'pending' ? h('button', { type: 'button', className: 'cdm4-btn adapt', disabled: busy, onClick: () => opOnVersion('request-adapt', v.version) }, T.start) : null,
                      status === 'pending' ? h('span', { className: 'cdm4-date' }, T.pendingNote) : null,
                      canSkip ? h('button', { type: 'button', className: 'cdm4-btn skip', disabled: busy, onClick: () => opOnVersion('skip', v.version) }, T.skip) : null,
                      canRetract && status === 'pending' ? h('button', { type: 'button', className: 'cdm4-btn', disabled: busy, onClick: () => opOnVersion('unskip', v.version, 'pending') }, T.retract) : null,
                      canRetract && status === 'skipped' ? h('button', { type: 'button', className: 'cdm4-btn', disabled: busy, onClick: () => opOnVersion('unskip', v.version, 'skipped') }, T.reconsider) : null,
                      canRetract ? h('span', { className: 'cdm4-note-hint' }, status === 'pending' ? '撤回请求只把状态改回「已看过(seen)」，不会恢复任何文件/配置/代码' : '重新考虑只把状态改回「已看过(seen)」，不会恢复任何文件/配置/代码') : null,
                    ) : (status === 'adapted' && v.commit ? h('div', { className: 'cdm4-sum' }, 'commit ' + v.commit) : null),
                    h('div', { className: 'cdm4-notebox' },
                      h('label', { className: 'cdm4-note-label', htmlFor: 'cdm4-qnote-' + v.version }, T.versionNoteLabel + ' ' + ((noteDrafts[v.version] || '').length) + '/' + NOTE_MAX + T.noteCharUnit),
                      h('textarea', { id: 'cdm4-qnote-' + v.version, className: 'cdm4-textarea', rows: 2, maxLength: NOTE_MAX, value: noteDrafts[v.version] || '', placeholder: T.notePlaceholder, disabled: busy || noteBusy === v.version, 'data-note-version': v.version, 'aria-label': '给版本 ' + v.version + ' 的留言（AI 可见）', onChange: (e) => setNoteDrafts((prev) => Object.assign({}, prev, { [v.version]: e.target.value })) }),
                      h('div', { className: 'cdm4-note-actions' },
                        h('button', { type: 'button', className: 'cdm4-btn', disabled: busy || noteBusy === v.version, onClick: () => saveVersionNote(v.version) }, noteBusy === v.version ? T.savingNote : T.saveNote),
                        h('span', { className: 'cdm4-note-hint' }, T.noteShortHint),
                      ),
                    ),
                  )
                })),
              data ? h('div', { className: 'cdm4-general' },
                h('label', { className: 'cdm4-note-label', htmlFor: 'cdm4-general-note' }, T.generalLabel + ' ' + (generalDraft || '').length + '/' + NOTE_MAX + T.noteCharUnit),
                h('textarea', { id: 'cdm4-general-note', className: 'cdm4-textarea', rows: 3, maxLength: NOTE_MAX, value: generalDraft, placeholder: T.notePlaceholder, disabled: busy || noteBusy === 'general', 'data-note-general': '1', 'aria-label': T.generalLabel, onChange: (e) => setGeneralDraft(e.target.value) }),
                h('div', { className: 'cdm4-note-actions' },
                  h('button', { type: 'button', className: 'cdm4-btn', disabled: busy || noteBusy === 'general', onClick: saveGeneralNote }, noteBusy === 'general' ? T.savingNote : T.saveNote),
                  h('span', { className: 'cdm4-note-hint' }, T.noteHint),
                ),
              ) : null,
            ),
            h('div', { className: 'cdm4-foot' },
              mode === 'auto'
                ? h(React.Fragment, null,
                  h('button', { type: 'button', className: 'cdm4-btn', disabled: busy, onClick: () => { setOpen(false); setMessage(null) } }, T.later),
                  h('span', { className: 'grow' }),
                  h('button', { type: 'button', className: 'cdm4-btn', disabled: busy, onClick: openQueue }, T.pill),
                  h('button', { type: 'button', className: 'cdm4-btn cdm4-primary', disabled: busy, onClick: submitAuto }, busy ? '提交中…' : T.confirm),
                )
                : h(React.Fragment, null,
                  h('button', { type: 'button', className: 'cdm4-btn', disabled: busy, onClick: () => { refreshQueue() } }, T.refresh),
                  h('span', { className: 'grow' }),
                  h('button', { type: 'button', className: 'cdm4-btn', onClick: () => { setOpen(false); setMessage(null) } }, T.close),
                ),
            ),
            h('div', { className: 'cdm4-meta' },
              '只读基线：开始适配仅提交适配请求（pending：已请求，等待适配引擎）；M3 引擎接入前不会自动运行，也不会自动安装 0.4 或修改任何插件代码。跳过（skipped）＝已跳过（保留在队列）。「撤回请求 / 重新考虑」只是把状态改回「已看过(seen)」，不会恢复任何文件/配置/代码，之后可重新选择开始适配或跳过。关闭窗口不选择 → 保持未见过，下次启动仍会提示。本进程只自动弹一次。',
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

    return { inject: ['slots'], apply, T, VersionQueueOverlay, initialChoices, fmtDate, channelLabel }
  },
})
