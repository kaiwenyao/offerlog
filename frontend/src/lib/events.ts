import type { ApplicationEvent, EventType, Status } from './types'
import type { StatusTone } from './status'

export interface EventTypeMeta {
  value: EventType
  label: string
  category: 'OA' | 'INTERVIEW'
  categoryLabel: 'OA' | '面试'
  timeLabel: string
  timeHint: string
  allowFuture: boolean
  tone: StatusTone
  color: string
}

export const EVENT_TYPE_ORDER: EventType[] = [
  'OA_RECEIVED',
  'OA_COMPLETED',
  'INTERVIEW_INVITED',
  'INTERVIEW_SCHEDULED',
  'INTERVIEW_COMPLETED',
]

export const EVENT_TYPE_META: Record<EventType, EventTypeMeta> = {
  OA_RECEIVED: {
    value: 'OA_RECEIVED',
    label: '收到 OA',
    category: 'OA',
    categoryLabel: 'OA',
    timeLabel: '收到 OA 的时间',
    timeHint: '实际收到 OA 的时间（不得晚于当前时间）',
    allowFuture: false,
    tone: 'info',
    color: '#2b6cb0',
  },
  OA_COMPLETED: {
    value: 'OA_COMPLETED',
    label: '完成 OA',
    category: 'OA',
    categoryLabel: 'OA',
    timeLabel: '完成 OA 的时间',
    timeHint: '实际做完 OA 的时间（不得晚于当前时间）',
    allowFuture: false,
    tone: 'info',
    color: '#2b6cb0',
  },
  INTERVIEW_INVITED: {
    value: 'INTERVIEW_INVITED',
    label: '收到面试邀请',
    category: 'INTERVIEW',
    categoryLabel: '面试',
    timeLabel: '收到面试邀请的时间',
    timeHint: '实际收到邀请的时间（不得晚于当前时间）',
    allowFuture: false,
    tone: 'accent',
    color: '#6b46c1',
  },
  INTERVIEW_SCHEDULED: {
    value: 'INTERVIEW_SCHEDULED',
    label: '与 HR 约定面试',
    category: 'INTERVIEW',
    categoryLabel: '面试',
    timeLabel: '约定的面试时间',
    timeHint: '约定的面试开始时间（允许未来时间，也允许过去时间）',
    allowFuture: true,
    tone: 'accent',
    color: '#6b46c1',
  },
  INTERVIEW_COMPLETED: {
    value: 'INTERVIEW_COMPLETED',
    label: '实际完成面试',
    category: 'INTERVIEW',
    categoryLabel: '面试',
    timeLabel: '实际完成面试的时间',
    timeHint: '该场面试实际完成的时间（不得晚于当前时间）',
    allowFuture: false,
    tone: 'accent',
    color: '#6b46c1',
  },
}

export function isEventType(value: unknown): value is EventType {
  return typeof value === 'string' && (EVENT_TYPE_ORDER as string[]).includes(value)
}

export function allowsFutureTime(type: EventType): boolean {
  return EVENT_TYPE_META[type].allowFuture
}

export function canCreateEventInStatus(status: Status): boolean {
  return status === 'IN_PROGRESS'
}

/** Sort by (occurredAt, id) ascending — the backend's business-time order. */
export function sortEventsAsc(events: readonly ApplicationEvent[]): ApplicationEvent[] {
  return [...events].sort((a, b) => {
    const ta = Date.parse(a.occurredAt)
    const tb = Date.parse(b.occurredAt)
    const diff = (Number.isNaN(ta) ? 0 : ta) - (Number.isNaN(tb) ? 0 : tb)
    return diff !== 0 ? diff : a.id.localeCompare(b.id)
  })
}
