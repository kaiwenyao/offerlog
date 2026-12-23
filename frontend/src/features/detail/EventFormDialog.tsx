import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Button, Dialog, Input, Select, Textarea } from '../../ds'
import { ErrorBanner, NoticeBanner } from '../../components/ui'
import { api } from '../../lib/api'
import { isValidLocalInput, isoToLocalInput, localInputToIso, nowLocalInput } from '../../lib/datetime'
import { EVENT_TYPE_META, EVENT_TYPE_ORDER } from '../../lib/events'
import { invalidateEventQueries, qk } from '../../lib/keys'
import type { ApplicationEvent, EventType } from '../../lib/types'

export function EventFormDialog({
  open,
  applicationId,
  event,
  onClose,
}: {
  open: boolean
  applicationId: string
  event: ApplicationEvent
  onClose: () => void
}) {
  const qc = useQueryClient()
  const [type, setType] = useState<EventType>(event.type)
  const [local, setLocal] = useState(() => isoToLocalInput(event.occurredAt))
  const [timeDirty, setTimeDirty] = useState(false)
  const [note, setNote] = useState(event.note)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<unknown>(null)

  const isFutureNotAllowed =
    !EVENT_TYPE_META[type].allowFuture && !Number.isNaN(Date.parse(local)) && new Date(local).getTime() > Date.now()

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (saving) return
    if (!isValidLocalInput(local)) {
      setError(new Error('请选择有效的业务时间'))
      return
    }
    setSaving(true)
    setError(null)
    try {
      await api.patch(`/api/applications/${applicationId}/events/${event.id}`, {
        type,
        occurredAt: timeDirty ? localInputToIso(local) : event.occurredAt,
        note,
      })
      onClose()
      await qc.refetchQueries({ queryKey: qk.events(applicationId) })
      invalidateEventQueries(qc, applicationId)
    } catch (err) {
      setError(err)
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog
      open={open}
      title="编辑小事件"
      width={560}
      onClose={() => {
        if (!saving) onClose()
      }}
      footer={
        <>
          <Button type="button" variant="secondary" onClick={onClose} disabled={saving}>
            取消
          </Button>
          <Button type="submit" form="edit-event-form" disabled={saving}>
            {saving ? '保存中…' : '保存修改'}
          </Button>
        </>
      }
    >
      <form id="edit-event-form" className="form-stack" onSubmit={handleSubmit}>
        <ErrorBanner error={error} />
        <p className="small muted" style={{ margin: 0 }}>
          当前业务时间将预填在下方时间框中（非录入时间）。修改小事件不会改变大状态，也不会新增状态历史记录。
        </p>
        <Select
          label="事件类型"
          required
          value={type}
          onChange={(e) => {
            const nextType = e.target.value as EventType
            setType(nextType)
            // Switching away from INTERVIEW_SCHEDULED while time is in future: adjust time
            // in the same form so the same PATCH updates both type and occurredAt.
            if (
              !EVENT_TYPE_META[nextType].allowFuture &&
              !Number.isNaN(Date.parse(local)) &&
              new Date(local).getTime() > Date.now()
            ) {
              setLocal(nowLocalInput())
              setTimeDirty(true)
            }
          }}
          options={EVENT_TYPE_ORDER.map((t) => ({
            value: t,
            label: `${EVENT_TYPE_META[t].label}（${EVENT_TYPE_META[t].categoryLabel}）`,
          }))}
        />
        <Input
          type="datetime-local"
          label={EVENT_TYPE_META[type].timeLabel}
          required
          value={local}
          onChange={(e) => {
            setLocal(e.target.value)
            setTimeDirty(true)
          }}
          hint={EVENT_TYPE_META[type].timeHint}
        />
        {isFutureNotAllowed && (
          <NoticeBanner tone="warning">
            <div>
              当前类型「{EVENT_TYPE_META[type].label}」不能使用未来时间（若刚从「与 HR 约定面试」改为其他类型，请在本次保存中一并改为已发生的时间）。您仍可尝试提交，后端会校验并返回错误提示。
            </div>
            <div style={{ marginTop: 8 }}>
              <Button
                type="button"
                size="sm"
                variant="secondary"
                onClick={() => {
                  setLocal(nowLocalInput())
                  setTimeDirty(true)
                }}
              >
                将时间设为现在
              </Button>
            </div>
          </NoticeBanner>
        )}
        <Textarea label="备注" value={note} onChange={(e) => setNote(e.target.value)} maxLength={4000} rows={3} />
      </form>
    </Dialog>
  )
}
