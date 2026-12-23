import type { ReactNode } from 'react'
import { AlertCircle, Inbox } from 'lucide-react'
import { Badge, Button, Dialog } from '../ds'
import { errorMessage } from '../lib/api'
import { STATUS_META } from '../lib/status'
import { EVENT_TYPE_META } from '../lib/events'
import type { EventType, Status } from '../lib/types'

export function Spinner() {
  return <span className="spinner" aria-hidden="true" />
}

export function PageSpinner({ label = '加载中…' }: { label?: string }) {
  return (
    <div className="loading-state" role="status">
      <Spinner />
      <span className="sr-only">{label}</span>
      <span className="muted small" aria-hidden="true">
        {label}
      </span>
    </div>
  )
}

export function StatusBadge({ status }: { status: Status }) {
  const meta = STATUS_META[status]
  return (
    <Badge tone={meta.tone} dot style={{ height: 24, fontSize: 12, padding: '0 10px' }}>
      {meta.label}
    </Badge>
  )
}

export function EventTypeBadge({ type }: { type: EventType }) {
  const meta = EVENT_TYPE_META[type]
  return (
    <span className={`event-badge ${meta.category === 'OA' ? 'event-badge-oa' : 'event-badge-interview'}`}>
      <span className="event-badge-kind">{meta.categoryLabel}</span>
      <span>{meta.label}</span>
    </span>
  )
}

export function EmptyState({
  title,
  description,
  action,
}: {
  title: string
  description?: string
  action?: ReactNode
}) {
  return (
    <div className="empty-state">
      <Inbox size={28} aria-hidden="true" className="empty-icon" />
      <p className="empty-title">{title}</p>
      {description && <p className="empty-desc">{description}</p>}
      {action && <div style={{ marginTop: 'var(--space-3)' }}>{action}</div>}
    </div>
  )
}

export function ErrorBanner({
  error,
  onRetry,
  onClose,
}: {
  error: unknown
  onRetry?: () => void
  onClose?: () => void
}) {
  if (!error) return null
  return (
    <div className="alert alert-error" role="alert">
      <AlertCircle size={16} aria-hidden="true" style={{ flexShrink: 0, marginTop: 2 }} />
      <div style={{ flex: 1, minWidth: 0, overflowWrap: 'break-word' }}>{errorMessage(error)}</div>
      {onRetry && (
        <Button size="sm" variant="secondary" onClick={onRetry}>
          重试
        </Button>
      )}
      {onClose && (
        <Button size="sm" variant="ghost" onClick={onClose} aria-label="关闭错误提示">
          ✕
        </Button>
      )}
    </div>
  )
}

export function NoticeBanner({
  children,
  tone = 'info',
}: {
  children: ReactNode
  tone?: 'info' | 'warning' | 'success'
}) {
  if (!children) return null
  const cls = tone === 'success' ? 'alert-success' : tone === 'warning' ? 'alert-warning' : 'alert-info'
  return (
    <div className={`alert ${cls}`} role="status" aria-live="polite">
      <div>{children}</div>
    </div>
  )
}

export function PageHeader({
  title,
  subtitle,
  actions,
}: {
  title: string
  subtitle?: string
  actions?: ReactNode
}) {
  return (
    <div className="page-header">
      <div style={{ minWidth: 0 }}>
        <h1 className="page-title">{title}</h1>
        {subtitle && <p className="page-subtitle">{subtitle}</p>}
      </div>
      {actions && <div className="page-actions">{actions}</div>}
    </div>
  )
}

export function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel = '确认删除',
  cancelLabel = '取消',
  danger = true,
  loading = false,
  error,
  onConfirm,
  onClose,
}: {
  open: boolean
  title: string
  description?: ReactNode
  confirmLabel?: string
  cancelLabel?: string
  danger?: boolean
  loading?: boolean
  error?: unknown
  onConfirm: () => void
  onClose: () => void
}) {
  return (
    <Dialog
      open={open}
      title={title}
      onClose={() => {
        if (!loading) onClose()
      }}
      width={460}
      footer={
        <>
          <Button variant="secondary" type="button" onClick={onClose} disabled={loading}>
            {cancelLabel}
          </Button>
          <Button variant={danger ? 'danger' : 'primary'} type="button" onClick={onConfirm} disabled={loading}>
            {loading ? '处理中…' : confirmLabel}
          </Button>
        </>
      }
    >
      {description && <div style={{ color: 'var(--text-muted)', lineHeight: 1.6, marginBottom: 'var(--space-3)' }}>{description}</div>}
      <ErrorBanner error={error} />
    </Dialog>
  )
}
