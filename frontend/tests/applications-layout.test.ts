import { beforeEach, describe, expect, it } from 'vitest'
import { readApplicationLayout, storeApplicationLayout } from '../src/lib/applicationLayout'

describe('application layout preference', () => {
  beforeEach(() => {
    window.localStorage.clear()
  })

  it('defaults to list when nothing is stored', () => {
    expect(readApplicationLayout()).toBe('list')
    expect(readApplicationLayout(() => null)).toBe('list')
  })

  it('reads stored grid and falls back to list for unknown values', () => {
    expect(readApplicationLayout(() => 'grid')).toBe('grid')
    expect(readApplicationLayout(() => 'board')).toBe('list')
    expect(readApplicationLayout(() => '')).toBe('list')
  })

  it('survives localStorage read/write failures and remembers saved layout', () => {
    const throwingGet = () => {
      throw new Error('SecurityError')
    }
    expect(readApplicationLayout(throwingGet)).toBe('list')
    expect(() =>
      storeApplicationLayout('grid', () => {
        throw new Error('QuotaExceededError')
      }),
    ).not.toThrow()

    storeApplicationLayout('grid')
    expect(readApplicationLayout()).toBe('grid')
    storeApplicationLayout('list')
    expect(readApplicationLayout()).toBe('list')
  })
})
