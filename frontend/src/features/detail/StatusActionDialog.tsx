import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Button, Dialog, Textarea } from '../../ds'
import { ErrorBanner, StatusBadge } from '../../components/ui'
import { ApiError, api } from '../../lib/api'
import { invalidateApplicationAggregates, qk } from '../../lib/keys'
import { STATUS_LABELS, canReopen, canTransition, type StatusAction } from '../../lib/status'
import type { Application } from '../../lib/types'

export function StatusActionDialog({
  app,
  action,
  onClose,
  onStale,
}: {
  app: Application
  action: StatusAction | null
  onClose: () => void
  onStale?: () => void
}) {
  const qc = useQueryClient()
  const [note, setNote] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<unknown>(null)

  if (!action) return null

  const toStatus = action.kind === 'reopen' ? 'IN_PROGRESS' : action.to
  const formId = 'status-action-form'
  const stillAllowed = action.kind === 'reopen' ? canReopen(app.status) : canTransition(app.status, action.to)

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (saving || !action) return
    setSaving(true)
    setError(null)
    try {
      if (action.kind === 'transition') {
        await api.post<Application>(`/api/applications/${app.id}/transitions`, {
          fromStatus: app.status,
          toStatus: action.to,
          note,
        })
      } else {
        await api.post<Application>(`/api/applications/${app.id}/reopen`, {
          fromStatus: app.status,
          note,
        })
      }
      onClose()
      await qc.refetchQueries({ queryKey: qk.application(app.id) })
      void qc.invalidateQueries({ queryKey: qk.history(app.id) })
      invalidateApplicationAggregates(qc)
    } catch (err) {
      setError(err)
      if (err instanceof ApiError && err.status === 409) {
        await qc.refetchQueries({ queryKey: qk.application(app.id) })
        void qc.invalidateQueries({ queryKey: qk.history(app.id) })
        onStale?.()
      }
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog
      open={Boolean(action)}
      title={action.kind === 'reopen' ? '显式重开状态' : '确认状态变更'}
      onClose={() => {
        if (!saving) onClose()
      }}
      width={480}
      footer={
        <>
          <Button variant="secondary" type="button" onClick={onClose} disabled={saving}>
            取消
          </Button>
          <Button type="submit" form={formId} disabled={saving || !stillAllowed}>
            {saving ? '提交中…' : action.label}
          </Button>
        </>
      }
    >
      <form id={formId} className="form-stack" onSubmit={handleSubmit}>
        <div className="row" style={{ justifyContent: 'center', padding: 'var(--space-2) 0' }}>
          <StatusBadge status={app.status} />
          <span aria-hidden="true">→</span>
          <StatusBadge status={toStatus} />
        </div>
        {action.kind === 'reopen' ? (
          <p className="small muted" style={{ margin: 0 }}>
            {`将把「${STATUS_LABELS[app.status]}」显式重开回「有进展」，不会抹除历史记录。`}
          </p>
        ) : null}
        <ErrorBanner error={error} />
        {!stillAllowed ? (
          <p className="small" style={{ color: 'var(--warning-strong)', margin: 0 }}>
            大状态已更新为「{STATUS_LABELS[app.status]}」，当前弹窗中的操作已不再适用。请关闭弹窗后使用最新状态下的操作按钮。
          </p>
        ) : null}
        <Textarea
          label="备注（可选）"
          maxLength={4000}
          rows={4}
          hint="最长 4000 字，将写入本条只读状态历史"
          value={note}
          onChange={(e) => setNote(e.target.value)}
          disabled={saving}
        />
      </form>
    </Dialog>
  )
}
