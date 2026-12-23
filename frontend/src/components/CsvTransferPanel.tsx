import { useState, type FormEvent } from 'react'
import { Download, Upload } from 'lucide-react'
import { useQueryClient } from '@tanstack/react-query'
import { Button, Input, LinkButton, Select } from '../ds'
import { api, errorMessage } from '../lib/api'
import { STATUS_META, STATUS_ORDER } from '../lib/status'
import { qk } from '../lib/keys'
import type { ImportResult } from '../lib/types'
import { ErrorBanner, NoticeBanner } from './ui'

export function CsvTransferPanel() {
  const qc = useQueryClient()
  const [exportStatus, setExportStatus] = useState('')
  const [file, setFile] = useState<File | null>(null)
  const [fileKey, setFileKey] = useState(0)
  const [importing, setImporting] = useState(false)
  const [importError, setImportError] = useState<unknown>(null)
  const [createdCount, setCreatedCount] = useState<number | null>(null)

  const exportHref = exportStatus
    ? `/api/transfers/export?status=${encodeURIComponent(exportStatus)}`
    : '/api/transfers/export'

  const onImport = async (e: FormEvent) => {
    e.preventDefault()
    if (importing) return
    if (!file) {
      setImportError(new Error('请先选择要导入的 CSV 文件'))
      return
    }
    setImporting(true)
    setImportError(null)
    setCreatedCount(null)
    try {
      const fd = new FormData()
      fd.append('file', file)
      const res = await api.upload<ImportResult>('/api/transfers/import', fd)
      setCreatedCount(res.created)
      setFile(null)
      setFileKey((k) => k + 1)
      void qc.invalidateQueries({ queryKey: qk.applicationsRoot })
      void qc.invalidateQueries({ queryKey: qk.search })
      void qc.invalidateQueries({ queryKey: qk.home })
      void qc.invalidateQueries({ queryKey: qk.analyticsRoot })
      void qc.invalidateQueries({ queryKey: qk.activities })
    } catch (err) {
      setImportError(err instanceof Error ? new Error(`导入失败：${errorMessage(err)}`) : err)
    } finally {
      setImporting(false)
    }
  }

  return (
    <div className="grid-2">
      <div className="panel">
        <div className="panel-header">
          <div>
            <h3 className="panel-title">导出 CSV</h3>
            <p className="panel-subtitle">导出公司、职位、链接、职位描述与备注（可按单个大状态过滤）。</p>
          </div>
        </div>
        <div className="form-stack">
          <Select
            label="导出状态范围"
            value={exportStatus}
            onChange={(e) => setExportStatus(e.target.value)}
            options={[
              { value: '', label: '全部大状态' },
              ...STATUS_ORDER.map((s) => ({ value: s, label: STATUS_META[s].label })),
            ]}
          />
          <div className="row">
            <LinkButton href={exportHref} download="offerlog-applications.csv" variant="secondary" iconLeft={<Download size={15} aria-hidden="true" />}>
              下载 CSV 文件
            </LinkButton>
          </div>
        </div>
      </div>

      <div className="panel">
        <div className="panel-header">
          <div>
            <h3 className="panel-title">导入 CSV</h3>
            <p className="panel-subtitle">导入会作为新的「已投递」申请创建（整批成功或整批失败）。</p>
          </div>
        </div>
        <form className="form-stack" onSubmit={onImport}>
          <p className="small muted" style={{ margin: 0 }}>
            表头仅允许 <code>company</code>、<code>position</code>（必填）与 <code>job_url</code>、<code>job_description</code>、
            <code>notes</code>（可选），禁止 <code>status</code> 列；单文件 ≤5 MiB、最多 5000 行。任一行不合法则一条都不会创建。
          </p>
          <Input
            key={fileKey}
            type="file"
            label="选择 CSV 文件"
            accept=".csv,text/csv"
            onChange={(e) => {
              setFile(e.target.files?.[0] ?? null)
              setImportError(null)
              setCreatedCount(null)
            }}
          />
          {importError !== null && <ErrorBanner error={importError} />}
          {createdCount !== null && (
            <NoticeBanner tone="success">导入成功：已创建 {createdCount} 条「已投递」申请，并写入初始状态历史。</NoticeBanner>
          )}
          <div className="form-actions" style={{ marginTop: 0 }}>
            <Button type="submit" disabled={importing} iconLeft={<Upload size={15} aria-hidden="true" />}>
              {importing ? '正在导入…' : '开始导入'}
            </Button>
          </div>
        </form>
      </div>
    </div>
  )
}
