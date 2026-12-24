import { useState, type FormEvent } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Button, Dialog, Input, Tabs, Textarea } from '../../ds'
import { api } from '../../lib/api'
import { invalidateApplicationAggregates, qk } from '../../lib/keys'
import type { Application, JDParseResult } from '../../lib/types'
import { ErrorBanner, NoticeBanner } from '../../components/ui'

export function ApplicationFormDialog({
  open,
  initial,
  onClose,
  onSaved,
}: {
  open: boolean
  initial?: Application | null
  onClose: () => void
  onSaved?: (app: Application, mode: 'create' | 'edit') => void
}) {
  const qc = useQueryClient()
  const [company, setCompany] = useState(initial?.company ?? '')
  const [position, setPosition] = useState(initial?.position ?? '')
  const [jobUrl, setJobUrl] = useState(initial?.jobUrl ?? '')
  const [jobDescription, setJobDescription] = useState(initial?.jobDescription ?? '')
  const [notes, setNotes] = useState(initial?.notes ?? '')
  const [jdMode, setJdMode] = useState<'text' | 'url'>('text')
  const [jdText, setJdText] = useState('')
  const [jdUrl, setJdUrl] = useState('')
  const [parsing, setParsing] = useState(false)
  const [jdError, setJdError] = useState<unknown>(null)
  const [jdFilled, setJdFilled] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<unknown>(null)

  const handleParseJd = async () => {
    setJdError(null)
    setJdFilled(false)
    if (jdMode === 'text' && !jdText.trim()) {
      setJdError(new Error('请先粘贴 JD 文本'))
      return
    }
    if (jdMode === 'url' && !jdUrl.trim()) {
      setJdError(new Error('请输入职位链接 URL'))
      return
    }
    setParsing(true)
    try {
      const res = await api.post<JDParseResult>(
        '/api/jd/parse',
        jdMode === 'text' ? { text: jdText } : { url: jdUrl.trim() },
      )
      if (res.company) setCompany(res.company)
      if (res.position) setPosition(res.position)
      if (res.jobUrl) setJobUrl(res.jobUrl)
      if (res.jobDescription) setJobDescription(res.jobDescription)
      setJdFilled(true)
    } catch (err) {
      setJdError(err)
    } finally {
      setParsing(false)
    }
  }

  const handleSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    if (saving) return
    setSaving(true)
    setError(null)
    try {
      const body = {
        company: company.trim(),
        position: position.trim(),
        jobUrl: jobUrl.trim(),
        jobDescription,
        notes,
      }
      if (initial) {
        const updated = await api.patch<Application>('/api/applications/' + initial.id, body)
        void qc.invalidateQueries({ queryKey: qk.application(initial.id) })
        invalidateApplicationAggregates(qc)
        onSaved?.(updated, 'edit')
      } else {
        const created = await api.post<Application>('/api/applications', body)
        invalidateApplicationAggregates(qc)
        onSaved?.(created, 'create')
      }
      onClose()
    } catch (err) {
      setError(err)
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog
      open={open}
      title={initial ? '编辑申请资料' : '新建申请'}
      onClose={() => {
        if (!saving) onClose()
      }}
      width={720}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={saving}>
            取消
          </Button>
          <Button type="submit" form="application-form-dialog" disabled={saving}>
            {saving ? '保存中…' : initial ? '保存资料' : '创建申请'}
          </Button>
        </>
      }
    >
      <form id="application-form-dialog" className="form-stack" onSubmit={handleSubmit}>
        <ErrorBanner error={error} />
        <div className="field-grid">
          <Input label="公司" required maxLength={300} value={company} onChange={(e) => setCompany(e.target.value)} />
          <Input label="职位" required maxLength={300} value={position} onChange={(e) => setPosition(e.target.value)} />
          <div style={{ gridColumn: '1 / -1' }}>
            <Input
              label="职位链接（可选）"
              type="url"
              maxLength={2048}
              placeholder="https://..."
              hint="需为 http(s) 链接，留空表示无链接"
              value={jobUrl}
              onChange={(e) => setJobUrl(e.target.value)}
            />
          </div>
        </div>
        <Textarea
          label="职位描述（可选）"
          maxLength={100000}
          rows={5}
          value={jobDescription}
          onChange={(e) => setJobDescription(e.target.value)}
        />
        <Textarea label="备注（可选）" maxLength={20000} rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} />

        {!initial && (
          <section
            aria-label="JD 自动预填"
            className="stack-sm"
            style={{ border: '1px solid var(--line)', borderRadius: 6, background: 'var(--surface-thin)', padding: 12 }}
          >
            <h3 className="panel-title" style={{ fontSize: 14 }}>
              JD 自动预填（只预填表单，不会自动创建申请）
            </h3>
            <Tabs
              ariaLabel="JD 预填方式"
              items={[
                { value: 'text', label: '粘贴 JD 文本' },
                { value: 'url', label: '职位链接 URL' },
              ]}
              value={jdMode}
              onChange={(v) => setJdMode(v === 'url' ? 'url' : 'text')}
            />
            {jdMode === 'text' ? (
              <Textarea
                label="JD 文本"
                rows={4}
                placeholder="粘贴招聘描述全文…"
                value={jdText}
                onChange={(e) => setJdText(e.target.value)}
              />
            ) : (
              <Input
                type="url"
                label="职位链接 URL"
                placeholder="https://..."
                value={jdUrl}
                onChange={(e) => setJdUrl(e.target.value)}
              />
            )}
            <div>
              <Button type="button" variant="secondary" onClick={handleParseJd} disabled={parsing}>
                {parsing ? '解析中…' : '解析并预填'}
              </Button>
            </div>
            <p className="muted tiny" style={{ margin: 0 }}>
              链接解析由服务器访问公网页面，部分站点可能拒绝抓取；遇到失败可直接改用粘贴文本。
            </p>
            <ErrorBanner error={jdError} />
            {jdFilled && (
              <NoticeBanner tone="success">已从 JD 提取预填内容，请核对公司与职位后点击保存。</NoticeBanner>
            )}
          </section>
        )}
      </form>
    </Dialog>
  )
}
