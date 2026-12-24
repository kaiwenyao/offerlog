import { useEffect, useId, useRef, useState, type FormEvent } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Plus } from 'lucide-react'
import { Button, Dialog, Input, Textarea } from '../../ds'
import { ConfirmDialog, EmptyState, ErrorBanner, PageHeader, PageSpinner } from '../../components/ui'
import { api, fetchAllPages } from '../../lib/api'
import { formatDateTime } from '../../lib/datetime'
import { qk } from '../../lib/keys'
import type { Snippet } from '../../lib/types'

async function copyText(text: string): Promise<void> {
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text)
      return
    } catch {
      // Fall back to execCommand below (e.g. insecure context or permission denied).
    }
  }
  const ta = document.createElement('textarea')
  ta.value = text
  ta.style.position = 'fixed'
  ta.style.opacity = '0'
  document.body.appendChild(ta)
  try {
    ta.select()
    if (!document.execCommand('copy')) throw new Error('复制失败，请手动选中内容复制')
  } catch {
    throw new Error('复制失败，请手动选中内容复制')
  } finally {
    document.body.removeChild(ta)
  }
}

function SnippetFormDialog({
  snippet,
  onSaved,
  onClose,
}: {
  snippet: Snippet | null
  onSaved: () => Promise<void>
  onClose: () => void
}) {
  const formId = useId()
  const [title, setTitle] = useState(snippet?.title ?? '')
  const [content, setContent] = useState(snippet?.content ?? '')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<unknown>(null)

  async function handleSubmit(e: FormEvent) {
    e.preventDefault()
    if (saving) return
    if (!title.trim()) {
      setError('标题不能为空')
      return
    }
    setSaving(true)
    setError(null)
    try {
      if (snippet) {
        await api.patch<Snippet>(`/api/snippets/${snippet.id}`, { title: title.trim(), content })
      } else {
        await api.post<Snippet>('/api/snippets', { title: title.trim(), content })
      }
      await onSaved()
      onClose()
    } catch (err) {
      setError(err)
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog
      open
      title={snippet ? '编辑片段' : '新建片段'}
      onClose={() => {
        if (!saving) onClose()
      }}
      width={640}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={saving}>
            取消
          </Button>
          <Button type="submit" form={formId} disabled={saving}>
            {saving ? '保存中…' : snippet ? '保存修改' : '创建片段'}
          </Button>
        </>
      }
    >
      <form id={formId} className="form-stack" onSubmit={(e) => void handleSubmit(e)}>
        <ErrorBanner error={error} />
        <Input
          label="标题"
          required
          maxLength={200}
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="例如：自我介绍（1 分钟版）"
        />
        <Textarea
          label="内容"
          required
          rows={8}
          maxLength={100000}
          value={content}
          onChange={(e) => setContent(e.target.value)}
          placeholder="输入常用话术或文本内容…"
        />
      </form>
    </Dialog>
  )
}

export function SnippetsPage() {
  const qc = useQueryClient()
  const { data, isPending, isError, error, refetch } = useQuery({
    queryKey: qk.snippets,
    queryFn: () => fetchAllPages<Snippet>('/api/snippets', { limit: 200 }),
  })
  const [filter, setFilter] = useState('')
  const [formTarget, setFormTarget] = useState<{ snippet: Snippet | null } | null>(null)
  const [deleting, setDeleting] = useState<Snippet | null>(null)
  const [deleteBusy, setDeleteBusy] = useState(false)
  const [deleteError, setDeleteError] = useState<unknown>(null)
  const [copiedId, setCopiedId] = useState<string | null>(null)
  const [actionError, setActionError] = useState<unknown>(null)
  const copyTimer = useRef<number | null>(null)

  useEffect(() => {
    return () => {
      if (copyTimer.current !== null) window.clearTimeout(copyTimer.current)
    }
  }, [])

  async function refreshList() {
    await qc.invalidateQueries({ queryKey: qk.snippets })
    await refetch()
  }

  function openCreate() {
    setFormTarget({ snippet: null })
  }

  function openEdit(s: Snippet) {
    setFormTarget({ snippet: s })
  }

  async function copySnippet(s: Snippet) {
    try {
      await copyText(s.content)
      setActionError(null)
      setCopiedId(s.id)
      if (copyTimer.current !== null) window.clearTimeout(copyTimer.current)
      copyTimer.current = window.setTimeout(() => setCopiedId(null), 2000)
    } catch (err) {
      setActionError(err)
    }
  }

  async function confirmDelete() {
    if (!deleting || deleteBusy) return
    setDeleteBusy(true)
    setDeleteError(null)
    try {
      await api.del(`/api/snippets/${deleting.id}`)
      await refreshList()
      setDeleting(null)
    } catch (err) {
      setDeleteError(err)
    } finally {
      setDeleteBusy(false)
    }
  }

  const snippets = data ?? []
  const keyword = filter.trim().toLowerCase()
  const filtered = keyword
    ? snippets.filter((s) => s.title.toLowerCase().includes(keyword) || s.content.toLowerCase().includes(keyword))
    : snippets

  return (
    <div className="page">
      <PageHeader
        title="片段库"
        subtitle="保存常用自我介绍、跟催邮件、面试感谢信等文本片段，随时编辑和复制。"
        actions={
          <Button onClick={() => openCreate()} iconLeft={<Plus size={14} aria-hidden="true" />}>
            新建片段
          </Button>
        }
      />
      <div className="panel">
        <Input
          label="筛选片段"
          type="search"
          placeholder="按标题或内容关键字筛选…"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        />
        <p className="muted tiny" style={{ margin: '8px 0 0' }}>
          筛选出 {filtered.length} / 共 {snippets.length} 个片段
        </p>
      </div>
      <ErrorBanner error={actionError} />
      {isPending ? (
        <PageSpinner />
      ) : isError ? (
        <ErrorBanner error={error} onRetry={() => void refetch()} />
      ) : snippets.length === 0 ? (
        <EmptyState
          title="还没有保存片段"
          description="把常用的回复话术或面试自我介绍存在这里，随时一键复制"
          action={<Button onClick={() => openCreate()}>新建第一个片段</Button>}
        />
      ) : filtered.length === 0 ? (
        <EmptyState
          title="没有匹配的片段"
          description="换个关键字试试，或者清除当前筛选条件。"
          action={<Button variant="secondary" onClick={() => setFilter('')}>清除筛选</Button>}
        />
      ) : (
        <div className="card-grid">
          {filtered.map((s) => (
            <div key={s.id} className="panel" style={{ minWidth: 0 }}>
              <div className="panel-header">
                <h2 className="panel-title" style={{ overflowWrap: 'anywhere' }}>{s.title}</h2>
                <span className="muted tiny">更新于 {formatDateTime(s.updatedAt)}</span>
              </div>
              <pre
                className="break-word"
                style={{
                  whiteSpace: 'pre-wrap',
                  fontFamily: 'inherit',
                  fontSize: 14,
                  lineHeight: 1.6,
                  background: 'var(--surface-thin)',
                  border: '1px solid var(--line)',
                  borderRadius: 6,
                  padding: 12,
                  margin: 0,
                }}
              >
                {s.content.length > 220 ? s.content.slice(0, 220).trimEnd() + '…' : s.content}
              </pre>
              <div className="row" style={{ marginTop: 12 }}>
                <Button size="sm" variant="secondary" onClick={() => void copySnippet(s)}>
                  {copiedId === s.id ? '已复制 ✓' : '复制内容'}
                </Button>
                <Button size="sm" variant="ghost" onClick={() => openEdit(s)}>
                  编辑
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  style={{ color: 'var(--danger)' }}
                  onClick={() => {
                    setDeleteError(null)
                    setDeleting(s)
                  }}
                >
                  删除
                </Button>
              </div>
            </div>
          ))}
        </div>
      )}
      {formTarget && (
        <SnippetFormDialog
          snippet={formTarget.snippet}
          onSaved={refreshList}
          onClose={() => setFormTarget(null)}
        />
      )}
      {deleting && (
        <ConfirmDialog
          open
          title="删除片段"
          description={`确定删除片段「${deleting.title}」吗？此操作不可撤销。`}
          loading={deleteBusy}
          error={deleteError}
          onConfirm={() => void confirmDelete()}
          onClose={() => setDeleting(null)}
        />
      )}
    </div>
  )
}
