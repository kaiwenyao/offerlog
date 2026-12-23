import type { Status } from './types'

export type StatusTone = 'neutral' | 'accent' | 'positive' | 'warning' | 'danger' | 'info'

export interface StatusMeta {
  value: Status
  label: string
  tone: StatusTone
  color: string
  description: string
}

export const STATUS_ORDER: Status[] = ['APPLIED', 'IN_PROGRESS', 'REJECTED', 'OFFER']

export const STATUS_META: Record<Status, StatusMeta> = {
  APPLIED: {
    value: 'APPLIED',
    label: '已投递',
    tone: 'accent',
    color: '#416180',
    description: '刚投递出去，尚未有新进展。新申请固定以此状态创建。',
  },
  IN_PROGRESS: {
    value: 'IN_PROGRESS',
    label: '有进展',
    tone: 'warning',
    color: '#a8721c',
    description: '正在推进中（OA、面试邀请、面试等）。唯一可以新增小事件的大状态。',
  },
  REJECTED: {
    value: 'REJECTED',
    label: '已拒绝',
    tone: 'danger',
    color: '#a44a44',
    description: '终态。可显式重开回到「有进展」；历史记录完整保留。',
  },
  OFFER: {
    value: 'OFFER',
    label: '收到 Offer',
    tone: 'positive',
    color: '#2f7d5c',
    description: '终态，表示已收到 Offer。可显式重开回到「有进展」。',
  },
}

export const STATUS_COLORS: Record<Status, string> = {
  APPLIED: '#416180',
  IN_PROGRESS: '#a8721c',
  REJECTED: '#a44a44',
  OFFER: '#2f7d5c',
}

export const STATUS_LABELS: Record<Status, string> = {
  APPLIED: '已投递',
  IN_PROGRESS: '有进展',
  REJECTED: '已拒绝',
  OFFER: '收到 Offer',
}

/** Normal transitions via POST /transitions only. Reopen goes through /reopen. */
export const NORMAL_TRANSITIONS: Record<Status, Status[]> = {
  APPLIED: ['IN_PROGRESS', 'REJECTED'],
  IN_PROGRESS: ['OFFER', 'REJECTED'],
  REJECTED: [],
  OFFER: [],
}

export function isStatus(value: unknown): value is Status {
  return typeof value === 'string' && (STATUS_ORDER as string[]).includes(value)
}

export function canTransition(from: Status, to: Status): boolean {
  return from !== to && NORMAL_TRANSITIONS[from].includes(to)
}

export function canReopen(status: Status): boolean {
  return status === 'REJECTED' || status === 'OFFER'
}

export interface StatusAction {
  kind: 'transition' | 'reopen'
  to: Status
  label: string
  variant: 'primary' | 'secondary' | 'danger'
}

/** Exact buttons allowed on the detail page for a given current status. */
export function availableStatusActions(status: Status): StatusAction[] {
  switch (status) {
    case 'APPLIED':
      return [
        { kind: 'transition', to: 'IN_PROGRESS', label: '标记为有进展', variant: 'primary' },
        { kind: 'transition', to: 'REJECTED', label: '标记为已拒绝', variant: 'danger' },
      ]
    case 'IN_PROGRESS':
      return [
        { kind: 'transition', to: 'OFFER', label: '标记为收到 Offer', variant: 'primary' },
        { kind: 'transition', to: 'REJECTED', label: '标记为已拒绝', variant: 'danger' },
      ]
    case 'REJECTED':
    case 'OFFER':
      return [{ kind: 'reopen', to: 'IN_PROGRESS', label: '显式重开到有进展', variant: 'primary' }]
  }
}
