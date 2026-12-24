import { useQuery } from '@tanstack/react-query'
import { Button } from '../../ds'
import { EmptyState, ErrorBanner, PageSpinner, StatusBadge } from '../../components/ui'
import { fetchAllPages } from '../../lib/api'
import { formatDateTime } from '../../lib/datetime'
import { qk } from '../../lib/keys'
import { STATUS_COLORS } from '../../lib/status'
import type { StatusChange } from '../../lib/types'

export function StatusHistorySection({ applicationId }: { applicationId: string }) {
  const query = useQuery({
    queryKey: qk.history(applicationId),
    queryFn: () => fetchAllPages<StatusChange>(`/api/applications/${applicationId}/status-history`, { limit: 200 }),
  })

  const rows = [...(query.data ?? [])].sort((a, b) => {
    const ta = Date.parse(a.changedAt)
    const tb = Date.parse(b.changedAt)
    const diff = (Number.isNaN(ta) ? 0 : ta) - (Number.isNaN(tb) ? 0 : tb)
    return diff !== 0 ? diff : a.id < b.id ? -1 : a.id > b.id ? 1 : 0
  })

  return (
    <div className="panel">
      <div className="panel-header">
        <div>
          <h2 className="panel-title">只读状态历史</h2>
          <p className="panel-subtitle">
            {`共 ${rows.length} 条记录 · 每次创建、流转与重开自动追加；历史不可修改或删除`}
          </p>
        </div>
        <div className="panel-actions">
          <Button size="sm" variant="ghost" onClick={() => query.refetch()} disabled={query.isFetching}>
            刷新
          </Button>
        </div>
      </div>
      {query.isPending ? (
        <PageSpinner label="加载状态历史…" />
      ) : query.isError ? (
        <ErrorBanner error={query.error} onRetry={() => query.refetch()} />
      ) : rows.length === 0 ? (
        <EmptyState title="暂无状态历史" />
      ) : (
        <ul className="timeline" style={{ marginTop: 'var(--space-3)' }}>
          {rows.map((row) => (
            <li key={row.id} className="timeline-item">
              <span
                className="timeline-dot"
                style={{ background: STATUS_COLORS[row.toStatus], borderColor: 'var(--ink)', borderRadius: '50%' }}
                aria-hidden="true"
              />
              <div className="timeline-head">
                <div className="row">
                  {row.fromStatus === null ? (
                    <>
                      <strong>初始记录：创建申请（无 → 已投递）</strong>
                      <StatusBadge status={row.toStatus} />
                    </>
                  ) : (
                    <>
                      <StatusBadge status={row.fromStatus} />
                      <span aria-hidden="true">→</span>
                      <StatusBadge status={row.toStatus} />
                    </>
                  )}
                </div>
                <span className="muted small">{formatDateTime(row.changedAt)}</span>
              </div>
              {row.note ? (
                <p className="small" style={{ margin: 'var(--space-2) 0 0', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
                  {row.note}
                </p>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
