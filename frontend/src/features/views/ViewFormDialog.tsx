import { useState, type FormEvent } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useSearchParams } from 'react-router-dom'
import { Button, Checkbox, Dialog, Input } from '../../ds'
import { ErrorBanner } from '../../components/ui'
import { ApiError, api } from '../../lib/api'
import { EVENT_TYPE_META, EVENT_TYPE_ORDER } from '../../lib/events'
import { qk } from '../../lib/keys'
import { STATUS_META, STATUS_ORDER } from '../../lib/status'
import type { EventType, SavedView, Status } from '../../lib/types'

const FORM_ID = 'view-form-id'

export function ViewFormDialog({
  view,
  onClose,
}: {
  view: SavedView | null
  onClose: () => void
}) {
  const qc = useQueryClient()
  const [, setSearchParams] = useSearchParams()
  const [name, setName] = useState(view?.name ?? '')
  const [statuses, setStatuses] = useState<Status[]>(view ? [...view.statuses] : [])
  const [eventTypes, setEventTypes] = useState<EventType[]>(view ? [...view.eventTypes] : [])
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<unknown>(null)

  const statusText = statuses.length ? statuses.map((s) => STATUS_META[s].label).join('、') : '不限'
  const eventText = eventTypes.length
    ? eventTypes.map((t) => EVENT_TYPE_META[t].label).join('、')
    : '不限小事件类型'

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (saving) return
    if (!name.trim()) {
      setError(new Error('请输入视图名称'))
      return
    }
    setSaving(true)
    setError(null)
    try {
      const body = { name: name.trim(), statuses, eventTypes }
      if (view) {
        const saved = await api.patch<SavedView>(`/api/views/${view.id}`, body)
        await qc.invalidateQueries({ queryKey: qk.views })
        void qc.invalidateQueries({ queryKey: ['view-applications'] })
        void qc.invalidateQueries({ queryKey: qk.viewApplications(saved.id) })
      } else {
        const created = await api.post<SavedView>('/api/views', body)
        await qc.invalidateQueries({ queryKey: qk.views })
        void qc.invalidateQueries({ queryKey: ['view-applications'] })
        setSearchParams({ view: created.id }, { replace: true })
      }
      onClose()
    } catch (err) {
      setError(
        err instanceof ApiError && err.code === 'duplicate_view_name'
          ? new Error('已存在同名的保存视图，请换一个名称')
          : err,
      )
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog
      open
      title={view ? '编辑保存视图' : '新建保存视图'}
      description="不勾选表示该维度不限；保存后视图会出现在左侧列表。"
      onClose={() => {
        if (!saving) onClose()
      }}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={saving}>
            取消
          </Button>
          <Button type="submit" form={FORM_ID} disabled={saving}>
            {saving ? '保存中…' : view ? '保存修改' : '创建视图'}
          </Button>
        </>
      }
    >
      <form id={FORM_ID} className="form-stack" onSubmit={handleSubmit}>
        <ErrorBanner error={error} />
        <Input
          label="视图名称"
          required
          maxLength={120}
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="例如：正在面试推进中的申请"
        />
        <fieldset style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}>
          <legend style={{ fontSize: 13, fontWeight: 600, color: 'var(--muted)', padding: 0, marginBottom: 6 }}>
            大状态筛选（不勾选 = 不限大状态）
          </legend>
          <div className="check-list">
            {STATUS_ORDER.map((s) => (
              <Checkbox
                key={s}
                label={STATUS_META[s].label}
                checked={statuses.includes(s)}
                onChange={(on) =>
                  setStatuses((prev) => (on ? (prev.includes(s) ? prev : [...prev, s]) : prev.filter((x) => x !== s)))
                }
              />
            ))}
          </div>
        </fieldset>
        <fieldset style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}>
          <legend style={{ fontSize: 13, fontWeight: 600, color: 'var(--muted)', padding: 0, marginBottom: 6 }}>
            小事件类型筛选（不勾选 = 不限事件类型）
          </legend>
          <div className="check-list">
            {EVENT_TYPE_ORDER.map((t) => (
              <Checkbox
                key={t}
                label={`${EVENT_TYPE_META[t].categoryLabel}：${EVENT_TYPE_META[t].label}`}
                checked={eventTypes.includes(t)}
                onChange={(on) =>
                  setEventTypes((prev) =>
                    on ? (prev.includes(t) ? prev : [...prev, t]) : prev.filter((x) => x !== t),
                  )
                }
              />
            ))}
          </div>
        </fieldset>
        <p className="muted small" style={{ margin: 0, lineHeight: 1.6 }}>
          将匹配：大状态为「{statusText}」且包含「{eventText}」中任一类小事件的申请（两个维度同时满足；小事件任一命中即可，不要求每种各一条）。
        </p>
      </form>
    </Dialog>
  )
}
