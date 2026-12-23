import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError, api, getCsrf, login, setCsrf } from '../src/lib/api'

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(body === undefined ? null : JSON.stringify(body), {
    status,
    headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
  })
}

describe('API client (CSRF, credentials, FormData, strict JSON)', () => {
  const fetchMock = vi.fn()

  beforeEach(() => {
    setCsrf('csrf-token-1')
    fetchMock.mockReset()
    vi.stubGlobal('fetch', fetchMock)
    localStorage.clear()
  })

  afterEach(() => {
    setCsrf(null)
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('sends credentials: same-origin and X-CSRF-Token on non-GET JSON requests', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ id: 'uuid-1' }, 201))
    const body = { company: 'Acme', position: 'Engineer', notes: 'hi' }
    await api.post('/api/applications', body)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(url).toBe('/api/applications')
    expect(init.method).toBe('POST')
    expect(init.credentials).toBe('same-origin')
    const headers = init.headers as Record<string, string>
    expect(headers['X-CSRF-Token']).toBe('csrf-token-1')
    expect(headers['Content-Type']).toBe('application/json')
    expect(JSON.parse(String(init.body))).toEqual(body)
    expect(localStorage.length).toBe(0)
  })

  it('never attaches CSRF header on GET', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ items: [], nextCursor: null }))
    await api.get('/api/applications')
    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(init.credentials).toBe('same-origin')
    expect(init.headers as Record<string, string>).not.toHaveProperty('X-CSRF-Token')
    expect(init.headers as Record<string, string>).not.toHaveProperty('Content-Type')
  })

  it('sends FormData without manually setting Content-Type but with CSRF', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ id: 'file-1' }, 201))
    const fd = new FormData()
    fd.append('file', new Blob(['%PDF-1.4'], { type: 'application/pdf' }), 'a.pdf')
    await api.upload('/api/applications/abc/files', fd)
    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(init.body).toBeInstanceOf(FormData)
    expect(init.body).toBe(fd)
    const keys = Object.keys(init.headers as Record<string, string>).map((k) => k.toLowerCase())
    expect(keys).not.toContain('content-type')
    expect(keys).toContain('x-csrf-token')
  })

  it('supports bodyless POST (logout / notifications read) with CSRF and no Content-Type', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse(undefined, 204))
    const out = await api.post('/api/auth/logout')
    expect(out).toBeUndefined()
    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(init.body).toBeUndefined()
    expect(init.headers as Record<string, string>).toHaveProperty('X-CSRF-Token', 'csrf-token-1')
    expect(init.headers as Record<string, string>).not.toHaveProperty('Content-Type')
  })

  it('refreshes CSRF via GET /api/me once on 403 csrf_invalid and retries', async () => {
    const user = { id: 'u1', email: 'a@b.c', name: 'A', createdAt: '', updatedAt: '' }
    fetchMock
      .mockResolvedValueOnce(jsonResponse({ error: { code: 'csrf_invalid', message: 'bad token' } }, 403))
      .mockResolvedValueOnce(jsonResponse({ user, csrfToken: 'csrf-fresh' }))
      .mockResolvedValueOnce(jsonResponse({ id: 'e1' }, 201))

    const result = await api.post<{ id: string }>('/api/applications/a/events', {
      type: 'OA_RECEIVED',
      occurredAt: '2026-01-01T00:00:00.000Z',
    })
    expect(result.id).toBe('e1')
    expect(fetchMock).toHaveBeenCalledTimes(3)
    expect(fetchMock.mock.calls[1][0]).toBe('/api/me')
    const retryInit = fetchMock.mock.calls[2][1] as RequestInit
    expect((retryInit.headers as Record<string, string>)['X-CSRF-Token']).toBe('csrf-fresh')
    expect(getCsrf()).toBe('csrf-fresh')
  })

  it('handles login 401 without dispatching global unauthorized, and shows Chinese message', async () => {
    const spy = vi.fn()
    window.addEventListener('offerlog:unauthorized', spy)
    fetchMock.mockResolvedValueOnce(jsonResponse({ error: { code: 'unauthorized', message: 'invalid email or password' } }, 401))
    await expect(login({ email: 'a@b.c', password: 'wrong-password' })).rejects.toMatchObject({
      status: 401,
      message: '邮箱或密码错误',
    })
    expect(spy).not.toHaveBeenCalled()
    window.removeEventListener('offerlog:unauthorized', spy)
  })

  it('dispatches offerlog:unauthorized on protected 401', async () => {
    const spy = vi.fn()
    window.addEventListener('offerlog:unauthorized', spy)
    fetchMock.mockResolvedValueOnce(jsonResponse({ error: { code: 'unauthorized', message: 'sign in required' } }, 401))
    await expect(api.get('/api/applications')).rejects.toBeInstanceOf(ApiError)
    expect(spy).toHaveBeenCalledTimes(1)
    expect(getCsrf()).toBeNull()
    window.removeEventListener('offerlog:unauthorized', spy)
  })

  it('maps registration_closed 403 to the required guidance copy', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ error: { code: 'registration_closed', message: 'closed' } }, 403))
    await expect(api.post('/api/auth/register', { email: 'x@y.z', password: '1234567890', name: 'X' })).rejects.toThrow(
      '当前实例未开放自助注册，请联系管理员建号',
    )
  })

  it('shows backend error message for invalid future event time (400)', async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse({ error: { code: 'invalid_event', message: 'invalid event: only INTERVIEW_SCHEDULED may use a future occurredAt' } }, 400),
    )
    await expect(
      api.post('/api/applications/a/events', { type: 'OA_RECEIVED', occurredAt: '2099-01-01T00:00:00.000Z' }),
    ).rejects.toThrow(/不能晚于当前时间.*only INTERVIEW_SCHEDULED/s)
  })
})
