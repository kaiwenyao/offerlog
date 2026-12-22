import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Badge, Button, Tabs } from '../../ds'
import {
  ConfirmDialog,
  EmptyState,
  ErrorBanner,
  NoticeBanner,
  PageHeader,
  PageSpinner,
} from '../../components/ui'
import { api, fetchAllPages } from '../../lib/api'
import { formatDateTime } from '../../lib/datetime'
import { qk } from '../../lib/keys'
import type { Notification } from '../../lib/types'

export function NotificationsPage() {
  const navigate = useNavigate()
  const qc = useQueryClient()
  const [filter, setFilter] = useState<'all' | 'unread'>('all')
  const [markingAll, setMarkingAll] = useState(false)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [deleting, setDeleting] = useState<Notification | null>(null)
  const [deletingBusy, setDeletingBusy] = useState(false)
  const [actionError, setActionError] = useState<unknown>(null)
  const [notice, setNotice] = useState<string | null>(null)

  const { data, isPending, isError, error, refetch, isFetching } = useQuery({
    queryKey: ['notifications', 'list', filter],
    queryFn: () =>
      fetchAllPages<Notification>('/api/notifications', {
        limit: 200,
        query: { unread: filter === 'unread' ? true : undefined },
      }),
  })

  function invalidateNotifications() {
    void qc.invalidateQueries({ queryKey: qk.notifications })
    void qc.invalidateQueries({ queryKey: qk.home })
  }

  async function markAllRead() {
    setMarkingAll(true)
    setActionError(null)
    setNotice(null)
    try {
      const res = await api.post<{ updated: number }>('/api/notifications/read-all')
      setNotice(`已将 ${res.updated} 条未读通知标为已读`)
      invalidateNotifications()
    } catch (err) {
      setActionError(err)
    } finally {
      setMarkingAll(false)
    }
  }

  async function markOne(n: Notification) {
    setBusyId(n.id)
    setActionError(null)
    try {
      await api.post<Notification>(`/api/notifications/${n.id}/read`)
      invalidateNotifications()
    } catch (err) {
      setActionError(err)
    } finally {
      setBusyId(null)
    }
  }

  async function openApplication(n: Notification) {
    try {
      if (!n.readAt) {
        try {
          await api.post<Notification>(`/api/notifications/${n.id}/read`)
        } catch {
          // Navigation to the application should still proceed if marking read fails.
        }
      }
    } finally {
      invalidateNotifications()
      navigate(`/applications/${n.applicationId}`)
    }
  }

  async function confirmDelete() {
    if (!deleting || deletingBusy) return
    setDeletingBusy(true)
    setActionError(null)
    try {
      await api.del(`/api/notifications/${deleting.id}`)
      setDeleting(null)
      invalidateNotifications()
    } catch (err) {
      setActionError(err)
    } finally {
      setDeletingBusy(false)
    }
  }

  const items = data ?? []

  return (
    <div className="page">
      <PageHeader
        title="通知"
        subtitle="面试提醒到期后由后台 worker 自动生成（约每 30 秒轮询一次），保存提醒后不会立刻出现。"
        actions={
          <>
            <Button variant="secondary" onClick={() => refetch()} disabled={isFetching}>
              刷新
            </Button>
            <Button onClick={() => void markAllRead()} disabled={markingAll}>
              全部标为已读
            </Button>
          </>
        }
      />
      <div className="row-between">
        <Tabs
          items={[
            { value: 'all', label: '全部通知' },
            { value: 'unread', label: '未读通知' },
          ]}
          value={filter}
          onChange={(v) => setFilter(v === 'unread' ? 'unread' : 'all')}
          ariaLabel="通知筛选"
        />
        {!isPending && !isError && (
          <span className="muted small">
            {filter === 'unread' ? `共 ${items.length} 条未读通知` : `共 ${items.length} 条通知`}
          </span>
        )}
      </div>
      {notice && <NoticeBanner tone="success">{notice}</NoticeBanner>}
      <ErrorBanner error={actionError} />
      {isPending ? (
        <PageSpinner />
      ) : isError ? (
        <ErrorBanner error={error} onRetry={refetch} />
      ) : items.length === 0 ? (
        <EmptyState
          title={filter === 'unread' ? '未读通知为空' : '还没有通知'}
          description="面试提醒到期后，后台 worker 会自动生成通知（约每 30 秒轮询一次），保存提醒后不会立刻出现。可前往日历为约定面试设置提醒。"
          action={<Button onClick={() => navigate('/calendar')}>去设置面试提醒</Button>}
        />
      ) : (
        <ul className="entity-list">
          {items.map((n, i) => (
            <li
              key={n.id}
              style={{
                padding: '14px 16px',
                borderTop: i > 0 ? '1px solid var(--border)' : undefined,
                borderLeft: n.readAt ? undefined : '3px solid var(--accent)',
                background: n.readAt ? undefined : 'var(--accent-100)',
              }}
            >
              <div className="row-between">
                <div className="row">
                  {!n.readAt ? (
                    <Badge tone="accent" dot>
                      未读
                    </Badge>
                  ) : (
                    <span className="muted small">已读</span>
                  )}
                  <Badge tone="neutral">面试提醒</Badge>
                </div>
                <span className="muted small">
                  收到于 {formatDateTime(n.createdAt)}
                  {n.readAt ? ` · 阅读于 ${formatDateTime(n.readAt)}` : ''}
                </span>
              </div>
              <div style={{ fontWeight: 600, fontSize: 15, marginTop: 8 }} className="break-word">
                {n.title}
              </div>
              <p className="break-word" style={{ whiteSpace: 'pre-wrap', margin: '6px 0' }}>
                {n.body}
              </p>
              <div className="row" style={{ marginTop: 8 }}>
                <Button size="sm" variant="primary" onClick={() => void openApplication(n)}>
                  查看对应申请
                </Button>
                {!n.readAt && (
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => void markOne(n)}
                    disabled={busyId === n.id}
                  >
                    标为已读
                  </Button>
                )}
                <Button
                  size="sm"
                  variant="ghost"
                  style={{ color: 'var(--danger)' }}
                  onClick={() => {
                    setActionError(null)
                    setDeleting(n)
                  }}
                >
                  删除
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}
      <ConfirmDialog
        open={deleting !== null}
        title="删除通知"
        description={deleting ? `确定删除通知「${deleting.title}」吗？此操作不可撤销。` : undefined}
        loading={deletingBusy}
        error={actionError}
        onConfirm={() => void confirmDelete()}
        onClose={() => {
          if (!deletingBusy) setDeleting(null)
        }}
      />
    </div>
  )
}
