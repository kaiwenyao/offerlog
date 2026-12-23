import { describe, it, expect, vi } from 'vitest'
import { MAX_FILE_BYTES, previewKind, validateFileCandidate } from '../src/lib/files'
import { formatDateTime, leadSecondsLabel } from '../src/lib/datetime'
import { buildApplicationPatch } from '../src/features/detail/ApplicationEditDialog'

describe('previewKind and validateFileCandidate boundaries', () => {
  it('accepts exactly 20 MiB and rejects 20 MiB + 1 byte', () => {
    expect(MAX_FILE_BYTES).toBe(20 * 1024 * 1024)
    expect(validateFileCandidate({ name: 'exact.pdf', size: MAX_FILE_BYTES })).toBeNull()
    expect(validateFileCandidate({ name: 'over.pdf', size: MAX_FILE_BYTES + 1 })).not.toBeNull()
  })

  it('rejects empty and negative-size candidates even with allowed extensions', () => {
    expect(validateFileCandidate({ name: 'zero.pdf', size: 0 })).toMatch(/为空/)
    expect(validateFileCandidate({ name: 'neg.pdf', size: -1 })).toMatch(/为空/)
  })

  it('allows uppercase extensions like .PDF and all allowed document/image extensions', () => {
    for (const name of ['RESUME.PDF', 'a.Txt', 'b.MD', 'c.DOC', 'd.DOCX', 'e.PNG', 'f.JPG', 'g.JPEG', 'h.WEBP']) {
      expect(validateFileCandidate({ name, size: 1024 })).toBeNull()
    }
    expect(validateFileCandidate({ name: 'archive.pdf.exe', size: 100 })).not.toBeNull()
    expect(validateFileCandidate({ name: 'noext', size: 100 })).not.toBeNull()
  })

  it('previewKind maps .md (with text/markdown or charset params) to text and .jpeg to image', () => {
    expect(previewKind({ filename: 'notes.md', contentType: 'text/markdown; charset=utf-8' })).toBe('text')
    expect(previewKind({ filename: 'notes.MD', contentType: 'application/octet-stream' })).toBe('text')
    expect(previewKind({ filename: 'photo.jpeg', contentType: 'image/jpeg' })).toBe('image')
    expect(previewKind({ filename: 'photo.JPEG', contentType: 'application/octet-stream' })).toBe('image')
    expect(previewKind({ filename: 'doc.PDF', contentType: 'application/pdf; charset=binary' })).toBe('pdf')
    expect(previewKind({ filename: 'resume.docx', contentType: 'application/octet-stream' })).toBe('unsupported')
  })

  it('previewKind uses extension fallback when contentType is missing or generic', () => {
    expect(previewKind({ filename: 'scan.pdf', contentType: '' })).toBe('pdf')
    expect(previewKind({ filename: 'pic.png', contentType: 'application/octet-stream' })).toBe('image')
    expect(previewKind({ filename: 'readme.txt', contentType: '' })).toBe('text')
    expect(previewKind({ filename: 'noext', contentType: '' })).toBe('unsupported')
  })
})

describe('leadSecondsLabel and formatDateTime edge cases', () => {
  it('formats reminder lead times at exact unit boundaries and mixed remainders', () => {
    expect(leadSecondsLabel(0)).toBe('准时提醒（面试开始时）')
    expect(leadSecondsLabel(60)).toBe('提前 1 分钟')
    expect(leadSecondsLabel(3600)).toBe('提前 1 小时')
    expect(leadSecondsLabel(86400)).toBe('提前 1 天')
    expect(leadSecondsLabel(604800)).toBe('提前 7 天')
    expect(leadSecondsLabel(90)).toBe('提前 90 秒')
    expect(leadSecondsLabel(3661)).toBe('提前 3661 秒')
  })

  it('formatDateTime returns em dash for null, undefined, empty or invalid strings and invalid timezone', () => {
    expect(formatDateTime(null)).toBe('—')
    expect(formatDateTime(undefined)).toBe('—')
    expect(formatDateTime('')).toBe('—')
    expect(formatDateTime('not-a-date')).toBe('—')
    expect(formatDateTime('2026-02-30T25:99:99Z')).toBe('—')
    expect(formatDateTime('2026-05-01T12:00:00Z', 'Invalid/Zone')).toBe('—')
  })

  it('formatDateTime formats a valid instant consistently in an explicit timezone', () => {
    const formatted = formatDateTime('2026-05-01T12:30:00Z', 'UTC')
    expect(formatted).toBe(
      new Intl.DateTimeFormat('zh-CN', {
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        hourCycle: 'h23',
        timeZone: 'UTC',
      }).format(new Date('2026-05-01T12:30:00Z')),
    )
  })
})

describe('buildApplicationPatch strict whitelist', () => {
  it('strips extra properties (status, id, timestamps, nested objects) and emits only the 5 allowed keys', () => {
    const input = {
      company: '  字节跳动  ',
      position: '  后端工程师 ',
      jobUrl: ' https://jobs.example.com/1 ',
      jobDescription: '  JD body \n',
      notes: ' keep spaces ',
      status: 'OFFER',
      toStatus: 'REJECTED',
      id: 'app-uuid',
      createdAt: '2026-01-01T00:00:00Z',
      updatedAt: '2026-01-02T00:00:00Z',
      statusChangedAt: '2026-01-02T00:00:00Z',
      extra: { nested: true },
    }
    const patch = buildApplicationPatch(input)
    expect(Object.keys(patch).sort()).toEqual(
      ['company', 'jobDescription', 'jobUrl', 'notes', 'position'].sort(),
    )
    expect(patch).toEqual({
      company: '字节跳动',
      position: '后端工程师',
      jobUrl: 'https://jobs.example.com/1',
      jobDescription: '  JD body \n',
      notes: ' keep spaces ',
    })
    expect('status' in patch).toBe(false)
    expect('id' in patch).toBe(false)
    expect('extra' in patch).toBe(false)
  })
})
