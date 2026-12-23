import { useEffect, useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import * as pdfjsLib from 'pdfjs-dist'
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'
import { Button, Dialog, Input, LinkButton } from '../ds'
import { api, errorMessage, fetchAllPages } from '../lib/api'
import { formatBytes, formatDateTime } from '../lib/datetime'
import { downloadUrl, previewKind, previewUrl, validateFileCandidate } from '../lib/files'
import { qk } from '../lib/keys'
import type { Attachment } from '../lib/types'
import { ConfirmDialog, EmptyState, ErrorBanner, NoticeBanner, PageSpinner } from './ui'

pdfjsLib.GlobalWorkerOptions.workerSrc = workerUrl

const ACCEPT_EXTENSIONS = '.pdf,.txt,.md,.doc,.docx,.png,.jpg,.jpeg,.webp'

function PdfPreview({ url }: { url: string }) {
  const hostRef = useRef<HTMLDivElement>(null)
  const [error, setError] = useState<string | null>(null)
  const [progress, setProgress] = useState<{ current: number; total: number } | null>(null)
  const [pageCount, setPageCount] = useState<number | null>(null)

  useEffect(() => {
    const host = hostRef.current
    if (!host) return
    let cancelled = false
    let renderTask: { cancel(): void; promise: Promise<unknown> } | null = null
    const loadingTask = pdfjsLib.getDocument({ url, withCredentials: true, isEvalSupported: false })

    const run = async () => {
      setError(null)
      setPageCount(null)
      setProgress(null)
      const doc = await loadingTask.promise
      if (cancelled) return
      for (let i = 1; i <= doc.numPages; i++) {
        if (cancelled) return
        setProgress({ current: i, total: doc.numPages })
        const page = await doc.getPage(i)
        if (cancelled) return
        const viewport = page.getViewport({ scale: 1.5 })
        const canvas = document.createElement('canvas')
        canvas.dataset.pdfPage = String(i)
        canvas.setAttribute('role', 'img')
        canvas.setAttribute('aria-label', `PDF 第 ${i} 页`)
        canvas.style.width = '100%'
        canvas.style.height = 'auto'
        canvas.style.display = 'block'
        canvas.style.marginBottom = '12px'
        canvas.width = viewport.width
        canvas.height = viewport.height
        host.appendChild(canvas)
        const canvasContext = canvas.getContext('2d')
        if (!canvasContext) throw new Error('浏览器无法创建画布上下文')
        renderTask = page.render({ canvasContext, viewport })
        try {
          await renderTask.promise
        } catch (err) {
          if (cancelled || (err as { name?: string })?.name === 'RenderingCancelledException') return
          throw err
        }
        if (cancelled) return
      }
      if (!cancelled) {
        setProgress(null)
        setPageCount(doc.numPages)
      }
    }

    void run().catch((err: unknown) => {
      if (!cancelled) {
        setProgress(null)
        setError(`PDF 预览加载失败，请尝试「新窗口打开」或「下载」查看（${errorMessage(err)}）`)
      }
    })

    return () => {
      cancelled = true
      renderTask?.cancel()
      void loadingTask.destroy()
      host.replaceChildren()
    }
  }, [url])

  return (
    <div className="stack-sm">
      {!pageCount && !error && (
        <p role="status" className="muted small" style={{ margin: 0 }}>
          {progress ? `正在渲染 PDF…（第 ${progress.current} / ${progress.total} 页）` : '正在逐页渲染 PDF'}
        </p>
      )}
      {pageCount !== null && (
        <p className="small muted" style={{ margin: 0 }}>
          PDF 预览 · 共 {pageCount} 页（网页内直接渲染，不触发下载）
        </p>
      )}
      <ErrorBanner error={error} />
      <div ref={hostRef} style={{ width: '100%', maxWidth: '100%', overflowX: 'hidden' }} />
    </div>
  )
}

function TextPreview({ url }: { url: string }) {
  const [text, setText] = useState<string | null>(null)
  const [error, setError] = useState<unknown>(null)

  useEffect(() => {
    let cancelled = false
    setText(null)
    setError(null)
    const load = async () => {
      const res = await fetch(url, { credentials: 'same-origin' })
      if (!res.ok) throw new Error(`读取预览失败（HTTP ${res.status}）`)
      const body = await res.text()
      if (!cancelled) setText(body)
    }
    void load().catch((err: unknown) => {
      if (!cancelled) setError(err)
    })
    return () => {
      cancelled = true
    }
  }, [url])

  if (error) return <ErrorBanner error={error} />
  if (text === null) return <PageSpinner label="正在加载文本预览…" />
  return (
    <pre
      style={{
        whiteSpace: 'pre-wrap',
        overflowWrap: 'anywhere',
        fontFamily: 'var(--font-body)',
        fontSize: 14,
        background: 'var(--surface-thin)',
        padding: 12,
        margin: 0,
        maxHeight: '60vh',
        overflowY: 'auto',
      }}
    >
      {text}
    </pre>
  )
}

function ImagePreview({ url, filename }: { url: string; filename: string }) {
  const [failed, setFailed] = useState(false)
  if (failed) {
    return <ErrorBanner error="图片预览加载失败，请尝试「新窗口打开」或「下载」查看" />
  }
  return (
    <img
      src={url}
      alt={filename}
      onError={() => setFailed(true)}
      style={{ maxWidth: '100%', height: 'auto', display: 'block', margin: '0 auto' }}
    />
  )
}

export function FilePreviewDialog({ file, onClose }: { file: Attachment | null; onClose: () => void }) {
  if (!file) return null
  const kind = previewKind(file)
  return (
    <Dialog
      open
      title={`预览：${file.filename}`}
      onClose={onClose}
      width={960}
      footer={
        <>
          {kind !== 'unsupported' && (
            <LinkButton href={previewUrl(file.id)} target="_blank" rel="noreferrer" variant="secondary">
              新窗口打开
            </LinkButton>
          )}
          <LinkButton href={downloadUrl(file.id)} download={file.filename} variant="primary">
            下载
          </LinkButton>
          <Button variant="ghost" onClick={onClose}>
            关闭
          </Button>
        </>
      }
    >
      <div className="stack">
        <div className="row muted small">
          <span>大小：{formatBytes(file.sizeBytes)}</span>
          <span>上传时间：{formatDateTime(file.createdAt)}</span>
        </div>
        {kind === 'pdf' && <PdfPreview url={previewUrl(file.id)} />}
        {kind === 'image' && <ImagePreview url={previewUrl(file.id)} filename={file.filename} />}
        {kind === 'text' && <TextPreview url={previewUrl(file.id)} />}
        {kind === 'unsupported' && <NoticeBanner tone="info">浏览器不支持直接预览此格式，请下载查看</NoticeBanner>}
      </div>
    </Dialog>
  )
}

export function ApplicationAttachments({ applicationId }: { applicationId: string }) {
  const qc = useQueryClient()
  const filesQuery = useQuery({
    queryKey: qk.files(applicationId),
    queryFn: () => fetchAllPages<Attachment>('/api/files', { limit: 200, query: { applicationId } }),
  })

  const [dragging, setDragging] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [progressText, setProgressText] = useState<string | null>(null)
  const [inputKey, setInputKey] = useState(0)
  const [failedMessages, setFailedMessages] = useState<string[]>([])
  const [uploadedCount, setUploadedCount] = useState(0)
  const [previewFile, setPreviewFile] = useState<Attachment | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<Attachment | null>(null)
  const [deleting, setDeleting] = useState(false)
  const [deleteError, setDeleteError] = useState<unknown>(null)

  const uploadFiles = async (files: File[]) => {
    if (uploading || files.length === 0) return
    setUploading(true)
    setFailedMessages([])
    setUploadedCount(0)
    const failed: string[] = []
    let succeeded = 0
    try {
      for (let i = 0; i < files.length; i++) {
        const file = files[i]
        setProgressText(`正在上传 ${i + 1} / ${files.length}…`)
        const preCheckError = validateFileCandidate({ name: file.name, size: file.size })
        if (preCheckError) {
          failed.push(preCheckError)
          continue
        }
        try {
          const fd = new FormData()
          fd.append('file', file)
          await api.upload<Attachment>(`/api/applications/${applicationId}/files`, fd)
          succeeded += 1
        } catch (err) {
          failed.push(`${file.name}：${errorMessage(err)}`)
        }
      }
      setUploadedCount(succeeded)
      setFailedMessages(failed)
      await qc.invalidateQueries({ queryKey: qk.filesRoot })
      await filesQuery.refetch()
    } finally {
      setUploading(false)
      setProgressText(null)
      setInputKey((k) => k + 1)
    }
  }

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

  const items = filesQuery.data ?? []

  return (
    <section className="panel">
      <div className="panel-header">
        <div>
          <h2 className="panel-title">附件</h2>
          <p className="panel-subtitle">
            任何大状态下都可上传、预览、下载与删除附件，附件操作不会改变大状态。支持 .pdf .txt .md .doc .docx .png .jpg .jpeg .webp，单文件
            ≤20 MiB，服务端会校验真实文件头。
          </p>
        </div>
      </div>
      <div className="form-stack">
        <div
          className={'dropzone' + (dragging ? ' dragging' : '')}
          onDragOver={(e) => {
            e.preventDefault()
            if (!uploading) setDragging(true)
          }}
          onDragLeave={(e) => {
            e.preventDefault()
            setDragging(false)
          }}
          onDrop={(e) => {
            e.preventDefault()
            setDragging(false)
            const list = Array.from(e.dataTransfer.files)
            if (list.length) void uploadFiles(list)
          }}
        >
          <div className="stack-sm">
            <p style={{ margin: 0, fontWeight: 600 }}>将文件拖到此处，或选择文件上传</p>
            <Input
              key={inputKey}
              type="file"
              multiple
              label="选择上传文件（可多选）"
              accept={ACCEPT_EXTENSIONS}
              disabled={uploading}
              onChange={(e) => {
                const list = Array.from(e.target.files ?? [])
                if (list.length) void uploadFiles(list)
              }}
            />
          </div>
        </div>
        {uploading && (
          <p role="status" className="muted small" style={{ margin: 0 }}>
            {progressText ?? '正在上传…'}
          </p>
        )}
        <ErrorBanner error={failedMessages.length ? failedMessages.join('；') : null} />
        {uploadedCount > 0 && !uploading && (
          <NoticeBanner tone="success">已上传 {uploadedCount} 个附件，大状态保持不变</NoticeBanner>
        )}

        {filesQuery.isPending && <PageSpinner label="正在加载附件…" />}
        {filesQuery.isError && (
          <ErrorBanner error={filesQuery.error} onRetry={() => void filesQuery.refetch()} />
        )}
        {!filesQuery.isPending && !filesQuery.isError && items.length === 0 && (
          <EmptyState title="暂无附件" description="可上传简历、作品集或 Offer 文件，并在此直接预览。" />
        )}
        {!filesQuery.isPending && !filesQuery.isError && items.length > 0 && (
          <ul className="entity-list">
            {items.map((f) => (
              <li key={f.id} className="entity-row">
                <div className="entity-main">
                  <div className="break-word" style={{ fontWeight: 600 }}>
                    {f.filename}
                  </div>
                  <div className="entity-meta muted small">
                    <span>{formatBytes(f.sizeBytes)}</span>
                    <span>上传于 {formatDateTime(f.createdAt)}</span>
                  </div>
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
            ))}
          </ul>
        )}
      </div>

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
    </section>
  )
}
