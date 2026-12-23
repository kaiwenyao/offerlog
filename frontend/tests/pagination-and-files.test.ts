import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { buildQuery, fetchAllPages, pageUrl, setCsrf } from '../src/lib/api'
import { previewKind, validateFileCandidate } from '../src/lib/files'

describe('query building & cursor pagination', () => {
  beforeEach(() => setCsrf('tok'))
  afterEach(() => vi.unstubAllGlobals())

  it('omits empty status/cursor/q values and encodes opaque cursors', () => {
    const qs = buildQuery({ status: '', q: undefined, cursor: 'abc+/=_-123', limit: 200, tags: ['APPLIED', 'OFFER'] })
    const parsed = new URL('http://localhost' + qs).searchParams
    expect(parsed.has('status')).toBe(false)
    expect(parsed.has('q')).toBe(false)
    expect(parsed.get('cursor')).toBe('abc+/=_-123')
    expect(parsed.get('limit')).toBe('200')
    expect(parsed.get('tags')).toBe('APPLIED,OFFER')
  })

  it('pageUrl appends limit and cursor cleanly even when path already has query', () => {
    const url = pageUrl('/api/search?q=react', { limit: 50, cursor: 'eyJ0IjoidCJ9' })
    const u = new URL('http://localhost' + url)
    expect(u.searchParams.get('q')).toBe('react')
    expect(u.searchParams.get('limit')).toBe('50')
    expect(u.searchParams.get('cursor')).toBe('eyJ0IjoidCJ9')
  })

  it('fetchAllPages follows nextCursor verbatim until null', async () => {
    const fetchMock = vi.fn()
    fetchMock
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ items: [1, 2], nextCursor: 'next+token==' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ items: [3], nextCursor: null }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      )
    vi.stubGlobal('fetch', fetchMock)

    const items = await fetchAllPages<number>('/api/applications', { limit: 200 })
    expect(items).toEqual([1, 2, 3])
    expect(fetchMock).toHaveBeenCalledTimes(2)
    const secondUrl = new URL('http://localhost' + String(fetchMock.mock.calls[1][0]))
    expect(secondUrl.searchParams.get('cursor')).toBe('next+token==')
  })

  it('fetchAllPages loads more than 50 pages by default and stops on repeated cursor', async () => {
    let n = 0
    const fetchMock = vi.fn(async () => {
      n++
      return new Response(
        JSON.stringify({ items: [n], nextCursor: n < 65 ? 'page-' + n : null }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      )
    })
    vi.stubGlobal('fetch', fetchMock)
    const items = await fetchAllPages<number>('/api/applications', { limit: 1 })
    expect(items).toHaveLength(65)
    expect(fetchMock).toHaveBeenCalledTimes(65)

    // Repeated non-null cursor must throw rather than loop forever.
    const loopMock = vi.fn(async () =>
      new Response(JSON.stringify({ items: [1], nextCursor: 'same-cursor' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    )
    vi.stubGlobal('fetch', loopMock)
    await expect(fetchAllPages('/api/applications')).rejects.toThrow(/游标重复/)
  })
})

describe('attachment preview kind & pre-check', () => {
  it('classifies pdf, image, text and doc/docx correctly', () => {
    expect(previewKind({ filename: 'a.pdf', contentType: 'application/pdf' })).toBe('pdf')
    expect(previewKind({ filename: 'a.png', contentType: 'image/png' })).toBe('image')
    expect(previewKind({ filename: 'a.md', contentType: 'text/plain' })).toBe('text')
    expect(previewKind({ filename: 'a.docx', contentType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' })).toBe(
      'unsupported',
    )
    expect(previewKind({ filename: 'a.doc', contentType: 'application/msword' })).toBe('unsupported')
  })

  it('pre-checks extension and 20 MiB size limit', () => {
    expect(validateFileCandidate({ name: 'cv.pdf', size: 100 })).toBeNull()
    expect(validateFileCandidate({ name: 'x.exe', size: 100 })).not.toBeNull()
    expect(validateFileCandidate({ name: 'big.pdf', size: 21 * 1024 * 1024 })).not.toBeNull()
    expect(validateFileCandidate({ name: 'empty.txt', size: 0 })).not.toBeNull()
  })
})
