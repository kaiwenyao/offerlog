import { useEffect, useState, type FormEvent } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useNavigate } from 'react-router-dom'
import { Button, Input, Select } from '../../ds'
import { api } from '../../lib/api'
import { formatDateTime, leadSecondsLabel } from '../../lib/datetime'
import { qk } from '../../lib/keys'
import type { Preferences } from '../../lib/types'
import { CsvTransferPanel } from '../../components/CsvTransferPanel'
import { ErrorBanner, NoticeBanner, PageHeader, PageSpinner } from '../../components/ui'

const COMMON_TZ = [
  'Asia/Shanghai',
  'Asia/Hong_Kong',
  'Asia/Tokyo',
  'Asia/Seoul',
  'Asia/Singapore',
  'Asia/Taipei',
  'Europe/London',
  'Europe/Dublin',
  'Europe/Berlin',
  'Europe/Paris',
  'America/New_York',
  'America/Chicago',
  'America/Los_Angeles',
  'America/Toronto',
  'America/Vancouver',
  'Australia/Sydney',
  'Australia/Melbourne',
  'UTC',
]

const COMMON_LEADS = [0, 300, 900, 1800, 3600, 7200, 21600, 43200, 86400, 172800, 604800]

function PreferencesForm({ initial }: { initial: Preferences }) {
  const qc = useQueryClient()
  const [timezone, setTimezone] = useState(initial.timezone)
  const [leadStr, setLeadStr] = useState(String(initial.defaultReminderLeadSeconds))
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<unknown>(null)
  const [saved, setSaved] = useState(false)

  useEffect(() => {
    setTimezone(initial.timezone)
    setLeadStr(String(initial.defaultReminderLeadSeconds))
  }, [initial])

  let preview: string | null = null
  try {
    preview = new Intl.DateTimeFormat('zh-CN', {
      timeZone: timezone,
      dateStyle: 'medium',
      timeStyle: 'medium',
      hourCycle: 'h23',
    }).format(new Date())
  } catch {
    preview = null
  }

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault()
    if (saving) return
    const n = Number(leadStr)
    if (!Number.isInteger(n) || n < 0 || n > 6048000) {
      setError('默认提醒提前量必须是 0–6048000 之间的整数秒')
      setSaved(false)
      return
    }
    setSaving(true)
    setError(null)
    setSaved(false)
    try {
      const res = await api.patch<Preferences>('/api/preferences', {
        timezone: timezone.trim(),
        defaultReminderLeadSeconds: n,
      })
      qc.setQueryData(qk.preferences, res)
      void qc.invalidateQueries({ queryKey: qk.preferences })
      void qc.invalidateQueries({ queryKey: qk.analyticsRoot })
      setSaved(true)
    } catch (err) {
      setError(err)
    } finally {
      setSaving(false)
    }
  }

  return (
    <form className="form-stack" onSubmit={handleSubmit}>
      <ErrorBanner error={error} />
      {saved && <NoticeBanner tone="success">偏好已保存</NoticeBanner>}
      <div className="field-grid">
        <div className="stack-sm">
          <Input
            label="时区（IANA 时区名称）"
            required
            value={timezone}
            onChange={(e) => setTimezone(e.target.value)}
            list="settings-tz-list"
            hint="例如 Asia/Shanghai、Europe/Dublin、America/New_York、UTC；可直接输入或从下方快捷选择"
          />
          <datalist id="settings-tz-list">
            {COMMON_TZ.map((tz) => (
              <option key={tz} value={tz} />
            ))}
          </datalist>
        </div>
        <Select
          label="常用时区快捷填入"
          value=""
          options={[
            { value: '', label: '选择常用时区填入上方输入框…' },
            ...COMMON_TZ.map((tz) => ({ value: tz, label: tz })),
          ]}
          onChange={(e) => {
            if (e.target.value) setTimezone(e.target.value)
          }}
        />
      </div>
      {preview ? (
        <NoticeBanner tone="info">该时区当前时间：{preview}（{timezone}）</NoticeBanner>
      ) : (
        <p className="small" style={{ color: 'var(--warning-strong)', margin: 0 }}>
          「{timezone}」不是可识别的时区格式，请填写合法 IANA 名称（如 Asia/Shanghai）
        </p>
      )}
      <div className="field-grid">
        <Input
          type="number"
          label="默认提醒提前量（秒）"
          required
          min={0}
          max={6048000}
          step={1}
          value={leadStr}
          onChange={(e) => setLeadStr(e.target.value)}
          hint="范围 0–6048000 秒（0–70 天）；例如 86400 表示提前 1 天，3600 表示提前 1 小时"
        />
        <Select
          label="常用提前量快捷填入"
          value=""
          options={[
            { value: '', label: '点击选择常用提前量…' },
            ...COMMON_LEADS.map((s) => ({ value: String(s), label: `${leadSecondsLabel(s)}（${s} 秒）` })),
          ]}
          onChange={(e) => {
            if (e.target.value !== '') setLeadStr(e.target.value)
          }}
        />
      </div>
      <p className="small muted" style={{ margin: 0 }}>更新时间：{formatDateTime(initial.updatedAt)}</p>
      <div className="form-actions">
        <Button type="submit" disabled={saving}>{saving ? '保存中…' : '保存偏好'}</Button>
      </div>
    </form>
  )
}

export function SettingsPage() {
  const navigate = useNavigate()
  const query = useQuery({
    queryKey: qk.preferences,
    queryFn: () => api.get<Preferences>('/api/preferences'),
  })

  return (
    <div className="page">
      <PageHeader
        title="偏好与数据工具"
        subtitle="管理时区与默认提醒提前量、CSV 导入导出，以及常用工具入口。"
      />

      <section className="panel">
        <div className="panel-header">
          <div>
            <h2 className="panel-title">偏好设置</h2>
            <p className="panel-subtitle">保存后立即生效；时区会影响「每日活动趋势」的按天聚合。</p>
          </div>
        </div>
        {query.isPending ? (
          <PageSpinner />
        ) : query.isError ? (
          <ErrorBanner error={query.error} onRetry={() => query.refetch()} />
        ) : (
          <PreferencesForm initial={query.data} />
        )}
      </section>

      <section aria-label="CSV 导入与导出">
        <h2 className="panel-title" style={{ marginBottom: 12 }}>CSV 导入与导出</h2>
        <CsvTransferPanel />
      </section>

      <section aria-label="更多工具入口">
        <h2 className="panel-title" style={{ marginBottom: 12 }}>更多工具入口</h2>
        <div className="grid-3">
          <div className="panel stack">
            <div>
              <h3 className="panel-title">片段库</h3>
              <p className="panel-subtitle">管理与复用常用求职话术与模板文本</p>
            </div>
            <div>
              <Button variant="secondary" onClick={() => navigate('/snippets')}>打开片段库</Button>
            </div>
          </div>
          <div className="panel stack">
            <div>
              <h3 className="panel-title">保存视图</h3>
              <p className="panel-subtitle">按大状态与小事件类型组合保存筛选视角</p>
            </div>
            <div>
              <Button variant="secondary" onClick={() => navigate('/views')}>打开保存视图</Button>
            </div>
          </div>
          <div className="panel stack">
            <div>
              <h3 className="panel-title">JD 解析预填与新建申请</h3>
              <p className="panel-subtitle">在新建申请弹窗里粘贴 JD 文本或职位链接，自动解析预填公司、职位与描述</p>
            </div>
            <div>
              <Button variant="secondary" onClick={() => navigate('/applications?new=1')}>去新建申请（支持 JD 预填）</Button>
            </div>
          </div>
        </div>
      </section>
    </div>
  )
}
