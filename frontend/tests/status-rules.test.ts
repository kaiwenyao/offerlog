import { describe, expect, it } from 'vitest'
import { STATUS_ORDER, availableStatusActions, canReopen, canTransition } from '../src/lib/status'
import { allowsFutureTime, canCreateEventInStatus, sortEventsAsc } from '../src/lib/events'
import type { ApplicationEvent, EventType, Status } from '../src/lib/types'

describe('status & event domain rules', () => {
  const statuses: Status[] = ['APPLIED', 'IN_PROGRESS', 'REJECTED', 'OFFER']

  it('allows ONLY the four legal normal transitions, never in-place or arbitrary jumps', () => {
    const expected: Record<Status, Status[]> = {
      APPLIED: ['IN_PROGRESS', 'REJECTED'],
      IN_PROGRESS: ['OFFER', 'REJECTED'],
      REJECTED: [],
      OFFER: [],
    }
    for (const from of statuses) {
      for (const to of statuses) {
        expect(canTransition(from, to)).toBe(expected[from].includes(to))
      }
    }
  })

  it('reopen is only allowed from REJECTED or OFFER back to IN_PROGRESS', () => {
    for (const s of statuses) {
      expect(canReopen(s)).toBe(s === 'REJECTED' || s === 'OFFER')
      const actions = availableStatusActions(s)
      const kinds = actions.map((a) => a.kind)
      if (s === 'REJECTED' || s === 'OFFER') {
        expect(actions).toHaveLength(1)
        expect(actions[0]).toMatchObject({ kind: 'reopen', to: 'IN_PROGRESS' })
        expect(kinds).not.toContain('transition')
      } else {
        expect(kinds).not.toContain('reopen')
        for (const a of actions) {
          expect(a.kind).toBe('transition')
          if (a.kind === 'transition') expect(canTransition(s, a.to)).toBe(true)
        }
      }
    }
  })

  it('new events only in IN_PROGRESS, future time only for INTERVIEW_SCHEDULED', () => {
    for (const s of statuses) expect(canCreateEventInStatus(s)).toBe(s === 'IN_PROGRESS')
    const types: EventType[] = [
      'OA_RECEIVED',
      'OA_COMPLETED',
      'INTERVIEW_INVITED',
      'INTERVIEW_SCHEDULED',
      'INTERVIEW_COMPLETED',
    ]
    for (const t of types) expect(allowsFutureTime(t)).toBe(t === 'INTERVIEW_SCHEDULED')
  })

  it('sorts events ascending by (occurredAt, id) without mutating input', () => {
    const mk = (id: string, occurredAt: string): ApplicationEvent => ({
      id,
      occurredAt,
      applicationId: 'a',
      type: 'OA_RECEIVED',
      note: '',
      createdAt: occurredAt,
      updatedAt: occurredAt,
    })
    const input = [mk('b', '2026-02-02T10:00:00Z'), mk('c', '2026-02-01T10:00:00Z'), mk('a', '2026-02-02T10:00:00Z')]
    const sorted = sortEventsAsc(input)
    expect(sorted.map((e) => e.id)).toEqual(['c', 'a', 'b'])
    expect(input.map((e) => e.id)).toEqual(['b', 'c', 'a'])
  })

  it('has exactly 4 statuses in fixed order', () => {
    expect(STATUS_ORDER).toEqual(['APPLIED', 'IN_PROGRESS', 'REJECTED', 'OFFER'])
  })
})
