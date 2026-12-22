import type { QueryClient } from '@tanstack/react-query'

/** Shared TanStack Query keys so badges and cross-page invalidations stay in sync. */
export const qk = {
  home: ['home'] as const,
  applications: (statusKey = 'all') => ['applications', statusKey] as const,
  applicationsRoot: ['applications'] as const,
  application: (id: string) => ['application', id] as const,
  history: (id: string) => ['history', id] as const,
  events: (id: string) => ['events', id] as const,
  files: (applicationId = 'all') => ['files', applicationId] as const,
  filesRoot: ['files'] as const,
  calendar: (rangeKey: string) => ['calendar', rangeKey] as const,
  calendarRoot: ['calendar'] as const,
  reminders: ['reminders'] as const,
  notifications: ['notifications'] as const,
  activities: ['activities'] as const,
  analytics: (days: number) => ['analytics', days] as const,
  analyticsRoot: ['analytics'] as const,
  preferences: ['preferences'] as const,
  snippets: ['snippets'] as const,
  views: ['views'] as const,
  viewApplications: (id: string) => ['view-applications', id] as const,
  search: ['search'] as const,
}

export function invalidateApplicationAggregates(qc: QueryClient): void {
  void qc.invalidateQueries({ queryKey: qk.applicationsRoot })
  void qc.invalidateQueries({ queryKey: qk.search })
  void qc.invalidateQueries({ queryKey: qk.home })
  void qc.invalidateQueries({ queryKey: qk.analyticsRoot })
  void qc.invalidateQueries({ queryKey: qk.activities })
  void qc.invalidateQueries({ queryKey: ['view-applications'] })
}

/**
 * Event CRUD never changes status or status history (`history` and `application` are
 * NOT invalidated), but scheduled interviews, reminders, activity, analytics and
 * event-note/type filters do depend on events.
 */
export function invalidateEventQueries(qc: QueryClient, applicationId: string): void {
  void qc.invalidateQueries({ queryKey: qk.events(applicationId) })
  void qc.invalidateQueries({ queryKey: qk.activities })
  void qc.invalidateQueries({ queryKey: qk.analyticsRoot })
  void qc.invalidateQueries({ queryKey: qk.home })
  void qc.invalidateQueries({ queryKey: qk.calendarRoot })
  void qc.invalidateQueries({ queryKey: qk.reminders })
  void qc.invalidateQueries({ queryKey: ['view-applications'] })
  void qc.invalidateQueries({ queryKey: ['applications', 'list'] })
}
