import { useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Button, LinkButton } from '../../ds'
import { ApplicationAttachments } from '../../components/attachments'
import { ConfirmDialog, ErrorBanner, PageHeader, PageSpinner, StatusBadge } from '../../components/ui'
import { ApiError, api } from '../../lib/api'
import { formatDateTime } from '../../lib/datetime'
import { invalidateApplicationAggregates, qk } from '../../lib/keys'
import { STATUS_LABELS, availableStatusActions, type StatusAction } from '../../lib/status'
import type { Application, Status } from '../../lib/types'
import { ApplicationEditDialog } from './ApplicationEditDialog'
import { EventsSection } from './EventsSection'
import { StatusActionDialog } from './StatusActionDialog'
import { StatusHistorySection } from './StatusHistorySection'
import { StatusSection } from './StatusSection'

export function DetailPage() {
  const { id } = useParams<{ id: string }>()
  const navigate = useNavigate()
  const qc = useQueryClient()
  const [pendingAction, setPendingAction] = useState<StatusAction | null>(null)
  const [editOpen, setEditOpen] = useState(false)
  const [deleteOpen, setDeleteOpen] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [deleteError, setDeleteError] = useState<unknown>(null)

  const query = useQuery({
    queryKey: qk.application(id ?? ''),
    queryFn: () => api.get<Application>(`/api/applications/${id}`),
    enabled: Boolean(id),
  })

  if (!id) {
    return (
      <div className="page">
        <ErrorBanner error="缺少申请 ID，无法加载申请详情。" />
        <div>
          <Link to="/applications">返回申请库</Link>
        </div>
      </div>
    )
  }

  if (query.isPending) {
    return (
      <div className="page">
        <PageSpinner label="加载申请详情…" />
      </div>
    )
  }

  if (query.isError || !query.data) {
    const isNotFound = query.error instanceof ApiError && query.error.status === 404
    return (
      <div className="page">
        <ErrorBanner
          error={isNotFound ? '申请不存在、已被删除或不属于当前账号' : query.error}
          onRetry={isNotFound ? undefined : () => query.refetch()}
        />
        <div>
          <Link to="/applications">返回申请库</Link>
        </div>
      </div>
    )
  }

  const app = query.data

  function handleRequestTransition(to: Status) {
    const preset = availableStatusActions(app.status).find((a) => a.kind === 'transition' && a.to === to)
    setPendingAction(
      preset ?? { kind: 'transition', to, label: `流转到${STATUS_LABELS[to]}`, variant: 'primary' },
    )
  }

  function handleRequestReopen() {
    const preset = availableStatusActions(app.status).find((a) => a.kind === 'reopen')
    setPendingAction(preset ?? { kind: 'reopen', to: 'IN_PROGRESS', label: '显式重开到有进展', variant: 'primary' })
  }

  async function handleDelete() {
    if (deleting) return
    setDeleting(true)
    setDeleteError(null)
    try {
      await api.del(`/api/applications/${app.id}`)
      invalidateApplicationAggregates(qc)
      navigate('/applications', { replace: true })
    } catch (err) {
      setDeleteError(err)
      setDeleting(false)
    }
  }

  return (
    <div className="page">
      <div className="row-between">
        <Link to="/applications">← 返回申请库</Link>
        <StatusBadge status={app.status} />
      </div>
      <PageHeader
        title={app.company}
        subtitle={app.position}
        actions={
          <>
            <Button variant="secondary" onClick={() => setEditOpen(true)}>
              编辑资料
            </Button>
            <Button variant="ghost" style={{ color: 'var(--danger)' }} onClick={() => setDeleteOpen(true)}>
              删除申请
            </Button>
            {app.jobUrl ? (
              <LinkButton href={app.jobUrl} target="_blank" rel="noreferrer" variant="secondary">
                职位原文
              </LinkButton>
            ) : null}
          </>
        }
      />

      <nav aria-label="详情分区跳转" className="row panel">
        <a href="#detail-status">大状态</a>
        <a href="#detail-events">小事件</a>
        <a href="#detail-attachments">附件</a>
        <a href="#detail-history">状态历史</a>
      </nav>

      <section id="detail-status" style={{ scrollMarginTop: 76 }} aria-label="大状态">
        <StatusSection app={app} onAction={setPendingAction} />
      </section>

      <div className="dt-layout">
        <div className="dt-col">
          <section id="detail-events" style={{ scrollMarginTop: 76 }} aria-label="小事件">
            <EventsSection
              applicationId={app.id}
              appStatus={app.status}
              onRequestTransition={handleRequestTransition}
              onRequestReopen={handleRequestReopen}
            />
          </section>
        </div>

        <div className="dt-col">
          <section id="detail-attachments" style={{ scrollMarginTop: 76 }} aria-label="附件">
            <ApplicationAttachments applicationId={app.id} />
          </section>

          <section id="detail-history" style={{ scrollMarginTop: 76 }} aria-label="状态历史">
            <StatusHistorySection applicationId={app.id} />
          </section>

          <div className="panel">
        <div className="panel-header">
          <div>
            <h2 className="panel-title">申请资料</h2>
            <p className="panel-subtitle">职位描述、备注与时间信息（只读展示，点击「编辑资料」修改）</p>
          </div>
        </div>
        <div className="stack-sm" style={{ marginTop: 'var(--space-3)' }}>
          {app.jobDescription ? (
            <div>
              <div className="small muted" style={{ marginBottom: 'var(--space-1)' }}>
                职位描述
              </div>
              <div style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{app.jobDescription}</div>
            </div>
          ) : null}
          <div>
            <div className="small muted" style={{ marginBottom: 'var(--space-1)' }}>
              备注
            </div>
            <div style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{app.notes}</div>
          </div>
          <div className="row muted small">
            <span>创建时间：{formatDateTime(app.createdAt)}</span>
            <span>更新时间：{formatDateTime(app.updatedAt)}</span>
          </div>
            </div>
          </div>
        </div>
      </div>

      {pendingAction ? (
        <StatusActionDialog app={app} action={pendingAction} onClose={() => setPendingAction(null)} />
      ) : null}
      {editOpen ? <ApplicationEditDialog app={app} open={true} onClose={() => setEditOpen(false)} /> : null}
      <ConfirmDialog
        open={deleteOpen}
        title="删除申请"
        description={`确定删除「${app.company} · ${app.position}」吗？其状态历史、小事件、附件与提醒将一并删除，且不可恢复。`}
        confirmLabel="确认删除"
        danger
        loading={deleting}
        error={deleteError}
        onConfirm={handleDelete}
        onClose={() => {
          if (!deleting) {
            setDeleteOpen(false)
            setDeleteError(null)
          }
        }}
      />
    </div>
  )
}
