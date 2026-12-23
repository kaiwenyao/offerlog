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
  compact = false,
}: {
  items: Application[]
  emptyTitle?: string
  emptyDescription?: string
  actions?: (app: Application) => ReactNode
  className?: string
  compact?: boolean
}) {
  if (items.length === 0) {
    return <EmptyState title={emptyTitle} description={emptyDescription} />
  }
  if (compact) {
    return (
      <div className="table-wrap">
        <table className="data-table entity-compact-table">
          <colgroup>
            <col style={{ width: '17%' }} />
            <col style={{ width: '26%' }} />
            <col style={{ width: 176 }} />
            <col />
            <col style={{ width: 112 }} />
            <col style={{ width: 132 }} />
          </colgroup>
          <thead>
            <tr>
              <th>公司</th>
              <th>职位</th>
              <th>状态变更时间</th>
              <th>备注</th>
              <th>状态</th>
              <th>操作</th>
            </tr>
          </thead>
          <tbody>
            {items.map((app) => (
              <tr key={app.id}>
                <td className="entity-ellipsis">
                  <Link to={`/applications/${app.id}`} className="entity-title-link" title={app.company}>
                    {app.company}
                  </Link>
                </td>
                <td>
                  <div className="entity-position-cell">
                    <Link to={`/applications/${app.id}`} className="entity-position" title={app.position}>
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
                </td>
                <td className="muted small tabular">{formatDateTime(app.statusChangedAt)}</td>
                <td className="entity-ellipsis muted small" title={app.notes || undefined}>
                  {app.notes || '—'}
                </td>
                <td>
                  <StatusBadge status={app.status} />
                </td>
                <td>{actions && <div className="entity-actions">{actions(app)}</div>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    )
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
