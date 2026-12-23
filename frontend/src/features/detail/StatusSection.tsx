import { Button } from '../../ds'
import { StatusBadge } from '../../components/ui'
import { formatDateTime } from '../../lib/datetime'
import { STATUS_META, availableStatusActions, type StatusAction } from '../../lib/status'
import type { Application } from '../../lib/types'

export function StatusSection({
  app,
  onAction,
}: {
  app: Application
  onAction: (action: StatusAction) => void
}) {
  const meta = STATUS_META[app.status]
  const actions = availableStatusActions(app.status)

  return (
    <div className="panel">
      <div className="panel-header">
        <div>
          <h2 className="panel-title">大状态</h2>
          <p className="panel-subtitle">大状态由你显式流转或重开，小事件与附件操作不会改变它</p>
        </div>
        <div className="panel-actions">
          <StatusBadge status={app.status} />
        </div>
      </div>
      <div className="stack-sm" style={{ marginTop: 'var(--space-3)' }}>
        <div className="muted small">状态变更时间：{formatDateTime(app.statusChangedAt)}</div>
        <p style={{ margin: 0 }}>{meta.description}</p>
        <p className="small muted" style={{ margin: 0 }}>
          普通流转只能在当前状态允许的选项中选择；终态需显式重开回「有进展」。每次创建、流转和重开都会追加只读历史。
        </p>
        <div className="row" style={{ marginTop: 'var(--space-2)' }}>
          {actions.map((action) => (
            <Button key={`${action.kind}-${action.to}`} variant={action.variant} onClick={() => onAction(action)}>
              {action.label}
            </Button>
          ))}
        </div>
      </div>
    </div>
  )
}
