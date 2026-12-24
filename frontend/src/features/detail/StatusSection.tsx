import { Button } from '../../ds'
import { Crest } from '../../components/Crest'
import { Send, ArrowUpRight, Check, X } from 'lucide-react'
import { STATUS_LABELS, STATUS_META, availableStatusActions, type StatusAction } from '../../lib/status'
import { formatDateTime } from '../../lib/datetime'
import type { Application } from '../../lib/types'
import './detail.css'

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
    <div className="lake-banner detail-status-banner">
      <div className="detail-status-main">
        <div className="detail-status-info">
          <Crest variant={app.status} size={88}>
            {app.status === 'APPLIED' ? (
              <Send size={34} strokeWidth={2.5} aria-hidden="true" />
            ) : app.status === 'IN_PROGRESS' ? (
              <ArrowUpRight size={40} strokeWidth={2.5} aria-hidden="true" />
            ) : app.status === 'OFFER' ? (
              <Check size={40} strokeWidth={3} aria-hidden="true" />
            ) : (
              <X size={40} strokeWidth={3} aria-hidden="true" />
            )}
          </Crest>
          <div style={{ minWidth: 0 }}>
            <div className="detail-status-kicker">当前大状态</div>
            <h2 className="detail-status-name">{STATUS_LABELS[app.status]}</h2>
            <p className="detail-status-desc">{meta.description}</p>
            <p className="detail-status-time">状态变更时间：{formatDateTime(app.statusChangedAt)}</p>
          </div>
        </div>
        <div className="detail-status-actions">
          {actions.map((action) => (
            <Button
              key={`${action.kind}-${action.to}`}
              variant={action.variant}
              size="lg"
              onClick={() => onAction(action)}
            >
              {action.label}
            </Button>
          ))}
        </div>
      </div>
      <p className="detail-status-rules">
        普通流转只能在当前状态允许的选项中选择；终态需显式重开回「有进展」。每次创建、流转和重开都会追加只读历史；添加、编辑或删除小事件不会改变大状态。
      </p>
    </div>
  )
}
