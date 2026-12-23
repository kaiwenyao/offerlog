import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Plus } from 'lucide-react'
import { Button, Checkbox, Dialog, Input, Select, Tabs } from '../../ds'
import { api, fetchAllPages } from '../../lib/api'
import { readApplicationLayout, storeApplicationLayout, type ApplicationLayout } from '../../lib/applicationLayout'
import { invalidateApplicationAggregates, qk } from '../../lib/keys'
import { isStatus, STATUS_META, STATUS_ORDER } from '../../lib/status'
import type { Application, SavedView, Status } from '../../lib/types'
import { ApplicationList } from '../../components/ApplicationList'
import { CsvTransferPanel } from '../../components/CsvTransferPanel'
import {
  ConfirmDialog,
  ErrorBanner,
  NoticeBanner,
  PageHeader,
  PageSpinner,
} from '../../components/ui'
import { ApplicationFormDialog } from './ApplicationFormDialog'

export function ApplicationsPage() {
  const qc = useQueryClient()
  const navigate = useNavigate()
  const [searchParams, setSearchParams] = useSearchParams()

  const urlQ = searchParams.get('q') ?? ''
  const newParam = searchParams.get('new')
  const rawStatus = searchParams.get('status') ?? ''
  const selectedStatuses: Status[] = []
  for (const part of rawStatus.split(',')) {
    if (isStatus(part) && !selectedStatuses.includes(part)) selectedStatuses.push(part)
  }
  const statusParam = selectedStatuses.length > 0 ? selectedStatuses.join(',') : undefined
  const trimmedQ = urlQ.trim()

  const [draftQ, setDraftQ] = useState(urlQ)
  useEffect(() => {
    setDraftQ(urlQ)
  }, [urlQ])

  const [createOpen, setCreateOpen] = useState(newParam === '1')
  useEffect(() => {
    if (newParam === '1') setCreateOpen(true)
  }, [newParam])

  const [layout, setLayout] = useState<ApplicationLayout>(readApplicationLayout)
  const [editing, setEditing] = useState<Application | null>(null)
  const [csvOpen, setCsvOpen] = useState(false)
  const [deleting, setDeleting] = useState<Application | null>(null)
  const [deleteBusy, setDeleteBusy] = useState(false)
  const [deleteError, setDeleteError] = useState<unknown>(null)
  const [createdApp, setCreatedApp] = useState<Application | null>(null)
  const [successText, setSuccessText] = useState<string | null>(null)
  const createSavedRef = useRef(false)

  const { data: items = [], isPending, isError, error, refetch } = useQuery<Application[]>({
    queryKey: [...qk.applications('list'), statusParam ?? 'all', trimmedQ],
    queryFn: () =>
      fetchAllPages<Application>(trimmedQ ? '/api/search' : '/api/applications', {
        limit: 200,
        query: { ...(trimmedQ ? { q: trimmedQ } : {}), status: statusParam },
      }),
  })

  const { data: views = [], isPending: viewsLoading } = useQuery<SavedView[]>({
    queryKey: qk.views,
    queryFn: () => fetchAllPages<SavedView>('/api/views', { limit: 200 }),
  })

  const onSearchSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const term = draftQ.trim()
    setDraftQ(term)
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev)
        if (term) next.set('q', term)
        else next.delete('q')
        return next
      },
      { replace: true },
    )
  }

  const onLayoutChange = (v: string) => {
    const next: ApplicationLayout = v === 'grid' ? 'grid' : 'list'
    setLayout(next)
    storeApplicationLayout(next)
  }

  const clearSearch = () => {
    setDraftQ('')
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev)
        next.delete('q')
        return next
      },
      { replace: true },
    )
  }

  const updateStatuses = (nextStatuses: Status[]) => {
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev)
        if (nextStatuses.length > 0) next.set('status', nextStatuses.join(','))
        else next.delete('status')
        return next
      },
      { replace: true },
    )
  }

  const toggleStatus = (status: Status, checked: boolean) => {
    const next = STATUS_ORDER.filter((s) =>
      s === status ? checked : selectedStatuses.includes(s),
    )
    updateStatuses(next)
  }

  const closeCreate = () => {
    setCreateOpen(false)
    // Create save already resets the URL (including `new`); avoid a second navigate overwriting it.
    if (createSavedRef.current) {
      createSavedRef.current = false
      return
    }
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev)
        next.delete('new')
        return next
      },
      { replace: true },
    )
  }

  const handleSaved = (app: Application, mode: 'create' | 'edit') => {
    setSuccessText(null)
    if (mode === 'create') {
      createSavedRef.current = true
      setCreatedApp(app)
      setDraftQ('')
      setSearchParams(
        (prev) => {
          const next = new URLSearchParams(prev)
          next.delete('status')
          next.delete('q')
          next.delete('new')
          return next
        },
        { replace: true },
      )
    } else {
      setCreatedApp(null)
      setSuccessText(`已保存「${app.company}」的申请资料`)
    }
    void refetch()
  }

  const handleDelete = async () => {
    if (!deleting || deleteBusy) return
    setDeleteBusy(true)
    setDeleteError(null)
    try {
      await api.del('/api/applications/' + deleting.id)
      invalidateApplicationAggregates(qc)
      await refetch()
      setSuccessText(`已删除申请「${deleting.company}」`)
      setCreatedApp(null)
      setDeleting(null)
    } catch (err) {
      setDeleteError(err)
    } finally {
      setDeleteBusy(false)
    }
  }

  return (
    <div className="page">
      <PageHeader
        title="申请库"
        subtitle="管理大状态、关键字搜索与保存视图入口；新申请一律以「已投递」创建。"
        actions={
          <>
            <Button variant="primary" iconLeft={<Plus size={14} aria-hidden="true" />} onClick={() => setCreateOpen(true)}>
              新建申请
            </Button>
            <Button variant="secondary" onClick={() => setCsvOpen(true)}>
              CSV 导入导出
            </Button>
          </>
        }
      />

      {(createdApp || successText) && (
        <NoticeBanner tone="success">
          {createdApp ? (
            <>
              已创建「{createdApp.company}」，初始状态为「已投递」{' '}
              <Link to={`/applications/${createdApp.id}`}>查看详情</Link>
            </>
          ) : (
            successText
          )}
        </NoticeBanner>
      )}

      <section className="panel stack" aria-label="筛选与搜索">
        <div className="grid-2">
          <div role="group" aria-label="按大状态筛选（可多选；不选为全部）" className="stack-sm">
            <div className="row-between">
              <span className="small" style={{ fontWeight: 600 }}>
                按大状态筛选（可多选；不选为全部）
              </span>
              {selectedStatuses.length > 0 && (
                <Button size="sm" variant="ghost" onClick={() => updateStatuses([])}>
                  清除状态筛选
                </Button>
              )}
            </div>
            <div className="check-list">
              {STATUS_ORDER.map((s) => (
                <Checkbox
                  key={s}
                  label={STATUS_META[s].label}
                  checked={selectedStatuses.includes(s)}
                  onChange={(checked) => toggleStatus(s, checked)}
                />
              ))}
            </div>
          </div>

          <div className="stack-sm" style={{ maxWidth: 520 }}>
            <Select
              label="保存视图（按保存的条件查看）"
              value=""
              options={[
                { value: '', label: viewsLoading ? '加载保存视图…' : '选择一个保存视图打开…' },
                ...views.map((v) => ({ value: v.id, label: v.name })),
              ]}
              onChange={(e) => {
                if (e.target.value) navigate('/views?view=' + encodeURIComponent(e.target.value))
              }}
            />
            <p className="muted tiny" style={{ margin: 0 }}>
              保存视图支持「大状态 + 小事件类型」组合筛选，在保存视图页查看匹配结果（本页列表仅按大状态参数筛选）。{' '}
              <Link to="/views">管理保存视图</Link>
            </p>
          </div>
        </div>

        <form role="search" className="row" onSubmit={onSearchSubmit}>
          <div className="grow" style={{ minWidth: 'min(260px, 100%)', maxWidth: 760 }}>
            <Input
              label="搜索关键字"
              type="search"
              placeholder="公司、职位、备注、职位描述或事件备注…"
              hint="输入关键字时调用 /api/search；留空则按大状态列出全部申请。支持字面匹配 % 和 _。"
              value={draftQ}
              onChange={(e) => setDraftQ(e.target.value)}
            />
          </div>
          <Button type="submit" variant="secondary">
            搜索
          </Button>
          <Button type="button" variant="ghost" onClick={clearSearch}>
            清除
          </Button>
        </form>
      </section>

      <section className="panel" aria-label="申请列表">
        <div className="panel-header">
          <p className="small" style={{ margin: 0 }} role="status" aria-live="polite">
            {trimmedQ ? `搜索「${trimmedQ}」共 ${items.length} 条结果` : `共 ${items.length} 条申请`}
          </p>
          <Tabs
            size="sm"
            ariaLabel="申请列表布局"
            items={[
              { value: 'list', label: '列表' },
              { value: 'grid', label: '卡片' },
            ]}
            value={layout}
            onChange={onLayoutChange}
          />
        </div>
        {isPending ? (
          <PageSpinner />
        ) : isError ? (
          <ErrorBanner error={error} onRetry={() => { void refetch() }} />
        ) : (
          <ApplicationList
            compact={layout === 'list'}
            className={layout === 'grid' ? 'entity-list-grid' : undefined}
            items={items}
            actions={(app) => (
              <>
                <Button size="sm" variant="secondary" onClick={() => setEditing(app)}>
                  编辑
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  style={{ color: 'var(--danger)' }}
                  onClick={() => {
                    setDeleteError(null)
                    setDeleting(app)
                  }}
                >
                  删除
                </Button>
              </>
            )}
          />
        )}
      </section>

      {createOpen && (
        <ApplicationFormDialog open initial={null} onClose={closeCreate} onSaved={handleSaved} />
      )}
      {editing && (
        <ApplicationFormDialog
          open
          initial={editing}
          onClose={() => setEditing(null)}
          onSaved={handleSaved}
        />
      )}
      {csvOpen && (
        <Dialog title="CSV 导入导出" open width={880} onClose={() => setCsvOpen(false)}>
          <CsvTransferPanel />
        </Dialog>
      )}

      <ConfirmDialog
        open={deleting !== null}
        title="删除申请"
        description={deleting ? `确定删除「${deleting.company} / ${deleting.position}」吗？其状态历史、小事件、提醒与附件关联记录会一并删除，此操作不可撤销。` : undefined}
        loading={deleteBusy}
        error={deleteError}
        onConfirm={() => { void handleDelete() }}
        onClose={() => {
          if (!deleteBusy) {
            setDeleting(null)
            setDeleteError(null)
          }
        }}
      />
    </div>
  )
}
