import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useSearchParams } from 'react-router-dom'
import { Button } from '../../ds'
import { ApplicationList } from '../../components/ApplicationList'
import {
  ConfirmDialog,
  EmptyState,
  ErrorBanner,
  EventTypeBadge,
  PageHeader,
  PageSpinner,
  StatusBadge,
} from '../../components/ui'
import { api, fetchAllPages } from '../../lib/api'
import { EVENT_TYPE_META } from '../../lib/events'
import { qk } from '../../lib/keys'
import { STATUS_LABELS } from '../../lib/status'
import type { Application, SavedView } from '../../lib/types'
import { ViewFormDialog } from './ViewFormDialog'
import './views.css'

function FilterSemantics() {
  return (
    <ul className="muted small" style={{ margin: 0, paddingLeft: 18, lineHeight: 1.7 }}>
      <li>大状态非空：申请的当前大状态必须在所选大状态之中（多选为「或」，任一命中即可）；空数组 = 不限大状态。</li>
      <li>
        小事件类型非空：申请至少包含一条属于所选类型的小事件（多选为「或」，任意命中即可，不要求每种各一条）；空数组 =
        不限事件类型。
      </li>
      <li>两个维度都非空时取「且」（AND），必须同时满足。</li>
    </ul>
  )
}

export function ViewsPage() {
  const qc = useQueryClient()
  const [searchParams, setSearchParams] = useSearchParams()
  const urlSelectedId = searchParams.get('view') ?? searchParams.get('id')

  const [creating, setCreating] = useState(false)
  const [editing, setEditing] = useState<SavedView | null>(null)
  const [deleting, setDeleting] = useState<SavedView | null>(null)
  const [deletingLoading, setDeletingLoading] = useState(false)
  const [deleteError, setDeleteError] = useState<unknown>(null)

  const viewsQuery = useQuery({
    queryKey: qk.views,
    queryFn: () => fetchAllPages<SavedView>('/api/views', { limit: 200 }),
  })
  const views = viewsQuery.data
  const selected = views?.find((v) => v.id === urlSelectedId) ?? null
  const selectedId = selected?.id ?? null

  const resultsQuery = useQuery({
    queryKey: qk.viewApplications(selected?.id ?? ''),
    queryFn: () => fetchAllPages<Application>(`/api/views/${selected?.id}/applications`, { limit: 200 }),
    enabled: Boolean(selected),
  })

  function selectView(id: string) {
    setSearchParams({ view: id }, { replace: true })
  }

  function openDelete(v: SavedView) {
    setDeleteError(null)
    setDeleting(v)
  }

  async function handleDelete() {
    if (!deleting || deletingLoading) return
    setDeletingLoading(true)
    setDeleteError(null)
    try {
      await api.del(`/api/views/${deleting.id}`)
      // Clear selection and remove cached results BEFORE invalidating so we never
      // refetch /api/views/{deletedId}/applications (which would 404).
      qc.removeQueries({ queryKey: qk.viewApplications(deleting.id) })
      if (selectedId === deleting.id || urlSelectedId === deleting.id) {
        setSearchParams({}, { replace: true })
      }
      await qc.invalidateQueries({ queryKey: qk.views })
      setDeleting(null)
    } catch (err) {
      setDeleteError(err)
    } finally {
      setDeletingLoading(false)
    }
  }

  return (
    <div className="page">
      <PageHeader
        title="保存视图"
        subtitle="用「大状态 + 小事件类型」组合条件保存常用筛选视角；不勾选表示该维度不限。"
        actions={<Button onClick={() => setCreating(true)}>新建视图</Button>}
      />

      <div className="vw-layout">
        <section className="panel min-w-0" aria-label="视图列表">
          <div className="panel-header">
            <h2 className="panel-title">视图列表</h2>
          </div>
          {viewsQuery.isPending ? (
            <PageSpinner />
          ) : viewsQuery.isError ? (
            <ErrorBanner error={viewsQuery.error} onRetry={() => void viewsQuery.refetch()} />
          ) : !views || views.length === 0 ? (
            <EmptyState
              title="还没有保存视图"
              description="保存常用的大状态与小事件组合，快速查看匹配的申请。"
              action={<Button onClick={() => setCreating(true)}>新建第一个保存视图</Button>}
            />
          ) : (
            <ul style={{ listStyle: 'none', margin: 0, padding: 0 }}>
              {views.map((v) => {
                const isSelected = selectedId === v.id
                return (
                  <li
                    key={v.id}
                    style={{ borderBottom: '1px solid var(--border-alt)', padding: '8px 0' }}
                  >
                    <button
                      type="button"
                      className="vw-select-btn"
                      onClick={() => selectView(v.id)}
                      aria-pressed={isSelected}
                      style={{
                        width: '100%',
                        textAlign: 'left',
                        padding: 10,
                        border: '1.5px solid ' + (isSelected ? 'var(--accent)' : 'transparent'),
                        borderRadius: 6,
                        background: isSelected ? 'var(--accent-100)' : 'transparent',
                        cursor: 'pointer',
                        color: 'var(--text)',
                      }}
                    >
                      <div style={{ fontWeight: 600, marginBottom: 4 }}>{v.name}</div>
                      <div className="muted small" style={{ lineHeight: 1.6 }}>
                        大状态：{v.statuses.length ? v.statuses.map((s) => STATUS_LABELS[s]).join('、') : '不限'}
                      </div>
                      <div className="muted small" style={{ lineHeight: 1.6 }}>
                        小事件：{v.eventTypes.length ? v.eventTypes.map((t) => EVENT_TYPE_META[t].label).join('、') : '不限'}
                      </div>
                    </button>
                    <div className="row" style={{ justifyContent: 'flex-end', marginTop: 2 }}>
                      <Button size="sm" variant="ghost" onClick={() => setEditing(v)}>
                        编辑
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        style={{ color: 'var(--danger)' }}
                        onClick={() => openDelete(v)}
                      >
                        删除
                      </Button>
                    </div>
                  </li>
                )
              })}
            </ul>
          )}
        </section>

        <section className="panel min-w-0" aria-label="匹配申请">
          {selected ? (
            <>
              <div className="panel-header">
                <div style={{ minWidth: 0 }}>
                  <h2 className="panel-title break-word">{selected.name}</h2>
                </div>
                <div className="panel-actions">
                  <Button size="sm" variant="secondary" onClick={() => setEditing(selected)}>
                    编辑
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    style={{ color: 'var(--danger)' }}
                    onClick={() => openDelete(selected)}
                  >
                    删除
                  </Button>
                </div>
              </div>

              <div className="stack-sm" style={{ marginBottom: 16 }}>
                <div className="row" style={{ alignItems: 'flex-start' }}>
                  <span className="muted small" style={{ paddingTop: 4 }}>大状态：</span>
                  {selected.statuses.length ? (
                    <div className="vw-badges">
                      {selected.statuses.map((s) => (
                        <StatusBadge key={s} status={s} />
                      ))}
                    </div>
                  ) : (
                    <span className="muted small" style={{ paddingTop: 4 }}>不限大状态</span>
                  )}
                </div>
                <div className="row" style={{ alignItems: 'flex-start' }}>
                  <span className="muted small" style={{ paddingTop: 4 }}>小事件：</span>
                  {selected.eventTypes.length ? (
                    <div className="vw-badges">
                      {selected.eventTypes.map((t) => (
                        <EventTypeBadge key={t} type={t} />
                      ))}
                    </div>
                  ) : (
                    <span className="muted small" style={{ paddingTop: 4 }}>不限小事件类型</span>
                  )}
                </div>
              </div>

              {resultsQuery.isPending ? (
                <PageSpinner />
              ) : resultsQuery.isError ? (
                <ErrorBanner
                  error={resultsQuery.error}
                  onRetry={() => void resultsQuery.refetch()}
                />
              ) : (
                <>
                  <p style={{ margin: '0 0 8px', fontWeight: 600 }}>
                    匹配到 {(resultsQuery.data ?? []).length} 条申请
                  </p>
                  <div style={{ marginBottom: 12 }}>
                    <FilterSemantics />
                  </div>
                  <ApplicationList
                    className="entity-list-grid"
                    items={resultsQuery.data ?? []}
                    emptyTitle="没有申请符合该视图条件"
                    emptyDescription="可以编辑视图放宽条件，或先创建/调整申请。"
                  />
                </>
              )}
            </>
          ) : (
            <div className="stack-sm">
              <h2 className="panel-title">选择一个保存视图</h2>
              <p className="muted small" style={{ margin: 0 }}>
                从左侧选择一个视图查看匹配申请，或新建一个常用筛选视角。刷新页面后会保留当前选中视图。
              </p>
              <FilterSemantics />
              <div>
                <Button onClick={() => setCreating(true)}>新建保存视图</Button>
              </div>
            </div>
          )}
        </section>
      </div>

      {creating && <ViewFormDialog view={null} onClose={() => setCreating(false)} />}
      {editing && (
        <ViewFormDialog key={editing.id} view={editing} onClose={() => setEditing(null)} />
      )}
      <ConfirmDialog
        open={Boolean(deleting)}
        title={deleting ? `删除保存视图「${deleting.name}」？` : '删除保存视图？'}
        description="只会删除这个保存视图，不会删除任何申请数据。此操作不可撤销。"
        loading={deletingLoading}
        error={deleteError}
        onConfirm={() => void handleDelete()}
        onClose={() => {
          if (deletingLoading) return
          setDeleting(null)
          setDeleteError(null)
        }}
      />
    </div>
  )
}
