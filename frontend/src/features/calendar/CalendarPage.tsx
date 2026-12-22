import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Badge, Button, Dialog, Select, Switch, Tabs } from '../../ds'
import {
  ConfirmDialog,
  EmptyState,
  ErrorBanner,
  NoticeBanner,
  PageHeader,
  PageSpinner,
} from '../../components/ui'
import { api, fetchAllPages, pageUrl } from '../../lib/api'
import { formatDateTime, leadSecondsLabel } from '../../lib/datetime'
import { qk } from '../../lib/keys'
import type { Application, CalendarItem, Preferences, Reminder } from '../../lib/types'
import './calendar.css'

const WEEKDAYS = ['一', '二', '三', '四', '五', '六', '日']
const DAY_MS = 24 * 60 * 60 * 1000
const LEAD_SECONDS = [0, 300, 900, 1800, 3600, 7200, 21600, 43200, 86400, 172800, 604800]

function leadOption(s: number) {
  return {
    value: String(s),
    label: s === 0 ? '准时提醒（0 秒）' : `${leadSecondsLabel(s)}（${s} 秒）`,
  }
}

const LEAD_OPTIONS = LEAD_SECONDS.map(leadOption)

function pad2(n: number): string {
  return String(n).padStart(2, '0')
}

function localDateKey(d: Date): string {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`
}

function defaultSelectedDate(monthDate: Date): string {
  const now = new Date()
  if (now.getFullYear() === monthDate.getFullYear() && now.getMonth() === monthDate.getMonth()) {
    return localDateKey(now)
  }
  return localDateKey(new Date(monthDate.getFullYear(), monthDate.getMonth(), 1))
}

function isValidLead(seconds: number): boolean {
  return Number.isInteger(seconds) && seconds >= 0 && seconds <= 6048000
}

function sortByStartsAt(items: CalendarItem[]): CalendarItem[] {
  return items.slice().sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt))
}

function InterviewList({ items }: { items: CalendarItem[] }) {
  return (
    <ul className="entity-list">
      {items.map((item) => (
        <li key={item.eventId} className="entity-row">
          <div className="entity-main">
            <div className="entity-title-line">
              <span className="break-word" style={{ fontWeight: 600 }}>
                {item.company} · {item.position}
              </span>
              {Date.parse(item.startsAt) > Date.now() && <Badge tone="warning">未来约定</Badge>}
            </div>
            <div>约定的面试时间：{formatDateTime(item.startsAt)}</div>
            {item.note && <div className="break-word muted small">{item.note}</div>}
            <div>
              <Link to={`/applications/${item.applicationId}`}>查看申请详情</Link>
            </div>
          </div>
        </li>
      ))}
    </ul>
  )
}

export function CalendarPage() {
  const qc = useQueryClient()
  const now = new Date()
  const [viewMode, setViewMode] = useState<'agenda' | 'month'>('agenda')
  const [monthDate, setMonthDate] = useState<Date>(() => new Date(now.getFullYear(), now.getMonth(), 1))
  const [selectedDate, setSelectedDate] = useState<string>(() => defaultSelectedDate(monthDate))

  const startOfMonth = useMemo(
    () => new Date(monthDate.getFullYear(), monthDate.getMonth(), 1),
    [monthDate],
  )
  const fromIso = useMemo(() => new Date(startOfMonth.getTime() - 7 * DAY_MS).toISOString(), [startOfMonth])
  const toIso = useMemo(
    () =>
      new Date(new Date(monthDate.getFullYear(), monthDate.getMonth() + 1, 1).getTime() + 7 * DAY_MS).toISOString(),
    [monthDate],
  )

  const calendarQuery = useQuery({
    queryKey: qk.calendar(`${fromIso}_${toIso}`),
    queryFn: () =>
      api.get<{ items: CalendarItem[] }>(
        pageUrl('/api/calendar', { query: { from: fromIso, to: toIso } }),
      ),
  })
  const items = useMemo(() => sortByStartsAt(calendarQuery.data?.items ?? []), [calendarQuery.data])

  const byLocalDate = useMemo(() => {
    const map = new Map<string, CalendarItem[]>()
    for (const item of items) {
      const key = localDateKey(new Date(item.startsAt))
      const list = map.get(key)
      if (list) list.push(item)
      else map.set(key, [item])
    }
    return map
  }, [items])

  const monthCells = useMemo(() => {
    const firstWeekdayMon = (startOfMonth.getDay() + 6) % 7
    const gridStart = new Date(startOfMonth.getFullYear(), startOfMonth.getMonth(), 1 - firstWeekdayMon)
    return Array.from({ length: 42 }, (_, i) => {
      const d = new Date(gridStart.getFullYear(), gridStart.getMonth(), gridStart.getDate() + i)
      return { date: d, key: localDateKey(d), inMonth: d.getMonth() === monthDate.getMonth() }
    })
  }, [startOfMonth, monthDate])

  const shiftMonth = (delta: number) => {
    const next = new Date(monthDate.getFullYear(), monthDate.getMonth() + delta, 1)
    setMonthDate(next)
    setSelectedDate(defaultSelectedDate(next))
  }

  const backToCurrentMonth = () => {
    const n = new Date()
    setMonthDate(new Date(n.getFullYear(), n.getMonth(), 1))
    setSelectedDate(localDateKey(n))
  }

  const [, selectedMonthNum, selectedDayNum] = selectedDate.split('-').map(Number)
  const selectedDayItems = byLocalDate.get(selectedDate) ?? []

  // ---- Reminders ----
  const remindersQuery = useQuery({
    queryKey: qk.reminders,
    queryFn: () => fetchAllPages<Reminder>('/api/reminders', { limit: 200 }),
  })
  const reminders = remindersQuery.data ?? []

  const applicationsQuery = useQuery({
    queryKey: qk.applications(),
    queryFn: () => fetchAllPages<Application>('/api/applications', { limit: 200 }),
  })
  const companyById = useMemo(() => {
    const map = new Map<string, string>()
    for (const app of applicationsQuery.data ?? []) map.set(app.id, app.company)
    return map
  }, [applicationsQuery.data])

  const poolQuery = useQuery({
    queryKey: ['calendar', 'reminder-pool'],
    queryFn: async () => (await api.get<{ items: CalendarItem[] }>('/api/calendar')).items ?? [],
  })
  const pool = useMemo(() => {
    const map = new Map<string, CalendarItem>()
    for (const i of poolQuery.data ?? []) map.set(i.eventId, i)
    for (const i of items) map.set(i.eventId, i)
    return sortByStartsAt([...map.values()])
  }, [poolQuery.data, items])

  const [selectedEventId, setSelectedEventId] = useState('')
  const [leadSeconds, setLeadSeconds] = useState(3600)
  const [leadTouched, setLeadTouched] = useState(false)
  const prefsQuery = useQuery({
    queryKey: qk.preferences,
    queryFn: () => api.get<Preferences>('/api/preferences'),
  })
  useEffect(() => {
    if (!leadTouched && prefsQuery.data && isValidLead(prefsQuery.data.defaultReminderLeadSeconds)) {
      setLeadSeconds(prefsQuery.data.defaultReminderLeadSeconds)
    }
  }, [prefsQuery.data, leadTouched])
  const createLeadOptions = LEAD_OPTIONS.some((o) => o.value === String(leadSeconds))
    ? LEAD_OPTIONS
    : [...LEAD_OPTIONS, leadOption(leadSeconds)]
  const [saving, setSaving] = useState(false)
  const [formError, setFormError] = useState<unknown>(null)
  const [createNotice, setCreateNotice] = useState<string | null>(null)
  const [listError, setListError] = useState<unknown>(null)
  const [busyId, setBusyId] = useState<string | null>(null)

  useEffect(() => {
    if (!selectedEventId && pool.length > 0) setSelectedEventId(pool[0].eventId)
  }, [selectedEventId, pool])

  const refreshReminders = async () => {
    await qc.invalidateQueries({ queryKey: qk.reminders })
    await remindersQuery.refetch()
  }

  const handleCreateReminder = async (e: FormEvent) => {
    e.preventDefault()
    if (saving) return
    setCreateNotice(null)
    if (!selectedEventId) {
      setFormError('请先选择一场约定面试（可在申请详情的「有进展」状态下添加「与 HR 约定面试」）')
      return
    }
    if (!isValidLead(leadSeconds)) {
      setFormError('提前提醒时间需为 0–6048000 秒之间的整数')
      return
    }
    setSaving(true)
    setFormError(null)
    try {
      await api.post<Reminder>('/api/reminders', { eventId: selectedEventId, leadSeconds })
      await refreshReminders()
      setCreateNotice(
        '已保存提醒（同一面试重复保存会覆盖并重新启用）；worker 约每 30 秒检查一次，到期后通知出现在通知页。',
      )
    } catch (err) {
      setFormError(err)
    } finally {
      setSaving(false)
    }
  }

  const toggleReminder = async (r: Reminder, next: boolean) => {
    setBusyId(r.id)
    setListError(null)
    try {
      await api.patch(`/api/reminders/${r.id}`, { enabled: next })
      await refreshReminders()
    } catch (err) {
      setListError(err)
    } finally {
      setBusyId(null)
    }
  }

  // ---- Edit reminder dialog ----
  const [editingReminder, setEditingReminder] = useState<Reminder | null>(null)
  const [editLead, setEditLead] = useState(3600)
  const [editEnabled, setEditEnabled] = useState(true)
  const [editSaving, setEditSaving] = useState(false)
  const [editError, setEditError] = useState<unknown>(null)

  const openEdit = (r: Reminder) => {
    setEditLead(r.leadSeconds)
    setEditEnabled(r.enabled)
    setEditError(null)
    setEditingReminder(r)
  }

  const editOptions = LEAD_OPTIONS.some((o) => Number(o.value) === editLead)
    ? LEAD_OPTIONS
    : [...LEAD_OPTIONS, leadOption(editLead)]

  const handleEditSubmit = async (e: FormEvent) => {
    e.preventDefault()
    if (!editingReminder || editSaving) return
    if (!isValidLead(editLead)) {
      setEditError('提前量需为 0–6048000 秒之间的整数')
      return
    }
    setEditSaving(true)
    setEditError(null)
    try {
      await api.patch(`/api/reminders/${editingReminder.id}`, { leadSeconds: editLead, enabled: editEnabled })
      await refreshReminders()
      setEditingReminder(null)
    } catch (err) {
      setEditError(err)
    } finally {
      setEditSaving(false)
    }
  }

  // ---- Delete reminder dialog ----
  const [deletingReminder, setDeletingReminder] = useState<Reminder | null>(null)
  const [deleteSaving, setDeleteSaving] = useState(false)
  const [deleteError, setDeleteError] = useState<unknown>(null)

  const handleDeleteConfirm = async () => {
    if (!deletingReminder || deleteSaving) return
    setDeleteSaving(true)
    setDeleteError(null)
    try {
      await api.del(`/api/reminders/${deletingReminder.id}`)
      await refreshReminders()
      setDeletingReminder(null)
    } catch (err) {
      setDeleteError(err)
    } finally {
      setDeleteSaving(false)
    }
  }

  return (
    <div className="page">
      <PageHeader title="日历与提醒" subtitle="查看约定面试时间，并为约定面试设置提前提醒。" />

      <div className="cal-layout">
      <section className="panel">
        <div className="panel-header">
          <div>
            <h2 className="panel-title">{monthDate.getFullYear()} 年 {monthDate.getMonth() + 1} 月</h2>
            <p className="panel-subtitle">
              日历只展示「与 HR 约定面试」的开始时间（收到邀请时间 ≠ 与 HR 约定时间 ≠ 实际完成面试时间）。
            </p>
          </div>
          <div className="panel-actions">
            <div className="row">
              <Button type="button" size="sm" variant="secondary" onClick={() => shiftMonth(-1)}>
                上个月
              </Button>
              <Button type="button" size="sm" variant="secondary" onClick={backToCurrentMonth}>
                回到本月
              </Button>
              <Button type="button" size="sm" variant="secondary" onClick={() => shiftMonth(1)}>
                下个月
              </Button>
            </div>
          </div>
        </div>

        <div className="stack">
          <div>
            <Tabs
              items={[
                { value: 'agenda', label: '议程' },
                { value: 'month', label: '月视图' },
              ]}
              value={viewMode}
              onChange={(v) => setViewMode(v === 'month' ? 'month' : 'agenda')}
              ariaLabel="日历视图切换"
            />
          </div>

          {calendarQuery.isPending ? (
            <PageSpinner />
          ) : calendarQuery.isError ? (
            <ErrorBanner error={calendarQuery.error} onRetry={() => void calendarQuery.refetch()} />
          ) : viewMode === 'agenda' ? (
            items.length === 0 ? (
              <EmptyState
                title="所选范围内暂无约定面试"
                description="在与 HR 约定面试时间后，可将面试添加为「与 HR 约定面试」事件。"
                action={<Link to="/applications">去申请详情记录约定面试</Link>}
              />
            ) : (
              <InterviewList items={items} />
            )
          ) : (
            <div className="stack">
              <div className="cal-month-grid" role="group" aria-label="月视图日期选择">
                {WEEKDAYS.map((w) => (
                  <div key={w} className="cal-weekday">
                    {w}
                  </div>
                ))}
                {monthCells.map((cell) => {
                  const count = byLocalDate.get(cell.key)?.length ?? 0
                  return (
                    <button
                      key={cell.key}
                      type="button"
                      className={'cal-day' + (cell.inMonth ? '' : ' cal-day-outside')}
                      aria-label={`选择 ${cell.key}，${count} 场约定面试`}
                      aria-pressed={cell.key === selectedDate}
                      onClick={() => setSelectedDate(cell.key)}
                    >
                      <span>{cell.date.getDate()}</span>
                      {count > 0 && (
                        <span className="cal-count-pill" aria-hidden="true">
                          {count}
                        </span>
                      )}
                    </button>
                  )
                })}
              </div>

              <div className="stack-sm">
                <h3 style={{ margin: 0, fontSize: 15 }}>
                  所选日期 {selectedMonthNum} 月 {selectedDayNum} 日的约定面试（{selectedDayItems.length} 场）
                </h3>
                {selectedDayItems.length === 0 ? (
                  <p className="muted small" style={{ margin: 0 }}>
                    所选日期暂无约定面试。
                  </p>
                ) : (
                  <InterviewList items={selectedDayItems} />
                )}
              </div>

              <div className="stack-sm">
                <h3 style={{ margin: 0, fontSize: 15 }}>本月（所选范围）全部约定面试</h3>
                {items.length === 0 ? (
                  <p className="muted small" style={{ margin: 0 }}>
                    所选范围内暂无约定面试。
                  </p>
                ) : (
                  <InterviewList items={items} />
                )}
              </div>
            </div>
          )}
        </div>
      </section>

      <section className="panel">
        <div className="panel-header">
          <div>
            <h2 className="panel-title">面试提醒</h2>
            <p className="panel-subtitle">
              提醒只能挂在「与 HR 约定面试」事件上。保存或修改提醒后，后台 worker 约每 30 秒轮询一次，到期后生成通知，保存提醒不会立刻弹出通知。
            </p>
          </div>
        </div>

        <div className="stack">
          {poolQuery.isError && (
            <ErrorBanner error={poolQuery.error} onRetry={() => void poolQuery.refetch()} />
          )}

          <form className="form-stack" onSubmit={(e) => void handleCreateReminder(e)}>
            <ErrorBanner error={formError} />
            {createNotice && <NoticeBanner tone="success">{createNotice}</NoticeBanner>}
            <Select
              label="选择约定面试"
              required
              value={selectedEventId}
              onChange={(e) => {
                setSelectedEventId(e.target.value)
                setFormError(null)
              }}
              options={[
                { value: '', label: pool.length ? '请选择一场约定面试' : '当前暂无约定面试' },
                ...pool.map((i) => ({
                  value: i.eventId,
                  label: `${i.company} · ${i.position} · ${formatDateTime(i.startsAt)}`,
                })),
              ]}
            />
            <Select
              label="提前提醒时间"
              value={String(leadSeconds)}
              onChange={(e) => {
                setLeadTouched(true)
                setLeadSeconds(Number(e.target.value))
              }}
              options={createLeadOptions}
            />
            <div className="form-actions">
              <Button type="submit" disabled={saving}>
                {saving ? '保存中…' : '保存提醒'}
              </Button>
            </div>
          </form>

          <div className="hairline-top stack-sm">
            {remindersQuery.isPending ? (
              <PageSpinner />
            ) : remindersQuery.isError ? (
              <ErrorBanner error={remindersQuery.error} onRetry={() => void remindersQuery.refetch()} />
            ) : (
              <>
                <ErrorBanner error={listError} />
                {reminders.length === 0 ? (
                  <EmptyState title="暂无面试提醒" description="在上方选择一场约定面试并保存提醒。" />
                ) : (
                  <ul className="entity-list">
                    {reminders.map((r) => (
                      <li key={r.id} className="entity-row">
                        <div className="entity-main">
                          <div className="entity-title-line">
                            <Link to={`/applications/${r.applicationId}`} style={{ fontWeight: 600 }}>
                              {companyById.get(r.applicationId) ?? '查看申请'}
                            </Link>
                            <Link to={`/applications/${r.applicationId}`} className="small">
                              申请详情
                            </Link>
                          </div>
                          <div className="cal-reminder-meta">
                            <span>
                              提醒时间：{formatDateTime(r.remindAt)}{' '}
                              <span className="small muted">= 面试时间减去提前量</span>
                            </span>
                            <span>提前量：{leadSecondsLabel(r.leadSeconds)}</span>
                            <span>
                              状态：{r.sentAt ? `已于 ${formatDateTime(r.sentAt)} 触发` : '待触发'}
                            </span>
                          </div>
                        </div>
                        <div className="entity-actions">
                          <Switch
                            label={r.enabled ? '启用中' : '已停用'}
                            checked={r.enabled}
                            onChange={(next) => void toggleReminder(r, next)}
                            disabled={busyId === r.id}
                          />
                          <Button size="sm" variant="secondary" onClick={() => openEdit(r)}>
                            修改
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            style={{ color: 'var(--danger)' }}
                            onClick={() => {
                              setDeleteError(null)
                              setDeletingReminder(r)
                            }}
                          >
                            删除
                          </Button>
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </>
            )}
          </div>
        </div>
      </section>
      </div>

      <Dialog
        open={editingReminder !== null}
        title="修改提醒"
        width={480}
        onClose={() => {
          if (!editSaving) setEditingReminder(null)
        }}
        footer={
          <>
            <Button type="button" variant="secondary" onClick={() => setEditingReminder(null)} disabled={editSaving}>
              取消
            </Button>
            <Button type="submit" form="cal-edit-reminder-form" disabled={editSaving}>
              {editSaving ? '保存中…' : '保存'}
            </Button>
          </>
        }
      >
        <form id="cal-edit-reminder-form" className="form-stack" onSubmit={(e) => void handleEditSubmit(e)}>
          <ErrorBanner error={editError} />
          <Select
            label="提前量"
            value={String(editLead)}
            onChange={(e) => setEditLead(Number(e.target.value))}
            options={editOptions}
          />
          <Switch label="启用此提醒" checked={editEnabled} onChange={setEditEnabled} />
        </form>
      </Dialog>

      <ConfirmDialog
        open={deletingReminder !== null}
        title="删除提醒"
        description="确定删除这条面试提醒吗？删除后不再触发对应通知。"
        loading={deleteSaving}
        error={deleteError}
        onConfirm={() => void handleDeleteConfirm()}
        onClose={() => {
          if (!deleteSaving) setDeletingReminder(null)
        }}
      />
    </div>
  )
}
