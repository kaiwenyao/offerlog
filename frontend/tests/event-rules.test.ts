import { describe, it, expect, vi } from 'vitest'
import {
  EVENT_TYPE_META,
  EVENT_TYPE_ORDER,
  allowsFutureTime,
  canCreateEventInStatus,
  isEventType,
  sortEventsAsc,
} from '../src/lib/events'
import {
  NORMAL_TRANSITIONS,
  STATUS_ORDER,
  availableStatusActions,
  canReopen,
  canTransition,
} from '../src/lib/status'
import type { ApplicationEvent, EventType, Status } from '../src/lib/types'

const ALL_TYPES: EventType[] = [
  'OA_RECEIVED',
  'OA_COMPLETED',
  'INTERVIEW_INVITED',
  'INTERVIEW_SCHEDULED',
  'INTERVIEW_COMPLETED',
]

function makeEvent(id: string, occurredAt: string, type: EventType = 'INTERVIEW_SCHEDULED'): ApplicationEvent {
  return {
    id,
    applicationId: 'app-1',
    type,
    occurredAt,
    note: '',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  }
}

describe('sortEventsAsc across multiple OA / interview rounds', () => {
  it('orders repeated rounds by business occurredAt (not entry/createdAt order) and breaks ties by id', () => {
    const events = [
      makeEvent('evt-r3', '2026-03-15T14:00:00.000Z'),
      makeEvent('evt-oa2-b', '2026-02-10T09:00:00.000Z', 'OA_COMPLETED'),
      makeEvent('evt-r1', '2026-02-01T10:00:00.000Z'),
      makeEvent('evt-oa2-a', '2026-02-10T09:00:00.000Z', 'OA_RECEIVED'),
      makeEvent('evt-r2', '2026-02-20T11:30:00.000Z'),
    ]
    const sorted = sortEventsAsc(events)
    expect(sorted.map((e) => e.id)).toEqual([
      'evt-r1',
      'evt-oa2-a',
      'evt-oa2-b',
      'evt-r2',
      'evt-r3',
    ])
    expect(events.map((e) => e.id)).toEqual([
      'evt-r3',
      'evt-oa2-b',
      'evt-r1',
      'evt-oa2-a',
      'evt-r2',
    ])
  })

  it('handles empty and single-item lists and returns a fresh array', () => {
    const one = [makeEvent('only', '2026-01-01T00:00:00Z')]
    const copy = sortEventsAsc(one)
    expect(copy).toEqual(one)
    expect(copy).not.toBe(one)
    expect(sortEventsAsc([])).toEqual([])
  })
})

describe('event metadata business meanings', () => {
  it('gives all 5 event types distinct non-empty timeLabels and labels matching keys', () => {
    expect(EVENT_TYPE_ORDER).toEqual(ALL_TYPES)
    const timeLabels = ALL_TYPES.map((t) => EVENT_TYPE_META[t].timeLabel)
    expect(new Set(timeLabels).size).toBe(5)
    for (const t of ALL_TYPES) {
      expect(EVENT_TYPE_META[t].value).toBe(t)
      expect(EVENT_TYPE_META[t].timeLabel.trim()).not.toBe('')
      expect(EVENT_TYPE_META[t].timeHint.trim()).not.toBe('')
    }
    expect(EVENT_TYPE_META.OA_RECEIVED.timeLabel).toContain('收到 OA')
    expect(EVENT_TYPE_META.OA_COMPLETED.timeLabel).toContain('完成 OA')
    expect(EVENT_TYPE_META.INTERVIEW_INVITED.timeLabel).toContain('邀请')
    expect(EVENT_TYPE_META.INTERVIEW_SCHEDULED.timeLabel).toContain('约定')
    expect(EVENT_TYPE_META.INTERVIEW_COMPLETED.timeLabel).toContain('实际完成')
  })

  it('separates OA vs INTERVIEW categories and labels', () => {
    for (const t of ['OA_RECEIVED', 'OA_COMPLETED'] as const) {
      expect(EVENT_TYPE_META[t].category).toBe('OA')
      expect(EVENT_TYPE_META[t].categoryLabel).toBe('OA')
    }
    for (const t of ['INTERVIEW_INVITED', 'INTERVIEW_SCHEDULED', 'INTERVIEW_COMPLETED'] as const) {
      expect(EVENT_TYPE_META[t].category).toBe('INTERVIEW')
      expect(EVENT_TYPE_META[t].categoryLabel).toBe('面试')
    }
  })

  it('allows future occurredAt only for INTERVIEW_SCHEDULED and creating events only in IN_PROGRESS', () => {
    for (const t of ALL_TYPES) {
      expect(allowsFutureTime(t)).toBe(t === 'INTERVIEW_SCHEDULED')
      expect(EVENT_TYPE_META[t].allowFuture).toBe(t === 'INTERVIEW_SCHEDULED')
    }
    for (const s of STATUS_ORDER) {
      expect(canCreateEventInStatus(s)).toBe(s === 'IN_PROGRESS')
    }
  })

  it('guards event types strictly', () => {
    for (const t of ALL_TYPES) expect(isEventType(t)).toBe(true)
    for (const bad of ['ROUND', 'OA', '', null, undefined, 1]) expect(isEventType(bad)).toBe(false)
  })
})

describe('status transition / reopen / availableStatusActions invariants', () => {
  const allowed: Record<Status, Status[]> = {
    APPLIED: ['IN_PROGRESS', 'REJECTED'],
    IN_PROGRESS: ['OFFER', 'REJECTED'],
    REJECTED: [],
    OFFER: [],
  }

  it('canTransition matches the 4 legal edges and rejects self and reverse jumps', () => {
    expect(NORMAL_TRANSITIONS).toEqual(allowed)
    for (const from of STATUS_ORDER) {
      for (const to of STATUS_ORDER) {
        expect(canTransition(from, to)).toBe(allowed[from].includes(to))
      }
      expect(canTransition(from, from)).toBe(false)
    }
    expect(canTransition('OFFER', 'REJECTED')).toBe(false)
    expect(canTransition('REJECTED', 'OFFER')).toBe(false)
    expect(canTransition('APPLIED', 'OFFER')).toBe(false)
  })

  it('availableStatusActions never returns in-place transitions, disallowed jumps, or stray reopens for every status', () => {
    for (const status of STATUS_ORDER) {
      const actions = availableStatusActions(status)
      expect(actions.length).toBeGreaterThan(0)
      for (const action of actions) {
        expect(action.to).not.toBe(status)
        expect(action.label.trim()).not.toBe('')
        if (action.kind === 'transition') {
          expect(canTransition(status, action.to)).toBe(true)
          expect(allowed[status]).toContain(action.to)
        } else {
          expect(action.kind).toBe('reopen')
          expect(canReopen(status)).toBe(true)
          expect(action.to).toBe('IN_PROGRESS')
        }
      }
      const targets = actions.map((a) => `${a.kind}:${a.to}`)
      expect(new Set(targets).size).toBe(targets.length)
    }
  })

  it('reopen is restricted to terminal REJECTED/OFFER and always targets IN_PROGRESS', () => {
    for (const status of STATUS_ORDER) {
      const reopenable = status === 'REJECTED' || status === 'OFFER'
      expect(canReopen(status)).toBe(reopenable)
      const actions = availableStatusActions(status)
      const reopens = actions.filter((a) => a.kind === 'reopen')
      if (reopenable) {
        expect(reopens).toHaveLength(1)
        expect(reopens[0].to).toBe('IN_PROGRESS')
        expect(actions.every((a) => a.kind === 'reopen')).toBe(true)
      } else {
        expect(reopens).toHaveLength(0)
        expect(actions.map((a) => a.to).sort()).toEqual([...allowed[status]].sort())
      }
    }
  })
})
