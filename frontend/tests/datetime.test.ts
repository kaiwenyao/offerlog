import { describe, expect, it } from 'vitest'
import { formatBytes, isoToLocalInput, leadSecondsLabel, localInputToIso } from '../src/lib/datetime'

describe('datetime-local <-> RFC3339 conversion', () => {
  it('converts datetime-local to timezone-aware RFC3339 UTC ISO via toISOString()', () => {
    const iso = localInputToIso('2026-12-24T17:00')
    expect(iso).toBe(new Date('2026-12-24T17:00').toISOString())
    expect(iso).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/)
    expect(iso).not.toBe('2026-12-24T17:00')
  })

  it('prefills business occurredAt back into local input losslessly (not createdAt/now)', () => {
    const occurredAt = localInputToIso('2026-05-18T09:30')
    const back = isoToLocalInput(occurredAt)
    expect(back).toBe('2026-05-18T09:30')
    expect(localInputToIso(back)).toBe(occurredAt)
  })

  it('returns empty string for invalid/empty inputs', () => {
    expect(localInputToIso('')).toBe('')
    expect(localInputToIso('not-a-date')).toBe('')
    expect(isoToLocalInput(null)).toBe('')
    expect(isoToLocalInput('invalid')).toBe('')
  })

  it('formats byte sizes and reminder lead times', () => {
    expect(formatBytes(500)).toBe('500 B')
    expect(formatBytes(2048)).toBe('2.0 KB')
    expect(leadSecondsLabel(0)).toContain('准时')
    expect(leadSecondsLabel(3600)).toBe('提前 1 小时')
    expect(leadSecondsLabel(86400)).toBe('提前 1 天')
  })
})
