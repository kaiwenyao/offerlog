import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Button, LinkButton, Select } from '../../ds'
import { api, fetchAllPages } from '../../lib/api'
import { formatBytes, formatDateTime } from '../../lib/datetime'
import { downloadUrl } from '../../lib/files'
import { qk } from '../../lib/keys'
import type { Application, Attachment } from '../../lib/types'
import { FilePreviewDialog } from '../../components/attachments'
import { ConfirmDialog, EmptyState, ErrorBanner, PageHeader, PageSpinner } from '../../components/ui'

export function FilesPage() {
  const qc = useQueryClient()
  const [selectedAppId, setSelectedAppId] = useState('')
  const [previewFile, setPreviewFile] = useState<Attachment | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<Attachment | null>(null)
  const [deleting, setDeleting] = useState(false)
  const [deleteError, setDeleteError] = useState<unknown>(null)

  const appsQuery = useQuery({
    queryKey: qk.applications(),
    queryFn: () => fetchAllPages<Application>('/api/applications', { limit: 200 }),
  })
  const filesQuery = useQuery({
    queryKey: qk.files(selectedAppId || 'all'),
    queryFn: () =>
      fetchAllPages<Attachment>('/api/files', {
        limit: 200,
        query: { applicationId: selectedAppId || undefined },
      }),
  })

  const apps = appsQuery.data ?? []
  const appById = useMemo(() => new Map(apps.map((a) => [a.id, a])), [apps])
  const files = filesQuery.data ?? []

  const confirmDelete = async () => {
    if (!deleteTarget || deleting) return
    setDeleting(true)
    setDeleteError(null)
    try {
      await api.del(`/api/files/${deleteTarget.id}`)
      setDeleteTarget(null)
      await qc.invalidateQueries({ queryKey: qk.filesRoot })
      await filesQuery.refetch()
    } catch (err) {
      setDeleteError(err)
    } finally {
      setDeleting(false)
    }
  }

  return (
    <div className="page">
      <PageHeader
        title="文件库"
        subtitle="全局查看所有已上传附件；可按申请筛选并直接预览或下载，附件操作不会改变大状态。"
      />
      <div className="panel">
        <div className="stack-sm">
          <div style={{ maxWidth: 420 }}>
            <Select
              label="按申请筛选"
              value={selectedAppId}
              options={[
                { value: '', label: '全部申请' },
                ...apps.map((a) => ({ value: a.id, label: `${a.company} · ${a.position}` })),
              ]}
              onChange={(e) => setSelectedAppId(e.target.value)}
            />
          </div>
          <div className="row-between muted small">
            <span>共 {files.length} 个附件</span>
          </div>
          <p className="muted small" style={{ margin: 0 }}>
            需要上传新附件？进入对应申请详情页的「附件」区上传。 <Link to="/applications">前往申请库</Link>
          </p>
          {appsQuery.isError && (
            <ErrorBanner error={appsQuery.error} onRetry={() => void appsQuery.refetch()} />
          )}
        </div>
      </div>

      {filesQuery.isPending && <PageSpinner label="正在加载文件…" />}
      {filesQuery.isError && <ErrorBanner error={filesQuery.error} onRetry={() => void filesQuery.refetch()} />}
      {!filesQuery.isPending && !filesQuery.isError && files.length === 0 && (
        <EmptyState
          title={selectedAppId ? '该申请下暂无附件' : '暂无附件'}
          description="进入对应申请详情页的「附件」区上传文件后，可在这里统一预览和下载。"
          action={<Link to="/applications">前往申请库</Link>}
        />
      )}
      {!filesQuery.isPending && !filesQuery.isError && files.length > 0 && (
        <ul className="entity-list entity-list-grid">
          {files.map((f) => {
            const company = appById.get(f.applicationId)?.company ?? '查看对应申请'
            return (
              <li key={f.id} className="entity-row">
                <div className="entity-main">
                  <div className="entity-title-line">
                    <Link to={`/applications/${f.applicationId}`} className="entity-title-link">
                      {company}
                    </Link>
                  </div>
                  <div className="break-word" style={{ fontWeight: 600 }}>
                    {f.filename}
                  </div>
                  <div className="entity-meta muted small">
                    <span>{formatBytes(f.sizeBytes)}</span>
                    <span>上传于 {formatDateTime(f.createdAt)}</span>
                  </div>
                  <div className="tiny muted break-word">{f.contentType}</div>
                </div>
                <div className="entity-actions">
                  <Button size="sm" variant="secondary" onClick={() => setPreviewFile(f)}>
                    预览
                  </Button>
                  <LinkButton size="sm" variant="secondary" href={downloadUrl(f.id)} download={f.filename}>
                    下载
                  </LinkButton>
                  <Button
                    size="sm"
                    variant="ghost"
                    style={{ color: 'var(--danger)' }}
                    onClick={() => {
                      setDeleteError(null)
                      setDeleteTarget(f)
                    }}
                  >
                    删除
                  </Button>
                </div>
              </li>
            )
          })}
        </ul>
      )}

      <FilePreviewDialog file={previewFile} onClose={() => setPreviewFile(null)} />
      <ConfirmDialog
        open={deleteTarget !== null}
        title="删除附件"
        description={
          deleteTarget
            ? `确定删除附件「${deleteTarget.filename}」吗？此操作不可恢复，但不会改变申请大状态。`
            : undefined
        }
        loading={deleting}
        error={deleteError}
        onClose={() => {
          if (deleting) return
          setDeleteTarget(null)
          setDeleteError(null)
        }}
        onConfirm={() => void confirmDelete()}
      />
    </div>
  )
}
