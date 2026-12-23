import type { AuthResponse, Page } from './types'

export class ApiError extends Error {
  readonly status: number
  readonly code: string
  /** Raw `error.message` returned by the backend (may differ from friendly message). */
  readonly serverMessage: string

  constructor(status: number, code: string, message: string, serverMessage?: string) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.code = code
    this.serverMessage = serverMessage ?? message
  }
}

export function errorMessage(err: unknown): string {
  if (err instanceof Error && err.message) return err.message
  if (typeof err === 'string' && err) return err
  return '操作失败，请稍后重试'
}

// In-memory CSRF token only — never persisted to localStorage/sessionStorage.
let csrfToken: string | null = null

export function getCsrf(): string | null {
  return csrfToken
}

export function setCsrf(token: string | null): void {
  csrfToken = token
}

export type QueryValue = string | number | boolean | null | undefined | readonly string[]

/**
 * Builds `?a=1&b=2` using URLSearchParams. Empty strings/null/undefined and empty
 * arrays are omitted so `?status=` (a 400 on this backend) is never sent.
 */
export function buildQuery(params?: Record<string, QueryValue>): string {
  if (!params) return ''
  const sp = new URLSearchParams()
  for (const [key, raw] of Object.entries(params)) {
    if (raw === undefined || raw === null) continue
    if (typeof raw === 'string') {
      if (raw !== '') sp.set(key, raw)
      continue
    }
    if (Array.isArray(raw)) {
      if (raw.length > 0) sp.set(key, raw.join(','))
      continue
    }
    sp.set(key, String(raw))
  }
  const s = sp.toString()
  return s ? `?${s}` : ''
}

export function pageUrl(
  path: string,
  opts: { limit?: number; cursor?: string | null; query?: Record<string, QueryValue> } = {},
): string {
  const qs = buildQuery({
    ...opts.query,
    ...(opts.limit !== undefined ? { limit: opts.limit } : {}),
    ...(opts.cursor ? { cursor: opts.cursor } : {}),
  })
  if (!qs) return path
  return path.includes('?') ? `${path}&${qs.slice(1)}` : `${path}${qs}`
}

export interface RequestOptions {
  signal?: AbortSignal
  /** Suppress global 401 -> login event (used for login/register/bootstrap probes). */
  skipUnauthorizedEvent?: boolean
  _csrfRetried?: boolean
}

function friendlyErrorMessage(status: number, code: string, serverMessage: string, path: string): string {
  if (path === '/api/auth/login' && status === 401) return '邮箱或密码错误'
  switch (code) {
    case 'registration_closed':
      return '当前实例未开放自助注册，请联系管理员建号'
    case 'email_taken':
      return '该邮箱已被注册，请直接登录或更换邮箱'
    case 'stale_status':
      return '申请状态已发生变化，请查看最新状态后重试（' + serverMessage + '）'
    case 'invalid_transition':
      return '当前大状态不允许这样流转（' + serverMessage + '）'
    case 'invalid_reopen':
      return '只有「已拒绝」或「收到 Offer」的申请可以重开到有进展（' + serverMessage + '）'
    case 'events_require_in_progress':
      return '只有「有进展」状态的申请可以新增小事件，请先流转或重开（' + serverMessage + '）'
    case 'duplicate_view_name':
      return '已存在同名的保存视图，请换一个名称'
    case 'invalid_timezone':
      return '时区无效，请填写合法的 IANA 时区名称，例如 Asia/Shanghai（' + serverMessage + '）'
    case 'invalid_event':
      if (serverMessage.includes('future occurredAt')) {
        return `除「与 HR 约定面试」外，其他事件时间不能晚于当前时间，请改成实际发生的时间。（后端提示：${serverMessage}）`
      }
      return '事件类型或时间无效：' + serverMessage
    case 'file_too_large':
    case 'invalid_multipart':
      return '文件超过大小限制或上传内容不完整（' + serverMessage + '）'
    case 'unsupported_file_type':
      return '不支持的文件类型，或文件内容与扩展名不符（' + serverMessage + '）'
    case 'quota_exceeded':
      return '附件存储空间配额已满（' + serverMessage + '）'
    case 'preview_not_supported':
      return '浏览器不支持直接预览此格式，请下载查看'
    case 'csrf_invalid':
      return '安全令牌校验未通过，请刷新页面后重试'
    case 'unauthorized':
      return status === 401 ? '登录状态已失效，请重新登录' : serverMessage
    default:
      return serverMessage || `请求失败（HTTP ${status}）`
  }
}

async function parseBody(res: Response): Promise<unknown> {
  if (res.status === 204) return undefined
  const text = await res.text()
  if (!text) return undefined
  try {
    return JSON.parse(text)
  } catch {
    return text
  }
}

async function rawRequest<T>(method: string, path: string, body?: unknown, opts: RequestOptions = {}): Promise<T> {
  const upper = method.toUpperCase()
  const headers: Record<string, string> = {}
  let payload: BodyInit | undefined

  if (typeof FormData !== 'undefined' && body instanceof FormData) {
    payload = body
    // Never set Content-Type for FormData: browser adds the multipart boundary.
  } else if (body !== undefined) {
    headers['Content-Type'] = 'application/json'
    payload = JSON.stringify(body)
  }

  const isRead = upper === 'GET' || upper === 'HEAD' || upper === 'OPTIONS'
  if (!isRead && csrfToken) headers['X-CSRF-Token'] = csrfToken

  const res = await fetch(path, {
    method: upper,
    credentials: 'same-origin',
    headers,
    body: payload,
    signal: opts.signal,
  })

  const data = await parseBody(res)
  if (res.ok) return data as T

  const errObj =
    data && typeof data === 'object' && 'error' in data
      ? (data as { error?: { code?: unknown; message?: unknown } }).error
      : undefined
  const code = typeof errObj?.code === 'string' ? errObj.code : 'http_' + res.status
  const serverMessage =
    typeof errObj?.message === 'string' && errObj.message
      ? errObj.message
      : typeof data === 'string' && data
        ? data
        : res.statusText || `HTTP ${res.status}`

  // A stale/missing CSRF token can self-heal once via GET /api/me.
  if (res.status === 403 && code === 'csrf_invalid' && !isRead && !opts._csrfRetried) {
    const refreshed = await refreshSession({ signal: opts.signal })
    if (refreshed) {
      return rawRequest<T>(method, path, body, { ...opts, _csrfRetried: true })
    }
  }

  if (res.status === 401) {
    if (path === '/api/me') {
      setCsrf(null)
    } else if (!opts.skipUnauthorizedEvent && path !== '/api/auth/login' && path !== '/api/auth/register') {
      setCsrf(null)
      if (typeof window !== 'undefined') window.dispatchEvent(new Event('offerlog:unauthorized'))
    }
  }

  throw new ApiError(res.status, code, friendlyErrorMessage(res.status, code, serverMessage, path), serverMessage)
}

export const api = {
  get: <T>(path: string, opts?: RequestOptions) => rawRequest<T>('GET', path, undefined, opts),
  post: <T>(path: string, body?: unknown, opts?: RequestOptions) => rawRequest<T>('POST', path, body, opts),
  patch: <T>(path: string, body?: unknown, opts?: RequestOptions) => rawRequest<T>('PATCH', path, body, opts),
  put: <T>(path: string, body?: unknown, opts?: RequestOptions) => rawRequest<T>('PUT', path, body, opts),
  del: <T = void>(path: string, opts?: RequestOptions) => rawRequest<T>('DELETE', path, undefined, opts),
  upload: <T>(path: string, formData: FormData, opts?: RequestOptions) => rawRequest<T>('POST', path, formData, opts),
}

export async function fetchPage<T>(
  path: string,
  opts: { limit?: number; cursor?: string | null; query?: Record<string, QueryValue>; signal?: AbortSignal } = {},
): Promise<Page<T>> {
  return api.get<Page<T>>(pageUrl(path, opts), { signal: opts.signal })
}

/**
 * Fetches cursor pages with `limit` (default 200) until `nextCursor` is null.
 * Unbounded unless `maxPages` explicitly given; guards against repeated cursors.
 */
export async function fetchAllPages<T>(
  path: string,
  opts: { limit?: number; query?: Record<string, QueryValue>; maxPages?: number; signal?: AbortSignal } = {},
): Promise<T[]> {
  const limit = opts.limit ?? 200
  const maxPages = opts.maxPages ?? Number.POSITIVE_INFINITY
  const out: T[] = []
  const seen = new Set<string>()
  let cursor: string | null = null
  for (let page = 0; page < maxPages; page++) {
    const res: Page<T> = await fetchPage<T>(path, { limit, cursor, query: opts.query, signal: opts.signal })
    out.push(...(res.items ?? []))
    cursor = res.nextCursor || null
    if (!cursor) return out
    if (seen.has(cursor)) throw new Error('分页游标重复，已停止加载以避免死循环')
    seen.add(cursor)
  }
  return out
}

/** Calls GET /api/me to restore cookie session and refresh in-memory csrfToken. */
export async function refreshSession(opts: { signal?: AbortSignal } = {}): Promise<AuthResponse | null> {
  const res = await fetch('/api/me', {
    method: 'GET',
    credentials: 'same-origin',
    signal: opts.signal,
  })
  if (res.status === 401) {
    setCsrf(null)
    return null
  }
  const data = await parseBody(res)
  if (!res.ok) {
    const errObj = (data as { error?: { code?: string; message?: string } } | undefined)?.error
    throw new ApiError(
      res.status,
      errObj?.code ?? 'http_' + res.status,
      errObj?.message ?? `获取会话失败（HTTP ${res.status}）`,
    )
  }
  const auth = data as AuthResponse
  setCsrf(auth.csrfToken)
  return auth
}

export async function login(body: { email: string; password: string }): Promise<AuthResponse> {
  const auth = await api.post<AuthResponse>('/api/auth/login', body, { skipUnauthorizedEvent: true })
  setCsrf(auth.csrfToken)
  return auth
}

export async function register(body: { email: string; password: string; name: string }): Promise<AuthResponse> {
  const auth = await api.post<AuthResponse>('/api/auth/register', body, { skipUnauthorizedEvent: true })
  setCsrf(auth.csrfToken)
  return auth
}

export async function logout(): Promise<void> {
  try {
    await api.post<void>('/api/auth/logout')
  } finally {
    setCsrf(null)
  }
}
