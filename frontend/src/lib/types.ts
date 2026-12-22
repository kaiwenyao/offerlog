export type Status = 'APPLIED' | 'IN_PROGRESS' | 'REJECTED' | 'OFFER'

export type EventType =
  | 'OA_RECEIVED'
  | 'OA_COMPLETED'
  | 'INTERVIEW_INVITED'
  | 'INTERVIEW_SCHEDULED'
  | 'INTERVIEW_COMPLETED'

/** Unified cursor-paginated list envelope: { items, nextCursor }. */
export interface Page<T> {
  items: T[]
  nextCursor: string | null
}

export interface User {
  id: string
  email: string
  name: string
  createdAt: string
  updatedAt: string
}

export interface AuthResponse {
  user: User
  csrfToken: string
}

export interface Application {
  id: string
  company: string
  position: string
  jobUrl: string
  jobDescription: string
  notes: string
  status: Status
  statusChangedAt: string
  createdAt: string
  updatedAt: string
}

/** POST /api/applications — only these fields are allowed (strict JSON). */
export interface ApplicationCreateInput {
  company: string
  position: string
  jobUrl?: string
  jobDescription?: string
  notes?: string
}

/** PATCH /api/applications/{id} — only these fields are allowed (never status). */
export interface ApplicationPatchInput {
  company?: string
  position?: string
  jobUrl?: string
  jobDescription?: string
  notes?: string
}

export interface TransitionInput {
  fromStatus: Status
  toStatus: Status
  note?: string
}

/** POST /api/applications/{id}/reopen — NEVER include toStatus. */
export interface ReopenInput {
  fromStatus: Status
  note?: string
}

export interface StatusChange {
  id: string
  applicationId: string
  fromStatus: Status | null
  toStatus: Status
  changedAt: string
  note: string
}

export interface ApplicationEvent {
  id: string
  applicationId: string
  type: EventType
  occurredAt: string
  note: string
  createdAt: string
  updatedAt: string
}

/** POST /api/applications/{id}/events */
export interface EventCreateInput {
  type: EventType
  occurredAt: string
  note?: string
}

/** PATCH /api/applications/{id}/events/{eventId} — only type, occurredAt, note. */
export interface EventPatchInput {
  type?: EventType
  occurredAt?: string
  note?: string
}

export interface Attachment {
  id: string
  applicationId: string
  filename: string
  contentType: string
  sizeBytes: number
  createdAt: string
}

export interface CalendarItem {
  eventId: string
  applicationId: string
  company: string
  position: string
  startsAt: string
  note: string
  kind: 'INTERVIEW_SCHEDULED'
}

export interface Reminder {
  id: string
  applicationId: string
  eventId: string
  leadSeconds: number
  remindAt: string
  enabled: boolean
  sentAt: string | null
  createdAt: string
  updatedAt: string
}

export interface Notification {
  id: string
  applicationId: string
  reminderId: string | null
  kind: 'INTERVIEW_REMINDER'
  title: string
  body: string
  readAt: string | null
  createdAt: string
}

export interface ActivityItem {
  /** Composite key like "s:uuid" or "e:uuid" — NEVER use as an API UUID. */
  id: string
  kind: 'STATUS_CHANGE' | 'EVENT'
  applicationId: string
  company: string
  occurredAt: string
  fromStatus: Status | null
  toStatus: Status | null
  eventType: EventType | null
  note: string
}

export type StatusCounts = Record<Status, number>
export type EventCounts = Record<EventType, number>

export interface HomeData {
  statusCounts: StatusCounts
  upcomingInterviews: CalendarItem[]
  recentApplications: Application[]
  unreadNotifications: number
}

export interface AnalyticsData {
  currentCounts: StatusCounts
  reachedCounts: StatusCounts
  transitions: Array<{ fromStatus: Status; toStatus: Status; count: number }>
  eventCounts: EventCounts
  dailyActivity: Array<{ date: string; count: number }>
}

export interface Preferences {
  timezone: string
  defaultReminderLeadSeconds: number
  updatedAt: string
}

export interface PreferencesPatchInput {
  timezone?: string
  defaultReminderLeadSeconds?: number
}

export interface Snippet {
  id: string
  title: string
  content: string
  createdAt: string
  updatedAt: string
}

export interface SavedView {
  id: string
  name: string
  statuses: Status[]
  eventTypes: EventType[]
  createdAt: string
  updatedAt: string
}

export interface JDParseResult {
  company: string
  position: string
  jobUrl: string
  jobDescription: string
}

export interface ImportResult {
  created: number
}
