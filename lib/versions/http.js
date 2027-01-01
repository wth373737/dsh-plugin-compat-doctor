/**
 * M4/M5 HTTP 写请求安全护栏（同源 JSON POST：queue 队列写入 + refresh-registry 缓存刷新）。
 * 校验：POST + application/json + Origin 与宿主 origin 完全一致 + Sec-Fetch-Site（若存在）为 same-origin
 *       + 自定义头 x-compat-doctor-action 的值为本次允许的 action（queue 或 refresh-registry）。
 *       缺一不可；body 上限 16KB。GET/HEAD 仍保持只读语义（不刷新 registry、不发写请求）。
 */
export const WRITE_HEADER = 'x-compat-doctor-action'
export const WRITE_HEADER_VALUE = 'queue'
export const WRITE_ACTIONS = Object.freeze(['queue', 'refresh-registry'])
export const MAX_BODY_BYTES = 16 * 1024

function normOrigin(value) {
  try { return new URL(String(value)).origin } catch { return null }
}

/**
 * @param req 请求
 * @param expectedOrigin 宿主 origin
 * @param allowedActions 允许的自定义头 action 值；默认仅 ['queue']（保持 v0.1 调用方兼容）
 * @returns {{ok:boolean, status?:number, reason?:string}}
 */
export function checkWriteRequest(req, expectedOrigin, allowedActions = [WRITE_HEADER_VALUE]) {
  if (!req || req.method !== 'POST') return { ok: false, status: 405, reason: 'method not allowed' }
  const headers = req.headers ?? {}
  const allowed = Array.isArray(allowedActions) && allowedActions.length > 0 ? allowedActions : [WRITE_HEADER_VALUE]
  const ct = String(headers['content-type'] ?? '')
  if (!/^application\/json(?:\s*;|$)/iu.test(ct)) return { ok: false, status: 415, reason: 'content-type must be application/json' }
  const actionHeader = headers[WRITE_HEADER]
  if (!allowed.includes(actionHeader)) {
    return { ok: false, status: 403, reason: `missing required header ${WRITE_HEADER}: ${allowed.join(' | ')}` }
  }
  const expected = normOrigin(expectedOrigin)
  const origin = normOrigin(headers.origin)
  if (!expected || !origin || origin !== expected) return { ok: false, status: 403, reason: 'cross-origin or missing Origin rejected' }
  const sfs = headers['sec-fetch-site']
  if (sfs !== undefined && String(sfs).toLowerCase() !== 'same-origin') return { ok: false, status: 403, reason: `Sec-Fetch-Site rejected: ${String(sfs)}` }
  const cl = headers['content-length']
  if (cl !== undefined && Number(cl) > MAX_BODY_BYTES) return { ok: false, status: 413, reason: `body too large (max ${MAX_BODY_BYTES} bytes)` }
  return { ok: true }
}

/** 读取并解析有限大小的 JSON body；错误带 status 属性。 */
export async function readJsonBody(req, maxBytes = MAX_BODY_BYTES) {
  const chunks = []
  let total = 0
  if (req && typeof req[Symbol.asyncIterator] === 'function') {
    for await (const chunk of req) {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
      total += buf.length
      if (total > maxBytes) { const e = new Error(`body too large (max ${maxBytes} bytes)`); e.status = 413; throw e }
      chunks.push(buf)
    }
  }
  const text = Buffer.concat(chunks).toString('utf8')
  if (text.length > maxBytes) { const e = new Error(`body too large (max ${maxBytes} bytes)`); e.status = 413; throw e }
  try { return JSON.parse(text || '{}') } catch { const e = new Error('invalid JSON body'); e.status = 400; throw e }
}
