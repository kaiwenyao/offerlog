import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { ExternalLink } from 'lucide-react'
import type { Application } from '../lib/types'
import { formatDateTime } from '../lib/datetime'
import { EmptyState, StatusBadge } from './ui'

export function ApplicationList({
  items,
  emptyTitle = '暂无匹配的申请',
  emptyDescription = '可以调整筛选条件，或新建一条「已投递」申请。',
  actions,
  className,
}: {
  items: Application[]
  emptyTitle?: string
  emptyDescription?: string
  actions?: (app: Application) => ReactNode
  className?: string
}) {
  if (items.length === 0) {
    return <EmptyState title={emptyTitle} description={emptyDescription} />
  }
  return (
    <ul className={className ? `entity-list ${className}` : 'entity-list'}>
      {items.map((app) => (
        <li key={app.id} className="entity-row">
          <div className="entity-main">
            <div className="entity-title-line">
              <Link to={`/applications/${app.id}`} className="entity-title-link">
                {app.company}
              </Link>
              <span className="entity-sep" aria-hidden="true">
                /
              </span>
              <Link to={`/applications/${app.id}`} className="entity-position">
                {app.position}
              </Link>
              {app.jobUrl && (
                <a
                  href={app.jobUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="entity-ext-link"
                  aria-label={`打开 ${app.company} 职位链接（新窗口）`}
                  title="打开职位链接"
                >
                  <ExternalLink size={14} aria-hidden="true" />
                </a>
              )}
            </div>
            <div className="entity-meta muted small">
              <span>状态变更于 {formatDateTime(app.statusChangedAt)}</span>
              {app.notes && <span className="entity-note">备注：{app.notes}</span>}
            </div>
          </div>
          <div className="entity-side">
            <StatusBadge status={app.status} />
            {actions && <div className="entity-actions">{actions(app)}</div>}
          </div>
        </li>
      ))}
    </ul>
  )
}
