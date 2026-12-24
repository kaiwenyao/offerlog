import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Badge, Button, Input, Select, Textarea } from '../../ds'
import { ConfirmDialog, EmptyState, ErrorBanner, EventTypeBadge, NoticeBanner, PageSpinner } from '../../components/ui'
import { api, ApiError, fetchAllPages } from '../../lib/api'
import { formatDateTime, isValidLocalInput, localInputToIso, nowLocalInput } from '../../lib/datetime'
import { EVENT_TYPE_META, EVENT_TYPE_ORDER, sortEventsAsc } from '../../lib/events'
import { invalidateEventQueries, qk } from '../../lib/keys'
import { canTransition, STATUS_LABELS } from '../../lib/status'
import type { ApplicationEvent, EventType, Status } from '../../lib/types'
import { EventFormDialog } from './EventFormDialog'

export interface EventsSectionProps {
  applicationId: string
  appStatus: Status
  onRequestTransition: (to: Status) => void
  onRequestReopen?: () => void
}

export function EventsSection({ applicationId, appStatus, onRequestTransition, onRequestReopen }: EventsSectionProps) {
  const qc = useQueryClient()
  const isInProgress = appStatus === 'IN_PROGRESS'

  const [newType, setNewType] = useState<EventType>('OA_RECEIVED')
  const [newLocal, setNewLocal] = useState(() => nowLocalInput())
  const [newNote, setNewNote] = useState('')
  const [creating, setCreating] = useState(false)
  const [createError, setCreateError] = useState<unknown>(null)
  const [createSuccess, setCreateSuccess] = useState<string | null>(null)

  const [filterType, setFilterType] = useState<'ALL' | EventType>('ALL')
  const [editing, setEditing] = useState<ApplicationEvent | null>(null)
  const [deleting, setDeleting] = useState<ApplicationEvent | null>(null)
  const [deletingBusy, setDeletingBusy] = useState(false)
  const [deleteError, setDeleteError] = useState<unknown>(null)

  const eventsQuery = useQuery({
    queryKey: qk.events(applicationId),
    queryFn: () => fetchAllPages<ApplicationEvent>(`/api/applications/${applicationId}/events`, { limit: 200 }),
  })

  const sortedItems = sortEventsAsc(eventsQuery.data ?? [])
  const filteredItems = filterType === 'ALL' ? sortedItems : sortedItems.filter((ev) => ev.type === filterType)

  async function refreshEvents() {
    await qc.refetchQueries({ queryKey: qk.events(applicationId) })
    invalidateEventQueries(qc, applicationId)
  }

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault()
    if (creating || !isInProgress) return
    if (!isValidLocalInput(newLocal)) {
      setCreateError(new Error('请选择有效的事件时间'))
      return
    }
    setCreating(true)
    setCreateError(null)
    setCreateSuccess(null)
    try {
      await api.post(`/api/applications/${applicationId}/events`, {
        type: newType,
        occurredAt: localInputToIso(newLocal),
        note: newNote,
      })
      setNewNote('')
      setCreateError(null)
      setCreateSuccess(`已添加「${EVENT_TYPE_META[newType].label}」，大状态保持「${STATUS_LABELS[appStatus]}」不变`)
      await refreshEvents()
    } catch (err) {
      setCreateError(err)
      if (err instanceof ApiError && err.status === 409) {
        void qc.invalidateQueries({ queryKey: qk.application(applicationId) })
      }
    } finally {
      setCreating(false)
    }
  }

  async function handleDelete() {
    if (!deleting || deletingBusy) return
    setDeletingBusy(true)
    setDeleteError(null)
    try {
      await api.del(`/api/applications/${applicationId}/events/${deleting.id}`)
      setDeleting(null)
      setDeletingBusy(false)
      await refreshEvents()
    } catch (err) {
      setDeleteError(err)
      setDeletingBusy(false)
    }
  }

  return (
    <section className="panel" aria-label="小事件">
      <div className="panel-header">
        <div>
          <h2 className="panel-title">小事件</h2>
          <p className="panel-subtitle">
            共 {sortedItems.length} 条 · 按业务时间从早到晚排序 · 添加、编辑或删除小事件都不会改变大状态
          </p>
        </div>
        <div className="panel-actions">
          <Button
            size="sm"
            variant="secondary"
            disabled={eventsQuery.isFetching}
            onClick={() => void eventsQuery.refetch()}
          >
            刷新
          </Button>
        </div>
      </div>

      <div className="stack">
        <NoticeBanner tone="info">
          每种小事件不限次数，多轮 OA / 多轮面试重复添加同类事件即可。三类面试时间分开理解：收到邀请时间 ≠ 与 HR 约定时间 ≠ 实际面试时间。补录历史事件不强制先后顺序；只有「有进展」状态可新增事件，更正已有事件不受状态限制。
        </NoticeBanner>

        <div className="stack-sm">
          <h3 style={{ margin: 0, fontSize: 15 }}>新增小事件</h3>
          {!isInProgress && (
            <NoticeBanner tone="warning">
              <div>
                当前大状态为「{STATUS_LABELS[appStatus]}」，不是「有进展」，无法新增小事件。请先将大状态流转或显式重开至「有进展」；更正、删除已有小事件不受当前状态限制。
              </div>
              <div style={{ marginTop: 8 }}>
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  onClick={() => {
                    if (canTransition(appStatus, 'IN_PROGRESS')) onRequestTransition('IN_PROGRESS')
                    else onRequestReopen?.()
                  }}
                >
                  {appStatus === 'APPLIED' ? '去流转到有进展' : '去重开到有进展'}
                </Button>
              </div>
            </NoticeBanner>
          )}
          {createSuccess && <NoticeBanner tone="success">{createSuccess}</NoticeBanner>}
          <form onSubmit={handleCreate} className="form-stack">
            <fieldset disabled={!isInProgress} style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}>
              <div className="field-grid">
                <Select
                  label="事件类型"
                  required
                  disabled={!isInProgress}
                  value={newType}
                  onChange={(e) => setNewType(e.target.value as EventType)}
                  options={EVENT_TYPE_ORDER.map((t) => ({
                    value: t,
                    label: `${EVENT_TYPE_META[t].label}（${EVENT_TYPE_META[t].categoryLabel}）`,
                  }))}
                />
                <Input
                  type="datetime-local"
                  label={EVENT_TYPE_META[newType].timeLabel}
                  required
                  disabled={!isInProgress}
                  value={newLocal}
                  onChange={(e) => setNewLocal(e.target.value)}
                  hint={EVENT_TYPE_META[newType].timeHint}
                />
                <div style={{ gridColumn: '1 / -1' }}>
                  <Textarea
                    label="备注（可选）"
                    disabled={!isInProgress}
                    value={newNote}
                    onChange={(e) => setNewNote(e.target.value)}
                    maxLength={4000}
                    rows={2}
                    placeholder="例如：OA 平台/题型、第几轮面试、会议链接等（备注里可自由写明轮次，系统不建轮次实体）"
                  />
                </div>
              </div>
            </fieldset>
            <ErrorBanner error={createError} />
            <div className="row">
              <Button type="submit" disabled={!isInProgress || creating}>
                {creating ? '添加中…' : '新增事件'}
              </Button>
            </div>
          </form>
        </div>

        <div className="row-between hairline-top">
          <div style={{ maxWidth: 280, flex: '1 1 220px' }}>
            <Select
              label="按事件类型筛选"
              value={filterType}
              onChange={(e) => setFilterType(e.target.value as 'ALL' | EventType)}
              options={[
                { value: 'ALL', label: '全部事件类型' },
                ...EVENT_TYPE_ORDER.map((t) => ({ value: t, label: EVENT_TYPE_META[t].label })),
              ]}
            />
          </div>
          <span className="muted small">
            筛选后 {filteredItems.length} / 共 {sortedItems.length} 条
          </span>
        </div>

        {eventsQuery.isPending ? (
          <PageSpinner />
        ) : eventsQuery.isError ? (
          <ErrorBanner error={eventsQuery.error} onRetry={() => void eventsQuery.refetch()} />
        ) : filteredItems.length === 0 ? (
          <EmptyState
            title={sortedItems.length === 0 ? '暂无小事件' : '没有符合筛选条件的小事件'}
            description={
              sortedItems.length === 0
                ? isInProgress
                  ? '使用上方「新增小事件」表单记录 OA 或面试事件。'
                  : '当前状态不可新增事件，可先将大状态流转到「有进展」。'
                : '可切换上方的事件类型筛选查看其他事件。'
            }
          />
        ) : (
          <ul className="entity-list">
            {filteredItems.map((ev) => (
              <li
                key={ev.id}
                className="entity-row"
                data-event-id={ev.id}
                data-event-type={ev.type}
              >
                <div className="entity-main stack-sm">
                  <div className="row">
                    <EventTypeBadge type={ev.type} />
                    {ev.type === 'INTERVIEW_SCHEDULED' && Date.parse(ev.occurredAt) > Date.now() && (
                      <Badge tone="warning">未来约定</Badge>
                    )}
                  </div>
                  <div style={{ fontWeight: 600, fontSize: 15 }}>
                    {EVENT_TYPE_META[ev.type].timeLabel}：{formatDateTime(ev.occurredAt)}
                  </div>
                  <div className="muted tiny">录入时间：{formatDateTime(ev.createdAt)}</div>
                  {ev.note ? (
                    <p className="break-word" style={{ margin: 0, whiteSpace: 'pre-wrap' }}>
                      {ev.note}
                    </p>
                  ) : (
                    <p className="muted small" style={{ margin: 0 }}>
                      无备注
                    </p>
                  )}
                </div>
                <div className="entity-actions">
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => {
                      setCreateSuccess(null)
                      setEditing(ev)
                    }}
                  >
                    编辑
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    style={{ color: 'var(--danger)' }}
                    onClick={() => {
                      setDeleteError(null)
                      setDeleting(ev)
                    }}
                  >
                    删除
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>

      {editing && (
        <EventFormDialog
          key={editing.id}
          open
          applicationId={applicationId}
          event={editing}
          onClose={() => setEditing(null)}
        />
      )}

      {deleting && (
        <ConfirmDialog
          open
          title="删除小事件"
          description={`确定删除这条「${EVENT_TYPE_META[deleting.type].label}」记录吗？时间：${formatDateTime(deleting.occurredAt)}。此操作不会改变大状态或状态历史。`}
          confirmLabel="确认删除"
          loading={deletingBusy}
          error={deleteError}
          onConfirm={() => void handleDelete()}
          onClose={() => {
            if (!deletingBusy) setDeleting(null)
          }}
        />
      )}
    </section>
  )
}
