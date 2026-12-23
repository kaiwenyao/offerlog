import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Button, Dialog, Input, Textarea } from '../../ds'
import { ErrorBanner } from '../../components/ui'
import { api } from '../../lib/api'
import { invalidateApplicationAggregates, qk } from '../../lib/keys'
import type { Application, ApplicationPatchInput } from '../../lib/types'

export function buildApplicationPatch(input: {
  company: string
  position: string
  jobUrl: string
  jobDescription: string
  notes: string
}): ApplicationPatchInput {
  return {
    company: input.company.trim(),
    position: input.position.trim(),
    jobUrl: input.jobUrl.trim(),
    jobDescription: input.jobDescription,
    notes: input.notes,
  }
}

export function ApplicationEditDialog({
  app,
  open,
  onClose,
}: {
  app: Application
  open: boolean
  onClose: () => void
}) {
  const qc = useQueryClient()
  const [company, setCompany] = useState(app.company)
  const [position, setPosition] = useState(app.position)
  const [jobUrl, setJobUrl] = useState(app.jobUrl)
  const [jobDescription, setJobDescription] = useState(app.jobDescription)
  const [notes, setNotes] = useState(app.notes)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<unknown>(null)
  const formId = 'application-edit-form'

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (saving) return
    setSaving(true)
    setError(null)
    try {
      await api.patch<Application>(
        `/api/applications/${app.id}`,
        buildApplicationPatch({ company, position, jobUrl, jobDescription, notes }),
      )
      onClose()
      await qc.refetchQueries({ queryKey: qk.application(app.id) })
      invalidateApplicationAggregates(qc)
    } catch (err) {
      setError(err)
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog
      open={open}
      title="编辑申请资料"
      description="仅修改公司、职位与链接等资料；大状态请通过状态操作区显式变更。"
      onClose={() => {
        if (!saving) onClose()
      }}
      width={560}
      footer={
        <>
          <Button variant="secondary" type="button" onClick={onClose} disabled={saving}>
            取消
          </Button>
          <Button type="submit" form={formId} disabled={saving}>
            {saving ? '保存中…' : '保存'}
          </Button>
        </>
      }
    >
      <form id={formId} className="form-stack" onSubmit={handleSubmit}>
        <ErrorBanner error={error} />
        <Input
          label="公司"
          required
          maxLength={300}
          value={company}
          onChange={(e) => setCompany(e.target.value)}
          disabled={saving}
        />
        <Input
          label="职位"
          required
          maxLength={300}
          value={position}
          onChange={(e) => setPosition(e.target.value)}
          disabled={saving}
        />
        <Input
          label="职位链接"
          type="url"
          maxLength={2048}
          hint="http(s) 链接，留空清除"
          value={jobUrl}
          onChange={(e) => setJobUrl(e.target.value)}
          disabled={saving}
        />
        <Textarea
          label="职位描述（JD）"
          rows={5}
          value={jobDescription}
          onChange={(e) => setJobDescription(e.target.value)}
          disabled={saving}
        />
        <Textarea
          label="备注"
          rows={4}
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          disabled={saving}
        />
      </form>
    </Dialog>
  )
}
