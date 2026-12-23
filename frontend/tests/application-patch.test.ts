import { describe, expect, it } from 'vitest'
import { buildApplicationPatch } from '../src/features/detail/ApplicationEditDialog'

describe('buildApplicationPatch strict JSON fields', () => {
  it('returns ONLY the five allowed keys with trimmed company/position/jobUrl and never status/id', () => {
    const dirty = {
      id: 'uuid-should-not-leak',
      status: 'OFFER',
      createdAt: '2026-01-01T00:00:00Z',
      updatedAt: '2026-01-01T00:00:00Z',
      statusChangedAt: '2026-01-01T00:00:00Z',
      company: '  Acme Corp  ',
      position: '  Staff Engineer  ',
      jobUrl: '  https://example.com/job  ',
      jobDescription: 'Keep\nwhitespace ',
      notes: ' note ',
    }
    const patch = buildApplicationPatch(dirty)
    expect(Object.keys(patch).sort()).toEqual(['company', 'jobDescription', 'jobUrl', 'notes', 'position'].sort())
    expect(patch).toEqual({
      company: 'Acme Corp',
      position: 'Staff Engineer',
      jobUrl: 'https://example.com/job',
      jobDescription: 'Keep\nwhitespace ',
      notes: ' note ',
    })
    expect('status' in patch).toBe(false)
    expect('id' in patch).toBe(false)
    expect(JSON.parse(JSON.stringify(patch))).toEqual(patch)
  })

  it('allows clearing optional string fields to empty string', () => {
    const patch = buildApplicationPatch({
      company: 'A',
      position: 'B',
      jobUrl: '',
      jobDescription: '',
      notes: '',
    })
    expect(patch.jobUrl).toBe('')
    expect(patch.jobDescription).toBe('')
    expect(patch.notes).toBe('')
  })
})
